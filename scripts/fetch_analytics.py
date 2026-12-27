#!/usr/bin/env python3
"""
scripts/fetch_analytics.py

Unified Social Media & Outreach Attribution Analytics Tool for FootyArcade / Playmaker.
Connects to:
1. YouTube (YouTube Data API v3 + YouTube Analytics API v2)
2. Instagram (Meta Graph API v21.0 - Account, Media & Reels Insights)
3. Outreach Attribution Rollup (Playmaker Analytics Apps Script admin endpoint)
"""

import os
import sys
import json
import glob
import pickle
import argparse
import urllib.request
import urllib.parse
import urllib.error
from datetime import UTC, datetime, timedelta
from collections import defaultdict

_SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from gas_http_client import GasHttpError, post_gas_json  # noqa: E402

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRIVATE_DIR = os.path.join(BASE_DIR, "private")
YT_TOKEN_FILE = os.path.join(PRIVATE_DIR, "youtube_token.pickle")
YT_TOKEN_JSON_FILE = os.path.join(PRIVATE_DIR, "youtube_token.json")
IG_CONFIG_FILE = os.path.join(PRIVATE_DIR, "instagram_config.json")
DEFAULT_ANALYTICS_WEBHOOK_URL = (
    "https://script.google.com/macros/s/"
    "AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec"
)

YT_SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.force-ssl",
    "https://www.googleapis.com/auth/yt-analytics.readonly",
    "https://www.googleapis.com/auth/youtube.readonly",
]


def find_client_secrets():
    env_secret = os.getenv("YOUTUBE_CLIENT_SECRETS")
    if env_secret and os.path.exists(env_secret):
        return env_secret
    candidates = glob.glob(os.path.join(PRIVATE_DIR, "client_secret*.json")) + glob.glob(
        os.path.join(BASE_DIR, "client_secret*.json")
    )
    return candidates[0] if candidates else None


def get_youtube_credentials(force_reauth=False):
    import google_auth_oauthlib.flow
    from google.oauth2.credentials import Credentials
    from google.auth.transport.requests import Request

    credentials = None
    if not force_reauth:
        if os.path.exists(YT_TOKEN_JSON_FILE):
            try:
                with open(YT_TOKEN_JSON_FILE, encoding="utf-8") as f:
                    credentials = Credentials.from_authorized_user_info(json.load(f))
            except Exception:
                pass
        if not credentials and os.path.exists(YT_TOKEN_FILE):
            try:
                with open(YT_TOKEN_FILE, "rb") as f:
                    credentials = pickle.load(f)
            except Exception:
                pass

    if credentials and not force_reauth:
        if credentials.expired and credentials.refresh_token:
            try:
                credentials.refresh(Request())
            except Exception:
                credentials = None

    if not credentials or force_reauth:
        client_secrets = find_client_secrets()
        if not client_secrets:
            print("❌ No client_secrets*.json found in private/ directory.")
            return None
        print(f"🔑 Initiating YouTube OAuth Flow with scopes: {YT_SCOPES}")
        flow = google_auth_oauthlib.flow.InstalledAppFlow.from_client_secrets_file(
            client_secrets, YT_SCOPES
        )
        credentials = flow.run_local_server(port=0)
        with open(YT_TOKEN_FILE, "wb") as f:
            pickle.dump(credentials, f)
        with open(YT_TOKEN_JSON_FILE, "w", encoding="utf-8") as f:
            f.write(credentials.to_json())
        print("✅ New YouTube credentials successfully saved.")

    return credentials


def analyze_youtube(force_reauth=False):
    import googleapiclient.discovery

    creds = get_youtube_credentials(force_reauth)
    if not creds:
        return

    youtube = googleapiclient.discovery.build("youtube", "v3", credentials=creds)

    print("\n" + "=" * 70)
    print("📺 YOUTUBE CHANNEL & CONTENT PERFORMANCE")
    print("=" * 70)

    # 1. Channel Info
    ch_res = youtube.channels().list(mine=True, part="snippet,statistics,contentDetails").execute()
    if not ch_res.get("items"):
        print("No YouTube channel found.")
        return

    ch = ch_res["items"][0]
    snippet = ch["snippet"]
    stats = ch["statistics"]
    uploads_playlist = ch["contentDetails"]["relatedPlaylists"]["uploads"]

    print(f"Channel:     {snippet.get('title')} ({snippet.get('customUrl', 'N/A')})")
    print(f"Channel ID:  {ch['id']}")
    print(f"Subscribers: {stats.get('subscriberCount')}")
    print(f"Total Views: {int(stats.get('viewCount', 0)):,}")
    print(f"Total Vids:  {stats.get('videoCount')}")

    # 2. Fetch all videos
    videos = []
    page_token = None
    while True:
        pl_res = (
            youtube.playlistItems()
            .list(
                playlistId=uploads_playlist,
                part="snippet,contentDetails",
                maxResults=50,
                pageToken=page_token,
            )
            .execute()
        )
        v_ids = [it["contentDetails"]["videoId"] for it in pl_res.get("items", [])]
        if v_ids:
            v_res = (
                youtube.videos()
                .list(id=",".join(v_ids), part="snippet,statistics,contentDetails,status")
                .execute()
            )
            for item in v_res.get("items", []):
                videos.append(
                    {
                        "id": item["id"],
                        "title": item["snippet"]["title"],
                        "publishedAt": item["snippet"]["publishedAt"],
                        "views": int(item["statistics"].get("viewCount", 0)),
                        "likes": int(item["statistics"].get("likeCount", 0)),
                        "comments": int(item["statistics"].get("commentCount", 0)),
                    }
                )
        page_token = pl_res.get("nextPageToken")
        if not page_token:
            break

    # 3. Categorize & summarize
    def classify(title):
        t = title.lower()
        if "passport" in t:
            return "Club Passport"
        if "teammate chain" in t or "chain" in t:
            return "Teammate Chain"
        if "career path backwards" in t or "career" in t or "mystery player" in t:
            return "Career Path / Mystery Player"
        if "record transfers" in t or "transfer" in t:
            return "Record Transfers"
        if "scored the most goals" in t or "top scorers" in t or "scorers" in t:
            return "Top Scorers"
        if "transferred to" in t or "destination" in t:
            return "Transfer Destination"
        if "manchester city" in t or "bayern" in t or "super-sub" in t or "barella" in t:
            return "Star Player / Big Club Hook"
        return "Other / Trivia"

    cats = defaultdict(lambda: {"count": 0, "views": 0, "likes": 0})
    for v in videos:
        c = classify(v["title"])
        cats[c]["count"] += 1
        cats[c]["views"] += v["views"]
        cats[c]["likes"] += v["likes"]

    print("\n--- Performance by Format ---")
    print(f"{'Format':32s} | {'Count':5s} | {'Total Views':11s} | {'Avg Views':9s} | {'Likes':5s}")
    print("-" * 70)
    for c, data in sorted(cats.items(), key=lambda x: x[1]["views"], reverse=True):
        avg_v = data["views"] / data["count"] if data["count"] else 0
        print(
            f"{c:32s} | {data['count']:5d} | {data['views']:11,d} | {avg_v:9.1f} | {data['likes']:5d}"
        )

    # Top 5 videos
    print("\n--- Top 5 Videos ---")
    for v in sorted(videos, key=lambda x: x["views"], reverse=True)[:5]:
        print(
            f"🔥 {v['views']:5,d} views | {v['likes']:2d} likes | {v['publishedAt'][:10]} | {v['title']}"
        )

    # 4. Try YouTube Analytics API v2
    print("\n--- YouTube Analytics API (v2) Reports ---")
    try:
        yt_analytics = googleapiclient.discovery.build("youtubeAnalytics", "v2", credentials=creds)
        now_utc = datetime.now(UTC)
        start_date = (now_utc - timedelta(days=60)).strftime("%Y-%m-%d")
        end_date = now_utc.strftime("%Y-%m-%d")
        report = (
            yt_analytics.reports()
            .query(
                ids="channel==MINE",
                startDate=start_date,
                endDate=end_date,
                metrics="views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost",
                dimensions="day",
                sort="day",
            )
            .execute()
        )
        rows = report.get("rows", [])
        total_mins = sum(r[2] for r in rows) if rows else 0
        print("✅ YouTube Analytics API connected successfully!")
        print(f"Report period: {start_date} to {end_date}")
        print(f"Total Watch Time: {total_mins:.1f} minutes")
    except Exception as e:
        print(f"ℹ️ YouTube Analytics API v2 requires scope approval: {e}")
        print(
            "💡 Run with `--reauth-youtube` to grant YouTube Analytics permissions in your browser."
        )


def fetch_media_insights(media_id, media_product_type, access_token):
    """Fetches insights for an individual IG Reel or Post."""
    if media_product_type == "REELS":
        metrics = (
            "views,reach,saved,shares,total_interactions,ig_reels_avg_watch_time,reels_skip_rate"
        )
    else:
        metrics = "reach,saved,shares,total_interactions"

    query = urllib.parse.urlencode({"metric": metrics})
    url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(media_id), safe='')}/insights?{query}"
    try:
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {access_token}"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            res = json.loads(resp.read().decode("utf-8"))
        insights_data = {}
        for item in res.get("data", []):
            name = item.get("name")
            values = item.get("values", [{}])
            val = values[0].get("value") if values else item.get("value", 0)
            if name == "ig_reels_avg_watch_time" and isinstance(val, (int, float)) and val > 100:
                val = round(val / 1000.0, 2)
            insights_data[name] = val
        return insights_data
    except Exception:
        return None


def analyze_instagram():
    if not os.path.exists(IG_CONFIG_FILE):
        print("❌ private/instagram_config.json not found.")
        return

    with open(IG_CONFIG_FILE) as f:
        ig_cfg = json.load(f)

    access_token = ig_cfg.get("access_token")
    ig_user_id = ig_cfg.get("ig_user_id")

    print("\n" + "=" * 70)
    print("📸 INSTAGRAM ACCOUNT & CONTENT PERFORMANCE")
    print("=" * 70)

    # 1. Profile Info
    profile_query = urllib.parse.urlencode(
        {
            "fields": "username,name,biography,followers_count,follows_count,media_count",
        }
    )
    url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}?{profile_query}"
    try:
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {access_token}"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            profile = json.loads(resp.read().decode("utf-8"))
        print(f"Username:    @{profile.get('username')}")
        print(f"Name:        {profile.get('name')}")
        print(f"Followers:   {profile.get('followers_count')}")
        print(f"Following:   {profile.get('follows_count')}")
        print(f"Total Posts: {profile.get('media_count')}")
    except Exception as e:
        print("Error fetching Instagram profile:", e)
        return

    # 2. Fetch Media List
    media_query = urllib.parse.urlencode(
        {
            "fields": "id,caption,media_type,media_product_type,like_count,comments_count,timestamp,permalink",
            "limit": 60,
        }
    )
    media_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}/media?{media_query}"
    try:
        req = urllib.request.Request(media_url, headers={"Authorization": f"Bearer {access_token}"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            media_items = json.loads(resp.read().decode("utf-8")).get("data", [])
    except Exception as e:
        print("Error fetching Instagram media:", e)
        return

    total_likes = sum(m.get("like_count", 0) for m in media_items)
    total_comments = sum(m.get("comments_count", 0) for m in media_items)

    print(f"\n--- Recent Posts Analyzed: {len(media_items)} ---")
    print(f"Total Likes Received:    {total_likes}")
    print(f"Total Comments Received: {total_comments}")
    if media_items:
        print(f"Avg Likes per Post:      {total_likes / len(media_items):.2f}")

    # 3. Check for instagram_manage_insights by sampling the first media item
    has_insights = False
    enriched_items = []
    if media_items:
        first_insights = fetch_media_insights(
            media_items[0]["id"], media_items[0].get("media_product_type"), access_token
        )
        if first_insights is not None:
            has_insights = True
            print(
                "✅ Instagram Insights API connected successfully (`instagram_manage_insights` active)!"
            )
            print("Fetching metrics (reach, views, saves, shares, retention) concurrently...")
            import concurrent.futures

            def get_enriched(m):
                ins = fetch_media_insights(m["id"], m.get("media_product_type"), access_token) or {}
                m_copy = dict(m)
                m_copy.update(ins)
                return m_copy

            with concurrent.futures.ThreadPoolExecutor(max_workers=10) as executor:
                enriched_items = list(executor.map(get_enriched, media_items))

    if has_insights and enriched_items:
        total_views = sum(m.get("views", 0) for m in enriched_items)
        total_reach = sum(m.get("reach", 0) for m in enriched_items)
        total_saves = sum(m.get("saved", 0) for m in enriched_items)
        total_shares = sum(m.get("shares", 0) for m in enriched_items)

        print("\n--- Aggregated Video Reach & Engagement ---")
        print(f"Total Views:             {total_views:,}")
        print(f"Total Accounts Reached:  {total_reach:,}")
        print(f"Total Saves:             {total_saves:,}")
        print(f"Total Shares:            {total_shares:,}")

        # Top Reels by Reach
        print("\n--- Top Reels by Reach & Views ---")
        top_by_reach = sorted(enriched_items, key=lambda x: x.get("reach", 0), reverse=True)[:7]
        for m in top_by_reach:
            cap = (m.get("caption") or "").split("\n")[0][:38]
            reach = m.get("reach", 0)
            views = m.get("views", 0)
            saves = m.get("saved", 0)
            shares = m.get("shares", 0)
            likes = m.get("like_count", 0)
            avg_wt = m.get("ig_reels_avg_watch_time", 0)
            wt_str = f"avg {avg_wt:.1f}s" if avg_wt else ""
            print(
                f"🔥 {reach:4d} reach | {views:4d} views | {likes:2d} likes | {saves:2d} saves | {shares:2d} shares | {wt_str:9s} | {cap}"
            )

        # Top Reels by Saves & Shares (Algorithmic Super-Signals)
        print("\n--- Top Reels by Retention & Saves ---")
        top_by_shares = sorted(
            enriched_items, key=lambda x: x.get("ig_reels_avg_watch_time", 0), reverse=True
        )[:7]
        for m in top_by_shares:
            cap = (m.get("caption") or "").split("\n")[0][:38]
            saves = m.get("saved", 0)
            shares = m.get("shares", 0)
            avg_wt = m.get("ig_reels_avg_watch_time", 0)
            skip = m.get("reels_skip_rate")
            skip_str = f"skip {skip}%" if skip is not None else ""
            wt_str = f"avg {avg_wt:.1f}s" if avg_wt else ""
            print(
                f"💎 {wt_str:9s} | {skip_str:10s} | {saves:2d} saves | {shares:2d} shares | {m.get('timestamp')[:10]} | {cap}"
            )

    else:
        # Fallback to standard post engagement
        print("\n--- Top Engaged Posts ---")
        for m in sorted(media_items, key=lambda x: x.get("like_count", 0), reverse=True)[:5]:
            cap = (m.get("caption") or "").split("\n")[0][:45]
            print(
                f"❤️ {m.get('like_count', 0):2d} likes | {m.get('comments_count', 0):2d} comments | {m.get('timestamp')[:10]} | {cap}"
            )


def fetch_outreach_attribution(webhook_url=None, admin_token=None, timeout=15):
    """Fetch aggregate outreach referral & conversion attribution from the Analytics GAS endpoint."""
    resolved_url = (
        webhook_url
        or os.getenv("PLAYMAKER_ANALYTICS_WEBHOOK_URL")
        or os.getenv("GAS_WEBHOOK_URL")
        or DEFAULT_ANALYTICS_WEBHOOK_URL
    ).strip()
    resolved_token = (
        admin_token or os.getenv("ADMIN_API_TOKEN") or os.getenv("PLAYMAKER_ADMIN_API_TOKEN") or ""
    ).strip()

    if not resolved_url or not resolved_token:
        return {
            "available": False,
            "reason": "missing_config",
            "totals": {
                "cookieless_landings": 0,
                "consented_visits": 0,
                "game_starts": 0,
                "press_kit_downloads": 0,
                "active_partners": 0,
                "active_campaigns": 0,
                "last_referral_at": "",
            },
            "partners": [],
            "by_segment": [],
        }

    try:
        payload = post_gas_json(
            resolved_url,
            {
                "type": "get_outreach_attribution",
                "adminToken": resolved_token,
            },
            expected_statuses=("success",),
            timeout=timeout,
            max_retries=3,
            initial_backoff_seconds=1.0,
            max_backoff_seconds=8.0,
            max_total_backoff_seconds=15.0,
            context_label="get_outreach_attribution",
        )
    except GasHttpError as e:
        return {
            "available": False,
            "error": str(e),
            "totals": {
                "cookieless_landings": 0,
                "consented_visits": 0,
                "game_starts": 0,
                "press_kit_downloads": 0,
                "active_partners": 0,
                "active_campaigns": 0,
                "last_referral_at": "",
            },
            "partners": [],
            "by_segment": [],
        }
    except Exception as e:
        return {
            "available": False,
            "error": str(e),
            "totals": {
                "cookieless_landings": 0,
                "consented_visits": 0,
                "game_starts": 0,
                "press_kit_downloads": 0,
                "active_partners": 0,
                "active_campaigns": 0,
                "last_referral_at": "",
            },
            "partners": [],
            "by_segment": [],
        }

    totals = payload.get("totals") or {}
    partners = payload.get("partners") or []
    by_segment = payload.get("bySegment") or payload.get("by_segment") or []
    return {
        "available": True,
        "generated_at": payload.get("generatedAt", ""),
        "totals": {
            "cookieless_landings": int(totals.get("cookieless_landings", 0) or 0),
            "consented_visits": int(totals.get("consented_visits", 0) or 0),
            "game_starts": int(totals.get("game_starts", 0) or 0),
            "press_kit_downloads": int(totals.get("press_kit_downloads", 0) or 0),
            "active_partners": int(totals.get("active_partners", len(partners)) or 0),
            "active_campaigns": int(totals.get("active_campaigns", 0) or 0),
            "last_referral_at": str(totals.get("last_referral_at", "") or ""),
        },
        "partners": partners,
        "by_segment": by_segment,
    }


def analyze_outreach_attribution(webhook_url=None, admin_token=None):
    print("\n" + "=" * 70)
    print("📬 OUTREACH REFERRAL & CONVERSION ATTRIBUTION")
    print("=" * 70)
    data = fetch_outreach_attribution(webhook_url=webhook_url, admin_token=admin_token)
    if not data.get("available"):
        reason = data.get("error") or data.get("reason") or "unavailable"
        print(
            f"ℹ️ Outreach attribution unavailable ({reason}). Set ADMIN_API_TOKEN to fetch live rollup."
        )
        return data

    totals = data["totals"]
    print(f"Active Partners:       {totals['active_partners']}")
    print(f"Active Campaigns:      {totals['active_campaigns']}")
    print(f"Cookieless Landings:   {totals['cookieless_landings']:,}")
    print(f"Consented Visits:      {totals['consented_visits']:,}")
    print(f"Game Starts:           {totals['game_starts']:,}")
    print(f"Press-Kit Downloads:   {totals['press_kit_downloads']:,}")
    print(f"Last Referral At:      {totals['last_referral_at'] or 'N/A'}")

    partners = sorted(
        data.get("partners", []),
        key=lambda p: (
            int(p.get("cookieless_landings", 0) or 0) + int(p.get("consented_visits", 0) or 0),
            int(p.get("game_starts", 0) or 0),
        ),
        reverse=True,
    )
    if partners:
        print("\n--- Top Outreach Partners ---")
        print(
            f"{'Partner (utm_source)':28s} | {'Landings':8s} | {'Visits':6s} | {'Starts':6s} | {'PressKit':8s}"
        )
        print("-" * 70)
        for p in partners[:15]:
            print(
                f"{str(p.get('utm_source', ''))[:28]:28s} | "
                f"{int(p.get('cookieless_landings', 0) or 0):8d} | "
                f"{int(p.get('consented_visits', 0) or 0):6d} | "
                f"{int(p.get('game_starts', 0) or 0):6d} | "
                f"{int(p.get('press_kit_downloads', 0) or 0):8d}"
            )
    return data


def main():
    parser = argparse.ArgumentParser(
        description="FootyArcade Social Media & Outreach Analytics Tool"
    )
    parser.add_argument("--youtube", action="store_true", help="Analyze YouTube performance")
    parser.add_argument("--instagram", action="store_true", help="Analyze Instagram performance")
    parser.add_argument(
        "--outreach", action="store_true", help="Fetch and display outreach referral attribution"
    )
    parser.add_argument(
        "--reauth-youtube", action="store_true", help="Re-authenticate YouTube with upgraded scopes"
    )
    args = parser.parse_args()

    run_all = (
        not args.youtube and not args.instagram and not args.outreach and not args.reauth_youtube
    )

    if args.reauth_youtube or args.youtube or run_all:
        analyze_youtube(force_reauth=args.reauth_youtube)

    if args.instagram or run_all:
        analyze_instagram()

    if args.outreach or run_all:
        analyze_outreach_attribution()


if __name__ == "__main__":
    main()

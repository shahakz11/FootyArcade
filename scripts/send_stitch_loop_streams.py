#!/usr/bin/env python3
"""Collect Football project data streams and send them to Stitch Loop."""

import argparse
import csv
import json
import os
import re
import subprocess
import sys
from datetime import datetime, UTC
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from fetch_analytics import fetch_outreach_attribution  # noqa: E402


def _ensure_large_csv_field_limit() -> None:
    limit = sys.maxsize
    while limit > 131072:
        try:
            csv.field_size_limit(limit)
            return
        except OverflowError:
            limit //= 10


def count_csv_rows(path: Path) -> int:
    if not path.exists():
        return 0
    _ensure_large_csv_field_limit()
    with path.open("r", encoding="utf-8", errors="ignore") as f:
        return max(0, sum(1 for _ in csv.reader(f)) - 1)


def collect_puzzle_schedule_health() -> dict:
    ledger_path = ROOT / "data" / "puzzle_schedule_ledger.json"
    ledger_summary = {"exists": ledger_path.exists()}
    if ledger_path.exists():
        try:
            data = json.loads(ledger_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                ledger_summary["keys"] = list(data.keys())[:20]
                ledger_summary["entry_count"] = len(data)
            elif isinstance(data, list):
                ledger_summary["entry_count"] = len(data)
        except Exception as e:
            ledger_summary["error"] = str(e)

    daily_csvs = {}
    for p in sorted(ROOT.glob("daily_*.csv")):
        daily_csvs[p.name] = {
            "rows": count_csv_rows(p),
            "modified_utc": datetime.fromtimestamp(p.stat().st_mtime, tz=UTC).isoformat(),
        }

    return {
        "dataSource": "football-puzzle-schedule-health",
        "description": "Daily football puzzle CSV row counts, modification timestamps, and schedule ledger summary.",
        "annotations": {"project": "football", "stream": "puzzle_schedule_health"},
        "data": {
            "collected_at_utc": datetime.now(UTC).isoformat(),
            "ledger": ledger_summary,
            "daily_csvs": daily_csvs,
        },
    }


def collect_games_and_reports() -> dict:
    games_json = ROOT / "games.json"
    games_summary = {"exists": games_json.exists()}
    if games_json.exists():
        try:
            data = json.loads(games_json.read_text(encoding="utf-8"))
            if isinstance(data, list):
                games_summary["count"] = len(data)
            elif isinstance(data, dict):
                games_summary["keys"] = list(data.keys())[:30]
                games_summary["count"] = len(data)
        except Exception as e:
            games_summary["error"] = str(e)

    reports_dir = ROOT / "reports"
    report_files = []
    if reports_dir.exists():
        for p in sorted(reports_dir.iterdir()):
            if p.is_file():
                report_files.append(
                    {
                        "name": p.name,
                        "size_bytes": p.stat().st_size,
                        "modified_utc": datetime.fromtimestamp(
                            p.stat().st_mtime, tz=UTC
                        ).isoformat(),
                    }
                )

    return {
        "dataSource": "football-games-and-reports",
        "description": "Football games.json catalog summary and reports directory inventory.",
        "annotations": {"project": "football", "stream": "games_and_reports"},
        "data": {
            "collected_at_utc": datetime.now(UTC).isoformat(),
            "games_json": games_summary,
            "reports": report_files[:50],
        },
    }


def collect_shorts_and_outreach() -> dict:
    shorts_dir = ROOT / "output_shorts"
    shorts_count = 0
    latest_shorts = []
    if shorts_dir.exists():
        files = [p for p in shorts_dir.rglob("*") if p.is_file()]
        shorts_count = len(files)
        files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        latest_shorts = [
            {
                "name": p.name,
                "size_bytes": p.stat().st_size,
                "modified_utc": datetime.fromtimestamp(p.stat().st_mtime, tz=UTC).isoformat(),
            }
            for p in files[:10]
        ]

    en_leads = ROOT / "outreach_english_leads.csv"
    es_leads = ROOT / "outreach_spanish_leads.csv"
    attribution = fetch_outreach_attribution()
    attribution_summary = {
        "available": bool(attribution.get("available")),
        "generated_at": attribution.get("generated_at", ""),
        "totals": attribution.get(
            "totals",
            {
                "cookieless_landings": 0,
                "consented_visits": 0,
                "game_starts": 0,
                "press_kit_downloads": 0,
                "active_partners": 0,
                "active_campaigns": 0,
                "last_referral_at": "",
            },
        ),
        "top_partners": sorted(
            attribution.get("partners", []),
            key=lambda p: (
                int(p.get("cookieless_landings", 0) or 0) + int(p.get("consented_visits", 0) or 0),
                int(p.get("game_starts", 0) or 0),
            ),
            reverse=True,
        )[:10],
    }
    if attribution.get("reason"):
        attribution_summary["reason"] = attribution["reason"]
    if attribution.get("error"):
        attribution_summary["error"] = attribution["error"]

    return {
        "dataSource": "football-shorts-and-outreach",
        "description": (
            "Output shorts video count/latest files, English/Spanish outreach lead counts, "
            "and live outreach referral/conversion attribution totals."
        ),
        "annotations": {"project": "football", "stream": "shorts_and_outreach"},
        "data": {
            "collected_at_utc": datetime.now(UTC).isoformat(),
            "output_shorts_count": shorts_count,
            "latest_shorts": latest_shorts,
            "outreach_leads": {
                "english_rows": count_csv_rows(en_leads),
                "spanish_rows": count_csv_rows(es_leads),
            },
            "outreach_attribution": attribution_summary,
        },
    }


def collect_backend_status() -> dict:
    return {
        "dataSource": "football-backend-config-snapshot",
        "description": "Snapshot of Firebase, Supabase, and Google Apps Script configuration presence in the Football repo.",
        "annotations": {"project": "football", "stream": "backend_config"},
        "data": {
            "collected_at_utc": datetime.now(UTC).isoformat(),
            "firebase_configured": (ROOT / "firebase.json").exists(),
            "firebaserc_configured": (ROOT / ".firebaserc").exists(),
            "supabase_dir_exists": (ROOT / "supabase").exists(),
            "gas_dir_exists": (ROOT / "gas").exists(),
        },
    }


def _parse_iso_utc(raw_ts: str | None) -> datetime | None:
    if not raw_ts or not isinstance(raw_ts, str):
        return None
    try:
        dt = datetime.fromisoformat(raw_ts.strip())
        return dt.astimezone(UTC) if dt.tzinfo else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _hour_bucket_utc(hour: int) -> str:
    if hour < 6:
        return "00-05_utc"
    if hour < 12:
        return "06-11_utc"
    if hour < 18:
        return "12-17_utc"
    return "18-23_utc"


def _summarize_social_items(items: list[dict], platform: str) -> dict:
    """Aggregate views, engagement, weekday, and UTC hour-bucket performance for Stitch Loop."""
    weekday_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    by_weekday = {d: {"posts": 0, "total_views": 0} for d in weekday_names}
    by_bucket = {
        b: {"posts": 0, "total_views": 0}
        for b in ("00-05_utc", "06-11_utc", "12-17_utc", "18-23_utc")
    }
    scored = []
    total_views = 0
    total_likes = 0
    total_comments = 0

    for item in items:
        if not isinstance(item, dict):
            continue
        stats = item.get("statistics") if isinstance(item.get("statistics"), dict) else {}
        snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}

        if platform == "youtube":
            label = str(item.get("title") or snippet.get("title") or "").strip()[:80]
            views = int(item.get("views", stats.get("viewCount", 0)) or 0)
            likes = int(item.get("likes", stats.get("likeCount", 0)) or 0)
            comments = int(item.get("comments", stats.get("commentCount", 0)) or 0)
            ts_raw = item.get("publishedAt") or snippet.get("publishedAt")
        else:
            label = str(item.get("caption") or "").strip()[:80]
            views = int(item.get("views", item.get("plays", item.get("impressions", 0))) or 0)
            likes = int(item.get("likes", item.get("like_count", 0)) or 0)
            comments = int(item.get("comments", item.get("comments_count", 0)) or 0)
            ts_raw = item.get("timestamp") or item.get("publishedAt")

        total_views += views
        total_likes += likes
        total_comments += comments

        dt = _parse_iso_utc(ts_raw)
        if dt is not None:
            wd = weekday_names[dt.weekday()]
            by_weekday[wd]["posts"] += 1
            by_weekday[wd]["total_views"] += views
            bucket = _hour_bucket_utc(dt.hour)
            by_bucket[bucket]["posts"] += 1
            by_bucket[bucket]["total_views"] += views

        scored.append(
            {
                "label": label,
                "views": views,
                "likes": likes,
                "comments": comments,
                "published_utc": dt.isoformat() if dt else "",
            }
        )

    post_count = len(scored)
    for stats_map in (by_weekday, by_bucket):
        for entry in stats_map.values():
            entry["avg_views"] = (
                round(entry["total_views"] / entry["posts"], 1) if entry["posts"] else 0.0
            )

    ranked = sorted(scored, key=lambda x: (x["views"], x["likes"]), reverse=True)
    return {
        "total_views": total_views,
        "avg_views": round(total_views / post_count, 1) if post_count else 0.0,
        "total_likes": total_likes,
        "total_comments": total_comments,
        "by_weekday": by_weekday,
        "by_utc_hour_bucket": by_bucket,
        "top_performers": ranked[:5],
        "bottom_performers": list(reversed(ranked[-3:])) if len(ranked) > 5 else [],
    }


def collect_social_media_performance() -> dict:
    """Collect YouTube, Instagram, and TikTok content & performance from local caches and ledgers."""
    private_dir = ROOT / "private"
    yt_cache_path = private_dir / "youtube_videos_cache.json"
    ig_cache_path = private_dir / "instagram_videos_cache.json"
    ig_ledger_path = private_dir / "instagram_ledger.json"
    tt_ledger_path = private_dir / "tiktok_ledger.json"

    yt_summary = {"exists": yt_cache_path.exists()}
    if yt_cache_path.exists():
        try:
            yt_data = json.loads(yt_cache_path.read_text(encoding="utf-8"))
            videos = (
                yt_data
                if isinstance(yt_data, list)
                else yt_data.get("items", yt_data.get("videos", []))
            )
            if isinstance(videos, list):
                yt_summary["cached_video_count"] = len(videos)
                yt_summary["recent_titles"] = [
                    v.get("title") or v.get("snippet", {}).get("title")
                    for v in videos[:5]
                    if isinstance(v, dict)
                ]
                yt_summary["performance"] = _summarize_social_items(videos, "youtube")
        except Exception as e:
            yt_summary["error"] = str(e)

    ig_summary = {"exists": ig_cache_path.exists()}
    if ig_cache_path.exists():
        try:
            ig_data = json.loads(ig_cache_path.read_text(encoding="utf-8"))
            media = (
                ig_data
                if isinstance(ig_data, list)
                else ig_data.get("data", ig_data.get("media", []))
            )
            if isinstance(media, list):
                ig_summary["cached_media_count"] = len(media)
                ig_summary["recent_captions"] = [
                    (m.get("caption") or "")[:80] for m in media[:5] if isinstance(m, dict)
                ]
                ig_summary["performance"] = _summarize_social_items(media, "instagram")
        except Exception as e:
            ig_summary["error"] = str(e)

    if ig_ledger_path.exists():
        try:
            ig_ledger = json.loads(ig_ledger_path.read_text(encoding="utf-8"))
            ig_summary["ledger_entries"] = (
                len(ig_ledger) if isinstance(ig_ledger, (list, dict)) else 0
            )
        except Exception:
            pass

    tt_summary = {"exists": tt_ledger_path.exists()}
    if tt_ledger_path.exists():
        try:
            tt_ledger = json.loads(tt_ledger_path.read_text(encoding="utf-8"))
            tt_summary["ledger_entries"] = (
                len(tt_ledger) if isinstance(tt_ledger, (list, dict)) else 0
            )
        except Exception:
            pass

    return {
        "dataSource": "football-social-media-performance",
        "description": (
            "YouTube, Instagram, and TikTok cached content counts, engagement metrics, "
            "weekday/UTC-hour performance buckets, top/bottom performers, and upload ledger summaries."
        ),
        "annotations": {"project": "football", "stream": "social_media_performance"},
        "data": {
            "collected_at_utc": datetime.now(UTC).isoformat(),
            "youtube": yt_summary,
            "instagram": ig_summary,
            "tiktok": tt_summary,
        },
    }


def _extract_low_ctr_pages(
    page_rows: list[dict], min_impressions: int = 20, max_ctr: float = 0.05
) -> list[dict]:
    """Identify high-impression, low-CTR pages as direct SEO/UX optimization candidates."""
    candidates = [
        row
        for row in page_rows
        if row.get("impressions", 0) >= min_impressions and row.get("ctr", 1.0) < max_ctr
    ]
    candidates.sort(key=lambda r: r.get("impressions", 0), reverse=True)
    return candidates[:10]


def _normalize_ga4_property_id(raw_property_id: str | None) -> str:
    """Normalize a GA4 property ID to 'properties/<id>' or return empty string if unset."""
    cleaned = (raw_property_id or "").strip()
    if not cleaned:
        return ""
    if cleaned.startswith("properties/"):
        cleaned = cleaned[len("properties/") :].strip()
    return f"properties/{cleaned}" if cleaned.isdigit() else ""


GA4_SHARE_EVENTS: frozenset[str] = frozenset(
    {"share", "daily_scorecard_share", "open_challenge_shared"}
)


def _compute_ga4_funnel_rates(event_counts: dict[str, int], sessions: int) -> dict:
    """Compute Playmaker gameplay funnel ratios from GA4 event totals."""
    game_starts = int(event_counts.get("game_start", 0) or 0)
    game_ends = int(event_counts.get("game_end", 0) or 0)
    shares = sum(int(event_counts.get(name, 0) or 0) for name in GA4_SHARE_EVENTS)
    starts_per_session = round(game_starts / sessions, 4) if sessions > 0 else 0.0
    return {
        "game_starts": game_starts,
        "game_ends": game_ends,
        "share_events": shares,
        "game_starts_per_session": starts_per_session,
        "multi_game_sessions_per_visit": starts_per_session,
        "completion_rate": round(game_ends / game_starts, 4) if game_starts > 0 else 0.0,
        "shares_per_completion": round(shares / game_ends, 4) if game_ends > 0 else 0.0,
    }


def _compute_ga4_returning_metrics(rows: list[dict]) -> dict:
    """Compute new vs. returning user counts and returning-user rate from GA4 newVsReturning rows."""
    new_users = 0
    returning_users = 0
    for row in rows:
        dims = row.get("dimensionValues", [])
        vals = row.get("metricValues", [])
        bucket = (dims[0].get("value", "") if dims else "").strip().lower()
        users = int(float(vals[0]["value"])) if vals else 0
        if bucket == "returning":
            returning_users += users
        elif bucket == "new":
            new_users += users
    total_classified = new_users + returning_users
    returning_rate = round(returning_users / total_classified, 4) if total_classified > 0 else 0.0
    return {
        "new_users": new_users,
        "returning_users": returning_users,
        "returning_user_rate": returning_rate,
    }


def _extract_first_metric_int(report_resp: dict) -> int:
    """Extract the first integer metric value from a GA4 runReport response."""
    rows = report_resp.get("rows", []) if isinstance(report_resp, dict) else []
    if not rows:
        return 0
    metric_values = rows[0].get("metricValues", [])
    return int(float(metric_values[0]["value"])) if metric_values else 0


def _compute_organic_funnel(
    organic_landing_sessions: int, organic_sessions_with_guess: int
) -> dict:
    """Compute Organic Search landing-to-first-guess conversion metrics."""
    landing = max(0, int(organic_landing_sessions or 0))
    with_guess = max(0, int(organic_sessions_with_guess or 0))
    rate = round(with_guess / landing, 4) if landing > 0 else 0.0
    return {
        "organic_landing_sessions": landing,
        "organic_sessions_with_guess": with_guess,
        "organic_landing_to_first_guess_rate": rate,
    }


def _collect_ga4_window(
    properties_api,
    property_resource: str,
    start_date_iso: str,
    end_date_iso: str,
    *,
    include_pages: bool = False,
    include_retention: bool = True,
) -> dict:
    """Query GA4 Data API v1beta for a single date window."""
    date_ranges = [{"startDate": start_date_iso, "endDate": end_date_iso}]

    overview_resp = properties_api.runReport(
        property=property_resource,
        body={
            "dateRanges": date_ranges,
            "metrics": [
                {"name": "sessions"},
                {"name": "activeUsers"},
                {"name": "screenPageViews"},
                {"name": "engagementRate"},
                {"name": "averageSessionDuration"},
                {"name": "eventCount"},
            ],
        },
    ).execute()
    overview_rows = overview_resp.get("rows", [])
    mv = overview_rows[0].get("metricValues", []) if overview_rows else []
    sessions = int(float(mv[0]["value"])) if len(mv) > 0 else 0
    active_users = int(float(mv[1]["value"])) if len(mv) > 1 else 0
    page_views = int(float(mv[2]["value"])) if len(mv) > 2 else 0
    engagement_rate = round(float(mv[3]["value"]), 4) if len(mv) > 3 else 0.0
    avg_session_sec = round(float(mv[4]["value"]), 1) if len(mv) > 4 else 0.0
    total_events = int(float(mv[5]["value"])) if len(mv) > 5 else 0

    events_resp = properties_api.runReport(
        property=property_resource,
        body={
            "dateRanges": date_ranges,
            "dimensions": [{"name": "eventName"}],
            "metrics": [{"name": "eventCount"}, {"name": "activeUsers"}],
            "orderBys": [{"metric": {"metricName": "eventCount"}, "desc": True}],
            "limit": 100,
        },
    ).execute()
    top_events = []
    event_counts = {}
    for row in events_resp.get("rows", []):
        name = row["dimensionValues"][0]["value"]
        count = int(float(row["metricValues"][0]["value"]))
        users = int(float(row["metricValues"][1]["value"]))
        if len(top_events) < 25:
            top_events.append({"event": name, "count": count, "users": users})
        event_counts[name] = count

    top_pages = []
    if include_pages:
        pages_resp = properties_api.runReport(
            property=property_resource,
            body={
                "dateRanges": date_ranges,
                "dimensions": [{"name": "pagePath"}],
                "metrics": [
                    {"name": "sessions"},
                    {"name": "activeUsers"},
                    {"name": "screenPageViews"},
                    {"name": "engagementRate"},
                ],
                "orderBys": [{"metric": {"metricName": "sessions"}, "desc": True}],
                "limit": 15,
            },
        ).execute()
        top_pages = [
            {
                "path": row["dimensionValues"][0]["value"],
                "sessions": int(float(row["metricValues"][0]["value"])),
                "users": int(float(row["metricValues"][1]["value"])),
                "views": int(float(row["metricValues"][2]["value"])),
                "engagement_rate": round(float(row["metricValues"][3]["value"]), 4),
            }
            for row in pages_resp.get("rows", [])
        ]

    retention = None
    if include_retention:
        retention_resp = properties_api.runReport(
            property=property_resource,
            body={
                "dateRanges": date_ranges,
                "dimensions": [{"name": "newVsReturning"}],
                "metrics": [{"name": "activeUsers"}, {"name": "sessions"}],
            },
        ).execute()
        retention = _compute_ga4_returning_metrics(retention_resp.get("rows", []))

    organic_channel_filter = {
        "filter": {
            "fieldName": "sessionDefaultChannelGroup",
            "stringFilter": {
                "matchType": "EXACT",
                "value": "Organic Search",
            },
        }
    }
    organic_sessions_resp = properties_api.runReport(
        property=property_resource,
        body={
            "dateRanges": date_ranges,
            "metrics": [{"name": "sessions"}],
            "dimensionFilter": organic_channel_filter,
        },
    ).execute()
    organic_guess_resp = properties_api.runReport(
        property=property_resource,
        body={
            "dateRanges": date_ranges,
            "metrics": [{"name": "sessions"}],
            "dimensionFilter": {
                "andGroup": {
                    "expressions": [
                        organic_channel_filter,
                        {
                            "filter": {
                                "fieldName": "eventName",
                                "inListFilter": {
                                    "values": ["game_start", "guess"],
                                },
                            }
                        },
                    ]
                }
            },
        },
    ).execute()
    organic_funnel = _compute_organic_funnel(
        _extract_first_metric_int(organic_sessions_resp),
        _extract_first_metric_int(organic_guess_resp),
    )

    funnel = _compute_ga4_funnel_rates(event_counts, sessions)
    return {
        "period": f"{start_date_iso} to {end_date_iso}",
        "overview": {
            "sessions": sessions,
            "active_users": active_users,
            "page_views": page_views,
            "engagement_rate": engagement_rate,
            "avg_session_duration_sec": avg_session_sec,
            "total_events": total_events,
        },
        "funnel": funnel,
        "organic_funnel": organic_funnel,
        "retention": retention,
        "top_events": top_events,
        "top_pages": top_pages,
    }


def _format_ga4_error(exc: Exception) -> str:
    """Format GA4 API errors with actionable enablement or IAM guidance on HTTP 403 failures."""
    status = getattr(getattr(exc, "resp", None), "status", None)
    msg = str(exc)
    msg_upper = msg.upper()
    is_service_disabled = "SERVICE_DISABLED" in msg_upper or (
        ("ANALYTICSDATA.GOOGLEAPIS.COM" in msg_upper or "GOOGLE ANALYTICS DATA API" in msg_upper)
        and ("DISABLED" in msg_upper or "HAS NOT BEEN USED IN PROJECT" in msg_upper)
    )
    if is_service_disabled:
        url_match = re.search(
            r"https://console\.(?:developers|cloud)\.google\.com/apis/(?:api|library)/"
            r"analyticsdata\.googleapis\.com[^\s'\"\)\]},>]*",
            msg,
        )
        if url_match:
            enable_url = url_match.group(0).rstrip(".,;")
        else:
            proj_match = re.search(
                r"(?:projects/|project[\s=]+|containerInfo['\"]?\s*:\s*['\"]?)(\d+)",
                msg,
                flags=re.IGNORECASE,
            )
            if proj_match:
                enable_url = (
                    "https://console.developers.google.com/apis/api/"
                    f"analyticsdata.googleapis.com/overview?project={proj_match.group(1)}"
                )
            else:
                enable_url = (
                    "https://console.developers.google.com/apis/api/"
                    "analyticsdata.googleapis.com/overview"
                )
        return (
            "GA4 Data API is disabled (HTTP 403 SERVICE_DISABLED): enable "
            f"analyticsdata.googleapis.com in Google Cloud Console at {enable_url} "
            f"and retry. Details: {msg}"
        )
    if status == 403 or "403" in msg or "PERMISSION_DENIED" in msg_upper:
        return (
            "GA4 Data API permission denied (HTTP 403): grant Viewer access on the GA4 property "
            f"to the service account. Details: {msg}"
        )
    return msg


def _collect_ga4_report(
    sa_path: Path | None,
    raw_property_id: str | None,
    start_date_iso: str,
    end_date_iso: str,
    analytics_service=None,
    *,
    start_date_7d_iso: str | None = None,
    configured_via_env: bool | None = None,
) -> dict:
    """Fetch GA4 overview, top events, funnel ratios, retention, and top pages via GA4 Data API v1beta."""
    property_resource = _normalize_ga4_property_id(raw_property_id)
    is_configured_via_env = (
        bool(configured_via_env) if configured_via_env is not None else bool(property_resource)
    )
    summary = {
        "available": False,
        "configured_via_env": is_configured_via_env,
        "property_id": property_resource.split("/", 1)[1] if property_resource else "unset",
    }
    if not property_resource:
        msg = (
            "Set GA4_PROPERTY_ID to your numeric GA4 Property ID "
            "(Admin -> Property details for G-8BC1041NX3)."
        )
        summary["reason"] = msg
        summary["error"] = msg
        return summary
    if analytics_service is None and sa_path is None:
        msg = "Service account JSON not found (footyarcade-gsc-sa.json)."
        summary["reason"] = msg
        summary["error"] = msg
        return summary

    try:
        if analytics_service is None:
            from google.oauth2 import service_account
            from googleapiclient.discovery import build

            creds = service_account.Credentials.from_service_account_file(
                str(sa_path),
                scopes=["https://www.googleapis.com/auth/analytics.readonly"],
            )
            analytics_service = build("analyticsdata", "v1beta", credentials=creds)

        properties_api = analytics_service.properties()
        include_windows = bool(start_date_7d_iso)

        w28 = _collect_ga4_window(
            properties_api,
            property_resource,
            start_date_iso,
            end_date_iso,
            include_pages=True,
            include_retention=include_windows,
        )

        summary.update(
            {
                "available": True,
                "period": w28["period"],
                "overview": w28["overview"],
                "funnel": w28["funnel"],
                "organic_funnel": w28["organic_funnel"],
                "top_events": w28["top_events"],
                "top_pages": w28["top_pages"],
            }
        )

        if include_windows and start_date_7d_iso:
            w7 = _collect_ga4_window(
                properties_api,
                property_resource,
                start_date_7d_iso,
                end_date_iso,
                include_pages=False,
                include_retention=True,
            )

            def _window_summary(w: dict) -> dict:
                ret = w["retention"] or {
                    "new_users": 0,
                    "returning_users": 0,
                    "returning_user_rate": 0.0,
                }
                org = w["organic_funnel"] or {
                    "organic_landing_sessions": 0,
                    "organic_sessions_with_guess": 0,
                    "organic_landing_to_first_guess_rate": 0.0,
                }
                return {
                    "period": w["period"],
                    "sessions": w["overview"]["sessions"],
                    "active_users": w["overview"]["active_users"],
                    "game_starts": w["funnel"]["game_starts"],
                    "game_ends": w["funnel"]["game_ends"],
                    "multi_game_sessions_per_visit": w["funnel"]["multi_game_sessions_per_visit"],
                    "new_users": ret["new_users"],
                    "returning_users": ret["returning_users"],
                    "returning_user_rate": ret["returning_user_rate"],
                    "organic_landing_sessions": org["organic_landing_sessions"],
                    "organic_sessions_with_guess": org["organic_sessions_with_guess"],
                    "organic_landing_to_first_guess_rate": org[
                        "organic_landing_to_first_guess_rate"
                    ],
                    "organic_funnel": org,
                }

            summary["retention"] = w28["retention"]
            summary["windows"] = {
                "7d": _window_summary(w7),
                "28d": _window_summary(w28),
            }
    except Exception as e:
        summary["error"] = _format_ga4_error(e)

    return summary


def collect_gsc_and_ga4_performance() -> dict:
    """Collect Google Search Console (last 28 days) and GA4 analytics summary (7-day and 28-day)."""
    from datetime import timedelta

    end_date = datetime.now(UTC).date()
    start_date = end_date - timedelta(days=28)
    start_date_7d = end_date - timedelta(days=7)

    gsc_summary = {"available": False}
    sa_env = os.getenv("GA4_SA_PATH") or os.getenv("GOOGLE_APPLICATION_CREDENTIALS")
    sa_candidates = [
        *([] if not sa_env else [Path(sa_env)]),
        Path.home() / ".config" / "gcloud" / "footyarcade-gsc-sa.json",
        ROOT / "private" / "footyarcade-gsc-sa.json",
    ]
    sa_path = next((p for p in sa_candidates if p.exists()), None)

    if sa_path:
        try:
            from google.oauth2 import service_account
            from googleapiclient.discovery import build

            creds = service_account.Credentials.from_service_account_file(
                str(sa_path),
                scopes=["https://www.googleapis.com/auth/webmasters.readonly"],
            )
            service = build("searchconsole", "v1", credentials=creds)
            sites = service.sites().list().execute().get("siteEntry", [])
            site_url = sites[0]["siteUrl"] if sites else "sc-domain:playmaker.best"

            resp = (
                service.searchanalytics()
                .query(
                    siteUrl=site_url,
                    body={
                        "startDate": start_date.isoformat(),
                        "endDate": end_date.isoformat(),
                        "dimensions": ["query"],
                        "rowLimit": 25,
                    },
                )
                .execute()
            )
            rows = resp.get("rows", [])
            total_clicks = sum(r.get("clicks", 0) for r in rows)
            total_impressions = sum(r.get("impressions", 0) for r in rows)

            page_resp = (
                service.searchanalytics()
                .query(
                    siteUrl=site_url,
                    body={
                        "startDate": start_date.isoformat(),
                        "endDate": end_date.isoformat(),
                        "dimensions": ["page"],
                        "rowLimit": 250,
                    },
                )
                .execute()
            )
            all_pages = [
                {
                    "page": r["keys"][0],
                    "clicks": r.get("clicks", 0),
                    "impressions": r.get("impressions", 0),
                    "ctr": round(r.get("ctr", 0), 4),
                    "position": round(r.get("position", 0), 2),
                }
                for r in page_resp.get("rows", [])
            ]
            top_pages = all_pages[:25]

            totals_resp = (
                service.searchanalytics()
                .query(
                    siteUrl=site_url,
                    body={
                        "startDate": start_date.isoformat(),
                        "endDate": end_date.isoformat(),
                        "dimensions": [],
                    },
                )
                .execute()
            )
            totals_rows = totals_resp.get("rows", [])
            totals_row = totals_rows[0] if totals_rows else {}
            sitewide_totals = {
                "clicks": totals_row.get("clicks", 0),
                "impressions": totals_row.get("impressions", 0),
                "ctr": round(totals_row.get("ctr", 0), 4),
                "position": round(totals_row.get("position", 0), 2),
            }

            page_query_resp = (
                service.searchanalytics()
                .query(
                    siteUrl=site_url,
                    body={
                        "startDate": start_date.isoformat(),
                        "endDate": end_date.isoformat(),
                        "dimensions": ["page", "query"],
                        "rowLimit": 100,
                    },
                )
                .execute()
            )
            page_query_pairs = [
                {
                    "page": r["keys"][0],
                    "query": r["keys"][1],
                    "clicks": r.get("clicks", 0),
                    "impressions": r.get("impressions", 0),
                    "ctr": round(r.get("ctr", 0), 4),
                    "position": round(r.get("position", 0), 2),
                }
                for r in page_query_resp.get("rows", [])
                if len(r.get("keys", [])) >= 2
            ]
            paired_pages = {pair["page"] for pair in page_query_pairs}
            for top_page in top_pages:
                page_url = top_page.get("page", "")
                if (
                    page_url.rstrip("/").endswith("/es")
                    and top_page.get("impressions", 0) > 0
                    and page_url not in paired_pages
                ):
                    es_pair_resp = (
                        service.searchanalytics()
                        .query(
                            siteUrl=site_url,
                            body={
                                "startDate": start_date.isoformat(),
                                "endDate": end_date.isoformat(),
                                "dimensions": ["page", "query"],
                                "dimensionFilterGroups": [
                                    {
                                        "filters": [
                                            {
                                                "dimension": "page",
                                                "operator": "equals",
                                                "expression": page_url,
                                            }
                                        ]
                                    }
                                ],
                                "rowLimit": 25,
                            },
                        )
                        .execute()
                    )
                    for r in es_pair_resp.get("rows", []):
                        if len(r.get("keys", [])) >= 2:
                            page_query_pairs.append(
                                {
                                    "page": r["keys"][0],
                                    "query": r["keys"][1],
                                    "clicks": r.get("clicks", 0),
                                    "impressions": r.get("impressions", 0),
                                    "ctr": round(r.get("ctr", 0), 4),
                                    "position": round(r.get("position", 0), 2),
                                }
                            )
                    paired_pages.add(page_url)

            gsc_summary = {
                "available": True,
                "site_url": site_url,
                "period": f"{start_date.isoformat()} to {end_date.isoformat()}",
                "sitewide_totals": sitewide_totals,
                "top_queries_clicks": total_clicks,
                "top_queries_impressions": total_impressions,
                "top_queries": [
                    {
                        "query": r["keys"][0],
                        "clicks": r.get("clicks", 0),
                        "impressions": r.get("impressions", 0),
                        "ctr": round(r.get("ctr", 0), 4),
                        "position": round(r.get("position", 0), 2),
                    }
                    for r in rows
                ],
                "top_pages": top_pages,
                "page_query_pairs": page_query_pairs,
                "high_impression_low_ctr_pages": _extract_low_ctr_pages(all_pages),
            }
        except Exception as e:
            gsc_summary["error"] = str(e)

    env_property_id = (os.getenv("GA4_PROPERTY_ID") or "").strip()
    ga4_summary = _collect_ga4_report(
        sa_path=sa_path,
        raw_property_id=env_property_id or DEFAULT_GA4_PROPERTY_ID,
        start_date_iso=start_date.isoformat(),
        end_date_iso=end_date.isoformat(),
        start_date_7d_iso=start_date_7d.isoformat(),
        configured_via_env=bool(env_property_id),
    )

    return {
        "dataSource": "football-gsc-ga4-performance",
        "description": (
            "Google Search Console 28-day search analytics (sitewide totals, top queries, "
            "top pages, page-query pairs, high-impression low-CTR opportunities) and GA4 "
            "7-day and 28-day traffic, session depth, retention, organic funnel, and event metrics."
        ),
        "annotations": {"project": "football", "stream": "gsc_ga4_performance"},
        "data": {
            "collected_at_utc": datetime.now(UTC).isoformat(),
            "gsc": gsc_summary,
            "ga4": ga4_summary,
        },
    }


DEFAULT_GA4_PROPERTY_ID = "400986784"


def run_stitch_create(payload: dict, dry_run: bool = False) -> tuple[int, str]:
    cmd = ["stitch", "create", "context", "--json", json.dumps(payload)]
    if dry_run:
        cmd.append("--dry-run")
    proc = subprocess.run(cmd, capture_output=True, text=True, cwd=str(ROOT))
    output = (proc.stdout or "") + (proc.stderr or "")
    return proc.returncode, output.strip()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Send Football project data streams to Stitch Loop."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate payloads with stitch create context --dry-run without sending live data.",
    )
    parser.add_argument(
        "--check-schema",
        action="store_true",
        help="Print stitch create context --schema before running.",
    )
    args = parser.parse_args()

    if args.check_schema:
        schema_proc = subprocess.run(
            ["stitch", "create", "context", "--schema"],
            capture_output=True,
            text=True,
            cwd=str(ROOT),
        )
        print("=== stitch create context --schema ===")
        print(schema_proc.stdout or schema_proc.stderr)

    streams = [
        collect_puzzle_schedule_health(),
        collect_games_and_reports(),
        collect_shorts_and_outreach(),
        collect_backend_status(),
        collect_social_media_performance(),
        collect_gsc_and_ga4_performance(),
    ]

    exit_code = 0
    for payload in streams:
        ds = payload["dataSource"]
        rc, out = run_stitch_create(payload, dry_run=args.dry_run)
        status = "OK" if rc == 0 else f"FAILED (rc={rc})"
        print(f"[{status}] {ds}")
        if ds == "football-gsc-ga4-performance":
            ga4 = payload.get("data", {}).get("ga4", {})
            if ga4.get("available"):
                ov = ga4.get("overview", {})
                fn = ga4.get("funnel", {})
                print(
                    f"  GA4 ({ga4.get('property_id')}): "
                    f"sessions={ov.get('sessions', 0)}, "
                    f"game_starts={fn.get('game_starts', 0)}, "
                    f"completion_rate={fn.get('completion_rate', 0.0)}"
                )
            else:
                detail = ga4.get("error") or ga4.get("reason") or "unavailable"
                print(f"  GA4 ({ga4.get('property_id')}): UNAVAILABLE — {detail}")
        if out:
            print(f"  {out}")
        if rc != 0:
            exit_code = rc

    return exit_code


if __name__ == "__main__":
    sys.exit(main())

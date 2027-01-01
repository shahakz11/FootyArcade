#!/usr/bin/env python3
"""
Playmaker TikTok Video Uploader & Deduplication Ledger.
Uses TikTok Content Posting API v2:
- Chunked Resumable Video Uploads (FILE_UPLOAD)
- Automatic OAuth 2.0 Token Refresh via https://open.tiktokapis.com/v2/oauth/token/
- User Info verification via https://open.tiktokapis.com/v2/user/info/
- Publish status polling via https://open.tiktokapis.com/v2/post/publish/status/fetch/
- Deduplication ledger in private/tiktok_ledger.json
"""

import os
import sys
import time
import json
import math
import argparse
import datetime
import urllib.request
import urllib.parse
import urllib.error

try:
    from scripts.social_config import (
        format_platform_cta_url,
        strip_playmaker_urls_to_display_domain,
    )
except ImportError:
    from social_config import (
        format_platform_cta_url,
        strip_playmaker_urls_to_display_domain,
    )

try:
    from scripts.social_uploader_utils import (
        build_ledger_key as _ledger_key,
        get_operational_date,
        load_json_config,
        load_json_file,
        log_uploader_message,
        normalize_lang as _normalize_lang,
        record_posted_ledger_entry,
        save_json_file,
    )
except ImportError:
    from social_uploader_utils import (
        build_ledger_key as _ledger_key,
        get_operational_date,
        load_json_config,
        load_json_file,
        log_uploader_message,
        normalize_lang as _normalize_lang,
        record_posted_ledger_entry,
        save_json_file,
    )

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRIVATE_DIR = os.path.join(BASE_DIR, "private")
CONFIG_FILE = os.path.join(PRIVATE_DIR, "tiktok_config.json")
LEDGER_FILE = os.path.join(PRIVATE_DIR, "tiktok_ledger.json")
LOG_FILE = os.path.join(PRIVATE_DIR, "tiktok_uploader.log")

DEFAULT_CHUNK_SIZE = (
    10 * 1024 * 1024
)  # 10 MB per chunk (TikTok minimum is 5MB, max 64MB; total size is allowed for small files)

TIKTOK_INBOX_FULL_ERROR_CODE = "spam_risk_too_many_pending_share"
TIKTOK_DRAFT_CAP_ERROR_CODE = "tiktok_inbox_draft_cap_24h"
TIKTOK_UNAUDITED_ERROR_CODE = "unaudited_client"
TIKTOK_AUDIT_REQUIRED_EXIT_CODE = 2
DEFAULT_TIKTOK_INBOX_DRAFT_CAP_24H = 4
TIKTOK_INBOX_DRAFT_WINDOW_HOURS = 24
TIKTOK_INBOX_DRAFT_CAP_ENV_VAR = "TIKTOK_INBOX_DRAFT_CAP_24H"


def _sanitize_diagnostic_text(text, max_len=240):
    """Redacts OAuth tokens, secrets, and raw API payloads from diagnostic messages."""
    if not text:
        return ""
    raw = str(text)
    try:
        from scripts.ci_state_sync import sanitize_log_text
    except ImportError:
        try:
            from ci_state_sync import sanitize_log_text
        except ImportError:
            sanitize_log_text = None
    cleaned = sanitize_log_text(raw) if sanitize_log_text else raw
    cleaned = " ".join(cleaned.splitlines()).strip()
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 3] + "..."
    return cleaned


class TikTokAuditRequiredError(RuntimeError):
    """Raised when TikTok Direct Post (PUBLIC_TO_EVERYONE) requires app audit approval."""

    def __init__(
        self,
        message=None,
        *,
        error_code=TIKTOK_UNAUDITED_ERROR_CODE,
        http_status=None,
        log_id="",
        raw_response="",
    ):
        self.error_code = error_code or TIKTOK_UNAUDITED_ERROR_CODE
        self.http_status = http_status
        self.log_id = log_id
        self.raw_response = raw_response
        if message is None:
            message = (
                f"TikTok Direct Post audit required ({self.error_code}): "
                "the TikTok app is not approved for public Direct Post (PUBLIC_TO_EVERYONE). "
                "Complete TikTok Developer Portal app audit for video.publish, or pass "
                "--allow-inbox-draft for explicit local Creator Inbox draft testing."
            )
        super().__init__(message)


class TikTokInboxFullError(RuntimeError):
    """Raised when TikTok Creator Inbox has reached its pending-draft limit."""

    def __init__(
        self,
        message=None,
        *,
        error_code=TIKTOK_INBOX_FULL_ERROR_CODE,
        http_status=None,
        log_id="",
        raw_response="",
    ):
        self.error_code = error_code or TIKTOK_INBOX_FULL_ERROR_CODE
        self.http_status = http_status
        self.log_id = log_id
        self.raw_response = raw_response
        if message is None:
            message = (
                "TikTok Creator Inbox is full (spam_risk_too_many_pending_share): "
                "the unaudited TikTok app has reached its pending-draft limit. "
                "Open the TikTok mobile app to publish or clear pending drafts in "
                "the Creator Inbox, or complete TikTok app audit for Direct Post."
            )
        super().__init__(message)


class TikTokDraftCapExceededError(TikTokInboxFullError):
    """Raised when the rolling 24-hour Creator Inbox draft cap is reached before calling TikTok."""

    def __init__(
        self,
        message=None,
        *,
        recent_drafts=0,
        draft_cap=DEFAULT_TIKTOK_INBOX_DRAFT_CAP_24H,
        window_hours=TIKTOK_INBOX_DRAFT_WINDOW_HOURS,
    ):
        self.recent_drafts = int(recent_drafts)
        self.draft_cap = int(draft_cap)
        self.window_hours = int(window_hours)
        if message is None:
            message = (
                f"TikTok rolling {self.window_hours}h Creator Inbox draft cap reached "
                f"({self.recent_drafts}/{self.draft_cap} drafts in past {self.window_hours}h). "
                "Skipping inbox upload before calling TikTok to avoid "
                f"{TIKTOK_INBOX_FULL_ERROR_CODE}."
            )
        super().__init__(
            message,
            error_code=TIKTOK_DRAFT_CAP_ERROR_CODE,
        )


def _parse_tiktok_error_payload(raw_body):
    """Extracts (error_code, error_message, log_id) from a TikTok API JSON response body."""
    if not raw_body:
        return "", "", ""
    try:
        parsed = json.loads(raw_body)
    except Exception:
        return "", "", ""
    if not isinstance(parsed, dict):
        return "", "", ""
    err = parsed.get("error")
    if isinstance(err, dict):
        return (
            str(err.get("code") or "").strip(),
            str(err.get("message") or "").strip(),
            str(err.get("log_id") or "").strip(),
        )
    return "", "", ""


def _is_unaudited_client_error(error_code="", raw_body=""):
    """Returns True when a TikTok API error indicates an unaudited Direct Post client."""
    code_lower = str(error_code or "").strip().lower()
    body_lower = str(raw_body or "").lower()
    return (
        TIKTOK_UNAUDITED_ERROR_CODE in code_lower
        or "unaudited" in code_lower
        or TIKTOK_UNAUDITED_ERROR_CODE in body_lower
        or "unaudited" in body_lower
    )


def _is_inbox_full_error(error_code="", raw_body=""):
    """Returns True when a TikTok API error indicates the Creator Inbox pending-draft limit."""
    if str(error_code or "").strip().lower() == TIKTOK_INBOX_FULL_ERROR_CODE:
        return True
    return TIKTOK_INBOX_FULL_ERROR_CODE in str(raw_body or "").lower()


def _is_inbox_draft_entry(entry=None, publish_id="", post_data=None):
    """Returns True if a ledger entry or upload result represents a non-public Creator Inbox draft."""
    if isinstance(entry, dict):
        if not publish_id:
            publish_id = entry.get("publish_id", "")
        if post_data is None:
            post_data = entry.get("post_data")
        entry_status = str(entry.get("status") or "").strip().upper()
        if entry_status == "SEND_TO_USER_INBOX":
            return True
        if entry.get("is_draft") is True or entry.get("is_public") is False:
            return True

    if isinstance(post_data, dict):
        pd_status = str(post_data.get("status") or "").strip().upper()
        if pd_status == "SEND_TO_USER_INBOX":
            return True
        if post_data.get("is_draft") is True or post_data.get("is_public") is False:
            return True

    if str(publish_id or "").strip().startswith("v_inbox_file"):
        return True
    return False


def _is_public_post_entry(entry):
    """Returns True if a ledger entry represents a public TikTok Direct Post."""
    if not isinstance(entry, dict):
        return False
    if _is_inbox_draft_entry(entry=entry):
        return False
    post_data = entry.get("post_data")
    if isinstance(post_data, dict):
        pd_status = str(post_data.get("status") or "").strip().upper()
        if pd_status in ("PUBLISH_COMPLETE", "SUCCESS"):
            return True
        if post_data.get("is_public") is True:
            return True
    entry_status = str(entry.get("status") or "").strip().upper()
    if entry_status in ("PUBLISH_COMPLETE", "SUCCESS"):
        return True
    if entry.get("is_public") is True:
        return True
    publish_id = str(entry.get("publish_id") or "").strip()
    return bool(publish_id and not publish_id.startswith("v_inbox_file"))


def _parse_ledger_entry_timestamp(entry):
    """Parses a ledger entry's posted_at (or date fallback) into a UTC-aware datetime."""
    if not isinstance(entry, dict):
        return None
    raw_posted = str(entry.get("posted_at") or "").strip()
    if raw_posted:
        try:
            iso_text = raw_posted[:-1] + "+00:00" if raw_posted.endswith("Z") else raw_posted
            dt = datetime.datetime.fromisoformat(iso_text)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=datetime.UTC)
            return dt.astimezone(datetime.UTC)
        except ValueError:
            pass
    raw_date = str(entry.get("date") or "").strip()
    if raw_date:
        try:
            parsed_date = datetime.date.fromisoformat(raw_date[:10])
            return datetime.datetime(
                parsed_date.year,
                parsed_date.month,
                parsed_date.day,
                tzinfo=datetime.UTC,
            )
        except ValueError:
            pass
    return None


def get_inbox_draft_cap(cap=None):
    """Returns the configured rolling 24-hour Creator Inbox draft cap (default 4)."""
    if cap is not None:
        try:
            parsed = int(cap)
            return max(0, parsed)
        except (TypeError, ValueError):
            return DEFAULT_TIKTOK_INBOX_DRAFT_CAP_24H
    raw_env = os.environ.get(TIKTOK_INBOX_DRAFT_CAP_ENV_VAR, "").strip()
    if raw_env:
        try:
            parsed = int(raw_env)
            return max(0, parsed)
        except ValueError:
            pass
    return DEFAULT_TIKTOK_INBOX_DRAFT_CAP_24H


def count_recent_inbox_drafts(
    ledger=None,
    *,
    now=None,
    window_hours=TIKTOK_INBOX_DRAFT_WINDOW_HOURS,
):
    """Counts SEND_TO_USER_INBOX / Creator Inbox draft entries in tiktok_ledger.json within the rolling window."""
    data = _load_ledger() if ledger is None else ledger
    if not isinstance(data, dict) or not data:
        return 0
    now_dt = now if isinstance(now, datetime.datetime) else datetime.datetime.now(datetime.UTC)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=datetime.UTC)
    else:
        now_dt = now_dt.astimezone(datetime.UTC)
    cutoff = now_dt - datetime.timedelta(hours=window_hours)

    count = 0
    for entry in data.values():
        if not _is_inbox_draft_entry(entry=entry):
            continue
        entry_dt = _parse_ledger_entry_timestamp(entry)
        if entry_dt is not None and entry_dt >= cutoff:
            count += 1
    return count


def get_tiktok_reach_summary(
    ledger=None,
    *,
    now=None,
    window_hours=TIKTOK_INBOX_DRAFT_WINDOW_HOURS,
    draft_cap=None,
):
    """Builds a non-secret TikTok reach summary (public posts vs. private drafts & remaining 24h budget)."""
    data = _load_ledger() if ledger is None else ledger
    if not isinstance(data, dict):
        data = {}
    now_dt = now if isinstance(now, datetime.datetime) else datetime.datetime.now(datetime.UTC)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=datetime.UTC)
    else:
        now_dt = now_dt.astimezone(datetime.UTC)
    cutoff = now_dt - datetime.timedelta(hours=window_hours)

    resolved_cap = get_inbox_draft_cap(draft_cap)
    public_24h = 0
    drafts_24h = 0
    total_public = 0
    total_drafts = 0

    for entry in data.values():
        if not isinstance(entry, dict):
            continue
        is_draft = _is_inbox_draft_entry(entry=entry)
        is_public = _is_public_post_entry(entry)
        entry_dt = _parse_ledger_entry_timestamp(entry)
        in_window = entry_dt is not None and entry_dt >= cutoff
        if is_draft:
            total_drafts += 1
            if in_window:
                drafts_24h += 1
        elif is_public:
            total_public += 1
            if in_window:
                public_24h += 1

    return {
        "window_hours": int(window_hours),
        "public_posts_24h": public_24h,
        "inbox_drafts_24h": drafts_24h,
        "draft_cap_24h": resolved_cap,
        "remaining_draft_budget_24h": max(0, resolved_cap - drafts_24h),
        "total_public_posts": total_public,
        "total_inbox_drafts": total_drafts,
    }


def format_tiktok_reach_summary_markdown(
    summary=None,
    *,
    ledger=None,
    now=None,
    window_hours=TIKTOK_INBOX_DRAFT_WINDOW_HOURS,
    draft_cap=None,
):
    """Formats the daily TikTok reach summary as a Markdown section for $GITHUB_STEP_SUMMARY."""
    stats = (
        summary
        if isinstance(summary, dict)
        else get_tiktok_reach_summary(
            ledger=ledger,
            now=now,
            window_hours=window_hours,
            draft_cap=draft_cap,
        )
    )
    win = stats.get("window_hours", TIKTOK_INBOX_DRAFT_WINDOW_HOURS)
    pub_24h = stats.get("public_posts_24h", 0)
    drafts_24h = stats.get("inbox_drafts_24h", 0)
    cap_24h = stats.get("draft_cap_24h", DEFAULT_TIKTOK_INBOX_DRAFT_CAP_24H)
    remaining = stats.get("remaining_draft_budget_24h", max(0, cap_24h - drafts_24h))
    total_pub = stats.get("total_public_posts", 0)
    total_drafts = stats.get("total_inbox_drafts", 0)

    lines = [
        "## Daily TikTok Reach Summary",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Public Direct Posts ({win}h) | `{pub_24h}` |",
        f"| Private Inbox Drafts ({win}h) | `{drafts_24h}` / `{cap_24h}` |",
        f"| Remaining {win}h Draft Budget | `{remaining}` |",
        f"| All-Time Ledger Totals | `{total_pub}` public / `{total_drafts}` private drafts |",
        "",
    ]
    return "\n".join(lines)


def write_tiktok_reach_summary(
    summary_path=None,
    *,
    ledger=None,
    now=None,
    window_hours=TIKTOK_INBOX_DRAFT_WINDOW_HOURS,
    draft_cap=None,
):
    """Appends the daily TikTok reach summary to $GITHUB_STEP_SUMMARY (or summary_path)."""
    target_path = (
        summary_path if summary_path is not None else os.environ.get("GITHUB_STEP_SUMMARY", "")
    )
    if not target_path or not str(target_path).strip():
        return False
    markdown = format_tiktok_reach_summary_markdown(
        ledger=ledger,
        now=now,
        window_hours=window_hours,
        draft_cap=draft_cap,
    )
    with open(target_path, "a", encoding="utf-8") as f:
        f.write(markdown + "\n")
    return True


def log_message(msg):
    """Logs message with timestamp to stdout and private/tiktok_uploader.log."""
    log_uploader_message(msg, LOG_FILE, log_dir=PRIVATE_DIR)


# ── Configuration Management & Token Refresh ──────────────────────────────────

TIKTOK_OAUTH_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/"


def load_config():
    """Loads TikTok configuration from private/tiktok_config.json."""
    return load_json_config(
        CONFIG_FILE,
        f"❌ TikTok configuration not found at {CONFIG_FILE}!\n"
        "Please run scripts/exchange_tiktok_token.py or configure private/tiktok_config.json.",
    )


def save_config(config):
    """Saves TikTok configuration to private/tiktok_config.json."""
    save_json_file(CONFIG_FILE, config, parent_dir=PRIVATE_DIR)


def post_tiktok_oauth_token(
    payload,
    *,
    http_error_prefix="TikTok OAuth token HTTP error",
    request_error_prefix="TikTok OAuth token request failed",
    missing_token_prefix="TikTok OAuth token response returned no access_token",
):
    """
    Posts a form-encoded OAuth 2.0 token request to TikTok v2 API, unwraps the
    response payload, validates access_token presence, and computes expiry timestamps.
    """
    encoded_payload = urllib.parse.urlencode(payload).encode("utf-8")
    req = urllib.request.Request(
        TIKTOK_OAUTH_TOKEN_URL,
        data=encoded_payload,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_msg = e.read().decode("utf-8")
        raise RuntimeError(f"{http_error_prefix} ({e.code}): {err_msg}")
    except Exception as e:
        raise RuntimeError(f"{request_error_prefix}: {e}")

    # Check TikTok v2 response structure
    # Response may contain tokens directly or inside data field
    token_data = data.get("data", data)
    access_token = token_data.get("access_token")
    if not access_token:
        err_desc = data.get("error_description", data.get("message", json.dumps(data)))
        raise RuntimeError(f"{missing_token_prefix}: {err_desc}")

    now_ts = int(time.time())
    expires_in = int(token_data.get("expires_in", 86400))
    refresh_expires_in = int(token_data.get("refresh_expires_in", 31536000))

    return {
        "access_token": access_token,
        "refresh_token": token_data.get("refresh_token", ""),
        "open_id": token_data.get("open_id", ""),
        "expires_in": expires_in,
        "expires_at": now_ts + expires_in,
        "refresh_expires_at": now_ts + refresh_expires_in,
    }


def refresh_access_token(config=None):
    """
    Refreshes the TikTok OAuth 2.0 access token using refresh_token.
    POST https://open.tiktokapis.com/v2/oauth/token/
    Content-Type: application/x-www-form-urlencoded
    """
    if config is None:
        config = load_config()

    client_key = config.get("client_key")
    client_secret = config.get("client_secret")
    refresh_token = config.get("refresh_token")

    if not client_key or not client_secret:
        raise ValueError("client_key and client_secret are required in tiktok_config.json")
    if not refresh_token:
        raise ValueError(
            "refresh_token is missing in tiktok_config.json. Re-authenticate via exchange_tiktok_token.py"
        )

    token_result = post_tiktok_oauth_token(
        {
            "client_key": client_key,
            "client_secret": client_secret,
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
        },
        http_error_prefix="TikTok token refresh HTTP error",
        request_error_prefix="TikTok token refresh failed",
        missing_token_prefix="TikTok token refresh returned no access_token",
    )

    config["access_token"] = token_result["access_token"]
    if token_result["refresh_token"]:
        config["refresh_token"] = token_result["refresh_token"]
    if token_result["open_id"]:
        config["open_id"] = token_result["open_id"]

    config["expires_at"] = token_result["expires_at"]
    config["refresh_expires_at"] = token_result["refresh_expires_at"]

    save_config(config)
    log_message(
        f"🔄 TikTok access token refreshed successfully (valid for ~{token_result['expires_in'] // 3600} hours)."
    )
    return config


def get_valid_access_token():
    """Returns a valid access token, auto-refreshing if expired or within 5 minutes of expiring."""
    config = load_config()
    expires_at = config.get("expires_at", 0)
    now_ts = int(time.time())

    # If expires_at is 0 or expires within 300 seconds, refresh
    if expires_at == 0 or (expires_at - now_ts) < 300:
        log_message("⏳ TikTok access token expired or near expiration. Auto-refreshing...")
        config = refresh_access_token(config)

    return config["access_token"]


# ── Connection Verification ──────────────────────────────────────────────────


def check_connection(silent=False, require_direct_post=False):
    """
    Verifies TikTok connection, fetches creator info, and inspects privacy_level_options
    for Direct Post (PUBLIC_TO_EVERYONE) readiness.
    Primary: POST https://open.tiktokapis.com/v2/post/publish/creator_info/query/
    Fallback: GET https://open.tiktokapis.com/v2/user/info/?fields=avatar_url,display_name,username,open_id
    Returns dict with username, display_name, avatar_url, open_id, privacy_levels,
    and direct_post_available.
    Raises TikTokAuditRequiredError when require_direct_post=True and PUBLIC_TO_EVERYONE is unavailable.
    """
    token = get_valid_access_token()
    config = load_config()

    # Try creator_info endpoint first (authorized via Content Posting API)
    creator_url = "https://open.tiktokapis.com/v2/post/publish/creator_info/query/"
    req = urllib.request.Request(
        creator_url,
        data=b"{}",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json; charset=UTF-8",
        },
        method="POST",
    )

    creator_info_error_code = ""
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        err_info = data.get("error", {}) if isinstance(data, dict) else {}
        if err_info.get("code") == "ok":
            c_data = data.get("data", {})
            user_sub = c_data.get("user", {})
            username = c_data.get("creator_username") or user_sub.get("username")
            raw_privacy = c_data.get("privacy_level_options")
            privacy_levels = [str(p) for p in raw_privacy] if isinstance(raw_privacy, list) else []
            direct_post_available = "PUBLIC_TO_EVERYONE" in privacy_levels
            if username:
                display_name = c_data.get("creator_nickname") or user_sub.get(
                    "display_name", username
                )
                avatar_url = c_data.get("creator_avatar_url") or user_sub.get("avatar_url", "")
                open_id = user_sub.get("open_id") or config.get("open_id", "")
                if not silent:
                    log_message(f"✅ Connected to TikTok: @{username} ({display_name})")
                    if not direct_post_available:
                        log_message(
                            "⚠️ TikTok Direct Post audit required: PUBLIC_TO_EVERYONE is missing "
                            f"from privacy_level_options ({privacy_levels})."
                        )
                if require_direct_post and not direct_post_available:
                    raise TikTokAuditRequiredError(
                        "TikTok Direct Post audit required: PUBLIC_TO_EVERYONE is missing from "
                        f"creator_info privacy_level_options ({privacy_levels}). "
                        "Complete TikTok Developer Portal app audit for video.publish."
                    )
                return {
                    "username": username,
                    "display_name": display_name,
                    "avatar_url": avatar_url,
                    "open_id": open_id,
                    "privacy_levels": privacy_levels,
                    "direct_post_available": direct_post_available,
                    "max_duration": c_data.get("max_video_post_duration_sec", 600),
                }
        else:
            creator_info_error_code = str(err_info.get("code") or "").strip()
    except TikTokAuditRequiredError:
        raise
    except urllib.error.HTTPError as e:
        try:
            err_body = e.read().decode("utf-8", errors="replace")
            creator_info_error_code, _, _ = _parse_tiktok_error_payload(err_body)
        except Exception:
            creator_info_error_code = f"http_{e.code}"
    except Exception:
        pass

    # Fallback to user/info if Login Kit scope is present
    fields = "avatar_url,display_name,username,open_id"
    url = f"https://open.tiktokapis.com/v2/user/info/?fields={fields}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"}, method="GET")

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_msg = _sanitize_diagnostic_text(e.read().decode("utf-8", errors="replace"))
        raise RuntimeError(f"TikTok user info request failed (HTTP {e.code}): {err_msg}")
    except Exception as e:
        raise RuntimeError(f"Could not connect to TikTok: {_sanitize_diagnostic_text(e)}")

    error_info = data.get("error", {})
    if error_info.get("code") and error_info.get("code") != "ok":
        raise RuntimeError(
            f"TikTok API Error: {_sanitize_diagnostic_text(error_info.get('message', 'Unknown error'))} "
            f"(code: {error_info.get('code')})"
        )

    user_info = data.get("data", {}).get("user", {})
    username = user_info.get("username", "unknown")
    display_name = user_info.get("display_name", username)
    avatar_url = user_info.get("avatar_url", "")
    open_id = user_info.get("open_id", config.get("open_id", ""))

    if not silent:
        log_message(f"✅ Connected to TikTok: @{username} ({display_name})")
        log_message(
            "⚠️ TikTok Direct Post audit required: creator_info/query did not report "
            "PUBLIC_TO_EVERYONE availability."
        )

    if require_direct_post:
        code_suffix = (
            f" (creator_info error: {creator_info_error_code})" if creator_info_error_code else ""
        )
        raise TikTokAuditRequiredError(
            "TikTok Direct Post audit required: creator_info/query did not advertise "
            f"PUBLIC_TO_EVERYONE{code_suffix}. Complete TikTok Developer Portal app audit "
            "for video.publish.",
            error_code=creator_info_error_code or TIKTOK_UNAUDITED_ERROR_CODE,
        )

    return {
        "username": username,
        "display_name": display_name,
        "avatar_url": avatar_url,
        "open_id": open_id,
        "privacy_levels": [],
        "direct_post_available": False,
    }


# ── Resumable Chunked Video Upload (TikTok Content Posting API v2) ───────────


def _init_inbox_video_publish(
    token,
    total_size,
    actual_chunk_size,
    total_chunks,
    *,
    inbox_draft_cap=None,
):
    """Initializes a TikTok Creator Inbox upload (/v2/post/publish/inbox/video/init/)."""
    resolved_cap = get_inbox_draft_cap(inbox_draft_cap)
    recent_drafts = count_recent_inbox_drafts(window_hours=TIKTOK_INBOX_DRAFT_WINDOW_HOURS)
    if recent_drafts >= resolved_cap:
        log_message(
            f"⚠️ TikTok rolling {TIKTOK_INBOX_DRAFT_WINDOW_HOURS}h draft cap reached "
            f"({recent_drafts}/{resolved_cap}); skipping Creator Inbox upload before calling TikTok."
        )
        raise TikTokDraftCapExceededError(
            recent_drafts=recent_drafts,
            draft_cap=resolved_cap,
            window_hours=TIKTOK_INBOX_DRAFT_WINDOW_HOURS,
        )

    inbox_url = "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/"
    inbox_body = {
        "source_info": {
            "source": "FILE_UPLOAD",
            "video_size": total_size,
            "chunk_size": actual_chunk_size,
            "total_chunk_count": total_chunks,
        }
    }
    inbox_req = urllib.request.Request(
        inbox_url,
        data=json.dumps(inbox_body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json; charset=UTF-8",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(inbox_req, timeout=30) as inbox_resp:
            return json.loads(inbox_resp.read().decode("utf-8"))
    except urllib.error.HTTPError as inbox_err:
        inbox_err_msg = inbox_err.read().decode("utf-8", errors="replace")
        inbox_err_code, _, inbox_log_id = _parse_tiktok_error_payload(inbox_err_msg)
        if _is_inbox_full_error(inbox_err_code, inbox_err_msg):
            log_message(
                f"⚠️ TikTok Creator Inbox pending-draft limit reached ({TIKTOK_INBOX_FULL_ERROR_CODE})."
            )
            raise TikTokInboxFullError(
                http_status=inbox_err.code,
                log_id=inbox_log_id,
                raw_response=_sanitize_diagnostic_text(inbox_err_msg),
            )
        raise RuntimeError(
            f"TikTok inbox init HTTP {inbox_err.code}: {_sanitize_diagnostic_text(inbox_err_msg)}"
        )
    except Exception as inbox_err:
        raise RuntimeError(f"TikTok inbox init failed: {_sanitize_diagnostic_text(inbox_err)}")


def init_video_publish(
    video_path,
    caption,
    title=None,
    privacy_level="PUBLIC_TO_EVERYONE",
    disable_duet=False,
    disable_comment=False,
    disable_stitch=False,
    chunk_size=DEFAULT_CHUNK_SIZE,
    is_aigc=True,
    lang="en",
    allow_inbox_draft=True,
    inbox_draft_cap=None,
):
    """
    Initializes a video publish request via TikTok Content Posting API v2.
    POST https://open.tiktokapis.com/v2/post/publish/video/init/
    Returns (publish_id, upload_url, total_chunks, chunk_size, total_size).
    """
    if not os.path.exists(video_path):
        raise FileNotFoundError(f"Video file not found: {video_path}")

    total_size = os.path.getsize(video_path)
    if total_size <= 0:
        raise ValueError(f"Video file is empty: {video_path}")

    # For videos <= 64 MB (all our daily shorts/reels are ~15-20 MB),
    # TikTok recommends and requires single-chunk upload (chunk_size = video_size, count = 1).
    # For larger files (>64MB), chunk_size is capped at 64MB.
    if total_size <= 64 * 1024 * 1024:
        actual_chunk_size = total_size
        total_chunks = 1
    else:
        actual_chunk_size = min(chunk_size, 64 * 1024 * 1024)
        total_chunks = math.ceil(total_size / actual_chunk_size)

    token = get_valid_access_token()
    url = "https://open.tiktokapis.com/v2/post/publish/video/init/"

    norm_lang = _normalize_lang(lang)
    raw_text = title or caption or ""
    post_title = clean_tiktok_caption(raw_text, lang=norm_lang)[:2200]

    body = {
        "post_info": {
            "title": post_title,
            "privacy_level": privacy_level,
            "disable_duet": disable_duet,
            "disable_comment": disable_comment,
            "disable_stitch": disable_stitch,
            "video_cover_timestamp_ms": 1000,
            "is_aigc": bool(is_aigc),
        },
        "source_info": {
            "source": "FILE_UPLOAD",
            "video_size": total_size,
            "chunk_size": actual_chunk_size,
            "total_chunk_count": total_chunks,
        },
    }

    req_data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=req_data,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json; charset=UTF-8",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_msg = e.read().decode("utf-8", errors="replace")
        err_code, _, err_log_id = _parse_tiktok_error_payload(err_msg)
        if _is_unaudited_client_error(err_code, err_msg):
            if not allow_inbox_draft:
                log_message(
                    "❌ TikTok Direct Post requires app audit approval "
                    f"({err_code or TIKTOK_UNAUDITED_ERROR_CODE}); refusing silent Creator Inbox fallback."
                )
                raise TikTokAuditRequiredError(
                    error_code=err_code or TIKTOK_UNAUDITED_ERROR_CODE,
                    http_status=e.code,
                    log_id=err_log_id,
                    raw_response=_sanitize_diagnostic_text(err_msg),
                )
            log_message(
                "ℹ️ Direct public post requires app audit "
                f"({err_code or TIKTOK_UNAUDITED_ERROR_CODE}). "
                "Falling back to TikTok Creator Inbox (SEND_TO_USER_INBOX)..."
            )
            data = _init_inbox_video_publish(
                token,
                total_size,
                actual_chunk_size,
                total_chunks,
                inbox_draft_cap=inbox_draft_cap,
            )
        else:
            if _is_inbox_full_error(err_code, err_msg):
                log_message(
                    f"⚠️ TikTok Creator Inbox pending-draft limit reached ({TIKTOK_INBOX_FULL_ERROR_CODE})."
                )
                raise TikTokInboxFullError(
                    http_status=e.code,
                    log_id=err_log_id,
                    raw_response=_sanitize_diagnostic_text(err_msg),
                )
            raise RuntimeError(
                f"TikTok init_video_publish HTTP {e.code}: {_sanitize_diagnostic_text(err_msg)}"
            )
    except Exception as e:
        raise RuntimeError(f"TikTok init_video_publish failed: {_sanitize_diagnostic_text(e)}")

    error_info = data.get("error", {})
    err_code = str(error_info.get("code") or "").strip()
    if _is_unaudited_client_error(err_code):
        if not allow_inbox_draft:
            log_message(
                "❌ TikTok Direct Post requires app audit approval "
                f"({err_code or TIKTOK_UNAUDITED_ERROR_CODE}); refusing silent Creator Inbox fallback."
            )
            raise TikTokAuditRequiredError(
                error_code=err_code or TIKTOK_UNAUDITED_ERROR_CODE,
                log_id=str(error_info.get("log_id") or "").strip(),
                raw_response=_sanitize_diagnostic_text(json.dumps(data)),
            )
        log_message(
            "ℹ️ Direct public post requires app audit "
            f"({err_code or TIKTOK_UNAUDITED_ERROR_CODE}). "
            "Falling back to TikTok Creator Inbox (SEND_TO_USER_INBOX)..."
        )
        data = _init_inbox_video_publish(
            token,
            total_size,
            actual_chunk_size,
            total_chunks,
            inbox_draft_cap=inbox_draft_cap,
        )
        error_info = data.get("error", {})
        err_code = str(error_info.get("code") or "").strip()
    if _is_inbox_full_error(err_code):
        log_message(
            f"⚠️ TikTok Creator Inbox pending-draft limit reached ({TIKTOK_INBOX_FULL_ERROR_CODE})."
        )
        raise TikTokInboxFullError(
            log_id=str(error_info.get("log_id") or "").strip(),
            raw_response=_sanitize_diagnostic_text(json.dumps(data)),
        )
    if err_code and err_code != "ok":
        raise RuntimeError(
            f"TikTok init video error: {error_info.get('message')} (code: {err_code})"
        )

    res_data = data.get("data", {})
    publish_id = res_data.get("publish_id")
    upload_url = res_data.get("upload_url")

    if not publish_id or not upload_url:
        raise RuntimeError(f"TikTok init video response missing publish_id or upload_url: {data}")

    return publish_id, upload_url, total_chunks, actual_chunk_size, total_size


def upload_video_chunks(video_path, upload_url, actual_chunk_size, total_size):
    """
    Streams video binary bytes to upload_url in chunks with Content-Range header.
    PUT upload_url
    Content-Range: bytes <start>-<end>/<total>
    Content-Type: video/mp4
    """
    log_message(
        f"📤 Uploading video ({total_size / (1024 * 1024):.2f} MB) in chunks of {actual_chunk_size / (1024 * 1024):.2f} MB..."
    )

    with open(video_path, "rb") as f:
        bytes_sent = 0
        chunk_idx = 0

        while bytes_sent < total_size:
            chunk_data = f.read(actual_chunk_size)
            if not chunk_data:
                break

            start = bytes_sent
            end = bytes_sent + len(chunk_data) - 1

            headers = {
                "Content-Type": "video/mp4",
                "Content-Range": f"bytes {start}-{end}/{total_size}",
                "Content-Length": str(len(chunk_data)),
            }

            req = urllib.request.Request(upload_url, data=chunk_data, headers=headers, method="PUT")

            retries = 3
            while retries > 0:
                try:
                    with urllib.request.urlopen(req, timeout=60) as resp:
                        if resp.status in (200, 201, 206):
                            break
                        else:
                            raise RuntimeError(f"Unexpected status: {resp.status}")
                except urllib.error.HTTPError as e:
                    # Some upload servers respond with 200/206
                    if e.code in (200, 201, 206):
                        break
                    retries -= 1
                    time.sleep(2)
                    if retries == 0:
                        err_body = e.read().decode("utf-8") if hasattr(e, "read") else ""
                        raise RuntimeError(
                            f"Chunk upload failed at bytes {start}-{end} (HTTP {e.code}): {err_body}"
                        )
                except Exception as e:
                    retries -= 1
                    time.sleep(2)
                    if retries == 0:
                        raise RuntimeError(f"Chunk upload error at bytes {start}-{end}: {e}")

            bytes_sent += len(chunk_data)
            chunk_idx += 1
            progress_pct = (bytes_sent / total_size) * 100
            log_message(
                f"   ✓ Chunk {chunk_idx}: bytes {start}-{end}/{total_size} uploaded ({progress_pct:.1f}%)"
            )

    log_message("✅ All video chunks uploaded successfully.")


def poll_publish_status(publish_id, max_attempts=30, interval_seconds=3):
    """
    Polls the TikTok publish status until completion, failure, or timeout.
    POST https://open.tiktokapis.com/v2/post/publish/status/fetch/
    Returns status_dict with status, post_id, reason, etc.
    """
    token = get_valid_access_token()
    url = "https://open.tiktokapis.com/v2/post/publish/status/fetch/"

    req_data = json.dumps({"publish_id": publish_id}).encode("utf-8")
    status = "UNKNOWN"
    res_data = {}

    for attempt in range(1, max_attempts + 1):
        req = urllib.request.Request(
            url,
            data=req_data,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json; charset=UTF-8",
            },
            method="POST",
        )

        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            err_msg = e.read().decode("utf-8")
            log_message(f"⚠️ Status check HTTP {e.code}: {err_msg}")
            time.sleep(interval_seconds)
            continue
        except Exception as e:
            log_message(f"⚠️ Status check error: {e}")
            time.sleep(interval_seconds)
            continue

        res_data = data.get("data", {})
        status = res_data.get("status", "")

        if status in ("PUBLISH_COMPLETE", "SUCCESS"):
            log_message(f"🎉 TikTok publish SUCCESS ({status})! Publish ID: {publish_id}")
            return res_data
        elif status == "SEND_TO_USER_INBOX":
            log_message(
                f"🎉 TikTok upload delivered to Creator Inbox (SEND_TO_USER_INBOX)! "
                f"Publish ID: {publish_id}"
            )
            draft_data = dict(res_data)
            draft_data["is_public"] = False
            draft_data["is_draft"] = True
            return draft_data
        elif status == "FAILED":
            fail_reason = res_data.get("fail_reason", "Unknown failure reason")
            raise RuntimeError(f"TikTok video publish FAILED: {fail_reason}")
        elif status in ("PROCESSING_UPLOAD", "PROCESSING_DOWNLOAD", "CHECK_PASS", "UPLOADING"):
            log_message(
                f"⏳ Processing TikTok video... (attempt {attempt}/{max_attempts}, status: {status})"
            )
        else:
            log_message(f"ℹ️ Status: {status} (attempt {attempt}/{max_attempts})")

        time.sleep(interval_seconds)

    # If timed out, return last status rather than crashing hard if already processing
    log_message(
        f"⚠️ Polling timed out after {max_attempts * interval_seconds}s for publish ID: {publish_id}. Status remains {status}."
    )
    return res_data


def upload_tiktok_now(
    video_path,
    caption,
    privacy_level="PUBLIC_TO_EVERYONE",
    title=None,
    disable_duet=False,
    disable_comment=False,
    disable_stitch=False,
    poll_status=True,
    is_aigc=True,
    lang="en",
    allow_inbox_draft=True,
    inbox_draft_cap=None,
):
    """
    High-level function: initializes, uploads chunks, and optionally polls status.
    Returns (publish_id, result_data).
    """
    log_message(f"🚀 [TikTok] Starting upload for '{video_path}'...")
    publish_id, upload_url, total_chunks, chunk_size, total_size = init_video_publish(
        video_path=video_path,
        caption=caption,
        title=title,
        privacy_level=privacy_level,
        disable_duet=disable_duet,
        disable_comment=disable_comment,
        disable_stitch=disable_stitch,
        is_aigc=is_aigc,
        lang=lang,
        allow_inbox_draft=allow_inbox_draft,
        inbox_draft_cap=inbox_draft_cap,
    )

    upload_video_chunks(video_path, upload_url, chunk_size, total_size)

    result_data = {"publish_id": publish_id, "status": "UPLOADED"}
    if poll_status:
        result_data = poll_publish_status(publish_id)

    return publish_id, result_data


# ── Deduplication & Ledger ───────────────────────────────────────────────────


def _load_ledger():
    return load_json_file(LEDGER_FILE, default={})


def _save_ledger(ledger):
    save_json_file(LEDGER_FILE, ledger, parent_dir=PRIVATE_DIR)


def is_already_posted(game_id, date_str, target_name="", lang="en"):
    """
    Checks if a video for game_id (in the given language) was already uploaded on date_str.
    Includes both public Direct Post entries and Creator Inbox draft entries
    (SEND_TO_USER_INBOX / v_inbox_file*) so the same video is not repeatedly re-uploaded.
    Returns (already_posted: bool, publish_id_or_url: str).
    """
    norm_lang = _normalize_lang(lang)
    ledger = _load_ledger()
    key = _ledger_key(date_str, game_id, norm_lang)

    if key in ledger:
        entry = ledger[key]
        return True, entry.get("publish_id", "In Local Ledger")

    # If target_name is specified, also check by target key if present (scoped to language)
    if target_name and target_name.strip():
        norm_target = target_name.strip().lower()
        for k, v in ledger.items():
            if (
                v.get("date") == date_str
                and _normalize_lang(v.get("lang", "en")) == norm_lang
                and v.get("target_name", "").strip().lower() == norm_target
            ):
                return True, v.get("publish_id", "In Local Ledger")

    return False, ""


def mark_as_posted(
    game_id,
    date_str,
    publish_id,
    target_name="",
    post_data=None,
    lang="en",
    account_handle=None,
    account_id=None,
):
    """Records an uploaded video (Direct Post or Creator Inbox draft) in private/tiktok_ledger.json."""
    extra_fields = {
        "publish_id": publish_id,
        "target_name": target_name,
        "post_data": post_data or {},
    }
    if account_handle:
        extra_fields["account_handle"] = str(account_handle)
    if account_id:
        extra_fields["account_id"] = str(account_id)
    return record_posted_ledger_entry(
        _load_ledger,
        _save_ledger,
        game_id,
        date_str,
        extra_fields,
        lang=lang,
    )


# ── Caption Helper ────────────────────────────────────────────────────────────


def clean_tiktok_caption(caption: str, lang: str = "en") -> str:
    """
    Sanitizes caption for TikTok:
    - Strips #reels, #reel, #linkinbio, #enlaceenlabio hashtags
    - Strips 'link in bio' / '(link in bio!)' / '(enlace en la bio)' references
    - Ensures TikTok discovery hashtags (#fyp #futboltiktok #parati for ES, #fyp #footballtiktok #foryou for EN)
    - Normalizes spacing and clean line breaks
    """
    if not caption:
        return ""
    import re

    norm_lang = _normalize_lang(lang)
    text = caption
    # Remove #reels, #reel, #linkinbio, #enlaceenlabio, #linknabio hashtags (case-insensitive)
    text = re.sub(r"(?i)#reels\b", "", text)
    text = re.sub(r"(?i)#reel\b", "", text)
    text = re.sub(r"(?i)#linkinbio\b", "", text)
    text = re.sub(r"(?i)#enlaceenlabio\b", "", text)
    text = re.sub(r"(?i)#linknabio\b", "", text)

    # Remove "(link in bio!)", "link in bio", "(enlace en la bio)", "(link na bio)"
    text = re.sub(r"(?i)\(?\s*link\s+in\s+bio\s*!?\s*\)?", "", text)
    text = re.sub(r"(?i)\(?\s*(?:enlace|link)\s+en\s+la\s+bio\s*!?\s*\)?", "", text)
    text = re.sub(r"(?i)\(?\s*link\s+na\s+bio\s*!?\s*\)?", "", text)

    # Clean up empty parens and normalize spaces
    text = re.sub(r"\(\s*\)", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = "\n".join(line.strip() for line in text.split("\n"))
    text = re.sub(r"\n{3,}", "\n\n", text)

    # Strip any raw Playmaker URLs (including query params) down to the clean display domain
    text = strip_playmaker_urls_to_display_domain(text, lang=norm_lang)

    # Ensure TikTok specific discovery tags
    if "#fyp" not in text.lower():
        if norm_lang == "es":
            text = text.strip() + " #fyp #futboltiktok #parati"
        elif norm_lang == "pt":
            text = text.strip() + " #fyp #futeboltiktok #paravoce"
        else:
            text = text.strip() + " #fyp #footballtiktok #foryou"

    return text.strip()


def build_tiktok_caption(
    game_id="top_transfers",
    target_name="",
    matchday_context=None,
    date_str=None,
    lang="en",
    puzzle_date=None,
    context_date=None,
    explicit_day=None,
):
    """
    Generates high-converting, viral caption with relevant hashtags for TikTok.
    Excludes #reels and 'link in bio', optimizing for TikTok algorithmic distribution.
    """
    norm_lang = _normalize_lang(lang)
    try:
        from scripts.instagram_uploader import build_instagram_caption

        raw_cap = build_instagram_caption(
            game_id,
            target_name,
            matchday_context,
            date_str,
            lang=norm_lang,
            puzzle_date=puzzle_date,
            context_date=context_date,
            explicit_day=explicit_day,
        )
        return clean_tiktok_caption(raw_cap, lang=norm_lang)
    except Exception:
        # Fallback if instagram uploader is not imported
        play_url = format_platform_cta_url(
            platform="tiktok",
            medium="video",
            campaign=f"{game_id}_daily",
            game_id=game_id,
            lang=norm_lang,
        )
        if norm_lang == "es":
            return clean_tiktok_caption(
                f"¡Reto diario de fútbol! ¿Adivinas {target_name or 'la respuesta'}? ⚽ Juega en {play_url} #futbol #triviafutbol #playmaker",
                lang=norm_lang,
            )
        if norm_lang == "pt":
            return clean_tiktok_caption(
                f"Desafio diário de futebol! Consegue adivinhar {target_name or 'a resposta'}? ⚽ Jogue em {play_url} #futebol #triviafutebol #playmaker",
                lang=norm_lang,
            )
        return clean_tiktok_caption(
            f"Daily Football Challenge! Can you guess {target_name or 'the answer'}? ⚽ Play at {play_url} #football #soccer #trivia #playmaker",
            lang=norm_lang,
        )


# ── CLI Interface ────────────────────────────────────────────────────────────


def main():
    parser = argparse.ArgumentParser(
        description="Playmaker TikTok Video Uploader & Verification CLI"
    )
    parser.add_argument(
        "--verify",
        "--check",
        dest="verify",
        action="store_true",
        help="Verify TikTok connection and access token",
    )
    parser.add_argument(
        "--refresh-token",
        action="store_true",
        help="Manually force refresh TikTok OAuth access token",
    )
    parser.add_argument("--upload", type=str, help="Path to video file to upload to TikTok")
    parser.add_argument("--caption", type=str, help="Caption for the TikTok post")
    parser.add_argument("--title", type=str, help="Title for the post (max 150 chars)")
    parser.add_argument(
        "--privacy",
        default="PUBLIC_TO_EVERYONE",
        choices=["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY", "FOLLOWER_OF_CREATOR"],
        help="Privacy level",
    )
    parser.add_argument("--game", default="daily_short", help="Game ID for ledger tracking")
    parser.add_argument("--target", default="", help="Target name for ledger tracking")
    parser.add_argument(
        "--lang",
        default="en",
        choices=["en", "es"],
        help="Content language for caption and ledger tracking (en or es)",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Validate credentials and file without uploading"
    )
    parser.add_argument(
        "--require-direct-post",
        action="store_true",
        help="With --verify, exit 2 if PUBLIC_TO_EVERYONE Direct Post is unavailable; with --upload, disable automatic Creator Inbox fallback",
    )
    parser.add_argument(
        "--allow-inbox-draft",
        action="store_true",
        help="Allow fallback to TikTok Creator Inbox drafts (enabled by default unless --require-direct-post is set)",
    )
    parser.add_argument("--no-poll", action="store_true", help="Do not poll status after upload")
    parser.add_argument(
        "--reach-summary",
        action="store_true",
        help="Print daily TikTok reach summary (public posts vs. private drafts & remaining 24h budget)",
    )
    parser.add_argument(
        "--step-summary",
        type=str,
        default=None,
        help="Optional path to append Markdown reach summary (defaults to $GITHUB_STEP_SUMMARY when --reach-summary is set)",
    )
    parser.add_argument(
        "--draft-cap",
        type=int,
        default=None,
        help="Override rolling 24-hour Creator Inbox draft cap (default: 4 or $TIKTOK_INBOX_DRAFT_CAP_24H)",
    )

    args = parser.parse_args()

    if args.reach_summary:
        markdown = format_tiktok_reach_summary_markdown(draft_cap=args.draft_cap)
        print(markdown)
        write_tiktok_reach_summary(summary_path=args.step_summary, draft_cap=args.draft_cap)
        return

    if args.refresh_token:
        try:
            refresh_access_token()
            print("✅ Access token refreshed successfully.")
        except Exception as e:
            print(f"❌ Failed to refresh token: {_sanitize_diagnostic_text(e)}")
            sys.exit(1)
        return

    if args.verify:
        try:
            info = check_connection(
                silent=False,
                require_direct_post=args.require_direct_post,
            )
            privacy_summary = ", ".join(info.get("privacy_levels") or []) or "none"
            direct_post_label = "ENABLED" if info.get("direct_post_available") else "AUDIT_REQUIRED"
            print(
                f"✅ Connection verified: @{info['username']} (Name: {info['display_name']}, "
                f"Direct Post: {direct_post_label}, privacy_level_options: [{privacy_summary}])"
            )
        except TikTokAuditRequiredError as e:
            print(f"❌ TikTok Direct Post audit required: {_sanitize_diagnostic_text(e)}")
            sys.exit(TIKTOK_AUDIT_REQUIRED_EXIT_CODE)
        except Exception as e:
            print(f"❌ Connection check failed: {_sanitize_diagnostic_text(e)}")
            sys.exit(1)
        return

    if args.upload:
        video_path = os.path.abspath(args.upload)
        if not os.path.exists(video_path):
            print(f"❌ Video file does not exist: {video_path}")
            sys.exit(1)

        caption = args.caption or build_tiktok_caption(args.game, args.target, lang=args.lang)

        allow_inbox_draft = args.allow_inbox_draft or not args.require_direct_post

        if args.dry_run:
            print(f"🔎 Dry run enabled. File: {video_path} ({os.path.getsize(video_path)} bytes)")
            print(f"Caption: {caption}")
            print(f"Privacy: {args.privacy}")
            print(f"Allow inbox draft: {allow_inbox_draft}")
            return

        try:
            publish_id, res = upload_tiktok_now(
                video_path=video_path,
                caption=caption,
                privacy_level=args.privacy,
                title=args.title,
                poll_status=not args.no_poll,
                lang=args.lang,
                allow_inbox_draft=allow_inbox_draft,
            )
            today_str = get_operational_date().strftime("%Y-%m-%d")
            mark_as_posted(
                args.game,
                today_str,
                publish_id,
                target_name=args.target,
                post_data=res,
                lang=args.lang,
            )
            if _is_inbox_draft_entry(publish_id=publish_id, post_data=res):
                print(
                    f"🎉 Uploaded to TikTok Creator Inbox (SEND_TO_USER_INBOX)! "
                    f"Publish ID: {publish_id}"
                )
            else:
                print(f"🎉 Success! Publish ID: {publish_id}")
        except Exception as e:
            print(f"❌ TikTok upload failed: {_sanitize_diagnostic_text(e)}")
            sys.exit(1)
        return

    parser.print_help()


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
import os
import sys
import json
import math
import asyncio
import datetime
import argparse
import subprocess

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

try:
    from scripts.social_uploader_utils import (
        PLAYMAKER_TZ as PLAYMAKER_TZ,
        apply_matchday_metadata,
        get_operational_date as get_operational_date,
    )
except ImportError:
    from social_uploader_utils import (
        PLAYMAKER_TZ as PLAYMAKER_TZ,
        apply_matchday_metadata,
        get_operational_date as get_operational_date,
    )


from record_real_ui_short import record_short_video, ensure_server_running
from render_ugc_short import (
    extract_puzzle_data as extract_ugc_data,
    render_ugc_video,
    generate_social_copy as generate_ugc_caption,
)
from scripts.broll_manager import select_broll_clip
from scripts.audio_manager import get_track_display_name
from scripts.render_helpers import get_n_minus_2_date
from scripts.schedule_resolver import resolve_game_puzzle_ids
from scripts.social_config import build_utm_url, format_platform_cta_url
from scripts.youtube_uploader import (
    upload_short,
    build_default_metadata,
    get_channel_info,
    is_youtube_already_uploaded,
    load_matchday_context_for_date,
    is_puzzle_context_matched,
)
from scripts.instagram_uploader import (
    check_connection as check_ig_connection,
    upload_reel_now,
    queue_reel,
    run_daemon as run_ig_daemon,
    build_instagram_caption,
    start_background_daemon,
    is_already_posted as is_ig_already_posted,
    mark_as_posted as mark_ig_as_posted,
)

try:
    from scripts.tiktok_uploader import (
        TikTokAuditRequiredError,
        TikTokDraftCapExceededError,
        TikTokInboxFullError,
        check_connection as check_tt_connection,
        upload_tiktok_now,
        build_tiktok_caption,
        clean_tiktok_caption,
        is_already_posted as is_tt_already_posted,
        mark_as_posted as mark_tt_as_posted,
    )
except ImportError:

    class TikTokAuditRequiredError(RuntimeError):
        pass

    class TikTokInboxFullError(RuntimeError):
        pass

    class TikTokDraftCapExceededError(TikTokInboxFullError):
        pass

    check_tt_connection = None
    upload_tiktok_now = None
    build_tiktok_caption = None
    clean_tiktok_caption = None
    is_tt_already_posted = None
    mark_tt_as_posted = None


DAILY_GAMES = [
    {"id": "player_chain", "name": "Player Chain (Step 2)"},
    {"id": "passport_fc", "name": "Passport FC (Step 2)"},
]

CAREER_FLIGHT_GAME = {"id": "career_flight", "name": "Career Flight Map"}
PLAYED_WITH_GAME = {"id": "played_with", "name": "Played With"}
LINEM_UP_GAME = {"id": "linem_up", "name": "Lin'em Up"}

ALL_AVAILABLE_GAMES = [
    {"id": "career_flight", "name": "Career Flight Map"},
    {"id": "player_chain", "name": "Player Chain"},
    {"id": "passport_fc", "name": "Passport FC"},
    {"id": "top_transfers", "name": "Top Transfers"},
    {"id": "transfer_destination", "name": "Transfer Destination"},
    {"id": "club_connect", "name": "Club Connect"},
    {"id": "top_scorers", "name": "Top Scorers"},
    {"id": "this_and_that", "name": "This & That"},
    {"id": "linem_up", "name": "Lin'em Up"},
]

DEFAULT_PEAK_SLOTS = [
    7,
    10.5,
    17,
]  # 07:00 UTC (10:00 AM local Career Flight), 10:30 UTC (Carousel), 17:00 UTC (Video Short)


def select_games_for_mode(
    mode="auto", selected_game="", all_games=False, curr_hour=None, date_override=None
):
    """
    Selects which game(s) to process:
    - If all_games is True: returns ALL_AVAILABLE_GAMES (all 7)
    - If selected_game is provided: returns the matching game from ALL_AVAILABLE_GAMES or PLAYED_WITH_GAME
    - If mode in ('career', 'career_flight', 'morning'): returns [CAREER_FLIGHT_GAME] (10:00 AM user time / 07:00 UTC)
    - If mode in ('played_with', 'playedwith'): returns [PLAYED_WITH_GAME]
    - If mode in ('carousel', 'h2h'): returns [] (signals carousel-only execution at 10:30 UTC)
    - If mode in ('midday',): returns [DAILY_GAMES[0]] (Player Chain)
    - If mode in ('evening', 'night'): returns [DAILY_GAMES[1]] (Passport FC)
    - If mode == 'both': returns [CAREER_FLIGHT_GAME] + DAILY_GAMES
    - If mode in ('short', 'video', 'daily'): returns [Passport FC] on Wed–Sun (ISO weekdays 3–7) and [Player Chain] on Mon–Tue (ISO weekdays 1–2)
    - If mode == 'all': returns ALL_AVAILABLE_GAMES (7 games)
    - If mode == 'auto' (default):
        - If current UTC hour < 9 (Morning, ~07:00 UTC / 10:00 AM local UTC+3): returns [CAREER_FLIGHT_GAME]
        - If current UTC hour 9 <= h < 14 (Midday, ~10:30 UTC): returns [] (triggers 10:30 AM UTC H2H Carousel)
        - If current UTC hour >= 14 (Evening, ~17:00 UTC): returns 5:2 weekday cadence ([Passport FC] Wed–Sun, [Player Chain] Mon–Tue) for 17:00 UTC Video Short
    """
    if all_games:
        return ALL_AVAILABLE_GAMES
    if selected_game:
        if selected_game in ("played_with", "playedwith"):
            return [PLAYED_WITH_GAME]
        matched = [g for g in ALL_AVAILABLE_GAMES if g["id"] == selected_game]
        if matched:
            return matched
        available = [g["id"] for g in ALL_AVAILABLE_GAMES] + ["played_with"]
        raise ValueError(f"Unknown game ID '{selected_game}'. Available: {available}")

    mode_lower = (mode or "auto").lower()
    if mode_lower in ("career", "career_flight", "morning"):
        return [CAREER_FLIGHT_GAME]
    elif mode_lower in ("played_with", "playedwith"):
        return [PLAYED_WITH_GAME]
    elif mode_lower in ("this_and_that", "thisandthat"):
        return [{"id": "this_and_that", "name": "This & That"}]
    elif mode_lower in ("linem_up", "linemup", "line_up", "lineup"):
        return [LINEM_UP_GAME]
    elif mode_lower in ("carousel", "h2h"):
        return []
    elif mode_lower == "midday":
        return [DAILY_GAMES[0]]  # Player Chain
    elif mode_lower in ("evening", "night"):
        return [DAILY_GAMES[1]]  # Passport FC
    elif mode_lower == "both":
        return DAILY_GAMES
    elif mode_lower == "all":
        return ALL_AVAILABLE_GAMES

    # 5:2 weekday cadence: Passport FC on Wed–Sun (ISO weekdays 3–7),
    # Player Chain on Mon–Tue (ISO weekdays 1–2).
    day_idx = 0 if get_operational_date(date_override).isoweekday() in (1, 2) else 1
    daily_short = [DAILY_GAMES[day_idx]]

    if mode_lower in ("short", "video", "daily"):
        return daily_short

    # Auto mode:
    # Morning (< 9:00 UTC / 10:00 AM local UTC+3): 07:00 UTC Career Flight Short
    # Midday (9:00 - 14:00 UTC / 1:30 PM local UTC+3): 10:30 UTC H2H Carousel window
    # Evening (>= 14:00 UTC / 8:00 PM local UTC+3): 17:00 UTC Video Short window
    if curr_hour is None:
        curr_hour = datetime.datetime.now(datetime.UTC).hour

    if curr_hour < 9:
        return [CAREER_FLIGHT_GAME]
    elif curr_hour < 14:
        return []  # 10:30 AM UTC Carousel window
    return daily_short  # 17:00 PM UTC Video Short window


TIKTOK_INBOX_DRAFT_STATUS = "Inbox Draft"
TIKTOK_AUDIT_REQUIRED_STATUS = "Audit Required"
TIKTOK_INBOX_FULL_STATUS = "Skipped (Inbox Full)"
TIKTOK_DRAFT_CAP_STATUS = "Skipped (24h Draft Cap)"

FAILURE_STATUSES = frozenset(
    {
        "Render Failed",
        "Render Timeout",
        "Upload Error",
        "Queue Error",
        "Auth Error",
        TIKTOK_AUDIT_REQUIRED_STATUS,
    }
)

WARNING_STATUSES = frozenset(
    {
        TIKTOK_INBOX_DRAFT_STATUS,
        TIKTOK_INBOX_FULL_STATUS,
        TIKTOK_DRAFT_CAP_STATUS,
        "Processing",
    }
)

_FAILURE_CLASSIFICATION_MAP = {
    "Auth Error": "credential_error",
    "Render Failed": "render_failure",
    "Render Timeout": "render_timeout",
    "Upload Error": "platform_upload_error",
    "Queue Error": "platform_upload_error",
    TIKTOK_AUDIT_REQUIRED_STATUS: "audit_required",
}

_WARNING_CLASSIFICATION_MAP = {
    TIKTOK_INBOX_DRAFT_STATUS: "draft_only",
    TIKTOK_INBOX_FULL_STATUS: "tiktok_inbox_full",
    TIKTOK_DRAFT_CAP_STATUS: "tiktok_draft_cap",
    "Processing": "publish_processing",
}


def classify_failure_status(status):
    """Maps a pipeline status string to a structured CI failure category."""
    return _FAILURE_CLASSIFICATION_MAP.get(status, "")


def classify_warning_status(status):
    """Maps a non-fatal degraded pipeline status string to a structured CI warning category."""
    return _WARNING_CLASSIFICATION_MAP.get(status, "")


def _sanitize_diagnostic_text(text, max_len=240):
    """Redacts potential secrets/tokens and collapses newlines for Markdown summaries."""
    if not text:
        return "—"
    raw = str(text)
    try:
        from scripts.ci_state_sync import sanitize_log_text
    except ImportError:
        from ci_state_sync import sanitize_log_text
    cleaned = sanitize_log_text(raw)
    cleaned = " ".join(cleaned.splitlines()).strip().replace("|", "\\|")
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 3] + "..."
    return cleaned or "—"


def format_step_summary_markdown(
    results, mode="", selected_game="", lang="en", unexpected_error=None
):
    """Builds a structured Markdown diagnostic summary for $GITHUB_STEP_SUMMARY on failures or warnings."""
    is_warning_only = (
        unexpected_error is None
        and not has_pipeline_failures(results)
        and has_pipeline_warnings(results)
    )
    heading = (
        "## Daily Publisher Warnings (Degraded Run)"
        if is_warning_only
        else "## Daily Publisher Failure Diagnostics"
    )
    lines = [heading, ""]
    context_parts = []
    if mode:
        context_parts.append(f"**Mode:** `{mode}`")
    if selected_game:
        context_parts.append(f"**Game:** `{selected_game}`")
    if lang:
        context_parts.append(f"**Lang:** `{lang}`")
    if context_parts:
        lines.append(" | ".join(context_parts))
        lines.append("")

    if unexpected_error is not None:
        lines.append("**Failure Classification:** `render_failure` (unhandled pipeline exception)")
        lines.append("")
        lines.append(f"- **Error:** `{_sanitize_diagnostic_text(unexpected_error)}`")
        lines.append("")
        return "\n".join(lines)

    classifications = []
    warning_classifications = []
    rows = []
    platform_cols = (
        ("YouTube", "yt_status", "yt_url"),
        ("Instagram", "ig_status", "ig_url"),
        ("TikTok", "tt_status", "tt_url"),
    )
    for item in results or []:
        if not isinstance(item, dict):
            continue
        game_label = _sanitize_diagnostic_text(item.get("game", "Unknown"), max_len=80)
        for platform_name, status_key, detail_key in platform_cols:
            status_val = item.get(status_key, "—")
            category = classify_failure_status(status_val)
            warning_cat = classify_warning_status(status_val) if not category else ""
            if category and category not in classifications:
                classifications.append(category)
            if warning_cat and warning_cat not in warning_classifications:
                warning_classifications.append(warning_cat)
            detail_val = _sanitize_diagnostic_text(item.get(detail_key, "—"))
            display_cat = category or warning_cat or "ok"
            rows.append(
                f"| {game_label} | {platform_name} | `{status_val}` | "
                f"`{display_cat}` | {detail_val} |"
            )

    if classifications:
        formatted_cats = ", ".join(f"`{c}`" for c in classifications)
        lines.append(f"**Failure Classification:** {formatted_cats}")
        lines.append("")
    elif warning_classifications:
        formatted_warns = ", ".join(f"`{c}`" for c in warning_classifications)
        lines.append(f"**Warning Classification (Non-Fatal):** {formatted_warns}")
        lines.append("")

    if rows:
        lines.append("| Game | Platform | Status | Classification | Details |")
        lines.append("| --- | --- | --- | --- | --- |")
        lines.extend(rows)
        lines.append("")

    return "\n".join(lines)


def write_step_summary(
    results,
    mode="",
    selected_game="",
    lang="en",
    summary_path=None,
    unexpected_error=None,
):
    """Appends structured diagnostics to $GITHUB_STEP_SUMMARY when a failure or degraded warning occurred."""
    if (
        unexpected_error is None
        and not has_pipeline_failures(results)
        and not has_pipeline_warnings(results)
    ):
        return False
    target_path = (
        summary_path if summary_path is not None else os.environ.get("GITHUB_STEP_SUMMARY", "")
    )
    if not target_path:
        return False
    markdown = format_step_summary_markdown(
        results=results,
        mode=mode,
        selected_game=selected_game,
        lang=lang,
        unexpected_error=unexpected_error,
    )
    with open(target_path, "a", encoding="utf-8") as f:
        f.write(markdown + "\n")
    return True


def has_pipeline_failures(results):
    """Returns True if any processed result recorded a render, upload, queue, or auth failure."""
    if not results:
        return False
    for item in results:
        if not isinstance(item, dict):
            continue
        for key in ("yt_status", "ig_status", "tt_status"):
            if item.get(key) in FAILURE_STATUSES:
                return True
    return False


def has_pipeline_warnings(results):
    """Returns True if any processed result recorded a non-fatal degraded warning status."""
    if not results:
        return False
    for item in results:
        if not isinstance(item, dict):
            continue
        for key in ("yt_status", "ig_status", "tt_status"):
            if item.get(key) in WARNING_STATUSES:
                return True
    return False


OUTCOME_SUCCESS_STATUSES = frozenset({"Live Now", "Scheduled", "Already Uploaded"})
OUTCOME_DRY_RUN_STATUSES = frozenset({"Dry Run", "Rendered (Dry Run)", "Preview Generated"})


def _normalize_platform_outcome(raw_statuses, unexpected_error=None):
    """Normalizes a list of raw status strings for one platform into a non-secret summary dict."""
    if unexpected_error is not None:
        return {
            "status": "failed",
            "raw_status": "Unexpected Error",
            "classification": "render_failure",
        }

    cleaned = [str(s).strip() for s in raw_statuses if s is not None and str(s).strip()]
    for status in cleaned:
        if status in FAILURE_STATUSES:
            entry = {"status": "failed", "raw_status": status}
            category = classify_failure_status(status)
            if category:
                entry["classification"] = category
            return entry

    for status in cleaned:
        if status in OUTCOME_SUCCESS_STATUSES or status.startswith("Queued"):
            return {"status": "completed", "raw_status": status}

    for status in cleaned:
        if status == TIKTOK_INBOX_DRAFT_STATUS:
            return {
                "status": "draft_only",
                "raw_status": status,
                "classification": "draft_only",
            }

    for status in cleaned:
        if status in OUTCOME_DRY_RUN_STATUSES:
            return {"status": "dry_run", "raw_status": status}

    for status in cleaned:
        if status in WARNING_STATUSES:
            entry = {"status": "skipped", "raw_status": status}
            warning_cat = classify_warning_status(status)
            if warning_cat:
                entry["reason"] = warning_cat
            return entry

    fallback_raw = cleaned[0] if cleaned else "Skipped"
    return {"status": "skipped", "raw_status": fallback_raw}


def build_platform_outcome_summary(
    results,
    *,
    mode="",
    selected_game="",
    lang="en",
    dry_run=False,
    unexpected_error=None,
):
    """
    Builds a strictly non-secret per-platform outcome summary dict for CI slot ledger recording.
    Never includes tokens, cookies, credentials, raw URLs, or exception payloads.
    """
    platform_keys = (
        ("youtube", "yt_status"),
        ("instagram", "ig_status"),
        ("tiktok", "tt_status"),
    )
    platforms = {}
    for platform_name, status_key in platform_keys:
        raw_statuses = [
            item.get(status_key)
            for item in (results or [])
            if isinstance(item, dict) and status_key in item
        ]
        platforms[platform_name] = _normalize_platform_outcome(
            raw_statuses, unexpected_error=unexpected_error
        )

    has_failures = unexpected_error is not None or has_pipeline_failures(results)
    has_warnings = has_pipeline_warnings(results)
    summary = {
        "mode": str(mode or "auto").strip().lower() or "auto",
        "lang": str(lang or "en").strip().lower() or "en",
        "dry_run": bool(dry_run),
        "has_failures": bool(has_failures),
        "has_warnings": bool(has_warnings),
        "recorded_at": datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    }
    if selected_game:
        summary["game"] = str(selected_game).strip()
    return summary


def write_platform_outcome_json(
    outcome_path,
    results,
    *,
    mode="",
    selected_game="",
    lang="en",
    dry_run=False,
    unexpected_error=None,
):
    """Writes the sanitized per-platform outcome summary to outcome_path when provided."""
    if not outcome_path or not str(outcome_path).strip():
        return None
    target_path = str(outcome_path).strip()
    summary = build_platform_outcome_summary(
        results,
        mode=mode,
        selected_game=selected_game,
        lang=lang,
        dry_run=dry_run,
        unexpected_error=unexpected_error,
    )
    parent_dir = os.path.dirname(os.path.abspath(target_path))
    if parent_dir:
        os.makedirs(parent_dir, exist_ok=True)
    with open(target_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2, sort_keys=True, ensure_ascii=False)
        f.write("\n")
    return summary


N_MINUS_2_GAMES = frozenset({"played_with", "teammates", "career_flight"})


def resolve_effective_puzzle_date(game_id, op_date):
    """Returns the effective schedule date for a game (N-2 for delayed modes, op_date otherwise)."""
    base_date = get_operational_date(op_date)
    if game_id in N_MINUS_2_GAMES:
        return get_n_minus_2_date(base_date)
    return base_date


def decorate_matchday_metadata(
    game_id,
    target_name="",
    matchday_context=None,
    yt_title=None,
    yt_desc=None,
    yt_tags=None,
    ig_caption=None,
    tt_caption=None,
    lang="en",
    puzzle_date=None,
    context_date=None,
    explicit_day=None,
):
    """Applies matchday hooks, descriptions, and deduplicated tags when context matches."""
    matched = is_puzzle_context_matched(
        game_id,
        target_name,
        matchday_context,
        puzzle_date=puzzle_date,
        context_date=context_date,
        explicit_day=explicit_day,
    )
    return apply_matchday_metadata(
        yt_title=yt_title,
        yt_desc=yt_desc,
        yt_tags=yt_tags,
        ig_caption=ig_caption,
        tt_caption=tt_caption,
        matchday_context=matchday_context,
        is_matched=matched,
        lang=lang,
    )


def compute_scheduled_slots(num_videos, start_dt=None, slot_hours=None, immediate_first=True):
    """
    Computes scheduled publishing datetime slots.
    By default (immediate_first=True), publishes immediately live upon run.
    """
    if start_dt is None:
        start_dt = datetime.datetime.now(datetime.UTC)
    if slot_hours is None:
        slot_hours = DEFAULT_PEAK_SLOTS

    validated_hours = []
    for h in slot_hours:
        if (
            isinstance(h, bool)
            or not isinstance(h, (int, float))
            or not math.isfinite(h)
            or h < 0
            or h >= 24
        ):
            raise ValueError(f"Slot hour must be within 0 <= h < 24, got {h!r}")
        validated_hours.append(float(h))

    slots = []
    if immediate_first and num_videos > 0:
        for _ in range(num_videos):
            slots.append({"dt": start_dt, "iso": None, "label": "NOW (Immediate Live Public)"})
        return slots

    sorted_hours = sorted(validated_hours)
    curr_date = start_dt.date()
    for day_offset in range(14):
        d = curr_date + datetime.timedelta(days=day_offset)
        day_start = datetime.datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=datetime.UTC)
        for h in sorted_hours:
            total_minutes = round(h * 60)
            candidate_dt = day_start + datetime.timedelta(minutes=total_minutes)
            if candidate_dt > start_dt + datetime.timedelta(minutes=5):
                if len(slots) < num_videos:
                    slots.append(
                        {
                            "dt": candidate_dt,
                            "iso": candidate_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "label": f"{candidate_dt.strftime('%Y-%m-%d %H:%M UTC')}",
                        }
                    )
            if len(slots) >= num_videos:
                break
        if len(slots) >= num_videos:
            break

    return slots


def _resolve_short_game_day(game_id, day=None, date_override=None):
    """Resolve `(chrono_pnum, content_id)` for a Short, preserving explicit day overrides."""
    if day is not None:
        explicit_day = int(day)
        return explicit_day, explicit_day
    op_date = get_operational_date(date_override)
    chrono_pnum, content_id = resolve_game_puzzle_ids(game_id, target_date=op_date)
    if content_id is None:
        return 1, 1
    return (chrono_pnum if chrono_pnum is not None else content_id), content_id


def get_target_name_from_game(game_id, day=None, date_str=None):
    """
    Extracts the daily puzzle target name/theme directly from the compiled HTML or UGC puzzle dataset.
    Allows running live API deduplication BEFORE spending 2-3 minutes rendering video.
    """
    if game_id == "career_flight":
        try:
            from render_career_flight_short import load_destination_puzzle

            career_target_date = get_n_minus_2_date(get_operational_date(date_str))
            p_data = load_destination_puzzle(
                target_date=career_target_date, puzzle_num_override=day
            )
            return p_data.get("player_name", "")
        except Exception:
            return ""

    if game_id == "played_with":
        try:
            from render_played_with_short import load_played_with_puzzle

            played_with_target_date = get_n_minus_2_date(get_operational_date(date_str))
            p_data = load_played_with_puzzle(
                day=day, date_str=played_with_target_date.strftime("%Y-%m-%d")
            )
            display_day = p_data.get("chrono_pnum") or p_data.get("game_day") or p_data.get("day")
            if display_day:
                return f"WHO AM I? #{display_day}"
            steps = p_data.get("steps", [])
            if len(steps) >= 5:
                from scripts.video_copy_i18n import extract_player_surname

                s4 = extract_player_surname(steps[3]["teammate_name"])
                s5 = extract_player_surname(steps[4]["teammate_name"])
                return f"{s4} & {s5}"
            return "WHO AM I?"
        except Exception:
            return ""

    if game_id == "this_and_that":
        try:
            import pandas as pd

            df = pd.read_csv(os.path.join(BASE_DIR, "daily_this_and_that_games.csv"))
            _, content_id = _resolve_short_game_day(
                "this_and_that", day=day, date_override=date_str
            )
            row = (
                df[df["game_day"] == content_id].iloc[0]
                if len(df[df["game_day"] == content_id]) > 0
                else df.iloc[0]
            )
            return f"{row['statement_a']} & {row['statement_b']}"
        except Exception:
            return ""

    if game_id == "linem_up":
        try:
            import json

            json_path = os.path.join(BASE_DIR, "data", "daily_linem_up_games.json")
            with open(json_path, encoding="utf-8") as f:
                games_list = json.load(f)
            _, content_id = _resolve_short_game_day("linem_up", day=day, date_override=date_str)
            game_day_cycled = ((content_id - 1) % len(games_list)) + 1
            row = next(
                (g for g in games_list if g.get("game_day") == game_day_cycled), games_list[0]
            )
            return row.get("clash_name", "Historic Clash")
        except Exception:
            return ""

    if game_id in ("player_chain", "passport_fc"):
        try:
            target_dt = get_operational_date(date_str)
            ugc = extract_ugc_data(game_id, day=day, target_date=target_dt)
            return f"{ugc['entity_1']} & {ugc['entity_2']}"
        except Exception:
            pass

    if game_id == "teammates":
        try:
            from render_teammates_short import load_teammates_puzzle

            tm_target_date = get_n_minus_2_date(get_operational_date(date_str))
            p_data = load_teammates_puzzle(
                puzzle_num=day, date_str=tm_target_date.strftime("%Y-%m-%d")
            )
            display_day = p_data.get("chrono_pnum") or p_data.get("puzzle_num")
            if display_day:
                return f"GUESS THE TEAMMATE #{display_day}"
            return p_data.get("main_player", {}).get("name", "")
        except Exception:
            return ""

    try:
        import fetch_daily

        _, content_id = _resolve_short_game_day(game_id, day=day, date_override=date_str)
        loader_map = {
            "top_transfers": (fetch_daily.load_top_transfers, ("name",)),
            "transfer_destination": (fetch_daily.load_transfer_destination, ("player_name",)),
            "top_scorers": (fetch_daily.load_top_scorers, ("name",)),
            "club_connect": (fetch_daily.load_club_connect, ("club",)),
            "anyone_but": (fetch_daily.load_anyone_but, ("excluded_player",)),
            "player_chain": (fetch_daily.load_player_chain, ("target_player",)),
            "passport_fc": (fetch_daily.load_passport_fc, ("club",)),
        }
        loader_entry = loader_map.get(game_id)
        if loader_entry:
            loader_fn, keys = loader_entry
            game_data, _ = loader_fn(content_id)
            if isinstance(game_data, dict):
                for key in keys:
                    val = game_data.get(key)
                    if val:
                        return str(val)
    except Exception as e:
        print(f"⚠️ Could not resolve target name from dataset for {game_id}: {e}")
    return ""


def prepare_youtube_video(video_path, strip_audio=True):
    """
    Prepares a clean video file for YouTube Shorts.
    If strip_audio is True, strips all audio tracks using FFmpeg (-an) so YouTube Shorts
    upload without synthesized/background sound interference, optimizing retention metrics.
    """
    if not strip_audio or not video_path or not os.path.exists(video_path):
        return video_path

    silent_path = video_path.replace(".mp4", "_yt_silent.mp4")
    try:
        cmd = ["ffmpeg", "-y", "-i", video_path, "-c:v", "copy", "-an", silent_path]
        res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if res.returncode == 0 and os.path.exists(silent_path) and os.path.getsize(silent_path) > 0:
            return silent_path
    except Exception as e:
        print(f"⚠️ YouTube audio strip notice: {e}")
    return video_path


async def publish_daily_h2h_carousel(
    dry_run=False, force=False, no_instagram=False, date=None, lang="en"
):
    """
    Generates today's H2H Carousel matchup and publishes it to Instagram.
    Includes full deduplication checks and CDN upload.
    """
    from scripts.generate_h2h_carousel import get_daily_h2h_matchup, render_carousel_slides_async
    from scripts.instagram_uploader import is_already_posted, mark_as_posted, upload_carousel_now
    from scripts.social_uploader_utils import normalize_lang

    norm_lang = normalize_lang(lang)
    today_str = get_operational_date(date).strftime("%Y-%m-%d")
    p_a, p_b = get_daily_h2h_matchup(date_str=today_str)
    target_pair = f"{p_a} & {p_b}"

    print("\n" + "=" * 68)
    print(f"🎠  PLAYMAKER — DAILY H2H CAROUSEL [{norm_lang.upper()}] ({p_a} vs {p_b})")
    print("=" * 68)

    # 1. Deduplication check
    if not no_instagram and not force:
        already_done, existing_url = is_already_posted(
            "h2h_carousel", today_str, target_name=target_pair, lang=norm_lang
        )
        if already_done:
            print(f"ℹ️ Today's H2H Carousel ({target_pair}) is already published: {existing_url}")
            return {
                "game": f"H2H: {target_pair}",
                "ig_status": "Already Uploaded",
                "ig_url": existing_url,
                "yt_status": "—",
                "yt_url": "—",
            }

    # 2. Render slides
    print(f"🎨 Rendering 6 high-contrast comparison slides for {p_a} vs {p_b}...")
    slides, caption = await render_carousel_slides_async(
        p_a, p_b, date_str=today_str, lang=norm_lang
    )
    print(f"✅ Generated {len(slides)} slides.")

    if dry_run:
        print(f"🔎 Dry run: {len(slides)} slides rendered, skipping Instagram upload.")
        return {
            "game": f"H2H: {target_pair}",
            "ig_status": "Dry Run",
            "ig_url": slides[0] if slides else "",
            "yt_status": "—",
            "yt_url": "—",
        }

    if no_instagram:
        print("ℹ️ --no-instagram specified, skipping upload.")
        return {
            "game": f"H2H: {target_pair}",
            "ig_status": "Skipped",
            "ig_url": "—",
            "yt_status": "—",
            "yt_url": "—",
        }

    # 3. Upload to Instagram
    try:
        ig_media_id, permalink = upload_carousel_now(slides, caption=caption)
        mark_as_posted("h2h_carousel", today_str, permalink, ig_media_id, lang=norm_lang)
        print(f"🎉 Live Instagram Carousel URL: {permalink}")
        return {
            "game": f"H2H: {target_pair}",
            "ig_status": "Live Now",
            "ig_url": permalink,
            "yt_status": "—",
            "yt_url": "—",
        }
    except Exception as e:
        print(f"❌ Instagram Carousel upload error: {e}")
        return {
            "game": f"H2H: {target_pair}",
            "ig_status": "Upload Error",
            "ig_url": str(e),
            "yt_status": "—",
            "yt_url": "—",
        }


def publish_daily_h2h_carousel_sync(
    dry_run=False, force=False, no_instagram=False, date=None, lang="en"
):
    """Synchronous entrypoint for publish_daily_h2h_carousel."""
    return asyncio.run(
        publish_daily_h2h_carousel(
            dry_run=dry_run, force=force, no_instagram=no_instagram, date=date, lang=lang
        )
    )


async def process_all_games(
    mode="auto",
    slot_hours=None,
    fast_mode=False,
    port=8080,
    dry_run=False,
    selected_game="",
    all_games=False,
    no_youtube=False,
    no_instagram=False,
    no_tiktok=False,
    instant_reels=True,
    immediate_first=True,
    wait_queue=False,
    force=False,
    trending_audio=True,
    youtube_audio=True,
    day=None,
    date=None,
    preview=False,
    lang="en",
):
    from scripts.social_uploader_utils import normalize_lang

    norm_lang = normalize_lang(lang)
    lang_suffix = f"_{norm_lang}" if norm_lang in ("es", "pt") else ""
    utm_content = norm_lang if norm_lang in ("es", "pt") else None

    print("\n" + "=" * 68)
    print(
        f"   ⚽  PLAYMAKER — DAILY SOCIAL AUTO-PUBLISHER [{norm_lang.upper()}] (SHORTS, CAROUSELS, TIKTOK)"
    )
    print("=" * 68)

    op_date = get_operational_date(date)
    today_str = op_date.strftime("%Y-%m-%d")
    now_utc = datetime.datetime.now(datetime.UTC)
    curr_hour = now_utc.hour
    mode_lower = (mode or "auto").lower()

    # 1. Determine slot routing:
    # - Morning Slot (07:00 UTC / 10:00 AM local UTC+3): Career Flight Short
    # - Midday Slot (10:30 UTC / 1:30 PM local UTC+3): H2H Carousel
    # - Evening Slot (17:00 UTC / 8:00 PM local UTC+3): Video Short (Player Chain / Passport FC)
    is_career_slot = (
        (mode_lower in ("career", "career_flight", "morning"))
        or (selected_game == "career_flight")
        or (mode_lower == "auto" and curr_hour < 9)
    )
    is_played_with_slot = (mode_lower in ("played_with", "playedwith")) or (
        selected_game == "played_with"
    )
    is_linem_up_slot = (mode_lower in ("linem_up", "linemup", "line_up", "lineup")) or (
        selected_game == "linem_up"
    )
    is_carousel_slot = (mode_lower in ("carousel", "h2h")) or (
        mode_lower == "auto" and 9 <= curr_hour < 14 and not selected_game
    )
    is_short_slot = (
        (mode_lower in ("short", "video", "daily", "midday", "evening", "night"))
        or (mode_lower == "auto" and curr_hour >= 14)
        or is_career_slot
        or is_played_with_slot
        or is_linem_up_slot
    )
    is_all = (mode_lower == "all") or all_games

    results = []

    if is_carousel_slot or is_all:
        carousel_res = await publish_daily_h2h_carousel(
            dry_run=dry_run, force=force, no_instagram=no_instagram, date=date, lang=norm_lang
        )
        results.append(carousel_res)
        if not is_all and not is_short_slot:
            print("\n" + "=" * 80)
            print("                      🎉 BATCH SUMMARY REPORT")
            print("=" * 80)
            print(f"{'Item':<26} | {'YouTube Shorts':<24} | {'Instagram':<26}")
            print("-" * 80)
            for r in results:
                print(
                    f"{r['game']:<26} | {r.get('yt_status', '—'):<24} | {r.get('ig_status', '—'):<26}"
                )
            print("=" * 80 + "\n")
            return results

    # 2. Verify YouTube channel identity (for Video Shorts)
    channel_title, channel_id = None, None
    if not no_youtube:
        try:
            channel_title, channel_id = get_channel_info()
            if channel_id:
                print(f"📺 YouTube Channel: \033[1;32m{channel_title}\033[0m (ID: {channel_id})")
        except Exception as e:
            print(f"⚠️ YouTube check warning: {e}")

    # 3. Verify Instagram identity
    ig_username, ig_id = None, None
    ig_auth_error = None
    if not no_instagram:
        try:
            ig_username, ig_id = check_ig_connection(silent=True)
            if ig_id:
                print(f"📸 Instagram Account: \033[1;32m@{ig_username}\033[0m (ID: {ig_id})")
            else:
                ig_auth_error = "Instagram preflight returned no account ID"
                print(f"⚠️ Instagram auth warning: {ig_auth_error}")
        except Exception as e:
            ig_auth_error = str(e)
            print(f"⚠️ Instagram warning: {e}")

    # 4. Verify TikTok identity
    tt_username = None
    tt_open_id = None
    tt_auth_error = None
    tt_direct_post_available = False
    if not no_tiktok and check_tt_connection:
        tt_config_path = os.path.join(BASE_DIR, "private", "tiktok_config.json")
        if not os.path.exists(tt_config_path):
            print(
                "ℹ️ TikTok configuration not found (private/tiktok_config.json). TikTok uploads disabled."
            )
            no_tiktok = True
        else:
            try:
                tt_info = check_tt_connection(silent=True)
                if not tt_info or not isinstance(tt_info, dict):
                    tt_auth_error = "TikTok preflight returned empty account info"
                    print(f"⚠️ TikTok auth warning: {tt_auth_error}")
                else:
                    tt_username = tt_info.get("username") or None
                    tt_open_id = tt_info.get("open_id") or None
                    tt_direct_post_available = bool(tt_info.get("direct_post_available", False))
                    dp_label = (
                        "Direct Post ENABLED (PUBLIC_TO_EVERYONE)"
                        if tt_direct_post_available
                        else "Direct Post AUDIT REQUIRED (Creator Inbox draft fallback)"
                    )
                    print(
                        f"🎵 TikTok Account: \033[1;32m@{tt_username or 'unknown'}\033[0m "
                        f"({tt_info.get('display_name', '')}) — {dp_label}"
                    )
            except Exception as e:
                tt_auth_error = str(e)
                print(f"⚠️ TikTok warning: {e}")
    elif not check_tt_connection:
        no_tiktok = True

    matchday_context = load_matchday_context_for_date(today_str)
    if matchday_context:
        print("\n" + "🔥" * 34)
        print(
            f"   MATCHDAY SPECIAL ACTIVE: {matchday_context.get('clash_name')} ({matchday_context.get('competition')})"
        )
        print(f"   Hook: {matchday_context.get('hook')}")
        print(f"   Tags: {' '.join(matchday_context.get('hashtags', []))}")
        print("🔥" * 34 + "\n")

    # 4. Compile today's latest daily puzzles
    if (
        os.environ.get("TESTING") != "true"
        and not dry_run
        and not preview
        and selected_game not in ("played_with", "this_and_that", "linem_up")
        and mode_lower not in ("this_and_that", "linem_up", "linemup")
    ):
        print("🔄 Ensuring today's HTML game files are fully compiled and up to date...")
        try:
            subprocess.run([sys.executable, os.path.join(BASE_DIR, "fetch_daily.py")], check=True)
        except Exception as e:
            print(f"⚠️ fetch_daily notice: {e}")

    games_to_run = select_games_for_mode(
        mode=mode, selected_game=selected_game, all_games=is_all, date_override=date
    )

    requires_server = any(
        g["id"] not in ("career_flight", "played_with", "player_chain", "passport_fc")
        for g in games_to_run
    )
    server_proc = ensure_server_running(port) if requires_server else None

    has_queued_reels = False

    try:
        now_utc = datetime.datetime.now(datetime.UTC)
        target_slots = compute_scheduled_slots(
            num_videos=len(games_to_run),
            start_dt=now_utc,
            slot_hours=slot_hours,
            immediate_first=immediate_first,
        )

        session_used_broll = []

        for i, game in enumerate(games_to_run):
            game_id = game["id"]
            game_name = game["name"]
            slot_info = target_slots[i]
            publish_at = slot_info["iso"]
            timing_label = slot_info["label"]

            print("\n" + "-" * 68)
            print(f"🎬 [{i + 1}/{len(games_to_run)}] Processing: {game_name} ({game_id})")
            print(f"⏰ Schedule Target: {timing_label}")
            print("-" * 68)

            # Pre-flight check: extract target name from HTML
            preview_target = get_target_name_from_game(game_id, day=day, date_str=date)
            if preview_target:
                print(f"🔍 Pre-flight detected target: '{preview_target}' for {game_name}")

            # Deduplication checks
            yt_already_done = False
            yt_existing_url = ""
            ig_already_done = False
            ig_existing_url = ""
            tt_already_done = False
            tt_existing_url = ""

            if not force and not dry_run:
                # 1. YouTube check
                if not no_youtube and channel_id:
                    try:
                        yt_already_done, yt_existing_url = is_youtube_already_uploaded(
                            game_id=game_id,
                            target_name=preview_target,
                            date_str=today_str,
                            lang=norm_lang,
                        )
                        if yt_already_done:
                            print(
                                f"   ℹ️ [YouTube Check ({norm_lang})] Already uploaded today: {yt_existing_url}"
                            )
                    except Exception as e:
                        print(f"   ⚠️ YouTube deduplication check error: {e}")

                # 2. Instagram check
                if not no_instagram and ig_id:
                    try:
                        ig_already_done, ig_existing_url = is_ig_already_posted(
                            game_id=game_id,
                            date_str=today_str,
                            target_name=preview_target,
                            lang=norm_lang,
                        )
                        if ig_already_done:
                            print(
                                f"   ℹ️ [Instagram Check ({norm_lang})] Already uploaded today: {ig_existing_url}"
                            )
                    except Exception as e:
                        print(f"   ⚠️ Instagram deduplication check error: {e}")

                # 3. TikTok check
                if not no_tiktok and not tt_auth_error and is_tt_already_posted:
                    try:
                        tt_already_done, tt_existing_url = is_tt_already_posted(
                            game_id=game_id,
                            date_str=today_str,
                            target_name=preview_target,
                            lang=norm_lang,
                        )
                        if tt_already_done:
                            print(
                                f"   ℹ️ [TikTok Check ({norm_lang})] Already uploaded today: {tt_existing_url}"
                            )
                    except Exception as e:
                        print(f"   ⚠️ TikTok deduplication check error: {e}")

                # If all requested platforms are already uploaded (or blocked by preflight auth errors), skip rendering!
                yt_satisfied = no_youtube or yt_already_done
                ig_satisfied = no_instagram or ig_already_done or bool(ig_auth_error)
                tt_satisfied = no_tiktok or tt_already_done or bool(tt_auth_error)

                if yt_satisfied and ig_satisfied and tt_satisfied:
                    print(
                        f"\n⚡ [Deduplication] All requested platforms already have today's video for {game_name}!"
                    )
                    print(
                        "   Skipping browser launch and video rendering to save compute & prevent duplicates.\n"
                    )
                    results.append(
                        {
                            "game": game_name,
                            "yt_status": "Already Uploaded" if yt_already_done else "Skipped",
                            "yt_url": yt_existing_url if yt_already_done else "—",
                            "ig_status": (
                                "Already Uploaded"
                                if ig_already_done
                                else ("Auth Error" if ig_auth_error else "Skipped")
                            ),
                            "ig_url": (
                                ig_existing_url
                                if ig_already_done
                                else (ig_auth_error if ig_auth_error else "—")
                            ),
                            "tt_status": (
                                "Already Uploaded"
                                if tt_already_done
                                else ("Auth Error" if tt_auth_error else "Skipped")
                            ),
                            "tt_url": (
                                tt_existing_url
                                if tt_already_done
                                else (tt_auth_error if tt_auth_error else "—")
                            ),
                        }
                    )
                    continue

            # Render video
            custom_ig_caption = None
            custom_yt_title = None
            custom_yt_desc = None
            custom_yt_tags = None
            audio_track_title = "Trending Football Beat"
            render_failure_status = "Render Failed"
            render_failure_detail = "—"

            try:
                if game_id == "career_flight":
                    from render_career_flight_short import (
                        render_career_flight_video,
                        load_destination_puzzle,
                        generate_career_flight_metadata,
                    )

                    career_target_date = get_n_minus_2_date(op_date)
                    puzzle_data = load_destination_puzzle(
                        target_date=career_target_date, puzzle_num_override=day
                    )
                    target_name = puzzle_data["player_name"]
                    meta = generate_career_flight_metadata(puzzle_data, lang=norm_lang)
                    custom_yt_title = meta["youtube_title"]
                    custom_yt_desc = meta["youtube_description"]
                    custom_yt_tags = meta["youtube_tags"]
                    custom_ig_caption = meta["instagram_caption"]
                    audio_track_title = "Career Flight Audio"

                    os.makedirs(os.path.join(BASE_DIR, "output_shorts"), exist_ok=True)
                    clean_name = target_name.replace(" ", "_").replace("'", "")
                    video_out = os.path.join(
                        BASE_DIR,
                        "output_shorts",
                        f"career_flight_{clean_name}_{today_str}{lang_suffix}.mp4",
                    )
                    video_path = render_career_flight_video(
                        target_date=career_target_date,
                        puzzle_num=day,
                        output_path=video_out,
                        force=force,
                        lang=norm_lang,
                    )

                elif game_id == "played_with":
                    from render_played_with_short import (
                        load_played_with_puzzle,
                        render_played_with_video,
                        render_played_with_frame,
                        generate_social_copy as generate_played_with_social_copy,
                    )

                    played_with_target_date = get_n_minus_2_date(op_date)
                    puzzle_data = load_played_with_puzzle(
                        day=day, date_str=played_with_target_date.strftime("%Y-%m-%d")
                    )
                    target_name = puzzle_data["mystery_player"]
                    social_meta = generate_played_with_social_copy(puzzle_data, lang=norm_lang)

                    yt_played_with_url = build_utm_url(
                        source="youtube",
                        medium="organic_video",
                        campaign="played_with_daily",
                        game_id="played_with",
                        lang=norm_lang,
                        content=utm_content,
                    )
                    custom_yt_title = social_meta.get("youtube_title")
                    played_with_steps = puzzle_data.get("steps") or []
                    clue_bullets_en = "\n".join(
                        f"• I played {s['appearances_together']} games with {s['teammate_name']}"
                        for s in played_with_steps
                        if isinstance(s, dict)
                        and "appearances_together" in s
                        and "teammate_name" in s
                    )
                    yt_body_en = (
                        f"I played with these {len(played_with_steps)} teammates during my career:\n"
                        f"{clue_bullets_en}\n\n"
                        f"Can you name this player before checking the comments? 👇 Drop your shout below!"
                        if clue_bullets_en
                        else "Can you name this mystery footballer from his 5 teammates? 👇 Drop your shout below!"
                    )
                    custom_yt_desc = (
                        f"{custom_yt_title}\n\n"
                        f"{yt_body_en}\n\n"
                        f"🎮 Play today's free daily puzzles on Playmaker:\n"
                        f"👉 {yt_played_with_url}\n\n"
                        f"#Shorts #football #soccer #ballknowledge #trivia #playmaker"
                    )
                    custom_yt_tags = [t.lstrip("#") for t in social_meta.get("hashtags", [])]
                    custom_ig_caption = social_meta.get("caption")
                    audio_track_title = "Trending Football Beat"

                    os.makedirs(os.path.join(BASE_DIR, "output_shorts"), exist_ok=True)
                    clean_name = target_name.replace(" ", "_").replace("'", "")
                    puzzle_day = puzzle_data.get("game_day", 1)

                    if preview:
                        preview_out = os.path.join(
                            BASE_DIR,
                            "output_shorts",
                            f"played_with_preview_{clean_name}_day_{puzzle_day}{lang_suffix}.jpg",
                        )
                        broll_clip = select_broll_clip(
                            exclude_paths=session_used_broll,
                            game_id="played_with",
                            record_usage=False,
                        )
                        cap = None
                        if broll_clip and os.path.exists(broll_clip):
                            try:
                                import cv2

                                cap = cv2.VideoCapture(broll_clip)
                            except Exception:
                                cap = None
                        frame = None
                        if cap and cap.isOpened():
                            target_f = min(
                                int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) - 1, int(5.8 * 30)
                            )
                            cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, target_f))
                            ret, frame = cap.read()
                            cap.release()
                        pil_img = render_played_with_frame(
                            frame, puzzle_data, frame_idx=180, total_frames=225, lang=norm_lang
                        )
                        pil_img.convert("RGB").save(preview_out, quality=95)
                        video_path = preview_out
                        print(
                            f"📸 [Preview Mode] Played With preview frame generated: {preview_out}"
                        )
                    else:
                        video_out = os.path.join(
                            BASE_DIR,
                            "output_shorts",
                            f"played_with_{clean_name}_day_{puzzle_day}_{today_str}{lang_suffix}.mp4",
                        )
                        broll_clip = select_broll_clip(
                            exclude_paths=session_used_broll,
                            game_id="played_with",
                            record_usage=not dry_run,
                        )
                        if broll_clip:
                            session_used_broll.append(broll_clip)
                        video_path = render_played_with_video(
                            puzzle_data=puzzle_data,
                            output_path=video_out,
                            bg_clip=broll_clip,
                            lang=norm_lang,
                        )

                elif game_id == "this_and_that":
                    import pandas as pd

                    df = pd.read_csv(os.path.join(BASE_DIR, "daily_this_and_that_games.csv"))
                    chrono_pnum, content_id = _resolve_short_game_day(
                        "this_and_that", day=day, date_override=date
                    )
                    row = (
                        df[df["game_day"] == content_id].iloc[0]
                        if len(df[df["game_day"] == content_id]) > 0
                        else df.iloc[0]
                    )
                    target_name = f"{row['statement_a']} & {row['statement_b']}"

                    yt_tat_url = build_utm_url(
                        source="youtube",
                        medium="organic_video",
                        campaign="this_and_that_daily",
                        game_id="this_and_that",
                        lang=norm_lang,
                        content=utm_content,
                    )
                    ig_tat_url = format_platform_cta_url(
                        platform="instagram",
                        medium="organic_video",
                        campaign="this_and_that_daily",
                        game_id="this_and_that",
                        lang=norm_lang,
                    )
                    from scripts.video_copy_i18n import format_this_and_that_youtube_title

                    custom_yt_title = format_this_and_that_youtube_title(
                        str(row["statement_a"]), str(row["statement_b"]), lang=norm_lang
                    )
                    if norm_lang == "pt":
                        custom_yt_desc = (
                            f"⚡ ISSO E AQUILO #{chrono_pnum}: {row['statement_a']} & {row['statement_b']}\n\n"
                            f"Consegue citar os jogadores que combinam com OS DOIS? Comente abaixo 👇\n\n"
                            f"🎮 Jogue o desafio diário completo em {yt_tat_url}\n\n"
                            f"#Shorts #futebol #quizdefutebol #triviafutebol #playmaker #issoeaquilo"
                        )
                        custom_yt_tags = [
                            "Shorts",
                            "futebol",
                            "trivia futebol",
                            "quiz de futebol",
                            "isso e aquilo",
                            "playmaker",
                        ]
                        custom_ig_caption = (
                            f"⚡ ISSO E AQUILO #{chrono_pnum}: {row['statement_a']} & {row['statement_b']}\n\n"
                            f"Consegue citar os jogadores que combinam com OS DOIS?\n\n"
                            f"💬 Comente os nomes abaixo!\n\n"
                            f"🎮 Jogue o desafio interativo completo de hoje em {ig_tat_url} (link na bio) ⚽\n\n"
                            f"#futebol #quizdefutebol #triviafutebol #brasileirao #playmaker #premierleague #championsleague"
                        )
                    elif norm_lang == "es":
                        custom_yt_desc = (
                            f"⚡ ESTO Y AQUELLO #{chrono_pnum}: {row['statement_a']} & {row['statement_b']}\n\n"
                            f"¿Puedes nombrar a los jugadores que cumplen AMBOS? Comenta abajo 👇\n\n"
                            f"🎮 Juega el reto diario completo en {yt_tat_url}\n\n"
                            f"#Shorts #futbol #fútbol #quizdefutbol #triviafutbol #playmaker #estoyaqui"
                        )
                        custom_yt_tags = [
                            "Shorts",
                            "futbol",
                            "fútbol",
                            "trivia futbol",
                            "quiz de futbol",
                            "playmaker",
                        ]
                        custom_ig_caption = (
                            f"⚡ ESTO Y AQUELLO #{chrono_pnum}: {row['statement_a']} & {row['statement_b']}\n\n"
                            f"¿Puedes nombrar a los jugadores que cumplen AMBOS?\n\n"
                            f"💬 ¡Comenta los nombres abajo!\n\n"
                            f"🎮 Juega el reto interactivo completo de hoy en {ig_tat_url} (enlace en la bio) ⚽\n\n"
                            f"#futbol #fútbol #quizdefutbol #triviafutbol #playmaker #laliga #championsleague"
                        )
                    else:
                        custom_yt_desc = (
                            f"⚡ THIS & THAT #{chrono_pnum}: {row['statement_a']} & {row['statement_b']}\n\n"
                            f"Can you name the players who match BOTH? Drop your names in the comments 👇\n\n"
                            f"🎮 Play the full daily puzzle at {yt_tat_url}\n\n"
                            f"#Shorts #football #soccer #ballknowledge #trivia #playmaker #thisandthat"
                        )
                        custom_yt_tags = [
                            "Shorts",
                            "football",
                            "soccer",
                            "trivia",
                            "quiz",
                            "ball knowledge",
                            "this and that",
                            "playmaker",
                        ]
                        custom_ig_caption = (
                            f"⚡ THIS & THAT #{chrono_pnum}: {row['statement_a']} & {row['statement_b']}\n\n"
                            f"Can you name the players who match BOTH?\n\n"
                            f"💬 Drop your names in the comments below!\n\n"
                            f"🎮 Play today's full interactive puzzle at {ig_tat_url} (link in bio) ⚽\n\n"
                            f"#football #soccer #footballquiz #trivia #ballknowledge #playmaker #premierleague #championsleague"
                        )
                    audio_track_title = "This & That Audio Beat"

                    from render_this_and_that_final_video import render_video

                    os.makedirs(os.path.join(BASE_DIR, "output_shorts"), exist_ok=True)
                    video_out = os.path.join(
                        BASE_DIR,
                        "output_shorts",
                        f"this_and_that_day_{content_id}_{today_str}{lang_suffix}.mp4",
                    )
                    video_path = await render_video(
                        game_day=content_id, output_mp4=video_out, lang=norm_lang
                    )

                elif game_id == "linem_up":
                    with open(
                        os.path.join(BASE_DIR, "data", "daily_linem_up_games.json"),
                        encoding="utf-8",
                    ) as f:
                        games_list = json.load(f)
                    chrono_pnum, content_id = _resolve_short_game_day(
                        "linem_up", day=day, date_override=date
                    )
                    game_day_cycled = ((content_id - 1) % len(games_list)) + 1
                    match_entry = next(
                        (g for g in games_list if g.get("game_day") == game_day_cycled),
                        games_list[0],
                    )
                    clash_name = match_entry.get("clash_name", "Historic Clash")
                    season = match_entry.get("season", "")
                    round_name = match_entry.get("round", "")
                    target_name = clash_name

                    yt_linemup_url = build_utm_url(
                        source="youtube",
                        medium="organic_video",
                        campaign="linem_up_daily",
                        game_id="linem_up",
                        lang=norm_lang,
                        content=utm_content,
                    )
                    ig_linemup_url = format_platform_cta_url(
                        platform="instagram",
                        medium="organic_video",
                        campaign="linem_up_daily",
                        game_id="linem_up",
                        lang=norm_lang,
                    )
                    if norm_lang == "pt":
                        custom_yt_title = f"{clash_name}: Quem foi MELHOR no auge? ⚔️ #Shorts"
                        custom_yt_desc = (
                            f"⚔️ ESCALAÇÃO #{chrono_pnum}: {clash_name} ({season} {round_name})!\n\n"
                            f"8 duelos titulares no auge! Quem foi melhor no seu melhor momento?\n"
                            f"Discorda de alguma escolha? Comente abaixo! 👇\n\n"
                            f"Consegue acertar os 6 titulares OCULTOS dessa escalação icônica?\n"
                            f"🎮 Jogue o Escalação de hoje grátis (sem app, sem cadastro):\n"
                            f"👉 {yt_linemup_url}\n\n"
                            f"#Shorts #futebol #quizdefutebol #triviafutebol #playmaker #linemup"
                        )
                        custom_yt_tags = [
                            "Shorts",
                            "futebol",
                            "trivia futebol",
                            "quiz de futebol",
                            "escalacao",
                            "linem up",
                            "playmaker",
                        ]
                        custom_ig_caption = (
                            f"⚔️ ESCALAÇÃO #{chrono_pnum}: {clash_name} ({season} {round_name})!\n\n"
                            f"8 duelos titulares no auge!\n"
                            f"💬 SE VOCÊ DISCORDA DE ALGUMA ESCOLHA, COMENTE ABAIXO! 👇\n\n"
                            f"Consegue acertar os 6 titulares OCULTOS dessa escalação icônica?\n"
                            f"🎮 Jogue o desafio interativo de hoje em {ig_linemup_url} (link na bio) ⚽\n\n"
                            f"#reels #futebol #quizdefutebol #triviafutebol #brasileirao #playmaker #linemup #championsleague"
                        )
                    elif norm_lang == "es":
                        custom_yt_title = f"{clash_name}: ¿Quién fue MEJOR en su prime? ⚔️ #Shorts"
                        custom_yt_desc = (
                            f"⚔️ ALINÉALOS #{chrono_pnum}: {clash_name} ({season} {round_name})!\n\n"
                            f"¡8 duelos titulares en su mejor momento! ¿Quién fue mejor en su prime?\n"
                            f"Si no estás de acuerdo con alguna elección, ¡comenta abajo! 👇\n\n"
                            f"¿Puedes nombrar a los 6 titulares OCULTOS de este once icónico?\n"
                            f"🎮 Juega Alinéalos hoy gratis (sin app, sin registro):\n"
                            f"👉 {yt_linemup_url}\n\n"
                            f"#Shorts #futbol #fútbol #quizdefutbol #triviafutbol #playmaker #linemup"
                        )
                        custom_yt_tags = [
                            "Shorts",
                            "futbol",
                            "fútbol",
                            "trivia futbol",
                            "quiz de futbol",
                            "alineacion",
                            "linem up",
                            "playmaker",
                        ]
                        custom_ig_caption = (
                            f"⚔️ ALINÉALOS #{chrono_pnum}: {clash_name} ({season} {round_name})!\n\n"
                            f"¡8 duelos titulares en su mejor momento!\n"
                            f"💬 SI NO ESTÁS DE ACUERDO CON ALGUNA ELECCIÓN, ¡COMENTA ABAJO! 👇\n\n"
                            f"¿Puedes nombrar a los 6 titulares OCULTOS de este once icónico?\n"
                            f"🎮 Juega el reto interactivo de hoy en {ig_linemup_url} (enlace en la bio) ⚽\n\n"
                            f"#reels #futbol #fútbol #quizdefutbol #triviafutbol #playmaker #linemup #championsleague"
                        )
                    else:
                        custom_yt_title = f"{clash_name}: Who was BETTER in their prime? ⚔️ #Shorts"
                        custom_yt_desc = (
                            f"⚔️ LINE'M UP #{chrono_pnum}: {clash_name} ({season} {round_name})!\n\n"
                            f"8 Starter Head-to-Head Battles! Who was better in their absolute prime?\n"
                            f"If you disagree with any pick, drop a comment below! 👇\n\n"
                            f"Can you name all 6 HIDDEN starters from this iconic starting lineup?\n"
                            f"🎮 Play today's Line'm Up free (no app, no signup):\n"
                            f"👉 {yt_linemup_url}\n\n"
                            f"#Shorts #football #soccer #ballknowledge #trivia #playmaker #linemup"
                        )
                        custom_yt_tags = [
                            "Shorts",
                            "football",
                            "soccer",
                            "trivia",
                            "quiz",
                            "ball knowledge",
                            "linem up",
                            "playmaker",
                            "lineup",
                        ]
                        custom_ig_caption = (
                            f"⚔️ LINE'M UP #{chrono_pnum}: {clash_name} ({season} {round_name})!\n\n"
                            f"8 Starter Head-to-Head Battles in their absolute prime!\n"
                            f"💬 IF YOU DISAGREE WITH MARCO'S PICKS, DROP A COMMENT BELOW! 👇\n\n"
                            f"Can you name all 6 HIDDEN starters from this iconic starting lineup?\n"
                            f"🎮 Play today's interactive Line'm Up puzzle at {ig_linemup_url} (link in bio) ⚽\n\n"
                            f"#reels #football #soccer #footballquiz #trivia #ballknowledge #playmaker #linemup #championsleague"
                        )
                    audio_track_title = "Brazilian Phonk Drift"

                    if preview:
                        os.makedirs(os.path.join(BASE_DIR, "output_shorts"), exist_ok=True)
                        preview_path = os.path.join(
                            BASE_DIR,
                            "output_shorts",
                            f"linemup_preview_{today_str}{lang_suffix}.jpg",
                        )
                        anchor = os.path.join(
                            BASE_DIR, "assets", "avatar_clips", "marco_casual_still_anchor.png"
                        )
                        if os.path.exists(anchor):
                            import shutil

                            shutil.copy(anchor, preview_path)
                            video_path = preview_path
                        else:
                            video_path = None
                    else:
                        from scripts.render_linemup_short import (
                            DEFAULT_CI_RENDER_TIMEOUT_SEC,
                            DEFAULT_RENDER_TIMEOUT_SEC,
                            get_default_ci_concurrency,
                            render_linemup_short,
                        )

                        os.makedirs(os.path.join(BASE_DIR, "output_shorts"), exist_ok=True)
                        video_out = os.path.join(
                            BASE_DIR,
                            "output_shorts",
                            f"linemup_day_{content_id}_{today_str}{lang_suffix}.mp4",
                        )
                        is_ci = os.environ.get("CI") == "true"
                        default_timeout = (
                            DEFAULT_CI_RENDER_TIMEOUT_SEC if is_ci else DEFAULT_RENDER_TIMEOUT_SEC
                        )
                        try:
                            linemup_timeout = int(
                                os.environ.get("LINEMUP_RENDER_TIMEOUT", str(default_timeout))
                            )
                        except ValueError:
                            linemup_timeout = default_timeout
                        env_concurrency = os.environ.get("REMOTION_CONCURRENCY", "").strip()
                        try:
                            linemup_concurrency = (
                                int(env_concurrency)
                                if env_concurrency
                                else (get_default_ci_concurrency() if is_ci else None)
                            )
                        except ValueError:
                            linemup_concurrency = get_default_ci_concurrency() if is_ci else None
                        linemup_gl = os.environ.get("REMOTION_GL", "").strip() or None
                        linemup_diagnostics = {}
                        rc = render_linemup_short(
                            day=game_day_cycled,
                            output=video_out,
                            hardware_accel=True,
                            overwrite=True,
                            lang=norm_lang,
                            timeout=linemup_timeout,
                            gl=linemup_gl,
                            concurrency=linemup_concurrency,
                            diagnostics=linemup_diagnostics,
                        )
                        if rc == 0 and os.path.exists(video_out):
                            video_path = video_out
                        else:
                            video_path = None
                            if linemup_diagnostics.get("status") == "timeout":
                                render_failure_status = "Render Timeout"
                            render_failure_detail = linemup_diagnostics.get("failure_reason") or (
                                f"render_linemup_short exited with code {rc}"
                            )

                elif game_id in ("player_chain", "passport_fc"):
                    ugc_data = extract_ugc_data(game_id, day=day, target_date=op_date)
                    target_name = f"{ugc_data['entity_1']} & {ugc_data['entity_2']}"

                    broll_clip = select_broll_clip(
                        exclude_paths=session_used_broll,
                        game_id=game_id,
                        record_usage=not dry_run,
                    )
                    if broll_clip:
                        session_used_broll.append(broll_clip)

                    os.makedirs(os.path.join(BASE_DIR, "output_shorts"), exist_ok=True)
                    video_path = os.path.join(
                        BASE_DIR,
                        "output_shorts",
                        f"ugc_rarity_{game_id}_{today_str}{lang_suffix}.mp4",
                    )
                    render_res = render_ugc_video(
                        ugc_data, video_path, bg_video_path=broll_clip, lang=norm_lang
                    )
                    if isinstance(render_res, tuple):
                        video_path, audio_clip = render_res
                        audio_track_title = get_track_display_name(audio_clip)
                    else:
                        video_path = render_res
                        audio_track_title = "Trending Football Beat"
                    custom_ig_caption = generate_ugc_caption(ugc_data, lang=norm_lang)

                    from scripts.video_copy_i18n import format_ugc_youtube_title

                    is_nat = ugc_data["mode"] == "passport_fc" or bool(ugc_data.get("is_country"))
                    custom_yt_title = format_ugc_youtube_title(
                        ugc_data["entity_1"],
                        ugc_data["entity_2"],
                        is_nationality=is_nat,
                        lang=norm_lang,
                    )
                else:
                    render_res = await record_short_video(
                        game_id=game_id,
                        day_offset=0,
                        fast_mode=fast_mode,
                        port=port,
                        force=force,
                        lang=norm_lang,
                        target_date=op_date,
                        day=day,
                    )
                    if isinstance(render_res, tuple):
                        video_path, target_name = render_res
                    else:
                        video_path, target_name = render_res, ""
            except Exception as e:
                import traceback

                print(f"❌ Video rendering exception for {game_name}: {e}")
                traceback.print_exc()
                render_failure_detail = f"{type(e).__name__}: {e}"
                video_path, target_name = None, ""

            if not video_path or not os.path.exists(video_path):
                detail_suffix = (
                    f" ({render_failure_detail})"
                    if render_failure_detail and render_failure_detail != "—"
                    else ""
                )
                print(f"❌ Failed to render video for {game_name}{detail_suffix}. Skipping...")
                results.append(
                    {
                        "game": game_name,
                        "yt_status": render_failure_status,
                        "yt_url": render_failure_detail,
                        "ig_status": render_failure_status,
                        "ig_url": render_failure_detail,
                        "tt_status": render_failure_status,
                        "tt_url": render_failure_detail,
                    }
                )
                continue

            if dry_run or preview:
                status_label = "Preview Generated" if preview else "Rendered (Dry Run)"
                print(f"🔎 {status_label}: Media created at {video_path}, skipping actual uploads.")
                if custom_yt_title:
                    print(f"   📺 YouTube Title ({norm_lang}): {custom_yt_title}")
                if custom_ig_caption:
                    first_line = custom_ig_caption.splitlines()[0]
                    print(f"   📸 Instagram Caption ({norm_lang}): {first_line}")
                results.append(
                    {
                        "game": game_name,
                        "lang": norm_lang,
                        "yt_status": status_label,
                        "yt_url": video_path,
                        "ig_status": status_label,
                        "ig_url": video_path,
                        "tt_status": status_label,
                        "tt_url": video_path,
                    }
                )
                continue

            # Resolve per-game effective puzzle date (N-2 for delayed modes, op_date for same-day modes)
            effective_puzzle_date = resolve_effective_puzzle_date(game_id, op_date)
            puzzle_date_str = effective_puzzle_date.strftime("%Y-%m-%d")

            # Log metadata relevance status
            matched = is_puzzle_context_matched(
                game_id,
                target_name,
                matchday_context,
                puzzle_date=puzzle_date_str,
                context_date=today_str,
                explicit_day=day,
            )
            if matchday_context:
                if matched:
                    clash = matchday_context.get("clash_name", "Matchday Special")
                    print(
                        f"🎯 [Metadata] Context Matched: Applying '⚔️ {clash} SPECIAL!' for {game_name} ({target_name})"
                    )
                else:
                    print(
                        f"ℹ️ [Metadata] Context Unmatched: Target '{target_name}' (puzzle date {puzzle_date_str}) not matched to {today_str} matchday clash. Using standard evergreen caption."
                    )

            # ── A. Upload to YouTube Shorts ───────────────────────────────────
            yt_status, yt_url = "Skipped", "—"
            if yt_already_done:
                yt_status = "Already Uploaded"
                yt_url = yt_existing_url
            elif not no_youtube:
                if custom_yt_title:
                    title = custom_yt_title
                    fallback_yt_url = build_utm_url(
                        source="youtube",
                        medium="organic_video",
                        campaign=f"{game_id}_daily",
                        game_id=game_id,
                        lang=norm_lang,
                        content=utm_content,
                    )
                    if custom_yt_desc:
                        desc = custom_yt_desc
                    else:
                        desc = (
                            f"{title}\n\n"
                            f"🎮 Play today's free daily puzzle (no download, no sign up):\n"
                            f"👉 {fallback_yt_url}\n\n"
                            f"#Shorts #football #soccer #ballknowledge #trivia #playmaker"
                        )
                    tags = (
                        custom_yt_tags
                        if custom_yt_tags
                        else [
                            "Shorts",
                            "football",
                            "soccer",
                            "trivia",
                            "quiz",
                            "ball knowledge",
                            "reels",
                        ]
                    )
                    decorated_yt = decorate_matchday_metadata(
                        game_id=game_id,
                        target_name=target_name,
                        matchday_context=matchday_context,
                        yt_title=title,
                        yt_desc=desc,
                        yt_tags=tags,
                        lang=norm_lang,
                        puzzle_date=puzzle_date_str,
                        context_date=today_str,
                        explicit_day=day,
                    )
                    title = decorated_yt["yt_title"]
                    desc = decorated_yt["yt_desc"]
                    tags = decorated_yt["yt_tags"]
                else:
                    title, desc, tags = build_default_metadata(
                        game_id=game_id,
                        target_name=target_name,
                        matchday_context=matchday_context,
                        date_str=today_str,
                        lang=norm_lang,
                        puzzle_date=puzzle_date_str,
                        context_date=today_str,
                        explicit_day=day,
                    )

                try:
                    # Preserve audio on YouTube Shorts for all modes by default; strip only when explicitly disabled
                    strip_audio = not youtube_audio
                    yt_video_path = prepare_youtube_video(video_path, strip_audio=strip_audio)
                    if yt_video_path != video_path:
                        print(
                            f"🔇 [YouTube Shorts] Preparing audio-free video for upload: {os.path.basename(yt_video_path)}"
                        )
                    vid, shorts_url = upload_short(
                        video_path=yt_video_path,
                        title=title,
                        description=desc,
                        tags=tags,
                        privacy_status="public",
                        publish_at=publish_at,
                        lang=norm_lang,
                    )
                    yt_status = "Live Now" if not publish_at else "Scheduled"
                    yt_url = shorts_url
                except Exception as e:
                    print(f"❌ YouTube upload error for {game_name}: {e}")
                    yt_status = "Upload Error"
                    yt_url = str(e)

            # ── B. Upload to Instagram Reels ──────────────────────────────────
            ig_status, ig_url = "Skipped", "—"
            if ig_already_done:
                ig_status = "Already Uploaded"
                ig_url = ig_existing_url
            elif not no_instagram and ig_auth_error:
                ig_status = "Auth Error"
                ig_url = ig_auth_error
            elif not no_instagram and ig_id:
                if custom_ig_caption:
                    ig_caption = decorate_matchday_metadata(
                        game_id=game_id,
                        target_name=target_name,
                        matchday_context=matchday_context,
                        ig_caption=custom_ig_caption,
                        lang=norm_lang,
                        puzzle_date=puzzle_date_str,
                        context_date=today_str,
                        explicit_day=day,
                    )["ig_caption"]
                else:
                    ig_caption = build_instagram_caption(
                        game_id=game_id,
                        target_name=target_name,
                        matchday_context=matchday_context,
                        date_str=today_str,
                        lang=norm_lang,
                        puzzle_date=puzzle_date_str,
                        context_date=today_str,
                        explicit_day=day,
                    )

                if publish_at is None or instant_reels:
                    # Upload immediately
                    try:
                        print(
                            f"🚀 Uploading Reel immediately to Instagram (Audio: '{audio_track_title}')..."
                        )
                        ig_media_id, permalink = upload_reel_now(
                            video_path,
                            ig_caption,
                            audio_name=audio_track_title,
                            use_trending_audio=False,
                        )
                        mark_ig_as_posted(
                            game_id,
                            today_str,
                            permalink,
                            ig_media_id,
                            lang=norm_lang,
                            account_handle=ig_username,
                            account_id=ig_id,
                        )
                        ig_status = "Live Now"
                        ig_url = permalink
                    except Exception as e:
                        print(f"❌ Instagram upload error for {game_name}: {e}")
                        ig_status = "Upload Error"
                        ig_url = str(e)
                else:
                    # Queue for delayed publishing
                    try:
                        queue_reel(
                            video_path=video_path,
                            caption=ig_caption,
                            scheduled_utc_iso=publish_at,
                            game_id=game_id,
                            date_str=today_str,
                            target_name=target_name,
                            lang=norm_lang,
                        )
                        ig_status = f"Queued ({timing_label})"
                        ig_url = "Pending Schedule"
                        has_queued_reels = True
                    except Exception as e:
                        print(f"❌ Instagram queue error for {game_name}: {e}")
                        ig_status = "Queue Error"
                        ig_url = str(e)

            # ── C. Upload to TikTok ───────────────────────────────────────────
            tt_status, tt_url = "Skipped", "—"
            if tt_already_done:
                tt_status = "Already Uploaded"
                tt_url = tt_existing_url
            elif not no_tiktok and tt_auth_error:
                tt_status = "Auth Error"
                tt_url = tt_auth_error
            elif not no_tiktok and upload_tiktok_now:
                if custom_ig_caption and clean_tiktok_caption:
                    tt_caption = decorate_matchday_metadata(
                        game_id=game_id,
                        target_name=target_name,
                        matchday_context=matchday_context,
                        tt_caption=clean_tiktok_caption(custom_ig_caption, lang=norm_lang),
                        lang=norm_lang,
                        puzzle_date=puzzle_date_str,
                        context_date=today_str,
                        explicit_day=day,
                    )["tt_caption"]
                elif build_tiktok_caption:
                    tt_caption = build_tiktok_caption(
                        game_id=game_id,
                        target_name=target_name,
                        matchday_context=matchday_context,
                        date_str=today_str,
                        lang=norm_lang,
                        puzzle_date=puzzle_date_str,
                        context_date=today_str,
                        explicit_day=day,
                    )
                else:
                    fallback_tt_url = format_platform_cta_url(
                        platform="tiktok",
                        medium="video",
                        campaign=f"{game_id}_daily",
                        game_id=game_id,
                        lang=norm_lang,
                    )
                    tt_caption = (
                        f"Play today's {game_name} at {fallback_tt_url} ⚽ #fyp #football #soccer"
                    )
                    tt_caption = decorate_matchday_metadata(
                        game_id=game_id,
                        target_name=target_name,
                        matchday_context=matchday_context,
                        tt_caption=tt_caption,
                        lang=norm_lang,
                        puzzle_date=puzzle_date_str,
                        context_date=today_str,
                        explicit_day=day,
                    )["tt_caption"]
                try:
                    allow_inbox_draft = not tt_direct_post_available
                    if tt_direct_post_available:
                        print(
                            "🎵 Uploading video to TikTok Direct Post "
                            "(PUBLIC_TO_EVERYONE verified; Creator Inbox fallback disabled)..."
                        )
                    else:
                        print(
                            "🎵 Uploading video to TikTok (Direct Post unaudited; "
                            "Creator Inbox fallback enabled within 24h draft cap)..."
                        )
                    publish_id, tt_res = upload_tiktok_now(
                        video_path=video_path,
                        caption=tt_caption,
                        privacy_level="PUBLIC_TO_EVERYONE",
                        poll_status=True,
                        lang=norm_lang,
                        allow_inbox_draft=allow_inbox_draft,
                    )
                    if mark_tt_as_posted:
                        mark_tt_as_posted(
                            game_id,
                            today_str,
                            publish_id,
                            target_name=target_name,
                            post_data=tt_res,
                            lang=norm_lang,
                            account_handle=tt_username,
                            account_id=tt_open_id,
                        )
                    raw_tt_status = tt_res.get("status", "") if isinstance(tt_res, dict) else ""
                    is_inbox_draft = raw_tt_status == "SEND_TO_USER_INBOX" or (
                        isinstance(tt_res, dict)
                        and (tt_res.get("is_draft") is True or tt_res.get("is_public") is False)
                    )
                    if is_inbox_draft:
                        tt_status = TIKTOK_INBOX_DRAFT_STATUS
                        print(
                            f"⚠️ TikTok upload for {game_name} landed as a non-public Creator Inbox draft "
                            f"(PublishID: {publish_id})."
                        )
                        if (
                            os.environ.get("GITHUB_ACTIONS") == "true"
                            or os.environ.get("CI") == "true"
                        ):
                            print(
                                "::warning title=TikTok Creator Inbox Draft (Non-Public)::"
                                f"{game_name} uploaded to Creator Inbox (SEND_TO_USER_INBOX), "
                                "not published publicly."
                            )
                    elif raw_tt_status in ("PUBLISH_COMPLETE", "SUCCESS"):
                        tt_status = "Live Now"
                    else:
                        tt_status = "Processing"
                    tt_url = f"PublishID: {publish_id}"
                except TikTokAuditRequiredError as e:
                    safe_msg = _sanitize_diagnostic_text(e, max_len=400)
                    print(f"❌ TikTok Direct Post audit required for {game_name}: {safe_msg}")
                    if os.environ.get("GITHUB_ACTIONS") == "true" or os.environ.get("CI") == "true":
                        print(f"::error title=TikTok Direct Post Audit Required::{safe_msg}")
                    tt_status = TIKTOK_AUDIT_REQUIRED_STATUS
                    tt_url = safe_msg
                except TikTokDraftCapExceededError as e:
                    safe_msg = _sanitize_diagnostic_text(e, max_len=400)
                    print(f"⚠️ TikTok 24h draft cap reached for {game_name}: {safe_msg}")
                    if os.environ.get("GITHUB_ACTIONS") == "true" or os.environ.get("CI") == "true":
                        print(f"::warning title=TikTok 24h Draft Cap Reached::{safe_msg}")
                    tt_status = TIKTOK_DRAFT_CAP_STATUS
                    tt_url = safe_msg
                except TikTokInboxFullError as e:
                    safe_msg = _sanitize_diagnostic_text(e, max_len=400)
                    print(f"⚠️ TikTok Creator Inbox full for {game_name}: {safe_msg}")
                    if os.environ.get("GITHUB_ACTIONS") == "true" or os.environ.get("CI") == "true":
                        print(f"::warning title=TikTok Creator Inbox Full::{safe_msg}")
                    tt_status = TIKTOK_INBOX_FULL_STATUS
                    tt_url = safe_msg
                except Exception as e:
                    safe_msg = _sanitize_diagnostic_text(e, max_len=400)
                    print(f"❌ TikTok upload error for {game_name}: {safe_msg}")
                    tt_status = "Upload Error"
                    tt_url = safe_msg

            results.append(
                {
                    "game": game_name,
                    "yt_status": yt_status,
                    "yt_url": yt_url,
                    "ig_status": ig_status,
                    "ig_url": ig_url,
                    "tt_status": tt_status,
                    "tt_url": tt_url,
                }
            )

    finally:
        if server_proc:
            server_proc.terminate()
            print("\n📡 Background HTTP server stopped.")

    # 4. Spawn or run background scheduler if any reels are queued
    if has_queued_reels:
        if wait_queue or os.environ.get("CI") == "true":
            print("\n⏳ [Cloud/CI Mode] Flushing queued reels...")
            run_ig_daemon()
        else:
            start_background_daemon()
            print("\n🤖 Detached background Instagram daemon started.")
            print("   Queued reels will publish automatically at their scheduled hours.")

    # 5. Print Consolidated Multi-Platform Summary Table
    print("\n" + "=" * 105)
    print("                              🎉 BATCH SUMMARY REPORT")
    print("=" * 105)
    print(f"{'Game':<22} | {'YouTube Shorts':<25} | {'Instagram':<25} | {'TikTok':<25}")
    print("-" * 105)
    for r in results:
        yt_disp = (
            f"{r['yt_status']}: {r['yt_url']}"
            if r.get("yt_url") and r["yt_url"] != "—"
            else r.get("yt_status", "—")
        )
        ig_disp = (
            f"{r['ig_status']}: {r['ig_url']}"
            if r.get("ig_url") and r["ig_url"] != "—"
            else r.get("ig_status", "—")
        )
        tt_disp = (
            f"{r.get('tt_status', '—')}: {r.get('tt_url', '—')}"
            if r.get("tt_url") and r.get("tt_url") != "—"
            else r.get("tt_status", "—")
        )
        print(f"{r['game']:<22} | {yt_disp[:25]:<25} | {ig_disp[:25]:<25} | {tt_disp[:25]:<25}")
    print("=" * 105 + "\n")
    return results


def main():
    parser = argparse.ArgumentParser(
        description="Render and upload daily Playmaker games to YouTube Shorts, Instagram Reels & TikTok."
    )
    parser.add_argument(
        "--mode",
        type=str,
        default="auto",
        choices=[
            "auto",
            "career",
            "career_flight",
            "carousel",
            "short",
            "video",
            "daily",
            "midday",
            "morning",
            "evening",
            "night",
            "both",
            "all",
            "h2h",
            "played_with",
            "this_and_that",
            "linem_up",
        ],
        help="Publishing mode: auto (time-based), career_flight (10:00 AM local), carousel (H2H 10:30 UTC), short (Video 17:00 UTC), played_with, this_and_that, linem_up, or all",
    )
    parser.add_argument(
        "--this-and-that",
        dest="this_and_that_flag",
        action="store_true",
        help="Shortcut for --mode this_and_that (This & That 3D stadium riddle short)",
    )
    parser.add_argument(
        "--linem-up",
        dest="linem_up_flag",
        action="store_true",
        help="Shortcut for --mode linem_up (Lin'em Up avatar comparison short)",
    )
    parser.add_argument(
        "--career-flight",
        "--career",
        dest="career_flag",
        action="store_true",
        help="Shortcut for --mode career_flight (10:00 AM local / 07:00 UTC Career Flight Short)",
    )
    parser.add_argument(
        "--played-with",
        dest="played_with_flag",
        action="store_true",
        help="Shortcut for --game played_with (Played With 5-tier teammate clue short)",
    )
    parser.add_argument(
        "--morning",
        dest="morning_flag",
        action="store_true",
        help="Shortcut for --mode morning (10:00 AM local Career Flight)",
    )
    parser.add_argument(
        "--midday", dest="midday_flag", action="store_true", help="Shortcut for --mode midday"
    )
    parser.add_argument(
        "--evening",
        "--night",
        dest="evening_flag",
        action="store_true",
        help="Shortcut for --mode evening",
    )
    parser.add_argument("--both", action="store_true", help="Shortcut for --mode both")
    parser.add_argument(
        "--all-games", action="store_true", help="Render all 7 games instead of default"
    )
    parser.add_argument(
        "--game",
        type=str,
        default="",
        help="Run a specific game ID only (e.g. played_with, career_flight, top_transfers, transfer_destination)",
    )
    parser.add_argument(
        "--day",
        type=int,
        default=None,
        help="Puzzle day number (1-365) for games supporting it (e.g. played_with)",
    )
    parser.add_argument(
        "--date", type=str, default=None, help="Target date YYYY-MM-DD for puzzle selection"
    )
    parser.add_argument(
        "--preview",
        action="store_true",
        help="Generate single preview frame image only without rendering full video or uploading",
    )
    parser.add_argument(
        "--slots",
        type=str,
        default="7,10.5,17",
        help="Comma-separated UTC peak hours (default: '7,10.5,17')",
    )
    parser.add_argument(
        "--schedule-future",
        action="store_true",
        help="Schedule uploads for future peak hours instead of uploading live immediately",
    )
    parser.add_argument("--port", type=int, default=8080, help="Local server port (default: 8080)")
    parser.add_argument("--fast", action="store_true", help="Fast mode for testing")
    parser.add_argument(
        "--dry-run", action="store_true", help="Render media only without uploading"
    )
    parser.add_argument("--no-youtube", action="store_true", help="Skip YouTube upload")
    parser.add_argument(
        "--youtube-with-audio",
        action="store_true",
        help="Keep audio when uploading to YouTube Shorts (default behavior; kept for backwards compatibility)",
    )
    parser.add_argument(
        "--youtube-strip-audio",
        action="store_true",
        help="Strip audio when uploading to YouTube Shorts (opt-out of default audio preservation)",
    )
    parser.add_argument("--no-instagram", action="store_true", help="Skip Instagram upload")
    parser.add_argument("--no-tiktok", action="store_true", help="Skip TikTok upload")
    parser.add_argument(
        "--no-trending-audio",
        action="store_true",
        help="Disable automatic Instagram trending audio attachment",
    )
    parser.add_argument(
        "--wait-queue",
        action="store_true",
        help="Wait in foreground for all queued reels to finish (ideal for GitHub Actions)",
    )
    parser.add_argument(
        "--force", action="store_true", help="Bypass deduplication checks and re-render/re-upload"
    )
    parser.add_argument(
        "--h2h-carousel",
        action="store_true",
        help="Generate and publish today's Head-to-Head Instagram Carousel alongside shorts",
    )
    parser.add_argument(
        "--daily-all",
        action="store_true",
        help="Publish complete daily package: alternating video short + H2H Instagram Carousel",
    )
    parser.add_argument(
        "--carousel-only",
        action="store_true",
        help="Generate and publish H2H Carousel only (skips video shorts)",
    )
    parser.add_argument(
        "--lang",
        type=str,
        default="en",
        choices=["en", "es", "pt"],
        help="Publishing language for rendering, captions, and deduplication (en, es, or pt)",
    )
    parser.add_argument(
        "--outcome-json",
        type=str,
        default="",
        help="Optional path to write a sanitized JSON summary of per-platform outcomes",
    )

    args = parser.parse_args()

    mode = args.mode
    selected_game = args.game
    if args.played_with_flag:
        selected_game = "played_with"
    if args.this_and_that_flag:
        mode = "this_and_that"
        selected_game = "this_and_that"
    if args.linem_up_flag:
        mode = "linem_up"
        selected_game = "linem_up"
    if args.carousel_only or args.h2h_carousel:
        mode = "carousel"
    elif args.career_flag:
        mode = "career_flight"
    elif args.morning_flag:
        mode = "morning"
    elif args.midday_flag:
        mode = "midday"
    elif args.evening_flag:
        mode = "evening"
    elif args.both:
        mode = "both"
    elif args.all_games or args.daily_all:
        mode = "all"

    try:
        slot_hours = [float(h.strip()) for h in args.slots.split(",") if h.strip()]
    except Exception:
        slot_hours = DEFAULT_PEAK_SLOTS

    # By default, upload live immediately (immediate_first=True unless --schedule-future is passed)
    immediate_first = not args.schedule_future

    try:
        results = asyncio.run(
            process_all_games(
                mode=mode,
                slot_hours=slot_hours,
                fast_mode=args.fast,
                port=args.port,
                dry_run=args.dry_run,
                selected_game=selected_game,
                all_games=args.all_games or (mode == "all"),
                no_youtube=args.no_youtube,
                no_instagram=args.no_instagram,
                no_tiktok=args.no_tiktok,
                instant_reels=True,
                immediate_first=immediate_first,
                wait_queue=args.wait_queue,
                force=args.force,
                trending_audio=not args.no_trending_audio,
                youtube_audio=not args.youtube_strip_audio,
                day=args.day,
                date=args.date,
                preview=args.preview,
                lang=args.lang,
            )
        )
    except Exception as exc:
        write_platform_outcome_json(
            args.outcome_json,
            results=[],
            mode=mode,
            selected_game=selected_game,
            lang=args.lang,
            dry_run=args.dry_run,
            unexpected_error=exc,
        )
        write_step_summary(
            results=[],
            mode=mode,
            selected_game=selected_game,
            lang=args.lang,
            unexpected_error=exc,
        )
        raise

    write_platform_outcome_json(
        args.outcome_json,
        results=results,
        mode=mode,
        selected_game=selected_game,
        lang=args.lang,
        dry_run=args.dry_run,
    )

    if has_pipeline_failures(results):
        write_step_summary(
            results=results,
            mode=mode,
            selected_game=selected_game,
            lang=args.lang,
        )
        sys.exit(1)
    if has_pipeline_warnings(results):
        write_step_summary(
            results=results,
            mode=mode,
            selected_game=selected_game,
            lang=args.lang,
        )
    return results


if __name__ == "__main__":
    main()

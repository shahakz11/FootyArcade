#!/usr/bin/env python3
"""
scripts/setup_cronjob_org.py

Automated configuration tool for cron-job.org.
Sets up all Playmaker daily automated cloud cron jobs:
1. 10:00 AM Local (07:00 UTC): Career Flight Map Short & Reel
2. 12:00 PM Local (09:00 UTC): Morning This & That Short & Reel
3. 02:00 PM Local (11:00 UTC): Midday Lin'em Up Head-to-Head Short & Reel
4. 05:00 PM Local (14:00 UTC): Afternoon Played With Short & Reel
5. 08:00 PM Local (17:00 UTC): Evening UGC Short / Reel
6. 03:00 AM Local (00:00 UTC): Daily Firebase Deployment
7. Every 2 hours at :30: Social Media Auto-Reply Bot
"""

import argparse
import datetime
import getpass
import hmac
import json
import os
import sys
import urllib.error
import urllib.request

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

GITHUB_OWNER = "shahakz11"
GITHUB_REPO = "FootyArcade"

JOB_SPECS = [
    {
        "title": "⚽ Playmaker 1: Morning Career Flight Short & Reel",
        "description": "Publishes 3D Career Flight Short (n-2 transfer destination) to YouTube Shorts & Instagram Reels",
        "workflow": "daily_shorts_reels.yml",
        "body": {
            "ref": "main",
            "inputs": {"mode": "career_flight", "trigger_source": "cronjob_org"},
        },
        "cron_display": "Every day at 10:00 AM Local (07:00 UTC)",
        "utc_hour": 7,
        "utc_minute": 0,
        "schedule": {
            "timezone": "UTC",
            "hours": [7],
            "minutes": [0],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 2: Evening UGC Short & Reel",
        "description": "Publishes daily Player Chain / Passport FC video short to YouTube & Instagram",
        "workflow": "daily_shorts_reels.yml",
        "body": {"ref": "main", "inputs": {"mode": "short", "trigger_source": "cronjob_org"}},
        "cron_display": "Every day at 8:00 PM Local (17:00 UTC)",
        "utc_hour": 17,
        "utc_minute": 0,
        "schedule": {
            "timezone": "UTC",
            "hours": [17],
            "minutes": [0],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 5: Afternoon Played With Short & Reel",
        "description": "Publishes daily Played With 5-tier teammate riddle short (n-2) to YouTube Shorts & Instagram Reels",
        "workflow": "daily_shorts_reels.yml",
        "body": {"ref": "main", "inputs": {"mode": "played_with", "trigger_source": "cronjob_org"}},
        "cron_display": "Every day at 5:00 PM Local (14:00 UTC)",
        "utc_hour": 14,
        "utc_minute": 0,
        "schedule": {
            "timezone": "UTC",
            "hours": [14],
            "minutes": [0],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 6: Morning This & That Short & Reel",
        "description": "Publishes daily This & That 3D stadium lineup short to YouTube Shorts, Instagram Reels & TikTok",
        "workflow": "daily_shorts_reels.yml",
        "body": {
            "ref": "main",
            "inputs": {"mode": "this_and_that", "trigger_source": "cronjob_org"},
        },
        "cron_display": "Every day at 12:00 PM Local (09:00 UTC)",
        "utc_hour": 9,
        "utc_minute": 0,
        "schedule": {
            "timezone": "UTC",
            "hours": [9],
            "minutes": [0],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 7: Midday Lin'em Up Head-to-Head Short & Reel",
        "description": "Publishes daily Lin'em Up 8-round avatar comparison short to YouTube Shorts, Instagram Reels & TikTok",
        "workflow": "daily_shorts_reels.yml",
        "body": {"ref": "main", "inputs": {"mode": "linem_up", "trigger_source": "cronjob_org"}},
        "cron_display": "Every day at 2:00 PM Local (11:00 UTC)",
        "utc_hour": 11,
        "utc_minute": 0,
        "schedule": {
            "timezone": "UTC",
            "hours": [11],
            "minutes": [0],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 3: Midnight Firebase Deploy",
        "description": "Compiles daily puzzles and deploys Playmaker web app to Firebase Hosting",
        "workflow": "deploy.yml",
        "body": {"ref": "main", "inputs": {"auto_detect_gas": "true"}},
        "cron_display": "Every day at 3:00 AM Local (00:00 UTC)",
        "utc_hour": 0,
        "utc_minute": 0,
        "schedule": {
            "timezone": "UTC",
            "hours": [0],
            "minutes": [0],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 4: Social Media Auto-Reply Bot",
        "description": "Replies to comments and trivia guesses across YouTube and Instagram",
        "workflow": "auto_reply_comments.yml",
        "body": {"ref": "main"},
        "cron_display": "Every 2 hours at minute :30",
        "utc_hour": -1,
        "utc_minute": 30,
        "schedule": {
            "timezone": "UTC",
            "hours": [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23],
            "minutes": [30],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
]


def get_daily_shorts_schedule_map() -> dict[str, tuple[str, str]]:
    """Return {cron_expr: (mode, lang)} for every daily_shorts_reels.yml slot in JOB_SPECS."""
    schedule_map: dict[str, tuple[str, str]] = {}
    for spec in JOB_SPECS:
        if spec.get("workflow") != "daily_shorts_reels.yml":
            continue
        schedule = spec.get("schedule") or {}
        hours = schedule.get("hours") or []
        minutes = schedule.get("minutes") or []
        if len(hours) != 1 or len(minutes) != 1:
            raise ValueError(
                f"Expected single UTC hour/minute for daily_shorts_reels.yml spec {spec.get('title')!r}"
            )
        cron_expr = f"{int(minutes[0])} {int(hours[0])} * * *"
        inputs = (spec.get("body") or {}).get("inputs") or {}
        mode = str(inputs.get("mode") or "auto").strip().lower()
        lang = str(inputs.get("lang") or "en").strip().lower()
        if cron_expr in schedule_map:
            raise ValueError(f"Duplicate daily_shorts_reels.yml schedule slot: {cron_expr!r}")
        schedule_map[cron_expr] = (mode, lang)
    return schedule_map


DEFAULT_PUBLISH_WINDOW_BEFORE_MINUTES = 15
DEFAULT_PUBLISH_WINDOW_AFTER_MINUTES = 90


def _parse_bool_flag(value: str | bool | None) -> bool:
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}


def _parse_utc_timestamp(value: str | datetime.datetime | None) -> datetime.datetime:
    if value is None:
        return datetime.datetime.now(datetime.UTC)
    if isinstance(value, datetime.datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=datetime.UTC)
        return value.astimezone(datetime.UTC)
    raw = str(value).strip()
    if not raw:
        return datetime.datetime.now(datetime.UTC)
    if raw.endswith(("Z", "z")):
        raw = raw[:-1] + "+00:00"
    parsed = datetime.datetime.fromisoformat(raw)
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=datetime.UTC)
    return parsed.astimezone(datetime.UTC)


def get_daily_shorts_mode_schedule_map() -> dict[str, tuple[int, int]]:
    """Return {mode: (utc_hour, utc_minute)} for every daily_shorts_reels.yml slot in JOB_SPECS."""
    mode_map: dict[str, tuple[int, int]] = {}
    for spec in JOB_SPECS:
        if spec.get("workflow") != "daily_shorts_reels.yml":
            continue
        schedule = spec.get("schedule") or {}
        hours = schedule.get("hours") or []
        minutes = schedule.get("minutes") or []
        if len(hours) != 1 or len(minutes) != 1:
            raise ValueError(
                f"Expected single UTC hour/minute for daily_shorts_reels.yml spec {spec.get('title')!r}"
            )
        inputs = (spec.get("body") or {}).get("inputs") or {}
        mode = str(inputs.get("mode") or "auto").strip().lower()
        if mode in mode_map:
            raise ValueError(f"Duplicate daily_shorts_reels.yml mode in JOB_SPECS: {mode!r}")
        mode_map[mode] = (int(hours[0]), int(minutes[0]))
    return mode_map


def check_publish_window(
    mode: str,
    *,
    now_utc: str | datetime.datetime | None = None,
    before_minutes: int = DEFAULT_PUBLISH_WINDOW_BEFORE_MINUTES,
    after_minutes: int = DEFAULT_PUBLISH_WINDOW_AFTER_MINUTES,
    event_name: str = "workflow_dispatch",
    trigger_source: str = "manual",
    force: bool | str = False,
    dry_run: bool | str = False,
    github_output: str | None = None,
    step_summary: str | None = None,
) -> dict[str, object]:
    """
    Validate whether a daily_shorts_reels.yml run falls within its configured peak UTC window.
    Native `schedule` runs, `force=true`, `dry_run=true`, and unscheduled modes (`auto`, `carousel`,
    `all`) are exempt. Out-of-window `workflow_dispatch` runs return `skip=True` and optionally
    write GitHub Actions step outputs and a summary explaining how to override with `force=true`.
    """
    if before_minutes < 0 or after_minutes < 0:
        raise ValueError("before_minutes and after_minutes must be non-negative integers")

    norm_mode = str(mode or "auto").strip().lower() or "auto"
    norm_event = str(event_name or "workflow_dispatch").strip().lower() or "workflow_dispatch"
    norm_source = str(trigger_source or "manual").strip().lower() or "manual"
    force_flag = _parse_bool_flag(force)
    dry_run_flag = _parse_bool_flag(dry_run)
    now_dt = _parse_utc_timestamp(now_utc)
    current_utc = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    current_hm = now_dt.strftime("%H:%M UTC")

    mode_schedule = get_daily_shorts_mode_schedule_map()
    scheduled_hm = ""
    window_label = ""
    in_window = True

    if norm_mode in mode_schedule:
        target_hour, target_minute = mode_schedule[norm_mode]
        scheduled_hm = f"{target_hour:02d}:{target_minute:02d} UTC"
        scheduled_min = target_hour * 60 + target_minute
        window_start_min = (scheduled_min - before_minutes) % 1440
        window_end_min = (scheduled_min + after_minutes) % 1440
        window_label = (
            f"{window_start_min // 60:02d}:{window_start_min % 60:02d}-"
            f"{window_end_min // 60:02d}:{window_end_min % 60:02d} UTC"
        )
        current_sec = now_dt.hour * 3600 + now_dt.minute * 60 + now_dt.second
        scheduled_sec = scheduled_min * 60
        delta_sec = ((current_sec - scheduled_sec + 43200) % 86400) - 43200
        in_window = (-before_minutes * 60) <= delta_sec <= (after_minutes * 60)

    if norm_event == "schedule":
        skip = False
        reason = "native_schedule"
        print(f"🕒 Native schedule run for mode='{norm_mode}' is exempt from publish-window guard.")
    elif force_flag:
        skip = False
        reason = "force"
        print(f"⚡ Publish-window guard bypassed for mode='{norm_mode}' because force=true.")
    elif dry_run_flag:
        skip = False
        reason = "dry_run"
        print(f"🧪 Publish-window guard bypassed for mode='{norm_mode}' because dry_run=true.")
    elif norm_mode not in mode_schedule:
        skip = False
        reason = "unscheduled_mode"
        print(
            f"ℹ️ Mode '{norm_mode}' has no fixed peak slot in JOB_SPECS; "
            "publish-window guard not applied."
        )
    elif in_window:
        skip = False
        reason = "in_window"
        print(
            f"✅ Publish-window check passed for mode='{norm_mode}' "
            f"(source='{norm_source}', current={current_hm}, allowed={window_label})."
        )
    else:
        skip = True
        reason = "out_of_window"
        print(
            f"⏭️ Skipping out-of-window workflow_dispatch for mode='{norm_mode}' "
            f"(source='{norm_source}', current={current_utc}, scheduled={scheduled_hm}, "
            f"allowed={window_label}). Re-run with force=true to override."
        )
        if step_summary and str(step_summary).strip():
            with open(step_summary, "a", encoding="utf-8") as f:
                f.write(
                    "### Peak Publish-Window Guard\n\n"
                    "- **Status:** Skipped (outside configured peak UTC publish window)\n"
                    f"- **Mode:** `{norm_mode}`\n"
                    f"- **Trigger source:** `{norm_source}` (`{norm_event}`)\n"
                    f"- **Current UTC time:** `{current_utc}`\n"
                    f"- **Scheduled slot:** `{scheduled_hm}`\n"
                    f"- **Allowed UTC window:** `{window_label}` "
                    f"(`-{before_minutes}m` to `+{after_minutes}m`)\n"
                    "- **Override:** Trigger `workflow_dispatch` with `force=true` "
                    "(or `dry_run=true` for a preview render) to bypass this guard.\n\n"
                )

    if github_output and str(github_output).strip():
        with open(github_output, "a", encoding="utf-8") as f:
            f.write(f"skip={'true' if skip else 'false'}\n")
            f.write(f"reason={reason}\n")
            f.write(f"window={window_label}\n")
            f.write(f"scheduled_utc={scheduled_hm}\n")
            f.write(f"current_utc={current_utc}\n")

    return {
        "skip": skip,
        "in_window": in_window,
        "reason": reason,
        "mode": norm_mode,
        "event_name": norm_event,
        "trigger_source": norm_source,
        "current_utc": current_utc,
        "scheduled_utc": scheduled_hm,
        "window": window_label,
    }


def resolve_daily_shorts_schedule(cron_expr: str) -> tuple[str, str]:
    """Resolve a GitHub Actions cron expression to its (mode, lang) pair from JOB_SPECS."""
    normalized = " ".join(str(cron_expr or "").strip().split())
    schedule_map = get_daily_shorts_schedule_map()
    if normalized not in schedule_map:
        known = ", ".join(sorted(schedule_map))
        raise ValueError(
            f"Unknown daily_shorts_reels.yml schedule {cron_expr!r}; expected one of: {known}"
        )
    return schedule_map[normalized]


def _build_dispatch_url(workflow: str) -> str:
    return f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/actions/workflows/{workflow}/dispatches"


def _extract_job_key(url_str, body_val, title_str):
    workflow_name = ""
    if url_str and "/workflows/" in url_str:
        workflow_name = url_str.split("/workflows/", 1)[1].split("/", 1)[0].strip()
    mode_name = ""
    lang_name = "es" if "[ES]" in (title_str or "") else "en"
    parsed_body = None
    if isinstance(body_val, dict):
        parsed_body = body_val
    elif isinstance(body_val, str) and body_val.strip():
        try:
            parsed_body = json.loads(body_val)
        except Exception:
            parsed_body = None
    if isinstance(parsed_body, dict):
        inputs = parsed_body.get("inputs") or {}
        if isinstance(inputs, dict):
            mode_name = str(inputs.get("mode") or "").strip().lower()
            if inputs.get("lang"):
                lang_name = str(inputs.get("lang")).strip().lower()
    if workflow_name:
        return (workflow_name, mode_name, lang_name)
    return None


EXPECTED_NON_SECRET_HEADERS = {
    "Accept": "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "Playmaker-Cron",
}


def _build_job_payload(spec: dict, github_token: str) -> dict:
    dispatch_url = _build_dispatch_url(spec["workflow"])
    body_json = json.dumps(spec["body"])
    return {
        "job": {
            "title": spec["title"],
            "url": dispatch_url,
            "enabled": True,
            "saveResponses": False,
            "schedule": spec["schedule"],
            "requestMethod": 1,  # 1 = POST
            "extendedData": {
                "headers": {
                    "Authorization": f"Bearer {github_token}",
                    **EXPECTED_NON_SECRET_HEADERS,
                },
                "body": body_json,
            },
        }
    }


def _parse_body_dict(body_val):
    if isinstance(body_val, dict):
        return body_val
    if isinstance(body_val, str) and body_val.strip():
        try:
            parsed = json.loads(body_val)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            return None
    return None


def _compute_job_drift(
    spec: dict,
    existing_job: dict,
    github_token: str | None = None,
) -> list[str]:
    """Return a list of drift reasons between a JOB_SPECS entry and a live cron-job.org job."""
    drifts: list[str] = []
    expected_url = _build_dispatch_url(spec["workflow"])

    if existing_job.get("enabled") is not True:
        drifts.append(f"enabled={existing_job.get('enabled')!r} (expected True)")

    if existing_job.get("url") != expected_url:
        drifts.append("url mismatch")

    if existing_job.get("requestMethod") != 1:
        drifts.append(f"requestMethod={existing_job.get('requestMethod')!r} (expected 1)")

    if existing_job.get("saveResponses") is not False:
        drifts.append(f"saveResponses={existing_job.get('saveResponses')!r} (expected False)")

    actual_schedule = existing_job.get("schedule") or {}
    expected_schedule = spec["schedule"]
    for key, expected_val in expected_schedule.items():
        actual_val = actual_schedule.get(key)
        if isinstance(expected_val, list) and isinstance(actual_val, list):
            if sorted(actual_val) != sorted(expected_val):
                drifts.append(f"schedule.{key}={actual_val!r} (expected {expected_val!r})")
        elif actual_val != expected_val:
            drifts.append(f"schedule.{key}={actual_val!r} (expected {expected_val!r})")

    ext_data = existing_job.get("extendedData")
    if isinstance(ext_data, dict):
        actual_body = _parse_body_dict(ext_data.get("body"))
        if actual_body != spec["body"]:
            drifts.append(f"body={actual_body!r} (expected {spec['body']!r})")

        raw_headers = ext_data.get("headers")
        if isinstance(raw_headers, dict):
            normalized_headers: dict[str, str] = {}
            for header_key, header_val in raw_headers.items():
                if isinstance(header_key, str):
                    normalized_headers[header_key.strip().lower()] = (
                        "" if header_val is None else str(header_val).strip()
                    )

            for header_name, expected_val in EXPECTED_NON_SECRET_HEADERS.items():
                actual_val = normalized_headers.get(header_name.lower())
                if actual_val != expected_val:
                    drifts.append(
                        f"headers.{header_name}={actual_val!r} (expected {expected_val!r})"
                    )

            actual_auth = normalized_headers.get("authorization", "")
            normalized_token = github_token.strip() if isinstance(github_token, str) else ""
            if not actual_auth:
                drifts.append("headers.Authorization missing")
            elif normalized_token:
                expected_auth = f"Bearer {normalized_token}"
                if not hmac.compare_digest(actual_auth, expected_auth):
                    drifts.append("headers.Authorization mismatch (redacted)")
        else:
            drifts.append("missing extendedData.headers")
    else:
        drifts.append("missing extendedData.body")
        drifts.append("missing extendedData.headers")

    return drifts


def _is_daily_shorts_job(job: dict) -> bool:
    """Return True if a cron-job.org job dispatches this repo's daily_shorts_reels.yml workflow."""
    url_str = str(job.get("url") or "").strip()
    if not url_str:
        return False
    expected_url = _build_dispatch_url("daily_shorts_reels.yml")
    if url_str.rstrip("/") == expected_url:
        return True
    return (
        f"/repos/{GITHUB_OWNER}/{GITHUB_REPO}/actions/workflows/daily_shorts_reels.yml/" in url_str
    )


def _find_orphaned_daily_shorts_jobs(
    existing_jobs_by_id: dict,
    matched_ids: set,
) -> list[tuple]:
    """Return sorted (job_id, job) pairs for unmatched daily_shorts_reels.yml jobs."""
    orphans: list[tuple] = []
    for jid, job in existing_jobs_by_id.items():
        if jid in matched_ids:
            continue
        if _is_daily_shorts_job(job):
            orphans.append((jid, job))
    orphans.sort(key=lambda item: str(item[0]))
    return orphans


def _match_existing_job(
    spec: dict,
    existing_jobs_by_id: dict,
    existing_job_keys: dict,
    excluded_ids: set | None = None,
):
    excluded = excluded_ids or set()
    title = spec["title"]
    spec_dispatch_url = _build_dispatch_url(spec["workflow"])
    spec_key = _extract_job_key(spec_dispatch_url, spec.get("body"), title)

    already_id = existing_job_keys.get(spec_key) if spec_key is not None else None
    if already_id is not None and already_id in existing_jobs_by_id and already_id not in excluded:
        return already_id, existing_jobs_by_id[already_id]

    for ejid, ejob in existing_jobs_by_id.items():
        if ejid in excluded:
            continue
        etitle = ejob.get("title", "")
        if ("[ES]" in title) != ("[ES]" in etitle):
            continue
        if (
            ("Career Flight" in title and "Career Flight" in etitle)
            or ("Evening" in title and "Evening" in etitle)
            or ("UGC" in title and "UGC" in etitle)
            or ("Firebase" in title and "Firebase" in etitle)
            or ("Auto-Reply" in title and "Auto-Reply" in etitle)
            or ("Played With" in title and "Played With" in etitle)
            or ("This & That" in title and "This & That" in etitle)
            or ("Lin'em Up" in title and "Lin'em Up" in etitle)
        ):
            return ejid, ejob

    return None, None


def _api_request_json(
    url: str,
    api_key: str,
    *,
    method: str = "GET",
    payload: dict | None = None,
    label: str = "",
    max_attempts: int = 4,
    timeout: float = 20.0,
):
    import time

    if timeout <= 0:
        raise ValueError(f"timeout must be positive, got {timeout!r}")

    data_bytes = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Authorization": f"Bearer {api_key}",
        "User-Agent": "Playmaker-Setup",
    }
    if data_bytes is not None:
        headers["Content-Type"] = "application/json"

    last_err = None
    for attempt in range(max_attempts):
        req = urllib.request.Request(
            url,
            data=data_bytes,
            headers=headers,
            method=method,
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw.strip() else {}
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < max_attempts - 1:
                wait_time = (attempt + 1) * 3.5
                print(
                    f"  ⏳ Rate limit hit for {label or url}. Pausing for {wait_time:.1f}s before retry..."
                )
                time.sleep(wait_time)
                continue
            err_msg = e.read().decode("utf-8", errors="replace")
            last_err = RuntimeError(f"HTTP {e.code} - {err_msg}")
            break
        except Exception as e:
            last_err = e
            break

    raise last_err if last_err is not None else RuntimeError(f"Request failed for {url}")


def _fetch_existing_jobs(api_key: str) -> tuple[dict, dict]:
    """Fetch existing jobs from cron-job.org and populate extendedData if omitted by list API."""
    import time

    data = _api_request_json("https://api.cron-job.org/jobs", api_key, method="GET", label="jobs")
    existing_jobs_by_id: dict = {}
    existing_job_keys: dict = {}

    for j in data.get("jobs", []):
        jid = j.get("jobId")
        if jid is None:
            continue
        job_entry = dict(j)
        if "extendedData" not in job_entry or not isinstance(job_entry.get("extendedData"), dict):
            try:
                details = _api_request_json(
                    f"https://api.cron-job.org/jobs/{jid}",
                    api_key,
                    method="GET",
                    label=f"job {jid} details",
                )
                if isinstance(details.get("jobDetails"), dict):
                    job_entry.update(details["jobDetails"])
                time.sleep(0.5)
            except Exception as e:
                print(f"  ⚠️ Could not fetch details for Job ID {jid}: {e}")
        existing_jobs_by_id[jid] = job_entry
        ext_body = (job_entry.get("extendedData") or {}).get("body")
        jkey = _extract_job_key(job_entry.get("url", ""), ext_body, job_entry.get("title", ""))
        if jkey is not None:
            existing_job_keys[jkey] = jid

    return existing_jobs_by_id, existing_job_keys


def print_manual_setup(github_token):
    print("\n" + "=" * 78)
    print("      📋 CRON-JOB.ORG MANUAL SETUP GUIDE FOR PLAYMAKER JOBS")
    print("=" * 78)
    print("Create these jobs at https://console.cron-job.org/jobs/create\n")

    for i, spec in enumerate(JOB_SPECS, 1):
        dispatch_url = _build_dispatch_url(spec["workflow"])
        body_json = json.dumps(spec["body"])

        print(f"[{i}] {spec['title']}")
        print(f"    • Description:  {spec['description']}")
        print(f"    • Schedule:     {spec['cron_display']}")
        print(f"    • URL:          {dispatch_url}")
        print("    • Method:       POST")
        print(f"    • Request Body: {body_json}")
        print("    • Headers:")
        print(
            "        Authorization: Bearer <GITHUB_CRON_TOKEN> (fine-grained GitHub PAT with Actions: Read & Write)"
        )
        print("        Accept:        application/vnd.github+json")
        print("        Content-Type:  application/json")
        print("        User-Agent:    Playmaker-Cron")
        print("-" * 78)


def check_cronjob_api(api_key: str, github_token: str | None = None) -> bool:
    """Verify all JOB_SPECS exist, are enabled, and match expected schedules/bodies/headers on cron-job.org."""
    print("\n" + "=" * 78)
    print("      🔎 CHECKING PLAYMAKER JOBS IN CRON-JOB.ORG VIA REST API")
    print("=" * 78)

    try:
        existing_jobs_by_id, existing_job_keys = _fetch_existing_jobs(api_key)
    except Exception as e:
        print(f"  ❌ Could not fetch existing jobs: {e}")
        return False

    issues = 0
    matched_ids: set = set()
    for spec in JOB_SPECS:
        title = spec["title"]
        matched_id, matched_job = _match_existing_job(
            spec,
            existing_jobs_by_id,
            existing_job_keys,
            excluded_ids=matched_ids,
        )
        if matched_id is None or matched_job is None:
            print(f"  ❌ MISSING: '{title}'")
            issues += 1
            continue

        matched_ids.add(matched_id)
        drifts = _compute_job_drift(spec, matched_job, github_token=github_token)
        if drifts:
            print(f"  ❌ DRIFT: '{title}' (Job ID: {matched_id}) -> {', '.join(drifts)}")
            issues += 1
        else:
            print(f"  ✅ OK: '{title}' (Job ID: {matched_id})")

    for orphan_id, orphan_job in _find_orphaned_daily_shorts_jobs(existing_jobs_by_id, matched_ids):
        orphan_title = orphan_job.get("title") or "<untitled>"
        orphan_sched = orphan_job.get("schedule") or {}
        print(
            f"  ❌ DRIFT: Unexpected orphaned daily_shorts_reels.yml job '{orphan_title}' "
            f"(Job ID: {orphan_id}, hours={orphan_sched.get('hours')!r}, "
            f"minutes={orphan_sched.get('minutes')!r})"
        )
        issues += 1

    if issues:
        print(
            f"\n❌ Drift check failed: {issues} job(s) missing, disabled, misconfigured, or orphaned."
        )
        return False

    print(f"\n✨ All {len(JOB_SPECS)} Playmaker jobs are present, enabled, and in sync!")
    return True


def deploy_via_cronjob_api(api_key, github_token, *, force: bool = False) -> bool:
    import time

    print("\n" + "=" * 78)
    print("      🚀 MANAGING JOBS IN CRON-JOB.ORG VIA REST API")
    print("=" * 78)

    # 1. Fetch existing jobs to avoid duplicates, delete obsolete ones, and detect drift
    try:
        existing_jobs_by_id, existing_job_keys = _fetch_existing_jobs(api_key)
    except Exception as e:
        print(f"  ❌ Could not fetch existing jobs: {e}")
        return False

    for jid, j in list(existing_jobs_by_id.items()):
        title = j.get("title", "")
        ext_body = (j.get("extendedData") or {}).get("body")
        jkey = _extract_job_key(j.get("url", ""), ext_body, title)
        # Check for obsolete H2H carousel jobs
        if "H2H" in title or "Carousel" in title:
            print(f"  🗑️ Removing obsolete job: '{title}' (ID: {jid})...")
            try:
                _api_request_json(
                    f"https://api.cron-job.org/jobs/{jid}",
                    api_key,
                    method="DELETE",
                    label=title,
                    max_attempts=2,
                )
                print(f"     ✅ Deleted '{title}'.")
                existing_jobs_by_id.pop(jid, None)
                if jkey is not None and existing_job_keys.get(jkey) == jid:
                    del existing_job_keys[jkey]
            except Exception as e:
                print(f"     ⚠️ Could not delete: {e}")
            time.sleep(2.0)

    # 2. Create missing jobs or update drifted/disabled jobs with rate-limit protection
    errors = 0
    matched_ids: set = set()
    for spec in JOB_SPECS:
        title = spec["title"]
        matched_id, matched_job = _match_existing_job(
            spec,
            existing_jobs_by_id,
            existing_job_keys,
            excluded_ids=matched_ids,
        )
        job_payload = _build_job_payload(spec, github_token)

        if matched_id is not None and matched_job is not None:
            matched_ids.add(matched_id)
            drifts = _compute_job_drift(spec, matched_job, github_token=github_token)
            if not drifts and not force:
                print(f"  ℹ️ '{title}' already in sync (Job ID: {matched_id}). Skipping update.")
                continue

            if drifts:
                print(
                    f"  🔄 Updating '{title}' (Job ID: {matched_id}) due to drift: {', '.join(drifts)}"
                )
            else:
                print(f"  🔄 Force-updating '{title}' (Job ID: {matched_id})...")
            try:
                _api_request_json(
                    f"https://api.cron-job.org/jobs/{matched_id}",
                    api_key,
                    method="PATCH",
                    payload=job_payload,
                    label=title,
                )
                print(f"  ✅ Updated '{title}' (Job ID: {matched_id})")
                time.sleep(2.5)
            except Exception as e:
                print(f"  ❌ Error updating '{title}': {e}")
                errors += 1
            continue

        try:
            data = _api_request_json(
                "https://api.cron-job.org/jobs",
                api_key,
                method="PUT",
                payload=job_payload,
                label=title,
            )
            job_id = data.get("jobId", "OK")
            print(f"  ✅ Created '{title}' (Job ID: {job_id})")
            time.sleep(2.5)  # Rate limit safety pause
        except Exception as e:
            print(f"  ❌ Error creating '{title}': {e}")
            errors += 1

    # 3. Delete any unmatched or orphaned daily_shorts_reels.yml jobs (e.g. legacy 23:00 UTC slot)
    for orphan_id, orphan_job in _find_orphaned_daily_shorts_jobs(existing_jobs_by_id, matched_ids):
        orphan_title = orphan_job.get("title") or "<untitled>"
        print(
            f"  🗑️ Removing orphaned daily_shorts_reels.yml job: '{orphan_title}' (ID: {orphan_id})..."
        )
        try:
            _api_request_json(
                f"https://api.cron-job.org/jobs/{orphan_id}",
                api_key,
                method="DELETE",
                label=orphan_title,
                max_attempts=2,
            )
            print(f"     ✅ Deleted orphaned job '{orphan_title}' (ID: {orphan_id}).")
            existing_jobs_by_id.pop(orphan_id, None)
        except Exception as e:
            print(f"     ❌ Error deleting orphaned job '{orphan_title}' (ID: {orphan_id}): {e}")
            errors += 1
        time.sleep(2.0)

    if errors:
        print(f"\n❌ Synchronization completed with {errors} error(s).")
        return False

    print("\n✨ All active Playmaker jobs are synchronized in cron-job.org!")
    return True


def disable_via_cronjob_api(api_key: str) -> bool:
    """Set enabled=false on all matched JOB_SPECS jobs on cron-job.org without deleting them."""
    import time

    print("\n" + "=" * 78)
    print("      ⏸️ DISABLING PLAYMAKER JOBS IN CRON-JOB.ORG (STANDBY MODE)")
    print("=" * 78)

    try:
        existing_jobs_by_id, existing_job_keys = _fetch_existing_jobs(api_key)
    except Exception as e:
        print(f"  ❌ Could not fetch existing jobs: {e}")
        return False

    errors = 0
    disabled_count = 0
    already_disabled_count = 0
    missing_count = 0
    matched_ids: set = set()

    for spec in JOB_SPECS:
        title = spec["title"]
        matched_id, matched_job = _match_existing_job(
            spec,
            existing_jobs_by_id,
            existing_job_keys,
            excluded_ids=matched_ids,
        )
        if matched_id is None or matched_job is None:
            print(f"  ℹ️ '{title}' not found on cron-job.org (already absent).")
            missing_count += 1
            continue

        matched_ids.add(matched_id)
        if matched_job.get("enabled") is False:
            print(f"  ℹ️ '{title}' is already disabled (Job ID: {matched_id}). Skipping update.")
            already_disabled_count += 1
            continue

        try:
            _api_request_json(
                f"https://api.cron-job.org/jobs/{matched_id}",
                api_key,
                method="PATCH",
                payload={"job": {"enabled": False}},
                label=title,
            )
            print(f"  ✅ Disabled '{title}' (Job ID: {matched_id})")
            disabled_count += 1
            time.sleep(2.5)
        except Exception as e:
            print(f"  ❌ Error disabling '{title}' (Job ID: {matched_id}): {e}")
            errors += 1

    if errors:
        print(f"\n❌ Standby disable completed with {errors} error(s).")
        return False

    print(
        f"\n✨ Standby mode ready: {disabled_count} disabled, "
        f"{already_disabled_count} already disabled, {missing_count} absent "
        f"(out of {len(JOB_SPECS)} JOB_SPECS)."
    )
    return True


def main():
    parser = argparse.ArgumentParser(
        description=(
            "Setup cron-job.org schedules for Playmaker. "
            "Provide secrets via GITHUB_CRON_TOKEN and CRONJOB_API_KEY environment variables "
            "or interactive hidden prompts (secret CLI flags are intentionally disabled)."
        )
    )
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument(
        "--check",
        action="store_true",
        help="Non-interactive drift check: verify all required cron-job.org jobs exist, are enabled, and match JOB_SPECS.",
    )
    mode_group.add_argument(
        "--sync",
        action="store_true",
        help="Non-interactive sync: create missing jobs and update any drifted/disabled jobs on cron-job.org.",
    )
    mode_group.add_argument(
        "--disable-all",
        action="store_true",
        help="Non-interactive standby mode: set enabled=false on all matched JOB_SPECS jobs on cron-job.org without deleting them.",
    )
    mode_group.add_argument(
        "--resolve-schedule",
        metavar="CRON",
        help="Resolve a daily_shorts_reels.yml UTC cron expression to its (mode, lang) slot from JOB_SPECS.",
    )
    mode_group.add_argument(
        "--check-publish-window",
        action="store_true",
        help="Check whether the current UTC time falls within the mode's peak publish window.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="With --sync, send PATCH updates for all matched jobs even when no drift is detected.",
    )
    parser.add_argument(
        "--mode",
        default="auto",
        help="With --check-publish-window, the publishing mode to validate.",
    )
    parser.add_argument(
        "--event-name",
        default="workflow_dispatch",
        help="With --check-publish-window, the GitHub Actions event name.",
    )
    parser.add_argument(
        "--trigger-source",
        default="manual",
        help="With --check-publish-window, the dispatch trigger source (schedule, cronjob_org, or manual).",
    )
    parser.add_argument(
        "--force-dispatch",
        default="false",
        help="With --check-publish-window, boolean string indicating whether force=true was requested.",
    )
    parser.add_argument(
        "--dry-run",
        default="false",
        help="With --check-publish-window, boolean string indicating whether dry_run=true was requested.",
    )
    parser.add_argument(
        "--now-utc",
        default=None,
        help="With --check-publish-window, optional ISO-8601 UTC timestamp override for testing.",
    )
    parser.add_argument(
        "--before-minutes",
        type=int,
        default=DEFAULT_PUBLISH_WINDOW_BEFORE_MINUTES,
        help="With --check-publish-window, minutes allowed before the scheduled slot (default: 15).",
    )
    parser.add_argument(
        "--after-minutes",
        type=int,
        default=DEFAULT_PUBLISH_WINDOW_AFTER_MINUTES,
        help="With --check-publish-window, minutes allowed after the scheduled slot (default: 90).",
    )
    parser.add_argument(
        "--github-output",
        default=None,
        help="With --check-publish-window, path to GITHUB_OUTPUT file.",
    )
    parser.add_argument(
        "--step-summary",
        default=None,
        help="With --check-publish-window, path to GITHUB_STEP_SUMMARY file.",
    )
    args = parser.parse_args()

    if args.force and not args.sync:
        parser.error("--force can only be used with --sync.")

    if args.resolve_schedule is not None:
        try:
            mode, lang = resolve_daily_shorts_schedule(args.resolve_schedule)
        except ValueError as exc:
            print(f"❌ {exc}", file=sys.stderr)
            sys.exit(1)
        print(f"mode={mode}")
        print(f"lang={lang}")
        sys.exit(0)

    if args.check_publish_window:
        now_override = args.now_utc or os.getenv("PUBLISH_WINDOW_NOW_UTC") or None
        try:
            check_publish_window(
                args.mode,
                now_utc=now_override,
                before_minutes=args.before_minutes,
                after_minutes=args.after_minutes,
                event_name=args.event_name,
                trigger_source=args.trigger_source,
                force=args.force_dispatch,
                dry_run=args.dry_run,
                github_output=args.github_output,
                step_summary=args.step_summary,
            )
        except ValueError as exc:
            print(f"❌ {exc}", file=sys.stderr)
            sys.exit(1)
        sys.exit(0)

    cron_api_key = os.getenv("CRONJOB_API_KEY", "").strip()
    gh_token = os.getenv("GITHUB_CRON_TOKEN", "").strip()

    if args.check:
        if not cron_api_key:
            print("❌ Missing CRONJOB_API_KEY environment variable for --check.")
            sys.exit(1)
        ok = check_cronjob_api(cron_api_key, github_token=gh_token or None)
        sys.exit(0 if ok else 1)

    if args.sync:
        if not cron_api_key:
            print("❌ Missing CRONJOB_API_KEY environment variable for --sync.")
            sys.exit(1)
        if not gh_token:
            print("❌ Missing GITHUB_CRON_TOKEN environment variable for --sync.")
            sys.exit(1)
        ok = deploy_via_cronjob_api(cron_api_key, gh_token, force=args.force)
        sys.exit(0 if ok else 1)

    if args.disable_all:
        if not cron_api_key:
            print("❌ Missing CRONJOB_API_KEY environment variable for --disable-all.")
            sys.exit(1)
        ok = disable_via_cronjob_api(cron_api_key)
        sys.exit(0 if ok else 1)

    if not gh_token:
        print(
            "⚠️  Security notice: Do NOT reuse broad local `git credential fill` personal tokens.\n"
            "   Create a dedicated fine-grained GitHub PAT scoped ONLY to Actions (Read & Write) "
            f"for {GITHUB_OWNER}/{GITHUB_REPO}."
        )
        try:
            gh_token = getpass.getpass(
                "Enter dedicated fine-grained GitHub workflow-dispatch token (GITHUB_CRON_TOKEN): "
            ).strip()
        except EOFError:
            gh_token = ""

    if not gh_token:
        print(
            "❌ Missing GITHUB_CRON_TOKEN. Set GITHUB_CRON_TOKEN in the environment or enter it interactively."
        )
        sys.exit(1)

    if not cron_api_key:
        try:
            cron_api_key = getpass.getpass(
                "Enter cron-job.org API Key (CRONJOB_API_KEY, leave blank for manual setup guide): "
            ).strip()
        except EOFError:
            cron_api_key = ""

    if cron_api_key:
        ok = deploy_via_cronjob_api(cron_api_key, gh_token)
        if not ok:
            sys.exit(1)
    else:
        print_manual_setup(gh_token)
        print(
            "\n💡 Tip: To automatically deploy jobs via API without exposing secrets on the command line, run:"
        )
        print(
            "    CRONJOB_API_KEY=<key> GITHUB_CRON_TOKEN=<fine-grained-token> python3 scripts/setup_cronjob_org.py --sync\n"
        )


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
scripts/setup_cronjob_org.py

Automated configuration tool for cron-job.org.
Sets up all Playmaker daily automated cloud cron jobs:
1. 05:00 AM Local (03:00 UTC): Early Morning Lin'em Up Head-to-Head Short & Reel
2. 10:00 AM Local (07:00 UTC): Career Flight Map Short & Reel
3. 01:30 PM Local (10:30 UTC): Midday H2H Comparison Carousel
4. 05:00 PM Local (14:00 UTC): Afternoon Played With Short & Reel
5. 08:00 PM Local (17:00 UTC): Evening UGC Short / Reel
6. 01:00 AM Local (23:00 UTC): Night This & That Short & Reel
7. 03:00 AM Local (00:00 UTC): Daily Firebase Deployment
8. Hourly at :30: Social Media Auto-Reply Bot
"""

import os
import sys
import json
import getpass
import argparse
import urllib.request
import urllib.error

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

GITHUB_OWNER = "shahakz11"
GITHUB_REPO = "FootyArcade"

JOB_SPECS = [
    {
        "title": "⚽ Playmaker 1: Morning Career Flight Short & Reel",
        "description": "Publishes 3D Career Flight Short (n-2 transfer destination) to YouTube Shorts & Instagram Reels",
        "workflow": "daily_shorts_reels.yml",
        "body": {"ref": "main", "inputs": {"mode": "career_flight"}},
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
        "body": {"ref": "main", "inputs": {"mode": "short"}},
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
        "body": {"ref": "main", "inputs": {"mode": "played_with"}},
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
        "title": "⚽ Playmaker 6: Night This & That Short & Reel",
        "description": "Publishes daily This & That 3D stadium lineup short to YouTube Shorts, Instagram Reels & TikTok",
        "workflow": "daily_shorts_reels.yml",
        "body": {"ref": "main", "inputs": {"mode": "this_and_that"}},
        "cron_display": "Every day at 1:00 AM Local (23:00 UTC)",
        "utc_hour": 23,
        "utc_minute": 0,
        "schedule": {
            "timezone": "UTC",
            "hours": [23],
            "minutes": [0],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 7: Early Morning Lin'em Up Head-to-Head Short & Reel",
        "description": "Publishes daily Lin'em Up 8-round avatar comparison short to YouTube Shorts, Instagram Reels & TikTok",
        "workflow": "daily_shorts_reels.yml",
        "body": {"ref": "main", "inputs": {"mode": "linem_up"}},
        "cron_display": "Every day at 5:00 AM Local (03:00 UTC)",
        "utc_hour": 3,
        "utc_minute": 0,
        "schedule": {
            "timezone": "UTC",
            "hours": [3],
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
        "body": {"ref": "main"},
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
    {
        "title": "⚽ Playmaker 5 [ES]: Played With — ¿QUIÉN SOY? (18:30 UTC)",
        "description": "Publishes Spanish Played With vertical Short/Reel timed for Spain evening & LATAM afternoon peak",
        "workflow": "daily_shorts_reels.yml",
        "body": {
            "ref": "main",
            "inputs": {
                "mode": "played_with",
                "lang": "es",
            },
        },
        "cron_display": "Every day at 18:30 UTC (20:30 CEST / 15:30 ART / 12:30 CST)",
        "utc_hour": 18,
        "utc_minute": 30,
        "schedule": {
            "timezone": "UTC",
            "hours": [18],
            "minutes": [30],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 6 [ES]: Career Flight — ¿ADÓNDE FUE? (20:30 UTC)",
        "description": "Publishes Spanish Career Flight vertical Short/Reel timed for Spain & LATAM prime time",
        "workflow": "daily_shorts_reels.yml",
        "body": {
            "ref": "main",
            "inputs": {
                "mode": "career_flight",
                "lang": "es",
            },
        },
        "cron_display": "Every day at 20:30 UTC (22:30 CEST / 17:30 ART / 14:30 CST)",
        "utc_hour": 20,
        "utc_minute": 30,
        "schedule": {
            "timezone": "UTC",
            "hours": [20],
            "minutes": [30],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
    {
        "title": "⚽ Playmaker 7 [ES]: UGC Trivia Short — LATAM Prime (01:30 UTC)",
        "description": "Publishes Spanish UGC vertical Short/Reel timed for Mexico/Colombia/Argentina evening prime time",
        "workflow": "daily_shorts_reels.yml",
        "body": {
            "ref": "main",
            "inputs": {
                "mode": "short",
                "lang": "es",
            },
        },
        "cron_display": "Every day at 01:30 UTC (22:30 ART / 20:30 COT / 19:30 CST)",
        "utc_hour": 1,
        "utc_minute": 30,
        "schedule": {
            "timezone": "UTC",
            "hours": [1],
            "minutes": [30],
            "mdays": [-1],
            "months": [-1],
            "wdays": [-1],
        },
    },
]


def print_manual_setup(github_token):
    print("\n" + "=" * 78)
    print("      📋 CRON-JOB.ORG MANUAL SETUP GUIDE FOR PLAYMAKER JOBS")
    print("=" * 78)
    print("Create these jobs at https://console.cron-job.org/jobs/create\n")

    for i, spec in enumerate(JOB_SPECS, 1):
        dispatch_url = f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/actions/workflows/{spec['workflow']}/dispatches"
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


def deploy_via_cronjob_api(api_key, github_token):
    import time

    print("\n" + "=" * 78)
    print("      🚀 MANAGING JOBS IN CRON-JOB.ORG VIA REST API")
    print("=" * 78)

    # 1. Fetch existing jobs to avoid duplicates and delete obsolete ones
    existing_jobs = {}
    existing_job_keys = {}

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

    try:
        req = urllib.request.Request(
            "https://api.cron-job.org/jobs",
            headers={"Authorization": f"Bearer {api_key}", "User-Agent": "Playmaker-Setup"},
        )
        with urllib.request.urlopen(req) as resp:
            data = json.loads(resp.read().decode())
            for j in data.get("jobs", []):
                title = j.get("title", "")
                jid = j.get("jobId")
                existing_jobs[title] = jid
                ext_body = (j.get("extendedData") or {}).get("body")
                jkey = _extract_job_key(j.get("url", ""), ext_body, title)
                if jkey is not None:
                    existing_job_keys[jkey] = jid
                # Check for obsolete H2H carousel jobs or outdated Lin'em Up jobs
                if (
                    "H2H" in title
                    or "Carousel" in title
                    or ("Lin'em" in title and "Early Morning" not in title)
                ):
                    print(f"  🗑️ Removing obsolete job: '{title}' (ID: {jid})...")
                    del_req = urllib.request.Request(
                        f"https://api.cron-job.org/jobs/{jid}",
                        headers={
                            "Authorization": f"Bearer {api_key}",
                            "User-Agent": "Playmaker-Setup",
                        },
                        method="DELETE",
                    )
                    try:
                        urllib.request.urlopen(del_req)
                        print(f"     ✅ Deleted '{title}'.")
                        if title in existing_jobs:
                            del existing_jobs[title]
                        if jkey is not None and existing_job_keys.get(jkey) == jid:
                            del existing_job_keys[jkey]
                    except Exception as e:
                        print(f"     ⚠️ Could not delete: {e}")
                    time.sleep(2.0)
    except Exception as e:
        print(f"  ⚠️ Could not fetch existing jobs: {e}")

    # 2. Create missing jobs with rate-limit protection
    for spec in JOB_SPECS:
        title = spec["title"]
        spec_dispatch_url = f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/actions/workflows/{spec['workflow']}/dispatches"
        spec_key = _extract_job_key(spec_dispatch_url, spec.get("body"), title)

        # Check if already exists by (workflow, mode, lang) first, then by title keywords + [ES]
        already_id = existing_job_keys.get(spec_key) if spec_key is not None else None
        if not already_id:
            for etitle, ejid in existing_jobs.items():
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
                    already_id = ejid
                    break

        if already_id:
            print(f"  ℹ️ '{title}' already exists (Job ID: {already_id}). Skipping creation.")
            continue

        dispatch_url = f"https://api.github.com/repos/{GITHUB_OWNER}/{GITHUB_REPO}/actions/workflows/{spec['workflow']}/dispatches"
        body_json = json.dumps(spec["body"])

        job_payload = {
            "job": {
                "title": title,
                "url": dispatch_url,
                "enabled": True,
                "saveResponses": False,
                "schedule": spec["schedule"],
                "requestMethod": 1,  # 1 = POST
                "extendedData": {
                    "headers": {
                        "Authorization": f"Bearer {github_token}",
                        "Accept": "application/vnd.github+json",
                        "Content-Type": "application/json",
                        "User-Agent": "Playmaker-Cron",
                    },
                    "body": body_json,
                },
            }
        }

        # Attempt creation with retries for rate limit (HTTP 429)
        max_attempts = 4
        for attempt in range(max_attempts):
            req = urllib.request.Request(
                "https://api.cron-job.org/jobs",
                data=json.dumps(job_payload).encode("utf-8"),
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "User-Agent": "Playmaker-Setup",
                },
                method="PUT",
            )
            try:
                with urllib.request.urlopen(req) as resp:
                    data = json.loads(resp.read().decode())
                    job_id = data.get("jobId", "OK")
                    print(f"  ✅ Created '{title}' (Job ID: {job_id})")
                    time.sleep(2.5)  # Rate limit safety pause
                    break
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    wait_time = (attempt + 1) * 3.5
                    print(
                        f"  ⏳ Rate limit hit for '{title}'. Pausing for {wait_time:.1f}s before retry..."
                    )
                    time.sleep(wait_time)
                else:
                    err_msg = e.read().decode()
                    print(f"  ❌ Error creating '{title}': HTTP {e.code} - {err_msg}")
                    break
            except Exception as e:
                print(f"  ❌ Error creating '{title}': {e}")
                break

    print("\n✨ All active Playmaker jobs are synchronized in cron-job.org!")


def main():
    parser = argparse.ArgumentParser(
        description=(
            "Setup cron-job.org schedules for Playmaker. "
            "Provide secrets via GITHUB_CRON_TOKEN and CRONJOB_API_KEY environment variables "
            "or interactive hidden prompts (secret CLI flags are intentionally disabled)."
        )
    )
    parser.parse_args()

    gh_token = os.getenv("GITHUB_CRON_TOKEN", "").strip()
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

    cron_api_key = os.getenv("CRONJOB_API_KEY", "").strip()
    if not cron_api_key:
        try:
            cron_api_key = getpass.getpass(
                "Enter cron-job.org API Key (CRONJOB_API_KEY, leave blank for manual setup guide): "
            ).strip()
        except EOFError:
            cron_api_key = ""

    if cron_api_key:
        deploy_via_cronjob_api(cron_api_key, gh_token)
    else:
        print_manual_setup(gh_token)
        print(
            "\n💡 Tip: To automatically deploy jobs via API without exposing secrets on the command line, run:"
        )
        print(
            "    CRONJOB_API_KEY=<key> GITHUB_CRON_TOKEN=<fine-grained-token> python3 scripts/setup_cronjob_org.py\n"
        )


if __name__ == "__main__":
    main()

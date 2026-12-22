#!/usr/bin/env python3
"""
scripts/deploy_gas.py — Automated Google Apps Script Clasp Deployment
=====================================================================
Automates pushing and redeploying `google-apps-script.js` to Google Apps Script
via clasp, updating the production Web App deployment:
  Deployment ID: AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA
  Script ID:     1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7
  Spreadsheet:   1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q ("Footy Feedback")

Usage:
  python3 scripts/deploy_gas.py
  python3 scripts/deploy_gas.py --description "Updated VAR logic"
  python3 scripts/deploy_gas.py --dry-run
  python3 scripts/deploy_gas.py --strict
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from datetime import UTC, datetime

try:
    from scripts.clasp_deploy_utils import (
        CLASP_VERSION as CLASP_VERSION,
        DEFAULT_DEPLOY_WORKFLOW as DEFAULT_DEPLOY_WORKFLOW,
        ZERO_SHA as ZERO_SHA,
        build_clasp_cmd as build_clasp_cmd,
        detect_target_changes as _detect_target_changes,
        fetch_last_successful_deploy_sha as _fetch_last_successful_deploy_sha,
        is_commit_reachable as is_commit_reachable,
        list_changed_paths as _list_changed_paths,
        resolve_push_base_sha as _resolve_push_base_sha,
        run_detect_changes_cli as _run_detect_changes_cli,
    )
except ImportError:
    from clasp_deploy_utils import (
        CLASP_VERSION as CLASP_VERSION,
        DEFAULT_DEPLOY_WORKFLOW as DEFAULT_DEPLOY_WORKFLOW,
        ZERO_SHA as ZERO_SHA,
        build_clasp_cmd as build_clasp_cmd,
        detect_target_changes as _detect_target_changes,
        fetch_last_successful_deploy_sha as _fetch_last_successful_deploy_sha,
        is_commit_reachable as is_commit_reachable,
        list_changed_paths as _list_changed_paths,
        resolve_push_base_sha as _resolve_push_base_sha,
        run_detect_changes_cli as _run_detect_changes_cli,
    )

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAS_DIR = os.path.join(ROOT_DIR, "gas")
SRC_JS = os.path.join(ROOT_DIR, "google-apps-script.js")
DEST_JS = os.path.join(GAS_DIR, "Code.js")

EXPECTED_SCRIPT_ID = "1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7"
DEPLOYMENT_ID = "AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA"
WEB_APP_URL = f"https://script.google.com/macros/s/{DEPLOYMENT_ID}/exec"

GAS_WATCHED_PATHS = ("google-apps-script.js", "gas/", "scripts/deploy_gas.py")
USER_AGENT = "PlaymakerDeployDetector/1.0"


def fetch_last_successful_deploy_sha(
    repo: str,
    token: str = "",
    branch: str = "main",
    workflow: str = DEFAULT_DEPLOY_WORKFLOW,
    current_run_id: str = "",
    api_url: str = "https://api.github.com",
    timeout: int = 15,
    user_agent: str = USER_AGENT,
) -> str | None:
    """Query GitHub Actions API for the most recent successful push run of deploy.yml."""
    return _fetch_last_successful_deploy_sha(
        repo=repo,
        token=token,
        branch=branch,
        workflow=workflow,
        current_run_id=current_run_id,
        api_url=api_url,
        timeout=timeout,
        user_agent=user_agent,
    )


def resolve_push_base_sha(
    current_sha: str,
    before_sha: str = "",
    repo: str = "",
    token: str = "",
    branch: str = "main",
    workflow: str = DEFAULT_DEPLOY_WORKFLOW,
    current_run_id: str = "",
    repo_dir: str = ROOT_DIR,
    user_agent: str = USER_AGENT,
) -> tuple[str | None, str]:
    """Resolve the best reachable diff base commit for a push event."""
    return _resolve_push_base_sha(
        current_sha=current_sha,
        before_sha=before_sha,
        repo=repo,
        token=token,
        branch=branch,
        workflow=workflow,
        current_run_id=current_run_id,
        repo_dir=repo_dir,
        user_agent=user_agent,
    )


def list_changed_gas_files(
    current_sha: str,
    base_sha: str | None = None,
    repo_dir: str = ROOT_DIR,
    watched_paths: tuple[str, ...] = GAS_WATCHED_PATHS,
) -> list[str]:
    """Return watched Apps Script paths modified between base_sha and current_sha."""
    return _list_changed_paths(
        current_sha=current_sha,
        watched_paths=watched_paths,
        base_sha=base_sha,
        repo_dir=repo_dir,
    )


def detect_gas_changes(
    event_name: str,
    current_sha: str = "",
    before_sha: str = "",
    dispatch_deploy_gas: str = "",
    repo: str = "",
    token: str = "",
    branch: str = "main",
    current_run_id: str = "",
    repo_dir: str = ROOT_DIR,
) -> tuple[bool, list[str], str]:
    """Determine whether Apps Script deployment should run for the given CI event."""
    return _detect_target_changes(
        event_name=event_name,
        watched_paths=GAS_WATCHED_PATHS,
        current_sha=current_sha,
        before_sha=before_sha,
        dispatch_flag=dispatch_deploy_gas,
        repo=repo,
        token=token,
        branch=branch,
        current_run_id=current_run_id,
        repo_dir=repo_dir,
        user_agent=USER_AGENT,
    )


def run_detect_changes_cli(repo_dir: str = ROOT_DIR) -> int:
    """Evaluate Apps Script deploy necessity from CI environment variables."""
    return _run_detect_changes_cli(
        watched_paths=GAS_WATCHED_PATHS,
        dispatch_env_var="DISPATCH_DEPLOY_GAS",
        output_key="deploy_gas",
        target_label="Apps Script backend",
        user_agent=USER_AGENT,
        repo_dir=repo_dir,
    )


def validate_clasp_config(clasp_json_path):
    """Ensure gas/.clasp.json exists and targets the Playmaker Apps Script project."""
    if not os.path.exists(clasp_json_path):
        raise RuntimeError(f"gas/.clasp.json missing at {clasp_json_path}!")
    with open(clasp_json_path, "r", encoding="utf-8") as fh:
        config = json.load(fh)
    script_id = config.get("scriptId")
    if script_id != EXPECTED_SCRIPT_ID:
        raise RuntimeError(
            f"Unexpected scriptId in {clasp_json_path}: {script_id!r} "
            f"(expected Playmaker scriptId {EXPECTED_SCRIPT_ID!r})"
        )
    return config


def verify_web_app_health(url=WEB_APP_URL, timeout=15):
    """Verify the deployed Apps Script Web App returns HTTP 200 with expected content."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "PlaymakerDeployVerifier/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status if hasattr(resp, "status") else resp.getcode()
            body = resp.read().decode("utf-8", errors="ignore")
            if status == 200 and ("FootyArcade" in body or "functionNames" in body):
                return True, f"Live Web App health check verified (HTTP {status})!"
            return False, f"Web App responded with HTTP {status}, body preview: {body[:100]}"
    except Exception as exc:
        return False, f"Health check ping error: {exc}"


def main(argv=None):
    parser = argparse.ArgumentParser(description="Deploy Playmaker Apps Script via clasp")
    parser.add_argument("-d", "--description", default="", help="Deployment description")
    parser.add_argument(
        "--dry-run", action="store_true", help="Validate without pushing or deploying"
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Exit non-zero when the post-deploy HTTP health check fails",
    )
    parser.add_argument(
        "--detect-changes",
        action="store_true",
        help="Evaluate whether CI should deploy Apps Script and write deploy_gas to GITHUB_OUTPUT",
    )
    args = parser.parse_args(argv)

    if args.detect_changes:
        sys.exit(run_detect_changes_cli())

    print("🚀 [GAS Clasp Deployer] Preparing deployment...")

    if not os.path.exists(SRC_JS):
        print(f"❌ Error: Source file not found: {SRC_JS}")
        sys.exit(1)

    os.makedirs(GAS_DIR, exist_ok=True)

    # Sync google-apps-script.js to gas/Code.js
    print(f"📋 Syncing {os.path.basename(SRC_JS)} -> gas/Code.js...")
    shutil.copy2(SRC_JS, DEST_JS)

    clasp_json = os.path.join(GAS_DIR, ".clasp.json")
    try:
        validate_clasp_config(clasp_json)
    except Exception as exc:
        print(f"❌ Error: {exc}")
        sys.exit(1)

    appsscript_json = os.path.join(GAS_DIR, "appsscript.json")
    if not os.path.exists(appsscript_json):
        print("❌ Error: gas/appsscript.json missing!")
        sys.exit(1)

    if args.dry_run:
        print(
            "✅ [Dry Run] gas/Code.js synchronized, clasp configs verified. Skipping remote push/deploy."
        )
        sys.exit(0)

    # 1. Clasp Push
    print("📤 Running clasp push...")
    push_cmd = build_clasp_cmd(["push", "-f"])
    push_res = subprocess.run(push_cmd, cwd=GAS_DIR, capture_output=True, text=True)
    if push_res.returncode != 0:
        print(f"❌ clasp push failed:\n{push_res.stderr or push_res.stdout}")
        sys.exit(push_res.returncode)
    print(push_res.stdout.strip())

    # 2. Clasp Deploy to fixed deployment ID
    desc = (
        args.description.strip()
        or f"Automated deployment: {datetime.now(UTC).strftime('%Y-%m-%d %H:%M UTC')}"
    )
    print(f"📦 Redeploying deployment {DEPLOYMENT_ID} with description: '{desc}'...")
    deploy_cmd = build_clasp_cmd(["deploy", "-i", DEPLOYMENT_ID, "-d", desc])
    deploy_res = subprocess.run(deploy_cmd, cwd=GAS_DIR, capture_output=True, text=True)
    if deploy_res.returncode != 0:
        print(f"❌ clasp deploy failed:\n{deploy_res.stderr or deploy_res.stdout}")
        sys.exit(deploy_res.returncode)
    print(deploy_res.stdout.strip())

    # 3. Health check
    print(f"🔍 Verifying live Web App health at {WEB_APP_URL}...")
    healthy, msg = verify_web_app_health(WEB_APP_URL)
    if healthy:
        print(f"✅ {msg}")
    elif args.strict:
        print(f"❌ Strict health check failed: {msg}")
        sys.exit(1)
    else:
        print(f"⚠️ {msg} (non-fatal; pass --strict to fail on health check errors)")

    print("🎉 Google Apps Script deployed successfully via clasp!\n")


if __name__ == "__main__":
    main()

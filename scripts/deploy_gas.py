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
import urllib.parse
import urllib.request
from datetime import UTC, datetime

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAS_DIR = os.path.join(ROOT_DIR, "gas")
SRC_JS = os.path.join(ROOT_DIR, "google-apps-script.js")
DEST_JS = os.path.join(GAS_DIR, "Code.js")

CLASP_VERSION = "3.4.1"
EXPECTED_SCRIPT_ID = "1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7"
DEPLOYMENT_ID = "AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA"
WEB_APP_URL = f"https://script.google.com/macros/s/{DEPLOYMENT_ID}/exec"

GAS_WATCHED_PATHS = ("google-apps-script.js", "gas/", "scripts/deploy_gas.py")
ZERO_SHA = "0000000000000000000000000000000000000000"
DEFAULT_DEPLOY_WORKFLOW = "deploy.yml"


def is_commit_reachable(sha: str, repo_dir: str = ROOT_DIR) -> bool:
    """Return True when the given commit SHA exists in the local git object database."""
    if not sha or sha == ZERO_SHA:
        return False
    res = subprocess.run(
        ["git", "cat-file", "-e", f"{sha}^{{commit}}"],
        cwd=repo_dir,
        capture_output=True,
        text=True,
    )
    return res.returncode == 0


def fetch_last_successful_deploy_sha(
    repo: str,
    token: str = "",
    branch: str = "main",
    workflow: str = DEFAULT_DEPLOY_WORKFLOW,
    current_run_id: str = "",
    api_url: str = "https://api.github.com",
    timeout: int = 15,
) -> str | None:
    """Query GitHub Actions API for the most recent successful push run of deploy.yml."""
    if not repo:
        return None

    query = urllib.parse.urlencode(
        {
            "branch": branch or "main",
            "event": "push",
            "status": "success",
            "per_page": 10,
        }
    )
    url = f"{api_url.rstrip('/')}/repos/{repo}/actions/workflows/{workflow}/runs?{query}"
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "PlaymakerDeployDetector/1.0",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"

    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status if hasattr(resp, "status") else resp.getcode()
            if status != 200:
                print(
                    f"⚠️ GitHub Actions API returned HTTP {status}; falling back to local git base."
                )
                return None
            payload = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        print(f"⚠️ Failed to query GitHub Actions API ({exc}); falling back to local git base.")
        return None

    for run in payload.get("workflow_runs", []):
        if current_run_id and str(run.get("id", "")) == str(current_run_id):
            continue
        if run.get("conclusion") != "success":
            continue
        head_sha = (run.get("head_sha") or "").strip()
        if head_sha and head_sha != ZERO_SHA:
            return head_sha

    return None


def resolve_push_base_sha(
    current_sha: str,
    before_sha: str = "",
    repo: str = "",
    token: str = "",
    branch: str = "main",
    workflow: str = DEFAULT_DEPLOY_WORKFLOW,
    current_run_id: str = "",
    repo_dir: str = ROOT_DIR,
) -> tuple[str | None, str]:
    """Resolve the best reachable diff base commit for a push event."""
    api_sha = fetch_last_successful_deploy_sha(
        repo=repo,
        token=token,
        branch=branch,
        workflow=workflow,
        current_run_id=current_run_id,
    )
    if api_sha and is_commit_reachable(api_sha, repo_dir=repo_dir):
        return api_sha, "last_successful_deploy"
    if api_sha:
        print(
            f"⚠️ Last successful deploy commit {api_sha} is not reachable locally; "
            "falling back to event before SHA."
        )

    if before_sha and before_sha != ZERO_SHA and is_commit_reachable(before_sha, repo_dir=repo_dir):
        return before_sha, "event_before"

    return None, "diff_tree_root_fallback"


def list_changed_gas_files(
    current_sha: str,
    base_sha: str | None = None,
    repo_dir: str = ROOT_DIR,
    watched_paths: tuple[str, ...] = GAS_WATCHED_PATHS,
) -> list[str]:
    """Return watched Apps Script paths modified between base_sha and current_sha."""
    target_sha = current_sha or "HEAD"
    if base_sha:
        cmd = ["git", "diff", "--name-only", base_sha, target_sha, "--", *watched_paths]
    else:
        cmd = [
            "git",
            "diff-tree",
            "--no-commit-id",
            "--name-only",
            "-r",
            "-m",
            "--root",
            target_sha,
            "--",
            *watched_paths,
        ]
    res = subprocess.run(cmd, cwd=repo_dir, capture_output=True, text=True, check=True)
    return sorted({line.strip() for line in res.stdout.splitlines() if line.strip()})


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
    if event_name == "workflow_dispatch":
        return dispatch_deploy_gas.strip().lower() == "true", [], "workflow_dispatch"

    if event_name == "push":
        base_sha, source = resolve_push_base_sha(
            current_sha=current_sha,
            before_sha=before_sha,
            repo=repo,
            token=token,
            branch=branch,
            current_run_id=current_run_id,
            repo_dir=repo_dir,
        )
        changed_files = list_changed_gas_files(
            current_sha=current_sha,
            base_sha=base_sha,
            repo_dir=repo_dir,
        )
        return bool(changed_files), changed_files, source

    return False, [], event_name or "other"


def run_detect_changes_cli(repo_dir: str = ROOT_DIR) -> int:
    """Evaluate Apps Script deploy necessity from CI environment variables."""
    event_name = os.environ.get("EVENT_NAME", "").strip()
    before_sha = os.environ.get("BEFORE_SHA", "").strip()
    current_sha = os.environ.get("CURRENT_SHA", "").strip() or "HEAD"
    dispatch_deploy_gas = os.environ.get("DISPATCH_DEPLOY_GAS", "").strip()
    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    branch = os.environ.get("GITHUB_REF_NAME", "").strip() or "main"
    current_run_id = os.environ.get("GITHUB_RUN_ID", "").strip()
    github_output = os.environ.get("GITHUB_OUTPUT", "").strip()

    should_deploy, changed_files, source = detect_gas_changes(
        event_name=event_name,
        current_sha=current_sha,
        before_sha=before_sha,
        dispatch_deploy_gas=dispatch_deploy_gas,
        repo=repo,
        token=token,
        branch=branch,
        current_run_id=current_run_id,
        repo_dir=repo_dir,
    )

    if changed_files:
        print(f"Detected Apps Script backend changes (source={source}):")
        for path in changed_files:
            print(path)

    deploy_gas_val = "true" if should_deploy else "false"
    if github_output:
        with open(github_output, "a", encoding="utf-8") as fh:
            fh.write(f"deploy_gas={deploy_gas_val}\n")

    print(f"Computed deploy_gas={deploy_gas_val} (event={event_name}, source={source})")
    return 0


def build_clasp_cmd(clasp_args, root_dir=ROOT_DIR):
    """Build a non-interactive, version-pinned clasp command."""
    bin_name = "clasp.cmd" if os.name == "nt" else "clasp"
    local_clasp = os.path.join(root_dir, "node_modules", ".bin", bin_name)
    if os.path.isfile(local_clasp):
        return [local_clasp, *clasp_args]
    return ["npx", "--yes", f"@google/clasp@{CLASP_VERSION}", *clasp_args]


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

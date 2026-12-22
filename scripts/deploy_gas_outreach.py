#!/usr/bin/env python3
"""
scripts/deploy_gas_outreach.py — Automated Outreach Google Apps Script Clasp Deployment
========================================================================================
Automates validating and pushing `gas_outreach/` to Google Apps Script via clasp,
strictly isolated from the Playmaker backend script in `gas/`:
  Script ID:   1QgXgt2vedJ9zB_KXszSSKlRtM9qiOp9o-K9zqgZ3bGh05Jpw0x6lFlJt
  Root Dir:    gas_outreach
  Spreadsheet: 1ZNJ57i7kVUYrdW4q4S3lRe4NqYUM7-lL4RQtSzX0_8Q

Usage:
  python3 scripts/deploy_gas_outreach.py
  python3 scripts/deploy_gas_outreach.py --dry-run
  python3 scripts/deploy_gas_outreach.py --detect-changes
"""

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import UTC, datetime

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTREACH_DIR = os.path.join(ROOT_DIR, "gas_outreach")
ROOT_CLASP_JSON = os.path.join(ROOT_DIR, ".clasp.json")
APPSSCRIPT_JSON = os.path.join(OUTREACH_DIR, "appsscript.json")
OUTREACH_CODE_JS = os.path.join(OUTREACH_DIR, "Code.js")

CLASP_VERSION = "3.4.1"
EXPECTED_SCRIPT_ID = "1QgXgt2vedJ9zB_KXszSSKlRtM9qiOp9o-K9zqgZ3bGh05Jpw0x6lFlJt"
EXPECTED_ROOT_DIR = "gas_outreach"
REQUIRED_OAUTH_SCOPES = (
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/script.scriptapp",
    "https://www.googleapis.com/auth/userinfo.email",
)

OUTREACH_WATCHED_PATHS = ("gas_outreach/", ".clasp.json", "scripts/deploy_gas_outreach.py")
ZERO_SHA = "0000000000000000000000000000000000000000"
DEFAULT_DEPLOY_WORKFLOW = "deploy.yml"
DEPLOYMENT_ID_ENV = "OUTREACH_DEPLOYMENT_ID"
WEBAPP_URL_ENV = "OUTREACH_WEBAPP_URL"
API_TOKEN_ENV = "OUTREACH_API_TOKEN"
WEBAPP_DEPLOYMENT_ID_RE = re.compile(r"/macros/s/([^/?#]+)/exec(?:\?|$)")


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
        "User-Agent": "PlaymakerOutreachDeployDetector/1.0",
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


def list_changed_outreach_files(
    current_sha: str,
    base_sha: str | None = None,
    repo_dir: str = ROOT_DIR,
    watched_paths: tuple[str, ...] = OUTREACH_WATCHED_PATHS,
) -> list[str]:
    """Return watched outreach Apps Script paths modified between base_sha and current_sha."""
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


def detect_outreach_changes(
    event_name: str,
    current_sha: str = "",
    before_sha: str = "",
    dispatch_deploy_outreach: str = "",
    repo: str = "",
    token: str = "",
    branch: str = "main",
    current_run_id: str = "",
    repo_dir: str = ROOT_DIR,
) -> tuple[bool, list[str], str]:
    """Determine whether Outreach Apps Script deployment should run for the given CI event."""
    if event_name == "workflow_dispatch":
        return dispatch_deploy_outreach.strip().lower() == "true", [], "workflow_dispatch"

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
        changed_files = list_changed_outreach_files(
            current_sha=current_sha,
            base_sha=base_sha,
            repo_dir=repo_dir,
        )
        return bool(changed_files), changed_files, source

    return False, [], event_name or "other"


def run_detect_changes_cli(repo_dir: str = ROOT_DIR) -> int:
    """Evaluate Outreach Apps Script deploy necessity from CI environment variables."""
    event_name = os.environ.get("EVENT_NAME", "").strip()
    before_sha = os.environ.get("BEFORE_SHA", "").strip()
    current_sha = os.environ.get("CURRENT_SHA", "").strip() or "HEAD"
    dispatch_deploy_outreach = os.environ.get("DISPATCH_DEPLOY_GAS_OUTREACH", "").strip()
    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    branch = os.environ.get("GITHUB_REF_NAME", "").strip() or "main"
    current_run_id = os.environ.get("GITHUB_RUN_ID", "").strip()
    github_output = os.environ.get("GITHUB_OUTPUT", "").strip()

    should_deploy, changed_files, source = detect_outreach_changes(
        event_name=event_name,
        current_sha=current_sha,
        before_sha=before_sha,
        dispatch_deploy_outreach=dispatch_deploy_outreach,
        repo=repo,
        token=token,
        branch=branch,
        current_run_id=current_run_id,
        repo_dir=repo_dir,
    )

    if changed_files:
        print(f"Detected Outreach Apps Script changes (source={source}):")
        for path in changed_files:
            print(path)

    deploy_val = "true" if should_deploy else "false"
    if github_output:
        with open(github_output, "a", encoding="utf-8") as fh:
            fh.write(f"deploy_gas_outreach={deploy_val}\n")

    print(f"Computed deploy_gas_outreach={deploy_val} (event={event_name}, source={source})")
    return 0


def build_clasp_cmd(clasp_args, root_dir=ROOT_DIR):
    """Build a non-interactive, version-pinned clasp command."""
    bin_name = "clasp.cmd" if os.name == "nt" else "clasp"
    local_clasp = os.path.join(root_dir, "node_modules", ".bin", bin_name)
    if os.path.isfile(local_clasp):
        return [local_clasp, *clasp_args]
    return ["npx", "--yes", f"@google/clasp@{CLASP_VERSION}", *clasp_args]


def validate_clasp_config(clasp_json_path: str = ROOT_CLASP_JSON) -> dict:
    """Ensure root .clasp.json exists and targets the Outreach Apps Script project."""
    if not os.path.exists(clasp_json_path):
        raise RuntimeError(f"Root .clasp.json missing at {clasp_json_path}!")
    with open(clasp_json_path, "r", encoding="utf-8") as fh:
        config = json.load(fh)
    script_id = config.get("scriptId")
    if script_id != EXPECTED_SCRIPT_ID:
        raise RuntimeError(
            f"Unexpected scriptId in {clasp_json_path}: {script_id!r} "
            f"(expected Outreach scriptId {EXPECTED_SCRIPT_ID!r})"
        )
    root_dir = config.get("rootDir")
    if root_dir != EXPECTED_ROOT_DIR:
        raise RuntimeError(
            f"Unexpected rootDir in {clasp_json_path}: {root_dir!r} "
            f"(expected {EXPECTED_ROOT_DIR!r})"
        )
    return config


def validate_appsscript_manifest(appsscript_json_path: str = APPSSCRIPT_JSON) -> dict:
    """Ensure gas_outreach/appsscript.json exists, parses cleanly, and declares required scopes."""
    if not os.path.exists(appsscript_json_path):
        raise RuntimeError(f"gas_outreach/appsscript.json missing at {appsscript_json_path}!")
    with open(appsscript_json_path, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)
    if not isinstance(manifest, dict):
        raise RuntimeError(f"Invalid manifest structure in {appsscript_json_path}")
    scopes = manifest.get("oauthScopes")
    if not isinstance(scopes, list):
        raise RuntimeError(f"Missing oauthScopes list in {appsscript_json_path}")
    missing_scopes = [scope for scope in REQUIRED_OAUTH_SCOPES if scope not in scopes]
    if missing_scopes:
        raise RuntimeError(
            f"Missing required oauthScopes in {appsscript_json_path}: {missing_scopes}"
        )
    return manifest


def resolve_deployment_id(deployment_id: str = "", webapp_url: str = "") -> str:
    """Resolve the outreach Web App deployment ID from explicit arg/env or webapp URL."""
    explicit = (deployment_id or "").strip()
    if explicit:
        return explicit
    match = WEBAPP_DEPLOYMENT_ID_RE.search((webapp_url or "").strip())
    if match:
        return match.group(1).strip()
    return ""


def resolve_webapp_url(webapp_url: str = "", deployment_id: str = "") -> str:
    """Resolve the outreach Web App /exec URL from explicit arg/env or deployment ID."""
    explicit = (webapp_url or "").strip()
    if explicit:
        return explicit
    dep_id = (deployment_id or "").strip()
    if dep_id:
        return f"https://script.google.com/macros/s/{dep_id}/exec"
    return ""


def verify_outreach_webapp(url: str, api_token: str, timeout: int = 20) -> tuple[bool, str]:
    """Verify the deployed Outreach Web App responds with status='ok' to list_existing_domains."""
    target_url = (url or "").strip()
    token = (api_token or "").strip()
    if not target_url:
        return False, f"Missing Outreach Web App URL ({WEBAPP_URL_ENV})."
    if not token:
        return False, f"Missing Outreach API token ({API_TOKEN_ENV})."

    payload = json.dumps({"action": "list_existing_domains", "token": token}).encode("utf-8")
    try:
        req = urllib.request.Request(
            target_url,
            data=payload,
            headers={
                "Content-Type": "application/json",
                "User-Agent": "PlaymakerOutreachDeployVerifier/1.0",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status if hasattr(resp, "status") else resp.getcode()
            raw_body = resp.read().decode("utf-8", errors="ignore")
            if status != 200:
                return (
                    False,
                    f"Outreach Web App returned HTTP {status}, body preview: {raw_body[:120]}",
                )
            parsed = json.loads(raw_body)
            if isinstance(parsed, dict) and parsed.get("status") == "ok":
                domains = parsed.get("domains")
                emails = parsed.get("emails")
                domain_count = len(domains) if isinstance(domains, list) else 0
                email_count = len(emails) if isinstance(emails, list) else 0
                return (
                    True,
                    "Live Outreach Web App smoke test verified "
                    f"(HTTP {status}, domains={domain_count}, emails={email_count})!",
                )
            return (
                False,
                f"Outreach Web App smoke test failed: unexpected payload status "
                f"{parsed.get('status')!r}"
                if isinstance(parsed, dict)
                else "Outreach Web App smoke test failed: non-object JSON response",
            )
    except Exception as exc:
        return False, f"Outreach Web App smoke test error: {exc}"


def main(argv=None):
    parser = argparse.ArgumentParser(description="Deploy Playmaker Outreach Apps Script via clasp")
    parser.add_argument("-d", "--description", default="", help="Deployment description")
    parser.add_argument(
        "--deployment-id",
        default="",
        help=f"Pinned Outreach Web App deployment ID (defaults to ${DEPLOYMENT_ID_ENV})",
    )
    parser.add_argument(
        "--webapp-url",
        default="",
        help=f"Outreach Web App /exec URL for live smoke test (defaults to ${WEBAPP_URL_ENV})",
    )
    parser.add_argument(
        "--api-token",
        default="",
        help=f"Outreach Web App API token for live smoke test (defaults to ${API_TOKEN_ENV})",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Validate configs without pushing or deploying"
    )
    parser.add_argument(
        "--detect-changes",
        action="store_true",
        help=(
            "Evaluate whether CI should deploy Outreach Apps Script and write "
            "deploy_gas_outreach to GITHUB_OUTPUT"
        ),
    )
    args = parser.parse_args(argv)

    if args.detect_changes:
        sys.exit(run_detect_changes_cli())

    print("🚀 [GAS Outreach Clasp Deployer] Preparing deployment...")

    if not os.path.exists(OUTREACH_CODE_JS):
        print(f"❌ Error: Outreach source file not found: {OUTREACH_CODE_JS}")
        sys.exit(1)

    try:
        validate_clasp_config(ROOT_CLASP_JSON)
        validate_appsscript_manifest(APPSSCRIPT_JSON)
    except Exception as exc:
        print(f"❌ Error: {exc}")
        sys.exit(1)

    if args.dry_run:
        print(
            "✅ [Dry Run] Root .clasp.json and gas_outreach/appsscript.json verified. "
            "Skipping remote clasp push/deploy."
        )
        sys.exit(0)

    raw_webapp_url = args.webapp_url or os.environ.get(WEBAPP_URL_ENV, "")
    raw_deployment_id = args.deployment_id or os.environ.get(DEPLOYMENT_ID_ENV, "")
    api_token = (args.api_token or os.environ.get(API_TOKEN_ENV, "")).strip()

    deployment_id = resolve_deployment_id(raw_deployment_id, raw_webapp_url)
    webapp_url = resolve_webapp_url(raw_webapp_url, deployment_id)

    if not deployment_id:
        print(
            f"❌ Error: Missing Outreach deployment ID. Set {DEPLOYMENT_ID_ENV} or pass "
            "--deployment-id (or provide an /exec OUTREACH_WEBAPP_URL)."
        )
        sys.exit(1)
    if not webapp_url:
        print(f"❌ Error: Missing Outreach Web App URL ({WEBAPP_URL_ENV}).")
        sys.exit(1)
    if not api_token:
        print(f"❌ Error: Missing Outreach API token ({API_TOKEN_ENV}) for live /exec smoke test.")
        sys.exit(1)

    # 1. Clasp Push
    print("📤 Running clasp push -f from repository root...")
    push_cmd = build_clasp_cmd(["push", "-f"])
    push_res = subprocess.run(push_cmd, cwd=ROOT_DIR, capture_output=True, text=True)
    if push_res.returncode != 0:
        print(f"❌ clasp push failed:\n{push_res.stderr or push_res.stdout}")
        sys.exit(push_res.returncode)
    if push_res.stdout.strip():
        print(push_res.stdout.strip())

    # 2. Clasp Deploy to pinned deployment ID
    desc = (
        args.description.strip()
        or f"Automated outreach deployment: {datetime.now(UTC).strftime('%Y-%m-%d %H:%M UTC')}"
    )
    print(f"📦 Redeploying outreach deployment {deployment_id} with description: '{desc}'...")
    deploy_cmd = build_clasp_cmd(["deploy", "-i", deployment_id, "-d", desc])
    deploy_res = subprocess.run(deploy_cmd, cwd=ROOT_DIR, capture_output=True, text=True)
    if deploy_res.returncode != 0:
        print(f"❌ clasp deploy failed:\n{deploy_res.stderr or deploy_res.stdout}")
        sys.exit(deploy_res.returncode)
    if deploy_res.stdout.strip():
        print(deploy_res.stdout.strip())

    # 3. Live /exec smoke test
    print(f"🔍 Verifying live Outreach Web App endpoint at {webapp_url}...")
    healthy, msg = verify_outreach_webapp(webapp_url, api_token)
    if not healthy:
        print(f"❌ Live Outreach Web App smoke test failed: {msg}")
        sys.exit(1)
    print(f"✅ {msg}")

    print("🎉 Outreach Google Apps Script deployed and verified successfully via clasp!\n")


if __name__ == "__main__":
    main()

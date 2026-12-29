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
import functools
import os
import re
import sys
import urllib.request  # noqa: F401

try:
    from scripts.clasp_deploy_utils import (
        CLASP_VERSION as CLASP_VERSION,
        DEFAULT_DEPLOY_WORKFLOW as DEFAULT_DEPLOY_WORKFLOW,
        ZERO_SHA as ZERO_SHA,
        build_clasp_cmd as build_clasp_cmd,
        cleanup_head_snapshot as cleanup_head_snapshot,
        detect_target_changes as _detect_target_changes,
        fetch_last_successful_deploy_sha as _fetch_last_successful_deploy_sha,
        is_commit_reachable as is_commit_reachable,
        restore_clasp_head as restore_clasp_head,
        rollback_clasp_deployment as rollback_clasp_deployment,
        run_clasp_push_and_deploy as run_clasp_push_and_deploy,
        run_detect_changes_cli as _run_detect_changes_cli,
        validate_appsscript_manifest as _validate_appsscript_manifest,
        validate_clasp_config as _validate_clasp_config,
    )
    from scripts.gas_http_client import (
        DEFAULT_INITIAL_BACKOFF_SECONDS,
        DEFAULT_MAX_BACKOFF_SECONDS,
        DEFAULT_MAX_RETRIES,
        DEFAULT_MAX_TOTAL_BACKOFF_SECONDS,
        GasHttpError,
        post_gas_json,
    )
except ImportError:
    from clasp_deploy_utils import (
        CLASP_VERSION as CLASP_VERSION,
        DEFAULT_DEPLOY_WORKFLOW as DEFAULT_DEPLOY_WORKFLOW,
        ZERO_SHA as ZERO_SHA,
        build_clasp_cmd as build_clasp_cmd,
        cleanup_head_snapshot as cleanup_head_snapshot,
        detect_target_changes as _detect_target_changes,
        fetch_last_successful_deploy_sha as _fetch_last_successful_deploy_sha,
        is_commit_reachable as is_commit_reachable,
        restore_clasp_head as restore_clasp_head,
        rollback_clasp_deployment as rollback_clasp_deployment,
        run_clasp_push_and_deploy as run_clasp_push_and_deploy,
        run_detect_changes_cli as _run_detect_changes_cli,
        validate_appsscript_manifest as _validate_appsscript_manifest,
        validate_clasp_config as _validate_clasp_config,
    )
    from gas_http_client import (
        DEFAULT_INITIAL_BACKOFF_SECONDS,
        DEFAULT_MAX_BACKOFF_SECONDS,
        DEFAULT_MAX_RETRIES,
        DEFAULT_MAX_TOTAL_BACKOFF_SECONDS,
        GasHttpError,
        post_gas_json,
    )

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTREACH_DIR = os.path.join(ROOT_DIR, "gas_outreach")
ROOT_CLASP_JSON = os.path.join(ROOT_DIR, ".clasp.json")
APPSSCRIPT_JSON = os.path.join(OUTREACH_DIR, "appsscript.json")
OUTREACH_CODE_JS = os.path.join(OUTREACH_DIR, "Code.js")

EXPECTED_SCRIPT_ID = "1QgXgt2vedJ9zB_KXszSSKlRtM9qiOp9o-K9zqgZ3bGh05Jpw0x6lFlJt"
EXPECTED_ROOT_DIR = "gas_outreach"
REQUIRED_OAUTH_SCOPES = (
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/script.send_mail",
    "https://www.googleapis.com/auth/script.container.ui",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp",
    "https://www.googleapis.com/auth/userinfo.email",
)

OUTREACH_WATCHED_PATHS = (
    "gas_outreach/",
    ".clasp.json",
    ".claspignore",
    "scripts/deploy_gas_outreach.py",
    "scripts/reconcile_outreach_sheets.py",
    "scripts/clasp_deploy_utils.py",
    ".github/actions/deploy-clasp/action.yml",
    "outreach_english_leads.csv",
    "outreach_spanish_leads.csv",
    "outreach_portuguese_leads.csv",
)
DEPLOY_JOB_NAME = "Deploy Google Apps Script Outreach"
MISSING_SECRETS_MARKER_STEP = "Skip Outreach Apps Script deploy (missing secrets)"
USER_AGENT = "PlaymakerOutreachDeployDetector/1.0"
DEPLOYMENT_ID_ENV = "OUTREACH_DEPLOYMENT_ID"
WEBAPP_URL_ENV = "OUTREACH_WEBAPP_URL"
API_TOKEN_ENV = "OUTREACH_API_TOKEN"
WEBAPP_DEPLOYMENT_ID_RE = re.compile(r"/macros/s/([^/?#]+)/exec(?:\?|$)")


fetch_last_successful_deploy_sha = functools.partial(
    _fetch_last_successful_deploy_sha,
    user_agent=USER_AGENT,
    job_name=DEPLOY_JOB_NAME,
    blocked_skip_step_name=MISSING_SECRETS_MARKER_STEP,
)


def detect_outreach_changes(
    event_name: str,
    current_sha: str = "",
    before_sha: str = "",
    dispatch_deploy_outreach: str = "",
    **kwargs,
) -> tuple[bool, list[str], str]:
    """Determine whether Outreach Apps Script deployment should run for the given CI event."""
    kwargs.setdefault("repo_dir", ROOT_DIR)
    kwargs.setdefault("job_name", DEPLOY_JOB_NAME)
    kwargs.setdefault("user_agent", USER_AGENT)
    kwargs.setdefault("blocked_skip_step_name", MISSING_SECRETS_MARKER_STEP)
    return _detect_target_changes(
        event_name=event_name,
        watched_paths=OUTREACH_WATCHED_PATHS,
        current_sha=current_sha,
        before_sha=before_sha,
        dispatch_flag=dispatch_deploy_outreach,
        **kwargs,
    )


def run_detect_changes_cli(repo_dir: str = ROOT_DIR) -> int:
    """Evaluate Outreach Apps Script deploy necessity from CI environment variables."""
    return _run_detect_changes_cli(
        watched_paths=OUTREACH_WATCHED_PATHS,
        dispatch_env_var="DISPATCH_DEPLOY_GAS_OUTREACH",
        output_key="deploy_gas_outreach",
        target_label="Outreach Apps Script",
        user_agent=USER_AGENT,
        repo_dir=repo_dir,
        job_name=DEPLOY_JOB_NAME,
        auto_detect_env_var="DISPATCH_AUTO_DETECT_GAS",
        blocked_skip_step_name=MISSING_SECRETS_MARKER_STEP,
    )


def validate_clasp_config(clasp_json_path: str = ROOT_CLASP_JSON) -> dict:
    """Ensure root .clasp.json exists and targets the Outreach Apps Script project."""
    return _validate_clasp_config(
        clasp_json_path,
        expected_script_id=EXPECTED_SCRIPT_ID,
        expected_root_dir=EXPECTED_ROOT_DIR,
        project_label="Outreach",
        missing_label="Root .clasp.json",
    )


def validate_appsscript_manifest(appsscript_json_path: str = APPSSCRIPT_JSON) -> dict:
    """Ensure gas_outreach/appsscript.json exists, parses cleanly, and declares required scopes."""
    return _validate_appsscript_manifest(
        appsscript_json_path,
        required_oauth_scopes=REQUIRED_OAUTH_SCOPES,
        missing_label="gas_outreach/appsscript.json",
    )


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


def verify_outreach_webapp(
    url: str,
    api_token: str,
    timeout: int = 20,
    *,
    max_retries: int = DEFAULT_MAX_RETRIES,
    initial_backoff_seconds: float = DEFAULT_INITIAL_BACKOFF_SECONDS,
    max_backoff_seconds: float = DEFAULT_MAX_BACKOFF_SECONDS,
    max_total_backoff_seconds: float = DEFAULT_MAX_TOTAL_BACKOFF_SECONDS,
) -> tuple[bool, str]:
    """Verify the deployed Outreach Web App responds with status='ok' to list_existing_domains."""
    target_url = (url or "").strip()
    token = (api_token or "").strip()
    if not target_url:
        return False, f"Missing Outreach Web App URL ({WEBAPP_URL_ENV})."
    if not token:
        return False, f"Missing Outreach API token ({API_TOKEN_ENV})."

    try:
        parsed = post_gas_json(
            target_url,
            {"action": "list_existing_domains", "token": token},
            expected_statuses=("ok",),
            timeout=timeout,
            headers={"User-Agent": "PlaymakerOutreachDeployVerifier/1.0"},
            max_retries=max_retries,
            initial_backoff_seconds=initial_backoff_seconds,
            max_backoff_seconds=max_backoff_seconds,
            max_total_backoff_seconds=max_total_backoff_seconds,
            context_label="Outreach Web App smoke test",
        )
    except GasHttpError as exc:
        return False, f"Outreach Web App smoke test failed: {exc}"

    domains = parsed.get("domains")
    emails = parsed.get("emails")
    domain_count = len(domains) if isinstance(domains, list) else 0
    email_count = len(emails) if isinstance(emails, list) else 0
    return (
        True,
        "Live Outreach Web App smoke test verified "
        f"(HTTP 200, domains={domain_count}, emails={email_count})!",
    )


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
        "--allow-version-limit-override",
        action="store_true",
        help="Allow deploying even when the Apps Script project reaches the version block threshold",
    )
    parser.add_argument(
        "--prune-stale-deployments",
        action="store_true",
        help="Undeploy stale non-HEAD, non-pinned deployments before pushing",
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

    # 1. Inspect, 2. Clasp Push, & 3. Clasp Deploy to pinned deployment ID
    deploy_meta = run_clasp_push_and_deploy(
        cwd=ROOT_DIR,
        deployment_id=deployment_id,
        description=args.description,
        default_description_prefix="Automated outreach deployment",
        push_label="Running clasp push -f from repository root...",
        deploy_label="outreach deployment",
        allow_version_limit_override=args.allow_version_limit_override,
        prune_stale=args.prune_stale_deployments,
    )

    # 4. Live /exec smoke test
    head_snapshot_dir = (
        deploy_meta.get("head_snapshot_dir") if isinstance(deploy_meta, dict) else None
    )
    try:
        print(f"🔍 Verifying live Outreach Web App endpoint at {webapp_url}...")
        healthy, msg = verify_outreach_webapp(webapp_url, api_token)
        if not healthy:
            print(f"❌ Live Outreach Web App smoke test failed: {msg}")
            prior_version = (
                deploy_meta.get("prior_version") if isinstance(deploy_meta, dict) else None
            )
            if prior_version is not None:
                rollback_clasp_deployment(
                    cwd=ROOT_DIR,
                    deployment_id=deployment_id,
                    prior_version=prior_version,
                    reason="outreach smoke test failed",
                    deploy_label="outreach deployment",
                    head_snapshot_dir=head_snapshot_dir,
                )
            else:
                if head_snapshot_dir:
                    restore_clasp_head(
                        snapshot_dir=head_snapshot_dir,
                        deploy_label="outreach deployment",
                    )
                print(
                    "⚠️ Skipping automatic rollback of pinned deployment: "
                    "no prior version was recorded for this deployment."
                )
            sys.exit(1)
        print(f"✅ {msg}")
    finally:
        cleanup_head_snapshot(head_snapshot_dir)

    print("🎉 Outreach Google Apps Script deployed and verified successfully via clasp!\n")


if __name__ == "__main__":
    main()

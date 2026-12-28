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
import functools
import os
import shutil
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
        get_gas_health,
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
        get_gas_health,
    )

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAS_DIR = os.path.join(ROOT_DIR, "gas")
SRC_JS = os.path.join(ROOT_DIR, "google-apps-script.js")
DEST_JS = os.path.join(GAS_DIR, "Code.js")
APPSSCRIPT_JSON = os.path.join(GAS_DIR, "appsscript.json")

EXPECTED_SCRIPT_ID = "1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7"
EXPECTED_ROOT_DIR = "."
REQUIRED_OAUTH_SCOPES = (
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp",
)
DEPLOYMENT_ID = "AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA"
WEB_APP_URL = f"https://script.google.com/macros/s/{DEPLOYMENT_ID}/exec"

GAS_WATCHED_PATHS = (
    "google-apps-script.js",
    "gas/",
    "gas/.claspignore",
    "scripts/deploy_gas.py",
    "scripts/clasp_deploy_utils.py",
    ".github/actions/deploy-clasp/action.yml",
)
DEPLOY_JOB_NAME = "Deploy Google Apps Script Backend"
USER_AGENT = "PlaymakerDeployDetector/1.0"


fetch_last_successful_deploy_sha = functools.partial(
    _fetch_last_successful_deploy_sha,
    user_agent=USER_AGENT,
    job_name=DEPLOY_JOB_NAME,
)


def detect_gas_changes(
    event_name: str,
    current_sha: str = "",
    before_sha: str = "",
    dispatch_deploy_gas: str = "",
    **kwargs,
) -> tuple[bool, list[str], str]:
    """Determine whether Apps Script deployment should run for the given CI event."""
    kwargs.setdefault("repo_dir", ROOT_DIR)
    kwargs.setdefault("job_name", DEPLOY_JOB_NAME)
    kwargs.setdefault("user_agent", USER_AGENT)
    return _detect_target_changes(
        event_name=event_name,
        watched_paths=GAS_WATCHED_PATHS,
        current_sha=current_sha,
        before_sha=before_sha,
        dispatch_flag=dispatch_deploy_gas,
        **kwargs,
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
        job_name=DEPLOY_JOB_NAME,
        auto_detect_env_var="DISPATCH_AUTO_DETECT_GAS",
    )


def validate_clasp_config(clasp_json_path: str) -> dict:
    """Ensure gas/.clasp.json exists and targets the Playmaker Apps Script project."""
    return _validate_clasp_config(
        clasp_json_path,
        expected_script_id=EXPECTED_SCRIPT_ID,
        expected_root_dir=EXPECTED_ROOT_DIR,
        project_label="Playmaker",
        missing_label="gas/.clasp.json",
    )


def validate_appsscript_manifest(appsscript_json_path: str = APPSSCRIPT_JSON) -> dict:
    """Ensure gas/appsscript.json exists, parses cleanly, and declares required scopes."""
    return _validate_appsscript_manifest(
        appsscript_json_path,
        required_oauth_scopes=REQUIRED_OAUTH_SCOPES,
        missing_label="gas/appsscript.json",
    )


def verify_web_app_health(
    url=WEB_APP_URL,
    timeout=15,
    *,
    max_retries=DEFAULT_MAX_RETRIES,
    initial_backoff_seconds=DEFAULT_INITIAL_BACKOFF_SECONDS,
    max_backoff_seconds=DEFAULT_MAX_BACKOFF_SECONDS,
    max_total_backoff_seconds=DEFAULT_MAX_TOTAL_BACKOFF_SECONDS,
):
    """Verify the deployed Apps Script Web App returns HTTP 200 with expected content."""
    try:
        status, _body = get_gas_health(
            url,
            expected_markers=("FootyArcade", "functionNames"),
            timeout=timeout,
            headers={"User-Agent": "PlaymakerDeployVerifier/1.0"},
            max_retries=max_retries,
            initial_backoff_seconds=initial_backoff_seconds,
            max_backoff_seconds=max_backoff_seconds,
            max_total_backoff_seconds=max_total_backoff_seconds,
            context_label="Playmaker Web App health check",
        )
        return True, f"Live Web App health check verified (HTTP {status})!"
    except GasHttpError as exc:
        return False, f"Health check failed: {exc}"


def main(argv=None):
    parser = argparse.ArgumentParser(description="Deploy Playmaker Apps Script via clasp")
    parser.add_argument("-d", "--description", default="", help="Deployment description")
    parser.add_argument(
        "--dry-run", action="store_true", help="Validate without pushing or deploying"
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Exit non-zero (and roll back) when the post-deploy HTTP health check fails",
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

    clasp_json = os.path.join(GAS_DIR, ".clasp.json")
    appsscript_json = os.path.join(GAS_DIR, "appsscript.json")

    try:
        try:
            validate_clasp_config(clasp_json)
            validate_appsscript_manifest(appsscript_json)
        except Exception as exc:
            print(f"❌ Error: {exc}")
            sys.exit(1)

        # Sync google-apps-script.js to gas/Code.js
        print(f"📋 Syncing {os.path.basename(SRC_JS)} -> gas/Code.js...")
        shutil.copy2(SRC_JS, DEST_JS)

        if args.dry_run:
            print(
                "✅ [Dry Run] gas/Code.js synchronized, clasp configs verified. Skipping remote push/deploy."
            )
            sys.exit(0)

        # 1. Inspect, 2. Clasp Push, & 3. Clasp Deploy to fixed deployment ID
        deploy_meta = run_clasp_push_and_deploy(
            cwd=GAS_DIR,
            deployment_id=DEPLOYMENT_ID,
            description=args.description,
            allow_version_limit_override=args.allow_version_limit_override,
            prune_stale=args.prune_stale_deployments,
        )
    finally:
        if os.path.exists(DEST_JS):
            os.remove(DEST_JS)

    # 4. Health check
    head_snapshot_dir = (
        deploy_meta.get("head_snapshot_dir") if isinstance(deploy_meta, dict) else None
    )
    try:
        print(f"🔍 Verifying live Web App health at {WEB_APP_URL}...")
        healthy, msg = verify_web_app_health(WEB_APP_URL)
        if healthy:
            print(f"✅ {msg}")
        elif args.strict:
            print(f"❌ Strict health check failed: {msg}")
            prior_version = (
                deploy_meta.get("prior_version") if isinstance(deploy_meta, dict) else None
            )
            if prior_version is not None:
                rollback_clasp_deployment(
                    cwd=GAS_DIR,
                    deployment_id=DEPLOYMENT_ID,
                    prior_version=prior_version,
                    reason="backend strict health check failed",
                    deploy_label="Playmaker deployment",
                    head_snapshot_dir=head_snapshot_dir,
                )
            else:
                if head_snapshot_dir:
                    restore_clasp_head(
                        snapshot_dir=head_snapshot_dir,
                        deploy_label="Playmaker deployment",
                    )
                print(
                    "⚠️ Skipping automatic rollback of pinned deployment: "
                    "no prior version was recorded for this deployment."
                )
            sys.exit(1)
        else:
            print(f"⚠️ {msg} (non-fatal; pass --strict to fail on health check errors)")
    finally:
        cleanup_head_snapshot(head_snapshot_dir)

    print("🎉 Google Apps Script deployed successfully via clasp!\n")


if __name__ == "__main__":
    main()

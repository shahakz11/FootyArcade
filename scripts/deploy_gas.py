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

import sys
import os
import json
import shutil
import subprocess
import argparse
import urllib.request
from datetime import datetime, timezone

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAS_DIR = os.path.join(ROOT_DIR, "gas")
SRC_JS = os.path.join(ROOT_DIR, "google-apps-script.js")
DEST_JS = os.path.join(GAS_DIR, "Code.js")

CLASP_VERSION = "3.4.1"
EXPECTED_SCRIPT_ID = "1spPqr-OJaBXN_Mf8wUsep5u-acjvt_eUTIe-bptdNZvGsN9e29Xd0cq7"
DEPLOYMENT_ID = "AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA"
WEB_APP_URL = f"https://script.google.com/macros/s/{DEPLOYMENT_ID}/exec"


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
    args = parser.parse_args(argv)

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
        or f"Automated deployment: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}"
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

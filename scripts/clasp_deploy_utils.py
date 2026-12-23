#!/usr/bin/env python3
"""
scripts/clasp_deploy_utils.py — Shared Clasp & CI Change-Detection Helpers
==========================================================================
Shared constants and helper functions used by both `scripts/deploy_gas.py`
(Playmaker backend) and `scripts/deploy_gas_outreach.py` (Outreach project).
"""

import json
import os
import subprocess
import urllib.parse
import urllib.request

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLASP_VERSION = "3.4.1"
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
    user_agent: str = "PlaymakerDeployDetector/1.0",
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
        "User-Agent": user_agent,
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
    user_agent: str = "PlaymakerDeployDetector/1.0",
) -> tuple[str | None, str]:
    """Resolve the best reachable diff base commit for a push event."""
    api_sha = fetch_last_successful_deploy_sha(
        repo=repo,
        token=token,
        branch=branch,
        workflow=workflow,
        current_run_id=current_run_id,
        user_agent=user_agent,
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


def list_changed_paths(
    current_sha: str,
    watched_paths: tuple[str, ...],
    base_sha: str | None = None,
    repo_dir: str = ROOT_DIR,
) -> list[str]:
    """Return watched paths modified between base_sha and current_sha."""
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


def detect_target_changes(
    event_name: str,
    watched_paths: tuple[str, ...],
    current_sha: str = "",
    before_sha: str = "",
    dispatch_flag: str = "",
    repo: str = "",
    token: str = "",
    branch: str = "main",
    current_run_id: str = "",
    repo_dir: str = ROOT_DIR,
    user_agent: str = "PlaymakerDeployDetector/1.0",
) -> tuple[bool, list[str], str]:
    """Determine whether an Apps Script deployment should run for the given CI event."""
    if event_name == "workflow_dispatch":
        return dispatch_flag.strip().lower() == "true", [], "workflow_dispatch"

    if event_name in ("push", "schedule"):
        base_sha, source = resolve_push_base_sha(
            current_sha=current_sha,
            before_sha=before_sha,
            repo=repo,
            token=token,
            branch=branch,
            current_run_id=current_run_id,
            repo_dir=repo_dir,
            user_agent=user_agent,
        )
        changed_files = list_changed_paths(
            current_sha=current_sha,
            watched_paths=watched_paths,
            base_sha=base_sha,
            repo_dir=repo_dir,
        )
        return bool(changed_files), changed_files, source

    return False, [], event_name or "other"


def run_detect_changes_cli(
    watched_paths: tuple[str, ...],
    dispatch_env_var: str,
    output_key: str,
    target_label: str,
    user_agent: str = "PlaymakerDeployDetector/1.0",
    repo_dir: str = ROOT_DIR,
) -> int:
    """Evaluate Apps Script deploy necessity from CI environment variables."""
    event_name = os.environ.get("EVENT_NAME", "").strip()
    before_sha = os.environ.get("BEFORE_SHA", "").strip()
    current_sha = os.environ.get("CURRENT_SHA", "").strip() or "HEAD"
    dispatch_flag = os.environ.get(dispatch_env_var, "").strip()
    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    branch = os.environ.get("GITHUB_REF_NAME", "").strip() or "main"
    current_run_id = os.environ.get("GITHUB_RUN_ID", "").strip()
    github_output = os.environ.get("GITHUB_OUTPUT", "").strip()

    should_deploy, changed_files, source = detect_target_changes(
        event_name=event_name,
        watched_paths=watched_paths,
        current_sha=current_sha,
        before_sha=before_sha,
        dispatch_flag=dispatch_flag,
        repo=repo,
        token=token,
        branch=branch,
        current_run_id=current_run_id,
        repo_dir=repo_dir,
        user_agent=user_agent,
    )

    if changed_files:
        print(f"Detected {target_label} changes (source={source}):")
        for path in changed_files:
            print(path)

    deploy_val = "true" if should_deploy else "false"
    if github_output:
        with open(github_output, "a", encoding="utf-8") as fh:
            fh.write(f"{output_key}={deploy_val}\n")

    print(f"Computed {output_key}={deploy_val} (event={event_name}, source={source})")
    return 0


def build_clasp_cmd(clasp_args, root_dir=ROOT_DIR):
    """Build a non-interactive, version-pinned clasp command."""
    bin_name = "clasp.cmd" if os.name == "nt" else "clasp"
    local_clasp = os.path.join(root_dir, "node_modules", ".bin", bin_name)
    if os.path.isfile(local_clasp):
        return [local_clasp, *clasp_args]
    return ["npx", "--yes", f"@google/clasp@{CLASP_VERSION}", *clasp_args]

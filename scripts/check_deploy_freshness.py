#!/usr/bin/env python3
"""
scripts/check_deploy_freshness.py — Pre-Publish Firebase Hosting Freshness Guard
================================================================================
Prevents an older `push` commit (for example, one that waited on `deploy_gas`)
from overwriting a newer commit that has already been published to Firebase
Hosting.

Behavior:
  - Non-`push` events (such as `workflow_dispatch`, including the 00:00 UTC
    daily rollover and manual deploys) ALWAYS return `should_deploy=true` so
    daily puzzles can be refreshed even when `HEAD` has not changed.
  - On `push` events, queries recent successful runs of `deploy.yml` on the
    target branch via the GitHub Actions API (excluding the current run) and
    inspects the `Deploy to Firebase Hosting` job. If any run already
    published a commit `deployed_sha` where `current_sha` is a strict ancestor
    (`current_sha != deployed_sha` and `git merge-base --is-ancestor`), emits
    `should_deploy=false` so the stale push skips Firebase Hosting publishing.
  - Fails open (`should_deploy=true` with a warning) if the GitHub Actions API
    is unavailable or the deployed commit is not reachable locally, so
    transient API outages never block production deploys.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import urllib.parse

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from scripts.clasp_deploy_utils import (
    ALLOWED_DEPLOY_EVENTS,
    DEFAULT_DEPLOY_WORKFLOW,
    MAX_WORKFLOW_RUN_PAGES,
    MAX_WORKFLOW_RUNS_TO_INSPECT,
    WORKFLOW_RUNS_PER_PAGE,
    ZERO_SHA,
    _github_api_get_json,
    is_commit_reachable,
)

HOSTING_DEPLOY_JOB_NAME = "Deploy to Firebase Hosting"
HOSTING_DEPLOY_STEP_NAME = "Deploy to Firebase Hosting"


def is_strict_ancestor(older_sha: str, newer_sha: str, repo_dir: str = ROOT_DIR) -> bool:
    """Return True when ``older_sha`` is a strict ancestor of ``newer_sha``."""
    older = (older_sha or "").strip()
    newer = (newer_sha or "").strip()
    if not older or not newer or older == ZERO_SHA or newer == ZERO_SHA or older == newer:
        return False
    if not is_commit_reachable(older, repo_dir=repo_dir) or not is_commit_reachable(
        newer, repo_dir=repo_dir
    ):
        return False
    res = subprocess.run(
        ["git", "merge-base", "--is-ancestor", older, newer],
        cwd=repo_dir,
        capture_output=True,
        text=True,
    )
    return res.returncode == 0


def _job_published_hosting(
    job: dict,
    *,
    job_name: str = HOSTING_DEPLOY_JOB_NAME,
    step_name: str = HOSTING_DEPLOY_STEP_NAME,
) -> bool:
    """Return True when a Jobs API entry actually published to Firebase Hosting."""
    if (job.get("name") or "").strip() != job_name:
        return False
    if job.get("conclusion") != "success":
        return False
    steps = job.get("steps")
    if isinstance(steps, list) and steps:
        matching_steps = [s for s in steps if (s.get("name") or "").strip() == step_name]
        if matching_steps:
            return any(s.get("conclusion") == "success" for s in matching_steps)
    return True


def list_recent_published_hosting_shas(
    repo: str,
    token: str = "",
    branch: str = "main",
    workflow: str = DEFAULT_DEPLOY_WORKFLOW,
    current_run_id: str = "",
    api_url: str = "https://api.github.com",
    timeout: int = 15,
    user_agent: str = "PlaymakerDeployFreshnessGuard/1.0",
    max_runs: int = MAX_WORKFLOW_RUNS_TO_INSPECT,
    max_pages: int = MAX_WORKFLOW_RUN_PAGES,
) -> tuple[list[str], str]:
    """Return recent commit SHAs that actually published to Firebase Hosting."""
    if not repo:
        return [], "not_found"

    bounded_runs = max(1, min(int(max_runs), MAX_WORKFLOW_RUNS_TO_INSPECT))
    bounded_pages = max(1, min(int(max_pages), MAX_WORKFLOW_RUN_PAGES))
    per_page = max(bounded_runs, WORKFLOW_RUNS_PER_PAGE)
    base_api_url = api_url.rstrip("/")

    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": user_agent,
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"

    inspected_runs = 0
    published_shas: list[str] = []

    for page in range(1, bounded_pages + 1):
        query = urllib.parse.urlencode(
            {
                "branch": branch or "main",
                "status": "success",
                "per_page": per_page,
                "page": page,
            }
        )
        url = f"{base_api_url}/repos/{repo}/actions/workflows/{workflow}/runs?{query}"
        payload = _github_api_get_json(url, headers=headers, timeout=timeout)
        if not isinstance(payload, dict):
            return published_shas, "api_error"

        workflow_runs = payload.get("workflow_runs", [])
        if not isinstance(workflow_runs, list):
            return published_shas, "api_error"
        if not workflow_runs:
            break

        for run in workflow_runs:
            run_id = run.get("id")
            if current_run_id and str(run_id or "") == str(current_run_id):
                continue
            run_event = (run.get("event") or "").strip()
            if run_event and run_event not in ALLOWED_DEPLOY_EVENTS:
                continue
            if run.get("conclusion") != "success":
                continue
            head_sha = (run.get("head_sha") or "").strip()
            if not head_sha or head_sha == ZERO_SHA or not run_id:
                continue

            if inspected_runs >= bounded_runs:
                break
            inspected_runs += 1

            jobs_url = f"{base_api_url}/repos/{repo}/actions/runs/{run_id}/jobs?per_page=100"
            jobs_payload = _github_api_get_json(jobs_url, headers=headers, timeout=timeout)
            if not isinstance(jobs_payload, dict):
                return published_shas, "api_error"

            jobs = jobs_payload.get("jobs", [])
            if any(_job_published_hosting(job) for job in jobs if isinstance(job, dict)):
                if head_sha not in published_shas:
                    published_shas.append(head_sha)

        if inspected_runs >= bounded_runs or len(workflow_runs) < per_page:
            break

    return published_shas, ("found" if published_shas else "not_found")


def check_hosting_deploy_freshness(
    *,
    event_name: str,
    current_sha: str,
    repo: str = "",
    token: str = "",
    branch: str = "main",
    workflow: str = DEFAULT_DEPLOY_WORKFLOW,
    current_run_id: str = "",
    repo_dir: str = ROOT_DIR,
    api_url: str = "https://api.github.com",
    timeout: int = 15,
) -> tuple[bool, str, str]:
    """Decide whether Firebase Hosting should publish for ``current_sha``.

    Returns ``(should_deploy, reason, newer_deployed_sha)``.
    """
    normalized_event = (event_name or "").strip()
    if normalized_event != "push":
        return True, "event_always_deploys", ""

    sha = (current_sha or "").strip()
    if not sha or sha == ZERO_SHA:
        return True, "missing_current_sha", ""

    published_shas, status = list_recent_published_hosting_shas(
        repo=repo,
        token=token,
        branch=branch,
        workflow=workflow,
        current_run_id=current_run_id,
        api_url=api_url,
        timeout=timeout,
    )
    for deployed_sha in published_shas:
        if is_strict_ancestor(sha, deployed_sha, repo_dir=repo_dir):
            return False, "superseded_by_newer_deploy", deployed_sha

    if status == "api_error":
        return True, "api_error_fail_open", ""
    return True, "fresh_commit", ""


def _write_github_outputs(outputs: dict[str, str], github_output_path: str | None = None) -> None:
    target = (
        github_output_path if github_output_path is not None else os.environ.get("GITHUB_OUTPUT")
    )
    if not target:
        return
    with open(target, "a", encoding="utf-8") as fh:
        for key, value in outputs.items():
            fh.write(f"{key}={value}\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Check whether the current commit is fresh enough to publish to Firebase Hosting."
    )
    parser.add_argument(
        "--event-name",
        default=os.environ.get("EVENT_NAME", ""),
        help="GitHub Actions event name (default: $EVENT_NAME)",
    )
    parser.add_argument(
        "--current-sha",
        default=os.environ.get("CURRENT_SHA", ""),
        help="Commit SHA being deployed (default: $CURRENT_SHA)",
    )
    parser.add_argument(
        "--repo",
        default=os.environ.get("GITHUB_REPOSITORY", ""),
        help="GitHub repository in owner/repo format (default: $GITHUB_REPOSITORY)",
    )
    parser.add_argument(
        "--branch",
        default=os.environ.get("GITHUB_REF_NAME", "main") or "main",
        help="Target branch name (default: $GITHUB_REF_NAME or main)",
    )
    parser.add_argument(
        "--run-id",
        default=os.environ.get("GITHUB_RUN_ID", ""),
        help="Current workflow run ID to exclude (default: $GITHUB_RUN_ID)",
    )
    parser.add_argument(
        "--repo-dir",
        default=ROOT_DIR,
        help="Path to the git repository checkout (default: repo root)",
    )
    args = parser.parse_args(argv)

    should_deploy, reason, newer_sha = check_hosting_deploy_freshness(
        event_name=args.event_name,
        current_sha=args.current_sha,
        repo=args.repo,
        token=os.environ.get("GITHUB_TOKEN", ""),
        branch=args.branch,
        current_run_id=args.run_id,
        repo_dir=args.repo_dir,
    )

    _write_github_outputs(
        {
            "should_deploy": "true" if should_deploy else "false",
            "reason": reason,
            "newer_deployed_sha": newer_sha,
        }
    )

    if should_deploy:
        print(
            f"✅ Firebase Hosting freshness check passed "
            f"(event={args.event_name or 'unknown'}, sha={args.current_sha[:12] or 'unknown'}, reason={reason})."
        )
    else:
        print(
            f"::notice::Skipping Firebase Hosting deploy for push commit {args.current_sha[:12]}: "
            f"newer commit {newer_sha[:12]} was already deployed to Firebase Hosting."
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())

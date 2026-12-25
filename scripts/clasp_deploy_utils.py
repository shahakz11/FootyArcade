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
import sys
import urllib.parse
import urllib.request
from datetime import UTC, datetime

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLASP_VERSION = "3.4.1"
ZERO_SHA = "0000000000000000000000000000000000000000"
DEFAULT_DEPLOY_WORKFLOW = "deploy.yml"
MAX_WORKFLOW_RUNS_TO_INSPECT = 10
WORKFLOW_RUNS_PER_PAGE = 30
MAX_WORKFLOW_RUN_PAGES = 5
ALLOWED_DEPLOY_EVENTS = frozenset({"push", "schedule", "workflow_dispatch"})
DETECT_CHANGES_JOB_NAME = "Detect Apps Script Changes & Validate GAS Config"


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


def _github_api_get_json(url: str, headers: dict[str, str], timeout: int) -> dict | None:
    """Perform a GET request against the GitHub Actions API and decode JSON."""
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = resp.status if hasattr(resp, "status") else resp.getcode()
            if status != 200:
                print(
                    f"⚠️ GitHub Actions API returned HTTP {status}; falling back to local git base."
                )
                return None
            return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        print(f"⚠️ Failed to query GitHub Actions API ({exc}); falling back to local git base.")
        return None


def _has_blocked_skip_marker(
    jobs: list[dict],
    blocked_skip_step_name: str,
    detect_job_name: str = DETECT_CHANGES_JOB_NAME,
) -> bool:
    """Return True when the detect_changes job executed the blocked-skip marker step."""
    marker_step = (blocked_skip_step_name or "").strip()
    if not marker_step:
        return False
    detect_job_names = {detect_job_name, "detect_changes"}
    for job in jobs:
        if (job.get("name") or "").strip() not in detect_job_names:
            continue
        for step in job.get("steps") or []:
            if (step.get("name") or "").strip() == marker_step and step.get(
                "conclusion"
            ) == "success":
                return True
    return False


def _find_last_successful_deploy_sha(
    repo: str,
    token: str = "",
    branch: str = "main",
    workflow: str = DEFAULT_DEPLOY_WORKFLOW,
    current_run_id: str = "",
    api_url: str = "https://api.github.com",
    timeout: int = 15,
    user_agent: str = "PlaymakerDeployDetector/1.0",
    job_name: str = "",
    max_runs: int = MAX_WORKFLOW_RUNS_TO_INSPECT,
    allow_skipped: bool = True,
    blocked_skip_step_name: str = "",
    max_pages: int = MAX_WORKFLOW_RUN_PAGES,
) -> tuple[str | None, str]:
    """Query GitHub Actions API for the most recent successful deploy commit and lookup status.

    Returns ``(head_sha, status)`` where ``status`` is one of:
    - ``"found"``: a valid deploy watermark SHA was located.
    - ``"lookback_exhausted"``: inspection reached ``bounded_runs`` successful runs without a valid watermark.
    - ``"blocked_without_watermark"``: blocked-skip runs were seen with no prior valid deploy.
    - ``"api_error"``: an HTTP or network error occurred querying the GitHub Actions API.
    - ``"not_found"``: ``repo`` is empty or no eligible deploy runs produced a watermark.
    """
    if not repo:
        return None, "not_found"

    target_job = (job_name or "").strip()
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
    saw_blocked_skip = False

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
            return None, "api_error"

        workflow_runs = payload.get("workflow_runs", [])
        if not isinstance(workflow_runs, list):
            return None, "api_error"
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
            if not head_sha or head_sha == ZERO_SHA:
                continue

            if not target_job:
                return head_sha, "found"

            if not run_id:
                continue
            if inspected_runs >= bounded_runs:
                break

            inspected_runs += 1
            jobs_url = f"{base_api_url}/repos/{repo}/actions/runs/{run_id}/jobs?per_page=100"
            jobs_payload = _github_api_get_json(jobs_url, headers=headers, timeout=timeout)
            if not isinstance(jobs_payload, dict):
                return None, "api_error"

            jobs = jobs_payload.get("jobs", [])
            skip_blocked = _has_blocked_skip_marker(jobs, blocked_skip_step_name)
            if skip_blocked:
                saw_blocked_skip = True
            for job in jobs:
                if (job.get("name") or "").strip() != target_job:
                    continue
                job_conclusion = job.get("conclusion")
                if job_conclusion == "success" or (
                    allow_skipped and not skip_blocked and job_conclusion == "skipped"
                ):
                    return head_sha, "found"

        if target_job and inspected_runs >= bounded_runs:
            break
        if len(workflow_runs) < per_page:
            break

    if target_job:
        if inspected_runs >= bounded_runs:
            return None, "lookback_exhausted"
        if saw_blocked_skip:
            return None, "blocked_without_watermark"
    return None, "not_found"


def fetch_last_successful_deploy_sha(
    repo: str,
    token: str = "",
    branch: str = "main",
    workflow: str = DEFAULT_DEPLOY_WORKFLOW,
    current_run_id: str = "",
    api_url: str = "https://api.github.com",
    timeout: int = 15,
    user_agent: str = "PlaymakerDeployDetector/1.0",
    job_name: str = "",
    max_runs: int = MAX_WORKFLOW_RUNS_TO_INSPECT,
    allow_skipped: bool = True,
    blocked_skip_step_name: str = "",
    max_pages: int = MAX_WORKFLOW_RUN_PAGES,
) -> str | None:
    """Query GitHub Actions API for the most recent successful deploy commit.

    Queries ``status=success`` workflow runs on ``branch`` with bounded pagination
    (up to ``MAX_WORKFLOW_RUN_PAGES`` pages) and filters to allowed deploy events
    (``push``, ``schedule``, and ``workflow_dispatch``), ignoring ``pull_request``,
    other non-deploy events, and non-success conclusions.

    When ``job_name`` is provided, inspect recent eligible successful deploy runs
    (bounded by ``max_runs``, capped at ``MAX_WORKFLOW_RUNS_TO_INSPECT``) via the
    Jobs API and return the latest ``head_sha`` where ``job_name`` concluded
    ``success``, or (when ``allow_skipped`` is ``True``) where ``job_name`` was
    ``skipped`` and ``detect_changes`` did not execute ``blocked_skip_step_name``.
    When ``allow_skipped`` is ``False``, only ``job_conclusion == "success"``
    advances the deployed watermark.
    """
    sha, _ = _find_last_successful_deploy_sha(
        repo=repo,
        token=token,
        branch=branch,
        workflow=workflow,
        current_run_id=current_run_id,
        api_url=api_url,
        timeout=timeout,
        user_agent=user_agent,
        job_name=job_name,
        max_runs=max_runs,
        allow_skipped=allow_skipped,
        blocked_skip_step_name=blocked_skip_step_name,
        max_pages=max_pages,
    )
    return sha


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
    job_name: str = "",
    allow_skipped: bool = True,
    blocked_skip_step_name: str = "",
) -> tuple[str | None, str]:
    """Resolve the best reachable diff base commit for a push event."""
    api_sha, api_status = _find_last_successful_deploy_sha(
        repo=repo,
        token=token,
        branch=branch,
        workflow=workflow,
        current_run_id=current_run_id,
        user_agent=user_agent,
        job_name=job_name,
        allow_skipped=allow_skipped,
        blocked_skip_step_name=blocked_skip_step_name,
    )
    if api_status in ("lookback_exhausted", "blocked_without_watermark"):
        print(
            f"⚠️ Deploy watermark unresolved ({api_status}); "
            "failing closed so pending changes remain marked for deploy."
        )
        return None, "watermark_lookback_exhausted"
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
    job_name: str = "",
    allow_skipped: bool = True,
    auto_detect_gas: str = "",
    blocked_skip_step_name: str = "",
) -> tuple[bool, list[str], str]:
    """Determine whether an Apps Script deployment should run for the given CI event."""
    if event_name == "workflow_dispatch":
        if str(dispatch_flag).strip().lower() == "true":
            return True, [], "workflow_dispatch"
        if str(auto_detect_gas).strip().lower() != "true":
            return False, [], "workflow_dispatch"

    if event_name in ("push", "schedule", "workflow_dispatch"):
        base_sha, source = resolve_push_base_sha(
            current_sha=current_sha,
            before_sha=before_sha,
            repo=repo,
            token=token,
            branch=branch,
            current_run_id=current_run_id,
            repo_dir=repo_dir,
            user_agent=user_agent,
            job_name=job_name,
            allow_skipped=allow_skipped,
            blocked_skip_step_name=blocked_skip_step_name,
        )
        if source == "watermark_lookback_exhausted":
            return True, [], source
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
    job_name: str = "",
    allow_skipped: bool = True,
    auto_detect_env_var: str = "DISPATCH_AUTO_DETECT_GAS",
    blocked_skip_step_name: str = "",
) -> int:
    """Evaluate Apps Script deploy necessity from CI environment variables."""
    event_name = os.environ.get("EVENT_NAME", "").strip()
    before_sha = os.environ.get("BEFORE_SHA", "").strip()
    current_sha = os.environ.get("CURRENT_SHA", "").strip() or "HEAD"
    dispatch_flag = os.environ.get(dispatch_env_var, "").strip()
    auto_detect_gas = os.environ.get(auto_detect_env_var, "").strip()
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
        job_name=job_name,
        allow_skipped=allow_skipped,
        auto_detect_gas=auto_detect_gas,
        blocked_skip_step_name=blocked_skip_step_name,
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


def validate_clasp_config(
    clasp_json_path: str,
    expected_script_id: str,
    expected_root_dir: str | None = None,
    project_label: str = "",
    missing_label: str = ".clasp.json",
) -> dict:
    """Ensure a .clasp.json file exists and targets the expected Apps Script project."""
    if not os.path.exists(clasp_json_path):
        raise RuntimeError(f"{missing_label} missing at {clasp_json_path}!")
    with open(clasp_json_path, encoding="utf-8") as fh:
        config = json.load(fh)
    script_id = config.get("scriptId")
    if script_id != expected_script_id:
        label_prefix = f"{project_label} " if project_label else ""
        raise RuntimeError(
            f"Unexpected scriptId in {clasp_json_path}: {script_id!r} "
            f"(expected {label_prefix}scriptId {expected_script_id!r})"
        )
    if expected_root_dir is not None:
        root_dir = config.get("rootDir")
        if root_dir != expected_root_dir:
            raise RuntimeError(
                f"Unexpected rootDir in {clasp_json_path}: {root_dir!r} "
                f"(expected {expected_root_dir!r})"
            )
    return config


def run_clasp_push_and_deploy(
    cwd: str,
    deployment_id: str,
    description: str = "",
    default_description_prefix: str = "Automated deployment",
    push_label: str = "Running clasp push...",
    deploy_label: str = "deployment",
    root_dir: str = ROOT_DIR,
) -> str:
    """Push Apps Script sources via clasp and update the pinned Web App deployment."""
    print(f"📤 {push_label}")
    push_cmd = build_clasp_cmd(["push", "-f"], root_dir=root_dir)
    push_res = subprocess.run(push_cmd, cwd=cwd, capture_output=True, text=True)
    if push_res.returncode != 0:
        print(f"❌ clasp push failed:\n{push_res.stderr or push_res.stdout}")
        sys.exit(push_res.returncode)
    if push_res.stdout.strip():
        print(push_res.stdout.strip())

    desc = (
        description.strip()
        or f"{default_description_prefix}: {datetime.now(UTC).strftime('%Y-%m-%d %H:%M UTC')}"
    )
    print(f"📦 Redeploying {deploy_label} {deployment_id} with description: '{desc}'...")
    deploy_cmd = build_clasp_cmd(["deploy", "-i", deployment_id, "-d", desc], root_dir=root_dir)
    deploy_res = subprocess.run(deploy_cmd, cwd=cwd, capture_output=True, text=True)
    if deploy_res.returncode != 0:
        print(f"❌ clasp deploy failed:\n{deploy_res.stderr or deploy_res.stdout}")
        sys.exit(deploy_res.returncode)
    if deploy_res.stdout.strip():
        print(deploy_res.stdout.strip())
    return desc

#!/usr/bin/env python3
"""Universal CI failure, hosting staleness, and dirty-PR GitHub Issue watchdog.

Follows the deduplicated marker/auto-close pattern proven in
scripts/sync_branch_protection.py using only the Python standard library.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from typing import Any

try:
    from scripts.worker_drift import (
        WORKER_SPECS,
        evaluate_worker_drift,
        fetch_worker_health,
    )
except ImportError:
    from worker_drift import (  # type: ignore[no-redef]
        WORKER_SPECS,
        evaluate_worker_drift,
        fetch_worker_health,
    )

ISSUE_KEY_MARKER_PREFIX = "<!-- PLAYMAKER_ISSUE_KEY: "
ISSUE_KEY_MARKER_SUFFIX = " -->"
MANAGED_WATCHDOG_LABEL = "source:ci-watchdog"
TRUSTED_WATCHDOG_ACTORS = frozenset({"github-actions[bot]"})
TRUSTED_AUTHOR_ASSOCIATIONS = frozenset({"OWNER", "MEMBER", "COLLABORATOR"})

DEFAULT_LABELS: dict[str, tuple[str, str]] = {
    "source:ci-watchdog": ("1d76db", "Managed automatically by Playmaker Ops Watchdog"),
    "sev:p0-outage": ("b60205", "Production outage, stale deploy, or hard blocker"),
    "sev:p1-degraded": ("d93f0b", "Scheduled job failure or degraded operational pipeline"),
    "sev:p2-hygiene": ("006b75", "Data freshness SLA, maintenance, or operational hygiene alert"),
    "status:blocked-human": ("fbca04", "Requires manual secret, DNS, OAuth, or account action"),
    "domain:ci-ops": ("5319e7", "CI/CD workflows, deploy automation, and PR queue"),
    "domain:push-worker": ("5319e7", "Cloudflare Push Reminders Worker and D1"),
    "domain:ai-audits": ("5319e7", "AI VAR, puzzle audits, and override sync"),
    "domain:video-social": ("5319e7", "Shorts/Reels publishing, B-roll, and auto-replies"),
    "domain:outreach": ("5319e7", "Cold outreach discovery, attribution, and deliverability"),
    "domain:data-pipeline": ("5319e7", "Fixtures, transfer datasets, and stats ingestion"),
    "domain:hosting-edge": ("5319e7", "Live production canary, hosting edge, and ops cron worker"),
    "domain:data-integrity": (
        "5319e7",
        "Dataset freshness SLAs and football data integrity audits",
    ),
}

MONITORED_WORKFLOWS: tuple[dict[str, Any], ...] = (
    {
        "slug": "deploy-hosting",
        "name": "Deploy Playmaker to Firebase Hosting",
        "domain": "domain:ci-ops",
        "severity": "sev:p0-outage",
        "expected_max_age_hours": 30,
        "remediation": (
            "Inspect the failed CI Gate / Playwright / Hosting deploy job on `main` and "
            "restore green deploys before the next 00:00 UTC puzzle rollover."
        ),
    },
    {
        "slug": "deploy-push-worker",
        "name": "Deploy Push Reminders Worker (Cloudflare D1)",
        "domain": "domain:push-worker",
        "severity": "sev:p1-degraded",
        "blocked_human": True,
        "remediation": (
            "Verify `playmaker.best` authoritative DNS is active on Cloudflare (or resolve the "
            "custom domain route error `[code: 10082]`), then re-run the workflow."
        ),
    },
    {
        "slug": "daily-puzzle-ai-audit",
        "name": "Daily Puzzle AI Audit",
        "domain": "domain:ai-audits",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check Gemini quota (`AUDIT_GEMINI_API_KEY` / `GEMINI_API_KEY`) and the uploaded "
            "`puzzle-audit-reports-*` artifact."
        ),
    },
    {
        "slug": "league-pack-ai-audit",
        "name": "League Pack AI Audit",
        "domain": "domain:ai-audits",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check Gemini quota (`AUDIT_GEMINI_API_KEY` / `GEMINI_API_KEY`) and the uploaded "
            "`league-pack-audit-reports-*` artifact."
        ),
    },
    {
        "slug": "daily-shorts-reels",
        "name": "Daily Social Auto-Publisher (Carousels & Shorts)",
        "domain": "domain:video-social",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check YouTube/Instagram/TikTok credentials, FFmpeg/Remotion step logs, and "
            "`shorts_slot_ledger.json` on `automation-state`."
        ),
    },
    {
        "slug": "auto-reply-comments",
        "name": "Social Media Auto-Reply Bot (YouTube, Instagram & TikTok)",
        "domain": "domain:video-social",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check YouTube/Instagram/TikTok comment API credentials and auto-reply job logs."
        ),
    },
    {
        "slug": "daily-outreach-rollup",
        "name": "Daily Outreach Attribution Rollup",
        "domain": "domain:outreach",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check `OUTREACH_API_TOKEN`, `OUTREACH_WEBAPP_URL`, and `ADMIN_API_TOKEN` health."
        ),
    },
    {
        "slug": "weekly-outreach-discovery",
        "name": "Weekly Outreach Prospect Discovery",
        "domain": "domain:outreach",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Inspect discovery/verification logs and confirm live outreach endpoints respond."
        ),
    },
    {
        "slug": "weekly-fixtures-sync",
        "name": "Weekly Fixtures & Schedule Sync",
        "domain": "domain:data-pipeline",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check ESPN / Football-Data.org responses and `sync_fixtures_calendar.py` logs."
        ),
    },
    {
        "slug": "fetch-footballer-broll",
        "name": "Fetch Footballer Portrait B-Roll",
        "domain": "domain:video-social",
        "severity": "sev:p1-degraded",
        "blocked_human": True,
        "remediation": (
            "Check `PEXELS_API_KEY` / `PIXABAY_API_KEY` secrets and Wikimedia rate-limiting."
        ),
    },
    {
        "slug": "sync-cronjob-org",
        "name": "Sync & Verify cron-job.org Schedules",
        "domain": "domain:ci-ops",
        "severity": "sev:p1-degraded",
        "blocked_human": True,
        "remediation": (
            "Provision `CRONJOB_API_KEY` / `GITHUB_CRON_TOKEN` secrets or set "
            "`DISABLE_CRONJOB_ORG_SYNC=true` once migrated to the Cloudflare Cron Dispatcher."
        ),
    },
    {
        "slug": "sync-approved-overrides",
        "name": "Sync Approved VAR Overrides",
        "domain": "domain:ai-audits",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check `ADMIN_API_TOKEN` and Apps Script `get_overrides` / `get_approved_reviews` responses."
        ),
    },
    {
        "slug": "live-prod-canary",
        "name": "Live Production Canary",
        "domain": "domain:hosting-edge",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Inspect the `Live Production Canary` step summary for HTTP, security-header, "
            "Service Worker version skew, or GAS `?action=health` regressions on `https://playmaker.best`."
        ),
    },
    {
        "slug": "data-freshness-sla",
        "name": "Data Freshness SLA Audit",
        "domain": "domain:data-integrity",
        "severity": "sev:p2-hygiene",
        "remediation": (
            "Inspect the `Data Freshness SLA Audit` step summary and refresh any dataset "
            "exceeding its freshness SLA (e.g., Transfermarkt CSVs or fixture calendar)."
        ),
    },
    {
        "slug": "deploy-ops-cron-worker",
        "name": "Deploy Ops Cron Worker (Cloudflare)",
        "domain": "domain:hosting-edge",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `OPS_CRON_GITHUB_TOKEN`, "
            "and `workers/ops-cron/wrangler.toml` custom domain bindings (`ops.playmaker.best`)."
        ),
    },
    {
        "slug": "sync-free-football-data",
        "name": "Weekly Free Football Data Delta Sync",
        "domain": "domain:data-pipeline",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check Wikidata SPARQL / football-data.org responses, unresolved homonym diagnostics "
            "in `scripts/sync_entity_crosswalk.py`, and `scripts/sync_free_delta_sources.py` logs."
        ),
    },
    {
        "slug": "sync-branch-protection",
        "name": "Sync & Audit Branch Protection Ruleset",
        "domain": "domain:ci-ops",
        "severity": "sev:p1-degraded",
        "remediation": (
            "Check `ADMIN_RULESET_TOKEN` permissions, `.github/rulesets/main-branch-protection.json` "
            "validation, and `scripts/sync_branch_protection.py` logs (note: the workflow's "
            "`drift-alert` job only reports structured drift diffs when `branch-protection-sync` "
            "emits `alert_status`)."
        ),
    },
)

# Scheduled workflows in `.github/workflows/` intentionally excluded from `MONITORED_WORKFLOWS`,
# mapped to the rationale reviewed in code review.
UNMONITORED_SCHEDULED_WORKFLOWS: dict[str, str] = {
    "ops_watchdog.yml": (
        "Ops Watchdog runs on its own schedule and cannot monitor its own `workflow_run` "
        "completion event."
    ),
}

FAILURE_CONCLUSIONS = frozenset({"failure", "timed_out", "startup_failure", "action_required"})
IGNORED_CONCLUSIONS = frozenset({"cancelled", "skipped", "neutral", ""})

DEFAULT_OPEN_ISSUES_PER_PAGE = 100
DEFAULT_OPEN_ISSUES_MAX_PAGES = 10
DEFAULT_OPEN_PULLS_PER_PAGE = 100
DEFAULT_OPEN_PULLS_MAX_PAGES = 10
DEFAULT_WORKFLOW_RUNS_PER_PAGE = 30
DEFAULT_WORKFLOW_RUNS_MAX_PAGES = 5

ApiFn = Callable[..., Any]


def build_issue_marker(key: str) -> str:
    """Return the stable HTML comment marker used to deduplicate an automated issue."""
    return f"{ISSUE_KEY_MARKER_PREFIX}{key}{ISSUE_KEY_MARKER_SUFFIX}"


def run_gh_api(
    endpoint: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
) -> Any:
    """Call GitHub REST API via the authenticated gh CLI."""
    cmd = ["gh", "api", "--method", method, endpoint]
    input_bytes: bytes | None = None
    if payload is not None:
        cmd.extend(["--input", "-"])
        input_bytes = json.dumps(payload).encode("utf-8")

    result = subprocess.run(
        cmd,
        input=input_bytes,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        stderr = result.stderr.decode("utf-8", errors="replace").strip()
        stdout = result.stdout.decode("utf-8", errors="replace").strip()
        raise RuntimeError(
            f"gh api {method} {endpoint} failed (exit {result.returncode}): {stderr or stdout}"
        )
    raw = result.stdout.decode("utf-8", errors="replace").strip()
    if not raw:
        return None
    return json.loads(raw)


def _parse_iso_utc(raw: str | None) -> datetime | None:
    if not raw or not isinstance(raw, str):
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def _list_open_issues(
    repo: str,
    *,
    max_pages: int = DEFAULT_OPEN_ISSUES_MAX_PAGES,
    api_fn: ApiFn = run_gh_api,
) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    seen_numbers: set[int] = set()
    for page in range(1, max_pages + 1):
        items = api_fn(
            f"repos/{repo}/issues?state=open&labels={MANAGED_WATCHDOG_LABEL}"
            f"&per_page={DEFAULT_OPEN_ISSUES_PER_PAGE}&page={page}"
        )
        if not isinstance(items, list):
            raise RuntimeError(f"Unexpected issues response for {repo}: {type(items).__name__}")
        for item in items:
            if not isinstance(item, dict) or "pull_request" in item:
                continue
            number = item.get("number")
            if number is not None:
                issue_num = int(number)
                if issue_num in seen_numbers:
                    continue
                seen_numbers.add(issue_num)
            issues.append(item)
        if len(items) < DEFAULT_OPEN_ISSUES_PER_PAGE:
            break
    return issues


def _list_open_pulls(
    repo: str,
    *,
    base: str = "main",
    max_pages: int = DEFAULT_OPEN_PULLS_MAX_PAGES,
    api_fn: ApiFn = run_gh_api,
) -> list[dict[str, Any]]:
    pulls: list[dict[str, Any]] = []
    seen_numbers: set[int] = set()
    for page in range(1, max_pages + 1):
        items = api_fn(
            f"repos/{repo}/pulls?state=open&base={base}"
            f"&per_page={DEFAULT_OPEN_PULLS_PER_PAGE}&page={page}"
        )
        if not isinstance(items, list):
            raise RuntimeError(f"Unexpected pulls response for {repo}: {type(items).__name__}")
        for item in items:
            if not isinstance(item, dict):
                continue
            number = item.get("number")
            if number is not None:
                pr_num = int(number)
                if pr_num in seen_numbers:
                    continue
                seen_numbers.add(pr_num)
            pulls.append(item)
        if len(items) < DEFAULT_OPEN_PULLS_PER_PAGE:
            break
    return pulls


def _fetch_workflow_runs_for_audit(
    repo: str,
    wf_id: Any,
    *,
    need_success: bool = False,
    max_pages: int = DEFAULT_WORKFLOW_RUNS_MAX_PAGES,
    api_fn: ApiFn = run_gh_api,
) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    """Fetch completed workflow runs on main with bounded pagination and early exits."""
    runs: list[dict[str, Any]] = []
    relevant_run: dict[str, Any] | None = None
    found_success = False

    for page in range(1, max_pages + 1):
        runs_payload = api_fn(
            f"repos/{repo}/actions/workflows/{wf_id}/runs"
            f"?branch=main&status=completed&per_page={DEFAULT_WORKFLOW_RUNS_PER_PAGE}&page={page}"
        )
        page_runs = runs_payload.get("workflow_runs", []) if isinstance(runs_payload, dict) else []
        if not isinstance(page_runs, list):
            break
        for run in page_runs:
            if not isinstance(run, dict):
                continue
            runs.append(run)
            conclusion = str(run.get("conclusion") or "").lower()
            if relevant_run is None and conclusion not in IGNORED_CONCLUSIONS:
                relevant_run = run
            if conclusion == "success":
                found_success = True

        if relevant_run is not None and (not need_success or found_success):
            break
        if len(page_runs) < DEFAULT_WORKFLOW_RUNS_PER_PAGE:
            break

    return runs, relevant_run


def ensure_label(
    repo: str, label: str, *, dry_run: bool = False, api_fn: ApiFn = run_gh_api
) -> None:
    """Best-effort ensure a managed label exists on the repository."""
    if dry_run:
        return
    color, description = DEFAULT_LABELS.get(label, ("5319e7", "Managed by Playmaker Ops Watchdog"))
    try:
        api_fn(
            f"repos/{repo}/labels",
            method="POST",
            payload={"name": label, "color": color, "description": description},
        )
    except RuntimeError as exc:
        msg = str(exc).lower()
        if "already_exists" in msg or "422" in msg:
            return
        print(f"⚠️ Could not ensure label {label!r} on {repo}: {exc}", file=sys.stderr)


def _extract_label_names(issue: dict[str, Any]) -> list[str]:
    names: list[str] = []
    for entry in issue.get("labels") or []:
        if isinstance(entry, dict) and entry.get("name"):
            names.append(str(entry["name"]))
        elif isinstance(entry, str) and entry:
            names.append(entry)
    return sorted(set(names))


def _is_trusted_watchdog_issue(issue: dict[str, Any]) -> bool:
    """Return True only when an issue carries the managed label and a trusted author."""
    if MANAGED_WATCHDOG_LABEL not in _extract_label_names(issue):
        return False
    user = issue.get("user")
    login = str(user.get("login") or "").strip().lower() if isinstance(user, dict) else ""
    author_association = str(issue.get("author_association") or "").strip().upper()
    return login in TRUSTED_WATCHDOG_ACTORS or author_association in TRUSTED_AUTHOR_ASSOCIATIONS


def find_open_issues_by_key(
    repo: str,
    key: str,
    *,
    open_issues: list[dict[str, Any]] | None = None,
    api_fn: ApiFn = run_gh_api,
) -> list[dict[str, Any]]:
    """Return open managed non-PR issues carrying the exact PLAYMAKER_ISSUE_KEY marker."""
    marker = build_issue_marker(key)
    issues = _list_open_issues(repo, api_fn=api_fn) if open_issues is None else open_issues
    matches = [
        item
        for item in issues
        if isinstance(item, dict)
        and "pull_request" not in item
        and _is_trusted_watchdog_issue(item)
        and marker in str(item.get("body") or "")
    ]
    matches.sort(key=lambda issue: int(issue.get("number") or 0))
    return matches


def reconcile_issue(
    repo: str,
    *,
    key: str,
    title: str,
    body: str,
    labels: list[str],
    status: str,
    close_comment: str = "",
    dry_run: bool = False,
    open_issues: list[dict[str, Any]] | None = None,
    api_fn: ApiFn = run_gh_api,
) -> dict[str, Any]:
    """Create, update, no-op, or auto-close a deduplicated ops tracking issue."""
    marker = build_issue_marker(key)
    full_body = body if marker in body else f"{marker}\n{body}"
    desired_labels = sorted(set(labels) | {MANAGED_WATCHDOG_LABEL})
    matches = find_open_issues_by_key(repo, key, open_issues=open_issues, api_fn=api_fn)

    if status == "ok":
        if not matches:
            return {"key": key, "status": "ok", "action": "noop", "issues": []}
        numbers = [int(issue["number"]) for issue in matches]
        if dry_run:
            return {"key": key, "status": "ok", "action": "would_close", "issues": numbers}
        for issue in matches:
            number = int(issue["number"])
            if close_comment.strip():
                api_fn(
                    f"repos/{repo}/issues/{number}/comments",
                    method="POST",
                    payload={"body": close_comment.strip()},
                )
            api_fn(
                f"repos/{repo}/issues/{number}",
                method="PATCH",
                payload={"state": "closed", "state_reason": "completed"},
            )
        return {"key": key, "status": "ok", "action": "closed", "issues": numbers}

    if status != "alert":
        raise ValueError(f"Unsupported status {status!r} (expected 'ok' or 'alert').")

    if matches:
        primary = matches[0]
        number = int(primary["number"])
        existing_title = str(primary.get("title") or "")
        existing_body = str(primary.get("body") or "")
        existing_labels = _extract_label_names(primary)
        merged_labels = sorted(set(existing_labels) | set(desired_labels))
        if (
            existing_title == title
            and existing_body.strip() == full_body.strip()
            and existing_labels == merged_labels
        ):
            return {"key": key, "status": "alert", "action": "noop", "issues": [number]}
        if dry_run:
            return {"key": key, "status": "alert", "action": "would_update", "issues": [number]}
        for label in merged_labels:
            if label not in existing_labels:
                ensure_label(repo, label, api_fn=api_fn)
        api_fn(
            f"repos/{repo}/issues/{number}",
            method="PATCH",
            payload={"title": title, "body": full_body, "labels": merged_labels},
        )
        return {"key": key, "status": "alert", "action": "updated", "issues": [number]}

    if dry_run:
        return {"key": key, "status": "alert", "action": "would_create", "issues": []}
    for label in desired_labels:
        ensure_label(repo, label, api_fn=api_fn)
    created = api_fn(
        f"repos/{repo}/issues",
        method="POST",
        payload={"title": title, "body": full_body, "labels": desired_labels},
    )
    created_num = int(created["number"]) if isinstance(created, dict) and "number" in created else 0
    return {
        "key": key,
        "status": "alert",
        "action": "created",
        "issues": [created_num] if created_num else [],
    }


def _build_workflow_alert_body(spec: dict[str, Any], run: dict[str, Any], *, key: str) -> str:
    conclusion = str(run.get("conclusion") or "unknown")
    run_id = run.get("id") or ""
    run_url = str(run.get("html_url") or "")
    event = str(run.get("event") or "")
    created_at = str(run.get("created_at") or "")
    head_sha = str(run.get("head_sha") or "")[:8]
    lines = [
        build_issue_marker(key),
        f"## Workflow Failure: {spec['name']}",
        "",
        "| Field | Value |",
        "| --- | --- |",
        f"| Workflow | `{spec['name']}` |",
        f"| Conclusion | `{conclusion}` |",
        f"| Event | `{event}` |",
        f"| Commit | `{head_sha}` |",
        f"| Run Created (UTC) | `{created_at}` |",
    ]
    if run_url:
        lines.append(f"| Run URL | {run_url} |")
    elif run_id:
        lines.append(f"| Run ID | `{run_id}` |")
    lines.extend(
        [
            "",
            "### Remediation",
            "",
            str(spec.get("remediation") or "Inspect the workflow logs on `main`."),
            "",
            "_Managed automatically by `.github/workflows/ops_watchdog.yml`. "
            "This issue will auto-close once the workflow completes with `success` on `main`._",
            "",
        ]
    )
    return "\n".join(lines)


def _evaluate_hosting_staleness(
    repo: str,
    spec: dict[str, Any],
    runs: list[dict[str, Any]],
    *,
    wf_id: Any = None,
    now_utc: datetime,
    dry_run: bool,
    open_issues: list[dict[str, Any]],
    api_fn: ApiFn,
) -> dict[str, Any] | None:
    max_age_hours = spec.get("expected_max_age_hours")
    if not max_age_hours:
        return None
    last_success = next(
        (r for r in runs if str(r.get("conclusion") or "").lower() == "success"),
        None,
    )
    if last_success is None and wf_id is not None:
        success_payload = api_fn(
            f"repos/{repo}/actions/workflows/{wf_id}/runs?branch=main&status=success&per_page=1"
        )
        success_runs = (
            success_payload.get("workflow_runs", []) if isinstance(success_payload, dict) else []
        )
        if isinstance(success_runs, list):
            last_success = next(
                (
                    r
                    for r in success_runs
                    if isinstance(r, dict) and str(r.get("conclusion") or "").lower() == "success"
                ),
                None,
            )
    key = "deploy:hosting-stale"
    labels = [spec["severity"], spec["domain"]]
    if last_success is None:
        return reconcile_issue(
            repo,
            key=key,
            title="[Ops] Firebase Hosting deploy has no recent successful run on main",
            body="\n".join(
                [
                    build_issue_marker(key),
                    "## Stale Production Deploy Alert",
                    "",
                    f"No successful `{spec['name']}` run was found in the latest completed runs on `main`.",
                    "",
                    "### Remediation",
                    "",
                    str(spec.get("remediation") or ""),
                    "",
                ]
            ),
            labels=labels,
            status="alert",
            dry_run=dry_run,
            open_issues=open_issues,
            api_fn=api_fn,
        )
    ts = _parse_iso_utc(last_success.get("updated_at") or last_success.get("created_at"))
    if ts is None:
        return None
    age_hours = (now_utc - ts).total_seconds() / 3600.0
    if age_hours > float(max_age_hours):
        return reconcile_issue(
            repo,
            key=key,
            title=f"[Ops] Firebase Hosting deploy stale (>{int(max_age_hours)}h since success)",
            body="\n".join(
                [
                    build_issue_marker(key),
                    "## Stale Production Deploy Alert",
                    "",
                    f"Last successful `{spec['name']}` run on `main` completed at `{ts.isoformat()}` "
                    f"({age_hours:.1f}h ago, threshold `{max_age_hours}h`).",
                    "",
                    f"Run URL: {last_success.get('html_url') or 'N/A'}",
                    "",
                    "### Remediation",
                    "",
                    str(spec.get("remediation") or ""),
                    "",
                ]
            ),
            labels=labels,
            status="alert",
            dry_run=dry_run,
            open_issues=open_issues,
            api_fn=api_fn,
        )
    return reconcile_issue(
        repo,
        key=key,
        title="[Ops] Firebase Hosting deploy stale",
        body="",
        labels=labels,
        status="ok",
        close_comment=(
            f"Resolved: `{spec['name']}` succeeded at `{ts.isoformat()}` "
            f"({age_hours:.1f}h ago, within `{max_age_hours}h` SLA)."
        ),
        dry_run=dry_run,
        open_issues=open_issues,
        api_fn=api_fn,
    )


def audit_monitored_workflows(
    repo: str,
    *,
    now_utc: datetime | None = None,
    workflow_name: str | None = None,
    dry_run: bool = False,
    open_issues: list[dict[str, Any]] | None = None,
    max_run_pages: int = DEFAULT_WORKFLOW_RUNS_MAX_PAGES,
    api_fn: ApiFn = run_gh_api,
) -> list[dict[str, Any]]:
    """Audit monitored workflows on main and reconcile deduplicated GitHub Issues."""
    now = now_utc or datetime.now(UTC)
    issues = _list_open_issues(repo, api_fn=api_fn) if open_issues is None else open_issues
    specs = [
        spec for spec in MONITORED_WORKFLOWS if not workflow_name or spec["name"] == workflow_name
    ]
    if not specs:
        return []

    workflows_payload = api_fn(f"repos/{repo}/actions/workflows?per_page=100")
    workflows_list = (
        workflows_payload.get("workflows", []) if isinstance(workflows_payload, dict) else []
    )
    by_name = {
        str(w.get("name") or ""): w for w in workflows_list if isinstance(w, dict) and w.get("id")
    }

    results: list[dict[str, Any]] = []
    for spec in specs:
        wf = by_name.get(spec["name"])
        if not wf:
            continue
        wf_id = wf["id"]
        runs, relevant_run = _fetch_workflow_runs_for_audit(
            repo,
            wf_id,
            need_success=bool(spec.get("expected_max_age_hours")),
            max_pages=max_run_pages,
            api_fn=api_fn,
        )
        key = f"workflow:{spec['slug']}"
        labels = [spec["severity"], spec["domain"]]
        if spec.get("blocked_human"):
            labels.append("status:blocked-human")

        if relevant_run is not None:
            conclusion = str(relevant_run.get("conclusion") or "").lower()
            if conclusion in FAILURE_CONCLUSIONS:
                title = f"[Ops] Workflow failing: {spec['name']}"
                body = _build_workflow_alert_body(spec, relevant_run, key=key)
                results.append(
                    reconcile_issue(
                        repo,
                        key=key,
                        title=title,
                        body=body,
                        labels=labels,
                        status="alert",
                        dry_run=dry_run,
                        open_issues=issues,
                        api_fn=api_fn,
                    )
                )
            elif conclusion == "success":
                run_url = str(relevant_run.get("html_url") or "")
                comment = f"Resolved: `{spec['name']}` completed with `success` on `main`."
                if run_url:
                    comment += f"\n\nVerified in run: {run_url}"
                results.append(
                    reconcile_issue(
                        repo,
                        key=key,
                        title=f"[Ops] Workflow failing: {spec['name']}",
                        body="",
                        labels=labels,
                        status="ok",
                        close_comment=comment,
                        dry_run=dry_run,
                        open_issues=issues,
                        api_fn=api_fn,
                    )
                )

        stale_result = _evaluate_hosting_staleness(
            repo,
            spec,
            runs,
            wf_id=wf_id,
            now_utc=now,
            dry_run=dry_run,
            open_issues=issues,
            api_fn=api_fn,
        )
        if stale_result is not None:
            results.append(stale_result)

    return results


def audit_dirty_prs(
    repo: str,
    *,
    now_utc: datetime | None = None,
    stale_hours: float = 2.0,
    dry_run: bool = False,
    open_issues: list[dict[str, Any]] | None = None,
    max_pages: int = DEFAULT_OPEN_PULLS_MAX_PAGES,
    api_fn: ApiFn = run_gh_api,
) -> dict[str, Any]:
    """Alert when open PRs targeting main remain in mergeable_state='dirty' past stale_hours."""
    now = now_utc or datetime.now(UTC)
    issues = _list_open_issues(repo, api_fn=api_fn) if open_issues is None else open_issues
    pulls = _list_open_pulls(repo, base="main", max_pages=max_pages, api_fn=api_fn)

    dirty_prs: list[dict[str, Any]] = []
    for pr in pulls:
        if not isinstance(pr, dict) or "number" not in pr:
            continue
        list_updated = _parse_iso_utc(pr.get("updated_at"))
        if list_updated is not None and (now - list_updated).total_seconds() / 3600.0 < stale_hours:
            continue
        number = int(pr["number"])
        detail = api_fn(f"repos/{repo}/pulls/{number}")
        if not isinstance(detail, dict):
            continue
        if str(detail.get("mergeable_state") or "").lower() != "dirty":
            continue
        updated = _parse_iso_utc(detail.get("updated_at") or pr.get("updated_at"))
        if updated is None:
            continue
        age_hours = (now - updated).total_seconds() / 3600.0
        if age_hours >= stale_hours:
            dirty_prs.append(
                {
                    "number": number,
                    "title": str(detail.get("title") or pr.get("title") or ""),
                    "html_url": str(detail.get("html_url") or pr.get("html_url") or ""),
                    "age_hours": round(age_hours, 1),
                    "head_ref": str((detail.get("head") or {}).get("ref") or ""),
                }
            )

    key = "pr-queue:dirty-prs"
    labels = ["sev:p1-degraded", "domain:ci-ops"]
    if not dirty_prs:
        return reconcile_issue(
            repo,
            key=key,
            title="[Ops] Stale conflicting (DIRTY) PRs blocking queue",
            body="",
            labels=labels,
            status="ok",
            close_comment=f"Resolved: no open PRs remain `dirty` for >= {stale_hours:g}h.",
            dry_run=dry_run,
            open_issues=issues,
            api_fn=api_fn,
        )

    dirty_prs.sort(key=lambda item: item["number"])
    rows = [
        f"| #{item['number']} | {item['title']} | `{item['head_ref']}` | {item['age_hours']}h |"
        for item in dirty_prs
    ]
    body = "\n".join(
        [
            build_issue_marker(key),
            "## Stale Conflicting (DIRTY) Pull Requests",
            "",
            f"Found **{len(dirty_prs)}** open PR(s) targeting `main` in `mergeable_state=dirty` "
            f"for >= {stale_hours:g}h (auto-update skips `dirty` PRs).",
            "",
            "| PR | Title | Branch | Idle Age |",
            "| --- | --- | --- | --- |",
            *rows,
            "",
            "### Remediation",
            "",
            "Rebase/rebuild conflicting PRs (commonly `sw.js`, `games/footy-ui*.js`, or "
            "generated HTML after an `ASSET_VERSION` bump) or close superseded PRs.",
            "",
            "_Managed automatically by `.github/workflows/ops_watchdog.yml`._",
            "",
        ]
    )
    return reconcile_issue(
        repo,
        key=key,
        title=f"[Ops] {len(dirty_prs)} stale conflicting (DIRTY) PR(s) on main",
        body=body,
        labels=labels,
        status="alert",
        dry_run=dry_run,
        open_issues=issues,
        api_fn=api_fn,
    )


def _build_worker_drift_alert_body(
    spec: dict[str, Any],
    drift: dict[str, Any],
    *,
    key: str,
) -> str:
    expected_sha = str(drift.get("expected_commit") or "")
    live_sha = str(drift.get("live_commit") or "unknown")
    reason = str(drift.get("reason") or "deployedCommit mismatch")
    workflow_file = str(spec.get("workflow_file") or "")
    workflow_name = str(spec.get("workflow_name") or "")
    lines = [
        build_issue_marker(key),
        f"## Undeployed Worker Drift: {spec['name']}",
        "",
        "| Field | Value |",
        "| --- | --- |",
        f"| Worker | `{spec['name']}` |",
        f"| Health URL | {drift['health_url']} |",
        f"| Expected `main` commit | `{expected_sha}` |",
        f"| Live `deployedCommit` | `{live_sha}` |",
        f"| Detail | `{reason}` |",
        "",
        "### Remediation",
        "",
        f"Dispatch `{workflow_name}` (`{workflow_file}`) on `main` or wait for the next "
        "scheduled drift reconciliation run to deploy the latest watched-path commit.",
        "",
        "_Managed automatically by `.github/workflows/ops_watchdog.yml`. "
        "This issue will auto-close once the live Worker health endpoint reports the "
        "expected `main` `deployedCommit`._",
        "",
    ]
    return "\n".join(lines)


def audit_worker_drift(
    repo: str,
    *,
    worker_slugs: Sequence[str] | None = None,
    workflow_name: str | None = None,
    dry_run: bool = False,
    open_issues: list[dict[str, Any]] | None = None,
    api_fn: ApiFn = run_gh_api,
    git_commit_fn: Callable[[Sequence[str]], str] | None = None,
    health_fetcher: Callable[[str], dict[str, Any]] = fetch_worker_health,
) -> list[dict[str, Any]]:
    """Audit live Cloudflare Worker `deployedCommit` parity against `main` watched paths."""
    if worker_slugs is not None:
        slugs = [slug for slug in worker_slugs if slug in WORKER_SPECS]
    elif workflow_name:
        slugs = [
            slug
            for slug, spec in WORKER_SPECS.items()
            if spec.get("workflow_name") == workflow_name
        ]
    else:
        slugs = list(WORKER_SPECS)

    if not slugs:
        return []

    issues = _list_open_issues(repo, api_fn=api_fn) if open_issues is None else open_issues
    results: list[dict[str, Any]] = []
    for slug in slugs:
        spec = WORKER_SPECS[slug]
        drift = evaluate_worker_drift(
            slug,
            git_commit_fn=git_commit_fn,
            health_fetcher=health_fetcher,
        )
        key = f"worker-drift:{slug}"
        labels = [str(spec["severity"]), str(spec["domain"])]
        title = f"[Ops] Undeployed Worker drift: {spec['name']}"
        if drift["drifted"]:
            body = _build_worker_drift_alert_body(spec, drift, key=key)
            results.append(
                reconcile_issue(
                    repo,
                    key=key,
                    title=title,
                    body=body,
                    labels=labels,
                    status="alert",
                    dry_run=dry_run,
                    open_issues=issues,
                    api_fn=api_fn,
                )
            )
        else:
            live_short = str(drift.get("live_commit") or "")[:12]
            results.append(
                reconcile_issue(
                    repo,
                    key=key,
                    title=title,
                    body="",
                    labels=labels,
                    status="ok",
                    close_comment=(
                        f"Resolved: live `{spec['name']}` now reports "
                        f"`deployedCommit={live_short}` matching `main`."
                    ),
                    dry_run=dry_run,
                    open_issues=issues,
                    api_fn=api_fn,
                )
            )
    return results


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Playmaker Ops Watchdog & GitHub Issue sync")
    parser.add_argument("--audit", action="store_true", help="Run watchdog audit and sync issues")
    parser.add_argument(
        "--repo",
        default=os.environ.get("GITHUB_REPOSITORY") or "shahakz11/FootyArcade",
        help="GitHub repository in owner/repo format",
    )
    parser.add_argument(
        "--workflow-name",
        default="",
        help="Optional exact workflow name to audit (skips PR scan when provided)",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Report planned actions without writing"
    )
    parser.add_argument("--json", action="store_true", help="Emit JSON summary to stdout")
    parser.add_argument(
        "--fail-on-alerts",
        action="store_true",
        help="Exit non-zero if any monitored check is in alert state",
    )
    parser.add_argument(
        "--dirty-stale-hours",
        type=float,
        default=2.0,
        help="Hours before a dirty PR triggers an alert",
    )
    parser.add_argument(
        "--skip-worker-drift",
        action="store_true",
        help="Skip live Cloudflare Worker deployedCommit drift checks",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not args.audit:
        print("Pass --audit to run the Playmaker Ops Watchdog.", file=sys.stderr)
        return 2

    now = datetime.now(UTC)
    open_issues = _list_open_issues(args.repo)
    wf_filter = args.workflow_name.strip() or None
    results = audit_monitored_workflows(
        args.repo,
        now_utc=now,
        workflow_name=wf_filter,
        dry_run=args.dry_run,
        open_issues=open_issues,
    )
    if not args.skip_worker_drift:
        results.extend(
            audit_worker_drift(
                args.repo,
                workflow_name=wf_filter,
                dry_run=args.dry_run,
                open_issues=open_issues,
            )
        )
    if not wf_filter:
        results.append(
            audit_dirty_prs(
                args.repo,
                now_utc=now,
                stale_hours=args.dirty_stale_hours,
                dry_run=args.dry_run,
                open_issues=open_issues,
            )
        )

    alerts = [r for r in results if r.get("status") == "alert"]
    if args.json:
        print(
            json.dumps(
                {
                    "repo": args.repo,
                    "dryRun": bool(args.dry_run),
                    "checkedAt": now.isoformat(),
                    "alertCount": len(alerts),
                    "results": results,
                },
                indent=2,
            )
        )
    else:
        print(
            f"Ops Watchdog ({args.repo}, dry_run={args.dry_run}): "
            f"{len(results)} check(s), {len(alerts)} active alert(s)."
        )
        for item in results:
            issues_str = ",".join(f"#{n}" for n in item.get("issues") or []) or "-"
            print(
                f"  - [{item['status'].upper()}] {item['key']} -> {item['action']} ({issues_str})"
            )

    if args.fail_on_alerts and alerts:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

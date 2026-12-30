#!/usr/bin/env python3
"""Validate, diff, and sync the versioned main branch protection ruleset via `gh api`.

Usage:
    python3 scripts/sync_branch_protection.py --validate
    python3 scripts/sync_branch_protection.py --diff
    python3 scripts/sync_branch_protection.py --apply
    python3 scripts/sync_branch_protection.py --apply --retire-classic
    python3 scripts/sync_branch_protection.py --retire-classic
"""

from __future__ import annotations

import argparse
import difflib
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_REPO = "shahakz11/FootyArcade"
DEFAULT_BRANCH = "main"
DEFAULT_SPEC_PATH = REPO_ROOT / ".github" / "rulesets" / "main-branch-protection.json"
GITHUB_ACTIONS_INTEGRATION_ID = 15368
GITHUB_API_VERSION = "2022-11-28"
ALERT_ISSUE_MARKER = "<!-- sync-branch-protection-alert -->"
ALERT_ISSUE_LABEL = "branch-protection-drift"
ALERT_ISSUE_LABEL_COLOR = "d93f0b"
ALERT_ISSUE_LABEL_DESCRIPTION = (
    "Automated alert for main branch protection ruleset drift or token failure"
)
ALERT_ISSUE_TITLE = "[Branch Protection] Main branch ruleset drift or token failure"

AGGREGATOR_WORKFLOWS: tuple[tuple[str, str], ...] = (
    (".github/workflows/ci.yml", "ci-gate"),
    (".github/workflows/lint.yml", "lint-gate"),
    (".github/workflows/deploy.yml", "deploy-pr-gate"),
)

_JOB_HEADER_RE = re.compile(r"^  ([A-Za-z0-9_-]+):\s*(?:#.*)?$")
_JOB_NAME_RE = re.compile(r"^    name:\s*(.+?)\s*(?:#.*)?$")


def _strip_yaml_quotes(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value


def extract_job_name(workflow_text: str, target_job_id: str) -> str | None:
    """Extract the `name:` field of `target_job_id` from a GitHub Actions workflow file."""
    in_jobs = False
    current_job: str | None = None

    for line in workflow_text.splitlines():
        if not in_jobs:
            if line.strip() == "jobs:":
                in_jobs = True
            continue

        if line and not line[0].isspace() and not line.startswith("#"):
            break

        job_match = _JOB_HEADER_RE.match(line)
        if job_match:
            current_job = job_match.group(1)
            continue

        if current_job == target_job_id:
            name_match = _JOB_NAME_RE.match(line)
            if name_match:
                return _strip_yaml_quotes(name_match.group(1))

    return None


def extract_workflow_aggregator_names(repo_root: Path = REPO_ROOT) -> list[str]:
    """Return the exact check names of the per-workflow aggregator jobs."""
    names: list[str] = []
    for rel_path, job_id in AGGREGATOR_WORKFLOWS:
        workflow_path = repo_root / rel_path
        if not workflow_path.is_file():
            raise FileNotFoundError(f"Workflow file not found: {workflow_path}")
        job_name = extract_job_name(workflow_path.read_text(encoding="utf-8"), job_id)
        if not job_name:
            raise ValueError(f"Could not find name for job {job_id!r} in {rel_path}")
        names.append(job_name)
    return names


def load_ruleset_spec(spec_path: Path) -> dict[str, Any]:
    """Load and parse the declarative ruleset JSON specification."""
    data = json.loads(spec_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Ruleset spec at {spec_path} must be a JSON object")
    return data


def validate_ruleset_spec(
    spec: dict[str, Any],
    expected_contexts: list[str] | None = None,
) -> list[str]:
    """Validate a declarative GitHub branch ruleset specification and return any errors."""
    errors: list[str] = []

    name = spec.get("name")
    if not isinstance(name, str) or not name.strip():
        errors.append("Ruleset 'name' must be a non-empty string.")

    if spec.get("target") != "branch":
        errors.append(f"Ruleset 'target' must be 'branch' (got {spec.get('target')!r}).")

    if spec.get("enforcement") != "active":
        errors.append(f"Ruleset 'enforcement' must be 'active' (got {spec.get('enforcement')!r}).")

    bypass_actors = spec.get("bypass_actors")
    if not isinstance(bypass_actors, list) or len(bypass_actors) != 0:
        errors.append(
            "Ruleset 'bypass_actors' must be an empty list [] so administrators cannot "
            "silently bypass required checks."
        )

    conditions = spec.get("conditions")
    ref_name = conditions.get("ref_name") if isinstance(conditions, dict) else None
    include_refs = ref_name.get("include") if isinstance(ref_name, dict) else None
    exclude_refs = ref_name.get("exclude") if isinstance(ref_name, dict) else None
    if not isinstance(include_refs, list) or "~DEFAULT_BRANCH" not in include_refs:
        errors.append("Ruleset 'conditions.ref_name.include' must include '~DEFAULT_BRANCH'.")
    if not isinstance(exclude_refs, list):
        errors.append("Ruleset 'conditions.ref_name.exclude' must be a list.")

    rules = spec.get("rules")
    if not isinstance(rules, list) or not rules:
        errors.append("Ruleset 'rules' must be a non-empty list.")
        return errors

    status_rules = [
        rule
        for rule in rules
        if isinstance(rule, dict) and rule.get("type") == "required_status_checks"
    ]
    if len(status_rules) != 1:
        errors.append(
            f"Ruleset must define exactly one 'required_status_checks' rule (found {len(status_rules)})."
        )
        return errors

    params = status_rules[0].get("parameters")
    if not isinstance(params, dict):
        errors.append("'required_status_checks' rule must define a 'parameters' object.")
        return errors

    if not isinstance(params.get("strict_required_status_checks_policy"), bool):
        errors.append(
            "'required_status_checks.parameters.strict_required_status_checks_policy' must be a boolean."
        )

    checks = params.get("required_status_checks")
    if not isinstance(checks, list) or not checks:
        errors.append(
            "'required_status_checks.parameters.required_status_checks' must be a non-empty list."
        )
        return errors

    seen_contexts: list[str] = []
    for idx, entry in enumerate(checks):
        if not isinstance(entry, dict):
            errors.append(f"required_status_checks[{idx}] must be an object.")
            continue
        context = entry.get("context")
        integration_id = entry.get("integration_id")
        if not isinstance(context, str) or not context.strip():
            errors.append(f"required_status_checks[{idx}].context must be a non-empty string.")
        else:
            if context in seen_contexts:
                errors.append(f"Duplicate required status check context: {context!r}.")
            seen_contexts.append(context)
        if integration_id != GITHUB_ACTIONS_INTEGRATION_ID:
            errors.append(
                f"required_status_checks[{idx}] ({context!r}) must set "
                f"integration_id={GITHUB_ACTIONS_INTEGRATION_ID} (got {integration_id!r})."
            )

    if expected_contexts is not None:
        if sorted(seen_contexts) != sorted(expected_contexts):
            errors.append(
                "Required status check contexts do not match workflow aggregator names: "
                f"expected {expected_contexts!r}, got {seen_contexts!r}."
            )

    return errors


def normalize_ruleset_for_comparison(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize a local spec or GitHub API ruleset payload for deterministic comparison."""
    conditions = raw.get("conditions") if isinstance(raw.get("conditions"), dict) else {}
    ref_name = conditions.get("ref_name") if isinstance(conditions.get("ref_name"), dict) else {}
    normalized_rules: list[dict[str, Any]] = []

    for rule in raw.get("rules") or []:
        if not isinstance(rule, dict):
            continue
        rule_type = rule.get("type")
        params = rule.get("parameters")
        if rule_type == "required_status_checks" and isinstance(params, dict):
            checks = [
                {
                    "context": item.get("context"),
                    "integration_id": item.get("integration_id"),
                }
                for item in (params.get("required_status_checks") or [])
                if isinstance(item, dict)
            ]
            checks.sort(
                key=lambda item: (str(item.get("context") or ""), item.get("integration_id") or 0)
            )
            normalized_rules.append(
                {
                    "type": "required_status_checks",
                    "parameters": {
                        "strict_required_status_checks_policy": bool(
                            params.get("strict_required_status_checks_policy", False)
                        ),
                        "do_not_enforce_on_create": bool(
                            params.get("do_not_enforce_on_create", False)
                        ),
                        "required_status_checks": checks,
                    },
                }
            )
        else:
            entry: dict[str, Any] = {"type": rule_type}
            if params is not None:
                entry["parameters"] = params
            normalized_rules.append(entry)

    normalized_rules.sort(key=lambda item: str(item.get("type") or ""))

    return {
        "name": raw.get("name"),
        "target": raw.get("target"),
        "enforcement": raw.get("enforcement"),
        "bypass_actors": list(raw.get("bypass_actors") or []),
        "conditions": {
            "ref_name": {
                "include": list(ref_name.get("include") or []),
                "exclude": list(ref_name.get("exclude") or []),
            }
        },
        "rules": normalized_rules,
    }


def run_gh_api(
    endpoint: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
) -> Any:
    """Invoke `gh api` and return parsed JSON output."""
    cmd = [
        "gh",
        "api",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        f"X-GitHub-Api-Version: {GITHUB_API_VERSION}",
    ]
    if method != "GET":
        cmd.extend(["-X", method])
    cmd.append(endpoint)

    stdin_text: str | None = None
    if payload is not None:
        cmd.extend(["--input", "-"])
        stdin_text = json.dumps(payload, indent=2) + "\n"

    try:
        completed = subprocess.run(
            cmd,
            input=stdin_text,
            text=True,
            capture_output=True,
            check=False,
        )
    except FileNotFoundError as exc:
        raise RuntimeError(
            "GitHub CLI ('gh') is not installed or not on PATH. "
            "Install https://cli.github.com/ and authenticate with 'gh auth login'."
        ) from exc

    if completed.returncode != 0:
        detail = (
            completed.stderr.strip() or completed.stdout.strip() or f"exit {completed.returncode}"
        )
        raise RuntimeError(f"gh api {method} {endpoint} failed: {detail}")

    stdout = completed.stdout.strip()
    if not stdout:
        return None
    return json.loads(stdout)


def fetch_live_ruleset(repo: str, ruleset_name: str) -> dict[str, Any] | None:
    """Fetch the full live GitHub ruleset matching `ruleset_name`, or None if absent."""
    rulesets = run_gh_api(f"repos/{repo}/rulesets")
    if not isinstance(rulesets, list):
        raise RuntimeError(
            f"Unexpected response from repos/{repo}/rulesets: {type(rulesets).__name__}"
        )

    for item in rulesets:
        if (
            isinstance(item, dict)
            and item.get("name") == ruleset_name
            and item.get("target") == "branch"
        ):
            ruleset_id = item.get("id")
            if ruleset_id is None:
                return item
            full_ruleset = run_gh_api(f"repos/{repo}/rulesets/{ruleset_id}")
            if not isinstance(full_ruleset, dict):
                raise RuntimeError(f"Unexpected response from repos/{repo}/rulesets/{ruleset_id}")
            return full_ruleset

    return None


def diff_rulesets(desired: dict[str, Any], live: dict[str, Any] | None) -> tuple[bool, str]:
    """Compare desired spec against live ruleset and return (in_sync, unified_diff)."""
    desired_norm = normalize_ruleset_for_comparison(desired)
    desired_lines = (json.dumps(desired_norm, indent=2, sort_keys=True) + "\n").splitlines(
        keepends=True
    )

    if live is None:
        live_lines = ["{}\n"]
        diff_text = "".join(
            difflib.unified_diff(
                live_lines,
                desired_lines,
                fromfile="live (missing)",
                tofile="desired (.github/rulesets/main-branch-protection.json)",
            )
        )
        return False, diff_text

    live_norm = normalize_ruleset_for_comparison(live)
    if live_norm == desired_norm:
        return True, ""

    live_lines = (json.dumps(live_norm, indent=2, sort_keys=True) + "\n").splitlines(keepends=True)
    diff_text = "".join(
        difflib.unified_diff(
            live_lines,
            desired_lines,
            fromfile=f"live (id={live.get('id')})",
            tofile="desired (.github/rulesets/main-branch-protection.json)",
        )
    )
    return False, diff_text


def fetch_classic_branch_protection(
    repo: str,
    branch: str = DEFAULT_BRANCH,
) -> dict[str, Any] | None:
    """Inspect classic branch protection on `branch` via `gh api`; return details if enabled."""
    branch_data = run_gh_api(f"repos/{repo}/branches/{branch}")
    if not isinstance(branch_data, dict):
        raise RuntimeError(
            f"Unexpected response from repos/{repo}/branches/{branch}: {type(branch_data).__name__}"
        )

    protection = branch_data.get("protection")
    if not isinstance(protection, dict) or protection.get("enabled") is not True:
        return None

    rsc = protection.get("required_status_checks")
    rsc_dict = rsc if isinstance(rsc, dict) else {}
    enforcement_level = rsc_dict.get("enforcement_level")
    raw_contexts = rsc_dict.get("contexts")
    contexts: list[str] = []
    if isinstance(raw_contexts, list):
        contexts = [str(ctx) for ctx in raw_contexts if isinstance(ctx, str) and ctx.strip()]
    if not contexts and isinstance(rsc_dict.get("checks"), list):
        contexts = [
            str(item["context"])
            for item in rsc_dict["checks"]
            if isinstance(item, dict)
            and isinstance(item.get("context"), str)
            and item["context"].strip()
        ]

    return {
        "branch": branch,
        "enabled": True,
        "enforcement_level": str(enforcement_level) if enforcement_level is not None else "unknown",
        "contexts": sorted(set(contexts)),
    }


def format_classic_branch_protection_warning(
    repo: str,
    classic_protection: dict[str, Any],
) -> str:
    """Format an actionable warning when legacy classic branch protection is still enabled."""
    branch = str(classic_protection.get("branch") or DEFAULT_BRANCH)
    enforcement_level = str(classic_protection.get("enforcement_level") or "unknown")
    contexts = list(classic_protection.get("contexts") or [])
    contexts_text = ", ".join(contexts) if contexts else "(none listed)"
    lines = [
        f"⚠️ Legacy classic branch protection is still enabled on '{branch}' for {repo} "
        f"(enforcement_level={enforcement_level}; contexts: {contexts_text}).",
        "   After verifying the active 'Main Branch Protection' ruleset is in sync, retire the "
        "legacy classic rule so only the versioned ruleset governs merges:",
        f"   1. Verify active ruleset: gh api -H 'Accept: application/vnd.github+json' repos/{repo}/rulesets",
        f"   2. Remove classic rule in GitHub UI (Settings -> Branches -> Branch protection rules -> {branch} -> Delete) "
        f"or via CLI: gh api -X DELETE repos/{repo}/branches/{branch}/protection",
        f"   3. Confirm removal: gh api repos/{repo}/branches/{branch} --jq '.protection' "
        "(expect enabled: false) and re-run python3 scripts/sync_branch_protection.py --diff",
    ]
    return "\n".join(lines)


def apply_ruleset(
    repo: str,
    desired: dict[str, Any],
    live: dict[str, Any] | None,
) -> tuple[str, dict[str, Any]]:
    """Create or update the live GitHub repository ruleset via `gh api`."""
    if live is None:
        result = run_gh_api(f"repos/{repo}/rulesets", method="POST", payload=desired)
        return "created", result if isinstance(result, dict) else {}

    ruleset_id = live.get("id")
    if ruleset_id is None:
        raise RuntimeError("Live ruleset is missing 'id'; cannot update.")
    result = run_gh_api(f"repos/{repo}/rulesets/{ruleset_id}", method="PUT", payload=desired)
    return "updated", result if isinstance(result, dict) else {}


def delete_classic_branch_protection(
    repo: str,
    branch: str = DEFAULT_BRANCH,
) -> None:
    """Delete legacy classic branch protection on `branch` via `gh api`."""
    run_gh_api(f"repos/{repo}/branches/{branch}/protection", method="DELETE")


def retire_classic_branch_protection(
    repo: str,
    spec: dict[str, Any],
    branch: str = DEFAULT_BRANCH,
) -> tuple[int, str, str]:
    """Delete legacy classic branch protection only after confirming the active ruleset is in sync.

    Returns (exit_code, stdout_message, stderr_message).
    """
    ruleset_name = str(spec["name"])
    try:
        live = fetch_live_ruleset(repo, ruleset_name)
    except RuntimeError as exc:
        return 1, "", f"❌ Refusing to retire legacy classic branch protection: {exc}\n"

    in_sync, diff_text = diff_rulesets(spec, live)
    if live is None:
        return (
            1,
            "",
            f"❌ Refusing to retire legacy classic branch protection on '{branch}' for {repo}: "
            f"live ruleset {ruleset_name!r} is missing.\n{diff_text}",
        )
    if live.get("enforcement") != "active":
        return (
            1,
            "",
            f"❌ Refusing to retire legacy classic branch protection on '{branch}' for {repo}: "
            f"live ruleset {ruleset_name!r} (id={live.get('id')}) is not active "
            f"(enforcement={live.get('enforcement')!r}).\n",
        )
    if not in_sync:
        return (
            1,
            "",
            f"❌ Refusing to retire legacy classic branch protection on '{branch}' for {repo}: "
            f"live ruleset {ruleset_name!r} (id={live.get('id')}) is drifted from the spec.\n"
            f"{diff_text}",
        )

    try:
        classic = fetch_classic_branch_protection(repo, branch)
    except RuntimeError as exc:
        return (
            1,
            "",
            f"❌ Could not inspect legacy classic branch protection on '{branch}': {exc}\n",
        )

    if classic is None:
        return (
            0,
            f"✅ Legacy classic branch protection on '{branch}' for {repo} is already disabled "
            f"(active ruleset {ruleset_name!r} id={live.get('id')} verified in sync).\n",
            "",
        )

    try:
        delete_classic_branch_protection(repo, branch)
    except RuntimeError as exc:
        return (
            1,
            "",
            f"❌ Failed to delete legacy classic branch protection on '{branch}' for {repo}: {exc}\n",
        )

    try:
        remaining = fetch_classic_branch_protection(repo, branch)
    except RuntimeError as exc:
        return (
            1,
            "",
            f"❌ Deleted legacy classic branch protection on '{branch}' for {repo}, "
            f"but failed to verify removal: {exc}\n",
        )

    if remaining is not None:
        return (
            1,
            "",
            f"❌ Legacy classic branch protection on '{branch}' for {repo} is still enabled "
            "after DELETE.\n",
        )

    return (
        0,
        f"✅ Retired legacy classic branch protection on '{branch}' for {repo} "
        f"(verified active ruleset {ruleset_name!r} id={live.get('id')} in sync and "
        "protection.enabled=false).\n",
        "",
    )


def ensure_alert_label(repo: str, label: str = ALERT_ISSUE_LABEL) -> None:
    """Best-effort ensure the drift alert label exists on the repository."""
    try:
        run_gh_api(
            f"repos/{repo}/labels",
            method="POST",
            payload={
                "name": label,
                "color": ALERT_ISSUE_LABEL_COLOR,
                "description": ALERT_ISSUE_LABEL_DESCRIPTION,
            },
        )
    except RuntimeError as exc:
        message = str(exc).lower()
        if "already_exists" in message or "http 422" in message or "422" in message:
            return
        print(f"⚠️ Could not ensure label {label!r} on {repo}: {exc}", file=sys.stderr)


def find_open_alert_issues(repo: str, label: str = ALERT_ISSUE_LABEL) -> list[dict[str, Any]]:
    """Return open branch-protection drift tracking issues (excluding pull requests)."""
    items = run_gh_api(f"repos/{repo}/issues?state=open&per_page=100")
    if not isinstance(items, list):
        raise RuntimeError(f"Unexpected response from repos/{repo}/issues: {type(items).__name__}")

    matches: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict) or "pull_request" in item:
            continue
        body = str(item.get("body") or "")
        title = str(item.get("title") or "")
        labels = item.get("labels") or []
        label_names = {
            str(entry.get("name"))
            for entry in labels
            if isinstance(entry, dict) and entry.get("name")
        }
        if ALERT_ISSUE_MARKER in body or title == ALERT_ISSUE_TITLE or label in label_names:
            matches.append(item)

    matches.sort(key=lambda issue: int(issue.get("number") or 0))
    return matches


def build_alert_issue_body(
    *,
    event_name: str,
    mode: str,
    failure_kind: str,
    outcome: str,
    remediation: str,
    run_url: str = "",
    diff_text: str = "",
    classic_warning: str = "",
) -> str:
    """Build deterministic Markdown body for the deduplicated branch protection alert issue."""
    lines = [
        ALERT_ISSUE_MARKER,
        "## Main Branch Protection Alert",
        "",
        "Automated branch protection audit detected a problem that requires attention.",
        "",
        "| Field | Value |",
        "| --- | --- |",
        f"| Trigger event | `{event_name}` |",
        f"| Operation mode | `{mode}` |",
        f"| Failure kind | `{failure_kind}` |",
        f"| Outcome | {outcome} |",
        "| Ruleset spec | `.github/rulesets/main-branch-protection.json` |",
    ]
    if run_url:
        lines.append(f"| Workflow run | {run_url} |")

    if diff_text.strip():
        lines.extend(
            [
                "",
                "### Unified Diff",
                "",
                "```diff",
                diff_text.rstrip(),
                "```",
            ]
        )

    if classic_warning.strip():
        lines.extend(
            [
                "",
                "### Legacy Classic Branch Protection Warning",
                "",
                "```text",
                classic_warning.rstrip(),
                "```",
            ]
        )

    if remediation.strip():
        lines.extend(
            [
                "",
                "### Remediation",
                "",
                remediation.strip(),
            ]
        )

    lines.extend(
        [
            "",
            "_This issue is managed automatically by `.github/workflows/sync_branch_protection.yml` "
            "and will close automatically once a clean `--diff` run confirms live rulesets are in sync._",
            "",
        ]
    )
    return "\n".join(lines)


def reconcile_alert_issue(
    repo: str,
    *,
    status: str,
    event_name: str = "workflow_dispatch",
    mode: str = "diff",
    failure_kind: str = "none",
    outcome: str = "",
    remediation: str = "",
    run_url: str = "",
    diff_text: str = "",
    classic_warning: str = "",
    label: str = ALERT_ISSUE_LABEL,
) -> tuple[str, list[int]]:
    """Open, update, or close the deduplicated branch protection tracking issue.

    Returns (action, issue_numbers) where action is one of:
    'created', 'updated', 'closed', or 'noop'.
    """
    open_issues = find_open_alert_issues(repo, label=label)

    if status == "ok":
        if not open_issues:
            return "noop", []
        closed_numbers: list[int] = []
        close_comment = (
            "Resolved: `Sync & Audit Branch Protection Ruleset` confirmed the live "
            "`Main Branch Protection` ruleset matches `.github/rulesets/main-branch-protection.json`."
        )
        if run_url:
            close_comment += f"\n\nVerified in workflow run: {run_url}"
        for issue in open_issues:
            number = int(issue["number"])
            run_gh_api(
                f"repos/{repo}/issues/{number}/comments",
                method="POST",
                payload={"body": close_comment},
            )
            run_gh_api(
                f"repos/{repo}/issues/{number}",
                method="PATCH",
                payload={"state": "closed", "state_reason": "completed"},
            )
            closed_numbers.append(number)
        return "closed", closed_numbers

    if status != "alert":
        raise ValueError(f"Unsupported alert status: {status!r} (expected 'ok' or 'alert').")

    ensure_alert_label(repo, label=label)
    body = build_alert_issue_body(
        event_name=event_name,
        mode=mode,
        failure_kind=failure_kind,
        outcome=outcome or "Branch protection ruleset drift or token failure",
        remediation=remediation,
        run_url=run_url,
        diff_text=diff_text,
        classic_warning=classic_warning,
    )

    if open_issues:
        primary = open_issues[0]
        number = int(primary["number"])
        existing_labels = [
            str(entry.get("name"))
            for entry in (primary.get("labels") or [])
            if isinstance(entry, dict) and entry.get("name")
        ]
        labels = sorted(set(existing_labels) | {label})
        run_gh_api(
            f"repos/{repo}/issues/{number}",
            method="PATCH",
            payload={
                "title": ALERT_ISSUE_TITLE,
                "body": body,
                "labels": labels,
            },
        )
        return "updated", [number]

    created = run_gh_api(
        f"repos/{repo}/issues",
        method="POST",
        payload={
            "title": ALERT_ISSUE_TITLE,
            "body": body,
            "labels": [label],
        },
    )
    created_number = (
        int(created["number"]) if isinstance(created, dict) and "number" in created else 0
    )
    return "created", [created_number] if created_number else []


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Validate, diff, and sync .github/rulesets/main-branch-protection.json "
            "against GitHub repository rulesets via `gh api`."
        )
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--validate",
        action="store_true",
        help="Validate the local ruleset JSON spec and workflow aggregator parity offline.",
    )
    mode.add_argument(
        "--diff",
        action="store_true",
        help="Compare the local ruleset spec against the live GitHub ruleset (default).",
    )
    mode.add_argument(
        "--apply",
        action="store_true",
        help="Create or update the live GitHub ruleset to match the local spec (admin only).",
    )
    mode.add_argument(
        "--sync-alert-issue",
        action="store_true",
        help="Create, update, or close the deduplicated GitHub drift/auth tracking issue.",
    )
    parser.add_argument(
        "--retire-classic",
        action="store_true",
        help=(
            "Delete legacy classic branch protection on main ONLY after confirming the active "
            "'Main Branch Protection' ruleset is in sync (standalone or combined with --apply)."
        ),
    )
    parser.add_argument(
        "--repo",
        default=DEFAULT_REPO,
        help=f"GitHub repository in owner/repo format (default: {DEFAULT_REPO}).",
    )
    parser.add_argument(
        "--spec",
        type=Path,
        default=DEFAULT_SPEC_PATH,
        help=f"Path to declarative ruleset JSON spec (default: {DEFAULT_SPEC_PATH}).",
    )
    parser.add_argument(
        "--skip-workflow-check",
        action="store_true",
        help="Skip cross-checking required status checks against .github/workflows/*.yml.",
    )
    parser.add_argument(
        "--alert-status",
        choices=("ok", "alert"),
        default="ok",
        help="Alert reconciliation status for --sync-alert-issue ('ok' closes, 'alert' opens/updates).",
    )
    parser.add_argument(
        "--alert-event",
        default="workflow_dispatch",
        help="Trigger event name for --sync-alert-issue.",
    )
    parser.add_argument(
        "--alert-mode",
        default="diff",
        help="Workflow operation mode for --sync-alert-issue.",
    )
    parser.add_argument(
        "--alert-failure-kind",
        default="none",
        help="Failure classification for --sync-alert-issue (e.g. drift, auth, missing_token).",
    )
    parser.add_argument(
        "--alert-outcome",
        default="",
        help="Human-readable outcome summary for --sync-alert-issue.",
    )
    parser.add_argument(
        "--alert-remediation",
        default="",
        help="Remediation guidance for --sync-alert-issue.",
    )
    parser.add_argument(
        "--alert-run-url",
        default="",
        help="GitHub Actions workflow run URL for --sync-alert-issue.",
    )
    parser.add_argument(
        "--alert-diff-file",
        type=Path,
        default=None,
        help="Optional file containing unified diff text for --sync-alert-issue.",
    )
    parser.add_argument(
        "--alert-classic-file",
        type=Path,
        default=None,
        help="Optional file containing legacy classic protection warning text for --sync-alert-issue.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.retire_classic and (args.validate or args.diff or args.sync_alert_issue):
        parser.error(
            "--retire-classic cannot be combined with --validate, --diff, or --sync-alert-issue."
        )

    if args.sync_alert_issue:
        diff_text = ""
        classic_warning = ""
        try:
            if args.alert_diff_file is not None and args.alert_diff_file.is_file():
                diff_text = args.alert_diff_file.read_text(encoding="utf-8")
            if args.alert_classic_file is not None and args.alert_classic_file.is_file():
                classic_warning = args.alert_classic_file.read_text(encoding="utf-8")
            action, numbers = reconcile_alert_issue(
                args.repo,
                status=args.alert_status,
                event_name=args.alert_event,
                mode=args.alert_mode,
                failure_kind=args.alert_failure_kind,
                outcome=args.alert_outcome,
                remediation=args.alert_remediation,
                run_url=args.alert_run_url,
                diff_text=diff_text,
                classic_warning=classic_warning,
            )
        except (OSError, ValueError, RuntimeError) as exc:
            print(f"❌ Failed to reconcile branch protection alert issue: {exc}", file=sys.stderr)
            return 1

        if action == "noop":
            print(f"✅ No open branch protection alert issues to close on {args.repo}.")
        else:
            nums = ", ".join(f"#{n}" for n in numbers)
            print(f"✅ Branch protection alert issue {action} on {args.repo}: {nums}.")
        return 0

    try:
        spec = load_ruleset_spec(args.spec)
        expected_contexts = (
            None if args.skip_workflow_check else extract_workflow_aggregator_names(REPO_ROOT)
        )
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"❌ Failed to load ruleset configuration: {exc}", file=sys.stderr)
        return 1

    errors = validate_ruleset_spec(spec, expected_contexts=expected_contexts)
    if errors:
        print("❌ Ruleset specification validation failed:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    if args.validate:
        print(f"✅ Ruleset specification {args.spec} is valid and matches workflow aggregators.")
        return 0

    if args.retire_classic and not args.apply:
        rc, out_msg, err_msg = retire_classic_branch_protection(args.repo, spec, DEFAULT_BRANCH)
        if out_msg:
            print(out_msg, end="")
        if err_msg:
            print(err_msg, file=sys.stderr, end="")
        return rc

    ruleset_name = str(spec["name"])
    try:
        live = fetch_live_ruleset(args.repo, ruleset_name)
    except RuntimeError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1

    in_sync, diff_text = diff_rulesets(spec, live)

    if args.apply:
        if in_sync and live is not None:
            print(
                f"✅ Live ruleset {ruleset_name!r} (id={live.get('id')}) on {args.repo} "
                "is already in sync."
            )
        else:
            try:
                action, result = apply_ruleset(args.repo, spec, live)
            except RuntimeError as exc:
                print(f"❌ {exc}", file=sys.stderr)
                return 1
            print(
                f"✅ Successfully {action} ruleset {ruleset_name!r} (id={result.get('id')}) "
                f"on {args.repo}."
            )

        if args.retire_classic:
            rc, out_msg, err_msg = retire_classic_branch_protection(args.repo, spec, DEFAULT_BRANCH)
            if out_msg:
                print(out_msg, end="")
            if err_msg:
                print(err_msg, file=sys.stderr, end="")
            return rc
        return 0

    # Default mode: --diff
    classic_warning: str | None = None
    try:
        classic_protection = fetch_classic_branch_protection(args.repo, DEFAULT_BRANCH)
        if classic_protection is not None:
            classic_warning = format_classic_branch_protection_warning(
                args.repo, classic_protection
            )
    except RuntimeError as exc:
        classic_warning = (
            f"⚠️ Could not inspect legacy classic branch protection on '{DEFAULT_BRANCH}': {exc}"
        )

    if in_sync and live is not None:
        print(
            f"✅ Live ruleset {ruleset_name!r} (id={live.get('id')}) on {args.repo} "
            "matches the versioned specification."
        )
        if classic_warning:
            print(classic_warning, file=sys.stderr)
        return 0

    print(
        f"⚠️ Live ruleset {ruleset_name!r} on {args.repo} is out of sync with {args.spec}:",
        file=sys.stderr,
    )
    print(diff_text, file=sys.stderr, end="")
    if classic_warning:
        print(classic_warning, file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

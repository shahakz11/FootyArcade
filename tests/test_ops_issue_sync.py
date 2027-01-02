"""Unit tests for scripts/ops_issue_sync.py and .github/workflows/ops_watchdog.yml."""

from __future__ import annotations

import re
import tempfile
import unittest
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from scripts.ops_issue_sync import (
    DEFAULT_LABELS,
    DEFAULT_OPEN_PULLS_MAX_PAGES,
    MONITORED_WORKFLOWS,
    UNMONITORED_SCHEDULED_WORKFLOWS,
    _list_open_issues,
    audit_dirty_prs,
    audit_monitored_workflows,
    audit_worker_drift,
    build_issue_marker,
    ensure_label,
    find_open_issues_by_key,
    reconcile_issue,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


def _strip_unquoted_yaml_comment(raw: str) -> str:
    """Strip a trailing `# ...` YAML comment when outside single or double quotes."""
    in_single = False
    in_double = False
    i = 0
    while i < len(raw):
        ch = raw[i]
        if ch == "'" and not in_double:
            if in_single and i + 1 < len(raw) and raw[i + 1] == "'":
                i += 2
                continue
            in_single = not in_single
        elif ch == '"' and not in_single:
            if ch == '"' and (i == 0 or raw[i - 1] != "\\"):
                in_double = not in_double
        elif ch == "#" and not in_single and not in_double:
            if i == 0 or raw[i - 1].isspace():
                return raw[:i].rstrip()
        i += 1
    return raw.strip()


def _unquote_yaml_scalar(raw: str) -> str:
    """Parse a single-line YAML scalar (unquoted, single-quoted, or double-quoted)."""
    value = _strip_unquoted_yaml_comment(raw).strip()
    if len(value) >= 2 and value[0] == "'" and value[-1] == "'":
        return value[1:-1].replace("''", "'")
    if len(value) >= 2 and value[0] == '"' and value[-1] == '"':
        inner = value[1:-1]
        return (
            inner.replace('\\"', '"')
            .replace("\\\\", "\\")
            .replace("\\n", "\n")
            .replace("\\t", "\t")
        )
    return value


def _split_yaml_flow_sequence(raw: str) -> list[str]:
    """Split an inline YAML flow sequence (`[a, 'b', "c"]`) into unquoted scalar items."""
    text = _strip_unquoted_yaml_comment(raw).strip()
    if not (text.startswith("[") and text.endswith("]")):
        return []
    inner = text[1:-1].strip()
    if not inner:
        return []
    items: list[str] = []
    buf: list[str] = []
    in_single = False
    in_double = False
    i = 0
    while i < len(inner):
        ch = inner[i]
        if ch == "'" and not in_double:
            if in_single and i + 1 < len(inner) and inner[i + 1] == "'":
                buf.append("''")
                i += 2
                continue
            in_single = not in_single
            buf.append(ch)
        elif ch == '"' and not in_single:
            if i == 0 or inner[i - 1] != "\\":
                in_double = not in_double
            buf.append(ch)
        elif ch == "," and not in_single and not in_double:
            item = _unquote_yaml_scalar("".join(buf))
            if item:
                items.append(item)
            buf = []
        else:
            buf.append(ch)
        i += 1
    tail = _unquote_yaml_scalar("".join(buf))
    if tail:
        items.append(tail)
    return items


def parse_workflow_metadata(text: str) -> dict[str, Any]:
    """Extract top-level `name` and whether top-level `on` includes a `schedule` trigger."""
    workflow_name: str | None = None
    has_schedule = False
    in_on_block = False
    on_child_indent: int | None = None

    for raw_line in text.splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue

        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if indent == 0:
            in_on_block = False
            on_child_indent = None

            name_match = re.match(r"^(?:name|'name'|\"name\")\s*:\s*(.*)$", raw_line)
            if name_match:
                parsed_name = _unquote_yaml_scalar(name_match.group(1))
                if parsed_name:
                    workflow_name = parsed_name
                continue

            on_match = re.match(r"^(?:on|'on'|\"on\")\s*:\s*(.*)$", raw_line)
            if on_match:
                rest = _strip_unquoted_yaml_comment(on_match.group(1)).strip()
                if not rest:
                    in_on_block = True
                elif rest.startswith("["):
                    events = _split_yaml_flow_sequence(rest)
                    if "schedule" in events:
                        has_schedule = True
                elif rest.startswith("{"):
                    if re.search(r"(?:^|[{,\s])(?:schedule|'schedule'|\"schedule\")\s*:", rest):
                        has_schedule = True
                elif _unquote_yaml_scalar(rest) == "schedule":
                    has_schedule = True
            continue

        if in_on_block:
            if on_child_indent is None:
                on_child_indent = indent
            if indent == on_child_indent and re.match(
                r"^(?:schedule|'schedule'|\"schedule\")\s*:", stripped
            ):
                has_schedule = True

    return {"name": workflow_name, "has_schedule": has_schedule}


def parse_workflow_run_workflows(text: str) -> list[str]:
    """Extract workflow names listed under `on.workflow_run.workflows` using stdlib only."""
    workflows: list[str] = []
    in_on_block = False
    on_child_indent: int | None = None
    in_workflow_run = False
    workflow_run_child_indent: int | None = None
    in_workflows_list = False
    workflows_key_indent: int | None = None

    for raw_line in text.splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue

        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if indent == 0:
            in_on_block = False
            on_child_indent = None
            in_workflow_run = False
            workflow_run_child_indent = None
            in_workflows_list = False
            workflows_key_indent = None

            on_match = re.match(r"^(?:on|'on'|\"on\")\s*:\s*(.*)$", raw_line)
            if on_match and not _strip_unquoted_yaml_comment(on_match.group(1)).strip():
                in_on_block = True
            continue

        if not in_on_block:
            continue

        if on_child_indent is None:
            on_child_indent = indent

        if indent == on_child_indent:
            in_workflow_run = False
            workflow_run_child_indent = None
            in_workflows_list = False
            workflows_key_indent = None
            if re.match(r"^(?:workflow_run|'workflow_run'|\"workflow_run\")\s*:\s*$", stripped):
                in_workflow_run = True
            continue

        if not in_workflow_run:
            continue

        if in_workflows_list and workflows_key_indent is not None:
            if indent <= workflows_key_indent and not stripped.startswith("-"):
                in_workflows_list = False
                workflows_key_indent = None
            elif stripped.startswith("-"):
                item = _unquote_yaml_scalar(stripped[1:].strip())
                if item:
                    workflows.append(item)
                continue

        if workflow_run_child_indent is None:
            workflow_run_child_indent = indent

        if indent == workflow_run_child_indent:
            wf_match = re.match(r"^(?:workflows|'workflows'|\"workflows\")\s*:\s*(.*)$", stripped)
            if wf_match:
                rest = _strip_unquoted_yaml_comment(wf_match.group(1)).strip()
                if rest.startswith("["):
                    workflows.extend(_split_yaml_flow_sequence(rest))
                elif not rest:
                    in_workflows_list = True
                    workflows_key_indent = indent

    return workflows


def find_scheduled_workflow_parity_errors(
    workflows_dir: Path,
    monitored_workflows: Sequence[Mapping[str, Any]],
    unmonitored_scheduled_workflows: Mapping[str, str],
    *,
    watchdog_filename: str = "ops_watchdog.yml",
) -> list[str]:
    """Validate two-way parity between scheduled workflows, MONITORED_WORKFLOWS, and ops_watchdog."""
    errors: list[str] = []

    workflow_files = sorted(
        p for p in workflows_dir.iterdir() if p.is_file() and p.suffix in {".yml", ".yaml"}
    )
    all_workflow_names: dict[str, list[str]] = {}
    scheduled_files: dict[str, str | None] = {}

    for wf_path in workflow_files:
        meta = parse_workflow_metadata(wf_path.read_text(encoding="utf-8"))
        wf_name = meta["name"]
        if wf_name:
            all_workflow_names.setdefault(wf_name, []).append(wf_path.name)
        if meta["has_schedule"]:
            scheduled_files[wf_path.name] = wf_name

    # Validate allowlist rationales
    for filename, rationale in sorted(unmonitored_scheduled_workflows.items()):
        if not str(rationale).strip():
            errors.append(
                f"Allowlisted workflow {filename!r} in UNMONITORED_SCHEDULED_WORKFLOWS must "
                "include a non-empty rationale."
            )

    monitored_names_list = [str(spec["name"]) for spec in monitored_workflows]
    monitored_names = set(monitored_names_list)
    if len(monitored_names) != len(monitored_names_list):
        seen: set[str] = set()
        dupes = sorted(
            {name for name in monitored_names_list if name in seen or seen.add(name)}  # type: ignore[func-returns-value]
        )
        errors.append(f"Duplicate workflow names in MONITORED_WORKFLOWS: {dupes}")

    # Invariant 1: Every scheduled workflow not allowlisted is registered in MONITORED_WORKFLOWS.
    for filename, wf_name in sorted(scheduled_files.items()):
        if filename in unmonitored_scheduled_workflows:
            continue
        if not wf_name:
            errors.append(
                f"Scheduled workflow {filename!r} is missing a top-level `name:` field and "
                "cannot be matched in MONITORED_WORKFLOWS."
            )
            continue
        if wf_name not in monitored_names:
            errors.append(
                f"Scheduled workflow {filename!r} (name={wf_name!r}) is not registered in "
                "MONITORED_WORKFLOWS (scripts/ops_issue_sync.py) and not allowlisted in "
                "UNMONITORED_SCHEDULED_WORKFLOWS."
            )

    # Invariant 2: Every entry in MONITORED_WORKFLOWS matches an existing workflow file `name:`.
    for wf_name in sorted(monitored_names):
        if wf_name not in all_workflow_names:
            errors.append(
                f"MONITORED_WORKFLOWS entry {wf_name!r} does not match any top-level `name:` "
                f"in {workflows_dir}."
            )

    # Invariant 3: ops_watchdog.yml `on.workflow_run.workflows` equals MONITORED_WORKFLOWS names.
    watchdog_path = workflows_dir / watchdog_filename
    if not watchdog_path.is_file():
        errors.append(f"Watchdog workflow file not found: {watchdog_path}")
    else:
        watchdog_names_list = parse_workflow_run_workflows(
            watchdog_path.read_text(encoding="utf-8")
        )
        watchdog_names = set(watchdog_names_list)
        if len(watchdog_names) != len(watchdog_names_list):
            seen_wd: set[str] = set()
            dupes_wd = sorted(
                {name for name in watchdog_names_list if name in seen_wd or seen_wd.add(name)}  # type: ignore[func-returns-value]
            )
            errors.append(
                f"Duplicate workflow names in {watchdog_filename} `on.workflow_run.workflows`: "
                f"{dupes_wd}"
            )
        missing_in_watchdog = sorted(monitored_names - watchdog_names)
        if missing_in_watchdog:
            errors.append(
                f"Workflows in MONITORED_WORKFLOWS missing from {watchdog_filename} "
                f"`on.workflow_run.workflows`: {missing_in_watchdog}"
            )
        extra_in_watchdog = sorted(watchdog_names - monitored_names)
        if extra_in_watchdog:
            errors.append(
                f"Extra or stale workflows in {watchdog_filename} `on.workflow_run.workflows` "
                f"not in MONITORED_WORKFLOWS: {extra_in_watchdog}"
            )

    return errors


class TestOpsIssueSync(unittest.TestCase):
    def test_reconcile_issue_create_noop_update_close_and_dry_run(self):
        calls: list[tuple[str, str, dict[str, Any] | None]] = []
        issues_state: list[dict[str, Any]] = []

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            calls.append((method, endpoint, payload))
            if method == "POST" and endpoint.endswith("/labels"):
                return {"name": payload["name"] if payload else ""}
            if method == "POST" and endpoint.endswith("/issues"):
                created = {
                    "number": 101,
                    "title": payload["title"],
                    "body": payload["body"],
                    "labels": [{"name": n} for n in payload["labels"]],
                    "user": {"login": "github-actions[bot]"},
                }
                issues_state.append(created)
                return created
            if method == "PATCH" and endpoint.endswith("/issues/101"):
                if payload and payload.get("state") == "closed":
                    issues_state.clear()
                else:
                    issues_state[0].update(
                        {
                            "title": payload["title"],
                            "body": payload["body"],
                            "labels": [{"name": n} for n in payload["labels"]],
                        }
                    )
                return {"number": 101}
            if method == "POST" and endpoint.endswith("/issues/101/comments"):
                return {"id": 1}
            return None

        # Dry run create does not mutate
        dry = reconcile_issue(
            "owner/repo",
            key="workflow:daily-puzzle-ai-audit",
            title="[Ops] Workflow failing: Daily Puzzle AI Audit",
            body="Failure details 1",
            labels=["sev:p1-degraded", "domain:ai-audits"],
            status="alert",
            dry_run=True,
            open_issues=issues_state,
            api_fn=fake_api,
        )
        self.assertEqual(dry["action"], "would_create")
        self.assertEqual(calls, [])

        # Real create
        created = reconcile_issue(
            "owner/repo",
            key="workflow:daily-puzzle-ai-audit",
            title="[Ops] Workflow failing: Daily Puzzle AI Audit",
            body="Failure details 1",
            labels=["sev:p1-degraded", "domain:ai-audits"],
            status="alert",
            open_issues=issues_state,
            api_fn=fake_api,
        )
        self.assertEqual(created["action"], "created")
        self.assertEqual(created["issues"], [101])
        self.assertIn(build_issue_marker("workflow:daily-puzzle-ai-audit"), issues_state[0]["body"])

        # Identical rerun -> noop (no PATCH/POST churn)
        calls.clear()
        noop = reconcile_issue(
            "owner/repo",
            key="workflow:daily-puzzle-ai-audit",
            title="[Ops] Workflow failing: Daily Puzzle AI Audit",
            body="Failure details 1",
            labels=["sev:p1-degraded", "domain:ai-audits"],
            status="alert",
            open_issues=issues_state,
            api_fn=fake_api,
        )
        self.assertEqual(noop["action"], "noop")
        self.assertEqual(calls, [])

        # Changed body -> update
        updated = reconcile_issue(
            "owner/repo",
            key="workflow:daily-puzzle-ai-audit",
            title="[Ops] Workflow failing: Daily Puzzle AI Audit",
            body="Failure details 2",
            labels=["sev:p1-degraded", "domain:ai-audits"],
            status="alert",
            open_issues=issues_state,
            api_fn=fake_api,
        )
        self.assertEqual(updated["action"], "updated")
        self.assertEqual(updated["issues"], [101])

        # Recovery -> close with comment
        closed = reconcile_issue(
            "owner/repo",
            key="workflow:daily-puzzle-ai-audit",
            title="[Ops] Workflow failing: Daily Puzzle AI Audit",
            body="",
            labels=["sev:p1-degraded"],
            status="ok",
            close_comment="Resolved cleanly.",
            open_issues=issues_state,
            api_fn=fake_api,
        )
        self.assertEqual(closed["action"], "closed")
        self.assertEqual(closed["issues"], [101])
        self.assertEqual(issues_state, [])

        # Recovery when already clean -> noop
        noop_ok = reconcile_issue(
            "owner/repo",
            key="workflow:daily-puzzle-ai-audit",
            title="ignored",
            body="",
            labels=[],
            status="ok",
            open_issues=issues_state,
            api_fn=fake_api,
        )
        self.assertEqual(noop_ok["action"], "noop")

    def test_audit_monitored_workflows_handles_failure_cancelled_recovery_and_staleness(self):
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        stale_ts = (now - timedelta(hours=36)).isoformat()
        fresh_ts = (now - timedelta(hours=1)).isoformat()

        open_issues: list[dict[str, Any]] = [
            {
                "number": 7,
                "title": "[Ops] Workflow failing: Daily Puzzle AI Audit",
                "body": f"{build_issue_marker('workflow:daily-puzzle-ai-audit')}\nold",
                "labels": [{"name": "source:ci-watchdog"}],
                "user": {"login": "github-actions[bot]"},
            }
        ]

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            if endpoint.startswith("repos/owner/repo/actions/workflows?"):
                return {
                    "workflows": [
                        {"id": 1, "name": "Deploy Playmaker to Firebase Hosting"},
                        {"id": 2, "name": "Daily Puzzle AI Audit"},
                        {"id": 3, "name": "Deploy Push Reminders Worker (Cloudflare D1)"},
                    ]
                }
            if "/workflows/1/runs?" in endpoint:
                # Latest run cancelled -> ignored; older success is 36h ago -> stale alert
                return {
                    "workflow_runs": [
                        {
                            "id": 102,
                            "conclusion": "cancelled",
                            "created_at": fresh_ts,
                            "updated_at": fresh_ts,
                            "head_sha": "abcdef123456",
                            "event": "push",
                            "html_url": "https://example.com/run/102",
                        },
                        {
                            "id": 101,
                            "conclusion": "success",
                            "created_at": stale_ts,
                            "updated_at": stale_ts,
                            "head_sha": "123456abcdef",
                            "event": "push",
                            "html_url": "https://example.com/run/101",
                        },
                    ]
                }
            if "/workflows/2/runs?" in endpoint:
                # Recovered to success -> closes open issue #7
                return {
                    "workflow_runs": [
                        {
                            "id": 201,
                            "conclusion": "success",
                            "created_at": fresh_ts,
                            "updated_at": fresh_ts,
                            "head_sha": "22222222",
                            "event": "schedule",
                            "html_url": "https://example.com/run/201",
                        }
                    ]
                }
            if "/workflows/3/runs?" in endpoint:
                # Failure -> creates new alert with status:blocked-human
                return {
                    "workflow_runs": [
                        {
                            "id": 301,
                            "conclusion": "failure",
                            "created_at": fresh_ts,
                            "updated_at": fresh_ts,
                            "head_sha": "33333333",
                            "event": "push",
                            "html_url": "https://example.com/run/301",
                        }
                    ]
                }
            return None

        results = audit_monitored_workflows(
            "owner/repo",
            now_utc=now,
            dry_run=True,
            open_issues=open_issues,
            api_fn=fake_api,
        )
        by_key = {item["key"]: item for item in results}
        self.assertEqual(by_key["workflow:deploy-hosting"]["status"], "ok")
        self.assertEqual(by_key["deploy:hosting-stale"]["status"], "alert")
        self.assertEqual(by_key["deploy:hosting-stale"]["action"], "would_create")
        self.assertEqual(by_key["workflow:daily-puzzle-ai-audit"]["status"], "ok")
        self.assertEqual(by_key["workflow:daily-puzzle-ai-audit"]["action"], "would_close")
        self.assertEqual(by_key["workflow:deploy-push-worker"]["status"], "alert")
        self.assertEqual(by_key["workflow:deploy-push-worker"]["action"], "would_create")

    def test_audit_dirty_prs_alerts_only_stale_dirty_prs(self):
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        stale_ts = (now - timedelta(hours=5)).isoformat()
        fresh_ts = (now - timedelta(minutes=30)).isoformat()

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            if endpoint.startswith("repos/owner/repo/pulls?"):
                return [{"number": 10}, {"number": 11}, {"number": 12}]
            if endpoint.endswith("/pulls/10"):
                return {
                    "number": 10,
                    "title": "Stale dirty PR",
                    "mergeable_state": "dirty",
                    "updated_at": stale_ts,
                    "head": {"ref": "feat/old"},
                }
            if endpoint.endswith("/pulls/11"):
                return {
                    "number": 11,
                    "title": "Fresh dirty PR",
                    "mergeable_state": "dirty",
                    "updated_at": fresh_ts,
                    "head": {"ref": "feat/new"},
                }
            if endpoint.endswith("/pulls/12"):
                return {
                    "number": 12,
                    "title": "Clean PR",
                    "mergeable_state": "clean",
                    "updated_at": stale_ts,
                    "head": {"ref": "feat/clean"},
                }
            return None

        alert = audit_dirty_prs(
            "owner/repo",
            now_utc=now,
            stale_hours=2.0,
            dry_run=True,
            open_issues=[],
            api_fn=fake_api,
        )
        self.assertEqual(alert["status"], "alert")
        self.assertEqual(alert["action"], "would_create")

    def test_ops_watchdog_workflow_structure(self):
        wf_path = REPO_ROOT / ".github" / "workflows" / "ops_watchdog.yml"
        self.assertTrue(wf_path.is_file(), "ops_watchdog.yml must exist")
        text = wf_path.read_text(encoding="utf-8")
        self.assertNotIn("pull_request:", text)
        self.assertIn("workflow_run:", text)
        self.assertIn("schedule:", text)
        self.assertIn("issues: write", text)
        self.assertIn("persist-credentials: false", text)
        self.assertIn("cancel-in-progress: true", text)
        self.assertIn("github.event_name != 'workflow_run'", text)
        self.assertIn("github.event.workflow_run.conclusion != 'cancelled'", text)
        self.assertIn("github.event.workflow_run.conclusion != 'skipped'", text)
        self.assertIn("python3 scripts/ops_issue_sync.py", text)
        for spec in MONITORED_WORKFLOWS:
            self.assertIn(spec["name"], text)

    def test_list_open_issues_paginates_past_100_items_and_deduplicates(self):
        requested_endpoints: list[str] = []
        created_issues: list[dict[str, Any]] = []
        updated_issues: list[tuple[str, dict[str, Any]]] = []
        marker = build_issue_marker("workflow:deploy-hosting")
        page2_issue = {
            "number": 205,
            "title": "[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
            "body": f"{marker}\nold body",
            "labels": [{"name": "source:ci-watchdog"}],
            "user": {"login": "github-actions[bot]"},
        }

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            requested_endpoints.append(f"{method} {endpoint}")
            if method == "GET" and endpoint.startswith("repos/owner/repo/issues?"):
                if endpoint.endswith("&page=1"):
                    # 100 items on page 1: 90 PRs (filtered out) + 10 unrelated issues
                    page1 = [
                        {"number": i, "title": f"PR {i}", "pull_request": {"url": f"pr/{i}"}}
                        for i in range(1, 91)
                    ]
                    page1.extend(
                        {"number": i, "title": f"Issue {i}", "body": "unrelated"}
                        for i in range(91, 101)
                    )
                    return page1
                if endpoint.endswith("&page=2"):
                    return [page2_issue]
                raise AssertionError(f"Unexpected page request: {endpoint}")
            if method == "POST" and endpoint.endswith("/labels"):
                return {"name": payload["name"] if payload else ""}
            if method == "POST" and endpoint.endswith("/issues"):
                created_issues.append(payload or {})
                return {"number": 999}
            if method == "PATCH" and endpoint.endswith("/issues/205"):
                updated_issues.append((endpoint, payload or {}))
                return {"number": 205}
            return None

        issues = _list_open_issues("owner/repo", api_fn=fake_api)
        self.assertEqual(len(issues), 11)
        self.assertIn(205, [item["number"] for item in issues])
        self.assertEqual(
            requested_endpoints,
            [
                "GET repos/owner/repo/issues?state=open&labels=source:ci-watchdog&per_page=100&page=1",
                "GET repos/owner/repo/issues?state=open&labels=source:ci-watchdog&per_page=100&page=2",
            ],
        )

        # reconcile_issue (fetching open_issues via _list_open_issues) updates #205 without duplicating
        result = reconcile_issue(
            "owner/repo",
            key="workflow:deploy-hosting",
            title="[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
            body="new failure details",
            labels=["sev:p0-outage", "domain:ci-ops"],
            status="alert",
            api_fn=fake_api,
        )
        self.assertEqual(result["action"], "updated")
        self.assertEqual(result["issues"], [205])
        self.assertEqual(created_issues, [])
        self.assertEqual(len(updated_issues), 1)

    def test_list_open_issues_enforces_max_pages_bound(self):
        pages_fetched = 0

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            nonlocal pages_fetched
            pages_fetched += 1
            base = (pages_fetched - 1) * 100
            return [{"number": base + i, "body": ""} for i in range(1, 101)]

        issues = _list_open_issues("owner/repo", max_pages=3, api_fn=fake_api)
        self.assertEqual(pages_fetched, 3)
        self.assertEqual(len(issues), 300)

    def test_audit_dirty_prs_paginates_past_30_and_100_prs(self):
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        stale_ts = (now - timedelta(hours=6)).isoformat()
        fresh_ts = (now - timedelta(minutes=20)).isoformat()
        pull_list_requests: list[str] = []
        created_payloads: list[dict[str, Any]] = []

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            if method == "GET" and endpoint.startswith("repos/owner/repo/pulls?"):
                pull_list_requests.append(endpoint)
                if endpoint.endswith("&page=1"):
                    return [{"number": i} for i in range(1, 101)]
                if endpoint.endswith("&page=2"):
                    return [{"number": 101}, {"number": 102}]
                raise AssertionError(f"Unexpected page request: {endpoint}")
            if method == "GET" and "/pulls/" in endpoint:
                pr_num = int(endpoint.rsplit("/", 1)[-1])
                if pr_num == 102:
                    return {
                        "number": 102,
                        "title": "Page-2 stale dirty PR",
                        "mergeable_state": "dirty",
                        "updated_at": stale_ts,
                        "head": {"ref": "feat/page-2-conflict"},
                    }
                return {
                    "number": pr_num,
                    "title": f"Clean PR {pr_num}",
                    "mergeable_state": "clean",
                    "updated_at": fresh_ts,
                    "head": {"ref": f"feat/clean-{pr_num}"},
                }
            if method == "POST" and endpoint.endswith("/labels"):
                return {"name": payload["name"] if payload else ""}
            if method == "POST" and endpoint.endswith("/issues"):
                created_payloads.append(payload or {})
                return {"number": 501}
            return None

        result = audit_dirty_prs(
            "owner/repo",
            now_utc=now,
            stale_hours=2.0,
            open_issues=[],
            api_fn=fake_api,
        )
        self.assertEqual(
            pull_list_requests,
            [
                "repos/owner/repo/pulls?state=open&base=main&per_page=100&page=1",
                "repos/owner/repo/pulls?state=open&base=main&per_page=100&page=2",
            ],
        )
        self.assertEqual(result["status"], "alert")
        self.assertEqual(result["action"], "created")
        self.assertEqual(len(created_payloads), 1)
        self.assertIn("#102", created_payloads[0]["body"])
        self.assertIn("Page-2 stale dirty PR", created_payloads[0]["body"])

    def test_audit_dirty_prs_enforces_max_pages_bound(self):
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        fresh_ts = (now - timedelta(minutes=10)).isoformat()
        list_calls = 0

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            nonlocal list_calls
            if endpoint.startswith("repos/owner/repo/pulls?"):
                list_calls += 1
                base = (list_calls - 1) * 100
                return [{"number": base + i} for i in range(1, 101)]
            if "/pulls/" in endpoint:
                pr_num = int(endpoint.rsplit("/", 1)[-1])
                return {
                    "number": pr_num,
                    "title": f"Clean PR {pr_num}",
                    "mergeable_state": "clean",
                    "updated_at": fresh_ts,
                    "head": {"ref": f"branch-{pr_num}"},
                }
            return None

        result = audit_dirty_prs(
            "owner/repo",
            now_utc=now,
            stale_hours=2.0,
            dry_run=True,
            open_issues=[],
            max_pages=2,
            api_fn=fake_api,
        )
        self.assertEqual(list_calls, 2)
        self.assertEqual(result["status"], "ok")

    def test_audit_monitored_workflows_handles_over_10_cancelled_runs_success_and_autoclose(self):
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        fresh_ts = (now - timedelta(hours=2)).isoformat()
        open_issues = [
            {
                "number": 42,
                "title": "[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
                "body": f"{build_issue_marker('workflow:deploy-hosting')}\nold failure",
                "labels": [{"name": "source:ci-watchdog"}],
                "user": {"login": "github-actions[bot]"},
            }
        ]
        cancelled_runs = [
            {
                "id": 1000 - i,
                "conclusion": "cancelled",
                "created_at": fresh_ts,
                "updated_at": fresh_ts,
                "head_sha": f"cancel{i:04d}",
                "event": "push",
                "html_url": f"https://example.com/run/{1000 - i}",
            }
            for i in range(12)
        ]
        success_run = {
            "id": 900,
            "conclusion": "success",
            "created_at": fresh_ts,
            "updated_at": fresh_ts,
            "head_sha": "good1234",
            "event": "push",
            "html_url": "https://example.com/run/900",
        }
        run_requests: list[str] = []

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            if endpoint.startswith("repos/owner/repo/actions/workflows?"):
                return {"workflows": [{"id": 1, "name": "Deploy Playmaker to Firebase Hosting"}]}
            if "/workflows/1/runs?" in endpoint:
                run_requests.append(endpoint)
                return {"workflow_runs": [*cancelled_runs, success_run]}
            return None

        results = audit_monitored_workflows(
            "owner/repo",
            now_utc=now,
            workflow_name="Deploy Playmaker to Firebase Hosting",
            dry_run=True,
            open_issues=open_issues,
            api_fn=fake_api,
        )
        by_key = {item["key"]: item for item in results}
        self.assertEqual(by_key["workflow:deploy-hosting"]["status"], "ok")
        self.assertEqual(by_key["workflow:deploy-hosting"]["action"], "would_close")
        self.assertEqual(by_key["workflow:deploy-hosting"]["issues"], [42])
        self.assertEqual(by_key["deploy:hosting-stale"]["status"], "ok")
        self.assertEqual(by_key["deploy:hosting-stale"]["action"], "noop")
        self.assertEqual(len(run_requests), 1)

    def test_audit_monitored_workflows_handles_over_10_cancelled_runs_followed_by_failure(self):
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        fresh_ts = (now - timedelta(hours=1)).isoformat()
        cancelled_runs = [
            {
                "id": 2000 - i,
                "conclusion": "cancelled",
                "created_at": fresh_ts,
                "updated_at": fresh_ts,
                "head_sha": f"cancel{i:04d}",
                "event": "push",
                "html_url": f"https://example.com/run/{2000 - i}",
            }
            for i in range(12)
        ]
        failure_run = {
            "id": 1900,
            "conclusion": "failure",
            "created_at": fresh_ts,
            "updated_at": fresh_ts,
            "head_sha": "bad12345",
            "event": "push",
            "html_url": "https://example.com/run/1900",
        }

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            if endpoint.startswith("repos/owner/repo/actions/workflows?"):
                return {"workflows": [{"id": 2, "name": "Live Production Canary"}]}
            if "/workflows/2/runs?" in endpoint:
                return {"workflow_runs": [*cancelled_runs, failure_run]}
            return None

        results = audit_monitored_workflows(
            "owner/repo",
            now_utc=now,
            workflow_name="Live Production Canary",
            dry_run=True,
            open_issues=[],
            api_fn=fake_api,
        )
        by_key = {item["key"]: item for item in results}
        self.assertEqual(by_key["workflow:live-prod-canary"]["status"], "alert")
        self.assertEqual(by_key["workflow:live-prod-canary"]["action"], "would_create")

    def test_audit_monitored_workflows_paginates_runs_with_early_exit(self):
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        fresh_ts = (now - timedelta(hours=3)).isoformat()
        deploy_requests: list[str] = []
        canary_requests: list[str] = []

        def make_runs(prefix: int, count: int, conclusion: str) -> list[dict[str, Any]]:
            return [
                {
                    "id": prefix + i,
                    "conclusion": conclusion,
                    "created_at": fresh_ts,
                    "updated_at": fresh_ts,
                    "head_sha": f"{prefix + i:08x}",
                    "event": "push",
                    "html_url": f"https://example.com/run/{prefix + i}",
                }
                for i in range(count)
            ]

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            if endpoint.startswith("repos/owner/repo/actions/workflows?"):
                return {
                    "workflows": [
                        {"id": 1, "name": "Deploy Playmaker to Firebase Hosting"},
                        {"id": 2, "name": "Live Production Canary"},
                    ]
                }
            if "/workflows/1/runs?" in endpoint:
                deploy_requests.append(endpoint)
                # Page 1 has 30 failures (relevant_run found, but still need success for staleness)
                if endpoint.endswith("&page=1"):
                    return {"workflow_runs": make_runs(1000, 30, "failure")}
                # Page 2 has 29 cancelled + 1 recent success -> should stop before page 3
                if endpoint.endswith("&page=2"):
                    return {
                        "workflow_runs": [
                            *make_runs(2000, 29, "cancelled"),
                            *make_runs(2100, 1, "success"),
                        ]
                    }
                raise AssertionError(f"Should have exited early before page 3: {endpoint}")
            if "/workflows/2/runs?" in endpoint:
                canary_requests.append(endpoint)
                # No expected_max_age_hours: 30 failures on page 1 -> should stop after page 1
                if endpoint.endswith("&page=1"):
                    return {"workflow_runs": make_runs(3000, 30, "failure")}
                raise AssertionError(f"Should have exited early on page 1: {endpoint}")
            return None

        results = audit_monitored_workflows(
            "owner/repo",
            now_utc=now,
            dry_run=True,
            open_issues=[],
            api_fn=fake_api,
        )
        by_key = {item["key"]: item for item in results}
        # Deploy workflow found failure on page 1 AND recent success on page 2 -> no false stale alert
        self.assertEqual(by_key["workflow:deploy-hosting"]["status"], "alert")
        self.assertEqual(by_key["deploy:hosting-stale"]["status"], "ok")
        self.assertEqual(len(deploy_requests), 2)
        # Canary workflow has no expected_max_age_hours -> stops after page 1
        self.assertEqual(by_key["workflow:live-prod-canary"]["status"], "alert")
        self.assertEqual(len(canary_requests), 1)

    def test_audit_monitored_workflows_enforces_max_run_pages_bound(self):
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        fresh_ts = (now - timedelta(hours=1)).isoformat()
        run_pages_fetched = 0
        success_fallback_calls = 0

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            nonlocal run_pages_fetched, success_fallback_calls
            if endpoint.startswith("repos/owner/repo/actions/workflows?"):
                return {"workflows": [{"id": 1, "name": "Deploy Playmaker to Firebase Hosting"}]}
            if "/workflows/1/runs?" in endpoint and "status=success" in endpoint:
                success_fallback_calls += 1
                return {"workflow_runs": []}
            if "/workflows/1/runs?" in endpoint:
                run_pages_fetched += 1
                return {
                    "workflow_runs": [
                        {
                            "id": run_pages_fetched * 100 + i,
                            "conclusion": "cancelled",
                            "created_at": fresh_ts,
                            "updated_at": fresh_ts,
                            "head_sha": "deadbeef",
                            "event": "push",
                            "html_url": f"https://example.com/run/{run_pages_fetched * 100 + i}",
                        }
                        for i in range(30)
                    ]
                }
            return None

        results = audit_monitored_workflows(
            "owner/repo",
            now_utc=now,
            workflow_name="Deploy Playmaker to Firebase Hosting",
            dry_run=True,
            open_issues=[],
            max_run_pages=5,
            api_fn=fake_api,
        )
        self.assertEqual(run_pages_fetched, 5)
        self.assertEqual(success_fallback_calls, 1)
        by_key = {item["key"]: item for item in results}
        self.assertEqual(by_key["deploy:hosting-stale"]["status"], "alert")
        self.assertEqual(by_key["deploy:hosting-stale"]["action"], "would_create")

    def test_default_labels_cover_all_monitored_workflows_and_builtin_checks(self):
        required_labels = {
            "source:ci-watchdog",
            "status:blocked-human",
            # audit_dirty_prs labels
            "sev:p1-degraded",
            "domain:ci-ops",
        }
        for spec in MONITORED_WORKFLOWS:
            required_labels.add(spec["domain"])
            required_labels.add(spec["severity"])

        missing = sorted(required_labels - set(DEFAULT_LABELS))
        self.assertEqual(missing, [], f"Labels missing from DEFAULT_LABELS: {missing}")

        hex_color_re = re.compile(r"^[0-9a-fA-F]{6}$")
        for label, (color, description) in DEFAULT_LABELS.items():
            self.assertRegex(color, hex_color_re, f"Invalid hex color for {label}: {color!r}")
            self.assertTrue(description.strip(), f"Empty description for {label}")
            if label.startswith("domain:"):
                self.assertEqual(color, "5319e7", f"Domain label {label} should use domain purple")

        self.assertNotEqual(
            DEFAULT_LABELS["sev:p2-hygiene"][0].lower(),
            "5319e7",
            "sev:p2-hygiene must use a distinct non-purple severity color",
        )

        # Verify ensure_label sends explicit metadata for Wave 3B labels instead of generic fallback
        posted_labels: dict[str, dict[str, Any]] = {}

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            if method == "POST" and endpoint.endswith("/labels") and payload:
                posted_labels[payload["name"]] = payload
                return payload
            return None

        for label in ("domain:hosting-edge", "domain:data-integrity", "sev:p2-hygiene"):
            ensure_label("owner/repo", label, api_fn=fake_api)
            self.assertIn(label, posted_labels)
            expected_color, expected_desc = DEFAULT_LABELS[label]
            self.assertEqual(posted_labels[label]["color"], expected_color)
            self.assertEqual(posted_labels[label]["description"], expected_desc)
            self.assertNotEqual(
                posted_labels[label]["description"], "Managed by Playmaker Ops Watchdog"
            )

    def test_audit_monitored_workflows_handles_15_plus_cancelled_runs_before_green_deploy(self):
        now = datetime(2026, 12, 30, 23, 59, tzinfo=UTC)
        green_ts = (now - timedelta(minutes=78)).isoformat()
        cancelled_runs = [
            {
                "id": 52866651788 - i,
                "conclusion": "cancelled",
                "created_at": (now - timedelta(minutes=i + 1)).isoformat(),
                "updated_at": (now - timedelta(minutes=i + 1)).isoformat(),
                "head_sha": f"burst{i:04d}",
                "event": "push",
                "html_url": f"https://example.com/run/{52866651788 - i}",
            }
            for i in range(16)
        ]
        green_run = {
            "id": 52854225585,
            "conclusion": "success",
            "created_at": green_ts,
            "updated_at": green_ts,
            "head_sha": "green1234",
            "event": "push",
            "html_url": "https://example.com/run/52854225585",
        }
        endpoints_called: list[str] = []

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            endpoints_called.append(endpoint)
            if endpoint.startswith("repos/owner/repo/actions/workflows?"):
                return {"workflows": [{"id": 1, "name": "Deploy Playmaker to Firebase Hosting"}]}
            if "/workflows/1/runs?" in endpoint:
                return {"workflow_runs": [*cancelled_runs, green_run]}
            return None

        results = audit_monitored_workflows(
            "owner/repo",
            now_utc=now,
            workflow_name="Deploy Playmaker to Firebase Hosting",
            dry_run=True,
            open_issues=[],
            api_fn=fake_api,
        )
        by_key = {item["key"]: item for item in results}
        self.assertEqual(by_key["workflow:deploy-hosting"]["status"], "ok")
        self.assertEqual(by_key["deploy:hosting-stale"]["status"], "ok")
        self.assertEqual(by_key["deploy:hosting-stale"]["action"], "noop")
        self.assertFalse(any("status=success" in ep for ep in endpoints_called))

    def test_hosting_staleness_queries_status_success_fallback_when_pages_lack_success(self):
        now = datetime(2026, 12, 30, 23, 59, tzinfo=UTC)
        recent_green_ts = (now - timedelta(hours=2)).isoformat()
        stale_green_ts = (now - timedelta(hours=36)).isoformat()

        def run_scenario(fallback_runs: list[dict[str, Any]]) -> tuple[dict[str, Any], list[str]]:
            seen_endpoints: list[str] = []

            def fake_api(
                endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None
            ):
                seen_endpoints.append(endpoint)
                if endpoint.startswith("repos/owner/repo/actions/workflows?"):
                    return {
                        "workflows": [{"id": 1, "name": "Deploy Playmaker to Firebase Hosting"}]
                    }
                if (
                    endpoint
                    == "repos/owner/repo/actions/workflows/1/runs?branch=main&status=success&per_page=1"
                ):
                    return {"workflow_runs": fallback_runs}
                if "/workflows/1/runs?" in endpoint:
                    return {
                        "workflow_runs": [
                            {
                                "id": 1000 + i,
                                "conclusion": "cancelled",
                                "created_at": recent_green_ts,
                                "updated_at": recent_green_ts,
                                "head_sha": "deadbeef",
                                "event": "push",
                                "html_url": f"https://example.com/run/{1000 + i}",
                            }
                            for i in range(30)
                        ]
                    }
                return None

            results = audit_monitored_workflows(
                "owner/repo",
                now_utc=now,
                workflow_name="Deploy Playmaker to Firebase Hosting",
                dry_run=True,
                open_issues=[],
                max_run_pages=2,
                api_fn=fake_api,
            )
            by_key = {item["key"]: item for item in results}
            return by_key["deploy:hosting-stale"], seen_endpoints

        # 1. Fallback finds recent green deploy -> no false P0 outage
        ok_result, ok_endpoints = run_scenario(
            [
                {
                    "id": 52854225585,
                    "conclusion": "success",
                    "created_at": recent_green_ts,
                    "updated_at": recent_green_ts,
                    "html_url": "https://example.com/run/52854225585",
                }
            ]
        )
        self.assertEqual(ok_result["status"], "ok")
        self.assertIn(
            "repos/owner/repo/actions/workflows/1/runs?branch=main&status=success&per_page=1",
            ok_endpoints,
        )

        # 2. Fallback finds stale green deploy (>30h) -> opens stale alert
        stale_result, _ = run_scenario(
            [
                {
                    "id": 52000000000,
                    "conclusion": "success",
                    "created_at": stale_green_ts,
                    "updated_at": stale_green_ts,
                    "html_url": "https://example.com/run/52000000000",
                }
            ]
        )
        self.assertEqual(stale_result["status"], "alert")
        self.assertEqual(stale_result["action"], "would_create")

        # 3. Fallback returns empty -> still opens P0 alert
        empty_result, _ = run_scenario([])
        self.assertEqual(empty_result["status"], "alert")
        self.assertEqual(empty_result["action"], "would_create")

    def test_audit_dirty_prs_skips_fresh_pr_detail_calls_and_falls_back_when_updated_at_missing(
        self,
    ):
        self.assertEqual(DEFAULT_OPEN_PULLS_MAX_PAGES, 10)
        now = datetime(2026, 12, 30, 21, 0, tzinfo=UTC)
        stale_ts = (now - timedelta(hours=5)).isoformat()
        fresh_ts = (now - timedelta(minutes=30)).isoformat()
        detail_calls: list[int] = []

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            if endpoint.startswith("repos/owner/repo/pulls?"):
                return [
                    {"number": 201, "updated_at": fresh_ts},
                    {"number": 202, "updated_at": stale_ts},
                    {"number": 203},  # omits updated_at -> must fall back to detail endpoint
                ]
            if "/pulls/" in endpoint:
                pr_num = int(endpoint.rsplit("/", 1)[-1])
                detail_calls.append(pr_num)
                if pr_num == 202:
                    return {
                        "number": 202,
                        "title": "Stale dirty PR",
                        "mergeable_state": "dirty",
                        "updated_at": stale_ts,
                        "head": {"ref": "feat/stale-202"},
                    }
                if pr_num == 203:
                    return {
                        "number": 203,
                        "title": "Legacy payload PR",
                        "mergeable_state": "clean",
                        "updated_at": stale_ts,
                        "head": {"ref": "feat/legacy-203"},
                    }
                raise AssertionError(f"Fresh PR #{pr_num} detail endpoint should have been skipped")
            return None

        result = audit_dirty_prs(
            "owner/repo",
            now_utc=now,
            stale_hours=2.0,
            dry_run=True,
            open_issues=[],
            api_fn=fake_api,
        )
        self.assertEqual(detail_calls, [202, 203])
        self.assertEqual(result["status"], "alert")
        self.assertEqual(result["action"], "would_create")

    def test_find_open_issues_by_key_requires_managed_label_and_trusted_actor(self):
        marker = build_issue_marker("workflow:deploy-hosting")
        open_issues = [
            {
                "number": 10,
                "title": "Spoofed external issue",
                "body": f"{marker}\nexternal body",
                "labels": [],
                "user": {"login": "external-user"},
                "author_association": "NONE",
            },
            {
                "number": 11,
                "title": "Labeled external issue",
                "body": f"{marker}\nexternal body with label",
                "labels": [{"name": "source:ci-watchdog"}],
                "user": {"login": "external-user"},
                "author_association": "NONE",
            },
            {
                "number": 12,
                "title": "Unlabeled bot issue",
                "body": f"{marker}\nbot body without managed label",
                "labels": [],
                "user": {"login": "github-actions[bot]"},
                "author_association": "NONE",
            },
            {
                "number": 20,
                "title": "Maintainer-created managed issue",
                "body": f"{marker}\nmaintainer body",
                "labels": [{"name": "source:ci-watchdog"}],
                "user": {"login": "shahakz11"},
                "author_association": "OWNER",
            },
            {
                "number": 21,
                "title": "Collaborator-created managed issue",
                "body": f"{marker}\ncollaborator body",
                "labels": ["source:ci-watchdog"],
                "user": {"login": "trusted-collab"},
                "author_association": "COLLABORATOR",
            },
            {
                "number": 25,
                "title": "Trusted bot managed issue",
                "body": f"{marker}\nbot body",
                "labels": [{"name": "source:ci-watchdog"}, {"name": "sev:p0-outage"}],
                "user": {"login": "github-actions[bot]"},
                "author_association": "NONE",
            },
        ]

        matches = find_open_issues_by_key(
            "owner/repo",
            "workflow:deploy-hosting",
            open_issues=open_issues,
        )
        self.assertEqual([item["number"] for item in matches], [20, 21, 25])

    def test_reconcile_issue_alert_ignores_untrusted_lower_numbered_issue(self):
        marker = build_issue_marker("workflow:deploy-hosting")
        external_issue = {
            "number": 10,
            "title": "External hijack attempt",
            "body": f"{marker}\nexternal body",
            "labels": [],
            "user": {"login": "external-user"},
            "author_association": "NONE",
        }
        bot_issue = {
            "number": 25,
            "title": "[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
            "body": f"{marker}\nold failure",
            "labels": [
                {"name": "source:ci-watchdog"},
                {"name": "sev:p0-outage"},
                {"name": "domain:ci-ops"},
            ],
            "user": {"login": "github-actions[bot]"},
            "author_association": "NONE",
        }

        calls: list[tuple[str, str, dict[str, Any] | None]] = []

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            calls.append((method, endpoint, payload))
            if method == "POST" and endpoint.endswith("/labels"):
                return {"name": payload["name"] if payload else ""}
            if method == "POST" and endpoint.endswith("/issues"):
                return {"number": 99}
            if method == "PATCH" and endpoint.endswith("/issues/25"):
                return {"number": 25}
            return None

        # With both external #10 and trusted bot #25 present, only #25 is updated.
        updated = reconcile_issue(
            "owner/repo",
            key="workflow:deploy-hosting",
            title="[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
            body="new failure details",
            labels=["sev:p0-outage", "domain:ci-ops"],
            status="alert",
            open_issues=[external_issue, bot_issue],
            api_fn=fake_api,
        )
        self.assertEqual(updated["action"], "updated")
        self.assertEqual(updated["issues"], [25])
        self.assertFalse(
            any(endpoint.endswith("/issues/10") for _, endpoint, _ in calls),
            "External issue #10 must not be patched",
        )
        self.assertTrue(
            any(
                method == "PATCH" and endpoint.endswith("/issues/25")
                for method, endpoint, _ in calls
            )
        )

        # With only untrusted external #10 present, watchdog creates a new managed issue.
        calls.clear()
        created = reconcile_issue(
            "owner/repo",
            key="workflow:deploy-hosting",
            title="[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
            body="new failure details",
            labels=["sev:p0-outage", "domain:ci-ops"],
            status="alert",
            open_issues=[external_issue],
            api_fn=fake_api,
        )
        self.assertEqual(created["action"], "created")
        self.assertEqual(created["issues"], [99])
        self.assertFalse(
            any(endpoint.endswith("/issues/10") for _, endpoint, _ in calls),
            "External issue #10 must not be patched",
        )
        self.assertTrue(
            any(
                method == "POST" and endpoint == "repos/owner/repo/issues"
                for method, endpoint, _ in calls
            )
        )

    def test_reconcile_issue_ok_does_not_comment_or_close_untrusted_issue(self):
        marker = build_issue_marker("workflow:deploy-hosting")
        external_issue = {
            "number": 10,
            "title": "External issue with spoofed marker",
            "body": f"{marker}\nexternal body",
            "labels": [],
            "user": {"login": "external-user"},
            "author_association": "NONE",
        }
        bot_issue = {
            "number": 25,
            "title": "[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
            "body": f"{marker}\nold failure",
            "labels": [{"name": "source:ci-watchdog"}],
            "user": {"login": "github-actions[bot]"},
            "author_association": "NONE",
        }
        calls: list[tuple[str, str, dict[str, Any] | None]] = []

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            calls.append((method, endpoint, payload))
            return {"number": 25}

        # Only untrusted external #10 present -> noop, zero comments or closes.
        noop = reconcile_issue(
            "owner/repo",
            key="workflow:deploy-hosting",
            title="[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
            body="",
            labels=["sev:p0-outage", "domain:ci-ops"],
            status="ok",
            close_comment="Resolved.",
            open_issues=[external_issue],
            api_fn=fake_api,
        )
        self.assertEqual(noop["action"], "noop")
        self.assertEqual(noop["issues"], [])
        self.assertEqual(calls, [])

        # Both external #10 and trusted bot #25 present -> closes only #25.
        closed = reconcile_issue(
            "owner/repo",
            key="workflow:deploy-hosting",
            title="[Ops] Workflow failing: Deploy Playmaker to Firebase Hosting",
            body="",
            labels=["sev:p0-outage", "domain:ci-ops"],
            status="ok",
            close_comment="Resolved.",
            open_issues=[external_issue, bot_issue],
            api_fn=fake_api,
        )
        self.assertEqual(closed["action"], "closed")
        self.assertEqual(closed["issues"], [25])
        self.assertFalse(
            any("/issues/10" in endpoint for _, endpoint, _ in calls),
            "External issue #10 must not be commented on or closed",
        )
        self.assertTrue(
            any(
                method == "POST" and endpoint == "repos/owner/repo/issues/25/comments"
                for method, endpoint, _ in calls
            )
        )
        self.assertTrue(
            any(
                method == "PATCH" and endpoint == "repos/owner/repo/issues/25"
                for method, endpoint, _ in calls
            )
        )

    def test_scheduled_workflow_two_way_parity(self):
        workflows_dir = REPO_ROOT / ".github" / "workflows"
        errors = find_scheduled_workflow_parity_errors(
            workflows_dir,
            MONITORED_WORKFLOWS,
            UNMONITORED_SCHEDULED_WORKFLOWS,
        )
        self.assertEqual(
            errors,
            [],
            "Ops Watchdog scheduled workflow parity check failed:\n- " + "\n- ".join(errors),
        )
        self.assertIn("ops_watchdog.yml", UNMONITORED_SCHEDULED_WORKFLOWS)
        monitored_names = {spec["name"] for spec in MONITORED_WORKFLOWS}
        self.assertIn("Weekly Free Football Data Delta Sync", monitored_names)
        self.assertIn("Sync & Audit Branch Protection Ruleset", monitored_names)


class TestScheduledWorkflowParityHelpers(unittest.TestCase):
    def _write_workflow(self, directory: Path, filename: str, content: str) -> Path:
        path = directory / filename
        path.write_text(content, encoding="utf-8")
        return path

    def test_parse_workflow_metadata_handles_quotes_comments_and_inline_on(self):
        quoted_meta = parse_workflow_metadata(
            """
name: "Quoted: Workflow #1" # trailing comment
'on':
  # schedule: commented out must not trigger
  workflow_dispatch:
    inputs:
      schedule:
        description: 'not a top-level trigger'
"""
        )
        self.assertEqual(quoted_meta["name"], "Quoted: Workflow #1")
        self.assertFalse(quoted_meta["has_schedule"])

        inline_list_meta = parse_workflow_metadata(
            """
name: 'Single Quoted ''Workflow'''
on: [workflow_dispatch, schedule]
"""
        )
        self.assertEqual(inline_list_meta["name"], "Single Quoted 'Workflow'")
        self.assertTrue(inline_list_meta["has_schedule"])

    def test_parse_workflow_run_workflows_handles_block_and_inline_sequences(self):
        block_names = parse_workflow_run_workflows(
            """
name: Ops Watchdog
on:
  workflow_run:
    workflows:
      - Alpha Job
      - 'Beta: Job'
      - "Gamma Job" # comment
    types: [completed]
  schedule:
    - cron: '45 */6 * * *'
"""
        )
        self.assertEqual(block_names, ["Alpha Job", "Beta: Job", "Gamma Job"])

        inline_names = parse_workflow_run_workflows(
            """
name: Ops Watchdog
on:
  workflow_run:
    workflows: [Alpha Job, "Beta, Job"]
    types: [completed]
"""
        )
        self.assertEqual(inline_names, ["Alpha Job", "Beta, Job"])

    def test_parity_passes_with_allowlisted_scheduled_workflow(self):
        with tempfile.TemporaryDirectory() as tmp:
            wf_dir = Path(tmp)
            self._write_workflow(
                wf_dir,
                "daily_job.yml",
                "name: Daily Job\non:\n  schedule:\n    - cron: '0 6 * * *'\n",
            )
            self._write_workflow(
                wf_dir,
                "ops_watchdog.yml",
                (
                    "name: Ops Watchdog\n"
                    "on:\n"
                    "  workflow_run:\n"
                    "    workflows:\n"
                    "      - Daily Job\n"
                    "    types: [completed]\n"
                    "  schedule:\n"
                    "    - cron: '45 */6 * * *'\n"
                ),
            )
            self._write_workflow(
                wf_dir,
                "intentional_skip.yaml",
                "name: Intentional Skip\non:\n  schedule:\n    - cron: '0 1 * * *'\n",
            )
            errors = find_scheduled_workflow_parity_errors(
                wf_dir,
                [{"slug": "daily-job", "name": "Daily Job"}],
                {
                    "ops_watchdog.yml": "Watchdog cannot monitor itself.",
                    "intentional_skip.yaml": "Intentionally excluded test fixture.",
                },
            )
            self.assertEqual(errors, [])

    def test_parity_detects_missing_registration_for_scheduled_workflow(self):
        with tempfile.TemporaryDirectory() as tmp:
            wf_dir = Path(tmp)
            self._write_workflow(
                wf_dir,
                "unregistered_sync.yaml",
                "name: Unregistered Sync\non:\n  schedule:\n    - cron: '0 7 * * 1'\n",
            )
            self._write_workflow(
                wf_dir,
                "ops_watchdog.yml",
                (
                    "name: Ops Watchdog\n"
                    "on:\n"
                    "  workflow_run:\n"
                    "    workflows: []\n"
                    "  schedule:\n"
                    "    - cron: '45 */6 * * *'\n"
                ),
            )
            errors = find_scheduled_workflow_parity_errors(
                wf_dir,
                [],
                {"ops_watchdog.yml": "Watchdog cannot monitor itself."},
            )
            self.assertEqual(len(errors), 1)
            self.assertIn("unregistered_sync.yaml", errors[0])
            self.assertIn("Unregistered Sync", errors[0])

    def test_parity_detects_extra_and_missing_ops_watchdog_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            wf_dir = Path(tmp)
            self._write_workflow(
                wf_dir,
                "daily_a.yml",
                "name: Daily A\non:\n  schedule:\n    - cron: '0 6 * * *'\n",
            )
            self._write_workflow(
                wf_dir,
                "daily_b.yml",
                "name: Daily B\non:\n  schedule:\n    - cron: '0 7 * * *'\n",
            )
            self._write_workflow(
                wf_dir,
                "ops_watchdog.yml",
                (
                    "name: Ops Watchdog\n"
                    "on:\n"
                    "  workflow_run:\n"
                    "    workflows:\n"
                    "      - Daily A\n"
                    "      - Stale Ghost Workflow\n"
                    "    types: [completed]\n"
                    "  schedule:\n"
                    "    - cron: '45 */6 * * *'\n"
                ),
            )
            errors = find_scheduled_workflow_parity_errors(
                wf_dir,
                [
                    {"slug": "daily-a", "name": "Daily A"},
                    {"slug": "daily-b", "name": "Daily B"},
                ],
                {"ops_watchdog.yml": "Watchdog cannot monitor itself."},
            )
            joined = "\n".join(errors)
            self.assertIn("missing from ops_watchdog.yml", joined)
            self.assertIn("Daily B", joined)
            self.assertIn("Extra or stale workflows in ops_watchdog.yml", joined)
            self.assertIn("Stale Ghost Workflow", joined)

    def test_parity_detects_renamed_workflow(self):
        with tempfile.TemporaryDirectory() as tmp:
            wf_dir = Path(tmp)
            self._write_workflow(
                wf_dir,
                "daily_sync.yml",
                "name: Daily Sync v2\non:\n  schedule:\n    - cron: '0 6 * * *'\n",
            )
            self._write_workflow(
                wf_dir,
                "ops_watchdog.yml",
                (
                    "name: Ops Watchdog\n"
                    "on:\n"
                    "  workflow_run:\n"
                    "    workflows:\n"
                    "      - Daily Sync v1\n"
                    "    types: [completed]\n"
                    "  schedule:\n"
                    "    - cron: '45 */6 * * *'\n"
                ),
            )
            errors = find_scheduled_workflow_parity_errors(
                wf_dir,
                [{"slug": "daily-sync", "name": "Daily Sync v1"}],
                {"ops_watchdog.yml": "Watchdog cannot monitor itself."},
            )
            joined = "\n".join(errors)
            self.assertIn("Daily Sync v2", joined)
            self.assertIn("Daily Sync v1", joined)
            self.assertIn("does not match any top-level `name:`", joined)

    def test_audit_worker_drift_opens_dedupes_and_autocloses_issues(self):
        issues_state: list[dict[str, Any]] = []
        next_num = 500
        comments: list[tuple[str, str]] = []

        def fake_api(endpoint: str, *, method: str = "GET", payload: dict[str, Any] | None = None):
            nonlocal next_num
            if method == "POST" and endpoint.endswith("/labels"):
                return {"name": payload["name"] if payload else ""}
            if method == "POST" and endpoint.endswith("/issues"):
                next_num += 1
                created = {
                    "number": next_num,
                    "title": payload["title"],
                    "body": payload["body"],
                    "labels": [{"name": n} for n in payload["labels"]],
                    "user": {"login": "github-actions[bot]"},
                }
                issues_state.append(created)
                return created
            if method == "POST" and "/comments" in endpoint:
                comments.append((endpoint, str((payload or {}).get("body") or "")))
                return {"id": len(comments)}
            if method == "PATCH" and "/issues/" in endpoint:
                num = int(endpoint.rsplit("/", 1)[-1])
                if payload and payload.get("state") == "closed":
                    issues_state[:] = [i for i in issues_state if i["number"] != num]
                return {"number": num}
            return None

        expected_ops = "1" * 40
        expected_push = "2" * 40

        def fake_git_commit(paths):
            joined = " ".join(paths)
            return expected_ops if "ops-cron" in joined else expected_push

        # 1. Both workers drifted -> opens two deduplicated issues with correct domain labels
        def drifted_fetcher(url: str):
            if "ops.playmaker.best" in url:
                return {
                    "ok": True,
                    "status": 200,
                    "json": {
                        "ok": True,
                        "service": "playmaker-ops-cron",
                        "deployedCommit": "9" * 40,
                    },
                    "latency_ms": 10,
                    "error": "",
                }
            return {
                "ok": True,
                "status": 200,
                "json": {
                    "ok": True,
                    "service": "playmaker-push-reminders",
                    "deployedCommit": "unknown",
                },
                "latency_ms": 10,
                "error": "",
            }

        res1 = audit_worker_drift(
            "owner/repo",
            open_issues=issues_state,
            api_fn=fake_api,
            git_commit_fn=fake_git_commit,
            health_fetcher=drifted_fetcher,
        )
        self.assertEqual([r["action"] for r in res1], ["created", "created"])
        self.assertEqual(len(issues_state), 2)
        ops_issue = next(i for i in issues_state if "worker-drift:ops-cron" in i["body"])
        push_issue = next(i for i in issues_state if "worker-drift:push-reminders" in i["body"])
        self.assertIn("sev:p1-degraded", [lbl["name"] for lbl in ops_issue["labels"]])
        self.assertIn("domain:hosting-edge", [lbl["name"] for lbl in ops_issue["labels"]])
        self.assertIn("sev:p1-degraded", [lbl["name"] for lbl in push_issue["labels"]])
        self.assertIn("domain:push-worker", [lbl["name"] for lbl in push_issue["labels"]])

        # 2. Identical rerun -> noop (no duplicate issues)
        res2 = audit_worker_drift(
            "owner/repo",
            open_issues=issues_state,
            api_fn=fake_api,
            git_commit_fn=fake_git_commit,
            health_fetcher=drifted_fetcher,
        )
        self.assertEqual([r["action"] for r in res2], ["noop", "noop"])
        self.assertEqual(len(issues_state), 2)

        # 3. Workers catch up -> auto-closes both issues with resolution comments
        def synced_fetcher(url: str):
            if "ops.playmaker.best" in url:
                return {
                    "ok": True,
                    "status": 200,
                    "json": {
                        "ok": True,
                        "service": "playmaker-ops-cron",
                        "deployedCommit": expected_ops,
                    },
                    "latency_ms": 10,
                    "error": "",
                }
            return {
                "ok": True,
                "status": 200,
                "json": {
                    "ok": True,
                    "service": "playmaker-push-reminders",
                    "deployedCommit": expected_push,
                },
                "latency_ms": 10,
                "error": "",
            }

        res3 = audit_worker_drift(
            "owner/repo",
            open_issues=issues_state,
            api_fn=fake_api,
            git_commit_fn=fake_git_commit,
            health_fetcher=synced_fetcher,
        )
        self.assertEqual([r["action"] for r in res3], ["closed", "closed"])
        self.assertEqual(issues_state, [])
        self.assertEqual(len(comments), 2)


if __name__ == "__main__":
    unittest.main()

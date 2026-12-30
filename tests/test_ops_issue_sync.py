"""Unit tests for scripts/ops_issue_sync.py and .github/workflows/ops_watchdog.yml."""

from __future__ import annotations

import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from scripts.ops_issue_sync import (
    MONITORED_WORKFLOWS,
    audit_dirty_prs,
    audit_monitored_workflows,
    build_issue_marker,
    reconcile_issue,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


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
        self.assertIn("python3 scripts/ops_issue_sync.py", text)
        for spec in MONITORED_WORKFLOWS:
            self.assertIn(spec["name"], text)


if __name__ == "__main__":
    unittest.main()

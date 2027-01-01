"""Tests for .github/workflows/sync_cronjob_org.yml and scripts/setup_cronjob_org.py."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tempfile
import textwrap
import unittest
import urllib.error
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import scripts.setup_cronjob_org as cron

WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "sync_cronjob_org.yml"

STUB_SETUP_SCRIPT = textwrap.dedent(
    """\
    #!/usr/bin/env python3
    import os
    import sys
    from pathlib import Path

    args = sys.argv[1:]
    calls_file = Path(os.environ["STUB_CALLS_FILE"])
    with calls_file.open("a", encoding="utf-8") as fh:
        fh.write(" ".join(args) + "\\n")

    state_file = Path(os.environ["STUB_STATE_FILE"])
    scenario = os.environ.get("STUB_SCENARIO", "in_sync")

    if "--check" in args:
        if scenario == "auth_401":
            print("  ❌ Could not fetch existing jobs: HTTP 401 - Unauthorized")
            sys.exit(1)
        if scenario in (
            "drift_then_fixed",
            "drift_then_verify_auth_401",
            "drift_then_verify_auth_403",
        ) and not state_file.exists():
            for i in range(1, 8):
                print(f"  ✅ OK: 'Job {i}' (Job ID: {i})")
            for i in range(8, 13):
                print(f"  ❌ MISSING: 'Job {i} [ES]'")
            print("\\n❌ Drift check failed: 5 job(s) missing, disabled, or misconfigured.")
            sys.exit(1)
        if scenario == "drift_then_verify_auth_401" and state_file.exists():
            print("  ❌ Could not fetch existing jobs: HTTP 401 - Unauthorized")
            sys.exit(1)
        if scenario == "drift_then_verify_auth_403" and state_file.exists():
            print("  ❌ Could not fetch existing jobs: HTTP 403 - Forbidden")
            sys.exit(1)
        if scenario == "always_drift":
            for i in range(1, 8):
                print(f"  ✅ OK: 'Job {i}' (Job ID: {i})")
            for i in range(8, 13):
                print(f"  ❌ DRIFT: 'Job {i} [ES]' (Job ID: {i}) -> enabled=False (expected True)")
            print("\\n❌ Drift check failed: 5 job(s) missing, disabled, or misconfigured.")
            sys.exit(1)
        for i in range(1, 13):
            print(f"  ✅ OK: 'Job {i}' (Job ID: {i})")
        print("\\n✨ All 12 Playmaker jobs are present, enabled, and in sync!")
        sys.exit(0)

    if "--sync" in args:
        if scenario == "sync_auth_403":
            print("  ❌ Could not fetch existing jobs: HTTP 403 - Forbidden")
            sys.exit(1)
        if scenario == "sync_fail":
            print("  ❌ Synchronization completed with 1 error(s).")
            sys.exit(1)
        state_file.write_text("synced", encoding="utf-8")
        print("\\n✨ All active Playmaker jobs are synchronized in cron-job.org!")
        sys.exit(0)

    if "--disable-all" in args:
        if scenario == "disable_auth_401":
            print("  ❌ Could not fetch existing jobs: HTTP 401 - Unauthorized")
            sys.exit(1)
        if scenario == "disable_fail":
            print("  ❌ Standby disable completed with 1 error(s).")
            sys.exit(1)
        for i in range(1, 8):
            print(f"  ✅ Disabled 'Job {i}' (Job ID: {i})")
        print("\\n✨ Standby mode ready: 7 disabled, 0 already disabled, 0 absent (out of 7 JOB_SPECS).")
        sys.exit(0)

    print(f"Unexpected args: {args}", file=sys.stderr)
    sys.exit(2)
    """
)


def _extract_run_script(workflow_text: str) -> str:
    """Extract the `run: |` block for the sync/check step from sync_cronjob_org.yml."""
    lines = workflow_text.splitlines()
    start_idx = None
    run_indent = None
    for idx, line in enumerate(lines):
        stripped = line.lstrip(" ")
        if stripped == "run: |":
            start_idx = idx + 1
            run_indent = len(line) - len(stripped)
            break
    if start_idx is None or run_indent is None:
        raise AssertionError("Could not locate `run: |` block in sync_cronjob_org.yml")

    script_lines: list[str] = []
    block_indent: int | None = None
    for line in lines[start_idx:]:
        if not line.strip():
            script_lines.append("")
            continue
        indent = len(line) - len(line.lstrip(" "))
        if indent <= run_indent:
            break
        if block_indent is None:
            block_indent = indent
        script_lines.append(line[block_indent:])

    return "\n".join(script_lines) + "\n"


class TestSyncCronjobOrgWorkflowConfig(unittest.TestCase):
    """Validates triggers, paths, permissions, concurrency, and shell syntax of sync_cronjob_org.yml."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.workflow_text = WORKFLOW_PATH.read_text(encoding="utf-8")
        cls.run_script = _extract_run_script(cls.workflow_text)

    def test_triggers_push_schedule_and_workflow_dispatch(self) -> None:
        # Path-scoped push trigger on main
        self.assertRegex(
            self.workflow_text,
            r"(?ms)^  push:\s*\n    branches:\s*\n      - main\s*\n    paths:\s*\n"
            r"      - ['\"]?scripts/setup_cronjob_org\.py['\"]?\s*\n"
            r"      - ['\"]?\.github/workflows/sync_cronjob_org\.yml['\"]?\s*$",
        )
        # Daily schedule at 06:15 UTC
        self.assertRegex(
            self.workflow_text,
            r"(?m)^\s*-\s*cron:\s*'15 6 \* \* \*'\s*$",
        )
        # Manual workflow_dispatch with check/sync choice input defaulting to check
        # and boolean force input defaulting to false
        self.assertIn("workflow_dispatch:", self.workflow_text)
        self.assertIn("default: 'check'", self.workflow_text)
        self.assertRegex(self.workflow_text, r"(?m)^\s*- check\s*$")
        self.assertRegex(self.workflow_text, r"(?m)^\s*- sync\s*$")
        self.assertRegex(self.workflow_text, r"(?m)^\s*- disable\s*$")
        self.assertRegex(
            self.workflow_text,
            r"(?ms)^\s+force:\s*\n(?:\s+[^\n]+\n)*?\s+default:\s*false\s*\n\s+type:\s*boolean\s*$",
        )

    def test_permissions_and_concurrency_guardrails(self) -> None:
        self.assertRegex(
            self.workflow_text,
            r"(?ms)^permissions:\s*\n  contents: read\s*$",
        )
        self.assertRegex(
            self.workflow_text,
            r"(?ms)^concurrency:\s*\n  group: sync-cronjob-org\s*\n  cancel-in-progress: false\s*$",
        )
        self.assertIn("EVENT_NAME: ${{ github.event_name }}", self.workflow_text)
        self.assertIn("INPUT_ACTION: ${{ github.event.inputs.action }}", self.workflow_text)
        self.assertIn("INPUT_FORCE: ${{ github.event.inputs.force }}", self.workflow_text)
        self.assertIn("CRONJOB_API_KEY: ${{ secrets.CRONJOB_API_KEY }}", self.workflow_text)
        self.assertIn("GITHUB_CRON_TOKEN: ${{ secrets.GITHUB_CRON_TOKEN }}", self.workflow_text)
        self.assertIn(
            "DISABLE_NATIVE_SHORTS_SCHEDULE: ${{ vars.DISABLE_NATIVE_SHORTS_SCHEDULE || 'false' }}",
            self.workflow_text,
        )
        self.assertIn(
            "DISABLE_CRONJOB_ORG_SYNC: ${{ vars.DISABLE_CRONJOB_ORG_SYNC || 'false' }}",
            self.workflow_text,
        )

    def test_run_script_passes_bash_syntax_check(self) -> None:
        proc = subprocess.run(
            ["bash", "-n"],
            input=self.run_script,
            text=True,
            capture_output=True,
        )
        self.assertEqual(proc.returncode, 0, f"bash -n failed:\n{proc.stderr}")


class TestSyncCronjobOrgWorkflowRouting(unittest.TestCase):
    """Executes the extracted workflow shell script against a stub setup_cronjob_org.py."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.run_script = _extract_run_script(WORKFLOW_PATH.read_text(encoding="utf-8"))

    def _run_workflow_step(
        self,
        *,
        event_name: str,
        input_action: str = "",
        input_force: str = "",
        cronjob_api_key: str | None = "TEST_SECRET_CRON_KEY_123",
        github_cron_token: str | None = "TEST_SECRET_GH_PAT_456",
        disable_native_shorts_schedule: str = "false",
        disable_cronjob_org_sync: str = "false",
        scenario: str = "in_sync",
    ) -> tuple[subprocess.CompletedProcess[str], list[str], str]:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            scripts_dir = tmp_path / "scripts"
            scripts_dir.mkdir(parents=True, exist_ok=True)
            stub_path = scripts_dir / "setup_cronjob_org.py"
            stub_path.write_text(STUB_SETUP_SCRIPT, encoding="utf-8")

            calls_file = tmp_path / "calls.txt"
            state_file = tmp_path / "synced.flag"
            summary_file = tmp_path / "step_summary.md"

            env = {
                "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                "EVENT_NAME": event_name,
                "INPUT_ACTION": input_action,
                "INPUT_FORCE": input_force,
                "DISABLE_NATIVE_SHORTS_SCHEDULE": disable_native_shorts_schedule,
                "DISABLE_CRONJOB_ORG_SYNC": disable_cronjob_org_sync,
                "GITHUB_STEP_SUMMARY": str(summary_file),
                "STUB_CALLS_FILE": str(calls_file),
                "STUB_STATE_FILE": str(state_file),
                "STUB_SCENARIO": scenario,
            }
            if cronjob_api_key is not None:
                env["CRONJOB_API_KEY"] = cronjob_api_key
            if github_cron_token is not None:
                env["GITHUB_CRON_TOKEN"] = github_cron_token

            proc = subprocess.run(
                ["bash", "-c", self.run_script],
                cwd=tmp_path,
                env=env,
                capture_output=True,
                text=True,
            )
            calls = (
                [
                    line.strip()
                    for line in calls_file.read_text(encoding="utf-8").splitlines()
                    if line
                ]
                if calls_file.exists()
                else []
            )
            summary = summary_file.read_text(encoding="utf-8") if summary_file.exists() else ""

            # Guardrail: secrets must never leak into stdout, stderr, or step summary
            for secret in (cronjob_api_key, github_cron_token):
                if secret:
                    self.assertNotIn(secret, proc.stdout)
                    self.assertNotIn(secret, proc.stderr)
                    self.assertNotIn(secret, summary)

            return proc, calls, summary

    def test_push_event_runs_sync_then_check_and_writes_summary(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="push",
            input_action="",
            scenario="drift_then_fixed",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--sync", "--check"])
        self.assertIn("| Trigger event | `push` |", summary)
        self.assertIn("| Operation mode | `sync` |", summary)
        self.assertIn("| Sync outcome | Synced and verified |", summary)
        self.assertIn("| Verified jobs | 12 / 12 |", summary)

    def test_schedule_event_in_sync_skips_sync(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="schedule",
            scenario="in_sync",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--check"])
        self.assertIn("| Trigger event | `schedule` |", summary)
        self.assertIn("| Operation mode | `auto-remediate` |", summary)
        self.assertIn("| Sync outcome | In sync (no drift detected) |", summary)
        self.assertIn("| Verified jobs | 12 / 12 |", summary)

    def test_schedule_event_with_drift_auto_remediates_and_verifies(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="schedule",
            scenario="drift_then_fixed",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--check", "--sync", "--check"])
        self.assertIn("| Trigger event | `schedule` |", summary)
        self.assertIn("| Operation mode | `auto-remediate` |", summary)
        self.assertIn("| Sync outcome | Drift detected and auto-remediated |", summary)
        self.assertIn("| Verified jobs | 12 / 12 |", summary)

    def test_schedule_event_fails_loudly_when_github_token_missing(self) -> None:
        for scenario in ("in_sync", "drift_then_fixed"):
            with self.subTest(scenario=scenario):
                proc, calls, summary = self._run_workflow_step(
                    event_name="schedule",
                    github_cron_token="",
                    scenario=scenario,
                )
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(calls, [])
                self.assertIn("::error::", proc.stderr)
                self.assertIn("GITHUB_CRON_TOKEN", proc.stderr)
                self.assertIn("Failed: missing GITHUB_CRON_TOKEN", summary)
                self.assertIn("DISABLE_CRONJOB_ORG_SYNC=true", summary)
                self.assertIn("#### Remediation", summary)

    def test_workflow_dispatch_check_runs_check_only_without_github_token(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="check",
            github_cron_token="",
            scenario="in_sync",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--check"])
        self.assertIn("| Trigger event | `workflow_dispatch` |", summary)
        self.assertIn("| Operation mode | `check` |", summary)
        self.assertIn("| Sync outcome | Verified in sync (check-only) |", summary)
        self.assertIn("| Verified jobs | 12 / 12 |", summary)

    def test_workflow_dispatch_sync_runs_sync_then_check(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="sync",
            scenario="drift_then_fixed",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--sync", "--check"])
        self.assertIn("| Trigger event | `workflow_dispatch` |", summary)
        self.assertIn("| Operation mode | `sync` |", summary)
        self.assertIn("| Sync outcome | Synced and verified |", summary)
        self.assertIn("| Verified jobs | 12 / 12 |", summary)

    def test_workflow_dispatch_sync_force_passes_force_flag(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="sync",
            input_force="true",
            scenario="in_sync",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--sync --force", "--check"])
        self.assertIn("| Trigger event | `workflow_dispatch` |", summary)
        self.assertIn("| Operation mode | `sync` |", summary)
        self.assertIn("| Sync outcome | Synced and verified |", summary)
        self.assertIn("| Verified jobs | 12 / 12 |", summary)

    def test_workflow_dispatch_disable_runs_disable_all_without_github_token(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="disable",
            github_cron_token="",
            disable_cronjob_org_sync="true",
            scenario="in_sync",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--disable-all"])
        self.assertIn("| Trigger event | `workflow_dispatch` |", summary)
        self.assertIn("| Operation mode | `disable` |", summary)
        self.assertIn("| Sync outcome | Disabled in standby mode |", summary)
        self.assertIn("| Verified jobs | 7 disabled |", summary)
        self.assertIn("DISABLE_CRONJOB_ORG_SYNC=true", summary)

    def test_workflow_dispatch_disable_fails_loudly_on_missing_or_rejected_api_key(self) -> None:
        proc_missing, calls_missing, summary_missing = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="disable",
            cronjob_api_key="",
        )
        self.assertEqual(proc_missing.returncode, 1)
        self.assertEqual(calls_missing, [])
        self.assertIn("::error::CRONJOB_API_KEY", proc_missing.stderr)
        self.assertIn("Failed: missing CRONJOB_API_KEY", summary_missing)

        proc_auth, calls_auth, summary_auth = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="disable",
            scenario="disable_auth_401",
        )
        self.assertEqual(proc_auth.returncode, 1)
        self.assertEqual(calls_auth, ["--disable-all"])
        self.assertIn("HTTP 401/403", proc_auth.stderr)
        self.assertIn("Failed: CRONJOB_API_KEY rejected (HTTP 401/403)", summary_auth)

    def test_workflow_dispatch_invalid_action_fails_loudly(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="delete_all",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, [])
        self.assertIn("::error::Unsupported action 'delete_all'", proc.stderr)
        self.assertIn("Failed: unsupported action 'delete_all'", summary)

    def test_automated_events_fail_loudly_when_cronjob_api_key_missing(self) -> None:
        for event_name in ("push", "schedule"):
            with self.subTest(event_name=event_name):
                proc, calls, summary = self._run_workflow_step(
                    event_name=event_name,
                    cronjob_api_key="",
                )
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(calls, [])
                self.assertIn("::error::CRONJOB_API_KEY", proc.stderr)
                self.assertIn("Failed: missing CRONJOB_API_KEY", summary)
                self.assertIn("DISABLE_CRONJOB_ORG_SYNC=true", summary)
                self.assertIn("| Native shorts schedule | Active", summary)
                self.assertIn("#### Remediation", summary)

    def test_automated_events_skip_with_notice_only_when_sync_explicitly_disabled(self) -> None:
        for event_name in ("push", "schedule"):
            for missing_case in (
                {"cronjob_api_key": "", "github_cron_token": "TEST_SECRET_GH_PAT_456"},
                {"cronjob_api_key": "TEST_SECRET_CRON_KEY_123", "github_cron_token": ""},
                {"cronjob_api_key": "", "github_cron_token": ""},
            ):
                with self.subTest(event_name=event_name, **missing_case):
                    proc, calls, summary = self._run_workflow_step(
                        event_name=event_name,
                        disable_cronjob_org_sync="true",
                        **missing_case,
                    )
                    self.assertEqual(proc.returncode, 0, proc.stderr)
                    self.assertEqual(calls, [])
                    self.assertIn("::notice::", proc.stdout + proc.stderr)
                    self.assertIn("DISABLE_CRONJOB_ORG_SYNC=true", proc.stdout + proc.stderr)
                    self.assertNotIn("::error::", proc.stderr)
                    self.assertIn("Skipped: disabled via DISABLE_CRONJOB_ORG_SYNC=true", summary)
                    self.assertIn("0 (skipped)", summary)
                    self.assertIn("#### Remediation", summary)

    def test_missing_cronjob_api_key_fails_loudly_when_native_schedule_disabled(self) -> None:
        for event_name in ("push", "schedule"):
            with self.subTest(event_name=event_name):
                proc, calls, summary = self._run_workflow_step(
                    event_name=event_name,
                    cronjob_api_key="",
                    disable_native_shorts_schedule="true",
                )
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(calls, [])
                self.assertIn("::error::CRONJOB_API_KEY", proc.stderr)
                self.assertIn("Failed: missing CRONJOB_API_KEY", summary)
                self.assertIn(
                    "| Native shorts schedule | Disabled (`DISABLE_NATIVE_SHORTS_SCHEDULE=true`) |",
                    summary,
                )
                self.assertIn("currently **disabled**", summary)

    def test_missing_github_cron_token_fails_loudly_when_native_schedule_disabled(self) -> None:
        for event_name in ("push", "schedule"):
            with self.subTest(event_name=event_name):
                proc, calls, summary = self._run_workflow_step(
                    event_name=event_name,
                    github_cron_token="",
                    disable_native_shorts_schedule="true",
                )
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(calls, [])
                self.assertIn("::error::GITHUB_CRON_TOKEN", proc.stderr)
                self.assertIn("Failed: missing GITHUB_CRON_TOKEN", summary)
                self.assertIn("#### Remediation", summary)

    def test_workflow_dispatch_fails_loudly_when_cronjob_api_key_missing(self) -> None:
        for action in ("check", "sync"):
            with self.subTest(action=action):
                proc, calls, summary = self._run_workflow_step(
                    event_name="workflow_dispatch",
                    input_action=action,
                    cronjob_api_key="",
                )
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(calls, [])
                self.assertIn("::error::CRONJOB_API_KEY", proc.stderr)
                self.assertIn("Failed: missing CRONJOB_API_KEY", summary)
                self.assertIn("#### Remediation", summary)

    def test_push_event_fails_loudly_when_github_cron_token_missing(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="push",
            github_cron_token="",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, [])
        self.assertIn("::error::GITHUB_CRON_TOKEN", proc.stderr)
        self.assertIn("Failed: missing GITHUB_CRON_TOKEN", summary)
        self.assertIn("DISABLE_CRONJOB_ORG_SYNC=true", summary)
        self.assertIn("#### Remediation", summary)

    def test_workflow_dispatch_sync_fails_loudly_when_github_cron_token_missing(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="sync",
            github_cron_token="",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, [])
        self.assertIn("::error::GITHUB_CRON_TOKEN", proc.stderr)
        self.assertIn("Failed: missing GITHUB_CRON_TOKEN", summary)
        self.assertIn("#### Remediation", summary)

    def test_auth_rejection_fails_loudly_without_retrying_sync_on_schedule(self) -> None:
        proc, calls, summary = self._run_workflow_step(
            event_name="schedule",
            scenario="auth_401",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, ["--check"])
        self.assertIn("::error::CRONJOB_API_KEY was rejected", proc.stderr)
        self.assertIn("HTTP 401/403", summary)
        self.assertIn("#### Remediation", summary)

    def test_schedule_post_remediation_verify_auth_error_emits_auth_summary(self) -> None:
        for scenario in ("drift_then_verify_auth_401", "drift_then_verify_auth_403"):
            with self.subTest(scenario=scenario):
                proc, calls, summary = self._run_workflow_step(
                    event_name="schedule",
                    scenario=scenario,
                )
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(calls, ["--check", "--sync", "--check"])
                self.assertIn(
                    "::error::CRONJOB_API_KEY was rejected during post-remediation verification (HTTP 401/403).",
                    proc.stderr,
                )
                self.assertIn(
                    "| Sync outcome | Failed: CRONJOB_API_KEY rejected (HTTP 401/403) |",
                    summary,
                )
                self.assertIn("Rotate or verify `CRONJOB_API_KEY`", summary)
                self.assertNotIn("drift remains after auto-remediation", summary)


class TestSetupCronjobOrgJobSpecsAndIdempotency(unittest.TestCase):
    """Verifies all 7 JOB_SPECS entries (5 English shorts + deploy + auto-reply) and sync idempotency."""

    def test_all_seven_job_specs_and_five_english_slots(self) -> None:
        self.assertEqual(len(cron.JOB_SPECS), 7)

        es_slots: dict[str, tuple[int, int]] = {}
        en_slots: dict[str, tuple[int, int]] = {}
        other_workflows: set[str] = set()

        for spec in cron.JOB_SPECS:
            wf = spec["workflow"]
            if wf == "daily_shorts_reels.yml":
                inputs = spec["body"]["inputs"]
                mode = inputs["mode"]
                lang = inputs.get("lang", "en")
                self.assertEqual(inputs.get("trigger_source"), "cronjob_org")
                slot = (spec["schedule"]["hours"][0], spec["schedule"]["minutes"][0])
                self.assertEqual(spec["schedule"]["timezone"], "UTC")
                if lang == "es":
                    es_slots[mode] = slot
                else:
                    en_slots[mode] = slot
                    self.assertNotIn("[ES]", spec["title"])
            else:
                other_workflows.add(wf)

        self.assertEqual(es_slots, {})
        self.assertEqual(
            en_slots,
            {
                "career_flight": (7, 0),
                "this_and_that": (9, 0),
                "linem_up": (11, 0),
                "played_with": (14, 0),
                "short": (17, 0),
            },
        )
        self.assertEqual(other_workflows, {"deploy.yml", "auto_reply_comments.yml"})

        # Zero daily video slots execute inside the 00-05_utc trough window
        for mode, (hour, _minute) in en_slots.items():
            self.assertNotIn(
                hour,
                range(0, 6),
                f"Slot {mode!r} must not be scheduled in 00-05_utc trough (got hour={hour})",
            )

        # Every adjacent pair (including wrap-around across midnight) has >= 45 min separation,
        # and every slot stays >= 45 min clear of the 06:15 UTC sync_cronjob_org.yml run.
        slot_minutes = sorted(hour * 60 + minute for hour, minute in en_slots.values())
        for idx in range(len(slot_minutes)):
            curr_min = slot_minutes[idx]
            next_min = (
                slot_minutes[idx + 1] if idx + 1 < len(slot_minutes) else slot_minutes[0] + 1440
            )
            self.assertGreaterEqual(
                next_min - curr_min,
                45,
                f"Adjacent video slots must be >= 45 minutes apart (got {next_min - curr_min}m)",
            )
            sync_min = 6 * 60 + 15
            sync_gap = min(abs(curr_min - sync_min), 1440 - abs(curr_min - sync_min))
            self.assertGreaterEqual(
                sync_gap,
                45,
                f"Video slot at {curr_min // 60:02d}:{curr_min % 60:02d} UTC is too close to 06:15 UTC sync",
            )

    def test_repeated_sync_is_idempotent_and_handles_429_retries(self) -> None:
        stored_jobs: list[dict] = []
        next_id = [100]
        call_methods: list[str] = []
        rate_limited_once = [False]

        def fake_urlopen(req, timeout=None):
            if timeout is None or timeout <= 0:
                raise AssertionError(f"Expected positive timeout, got {timeout!r}")
            method = req.get_method()
            call_methods.append(method)
            if method == "PUT" and not rate_limited_once[0]:
                rate_limited_once[0] = True
                raise urllib.error.HTTPError(
                    req.full_url,
                    429,
                    "Too Many Requests",
                    hdrs=None,
                    fp=io.BytesIO(b"rate limited"),
                )

            resp = mock.MagicMock()
            if method == "GET" and req.full_url.endswith("/jobs"):
                payload = {"jobs": [json.loads(json.dumps(j)) for j in stored_jobs]}
            elif method == "PUT":
                body = json.loads(req.data.decode("utf-8"))
                job_obj = dict(body["job"])
                job_obj["jobId"] = next_id[0]
                next_id[0] += 1
                stored_jobs.append(job_obj)
                payload = {"jobId": job_obj["jobId"]}
            else:
                raise AssertionError(f"Unexpected HTTP call: {method} {req.full_url}")

            resp.read.return_value = json.dumps(payload).encode("utf-8")
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = None
            return resp

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("time.sleep", return_value=None) as mock_sleep,
        ):
            self.assertTrue(cron.deploy_via_cronjob_api("KEY_1", "PAT_1"))
            self.assertEqual(len(stored_jobs), 7)
            self.assertTrue(rate_limited_once[0])
            self.assertTrue(mock_sleep.called)

            # Second sync must create/patch/delete 0 jobs (idempotent)
            call_methods.clear()
            self.assertTrue(cron.deploy_via_cronjob_api("KEY_1", "PAT_1"))
            self.assertEqual(call_methods, ["GET"])
            self.assertEqual(len(stored_jobs), 7)

            # Check passes with all 7 jobs in sync (both with and without token)
            self.assertTrue(cron.check_cronjob_api("KEY_1"))
            self.assertTrue(cron.check_cronjob_api("KEY_1", github_token="PAT_1"))

    def test_header_drift_normalization_and_redaction(self) -> None:
        spec = cron.JOB_SPECS[0]
        base_job = cron._build_job_payload(spec, "OLD_SECRET_PAT_ABC")["job"]

        # Case-insensitive header names should match cleanly
        lowercase_job = json.loads(json.dumps(base_job))
        lowercase_job["extendedData"]["headers"] = {
            k.lower(): v for k, v in base_job["extendedData"]["headers"].items()
        }
        self.assertEqual(cron._compute_job_drift(spec, lowercase_job), [])
        self.assertEqual(
            cron._compute_job_drift(spec, lowercase_job, github_token="OLD_SECRET_PAT_ABC"),
            [],
        )

        # Missing Authorization header is detected even without github_token
        no_auth_job = json.loads(json.dumps(base_job))
        del no_auth_job["extendedData"]["headers"]["Authorization"]
        self.assertIn("headers.Authorization missing", cron._compute_job_drift(spec, no_auth_job))

        # Non-secret header drift is detected
        bad_ua_job = json.loads(json.dumps(base_job))
        bad_ua_job["extendedData"]["headers"]["User-Agent"] = "Other-Agent"
        ua_drifts = cron._compute_job_drift(spec, bad_ua_job)
        self.assertTrue(any("headers.User-Agent" in d for d in ua_drifts), ua_drifts)

        # Token mismatch produces redacted drift without leaking old or new token
        drifts = cron._compute_job_drift(spec, base_job, github_token="NEW_SECRET_PAT_XYZ")
        self.assertEqual(drifts, ["headers.Authorization mismatch (redacted)"])
        joined = " ".join(drifts)
        self.assertNotIn("OLD_SECRET_PAT_ABC", joined)
        self.assertNotIn("NEW_SECRET_PAT_XYZ", joined)

    def test_token_rotation_and_force_sync_patch_all_seven_jobs_without_leaking_secrets(
        self,
    ) -> None:
        api_key = "SUPER_SECRET_API_KEY_999"
        old_token = "OLD_ROTATED_GH_TOKEN_111"
        new_token = "NEW_ROTATED_GH_TOKEN_222"

        stored_jobs: list[dict] = []
        for idx, spec in enumerate(cron.JOB_SPECS, start=100):
            job_obj = json.loads(json.dumps(cron._build_job_payload(spec, old_token)["job"]))
            job_obj["jobId"] = idx
            stored_jobs.append(job_obj)

        call_methods: list[str] = []

        def fake_urlopen(req, timeout=None):
            if timeout is None or timeout <= 0:
                raise AssertionError(f"Expected positive timeout, got {timeout!r}")
            method = req.get_method()
            call_methods.append(method)
            resp = mock.MagicMock()
            if method == "GET" and req.full_url.endswith("/jobs"):
                payload = {"jobs": [json.loads(json.dumps(j)) for j in stored_jobs]}
            elif method == "PATCH":
                jid = int(req.full_url.rsplit("/", 1)[1])
                body = json.loads(req.data.decode("utf-8"))
                for i, existing in enumerate(stored_jobs):
                    if existing["jobId"] == jid:
                        updated = dict(body["job"])
                        updated["jobId"] = jid
                        stored_jobs[i] = updated
                        break
                payload = {}
            else:
                raise AssertionError(f"Unexpected HTTP call: {method} {req.full_url}")

            resp.read.return_value = json.dumps(payload).encode("utf-8")
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = None
            return resp

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("time.sleep", return_value=None),
        ):
            # 1. Check with new token detects drift on all 7 jobs and redacts tokens
            buf = io.StringIO()
            with redirect_stdout(buf), redirect_stderr(buf):
                self.assertFalse(cron.check_cronjob_api(api_key, github_token=new_token))
            check_out = buf.getvalue()
            self.assertEqual(check_out.count("headers.Authorization mismatch (redacted)"), 7)
            for secret in (api_key, old_token, new_token):
                self.assertNotIn(secret, check_out)

            # 2. Sync with new token PATCHes all 7 jobs without leaking secrets
            call_methods.clear()
            buf = io.StringIO()
            with redirect_stdout(buf), redirect_stderr(buf):
                self.assertTrue(cron.deploy_via_cronjob_api(api_key, new_token))
            sync_out = buf.getvalue()
            self.assertEqual(call_methods.count("PATCH"), 7)
            for secret in (api_key, old_token, new_token):
                self.assertNotIn(secret, sync_out)
            for job in stored_jobs:
                self.assertEqual(
                    job["extendedData"]["headers"]["Authorization"],
                    f"Bearer {new_token}",
                )

            # 3. Check with new token now passes
            self.assertTrue(cron.check_cronjob_api(api_key, github_token=new_token))

            # 4. Sync with force=True PATCHes all 7 jobs even when already in sync
            call_methods.clear()
            buf = io.StringIO()
            with redirect_stdout(buf), redirect_stderr(buf):
                self.assertTrue(cron.deploy_via_cronjob_api(api_key, new_token, force=True))
            force_out = buf.getvalue()
            self.assertEqual(call_methods.count("PATCH"), 7)
            for secret in (api_key, old_token, new_token):
                self.assertNotIn(secret, force_out)

    def test_api_request_json_rejects_non_positive_timeout_and_cli_rejects_force_without_sync(
        self,
    ) -> None:
        for bad_timeout in (0, -1, -0.5):
            with self.subTest(timeout=bad_timeout):
                with self.assertRaises(ValueError):
                    cron._api_request_json(
                        "https://api.cron-job.org/jobs",
                        "KEY_1",
                        timeout=bad_timeout,
                    )

        script_path = REPO_ROOT / "scripts" / "setup_cronjob_org.py"
        for argv in (["--force"], ["--check", "--force"]):
            with self.subTest(argv=argv):
                proc = subprocess.run(
                    [sys.executable, str(script_path), *argv],
                    capture_output=True,
                    text=True,
                )
                self.assertNotEqual(proc.returncode, 0)
                self.assertIn("--force can only be used with --sync", proc.stderr)

    def test_check_reports_and_sync_deletes_orphaned_daily_shorts_jobs_including_2300_utc(
        self,
    ) -> None:
        api_key = "TEST_ORPHAN_API_KEY"
        gh_token = "TEST_ORPHAN_GH_PAT"

        stored_jobs: list[dict] = []
        for idx, spec in enumerate(cron.JOB_SPECS, start=100):
            job_obj = json.loads(json.dumps(cron._build_job_payload(spec, gh_token)["job"]))
            job_obj["jobId"] = idx
            stored_jobs.append(job_obj)

        # Add an orphaned 23:00 UTC daily_shorts_reels.yml job and a duplicate slot job
        orphan_2300 = {
            "jobId": 901,
            "title": "⚽ Playmaker Legacy: Nightly Short (23:00 UTC)",
            "url": cron._build_dispatch_url("daily_shorts_reels.yml"),
            "enabled": True,
            "saveResponses": False,
            "requestMethod": 1,
            "schedule": {
                "timezone": "UTC",
                "hours": [23],
                "minutes": [0],
                "mdays": [-1],
                "months": [-1],
                "wdays": [-1],
            },
            "extendedData": {
                "headers": {
                    "Authorization": f"Bearer {gh_token}",
                    **cron.EXPECTED_NON_SECRET_HEADERS,
                },
                "body": json.dumps({"ref": "main", "inputs": {"mode": "teammates"}}),
            },
        }
        # Add a legacy Spanish [ES] daily_shorts_reels.yml job that should also be deleted as orphaned
        orphan_es = {
            "jobId": 902,
            "title": "⚽ Playmaker 11 [ES]: Short [ES] (01:30 UTC)",
            "url": cron._build_dispatch_url("daily_shorts_reels.yml"),
            "enabled": True,
            "saveResponses": False,
            "requestMethod": 1,
            "schedule": {
                "timezone": "UTC",
                "hours": [1],
                "minutes": [30],
                "mdays": [-1],
                "months": [-1],
                "wdays": [-1],
            },
            "extendedData": {
                "headers": {
                    "Authorization": f"Bearer {gh_token}",
                    **cron.EXPECTED_NON_SECRET_HEADERS,
                },
                "body": json.dumps({"ref": "main", "inputs": {"mode": "short", "lang": "es"}}),
            },
        }
        # Add an unrelated non-Playmaker job that must NEVER be deleted
        unrelated_job = {
            "jobId": 999,
            "title": "Personal Uptime Ping",
            "url": "https://example.com/healthz",
            "enabled": True,
            "saveResponses": False,
            "requestMethod": 0,
            "schedule": {
                "timezone": "UTC",
                "hours": [-1],
                "minutes": [0],
                "mdays": [-1],
                "months": [-1],
                "wdays": [-1],
            },
            "extendedData": {"headers": {}, "body": ""},
        }
        stored_jobs.extend([orphan_2300, orphan_es, unrelated_job])

        deleted_ids: list[int] = []

        def fake_urlopen(req, timeout=None):
            method = req.get_method()
            resp = mock.MagicMock()
            if method == "GET" and req.full_url.endswith("/jobs"):
                payload = {"jobs": [json.loads(json.dumps(j)) for j in stored_jobs]}
            elif method == "DELETE":
                jid = int(req.full_url.rsplit("/", 1)[1])
                deleted_ids.append(jid)
                stored_jobs[:] = [j for j in stored_jobs if j["jobId"] != jid]
                payload = {}
            else:
                raise AssertionError(f"Unexpected HTTP call: {method} {req.full_url}")

            resp.read.return_value = json.dumps(payload).encode("utf-8")
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = None
            return resp

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("time.sleep", return_value=None),
        ):
            # 1. --check must fail and report both orphaned daily_shorts_reels.yml jobs as DRIFT
            buf = io.StringIO()
            with redirect_stdout(buf), redirect_stderr(buf):
                self.assertFalse(cron.check_cronjob_api(api_key, github_token=gh_token))
            check_out = buf.getvalue()
            self.assertIn("DRIFT: Unexpected orphaned daily_shorts_reels.yml job", check_out)
            self.assertIn("901", check_out)
            self.assertIn("902", check_out)
            self.assertNotIn("999", check_out)

            # 2. --sync must DELETE only the orphaned daily_shorts_reels.yml jobs (901, 902)
            self.assertTrue(cron.deploy_via_cronjob_api(api_key, gh_token))
            self.assertEqual(sorted(deleted_ids), [901, 902])
            remaining_ids = {j["jobId"] for j in stored_jobs}
            self.assertNotIn(901, remaining_ids)
            self.assertNotIn(902, remaining_ids)
            self.assertIn(999, remaining_ids)
            self.assertEqual(len(remaining_ids), len(cron.JOB_SPECS) + 1)

            # 3. --check now passes cleanly with all 7 specs and 0 orphans
            self.assertTrue(cron.check_cronjob_api(api_key, github_token=gh_token))

    def test_check_publish_window_cli_and_negative_window_validation(self) -> None:
        script_path = REPO_ROOT / "scripts" / "setup_cronjob_org.py"
        with tempfile.TemporaryDirectory() as tmpdir:
            gh_out = Path(tmpdir) / "gh_out.txt"
            summary = Path(tmpdir) / "summary.md"
            proc = subprocess.run(
                [
                    sys.executable,
                    str(script_path),
                    "--check-publish-window",
                    "--mode",
                    "this_and_that",
                    "--event-name",
                    "workflow_dispatch",
                    "--trigger-source",
                    "manual",
                    "--force-dispatch",
                    "false",
                    "--dry-run",
                    "false",
                    "--now-utc",
                    "2026-12-26T23:01:00Z",
                    "--github-output",
                    str(gh_out),
                    "--step-summary",
                    str(summary),
                ],
                capture_output=True,
                text=True,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertIn("skip=true\n", gh_out.read_text(encoding="utf-8"))
            summary_text = summary.read_text(encoding="utf-8")
            self.assertIn("this_and_that", summary_text)
            self.assertIn("08:45-10:30 UTC", summary_text)
            self.assertIn("force=true", summary_text)

        with self.assertRaises(ValueError):
            cron.check_publish_window("this_and_that", before_minutes=-1)
        with self.assertRaises(ValueError):
            cron.check_publish_window("this_and_that", after_minutes=-5)

    def test_disable_all_sets_enabled_false_without_deleting_and_is_idempotent_and_reversible(
        self,
    ) -> None:
        api_key = "TEST_STANDBY_API_KEY"
        gh_token = "TEST_STANDBY_GH_PAT"

        stored_jobs: list[dict] = []
        for idx, spec in enumerate(cron.JOB_SPECS, start=200):
            job_obj = json.loads(json.dumps(cron._build_job_payload(spec, gh_token)["job"]))
            job_obj["jobId"] = idx
            stored_jobs.append(job_obj)

        # Unrelated non-Playmaker job must remain untouched
        stored_jobs.append(
            {
                "jobId": 999,
                "title": "Personal Uptime Ping",
                "url": "https://example.com/healthz",
                "enabled": True,
                "saveResponses": False,
                "requestMethod": 0,
                "schedule": {
                    "timezone": "UTC",
                    "hours": [-1],
                    "minutes": [0],
                    "mdays": [-1],
                    "months": [-1],
                    "wdays": [-1],
                },
                "extendedData": {"headers": {}, "body": ""},
            }
        )

        patch_payloads: list[tuple[int, dict]] = []
        call_methods: list[str] = []

        def fake_urlopen(req, timeout=None):
            method = req.get_method()
            call_methods.append(method)
            resp = mock.MagicMock()
            if method == "GET" and req.full_url.endswith("/jobs"):
                payload = {"jobs": [json.loads(json.dumps(j)) for j in stored_jobs]}
            elif method == "PATCH":
                jid = int(req.full_url.rsplit("/", 1)[1])
                body = json.loads(req.data.decode("utf-8"))
                patch_payloads.append((jid, body))
                for existing in stored_jobs:
                    if existing["jobId"] == jid:
                        existing.update(body["job"])
                        break
                payload = {}
            else:
                raise AssertionError(f"Unexpected HTTP call: {method} {req.full_url}")

            resp.read.return_value = json.dumps(payload).encode("utf-8")
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = None
            return resp

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen),
            mock.patch("time.sleep", return_value=None),
        ):
            # 1. --disable-all disables all 7 JOB_SPECS jobs via PATCH without deleting any
            self.assertTrue(cron.disable_via_cronjob_api(api_key))
            self.assertNotIn("DELETE", call_methods)
            self.assertEqual(len(patch_payloads), 7)
            for _jid, body in patch_payloads:
                self.assertEqual(body, {"job": {"enabled": False}})
            playmaker_jobs = [j for j in stored_jobs if j["jobId"] != 999]
            self.assertEqual(len(playmaker_jobs), 7)
            self.assertTrue(all(j["enabled"] is False for j in playmaker_jobs))
            unrelated = next(j for j in stored_jobs if j["jobId"] == 999)
            self.assertTrue(unrelated["enabled"])

            # 2. Second --disable-all is idempotent (0 PATCH calls)
            call_methods.clear()
            patch_payloads.clear()
            self.assertTrue(cron.disable_via_cronjob_api(api_key))
            self.assertEqual(call_methods, ["GET"])
            self.assertEqual(patch_payloads, [])

            # 3. Emergency rollback via --sync re-enables all 7 jobs
            call_methods.clear()
            self.assertTrue(cron.deploy_via_cronjob_api(api_key, gh_token))
            self.assertEqual(call_methods.count("PATCH"), 7)
            self.assertTrue(all(j["enabled"] is True for j in playmaker_jobs))
            self.assertTrue(cron.check_cronjob_api(api_key, github_token=gh_token))

    def test_disable_all_cli_requires_api_key_and_rejects_force(self) -> None:
        script_path = REPO_ROOT / "scripts" / "setup_cronjob_org.py"
        env_no_key = {k: v for k, v in os.environ.items() if k != "CRONJOB_API_KEY"}
        proc_missing = subprocess.run(
            [sys.executable, str(script_path), "--disable-all"],
            env=env_no_key,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc_missing.returncode, 1)
        self.assertIn("Missing CRONJOB_API_KEY", proc_missing.stdout)

        proc_force = subprocess.run(
            [sys.executable, str(script_path), "--disable-all", "--force"],
            env=env_no_key,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(proc_force.returncode, 0)
        self.assertIn("--force can only be used with --sync", proc_force.stderr)


if __name__ == "__main__":
    unittest.main()

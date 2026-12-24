"""Unit tests for scripts/sync_branch_protection.py."""

from __future__ import annotations

import copy
import io
import json
import os
import subprocess
import tempfile
import textwrap
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

from scripts import sync_branch_protection as sbp

WORKFLOW_PATH = sbp.REPO_ROOT / ".github" / "workflows" / "sync_branch_protection.yml"

STUB_SYNC_SCRIPT = textwrap.dedent(
    """\
    #!/usr/bin/env python3
    import os
    import sys
    from pathlib import Path

    args = sys.argv[1:]
    calls_file = Path(os.environ["STUB_CALLS_FILE"])
    tokens_file = Path(os.environ["STUB_TOKENS_FILE"])
    with calls_file.open("a", encoding="utf-8") as fh:
        fh.write(" ".join(args) + "\\n")
    with tokens_file.open("a", encoding="utf-8") as fh:
        fh.write(os.environ.get("GH_TOKEN", "") + "\\n")

    state_file = Path(os.environ["STUB_STATE_FILE"])
    scenario = os.environ.get("STUB_SCENARIO", "in_sync")
    classic_active = os.environ.get("STUB_CLASSIC_ACTIVE", "0") == "1"

    classic_warning = (
        "⚠️ Legacy classic branch protection is still enabled on 'main' for shahakz11/FootyArcade "
        "(enforcement_level=non_admins; contexts: Compile & Stage Hosting Dist).\\n"
        "   After verifying the active 'Main Branch Protection' ruleset is in sync, retire the "
        "legacy classic rule so only the versioned ruleset governs merges:\\n"
        "   1. Verify active ruleset: gh api -H 'Accept: application/vnd.github+json' "
        "repos/shahakz11/FootyArcade/rulesets\\n"
        "   2. Remove classic rule in GitHub UI (Settings -> Branches -> Branch protection rules "
        "-> main -> Delete) or via CLI: gh api -X DELETE "
        "repos/shahakz11/FootyArcade/branches/main/protection\\n"
        "   3. Confirm removal: gh api repos/shahakz11/FootyArcade/branches/main --jq '.protection' "
        "(expect enabled: false) and re-run python3 scripts/sync_branch_protection.py --diff\\n"
    )

    if "--validate" in args:
        if scenario == "validate_fail":
            print("❌ Ruleset specification validation failed:", file=sys.stderr)
            sys.exit(1)
        print("✅ Ruleset specification is valid and matches workflow aggregators.")
        sys.exit(0)

    if "--apply" in args:
        if scenario == "apply_auth_403":
            print(
                "❌ gh api POST repos/shahakz11/FootyArcade/rulesets failed: "
                "gh: Resource not accessible by personal access token (HTTP 403)",
                file=sys.stderr,
            )
            sys.exit(1)
        if scenario == "apply_auth_401":
            print(
                "❌ gh api POST repos/shahakz11/FootyArcade/rulesets failed: "
                "HTTP 401: Bad credentials",
                file=sys.stderr,
            )
            sys.exit(1)
        if scenario == "apply_error":
            print("❌ gh api POST repos/shahakz11/FootyArcade/rulesets failed: HTTP 500", file=sys.stderr)
            sys.exit(1)
        if scenario != "apply_then_still_drifted":
            state_file.write_text("applied", encoding="utf-8")
        print("✅ Successfully created ruleset 'Main Branch Protection' (id=77) on shahakz11/FootyArcade.")
        sys.exit(0)

    if "--diff" in args:
        if scenario == "diff_auth_403":
            print(
                "❌ gh api GET repos/shahakz11/FootyArcade/rulesets failed: "
                "gh: Forbidden (HTTP 403)",
                file=sys.stderr,
            )
            sys.exit(1)
        if scenario in ("missing_or_drifted", "apply_then_still_drifted") or (
            scenario == "drift_then_fixed" and not state_file.exists()
        ):
            print(
                "⚠️ Live ruleset 'Main Branch Protection' on shahakz11/FootyArcade is out of sync:",
                file=sys.stderr,
            )
            print("--- live (missing)", file=sys.stderr)
            print("+++ desired (.github/rulesets/main-branch-protection.json)", file=sys.stderr)
            print("@@ -1 +1,2 @@", file=sys.stderr)
            print("-{}", file=sys.stderr)
            print('+{"name": "Main Branch Protection"}', file=sys.stderr)
            if classic_active:
                print(classic_warning, file=sys.stderr, end="")
            sys.exit(1)
        print(
            "✅ Live ruleset 'Main Branch Protection' (id=77) on shahakz11/FootyArcade "
            "matches the versioned specification."
        )
        if classic_active:
            print(classic_warning, file=sys.stderr, end="")
        sys.exit(0)

    print(f"Unexpected args: {args}", file=sys.stderr)
    sys.exit(2)
    """
)


def _extract_run_script(workflow_text: str) -> str:
    """Extract the `run: |` block from sync_branch_protection.yml."""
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
        raise AssertionError("Could not locate `run: |` block in sync_branch_protection.yml")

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


class TestSyncBranchProtection(unittest.TestCase):
    def test_committed_spec_passes_validation_and_workflow_parity(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        expected_contexts = sbp.extract_workflow_aggregator_names(sbp.REPO_ROOT)
        self.assertEqual(
            expected_contexts,
            [
                "CI Gate (All Tests & Builds)",
                "Lint Gate (All Checks)",
                "Deploy PR Verification Gate",
            ],
        )
        self.assertEqual(
            sbp.validate_ruleset_spec(spec, expected_contexts=expected_contexts),
            [],
        )

    def test_validate_rejects_misconfigured_specs(self):
        base_spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)

        # Non-empty bypass_actors must be rejected
        with_bypass = copy.deepcopy(base_spec)
        with_bypass["bypass_actors"] = [{"actor_id": 5, "actor_type": "RepositoryRole"}]
        errors = sbp.validate_ruleset_spec(with_bypass)
        self.assertTrue(any("bypass_actors" in err for err in errors), errors)

        # strict_required_status_checks_policy=False must be rejected
        non_strict = copy.deepcopy(base_spec)
        non_strict["rules"][0]["parameters"]["strict_required_status_checks_policy"] = False
        errors = sbp.validate_ruleset_spec(non_strict)
        self.assertTrue(
            any("strict_required_status_checks_policy" in err for err in errors), errors
        )

        # Wrong integration_id must be rejected
        wrong_integration = copy.deepcopy(base_spec)
        wrong_integration["rules"][0]["parameters"]["required_status_checks"][0][
            "integration_id"
        ] = 99999
        errors = sbp.validate_ruleset_spec(wrong_integration)
        self.assertTrue(any("integration_id=15368" in err for err in errors), errors)

        # Missing ~DEFAULT_BRANCH must be rejected
        wrong_ref = copy.deepcopy(base_spec)
        wrong_ref["conditions"]["ref_name"]["include"] = ["refs/heads/main"]
        errors = sbp.validate_ruleset_spec(wrong_ref)
        self.assertTrue(any("~DEFAULT_BRANCH" in err for err in errors), errors)

        # Mismatched expected contexts must be rejected
        errors = sbp.validate_ruleset_spec(
            base_spec,
            expected_contexts=["CI Gate (All Tests & Builds)", "Lint Gate (All Checks)"],
        )
        self.assertTrue(any("do not match workflow aggregator names" in err for err in errors))

    def test_diff_mode_detects_in_sync_drifted_and_missing(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_in_sync = copy.deepcopy(spec)
        live_in_sync["id"] = 42
        live_in_sync["node_id"] = "RRS_example"
        live_in_sync["source_type"] = "Repository"

        in_sync, diff_text = sbp.diff_rulesets(spec, live_in_sync)
        self.assertTrue(in_sync)
        self.assertEqual(diff_text, "")

        live_drifted = copy.deepcopy(live_in_sync)
        live_drifted["rules"][0]["parameters"]["required_status_checks"].pop()
        in_sync, diff_text = sbp.diff_rulesets(spec, live_drifted)
        self.assertFalse(in_sync)
        self.assertIn("Deploy PR Verification Gate", diff_text)

        in_sync, diff_text = sbp.diff_rulesets(spec, None)
        self.assertFalse(in_sync)
        self.assertIn("live (missing)", diff_text)

    def test_cli_validate_succeeds_offline(self):
        stdout = io.StringIO()
        stderr = io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            rc = sbp.main(["--validate"])
        self.assertEqual(rc, 0, stderr.getvalue())
        self.assertIn("valid and matches workflow aggregators", stdout.getvalue())

    def test_cli_apply_creates_ruleset_when_missing(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        calls: list[list[str]] = []

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            calls.append(cmd)
            if "-X" not in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout="[]", stderr="")
            self.assertIn("POST", cmd)
            self.assertEqual(json.loads(input), spec)
            return subprocess.CompletedProcess(
                cmd, 0, stdout=json.dumps({"id": 77, "name": spec["name"]}), stderr=""
            )

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--apply"])

        self.assertEqual(rc, 0, stderr.getvalue())
        self.assertIn("created ruleset", stdout.getvalue())
        self.assertEqual(len(calls), 2)

    def test_cli_apply_updates_ruleset_when_drifted(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_summary = [{"id": 99, "name": spec["name"], "target": "branch"}]
        live_detail = copy.deepcopy(spec)
        live_detail["id"] = 99
        live_detail["rules"][0]["parameters"]["strict_required_status_checks_policy"] = False

        calls: list[list[str]] = []

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            calls.append(cmd)
            endpoint = cmd[-1] if "--input" not in cmd else cmd[-3]
            if endpoint.endswith("/rulesets") and "-X" not in cmd:
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_summary), stderr=""
                )
            if endpoint.endswith("/rulesets/99") and "-X" not in cmd:
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_detail), stderr=""
                )
            self.assertIn("PUT", cmd)
            self.assertTrue(endpoint.endswith("/rulesets/99"))
            self.assertEqual(json.loads(input), spec)
            return subprocess.CompletedProcess(
                cmd, 0, stdout=json.dumps({"id": 99, "name": spec["name"]}), stderr=""
            )

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--apply"])

        self.assertEqual(rc, 0, stderr.getvalue())
        self.assertIn("updated ruleset", stdout.getvalue())
        self.assertEqual(len(calls), 3)

    def test_fetch_classic_branch_protection_detects_enabled_and_disabled(self):
        enabled_payload = {
            "name": "main",
            "protected": True,
            "protection": {
                "enabled": True,
                "required_status_checks": {
                    "enforcement_level": "non_admins",
                    "contexts": [
                        "Compile & Stage Hosting Dist",
                        "Verify Daily Puzzles",
                        "Verify Puzzle Integrity",
                    ],
                },
            },
        }
        with mock.patch.object(sbp, "run_gh_api", return_value=enabled_payload) as mock_api:
            result = sbp.fetch_classic_branch_protection("shahakz11/FootyArcade", "main")
        mock_api.assert_called_once_with("repos/shahakz11/FootyArcade/branches/main")
        self.assertIsNotNone(result)
        assert result is not None
        self.assertTrue(result["enabled"])
        self.assertEqual(result["branch"], "main")
        self.assertEqual(result["enforcement_level"], "non_admins")
        self.assertEqual(
            result["contexts"],
            [
                "Compile & Stage Hosting Dist",
                "Verify Daily Puzzles",
                "Verify Puzzle Integrity",
            ],
        )

        disabled_payload = {
            "name": "main",
            "protected": True,
            "protection": {
                "enabled": False,
                "required_status_checks": {"enforcement_level": "off", "contexts": []},
            },
        }
        with mock.patch.object(sbp, "run_gh_api", return_value=disabled_payload):
            self.assertIsNone(sbp.fetch_classic_branch_protection("shahakz11/FootyArcade", "main"))

    def test_cli_diff_warns_when_classic_branch_protection_is_active(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_summary = [{"id": 55, "name": spec["name"], "target": "branch"}]
        live_detail = copy.deepcopy(spec)
        live_detail["id"] = 55
        branch_payload = {
            "name": "main",
            "protected": True,
            "protection": {
                "enabled": True,
                "required_status_checks": {
                    "enforcement_level": "non_admins",
                    "contexts": ["Compile & Stage Hosting Dist"],
                },
            },
        }

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            endpoint = cmd[-1]
            if endpoint.endswith("/rulesets"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_summary), stderr=""
                )
            if endpoint.endswith("/rulesets/55"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_detail), stderr=""
                )
            if endpoint.endswith("/branches/main"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(branch_payload), stderr=""
                )
            raise AssertionError(f"Unexpected gh api endpoint: {endpoint}")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--diff"])

        self.assertEqual(rc, 0)
        self.assertIn("matches the versioned specification", stdout.getvalue())
        self.assertIn(
            "Legacy classic branch protection is still enabled on 'main'", stderr.getvalue()
        )
        self.assertIn("enforcement_level=non_admins", stderr.getvalue())
        self.assertIn("Compile & Stage Hosting Dist", stderr.getvalue())
        self.assertIn(
            "DELETE repos/shahakz11/FootyArcade/branches/main/protection", stderr.getvalue()
        )

    def test_cli_diff_silent_on_classic_protection_when_disabled(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_summary = [{"id": 55, "name": spec["name"], "target": "branch"}]
        live_detail = copy.deepcopy(spec)
        live_detail["id"] = 55
        branch_payload = {
            "name": "main",
            "protected": True,
            "protection": {"enabled": False},
        }

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            endpoint = cmd[-1]
            if endpoint.endswith("/rulesets"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_summary), stderr=""
                )
            if endpoint.endswith("/rulesets/55"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_detail), stderr=""
                )
            if endpoint.endswith("/branches/main"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(branch_payload), stderr=""
                )
            raise AssertionError(f"Unexpected gh api endpoint: {endpoint}")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--diff"])

        self.assertEqual(rc, 0)
        self.assertIn("matches the versioned specification", stdout.getvalue())
        self.assertEqual(stderr.getvalue(), "")

    def test_cli_diff_emits_diff_and_classic_warning_when_ruleset_missing(self):
        branch_payload = {
            "name": "main",
            "protected": True,
            "protection": {
                "enabled": True,
                "required_status_checks": {
                    "enforcement_level": "non_admins",
                    "contexts": ["Compile & Stage Hosting Dist"],
                },
            },
        }

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            endpoint = cmd[-1]
            if endpoint.endswith("/rulesets"):
                return subprocess.CompletedProcess(cmd, 0, stdout="[]", stderr="")
            if endpoint.endswith("/branches/main"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(branch_payload), stderr=""
                )
            raise AssertionError(f"Unexpected gh api endpoint: {endpoint}")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--diff"])

        self.assertEqual(rc, 1)
        self.assertIn("live (missing)", stderr.getvalue())
        self.assertIn(
            "Legacy classic branch protection is still enabled on 'main'", stderr.getvalue()
        )


class TestSyncBranchProtectionWorkflowRouting(unittest.TestCase):
    """Executes the extracted sync_branch_protection.yml shell script against a stub script."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.workflow_text = WORKFLOW_PATH.read_text(encoding="utf-8")
        cls.run_script = _extract_run_script(cls.workflow_text)

    def test_run_script_passes_bash_syntax_check(self) -> None:
        proc = subprocess.run(
            ["bash", "-n"],
            input=self.run_script,
            text=True,
            capture_output=True,
        )
        self.assertEqual(proc.returncode, 0, f"bash -n failed:\n{proc.stderr}")

    def _run_workflow_step(
        self,
        *,
        event_name: str,
        input_action: str = "",
        admin_token: str | None = "TEST_ADMIN_RULESET_TOKEN_999",
        github_token: str | None = "TEST_DEFAULT_GITHUB_TOKEN_111",
        scenario: str = "in_sync",
        classic_active: bool = False,
    ) -> tuple[subprocess.CompletedProcess[str], list[str], list[str], str]:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            scripts_dir = tmp_path / "scripts"
            scripts_dir.mkdir(parents=True, exist_ok=True)
            stub_path = scripts_dir / "sync_branch_protection.py"
            stub_path.write_text(STUB_SYNC_SCRIPT, encoding="utf-8")

            calls_file = tmp_path / "calls.txt"
            tokens_file = tmp_path / "tokens.txt"
            state_file = tmp_path / "applied.flag"
            summary_file = tmp_path / "step_summary.md"

            env = {
                "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                "EVENT_NAME": event_name,
                "INPUT_ACTION": input_action,
                "GITHUB_STEP_SUMMARY": str(summary_file),
                "STUB_CALLS_FILE": str(calls_file),
                "STUB_TOKENS_FILE": str(tokens_file),
                "STUB_STATE_FILE": str(state_file),
                "STUB_SCENARIO": scenario,
                "STUB_CLASSIC_ACTIVE": "1" if classic_active else "0",
            }
            if admin_token is not None:
                env["ADMIN_RULESET_TOKEN"] = admin_token
            if github_token is not None:
                env["DEFAULT_GITHUB_TOKEN"] = github_token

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
            tokens = (
                [line.strip() for line in tokens_file.read_text(encoding="utf-8").splitlines()]
                if tokens_file.exists()
                else []
            )
            summary = summary_file.read_text(encoding="utf-8") if summary_file.exists() else ""

            # Guardrail: tokens must never leak into stdout, stderr, or step summary
            for secret in (admin_token, github_token):
                if secret:
                    self.assertNotIn(secret, proc.stdout)
                    self.assertNotIn(secret, proc.stderr)
                    self.assertNotIn(secret, summary)

            return proc, calls, tokens, summary

    def test_push_and_schedule_always_run_read_only_diff_and_never_apply(self) -> None:
        for event_name in ("push", "schedule"):
            with self.subTest(event_name=event_name):
                proc, calls, tokens, summary = self._run_workflow_step(
                    event_name=event_name,
                    input_action="apply",  # must be ignored on push/schedule
                    admin_token="",
                    scenario="missing_or_drifted",
                    classic_active=True,
                )
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(calls, ["--diff"])
                self.assertEqual(tokens, ["TEST_DEFAULT_GITHUB_TOKEN_111"])
                self.assertIn(f"| Trigger event | `{event_name}` |", summary)
                self.assertIn("| Operation mode | `diff` |", summary)
                self.assertIn("Failed: ruleset missing or drifted", summary)
                self.assertIn("```diff", summary)
                self.assertIn("--- live (missing)", summary)
                self.assertIn("#### Legacy Classic Branch Protection Warning", summary)
                self.assertIn("#### Remediation", summary)

    def test_diff_mode_prefers_admin_token_when_present_and_succeeds_in_sync(self) -> None:
        proc, calls, tokens, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="diff",
            scenario="in_sync",
            classic_active=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--diff"])
        self.assertEqual(tokens, ["TEST_ADMIN_RULESET_TOKEN_999"])
        self.assertIn("| Outcome | In sync (no drift detected) |", summary)
        self.assertIn("| Classic branch protection | Disabled (clean) |", summary)

    def test_apply_mode_fails_fast_when_admin_token_missing(self) -> None:
        proc, calls, tokens, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="apply",
            admin_token="",
            scenario="drift_then_fixed",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, [])
        self.assertEqual(tokens, [])
        self.assertIn("::error::ADMIN_RULESET_TOKEN", proc.stderr)
        self.assertIn("Failed: missing ADMIN_RULESET_TOKEN", summary)
        self.assertIn("Administration: Read and write", summary)
        self.assertIn("#### Remediation", summary)

    def test_apply_mode_fails_fast_on_http_401_and_403(self) -> None:
        for scenario in ("apply_auth_401", "apply_auth_403"):
            with self.subTest(scenario=scenario):
                proc, calls, tokens, summary = self._run_workflow_step(
                    event_name="workflow_dispatch",
                    input_action="apply",
                    scenario=scenario,
                )
                self.assertEqual(proc.returncode, 1)
                self.assertEqual(calls, ["--validate", "--apply"])
                self.assertEqual(
                    tokens, ["TEST_ADMIN_RULESET_TOKEN_999", "TEST_ADMIN_RULESET_TOKEN_999"]
                )
                self.assertIn("HTTP 401/403", proc.stderr)
                self.assertIn("ADMIN_RULESET_TOKEN rejected (HTTP 401/403)", summary)
                self.assertIn("Administration: Read and write", summary)

    def test_apply_mode_validates_applies_verifies_and_reports_classic_warning(self) -> None:
        proc, calls, tokens, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="apply",
            scenario="drift_then_fixed",
            classic_active=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--validate", "--apply", "--diff"])
        self.assertEqual(
            tokens,
            [
                "TEST_ADMIN_RULESET_TOKEN_999",
                "TEST_ADMIN_RULESET_TOKEN_999",
                "TEST_ADMIN_RULESET_TOKEN_999",
            ],
        )
        self.assertIn("| Outcome | Applied and verified in sync |", summary)
        self.assertIn("| Classic branch protection | Active (cleanup recommended) |", summary)
        self.assertIn("#### Legacy Classic Branch Protection Warning", summary)
        self.assertIn("::warning::Legacy classic branch protection", proc.stderr)

    def test_apply_mode_fails_when_post_apply_diff_still_drifted(self) -> None:
        proc, calls, _tokens, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="apply",
            scenario="apply_then_still_drifted",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, ["--validate", "--apply", "--diff"])
        self.assertIn("Failed: drift remains after apply", summary)
        self.assertIn("```diff", summary)

    def test_invalid_action_fails_fast(self) -> None:
        proc, calls, _tokens, summary = self._run_workflow_step(
            event_name="workflow_dispatch",
            input_action="delete_all",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, [])
        self.assertIn("::error::Unsupported action 'delete_all'", proc.stderr)
        self.assertIn("Failed: unsupported action 'delete_all'", summary)


if __name__ == "__main__":
    unittest.main()

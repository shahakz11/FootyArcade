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

    if "--retire-classic" in args:
        if scenario == "retire_auth_403":
            print(
                "❌ Failed to delete legacy classic branch protection on 'main' for "
                "shahakz11/FootyArcade: gh: Forbidden (HTTP 403)",
                file=sys.stderr,
            )
            sys.exit(1)
        if scenario == "retire_error":
            print(
                "❌ Refusing to retire legacy classic branch protection on 'main': "
                "live ruleset is drifted.",
                file=sys.stderr,
            )
            sys.exit(1)
        print(
            "✅ Retired legacy classic branch protection on 'main' for shahakz11/FootyArcade "
            "(verified active ruleset 'Main Branch Protection' id=77 in sync and "
            "protection.enabled=false)."
        )
        sys.exit(0)

    if "--sync-alert-issue" in args:
        print("✅ Branch protection alert issue reconciled.")
        sys.exit(0)

    print(f"Unexpected args: {args}", file=sys.stderr)
    sys.exit(2)
    """
)


def _extract_run_script(workflow_text: str) -> str:
    """Extract the first `run: |` block from sync_branch_protection.yml."""
    return _extract_run_script_by_step_name(
        workflow_text, "Run branch protection ruleset diff or opt-in apply"
    )


def _extract_run_script_by_step_name(workflow_text: str, step_name: str) -> str:
    """Extract the `run: |` block belonging to a specific step name."""
    lines = workflow_text.splitlines()
    step_idx = None
    for idx, line in enumerate(lines):
        if line.strip() == f"- name: {step_name}":
            step_idx = idx
            break
    if step_idx is None:
        raise AssertionError(f"Could not locate step {step_name!r} in sync_branch_protection.yml")

    start_idx = None
    run_indent = None
    for idx in range(step_idx + 1, len(lines)):
        line = lines[idx]
        stripped = line.lstrip(" ")
        if stripped.startswith("- name:"):
            break
        if stripped == "run: |":
            start_idx = idx + 1
            run_indent = len(line) - len(stripped)
            break
    if start_idx is None or run_indent is None:
        raise AssertionError(
            f"Could not locate `run: |` block for step {step_name!r} in sync_branch_protection.yml"
        )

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

        # Non-boolean strict_required_status_checks_policy must be rejected
        non_bool_strict = copy.deepcopy(base_spec)
        non_bool_strict["rules"][0]["parameters"]["strict_required_status_checks_policy"] = "false"
        errors = sbp.validate_ruleset_spec(non_bool_strict)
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
        live_detail["rules"][0]["parameters"]["strict_required_status_checks_policy"] = not spec[
            "rules"
        ][0]["parameters"]["strict_required_status_checks_policy"]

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

    def test_cli_retire_classic_refuses_when_ruleset_missing(self):
        calls: list[list[str]] = []

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            calls.append(cmd)
            endpoint = cmd[-1]
            if endpoint.endswith("/rulesets"):
                return subprocess.CompletedProcess(cmd, 0, stdout="[]", stderr="")
            raise AssertionError(f"Should not call {cmd!r} when ruleset is missing")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--retire-classic"])

        self.assertEqual(rc, 1)
        self.assertIn("Refusing to retire legacy classic branch protection", stderr.getvalue())
        self.assertIn("is missing", stderr.getvalue())
        self.assertFalse(any("DELETE" in cmd for cmd in calls))

    def test_cli_retire_classic_refuses_when_ruleset_drifted(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_summary = [{"id": 55, "name": spec["name"], "target": "branch"}]
        live_drifted = copy.deepcopy(spec)
        live_drifted["id"] = 55
        live_drifted["rules"][0]["parameters"]["required_status_checks"].pop()
        calls: list[list[str]] = []

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            calls.append(cmd)
            endpoint = cmd[-1]
            if endpoint.endswith("/rulesets"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_summary), stderr=""
                )
            if endpoint.endswith("/rulesets/55"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_drifted), stderr=""
                )
            raise AssertionError(f"Should not call {cmd!r} when ruleset is drifted")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--retire-classic"])

        self.assertEqual(rc, 1)
        self.assertIn("Refusing to retire legacy classic branch protection", stderr.getvalue())
        self.assertIn("is drifted", stderr.getvalue())
        self.assertFalse(any("DELETE" in cmd for cmd in calls))

    def test_cli_retire_classic_refuses_when_ruleset_inactive(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_summary = [{"id": 55, "name": spec["name"], "target": "branch"}]
        live_inactive = copy.deepcopy(spec)
        live_inactive["id"] = 55
        live_inactive["enforcement"] = "evaluate"
        calls: list[list[str]] = []

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            calls.append(cmd)
            endpoint = cmd[-1]
            if endpoint.endswith("/rulesets"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_summary), stderr=""
                )
            if endpoint.endswith("/rulesets/55"):
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_inactive), stderr=""
                )
            raise AssertionError(f"Should not call {cmd!r} when ruleset is inactive")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--retire-classic"])

        self.assertEqual(rc, 1)
        self.assertIn("is not active", stderr.getvalue())
        self.assertFalse(any("DELETE" in cmd for cmd in calls))

    def test_cli_retire_classic_rejects_validate_and_diff_combinations(self):
        for argv in (["--validate", "--retire-classic"], ["--diff", "--retire-classic"]):
            with self.subTest(argv=argv):
                stderr = io.StringIO()
                with redirect_stderr(stderr):
                    with self.assertRaises(SystemExit) as ctx:
                        sbp.main(argv)
                self.assertEqual(ctx.exception.code, 2)
                self.assertIn("--retire-classic cannot be combined", stderr.getvalue())

    def test_cli_retire_classic_deletes_and_verifies_when_active_and_in_sync(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_summary = [{"id": 55, "name": spec["name"], "target": "branch"}]
        live_detail = copy.deepcopy(spec)
        live_detail["id"] = 55
        classic_deleted = False
        calls: list[list[str]] = []

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            nonlocal classic_deleted
            calls.append(cmd)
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
                    cmd,
                    0,
                    stdout=json.dumps(
                        {
                            "name": "main",
                            "protected": True,
                            "protection": {"enabled": not classic_deleted},
                        }
                    ),
                    stderr="",
                )
            if endpoint.endswith("/branches/main/protection") and "DELETE" in cmd:
                classic_deleted = True
                return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
            raise AssertionError(f"Unexpected gh api call: {cmd}")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--retire-classic"])

        self.assertEqual(rc, 0, stderr.getvalue())
        self.assertTrue(classic_deleted)
        self.assertIn("Retired legacy classic branch protection", stdout.getvalue())
        self.assertIn("protection.enabled=false", stdout.getvalue())

    def test_cli_retire_classic_is_idempotent_when_already_disabled(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_summary = [{"id": 55, "name": spec["name"], "target": "branch"}]
        live_detail = copy.deepcopy(spec)
        live_detail["id"] = 55
        calls: list[list[str]] = []

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            calls.append(cmd)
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
                    cmd,
                    0,
                    stdout=json.dumps({"name": "main", "protection": {"enabled": False}}),
                    stderr="",
                )
            raise AssertionError(f"Unexpected gh api call: {cmd}")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--retire-classic"])

        self.assertEqual(rc, 0, stderr.getvalue())
        self.assertIn("already disabled", stdout.getvalue())
        self.assertFalse(any("DELETE" in cmd for cmd in calls))

    def test_cli_apply_with_retire_classic_verifies_fresh_diff_before_deleting(self):
        spec = sbp.load_ruleset_spec(sbp.DEFAULT_SPEC_PATH)
        live_detail = copy.deepcopy(spec)
        live_detail["id"] = 77
        created = False
        classic_deleted = False

        def fake_run(cmd, input=None, text=None, capture_output=None, check=None):
            nonlocal created, classic_deleted
            endpoint = cmd[-1] if "--input" not in cmd else cmd[-3]
            if endpoint.endswith("/rulesets") and "-X" not in cmd:
                payload = [{"id": 77, "name": spec["name"], "target": "branch"}] if created else []
                return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(payload), stderr="")
            if endpoint.endswith("/rulesets") and "POST" in cmd:
                created = True
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps({"id": 77, "name": spec["name"]}), stderr=""
                )
            if endpoint.endswith("/rulesets/77") and "-X" not in cmd:
                return subprocess.CompletedProcess(
                    cmd, 0, stdout=json.dumps(live_detail), stderr=""
                )
            if endpoint.endswith("/branches/main"):
                return subprocess.CompletedProcess(
                    cmd,
                    0,
                    stdout=json.dumps(
                        {"name": "main", "protection": {"enabled": not classic_deleted}}
                    ),
                    stderr="",
                )
            if endpoint.endswith("/branches/main/protection") and "DELETE" in cmd:
                classic_deleted = True
                return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
            raise AssertionError(f"Unexpected gh api call: {cmd}")

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch.object(sbp.subprocess, "run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = sbp.main(["--apply", "--retire-classic"])

        self.assertEqual(rc, 0, stderr.getvalue())
        self.assertTrue(created)
        self.assertTrue(classic_deleted)
        self.assertIn("created ruleset", stdout.getvalue())
        self.assertIn("Retired legacy classic branch protection", stdout.getvalue())

    def test_reconcile_alert_issue_creates_updates_and_closes_without_duplicates(self):
        api_calls: list[tuple[str, str, dict | None]] = []

        # 1. Create issue when none exists
        def fake_api_create(endpoint, *, method="GET", payload=None):
            api_calls.append((method, endpoint, payload))
            if method == "GET" and endpoint.startswith("repos/shahakz11/FootyArcade/issues"):
                return [
                    {"number": 10, "title": "Unrelated PR", "pull_request": {}},
                    {"number": 11, "title": "Unrelated issue", "body": "hello", "labels": []},
                ]
            if method == "POST" and endpoint.endswith("/labels"):
                return {"name": sbp.ALERT_ISSUE_LABEL}
            if method == "POST" and endpoint.endswith("/issues"):
                return {"number": 42}
            raise AssertionError(f"Unexpected call: {method} {endpoint}")

        with mock.patch.object(sbp, "run_gh_api", side_effect=fake_api_create):
            action, numbers = sbp.reconcile_alert_issue(
                "shahakz11/FootyArcade",
                status="alert",
                event_name="schedule",
                mode="diff",
                failure_kind="drift",
                outcome="Failed: ruleset missing or drifted",
                remediation="Run workflow_dispatch with action: apply",
                run_url="https://github.com/shahakz11/FootyArcade/actions/runs/123",
                diff_text="--- live (missing)\n+++ desired\n",
            )
        self.assertEqual(action, "created")
        self.assertEqual(numbers, [42])
        create_payload = next(p for m, e, p in api_calls if m == "POST" and e.endswith("/issues"))
        assert create_payload is not None
        self.assertEqual(create_payload["title"], sbp.ALERT_ISSUE_TITLE)
        self.assertEqual(create_payload["labels"], [sbp.ALERT_ISSUE_LABEL])
        self.assertIn(sbp.ALERT_ISSUE_MARKER, create_payload["body"])
        self.assertIn("--- live (missing)", create_payload["body"])

        # 2. Update existing issue in place without creating duplicates
        api_calls.clear()

        def fake_api_update(endpoint, *, method="GET", payload=None):
            api_calls.append((method, endpoint, payload))
            if method == "GET" and endpoint.startswith("repos/shahakz11/FootyArcade/issues"):
                return [
                    {
                        "number": 42,
                        "title": sbp.ALERT_ISSUE_TITLE,
                        "body": f"{sbp.ALERT_ISSUE_MARKER}\nold body",
                        "labels": [{"name": sbp.ALERT_ISSUE_LABEL}],
                    }
                ]
            if method == "POST" and endpoint.endswith("/labels"):
                raise RuntimeError("HTTP 422: already_exists")
            if method == "PATCH" and endpoint.endswith("/issues/42"):
                return {"number": 42}
            raise AssertionError(f"Unexpected call: {method} {endpoint}")

        with mock.patch.object(sbp, "run_gh_api", side_effect=fake_api_update):
            action, numbers = sbp.reconcile_alert_issue(
                "shahakz11/FootyArcade",
                status="alert",
                event_name="schedule",
                mode="diff",
                failure_kind="auth",
                outcome="Failed: ADMIN_RULESET_TOKEN rejected (HTTP 401/403)",
                remediation="Rotate ADMIN_RULESET_TOKEN",
            )
        self.assertEqual(action, "updated")
        self.assertEqual(numbers, [42])
        self.assertFalse(any(m == "POST" and e.endswith("/issues") for m, e, _ in api_calls))
        patch_payload = next(
            p for m, e, p in api_calls if m == "PATCH" and e.endswith("/issues/42")
        )
        assert patch_payload is not None
        self.assertIn("HTTP 401/403", patch_payload["body"])

        # 3. Close open issue when clean --diff succeeds
        api_calls.clear()

        def fake_api_close(endpoint, *, method="GET", payload=None):
            api_calls.append((method, endpoint, payload))
            if method == "GET" and endpoint.startswith("repos/shahakz11/FootyArcade/issues"):
                return [
                    {
                        "number": 42,
                        "title": sbp.ALERT_ISSUE_TITLE,
                        "body": f"{sbp.ALERT_ISSUE_MARKER}\nold body",
                        "labels": [{"name": sbp.ALERT_ISSUE_LABEL}],
                    }
                ]
            if method == "POST" and endpoint.endswith("/issues/42/comments"):
                return {"id": 999}
            if method == "PATCH" and endpoint.endswith("/issues/42"):
                return {"number": 42, "state": "closed"}
            raise AssertionError(f"Unexpected call: {method} {endpoint}")

        with mock.patch.object(sbp, "run_gh_api", side_effect=fake_api_close):
            action, numbers = sbp.reconcile_alert_issue(
                "shahakz11/FootyArcade",
                status="ok",
                run_url="https://github.com/shahakz11/FootyArcade/actions/runs/456",
            )
        self.assertEqual(action, "closed")
        self.assertEqual(numbers, [42])
        close_payload = next(
            p for m, e, p in api_calls if m == "PATCH" and e.endswith("/issues/42")
        )
        assert close_payload is not None
        self.assertEqual(close_payload["state"], "closed")

        # 4. No-op when clean and no open issue exists
        with mock.patch.object(sbp, "run_gh_api", return_value=[]):
            action, numbers = sbp.reconcile_alert_issue("shahakz11/FootyArcade", status="ok")
        self.assertEqual(action, "noop")
        self.assertEqual(numbers, [])

    def test_cli_sync_alert_issue_reads_diff_and_classic_files(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            diff_file = tmp / "diff.txt"
            classic_file = tmp / "classic.txt"
            diff_file.write_text("--- live (missing)\n+++ desired\n", encoding="utf-8")
            classic_file.write_text("Legacy classic warning\n", encoding="utf-8")

            stdout = io.StringIO()
            stderr = io.StringIO()
            with (
                mock.patch.object(
                    sbp, "reconcile_alert_issue", return_value=("created", [88])
                ) as mock_reconcile,
                redirect_stdout(stdout),
                redirect_stderr(stderr),
            ):
                rc = sbp.main(
                    [
                        "--sync-alert-issue",
                        "--alert-status",
                        "alert",
                        "--alert-event",
                        "schedule",
                        "--alert-mode",
                        "diff",
                        "--alert-failure-kind",
                        "drift",
                        "--alert-outcome",
                        "Failed: ruleset missing",
                        "--alert-remediation",
                        "Run apply",
                        "--alert-diff-file",
                        str(diff_file),
                        "--alert-classic-file",
                        str(classic_file),
                    ]
                )

            self.assertEqual(rc, 0, stderr.getvalue())
            self.assertIn("created", stdout.getvalue())
            self.assertIn("#88", stdout.getvalue())
            mock_reconcile.assert_called_once()
            kwargs = mock_reconcile.call_args.kwargs
            self.assertEqual(kwargs["status"], "alert")
            self.assertIn("--- live (missing)", kwargs["diff_text"])
            self.assertIn("Legacy classic warning", kwargs["classic_warning"])


class TestSyncBranchProtectionWorkflowRouting(unittest.TestCase):
    """Executes the extracted sync_branch_protection.yml shell script against a stub script."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.workflow_text = WORKFLOW_PATH.read_text(encoding="utf-8")
        cls.run_script = _extract_run_script(cls.workflow_text)
        cls.alert_script = _extract_run_script_by_step_name(
            cls.workflow_text, "Reconcile branch protection drift tracking issue"
        )

    def test_run_script_passes_bash_syntax_check(self) -> None:
        for label, script in (("sync", self.run_script), ("drift-alert", self.alert_script)):
            with self.subTest(script=label):
                proc = subprocess.run(
                    ["bash", "-n"],
                    input=script,
                    text=True,
                    capture_output=True,
                )
                self.assertEqual(proc.returncode, 0, f"bash -n failed for {label}:\n{proc.stderr}")

    def _run_workflow_step(
        self,
        *,
        event_name: str,
        input_action: str = "",
        input_retire_classic: str = "",
        enable_auto_sync: str | None = None,
        admin_token: str | None = "TEST_ADMIN_RULESET_TOKEN_999",
        github_token: str | None = "TEST_DEFAULT_GITHUB_TOKEN_111",
        scenario: str = "in_sync",
        classic_active: bool = False,
    ) -> tuple[subprocess.CompletedProcess[str], list[str], list[str], str]:
        proc, calls, tokens, summary, _outputs = self._run_workflow_step_with_outputs(
            event_name=event_name,
            input_action=input_action,
            input_retire_classic=input_retire_classic,
            enable_auto_sync=enable_auto_sync,
            admin_token=admin_token,
            github_token=github_token,
            scenario=scenario,
            classic_active=classic_active,
        )
        return proc, calls, tokens, summary

    def _run_workflow_step_with_outputs(
        self,
        *,
        event_name: str,
        input_action: str = "",
        input_retire_classic: str = "",
        enable_auto_sync: str | None = None,
        admin_token: str | None = "TEST_ADMIN_RULESET_TOKEN_999",
        github_token: str | None = "TEST_DEFAULT_GITHUB_TOKEN_111",
        scenario: str = "in_sync",
        classic_active: bool = False,
    ) -> tuple[subprocess.CompletedProcess[str], list[str], list[str], str, dict[str, str]]:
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
            output_file = tmp_path / "github_output.txt"

            env = {
                "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                "EVENT_NAME": event_name,
                "INPUT_ACTION": input_action,
                "INPUT_RETIRE_CLASSIC": input_retire_classic,
                "GITHUB_STEP_SUMMARY": str(summary_file),
                "GITHUB_OUTPUT": str(output_file),
                "STUB_CALLS_FILE": str(calls_file),
                "STUB_TOKENS_FILE": str(tokens_file),
                "STUB_STATE_FILE": str(state_file),
                "STUB_SCENARIO": scenario,
                "STUB_CLASSIC_ACTIVE": "1" if classic_active else "0",
            }
            if enable_auto_sync is not None:
                env["ENABLE_RULESET_AUTO_SYNC"] = enable_auto_sync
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
            outputs: dict[str, str] = {}
            if output_file.exists():
                for line in output_file.read_text(encoding="utf-8").splitlines():
                    if "=" in line:
                        key, value = line.split("=", 1)
                        outputs[key] = value

            # Guardrail: tokens must never leak into stdout, stderr, step summary, or outputs
            output_text = output_file.read_text(encoding="utf-8") if output_file.exists() else ""
            for secret in (admin_token, github_token):
                if secret:
                    self.assertNotIn(secret, proc.stdout)
                    self.assertNotIn(secret, proc.stderr)
                    self.assertNotIn(secret, summary)
                    self.assertNotIn(secret, output_text)

            return proc, calls, tokens, summary, outputs

    def _run_alert_step(
        self,
        outputs: dict[str, str],
        *,
        github_token: str = "TEST_DEFAULT_GITHUB_TOKEN_111",
    ) -> tuple[subprocess.CompletedProcess[str], list[str], list[str]]:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            scripts_dir = tmp_path / "scripts"
            scripts_dir.mkdir(parents=True, exist_ok=True)
            stub_path = scripts_dir / "sync_branch_protection.py"
            stub_path.write_text(STUB_SYNC_SCRIPT, encoding="utf-8")

            calls_file = tmp_path / "calls.txt"
            tokens_file = tmp_path / "tokens.txt"
            state_file = tmp_path / "applied.flag"

            env = {
                "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
                "GH_TOKEN": github_token,
                "ALERT_STATUS": outputs.get("alert_status", ""),
                "ALERT_FAILURE_KIND": outputs.get("failure_kind", ""),
                "ALERT_EVENT": outputs.get("event_name", ""),
                "ALERT_MODE": outputs.get("mode", ""),
                "ALERT_OUTCOME": outputs.get("outcome", ""),
                "ALERT_REMEDIATION": outputs.get("remediation", ""),
                "ALERT_DIFF_B64": outputs.get("diff_b64", ""),
                "ALERT_CLASSIC_B64": outputs.get("classic_b64", ""),
                "ALERT_RUN_URL": "https://github.com/shahakz11/FootyArcade/actions/runs/999",
                "STUB_CALLS_FILE": str(calls_file),
                "STUB_TOKENS_FILE": str(tokens_file),
                "STUB_STATE_FILE": str(state_file),
            }
            proc = subprocess.run(
                ["bash", "-c", self.alert_script],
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
            self.assertNotIn(github_token, proc.stdout)
            self.assertNotIn(github_token, proc.stderr)
            return proc, calls, tokens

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

    def test_push_auto_apply_runs_validate_apply_diff_when_enabled_with_admin_token(self) -> None:
        proc, calls, tokens, summary, outputs = self._run_workflow_step_with_outputs(
            event_name="push",
            input_retire_classic="true",  # must never auto-retire classic on push
            enable_auto_sync="true",
            admin_token="TEST_ADMIN_RULESET_TOKEN_999",
            scenario="drift_then_fixed",
            classic_active=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--validate", "--apply", "--diff"])
        self.assertNotIn("--retire-classic", calls)
        self.assertEqual(tokens, ["TEST_ADMIN_RULESET_TOKEN_999"] * 3)
        self.assertIn("| Trigger event | `push` |", summary)
        self.assertIn("| Operation mode | `apply` |", summary)
        self.assertIn("| Auto-sync on push | `true` |", summary)
        self.assertIn("| Retire classic protection | `false` |", summary)
        self.assertIn("| Outcome | Applied and verified in sync |", summary)
        self.assertEqual(outputs["alert_status"], "ok")
        self.assertEqual(outputs["failure_kind"], "none")
        self.assertEqual(outputs["mode"], "apply")

    def test_push_falls_back_to_read_only_diff_when_auto_sync_unset_false_or_token_missing(
        self,
    ) -> None:
        cases = (
            ("unset_var", "", "TEST_ADMIN_RULESET_TOKEN_999", "TEST_ADMIN_RULESET_TOKEN_999"),
            ("false_var", "false", "TEST_ADMIN_RULESET_TOKEN_999", "TEST_ADMIN_RULESET_TOKEN_999"),
            ("missing_admin_token", "true", "", "TEST_DEFAULT_GITHUB_TOKEN_111"),
        )
        for label, enable_auto_sync, admin_token, expected_token in cases:
            with self.subTest(case=label):
                proc, calls, tokens, summary, outputs = self._run_workflow_step_with_outputs(
                    event_name="push",
                    enable_auto_sync=enable_auto_sync,
                    admin_token=admin_token,
                    scenario="in_sync",
                )
                self.assertEqual(proc.returncode, 0, proc.stderr)
                self.assertEqual(calls, ["--diff"])
                self.assertEqual(tokens, [expected_token])
                self.assertIn("| Trigger event | `push` |", summary)
                self.assertIn("| Operation mode | `diff` |", summary)
                self.assertIn("| Retire classic protection | `false` |", summary)
                self.assertEqual(outputs["mode"], "diff")
                self.assertEqual(outputs["alert_status"], "ok")
                if label == "missing_admin_token":
                    self.assertIn("falling back to read-only diff mode", proc.stdout)

    def test_push_auto_apply_stops_on_validate_failure_and_fails_on_post_apply_drift(self) -> None:
        proc, calls, tokens, summary, outputs = self._run_workflow_step_with_outputs(
            event_name="push",
            enable_auto_sync="true",
            admin_token="TEST_ADMIN_RULESET_TOKEN_999",
            scenario="validate_fail",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, ["--validate"])
        self.assertEqual(tokens, ["TEST_ADMIN_RULESET_TOKEN_999"])
        self.assertIn("Failed: ruleset spec validation failed", summary)
        self.assertEqual(outputs["alert_status"], "alert")
        self.assertEqual(outputs["failure_kind"], "validation")

        proc, calls, tokens, summary, outputs = self._run_workflow_step_with_outputs(
            event_name="push",
            enable_auto_sync="true",
            admin_token="TEST_ADMIN_RULESET_TOKEN_999",
            scenario="apply_then_still_drifted",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, ["--validate", "--apply", "--diff"])
        self.assertEqual(tokens, ["TEST_ADMIN_RULESET_TOKEN_999"] * 3)
        self.assertIn("Failed: drift remains after apply", summary)
        self.assertEqual(outputs["alert_status"], "alert")
        self.assertEqual(outputs["failure_kind"], "drift")

    def test_schedule_remains_read_only_diff_even_when_auto_sync_enabled(self) -> None:
        proc, calls, tokens, summary, outputs = self._run_workflow_step_with_outputs(
            event_name="schedule",
            input_action="apply",
            input_retire_classic="true",
            enable_auto_sync="true",
            admin_token="TEST_ADMIN_RULESET_TOKEN_999",
            scenario="missing_or_drifted",
            classic_active=True,
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, ["--diff"])
        self.assertEqual(tokens, ["TEST_ADMIN_RULESET_TOKEN_999"])
        self.assertIn("| Trigger event | `schedule` |", summary)
        self.assertIn("| Operation mode | `diff` |", summary)
        self.assertIn("| Retire classic protection | `false` |", summary)
        self.assertEqual(outputs["alert_status"], "alert")
        self.assertEqual(outputs["failure_kind"], "drift")
        self.assertEqual(outputs["mode"], "diff")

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

    def test_apply_mode_with_retire_classic_runs_after_post_apply_diff(self) -> None:
        proc, calls, tokens, summary, outputs = self._run_workflow_step_with_outputs(
            event_name="workflow_dispatch",
            input_action="apply",
            input_retire_classic="true",
            scenario="drift_then_fixed",
            classic_active=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(calls, ["--validate", "--apply", "--diff", "--retire-classic"])
        self.assertEqual(tokens, ["TEST_ADMIN_RULESET_TOKEN_999"] * 4)
        self.assertIn("| Retire classic protection | `true` |", summary)
        self.assertIn("Applied, verified in sync, and retired legacy classic protection", summary)
        self.assertIn("| Classic branch protection | Disabled (retired) |", summary)
        self.assertEqual(outputs["alert_status"], "ok")
        self.assertEqual(outputs["failure_kind"], "none")

    def test_apply_mode_never_retires_classic_when_post_apply_diff_fails(self) -> None:
        proc, calls, _tokens, summary, outputs = self._run_workflow_step_with_outputs(
            event_name="workflow_dispatch",
            input_action="apply",
            input_retire_classic="true",
            scenario="apply_then_still_drifted",
            classic_active=True,
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(calls, ["--validate", "--apply", "--diff"])
        self.assertNotIn("--retire-classic", calls)
        self.assertIn("Failed: drift remains after apply", summary)
        self.assertEqual(outputs["alert_status"], "alert")
        self.assertEqual(outputs["failure_kind"], "drift")

    def test_retire_classic_ignored_on_push_schedule_and_diff(self) -> None:
        for event_name, input_action in (
            ("push", "apply"),
            ("schedule", "apply"),
            ("workflow_dispatch", "diff"),
        ):
            with self.subTest(event_name=event_name, input_action=input_action):
                proc, calls, _tokens, summary, outputs = self._run_workflow_step_with_outputs(
                    event_name=event_name,
                    input_action=input_action,
                    input_retire_classic="true",
                    scenario="in_sync",
                )
                self.assertEqual(proc.returncode, 0, proc.stderr)
                self.assertEqual(calls, ["--diff"])
                self.assertIn("| Retire classic protection | `false` |", summary)
                self.assertEqual(outputs["alert_status"], "ok")

    def test_workflow_alerting_paths_for_drift_auth_error_and_recovery(self) -> None:
        # 1. Drift on schedule emits alert_status=alert, failure_kind=drift, and diff_b64
        proc, _calls, _tokens, _summary, drift_outputs = self._run_workflow_step_with_outputs(
            event_name="schedule",
            admin_token="",
            scenario="missing_or_drifted",
            classic_active=True,
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(drift_outputs["alert_status"], "alert")
        self.assertEqual(drift_outputs["failure_kind"], "drift")
        self.assertTrue(drift_outputs["diff_b64"])
        self.assertTrue(drift_outputs["classic_b64"])

        alert_proc, alert_calls, alert_tokens = self._run_alert_step(drift_outputs)
        self.assertEqual(alert_proc.returncode, 0, alert_proc.stderr)
        self.assertEqual(alert_tokens, ["TEST_DEFAULT_GITHUB_TOKEN_111"])
        self.assertEqual(len(alert_calls), 1)
        self.assertIn("--sync-alert-issue", alert_calls[0])
        self.assertIn("--alert-status alert", alert_calls[0])
        self.assertIn("--alert-failure-kind drift", alert_calls[0])
        self.assertIn("--alert-diff-file", alert_calls[0])
        self.assertIn("--alert-classic-file", alert_calls[0])

        # 2. HTTP 403 on diff emits alert_status=alert, failure_kind=auth
        proc, _calls, _tokens, _summary, auth_outputs = self._run_workflow_step_with_outputs(
            event_name="schedule",
            scenario="diff_auth_403",
        )
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(auth_outputs["alert_status"], "alert")
        self.assertEqual(auth_outputs["failure_kind"], "auth")

        alert_proc, alert_calls, alert_tokens = self._run_alert_step(auth_outputs)
        self.assertEqual(alert_proc.returncode, 0, alert_proc.stderr)
        self.assertEqual(alert_tokens, ["TEST_DEFAULT_GITHUB_TOKEN_111"])
        self.assertIn("--alert-status alert", alert_calls[0])
        self.assertIn("--alert-failure-kind auth", alert_calls[0])

        # 3. Clean diff emits alert_status=ok so open tracking issue closes automatically
        proc, _calls, _tokens, _summary, ok_outputs = self._run_workflow_step_with_outputs(
            event_name="schedule",
            scenario="in_sync",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(ok_outputs["alert_status"], "ok")
        self.assertEqual(ok_outputs["failure_kind"], "none")

        alert_proc, alert_calls, alert_tokens = self._run_alert_step(ok_outputs)
        self.assertEqual(alert_proc.returncode, 0, alert_proc.stderr)
        self.assertEqual(alert_tokens, ["TEST_DEFAULT_GITHUB_TOKEN_111"])
        self.assertIn("--alert-status ok", alert_calls[0])


if __name__ == "__main__":
    unittest.main()

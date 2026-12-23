"""Unit tests for scripts/sync_branch_protection.py."""

from __future__ import annotations

import copy
import io
import json
import subprocess
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

from scripts import sync_branch_protection as sbp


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


if __name__ == "__main__":
    unittest.main()

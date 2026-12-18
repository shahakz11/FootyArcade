"""Parity tests for scripts/verify_ci.py, deploy.yml, package.json, and AGENTS.md."""

from __future__ import annotations

import io
import json
import subprocess
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

from scripts.verify_ci import REPO_ROOT, STAGES, build_command, run_stages

DEPLOY_WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "deploy.yml"
CI_WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "ci.yml"
AGENTS_MD_PATH = REPO_ROOT / "AGENTS.md"
PACKAGE_JSON_PATH = REPO_ROOT / "package.json"
RUN_JS_TESTS_PATH = REPO_ROOT / "scripts" / "run_js_tests.js"

EXPECTED_CI_JOBS = (
    "python-stdlib-tests",
    "js-tests",
    "css-build-check",
    "video-engine-build",
    "python-pipeline-tests",
    "playwright-e2e-tests",
)


class TestCiParity(unittest.TestCase):
    def test_expected_stages_are_defined(self):
        self.assertEqual(
            tuple(STAGES.keys()),
            ("compile_and_stage", "verify_daily_puzzles", "verify_puzzle_integrity"),
        )
        for stage_name, checks in STAGES.items():
            self.assertGreater(len(checks), 0, f"Stage {stage_name!r} has no checks")

    def test_all_referenced_scripts_and_tests_exist(self):
        referenced_files: set[str] = set()
        for stage_name, checks in STAGES.items():
            for check in checks:
                for arg in check.args:
                    if arg.endswith((".py", ".js")):
                        referenced_files.add(arg)
                        target = REPO_ROOT / arg
                        self.assertTrue(
                            target.is_file(),
                            f"Stage {stage_name!r} references missing file: {arg}",
                        )

        self.assertIn(
            "tests/test_ci_parity.py",
            referenced_files,
            "tests/test_ci_parity.py must be registered in scripts/verify_ci.py",
        )

    def test_deploy_workflow_invokes_every_stage(self):
        workflow_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")
        for stage_name in STAGES:
            expected_invocation = f"scripts/verify_ci.py --stage {stage_name}"
            self.assertIn(
                expected_invocation,
                workflow_text,
                f".github/workflows/deploy.yml must invoke {expected_invocation!r}",
            )

        # Confirm full-cycle verification and strict league-data checks are blocking in verify_ci.py
        verify_daily_args = STAGES["verify_daily_puzzles"][0].args
        self.assertIn("--all-days", verify_daily_args)
        self.assertIn("--strict-league-data", verify_daily_args)
        self.assertNotIn("--offsets", verify_daily_args)

        # Confirm the verify_daily_puzzles job in deploy.yml has no continue-on-error: true
        # and no redundant advisory --all-days step.
        job_start = workflow_text.index("  verify_daily_puzzles:")
        job_end = workflow_text.index("  verify_puzzle_integrity:", job_start)
        verify_daily_job_block = workflow_text[job_start:job_end]
        self.assertNotIn("continue-on-error: true", verify_daily_job_block)
        self.assertNotIn("scripts/verify_daily_puzzles.py --all-days", verify_daily_job_block)

    def test_agents_md_documents_verify_ci_and_every_stage(self):
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        self.assertIn("npm run verify:ci", agents_text)
        for stage_name in STAGES:
            expected_cmd = f"scripts/verify_ci.py --stage {stage_name}"
            self.assertIn(
                expected_cmd,
                agents_text,
                f"AGENTS.md must document {expected_cmd!r}",
            )
        self.assertIn("Python 3.13", agents_text)
        self.assertIn("Node.js 22", agents_text)

    def test_package_json_wires_verify_ci_and_keeps_existing_scripts(self):
        pkg = json.loads(PACKAGE_JSON_PATH.read_text(encoding="utf-8"))
        scripts = pkg.get("scripts", {})
        self.assertEqual(scripts.get("verify:ci"), "python3 scripts/verify_ci.py")
        for preserved in ("stage:hosting", "deploy:hosting", "test", "build:css"):
            self.assertIn(
                preserved,
                scripts,
                f"package.json must preserve existing script {preserved!r}",
            )

    def test_runner_fails_fast_when_node_missing(self):
        stderr = io.StringIO()
        with (
            mock.patch("scripts.verify_ci.shutil.which", return_value=None),
            mock.patch("scripts.verify_ci.subprocess.run") as mock_run,
            redirect_stderr(stderr),
        ):
            rc = run_stages(stage="compile_and_stage")

        self.assertEqual(rc, 1)
        self.assertIn("node", stderr.getvalue().lower())
        mock_run.assert_not_called()

    def test_runner_uses_sys_executable_and_fails_fast_on_error(self):
        calls: list[list[str]] = []

        def fake_run(cmd, cwd=None, check=False):
            calls.append(cmd)
            returncode = 2 if len(calls) == 2 else 0
            return subprocess.CompletedProcess(cmd, returncode=returncode)

        stdout = io.StringIO()
        stderr = io.StringIO()
        with (
            mock.patch("scripts.verify_ci.shutil.which", return_value="/usr/bin/node"),
            mock.patch("scripts.verify_ci.subprocess.run", side_effect=fake_run),
            redirect_stdout(stdout),
            redirect_stderr(stderr),
        ):
            rc = run_stages(stage="compile_and_stage")

        self.assertEqual(rc, 2)
        self.assertEqual(len(calls), 2, "Runner must stop immediately on non-zero exit")
        self.assertEqual(calls[0][0], sys.executable)
        self.assertEqual(calls[1][0], sys.executable)

    def test_build_command_uses_requested_executables(self):
        first_python_check = STAGES["verify_daily_puzzles"][0]
        self.assertEqual(
            build_command(first_python_check, python_executable="/custom/python")[0],
            "/custom/python",
        )
        first_node_check = next(
            check for check in STAGES["compile_and_stage"] if check.runtime == "node"
        )
        self.assertEqual(
            build_command(first_node_check, node_executable="/custom/node")[0],
            "/custom/node",
        )

    def test_package_json_wires_test_js(self):
        pkg = json.loads(PACKAGE_JSON_PATH.read_text(encoding="utf-8"))
        scripts = pkg.get("scripts", {})
        self.assertEqual(scripts.get("test:js"), "node scripts/run_js_tests.js")
        self.assertTrue(
            RUN_JS_TESTS_PATH.is_file(),
            "scripts/run_js_tests.js must exist",
        )

    def test_ci_workflow_defines_parallel_jobs_and_no_path_filters(self):
        self.assertTrue(
            CI_WORKFLOW_PATH.is_file(),
            ".github/workflows/ci.yml must exist",
        )
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        for job_id in EXPECTED_CI_JOBS:
            self.assertIn(
                f"  {job_id}:",
                ci_text,
                f".github/workflows/ci.yml must define job {job_id!r}",
            )
        self.assertIn("contents: read", ci_text)
        self.assertIn(
            "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
            ci_text,
        )
        self.assertNotIn("paths:", ci_text)
        self.assertNotIn("paths-ignore:", ci_text)
        self.assertIn("npm run test:js", ci_text)
        self.assertIn("npm run build:css", ci_text)
        self.assertIn("npx tsc --noEmit", ci_text)

    def test_all_python_tests_covered_by_deploy_or_ci_workflow(self):
        import re

        pattern = re.compile(r"tests/test_[a-zA-Z0-9_]+\.py")
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        deploy_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")

        ci_referenced = set(pattern.findall(ci_text))
        for rel_path in sorted(ci_referenced):
            self.assertTrue(
                (REPO_ROOT / rel_path).is_file(),
                f".github/workflows/ci.yml references missing test file: {rel_path}",
            )

        deploy_referenced = set(pattern.findall(deploy_text))
        for checks in STAGES.values():
            for check in checks:
                for arg in check.args:
                    if pattern.fullmatch(arg):
                        deploy_referenced.add(arg)

        covered = ci_referenced | deploy_referenced
        all_py_tests = {f"tests/{p.name}" for p in (REPO_ROOT / "tests").glob("test_*.py")}
        uncovered = sorted(all_py_tests - covered)
        self.assertEqual(
            uncovered,
            [],
            f"Python test files not covered by deploy.yml or ci.yml: {uncovered}",
        )


if __name__ == "__main__":
    unittest.main()

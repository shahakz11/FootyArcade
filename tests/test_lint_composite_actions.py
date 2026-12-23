"""Unit tests for scripts/lint_composite_actions.py."""

from __future__ import annotations

import io
import shutil
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

from scripts.lint_composite_actions import (
    REPO_ROOT,
    discover_action_files,
    lint_action_file,
    main,
    parse_composite_action,
)


class TestLintCompositeActions(unittest.TestCase):
    def _write_action(self, tmpdir: str, rel_path: str, content: str) -> Path:
        path = Path(tmpdir) / rel_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    def test_valid_composite_action_passes(self):
        content = """\
name: Valid Action
description: Exercises block scalars, single-line run, uses, and env expressions.

inputs:
  greeting:
    description: Greeting text
    required: true

runs:
  using: 'composite' # inline comment
  steps:
    - name: Cache step without shell
      uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
      with:
        path: ~/.cache/example
        key: example-${{ runner.os }}

    - name: Single line bash step
      shell: bash
      run: echo "hello world"

    - name: Block scalar bash step
      shell: bash
      env:
        GREETING: ${{ inputs.greeting }}
      run: |
        set -euo pipefail
        if [ -n "$GREETING" ]; then
          printf '%s\\n' "$GREETING"
        fi

    - name: Folded scalar bash step
      shell: /bin/bash
      run: >-
        printf '%s\\n'
        "folded ok"
"""
        with tempfile.TemporaryDirectory() as tmpdir:
            action_path = self._write_action(tmpdir, ".github/actions/valid/action.yml", content)
            parsed = parse_composite_action(content, action_path)
            self.assertEqual(parsed.using, "composite")
            self.assertEqual(len(parsed.steps), 4)

            buf_out = io.StringIO()
            buf_err = io.StringIO()
            with redirect_stdout(buf_out), redirect_stderr(buf_err):
                rc = main(["--repo-root", tmpdir, str(action_path)])
            self.assertEqual(rc, 0, msg=buf_err.getvalue())
            self.assertIn("3 bash run block(s)", buf_out.getvalue())
            self.assertEqual(buf_err.getvalue(), "")

    def test_missing_or_non_composite_using_fails(self):
        cases = [
            (
                "missing_runs",
                "name: No Runs\ndescription: Missing runs section.\n",
                "Missing top-level 'runs:' section",
            ),
            (
                "non_composite",
                "name: Node Action\nruns:\n  using: node20\n  main: index.js\n",
                "Expected runs.using to be 'composite'",
            ),
            (
                "missing_using",
                "name: Missing Using\nruns:\n  steps:\n    - shell: bash\n      run: echo hi\n",
                "Missing 'runs.using: composite'",
            ),
        ]
        bash_bin = shutil.which("bash") or "/bin/bash"
        shellcheck_bin = shutil.which("shellcheck") or "shellcheck"

        with tempfile.TemporaryDirectory() as tmpdir:
            for name, content, expected_msg in cases:
                with self.subTest(case=name):
                    path = self._write_action(tmpdir, f".github/actions/{name}/action.yml", content)
                    issues, _ = lint_action_file(
                        path, bash_bin=bash_bin, shellcheck_bin=shellcheck_bin
                    )
                    self.assertTrue(
                        any(expected_msg in issue.message for issue in issues),
                        f"Expected {expected_msg!r} in {[i.message for i in issues]}",
                    )

    def test_missing_shell_on_run_step_fails(self):
        content = """\
name: Missing Shell
runs:
  using: composite
  steps:
    - name: Forgot shell key
      run: echo "oops"
"""
        with tempfile.TemporaryDirectory() as tmpdir:
            action_path = self._write_action(
                tmpdir, ".github/actions/missing-shell/action.yml", content
            )
            buf_err = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(buf_err):
                rc = main(["--repo-root", tmpdir, str(action_path)])
            self.assertEqual(rc, 1)
            err = buf_err.getvalue()
            self.assertIn(".github/actions/missing-shell/action.yml:6:", err)
            self.assertIn("step 'Forgot shell key'", err)
            self.assertIn("must declare an explicit 'shell:'", err)

    def test_raw_expression_interpolation_in_run_fails_with_exact_line(self):
        content = """\
name: Raw Expression
runs:
  using: composite
  steps:
    - name: Unsafe interpolation
      shell: bash
      run: |
        echo "safe line"
        echo "${{ inputs.secret-value }}"
"""
        with tempfile.TemporaryDirectory() as tmpdir:
            action_path = self._write_action(tmpdir, ".github/actions/raw-expr/action.yml", content)
            buf_err = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(buf_err):
                rc = main(["--repo-root", tmpdir, str(action_path)])
            self.assertEqual(rc, 1)
            err = buf_err.getvalue()
            # Line 9 is `        echo "${{ inputs.secret-value }}"`.
            self.assertIn(".github/actions/raw-expr/action.yml:9:", err)
            self.assertIn("step 'Unsafe interpolation'", err)
            self.assertIn("pass values via 'env:' instead", err)

    def test_bash_syntax_error_reports_adjusted_line_number(self):
        content = """\
name: Syntax Error
runs:
  using: composite
  steps:
    - name: Broken if block
      shell: bash
      run: |
        echo "line 8"
        if [ -n "ok" ]; then
          echo "missing fi"
"""
        with tempfile.TemporaryDirectory() as tmpdir:
            action_path = self._write_action(
                tmpdir, ".github/actions/syntax-err/action.yml", content
            )
            buf_err = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(buf_err):
                rc = main(["--repo-root", tmpdir, str(action_path)])
            self.assertEqual(rc, 1)
            err = buf_err.getvalue()
            self.assertIn(".github/actions/syntax-err/action.yml:", err)
            self.assertIn("[bash -n]", err)
            self.assertIn("step 'Broken if block'", err)
            # Line 10 is the last line of the block; bash reports EOF on line 4 of script -> line 11.
            self.assertRegex(err, r"action\.yml:(10|11):")

    def test_shellcheck_finding_reports_adjusted_line_number(self):
        content = """\
name: ShellCheck Finding
runs:
  using: composite
  steps:
    - name: Unquoted variable
      shell: bash
      run: |
        echo "safe line"
        echo $UNQUOTED_VAR
"""
        with tempfile.TemporaryDirectory() as tmpdir:
            action_path = self._write_action(
                tmpdir, ".github/actions/sc-finding/action.yml", content
            )
            buf_err = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(buf_err):
                rc = main(["--repo-root", tmpdir, str(action_path)])
            self.assertEqual(rc, 1)
            err = buf_err.getvalue()
            # Line 9 is `        echo $name` -> SC2086.
            self.assertIn(".github/actions/sc-finding/action.yml:9:", err)
            self.assertIn("[shellcheck]", err)
            self.assertIn("step 'Unquoted variable'", err)
            self.assertIn("SC2086", err)

    def test_missing_bash_or_shellcheck_binary_fails_nonzero(self):
        for missing_tool in ("bash", "shellcheck"):
            with self.subTest(missing=missing_tool):
                real_which = shutil.which

                def fake_which(name: str, _missing: str = missing_tool) -> str | None:
                    if name == _missing:
                        return None
                    return real_which(name)

                buf_err = io.StringIO()
                with (
                    mock.patch(
                        "scripts.lint_composite_actions.shutil.which", side_effect=fake_which
                    ),
                    redirect_stdout(io.StringIO()),
                    redirect_stderr(buf_err),
                ):
                    rc = main([])
                self.assertEqual(rc, 1)
                self.assertIn(missing_tool, buf_err.getvalue())

    def test_default_discovery_supports_yml_and_yaml_and_rejects_missing_explicit_file(self):
        valid_yaml = """\
name: Valid YAML
runs:
  using: composite
  steps:
    - name: Echo ok
      shell: bash
      run: echo "ok"
"""
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            self._write_action(tmpdir, ".github/actions/one/action.yml", valid_yaml)
            self._write_action(tmpdir, ".github/actions/two/action.yaml", valid_yaml)
            discovered = discover_action_files(root)
            self.assertEqual(len(discovered), 2)

            buf_out = io.StringIO()
            with redirect_stdout(buf_out), redirect_stderr(io.StringIO()):
                rc_ok = main(["--repo-root", tmpdir])
            self.assertEqual(rc_ok, 0)
            self.assertIn("2 composite action file(s)", buf_out.getvalue())

            buf_err = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(buf_err):
                rc_missing = main(["--repo-root", tmpdir, str(root / "does-not-exist.yml")])
            self.assertEqual(rc_missing, 1)
            self.assertIn("does not exist", buf_err.getvalue())

    def test_repository_composite_actions_pass_and_setup_ffmpeg_avoids_sigpipe(self):
        discovered = discover_action_files(REPO_ROOT)
        self.assertGreaterEqual(len(discovered), 5)

        setup_ffmpeg = (REPO_ROOT / ".github/actions/setup-ffmpeg/action.yml").read_text(
            encoding="utf-8"
        )
        self.assertNotIn(
            "ffmpeg -version | head -n 1",
            setup_ffmpeg,
            "setup-ffmpeg/action.yml must capture ffmpeg -version before printing the first line",
        )

        buf_out = io.StringIO()
        buf_err = io.StringIO()
        with redirect_stdout(buf_out), redirect_stderr(buf_err):
            rc = main([])
        self.assertEqual(rc, 0, msg=buf_err.getvalue())
        self.assertIn(f"{len(discovered)} composite action file(s)", buf_out.getvalue())


if __name__ == "__main__":
    unittest.main()

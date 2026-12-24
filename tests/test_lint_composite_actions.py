"""Unit tests for scripts/lint_composite_actions.py."""

from __future__ import annotations

import io
import shutil
import subprocess
import tempfile
import unittest
from contextlib import contextmanager, redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

from scripts.lint_composite_actions import (
    REPO_ROOT,
    discover_action_files,
    lint_action_file,
    main,
    parse_composite_action,
    resolve_posix_shell,
)

MOCK_SHELLCHECK_BIN = "/mock/bin/shellcheck"


class TestLintCompositeActions(unittest.TestCase):
    def _write_action(self, tmpdir: str, rel_path: str, content: str) -> Path:
        path = Path(tmpdir) / rel_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    @contextmanager
    def _mock_shellcheck(
        self,
        *,
        shellcheck_bin: str = MOCK_SHELLCHECK_BIN,
        handler=None,
    ):
        """Mock `shutil.which('shellcheck')` and shellcheck `subprocess.run` calls.

        Real `bash -n`, `sh -n`, and `dash -n` calls still execute via subprocess.
        """
        real_which = shutil.which
        real_run = subprocess.run
        recorded_calls: list[list[str]] = []

        def fake_which(name: str) -> str | None:
            if name == "shellcheck":
                return shellcheck_bin
            return real_which(name)

        def fake_run(cmd, *args, **kwargs):
            if isinstance(cmd, (list, tuple)) and cmd and str(cmd[0]) == shellcheck_bin:
                cmd_list = [str(part) for part in cmd]
                recorded_calls.append(cmd_list)
                if handler is not None:
                    return handler(cmd_list)
                return subprocess.CompletedProcess(cmd_list, 0, stdout="", stderr="")
            return real_run(cmd, *args, **kwargs)

        with (
            mock.patch("scripts.lint_composite_actions.shutil.which", side_effect=fake_which),
            mock.patch("scripts.lint_composite_actions.subprocess.run", side_effect=fake_run),
        ):
            yield recorded_calls

    def test_resolve_posix_shell(self):
        self.assertEqual(resolve_posix_shell("bash"), "bash")
        self.assertEqual(resolve_posix_shell("/bin/bash -e {0}"), "bash")
        self.assertEqual(resolve_posix_shell("sh"), "sh")
        self.assertEqual(resolve_posix_shell("/bin/sh"), "sh")
        self.assertEqual(resolve_posix_shell("dash"), "dash")
        self.assertEqual(resolve_posix_shell("/usr/bin/env dash"), "dash")
        self.assertIsNone(resolve_posix_shell("pwsh"))
        self.assertIsNone(resolve_posix_shell("python"))
        self.assertIsNone(resolve_posix_shell(None))
        self.assertIsNone(resolve_posix_shell(""))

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

    - name: Local helper action
      uses: ./.github/actions/helper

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
            self.assertEqual(len(parsed.steps), 5)

            buf_out = io.StringIO()
            buf_err = io.StringIO()
            with (
                self._mock_shellcheck() as calls,
                redirect_stdout(buf_out),
                redirect_stderr(buf_err),
            ):
                rc = main(["--repo-root", tmpdir, str(action_path)])
            self.assertEqual(rc, 0, msg=buf_err.getvalue())
            self.assertIn("3 shell run block(s)", buf_out.getvalue())
            self.assertEqual(buf_err.getvalue(), "")
            self.assertEqual(len(calls), 3)
            for cmd in calls:
                self.assertEqual(cmd[:5], [MOCK_SHELLCHECK_BIN, "-s", "bash", "-f", "gcc"])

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

        with tempfile.TemporaryDirectory() as tmpdir, self._mock_shellcheck():
            for name, content, expected_msg in cases:
                with self.subTest(case=name):
                    path = self._write_action(tmpdir, f".github/actions/{name}/action.yml", content)
                    issues, _ = lint_action_file(
                        path, bash_bin=bash_bin, shellcheck_bin=MOCK_SHELLCHECK_BIN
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
            with self._mock_shellcheck(), redirect_stdout(io.StringIO()), redirect_stderr(buf_err):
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
            with self._mock_shellcheck(), redirect_stdout(io.StringIO()), redirect_stderr(buf_err):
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
            with (
                self._mock_shellcheck() as calls,
                redirect_stdout(io.StringIO()),
                redirect_stderr(buf_err),
            ):
                rc = main(["--repo-root", tmpdir, str(action_path)])
            self.assertEqual(rc, 1)
            self.assertEqual(calls, [], "shellcheck should not run when bash -n fails")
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

        def fake_sc(cmd: list[str]) -> subprocess.CompletedProcess[str]:
            tmp_script = cmd[-1]
            return subprocess.CompletedProcess(
                cmd,
                1,
                stdout=(
                    f"{tmp_script}:2:6: note: Double quote to prevent globbing and "
                    "word splitting. [SC2086]\n"
                ),
                stderr="",
            )

        with tempfile.TemporaryDirectory() as tmpdir:
            action_path = self._write_action(
                tmpdir, ".github/actions/sc-finding/action.yml", content
            )
            buf_err = io.StringIO()
            with (
                self._mock_shellcheck(handler=fake_sc) as calls,
                redirect_stdout(io.StringIO()),
                redirect_stderr(buf_err),
            ):
                rc = main(["--repo-root", tmpdir, str(action_path)])
            self.assertEqual(rc, 1)
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0][:5], [MOCK_SHELLCHECK_BIN, "-s", "bash", "-f", "gcc"])
            err = buf_err.getvalue()
            # Line 9 is `        echo $UNQUOTED_VAR` -> SC2086.
            self.assertIn(".github/actions/sc-finding/action.yml:9:6:", err)
            self.assertIn("[shellcheck]", err)
            self.assertIn("step 'Unquoted variable'", err)
            self.assertIn("SC2086", err)

    def test_sh_and_dash_syntax_and_shellcheck_findings(self):
        for dialect in ("sh", "dash"):
            with self.subTest(dialect=dialect, check="syntax_error"):
                content = f"""\
name: {dialect.upper()} Syntax Error
runs:
  using: composite
  steps:
    - name: Broken {dialect} block
      shell: {dialect}
      run: |
        echo "line 8"
        if [ -n "ok" ]; then
          echo "missing fi"
"""
                with tempfile.TemporaryDirectory() as tmpdir:
                    action_path = self._write_action(
                        tmpdir, f".github/actions/{dialect}-syntax/action.yml", content
                    )
                    buf_err = io.StringIO()
                    with (
                        self._mock_shellcheck() as calls,
                        redirect_stdout(io.StringIO()),
                        redirect_stderr(buf_err),
                    ):
                        rc = main(["--repo-root", tmpdir, str(action_path)])
                    self.assertEqual(rc, 1)
                    self.assertEqual(calls, [])
                    err = buf_err.getvalue()
                    self.assertIn(f"[{dialect} -n]", err)
                    self.assertIn(f"step 'Broken {dialect} block'", err)
                    self.assertRegex(err, r"action\.yml:(10|11):")

            with self.subTest(dialect=dialect, check="shellcheck_finding"):
                content = f"""\
name: {dialect.upper()} ShellCheck Finding
runs:
  using: composite
  steps:
    - name: Unquoted {dialect} var
      shell: {dialect}
      run: |
        echo "safe line"
        echo $UNQUOTED_VAR
"""

                def fake_sc(cmd: list[str]) -> subprocess.CompletedProcess[str]:
                    tmp_script = cmd[-1]
                    return subprocess.CompletedProcess(
                        cmd,
                        1,
                        stdout=(
                            f"{tmp_script}:2:6: note: Double quote to prevent globbing and "
                            "word splitting. [SC2086]\n"
                        ),
                        stderr="",
                    )

                with tempfile.TemporaryDirectory() as tmpdir:
                    action_path = self._write_action(
                        tmpdir, f".github/actions/{dialect}-sc/action.yml", content
                    )
                    buf_err = io.StringIO()
                    with (
                        self._mock_shellcheck(handler=fake_sc) as calls,
                        redirect_stdout(io.StringIO()),
                        redirect_stderr(buf_err),
                    ):
                        rc = main(["--repo-root", tmpdir, str(action_path)])
                    self.assertEqual(rc, 1)
                    self.assertEqual(len(calls), 1)
                    self.assertEqual(
                        calls[0][:5], [MOCK_SHELLCHECK_BIN, "-s", dialect, "-f", "gcc"]
                    )
                    err = buf_err.getvalue()
                    self.assertIn(f".github/actions/{dialect}-sc/action.yml:9:6:", err)
                    self.assertIn("[shellcheck]", err)
                    self.assertIn("SC2086", err)

    def test_step_uses_validation(self):
        cases = [
            (
                "unpinned_remote_tag",
                """\
name: Unpinned Remote
runs:
  using: composite
  steps:
    - name: Unpinned checkout
      uses: owner/repo@v1
""",
                ":6:",
                "[uses]",
                "40-character lowercase hex commit SHA",
            ),
            (
                "uppercase_sha",
                """\
name: Uppercase SHA
runs:
  using: composite
  steps:
    - name: Uppercase SHA ref
      uses: owner/repo@55CC8345863C7CC4C66A329AEC7E433D2D1C52A9
""",
                ":6:",
                "[uses]",
                "40-character lowercase hex commit SHA",
            ),
            (
                "uses_and_run_conflict",
                """\
name: Uses And Run
runs:
  using: composite
  steps:
    - name: Conflicting step
      uses: ./.github/actions/helper
      shell: bash
      run: echo "both"
""",
                ":8:",
                "[structure]",
                "cannot define both 'uses:' and 'run:'",
            ),
            (
                "neither_uses_nor_run",
                """\
name: Empty Step
runs:
  using: composite
  steps:
    - name: Missing uses and run
      id: empty-step
""",
                ":5:",
                "[structure]",
                "must define either 'uses:' or 'run:'",
            ),
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            for case_name, content, expected_line, expected_tool, expected_msg in cases:
                with self.subTest(case=case_name):
                    action_path = self._write_action(
                        tmpdir, f".github/actions/{case_name}/action.yml", content
                    )
                    buf_err = io.StringIO()
                    with (
                        self._mock_shellcheck(),
                        redirect_stdout(io.StringIO()),
                        redirect_stderr(buf_err),
                    ):
                        rc = main(["--repo-root", tmpdir, str(action_path)])
                    self.assertEqual(rc, 1)
                    err = buf_err.getvalue()
                    self.assertIn(expected_line, err)
                    self.assertIn(expected_tool, err)
                    self.assertIn(expected_msg, err)

    def test_shellcheck_bin_cli_flag_overrides_path_lookup(self):
        custom_bin = "/custom/tools/shellcheck"
        content = """\
name: Custom ShellCheck
runs:
  using: composite
  steps:
    - name: Echo ok
      shell: bash
      run: echo "ok"
"""
        real_which = shutil.which
        real_run = subprocess.run
        seen_cmds: list[list[str]] = []

        def fake_which_no_shellcheck(name: str) -> str | None:
            if name == "shellcheck":
                return None
            return real_which(name)

        def fake_run(cmd, *args, **kwargs):
            if isinstance(cmd, (list, tuple)) and cmd and str(cmd[0]) == custom_bin:
                cmd_list = [str(part) for part in cmd]
                seen_cmds.append(cmd_list)
                return subprocess.CompletedProcess(cmd_list, 0, stdout="", stderr="")
            return real_run(cmd, *args, **kwargs)

        with tempfile.TemporaryDirectory() as tmpdir:
            action_path = self._write_action(tmpdir, ".github/actions/custom/action.yml", content)
            buf_out = io.StringIO()
            buf_err = io.StringIO()
            with (
                mock.patch(
                    "scripts.lint_composite_actions.shutil.which",
                    side_effect=fake_which_no_shellcheck,
                ),
                mock.patch(
                    "scripts.lint_composite_actions.subprocess.run",
                    side_effect=fake_run,
                ),
                redirect_stdout(buf_out),
                redirect_stderr(buf_err),
            ):
                rc = main(["--repo-root", tmpdir, "--shellcheck-bin", custom_bin, str(action_path)])
            self.assertEqual(rc, 0, msg=buf_err.getvalue())
            self.assertEqual(len(seen_cmds), 1)
            self.assertEqual(seen_cmds[0][0], custom_bin)

    def test_missing_bash_or_shellcheck_binary_fails_nonzero(self):
        for missing_tool in ("bash", "shellcheck"):
            with self.subTest(missing=missing_tool):
                real_which = shutil.which

                def fake_which(name: str, _missing: str = missing_tool) -> str | None:
                    if name == _missing:
                        return None
                    if name == "shellcheck":
                        return MOCK_SHELLCHECK_BIN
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

    def test_default_discovery_supports_nested_yml_and_yaml_and_excludes_root_action_file(self):
        valid_yaml = """\
name: Valid YAML
runs:
  using: composite
  steps:
    - name: Echo ok
      shell: bash
      run: echo "ok"
"""
        invalid_nested_yaml = """\
name: Nested Invalid Action
runs:
  using: composite
  steps:
    - name: Unpinned remote action
      uses: owner/repo@v1
"""
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            self._write_action(tmpdir, ".github/actions/action.yml", invalid_nested_yaml)
            self._write_action(tmpdir, ".github/actions/action.yaml", invalid_nested_yaml)
            self._write_action(tmpdir, ".github/actions/one/action.yml", valid_yaml)
            self._write_action(tmpdir, ".github/actions/two/action.yaml", valid_yaml)
            nested_path = self._write_action(tmpdir, ".github/actions/a/b/action.yml", valid_yaml)

            discovered = discover_action_files(root)
            self.assertEqual(len(discovered), 3)
            self.assertIn(nested_path.resolve(), discovered)
            self.assertNotIn((root / ".github/actions/action.yml").resolve(), discovered)
            self.assertNotIn((root / ".github/actions/action.yaml").resolve(), discovered)

            buf_out = io.StringIO()
            with (
                self._mock_shellcheck(),
                redirect_stdout(buf_out),
                redirect_stderr(io.StringIO()),
            ):
                rc_ok = main(["--repo-root", tmpdir])
            self.assertEqual(rc_ok, 0)
            self.assertIn("3 composite action file(s)", buf_out.getvalue())

            # Failure inside nested .github/actions/a/b/action.yml is caught by default discovery.
            nested_path.write_text(invalid_nested_yaml, encoding="utf-8")
            buf_err = io.StringIO()
            with (
                self._mock_shellcheck(),
                redirect_stdout(io.StringIO()),
                redirect_stderr(buf_err),
            ):
                rc_nested_fail = main(["--repo-root", tmpdir])
            self.assertEqual(rc_nested_fail, 1)
            self.assertIn(".github/actions/a/b/action.yml:6:", buf_err.getvalue())

            buf_err = io.StringIO()
            with (
                self._mock_shellcheck(),
                redirect_stdout(io.StringIO()),
                redirect_stderr(buf_err),
            ):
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
        with (
            self._mock_shellcheck() as calls,
            redirect_stdout(buf_out),
            redirect_stderr(buf_err),
        ):
            rc = main([])
        self.assertEqual(rc, 0, msg=buf_err.getvalue())
        self.assertIn(f"{len(discovered)} composite action file(s)", buf_out.getvalue())
        self.assertGreater(len(calls), 0)


if __name__ == "__main__":
    unittest.main()

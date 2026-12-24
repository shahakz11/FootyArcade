#!/usr/bin/env python3
"""Lint local GitHub Actions composite actions (.github/actions/**/action.y{ml,aml}).

Validates composite action structure, step `uses:` commit-SHA pinning and
`uses:`/`run:` exclusivity, rejects raw `${{ ... }}` expression interpolation
inside `run:` blocks, and runs `<shell> -n` and `shellcheck -s <dialect>` on
every `bash`, `sh`, and `dash` `run:` block using only the Python standard
library.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_ACTIONS_DIR = REPO_ROOT / ".github" / "actions"

BLOCK_SCALAR_RE = re.compile(r"^([|>])([+-])?([1-9])?(?:\s+#.*)?$")
KEY_VALUE_RE = re.compile(r"^([A-Za-z0-9_-]+)\s*:(.*)$")
EXPRESSION_RE = re.compile(r"\$\{\{.*?\}\}|\$\{\{")
SHELL_LINE_ERR_RE = re.compile(r"^.*?: (?:line )?(\d+): (.*)$")
SHELLCHECK_GCC_RE = re.compile(r"^.*?:(\d+):(\d+):\s*(.*)$")
SUPPORTED_POSIX_SHELLS = frozenset({"bash", "sh", "dash"})
REMOTE_USES_PINNED_RE = re.compile(
    r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*@[0-9a-f]{40}$"
)


@dataclass
class CompositeStep:
    index: int
    line: int
    name: str | None = None
    step_id: str | None = None
    uses: str | None = None
    uses_line: int | None = None
    shell: str | None = None
    shell_line: int | None = None
    run: str | None = None
    run_line: int | None = None
    run_start_line: int | None = None

    @property
    def label(self) -> str:
        if self.name:
            return f"step '{self.name}'"
        if self.step_id:
            return f"step '{self.step_id}'"
        return f"step #{self.index}"


@dataclass
class ParsedCompositeAction:
    path: Path
    has_runs: bool = False
    using: str | None = None
    using_line: int | None = None
    has_steps: bool = False
    steps: list[CompositeStep] = field(default_factory=list)


@dataclass(frozen=True)
class LintIssue:
    path: Path
    line: int
    tool: str
    message: str
    column: int | None = None
    step_label: str | None = None

    def format(self, base_dir: Path | None = None) -> str:
        display_path = _display_path(self.path, base_dir)
        loc = f"{display_path}:{self.line}"
        if self.column is not None:
            loc = f"{loc}:{self.column}"
        step_prefix = f" ({self.step_label})" if self.step_label else ""
        return f"{loc}: [{self.tool}]{step_prefix} {self.message}"


def _display_path(path: Path, base_dir: Path | None = None) -> str:
    if base_dir is not None:
        try:
            return path.resolve().relative_to(base_dir.resolve()).as_posix()
        except ValueError:
            pass
    return path.as_posix()


def _leading_spaces(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def _strip_unquoted_comment(value: str) -> str:
    """Strip an inline `# ...` comment from an unquoted YAML scalar."""
    for idx, ch in enumerate(value):
        if ch == "#" and (idx == 0 or value[idx - 1].isspace()):
            return value[:idx].rstrip()
    return value.strip()


def _unquote_scalar(raw: str) -> str:
    """Parse a single-line YAML scalar (unquoted, single-quoted, or double-quoted)."""
    value = raw.strip()
    if not value:
        return ""

    if value.startswith("'"):
        chars: list[str] = []
        i = 1
        while i < len(value):
            if value[i] == "'":
                if i + 1 < len(value) and value[i + 1] == "'":
                    chars.append("'")
                    i += 2
                    continue
                return "".join(chars)
            chars.append(value[i])
            i += 1
        return "".join(chars)

    if value.startswith('"'):
        chars = []
        i = 1
        escapes = {"n": "\n", "t": "\t", "r": "\r", "\\": "\\", '"': '"'}
        while i < len(value):
            ch = value[i]
            if ch == "\\" and i + 1 < len(value):
                nxt = value[i + 1]
                chars.append(escapes.get(nxt, nxt))
                i += 2
                continue
            if ch == '"':
                return "".join(chars)
            chars.append(ch)
            i += 1
        return "".join(chars)

    return _strip_unquoted_comment(value)


def _fold_yaml_lines(lines: list[str]) -> str:
    """Fold YAML `>` block scalar lines into a single string preserving blank-line breaks."""
    paragraphs: list[str] = []
    current: list[str] = []
    for line in lines:
        if not line.strip():
            if current:
                paragraphs.append(" ".join(current))
                current = []
            paragraphs.append("")
        else:
            current.append(line)
    if current:
        paragraphs.append(" ".join(current))
    return "\n".join(paragraphs)


def _consume_block_scalar(
    lines: list[str],
    start_idx: int,
    parent_indent: int,
    style: str,
    explicit_indent: int | None,
) -> tuple[str, int]:
    """Consume a YAML block scalar starting at `start_idx` (0-based) and return (text, next_idx)."""
    raw_block: list[str] = []
    idx = start_idx
    block_indent: int | None = parent_indent + explicit_indent if explicit_indent else None

    while idx < len(lines):
        line = lines[idx]
        if not line.strip():
            raw_block.append("")
            idx += 1
            continue
        indent = _leading_spaces(line)
        if indent <= parent_indent:
            break
        if block_indent is None:
            block_indent = indent
        raw_block.append(line)
        idx += 1

    while raw_block and not raw_block[-1].strip():
        raw_block.pop()

    if block_indent is None:
        return "", idx

    dedented: list[str] = []
    for line in raw_block:
        if not line.strip():
            dedented.append("")
        else:
            strip_len = min(block_indent, _leading_spaces(line))
            dedented.append(line[strip_len:])

    if style == ">":
        return _fold_yaml_lines(dedented), idx
    return "\n".join(dedented), idx


def parse_composite_action(text: str, path: Path) -> ParsedCompositeAction:
    """Parse `runs.using` and `runs.steps` from a composite action YAML file."""
    parsed = ParsedCompositeAction(path=path)
    lines = text.splitlines()
    n = len(lines)

    # Locate top-level `runs:` mapping.
    idx = 0
    while idx < n:
        line = lines[idx]
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            idx += 1
            continue
        if _leading_spaces(line) == 0 and re.match(r"^runs\s*:(?:\s*#.*)?$", stripped):
            parsed.has_runs = True
            idx += 1
            break
        idx += 1

    if not parsed.has_runs:
        return parsed

    runs_child_indent: int | None = None
    in_steps = False
    steps_list_indent: int | None = None
    current_step: CompositeStep | None = None
    step_key_indent: int | None = None

    def assign_step_key(step: CompositeStep, key: str, raw_val: str, line_idx: int) -> int:
        """Assign a parsed step key/value and return the next 0-based line index."""
        line_no = line_idx + 1
        stripped_val = raw_val.strip()
        if key == "name":
            step.name = _unquote_scalar(raw_val)
            return line_idx + 1
        if key == "id":
            step.step_id = _unquote_scalar(raw_val)
            return line_idx + 1
        if key == "uses":
            step.uses = _unquote_scalar(raw_val)
            step.uses_line = line_no
            return line_idx + 1
        if key == "shell":
            step.shell = _unquote_scalar(raw_val)
            step.shell_line = line_no
            return line_idx + 1
        if key == "run":
            step.run_line = line_no
            block_match = BLOCK_SCALAR_RE.match(stripped_val)
            if block_match:
                style, _chomp, indent_str = block_match.groups()
                explicit_indent = int(indent_str) if indent_str else None
                parent_ind = step_key_indent if step_key_indent is not None else 0
                script_text, next_idx = _consume_block_scalar(
                    lines, line_idx + 1, parent_ind, style, explicit_indent
                )
                step.run = script_text
                step.run_start_line = line_no + 1
                return next_idx
            step.run = _unquote_scalar(raw_val)
            step.run_start_line = line_no
            return line_idx + 1
        return line_idx + 1

    while idx < n:
        line = lines[idx]
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            idx += 1
            continue

        indent = _leading_spaces(line)
        if indent == 0:
            break

        if runs_child_indent is None:
            runs_child_indent = indent

        if indent <= runs_child_indent:
            in_steps = False
            current_step = None
            step_key_indent = None
            if indent == runs_child_indent:
                kv_match = KEY_VALUE_RE.match(stripped)
                if kv_match:
                    key, raw_val = kv_match.groups()
                    if key == "using":
                        parsed.using = _unquote_scalar(raw_val)
                        parsed.using_line = idx + 1
                    elif key == "steps":
                        parsed.has_steps = True
                        in_steps = True
                        steps_list_indent = None
            idx += 1
            continue

        if not in_steps:
            idx += 1
            continue

        if steps_list_indent is None:
            if stripped.startswith("-") and (len(stripped) == 1 or stripped[1].isspace()):
                steps_list_indent = indent
            else:
                idx += 1
                continue

        if (
            indent == steps_list_indent
            and stripped.startswith("-")
            and (len(stripped) == 1 or stripped[1].isspace())
        ):
            current_step = CompositeStep(index=len(parsed.steps) + 1, line=idx + 1)
            parsed.steps.append(current_step)
            after_dash = line[indent + 1 :]
            if after_dash.strip() and not after_dash.strip().startswith("#"):
                step_key_indent = indent + 1 + _leading_spaces(after_dash)
                kv_match = KEY_VALUE_RE.match(after_dash.strip())
                if kv_match:
                    key, raw_val = kv_match.groups()
                    idx = assign_step_key(current_step, key, raw_val, idx)
                    continue
            else:
                step_key_indent = None
            idx += 1
            continue

        if current_step is not None and indent > steps_list_indent:
            if step_key_indent is None:
                step_key_indent = indent
            if indent == step_key_indent:
                kv_match = KEY_VALUE_RE.match(stripped)
                if kv_match:
                    key, raw_val = kv_match.groups()
                    idx = assign_step_key(current_step, key, raw_val, idx)
                    continue

        idx += 1

    return parsed


def resolve_posix_shell(shell: str | None) -> str | None:
    """Return the supported POSIX shell dialect ('bash', 'sh', or 'dash'), or None."""
    if not shell:
        return None
    parts = shell.strip().split()
    if not parts:
        return None
    executable = Path(parts[0]).name
    if executable == "env":
        for token in parts[1:]:
            if token.startswith("-") or "=" in token:
                continue
            executable = Path(token).name
            break
    if executable in SUPPORTED_POSIX_SHELLS:
        return executable
    return None


def discover_action_files(repo_root: Path = REPO_ROOT) -> list[Path]:
    """Discover nested `.github/actions/**/action.yml` and `action.yaml` files recursively."""
    actions_dir = repo_root / ".github" / "actions"
    if not actions_dir.is_dir():
        return []
    resolved_actions_dir = actions_dir.resolve()
    found: set[Path] = set()
    for filename in ("action.yml", "action.yaml"):
        for candidate in actions_dir.rglob(filename):
            if not candidate.is_file():
                continue
            resolved = candidate.resolve()
            if resolved.parent == resolved_actions_dir:
                continue
            found.add(resolved)
    return sorted(found)


def _run_shell_syntax_check(
    script: str,
    *,
    action_path: Path,
    step: CompositeStep,
    shell_dialect: str,
    shell_bin: str,
) -> list[LintIssue]:
    start_line = step.run_start_line or step.run_line or step.line
    tool_name = f"{shell_dialect} -n"
    issues: list[LintIssue] = []
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", suffix=".sh", encoding="utf-8", delete=False
        ) as handle:
            handle.write(script if script.endswith("\n") else f"{script}\n")
            tmp_path = handle.name

        proc = subprocess.run(
            [shell_bin, "-n", tmp_path],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raw_output = (proc.stderr or proc.stdout).splitlines()
            matched_any = False
            for raw_line in raw_output:
                if not raw_line.strip():
                    continue
                match = SHELL_LINE_ERR_RE.match(raw_line)
                if match:
                    matched_any = True
                    script_line = int(match.group(1))
                    message = match.group(2).strip()
                    issues.append(
                        LintIssue(
                            path=action_path,
                            line=start_line + max(script_line - 1, 0),
                            tool=tool_name,
                            step_label=step.label,
                            message=message,
                        )
                    )
                else:
                    matched_any = True
                    issues.append(
                        LintIssue(
                            path=action_path,
                            line=start_line,
                            tool=tool_name,
                            step_label=step.label,
                            message=raw_line.strip(),
                        )
                    )
            if not matched_any:
                issues.append(
                    LintIssue(
                        path=action_path,
                        line=start_line,
                        tool=tool_name,
                        step_label=step.label,
                        message=f"{tool_name} failed with exit code {proc.returncode}",
                    )
                )
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
    return issues


def _run_shellcheck(
    script: str,
    *,
    action_path: Path,
    step: CompositeStep,
    shellcheck_bin: str,
    shell_dialect: str = "bash",
) -> list[LintIssue]:
    start_line = step.run_start_line or step.run_line or step.line
    issues: list[LintIssue] = []
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", suffix=".sh", encoding="utf-8", delete=False
        ) as handle:
            handle.write(script if script.endswith("\n") else f"{script}\n")
            tmp_path = handle.name

        try:
            proc = subprocess.run(
                [shellcheck_bin, "-s", shell_dialect, "-f", "gcc", tmp_path],
                capture_output=True,
                text=True,
                check=False,
            )
        except FileNotFoundError:
            issues.append(
                LintIssue(
                    path=action_path,
                    line=start_line,
                    tool="shellcheck",
                    step_label=step.label,
                    message=f"shellcheck binary not found: {shellcheck_bin!r}",
                )
            )
            return issues
        if proc.returncode != 0:
            combined = [
                line for line in (proc.stdout + "\n" + proc.stderr).splitlines() if line.strip()
            ]
            for raw_line in combined:
                match = SHELLCHECK_GCC_RE.match(raw_line)
                if match:
                    script_line = int(match.group(1))
                    column = int(match.group(2))
                    message = match.group(3).strip()
                    issues.append(
                        LintIssue(
                            path=action_path,
                            line=start_line + max(script_line - 1, 0),
                            column=column,
                            tool="shellcheck",
                            step_label=step.label,
                            message=message,
                        )
                    )
                else:
                    issues.append(
                        LintIssue(
                            path=action_path,
                            line=start_line,
                            tool="shellcheck",
                            step_label=step.label,
                            message=raw_line.strip(),
                        )
                    )
            if not combined:
                issues.append(
                    LintIssue(
                        path=action_path,
                        line=start_line,
                        tool="shellcheck",
                        step_label=step.label,
                        message=f"shellcheck failed with exit code {proc.returncode}",
                    )
                )
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
    return issues


def _validate_step_uses(step: CompositeStep, *, action_path: Path) -> list[LintIssue]:
    """Validate a step's `uses:` reference (allow local `./` paths or 40-hex SHA pins)."""
    assert step.uses is not None
    uses_val = step.uses.strip()
    line = step.uses_line or step.line
    if not uses_val:
        return [
            LintIssue(
                path=action_path,
                line=line,
                tool="uses",
                step_label=step.label,
                message="Step 'uses:' reference must not be empty.",
            )
        ]
    if uses_val.startswith("./"):
        if len(uses_val) <= 2:
            return [
                LintIssue(
                    path=action_path,
                    line=line,
                    tool="uses",
                    step_label=step.label,
                    message=f"Local 'uses:' path {uses_val!r} must reference a directory or file under './'.",
                )
            ]
        return []
    if not REMOTE_USES_PINNED_RE.match(uses_val):
        return [
            LintIssue(
                path=action_path,
                line=line,
                tool="uses",
                step_label=step.label,
                message=(
                    f"Remote 'uses:' reference {uses_val!r} must pin a full 40-character "
                    "lowercase hex commit SHA (owner/repo@<40-hex-sha>)."
                ),
            )
        ]
    return []


def lint_action_file(
    action_path: Path,
    *,
    bash_bin: str,
    shellcheck_bin: str,
    shell_bins: dict[str, str | None] | None = None,
) -> tuple[list[LintIssue], int]:
    """Lint a single composite action file. Returns (issues, shell_block_count)."""
    issues: list[LintIssue] = []
    if not action_path.is_file():
        issues.append(
            LintIssue(
                path=action_path,
                line=1,
                tool="structure",
                message="Composite action file does not exist.",
            )
        )
        return issues, 0

    text = action_path.read_text(encoding="utf-8")
    parsed = parse_composite_action(text, action_path)

    if not parsed.has_runs:
        issues.append(
            LintIssue(
                path=action_path,
                line=1,
                tool="structure",
                message="Missing top-level 'runs:' section.",
            )
        )
        return issues, 0

    if parsed.using != "composite":
        issues.append(
            LintIssue(
                path=action_path,
                line=parsed.using_line or 1,
                tool="structure",
                message=(
                    f"Expected runs.using to be 'composite', got {parsed.using!r}."
                    if parsed.using is not None
                    else "Missing 'runs.using: composite'."
                ),
            )
        )

    if not parsed.has_steps or not parsed.steps:
        issues.append(
            LintIssue(
                path=action_path,
                line=parsed.using_line or 1,
                tool="structure",
                message="Composite action must define at least one step under 'runs.steps'.",
            )
        )
        return issues, 0

    shell_blocks = 0
    for step in parsed.steps:
        has_uses = step.uses is not None
        has_run = step.run is not None

        if has_uses and has_run:
            issues.append(
                LintIssue(
                    path=action_path,
                    line=step.run_line or step.uses_line or step.line,
                    tool="structure",
                    step_label=step.label,
                    message="Step cannot define both 'uses:' and 'run:'.",
                )
            )
        elif not has_uses and not has_run:
            issues.append(
                LintIssue(
                    path=action_path,
                    line=step.line,
                    tool="structure",
                    step_label=step.label,
                    message="Step must define either 'uses:' or 'run:'.",
                )
            )
            continue

        if has_uses:
            issues.extend(_validate_step_uses(step, action_path=action_path))

        if not has_run:
            continue

        assert step.run is not None
        if not step.shell:
            issues.append(
                LintIssue(
                    path=action_path,
                    line=step.run_line or step.line,
                    tool="structure",
                    step_label=step.label,
                    message="Step with 'run:' must declare an explicit 'shell:'.",
                )
            )

        start_line = step.run_start_line or step.run_line or step.line
        for offset, script_line in enumerate(step.run.splitlines()):
            expr_match = EXPRESSION_RE.search(script_line)
            if expr_match:
                issues.append(
                    LintIssue(
                        path=action_path,
                        line=start_line + offset,
                        column=expr_match.start() + 1,
                        tool="expression",
                        step_label=step.label,
                        message=(
                            "Raw '${{ ... }}' expression interpolated inside 'run:' block; "
                            "pass values via 'env:' instead."
                        ),
                    )
                )

        shell_dialect = resolve_posix_shell(step.shell)
        if shell_dialect is not None:
            shell_blocks += 1
            if shell_bins is not None and shell_dialect in shell_bins:
                resolved_shell_bin = shell_bins[shell_dialect]
            elif shell_dialect == "bash":
                resolved_shell_bin = bash_bin
            else:
                resolved_shell_bin = shutil.which(shell_dialect)

            if not resolved_shell_bin:
                issues.append(
                    LintIssue(
                        path=action_path,
                        line=step.shell_line or step.line,
                        tool=f"{shell_dialect} -n",
                        step_label=step.label,
                        message=f"Required shell binary '{shell_dialect}' not found on PATH.",
                    )
                )
                continue

            syntax_issues = _run_shell_syntax_check(
                step.run,
                action_path=action_path,
                step=step,
                shell_dialect=shell_dialect,
                shell_bin=resolved_shell_bin,
            )
            issues.extend(syntax_issues)
            if not syntax_issues:
                issues.extend(
                    _run_shellcheck(
                        step.run,
                        action_path=action_path,
                        step=step,
                        shellcheck_bin=shellcheck_bin,
                        shell_dialect=shell_dialect,
                    )
                )

    return issues, shell_blocks


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Lint local GitHub Actions composite actions "
            "(structure, uses SHA pinning, sh/bash/dash -n, shellcheck)."
        )
    )
    parser.add_argument(
        "files",
        nargs="*",
        help="Optional composite action YAML files to lint (defaults to .github/actions/**/action.y{ml,aml}).",
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=REPO_ROOT,
        help="Repository root used for default discovery and relative path display.",
    )
    parser.add_argument(
        "--shellcheck-bin",
        default=None,
        help="Optional path to the shellcheck executable (defaults to searching PATH).",
    )
    args = parser.parse_args(argv)

    bash_bin = shutil.which("bash")
    shellcheck_bin = (
        args.shellcheck_bin if args.shellcheck_bin is not None else shutil.which("shellcheck")
    )
    missing_tools: list[str] = []
    if not bash_bin:
        missing_tools.append("bash")
    if not shellcheck_bin:
        missing_tools.append("shellcheck")
    if missing_tools:
        print(
            f"❌ Required tool(s) not found on PATH: {', '.join(missing_tools)}",
            file=sys.stderr,
        )
        return 1

    assert bash_bin is not None
    assert shellcheck_bin is not None
    shell_bins: dict[str, str | None] = {
        "bash": bash_bin,
        "sh": shutil.which("sh"),
        "dash": shutil.which("dash"),
    }

    if args.files:
        targets = [Path(raw) for raw in args.files]
    else:
        targets = discover_action_files(args.repo_root)
        if not targets:
            print(
                f"❌ No composite action files found under {(args.repo_root / '.github' / 'actions').as_posix()}",
                file=sys.stderr,
            )
            return 1

    all_issues: list[LintIssue] = []
    total_shell_blocks = 0
    for target in targets:
        file_issues, shell_blocks = lint_action_file(
            target,
            bash_bin=bash_bin,
            shellcheck_bin=shellcheck_bin,
            shell_bins=shell_bins,
        )
        all_issues.extend(file_issues)
        total_shell_blocks += shell_blocks

    if all_issues:
        for issue in all_issues:
            print(issue.format(base_dir=args.repo_root), file=sys.stderr)
        print(
            f"❌ Found {len(all_issues)} issue(s) across {len(targets)} composite action file(s).",
            file=sys.stderr,
        )
        return 1

    print(
        f"✅ Linted {len(targets)} composite action file(s) "
        f"({total_shell_blocks} shell run block(s)) with zero errors."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

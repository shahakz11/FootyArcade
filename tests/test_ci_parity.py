"""Parity tests for scripts/verify_ci.py, deploy.yml, package.json, and AGENTS.md."""

from __future__ import annotations

import ast
import io
import json
import os
import re
import shlex
import signal
import subprocess
import sys
import tempfile
import textwrap
import time
import tomllib
import unittest
from collections.abc import Sequence
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

from scripts.lint_composite_actions import parse_composite_action
from scripts.run_unittest import (
    DEFAULT_MAX_JOBS,
    discover_target_test_ids,
    get_default_jobs,
    normalize_target,
    parse_args as parse_unittest_args,
    parse_positive_int,
    plan_sharded_work_units,
    resolve_jobs,
    run_targets,
    should_fail_on_skip,
)
from scripts.sync_branch_protection import (
    GITHUB_ACTIONS_INTEGRATION_ID,
    extract_job_name,
    load_ruleset_spec,
    validate_ruleset_spec,
)
from scripts.verify_ci import REPO_ROOT, STAGES, Check, build_command, run_stages

WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"
ACTIONS_DIR = REPO_ROOT / ".github" / "actions"
RULESETS_DIR = REPO_ROOT / ".github" / "rulesets"
MAIN_RULESET_PATH = RULESETS_DIR / "main-branch-protection.json"
DEPENDABOT_CONFIG_PATH = REPO_ROOT / ".github" / "dependabot.yml"
DEPLOY_WORKFLOW_PATH = WORKFLOWS_DIR / "deploy.yml"
DEPLOY_PUSH_WORKER_WORKFLOW_PATH = WORKFLOWS_DIR / "deploy_push_worker.yml"
DEPLOY_OPS_CRON_WORKER_WORKFLOW_PATH = WORKFLOWS_DIR / "deploy_ops_cron_worker.yml"
CI_WORKFLOW_PATH = WORKFLOWS_DIR / "ci.yml"
LINT_WORKFLOW_PATH = WORKFLOWS_DIR / "lint.yml"
DAILY_SHORTS_WORKFLOW_PATH = WORKFLOWS_DIR / "daily_shorts_reels.yml"
AUTO_REPLY_WORKFLOW_PATH = WORKFLOWS_DIR / "auto_reply_comments.yml"
WEEKLY_FIXTURES_SYNC_WORKFLOW_PATH = WORKFLOWS_DIR / "weekly_fixtures_sync.yml"
SYNC_APPROVED_OVERRIDES_WORKFLOW_PATH = WORKFLOWS_DIR / "sync_approved_overrides.yml"
DAILY_PUZZLE_AI_AUDIT_WORKFLOW_PATH = WORKFLOWS_DIR / "daily_puzzle_ai_audit.yml"
SYNC_BRANCH_PROTECTION_WORKFLOW_PATH = WORKFLOWS_DIR / "sync_branch_protection.yml"
FETCH_FOOTBALLER_BROLL_WORKFLOW_PATH = WORKFLOWS_DIR / "fetch_footballer_broll.yml"
WEEKLY_OUTREACH_DISCOVERY_WORKFLOW_PATH = WORKFLOWS_DIR / "weekly_outreach_discovery.yml"
SYNC_AUTOMATION_PR_ACTION_PATH = ACTIONS_DIR / "sync-automation-pr" / "action.yml"
PRE_COMMIT_CONFIG_PATH = REPO_ROOT / ".pre-commit-config.yaml"
PRETTIER_IGNORE_PATH = REPO_ROOT / ".prettierignore"
ESLINT_CONFIG_PATH = REPO_ROOT / "eslint.config.mjs"
AGENTS_MD_PATH = REPO_ROOT / "AGENTS.md"
PYPROJECT_TOML_PATH = REPO_ROOT / "pyproject.toml"
PYTHON_VERSION_PATH = REPO_ROOT / ".python-version"
BUILD_RUNTIME_JS_PATH = REPO_ROOT / "scripts" / "build_runtime.js"
PACKAGE_JSON_PATH = REPO_ROOT / "package.json"
RUN_JS_TESTS_PATH = REPO_ROOT / "scripts" / "run_js_tests.js"
REQUIREMENTS_IN_PATH = REPO_ROOT / "requirements.in"
REQUIREMENTS_TXT_PATH = REPO_ROOT / "requirements.txt"

# Minimum major versions that target Node.js 24 (rejecting deprecated Node.js 20 pins).
MIN_NODE24_ACTION_MAJORS: dict[str, int] = {
    "actions/cache": 5,
    "actions/checkout": 6,
    "actions/download-artifact": 7,
    "actions/github-script": 9,
    "actions/setup-node": 6,
    "actions/setup-python": 6,
    "actions/upload-artifact": 6,
}

EXPECTED_CI_JOBS = (
    "python-stdlib-tests",
    "localization-staging-seo-tests",
    "js-tests",
    "css-build-check",
    "video-engine-build",
    "python-pipeline-tests",
    "playwright-e2e-shard",
    "ci-gate",
)

EXPECTED_LINT_JOBS = (
    "python",
    "javascript",
    "typescript",
    "repo-hygiene",
    "lint-gate",
)

_BLOCK_SCALAR_RE = re.compile(r":\s*[|>][+-]?\s*(?:#.*)?$")
_JOB_KEY_RE = re.compile(r"^([A-Za-z0-9_-]+):\s*(?:#.*)?$")
_TIMEOUT_MINUTES_RE = re.compile(r"^timeout-minutes:\s*(\d+)\s*(?:#.*)?$")
_REUSABLE_WORKFLOW_USES_RE = re.compile(
    r"^uses:\s*['\"]?(\./\.github/workflows/[^\s'\"]+)['\"]?\s*(?:#.*)?$"
)
_WORKFLOW_USES_LINE_RE = re.compile(r"^\s*(?:-\s*)?uses:\s*['\"]?([^\s'\"#]*)['\"]?(.*)$")
_WORKFLOW_ACTION_PIN_RE = re.compile(
    r"^([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)@([0-9a-f]{40})$"
)
_WORKFLOW_VERSION_COMMENT_RE = re.compile(r"^\s*#\s*(v(\d+)(?:\.\d+)*)\b")

OPTIONAL_CI_PACKAGES = ("playwright", "PIL")
PACKAGE_RECOMMENDED_JOBS: dict[str, str] = {
    "playwright": "playwright-e2e-shard",
    "PIL": "python-pipeline-tests or video-engine-build",
}
JOB_INSTALLED_PACKAGES: dict[str, set[str]] = {
    "python-stdlib-tests": set(),
    "localization-staging-seo-tests": set(),
    "compile_and_stage": set(),
    "verify_daily_puzzles": set(),
    "verify_puzzle_integrity": set(),
    "detect_changes": set(),
    "playwright-e2e-shard": {"playwright"},
    "python-pipeline-tests": {"PIL"},
    "video-engine-build": {"PIL"},
}

_PY_TEST_FILE_RE = re.compile(r"\b(tests/test_[a-zA-Z0-9_]+\.py)\b")
_PY_DOTTED_TEST_RE = re.compile(
    r"\btests\.(test_[a-zA-Z0-9_]+)(?:\.([A-Za-z0-9_]+))?(?:\.[A-Za-z0-9_]+)?\b"
)
_RAW_UNITTEST_RE = re.compile(r"(?<!\S)-m\s+unittest\b")


def _join_shell_continuations(text: str) -> list[tuple[int, str]]:
    """Return (start_line_no, logical_line) pairs with trailing backslash continuations joined."""
    logical_lines: list[tuple[int, str]] = []
    buffer: list[str] = []
    start_line = 1

    for line_no, raw_line in enumerate(text.splitlines(), start=1):
        stripped = raw_line.strip()
        if not buffer:
            if not stripped or stripped.startswith("#"):
                continue
            start_line = line_no
        if raw_line.rstrip().endswith("\\"):
            buffer.append(raw_line.rstrip()[:-1])
        else:
            buffer.append(raw_line)
            logical_lines.append((start_line, " ".join(part.strip() for part in buffer)))
            buffer = []

    if buffer:
        logical_lines.append((start_line, " ".join(part.strip() for part in buffer)))

    return logical_lines


def _find_zero_skip_enforcement_violations(
    workflow_texts: dict[str, str],
    stages: dict[str, tuple[Check, ...]],
) -> list[str]:
    """Scan all workflow files and verify_ci.py STAGES for raw -m unittest or missing --fail-on-skip."""
    violations: list[str] = []

    for workflow_name, workflow_text in sorted(workflow_texts.items()):
        for line_no, logical_line in _join_shell_continuations(workflow_text):
            if _RAW_UNITTEST_RE.search(logical_line):
                violations.append(
                    f"{workflow_name}:{line_no} invokes raw '-m unittest'; "
                    "use 'python3 scripts/run_unittest.py --fail-on-skip' instead"
                )
            if "scripts/run_unittest.py" in logical_line and "--fail-on-skip" not in logical_line:
                violations.append(
                    f"{workflow_name}:{line_no} invokes scripts/run_unittest.py without --fail-on-skip"
                )

        job_blocks = _parse_workflow_job_blocks(workflow_text)
        for job_id, block in job_blocks.items():
            if _extract_python_test_targets(block) and (
                "scripts/run_unittest.py --fail-on-skip" not in block
            ):
                violations.append(
                    f"{workflow_name} job {job_id!r} references Python test targets "
                    "without enforcing 'scripts/run_unittest.py --fail-on-skip'"
                )

    for stage_name, checks in stages.items():
        for check in checks:
            if check.runtime != "python":
                continue
            args = check.args
            has_raw_unittest = any(
                a == "-m" and b == "unittest" for a, b in zip(args, args[1:])
            ) or any(_RAW_UNITTEST_RE.search(arg) for arg in args)
            if has_raw_unittest:
                violations.append(
                    f"scripts/verify_ci.py stage {stage_name!r} check {check.name!r} "
                    "invokes raw '-m unittest'; use ('scripts/run_unittest.py', '--fail-on-skip', ...)"
                )
            has_test_targets = bool(_extract_python_test_targets(" ".join(args)))
            uses_runner = bool(args) and args[0] == "scripts/run_unittest.py"
            if (has_test_targets or uses_runner) and (
                not uses_runner or "--fail-on-skip" not in args
            ):
                violations.append(
                    f"scripts/verify_ci.py stage {stage_name!r} check {check.name!r} "
                    "must invoke 'scripts/run_unittest.py' with '--fail-on-skip'"
                )

    return violations


def _validate_workflow_action_pins(
    yaml_paths: Sequence[Path],
    *,
    repo_root: Path = REPO_ROOT,
) -> tuple[dict[str, dict[tuple[str, str], list[str]]], list[str]]:
    """Validate SHA pinning, version comments, Node 24 minimums, and consistency for remote `uses:`."""
    seen_pins: dict[str, dict[tuple[str, str], list[str]]] = {}
    violations: list[str] = []

    for yaml_path in yaml_paths:
        try:
            rel_path = yaml_path.relative_to(repo_root).as_posix()
        except ValueError:
            rel_path = yaml_path.as_posix()

        block_scalar_parent_indent: int | None = None
        lines = yaml_path.read_text(encoding="utf-8").splitlines()
        for line_no, line in enumerate(lines, start=1):
            stripped = line.strip()
            indent = len(line) - len(line.lstrip(" "))

            if block_scalar_parent_indent is not None:
                if not stripped or indent > block_scalar_parent_indent:
                    continue
                block_scalar_parent_indent = None

            if not stripped or stripped.startswith("#"):
                continue

            match = _WORKFLOW_USES_LINE_RE.match(line)
            if match:
                spec, trailing = match.groups()
                if spec.startswith("./") and len(spec) > 2:
                    continue

                location = f"{rel_path}:{line_no}"
                pin_match = _WORKFLOW_ACTION_PIN_RE.match(spec)
                if pin_match is None:
                    violations.append(
                        f"{location} must pin {spec!r} to a 40-character lowercase commit SHA"
                    )
                    continue
                action_path, sha = pin_match.groups()

                comment_match = _WORKFLOW_VERSION_COMMENT_RE.match(trailing)
                if comment_match is None:
                    violations.append(
                        f"{location} must include a version comment (e.g. '# v6.1.0') for {spec!r}"
                    )
                    continue
                version_tag, major_str = comment_match.groups()
                major = int(major_str)

                base_action = "/".join(action_path.split("/")[:2])
                if base_action in MIN_NODE24_ACTION_MAJORS:
                    min_major = MIN_NODE24_ACTION_MAJORS[base_action]
                    if major < min_major:
                        violations.append(
                            f"{location} pins {action_path} at {version_tag}, which targets "
                            f"deprecated Node.js 20; minimum Node.js 24 major is v{min_major}"
                        )

                seen_pins.setdefault(action_path, {}).setdefault((sha, version_tag), []).append(
                    location
                )
                continue

            if stripped.startswith("-") and (len(stripped) == 1 or stripped[1].isspace()):
                after_dash = line[indent + 1 :].strip()
                if _BLOCK_SCALAR_RE.search(after_dash):
                    block_scalar_parent_indent = (
                        indent + 1 + (len(line[indent + 1 :]) - len(line[indent + 1 :].lstrip(" ")))
                    )
            elif _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent

    for action_path, pin_map in sorted(seen_pins.items()):
        if len(pin_map) != 1:
            violations.append(
                f"Action {action_path!r} has mismatched pins across workflows: {pin_map}"
            )

    return seen_pins, violations


def _workflow_triggers_on_pull_request(workflow_text: str) -> bool:
    """Return True if a GitHub Actions workflow declares a pull_request trigger under `on:`."""
    lines = workflow_text.splitlines()
    in_on = False
    on_lines: list[str] = []
    for raw_line in lines:
        stripped = raw_line.strip()
        indent = len(raw_line) - len(raw_line.lstrip(" "))
        if not in_on:
            if indent == 0 and re.match(r"^on\s*:", stripped):
                in_on = True
                after_colon = stripped.split(":", 1)[1].strip()
                if after_colon and not after_colon.startswith("#"):
                    on_lines.append(after_colon)
            continue
        if stripped and not stripped.startswith("#") and indent == 0:
            break
        if stripped and not stripped.startswith("#"):
            on_lines.append(raw_line)
    on_block = "\n".join(on_lines)
    return bool(
        re.search(
            r"(?m)(?:^\s*(?:-\s*)?pull_request(?:_target)?(?:\s*:|\s*$)|\[[^\]]*\bpull_request(?:_target)?\b|\bpull_request(?:_target)?\b(?:\s*$))",
            on_block,
        )
    )


def _expr_excludes_pull_request(if_expr: str) -> bool:
    """Return True when an `if:` expression gates out `pull_request` events."""
    if not if_expr:
        return False
    if not re.search(r"github\.event_name\s*!=\s*['\"]pull_request['\"]", if_expr):
        return False
    return not bool(re.search(r"github\.event_name\s*!=\s*['\"]pull_request['\"]\s*\|\|", if_expr))


def _extract_mapping_if_expr(block_text: str, key_indent: int) -> str:
    """Extract a single-line or block-scalar `if:` expression at `key_indent` before `steps:`."""
    lines = block_text.splitlines()
    for idx, raw_line in enumerate(lines):
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))
        if indent == key_indent and re.match(r"^steps\s*:", stripped):
            break
        if indent == key_indent and re.match(r"^if\s*:", stripped):
            val = stripped.split(":", 1)[1].strip()
            if re.match(r"^[|>][+-]?(?:\s*#.*)?$", val):
                expr_parts: list[str] = []
                for cont in lines[idx + 1 :]:
                    c_stripped = cont.strip()
                    if not c_stripped:
                        continue
                    if (len(cont) - len(cont.lstrip(" "))) <= key_indent:
                        break
                    expr_parts.append(c_stripped)
                return " ".join(expr_parts)
            return val
    return ""


def _parse_yaml_steps(block_text: str) -> list[str]:
    """Split a job or composite action `steps:` section into individual raw step chunks."""
    lines = block_text.splitlines()
    steps_indent: int | None = None
    step_list_indent: int | None = None
    steps: list[list[str]] = []
    current: list[str] | None = None
    block_scalar_parent_indent: int | None = None

    for raw_line in lines:
        stripped = raw_line.strip()
        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if steps_indent is None:
            if re.match(r"^steps\s*:(?:\s*#.*)?$", stripped):
                steps_indent = indent
            continue

        if block_scalar_parent_indent is not None:
            if stripped and indent <= block_scalar_parent_indent:
                block_scalar_parent_indent = None
            else:
                if current is not None:
                    current.append(raw_line)
                continue

        if not stripped or stripped.startswith("#"):
            if current is not None:
                current.append(raw_line)
            continue

        if indent <= steps_indent:
            break

        if (
            step_list_indent is None
            and stripped.startswith("-")
            and (len(stripped) == 1 or stripped[1].isspace())
        ):
            step_list_indent = indent

        if (
            step_list_indent is not None
            and indent == step_list_indent
            and stripped.startswith("-")
            and (len(stripped) == 1 or stripped[1].isspace())
        ):
            if current is not None:
                steps.append(current)
            current = [raw_line]
            after_dash = raw_line[indent + 1 :].strip()
            if _BLOCK_SCALAR_RE.search(after_dash):
                block_scalar_parent_indent = (
                    indent
                    + 1
                    + (len(raw_line[indent + 1 :]) - len(raw_line[indent + 1 :].lstrip(" ")))
                )
            continue

        if current is not None:
            current.append(raw_line)
            if _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent

    if current is not None:
        steps.append(current)

    return ["\n".join(chunk) for chunk in steps]


def _scan_steps_for_pr_cache_writes(
    block_text: str,
    *,
    origin: str,
    action_texts: dict[str, str],
    violations: list[str],
    visited_actions: frozenset[str] = frozenset(),
) -> None:
    """Recursively scan steps in a PR-reachable job or composite action for cache writes."""
    for step_text in _parse_yaml_steps(block_text):
        first_line = step_text.splitlines()[0]
        dash_indent = len(first_line) - len(first_line.lstrip(" "))
        after_dash = first_line[dash_indent + 1 :]
        step_key_indent = dash_indent + 1 + (len(after_dash) - len(after_dash.lstrip(" ")))

        # Normalize the first `- key: val` line so `_extract_mapping_if_expr` sees uniform indentation.
        normalized_lines = [
            (" " * step_key_indent + after_dash.lstrip(" ")) if idx == 0 else line
            for idx, line in enumerate(step_text.splitlines())
        ]
        normalized_step = "\n".join(normalized_lines)

        step_if = _extract_mapping_if_expr(normalized_step, step_key_indent)
        if _expr_excludes_pull_request(step_if):
            continue

        uses_match = re.search(
            r"(?m)^[ \t]*(?:-\s+)?uses:\s*['\"]?([^\s'\"#]+)['\"]?",
            step_text,
        )
        if not uses_match:
            continue
        uses_val = uses_match.group(1)

        if re.match(r"^actions/cache(?:/save)?@", uses_val):
            violations.append(
                f"{origin} uses unguarded read-write {uses_val!r} on pull_request; "
                "use ./.github/actions/pr-safe-cache instead"
            )
            continue

        if uses_val.startswith("actions/setup-node@"):
            if re.search(r"(?m)^\s+cache:\s*['\"]?npm['\"]?\s*(?:#.*)?$", step_text):
                violations.append(
                    f"{origin} enables cache: 'npm' on {uses_val!r} on pull_request; "
                    "remove cache: 'npm' and cache ~/.npm via ./.github/actions/pr-safe-cache"
                )
            continue

        local_action_match = re.match(r"^\./\.github/actions/([A-Za-z0-9_.-]+)$", uses_val)
        if local_action_match:
            action_name = local_action_match.group(1)
            if action_name == "pr-safe-cache" or action_name in visited_actions:
                continue
            action_text = action_texts.get(action_name)
            if action_text is not None:
                _scan_steps_for_pr_cache_writes(
                    action_text,
                    origin=f"{origin} -> ./.github/actions/{action_name}",
                    action_texts=action_texts,
                    violations=violations,
                    visited_actions=visited_actions | {action_name},
                )


def _find_pr_cache_write_violations(
    workflow_texts: dict[str, str],
    action_texts: dict[str, str],
) -> list[str]:
    """Return violations for any PR-reachable job or composite action that writes caches."""
    violations: list[str] = []
    for workflow_name, workflow_text in sorted(workflow_texts.items()):
        if not _workflow_triggers_on_pull_request(workflow_text):
            continue
        for job_id, job_block in _parse_workflow_job_blocks(workflow_text).items():
            # Job properties sit at indent 4 under `  <job_id>:`.
            job_if = _extract_mapping_if_expr(job_block, 4)
            if _expr_excludes_pull_request(job_if):
                continue
            _scan_steps_for_pr_cache_writes(
                job_block,
                origin=f"{workflow_name} job {job_id!r}",
                action_texts=action_texts,
                violations=violations,
            )
    return violations


def _parse_workflow_job_blocks(workflow_text: str) -> dict[str, str]:
    """Split top-level jobs in a GitHub Actions workflow into {job_id: raw_block_text}."""
    jobs: dict[str, list[str]] = {}
    in_jobs = False
    job_indent: int | None = None
    current_job: str | None = None
    block_scalar_parent_indent: int | None = None

    for raw_line in workflow_text.splitlines():
        stripped = raw_line.strip()
        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if block_scalar_parent_indent is not None:
            if stripped and indent <= block_scalar_parent_indent:
                block_scalar_parent_indent = None
            else:
                if current_job is not None:
                    jobs[current_job].append(raw_line)
                continue

        if indent == 0 and stripped and not stripped.startswith("#"):
            if re.match(r"^jobs:\s*(?:#.*)?$", stripped):
                in_jobs = True
                continue
            if in_jobs:
                break
            continue

        if not in_jobs:
            continue

        if stripped and not stripped.startswith("#"):
            if job_indent is None:
                job_indent = indent
            if indent == job_indent:
                job_match = _JOB_KEY_RE.match(stripped)
                if job_match:
                    current_job = job_match.group(1)
                    jobs[current_job] = [raw_line]
                    continue

        if current_job is not None:
            jobs[current_job].append(raw_line)
            if stripped and not stripped.startswith("#") and _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent

    return {job_id: "\n".join(lines) for job_id, lines in jobs.items()}


def _extract_python_test_targets(text: str) -> list[tuple[Path, str | None]]:
    """Extract (test_file_path, optional_class_name) targets from workflow text or CLI args."""
    targets: list[tuple[Path, str | None]] = []
    seen: set[tuple[Path, str | None]] = set()

    for match in _PY_TEST_FILE_RE.finditer(text):
        item = (REPO_ROOT / match.group(1), None)
        if item not in seen:
            seen.add(item)
            targets.append(item)

    for match in _PY_DOTTED_TEST_RE.finditer(text):
        mod_name, cls_name = match.group(1), match.group(2)
        item = (REPO_ROOT / "tests" / f"{mod_name}.py", cls_name)
        if item not in seen:
            seen.add(item)
            targets.append(item)

    return targets


def _optional_imports_in_node(node: ast.AST) -> set[str]:
    """Return optional CI packages imported anywhere inside an AST node."""
    found: set[str] = set()
    for child in ast.walk(node):
        if isinstance(child, ast.Import):
            for alias in child.names:
                top = alias.name.split(".")[0]
                if top in OPTIONAL_CI_PACKAGES:
                    found.add(top)
        elif isinstance(child, ast.ImportFrom) and child.module:
            top = child.module.split(".")[0]
            if top in OPTIONAL_CI_PACKAGES:
                found.add(top)
    return found


def _collect_assigned_names(nodes: list[ast.stmt]) -> set[str]:
    names: set[str] = set()
    for stmt in nodes:
        for child in ast.walk(stmt):
            if isinstance(child, ast.Import):
                for alias in child.names:
                    names.add(alias.asname or alias.name.split(".")[0])
            elif isinstance(child, ast.ImportFrom):
                for alias in child.names:
                    names.add(alias.asname or alias.name)
            elif isinstance(child, ast.Assign):
                for target in child.targets:
                    if isinstance(target, ast.Name):
                        names.add(target.id)
            elif isinstance(child, ast.AnnAssign) and isinstance(child.target, ast.Name):
                names.add(child.target.id)
    return names


def _extract_target_optional_imports(test_file: Path, class_name: str | None = None) -> set[str]:
    """Statically determine which optional CI packages (playwright, PIL) a test target requires."""
    tree = ast.parse(test_file.read_text(encoding="utf-8"), filename=str(test_file))
    if class_name is None:
        return _optional_imports_in_node(tree)

    unconditional_top_imports: set[str] = set()
    optional_symbol_to_pkg: dict[str, set[str]] = {}
    class_defs: dict[str, ast.ClassDef] = {}

    for stmt in tree.body:
        if isinstance(stmt, ast.ClassDef):
            class_defs[stmt.name] = stmt
            continue
        if isinstance(stmt, ast.Try):
            try_pkgs = _optional_imports_in_node(stmt)
            if try_pkgs:
                for name in _collect_assigned_names(stmt.body):
                    optional_symbol_to_pkg.setdefault(name, set()).update(try_pkgs)
                for handler in stmt.handlers:
                    for name in _collect_assigned_names(handler.body):
                        optional_symbol_to_pkg.setdefault(name, set()).update(try_pkgs)
            continue
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        unconditional_top_imports.update(_optional_imports_in_node(stmt))

    if class_name not in class_defs:
        raise AssertionError(
            f"Target class {class_name!r} not found in {test_file.relative_to(REPO_ROOT)}"
        )

    required = set(unconditional_top_imports)
    visited_classes: set[str] = set()
    queue: list[str] = [class_name]
    while queue:
        current_name = queue.pop()
        if current_name in visited_classes or current_name not in class_defs:
            continue
        visited_classes.add(current_name)
        current_node = class_defs[current_name]
        required.update(_optional_imports_in_node(current_node))
        for child in ast.walk(current_node):
            if isinstance(child, ast.Name) and child.id in optional_symbol_to_pkg:
                required.update(optional_symbol_to_pkg[child.id])
        for base in current_node.bases:
            if isinstance(base, ast.Name) and base.id in class_defs:
                queue.append(base.id)

    return required


_E2E_GUARD_SYMBOLS = frozenset(
    {
        "PageErrorGuard",
        "PlaywrightE2ETestCase",
        "create_isolated_page",
        "open_guarded_page",
    }
)


def _is_playwright_e2e_module(tree: ast.Module) -> bool:
    """Return True if *tree* imports Playwright or the shared Playwright E2E harness."""
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == "playwright" or alias.name.startswith("playwright."):
                    return True
        elif isinstance(node, ast.ImportFrom) and node.module:
            if (
                node.module == "playwright"
                or node.module.startswith("playwright.")
                or node.module.endswith("_playwright_e2e_helpers")
            ):
                return True
    return False


def _uses_page_error_guard(tree: ast.Module) -> bool:
    """Return True if *tree* imports and actively uses PageErrorGuard or a guarded helper."""
    imported_guard_names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if alias.name in _E2E_GUARD_SYMBOLS:
                    imported_guard_names.add(alias.asname or alias.name)

    target_names = _E2E_GUARD_SYMBOLS | imported_guard_names
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            for base in node.bases:
                if isinstance(base, ast.Name) and base.id in target_names:
                    return True
                if isinstance(base, ast.Attribute) and base.attr in _E2E_GUARD_SYMBOLS:
                    return True
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in target_names:
                return True
            if isinstance(node.func, ast.Attribute) and node.func.attr in _E2E_GUARD_SYMBOLS:
                return True
    return False


def _iter_own_scope(root: ast.AST):
    """Yield AST nodes within *root* without descending into nested functions or classes."""
    stack = list(ast.iter_child_nodes(root))
    while stack:
        current = stack.pop()
        yield current
        if isinstance(current, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            continue
        stack.extend(ast.iter_child_nodes(current))


def _node_calls_attr(node: ast.AST, attr_name: str) -> bool:
    return any(
        isinstance(child, ast.Call)
        and isinstance(child.func, ast.Attribute)
        and child.func.attr == attr_name
        for child in _iter_own_scope(node)
    )


def _node_checks_local_host(node: ast.AST) -> bool:
    for child in _iter_own_scope(node):
        if isinstance(child, ast.Name) and child.id in {"LOCAL_HOSTS", "is_local_url"}:
            return True
        if isinstance(child, ast.Constant) and isinstance(child.value, str):
            lowered = child.value.lower()
            if "127.0.0.1" in lowered or "localhost" in lowered:
                return True
    return False


def _find_e2e_runtime_guard_violations(test_files: list[Path]) -> list[str]:
    """Scan Playwright `tests/test_*.py` modules for missing PageErrorGuard or external route.abort()."""
    violations: list[str] = []
    for test_file in sorted(test_files):
        source = test_file.read_text(encoding="utf-8")
        tree = ast.parse(source, filename=str(test_file))
        if not _is_playwright_e2e_module(tree):
            continue

        try:
            rel = str(test_file.relative_to(REPO_ROOT))
        except ValueError:
            rel = test_file.name

        if not _uses_page_error_guard(tree):
            violations.append(
                f"{rel} is a Playwright E2E suite without PageErrorGuard "
                "(use PlaywrightE2ETestCase, create_isolated_page, open_guarded_page, or PageErrorGuard)"
            )

        funcs_by_name: dict[str, list[ast.FunctionDef | ast.AsyncFunctionDef]] = {}
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                funcs_by_name.setdefault(node.name, []).append(node)

        flagged_lines: set[int] = set()

        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == "route"
                and len(node.args) >= 2
            ):
                pattern_arg, handler_arg = node.args[0], node.args[1]
                is_external_filter = (
                    isinstance(pattern_arg, ast.Constant) and pattern_arg.value == "**/*"
                ) or _node_checks_local_host(pattern_arg)
                if not is_external_filter:
                    continue

                handler_aborts = False
                if isinstance(handler_arg, ast.Lambda):
                    handler_aborts = _node_calls_attr(handler_arg, "abort")
                elif isinstance(handler_arg, ast.Name):
                    handler_aborts = any(
                        _node_calls_attr(fn, "abort")
                        for fn in funcs_by_name.get(handler_arg.id, ())
                    )
                if handler_aborts and node.lineno not in flagged_lines:
                    flagged_lines.add(node.lineno)
                    violations.append(
                        f"{rel}:{node.lineno} calls route.abort() inside an external host blocker; "
                        "use install_external_route_blocker instead"
                    )

        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                if (
                    _node_calls_attr(node, "abort")
                    and (_node_calls_attr(node, "continue_") or _node_checks_local_host(node))
                    and node.lineno not in flagged_lines
                ):
                    flagged_lines.add(node.lineno)
                    violations.append(
                        f"{rel}:{node.lineno} invokes route.abort() inside an external host blocker; "
                        "use install_external_route_blocker instead"
                    )

    return violations


def _validate_dependency_tier_assignments(
    job_targets: dict[str, list[tuple[Path, str | None]]],
) -> list[str]:
    """Return parity violations for any test target assigned to a job missing playwright or PIL."""
    violations: list[str] = []
    for job_id, targets in job_targets.items():
        installed = JOB_INSTALLED_PACKAGES.get(job_id, set())
        for test_file, class_name in targets:
            required = _extract_target_optional_imports(test_file, class_name)
            missing = sorted(required - installed)
            if missing:
                rel = test_file.relative_to(REPO_ROOT)
                target_label = f"{rel}::{class_name}" if class_name else str(rel)
                recommendations = ", ".join(
                    f"{pkg} -> {PACKAGE_RECOMMENDED_JOBS[pkg]}" for pkg in missing
                )
                violations.append(
                    f"{target_label} is assigned to {job_id!r}, which does not install "
                    f"{missing} (assign to: {recommendations})"
                )
    return violations


def _parse_workflow_job_timeouts(workflow_text: str) -> dict[str, int | None]:
    """Extract job IDs and their job-level timeout-minutes from workflow YAML (stdlib only)."""
    jobs: dict[str, int | None] = {}
    in_jobs = False
    job_indent: int | None = None
    prop_indent: int | None = None
    current_job: str | None = None
    block_scalar_parent_indent: int | None = None

    for raw_line in workflow_text.splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue

        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if block_scalar_parent_indent is not None:
            if indent > block_scalar_parent_indent:
                continue
            block_scalar_parent_indent = None

        if indent == 0:
            if re.match(r"^jobs:\s*(?:#.*)?$", stripped):
                in_jobs = True
                continue
            if in_jobs:
                break
            continue

        if not in_jobs:
            continue

        if job_indent is None:
            job_indent = indent

        if indent == job_indent:
            job_match = _JOB_KEY_RE.match(stripped)
            if job_match:
                current_job = job_match.group(1)
                jobs[current_job] = None
                prop_indent = None
            continue

        if current_job is None or indent < job_indent:
            continue

        if prop_indent is None:
            prop_indent = indent

        if indent == prop_indent:
            timeout_match = _TIMEOUT_MINUTES_RE.match(stripped)
            if timeout_match:
                jobs[current_job] = int(timeout_match.group(1))
            elif _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent
        elif _BLOCK_SCALAR_RE.search(stripped):
            block_scalar_parent_indent = indent

    return jobs


def _parse_reusable_workflow_caller_jobs(workflow_text: str) -> dict[str, str]:
    """Extract job IDs that call local reusable workflows (`uses: ./.github/workflows/...`)."""
    caller_jobs: dict[str, str] = {}
    in_jobs = False
    job_indent: int | None = None
    prop_indent: int | None = None
    current_job: str | None = None
    block_scalar_parent_indent: int | None = None

    for raw_line in workflow_text.splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue

        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if block_scalar_parent_indent is not None:
            if indent > block_scalar_parent_indent:
                continue
            block_scalar_parent_indent = None

        if indent == 0:
            if re.match(r"^jobs:\s*(?:#.*)?$", stripped):
                in_jobs = True
                continue
            if in_jobs:
                break
            continue

        if not in_jobs:
            continue

        if job_indent is None:
            job_indent = indent

        if indent == job_indent:
            job_match = _JOB_KEY_RE.match(stripped)
            if job_match:
                current_job = job_match.group(1)
                prop_indent = None
            continue

        if current_job is None or indent < job_indent:
            continue

        if prop_indent is None:
            prop_indent = indent

        if indent == prop_indent:
            uses_match = _REUSABLE_WORKFLOW_USES_RE.match(stripped)
            if uses_match:
                caller_jobs[current_job] = uses_match.group(1)
            elif _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent
        elif _BLOCK_SCALAR_RE.search(stripped):
            block_scalar_parent_indent = indent

    return caller_jobs


def _parse_workflow_write_permissions_and_checkouts(workflow_text: str) -> dict:
    """
    Parse top-level/job-level `contents: write` permissions and `actions/checkout`
    `persist-credentials` settings from workflow YAML using stdlib only.
    """
    top_level_contents_write = False
    jobs: dict[str, dict] = {}

    in_top_permissions = False
    in_jobs = False
    job_indent: int | None = None
    prop_indent: int | None = None
    current_job: str | None = None
    in_job_permissions = False
    in_steps = False
    step_item_indent: int | None = None
    in_checkout_step = False
    checkout_prop_indent: int | None = None
    in_checkout_with = False
    checkout_with_indent: int | None = None
    block_scalar_parent_indent: int | None = None

    for line_no, raw_line in enumerate(workflow_text.splitlines(), start=1):
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue

        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if block_scalar_parent_indent is not None:
            if indent > block_scalar_parent_indent:
                continue
            block_scalar_parent_indent = None

        if indent == 0:
            in_top_permissions = False
            if re.match(r"^permissions:\s*write-all\s*(?:#.*)?$", stripped):
                top_level_contents_write = True
                continue
            if re.match(r"^permissions:\s*(?:#.*)?$", stripped):
                in_top_permissions = True
                continue
            if re.match(r"^jobs:\s*(?:#.*)?$", stripped):
                in_jobs = True
                continue
            if in_jobs:
                break
            if _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent
            continue

        if in_top_permissions:
            if re.match(r"^contents:\s*write\s*(?:#.*)?$", stripped):
                top_level_contents_write = True
            continue

        if not in_jobs:
            if _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent
            continue

        if job_indent is None:
            job_indent = indent

        if indent == job_indent:
            job_match = _JOB_KEY_RE.match(stripped)
            if job_match:
                current_job = job_match.group(1)
                jobs[current_job] = {
                    "contents_write": False,
                    "checkouts": [],
                }
                prop_indent = None
                in_job_permissions = False
                in_steps = False
                step_item_indent = None
                in_checkout_step = False
                checkout_prop_indent = None
                in_checkout_with = False
                checkout_with_indent = None
            continue

        if current_job is None or indent < job_indent:
            continue

        if prop_indent is None:
            prop_indent = indent

        if indent == prop_indent:
            in_job_permissions = False
            in_steps = False
            step_item_indent = None
            in_checkout_step = False
            checkout_prop_indent = None
            in_checkout_with = False
            checkout_with_indent = None

            if re.match(r"^permissions:\s*write-all\s*(?:#.*)?$", stripped):
                jobs[current_job]["contents_write"] = True
            elif re.match(r"^permissions:\s*(?:#.*)?$", stripped):
                in_job_permissions = True
            elif re.match(r"^steps:\s*(?:#.*)?$", stripped):
                in_steps = True
            elif _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent
            continue

        if in_job_permissions:
            if re.match(r"^contents:\s*write\s*(?:#.*)?$", stripped):
                jobs[current_job]["contents_write"] = True
            continue

        if in_steps:
            if stripped.startswith("- ") and (
                step_item_indent is None or indent == step_item_indent
            ):
                step_item_indent = indent
                in_checkout_step = False
                checkout_prop_indent = None
                in_checkout_with = False
                checkout_with_indent = None

            if re.match(r"^(?:-\s*)?uses:\s*['\"]?actions/checkout@", stripped):
                jobs[current_job]["checkouts"].append([line_no, None])
                in_checkout_step = True
                checkout_prop_indent = indent + (2 if stripped.startswith("- ") else 0)
                in_checkout_with = False
                checkout_with_indent = None
            elif in_checkout_step:
                if (
                    checkout_prop_indent is not None
                    and indent <= checkout_prop_indent
                    and re.match(r"^with:\s*(?:#.*)?$", stripped)
                ):
                    in_checkout_with = True
                    checkout_with_indent = indent
                elif in_checkout_with:
                    if checkout_with_indent is not None and indent <= checkout_with_indent:
                        in_checkout_with = False
                    else:
                        persist_match = re.match(
                            r"^persist-credentials:\s*(true|false)\s*(?:#.*)?$",
                            stripped,
                            re.IGNORECASE,
                        )
                        if persist_match:
                            jobs[current_job]["checkouts"][-1][1] = (
                                persist_match.group(1).lower() == "true"
                            )

        if _BLOCK_SCALAR_RE.search(stripped):
            block_scalar_parent_indent = indent

    return {
        "top_level_contents_write": top_level_contents_write,
        "jobs": jobs,
    }


def _parse_workflow_upload_artifact_steps(workflow_text: str) -> list[dict[str, object]]:
    """Parse `actions/upload-artifact` steps and their `with:` parameters using stdlib only."""
    uploads: list[dict[str, object]] = []
    in_jobs = False
    job_indent: int | None = None
    current_job: str | None = None
    prop_indent: int | None = None
    in_steps = False
    step_item_indent: int | None = None
    in_upload_step = False
    upload_prop_indent: int | None = None
    in_upload_with = False
    upload_with_indent: int | None = None
    block_scalar_parent_indent: int | None = None

    for line_no, raw_line in enumerate(workflow_text.splitlines(), start=1):
        stripped = raw_line.strip()
        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if block_scalar_parent_indent is not None:
            if not stripped or indent > block_scalar_parent_indent:
                continue
            block_scalar_parent_indent = None

        if not stripped or stripped.startswith("#"):
            continue

        if indent == 0:
            if re.match(r"^jobs:\s*(?:#.*)?$", stripped):
                in_jobs = True
                job_indent = None
                current_job = None
            else:
                in_jobs = False
                current_job = None
                if _BLOCK_SCALAR_RE.search(stripped):
                    block_scalar_parent_indent = indent
            continue

        if not in_jobs:
            if _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent
            continue

        if job_indent is None:
            job_indent = indent

        if indent == job_indent:
            job_match = _JOB_KEY_RE.match(stripped)
            if job_match:
                current_job = job_match.group(1)
                prop_indent = None
                in_steps = False
                step_item_indent = None
                in_upload_step = False
                upload_prop_indent = None
                in_upload_with = False
                upload_with_indent = None
            continue

        if current_job is None or indent < job_indent:
            continue

        if prop_indent is None:
            prop_indent = indent

        if indent == prop_indent:
            in_steps = False
            step_item_indent = None
            in_upload_step = False
            upload_prop_indent = None
            in_upload_with = False
            upload_with_indent = None

            if re.match(r"^steps:\s*(?:#.*)?$", stripped):
                in_steps = True
            elif _BLOCK_SCALAR_RE.search(stripped):
                block_scalar_parent_indent = indent
            continue

        if in_steps:
            if stripped.startswith("- ") and (
                step_item_indent is None or indent == step_item_indent
            ):
                step_item_indent = indent
                in_upload_step = False
                upload_prop_indent = None
                in_upload_with = False
                upload_with_indent = None

            if re.match(r"^(?:-\s*)?uses:\s*['\"]?actions/upload-artifact@", stripped):
                uploads.append(
                    {
                        "job": current_job,
                        "line": line_no,
                        "name": None,
                        "retention_days": None,
                        "overwrite": None,
                    }
                )
                in_upload_step = True
                upload_prop_indent = indent + (2 if stripped.startswith("- ") else 0)
                in_upload_with = False
                upload_with_indent = None
            elif in_upload_step:
                if (
                    upload_prop_indent is not None
                    and indent <= upload_prop_indent
                    and re.match(r"^with:\s*(?:#.*)?$", stripped)
                ):
                    in_upload_with = True
                    upload_with_indent = indent
                elif in_upload_with:
                    if upload_with_indent is not None and indent <= upload_with_indent:
                        in_upload_with = False
                    else:
                        name_match = re.match(r"^name:\s*(.+)$", stripped)
                        if name_match:
                            uploads[-1]["name"] = _unquote_yaml_scalar(name_match.group(1))
                        else:
                            retention_match = re.match(r"^retention-days:\s*(.+)$", stripped)
                            if retention_match:
                                uploads[-1]["retention_days"] = _unquote_yaml_scalar(
                                    retention_match.group(1)
                                )
                            else:
                                overwrite_match = re.match(r"^overwrite:\s*(.+)$", stripped)
                                if overwrite_match:
                                    raw_overwrite = _unquote_yaml_scalar(
                                        overwrite_match.group(1)
                                    ).lower()
                                    if raw_overwrite == "true":
                                        uploads[-1]["overwrite"] = True
                                    elif raw_overwrite == "false":
                                        uploads[-1]["overwrite"] = False
                                    else:
                                        uploads[-1]["overwrite"] = raw_overwrite

        if _BLOCK_SCALAR_RE.search(stripped):
            block_scalar_parent_indent = indent

    return uploads


def _find_upload_artifact_safety_violations(workflow_name: str, workflow_text: str) -> list[str]:
    """Return violations for `actions/upload-artifact` steps missing retention or rerun safety."""
    violations: list[str] = []
    uploads = _parse_workflow_upload_artifact_steps(workflow_text)
    for upload in uploads:
        location = f"{workflow_name}:{upload['line']} (job {upload['job']})"
        retention_days = upload["retention_days"]
        if retention_days is None or not re.fullmatch(r"[1-9]\d*", str(retention_days)):
            violations.append(
                f"{location}: actions/upload-artifact must set a positive integer retention-days "
                f"(got {retention_days!r})"
            )
        name = upload["name"]
        has_run_attempt = isinstance(name, str) and "github.run_attempt" in name
        has_overwrite = upload["overwrite"] is True
        if not (has_overwrite or has_run_attempt):
            violations.append(
                f"{location}: actions/upload-artifact must set overwrite: true or include "
                f"github.run_attempt in name (got name={name!r}, overwrite={upload['overwrite']!r})"
            )
    return violations


def _strip_yaml_comment(value: str) -> str:
    """Strip an unquoted trailing YAML `#` comment from a scalar or flow value."""
    in_single = False
    in_double = False
    for idx, ch in enumerate(value):
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif ch == "#" and not in_single and not in_double:
            if idx == 0 or value[idx - 1].isspace():
                return value[:idx].strip()
    return value.strip()


def _unquote_yaml_scalar(value: str) -> str:
    """Return a YAML scalar with any trailing comment and surrounding quotes removed."""
    cleaned = _strip_yaml_comment(value)
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in {'"', "'"}:
        return cleaned[1:-1]
    return cleaned


def _parse_yaml_inline_list(value: str) -> list[str]:
    """Parse a simple inline YAML list such as `["minor", "patch"]`."""
    cleaned = _strip_yaml_comment(value)
    if not (cleaned.startswith("[") and cleaned.endswith("]")):
        return []
    inner = cleaned[1:-1].strip()
    if not inner:
        return []
    return [_unquote_yaml_scalar(part) for part in inner.split(",") if part.strip()]


def _normalize_sync_pathspec(pathspec: str) -> str:
    """Normalize GitHub Actions trigger globs (`dir/**`) and git pathspecs (`dir/`) for parity comparison."""
    normalized = pathspec.strip()
    if normalized.endswith("/**"):
        return normalized[:-2]
    return normalized


def _parse_pull_request_paths(workflow_text: str) -> list[str]:
    """Parse `on.pull_request.paths` entries from a GitHub Actions workflow using stdlib only."""
    lines = workflow_text.splitlines()
    in_on = False
    on_indent: int | None = None
    in_pr = False
    pr_indent: int | None = None
    in_paths = False
    paths_indent: int | None = None
    paths: list[str] = []

    for raw_line in lines:
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if not in_on:
            if indent == 0 and re.match(r"^on:\s*(?:#.*)?$", stripped):
                in_on = True
                on_indent = indent
            continue

        if indent <= (on_indent or 0):
            break

        if not in_pr:
            if re.match(r"^pull_request:\s*(?:#.*)?$", stripped):
                in_pr = True
                pr_indent = indent
            continue

        if indent <= (pr_indent or 0):
            break

        if not in_paths:
            inline_match = re.match(r"^paths:\s*(\[.*\])$", _strip_yaml_comment(stripped))
            if inline_match:
                return _parse_yaml_inline_list(inline_match.group(1))
            if re.match(r"^paths:\s*(?:#.*)?$", stripped):
                in_paths = True
                paths_indent = indent
            continue

        if indent <= (paths_indent or 0):
            break

        item_match = re.match(r"^-\s+(.+)$", stripped)
        if item_match:
            paths.append(_unquote_yaml_scalar(item_match.group(1)))

    return paths


def _parse_env_var_from_block(block_text: str, var_name: str, env_indent: int) -> str | None:
    """Parse an `env:` key value at the given indentation level (supports scalar and block scalar)."""
    lines = block_text.splitlines()
    in_env = False
    key_re = re.compile(rf"^{re.escape(var_name)}:\s*(.*)$")

    for idx, raw_line in enumerate(lines):
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if not in_env:
            if indent == env_indent and re.match(r"^env:\s*(?:#.*)?$", stripped):
                in_env = True
            continue

        if indent <= env_indent:
            in_env = False
            if indent == env_indent and re.match(r"^env:\s*(?:#.*)?$", stripped):
                in_env = True
            continue

        match = key_re.match(stripped)
        if not match:
            continue
        raw_val = _strip_yaml_comment(match.group(1))
        if raw_val in {"|", "|-", "|+", ">", ">-", ">+"}:
            collected: list[str] = []
            for next_line in lines[idx + 1 :]:
                next_stripped = next_line.strip()
                next_indent = len(next_line) - len(next_line.lstrip(" "))
                if next_stripped and next_indent <= indent:
                    break
                if next_stripped:
                    collected.append(next_stripped)
            return " ".join(collected)
        return _unquote_yaml_scalar(raw_val)

    return None


def _parse_sync_approved_overrides_pathspecs(workflow_text: str) -> dict[str, object]:
    """Parse pathspec configuration from `.github/workflows/sync_approved_overrides.yml` using stdlib only."""
    jobs = _parse_workflow_job_blocks(workflow_text)
    sync_job_block = jobs.get("sync-approved-overrides", "")
    jobs_idx = workflow_text.find("\njobs:\n")
    top_level_block = workflow_text[:jobs_idx] if jobs_idx != -1 else workflow_text

    pr_paths = _parse_pull_request_paths(top_level_block)

    # Prefer job-level env.SYNC_TRACKED_PATHS if present, otherwise workflow-level env.SYNC_TRACKED_PATHS
    env_raw = _parse_env_var_from_block(sync_job_block, "SYNC_TRACKED_PATHS", env_indent=4)
    if env_raw is None:
        env_raw = _parse_env_var_from_block(top_level_block, "SYNC_TRACKED_PATHS", env_indent=0)
    env_paths = env_raw.split() if env_raw else []

    steps = _parse_yaml_steps(sync_job_block)
    changes_step = ""
    fallback_step = ""
    prep_step = ""
    pr_step = ""
    for step in steps:
        if re.search(r"(?m)^\s+id:\s*changes\s*$", step):
            changes_step = step
        elif "if: steps.changes.outputs.has_changes == 'false'" in step:
            fallback_step = step
        elif "Prepare override PR body and clean non-override files" in step:
            prep_step = step
        elif "uses: ./.github/actions/sync-automation-pr" in step:
            pr_step = step

    changes_uses_env = bool(
        changes_step
        and re.search(r"git status --porcelain --", changes_step)
        and re.search(r"\$\{?SYNC_TRACKED_PATHS\}?", changes_step)
    )

    add_paths_raw: str | None = None
    add_paths_match = re.search(r"(?m)^\s+add-paths:\s*(.+)$", pr_step)
    if add_paths_match:
        add_paths_raw = _unquote_yaml_scalar(add_paths_match.group(1))
    add_paths_uses_env = bool(
        add_paths_raw and re.fullmatch(r"\$\{\{\s*env\.SYNC_TRACKED_PATHS\s*\}\}", add_paths_raw)
    )
    if add_paths_uses_env:
        add_paths_resolved = list(env_paths)
    elif add_paths_raw:
        add_paths_resolved = add_paths_raw.split()
    else:
        add_paths_resolved = []

    prep_has_adhoc_git_add = bool(re.search(r"(?m)^\s*git add\b", prep_step))

    dirty_ledger_match = re.search(
        r"git status --porcelain -- ['\"]?data/approved_\*_ledger\.json['\"]?",
        fallback_step,
    )
    mark_applied_match = re.search(
        r"--mark-(?:reviews-)?applied-from-manifest",
        fallback_step,
    )
    fallback_has_dirty_ledger_guard = bool(
        dirty_ledger_match
        and mark_applied_match
        and dirty_ledger_match.start() < mark_applied_match.start()
        and re.search(
            r"DIRTY_LEDGERS=[\s\S]*?if \[ -n \"\$DIRTY_LEDGERS\" \]; then[\s\S]*?exit 1[\s\S]*?fi",
            fallback_step,
        )
    )

    return {
        "pull_request_paths": pr_paths,
        "env_sync_tracked_paths": env_paths,
        "changes_step": changes_step,
        "changes_uses_env": changes_uses_env,
        "add_paths_raw": add_paths_raw,
        "add_paths_uses_env": add_paths_uses_env,
        "add_paths_resolved": add_paths_resolved,
        "prep_step": prep_step,
        "prep_has_adhoc_git_add": prep_has_adhoc_git_add,
        "fallback_step": fallback_step,
        "fallback_has_dirty_ledger_guard": fallback_has_dirty_ledger_guard,
    }


def _validate_sync_approved_overrides_pathspecs(
    workflow_text: str,
    required_ledger_paths: tuple[str, ...],
) -> dict[str, object]:
    """Validate cross-list pathspec parity and fail-closed ledger guards for sync_approved_overrides.yml."""
    parsed = _parse_sync_approved_overrides_pathspecs(workflow_text)
    pr_paths = parsed["pull_request_paths"]
    env_paths = parsed["env_sync_tracked_paths"]
    add_paths_resolved = parsed["add_paths_resolved"]

    if not pr_paths:
        raise AssertionError("sync_approved_overrides.yml on.pull_request.paths must be non-empty")
    if not env_paths:
        raise AssertionError(
            "sync_approved_overrides.yml must define a non-empty env.SYNC_TRACKED_PATHS"
        )
    if not parsed["changes_uses_env"]:
        raise AssertionError(
            "sync_approved_overrides.yml changes step must run git status --porcelain using SYNC_TRACKED_PATHS"
        )
    if not parsed["add_paths_uses_env"]:
        raise AssertionError(
            "sync_approved_overrides.yml sync-automation-pr step must pass add-paths: ${{ env.SYNC_TRACKED_PATHS }}"
        )
    if parsed["prep_has_adhoc_git_add"]:
        raise AssertionError(
            "sync_approved_overrides.yml PR preparation step must not contain ad-hoc git add commands"
        )
    if not parsed["fallback_has_dirty_ledger_guard"]:
        raise AssertionError(
            "sync_approved_overrides.yml has_changes == 'false' fallback step must fail closed on dirty data/approved_*_ledger.json before stamping Applied Date"
        )

    norm_pr = [_normalize_sync_pathspec(p) for p in pr_paths]
    norm_env = [_normalize_sync_pathspec(p) for p in env_paths]
    norm_add = [_normalize_sync_pathspec(p) for p in add_paths_resolved]
    if set(norm_pr) != set(norm_env):
        raise AssertionError(
            f"on.pull_request.paths ({norm_pr}) and env.SYNC_TRACKED_PATHS ({norm_env}) diverged"
        )
    if set(norm_add) != set(norm_env):
        raise AssertionError(
            f"sync-automation-pr add-paths ({norm_add}) and env.SYNC_TRACKED_PATHS ({norm_env}) diverged"
        )

    for ledger_rel_path in required_ledger_paths:
        if ledger_rel_path not in pr_paths:
            raise AssertionError(
                f"Required ledger path {ledger_rel_path!r} is missing from on.pull_request.paths: {pr_paths}"
            )
        if ledger_rel_path not in env_paths:
            raise AssertionError(
                f"Required ledger path {ledger_rel_path!r} is missing from env.SYNC_TRACKED_PATHS: {env_paths}"
            )
        if ledger_rel_path not in add_paths_resolved:
            raise AssertionError(
                f"Required ledger path {ledger_rel_path!r} is missing from sync-automation-pr add-paths: {add_paths_resolved}"
            )

    return parsed


def _parse_dependabot_config(config_text: str) -> dict:
    """Parse `.github/dependabot.yml` version and update entries using stdlib only."""
    version: int | None = None
    updates: list[dict] = []

    in_updates = False
    entry_indent: int | None = None
    prop_indent: int | None = None
    current_entry: dict | None = None
    current_section: str | None = None
    current_group: str | None = None
    group_indent: int | None = None
    current_group_field: str | None = None
    group_field_indent: int | None = None

    def _new_entry() -> dict:
        return {
            "package-ecosystem": None,
            "directory": None,
            "schedule": {},
            "open-pull-requests-limit": None,
            "labels": [],
            "groups": {},
            "commit-message": {},
        }

    def _handle_entry_property(key: str, raw_val: str) -> None:
        nonlocal current_section, current_group, group_indent
        nonlocal current_group_field, group_field_indent
        assert current_entry is not None
        current_section = None
        current_group = None
        group_indent = None
        current_group_field = None
        group_field_indent = None

        val = _strip_yaml_comment(raw_val)
        if key in {"package-ecosystem", "directory"}:
            current_entry[key] = _unquote_yaml_scalar(val)
        elif key == "open-pull-requests-limit":
            current_entry[key] = int(_unquote_yaml_scalar(val)) if val else None
        elif key == "labels":
            if val.startswith("["):
                current_entry["labels"].extend(_parse_yaml_inline_list(val))
            else:
                current_section = "labels"
        elif key in {"schedule", "groups", "commit-message"}:
            current_section = key

    for raw_line in config_text.splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue

        indent = len(raw_line) - len(raw_line.lstrip(" "))

        if indent == 0:
            in_updates = False
            if re.match(r"^updates:\s*(?:#.*)?$", stripped):
                in_updates = True
                continue
            ver_match = re.match(r"^version:\s*(\d+)\s*(?:#.*)?$", stripped)
            if ver_match:
                version = int(ver_match.group(1))
            continue

        if not in_updates:
            continue

        if stripped.startswith("- ") and (entry_indent is None or indent == entry_indent):
            entry_indent = indent
            prop_indent = indent + 2
            current_entry = _new_entry()
            updates.append(current_entry)
            rest = stripped[2:].strip()
            if ":" in rest:
                key, raw_val = rest.split(":", 1)
                _handle_entry_property(key.strip(), raw_val)
            continue

        if current_entry is None or prop_indent is None:
            continue

        if indent == prop_indent and ":" in stripped and not stripped.startswith("- "):
            key, raw_val = stripped.split(":", 1)
            _handle_entry_property(key.strip(), raw_val)
            continue

        if indent <= prop_indent:
            continue

        if current_section == "schedule" and ":" in stripped:
            key, raw_val = stripped.split(":", 1)
            current_entry["schedule"][key.strip()] = _unquote_yaml_scalar(raw_val)
        elif current_section == "commit-message" and ":" in stripped:
            key, raw_val = stripped.split(":", 1)
            current_entry["commit-message"][key.strip()] = _unquote_yaml_scalar(raw_val)
        elif current_section == "labels" and stripped.startswith("- "):
            current_entry["labels"].append(_unquote_yaml_scalar(stripped[2:]))
        elif current_section == "groups":
            if group_indent is None and not stripped.startswith("- ") and ":" in stripped:
                group_indent = indent
            if group_indent is not None and indent == group_indent and ":" in stripped:
                group_name = stripped.split(":", 1)[0].strip()
                current_group = _unquote_yaml_scalar(group_name)
                current_entry["groups"][current_group] = {
                    "patterns": [],
                    "update-types": [],
                }
                current_group_field = None
                group_field_indent = None
            elif current_group is not None:
                if (
                    not stripped.startswith("- ")
                    and ":" in stripped
                    and (group_field_indent is None or indent == group_field_indent)
                ):
                    group_field_indent = indent
                    field_key, raw_val = stripped.split(":", 1)
                    field_key = field_key.strip()
                    current_group_field = field_key
                    val = _strip_yaml_comment(raw_val)
                    if val.startswith("["):
                        current_entry["groups"][current_group].setdefault(field_key, []).extend(
                            _parse_yaml_inline_list(val)
                        )
                        current_group_field = None
                elif stripped.startswith("- ") and current_group_field is not None:
                    current_entry["groups"][current_group].setdefault(
                        current_group_field, []
                    ).append(_unquote_yaml_scalar(stripped[2:]))

    return {
        "version": version,
        "updates": updates,
    }


def _extract_pre_commit_repo_rev(pre_commit_text: str, repo_url: str) -> str | None:
    match = re.search(
        rf"(?m)^[ \t]*-[ \t]*repo:[ \t]*[\"']?{re.escape(repo_url)}[\"']?[ \t]*(?:#.*)?\n"
        r"(?:^(?![ \t]*-[ \t]*repo:)(?:[ \t]+[^\n]*)?\n)*?"
        r"^[ \t]+rev:[ \t]*[\"']?([^\s\"'#]+)[\"']?[ \t]*(?:#.*)?$",
        pre_commit_text,
    )
    if not match:
        return None
    version = match.group(1).removeprefix("v")
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        return None
    return version


def _extract_heredoc_python_script(job_block: str, step_id: str) -> str | None:
    step_match = re.search(
        rf"(?m)^[ \t]+id:[ \t]*{re.escape(step_id)}[ \t]*\n"
        r"(?P<body>(?:^(?![ \t]*-[ \t]*name:).*\n)*)",
        job_block,
    )
    if not step_match:
        return None
    script_match = re.search(
        r"(?m)^[ \t]+python\s+-\s+<<'PY'\n(?P<code>[\s\S]*?)^[ \t]+PY[ \t]*$",
        step_match.group("body"),
    )
    if not script_match:
        return None
    return textwrap.dedent(script_match.group("code"))


def _validate_lint_pre_commit_version_parity(lint_text: str, pre_commit_text: str) -> list[str]:
    violations: list[str] = []

    ruff_pre_commit_ver = _extract_pre_commit_repo_rev(
        pre_commit_text, "https://github.com/astral-sh/ruff-pre-commit"
    )
    if not ruff_pre_commit_ver:
        violations.append(
            ".pre-commit-config.yaml must pin astral-sh/ruff-pre-commit to a semantic version rev"
        )

    actionlint_pre_commit_ver = _extract_pre_commit_repo_rev(
        pre_commit_text, "https://github.com/rhysd/actionlint"
    )
    if not actionlint_pre_commit_ver:
        violations.append(
            ".pre-commit-config.yaml must pin rhysd/actionlint to a semantic version rev"
        )

    lint_blocks = _parse_workflow_job_blocks(lint_text)
    python_block = lint_blocks.get("python", "")
    hygiene_block = lint_blocks.get("repo-hygiene", "")

    if re.search(r"ruff==\d+\.\d+\.\d+", python_block):
        violations.append(
            "lint.yml python job must not hardcode ruff==X.Y.Z; derive ruff_version from .pre-commit-config.yaml"
        )
    if re.search(
        r"pip-ruff-\$\{\{\s*hashFiles\('\.python-version'\)\s*\}\}-\d+\.\d+\.\d+", python_block
    ):
        violations.append(
            "lint.yml python job pip cache key must not hardcode a Ruff version literal"
        )

    ruff_step_match = re.search(
        r"(?m)^[ \t]+id:[ \t]*([A-Za-z0-9_-]+)[ \t]*\n"
        r"(?:^(?![ \t]*-[ \t]*name:).*\n)*?"
        r".*astral-sh/ruff-pre-commit[\s\S]*?ruff_version=",
        python_block,
    )
    if not ruff_step_match:
        violations.append(
            "lint.yml python job must resolve astral-sh/ruff-pre-commit from .pre-commit-config.yaml and export ruff_version"
        )
    else:
        ruff_step_id = ruff_step_match.group(1)
        ruff_output_expr = f"${{{{ steps.{ruff_step_id}.outputs.ruff_version }}}}"
        expected_cache_key = (
            "key: ${{ runner.os }}-pip-ruff-${{ hashFiles('.python-version') }}-"
            f"{ruff_output_expr}"
        )
        if expected_cache_key not in python_block:
            violations.append(
                f"lint.yml python job pr-safe-cache key must include {ruff_output_expr}"
            )
        if not re.search(
            rf"(?m)^\s+RUFF_VERSION:\s*{re.escape(ruff_output_expr)}\s*$",
            python_block,
        ):
            violations.append(
                f"lint.yml python job must pass RUFF_VERSION: {ruff_output_expr} through step env:"
            )
        if (
            'python -m pip install --disable-pip-version-check "ruff==${RUFF_VERSION}"'
            not in python_block
        ):
            violations.append(
                'lint.yml python job must install Ruff via python -m pip install --disable-pip-version-check "ruff==${RUFF_VERSION}"'
            )
        if re.search(
            rf"(?m)^\s*run:.*{re.escape(ruff_output_expr)}",
            python_block,
        ):
            violations.append(
                "lint.yml python job must not interpolate ruff_version output directly into run:"
            )

    if re.search(r"(?m)^\s+ACTIONLINT_VERSION:\s*['\"]?\d+\.\d+\.\d+['\"]?\s*$", hygiene_block):
        violations.append(
            "lint.yml repo-hygiene job must not hardcode ACTIONLINT_VERSION; derive actionlint_version from .pre-commit-config.yaml"
        )

    actionlint_step_match = re.search(
        r"(?m)^[ \t]+id:[ \t]*([A-Za-z0-9_-]+)[ \t]*\n"
        r"(?:^(?![ \t]*-[ \t]*name:).*\n)*?"
        r".*rhysd/actionlint[\s\S]*?actionlint_version=",
        hygiene_block,
    )
    if not actionlint_step_match:
        violations.append(
            "lint.yml repo-hygiene job must resolve rhysd/actionlint from .pre-commit-config.yaml and export actionlint_version"
        )
    else:
        actionlint_step_id = actionlint_step_match.group(1)
        actionlint_output_expr = f"${{{{ steps.{actionlint_step_id}.outputs.actionlint_version }}}}"
        if not re.search(
            rf"(?m)^\s+ACTIONLINT_VERSION:\s*{re.escape(actionlint_output_expr)}\s*$",
            hygiene_block,
        ):
            violations.append(
                f"lint.yml repo-hygiene job must pass ACTIONLINT_VERSION: {actionlint_output_expr} through step env:"
            )
        if re.search(
            rf"(?m)^\s*run:.*{re.escape(actionlint_output_expr)}",
            hygiene_block,
        ):
            violations.append(
                "lint.yml repo-hygiene job must not interpolate actionlint_version output directly into run:"
            )

    if not re.search(r"(?m)^\s+ACTIONLINT_SHA256:\s*'[0-9a-f]{64}'\s*$", hygiene_block):
        violations.append(
            "lint.yml repo-hygiene job must retain a 64-hex-character ACTIONLINT_SHA256 digest"
        )
    if "sha256sum -c -" not in hygiene_block:
        violations.append(
            "lint.yml repo-hygiene job must retain sha256sum -c - tarball verification for actionlint"
        )

    return violations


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
                    else:
                        dotted_match = _PY_DOTTED_TEST_RE.fullmatch(arg)
                        if dotted_match:
                            mod_name, cls_name = dotted_match.group(1), dotted_match.group(2)
                            rel = f"tests/{mod_name}.py"
                            referenced_files.add(rel)
                            target = REPO_ROOT / rel
                            self.assertTrue(
                                target.is_file(),
                                f"Stage {stage_name!r} references missing test module: {arg}",
                            )
                            if cls_name:
                                _extract_target_optional_imports(target, cls_name)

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

    def test_proactive_ai_fact_check_decoupled_into_daily_workflow(self):
        deploy_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")
        self.assertNotIn(
            "proactive_ai_fact_check",
            deploy_text,
            "deploy.yml must not run proactive_ai_fact_check on push/deploy",
        )
        self.assertNotIn(
            "GEMINI_API_KEY",
            deploy_text,
            "deploy.yml must not trigger Gemini API calls on push to main",
        )
        # Blocking deterministic gates remain intact in deploy.yml
        self.assertIn("  verify_daily_puzzles:", deploy_text)
        self.assertIn("  verify_puzzle_integrity:", deploy_text)

        self.assertTrue(
            DAILY_PUZZLE_AI_AUDIT_WORKFLOW_PATH.is_file(),
            ".github/workflows/daily_puzzle_ai_audit.yml must exist",
        )
        audit_text = DAILY_PUZZLE_AI_AUDIT_WORKFLOW_PATH.read_text(encoding="utf-8")
        self.assertNotIn("\n  push:", audit_text)
        self.assertIn("schedule:", audit_text)
        self.assertRegex(audit_text, r"cron:\s*['\"][^'\"]+['\"]")
        self.assertIn("workflow_dispatch:", audit_text)
        self.assertIn("offsets:", audit_text)
        self.assertRegex(audit_text, r"default:\s*['\"]1-3['\"]")
        self.assertIn("concurrency:", audit_text)
        self.assertIn("cancel-in-progress: false", audit_text)
        self.assertIn(
            'python scripts/verify_daily_puzzles.py --offsets "${OFFSETS}" --no-fix --report-sheet',
            audit_text,
        )
        self.assertNotIn("--fail-on-ai-outage", audit_text)
        self.assertIn("--summarize-audit-reports", audit_text)
        self.assertIn("GITHUB_STEP_SUMMARY", audit_text)
        self.assertIn("name: puzzle-audit-reports", audit_text)
        self.assertNotIn("continue-on-error: true", audit_text)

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
        synthetic_stages = {
            "compile_and_stage": (
                Check(
                    name="Synthetic Node check",
                    runtime="node",
                    args=("tests/test_example.js",),
                ),
            ),
        }
        with (
            mock.patch.dict("scripts.verify_ci.STAGES", synthetic_stages, clear=True),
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
        synthetic_node_check = Check(
            name="Synthetic Node check",
            runtime="node",
            args=("tests/test_example.js",),
        )
        self.assertEqual(
            build_command(synthetic_node_check, node_executable="/custom/node"),
            ["/custom/node", "tests/test_example.js"],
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
            "cancel-in-progress: ${{ github.event_name == 'pull_request' || github.event_name == 'push' }}",
            ci_text,
        )
        self.assertIn("github.run_id", ci_text)
        self.assertNotIn("paths:", ci_text)
        self.assertNotIn("paths-ignore:", ci_text)
        self.assertIn("npm run test:js", ci_text)
        self.assertIn("npm run build:css", ci_text)
        self.assertIn("uses: ./.github/actions/setup-video-engine", ci_text)
        self.assertNotIn("npx tsc --noEmit", ci_text)

        video_engine_action = (ACTIONS_DIR / "setup-video-engine" / "action.yml").read_text(
            encoding="utf-8"
        )
        self.assertIn("npm run build", video_engine_action)

        lint_text = LINT_WORKFLOW_PATH.read_text(encoding="utf-8")
        self.assertIn("npm --prefix video_engine run typecheck", lint_text)

    def test_all_python_tests_covered_by_deploy_or_ci_workflow(self):
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        deploy_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")

        ci_targets = _extract_python_test_targets(ci_text)
        ci_referenced: set[str] = set()
        for test_file, cls_name in ci_targets:
            rel_path = str(test_file.relative_to(REPO_ROOT))
            self.assertTrue(
                test_file.is_file(),
                f".github/workflows/ci.yml references missing test file: {rel_path}",
            )
            if cls_name:
                _extract_target_optional_imports(test_file, cls_name)
            ci_referenced.add(rel_path)

        deploy_targets: list[tuple[Path, str | None]] = _extract_python_test_targets(deploy_text)
        for checks in STAGES.values():
            for check in checks:
                for arg in check.args:
                    deploy_targets.extend(_extract_python_test_targets(arg))
        deploy_referenced = {
            str(test_file.relative_to(REPO_ROOT)) for test_file, _ in deploy_targets
        }

        covered = ci_referenced | deploy_referenced
        all_py_tests = {f"tests/{p.name}" for p in (REPO_ROOT / "tests").glob("test_*.py")}
        uncovered = sorted(all_py_tests - covered)
        self.assertEqual(
            uncovered,
            [],
            f"Python test files not covered by deploy.yml or ci.yml: {uncovered}",
        )

        ci_by_file: dict[str, set[str | None]] = {}
        for test_file, cls_name in ci_targets:
            ci_by_file.setdefault(str(test_file.relative_to(REPO_ROOT)), set()).add(cls_name)
        deploy_by_file: dict[str, set[str | None]] = {}
        for test_file, cls_name in deploy_targets:
            deploy_by_file.setdefault(str(test_file.relative_to(REPO_ROOT)), set()).add(cls_name)

        allowed_dual_gate_overlap: frozenset[str] = frozenset(
            {
                "tests/test_pwa_manifest_and_metadata.py",
                "tests/test_spanish_localization.py",
                "tests/test_stage_hosting_dist.py",
                "tests/test_seo_robots_sitemap.py",
            }
        )
        overlap: list[str] = []
        for rel_path in sorted(set(ci_by_file) & set(deploy_by_file)):
            if rel_path in allowed_dual_gate_overlap:
                continue
            ci_classes = ci_by_file[rel_path]
            deploy_classes = deploy_by_file[rel_path]
            if None in ci_classes or None in deploy_classes:
                overlap.append(rel_path)
            else:
                for shared_cls in sorted(ci_classes & deploy_classes):
                    overlap.append(f"{rel_path}::{shared_cls}")
        self.assertEqual(
            overlap,
            [],
            f"Python test targets duplicated across both ci.yml and deploy.yml: {overlap}",
        )

        # Reject intra-workflow duplicate Python test targets across jobs in ci.yml
        ci_blocks = _parse_workflow_job_blocks(ci_text)
        ci_job_by_file: dict[str, list[tuple[str, set[str | None]]]] = {}
        intra_ci_overlap: list[str] = []
        for job_id, block in ci_blocks.items():
            job_targets = _extract_python_test_targets(block)
            by_file: dict[str, set[str | None]] = {}
            for test_file, cls_name in job_targets:
                by_file.setdefault(str(test_file.relative_to(REPO_ROOT)), set()).add(cls_name)
            for rel_path, classes in sorted(by_file.items()):
                if None in classes and len(classes) > 1:
                    intra_ci_overlap.append(f"{rel_path} (file + class in {job_id})")
                ci_job_by_file.setdefault(rel_path, []).append((job_id, classes))

        for rel_path, job_entries in sorted(ci_job_by_file.items()):
            if len(job_entries) < 2:
                continue
            for idx, (job_a, classes_a) in enumerate(job_entries):
                for job_b, classes_b in job_entries[idx + 1 :]:
                    if None in classes_a or None in classes_b:
                        intra_ci_overlap.append(f"{rel_path} ({job_a} & {job_b})")
                    else:
                        for shared_cls in sorted(classes_a & classes_b):
                            intra_ci_overlap.append(f"{rel_path}::{shared_cls} ({job_a} & {job_b})")
        self.assertEqual(
            intra_ci_overlap,
            [],
            f"Python test targets duplicated across jobs inside ci.yml: {intra_ci_overlap}",
        )

    def test_pwa_manifests_and_offline_pages_parity_run_in_ci_stdlib_tests(self):
        ci_blocks = _parse_workflow_job_blocks(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))
        stdlib_block = ci_blocks["python-stdlib-tests"]
        stdlib_targets = {
            (str(test_file.relative_to(REPO_ROOT)), cls_name)
            for test_file, cls_name in _extract_python_test_targets(stdlib_block)
        }
        for rel_path in (
            "tests/test_offline_pages_parity.py",
            "tests/test_pwa_manifest_and_metadata.py",
            "tests/test_pwa_manifests.py",
        ):
            self.assertIn(
                (rel_path, None),
                stdlib_targets,
                f"{rel_path} must remain wired in python-stdlib-tests in .github/workflows/ci.yml",
            )

    def test_localization_staging_and_seo_suites_promoted_to_pr_ci(self):
        ci_blocks = _parse_workflow_job_blocks(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))
        self.assertIn("localization-staging-seo-tests", ci_blocks)
        job_block = ci_blocks["localization-staging-seo-tests"]
        self.assertIn(
            "actions/setup-node@",
            job_block,
            "localization-staging-seo-tests must set up Node.js for i18n dictionary checks",
        )
        self.assertIn(
            "fetch_daily.py --max-back-days 7",
            job_block,
            "localization-staging-seo-tests must compile daily puzzles before staging checks",
        )
        job_targets = {
            (str(test_file.relative_to(REPO_ROOT)), cls_name)
            for test_file, cls_name in _extract_python_test_targets(job_block)
        }
        for expected in (
            ("tests/test_spanish_localization.py", None),
            ("tests/test_pt_br_localization.py", None),
            ("tests/test_stage_hosting_dist.py", None),
            ("tests/test_seo_robots_sitemap.py", "TestSeoRobotsAndSitemap"),
        ):
            self.assertIn(
                expected,
                job_targets,
                f"{expected} must be wired in localization-staging-seo-tests in .github/workflows/ci.yml",
            )
        ci_gate_block = ci_blocks["ci-gate"]
        self.assertIn("localization-staging-seo-tests", ci_gate_block)
        self.assertIn("needs.localization-staging-seo-tests.result != 'success'", ci_gate_block)

    def test_video_engine_build_enables_pip_cache_and_daily_shorts_aligns_caches(self):
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        video_start = ci_text.index("  video-engine-build:")
        video_end = ci_text.index("  python-pipeline-tests:", video_start)
        video_block = ci_text[video_start:video_end]

        self.assertIn("name: Video Engine TypeScript & Remotion Build", video_block)
        self.assertNotIn("cache: 'pip'", video_block)
        self.assertIn("uses: ./.github/actions/pr-safe-cache", video_block)
        self.assertIn("path: ~/.cache/pip", video_block)
        self.assertIn(
            "key: ${{ runner.os }}-pip-video-engine-${{ hashFiles('.python-version') }}-${{ steps.video-pip-pins.outputs.pins }}",
            video_block,
        )
        self.assertIn(
            "pip install --disable-pip-version-check -c requirements.txt numpy Pillow",
            video_block,
        )
        self.assertNotIn("--no-cache-dir", video_block)
        self.assertNotIn("npx tsc --noEmit", video_block)
        self.assertNotIn("uses: ./.github/actions/setup-ffmpeg", video_block)
        self.assertIn("uses: ./.github/actions/setup-video-engine", video_block)
        self.assertIn("build: 'true'", video_block)

        pipeline_start = ci_text.index("  python-pipeline-tests:")
        pipeline_end = ci_text.index("  playwright-e2e-shard:", pipeline_start)
        pipeline_block = ci_text[pipeline_start:pipeline_end]
        self.assertIn("uses: ./.github/actions/setup-ffmpeg", pipeline_block)

        ffmpeg_action = (ACTIONS_DIR / "setup-ffmpeg" / "action.yml").read_text(encoding="utf-8")
        self.assertIn("uses: ./.github/actions/pr-safe-cache", ffmpeg_action)
        self.assertNotIn("uses: actions/cache@", ffmpeg_action)
        self.assertIn("runner.os", ffmpeg_action)
        self.assertIn("runner.arch", ffmpeg_action)
        self.assertIn("sha256sum -c", ffmpeg_action)
        self.assertIn("GITHUB_PATH", ffmpeg_action)
        self.assertIn("ffmpeg -version", ffmpeg_action)
        self.assertIn("ffprobe -version", ffmpeg_action)
        self.assertNotIn("apt-get", ffmpeg_action)

        video_engine_action = (ACTIONS_DIR / "setup-video-engine" / "action.yml").read_text(
            encoding="utf-8"
        )
        self.assertIn("npm ci --no-audit --no-fund", video_engine_action)
        self.assertIn("ln -sfn ../../assets public/assets", video_engine_action)
        self.assertIn("ln -sfn ../../data public/data", video_engine_action)
        self.assertIn("npm run build", video_engine_action)

        playwright_action = (ACTIONS_DIR / "setup-playwright-chromium" / "action.yml").read_text(
            encoding="utf-8"
        )
        self.assertIn(
            "uses: ./.github/actions/pr-safe-cache",
            playwright_action,
            "setup-playwright-chromium must delegate caching to ./.github/actions/pr-safe-cache",
        )
        self.assertNotIn(
            "uses: actions/cache@",
            playwright_action,
            "setup-playwright-chromium must not invoke actions/cache directly",
        )
        self.assertIn(
            "key: ${{ runner.os }}-playwright-chromium-${{ steps.playwright-version.outputs.version }}",
            playwright_action,
            "setup-playwright-chromium must use the versioned Chromium cache key",
        )
        self.assertIn(
            "${{ runner.os }}-playwright-chromium-\n",
            playwright_action,
            "setup-playwright-chromium must define prefix restore-keys",
        )

        pipeline_action_path = ACTIONS_DIR / "setup-python-pipeline" / "action.yml"
        self.assertTrue(
            pipeline_action_path.is_file(),
            ".github/actions/setup-python-pipeline/action.yml must exist",
        )
        pipeline_action = pipeline_action_path.read_text(encoding="utf-8")
        self.assertRegex(
            pipeline_action,
            r"uses:\s*actions/setup-python@[0-9a-f]{40}\s+#\s*v7\.1\.0",
            "setup-python-pipeline must pin actions/setup-python to a 40-char SHA (v7.1.0)",
        )
        self.assertRegex(
            pipeline_action,
            r"python-version-file:\s*['\"]?\.python-version['\"]?",
            "setup-python-pipeline must configure python-version-file: '.python-version'",
        )
        self.assertIn(
            "grep -ivE '^(playwright|greenlet)==' requirements.txt > \"$PIPELINE_REQS\"",
            pipeline_action,
            "setup-python-pipeline must filter playwright/greenlet out of requirements.txt",
        )
        self.assertIn(
            "uses: ./.github/actions/pr-safe-cache",
            pipeline_action,
            "setup-python-pipeline must delegate ~/.cache/pip caching to ./.github/actions/pr-safe-cache",
        )
        self.assertNotIn(
            "uses: actions/cache@",
            pipeline_action,
            "setup-python-pipeline must not invoke actions/cache directly",
        )
        self.assertIn("path: ~/.cache/pip", pipeline_action)
        self.assertIn(
            "key: ${{ runner.os }}-pip-pipeline-${{ hashFiles('.python-version') }}-${{ steps.pipeline-reqs.outputs.sha }}",
            pipeline_action,
            "setup-python-pipeline must preserve the pip-pipeline cache key format",
        )
        self.assertIn(
            "${{ runner.os }}-pip-pipeline-${{ hashFiles('.python-version') }}-\n",
            pipeline_action,
            "setup-python-pipeline must define the python-version prefix restore-key",
        )
        self.assertIn(
            "${{ runner.os }}-pip-pipeline-\n",
            pipeline_action,
            "setup-python-pipeline must define the fallback pip-pipeline prefix restore-key",
        )
        for expected_token in (
            "install:",
            "default: 'true'",
            "requirements-path:",
            "requirements-sha:",
            "shell: bash",
            'pip install --disable-pip-version-check -r "$PIPELINE_REQS"',
        ):
            self.assertIn(
                expected_token,
                pipeline_action,
                f"setup-python-pipeline must declare {expected_token!r}",
            )

        self.assertIn(
            "uses: ./.github/actions/setup-python-pipeline",
            pipeline_block,
            "ci.yml python-pipeline-tests must invoke ./.github/actions/setup-python-pipeline",
        )
        self.assertNotIn(
            "requirements-pipeline.txt",
            pipeline_block,
            "ci.yml python-pipeline-tests must not inline requirements-pipeline.txt filtering",
        )
        self.assertNotIn(
            "-pip-pipeline-",
            pipeline_block,
            "ci.yml python-pipeline-tests must not inline pip-pipeline cache configuration",
        )

        self.assertTrue(
            DAILY_SHORTS_WORKFLOW_PATH.is_file(),
            ".github/workflows/daily_shorts_reels.yml must exist",
        )
        daily_text = DAILY_SHORTS_WORKFLOW_PATH.read_text(encoding="utf-8")
        self.assertNotIn("cache: 'pip'", daily_text)
        self.assertNotIn("cache-dependency-path: 'requirements.txt'", daily_text)
        self.assertIn("uses: ./.github/actions/setup-python-pipeline", daily_text)
        self.assertIn("install: 'false'", daily_text)
        self.assertLess(
            daily_text.index("uses: ./.github/actions/setup-python-pipeline"),
            daily_text.index("id: resolve-slot"),
            "daily_shorts_reels.yml must run setup-python-pipeline (install: 'false') before resolve-slot",
        )
        self.assertLess(
            daily_text.index("id: resolve-slot"),
            daily_text.index('pip install --disable-pip-version-check -r "$PIPELINE_REQS"'),
            "daily_shorts_reels.yml must run resolve-slot before pip install",
        )
        self.assertIn(
            "pip install --disable-pip-version-check --no-cache-dir -c requirements.txt playwright",
            daily_text,
            "daily_shorts_reels.yml must install constrained playwright using -c requirements.txt",
        )
        self.assertIn("uses: ./.github/actions/setup-ffmpeg", daily_text)
        self.assertIn("uses: ./.github/actions/setup-playwright-chromium", daily_text)
        self.assertIn("uses: ./.github/actions/setup-video-engine", daily_text)
        self.assertNotIn("ln -sf ", daily_text)

        for scheduled_path in (
            AUTO_REPLY_WORKFLOW_PATH,
            WEEKLY_FIXTURES_SYNC_WORKFLOW_PATH,
            FETCH_FOOTBALLER_BROLL_WORKFLOW_PATH,
            DAILY_SHORTS_WORKFLOW_PATH,
        ):
            sched_text = scheduled_path.read_text(encoding="utf-8")
            self.assertNotIn(
                "cache: 'pip'",
                sched_text,
                f"{scheduled_path.name} must not use broad cache: 'pip'",
            )
            self.assertNotIn(
                "cache-dependency-path: 'requirements.txt'",
                sched_text,
                f"{scheduled_path.name} must not cache pip on full requirements.txt",
            )
            self.assertIn(
                "uses: ./.github/actions/setup-python-pipeline",
                sched_text,
                f"{scheduled_path.name} must invoke ./.github/actions/setup-python-pipeline",
            )
            self.assertNotIn(
                "requirements-pipeline.txt",
                sched_text,
                f"{scheduled_path.name} must not inline requirements-pipeline.txt filtering",
            )
            self.assertNotIn(
                "-pip-pipeline-",
                sched_text,
                f"{scheduled_path.name} must not inline pip-pipeline cache configuration",
            )

    def test_dependency_tier_parity_for_playwright_and_pillow_tests(self):
        ci_blocks = _parse_workflow_job_blocks(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))
        deploy_blocks = _parse_workflow_job_blocks(DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8"))

        job_targets: dict[str, list[tuple[Path, str | None]]] = {}
        for job_id, block in ci_blocks.items():
            targets = _extract_python_test_targets(block)
            if targets:
                job_targets[job_id] = targets

        for stage_name, checks in STAGES.items():
            stage_targets: list[tuple[Path, str | None]] = []
            for check in checks:
                for arg in check.args:
                    stage_targets.extend(_extract_python_test_targets(arg))
            if stage_targets:
                job_targets[stage_name] = stage_targets

        if "detect_changes" in deploy_blocks:
            detect_targets = _extract_python_test_targets(deploy_blocks["detect_changes"])
            if detect_targets:
                job_targets["detect_changes"] = detect_targets

        violations = _validate_dependency_tier_assignments(job_targets)
        self.assertEqual(
            violations,
            [],
            "Dependency-tier parity violations detected:\n" + "\n".join(violations),
        )

        # Also verify every Playwright and Pillow test class/script on disk is executed
        # by a job that actually installs its dependency.
        playwright_covered = set(job_targets.get("playwright-e2e-shard", []))
        pillow_covered = set(job_targets.get("python-pipeline-tests", [])) | set(
            job_targets.get("video-engine-build", [])
        )

        missing_playwright: list[str] = []
        missing_pillow: list[str] = []

        for test_file in sorted((REPO_ROOT / "tests").glob("test_*.py")):
            tree = ast.parse(test_file.read_text(encoding="utf-8"), filename=str(test_file))
            test_classes = [
                stmt.name
                for stmt in tree.body
                if isinstance(stmt, ast.ClassDef)
                and any(
                    (isinstance(base, ast.Attribute) and base.attr == "TestCase")
                    or (isinstance(base, ast.Name) and base.id == "TestCase")
                    for base in stmt.bases
                )
            ]
            rel = test_file.relative_to(REPO_ROOT)

            if not test_classes:
                pkgs = _extract_target_optional_imports(test_file, None)
                if "playwright" in pkgs and (test_file, None) not in playwright_covered:
                    missing_playwright.append(str(rel))
                if "PIL" in pkgs and (test_file, None) not in pillow_covered:
                    missing_pillow.append(str(rel))
                continue

            for cls_name in test_classes:
                pkgs = _extract_target_optional_imports(test_file, cls_name)
                if "playwright" in pkgs:
                    if (test_file, None) not in playwright_covered and (
                        test_file,
                        cls_name,
                    ) not in playwright_covered:
                        missing_playwright.append(f"{rel}::{cls_name}")
                if "PIL" in pkgs:
                    if (test_file, None) not in pillow_covered and (
                        test_file,
                        cls_name,
                    ) not in pillow_covered:
                        missing_pillow.append(f"{rel}::{cls_name}")

        self.assertEqual(
            missing_playwright,
            [],
            f"Playwright tests not executed in playwright-e2e-shard: {missing_playwright}",
        )
        self.assertEqual(
            missing_pillow,
            [],
            f"Pillow tests not executed in python-pipeline-tests or video-engine-build: {missing_pillow}",
        )

    def test_dependency_tier_parity_rejects_misassigned_playwright_and_pillow_tests(self):
        misassigned = {
            "python-stdlib-tests": [
                (REPO_ROOT / "tests/test_contrast_accessibility.py", None),
                (REPO_ROOT / "tests/test_seo_robots_sitemap.py", "TestSocialSharePngHelper"),
            ],
            "compile_and_stage": [
                (REPO_ROOT / "tests/test_content_hubs_and_guides.py", None),
                (REPO_ROOT / "tests/test_seo_robots_sitemap.py", None),
            ],
        }
        violations = _validate_dependency_tier_assignments(misassigned)
        self.assertEqual(len(violations), 4, f"Expected 4 violations, got: {violations}")
        joined = "\n".join(violations)
        self.assertIn("test_contrast_accessibility.py", joined)
        self.assertIn("playwright-e2e-shard", joined)
        self.assertIn("test_seo_robots_sitemap.py", joined)
        self.assertIn("python-pipeline-tests or video-engine-build", joined)
        self.assertIn("test_content_hubs_and_guides.py", joined)

    def test_zero_skip_enforcement_and_pinned_axe_core(self):
        workflow_files = sorted(
            p for p in WORKFLOWS_DIR.iterdir() if p.is_file() and p.suffix in {".yml", ".yaml"}
        )
        self.assertGreater(len(workflow_files), 0, "No workflow files found in .github/workflows/")
        workflow_texts = {
            f".github/workflows/{p.name}": p.read_text(encoding="utf-8") for p in workflow_files
        }

        violations = _find_zero_skip_enforcement_violations(workflow_texts, STAGES)
        self.assertEqual(
            violations,
            [],
            "Zero-skip enforcement violations detected:\n" + "\n".join(violations),
        )

        ci_blocks = _parse_workflow_job_blocks(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))
        for job_id in (
            "python-stdlib-tests",
            "localization-staging-seo-tests",
            "python-pipeline-tests",
            "video-engine-build",
            "playwright-e2e-shard",
        ):
            self.assertIn(
                "scripts/run_unittest.py --fail-on-skip",
                ci_blocks[job_id],
                f"{job_id} must enforce zero skips via scripts/run_unittest.py --fail-on-skip",
            )
            self.assertNotRegex(
                ci_blocks[job_id],
                _RAW_UNITTEST_RE,
                f"{job_id} must not invoke raw '-m unittest'",
            )

        deploy_blocks = _parse_workflow_job_blocks(DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8"))
        self.assertIn(
            "scripts/run_unittest.py --fail-on-skip",
            deploy_blocks["detect_changes"],
            "detect_changes must enforce zero skips via scripts/run_unittest.py --fail-on-skip",
        )
        self.assertNotRegex(
            deploy_blocks["detect_changes"],
            _RAW_UNITTEST_RE,
            "detect_changes must not invoke raw '-m unittest'",
        )

        weekly_workflow_path = WORKFLOWS_DIR / "weekly_fixtures_sync.yml"
        weekly_blocks = _parse_workflow_job_blocks(weekly_workflow_path.read_text(encoding="utf-8"))
        self.assertIn(
            "scripts/run_unittest.py --fail-on-skip",
            weekly_blocks["sync-fixtures-and-ledger"],
            "sync-fixtures-and-ledger must enforce zero skips via scripts/run_unittest.py --fail-on-skip",
        )
        self.assertNotRegex(
            weekly_blocks["sync-fixtures-and-ledger"],
            _RAW_UNITTEST_RE,
            "sync-fixtures-and-ledger must not invoke raw '-m unittest'",
        )

        self.assertNotIn(
            "npm ci",
            ci_blocks["playwright-e2e-shard"],
            "playwright-e2e-shard must install only pinned axe-core instead of running full root npm ci",
        )
        self.assertNotIn(
            "cache: 'npm'",
            ci_blocks["playwright-e2e-shard"],
            "playwright-e2e-shard must not enable broad cache: 'npm'",
        )
        self.assertIn(
            "axe-core@${AXE_VERSION}",
            ci_blocks["playwright-e2e-shard"],
            "playwright-e2e-shard must install only the pinned axe-core package from package.json",
        )
        self.assertIn(
            "if: ${{ matrix.needs_axe }}",
            ci_blocks["playwright-e2e-shard"],
            "playwright-e2e-shard must gate Node.js / pinned axe-core setup on matrix.needs_axe",
        )
        self.assertIn(
            "AXE_CORE_PATH",
            ci_blocks["playwright-e2e-shard"],
            "playwright-e2e-shard must expose AXE_CORE_PATH for axe-core contrast tests",
        )
        self.assertRegex(
            ci_blocks["playwright-e2e-shard"],
            r'(?s)NEEDS_AXE:\s*\$\{\{\s*matrix\.needs_axe\s*\}\}.*if\s+\[\s*"\$NEEDS_AXE"\s*=\s*"true"\s*\];\s*then\s+export\s+AXE_CORE_PATH=',
            "playwright-e2e-shard must only export AXE_CORE_PATH when matrix.needs_axe is true",
        )

        # All stages in scripts/verify_ci.py that run unittest targets must enforce --fail-on-skip
        for stage_name in ("compile_and_stage", "verify_puzzle_integrity"):
            unittest_checks = [
                check
                for check in STAGES[stage_name]
                if check.runtime == "python" and _extract_python_test_targets(" ".join(check.args))
            ]
            self.assertGreater(
                len(unittest_checks),
                0,
                f"Expected unittest checks in STAGES[{stage_name!r}]",
            )
            for check in unittest_checks:
                self.assertEqual(check.args[0], "scripts/run_unittest.py")
                self.assertIn("--fail-on-skip", check.args)

        # Synthetic regression checks: verify raw -m unittest and missing --fail-on-skip are rejected
        synthetic_workflow = (
            "jobs:\n"
            "  raw-unittest-job:\n"
            "    runs-on: ubuntu-latest\n"
            "    steps:\n"
            "      - run: python3 -m unittest tests/test_ci_parity.py\n"
            "  missing-flag-job:\n"
            "    runs-on: ubuntu-latest\n"
            "    steps:\n"
            "      - run: python3 scripts/run_unittest.py tests/test_ci_parity.py\n"
        )
        synthetic_stages: dict[str, tuple[Check, ...]] = {
            "synthetic_stage": (
                Check(
                    name="Raw unittest check",
                    runtime="python",
                    args=("-m", "unittest", "tests/test_ci_parity.py"),
                ),
                Check(
                    name="Missing fail-on-skip check",
                    runtime="python",
                    args=("scripts/run_unittest.py", "tests/test_ci_parity.py"),
                ),
            )
        }
        synthetic_violations = _find_zero_skip_enforcement_violations(
            {".github/workflows/synthetic.yml": synthetic_workflow},
            synthetic_stages,
        )
        joined_synthetic = "\n".join(synthetic_violations)
        self.assertIn("raw '-m unittest'", joined_synthetic)
        self.assertIn("without --fail-on-skip", joined_synthetic)
        self.assertIn("synthetic_stage", joined_synthetic)
        self.assertIn("Missing fail-on-skip check", joined_synthetic)

        # package.json must pin axe-core to an exact version (no ^ or ~)
        pkg = json.loads(PACKAGE_JSON_PATH.read_text(encoding="utf-8"))
        dev_deps = pkg.get("devDependencies", {})
        self.assertIn("axe-core", dev_deps, "package.json must pin axe-core in devDependencies")
        self.assertRegex(
            dev_deps["axe-core"],
            r"^\d+\.\d+\.\d+$",
            f"axe-core must be pinned to an exact version, got {dev_deps['axe-core']!r}",
        )

        # Verify scripts/run_unittest.py helper behavior
        self.assertEqual(normalize_target("tests/test_ci_parity.py"), "tests.test_ci_parity")
        self.assertEqual(
            normalize_target("tests.test_seo_robots_sitemap.TestSeoRobotsAndSitemap"),
            "tests.test_seo_robots_sitemap.TestSeoRobotsAndSitemap",
        )
        self.assertFalse(should_fail_on_skip(env={}))
        self.assertTrue(should_fail_on_skip(env={"CI": "true"}))
        self.assertTrue(should_fail_on_skip(env={"FAIL_ON_SKIP": "1"}))
        self.assertFalse(should_fail_on_skip(env={"CI": "true", "FAIL_ON_SKIP": "0"}))
        self.assertTrue(should_fail_on_skip(cli_fail_on_skip=True, env={}))
        self.assertFalse(should_fail_on_skip(cli_allow_skip=True, env={"CI": "true"}))

        # Run a synthetic skipped test case through run_targets
        class _SyntheticSkipCase(unittest.TestCase):
            def test_skipped(self):
                self.skipTest("intentional synthetic skip")

        fake_suite = unittest.TestSuite([_SyntheticSkipCase("test_skipped")])
        buf_fail = io.StringIO()
        buf_allow = io.StringIO()
        with mock.patch("unittest.TestLoader.loadTestsFromName", return_value=fake_suite):
            rc_fail = run_targets(["tests.fake"], fail_on_skip=True, verbosity=0, stream=buf_fail)
            rc_allow = run_targets(
                ["tests.fake"], fail_on_skip=False, verbosity=0, stream=buf_allow
            )
        self.assertEqual(rc_fail, 1)
        self.assertIn("unexpectedly skipped", buf_fail.getvalue())
        self.assertEqual(rc_allow, 0)

    def test_workflow_action_pins_use_node24_and_match_across_workflows(self):
        workflow_files = sorted(
            p for p in WORKFLOWS_DIR.iterdir() if p.is_file() and p.suffix in {".yml", ".yaml"}
        )
        self.assertGreater(len(workflow_files), 0, "No workflow files found in .github/workflows/")

        action_files = sorted(
            p
            for p in ACTIONS_DIR.glob("*/action.y*ml")
            if p.is_file() and p.suffix in {".yml", ".yaml"}
        )
        self.assertGreaterEqual(
            len(action_files),
            5,
            "Expected at least 5 local composite actions in .github/actions/*/action.yml",
        )

        seen_pins, violations = _validate_workflow_action_pins([*workflow_files, *action_files])
        self.assertEqual(violations, [], "\n".join(violations))
        self.assertGreater(
            len(seen_pins), 0, "Expected at least one remote action pin in workflows"
        )
        self.assertIn(
            "FirebaseExtended/action-hosting-deploy",
            seen_pins,
            "Expected third-party remote action 'FirebaseExtended/action-hosting-deploy' to be validated",
        )
        third_party_actions = [a for a in seen_pins if not a.startswith("actions/")]
        self.assertGreater(
            len(third_party_actions),
            0,
            "Expected at least one non-actions/* remote action to be validated",
        )

    def test_workflow_action_pin_validator_enforces_third_party_pins(self):
        sha_a = "29553fc0f0df023a63adbadd02d89f8e4011932a"
        sha_b = "1111111111111111111111111111111111111111"

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_root = Path(tmpdir)

            # 1. Mutable third-party tags and unpinned docker:// references must fail.
            unpinned_wf = tmp_root / "unpinned.yml"
            unpinned_wf.write_text(
                textwrap.dedent(
                    """\
                    name: Unpinned
                    jobs:
                      deploy:
                        runs-on: ubuntu-latest
                        steps:
                          - uses: FirebaseExtended/action-hosting-deploy@v0
                          - uses: cloudflare/wrangler-action@v3 # v3.0.0
                          - uses: docker://alpine:3.20 # v3.20.0
                    """
                ),
                encoding="utf-8",
            )
            _, unpinned_violations = _validate_workflow_action_pins(
                [unpinned_wf], repo_root=tmp_root
            )
            joined_unpinned = "\n".join(unpinned_violations)
            self.assertEqual(len(unpinned_violations), 3, joined_unpinned)
            self.assertIn("FirebaseExtended/action-hosting-deploy@v0", joined_unpinned)
            self.assertIn("cloudflare/wrangler-action@v3", joined_unpinned)
            self.assertIn("docker://alpine:3.20", joined_unpinned)

            # 2. Missing # vX.Y.Z version comment on a SHA-pinned third-party action must fail.
            no_comment_wf = tmp_root / "no_comment.yml"
            no_comment_wf.write_text(
                textwrap.dedent(
                    f"""\
                    name: Missing Version Comment
                    jobs:
                      deploy:
                        runs-on: ubuntu-latest
                        steps:
                          - uses: FirebaseExtended/action-hosting-deploy@{sha_a}
                    """
                ),
                encoding="utf-8",
            )
            _, no_comment_violations = _validate_workflow_action_pins(
                [no_comment_wf], repo_root=tmp_root
            )
            self.assertEqual(len(no_comment_violations), 1, "\n".join(no_comment_violations))
            self.assertIn("version comment", no_comment_violations[0])

            # 3. Mismatched SHAs for the same third-party action across two workflows must fail.
            wf_one = tmp_root / "wf_one.yml"
            wf_two = tmp_root / "wf_two.yml"
            wf_one.write_text(
                textwrap.dedent(
                    f"""\
                    name: One
                    jobs:
                      deploy:
                        runs-on: ubuntu-latest
                        steps:
                          - uses: FirebaseExtended/action-hosting-deploy@{sha_a} # v0.12.0
                    """
                ),
                encoding="utf-8",
            )
            wf_two.write_text(
                textwrap.dedent(
                    f"""\
                    name: Two
                    jobs:
                      deploy:
                        runs-on: ubuntu-latest
                        steps:
                          - uses: FirebaseExtended/action-hosting-deploy@{sha_b} # v0.12.0
                    """
                ),
                encoding="utf-8",
            )
            _, mismatch_violations = _validate_workflow_action_pins(
                [wf_one, wf_two], repo_root=tmp_root
            )
            self.assertEqual(len(mismatch_violations), 1, "\n".join(mismatch_violations))
            self.assertIn("mismatched pins", mismatch_violations[0])
            self.assertIn("FirebaseExtended/action-hosting-deploy", mismatch_violations[0])

            # 4. Valid SHA-pinned third-party action, local ./ references, comments, and run: blocks pass.
            valid_wf = tmp_root / "valid.yml"
            valid_wf.write_text(
                textwrap.dedent(
                    f"""\
                    name: Valid
                    jobs:
                      call_reusable:
                        uses: ./.github/workflows/ci.yml
                      deploy:
                        runs-on: ubuntu-latest
                        steps:
                          # uses: unpinned/commented-out@v1
                          - uses: ./.github/actions/setup-node-cached
                          - name: Script mentioning uses
                            run: |
                              echo "example"
                              uses: unpinned/inside-run-block@v1
                          - uses: FirebaseExtended/action-hosting-deploy@{sha_a} # v0.12.0
                    """
                ),
                encoding="utf-8",
            )
            valid_pins, valid_violations = _validate_workflow_action_pins(
                [valid_wf], repo_root=tmp_root
            )
            self.assertEqual(valid_violations, [], "\n".join(valid_violations))
            self.assertEqual(
                list(valid_pins.keys()),
                ["FirebaseExtended/action-hosting-deploy"],
            )

    def test_all_workflows_define_job_timeouts(self):
        workflow_files = sorted(
            p for p in WORKFLOWS_DIR.iterdir() if p.is_file() and p.suffix in {".yml", ".yaml"}
        )
        self.assertGreater(len(workflow_files), 0, "No workflow files found in .github/workflows/")

        for workflow_path in workflow_files:
            workflow_text = workflow_path.read_text(encoding="utf-8")
            jobs = _parse_workflow_job_timeouts(workflow_text)
            reusable_callers = _parse_reusable_workflow_caller_jobs(workflow_text)
            self.assertGreater(
                len(jobs),
                0,
                f".github/workflows/{workflow_path.name} must define at least one job",
            )
            for job_id, timeout_minutes in jobs.items():
                if job_id in reusable_callers:
                    self.assertIsNone(
                        timeout_minutes,
                        (
                            f".github/workflows/{workflow_path.name} reusable workflow caller job "
                            f"{job_id!r} cannot set job-level timeout-minutes"
                        ),
                    )
                    called_rel = reusable_callers[job_id].removeprefix("./")
                    self.assertTrue(
                        (REPO_ROOT / called_rel).is_file(),
                        (
                            f".github/workflows/{workflow_path.name} job {job_id!r} references "
                            f"missing reusable workflow {reusable_callers[job_id]!r}"
                        ),
                    )
                    continue
                self.assertIsNotNone(
                    timeout_minutes,
                    (
                        f".github/workflows/{workflow_path.name} job {job_id!r} "
                        "must define timeout-minutes"
                    ),
                )
                assert timeout_minutes is not None
                self.assertGreater(
                    timeout_minutes,
                    0,
                    (
                        f".github/workflows/{workflow_path.name} job {job_id!r} "
                        "must define a positive timeout-minutes value"
                    ),
                )

    def test_workflow_job_timeout_parser_ignores_steps_and_comments(self):
        sample_workflow = """
name: Sample

on:
  workflow_dispatch:

jobs:
  reusable_gate:
    uses: ./.github/workflows/ci.yml

  # Job with valid timeout and inline comment
  with_timeout:
    runs-on: ubuntu-latest
    if: >-
      github.event_name == 'workflow_dispatch'
    timeout-minutes: 10 # fast job
    steps:
      - name: Run check
        run: |
          echo "timeout-minutes: 99"
          echo "uses: ./.github/workflows/fake.yml"

  missing_job_timeout:
    runs-on: ubuntu-latest
    steps:
      - name: Step timeout does not satisfy job timeout
        timeout-minutes: 5
        run: echo ok
"""
        self.assertEqual(
            _parse_workflow_job_timeouts(sample_workflow),
            {"reusable_gate": None, "with_timeout": 10, "missing_job_timeout": None},
        )
        self.assertEqual(
            _parse_reusable_workflow_caller_jobs(sample_workflow),
            {"reusable_gate": "./.github/workflows/ci.yml"},
        )

    def test_lint_workflow_defines_jobs_manual_trigger_and_pip_cache(self):
        self.assertTrue(
            LINT_WORKFLOW_PATH.is_file(),
            ".github/workflows/lint.yml must exist",
        )
        lint_text = LINT_WORKFLOW_PATH.read_text(encoding="utf-8")
        jobs = _parse_workflow_job_timeouts(lint_text)
        self.assertEqual(
            tuple(jobs.keys()),
            EXPECTED_LINT_JOBS,
            f".github/workflows/lint.yml must define jobs {EXPECTED_LINT_JOBS!r}",
        )
        for job_id in EXPECTED_LINT_JOBS:
            expected_timeout = 5 if job_id == "lint-gate" else 10
            self.assertEqual(
                jobs[job_id],
                expected_timeout,
                f".github/workflows/lint.yml job {job_id!r} must set timeout-minutes: {expected_timeout}",
            )
        self.assertIn("  workflow_dispatch:", lint_text)
        self.assertNotIn("cache: 'pip'", lint_text)
        self.assertNotIn("cache-dependency-path: '.github/workflows/lint.yml'", lint_text)

        lint_blocks = _parse_workflow_job_blocks(lint_text)
        python_block = lint_blocks["python"]
        self.assertIsNone(
            re.search(r"ruff==(\d+\.\d+\.\d+)", python_block),
            "lint.yml python job must derive ruff version from .pre-commit-config.yaml instead of hardcoding ruff==X.Y.Z",
        )
        self.assertIn("uses: ./.github/actions/pr-safe-cache", python_block)
        self.assertIn("path: ~/.cache/pip", python_block)
        self.assertIn(
            "key: ${{ runner.os }}-pip-ruff-${{ hashFiles('.python-version') }}-${{ steps.ruff-version.outputs.ruff_version }}",
            python_block,
        )
        self.assertIn(
            "RUFF_VERSION: ${{ steps.ruff-version.outputs.ruff_version }}",
            python_block,
        )
        self.assertIn(
            'python -m pip install --disable-pip-version-check "ruff==${RUFF_VERSION}"',
            python_block,
        )

        hygiene_block = lint_blocks["repo-hygiene"]
        self.assertRegex(
            hygiene_block,
            r"(?m)^\s*run:\s*actionlint\s*$",
            "repo-hygiene job must invoke bare `actionlint` so both .yml and .yaml workflows are validated",
        )
        self.assertNotIn(
            "actionlint .github/workflows/*.yml",
            hygiene_block,
            "repo-hygiene job must not restrict actionlint to *.yml only",
        )
        self.assertIn("git ls-files '*.command' '*.sh'", hygiene_block)
        self.assertIn("bash -n", hygiene_block)
        self.assertNotRegex(
            hygiene_block,
            r"(?m)^\s*shellcheck\s+",
            "repo-hygiene job must run pinned shellcheck via pre-commit instead of system shellcheck",
        )
        self.assertNotIn(
            "python3 scripts/lint_composite_actions.py",
            hygiene_block,
            "lint.yml repo-hygiene job must run lint-composite-actions via pre-commit instead of unpinned python3 scripts/lint_composite_actions.py",
        )
        self.assertIn("sha256sum -c -", hygiene_block)
        self.assertIn("uses: ./.github/actions/pr-safe-cache", hygiene_block)
        self.assertIn("path: ~/.cache/pip", hygiene_block)
        self.assertIn("path: ~/.cache/pre-commit", hygiene_block)
        self.assertIn(
            "hashFiles('.python-version', '.pre-commit-config.yaml')",
            hygiene_block,
        )
        pre_commit_ver_match = re.search(r"pre-commit==(\d+\.\d+\.\d+)", hygiene_block)
        self.assertIsNotNone(
            pre_commit_ver_match, "lint.yml repo-hygiene job must pin pre-commit==X.Y.Z"
        )
        assert pre_commit_ver_match is not None
        self.assertIn(
            f"key: ${{{{ runner.os }}}}-pip-pre-commit-${{{{ hashFiles('.python-version') }}}}-{pre_commit_ver_match.group(1)}",
            hygiene_block,
        )
        self.assertIn("--all-files", hygiene_block)
        pre_commit_loop_match = re.search(
            r"for hook in (?P<hooks>[\s\S]*?);\s*do\s+pre-commit run \"\$hook\" --all-files",
            hygiene_block,
        )
        self.assertIsNotNone(
            pre_commit_loop_match,
            'repo-hygiene job must iterate over hooks with pre-commit run "$hook" --all-files',
        )
        assert pre_commit_loop_match is not None
        pre_commit_hooks_in_ci = {
            token
            for token in pre_commit_loop_match.group("hooks").replace("\\", " ").split()
            if token
        }
        for hook_id in (
            "check-yaml",
            "check-json",
            "check-ast",
            "check-merge-conflict",
            "trailing-whitespace",
            "end-of-file-fixer",
            "shellcheck",
            "lint-composite-actions",
        ):
            self.assertIn(
                hook_id,
                pre_commit_hooks_in_ci,
                f"repo-hygiene job must run pre-commit hook {hook_id!r} via pre-commit",
            )
        self.assertNotIn("continue-on-error: true", hygiene_block)

        prettier_ignore_lines = [
            line.strip()
            for line in PRETTIER_IGNORE_PATH.read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.lstrip().startswith("#")
        ]
        self.assertNotIn(
            "*.css",
            prettier_ignore_lines,
            ".prettierignore must not globally ignore *.css",
        )
        self.assertIn(
            "*.min.css",
            prettier_ignore_lines,
            ".prettierignore must ignore minified *.min.css assets",
        )
        self.assertIn(
            "games/footy-ui.css",
            prettier_ignore_lines,
            ".prettierignore must ignore generated games/footy-ui.css",
        )

        pre_commit_text = PRE_COMMIT_CONFIG_PATH.read_text(encoding="utf-8")
        self.assertIn("actionlint", pre_commit_text)
        self.assertIn(
            r"games/footy-ui\.css$",
            pre_commit_text,
            ".pre-commit-config.yaml must exclude generated games/footy-ui.css",
        )
        self.assertIn(
            "games/chunks/",
            pre_commit_text,
            ".pre-commit-config.yaml must exclude generated games/chunks/ ESM chunks",
        )
        self.assertRegex(
            pre_commit_text,
            r"- id: trailing-whitespace\n\s+files: .*css.*command",
            "trailing-whitespace pre-commit hook must cover .css and .command files",
        )
        self.assertRegex(
            pre_commit_text,
            r"- id: end-of-file-fixer\n\s+files: .*css.*command",
            "end-of-file-fixer pre-commit hook must cover .css and .command files",
        )
        self.assertRegex(
            pre_commit_text,
            r"- id: prettier(?:(?!- id:)[\s\S])*?types_or:\s*\[[^\]]*\bcss\b[^\]]*\]",
            "prettier pre-commit hook must include css in types_or",
        )
        self.assertRegex(
            pre_commit_text,
            r"- id: prettier(?:(?!- id:)[\s\S])*?types_or:\s*\[[^\]]*\bjson\b[^\]]*\]",
            "prettier pre-commit hook must include json in types_or",
        )
        self.assertRegex(
            pre_commit_text,
            r"- id: shellcheck\n\s+files: \\.\(sh\|command\)\$",
            "shellcheck pre-commit hook must target .sh and .command files",
        )
        self.assertRegex(
            pre_commit_text,
            r"entry:\s*bash -n[\s\S]*?files:\s*\\.\(sh\|command\)\$",
            "pre-commit config must include a bash -n hook targeting .sh and .command files",
        )
        shellcheck_py_rev_match = re.search(
            r"repo:\s*https://github\.com/shellcheck-py/shellcheck-py\n\s+rev:\s*v(\d+\.\d+\.\d+\.\d+)",
            pre_commit_text,
        )
        self.assertIsNotNone(
            shellcheck_py_rev_match,
            ".pre-commit-config.yaml must pin shellcheck-py/shellcheck-py rev: vX.Y.Z.W",
        )
        assert shellcheck_py_rev_match is not None
        shellcheck_py_ver = shellcheck_py_rev_match.group(1)
        self.assertRegex(
            pre_commit_text,
            r"- id: lint-composite-actions\n"
            r"\s+name: [^\n]+\n"
            r"\s+entry: python scripts/lint_composite_actions\.py\n"
            r"\s+language: python\n"
            rf"\s+additional_dependencies: \[shellcheck-py=={re.escape(shellcheck_py_ver)}\]\n"
            r"\s+files: \^\\\.github/actions/\.\+/action\\\.ya\?ml\$",
            "pre-commit config must run lint-composite-actions in a Python env with pinned shellcheck-py matching shellcheck-py/shellcheck-py rev",
        )
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        self.assertIn(
            "pre-commit run lint-composite-actions --all-files",
            agents_text,
            "AGENTS.md must document pre-commit run lint-composite-actions --all-files in Verification Commands",
        )
        self.assertIn(
            "python3 scripts/lint_composite_actions.py",
            agents_text,
            "AGENTS.md must document python3 scripts/lint_composite_actions.py in Verification Commands",
        )
        self.assertNotIn(
            "deploy|daily_shorts_reels|auto_reply_comments",
            pre_commit_text,
            ".pre-commit-config.yaml must not exclude workflow files from end-of-file-fixer",
        )
        self.assertRegex(
            pre_commit_text,
            r"- id: eslint\n\s+name: eslint\n\s+entry: npx eslint --max-warnings=0 --no-warn-ignored\n"
            r"\s+language: system\n\s+types_or: \[javascript, jsx, ts, tsx\]\n"
            r"\s+exclude: \^games/\(footy-ui\|footy-shell\)\\\.js\$",
            "eslint pre-commit hook must enforce --max-warnings=0 --no-warn-ignored and exclude generated bundles",
        )

        pkg = json.loads(PACKAGE_JSON_PATH.read_text(encoding="utf-8"))
        scripts = pkg.get("scripts", {})
        lint_js_script = scripts.get("lint:js", "")
        self.assertIn(
            "--max-warnings=0",
            lint_js_script,
            "package.json scripts['lint:js'] must pass --max-warnings=0 to eslint",
        )

        check_hygiene_script = scripts.get("check:hygiene", "")
        self.assertIn(
            "actionlint",
            check_hygiene_script,
            "package.json scripts['check:hygiene'] must run actionlint",
        )
        self.assertIn(
            "bash -n",
            check_hygiene_script,
            "package.json scripts['check:hygiene'] must run bash -n on tracked shell scripts",
        )
        hygiene_loop_match = re.search(
            r"for hook in (?P<hooks>[^;]+);\s*do\s+pre-commit run \"\$hook\" --all-files \|\| exit 1;\s*done",
            check_hygiene_script,
        )
        self.assertIsNotNone(
            hygiene_loop_match,
            "package.json scripts['check:hygiene'] must loop over hooks with pre-commit run \"$hook\" --all-files || exit 1",
        )
        assert hygiene_loop_match is not None
        hygiene_hooks_in_pkg = {
            token for token in hygiene_loop_match.group("hooks").split() if token
        }
        self.assertEqual(
            hygiene_hooks_in_pkg,
            pre_commit_hooks_in_ci,
            "package.json scripts['check:hygiene'] pre-commit hooks must match .github/workflows/lint.yml repo-hygiene hooks",
        )

        check_all_script = scripts.get("check:all", "")
        self.assertIn(
            "npm run check:hygiene",
            check_all_script,
            "package.json scripts['check:all'] must invoke npm run check:hygiene",
        )

        hygiene_doc_match = re.search(
            r"(?m)^\|\s*`npm run check:hygiene`\s*\|[^\n]+$",
            agents_text,
        )
        self.assertIsNotNone(
            hygiene_doc_match,
            "AGENTS.md must document npm run check:hygiene in Verification Commands",
        )
        assert hygiene_doc_match is not None
        hygiene_doc_row = hygiene_doc_match.group(0)
        self.assertIn("actionlint", hygiene_doc_row)
        self.assertIn("bash -n", hygiene_doc_row)
        for hook_id in sorted(pre_commit_hooks_in_ci):
            self.assertIn(
                hook_id,
                hygiene_doc_row,
                f"AGENTS.md npm run check:hygiene row must document pre-commit hook {hook_id!r}",
            )

        eslint_config_text = ESLINT_CONFIG_PATH.read_text(encoding="utf-8")
        self.assertRegex(
            eslint_config_text,
            r"linterOptions:\s*\{\s*reportUnusedDisableDirectives:\s*['\"]error['\"]",
            "eslint.config.mjs must set linterOptions.reportUnusedDisableDirectives to 'error'",
        )

    def test_ci_workflow_python_jobs_use_python_version_file(self):
        ci_lines = CI_WORKFLOW_PATH.read_text(encoding="utf-8").splitlines()
        setup_python_indices = [
            idx
            for idx, line in enumerate(ci_lines)
            if re.search(r"uses:\s*['\"]?actions/setup-python@", line)
        ]
        self.assertGreaterEqual(
            len(setup_python_indices),
            3,
            "Expected at least 3 direct actions/setup-python steps in .github/workflows/ci.yml",
        )
        self.assertIn(
            "uses: ./.github/actions/setup-python-pipeline",
            "\n".join(ci_lines),
            "Expected .github/workflows/ci.yml to invoke ./.github/actions/setup-python-pipeline",
        )
        pipeline_action_text = (ACTIONS_DIR / "setup-python-pipeline" / "action.yml").read_text(
            encoding="utf-8"
        )
        self.assertIsNone(
            re.search(r"(?m)^\s*python-version\s*:", pipeline_action_text),
            ".github/actions/setup-python-pipeline/action.yml must use python-version-file: '.python-version', "
            "not hardcoded python-version",
        )
        self.assertRegex(
            pipeline_action_text,
            r"python-version-file:\s*['\"]?\.python-version['\"]?",
            ".github/actions/setup-python-pipeline/action.yml must specify python-version-file: '.python-version'",
        )

        # Ensure no step in ci.yml hardcodes python-version:
        for line_no, line in enumerate(ci_lines, start=1):
            self.assertIsNone(
                re.match(r"^\s*python-version\s*:", line),
                f".github/workflows/ci.yml:{line_no} must use python-version-file: '.python-version', "
                f"not hardcoded python-version",
            )

        for start_idx in setup_python_indices:
            step_indent = len(ci_lines[start_idx]) - len(ci_lines[start_idx].lstrip())
            block_lines = [ci_lines[start_idx]]
            for next_line in ci_lines[start_idx + 1 :]:
                stripped = next_line.lstrip()
                if stripped and not stripped.startswith("#"):
                    indent = len(next_line) - len(stripped)
                    if indent < step_indent or (
                        indent == step_indent and stripped.startswith("- ")
                    ):
                        break
                block_lines.append(next_line)
            block_text = "\n".join(block_lines)
            self.assertRegex(
                block_text,
                r"python-version-file:\s*['\"]?\.python-version['\"]?",
                f"actions/setup-python at .github/workflows/ci.yml:{start_idx + 1} "
                f"must specify python-version-file: '.python-version'",
            )

    def test_ci_workflow_pip_installs_are_pinned_to_requirements_txt(self):
        def normalize_pkg(name: str) -> str:
            return re.sub(r"[-_.]+", "-", name).lower()

        req_in_pkgs = {
            normalize_pkg(line.split("#", 1)[0].strip().split("[", 1)[0])
            for line in REQUIREMENTS_IN_PATH.read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.lstrip().startswith("#")
        }
        for required_direct in ("flask", "numpy", "pillow", "playwright"):
            self.assertIn(
                required_direct,
                req_in_pkgs,
                f"requirements.in must list direct dependency {required_direct!r}",
            )
        self.assertNotIn(
            "kagglehub",
            req_in_pkgs,
            "requirements.in must not list unused dependency 'kagglehub'",
        )

        pinned_pkgs: set[str] = set()
        for line in REQUIREMENTS_TXT_PATH.read_text(encoding="utf-8").splitlines():
            match = re.match(r"^([A-Za-z0-9_.-]+)==", line.strip())
            if match:
                pinned_pkgs.add(normalize_pkg(match.group(1)))

        for required_pinned in ("flask", "numpy", "pillow", "playwright"):
            self.assertIn(
                required_pinned,
                pinned_pkgs,
                f"requirements.txt must pin {required_pinned!r}",
            )
        self.assertNotIn(
            "kagglehub",
            pinned_pkgs,
            "requirements.txt must not pin unused dependency 'kagglehub'",
        )

        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        pip_cmd_re = re.compile(r"(?:^|[;&|]\s*)(?:python3?\s+-m\s+)?pip\s+install\s+(.+)$")
        pip_commands: list[tuple[int, str]] = []
        for line_no, raw_line in enumerate(ci_text.splitlines(), start=1):
            stripped = raw_line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            match = pip_cmd_re.search(stripped)
            if match:
                pip_commands.append((line_no, match.group(1)))

        self.assertGreater(
            len(pip_commands),
            0,
            "Expected at least one pip install command in .github/workflows/ci.yml",
        )

        # Reject unpinned `pip install --upgrade pip` / `-U pip` across all workflows
        workflow_files = sorted(
            p for p in WORKFLOWS_DIR.iterdir() if p.is_file() and p.suffix in {".yml", ".yaml"}
        )
        pip_upgrade_re = re.compile(r"\bpip\s+install\b[^\n]*(?:--upgrade|-U)\s+pip\b")
        for wf_path in workflow_files:
            wf_text = wf_path.read_text(encoding="utf-8")
            self.assertNotRegex(
                wf_text,
                pip_upgrade_re,
                f".github/workflows/{wf_path.name} must not run unpinned `pip install --upgrade pip`",
            )

        ci_blocks = _parse_workflow_job_blocks(ci_text)
        pipeline_job_block = ci_blocks["python-pipeline-tests"]
        pipeline_action_text = (ACTIONS_DIR / "setup-python-pipeline" / "action.yml").read_text(
            encoding="utf-8"
        )
        has_filtered_pipeline_reqs = (
            "uses: ./.github/actions/setup-python-pipeline" in pipeline_job_block
            and "grep -ivE '^(playwright|greenlet)==' requirements.txt > \"$PIPELINE_REQS\""
            in pipeline_action_text
        )

        value_flags = {"-r", "--requirement", "-c", "--constraint"}
        for line_no, args_str in pip_commands:
            tokens = shlex.split(args_str)
            req_files: list[str] = []
            constraint_files: list[str] = []
            positional: list[str] = []
            is_upgrade = False

            idx = 0
            while idx < len(tokens):
                tok = tokens[idx]
                if tok in value_flags and idx + 1 < len(tokens):
                    target = tokens[idx + 1]
                    if tok in {"-r", "--requirement"}:
                        req_files.append(target)
                    else:
                        constraint_files.append(target)
                    idx += 2
                    continue
                if tok in {"-U", "--upgrade"}:
                    is_upgrade = True
                    idx += 1
                    continue
                if tok.startswith("-"):
                    idx += 1
                    continue
                positional.append(tok)
                idx += 1

            self.assertFalse(
                is_upgrade and positional == ["pip"],
                f".github/workflows/ci.yml:{line_no} must not run unpinned `pip install --upgrade pip`",
            )

            # Allow `pip install -r requirements.txt` or filtered `$PIPELINE_REQS` derived from requirements.txt
            if (
                req_files == ["requirements.txt"]
                or (req_files == ["$PIPELINE_REQS"] and has_filtered_pipeline_reqs)
            ) and not positional:
                continue

            # Allow `pip install ... -c requirements.txt <pkgs...>` when every pkg is pinned
            if constraint_files == ["requirements.txt"] and positional:
                for pkg in positional:
                    base_pkg = pkg.split("[", 1)[0]
                    self.assertIn(
                        normalize_pkg(base_pkg),
                        pinned_pkgs,
                        f".github/workflows/ci.yml:{line_no} installs {pkg!r} with -c requirements.txt, "
                        f"but it is not pinned in requirements.txt",
                    )
                continue

            self.fail(
                f".github/workflows/ci.yml:{line_no} has an unpinned pip install command: "
                f"`pip install {args_str}`"
            )

        # Verify ci.yml uses scoped per-job cache keys instead of broad cache: 'pip'
        # and every cache step in ci.yml, lint.yml, deploy.yml, and scheduled workflows defines restore-keys
        self.assertNotIn("cache: 'pip'", ci_text)
        self.assertIn(
            "uses: ./.github/actions/setup-python-pipeline",
            pipeline_job_block,
            "python-pipeline-tests must delegate Python setup and pip caching to ./.github/actions/setup-python-pipeline",
        )
        self.assertIn(
            "key: ${{ runner.os }}-pip-pipeline-${{ hashFiles('.python-version') }}-${{ steps.pipeline-reqs.outputs.sha }}",
            pipeline_action_text,
            "setup-python-pipeline must key its pip cache on .python-version and filtered requirements hash",
        )
        for wf_path in (
            CI_WORKFLOW_PATH,
            LINT_WORKFLOW_PATH,
            DEPLOY_WORKFLOW_PATH,
            DAILY_SHORTS_WORKFLOW_PATH,
            FETCH_FOOTBALLER_BROLL_WORKFLOW_PATH,
            AUTO_REPLY_WORKFLOW_PATH,
            WEEKLY_FIXTURES_SYNC_WORKFLOW_PATH,
            ACTIONS_DIR / "setup-node-cached" / "action.yml",
            ACTIONS_DIR / "setup-python-pipeline" / "action.yml",
        ):
            wf_text = wf_path.read_text(encoding="utf-8")
            cache_steps = list(
                re.finditer(
                    r"(?m)^[ \t]+uses:\s*(?:actions/cache(?:/restore)?@|\./\.github/actions/pr-safe-cache\b)",
                    wf_text,
                )
            )
            has_delegated_cache = bool(
                re.search(
                    r"(?m)^[ \t]+uses:\s*\./\.github/actions/(?:setup-node-cached|setup-python-pipeline)\b",
                    wf_text,
                )
            )
            self.assertTrue(
                len(cache_steps) > 0 or has_delegated_cache,
                f"{wf_path.name} must define at least one cache step or invoke setup-node-cached/setup-python-pipeline",
            )
            for match in cache_steps:
                # Inspect the step body until the next step ("- name:") or job boundary
                rest = wf_text[match.start() :]
                next_step = re.search(r"(?m)^[ \t]+-\s+name:", rest)
                step_chunk = rest[: next_step.start()] if next_step else rest
                self.assertIn(
                    "restore-keys:",
                    step_chunk,
                    f"Every cache step in {wf_path.name} must define restore-keys",
                )

        # Verify playwright-e2e-shard derives its pip cache key from requirements.txt
        # and delegates Chromium caching to setup-playwright-chromium
        playwright_job_block = ci_blocks["playwright-e2e-shard"]
        self.assertIn(
            "uses: ./.github/actions/setup-playwright-chromium",
            playwright_job_block,
            "playwright-e2e-shard must invoke ./.github/actions/setup-playwright-chromium",
        )
        playwright_action_text = (
            ACTIONS_DIR / "setup-playwright-chromium" / "action.yml"
        ).read_text(encoding="utf-8")
        self.assertIn(
            "grep -iE '^playwright==' requirements.txt",
            playwright_action_text,
            "setup-playwright-chromium action must extract the pinned playwright version from requirements.txt",
        )
        self.assertIn(
            "grep -iE '^greenlet==' requirements.txt",
            playwright_job_block,
            "playwright-e2e-shard must extract the pinned greenlet version from requirements.txt",
        )
        self.assertIn(
            "key: ${{ runner.os }}-pip-playwright-${{ hashFiles('.python-version') }}-${{ steps.playwright-version.outputs.version }}-${{ steps.playwright-version.outputs.greenlet }}",
            playwright_job_block,
            "playwright-e2e-shard must key its pip cache on .python-version, playwright, and greenlet pins",
        )
        self.assertIn(
            "${{ runner.os }}-playwright-chromium-${{ steps.playwright-version.outputs.version }}",
            playwright_action_text,
            "setup-playwright-chromium action must key its Playwright Chromium cache on requirements.txt",
        )

    def test_python_pipeline_sharding_and_agents_parity(self):
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        ci_blocks = _parse_workflow_job_blocks(ci_text)

        pipeline_block = ci_blocks["python-pipeline-tests"]
        self.assertIn("name: Python Pipeline Tests (${{ matrix.name }})", pipeline_block)
        self.assertIn("fail-fast: false", pipeline_block)
        self.assertIn("uses: ./.github/actions/setup-ffmpeg", pipeline_block)
        self.assertIn("uses: ./.github/actions/setup-python-pipeline", pipeline_block)

        # Split matrix include entries by "- shard:" and verify 2 shards with zero target overlap
        shard_sections = re.split(r"(?m)^\s*-\s+shard:\s*(\d+)\s*$", pipeline_block)
        shard_ids = shard_sections[1::2]
        shard_bodies = shard_sections[2::2]
        self.assertEqual(
            shard_ids,
            ["1", "2"],
            f"Expected 2 Python pipeline shards (1, 2), got {shard_ids}",
        )

        steps_block = shard_bodies[-1].split("\n    steps:", 1)[1]
        shard_bodies[-1] = shard_bodies[-1].split("\n    steps:", 1)[0]

        seen_names: list[str] = []
        seen_targets: dict[tuple[Path, str | None], str] = {}
        ci_shard_targets: dict[tuple[str, str], list[tuple[Path, str | None]]] = {}
        overlaps: list[str] = []
        for shard_id, body in zip(shard_ids, shard_bodies):
            name_match = re.search(r"(?m)^\s*name:\s*([A-Za-z0-9_-]+)\s*$", body)
            self.assertIsNotNone(
                name_match, f"Python pipeline shard {shard_id} must declare a shard name"
            )
            shard_name = name_match.group(1)
            seen_names.append(shard_name)

            targets = _extract_python_test_targets(body)
            self.assertGreater(
                len(targets),
                0,
                f"Python pipeline shard {shard_id} must declare at least one test target",
            )
            ci_shard_targets[(shard_id, shard_name)] = targets
            for target in targets:
                if target in seen_targets:
                    rel = target[0].relative_to(REPO_ROOT)
                    label = f"{rel}::{target[1]}" if target[1] else str(rel)
                    overlaps.append(
                        f"{label} duplicated in shards {seen_targets[target]} and {shard_id}"
                    )
                else:
                    seen_targets[target] = shard_id

        self.assertEqual(
            seen_names,
            ["scheduler-suite", "pipeline-suite"],
            f"Unexpected Python pipeline shard names: {seen_names}",
        )
        self.assertEqual(
            ci_shard_targets[("1", "scheduler-suite")],
            [(REPO_ROOT / "tests/test_contextual_scheduler.py", None)],
            "Shard 1 (scheduler-suite) must run tests/test_contextual_scheduler.py",
        )
        self.assertEqual(
            len(ci_shard_targets[("2", "pipeline-suite")]),
            33,
            "Shard 2 (pipeline-suite) must run all remaining 33 pipeline test targets",
        )
        self.assertEqual(
            overlaps,
            [],
            f"Python pipeline shards have overlapping targets: {overlaps}",
        )

        # Verify every Pillow test target in python-pipeline-tests is covered across shards
        all_shard_targets = set(seen_targets)
        self.assertEqual(
            all_shard_targets,
            set(_extract_python_test_targets(pipeline_block)),
            "All python-pipeline-tests targets must be declared inside the 2-shard matrix",
        )
        self.assertIn(
            (REPO_ROOT / "tests/test_seo_robots_sitemap.py", "TestSocialSharePngHelper"),
            all_shard_targets,
            "Pillow social share PNG helper test must remain covered in python-pipeline-tests shards",
        )

        self.assertIn(
            "SHARD_UNITTEST_TARGETS: ${{ matrix.unittest_targets }}",
            steps_block,
            "python-pipeline-tests must pass matrix.unittest_targets via SHARD_UNITTEST_TARGETS env",
        )
        self.assertIn(
            "scripts/run_unittest.py --fail-on-skip --shard-tests",
            steps_block,
            "python-pipeline-tests must invoke scripts/run_unittest.py --fail-on-skip --shard-tests",
        )

        # Verify ci-gate continues to aggregate python-pipeline-tests
        ci_gate_block = ci_blocks["ci-gate"]
        self.assertIn("python-pipeline-tests", ci_gate_block)
        self.assertIn("needs.python-pipeline-tests.result", ci_gate_block)

        # Verify AGENTS.md Python Pipeline Tests shard commands match ci.yml targets exactly
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        agents_pipeline_block_match = re.search(
            r"Python Pipeline Tests[\s\S]*?```bash\n(?P<block>[\s\S]*?)```",
            agents_text,
        )
        self.assertIsNotNone(
            agents_pipeline_block_match,
            "AGENTS.md must contain a bash code block under Python Pipeline Tests",
        )
        assert agents_pipeline_block_match is not None
        agents_shard_parts = re.split(
            r"(?m)^\s*#\s*Shard\s+(\d+)\s+\(([A-Za-z0-9_-]+)[^)]*\)\s*$",
            agents_pipeline_block_match.group("block"),
        )
        doc_shard_ids = agents_shard_parts[1::3]
        doc_shard_names = agents_shard_parts[2::3]
        doc_shard_bodies = agents_shard_parts[3::3]
        self.assertEqual(
            doc_shard_ids,
            shard_ids,
            f"AGENTS.md Python Pipeline Tests shard IDs {doc_shard_ids} must match ci.yml {shard_ids}",
        )
        self.assertEqual(
            doc_shard_names,
            seen_names,
            f"AGENTS.md Python Pipeline Tests shard names {doc_shard_names} must match ci.yml {seen_names}",
        )
        for doc_id, doc_name, doc_body in zip(doc_shard_ids, doc_shard_names, doc_shard_bodies):
            self.assertIn(
                "scripts/run_unittest.py --fail-on-skip --shard-tests",
                doc_body,
                f"AGENTS.md Shard {doc_id} ({doc_name}) must use scripts/run_unittest.py --fail-on-skip --shard-tests",
            )
            doc_targets = _extract_python_test_targets(doc_body)
            self.assertEqual(
                doc_targets,
                ci_shard_targets[(doc_id, doc_name)],
                f"AGENTS.md Shard {doc_id} ({doc_name}) targets must match .github/workflows/ci.yml",
            )

    def test_playwright_e2e_sharding_aggregator_and_cached_deps_guard(self):
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        ci_blocks = _parse_workflow_job_blocks(ci_text)

        shard_block = ci_blocks["playwright-e2e-shard"]
        self.assertIn("fail-fast: false", shard_block)
        self.assertIn("uses: ./.github/actions/setup-playwright-chromium", shard_block)

        playwright_action_text = (
            ACTIONS_DIR / "setup-playwright-chromium" / "action.yml"
        ).read_text(encoding="utf-8")
        self.assertIn("ldd", playwright_action_text)
        self.assertIn("python3 -m playwright install-deps chromium", playwright_action_text)

        # Split matrix include entries by "- shard:" and verify 4 shards with zero target overlap
        shard_sections = re.split(r"(?m)^\s*-\s+shard:\s*(\d+)\s*$", shard_block)
        # re.split with one capture group yields [prefix, id1, body1, id2, body2, ...]
        shard_ids = shard_sections[1::2]
        shard_bodies = shard_sections[2::2]
        self.assertEqual(
            shard_ids,
            ["1", "2", "3", "4"],
            f"Expected 4 Playwright E2E shards (1, 2, 3, 4), got {shard_ids}",
        )

        # Trim the last shard body before steps: so we only inspect matrix target declarations
        steps_block = shard_bodies[-1].split("\n    steps:", 1)[1]
        shard_bodies[-1] = shard_bodies[-1].split("\n    steps:", 1)[0]

        expected_needs_axe = {
            "contrast-a11y-1": "true",
            "contrast-a11y-2": "true",
            "gameplay-e2e": "false",
            "focus-layout-e2e": "true",
        }
        expected_upload_visual = {
            "contrast-a11y-1": "false",
            "contrast-a11y-2": "false",
            "gameplay-e2e": "true",
            "focus-layout-e2e": "false",
        }
        seen_names: list[str] = []
        seen_targets: dict[tuple[Path, str | None], str] = {}
        ci_shard_targets: dict[tuple[str, str], list[tuple[Path, str | None]]] = {}
        overlaps: list[str] = []
        gameplay_targets: list[tuple[Path, str | None]] = []
        for shard_id, body in zip(shard_ids, shard_bodies):
            name_match = re.search(r"(?m)^\s*name:\s*([A-Za-z0-9_-]+)\s*$", body)
            self.assertIsNotNone(
                name_match, f"Playwright shard {shard_id} must declare a shard name"
            )
            shard_name = name_match.group(1)
            seen_names.append(shard_name)

            needs_axe_match = re.search(r"(?m)^\s*needs_axe:\s*(true|false)\s*$", body)
            self.assertIsNotNone(
                needs_axe_match,
                f"Playwright shard {shard_id} ({shard_name}) must declare boolean needs_axe",
            )
            self.assertEqual(
                needs_axe_match.group(1),
                expected_needs_axe.get(shard_name),
                f"Unexpected needs_axe value for shard {shard_id} ({shard_name})",
            )

            upload_match = re.search(r"(?m)^\s*upload_visual_artifacts:\s*(true|false)\s*$", body)
            self.assertIsNotNone(
                upload_match,
                f"Playwright shard {shard_id} ({shard_name}) must declare boolean upload_visual_artifacts",
            )
            self.assertEqual(
                upload_match.group(1),
                expected_upload_visual.get(shard_name),
                f"Unexpected upload_visual_artifacts value for shard {shard_id} ({shard_name})",
            )

            targets = _extract_python_test_targets(body)
            self.assertGreater(
                len(targets),
                0,
                f"Playwright shard {shard_id} must declare at least one test target",
            )
            if shard_name == "gameplay-e2e":
                gameplay_targets = targets
            ci_shard_targets[(shard_id, shard_name)] = targets
            for target in targets:
                if target in seen_targets:
                    rel = target[0].relative_to(REPO_ROOT)
                    label = f"{rel}::{target[1]}" if target[1] else str(rel)
                    overlaps.append(
                        f"{label} duplicated in shards {seen_targets[target]} and {shard_id}"
                    )
                else:
                    seen_targets[target] = shard_id

        self.assertEqual(
            seen_names,
            [
                "contrast-a11y-1",
                "contrast-a11y-2",
                "gameplay-e2e",
                "focus-layout-e2e",
            ],
            f"Unexpected Playwright E2E shard names: {seen_names}",
        )
        self.assertIn(
            (REPO_ROOT / "tests/test_visual_rubric_and_density.py", None),
            gameplay_targets,
            "tests/test_visual_rubric_and_density.py must run inside shard 3 (gameplay-e2e)",
        )
        self.assertEqual(
            overlaps,
            [],
            f"Playwright shards have overlapping targets: {overlaps}",
        )

        self.assertIn(
            "scripts/run_unittest.py --fail-on-skip --shard-tests",
            steps_block,
            "playwright-e2e-shard must invoke scripts/run_unittest.py --fail-on-skip --shard-tests",
        )

        # Verify AGENTS.md Playwright E2E shard commands match ci.yml targets exactly
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        agents_e2e_block_match = re.search(
            r"Playwright E2E Tests[\s\S]*?```bash\n(?P<block>[\s\S]*?)```",
            agents_text,
        )
        self.assertIsNotNone(
            agents_e2e_block_match,
            "AGENTS.md must contain a bash code block under Playwright E2E Tests",
        )
        assert agents_e2e_block_match is not None
        agents_shard_parts = re.split(
            r"(?m)^\s*#\s*Shard\s+(\d+)\s+\(([A-Za-z0-9_-]+)[^)]*\)\s*$",
            agents_e2e_block_match.group("block"),
        )
        doc_shard_ids = agents_shard_parts[1::3]
        doc_shard_names = agents_shard_parts[2::3]
        doc_shard_bodies = agents_shard_parts[3::3]
        self.assertEqual(
            doc_shard_ids,
            shard_ids,
            f"AGENTS.md Playwright E2E shard IDs {doc_shard_ids} must match ci.yml {shard_ids}",
        )
        self.assertEqual(
            doc_shard_names,
            seen_names,
            f"AGENTS.md Playwright E2E shard names {doc_shard_names} must match ci.yml {seen_names}",
        )
        for doc_id, doc_name, doc_body in zip(doc_shard_ids, doc_shard_names, doc_shard_bodies):
            self.assertIn(
                "scripts/run_unittest.py --fail-on-skip --shard-tests",
                doc_body,
                f"AGENTS.md Shard {doc_id} ({doc_name}) must use scripts/run_unittest.py --fail-on-skip --shard-tests",
            )
            doc_targets = _extract_python_test_targets(doc_body)
            self.assertEqual(
                doc_targets,
                ci_shard_targets[(doc_id, doc_name)],
                f"AGENTS.md Shard {doc_id} ({doc_name}) targets must match .github/workflows/ci.yml",
            )

        # Verify Node setup, targeted pinned axe-core cache/install, and AXE_CORE_PATH are gated on matrix.needs_axe
        self.assertRegex(
            steps_block,
            r"- name: Set up Node\.js 22\n\s+if:\s*\$\{\{\s*matrix\.needs_axe\s*\}\}\n\s+uses:\s*actions/setup-node@",
            "Set up Node.js 22 step must be gated with if: ${{ matrix.needs_axe }}",
        )
        self.assertNotIn(
            "cache: 'npm'",
            steps_block,
            "playwright-e2e-shard must not set cache: 'npm' on actions/setup-node",
        )
        self.assertNotIn(
            "npm ci",
            steps_block,
            "playwright-e2e-shard must not run full root npm ci",
        )
        self.assertRegex(
            steps_block,
            r"- name: Extract pinned axe-core version\n\s+if:\s*\$\{\{\s*matrix\.needs_axe\s*\}\}\n\s+id:\s*axe-version",
            "Extract pinned axe-core version step must be gated with if: ${{ matrix.needs_axe }}",
        )
        self.assertRegex(
            steps_block,
            r"- name: Cache pinned axe-core\n\s+if:\s*\$\{\{\s*matrix\.needs_axe\s*\}\}\n\s+id:\s*axe-cache\n\s+uses:\s*\./\.github/actions/pr-safe-cache\b",
            "Cache pinned axe-core step must be gated with if: ${{ matrix.needs_axe }} and use ./.github/actions/pr-safe-cache",
        )
        self.assertIn(
            "key: ${{ runner.os }}-axe-core-${{ steps.axe-version.outputs.version }}",
            steps_block,
            "playwright-e2e-shard must key its axe-core cache on the pinned package.json version",
        )
        self.assertRegex(
            steps_block,
            r"- name: Install pinned axe-core\n\s+if:\s*\$\{\{\s*matrix\.needs_axe && steps\.axe-cache\.outputs\.cache-hit != 'true'\s*\}\}",
            "Install pinned axe-core step must only run on cache miss when matrix.needs_axe is true",
        )
        self.assertNotRegex(
            steps_block,
            r"(?m)^\s+AXE_CORE_PATH:",
            "AXE_CORE_PATH must not be set unconditionally in step env",
        )
        self.assertIn(
            "if: ${{ !cancelled() && matrix.upload_visual_artifacts && (failure() || (github.event_name == 'pull_request' && contains(github.event.pull_request.labels.*.name, 'visual-artifacts'))) }}",
            steps_block,
            "Visual rubric artifact upload must run with !cancelled() && matrix.upload_visual_artifacts && (failure() || (github.event_name == 'pull_request' && contains(github.event.pull_request.labels.*.name, 'visual-artifacts')))",
        )
        self.assertIn(
            "uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
            steps_block,
            "Visual rubric artifact upload must use the pinned actions/upload-artifact SHA",
        )
        self.assertIn(
            "name: visual-rubric-screenshots-${{ github.event.pull_request.number && format('pr-{0}', github.event.pull_request.number) || format('run-{0}', github.run_id) }}-attempt-${{ github.run_attempt }}",
            steps_block,
            "Visual rubric artifact upload must version by github.run_attempt and disambiguate PR vs non-PR runs",
        )
        upload_step_match = re.search(
            r"- name: Upload visual rubric screenshots and report\n(?P<body>[\s\S]*)$",
            steps_block,
        )
        self.assertIsNotNone(
            upload_step_match,
            "playwright-e2e-shard must define the Upload visual rubric screenshots and report step",
        )
        assert upload_step_match is not None
        upload_retention_match = re.search(
            r"(?m)^\s+retention-days:\s*(\d+)\s*$",
            upload_step_match.group("body"),
        )
        self.assertIsNotNone(
            upload_retention_match,
            "Visual rubric artifact upload must declare an integer retention-days",
        )
        assert upload_retention_match is not None
        visual_rubric_retention_days = upload_retention_match.group(1)
        self.assertEqual(
            visual_rubric_retention_days,
            "2",
            "Visual rubric artifact upload must set retention-days: 2",
        )
        self.assertIn(
            "if-no-files-found: ignore",
            steps_block,
            "Visual rubric artifact upload must set if-no-files-found: ignore",
        )

        # Verify AGENTS.md Playwright E2E section documents the same retention-days,
        # failure-or-visual-artifacts-label gate, and local VISUAL_RUBRIC_ARTIFACT_DIR command
        agents_playwright_section_match = re.search(
            r"Playwright E2E Tests[\s\S]*?(?=\n#### |\n## |\Z)",
            agents_text,
        )
        self.assertIsNotNone(
            agents_playwright_section_match,
            "AGENTS.md must contain a Playwright E2E Tests section",
        )
        assert agents_playwright_section_match is not None
        agents_playwright_section = agents_playwright_section_match.group(0)
        self.assertIn(
            f"retention-days: {visual_rubric_retention_days}",
            agents_playwright_section,
            f"AGENTS.md Playwright E2E section must document retention-days: {visual_rubric_retention_days} matching .github/workflows/ci.yml",
        )
        self.assertIn(
            "visual-artifacts",
            agents_playwright_section,
            "AGENTS.md Playwright E2E section must document the visual-artifacts PR label gate",
        )
        self.assertIn(
            "VISUAL_RUBRIC_ARTIFACT_DIR=",
            agents_playwright_section,
            "AGENTS.md Playwright E2E section must document the local VISUAL_RUBRIC_ARTIFACT_DIR capture command",
        )

        # Verify separate playwright-e2e-tests aggregator is removed and ci-gate depends
        # directly on playwright-e2e-shard using !cancelled().
        self.assertNotIn("playwright-e2e-tests", ci_blocks)
        ci_gate_block = ci_blocks["ci-gate"]
        self.assertIn("name: CI Gate (All Tests & Builds)", ci_gate_block)
        self.assertIn("playwright-e2e-shard", ci_gate_block)
        self.assertIn("if: ${{ !cancelled() }}", ci_gate_block)
        self.assertNotIn("if: always()", ci_gate_block)
        self.assertIn("needs.playwright-e2e-shard.result", ci_gate_block)

    def test_setup_playwright_chromium_cache_recovery_branches(self):
        action_path = ACTIONS_DIR / "setup-playwright-chromium" / "action.yml"
        parsed = parse_composite_action(action_path.read_text(encoding="utf-8"), action_path)
        install_steps = [
            step for step in parsed.steps if step.name == "Install Playwright Chromium dependencies"
        ]
        self.assertEqual(
            len(install_steps),
            1,
            "setup-playwright-chromium must define the Install Playwright Chromium dependencies step",
        )
        install_step = install_steps[0]
        self.assertEqual(install_step.shell, "bash")
        self.assertIsNotNone(install_step.run)
        step_script = install_step.run

        def _run_step(
            *,
            cache_hit: str,
            setup_cache: str,
            ldd_mode: str = "ok",
        ) -> tuple[subprocess.CompletedProcess[str], list[str]]:
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp_path = Path(tmpdir)
                fake_home = tmp_path / "home"
                fake_home.mkdir()
                bin_dir = tmp_path / "bin"
                bin_dir.mkdir()
                log_file = tmp_path / "python3_calls.log"

                python3_stub = bin_dir / "python3"
                python3_stub.write_text(
                    '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$STUB_PYTHON_LOG"\n',
                    encoding="utf-8",
                )
                python3_stub.chmod(0o755)

                ldd_stub = bin_dir / "ldd"
                ldd_stub.write_text(
                    "#!/usr/bin/env bash\n"
                    'case "${STUB_LDD_MODE:-ok}" in\n'
                    "  ok)\n"
                    '    echo "    libnss3.so => /usr/lib/x86_64-linux-gnu/libnss3.so (0x00007f)"\n'
                    "    exit 0\n"
                    "    ;;\n"
                    "  missing)\n"
                    '    echo "    libgbm.so.1 => not found"\n'
                    "    exit 0\n"
                    "    ;;\n"
                    "  fail)\n"
                    '    echo "ldd: failed" >&2\n'
                    "    exit 1\n"
                    "    ;;\n"
                    "esac\n",
                    encoding="utf-8",
                )
                ldd_stub.chmod(0o755)

                cache_root = fake_home / ".cache" / "ms-playwright"
                if setup_cache == "empty":
                    cache_root.mkdir(parents=True)
                elif setup_cache == "corrupted":
                    chrome_bin = cache_root / "chromium-1255" / "chrome-linux" / "chrome"
                    chrome_bin.parent.mkdir(parents=True)
                    chrome_bin.write_text("#!/usr/bin/env bash\n", encoding="utf-8")
                    chrome_bin.chmod(0o644)
                elif setup_cache == "executable":
                    chrome_bin = cache_root / "chromium-1255" / "chrome-linux" / "chrome"
                    chrome_bin.parent.mkdir(parents=True)
                    chrome_bin.write_text("#!/usr/bin/env bash\n", encoding="utf-8")
                    chrome_bin.chmod(0o755)

                env = os.environ.copy()
                env.update(
                    {
                        "HOME": str(fake_home),
                        "PATH": f"{bin_dir}:{os.environ.get('PATH', '/usr/bin:/bin')}",
                        "CACHE_HIT": cache_hit,
                        "STUB_PYTHON_LOG": str(log_file),
                        "STUB_LDD_MODE": ldd_mode,
                    }
                )
                proc = subprocess.run(
                    ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", step_script],
                    env=env,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                calls = (
                    log_file.read_text(encoding="utf-8").splitlines() if log_file.exists() else []
                )
                return proc, calls

        cases = [
            (
                "cache_miss",
                {"cache_hit": "false", "setup_cache": "none", "ldd_mode": "ok"},
                ["-m playwright install --with-deps chromium"],
            ),
            (
                "empty_cache_hit",
                {"cache_hit": "true", "setup_cache": "empty", "ldd_mode": "ok"},
                ["-m playwright install --with-deps chromium"],
            ),
            (
                "corrupted_non_executable_cache_hit",
                {"cache_hit": "true", "setup_cache": "corrupted", "ldd_mode": "ok"},
                ["-m playwright install --with-deps chromium"],
            ),
            (
                "cache_hit_missing_ldd_library",
                {"cache_hit": "true", "setup_cache": "executable", "ldd_mode": "missing"},
                ["-m playwright install-deps chromium"],
            ),
            (
                "healthy_cache_hit",
                {"cache_hit": "true", "setup_cache": "executable", "ldd_mode": "ok"},
                [],
            ),
        ]

        for label, kwargs, expected_calls in cases:
            with self.subTest(case=label):
                proc, calls = _run_step(**kwargs)
                self.assertEqual(
                    proc.returncode,
                    0,
                    f"{label} exited with {proc.returncode}: stdout={proc.stdout!r}, stderr={proc.stderr!r}",
                )
                self.assertEqual(
                    calls,
                    expected_calls,
                    f"Unexpected playwright commands for {label}: {calls!r}",
                )

    def test_deploy_workflow_hardens_artifact_integrity_provenance_and_firebase_cli(self):
        workflow_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")

        # Top-level permissions must stay minimal (contents: read only)
        jobs_start = workflow_text.index("\njobs:\n")
        top_level_block = workflow_text[:jobs_start]
        self.assertIn("permissions:\n  contents: read", top_level_block)
        self.assertNotIn("id-token: write", top_level_block)
        self.assertNotIn("attestations: write", top_level_block)

        # Split out compile_and_stage, attest_site, and deploy job blocks
        compile_start = workflow_text.index("  compile_and_stage:")
        attest_start = workflow_text.index("  attest_site:", compile_start)
        compile_block = workflow_text[compile_start:attest_start]

        attest_end = workflow_text.index("  verify_daily_puzzles:", attest_start)
        attest_block = workflow_text[attest_start:attest_end]

        deploy_start = workflow_text.index("  deploy:")
        next_job_match = re.search(r"(?m)^  [a-zA-Z0-9_-]+:", workflow_text[deploy_start + 1 :])
        deploy_end = (
            deploy_start + 1 + next_job_match.start() if next_job_match else len(workflow_text)
        )
        deploy_block = workflow_text[deploy_start:deploy_end]

        other_workflow_text = workflow_text[:attest_start] + workflow_text[attest_end:]
        self.assertNotIn(
            "id-token: write",
            other_workflow_text,
            "id-token: write must be scoped exclusively to attest_site",
        )
        self.assertNotIn(
            "attestations: write",
            other_workflow_text,
            "attestations: write must be scoped exclusively to attest_site",
        )

        # compile_and_stage: inherits read-only permissions, outputs SHA-256, and does not attest
        self.assertNotIn("id-token: write", compile_block)
        self.assertNotIn("attestations: write", compile_block)
        self.assertNotIn("actions/attest-build-provenance", compile_block)
        self.assertIn("outputs:", compile_block)
        self.assertRegex(
            compile_block,
            r"compiled_site_sha256:\s*\$\{\{\s*steps\.package_site\.outputs\.sha256\s*\}\}",
        )
        self.assertRegex(
            compile_block,
            r"firebase_config_sha256:\s*\$\{\{\s*steps\.package_site\.outputs\.firebase_config_sha256\s*\}\}",
        )
        self.assertIn("tar -czf /tmp/compiled-site.tar.gz -C dist .", compile_block)
        self.assertNotIn(
            "--exclude='./assets'",
            compile_block,
            "compile_and_stage must package staged dist/assets/ into compiled-site.tar.gz",
        )
        self.assertNotRegex(
            compile_block,
            r"tar\s+-czf\s+/tmp/compiled-site\.tar\.gz[^\n]*--exclude[^\n]*assets",
            "compile_and_stage must not exclude assets from compiled-site.tar.gz",
        )
        self.assertIn("sha256sum /tmp/compiled-site.tar.gz", compile_block)
        self.assertIn("cp firebase.json /tmp/firebase.json", compile_block)
        self.assertIn("sha256sum /tmp/firebase.json", compile_block)
        self.assertIn("/tmp/firebase.json", compile_block)
        self.assertIn("$GITHUB_OUTPUT", compile_block)

        # attest_site: non-PR isolated job with scoped OIDC/attestation write permissions,
        # no checkout/npm ci, SHA-256 verification before provenance attestation
        self.assertRegex(
            attest_block,
            r"needs:\s*(?:\[\s*compile_and_stage\s*\]|\n\s+-\s*compile_and_stage\b)",
            "attest_site must depend on compile_and_stage",
        )
        self.assertRegex(
            attest_block,
            r"(?m)^\s+if:\s*github\.event_name\s*!=\s*'pull_request'\s*$",
            "attest_site must be gated to non-PR events",
        )
        self.assertRegex(
            attest_block,
            r"permissions:\s*\n\s+contents:\s*read\s*\n\s+id-token:\s*write\s*\n\s+attestations:\s*write",
            "attest_site must scope permissions to contents: read, id-token: write, and attestations: write",
        )
        self.assertNotIn(
            "actions/checkout@",
            attest_block,
            "attest_site must not check out repository code",
        )
        self.assertNotIn(
            "npm ci",
            attest_block,
            "attest_site must not run npm ci",
        )
        self.assertRegex(
            attest_block,
            r"uses:\s*actions/download-artifact@[0-9a-f]{40}\s+#\s*v\d+\.\d+\.\d+\s*\n"
            r"\s+with:\s*\n"
            r"\s+name:\s*compiled-site\s*\n"
            r"\s+path:\s*/tmp/compiled-site",
            "attest_site must download compiled-site artifact with pinned actions/download-artifact",
        )
        self.assertIn(
            "EXPECTED_SHA256: ${{ needs.compile_and_stage.outputs.compiled_site_sha256 }}",
            attest_block,
        )
        self.assertIn(
            "EXPECTED_FIREBASE_SHA256: ${{ needs.compile_and_stage.outputs.firebase_config_sha256 }}",
            attest_block,
        )
        self.assertIn('if [ -z "$EXPECTED_SHA256" ]', attest_block)
        self.assertIn('if [ -z "$EXPECTED_FIREBASE_SHA256" ]', attest_block)

        sha_check_cmd = (
            "printf '%s  %s\\n' \"$EXPECTED_SHA256\" "
            "/tmp/compiled-site/compiled-site.tar.gz | sha256sum -c -"
        )
        firebase_sha_check_cmd = (
            "printf '%s  %s\\n' \"$EXPECTED_FIREBASE_SHA256\" "
            "/tmp/compiled-site/firebase.json | sha256sum -c -"
        )
        self.assertIn(sha_check_cmd, attest_block)
        self.assertIn(firebase_sha_check_cmd, attest_block)

        attest_match = re.search(
            r"uses:\s*actions/attest-build-provenance@[0-9a-f]{40}\s+#\s*v\d+\.\d+\.\d+\s*\n"
            r"\s+with:\s*\n"
            r"\s+subject-path:\s*/tmp/compiled-site/compiled-site\.tar\.gz",
            attest_block,
        )
        self.assertIsNotNone(
            attest_match,
            "attest_site must attest /tmp/compiled-site/compiled-site.tar.gz with pinned "
            "actions/attest-build-provenance",
        )
        assert attest_match is not None
        self.assertLess(
            attest_block.index(sha_check_cmd),
            attest_match.start(),
            "attest_site must verify the SHA-256 digest before generating build provenance attestation",
        )

        firebase_attest_match = re.search(
            r"uses:\s*actions/attest-build-provenance@[0-9a-f]{40}\s+#\s*v\d+\.\d+\.\d+\s*\n"
            r"\s+with:\s*\n"
            r"\s+subject-path:\s*/tmp/compiled-site/firebase\.json",
            attest_block,
        )
        self.assertIsNotNone(
            firebase_attest_match,
            "attest_site must attest /tmp/compiled-site/firebase.json with pinned "
            "actions/attest-build-provenance",
        )
        assert firebase_attest_match is not None
        self.assertLess(
            attest_block.index(firebase_sha_check_cmd),
            firebase_attest_match.start(),
            "attest_site must verify firebase.json SHA-256 before attesting it",
        )

        # deploy: depends on attest_site and requires it to succeed before deploying
        self.assertRegex(
            deploy_block,
            r"(?m)^\s+-\s*attest_site\s*$",
            "deploy must include attest_site in needs",
        )
        self.assertIn(
            "needs.attest_site.result == 'success'",
            deploy_block,
            "deploy must require needs.attest_site.result == 'success' in if",
        )

        # deploy: fail-fast SHA-256 verification before tar extraction and firebase.json restore
        self.assertIn(
            "EXPECTED_SHA256: ${{ needs.compile_and_stage.outputs.compiled_site_sha256 }}",
            deploy_block,
        )
        self.assertIn(
            "EXPECTED_FIREBASE_SHA256: ${{ needs.compile_and_stage.outputs.firebase_config_sha256 }}",
            deploy_block,
        )
        self.assertIn('if [ -z "$EXPECTED_SHA256" ]', deploy_block)
        self.assertIn('if [ -z "$EXPECTED_FIREBASE_SHA256" ]', deploy_block)

        dist_reset_cmd = "rm -rf dist && mkdir -p dist"
        tar_extract_cmd = "tar -xzf /tmp/compiled-site/compiled-site.tar.gz -C dist"
        firebase_restore_cmd = "cp /tmp/compiled-site/firebase.json ./firebase.json"
        verify_only_cmd = "python scripts/stage_hosting_dist.py --verify-only"
        self.assertIn(sha_check_cmd, deploy_block)
        self.assertIn(firebase_sha_check_cmd, deploy_block)
        self.assertIn(dist_reset_cmd, deploy_block)
        self.assertIn(tar_extract_cmd, deploy_block)
        self.assertIn(firebase_restore_cmd, deploy_block)
        self.assertIn(verify_only_cmd, deploy_block)
        self.assertNotRegex(
            deploy_block,
            r"(?m)^\s*python3?\s+scripts/stage_hosting_dist\.py\s*$",
            "deploy must verify the extracted dist bundle with --verify-only instead of re-staging from checkout",
        )
        self.assertLess(
            deploy_block.index(sha_check_cmd),
            deploy_block.index(dist_reset_cmd),
            "deploy must verify the SHA-256 digest before resetting dist/",
        )
        self.assertLess(
            deploy_block.index(dist_reset_cmd),
            deploy_block.index(tar_extract_cmd),
            "deploy must reset dist/ before extracting compiled-site.tar.gz into dist",
        )
        self.assertLess(
            deploy_block.index(sha_check_cmd),
            deploy_block.index(tar_extract_cmd),
            "deploy must verify the SHA-256 digest before extracting compiled-site.tar.gz",
        )
        self.assertLess(
            deploy_block.index(firebase_sha_check_cmd),
            deploy_block.index(firebase_restore_cmd),
            "deploy must verify firebase.json SHA-256 before restoring ./firebase.json",
        )
        self.assertLess(
            deploy_block.index(tar_extract_cmd),
            deploy_block.index(verify_only_cmd),
            "deploy must extract compiled-site.tar.gz into dist before running --verify-only",
        )
        self.assertLess(
            deploy_block.index(verify_only_cmd),
            deploy_block.index("FirebaseExtended/action-hosting-deploy@"),
            "deploy must run scripts/stage_hosting_dist.py --verify-only before calling FirebaseExtended/action-hosting-deploy",
        )
        self.assertLess(
            deploy_block.index(firebase_restore_cmd),
            deploy_block.index("FirebaseExtended/action-hosting-deploy@"),
            "deploy must restore ./firebase.json before calling FirebaseExtended/action-hosting-deploy",
        )

        # deploy: pin firebaseToolsVersion to a non-latest semver version
        firebase_step_start = deploy_block.index("FirebaseExtended/action-hosting-deploy@")
        firebase_step_block = deploy_block[firebase_step_start:]
        version_match = re.search(
            r"firebaseToolsVersion:\s*['\"]?([^'\"\s#]+)['\"]?",
            firebase_step_block,
        )
        self.assertIsNotNone(
            version_match,
            "Deploy to Firebase Hosting must pin firebaseToolsVersion",
        )
        assert version_match is not None
        pinned_version = version_match.group(1)
        self.assertNotEqual(
            pinned_version.lower(),
            "latest",
            "firebaseToolsVersion must not be 'latest'",
        )
        self.assertRegex(
            pinned_version,
            r"^\d+\.\d+\.\d+$",
            f"firebaseToolsVersion must be a pinned semver version, got {pinned_version!r}",
        )

    def test_auto_update_prs_workflow_handles_403_without_aborting_loop(self):
        auto_update_path = WORKFLOWS_DIR / "auto-update-prs.yml"
        self.assertTrue(
            auto_update_path.is_file(),
            ".github/workflows/auto-update-prs.yml must exist",
        )
        workflow_text = auto_update_path.read_text(encoding="utf-8")
        self.assertNotIn(
            "status === 401 || status === 403",
            workflow_text,
            "auto-update-prs.yml must not treat HTTP 403 as a fatal abort alongside HTTP 401",
        )
        self.assertIn(
            ".github/workflows/",
            workflow_text,
            "auto-update-prs.yml must detect PRs modifying .github/workflows/* on HTTP 403",
        )
        self.assertIn(
            "pulls.listFiles",
            workflow_text,
            "auto-update-prs.yml must inspect changed PR files on HTTP 403",
        )
        self.assertIn(
            "if (status === 401)",
            workflow_text,
            "auto-update-prs.yml must still fail fast on HTTP 401 invalid/expired tokens",
        )
        self.assertIn(
            "permissions: {}",
            workflow_text,
            "auto-update-prs.yml must preserve least-privilege permissions: {}",
        )
        self.assertIn(
            "MAX_UPDATES_PER_RUN",
            workflow_text,
            "auto-update-prs.yml must define a configurable MAX_UPDATES_PER_RUN batch cap",
        )
        self.assertIn(
            "PR_AUTO_UPDATE_TOKEN",
            workflow_text,
            "auto-update-prs.yml must still require PR_AUTO_UPDATE_TOKEN for manual branch updates",
        )

    def test_auto_update_prs_workflow_manual_dispatch_and_ruleset_alignment(self):
        auto_update_path = WORKFLOWS_DIR / "auto-update-prs.yml"
        workflow_text = auto_update_path.read_text(encoding="utf-8")

        ruleset_spec = load_ruleset_spec(MAIN_RULESET_PATH)
        strict_policy = ruleset_spec["rules"][0]["parameters"][
            "strict_required_status_checks_policy"
        ]

        on_start = workflow_text.index("\non:\n")
        jobs_start = workflow_text.index("\njobs:\n")
        top_level_block = workflow_text[on_start:jobs_start]
        permissions_start = top_level_block.index("\npermissions:")
        on_block = top_level_block[:permissions_start]

        self.assertIn(
            "workflow_dispatch:",
            on_block,
            "auto-update-prs.yml must retain manual workflow_dispatch trigger",
        )
        self.assertIn(
            "max_updates:",
            on_block,
            "auto-update-prs.yml workflow_dispatch must expose the max_updates input",
        )

        automated_triggers = re.findall(
            r"(?m)^  (push|workflow_run|schedule|pull_request):",
            on_block,
        )
        if not strict_policy:
            self.assertEqual(
                automated_triggers,
                [],
                "auto-update-prs.yml must remain manual workflow_dispatch-only while "
                "strict_required_status_checks_policy is false in "
                ".github/rulesets/main-branch-protection.json (found automated triggers: "
                f"{automated_triggers})",
            )
            self.assertIn(
                "group: auto-update-prs-${{ github.ref }}",
                top_level_block,
                "auto-update-prs.yml must use simplified ref-scoped concurrency group",
            )
            self.assertIn(
                "cancel-in-progress: false",
                top_level_block,
                "auto-update-prs.yml must set cancel-in-progress: false",
            )
            self.assertNotIn(
                "github.event.workflow_run.conclusion",
                workflow_text,
                "auto-update-prs.yml must not retain dead workflow_run job conditions",
            )
            self.assertNotIn(
                "github.event.pull_request",
                workflow_text,
                "auto-update-prs.yml must not retain dead pull_request job or concurrency expressions",
            )
            for forbidden_inline_token in (
                "MAX_ACTIVE_WORKFLOW_RUNS",
                "AUTO_UPDATE_MAX_ACTIVE_RUNS",
                "isSinglePrTrigger",
                "isBulkAutomatedTrigger",
                "context.payload.pull_request",
                "listWorkflowRunsForRepo",
            ):
                self.assertNotIn(
                    forbidden_inline_token,
                    workflow_text,
                    f"auto-update-prs.yml must not retain dead inline-script token {forbidden_inline_token!r} while restricted to workflow_dispatch",
                )
        else:
            self.assertTrue(
                bool(automated_triggers),
                "strict_required_status_checks_policy is true in "
                ".github/rulesets/main-branch-protection.json; update auto-update-prs.yml "
                "triggers and this parity test intentionally to stay aligned",
            )

        # Passing-check prioritization across the three required gates via checks.listForRef
        self.assertIn(
            "checks?.listForRef",
            workflow_text,
            "auto-update-prs.yml must inspect required check runs via github.rest.checks.listForRef",
        )
        for required_gate in (
            "CI Gate (All Tests & Builds)",
            "Lint Gate (All Checks)",
            "Deploy PR Verification Gate",
        ):
            self.assertIn(
                required_gate,
                workflow_text,
                f"auto-update-prs.yml must prioritize PRs passing {required_gate!r}",
            )

        # auto-merge-prs.yml prefers PR_AUTO_UPDATE_TOKEN (falling back to github.token) so
        # auto-merged PRs trigger downstream on: push deploy workflows on main
        auto_merge_path = WORKFLOWS_DIR / "auto-merge-prs.yml"
        auto_merge_text = auto_merge_path.read_text(encoding="utf-8")
        self.assertIn(
            "github-token: ${{ secrets.PR_AUTO_UPDATE_TOKEN || github.token }}",
            auto_merge_text,
            "auto-merge-prs.yml must prefer PR_AUTO_UPDATE_TOKEN (falling back to github.token) "
            "so auto-merged PRs trigger on: push deploy workflows on main",
        )
        self.assertIn(
            "contents: write",
            auto_merge_text,
            "auto-merge-prs.yml must preserve job-scoped contents: write permission",
        )
        self.assertIn(
            "pull-requests: write",
            auto_merge_text,
            "auto-merge-prs.yml must preserve job-scoped pull-requests: write permission",
        )

        # AGENTS.md documents non-strict ruleset policy, manual workflow_dispatch, and local tests
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        self.assertNotIn(
            "strict_required_status_checks_policy: true",
            agents_text,
            "AGENTS.md must not contradict main-branch-protection.json with strict_required_status_checks_policy: true",
        )
        for expected in (
            "strict_required_status_checks_policy: false",
            "workflow_dispatch",
            "tests/test_auto_update_prs.js",
            "tests/test_auto_merge_prs.js",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r} in PR Auto-Update & Auto-Merge Workflow",
            )

    def test_deploy_workflow_enforces_full_history_checkout_and_scoped_actions_read(self):
        workflow_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")

        # Reject falsy zero ternary fetch-depth expressions anywhere in deploy.yml
        self.assertNotRegex(
            workflow_text,
            r"fetch-depth:.*&&\s*0\s*\|\|",
            "deploy.yml must not use falsy zero ternary expressions in fetch-depth",
        )

        # Top-level permissions must remain minimal (no actions: read at top level)
        jobs_start = workflow_text.index("\njobs:\n")
        top_level_block = workflow_text[:jobs_start]
        self.assertIn("permissions:\n  contents: read", top_level_block)
        self.assertNotIn("actions: read", top_level_block)

        # detect_changes must declare fetch-depth: 0 and job-scoped actions: read
        detect_start = workflow_text.index("\n  detect_changes:")
        detect_end = workflow_text.index("\n  deploy_gas:", detect_start)
        detect_block = workflow_text[detect_start:detect_end]
        self.assertRegex(
            detect_block,
            r"(?m)^\s+fetch-depth:\s*0\s*$",
            "detect_changes must set fetch-depth: 0 directly",
        )
        self.assertRegex(
            detect_block,
            r"permissions:\s*\n\s+contents:\s*read\s*\n\s+actions:\s*read",
            "detect_changes must grant read-only actions: read alongside contents: read",
        )
        self.assertIn(
            "python3 scripts/deploy_gas.py --detect-changes",
            detect_block,
            "detect_changes must invoke scripts/deploy_gas.py --detect-changes",
        )

        # AGENTS.md must document local GAS check commands and stateful push detection
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        for expected in (
            "npm run predeploy:gas",
            "tests/test_deploy_gas.py",
            "scripts/deploy_gas.py --detect-changes",
            "fetch-depth: 0",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r}",
            )

    def test_workflows_scope_contents_write_and_disable_checkout_credential_persistence(self):
        workflow_files = sorted(
            p for p in WORKFLOWS_DIR.iterdir() if p.is_file() and p.suffix in {".yml", ".yaml"}
        )
        self.assertGreater(len(workflow_files), 0, "No workflow files found in .github/workflows/")

        total_checkouts = 0
        for workflow_path in workflow_files:
            parsed = _parse_workflow_write_permissions_and_checkouts(
                workflow_path.read_text(encoding="utf-8")
            )
            self.assertFalse(
                parsed["top_level_contents_write"],
                (
                    f".github/workflows/{workflow_path.name} must not grant top-level "
                    "'contents: write' permissions; scope write permissions to individual jobs"
                ),
            )
            for job_id, job_info in parsed["jobs"].items():
                for line_no, persist_creds in job_info["checkouts"]:
                    total_checkouts += 1
                    self.assertIs(
                        persist_creds,
                        False,
                        (
                            f".github/workflows/{workflow_path.name}:{line_no} in job {job_id!r} "
                            "must set 'persist-credentials: false' on actions/checkout"
                        ),
                    )
        self.assertGreater(
            total_checkouts,
            0,
            "Expected at least one actions/checkout step across .github/workflows/",
        )

    def test_workflow_write_permissions_and_checkout_parser_edge_cases(self):
        sample_workflow = """
name: Sample

on:
  workflow_dispatch:

permissions:
  contents: write

jobs:
  hardened_job:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - name: Checkout with disabled persistence
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - name: Script with misleading text
        run: |
          echo "contents: write"
          echo "persist-credentials: true"

  unhardened_job:
    runs-on: ubuntu-latest
    permissions:
      contents: write # needed
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - name: Explicit true
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: true
"""
        parsed = _parse_workflow_write_permissions_and_checkouts(sample_workflow)
        self.assertTrue(parsed["top_level_contents_write"])
        self.assertTrue(parsed["jobs"]["hardened_job"]["contents_write"])
        self.assertEqual(
            [flag for _, flag in parsed["jobs"]["hardened_job"]["checkouts"]],
            [False],
        )
        self.assertTrue(parsed["jobs"]["unhardened_job"]["contents_write"])
        self.assertEqual(
            [flag for _, flag in parsed["jobs"]["unhardened_job"]["checkouts"]],
            [None, True],
        )

    def test_dependabot_config_covers_all_ecosystems_with_grouped_weekly_updates(self):
        self.assertTrue(
            DEPENDABOT_CONFIG_PATH.is_file(),
            ".github/dependabot.yml must exist",
        )
        parsed = _parse_dependabot_config(DEPENDABOT_CONFIG_PATH.read_text(encoding="utf-8"))
        self.assertEqual(parsed["version"], 2, ".github/dependabot.yml must use version: 2")

        valid_intervals = {"daily", "weekly", "monthly"}
        expected_pairs = (
            ("github-actions", "/"),
            ("npm", "/"),
            ("npm", "/video_engine"),
            ("npm", "/workers/push-reminders"),
            ("npm", "/workers/ops-cron"),
            ("pip", "/"),
            ("pre-commit", "/"),
        )

        entries_by_pair: dict[tuple[str | None, str | None], dict] = {}
        for entry in parsed["updates"]:
            pair = (entry["package-ecosystem"], entry["directory"])
            self.assertNotIn(
                pair,
                entries_by_pair,
                f".github/dependabot.yml has duplicate update entry for {pair!r}",
            )
            entries_by_pair[pair] = entry

        for pair in expected_pairs:
            self.assertIn(
                pair,
                entries_by_pair,
                f".github/dependabot.yml must define an update entry for ecosystem/directory {pair!r}",
            )

        for pair in expected_pairs:
            entry = entries_by_pair[pair]
            ecosystem, directory = pair
            interval = entry["schedule"].get("interval")
            self.assertIn(
                interval,
                valid_intervals,
                f".github/dependabot.yml entry {pair!r} must set a valid schedule.interval",
            )
            self.assertEqual(
                interval,
                "weekly",
                f".github/dependabot.yml entry {pair!r} must use a weekly schedule",
            )

            pr_limit = entry["open-pull-requests-limit"]
            self.assertIsInstance(
                pr_limit,
                int,
                f".github/dependabot.yml entry {pair!r} must define open-pull-requests-limit",
            )
            assert isinstance(pr_limit, int)
            self.assertGreaterEqual(
                pr_limit,
                1,
                f".github/dependabot.yml entry {pair!r} open-pull-requests-limit must be >= 1",
            )
            self.assertLessEqual(
                pr_limit,
                5,
                f".github/dependabot.yml entry {pair!r} open-pull-requests-limit must be <= 5",
            )

            prefix = entry["commit-message"].get("prefix")
            if ecosystem == "github-actions":
                self.assertEqual(
                    prefix,
                    "ci",
                    ".github/dependabot.yml github-actions entry must preserve commit-message prefix 'ci'",
                )
            else:
                self.assertEqual(
                    prefix,
                    "deps",
                    f".github/dependabot.yml entry {pair!r} must set commit-message prefix 'deps'",
                )
                self.assertEqual(
                    entry["labels"],
                    ["dependencies"],
                    (
                        f".github/dependabot.yml entry {pair!r} must only use valid existing "
                        "repository labels (['dependencies'])"
                    ),
                )
                self.assertNotIn(
                    ecosystem,
                    entry["labels"],
                    (
                        f".github/dependabot.yml entry {pair!r} must not reference non-existent "
                        f"label {ecosystem!r}"
                    ),
                )
                groups = entry["groups"]
                self.assertGreater(
                    len(groups),
                    0,
                    f".github/dependabot.yml entry {pair!r} must configure grouped minor/patch updates",
                )
                has_minor_patch_group = any(
                    "*" in group_cfg.get("patterns", [])
                    and set(group_cfg.get("update-types", [])) == {"minor", "patch"}
                    for group_cfg in groups.values()
                )
                self.assertTrue(
                    has_minor_patch_group,
                    (
                        f".github/dependabot.yml entry ({ecosystem!r}, {directory!r}) must define "
                        "a group with patterns ['*'] and update-types ['minor', 'patch']"
                    ),
                )

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        for expected in (
            ".github/dependabot.yml",
            "github-actions",
            "/video_engine",
            "/workers/push-reminders",
            "/workers/ops-cron",
            "pip",
            "pre-commit",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r} for Dependabot coverage",
            )

    def test_dependabot_config_parser_handles_formats_and_missing_entries(self):
        sample_config = """
version: 2
updates:
  - package-ecosystem: "npm" # root tooling
    directory: "/"
    schedule:
      interval: weekly
    open-pull-requests-limit: 5 # bounded
    labels: ["dependencies", "npm"]
    groups:
      minor-patch:
        patterns: ["*"]
        update-types: ["minor", "patch"]
    commit-message:
      prefix: "deps"
"""
        parsed = _parse_dependabot_config(sample_config)
        self.assertEqual(parsed["version"], 2)
        self.assertEqual(len(parsed["updates"]), 1)
        entry = parsed["updates"][0]
        self.assertEqual(entry["package-ecosystem"], "npm")
        self.assertEqual(entry["directory"], "/")
        self.assertEqual(entry["schedule"]["interval"], "weekly")
        self.assertEqual(entry["open-pull-requests-limit"], 5)
        self.assertEqual(entry["labels"], ["dependencies", "npm"])
        self.assertEqual(entry["commit-message"]["prefix"], "deps")
        self.assertEqual(
            entry["groups"]["minor-patch"],
            {"patterns": ["*"], "update-types": ["minor", "patch"]},
        )
        pairs = {(u["package-ecosystem"], u["directory"]) for u in parsed["updates"]}
        self.assertNotIn(("pip", "/"), pairs)
        self.assertNotIn(("npm", "/video_engine"), pairs)

    def test_sync_automation_pr_action_hardens_tokens_lease_and_pr_body(self):
        self.assertTrue(
            SYNC_AUTOMATION_PR_ACTION_PATH.is_file(),
            ".github/actions/sync-automation-pr/action.yml must exist",
        )
        action_text = SYNC_AUTOMATION_PR_ACTION_PATH.read_text(encoding="utf-8")

        self.assertIn("using: composite", action_text)
        for required_input in (
            "branch:",
            "add-paths:",
            "commit-message:",
            "pr-title:",
            "pr-body-file:",
            "base-branch:",
            "pr-auto-update-token:",
            "default-github-token:",
        ):
            self.assertIn(
                required_input,
                action_text,
                f"sync-automation-pr action must declare input {required_input!r}",
            )

        # Every input must be bound via step env, not interpolated directly in run
        run_marker = "\n      run: |"
        self.assertIn(run_marker, action_text)
        env_and_before, run_block = action_text.split(run_marker, 1)
        for env_binding in (
            "BRANCH: ${{ inputs.branch }}",
            "ADD_PATHS: ${{ inputs.add-paths }}",
            "COMMIT_MESSAGE: ${{ inputs.commit-message }}",
            "PR_TITLE: ${{ inputs.pr-title }}",
            "PR_BODY_FILE: ${{ inputs.pr-body-file }}",
            "BASE_BRANCH: ${{ inputs.base-branch }}",
            "PR_AUTO_UPDATE_TOKEN: ${{ inputs.pr-auto-update-token }}",
            "DEFAULT_GITHUB_TOKEN: ${{ inputs.default-github-token }}",
        ):
            self.assertIn(
                env_binding,
                env_and_before,
                f"sync-automation-pr action must bind {env_binding!r} via step env",
            )
        self.assertNotIn(
            "${{ inputs.",
            run_block,
            "sync-automation-pr action must not interpolate ${{ inputs.* }} directly inside run",
        )

        # Prefer PR_AUTO_UPDATE_TOKEN with GITHUB_TOKEN fallback + ::warning::
        self.assertRegex(
            run_block,
            r'if \[ -n "\$PR_AUTO_UPDATE_TOKEN" \]; then\s+export GH_TOKEN="\$PR_AUTO_UPDATE_TOKEN"',
            "sync-automation-pr action must prefer PR_AUTO_UPDATE_TOKEN for GH_TOKEN",
        )
        self.assertRegex(
            run_block,
            r'export GH_TOKEN="\$DEFAULT_GITHUB_TOKEN"\s+echo "::warning::',
            "sync-automation-pr action must emit a ::warning:: when falling back to GITHUB_TOKEN",
        )

        # Bot git identity, branch reset, safe pathspec staging (no eval), and commit
        self.assertIn('git config user.name "github-actions[bot]"', run_block)
        self.assertIn(
            'git config user.email "41898282+github-actions[bot]@users.noreply.github.com"',
            run_block,
        )
        self.assertIn('git checkout -B "$BRANCH"', run_block)
        self.assertIn('git add -- "${PATHSPECS[@]}"', run_block)
        self.assertNotRegex(
            run_block,
            r"\beval\b",
            "sync-automation-pr action must not use eval when staging pathspecs",
        )
        self.assertIn('git commit -m "$COMMIT_MESSAGE"', run_block)

        # Mask both the base64 Basic Auth credential and the full AUTH_HEADER before remote git ops
        auth_b64_mask_match = re.search(
            r'echo "::add-mask::\$AUTH_B64"',
            run_block,
        )
        auth_header_mask_match = re.search(
            r'echo "::add-mask::\$AUTH_HEADER"',
            run_block,
        )
        self.assertIsNotNone(
            auth_b64_mask_match,
            "sync-automation-pr action must mask base64 AUTH_B64 via ::add-mask::",
        )
        self.assertIsNotNone(
            auth_header_mask_match,
            "sync-automation-pr action must mask AUTH_HEADER via ::add-mask::",
        )

        # Resolve remote SHA and fetch remote branch with ephemeral auth header before --force-with-lease
        auth_prefix = (
            r"GIT_CONFIG_COUNT=1\s+\\\s+"
            r'GIT_CONFIG_KEY_0="http\.https://github\.com/\.extraheader"\s+\\\s+'
            r'GIT_CONFIG_VALUE_0="\$AUTH_HEADER"\s+\\\s+'
        )
        ls_remote_match = re.search(
            auth_prefix + r'git ls-remote --heads origin "refs/heads/\$BRANCH"',
            run_block,
        )
        self.assertIsNotNone(
            ls_remote_match,
            "sync-automation-pr action must query remote branch SHA with ephemeral GIT_CONFIG_* auth",
        )
        fetch_match = re.search(
            auth_prefix
            + r'git fetch --no-tags --depth=1 origin "\+refs/heads/\$BRANCH:refs/remotes/origin/\$BRANCH"',
            run_block,
        )
        self.assertIsNotNone(
            fetch_match,
            "sync-automation-pr action must fetch the remote sync branch ref with --no-tags --depth=1 and ephemeral GIT_CONFIG_* auth",
        )
        push_match = re.search(
            auth_prefix
            + r'git push --force-with-lease="refs/heads/\$BRANCH:\$REMOTE_SHA" origin "\$BRANCH"',
            run_block,
        )
        self.assertIsNotNone(
            push_match,
            "sync-automation-pr action must push with explicit --force-with-lease ref and REMOTE_SHA",
        )
        self.assertNotIn(
            'git push --force-with-lease origin "$BRANCH"',
            run_block,
            "sync-automation-pr action must not use bare --force-with-lease without explicit REMOTE_SHA",
        )
        assert (
            auth_b64_mask_match is not None
            and auth_header_mask_match is not None
            and ls_remote_match is not None
            and fetch_match is not None
            and push_match is not None
        )
        self.assertLess(
            auth_b64_mask_match.start(),
            ls_remote_match.start(),
            "::add-mask::$AUTH_B64 must run before git ls-remote",
        )
        self.assertLess(
            auth_header_mask_match.start(),
            ls_remote_match.start(),
            "::add-mask::$AUTH_HEADER must run before git ls-remote",
        )
        self.assertLess(
            ls_remote_match.start(),
            fetch_match.start(),
            "git ls-remote must run before git fetch",
        )
        self.assertLess(
            fetch_match.start(),
            push_match.start(),
            "git fetch must run before git push --force-with-lease",
        )

        # PR body uses --body-file for both edit and create and never passes literal \n in --body
        self.assertNotRegex(
            run_block,
            r"--body\s+\"[^\"]*\\n",
            "sync-automation-pr action must not pass literal \\n escape sequences in --body",
        )
        self.assertRegex(
            run_block,
            r'gh pr edit\b[^\n]*--body-file "\$PR_BODY_FILE"',
            "gh pr edit must refresh existing PR descriptions via --body-file",
        )
        self.assertRegex(
            run_block,
            r'gh pr create\b[\s\S]*--body-file "\$PR_BODY_FILE"',
            "gh pr create must pass the multiline description via --body-file",
        )

    def test_weekly_fixtures_sync_hardens_git_push_token_and_pr_body(self):
        self.assertTrue(
            WEEKLY_FIXTURES_SYNC_WORKFLOW_PATH.is_file(),
            ".github/workflows/weekly_fixtures_sync.yml must exist",
        )
        workflow_text = WEEKLY_FIXTURES_SYNC_WORKFLOW_PATH.read_text(encoding="utf-8")

        # Top-level permissions remain read-only; write permissions stay job-scoped
        jobs_start = workflow_text.index("\njobs:\n")
        top_level_block = workflow_text[:jobs_start]
        self.assertIn("permissions:\n  contents: read", top_level_block)
        self.assertNotIn("contents: write", top_level_block)
        self.assertNotIn("pull-requests: write", top_level_block)

        parsed_perms = _parse_workflow_write_permissions_and_checkouts(workflow_text)
        self.assertFalse(parsed_perms["top_level_contents_write"])
        self.assertIn("sync-fixtures-and-ledger", parsed_perms["jobs"])
        self.assertTrue(parsed_perms["jobs"]["sync-fixtures-and-ledger"]["contents_write"])
        self.assertEqual(
            [flag for _, flag in parsed_perms["jobs"]["sync-fixtures-and-ledger"]["checkouts"]],
            [False],
            "weekly_fixtures_sync.yml must keep persist-credentials: false on actions/checkout",
        )

        # PR body preparation step must use a quoted heredoc with no literal \n in --body
        prep_marker = "- name: Prepare weekly fixtures PR body"
        step_marker = "- name: Commit and open pull request when data files changed"
        self.assertIn(prep_marker, workflow_text)
        self.assertIn(step_marker, workflow_text)
        prep_start = workflow_text.index(prep_marker)
        step_start = workflow_text.index(step_marker)
        self.assertLess(
            prep_start,
            step_start,
            "weekly_fixtures_sync.yml must prepare the PR body before calling sync-automation-pr",
        )
        prep_block = workflow_text[prep_start:step_start]
        step_block = workflow_text[step_start:]

        self.assertIn("if: steps.changes.outputs.has_changes == 'true'", prep_block)
        self.assertIn("<<'EOF'", prep_block, "weekly_fixtures_sync.yml must use a quoted heredoc")
        self.assertIn("/tmp/weekly_fixtures_pr_body.md", prep_block)
        self.assertNotRegex(
            workflow_text,
            r"--body\s+\"[^\"]*\\n",
            "weekly_fixtures_sync.yml must not pass literal \\n escape sequences in --body",
        )

        # Commit and PR step must delegate to ./.github/actions/sync-automation-pr with expected inputs
        self.assertIn("if: steps.changes.outputs.has_changes == 'true'", step_block)
        self.assertIn("uses: ./.github/actions/sync-automation-pr", step_block)
        for expected_input in (
            "branch: chore/weekly-fixtures-sync",
            "add-paths: 'data/raw_api/football_data_raw.json data/fixtures_calendar.json data/puzzle_schedule_ledger.json'",
            "commit-message: 'chore(fixtures): weekly fixture calendar and schedule ledger sync'",
            "pr-title: 'chore(fixtures): weekly fixture calendar & schedule ledger sync'",
            "pr-body-file: /tmp/weekly_fixtures_pr_body.md",
            "pr-auto-update-token: ${{ secrets.PR_AUTO_UPDATE_TOKEN }}",
            "default-github-token: ${{ secrets.GITHUB_TOKEN }}",
        ):
            self.assertIn(
                expected_input,
                step_block,
                f"weekly_fixtures_sync.yml must pass {expected_input!r} to sync-automation-pr",
            )
        self.assertNotIn("git push --force-with-lease", step_block)
        self.assertNotIn("gh pr create", step_block)

    def test_sync_approved_overrides_hardens_triggers_tokens_lease_and_fail_closed(self):
        self.assertTrue(
            SYNC_APPROVED_OVERRIDES_WORKFLOW_PATH.is_file(),
            ".github/workflows/sync_approved_overrides.yml must exist",
        )
        workflow_text = SYNC_APPROVED_OVERRIDES_WORKFLOW_PATH.read_text(encoding="utf-8")

        # Top-level permissions remain read-only; write permissions stay job-scoped
        jobs_start = workflow_text.index("\njobs:\n")
        top_level_block = workflow_text[:jobs_start]
        self.assertIn("permissions:\n  contents: read", top_level_block)
        self.assertNotIn("contents: write", top_level_block)
        self.assertNotIn("pull-requests: write", top_level_block)

        # pull_request trigger, env.SYNC_TRACKED_PATHS, git status --porcelain, and add-paths
        # must stay aligned with both ledger constants in scripts/verify_daily_puzzles.py
        from scripts.verify_daily_puzzles import (
            DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH,
            DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH,
        )

        required_ledgers = (
            os.path.relpath(DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH, REPO_ROOT).replace(os.sep, "/"),
            os.path.relpath(DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH, REPO_ROOT).replace(
                os.sep, "/"
            ),
        )
        parsed_paths = _validate_sync_approved_overrides_pathspecs(workflow_text, required_ledgers)
        self.assertEqual(
            parsed_paths["pull_request_paths"],
            [
                "daily_*_games.csv",
                "data/approved_override_ledger.json",
                "data/approved_league_review_ledger.json",
                "data/player_career_stats_summary.json",
                "games/league-packs/**",
                "games/pools/**",
            ],
        )
        self.assertEqual(
            parsed_paths["env_sync_tracked_paths"],
            [
                "daily_*_games.csv",
                "data/approved_override_ledger.json",
                "data/approved_league_review_ledger.json",
                "data/player_career_stats_summary.json",
                "games/league-packs/",
                "games/pools/",
            ],
        )

        parsed_perms = _parse_workflow_write_permissions_and_checkouts(workflow_text)
        self.assertFalse(parsed_perms["top_level_contents_write"])
        self.assertIn("sync-approved-overrides", parsed_perms["jobs"])
        self.assertTrue(parsed_perms["jobs"]["sync-approved-overrides"]["contents_write"])
        self.assertEqual(
            [flag for _, flag in parsed_perms["jobs"]["sync-approved-overrides"]["checkouts"]],
            [False],
            "sync-approved-overrides must keep persist-credentials: false on actions/checkout",
        )
        self.assertIn("mark-overrides-applied", parsed_perms["jobs"])
        self.assertFalse(parsed_perms["jobs"]["mark-overrides-applied"]["contents_write"])
        self.assertEqual(
            [flag for _, flag in parsed_perms["jobs"]["mark-overrides-applied"]["checkouts"]],
            [False],
            "mark-overrides-applied must keep persist-credentials: false on actions/checkout",
        )

        # Inspect sync-approved-overrides job block
        mark_job_marker = "\n  mark-overrides-applied:\n"
        self.assertIn(mark_job_marker, workflow_text)
        sync_job_block = workflow_text[jobs_start : workflow_text.index(mark_job_marker)]
        mark_job_block = workflow_text[workflow_text.index(mark_job_marker) :]

        # Fail closed when ADMIN_API_TOKEN is empty (no silent exit 0)
        self.assertRegex(
            sync_job_block,
            r'if \[ -z "\$ADMIN_API_TOKEN" \]; then\s+echo "::error::[^\n]+"\s*>&2\s+exit 1\s+fi',
            "sync-approved-overrides must emit ::error:: and exit 1 when ADMIN_API_TOKEN is empty",
        )
        self.assertNotRegex(
            sync_job_block,
            r'if \[ -z "\$ADMIN_API_TOKEN" \]; then[\s\S]*?exit 0[\s\S]*?fi',
            "sync-approved-overrides must not exit 0 when ADMIN_API_TOKEN is missing",
        )

        # Inspect the preparation and commit/PR steps
        prep_marker = "- name: Prepare override PR body and clean non-override files"
        step_marker = "- name: Commit and open or update Pull Request"
        self.assertIn(prep_marker, sync_job_block)
        self.assertIn(step_marker, sync_job_block)
        prep_start = sync_job_block.index(prep_marker)
        step_start = sync_job_block.index(step_marker)
        self.assertLess(
            prep_start,
            step_start,
            "sync_approved_overrides.yml must prepare the override PR body before calling sync-automation-pr",
        )
        prep_block = sync_job_block[prep_start:step_start]
        step_block = sync_job_block[step_start:]

        self.assertIn("if: steps.changes.outputs.has_changes == 'true'", prep_block)
        self.assertIn(
            "git checkout -- 'games/' ':!games/league-packs/' ':!games/pools/' es/games/ sitemap.xml 2>/dev/null || true",
            prep_block,
        )
        self.assertNotIn("git add", prep_block)
        self.assertIn("scripts/sync_override_manifests.py prepare-pr-body", prep_block)
        self.assertIn("/tmp/override_pr_body.md", prep_block)
        sync_script_text = (REPO_ROOT / "scripts" / "sync_override_manifests.py").read_text(
            encoding="utf-8"
        )
        self.assertIn("OVERRIDE_SYNC_MANIFEST_START", sync_script_text)
        self.assertIn("REVIEW_SYNC_MANIFEST_START", sync_script_text)

        # Commit and PR step must delegate to ./.github/actions/sync-automation-pr with expected inputs
        self.assertIn("if: steps.changes.outputs.has_changes == 'true'", step_block)
        self.assertIn("uses: ./.github/actions/sync-automation-pr", step_block)
        self.assertNotIn("GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}", step_block)
        for expected_input in (
            "branch: chore/sync-approved-overrides",
            "add-paths: ${{ env.SYNC_TRACKED_PATHS }}",
            "commit-message: 'chore(overrides): sync human-approved AI VAR overrides & puzzle reviews into daily CSVs'",
            "pr-title: 'chore(overrides): sync human-approved AI VAR overrides & puzzle reviews'",
            "pr-body-file: /tmp/override_pr_body.md",
            "pr-auto-update-token: ${{ secrets.PR_AUTO_UPDATE_TOKEN }}",
            "default-github-token: ${{ secrets.GITHUB_TOKEN }}",
        ):
            self.assertIn(
                expected_input,
                step_block,
                f"sync_approved_overrides.yml must pass {expected_input!r} to sync-automation-pr",
            )
        self.assertNotIn("git push --force-with-lease", step_block)
        self.assertNotIn("gh pr create", step_block)

        # mark-overrides-applied must enforce same-repository merge guard
        self.assertIn(
            "github.event.pull_request.head.repo.full_name == github.repository",
            mark_job_block,
            "mark-overrides-applied must verify head.repo.full_name == github.repository",
        )
        self.assertIn(
            "github.event.pull_request.merged == true",
            mark_job_block,
            "mark-overrides-applied must verify pull_request.merged == true",
        )
        self.assertIn(
            "github.event.pull_request.head.ref == 'chore/sync-approved-overrides'",
            mark_job_block,
            "mark-overrides-applied must verify head.ref == 'chore/sync-approved-overrides'",
        )

    def test_sync_approved_overrides_pathspec_parity_detects_ledger_omission_and_drift(self):
        """Parity validator fails immediately if a ledger path is omitted or any pathspec list diverges."""
        from scripts.verify_daily_puzzles import (
            DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH,
            DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH,
        )

        workflow_text = SYNC_APPROVED_OVERRIDES_WORKFLOW_PATH.read_text(encoding="utf-8")
        required_ledgers = (
            os.path.relpath(DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH, REPO_ROOT).replace(os.sep, "/"),
            os.path.relpath(DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH, REPO_ROOT).replace(
                os.sep, "/"
            ),
        )

        # 1. Missing league review ledger from on.pull_request.paths
        missing_from_pr = workflow_text.replace(
            "      - 'data/approved_league_review_ledger.json'\n", ""
        )
        with self.assertRaises(AssertionError):
            _validate_sync_approved_overrides_pathspecs(missing_from_pr, required_ledgers)

        # 2. Missing league review ledger from env.SYNC_TRACKED_PATHS
        missing_from_env = workflow_text.replace(" data/approved_league_review_ledger.json", "")
        with self.assertRaises(AssertionError):
            _validate_sync_approved_overrides_pathspecs(missing_from_env, required_ledgers)

        # 3. Hardcoded add-paths bypassing env.SYNC_TRACKED_PATHS
        hardcoded_add_paths = workflow_text.replace(
            "add-paths: ${{ env.SYNC_TRACKED_PATHS }}",
            "add-paths: 'daily_*_games.csv data/approved_override_ledger.json'",
        )
        with self.assertRaises(AssertionError):
            _validate_sync_approved_overrides_pathspecs(hardcoded_add_paths, required_ledgers)

        # 4. Hardcoded git status bypassing SYNC_TRACKED_PATHS
        hardcoded_git_status = workflow_text.replace(
            "done < <(printf '%s\\n' \"$SYNC_TRACKED_PATHS\" | tr ' \\t' '\\n')",
            "done < <(printf '%s\\n' 'daily_*_games.csv')",
        )
        with self.assertRaises(AssertionError):
            _validate_sync_approved_overrides_pathspecs(hardcoded_git_status, required_ledgers)

        # 5. Reintroduced ad-hoc git add in PR preparation step
        reintroduced_git_add = workflow_text.replace(
            "git checkout -- 'games/' ':!games/league-packs/' ':!games/pools/' es/games/ sitemap.xml 2>/dev/null || true",
            "git checkout -- 'games/' ':!games/league-packs/' ':!games/pools/' es/games/ sitemap.xml 2>/dev/null || true\n          git add -- data/approved_league_review_ledger.json 2>/dev/null || true",
        )
        with self.assertRaises(AssertionError):
            _validate_sync_approved_overrides_pathspecs(reintroduced_git_add, required_ledgers)

        # 6. Missing dirty-ledger fail-closed guard in fallback step
        missing_guard = workflow_text.replace(
            "DIRTY_LEDGERS=\"$(git status --porcelain -- 'data/approved_*_ledger.json')\"",
            "DIRTY_LEDGERS=''",
        )
        with self.assertRaises(AssertionError):
            _validate_sync_approved_overrides_pathspecs(missing_guard, required_ledgers)

    def test_sync_approved_overrides_shell_guards_detect_ledger_only_change_and_fail_closed(self):
        """Ledger-only changes to data/approved_league_review_ledger.json trigger has_changes=true and fail closed on fallback."""
        workflow_text = SYNC_APPROVED_OVERRIDES_WORKFLOW_PATH.read_text(encoding="utf-8")
        parsed = _parse_sync_approved_overrides_pathspecs(workflow_text)
        env_paths_str = " ".join(parsed["env_sync_tracked_paths"])

        with tempfile.TemporaryDirectory() as tmpdir:
            repo = Path(tmpdir)
            subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
            subprocess.run(["git", "config", "user.name", "Test"], cwd=repo, check=True)
            subprocess.run(
                ["git", "config", "user.email", "test@example.com"], cwd=repo, check=True
            )
            (repo / "data").mkdir()
            (repo / "data" / "approved_override_ledger.json").write_text(
                '{"entries": []}\n', encoding="utf-8"
            )
            (repo / "data" / "approved_league_review_ledger.json").write_text(
                '{"entries": []}\n', encoding="utf-8"
            )
            subprocess.run(["git", "add", "."], cwd=repo, check=True)
            subprocess.run(["git", "commit", "-q", "-m", "init"], cwd=repo, check=True)

            # Modify only data/approved_league_review_ledger.json
            (repo / "data" / "approved_league_review_ledger.json").write_text(
                '{"entries": [{"id": 1}]}\n', encoding="utf-8"
            )

            # 1. Verify SYNC_TRACKED_PATHS git status detects the ledger-only change
            detect_script = textwrap.dedent("""\
                set -euo pipefail
                PATHSPECS=()
                while IFS= read -r token; do
                  [ -n "$token" ] && PATHSPECS+=("$token")
                done < <(printf '%s\\n' "$SYNC_TRACKED_PATHS" | tr ' \\t' '\\n')
                git status --porcelain -- "${PATHSPECS[@]}"
            """)
            res = subprocess.run(
                ["bash", "-c", detect_script],
                cwd=repo,
                env={**os.environ, "SYNC_TRACKED_PATHS": env_paths_str},
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertIn("data/approved_league_review_ledger.json", res.stdout)

            # 2. Verify fallback dirty-ledger guard fails closed when either ledger is dirty
            guard_script = textwrap.dedent("""\
                set -euo pipefail
                DIRTY_LEDGERS="$(git status --porcelain -- 'data/approved_*_ledger.json')"
                if [ -n "$DIRTY_LEDGERS" ]; then
                  echo "::error::Refusing to stamp Applied Date while ledger files have uncommitted changes:" >&2
                  echo "$DIRTY_LEDGERS" >&2
                  exit 1
                fi
            """)
            guard_dirty = subprocess.run(
                ["bash", "-c", guard_script],
                cwd=repo,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertNotEqual(guard_dirty.returncode, 0)
            self.assertIn("data/approved_league_review_ledger.json", guard_dirty.stderr)

            # 3. Clean ledger -> guard exits 0
            subprocess.run(
                ["git", "checkout", "--", "data/approved_league_review_ledger.json"],
                cwd=repo,
                check=True,
            )
            guard_clean = subprocess.run(
                ["bash", "-c", guard_script],
                cwd=repo,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(guard_clean.returncode, 0)

    def test_fetch_footballer_broll_caches_pip_pins_ytdlp_and_uses_sync_automation_pr(self):
        self.assertTrue(
            FETCH_FOOTBALLER_BROLL_WORKFLOW_PATH.is_file(),
            ".github/workflows/fetch_footballer_broll.yml must exist",
        )
        workflow_text = FETCH_FOOTBALLER_BROLL_WORKFLOW_PATH.read_text(encoding="utf-8")

        # Top-level permissions remain read-only; write permissions stay job-scoped
        jobs_start = workflow_text.index("\njobs:\n")
        top_level_block = workflow_text[:jobs_start]
        self.assertIn("permissions:\n  contents: read", top_level_block)
        self.assertNotIn("contents: write", top_level_block)
        self.assertNotIn("pull-requests: write", top_level_block)

        parsed_perms = _parse_workflow_write_permissions_and_checkouts(workflow_text)
        self.assertFalse(parsed_perms["top_level_contents_write"])
        self.assertIn("fetch-footballer-broll", parsed_perms["jobs"])
        self.assertTrue(parsed_perms["jobs"]["fetch-footballer-broll"]["contents_write"])
        self.assertEqual(
            [flag for _, flag in parsed_perms["jobs"]["fetch-footballer-broll"]["checkouts"]],
            [False],
            "fetch_footballer_broll.yml must keep persist-credentials: false on actions/checkout",
        )

        # fetch_footballer_broll.yml must delegate filtered pip-pipeline setup/caching to setup-python-pipeline
        self.assertNotIn(
            "cache: 'pip'",
            workflow_text,
            "fetch_footballer_broll.yml must not enable broad cache: 'pip'",
        )
        self.assertNotIn(
            "cache-dependency-path: 'requirements.txt'",
            workflow_text,
            "fetch_footballer_broll.yml must not cache pip against full requirements.txt",
        )
        self.assertIn(
            "uses: ./.github/actions/setup-python-pipeline",
            workflow_text,
            "fetch_footballer_broll.yml must invoke ./.github/actions/setup-python-pipeline",
        )

        # yt-dlp must be pinned to an exact version
        self.assertRegex(
            workflow_text,
            r"pip install[^\n]*\byt-dlp==[0-9]+(?:\.[0-9]+)+",
            "fetch_footballer_broll.yml must pin yt-dlp to an exact ==<version> release",
        )
        self.assertNotRegex(
            workflow_text,
            r"pip install[^\n]*\byt-dlp(?:\s|$)",
            "fetch_footballer_broll.yml must not install unpinned yt-dlp",
        )

        # PR body preparation step must run before delegating to sync-automation-pr
        prep_marker = "- name: Prepare footballer b-roll PR body"
        step_marker = "- name: Commit and open pull request for newly fetched b-roll clips"
        self.assertIn(prep_marker, workflow_text)
        self.assertIn(step_marker, workflow_text)
        prep_start = workflow_text.index(prep_marker)
        step_start = workflow_text.index(step_marker)
        self.assertLess(
            prep_start,
            step_start,
            "fetch_footballer_broll.yml must prepare the PR body before calling sync-automation-pr",
        )
        prep_block = workflow_text[prep_start:step_start]
        step_block = workflow_text[step_start:]

        expected_if = "if: steps.changes.outputs.has_changes == 'true' && github.event.inputs.dry_run != 'true'"
        self.assertIn(expected_if, prep_block)
        self.assertIn("scripts/format_broll_workflow_outputs.py pr-body", prep_block)
        self.assertIn("/tmp/footballer_broll_pr_body.md", prep_block)
        self.assertIn("/tmp/footballer_broll_summary.json", prep_block)

        # Commit and PR step must delegate to ./.github/actions/sync-automation-pr with expected inputs
        self.assertIn(expected_if, step_block)
        self.assertIn("uses: ./.github/actions/sync-automation-pr", step_block)
        for expected_input in (
            "branch: chore/footballer-broll-sync",
            "add-paths: 'assets/broll/ assets/audio/'",
            "commit-message: 'chore(broll): add watermark-free 9:16 footballer b-roll clips'",
            "pr-title: 'chore(broll): add watermark-free 9:16 footballer b-roll clips'",
            "pr-body-file: /tmp/footballer_broll_pr_body.md",
            "pr-auto-update-token: ${{ secrets.PR_AUTO_UPDATE_TOKEN }}",
            "default-github-token: ${{ secrets.GITHUB_TOKEN }}",
        ):
            self.assertIn(
                expected_input,
                step_block,
                f"fetch_footballer_broll.yml must pass {expected_input!r} to sync-automation-pr",
            )
        self.assertNotIn("git push --force-with-lease", step_block)
        self.assertNotIn("gh pr create", step_block)

    def test_deploy_workflow_gates_releases_on_reusable_ci_and_lint_workflows(self):
        for name, path in (
            ("ci.yml", CI_WORKFLOW_PATH),
            ("lint.yml", LINT_WORKFLOW_PATH),
        ):
            text = path.read_text(encoding="utf-8")
            on_block = text.split("\npermissions:\n", 1)[0]
            self.assertRegex(
                on_block,
                r"(?m)^  workflow_call:\s*$",
                f".github/workflows/{name} must declare a workflow_call trigger",
            )
            self.assertRegex(
                on_block,
                r"(?m)^  pull_request:\s*$",
                f".github/workflows/{name} must keep its pull_request trigger",
            )
            self.assertRegex(
                on_block,
                r"(?m)^  workflow_dispatch:\s*$",
                f".github/workflows/{name} must keep its workflow_dispatch trigger",
            )
            self.assertNotRegex(
                on_block,
                r"(?m)^  push:\s*$",
                (
                    f".github/workflows/{name} must not declare a redundant push trigger; "
                    "main pushes run via deploy.yml reusable workflow gates"
                ),
            )
            self.assertIn("permissions:\n  contents: read", text)
            self.assertNotIn(
                "group: ${{ github.workflow }}-",
                text,
                (
                    f".github/workflows/{name} must use a workflow-specific concurrency group "
                    "prefix instead of github.workflow so workflow_call from deploy.yml does not deadlock"
                ),
            )

        deploy_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")
        deploy_blocks = _parse_workflow_job_blocks(deploy_text)
        caller_jobs = _parse_reusable_workflow_caller_jobs(deploy_text)

        self.assertEqual(
            caller_jobs.get("ci_gate"),
            "./.github/workflows/ci.yml",
            "deploy.yml must define ci_gate calling ./.github/workflows/ci.yml",
        )
        self.assertEqual(
            caller_jobs.get("lint_gate"),
            "./.github/workflows/lint.yml",
            "deploy.yml must define lint_gate calling ./.github/workflows/lint.yml",
        )

        for gate_job in ("ci_gate", "lint_gate"):
            gate_block = deploy_blocks[gate_job]
            self.assertRegex(
                gate_block,
                r"(?m)^\s+if:\s*github\.event_name != 'pull_request'\s*$",
                f"{gate_job} must run on push, workflow_dispatch, and schedule (all non-pull_request events)",
            )

        for release_job in ("deploy", "deploy_gas", "deploy_gas_outreach"):
            block = deploy_blocks[release_job]
            self.assertRegex(
                block,
                r"(?m)^\s+-\s*ci_gate\s*$",
                f"{release_job} must declare ci_gate in needs",
            )
            self.assertRegex(
                block,
                r"(?m)^\s+-\s*lint_gate\s*$",
                f"{release_job} must declare lint_gate in needs",
            )
            self.assertIn(
                "!cancelled()",
                block,
                f"{release_job} must guard against cancelled upstream jobs",
            )
            self.assertIn(
                "needs.ci_gate.result == 'success' && needs.lint_gate.result == 'success'",
                block,
                f"{release_job} must require ci_gate and lint_gate to succeed",
            )
            self.assertNotIn(
                "needs.ci_gate.result == 'skipped'",
                block,
                f"{release_job} must never accept a skipped ci_gate",
            )
            self.assertNotIn(
                "needs.lint_gate.result == 'skipped'",
                block,
                f"{release_job} must never accept a skipped lint_gate",
            )

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        for expected in (
            "ci_gate",
            "lint_gate",
            "workflow_call",
            "workflow_dispatch",
            "Rulesets",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r} for the unified release gate",
            )

    def test_split_predeploy_and_serialized_production_deploy_concurrency(self):
        deploy_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        lint_text = LINT_WORKFLOW_PATH.read_text(encoding="utf-8")
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")

        # 1. deploy.yml top-level concurrency cancels pull_request only and isolates push/workflow_dispatch by run_id
        top_level_block = deploy_text.split("\njobs:\n", 1)[0]
        self.assertRegex(
            top_level_block,
            r"(?ms)^concurrency:\n"
            r"  group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name == 'pull_request' && format\('pr-\{0\}', github\.head_ref\) \|\| format\('run-\{0\}', github\.run_id\) \}\}\n"
            r"  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$",
            "deploy.yml top-level concurrency must restrict cancel-in-progress strictly to pull_request and isolate non-PR runs by run_id",
        )

        deploy_blocks = _parse_workflow_job_blocks(deploy_text)

        # 2. Pre-deploy verification jobs each declare a distinct job-level group cancelling push while isolating workflow_dispatch via run_id
        predeploy_expected = {
            "detect_changes": "deploy-pre-detect-changes-",
            "compile_and_stage": "deploy-pre-compile-and-stage-",
            "attest_site": "deploy-pre-attest-site-",
            "verify_daily_puzzles": "deploy-pre-verify-daily-puzzles-",
            "verify_puzzle_integrity": "deploy-pre-verify-puzzle-integrity-",
        }
        seen_predeploy_prefixes: set[str] = set()
        for job_id, prefix in predeploy_expected.items():
            block = deploy_blocks[job_id]
            expected_group = (
                f"group: {prefix}"
                "${{ github.event_name == 'push' && github.ref || format('run-{0}', github.run_id) }}"
            )
            self.assertIn(
                expected_group,
                block,
                f"deploy.yml job {job_id!r} must declare distinct pre-deploy concurrency group {expected_group!r}",
            )
            self.assertIn(
                "cancel-in-progress: ${{ github.event_name == 'push' }}",
                block,
                f"deploy.yml job {job_id!r} must cancel superseded push runs only",
            )
            seen_predeploy_prefixes.add(prefix)
        self.assertEqual(len(seen_predeploy_prefixes), len(predeploy_expected))

        # 3. All four production publishing jobs declare non-cancelling job-level concurrency
        prod_expected = {
            "deploy_gas": "deploy-prod-gas-${{ github.ref }}",
            "deploy_gas_outreach": "deploy-prod-outreach-${{ github.ref }}",
            "reconcile_outreach_sheets": "deploy-prod-outreach-${{ github.ref }}",
            "deploy": "deploy-prod-hosting-${{ github.ref }}",
        }
        for job_id, expected_group in prod_expected.items():
            block = deploy_blocks[job_id]
            self.assertRegex(
                block,
                rf"(?ms)^    concurrency:\n"
                rf"      group: {re.escape(expected_group)}\n"
                rf"      cancel-in-progress: false$",
                f"deploy.yml production job {job_id!r} must serialize with group {expected_group!r} and cancel-in-progress: false",
            )

        # 4. Reusable workflows ci.yml and lint.yml keep workflow-specific prefixes, cancel PR/push, and isolate workflow_dispatch via run_id
        for wf_name, prefix, wf_text in (
            ("ci.yml", "ci-", ci_text),
            ("lint.yml", "lint-", lint_text),
        ):
            wf_top = wf_text.split("\njobs:\n", 1)[0]
            self.assertRegex(
                wf_top,
                rf"(?ms)^concurrency:\n"
                rf"  group: {re.escape(prefix)}\$\{{\{{ github\.event_name == 'pull_request' && format\('pr-\{{0\}}', github\.head_ref\) \|\| \(github\.event_name == 'push' && github\.ref \|\| format\('run-\{{0\}}', github\.run_id\)\) \}}\}}\n"
                rf"  cancel-in-progress: \$\{{\{{ github\.event_name == 'pull_request' \|\| github\.event_name == 'push' \}}\}}$",
                f".github/workflows/{wf_name} must keep prefix {prefix!r}, cancel pull_request/push, and isolate workflow_dispatch via github.run_id",
            )

        # 5. AGENTS.md documents the split concurrency model and freshness guard
        for token in (
            "deploy-prod-gas-",
            "deploy-prod-outreach-",
            "deploy-prod-hosting-",
            "scripts/check_deploy_freshness.py",
            "github.run_id",
        ):
            self.assertIn(
                token,
                agents_text,
                f"AGENTS.md must document {token!r} for split pre-deploy and production deploy concurrency",
            )

    def test_deploy_workflow_gates_gas_deploys_behind_all_verification_jobs(self):
        deploy_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")
        deploy_blocks = _parse_workflow_job_blocks(deploy_text)

        required_verification_jobs = (
            "detect_changes",
            "compile_and_stage",
            "attest_site",
            "verify_daily_puzzles",
            "verify_puzzle_integrity",
        )

        def _extract_job_needs(job_block: str) -> set[str]:
            inline_match = re.search(r"(?m)^    needs:\s*\[([^\]]+)\]\s*$", job_block)
            if inline_match:
                return {item.strip() for item in inline_match.group(1).split(",") if item.strip()}
            scalar_match = re.search(r"(?m)^    needs:\s*([A-Za-z0-9_-]+)\s*$", job_block)
            if scalar_match:
                return {scalar_match.group(1)}
            block_match = re.search(
                r"(?m)^    needs:[ \t]*\n((?:      -[ \t]*[A-Za-z0-9_-]+[ \t]*(?:\n|$))+)",
                job_block,
            )
            self.assertIsNotNone(block_match, f"Could not parse needs: in job block:\n{job_block}")
            assert block_match is not None
            return set(
                re.findall(r"(?m)^      -[ \t]*([A-Za-z0-9_-]+)[ \t]*$", block_match.group(1))
            )

        for job_id, output_key in (
            ("deploy_gas", "deploy_gas"),
            ("deploy_gas_outreach", "deploy_gas_outreach"),
        ):
            with self.subTest(job=job_id):
                self.assertIn(job_id, deploy_blocks, f"deploy.yml must define {job_id}")
                block = deploy_blocks[job_id]
                needed_jobs = _extract_job_needs(block)
                for upstream in required_verification_jobs:
                    self.assertIn(
                        upstream,
                        needed_jobs,
                        f"{job_id} must declare {upstream!r} in needs",
                    )
                    self.assertIn(
                        f"needs.{upstream}.result == 'success'",
                        block,
                        f"{job_id} must require needs.{upstream}.result == 'success' in if",
                    )
                self.assertIn(
                    "github.event_name != 'pull_request'",
                    block,
                    f"{job_id} must keep its pull_request skip guard",
                )
                self.assertIn(
                    f"needs.detect_changes.outputs.{output_key} == 'true'",
                    block,
                    f"{job_id} must keep its detect_changes.{output_key} output guard",
                )

        # Preserve Firebase Hosting deploy job gating on all five verification jobs + deploy_gas
        deploy_block = deploy_blocks["deploy"]
        deploy_needs = _extract_job_needs(deploy_block)
        for upstream in (*required_verification_jobs, "deploy_gas"):
            self.assertIn(
                upstream,
                deploy_needs,
                f"deploy must declare {upstream!r} in needs",
            )
        self.assertIn(
            "(needs.deploy_gas.result == 'success' || needs.deploy_gas.result == 'skipped')",
            deploy_block,
            "deploy must allow deploy_gas to succeed or be skipped",
        )

    def test_deploy_workflow_uses_per_target_watermarks_and_outreach_secret_gating(self):
        import scripts.deploy_gas as deploy_gas
        import scripts.deploy_gas_outreach as deploy_gas_outreach

        deploy_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")
        deploy_blocks = _parse_workflow_job_blocks(deploy_text)

        # Job names in scripts must match deploy.yml job display names exactly
        self.assertIn(
            f"name: {deploy_gas.DEPLOY_JOB_NAME}",
            deploy_blocks["deploy_gas"],
            "deploy_gas.DEPLOY_JOB_NAME must match deploy.yml deploy_gas job name",
        )
        self.assertIn(
            f"name: {deploy_gas_outreach.DEPLOY_JOB_NAME}",
            deploy_blocks["deploy_gas_outreach"],
            "deploy_gas_outreach.DEPLOY_JOB_NAME must match deploy.yml deploy_gas_outreach job name",
        )

        # detect_changes exposes outreach_secrets_configured without printing raw secrets
        detect_block = deploy_blocks["detect_changes"]
        self.assertIn(
            "outreach_secrets_configured: ${{ steps.outreach_secrets.outputs.outreach_secrets_configured }}",
            detect_block,
            "detect_changes must expose outreach_secrets_configured output",
        )
        self.assertIn(
            "::warning::",
            detect_block,
            "detect_changes must emit a ::warning:: annotation when outreach secrets are unconfigured",
        )

        # deploy_gas_outreach gates automated runs (push and auto_detect_gas dispatches) on
        # outreach_secrets_configured while preserving fail-fast on explicit deploy_gas_outreach: true
        outreach_block = deploy_blocks["deploy_gas_outreach"]
        self.assertIn(
            "((github.event_name == 'workflow_dispatch' && inputs.deploy_gas_outreach == true) || needs.detect_changes.outputs.outreach_secrets_configured == 'true')",
            outreach_block,
            "deploy_gas_outreach must gate automated runs on outreach_secrets_configured and preserve explicit deploy_gas_outreach fail-fast",
        )

        # Firebase Hosting deploy must remain independent of deploy_gas_outreach
        self.assertNotIn(
            "deploy_gas_outreach",
            deploy_blocks["deploy"],
            "deploy must remain independent of deploy_gas_outreach",
        )

        # AGENTS.md must document per-target job watermarks and outreach secret gating
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        for expected in (
            deploy_gas.DEPLOY_JOB_NAME,
            deploy_gas_outreach.DEPLOY_JOB_NAME,
            "GitHub Actions Jobs API",
            "outreach_secrets_configured",
            "workflow_dispatch",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r} for per-target watermarks and outreach secret gating",
            )

    def test_social_workflows_harden_secret_writes_and_cleanup(self):
        workflow_specs = (
            (
                DAILY_SHORTS_WORKFLOW_PATH,
                (
                    (
                        r"printf '%s' \"\$YOUTUBE_TOKEN_JSON\" > private/youtube_token\.json",
                        "chmod 600 private/youtube_token.json",
                    ),
                    (
                        r"printf '%s' \"\$YOUTUBE_TOKEN_BASE64\" \| base64 --decode > private/youtube_token\.pickle",
                        "chmod 600 private/youtube_token.pickle",
                    ),
                    (
                        r"printf '%s' \"\$INSTAGRAM_CONFIG\" > private/instagram_config\.json",
                        "chmod 600 private/instagram_config.json",
                    ),
                    (
                        r"printf '%s' \"\$TIKTOK_CONFIG\" > private/tiktok_config\.json",
                        "chmod 600 private/tiktok_config.json",
                    ),
                    (
                        r"printf '%s' \"\$TIKTOK_BUSINESS_CONFIG\" > private/tiktok_business_config\.json",
                        "chmod 600 private/tiktok_business_config.json",
                    ),
                ),
                (
                    "private/youtube_token.json",
                    "private/youtube_token.pickle",
                    "private/instagram_config.json",
                    "private/tiktok_config.json",
                    "private/tiktok_business_config.json",
                    '"$RUNNER_TEMP/tiktok_config.sha256"',
                ),
                ("- name: Sync Rotated TikTok Secret", "- name: Save Automation State"),
            ),
            (
                AUTO_REPLY_WORKFLOW_PATH,
                (
                    (
                        r"printf '%s' \"\$YOUTUBE_TOKEN_JSON\" > private/youtube_token\.json",
                        "chmod 600 private/youtube_token.json",
                    ),
                    (
                        r"printf '%s' \"\$YOUTUBE_TOKEN_BASE64\" \| base64 --decode > private/youtube_token\.pickle",
                        "chmod 600 private/youtube_token.pickle",
                    ),
                    (
                        r"printf '%s' \"\$INSTAGRAM_CONFIG\" > private/instagram_config\.json",
                        "chmod 600 private/instagram_config.json",
                    ),
                    (
                        r"printf '%s' \"\$TIKTOK_BUSINESS_CONFIG\" > private/tiktok_business_config\.json",
                        "chmod 600 private/tiktok_business_config.json",
                    ),
                ),
                (
                    "private/youtube_token.json",
                    "private/youtube_token.pickle",
                    "private/instagram_config.json",
                    "private/tiktok_business_config.json",
                ),
                ("- name: Save Automation State",),
            ),
        )

        restore_action_path = ACTIONS_DIR / "restore-social-credentials" / "action.yml"
        self.assertTrue(
            restore_action_path.is_file(),
            ".github/actions/restore-social-credentials/action.yml must exist",
        )
        restore_action_text = restore_action_path.read_text(encoding="utf-8")

        # Require umask 077 before creating private/ inside the composite action
        umask_match = re.search(r"(?m)^\s+umask 077\s*$", restore_action_text)
        mkdir_match = re.search(r"(?m)^\s+mkdir -p private\s*$", restore_action_text)
        self.assertIsNotNone(
            umask_match,
            "restore-social-credentials action must set 'umask 077'",
        )
        self.assertIsNotNone(
            mkdir_match,
            "restore-social-credentials action must create private/",
        )
        assert umask_match is not None and mkdir_match is not None
        self.assertLess(
            umask_match.start(),
            mkdir_match.start(),
            "restore-social-credentials action must set 'umask 077' before 'mkdir -p private'",
        )

        # Reject echo-based secret writes/pipes
        self.assertNotRegex(
            restore_action_text,
            r"\becho\b[^\n]*\$\{?(?:YOUTUBE_TOKEN_JSON|YOUTUBE_TOKEN_BASE64|INSTAGRAM_CONFIG|TIKTOK_CONFIG|TIKTOK_BUSINESS_CONFIG)\}?\b[^\n]*(?:>|\|)",
            "restore-social-credentials action must not write or pipe secrets using echo",
        )

        for workflow_path, secret_writes, cleanup_targets, preceding_steps in workflow_specs:
            with self.subTest(workflow=workflow_path.name):
                self.assertTrue(
                    workflow_path.is_file(),
                    f".github/workflows/{workflow_path.name} must exist",
                )
                workflow_text = workflow_path.read_text(encoding="utf-8")

                restore_marker = "- name: Restore API Secrets & Credentials"
                self.assertIn(
                    restore_marker,
                    workflow_text,
                    f"{workflow_path.name} must define {restore_marker!r}",
                )
                restore_start = workflow_text.index(restore_marker)
                next_step_match = re.search(
                    r"\n\s+- name:",
                    workflow_text[restore_start + len(restore_marker) :],
                )
                self.assertIsNotNone(
                    next_step_match,
                    f"{workflow_path.name} must have steps after {restore_marker!r}",
                )
                assert next_step_match is not None
                restore_block = workflow_text[
                    restore_start : restore_start + len(restore_marker) + next_step_match.start()
                ]
                self.assertIn(
                    "uses: ./.github/actions/restore-social-credentials",
                    restore_block,
                    f"{workflow_path.name} must delegate credential restoration to ./.github/actions/restore-social-credentials",
                )
                self.assertIn(
                    "tiktok-business-config: ${{ secrets.TIKTOK_BUSINESS_CONFIG }}",
                    restore_block,
                    f"{workflow_path.name} must pass secrets.TIKTOK_BUSINESS_CONFIG to restore-social-credentials",
                )
                self.assertIn(
                    "require-tiktok-business: ${{ vars.REQUIRE_TIKTOK_AUTO_REPLY == 'true' && 'true' || 'false' }}",
                    restore_block,
                    f"{workflow_path.name} must pass vars.REQUIRE_TIKTOK_AUTO_REPLY via require-tiktok-business",
                )

                if workflow_path == DAILY_SHORTS_WORKFLOW_PATH:
                    auto_reply_marker = "- name: Auto-Reply to Correct Answers on Recent Reels"
                    self.assertIn(
                        auto_reply_marker,
                        workflow_text,
                        f"{workflow_path.name} must define {auto_reply_marker!r}",
                    )
                    auto_reply_start = workflow_text.index(auto_reply_marker)
                    auto_reply_next = re.search(
                        r"\n\s+- name:",
                        workflow_text[auto_reply_start + len(auto_reply_marker) :],
                    )
                    self.assertIsNotNone(
                        auto_reply_next,
                        f"{workflow_path.name} must have steps after {auto_reply_marker!r}",
                    )
                    assert auto_reply_next is not None
                    auto_reply_block = workflow_text[
                        auto_reply_start : auto_reply_start
                        + len(auto_reply_marker)
                        + auto_reply_next.start()
                    ]
                    self.assertIn(
                        "if: (success() || (failure() && steps.record-slot.outputs.instagram_succeeded == 'true')) && steps.resolve-slot.outputs.dry_run != 'true' && steps.slot-guard.outputs.skip != 'true'",
                        auto_reply_block,
                        f"{workflow_path.name} auto-reply step must gate on steps.resolve-slot.outputs.dry_run, slot-guard, and success/instagram_succeeded",
                    )
                    self.assertNotIn(
                        "github.event.inputs.dry_run",
                        auto_reply_block,
                        f"{workflow_path.name} auto-reply step must not gate on raw github.event.inputs.dry_run",
                    )
                    self.assertIn(
                        "REQUIRE_TIKTOK_AUTO_REPLY: ${{ vars.REQUIRE_TIKTOK_AUTO_REPLY == 'true' && 'true' || 'false' }}",
                        auto_reply_block,
                        f"{workflow_path.name} auto-reply step must pass REQUIRE_TIKTOK_AUTO_REPLY in env",
                    )

                # Require printf '%s' + chmod 600 for every secret file in the shared composite action
                for write_pattern, chmod_cmd in secret_writes:
                    write_match = re.search(write_pattern, restore_action_text)
                    self.assertIsNotNone(
                        write_match,
                        f"restore-social-credentials action must write secret with {write_pattern}",
                    )
                    chmod_pos = restore_action_text.find(chmod_cmd)
                    self.assertNotEqual(
                        chmod_pos,
                        -1,
                        f"restore-social-credentials action must enforce {chmod_cmd!r}",
                    )
                    assert write_match is not None
                    self.assertLess(
                        write_match.start(),
                        chmod_pos,
                        f"restore-social-credentials action must run {chmod_cmd!r} after writing the secret file",
                    )

                # Require a trailing if: always() cleanup step after state sync/save
                cleanup_marker = "- name: Clean up API secrets & credentials"
                self.assertIn(
                    cleanup_marker,
                    workflow_text,
                    f"{workflow_path.name} must define {cleanup_marker!r}",
                )
                cleanup_start = workflow_text.index(cleanup_marker)
                for preceding_marker in preceding_steps:
                    self.assertIn(
                        preceding_marker,
                        workflow_text,
                        f"{workflow_path.name} must define {preceding_marker!r}",
                    )
                    self.assertLess(
                        workflow_text.index(preceding_marker),
                        cleanup_start,
                        f"{workflow_path.name} must run {cleanup_marker!r} after {preceding_marker!r}",
                    )

                cleanup_block = workflow_text[cleanup_start:]
                self.assertIsNone(
                    re.search(r"\n\s+- name:", cleanup_block[len(cleanup_marker) :]),
                    f"{workflow_path.name} must place {cleanup_marker!r} as the final step",
                )
                self.assertRegex(
                    cleanup_block,
                    r"(?m)^\s+if:\s*always\(\)\s*$",
                    f"{workflow_path.name} cleanup step must set 'if: always()'",
                )
                self.assertRegex(
                    cleanup_block,
                    r"\brm\s+-f\b",
                    f"{workflow_path.name} cleanup step must remove files with 'rm -f'",
                )
                for target in cleanup_targets:
                    self.assertIn(
                        target,
                        cleanup_block,
                        f"{workflow_path.name} cleanup step must delete {target}",
                    )

    def test_python_target_version_parity_across_python_version_pyproject_and_agents_md(self):
        py_version = PYTHON_VERSION_PATH.read_text(encoding="utf-8").strip()
        version_match = re.fullmatch(r"(\d+)\.(\d+)", py_version)
        self.assertIsNotNone(
            version_match,
            f".python-version must declare a major.minor Python version, got {py_version!r}",
        )
        assert version_match is not None
        expected_ruff_target = f"py{version_match.group(1)}{version_match.group(2)}"

        pyproject_data = tomllib.loads(PYPROJECT_TOML_PATH.read_text(encoding="utf-8"))
        actual_ruff_target = pyproject_data.get("tool", {}).get("ruff", {}).get("target-version")
        self.assertEqual(
            actual_ruff_target,
            expected_ruff_target,
            (
                f"pyproject.toml [tool.ruff] target-version ({actual_ruff_target!r}) must match "
                f".python-version ({py_version!r} -> {expected_ruff_target!r})"
            ),
        )

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        ruff_row_match = re.search(r"(?m)^\| `ruff check \.` \|.*$", agents_text)
        self.assertIsNotNone(
            ruff_row_match,
            "AGENTS.md must contain a verification table row for `ruff check .`",
        )
        assert ruff_row_match is not None
        expected_doc_target = f"`pyproject.toml` (`{expected_ruff_target}`)"
        self.assertIn(
            expected_doc_target,
            ruff_row_match.group(0),
            (
                f"AGENTS.md `ruff check .` row must document {expected_doc_target} "
                f"to match .python-version ({py_version}) and pyproject.toml"
            ),
        )
        self.assertIn(
            f"`.python-version` (`{py_version}`)",
            agents_text,
            f"AGENTS.md must document `.python-version` (`{py_version}`)",
        )

    def test_agents_md_css_build_check_matches_ci_workflow(self):
        ci_blocks = _parse_workflow_job_blocks(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))
        css_job_block = ci_blocks["css-build-check"]
        expected_commands = (
            "npm run build:css",
            "git diff --exit-code games/tailwind.min.css",
            "npm run build:runtime:check",
        )
        for cmd in expected_commands:
            self.assertIn(
                cmd,
                css_job_block,
                f".github/workflows/ci.yml css-build-check job must execute {cmd!r}",
            )

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        section_match = re.search(
            r"(?s)\*\*CSS Build Check \(`css-build-check`\)\*\*.*?(?=\n\d+\.\s+\*\*|\Z)",
            agents_text,
        )
        self.assertIsNotNone(
            section_match,
            "AGENTS.md must document the CSS Build Check (`css-build-check`) job",
        )
        assert section_match is not None
        section_text = section_match.group(0)
        for cmd in expected_commands:
            self.assertIn(
                cmd,
                section_text,
                (
                    f"AGENTS.md `css-build-check` section must document {cmd!r} "
                    "to stay in parity with .github/workflows/ci.yml"
                ),
            )

    def test_agents_md_documents_runtime_sources_and_outputs(self):
        build_runtime_text = BUILD_RUNTIME_JS_PATH.read_text(encoding="utf-8")
        targets_match = re.search(
            r"const STANDALONE_TARGETS = \[(.*?)\n\];",
            build_runtime_text,
            re.DOTALL,
        )
        self.assertIsNotNone(
            targets_match,
            "scripts/build_runtime.js must define STANDALONE_TARGETS",
        )
        assert targets_match is not None
        targets_block = targets_match.group(1)

        standalone_sources: list[str] = []
        for src in re.findall(r"src:\s*'([^']+)'", targets_block):
            if src not in standalone_sources:
                standalone_sources.append(src)
        self.assertGreater(
            len(standalone_sources),
            0,
            "Expected standalone runtime source entries in scripts/build_runtime.js",
        )
        if "src/engines/${game}.js" in targets_block:
            standalone_sources.append("src/engines/*.js")

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        format_note_match = re.search(
            r"(?m)^- After formatting or editing .*$",
            agents_text,
        )
        self.assertIsNotNone(
            format_note_match,
            "AGENTS.md must include the formatting/runtime build note",
        )
        assert format_note_match is not None
        format_note = format_note_match.group(0)

        deploy_note_match = re.search(
            r"(?m)^- If you edit shared runtime assets .*$",
            agents_text,
        )
        self.assertIsNotNone(
            deploy_note_match,
            "AGENTS.md must include the deploy-gate shared runtime asset note",
        )
        assert deploy_note_match is not None
        deploy_note = deploy_note_match.group(0)

        for label, note_text in (
            ("lint/format runtime note", format_note),
            ("deploy-gate runtime note", deploy_note),
        ):
            missing_sources = [src for src in standalone_sources if src not in note_text]
            self.assertEqual(
                missing_sources,
                [],
                (
                    f"AGENTS.md {label} is missing runtime source path(s) from "
                    f"scripts/build_runtime.js: {missing_sources}"
                ),
            )
            self.assertIn(
                "games/footy-shell.{js,min.js}",
                note_text,
                f"AGENTS.md {label} must document `games/footy-shell.{{js,min.js}}` outputs",
            )

    def test_agents_md_documents_all_compile_and_stage_test_suites(self):
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        summary_match = re.search(
            r"(?m)^The `deploy\.yml` stages execute .*$",
            agents_text,
        )
        self.assertIsNotNone(
            summary_match,
            "AGENTS.md must contain the `deploy.yml` stages summary paragraph",
        )
        assert summary_match is not None
        summary_line = summary_match.group(0)

        expected_js_suites: list[str] = []
        expected_py_suites: list[str] = []
        for check in STAGES["compile_and_stage"]:
            if check.runtime == "node":
                for arg in check.args:
                    if arg.startswith("tests/") and arg.endswith(".js"):
                        expected_js_suites.append(Path(arg).name)
            elif check.runtime == "python":
                for arg in check.args:
                    if arg.startswith("tests/") and arg.endswith(".py"):
                        expected_py_suites.append(Path(arg).name)
                    elif _PY_DOTTED_TEST_RE.fullmatch(arg):
                        expected_py_suites.append(arg)

        self.assertEqual(
            expected_js_suites,
            [],
            (
                "scripts/verify_ci.py compile_and_stage must not duplicate JS test suites "
                f"already executed by npm run test:js: {expected_js_suites}"
            ),
        )
        self.assertGreater(
            len(expected_py_suites),
            0,
            "Expected Python test suites in scripts/verify_ci.py compile_and_stage",
        )
        self.assertIn(
            "npm run test:js",
            summary_line,
            "AGENTS.md `deploy.yml` stages summary must note that JS contract suites run via npm run test:js",
        )
        missing_py = [suite for suite in expected_py_suites if suite not in summary_line]
        self.assertEqual(
            missing_py,
            [],
            (
                "AGENTS.md `deploy.yml` stages summary is missing compile_and_stage Python test "
                f"suite(s): {missing_py}"
            ),
        )

    def test_agents_md_documents_all_python_version_workflows(self):
        workflow_files = sorted(
            p for p in WORKFLOWS_DIR.iterdir() if p.is_file() and p.suffix in {".yml", ".yaml"}
        )
        python_version_actions = {
            p.parent.name
            for p in sorted(ACTIONS_DIR.glob("*/action.y*ml"))
            if p.is_file()
            and re.search(
                r"python-version-file:\s*['\"]?\.python-version['\"]?",
                p.read_text(encoding="utf-8"),
            )
        }
        expected_workflows: set[str] = set()
        for p in workflow_files:
            wf_text = p.read_text(encoding="utf-8")
            reads_directly = bool(
                re.search(r"python-version-file:\s*['\"]?\.python-version['\"]?", wf_text)
            )
            reads_via_action = any(
                re.search(rf"uses:\s*\./\.github/actions/{re.escape(action_name)}\b", wf_text)
                for action_name in python_version_actions
            )
            if reads_directly or reads_via_action:
                expected_workflows.add(f".github/workflows/{p.name}")
        self.assertGreater(
            len(expected_workflows),
            0,
            "Expected at least one workflow reading python-version-file: '.python-version'",
        )

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        py_line_match = re.search(r"(?m)^- \*\*Python version\*\*:.*$", agents_text)
        self.assertIsNotNone(
            py_line_match,
            "AGENTS.md must document `- **Python version**:` workflow list",
        )
        assert py_line_match is not None
        documented_workflows = set(
            re.findall(r"\.github/workflows/[A-Za-z0-9_.-]+\.ya?ml", py_line_match.group(0))
        )

        missing = sorted(expected_workflows - documented_workflows)
        extra = sorted(documented_workflows - expected_workflows)
        self.assertEqual(
            missing,
            [],
            f"AGENTS.md `.python-version` workflow list is missing workflow(s): {missing}",
        )
        self.assertEqual(
            extra,
            [],
            (
                "AGENTS.md `.python-version` workflow list includes workflow(s) that do not "
                f"read `.python-version`: {extra}"
            ),
        )

    def test_all_playwright_e2e_suites_use_page_error_guard_and_no_external_route_abort(self):
        test_files = sorted((REPO_ROOT / "tests").glob("test_*.py"))
        self.assertGreaterEqual(
            len(test_files),
            10,
            f"Expected at least 10 tests/test_*.py suites, found {len(test_files)}",
        )
        violations = _find_e2e_runtime_guard_violations(test_files)
        self.assertEqual(
            violations,
            [],
            "Playwright E2E runtime guard violations detected:\n" + "\n".join(violations),
        )

    def test_e2e_runtime_guard_check_rejects_unguarded_suite_and_external_route_abort(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)

            unguarded = tmp_path / "test_unguarded_e2e.py"
            unguarded.write_text(
                "from playwright.sync_api import sync_playwright\n"
                "def run():\n"
                "    with sync_playwright() as p:\n"
                "        b = p.chromium.launch()\n"
                "        page = b.new_page()\n"
                "        page.goto('http://127.0.0.1:8000')\n",
                encoding="utf-8",
            )
            unguarded_violations = _find_e2e_runtime_guard_violations([unguarded])
            self.assertEqual(len(unguarded_violations), 1)
            self.assertIn("without PageErrorGuard", unguarded_violations[0])

            non_e2e_unguarded = tmp_path / "test_accessibility_without_e2e_name.py"
            non_e2e_unguarded.write_text(
                "from tests._playwright_e2e_helpers import install_external_route_blocker\n"
                "def run(context):\n"
                "    install_external_route_blocker(context)\n"
                "    page = context.new_page()\n"
                "    page.goto('http://127.0.0.1:8000')\n",
                encoding="utf-8",
            )
            non_e2e_violations = _find_e2e_runtime_guard_violations([non_e2e_unguarded])
            self.assertEqual(len(non_e2e_violations), 1)
            self.assertIn("without PageErrorGuard", non_e2e_violations[0])

            aborting = tmp_path / "test_external_abort_e2e.py"
            aborting.write_text(
                "from tests._playwright_e2e_helpers import PageErrorGuard\n"
                "LOCAL_HOSTS = {'127.0.0.1', 'localhost'}\n"
                "def setup(ctx):\n"
                "    def _block(route):\n"
                "        if '127.0.0.1' in route.request.url:\n"
                "            route.continue_()\n"
                "        else:\n"
                "            route.abort()\n"
                "    ctx.route('**/*', _block)\n"
                "    page = ctx.new_page()\n"
                "    return page, PageErrorGuard(page)\n",
                encoding="utf-8",
            )
            abort_violations = _find_e2e_runtime_guard_violations([aborting])
            self.assertGreaterEqual(len(abort_violations), 1)
            self.assertTrue(
                any("route.abort()" in v for v in abort_violations),
                f"Expected external route.abort() violation, got: {abort_violations}",
            )

            valid_local_abort = tmp_path / "test_valid_guarded_e2e.py"
            valid_local_abort.write_text(
                "from tests._playwright_e2e_helpers import PlaywrightE2ETestCase\n"
                "class TestSample(PlaywrightE2ETestCase):\n"
                "    def test_ok(self):\n"
                "        page, guard = self.open_isolated_page()\n"
                "        page.route('**/games/puzzles/**', lambda r: r.abort())\n"
                "        guard.assert_no_errors()\n",
                encoding="utf-8",
            )
            self.assertEqual(_find_e2e_runtime_guard_violations([valid_local_abort]), [])

    @staticmethod
    def _extract_job_needs_set(job_block: str) -> set[str]:
        inline_match = re.search(r"(?m)^    needs:\s*\[([^\]]+)\]\s*$", job_block)
        if inline_match:
            return {item.strip() for item in inline_match.group(1).split(",") if item.strip()}
        scalar_match = re.search(r"(?m)^    needs:\s*([A-Za-z0-9_-]+)\s*$", job_block)
        if scalar_match:
            return {scalar_match.group(1)}
        block_match = re.search(
            r"(?m)^    needs:[ \t]*\n((?:      -[ \t]*[A-Za-z0-9_-]+[ \t]*(?:\n|$))+)",
            job_block,
        )
        if block_match is None:
            return set()
        return set(re.findall(r"(?m)^      -[ \t]*([A-Za-z0-9_-]+)[ \t]*$", block_match.group(1)))

    @classmethod
    def _find_workflow_aggregator_violations(
        cls,
        workflow_name: str,
        workflow_text: str,
        aggregator_job_id: str,
        expected_aggregator_name: str,
        *,
        excluded_jobs: set[str] | None = None,
        require_pr_event_guard: bool = False,
    ) -> list[str]:
        violations: list[str] = []
        blocks = _parse_workflow_job_blocks(workflow_text)
        if aggregator_job_id not in blocks:
            return [f"{workflow_name} is missing aggregator job {aggregator_job_id!r}"]

        agg_block = blocks[aggregator_job_id]
        actual_name = extract_job_name(workflow_text, aggregator_job_id)
        if actual_name != expected_aggregator_name:
            violations.append(
                f"{workflow_name} aggregator job {aggregator_job_id!r} has name "
                f"{actual_name!r}, expected {expected_aggregator_name!r}"
            )

        timeouts = _parse_workflow_job_timeouts(workflow_text)
        if timeouts.get(aggregator_job_id) != 5:
            violations.append(
                f"{workflow_name} aggregator job {aggregator_job_id!r} must set timeout-minutes: 5 "
                f"(got {timeouts.get(aggregator_job_id)!r})"
            )

        expected_if = (
            "if: ${{ !cancelled() && github.event_name == 'pull_request' }}"
            if require_pr_event_guard
            else "if: ${{ !cancelled() }}"
        )
        if expected_if not in agg_block:
            violations.append(
                f"{workflow_name} aggregator job {aggregator_job_id!r} must declare {expected_if!r}"
            )
        if "always()" in agg_block:
            violations.append(
                f"{workflow_name} aggregator job {aggregator_job_id!r} must not use always()"
            )

        for forbidden_token in ("actions/checkout@", "pip install", "npm ci", "npm install"):
            if forbidden_token in agg_block:
                violations.append(
                    f"{workflow_name} aggregator job {aggregator_job_id!r} must stay lightweight "
                    f"and avoid {forbidden_token!r}"
                )

        excluded = set(excluded_jobs or set()) | {aggregator_job_id}
        expected_upstream: set[str] = set()
        for job_id, job_block in blocks.items():
            if job_id in excluded:
                continue
            if require_pr_event_guard:
                # Skip jobs explicitly restricted to non-pull_request events in deploy.yml
                if (
                    "github.event_name != 'pull_request'" in job_block
                    or "github.event_name == 'push' || github.event_name == 'workflow_dispatch'"
                    in job_block
                ):
                    continue
            expected_upstream.add(job_id)

        actual_needs = cls._extract_job_needs_set(agg_block)
        missing_needs = sorted(expected_upstream - actual_needs)
        if missing_needs:
            violations.append(
                f"{workflow_name} aggregator job {aggregator_job_id!r} omits verification job(s) "
                f"from needs: {missing_needs}"
            )

        unknown_needs = sorted(actual_needs - set(blocks.keys()))
        if unknown_needs:
            violations.append(
                f"{workflow_name} aggregator job {aggregator_job_id!r} references unknown job(s) "
                f"in needs: {unknown_needs}"
            )

        for upstream in sorted(expected_upstream):
            if f"needs.{upstream}.result" not in agg_block:
                violations.append(
                    f"{workflow_name} aggregator job {aggregator_job_id!r} does not inspect "
                    f"needs.{upstream}.result"
                )

        if '!= "success"' not in agg_block and "!= 'success'" not in agg_block:
            violations.append(
                f"{workflow_name} aggregator job {aggregator_job_id!r} must fail unless every "
                "upstream result is 'success'"
            )

        return violations

    def test_workflow_aggregators_and_main_ruleset_parity(self):
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        lint_text = LINT_WORKFLOW_PATH.read_text(encoding="utf-8")
        deploy_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")

        violations: list[str] = []
        violations.extend(
            self._find_workflow_aggregator_violations(
                "ci.yml",
                ci_text,
                "ci-gate",
                "CI Gate (All Tests & Builds)",
            )
        )
        violations.extend(
            self._find_workflow_aggregator_violations(
                "lint.yml",
                lint_text,
                "lint-gate",
                "Lint Gate (All Checks)",
            )
        )
        violations.extend(
            self._find_workflow_aggregator_violations(
                "deploy.yml",
                deploy_text,
                "deploy-pr-gate",
                "Deploy PR Verification Gate",
                require_pr_event_guard=True,
            )
        )
        self.assertEqual(
            violations,
            [],
            "Workflow aggregator parity violations:\n" + "\n".join(violations),
        )

        self.assertTrue(
            MAIN_RULESET_PATH.is_file(),
            ".github/rulesets/main-branch-protection.json must exist",
        )
        ruleset_spec = load_ruleset_spec(MAIN_RULESET_PATH)
        expected_aggregator_names = [
            "CI Gate (All Tests & Builds)",
            "Lint Gate (All Checks)",
            "Deploy PR Verification Gate",
        ]
        self.assertEqual(
            validate_ruleset_spec(ruleset_spec, expected_contexts=expected_aggregator_names),
            [],
        )
        status_rule = ruleset_spec["rules"][0]["parameters"]
        self.assertIsInstance(status_rule["strict_required_status_checks_policy"], bool)
        self.assertFalse(status_rule["strict_required_status_checks_policy"])
        self.assertEqual(
            [c["context"] for c in status_rule["required_status_checks"]],
            expected_aggregator_names,
        )
        self.assertTrue(
            all(
                c["integration_id"] == GITHUB_ACTIONS_INTEGRATION_ID
                for c in status_rule["required_status_checks"]
            )
        )

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        for expected in (
            *expected_aggregator_names,
            ".github/rulesets/main-branch-protection.json",
            "scripts/sync_branch_protection.py --validate",
            "scripts/sync_branch_protection.py --diff",
            "scripts/sync_branch_protection.py --apply",
            "gh api",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r} for branch protection ruleset parity",
            )

    def test_sync_branch_protection_workflow_hardens_triggers_tokens_and_docs(self):
        self.assertTrue(
            SYNC_BRANCH_PROTECTION_WORKFLOW_PATH.is_file(),
            ".github/workflows/sync_branch_protection.yml must exist",
        )
        workflow_text = SYNC_BRANCH_PROTECTION_WORKFLOW_PATH.read_text(encoding="utf-8")

        # Minimal top-level permissions and non-cancelling concurrency
        self.assertRegex(
            workflow_text,
            r"(?ms)^permissions:\s*\n  contents: read\s*$",
        )
        self.assertRegex(
            workflow_text,
            r"(?ms)^concurrency:\s*\n  group: sync-branch-protection\s*\n  cancel-in-progress: false\s*$",
        )

        # Path-filtered push trigger on main covering ruleset, script, workflow, and aggregators
        for expected_path in (
            ".github/rulesets/main-branch-protection.json",
            "scripts/sync_branch_protection.py",
            ".github/workflows/sync_branch_protection.yml",
            ".github/workflows/ci.yml",
            ".github/workflows/lint.yml",
            ".github/workflows/deploy.yml",
        ):
            self.assertIn(
                f"- '{expected_path}'",
                workflow_text,
                f"sync_branch_protection.yml push.paths must include {expected_path!r}",
            )

        # Daily schedule and manual workflow_dispatch with diff/apply choices defaulting to diff
        self.assertRegex(workflow_text, r"(?m)^\s*-\s*cron:\s*'[^']+'\s*$")
        self.assertIn("workflow_dispatch:", workflow_text)
        self.assertIn("default: 'diff'", workflow_text)
        self.assertRegex(workflow_text, r"(?m)^\s*- diff\s*$")
        self.assertRegex(workflow_text, r"(?m)^\s*- apply\s*$")

        # Read-only default for push/schedule and opt-in apply gated on ADMIN_RULESET_TOKEN / ENABLE_RULESET_AUTO_SYNC
        self.assertIn("ADMIN_RULESET_TOKEN: ${{ secrets.ADMIN_RULESET_TOKEN }}", workflow_text)
        self.assertIn("DEFAULT_GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}", workflow_text)
        self.assertIn(
            "ENABLE_RULESET_AUTO_SYNC: ${{ vars.ENABLE_RULESET_AUTO_SYNC }}", workflow_text
        )
        self.assertIn("retire_classic:", workflow_text)
        self.assertIn("python3 scripts/sync_branch_protection.py --validate", workflow_text)
        self.assertIn("python3 scripts/sync_branch_protection.py --apply", workflow_text)
        self.assertIn("python3 scripts/sync_branch_protection.py --diff", workflow_text)
        self.assertIn("python3 scripts/sync_branch_protection.py --retire-classic", workflow_text)
        self.assertIn("--sync-alert-issue", workflow_text)
        self.assertIn("issues: write", workflow_text)
        self.assertNotIn("pull_request:", workflow_text)

        # Pull request Lint Gate (repo-hygiene) must validate ruleset parity before merge
        lint_text = LINT_WORKFLOW_PATH.read_text(encoding="utf-8")
        lint_blocks = _parse_workflow_job_blocks(lint_text)
        self.assertIn(
            "python3 scripts/sync_branch_protection.py --validate",
            lint_blocks["repo-hygiene"],
            "lint.yml repo-hygiene job must run python3 scripts/sync_branch_protection.py --validate on pull_request",
        )

        # AGENTS.md must document ADMIN_RULESET_TOKEN, ENABLE_RULESET_AUTO_SYNC, workflow dispatch, classic retirement, and drift alerting
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        for expected in (
            ".github/workflows/sync_branch_protection.yml",
            "ADMIN_RULESET_TOKEN",
            "ENABLE_RULESET_AUTO_SYNC",
            "Administration: Read and write",
            "action: diff",
            "action: apply",
            "retire_classic",
            "--retire-classic",
            "branch-protection-drift",
            "branches/main/protection",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r} for automated branch protection sync",
            )

    def test_workflow_aggregator_parity_rejects_omitted_new_jobs(self):
        new_job_snippet = (
            "\n  unwired-new-check:\n"
            "    name: Unwired New Check\n"
            "    runs-on: ubuntu-latest\n"
            "    timeout-minutes: 5\n"
            "    steps:\n"
            "      - run: echo ok\n"
        )

        ci_violations = self._find_workflow_aggregator_violations(
            "ci.yml",
            CI_WORKFLOW_PATH.read_text(encoding="utf-8") + new_job_snippet,
            "ci-gate",
            "CI Gate (All Tests & Builds)",
        )
        self.assertTrue(
            any("unwired-new-check" in v for v in ci_violations),
            f"Expected ci.yml aggregator check to reject omitted job, got: {ci_violations}",
        )

        lint_violations = self._find_workflow_aggregator_violations(
            "lint.yml",
            LINT_WORKFLOW_PATH.read_text(encoding="utf-8") + new_job_snippet,
            "lint-gate",
            "Lint Gate (All Checks)",
        )
        self.assertTrue(
            any("unwired-new-check" in v for v in lint_violations),
            f"Expected lint.yml aggregator check to reject omitted job, got: {lint_violations}",
        )

        deploy_violations = self._find_workflow_aggregator_violations(
            "deploy.yml",
            DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8") + new_job_snippet,
            "deploy-pr-gate",
            "Deploy PR Verification Gate",
            require_pr_event_guard=True,
        )
        self.assertTrue(
            any("unwired-new-check" in v for v in deploy_violations),
            f"Expected deploy.yml aggregator check to reject omitted job, got: {deploy_violations}",
        )

    def test_fixtures_calendar_validation_not_duplicated_in_ci_and_post_staging_consolidated(self):
        ci_text = CI_WORKFLOW_PATH.read_text(encoding="utf-8")
        self.assertNotIn(
            "scripts/sync_fixtures_calendar.py",
            ci_text,
            ".github/workflows/ci.yml must not duplicate scripts/sync_fixtures_calendar.py validation",
        )

        compile_checks = STAGES["compile_and_stage"]
        stage_indices = [
            idx
            for idx, check in enumerate(compile_checks)
            if check.args == ("scripts/stage_hosting_dist.py",)
        ]
        self.assertEqual(len(stage_indices), 1, "Expected exactly one stage_hosting_dist.py check")
        post_staging_checks = compile_checks[stage_indices[0] + 1 :]
        post_staging_unittest_checks = [
            check
            for check in post_staging_checks
            if check.args and check.args[0] == "scripts/run_unittest.py"
        ]
        self.assertEqual(
            len(post_staging_unittest_checks),
            1,
            "Post-staging unittest checks in compile_and_stage must be consolidated into one "
            "parallel scripts/run_unittest.py invocation",
        )
        post_staging_args = post_staging_unittest_checks[0].args
        self.assertIn("--fail-on-skip", post_staging_args)
        self.assertIn("--shard-tests", post_staging_args)
        self.assertIn("tests/test_stage_hosting_dist.py", post_staging_args)
        self.assertIn("tests/test_pwa_manifest_and_metadata.py", post_staging_args)
        self.assertTrue(
            any(
                check.args and check.args[0] == "scripts/sync_fixtures_calendar.py"
                for check in post_staging_checks
            ),
            "scripts/sync_fixtures_calendar.py validation must remain in compile_and_stage",
        )

    def test_deploy_and_scheduled_artifact_uploads_are_rerun_safe_with_bounded_retention(self):
        scoped_workflows = (
            DEPLOY_WORKFLOW_PATH,
            DAILY_PUZZLE_AI_AUDIT_WORKFLOW_PATH,
            FETCH_FOOTBALLER_BROLL_WORKFLOW_PATH,
            WEEKLY_OUTREACH_DISCOVERY_WORKFLOW_PATH,
            DAILY_SHORTS_WORKFLOW_PATH,
        )

        all_violations: list[str] = []
        uploads_by_workflow: dict[str, list[dict[str, object]]] = {}
        for wf_path in scoped_workflows:
            self.assertTrue(wf_path.is_file(), f"Missing workflow file: {wf_path}")
            wf_text = wf_path.read_text(encoding="utf-8")
            uploads = _parse_workflow_upload_artifact_steps(wf_text)
            self.assertGreaterEqual(
                len(uploads),
                1,
                f"Expected at least one actions/upload-artifact step in {wf_path.name}",
            )
            uploads_by_workflow[wf_path.name] = uploads
            all_violations.extend(_find_upload_artifact_safety_violations(wf_path.name, wf_text))

        self.assertEqual(
            all_violations,
            [],
            "Deploy and scheduled artifact uploads must set retention-days and be rerun-safe:\n"
            + "\n".join(all_violations),
        )

        # deploy.yml must keep the static compiled-site name with overwrite: true for partial reruns
        deploy_uploads = uploads_by_workflow["deploy.yml"]
        self.assertEqual(len(deploy_uploads), 1)
        self.assertEqual(deploy_uploads[0]["name"], "compiled-site")
        self.assertIs(deploy_uploads[0]["overwrite"], True)
        self.assertEqual(deploy_uploads[0]["retention_days"], "1")

        # daily_puzzle_ai_audit.yml must bound retention to 14 days and scope by run_attempt
        audit_uploads = uploads_by_workflow["daily_puzzle_ai_audit.yml"]
        self.assertEqual(len(audit_uploads), 1)
        self.assertEqual(audit_uploads[0]["retention_days"], "14")
        self.assertIn("github.run_attempt", str(audit_uploads[0]["name"]))

        # Negative regression checks: ensure missing retention-days or static rerun-unsafe uploads fail
        unsafe_workflow = (
            "name: Synthetic\n"
            "jobs:\n"
            "  build:\n"
            "    runs-on: ubuntu-latest\n"
            "    steps:\n"
            "      - name: Upload without retention or rerun safety\n"
            "        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9\n"
            "        with:\n"
            "          name: static-report\n"
            "          path: /tmp/report.json\n"
            "          overwrite: false\n"
        )
        synthetic_violations = _find_upload_artifact_safety_violations(
            "synthetic.yml", unsafe_workflow
        )
        self.assertEqual(len(synthetic_violations), 2, synthetic_violations)
        self.assertTrue(any("retention-days" in v for v in synthetic_violations))
        self.assertTrue(any("overwrite: true" in v for v in synthetic_violations))

    def test_lint_workflow_derives_ruff_and_actionlint_versions_from_pre_commit_config(self):
        lint_text = LINT_WORKFLOW_PATH.read_text(encoding="utf-8")
        pre_commit_text = PRE_COMMIT_CONFIG_PATH.read_text(encoding="utf-8")

        violations = _validate_lint_pre_commit_version_parity(lint_text, pre_commit_text)
        self.assertEqual(
            violations,
            [],
            "lint.yml must derive Ruff and actionlint versions from .pre-commit-config.yaml:\n"
            + "\n".join(violations),
        )

        expected_ruff_ver = _extract_pre_commit_repo_rev(
            pre_commit_text, "https://github.com/astral-sh/ruff-pre-commit"
        )
        expected_actionlint_ver = _extract_pre_commit_repo_rev(
            pre_commit_text, "https://github.com/rhysd/actionlint"
        )
        self.assertIsNotNone(expected_ruff_ver)
        self.assertIsNotNone(expected_actionlint_ver)

        lint_blocks = _parse_workflow_job_blocks(lint_text)
        ruff_script = _extract_heredoc_python_script(lint_blocks["python"], "ruff-version")
        actionlint_script = _extract_heredoc_python_script(
            lint_blocks["repo-hygiene"], "actionlint-version"
        )
        self.assertIsNotNone(
            ruff_script, "lint.yml python job must define ruff-version Python script"
        )
        self.assertIsNotNone(
            actionlint_script,
            "lint.yml repo-hygiene job must define actionlint-version Python script",
        )
        assert ruff_script is not None and actionlint_script is not None

        def _run_resolver(script: str, cwd: Path) -> tuple[subprocess.CompletedProcess[str], str]:
            with tempfile.NamedTemporaryFile("w+", encoding="utf-8", delete=False) as out_file:
                out_path = Path(out_file.name)
            try:
                env = os.environ.copy()
                env["GITHUB_OUTPUT"] = str(out_path)
                proc = subprocess.run(
                    [sys.executable, "-c", script],
                    cwd=cwd,
                    env=env,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                return proc, out_path.read_text(encoding="utf-8")
            finally:
                out_path.unlink(missing_ok=True)

        # Positive execution against real .pre-commit-config.yaml
        ruff_proc, ruff_out = _run_resolver(ruff_script, REPO_ROOT)
        self.assertEqual(ruff_proc.returncode, 0, ruff_proc.stderr)
        self.assertEqual(ruff_out.strip(), f"ruff_version={expected_ruff_ver}")

        actionlint_proc, actionlint_out = _run_resolver(actionlint_script, REPO_ROOT)
        self.assertEqual(actionlint_proc.returncode, 0, actionlint_proc.stderr)
        self.assertEqual(actionlint_out.strip(), f"actionlint_version={expected_actionlint_ver}")

        # Negative execution checks against malformed .pre-commit-config.yaml fixtures
        bad_configs = {
            "missing_repos": "repos:\n  - repo: https://github.com/pre-commit/pre-commit-hooks\n    rev: v6.0.0\n",
            "invalid_semver": (
                "repos:\n"
                "  - repo: https://github.com/astral-sh/ruff-pre-commit\n"
                "    rev: main\n"
                "  - repo: https://github.com/rhysd/actionlint\n"
                "    rev: v1.7.12;echo_pwned\n"
            ),
            "missing_rev_no_cross_repo_bleed": (
                "repos:\n"
                "  - repo: https://github.com/astral-sh/ruff-pre-commit\n"
                "    hooks:\n"
                "      - id: ruff-check\n"
                "  - repo: https://github.com/rhysd/actionlint\n"
                "    hooks:\n"
                "      - id: actionlint\n"
                "  - repo: https://github.com/pre-commit/pre-commit-hooks\n"
                "    rev: v6.0.0\n"
            ),
        }
        for label, bad_yaml in bad_configs.items():
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp_path = Path(tmpdir)
                (tmp_path / ".pre-commit-config.yaml").write_text(bad_yaml, encoding="utf-8")
                bad_ruff_proc, bad_ruff_out = _run_resolver(ruff_script, tmp_path)
                self.assertNotEqual(
                    bad_ruff_proc.returncode,
                    0,
                    f"ruff-version resolver must fail on {label}",
                )
                self.assertEqual(bad_ruff_out, "")

                bad_actionlint_proc, bad_actionlint_out = _run_resolver(actionlint_script, tmp_path)
                self.assertNotEqual(
                    bad_actionlint_proc.returncode,
                    0,
                    f"actionlint-version resolver must fail on {label}",
                )
                self.assertEqual(bad_actionlint_out, "")

        # Negative parity checks for workflow regressions
        hardcoded_ruff_workflow = lint_text.replace(
            'python -m pip install --disable-pip-version-check "ruff==${RUFF_VERSION}"',
            "python -m pip install --disable-pip-version-check ruff==0.17.6",
        ).replace(
            "key: ${{ runner.os }}-pip-ruff-${{ hashFiles('.python-version') }}-${{ steps.ruff-version.outputs.ruff_version }}",
            "key: ${{ runner.os }}-pip-ruff-${{ hashFiles('.python-version') }}-0.17.6",
        )
        hardcoded_ruff_violations = _validate_lint_pre_commit_version_parity(
            hardcoded_ruff_workflow, pre_commit_text
        )
        self.assertTrue(
            any("hardcode ruff==X.Y.Z" in v for v in hardcoded_ruff_violations),
            hardcoded_ruff_violations,
        )
        self.assertTrue(
            any("cache key" in v for v in hardcoded_ruff_violations),
            hardcoded_ruff_violations,
        )

        hardcoded_actionlint_workflow = lint_text.replace(
            "ACTIONLINT_VERSION: ${{ steps.actionlint-version.outputs.actionlint_version }}",
            "ACTIONLINT_VERSION: '1.7.12'",
        ).replace("sha256sum -c -", "true")
        hardcoded_actionlint_violations = _validate_lint_pre_commit_version_parity(
            hardcoded_actionlint_workflow, pre_commit_text
        )
        self.assertTrue(
            any("hardcode ACTIONLINT_VERSION" in v for v in hardcoded_actionlint_violations),
            hardcoded_actionlint_violations,
        )
        self.assertTrue(
            any("sha256sum -c -" in v for v in hardcoded_actionlint_violations),
            hardcoded_actionlint_violations,
        )

        # AGENTS.md documentation parity
        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        self.assertIn(
            "`.pre-commit-config.yaml` is the single source of truth for both Ruff",
            agents_text,
        )
        self.assertIn("ACTIONLINT_SHA256", agents_text)

    def test_gas_default_waterfall_models_match_python_default_gemini_models(self):
        """Ensure defaultWaterfallModels in google-apps-script.js matches DEFAULT_GEMINI_MODELS in scripts/llm_verify_utils.py."""
        from scripts.llm_verify_utils import DEFAULT_GEMINI_MODELS

        gas_path = REPO_ROOT / "google-apps-script.js"
        gas_text = gas_path.read_text(encoding="utf-8")
        match = re.search(
            r"\bconst\s+defaultWaterfallModels\s*=\s*\[(?P<body>[^\]]*)\]",
            gas_text,
            flags=re.DOTALL,
        )
        self.assertIsNotNone(
            match,
            "Could not find 'const defaultWaterfallModels = [...]' in google-apps-script.js",
        )
        gas_models = tuple(re.findall(r"['\"]([^'\"]+)['\"]", match.group("body")))
        self.assertTrue(gas_models, "defaultWaterfallModels in google-apps-script.js is empty")
        self.assertEqual(
            gas_models,
            DEFAULT_GEMINI_MODELS,
            "google-apps-script.js defaultWaterfallModels drifted from "
            "scripts/llm_verify_utils.py DEFAULT_GEMINI_MODELS",
        )
        for model_name in gas_models:
            self.assertFalse(
                model_name.lower().startswith("gemini-2.5-"),
                f"Retired Gemini 2.5 model {model_name!r} must not appear in defaultWaterfallModels",
            )


class TestRunUnittestParallelRunner(unittest.TestCase):
    def test_jobs_resolution_and_cli_parsing(self):
        self.assertEqual(DEFAULT_MAX_JOBS, 4)
        self.assertEqual(get_default_jobs(cpu_count=1), 1)
        self.assertEqual(get_default_jobs(cpu_count=2), 2)
        self.assertEqual(get_default_jobs(cpu_count=4), 4)
        self.assertEqual(get_default_jobs(cpu_count=16), 4)
        self.assertEqual(get_default_jobs(cpu_count=0), 1)
        with mock.patch("scripts.run_unittest.os.cpu_count", return_value=None):
            self.assertEqual(get_default_jobs(), 1)

        self.assertEqual(resolve_jobs(cli_jobs="3", env={"PY_TEST_JOBS": "2"}, cpu_count=8), 3)
        self.assertEqual(resolve_jobs(cli_jobs=None, env={"PY_TEST_JOBS": "2"}, cpu_count=8), 2)
        self.assertEqual(resolve_jobs(cli_jobs=None, env={"PY_TEST_JOBS": "  "}, cpu_count=8), 4)
        self.assertEqual(resolve_jobs(cli_jobs=None, env={}, cpu_count=2), 2)

        for bad in ("0", "-1", "abc", "", "1.5", True):
            with self.assertRaises(ValueError):
                parse_positive_int(bad, "--jobs")

        parsed = parse_unittest_args(["--jobs", "2", "--fail-on-skip", "tests/a.py", "tests/b.py"])
        self.assertEqual(parsed.jobs, "2")
        self.assertTrue(parsed.fail_on_skip)
        self.assertEqual(parsed.targets, ["tests/a.py", "tests/b.py"])

        parsed_short = parse_unittest_args(["-j", "1", "tests/a.py"])
        self.assertEqual(parsed_short.jobs, "1")

    def test_parallel_execution_runs_concurrently_without_interleaving(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            marker_a = tmp_path / "started_a"
            marker_b = tmp_path / "started_b"

            (tmp_path / "tmp_par_a.py").write_text(
                f"""import os, pathlib, time, unittest
class TestA(unittest.TestCase):
    def test_concurrent_a(self):
        pathlib.Path({str(marker_a)!r}).write_text(str(os.getpid()), encoding="utf-8")
        deadline = time.monotonic() + 5.0
        while not pathlib.Path({str(marker_b)!r}).exists() and time.monotonic() < deadline:
            time.sleep(0.02)
        self.assertTrue(pathlib.Path({str(marker_b)!r}).exists(), "Peer worker did not start concurrently")
        print("PAR_A_LINE_1")
        print("PAR_A_LINE_2")
""",
                encoding="utf-8",
            )
            (tmp_path / "tmp_par_b.py").write_text(
                f"""import os, pathlib, time, unittest
class TestB(unittest.TestCase):
    def test_concurrent_b(self):
        pathlib.Path({str(marker_b)!r}).write_text(str(os.getpid()), encoding="utf-8")
        deadline = time.monotonic() + 5.0
        while not pathlib.Path({str(marker_a)!r}).exists() and time.monotonic() < deadline:
            time.sleep(0.02)
        self.assertTrue(pathlib.Path({str(marker_a)!r}).exists(), "Peer worker did not start concurrently")
        print("PAR_B_LINE_1")
        print("PAR_B_LINE_2")
""",
                encoding="utf-8",
            )

            buf = io.StringIO()
            existing_pypath = os.environ.get("PYTHONPATH", "")
            new_pypath = f"{tmp}{os.pathsep}{existing_pypath}" if existing_pypath else tmp
            with mock.patch.dict(os.environ, {"PYTHONPATH": new_pypath}):
                rc = run_targets(
                    ["tmp_par_a", "tmp_par_b"],
                    fail_on_skip=True,
                    stream=buf,
                    jobs=2,
                    register_signal_handlers=False,
                )

            output = buf.getvalue()
            self.assertEqual(rc, 0, f"Expected parallel run to pass, got output:\n{output}")
            self.assertNotEqual(
                marker_a.read_text(encoding="utf-8"),
                marker_b.read_text(encoding="utf-8"),
                "Parallel targets must execute in distinct child processes",
            )
            self.assertIn("PAR_A_LINE_1\nPAR_A_LINE_2\n", output)
            self.assertIn("PAR_B_LINE_1\nPAR_B_LINE_2\n", output)
            self.assertIn("Python unittest summary: 2/2 targets passed (2 workers).", output)

    def test_parallel_skip_failure_and_zero_test_enforcement(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            (tmp_path / "tmp_ok.py").write_text(
                "import unittest\nclass T(unittest.TestCase):\n    def test_ok(self): pass\n",
                encoding="utf-8",
            )
            (tmp_path / "tmp_skip.py").write_text(
                "import unittest\nclass T(unittest.TestCase):\n"
                "    def test_skip(self): self.skipTest('intentional skip')\n",
                encoding="utf-8",
            )
            (tmp_path / "tmp_empty.py").write_text(
                "VALUE = 1\n",
                encoding="utf-8",
            )

            existing_pypath = os.environ.get("PYTHONPATH", "")
            new_pypath = f"{tmp}{os.pathsep}{existing_pypath}" if existing_pypath else tmp
            with mock.patch.dict(os.environ, {"PYTHONPATH": new_pypath}):
                buf_skip_fail = io.StringIO()
                rc_skip_fail = run_targets(
                    ["tmp_ok", "tmp_skip"],
                    fail_on_skip=True,
                    stream=buf_skip_fail,
                    jobs=2,
                    register_signal_handlers=False,
                )
                self.assertEqual(rc_skip_fail, 1)
                self.assertIn("unexpectedly skipped", buf_skip_fail.getvalue())
                self.assertIn("Failed targets:", buf_skip_fail.getvalue())
                self.assertIn("  - tmp_skip:", buf_skip_fail.getvalue())

                buf_skip_allow = io.StringIO()
                rc_skip_allow = run_targets(
                    ["tmp_ok", "tmp_skip"],
                    fail_on_skip=False,
                    stream=buf_skip_allow,
                    jobs=2,
                    register_signal_handlers=False,
                )
                self.assertEqual(rc_skip_allow, 0, buf_skip_allow.getvalue())

                buf_empty = io.StringIO()
                rc_empty = run_targets(
                    ["tmp_ok", "tmp_empty"],
                    fail_on_skip=True,
                    stream=buf_empty,
                    jobs=2,
                    register_signal_handlers=False,
                )
                self.assertEqual(rc_empty, 1)
                self.assertIn("No tests were executed", buf_empty.getvalue())
                self.assertIn("  - tmp_empty:", buf_empty.getvalue())

    def test_serial_jobs_1_runs_in_process(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            pid_file = tmp_path / "pid.txt"
            (tmp_path / "tmp_serial_a.py").write_text(
                f"import os, pathlib, unittest\n"
                f"class T(unittest.TestCase):\n"
                f"    def test_a(self):\n"
                f"        pathlib.Path({str(pid_file)!r}).write_text(str(os.getpid()), encoding='utf-8')\n",
                encoding="utf-8",
            )
            (tmp_path / "tmp_serial_b.py").write_text(
                "import unittest\nclass T(unittest.TestCase):\n    def test_b(self): pass\n",
                encoding="utf-8",
            )
            buf = io.StringIO()
            sys.path.insert(0, tmp)
            try:
                with mock.patch("scripts.run_unittest.subprocess.Popen") as mock_popen:
                    rc = run_targets(
                        ["tmp_serial_a", "tmp_serial_b"],
                        fail_on_skip=True,
                        verbosity=0,
                        stream=buf,
                        jobs=1,
                    )
            finally:
                sys.path.remove(tmp)
                sys.modules.pop("tmp_serial_a", None)
                sys.modules.pop("tmp_serial_b", None)

            self.assertEqual(rc, 0, buf.getvalue())
            mock_popen.assert_not_called()
            self.assertEqual(pid_file.read_text(encoding="utf-8"), str(os.getpid()))

    def test_sigterm_forwarded_to_active_children(self):
        if os.name == "nt":
            self.skipTest("POSIX signal forwarding test")
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            ready_file = tmp_path / "child_ready"
            (tmp_path / "tmp_sleep_a.py").write_text(
                f"import pathlib, time, unittest\n"
                f"class T(unittest.TestCase):\n"
                f"    def test_sleep(self):\n"
                f"        pathlib.Path({str(ready_file)!r}).write_text('ready', encoding='utf-8')\n"
                f"        time.sleep(30)\n",
                encoding="utf-8",
            )
            (tmp_path / "tmp_sleep_b.py").write_text(
                "import time, unittest\n"
                "class T(unittest.TestCase):\n"
                "    def test_sleep(self): time.sleep(30)\n",
                encoding="utf-8",
            )

            env = os.environ.copy()
            existing_pypath = env.get("PYTHONPATH", "")
            env["PYTHONPATH"] = f"{tmp}{os.pathsep}{existing_pypath}" if existing_pypath else tmp

            proc = subprocess.Popen(
                [
                    sys.executable,
                    str(REPO_ROOT / "scripts" / "run_unittest.py"),
                    "--jobs",
                    "2",
                    "--fail-on-skip",
                    "tmp_sleep_a",
                    "tmp_sleep_b",
                ],
                cwd=REPO_ROOT,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            try:
                deadline = time.monotonic() + 5.0
                while not ready_file.exists() and time.monotonic() < deadline:
                    time.sleep(0.05)
                self.assertTrue(ready_file.exists(), "Worker child did not start in time")
                proc.send_signal(signal.SIGTERM)
                _, stderr = proc.communicate(timeout=10)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)

            self.assertEqual(proc.returncode, 128 + int(signal.SIGTERM))
            self.assertIn("interrupted by SIGTERM", stderr)

    def test_shard_discovery_and_balanced_distribution(self):
        parsed = parse_unittest_args(["--shard-tests", "--fail-on-skip", "tests/a.py"])
        self.assertTrue(parsed.shard_tests)
        self.assertTrue(parsed.fail_on_skip)

        # verify_puzzle_integrity and compile_and_stage post-staging guardrails
        # must enable --shard-tests alongside --fail-on-skip
        vpi_checks = STAGES["verify_puzzle_integrity"]
        self.assertEqual(len(vpi_checks), 1)
        self.assertIn("--fail-on-skip", vpi_checks[0].args)
        self.assertIn("--shard-tests", vpi_checks[0].args)

        compile_checks = STAGES["compile_and_stage"]
        stage_idx = next(
            idx
            for idx, check in enumerate(compile_checks)
            if check.args == ("scripts/stage_hosting_dist.py",)
        )
        post_staging_unittest_checks = [
            check
            for check in compile_checks[stage_idx + 1 :]
            if check.args and check.args[0] == "scripts/run_unittest.py"
        ]
        self.assertEqual(len(post_staging_unittest_checks), 1)
        self.assertIn("--fail-on-skip", post_staging_unittest_checks[0].args)
        self.assertIn("--shard-tests", post_staging_unittest_checks[0].args)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            large_a_methods = "\n".join(f"    def test_a_{i:02d}(self): pass" for i in range(12))
            large_b_methods = "\n".join(f"    def test_b_{i:02d}(self): pass" for i in range(10))
            (tmp_path / "tmp_shard_large.py").write_text(
                f"import unittest\n"
                f"class TestLargeA(unittest.TestCase):\n{large_a_methods}\n"
                f"class TestLargeB(unittest.TestCase):\n{large_b_methods}\n",
                encoding="utf-8",
            )
            small_methods = "\n".join(f"    def test_s_{i:02d}(self): pass" for i in range(4))
            (tmp_path / "tmp_shard_small.py").write_text(
                f"import unittest\nclass TestSmall(unittest.TestCase):\n{small_methods}\n",
                encoding="utf-8",
            )

            existing_pypath = os.environ.get("PYTHONPATH", "")
            new_pypath = f"{tmp}{os.pathsep}{existing_pypath}" if existing_pypath else tmp
            with mock.patch.dict(os.environ, {"PYTHONPATH": new_pypath}):
                try:
                    baseline_large = discover_target_test_ids("tmp_shard_large")
                    baseline_small = discover_target_test_ids("tmp_shard_small")
                    self.assertIsNotNone(baseline_large)
                    self.assertIsNotNone(baseline_small)
                    assert baseline_large is not None and baseline_small is not None
                    self.assertEqual(len(baseline_large), 22)
                    self.assertEqual(len(baseline_small), 4)

                    work_units, expected_total = plan_sharded_work_units(
                        ["tmp_shard_large", "tmp_shard_small"],
                        jobs=4,
                    )
                finally:
                    sys.modules.pop("tmp_shard_large", None)
                    sys.modules.pop("tmp_shard_small", None)

            self.assertEqual(expected_total, 26)
            self.assertGreaterEqual(len(work_units), 4)

            small_units = [u for u in work_units if u.label == "tmp_shard_small"]
            self.assertEqual(len(small_units), 1)
            self.assertFalse(small_units[0].is_sharded)
            self.assertEqual(small_units[0].targets, ("tmp_shard_small",))

            sharded_units = [u for u in work_units if u.is_sharded]
            self.assertGreaterEqual(len(sharded_units), 3)
            collected_ids: list[str] = []
            for unit in sharded_units:
                # Each method shard stays within a single TestCase class
                owning_classes = {tid.rsplit(".", 1)[0] for tid in unit.targets}
                self.assertEqual(len(owning_classes), 1, f"Mixed classes in shard: {unit.label}")
                collected_ids.extend(unit.targets)

            self.assertEqual(len(collected_ids), len(baseline_large))
            self.assertEqual(set(collected_ids), set(baseline_large))

    def test_sharded_parallel_execution_runs_all_tests_across_workers(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            out_dir = tmp_path / "runs"
            out_dir.mkdir()
            methods = "\n".join(
                f"    def test_item_{i:02d}(self):\n"
                f"        pathlib.Path({str(out_dir)!r}, 'item_{i:02d}.pid').write_text("
                f"str(os.getpid()), encoding='utf-8')\n"
                for i in range(8)
            )
            (tmp_path / "tmp_sharded_exec.py").write_text(
                f"import os, pathlib, unittest\n"
                f"class TestShardedExec(unittest.TestCase):\n{methods}\n",
                encoding="utf-8",
            )

            buf = io.StringIO()
            existing_pypath = os.environ.get("PYTHONPATH", "")
            new_pypath = f"{tmp}{os.pathsep}{existing_pypath}" if existing_pypath else tmp
            with mock.patch.dict(os.environ, {"PYTHONPATH": new_pypath}):
                try:
                    rc = run_targets(
                        ["tmp_sharded_exec"],
                        fail_on_skip=True,
                        stream=buf,
                        jobs=4,
                        register_signal_handlers=False,
                        shard_tests=True,
                    )
                finally:
                    sys.modules.pop("tmp_sharded_exec", None)

            output = buf.getvalue()
            self.assertEqual(rc, 0, f"Expected sharded run to pass, got:\n{output}")
            self.assertIn("8/8 tests executed", output)
            pid_files = sorted(out_dir.glob("*.pid"))
            self.assertEqual(len(pid_files), 8)
            distinct_pids = {p.read_text(encoding="utf-8") for p in pid_files}
            self.assertGreaterEqual(
                len(distinct_pids),
                2,
                f"Expected multiple isolated worker PIDs, got {distinct_pids}",
            )

    def test_sharded_zero_skip_propagation_and_single_shard_failure_reporting(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            ok_methods = "\n".join(f"    def test_ok_{i:02d}(self): pass" for i in range(6))
            (tmp_path / "tmp_shard_skip.py").write_text(
                f"import unittest\n"
                f"class TestShardSkip(unittest.TestCase):\n{ok_methods}\n"
                f"    def test_zzz_skip(self): self.skipTest('sharded skip')\n",
                encoding="utf-8",
            )
            (tmp_path / "tmp_shard_fail.py").write_text(
                f"import unittest\n"
                f"class TestShardFail(unittest.TestCase):\n{ok_methods}\n"
                f"    def test_zzz_fail(self): self.fail('intentional shard failure')\n",
                encoding="utf-8",
            )

            existing_pypath = os.environ.get("PYTHONPATH", "")
            new_pypath = f"{tmp}{os.pathsep}{existing_pypath}" if existing_pypath else tmp
            with mock.patch.dict(os.environ, {"PYTHONPATH": new_pypath}):
                try:
                    buf_skip_fail = io.StringIO()
                    rc_skip_fail = run_targets(
                        ["tmp_shard_skip"],
                        fail_on_skip=True,
                        stream=buf_skip_fail,
                        jobs=3,
                        register_signal_handlers=False,
                        shard_tests=True,
                    )
                    self.assertEqual(rc_skip_fail, 1)
                    self.assertIn("unexpectedly skipped", buf_skip_fail.getvalue())
                    self.assertIn("Failed targets:", buf_skip_fail.getvalue())
                    self.assertIn("tmp_shard_skip::TestShardSkip", buf_skip_fail.getvalue())

                    buf_skip_allow = io.StringIO()
                    rc_skip_allow = run_targets(
                        ["tmp_shard_skip"],
                        fail_on_skip=False,
                        stream=buf_skip_allow,
                        jobs=3,
                        register_signal_handlers=False,
                        shard_tests=True,
                    )
                    self.assertEqual(rc_skip_allow, 0, buf_skip_allow.getvalue())
                    self.assertIn("7/7 tests executed", buf_skip_allow.getvalue())

                    buf_fail = io.StringIO()
                    rc_fail = run_targets(
                        ["tmp_shard_fail"],
                        fail_on_skip=True,
                        stream=buf_fail,
                        jobs=3,
                        register_signal_handlers=False,
                        shard_tests=True,
                    )
                    self.assertEqual(rc_fail, 1)
                    self.assertIn("intentional shard failure", buf_fail.getvalue())
                    self.assertIn("Failed targets:", buf_fail.getvalue())
                    self.assertIn("tmp_shard_fail::TestShardFail", buf_fail.getvalue())
                finally:
                    sys.modules.pop("tmp_shard_skip", None)
                    sys.modules.pop("tmp_shard_fail", None)

    def test_pr_safe_cache_action_and_pr_reachable_cache_write_guard(self):
        pr_safe_cache_path = ACTIONS_DIR / "pr-safe-cache" / "action.yml"
        self.assertTrue(
            pr_safe_cache_path.is_file(),
            ".github/actions/pr-safe-cache/action.yml must exist",
        )
        action_text = pr_safe_cache_path.read_text(encoding="utf-8")
        self.assertIn("path:", action_text)
        self.assertIn("key:", action_text)
        self.assertIn("restore-keys:", action_text)
        self.assertIn("outputs:", action_text)
        self.assertIn("cache-hit:", action_text)
        self.assertRegex(
            action_text,
            r"if:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}\n\s+uses:\s*actions/cache/restore@[0-9a-f]{40}\s+#\s*v6\.1\.0",
            "pr-safe-cache must run pinned actions/cache/restore on pull_request events",
        )
        self.assertRegex(
            action_text,
            r"if:\s*\$\{\{\s*github\.event_name\s*!=\s*'pull_request'\s*\}\}\n\s+uses:\s*actions/cache@[0-9a-f]{40}\s+#\s*v6\.1\.0",
            "pr-safe-cache must run pinned actions/cache on non-PR events",
        )

        setup_node_cached_path = ACTIONS_DIR / "setup-node-cached" / "action.yml"
        self.assertTrue(
            setup_node_cached_path.is_file(),
            ".github/actions/setup-node-cached/action.yml must exist",
        )
        setup_node_action_text = setup_node_cached_path.read_text(encoding="utf-8")
        self.assertNotIn(
            "cache: 'npm'",
            setup_node_action_text,
            "setup-node-cached must not set cache: 'npm' on actions/setup-node",
        )
        self.assertRegex(
            setup_node_action_text,
            r"uses:\s*actions/setup-node@[0-9a-f]{40}\s+#\s*v7\.2\.0",
            "setup-node-cached must pin actions/setup-node to a 40-char SHA (v7.2.0)",
        )
        self.assertIn(
            "uses: ./.github/actions/pr-safe-cache",
            setup_node_action_text,
            "setup-node-cached must delegate ~/.npm caching to ./.github/actions/pr-safe-cache",
        )
        self.assertIn("path: ~/.npm", setup_node_action_text)
        self.assertIn(
            "key: ${{ runner.os }}-npm-${{ inputs.cache-prefix }}-${{ hashFiles(inputs.lockfile-path) }}",
            setup_node_action_text,
            "setup-node-cached must key ~/.npm cache on cache-prefix and hashFiles(inputs.lockfile-path)",
        )
        self.assertIn(
            "${{ runner.os }}-npm-${{ inputs.cache-prefix }}-",
            setup_node_action_text,
            "setup-node-cached must preserve restore-keys prefix",
        )
        for expected_default in (
            "node-version:",
            "default: '22'",
            "working-directory:",
            "default: '.'",
            "cache-prefix:",
            "default: 'root'",
            "lockfile-path:",
            "default: 'package-lock.json'",
            "install:",
            "default: 'true'",
            "shell: bash",
            "working-directory: ${{ inputs.working-directory }}",
            "npm ci --no-audit --no-fund",
        ):
            self.assertIn(
                expected_default,
                setup_node_action_text,
                f"setup-node-cached must declare {expected_default!r}",
            )

        # Verify all 5 PR-reachable npm jobs invoke ./.github/actions/setup-node-cached.
        ci_blocks = _parse_workflow_job_blocks(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))
        lint_blocks = _parse_workflow_job_blocks(LINT_WORKFLOW_PATH.read_text(encoding="utf-8"))
        deploy_blocks = _parse_workflow_job_blocks(DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8"))

        for label, block in (
            ("ci.yml::css-build-check", ci_blocks["css-build-check"]),
            ("lint.yml::javascript", lint_blocks["javascript"]),
            ("deploy.yml::compile_and_stage", deploy_blocks["compile_and_stage"]),
        ):
            self.assertNotIn("cache: 'npm'", block, f"{label} must not set cache: 'npm'")
            self.assertIn(
                "uses: ./.github/actions/setup-node-cached",
                block,
                f"{label} must invoke ./.github/actions/setup-node-cached",
            )

        for label, block, extra_tokens in (
            (
                "ci.yml::video-engine-build",
                ci_blocks["video-engine-build"],
                (
                    "cache-prefix: 'video-engine'",
                    "lockfile-path: 'video_engine/package-lock.json'",
                    "install: 'false'",
                ),
            ),
            (
                "lint.yml::typescript",
                lint_blocks["typescript"],
                (
                    "working-directory: 'video_engine'",
                    "cache-prefix: 'video-engine'",
                    "lockfile-path: 'video_engine/package-lock.json'",
                ),
            ),
        ):
            self.assertNotIn("cache: 'npm'", block, f"{label} must not set cache: 'npm'")
            self.assertNotIn(
                "cache-dependency-path:",
                block,
                f"{label} must remove cache-dependency-path from setup-node",
            )
            self.assertIn(
                "uses: ./.github/actions/setup-node-cached",
                block,
                f"{label} must invoke ./.github/actions/setup-node-cached",
            )
            for token in extra_tokens:
                self.assertIn(
                    token,
                    block,
                    f"{label} must pass {token!r} to ./.github/actions/setup-node-cached",
                )

        # Scan all real workflows and local composite actions for unguarded PR cache writes.
        workflow_texts = {
            p.name: p.read_text(encoding="utf-8")
            for p in sorted(WORKFLOWS_DIR.iterdir())
            if p.is_file() and p.suffix in {".yml", ".yaml"}
        }
        action_texts = {
            p.parent.name: p.read_text(encoding="utf-8")
            for p in sorted(ACTIONS_DIR.glob("*/action.y*ml"))
            if p.is_file() and p.suffix in {".yml", ".yaml"}
        }
        violations = _find_pr_cache_write_violations(workflow_texts, action_texts)
        self.assertEqual(
            violations,
            [],
            "PR-reachable jobs/actions must not write caches on pull_request:\n"
            + "\n".join(violations),
        )

        # Regression checks: synthetic unguarded PR cache writes must be caught.
        bad_workflows = {
            "pr_bad.yml": (
                "name: Bad PR\n"
                "on:\n"
                "  pull_request:\n"
                "    branches:\n"
                "      - main\n"
                "jobs:\n"
                "  pr_job:\n"
                "    runs-on: ubuntu-latest\n"
                "    steps:\n"
                "      - name: Direct cache\n"
                "        uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0\n"
                "      - name: Setup node with npm cache\n"
                "        uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0\n"
                "        with:\n"
                "          node-version: '22'\n"
                "          cache: 'npm'\n"
                "      - name: Call leaky composite\n"
                "        uses: ./.github/actions/leaky-action\n"
                "  non_pr_job:\n"
                "    if: github.event_name != 'pull_request'\n"
                "    runs-on: ubuntu-latest\n"
                "    steps:\n"
                "      - name: Allowed non-PR cache\n"
                "        uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0\n"
                "      - name: Allowed non-PR npm cache\n"
                "        uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0\n"
                "        with:\n"
                "          node-version: '22'\n"
                "          cache: 'npm'\n"
            )
        }
        bad_actions = {
            "leaky-action": (
                "name: Leaky\n"
                "runs:\n"
                "  using: composite\n"
                "  steps:\n"
                "    - name: Leaky cache\n"
                "      uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0\n"
            )
        }
        synthetic_violations = _find_pr_cache_write_violations(bad_workflows, bad_actions)
        self.assertEqual(
            len(synthetic_violations),
            3,
            f"Expected 3 synthetic PR cache write violations, got: {synthetic_violations}",
        )
        joined = "\n".join(synthetic_violations)
        self.assertIn("pr_bad.yml job 'pr_job'", joined)
        self.assertIn("actions/cache@", joined)
        self.assertIn("cache: 'npm'", joined)
        self.assertIn("./.github/actions/leaky-action", joined)
        self.assertNotIn("non_pr_job", joined)

    def test_compile_and_stage_enforces_league_drift_gate_after_fetch_daily(self):
        from scripts.check_league_drift import check_league_drift

        compile_checks = STAGES["compile_and_stage"]
        fetch_idx = next(
            idx
            for idx, check in enumerate(compile_checks)
            if check.args == ("fetch_daily.py", "--max-back-days", "7")
        )
        drift_check = compile_checks[fetch_idx + 1]
        self.assertEqual(
            drift_check.args,
            ("scripts/check_league_drift.py",),
            "compile_and_stage must run scripts/check_league_drift.py immediately after fetch_daily.py",
        )

        # Clean case: git diff exits 0
        stdout = io.StringIO()
        with (
            mock.patch(
                "scripts.check_league_drift.subprocess.run",
                return_value=subprocess.CompletedProcess(["git"], 0),
            ) as mock_run,
            redirect_stdout(stdout),
        ):
            self.assertEqual(check_league_drift(REPO_ROOT), 0)
        self.assertEqual(
            mock_run.call_args.args[0],
            ["git", "diff", "--exit-code", "--", "leagues/", "es/ligas/"],
        )

        # Drifted case: git diff exits 1 and drifted file is reported on stderr
        stderr = io.StringIO()
        side_effects = [
            subprocess.CompletedProcess(["git"], 1),
            subprocess.CompletedProcess(
                ["git"],
                0,
                stdout="leagues/europa-league/more-or-less/index.html\n",
            ),
        ]
        with (
            mock.patch("scripts.check_league_drift.subprocess.run", side_effect=side_effects),
            redirect_stderr(stderr),
        ):
            rc = check_league_drift(REPO_ROOT)
        self.assertEqual(rc, 1)
        self.assertIn("leagues/europa-league/more-or-less/index.html", stderr.getvalue())

    def test_check_league_manifest_drift_detects_uncommitted_league_hashes(self):
        from scripts.check_league_drift import check_league_manifest_drift

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_root = Path(tmpdir)
            manifest_path = tmp_root / "data" / "lastmod_manifest.json"
            manifest_path.parent.mkdir(parents=True, exist_ok=True)
            base_manifest = {
                "version": 1,
                "routes": {
                    "leagues/premier-league/linem-up/index.html": {
                        "sha256": "aaa",
                        "lastmod": "2027-01-01",
                    },
                    "pt/ligas/premier-league/escalacao/index.html": {
                        "sha256": "ppp",
                        "lastmod": "2027-01-01",
                    },
                },
            }
            # Non-league route drift alone must not fail check_league_manifest_drift
            disk_clean = {
                "version": 1,
                "routes": {
                    "leagues/premier-league/linem-up/index.html": {
                        "sha256": "aaa",
                        "lastmod": "2027-01-01",
                    },
                    "pt/ligas/premier-league/escalacao/index.html": {
                        "sha256": "qqq",
                        "lastmod": "2027-01-02",
                    },
                },
            }
            manifest_path.write_text(json.dumps(disk_clean), encoding="utf-8")
            stdout = io.StringIO()
            with (
                mock.patch(
                    "scripts.check_league_drift.subprocess.run",
                    return_value=subprocess.CompletedProcess(
                        ["git"], 0, stdout=json.dumps(base_manifest)
                    ),
                ),
                redirect_stdout(stdout),
            ):
                self.assertEqual(check_league_manifest_drift(tmp_root), 0)

            # League route hash drift must fail with actionable stderr message
            disk_drifted = {
                "version": 1,
                "routes": {
                    "leagues/premier-league/linem-up/index.html": {
                        "sha256": "bbb",
                        "lastmod": "2027-01-01",
                    },
                    "pt/ligas/premier-league/escalacao/index.html": {
                        "sha256": "ppp",
                        "lastmod": "2027-01-01",
                    },
                },
            }
            manifest_path.write_text(json.dumps(disk_drifted), encoding="utf-8")
            stderr = io.StringIO()
            with (
                mock.patch(
                    "scripts.check_league_drift.subprocess.run",
                    return_value=subprocess.CompletedProcess(
                        ["git"], 0, stdout=json.dumps(base_manifest)
                    ),
                ),
                redirect_stderr(stderr),
            ):
                rc = check_league_manifest_drift(tmp_root)
            self.assertEqual(rc, 1)
            self.assertIn("leagues/premier-league/linem-up/index.html", stderr.getvalue())

    def test_deploy_push_worker_workflow_invariants(self):
        self.assertTrue(
            DEPLOY_PUSH_WORKER_WORKFLOW_PATH.is_file(),
            ".github/workflows/deploy_push_worker.yml must exist",
        )
        workflow_text = DEPLOY_PUSH_WORKER_WORKFLOW_PATH.read_text(encoding="utf-8")
        self.assertTrue(
            _workflow_triggers_on_pull_request(workflow_text),
            "deploy_push_worker.yml must declare a pull_request trigger",
        )
        self.assertRegex(
            workflow_text,
            r"(?m)^permissions:\s*\n\s+contents:\s+read\s*$",
            "deploy_push_worker.yml must keep top-level permissions set to contents: read",
        )
        self.assertNotIn(
            "npx --yes",
            workflow_text,
            "deploy_push_worker.yml must not run floating npx --yes commands",
        )
        self.assertNotIn(
            "wrangler@4",
            workflow_text,
            "deploy_push_worker.yml must not invoke floating wrangler@4",
        )
        self.assertNotIn(
            "wrangler secret put",
            workflow_text,
            "deploy_push_worker.yml must use atomic wrangler secret bulk",
        )

        jobs = _parse_workflow_job_blocks(workflow_text)
        self.assertIn("check_drift", jobs, "deploy_push_worker.yml must define a check_drift job")
        self.assertIn("validate", jobs, "deploy_push_worker.yml must define a validate job")
        self.assertIn("deploy", jobs, "deploy_push_worker.yml must define a deploy job")
        self.assertIn(
            "schedule:",
            workflow_text,
            "deploy_push_worker.yml must declare a schedule trigger for drift reconciliation",
        )
        self.assertNotIn(
            "secrets.",
            jobs["check_drift"],
            "deploy_push_worker.yml check_drift job must not access repository secrets",
        )

        validate_block = jobs["validate"]
        self.assertNotIn(
            "secrets.",
            validate_block,
            "deploy_push_worker.yml validate job must not access repository secrets",
        )
        for expected in (
            "./.github/actions/setup-node-cached",
            "workers/push-reminders/package-lock.json",
            "node tests/test_web_push_reminders.js",
            "node scripts/verify_push_config.js --require-worker-provisioned",
            "node scripts/lint_push_migrations.js",
            "wrangler d1 migrations apply playmaker-push-reminders --local",
            "wrangler deploy --dry-run",
        ):
            self.assertIn(
                expected,
                validate_block,
                f"deploy_push_worker.yml validate job must include {expected!r}",
            )

        deploy_block = jobs["deploy"]
        self.assertIn(
            "needs: validate",
            deploy_block,
            "deploy_push_worker.yml deploy job must be gated by needs: validate",
        )
        self.assertIn(
            "./.github/actions/setup-node-cached",
            deploy_block,
            "deploy_push_worker.yml deploy job must use ./.github/actions/setup-node-cached",
        )
        self.assertIn(
            "inputs.verify_only",
            deploy_block,
            "deploy_push_worker.yml deploy job must preserve verify_only dispatch mode",
        )
        dry_run_idx = deploy_block.find("wrangler deploy --dry-run")
        migrate_idx = deploy_block.find(
            "wrangler d1 migrations apply playmaker-push-reminders --remote"
        )
        deploy_idx = deploy_block.find('wrangler deploy --var "DEPLOYED_COMMIT:${TARGET_COMMIT}"')
        secret_idx = deploy_block.find("wrangler secret bulk")
        smoke_idx = deploy_block.find("/api/push/health")
        self.assertGreater(dry_run_idx, -1, "deploy job must run wrangler deploy --dry-run")
        self.assertGreater(migrate_idx, dry_run_idx, "dry-run must execute before D1 migrations")
        self.assertGreater(
            deploy_idx, migrate_idx, "wrangler deploy must execute after D1 migrations"
        )
        self.assertGreater(secret_idx, deploy_idx, "wrangler secret bulk must execute after deploy")
        self.assertGreater(
            smoke_idx, secret_idx, "live endpoint smoke tests must run after secret sync"
        )
        self.assertIn(
            "deployedCommit",
            deploy_block[smoke_idx:],
            "deploy_push_worker.yml /api/push/health smoke check must verify deployedCommit",
        )

        worker_pkg = json.loads(
            (REPO_ROOT / "workers" / "push-reminders" / "package.json").read_text(encoding="utf-8")
        )
        wrangler_ver = worker_pkg.get("devDependencies", {}).get("wrangler", "")
        self.assertRegex(
            wrangler_ver,
            r"^\d+\.\d+\.\d+$",
            "workers/push-reminders/package.json must pin an exact wrangler version",
        )
        self.assertTrue(
            (REPO_ROOT / "workers" / "push-reminders" / "package-lock.json").is_file(),
            "workers/push-reminders/package-lock.json must exist",
        )

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        for expected in (
            "deploy_push_worker.yml",
            "node tests/test_web_push_reminders.js",
            "npm run check:deploy",
            "npm run dry-run",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r} for push worker validation",
            )

    def test_deploy_ops_cron_worker_workflow_invariants(self):
        self.assertTrue(
            DEPLOY_OPS_CRON_WORKER_WORKFLOW_PATH.is_file(),
            ".github/workflows/deploy_ops_cron_worker.yml must exist",
        )
        workflow_text = DEPLOY_OPS_CRON_WORKER_WORKFLOW_PATH.read_text(encoding="utf-8")
        self.assertTrue(
            _workflow_triggers_on_pull_request(workflow_text),
            "deploy_ops_cron_worker.yml must declare a pull_request trigger",
        )
        self.assertRegex(
            workflow_text,
            r"(?m)^permissions:\s*\n\s+contents:\s+read\s*$",
            "deploy_ops_cron_worker.yml must keep top-level permissions set to contents: read",
        )
        self.assertNotIn(
            "npx --yes",
            workflow_text,
            "deploy_ops_cron_worker.yml must not run floating npx --yes commands",
        )
        self.assertNotIn(
            "wrangler@4",
            workflow_text,
            "deploy_ops_cron_worker.yml must not invoke floating wrangler@4",
        )
        self.assertNotIn(
            "wrangler secret put",
            workflow_text,
            "deploy_ops_cron_worker.yml must use atomic wrangler secret bulk",
        )

        jobs = _parse_workflow_job_blocks(workflow_text)
        self.assertIn(
            "check_drift", jobs, "deploy_ops_cron_worker.yml must define a check_drift job"
        )
        self.assertIn("validate", jobs, "deploy_ops_cron_worker.yml must define a validate job")
        self.assertIn("deploy", jobs, "deploy_ops_cron_worker.yml must define a deploy job")
        self.assertIn(
            "schedule:",
            workflow_text,
            "deploy_ops_cron_worker.yml must declare a schedule trigger for drift reconciliation",
        )
        self.assertNotIn(
            "secrets.",
            jobs["check_drift"],
            "deploy_ops_cron_worker.yml check_drift job must not access repository secrets",
        )

        validate_block = jobs["validate"]
        self.assertNotIn(
            "secrets.",
            validate_block,
            "deploy_ops_cron_worker.yml validate job must not access repository secrets",
        )
        for expected in (
            "./.github/actions/setup-node-cached",
            "workers/ops-cron/package-lock.json",
            "node tests/test_ops_cron_worker.js",
            "./node_modules/.bin/wrangler deploy --dry-run",
        ):
            self.assertIn(
                expected,
                validate_block,
                f"deploy_ops_cron_worker.yml validate job must include {expected!r}",
            )

        deploy_block = jobs["deploy"]
        self.assertIn(
            "needs: validate",
            deploy_block,
            "deploy_ops_cron_worker.yml deploy job must be gated by needs: validate",
        )
        self.assertIn(
            "./.github/actions/setup-node-cached",
            deploy_block,
            "deploy_ops_cron_worker.yml deploy job must use ./.github/actions/setup-node-cached",
        )
        self.assertIn(
            "workers/ops-cron/package-lock.json",
            deploy_block,
            "deploy_ops_cron_worker.yml deploy job must cache using workers/ops-cron/package-lock.json",
        )
        self.assertIn(
            "inputs.verify_only",
            deploy_block,
            "deploy_ops_cron_worker.yml deploy job must preserve verify_only dispatch mode",
        )
        deploy_idx = deploy_block.find("./node_modules/.bin/wrangler deploy")
        secret_idx = deploy_block.find("./node_modules/.bin/wrangler secret bulk")
        smoke_idx = deploy_block.find("https://ops.playmaker.best/health")
        self.assertGreater(
            deploy_idx, -1, "deploy job must run ./node_modules/.bin/wrangler deploy"
        )
        self.assertGreater(secret_idx, deploy_idx, "wrangler secret bulk must execute after deploy")
        self.assertGreater(
            smoke_idx,
            secret_idx,
            "live /health smoke check must run after secret sync",
        )
        for expected in (
            "playmaker-ops-cron",
            "deployedCommit",
            "jobsCount",
            "dispatchConfigured",
        ):
            self.assertIn(
                expected,
                deploy_block[smoke_idx:],
                f"deploy_ops_cron_worker.yml /health smoke check must verify {expected!r}",
            )

        worker_pkg = json.loads(
            (REPO_ROOT / "workers" / "ops-cron" / "package.json").read_text(encoding="utf-8")
        )
        wrangler_ver = worker_pkg.get("devDependencies", {}).get("wrangler", "")
        self.assertRegex(
            wrangler_ver,
            r"^\d+\.\d+\.\d+$",
            "workers/ops-cron/package.json must pin an exact wrangler version",
        )
        self.assertTrue(
            (REPO_ROOT / "workers" / "ops-cron" / "package-lock.json").is_file(),
            "workers/ops-cron/package-lock.json must exist",
        )

        prettier_ignore_text = PRETTIER_IGNORE_PATH.read_text(encoding="utf-8")
        for expected in (
            "workers/ops-cron/node_modules/",
            "workers/ops-cron/package-lock.json",
        ):
            self.assertIn(
                expected,
                prettier_ignore_text,
                f".prettierignore must ignore {expected!r}",
            )

        agents_text = AGENTS_MD_PATH.read_text(encoding="utf-8")
        for expected in (
            "deploy_ops_cron_worker.yml",
            "node tests/test_ops_cron_worker.js",
            "workers/ops-cron",
            "npm run dry-run",
        ):
            self.assertIn(
                expected,
                agents_text,
                f"AGENTS.md must document {expected!r} for ops cron worker validation",
            )

    @classmethod
    def _find_downstream_check_drift_guard_violations(
        cls,
        workflow_name: str,
        workflow_text: str,
    ) -> list[str]:
        """Verify jobs downstream of a conditionally skipped check_drift job guard with !cancelled()."""
        violations: list[str] = []
        jobs = _parse_workflow_job_blocks(workflow_text)
        if "check_drift" not in jobs:
            return [f"{workflow_name} must define a check_drift job"]

        check_drift_if = _extract_mapping_if_expr(jobs["check_drift"], 4)
        if "github.event_name == 'schedule'" not in check_drift_if:
            return [
                f"{workflow_name} check_drift job must be conditionally gated on schedule "
                f"(found if: {check_drift_if!r})"
            ]

        needs_by_job = {
            job_id: TestCiParity._extract_job_needs_set(job_block)
            for job_id, job_block in jobs.items()
        }
        downstream: set[str] = set()
        frontier = {"check_drift"}
        while frontier:
            current = frontier.pop()
            for job_id, deps in needs_by_job.items():
                if current in deps and job_id not in downstream:
                    downstream.add(job_id)
                    frontier.add(job_id)

        if not downstream:
            return [f"{workflow_name} has no jobs downstream of check_drift"]

        for job_id in sorted(downstream):
            job_if = _extract_mapping_if_expr(jobs[job_id], 4)
            if "!cancelled()" not in job_if:
                violations.append(
                    f"{workflow_name} job {job_id!r} is downstream of conditionally skipped "
                    "check_drift and must include '!cancelled()' in its if: expression so "
                    "push/workflow_dispatch runs are not skipped by implicit success()"
                )
            if "validate" in needs_by_job[job_id]:
                if "needs.validate.result == 'success'" not in job_if:
                    violations.append(
                        f"{workflow_name} job {job_id!r} depends on validate downstream of "
                        "check_drift and must explicitly require "
                        "\"needs.validate.result == 'success'\""
                    )

        return violations

    def test_worker_deploy_jobs_downstream_of_check_drift_guard_against_implicit_skip(self):
        for workflow_path in (
            DEPLOY_OPS_CRON_WORKER_WORKFLOW_PATH,
            DEPLOY_PUSH_WORKER_WORKFLOW_PATH,
        ):
            workflow_text = workflow_path.read_text(encoding="utf-8")
            violations = self._find_downstream_check_drift_guard_violations(
                workflow_path.name, workflow_text
            )
            self.assertEqual(
                violations,
                [],
                f"{workflow_path.name} downstream check_drift guard violations:\n"
                + "\n".join(violations),
            )
            jobs = _parse_workflow_job_blocks(workflow_text)
            deploy_if = _extract_mapping_if_expr(jobs["deploy"], 4)
            self.assertIn(
                "!cancelled()",
                deploy_if,
                f"{workflow_path.name} deploy job must include !cancelled()",
            )
            self.assertIn(
                "needs.validate.result == 'success'",
                deploy_if,
                f"{workflow_path.name} deploy job must require needs.validate.result == 'success'",
            )
            self.assertIn(
                "github.event_name == 'push' && github.ref == 'refs/heads/main'",
                deploy_if,
                f"{workflow_path.name} deploy job must run on push to main",
            )
            self.assertIn(
                "github.event_name == 'workflow_dispatch'",
                deploy_if,
                f"{workflow_path.name} deploy job must run on workflow_dispatch",
            )

        # Verify regression guard catches deploy jobs missing !cancelled() or validate result check
        broken_workflow = textwrap.dedent(
            """\
            jobs:
              check_drift:
                if: ${{ github.event_name == 'schedule' }}
                runs-on: ubuntu-latest
                steps: []
              validate:
                needs: check_drift
                if: ${{ !cancelled() && (github.event_name != 'schedule' || needs.check_drift.outputs.should_deploy == 'true') }}
                runs-on: ubuntu-latest
                steps: []
              deploy:
                needs: validate
                if: ${{ (github.event_name == 'push' && github.ref == 'refs/heads/main') || github.event_name == 'workflow_dispatch' || github.event_name == 'schedule' }}
                runs-on: ubuntu-latest
                steps: []
            """
        )
        broken_violations = self._find_downstream_check_drift_guard_violations(
            "synthetic_worker.yml", broken_workflow
        )
        self.assertEqual(len(broken_violations), 2)
        self.assertTrue(any("!cancelled()" in msg for msg in broken_violations))
        self.assertTrue(
            any("needs.validate.result == 'success'" in msg for msg in broken_violations)
        )

    @staticmethod
    def _find_python_heredoc_violations(
        yaml_text: str,
        *,
        source_label: str,
        max_lines: int = 25,
    ) -> list[str]:
        violations: list[str] = []
        lines = yaml_text.splitlines()
        start_pattern = re.compile(
            r"\bpython(?:3(?:\.\d+)?)?\b[^\n]*<<-?\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1"
        )
        idx = 0
        while idx < len(lines):
            match = start_pattern.search(lines[idx])
            if not match:
                idx += 1
                continue
            delimiter = match.group(2)
            start_line = idx + 1
            body_lines: list[str] = []
            idx += 1
            closed = False
            while idx < len(lines):
                if lines[idx].strip() == delimiter:
                    closed = True
                    idx += 1
                    break
                body_lines.append(lines[idx])
                idx += 1
            if not closed:
                violations.append(
                    f"{source_label}:{start_line}: unterminated Python heredoc <<{delimiter}"
                )
                continue
            if len(body_lines) > max_lines:
                violations.append(
                    f"{source_label}:{start_line}: inline Python heredoc has {len(body_lines)} "
                    f"lines (max {max_lines}); extract into scripts/"
                )
            dedented = textwrap.dedent("\n".join(body_lines))
            try:
                ast.parse(dedented, filename=f"{source_label}:{start_line}")
            except SyntaxError as exc:
                violations.append(
                    f"{source_label}:{start_line}: inline Python heredoc has invalid syntax: {exc}"
                )
        return violations

    def test_workflow_and_action_python_heredocs_are_bounded_and_valid_ast(self):
        yaml_files: list[Path] = []
        for base_dir in (WORKFLOWS_DIR, REPO_ROOT / ".github" / "actions"):
            if base_dir.is_dir():
                yaml_files.extend(sorted(base_dir.rglob("*.yml")))
                yaml_files.extend(sorted(base_dir.rglob("*.yaml")))
        self.assertTrue(yaml_files, "Expected GitHub workflow/action YAML files to scan")

        all_violations: list[str] = []
        for yaml_path in yaml_files:
            rel_label = str(yaml_path.relative_to(REPO_ROOT))
            all_violations.extend(
                self._find_python_heredoc_violations(
                    yaml_path.read_text(encoding="utf-8"),
                    source_label=rel_label,
                    max_lines=25,
                )
            )
        self.assertEqual(
            all_violations,
            [],
            "Inline Python heredoc violations detected:\n" + "\n".join(all_violations),
        )

        # Verify guard catches oversized heredocs and syntax errors
        oversized_yaml = (
            "      - run: |\n"
            "          python3 - <<'PY'\n"
            + "".join(f"          x_{i} = {i}\n" for i in range(26))
            + "          PY\n"
        )
        oversized_violations = self._find_python_heredoc_violations(
            oversized_yaml, source_label="synthetic_oversized.yml", max_lines=25
        )
        self.assertEqual(len(oversized_violations), 1)
        self.assertIn("26 lines (max 25)", oversized_violations[0])

        invalid_ast_yaml = (
            "      - run: |\n          python3 - <<'PY'\n          def broken(:\n          PY\n"
        )
        invalid_ast_violations = self._find_python_heredoc_violations(
            invalid_ast_yaml, source_label="synthetic_syntax.yml", max_lines=25
        )
        self.assertEqual(len(invalid_ast_violations), 1)
        self.assertIn("invalid syntax", invalid_ast_violations[0])


if __name__ == "__main__":
    unittest.main()

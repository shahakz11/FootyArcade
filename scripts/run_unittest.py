#!/usr/bin/env python3
"""Stdlib-only unittest runner with optional zero-skip CI enforcement.

Accepts file paths (e.g. ``tests/test_foo.py``) and dotted unittest targets
(e.g. ``tests.test_content_hubs_and_guides.TestContentHubsAndGuides``).

When ``--fail-on-skip`` is passed — or when ``FAIL_ON_SKIP=1`` or ``CI=true``
is set in the environment (unless ``--allow-skip`` or ``FAIL_ON_SKIP=0`` is
specified) — any skipped test causes a non-zero exit code.
"""

from __future__ import annotations

import argparse
import os
import sys
import unittest
from collections.abc import Sequence
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

_TRUTHY = {"1", "true", "yes", "on"}
_FALSY = {"0", "false", "no", "off"}


def should_fail_on_skip(
    *,
    cli_fail_on_skip: bool = False,
    cli_allow_skip: bool = False,
    env: dict[str, str] | None = None,
) -> bool:
    """Resolve whether skipped tests should fail the run."""
    if cli_allow_skip:
        return False
    if cli_fail_on_skip:
        return True

    environ = os.environ if env is None else env
    raw_fail = environ.get("FAIL_ON_SKIP", "").strip().lower()
    if raw_fail in _TRUTHY:
        return True
    if raw_fail in _FALSY:
        return False

    raw_ci = environ.get("CI", "").strip().lower()
    return raw_ci in _TRUTHY


def normalize_target(target: str) -> str:
    """Convert a test file path (tests/test_x.py) into a dotted unittest name."""
    cleaned = target.strip()
    if cleaned.endswith(".py"):
        cleaned = cleaned[:-3].replace("\\", "/").lstrip("./")
        return cleaned.replace("/", ".")
    return cleaned


def run_targets(
    targets: Sequence[str],
    *,
    fail_on_skip: bool = False,
    verbosity: int = 1,
    stream=None,
) -> int:
    """Load and run unittest targets, returning 0 on success and 1 on failure."""
    out = sys.stderr if stream is None else stream

    if not targets:
        print("ERROR: At least one unittest target is required.", file=out)
        return 2

    repo_root_str = str(REPO_ROOT)
    if repo_root_str not in sys.path:
        sys.path.insert(0, repo_root_str)

    loader = unittest.TestLoader()
    suite = unittest.TestSuite()
    for target in targets:
        dotted = normalize_target(target)
        try:
            loaded = loader.loadTestsFromName(dotted)
        except Exception as exc:
            print(f"ERROR: Failed to load unittest target {target!r} ({dotted}): {exc}", file=out)
            return 1
        suite.addTests(loaded)

    runner = unittest.TextTestRunner(stream=out, verbosity=verbosity)
    result = runner.run(suite)

    if result.testsRun == 0 and not result.skipped:
        print(f"ERROR: No tests were executed for targets: {', '.join(targets)}", file=out)
        return 1

    if not result.wasSuccessful():
        return 1

    if fail_on_skip and result.skipped:
        print(
            f"\nERROR: {len(result.skipped)} test(s) were unexpectedly skipped "
            "(zero-skip enforcement is active):",
            file=out,
        )
        for test_case, reason in result.skipped:
            print(f"  - {test_case.id()}: {reason}", file=out)
        return 1

    return 0


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run Python unittest targets with optional zero-skip enforcement."
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--fail-on-skip",
        action="store_true",
        help="Exit non-zero if any test is skipped.",
    )
    group.add_argument(
        "--allow-skip",
        action="store_true",
        help="Allow skipped tests even when CI=true or FAIL_ON_SKIP=1.",
    )
    parser.add_argument(
        "-v",
        "--verbose",
        action="store_true",
        help="Run unittest with verbosity=2.",
    )
    parser.add_argument(
        "targets",
        nargs="+",
        help="One or more test file paths or dotted unittest targets.",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    fail_on_skip = should_fail_on_skip(
        cli_fail_on_skip=args.fail_on_skip,
        cli_allow_skip=args.allow_skip,
    )
    return run_targets(
        args.targets,
        fail_on_skip=fail_on_skip,
        verbosity=2 if args.verbose else 1,
    )


if __name__ == "__main__":
    raise SystemExit(main())

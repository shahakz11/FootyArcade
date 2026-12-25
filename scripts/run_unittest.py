#!/usr/bin/env python3
"""Stdlib-only unittest runner with bounded parallelism and optional zero-skip CI enforcement.

Accepts file paths (e.g. ``tests/test_foo.py``) and dotted unittest targets
(e.g. ``tests.test_content_hubs_and_guides.TestContentHubsAndGuides``).

When ``--fail-on-skip`` is passed — or when ``FAIL_ON_SKIP=1`` or ``CI=true``
is set in the environment (unless ``--allow-skip`` or ``FAIL_ON_SKIP=0`` is
specified) — any skipped test causes a non-zero exit code.

When multiple targets are passed and ``jobs > 1`` (configured via ``--jobs`` or
``PY_TEST_JOBS``, defaulting to ``min(4, os.cpu_count())``), each target runs in
an isolated child process inside a bounded worker pool with per-target buffered
output and ``SIGINT``/``SIGTERM`` forwarding. Pass ``--jobs 1`` for serial
in-process execution.
"""

from __future__ import annotations

import argparse
import math
import os
import re
import signal
import subprocess
import sys
import threading
import time
import unittest
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

DEFAULT_MAX_JOBS = 4

_TRUTHY = {"1", "true", "yes", "on"}
_FALSY = {"0", "false", "no", "off"}
_POSITIVE_INT_RE = re.compile(r"^[1-9]\d*$")
_RAN_TESTS_RE = re.compile(r"^Ran (\d+) tests? in ", re.MULTILINE)


@dataclass(frozen=True)
class WorkUnit:
    """Single unit of work (an unsharded target or a method shard) executed by one worker."""

    label: str
    targets: tuple[str, ...]
    expected_test_count: int | None = None
    is_sharded: bool = False


@dataclass(frozen=True)
class TargetResult:
    """Captured outcome of running a single unittest target in a child process."""

    target: str
    returncode: int
    stdout: str
    stderr: str
    duration_seconds: float
    reason: str | None = None
    tests_run: int | None = None

    @property
    def failed(self) -> bool:
        return self.returncode != 0


def get_default_jobs(cpu_count: int | None = None) -> int:
    """Return default worker count: min(DEFAULT_MAX_JOBS, os.cpu_count())."""
    count = os.cpu_count() if cpu_count is None else cpu_count
    if count is None or count < 1:
        return 1
    return max(1, min(DEFAULT_MAX_JOBS, int(count)))


def parse_positive_int(raw_value: str | int, source_label: str) -> int:
    """Parse a strictly positive integer (>= 1) from a CLI flag or env var."""
    if isinstance(raw_value, bool):
        raise ValueError(
            f"Invalid {source_label} value {raw_value!r}: expected a positive integer (>= 1)."
        )
    value = str(raw_value).strip()
    if not _POSITIVE_INT_RE.fullmatch(value):
        raise ValueError(
            f"Invalid {source_label} value {raw_value!r}: expected a positive integer (>= 1)."
        )
    return int(value)


def resolve_jobs(
    *,
    cli_jobs: str | int | None = None,
    env: Mapping[str, str] | None = None,
    cpu_count: int | None = None,
) -> int:
    """Resolve worker concurrency from --jobs, PY_TEST_JOBS, or CPU default."""
    if cli_jobs is not None:
        return parse_positive_int(cli_jobs, "--jobs")

    environ = os.environ if env is None else env
    raw_env = environ.get("PY_TEST_JOBS")
    if raw_env is not None and raw_env.strip() != "":
        return parse_positive_int(raw_env, "PY_TEST_JOBS")

    return get_default_jobs(cpu_count=cpu_count)


def should_fail_on_skip(
    *,
    cli_fail_on_skip: bool = False,
    cli_allow_skip: bool = False,
    env: Mapping[str, str] | None = None,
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


def _format_failure_reason(returncode: int) -> str:
    if returncode < 0:
        sig_num = -returncode
        try:
            sig_name = signal.Signals(sig_num).name
        except ValueError:
            sig_name = str(sig_num)
        return f"terminated by signal {sig_name}"
    return f"exited with code {returncode}"


def _run_targets_serial(
    targets: Sequence[str],
    *,
    fail_on_skip: bool,
    verbosity: int,
    out,
) -> int:
    """Load and run unittest targets serially in the current process."""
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


def _collect_leaf_test_ids(suite: unittest.TestSuite) -> list[str] | None:
    """Flatten a TestSuite into deterministic leaf TestCase IDs, or None on load error."""
    ids: list[str] = []
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            nested = _collect_leaf_test_ids(item)
            if nested is None:
                return None
            ids.extend(nested)
        else:
            test_id = item.id()
            if test_id.startswith("unittest.loader."):
                return None
            ids.append(test_id)
    return ids


def discover_target_test_ids(target: str) -> list[str] | None:
    """Discover leaf unittest test IDs for a target without running tests.

    Returns ``None`` if the target fails to import or yields zero tests so the
    caller can fall back to running the original target unsharded and surfacing
    the exact worker error.
    """
    added_paths: list[str] = []
    repo_root_str = str(REPO_ROOT)
    candidate_paths: list[str] = []
    raw_pypath = os.environ.get("PYTHONPATH", "")
    if raw_pypath:
        candidate_paths.extend(p for p in raw_pypath.split(os.pathsep) if p)
    candidate_paths.append(repo_root_str)

    for entry in reversed(candidate_paths):
        if entry not in sys.path:
            sys.path.insert(0, entry)
            added_paths.append(entry)

    try:
        dotted = normalize_target(target)
        loader = unittest.TestLoader()
        try:
            suite = loader.loadTestsFromName(dotted)
        except Exception:
            return None
        leaf_ids = _collect_leaf_test_ids(suite)
        if not leaf_ids:
            return None
        return leaf_ids
    finally:
        for entry in added_paths:
            try:
                sys.path.remove(entry)
            except ValueError:
                pass


def plan_sharded_work_units(
    targets: Sequence[str],
    jobs: int,
) -> tuple[list[WorkUnit], int | None]:
    """Partition unittest targets into balanced child-process WorkUnits.

    Keeps small targets and TestCase classes intact while splitting oversized
    TestCase classes into deterministic round-robin method shards so adjacent
    heavy tests are spread evenly across workers.

    Returns ``(work_units, expected_total_tests)`` where ``expected_total_tests``
    is ``None`` if any target could not be discovered ahead of time.
    """
    if jobs <= 1:
        return [WorkUnit(label=t, targets=(t,)) for t in targets], None

    discovered: list[tuple[str, list[str] | None]] = [
        (target, discover_target_test_ids(target)) for target in targets
    ]
    all_discoverable = all(ids is not None for _, ids in discovered)
    total_tests = sum(len(ids) for _, ids in discovered if ids is not None)

    if total_tests == 0:
        return [WorkUnit(label=t, targets=(t,)) for t in targets], None

    # Cap each shard at ceil(total_tests / jobs) so oversized classes split across
    # workers without creating excessive child processes (each child pays one-time
    # module import and catalog load overhead).
    max_tests_per_shard = max(1, math.ceil(total_tests / jobs))

    planned_entries: list[tuple[int, int, WorkUnit]] = []
    order_idx = 0

    for target, test_ids in discovered:
        if test_ids is None:
            planned_entries.append(
                (0, order_idx, WorkUnit(label=target, targets=(target,), expected_test_count=None))
            )
            order_idx += 1
            continue

        if len(test_ids) <= max_tests_per_shard:
            planned_entries.append(
                (
                    len(test_ids),
                    order_idx,
                    WorkUnit(
                        label=target,
                        targets=(target,),
                        expected_test_count=len(test_ids),
                        is_sharded=False,
                    ),
                )
            )
            order_idx += 1
            continue

        # Group by owning TestCase class in discovery order.
        classes_in_order: list[str] = []
        tests_by_class: dict[str, list[str]] = {}
        for tid in test_ids:
            cls_key = tid.rsplit(".", 1)[0] if "." in tid else target
            if cls_key not in tests_by_class:
                classes_in_order.append(cls_key)
                tests_by_class[cls_key] = []
            tests_by_class[cls_key].append(tid)

        for cls_key in classes_in_order:
            cls_tests = tests_by_class[cls_key]
            cls_short = cls_key.rsplit(".", 1)[-1]
            if len(cls_tests) <= max_tests_per_shard:
                planned_entries.append(
                    (
                        len(cls_tests),
                        order_idx,
                        WorkUnit(
                            label=f"{target}::{cls_short} ({len(cls_tests)} tests)",
                            targets=tuple(cls_tests),
                            expected_test_count=len(cls_tests),
                            is_sharded=True,
                        ),
                    )
                )
                order_idx += 1
            else:
                # Partition in small contiguous blocks distributed round-robin across
                # shards: preserves prefix locality for lazily-cached fixtures while
                # avoiding alphabetical skew (e.g. test_a*..test_l* piling into shard 1).
                num_shards = math.ceil(len(cls_tests) / max_tests_per_shard)
                block_size = min(4, max(1, len(cls_tests) // (num_shards * 2) or 1))
                buckets: list[list[str]] = [[] for _ in range(num_shards)]
                for block_idx, start in enumerate(range(0, len(cls_tests), block_size)):
                    buckets[block_idx % num_shards].extend(cls_tests[start : start + block_size])
                for shard_idx, shard_tests in enumerate(buckets):
                    if not shard_tests:
                        continue
                    planned_entries.append(
                        (
                            len(shard_tests),
                            order_idx,
                            WorkUnit(
                                label=(
                                    f"{target}::{cls_short} "
                                    f"[shard {shard_idx + 1}/{num_shards}, {len(shard_tests)} tests]"
                                ),
                                targets=tuple(shard_tests),
                                expected_test_count=len(shard_tests),
                                is_sharded=True,
                            ),
                        )
                    )
                    order_idx += 1

    # Schedule largest work units first (LPT) so heavy shards start immediately
    # at t=0 and smaller sibling targets backfill cleanly without straggler tails.
    planned_entries.sort(key=lambda item: (-item[0], item[1]))

    planned = [unit for _, _, unit in planned_entries]
    expected_total = total_tests if all_discoverable else None
    return planned, expected_total


def _parse_tests_run(stdout_text: str, stderr_text: str) -> int | None:
    """Extract the total test count reported by unittest TextTestRunner."""
    matches = _RAN_TESTS_RE.findall(stderr_text)
    if not matches:
        matches = _RAN_TESTS_RE.findall(stdout_text)
    if not matches:
        return None
    return sum(int(m) for m in matches)


def _build_worker_command(
    target: str | Sequence[str],
    *,
    fail_on_skip: bool,
    verbosity: int,
    python_executable: str,
) -> list[str]:
    cmd = [
        python_executable,
        str(Path(__file__).resolve()),
        "--jobs",
        "1",
        "--fail-on-skip" if fail_on_skip else "--allow-skip",
    ]
    if verbosity >= 2:
        cmd.append("--verbose")
    if isinstance(target, str):
        cmd.append(target)
    else:
        cmd.extend(target)
    return cmd


def _flush_target_result(result: TargetResult, *, stream, stdout_stream, stderr_stream) -> None:
    """Write a completed target's buffered output atomically without interleaving."""
    header_target = stderr_stream if stream is None else stream
    out_target = stdout_stream if stream is None else stream
    err_target = stderr_stream if stream is None else stream

    header_target.write(f"\n=== Running {result.target} ({result.duration_seconds:.2f}s) ===\n")
    ended_with_newline = True

    if result.stdout:
        out_target.write(result.stdout)
        ended_with_newline = result.stdout.endswith("\n")

    if result.stderr:
        err_target.write(result.stderr)
        ended_with_newline = result.stderr.endswith("\n")

    if result.failed:
        if not ended_with_newline:
            err_target.write("\n")
        reason = result.reason or _format_failure_reason(result.returncode)
        err_target.write(f"FAIL: {result.target} ({reason})\n")

    if hasattr(out_target, "flush"):
        out_target.flush()
    if err_target is not out_target and hasattr(err_target, "flush"):
        err_target.flush()


def _run_targets_parallel(
    targets: Sequence[str | WorkUnit],
    *,
    fail_on_skip: bool,
    verbosity: int,
    stream,
    jobs: int,
    python_executable: str,
    register_signal_handlers: bool,
    expected_total_tests: int | None = None,
) -> int:
    """Execute unittest targets or sharded WorkUnits concurrently in isolated child processes."""
    out = sys.stderr if stream is None else stream
    work_units: list[WorkUnit] = [
        t if isinstance(t, WorkUnit) else WorkUnit(label=t, targets=(t,)) for t in targets
    ]
    worker_count = min(jobs, len(work_units))

    active_children: set[subprocess.Popen[str]] = set()
    children_lock = threading.Lock()
    output_lock = threading.Lock()
    stop_event = threading.Event()
    interrupted_signal: int | None = None

    def _forward_signal(signum: int, _frame) -> None:
        nonlocal interrupted_signal
        already_interrupted = interrupted_signal is not None
        interrupted_signal = signum
        stop_event.set()
        with children_lock:
            children = list(active_children)
        for child in children:
            try:
                if already_interrupted:
                    child.kill()
                else:
                    child.send_signal(signum)
            except OSError:
                # Child may have already exited.
                pass

    prev_sigint = None
    prev_sigterm = None
    installed_signals = False
    if register_signal_handlers and threading.current_thread() is threading.main_thread():
        prev_sigint = signal.getsignal(signal.SIGINT)
        prev_sigterm = signal.getsignal(signal.SIGTERM)
        signal.signal(signal.SIGINT, _forward_signal)
        signal.signal(signal.SIGTERM, _forward_signal)
        installed_signals = True

    results: list[TargetResult | None] = [None] * len(work_units)

    def _run_one(index: int, unit: WorkUnit) -> None:
        if stop_event.is_set():
            return

        cmd = _build_worker_command(
            unit.targets,
            fail_on_skip=fail_on_skip,
            verbosity=verbosity,
            python_executable=python_executable,
        )
        started = time.monotonic()
        try:
            proc = subprocess.Popen(
                cmd,
                cwd=REPO_ROOT,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
        except OSError as exc:
            duration = time.monotonic() - started
            res = TargetResult(
                target=unit.label,
                returncode=1,
                stdout="",
                stderr="",
                duration_seconds=duration,
                reason=str(exc),
            )
            results[index] = res
            with output_lock:
                _flush_target_result(
                    res,
                    stream=stream,
                    stdout_stream=sys.stdout,
                    stderr_stream=sys.stderr,
                )
            return

        with children_lock:
            if stop_event.is_set():
                try:
                    proc.terminate()
                except OSError:
                    pass
            active_children.add(proc)

        try:
            stdout_text, stderr_text = proc.communicate()
            returncode = proc.returncode
        finally:
            with children_lock:
                active_children.discard(proc)

        duration = time.monotonic() - started
        reason = None if returncode == 0 else _format_failure_reason(returncode)
        tests_run = _parse_tests_run(stdout_text or "", stderr_text or "")
        res = TargetResult(
            target=unit.label,
            returncode=returncode,
            stdout=stdout_text or "",
            stderr=stderr_text or "",
            duration_seconds=duration,
            reason=reason,
            tests_run=tests_run,
        )
        results[index] = res
        with output_lock:
            _flush_target_result(
                res,
                stream=stream,
                stdout_stream=sys.stdout,
                stderr_stream=sys.stderr,
            )

    try:
        with ThreadPoolExecutor(max_workers=worker_count) as executor:
            futures = [executor.submit(_run_one, idx, unit) for idx, unit in enumerate(work_units)]
            for future in futures:
                future.result()
    finally:
        if installed_signals:
            signal.signal(signal.SIGINT, prev_sigint)
            signal.signal(signal.SIGTERM, prev_sigterm)

    if interrupted_signal is not None:
        try:
            sig_name = signal.Signals(interrupted_signal).name
        except ValueError:
            sig_name = str(interrupted_signal)
        print(f"\nPython unittest run interrupted by {sig_name}.", file=out)
        if hasattr(out, "flush"):
            out.flush()
        return 128 + interrupted_signal

    completed = [res for res in results if res is not None]
    failures = [res for res in completed if res.failed]
    passed = len(work_units) - len(failures)

    executed_counts = [res.tests_run for res in completed if res.tests_run is not None]
    executed_total = sum(executed_counts) if len(executed_counts) == len(work_units) else None

    if expected_total_tests is not None:
        print(
            f"\nPython unittest summary: {passed}/{len(work_units)} targets passed "
            f"({worker_count} workers, {executed_total if executed_total is not None else '?'}/"
            f"{expected_total_tests} tests executed).",
            file=out,
        )
    else:
        print(
            f"\nPython unittest summary: {passed}/{len(work_units)} targets passed "
            f"({worker_count} workers).",
            file=out,
        )

    if failures:
        print("Failed targets:", file=out)
        for failure in failures:
            reason = failure.reason or _format_failure_reason(failure.returncode)
            print(f"  - {failure.target}: {reason}", file=out)
        if hasattr(out, "flush"):
            out.flush()
        return 1

    if expected_total_tests is not None and executed_total != expected_total_tests:
        print(
            f"ERROR: Sharded test count mismatch: executed {executed_total} tests across "
            f"{len(work_units)} work units, expected {expected_total_tests}.",
            file=out,
        )
        if hasattr(out, "flush"):
            out.flush()
        return 1

    if hasattr(out, "flush"):
        out.flush()
    return 0


def run_targets(
    targets: Sequence[str],
    *,
    fail_on_skip: bool = False,
    verbosity: int = 1,
    stream=None,
    jobs: int | None = None,
    python_executable: str = sys.executable,
    register_signal_handlers: bool = True,
    shard_tests: bool = False,
) -> int:
    """Load and run unittest targets, returning 0 on success and non-zero on failure."""
    out = sys.stderr if stream is None else stream

    if not targets:
        print("ERROR: At least one unittest target is required.", file=out)
        return 2

    effective_jobs = resolve_jobs() if jobs is None else parse_positive_int(jobs, "--jobs")

    if effective_jobs == 1 or (not shard_tests and len(targets) <= 1):
        return _run_targets_serial(
            targets,
            fail_on_skip=fail_on_skip,
            verbosity=verbosity,
            out=out,
        )

    if shard_tests:
        work_units, expected_total = plan_sharded_work_units(targets, jobs=effective_jobs)
        if len(work_units) <= 1:
            return _run_targets_serial(
                targets,
                fail_on_skip=fail_on_skip,
                verbosity=verbosity,
                out=out,
            )
        return _run_targets_parallel(
            work_units,
            fail_on_skip=fail_on_skip,
            verbosity=verbosity,
            stream=stream,
            jobs=effective_jobs,
            python_executable=python_executable,
            register_signal_handlers=register_signal_handlers,
            expected_total_tests=expected_total,
        )

    return _run_targets_parallel(
        targets,
        fail_on_skip=fail_on_skip,
        verbosity=verbosity,
        stream=stream,
        jobs=effective_jobs,
        python_executable=python_executable,
        register_signal_handlers=register_signal_handlers,
    )


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run Python unittest targets with optional zero-skip CI enforcement."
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
        "-j",
        "--jobs",
        default=None,
        help=(
            "Maximum number of parallel worker processes "
            "(defaults to PY_TEST_JOBS or min(4, CPU count); use 1 for serial execution)."
        ),
    )
    parser.add_argument(
        "--shard-tests",
        action="store_true",
        help=(
            "Discover unittest test cases ahead of time and shard oversized targets/classes "
            "across parallel worker processes when jobs > 1."
        ),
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
    try:
        jobs = resolve_jobs(cli_jobs=args.jobs)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    fail_on_skip = should_fail_on_skip(
        cli_fail_on_skip=args.fail_on_skip,
        cli_allow_skip=args.allow_skip,
    )
    return run_targets(
        args.targets,
        fail_on_skip=fail_on_skip,
        verbosity=2 if args.verbose else 1,
        jobs=jobs,
        shard_tests=args.shard_tests,
    )


if __name__ == "__main__":
    raise SystemExit(main())

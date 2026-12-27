#!/usr/bin/env python3
"""Shared CI verification runner for Playmaker / FootyArcade.

Defines and executes all blocking pull-request verification checks enforced by
.github/workflows/deploy.yml across three named stages:
  - compile_and_stage
  - verify_daily_puzzles
  - verify_puzzle_integrity

Both GitHub Actions and local contributors (`npm run verify:ci`) invoke this
script so local verification stays in parity with CI. Uses only the Python
3.10+ standard library.
"""

from __future__ import annotations

import argparse
import shlex
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Literal
from collections.abc import Sequence

REPO_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Check:
    """Single blocking CI verification command."""

    name: str
    runtime: Literal["python", "node"]
    args: tuple[str, ...]


STAGES: dict[str, tuple[Check, ...]] = {
    "compile_and_stage": (
        Check(
            name="Compile daily puzzles",
            runtime="python",
            args=("fetch_daily.py", "--max-back-days", "7"),
        ),
        Check(
            name="Verify league pages have zero compiler drift",
            runtime="python",
            args=("scripts/check_league_drift.py",),
        ),
        Check(
            name="Verify analytics event tracking",
            runtime="python",
            args=(
                "scripts/run_unittest.py",
                "--fail-on-skip",
                "tests/test_analytics_event_tracking.py",
            ),
        ),
        Check(
            name="Stage Firebase Hosting dist",
            runtime="python",
            args=("scripts/stage_hosting_dist.py",),
        ),
        Check(
            name="Verify post-staging site, hosting, SEO, accessibility, entity, hygiene, and CI parity guardrails",
            runtime="python",
            args=(
                "scripts/run_unittest.py",
                "--fail-on-skip",
                "--shard-tests",
                "tests/test_stage_hosting_dist.py",
                "tests/test_pwa_manifest_and_metadata.py",
                "tests/test_web_image_budgets.py",
                "tests/test_var_mechanism.py",
                "tests/test_dataset_claims_parity.py",
                "tests/test_lives_counter_parity.py",
                "tests/test_geo_parity.py",
                "tests.test_content_hubs_and_guides.TestContentHubsAndGuides",
                "tests.test_seo_robots_sitemap.TestSeoRobotsAndSitemap",
                "tests/test_game_suggestions.py",
                "tests/test_spanish_localization.py",
                "tests/test_utc_cron_and_archive_bugs.py",
                "tests/test_material_symbols_subset.py",
                "tests/test_icon_accessibility.py",
                "tests/test_canonical_entity_ids.py",
                "tests/test_repo_hygiene.py",
                "tests/test_ci_parity.py",
            ),
        ),
        Check(
            name="Validate fixtures calendar and raw API cache freshness",
            runtime="python",
            args=(
                "scripts/sync_fixtures_calendar.py",
                "--validate",
                "--strict-raw-cache",
                "--max-cache-age-hours",
                "336",
            ),
        ),
    ),
    "verify_daily_puzzles": (
        Check(
            name="Verify daily puzzles (Blocking Deterministic Gate)",
            runtime="python",
            args=(
                "scripts/verify_daily_puzzles.py",
                "--all-days",
                "--strict-league-data",
                "--no-ai-guard",
                "--no-fix",
                "--no-report-sheet",
                "--dry-run",
            ),
        ),
    ),
    "verify_puzzle_integrity": (
        Check(
            name="Verify puzzle verifier, This & That integrity, and League Mode packs",
            runtime="python",
            args=(
                "scripts/run_unittest.py",
                "--fail-on-skip",
                "--shard-tests",
                "tests/test_puzzle_verifier.py",
                "tests/test_this_and_that_integrity.py",
                "tests/test_league_mode_packs.py",
            ),
        ),
    ),
}


def resolve_stages(stage: str) -> tuple[str, ...]:
    """Return the ordered tuple of stage names to execute."""
    if stage == "all":
        return tuple(STAGES.keys())
    if stage not in STAGES:
        raise ValueError(f"Unknown stage: {stage!r}")
    return (stage,)


def build_command(
    check: Check,
    python_executable: str = sys.executable,
    node_executable: str = "node",
) -> list[str]:
    """Build the argv list for a Check using the resolved runtime executable."""
    if check.runtime == "python":
        return [python_executable, *check.args]
    if check.runtime == "node":
        return [node_executable, *check.args]
    raise ValueError(f"Unsupported runtime: {check.runtime!r}")


def run_stages(
    stage: str = "all",
    repo_root: Path = REPO_ROOT,
    python_executable: str = sys.executable,
) -> int:
    """Run all blocking checks for the selected stage(s), failing fast."""
    stage_names = resolve_stages(stage)
    needs_node = any(
        check.runtime == "node" for stage_name in stage_names for check in STAGES[stage_name]
    )

    node_executable = "node"
    if needs_node:
        resolved_node = shutil.which("node")
        if resolved_node is None:
            print(
                "ERROR: 'node' executable not found on PATH. "
                "Install Node.js 20+ to run the JavaScript CI checks.",
                file=sys.stderr,
                flush=True,
            )
            return 1
        node_executable = resolved_node

    total_commands = sum(len(STAGES[stage_name]) for stage_name in stage_names)
    completed = 0

    for stage_name in stage_names:
        print(f"\n=== Stage: {stage_name} ===", flush=True)
        for check in STAGES[stage_name]:
            cmd = build_command(
                check,
                python_executable=python_executable,
                node_executable=node_executable,
            )
            print(f"[{check.name}] $ {shlex.join(cmd)}", flush=True)
            result = subprocess.run(cmd, cwd=repo_root, check=False)
            if result.returncode != 0:
                print(
                    f"ERROR: Check failed ({check.name}) with exit code {result.returncode}.",
                    file=sys.stderr,
                    flush=True,
                )
                return result.returncode
            completed += 1

    print(
        f"\nAll {completed}/{total_commands} CI verification commands passed (stage={stage}).",
        flush=True,
    )
    return 0


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run Playmaker / FootyArcade blocking CI verification checks."
    )
    parser.add_argument(
        "--stage",
        choices=("all", *STAGES.keys()),
        default="all",
        help="CI stage to run (default: all).",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    return run_stages(stage=args.stage)


if __name__ == "__main__":
    raise SystemExit(main())

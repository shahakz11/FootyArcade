#!/usr/bin/env python3
"""Fail CI if compiled league pages under leagues/ or es/ligas/ drift from source templates."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LEAGUE_DRIFT_PATHS = ("leagues/", "es/ligas/")


def check_league_drift(repo_root: Path = REPO_ROOT) -> int:
    """Return 0 when leagues/ and es/ligas/ have no git diff, else print drifted paths and return non-zero."""
    result = subprocess.run(
        ["git", "diff", "--exit-code", "--", *LEAGUE_DRIFT_PATHS],
        cwd=repo_root,
        check=False,
        stdout=subprocess.DEVNULL,
    )
    if result.returncode == 0:
        print("✓ No compiler drift detected under leagues/ or es/ligas/", flush=True)
        return 0

    names = subprocess.run(
        ["git", "diff", "--name-only", "--", *LEAGUE_DRIFT_PATHS],
        cwd=repo_root,
        check=False,
        capture_output=True,
        text=True,
    )
    drifted = [line.strip() for line in names.stdout.splitlines() if line.strip()]
    print(
        "ERROR: Compiled league pages drifted after running fetch_daily.py --max-back-days 7.\n"
        "Update the source templates/builders and commit the regenerated league HTML files.\n"
        f"Drifted files ({len(drifted)}):",
        file=sys.stderr,
        flush=True,
    )
    for path in drifted[:25]:
        print(f"  - {path}", file=sys.stderr, flush=True)
    if len(drifted) > 25:
        print(f"  ... and {len(drifted) - 25} more", file=sys.stderr, flush=True)
    return result.returncode or 1


def main() -> int:
    return check_league_drift()


if __name__ == "__main__":
    raise SystemExit(main())

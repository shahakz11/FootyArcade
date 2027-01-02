#!/usr/bin/env python3
"""Fail CI if compiled league pages under leagues/ or es/ligas/ drift from source templates."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LEAGUE_DRIFT_PATHS = ("leagues/", "es/ligas/")
LASTMOD_MANIFEST_REL_PATH = "data/lastmod_manifest.json"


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


def check_league_manifest_drift(repo_root: Path = REPO_ROOT) -> int:
    """Return 0 when data/lastmod_manifest.json has no drifted league route entries vs git index/HEAD."""
    manifest_file = repo_root / LASTMOD_MANIFEST_REL_PATH
    if not manifest_file.is_file():
        return 0

    baseline = subprocess.run(
        ["git", "show", f":{LASTMOD_MANIFEST_REL_PATH}"],
        cwd=repo_root,
        check=False,
        capture_output=True,
        text=True,
    )
    if baseline.returncode != 0:
        baseline = subprocess.run(
            ["git", "show", f"HEAD:{LASTMOD_MANIFEST_REL_PATH}"],
            cwd=repo_root,
            check=False,
            capture_output=True,
            text=True,
        )
    if baseline.returncode != 0:
        return 0

    try:
        base_routes = json.loads(baseline.stdout).get("routes", {})
        disk_routes = json.loads(manifest_file.read_text(encoding="utf-8")).get("routes", {})
    except (ValueError, OSError):
        return 0

    all_league_keys = sorted(
        k
        for k in (set(base_routes) | set(disk_routes))
        if isinstance(k, str) and k.startswith(LEAGUE_DRIFT_PATHS)
    )
    drifted = [k for k in all_league_keys if base_routes.get(k) != disk_routes.get(k)]
    if not drifted:
        print(
            "✓ No lastmod manifest drift detected for leagues/ or es/ligas/",
            flush=True,
        )
        return 0

    print(
        f"ERROR: {LASTMOD_MANIFEST_REL_PATH} drifted for league pages after running "
        "fetch_daily.py --max-back-days 7.\n"
        f"Commit the updated {LASTMOD_MANIFEST_REL_PATH} alongside regenerated league HTML files "
        "so UTC midnight rollovers do not bump dateModified.\n"
        f"Drifted manifest routes ({len(drifted)}):",
        file=sys.stderr,
        flush=True,
    )
    for route in drifted[:25]:
        print(f"  - {route}", file=sys.stderr, flush=True)
    if len(drifted) > 25:
        print(f"  ... and {len(drifted) - 25} more", file=sys.stderr, flush=True)
    return 1


def main() -> int:
    rc = check_league_drift()
    if rc != 0:
        return rc
    return check_league_manifest_drift()


if __name__ == "__main__":
    raise SystemExit(main())

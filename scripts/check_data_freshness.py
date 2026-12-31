#!/usr/bin/env python3
"""
scripts/check_data_freshness.py

Audits Playmaker football datasets and scheduling calendars against freshness SLAs
so stale Transfermarkt snapshots or expiring fixture calendars are surfaced early
instead of silently aging.

Exit codes:
  0 — All datasets within SLA (or advisory-only mode without --fail-on-breach)
  1 — One or more datasets breached hard SLA when --fail-on-breach is enabled
"""

from __future__ import annotations

import argparse
import csv
import datetime
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent


def _parse_iso_date(raw: str) -> datetime.date | None:
    s = str(raw or "").strip()[:10]
    if len(s) != 10:
        return None
    try:
        return datetime.date.fromisoformat(s)
    except ValueError:
        return None


def _git_last_commit_date(rel_path: str, root_dir: Path = ROOT_DIR) -> datetime.date | None:
    try:
        out = subprocess.check_output(
            ["git", "log", "-1", "--format=%cs", "--", rel_path],
            cwd=str(root_dir),
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=10,
        ).strip()
        return _parse_iso_date(out)
    except Exception:
        return None


def _check_fixtures_calendar(
    today: datetime.date,
    root_dir: Path,
    warn_horizon_days: int = 60,
    breach_horizon_days: int = 21,
) -> dict[str, Any]:
    path = root_dir / "data" / "fixtures_calendar.json"
    if not path.exists():
        return {
            "dataset": "data/fixtures_calendar.json",
            "status": "breach",
            "detail": "File missing",
        }
    data = json.loads(path.read_text(encoding="utf-8"))
    fixtures = data.get("fixtures", data) if isinstance(data, dict) else data
    dates = [
        d
        for f in (fixtures or [])
        if isinstance(f, dict) and (d := _parse_iso_date(f.get("date", ""))) is not None
    ]
    if not dates:
        return {
            "dataset": "data/fixtures_calendar.json",
            "status": "breach",
            "detail": "No valid fixture dates found",
        }
    max_date = max(dates)
    horizon_days = (max_date - today).days
    if horizon_days < breach_horizon_days:
        status = "breach"
    elif horizon_days < warn_horizon_days:
        status = "warn"
    else:
        status = "ok"
    return {
        "dataset": "data/fixtures_calendar.json",
        "status": status,
        "latest_date": max_date.isoformat(),
        "horizon_days": horizon_days,
        "total_fixtures": len(dates),
        "detail": f"Covers through {max_date.isoformat()} ({horizon_days} days ahead, {len(dates)} fixtures)",
    }


def _check_transfer_csv(
    today: datetime.date,
    root_dir: Path,
    warn_age_days: int = 180,
    breach_age_days: int = 365,
) -> dict[str, Any]:
    path = root_dir / "daily_transfer_games.csv"
    if not path.exists():
        return {
            "dataset": "daily_transfer_games.csv",
            "status": "breach",
            "detail": "File missing",
        }
    latest: datetime.date | None = None
    row_count = 0
    with path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            row_count += 1
            d = _parse_iso_date(row.get("transfer_date", ""))
            if d is not None and (latest is None or d > latest):
                latest = d
    if latest is None:
        return {
            "dataset": "daily_transfer_games.csv",
            "status": "breach",
            "detail": "No valid transfer_date values found",
        }
    age_days = (today - latest).days
    if age_days > breach_age_days:
        status = "breach"
    elif age_days > warn_age_days:
        status = "warn"
    else:
        status = "ok"
    return {
        "dataset": "daily_transfer_games.csv",
        "status": status,
        "latest_date": latest.isoformat(),
        "age_days": age_days,
        "rows": row_count,
        "detail": f"Latest transfer_date={latest.isoformat()} ({age_days} days old, {row_count} rows)",
    }


def _check_git_aged_file(
    rel_path: str,
    today: datetime.date,
    root_dir: Path,
    warn_age_days: int = 120,
    breach_age_days: int = 240,
) -> dict[str, Any]:
    path = root_dir / rel_path
    if not path.exists():
        return {"dataset": rel_path, "status": "breach", "detail": "File missing"}
    commit_date = _git_last_commit_date(rel_path, root_dir)
    if commit_date is None:
        mtime_date = datetime.datetime.fromtimestamp(path.stat().st_mtime, tz=datetime.UTC).date()
        commit_date = mtime_date
    age_days = (today - commit_date).days
    if age_days > breach_age_days:
        status = "breach"
    elif age_days > warn_age_days:
        status = "warn"
    else:
        status = "ok"
    return {
        "dataset": rel_path,
        "status": status,
        "latest_date": commit_date.isoformat(),
        "age_days": age_days,
        "detail": f"Last updated {commit_date.isoformat()} ({age_days} days ago)",
    }


def evaluate_freshness(
    today: datetime.date | None = None,
    root_dir: Path = ROOT_DIR,
) -> dict[str, Any]:
    ref_today = today or datetime.datetime.now(datetime.UTC).date()
    checks = [
        _check_fixtures_calendar(ref_today, root_dir),
        _check_transfer_csv(ref_today, root_dir),
        _check_git_aged_file("all_players.json", ref_today, root_dir),
        _check_git_aged_file("data/player_career_stats_summary.json", ref_today, root_dir),
        _check_git_aged_file("historical_careers.json", ref_today, root_dir),
    ]
    breaches = [c for c in checks if c["status"] == "breach"]
    warnings = [c for c in checks if c["status"] == "warn"]
    return {
        "checked_date": ref_today.isoformat(),
        "ok": len(breaches) == 0,
        "breaches": len(breaches),
        "warnings": len(warnings),
        "checks": checks,
    }


def write_step_summary(report: dict[str, Any]) -> None:
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    if not summary_path:
        return
    lines = [
        f"## Football Dataset Freshness SLA (`{report['checked_date']}`)",
        "",
        f"- **Breaches:** {report['breaches']} | **Warnings:** {report['warnings']}",
        "",
        "| Dataset | Status | Detail |",
        "| --- | --- | --- |",
    ]
    icons = {"ok": "✅ OK", "warn": "⚠️ WARN", "breach": "❌ BREACH"}
    for c in report["checks"]:
        lines.append(
            f"| `{c['dataset']}` | {icons.get(c['status'], c['status'])} | {c['detail']} |"
        )
    lines.append("")
    with open(summary_path, "a", encoding="utf-8") as fh:
        fh.write("\n".join(lines))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Audit Playmaker dataset freshness against SLAs.")
    parser.add_argument("--fail-on-breach", action="store_true")
    parser.add_argument("--json-out", default="")
    args = parser.parse_args(argv)

    report = evaluate_freshness()
    write_step_summary(report)
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2)
    print(json.dumps(report, indent=2))
    if args.fail_on_breach and not report["ok"]:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

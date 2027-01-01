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


GAME_DATASET_PARITY_MAP: dict[str, tuple[str, ...]] = {
    "top_transfers": (
        "daily_transfer_games.csv",
        "daily_nationality_transfer_games.csv",
    ),
    "transfer_destination": ("daily_destination_games.csv",),
    "career_flight": ("daily_destination_games.csv",),
    "linem_up": ("daily_linem_up_games.csv", "data/daily_linem_up_games.json"),
}


def _parse_iso_date(raw: str) -> datetime.date | None:
    s = str(raw or "").strip()[:10]
    if len(s) != 10:
        return None
    try:
        return datetime.date.fromisoformat(s)
    except ValueError:
        return None


def _parse_freshness_date(raw: str) -> datetime.date | None:
    cleaned = " ".join(str(raw or "").strip().split())
    if not cleaned:
        return None
    iso = _parse_iso_date(cleaned)
    if iso is not None:
        return iso
    for fmt in ("%B %Y", "%b %Y", "%Y-%m"):
        try:
            parsed = datetime.datetime.strptime(cleaned, fmt).replace(tzinfo=datetime.UTC)
            return datetime.date(parsed.year, parsed.month, 1)
        except ValueError:
            continue
    return None


def _classify_age(age_days: int, warn_age_days: int, breach_age_days: int) -> str:
    if age_days > breach_age_days:
        return "breach"
    if age_days > warn_age_days:
        return "warn"
    return "ok"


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


def _check_dated_csv(
    rel_path: str,
    date_column: str,
    today: datetime.date,
    root_dir: Path,
    warn_age_days: int = 120,
    breach_age_days: int = 210,
) -> dict[str, Any]:
    path = root_dir / rel_path
    if not path.exists():
        return {
            "dataset": rel_path,
            "status": "breach",
            "detail": "File missing",
        }
    latest: datetime.date | None = None
    row_count = 0
    with path.open("r", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            row_count += 1
            d = _parse_iso_date(row.get(date_column, ""))
            if d is not None and (latest is None or d > latest):
                latest = d
    if latest is None:
        return {
            "dataset": rel_path,
            "status": "breach",
            "detail": f"No valid {date_column} values found",
        }
    age_days = (today - latest).days
    status = _classify_age(age_days, warn_age_days, breach_age_days)
    return {
        "dataset": rel_path,
        "status": status,
        "date_source": f"csv:{date_column}",
        "latest_date": latest.isoformat(),
        "age_days": age_days,
        "rows": row_count,
        "detail": f"Latest {date_column}={latest.isoformat()} ({age_days} days old, {row_count} rows)",
    }


def _check_transfer_csv(
    today: datetime.date,
    root_dir: Path,
    warn_age_days: int = 120,
    breach_age_days: int = 210,
) -> dict[str, Any]:
    return _check_dated_csv(
        "daily_transfer_games.csv",
        "transfer_date",
        today,
        root_dir,
        warn_age_days=warn_age_days,
        breach_age_days=breach_age_days,
    )


def _check_dated_json_records(
    rel_path: str,
    date_field: str,
    today: datetime.date,
    root_dir: Path,
    warn_age_days: int = 120,
    breach_age_days: int = 210,
) -> dict[str, Any]:
    path = root_dir / rel_path
    if not path.exists():
        return {
            "dataset": rel_path,
            "status": "breach",
            "detail": "File missing",
        }
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return {
            "dataset": rel_path,
            "status": "breach",
            "detail": f"Failed to parse JSON: {exc}",
        }
    records = data if isinstance(data, list) else []
    latest: datetime.date | None = None
    for item in records:
        if not isinstance(item, dict):
            continue
        d = _parse_iso_date(item.get(date_field, ""))
        if d is not None and (latest is None or d > latest):
            latest = d
    if latest is None:
        return {
            "dataset": rel_path,
            "status": "breach",
            "detail": f"No valid {date_field} values found",
        }
    age_days = (today - latest).days
    status = _classify_age(age_days, warn_age_days, breach_age_days)
    return {
        "dataset": rel_path,
        "status": status,
        "date_source": f"json:{date_field}",
        "latest_date": latest.isoformat(),
        "age_days": age_days,
        "rows": len(records),
        "detail": f"Latest {date_field}={latest.isoformat()} ({age_days} days old, {len(records)} records)",
    }


def _check_json_as_of_date(
    rel_path: str,
    today: datetime.date,
    root_dir: Path,
    warn_age_days: int = 120,
    breach_age_days: int = 240,
    require_as_of_date: bool = True,
) -> dict[str, Any]:
    path = root_dir / rel_path
    if not path.exists():
        return {"dataset": rel_path, "status": "breach", "detail": "File missing"}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return {
            "dataset": rel_path,
            "status": "breach",
            "detail": f"Failed to parse JSON: {exc}",
        }

    raw_as_of = data.get("as_of_date") if isinstance(data, dict) else None
    as_of_date = _parse_iso_date(raw_as_of) if raw_as_of is not None else None
    if as_of_date is not None:
        age_days = (today - as_of_date).days
        status = _classify_age(age_days, warn_age_days, breach_age_days)
        return {
            "dataset": rel_path,
            "status": status,
            "date_source": "as_of_date",
            "latest_date": as_of_date.isoformat(),
            "age_days": age_days,
            "detail": f"as_of_date={as_of_date.isoformat()} ({age_days} days old)",
        }

    if require_as_of_date:
        return {
            "dataset": rel_path,
            "status": "breach",
            "date_source": "none",
            "detail": "Missing or invalid top-level as_of_date",
        }

    git_date = _git_last_commit_date(rel_path, root_dir)
    git_iso = git_date.isoformat() if git_date is not None else None
    diagnostic_suffix = f"git commit {git_iso}, diagnostic only" if git_iso else "no git date"
    return {
        "dataset": rel_path,
        "status": "warn",
        "date_source": "none",
        "git_last_commit_date": git_iso,
        "detail": f"No internal as_of_date field ({diagnostic_suffix})",
    }


def _check_games_json_freshness_parity(
    checks: list[dict[str, Any]],
    root_dir: Path,
    warn_lag_days: int = 45,
    breach_lag_days: int = 90,
) -> dict[str, Any]:
    path = root_dir / "games.json"
    if not path.exists():
        return {
            "dataset": "games.json",
            "status": "breach",
            "detail": "File missing",
        }
    try:
        games = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return {
            "dataset": "games.json",
            "status": "breach",
            "detail": f"Failed to parse JSON: {exc}",
        }
    if not isinstance(games, list):
        return {
            "dataset": "games.json",
            "status": "breach",
            "detail": "Expected a JSON list of game definitions",
        }

    observed_by_dataset: dict[str, datetime.date] = {}
    for check in checks:
        latest_raw = check.get("latest_date")
        if latest_raw:
            parsed = _parse_iso_date(str(latest_raw))
            if parsed is not None:
                observed_by_dataset[str(check["dataset"])] = parsed

    mismatches: list[dict[str, Any]] = []
    worst_status = "ok"
    checked_pairs = 0

    for game in games:
        if not isinstance(game, dict):
            continue
        game_id = str(game.get("id") or "").strip()
        datasets = GAME_DATASET_PARITY_MAP.get(game_id)
        if not datasets:
            continue
        claimed_raw = str(game.get("freshnessDate") or "").strip()
        claimed_date = _parse_freshness_date(claimed_raw)
        if claimed_date is None:
            mismatches.append(
                {
                    "game_id": game_id,
                    "dataset": datasets[0],
                    "claimed_freshness": claimed_raw or None,
                    "status": "warn",
                    "detail": "Missing or unparseable freshnessDate",
                }
            )
            if worst_status == "ok":
                worst_status = "warn"
            continue

        for ds in datasets:
            observed_date = observed_by_dataset.get(ds)
            if observed_date is None:
                continue
            checked_pairs += 1
            lag_days = (claimed_date - observed_date).days
            if lag_days > breach_lag_days:
                pair_status = "breach"
            elif lag_days > warn_lag_days:
                pair_status = "warn"
            else:
                pair_status = "ok"
            if pair_status != "ok":
                mismatches.append(
                    {
                        "game_id": game_id,
                        "dataset": ds,
                        "claimed_freshness": claimed_raw,
                        "claimed_date": claimed_date.isoformat(),
                        "observed_date": observed_date.isoformat(),
                        "lag_days": lag_days,
                        "status": pair_status,
                    }
                )
                if pair_status == "breach" or worst_status == "ok":
                    worst_status = pair_status

    if not mismatches:
        detail = f"All {checked_pairs} mapped game freshnessDate claims align within {warn_lag_days} days"
    else:
        parts = []
        for m in mismatches:
            if "lag_days" in m:
                parts.append(
                    f"{m['game_id']} claims {m['claimed_freshness']} vs {m['dataset']} "
                    f"{m['observed_date']} ({m['lag_days']}d lag)"
                )
            else:
                parts.append(f"{m['game_id']} ({m['detail']})")
        detail = "; ".join(parts)

    return {
        "dataset": "games.json",
        "status": worst_status,
        "checked_pairs": checked_pairs,
        "mismatches": mismatches,
        "detail": detail,
    }


def evaluate_freshness(
    today: datetime.date | None = None,
    root_dir: Path = ROOT_DIR,
) -> dict[str, Any]:
    ref_today = today or datetime.datetime.now(datetime.UTC).date()
    checks = [
        _check_fixtures_calendar(ref_today, root_dir),
        _check_transfer_csv(ref_today, root_dir),
        _check_dated_csv("daily_destination_games.csv", "transfer_date", ref_today, root_dir),
        _check_dated_csv(
            "daily_nationality_transfer_games.csv", "transfer_date", ref_today, root_dir
        ),
        _check_dated_csv("daily_linem_up_games.csv", "date", ref_today, root_dir),
        _check_dated_json_records("data/daily_linem_up_games.json", "date", ref_today, root_dir),
        _check_json_as_of_date(
            "data/player_career_stats_summary.json",
            ref_today,
            root_dir,
            require_as_of_date=True,
        ),
        _check_json_as_of_date(
            "data/wikidata_career_backfill.json",
            ref_today,
            root_dir,
            require_as_of_date=True,
        ),
        _check_json_as_of_date(
            "all_players.json",
            ref_today,
            root_dir,
            require_as_of_date=False,
        ),
        _check_json_as_of_date(
            "historical_careers.json",
            ref_today,
            root_dir,
            require_as_of_date=False,
        ),
    ]
    checks.append(_check_games_json_freshness_parity(checks, root_dir))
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

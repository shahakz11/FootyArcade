"""
scripts/schedule_resolver.py — Shared Daily Puzzle ID & Ledger Resolver
=======================================================================
Single source of truth for resolving (chronological_puzzle_num, content_puzzle_id)
across the daily compiler (`fetch_daily.py`), published permalink archive exporter,
trivia/answer hub builder (`scripts/build_trivia_and_answers.py`), and daily puzzle
verifier (`scripts/verify_daily_puzzles.py`).

Dates before `LEDGER_CUTOVER_DATE` always resolve to linear chronological puzzle IDs
to guarantee historical immutability. Dates on or after `LEDGER_CUTOVER_DATE` resolve
to the contextual matchday content ID from `data/puzzle_schedule_ledger.json` when
present, falling back to the cycle-wrapped content ID when absent. Chronological
puzzle numbers (`chrono_pnum`) increase monotonically (`days_diff + 1`) and never
wrap at `cycle_days`.
"""

from __future__ import annotations

import json
import os
from datetime import UTC, date, datetime, timedelta

# First date where contextual matchday scheduling in data/puzzle_schedule_ledger.json
# activates (matches scripts/contextual_puzzle_scheduler.py TODAY_DATE = 2026-09-15).
LEDGER_CUTOVER_DATE = "2026-09-16"

DEFAULT_LAUNCH_DATE = date(2026, 7, 27)
DEFAULT_TOTAL_DAYS = 180

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_GAMES_JSON_PATH = os.path.join(REPO_ROOT, "games.json")
DEFAULT_SCHEDULE_LEDGER_PATH = os.path.join(REPO_ROOT, "data", "puzzle_schedule_ledger.json")


def _to_date(value) -> date:
    """Normalize a date, datetime, or YYYY-MM-DD string to a datetime.date."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        return datetime.strptime(value.strip(), "%Y-%m-%d").date()
    raise TypeError(f"Unsupported date value: {value!r}")


def resolve_puzzle_ids(
    target_date,
    launch_date_str="",
    game_id="",
    cycle_days=None,
    schedule_ledger=None,
    *,
    cutover_date=LEDGER_CUTOVER_DATE,
    default_cycle_days=DEFAULT_TOTAL_DAYS,
):
    """Resolve (chrono_pnum, content_id) for a given calendar date and game.

    Args:
        target_date: Target calendar date (date, datetime, or 'YYYY-MM-DD' string).
        launch_date_str: Game launch date ('YYYY-MM-DD' string, date, datetime, or empty).
        game_id: Registered game identifier (e.g. 'club_connect', 'top_scorers').
        cycle_days: Game cycle length in days; falls back to `default_cycle_days`.
        schedule_ledger: Loaded `data/puzzle_schedule_ledger.json` mapping or None.
        cutover_date: Fixed date on/after which ledger overrides apply.
        default_cycle_days: Fallback cycle length when `cycle_days` is omitted/invalid.

    Returns:
        Tuple `(chrono_pnum, content_id)` as `(int, int)`, or `(None, None)` if
        `target_date` precedes the game's launch date.
    """
    target_d = _to_date(target_date)
    launch_d = _to_date(launch_date_str) if launch_date_str else DEFAULT_LAUNCH_DATE

    days_diff = (target_d - launch_d).days
    if days_diff < 0:
        return None, None

    effective_cycle = (
        int(cycle_days) if cycle_days and int(cycle_days) > 0 else int(default_cycle_days)
    )
    chrono_pnum = days_diff + 1

    date_str = target_d.strftime("%Y-%m-%d")
    cutover_str = (
        cutover_date.strftime("%Y-%m-%d")
        if isinstance(cutover_date, (date, datetime))
        else str(cutover_date)
    )

    content_id = (days_diff % effective_cycle) + 1
    if date_str >= cutover_str and schedule_ledger and game_id and date_str in schedule_ledger:
        day_entry = schedule_ledger.get(date_str)
        if isinstance(day_entry, dict):
            ledger_content = day_entry.get("puzzles", {}).get(game_id)
            if ledger_content is not None:
                content_id = int(ledger_content)

    return chrono_pnum, content_id


def load_game_schedule_config(
    game_id: str,
    games_json_path: str = DEFAULT_GAMES_JSON_PATH,
) -> tuple[str, int | None]:
    """Return `(launch_date_str, cycle_days)` for `game_id` from `games.json`."""
    if not game_id or not games_json_path or not os.path.exists(games_json_path):
        return "", None
    with open(games_json_path, encoding="utf-8") as f:
        games = json.load(f)
    if not isinstance(games, list):
        return "", None
    for entry in games:
        if isinstance(entry, dict) and entry.get("id") == game_id:
            launch_date_str = str(entry.get("launchDate") or "")
            raw_cycle = entry.get("cycleDays")
            cycle_days = int(raw_cycle) if raw_cycle and int(raw_cycle) > 0 else None
            return launch_date_str, cycle_days
    return "", None


def load_schedule_ledger(ledger_path: str = DEFAULT_SCHEDULE_LEDGER_PATH) -> dict:
    """Load `data/puzzle_schedule_ledger.json`, returning `{}` when absent."""
    if not ledger_path or not os.path.exists(ledger_path):
        return {}
    with open(ledger_path, encoding="utf-8") as f:
        data = json.load(f)
    return data if isinstance(data, dict) else {}


def resolve_game_puzzle_ids(
    game_id: str,
    target_date=None,
    *,
    games_json_path: str = DEFAULT_GAMES_JSON_PATH,
    ledger_path: str = DEFAULT_SCHEDULE_LEDGER_PATH,
    schedule_ledger=None,
    cycle_days=None,
    cutover_date=LEDGER_CUTOVER_DATE,
    default_cycle_days=DEFAULT_TOTAL_DAYS,
):
    """Resolve `(chrono_pnum, content_id)` for `game_id` using `games.json` and the ledger.

    Defaults `target_date` to the current UTC calendar date when omitted.
    Returns `(None, None)` if `target_date` precedes the game's `launchDate`.
    """
    if target_date is None:
        target_date = datetime.now(UTC).date()
    launch_date_str, config_cycle_days = load_game_schedule_config(
        game_id, games_json_path=games_json_path
    )
    effective_cycle = cycle_days if (cycle_days and int(cycle_days) > 0) else config_cycle_days
    ledger = (
        schedule_ledger
        if schedule_ledger is not None
        else load_schedule_ledger(ledger_path=ledger_path)
    )
    return resolve_puzzle_ids(
        target_date,
        launch_date_str=launch_date_str,
        game_id=game_id,
        cycle_days=effective_cycle,
        schedule_ledger=ledger,
        cutover_date=cutover_date,
        default_cycle_days=default_cycle_days,
    )


def resolve_chrono_puzzle_id(
    game_id: str,
    chrono_pnum: int,
    *,
    games_json_path: str = DEFAULT_GAMES_JSON_PATH,
    ledger_path: str = DEFAULT_SCHEDULE_LEDGER_PATH,
    schedule_ledger=None,
    cycle_days=None,
    cutover_date=LEDGER_CUTOVER_DATE,
    default_cycle_days=DEFAULT_TOTAL_DAYS,
) -> tuple[date | None, int | None]:
    """Reverse-resolve `(game_id, chrono_pnum)` to `(target_date, content_id)`.

    Uses `games.json` launchDate/cycleDays and `data/puzzle_schedule_ledger.json`,
    preserving historical immutability before `cutover_date`.
    Returns `(None, None)` if `game_id` is empty or `chrono_pnum` is invalid (< 1).
    """
    if not game_id or isinstance(chrono_pnum, bool):
        return None, None
    try:
        pnum_int = int(chrono_pnum)
    except (TypeError, ValueError):
        return None, None
    if pnum_int < 1:
        return None, None

    launch_date_str, config_cycle_days = load_game_schedule_config(
        game_id, games_json_path=games_json_path
    )
    launch_d = _to_date(launch_date_str) if launch_date_str else DEFAULT_LAUNCH_DATE
    target_d = launch_d + timedelta(days=pnum_int - 1)
    effective_cycle = cycle_days if (cycle_days and int(cycle_days) > 0) else config_cycle_days
    ledger = (
        schedule_ledger
        if schedule_ledger is not None
        else load_schedule_ledger(ledger_path=ledger_path)
    )
    _, content_id = resolve_puzzle_ids(
        target_d,
        launch_date_str=launch_date_str,
        game_id=game_id,
        cycle_days=effective_cycle,
        schedule_ledger=ledger,
        cutover_date=cutover_date,
        default_cycle_days=default_cycle_days,
    )
    return target_d, content_id

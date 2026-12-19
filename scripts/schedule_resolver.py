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
present, falling back to the linear chronological puzzle number when absent.
"""

from __future__ import annotations

from datetime import date, datetime

# First date where contextual matchday scheduling in data/puzzle_schedule_ledger.json
# activates (matches scripts/contextual_puzzle_scheduler.py TODAY_DATE = 2026-09-15).
LEDGER_CUTOVER_DATE = "2026-09-16"

DEFAULT_LAUNCH_DATE_STR = "2026-07-27"
DEFAULT_LAUNCH_DATE = date(2026, 7, 27)
DEFAULT_TOTAL_DAYS = 180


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
    chrono_pnum = (days_diff % effective_cycle) + 1

    date_str = target_d.strftime("%Y-%m-%d")
    cutover_str = (
        cutover_date.strftime("%Y-%m-%d")
        if isinstance(cutover_date, (date, datetime))
        else str(cutover_date)
    )

    content_id = chrono_pnum
    if date_str >= cutover_str and schedule_ledger and game_id and date_str in schedule_ledger:
        day_entry = schedule_ledger.get(date_str)
        if isinstance(day_entry, dict):
            ledger_content = day_entry.get("puzzles", {}).get(game_id)
            if ledger_content is not None:
                content_id = int(ledger_content)

    return chrono_pnum, content_id

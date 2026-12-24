#!/usr/bin/env python3
"""
verify_this_and_that_llm.py — LLM-Powered Puzzle Verifier for 'This & That'
==========================================================================
Uses Google Gemini API (GEMINI_API_KEY) with Google search grounding to verify
that 'This & That' puzzles are comprehensive and not missing any valid qualifying
senior professional footballers who satisfy both statements simultaneously.

Usage:
    python3 scripts/verify_this_and_that_llm.py --puzzle 1
    python3 scripts/verify_this_and_that_llm.py --limit 5
    python3 scripts/verify_this_and_that_llm.py --puzzle 1 --fix
    python3 scripts/verify_this_and_that_llm.py --puzzle 1 --fix --dry-run
"""

import os
import sys
import csv
import json
import re
import argparse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.llm_verify_utils import (
    NON_RETRYABLE_HTTP_CODES,
    ModelHealthTracker,
    ProviderRateLimiter,
    _normalize_pool_key,
    _resolve_catalog_entry,
    atomic_write_csv,
    build_player_catalog_lookup,
    call_gemini as _call_gemini,
    expand_player_aliases,
    get_gemini_api_key,
    load_all_players_catalog,
    normalize_name as _normalize_name,  # noqa: F401
    parse_json_response as parse_json_response,
    update_this_and_that_csv_pools,
)

_DEFAULT_RATE_LIMITER = ProviderRateLimiter()
_DEFAULT_MODEL_HEALTH = ModelHealthTracker()


def call_gemini(
    system_prompt,
    user_prompt,
    use_search=True,
    api_key=None,
    rate_limiter=None,
    health_tracker=None,
    non_retryable_codes=None,
    models=None,
):
    """
    Queries Google Gemini API using the unified free-tier model waterfall with search when enabled.
    Falls back across available model endpoints with rate-limit pacing and circuit-breaking health tracking.
    """
    limiter = rate_limiter if rate_limiter is not None else _DEFAULT_RATE_LIMITER
    tracker = health_tracker if health_tracker is not None else _DEFAULT_MODEL_HEALTH
    codes = NON_RETRYABLE_HTTP_CODES if non_retryable_codes is None else non_retryable_codes
    return _call_gemini(
        system_prompt,
        user_prompt,
        use_search=use_search,
        api_key=api_key,
        models=models,
        wrap_list_key="qualifying_players",
        rate_limiter=limiter,
        health_tracker=tracker,
        non_retryable_codes=codes,
    )


def _build_catalog_lookup(catalog):
    """
    Normalizes any provided catalog into a ranked lookup mapping normalized names -> player item/name.
    """
    if catalog is None:
        return load_all_players_catalog()
    return build_player_catalog_lookup(catalog)


def update_puzzle_in_csv(
    puzzle_day,
    missing_players,
    csv_path="daily_this_and_that_games.csv",
    catalog=None,
    dry_run=False,
):
    """
    Appends approved missing players into CSV if existing pool < 9 (up to a maximum total of 9),
    synchronizing valid_player_ids and answer_details[].player_id via the shared pool writer.
    Returns (updated_bool, added_players).
    """
    if not os.path.exists(csv_path) or not missing_players:
        return False, []

    updated, added_by_day = update_this_and_that_csv_pools(
        [(int(puzzle_day), list(missing_players))],
        csv_path=csv_path,
        catalog=catalog,
        dry_run=dry_run,
        write_fn=atomic_write_csv,
    )
    return updated, added_by_day.get(int(puzzle_day), [])


def verify_puzzle(
    puzzle_day,
    csv_path="daily_this_and_that_games.csv",
    catalog=None,
    api_key=None,
    fix=False,
    dry_run=False,
):
    """
    Takes a puzzle day, extracts statement_a and statement_b, and existing answers.
    Prompts Gemini with both statements to identify all footballers who qualify for BOTH statements simultaneously.
    Filters candidate answers against ALL_PLAYERS whitelist and returns status, missing_players, model_used.

    If fix=True, automatically appends approved missing players into CSV if pool < 9.
    """
    if not os.path.exists(csv_path):
        return "error", [], f"CSV file not found: {csv_path}"

    row = None
    with open(csv_path, encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for r in reader:
            try:
                if int(r.get("game_day", 0)) == int(puzzle_day):
                    row = r
                    break
            except (ValueError, TypeError):
                continue

    if not row:
        return "error", [], f"Puzzle #{puzzle_day} not found in {csv_path}"

    statement_a = row.get("statement_a", "").strip()
    statement_b = row.get("statement_b", "").strip()
    category = row.get("category", "").strip()

    try:
        existing_names = json.loads(row.get("answer_names", "[]"))
        if not isinstance(existing_names, list):
            existing_names = []
    except Exception:
        existing_names = []

    system_prompt = (
        "You are an expert football (soccer) database auditor for Playmaker.\n"
        "Your task is to identify senior professional footballers who simultaneously qualify for BOTH given statements.\n\n"
        "CRITICAL RULES:\n"
        "1. Active era: senior appearances or transfers from 1990 up to June 2026.\n"
        "2. Every qualifying player must factually meet BOTH Statement A and Statement B.\n"
        "3. Only include footballers who made competitive senior first-team appearances (or officially won the specified trophy / played for both clubs / represented the nation).\n"
        "4. Return clean, standard player names (e.g. 'Frank Lampard', 'Carlos Tevez').\n"
        "5. Output ONLY valid JSON in this format:\n"
        "{\n"
        '  "qualifying_players": ["Player 1", "Player 2", ...],\n'
        '  "confidence": 0.0 to 1.0,\n'
        '  "notes": "Short reasoning"\n'
        "}"
    )

    user_prompt = (
        f"Category: {category}\n"
        f"Statement A: {statement_a}\n"
        f"Statement B: {statement_b}\n\n"
        f"Find all senior professional footballers who satisfy BOTH Statement A and Statement B simultaneously."
    )

    res = call_gemini(system_prompt, user_prompt, use_search=True, api_key=api_key)
    if not res or res.get("status") == "error":
        return "error", [], res.get("reason", "API error") if res else "No response"

    model_used = res.get("model_used", "gemini")
    candidates = res.get("qualifying_players", [])
    if not isinstance(candidates, list):
        return "error", [], "Invalid response format"

    catalog_lookup = _build_catalog_lookup(catalog)
    existing_norm = expand_player_aliases(existing_names, catalog_lookup)

    missing_players = []
    seen_missing_norm = set()

    for cand in candidates:
        if not cand or not isinstance(cand, str):
            continue
        norm_cand = _normalize_pool_key(cand)
        if not norm_cand:
            continue

        # Already in existing puzzle answers
        if norm_cand in existing_norm:
            continue

        # Whitelist filter: candidate must exist in ALL_PLAYERS catalog
        cat_val = _resolve_catalog_entry(cand, catalog_lookup)
        if cat_val is None:
            continue
        if isinstance(cat_val, dict):
            canonical_name = cat_val.get("Name", cand)
        elif isinstance(cat_val, str):
            canonical_name = cat_val
        else:
            canonical_name = cand

        canonical_name = re.sub(r"\s*\(All\)$", "", canonical_name).strip()
        norm_canonical = _normalize_pool_key(canonical_name)

        if norm_canonical in existing_norm:
            continue

        if norm_canonical not in seen_missing_norm:
            seen_missing_norm.add(norm_canonical)
            missing_players.append(canonical_name)

    if fix and missing_players:
        update_puzzle_in_csv(
            puzzle_day, missing_players, csv_path=csv_path, catalog=catalog_lookup, dry_run=dry_run
        )

    return "ok", missing_players, model_used


def main():
    parser = argparse.ArgumentParser(description="Verify This & That puzzles with Gemini API")
    parser.add_argument(
        "--puzzle", type=int, default=None, help="Specific puzzle day to verify (e.g. 1)"
    )
    parser.add_argument("--limit", type=int, default=None, help="Limit number of puzzles to verify")
    parser.add_argument(
        "--fix",
        action="store_true",
        help="Auto-append approved missing players into CSV if pool < 9",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Simulate fixes without modifying CSV"
    )
    parser.add_argument(
        "--csv", default="daily_this_and_that_games.csv", help="Path to This & That games CSV"
    )
    args = parser.parse_args()

    api_key = get_gemini_api_key()
    if not api_key:
        print("❌ Error: GEMINI_API_KEY is not configured in environment or config.json.")
        sys.exit(1)

    print("🔑 GEMINI_API_KEY successfully authenticated.")
    print("📚 Loading player catalog whitelist...")
    catalog = load_all_players_catalog()
    print(f"✅ Loaded {len(catalog):,} entries into whitelist.")

    if args.puzzle:
        puzzles = [args.puzzle]
    else:
        limit = args.limit or 3
        puzzles = list(range(1, limit + 1))

    for day in puzzles:
        print("\n=======================================================")
        print(f"🔍 Auditing This & That Puzzle #{day}")
        print("=======================================================")
        status, missing, model_used = verify_puzzle(
            day, csv_path=args.csv, catalog=catalog, api_key=api_key
        )
        if status == "error":
            print(f"  ⚠️  AI Verification error/skipped: {model_used}")
            continue

        if not missing:
            print(f"  ✅ Perfect! Model {model_used} found 0 missing qualifying players.")
        else:
            print(
                f"  ⚠️  Model {model_used} found {len(missing)} missing qualifying player(s): {missing}"
            )
            if args.fix:
                updated, added = update_puzzle_in_csv(
                    day, missing, csv_path=args.csv, catalog=catalog, dry_run=args.dry_run
                )
                if updated:
                    prefix = "[DRY-RUN] Would add" if args.dry_run else "🔧 Fixed! Appended"
                    print(f"  {prefix} {added} into puzzle #{day} in {args.csv}")
                else:
                    print("  ℹ️  Pool already at limit (>=9) or no eligible players to append.")

    print("\n✅ Verification run complete.")


if __name__ == "__main__":
    main()

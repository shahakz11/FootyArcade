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
    DEFAULT_REVIEW_QUEUE_PATH,
    NON_RETRYABLE_HTTP_CODES,
    ModelHealthTracker,
    ProviderRateLimiter,
    _normalize_pool_key,
    _resolve_catalog_entry,
    apply_csv_update_with_tier1_rollback,
    atomic_write_csv,
    build_player_catalog_lookup,
    call_gemini as _call_gemini,
    emit_review_candidates,
    expand_player_aliases,
    get_gemini_api_key,
    load_all_players_catalog,
    max_answers_for_category,
    normalize_name as _normalize_name,  # noqa: F401
    parse_json_response as parse_json_response,
    update_this_and_that_csv_pools,
)

_DEFAULT_RATE_LIMITER = ProviderRateLimiter()
_DEFAULT_MODEL_HEALTH = ModelHealthTracker()


def cross_examine_pool_with_ai(*args, **kwargs):
    from scripts.verify_daily_puzzles import cross_examine_pool_with_ai as _cross_examine

    return _cross_examine(*args, **kwargs)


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
    Appends approved missing players into CSV up to the category-aware pool cap
    from max_answers_for_category(category), synchronizing valid_player_ids and
    answer_details[].player_id via the shared pool writer.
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


def _filter_this_and_that_candidates(
    puzzle_day, statement_a, statement_b, existing_names, candidates, catalog_lookup
):
    """
    Filters candidate answers against all_players.json whitelist and existing aliases.
    Returns (missing_players, review_records).
    """
    existing_norm = expand_player_aliases(existing_names, catalog_lookup)
    missing_players = []
    review_records = []
    seen_missing_norm = set()
    seen_review_norm = set()

    for cand in candidates:
        if not cand or not isinstance(cand, str):
            continue
        norm_cand = _normalize_pool_key(cand)
        if not norm_cand or norm_cand in existing_norm:
            continue

        # Whitelist filter: candidate must exist in ALL_PLAYERS catalog
        cat_val = _resolve_catalog_entry(cand, catalog_lookup)
        if cat_val is None:
            print(f"  ⚠️  Skipped unindexed candidate not in all_players.json: {cand}")
            if norm_cand not in seen_review_norm:
                seen_review_norm.add(norm_cand)
                review_records.append(
                    {
                        "source": "verify_this_and_that_llm",
                        "game_id": "this_and_that",
                        "puzzle_num": int(puzzle_day or 0),
                        "field": "answer_names",
                        "current": "Missing from This & That pool (not in all_players.json)",
                        "correct": cand.strip(),
                        "reason": (
                            f"Candidate '{cand.strip()}' suggested for '{statement_a}' AND "
                            f"'{statement_b}' but absent from all_players.json."
                        ),
                        "category": "unindexed_candidate",
                    }
                )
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

    return missing_players, review_records


def verify_puzzle(
    puzzle_day,
    csv_path="daily_this_and_that_games.csv",
    catalog=None,
    api_key=None,
    fix=False,
    dry_run=False,
    report_sheet=False,
    review_queue_path=DEFAULT_REVIEW_QUEUE_PATH,
    audit_fn=None,
    health_tracker=None,
    rate_limiter=None,
):
    """
    Takes a puzzle day, extracts statement_a, statement_b, category, and existing answers.
    When fix=True, delegates candidate verification to cross_examine_pool_with_ai for
    2-model consensus, enforces category-aware pool caps via max_answers_for_category,
    and wraps CSV writes in a Tier 1 deterministic snapshot-and-rollback guard.
    Unindexed candidates are routed to the shared review sink when not in dry-run mode.
    Returns (status, missing_players, model_used).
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
    max_pool = max_answers_for_category(category)

    try:
        existing_names = json.loads(row.get("answer_names", "[]"))
        if not isinstance(existing_names, list):
            existing_names = []
    except Exception:
        existing_names = []

    if api_key and not os.environ.get("GEMINI_API_KEY"):
        os.environ["GEMINI_API_KEY"] = api_key

    tracker = health_tracker if health_tracker is not None else _DEFAULT_MODEL_HEALTH
    limiter = rate_limiter if rate_limiter is not None else _DEFAULT_RATE_LIMITER
    catalog_lookup = _build_catalog_lookup(catalog)

    if fix:
        if len(existing_names) >= max_pool:
            print(
                f"  ℹ️  Pool for puzzle #{puzzle_day} ({category or 'default'}) already at "
                f"maximum size ({len(existing_names)} >= {max_pool}); skipping."
            )
            return "ok", [], "pool_at_cap"

        criteria_desc = f"Satisfies BOTH: {statement_a} AND {statement_b}"
        res = cross_examine_pool_with_ai(
            "this_and_that",
            int(puzzle_day),
            1,
            criteria_desc,
            list(existing_names),
            health_tracker=tracker,
            rate_limiter=limiter,
            catalog_lookup=catalog_lookup,
        )
        res_status = (res or {}).get("status", "error")
        if res_status in ("error", "skipped"):
            return "error", [], (res or {}).get("reason", "API error")
        if res_status == "complete":
            return "ok", [], res.get("primary_model") or res.get("model_used") or "gemini"
        if res_status != "success" or not res.get("consensus"):
            print(
                f"  ⚠️  Refusing CSV write for puzzle #{puzzle_day}: 2-model consensus not reached "
                f"(status={res_status})."
            )
            return (
                "unconfirmed",
                [],
                res.get("primary_model") or "single_model_unconfirmed",
            )

        model_used = f"{res.get('primary_model', 'gemini')}+{res.get('secondary_model', 'gemini')}"
        candidates = res.get("missing_added") or []
    else:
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

        res = call_gemini(
            system_prompt,
            user_prompt,
            use_search=True,
            api_key=api_key,
            rate_limiter=limiter,
            health_tracker=tracker,
        )
        if not res or res.get("status") in ("error", "skipped"):
            return "error", [], res.get("reason", "API error") if res else "No response"

        model_used = res.get("model_used", "gemini")
        candidates = res.get("qualifying_players", [])
        if not isinstance(candidates, list):
            return "error", [], "Invalid response format"

    missing_players, review_records = _filter_this_and_that_candidates(
        puzzle_day, statement_a, statement_b, existing_names, candidates, catalog_lookup
    )

    if review_records:
        emit_review_candidates(
            review_records,
            review_queue_path=review_queue_path,
            report_sheet=report_sheet,
            dry_run=dry_run,
            games_audited="this_and_that",
        )

    if fix and missing_players:
        if dry_run:
            updated, added = update_puzzle_in_csv(
                puzzle_day,
                missing_players,
                csv_path=csv_path,
                catalog=catalog_lookup,
                dry_run=True,
            )
            if updated:
                print(f"  [DRY-RUN] Would add {added} into puzzle #{puzzle_day} in {csv_path}")
        else:
            committed, apply_res, rollback_errors = apply_csv_update_with_tier1_rollback(
                csv_path,
                "this_and_that",
                int(puzzle_day),
                lambda: update_puzzle_in_csv(
                    puzzle_day,
                    missing_players,
                    csv_path=csv_path,
                    catalog=catalog_lookup,
                    dry_run=False,
                ),
                dry_run=False,
                audit_fn=audit_fn,
            )
            if rollback_errors:
                print(
                    f"  ↩️  Rolled back CSV update for puzzle #{puzzle_day} due to Tier 1 validation error(s): "
                    f"{rollback_errors}"
                )
            elif committed:
                added = apply_res[1] if isinstance(apply_res, tuple) and len(apply_res) > 1 else []
                print(f"  🔧 Fixed! Appended {added} into puzzle #{puzzle_day} in {csv_path}")
            else:
                print(
                    f"  ℹ️  Pool already at category limit (>={max_pool}) or no eligible players to append."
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
        help="Auto-append 2-model-confirmed missing players into CSV up to category cap with Tier 1 rollback guard",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Simulate fixes without modifying CSV or reports"
    )
    parser.add_argument(
        "--csv", default="daily_this_and_that_games.csv", help="Path to This & That games CSV"
    )
    parser.add_argument(
        "--report-sheet",
        action="store_true",
        default=False,
        help="Also post queued review candidates to Google Sheets webhook",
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

    health_tracker = ModelHealthTracker()
    rate_limiter = ProviderRateLimiter()
    error_puzzles = []
    unconfirmed_puzzles = []
    for day in puzzles:
        print("\n=======================================================")
        print(f"🔍 Auditing This & That Puzzle #{day}")
        print("=======================================================")
        status, missing, model_used = verify_puzzle(
            day,
            csv_path=args.csv,
            catalog=catalog,
            api_key=api_key,
            fix=args.fix,
            dry_run=args.dry_run,
            report_sheet=args.report_sheet,
            health_tracker=health_tracker,
            rate_limiter=rate_limiter,
        )
        if status == "error":
            error_puzzles.append((day, model_used))
            print(f"  ⚠️  AI Verification error/skipped: {model_used}")
            continue
        if status == "unconfirmed":
            unconfirmed_puzzles.append((day, model_used))
            print(f"  ⚠️  2-model consensus not reached ({model_used}); CSV unchanged.")
            continue

        if not missing:
            print(f"  ✅ Perfect! Model {model_used} found 0 missing qualifying players.")
        else:
            print(
                f"  ⚠️  Model {model_used} found {len(missing)} missing qualifying player(s): {missing}"
            )

    if error_puzzles:
        print(
            f"\n❌ AI verification failed for {len(error_puzzles)}/{len(puzzles)} puzzle(s) "
            f"(unconfirmed: {len(unconfirmed_puzzles)}): {[d for d, _ in error_puzzles]}"
        )
        sys.exit(1)

    if unconfirmed_puzzles:
        print(
            f"\n⚠️  Verification run complete with {len(unconfirmed_puzzles)} unconfirmed puzzle(s): "
            f"{[d for d, _ in unconfirmed_puzzles]}"
        )
    else:
        print("\n✅ Verification run complete.")


if __name__ == "__main__":
    main()

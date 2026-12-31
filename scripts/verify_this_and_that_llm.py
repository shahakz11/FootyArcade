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

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.llm_verify_utils import (
    _DEFAULT_VERIFIER_MODEL_HEALTH as _DEFAULT_MODEL_HEALTH,
    _DEFAULT_VERIFIER_RATE_LIMITER as _DEFAULT_RATE_LIMITER,
    DEFAULT_REVIEW_QUEUE_PATH,
    _normalize_pool_key,
    _resolve_catalog_entry,
    apply_verified_csv_fix,
    atomic_write_csv,
    build_catalog_lookup,
    call_gemini as _call_gemini,
    call_gemini_with_defaults,
    cross_examine_pool_with_ai,
    emit_review_candidates,
    expand_player_aliases,
    get_gemini_api_key,
    load_all_players_catalog,
    max_answers_for_category,
    normalize_name as _normalize_name,  # noqa: F401
    parse_json_response as parse_json_response,
    run_verifier_cli,
    update_this_and_that_csv_pools,
)


def call_gemini(*args, **kwargs):
    """Queries Google Gemini API with shared free-tier waterfall defaults and list wrapping."""
    return call_gemini_with_defaults(
        *args, call_fn=_call_gemini, wrap_list_key="qualifying_players", **kwargs
    )


def _build_catalog_lookup(catalog):
    """Normalizes any provided catalog into a ranked lookup mapping normalized names -> player item/name."""
    return build_catalog_lookup(catalog, load_catalog_fn=load_all_players_catalog)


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
        apply_verified_csv_fix(
            csv_path,
            "this_and_that",
            puzzle_day,
            lambda is_dry_run: update_puzzle_in_csv(
                puzzle_day,
                missing_players,
                csv_path=csv_path,
                catalog=catalog_lookup,
                dry_run=is_dry_run,
            ),
            dry_run=dry_run,
            audit_fn=audit_fn,
            target_label=f"puzzle #{puzzle_day}",
            committed_prefix="🔧 Fixed! Appended",
            target_prep="into",
            unchanged_msg=(
                f"ℹ️  Pool already at category limit (>={max_pool}) or no eligible players to append."
            ),
        )

    return "ok", missing_players, model_used


def main():
    run_verifier_cli(
        description="Verify This & That puzzles with Gemini API",
        default_csv="daily_this_and_that_games.csv",
        csv_help="Path to This & That games CSV",
        fix_help=(
            "Auto-append 2-model-confirmed missing players into CSV up to category cap "
            "with Tier 1 rollback guard"
        ),
        verify_fn=verify_puzzle,
        get_api_key_fn=get_gemini_api_key,
        preload_catalog_fn=load_all_players_catalog,
        puzzle_header_fn=lambda day: print(
            f"\n{'=' * 55}\n🔍 Auditing This & That Puzzle #{day}\n{'=' * 55}"
        ),
        exit_on_false=False,
    )


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
verify_anyone_but_llm.py — LLM-Powered Puzzle Verifier for Anyone But
====================================================================
Uses Google Gemini API (GEMINI_API_KEY) with web search grounding to verify
that Anyone But puzzles are comprehensive and not missing any valid qualifying
footballers across all 3 criteria tables.

Usage:
    python3 scripts/verify_anyone_but_llm.py --puzzle 1
    python3 scripts/verify_anyone_but_llm.py --limit 5
    python3 scripts/verify_anyone_but_llm.py --puzzle 1 --fix
"""

import os
import re
import sys
import argparse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)
os.chdir(PROJECT_ROOT)

from fetch_daily import load_anyone_but
from scripts.llm_verify_utils import (
    DEFAULT_REVIEW_QUEUE_PATH,
    NON_RETRYABLE_HTTP_CODES,
    ModelHealthTracker,
    ProviderRateLimiter,
    _normalize_pool_key,
    _resolve_catalog_entry,
    apply_csv_update_with_tier1_rollback,
    build_player_catalog_lookup,
    call_gemini as _call_gemini,
    emit_review_candidates,
    evaluate_anyone_but_numeric_cutoffs,
    expand_player_aliases,
    get_gemini_api_key,
    load_all_players_catalog as _load_all_players_catalog,
    parse_json_response as _parse_json_response,
    update_anyone_but_csv_pool,
)

_DEFAULT_RATE_LIMITER = ProviderRateLimiter()
_DEFAULT_MODEL_HEALTH = ModelHealthTracker()


def cross_examine_pool_with_ai(*args, **kwargs):
    from scripts.verify_daily_puzzles import cross_examine_pool_with_ai as _cross_examine

    return _cross_examine(*args, **kwargs)


def parse_json_response(text):
    return _parse_json_response(text, allow_list=False)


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
    limiter = rate_limiter if rate_limiter is not None else _DEFAULT_RATE_LIMITER
    tracker = health_tracker if health_tracker is not None else _DEFAULT_MODEL_HEALTH
    codes = NON_RETRYABLE_HTTP_CODES if non_retryable_codes is None else non_retryable_codes
    return _call_gemini(
        system_prompt,
        user_prompt,
        use_search=use_search,
        api_key=api_key,
        models=models,
        rate_limiter=limiter,
        health_tracker=tracker,
        non_retryable_codes=codes,
    )


def load_all_players_catalog(catalog_path=None):
    return _load_all_players_catalog(
        catalog_path=catalog_path,
        include_aliases=True,
        fallback_js=False,
    )


def _build_catalog_lookup(catalog):
    """Normalizes a catalog dict/list into a ranked lookup mapping normalized names and aliases -> player entry."""
    if catalog is None:
        return load_all_players_catalog()
    return build_player_catalog_lookup(catalog)


def _expand_player_norms(name, catalog_lookup):
    """Returns normalized name plus canonical Name and all Aliases if present in catalog_lookup."""
    return expand_player_aliases([name], catalog_lookup)


def _filter_anyone_but_candidates(
    excluded_star,
    table_label,
    existing_answers,
    qualifying,
    catalog_lookup,
    career_stats_lookup=None,
    puzzle_num=0,
    table_num=1,
):
    """
    Filters candidate players against all_players.json whitelist, excluded_star aliases,
    existing answers, and shared numeric cutoffs.
    Returns (missing_players, review_records).
    """
    existing_norm = expand_player_aliases(existing_answers, catalog_lookup)
    excluded_norms = _expand_player_norms(excluded_star, catalog_lookup)

    missing = []
    review_records = []
    seen_missing_norm = set()
    seen_review_keys = set()

    for cand in qualifying:
        if not cand or not isinstance(cand, str):
            continue
        cnorm = _normalize_pool_key(cand)
        if not cnorm or cnorm in excluded_norms or cnorm in existing_norm:
            continue

        # Whitelist filter: candidate must exist in all_players.json
        cp = _resolve_catalog_entry(cand, catalog_lookup)
        if cp is None:
            print(f"  ⚠️  Skipped unindexed candidate not in all_players.json: {cand}")
            rkey = ("unindexed_candidate", cnorm)
            if rkey not in seen_review_keys:
                seen_review_keys.add(rkey)
                review_records.append(
                    {
                        "source": "verify_anyone_but_llm",
                        "game_id": "anyone_but",
                        "puzzle_num": int(puzzle_num or 0),
                        "field": f"answers (Table {table_num})",
                        "current": f"Missing from Table {table_num} (not in all_players.json)",
                        "correct": cand.strip(),
                        "reason": (
                            f"Candidate '{cand.strip()}' suggested for Table {table_num} "
                            f"({table_label}) but absent from all_players.json."
                        ),
                        "category": "unindexed_candidate",
                    }
                )
            continue

        if isinstance(cp, dict):
            canonical_name = cp.get("Name", cand)
        elif isinstance(cp, str):
            canonical_name = cp
        else:
            canonical_name = cand

        canonical_name = re.sub(r"\s*\(All\)$", "", canonical_name).strip()
        norm_canonical = _normalize_pool_key(canonical_name)
        if (
            not norm_canonical
            or norm_canonical in excluded_norms
            or norm_canonical in existing_norm
            or norm_canonical in seen_missing_norm
        ):
            continue

        # Shared programmatic numeric cutoff check (peak market value & career goals)
        cutoff_decision, cutoff_reason = evaluate_anyone_but_numeric_cutoffs(
            table_label,
            cp,
            canonical_name=canonical_name,
            career_stats_lookup=career_stats_lookup,
        )
        if cutoff_decision == "reject":
            print(
                f"  ⚠️  Rejected candidate failing numeric cutoff ({canonical_name}): {cutoff_reason}"
            )
            continue
        if cutoff_decision == "review":
            print(
                f"  ⚠️  Routed candidate to human review instead of auto-appending "
                f"({canonical_name}): {cutoff_reason}"
            )
            rkey = ("cutoff_review", norm_canonical)
            if rkey not in seen_review_keys:
                seen_review_keys.add(rkey)
                review_records.append(
                    {
                        "source": "verify_anyone_but_llm",
                        "game_id": "anyone_but",
                        "puzzle_num": int(puzzle_num or 0),
                        "field": f"answers (Table {table_num})",
                        "current": f"Missing from Table {table_num} (career stats unverified)",
                        "correct": canonical_name,
                        "reason": cutoff_reason,
                        "category": "cutoff_review",
                    }
                )
            continue

        seen_missing_norm.add(norm_canonical)
        missing.append(canonical_name)

    return missing, review_records


def verify_puzzle_table(
    excluded_star,
    table_label,
    existing_answers,
    api_key=None,
    catalog=None,
    career_stats_lookup=None,
    puzzle_num=0,
    table_num=1,
    review_records=None,
    review_queue_path=None,
    report_sheet=False,
    dry_run=False,
    health_tracker=None,
    rate_limiter=None,
):
    """
    Asks Gemini to identify all senior professional footballers (1990–June 2026)
    who satisfy table_label, strictly excluding excluded_star.
    Enforces all_players.json catalog whitelist, maps aliases to canonical Name,
    and deduplicates against existing answers and excluded_star aliases.
    Returns (status, missing_candidates, model_used).
    """
    system_prompt = (
        "You are a rigorous, fact-based football database verifier for Playmaker.\n"
        "Your task is to identify prominent senior professional footballers who factually meet a given criteria.\n"
        "CRITICAL RULES:\n"
        "1. Active period: senior appearances or transfers from 1990 up to June 2026.\n"
        "2. The excluded player CANNOT be included under any circumstances.\n"
        "3. Only include footballers who made senior competitive first-team appearances for the relevant clubs.\n"
        "4. Return clean, standard football names (e.g. 'Ederson', 'Ruben Dias').\n"
        "Output ONLY valid JSON:\n"
        "{\n"
        '  "qualifying_players": ["Player 1", "Player 2", ...],\n'
        '  "confidence": 0.0 to 1.0,\n'
        '  "notes": "Short explanation"\n'
        "}"
    )

    user_prompt = (
        f"Excluded Player: {excluded_star}\n"
        f"Criterion: {table_label}\n\n"
        f"Please list all senior professional footballers (from 1990 to June 2026) who meet this criterion.\n"
        f"Do NOT include {excluded_star}."
    )

    limiter = rate_limiter if rate_limiter is not None else _DEFAULT_RATE_LIMITER
    tracker = health_tracker if health_tracker is not None else _DEFAULT_MODEL_HEALTH
    res = call_gemini(
        system_prompt,
        user_prompt,
        use_search=True,
        api_key=api_key,
        rate_limiter=limiter,
        health_tracker=tracker,
    )
    if res is None or res.get("status") in ("error", "skipped"):
        return (
            (res or {}).get("status", "error"),
            [],
            (res or {}).get("reason", "API error"),
        )

    qualifying = res.get("qualifying_players", [])
    if not isinstance(qualifying, list):
        return "error", [], "Invalid response format"

    catalog_lookup = _build_catalog_lookup(catalog)
    missing, local_reviews = _filter_anyone_but_candidates(
        excluded_star,
        table_label,
        existing_answers,
        qualifying,
        catalog_lookup,
        career_stats_lookup=career_stats_lookup,
        puzzle_num=puzzle_num,
        table_num=table_num,
    )

    if review_records is not None:
        review_records.extend(local_reviews)
    if local_reviews and review_queue_path:
        emit_review_candidates(
            local_reviews,
            review_queue_path=review_queue_path,
            report_sheet=report_sheet,
            dry_run=dry_run,
            games_audited="anyone_but",
        )

    return "ok", missing, res.get("model_used", "gemini")


def update_puzzle_in_csv(
    puzzle_num,
    table_num,
    additions,
    csv_path="daily_anyone_but_games.csv",
    dry_run=False,
    catalog=None,
):
    if dry_run:
        return bool(additions)
    return update_anyone_but_csv_pool(
        puzzle_num, table_num, additions, csv_path=csv_path, catalog=catalog
    )


def verify_puzzle(
    puzzle_num,
    fix=False,
    dry_run=False,
    api_key=None,
    catalog=None,
    csv_path="daily_anyone_but_games.csv",
    career_stats_lookup=None,
    report_sheet=False,
    review_queue_path=DEFAULT_REVIEW_QUEUE_PATH,
    audit_fn=None,
    health_tracker=None,
    rate_limiter=None,
):
    game_data, _ = load_anyone_but(puzzle_num, csv_path=csv_path)
    if not game_data:
        print(f"❌ Puzzle #{puzzle_num} not found in {csv_path}")
        return False

    if api_key and not os.environ.get("GEMINI_API_KEY"):
        os.environ["GEMINI_API_KEY"] = api_key

    tracker = health_tracker if health_tracker is not None else _DEFAULT_MODEL_HEALTH
    limiter = rate_limiter if rate_limiter is not None else _DEFAULT_RATE_LIMITER
    catalog_lookup = _build_catalog_lookup(catalog)
    excluded = game_data.get("excluded_player", "Unknown")
    tables = game_data.get("tables", [])
    print("\n=======================================================")
    print(f"🔍 Auditing Anyone But Puzzle #{puzzle_num} (Excluded: {excluded})")
    print("=======================================================")

    all_ok = True
    all_review_records = []
    for tbl in tables:
        t_num = tbl.get("table_number", 1)
        label = tbl.get("label", "")
        answers = tbl.get("answers", [])
        print(f'\n  [Table {t_num}] "{label}"')
        print(f"  Existing answer count: {len(answers)} ({', '.join(answers[:4])}...)")

        if fix:
            criteria_desc = f"{label} (excluding {excluded})"
            res = cross_examine_pool_with_ai(
                "anyone_but",
                puzzle_num,
                t_num,
                criteria_desc,
                list(answers),
                health_tracker=tracker,
                rate_limiter=limiter,
                catalog_lookup=catalog_lookup,
            )
            res_status = (res or {}).get("status", "error")
            if res_status in ("error", "skipped"):
                print(
                    f"  ⚠️  AI Verification {res_status}: {(res or {}).get('reason', 'API error')}"
                )
                all_ok = False
                continue
            if res_status == "complete":
                print(
                    f"  ✅ Perfect! 2-model check found 0 missing players ({res.get('notes', '')})."
                )
                continue
            if res_status != "success" or not res.get("consensus"):
                print(
                    f"  ⚠️  Refusing CSV write for Table {t_num}: 2-model consensus not reached "
                    f"(status={res_status})."
                )
                all_ok = False
                continue

            raw_confirmed = res.get("missing_added") or []
            missing, table_reviews = _filter_anyone_but_candidates(
                excluded,
                label,
                answers,
                raw_confirmed,
                catalog_lookup,
                career_stats_lookup=career_stats_lookup,
                puzzle_num=puzzle_num,
                table_num=t_num,
            )
            all_review_records.extend(table_reviews)
            model_used = (
                f"{res.get('primary_model', 'gemini')}+{res.get('secondary_model', 'gemini')}"
            )
        else:
            table_reviews = []
            status, missing, model_used = verify_puzzle_table(
                excluded,
                label,
                answers,
                api_key=api_key,
                catalog=catalog_lookup,
                career_stats_lookup=career_stats_lookup,
                puzzle_num=puzzle_num,
                table_num=t_num,
                review_records=table_reviews,
                health_tracker=tracker,
                rate_limiter=limiter,
            )
            all_review_records.extend(table_reviews)
            if status in ("error", "skipped"):
                print(f"  ⚠️  AI Verification {status}: {model_used}")
                all_ok = False
                continue

        if not missing:
            print(f"  ✅ Perfect! Model {model_used} found 0 missing players.")
        else:
            print(
                f"  ⚠️  Model {model_used} suggested {len(missing)} potentially missing player(s): {missing}"
            )
            all_ok = False
            if fix:
                if dry_run:
                    updated = update_puzzle_in_csv(
                        puzzle_num,
                        t_num,
                        missing,
                        csv_path=csv_path,
                        dry_run=True,
                        catalog=catalog_lookup,
                    )
                    if updated:
                        print(f"  [DRY-RUN] Would add {missing} to Table {t_num} in {csv_path}")
                else:
                    committed, _res, rollback_errors = apply_csv_update_with_tier1_rollback(
                        csv_path,
                        "anyone_but",
                        puzzle_num,
                        lambda _p=puzzle_num, _t=t_num, _m=missing: update_puzzle_in_csv(
                            _p,
                            _t,
                            _m,
                            csv_path=csv_path,
                            dry_run=False,
                            catalog=catalog_lookup,
                        ),
                        dry_run=False,
                        audit_fn=audit_fn,
                    )
                    if rollback_errors:
                        print(
                            f"  ↩️  Rolled back CSV update for Table {t_num} due to Tier 1 validation error(s): "
                            f"{rollback_errors}"
                        )
                    elif committed:
                        print(f"  🔧 Auto-fixed! Added {missing} to Table {t_num} in {csv_path}")

    if all_review_records:
        emit_review_candidates(
            all_review_records,
            review_queue_path=review_queue_path,
            report_sheet=report_sheet,
            dry_run=dry_run,
            games_audited="anyone_but",
        )

    return all_ok


def main():
    parser = argparse.ArgumentParser(description="Verify Anyone But puzzles with Gemini API")
    parser.add_argument(
        "--puzzle", type=int, default=None, help="Specific puzzle day to verify (e.g. 1)"
    )
    parser.add_argument("--limit", type=int, default=None, help="Limit number of puzzles to verify")
    parser.add_argument(
        "--fix",
        action="store_true",
        help="Auto-populate 2-model-confirmed missing players into CSV with Tier 1 rollback guard",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Simulate fixes without modifying CSV or reports"
    )
    parser.add_argument(
        "--csv", default="daily_anyone_but_games.csv", help="Path to Anyone But games CSV"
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

    if args.puzzle:
        puzzles = [args.puzzle]
    else:
        limit = args.limit or 3
        puzzles = list(range(1, limit + 1))

    health_tracker = ModelHealthTracker()
    rate_limiter = ProviderRateLimiter()
    failed_puzzles = []
    for p in puzzles:
        ok = verify_puzzle(
            p,
            fix=args.fix,
            dry_run=args.dry_run,
            api_key=api_key,
            csv_path=args.csv,
            report_sheet=args.report_sheet,
            health_tracker=health_tracker,
            rate_limiter=rate_limiter,
        )
        if not ok:
            failed_puzzles.append(p)

    if failed_puzzles:
        print(
            f"\n❌ Verification failed for {len(failed_puzzles)}/{len(puzzles)} puzzle(s): "
            f"{failed_puzzles}"
        )
        sys.exit(1)

    print("\n✅ Verification run complete.")


if __name__ == "__main__":
    main()

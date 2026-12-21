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
    call_gemini as _call_gemini,
    get_gemini_api_key,
    load_all_players_catalog as _load_all_players_catalog,
    normalize_name,
    parse_json_response as _parse_json_response,
    update_anyone_but_csv_pool,
)


def parse_json_response(text):
    return _parse_json_response(text, allow_list=False)


def call_gemini(system_prompt, user_prompt, use_search=True, api_key=None):
    return _call_gemini(system_prompt, user_prompt, use_search=use_search, api_key=api_key)


def load_all_players_catalog(catalog_path=None):
    return _load_all_players_catalog(
        catalog_path=catalog_path,
        include_aliases=True,
        fallback_js=False,
    )


def _build_catalog_lookup(catalog):
    """Normalizes a catalog dict/list into a lookup mapping normalized names and aliases -> player entry."""
    if catalog is None:
        return load_all_players_catalog()
    lookup = {}
    if isinstance(catalog, dict):
        for k, v in catalog.items():
            nk = normalize_name(k)
            if nk:
                lookup[nk] = v
            if isinstance(v, dict):
                if "Name" in v:
                    nn = normalize_name(v["Name"])
                    if nn:
                        lookup[nn] = v
                for al in v.get("Aliases") or v.get("aliases") or []:
                    na = normalize_name(al)
                    if na:
                        lookup[na] = v
            elif isinstance(v, str):
                nv = normalize_name(v)
                if nv:
                    lookup[nv] = v
    elif isinstance(catalog, (list, set, tuple)):
        for item in catalog:
            if isinstance(item, dict) and "Name" in item:
                nn = normalize_name(item["Name"])
                if nn:
                    lookup[nn] = item
                for al in item.get("Aliases") or item.get("aliases") or []:
                    na = normalize_name(al)
                    if na:
                        lookup[na] = item
            elif isinstance(item, str):
                ni = normalize_name(item)
                if ni:
                    lookup[ni] = item
    return lookup


def _expand_player_norms(name, catalog_lookup):
    """Returns normalized name plus canonical Name and all Aliases if present in catalog_lookup."""
    norms = set()
    n = normalize_name(name)
    if not n:
        return norms
    norms.add(n)
    entry = catalog_lookup.get(n)
    if isinstance(entry, dict):
        if entry.get("Name"):
            cn = normalize_name(entry["Name"])
            if cn:
                norms.add(cn)
        for al in entry.get("Aliases") or entry.get("aliases") or []:
            na = normalize_name(al)
            if na:
                norms.add(na)
    elif isinstance(entry, str):
        ce = normalize_name(entry)
        if ce:
            norms.add(ce)
    return norms


def verify_puzzle_table(excluded_star, table_label, existing_answers, api_key=None, catalog=None):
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

    res = call_gemini(system_prompt, user_prompt, use_search=True, api_key=api_key)
    if res.get("status") == "error":
        return "error", [], res.get("reason", "API error")

    qualifying = res.get("qualifying_players", [])
    if not isinstance(qualifying, list):
        return "error", [], "Invalid response format"

    catalog_lookup = _build_catalog_lookup(catalog)

    # Compare with existing (including aliases of existing answers and excluded_star)
    existing_norm = set()
    for a in existing_answers:
        existing_norm.update(_expand_player_norms(a, catalog_lookup))
    excluded_norms = _expand_player_norms(excluded_star, catalog_lookup)

    # Programmatic cutoff check for peak market value
    val_m = re.search(r"peak(?:\s+market\s+value)?\s*[≥>=]+\s*€?(\d+)M", table_label, re.IGNORECASE)
    min_val = int(val_m.group(1)) * 1_000_000 if val_m else 0

    missing = []
    seen_missing_norm = set()
    for cand in qualifying:
        if not cand or not isinstance(cand, str):
            continue
        cnorm = normalize_name(cand)
        if not cnorm or cnorm in excluded_norms or cnorm in existing_norm:
            continue

        # Whitelist filter: candidate must exist in all_players.json
        cp = catalog_lookup.get(cnorm)
        if cp is None:
            print(f"  ⚠️  Skipped unindexed candidate not in all_players.json: {cand}")
            continue

        if isinstance(cp, dict):
            canonical_name = cp.get("Name", cand)
        elif isinstance(cp, str):
            canonical_name = cp
        else:
            canonical_name = cand

        canonical_name = re.sub(r"\s*\(All\)$", "", canonical_name).strip()
        norm_canonical = normalize_name(canonical_name)
        if (
            not norm_canonical
            or norm_canonical in excluded_norms
            or norm_canonical in existing_norm
            or norm_canonical in seen_missing_norm
        ):
            continue

        # Check programmatic peak value cutoff
        if min_val > 0 and isinstance(cp, dict) and cp.get("MarketValue", 0) < min_val:
            continue  # Did not reach peak market value threshold

        seen_missing_norm.add(norm_canonical)
        missing.append(canonical_name)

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
):
    game_data, _ = load_anyone_but(puzzle_num)
    if not game_data:
        print(f"❌ Puzzle #{puzzle_num} not found in daily_anyone_but_games.csv")
        return False

    excluded = game_data.get("excluded_player", "Unknown")
    tables = game_data.get("tables", [])
    print("\n=======================================================")
    print(f"🔍 Auditing Anyone But Puzzle #{puzzle_num} (Excluded: {excluded})")
    print("=======================================================")

    all_ok = True
    for tbl in tables:
        t_num = tbl.get("table_number", 1)
        label = tbl.get("label", "")
        answers = tbl.get("answers", [])
        print(f'\n  [Table {t_num}] "{label}"')
        print(f"  Existing answer count: {len(answers)} ({', '.join(answers[:4])}...)")

        status, missing, model_used = verify_puzzle_table(
            excluded, label, answers, api_key=api_key, catalog=catalog
        )
        if status == "error":
            print(f"  ⚠️  AI Verification skipped: {model_used}")
            continue

        if not missing:
            print(f"  ✅ Perfect! Model {model_used} found 0 missing players.")
        else:
            print(
                f"  ⚠️  Model {model_used} suggested {len(missing)} potentially missing player(s): {missing}"
            )
            all_ok = False
            if fix:
                updated = update_puzzle_in_csv(
                    puzzle_num,
                    t_num,
                    missing,
                    csv_path=csv_path,
                    dry_run=dry_run,
                    catalog=catalog,
                )
                if updated:
                    if dry_run:
                        print(f"  [DRY-RUN] Would add {missing} to Table {t_num} in {csv_path}")
                    else:
                        print(f"  🔧 Auto-fixed! Added {missing} to Table {t_num} in {csv_path}")

    return all_ok


def main():
    parser = argparse.ArgumentParser(description="Verify Anyone But puzzles with Gemini API")
    parser.add_argument(
        "--puzzle", type=int, default=None, help="Specific puzzle day to verify (e.g. 1)"
    )
    parser.add_argument("--limit", type=int, default=None, help="Limit number of puzzles to verify")
    parser.add_argument(
        "--fix", action="store_true", help="Auto-populate confirmed missing players into CSV"
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Simulate fixes without modifying CSV"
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

    for p in puzzles:
        verify_puzzle(p, fix=args.fix, dry_run=args.dry_run, api_key=api_key)

    print("\n✅ Verification run complete.")


if __name__ == "__main__":
    main()

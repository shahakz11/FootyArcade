#!/usr/bin/env python3
"""
build_teammates_datasets.py — Dataset Generator for "Teammates"
================================================================
Generates deterministic daily challenges for the 'Teammates' game mode.
Each daily challenge features a Mystery Main Player (peak market value > €40M,
Big 5 league appearances, valid Transfermarkt portrait) and 10 teammates
(peak market value > €10M, valid Transfermarkt portrait, >= 1 match together)
ordered by descending peak market value (Round 1 = easiest -> Round 10 = hardest).

Outputs: daily_teammates_games.csv
"""

import os
import json
import csv
import random
from collections import defaultdict, Counter

try:
    import pandas as pd
except ImportError:
    pd = None

from scripts.alias_utils import (
    build_normalized_club_alias_map,
    canonical_club_name,
    canonicalize_club_key,
    get_club_alias_map,
    get_canonical_player_resolver,
    load_aliases_config,
)
from scripts.nationality_utils import normalize_nationality
from scripts.player_catalog_cache import load_cached_career_club_index
from scripts.player_scores_utils import (
    CLUB_ALIASES as ALIASES,  # noqa: F401
    CLUB_PREFIX_PATTERN as PREFIX_PATTERN,  # noqa: F401
    CLUB_SUFFIX_PATTERN as SUFFIX_PATTERN,  # noqa: F401
    PINNED_PLAYER_SCORES_VERSION,  # noqa: F401
    clean_club_name,
    load_all_players_nationality_maps,
    resolve_player_scores_dataset_path as resolve_dataset_path,
)

BIG5_COMPETITION_IDS = {"GB1", "ES1", "L1", "IT1", "FR1"}
MAIN_MIN_VALUE_EUR = 40_000_000
TEAMMATE_MIN_VALUE_EUR = 10_000_000
TEAMMATE_LOW_VALUE_THRESHOLD_EUR = 25_000_000
NUM_TEAMMATES_PER_PUZZLE = 10
DEFAULT_NUM_DAYS = 365


def is_valid_image_url(url) -> bool:
    """Return True if url is a non-empty Transfermarkt portrait URL (not default.jpg)."""
    if not isinstance(url, str):
        return False
    cleaned = url.strip()
    if not cleaned or "default.jpg" in cleaned.lower():
        return False
    return cleaned.startswith("http://") or cleaned.startswith("https://")


def load_dataset(dc_path: str | None = None, career_club_index: dict | None = None):
    """Load players, clubs, competitions, and co-appearance statistics."""
    if dc_path is None:
        dc_path = resolve_dataset_path()
    print(f"Loading dataset from: {dc_path}")

    df_comps = pd.read_csv(os.path.join(dc_path, "competitions.csv"), low_memory=False)
    valid_big5 = set(df_comps["competition_id"].dropna().astype(str)) & BIG5_COMPETITION_IDS
    if not valid_big5:
        valid_big5 = BIG5_COMPETITION_IDS

    aliases_cfg = load_aliases_config()
    club_alias_map = get_club_alias_map(aliases_cfg)
    club_norm_alias_map = build_normalized_club_alias_map(club_alias_map)

    df_clubs = pd.read_csv(os.path.join(dc_path, "clubs.csv"), low_memory=False)
    club_map = {}
    for _, r in df_clubs.iterrows():
        cid = r.get("club_id")
        if pd.notna(cid):
            raw_name = str(r.get("name", "") or "").strip()
            cleaned = clean_club_name(raw_name) or raw_name
            canonical = (
                canonical_club_name(
                    cleaned, alias_map=club_alias_map, normalized_alias_map=club_norm_alias_map
                )
                or cleaned
            )
            club_map[int(cid)] = canonical

    df_players = pd.read_csv(os.path.join(dc_path, "players.csv"), low_memory=False)
    df_players["highest_market_value_in_eur"] = pd.to_numeric(
        df_players["highest_market_value_in_eur"], errors="coerce"
    ).fillna(0)

    all_players_nat_by_id, all_players_nat_by_name = load_all_players_nationality_maps()

    p_info = {}
    main_value_pids = set()
    teammate_eligible_pids = set()

    for _, r in df_players.iterrows():
        if pd.isna(r.get("player_id")):
            continue
        pid = int(r["player_id"])
        raw_name = r.get("name")
        name = (
            str(raw_name).strip()
            if pd.notna(raw_name) and str(raw_name).strip()
            else f"{r.get('first_name', '')} {r.get('last_name', '')}".strip()
        )
        img_url = str(r.get("image_url", "")).strip() if pd.notna(r.get("image_url")) else ""
        peak_val = int(r["highest_market_value_in_eur"])

        if not name or not is_valid_image_url(img_url):
            continue

        raw_nat = (
            str(r.get("country_of_citizenship", "")).strip()
            if pd.notna(r.get("country_of_citizenship"))
            else ""
        )
        if not raw_nat:
            raw_nat = all_players_nat_by_id.get(str(pid), "") or all_players_nat_by_name.get(
                name, ""
            )
        p_info[pid] = {
            "player_id": pid,
            "name": name,
            "nationality": normalize_nationality(raw_nat),
            "position": str(r.get("position", "")).strip() if pd.notna(r.get("position")) else "",
            "peak_value_eur": peak_val,
            "image_url": img_url,
        }

        if peak_val > MAIN_MIN_VALUE_EUR:
            main_value_pids.add(pid)
        if peak_val > TEAMMATE_MIN_VALUE_EUR:
            teammate_eligible_pids.add(pid)

    print(
        f"Valid-image players: {len(p_info)} | "
        f"Main (>40M): {len(main_value_pids)} | "
        f"Teammates (>10M): {len(teammate_eligible_pids)}"
    )

    df_app = pd.read_csv(
        os.path.join(dc_path, "appearances.csv"),
        usecols=["game_id", "player_id", "player_club_id", "competition_id", "minutes_played"],
        low_memory=False,
    )
    df_app["minutes_played"] = pd.to_numeric(df_app["minutes_played"], errors="coerce").fillna(0)
    df_app = df_app[df_app["minutes_played"] > 0]

    big5_pids = set(
        df_app[df_app["competition_id"].isin(valid_big5)]["player_id"].dropna().astype(int)
    )
    main_candidate_pids = main_value_pids & big5_pids
    print(f"Main candidates (>40M, valid img, Big 5): {len(main_candidate_pids)}")

    club_key_map = {cid: canonicalize_club_key(cname) for cid, cname in club_map.items() if cname}

    lineup_club_by_game_player = {}
    lineups_csv = os.path.join(dc_path, "game_lineups.csv")
    if os.path.exists(lineups_csv):
        df_lineups = pd.read_csv(
            lineups_csv,
            usecols=["game_id", "player_id", "club_id"],
            low_memory=False,
        )
        for gid, pid, cid in zip(
            df_lineups["game_id"], df_lineups["player_id"], df_lineups["club_id"]
        ):
            if pd.notna(gid) and pd.notna(pid) and pd.notna(cid):
                lineup_club_by_game_player[(int(gid), int(pid))] = int(cid)

    if career_club_index is None:
        career_club_index = load_cached_career_club_index()["entity_to_clubs"]
    career_club_keys = {
        str(pid_key).strip(): frozenset(canonicalize_club_key(c) for c in clubs if c)
        for pid_key, clubs in career_club_index.items()
    }

    # Group appearances by (game_id, player_club_id) after lineup & career-club cross-validation
    game_teams = defaultdict(set)
    lineup_reassigned = 0
    career_excluded = 0
    for gid, cid, pid in zip(df_app["game_id"], df_app["player_club_id"], df_app["player_id"]):
        if pd.notna(gid) and pd.notna(cid) and pd.notna(pid):
            gid_i = int(gid)
            cid_i = int(cid)
            pid_i = int(pid)
            lineup_cid = lineup_club_by_game_player.get((gid_i, pid_i))
            if lineup_cid is not None and lineup_cid != cid_i:
                cid_i = lineup_cid
                lineup_reassigned += 1
            known_clubs = career_club_keys.get(str(pid_i))
            if known_clubs is not None:
                ckey = club_key_map.get(cid_i, "")
                if ckey and ckey not in known_clubs:
                    career_excluded += 1
                    continue
            game_teams[(gid_i, cid_i)].add(pid_i)
    if lineup_reassigned or career_excluded:
        print(
            f"Cross-validation adjustments: {lineup_reassigned} lineup-reassigned, "
            f"{career_excluded} career-excluded appearance rows"
        )

    teammate_matrix = defaultdict(Counter)
    teammate_shared_clubs = defaultdict(lambda: defaultdict(set))

    for (gid, cid), pids_set in game_teams.items():
        mains_in_game = pids_set & main_candidate_pids
        if not mains_in_game:
            continue
        eligible_in_game = pids_set & teammate_eligible_pids
        if len(eligible_in_game) < 2:
            continue
        cname = club_map.get(cid, "")
        for m_pid in mains_in_game:
            for tm_pid in eligible_in_game:
                if tm_pid != m_pid:
                    teammate_matrix[m_pid][tm_pid] += 1
                    if cname:
                        teammate_shared_clubs[m_pid][tm_pid].add(cname)

    return p_info, main_candidate_pids, teammate_matrix, teammate_shared_clubs


def select_stratified_teammates(
    eligible_tms: list[dict], count: int = NUM_TEAMMATES_PER_PUZZLE
) -> list[dict]:
    """Select `count` teammates across evenly spaced quantile buckets from highest to >10M floor."""
    ordered = sorted(
        eligible_tms,
        key=lambda x: (-x["peak_value_eur"], -x["matches_together"], x["player_id"]),
    )
    n = len(ordered)
    if n <= count:
        return ordered
    if count <= 1:
        return ordered[:count]

    selected = [ordered[round(i * (n - 1) / (count - 1))] for i in range(count)]
    selected.sort(key=lambda x: (-x["peak_value_eur"], -x["matches_together"], x["player_id"]))
    return selected


def _has_wide_teammate_spread(teammates: list[dict]) -> bool:
    """Return True if selected teammates ramp down to a lower-value (>10M, <=25M) round."""
    if len(teammates) < 2:
        return False
    return (
        teammates[0]["peak_value_eur"] > teammates[-1]["peak_value_eur"]
        and teammates[-1]["peak_value_eur"] <= TEAMMATE_LOW_VALUE_THRESHOLD_EUR
    )


def generate_puzzles(
    p_info,
    main_candidate_pids,
    teammate_matrix,
    teammate_shared_clubs,
    num_days: int = DEFAULT_NUM_DAYS,
    seed: int = 42,
):
    """Select deterministic daily puzzles with 10 teammates sorted by descending peak value."""
    candidates = []
    for pid in sorted(main_candidate_pids):
        tm_counter = teammate_matrix.get(pid)
        if not tm_counter or len(tm_counter) < NUM_TEAMMATES_PER_PUZZLE:
            continue

        # Build eligible teammate list and sort by descending peak_value_eur
        eligible_tms = []
        for tm_pid, matches_cnt in tm_counter.items():
            if matches_cnt < 1:
                continue
            tm_info = p_info.get(tm_pid)
            if not tm_info:
                continue
            shared_clubs = sorted(teammate_shared_clubs[pid][tm_pid])
            if not shared_clubs:
                continue
            eligible_tms.append(
                {
                    "player_id": tm_pid,
                    "name": tm_info["name"],
                    "nationality": normalize_nationality(tm_info["nationality"]),
                    "position": tm_info["position"],
                    "peak_value_eur": tm_info["peak_value_eur"],
                    "image_url": tm_info["image_url"],
                    "shared_clubs": shared_clubs,
                    "matches_together": int(matches_cnt),
                }
            )

        if len(eligible_tms) < NUM_TEAMMATES_PER_PUZZLE:
            continue

        selected_10 = select_stratified_teammates(eligible_tms, NUM_TEAMMATES_PER_PUZZLE)

        main_info = p_info[pid]
        candidates.append(
            {
                "player_id": pid,
                "name": main_info["name"],
                "nationality": normalize_nationality(main_info["nationality"]),
                "position": main_info["position"],
                "peak_value_eur": main_info["peak_value_eur"],
                "image_url": main_info["image_url"],
                "teammates": selected_10,
            }
        )

    print(f"Eligible main players with >= {NUM_TEAMMATES_PER_PUZZLE} teammates: {len(candidates)}")

    # Tier candidates by peak market value for balanced daily rotation,
    # preferring main players whose selected teammates have a wide difficulty spread.
    t1 = [c for c in candidates if c["peak_value_eur"] >= 100_000_000]
    t2 = [c for c in candidates if 60_000_000 <= c["peak_value_eur"] < 100_000_000]
    t3 = [c for c in candidates if MAIN_MIN_VALUE_EUR < c["peak_value_eur"] < 60_000_000]

    rng = random.Random(seed)
    for tier in (t1, t2, t3):
        preferred = [c for c in tier if _has_wide_teammate_spread(c["teammates"])]
        rest = [c for c in tier if not _has_wide_teammate_spread(c["teammates"])]
        rng.shuffle(preferred)
        rng.shuffle(rest)
        tier[:] = preferred + rest

    target_days = min(num_days, len(candidates))
    pattern = ["t1", "t2", "t3", "t1", "t2", "t3", "t2"]
    pools = {"t1": t1, "t2": t2, "t3": t3}
    idxs = {"t1": 0, "t2": 0, "t3": 0}

    puzzle_rows = []
    for day in range(1, target_days + 1):
        slot = pattern[(day - 1) % len(pattern)]
        cand = None
        if idxs[slot] < len(pools[slot]):
            cand = pools[slot][idxs[slot]]
            idxs[slot] += 1
        else:
            for fallback_slot in ("t1", "t2", "t3"):
                if idxs[fallback_slot] < len(pools[fallback_slot]):
                    cand = pools[fallback_slot][idxs[fallback_slot]]
                    idxs[fallback_slot] += 1
                    break

        if cand is None:
            break

        puzzle_rows.append(
            {
                "game_day": day,
                "player_id": cand["player_id"],
                "name": cand["name"],
                "nationality": cand["nationality"],
                "position": cand["position"],
                "peak_value_eur": cand["peak_value_eur"],
                "image_url": cand["image_url"],
                "teammates": json.dumps(cand["teammates"], ensure_ascii=False),
            }
        )

    return puzzle_rows


def canonicalize_existing_puzzles(csv_path: str | None = None):
    """Normalize top-level and nested teammate nationalities in daily_teammates_games.csv offline."""
    if csv_path is None:
        csv_path = os.path.join(
            os.path.dirname(os.path.abspath(__file__)), "daily_teammates_games.csv"
        )
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"{csv_path} not found")

    resolver = get_canonical_player_resolver(root_dir=os.path.dirname(os.path.abspath(csv_path)))

    with open(csv_path, "rb") as fb:
        lineterminator = "\r\n" if b"\r\n" in fb.read(4096) else "\n"

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    updated_top = 0
    updated_nested = 0
    updated_names = 0
    for row in rows:
        raw_name = (row.get("name") or "").strip()
        canon_name = resolver.resolve_name(player_id=row.get("player_id"), name=raw_name)
        if canon_name and canon_name != raw_name:
            row["name"] = canon_name
            updated_names += 1

        raw_top = row.get("nationality", "")
        canon_top = normalize_nationality(raw_top)
        if canon_top != raw_top:
            row["nationality"] = canon_top
            updated_top += 1

        tms = json.loads(row.get("teammates") or "[]")
        tm_changed = False
        for tm in tms:
            raw_tname = (tm.get("name") or "").strip()
            canon_tname = resolver.resolve_name(player_id=tm.get("player_id"), name=raw_tname)
            if canon_tname and canon_tname != raw_tname:
                tm["name"] = canon_tname
                updated_names += 1
                tm_changed = True

            raw_tnat = tm.get("nationality", "")
            canon_tnat = normalize_nationality(raw_tnat)
            if canon_tnat != raw_tnat:
                tm["nationality"] = canon_tnat
                updated_nested += 1
                tm_changed = True
        if tm_changed:
            row["teammates"] = json.dumps(tms, ensure_ascii=False)

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator=lineterminator)
        writer.writeheader()
        writer.writerows(rows)

    print(
        f"Canonicalized {updated_names} player names, {updated_top} top-level and "
        f"{updated_nested} nested nationalities in {csv_path}"
    )
    return rows


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Teammates Dataset Builder")
    parser.add_argument(
        "--canonicalize-existing",
        action="store_true",
        help="Normalize nationalities in existing daily_teammates_games.csv offline",
    )
    parser.add_argument(
        "--dataset-path",
        default=None,
        help="Optional local path to a pinned davidcariboo/player-scores snapshot directory",
    )
    args = parser.parse_args()
    if args.canonicalize_existing:
        canonicalize_existing_puzzles()
        return

    p_info, main_candidate_pids, teammate_matrix, teammate_shared_clubs = load_dataset(
        dc_path=args.dataset_path
    )
    puzzle_rows = generate_puzzles(
        p_info, main_candidate_pids, teammate_matrix, teammate_shared_clubs
    )

    out_csv = os.path.join(os.path.dirname(os.path.abspath(__file__)), "daily_teammates_games.csv")
    fieldnames = [
        "game_day",
        "player_id",
        "name",
        "nationality",
        "position",
        "peak_value_eur",
        "image_url",
        "teammates",
    ]

    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(puzzle_rows)

    print(f"Successfully generated {len(puzzle_rows)} daily puzzles into {out_csv}!")
    for row in puzzle_rows[:2]:
        tms = json.loads(row["teammates"])
        print(
            f"\n--- PUZZLE #{row['game_day']}: {row['name']} "
            f"({row['nationality']} · €{row['peak_value_eur'] // 1_000_000}M) ---"
        )
        for i, tm in enumerate(tms, 1):
            print(
                f"  R{i}: {tm['name']} (€{tm['peak_value_eur'] // 1_000_000}M) "
                f"— {tm['matches_together']} matches at {tm['shared_clubs']}"
            )


if __name__ == "__main__":
    main()

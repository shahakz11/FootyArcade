#!/usr/bin/env python3
"""
build_played_with_datasets.py — Dataset Generator for "Played With" (Teammate Connect)
=====================================================================================
Generates 365 daily challenges for the 'Played With' game mode in Playmaker.
Each daily challenge features a Mystery Player of the Day (peak market value >= €30M)
and 5 teammate clues revealed progressively by number of competitive appearances together:

- Clue 1 (Least Frequent): Teammate with minimum matches shared (e.g. 1-2 matches)
- Clue 2 (Low-Mid Tier):   Teammate around 25th percentile of appearances
- Clue 3 (Mid Tier):       Teammate around 50th percentile of appearances
- Clue 4 (10th Rank):      10th most frequent teammate in career appearances
- Clue 5 (Most Frequent):  #1 most frequent teammate (all-time most matches together)

Outputs: daily_played_with_games.csv
"""

import argparse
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
    load_all_players_nationality_maps as _load_all_players_nationality_maps,
    resolve_player_scores_dataset_path as resolve_dataset_path,
)


def resolve_player_nationality(
    raw_country, player_id, player_name: str, nat_by_id: dict, nat_by_name: dict
) -> str:
    """Resolve and canonicalize a player's nationality with all_players.json fallback."""
    raw_str = ""
    if raw_country is not None:
        is_na = pd.isna(raw_country) if pd is not None else False
        if not is_na:
            raw_str = str(raw_country).strip()
    if not raw_str:
        pid_key = str(player_id).strip() if player_id is not None else ""
        raw_str = nat_by_id.get(pid_key, "") or nat_by_name.get(player_name.strip(), "")
    return normalize_nationality(raw_str) if raw_str else ""


def load_dataset(
    dc_path: str | None = None,
    all_players_path: str | None = None,
    career_club_index: dict | None = None,
):
    print("Loading dataset from Davidcariboo player-scores...")
    dc_path = resolve_dataset_path(dc_path)
    print(f"Dataset path: {dc_path}")

    # 1. Players
    df_players = pd.read_csv(os.path.join(dc_path, "players.csv"), low_memory=False)
    df_players["highest_market_value_in_eur"] = pd.to_numeric(
        df_players["highest_market_value_in_eur"], errors="coerce"
    ).fillna(0)

    # 2. Clubs
    aliases_cfg = load_aliases_config()
    club_alias_map = get_club_alias_map(aliases_cfg)
    club_norm_alias_map = build_normalized_club_alias_map(club_alias_map)

    def _canon_club(raw_val) -> str:
        raw_str = str(raw_val or "").strip()
        if not raw_str:
            return ""
        cleaned = clean_club_name(raw_str) or raw_str
        return (
            canonical_club_name(
                cleaned, alias_map=club_alias_map, normalized_alias_map=club_norm_alias_map
            )
            or cleaned
        )

    df_clubs = pd.read_csv(os.path.join(dc_path, "clubs.csv"), low_memory=False)
    club_map = {}
    for _, r in df_clubs.iterrows():
        club_map[r["club_id"]] = _canon_club(r.get("name", ""))

    all_players_nat_by_id, all_players_nat_by_name = _load_all_players_nationality_maps(
        all_players_path
    )

    # Player profile lookup
    p_info = {}
    for _, r in df_players.iterrows():
        pid = int(r["player_id"])
        name = (
            str(r["name"]).strip()
            if pd.notna(r["name"]) and str(r["name"]).strip()
            else f"{r.get('first_name', '')} {r.get('last_name', '')}".strip()
        )
        p_info[pid] = {
            "player_id": pid,
            "name": name,
            "country": resolve_player_nationality(
                r.get("country_of_citizenship", ""),
                pid,
                name,
                all_players_nat_by_id,
                all_players_nat_by_name,
            ),
            "position": r.get("position", "") if pd.notna(r.get("position", "")) else "",
            "sub_position": r.get("sub_position", "")
            if pd.notna(r.get("sub_position", ""))
            else "",
            "peak_val": float(r["highest_market_value_in_eur"]),
            "current_club": _canon_club(r.get("current_club_name", ""))
            if pd.notna(r.get("current_club_name", ""))
            else "",
            "image_url": r.get("image_url", "") if pd.notna(r.get("image_url", "")) else "",
        }

    # 3. Appearances
    print("Loading match appearances...")
    df_app = pd.read_csv(
        os.path.join(dc_path, "appearances.csv"),
        usecols=["game_id", "player_id", "player_club_id", "minutes_played"],
        low_memory=False,
    )
    df_app["minutes_played"] = pd.to_numeric(df_app["minutes_played"], errors="coerce").fillna(0)
    df_app = df_app[df_app["minutes_played"] > 0]

    club_key_map = {
        int(cid): canonicalize_club_key(cname)
        for cid, cname in club_map.items()
        if pd.notna(cid) and cname
    }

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

    # Group games by (game_id, player_club_id) after lineup & career-club cross-validation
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

    print(f"Total club-match line appearances groups: {len(game_teams)}")

    # Target Mystery Player Pool: peak market value >= 30,000,000 EUR
    pool_30m = df_players[df_players["highest_market_value_in_eur"] >= 30_000_000].copy()
    target_pids = set(pool_30m["player_id"].astype(int))
    print(f"Total mystery candidates with peak value >= 30M: {len(target_pids)}")

    # Build co-appearance matrix & shared clubs
    teammate_matrix = defaultdict(Counter)
    teammate_shared_clubs = defaultdict(lambda: defaultdict(set))

    for (gid, cid), pids_set in game_teams.items():
        targets_in_game = pids_set.intersection(target_pids)
        cname = club_map.get(cid, "")
        if targets_in_game:
            for t in targets_in_game:
                for other in pids_set:
                    if other != t:
                        teammate_matrix[t][other] += 1
                        if cname:
                            teammate_shared_clubs[t][other].add(cname)

    return p_info, target_pids, teammate_matrix, teammate_shared_clubs


def generate_puzzles(p_info, target_pids, teammate_matrix, teammate_shared_clubs, num_days=365):
    print("Selecting and balancing mystery candidates...")
    candidates = []

    for pid in target_pids:
        tm_counter = teammate_matrix[pid]
        if len(tm_counter) < 20:
            continue

        sorted_tm = sorted(tm_counter.items(), key=lambda x: x[1], reverse=True)
        max_apps = sorted_tm[0][1]
        if max_apps < 15:
            continue

        info = p_info.get(pid, {})
        if not info.get("name"):
            continue

        # Calculate prominence weight
        peak_val = info.get("peak_val", 0)
        candidates.append(
            {
                "player_id": pid,
                "name": info["name"],
                "country": info["country"],
                "position": info["position"],
                "peak_val": peak_val,
                "teammates_count": len(sorted_tm),
                "max_apps": max_apps,
                "sorted_tm": sorted_tm,
            }
        )

    print(f"Total eligible mystery candidates: {len(candidates)}")

    # Tier candidates by peak market value for diverse calendar rotation
    # Tier 1: Megastars (>= 100M)
    # Tier 2: World-Class (60M - 99M)
    # Tier 3: Elite Stars (40M - 59M)
    # Tier 4: Established Greats (30M - 39M)
    t1 = [c for c in candidates if c["peak_val"] >= 100_000_000]
    t2 = [c for c in candidates if 60_000_000 <= c["peak_val"] < 100_000_000]
    t3 = [c for c in candidates if 40_000_000 <= c["peak_val"] < 60_000_000]
    t4 = [c for c in candidates if 30_000_000 <= c["peak_val"] < 40_000_000]

    print(
        f"Tier 1 (>=100M): {len(t1)}, Tier 2 (60-99M): {len(t2)}, Tier 3 (40-59M): {len(t3)}, Tier 4 (30-39M): {len(t4)}"
    )

    # Seed deterministic RNG for reproducible daily puzzle calendar
    rng = random.Random(42)
    rng.shuffle(t1)
    rng.shuffle(t2)
    rng.shuffle(t3)
    rng.shuffle(t4)

    # Build calendar sequence of mystery players
    calendar_players = []
    tier_pools = {"t1": t1, "t2": t2, "t3": t3, "t4": t4}
    tier_indices = {"t1": 0, "t2": 0, "t3": 0, "t4": 0}
    tier_order = ["t1", "t2", "t3", "t4"]
    selected_pids = set()

    def _pop_next(tier_key):
        pool = tier_pools[tier_key]
        idx = tier_indices[tier_key]
        while idx < len(pool):
            candidate = pool[idx]
            idx += 1
            if candidate["player_id"] not in selected_pids:
                tier_indices[tier_key] = idx
                return candidate
        tier_indices[tier_key] = idx
        return None

    # Weekly cycle: Day 1: Megastar, Day 2: World-class, Day 3: Elite, Day 4: World-class, Day 5: Megastar, Day 6: Great, Day 7: Elite
    pattern = ["t1", "t2", "t3", "t2", "t1", "t4", "t3"]

    for day in range(1, num_days + 1):
        slot = pattern[(day - 1) % len(pattern)]
        cand = _pop_next(slot)

        # Fallback to any available tier if slot ran out
        if not cand:
            for fallback_tier in tier_order:
                cand = _pop_next(fallback_tier)
                if cand:
                    break

        if not cand:
            # If all exhausted, cycle from start
            cand = candidates[(day - 1) % len(candidates)]

        selected_pids.add(cand["player_id"])
        calendar_players.append((day, cand))

    # Build clue ladder for each daily puzzle
    puzzle_rows = []

    for day, cand in calendar_players:
        pid = cand["player_id"]
        sorted_tm = cand["sorted_tm"]
        n = len(sorted_tm)

        # 5 Clue Steps based on teammate appearance rank:
        # Clue 5: #1 Most frequent (Rank 1 -> index 0)
        # Clue 4: 2nd most frequent (Rank 2 -> index 1)
        # Clue 3: 5th most frequent (Rank 5 -> index 4)
        # Clue 2: 10th most frequent (Rank 10 -> index 9)
        # Clue 1: 20th most frequent (Rank 20 -> index 19)
        idx5 = 0
        idx4 = min(1, n - 1)
        idx3 = min(4, n - 1)
        idx2 = min(9, n - 1)
        idx1 = min(19, n - 1)

        indices = [idx1, idx2, idx3, idx4, idx5]

        # Ensure indices are strictly distinct and sorted by appearance count ascending
        selected_teammates = []
        used_pids = set()

        for step_idx, tm_idx in enumerate(indices):
            # Pick teammate at or near tm_idx not yet used
            chosen = None
            for offset in [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7]:
                cur_idx = max(0, min(n - 1, tm_idx + offset))
                tm_pid, tm_apps = sorted_tm[cur_idx]
                if tm_pid not in used_pids:
                    chosen = (tm_pid, tm_apps)
                    used_pids.add(tm_pid)
                    break
            if not chosen:
                chosen = sorted_tm[tm_idx]
            selected_teammates.append(chosen)

        # Sort the 5 clues by appearances together ascending
        selected_teammates.sort(key=lambda x: x[1])

        tier_labels = [
            "20th Most Frequent",
            "10th Most Frequent",
            "5th Most Frequent",
            "2nd Most Frequent",
            "Most Frequent",
        ]

        for step_num in range(1, 6):
            tm_pid, apps_cnt = selected_teammates[step_num - 1]
            tm_info = p_info.get(tm_pid, {})
            shared_c = list(teammate_shared_clubs[pid][tm_pid])
            if not shared_c:
                shared_c = [tm_info.get("current_club", "")]

            puzzle_rows.append(
                {
                    "game_day": day,
                    "mystery_player": cand["name"],
                    "mystery_id": pid,
                    "mystery_nationality": cand["country"],
                    "mystery_position": cand["position"],
                    "mystery_peak_value": int(cand["peak_val"]),
                    "step_number": step_num,
                    "total_steps": 5,
                    "clue_tier": tier_labels[step_num - 1],
                    "teammate_name": tm_info.get("name", f"Player #{tm_pid}"),
                    "teammate_id": tm_pid,
                    "teammate_nationality": tm_info.get("country", ""),
                    "teammate_position": tm_info.get("position", ""),
                    "shared_clubs": json.dumps(shared_c, ensure_ascii=False),
                    "appearances_together": int(apps_cnt),
                }
            )

    return puzzle_rows


def canonicalize_existing_puzzles(csv_path: str | None = None, all_players_path: str | None = None):
    """Backfill missing or non-canonical nationalities in daily_played_with_games.csv offline."""
    if csv_path is None:
        csv_path = os.path.join(
            os.path.dirname(os.path.abspath(__file__)), "daily_played_with_games.csv"
        )
    nat_by_id, nat_by_name = _load_all_players_nationality_maps(all_players_path)
    root_dir = (
        os.path.dirname(os.path.abspath(all_players_path))
        if all_players_path
        else os.path.dirname(os.path.abspath(csv_path))
    )
    resolver = get_canonical_player_resolver(root_dir=root_dir)

    with open(csv_path, "rb") as raw_f:
        raw_bytes = raw_f.read()
    lineterminator = "\r\n" if b"\r\n" in raw_bytes else "\n"

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    updated = 0
    updated_names = 0
    for row in rows:
        for id_col, name_col, nat_col in (
            ("mystery_id", "mystery_player", "mystery_nationality"),
            ("teammate_id", "teammate_name", "teammate_nationality"),
        ):
            old_name = (row.get(name_col) or "").strip()
            new_name = resolver.resolve_name(player_id=row.get(id_col), name=old_name)
            if new_name and new_name != old_name:
                row[name_col] = new_name
                updated_names += 1

            old_nat = (row.get(nat_col) or "").strip()
            new_nat = resolve_player_nationality(
                old_nat,
                row.get(id_col),
                row.get(name_col, ""),
                nat_by_id,
                nat_by_name,
            )
            if new_nat != old_nat:
                row[nat_col] = new_nat
                updated += 1

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator=lineterminator)
        writer.writeheader()
        writer.writerows(rows)

    print(
        f"Canonicalized {updated_names} player names and {updated} nationality fields in {csv_path}"
    )
    return rows


def seed_conmebol_played_with_puzzles(
    csv_path=None,
    base_dir=None,
    preserve_max_day=180,
    freeze_before="2027-01-01",
):
    """Seed verified CONMEBOL career stars from daily_teammates_games.csv into
    unscheduled future rows of daily_played_with_games.csv offline."""
    from build_passport_fc_datasets import (
        load_offline_career_club_index,
        normalize_passport_club_key,
    )
    from scripts.csv_prefix_utils import read_existing_csv_prefix
    from scripts.sync_fixtures_calendar import SOUTH_AMERICAN_TOP_TEAMS, normalize_club_name

    root = base_dir or os.path.dirname(os.path.abspath(__file__))
    out_csv = csv_path or os.path.join(root, "daily_played_with_games.csv")
    tm_csv = os.path.join(root, "daily_teammates_games.csv")
    ledger_file = os.path.join(root, "data", "puzzle_schedule_ledger.json")

    published_ids = set(range(1, preserve_max_day + 1))
    if os.path.exists(ledger_file):
        with open(ledger_file, encoding="utf-8") as f:
            ledger = json.load(f)
        for d_str, entry in ledger.items():
            if d_str <= str(freeze_before):
                pid = (entry.get("puzzles") or {}).get("played_with")
                if isinstance(pid, int):
                    published_ids.add(pid)

    raw_prefix, fieldnames, existing_max_day = read_existing_csv_prefix(
        out_csv, preserve_max_day=preserve_max_day
    )
    with open(out_csv, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames or fieldnames
        all_rows = list(reader)

    by_day = defaultdict(list)
    existing_mystery_ids = set()
    for row in all_rows:
        gday = int(float(row["game_day"]))
        by_day[gday].append(row)
        mid = str(row.get("mystery_id") or "").strip()
        if mid:
            existing_mystery_ids.add(mid)

    entity_to_clubs, club_alias_norm = load_offline_career_club_index(base_dir=root)
    sa_clubs = sorted({normalize_club_name(c) for c in SOUTH_AMERICAN_TOP_TEAMS})
    sa_key_to_name = {normalize_passport_club_key(c, club_alias_norm): c for c in sa_clubs}

    with open(os.path.join(root, "all_players.json"), encoding="utf-8") as f:
        ap_by_id = {
            str(p["player_id"]): p
            for p in json.load(f)
            if isinstance(p, dict) and p.get("player_id")
        }

    # Collect verified CONMEBOL candidates from daily_teammates_games.csv not yet in played_with
    candidates = []
    with open(tm_csv, encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            pid = str(r.get("player_id") or "").strip()
            if not pid or pid in existing_mystery_ids or pid not in ap_by_id:
                continue
            sa_hits = {
                sa_key_to_name[ck] for ck in entity_to_clubs.get(pid, ()) if ck in sa_key_to_name
            }
            if not sa_hits:
                continue
            try:
                tms = json.loads(r.get("teammates") or "[]")
            except json.JSONDecodeError:
                continue
            # Filter valid teammates in all_players.json with apps > 0 and shared_clubs
            valid_tms = []
            seen_tids = set()
            for tm in tms:
                if not isinstance(tm, dict):
                    continue
                tid = str(tm.get("player_id") or "").strip()
                if not tid or tid == pid or tid in seen_tids or tid not in ap_by_id:
                    continue
                apps = int(tm.get("matches_together") or tm.get("appearances_together") or 0)
                sclubs = [str(c).strip() for c in (tm.get("shared_clubs") or []) if str(c).strip()]
                t_cat = ap_by_id[tid]
                t_nat = normalize_nationality(
                    t_cat.get("Nationality") or tm.get("nationality") or ""
                )
                if apps <= 0 or not sclubs or not t_nat:
                    continue
                seen_tids.add(tid)
                valid_tms.append(
                    {
                        "teammate_id": tid,
                        "teammate_name": t_cat["Name"],
                        "teammate_nationality": t_nat,
                        "teammate_position": t_cat.get("Position")
                        or tm.get("position")
                        or "Midfield",
                        "shared_clubs": sclubs,
                        "appearances_together": apps,
                    }
                )
            if len(valid_tms) < 5:
                continue
            valid_tms.sort(key=lambda x: (x["appearances_together"], x["teammate_name"]))
            # Pick 5 evenly spaced teammates in ascending appearances_together order
            idxs = [
                0,
                max(1, len(valid_tms) // 4),
                max(2, len(valid_tms) // 2),
                max(3, (3 * len(valid_tms)) // 4),
                len(valid_tms) - 1,
            ]
            chosen = []
            used_ix = set()
            for ix in idxs:
                if ix not in used_ix:
                    chosen.append(valid_tms[ix])
                    used_ix.add(ix)
            for ix in range(len(valid_tms)):
                if len(chosen) >= 5:
                    break
                if ix not in used_ix:
                    chosen.append(valid_tms[ix])
                    used_ix.add(ix)
            chosen.sort(key=lambda x: (x["appearances_together"], x["teammate_name"]))
            m_cat = ap_by_id[pid]
            m_nat = normalize_nationality(m_cat.get("Nationality") or r.get("nationality") or "")
            if not m_nat:
                continue
            candidates.append(
                {
                    "mystery_id": pid,
                    "mystery_player": m_cat["Name"],
                    "mystery_nationality": m_nat,
                    "mystery_position": m_cat.get("Position") or r.get("position") or "Midfield",
                    "mystery_peak_value": int(
                        float(
                            m_cat.get("peak_market_value") or m_cat.get("MarketValue") or 30000000
                        )
                    ),
                    "sa_clubs": sorted(sa_hits),
                    "steps": chosen[:5],
                }
            )

    if not candidates:
        print("✅ No additional CONMEBOL Played With candidates to seed.")
        return []

    # Replace unscheduled future game_days (> existing_max_day, not in published_ids)
    # whose mystery_id does NOT already cover any CONMEBOL club.
    replaceable_days = []
    for gday in sorted(by_day.keys()):
        if gday <= existing_max_day or gday in published_ids:
            continue
        mid = str(by_day[gday][0].get("mystery_id") or "").strip()
        if any(ck in sa_key_to_name for ck in entity_to_clubs.get(mid, ())):
            continue
        replaceable_days.append(gday)

    tiers = [
        "Least Frequent",
        "Low-Mid Tier",
        "Mid Tier",
        "High Tier",
        "Most Frequent",
    ]
    selected = candidates[: len(replaceable_days)]
    replaced_summary = []
    for cand, gday in zip(selected, replaceable_days):
        new_rows = []
        for s_idx, st in enumerate(cand["steps"], start=1):
            new_rows.append(
                {
                    "game_day": str(gday),
                    "mystery_player": cand["mystery_player"],
                    "mystery_id": cand["mystery_id"],
                    "mystery_nationality": cand["mystery_nationality"],
                    "mystery_position": cand["mystery_position"],
                    "mystery_peak_value": str(cand["mystery_peak_value"]),
                    "step_number": str(s_idx),
                    "total_steps": "5",
                    "clue_tier": tiers[s_idx - 1],
                    "teammate_name": st["teammate_name"],
                    "teammate_id": st["teammate_id"],
                    "teammate_nationality": st["teammate_nationality"],
                    "teammate_position": st["teammate_position"],
                    "shared_clubs": json.dumps(st["shared_clubs"], ensure_ascii=False),
                    "appearances_together": str(st["appearances_together"]),
                }
            )
        by_day[gday] = new_rows
        replaced_summary.append((gday, cand["mystery_player"], cand["sa_clubs"]))

    tail_rows = []
    for gday in sorted(by_day.keys()):
        if gday > existing_max_day:
            tail_rows.extend(by_day[gday])

    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        f.write(raw_prefix)
        writer = csv.DictWriter(
            f, fieldnames=fieldnames, extrasaction="ignore", lineterminator="\n"
        )
        writer.writerows(tail_rows)

    print(f"✅ Seeded {len(replaced_summary)} CONMEBOL Played With puzzles into {out_csv}:")
    for gday, pname, clubs in replaced_summary:
        print(f"  Day {gday}: {pname} ({clubs})")
    return replaced_summary


def main():
    parser = argparse.ArgumentParser(description="Played With Dataset Builder")
    parser.add_argument(
        "--seed-conmebol",
        action="store_true",
        help="Seed verified CONMEBOL career players into unscheduled future rows of daily_played_with_games.csv offline",
    )
    parser.add_argument(
        "--freeze-before",
        type=str,
        default="2027-01-01",
        help="Preserve puzzle IDs published on or before YYYY-MM-DD when seeding (default: 2027-01-01)",
    )
    parser.add_argument(
        "--preserve-days",
        type=int,
        default=180,
        help="Preserve existing Days 1..N verbatim (default: 180)",
    )
    parser.add_argument(
        "--dataset-path",
        default=None,
        help="Optional local path to a pinned davidcariboo/player-scores snapshot directory",
    )
    parser.add_argument(
        "--canonicalize-existing",
        action="store_true",
        help="Backfill missing/non-canonical nationalities in daily_played_with_games.csv offline",
    )
    args = parser.parse_args()
    if args.seed_conmebol:
        seed_conmebol_played_with_puzzles(
            preserve_max_day=args.preserve_days,
            freeze_before=args.freeze_before,
        )
        return
    if args.canonicalize_existing:
        canonicalize_existing_puzzles()
        return

    p_info, target_pids, teammate_matrix, teammate_shared_clubs = load_dataset(
        dc_path=args.dataset_path
    )
    puzzle_rows = generate_puzzles(
        p_info, target_pids, teammate_matrix, teammate_shared_clubs, num_days=365
    )

    out_csv = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "daily_played_with_games.csv"
    )
    fieldnames = [
        "game_day",
        "mystery_player",
        "mystery_id",
        "mystery_nationality",
        "mystery_position",
        "mystery_peak_value",
        "step_number",
        "total_steps",
        "clue_tier",
        "teammate_name",
        "teammate_id",
        "teammate_nationality",
        "teammate_position",
        "shared_clubs",
        "appearances_together",
    ]

    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(puzzle_rows)

    print(
        f"\nSuccessfully generated {len(puzzle_rows)} clue rows ({len(puzzle_rows) // 5} daily puzzles) into {out_csv}!"
    )

    # Display sample puzzle 1 and 2
    df_out = pd.read_csv(out_csv)
    for gday in [1, 2, 3]:
        day_df = df_out[df_out["game_day"] == gday]
        first = day_df.iloc[0]
        print(
            f"\n--- PUZZLE #{gday} : Mystery Player: {first['mystery_player']} ({first['mystery_nationality']} · €{first['mystery_peak_value'] // 1_000_000}M) ---"
        )
        for _, r in day_df.iterrows():
            print(
                f"  Clue {r['step_number']} [{r['clue_tier']}]: {r['teammate_name']} ({r['teammate_nationality']}) — {r['appearances_together']} matches together at {r['shared_clubs']}"
            )


if __name__ == "__main__":
    main()

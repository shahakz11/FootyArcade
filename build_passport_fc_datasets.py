#!/usr/bin/env python3
"""
build_passport_fc_datasets.py — Dataset Generator for Passport FC
==================================================================
Generates 180 daily progressive deduction puzzles where players identify
footballers who played for the Club of the Day and an expanding ladder of
nationalities, getting strictly harder as the pool of qualifying players shrinks.

Step 1: Easy (Large pool, 8+ players)
Step 2: Medium (Moderate pool, 4-7 players)
Step 3: Hard (Tight pool, 2-3 players)
Step 4: Hardest / The Unicorn (Ultra-rare pool, 1-2 players with a famous star)

Outputs: daily_passport_fc_games.csv
"""

import os
import csv
import json
import math
import re
from collections import defaultdict, Counter

try:
    import pandas as pd
except ImportError:
    pd = None
try:
    import kagglehub
except ImportError:
    kagglehub = None
from build_player_chain_datasets import clean_club_name
from scripts.alias_utils import (
    filter_and_canonicalize_players,
    load_aliases_config,
    normalize_search_text,
)
from scripts.name_normalization import (
    dedupe_canonical_names,
)
from scripts.nationality_utils import normalize_nationality


def clean_nation_name(val):
    return normalize_nationality(val)


def normalize_name(s):
    return normalize_search_text(s)


MAJOR_CLUBS = [
    # Spain
    {"name": "Barcelona", "club_id": 131, "country": "Spain"},
    {"name": "Real Madrid", "club_id": 418, "country": "Spain"},
    {"name": "Atletico Madrid", "club_id": 13, "country": "Spain"},
    {"name": "Sevilla", "club_id": 368, "country": "Spain"},
    {"name": "Valencia", "club_id": 1049, "country": "Spain"},
    {"name": "Villarreal", "club_id": 1050, "country": "Spain"},
    {"name": "Real Sociedad", "club_id": 681, "country": "Spain"},
    {"name": "Real Betis", "club_id": 150, "country": "Spain"},
    # England
    {"name": "Arsenal", "club_id": 11, "country": "England"},
    {"name": "Manchester United", "club_id": 985, "country": "England"},
    {"name": "Liverpool", "club_id": 31, "country": "England"},
    {"name": "Chelsea", "club_id": 631, "country": "England"},
    {"name": "Manchester City", "club_id": 281, "country": "England"},
    {"name": "Tottenham Hotspur", "club_id": 148, "country": "England"},
    {"name": "Newcastle United", "club_id": 762, "country": "England"},
    {"name": "Aston Villa", "club_id": 405, "country": "England"},
    {"name": "Everton", "club_id": 29, "country": "England"},
    {"name": "West Ham United", "club_id": 379, "country": "England"},
    # Italy
    {"name": "Juventus", "club_id": 506, "country": "Italy"},
    {"name": "AC Milan", "club_id": 5, "country": "Italy"},
    {"name": "Inter", "club_id": 46, "country": "Italy"},
    {"name": "Roma", "club_id": 12, "country": "Italy"},
    {"name": "Napoli", "club_id": 6195, "country": "Italy"},
    {"name": "Lazio", "club_id": 398, "country": "Italy"},
    {"name": "Fiorentina", "club_id": 430, "country": "Italy"},
    {"name": "Atalanta", "club_id": 800, "country": "Italy"},
    # Germany
    {"name": "Bayern Munich", "club_id": 27, "country": "Germany"},
    {"name": "Borussia Dortmund", "club_id": 16, "country": "Germany"},
    {"name": "Bayer Leverkusen", "club_id": 15, "country": "Germany"},
    {"name": "RB Leipzig", "club_id": 23826, "country": "Germany"},
    {"name": "Eintracht Frankfurt", "club_id": 24, "country": "Germany"},
    {"name": "Wolfsburg", "club_id": 82, "country": "Germany"},
    # France
    {"name": "Paris Saint-Germain", "club_id": 583, "country": "France"},
    {"name": "Monaco", "club_id": 162, "country": "France"},
    {"name": "Marseille", "club_id": 244, "country": "France"},
    {"name": "Lyon", "club_id": 1041, "country": "France"},
    {"name": "Lille", "club_id": 1082, "country": "France"},
    # Rest of Europe
    {"name": "Ajax", "club_id": 610, "country": "Netherlands"},
    {"name": "PSV Eindhoven", "club_id": 383, "country": "Netherlands"},
    {"name": "Benfica", "club_id": 294, "country": "Portugal"},
    {"name": "Porto", "club_id": 720, "country": "Portugal"},
    {"name": "Sporting CP", "club_id": 336, "country": "Portugal"},
    {"name": "Celtic", "club_id": 371, "country": "Scotland"},
    {"name": "Galatasaray", "club_id": 141, "country": "Turkey"},
    {"name": "Fenerbahce", "club_id": 36, "country": "Turkey"},
]


def deduplicate_canonical_names(names):
    return dedupe_canonical_names(names)


def load_data():
    base_dir = os.path.dirname(os.path.abspath(__file__))

    # 1. Load all_players.json and build (norm_name, nationality) -> best canonical spelling
    all_players_file = os.path.join(base_dir, "all_players.json")
    with open(all_players_file, "r", encoding="utf-8") as f:
        raw_players_data = json.load(f)
    all_players_data = filter_and_canonicalize_players(raw_players_data, load_aliases_config())

    name_nat_canonical = {}
    player_prominence = defaultdict(float)

    for p in all_players_data:
        pname = p.get("Name", "")
        if not pname:
            continue
        nat = clean_nation_name(p.get("Nationality", ""))
        norm = normalize_name(pname).lower()
        mv = float(p.get("MarketValue", 0)) if p.get("MarketValue") else 0.0
        player_prominence[norm] = max(player_prominence[norm], mv)

        if nat:
            key = (norm, nat)
            if key not in name_nat_canonical or mv > name_nat_canonical[key].get("mv", 0):
                name_nat_canonical[key] = {
                    "name": pname,
                    "nationality": nat,
                    "position": p.get("Position", ""),
                    "mv": mv,
                }

    # 2. Load historical careers
    hist_file = os.path.join(base_dir, "historical_careers.json")
    hist_careers = {}
    if os.path.exists(hist_file):
        with open(hist_file, "r", encoding="utf-8") as f:
            hist_careers = json.load(f)
        for h_name, d in hist_careers.items():
            norm = normalize_name(h_name).lower()
            h_nat = clean_nation_name(d.get("nationality", ""))
            player_prominence[norm] = max(player_prominence[norm], 100_000_000.0)
            if h_nat:
                key = (norm, h_nat)
                if key not in name_nat_canonical:
                    name_nat_canonical[key] = {
                        "name": h_name,
                        "nationality": h_nat,
                        "position": d.get("position", ""),
                        "mv": 100_000_000.0,
                    }

    # 3. Load Davidcariboo dataset with dynamic path resolution
    try:
        dc_path = kagglehub.dataset_download("davidcariboo/player-scores")
    except Exception:
        dc_dir = os.path.expanduser(
            "~/.cache/kagglehub/datasets/davidcariboo/player-scores/versions"
        )
        if os.path.exists(dc_dir):
            versions = sorted([v for v in os.listdir(dc_dir) if v.isdigit()], key=int)
            dc_path = (
                os.path.join(dc_dir, versions[-1]) if versions else os.path.join(dc_dir, "679")
            )
        else:
            dc_path = os.path.join(dc_dir, "679")

    df_players = pd.read_csv(os.path.join(dc_path, "players.csv"), low_memory=False)

    # Map player_id -> (canonical_name, nationality, prominence)
    pid_meta = {}
    for r in df_players.itertuples(index=False):
        pid = r.player_id
        pname = str(r.name) if pd.notna(r.name) else ""
        if not pname or pname == "nan":
            continue
        nat = (
            clean_nation_name(str(r.country_of_citizenship))
            if pd.notna(r.country_of_citizenship)
            else ""
        )
        mv = (
            float(r.highest_market_value_in_eur) if pd.notna(r.highest_market_value_in_eur) else 0.0
        )
        caps = float(r.international_caps) if pd.notna(r.international_caps) else 0.0
        norm = normalize_name(pname).lower()
        prom = mv + (caps * 1_000_000.0)
        player_prominence[norm] = max(player_prominence[norm], prom)

        # Resolve best canonical name for this player entity
        canon = name_nat_canonical.get((norm, nat), {}).get("name", pname)
        pid_meta[pid] = {"name": canon, "nationality": nat, "prominence": prom}

    club_nat_players = defaultdict(lambda: defaultdict(set))
    club_id_to_name = {c["club_id"]: c["name"] for c in MAJOR_CLUBS}
    major_club_names = {c["name"] for c in MAJOR_CLUBS}
    target_cids = set(club_id_to_name.keys())

    # Appearances (vectorized filter)
    df_app = pd.read_csv(
        os.path.join(dc_path, "appearances.csv"),
        usecols=["player_id", "player_club_id"],
        low_memory=False,
    )
    df_app_filtered = df_app[df_app["player_club_id"].isin(target_cids)]
    for r in df_app_filtered.itertuples(index=False):
        cname = club_id_to_name.get(r.player_club_id)
        meta = pid_meta.get(r.player_id)
        if cname and meta and meta["nationality"] and meta["name"]:
            club_nat_players[cname][meta["nationality"]].add(meta["name"])

    # Transfers (vectorized filter, senior relevance)
    df_tr = pd.read_csv(os.path.join(dc_path, "transfers.csv"), low_memory=False)
    df_tr["parsed_date"] = pd.to_datetime(df_tr["transfer_date"], errors="coerce")
    df_tr = df_tr[df_tr["parsed_date"] <= "2026-09-13"]
    df_tr_filtered = df_tr[
        (df_tr["from_club_id"].isin(target_cids)) | (df_tr["to_club_id"].isin(target_cids))
    ]

    for r in df_tr_filtered.itertuples(index=False):
        fee = float(r.transfer_fee) if pd.notna(r.transfer_fee) else 0.0
        mv = float(r.market_value_in_eur) if pd.notna(r.market_value_in_eur) else 0.0
        if fee > 0 or mv >= 1_000_000:
            meta = pid_meta.get(r.player_id)
            if meta and meta["nationality"] and meta["name"]:
                p_canon = meta["name"]
                p_nat = meta["nationality"]
                if r.from_club_id in club_id_to_name:
                    club_nat_players[club_id_to_name[r.from_club_id]][p_nat].add(p_canon)
                if r.to_club_id in club_id_to_name:
                    club_nat_players[club_id_to_name[r.to_club_id]][p_nat].add(p_canon)

    # 4. Load Salimt dataset for comprehensive transfer & career coverage
    try:
        salimt_path = kagglehub.dataset_download("xfkzujqjvx97n/football-datasets")
    except Exception:
        salimt_dir = os.path.expanduser(
            "~/.cache/kagglehub/datasets/xfkzujqjvx97n/football-datasets/versions"
        )
        if os.path.exists(salimt_dir):
            versions = sorted([v for v in os.listdir(salimt_dir) if v.isdigit()], key=int)
            salimt_path = (
                os.path.join(salimt_dir, versions[-1])
                if versions
                else os.path.join(salimt_dir, "2")
            )
        else:
            salimt_path = os.path.join(salimt_dir, "2")

    if os.path.exists(salimt_path):
        prof_file = os.path.join(salimt_path, "player_profiles", "player_profiles.csv")
        trans_file = os.path.join(salimt_path, "transfer_history", "transfer_history.csv")
        if os.path.exists(prof_file) and os.path.exists(trans_file):
            df_salimt_p = pd.read_csv(
                prof_file,
                usecols=["player_id", "player_name", "citizenship", "position"],
                low_memory=False,
            )
            df_salimt_p["clean_name"] = (
                df_salimt_p["player_name"]
                .fillna("")
                .astype(str)
                .str.replace(r"\s*\(\d+\)$", "", regex=True)
            )
            salimt_pid_meta = {}

            for r in df_salimt_p.itertuples(index=False):
                pname = r.clean_name
                if not pname:
                    continue
                nat = clean_nation_name(str(r.citizenship)) if pd.notna(r.citizenship) else ""
                if not nat:
                    continue
                norm = normalize_name(pname).lower()
                canon = name_nat_canonical.get((norm, nat), {}).get("name", pname)
                salimt_pid_meta[r.player_id] = {"name": canon, "nationality": nat}

            df_salimt_t = pd.read_csv(
                trans_file,
                usecols=[
                    "player_id",
                    "from_team_id",
                    "to_team_id",
                    "from_team_name",
                    "to_team_name",
                    "transfer_date",
                ],
                low_memory=False,
            )
            df_salimt_t["parsed_date"] = pd.to_datetime(
                df_salimt_t["transfer_date"], errors="coerce"
            )
            df_salimt_t = df_salimt_t[
                (df_salimt_t["parsed_date"].isna()) | (df_salimt_t["parsed_date"] <= "2026-09-13")
            ]

            for r in df_salimt_t.itertuples(index=False):
                meta = salimt_pid_meta.get(r.player_id) or pid_meta.get(r.player_id)
                if not meta or not meta["nationality"] or not meta["name"]:
                    continue
                p_canon = meta["name"]
                p_nat = meta["nationality"]
                try:
                    fid = int(r.from_team_id) if pd.notna(r.from_team_id) else None
                except (ValueError, TypeError):
                    fid = None
                try:
                    tid = int(r.to_team_id) if pd.notna(r.to_team_id) else None
                except (ValueError, TypeError):
                    tid = None

                if fid and fid in club_id_to_name:
                    club_nat_players[club_id_to_name[fid]][p_nat].add(p_canon)
                if tid and tid in club_id_to_name:
                    club_nat_players[club_id_to_name[tid]][p_nat].add(p_canon)

    # 5. Historical careers
    for h_name, d in hist_careers.items():
        h_nat = clean_nation_name(d.get("nationality", ""))
        if not h_nat:
            continue
        for c in d.get("clubs", []):
            clean_c = clean_club_name(c)
            if clean_c in major_club_names:
                club_nat_players[clean_c][h_nat].add(h_name)

    # 6. Manual specific historical enrichments
    manual_stars = [
        ("Eiður Guðjohnsen", "Barcelona", "Iceland"),
        ("Gary Lineker", "Barcelona", "England"),
        ("Gary Lineker", "Tottenham Hotspur", "England"),
        ("Gary Lineker", "Everton", "England"),
        ("Hristo Stoichkov", "Barcelona", "Bulgaria"),
        ("Jari Litmanen", "Barcelona", "Finland"),
        ("Jari Litmanen", "Liverpool", "Finland"),
        ("Jari Litmanen", "Ajax", "Finland"),
        ("Dennis Bergkamp", "Arsenal", "Netherlands"),
        ("Dennis Bergkamp", "Inter", "Netherlands"),
        ("Dennis Bergkamp", "Ajax", "Netherlands"),
        ("Thierry Henry", "Arsenal", "France"),
        ("Thierry Henry", "Barcelona", "France"),
        ("Patrick Vieira", "Arsenal", "France"),
        ("Patrick Vieira", "Juventus", "France"),
        ("Patrick Vieira", "Inter", "France"),
        ("Patrick Vieira", "Manchester City", "France"),
        ("Ruud van Nistelrooy", "Manchester United", "Netherlands"),
        ("Ruud van Nistelrooy", "Real Madrid", "Netherlands"),
        ("Robin van Persie", "Arsenal", "Netherlands"),
        ("Robin van Persie", "Manchester United", "Netherlands"),
        ("Robin van Persie", "Feyenoord", "Netherlands"),
        ("Robin van Persie", "Fenerbahce", "Netherlands"),
        ("Michael Laudrup", "Barcelona", "Denmark"),
        ("Michael Laudrup", "Real Madrid", "Denmark"),
        ("Michael Laudrup", "Juventus", "Denmark"),
        ("Brian Laudrup", "Bayern Munich", "Denmark"),
        ("Brian Laudrup", "Chelsea", "Denmark"),
        ("Brian Laudrup", "AC Milan", "Denmark"),
        ("Andriy Shevchenko", "AC Milan", "Ukraine"),
        ("Andriy Shevchenko", "Chelsea", "Ukraine"),
        ("Goran Pandev", "Inter", "North Macedonia"),
        ("Goran Pandev", "Lazio", "North Macedonia"),
        ("Goran Pandev", "Napoli", "North Macedonia"),
        ("Son Heung-min", "Tottenham Hotspur", "South Korea"),
        ("Son Heung-min", "Bayer Leverkusen", "South Korea"),
        ("Park Ji-sung", "Manchester United", "South Korea"),
        ("Park Ji-sung", "PSV Eindhoven", "South Korea"),
        ("Sadio Mané", "Liverpool", "Senegal"),
        ("Sadio Mané", "Bayern Munich", "Senegal"),
        ("Mohamed Salah", "Liverpool", "Egypt"),
        ("Mohamed Salah", "Chelsea", "Egypt"),
        ("Mohamed Salah", "Roma", "Egypt"),
        ("Didier Drogba", "Chelsea", "Ivory Coast"),
        ("Didier Drogba", "Marseille", "Ivory Coast"),
        ("Didier Drogba", "Galatasaray", "Ivory Coast"),
        ("Yaya Touré", "Barcelona", "Ivory Coast"),
        ("Yaya Touré", "Manchester City", "Ivory Coast"),
        ("Franck Kessié", "Barcelona", "Ivory Coast"),
        ("Franck Kessié", "AC Milan", "Ivory Coast"),
        ("Pierre-Emerick Aubameyang", "Arsenal", "Gabon"),
        ("Pierre-Emerick Aubameyang", "Barcelona", "Gabon"),
        ("Pierre-Emerick Aubameyang", "Borussia Dortmund", "Gabon"),
        ("Pierre-Emerick Aubameyang", "Chelsea", "Gabon"),
        ("Pierre-Emerick Aubameyang", "Marseille", "Gabon"),
    ]

    for s_name, s_club, s_nat in manual_stars:
        norm = normalize_name(s_name).lower()
        clean_nat = clean_nation_name(s_nat)
        if s_club in major_club_names and clean_nat:
            club_nat_players[s_club][clean_nat].add(s_name)
        player_prominence[norm] = max(player_prominence[norm], 100_000_000.0)

    # Sort each nation's players by prominence descending and deduplicate spelling variants
    club_nat_sorted = {}
    club_nat_prominence = {}

    for mc in MAJOR_CLUBS:
        cname = mc["name"]
        nats = club_nat_players.get(cname, {})
        nat_sorted = {}
        nat_prom = {}
        for nat, plist in nats.items():
            plist_dedup = deduplicate_canonical_names(plist)
            plist_sorted = sorted(
                plist_dedup,
                key=lambda x: player_prominence.get(normalize_name(x).lower(), 0),
                reverse=True,
            )
            if plist_sorted:
                nat_sorted[nat] = plist_sorted
                nat_prom[nat] = player_prominence.get(normalize_name(plist_sorted[0]).lower(), 0)

        club_nat_sorted[cname] = nat_sorted
        club_nat_prominence[cname] = nat_prom

    print(
        f"Data loading complete! Mapped {len(club_nat_sorted)} clubs with entity-level nationality isolation."
    )
    return club_nat_sorted, club_nat_prominence, player_prominence


def _read_existing_passport_prefix(csv_path, preserve_max_day=180):
    if not os.path.exists(csv_path) or preserve_max_day <= 0:
        return "", None, 0, pd.DataFrame()
    with open(csv_path, "r", encoding="utf-8", newline="") as f:
        raw_lines = f.readlines()
    if not raw_lines:
        return "", None, 0, pd.DataFrame()
    header = next(csv.reader([raw_lines[0]]))
    gday_idx = header.index("game_day")
    kept_lines = [raw_lines[0]]
    max_day = 0
    for line in raw_lines[1:]:
        if not line.strip():
            continue
        row = next(csv.reader([line]))
        day = int(float(row[gday_idx]))
        if day <= preserve_max_day:
            kept_lines.append(line)
            if day > max_day:
                max_day = day
    raw_prefix = "".join(kept_lines)
    if raw_prefix and not raw_prefix.endswith("\n"):
        raw_prefix += "\n"
    existing_df = pd.read_csv(csv_path)
    existing_df = existing_df[existing_df["game_day"] <= preserve_max_day].copy()
    return raw_prefix, header, max_day, existing_df


def build_puzzles(club_nat_players, club_nat_prominence, total_days=360, preserve_days=180):
    print(f"Building {total_days} daily puzzles (preserve_days={preserve_days})...")

    # Build balanced club schedule: each of the 45 clubs appears evenly across total_days
    leagues = [
        "Spain",
        "England",
        "Italy",
        "Germany",
        "France",
        "Netherlands",
        "Portugal",
        "Turkey",
        "Scotland",
    ]
    by_league = defaultdict(list)
    for c in MAJOR_CLUBS:
        by_league[c["country"]].append(c["name"])

    num_cycles = max(4, math.ceil(total_days / len(MAJOR_CLUBS)))
    all_cycles = []
    for cycle in range(num_cycles):
        cycle_clubs = []
        league_ptrs = {k: 0 for k in leagues}
        while any(by_league[k] for k in leagues if league_ptrs[k] < len(by_league[k])):
            for league in leagues:
                if league_ptrs[league] < len(by_league[league]):
                    c = by_league[league][league_ptrs[league]]
                    cycle_clubs.append(c)
                    league_ptrs[league] += 1
        shift = (cycle * 11) % len(MAJOR_CLUBS)
        rotated = cycle_clubs[shift:] + cycle_clubs[:shift]
        all_cycles.extend(rotated)

    # Ensure Day 1 starts with Barcelona
    if all_cycles[0] != "Barcelona":
        b_idx = all_cycles.index("Barcelona")
        all_cycles[0], all_cycles[b_idx] = all_cycles[b_idx], all_cycles[0]

    out_csv = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "daily_passport_fc_games.csv"
    )
    raw_prefix, existing_cols, existing_max_day, existing_df = _read_existing_passport_prefix(
        out_csv, preserve_max_day=preserve_days
    )

    puzzle_schedule = []
    used_combos = defaultdict(set)
    used_unicorns = defaultdict(set)
    used_nats = defaultdict(Counter)

    if existing_max_day > 0:
        # Seed used combos/unicorns/nats from preserved Days 1..existing_max_day
        for _, grp in existing_df.groupby("game_day"):
            grp = grp.sort_values("step_number")
            club = str(grp["club"].iloc[0])
            nats_seq = tuple(str(n) for n in grp["nationality"].tolist())
            if len(nats_seq) == 4:
                used_combos[club].add(nats_seq)
                used_unicorns[club].add(nats_seq[-1])
            for n in nats_seq:
                used_nats[club][n] += 1
        start_day = existing_max_day + 1
    else:
        # Day 1: Curated Barcelona puzzle
        barca_nats = club_nat_players.get("Barcelona", {})
        day1_puzzle = {
            "game_day": 1,
            "club": "Barcelona",
            "steps": [
                {
                    "step": 1,
                    "difficulty": "Easy",
                    "nationality": "France",
                    "count": len(barca_nats.get("France", [])),
                    "players": barca_nats.get("France", []),
                },
                {
                    "step": 2,
                    "difficulty": "Medium",
                    "nationality": "Argentina",
                    "count": len(barca_nats.get("Argentina", [])),
                    "players": barca_nats.get("Argentina", []),
                },
                {
                    "step": 3,
                    "difficulty": "Hard",
                    "nationality": "Ivory Coast",
                    "count": len(barca_nats.get("Ivory Coast", [])),
                    "players": barca_nats.get("Ivory Coast", []),
                },
                {
                    "step": 4,
                    "difficulty": "The Unicorn",
                    "nationality": "Iceland",
                    "count": len(barca_nats.get("Iceland", [])),
                    "players": barca_nats.get("Iceland", []),
                },
            ],
        }
        puzzle_schedule.append(day1_puzzle)
        used_combos["Barcelona"].add(("France", "Argentina", "Ivory Coast", "Iceland"))
        used_unicorns["Barcelona"].add("Iceland")
        for n in ["France", "Argentina", "Ivory Coast", "Iceland"]:
            used_nats["Barcelona"][n] += 1
        start_day = 2

    all_players_norm = set()
    ap_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "all_players.json")
    if os.path.exists(ap_path):
        with open(ap_path, "r", encoding="utf-8") as f_ap:
            for item in json.load(f_ap):
                if isinstance(item, dict) and item.get("Name"):
                    all_players_norm.add(normalize_name(item["Name"]).lower())
                    for al in item.get("Aliases") or item.get("aliases") or []:
                        if al:
                            all_players_norm.add(normalize_name(al).lower())

    for day in range(start_day, total_days + 1):
        chosen_club = all_cycles[day - 1]
        raw_nats = club_nat_players.get(chosen_club, {})
        if existing_max_day > 0 and all_players_norm:
            nats = {
                n: [p for p in pl if normalize_name(p).lower() in all_players_norm]
                for n, pl in raw_nats.items()
            }
            nats = {n: pl for n, pl in nats.items() if pl}
        else:
            nats = raw_nats
        proms = club_nat_prominence.get(chosen_club, {})
        nat_counts = used_nats[chosen_club]

        # Easy candidates: pool >= 8, or maximum available
        e_cands = [(n, len(pl), pl, proms.get(n, 0)) for n, pl in nats.items() if len(pl) >= 8]
        if not e_cands and nats:
            max_len = max(len(pl) for pl in nats.values())
            e_cands = [
                (n, len(pl), pl, proms.get(n, 0)) for n, pl in nats.items() if len(pl) == max_len
            ]
        e_cands.sort(key=lambda x: (nat_counts[x[0]], -x[1], -x[3]))

        # Unicorn candidate: count 1 or 2
        u_cands = [
            (n, len(pl), pl, proms.get(n, 0))
            for n, pl in nats.items()
            if len(pl) in (1, 2) and n not in used_unicorns[chosen_club]
        ]
        if not u_cands and nats:
            u_cands = [
                (n, len(pl), pl, proms.get(n, 0)) for n, pl in nats.items() if len(pl) in (1, 2)
            ]
        u_cands.sort(key=lambda x: (nat_counts[x[0]], -(x[1] == 1), -x[3]))

        found = False
        for u_pick in u_cands:
            h_cands = [
                (n, len(pl), pl, proms.get(n, 0))
                for n, pl in nats.items()
                if n != u_pick[0] and u_pick[1] < len(pl) <= 5
            ]
            h_cands.sort(key=lambda x: (nat_counts[x[0]], -x[3]))
            for h_pick in h_cands:
                m_cands = [
                    (n, len(pl), pl, proms.get(n, 0))
                    for n, pl in nats.items()
                    if n not in (u_pick[0], h_pick[0]) and h_pick[1] < len(pl) <= 9
                ]
                m_cands.sort(key=lambda x: (nat_counts[x[0]], -x[3]))
                for m_pick in m_cands:
                    e_avail = [
                        e
                        for e in e_cands
                        if e[0] not in (u_pick[0], h_pick[0], m_pick[0]) and e[1] > m_pick[1]
                    ]
                    if e_avail:
                        e_avail.sort(key=lambda e: (nat_counts[e[0]], -e[3]))
                        e_pick = e_avail[0]
                        combo = (e_pick[0], m_pick[0], h_pick[0], u_pick[0])
                        if combo not in used_combos[chosen_club]:
                            used_combos[chosen_club].add(combo)
                            used_unicorns[chosen_club].add(u_pick[0])
                            for n in combo:
                                used_nats[chosen_club][n] += 1
                            puzzle = {
                                "game_day": day,
                                "club": chosen_club,
                                "steps": [
                                    {
                                        "step": 1,
                                        "difficulty": "Easy",
                                        "nationality": e_pick[0],
                                        "count": e_pick[1],
                                        "players": e_pick[2],
                                    },
                                    {
                                        "step": 2,
                                        "difficulty": "Medium",
                                        "nationality": m_pick[0],
                                        "count": m_pick[1],
                                        "players": m_pick[2],
                                    },
                                    {
                                        "step": 3,
                                        "difficulty": "Hard",
                                        "nationality": h_pick[0],
                                        "count": h_pick[1],
                                        "players": h_pick[2],
                                    },
                                    {
                                        "step": 4,
                                        "difficulty": "The Unicorn",
                                        "nationality": u_pick[0],
                                        "count": u_pick[1],
                                        "players": u_pick[2],
                                    },
                                ],
                            }
                            puzzle_schedule.append(puzzle)
                            found = True
                            break
                if found:
                    break
            if found:
                break

        if not found and nats:
            print(f"Fallback for Day {day}: {chosen_club}")
            # Fallback if strict combo already used
            u_pick = (
                u_cands[0]
                if u_cands
                else (list(nats.keys())[0], len(list(nats.values())[0]), list(nats.values())[0], 0)
            )
            h_cands_fb = [n for n in nats.items() if n[0] != u_pick[0] and len(n[1]) > u_pick[1]]
            h_pick = h_cands_fb[0] if h_cands_fb else (list(nats.keys())[0], list(nats.values())[0])
            m_cands_fb = [
                n
                for n in nats.items()
                if n[0] not in (u_pick[0], h_pick[0]) and len(n[1]) > len(h_pick[1])
            ]
            m_pick = m_cands_fb[0] if m_cands_fb else (list(nats.keys())[0], list(nats.values())[0])
            e_cands_fb = [
                n
                for n in nats.items()
                if n[0] not in (u_pick[0], h_pick[0], m_pick[0]) and len(n[1]) > len(m_pick[1])
            ]
            e_pick = e_cands_fb[0] if e_cands_fb else (list(nats.keys())[0], list(nats.values())[0])

            puzzle_schedule.append(
                {
                    "game_day": day,
                    "club": chosen_club,
                    "steps": [
                        {
                            "step": 1,
                            "difficulty": "Easy",
                            "nationality": e_pick[0],
                            "count": len(e_pick[1]),
                            "players": e_pick[1],
                        },
                        {
                            "step": 2,
                            "difficulty": "Medium",
                            "nationality": m_pick[0],
                            "count": len(m_pick[1]),
                            "players": m_pick[1],
                        },
                        {
                            "step": 3,
                            "difficulty": "Hard",
                            "nationality": h_pick[0],
                            "count": len(h_pick[1]),
                            "players": h_pick[1],
                        },
                        {
                            "step": 4,
                            "difficulty": "The Unicorn",
                            "nationality": u_pick[0],
                            "count": len(u_pick[1]),
                            "players": u_pick[1],
                        },
                    ],
                }
            )

    # Flatten into CSV
    csv_rows = []
    for p in puzzle_schedule:
        day = p["game_day"]
        club = p["club"]
        for s in p["steps"]:
            canon_players = deduplicate_canonical_names(s["players"])
            samples = canon_players[:3]

            csv_rows.append(
                {
                    "game_day": day,
                    "club": club,
                    "step_number": s["step"],
                    "total_steps": 4,
                    "difficulty": s["difficulty"],
                    "nationality": s["nationality"],
                    "pool_size": len(canon_players),
                    "sample_players": json.dumps(samples, ensure_ascii=False),
                    "valid_players": json.dumps(canon_players, ensure_ascii=False),
                }
            )

    df_new = pd.DataFrame(csv_rows)
    if existing_max_day > 0:
        with open(out_csv, "w", encoding="utf-8", newline="") as f_out:
            f_out.write(raw_prefix)
            if not df_new.empty:
                f_out.write(df_new[existing_cols].to_csv(index=False, header=False))
        df_out = pd.read_csv(out_csv)
    else:
        df_out = df_new
        df_out.to_csv(out_csv, index=False, encoding="utf-8")
    print(
        f"\nSuccessfully generated {len(df_out)} steps ({total_days} puzzles, preserved 1..{existing_max_day}) to {out_csv}"
    )
    return df_out


def enrich_existing_puzzles(club_nat_players, player_prominence):
    out_csv = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "daily_passport_fc_games.csv"
    )
    if not os.path.exists(out_csv):
        return None
    print(f"Enriching existing puzzle schedule in {out_csv}...")
    df = pd.read_csv(out_csv)
    updated_rows = []
    for idx, row in df.iterrows():
        cname = row["club"]
        nat = row["nationality"]
        matching = list(club_nat_players.get(cname, {}).get(nat, []))
        dedup = deduplicate_canonical_names(matching)
        sorted_players = sorted(
            dedup, key=lambda x: player_prominence.get(normalize_name(x).lower(), 0), reverse=True
        )
        if sorted_players:
            valid_json = json.dumps(sorted_players, ensure_ascii=False)
            sample_json = json.dumps(sorted_players[:3], ensure_ascii=False)
            pool_sz = len(sorted_players)
        else:
            valid_json = row["valid_players"]
            sample_json = row["sample_players"]
            pool_sz = row["pool_size"]
        updated_rows.append(
            {
                "game_day": row["game_day"],
                "club": row["club"],
                "step_number": row["step_number"],
                "total_steps": row["total_steps"],
                "difficulty": row["difficulty"],
                "nationality": row["nationality"],
                "pool_size": pool_sz,
                "sample_players": sample_json,
                "valid_players": valid_json,
            }
        )
    df_out = pd.DataFrame(updated_rows)
    df_out.to_csv(out_csv, index=False, encoding="utf-8")
    print(
        f"Successfully enriched {len(df_out)} steps across {len(df_out['game_day'].unique())} puzzles in-place!"
    )
    return df_out


def canonicalize_existing_puzzles():
    """Canonicalize alias-only player names in daily_passport_fc_games.csv offline using canonicalized all_players.json."""
    base_dir = os.path.dirname(os.path.abspath(__file__))
    all_players_file = os.path.join(base_dir, "all_players.json")
    out_csv = os.path.join(base_dir, "daily_passport_fc_games.csv")
    if not os.path.exists(out_csv):
        return None

    with open(all_players_file, "r", encoding="utf-8") as f:
        raw_players_data = json.load(f)
    canon_players = filter_and_canonicalize_players(raw_players_data, load_aliases_config())

    primary_names = {p["Name"] for p in canon_players if p.get("Name")}
    by_norm_nat = {}
    alias_to_primary_nat = {}
    alias_to_primary = {}
    player_prominence = defaultdict(float)

    for p in canon_players:
        pname = p.get("Name", "")
        if not pname or re.search(r"\(\s*all\s*\)$", pname, re.I):
            continue
        nat = clean_nation_name(p.get("Nationality", ""))
        mv = float(p.get("MarketValue") or 0.0)
        norm = normalize_name(pname).lower()
        player_prominence[norm] = max(player_prominence[norm], mv)
        if nat:
            k = (norm, nat)
            if k not in by_norm_nat or mv > by_norm_nat[k][1]:
                by_norm_nat[k] = (pname, mv)
        for a in p.get("Aliases") or []:
            if not a or a == pname or a in primary_names:
                continue
            if nat:
                ak = (a, nat)
                if ak not in alias_to_primary_nat or mv > alias_to_primary_nat[ak][1]:
                    alias_to_primary_nat[ak] = (pname, mv)
            if a not in alias_to_primary or mv > alias_to_primary[a][1]:
                alias_to_primary[a] = (pname, mv)

    def _resolve_name(name, nat):
        if name in primary_names:
            return name
        if (name, nat) in alias_to_primary_nat:
            return alias_to_primary_nat[(name, nat)][0]
        nk = (normalize_name(name).lower(), nat)
        if nk in by_norm_nat:
            return by_norm_nat[nk][0]
        if name in alias_to_primary:
            return alias_to_primary[name][0]
        return name

    with open(out_csv, "r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    replaced = 0
    for row in rows:
        nat = clean_nation_name(row.get("nationality", ""))
        vp = json.loads(row["valid_players"])
        sp = json.loads(row["sample_players"])
        new_vp_raw = []
        for x in vp:
            rx = _resolve_name(x, nat)
            if rx != x:
                replaced += 1
            new_vp_raw.append(rx)
        new_vp = deduplicate_canonical_names(new_vp_raw)
        new_vp = sorted(
            new_vp, key=lambda x: player_prominence.get(normalize_name(x).lower(), 0), reverse=True
        )
        new_sp_raw = [_resolve_name(x, nat) for x in sp]
        new_sp = deduplicate_canonical_names(new_sp_raw)[:3]
        row["valid_players"] = json.dumps(new_vp, ensure_ascii=False)
        row["sample_players"] = json.dumps(new_sp, ensure_ascii=False)
        row["pool_size"] = str(len(new_vp))

    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Canonicalized {replaced} alias-only player entries in {out_csv}")
    return rows


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Passport FC Dataset Builder & Enricher")
    parser.add_argument(
        "--canonicalize-existing",
        action="store_true",
        help="Canonicalize alias-only player names in daily_passport_fc_games.csv offline",
    )
    parser.add_argument(
        "--regenerate-all",
        action="store_true",
        help="Re-generate all puzzle combinations from scratch",
    )
    parser.add_argument(
        "--target-days", type=int, default=360, help="Target total days (default: 360)"
    )
    parser.add_argument(
        "--preserve-days",
        type=int,
        default=180,
        help="Preserve existing Days 1..N verbatim (default: 180)",
    )
    parser.add_argument(
        "--append-expand",
        action="store_true",
        help="Append new puzzles for Days preserve_days+1..target_days while preserving Days 1..preserve_days verbatim",
    )
    args = parser.parse_args()

    if args.canonicalize_existing:
        canonicalize_existing_puzzles()
        return

    club_nat_players, club_nat_prominence, player_prominence = load_data()
    out_csv = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "daily_passport_fc_games.csv"
    )

    if args.append_expand:
        df_puzzles = build_puzzles(
            club_nat_players,
            club_nat_prominence,
            total_days=args.target_days,
            preserve_days=args.preserve_days,
        )
    elif args.regenerate_all or not os.path.exists(out_csv):
        df_puzzles = build_puzzles(
            club_nat_players,
            club_nat_prominence,
            total_days=args.target_days,
            preserve_days=0,
        )
    else:
        df_puzzles = enrich_existing_puzzles(club_nat_players, player_prominence)

    print("\n--- SAMPLE DAILY PUZZLES ---")
    for day in [1, 10, 89]:
        day_rows = df_puzzles[df_puzzles["game_day"] == day]
        if day_rows.empty:
            continue
        club = day_rows.iloc[0]["club"]
        print("\n==========================================")
        print(f"DAY {day}: Club of the Day = {club.upper()}")
        print("==========================================")
        for _, r in day_rows.iterrows():
            samples = json.loads(r["sample_players"])
            print(
                f"  Step {r['step_number']} [{r['difficulty']:<11}] {club} & {r['nationality']:<18} ({r['pool_size']:>2} players) -> e.g. {samples}"
            )


if __name__ == "__main__":
    main()

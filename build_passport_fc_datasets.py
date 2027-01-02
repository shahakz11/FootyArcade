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
import gc
import json
import math
import re
import sys
from collections import defaultdict, Counter
from types import MappingProxyType

try:
    import pandas as pd
except ImportError:
    pd = None
from build_player_chain_datasets import clean_club_name
from scripts.alias_utils import (
    filter_and_canonicalize_players,
    get_canonical_player_resolver,
    get_club_alias_map,
    load_aliases_config,
    normalize_entity_id,
    normalize_search_text,
)
from scripts.csv_prefix_utils import read_existing_csv_prefix_df
from scripts.dataset_source_loader import (
    get_post_cutoff_clubs_by_player,
    resolve_football_datasets_archive_dir,
    resolve_player_scores_archive_dir,
)
from scripts.name_normalization import (
    dedupe_canonical_names,
)
from scripts.nationality_utils import normalize_nationality
from scripts.player_catalog_cache import (
    load_cached_career_club_index,
    load_cached_passport_career_club_index,
)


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
    {"name": "Athletic Club", "club_id": 621, "country": "Spain"},
    {"name": "Celta Vigo", "club_id": 940, "country": "Spain"},
    {"name": "Espanyol", "club_id": 714, "country": "Spain"},
    {"name": "Girona", "club_id": 12321, "country": "Spain"},
    {"name": "Osasuna", "club_id": 331, "country": "Spain"},
    {"name": "Getafe", "club_id": 3709, "country": "Spain"},
    {"name": "Rayo Vallecano", "club_id": 367, "country": "Spain"},
    # England
    {"name": "Arsenal", "club_id": 11, "country": "England"},
    {"name": "Manchester United", "club_id": 985, "country": "England"},
    {"name": "Liverpool", "club_id": 31, "country": "England"},
    {"name": "Chelsea", "club_id": 631, "country": "England"},
    {"name": "Manchester City", "club_id": 281, "country": "England"},
    {"name": "Tottenham", "club_id": 148, "country": "England"},
    {"name": "Newcastle United", "club_id": 762, "country": "England"},
    {"name": "Aston Villa", "club_id": 405, "country": "England"},
    {"name": "Everton", "club_id": 29, "country": "England"},
    {"name": "West Ham United", "club_id": 379, "country": "England"},
    {"name": "Brighton", "club_id": 1237, "country": "England"},
    {"name": "Crystal Palace", "club_id": 873, "country": "England"},
    {"name": "Nottingham Forest", "club_id": 703, "country": "England"},
    {"name": "Leeds United", "club_id": 399, "country": "England"},
    {"name": "Brentford", "club_id": 1148, "country": "England"},
    {"name": "Fulham", "club_id": 931, "country": "England"},
    {"name": "Wolves", "club_id": 543, "country": "England"},
    {"name": "Southampton", "club_id": 180, "country": "England"},
    {"name": "Leicester City", "club_id": 1003, "country": "England"},
    {"name": "Bournemouth", "club_id": 989, "country": "England"},
    {"name": "Burnley", "club_id": 1132, "country": "England"},
    # Italy
    {"name": "Juventus", "club_id": 506, "country": "Italy"},
    {"name": "Milan", "club_id": 5, "country": "Italy"},
    {"name": "Inter", "club_id": 46, "country": "Italy"},
    {"name": "Roma", "club_id": 12, "country": "Italy"},
    {"name": "Napoli", "club_id": 6195, "country": "Italy"},
    {"name": "Lazio", "club_id": 398, "country": "Italy"},
    {"name": "Fiorentina", "club_id": 430, "country": "Italy"},
    {"name": "Atalanta BC", "club_id": 800, "country": "Italy"},
    {"name": "Bologna", "club_id": 1025, "country": "Italy"},
    {"name": "Udinese", "club_id": 410, "country": "Italy"},
    {"name": "Torino", "club_id": 416, "country": "Italy"},
    {"name": "Genoa", "club_id": 252, "country": "Italy"},
    {"name": "Parma", "club_id": 130, "country": "Italy"},
    {"name": "Sampdoria", "club_id": 1038, "country": "Italy"},
    {"name": "Sassuolo", "club_id": 6574, "country": "Italy"},
    {"name": "Cagliari", "club_id": 1390, "country": "Italy"},
    # Germany
    {"name": "Bayern Munich", "club_id": 27, "country": "Germany"},
    {"name": "Borussia Dortmund", "club_id": 16, "country": "Germany"},
    {"name": "Bayer Leverkusen", "club_id": 15, "country": "Germany"},
    {"name": "Leipzig", "club_id": 23826, "country": "Germany"},
    {"name": "Eintracht Frankfurt", "club_id": 24, "country": "Germany"},
    {"name": "Wolfsburg", "club_id": 82, "country": "Germany"},
    {"name": "VfB Stuttgart", "club_id": 79, "country": "Germany"},
    {"name": "Borussia Mönchengladbach", "club_id": 18, "country": "Germany"},
    {"name": "Werder Bremen", "club_id": 86, "country": "Germany"},
    {"name": "FC Schalke 04", "club_id": 33, "country": "Germany"},
    {"name": "Hoffenheim", "club_id": 533, "country": "Germany"},
    {"name": "1.FSV Mainz 05", "club_id": 39, "country": "Germany"},
    {"name": "Freiburg", "club_id": 60, "country": "Germany"},
    # France
    {"name": "Paris Saint-Germain", "club_id": 583, "country": "France"},
    {"name": "AS Monaco", "club_id": 162, "country": "France"},
    {"name": "Marseille", "club_id": 244, "country": "France"},
    {"name": "Lyon", "club_id": 1041, "country": "France"},
    {"name": "Lille", "club_id": 1082, "country": "France"},
    {"name": "Stade Reims", "club_id": 1421, "country": "France"},
    {"name": "Nice", "club_id": 417, "country": "France"},
    {"name": "Lens", "club_id": 826, "country": "France"},
    {"name": "Saint-Étienne", "club_id": 618, "country": "France"},
    {"name": "R. Strasbourg", "club_id": 667, "country": "France"},
    {"name": "Toulouse", "club_id": 415, "country": "France"},
    # Rest of Europe
    {"name": "Ajax", "club_id": 610, "country": "Netherlands"},
    {"name": "PSV Eindhoven", "club_id": 383, "country": "Netherlands"},
    {"name": "Feyenoord", "club_id": 234, "country": "Netherlands"},
    {"name": "AZ Alkmaar", "club_id": 1090, "country": "Netherlands"},
    {"name": "Heerenveen", "club_id": 306, "country": "Netherlands"},
    {"name": "Benfica", "club_id": 294, "country": "Portugal"},
    {"name": "Porto", "club_id": 720, "country": "Portugal"},
    {"name": "Sporting CP", "club_id": 336, "country": "Portugal"},
    {"name": "Braga", "club_id": 1075, "country": "Portugal"},
    {"name": "Celtic", "club_id": 371, "country": "Scotland"},
    {"name": "Rangers", "club_id": 124, "country": "Scotland"},
    {"name": "Galatasaray", "club_id": 141, "country": "Turkey"},
    {"name": "Fenerbahçe", "club_id": 36, "country": "Turkey"},
    {"name": "Beşiktaş", "club_id": 114, "country": "Turkey"},
    # CONMEBOL / South America
    {"name": "Flamengo", "club_id": 614, "country": "Brazil"},
    {"name": "Palmeiras", "club_id": 1023, "country": "Brazil"},
    {"name": "São Paulo", "club_id": 585, "country": "Brazil"},
    {"name": "Corinthians", "club_id": "custom:club:corinthians", "country": "Brazil"},
    {"name": "Atlético-MG", "club_id": 330, "country": "Brazil"},
    {"name": "Grêmio", "club_id": 210, "country": "Brazil"},
    {"name": "Internacional", "club_id": 6600, "country": "Brazil"},
    {"name": "Santos", "club_id": 221, "country": "Brazil"},
    {"name": "Botafogo", "club_id": 537, "country": "Brazil"},
    {"name": "Fluminense", "club_id": 2462, "country": "Brazil"},
    {"name": "Cruzeiro", "club_id": 609, "country": "Brazil"},
    {"name": "Vasco Da Gama", "club_id": 978, "country": "Brazil"},
    {"name": "River Plate", "club_id": 209, "country": "Argentina"},
    {"name": "Boca Juniors", "club_id": 189, "country": "Argentina"},
    {"name": "Racing Club", "club_id": 1444, "country": "Argentina"},
    {"name": "Independiente", "club_id": 19309, "country": "Argentina"},
    {"name": "San Lorenzo", "club_id": "custom:club:san-lorenzo", "country": "Argentina"},
]


def deduplicate_canonical_names(names):
    return dedupe_canonical_names(names)


def _load_canonical_all_players_index(base_dir):
    """Build canonical lookup maps from all_players.json keyed by numeric player_id and (norm_name, nat)."""
    all_players_file = os.path.join(base_dir, "all_players.json")
    with open(all_players_file, encoding="utf-8") as f:
        raw_players_data = json.load(f)
    all_players_data = filter_and_canonicalize_players(raw_players_data, load_aliases_config())

    by_pid = {}
    by_norm_nat = {}
    exact_name_nats = defaultdict(set)
    player_prominence = defaultdict(float)

    for p in all_players_data:
        pname = p.get("Name", "")
        if not pname or re.search(r"\(\s*all\s*\)$", pname, re.I):
            continue
        nat = clean_nation_name(p.get("Nationality", ""))
        norm = normalize_name(pname).lower()
        mv = float(p.get("MarketValue", 0)) if p.get("MarketValue") else 0.0
        player_prominence[norm] = max(player_prominence[norm], mv)

        pid_raw = p.get("player_id")
        pid_int = None
        if isinstance(pid_raw, int):
            pid_int = pid_raw
        elif isinstance(pid_raw, str) and pid_raw.isdigit():
            pid_int = int(pid_raw)

        rec = {
            "player_id": pid_int if pid_int is not None else pid_raw,
            "name": pname,
            "nationality": nat,
            "position": p.get("Position", ""),
            "mv": mv,
        }
        if pid_int is not None:
            by_pid[pid_int] = rec
        if nat:
            exact_name_nats[pname].add(nat)
            key = (norm, nat)
            if key not in by_norm_nat or mv > by_norm_nat[key].get("mv", 0):
                by_norm_nat[key] = rec
            for alias in p.get("Aliases") or []:
                if not alias:
                    continue
                anorm = normalize_name(alias).lower()
                if anorm:
                    akey = (anorm, nat)
                    if akey not in by_norm_nat or mv > by_norm_nat[akey].get("mv", 0):
                        by_norm_nat[akey] = rec

    return all_players_data, by_pid, by_norm_nat, exact_name_nats, player_prominence


def load_data():
    base_dir = os.path.dirname(os.path.abspath(__file__))

    # 1. Load all_players.json keyed by numeric player_id (primary) and (norm_name, nat) (fallback)
    (
        _all_players_data,
        ap_by_pid,
        name_nat_canonical,
        _exact_name_nats,
        player_prominence,
    ) = _load_canonical_all_players_index(base_dir)

    # 2. Load historical careers (only used for prominence & club links; identity resolved via all_players.json)
    hist_file = os.path.join(base_dir, "historical_careers.json")
    hist_careers = {}
    if os.path.exists(hist_file):
        with open(hist_file, encoding="utf-8") as f:
            hist_careers = json.load(f)
        for h_name, d in hist_careers.items():
            norm = normalize_name(h_name).lower()
            player_prominence[norm] = max(player_prominence[norm], 100_000_000.0)

    # Index all_players by stringified player_id as well (for custom:player:* crosswalk IDs)
    ap_by_str_pid = {}
    for _p in _all_players_data:
        if isinstance(_p, dict) and _p.get("player_id") is not None:
            _n = _p.get("Name", "")
            _nat = clean_nation_name(_p.get("Nationality", ""))
            if _n and _nat:
                ap_by_str_pid[str(_p["player_id"])] = {
                    "player_id": _p["player_id"],
                    "name": _n,
                    "nationality": _nat,
                }

    def _resolve_entity(pid, raw_name, raw_nat, legend_clubs=None):
        """Resolve a player record to (entity_key, canonical_name, canonical_nat) from all_players.json.
        Prefers explicit verified player_id (numeric or custom:player:*); refuses numeric fallback
        when legend_clubs are provided without verified club overlap."""
        if pid is not None and str(pid).strip():
            pid_str = str(pid).strip()
            try:
                pid_int = int(pid_str)
            except (ValueError, TypeError):
                pid_int = None

            if pid_int is not None and pid_int in ap_by_pid:
                rec = ap_by_pid[pid_int]
                if rec["name"] and rec["nationality"]:
                    return pid_int, rec["name"], rec["nationality"]
                return None
            if pid_str in ap_by_str_pid:
                rec = ap_by_str_pid[pid_str]
                return rec["player_id"], rec["name"], rec["nationality"]

        nat = clean_nation_name(raw_nat)
        norm = normalize_name(raw_name).lower() if raw_name else ""
        if norm and nat and (norm, nat) in name_nat_canonical:
            rec = name_nat_canonical[(norm, nat)]
            ekey = rec["player_id"] if rec.get("player_id") is not None else ("fallback", norm, nat)
            # Never bind a legend with known clubs to an unverified numeric namesake via (name, nat) alone
            if legend_clubs and isinstance(ekey, int):
                return ("legend", norm, nat), raw_name, nat
            return ekey, rec["name"], rec["nationality"]
        return None

    # 3. Load frozen pre-2026-07-01 player-scores archive (falling back to offline career index)
    dc_path = resolve_player_scores_archive_dir(default_version="679")

    # Key pools by entity_key -> canonical_name to keep homonyms distinct and avoid string collisions
    club_nat_entities = defaultdict(lambda: defaultdict(dict))
    club_id_to_name = {c["club_id"]: c["name"] for c in MAJOR_CLUBS}
    major_club_names = {c["name"] for c in MAJOR_CLUBS}
    target_cids = set(club_id_to_name.keys())

    # Load offline career club index to cross-check appearances.csv club assignments (and as offline fallback)
    entity_to_clubs, club_alias_norm = load_offline_career_club_index()
    club_id_to_key = {
        c["club_id"]: normalize_passport_club_key(c["name"], club_alias_norm) for c in MAJOR_CLUBS
    }
    club_key_to_name = {
        normalize_passport_club_key(c["name"], club_alias_norm): c["name"] for c in MAJOR_CLUBS
    }

    players_csv_path = os.path.join(dc_path, "players.csv")
    pid_meta = {}
    if pd is not None and os.path.exists(players_csv_path):
        df_players = pd.read_csv(players_csv_path, low_memory=False)

        # Map player_id -> canonical all_players.json entity (key, name, nationality, prominence)
        for r in df_players.itertuples(index=False):
            pid = r.player_id
            pname = str(r.name) if pd.notna(r.name) else ""
            if not pname or pname == "nan":
                continue
            raw_nat = str(r.country_of_citizenship) if pd.notna(r.country_of_citizenship) else ""
            mv = (
                float(r.highest_market_value_in_eur)
                if pd.notna(r.highest_market_value_in_eur)
                else 0.0
            )
            caps = float(r.international_caps) if pd.notna(r.international_caps) else 0.0
            prom = mv + (caps * 1_000_000.0)

            resolved = _resolve_entity(pid, pname, raw_nat)
            if not resolved:
                continue
            ekey, canon_name, canon_nat = resolved
            canon_norm = normalize_name(canon_name).lower()
            player_prominence[canon_norm] = max(player_prominence[canon_norm], prom)
            pid_meta[int(pid)] = {
                "entity_key": ekey,
                "name": canon_name,
                "nationality": canon_nat,
                "prominence": prom,
            }

        # Appearances (vectorized filter)
        df_app = pd.read_csv(
            os.path.join(dc_path, "appearances.csv"),
            usecols=["player_id", "player_club_id"],
            low_memory=False,
        )
        df_app_filtered = df_app[df_app["player_club_id"].isin(target_cids)]
        for r in df_app_filtered.itertuples(index=False):
            cname = club_id_to_name.get(r.player_club_id)
            meta = pid_meta.get(int(r.player_id)) if pd.notna(r.player_id) else None
            if cname and meta and meta["nationality"] and meta["name"]:
                club_key = club_id_to_key.get(r.player_club_id, "")
                pid_key = str(meta["entity_key"])
                if (
                    club_key
                    and pid_key in entity_to_clubs
                    and club_key not in entity_to_clubs[pid_key]
                ):
                    continue
                club_nat_entities[cname][meta["nationality"]][meta["entity_key"]] = meta["name"]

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
                meta = pid_meta.get(int(r.player_id)) if pd.notna(r.player_id) else None
                if meta and meta["nationality"] and meta["name"]:
                    ekey = meta["entity_key"]
                    pid_key = str(ekey)
                    p_canon = meta["name"]
                    p_nat = meta["nationality"]
                    if r.from_club_id in club_id_to_name:
                        f_key = club_id_to_key.get(r.from_club_id, "")
                        if not f_key or f_key in entity_to_clubs.get(pid_key, set()):
                            club_nat_entities[club_id_to_name[r.from_club_id]][p_nat][ekey] = (
                                p_canon
                            )
                    if r.to_club_id in club_id_to_name:
                        t_key = club_id_to_key.get(r.to_club_id, "")
                        if not t_key or t_key in entity_to_clubs.get(pid_key, set()):
                            club_nat_entities[club_id_to_name[r.to_club_id]][p_nat][ekey] = p_canon
    else:
        print(
            "Kaggle player-scores CSVs not present locally; building club pools from offline career club index."
        )
        for p in _all_players_data:
            if not isinstance(p, dict):
                continue
            pname = (p.get("Name") or "").strip()
            if not pname or re.search(r"\(\s*all\s*\)$", pname, re.I):
                continue
            nat = clean_nation_name(p.get("Nationality", ""))
            neid = normalize_entity_id(p.get("player_id"))
            if not nat or neid is None:
                continue
            clubs = entity_to_clubs.get(str(neid))
            if not clubs:
                continue
            for ck in clubs:
                cname = club_key_to_name.get(ck)
                if cname:
                    club_nat_entities[cname][nat][neid] = pname

    # 4. Load frozen pre-2026-07-01 football-datasets archive for historical transfer & career coverage
    salimt_path = resolve_football_datasets_archive_dir(default_version="2")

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
                if not pname or pd.isna(r.player_id):
                    continue
                raw_nat = str(r.citizenship) if pd.notna(r.citizenship) else ""
                resolved = _resolve_entity(r.player_id, pname, raw_nat)
                if not resolved:
                    continue
                ekey, canon_name, canon_nat = resolved
                salimt_pid_meta[int(r.player_id)] = {
                    "entity_key": ekey,
                    "name": canon_name,
                    "nationality": canon_nat,
                }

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
                if pd.isna(r.player_id):
                    continue
                pid_int = int(r.player_id)
                meta = pid_meta.get(pid_int) or salimt_pid_meta.get(pid_int)
                if not meta or not meta["nationality"] or not meta["name"]:
                    continue
                ekey = meta["entity_key"]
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
                    club_nat_entities[club_id_to_name[fid]][p_nat][ekey] = p_canon
                if tid and tid in club_id_to_name:
                    club_nat_entities[club_id_to_name[tid]][p_nat][ekey] = p_canon

    # 5. Historical careers (resolved against all_players.json by explicit crosswalk player_id)
    for h_name, d in hist_careers.items():
        resolved = _resolve_entity(
            d.get("player_id"),
            h_name,
            d.get("nationality", ""),
            legend_clubs=d.get("clubs"),
        )
        if not resolved:
            continue
        ekey, canon_name, canon_nat = resolved
        for c in d.get("clubs", []):
            clean_c = clean_club_name(c)
            if clean_c in major_club_names:
                club_nat_entities[clean_c][canon_nat][ekey] = canon_name

    # 6. Manual specific historical enrichments (resolved against all_players.json)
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
        resolved = _resolve_entity(None, s_name, s_nat)
        if not resolved:
            continue
        ekey, canon_name, canon_nat = resolved
        if s_club in major_club_names:
            club_nat_entities[s_club][canon_nat][ekey] = canon_name
        norm = normalize_name(canon_name).lower()
        player_prominence[norm] = max(player_prominence[norm], 100_000_000.0)

    # Additive post-2026-07-01 free delta club stints & active squads
    post_cutoff_clubs = get_post_cutoff_clubs_by_player(root_dir=base_dir)
    for pid_str, club_id_map in post_cutoff_clubs.items():
        resolved = _resolve_entity(pid_str, None, None)
        if not resolved:
            continue
        ekey, canon_name, canon_nat = resolved
        for cname in club_id_map.values():
            if cname in major_club_names:
                club_nat_entities[cname][canon_nat][ekey] = canon_name

    # Sort each nation's players by prominence descending while preserving exact (name, entity_id) pairs
    club_nat_sorted = {}
    club_nat_prominence = {}

    for mc in MAJOR_CLUBS:
        cname = mc["name"]
        nats = club_nat_entities.get(cname, {})
        nat_sorted = {}
        nat_prom = {}
        for nat, entity_map in nats.items():
            # Preserve exact (canonical_name, entity_id) pairs keyed by entity_id
            unique_pairs = []
            seen_eids = set()
            for ekey, canon_name in entity_map.items():
                if not canon_name:
                    continue
                norm_eid = normalize_entity_id(ekey)
                if norm_eid is None:
                    continue
                eid_key = str(norm_eid)
                if eid_key in seen_eids:
                    continue
                seen_eids.add(eid_key)
                unique_pairs.append((canon_name, norm_eid))
            plist_sorted = sorted(
                unique_pairs,
                key=lambda pair: (
                    player_prominence.get(normalize_name(pair[0]).lower(), 0),
                    str(pair[1]),
                ),
                reverse=True,
            )
            if plist_sorted:
                nat_sorted[nat] = plist_sorted
                nat_prom[nat] = player_prominence.get(normalize_name(plist_sorted[0][0]).lower(), 0)

        club_nat_sorted[cname] = nat_sorted
        club_nat_prominence[cname] = nat_prom

    print(
        f"Data loading complete! Mapped {len(club_nat_sorted)} clubs with player_id-keyed nationality isolation."
    )
    return club_nat_sorted, club_nat_prominence, player_prominence


PASSPORT_CLUB_ALIAS_OVERRIDES = {
    "leipzig": "rb leipzig",
    "e frankfurt": "eintracht frankfurt",
    "frankfurt": "eintracht frankfurt",
    "as monaco": "monaco",
    "atalanta bc": "atalanta",
    "milan": "ac milan",
    "tottenham": "tottenham hotspur",
    "fenerbahce": "fenerbahce",
    "bayer 04 leverkusen": "bayer leverkusen",
    "fc bayern munich": "bayern munich",
    "fc barcelona": "barcelona",
    "fc porto": "porto",
    "sl benfica": "benfica",
    "ss lazio": "lazio",
    "as roma": "roma",
    "ssc napoli": "napoli",
    "inter milan": "inter",
    "fc internazionale milano": "inter",
    "olympique lyonnais": "lyon",
    "olympique de marseille": "marseille",
    "losc lille": "lille",
    "afc ajax": "ajax",
    "vfl wolfsburg": "wolfsburg",
    "acf fiorentina": "fiorentina",
    "vfb stuttgart": "stuttgart",
    "fc schalke 04": "schalke",
    "schalke 04": "schalke",
    "1 fsv mainz 05": "mainz 05",
    "fsv mainz 05": "mainz 05",
}


def normalize_passport_club_key(club_name, club_alias_norm=None):
    """Normalize a club name to a canonical lowercase key for Passport FC career matching."""
    if not club_name:
        return ""
    norm = normalize_name(str(club_name).strip()).lower()
    if norm in PASSPORT_CLUB_ALIAS_OVERRIDES:
        norm = PASSPORT_CLUB_ALIAS_OVERRIDES[norm]
    if club_alias_norm and norm in club_alias_norm:
        norm = club_alias_norm[norm]
    if norm in PASSPORT_CLUB_ALIAS_OVERRIDES:
        norm = PASSPORT_CLUB_ALIAS_OVERRIDES[norm]
    return norm


def _build_offline_career_club_index(base_dir):
    cfg = load_aliases_config(base_dir)
    club_alias_map = get_club_alias_map(cfg)
    club_alias_norm = {
        normalize_name(k).lower(): normalize_name(v).lower() for k, v in club_alias_map.items()
    }
    shared_idx = load_cached_career_club_index(base_dir)
    shared_entity_clubs = shared_idx["entity_to_clubs"]
    shared_club_to_entities = shared_idx["club_to_entities"]

    entity_to_clubs = {}
    club_key_cache = {
        club: normalize_passport_club_key(club, club_alias_norm) for club in shared_club_to_entities
    }
    cache_getitem = club_key_cache.__getitem__
    has_empty = any(not v for v in club_key_cache.values())

    gc_was_enabled = gc.isenabled()
    if gc_was_enabled:
        gc.disable()
    try:
        for pid_key, clubs in shared_entity_clubs.items():
            if not clubs:
                continue
            if has_empty:
                mapped = frozenset(filter(None, map(cache_getitem, clubs)))
            else:
                mapped = frozenset(map(cache_getitem, clubs))
            if mapped:
                entity_to_clubs[pid_key] = mapped
    finally:
        if gc_was_enabled:
            gc.enable()

    return MappingProxyType(entity_to_clubs), MappingProxyType(club_alias_norm)


def load_offline_career_club_index(base_dir=None):
    """
    Build and cache a read-only offline {str(player_id): frozenset(canonical_club_keys)}
    index from .player_career_db.pkl, historical_careers.json, and
    data/player_career_stats_summary.json.
    Returns (entity_to_clubs, club_alias_norm).
    """
    if base_dir is None:
        base_dir = os.path.dirname(os.path.abspath(__file__))
    return load_cached_passport_career_club_index(
        base_dir=base_dir,
        builder=_build_offline_career_club_index,
    )


def _dedupe_player_entries_by_id(entries):
    """
    Accept a list of (canonical_name, player_id) tuples (or plain name strings)
    and return (valid_players, valid_player_ids, sample_players) with strict index alignment.
    Deduplicates by player_id so legitimate same-club homonyms remain distinct.
    """
    valid_players = []
    valid_player_ids = []
    seen_pids = set()
    seen_names = set()

    for entry in entries or ():
        if isinstance(entry, (tuple, list)) and len(entry) >= 2:
            name, raw_pid = str(entry[0] or "").strip(), entry[1]
            norm_pid = normalize_entity_id(raw_pid)
            if not name or norm_pid is None:
                continue
            pid_key = str(norm_pid)
            if pid_key in seen_pids:
                continue
            seen_pids.add(pid_key)
            valid_players.append(name)
            valid_player_ids.append(norm_pid)
        else:
            name = str(entry or "").strip()
            if not name:
                continue
            nkey = normalize_name(name).lower()
            if nkey in seen_names:
                continue
            seen_names.add(nkey)
            valid_players.append(name)

    sample_players = []
    seen_samples = set()
    for name in valid_players:
        nkey = normalize_name(name).lower()
        if nkey not in seen_samples:
            seen_samples.add(nkey)
            sample_players.append(name)
        if len(sample_players) >= 3:
            break

    return valid_players, valid_player_ids, sample_players


def _read_existing_passport_prefix(csv_path, preserve_max_day=180):
    return read_existing_csv_prefix_df(csv_path, preserve_max_day=preserve_max_day)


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
        with open(ap_path, encoding="utf-8") as f_ap:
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
                n: [
                    p
                    for p in pl
                    if normalize_name(p[0] if isinstance(p, (tuple, list)) else p).lower()
                    in all_players_norm
                ]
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
            # Fallback if strict ladder bounds cannot be satisfied (e.g. tight-pool club)
            if u_cands:
                u_nat, _u_cnt, u_players, _u_prom = u_cands[0]
            else:
                smallest = min(nats.items(), key=lambda kv: (len(kv[1]), nat_counts[kv[0]]))
                u_nat, u_players = smallest
            h_cands_fb = sorted(
                (n for n in nats.items() if n[0] != u_nat and len(n[1]) > len(u_players)),
                key=lambda kv: (len(kv[1]), nat_counts[kv[0]], -proms.get(kv[0], 0)),
            )
            h_pick = h_cands_fb[0] if h_cands_fb else (u_nat, u_players)
            m_cands_fb = sorted(
                (
                    n
                    for n in nats.items()
                    if n[0] not in (u_nat, h_pick[0]) and len(n[1]) > len(h_pick[1])
                ),
                key=lambda kv: (len(kv[1]), nat_counts[kv[0]], -proms.get(kv[0], 0)),
            )
            m_pick = m_cands_fb[0] if m_cands_fb else h_pick
            e_cands_fb = sorted(
                (
                    n
                    for n in nats.items()
                    if n[0] not in (u_nat, h_pick[0], m_pick[0]) and len(n[1]) > len(m_pick[1])
                ),
                key=lambda kv: (-len(kv[1]), nat_counts[kv[0]], -proms.get(kv[0], 0)),
            )
            e_pick = e_cands_fb[0] if e_cands_fb else m_pick

            combo = (e_pick[0], m_pick[0], h_pick[0], u_nat)
            used_combos[chosen_club].add(combo)
            used_unicorns[chosen_club].add(u_nat)
            for n in combo:
                used_nats[chosen_club][n] += 1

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
                            "nationality": u_nat,
                            "count": len(u_players),
                            "players": u_players,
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
            canon_players, canon_ids, samples = _dedupe_player_entries_by_id(s["players"])

            row_dict = {
                "game_day": day,
                "club": club,
                "step_number": s["step"],
                "total_steps": 4,
                "difficulty": s["difficulty"],
                "nationality": s["nationality"],
                "pool_size": len(canon_players),
                "sample_players": json.dumps(samples, ensure_ascii=False),
                "valid_players": json.dumps(canon_players, ensure_ascii=False),
                "valid_player_ids": json.dumps(canon_ids, ensure_ascii=False),
            }
            csv_rows.append(row_dict)

    df_new = pd.DataFrame(csv_rows)
    if existing_max_day > 0:
        with open(out_csv, "w", encoding="utf-8", newline="") as f_out:
            f_out.write(raw_prefix)
            if not df_new.empty:
                cols_to_write = [c for c in existing_cols if c in df_new.columns]
                f_out.write(df_new[cols_to_write].to_csv(index=False, header=False))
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
    for _idx, row in df.iterrows():
        cname = row["club"]
        nat = row["nationality"]
        matching = list(club_nat_players.get(cname, {}).get(nat, []))
        canon_players, canon_ids, samples = _dedupe_player_entries_by_id(matching)
        if canon_players:
            paired = sorted(
                zip(canon_players, canon_ids)
                if len(canon_ids) == len(canon_players)
                else [(p, None) for p in canon_players],
                key=lambda pair: player_prominence.get(normalize_name(pair[0]).lower(), 0),
                reverse=True,
            )
            sorted_players = [p[0] for p in paired]
            sorted_ids = [p[1] for p in paired if p[1] is not None]
            valid_json = json.dumps(sorted_players, ensure_ascii=False)
            valid_ids_json = json.dumps(sorted_ids, ensure_ascii=False)
            sample_json = json.dumps(
                deduplicate_canonical_names(sorted_players)[:3], ensure_ascii=False
            )
            pool_sz = len(sorted_players)
        else:
            valid_json = row["valid_players"]
            valid_ids_json = row.get("valid_player_ids", "[]")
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
                "valid_player_ids": valid_ids_json,
            }
        )
    df_out = pd.DataFrame(updated_rows)
    df_out.to_csv(out_csv, index=False, encoding="utf-8")
    print(
        f"Successfully enriched {len(df_out)} steps across {len(df_out['game_day'].unique())} puzzles in-place!"
    )
    return df_out


def backfill_valid_player_ids(out_csv=None, base_dir=None):
    """
    Deterministic offline backfill that populates canonical `valid_player_ids` for all existing
    rows of daily_passport_fc_games.csv using .player_career_db.pkl, historical_careers.json,
    data/player_career_stats_summary.json, and all_players.json.

    Disambiguates every (club, nationality, name) entry by verified club membership, preserving
    multiple IDs only when distinct same-name players actually played for the same club, and
    preserving schedule stability (game_day, club, step_number, difficulty, nationality unchanged).
    """
    csv.field_size_limit(sys.maxsize)
    if base_dir is None:
        base_dir = os.path.dirname(os.path.abspath(__file__))
    if out_csv is None:
        out_csv = os.path.join(base_dir, "daily_passport_fc_games.csv")
    if not os.path.exists(out_csv):
        return None

    (
        all_players_data,
        _ap_by_pid,
        _by_norm_nat,
        _exact_name_nats,
        player_prominence,
    ) = _load_canonical_all_players_index(base_dir)

    entity_to_clubs, club_alias_norm = load_offline_career_club_index(base_dir)

    # Index all catalog candidates per (norm_name, canonical_nat), keeping all distinct player_ids
    candidates_by_norm_nat = defaultdict(list)
    seen_cand_keys = set()
    for p in all_players_data:
        pname = (p.get("Name") or "").strip()
        if not pname or re.search(r"\(\s*all\s*\)$", pname, re.I):
            continue
        nat = clean_nation_name(p.get("Nationality", ""))
        pid = normalize_entity_id(p.get("player_id"))
        if not nat or pid is None:
            continue
        mv = float(p.get("MarketValue") or 0.0)
        rec = (pid, pname, mv)
        names_to_index = [pname] + [a for a in (p.get("Aliases") or []) if a]
        for raw_n in names_to_index:
            nk = (normalize_name(raw_n).lower(), nat)
            dedupe_key = (nk, str(pid))
            if nk[0] and dedupe_key not in seen_cand_keys:
                seen_cand_keys.add(dedupe_key)
                candidates_by_norm_nat[nk].append(rec)

    with open(out_csv, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = list(reader.fieldnames or [])
        rows = list(reader)

    if "valid_player_ids" not in fieldnames:
        fieldnames.append("valid_player_ids")

    club_verified_count = 0
    unique_fallback_count = 0
    multi_same_club_count = 0
    dropped_unverified_homonyms = 0
    dropped_unverified_indexed = 0

    for row in rows:
        club = (row.get("club") or "").strip()
        club_key = normalize_passport_club_key(club, club_alias_norm)
        nat = clean_nation_name(row.get("nationality", ""))
        vp = json.loads(row.get("valid_players") or "[]")

        resolved_pairs = []
        seen_pids = set()

        for raw_name in vp:
            norm = normalize_name(raw_name).lower()
            cands = candidates_by_norm_nat.get((norm, nat), [])
            if not cands:
                continue

            club_matched = [
                rec
                for rec in cands
                if club_key and club_key in entity_to_clubs.get(str(rec[0]), set())
            ]
            if club_matched:
                club_verified_count += 1
                if len(club_matched) > 1:
                    multi_same_club_count += 1
                chosen = club_matched
            elif len(cands) == 1:
                if club_key and str(cands[0][0]) in entity_to_clubs:
                    dropped_unverified_indexed += 1
                    continue
                unique_fallback_count += 1
                chosen = cands
            else:
                # Multiple same-nationality homonyms exist in catalog and none are verified for this club.
                # Drop rather than injecting phantom homonym IDs.
                dropped_unverified_homonyms += 1
                continue

            for pid, canon_name, mv in chosen:
                pid_key = str(pid)
                if pid_key not in seen_pids:
                    seen_pids.add(pid_key)
                    prom = max(mv, player_prominence.get(normalize_name(canon_name).lower(), 0.0))
                    resolved_pairs.append((canon_name, pid, prom))

        resolved_pairs.sort(key=lambda item: (item[2], str(item[1])), reverse=True)
        new_vp = [item[0] for item in resolved_pairs]
        new_vids = [item[1] for item in resolved_pairs]
        new_sp = []
        seen_sp = set()
        for name in new_vp:
            nk = normalize_name(name).lower()
            if nk not in seen_sp:
                seen_sp.add(nk)
                new_sp.append(name)
            if len(new_sp) >= 3:
                break

        row["valid_players"] = json.dumps(new_vp, ensure_ascii=False)
        row["valid_player_ids"] = json.dumps(new_vids, ensure_ascii=False)
        row["sample_players"] = json.dumps(new_sp, ensure_ascii=False)
        row["pool_size"] = str(len(new_vp))

    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    print(
        f"Backfilled valid_player_ids for {len(rows)} rows in {out_csv} "
        f"(club_verified={club_verified_count}, unique_catalog={unique_fallback_count}, "
        f"same_club_homonyms={multi_same_club_count}, "
        f"dropped_unverified_homonyms={dropped_unverified_homonyms}, "
        f"dropped_unverified_indexed={dropped_unverified_indexed})"
    )
    return rows


def canonicalize_existing_puzzles(out_csv=None, base_dir=None):
    """Canonicalize player names, enforce nationality parity, and synchronize valid_player_ids in daily_passport_fc_games.csv offline."""
    csv.field_size_limit(sys.maxsize)
    if base_dir is None:
        base_dir = os.path.dirname(os.path.abspath(__file__))
    if out_csv is None:
        out_csv = os.path.join(base_dir, "daily_passport_fc_games.csv")
    if not os.path.exists(out_csv):
        return None

    (
        all_players_data,
        ap_by_pid,
        by_norm_nat,
        exact_name_nats,
        player_prominence,
    ) = _load_canonical_all_players_index(base_dir)

    resolver = get_canonical_player_resolver(root_dir=base_dir)
    entity_to_clubs, club_alias_norm = load_offline_career_club_index(base_dir)

    candidates_by_norm_nat = defaultdict(list)
    seen_cand_keys = set()
    for p in all_players_data:
        pname = (p.get("Name") or "").strip()
        if not pname or re.search(r"\(\s*all\s*\)$", pname, re.I):
            continue
        nat = clean_nation_name(p.get("Nationality", ""))
        pid = normalize_entity_id(p.get("player_id"))
        if not nat or pid is None:
            continue
        mv = float(p.get("MarketValue") or 0.0)
        rec = (pid, pname, mv)
        for raw_n in [pname] + [a for a in (p.get("Aliases") or []) if a]:
            nk = (normalize_name(raw_n).lower(), nat)
            dedupe_key = (nk, str(pid))
            if nk[0] and dedupe_key not in seen_cand_keys:
                seen_cand_keys.add(dedupe_key)
                candidates_by_norm_nat[nk].append(rec)

    def _is_club_allowed(pid, club_key):
        if not club_key:
            return True
        pid_key = str(pid)
        if pid_key in entity_to_clubs:
            return club_key in entity_to_clubs[pid_key]
        return True

    def _resolve_for_nationality_and_club(name, nat, club_key, existing_pid=None):
        if not name or not nat:
            return []
        norm_existing_pid = normalize_entity_id(existing_pid)
        if norm_existing_pid is not None:
            rec = resolver.get_record_by_id(norm_existing_pid)
            if (
                rec
                and clean_nation_name(rec.get("Nationality", "")) == nat
                and _is_club_allowed(norm_existing_pid, club_key)
            ):
                canon = resolver.canonical_name_for_id(norm_existing_pid) or rec.get("Name") or name
                return [(norm_existing_pid, canon)]

        cands = candidates_by_norm_nat.get((normalize_name(name).lower(), nat), [])
        if cands:
            if club_key:
                club_matched = [
                    (pid, cname)
                    for pid, cname, _mv in cands
                    if club_key in entity_to_clubs.get(str(pid), set())
                ]
                if club_matched:
                    return club_matched
                if len(cands) == 1 and str(cands[0][0]) not in entity_to_clubs:
                    return [(cands[0][0], cands[0][1])]
                return []
            return [(cands[0][0], cands[0][1])]

        pid = resolver.resolve_player_id(name=name, nationality=nat)
        if pid is not None:
            rec = resolver.get_record_by_id(pid)
            norm_pid = normalize_entity_id(pid)
            if (
                rec
                and norm_pid is not None
                and clean_nation_name(rec.get("Nationality", "")) == nat
                and _is_club_allowed(norm_pid, club_key)
            ):
                return [(norm_pid, resolver.canonical_name_for_id(pid) or name)]
        if name in exact_name_nats and nat in exact_name_nats[name]:
            nk = (normalize_name(name).lower(), nat)
            rec = by_norm_nat.get(nk)
            if rec and rec.get("player_id") is not None:
                norm_pid = normalize_entity_id(rec["player_id"])
                if norm_pid is not None and _is_club_allowed(norm_pid, club_key):
                    return [(norm_pid, name)]
        nk = (normalize_name(name).lower(), nat)
        if nk in by_norm_nat:
            rec = by_norm_nat[nk]
            if rec.get("player_id") is not None:
                norm_pid = normalize_entity_id(rec["player_id"])
                if norm_pid is not None and _is_club_allowed(norm_pid, club_key):
                    return [(norm_pid, rec["name"])]
        return []

    with open(out_csv, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = list(reader.fieldnames or [])
        rows = list(reader)

    if "valid_player_ids" not in fieldnames:
        fieldnames.append("valid_player_ids")

    replaced = 0
    removed = 0
    for row in rows:
        nat = clean_nation_name(row.get("nationality", ""))
        row["nationality"] = nat
        club_key = normalize_passport_club_key(row.get("club", ""), club_alias_norm)
        vp = json.loads(row["valid_players"])
        raw_vids = json.loads(row.get("valid_player_ids") or "[]")
        has_aligned_ids = isinstance(raw_vids, list) and len(raw_vids) == len(vp)

        resolved_pairs = []
        seen_pids = set()
        for idx, x in enumerate(vp):
            existing_pid = raw_vids[idx] if has_aligned_ids else None
            matches = _resolve_for_nationality_and_club(x, nat, club_key, existing_pid=existing_pid)
            if not matches:
                removed += 1
                continue
            for pid, rx in matches:
                if rx != x:
                    replaced += 1
                pid_key = str(pid)
                if pid_key not in seen_pids:
                    seen_pids.add(pid_key)
                    prom = player_prominence.get(normalize_name(rx).lower(), 0)
                    if isinstance(pid, int) and pid in ap_by_pid:
                        prom = max(prom, ap_by_pid[pid].get("mv", 0))
                    resolved_pairs.append((rx, pid, prom))

        resolved_pairs.sort(key=lambda item: (item[2], str(item[1])), reverse=True)
        new_vp = [item[0] for item in resolved_pairs]
        new_vids = [item[1] for item in resolved_pairs]
        new_sp = []
        seen_sp = set()
        for sx in new_vp:
            sk = normalize_name(sx).lower()
            if sk not in seen_sp:
                seen_sp.add(sk)
                new_sp.append(sx)
            if len(new_sp) >= 3:
                break
        row["valid_players"] = json.dumps(new_vp, ensure_ascii=False)
        row["valid_player_ids"] = json.dumps(new_vids, ensure_ascii=False)
        row["sample_players"] = json.dumps(new_sp, ensure_ascii=False)
        row["pool_size"] = str(len(new_vp))

    with open(out_csv, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    print(
        f"Canonicalized {replaced} entries and removed {removed} nationality/homonym contradictions in {out_csv}"
    )
    return rows


def seed_conmebol_passport_puzzles(
    csv_path=None,
    base_dir=None,
    preserve_max_day=180,
    freeze_before="2027-01-01",
    puzzles_per_club=2,
):
    """Seed verified CONMEBOL club grids into unscheduled future rows of
    daily_passport_fc_games.csv using the offline career-club index."""
    from scripts.csv_prefix_utils import read_existing_csv_prefix
    from scripts.sync_fixtures_calendar import SOUTH_AMERICAN_TOP_TEAMS, normalize_club_name

    root = base_dir or os.path.dirname(os.path.abspath(__file__))
    out_csv = csv_path or os.path.join(root, "daily_passport_fc_games.csv")
    ledger_file = os.path.join(root, "data", "puzzle_schedule_ledger.json")

    published_ids = set(range(1, preserve_max_day + 1))
    if os.path.exists(ledger_file):
        with open(ledger_file, encoding="utf-8") as f:
            ledger = json.load(f)
        for d_str, entry in ledger.items():
            if d_str <= str(freeze_before):
                pid = (entry.get("puzzles") or {}).get("passport_fc")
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
    club_day_counts = defaultdict(int)
    for row in all_rows:
        gday = int(float(row["game_day"]))
        by_day[gday].append(row)
    for gday, drows in by_day.items():
        if drows:
            club_day_counts[normalize_name(normalize_club_name(drows[0].get("club", "")))] += 1

    target_clubs = sorted({normalize_club_name(c) for c in SOUTH_AMERICAN_TOP_TEAMS})
    missing_counts = {
        c: max(0, puzzles_per_club - club_day_counts.get(normalize_name(c), 0))
        for c in target_clubs
    }
    needed_clubs = [(c, n) for c, n in missing_counts.items() if n > 0]
    if not needed_clubs:
        print("✅ All 17 CONMEBOL clubs already have Passport FC grids.")
        return []

    entity_to_clubs, club_alias_norm = load_offline_career_club_index(base_dir=root)
    with open(os.path.join(root, "all_players.json"), encoding="utf-8") as f:
        raw_players = filter_and_canonicalize_players(json.load(f), load_aliases_config())

    # Build {club_key: {nat: [(mv, name, pid), ...]}}
    target_key_to_name = {normalize_passport_club_key(c, club_alias_norm): c for c in target_clubs}
    club_nat_entries = defaultdict(lambda: defaultdict(list))
    seen_club_pid = defaultdict(set)
    for p in raw_players:
        pname = (p.get("Name") or "").strip()
        nat = clean_nation_name(p.get("Nationality") or "")
        pid = normalize_entity_id(p.get("player_id"))
        if not pname or not nat or pid is None:
            continue
        pid_key = str(pid)
        clubs = entity_to_clubs.get(pid_key)
        if not clubs:
            continue
        mv = float(p.get("peak_market_value") or p.get("MarketValue") or 0.0)
        for ck in clubs:
            cname = target_key_to_name.get(ck)
            if cname and pid_key not in seen_club_pid[cname]:
                seen_club_pid[cname].add(pid_key)
                club_nat_entries[cname][nat].append((mv, pname, pid))

    # Build new 4-step puzzles for each needed club
    new_puzzles = []
    difficulties = ["Easy", "Medium", "Hard", "Legendary"]
    known_brazilian_homonyms = {
        "kaká",
        "kaka",
        "robinho",
        "fabinho",
        "roberto carlos",
        "ronaldinho",
        "rivaldo",
    }
    known_portuguese_homonyms = {
        "pepe",
        "luís figo",
        "luis figo",
        "ricardo carvalho",
        "fábio coentrão",
        "fabio coentrao",
    }
    for club, count_needed in needed_clubs:
        nat_map = club_nat_entries.get(club, {})
        # Rank nationalities by pool size & star power; require >= 1 verified player
        ranked_nats = []
        for nat, entries in nat_map.items():
            entries_sorted = sorted(entries, key=lambda x: (-x[0], x[1]))
            valid_players, valid_ids, sample_players = _dedupe_player_entries_by_id(
                [(nm, pid) for _, nm, pid in entries_sorted]
            )
            if not valid_players:
                continue
            valid_lower = {p.lower() for p in valid_players}
            if nat != "Brazil" and (valid_lower & known_brazilian_homonyms):
                continue
            if nat != "Portugal" and (valid_lower & known_portuguese_homonyms):
                continue
            top_mv = entries_sorted[0][0]
            ranked_nats.append(
                (len(valid_players), top_mv, nat, valid_players, valid_ids, sample_players)
            )
        ranked_nats.sort(key=lambda x: (-x[0], -x[1], x[2]))
        if len(ranked_nats) < 4:
            raise RuntimeError(
                f"Not enough distinct nationalities ({len(ranked_nats)}) for CONMEBOL club '{club}'"
            )

        # Exclude oversized domestic-nationality pools (> 80 players) when at least 4
        # distinct foreign nationalities are available so each club grid stays compact
        # (keeping league-pack chunks well under the 16 KiB gzip ceiling) and challenging.
        compact_nats = [item for item in ranked_nats if item[0] <= 80]
        pool = compact_nats if len(compact_nats) >= 4 else ranked_nats

        for p_idx in range(count_needed):
            # Pick 4 distinct nationalities spanning easy -> hard, varying across p_idx
            if p_idx == 0:
                idxs = [0, min(1, len(pool) - 1), min(3, len(pool) - 1), min(6, len(pool) - 1)]
            else:
                idxs = [
                    min(1, len(pool) - 1),
                    min(2, len(pool) - 1),
                    min(4, len(pool) - 1),
                    min(7, len(pool) - 1),
                ]
            chosen = []
            used_n = set()
            for ix in idxs:
                item = pool[ix]
                if item[2] not in used_n:
                    chosen.append(item)
                    used_n.add(item[2])
            for item in pool:
                if len(chosen) >= 4:
                    break
                if item[2] not in used_n:
                    chosen.append(item)
                    used_n.add(item[2])
            chosen.sort(key=lambda x: (-x[0], -x[1], x[2]))
            new_puzzles.append((club, chosen[:4]))

    # Pick unscheduled future game_days (> existing_max_day, not in published_ids)
    # Swap non-fixture clubs whose ALL rows are unscheduled 1-for-1 so unique club count
    # stays at 90 and no European or CONMEBOL fixture club loses any Passport FC grids.
    from scripts.sync_fixtures_calendar import TOP_TEAMS

    top_teams_norm = {
        normalize_name(normalize_club_name(c)) for c in (TOP_TEAMS | SOUTH_AMERICAN_TOP_TEAMS)
    }
    fixtures_file = os.path.join(root, "data", "fixtures_calendar.json")
    if os.path.exists(fixtures_file):
        with open(fixtures_file, encoding="utf-8") as f:
            cal_data = json.load(f)
        cal_list = cal_data if isinstance(cal_data, list) else []
        for fx in cal_list:
            if isinstance(fx, dict) and str(fx.get("date", "")) >= str(freeze_before):
                for fld in ("home_club", "away_club"):
                    val = fx.get(fld)
                    if val:
                        top_teams_norm.add(normalize_name(normalize_club_name(val)))
    club_all_days = defaultdict(list)
    club_raw_names = {}
    for gday, drows in sorted(by_day.items()):
        raw_c = drows[0].get("club", "")
        c_norm = normalize_name(normalize_club_name(raw_c))
        club_all_days[c_norm].append(gday)
        club_raw_names[c_norm] = raw_c

    swappable_clubs = []
    for c_norm, days_list in sorted(club_all_days.items()):
        if c_norm in top_teams_norm:
            continue
        # Preserve clubs containing internal abbreviation periods (e.g. R. Strasbourg)
        if "." in club_raw_names.get(c_norm, ""):
            continue
        if all(d > existing_max_day and d not in published_ids for d in days_list):
            swappable_clubs.append((len(days_list), min(days_list), c_norm, sorted(days_list)))
    swappable_clubs.sort()

    selected_days = []
    for _, _, _, days_list in swappable_clubs:
        if len(selected_days) >= len(new_puzzles):
            break
        for gday in days_list:
            if len(selected_days) < len(new_puzzles):
                selected_days.append(gday)

    if len(selected_days) < len(new_puzzles):
        raise RuntimeError(
            f"Not enough replaceable unscheduled Passport FC days ({len(selected_days)}) "
            f"for {len(new_puzzles)} CONMEBOL puzzles"
        )

    replaced_summary = []
    for (club, steps), gday in zip(new_puzzles, selected_days):
        new_day_rows = []
        for step_idx, (pool_sz, _, nat, valid_players, valid_ids, sample_players) in enumerate(
            steps, start=1
        ):
            new_day_rows.append(
                {
                    "game_day": str(gday),
                    "club": club,
                    "step_number": str(step_idx),
                    "total_steps": "4",
                    "difficulty": difficulties[step_idx - 1],
                    "nationality": nat,
                    "pool_size": str(len(valid_players)),
                    "sample_players": json.dumps(sample_players, ensure_ascii=False),
                    "valid_players": json.dumps(valid_players, ensure_ascii=False),
                    "valid_player_ids": json.dumps(valid_ids, ensure_ascii=False),
                }
            )
        by_day[gday] = new_day_rows
        replaced_summary.append((gday, club, [s[2] for s in steps]))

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

    print(f"✅ Seeded {len(replaced_summary)} CONMEBOL Passport FC grids into {out_csv}:")
    for gday, club, nats in replaced_summary[:10]:
        print(f"  Day {gday} ({club}): {nats}")
    if len(replaced_summary) > 10:
        print(f"  ... and {len(replaced_summary) - 10} more.")
    return replaced_summary


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Passport FC Dataset Builder & Enricher")
    parser.add_argument(
        "--seed-conmebol",
        action="store_true",
        help="Seed verified CONMEBOL club grids into unscheduled future rows of daily_passport_fc_games.csv offline",
    )
    parser.add_argument(
        "--freeze-before",
        type=str,
        default="2027-01-01",
        help="Preserve puzzle IDs published on or before YYYY-MM-DD when seeding (default: 2027-01-01)",
    )
    parser.add_argument(
        "--backfill-valid-player-ids",
        action="store_true",
        help="Deterministically backfill club-verified valid_player_ids for daily_passport_fc_games.csv offline",
    )
    parser.add_argument(
        "--canonicalize-existing",
        action="store_true",
        help="Canonicalize alias-only player names and valid_player_ids in daily_passport_fc_games.csv offline",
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

    if args.seed_conmebol:
        seed_conmebol_passport_puzzles(
            preserve_max_day=args.preserve_days,
            freeze_before=args.freeze_before,
        )
        return

    if args.backfill_valid_player_ids:
        backfill_valid_player_ids()
        return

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

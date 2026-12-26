#!/usr/bin/env python3
"""
scripts/build_league_membership_index.py — Build ID-keyed league membership index
=================================================================================
Generates a compact, versioned `data/league_membership_index.json` mapping
Transfermarkt `competition_id` values (`SA1`, `MLS1`, `GB1`, `ES1`, `L1`, `IT1`, `FR1`, `CL`)
to verified numeric Transfermarkt `club_id` sets and `player_id` sets using the free
local Kaggle datasets (`davidcariboo/player-scores` and `xfkzujqjvx97n/football-datasets`).

Usage:
    python3 scripts/build_league_membership_index.py
"""

from __future__ import annotations

import csv
import json
import os
import sys
from collections import defaultdict

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.alias_utils import (
    canonical_club_name,
    canonicalize_club_key,
    get_club_alias_map,
    is_placeholder_or_punctuation_club_name,
    is_youth_or_reserve_club_name,
    load_aliases_config,
    normalize_search_text,
    build_normalized_club_alias_map,
)
from scripts.kaggle_cache import resolve_kaggle_dataset_dir

OUTPUT_PATH = os.path.join(PROJECT_ROOT, "data", "league_membership_index.json")

TARGET_COMPETITIONS: dict[str, str] = {
    "GB1": "Premier League",
    "ES1": "La Liga",
    "L1": "Bundesliga",
    "IT1": "Serie A",
    "FR1": "Ligue 1",
    "MLS1": "MLS",
    "SA1": "Saudi Pro League",
    "CL": "UEFA Champions League",
    "EL": "UEFA Europa League",
}

EUROPEAN_TOP5_COMPETITIONS: set[str] = {"GB1", "ES1", "L1", "IT1", "FR1"}

# Verified historical / relegated Transfermarkt club IDs not listed in current-season
# clubs.csv for SA1 and MLS1 (strictly disambiguated by numeric Transfermarkt ID).
HISTORICAL_COMPETITION_CLUB_IDS: dict[str, set[int]] = {
    "SA1": {
        40039,  # Abha Club
        55544,  # Al-Adalah FC
        28597,  # Al-Batin FC
        28848,  # Al-Faisaly FC (Saudi Arabia, NOT 13592 Jordan)
        37372,  # Al-Shoulla FC
        40079,  # Al-Tai FC
    },
    "MLS1": {
        6642,  # Chivas USA (defunct MLS club)
        1145,  # Miami Fusion (MLS 1998-2002, NOT 50175 NPSL)
    },
}

HISTORICAL_COMPETITION_CLUB_NAMES: dict[int, str] = {
    40039: "Abha Club",
    55544: "Al-Adalah FC",
    28597: "Al-Batin FC",
    28848: "Al-Faisaly FC",
    37372: "Al-Shoulla FC",
    40079: "Al-Tai FC",
    6642: "Chivas USA",
    1145: "Miami Fusion",
}

# Competitions whose full-history player membership is derived from verified club transfers
# (appearances.csv only covers European competitions from 2012/13 onward).
TRANSFER_DERIVED_COMPETITIONS: set[str] = {"SA1", "MLS1"}

# First season covered by davidcariboo appearances.csv for European top-5 leagues.
APPEARANCES_COVERAGE_START_SEASON: int = 2012

# Verified pre-2012 top-flight European clubs eligible for pre-2012 transfer-derived
# league credit. Excludes clubs that spent the pre-2012 era in lower divisions
# (e.g., RB Leipzig, Union Berlin, Bournemouth, Brentford, Girona, Sassuolo, Monza,
# Clermont, Paris FC) to prevent relegated/lower-division false positives.
VERIFIED_PRE_2012_TOP_FLIGHT_CLUB_IDS: dict[str, set[int]] = {
    "GB1": {
        11,  # Arsenal
        29,  # Everton
        31,  # Liverpool
        148,  # Tottenham
        180,  # Southampton
        281,  # Manchester City
        289,  # Sunderland
        379,  # West Ham United
        399,  # Leeds United
        405,  # Aston Villa
        512,  # Stoke City
        631,  # Chelsea
        641,  # Middlesbrough
        762,  # Newcastle United
        931,  # Fulham
        984,  # West Bromwich Albion
        985,  # Manchester United
        1071,  # Wigan Athletic
    },
    "ES1": {
        13,  # Atletico Madrid
        131,  # Barcelona
        142,  # Real Zaragoza
        150,  # Real Betis
        237,  # RCD Mallorca
        331,  # Osasuna
        368,  # Sevilla
        418,  # Real Madrid
        621,  # Athletic Club
        681,  # Real Sociedad
        714,  # Espanyol
        897,  # Deportivo de La Coruna
        940,  # Celta Vigo
        1049,  # Valencia
        1050,  # Villarreal
        1084,  # Malaga
        3709,  # Getafe
    },
    "L1": {
        3,  # 1.FC Koln
        15,  # Bayer Leverkusen
        16,  # Borussia Dortmund
        18,  # Borussia Monchengladbach
        24,  # Eintracht Frankfurt
        27,  # Bayern Munich
        33,  # FC Schalke 04
        39,  # 1.FSV Mainz 05
        41,  # Hamburger SV
        42,  # Hannover 96
        44,  # Hertha Berlin
        60,  # SC Freiburg
        79,  # VfB Stuttgart
        80,  # VfL Bochum
        82,  # VfL Wolfsburg
        86,  # Werder Bremen
        533,  # TSG Hoffenheim
    },
    "IT1": {
        5,  # AC Milan
        12,  # AS Roma
        46,  # Inter Milan
        130,  # Parma
        252,  # Genoa
        398,  # Lazio
        410,  # Udinese
        416,  # Torino
        430,  # Fiorentina
        458,  # Palermo
        506,  # Juventus
        800,  # Atalanta
        862,  # Chievo Verona
        1025,  # Bologna
        1038,  # Sampdoria
        1390,  # Cagliari
        6195,  # Napoli
    },
    "FR1": {
        40,  # Girondins de Bordeaux
        162,  # AS Monaco
        244,  # Olympique de Marseille
        273,  # Stade Rennais
        290,  # AJ Auxerre
        347,  # FC Metz
        415,  # Toulouse
        417,  # OGC Nice
        583,  # Paris Saint-Germain
        595,  # SC Bastia
        618,  # AS Saint-Etienne
        667,  # RC Strasbourg
        750,  # FC Sochaux
        826,  # RC Lens
        969,  # Montpellier HSC
        995,  # FC Nantes
        1041,  # Olympique Lyonnais
        1082,  # LOSC Lille
        1158,  # FC Lorient
        1159,  # AS Nancy
    },
}

# Specific pre-2012 seasons in which otherwise top-flight clubs competed in a lower division.
EXCLUDED_PRE_2012_RELEGATED_SEASONS: dict[int, set[int]] = {
    13: {2000, 2001},  # Atletico Madrid (Segunda Division)
    162: {2011},  # AS Monaco (Ligue 2)
    399: set(range(2004, 2012)),  # Leeds United (Championship / League One)
    506: {2006},  # Juventus (Serie B)
    762: {2009},  # Newcastle United (Championship)
}

# Bare homonym club names that must never be matched by name alone.
BARE_HOMONYM_CLUB_NORMS: frozenset[str] = frozenset(
    {
        "al ahli",
        "al faisaly",
        "al ittihad",
        "america",
        "dinamo",
        "dynamo",
        "independiente",
        "libertad",
        "miami",
        "nacional",
        "olympique",
        "racing",
        "real",
        "santa fe",
        "sporting",
    }
)


def _parse_transfer_season_year(season_raw: str, date_raw: str = "") -> int | None:
    """Parse the starting calendar year of a Transfermarkt season string (e.g. '09/10' -> 2009)."""
    s = (season_raw or "").strip()
    if "/" in s:
        head = s.split("/", 1)[0].strip()
        if head.isdigit():
            val = int(head)
            if len(head) == 4:
                return val
            if len(head) == 2:
                return (2000 + val) if val <= 29 else (1900 + val)
    elif len(s) == 4 and s.isdigit():
        return int(s)

    d = (date_raw or "").strip()
    if len(d) >= 4 and d[:4].isdigit():
        year = int(d[:4])
        # Transfers in Jan-Jun belong to the season that started the previous year
        if len(d) >= 7 and d[5:7].isdigit() and int(d[5:7]) <= 6:
            return year - 1
        return year
    return None


def _is_verified_pre_2012_eu_club_season(
    comp: str,
    club_id: int,
    season_year: int | None,
    *,
    is_from_club: bool,
) -> bool:
    """Return True if a transfer-derived European club stint is verified pre-2012 top-flight."""
    if comp not in EUROPEAN_TOP5_COMPETITIONS:
        return False
    if club_id not in VERIFIED_PRE_2012_TOP_FLIGHT_CLUB_IDS.get(comp, set()):
        return False
    if season_year is None:
        return False
    # For 'from_club_id', the player competed at that club in the prior season (season_year - 1).
    effective_season = (season_year - 1) if is_from_club else season_year
    if effective_season >= APPEARANCES_COVERAGE_START_SEASON:
        return False
    if effective_season in EXCLUDED_PRE_2012_RELEGATED_SEASONS.get(club_id, set()):
        return False
    return True


def _build_canonical_club_name_maps(
    root_dir: str = PROJECT_ROOT,
) -> tuple[dict[str, int], dict[str, int], dict[str, str], dict[str, str]]:
    """Build unambiguous normalized/canonical club-name -> numeric club_id lookup maps
    strictly from all_clubs.json numeric entries and scripts/alias_utils.py rules."""
    ac_path = os.path.join(root_dir, "all_clubs.json")
    if not os.path.exists(ac_path):
        return {}, {}, {}, {}

    with open(ac_path, encoding="utf-8") as f:
        all_clubs = json.load(f)

    aliases_cfg = load_aliases_config(root_dir)
    club_alias_map = get_club_alias_map(aliases_cfg)
    club_norm_alias_map = build_normalized_club_alias_map(club_alias_map)

    norm_candidates: dict[str, set[int]] = defaultdict(set)
    canon_key_candidates: dict[str, set[int]] = defaultdict(set)

    for entry in all_clubs:
        if not isinstance(entry, dict):
            continue
        cid = entry.get("club_id")
        if not (isinstance(cid, int) and not isinstance(cid, bool) and cid > 0):
            continue
        names = [entry.get("name", "")] + list(entry.get("aliases") or [])
        for raw in names:
            if not isinstance(raw, str) or not raw.strip():
                continue
            if is_placeholder_or_punctuation_club_name(raw) or is_youth_or_reserve_club_name(raw):
                continue
            norm = normalize_search_text(raw)
            if norm and norm not in BARE_HOMONYM_CLUB_NORMS:
                norm_candidates[norm].add(cid)
            canon_disp = canonical_club_name(
                raw,
                alias_map=club_alias_map,
                normalized_alias_map=club_norm_alias_map,
            )
            canon_norm = normalize_search_text(canon_disp)
            if canon_norm and canon_norm not in BARE_HOMONYM_CLUB_NORMS:
                norm_candidates[canon_norm].add(cid)
            ckey = canonicalize_club_key(raw)
            if ckey and ckey not in BARE_HOMONYM_CLUB_NORMS:
                canon_key_candidates[ckey].add(cid)

    norm_to_cid = {k: next(iter(v)) for k, v in norm_candidates.items() if len(v) == 1}
    canon_key_to_cid = {k: next(iter(v)) for k, v in canon_key_candidates.items() if len(v) == 1}
    return norm_to_cid, canon_key_to_cid, club_alias_map, club_norm_alias_map


def _resolve_historical_club_id(
    raw_club: str,
    norm_to_cid: dict[str, int],
    canon_key_to_cid: dict[str, int],
    club_alias_map: dict[str, str],
    club_norm_alias_map: dict[str, str],
) -> int | None:
    """Resolve a historical club name to a canonical numeric club_id, excluding youth/reserve
    teams and bare/ambiguous homonym names."""
    if not isinstance(raw_club, str) or not raw_club.strip():
        return None
    if is_placeholder_or_punctuation_club_name(raw_club) or is_youth_or_reserve_club_name(raw_club):
        return None
    norm = normalize_search_text(raw_club)
    if not norm or norm in BARE_HOMONYM_CLUB_NORMS:
        return None
    if norm in norm_to_cid:
        return norm_to_cid[norm]
    canon_disp = canonical_club_name(
        raw_club,
        alias_map=club_alias_map,
        normalized_alias_map=club_norm_alias_map,
    )
    canon_norm = normalize_search_text(canon_disp)
    if canon_norm and canon_norm not in BARE_HOMONYM_CLUB_NORMS and canon_norm in norm_to_cid:
        return norm_to_cid[canon_norm]
    ckey = canonicalize_club_key(raw_club)
    if ckey and ckey not in BARE_HOMONYM_CLUB_NORMS and ckey in canon_key_to_cid:
        return canon_key_to_cid[ckey]
    return None


def _load_catalog_numeric_player_ids(root_dir: str = PROJECT_ROOT) -> set[int]:
    """Return all numeric Transfermarkt player_ids present in all_players.json."""
    ap_path = os.path.join(root_dir, "all_players.json")
    with open(ap_path, encoding="utf-8") as f:
        players = json.load(f)
    pids: set[int] = set()
    for p in players:
        pid = p.get("player_id")
        if isinstance(pid, int) and not isinstance(pid, bool):
            pids.add(pid)
        elif isinstance(pid, str) and pid.isdigit():
            pids.add(int(pid))
    return pids


def _load_catalog_numeric_club_ids(root_dir: str = PROJECT_ROOT) -> set[int]:
    """Return all numeric Transfermarkt club_ids present in all_clubs.json (empty if absent)."""
    ac_path = os.path.join(root_dir, "all_clubs.json")
    if not os.path.exists(ac_path):
        return set()
    with open(ac_path, encoding="utf-8") as f:
        clubs = json.load(f)
    cids: set[int] = set()
    for c in clubs:
        if not isinstance(c, dict):
            continue
        cid = c.get("club_id")
        if isinstance(cid, int) and not isinstance(cid, bool):
            cids.add(cid)
        elif isinstance(cid, str) and cid.isdigit():
            cids.add(int(cid))
    return cids


def build_league_membership_index(
    root_dir: str = PROJECT_ROOT,
    dc_path: str | None = None,
    salimt_path: str | None = None,
) -> dict:
    """Build the ID-keyed competition -> {club_ids, player_ids} index."""
    dc_dir = dc_path or resolve_kaggle_dataset_dir(
        "davidcariboo/player-scores", default_version="679"
    )
    salimt_dir = salimt_path or resolve_kaggle_dataset_dir(
        "xfkzujqjvx97n/football-datasets", default_version="2"
    )

    catalog_pids = _load_catalog_numeric_player_ids(root_dir)
    catalog_cids = _load_catalog_numeric_club_ids(root_dir)
    comp_club_ids: dict[str, set[int]] = {
        comp: set(HISTORICAL_COMPETITION_CLUB_IDS.get(comp, set())) for comp in TARGET_COMPETITIONS
    }
    comp_player_ids: dict[str, set[int]] = {comp: set() for comp in TARGET_COMPETITIONS}

    # 1. clubs.csv -> domestic_competition_id -> club_id
    clubs_csv = os.path.join(dc_dir, "clubs.csv")
    if not os.path.exists(clubs_csv):
        raise FileNotFoundError(f"clubs.csv not found at {clubs_csv}")
    with open(clubs_csv, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            comp = (row.get("domestic_competition_id") or "").strip()
            cid_raw = (row.get("club_id") or "").strip()
            if comp in comp_club_ids and cid_raw.isdigit():
                comp_club_ids[comp].add(int(cid_raw))

    # Build reverse maps:
    # - SA1 & MLS1: full-history transfer-derived competitions
    # - Top-5 European leagues: pre-2012 verified top-flight clubs + historical career JSONs
    club_to_transfer_comps: dict[int, set[str]] = defaultdict(set)
    for comp in TRANSFER_DERIVED_COMPETITIONS:
        for cid in comp_club_ids[comp]:
            club_to_transfer_comps[cid].add(comp)

    eu_club_to_comps: dict[int, set[str]] = defaultdict(set)
    for comp in EUROPEAN_TOP5_COMPETITIONS:
        for cid in comp_club_ids[comp]:
            eu_club_to_comps[cid].add(comp)

    # 2. Davidcariboo appearances.csv -> verified appearance player_ids (and CL/EL club_ids)
    appearances_csv = os.path.join(dc_dir, "appearances.csv")
    if os.path.exists(appearances_csv):
        with open(appearances_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                comp = (row.get("competition_id") or "").strip()
                pid_raw = (row.get("player_id") or "").strip()
                if comp in comp_player_ids and pid_raw.isdigit():
                    pid = int(pid_raw)
                    if pid in catalog_pids:
                        comp_player_ids[comp].add(pid)
                if comp in ("CL", "EL"):
                    cid_raw = (row.get("player_club_id") or row.get("club_id") or "").strip()
                    if cid_raw.isdigit():
                        cid = int(cid_raw)
                        if not catalog_cids or cid in catalog_cids:
                            comp_club_ids[comp].add(cid)

    # Verified upstream Transfermarkt (player_id, club_id) mis-taggings to ignore:
    # - Dario Baccin (15453) played for Al-Ittihad Tripoli (13505), not Al-Ittihad Jeddah (8023).
    misattributed_player_clubs = {(15453, 8023)}

    def _apply_transfer_row(
        pid: int,
        from_cid_raw: str,
        to_cid_raw: str,
        season_year: int | None,
    ) -> None:
        for cid_raw, is_from in ((from_cid_raw, True), (to_cid_raw, False)):
            if not cid_raw.isdigit():
                continue
            cid = int(cid_raw)
            if (pid, cid) in misattributed_player_clubs:
                continue
            for comp in club_to_transfer_comps.get(cid, ()):
                comp_player_ids[comp].add(pid)
            for comp in eu_club_to_comps.get(cid, ()):
                if _is_verified_pre_2012_eu_club_season(
                    comp, cid, season_year, is_from_club=is_from
                ):
                    comp_player_ids[comp].add(pid)

    # 3. Davidcariboo transfers.csv -> SA1/MLS1 + pre-2012 verified European top-5 clubs
    transfers_csv = os.path.join(dc_dir, "transfers.csv")
    if os.path.exists(transfers_csv):
        with open(transfers_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                pid_raw = (row.get("player_id") or "").strip()
                if not pid_raw.isdigit():
                    continue
                pid = int(pid_raw)
                if pid not in catalog_pids:
                    continue
                season_year = _parse_transfer_season_year(
                    row.get("transfer_season") or "",
                    row.get("transfer_date") or "",
                )
                _apply_transfer_row(
                    pid,
                    (row.get("from_club_id") or "").strip(),
                    (row.get("to_club_id") or "").strip(),
                    season_year,
                )

    # 4. Salimt transfer_history.csv -> SA1/MLS1 + pre-2012 verified European top-5 clubs
    salimt_transfers_csv = os.path.join(salimt_dir, "transfer_history", "transfer_history.csv")
    if os.path.exists(salimt_transfers_csv):
        with open(salimt_transfers_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                pid_raw = (row.get("player_id") or "").strip()
                if not pid_raw.isdigit():
                    continue
                pid = int(pid_raw)
                if pid not in catalog_pids:
                    continue
                season_year = _parse_transfer_season_year(
                    row.get("season_name") or "",
                    row.get("transfer_date") or "",
                )
                _apply_transfer_row(
                    pid,
                    (row.get("from_team_id") or "").strip(),
                    (row.get("to_team_id") or "").strip(),
                    season_year,
                )

    # 5. historical_careers.json & data/player_career_stats_summary.json ->
    #    canonical numeric all_clubs.json club_id matching for top-5 European leagues
    norm_to_cid, canon_key_to_cid, club_alias_map, club_norm_alias_map = (
        _build_canonical_club_name_maps(root_dir)
    )
    if norm_to_cid or canon_key_to_cid:
        hc_path = os.path.join(root_dir, "historical_careers.json")
        if os.path.exists(hc_path):
            with open(hc_path, encoding="utf-8") as f:
                hc_data = json.load(f)
            if isinstance(hc_data, dict):
                for rec in hc_data.values():
                    if not isinstance(rec, dict):
                        continue
                    pid = rec.get("player_id")
                    if not (isinstance(pid, int) and not isinstance(pid, bool)):
                        continue
                    if pid not in catalog_pids:
                        continue
                    for raw_club in rec.get("clubs") or []:
                        cid = _resolve_historical_club_id(
                            raw_club,
                            norm_to_cid,
                            canon_key_to_cid,
                            club_alias_map,
                            club_norm_alias_map,
                        )
                        if cid is not None:
                            for comp in eu_club_to_comps.get(cid, ()):
                                comp_player_ids[comp].add(pid)

        pcs_path = os.path.join(root_dir, "data", "player_career_stats_summary.json")
        if os.path.exists(pcs_path):
            with open(pcs_path, encoding="utf-8") as f:
                pcs_data = json.load(f)
            profiles = pcs_data.get("profiles") if isinstance(pcs_data, dict) else None
            if isinstance(profiles, dict):
                for key, prof in profiles.items():
                    if not isinstance(prof, dict):
                        continue
                    pid_raw = prof.get("player_id", key)
                    if isinstance(pid_raw, int) and not isinstance(pid_raw, bool):
                        pid = pid_raw
                    elif isinstance(pid_raw, str) and pid_raw.isdigit():
                        pid = int(pid_raw)
                    else:
                        continue
                    if pid not in catalog_pids:
                        continue
                    club_sec = prof.get("club")
                    clubs_list = club_sec.get("clubs") if isinstance(club_sec, dict) else None
                    if not isinstance(clubs_list, list):
                        continue
                    for raw_club in clubs_list:
                        cid = _resolve_historical_club_id(
                            raw_club,
                            norm_to_cid,
                            canon_key_to_cid,
                            club_alias_map,
                            club_norm_alias_map,
                        )
                        if cid is not None:
                            for comp in eu_club_to_comps.get(cid, ()):
                                comp_player_ids[comp].add(pid)

    competitions_payload = {}
    for comp, league_name in TARGET_COMPETITIONS.items():
        competitions_payload[comp] = {
            "league_name": league_name,
            "club_ids": sorted(comp_club_ids[comp]),
            "player_ids": sorted(comp_player_ids[comp]),
        }

    return {
        "version": 1,
        "sources": [
            "davidcariboo/player-scores",
            "xfkzujqjvx97n/football-datasets",
            "historical_careers.json",
            "data/player_career_stats_summary.json",
        ],
        "competitions": competitions_payload,
    }


def main() -> None:
    index = build_league_membership_index()
    os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    size_kb = os.path.getsize(OUTPUT_PATH) / 1024
    print(f"✅ Wrote {OUTPUT_PATH} ({size_kb:.1f} KiB)")
    for comp, info in index["competitions"].items():
        print(
            f"  {comp:4s} ({info['league_name']:16s}): "
            f"{len(info['club_ids']):2d} clubs | {len(info['player_ids']):5d} catalog players"
        )


if __name__ == "__main__":
    main()

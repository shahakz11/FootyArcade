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
TOP5_CLUB_SEASONS_PATH = os.path.join(PROJECT_ROOT, "data", "top5_club_seasons.json")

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
    "BRA1": "Brasileirão Série A",
    "CLI": "Copa Libertadores",
}

EUROPEAN_TOP5_COMPETITIONS: set[str] = {"GB1", "ES1", "L1", "IT1", "FR1"}

# Verified historical / non-European Transfermarkt club IDs disambiguated strictly by numeric ID
# against all_clubs.json.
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
    "BRA1": {
        210,  # Grêmio
        221,  # Santos
        330,  # Atlético-MG
        537,  # Botafogo
        585,  # São Paulo
        609,  # Cruzeiro
        614,  # Flamengo
        679,  # Athletico-PR
        776,  # Coritiba
        978,  # Vasco Da Gama
        1023,  # Palmeiras
        2125,  # EC Vitória
        2462,  # Fluminense
        2863,  # América-MG
        6600,  # Internacional
        8718,  # Sport Recife
        10492,  # Juventude
    },
    "CLI": {
        189,  # Boca Juniors
        209,  # River Plate
        210,  # Grêmio
        221,  # Santos
        288,  # Estudiantes LP
        330,  # Atlético-MG
        537,  # Botafogo
        585,  # São Paulo
        609,  # Cruzeiro
        614,  # Flamengo
        679,  # Athletico-PR
        776,  # Coritiba
        861,  # Peñarol
        978,  # Vasco Da Gama
        1023,  # Palmeiras
        1029,  # Vélez Sarsfield
        1418,  # Rosario Central
        1444,  # Racing Club
        2125,  # EC Vitória
        2350,  # Millonarios
        2433,  # Colo-Colo
        2462,  # Fluminense
        2720,  # Olimpia
        2863,  # América-MG
        3277,  # U. Católica
        3938,  # Talleres
        6600,  # Internacional
        8172,  # Atl. Nacional
        8718,  # Sport Recife
        10492,  # Juventude
        19309,  # Independiente
        24463,  # Nacional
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
TRANSFER_DERIVED_COMPETITIONS: set[str] = {"SA1", "MLS1", "BRA1", "CLI"}

# First season covered by davidcariboo appearances.csv for European top-5 leagues.
APPEARANCES_COVERAGE_START_SEASON: int = 2012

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


def load_top5_club_seasons(
    root_dir: str = PROJECT_ROOT,
    top5_club_seasons_path: str | None = None,
) -> dict[str, dict[int, set[int]]]:
    """Load the positive pre-2012 Top-5 club-season allowlist from data/top5_club_seasons.json.

    Returns ``{comp_id: {club_id: {season_year, ...}}}``. Operates fail-closed:
    missing or invalid entries yield an empty mapping.
    """
    if top5_club_seasons_path is not None:
        path = top5_club_seasons_path
    else:
        candidate = os.path.join(root_dir, "data", "top5_club_seasons.json")
        path = candidate if os.path.exists(candidate) else TOP5_CLUB_SEASONS_PATH

    if not os.path.exists(path):
        return {}

    with open(path, encoding="utf-8") as f:
        raw = json.load(f)

    comps = raw.get("competitions") if isinstance(raw, dict) else None
    if not isinstance(comps, dict):
        return {}

    registry: dict[str, dict[int, set[int]]] = {}
    for comp_id, comp_entry in comps.items():
        if comp_id not in EUROPEAN_TOP5_COMPETITIONS or not isinstance(comp_entry, dict):
            continue
        clubs_raw = comp_entry.get("clubs")
        if not isinstance(clubs_raw, dict):
            continue
        comp_map: dict[int, set[int]] = {}
        for cid_raw, seasons_raw in clubs_raw.items():
            if isinstance(cid_raw, int) and not isinstance(cid_raw, bool) and cid_raw > 0:
                cid = cid_raw
            elif isinstance(cid_raw, str) and cid_raw.isdigit() and int(cid_raw) > 0:
                cid = int(cid_raw)
            else:
                continue
            if not isinstance(seasons_raw, list):
                continue
            valid_years = {
                yr
                for yr in seasons_raw
                if isinstance(yr, int)
                and not isinstance(yr, bool)
                and 1950 <= yr < APPEARANCES_COVERAGE_START_SEASON
            }
            if valid_years:
                comp_map[cid] = valid_years
        registry[comp_id] = comp_map
    return registry


def _is_second_half_season_date(season_year: int | None, date_raw: str) -> bool:
    """Return True if date_raw falls in Jan-Jun of (season_year + 1), i.e. mid/end-of-season."""
    if season_year is None:
        return False
    d = (date_raw or "").strip()
    if len(d) >= 7 and d[:4].isdigit() and d[5:7].isdigit():
        return int(d[:4]) == season_year + 1 and 1 <= int(d[5:7]) <= 6
    return False


def _is_verified_pre_2012_eu_club_season(
    comp: str,
    club_id: int,
    season_year: int | None,
    *,
    is_from_club: bool,
    is_mid_season: bool = False,
    top5_club_seasons: dict[str, dict[int, set[int]]] | None = None,
) -> bool:
    """Return True iff a transfer-derived European club stint is positively listed
    as a pre-2012 top-flight club-season in data/top5_club_seasons.json (fail-closed)."""
    if comp not in EUROPEAN_TOP5_COMPETITIONS:
        return False
    if season_year is None:
        return False
    # For summer transfers (Jul-Dec), 'from_club_id' reflects the prior season (season_year - 1).
    # For mid/end-of-season transfers (Jan-Jun of season_year + 1), 'from_club_id' reflects season_year.
    effective_season = (season_year - 1) if (is_from_club and not is_mid_season) else season_year
    if effective_season >= APPEARANCES_COVERAGE_START_SEASON:
        return False
    registry = top5_club_seasons if top5_club_seasons is not None else load_top5_club_seasons()
    allowed_seasons = registry.get(comp, {}).get(club_id)
    if not allowed_seasons:
        return False
    return effective_season in allowed_seasons


def _load_player_dob_years(dc_dir: str, salimt_dir: str) -> dict[int, int]:
    """Load numeric Transfermarkt player_id -> birth year from local Kaggle player tables."""
    dob_years: dict[int, int] = {}
    players_csv = os.path.join(dc_dir, "players.csv")
    if os.path.exists(players_csv):
        with open(players_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                pid_raw = (row.get("player_id") or "").strip()
                dob = (row.get("date_of_birth") or "").strip()
                if pid_raw.isdigit() and len(dob) >= 4 and dob[:4].isdigit():
                    dob_years[int(pid_raw)] = int(dob[:4])

    salimt_profiles_csv = os.path.join(salimt_dir, "player_profiles", "player_profiles.csv")
    if os.path.exists(salimt_profiles_csv):
        with open(salimt_profiles_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                pid_raw = (row.get("player_id") or "").strip()
                dob = (row.get("date_of_birth") or "").strip()
                if pid_raw.isdigit() and len(dob) >= 4 and dob[:4].isdigit():
                    dob_years.setdefault(int(pid_raw), int(dob[:4]))
    return dob_years


def _extract_record_stint_years(rec: dict, raw_club: str, cid: int) -> set[int]:
    """Extract optional per-club stint years from a historical_careers.json record."""
    years: set[int] = set()
    club_seasons = rec.get("club_seasons") or rec.get("stint_years")
    if isinstance(club_seasons, dict):
        for key in (raw_club, str(cid), cid):
            vals = club_seasons.get(key)
            if isinstance(vals, list):
                for y in vals:
                    if isinstance(y, int) and not isinstance(y, bool):
                        years.add(y)
    elif isinstance(club_seasons, list):
        for y in club_seasons:
            if isinstance(y, int) and not isinstance(y, bool):
                years.add(y)
    return years


def _historical_career_overlaps_top5_seasons(
    pid: int,
    comp: str,
    cid: int,
    raw_club: str,
    rec: dict,
    *,
    top5_club_seasons: dict[str, dict[int, set[int]]],
    player_club_seasons: dict[int, dict[int, set[int]]],
    player_transfer_seasons: dict[int, set[int]],
    player_dob_years: dict[int, int],
    post_2012_appearance_pids: set[int],
) -> bool:
    """Gate historical_careers.json Top-5 league credit against data/top5_club_seasons.json.

    A player only receives Top-5 league credit when:
      1. The club has verified pre-2012 top-flight seasons in ``top5_club_seasons[comp][cid]``.
      2. If verified stint years exist for ``(pid, cid)`` (from transfers or the record),
         at least one stint year overlaps ``allowed_seasons`` (fail-closed otherwise).
      3. Else if an active career span is known (from record ``active_years``/``birth_year``,
         Kaggle DOB, or transfer history span), that span overlaps ``allowed_seasons``.
      4. Else (pure pre-2012 legends absent from Kaggle tables and post-2012 appearances),
         the club's presence in ``top5_club_seasons[comp]`` is required; modern players in
         ``post_2012_appearance_pids`` without pre-2012 span evidence are rejected.
    """
    allowed_seasons = top5_club_seasons.get(comp, {}).get(cid)
    if not allowed_seasons:
        return False

    stint_years = _extract_record_stint_years(rec, raw_club, cid) | player_club_seasons.get(
        pid, {}
    ).get(cid, set())
    if stint_years:
        return bool(stint_years & allowed_seasons)

    active_years = rec.get("active_years")
    if isinstance(active_years, list):
        parsed_active = [y for y in active_years if isinstance(y, int) and not isinstance(y, bool)]
        if parsed_active:
            span_start, span_end = min(parsed_active), max(parsed_active)
            return any(span_start <= yr <= span_end for yr in allowed_seasons)

    birth_year = rec.get("birth_year")
    if not (isinstance(birth_year, int) and not isinstance(birth_year, bool)):
        birth_year = player_dob_years.get(pid)
    if birth_year is not None:
        span_start = birth_year + 16
        span_end = min(birth_year + 42, APPEARANCES_COVERAGE_START_SEASON - 1)
        return any(span_start <= yr <= span_end for yr in allowed_seasons)

    transfer_years = player_transfer_seasons.get(pid)
    if transfer_years:
        span_start, span_end = min(transfer_years), max(transfer_years)
        return any(span_start <= yr <= span_end for yr in allowed_seasons)

    # Pure pre-2012 historical legends absent from Kaggle tables & post-2012 appearances
    return pid not in post_2012_appearance_pids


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
    top5_club_seasons_path: str | None = None,
) -> dict:
    """Build the ID-keyed competition -> {club_ids, player_ids} index."""
    dc_dir = dc_path or resolve_kaggle_dataset_dir(
        "davidcariboo/player-scores", default_version="679"
    )
    salimt_dir = salimt_path or resolve_kaggle_dataset_dir(
        "xfkzujqjvx97n/football-datasets", default_version="2"
    )

    top5_club_seasons = load_top5_club_seasons(
        root_dir=root_dir, top5_club_seasons_path=top5_club_seasons_path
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
    # - Top-5 European leagues: positive pre-2012 club-season registry + clubs.csv
    club_to_transfer_comps: dict[int, set[str]] = defaultdict(set)
    for comp in TRANSFER_DERIVED_COMPETITIONS:
        for cid in comp_club_ids[comp]:
            club_to_transfer_comps[cid].add(comp)

    eu_club_to_comps: dict[int, set[str]] = defaultdict(set)
    for comp in EUROPEAN_TOP5_COMPETITIONS:
        for cid in comp_club_ids[comp]:
            eu_club_to_comps[cid].add(comp)
        for cid in top5_club_seasons.get(comp, ()):
            eu_club_to_comps[cid].add(comp)

    # 2. Davidcariboo appearances.csv -> verified appearance player_ids (and CL/EL club_ids)
    post_2012_appearance_pids: set[int] = set()
    appearances_csv = os.path.join(dc_dir, "appearances.csv")
    if os.path.exists(appearances_csv):
        with open(appearances_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                comp = (row.get("competition_id") or "").strip()
                pid_raw = (row.get("player_id") or "").strip()
                if pid_raw.isdigit():
                    pid = int(pid_raw)
                    if pid in catalog_pids:
                        post_2012_appearance_pids.add(pid)
                        if comp in comp_player_ids:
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
    player_club_seasons: dict[int, dict[int, set[int]]] = defaultdict(lambda: defaultdict(set))
    player_transfer_seasons: dict[int, set[int]] = defaultdict(set)

    def _apply_transfer_row(
        pid: int,
        from_cid_raw: str,
        to_cid_raw: str,
        season_year: int | None,
        *,
        is_mid_season: bool = False,
    ) -> None:
        for cid_raw, is_from in ((from_cid_raw, True), (to_cid_raw, False)):
            if not cid_raw.isdigit():
                continue
            cid = int(cid_raw)
            if (pid, cid) in misattributed_player_clubs:
                continue
            if season_year is not None:
                effective_season = (
                    (season_year - 1) if (is_from and not is_mid_season) else season_year
                )
                player_club_seasons[pid][cid].add(effective_season)
                player_transfer_seasons[pid].add(effective_season)
            for comp in club_to_transfer_comps.get(cid, ()):
                comp_player_ids[comp].add(pid)
            for comp in eu_club_to_comps.get(cid, ()):
                if _is_verified_pre_2012_eu_club_season(
                    comp,
                    cid,
                    season_year,
                    is_from_club=is_from,
                    is_mid_season=is_mid_season,
                    top5_club_seasons=top5_club_seasons,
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
                date_raw = row.get("transfer_date") or ""
                season_year = _parse_transfer_season_year(
                    row.get("transfer_season") or "",
                    date_raw,
                )
                _apply_transfer_row(
                    pid,
                    (row.get("from_club_id") or "").strip(),
                    (row.get("to_club_id") or "").strip(),
                    season_year,
                    is_mid_season=_is_second_half_season_date(season_year, date_raw),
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
                date_raw = row.get("transfer_date") or ""
                season_year = _parse_transfer_season_year(
                    row.get("season_name") or "",
                    date_raw,
                )
                _apply_transfer_row(
                    pid,
                    (row.get("from_team_id") or "").strip(),
                    (row.get("to_team_id") or "").strip(),
                    season_year,
                    is_mid_season=_is_second_half_season_date(season_year, date_raw),
                )

    # 5. historical_careers.json -> gated canonical numeric all_clubs.json club_id matching
    #    for Top-5 European leagues (strictly verified against data/top5_club_seasons.json).
    #    Undated club lists in data/player_career_stats_summary.json are intentionally NOT
    #    ingested for Top-5 leagues so they cannot bypass appearance or season verification.
    norm_to_cid, canon_key_to_cid, club_alias_map, club_norm_alias_map = (
        _build_canonical_club_name_maps(root_dir)
    )
    if norm_to_cid or canon_key_to_cid:
        player_dob_years = _load_player_dob_years(dc_dir, salimt_dir)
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
                                if _historical_career_overlaps_top5_seasons(
                                    pid,
                                    comp,
                                    cid,
                                    raw_club,
                                    rec,
                                    top5_club_seasons=top5_club_seasons,
                                    player_club_seasons=player_club_seasons,
                                    player_transfer_seasons=player_transfer_seasons,
                                    player_dob_years=player_dob_years,
                                    post_2012_appearance_pids=post_2012_appearance_pids,
                                ):
                                    comp_player_ids[comp].add(pid)

    # 6. Collect distinct season counts per club for UEFA competitions (CL/EL) from games.csv
    #    so downstream league pack builders can filter Europa League clubs by primary-competition tier.
    uefa_club_seasons: dict[str, dict[int, set[str]]] = {
        "CL": defaultdict(set),
        "EL": defaultdict(set),
    }
    games_csv = os.path.join(dc_dir, "games.csv")
    if os.path.exists(games_csv):
        with open(games_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                comp = (row.get("competition_id") or "").strip()
                if comp not in uefa_club_seasons:
                    continue
                season = (row.get("season") or "").strip()
                if not season:
                    continue
                for col in ("home_club_id", "away_club_id"):
                    cid_raw = (row.get(col) or "").strip()
                    if cid_raw.isdigit():
                        uefa_club_seasons[comp][int(cid_raw)].add(season)

    competitions_payload = {}
    for comp, league_name in TARGET_COMPETITIONS.items():
        comp_entry: dict[str, object] = {
            "league_name": league_name,
            "club_ids": sorted(comp_club_ids[comp]),
            "player_ids": sorted(comp_player_ids[comp]),
        }
        if comp in uefa_club_seasons and uefa_club_seasons[comp]:
            comp_entry["club_season_counts"] = {
                str(cid): len(uefa_club_seasons[comp][cid])
                for cid in sorted(comp_club_ids[comp])
                if uefa_club_seasons[comp].get(cid)
            }
        competitions_payload[comp] = comp_entry

    return {
        "version": 1,
        "sources": [
            "davidcariboo/player-scores",
            "xfkzujqjvx97n/football-datasets",
            "data/top5_club_seasons.json",
            "historical_careers.json",
        ],
        "competitions": competitions_payload,
    }


def collect_verified_latam_repo_players(
    root_dir: str = PROJECT_ROOT,
    comp_club_ids: dict[str, set[int]] | None = None,
    catalog_pids: set[int] | None = None,
) -> dict[str, set[int]]:
    """Collect verified numeric Transfermarkt player_ids for BRA1 and CLI from repo datasets
    (all_clubs.json, all_players.json, historical_careers.json, player_career_stats_summary.json,
    and daily_transfer_games.csv) strictly intersecting with all_players.json numeric IDs."""
    cids_map = comp_club_ids or {
        comp: set(HISTORICAL_COMPETITION_CLUB_IDS.get(comp, set())) for comp in ("BRA1", "CLI")
    }
    pids_allowed = (
        catalog_pids if catalog_pids is not None else _load_catalog_numeric_player_ids(root_dir)
    )
    ac_path = os.path.join(root_dir, "all_clubs.json")
    ap_path = os.path.join(root_dir, "all_players.json")
    if not (os.path.exists(ac_path) and os.path.exists(ap_path)):
        return {"BRA1": set(), "CLI": set()}

    with open(ac_path, encoding="utf-8") as f:
        all_clubs = json.load(f)
    by_cid = {
        c["club_id"]: c
        for c in all_clubs
        if isinstance(c, dict) and isinstance(c.get("club_id"), int)
    }

    comp_club_names: dict[str, set[str]] = {}
    for comp in ("BRA1", "CLI"):
        names: set[str] = set()
        for cid in cids_map.get(comp, ()):
            c = by_cid.get(cid)
            if not c:
                continue
            if c.get("name"):
                names.add(str(c["name"]).strip().lower())
            for alias in c.get("aliases") or []:
                if isinstance(alias, str) and alias.strip():
                    names.add(alias.strip().lower())
        comp_club_names[comp] = names

    with open(ap_path, encoding="utf-8") as f:
        all_players = json.load(f)
    name_to_pid: dict[str, int] = {}
    for p in all_players:
        pid = p.get("player_id")
        pname = p.get("Name") or p.get("name")
        if isinstance(pid, int) and not isinstance(pid, bool) and isinstance(pname, str) and pname:
            name_to_pid.setdefault(pname.strip().lower(), pid)

    result: dict[str, set[int]] = {"BRA1": set(), "CLI": set()}

    hc_path = os.path.join(root_dir, "historical_careers.json")
    if os.path.exists(hc_path):
        with open(hc_path, encoding="utf-8") as f:
            hc_data = json.load(f)
        if isinstance(hc_data, dict):
            for rec in hc_data.values():
                if not isinstance(rec, dict):
                    continue
                pid = rec.get("player_id")
                if not (isinstance(pid, int) and not isinstance(pid, bool) and pid in pids_allowed):
                    continue
                for cl in rec.get("clubs") or []:
                    cl_lo = str(cl).strip().lower()
                    for comp, names in comp_club_names.items():
                        if cl_lo in names:
                            result[comp].add(pid)

    pcs_path = os.path.join(root_dir, "data", "player_career_stats_summary.json")
    if os.path.exists(pcs_path):
        with open(pcs_path, encoding="utf-8") as f:
            pcs = json.load(f)
        for pid_str, rec in (pcs.get("profiles") or {}).items():
            if not (isinstance(pid_str, str) and pid_str.isdigit()):
                continue
            pid = int(pid_str)
            if pid not in pids_allowed or not isinstance(rec, dict):
                continue
            for cl in (rec.get("club") or {}).get("clubs") or []:
                cl_lo = str(cl).strip().lower()
                for comp, names in comp_club_names.items():
                    if cl_lo in names:
                        result[comp].add(pid)

    dtg_path = os.path.join(root_dir, "daily_transfer_games.csv")
    if os.path.exists(dtg_path):
        with open(dtg_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                target = (row.get("Target") or "").strip().lower()
                pid = name_to_pid.get((row.get("Player") or "").strip().lower())
                if pid and pid in pids_allowed:
                    for comp, names in comp_club_names.items():
                        if target in names:
                            result[comp].add(pid)

    return result


def main() -> None:
    if "--update-latam" in sys.argv:
        with open(OUTPUT_PATH, encoding="utf-8") as f:
            index = json.load(f)
        latam_players = collect_verified_latam_repo_players(PROJECT_ROOT)
        for comp in ("BRA1", "CLI"):
            index.setdefault("competitions", {})[comp] = {
                "league_name": TARGET_COMPETITIONS[comp],
                "club_ids": sorted(HISTORICAL_COMPETITION_CLUB_IDS[comp]),
                "player_ids": sorted(latam_players[comp]),
            }
        with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
            json.dump(index, f, ensure_ascii=False, separators=(",", ":"))
            f.write("\n")
        print(
            f"✅ Updated BRA1 ({len(latam_players['BRA1'])} players) and "
            f"CLI ({len(latam_players['CLI'])} players) in {OUTPUT_PATH}"
        )
        return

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

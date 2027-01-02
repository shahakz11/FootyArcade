#!/usr/bin/env python3
"""
build_this_and_that_datasets.py — Dataset Generator for "This & That"
======================================================================
Generates 180 daily challenges for the 'This & That' game mode in Playmaker.
Each daily challenge features two simultaneous criteria (Statement A + Statement B)
and the player must name ALL footballers belonging to the intersection A ∩ B.

Criteria Archetypes:
  1. Club ∩ Club       (~40%): e.g. "Played for Real Madrid AND Bayern Munich"
  2. Club ∩ Nation     (~30%): e.g. "Played for Arsenal AND represented Germany"
  3. Club ∩ League     (~15%): e.g. "Played for Barcelona AND played in the Premier League"
  4. Trophy ∩ Club/League (~15%): e.g. "Won the Champions League AND played in MLS"

Constraints:
  - Answer pool: 4–9 players (the "Goldilocks" range), never truncated
  - All answers must appear in all_players.json (autocomplete whitelist)
  - No market-value floor: every whitelisted player matching both statements qualifies
  - At least 1 player with MarketValue ≥ €30M per puzzle (star anchor)
  - No repeated puzzle scenarios across 180 days

Outputs: daily_this_and_that_games.csv
"""

import os
import sys
import json
import csv
import re
import random
from collections import defaultdict
from itertools import combinations

from scripts.alias_utils import (
    load_aliases_config,
    get_player_alias_map,
    normalize_entity_id,
    normalize_search_text,
)
from scripts.csv_prefix_utils import read_existing_csv_prefix
from scripts.i18n_es import translate_nationality_es
from scripts.dataset_source_loader import (
    resolve_player_scores_archive_dir,
)
from scripts.llm_verify_utils import max_answers_for_category
from scripts.nationality_utils import normalize_nationality
from scripts.player_catalog_cache import (
    load_canonical_player_indexes,
    load_json_cached,
    load_merged_career_db_cached,
)

KNOWN_MANUAL_ALIASES = {
    "Rafa Márquez": "Rafael Márquez",
    "Daniel Carvajal": "Dani Carvajal",
    "Luís Figo": "Luis Figo",
    "Alexis Sanchez": "Alexis Sánchez",
    "Cesc Fabregas": "Cesc Fàbregas",
    "Neymar Jr": "Neymar",
    "Kaka": "Kaká",
}

# ─────────────────────────────────────────────────────────────
# Config & Constants
# ─────────────────────────────────────────────────────────────
ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
OUTPUT_CSV = os.path.join(ROOT_DIR, "daily_this_and_that_games.csv")
HONOURS_REGISTRY_PATH = os.path.join(ROOT_DIR, "data", "honours_registry.json")
LEAGUE_MEMBERSHIP_INDEX_PATH = os.path.join(ROOT_DIR, "data", "league_membership_index.json")
CYCLE_LENGTH = 360
MIN_ANSWERS = 4
MAX_ANSWERS = 9
TROPHY_CLUB_MAX_ANSWERS = 11
CLUB_NATION_MAX_ANSWERS = 10
CLUB_CLUB_MAX_ANSWERS = 11
STAR_MV = 30_000_000  # At least 1 player must exceed this in every puzzle
RANDOM_SEED = 42


# Career DB key aliases for canonical all_clubs.json names whose .player_career_db.pkl
# keys use shortened or split spellings.
CLUB_CAREER_DB_ALIASES = {
    "Athletic Club": ("Athletic", "Athletic Bilbao", "Athletic Club"),
    "Eintracht Frankfurt": ("Frankfurt", "E. Frankfurt", "Eintracht Frankfurt"),
    "VfB Stuttgart": ("Stuttgart", "VfB Stuttgart"),
    "Tottenham Hotspur": ("Tottenham", "Tottenham Hotspur"),
    "Monaco": ("AS Monaco", "Monaco"),
    "Fenerbahçe": ("Fenerbahçe", "Fenerbahce"),
    "Hamburger SV": ("Hamburger", "Hamburg", "Hamburger SV"),
    "Zenit St. Petersburg": ("Zenit S-Pb", "Zenit Saint Petersburg", "Zenit St. Petersburg"),
    "Schalke 04": ("Schalke", "Schalke 04", "FC Schalke 04"),
}

# ─────────────────────────────────────────────────────────────
# Canonical Club Names (must match club_to_entities keys in .player_career_db.pkl)
# ─────────────────────────────────────────────────────────────
# Elite clubs we reference across all archetypes
ELITE_CLUBS = [
    "Real Madrid",
    "Barcelona",
    "Atletico Madrid",
    "Sevilla",
    "Valencia",
    "Villarreal",
    "Athletic Club",
    "Real Betis",
    "Real Sociedad",
    "Manchester United",
    "Manchester City",
    "Liverpool",
    "Chelsea",
    "Arsenal",
    "Tottenham Hotspur",
    "Newcastle United",
    "Everton",
    "Aston Villa",
    "Leeds United",
    "Leicester City",
    "West Ham United",
    "Bayern Munich",
    "Borussia Dortmund",
    "Bayer Leverkusen",
    "RB Leipzig",
    "Schalke 04",
    "Eintracht Frankfurt",
    "VfB Stuttgart",
    "Werder Bremen",
    "Hamburger SV",
    "Juventus",
    "Inter",
    "AC Milan",
    "Roma",
    "Napoli",
    "Lazio",
    "Atalanta",
    "Fiorentina",
    "Sampdoria",
    "Paris Saint-Germain",
    "Marseille",
    "Lyon",
    "Monaco",
    "Lille",
    "Benfica",
    "Porto",
    "Sporting CP",
    "Ajax",
    "PSV Eindhoven",
    "Feyenoord",
    "Galatasaray",
    "Fenerbahçe",
    "Beşiktaş",
    "Celtic",
    "Rangers",
    "Zenit St. Petersburg",
    "CSKA Moscow",
    # CONMEBOL / South American giants
    "Flamengo",
    "Palmeiras",
    "River Plate",
    "Boca Juniors",
    "São Paulo",
    "Corinthians",
    "Atlético-MG",
    "Grêmio",
    "Internacional",
    "Santos",
    "Botafogo",
    "Fluminense",
    "Cruzeiro",
    "Vasco Da Gama",
    "Racing Club",
    "Independiente",
    "San Lorenzo",
]

# League archetypes: comp_id -> display name + canonical club names in that league
LEAGUES = {
    "Premier League": {
        "comp_ids": ["GB1"],
        "en": "Played in the Premier League",
        "es": "Jugó en la Premier League",
        # Key clubs used in club ∩ league puzzles:
        "clubs": [
            "Manchester United",
            "Manchester City",
            "Liverpool",
            "Chelsea",
            "Arsenal",
            "Tottenham Hotspur",
            "Newcastle United",
            "Everton",
            "Aston Villa",
            "Leicester City",
            "Leeds United",
            "West Ham United",
        ],
    },
    "La Liga": {
        "comp_ids": ["ES1"],
        "en": "Played in La Liga",
        "es": "Jugó en La Liga",
        "clubs": [
            "Real Madrid",
            "Barcelona",
            "Atletico Madrid",
            "Atlético Madrid",
            "Sevilla",
            "Valencia",
            "Villarreal",
            "Athletic Club",
            "Athletic Bilbao",
            "Real Betis",
            "Real Sociedad",
        ],
    },
    "Bundesliga": {
        "comp_ids": ["L1"],
        "en": "Played in the Bundesliga",
        "es": "Jugó en la Bundesliga",
        "clubs": [
            "Bayern Munich",
            "Borussia Dortmund",
            "Bayer Leverkusen",
            "RB Leipzig",
            "Schalke 04",
            "Eintracht Frankfurt",
            "VfB Stuttgart",
            "Werder Bremen",
            "Hamburger SV",
        ],
    },
    "Serie A": {
        "comp_ids": ["IT1"],
        "en": "Played in Serie A",
        "es": "Jugó en la Serie A",
        "clubs": [
            "Juventus",
            "Inter",
            "AC Milan",
            "Roma",
            "AS Roma",
            "Napoli",
            "Lazio",
            "SS Lazio",
            "Atalanta",
            "Fiorentina",
            "Sampdoria",
        ],
    },
    "Ligue 1": {
        "comp_ids": ["FR1"],
        "en": "Played in Ligue 1",
        "es": "Jugó en la Ligue 1",
        "clubs": [
            "Paris Saint-Germain",
            "Marseille",
            "Olympique de Marseille",
            "Lyon",
            "Olympique Lyonnais",
            "Monaco",
            "Lille",
        ],
    },
    "MLS": {
        "comp_ids": ["MLS1"],
        "en": "Played in Major League Soccer (MLS)",
        "es": "Jugó en la Major League Soccer (MLS)",
        "roster_complete": True,
        "club_ids": [
            218,
            432,
            623,
            626,
            813,
            1061,
            1145,
            1247,
            2440,
            4078,
            4284,
            4291,
            6321,
            6642,
            6643,
            8816,
            9168,
            9636,
            11141,
            25467,
            40058,
            45604,
            51663,
            51772,
            51828,
            56089,
            63966,
            69261,
            72309,
            78435,
            82686,
            114977,
        ],
        "clubs": [
            "Atlanta",
            "Atlanta United",
            "Austin",
            "Charlotte",
            "Chicago",
            "Chicago Fire",
            "Chivas USA",
            "Cincinnati",
            "Colorado",
            "Colorado Rapids",
            "Columbus",
            "Columbus Crew",
            "D.C. United",
            "DC United",
            "Dallas",
            "Dallas Burn",
            "Houston",
            "Inter Miami",
            "Kansas City",
            "LA Galaxy",
            "LAFC",
            "Los Angeles",
            "MetroStars",
            "Miami Fusion",
            "Minnesota",
            "Montreal",
            "Montréal",
            "Montreal Impact",
            "NY/NJ MetroStars",
            "Nashville",
            "New England",
            "New York",
            "New York City",
            "New York Red Bulls",
            "Orlando",
            "Orlando City",
            "Philadelphia",
            "Portland",
            "SJ Earthquakes",
            "Salt Lake",
            "San Diego",
            "San Jose Clash",
            "Seattle",
            "Seattle Sounders",
            "St. Louis CITY",
            "Tampa Bay Mutiny",
            "Toronto",
            "Vancouver",
        ],
    },
    "Saudi Pro League": {
        "comp_ids": ["SA1"],
        "en": "Played in the Saudi Pro League",
        "es": "Jugó en la Liga Pro Saudí",
        "roster_complete": True,
        "club_ids": [
            1114,
            6070,
            7732,
            8023,
            9131,
            9840,
            17209,
            18487,
            18544,
            22381,
            26069,
            27221,
            28597,
            28844,
            28848,
            31008,
            32328,
            34911,
            37372,
            39536,
            40039,
            40079,
            50531,
            50532,
            55544,
            71665,
            91427,
        ],
        "clubs": [
            "Abha",
            "Al-Adalah",
            "Al-Ahli Saudi",
            "Al-Batin",
            "Al-Ettifaq",
            "Al-Faisaly",
            "Al-Fateh",
            "Al-Fayha",
            "Al-Hazem",
            "Al-Hilal",
            "Al-Ittihad Jeddah",
            "Al-Khaleej",
            "Al-Kholood",
            "Al-Najma",
            "Al-Nassr",
            "Al-Okhdood",
            "Al-Orobah",
            "Al-Qadsiah",
            "Al-Raed",
            "Al-Riyadh",
            "Al-Shoulla",
            "Al-Taawoun",
            "Al-Tai",
            "Al-Wehda",
            "Damac",
        ],
    },
}

DISALLOWED_PLAYER_CLUBS = {
    ("Paul Pogba", "Monaco"),
    ("Erling Haaland", "Barcelona"),
    ("Erling Haaland", "Real Madrid"),
    ("Kylian Mbappé", "Arsenal"),
    ("Lionel Messi", "Manchester City"),
    ("Cristiano Ronaldo", "Manchester City"),
    ("Neymar", "Real Madrid"),
    ("Harry Kane", "Manchester City"),
    ("Bruno Fernandes", "Barcelona"),
    ("Pedri", "Paris Saint-Germain"),
    ("Luis García", "Inter"),
    ("Emiliano Martínez", "Inter"),
    ("Juan Cruz", "Inter"),
}


def load_honours_registry(registry_path=HONOURS_REGISTRY_PATH):
    """Load versioned CC0 Wikidata honours registry from data/honours_registry.json."""
    if not os.path.exists(registry_path):
        raise FileNotFoundError(
            f"{registry_path} not found. Run scripts/sync_honours_registry.py first."
        )
    data = load_json_cached(registry_path)
    return data.get("honours", [])


def load_league_membership_index(index_path=LEAGUE_MEMBERSHIP_INDEX_PATH):
    """Load versioned Transfermarkt ID-keyed league membership index from data/league_membership_index.json."""
    if not os.path.exists(index_path):
        return {}
    data = load_json_cached(index_path)
    return data.get("competitions", {}) if isinstance(data, dict) else {}


# Target top nations for Club ∩ Nation puzzles
TOP_NATIONS = [
    "Argentina",
    "Brazil",
    "France",
    "Germany",
    "Spain",
    "Italy",
    "England",
    "Netherlands",
    "Portugal",
    "Uruguay",
    "Belgium",
    "Croatia",
    "Colombia",
    "Chile",
    "Mexico",
    "United States",
    "Denmark",
    "Sweden",
    "Norway",
    "Senegal",
    "Ghana",
    "Ivory Coast",
    "Morocco",
    "Nigeria",
    "Cameroon",
    "Japan",
    "South Korea",
    "Switzerland",
    "Greece",
    "Czech Republic",
    "Serbia",
    "Poland",
    "Turkey",
    "Russia",
    "Scotland",
    "Wales",
    "Ireland",
    "Algeria",
    "Iceland",
]


# ─────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────


def normalize_name(s):
    return normalize_search_text(s)


def _best_dc_path():
    return resolve_player_scores_archive_dir(default_version="679")


def load_career_db():
    cache = os.path.join(ROOT_DIR, ".player_career_db.pkl")
    if os.path.exists(cache):
        # load_merged_career_db_cached already merges post-2026-07-01 delta clubs
        # via scripts/player_catalog_cache.py (Source 4).
        return load_merged_career_db_cached(base_dir=ROOT_DIR, pkl_path=cache)
    raise FileNotFoundError(
        ".player_career_db.pkl not found. Run build_player_chain_datasets.py first."
    )


def load_player_whitelists(path=None):
    """
    Load all_players.json via the shared canonicalized index cache and return
    `(by_name, by_id)` lookup maps without mutating canonical cached dicts.
    """
    target_path = path or os.path.join(ROOT_DIR, "all_players.json")
    return load_canonical_player_indexes(path=target_path)["tat"]


def load_player_whitelist_by_id():
    """Load all_players.json → {player_id: {MarketValue, Nationality, Position, Name}}."""
    _, by_id = load_player_whitelists()
    return by_id


def load_player_whitelist():
    """Load all_players.json → {name: {MarketValue, Nationality, Position}}."""
    info, _ = load_player_whitelists()
    return info


def load_historical_legends():
    """Load historical_careers.json → set of canonical player names."""
    path = os.path.join(ROOT_DIR, "historical_careers.json")
    data = load_json_cached(path)
    return set(data.keys())


def load_player_appearances_by_league():
    """Build player_id -> set of competition_ids from appearances.csv (Davidcariboo)."""
    dc_path = _best_dc_path()
    app_file = os.path.join(dc_path, "appearances.csv")
    if not os.path.exists(app_file):
        print(
            "  INFO: appearances.csv not found — using .player_career_db.pkl club rosters for roster-complete leagues."
        )
        return {}
    print("  Loading appearances.csv for league membership...")
    result = defaultdict(set)
    with open(app_file, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            pid = (row.get("player_id") or "").strip()
            comp = (row.get("competition_id") or "").strip()
            if pid.isdigit() and comp:
                result[int(pid)].add(comp)
    return result


def load_dc_player_name_map():
    """Build DC player_id -> canonical name from players.csv."""
    dc_path = _best_dc_path()
    pf = os.path.join(dc_path, "players.csv")
    if not os.path.exists(pf):
        return {}
    result = {}
    with open(pf, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            pid = (row.get("player_id") or "").strip()
            name = (row.get("name") or "").strip()
            if pid.isdigit() and name:
                result[int(pid)] = re.sub(r"\s*\(\d+\)$", "", name).strip()
    return result


# ─────────────────────────────────────────────────────────────
# Core intersection engine
# ─────────────────────────────────────────────────────────────


class ThisAndThatEngine:
    def __init__(self):
        print("Loading player career database...")
        (
            self.p_clubs,
            self.player_metadata,
            raw_club_to_entities,
            self.entity_name,
            self.entity_clubs,
        ) = load_career_db()
        self.club_to_entities = dict(raw_club_to_entities)
        for canon_club, alias_keys in CLUB_CAREER_DB_ALIASES.items():
            merged = set()
            for key in alias_keys:
                merged.update(raw_club_to_entities.get(key, set()))
            if merged:
                self.club_to_entities[canon_club] = merged
        print(f"  ✓ {len(self.club_to_entities)} clubs | {len(self.entity_name)} entities")

        print("Loading player whitelist (all_players.json)...")
        self.player_info, self.player_info_by_id = load_player_whitelists()
        self.whitelist = set(self.player_info.keys())
        self._league_roster_pids_cache = {}
        print(f"  ✓ {len(self.whitelist)} players whitelisted")

        print("Loading historical legends...")
        self.legends = load_historical_legends()
        print(f"  ✓ {len(self.legends)} legends")

        print("Loading DC player name map...")
        self.dc_name_map = load_dc_player_name_map()

        print("Loading player aliases config...")
        alias_cfg = load_aliases_config()
        self.alias_map = get_player_alias_map(alias_cfg)
        self.alias_map_norm = {normalize_search_text(k): v for k, v in self.alias_map.items() if k}
        print(f"  ✓ {len(self.alias_map)} player alias mappings loaded")

        print("Loading honours registry (data/honours_registry.json)...")
        self.honours = load_honours_registry()
        self.honours_by_id = {}
        self.honour_norm_sets = {}
        self.honour_pids = {}
        self._last_matched_pids = {}
        for h in self.honours:
            hid = h["id"]
            self.honours_by_id[hid] = h
            norm_set = set()
            pid_set = set()
            for entry in h.get("entries", []):
                epid = entry.get("player_id")
                if epid is not None and str(epid).strip():
                    pid_set.add(str(epid).strip())
            self.honour_pids[hid] = pid_set
            for pname in h.get("players", []):
                canon = self._canonicalize_player_name(pname)
                norm_set.add(normalize_search_text(canon))
                norm_set.add(normalize_search_text(pname))
            self.honour_norm_sets[hid] = norm_set
        print(f"  ✓ {len(self.honours)} honour registries loaded")

        print("Loading league membership index (data/league_membership_index.json)...")
        self.league_membership_index = load_league_membership_index()
        self.league_index_pids = {}
        self.league_index_club_ids = {}
        for comp_id, comp_info in self.league_membership_index.items():
            self.league_index_pids[comp_id] = {
                int(pid) for pid in comp_info.get("player_ids", []) if isinstance(pid, int)
            }
            self.league_index_club_ids[comp_id] = {
                int(cid) for cid in comp_info.get("club_ids", []) if isinstance(cid, int)
            }
        print(f"  ✓ {len(self.league_index_pids)} competitions loaded from ID-keyed index")

        print("Loading appearances by league...")
        self.pid_leagues = load_player_appearances_by_league()
        print(f"  ✓ {len(self.pid_leagues)} players with league data")

        # Reverse: entity_id -> dc_player_id (best effort via name match)
        self._build_entity_to_dc_map()

    def _build_entity_to_dc_map(self):
        """Map entity_id -> dc_player_id using name normalization.
        Also builds name_to_dc_pid for O(1) league lookups."""
        dc_norm = {normalize_name(v).lower(): k for k, v in self.dc_name_map.items()}
        self.entity_to_dc = {}
        for eid in self.entity_name:
            n = self.entity_name[eid]
            key = normalize_name(n).lower()
            if key in dc_norm:
                self.entity_to_dc[eid] = dc_norm[key]

        # Pre-build canonical player name → dc_player_id (for league lookups)
        self.name_to_dc_pid = {}
        for name in self.whitelist:
            key = normalize_name(name).lower()
            if key in dc_norm:
                self.name_to_dc_pid[name] = dc_norm[key]
        print(f"  ✓ name_to_dc_pid: {len(self.name_to_dc_pid)} entries")

    def _canonicalize_player_name(self, name):
        """Canonicalize a player name via manual overrides and aliases_config."""
        if not name:
            return ""
        if name in KNOWN_MANUAL_ALIASES:
            name = KNOWN_MANUAL_ALIASES[name]
        elif name in self.alias_map:
            name = self.alias_map[name]
        else:
            norm = normalize_search_text(name)
            if norm in self.alias_map_norm:
                name = self.alias_map_norm[norm]
        return name

    def _resolve_entity_name(self, pid):
        rec = self.player_info_by_id.get(pid)
        if rec is None:
            rec = self.player_info_by_id.get(str(pid))
        if rec is not None and rec.get("Name"):
            return rec["Name"]
        n = self.entity_name.get(pid, "")
        if not n:
            n = self.player_metadata.get(pid, {}).get("name", "")
        return self._canonicalize_player_name(n)

    def _is_valid_answer(self, name):
        """Returns True for every whitelisted player in all_players.json (no market-value floor)."""
        return name in self.whitelist

    def _player_record_for_entity(self, pid, name):
        """Return the most specific catalog record for (pid, name), preferring exact player_id."""
        rec = self.player_info_by_id.get(pid)
        if rec is None:
            rec = self.player_info_by_id.get(str(pid))
        if rec is None:
            rec = self.player_info.get(name, {})
        return rec

    def _entity_in_catalog(self, pid):
        """Return True when this exact entity_id exists in all_players.json."""
        return pid in self.player_info_by_id or str(pid) in self.player_info_by_id

    def get_club_members(self, club_name):
        """Return a {name: MarketValue} dict of valid players who played for club_name."""
        pids = self.club_to_entities.get(club_name, set())
        result = {}
        matched_pids = {}
        for pid in pids:
            name = self._resolve_entity_name(pid)
            if (name, club_name) in DISALLOWED_PLAYER_CLUBS:
                continue
            if not (name and self._is_valid_answer(name)):
                continue
            if isinstance(pid, int) and not self._entity_in_catalog(pid):
                continue
            mv = self._player_record_for_entity(pid, name).get("MarketValue", 0)
            if name not in result or mv > result[name]:
                result[name] = mv
                matched_pids[name] = pid
        self._last_matched_pids = matched_pids
        return result

    def get_club_club_members(self, club_a, club_b):
        """Return {name: MV} for players who played for BOTH club_a and club_b.
        Intersects by canonical entity ID (pid) so distinct homonyms never falsely collide."""
        pids = self.club_to_entities.get(club_a, set()) & self.club_to_entities.get(club_b, set())
        result = {}
        matched_pids = {}
        for pid in pids:
            name = self._resolve_entity_name(pid)
            if (name, club_a) in DISALLOWED_PLAYER_CLUBS or (
                name,
                club_b,
            ) in DISALLOWED_PLAYER_CLUBS:
                continue
            if not (name and self._is_valid_answer(name)):
                continue
            if isinstance(pid, int) and not self._entity_in_catalog(pid):
                continue
            mv = self._player_record_for_entity(pid, name).get("MarketValue", 0)
            if name not in result or mv > result[name]:
                result[name] = mv
                matched_pids[name] = pid
        self._last_matched_pids = matched_pids
        return result

    def get_nation_members(self, club_name, nationality):
        """Return {name: MV} for players who played for club AND have given nationality.
        Evaluates club membership and nationality strictly on the SAME entity_id."""
        target_nat = normalize_nationality(nationality)
        pids = self.club_to_entities.get(club_name, set())
        result = {}
        matched_pids = {}
        for pid in pids:
            name = self._resolve_entity_name(pid)
            if (name, club_name) in DISALLOWED_PLAYER_CLUBS:
                continue
            if not (name and self._is_valid_answer(name)):
                continue
            if isinstance(pid, int) and not self._entity_in_catalog(pid):
                continue
            rec = self._player_record_for_entity(pid, name)
            if normalize_nationality(rec.get("Nationality", "")) != target_nat:
                continue
            mv = rec.get("MarketValue", 0)
            if name not in result or mv > result[name]:
                result[name] = mv
                matched_pids[name] = pid
        self._last_matched_pids = matched_pids
        return result

    def get_league_roster_pids(self, league_id):
        """Return set of verified entity IDs who played in league_id.
        Combines Transfermarkt ID-keyed membership from data/league_membership_index.json
        with disambiguated .player_career_db.pkl club keys for offline determinism."""
        cached = self._league_roster_pids_cache.get(league_id)
        if cached is not None:
            return cached
        league_info = LEAGUES.get(league_id, {})
        roster_pids = set()
        indexed_pids = set()
        for comp_id in league_info.get("comp_ids", []):
            for pid in self.league_index_pids.get(comp_id, set()):
                indexed_pids.add(pid)
                name = self._resolve_entity_name(pid)
                if name and self._is_valid_answer(name):
                    roster_pids.add(pid)
        for lclub in league_info.get("clubs", []):
            for pid in self.club_to_entities.get(lclub, set()):
                # When data/league_membership_index.json is populated for this league,
                # integer player_ids must be verified by the index (preventing false
                # positives when a player joins a relegated club post-cutoff, e.g. Abha).
                if indexed_pids and isinstance(pid, int):
                    continue
                name = self._resolve_entity_name(pid)
                if (name, lclub) in DISALLOWED_PLAYER_CLUBS:
                    continue
                if isinstance(pid, int) and not self._entity_in_catalog(pid):
                    continue
                if name and self._is_valid_answer(name):
                    roster_pids.add(pid)
        self._league_roster_pids_cache[league_id] = roster_pids
        return roster_pids

    def get_league_members(self, club_name, league_id):
        """Return {name: MV} for players who played for club AND appeared in the given league.
        Uses deterministic Transfermarkt ID-keyed membership from data/league_membership_index.json
        and disambiguated .player_career_db.pkl club keys for roster-complete leagues (MLS,
        Saudi Pro League), unioned with Davidcariboo appearances.csv comp_ids when available."""
        league_info = LEAGUES[league_id]
        comp_ids = set(league_info["comp_ids"])
        roster_complete = bool(league_info.get("roster_complete", False))
        indexed_pids = set()
        for comp_id in comp_ids:
            indexed_pids.update(self.league_index_pids.get(comp_id, set()))

        # Avoid generating incomplete pools for Top 5 leagues when neither index nor appearances.csv is available
        if not roster_complete and not self.pid_leagues and not indexed_pids:
            return {}

        roster_pids = self.get_league_roster_pids(league_id) if roster_complete else indexed_pids
        result = {}
        matched_pids = {}
        for pid in self.club_to_entities.get(club_name, set()):
            name = self._resolve_entity_name(pid)
            if (name, club_name) in DISALLOWED_PLAYER_CLUBS:
                continue
            if not (name and self._is_valid_answer(name)):
                continue
            if isinstance(pid, int) and not self._entity_in_catalog(pid):
                continue
            in_roster = pid in roster_pids
            dc_pid = self.entity_to_dc.get(pid) or self.name_to_dc_pid.get(name)
            in_dc = bool(dc_pid and self.pid_leagues.get(dc_pid, set()).intersection(comp_ids))
            if in_roster or in_dc:
                mv = self._player_record_for_entity(pid, name).get("MarketValue", 0)
                if name not in result or mv > result[name]:
                    result[name] = mv
                    matched_pids[name] = pid
        self._last_matched_pids = matched_pids
        return result

    def get_trophy_club_members(self, trophy_id, club_name):
        """Intersect honour registry winners with club membership strictly by entity_id."""
        trophy_pids = self.honour_pids.get(trophy_id)
        if trophy_pids:
            pids = self.club_to_entities.get(club_name, set())
            result = {}
            matched_pids = {}
            for pid in pids:
                if str(pid) not in trophy_pids:
                    continue
                name = self._resolve_entity_name(pid)
                if (name, club_name) in DISALLOWED_PLAYER_CLUBS:
                    continue
                if not (name and self._is_valid_answer(name)):
                    continue
                if isinstance(pid, int) and not self._entity_in_catalog(pid):
                    continue
                mv = self._player_record_for_entity(pid, name).get("MarketValue", 0)
                if name not in result or mv > result[name]:
                    result[name] = mv
                    matched_pids[name] = pid
            self._last_matched_pids = matched_pids
            return result

        # Fallback only for synthetic test fixtures lacking structured entries[]
        trophy_norm_set = self.honour_norm_sets.get(trophy_id)
        if not trophy_norm_set:
            return {}
        club_members = self.get_club_members(club_name)
        result = {}
        for name, mv in club_members.items():
            canon = self._canonicalize_player_name(name)
            if (
                normalize_search_text(name) in trophy_norm_set
                or normalize_search_text(canon) in trophy_norm_set
            ):
                result[name] = mv
        return result

    def _validate_pool(self, pool, scenario_key="", category=""):
        """Validate pool meets Goldilocks criteria. Returns (is_valid, sorted_names)."""
        if not pool:
            return False, []
        n = len(pool)
        max_answers = max_answers_for_category(category)
        if not (MIN_ANSWERS <= n <= max_answers):
            return False, []
        top_mv = max(pool.values())
        if top_mv < STAR_MV:
            return False, []
        # Sort by market value descending (most famous first for evidence display)
        sorted_names = sorted(pool.keys(), key=lambda x: pool[x], reverse=True)
        return True, sorted_names

    # ─────────────────────────────────────────────────────────
    # Puzzle candidate generation by archetype
    # ─────────────────────────────────────────────────────────

    def generate_club_club_candidates(self):
        """Archetype 1: Club A ∩ Club B puzzles."""
        candidates = []
        print("  Generating Club ∩ Club candidates...")
        for c1, c2 in combinations(ELITE_CLUBS, 2):
            inter = self.get_club_club_members(c1, c2)
            valid, sorted_names = self._validate_pool(inter)
            if valid:
                candidates.append(
                    {
                        "category": "club_club",
                        "statement_a": f"Played for {c1}",
                        "statement_b": f"Played for {c2}",
                        "statement_a_es": f"Jugó en el {c1}",
                        "statement_b_es": f"Jugó en el {c2}",
                        "total_answers": len(sorted_names),
                        "answer_names": sorted_names,
                        "pool": inter,
                        "score": max(inter.values()),  # used for quality sorting
                    }
                )
        print(f"    → {len(candidates)} valid Club ∩ Club candidates")
        return candidates

    def generate_club_nation_candidates(self):
        """Archetype 2: Club A ∩ Nation B puzzles."""
        candidates = []
        print("  Generating Club ∩ Nation candidates...")
        for club in ELITE_CLUBS:
            for raw_nation in TOP_NATIONS:
                nation = normalize_nationality(raw_nation)
                if not nation:
                    continue
                pool = self.get_nation_members(club, nation)
                valid, sorted_names = self._validate_pool(pool)
                if valid:
                    nat_es = translate_nationality_es(nation)
                    candidates.append(
                        {
                            "category": "club_nation",
                            "statement_a": f"Played for {club}",
                            "statement_b": f"Represented {nation} internationally",
                            "statement_a_es": f"Jugó en el {club}",
                            "statement_b_es": f"Representó a {nat_es} a nivel internacional",
                            "total_answers": len(sorted_names),
                            "answer_names": sorted_names,
                            "pool": pool,
                            "score": max(pool.values()),
                        }
                    )
        print(f"    → {len(candidates)} valid Club ∩ Nation candidates")
        return candidates

    def generate_club_league_candidates(self):
        """Archetype 3: Club A ∩ League B puzzles."""
        candidates = []
        print("  Generating Club ∩ League candidates...")
        for league_id, league_info in LEAGUES.items():
            # Only include cross-league (club not from the league itself)
            league_clubs = set(league_info.get("clubs", []))
            for club in ELITE_CLUBS:
                if club in league_clubs:
                    continue  # skip same-league trivial matches
                pool = self.get_league_members(club, league_id)
                valid, sorted_names = self._validate_pool(pool)
                if valid:
                    candidates.append(
                        {
                            "category": "club_league",
                            "statement_a": f"Played for {club}",
                            "statement_b": league_info["en"],
                            "statement_a_es": f"Jugó en el {club}",
                            "statement_b_es": league_info["es"],
                            "total_answers": len(sorted_names),
                            "answer_names": sorted_names,
                            "pool": pool,
                            "score": max(pool.values()),
                        }
                    )
        print(f"    → {len(candidates)} valid Club ∩ League candidates")
        return candidates

    def generate_trophy_club_candidates(self):
        """Archetype 4: Trophy/Accolade ∩ Club puzzles."""
        candidates = []
        print("  Generating Trophy ∩ Club candidates...")
        for trophy in self.honours:
            for club in ELITE_CLUBS:
                pool = self.get_trophy_club_members(trophy["id"], club)
                valid, sorted_names = self._validate_pool(pool, category="trophy_club")
                if valid:
                    candidates.append(
                        {
                            "category": "trophy_club",
                            "statement_a": trophy["en"],
                            "statement_b": f"Played for {club}",
                            "statement_a_es": trophy["es"],
                            "statement_b_es": f"Jugó en el {club}",
                            "total_answers": len(sorted_names),
                            "answer_names": sorted_names,
                            "pool": pool,
                            "score": max(pool.values()),
                        }
                    )
        print(f"    → {len(candidates)} valid Trophy ∩ Club candidates")
        return candidates

    def generate_all_candidates(self):
        """Generate all candidate puzzles across all archetypes."""
        print("\n=== Generating all This & That candidate puzzles ===\n")
        all_candidates = []
        all_candidates.extend(self.generate_club_club_candidates())
        all_candidates.extend(self.generate_club_nation_candidates())
        all_candidates.extend(self.generate_trophy_club_candidates())
        all_candidates.extend(self.generate_club_league_candidates())
        print(f"\nTotal candidate puzzles: {len(all_candidates)}")
        return all_candidates

    def select_180_puzzles(self, all_candidates):
        """
        Select 180 diverse, high-quality puzzles from the candidate pool.

        Strategy:
        1. Deduplicate by scenario key (same pair of statements = same puzzle)
        2. Sort by "icon score" (max market value in pool)
        3. Apply archetype quotas:
           - club_club:    ~70 puzzles  (39%)
           - club_nation:  ~55 puzzles  (31%)
           - club_league:  ~30 puzzles  (17%)
           - trophy_club:  ~25 puzzles  (14%)
        4. Ensure no club appears more than 12 times total across both statements
        5. Shuffle with fixed seed for reproducible ordering
        """
        random.seed(RANDOM_SEED)

        # Deduplicate
        seen = set()
        deduped = []
        for c in all_candidates:
            key = tuple(sorted([c["statement_a"], c["statement_b"]]))
            if key not in seen:
                seen.add(key)
                deduped.append(c)

        print(f"\nAfter dedup: {len(deduped)} unique candidates")

        # Separate by archetype and sort by score desc
        by_type = defaultdict(list)
        for c in deduped:
            by_type[c["category"]].append(c)

        for k in by_type:
            by_type[k].sort(key=lambda x: x["score"], reverse=True)

        QUOTA = {
            "club_club": 85,
            "club_nation": 65,
            "trophy_club": 23,
            "club_league": 7,
        }

        # Club usage counter (avoid repetition)
        club_usage = defaultdict(int)
        MAX_CLUB_USES = 18

        def extract_clubs(candidate):
            """Extract all club references from statements."""
            clubs = []
            for stmt in [candidate["statement_a"], candidate["statement_b"]]:
                for ec in ELITE_CLUBS:
                    if ec in stmt:
                        clubs.append(ec)
            return clubs

        selected = []
        selected_keys = set()
        for archetype, quota in QUOTA.items():
            pool = by_type.get(archetype, [])
            added = 0
            for candidate in pool:
                if added >= quota:
                    break
                key = tuple(sorted([candidate["statement_a"], candidate["statement_b"]]))
                if key in selected_keys:
                    continue
                clubs_in = extract_clubs(candidate)
                if any(club_usage[c] >= MAX_CLUB_USES for c in clubs_in):
                    continue
                selected.append(candidate)
                selected_keys.add(key)
                for c in clubs_in:
                    club_usage[c] += 1
                added += 1
            print(f"  {archetype}: selected {added}/{quota} requested")

        # If still under CYCLE_LENGTH (180), fill remaining from top unused candidates
        if len(selected) < CYCLE_LENGTH:
            remaining_needed = CYCLE_LENGTH - len(selected)
            print(f"  Filling remaining {remaining_needed} puzzles from top unused candidates...")
            for candidate in deduped:
                if len(selected) >= CYCLE_LENGTH:
                    break
                key = tuple(sorted([candidate["statement_a"], candidate["statement_b"]]))
                if key in selected_keys:
                    continue
                clubs_in = extract_clubs(candidate)
                if any(club_usage[c] >= MAX_CLUB_USES + 5 for c in clubs_in):
                    continue
                selected.append(candidate)
                selected_keys.add(key)
                for c in clubs_in:
                    club_usage[c] += 1

        total = len(selected)
        print(f"\nTotal selected: {total} puzzles")

        # If we have more than 180, trim to exactly 180
        if total > CYCLE_LENGTH:
            selected = selected[:CYCLE_LENGTH]

        # Shuffle for varied daily delivery
        random.shuffle(selected)

        # Assign game_day 1..N
        for i, puzzle in enumerate(selected):
            puzzle["game_day"] = i + 1

        return selected


# ─────────────────────────────────────────────────────────────
# CSV output
# ─────────────────────────────────────────────────────────────


def write_csv(puzzles, output_path):
    """Write puzzles to daily_this_and_that_games.csv."""
    fieldnames = [
        "game_day",
        "category",
        "statement_a",
        "statement_b",
        "statement_a_es",
        "statement_b_es",
        "total_answers",
        "answer_names",
        "answer_details",
    ]
    with open(output_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for p in puzzles:
            # Build detail list
            details = []
            for name in p["answer_names"]:
                if "player_info" in dir(p):
                    pass
                details.append({"name": name})
            writer.writerow(
                {
                    "game_day": p["game_day"],
                    "category": p["category"],
                    "statement_a": p["statement_a"],
                    "statement_b": p["statement_b"],
                    "statement_a_es": p["statement_a_es"],
                    "statement_b_es": p["statement_b_es"],
                    "total_answers": p["total_answers"],
                    "answer_names": json.dumps(p["answer_names"], ensure_ascii=False),
                    "answer_details": json.dumps(details, ensure_ascii=False),
                }
            )
    from scripts.player_id_backfill import backfill_this_and_that_csv_player_ids

    backfill_this_and_that_csv_player_ids(output_path)
    print(f"\n✅ Written {len(puzzles)} puzzles → {output_path}")


# ─────────────────────────────────────────────────────────────
# Quick Verification
# ─────────────────────────────────────────────────────────────


def verify_output(output_path):
    """Run post-generation sanity checks."""
    print("\n=== Verifying generated CSV ===")
    errors = []
    with open(output_path, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    print(f"  Rows: {len(rows)}")
    game_days = set()
    for r in rows:
        gd = int(r["game_day"])
        if gd in game_days:
            errors.append(f"Duplicate game_day: {gd}")
        game_days.add(gd)

        n = int(r["total_answers"])
        max_answers = max_answers_for_category(r.get("category", ""))
        if not (MIN_ANSWERS <= n <= max_answers):
            errors.append(f"game_day {gd}: total_answers={n} out of [{MIN_ANSWERS},{max_answers}]")

        names = json.loads(r["answer_names"])
        if len(names) != n:
            errors.append(f"game_day {gd}: answer_names len mismatch ({len(names)} vs {n})")

        if not r["statement_a"] or not r["statement_b"]:
            errors.append(f"game_day {gd}: missing statement")

    # Category distribution
    from collections import Counter

    cat_counts = Counter(r["category"] for r in rows)
    print(f"  Category distribution: {dict(cat_counts)}")
    print(
        f"  Answer pool sizes: min={min(int(r['total_answers']) for r in rows)}, "
        f"max={max(int(r['total_answers']) for r in rows)}, "
        f"avg={sum(int(r['total_answers']) for r in rows) / len(rows):.1f}"
    )

    if errors:
        print(f"\n  ❌ {len(errors)} errors found:")
        for e in errors:
            print(f"    - {e}")
        return False
    else:
        print(f"\n  ✅ All {len(rows)} puzzles pass validation")
        return True


# ─────────────────────────────────────────────────────────────
# Entry point
# ─────────────────────────────────────────────────────────────


def _read_existing_tat_prefix(csv_path, preserve_max_day=180):
    used_keys = set()

    def _collect_statement_pair(row, col_index):
        used_keys.add(
            tuple(
                sorted(
                    [
                        row[col_index["statement_a"]].strip(),
                        row[col_index["statement_b"]].strip(),
                    ]
                )
            )
        )

    raw_prefix, header, max_day = read_existing_csv_prefix(
        csv_path, preserve_max_day=preserve_max_day, on_row=_collect_statement_pair
    )
    return raw_prefix, header, max_day, used_keys


def _canonicalize_nation_statement(stmt, stmt_es=None):
    """Canonicalize 'Represented <Nation> internationally' statements via normalize_nationality."""
    prefix = "Represented "
    suffix = " internationally"
    if isinstance(stmt, str) and stmt.startswith(prefix) and stmt.endswith(suffix):
        raw_nat = stmt[len(prefix) : -len(suffix)].strip()
        canon_nat = normalize_nationality(raw_nat)
        if canon_nat and canon_nat != raw_nat:
            new_en = f"{prefix}{canon_nat}{suffix}"
            nat_es = translate_nationality_es(canon_nat)
            new_es = f"Representó a {nat_es} a nivel internacional"
            return new_en, new_es
    return stmt, stmt_es


def refresh_existing_metadata(csv_path=OUTPUT_CSV):
    """Refresh answer_details metadata and canonicalize nation labels in place from all_players.json & taxonomy."""
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"{csv_path} not found")
    player_info = load_player_whitelist()
    by_id = load_player_whitelist_by_id()
    by_norm = {}
    for name, pi in player_info.items():
        nk = normalize_search_text(name)
        if nk not in by_norm or pi.get("MarketValue", 0) > by_norm[nk].get("MarketValue", 0):
            by_norm[nk] = pi

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    updated = 0
    for row in rows:
        new_a, new_a_es = _canonicalize_nation_statement(
            row.get("statement_a", ""), row.get("statement_a_es", "")
        )
        if new_a != row.get("statement_a", ""):
            row["statement_a"] = new_a
            row["statement_a_es"] = new_a_es
            updated += 1
        new_b, new_b_es = _canonicalize_nation_statement(
            row.get("statement_b", ""), row.get("statement_b_es", "")
        )
        if new_b != row.get("statement_b", ""):
            row["statement_b"] = new_b
            row["statement_b_es"] = new_b_es
            updated += 1

        details = json.loads(row.get("answer_details") or "[]")
        valid_ids = json.loads(row.get("valid_player_ids") or "[]")
        if not isinstance(valid_ids, list):
            valid_ids = []
        changed = False
        for idx, d in enumerate(details):
            pname = d.get("name") or ""
            raw_pid = d.get("player_id")
            if (raw_pid is None or str(raw_pid).strip() == "") and idx < len(valid_ids):
                raw_pid = valid_ids[idx]
            pi = None
            if raw_pid is not None and str(raw_pid).strip() != "":
                norm_pid = normalize_entity_id(raw_pid)
                if norm_pid is not None:
                    pi = by_id.get(norm_pid) or by_id.get(str(norm_pid))
                if pi is None:
                    pi = by_id.get(raw_pid) or by_id.get(str(raw_pid))
            if pi is None:
                pi = player_info.get(pname) or by_norm.get(normalize_search_text(pname))
            if pi:
                new_pos = pi.get("Position", "")
                new_nat = normalize_nationality(pi.get("Nationality", ""))
                new_mv = int(pi.get("MarketValue") or 0)
                if new_pos and d.get("position") != new_pos:
                    d["position"] = new_pos
                    changed = True
                    updated += 1
                if new_nat and d.get("nationality") != new_nat:
                    d["nationality"] = new_nat
                    changed = True
                    updated += 1
                if "market_value" not in d or int(d.get("market_value") or 0) != new_mv:
                    d["market_value"] = new_mv
                    changed = True
                    updated += 1
            cur_nat = d.get("nationality", "")
            if cur_nat:
                canon_nat = normalize_nationality(cur_nat)
                if canon_nat != cur_nat:
                    d["nationality"] = canon_nat
                    changed = True
                    updated += 1
            for dk, dk_es in (("detail_a", "detail_a_es"), ("detail_b", "detail_b_es")):
                if dk in d:
                    nd, nd_es = _canonicalize_nation_statement(d.get(dk, ""), d.get(dk_es, ""))
                    if nd != d.get(dk, ""):
                        d[dk] = nd
                        if dk_es in d:
                            d[dk_es] = nd_es
                        changed = True
                        updated += 1
        if changed:
            row["answer_details"] = json.dumps(details, ensure_ascii=False)

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    from scripts.player_id_backfill import backfill_this_and_that_csv_player_ids

    backfill_this_and_that_csv_player_ids(csv_path)
    print(f"✅ Refreshed {updated} metadata/nationality entries in {csv_path}")


def refresh_existing_pools(csv_path=OUTPUT_CSV, preserve_prompts=False):
    """Recompute answer pools for all existing scenarios in daily_this_and_that_games.csv
    without changing game_day ordering or scenario pairs (preserving all prompts verbatim
    when preserve_prompts=True)."""
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"{csv_path} not found")
    engine = ThisAndThatEngine()
    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    def _parse_stmt(stmt):
        if stmt.startswith("Played for "):
            return ("club", stmt[len("Played for ") :].strip())
        if stmt.startswith("Represented ") and stmt.endswith(" internationally"):
            return ("nation", stmt[len("Represented ") : -len(" internationally")].strip())
        for lid, linfo in LEAGUES.items():
            if stmt == linfo["en"]:
                return ("league", lid)
        if stmt.startswith("Won the "):
            for h in engine.honours:
                if stmt == h["en"]:
                    return ("trophy", h["id"])
        return (None, None)

    used_scenarios = {
        tuple(sorted([(r.get("statement_a") or "").strip(), (r.get("statement_b") or "").strip()]))
        for r in rows
    }
    replacement_pool = None
    updated_days = []
    for row in rows:
        st_a = (row.get("statement_a") or "").strip()
        st_b = (row.get("statement_b") or "").strip()
        ka, va = _parse_stmt(st_a)
        kb, vb = _parse_stmt(st_b)
        if not ka or not kb:
            continue
        pool = None
        if ka == "club" and kb == "club":
            pool = engine.get_club_club_members(va, vb)
        else:
            by_kind = {ka: va, kb: vb}
            if "club" in by_kind and "nation" in by_kind:
                pool = engine.get_nation_members(by_kind["club"], by_kind["nation"])
            elif "club" in by_kind and "trophy" in by_kind:
                pool = engine.get_trophy_club_members(by_kind["trophy"], by_kind["club"])
            elif "club" in by_kind and "league" in by_kind:
                pool = engine.get_league_members(by_kind["club"], by_kind["league"])
        if pool is None:
            continue

        sorted_names = sorted(pool.keys(), key=lambda x: pool[x], reverse=True)
        old_names = json.loads(row.get("answer_names") or "[]")
        if set(sorted_names) == set(old_names):
            continue

        max_answers = max_answers_for_category((row.get("category") or "").strip())
        if not preserve_prompts and (
            not (MIN_ANSWERS <= len(sorted_names) <= max_answers) or max(pool.values()) < STAR_MV
        ):
            if replacement_pool is None:
                cands = engine.generate_all_candidates()
                cands.sort(key=lambda c: (-c.get("score", 0), c["statement_a"], c["statement_b"]))
                replacement_pool = cands
            target_cat = (row.get("category") or "").strip()
            chosen = None
            for cand in replacement_pool:
                ckey = tuple(sorted([cand["statement_a"].strip(), cand["statement_b"].strip()]))
                if ckey in used_scenarios:
                    continue
                if target_cat and cand.get("category") != target_cat:
                    continue
                chosen = cand
                used_scenarios.add(ckey)
                break
            if chosen is None:
                raise RuntimeError(
                    f"Day {row['game_day']} fell outside [{MIN_ANSWERS}, {max_answers}] and no replacement candidate found"
                )
            st_a = chosen["statement_a"]
            st_b = chosen["statement_b"]
            row["category"] = chosen["category"]
            row["statement_a"] = st_a
            row["statement_b"] = st_b
            row["statement_a_es"] = chosen["statement_a_es"]
            row["statement_b_es"] = chosen["statement_b_es"]
            sorted_names = chosen["answer_names"]
            # Re-run engine lookup to populate _last_matched_pids for chosen scenario
            cka, cva = _parse_stmt(st_a)
            ckb, cvb = _parse_stmt(st_b)
            if cka == "club" and ckb == "club":
                engine.get_club_club_members(cva, cvb)
            else:
                cby = {cka: cva, ckb: cvb}
                if "club" in cby and "nation" in cby:
                    engine.get_nation_members(cby["club"], cby["nation"])
                elif "club" in cby and "trophy" in cby:
                    engine.get_trophy_club_members(cby["trophy"], cby["club"])
                elif "club" in cby and "league" in cby:
                    engine.get_league_members(cby["club"], cby["league"])

        matched_pids = dict(getattr(engine, "_last_matched_pids", {}) or {})
        details = []
        valid_ids = []
        for name in sorted_names:
            pid = matched_pids.get(name)
            pi = (
                engine._player_record_for_entity(pid, name)
                if pid is not None
                else engine.player_info.get(name, {})
            )
            norm_pid = normalize_entity_id(pid if pid is not None else pi.get("player_id"))
            entry = {
                "name": name,
                "nationality": normalize_nationality(pi.get("Nationality", "")),
                "position": pi.get("Position", ""),
                "market_value": int(pi.get("MarketValue") or 0),
                "detail_a": st_a,
                "detail_b": st_b,
                "detail_a_es": (row.get("statement_a_es") or "").strip(),
                "detail_b_es": (row.get("statement_b_es") or "").strip(),
            }
            if norm_pid is not None:
                entry["player_id"] = norm_pid
                valid_ids.append(norm_pid)
            details.append(entry)
        row["total_answers"] = str(len(sorted_names))
        row["answer_names"] = json.dumps(sorted_names, ensure_ascii=False)
        row["answer_details"] = json.dumps(details, ensure_ascii=False)
        if "valid_player_ids" in (fieldnames or []):
            row["valid_player_ids"] = json.dumps(valid_ids, ensure_ascii=False)
        updated_days.append((int(row["game_day"]), old_names, sorted_names))

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)

    from scripts.player_id_backfill import backfill_this_and_that_csv_player_ids

    backfill_this_and_that_csv_player_ids(csv_path)
    print(f"✅ Refreshed {len(updated_days)} puzzle pools in {csv_path}")
    for day, old_n, new_n in updated_days:
        removed = sorted(set(old_n) - set(new_n))
        added = sorted(set(new_n) - set(old_n))
        print(f"  Day {day}: {len(old_n)} -> {len(new_n)} | removed={removed} | added={added}")


def _build_enriched_row(engine, gday, puzzle, fieldnames):
    """Build a fully populated CSV row dict for a generated This & That candidate."""
    st_a = puzzle["statement_a"]
    st_b = puzzle["statement_b"]
    st_a_es = puzzle["statement_a_es"]
    st_b_es = puzzle["statement_b_es"]
    cat = puzzle["category"]

    # Re-run engine lookup to populate _last_matched_pids for accurate ID-keyed metadata
    if cat == "club_club":
        engine.get_club_club_members(
            st_a[len("Played for ") :].strip(),
            st_b[len("Played for ") :].strip(),
        )
    elif cat == "club_nation":
        engine.get_nation_members(
            st_a[len("Played for ") :].strip(),
            st_b[len("Represented ") : -len(" internationally")].strip(),
        )
    elif cat == "trophy_club":
        trophy_id = next((h["id"] for h in engine.honours if h["en"] == st_a), None)
        if trophy_id:
            engine.get_trophy_club_members(trophy_id, st_b[len("Played for ") :].strip())
    elif cat == "club_league":
        league_id = next((lid for lid, info in LEAGUES.items() if info["en"] == st_b), None)
        if league_id:
            engine.get_league_members(st_a[len("Played for ") :].strip(), league_id)

    matched_pids = dict(getattr(engine, "_last_matched_pids", {}) or {})
    details = []
    valid_ids = []
    for name in puzzle["answer_names"]:
        pid = matched_pids.get(name)
        pi = (
            engine._player_record_for_entity(pid, name)
            if pid is not None
            else engine.player_info.get(name, {})
        )
        norm_pid = normalize_entity_id(pid if pid is not None else pi.get("player_id"))
        entry = {
            "name": name,
            "nationality": normalize_nationality(pi.get("Nationality", "")),
            "position": pi.get("Position", ""),
            "market_value": int(pi.get("MarketValue") or 0),
            "detail_a": st_a,
            "detail_b": st_b,
            "detail_a_es": st_a_es,
            "detail_b_es": st_b_es,
        }
        if norm_pid is not None:
            entry["player_id"] = norm_pid
            valid_ids.append(norm_pid)
        details.append(entry)

    row = {
        "game_day": gday,
        "category": cat,
        "statement_a": st_a,
        "statement_b": st_b,
        "statement_a_es": st_a_es,
        "statement_b_es": st_b_es,
        "total_answers": len(puzzle["answer_names"]),
        "answer_names": json.dumps(puzzle["answer_names"], ensure_ascii=False),
        "answer_details": json.dumps(details, ensure_ascii=False),
    }
    if "valid_player_ids" in (fieldnames or []):
        row["valid_player_ids"] = json.dumps(valid_ids, ensure_ascii=False)
    return row


def backfill_missing_fixture_clubs(
    csv_path=OUTPUT_CSV,
    fixtures_path=None,
    ledger_path=None,
    preserve_max_day=180,
    freeze_before="2026-12-24",
    prompts_per_club=2,
):
    """Ensure every non-international club in fixtures_calendar.json has verified
    'Played for <Club>' prompts in unscheduled future rows of daily_this_and_that_games.csv,
    preserving rows 1..preserve_max_day via read_existing_csv_prefix and all historically
    published ledger rows (<= freeze_before) verbatim."""
    from scripts.sync_fixtures_calendar import (
        INTERNATIONAL_COMPETITIONS,
        SOUTH_AMERICAN_TOP_TEAMS,
        TOP_TEAMS,
        normalize_club_name,
    )

    fixtures_file = fixtures_path or os.path.join(ROOT_DIR, "data", "fixtures_calendar.json")
    ledger_file = ledger_path or os.path.join(ROOT_DIR, "data", "puzzle_schedule_ledger.json")

    top_teams_norm = {normalize_search_text(normalize_club_name(c)) for c in TOP_TEAMS}
    with open(fixtures_file, encoding="utf-8") as f:
        fixtures = json.load(f)
    fixture_clubs = sorted(
        {
            normalize_club_name(fx.get(field, ""))
            for fx in fixtures
            if isinstance(fx, dict) and fx.get("competition") not in INTERNATIONAL_COMPETITIONS
            for field in ("home_club", "away_club")
            if fx.get(field)
            and normalize_search_text(normalize_club_name(fx.get(field, ""))) in top_teams_norm
        }
        | {normalize_club_name(c) for c in SOUTH_AMERICAN_TOP_TEAMS}
    )

    # Identify all puzzle IDs already published on or before freeze_before
    published_ids = set(range(1, preserve_max_day + 1))
    if os.path.exists(ledger_file):
        with open(ledger_file, encoding="utf-8") as f:
            ledger = json.load(f)
        for d_str, entry in ledger.items():
            if d_str <= str(freeze_before):
                pid = (entry.get("puzzles") or {}).get("this_and_that")
                if isinstance(pid, int):
                    published_ids.add(pid)

    raw_prefix, fieldnames, existing_max_day, _ = _read_existing_tat_prefix(
        csv_path, preserve_max_day=preserve_max_day
    )
    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames or fieldnames
        all_rows = list(reader)

    # Determine how many prompts each fixture club currently has
    covered_counts = defaultdict(int)
    used_scenarios = set()
    for row in all_rows:
        st_a = (row.get("statement_a") or "").strip()
        st_b = (row.get("statement_b") or "").strip()
        used_scenarios.add(tuple(sorted([st_a, st_b])))
        for stmt in (st_a, st_b):
            m = re.match(r"^Played for (.+)$", stmt)
            if m:
                covered_counts[normalize_search_text(normalize_club_name(m.group(1)))] += 1

    sa_norm = {normalize_search_text(normalize_club_name(c)) for c in SOUTH_AMERICAN_TOP_TEAMS}
    missing_clubs = [
        c
        for c in fixture_clubs
        if covered_counts[normalize_search_text(normalize_club_name(c))]
        < (prompts_per_club if normalize_search_text(normalize_club_name(c)) in sa_norm else 1)
    ]
    if not missing_clubs:
        print(
            "✅ All fixture clubs already have 'Played for' prompts in daily_this_and_that_games.csv"
        )
        return []

    print(f"🔎 Found {len(missing_clubs)} under-covered fixture clubs: {missing_clubs}")
    engine = ThisAndThatEngine()
    all_candidates = (
        engine.generate_club_club_candidates() + engine.generate_club_nation_candidates()
    )
    all_candidates.sort(key=lambda c: (-c.get("score", 0), c["statement_a"], c["statement_b"]))

    selected_replacements = []
    club_added = defaultdict(int)
    for club in missing_clubs:
        target_stmt = f"Played for {club}"
        existing_cnt = covered_counts[normalize_search_text(normalize_club_name(club))]
        needed = max(1, prompts_per_club - existing_cnt)
        for cand in all_candidates:
            if club_added[club] >= needed:
                break
            if cand["statement_a"] != target_stmt and cand["statement_b"] != target_stmt:
                continue
            key = tuple(sorted([cand["statement_a"].strip(), cand["statement_b"].strip()]))
            if key in used_scenarios:
                continue
            selected_replacements.append((club, cand))
            used_scenarios.add(key)
            for stmt in (cand["statement_a"], cand["statement_b"]):
                m = re.match(r"^Played for (.+)$", stmt)
                if m:
                    c_name = normalize_club_name(m.group(1))
                    if c_name in missing_clubs:
                        club_added[c_name] += 1

    still_missing = [
        c
        for c in missing_clubs
        if covered_counts[normalize_search_text(normalize_club_name(c))] + club_added[c] == 0
    ]
    if still_missing:
        raise RuntimeError(
            f"Could not generate verified candidates for fixture clubs: {still_missing}"
        )

    # Pick unscheduled future row indices (> preserve_max_day and not in published_ids)
    # Prefer replacing rows whose clubs already have abundant coverage
    club_row_counts = defaultdict(int)
    nat_row_counts = defaultdict(int)
    for row in all_rows:
        for col in ("statement_a", "statement_b"):
            stmt = (row.get(col) or "").strip()
            m = re.match(r"^Played for (.+)$", stmt)
            if m:
                club_row_counts[normalize_search_text(normalize_club_name(m.group(1)))] += 1
            m_rep = re.match(r"^Represented (.+?) internationally$", stmt)
            if m_rep:
                nat_row_counts[normalize_search_text(m_rep.group(1))] += 1

    protected_days = {189, 202, 216}
    replaceable_indices = []
    for idx, row in enumerate(all_rows):
        gday = int(row["game_day"])
        if gday <= existing_max_day or gday in published_ids or gday in protected_days:
            continue
        cat = row.get("category") or ""
        if cat not in ("club_club", "club_nation"):
            continue
        clubs_in_row = []
        nats_in_row = []
        for col in ("statement_a", "statement_b"):
            stmt = (row.get(col) or "").strip()
            m = re.match(r"^Played for (.+)$", stmt)
            if m:
                clubs_in_row.append(normalize_search_text(normalize_club_name(m.group(1))))
            m_rep = re.match(r"^Represented (.+?) internationally$", stmt)
            if m_rep:
                nats_in_row.append(normalize_search_text(m_rep.group(1)))
        if any(c in sa_norm for c in clubs_in_row):
            continue
        min_club_cov = min((club_row_counts[c] for c in clubs_in_row), default=99)
        min_nat_cov = min((nat_row_counts[n] for n in nats_in_row), default=99)
        if cat == "club_club" and min_club_cov >= 3:
            replaceable_indices.append((0, -min_club_cov, gday, idx))
        elif cat == "club_nation" and min_club_cov >= 4 and min_nat_cov >= 4:
            replaceable_indices.append((1, -min(min_club_cov, min_nat_cov), gday, idx))
        elif cat == "club_club" and min_club_cov >= 2:
            replaceable_indices.append((2, -min_club_cov, gday, idx))
        elif cat == "club_nation" and min_club_cov >= 2 and min_nat_cov >= 3:
            replaceable_indices.append((3, -min(min_club_cov, min_nat_cov), gday, idx))

    replaceable_indices.sort()
    chosen_indices = []
    temp_club_counts = defaultdict(int, club_row_counts)
    for _, _, gday, idx in replaceable_indices:
        if len(chosen_indices) >= len(selected_replacements):
            break
        row = all_rows[idx]
        row_clubs = []
        for col in ("statement_a", "statement_b"):
            stmt = (row.get(col) or "").strip()
            m = re.match(r"^Played for (.+)$", stmt)
            if m:
                row_clubs.append(normalize_search_text(normalize_club_name(m.group(1))))
        if any(temp_club_counts[c] <= 1 for c in row_clubs):
            continue
        for c in row_clubs:
            temp_club_counts[c] -= 1
        chosen_indices.append((gday, idx))

    if len(chosen_indices) < len(selected_replacements):
        raise RuntimeError(
            f"Not enough unscheduled replaceable rows ({len(chosen_indices)}) for "
            f"{len(selected_replacements)} fixture-club backfill prompts"
        )

    replaced_summary = []
    for (club, cand), (gday, row_idx) in zip(selected_replacements, chosen_indices):
        all_rows[row_idx] = _build_enriched_row(engine, gday, cand, fieldnames)
        replaced_summary.append((gday, club, cand["statement_a"], cand["statement_b"]))

    tail_rows = [r for r in all_rows if int(r["game_day"]) > existing_max_day]
    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        f.write(raw_prefix)
        writer = csv.DictWriter(
            f, fieldnames=fieldnames, extrasaction="ignore", lineterminator="\n"
        )
        writer.writerows(tail_rows)

    from scripts.player_id_backfill import backfill_this_and_that_csv_player_ids

    backfill_this_and_that_csv_player_ids(csv_path)
    print(f"✅ Backfilled {len(replaced_summary)} fixture-club prompts into {csv_path}:")
    for gday, club, st_a, st_b in replaced_summary:
        print(f"  Day {gday} ({club}): {st_a} AND {st_b}")
    return replaced_summary


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Playmaker — This & That Dataset Generator")
    parser.add_argument(
        "--refresh-metadata",
        action="store_true",
        help="Refresh answer_details metadata in daily_this_and_that_games.csv from canonicalized all_players.json",
    )
    parser.add_argument(
        "--refresh-pools",
        action="store_true",
        help="Recompute answer pools for all existing scenarios in daily_this_and_that_games.csv",
    )
    parser.add_argument(
        "--preserve-prompts",
        action="store_true",
        help="With --refresh-pools, keep all existing prompts verbatim without replacing scenarios",
    )
    parser.add_argument(
        "--backfill-fixture-clubs",
        action="store_true",
        help="Backfill missing fixtures_calendar.json clubs into unscheduled future rows of daily_this_and_that_games.csv",
    )
    parser.add_argument(
        "--freeze-before",
        type=str,
        default="2026-12-24",
        help="Preserve puzzle IDs published on or before YYYY-MM-DD when backfilling (default: 2026-12-24)",
    )
    parser.add_argument(
        "--append-expand",
        action="store_true",
        help="Append Days preserve_days+1..target_days while preserving Days 1..preserve_days verbatim",
    )
    parser.add_argument(
        "--target-days", type=int, default=CYCLE_LENGTH, help="Target total days (default: 360)"
    )
    parser.add_argument(
        "--preserve-days",
        type=int,
        default=180,
        help="Preserve existing Days 1..N verbatim (default: 180)",
    )
    args = parser.parse_args()

    if args.refresh_metadata:
        refresh_existing_metadata(OUTPUT_CSV)
        return

    if args.refresh_pools:
        refresh_existing_pools(OUTPUT_CSV, preserve_prompts=args.preserve_prompts)
        return

    if args.backfill_fixture_clubs:
        backfill_missing_fixture_clubs(
            csv_path=OUTPUT_CSV,
            preserve_max_day=args.preserve_days,
            freeze_before=args.freeze_before,
        )
        return

    print("=" * 65)
    print("  Playmaker — This & That Dataset Generator")
    print("=" * 65)

    engine = ThisAndThatEngine()
    all_candidates = engine.generate_all_candidates()

    if not all_candidates:
        print("ERROR: No candidates generated. Check data sources.")
        sys.exit(1)

    if args.append_expand:
        raw_prefix, existing_cols, existing_max_day, used_keys = _read_existing_tat_prefix(
            OUTPUT_CSV, preserve_max_day=args.preserve_days
        )
        needed = max(0, args.target_days - existing_max_day)
        rng = random.Random(RANDOM_SEED + 180)

        # Deduplicate & exclude all scenarios already in Days 1..existing_max_day
        seen_keys = set(used_keys)
        fresh = []
        for c in all_candidates:
            key = tuple(sorted([c["statement_a"].strip(), c["statement_b"].strip()]))
            if key in seen_keys:
                continue
            seen_keys.add(key)
            fresh.append(c)

        # Sort by quality score descending
        fresh.sort(key=lambda x: (-x.get("score", 0), x["statement_a"], x["statement_b"]))

        club_usage = defaultdict(int)
        max_club_uses = 24
        selected_new = []
        for cand in fresh:
            if len(selected_new) >= needed:
                break
            clubs_in = [
                ec for ec in ELITE_CLUBS if ec in cand["statement_a"] or ec in cand["statement_b"]
            ]
            if any(club_usage[c] >= max_club_uses for c in clubs_in):
                continue
            selected_new.append(cand)
            for c in clubs_in:
                club_usage[c] += 1

        if len(selected_new) < needed:
            chosen_keys = {
                tuple(sorted([p["statement_a"].strip(), p["statement_b"].strip()]))
                for p in selected_new
            }
            for cand in fresh:
                if len(selected_new) >= needed:
                    break
                key = tuple(sorted([cand["statement_a"].strip(), cand["statement_b"].strip()]))
                if key in chosen_keys:
                    continue
                selected_new.append(cand)
                chosen_keys.add(key)

        rng.shuffle(selected_new)
        fieldnames = existing_cols or [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "answer_details",
        ]
        new_rows = []
        for idx_p, p in enumerate(selected_new):
            gday = existing_max_day + idx_p + 1
            details = []
            for name in p["answer_names"]:
                pi = engine.player_info.get(name, {})
                details.append(
                    {
                        "name": name,
                        "nationality": pi.get("Nationality", ""),
                        "position": pi.get("Position", ""),
                        "market_value": pi.get("MarketValue", 0),
                        "detail_a": p["statement_a"],
                        "detail_b": p["statement_b"],
                        "detail_a_es": p["statement_a_es"],
                        "detail_b_es": p["statement_b_es"],
                    }
                )
            new_rows.append(
                {
                    "game_day": gday,
                    "category": p["category"],
                    "statement_a": p["statement_a"],
                    "statement_b": p["statement_b"],
                    "statement_a_es": p["statement_a_es"],
                    "statement_b_es": p["statement_b_es"],
                    "total_answers": p["total_answers"],
                    "answer_names": json.dumps(p["answer_names"], ensure_ascii=False),
                    "answer_details": json.dumps(details, ensure_ascii=False),
                }
            )

        with open(OUTPUT_CSV, "w", newline="", encoding="utf-8") as f:
            f.write(raw_prefix)
            writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
            writer.writerows(new_rows)
        from scripts.player_id_backfill import backfill_this_and_that_csv_player_ids

        backfill_this_and_that_csv_player_ids(OUTPUT_CSV)
        print(
            f"\n✅ Appended {len(new_rows)} puzzles (total {existing_max_day + len(new_rows)} days, preserved 1..{existing_max_day}) → {OUTPUT_CSV}"
        )
        return

    puzzles = engine.select_180_puzzles(all_candidates)

    # Inject player_info into write step so answer_details can be enriched
    for p in puzzles:
        details = []
        for name in p["answer_names"]:
            pi = engine.player_info.get(name, {})
            details.append(
                {
                    "name": name,
                    "nationality": pi.get("Nationality", ""),
                    "position": pi.get("Position", ""),
                    "market_value": pi.get("MarketValue", 0),
                    "detail_a": p["statement_a"],
                    "detail_b": p["statement_b"],
                    "detail_a_es": p["statement_a_es"],
                    "detail_b_es": p["statement_b_es"],
                }
            )
        p["answer_details_data"] = details

    # Write CSV (override write_csv to use enriched details)
    fieldnames = [
        "game_day",
        "category",
        "statement_a",
        "statement_b",
        "statement_a_es",
        "statement_b_es",
        "total_answers",
        "answer_names",
        "answer_details",
    ]
    with open(OUTPUT_CSV, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for p in puzzles:
            writer.writerow(
                {
                    "game_day": p["game_day"],
                    "category": p["category"],
                    "statement_a": p["statement_a"],
                    "statement_b": p["statement_b"],
                    "statement_a_es": p["statement_a_es"],
                    "statement_b_es": p["statement_b_es"],
                    "total_answers": p["total_answers"],
                    "answer_names": json.dumps(p["answer_names"], ensure_ascii=False),
                    "answer_details": json.dumps(
                        p.get("answer_details_data", []), ensure_ascii=False
                    ),
                }
            )
    from scripts.player_id_backfill import backfill_this_and_that_csv_player_ids

    backfill_this_and_that_csv_player_ids(OUTPUT_CSV)
    print(f"\n✅ Written {len(puzzles)} puzzles → {OUTPUT_CSV}")

    verify_output(OUTPUT_CSV)

    # Print sample puzzles
    print("\n=== Sample Puzzles (Days 1-5) ===")
    with open(OUTPUT_CSV, encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for i, row in enumerate(reader):
            if i >= 5:
                break
            print(f"\n  Day {row['game_day']} [{row['category']}]")
            print(f"  A: {row['statement_a']}")
            print(f"  B: {row['statement_b']}")
            names = json.loads(row["answer_names"])
            print(f"  Answers ({row['total_answers']}): {names}")


if __name__ == "__main__":
    main()

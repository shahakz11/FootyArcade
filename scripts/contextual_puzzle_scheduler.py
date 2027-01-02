#!/usr/bin/env python3
"""
scripts/contextual_puzzle_scheduler.py — Calendar-Aware Contextual Puzzle Scheduler
===================================================================================
Generates, audits, and maintains a deterministic 365-day puzzle schedule ledger
(`data/puzzle_schedule_ledger.json`) aligning daily puzzles across all active
`games.json` modes with real-world football fixtures while strictly enforcing
puzzle-ID and entity repeat freeze constraints and derby alternation.

Usage:
  python3 scripts/contextual_puzzle_scheduler.py --generate --min-forward-days 365
  python3 scripts/contextual_puzzle_scheduler.py --generate --days 365 --freeze-before 2026-12-19
  python3 scripts/contextual_puzzle_scheduler.py --audit-freeze
  python3 scripts/contextual_puzzle_scheduler.py --show-date 2026-10-26
"""

import argparse
import csv
import datetime
import json
import os
import re
import sys
import unicodedata
from collections import Counter, defaultdict

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
FIXTURES_FILE = os.path.join(DATA_DIR, "fixtures_calendar.json")
LEDGER_FILE = os.path.join(DATA_DIR, "puzzle_schedule_ledger.json")
GAMES_JSON_FILE = os.path.join(BASE_DIR, "games.json")

TOTAL_PUZZLES = 180  # fallback only when cycleDays is omitted in games.json
FREEZE_DAYS = 100
DEFAULT_MIN_FORWARD_DAYS = 365

# Narrowed lookahead windows for high-fanout multi-entity modes so Pass 1 rotation
# is not starved by 100-day lookahead across dozens of career clubs / nationalities.
MORE_OR_LESS_LOOKAHEAD_DAYS = 7
PASSPORT_FC_NAT_LOOKAHEAD_DAYS = 7
FOOTY_GRID_LOOKAHEAD_DAYS = 7

# Pool coverage & repeat-skew audit guardrails enforced by audit_schedule_freeze.
MIN_CYCLE_WINDOW_COVERAGE_RATIO = 0.65
MIN_EXTENDED_COVERAGE_RATIO = 0.90
MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE = 3
MAX_TRIPLE_REPEAT_PUZZLES_RATIO = 0.125

# Base Launch Date: 2026-07-27 (Playmaker Day 1)
DEFAULT_START_DATE = datetime.date(2026, 7, 27)

# Historical cutoff through which already-published ledger entries are preserved verbatim
# without retroactively flagging legacy pre-entity-freeze repeats.
LEGACY_ENTITY_FREEZE_CUTOFF = datetime.date(2026, 12, 19)

# Rollout cutoff for multi-entity freeze buckets (anyone_but_table_label, linem_up_club,
# this_and_that_statement) so already-published dates through this cutoff are preserved verbatim.
MULTI_ENTITY_FREEZE_CUTOFF = datetime.date(2026, 12, 24)

# Rollout cutoff for cross-mode player/club guards and more_or_less 7-day player freeze
# (advanced to 2027-01-01 after Wikimedia Commons P18 portrait migration updated the
# eligible more_or_less player pool so already-published dates through 2027-01-01 are preserved verbatim).
CROSS_MODE_FREEZE_CUTOFF = datetime.date(2027, 1, 1)

# Rollout cutoff for dynamic pool-derived freeze windows (passport_fc) and
# top_scorers_competition tracking so already-published dates through this cutoff
# are preserved verbatim.
DYNAMIC_ENTITY_FREEZE_CUTOFF = datetime.date(2026, 12, 26)

# Rollout cutoff for player_chain/teammates freeze buckets, raised top_transfers_nationality
# window, cross-mode clue-player spoiler guards, and adjacent-day cross-mode club guards.
EXTENDED_FREEZE_CUTOFF = datetime.date(2026, 12, 26)

# Rollout cutoff for footy_grid and career_flight entity freeze buckets so already-published
# dates through this cutoff are preserved verbatim.
FOOTY_GRID_CAREER_FLIGHT_CUTOFF = datetime.date(2027, 1, 2)

# Explicit exemptions for active modes in games.json that intentionally do not declare
# an entity freeze bucket in ENTITY_FREEZE_CONFIG (fail-closed by default).
ENTITY_FREEZE_EXEMPT_MODES = frozenset()

# Cross-mode player uniqueness minimum day gap across player-centric modes (blocks same-day and consecutive-day repeats).
CROSS_MODE_PLAYER_MIN_DAYS = 2

# Cross-mode club uniqueness minimum day gap across club-centric modes on non-matchdays.
CROSS_MODE_CLUB_MIN_DAYS = 2

# Module-level cache for deterministic More or Less 11-player chain extraction.
_MORE_OR_LESS_PLAYERS_CACHE = {}

# Legacy pre-launch filler offsets for historical dates prior to launch when no existing ledger exists
PRE_LAUNCH_FILLERS = {"club_connect": 121, "player_chain": 131, "passport_fc": 141}

# Per-mode entity repeat freeze configuration.
# Pools with >= 100 unique entities strictly enforce FREEZE_DAYS (100 days).
# Smaller pools enforce a deterministic high-water minimum gap with LRU fallback.
ENTITY_FREEZE_CONFIG = {
    "club_connect": {
        "game_id": "club_connect",
        "entity_type": "club",
        "min_days": FREEZE_DAYS,
    },
    "top_transfers_club": {
        "game_id": "top_transfers",
        "entity_type": "club",
        "min_days": FREEZE_DAYS,
    },
    "top_transfers_nationality": {
        "game_id": "top_transfers",
        "entity_type": "nationality",
        "min_days": 70,  # 50 unique even-slot nationalities (play_interval=2.0 -> 100d ceiling, 70d floor)
        "enforce_after": EXTENDED_FREEZE_CUTOFF,
    },
    "passport_fc": {
        "game_id": "passport_fc",
        "entity_type": "club",
        "min_days": 75,  # dynamically derived from 90 unique clubs (max freq 6, 90d ceiling)
        "pool_bounded": True,
        "enforce_after": DYNAMIC_ENTITY_FREEZE_CUTOFF,
    },
    "played_with": {
        "game_id": "played_with",
        "entity_type": "player",
        "min_days": FREEZE_DAYS,
    },
    "teammates": {
        "game_id": "teammates",
        "entity_type": "player",
        "min_days": FREEZE_DAYS,
        "enforce_after": EXTENDED_FREEZE_CUTOFF,
    },
    "player_chain": {
        "game_id": "player_chain",
        "entity_type": "player",
        "min_days": FREEZE_DAYS,
        "enforce_after": EXTENDED_FREEZE_CUTOFF,
    },
    "player_chain_constraint": {
        "game_id": "player_chain",
        "entity_type": "constraint",
        "min_days": 3,  # 330 unique step constraints across 360 puzzles, max freq 51 -> 7d ceiling
        "enforce_after": EXTENDED_FREEZE_CUTOFF,
    },
    "linem_up": {
        "game_id": "linem_up",
        "entity_type": "clash_pair",
        "min_days": 30,  # 171 unique canonical club clash pairs across 360 puzzles (max freq 12 -> 30d ceiling)
    },
    "linem_up_club": {
        "game_id": "linem_up",
        "entity_type": "club_secondary",
        "min_days": 3,  # 63 unique clubs, max freq 72 (manchester city) -> 5d theoretical ceiling
        "enforce_after": MULTI_ENTITY_FREEZE_CUTOFF,
    },
    "top_scorers": {
        "game_id": "top_scorers",
        "entity_type": "club",
        "min_days": FREEZE_DAYS,  # 262 unique club targets (+ 98 competition targets)
    },
    "top_scorers_competition": {
        "game_id": "top_scorers",
        "entity_type": "competition",
        "min_days": 7,  # 7 unique leagues across 98 competition targets (max freq 14)
        "enforce_after": DYNAMIC_ENTITY_FREEZE_CUTOFF,
    },
    "transfer_destination": {
        "game_id": "transfer_destination",
        "entity_type": "player",
        "min_days": FREEZE_DAYS,  # 360 unique player transfer paths
    },
    "anyone_but_table_label": {
        "game_id": "anyone_but",
        "entity_type": "table_label",
        "min_days": 14,  # 553 unique table labels across 360 puzzles, max freq 10 -> 36d ceiling
        "enforce_after": MULTI_ENTITY_FREEZE_CUTOFF,
    },
    "this_and_that_statement": {
        "game_id": "this_and_that",
        "entity_type": "statement",
        "min_days": 7,  # 89 unique statements across 360 puzzles, max freq 27 -> 13d ceiling
        "enforce_after": MULTI_ENTITY_FREEZE_CUTOFF,
    },
    "more_or_less_player": {
        "game_id": "more_or_less",
        "entity_type": "player",
        "min_days": 7,  # 1,171 unique players across 365 11-node chains (max freq 11)
        "enforce_after": CROSS_MODE_FREEZE_CUTOFF,
    },
    "career_flight": {
        "game_id": "career_flight",
        "entity_type": "player",
        "min_days": FREEZE_DAYS,  # 360 unique player career routes (reuses daily_destination_games.csv)
        "enforce_after": FOOTY_GRID_CAREER_FLIGHT_CUTOFF,
    },
    "footy_grid_club": {
        "game_id": "footy_grid",
        "entity_type": "club_secondary",
        "min_days": 2,  # 45 unique clubs across 360 grids (~4.3 clubs/grid, max freq 56 -> 6d ceiling)
        "enforce_after": FOOTY_GRID_CAREER_FLIGHT_CUTOFF,
    },
    "footy_grid_nationality": {
        "game_id": "footy_grid",
        "entity_type": "nationality",
        "min_days": 3,  # 21 unique nations across 252/360 grids (max freq 48 -> 7d freq cap)
        "enforce_after": FOOTY_GRID_CAREER_FLIGHT_CUTOFF,
    },
}

COMPETITION_CANONICAL_ALIASES = {
    "champions league": [
        "uefa champions league",
        "uefa-champions-league",
        "ucl",
        "cl",
    ],
    "premier league": ["premier-league", "epl", "english premier league"],
    "la liga": ["laliga", "primera division"],
    "serie a": ["serie-a"],
    "bundesliga": ["1 bundesliga"],
    "ligue 1": ["ligue-1"],
    "europa league": ["uefa europa league", "uefa-europa-league", "uel"],
    "conference league": ["uefa conference league", "uefa europa conference league", "uecl"],
    "uefa super cup": ["uefa-super-cup", "european super cup"],
    "fa cup": ["fa-cup", "english fa cup"],
    "copa del rey": ["copa-del-rey", "spanish copa del rey"],
    "dfb pokal": ["dfb-pokal", "german dfb pokal", "german cup"],
    "coppa italia": ["coppa-italia", "italian cup"],
    "coupe de france": ["coupe-de-france", "french cup"],
    "nations league": ["uefa nations league", "international"],
    "afc asian cup": ["asian cup", "afc-asian-cup"],
    "concacaf gold cup": ["gold cup", "concacaf-gold-cup"],
    "afcon": ["africa cup of nations", "caf afcon", "copa africana de naciones"],
    "brasileirao": ["brasileirão", "campeonato brasileiro", "serie a brazil", "brazilian serie a"],
    "copa libertadores": ["conmebol libertadores", "libertadores"],
    "argentine primera division": [
        "argentine primera división",
        "liga profesional",
        "primera division argentina",
    ],
}

# Domestic cups do not have dedicated competition-level entries in daily_scorers_games.csv;
# fall back to their parent top-flight league's competition puzzles when club targets are
# unavailable or on competition-level cup final milestones.
DOMESTIC_CUP_FALLBACK_LEAGUE = {
    "fa cup": "premier league",
    "copa del rey": "la liga",
    "dfb pokal": "bundesliga",
    "coppa italia": "serie a",
    "coupe de france": "ligue 1",
}

INTERNATIONAL_COMPETITIONS = {
    "international",
    "nations league",
    "afc asian cup",
    "concacaf gold cup",
    "afcon",
}

# Deterministic competition-to-clubs fallback mapping (canonical names from all_clubs.json)
# used when a fixture is a competition milestone without named clubs yet.
COMPETITION_FALLBACK_CLUBS = {
    "champions league": (
        "Real Madrid",
        "Bayern Munich",
        "AC Milan",
        "Liverpool",
        "Barcelona",
        "Inter",
        "Ajax",
        "Manchester United",
        "Juventus",
        "Chelsea",
        "Benfica",
        "Porto",
        "Borussia Dortmund",
        "Paris Saint-Germain",
        "Arsenal",
        "Manchester City",
        "Atletico Madrid",
        "Celtic",
        "PSV Eindhoven",
        "Feyenoord",
        "Napoli",
        "RB Leipzig",
        "AS Monaco",
        "Bayer Leverkusen",
        "Galatasaray",
        "Rangers",
        "Bologna",
        "Girona",
        "Lens",
        "Besiktas",
    ),
    "europa league": (
        "Sevilla",
        "Eintracht Frankfurt",
        "Atalanta",
        "Villarreal",
        "Roma",
        "Lazio",
        "Marseille",
        "Lyon",
        "Sporting CP",
        "Tottenham",
        "Manchester United",
        "Porto",
        "Benfica",
        "Ajax",
        "Bayer Leverkusen",
        "Real Betis",
        "Real Sociedad",
        "Athletic Club",
        "Fenerbahçe",
        "Galatasaray",
        "West Ham United",
        "Fiorentina",
        "Valencia",
        "Lille",
        "Rangers",
        "Braga",
        "Freiburg",
        "Besiktas",
        "Toulouse",
        "Celta Vigo",
        "Brighton",
        "Nice",
    ),
    "conference league": (
        "Roma",
        "West Ham United",
        "Fiorentina",
        "Chelsea",
        "Real Betis",
        "Aston Villa",
        "Lille",
        "Feyenoord",
        "Marseille",
        "Lazio",
        "Villarreal",
        "Eintracht Frankfurt",
        "Fenerbahçe",
        "Ajax",
        "Crystal Palace",
        "Nottingham Forest",
        "Brighton",
        "Nice",
        "Real Sociedad",
        "Galatasaray",
        "Rayo Vallecano",
        "R. Strasbourg",
        "Mainz 05",
        "Freiburg",
        "Besiktas",
        "Celta Vigo",
        "Braga",
        "Toulouse",
    ),
    "uefa super cup": (
        "Real Madrid",
        "Barcelona",
        "AC Milan",
        "Liverpool",
        "Atletico Madrid",
        "Bayern Munich",
        "Chelsea",
        "Ajax",
        "Juventus",
        "Manchester City",
        "Paris Saint-Germain",
        "Sevilla",
        "Manchester United",
        "Inter",
        "Porto",
        "Valencia",
        "Atalanta",
        "Eintracht Frankfurt",
        "Villarreal",
        "Galatasaray",
        "Aston Villa",
        "Lazio",
        "Borussia Dortmund",
        "Arsenal",
        "Nottingham Forest",
        "Rangers",
        "Feyenoord",
    ),
    "fa cup": (
        "Arsenal",
        "Manchester United",
        "Chelsea",
        "Liverpool",
        "Tottenham",
        "Manchester City",
        "Aston Villa",
        "Newcastle United",
        "Everton",
        "West Ham United",
        "Leicester City",
        "Nottingham Forest",
        "Crystal Palace",
        "Brighton",
        "Fulham",
        "Leeds United",
    ),
    "copa del rey": (
        "Barcelona",
        "Athletic Club",
        "Real Madrid",
        "Atletico Madrid",
        "Valencia",
        "Sevilla",
        "Real Sociedad",
        "Real Betis",
        "Villarreal",
    ),
    "dfb pokal": (
        "Bayern Munich",
        "Eintracht Frankfurt",
        "Borussia Dortmund",
        "Bayer Leverkusen",
        "RB Leipzig",
        "Stuttgart",
        "Wolfsburg",
        "Schalke",
        "Borussia Mönchengladbach",
        "Hoffenheim",
    ),
    "coppa italia": (
        "Juventus",
        "Roma",
        "Inter",
        "Lazio",
        "Fiorentina",
        "Napoli",
        "AC Milan",
        "Atalanta",
        "Sampdoria",
    ),
    "coupe de france": (
        "Paris Saint-Germain",
        "Marseille",
        "Lyon",
        "AS Monaco",
        "Lille",
        "Nice",
    ),
    "copa libertadores": (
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
    ),
    "premier league": (
        "Arsenal",
        "Manchester City",
        "Liverpool",
        "Chelsea",
        "Manchester United",
        "Tottenham",
        "Aston Villa",
        "Newcastle United",
        "Everton",
        "West Ham United",
        "Brighton",
        "Crystal Palace",
        "Nottingham Forest",
        "Fulham",
        "Wolves",
        "Leicester City",
        "Leeds United",
    ),
    "la liga": (
        "Real Madrid",
        "Barcelona",
        "Atletico Madrid",
        "Athletic Club",
        "Real Sociedad",
        "Real Betis",
        "Sevilla",
        "Villarreal",
        "Valencia",
        "Celta Vigo",
        "Girona",
        "Espanyol",
        "Rayo Vallecano",
        "Osasuna",
        "Mallorca",
        "Getafe",
    ),
    "serie a": (
        "Inter",
        "AC Milan",
        "Juventus",
        "Napoli",
        "Roma",
        "Lazio",
        "Atalanta",
        "Fiorentina",
        "Bologna",
        "Torino",
        "Genoa",
        "Udinese",
        "Parma",
        "Cagliari",
        "Sampdoria",
    ),
    "bundesliga": (
        "Bayern Munich",
        "Borussia Dortmund",
        "Bayer Leverkusen",
        "RB Leipzig",
        "Eintracht Frankfurt",
        "Stuttgart",
        "Freiburg",
        "Wolfsburg",
        "Borussia Mönchengladbach",
        "Hoffenheim",
        "Mainz 05",
        "Werder Bremen",
        "Augsburg",
        "Union Berlin",
        "Schalke",
    ),
    "ligue 1": (
        "Paris Saint-Germain",
        "Marseille",
        "Lyon",
        "AS Monaco",
        "Lille",
        "Nice",
        "Lens",
        "R. Strasbourg",
        "Rennes",
        "Toulouse",
        "Nantes",
        "Brest",
    ),
}

try:
    from scripts.alias_utils import normalize_text as _shared_normalize_text
except ImportError:
    try:
        from alias_utils import normalize_text as _shared_normalize_text
    except ImportError:
        _shared_normalize_text = None

try:
    from scripts.nationality_utils import (
        get_nation_from_demonym as _get_nation_from_demonym,
        is_known_nationality as _is_known_nationality,
        normalize_nationality as _shared_normalize_nationality,
    )
except ImportError:
    try:
        from nationality_utils import (
            get_nation_from_demonym as _get_nation_from_demonym,
            is_known_nationality as _is_known_nationality,
            normalize_nationality as _shared_normalize_nationality,
        )
    except ImportError:
        _get_nation_from_demonym = None
        _is_known_nationality = None
        _shared_normalize_nationality = None

try:
    from scripts.sync_fixtures_calendar import (
        HOOK_ES_MAP as HOOK_ES_MAP,
        HOOK_PT_MAP as HOOK_PT_MAP,
        SOUTH_AMERICAN_TOP_TEAMS as _SYNC_SOUTH_AMERICAN_TOP_TEAMS,
        TOP_TEAMS as _SYNC_TOP_TEAMS,
        fixture_prestige_tier,
        generate_hook_es,
        generate_hook_pt,
        normalize_club_name as _canonical_club_display,
    )
except ImportError:
    from sync_fixtures_calendar import (
        HOOK_ES_MAP as HOOK_ES_MAP,
        HOOK_PT_MAP as HOOK_PT_MAP,
        SOUTH_AMERICAN_TOP_TEAMS as _SYNC_SOUTH_AMERICAN_TOP_TEAMS,
        TOP_TEAMS as _SYNC_TOP_TEAMS,
        fixture_prestige_tier,
        generate_hook_es,
        generate_hook_pt,
        normalize_club_name as _canonical_club_display,
    )


def _normalize_text(value):
    """Normalize text to lowercase ASCII alphanumeric tokens."""
    if not value:
        return ""
    if _shared_normalize_text is not None:
        return _shared_normalize_text(
            value,
            strip_invisible=False,
            latin_map=None,
            unicode_form="NFKD",
            ascii_only=True,
            lowercase=True,
            punctuation_mode="non_alnum",
            collapse_whitespace=True,
        )
    text = unicodedata.normalize("NFKD", str(value))
    text = text.encode("ascii", "ignore").decode("ascii").lower()
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _build_alias_lookup(alias_map):
    lookup = {}
    for canonical, aliases in alias_map.items():
        norm_canon = _normalize_text(canonical)
        lookup[norm_canon] = norm_canon
        for alias in aliases:
            lookup[_normalize_text(alias)] = norm_canon
    return lookup


_COMP_ALIAS_LOOKUP = _build_alias_lookup(COMPETITION_CANONICAL_ALIASES)


def canonicalize_club_name(name):
    """Return a canonical club key for matching across CSVs and fixtures using the shared normalizer."""
    if not name:
        return ""
    resolved = _canonical_club_display(name) if _canonical_club_display is not None else name
    return _normalize_text(resolved or name)


def canonicalize_nationality(name):
    """Return a canonical nationality key."""
    if not name:
        return ""
    resolved = (
        _shared_normalize_nationality(name) if _shared_normalize_nationality is not None else name
    )
    return _normalize_text(resolved or name)


def canonicalize_competition_name(name):
    """Return a canonical competition key across fixtures, Top Scorers, and Lin'em Up."""
    norm = _normalize_text(name)
    if not norm:
        return ""
    if norm in _COMP_ALIAS_LOOKUP:
        return _COMP_ALIAS_LOOKUP[norm]
    for alias_norm, canon in sorted(_COMP_ALIAS_LOOKUP.items(), key=lambda kv: -len(kv[0])):
        if len(alias_norm) >= 4 and alias_norm in norm:
            return canon
    return norm


def _resolve_hook_es(hook_en, competition="", explicit_hook_es=None, clash_name=""):
    """Return a non-empty Spanish matchday hook for a fixture."""
    explicit = str(explicit_hook_es or "").strip()
    if explicit:
        return explicit
    return generate_hook_es(hook_en, clash_name=clash_name, competition=competition)


def _resolve_hook_pt(hook_en, competition="", explicit_hook_pt=None, clash_name=""):
    """Return a non-empty Brazilian Portuguese matchday hook for a fixture."""
    explicit = str(explicit_hook_pt or "").strip()
    if explicit:
        return explicit
    return generate_hook_pt(hook_en, clash_name=clash_name, competition=competition)


def _parse_date(value):
    """Parse a YYYY-MM-DD string or datetime.date into datetime.date."""
    if value is None:
        return None
    if isinstance(value, datetime.datetime):
        return value.date()
    if isinstance(value, datetime.date):
        return value
    return datetime.date.fromisoformat(str(value).strip())


def _utc_today():
    """Return the current UTC calendar date."""
    return datetime.datetime.now(datetime.UTC).date()


def _ensure_csv_field_limit():
    """Raise CSV field size limit so large JSON columns can be parsed safely."""
    limit = sys.maxsize
    while True:
        try:
            csv.field_size_limit(limit)
            return
        except OverflowError:
            limit = limit // 10


def load_active_games(games_json_path=None):
    """
    Load all active daily modes (status != 'coming_soon') from games.json.
    Returns a list of dicts: [{'id': str, 'launch_date': datetime.date, 'cycle_days': int}, ...].
    """
    path = games_json_path or GAMES_JSON_FILE
    if not os.path.exists(path):
        return []
    try:
        with open(path, encoding="utf-8") as f:
            games = json.load(f)
    except Exception as e:
        print(f"⚠️ Error loading {path}: {e}")
        return []

    active = []
    for g in games:
        gid = g.get("id")
        if not gid or g.get("status") == "coming_soon":
            continue
        raw_launch = g.get("launchDate")
        launch_date = _parse_date(raw_launch) if raw_launch else DEFAULT_START_DATE
        raw_cycle = g.get("cycleDays")
        cycle_days = (
            int(raw_cycle) if raw_cycle is not None and int(raw_cycle) > 0 else TOTAL_PUZZLES
        )
        active.append(
            {
                "id": gid,
                "launch_date": launch_date,
                "cycle_days": cycle_days,
            }
        )
    return active


def load_game_cycle_days(games_json_path=None):
    """Load per-game cycleDays from games.json for all active games."""
    return {g["id"]: g["cycle_days"] for g in load_active_games(games_json_path)}


def _canonicalize_matchday_context(ctx):
    """Return a copy of matchday_context with club names normalized to canonical all_clubs.json names."""
    if not isinstance(ctx, dict):
        return ctx
    out = dict(ctx)
    comp = canonicalize_competition_name(out.get("competition", ""))
    if comp in INTERNATIONAL_COMPETITIONS or _canonical_club_display is None:
        return out
    replacements = {}
    for field in ("home_club", "away_club", "featured_club"):
        raw_val = out.get(field)
        if isinstance(raw_val, str) and raw_val.strip():
            canon_val = _canonical_club_display(raw_val)
            if canon_val and canon_val != raw_val:
                replacements[raw_val] = canon_val
                out[field] = canon_val
    clash = out.get("clash_name")
    if isinstance(clash, str) and replacements:
        for old_name, new_name in replacements.items():
            clash = clash.replace(old_name, new_name)
        out["clash_name"] = clash
    return out


def load_fixtures_map(fixtures_path=None):
    """Load fixtures mapped by YYYY-MM-DD as ordered lists (ranked primary -> secondary)."""
    path = fixtures_path or FIXTURES_FILE
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            fixtures = json.load(f)
            grouped = defaultdict(list)
            for fx in fixtures:
                if isinstance(fx, dict) and "date" in fx:
                    grouped[fx["date"]].append(fx)
            return dict(grouped)
    except Exception as e:
        print(f"⚠️ Error loading {path}: {e}")
        return {}


def load_existing_ledger(ledger_path=None):
    """Load an existing schedule ledger JSON if present."""
    path = ledger_path or LEDGER_FILE
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception as e:
        print(f"⚠️ Error loading {path}: {e}")
        return {}


_CACHED_PKL_CAREER_CLUBS = {}


def _load_pkl_career_clubs_cached(root):
    """Lazily load and cache {pid_str: set(canon_clubs)} from .player_career_db.pkl if present."""
    pkl_path = os.path.join(root, ".player_career_db.pkl")
    if not os.path.exists(pkl_path):
        return {}
    try:
        mtime = os.path.getmtime(pkl_path)
    except OSError:
        return {}
    cache_key = (os.path.abspath(pkl_path), mtime)
    cached = _CACHED_PKL_CAREER_CLUBS.get(cache_key)
    if cached is not None:
        return cached
    import pickle

    pid_map = {}
    try:
        with open(pkl_path, "rb") as f:
            pkl_data = pickle.load(f)
        if isinstance(pkl_data, tuple) and len(pkl_data) >= 5 and isinstance(pkl_data[4], dict):
            # pkl_data[4] is entity_id -> set/list of raw club names
            club_canon_cache = {}
            for raw_pid, raw_clubs in pkl_data[4].items():
                pid_str = str(raw_pid).strip()
                if not pid_str or not raw_clubs:
                    continue
                cset = set()
                for rc in raw_clubs:
                    rc_s = str(rc or "")
                    c = club_canon_cache.get(rc_s)
                    if c is None:
                        c = canonicalize_club_name(rc_s)
                        club_canon_cache[rc_s] = c
                    if c:
                        cset.add(c)
                if cset:
                    pid_map[pid_str] = cset
    except Exception:
        return {}
    _CACHED_PKL_CAREER_CLUBS[cache_key] = pid_map
    return pid_map


_CACHED_PLAYER_CAREER_CLUBS = {}


def _load_player_career_clubs(root):
    """Load canonical career clubs per player_id (and normalized name fallback) from
    local data/player_career_stats_summary.json, historical_careers.json, and
    (when present) .player_career_db.pkl."""
    pkl_path = os.path.join(root, ".player_career_db.pkl")
    pcs_path = os.path.join(root, "data", "player_career_stats_summary.json")
    hc_path = os.path.join(root, "historical_careers.json")

    def _safe_mtime(path):
        try:
            return os.path.getmtime(path) if os.path.exists(path) else None
        except OSError:
            return None

    cache_key = (
        os.path.abspath(root),
        _safe_mtime(pkl_path),
        _safe_mtime(pcs_path),
        _safe_mtime(hc_path),
    )
    cached = _CACHED_PLAYER_CAREER_CLUBS.get(cache_key)
    if cached is not None:
        return cached

    pid_to_clubs = defaultdict(set)
    name_to_clubs = defaultdict(set)

    for pid_str, cset in _load_pkl_career_clubs_cached(root).items():
        pid_to_clubs[pid_str].update(cset)

    if os.path.exists(pcs_path):
        try:
            with open(pcs_path, encoding="utf-8") as f:
                pcs_data = json.load(f)
            profiles = pcs_data.get("profiles", pcs_data) if isinstance(pcs_data, dict) else {}
            if isinstance(profiles, dict):
                for raw_pid, prof in profiles.items():
                    if not isinstance(prof, dict):
                        continue
                    pid_str = str(prof.get("player_id") or raw_pid or "").strip()
                    club_obj = prof.get("club") or {}
                    if not isinstance(club_obj, dict):
                        continue
                    raw_clubs = list(club_obj.get("clubs") or [])
                    primary_club = club_obj.get("primary_club")
                    if primary_club:
                        raw_clubs.append(primary_club)
                    canon_set = set()
                    for item in raw_clubs:
                        raw_name = (
                            item.get("club") or item.get("name") if isinstance(item, dict) else item
                        )
                        c = canonicalize_club_name(str(raw_name or ""))
                        if c:
                            canon_set.add(c)
                    if canon_set:
                        if pid_str:
                            pid_to_clubs[pid_str].update(canon_set)
                        norm_name = _normalize_text(prof.get("name") or "")
                        if norm_name:
                            name_to_clubs[norm_name].update(canon_set)
        except (OSError, json.JSONDecodeError):
            pass

    hc_path = os.path.join(root, "historical_careers.json")
    if os.path.exists(hc_path):
        try:
            with open(hc_path, encoding="utf-8") as f:
                hc_data = json.load(f)
            if isinstance(hc_data, dict):
                for player_name, entry in hc_data.items():
                    if not isinstance(entry, dict):
                        continue
                    canon_set = set()
                    for item in entry.get("clubs") or []:
                        raw_name = (
                            item.get("club") or item.get("name") if isinstance(item, dict) else item
                        )
                        c = canonicalize_club_name(str(raw_name or ""))
                        if c:
                            canon_set.add(c)
                    if not canon_set:
                        continue
                    raw_pid = entry.get("player_id")
                    if raw_pid is not None and str(raw_pid).strip():
                        pid_to_clubs[str(raw_pid).strip()].update(canon_set)
                    norm_name = _normalize_text(player_name)
                    if norm_name:
                        name_to_clubs[norm_name].update(canon_set)
        except (OSError, json.JSONDecodeError):
            pass

    result = (pid_to_clubs, name_to_clubs)
    _CACHED_PLAYER_CAREER_CLUBS[cache_key] = result
    return result


def load_puzzle_metadata(base_dir=None):
    """
    Scans game CSVs to build deterministic metadata lookups for entity freeze
    enforcement and matchday alignment across supported Arcade modes.
    """
    _ensure_csv_field_limit()
    root = base_dir or BASE_DIR

    transfer_club_puzzles = defaultdict(list)
    puzzle_to_transfer_club = {}
    puzzle_to_transfer_club_raw = {}

    transfer_nat_puzzles = defaultdict(list)
    puzzle_to_transfer_nat = {}
    puzzle_to_transfer_nat_raw = {}

    scorers_comp_puzzles = defaultdict(list)
    scorers_club_puzzles = defaultdict(list)
    scorers_nat_counts = defaultdict(Counter)
    puzzle_to_scorers_nats_raw = defaultdict(set)
    puzzle_to_scorers_club = {}
    puzzle_to_scorers_club_raw = {}
    puzzle_to_scorers_comp = {}
    puzzle_to_scorers_comp_raw = {}

    passport_club_puzzles = defaultdict(list)
    puzzle_to_passport_club = {}
    puzzle_to_passport_club_raw = {}
    passport_nat_counts = defaultdict(Counter)
    puzzle_to_passport_nats_raw = defaultdict(set)

    linem_up_clash_puzzles = defaultdict(list)
    linem_up_club_puzzles = defaultdict(list)
    linem_up_comp_puzzles = defaultdict(list)
    linem_up_nat_hidden_counts = defaultdict(Counter)
    linem_up_nat_total_counts = defaultdict(Counter)
    puzzle_to_linem_up_nats_raw = defaultdict(set)
    puzzle_to_linem_up_clash = {}
    puzzle_to_linem_up_clash_raw = {}
    puzzle_to_linem_up_clubs = {}
    puzzle_to_linem_up_clubs_raw = {}

    destination_club_puzzles = defaultdict(list)
    destination_pair_puzzles = defaultdict(list)
    destination_puzzle_clubs_raw = defaultdict(set)
    destination_nat_puzzles = defaultdict(list)
    puzzle_to_destination_nats_raw = defaultdict(set)
    puzzle_to_destination_player_id = {}
    puzzle_to_destination_player_name = {}
    played_with_club_counts = defaultdict(Counter)
    played_with_career_club_puzzles = defaultdict(set)
    played_with_nat_puzzles = defaultdict(list)
    puzzle_to_played_with_nats_raw = defaultdict(set)
    puzzle_to_played_with_mystery_id = {}
    puzzle_to_played_with_mystery_name = {}
    puzzle_to_played_with_clue_players = defaultdict(list)
    played_with_clue_seen = defaultdict(set)
    teammates_club_counts = defaultdict(Counter)
    teammates_career_club_puzzles = defaultdict(set)
    teammates_nat_puzzles = defaultdict(list)
    puzzle_to_teammates_nats_raw = defaultdict(set)
    puzzle_to_teammates_player_id = {}
    puzzle_to_teammates_player_name = {}
    puzzle_to_teammates_clue_players = defaultdict(list)
    teammates_clue_seen = defaultdict(set)
    career_pid_clubs, career_name_clubs = _load_player_career_clubs(root)

    player_chain_club_puzzles = defaultdict(list)
    player_chain_pair_puzzles = defaultdict(list)
    player_chain_puzzle_clubs_raw = defaultdict(set)
    player_chain_nat_puzzles = defaultdict(list)
    puzzle_to_player_chain_nats_raw = defaultdict(set)
    puzzle_to_player_chain_player_id = {}
    puzzle_to_player_chain_player_name = {}
    puzzle_to_player_chain_constraints = defaultdict(list)

    anyone_but_club_puzzles = defaultdict(list)
    anyone_but_pair_puzzles = defaultdict(list)
    anyone_but_dual_club_puzzles = defaultdict(list)
    anyone_but_puzzle_clubs_raw = defaultdict(set)
    anyone_but_puzzle_pairs_raw = defaultdict(set)
    anyone_but_nat_puzzles = defaultdict(list)
    puzzle_to_anyone_but_nats_raw = defaultdict(set)
    puzzle_to_anyone_but_labels = defaultdict(list)
    puzzle_to_anyone_but_player_id = {}
    puzzle_to_anyone_but_player_name = {}

    this_and_that_club_puzzles = defaultdict(list)
    this_and_that_pair_puzzles = defaultdict(list)
    this_and_that_puzzle_clubs_raw = defaultdict(set)
    this_and_that_nat_puzzles = defaultdict(list)
    puzzle_to_this_and_that_nats_raw = defaultdict(set)
    puzzle_to_this_and_that_statements = defaultdict(list)

    footy_grid_club_puzzles = defaultdict(list)
    footy_grid_pair_puzzles = defaultdict(list)
    footy_grid_puzzle_clubs_raw = defaultdict(set)
    puzzle_to_footy_grid_clubs_ordered = {}
    puzzle_to_footy_grid_clubs_raw = {}
    footy_grid_nat_puzzles = defaultdict(list)
    puzzle_to_footy_grid_nats_set = defaultdict(set)
    puzzle_to_footy_grid_nats_ordered = {}
    puzzle_to_footy_grid_nats_raw = {}

    # 1. daily_transfer_games.csv (top_transfers odd slots + club_connect)
    transfers_path = os.path.join(root, "daily_transfer_games.csv")
    if os.path.exists(transfers_path):
        with open(transfers_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                raw_club = (r.get("selected_club") or "").strip()
                canon_club = canonicalize_club_name(raw_club)
                pnum = int(r.get("game_day", 1))
                if canon_club:
                    puzzle_to_transfer_club[pnum] = canon_club
                    puzzle_to_transfer_club_raw[pnum] = raw_club
                    if pnum not in transfer_club_puzzles[canon_club]:
                        transfer_club_puzzles[canon_club].append(pnum)

    # 2. daily_nationality_transfer_games.csv (top_transfers even slots)
    transfers_nat_path = os.path.join(root, "daily_nationality_transfer_games.csv")
    if os.path.exists(transfers_nat_path):
        with open(transfers_nat_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                raw_nat = (r.get("selected_nationality") or "").strip()
                canon_nat = canonicalize_nationality(raw_nat)
                pnum = int(r.get("game_day", 1))
                if canon_nat:
                    puzzle_to_transfer_nat[pnum] = canon_nat
                    puzzle_to_transfer_nat_raw[pnum] = raw_nat
                    if pnum not in transfer_nat_puzzles[canon_nat]:
                        transfer_nat_puzzles[canon_nat].append(pnum)

    # 3. daily_scorers_games.csv (top_scorers: club targets + competition targets)
    scorers_path = os.path.join(root, "daily_scorers_games.csv")
    if os.path.exists(scorers_path):
        with open(scorers_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                target = (r.get("selected_target") or "").strip()
                pnum = int(r.get("game_day", 1))
                club_match = re.match(r"^(.*?)\s*\(\d{4}\s*[–—-]\s*\d{4}\)\s*$", target)
                if club_match:
                    raw_club = club_match.group(1).strip()
                    canon_club = canonicalize_club_name(raw_club)
                    if canon_club:
                        puzzle_to_scorers_club[pnum] = canon_club
                        puzzle_to_scorers_club_raw[pnum] = raw_club
                        if pnum not in scorers_club_puzzles[canon_club]:
                            scorers_club_puzzles[canon_club].append(pnum)
                else:
                    canon_comp = canonicalize_competition_name(target)
                    if canon_comp:
                        puzzle_to_scorers_comp[pnum] = canon_comp
                        puzzle_to_scorers_comp_raw[pnum] = target
                        if pnum not in scorers_comp_puzzles[canon_comp]:
                            scorers_comp_puzzles[canon_comp].append(pnum)
                canon_nat = canonicalize_nationality((r.get("nationality") or "").strip())
                if canon_nat:
                    scorers_nat_counts[canon_nat][pnum] += 1
                    puzzle_to_scorers_nats_raw[pnum].add(canon_nat)
        for cup_comp, league_comp in DOMESTIC_CUP_FALLBACK_LEAGUE.items():
            if not scorers_comp_puzzles.get(cup_comp) and scorers_comp_puzzles.get(league_comp):
                scorers_comp_puzzles[cup_comp] = list(scorers_comp_puzzles[league_comp])

    # 4. daily_passport_fc_games.csv (passport_fc)
    passport_path = os.path.join(root, "daily_passport_fc_games.csv")
    if os.path.exists(passport_path):
        with open(passport_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                raw_club = (r.get("club") or "").strip()
                canon_club = canonicalize_club_name(raw_club)
                pnum = int(r.get("game_day", 1))
                if canon_club:
                    puzzle_to_passport_club[pnum] = canon_club
                    puzzle_to_passport_club_raw[pnum] = raw_club
                    if pnum not in passport_club_puzzles[canon_club]:
                        passport_club_puzzles[canon_club].append(pnum)
                canon_nat = canonicalize_nationality((r.get("nationality") or "").strip())
                if canon_nat:
                    passport_nat_counts[canon_nat][pnum] += 1
                    puzzle_to_passport_nats_raw[pnum].add(canon_nat)

    # 5. daily_linem_up_games.csv (linem_up)
    linem_up_path = os.path.join(root, "daily_linem_up_games.csv")
    if os.path.exists(linem_up_path):
        with open(linem_up_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pnum = int(r.get("game_day", 1))
                raw_home = (r.get("home_club_name") or "").strip()
                raw_away = (r.get("away_club_name") or "").strip()
                home = canonicalize_club_name(raw_home)
                away = canonicalize_club_name(raw_away)
                comp = canonicalize_competition_name(
                    r.get("competition_name") or r.get("competition") or ""
                )
                if home and away:
                    clash_key = tuple(sorted([home, away]))
                    puzzle_to_linem_up_clash[pnum] = clash_key
                    raw_pair = sorted([raw_home or home, raw_away or away])
                    puzzle_to_linem_up_clash_raw[pnum] = f"{raw_pair[0]} vs {raw_pair[1]}"
                    if pnum not in linem_up_clash_puzzles[clash_key]:
                        linem_up_clash_puzzles[clash_key].append(pnum)
                lu_clubs = []
                lu_clubs_raw = {}
                for canon_c, raw_c in ((home, raw_home), (away, raw_away)):
                    if canon_c:
                        if canon_c not in lu_clubs:
                            lu_clubs.append(canon_c)
                            lu_clubs_raw[canon_c] = raw_c or canon_c
                        if pnum not in linem_up_club_puzzles[canon_c]:
                            linem_up_club_puzzles[canon_c].append(pnum)
                if lu_clubs:
                    puzzle_to_linem_up_clubs[pnum] = tuple(lu_clubs)
                    puzzle_to_linem_up_clubs_raw[pnum] = lu_clubs_raw
                if comp and pnum not in linem_up_comp_puzzles[comp]:
                    linem_up_comp_puzzles[comp].append(pnum)
                for lineup_col in ("home_lineup", "away_lineup"):
                    raw_lineup = (r.get(lineup_col) or "").strip()
                    if not raw_lineup:
                        continue
                    try:
                        parsed_lineup = json.loads(raw_lineup)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(parsed_lineup, list):
                        continue
                    for player_obj in parsed_lineup:
                        if not isinstance(player_obj, dict):
                            continue
                        canon_nat = canonicalize_nationality(
                            (player_obj.get("nationality") or "").strip()
                        )
                        if canon_nat:
                            linem_up_nat_total_counts[canon_nat][pnum] += 1
                            if player_obj.get("is_hidden"):
                                linem_up_nat_hidden_counts[canon_nat][pnum] += 1
                            puzzle_to_linem_up_nats_raw[pnum].add(canon_nat)

    # 6. daily_destination_games.csv (transfer_destination)
    destination_path = os.path.join(root, "daily_destination_games.csv")
    if os.path.exists(destination_path):
        with open(destination_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pnum = int(r.get("game_day", 1))
                pid = str(r.get("player_id") or "").strip()
                pname = (r.get("player_name") or "").strip()
                if pid and pnum not in puzzle_to_destination_player_id:
                    puzzle_to_destination_player_id[pnum] = pid
                    puzzle_to_destination_player_name[pnum] = pname or pid
                canon_nat = canonicalize_nationality(
                    (r.get("country_of_citizenship") or "").strip()
                )
                if canon_nat:
                    puzzle_to_destination_nats_raw[pnum].add(canon_nat)
                    if pnum not in destination_nat_puzzles[canon_nat]:
                        destination_nat_puzzles[canon_nat].append(pnum)
                for col in ("from_club_name", "to_club_name"):
                    c = canonicalize_club_name(r.get(col, ""))
                    if c:
                        destination_puzzle_clubs_raw[pnum].add(c)
                        if pnum not in destination_club_puzzles[c]:
                            destination_club_puzzles[c].append(pnum)

        for pnum, clubs_set in destination_puzzle_clubs_raw.items():
            sorted_clubs = sorted(clubs_set)
            for i in range(len(sorted_clubs)):
                for j in range(i + 1, len(sorted_clubs)):
                    pair_key = (sorted_clubs[i], sorted_clubs[j])
                    destination_pair_puzzles[pair_key].append(pnum)
        sa_canon_clubs = {canonicalize_club_name(c) for c in _SYNC_SOUTH_AMERICAN_TOP_TEAMS if c}
        for pnum, pid in sorted(puzzle_to_destination_player_id.items()):
            direct_clubs = destination_puzzle_clubs_raw.get(pnum, set())
            for c in sorted(career_pid_clubs.get(pid, ())):
                if c in direct_clubs or c not in sa_canon_clubs:
                    continue
                if _is_known_nationality is not None and _is_known_nationality(c):
                    continue
                if pnum not in destination_club_puzzles[c]:
                    destination_club_puzzles[c].append(pnum)

    # 7. daily_played_with_games.csv (played_with)
    played_with_path = os.path.join(root, "daily_played_with_games.csv")
    if os.path.exists(played_with_path):
        with open(played_with_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pnum = int(r.get("game_day", 1))
                mystery_id = str(r.get("mystery_id") or "").strip()
                mystery_name = (r.get("mystery_player") or "").strip()
                if mystery_id and pnum not in puzzle_to_played_with_mystery_id:
                    puzzle_to_played_with_mystery_id[pnum] = mystery_id
                    puzzle_to_played_with_mystery_name[pnum] = mystery_name or mystery_id
                    career_clubs = set(career_pid_clubs.get(mystery_id, ()))
                    if mystery_name:
                        career_clubs.update(
                            career_name_clubs.get(_normalize_text(mystery_name), ())
                        )
                    for c in career_clubs:
                        played_with_career_club_puzzles[c].add(pnum)
                teammate_id = str(r.get("teammate_id") or "").strip()
                teammate_name = (r.get("teammate_name") or "").strip()
                if (
                    teammate_id
                    and teammate_id != puzzle_to_played_with_mystery_id.get(pnum)
                    and teammate_id not in played_with_clue_seen[pnum]
                ):
                    played_with_clue_seen[pnum].add(teammate_id)
                    puzzle_to_played_with_clue_players[pnum].append(
                        (teammate_id, teammate_name or teammate_id)
                    )
                canon_nat = canonicalize_nationality((r.get("mystery_nationality") or "").strip())
                if canon_nat:
                    puzzle_to_played_with_nats_raw[pnum].add(canon_nat)
                    if pnum not in played_with_nat_puzzles[canon_nat]:
                        played_with_nat_puzzles[canon_nat].append(pnum)
                raw_clubs = (r.get("shared_clubs") or "").strip()
                if not raw_clubs:
                    continue
                try:
                    clubs = json.loads(raw_clubs)
                except json.JSONDecodeError:
                    clubs = [raw_clubs]
                if isinstance(clubs, list):
                    for club in clubs:
                        c = canonicalize_club_name(club)
                        if c:
                            played_with_club_counts[c][pnum] += 1

    # 8. daily_teammates_games.csv (teammates)
    teammates_path = os.path.join(root, "daily_teammates_games.csv")
    if os.path.exists(teammates_path):
        with open(teammates_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pnum = int(r.get("game_day", 1))
                canon_nat = canonicalize_nationality((r.get("nationality") or "").strip())
                if canon_nat:
                    puzzle_to_teammates_nats_raw[pnum].add(canon_nat)
                    if pnum not in teammates_nat_puzzles[canon_nat]:
                        teammates_nat_puzzles[canon_nat].append(pnum)
                pid = str(r.get("player_id") or "").strip()
                pname = (r.get("name") or "").strip()
                if pid and pnum not in puzzle_to_teammates_player_id:
                    puzzle_to_teammates_player_id[pnum] = pid
                    puzzle_to_teammates_player_name[pnum] = pname or pid
                    career_clubs = set(career_pid_clubs.get(pid, ()))
                    if pname:
                        career_clubs.update(career_name_clubs.get(_normalize_text(pname), ()))
                    for c in career_clubs:
                        teammates_career_club_puzzles[c].add(pnum)
                raw_tm = (r.get("teammates") or "").strip()
                if not raw_tm:
                    continue
                try:
                    teammates = json.loads(raw_tm)
                except json.JSONDecodeError:
                    continue
                if isinstance(teammates, list):
                    for tm in teammates:
                        if not isinstance(tm, dict):
                            continue
                        tm_pid = str(tm.get("player_id") or "").strip()
                        tm_name = (tm.get("name") or "").strip()
                        if (
                            tm_pid
                            and tm_pid != puzzle_to_teammates_player_id.get(pnum)
                            and tm_pid not in teammates_clue_seen[pnum]
                        ):
                            teammates_clue_seen[pnum].add(tm_pid)
                            puzzle_to_teammates_clue_players[pnum].append(
                                (tm_pid, tm_name or tm_pid)
                            )
                        for club in tm.get("shared_clubs", []):
                            c = canonicalize_club_name(club)
                            if c:
                                teammates_club_counts[c][pnum] += 1

    # 9. daily_player_chain_games.csv (player_chain)
    player_chain_path = os.path.join(root, "daily_player_chain_games.csv")
    if os.path.exists(player_chain_path):
        with open(player_chain_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pnum = int(r.get("game_day", 1))
                canon_nat = canonicalize_nationality((r.get("target_nationality") or "").strip())
                if canon_nat:
                    puzzle_to_player_chain_nats_raw[pnum].add(canon_nat)
                    if pnum not in player_chain_nat_puzzles[canon_nat]:
                        player_chain_nat_puzzles[canon_nat].append(pnum)
                pid = str(r.get("target_player_id") or "").strip()
                pname = (r.get("target_player") or "").strip()
                if pid and pnum not in puzzle_to_player_chain_player_id:
                    puzzle_to_player_chain_player_id[pnum] = pid
                    puzzle_to_player_chain_player_name[pnum] = pname or pid
                constraint = (r.get("new_constraint") or "").strip()
                if constraint and constraint not in puzzle_to_player_chain_constraints[pnum]:
                    puzzle_to_player_chain_constraints[pnum].append(constraint)
                raw_club = (r.get("club") or "").strip()
                if raw_club:
                    if _is_known_nationality is not None and _is_known_nationality(raw_club):
                        step_nat = canonicalize_nationality(raw_club)
                        if step_nat:
                            puzzle_to_player_chain_nats_raw[pnum].add(step_nat)
                            if pnum not in player_chain_nat_puzzles[step_nat]:
                                player_chain_nat_puzzles[step_nat].append(pnum)
                    else:
                        c = canonicalize_club_name(raw_club)
                        if c:
                            player_chain_puzzle_clubs_raw[pnum].add(c)
                raw_active = (r.get("active_clubs") or "").strip()
                if raw_active:
                    try:
                        active_clubs = json.loads(raw_active)
                    except json.JSONDecodeError:
                        active_clubs = [raw_active]
                    if isinstance(active_clubs, list):
                        for club in active_clubs:
                            raw_item = str(club or "").strip()
                            if not raw_item:
                                continue
                            if _is_known_nationality is not None and _is_known_nationality(
                                raw_item
                            ):
                                step_nat = canonicalize_nationality(raw_item)
                                if step_nat:
                                    puzzle_to_player_chain_nats_raw[pnum].add(step_nat)
                                    if pnum not in player_chain_nat_puzzles[step_nat]:
                                        player_chain_nat_puzzles[step_nat].append(pnum)
                            else:
                                c = canonicalize_club_name(raw_item)
                                if c:
                                    player_chain_puzzle_clubs_raw[pnum].add(c)

        for pnum, clubs_set in player_chain_puzzle_clubs_raw.items():
            sorted_clubs = sorted(clubs_set)
            for c in sorted_clubs:
                player_chain_club_puzzles[c].append(pnum)
            for i in range(len(sorted_clubs)):
                for j in range(i + 1, len(sorted_clubs)):
                    player_chain_pair_puzzles[(sorted_clubs[i], sorted_clubs[j])].append(pnum)
        sa_canon_clubs_pc = {canonicalize_club_name(c) for c in _SYNC_SOUTH_AMERICAN_TOP_TEAMS if c}
        for pnum, pid in sorted(puzzle_to_player_chain_player_id.items()):
            direct_clubs = player_chain_puzzle_clubs_raw.get(pnum, set())
            for c in sorted(career_pid_clubs.get(pid, ())):
                if c in direct_clubs or c not in sa_canon_clubs_pc:
                    continue
                if _is_known_nationality is not None and _is_known_nationality(c):
                    continue
                if pnum not in player_chain_club_puzzles[c]:
                    player_chain_club_puzzles[c].append(pnum)

    # 10. daily_anyone_but_games.csv (anyone_but)
    anyone_but_path = os.path.join(root, "daily_anyone_but_games.csv")
    if os.path.exists(anyone_but_path):
        with open(anyone_but_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pnum = int(r.get("game_day", 1))
                pid = str(r.get("excluded_player_id") or "").strip()
                pname = (r.get("excluded_player") or "").strip()
                if pid and pnum not in puzzle_to_anyone_but_player_id:
                    puzzle_to_anyone_but_player_id[pnum] = pid
                    puzzle_to_anyone_but_player_name[pnum] = pname or pid
                lbl = (r.get("table_label") or "").strip()
                if not lbl:
                    continue
                if lbl not in puzzle_to_anyone_but_labels[pnum]:
                    puzzle_to_anyone_but_labels[pnum].append(lbl)
                m_dem = re.match(r"^(.+?)\s+(?:who played for|with \d+\+)", lbl)
                if m_dem and _get_nation_from_demonym is not None:
                    nation = _get_nation_from_demonym(m_dem.group(1))
                    if nation:
                        canon_nat = canonicalize_nationality(nation)
                        if canon_nat:
                            puzzle_to_anyone_but_nats_raw[pnum].add(canon_nat)
                            if pnum not in anyone_but_nat_puzzles[canon_nat]:
                                anyone_but_nat_puzzles[canon_nat].append(pnum)
                m_both = re.match(r"^Played for BOTH (.+?) & (.+)$", lbl)
                if m_both:
                    c1 = canonicalize_club_name(m_both.group(1))
                    c2 = canonicalize_club_name(m_both.group(2))
                    if c1:
                        anyone_but_puzzle_clubs_raw[pnum].add(c1)
                    if c2:
                        anyone_but_puzzle_clubs_raw[pnum].add(c2)
                    if c1 and c2 and c1 != c2:
                        anyone_but_puzzle_pairs_raw[pnum].add(tuple(sorted([c1, c2])))
                    continue
                m_paren = re.match(r"^Played for (.+?)\s*\(", lbl)
                if m_paren:
                    c = canonicalize_club_name(m_paren.group(1))
                    if c:
                        anyone_but_puzzle_clubs_raw[pnum].add(c)
                    continue
                m_who = re.search(r"who played for (.+)$", lbl, re.IGNORECASE)
                if m_who:
                    c = canonicalize_club_name(m_who.group(1))
                    if c:
                        anyone_but_puzzle_clubs_raw[pnum].add(c)
                    continue
                m_pf = re.match(r"^Played for (.+)$", lbl)
                if m_pf:
                    c = canonicalize_club_name(m_pf.group(1))
                    if c:
                        anyone_but_puzzle_clubs_raw[pnum].add(c)

        for pnum, clubs_set in anyone_but_puzzle_clubs_raw.items():
            sorted_clubs = sorted(clubs_set)
            for c in sorted_clubs:
                anyone_but_club_puzzles[c].append(pnum)
            for i in range(len(sorted_clubs)):
                for j in range(i + 1, len(sorted_clubs)):
                    anyone_but_dual_club_puzzles[(sorted_clubs[i], sorted_clubs[j])].append(pnum)
        for pnum, pairs_set in anyone_but_puzzle_pairs_raw.items():
            for pair_key in pairs_set:
                anyone_but_pair_puzzles[pair_key].append(pnum)
        sa_canon_clubs_ab = {canonicalize_club_name(c) for c in _SYNC_SOUTH_AMERICAN_TOP_TEAMS if c}
        for pnum, pid in sorted(puzzle_to_anyone_but_player_id.items()):
            direct_clubs = anyone_but_puzzle_clubs_raw.get(pnum, set())
            for c in sorted(career_pid_clubs.get(pid, ())):
                if c in direct_clubs or c not in sa_canon_clubs_ab:
                    continue
                if _is_known_nationality is not None and _is_known_nationality(c):
                    continue
                if pnum not in anyone_but_club_puzzles[c]:
                    anyone_but_club_puzzles[c].append(pnum)

    # 11. daily_this_and_that_games.csv (this_and_that)
    this_and_that_path = os.path.join(root, "daily_this_and_that_games.csv")
    if os.path.exists(this_and_that_path):
        with open(this_and_that_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pnum = int(r.get("game_day", 1))
                for col in ("statement_a", "statement_b"):
                    stmt = (r.get(col) or "").strip()
                    if stmt and stmt not in puzzle_to_this_and_that_statements[pnum]:
                        puzzle_to_this_and_that_statements[pnum].append(stmt)
                    m_pf = re.match(r"^Played for (.+)$", stmt)
                    if m_pf:
                        c = canonicalize_club_name(m_pf.group(1))
                        if c:
                            this_and_that_puzzle_clubs_raw[pnum].add(c)
                    m_rep = re.match(r"^Represented (.+?) internationally$", stmt)
                    if m_rep:
                        canon_nat = canonicalize_nationality(m_rep.group(1))
                        if canon_nat:
                            puzzle_to_this_and_that_nats_raw[pnum].add(canon_nat)
                            if pnum not in this_and_that_nat_puzzles[canon_nat]:
                                this_and_that_nat_puzzles[canon_nat].append(pnum)

        for pnum, clubs_set in this_and_that_puzzle_clubs_raw.items():
            sorted_clubs = sorted(clubs_set)
            for c in sorted_clubs:
                this_and_that_club_puzzles[c].append(pnum)
            for i in range(len(sorted_clubs)):
                for j in range(i + 1, len(sorted_clubs)):
                    this_and_that_pair_puzzles[(sorted_clubs[i], sorted_clubs[j])].append(pnum)

    # 12. More or Less (11-player deterministic chains from more_or_less_generator)
    puzzle_to_more_or_less_players = {}
    puzzle_to_more_or_less_player_names = {}
    more_or_less_club_puzzles = {}
    more_or_less_pair_puzzles = {}
    more_or_less_nat_puzzles = {}
    puzzle_to_more_or_less_clubs = {}
    puzzle_to_more_or_less_nats = {}
    mol_stats_path = os.path.join(root, "data", "player_career_stats_summary.json")
    if os.path.exists(mol_stats_path):
        root_games_path = os.path.join(root, "games.json")
        mol_cycle_days = (
            load_game_cycle_days(root_games_path).get("more_or_less")
            if os.path.exists(root_games_path)
            else None
        )
        if not mol_cycle_days:
            mol_cycle_days = load_game_cycle_days().get("more_or_less", 365)
        abs_stats = os.path.abspath(mol_stats_path)
        st = os.stat(abs_stats)
        mol_cache_key = (abs_stats, st.st_mtime_ns, st.st_size, int(mol_cycle_days))
        cached_mol = _MORE_OR_LESS_PLAYERS_CACHE.get(mol_cache_key)
        if cached_mol is None:
            if BASE_DIR not in sys.path:
                sys.path.insert(0, BASE_DIR)
            import more_or_less_generator as mol_gen

            # Contextual scheduling only uses player_id, name, clubs, and nationality
            # (never disambiguation hints), so skip loading all_players.json.
            pool = mol_gen.load_eligible_profiles(abs_stats, all_players_path=None)
            pool_by_pid = {}
            for profile in pool:
                prof_pid = str(profile.get("player_id") or "").strip()
                if prof_pid and prof_pid not in pool_by_pid:
                    pool_by_pid[prof_pid] = profile

            mol_players = {}
            mol_names = {}
            mol_club_puzzles_raw = defaultdict(list)
            mol_pair_puzzles_raw = defaultdict(list)
            mol_nat_puzzles_raw = defaultdict(list)
            mol_puzzle_clubs = {}
            mol_puzzle_nats = {}

            for pnum in range(1, int(mol_cycle_days) + 1):
                if len(pool) < 11:
                    break
                puzzle = mol_gen.generate_more_or_less_puzzle_from_pool(pool, pnum)
                seen_pids = []
                names_map = {}
                clubs_set = set()
                nats_set = set()
                for node in puzzle.get("chain", ()):
                    pid = str(node.get("player_id") or "").strip()
                    if pid and pid not in names_map:
                        seen_pids.append(pid)
                        names_map[pid] = str(node.get("name") or pid).strip() or pid

                    profile = pool_by_pid.get(pid) if pid else None
                    if profile:
                        raw_primary = profile.get("primary_club")
                        if raw_primary:
                            canon_primary = canonicalize_club_name(raw_primary)
                            if canon_primary:
                                clubs_set.add(canon_primary)
                        for raw_club in profile.get("clubs") or ():
                            canon_club = canonicalize_club_name(raw_club)
                            if canon_club:
                                clubs_set.add(canon_club)

                    raw_nat = str(
                        node.get("nationality")
                        or (profile.get("nationality") if profile else "")
                        or ""
                    ).strip()
                    if raw_nat:
                        canon_nat = canonicalize_nationality(raw_nat)
                        if canon_nat:
                            nats_set.add(canon_nat)

                if seen_pids:
                    mol_players[pnum] = tuple(seen_pids)
                    mol_names[pnum] = names_map
                if clubs_set:
                    sorted_clubs = sorted(clubs_set)
                    mol_puzzle_clubs[pnum] = frozenset(sorted_clubs)
                    for c in sorted_clubs:
                        mol_club_puzzles_raw[c].append(pnum)
                    for i in range(len(sorted_clubs)):
                        for j in range(i + 1, len(sorted_clubs)):
                            mol_pair_puzzles_raw[(sorted_clubs[i], sorted_clubs[j])].append(pnum)
                if nats_set:
                    sorted_nats = sorted(nats_set)
                    mol_puzzle_nats[pnum] = frozenset(sorted_nats)
                    for n in sorted_nats:
                        mol_nat_puzzles_raw[n].append(pnum)

            for idx_map in (mol_club_puzzles_raw, mol_pair_puzzles_raw, mol_nat_puzzles_raw):
                for k in idx_map:
                    idx_map[k].sort()
            mol_h2_sa_clubs = {
                canonicalize_club_name(c)
                for c in (
                    "Corinthians",
                    "São Paulo",
                    "San Lorenzo",
                    "Racing Club",
                    "Grêmio",
                    "Santos",
                    "Botafogo",
                    "Internacional",
                )
            }
            for pnum, pids in sorted(mol_players.items()):
                extra_clubs = set()
                for pid in pids:
                    for c in career_pid_clubs.get(pid, ()):
                        if c not in mol_h2_sa_clubs:
                            continue
                        if _is_known_nationality is not None and _is_known_nationality(c):
                            continue
                        extra_clubs.add(c)
                for c in extra_clubs:
                    if pnum not in mol_club_puzzles_raw[c]:
                        mol_club_puzzles_raw[c].append(pnum)
            for c in mol_h2_sa_clubs:
                if c in mol_club_puzzles_raw:
                    mol_club_puzzles_raw[c].sort()

            cached_mol = (
                mol_players,
                mol_names,
                dict(mol_club_puzzles_raw),
                dict(mol_pair_puzzles_raw),
                dict(mol_nat_puzzles_raw),
                mol_puzzle_clubs,
                mol_puzzle_nats,
            )
            _MORE_OR_LESS_PLAYERS_CACHE[mol_cache_key] = cached_mol
        puzzle_to_more_or_less_players = dict(cached_mol[0])
        puzzle_to_more_or_less_player_names = dict(cached_mol[1])
        more_or_less_club_puzzles = dict(cached_mol[2])
        more_or_less_pair_puzzles = dict(cached_mol[3])
        more_or_less_nat_puzzles = dict(cached_mol[4])
        puzzle_to_more_or_less_clubs = dict(cached_mol[5])
        puzzle_to_more_or_less_nats = dict(cached_mol[6])

    # Deterministic sorting for every index
    for idx_map in (
        transfer_club_puzzles,
        transfer_nat_puzzles,
        scorers_comp_puzzles,
        scorers_club_puzzles,
        passport_club_puzzles,
        linem_up_clash_puzzles,
        linem_up_club_puzzles,
        linem_up_comp_puzzles,
        destination_club_puzzles,
        destination_pair_puzzles,
        destination_nat_puzzles,
        played_with_nat_puzzles,
        teammates_nat_puzzles,
        player_chain_club_puzzles,
        player_chain_pair_puzzles,
        player_chain_nat_puzzles,
        anyone_but_club_puzzles,
        anyone_but_pair_puzzles,
        anyone_but_dual_club_puzzles,
        anyone_but_nat_puzzles,
        this_and_that_club_puzzles,
        this_and_that_pair_puzzles,
        this_and_that_nat_puzzles,
    ):
        for k in idx_map:
            idx_map[k].sort()

    puzzle_to_destination_clubs = {
        pnum: frozenset(clubs_set) for pnum, clubs_set in destination_puzzle_clubs_raw.items()
    }
    puzzle_to_player_chain_clubs = {
        pnum: frozenset(clubs_set) for pnum, clubs_set in player_chain_puzzle_clubs_raw.items()
    }
    puzzle_to_anyone_but_clubs = {
        pnum: frozenset(clubs_set) for pnum, clubs_set in anyone_but_puzzle_clubs_raw.items()
    }
    puzzle_to_anyone_but_pairs = {
        pnum: frozenset(pairs_set) for pnum, pairs_set in anyone_but_puzzle_pairs_raw.items()
    }
    puzzle_to_this_and_that_clubs = {
        pnum: frozenset(clubs_set) for pnum, clubs_set in this_and_that_puzzle_clubs_raw.items()
    }

    scorers_nat_puzzles = {
        nat: [p for p, _ in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
        for nat, counts in scorers_nat_counts.items()
    }
    puzzle_to_scorers_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_scorers_nats_raw.items()
    }
    linem_up_nat_puzzles = {
        nat: [
            p
            for p in sorted(
                counts.keys(),
                key=lambda pnum: (
                    -linem_up_nat_hidden_counts[nat].get(pnum, 0),
                    -counts[pnum],
                    pnum,
                ),
            )
        ]
        for nat, counts in linem_up_nat_total_counts.items()
    }
    puzzle_to_linem_up_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_linem_up_nats_raw.items()
    }
    passport_nat_puzzles = {
        nat: [p for p, _ in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
        for nat, counts in passport_nat_counts.items()
    }
    puzzle_to_passport_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_passport_nats_raw.items()
    }
    puzzle_to_destination_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_destination_nats_raw.items()
    }
    puzzle_to_played_with_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_played_with_nats_raw.items()
    }
    puzzle_to_teammates_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_teammates_nats_raw.items()
    }
    puzzle_to_player_chain_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_player_chain_nats_raw.items()
    }
    puzzle_to_anyone_but_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_anyone_but_nats_raw.items()
    }
    puzzle_to_this_and_that_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_this_and_that_nats_raw.items()
    }

    # 13. daily_footy_grid_games.csv (footy_grid: 3x3 row/column club & nation headers)
    footy_grid_path = os.path.join(root, "daily_footy_grid_games.csv")
    if os.path.exists(footy_grid_path):
        with open(footy_grid_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                pnum = int(r.get("game_day", 1))
                fg_clubs_ordered = []
                fg_clubs_raw = {}
                fg_nats_ordered = []
                fg_nats_raw = {}
                for col in ("rows_json", "cols_json"):
                    raw_axes = (r.get(col) or "").strip()
                    if not raw_axes:
                        continue
                    try:
                        axes = json.loads(raw_axes)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(axes, list):
                        continue
                    for axis in axes:
                        if not isinstance(axis, dict):
                            continue
                        axis_type = (axis.get("type") or "").strip().lower()
                        raw_id = str(axis.get("id") or "").strip()
                        raw_label = (axis.get("label_en") or "").strip()
                        raw_value = raw_id.split(":", 1)[1].strip() if ":" in raw_id else raw_label
                        if axis_type == "club":
                            canon_c = canonicalize_club_name(raw_value or raw_label)
                            if canon_c:
                                footy_grid_puzzle_clubs_raw[pnum].add(canon_c)
                                if canon_c not in fg_clubs_raw:
                                    fg_clubs_ordered.append(canon_c)
                                    fg_clubs_raw[canon_c] = raw_label or raw_value or canon_c
                                if pnum not in footy_grid_club_puzzles[canon_c]:
                                    footy_grid_club_puzzles[canon_c].append(pnum)
                        elif axis_type == "nation":
                            canon_n = canonicalize_nationality(raw_value or raw_label)
                            if canon_n:
                                puzzle_to_footy_grid_nats_set[pnum].add(canon_n)
                                if canon_n not in fg_nats_raw:
                                    fg_nats_ordered.append(canon_n)
                                    fg_nats_raw[canon_n] = raw_label or raw_value or canon_n
                                if pnum not in footy_grid_nat_puzzles[canon_n]:
                                    footy_grid_nat_puzzles[canon_n].append(pnum)
                if fg_clubs_ordered:
                    puzzle_to_footy_grid_clubs_ordered[pnum] = tuple(fg_clubs_ordered)
                    puzzle_to_footy_grid_clubs_raw[pnum] = fg_clubs_raw
                if fg_nats_ordered:
                    puzzle_to_footy_grid_nats_ordered[pnum] = tuple(fg_nats_ordered)
                    puzzle_to_footy_grid_nats_raw[pnum] = fg_nats_raw

        for pnum, clubs_set in footy_grid_puzzle_clubs_raw.items():
            sorted_clubs = sorted(clubs_set)
            for i in range(len(sorted_clubs)):
                for j in range(i + 1, len(sorted_clubs)):
                    pair_key = (sorted_clubs[i], sorted_clubs[j])
                    footy_grid_pair_puzzles[pair_key].append(pnum)

    puzzle_to_footy_grid_clubs = {
        pnum: frozenset(clubs_set) for pnum, clubs_set in footy_grid_puzzle_clubs_raw.items()
    }
    puzzle_to_footy_grid_nats = {
        pnum: frozenset(nats_set) for pnum, nats_set in puzzle_to_footy_grid_nats_set.items()
    }

    played_with_club_puzzles = {}
    for club in set(played_with_club_counts.keys()) | set(played_with_career_club_puzzles.keys()):
        direct_counts = played_with_club_counts.get(club, {})
        direct_puzzles = [
            p for p, _ in sorted(direct_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ]
        career_only = sorted(
            p for p in played_with_career_club_puzzles.get(club, ()) if p not in direct_counts
        )
        played_with_club_puzzles[club] = direct_puzzles + career_only

    teammates_club_puzzles = {}
    for club in set(teammates_club_counts.keys()) | set(teammates_career_club_puzzles.keys()):
        direct_counts = teammates_club_counts.get(club, {})
        direct_puzzles = [
            p for p, _ in sorted(direct_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ]
        career_only = sorted(
            p for p in teammates_career_club_puzzles.get(club, ()) if p not in direct_counts
        )
        teammates_club_puzzles[club] = direct_puzzles + career_only

    return {
        "transfer_club_puzzles": dict(transfer_club_puzzles),
        "puzzle_to_transfer_club": puzzle_to_transfer_club,
        "puzzle_to_transfer_club_raw": puzzle_to_transfer_club_raw,
        "transfer_nat_puzzles": dict(transfer_nat_puzzles),
        "puzzle_to_transfer_nat": puzzle_to_transfer_nat,
        "puzzle_to_transfer_nat_raw": puzzle_to_transfer_nat_raw,
        "scorers_comp_puzzles": dict(scorers_comp_puzzles),
        "scorers_club_puzzles": dict(scorers_club_puzzles),
        "scorers_nat_puzzles": scorers_nat_puzzles,
        "puzzle_to_scorers_nats": puzzle_to_scorers_nats,
        "puzzle_to_scorers_club": puzzle_to_scorers_club,
        "puzzle_to_scorers_club_raw": puzzle_to_scorers_club_raw,
        "puzzle_to_scorers_comp": puzzle_to_scorers_comp,
        "puzzle_to_scorers_comp_raw": puzzle_to_scorers_comp_raw,
        "passport_club_puzzles": dict(passport_club_puzzles),
        "puzzle_to_passport_club": puzzle_to_passport_club,
        "puzzle_to_passport_club_raw": puzzle_to_passport_club_raw,
        "passport_nat_puzzles": passport_nat_puzzles,
        "puzzle_to_passport_nats": puzzle_to_passport_nats,
        "linem_up_clash_puzzles": dict(linem_up_clash_puzzles),
        "linem_up_club_puzzles": dict(linem_up_club_puzzles),
        "linem_up_comp_puzzles": dict(linem_up_comp_puzzles),
        "linem_up_nat_puzzles": linem_up_nat_puzzles,
        "puzzle_to_linem_up_nats": puzzle_to_linem_up_nats,
        "puzzle_to_linem_up_clash": puzzle_to_linem_up_clash,
        "puzzle_to_linem_up_clash_raw": puzzle_to_linem_up_clash_raw,
        "puzzle_to_linem_up_clubs": puzzle_to_linem_up_clubs,
        "puzzle_to_linem_up_clubs_raw": puzzle_to_linem_up_clubs_raw,
        "destination_club_puzzles": dict(destination_club_puzzles),
        "destination_pair_puzzles": dict(destination_pair_puzzles),
        "destination_nat_puzzles": dict(destination_nat_puzzles),
        "puzzle_to_destination_clubs": puzzle_to_destination_clubs,
        "puzzle_to_destination_nats": puzzle_to_destination_nats,
        "puzzle_to_destination_player_id": puzzle_to_destination_player_id,
        "puzzle_to_destination_player_name": puzzle_to_destination_player_name,
        "played_with_club_puzzles": played_with_club_puzzles,
        "played_with_nat_puzzles": dict(played_with_nat_puzzles),
        "puzzle_to_played_with_nats": puzzle_to_played_with_nats,
        "puzzle_to_played_with_mystery_id": puzzle_to_played_with_mystery_id,
        "puzzle_to_played_with_mystery_name": puzzle_to_played_with_mystery_name,
        "puzzle_to_played_with_clue_players": {
            pnum: tuple(players) for pnum, players in puzzle_to_played_with_clue_players.items()
        },
        "teammates_club_puzzles": teammates_club_puzzles,
        "teammates_nat_puzzles": dict(teammates_nat_puzzles),
        "puzzle_to_teammates_nats": puzzle_to_teammates_nats,
        "puzzle_to_teammates_player_id": puzzle_to_teammates_player_id,
        "puzzle_to_teammates_player_name": puzzle_to_teammates_player_name,
        "puzzle_to_teammates_clue_players": {
            pnum: tuple(players) for pnum, players in puzzle_to_teammates_clue_players.items()
        },
        "player_chain_club_puzzles": dict(player_chain_club_puzzles),
        "player_chain_pair_puzzles": dict(player_chain_pair_puzzles),
        "player_chain_nat_puzzles": dict(player_chain_nat_puzzles),
        "puzzle_to_player_chain_clubs": puzzle_to_player_chain_clubs,
        "puzzle_to_player_chain_nats": puzzle_to_player_chain_nats,
        "puzzle_to_player_chain_player_id": puzzle_to_player_chain_player_id,
        "puzzle_to_player_chain_player_name": puzzle_to_player_chain_player_name,
        "puzzle_to_player_chain_constraints": {
            pnum: tuple(cs) for pnum, cs in puzzle_to_player_chain_constraints.items()
        },
        "anyone_but_club_puzzles": dict(anyone_but_club_puzzles),
        "anyone_but_pair_puzzles": dict(anyone_but_pair_puzzles),
        "anyone_but_dual_club_puzzles": dict(anyone_but_dual_club_puzzles),
        "anyone_but_nat_puzzles": dict(anyone_but_nat_puzzles),
        "puzzle_to_anyone_but_clubs": puzzle_to_anyone_but_clubs,
        "puzzle_to_anyone_but_pairs": puzzle_to_anyone_but_pairs,
        "puzzle_to_anyone_but_nats": puzzle_to_anyone_but_nats,
        "puzzle_to_anyone_but_labels": {
            pnum: tuple(labels) for pnum, labels in puzzle_to_anyone_but_labels.items()
        },
        "puzzle_to_anyone_but_player_id": puzzle_to_anyone_but_player_id,
        "puzzle_to_anyone_but_player_name": puzzle_to_anyone_but_player_name,
        "this_and_that_club_puzzles": dict(this_and_that_club_puzzles),
        "this_and_that_pair_puzzles": dict(this_and_that_pair_puzzles),
        "this_and_that_nat_puzzles": dict(this_and_that_nat_puzzles),
        "puzzle_to_this_and_that_clubs": puzzle_to_this_and_that_clubs,
        "puzzle_to_this_and_that_nats": puzzle_to_this_and_that_nats,
        "puzzle_to_this_and_that_statements": {
            pnum: tuple(stmts) for pnum, stmts in puzzle_to_this_and_that_statements.items()
        },
        "puzzle_to_more_or_less_players": puzzle_to_more_or_less_players,
        "puzzle_to_more_or_less_player_names": puzzle_to_more_or_less_player_names,
        "more_or_less_club_puzzles": more_or_less_club_puzzles,
        "more_or_less_pair_puzzles": more_or_less_pair_puzzles,
        "more_or_less_nat_puzzles": more_or_less_nat_puzzles,
        "puzzle_to_more_or_less_clubs": puzzle_to_more_or_less_clubs,
        "puzzle_to_more_or_less_nats": puzzle_to_more_or_less_nats,
        "footy_grid_club_puzzles": dict(footy_grid_club_puzzles),
        "footy_grid_pair_puzzles": dict(footy_grid_pair_puzzles),
        "footy_grid_nat_puzzles": dict(footy_grid_nat_puzzles),
        "puzzle_to_footy_grid_clubs": puzzle_to_footy_grid_clubs,
        "puzzle_to_footy_grid_clubs_ordered": puzzle_to_footy_grid_clubs_ordered,
        "puzzle_to_footy_grid_clubs_raw": puzzle_to_footy_grid_clubs_raw,
        "puzzle_to_footy_grid_nats": puzzle_to_footy_grid_nats,
        "puzzle_to_footy_grid_nats_ordered": puzzle_to_footy_grid_nats_ordered,
        "puzzle_to_footy_grid_nats_raw": puzzle_to_footy_grid_nats_raw,
    }


def _entities_for_puzzle(game_id, pnum, metadata):
    """
    Return a list of (entity_bucket, entity_key, entity_label) tuples tracked for a
    (game_id, pnum) pair, or [] if the game does not track featured-entity freezes.
    """
    if game_id == "club_connect":
        canon = metadata.get("puzzle_to_transfer_club", {}).get(pnum)
        raw = metadata.get("puzzle_to_transfer_club_raw", {}).get(pnum, canon)
        return [("club_connect", canon, raw)] if canon else []

    if game_id == "top_transfers":
        if pnum % 2 == 1:
            canon = metadata.get("puzzle_to_transfer_club", {}).get(pnum)
            raw = metadata.get("puzzle_to_transfer_club_raw", {}).get(pnum, canon)
            return [("top_transfers_club", canon, raw)] if canon else []
        canon = metadata.get("puzzle_to_transfer_nat", {}).get(pnum)
        raw = metadata.get("puzzle_to_transfer_nat_raw", {}).get(pnum, canon)
        return [("top_transfers_nationality", canon, raw)] if canon else []

    if game_id == "passport_fc":
        canon = metadata.get("puzzle_to_passport_club", {}).get(pnum)
        raw = metadata.get("puzzle_to_passport_club_raw", {}).get(pnum, canon)
        return [("passport_fc", canon, raw)] if canon else []

    if game_id == "played_with":
        mystery_id = metadata.get("puzzle_to_played_with_mystery_id", {}).get(pnum)
        mystery_name = metadata.get("puzzle_to_played_with_mystery_name", {}).get(pnum, mystery_id)
        return [("played_with", mystery_id, mystery_name)] if mystery_id else []

    if game_id == "linem_up":
        entities = []
        clash_key = metadata.get("puzzle_to_linem_up_clash", {}).get(pnum)
        raw_clash = metadata.get("puzzle_to_linem_up_clash_raw", {}).get(pnum)
        if not raw_clash and clash_key:
            raw_clash = " vs ".join(clash_key)
        if clash_key:
            entities.append(("linem_up", clash_key, raw_clash))
        raw_clubs = metadata.get("puzzle_to_linem_up_clubs_raw", {}).get(pnum, {})
        for canon_club in metadata.get("puzzle_to_linem_up_clubs", {}).get(pnum, ()):
            if canon_club:
                entities.append(
                    ("linem_up_club", canon_club, raw_clubs.get(canon_club, canon_club))
                )
        return entities

    if game_id == "top_scorers":
        canon = metadata.get("puzzle_to_scorers_club", {}).get(pnum)
        if canon:
            raw = metadata.get("puzzle_to_scorers_club_raw", {}).get(pnum, canon)
            return [("top_scorers", canon, raw)]
        canon_comp = metadata.get("puzzle_to_scorers_comp", {}).get(pnum)
        if canon_comp:
            raw_comp = metadata.get("puzzle_to_scorers_comp_raw", {}).get(pnum, canon_comp)
            return [("top_scorers_competition", canon_comp, raw_comp)]
        return []

    if game_id == "transfer_destination":
        pid = metadata.get("puzzle_to_destination_player_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_destination_player_name", {}).get(pnum, pid)
        return [("transfer_destination", pid, pname)] if pid else []

    if game_id == "anyone_but":
        entities = []
        for lbl in metadata.get("puzzle_to_anyone_but_labels", {}).get(pnum, ()):
            norm_lbl = _normalize_text(lbl)
            if norm_lbl:
                entities.append(("anyone_but_table_label", norm_lbl, lbl))
        return entities

    if game_id == "this_and_that":
        entities = []
        for stmt in metadata.get("puzzle_to_this_and_that_statements", {}).get(pnum, ()):
            norm_stmt = _normalize_text(stmt)
            if norm_stmt:
                entities.append(("this_and_that_statement", norm_stmt, stmt))
        return entities

    if game_id == "teammates":
        pid = metadata.get("puzzle_to_teammates_player_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_teammates_player_name", {}).get(pnum, pid)
        return [("teammates", pid, pname)] if pid else []

    if game_id == "player_chain":
        entities = []
        pid = metadata.get("puzzle_to_player_chain_player_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_player_chain_player_name", {}).get(pnum, pid)
        if pid:
            entities.append(("player_chain", pid, pname))
        for constraint in metadata.get("puzzle_to_player_chain_constraints", {}).get(pnum, ()):
            norm_c = _normalize_text(constraint)
            if norm_c:
                entities.append(("player_chain_constraint", norm_c, constraint))
        return entities

    if game_id == "more_or_less":
        entities = []
        raw_names = metadata.get("puzzle_to_more_or_less_player_names", {}).get(pnum, {})
        for pid in metadata.get("puzzle_to_more_or_less_players", {}).get(pnum, ()):
            if pid:
                entities.append(("more_or_less_player", pid, raw_names.get(pid, pid)))
        return entities

    if game_id == "career_flight":
        pid = metadata.get("puzzle_to_destination_player_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_destination_player_name", {}).get(pnum, pid)
        return [("career_flight", pid, pname)] if pid else []

    if game_id == "footy_grid":
        entities = []
        raw_clubs = metadata.get("puzzle_to_footy_grid_clubs_raw", {}).get(pnum, {})
        for canon_club in metadata.get("puzzle_to_footy_grid_clubs_ordered", {}).get(pnum, ()):
            if canon_club:
                entities.append(
                    ("footy_grid_club", canon_club, raw_clubs.get(canon_club, canon_club))
                )
        raw_nats = metadata.get("puzzle_to_footy_grid_nats_raw", {}).get(pnum, {})
        for canon_nat in metadata.get("puzzle_to_footy_grid_nats_ordered", {}).get(pnum, ()):
            if canon_nat:
                entities.append(
                    ("footy_grid_nationality", canon_nat, raw_nats.get(canon_nat, canon_nat))
                )
        return entities

    return []


def _cross_mode_players_for_puzzle(game_id, pnum, metadata):
    """
    Return a list of canonical (player_id, player_name) tuples for a player-centric mode
    (played_with, teammates, transfer_destination, career_flight, player_chain, anyone_but,
    more_or_less), or [] for non-player-centric modes.
    """
    if game_id == "played_with":
        pid = metadata.get("puzzle_to_played_with_mystery_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_played_with_mystery_name", {}).get(pnum, pid)
        return [(pid, pname)] if pid else []
    if game_id == "teammates":
        pid = metadata.get("puzzle_to_teammates_player_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_teammates_player_name", {}).get(pnum, pid)
        return [(pid, pname)] if pid else []
    if game_id in ("transfer_destination", "career_flight"):
        pid = metadata.get("puzzle_to_destination_player_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_destination_player_name", {}).get(pnum, pid)
        return [(pid, pname)] if pid else []
    if game_id == "player_chain":
        pid = metadata.get("puzzle_to_player_chain_player_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_player_chain_player_name", {}).get(pnum, pid)
        return [(pid, pname)] if pid else []
    if game_id == "anyone_but":
        pid = metadata.get("puzzle_to_anyone_but_player_id", {}).get(pnum)
        pname = metadata.get("puzzle_to_anyone_but_player_name", {}).get(pnum, pid)
        return [(pid, pname)] if pid else []
    if game_id == "more_or_less":
        raw_names = metadata.get("puzzle_to_more_or_less_player_names", {}).get(pnum, {})
        return [
            (pid, raw_names.get(pid, pid))
            for pid in metadata.get("puzzle_to_more_or_less_players", {}).get(pnum, ())
            if pid
        ]
    return []


def _cross_mode_player_for_puzzle(game_id, pnum, metadata):
    """
    Return the primary canonical (player_id, player_name) for a player-centric mode,
    or (None, None) for non-player-centric modes.
    """
    players = _cross_mode_players_for_puzzle(game_id, pnum, metadata)
    return players[0] if players else (None, None)


def _cross_mode_clue_players_for_puzzle(game_id, pnum, metadata):
    """
    Return a list of canonical (player_id, player_name) tuples for clue players
    revealed in `played_with` (teammate clues) and `teammates` (teammate grid clues).
    """
    if game_id == "played_with":
        return list(metadata.get("puzzle_to_played_with_clue_players", {}).get(pnum, ()))
    if game_id == "teammates":
        return list(metadata.get("puzzle_to_teammates_clue_players", {}).get(pnum, ()))
    return []


def _cross_mode_clubs_for_puzzle(game_id, pnum, metadata):
    """
    Return a list of (canonical_club, raw_club) tuples featured by a club-centric mode
    (club_connect, top_transfers odd slots, passport_fc, top_scorers club targets, linem_up).
    """
    if game_id == "club_connect":
        canon = metadata.get("puzzle_to_transfer_club", {}).get(pnum)
        raw = metadata.get("puzzle_to_transfer_club_raw", {}).get(pnum, canon)
        return [(canon, raw)] if canon else []
    if game_id == "top_transfers":
        if pnum % 2 == 1:
            canon = metadata.get("puzzle_to_transfer_club", {}).get(pnum)
            raw = metadata.get("puzzle_to_transfer_club_raw", {}).get(pnum, canon)
            return [(canon, raw)] if canon else []
        return []
    if game_id == "passport_fc":
        canon = metadata.get("puzzle_to_passport_club", {}).get(pnum)
        raw = metadata.get("puzzle_to_passport_club_raw", {}).get(pnum, canon)
        return [(canon, raw)] if canon else []
    if game_id == "top_scorers":
        canon = metadata.get("puzzle_to_scorers_club", {}).get(pnum)
        raw = metadata.get("puzzle_to_scorers_club_raw", {}).get(pnum, canon)
        return [(canon, raw)] if canon else []
    if game_id == "linem_up":
        raw_clubs = metadata.get("puzzle_to_linem_up_clubs_raw", {}).get(pnum, {})
        return [
            (canon_club, raw_clubs.get(canon_club, canon_club))
            for canon_club in metadata.get("puzzle_to_linem_up_clubs", {}).get(pnum, ())
            if canon_club
        ]
    return []


def _is_matchday_aligned_club_puzzle(game_id, pnum, ctx, metadata):
    """Return True if a club-centric puzzle is aligned with the given matchday_context."""
    if not isinstance(ctx, dict):
        return False
    canon_comp = canonicalize_competition_name(ctx.get("competition", ""))
    is_intl = canon_comp in INTERNATIONAL_COMPETITIONS
    if not is_intl:
        fixture_clubs = {
            canonicalize_club_name(ctx.get(field, ""))
            for field in ("home_club", "away_club", "featured_club")
        }
        fixture_clubs.discard("")
        fixture_clubs.discard(None)
        if any(
            c in fixture_clubs for c, _ in _cross_mode_clubs_for_puzzle(game_id, pnum, metadata)
        ):
            return True
        if (
            game_id == "linem_up"
            and canon_comp
            and pnum in metadata.get("linem_up_comp_puzzles", {}).get(canon_comp, ())
        ):
            return True
        return False

    fixture_nats = {
        canonicalize_nationality(ctx.get(field, ""))
        for field in ("home_club", "away_club", "featured_club")
    }
    fixture_nats.discard("")
    fixture_nats.discard(None)
    if game_id == "passport_fc":
        return any(
            pnum in metadata.get("passport_nat_puzzles", {}).get(nat, ()) for nat in fixture_nats
        )
    if game_id == "top_scorers":
        return any(
            pnum in metadata.get("scorers_nat_puzzles", {}).get(nat, ()) for nat in fixture_nats
        )
    if game_id == "linem_up":
        if any(
            pnum in metadata.get("linem_up_nat_puzzles", {}).get(nat, ()) for nat in fixture_nats
        ):
            return True
        if canon_comp and pnum in metadata.get("linem_up_comp_puzzles", {}).get(canon_comp, ()):
            return True
    return False


def _entity_for_puzzle(game_id, pnum, metadata):
    """
    Return the primary (entity_bucket, entity_key, entity_label) tuple for a
    (game_id, pnum) pair, or (None, None, None) if the game does not track freezes.
    """
    entities = _entities_for_puzzle(game_id, pnum, metadata)
    return entities[0] if entities else (None, None, None)


def derive_pool_bounded_min_days(
    unique_entities,
    max_freq,
    cycle_days=360,
    active_puzzles=None,
    avg_entities_per_puzzle=1.0,
    max_cap=FREEZE_DAYS,
    entity_type=None,
):
    """
    Derive a safe minimum repeat gap (in days) for a pool-bounded entity freeze bucket
    from its active unique entity cardinality and maximum entity frequency.

    Reserves safety headroom (`max(max_freq, round(unique_entities * 0.17))`) to absorb
    frequency skew and matchday fixture lookahead while scaling automatically when a
    puzzle CSV pool grows. For a 90-club daily pool with max frequency 6 (passport_fc),
    this yields 75 days (within the 75-80 day target band).
    """
    if unique_entities <= 0 or cycle_days <= 0:
        return 1
    active = active_puzzles if active_puzzles and active_puzzles > 0 else cycle_days
    play_interval = cycle_days / active
    avg_k = (
        avg_entities_per_puzzle if avg_entities_per_puzzle and avg_entities_per_puzzle > 0 else 1.0
    )
    freq_cap = cycle_days // max_freq if max_freq and max_freq > 0 else cycle_days
    if avg_k <= 1.0 + 1e-9:
        pigeonhole_cap = max(1, int(unique_entities * play_interval))
        if entity_type == "clash_pair":
            theoretical_ceiling = max(1, min(pigeonhole_cap, freq_cap))
        else:
            theoretical_ceiling = pigeonhole_cap
        headroom = max(int(max_freq or 0), int(round(unique_entities * 0.17)))
        derived = int(round(max(1, unique_entities - headroom) * play_interval))
    else:
        pigeonhole_cap = int((unique_entities / avg_k) * play_interval)
        theoretical_ceiling = max(1, min(pigeonhole_cap, freq_cap))
        derived = max(1, int(round(theoretical_ceiling * 0.50)))
    return max(1, min(int(max_cap), theoretical_ceiling, derived))


def compute_entity_pool_stats(metadata, active_games=None, freeze_config=None):
    """
    Inspect all active puzzles across `1..cycle_days` for every bucket in `ENTITY_FREEZE_CONFIG`
    and return per-bucket pool cardinality, max entity frequency, and theoretical cycle ceiling.
    """
    cfg_map = ENTITY_FREEZE_CONFIG if freeze_config is None else freeze_config
    games_list = load_active_games() if active_games is None else active_games
    cycle_days_map = {g["id"]: g["cycle_days"] for g in games_list}

    stats = {}
    for bucket, cfg in cfg_map.items():
        game_id = cfg.get("game_id")
        if not game_id or game_id not in cycle_days_map:
            continue
        cycle_days = int(cycle_days_map[game_id])
        entity_puzzles = defaultdict(set)
        active_puzzles = 0
        total_emissions = 0

        for pnum in range(1, cycle_days + 1):
            seen_keys = {
                entity_key
                for b, entity_key, _ in _entities_for_puzzle(game_id, pnum, metadata)
                if b == bucket and entity_key
            }
            if seen_keys:
                active_puzzles += 1
                total_emissions += len(seen_keys)
                for key in seen_keys:
                    entity_puzzles[key].add(pnum)

        unique_entities = len(entity_puzzles)
        max_freq = max((len(pnums) for pnums in entity_puzzles.values()), default=0)
        avg_k = (total_emissions / active_puzzles) if active_puzzles > 0 else 0.0
        play_interval = (cycle_days / active_puzzles) if active_puzzles > 0 else 0.0
        entity_type = cfg.get("entity_type")
        freq_cap = cycle_days // max_freq if max_freq > 0 else cycle_days

        if unique_entities == 0 or active_puzzles == 0:
            theoretical_ceiling = 0
        elif avg_k <= 1.0 + 1e-9:
            pigeonhole_cap = max(1, int(unique_entities * play_interval))
            if entity_type == "clash_pair":
                theoretical_ceiling = max(1, min(pigeonhole_cap, freq_cap))
            else:
                theoretical_ceiling = pigeonhole_cap
        else:
            pigeonhole_cap = int((unique_entities / avg_k) * play_interval)
            theoretical_ceiling = max(1, min(pigeonhole_cap, freq_cap))

        stats[bucket] = {
            "game_id": game_id,
            "cycle_days": cycle_days,
            "active_puzzles": active_puzzles,
            "unique_entities": unique_entities,
            "max_freq": max_freq,
            "avg_entities_per_puzzle": avg_k,
            "play_interval": play_interval,
            "theoretical_ceiling": theoretical_ceiling,
        }

    return stats


def resolve_effective_freeze_windows(metadata, active_games=None, freeze_config=None):
    """
    Resolve the effective `min_days` window for every bucket in `ENTITY_FREEZE_CONFIG`.
    For `pool_bounded` buckets (e.g., `passport_fc`), derives the pool-aware window from
    active unique entity count and maximum entity frequency so pool expansions and contractions
    take effect consistently across schedule generation, fixture lookahead, and freeze auditing.
    """
    cfg_map = ENTITY_FREEZE_CONFIG if freeze_config is None else freeze_config
    pool_stats = compute_entity_pool_stats(
        metadata, active_games=active_games, freeze_config=cfg_map
    )
    effective = {}
    for bucket, cfg in cfg_map.items():
        configured = int(cfg["min_days"])
        b_stats = pool_stats.get(bucket)
        if cfg.get("pool_bounded") and b_stats and b_stats["unique_entities"] > 0:
            derived = derive_pool_bounded_min_days(
                unique_entities=b_stats["unique_entities"],
                max_freq=b_stats["max_freq"],
                cycle_days=b_stats["cycle_days"],
                active_puzzles=b_stats["active_puzzles"],
                avg_entities_per_puzzle=b_stats["avg_entities_per_puzzle"],
                max_cap=FREEZE_DAYS,
                entity_type=cfg.get("entity_type"),
            )
            effective[bucket] = max(1, min(FREEZE_DAYS, b_stats["theoretical_ceiling"], derived))
        else:
            effective[bucket] = configured
    return effective


def audit_entity_freeze_pool_bounds(metadata=None, active_games=None, freeze_config=None):
    """
    Audits every bucket in `ENTITY_FREEZE_CONFIG` against live CSV pool cardinalities:
    1. Configured `min_days` must be >= 1 and <= the bucket's feasible theoretical ceiling.
    2. Configured `min_days` must not fall materially below its safe pool-derived floor
       so future CSV pool expansions cannot leave stale static caps behind.
    Returns a list of issue strings (empty when clean).
    """
    meta = load_puzzle_metadata() if metadata is None else metadata
    cfg_map = ENTITY_FREEZE_CONFIG if freeze_config is None else freeze_config
    pool_stats = compute_entity_pool_stats(meta, active_games=active_games, freeze_config=cfg_map)
    issues = []

    for bucket, cfg in cfg_map.items():
        configured = int(cfg["min_days"])
        b_stats = pool_stats.get(bucket)
        if not b_stats or b_stats["unique_entities"] == 0:
            continue

        unique = b_stats["unique_entities"]
        max_freq = b_stats["max_freq"]
        ceiling = b_stats["theoretical_ceiling"]
        avg_k = b_stats["avg_entities_per_puzzle"]

        if configured < 1:
            issues.append(
                f"🚨 Pool-Size Bound Error in {bucket}: configured min_days={configured} must be >= 1"
            )
            continue

        if configured > ceiling:
            issues.append(
                f"🚨 Pool-Size Ceiling Violation in {bucket}: configured min_days={configured} "
                f"exceeds feasible theoretical ceiling {ceiling}d "
                f"(unique={unique}, max_freq={max_freq}, cycle={b_stats['cycle_days']})"
            )
            continue

        if cfg.get("pool_bounded"):
            derived = derive_pool_bounded_min_days(
                unique_entities=unique,
                max_freq=max_freq,
                cycle_days=b_stats["cycle_days"],
                active_puzzles=b_stats["active_puzzles"],
                avg_entities_per_puzzle=avg_k,
                max_cap=FREEZE_DAYS,
                entity_type=cfg.get("entity_type"),
            )
            safe_floor = max(1, int(round(derived * 0.90)))
            if configured < safe_floor:
                issues.append(
                    f"🚨 Pool-Size Drift in {bucket}: configured min_days={configured} falls "
                    f"below safe pool-derived floor {safe_floor}d "
                    f"(derived={derived}d, unique={unique}, max_freq={max_freq}, ceiling={ceiling}d)"
                )
        elif avg_k <= 1.0 + 1e-9:
            # Non-pool-bounded single-entity buckets: flag stale static caps that fall
            # materially below their unique-entity capacity (capped at FREEZE_DAYS).
            if cfg.get("entity_type") == "competition":
                safe_floor = min(7, unique)
            elif cfg.get("entity_type") == "clash_pair":
                safe_floor = min(FREEZE_DAYS, max(1, b_stats["cycle_days"] // max(1, max_freq)))
            else:
                freq_cap = (
                    b_stats["cycle_days"] // max_freq if max_freq > 0 else b_stats["cycle_days"]
                )
                if freq_cap < ceiling * 0.5:
                    # Heavily frequency-skewed single-entity pools (e.g., footy_grid_nationality
                    # where top nation appears in 48/360 puzzles -> 7d freq cap vs 30d uniform cap).
                    safe_floor = max(1, int(freq_cap * 0.20))
                else:
                    safe_floor = min(
                        FREEZE_DAYS,
                        max(1, int(round(unique * b_stats["play_interval"] * 0.70))),
                    )
            if configured < safe_floor:
                issues.append(
                    f"🚨 Pool-Size Drift in {bucket}: configured min_days={configured} falls "
                    f"below safe pool capacity floor {safe_floor}d "
                    f"(unique={unique}, max_freq={max_freq}, ceiling={ceiling}d)"
                )
        else:
            # Multi-entity buckets: ensure min_days stays at least 20% of feasible ceiling.
            safe_floor = max(1, int(ceiling * 0.20))
            if configured < safe_floor:
                issues.append(
                    f"🚨 Pool-Size Drift in {bucket}: configured min_days={configured} falls "
                    f"below safe multi-entity floor {safe_floor}d "
                    f"(unique={unique}, max_freq={max_freq}, ceiling={ceiling}d)"
                )

    return issues


def _build_fixture_lookahead_index(fixtures_map, start_date, total_days, effective_min_days=None):
    """
    Precompute per-day upcoming fixture entities and dynamically derived fixture clubs.

    Returns:
      - upcoming_by_day: list of length `total_days`, where `upcoming_by_day[day_idx]` maps
        each club/nationality/competition bucket in `ENTITY_FREEZE_CONFIG` to a dict mapping
        each canonical entity appearing in any fixture within the next `min_days` days
        (`day_idx < fx_day_idx < day_idx + min_days`) to its list of upcoming fixture
        entries `(fx_day_idx, is_primary, opponent_entity)`.
      - dynamic_marquee_clubs: frozenset of canonical non-international club names present
        anywhere in `fixtures_map`.
    """
    min_days_map = (
        {bucket: cfg["min_days"] for bucket, cfg in ENTITY_FREEZE_CONFIG.items()}
        if effective_min_days is None
        else effective_min_days
    )
    fixture_clubs_by_day = defaultdict(list)
    fixture_nations_by_day = defaultdict(list)
    fixture_comps_by_day = defaultdict(list)
    dynamic_marquee_clubs = set()

    for fx_date_str, raw_fxs in (fixtures_map or {}).items():
        try:
            fx_date = _parse_date(fx_date_str)
        except (TypeError, ValueError):
            continue
        if fx_date is None:
            continue
        fx_day_idx = (fx_date - start_date).days
        if isinstance(raw_fxs, dict):
            fxs = [raw_fxs]
        elif isinstance(raw_fxs, list):
            fxs = raw_fxs
        else:
            continue

        for fx_rank, fx in enumerate(fxs):
            if not isinstance(fx, dict):
                continue
            comp = canonicalize_competition_name(fx.get("competition", ""))
            is_intl = comp in INTERNATIONAL_COMPETITIONS
            is_primary = fx_rank == 0
            if is_intl:
                home_e = canonicalize_nationality(fx.get("home_club", ""))
                away_e = canonicalize_nationality(fx.get("away_club", ""))
                if home_e or away_e:
                    fixture_nations_by_day[fx_day_idx].append((is_primary, home_e, away_e))
            else:
                home_e = canonicalize_club_name(fx.get("home_club", ""))
                away_e = canonicalize_club_name(fx.get("away_club", ""))
                if home_e or away_e:
                    fixture_clubs_by_day[fx_day_idx].append((is_primary, home_e, away_e))
                    if home_e:
                        dynamic_marquee_clubs.add(home_e)
                    if away_e:
                        dynamic_marquee_clubs.add(away_e)
                if comp:
                    fixture_comps_by_day[fx_day_idx].append((is_primary, comp, None))

    lookahead_buckets = [
        (bucket, cfg["entity_type"], min_days_map.get(bucket, cfg["min_days"]))
        for bucket, cfg in ENTITY_FREEZE_CONFIG.items()
        if cfg.get("entity_type") in ("club", "club_secondary", "nationality", "competition")
    ]
    club_fixture_days = sorted(fixture_clubs_by_day.items())
    nation_fixture_days = sorted(fixture_nations_by_day.items())
    comp_fixture_days = sorted(fixture_comps_by_day.items())

    upcoming_by_day = []
    for d_idx in range(total_days):
        day_upcoming = {}
        for bucket, entity_type, min_days in lookahead_buckets:
            if entity_type in ("club", "club_secondary"):
                source = club_fixture_days
            elif entity_type == "nationality":
                source = nation_fixture_days
            else:
                source = comp_fixture_days
            end_idx = d_idx + min_days
            entities = defaultdict(list)
            for fx_day_idx, fx_pairs in source:
                if fx_day_idx <= d_idx:
                    continue
                if fx_day_idx >= end_idx:
                    break
                for is_primary, home_e, away_e in fx_pairs:
                    if home_e:
                        entities[home_e].append((fx_day_idx, is_primary, away_e))
                    if away_e:
                        entities[away_e].append((fx_day_idx, is_primary, home_e))
            day_upcoming[bucket] = dict(entities)

        # Pair-and-club lookahead: upcoming fixture club pairs and participating clubs
        # within the 100-day freeze window so non-matchday rotation avoids burning
        # derby-pair and club-connected puzzles ahead of upcoming matchdays.
        for mode_prefix, mode_min_days in (
            (
                "transfer_destination",
                min_days_map.get(
                    "transfer_destination", ENTITY_FREEZE_CONFIG["transfer_destination"]["min_days"]
                ),
            ),
            (
                "career_flight",
                min_days_map.get(
                    "career_flight", ENTITY_FREEZE_CONFIG["career_flight"]["min_days"]
                ),
            ),
            ("player_chain", FREEZE_DAYS),
            ("anyone_but", FREEZE_DAYS),
            ("this_and_that", FREEZE_DAYS),
            ("more_or_less", MORE_OR_LESS_LOOKAHEAD_DAYS),
            ("footy_grid", FOOTY_GRID_LOOKAHEAD_DAYS),
        ):
            mode_end_idx = d_idx + mode_min_days
            mode_pairs = defaultdict(list)
            mode_clubs = defaultdict(list)
            for fx_day_idx, fx_pairs in club_fixture_days:
                if fx_day_idx <= d_idx:
                    continue
                if fx_day_idx >= mode_end_idx:
                    break
                for is_primary, home_e, away_e in fx_pairs:
                    if home_e and away_e:
                        pair_key = tuple(sorted([home_e, away_e]))
                        mode_pairs[pair_key].append((fx_day_idx, is_primary))
                    if home_e:
                        mode_clubs[home_e].append((fx_day_idx, is_primary, away_e))
                    if away_e:
                        mode_clubs[away_e].append((fx_day_idx, is_primary, home_e))
            day_upcoming[f"{mode_prefix}_pairs"] = dict(mode_pairs)
            day_upcoming[f"{mode_prefix}_clubs"] = dict(mode_clubs)

        # International lookahead for nationality-bearing modes so non-matchday rotation
        # reserves puzzles featuring competing nations ahead of international breaks.
        for mode_prefix, mode_min_days in (
            ("transfer_destination", FREEZE_DAYS),
            ("career_flight", FREEZE_DAYS),
            ("played_with", FREEZE_DAYS),
            ("teammates", FREEZE_DAYS),
            ("passport_fc", PASSPORT_FC_NAT_LOOKAHEAD_DAYS),
            ("player_chain", FREEZE_DAYS),
            ("anyone_but", FREEZE_DAYS),
            ("this_and_that", FREEZE_DAYS),
            ("more_or_less", MORE_OR_LESS_LOOKAHEAD_DAYS),
            ("footy_grid", FOOTY_GRID_LOOKAHEAD_DAYS),
        ):
            mode_end_idx = d_idx + mode_min_days
            mode_nats = defaultdict(list)
            for fx_day_idx, fx_pairs in nation_fixture_days:
                if fx_day_idx <= d_idx:
                    continue
                if fx_day_idx >= mode_end_idx:
                    break
                for is_primary, home_e, away_e in fx_pairs:
                    if home_e:
                        mode_nats[home_e].append((fx_day_idx, is_primary, away_e))
                    if away_e:
                        mode_nats[away_e].append((fx_day_idx, is_primary, home_e))
            day_upcoming[f"{mode_prefix}_nats"] = dict(mode_nats)

        upcoming_by_day.append(day_upcoming)

    return upcoming_by_day, frozenset(dynamic_marquee_clubs)


def _build_bucket_valid_entities(metadata):
    """Build per-entity-bucket valid canonical entity pools for Pass 2 lookahead scoring."""
    club_puzzles = metadata.get("transfer_club_puzzles", {})
    scorers_club_puzzles = metadata.get("scorers_club_puzzles", {})
    return {
        "passport_fc": set(metadata.get("passport_club_puzzles", {}).keys()),
        "club_connect": set(club_puzzles.keys()),
        "top_scorers": set(scorers_club_puzzles.keys()),
        "linem_up_club": set(metadata.get("linem_up_club_puzzles", {}).keys()),
        "footy_grid_club": set(metadata.get("footy_grid_club_puzzles", {}).keys()),
        "footy_grid_nationality": set(metadata.get("footy_grid_nat_puzzles", {}).keys()),
        "top_transfers_club": {
            c for c, pids in club_puzzles.items() if any(p % 2 == 1 for p in pids)
        },
        "top_transfers_nationality": {
            n
            for n, pids in metadata.get("transfer_nat_puzzles", {}).items()
            if any(p % 2 == 0 for p in pids)
        },
    }


def _deterministic_historical_puzzle(game_id, c_date, launch_date, cycle_days):
    """Compute a deterministic puzzle ID for a historical date when absent from existing ledger."""
    diff = (c_date - launch_date).days
    if diff >= 0:
        return (diff % cycle_days) + 1
    if game_id in PRE_LAUNCH_FILLERS:
        return ((PRE_LAUNCH_FILLERS[game_id] + diff - 1) % cycle_days) + 1
    return (diff % cycle_days) + 1


def resolve_total_days(
    start_date=DEFAULT_START_DATE,
    total_days=365,
    freeze_before=None,
    min_forward_days=None,
):
    """Compute effective schedule length in days from start_date.

    When `min_forward_days` is provided, guarantees the ledger extends at least
    `min_forward_days` calendar days beyond `freeze_before` (so `total_days` grows
    automatically past 365 while keeping `start_date` anchored at `2026-07-27`).
    When `min_forward_days` is None, returns `total_days` verbatim for backward
    compatibility with fixed-length callers and unit tests.
    """
    start_d = _parse_date(start_date)
    base_days = int(total_days) if total_days is not None else 365
    if base_days <= 0:
        raise ValueError(f"total_days must be positive, got {base_days}")

    if min_forward_days is None:
        return base_days

    min_fwd = int(min_forward_days)
    if min_fwd < 0:
        raise ValueError(f"min_forward_days must be non-negative, got {min_fwd}")

    freeze_d = _parse_date(freeze_before) if freeze_before is not None else _utc_today()
    end_date = freeze_d + datetime.timedelta(days=min_fwd)
    required_days = (end_date - start_d).days + 1
    return max(base_days, required_days)


def build_schedule_ledger(
    start_date=DEFAULT_START_DATE,
    total_days=365,
    freeze_before=None,
    existing_ledger=None,
    games_json_path=None,
    min_forward_days=None,
):
    """
    Generates a deterministic schedule ledger for all active modes in games.json enforcing:
    1. Preservation of committed historical dates (<= freeze_before) for existing modes while
       backfilling missing active modes deterministically from launchDate and cycleDays.
    2. >= 100-day repeat freeze per puzzle ID across all active games.
    3. Configurable entity repeat freeze on clubs and nationalities with deterministic LRU
       fallback for small-cardinality pools (passport_fc, top_transfers nationalities).
    4. Derby alternation for repeat head-to-head fixtures.
    5. Contextual matchday alignment across club_connect, top_transfers, top_scorers,
       linem_up, transfer_destination, played_with, teammates, and passport_fc.
    """
    start_date = _parse_date(start_date)
    freeze_before_date = _parse_date(freeze_before) if freeze_before is not None else _utc_today()
    total_days = resolve_total_days(
        start_date=start_date,
        total_days=total_days,
        freeze_before=freeze_before_date,
        min_forward_days=min_forward_days,
    )

    active_games = load_active_games(games_json_path)
    game_ids = [g["id"] for g in active_games]
    game_meta_map = {g["id"]: g for g in active_games}

    fixtures_map = load_fixtures_map()
    metadata = load_puzzle_metadata()
    prior_ledger = load_existing_ledger() if existing_ledger is None else existing_ledger

    club_puzzles = metadata["transfer_club_puzzles"]
    nat_puzzles = metadata["transfer_nat_puzzles"]
    scorers_comp_puzzles = metadata["scorers_comp_puzzles"]
    scorers_club_puzzles = metadata["scorers_club_puzzles"]
    scorers_nat_puzzles = metadata.get("scorers_nat_puzzles", {})
    passport_club_puzzles = metadata["passport_club_puzzles"]
    linem_up_clash_puzzles = metadata["linem_up_clash_puzzles"]
    linem_up_club_puzzles = metadata["linem_up_club_puzzles"]
    linem_up_comp_puzzles = metadata["linem_up_comp_puzzles"]
    linem_up_nat_puzzles = metadata.get("linem_up_nat_puzzles", {})
    puzzle_to_linem_up_clubs = metadata.get("puzzle_to_linem_up_clubs", {})
    destination_club_puzzles = metadata["destination_club_puzzles"]
    destination_pair_puzzles = metadata["destination_pair_puzzles"]
    puzzle_to_destination_clubs = metadata["puzzle_to_destination_clubs"]
    played_with_club_puzzles = metadata["played_with_club_puzzles"]
    teammates_club_puzzles = metadata["teammates_club_puzzles"]
    player_chain_club_puzzles = metadata["player_chain_club_puzzles"]
    player_chain_pair_puzzles = metadata["player_chain_pair_puzzles"]
    puzzle_to_player_chain_clubs = metadata["puzzle_to_player_chain_clubs"]
    anyone_but_club_puzzles = metadata["anyone_but_club_puzzles"]
    anyone_but_pair_puzzles = metadata["anyone_but_pair_puzzles"]
    anyone_but_dual_club_puzzles = metadata["anyone_but_dual_club_puzzles"]
    puzzle_to_anyone_but_clubs = metadata["puzzle_to_anyone_but_clubs"]
    puzzle_to_anyone_but_pairs = metadata["puzzle_to_anyone_but_pairs"]
    this_and_that_club_puzzles = metadata["this_and_that_club_puzzles"]
    this_and_that_pair_puzzles = metadata["this_and_that_pair_puzzles"]
    puzzle_to_this_and_that_clubs = metadata["puzzle_to_this_and_that_clubs"]
    more_or_less_club_puzzles = metadata.get("more_or_less_club_puzzles", {})
    more_or_less_pair_puzzles = metadata.get("more_or_less_pair_puzzles", {})
    puzzle_to_more_or_less_clubs = metadata.get("puzzle_to_more_or_less_clubs", {})
    footy_grid_club_puzzles = metadata.get("footy_grid_club_puzzles", {})
    footy_grid_pair_puzzles = metadata.get("footy_grid_pair_puzzles", {})
    puzzle_to_footy_grid_clubs = metadata.get("puzzle_to_footy_grid_clubs", {})

    passport_nat_puzzles = metadata.get("passport_nat_puzzles", {})
    puzzle_to_passport_nats = metadata.get("puzzle_to_passport_nats", {})
    destination_nat_puzzles = metadata.get("destination_nat_puzzles", {})
    puzzle_to_destination_nats = metadata.get("puzzle_to_destination_nats", {})
    played_with_nat_puzzles = metadata.get("played_with_nat_puzzles", {})
    puzzle_to_played_with_nats = metadata.get("puzzle_to_played_with_nats", {})
    teammates_nat_puzzles = metadata.get("teammates_nat_puzzles", {})
    puzzle_to_teammates_nats = metadata.get("puzzle_to_teammates_nats", {})
    player_chain_nat_puzzles = metadata.get("player_chain_nat_puzzles", {})
    puzzle_to_player_chain_nats = metadata.get("puzzle_to_player_chain_nats", {})
    anyone_but_nat_puzzles = metadata.get("anyone_but_nat_puzzles", {})
    puzzle_to_anyone_but_nats = metadata.get("puzzle_to_anyone_but_nats", {})
    this_and_that_nat_puzzles = metadata.get("this_and_that_nat_puzzles", {})
    puzzle_to_this_and_that_nats = metadata.get("puzzle_to_this_and_that_nats", {})
    more_or_less_nat_puzzles = metadata.get("more_or_less_nat_puzzles", {})
    puzzle_to_more_or_less_nats = metadata.get("puzzle_to_more_or_less_nats", {})
    footy_grid_nat_puzzles = metadata.get("footy_grid_nat_puzzles", {})
    puzzle_to_footy_grid_nats = metadata.get("puzzle_to_footy_grid_nats", {})

    mode_nat_lookahead = {
        "transfer_destination": {
            "nats_bucket": "transfer_destination_nats",
            "puzzle_to_nats": puzzle_to_destination_nats,
            "nat_puzzles": destination_nat_puzzles,
        },
        "career_flight": {
            "nats_bucket": "career_flight_nats",
            "puzzle_to_nats": puzzle_to_destination_nats,
            "nat_puzzles": destination_nat_puzzles,
        },
        "played_with": {
            "nats_bucket": "played_with_nats",
            "puzzle_to_nats": puzzle_to_played_with_nats,
            "nat_puzzles": played_with_nat_puzzles,
        },
        "teammates": {
            "nats_bucket": "teammates_nats",
            "puzzle_to_nats": puzzle_to_teammates_nats,
            "nat_puzzles": teammates_nat_puzzles,
        },
        "passport_fc": {
            "nats_bucket": "passport_fc_nats",
            "puzzle_to_nats": puzzle_to_passport_nats,
            "nat_puzzles": passport_nat_puzzles,
        },
        "player_chain": {
            "nats_bucket": "player_chain_nats",
            "puzzle_to_nats": puzzle_to_player_chain_nats,
            "nat_puzzles": player_chain_nat_puzzles,
        },
        "anyone_but": {
            "nats_bucket": "anyone_but_nats",
            "puzzle_to_nats": puzzle_to_anyone_but_nats,
            "nat_puzzles": anyone_but_nat_puzzles,
        },
        "this_and_that": {
            "nats_bucket": "this_and_that_nats",
            "puzzle_to_nats": puzzle_to_this_and_that_nats,
            "nat_puzzles": this_and_that_nat_puzzles,
        },
        "more_or_less": {
            "nats_bucket": "more_or_less_nats",
            "puzzle_to_nats": puzzle_to_more_or_less_nats,
            "nat_puzzles": more_or_less_nat_puzzles,
        },
        "footy_grid": {
            "nats_bucket": "footy_grid_nats",
            "puzzle_to_nats": puzzle_to_footy_grid_nats,
            "nat_puzzles": footy_grid_nat_puzzles,
        },
    }

    pair_club_lookahead = {
        "transfer_destination": {
            "pairs_bucket": "transfer_destination_pairs",
            "clubs_bucket": "transfer_destination_clubs",
            "puzzle_to_clubs": puzzle_to_destination_clubs,
            "puzzle_to_pairs": None,
            "pair_puzzles": destination_pair_puzzles,
            "club_puzzles": destination_club_puzzles,
        },
        "career_flight": {
            "pairs_bucket": "career_flight_pairs",
            "clubs_bucket": "career_flight_clubs",
            "puzzle_to_clubs": puzzle_to_destination_clubs,
            "puzzle_to_pairs": None,
            "pair_puzzles": destination_pair_puzzles,
            "club_puzzles": destination_club_puzzles,
        },
        "player_chain": {
            "pairs_bucket": "player_chain_pairs",
            "clubs_bucket": "player_chain_clubs",
            "puzzle_to_clubs": puzzle_to_player_chain_clubs,
            "puzzle_to_pairs": None,
            "pair_puzzles": player_chain_pair_puzzles,
            "club_puzzles": player_chain_club_puzzles,
        },
        "anyone_but": {
            "pairs_bucket": "anyone_but_pairs",
            "clubs_bucket": "anyone_but_clubs",
            "puzzle_to_clubs": puzzle_to_anyone_but_clubs,
            "puzzle_to_pairs": puzzle_to_anyone_but_pairs,
            "pair_puzzles": anyone_but_pair_puzzles,
            "club_puzzles": anyone_but_club_puzzles,
        },
        "this_and_that": {
            "pairs_bucket": "this_and_that_pairs",
            "clubs_bucket": "this_and_that_clubs",
            "puzzle_to_clubs": puzzle_to_this_and_that_clubs,
            "puzzle_to_pairs": None,
            "pair_puzzles": this_and_that_pair_puzzles,
            "club_puzzles": this_and_that_club_puzzles,
        },
        "more_or_less": {
            "pairs_bucket": "more_or_less_pairs",
            "clubs_bucket": "more_or_less_clubs",
            "puzzle_to_clubs": puzzle_to_more_or_less_clubs,
            "puzzle_to_pairs": None,
            "pair_puzzles": more_or_less_pair_puzzles,
            "club_puzzles": more_or_less_club_puzzles,
        },
        "footy_grid": {
            "pairs_bucket": "footy_grid_pairs",
            "clubs_bucket": "footy_grid_clubs",
            "puzzle_to_clubs": puzzle_to_footy_grid_clubs,
            "puzzle_to_pairs": None,
            "pair_puzzles": footy_grid_pair_puzzles,
            "club_puzzles": footy_grid_club_puzzles,
        },
    }

    def game_cycle(game_id):
        return game_meta_map[game_id]["cycle_days"]

    # State tracking
    last_used_puzzles = {gid: {} for gid in game_ids}
    puzzle_usage_counts = {gid: Counter() for gid in game_ids}
    puzzle_usage_days = {gid: defaultdict(list) for gid in game_ids}
    last_used_entities = {bucket: {} for bucket in ENTITY_FREEZE_CONFIG}
    last_used_cross_mode_players = {}
    last_used_cross_mode_clue_players = {}
    last_used_cross_mode_clubs = {}
    last_featured_derby = {}

    def _puzzle_recency_key(game_id, pnum):
        """Return (usage_count, last_used_day) with unplayed puzzles ranked first as (0, -1)."""
        return (
            puzzle_usage_counts[game_id].get(pnum, 0),
            last_used_puzzles[game_id].get(pnum, -1),
        )

    def _puzzle_cycle_window_uses(game_id, pnum, cur_day_idx, cycle_len):
        """Count appearances of pnum within the trailing cycle_len-day sliding window."""
        cutoff = cur_day_idx - cycle_len + 1
        return sum(1 for d in puzzle_usage_days[game_id].get(pnum, ()) if d >= cutoff)

    _entity_drain_modes = frozenset({"passport_fc", "club_connect", "top_transfers"})
    puzzle_to_transfer_club = metadata.get("puzzle_to_transfer_club", {})
    puzzle_to_transfer_nat = metadata.get("puzzle_to_transfer_nat", {})
    puzzle_to_passport_club = metadata.get("puzzle_to_passport_club", {})

    def _entity_remaining_unplayed_in_cycle(game_id, pnum, cur_day_idx, cycle_len):
        """Count sibling puzzles sharing pnum's primary entity with 0 uses in the trailing cycle window.

        Returns 0 for entities that have never been played yet so fresh cursor-seeded
        schedules preserve exact cursor order on initial rotation.
        """
        if game_id == "passport_fc":
            club = puzzle_to_passport_club.get(pnum)
            if not club or last_used_entities["passport_fc"].get(club) is None:
                return 0
            siblings = passport_club_puzzles.get(club, ())
        elif game_id == "club_connect":
            club = puzzle_to_transfer_club.get(pnum)
            if not club or last_used_entities["club_connect"].get(club) is None:
                return 0
            siblings = club_puzzles.get(club, ())
        elif game_id == "top_transfers":
            if pnum % 2 == 1:
                club = puzzle_to_transfer_club.get(pnum)
                if not club or last_used_entities["top_transfers_club"].get(club) is None:
                    return 0
                siblings = [p for p in club_puzzles.get(club, ()) if p % 2 == 1]
            else:
                nat = puzzle_to_transfer_nat.get(pnum)
                if not nat or last_used_entities["top_transfers_nationality"].get(nat) is None:
                    return 0
                siblings = [p for p in nat_puzzles.get(nat, ()) if p % 2 == 0]
        else:
            return 0
        return sum(
            1
            for sib in siblings
            if _puzzle_cycle_window_uses(game_id, sib, cur_day_idx, cycle_len) == 0
        )

    def _entity_store(bucket):
        return last_used_entities.get(bucket)

    # Resolve dynamic pool-bounded freeze windows consistently for lookahead & generation
    effective_min_days = resolve_effective_freeze_windows(metadata, active_games=active_games)

    # Precompute upcoming fixture entity lookahead index (date-scoped per mode).
    upcoming_fixture_entities, _ = _build_fixture_lookahead_index(
        fixtures_map, start_date, total_days, effective_min_days=effective_min_days
    )
    _named_derby_keywords = (
        "clásico",
        "clasico",
        "clássico",
        "classique",
        "madonnina",
        "klassiker",
        "north london",
        "manchester derby",
        "north west",
        "derby d",
        "madrid derby",
        "capitale",
        "seville derby",
        "basque derby",
        "valencian",
        "lisboa",
        "merseyside derby",
        "derbi barcelon",
        "derby della mole",
        "west london derby",
        "derby del sole",
        "olympico",
    )
    named_derby_days = set()
    for _fx_d_str, _raw_fxs in (fixtures_map or {}).items():
        _fx_d = _parse_date(_fx_d_str)
        if _fx_d is None:
            continue
        _fxs_list = (
            [_raw_fxs]
            if isinstance(_raw_fxs, dict)
            else (_raw_fxs if isinstance(_raw_fxs, list) else [])
        )
        if _fxs_list and isinstance(_fxs_list[0], dict):
            _clash_lower = str(_fxs_list[0].get("clash_name", "")).lower()
            if any(kw in _clash_lower for kw in _named_derby_keywords):
                named_derby_days.add((_fx_d - start_date).days)
    bucket_valid_entities = _build_bucket_valid_entities(metadata)

    def _compute_context_matched_games(puzzles_map, ctx):
        """Return ordered list of game_ids whose scheduled puzzle aligns with ctx's clubs, nations, or competition."""
        if not isinstance(ctx, dict) or not isinstance(puzzles_map, dict):
            return []
        c_comp = canonicalize_competition_name(ctx.get("competition", ""))
        intl = c_comp in INTERNATIONAL_COMPETITIONS
        c_clubs = set()
        c_nats = set()
        for field in ("featured_club", "home_club", "away_club"):
            raw_val = ctx.get(field, "")
            if not raw_val:
                continue
            if intl:
                nk = canonicalize_nationality(raw_val)
                if nk:
                    c_nats.add(nk)
            else:
                ck = canonicalize_club_name(raw_val)
                if ck:
                    c_clubs.add(ck)
        h_key = canonicalize_club_name(ctx.get("home_club", "")) if not intl else ""
        a_key = canonicalize_club_name(ctx.get("away_club", "")) if not intl else ""
        d_key = tuple(sorted([h_key, a_key])) if (h_key and a_key) else None

        matched = []
        for gid in game_ids:
            pnum = puzzles_map.get(gid)
            if pnum is None:
                continue
            is_aligned = False
            if gid == "club_connect":
                is_aligned = not intl and any(pnum in club_puzzles.get(c, ()) for c in c_clubs)
            elif gid == "top_transfers":
                if intl:
                    is_aligned = any(pnum in nat_puzzles.get(n, ()) for n in c_nats)
                else:
                    is_aligned = any(pnum in club_puzzles.get(c, ()) for c in c_clubs)
            elif gid == "top_scorers":
                is_aligned = (
                    any(pnum in scorers_club_puzzles.get(c, ()) for c in c_clubs)
                    or any(pnum in scorers_nat_puzzles.get(n, ()) for n in c_nats)
                    or (bool(c_comp) and pnum in scorers_comp_puzzles.get(c_comp, ()))
                )
            elif gid == "linem_up":
                is_aligned = (
                    (bool(d_key) and pnum in linem_up_clash_puzzles.get(d_key, ()))
                    or any(pnum in linem_up_club_puzzles.get(c, ()) for c in c_clubs)
                    or any(pnum in linem_up_nat_puzzles.get(n, ()) for n in c_nats)
                    or (bool(c_comp) and pnum in linem_up_comp_puzzles.get(c_comp, ()))
                )
            elif gid == "transfer_destination":
                is_aligned = (
                    (bool(d_key) and pnum in destination_pair_puzzles.get(d_key, ()))
                    or any(pnum in destination_club_puzzles.get(c, ()) for c in c_clubs)
                    or any(pnum in destination_nat_puzzles.get(n, ()) for n in c_nats)
                )
            elif gid == "played_with":
                is_aligned = any(
                    pnum in played_with_club_puzzles.get(c, ()) for c in c_clubs
                ) or any(pnum in played_with_nat_puzzles.get(n, ()) for n in c_nats)
            elif gid == "teammates":
                is_aligned = any(pnum in teammates_club_puzzles.get(c, ()) for c in c_clubs) or any(
                    pnum in teammates_nat_puzzles.get(n, ()) for n in c_nats
                )
            elif gid == "passport_fc":
                is_aligned = any(pnum in passport_club_puzzles.get(c, ()) for c in c_clubs) or any(
                    pnum in passport_nat_puzzles.get(n, ()) for n in c_nats
                )
            elif gid in pair_club_lookahead:
                pc_cfg = pair_club_lookahead[gid]
                nat_map = mode_nat_lookahead.get(gid, {}).get("nat_puzzles", {})
                is_aligned = (
                    (bool(d_key) and pnum in pc_cfg["pair_puzzles"].get(d_key, ()))
                    or (
                        gid == "anyone_but"
                        and bool(d_key)
                        and pnum in anyone_but_dual_club_puzzles.get(d_key, ())
                    )
                    or any(pnum in pc_cfg["club_puzzles"].get(c, ()) for c in c_clubs)
                    or any(pnum in nat_map.get(n, ()) for n in c_nats)
                )
            if is_aligned:
                matched.append(gid)
        return matched

    ledger = {}
    freeze_idx = max(-1, min(total_days - 1, (freeze_before_date - start_date).days))
    last_historical_pnum = {}

    # ── Phase 1: Preserve Historical Dates (<= freeze_before) & Backfill Missing Modes ──
    for d_idx in range(freeze_idx + 1):
        c_date = start_date + datetime.timedelta(days=d_idx)
        d_str = c_date.strftime("%Y-%m-%d")
        prior_entry = prior_ledger.get(d_str) if isinstance(prior_ledger, dict) else None
        prior_puzzles = prior_entry.get("puzzles", {}) if isinstance(prior_entry, dict) else {}
        prior_ctx = (
            _canonicalize_matchday_context(prior_entry.get("matchday_context"))
            if isinstance(prior_entry, dict)
            else None
        )

        day_entry = {"puzzles": {}, "matchday_context": prior_ctx}

        if isinstance(prior_ctx, dict):
            if not str(prior_ctx.get("hook_pt") or "").strip():
                prior_ctx["hook_pt"] = _resolve_hook_pt(
                    prior_ctx.get("hook", ""),
                    prior_ctx.get("competition", ""),
                    prior_ctx.get("hook_pt"),
                    clash_name=prior_ctx.get("clash_name", ""),
                )
            p_home = canonicalize_club_name(prior_ctx.get("home_club", ""))
            p_away = canonicalize_club_name(prior_ctx.get("away_club", ""))
            p_feat = canonicalize_club_name(prior_ctx.get("featured_club", ""))
            if p_home and p_away and p_feat:
                last_featured_derby[tuple(sorted([p_home, p_away]))] = p_feat

        for g in active_games:
            gid = g["id"]
            g_cycle = g["cycle_days"]
            existing_pnum = prior_puzzles.get(gid)
            if isinstance(existing_pnum, int) and 1 <= existing_pnum <= g_cycle:
                pnum = existing_pnum
            else:
                pnum = _deterministic_historical_puzzle(gid, c_date, g["launch_date"], g_cycle)

            day_entry["puzzles"][gid] = pnum
            last_used_puzzles[gid][pnum] = d_idx
            puzzle_usage_counts[gid][pnum] += 1
            puzzle_usage_days[gid][pnum].append(d_idx)
            last_historical_pnum[gid] = pnum

            for bucket, entity_key, _ in _entities_for_puzzle(gid, pnum, metadata):
                store = _entity_store(bucket)
                if store is not None and entity_key:
                    store[entity_key] = d_idx

            for cm_pid, _ in _cross_mode_players_for_puzzle(gid, pnum, metadata):
                if cm_pid:
                    last_used_cross_mode_players[cm_pid] = d_idx

            for clue_pid, _ in _cross_mode_clue_players_for_puzzle(gid, pnum, metadata):
                if clue_pid:
                    last_used_cross_mode_clue_players[clue_pid] = d_idx

            for canon_club, _ in _cross_mode_clubs_for_puzzle(gid, pnum, metadata):
                if canon_club:
                    last_used_cross_mode_clubs[canon_club] = d_idx

        if isinstance(prior_ctx, dict) and "context_matched_games" not in prior_ctx:
            prior_ctx["context_matched_games"] = _compute_context_matched_games(
                day_entry["puzzles"], prior_ctx
            )

        ledger[d_str] = day_entry

    # Initialize sequential rotation cursors and prior-day puzzle tracking for Phase 2
    rotation_cursor = {}
    last_scheduled_pnum = dict(last_historical_pnum)
    phase2_start_date = start_date + datetime.timedelta(days=freeze_idx + 1)
    for g in active_games:
        gid = g["id"]
        g_cycle = g["cycle_days"]
        if gid in last_historical_pnum:
            rotation_cursor[gid] = (last_historical_pnum[gid] % g_cycle) + 1
        else:
            diff = (phase2_start_date - g["launch_date"]).days
            rotation_cursor[gid] = (diff % g_cycle) + 1

    # ── Phase 2: Contextual & Entity-Freeze-Protected Scheduling (> freeze_before) ──
    for day_idx in range(freeze_idx + 1, total_days):
        current_date = start_date + datetime.timedelta(days=day_idx)
        date_str = current_date.strftime("%Y-%m-%d")
        raw_day_fixtures = fixtures_map.get(date_str)
        if isinstance(raw_day_fixtures, dict):
            day_fixtures = [raw_day_fixtures]
        elif isinstance(raw_day_fixtures, list):
            day_fixtures = raw_day_fixtures
        else:
            day_fixtures = []

        day_entry = {"puzzles": {}, "matchday_context": None}
        day_used_clubs = set()
        day_used_featured_players = set()
        day_used_clue_players = set()

        def is_puzzle_valid(
            game_id,
            pnum,
            target_club=None,
            is_matchday=False,
            allow_marquee=False,
            enforce_entity_freeze=True,
        ):
            # 1. Universal 100-day repeat freeze per puzzle ID
            last_p = last_used_puzzles[game_id].get(pnum)
            if last_p is not None and (day_idx - last_p) < FREEZE_DAYS:
                return False

            entities = _entities_for_puzzle(game_id, pnum, metadata)

            # 2. On non-matchday rotation passes (including matchday fallbacks),
            #    enforce date-scoped per-mode fixture lookahead windows so clubs with
            #    upcoming fixtures are protected while clubs with zero future fixtures
            #    remain eligible in Pass 1 rotation.
            if not is_matchday and not allow_marquee:
                for bucket, entity_key, _ in entities:
                    if (
                        bucket
                        and entity_key
                        and entity_key in upcoming_fixture_entities[day_idx].get(bucket, ())
                    ):
                        return False
                if game_id in pair_club_lookahead:
                    pc_cfg = pair_club_lookahead[game_id]
                    p_clubs = pc_cfg["puzzle_to_clubs"].get(pnum)
                    if p_clubs:
                        upcoming_pairs = upcoming_fixture_entities[day_idx].get(
                            pc_cfg["pairs_bucket"], ()
                        )
                        p_explicit_pairs = (
                            pc_cfg["puzzle_to_pairs"].get(pnum)
                            if pc_cfg["puzzle_to_pairs"] is not None
                            else None
                        )
                        for h_club, a_club in upcoming_pairs:
                            if p_explicit_pairs is not None:
                                if (h_club, a_club) in p_explicit_pairs:
                                    return False
                            elif h_club in p_clubs and a_club in p_clubs:
                                return False
                        upcoming_clubs = upcoming_fixture_entities[day_idx].get(
                            pc_cfg["clubs_bucket"], ()
                        )
                        if any(c in upcoming_clubs for c in p_clubs):
                            return False
                if game_id in mode_nat_lookahead:
                    nat_cfg = mode_nat_lookahead[game_id]
                    p_nats = nat_cfg["puzzle_to_nats"].get(pnum)
                    if p_nats:
                        upcoming_nats = upcoming_fixture_entities[day_idx].get(
                            nat_cfg["nats_bucket"], ()
                        )
                        if any(n in upcoming_nats for n in p_nats):
                            return False

            # 3. top_transfers parity: odd = club mode, even = nationality mode
            if game_id == "top_transfers" and target_club and pnum % 2 == 0:
                return False

            # 4. Entity repeat freeze enforcement across all tracked entities for this puzzle
            if enforce_entity_freeze:
                for bucket, entity_key, _ in entities:
                    if bucket and entity_key:
                        min_gap = effective_min_days[bucket]
                        store = _entity_store(bucket)
                        if store is not None:
                            last_e = store.get(entity_key)
                            if last_e is not None and (day_idx - last_e) < min_gap:
                                return False

                # 5. Cross-mode player uniqueness across the 6 player-centric modes
                #    (blocks same-day and consecutive-day featured and clue-player collisions).
                for cm_pid, _ in _cross_mode_players_for_puzzle(game_id, pnum, metadata):
                    if cm_pid:
                        last_cm_day = last_used_cross_mode_players.get(cm_pid)
                        if (
                            last_cm_day is not None
                            and (day_idx - last_cm_day) < CROSS_MODE_PLAYER_MIN_DAYS
                        ):
                            return False
                        last_clue_day = last_used_cross_mode_clue_players.get(cm_pid)
                        if (
                            last_clue_day is not None
                            and (day_idx - last_clue_day) < CROSS_MODE_PLAYER_MIN_DAYS
                        ):
                            return False
                        if cm_pid in day_used_clue_players:
                            return False
                for clue_pid, _ in _cross_mode_clue_players_for_puzzle(game_id, pnum, metadata):
                    if clue_pid:
                        if (
                            clue_pid in day_used_featured_players
                            or clue_pid in day_used_clue_players
                        ):
                            return False
                        last_feat_day = last_used_cross_mode_players.get(clue_pid)
                        if (
                            last_feat_day is not None
                            and (day_idx - last_feat_day) < CROSS_MODE_PLAYER_MIN_DAYS
                        ):
                            return False
                        last_clue_day = last_used_cross_mode_clue_players.get(clue_pid)
                        if (
                            last_clue_day is not None
                            and (day_idx - last_clue_day) < CROSS_MODE_PLAYER_MIN_DAYS
                        ):
                            return False

                # 6. Cross-mode club uniqueness across the 5 club-centric modes for non-fixture
                #    puzzles (blocks same-day collisions and adjacent-day repeats, including
                #    non-fixture fallbacks on matchdays and across matchday boundaries).
                if not is_matchday:
                    for canon_club, _ in _cross_mode_clubs_for_puzzle(game_id, pnum, metadata):
                        if not canon_club:
                            continue
                        if canon_club in day_used_clubs:
                            return False
                        last_club_day = last_used_cross_mode_clubs.get(canon_club)
                        if (
                            last_club_day is not None
                            and (day_idx - last_club_day) < CROSS_MODE_CLUB_MIN_DAYS
                        ):
                            return False

            return True

        _sync_top_teams_canon = frozenset(canonicalize_club_name(c) for c in _SYNC_TOP_TEAMS if c)

        def _club_pool_counts(canon_c):
            if not canon_c:
                return (0, 0)
            primary_pool = len(club_puzzles.get(canon_c, ())) + len(
                passport_club_puzzles.get(canon_c, ())
            )
            secondary_pool = (
                len(scorers_club_puzzles.get(canon_c, ()))
                + len(linem_up_club_puzzles.get(canon_c, ()))
                + len(destination_club_puzzles.get(canon_c, ()))
                + len(played_with_club_puzzles.get(canon_c, ()))
                + len(teammates_club_puzzles.get(canon_c, ()))
                + sum(
                    len(pc["club_puzzles"].get(canon_c, ())) for pc in pair_club_lookahead.values()
                )
            )
            return (primary_pool, secondary_pool)

        def _club_feature_rank(raw_c, canon_c):
            if not canon_c:
                return (0, 0, 0, 0, 0)
            is_giant = 1 if (raw_c in _SYNC_TOP_TEAMS or canon_c in _sync_top_teams_canon) else 0
            primary_pool, secondary_pool = _club_pool_counts(canon_c)
            if is_giant and primary_pool > 0:
                # Two giants that both have primary-mode puzzles tie here so home_club is
                # preserved, avoiding over-concentration on a handful of mega-clubs.
                return (1, 1, 1, 0, 0)
            return (
                is_giant,
                1 if primary_pool > 0 else 0,
                1 if (primary_pool + secondary_pool) > 0 else 0,
                primary_pool,
                secondary_pool,
            )

        def _prepare_fixture(fx, cal_idx=0):
            fx_home = fx.get("home_club", "")
            fx_away = fx.get("away_club", "")
            fx_comp = fx.get("competition", "")
            fx_clash = fx.get("clash_name", f"{fx_home} vs {fx_away}")
            fx_canon_home = canonicalize_club_name(fx_home)
            fx_canon_away = canonicalize_club_name(fx_away)
            fx_canon_comp = canonicalize_competition_name(fx_comp)
            fx_is_intl = fx_canon_comp in INTERNATIONAL_COMPETITIONS
            fx_derby_key = (
                tuple(sorted([fx_canon_home, fx_canon_away]))
                if (fx_canon_home and fx_canon_away)
                else None
            )

            # Derby alternation: feature the club NOT featured in the previous meeting.
            # When no prior derby alternation history exists, prefer the giant club in
            # TOP_TEAMS and the club with a larger non-zero puzzle pool instead of
            # blindly defaulting to home_club (which can be a zero-puzzle cup minnow).
            last_club = last_featured_derby.get(fx_derby_key) if fx_derby_key else None
            if last_club == fx_canon_home:
                fx_chosen, fx_alt = fx_away, fx_home
                fx_canon_chosen, fx_canon_alt = fx_canon_away, fx_canon_home
            elif last_club == fx_canon_away:
                fx_chosen, fx_alt = fx_home, fx_away
                fx_canon_chosen, fx_canon_alt = fx_canon_home, fx_canon_away
            elif not fx_is_intl and fx_canon_home and fx_canon_away:
                if _club_feature_rank(fx_away, fx_canon_away) > _club_feature_rank(
                    fx_home, fx_canon_home
                ):
                    fx_chosen, fx_alt = fx_away, fx_home
                    fx_canon_chosen, fx_canon_alt = fx_canon_away, fx_canon_home
                else:
                    fx_chosen, fx_alt = fx_home, fx_away
                    fx_canon_chosen, fx_canon_alt = fx_canon_home, fx_canon_away
            else:
                fx_chosen, fx_alt = fx_home, fx_away
                fx_canon_chosen, fx_canon_alt = fx_canon_home, fx_canon_away

            return {
                "fixture": fx,
                "home": fx_home,
                "away": fx_away,
                "comp": fx_comp,
                "clash_name": fx_clash,
                "canon_comp": fx_canon_comp,
                "is_international": fx_is_intl,
                "derby_key": fx_derby_key,
                "chosen_club": fx_chosen,
                "alt_club": fx_alt,
                "canon_chosen": fx_canon_chosen,
                "canon_alt": fx_canon_alt,
                "prestige_tier": fixture_prestige_tier(fx),
                "cal_idx": cal_idx,
            }

        def _fixture_alignment_score(prep):
            """Score a fixture by independent primary-mode alignment (club_connect, top_transfers) with passport_fc tie-breaker."""
            if prep["is_international"]:
                if "top_transfers" not in game_meta_map:
                    return (0, 0)
                tt_aligned = 0
                for raw_c in (prep["chosen_club"], prep["alt_club"]):
                    nat_cands = [
                        p
                        for p in nat_puzzles.get(canonicalize_nationality(raw_c), [])
                        if p % 2 == 0
                    ]
                    if any(
                        is_puzzle_valid(
                            "top_transfers",
                            p,
                            is_matchday=True,
                            allow_marquee=True,
                            enforce_entity_freeze=True,
                        )
                        for p in nat_cands
                    ):
                        tt_aligned = 1
                        break
                return (tt_aligned, 0)

            club_pairs = [
                (raw_c, canon_c)
                for raw_c, canon_c in (
                    (prep["chosen_club"], prep["canon_chosen"]),
                    (prep["alt_club"], prep["canon_alt"]),
                )
                if canon_c
            ]
            is_comp_milestone = bool(
                prep["fixture"].get("milestone") and not club_pairs and prep["canon_comp"]
            )
            if is_comp_milestone:
                seen_ms = set()
                for raw_ms in COMPETITION_FALLBACK_CLUBS.get(prep["canon_comp"], ()):
                    canon_ms = canonicalize_club_name(raw_ms)
                    if canon_ms and canon_ms not in seen_ms:
                        seen_ms.add(canon_ms)
                        club_pairs.append((raw_ms, canon_ms))

            cc_aligned = 0
            if "club_connect" in game_meta_map:
                for raw_c, canon_c in club_pairs:
                    if any(
                        is_puzzle_valid(
                            "club_connect",
                            p,
                            target_club=raw_c,
                            is_matchday=not is_comp_milestone,
                            allow_marquee=True,
                            enforce_entity_freeze=True,
                        )
                        for p in club_puzzles.get(canon_c, [])
                    ):
                        cc_aligned = 1
                        break

            tt_aligned = 0
            if "top_transfers" in game_meta_map:
                for raw_c, canon_c in club_pairs:
                    if any(
                        is_puzzle_valid(
                            "top_transfers",
                            p,
                            target_club=raw_c,
                            is_matchday=not is_comp_milestone,
                            allow_marquee=True,
                            enforce_entity_freeze=True,
                        )
                        for p in club_puzzles.get(canon_c, [])
                        if p % 2 == 1
                    ):
                        tt_aligned = 1
                        break

            pfc_aligned = 0
            if "passport_fc" in game_meta_map:
                for _raw_c, canon_c in club_pairs:
                    if any(
                        is_puzzle_valid(
                            "passport_fc",
                            p,
                            is_matchday=not is_comp_milestone,
                            allow_marquee=True,
                            enforce_entity_freeze=True,
                        )
                        for p in passport_club_puzzles.get(canon_c, [])
                    ):
                        pfc_aligned = 1
                        break

            # Evaluate competition-level domestic cup final milestones using their parent league
            # fallback from DOMESTIC_CUP_FALLBACK_LEAGUE when primary club pools are exhausted.
            if is_comp_milestone and (cc_aligned + tt_aligned) == 0:
                fallback_league = DOMESTIC_CUP_FALLBACK_LEAGUE.get(prep["canon_comp"])
                if fallback_league:
                    league_ts = any(
                        is_puzzle_valid(
                            "top_scorers",
                            p,
                            is_matchday=True,
                            allow_marquee=True,
                            enforce_entity_freeze=True,
                        )
                        for p in scorers_comp_puzzles.get(fallback_league, ())
                    )
                    league_lu = any(
                        is_puzzle_valid(
                            "linem_up",
                            p,
                            is_matchday=True,
                            allow_marquee=True,
                            enforce_entity_freeze=True,
                        )
                        for p in linem_up_comp_puzzles.get(fallback_league, ())
                    )
                    if league_ts or league_lu:
                        cc_aligned = 1

            return (cc_aligned + tt_aligned, pfc_aligned)

        fixture = None
        chosen_club = None
        alt_club = None
        canon_chosen = None
        canon_alt = None
        canon_comp = None
        clash_name = None
        derby_key = None
        home = ""
        away = ""
        comp = ""
        is_international = False
        prepared_fixtures = []
        secondary_matchday_clubs = []
        secondary_derby_keys = []
        is_milestone = False
        milestone_comp_clubs = []
        colliding_milestones = []

        if day_fixtures:
            prepared_fixtures = [
                _prepare_fixture(fx, cal_idx=idx) for idx, fx in enumerate(day_fixtures)
            ]
            if len(prepared_fixtures) > 1:

                def _fixture_sort_key(prep):
                    cc_tt_score, pfc_score = _fixture_alignment_score(prep)
                    return (
                        prep["prestige_tier"],
                        -cc_tt_score,
                        -pfc_score,
                        prep["cal_idx"],
                    )

                prepared_fixtures = sorted(prepared_fixtures, key=_fixture_sort_key)
            active_prep = prepared_fixtures[0]

            fixture = active_prep["fixture"]
            home = active_prep["home"]
            away = active_prep["away"]
            comp = active_prep["comp"]
            clash_name = active_prep["clash_name"]
            canon_comp = active_prep["canon_comp"]
            is_international = active_prep["is_international"]
            derby_key = active_prep["derby_key"]
            chosen_club = active_prep["chosen_club"]
            alt_club = active_prep["alt_club"]
            canon_chosen = active_prep["canon_chosen"]
            canon_alt = active_prep["canon_alt"]

            # Competition-affiliated fallback clubs for milestone dates (empty home/away clubs)
            is_milestone = bool(
                not is_international and not canon_chosen and not canon_alt and canon_comp
            )
            # Build ordered secondary colliding-fixture clubs and derby pairs from remaining fixtures
            seen_sec_clubs = {c for c in (canon_chosen, canon_alt) if c}
            seen_sec_derbies = {derby_key} if derby_key else set()
            for sec_prep in prepared_fixtures[1:]:
                if (
                    is_milestone
                    and sec_prep["fixture"].get("milestone")
                    and sec_prep["prestige_tier"] == active_prep["prestige_tier"]
                    and not sec_prep["is_international"]
                    and sec_prep["canon_comp"]
                ):
                    colliding_milestones.append(sec_prep)
                if sec_prep["is_international"]:
                    continue
                if is_milestone:
                    # On competition-level milestone dates (e.g. domestic cup finals), keep
                    # puzzle alignment focused on the milestone's own competition & affiliated
                    # clubs rather than letting unrelated colliding league fixtures hijack slots.
                    continue
                sec_dk = sec_prep["derby_key"]
                if sec_dk and sec_dk not in seen_sec_derbies:
                    seen_sec_derbies.add(sec_dk)
                    secondary_derby_keys.append(sec_dk)
                for sec_raw, sec_canon in (
                    (sec_prep["chosen_club"], sec_prep["canon_chosen"]),
                    (sec_prep["alt_club"], sec_prep["canon_alt"]),
                ):
                    if sec_canon and sec_canon not in seen_sec_clubs:
                        seen_sec_clubs.add(sec_canon)
                        secondary_matchday_clubs.append((sec_raw, sec_canon))

            if is_milestone:
                seen_ms_clubs = set()
                ms_comp_keys = [canon_comp] + [
                    sec_ms["canon_comp"] for sec_ms in colliding_milestones
                ]
                for ms_comp_key in ms_comp_keys:
                    for raw_ms_club in COMPETITION_FALLBACK_CLUBS.get(ms_comp_key, ()):
                        canon_ms_club = canonicalize_club_name(raw_ms_club)
                        if canon_ms_club and canon_ms_club not in seen_ms_clubs:
                            seen_ms_clubs.add(canon_ms_club)
                            milestone_comp_clubs.append((raw_ms_club, canon_ms_club))

        secondary_canon_clubs = [canon_c for _, canon_c in secondary_matchday_clubs]

        def _order_milestone_clubs(club_pairs, upcoming_entities):
            """Order milestone fallback clubs deterministically, preferring non-upcoming clubs first and farthest/fewest upcoming fixtures next."""
            if not club_pairs or not upcoming_entities:
                return club_pairs

            def _upcoming_sort_key(item):
                idx_pos, pair = item
                canon_c = pair[1]
                entries = (
                    upcoming_entities.get(canon_c) if isinstance(upcoming_entities, dict) else None
                )
                if not entries:
                    if canon_c not in upcoming_entities:
                        return (0, 0, 0, idx_pos)
                    return (1, 0, 0, idx_pos)
                earliest_fx_day = min(e[0] for e in entries)
                return (1, len(entries), -earliest_fx_day, idx_pos)

            return [pair for _, pair in sorted(enumerate(club_pairs), key=_upcoming_sort_key)]

        def record_selection(game_id, pnum):
            last_used_puzzles[game_id][pnum] = day_idx
            puzzle_usage_counts[game_id][pnum] += 1
            puzzle_usage_days[game_id][pnum].append(day_idx)
            for bucket, entity_key, _ in _entities_for_puzzle(game_id, pnum, metadata):
                store = _entity_store(bucket)
                if store is not None and entity_key:
                    store[entity_key] = day_idx
            for cm_pid, _ in _cross_mode_players_for_puzzle(game_id, pnum, metadata):
                if cm_pid:
                    last_used_cross_mode_players[cm_pid] = day_idx
                    day_used_featured_players.add(cm_pid)
            for clue_pid, _ in _cross_mode_clue_players_for_puzzle(game_id, pnum, metadata):
                if clue_pid:
                    last_used_cross_mode_clue_players[clue_pid] = day_idx
                    day_used_clue_players.add(clue_pid)
            for canon_club, _ in _cross_mode_clubs_for_puzzle(game_id, pnum, metadata):
                if canon_club:
                    day_used_clubs.add(canon_club)
                    last_used_cross_mode_clubs[canon_club] = day_idx
            last_scheduled_pnum[game_id] = pnum
            day_entry["puzzles"][game_id] = pnum

        def select_from_rotation(game_id, preferred_parity=None):
            """
            Select the next freeze-valid puzzle from the game's rotation cursor.
            Falls back deterministically to marquee-allowed, then least-recently-used entity.
            """
            g_cycle = game_cycle(game_id)
            curr = rotation_cursor[game_id]

            # Build candidate scan order starting at curr
            ordered = [((curr + offset - 1) % g_cycle) + 1 for offset in range(g_cycle)]
            if preferred_parity is not None:
                parity_ordered = [p for p in ordered if p % 2 == preferred_parity] + [
                    p for p in ordered if p % 2 != preferred_parity
                ]
            else:
                parity_ordered = ordered

            # Pass 1: Strict freeze + date-scoped lookahead reservation, ranked by
            # (parity_mismatch, unplayed_ever, cycle_uses, usage_count, last_used_day, idx_pos)
            best_pass1_key = None
            best_pass1_candidate = None
            mode_repeat_cap = 2 if game_id == "passport_fc" else MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE
            for idx_pos, candidate in enumerate(parity_ordered):
                cycle_uses = _puzzle_cycle_window_uses(game_id, candidate, day_idx, g_cycle)
                if cycle_uses >= mode_repeat_cap:
                    continue
                if not is_puzzle_valid(
                    game_id,
                    candidate,
                    is_matchday=False,
                    allow_marquee=False,
                    enforce_entity_freeze=True,
                ):
                    continue
                parity_mismatch = (
                    0 if (preferred_parity is None or candidate % 2 == preferred_parity) else 1
                )
                usage_count, last_day = _puzzle_recency_key(game_id, candidate)
                unplayed_ever = 0 if usage_count == 0 else 1
                entity_rem = (
                    _entity_remaining_unplayed_in_cycle(game_id, candidate, day_idx, g_cycle)
                    if game_id in _entity_drain_modes
                    else 0
                )
                key = (
                    (
                        parity_mismatch,
                        unplayed_ever,
                        cycle_uses,
                        -entity_rem if cycle_uses == 0 else 0,
                        last_day,
                        usage_count,
                        idx_pos,
                    )
                    if game_id in _entity_drain_modes
                    else (
                        parity_mismatch,
                        unplayed_ever,
                        cycle_uses,
                        last_day,
                        usage_count,
                        idx_pos,
                    )
                )
                if best_pass1_key is None or key < best_pass1_key:
                    best_pass1_key = key
                    best_pass1_candidate = candidate
                    if (
                        game_id not in _entity_drain_modes
                        and parity_mismatch == 0
                        and unplayed_ever == 0
                        and last_day == -1
                    ):
                        break
            if best_pass1_candidate is not None and (
                best_pass1_key[2] == 0 if game_id in _entity_drain_modes else best_pass1_key[2] < 2
            ):
                record_selection(game_id, best_pass1_candidate)
                rotation_cursor[game_id] = (best_pass1_candidate % g_cycle) + 1
                return best_pass1_candidate

            # Pass 2: Strict freeze, relaxing marquee/lookahead reservation if Pass 1 pool is
            # exhausted; prefer candidates that do not burn the last alignable club/nation of
            # an upcoming fixture (then furthest upcoming fixture, then cursor order).
            pass2_candidates = []
            for idx_pos, candidate in enumerate(parity_ordered):
                if not is_puzzle_valid(
                    game_id,
                    candidate,
                    is_matchday=False,
                    allow_marquee=True,
                    enforce_entity_freeze=True,
                ):
                    continue
                if game_id in pair_club_lookahead:
                    pc_cfg = pair_club_lookahead[game_id]
                    p_clubs = pc_cfg["puzzle_to_clubs"].get(candidate, frozenset())
                    p_explicit_pairs = (
                        pc_cfg["puzzle_to_pairs"].get(candidate, frozenset())
                        if pc_cfg["puzzle_to_pairs"] is not None
                        else None
                    )
                    upcoming_pairs = upcoming_fixture_entities[day_idx].get(
                        pc_cfg["pairs_bucket"], {}
                    )
                    upcoming_clubs = upcoming_fixture_entities[day_idx].get(
                        pc_cfg["clubs_bucket"], {}
                    )
                    kills_pair = 0
                    bridges_pairs = 0
                    kills_club = 0
                    club_hits = 0
                    nearest_delta = 10**9
                    mode_last_used = last_used_puzzles[game_id]
                    mode_pair_puzzles = pc_cfg["pair_puzzles"]
                    mode_club_puzzles = pc_cfg["club_puzzles"]

                    for pair_key, fx_entries in upcoming_pairs.items():
                        matches_pair = (
                            pair_key in p_explicit_pairs
                            if p_explicit_pairs is not None
                            else (pair_key[0] in p_clubs and pair_key[1] in p_clubs)
                        )
                        if matches_pair:
                            bridges_pairs += len(fx_entries)
                            pair_pool = mode_pair_puzzles.get(pair_key, [])
                            for fx_day_idx, _is_primary in fx_entries:
                                delta = fx_day_idx - day_idx
                                if delta < nearest_delta:
                                    nearest_delta = delta
                                has_other = any(
                                    other_p != candidate
                                    and (
                                        mode_last_used.get(other_p) is None
                                        or (fx_day_idx - mode_last_used[other_p]) >= FREEZE_DAYS
                                    )
                                    for other_p in pair_pool
                                )
                                if not has_other:
                                    kills_pair += 1

                    for c in p_clubs:
                        fx_entries = upcoming_clubs.get(c)
                        if not fx_entries:
                            continue
                        club_hits += len(fx_entries)
                        club_pool = mode_club_puzzles.get(c, [])
                        for fx_day_idx, _is_primary, _opp in fx_entries:
                            delta = fx_day_idx - day_idx
                            if delta < nearest_delta:
                                nearest_delta = delta
                            has_other = any(
                                other_p != candidate
                                and (
                                    mode_last_used.get(other_p) is None
                                    or (fx_day_idx - mode_last_used[other_p]) >= FREEZE_DAYS
                                )
                                for other_p in club_pool
                            )
                            if not has_other:
                                kills_club += 1

                    kills_nat = 0
                    nat_hits = 0
                    if game_id in mode_nat_lookahead:
                        nat_cfg = mode_nat_lookahead[game_id]
                        p_nats = nat_cfg["puzzle_to_nats"].get(candidate, frozenset())
                        upcoming_nats = upcoming_fixture_entities[day_idx].get(
                            nat_cfg["nats_bucket"], {}
                        )
                        mode_nat_puzzles = nat_cfg["nat_puzzles"]
                        for n in p_nats:
                            fx_entries = upcoming_nats.get(n)
                            if not fx_entries:
                                continue
                            nat_hits += len(fx_entries)
                            nat_pool = mode_nat_puzzles.get(n, [])
                            for fx_day_idx, _is_primary, _opp in fx_entries:
                                delta = fx_day_idx - day_idx
                                if delta < nearest_delta:
                                    nearest_delta = delta
                                has_other = any(
                                    other_p != candidate
                                    and (
                                        mode_last_used.get(other_p) is None
                                        or (fx_day_idx - mode_last_used[other_p]) >= FREEZE_DAYS
                                    )
                                    for other_p in nat_pool
                                )
                                if not has_other:
                                    kills_nat += 1

                    cycle_uses = _puzzle_cycle_window_uses(game_id, candidate, day_idx, g_cycle)
                    repeat_cap_hit = 1 if cycle_uses >= MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE else 0
                    usage_count, last_day = _puzzle_recency_key(game_id, candidate)
                    unplayed_ever = 0 if usage_count == 0 else 1
                    pass2_candidates.append(
                        (
                            repeat_cap_hit,
                            kills_pair,
                            kills_nat,
                            kills_club,
                            unplayed_ever,
                            cycle_uses,
                            usage_count,
                            bridges_pairs,
                            club_hits + nat_hits,
                            -nearest_delta,
                            last_day,
                            idx_pos,
                            candidate,
                        )
                    )
                    continue

                entities = _entities_for_puzzle(game_id, candidate, metadata)
                kills_primary = 0
                kills_any = 0
                entity_primary_hits = 0
                entity_hits = 0
                nat_primary_hits = 0
                nat_hits = 0
                nearest_delta = 10**9
                for bucket, entity_key, _ in entities:
                    if not (bucket and entity_key):
                        continue
                    upcoming_list = (
                        upcoming_fixture_entities[day_idx].get(bucket, {}).get(entity_key, [])
                    )
                    if not upcoming_list:
                        continue
                    entity_hits += len(upcoming_list)
                    store = _entity_store(bucket)
                    min_gap = effective_min_days[bucket]
                    valid_pool = bucket_valid_entities.get(bucket)
                    for fx_day_idx, is_primary, opponent in upcoming_list:
                        delta = fx_day_idx - day_idx
                        if delta < nearest_delta:
                            nearest_delta = delta
                        if is_primary:
                            entity_primary_hits += 1
                        opp_last = store.get(opponent) if (store is not None and opponent) else None
                        opp_missing = (not opponent) or (
                            valid_pool is not None and opponent not in valid_pool
                        )
                        opp_frozen = opp_missing or (
                            opp_last is not None and (fx_day_idx - opp_last) < min_gap
                        )
                        if opp_frozen:
                            kills_any += 1
                            if is_primary:
                                kills_primary += 1
                        elif opponent:
                            opp_upcoming = (
                                upcoming_fixture_entities[day_idx].get(bucket, {}).get(opponent, [])
                            )
                            for fx2_day_idx, is_prim2, opp2 in opp_upcoming:
                                if fx_day_idx < fx2_day_idx < fx_day_idx + min_gap:
                                    opp2_last = (
                                        store.get(opp2) if (store is not None and opp2) else None
                                    )
                                    opp2_missing = (not opp2) or (
                                        valid_pool is not None and opp2 not in valid_pool
                                    )
                                    opp2_frozen = opp2_missing or (
                                        opp2_last is not None
                                        and (fx2_day_idx - opp2_last) < min_gap
                                    )
                                    if opp2_frozen:
                                        kills_any += 1
                                        if is_prim2:
                                            kills_primary += 1
                                        break

                if game_id in mode_nat_lookahead:
                    nat_cfg = mode_nat_lookahead[game_id]
                    p_nats = nat_cfg["puzzle_to_nats"].get(candidate, frozenset())
                    upcoming_nats = upcoming_fixture_entities[day_idx].get(
                        nat_cfg["nats_bucket"], {}
                    )
                    mode_nat_puzzles = nat_cfg["nat_puzzles"]
                    mode_last_used = last_used_puzzles[game_id]
                    for n in p_nats:
                        fx_entries = upcoming_nats.get(n)
                        if not fx_entries:
                            continue
                        nat_hits += len(fx_entries)
                        nat_pool = mode_nat_puzzles.get(n, [])
                        for fx_day_idx, is_primary, _opp in fx_entries:
                            delta = fx_day_idx - day_idx
                            if delta < nearest_delta:
                                nearest_delta = delta
                            if is_primary:
                                nat_primary_hits += 1
                            has_other = any(
                                other_p != candidate
                                and (
                                    mode_last_used.get(other_p) is None
                                    or (fx_day_idx - mode_last_used[other_p]) >= FREEZE_DAYS
                                )
                                for other_p in nat_pool
                            )
                            if not has_other:
                                kills_any += 1
                                if is_primary:
                                    kills_primary += 1

                total_upcoming_hits = entity_hits + nat_hits
                parity_mismatch = (
                    0 if (preferred_parity is None or candidate % 2 == preferred_parity) else 1
                )
                usage_count, last_day = _puzzle_recency_key(game_id, candidate)
                unplayed_ever = 0 if usage_count == 0 else 1
                cycle_uses = _puzzle_cycle_window_uses(game_id, candidate, day_idx, g_cycle)
                repeat_cap_hit = 1 if cycle_uses >= mode_repeat_cap else 0
                if total_upcoming_hits == 0:
                    pass2_candidates.append(
                        (
                            repeat_cap_hit,
                            parity_mismatch,
                            0,
                            0,
                            unplayed_ever,
                            cycle_uses,
                            last_day,
                            0,
                            0,
                            0,
                            0,
                            0,
                            -(10**9),
                            usage_count,
                            idx_pos,
                            candidate,
                        )
                    )
                    continue

                pass2_candidates.append(
                    (
                        repeat_cap_hit,
                        parity_mismatch,
                        kills_any,
                        kills_primary,
                        unplayed_ever,
                        cycle_uses,
                        last_day,
                        1,
                        entity_primary_hits,
                        entity_hits,
                        nat_primary_hits,
                        nat_hits,
                        -nearest_delta,
                        usage_count,
                        idx_pos,
                        candidate,
                    )
                )

            if pass2_candidates:
                pass2_candidates.sort()
                chosen = pass2_candidates[0][-1]
                record_selection(game_id, chosen)
                rotation_cursor[game_id] = (chosen % g_cycle) + 1
                return chosen

            # Pass 3: Deterministic LRU entity fallback (always preserving 100-day puzzle-ID freeze)
            lru_candidates = []
            for idx_pos, candidate in enumerate(parity_ordered):
                if not is_puzzle_valid(
                    game_id,
                    candidate,
                    is_matchday=False,
                    allow_marquee=True,
                    enforce_entity_freeze=False,
                ):
                    continue
                entities = _entities_for_puzzle(game_id, candidate, metadata)
                last_e = -(10**9)
                for bucket, entity_key, _ in entities:
                    store = _entity_store(bucket)
                    if store is not None and entity_key:
                        e_last = store.get(entity_key, -(10**9))
                        if e_last > last_e:
                            last_e = e_last
                for cm_pid, _ in _cross_mode_players_for_puzzle(game_id, candidate, metadata):
                    if cm_pid:
                        cm_last = last_used_cross_mode_players.get(cm_pid, -(10**9))
                        if cm_last > last_e:
                            last_e = cm_last
                        clue_last = last_used_cross_mode_clue_players.get(cm_pid, -(10**9))
                        if clue_last > last_e:
                            last_e = clue_last
                        if cm_pid in day_used_clue_players and day_idx > last_e:
                            last_e = day_idx
                for clue_pid, _ in _cross_mode_clue_players_for_puzzle(
                    game_id, candidate, metadata
                ):
                    if clue_pid:
                        feat_last = last_used_cross_mode_players.get(clue_pid, -(10**9))
                        if feat_last > last_e:
                            last_e = feat_last
                        clue_last = last_used_cross_mode_clue_players.get(clue_pid, -(10**9))
                        if clue_last > last_e:
                            last_e = clue_last
                        if (
                            clue_pid in day_used_featured_players
                            or clue_pid in day_used_clue_players
                        ) and day_idx > last_e:
                            last_e = day_idx
                for canon_club, _ in _cross_mode_clubs_for_puzzle(game_id, candidate, metadata):
                    if not canon_club:
                        continue
                    if canon_club in day_used_clubs and day_idx > last_e:
                        last_e = day_idx
                    club_last = last_used_cross_mode_clubs.get(canon_club, -(10**9))
                    if club_last > last_e:
                        last_e = club_last
                parity_mismatch = (
                    0 if (preferred_parity is None or candidate % 2 == preferred_parity) else 1
                )
                usage_count, last_day = _puzzle_recency_key(game_id, candidate)
                repeat_cap_hit = (
                    1
                    if _puzzle_cycle_window_uses(game_id, candidate, day_idx, g_cycle)
                    >= mode_repeat_cap
                    else 0
                )
                lru_candidates.append(
                    (
                        repeat_cap_hit,
                        last_e,
                        parity_mismatch,
                        usage_count,
                        last_day,
                        idx_pos,
                        candidate,
                    )
                )

            if lru_candidates:
                lru_candidates.sort()
                chosen = lru_candidates[0][-1]
                record_selection(game_id, chosen)
                rotation_cursor[game_id] = (chosen % g_cycle) + 1
                return chosen

            # Ultimate fallback: cursor position (should never be reached with cycle >= 100)
            record_selection(game_id, curr)
            rotation_cursor[game_id] = (curr % g_cycle) + 1
            return curr

        def select_first_valid(game_id, candidates, target_club=None, is_matchday=True):
            best_key = None
            best_p = None
            g_cycle = game_meta_map.get(game_id, {}).get("cycle_days", 0)
            mode_repeat_cap = 2 if game_id == "passport_fc" else MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE
            for orig_idx, p in enumerate(candidates):
                if (
                    g_cycle > 0
                    and _puzzle_cycle_window_uses(game_id, p, day_idx, g_cycle) >= mode_repeat_cap
                ):
                    continue
                if not is_puzzle_valid(
                    game_id,
                    p,
                    target_club=target_club,
                    is_matchday=is_matchday,
                    allow_marquee=True,
                    enforce_entity_freeze=True,
                ):
                    continue
                usage_count, last_day = _puzzle_recency_key(game_id, p)
                key = (usage_count, last_day, orig_idx)
                if best_key is None or key < best_key:
                    best_key = key
                    best_p = p
                    if usage_count == 0 and last_day == -1:
                        break
            if best_p is not None:
                record_selection(game_id, best_p)
                return best_p
            return None

        def select_first_valid_tiered(game_id, tiers, target_club=None, is_matchday=True):
            for tier in tiers:
                if not tier:
                    continue
                chosen = select_first_valid(
                    game_id,
                    tier,
                    target_club=target_club,
                    is_matchday=is_matchday,
                )
                if chosen is not None:
                    return chosen
            return None

        chosen_club_actual = None
        matched_games = []

        # A. Club Connect (Club Matchday Target -> Secondary Colliding Fixtures -> Milestone Fallback)
        if "club_connect" in game_meta_map:
            selected_cc = None
            if fixture and not is_international:
                for raw_c, canon_c in [(chosen_club, canon_chosen), (alt_club, canon_alt)]:
                    if not canon_c:
                        continue
                    p = select_first_valid(
                        "club_connect",
                        club_puzzles.get(canon_c, []),
                        target_club=raw_c,
                        is_matchday=True,
                    )
                    if p is not None:
                        selected_cc = p
                        chosen_club_actual = raw_c
                        break
            if selected_cc is not None:
                matched_games.append("club_connect")
            elif fixture and not is_international:
                if secondary_matchday_clubs:
                    for raw_c, canon_c in secondary_matchday_clubs:
                        p = select_first_valid(
                            "club_connect",
                            club_puzzles.get(canon_c, []),
                            target_club=raw_c,
                            is_matchday=False,
                        )
                        if p is not None:
                            selected_cc = p
                            break
                if selected_cc is None and milestone_comp_clubs:
                    upcoming_cc = upcoming_fixture_entities[day_idx].get("club_connect", ())
                    for raw_c, canon_c in _order_milestone_clubs(milestone_comp_clubs, upcoming_cc):
                        p = select_first_valid(
                            "club_connect",
                            club_puzzles.get(canon_c, []),
                            target_club=raw_c,
                            is_matchday=False,
                        )
                        if p is not None:
                            selected_cc = p
                            matched_games.append("club_connect")
                            break
            if selected_cc is None:
                select_from_rotation("club_connect")

        # B. Top Transfers (Club/Nationality Matchday Target -> Secondary Colliding Fixtures -> Milestone Fallback)
        if "top_transfers" in game_meta_map:
            selected_tt = None
            if fixture:
                raw_cand_pairs = []
                if chosen_club_actual:
                    raw_cand_pairs.append(
                        (chosen_club_actual, canonicalize_club_name(chosen_club_actual))
                    )
                raw_cand_pairs.extend([(chosen_club, canon_chosen), (alt_club, canon_alt)])
                cand_pairs = []
                seen_canons = set()
                for raw_c, canon_c in raw_cand_pairs:
                    dedup_key = canonicalize_nationality(raw_c) if is_international else canon_c
                    if dedup_key and dedup_key not in seen_canons:
                        seen_canons.add(dedup_key)
                        cand_pairs.append((raw_c, canon_c))

                for raw_c, canon_c in cand_pairs:
                    if not canon_c:
                        continue
                    if is_international:
                        nat_cands = [
                            p
                            for p in nat_puzzles.get(canonicalize_nationality(raw_c), [])
                            if p % 2 == 0
                        ]
                        p = select_first_valid("top_transfers", nat_cands, is_matchday=True)
                        if p is not None:
                            selected_tt = p
                            if not chosen_club_actual:
                                chosen_club_actual = raw_c
                            break
                    else:
                        club_cands = [p for p in club_puzzles.get(canon_c, []) if p % 2 == 1]
                        p = select_first_valid(
                            "top_transfers",
                            club_cands,
                            target_club=raw_c,
                            is_matchday=True,
                        )
                        if p is not None:
                            selected_tt = p
                            if not chosen_club_actual:
                                chosen_club_actual = raw_c
                            break

            if selected_tt is not None:
                matched_games.append("top_transfers")
            elif fixture and not is_international:
                if secondary_matchday_clubs:
                    for raw_c, canon_c in secondary_matchday_clubs:
                        club_cands = [p for p in club_puzzles.get(canon_c, []) if p % 2 == 1]
                        p = select_first_valid(
                            "top_transfers",
                            club_cands,
                            target_club=raw_c,
                            is_matchday=False,
                        )
                        if p is not None:
                            selected_tt = p
                            break

                if selected_tt is None and milestone_comp_clubs:
                    upcoming_tt = upcoming_fixture_entities[day_idx].get("top_transfers_club", ())
                    pooled_tt_cands = []
                    seen_tt_cands = set()
                    for _raw_c, canon_c in _order_milestone_clubs(
                        milestone_comp_clubs, upcoming_tt
                    ):
                        for p in club_puzzles.get(canon_c, ()):
                            if p % 2 == 1 and p not in seen_tt_cands:
                                seen_tt_cands.add(p)
                                pooled_tt_cands.append(p)
                    p = select_first_valid(
                        "top_transfers",
                        pooled_tt_cands,
                        target_club=True,
                        is_matchday=False,
                    )
                    if p is not None:
                        selected_tt = p
                        matched_games.append("top_transfers")

            if selected_tt is None:
                prev_tt_pnum = last_scheduled_pnum.get("top_transfers")
                if prev_tt_pnum is not None:
                    preferred_parity = (prev_tt_pnum + 1) % 2
                else:
                    preferred_parity = rotation_cursor["top_transfers"] % 2
                select_from_rotation("top_transfers", preferred_parity=preferred_parity)

        # On non-matchdays, schedule passport_fc before top_scorers/linem_up so its tighter
        # 90-club / 75-day freeze pool is not starved by cross-mode club guards.
        if not fixture and "passport_fc" in game_meta_map:
            select_from_rotation("passport_fc")

        # Finalize matchday_context (preserving existing schema + PT-BR hook & matched games)
        ctx_entry = None
        if fixture:
            # On repeat head-to-head clashes, strictly honor derby alternation for featured_club
            # unless the alternated club has zero available puzzles while the opponent has puzzles.
            if derby_key and last_featured_derby.get(derby_key) is not None:
                if (
                    not is_international
                    and sum(_club_pool_counts(canon_chosen)) == 0
                    and sum(_club_pool_counts(canon_alt)) > 0
                ):
                    featured = alt_club
                else:
                    featured = chosen_club
            else:
                featured = chosen_club_actual or chosen_club
            if derby_key:
                last_featured_derby[derby_key] = canonicalize_club_name(featured)
            ctx_clash_name = clash_name
            ctx_hashtags = list(
                fixture.get("hashtags", [f"#{home.replace(' ', '')}", f"#{away.replace(' ', '')}"])
            )
            secondary_milestones_meta = []
            if colliding_milestones:
                combined_names = [clash_name]
                seen_tags = {t.lower() for t in ctx_hashtags}
                for sec_ms in colliding_milestones:
                    sec_fx = sec_ms["fixture"]
                    sec_name = sec_ms["clash_name"]
                    sec_comp = sec_ms["comp"]
                    if sec_name and sec_name not in combined_names:
                        combined_names.append(sec_name)
                    sec_tags = list(sec_fx.get("hashtags", []))
                    for tag in sec_tags:
                        if tag.lower() not in seen_tags:
                            seen_tags.add(tag.lower())
                            ctx_hashtags.append(tag)
                    sec_hook_en = sec_fx.get("hook", f"⚔️ {sec_name.upper()} SPECIAL!")
                    secondary_milestones_meta.append(
                        {
                            "clash_name": sec_name,
                            "competition": sec_comp,
                            "hook": sec_hook_en,
                            "hook_es": _resolve_hook_es(
                                sec_hook_en,
                                sec_comp,
                                sec_fx.get("hook_es"),
                                clash_name=sec_name,
                            ),
                            "hook_pt": _resolve_hook_pt(
                                sec_hook_en,
                                sec_comp,
                                sec_fx.get("hook_pt"),
                                clash_name=sec_name,
                            ),
                            "hashtags": sec_tags,
                        }
                    )
                ctx_clash_name = " & ".join(combined_names)

            hook_en = fixture.get("hook", f"⚔️ {clash_name.upper()} SPECIAL!")
            hook_es = _resolve_hook_es(hook_en, comp, fixture.get("hook_es"), clash_name=clash_name)
            hook_pt = _resolve_hook_pt(hook_en, comp, fixture.get("hook_pt"), clash_name=clash_name)
            ctx_entry = {
                "clash_name": ctx_clash_name,
                "competition": comp,
                "home_club": home,
                "away_club": away,
                "featured_club": featured,
                "hook": hook_en,
                "hook_es": hook_es,
                "hook_pt": hook_pt,
                "hashtags": ctx_hashtags,
                "context_matched_games": [],
            }
            if secondary_milestones_meta:
                ctx_entry["secondary_milestones"] = secondary_milestones_meta
            day_entry["matchday_context"] = ctx_entry

        # Ordered club/nationality targets for secondary matchday-aligned modes
        matchday_canon_clubs = []
        matchday_canon_nats = []
        if fixture and not is_international:
            primary_c = canonicalize_club_name(chosen_club_actual or chosen_club)
            for c in (primary_c, canon_chosen, canon_alt):
                if c and c not in matchday_canon_clubs:
                    matchday_canon_clubs.append(c)
        elif fixture and is_international:
            primary_n = canonicalize_nationality(chosen_club_actual or chosen_club)
            for n in (
                primary_n,
                canonicalize_nationality(chosen_club),
                canonicalize_nationality(alt_club),
            ):
                if n and n not in matchday_canon_nats:
                    matchday_canon_nats.append(n)

        # C. Top Scorers (Club -> International Nationality -> Competition Matchday Target)
        if "top_scorers" in game_meta_map:
            selected_ts = None
            if fixture:
                upcoming_ts_clubs = upcoming_fixture_entities[day_idx].get("top_scorers", ())
                non_contended_ts_clubs = [
                    c for c in matchday_canon_clubs if c not in upcoming_ts_clubs
                ]
                contended_ts_clubs = [c for c in matchday_canon_clubs if c in upcoming_ts_clubs]
                for c in non_contended_ts_clubs:
                    selected_ts = select_first_valid(
                        "top_scorers",
                        scorers_club_puzzles.get(c, []),
                        is_matchday=True,
                    )
                    if selected_ts is not None:
                        break
                if (
                    selected_ts is None
                    and contended_ts_clubs
                    and canon_comp
                    and canon_comp not in DOMESTIC_CUP_FALLBACK_LEAGUE
                    and len(non_contended_ts_clubs) > 0
                ):
                    selected_ts = select_first_valid(
                        "top_scorers",
                        scorers_comp_puzzles.get(canon_comp, []),
                        is_matchday=True,
                    )
                if selected_ts is None:
                    for c in contended_ts_clubs:
                        selected_ts = select_first_valid(
                            "top_scorers",
                            scorers_club_puzzles.get(c, []),
                            is_matchday=True,
                        )
                        if selected_ts is not None:
                            break
                if selected_ts is None and matchday_canon_nats:
                    ts_p_to_club = metadata.get("puzzle_to_scorers_club", {})
                    ts_p_to_comp = metadata.get("puzzle_to_scorers_comp", {})
                    upcoming_ts_comps = upcoming_fixture_entities[day_idx].get(
                        "top_scorers_competition", {}
                    )
                    for nat in matchday_canon_nats:
                        nat_cands = scorers_nat_puzzles.get(nat, [])
                        non_upcoming_ts = [
                            p
                            for p in nat_cands
                            if ts_p_to_club.get(p) not in upcoming_ts_clubs
                            and ts_p_to_comp.get(p) not in upcoming_ts_comps
                        ]
                        if non_upcoming_ts:
                            selected_ts = select_first_valid(
                                "top_scorers",
                                non_upcoming_ts,
                                is_matchday=True,
                            )
                        if selected_ts is not None:
                            break
                if selected_ts is None and matchday_canon_nats:
                    for nat in matchday_canon_nats:
                        selected_ts = select_first_valid(
                            "top_scorers",
                            scorers_nat_puzzles.get(nat, []),
                            is_matchday=True,
                        )
                        if selected_ts is not None:
                            break
                if selected_ts is None and canon_comp:
                    selected_ts = select_first_valid(
                        "top_scorers",
                        scorers_comp_puzzles.get(canon_comp, []),
                        is_matchday=True,
                    )
            if selected_ts is not None:
                matched_games.append("top_scorers")
            elif fixture:
                if secondary_canon_clubs:
                    for c in secondary_canon_clubs:
                        selected_ts = select_first_valid(
                            "top_scorers",
                            scorers_club_puzzles.get(c, []),
                            is_matchday=False,
                        )
                        if selected_ts is not None:
                            break
                if selected_ts is None and milestone_comp_clubs:
                    for _, c in _order_milestone_clubs(milestone_comp_clubs, upcoming_ts_clubs):
                        selected_ts = select_first_valid(
                            "top_scorers",
                            scorers_club_puzzles.get(c, []),
                            is_matchday=False,
                        )
                        if selected_ts is not None:
                            matched_games.append("top_scorers")
                            break
            if selected_ts is None:
                select_from_rotation("top_scorers")

        # D. Lin'em Up (Clash -> Club -> International Nationality -> Competition -> Secondary/Milestone Fallback)
        if "linem_up" in game_meta_map:
            selected_lu = None
            if fixture:
                if derby_key and derby_key in linem_up_clash_puzzles:
                    selected_lu = select_first_valid(
                        "linem_up",
                        linem_up_clash_puzzles[derby_key],
                        is_matchday=True,
                    )
                if selected_lu is None:
                    for c in matchday_canon_clubs:
                        selected_lu = select_first_valid(
                            "linem_up",
                            linem_up_club_puzzles.get(c, []),
                            is_matchday=True,
                        )
                        if selected_lu is not None:
                            break
                if selected_lu is None and matchday_canon_nats:
                    for nat in matchday_canon_nats:
                        selected_lu = select_first_valid(
                            "linem_up",
                            linem_up_nat_puzzles.get(nat, []),
                            is_matchday=True,
                        )
                        if selected_lu is not None:
                            break
                if selected_lu is None and canon_comp:
                    selected_lu = select_first_valid(
                        "linem_up",
                        linem_up_comp_puzzles.get(canon_comp, []),
                        is_matchday=True,
                    )
            if selected_lu is not None:
                matched_games.append("linem_up")
            elif fixture:
                upcoming_lu = upcoming_fixture_entities[day_idx].get("linem_up_club", ())
                upcoming_lu_set = set(upcoming_lu)
                upcoming_lu_partners = {
                    partner
                    for uc in upcoming_lu_set
                    for p in linem_up_club_puzzles.get(uc, ())
                    for partner in puzzle_to_linem_up_clubs.get(p, ())
                } - upcoming_lu_set
                if secondary_derby_keys:
                    for sec_dk in secondary_derby_keys:
                        if sec_dk in linem_up_clash_puzzles:
                            cands = linem_up_clash_puzzles[sec_dk]
                            safe_cands = [
                                p
                                for p in cands
                                if not (set(puzzle_to_linem_up_clubs.get(p, ())) & upcoming_lu_set)
                            ]
                            selected_lu = select_first_valid_tiered(
                                "linem_up",
                                [safe_cands, cands],
                                is_matchday=False,
                            )
                            if selected_lu is not None:
                                break
                if selected_lu is None and secondary_canon_clubs:
                    for c in secondary_canon_clubs:
                        cands = linem_up_club_puzzles.get(c, [])
                        partner_safe_cands = [
                            p
                            for p in cands
                            if not (
                                (set(puzzle_to_linem_up_clubs.get(p, ())) - {c})
                                & (upcoming_lu_set | upcoming_lu_partners)
                            )
                        ]
                        safe_cands = [
                            p
                            for p in cands
                            if not (
                                (set(puzzle_to_linem_up_clubs.get(p, ())) - {c}) & upcoming_lu_set
                            )
                        ]
                        selected_lu = select_first_valid_tiered(
                            "linem_up",
                            [partner_safe_cands, safe_cands, cands],
                            is_matchday=False,
                        )
                        if selected_lu is not None:
                            break
                if selected_lu is None and milestone_comp_clubs:
                    for _, c in _order_milestone_clubs(milestone_comp_clubs, upcoming_lu):
                        cands = linem_up_club_puzzles.get(c, [])
                        partner_safe_cands = [
                            p
                            for p in cands
                            if not (
                                (set(puzzle_to_linem_up_clubs.get(p, ())) - {c})
                                & (upcoming_lu_set | upcoming_lu_partners)
                            )
                        ]
                        safe_cands = [
                            p
                            for p in cands
                            if not (
                                (set(puzzle_to_linem_up_clubs.get(p, ())) - {c}) & upcoming_lu_set
                            )
                        ]
                        selected_lu = select_first_valid_tiered(
                            "linem_up",
                            [partner_safe_cands, safe_cands, cands],
                            is_matchday=False,
                        )
                        if selected_lu is not None:
                            matched_games.append("linem_up")
                            break
            if selected_lu is None:
                select_from_rotation("linem_up")

        # E. Transfer Destination (Shared-Club "Played For Both" -> Single-Club -> Secondary/Milestone Fallback)
        if "transfer_destination" in game_meta_map:
            selected_td = None
            upcoming_td_pairs = upcoming_fixture_entities[day_idx].get(
                "transfer_destination_pairs", {}
            )

            def _bridges_other_upcoming_pair(pnum, current_pair=None):
                p_clubs = puzzle_to_destination_clubs.get(pnum)
                if not p_clubs:
                    return False
                for pair_key in upcoming_td_pairs:
                    if pair_key == current_pair:
                        continue
                    if pair_key[0] in p_clubs and pair_key[1] in p_clubs:
                        return True
                return False

            if fixture and not is_international and derby_key:
                pair_cands = destination_pair_puzzles.get(derby_key, [])
                if pair_cands:
                    non_conflicting_pair = [
                        p for p in pair_cands if not _bridges_other_upcoming_pair(p, derby_key)
                    ]
                    conflicting_pair = [
                        p for p in pair_cands if _bridges_other_upcoming_pair(p, derby_key)
                    ]
                    selected_td = select_first_valid_tiered(
                        "transfer_destination",
                        (non_conflicting_pair, conflicting_pair),
                        is_matchday=True,
                    )

            if selected_td is None:
                for c in matchday_canon_clubs:
                    club_cands = destination_club_puzzles.get(c, [])
                    if not club_cands:
                        continue
                    non_bridge = [p for p in club_cands if not _bridges_other_upcoming_pair(p)]
                    bridge = [p for p in club_cands if _bridges_other_upcoming_pair(p)]
                    selected_td = select_first_valid_tiered(
                        "transfer_destination",
                        (non_bridge, bridge),
                        is_matchday=True,
                    )
                    if selected_td is not None:
                        break

            if selected_td is None and matchday_canon_nats:
                for nat in matchday_canon_nats:
                    selected_td = select_first_valid(
                        "transfer_destination",
                        destination_nat_puzzles.get(nat, []),
                        is_matchday=True,
                    )
                    if selected_td is not None:
                        break

            if selected_td is not None:
                matched_games.append("transfer_destination")

            if selected_td is None and secondary_derby_keys:
                for sec_dk in secondary_derby_keys:
                    pair_cands = destination_pair_puzzles.get(sec_dk, [])
                    if not pair_cands:
                        continue
                    non_conflicting_pair = [
                        p for p in pair_cands if not _bridges_other_upcoming_pair(p, sec_dk)
                    ]
                    conflicting_pair = [
                        p for p in pair_cands if _bridges_other_upcoming_pair(p, sec_dk)
                    ]
                    selected_td = select_first_valid_tiered(
                        "transfer_destination",
                        (non_conflicting_pair, conflicting_pair),
                        is_matchday=False,
                    )
                    if selected_td is not None:
                        break

            if selected_td is None and secondary_canon_clubs:
                for c in secondary_canon_clubs:
                    club_cands = destination_club_puzzles.get(c, [])
                    if not club_cands:
                        continue
                    non_bridge = [p for p in club_cands if not _bridges_other_upcoming_pair(p)]
                    bridge = [p for p in club_cands if _bridges_other_upcoming_pair(p)]
                    selected_td = select_first_valid_tiered(
                        "transfer_destination",
                        (non_bridge, bridge),
                        is_matchday=False,
                    )
                    if selected_td is not None:
                        break

            if selected_td is None and milestone_comp_clubs:
                upcoming_td_clubs = upcoming_fixture_entities[day_idx].get(
                    "transfer_destination_clubs", ()
                )
                for _, c in _order_milestone_clubs(milestone_comp_clubs, upcoming_td_clubs):
                    club_cands = destination_club_puzzles.get(c, [])
                    if not club_cands:
                        continue
                    non_bridge = [p for p in club_cands if not _bridges_other_upcoming_pair(p)]
                    bridge = [p for p in club_cands if _bridges_other_upcoming_pair(p)]
                    selected_td = select_first_valid_tiered(
                        "transfer_destination",
                        (non_bridge, bridge),
                        is_matchday=False,
                    )
                    if selected_td is not None:
                        matched_games.append("transfer_destination")
                        break

            if selected_td is None:
                select_from_rotation("transfer_destination")

        # F. Played With (shared_clubs / international mystery_nationality -> Secondary/Milestone Fallback)
        if "played_with" in game_meta_map:
            selected_pw = None
            for c in matchday_canon_clubs:
                selected_pw = select_first_valid(
                    "played_with",
                    played_with_club_puzzles.get(c, []),
                    is_matchday=True,
                )
                if selected_pw is not None:
                    break
            if selected_pw is None and matchday_canon_nats:
                for nat in matchday_canon_nats:
                    selected_pw = select_first_valid(
                        "played_with",
                        played_with_nat_puzzles.get(nat, []),
                        is_matchday=True,
                    )
                    if selected_pw is not None:
                        break
            if selected_pw is not None:
                matched_games.append("played_with")
            if selected_pw is None and secondary_canon_clubs:
                for c in secondary_canon_clubs:
                    selected_pw = select_first_valid(
                        "played_with",
                        played_with_club_puzzles.get(c, []),
                        is_matchday=False,
                    )
                    if selected_pw is not None:
                        break
            if selected_pw is None and milestone_comp_clubs:
                for _, c in milestone_comp_clubs:
                    selected_pw = select_first_valid(
                        "played_with",
                        played_with_club_puzzles.get(c, []),
                        is_matchday=False,
                    )
                    if selected_pw is not None:
                        matched_games.append("played_with")
                        break
            if selected_pw is None:
                select_from_rotation("played_with")

        # G. Teammates (shared_clubs / international nationality -> Secondary/Milestone Fallback)
        if "teammates" in game_meta_map:
            selected_tm = None
            for c in matchday_canon_clubs:
                selected_tm = select_first_valid(
                    "teammates",
                    teammates_club_puzzles.get(c, []),
                    is_matchday=True,
                )
                if selected_tm is not None:
                    break
            if selected_tm is None and matchday_canon_nats:
                for nat in matchday_canon_nats:
                    selected_tm = select_first_valid(
                        "teammates",
                        teammates_nat_puzzles.get(nat, []),
                        is_matchday=True,
                    )
                    if selected_tm is not None:
                        break
            if selected_tm is not None:
                matched_games.append("teammates")
            if selected_tm is None and secondary_canon_clubs:
                for c in secondary_canon_clubs:
                    selected_tm = select_first_valid(
                        "teammates",
                        teammates_club_puzzles.get(c, []),
                        is_matchday=False,
                    )
                    if selected_tm is not None:
                        break
            if selected_tm is None and milestone_comp_clubs:
                for _, c in milestone_comp_clubs:
                    selected_tm = select_first_valid(
                        "teammates",
                        teammates_club_puzzles.get(c, []),
                        is_matchday=False,
                    )
                    if selected_tm is not None:
                        matched_games.append("teammates")
                        break
            if selected_tm is None:
                select_from_rotation("teammates")

        # H. Passport FC (club / international nationality -> Secondary/Milestone Fallback)
        if "passport_fc" in game_meta_map and "passport_fc" not in day_entry["puzzles"]:
            selected_pfc = None
            pfc_upcoming_clubs = upcoming_fixture_entities[day_idx].get("passport_fc", {})
            pfc_store = _entity_store("passport_fc")
            pfc_min_gap = effective_min_days["passport_fc"]
            pfc_valid_pool = bucket_valid_entities.get("passport_fc")

            def _pfc_club_priority(item):
                idx_pos, club_key = item
                upcoming_list = pfc_upcoming_clubs.get(club_key, ())
                kills_derby = 0
                kills_primary = 0
                kills_any = 0
                for fx_day_idx, is_primary, opponent in upcoming_list:
                    opp_last = (
                        pfc_store.get(opponent) if (pfc_store is not None and opponent) else None
                    )
                    opp_missing = (not opponent) or (
                        pfc_valid_pool is not None and opponent not in pfc_valid_pool
                    )
                    opp_frozen = opp_missing or (
                        opp_last is not None and (fx_day_idx - opp_last) < pfc_min_gap
                    )
                    if opp_frozen:
                        kills_any += 1
                        if is_primary:
                            kills_primary += 1
                            if fx_day_idx in named_derby_days:
                                kills_derby += 1
                return (kills_derby, kills_primary, kills_any, len(upcoming_list), idx_pos)

            if matchday_canon_clubs:
                ordered_pfc_clubs = sorted(
                    enumerate(matchday_canon_clubs),
                    key=_pfc_club_priority,
                )
                for _, c in ordered_pfc_clubs:
                    selected_pfc = select_first_valid(
                        "passport_fc",
                        passport_club_puzzles.get(c, []),
                        is_matchday=True,
                    )
                    if selected_pfc is not None:
                        break
            if selected_pfc is None and matchday_canon_nats:
                pfc_p_to_club = metadata.get("puzzle_to_passport_club", {})
                # Prefer non-upcoming clubs across ALL matchday nationalities before
                # falling back to clubs with upcoming fixtures (e.g. flagship derbies).
                for nat in matchday_canon_nats:
                    nat_cands = passport_nat_puzzles.get(nat, [])
                    non_upcoming_cands = [
                        p for p in nat_cands if pfc_p_to_club.get(p) not in pfc_upcoming_clubs
                    ]
                    if non_upcoming_cands:
                        selected_pfc = select_first_valid(
                            "passport_fc",
                            non_upcoming_cands,
                            is_matchday=True,
                        )
                    if selected_pfc is not None:
                        break
                if selected_pfc is None:
                    for nat in matchday_canon_nats:
                        nat_cands = sorted(
                            passport_nat_puzzles.get(nat, []),
                            key=lambda p: (
                                1
                                if any(
                                    is_prim
                                    for _, is_prim, _ in pfc_upcoming_clubs.get(
                                        pfc_p_to_club.get(p), ()
                                    )
                                )
                                else 0,
                                -min(
                                    (
                                        fx_d - day_idx
                                        for fx_d, _, _ in pfc_upcoming_clubs.get(
                                            pfc_p_to_club.get(p), ()
                                        )
                                    ),
                                    default=10**9,
                                ),
                            ),
                        )
                        selected_pfc = select_first_valid(
                            "passport_fc",
                            nat_cands,
                            is_matchday=True,
                        )
                        if selected_pfc is not None:
                            break
            if selected_pfc is not None:
                matched_games.append("passport_fc")
            if selected_pfc is None and secondary_canon_clubs:
                # Only cascade to secondary clubs that do not jeopardize an upcoming primary fixture
                safe_sec_pfc = [
                    c
                    for c in secondary_canon_clubs
                    if not any(is_prim for _, is_prim, _ in pfc_upcoming_clubs.get(c, ()))
                ]
                ordered_sec_pfc = sorted(
                    enumerate(safe_sec_pfc),
                    key=_pfc_club_priority,
                )
                for _, c in ordered_sec_pfc:
                    selected_pfc = select_first_valid(
                        "passport_fc",
                        passport_club_puzzles.get(c, []),
                        is_matchday=False,
                    )
                    if selected_pfc is not None:
                        break
            if selected_pfc is None and milestone_comp_clubs:
                # Only use milestone clubs not reserved by an upcoming fixture within passport_fc's freeze window,
                # or failing that, clubs whose next fixture is at least 45 days away.
                safe_ms_pfc = [c for _, c in milestone_comp_clubs if c not in pfc_upcoming_clubs]
                for c in safe_ms_pfc:
                    selected_pfc = select_first_valid(
                        "passport_fc",
                        passport_club_puzzles.get(c, []),
                        is_matchday=False,
                    )
                    if selected_pfc is not None:
                        matched_games.append("passport_fc")
                        break
                if selected_pfc is None and canon_comp in {
                    "copa libertadores",
                    "copa sudamericana",
                    "brasileirao",
                    "argentine primera division",
                }:
                    far_ms_pfc = [
                        (raw_c, c)
                        for idx_m, (raw_c, c) in enumerate(milestone_comp_clubs)
                        if _pfc_club_priority((idx_m, c))[:3] == (0, 0, 0)
                        or min(
                            (fx_d - day_idx for fx_d, _, _ in pfc_upcoming_clubs.get(c, ())),
                            default=999,
                        )
                        >= 45
                    ]
                    for _, c in _order_milestone_clubs(far_ms_pfc, pfc_upcoming_clubs):
                        selected_pfc = select_first_valid(
                            "passport_fc",
                            passport_club_puzzles.get(c, []),
                            is_matchday=False,
                        )
                        if selected_pfc is not None:
                            matched_games.append("passport_fc")
                            break
            if selected_pfc is None:
                select_from_rotation("passport_fc")

        def select_pair_and_club_matchday(game_id, secondary_pair_puzzles=None):
            """
            Select a matchday puzzle for pair-and-club modes (player_chain, anyone_but,
            this_and_that, more_or_less): exact derby-pair match first (avoiding burning
            puzzles that bridge other upcoming derby pairs), optional secondary dual-club
            match, single-club match in matchday_canon_clubs order, international nationality
            match, secondary colliding-fixture cascade, milestone competition-affiliated club
            fallback, else rotation fallback.
            """
            pc_cfg = pair_club_lookahead[game_id]
            upcoming_pairs = upcoming_fixture_entities[day_idx].get(pc_cfg["pairs_bucket"], {})
            upcoming_clubs = upcoming_fixture_entities[day_idx].get(pc_cfg["clubs_bucket"], ())
            p_to_clubs = pc_cfg["puzzle_to_clubs"]
            p_to_explicit_pairs = pc_cfg["puzzle_to_pairs"]

            def _bridges_other_upcoming_pair(pnum, current_pair=None):
                if p_to_explicit_pairs is not None:
                    p_pairs = p_to_explicit_pairs.get(pnum)
                    if not p_pairs:
                        return False
                    return any(pk != current_pair and pk in upcoming_pairs for pk in p_pairs)
                p_clubs = p_to_clubs.get(pnum)
                if not p_clubs:
                    return False
                for pair_key in upcoming_pairs:
                    if pair_key == current_pair:
                        continue
                    if pair_key[0] in p_clubs and pair_key[1] in p_clubs:
                        return True
                return False

            def _select_for_derby_pair(target_pair, matchday_flag):
                res = None
                pair_cands = pc_cfg["pair_puzzles"].get(target_pair, [])
                if pair_cands:
                    non_conflicting = [
                        p for p in pair_cands if not _bridges_other_upcoming_pair(p, target_pair)
                    ]
                    conflicting = [
                        p for p in pair_cands if _bridges_other_upcoming_pair(p, target_pair)
                    ]
                    res = select_first_valid_tiered(
                        game_id,
                        (non_conflicting, conflicting),
                        is_matchday=matchday_flag,
                    )

                if res is None and secondary_pair_puzzles is not None:
                    dual_cands = secondary_pair_puzzles.get(target_pair, [])
                    if dual_cands:
                        non_conflicting = [
                            p
                            for p in dual_cands
                            if not _bridges_other_upcoming_pair(p, target_pair)
                        ]
                        conflicting = [
                            p for p in dual_cands if _bridges_other_upcoming_pair(p, target_pair)
                        ]
                        res = select_first_valid_tiered(
                            game_id,
                            (non_conflicting, conflicting),
                            is_matchday=matchday_flag,
                        )
                return res

            def _select_for_clubs(club_keys, matchday_flag):
                for c in club_keys:
                    club_cands = pc_cfg["club_puzzles"].get(c, [])
                    if not club_cands:
                        continue
                    non_bridge = [p for p in club_cands if not _bridges_other_upcoming_pair(p)]
                    bridge = [p for p in club_cands if _bridges_other_upcoming_pair(p)]
                    res = select_first_valid_tiered(
                        game_id,
                        (non_bridge, bridge),
                        is_matchday=matchday_flag,
                    )
                    if res is not None:
                        return res
                return None

            selected = None
            if fixture and not is_international and derby_key:
                selected = _select_for_derby_pair(derby_key, matchday_flag=True)

            if selected is None:
                selected = _select_for_clubs(matchday_canon_clubs, matchday_flag=True)

            if selected is None and matchday_canon_nats and game_id in mode_nat_lookahead:
                nat_puzzles_map = mode_nat_lookahead[game_id]["nat_puzzles"]
                for nat in matchday_canon_nats:
                    nat_cands = nat_puzzles_map.get(nat, [])
                    if not nat_cands:
                        continue
                    non_bridge = [p for p in nat_cands if not _bridges_other_upcoming_pair(p)]
                    bridge = [p for p in nat_cands if _bridges_other_upcoming_pair(p)]
                    selected = select_first_valid_tiered(
                        game_id,
                        (non_bridge, bridge),
                        is_matchday=True,
                    )
                    if selected is not None:
                        break

            if selected is not None:
                matched_games.append(game_id)

            if selected is None and secondary_derby_keys:
                for sec_dk in secondary_derby_keys:
                    selected = _select_for_derby_pair(sec_dk, matchday_flag=False)
                    if selected is not None:
                        break

            if selected is None and secondary_canon_clubs:
                selected = _select_for_clubs(secondary_canon_clubs, matchday_flag=False)

            if selected is None and milestone_comp_clubs:
                ordered_ms = [
                    c for _, c in _order_milestone_clubs(milestone_comp_clubs, upcoming_clubs)
                ]
                selected = _select_for_clubs(ordered_ms, matchday_flag=False)
                if selected is not None:
                    matched_games.append(game_id)

            if selected is None:
                select_from_rotation(game_id)

        # I. Player Chain (Derby-Pair -> Single-Club Matchday Target)
        if "player_chain" in game_meta_map:
            select_pair_and_club_matchday("player_chain")

        # J. Anyone But (Exact Shared-Club Derby Pair -> Dual-Club -> Single-Club Matchday Target)
        if "anyone_but" in game_meta_map:
            select_pair_and_club_matchday(
                "anyone_but", secondary_pair_puzzles=anyone_but_dual_club_puzzles
            )

        # K. This and That (Dual-Club Derby Pair -> Single-Club Matchday Target)
        if "this_and_that" in game_meta_map:
            select_pair_and_club_matchday("this_and_that")

        # L. More or Less (Dual-Club Derby Pair -> Single-Club -> International Nationality Matchday Target)
        if "more_or_less" in game_meta_map:
            select_pair_and_club_matchday("more_or_less")

        # M. Career Flight (Derby-Pair -> Single-Club -> International Nationality Matchday Target)
        if "career_flight" in game_meta_map:
            select_pair_and_club_matchday("career_flight")

        # N. Footy Grid (Derby-Pair -> Single-Club -> International Nationality Matchday Target)
        if "footy_grid" in game_meta_map:
            select_pair_and_club_matchday("footy_grid")

        # O. All remaining active games from games.json (any future active modes)
        for gid in game_ids:
            if gid not in day_entry["puzzles"]:
                select_from_rotation(gid)

        if ctx_entry is not None:
            ctx_entry["context_matched_games"] = matched_games

        ledger[date_str] = day_entry

    return ledger


def audit_cross_csv_aliases_and_coverage(base_dir=None, fixtures_map=None, metadata=None):
    """
    Audits:
    1. Zero club-name canonicalization mismatches between fixtures_calendar.json and
       daily_linem_up_games.csv, daily_player_chain_games.csv, daily_played_with_games.csv,
       and daily_teammates_games.csv.
    2. Every non-international fixture club in fixtures_calendar.json has at least one
       'Played for' prompt in daily_this_and_that_games.csv.
    Returns a list of issue strings (empty when clean).
    """
    _ensure_csv_field_limit()
    root = base_dir or BASE_DIR
    fmap = load_fixtures_map() if fixtures_map is None else fixtures_map
    meta = load_puzzle_metadata(root) if metadata is None else metadata
    issues = []

    fixture_clubs_by_shared = {}
    for raw_fxs in (fmap or {}).values():
        fxs = [raw_fxs] if isinstance(raw_fxs, dict) else (raw_fxs or [])
        for fx in fxs:
            if not isinstance(fx, dict):
                continue
            comp = canonicalize_competition_name(fx.get("competition", ""))
            if comp in INTERNATIONAL_COMPETITIONS:
                continue
            for field in ("home_club", "away_club"):
                raw_c = (fx.get(field) or "").strip()
                if not raw_c:
                    continue
                shared_key = _normalize_text(
                    _canonical_club_display(raw_c) if _canonical_club_display else raw_c
                )
                if shared_key:
                    fixture_clubs_by_shared[shared_key] = raw_c

    if not fixture_clubs_by_shared:
        return issues

    def _check_csv_clubs(csv_name, raw_clubs):
        for raw_c in sorted(set(raw_clubs)):
            if not raw_c:
                continue
            shared_key = _normalize_text(
                _canonical_club_display(raw_c) if _canonical_club_display else raw_c
            )
            sched_key = canonicalize_club_name(raw_c)
            if shared_key in fixture_clubs_by_shared and sched_key != shared_key:
                issues.append(
                    f"🚨 Cross-CSV Alias Mismatch in {csv_name}: '{raw_c}' "
                    f"canonicalized to '{sched_key}' instead of '{shared_key}' "
                    f"(fixture club '{fixture_clubs_by_shared[shared_key]}')"
                )

    lu_path = os.path.join(root, "daily_linem_up_games.csv")
    if os.path.exists(lu_path):
        raw = []
        with open(lu_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                raw.append((r.get("home_club_name") or "").strip())
                raw.append((r.get("away_club_name") or "").strip())
        _check_csv_clubs("daily_linem_up_games.csv", raw)

    pc_path = os.path.join(root, "daily_player_chain_games.csv")
    if os.path.exists(pc_path):
        raw = []
        with open(pc_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                raw.append((r.get("club") or "").strip())
                raw_active = (r.get("active_clubs") or "").strip()
                if raw_active:
                    try:
                        parsed = json.loads(raw_active)
                        if isinstance(parsed, list):
                            raw.extend(str(c).strip() for c in parsed if c)
                    except json.JSONDecodeError:
                        raw.append(raw_active)
        _check_csv_clubs("daily_player_chain_games.csv", raw)

    pw_path = os.path.join(root, "daily_played_with_games.csv")
    if os.path.exists(pw_path):
        raw = []
        with open(pw_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                raw_clubs = (r.get("shared_clubs") or "").strip()
                if raw_clubs:
                    try:
                        parsed = json.loads(raw_clubs)
                        if isinstance(parsed, list):
                            raw.extend(str(c).strip() for c in parsed if c)
                    except json.JSONDecodeError:
                        raw.append(raw_clubs)
        _check_csv_clubs("daily_played_with_games.csv", raw)

    tm_path = os.path.join(root, "daily_teammates_games.csv")
    if os.path.exists(tm_path):
        raw = []
        with open(tm_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                raw_tm = (r.get("teammates") or "").strip()
                if raw_tm:
                    try:
                        parsed = json.loads(raw_tm)
                        if isinstance(parsed, list):
                            for tm in parsed:
                                if isinstance(tm, dict):
                                    raw.extend(
                                        str(c).strip() for c in tm.get("shared_clubs", []) if c
                                    )
                    except json.JSONDecodeError:
                        pass
        _check_csv_clubs("daily_teammates_games.csv", raw)

    top_team_keys = {
        canonicalize_club_name(_canonical_club_display(c) if _canonical_club_display else c)
        for c in _SYNC_TOP_TEAMS
    }
    sa_top_team_keys = {
        canonicalize_club_name(_canonical_club_display(c) if _canonical_club_display else c)
        for c in _SYNC_SOUTH_AMERICAN_TOP_TEAMS
    }
    club_indexed_pools = (
        ("daily_this_and_that_games.csv", "this_and_that_club_puzzles", "'Played for' prompts"),
        ("daily_passport_fc_games.csv", "passport_club_puzzles", "club grids"),
        ("daily_scorers_games.csv", "scorers_club_puzzles", "club scorer boards"),
        ("daily_played_with_games.csv", "played_with_club_puzzles", "club puzzles"),
        ("daily_linem_up_games.csv", "linem_up_club_puzzles", "club matches"),
    )
    for csv_name, meta_key, item_label in club_indexed_pools:
        pool_clubs = meta.get(meta_key, {})
        if not pool_clubs:
            continue
        for shared_key, raw_fx_club in sorted(fixture_clubs_by_shared.items()):
            canon_fx = canonicalize_club_name(raw_fx_club)
            if canon_fx not in top_team_keys:
                continue
            if csv_name == "daily_scorers_games.csv" and canon_fx in sa_top_team_keys:
                continue
            if not pool_clubs.get(canon_fx):
                issues.append(
                    f"🚨 Missing Fixture-Club Coverage in {csv_name}: "
                    f"fixture club '{raw_fx_club}' has 0 {item_label}"
                )

    return issues


def audit_pool_coverage_and_repeat_skew(ledger, active_games=None):
    """
    Audits per-mode unique-puzzle coverage and repeat skew across every sliding
    window of length `cycle_days` (when `len(ledger) >= cycle_days`) and across
    the full extended ledger (when `len(ledger) >= cycle_days + FREEZE_DAYS`).

    Returns a list of issue strings (empty when clean).
    """
    if not ledger:
        return []
    games = load_active_games() if active_games is None else active_games
    sorted_dates = sorted(ledger.keys())
    num_days = len(sorted_dates)
    issues = []

    for g in games:
        gid = g["id"]
        cycle_days = g["cycle_days"]
        if cycle_days <= 0 or num_days < cycle_days:
            continue

        seq = []
        valid_seq = True
        for date_str in sorted_dates:
            pnum = ledger[date_str].get("puzzles", {}).get(gid)
            if not isinstance(pnum, int) or not (1 <= pnum <= cycle_days):
                valid_seq = False
                break
            seq.append(pnum)
        if not valid_seq:
            continue

        min_window_unique = int(cycle_days * MIN_CYCLE_WINDOW_COVERAGE_RATIO)
        max_triple_puzzles = max(1, int(cycle_days * MAX_TRIPLE_REPEAT_PUZZLES_RATIO))

        window_counts = Counter()
        triple_plus_count = 0
        worst_unique = (cycle_days + 1, sorted_dates[0], sorted_dates[cycle_days - 1])
        worst_occ = (0, None, sorted_dates[0], sorted_dates[cycle_days - 1])
        worst_triple = (0, sorted_dates[0], sorted_dates[cycle_days - 1])

        for i, pnum in enumerate(seq):
            prev = window_counts[pnum]
            window_counts[pnum] = prev + 1
            if prev == 2:
                triple_plus_count += 1

            if i >= cycle_days:
                old_p = seq[i - cycle_days]
                old_cnt = window_counts[old_p]
                if old_cnt == 3:
                    triple_plus_count -= 1
                if old_cnt == 1:
                    del window_counts[old_p]
                else:
                    window_counts[old_p] = old_cnt - 1

            if i >= cycle_days - 1:
                win_start = sorted_dates[i - cycle_days + 1]
                win_end = sorted_dates[i]
                uniq = len(window_counts)
                if uniq < worst_unique[0]:
                    worst_unique = (uniq, win_start, win_end)
                if i == cycle_days - 1:
                    init_p, init_occ = window_counts.most_common(1)[0]
                    if init_occ > worst_occ[0]:
                        worst_occ = (init_occ, init_p, win_start, win_end)
                elif window_counts[pnum] > worst_occ[0]:
                    worst_occ = (window_counts[pnum], pnum, win_start, win_end)
                if triple_plus_count > worst_triple[0]:
                    worst_triple = (triple_plus_count, win_start, win_end)

        if worst_unique[0] < min_window_unique:
            pct = (worst_unique[0] / cycle_days) * 100.0
            req_pct = MIN_CYCLE_WINDOW_COVERAGE_RATIO * 100.0
            issues.append(
                f"🚨 Pool Coverage Violation in {gid} ({worst_unique[1]}..{worst_unique[2]}): "
                f"only {worst_unique[0]}/{cycle_days} ({pct:.1f}%) unique puzzles used in a "
                f"{cycle_days}-day window (Required: >={min_window_unique} / {req_pct:.0f}%)"
            )

        if worst_occ[0] > MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE:
            issues.append(
                f"🚨 Repeat-Skew Violation in {gid} ({worst_occ[2]}..{worst_occ[3]}): "
                f"Puzzle #{worst_occ[1]} appeared {worst_occ[0]} times in a {cycle_days}-day "
                f"window (Max allowed: {MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE})"
            )

        if worst_triple[0] > max_triple_puzzles:
            issues.append(
                f"🚨 Repeat-Skew Violation in {gid} ({worst_triple[1]}..{worst_triple[2]}): "
                f"{worst_triple[0]} puzzles repeated 3+ times in a {cycle_days}-day window "
                f"(Max allowed: {max_triple_puzzles})"
            )

        if num_days >= cycle_days + FREEZE_DAYS:
            full_unique = len(set(seq))
            min_extended_unique = int(cycle_days * MIN_EXTENDED_COVERAGE_RATIO)
            if full_unique < min_extended_unique:
                pct = (full_unique / cycle_days) * 100.0
                req_pct = MIN_EXTENDED_COVERAGE_RATIO * 100.0
                issues.append(
                    f"🚨 Pool Coverage Violation in {gid} ({sorted_dates[0]}..{sorted_dates[-1]}): "
                    f"only {full_unique}/{cycle_days} ({pct:.1f}%) unique puzzles used across "
                    f"{num_days} days (Required: >={min_extended_unique} / {req_pct:.0f}%)"
                )

    return issues


def audit_schedule_freeze(ledger=None, entity_freeze_after=None, games_json_path=None):
    """
    Audits the schedule ledger for:
    1. Complete coverage of all active games in games.json for every date.
    2. Valid puzzle bounds (1..cycleDays) and >= 100-day repeat freeze per puzzle ID.
    3. Entity repeat freeze (clubs & nationalities) respecting configured per-mode
       windows for all dates > entity_freeze_after (defaulting to LEGACY_ENTITY_FREEZE_CUTOFF).
    Returns (is_valid: bool, issues_list: list).
    """
    if ledger is None:
        if not os.path.exists(LEDGER_FILE):
            print(f"❌ Error: {LEDGER_FILE} not found. Run with --generate first.")
            return False, ["Ledger file missing"]
        with open(LEDGER_FILE, encoding="utf-8") as f:
            ledger = json.load(f)

    if not ledger:
        return False, ["Ledger is empty"]

    active_games = load_active_games(games_json_path)
    games = [g["id"] for g in active_games]
    cycle_days_map = {g["id"]: g["cycle_days"] for g in active_games}
    metadata = load_puzzle_metadata()
    effective_min_days = resolve_effective_freeze_windows(metadata, active_games=active_games)

    cutoff_date = (
        _parse_date(entity_freeze_after)
        if entity_freeze_after is not None
        else LEGACY_ENTITY_FREEZE_CUTOFF
    )
    bucket_cutoffs = {}
    for bucket, cfg in ENTITY_FREEZE_CONFIG.items():
        if entity_freeze_after is not None:
            bucket_cutoffs[bucket] = cutoff_date
        else:
            bucket_enforce_after = cfg.get("enforce_after")
            bucket_cutoffs[bucket] = (
                _parse_date(bucket_enforce_after)
                if bucket_enforce_after is not None
                else LEGACY_ENTITY_FREEZE_CUTOFF
            )

    cross_mode_cutoff = cutoff_date if entity_freeze_after is not None else CROSS_MODE_FREEZE_CUTOFF
    extended_cutoff = cutoff_date if entity_freeze_after is not None else EXTENDED_FREEZE_CUTOFF

    sorted_dates = sorted(ledger.keys())
    print(
        f"\n🔍 Auditing schedule ledger across {len(sorted_dates)} dates "
        f"({sorted_dates[0]} to {sorted_dates[-1]}) for {len(games)} active games..."
    )

    last_seen_puzzles = {g: {} for g in games}
    last_seen_entities = {bucket: {} for bucket in ENTITY_FREEZE_CONFIG}
    last_seen_cross_mode_players = {}
    last_seen_cross_mode_clue_players = {}
    last_seen_cross_mode_clubs = {}
    prev_top_transfers_pnum = None
    issues = []
    matchdays_count = 0

    configured_freeze_modes = {
        cfg.get("game_id") for cfg in ENTITY_FREEZE_CONFIG.values() if cfg.get("game_id")
    }
    for gid in games:
        if gid not in configured_freeze_modes and gid not in ENTITY_FREEZE_EXEMPT_MODES:
            issues.append(
                f"🚨 Missing Entity Freeze Configuration for active mode '{gid}': "
                f"declare a bucket in ENTITY_FREEZE_CONFIG or add an explicit exemption in "
                f"ENTITY_FREEZE_EXEMPT_MODES."
            )

    for day_idx, date_str in enumerate(sorted_dates):
        current_date = _parse_date(date_str)
        entry = ledger[date_str]
        puzzles = entry.get("puzzles", {})
        ctx = entry.get("matchday_context")
        is_matchday = bool(ctx)
        if is_matchday:
            matchdays_count += 1

        day_players_seen = {}
        day_clue_players_seen = {}
        day_clubs_seen = {}
        day_non_fixture_clubs_seen = {}

        for g in games:
            pnum = puzzles.get(g)
            if pnum is None:
                issues.append(f"{date_str}: Missing puzzle assignment for game '{g}'")
                continue
            max_pnum = cycle_days_map.get(g, TOTAL_PUZZLES)
            if not isinstance(pnum, int) or not (1 <= pnum <= max_pnum):
                issues.append(
                    f"{date_str}: Out-of-bounds puzzle #{pnum} for game '{g}' (expected 1..{max_pnum})"
                )
                continue

            # 1. Puzzle-ID 100-day freeze across ALL dates
            last_day = last_seen_puzzles[g].get(pnum)
            if last_day is not None:
                diff = day_idx - last_day
                if diff < FREEZE_DAYS:
                    issues.append(
                        f"🚨 Puzzle-ID Freeze Violation in {g} on {date_str}: "
                        f"Puzzle #{pnum} repeated after only {diff} days! (Required: >={FREEZE_DAYS})"
                    )
            last_seen_puzzles[g][pnum] = day_idx

            # 2. Entity repeat freeze (seeded on all dates; enforced for dates > bucket cutoff)
            for bucket, entity_key, entity_label in _entities_for_puzzle(g, pnum, metadata):
                if bucket and entity_key:
                    min_gap = effective_min_days[bucket]
                    effective_cutoff = bucket_cutoffs.get(bucket, cutoff_date)
                    last_entity_day = last_seen_entities[bucket].get(entity_key)
                    if last_entity_day is not None and current_date > effective_cutoff:
                        diff = day_idx - last_entity_day
                        if diff < min_gap:
                            issues.append(
                                f"🚨 Entity Freeze Violation in {bucket} on {date_str}: "
                                f"'{entity_label}' (Puzzle #{pnum}) repeated after only {diff} days! "
                                f"(Required: >={min_gap})"
                            )
                    last_seen_entities[bucket][entity_key] = day_idx

            # 3. Cross-mode player uniqueness across the 6 player-centric modes
            for cm_pid, cm_pname in _cross_mode_players_for_puzzle(g, pnum, metadata):
                if not cm_pid:
                    continue
                if cm_pid in day_players_seen:
                    if current_date > cross_mode_cutoff:
                        prev_g, prev_pnum, _ = day_players_seen[cm_pid]
                        issues.append(
                            f"🚨 Cross-Mode Player Collision on {date_str}: "
                            f"'{cm_pname}' ({cm_pid}) appears in both {prev_g} (#{prev_pnum}) "
                            f"and {g} (#{pnum}) on the same day!"
                        )
                else:
                    prev_rec = last_seen_cross_mode_players.get(cm_pid)
                    if prev_rec is not None and current_date > cross_mode_cutoff:
                        prev_day_idx, prev_date_str, prev_g, prev_pnum, _ = prev_rec
                        diff = day_idx - prev_day_idx
                        if diff < CROSS_MODE_PLAYER_MIN_DAYS:
                            issues.append(
                                f"🚨 Cross-Mode Player Repeat on {date_str}: "
                                f"'{cm_pname}' ({cm_pid}) in {g} (#{pnum}) repeated after {diff} day(s) "
                                f"following {prev_g} (#{prev_pnum}) on {prev_date_str}!"
                            )
                    if cm_pid in day_clue_players_seen and current_date > extended_cutoff:
                        prev_g, prev_pnum, _ = day_clue_players_seen[cm_pid]
                        issues.append(
                            f"🚨 Cross-Mode Clue Player Collision on {date_str}: "
                            f"'{cm_pname}' ({cm_pid}) appears as a clue in {prev_g} (#{prev_pnum}) "
                            f"and as a featured player in {g} (#{pnum}) on the same day!"
                        )
                    prev_clue_rec = last_seen_cross_mode_clue_players.get(cm_pid)
                    if prev_clue_rec is not None and current_date > extended_cutoff:
                        prev_day_idx, prev_date_str, prev_g, prev_pnum, _ = prev_clue_rec
                        diff = day_idx - prev_day_idx
                        if diff < CROSS_MODE_PLAYER_MIN_DAYS:
                            issues.append(
                                f"🚨 Cross-Mode Clue Player Repeat on {date_str}: "
                                f"'{cm_pname}' ({cm_pid}) featured in {g} (#{pnum}) appeared as a "
                                f"clue in {prev_g} (#{prev_pnum}) on {prev_date_str} ({diff} day(s) earlier)!"
                            )
                    day_players_seen[cm_pid] = (g, pnum, cm_pname)

            for clue_pid, clue_pname in _cross_mode_clue_players_for_puzzle(g, pnum, metadata):
                if not clue_pid:
                    continue
                if clue_pid in day_players_seen:
                    if current_date > extended_cutoff:
                        prev_g, prev_pnum, _ = day_players_seen[clue_pid]
                        issues.append(
                            f"🚨 Cross-Mode Clue Player Collision on {date_str}: "
                            f"'{clue_pname}' ({clue_pid}) appears as a featured player in "
                            f"{prev_g} (#{prev_pnum}) and as a clue in {g} (#{pnum}) on the same day!"
                        )
                elif clue_pid in day_clue_players_seen:
                    if current_date > extended_cutoff:
                        prev_g, prev_pnum, _ = day_clue_players_seen[clue_pid]
                        issues.append(
                            f"🚨 Cross-Mode Clue Player Collision on {date_str}: "
                            f"'{clue_pname}' ({clue_pid}) appears as a clue in both "
                            f"{prev_g} (#{prev_pnum}) and {g} (#{pnum}) on the same day!"
                        )
                else:
                    prev_feat_rec = last_seen_cross_mode_players.get(clue_pid)
                    if prev_feat_rec is not None and current_date > extended_cutoff:
                        prev_day_idx, prev_date_str, prev_g, prev_pnum, _ = prev_feat_rec
                        diff = day_idx - prev_day_idx
                        if diff < CROSS_MODE_PLAYER_MIN_DAYS:
                            issues.append(
                                f"🚨 Cross-Mode Clue Player Repeat on {date_str}: "
                                f"'{clue_pname}' ({clue_pid}) as a clue in {g} (#{pnum}) repeated "
                                f"featured player from {prev_g} (#{prev_pnum}) on {prev_date_str} ({diff} day(s) earlier)!"
                            )
                    prev_clue_rec = last_seen_cross_mode_clue_players.get(clue_pid)
                    if prev_clue_rec is not None and current_date > extended_cutoff:
                        prev_day_idx, prev_date_str, prev_g, prev_pnum, _ = prev_clue_rec
                        diff = day_idx - prev_day_idx
                        if diff < CROSS_MODE_PLAYER_MIN_DAYS:
                            issues.append(
                                f"🚨 Cross-Mode Clue Player Repeat on {date_str}: "
                                f"'{clue_pname}' ({clue_pid}) as a clue in {g} (#{pnum}) repeated "
                                f"clue from {prev_g} (#{prev_pnum}) on {prev_date_str} ({diff} day(s) earlier)!"
                            )
                    day_clue_players_seen[clue_pid] = (g, pnum, clue_pname)

            # 4. Cross-mode club uniqueness across the 5 club-centric modes for non-fixture
            #    puzzles (same-day collisions on non-matchdays after cross_mode_cutoff and on
            #    matchdays after extended_cutoff; adjacent-day repeats across all boundaries
            #    after extended_cutoff).
            is_fixture_aligned_club = is_matchday and _is_matchday_aligned_club_puzzle(
                g, pnum, ctx, metadata
            )
            for canon_club, raw_club in _cross_mode_clubs_for_puzzle(g, pnum, metadata):
                if not canon_club:
                    continue
                if not is_fixture_aligned_club:
                    if canon_club in day_non_fixture_clubs_seen:
                        same_day_cutoff = extended_cutoff if is_matchday else cross_mode_cutoff
                        if current_date > same_day_cutoff:
                            prev_g, prev_pnum, _ = day_non_fixture_clubs_seen[canon_club]
                            day_label = "matchday non-fixture" if is_matchday else "non-matchday"
                            issues.append(
                                f"🚨 Cross-Mode Club Collision on {date_str} ({day_label}): "
                                f"'{raw_club}' appears in both {prev_g} (#{prev_pnum}) "
                                f"and {g} (#{pnum})!"
                            )
                    else:
                        prev_club_rec = last_seen_cross_mode_clubs.get(canon_club)
                        if prev_club_rec is not None and current_date > extended_cutoff:
                            prev_day_idx, prev_date_str, prev_g, prev_pnum, _ = prev_club_rec
                            diff = day_idx - prev_day_idx
                            if diff < CROSS_MODE_CLUB_MIN_DAYS:
                                day_label = (
                                    "matchday non-fixture" if is_matchday else "non-matchday"
                                )
                                issues.append(
                                    f"🚨 Cross-Mode Club Repeat on {date_str} ({day_label}): "
                                    f"'{raw_club}' in {g} (#{pnum}) repeated after {diff} day(s) "
                                    f"following {prev_g} (#{prev_pnum}) on {prev_date_str}!"
                                )
                        day_non_fixture_clubs_seen[canon_club] = (g, pnum, raw_club)
                if canon_club not in day_clubs_seen:
                    day_clubs_seen[canon_club] = (g, pnum, raw_club)

        # 5. Non-matchday top_transfers parity alternation (odd = club, even = nationality)
        tt_pnum = puzzles.get("top_transfers")
        if isinstance(tt_pnum, int):
            if (
                not is_matchday
                and prev_top_transfers_pnum is not None
                and current_date > extended_cutoff
                and (tt_pnum % 2) == (prev_top_transfers_pnum % 2)
            ):
                mode_label = "club (odd)" if tt_pnum % 2 == 1 else "nationality (even)"
                issues.append(
                    f"🚨 Top Transfers Parity Violation on {date_str}: "
                    f"Puzzle #{tt_pnum} repeated {mode_label} mode after prior day's "
                    f"Puzzle #{prev_top_transfers_pnum}!"
                )
            prev_top_transfers_pnum = tt_pnum

        for cm_pid, (g, pnum, cm_pname) in day_players_seen.items():
            last_seen_cross_mode_players[cm_pid] = (day_idx, date_str, g, pnum, cm_pname)
        for clue_pid, (g, pnum, clue_pname) in day_clue_players_seen.items():
            last_seen_cross_mode_clue_players[clue_pid] = (day_idx, date_str, g, pnum, clue_pname)
        for canon_club, (g, pnum, raw_club) in day_clubs_seen.items():
            last_seen_cross_mode_clubs[canon_club] = (day_idx, date_str, g, pnum, raw_club)

    issues.extend(audit_entity_freeze_pool_bounds(metadata=metadata, active_games=active_games))
    issues.extend(audit_cross_csv_aliases_and_coverage(metadata=metadata))
    issues.extend(audit_pool_coverage_and_repeat_skew(ledger, active_games=active_games))

    if issues:
        print(f"❌ Audit Failed! Found {len(issues)} freeze or assignment issues:")
        for iss in issues[:10]:
            print(f"  • {iss}")
        if len(issues) > 10:
            print(f"  ... and {len(issues) - 10} more.")
        return False, issues

    print("✅ 100% Audit Success!")
    print(f"  • 0 puzzle-ID freeze violations across {len(sorted_dates)} days.")
    print(f"  • 0 entity freeze violations after {cutoff_date.isoformat()}.")
    print(
        f"  • 0 pool-size drift or ceiling errors across {len(ENTITY_FREEZE_CONFIG)} freeze buckets."
    )
    print(f"  • 0 pool coverage or repeat-skew violations across {len(games)} active games.")
    print(f"  • All {len(games)} active games have valid puzzle assignments for every date.")
    print(
        f"  • {matchdays_count} active matchday derbies & special events successfully contextualized."
    )
    return True, []


def save_ledger(ledger):
    """Saves the schedule ledger to data/puzzle_schedule_ledger.json."""
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(LEDGER_FILE, "w", encoding="utf-8") as f:
        json.dump(ledger, f, indent=2, ensure_ascii=False)
    print(f"💾 Saved schedule ledger to {LEDGER_FILE}")


def main():
    parser = argparse.ArgumentParser(description="Contextual Puzzle Scheduler Engine")
    parser.add_argument("--generate", action="store_true", help="Generate full schedule ledger")
    parser.add_argument(
        "--days",
        type=int,
        default=None,
        help="Fixed total number of days to schedule from start date (overrides default rolling buffer when --min-forward-days is omitted)",
    )
    parser.add_argument(
        "--min-forward-days",
        type=int,
        default=None,
        help=(
            f"Maintain at least N scheduled days beyond --freeze-before "
            f"(default: {DEFAULT_MIN_FORWARD_DAYS} when --days is omitted)"
        ),
    )
    parser.add_argument(
        "--freeze-before",
        type=str,
        default=None,
        help="Preserve committed historical dates on or before YYYY-MM-DD (default: current UTC date)",
    )
    parser.add_argument(
        "--audit-freeze",
        action="store_true",
        help="Verify puzzle-ID and entity freeze constraints across ledger",
    )
    parser.add_argument(
        "--show-date", type=str, help="Display schedule details for a specific date (YYYY-MM-DD)"
    )

    args = parser.parse_args()
    freeze_before = _parse_date(args.freeze_before) if args.freeze_before else None

    if args.show_date:
        if not os.path.exists(LEDGER_FILE):
            print(f"❌ {LEDGER_FILE} not found. Run with --generate first.")
            return
        with open(LEDGER_FILE, encoding="utf-8") as f:
            ledger = json.load(f)
        date_data = ledger.get(args.show_date)
        if not date_data:
            print(f"ℹ️ Date {args.show_date} is not in the schedule ledger.")
            return
        print(f"\n📅 Schedule for {args.show_date}:")
        ctx = date_data.get("matchday_context")
        if ctx:
            print(f"  ⚔️ Matchday: {ctx.get('clash_name')} ({ctx.get('competition')})")
            print(f"  ⭐ Hook:     {ctx.get('hook')}")
            print(f"  🏷️ Tags:     {' '.join(ctx.get('hashtags', []))}")
        else:
            print("  ℹ️ Non-Matchday (General Freeze-Protected Rotation)")
        print("  🧩 Puzzles:")
        for gid, pnum in date_data.get("puzzles", {}).items():
            print(f"     • {gid:<22}: Puzzle #{pnum}")
        print()
        return

    if args.generate:
        effective_freeze = freeze_before or _utc_today()
        if args.min_forward_days is not None:
            effective_min_forward = args.min_forward_days
            base_days = args.days if args.days is not None else 365
        elif args.days is not None:
            effective_min_forward = None
            base_days = args.days
        else:
            effective_min_forward = DEFAULT_MIN_FORWARD_DAYS
            base_days = 365

        effective_total_days = resolve_total_days(
            start_date=DEFAULT_START_DATE,
            total_days=base_days,
            freeze_before=effective_freeze,
            min_forward_days=effective_min_forward,
        )
        end_date = DEFAULT_START_DATE + datetime.timedelta(days=effective_total_days - 1)
        fwd_note = (
            f", min-forward-days: {effective_min_forward}"
            if effective_min_forward is not None
            else ""
        )
        print(
            f"\n🚀 Generating contextual puzzle schedule ledger for {effective_total_days} days "
            f"({DEFAULT_START_DATE.isoformat()} to {end_date.isoformat()}, "
            f"freeze-before: {effective_freeze.isoformat()}{fwd_note})..."
        )
        ledger = build_schedule_ledger(
            total_days=base_days,
            freeze_before=effective_freeze,
            min_forward_days=effective_min_forward,
        )
        save_ledger(ledger)
        valid, _ = audit_schedule_freeze(ledger, entity_freeze_after=effective_freeze)
        sys.exit(0 if valid else 1)

    if args.audit_freeze:
        valid, _ = audit_schedule_freeze(entity_freeze_after=freeze_before)
        sys.exit(0 if valid else 1)

    parser.print_help()


if __name__ == "__main__":
    main()

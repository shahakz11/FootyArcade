"""
build_player_chain_datasets.py — Dataset generator for Player Chain
===================================================================
Generates 180 daily puzzles for the 'Player Chain' game mode.
Each puzzle features an iconic Mystery Player of the Day with an
expanding chain of club constraints, where every step has a precomputed
list of all valid players who satisfy all cumulative constraints.
"""

import os
import re
import sys
import json
import csv
import hashlib
import argparse
import tempfile
from collections import defaultdict
from datetime import UTC, datetime
from functools import lru_cache

try:
    csv.field_size_limit(sys.maxsize)
except OverflowError:
    csv.field_size_limit(2**31 - 1)

try:
    import pandas as pd
except ImportError:
    pd = None

try:
    from player_chain_ml import build_recognizability_index, find_best_chain_for_player
except ImportError:
    build_recognizability_index = None
    find_best_chain_for_player = None

from scripts.name_normalization import (
    strip_invisible_chars,
    normalize_player_name,
    prefer_canonical_display_name,
)
from scripts.alias_utils import (
    YOUTH_OR_RESERVE_CLUB_RE,
    build_normalized_club_alias_map,
    canonicalize_country,
    filter_and_canonicalize_players,
    get_canonical_player_resolver,
    get_club_alias_map,
    is_youth_or_reserve_club_name,
    load_aliases_config,
    normalize_entity_id,
    normalize_search_text,
)
from scripts.csv_prefix_utils import read_existing_csv_prefix
from scripts.enrich_player_market_values import to_macro_pos
from scripts.kaggle_cache import resolve_kaggle_dataset_dir
from scripts.nationality_utils import (
    VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST,
    get_canonical_nationalities,
    is_entity_allowed_for_country,
    is_known_nationality,
    normalize_nationality,
)
from scripts.player_catalog_cache import (
    load_cached_career_club_index,
    load_career_db_cached,
    merge_career_db_with_shared_club_index,
)
from scripts.player_scores_utils import (
    CLUB_PREFIX_PATTERN as PREFIX_PATTERN,  # noqa: F401
    CLUB_SUFFIX_PATTERN as SUFFIX_PATTERN,  # noqa: F401
)
from scripts.transfermarkt_club_aliases import (
    PLAYER_CHAIN_CLUB_ALIASES,
    normalize_al_prefix,
    strip_club_affixes,
)

YOUTH_PATTERNS = YOUTH_OR_RESERVE_CLUB_RE

ALIASES = PLAYER_CHAIN_CLUB_ALIASES

NON_CLUBS = {
    "retired",
    "without club",
    "unattached",
    "free agent",
    "career break",
    "unknown",
    "unknown club",
    "ban",
    "death",
    "suspended",
    "disqualified",
    "draft",
    "end of career",
    "special olympics",
    "none",
}

DISAMBIGUATED_CLUBS = {
    # Liverpool (Uruguay)
    "Liverpool FC Montevideo": "Liverpool Montevideo",
    "Liverpool Montevideo": "Liverpool Montevideo",
    "Liverpool (Montevideo)": "Liverpool Montevideo",
    "Liverpool M.": "Liverpool Montevideo",
    "Liverpool FC (URU)": "Liverpool Montevideo",
    "Liverpool FC (Montevideo)": "Liverpool Montevideo",
    "Liverpool Fútbol Club": "Liverpool Montevideo",
    "Liverpool Futbol Club": "Liverpool Montevideo",
    # Barcelona (Ecuador)
    "Barcelona SC": "Barcelona Guayaquil",
    "Barcelona SC Guayaquil": "Barcelona Guayaquil",
    "Barcelona Sporting Club": "Barcelona Guayaquil",
    "Barcelona Guayaquil": "Barcelona Guayaquil",
    "Barcelona de Guayaquil": "Barcelona Guayaquil",
    # Everton (Chile / Other)
    "Everton de Viña del Mar": "Everton de Viña",
    "Everton (Chile)": "Everton de Viña",
    "Everton Viña del Mar": "Everton de Viña",
    "Everton Moldes": "Everton Moldes",
    "CD Everton": "Everton de Viña",
    # Arsenal (Argentina)
    "Arsenal de Sarandí": "Arsenal de Sarandí",
    "Arsenal Sarandí": "Arsenal de Sarandí",
    "Arsenal Sarandi": "Arsenal de Sarandí",
    "Arsenal FC (Sarandí)": "Arsenal de Sarandí",
    "Arsenal Fútbol Club": "Arsenal de Sarandí",
    "Arsenal Futbol Club": "Arsenal de Sarandí",
    # Newcastle Jets (Australia)
    "Newcastle United Jets": "Newcastle Jets",
    "Newcastle Jets": "Newcastle Jets",
    "Newcastle Jets FC": "Newcastle Jets",
    # Athletic Club (Brazil - MG)
    "Athletic Club (MG)": "Athletic-MG",
    "Athletic Club MG": "Athletic-MG",
    "Athletic-MG": "Athletic-MG",
    # Sporting clubs
    "Sporting Cristal": "Sporting Cristal",
    "Sporting Gijón": "Sporting Gijón",
    "Real Sporting de Gijón": "Sporting Gijón",
    "Sporting de Gijón": "Sporting Gijón",
    "Sporting Kansas City": "Sporting Kansas City",
    # Juventus homonyms
    "Juventus-SP": "Juventus-SP",
    "Juventus de São Paulo": "Juventus-SP",
    "Juve Pergamino": "Juve Pergamino",
    "Juve Stabia": "Juve Stabia",
    # Valencia homonyms
    "Gran Valencia": "Gran Valencia",
    "FCM Valencia": "FCM Valencia",
    "IDA Valencia": "IDA Valencia",
    # Real Madriz (Nicaragua)
    "Real Madriz": "Real Madriz",
    "Real Madriz FC": "Real Madriz",
    # Inter homonyms
    "Inter de Limeira": "Inter de Limeira",
    "Inter de Santa Maria": "Inter de Santa Maria",
    "Internacional": "Internacional",
    "SC Internacional": "Internacional",
    "Internacional de Porto Alegre": "Internacional",
    "Inter Miami": "Inter Miami",
    "Inter Miami CF": "Inter Miami",
    "Club Internacional de Fútbol Miami": "Inter Miami",
    "Miami FC": "Miami FC",
    "Miami Fusion": "Miami Fusion",
    # Al-Ahli homonyms (Saudi vs UAE vs Qatar vs Egypt vs Libya vs Jordan)
    "Al-Ahli Saudi": "Al-Ahli Saudi",
    "Al-Ahli Saudi FC": "Al-Ahli Saudi",
    "Al-Ahli Saudi Football Club": "Al-Ahli Saudi",
    "Al-Ahli (UAE)": "Al-Ahli (UAE)",
    "Al-Ahli Dubai": "Al-Ahli (UAE)",
    "Al-Ahli Doha": "Al-Ahli Doha",
    "Al-Ahli SC (Doha)": "Al-Ahli Doha",
    "Al-Ahli Cairo": "Al-Ahli Cairo",
    "Al-Ahly Cairo": "Al-Ahli Cairo",
    "Al Ahly Cairo": "Al-Ahli Cairo",
    "Al-Ahli Tripoli": "Al-Ahli Tripoli",
    "Al-Ahli Benghazi": "Al-Ahli Benghazi",
    "Al-Ahli Amman": "Al-Ahli Amman",
    "Al-Ahli Manama": "Al-Ahli Manama",
    "Al-Ahli Khartoum": "Al-Ahli Khartoum",
    # Al-Ittihad homonyms (Saudi vs Egypt vs Libya vs Qatar)
    "Al-Ittihad Jeddah": "Al-Ittihad",
    "Al-Ittihad Club (Jeddah)": "Al-Ittihad",
    "Al-Ittihad Football Club": "Al-Ittihad",
    "Al-Ittihad Alexandria": "Al-Ittihad Alexandria",
    "Ittihad Alex": "Al-Ittihad Alexandria",
    "Al-Ittihad Tripoli": "Al-Ittihad Tripoli",
    "Al-Gharafa": "Al-Gharafa",
    "Al-Gharafa SC": "Al-Gharafa",
    # Nacional homonyms
    "Atlético Nacional": "Atl. Nacional",
    "Nacional da Madeira": "CD Nacional",
    "CD Nacional": "CD Nacional",
    "Club Nacional de Football": "Nacional",
    # Torque (Uruguay)
    "Montevideo City Torque": "Montevideo City Torque",
    "Club Atlético Torque": "Montevideo City Torque",
    # River Plate (Uruguay / Paraguay) & other Montevideo homonyms
    "River Plate Montevideo": "River Plate Montevideo",
    "CA River Plate Montevideo": "River Plate Montevideo",
    "Club Atlético River Plate Montevideo": "River Plate Montevideo",
    "River Plate (Montevideo)": "River Plate Montevideo",
    "River Plate Asunción": "River Plate Asunción",
    "Montevideo Wanderers": "Montevideo Wanderers",
    "Montevideo Wanderers FC": "Montevideo Wanderers",
    "Racing de Montevideo": "Racing de Montevideo",
    "Racing Club de Montevideo": "Racing de Montevideo",
    # National-name SC clubs (preserve SC so strip_club_affixes never collapses them to country tokens)
    "Kuwait SC": "Kuwait SC",
    "Qatar SC": "Qatar SC",
    # Affix-collision guards (never collapse distinct clubs into bigger homonyms after prefix/suffix stripping)
    "Atlético CP": "Atlético CP",
    "Atletico CP": "Atlético CP",
    "Atlético Clube de Portugal": "Atlético CP",
    "Atletico Clube de Portugal": "Atlético CP",
    "FSV Frankfurt": "FSV Frankfurt",
    "1. FSV Frankfurt": "FSV Frankfurt",
    "1.FSV Frankfurt": "FSV Frankfurt",
    "FSV Frankfurt 1899": "FSV Frankfurt",
}

_CLUB_ALIAS_CACHE: dict[str, object] = {
    "cfg_id": None,
    "alias_map": {},
    "norm_alias_map": {},
}


def _get_config_club_alias_maps():
    """Return (alias_map, norm_alias_map) built from data/aliases_config.json, cached by config identity."""
    cfg = load_aliases_config()
    cfg_id = id(cfg)
    if _CLUB_ALIAS_CACHE["cfg_id"] != cfg_id:
        alias_map = get_club_alias_map(cfg)
        norm_alias_map = build_normalized_club_alias_map(alias_map)
        _CLUB_ALIAS_CACHE["cfg_id"] = cfg_id
        _CLUB_ALIAS_CACHE["alias_map"] = alias_map
        _CLUB_ALIAS_CACHE["norm_alias_map"] = norm_alias_map
    return _CLUB_ALIAS_CACHE["alias_map"], _CLUB_ALIAS_CACHE["norm_alias_map"]


def _resolve_config_club_alias(name, alias_map, norm_alias_map):
    """Resolve a club name through data/aliases_config.json (exact then normalized)."""
    if not name:
        return None
    if name in alias_map:
        return alias_map[name]
    norm = normalize_search_text(name)
    if norm and norm in norm_alias_map:
        return norm_alias_map[norm]
    return None


@lru_cache(maxsize=16384)
def _clean_club_name_cached(val: str) -> str:
    val = val.strip().strip(".").strip('"').strip("'")
    if not val or val.lower() in NON_CLUBS or is_youth_or_reserve_club_name(val):
        return ""

    # Check explicit disambiguation map FIRST before any prefix/suffix stripping or alias lookup
    if val in DISAMBIGUATED_CLUBS:
        return DISAMBIGUATED_CLUBS[val]

    val_lower = val.lower()
    if (
        ("liverpool" in val_lower and "montevideo" in val_lower)
        or "liverpool futbol club" in val_lower
        or "liverpool fútbol club" in val_lower
        or "liverpool fc (uru)" in val_lower
    ):
        return "Liverpool Montevideo"
    if (
        "guayaquil" in val_lower
        or "barcelona sc" in val_lower
        or "barcelona sporting club" in val_lower
    ):
        return "Barcelona Guayaquil"
    if (
        "sarandi" in val_lower
        or "sarandí" in val_lower
        or "arsenal futbol club" in val_lower
        or "arsenal fútbol club" in val_lower
    ):
        return "Arsenal de Sarandí"
    if "viña del mar" in val_lower or "vina del mar" in val_lower or "cd everton" in val_lower:
        return "Everton de Viña"
    if "newcastle jets" in val_lower or "newcastle united jets" in val_lower:
        return "Newcastle Jets"
    if "athletic club (mg)" in val_lower or "athletic club mg" in val_lower:
        return "Athletic-MG"
    if "sporting cristal" in val_lower:
        return "Sporting Cristal"
    if (
        "sporting gijon" in val_lower
        or "sporting gijón" in val_lower
        or "sporting de gijon" in val_lower
        or "sporting de gijón" in val_lower
    ):
        return "Sporting Gijón"
    if "sporting kansas" in val_lower:
        return "Sporting Kansas City"
    if "juventus-sp" in val_lower or "juve pergamino" in val_lower or "juve stabia" in val_lower:
        return (
            "Juventus-SP"
            if "juventus-sp" in val_lower
            else ("Juve Pergamino" if "pergamino" in val_lower else "Juve Stabia")
        )
    if (
        val_lower in ("atlético cp", "atletico cp")
        or "atlético clube de portugal" in val_lower
        or "atletico clube de portugal" in val_lower
    ):
        return "Atlético CP"
    if "fsv frankfurt" in val_lower:
        return "FSV Frankfurt"

    alias_map, norm_alias_map = _get_config_club_alias_maps()

    # Authoritative data/aliases_config.json lookup (exact then normalized)
    cfg_match = _resolve_config_club_alias(val, alias_map, norm_alias_map)
    if cfg_match:
        return cfg_match

    if val in ALIASES:
        aliased = ALIASES[val]
        return _resolve_config_club_alias(aliased, alias_map, norm_alias_map) or aliased

    cleaned = strip_club_affixes(val)

    if not cleaned or cleaned.lower() in NON_CLUBS or is_youth_or_reserve_club_name(cleaned):
        return ""

    if cleaned in DISAMBIGUATED_CLUBS:
        return DISAMBIGUATED_CLUBS[cleaned]

    cfg_cleaned = _resolve_config_club_alias(cleaned, alias_map, norm_alias_map)
    if cfg_cleaned:
        return cfg_cleaned

    if cleaned in ALIASES:
        aliased = ALIASES[cleaned]
        return _resolve_config_club_alias(aliased, alias_map, norm_alias_map) or aliased

    cleaned = normalize_al_prefix(cleaned)

    cfg_al = _resolve_config_club_alias(cleaned, alias_map, norm_alias_map)
    if cfg_al:
        return cfg_al

    return cleaned if cleaned else val


def clean_club_name(val):
    if not isinstance(val, str):
        return ""
    return _clean_club_name_cached(val)


clean_club_name.cache_info = _clean_club_name_cached.cache_info
clean_club_name.cache_clear = _clean_club_name_cached.cache_clear


MANUAL_LEGENDS = {
    "Roberto Baggio": {
        "nationality": "Italy",
        "position": "Attack",
        "clubs": {"Vicenza", "Fiorentina", "Juventus", "AC Milan", "Bologna", "Inter", "Brescia"},
    },
    "Andrea Pirlo": {
        "nationality": "Italy",
        "position": "Midfield",
        "clubs": {"Brescia", "Inter", "Reggina", "AC Milan", "Juventus", "New York City"},
    },
    "Zlatan Ibrahimović": {
        "nationality": "Sweden",
        "position": "Attack",
        "clubs": {
            "Malmö FF",
            "Ajax",
            "Juventus",
            "Inter",
            "Barcelona",
            "AC Milan",
            "Paris Saint-Germain",
            "Manchester United",
            "LA Galaxy",
        },
    },
    "Cristiano Ronaldo": {
        "nationality": "Portugal",
        "position": "Attack",
        "clubs": {"Sporting CP", "Manchester United", "Real Madrid", "Juventus", "Al-Nassr"},
    },
    "Lionel Messi": {
        "nationality": "Argentina",
        "position": "Attack",
        "clubs": {"Barcelona", "Paris Saint-Germain", "Inter Miami"},
    },
    "Álvaro Morata": {
        "nationality": "Spain",
        "position": "Attack",
        "clubs": {"Real Madrid", "Juventus", "Chelsea", "Atletico Madrid", "AC Milan"},
    },
    "Alexis Sánchez": {
        "nationality": "Chile",
        "position": "Attack",
        "clubs": {
            "Cobreloa",
            "Udinese",
            "Colo-Colo",
            "River Plate",
            "Barcelona",
            "Arsenal",
            "Manchester United",
            "Inter",
            "Marseille",
        },
    },
    "Cesc Fàbregas": {
        "nationality": "Spain",
        "position": "Midfield",
        "clubs": {"Arsenal", "Barcelona", "Chelsea", "Monaco", "Como"},
    },
    "Angel Di Maria": {
        "nationality": "Argentina",
        "position": "Attack",
        "clubs": {
            "Rosario Central",
            "Benfica",
            "Real Madrid",
            "Manchester United",
            "Paris Saint-Germain",
            "Juventus",
        },
    },
    "Romelu Lukaku": {
        "nationality": "Belgium",
        "position": "Attack",
        "clubs": {
            "Anderlecht",
            "Chelsea",
            "West Bromwich Albion",
            "Everton",
            "Manchester United",
            "Inter",
            "Roma",
            "Napoli",
        },
    },
    "Pierre-Emerick Aubameyang": {
        "nationality": "Gabon",
        "position": "Attack",
        "clubs": {
            "AC Milan",
            "Dijon",
            "Lille",
            "Monaco",
            "Saint-Étienne",
            "Borussia Dortmund",
            "Arsenal",
            "Barcelona",
            "Chelsea",
            "Marseille",
            "Al-Qadsiah",
        },
    },
    "Thiago Silva": {
        "nationality": "Brazil",
        "position": "Defender",
        "clubs": {"Fluminense", "AC Milan", "Paris Saint-Germain", "Chelsea"},
    },
    "Luis Figo": {
        "player_id": 3446,
        "nationality": "Portugal",
        "position": "Attack",
        "clubs": {"Sporting CP", "Barcelona", "Real Madrid", "Inter"},
    },
    "Nicolas Anelka": {
        "nationality": "France",
        "position": "Attack",
        "clubs": {
            "Paris Saint-Germain",
            "Arsenal",
            "Real Madrid",
            "Liverpool",
            "Manchester City",
            "Fenerbahce",
            "Bolton Wanderers",
            "Chelsea",
            "Juventus",
        },
    },
    "Michael Owen": {
        "nationality": "England",
        "position": "Attack",
        "clubs": {
            "Liverpool",
            "Real Madrid",
            "Newcastle United",
            "Manchester United",
            "Stoke City",
        },
    },
    "Clarence Seedorf": {
        "nationality": "Netherlands",
        "position": "Midfield",
        "clubs": {"Ajax", "Sampdoria", "Real Madrid", "Inter", "AC Milan", "Botafogo"},
    },
    "Ronaldo": {
        "nationality": "Brazil",
        "position": "Attack",
        "clubs": {
            "Cruzeiro",
            "PSV Eindhoven",
            "Barcelona",
            "Inter",
            "Real Madrid",
            "AC Milan",
            "Corinthians",
        },
    },
    "David Beckham": {
        "nationality": "England",
        "position": "Midfield",
        "clubs": {
            "Manchester United",
            "Preston",
            "Real Madrid",
            "LA Galaxy",
            "AC Milan",
            "Paris Saint-Germain",
        },
    },
    "Thierry Henry": {
        "nationality": "France",
        "position": "Attack",
        "clubs": {"Monaco", "Juventus", "Arsenal", "Barcelona", "New York Red Bulls"},
    },
    "Gianluigi Buffon": {
        "nationality": "Italy",
        "position": "Goalkeeper",
        "clubs": {"Parma", "Juventus", "Paris Saint-Germain"},
    },
    "Xabi Alonso": {
        "nationality": "Spain",
        "position": "Midfield",
        "clubs": {"Real Sociedad", "Eibar", "Liverpool", "Real Madrid", "Bayern Munich"},
    },
    "Mesut Özil": {
        "nationality": "Germany",
        "position": "Midfield",
        "clubs": {"Schalke", "Werder Bremen", "Real Madrid", "Arsenal", "Fenerbahce", "Basaksehir"},
    },
    "Dani Alves": {
        "nationality": "Brazil",
        "position": "Defender",
        "clubs": {"Bahia", "Sevilla", "Barcelona", "Juventus", "Paris Saint-Germain", "São Paulo"},
    },
    "James Rodríguez": {
        "nationality": "Colombia",
        "position": "Midfield",
        "clubs": {
            "Envigado",
            "Banfield",
            "Porto",
            "Monaco",
            "Real Madrid",
            "Bayern Munich",
            "Everton",
            "Al-Rayyan",
            "Olympiacos",
            "São Paulo",
            "Rayo Vallecano",
        },
    },
    "Memphis Depay": {
        "nationality": "Netherlands",
        "position": "Attack",
        "clubs": {
            "PSV Eindhoven",
            "Manchester United",
            "Lyon",
            "Barcelona",
            "Atletico Madrid",
            "Corinthians",
        },
    },
    "Henrikh Mkhitaryan": {
        "nationality": "Armenia",
        "position": "Midfield",
        "clubs": {
            "Pyunik",
            "Metalurh Donetsk",
            "Shakhtar Donetsk",
            "Borussia Dortmund",
            "Manchester United",
            "Arsenal",
            "Roma",
            "Inter",
        },
    },
    "Christian Pulisic": {
        "nationality": "United States",
        "position": "Attack",
        "clubs": {"Borussia Dortmund", "Chelsea", "AC Milan"},
    },
    "Karim Benzema": {
        "nationality": "France",
        "position": "Attack",
        "clubs": {"Lyon", "Real Madrid", "Al-Ittihad Jeddah"},
    },
    "Robert Lewandowski": {
        "nationality": "Poland",
        "position": "Attack",
        "clubs": {
            "Znicz Pruszkow",
            "Lech Poznan",
            "Borussia Dortmund",
            "Bayern Munich",
            "Barcelona",
        },
    },
    "Erling Haaland": {
        "nationality": "Norway",
        "position": "Attack",
        "clubs": {"Bryne", "Molde", "Red Bull Salzburg", "Borussia Dortmund", "Manchester City"},
    },
    "Jude Bellingham": {
        "nationality": "England",
        "position": "Midfield",
        "clubs": {"Birmingham City", "Borussia Dortmund", "Real Madrid"},
    },
    "Eden Hazard": {
        "nationality": "Belgium",
        "position": "Attack",
        "clubs": {"Lille", "Chelsea", "Real Madrid"},
    },
    "Kevin De Bruyne": {
        "nationality": "Belgium",
        "position": "Midfield",
        "clubs": {"Genk", "Chelsea", "Werder Bremen", "Wolfsburg", "Manchester City"},
    },
    "Mohamed Salah": {
        "nationality": "Egypt",
        "position": "Attack",
        "clubs": {"El Mokawloon", "Basel", "Chelsea", "Fiorentina", "Roma", "Liverpool"},
    },
    "Sadio Mané": {
        "nationality": "Senegal",
        "position": "Attack",
        "clubs": {
            "Metz",
            "Red Bull Salzburg",
            "Southampton",
            "Liverpool",
            "Bayern Munich",
            "Al-Nassr",
        },
    },
    "Gareth Bale": {
        "nationality": "Wales",
        "position": "Attack",
        "clubs": {"Southampton", "Tottenham Hotspur", "Real Madrid", "Los Angeles FC"},
    },
    "Luka Modrić": {
        "nationality": "Croatia",
        "position": "Midfield",
        "clubs": {
            "Dinamo Zagreb",
            "Zrinjski Mostar",
            "Inter Zapresic",
            "Tottenham Hotspur",
            "Real Madrid",
        },
    },
    "Toni Kroos": {
        "nationality": "Germany",
        "position": "Midfield",
        "clubs": {"Bayern Munich", "Bayer Leverkusen", "Real Madrid"},
    },
    "Gonzalo Higuaín": {
        "nationality": "Argentina",
        "position": "Attack",
        "clubs": {
            "River Plate",
            "Real Madrid",
            "Napoli",
            "Juventus",
            "AC Milan",
            "Chelsea",
            "Inter Miami",
        },
    },
}


def reconcile_legend_records(
    records,
    entity_name,
    entity_clubs,
    entity_nationality,
    club_to_entities,
    player_metadata,
    club_cleaner=clean_club_name,
    overwrite_metadata=False,
):
    """
    Reconciles string-keyed legend records (manual_legends / historical_careers.json)
    against existing numeric Transfermarkt entity IDs before creating synthetic `legend_*` keys.

    Matches a legend record to an existing numeric Transfermarkt entity when:
      - normalized name matches (`normalize_player_name`), AND
      - either canonical nationality matches OR cleaned club sets overlap.

    When multiple numeric homonym candidates exist (e.g. Pedro, Thiago Silva, Ronaldo),
    ranks candidates to pick the best match by (nationality + club overlap, club overlap,
    nationality match, lowest numeric ID) while leaving distinct homonyms untouched.

    Falls back to a unified synthetic `legend_<norm_slug>` key only when no numeric
    Transfermarkt entity matches both the normalized name and the nationality/club guard.
    """
    numeric_by_norm = defaultdict(list)
    for eid, disp in entity_name.items():
        if isinstance(eid, int):
            norm = normalize_player_name(disp)
            if norm:
                numeric_by_norm[norm].append(eid)

    matched_numeric = 0
    created_synthetic = 0

    for raw_name, data in records.items():
        clean_name = strip_invisible_chars(raw_name)
        norm_name = normalize_player_name(clean_name)
        if not norm_name:
            continue

        raw_nat = (data.get("nationality") or "").strip()
        canon_nat = normalize_nationality(raw_nat)
        raw_pos = (data.get("position") or "").strip()
        if raw_pos:
            raw_pos = to_macro_pos(raw_pos)

        cleaned_clubs = set()
        for raw_c in data.get("clubs", []):
            c = club_cleaner(raw_c) if club_cleaner else raw_c
            if c:
                cleaned_clubs.add(c)

        # 1. Explicit verified crosswalk player_id takes precedence (zero fuzzy fallback)
        explicit_pid = data.get("player_id")
        target_eid = None
        if explicit_pid is not None and str(explicit_pid).strip():
            if isinstance(explicit_pid, int) and not isinstance(explicit_pid, bool):
                target_eid = explicit_pid
                matched_numeric += 1
            elif isinstance(explicit_pid, str) and explicit_pid.strip().isdigit():
                target_eid = int(explicit_pid.strip())
                matched_numeric += 1
            else:
                target_eid = str(explicit_pid).strip()
                created_synthetic += 1

        if target_eid is None:
            best_eid = None
            best_score = None
            for cid in numeric_by_norm.get(norm_name, []):
                c_clubs = entity_clubs.get(cid, set())
                c_nat_raw = entity_nationality.get(cid) or ""
                c_nat = canonicalize_country(c_nat_raw)

                club_overlap = len(cleaned_clubs & c_clubs)
                nat_match = bool(canon_nat) and (
                    canon_nat == c_nat
                    or any(canonicalize_country(tok) == canon_nat for tok in c_clubs)
                )

                # Require club_overlap > 0 whenever legend clubs exist (never match on nationality alone)
                if cleaned_clubs:
                    if club_overlap == 0:
                        continue
                elif not nat_match:
                    continue

                nat_compatible = nat_match or not c_nat or not canon_nat
                if not nat_compatible:
                    continue
                score = (
                    1 if (nat_match and club_overlap > 0) else 0,
                    club_overlap,
                    1 if nat_match else 0,
                    -cid,
                )
                if best_score is None or score > best_score:
                    best_score = score
                    best_eid = cid

            if best_eid is not None:
                target_eid = best_eid
                matched_numeric += 1
            else:
                target_eid = f"legend_{norm_name.replace(' ', '_')}"
                created_synthetic += 1

        prev_name = entity_name.get(target_eid, "")
        best_display = prefer_canonical_display_name(prev_name, clean_name)
        entity_name[target_eid] = best_display

        if best_display not in player_metadata:
            player_metadata[best_display] = {
                "name": best_display,
                "nationality": canon_nat,
                "position": raw_pos,
            }
        else:
            if canon_nat and (
                overwrite_metadata or not player_metadata[best_display].get("nationality")
            ):
                player_metadata[best_display]["nationality"] = canon_nat
            if raw_pos and (
                overwrite_metadata or not player_metadata[best_display].get("position")
            ):
                player_metadata[best_display]["position"] = raw_pos

        if canon_nat and target_eid not in entity_nationality:
            entity_nationality[target_eid] = canon_nat

        for c in cleaned_clubs:
            entity_clubs[target_eid].add(c)
            club_to_entities[c].add(target_eid)

    return matched_numeric, created_synthetic


CAREER_DB_INPUT_FILES = (
    "all_players.json",
    "all_clubs.json",
    "historical_careers.json",
    os.path.join("data", "aliases_config.json"),
)

# Consolidated Transfermarkt numeric club_id overrides shared by both
# Davidcariboo (transfers.csv) and Salimt (transfer_history.csv).
# Prevents non-European / lower-league homonym clubs from collapsing into major
# clubs and preserves legitimate historical/secondary European Transfermarkt IDs.
TRANSFERMARKT_CLUB_ID_OVERRIDES: dict[int, str] = {
    # Major European vs South American / Australian / Brazilian homonyms
    2199: "Liverpool Montevideo",
    10663: "Liverpool Montevideo",
    2210: "Barcelona Guayaquil",
    3523: "Barcelona Guayaquil",
    4673: "Arsenal de Sarandí",
    9789: "Everton de Viña",
    7020: "Everton de Viña",
    4662: "Newcastle Jets",
    5551: "Newcastle Jets",
    76228: "Athletic-MG",
    64918: "Athletic-MG",
    # Lower-league homonyms sharing identical names in Salimt transfers
    # 34546: Inter Playa del Carmen (NOT Inter Milan id 46)
    # 30923: Juventus (UD Almería affiliate, NOT Juventus id 506)
    # 67760: AC Milan (SV Neresheim affiliate, NOT AC Milan id 5)
    34546: "Inter Playa del Carmen",
    30923: "Juventus Almería",
    67760: "AC Milan Neresheim",
    # Al-Ahli homonyms
    18487: "Al-Ahli Saudi",
    15541: "Al-Ahli (UAE)",
    3612: "Al-Ahli Doha",
    7: "Al-Ahli Cairo",
    13504: "Al-Ahli Tripoli",
    13503: "Al-Ahli Benghazi",
    22722: "Al-Ahli Amman",
    15933: "Al-Ahli Manama",
    13678: "Al-Ahli Khartoum",
    # Al-Ittihad homonyms (8023 aligned to "Al-Ittihad" per all_clubs.json & DISAMBIGUATED_CLUBS)
    8023: "Al-Ittihad",
    3963: "Al-Ittihad Alexandria",
    13505: "Al-Ittihad Tripoli",
    6297: "Al-Gharafa",
    86721: "Al-Ittihad Club",
    # Miami homonyms
    69261: "Inter Miami",
    42814: "Miami FC",
    9713: "Miami FC",
    1145: "Miami Fusion",
    50175: "Miami Fusion NPSL",
    # Al-Faisaly (Saudi vs Jordan) & Al-Taawon (UAE) homonyms
    28848: "Al-Faisaly",
    13592: "Al-Faisaly Amman",
    5381: "Al-Taawon (UAE)",
    # Legitimate secondary/historical European Transfermarkt IDs audited against all_clubs.json
    566: "Beerschot",  # Predecessor Beerschot AC (-2013) of Beerschot VA (41274)
    855: "EA Guingamp",  # Senior EA Guingamp (FR1/FR2) vs B-team entry 12749 in all_clubs.json
}

# Verified upstream Transfermarkt (player_id, club_id) mis-tagging overrides:
# - Dario Baccin (15453) played for Al-Ittihad Tripoli (Libya, 13505) in 2001-02,
#   not Al-Ittihad Jeddah (Saudi Arabia, 8023).
TRANSFERMARKT_PLAYER_CLUB_OVERRIDES: dict[tuple[int, int], str] = {
    (15453, 8023): "Al-Ittihad Tripoli",
}


def _load_authoritative_club_id_index(base_dir=None) -> dict[str, int]:
    """Load canonical_name -> authoritative Transfermarkt club_id from all_clubs.json.

    Reads numeric integer club_id entries from all_clubs.json (567 authoritative
    clubs). When two numeric entries normalize to the same canonical name via
    clean_club_name() (e.g. RSC Anderlecht id=58 vs RSCA Futures id=30857, or
    Hellas Verona id=276 vs Primavera id=16996), the entry with higher
    market_value wins ownership so senior European clubs are never split.
    """
    candidates = []
    if base_dir:
        candidates.append(os.path.join(base_dir, "all_clubs.json"))
    default_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "all_clubs.json")
    if default_path not in candidates:
        candidates.append(default_path)

    clubs_path = next((p for p in candidates if os.path.exists(p)), None)
    if not clubs_path:
        return {}

    with open(clubs_path, encoding="utf-8") as f:
        raw_clubs = json.load(f)

    authoritative: dict[str, int] = {}
    best_mv: dict[str, float] = {}
    for entry in raw_clubs:
        if not isinstance(entry, dict):
            continue
        cid = entry.get("club_id")
        raw_name = entry.get("name")
        if not (isinstance(cid, int) and not isinstance(cid, bool) and isinstance(raw_name, str)):
            continue
        raw_name = raw_name.strip()
        if not raw_name:
            continue
        mv = float(entry.get("market_value") or 0)
        cleaned = clean_club_name(raw_name)
        keys = {raw_name}
        if cleaned:
            keys.add(cleaned)
        for key in keys:
            if key not in authoritative or mv > best_mv[key]:
                authoritative[key] = cid
                best_mv[key] = mv
    return authoritative


def resolve_transfer_club_name(
    club_id,
    raw_name,
    *,
    player_id: int | None = None,
    club_overrides: dict[int, str] | None = None,
    authoritative_club_ids: dict[str, int] | None = None,
) -> str:
    """Resolve a transfer's club name with deterministic numeric club-ID collision isolation.

    1. Verified (player_id, club_id) upstream mis-tagging overrides win first.
    2. Explicit Transfermarkt club_id overrides win next.
    3. Otherwise normalize raw_name via clean_club_name().
    4. If club_id is a numeric integer and the normalized canonical name is
       owned by a DIFFERENT authoritative club_id in all_clubs.json, emit
       `<name> (TM:<club_id>)` instead of silently collapsing into the major club.
    """
    overrides = TRANSFERMARKT_CLUB_ID_OVERRIDES if club_overrides is None else club_overrides
    valid_cid = isinstance(club_id, int) and not isinstance(club_id, bool)
    valid_pid = isinstance(player_id, int) and not isinstance(player_id, bool)
    if valid_pid and valid_cid and (player_id, club_id) in TRANSFERMARKT_PLAYER_CLUB_OVERRIDES:
        return TRANSFERMARKT_PLAYER_CLUB_OVERRIDES[(player_id, club_id)]
    if valid_cid and club_id in overrides:
        return overrides[club_id]

    cleaned = clean_club_name(str(raw_name) if raw_name is not None else "")
    if not cleaned:
        return ""
    if cleaned != "Monaco" and is_known_nationality(cleaned):
        return ""

    if valid_cid and authoritative_club_ids:
        owner_id = authoritative_club_ids.get(cleaned)
        if owner_id is not None and owner_id != club_id:
            return f"{cleaned} (TM:{club_id})"

    return cleaned


def _career_db_fingerprint_path(cache_path):
    """Returns the sidecar SHA-256 fingerprint path alongside .player_career_db.pkl."""
    base_dir = os.path.dirname(os.path.abspath(cache_path))
    stem = os.path.splitext(os.path.basename(cache_path))[0]
    return os.path.join(base_dir, f"{stem}.sha256")


def compute_career_db_input_fingerprint(base_dir=None):
    """
    Computes a deterministic SHA-256 hex digest over all_players.json,
    historical_careers.json, and data/aliases_config.json.
    """
    root = base_dir or os.path.dirname(os.path.abspath(__file__))
    hasher = hashlib.sha256()
    for rel_path in CAREER_DB_INPUT_FILES:
        abs_path = os.path.join(root, rel_path)
        hasher.update(rel_path.encode("utf-8"))
        hasher.update(b"\0")
        if os.path.exists(abs_path):
            with open(abs_path, "rb") as f:
                while True:
                    chunk = f.read(1 << 20)
                    if not chunk:
                        break
                    hasher.update(chunk)
        else:
            hasher.update(b"<MISSING>")
        hasher.update(b"\0")
    return hasher.hexdigest()


def _atomic_write_career_db(cache_path, payload):
    """Atomically write the pickled career DB via a same-directory temp file + os.replace."""
    import pickle

    abs_cache_path = os.path.abspath(cache_path)
    parent_dir = os.path.dirname(abs_cache_path)
    base_name = os.path.basename(abs_cache_path)
    fd, tmp_path = tempfile.mkstemp(prefix=f".{base_name}.", suffix=".tmp", dir=parent_dir)
    try:
        with os.fdopen(fd, "wb") as f:
            pickle.dump(payload, f)
            f.flush()
        os.replace(tmp_path, abs_cache_path)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def _write_career_db_fingerprint(cache_path, fingerprint):
    fp_path = os.path.abspath(_career_db_fingerprint_path(cache_path))
    parent_dir = os.path.dirname(fp_path)
    base_name = os.path.basename(fp_path)
    tmp_path = None
    try:
        fd, tmp_path = tempfile.mkstemp(prefix=f".{base_name}.", suffix=".tmp", dir=parent_dir)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(f"{fingerprint}\n")
            f.flush()
        os.replace(tmp_path, fp_path)
    except Exception as e:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        print(f"[build_player_career_database] Note: Failed to write fingerprint {fp_path}: {e}")


def _read_career_db_fingerprint(cache_path):
    fp_path = _career_db_fingerprint_path(cache_path)
    if not os.path.exists(fp_path):
        return ""
    try:
        with open(fp_path, encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return ""


def _load_all_players_nationality_map(base_dir=None):
    """Returns (ap_valid_ids, ap_nat_by_id) keyed by str(player_id) from all_players.json."""
    root = base_dir or os.path.dirname(os.path.abspath(__file__))
    ap_path = os.path.join(root, "all_players.json")
    ap_valid_ids = set()
    ap_nat_by_id = {}
    if os.path.exists(ap_path):
        with open(ap_path, encoding="utf-8") as f_ap:
            for item in json.load(f_ap):
                if isinstance(item, dict) and item.get("player_id") is not None:
                    pid_key = str(item["player_id"]).strip()
                    ap_valid_ids.add(pid_key)
                    nat = normalize_nationality(item.get("Nationality", ""))
                    if nat:
                        ap_nat_by_id[pid_key] = nat
    return ap_valid_ids, ap_nat_by_id


def _normalize_step_country_token(token):
    """Canonicalize a club/country token if it is a known country alias; leave club names intact."""
    if not isinstance(token, str):
        return token
    stripped = token.strip()
    if not stripped:
        return stripped
    if is_known_nationality(stripped):
        return canonicalize_country(stripped)
    return stripped


def _normalize_constraint_label(label):
    """Canonicalize country labels inside constraint strings such as 'Played for Cote d'Ivoire'."""
    if not isinstance(label, str):
        return label
    prefix = "Played for "
    if label.startswith(prefix):
        body = label[len(prefix) :]
        return prefix + _normalize_step_country_token(body)
    return _normalize_step_country_token(label)


def build_player_career_database(cache_path=None):
    """
    Combines Davidcariboo and Salimt datasets with all_players.json
    Returns (p_clubs, player_metadata, club_to_entities, entity_name, entity_clubs)
    """
    base_dir = os.path.dirname(os.path.abspath(__file__))
    if cache_path is None:
        cache_path = os.path.join(base_dir, ".player_career_db.pkl")
    cache_base_dir = os.path.dirname(os.path.abspath(cache_path))
    current_fp = compute_career_db_input_fingerprint(cache_base_dir)
    if os.path.exists(cache_path):
        stored_fp = _read_career_db_fingerprint(cache_path)
        if stored_fp != current_fp:
            print(
                f"[build_player_career_database] 🔄 Input fingerprint changed "
                f"({stored_fp[:12] or 'missing'} -> {current_fp[:12]}); "
                f"running reconcile_cached_career_db({cache_path})"
            )
            try:
                return reconcile_cached_career_db(cache_path=cache_path)
            except Exception as e:
                print(
                    f"[build_player_career_database] Note: Reconcile failed, rebuilding from scratch: {e}"
                )
        else:
            try:
                data = load_career_db_cached(cache_path)
                print(
                    f"[build_player_career_database] ⚡ Loaded career database from disk cache ({cache_path})"
                )
                return merge_career_db_with_shared_club_index(data, base_dir=cache_base_dir)
            except Exception as e:
                print(f"[build_player_career_database] Note: Cache load error, rebuilding: {e}")

    print("Loading all_players.json...")
    ap_candidates = [
        os.path.join(cache_base_dir, "all_players.json"),
        os.path.join(base_dir, "all_players.json"),
        "all_players.json",
    ]
    ap_path = next((p for p in ap_candidates if os.path.exists(p)), "all_players.json")
    with open(ap_path, encoding="utf-8") as f:
        raw_players = json.load(f)
    all_players = filter_and_canonicalize_players(raw_players, load_aliases_config())
    authoritative_club_ids = _load_authoritative_club_id_index(cache_base_dir)

    player_metadata = {}
    catalog_id_to_name = {}
    for p in all_players:
        pid_val = p.get("player_id")
        if isinstance(pid_val, int) and not isinstance(pid_val, bool):
            catalog_id_to_name[pid_val] = p["Name"]
        if p["Name"] not in player_metadata:
            player_metadata[p["Name"]] = {
                "name": p["Name"],
                "nationality": normalize_nationality(p.get("Nationality", "")),
                "position": to_macro_pos(p.get("Position", "")) if p.get("Position") else "",
            }

    # Entity-level tracking to prevent collisions between different players with same name (e.g. Rafinha b. 1985 vs b. 1993)
    entity_clubs = defaultdict(set)
    entity_name = {}
    entity_nationality = {}
    entity_position = {}
    club_to_entities = defaultdict(set)

    for p in all_players:
        pid_val = p.get("player_id")
        if isinstance(pid_val, int) and not isinstance(pid_val, bool):
            ap_nat = normalize_nationality(p.get("Nationality", ""))
            if ap_nat:
                entity_nationality[pid_val] = ap_nat

    resolver = get_canonical_player_resolver()
    KNOWN_HOMONYM_ENTITIES = {
        129473: "Rafael Alcântara",
        33947: resolver.canonical_name_for_id(33947) or "Rafinha",
    }

    # 1. Davidcariboo transfers
    today_str = datetime.now(UTC).strftime("%Y-%m-%d")
    dc_path = resolve_kaggle_dataset_dir("davidcariboo/player-scores", default_version="679")

    dc_id_map = {}
    if os.path.exists(dc_path):
        print(f"Reading Davidcariboo players & transfers from {dc_path}...")
        df_dc_p = pd.read_csv(
            os.path.join(dc_path, "players.csv"),
            usecols=["player_id", "name", "country_of_citizenship", "position", "sub_position"],
            low_memory=False,
        )
        for r in df_dc_p.itertuples(index=False):
            pid = int(r.player_id)
            clean_pname = re.sub(
                r"\s*\(\d+\)$", "", str(r.name) if pd.notna(r.name) else ""
            ).strip()
            dc_id_map[pid] = clean_pname
            if pd.notna(r.country_of_citizenship) and str(r.country_of_citizenship).strip():
                canon_nat = normalize_nationality(str(r.country_of_citizenship).strip())
                if canon_nat:
                    entity_nationality[pid] = canon_nat
            if pd.notna(r.position) and str(r.position).strip():
                entity_position[pid] = str(
                    r.sub_position
                    if (pd.notna(r.sub_position) and str(r.sub_position).strip())
                    else r.position
                ).strip()

        # Deterministic Transfermarkt club_id overrides for homonym clubs across
        # transfers.csv (many homonyms are absent from top-flight clubs.csv).
        dc_club_map = dict(TRANSFERMARKT_CLUB_ID_OVERRIDES)
        clubs_csv = os.path.join(dc_path, "clubs.csv")
        if os.path.exists(clubs_csv):
            df_dc_clubs = pd.read_csv(clubs_csv, low_memory=False)
            for r in df_dc_clubs.itertuples(index=False):
                cid = int(r.club_id) if pd.notna(r.club_id) else None
                if cid is None:
                    continue
                cname = str(r.name) if pd.notna(r.name) else ""
                country = (
                    str(getattr(r, "country_name", "")).strip()
                    if pd.notna(getattr(r, "country_name", ""))
                    else ""
                )
                comp = (
                    str(getattr(r, "domestic_competition_id", "")).strip()
                    if pd.notna(getattr(r, "domestic_competition_id", ""))
                    else ""
                )

                # Check known homonym club IDs
                if cid == 2199 or (
                    cname == "Liverpool FC" and (country == "Uruguay" or comp.startswith("URU"))
                ):
                    dc_club_map[cid] = "Liverpool Montevideo"
                elif cid == 31 or (
                    cname == "Liverpool FC" and (country == "England" or comp.startswith("GB"))
                ):
                    dc_club_map[cid] = "Liverpool"
                elif cid == 2210 or (
                    "Barcelona" in cname and (country == "Ecuador" or comp.startswith("ECU"))
                ):
                    dc_club_map[cid] = "Barcelona Guayaquil"
                elif cid == 131 or (
                    cname == "FC Barcelona" and (country == "Spain" or comp.startswith("ES"))
                ):
                    dc_club_map[cid] = "Barcelona"
                elif cid == 4673 or (
                    "Arsenal" in cname and (country == "Argentina" or comp.startswith("ARG"))
                ):
                    dc_club_map[cid] = "Arsenal de Sarandí"
                elif cid == 11 or (
                    cname == "Arsenal FC" and (country == "England" or comp.startswith("GB"))
                ):
                    dc_club_map[cid] = "Arsenal"
                elif cid == 9789 or (
                    "Everton" in cname and (country == "Chile" or comp.startswith("CL"))
                ):
                    dc_club_map[cid] = "Everton de Viña"
                elif cid == 29 or (
                    cname == "Everton FC" and (country == "England" or comp.startswith("GB"))
                ):
                    dc_club_map[cid] = "Everton"
                elif cid == 4662 or (
                    "Newcastle" in cname
                    and (country == "Australia" or comp.startswith("AU") or "Jets" in cname)
                ):
                    dc_club_map[cid] = "Newcastle Jets"
                elif cid == 762 or (
                    cname == "Newcastle United" and (country == "England" or comp.startswith("GB"))
                ):
                    dc_club_map[cid] = "Newcastle United"
                elif cid == 76228 or (
                    cname == "Athletic Club" and (country == "Brazil" or comp.startswith("BRA"))
                ):
                    dc_club_map[cid] = "Athletic-MG"
                elif cid == 621 or (
                    cname == "Athletic Bilbao" and (country == "Spain" or comp.startswith("ES"))
                ):
                    dc_club_map[cid] = "Athletic Bilbao"

        df_dc_t = pd.read_csv(
            os.path.join(dc_path, "transfers.csv"),
            usecols=[
                "player_id",
                "player_name",
                "from_club_id",
                "to_club_id",
                "from_club_name",
                "to_club_name",
                "transfer_date",
            ],
            low_memory=False,
        )
        df_dc_t["parsed_date"] = pd.to_datetime(df_dc_t["transfer_date"], errors="coerce")
        df_dc_t = df_dc_t[(df_dc_t["parsed_date"].isna()) | (df_dc_t["parsed_date"] <= today_str)]

        for row in df_dc_t.itertuples(index=False):
            pid = int(row.player_id) if pd.notna(row.player_id) else None
            name = (
                KNOWN_HOMONYM_ENTITIES.get(pid)
                or catalog_id_to_name.get(pid)
                or dc_id_map.get(pid)
                or str(row.player_name)
            ).strip()
            if pid is not None and name and name != "nan" and name in player_metadata:
                entity_name[pid] = name
                fcid = (
                    int(row.from_club_id)
                    if (hasattr(row, "from_club_id") and pd.notna(row.from_club_id))
                    else None
                )
                tcid = (
                    int(row.to_club_id)
                    if (hasattr(row, "to_club_id") and pd.notna(row.to_club_id))
                    else None
                )
                c1 = resolve_transfer_club_name(
                    fcid,
                    row.from_club_name,
                    player_id=pid,
                    club_overrides=dc_club_map,
                    authoritative_club_ids=authoritative_club_ids,
                )
                c2 = resolve_transfer_club_name(
                    tcid,
                    row.to_club_name,
                    player_id=pid,
                    club_overrides=dc_club_map,
                    authoritative_club_ids=authoritative_club_ids,
                )
                if c1:
                    entity_clubs[pid].add(c1)
                    club_to_entities[c1].add(pid)
                if c2:
                    entity_clubs[pid].add(c2)
                    club_to_entities[c2].add(pid)

    # 2. Salimt transfers (using unified ID map so players like Chivu are mapped)
    salimt_path = resolve_kaggle_dataset_dir("xfkzujqjvx97n/football-datasets", default_version="2")

    if os.path.exists(salimt_path):
        print(f"Reading Salimt profiles & transfers from {salimt_path}...")
        p_prof = pd.read_csv(
            os.path.join(salimt_path, "player_profiles", "player_profiles.csv"),
            usecols=["player_id", "player_name"],
            low_memory=False,
        )
        p_prof["name"] = (
            p_prof["player_name"].fillna("").astype(str).str.replace(r"\s*\(\d+\)$", "", regex=True)
        )
        salimt_id_map = dict(zip(p_prof["player_id"], p_prof["name"]))

        # Unified ID map combines both sources
        unified_id_map = {**dc_id_map, **salimt_id_map}

        salimt_tr = pd.read_csv(
            os.path.join(salimt_path, "transfer_history", "transfer_history.csv"),
            usecols=[
                "player_id",
                "from_team_id",
                "from_team_name",
                "to_team_id",
                "to_team_name",
                "transfer_date",
            ],
            low_memory=False,
        )
        salimt_tr["parsed_date"] = pd.to_datetime(salimt_tr["transfer_date"], errors="coerce")
        salimt_tr = salimt_tr[
            (salimt_tr["parsed_date"].isna()) | (salimt_tr["parsed_date"] <= today_str)
        ]

        for row in salimt_tr.itertuples(index=False):
            pid = int(row.player_id) if pd.notna(row.player_id) else None
            name = (
                KNOWN_HOMONYM_ENTITIES.get(pid)
                or catalog_id_to_name.get(pid)
                or unified_id_map.get(pid, "")
            ).strip()
            if pid is not None and name and name != "nan" and name in player_metadata:
                entity_name[pid] = name
                fid = (
                    int(row.from_team_id)
                    if (hasattr(row, "from_team_id") and pd.notna(row.from_team_id))
                    else None
                )
                tid = (
                    int(row.to_team_id)
                    if (hasattr(row, "to_team_id") and pd.notna(row.to_team_id))
                    else None
                )
                c1 = resolve_transfer_club_name(
                    fid,
                    row.from_team_name,
                    player_id=pid,
                    club_overrides=TRANSFERMARKT_CLUB_ID_OVERRIDES,
                    authoritative_club_ids=authoritative_club_ids,
                )
                c2 = resolve_transfer_club_name(
                    tid,
                    row.to_team_name,
                    player_id=pid,
                    club_overrides=TRANSFERMARKT_CLUB_ID_OVERRIDES,
                    authoritative_club_ids=authoritative_club_ids,
                )
                if c1:
                    entity_clubs[pid].add(c1)
                    club_to_entities[c1].add(pid)
                if c2:
                    entity_clubs[pid].add(c2)
                    club_to_entities[c2].add(pid)

    # 3. Load offline historical careers first so explicit crosswalk player_ids can be attached
    # to MANUAL_LEGENDS entries (preventing duplicate synthetic legend_* entities alongside
    # verified numeric Transfermarkt IDs like Roberto Baggio 4153).
    hist_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "historical_careers.json")
    hist_data = {}
    if os.path.exists(hist_file):
        print(f"Loading historical careers from {hist_file}...")
        with open(hist_file, encoding="utf-8") as f_h:
            hist_data = json.load(f_h)

    hist_pid_by_norm = {
        normalize_player_name(hname): hinfo.get("player_id")
        for hname, hinfo in hist_data.items()
        if hinfo.get("player_id") is not None
    }
    if isinstance(MANUAL_LEGENDS, dict):
        manual_with_pids = {}
        for mname, minfo in MANUAL_LEGENDS.items():
            merged_info = dict(minfo)
            if not merged_info.get("player_id"):
                h_pid = hist_pid_by_norm.get(normalize_player_name(mname))
                if h_pid is not None:
                    merged_info["player_id"] = h_pid
            manual_with_pids[mname] = merged_info
    else:
        manual_with_pids = MANUAL_LEGENDS

    # Manual legendary career enrichments (reconciled against numeric Transfermarkt IDs)
    reconcile_legend_records(
        manual_with_pids,
        entity_name=entity_name,
        entity_clubs=entity_clubs,
        entity_nationality=entity_nationality,
        club_to_entities=club_to_entities,
        player_metadata=player_metadata,
        club_cleaner=clean_club_name,
        overwrite_metadata=True,
    )

    # 4. Offline historical careers enrichment (reconciled against numeric Transfermarkt IDs)
    if hist_data:
        reconcile_legend_records(
            hist_data,
            entity_name=entity_name,
            entity_clubs=entity_clubs,
            entity_nationality=entity_nationality,
            club_to_entities=club_to_entities,
            player_metadata=player_metadata,
            club_cleaner=clean_club_name,
            overwrite_metadata=False,
        )

    # 4. Index nationality strictly per entity_id (never collapsing homonyms into name-keyed unions)
    for eid, name in entity_name.items():
        nat = normalize_nationality(entity_nationality.get(eid) or "")
        if nat:
            club_to_entities[nat].add(eid)
            entity_clubs[eid].add(nat)

    # Maintain backward-compatible p_clubs mapping to a SINGLE canonical entity per display name
    # (never unioning distinct homonym entity_clubs sets).
    p_clubs = {}
    p_clubs_eid = {}
    for eid, clubs in entity_clubs.items():
        pname = entity_name.get(eid)
        if not pname:
            continue
        prev_eid = p_clubs_eid.get(pname)
        if prev_eid is None or len(clubs) > len(p_clubs[pname]):
            p_clubs[pname] = set(clubs)
            p_clubs_eid[pname] = eid

    print(f"Total mapped players: {len(p_clubs)} ({len(entity_clubs)} distinct entities)")
    result = (p_clubs, player_metadata, club_to_entities, entity_name, entity_clubs)
    try:
        _atomic_write_career_db(cache_path, result)
        _write_career_db_fingerprint(cache_path, current_fp)
        print(f"[build_player_career_database] ✅ Cached career database to {cache_path}")
    except Exception as e:
        print(f"[build_player_career_database] Note: Failed to cache career database: {e}")
    return result


def reconcile_cached_career_db(cache_path=None):
    """
    Rebuilds `.player_career_db.pkl` in place by stripping legacy synthetic `manual_*` /
    `legend_*` entities from the cached numeric Transfermarkt base and re-running
    `reconcile_legend_records` for `MANUAL_LEGENDS` and `historical_careers.json`.
    """
    import pickle

    base_dir = os.path.dirname(os.path.abspath(__file__))
    if cache_path is None:
        cache_path = os.path.join(base_dir, ".player_career_db.pkl")
    else:
        base_dir = os.path.dirname(os.path.abspath(cache_path))

    with open(cache_path, "rb") as f:
        _old_p_clubs, old_player_metadata, _old_c2e, old_entity_name, old_entity_clubs = (
            pickle.load(f)
        )

    # Retain only numeric Transfermarkt entities as the clean base
    entity_name = {}
    entity_clubs = defaultdict(set)
    club_to_entities = defaultdict(set)
    entity_nationality = {}
    player_metadata = {}

    # Rebuild player_metadata & entity_nationality strictly by player_id from all_players.json
    all_players_path = os.path.join(base_dir, "all_players.json")
    ap_mv_by_id = {}
    all_country_tokens = get_canonical_nationalities()
    if os.path.exists(all_players_path):
        with open(all_players_path, encoding="utf-8") as f_ap:
            raw_players = json.load(f_ap)
        canon_players = filter_and_canonicalize_players(raw_players, load_aliases_config())
        for p in canon_players:
            pname = strip_invisible_chars(p.get("Name", ""))
            if not pname:
                continue
            p_nat = normalize_nationality(p.get("Nationality", ""))
            p_pos = to_macro_pos(p.get("Position", "")) if p.get("Position") else ""
            if p_nat:
                all_country_tokens.add(p_nat)
            pid = p.get("player_id")
            if isinstance(pid, int) and not isinstance(pid, bool):
                if p_nat:
                    entity_nationality[pid] = p_nat
                ap_mv_by_id[pid] = int(float(p.get("MarketValue") or 0))
            elif isinstance(pid, str) and pid:
                if p_nat:
                    entity_nationality[pid] = p_nat
                ap_mv_by_id[pid] = int(float(p.get("MarketValue") or 0))
            if pname not in player_metadata:
                player_metadata[pname] = {
                    "name": pname,
                    "nationality": p_nat,
                    "position": p_pos,
                }
    # Fall back to old_player_metadata only for names absent from all_players.json
    for k, v in old_player_metadata.items():
        ck = strip_invisible_chars(k)
        if ck and ck not in player_metadata:
            pos_val = v.get("position", "")
            nat_val = normalize_nationality(v.get("nationality", ""))
            if nat_val:
                all_country_tokens.add(nat_val)
            player_metadata[ck] = {
                "name": ck,
                "nationality": nat_val,
                "position": to_macro_pos(pos_val) if pos_val else "",
            }

    # Previously hijacked modern numeric IDs that had retired-legend clubs injected into them
    # before club_overlap > 0 was enforced. Strip the injected legend clubs from these modern IDs.
    hijacked_modern_cleanup = {
        14133: "Eusébio",
        14390: "Zé Roberto",
        24946: "Cris",
        48930: "Pelé",
        68807: "Careca",
        71174: "Roberto Carlos",
        118714: "Romário",
        178734: "Raí",
        194603: "Aldair",
        236886: "Costinha",
        283863: "Aílton",
        296234: "Deco",
        387925: "Ronaldo",
        445368: "Marco Delvecchio",
        466279: "Cafu",
        522090: "Roberto Baggio",
        539252: "Costinha",
        640411: "Careca",
        687347: "Emerson",
        697716: "Serginho",
        719927: "Javier Hernández",
        975128: "Rivaldo",
        1046580: "Adriano",
        1054542: "Dida",
        1086479: "Hugo Sánchez",
        1093922: "Luisão",
        1174407: "Raúl",
        1187784: "Francesco Toldo",
        1312154: "Guti",
    }
    hist_file = os.path.join(base_dir, "historical_careers.json")
    hist_data = {}
    if os.path.exists(hist_file):
        with open(hist_file, encoding="utf-8") as f_h:
            hist_data = json.load(f_h)

    resolver = get_canonical_player_resolver(root_dir=base_dir)
    # Preserve explicit disambiguated display names for well-known homonym IDs
    # (e.g. Rafinha b. 1993 = 129473 vs Rafinha b. 1985 = 33947).
    HOMONYM_DISPLAY_NAMES = {
        129473: "Rafael Alcântara",
    }
    for eid, disp in old_entity_name.items():
        if isinstance(eid, int):
            if eid in HOMONYM_DISPLAY_NAMES:
                clean_disp = HOMONYM_DISPLAY_NAMES[eid]
            else:
                canon_disp = resolver.canonical_name_for_id(eid) or ""
                old_disp = strip_invisible_chars(disp)
                if (
                    canon_disp
                    and old_disp
                    and normalize_player_name(canon_disp) == normalize_player_name(old_disp)
                ):
                    clean_disp = prefer_canonical_display_name(canon_disp, old_disp)
                else:
                    clean_disp = canon_disp or old_disp
            if not clean_disp:
                continue
            entity_name[eid] = clean_disp
            strip_clubs = set()
            if eid in hijacked_modern_cleanup:
                lname = hijacked_modern_cleanup[eid]
                for src_dict in (hist_data, MANUAL_LEGENDS):
                    if lname in src_dict:
                        for raw_c in src_dict[lname].get("clubs", []):
                            cc = clean_club_name(raw_c)
                            if cc:
                                strip_clubs.add(cc)
            eid_nat = entity_nationality.get(eid, "")
            for tok in old_entity_clubs.get(eid, set()):
                if tok in strip_clubs or is_youth_or_reserve_club_name(tok):
                    continue
                # Strip stale country tokens from cached clubs:
                # - For entities with a known canonical nationality in all_players.json, drop any
                #   non-Monaco country token that fails is_entity_allowed_for_country().
                # - For unlisted entities (no eid_nat), still strip Kuwait/Qatar club-suffix
                #   collisions produced before Kuwait SC / Qatar SC were disambiguated.
                # Never treat 'Monaco' as a country-only token here; it is canonicalized as club
                # 'AS Monaco' below, and true Monaco nationals get 'Monaco' re-added via entity_nationality.
                if tok != "Monaco" and (tok in all_country_tokens or is_known_nationality(tok)):
                    if eid_nat:
                        if not is_entity_allowed_for_country(
                            eid, tok, canonical_nationality=eid_nat
                        ):
                            continue
                    elif tok in ("Kuwait", "Qatar"):
                        continue
                    entity_clubs[eid].add(tok)
                    club_to_entities[tok].add(eid)
                    continue
                canon_tok = clean_club_name(tok)
                if (
                    not canon_tok
                    or canon_tok in strip_clubs
                    or is_youth_or_reserve_club_name(canon_tok)
                ):
                    continue
                entity_clubs[eid].add(canon_tok)
                club_to_entities[canon_tok].add(eid)

    # Re-apply historical careers (with verified crosswalk player_ids) and manual legends
    # Attach explicit crosswalk player_id to MANUAL_LEGENDS entries when present in hist_data
    # so we never create a duplicate synthetic legend_* entity alongside a verified numeric ID.
    manual_with_pids = {}
    for mname, minfo in MANUAL_LEGENDS.items():
        merged_info = dict(minfo)
        if not merged_info.get("player_id") and mname in hist_data:
            h_pid = hist_data[mname].get("player_id")
            if h_pid is not None:
                merged_info["player_id"] = h_pid
        manual_with_pids[mname] = merged_info

    reconcile_legend_records(
        manual_with_pids,
        entity_name=entity_name,
        entity_clubs=entity_clubs,
        entity_nationality=entity_nationality,
        club_to_entities=club_to_entities,
        player_metadata=player_metadata,
        club_cleaner=clean_club_name,
        overwrite_metadata=True,
    )

    if hist_data:
        reconcile_legend_records(
            hist_data,
            entity_name=entity_name,
            entity_clubs=entity_clubs,
            entity_nationality=entity_nationality,
            club_to_entities=club_to_entities,
            player_metadata=player_metadata,
            club_cleaner=clean_club_name,
            overwrite_metadata=False,
        )

    # Ensure nationality tokens are indexed strictly per entity_id (no cross-homonym leaks),
    # plus verified dual-citizenship internationals (e.g. Neven Subotic -> Serbia).
    for eid, name in entity_name.items():
        nat = normalize_nationality(entity_nationality.get(eid) or "")
        if nat:
            club_to_entities[nat].add(eid)
            entity_clubs[eid].add(nat)
        for dual_nat in VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST.get(str(eid), ()):
            club_to_entities[dual_nat].add(eid)
            entity_clubs[eid].add(dual_nat)

    # Build non-unioning single-entity p_clubs (picks highest-MarketValue canonical entity per name)
    p_clubs = {}
    p_clubs_rank = {}
    for eid, clubs in entity_clubs.items():
        pname = entity_name.get(eid)
        if not pname:
            continue
        rank = (ap_mv_by_id.get(eid, 0), len(clubs))
        if pname not in p_clubs_rank or rank > p_clubs_rank[pname]:
            p_clubs[pname] = set(clubs)
            p_clubs_rank[pname] = rank

    result = (p_clubs, player_metadata, club_to_entities, entity_name, entity_clubs)
    _atomic_write_career_db(cache_path, result)
    _write_career_db_fingerprint(cache_path, compute_career_db_input_fingerprint(base_dir))
    return result


def _build_canonical_entity_name_map(entity_name, player_metadata=None, all_players_path=None):
    """
    Resolve each entity ID to a single fixed canonical display spelling from
    all_players.json BEFORE step intersection, preventing mid-chain spelling flips.

    Primary key: numeric player_id in all_players.json.
    Fallback: (normalize_player_name(name), canonical_nat) -> normalize_player_name(name)
              -> cleaned entity_name[eid].
    """
    if all_players_path is None:
        all_players_path = os.path.join(
            os.path.dirname(os.path.abspath(__file__)), "all_players.json"
        )

    ap_by_pid = {}
    ap_by_exact = set()
    ap_by_norm_nat = {}
    ap_by_norm = {}

    if os.path.exists(all_players_path):
        with open(all_players_path, encoding="utf-8") as f_ap:
            raw_players = json.load(f_ap)
        canon_players = filter_and_canonicalize_players(raw_players, load_aliases_config())
        for p in canon_players:
            pname = strip_invisible_chars(p.get("Name", ""))
            if not pname:
                continue
            ap_by_exact.add(pname)
            nat = normalize_nationality(p.get("Nationality", ""))
            mv = float(p.get("MarketValue") or 0.0)
            norm = normalize_player_name(pname)
            pid_raw = p.get("player_id")
            if isinstance(pid_raw, int):
                ap_by_pid[pid_raw] = pname
            elif isinstance(pid_raw, str) and pid_raw.isdigit():
                ap_by_pid[int(pid_raw)] = pname
            if norm and nat:
                k = (norm, nat)
                if k not in ap_by_norm_nat or mv > ap_by_norm_nat[k][1]:
                    ap_by_norm_nat[k] = (pname, mv)
            if norm:
                if norm not in ap_by_norm or mv > ap_by_norm[norm][1]:
                    ap_by_norm[norm] = (pname, mv)

    fixed_entity_name = {}
    for eid, raw_disp in entity_name.items():
        clean_disp = strip_invisible_chars(raw_disp)
        if not clean_disp:
            continue
        if isinstance(eid, int) and eid in ap_by_pid:
            fixed_entity_name[eid] = ap_by_pid[eid]
            continue
        if clean_disp in ap_by_exact:
            fixed_entity_name[eid] = clean_disp
            continue
        norm = normalize_player_name(clean_disp)
        nat = ""
        if player_metadata and clean_disp in player_metadata:
            nat = normalize_nationality(player_metadata[clean_disp].get("nationality", ""))
        if norm and nat and (norm, nat) in ap_by_norm_nat:
            fixed_entity_name[eid] = ap_by_norm_nat[(norm, nat)][0]
        elif norm and norm in ap_by_norm:
            fixed_entity_name[eid] = ap_by_norm[norm][0]
        else:
            fixed_entity_name[eid] = clean_disp

    return fixed_entity_name, ap_by_exact, ap_by_norm_nat, ap_by_norm


def _resolve_canonical_target_name(raw_target, nat, ap_by_exact, ap_by_norm_nat, ap_by_norm):
    """Resolve target_player to its exact canonical Name in all_players.json."""
    clean = strip_invisible_chars(raw_target)
    if not clean:
        return clean
    if clean in ap_by_exact:
        return clean
    norm = normalize_player_name(clean)
    canon_nat = normalize_nationality(nat) if nat else ""
    if norm and canon_nat and (norm, canon_nat) in ap_by_norm_nat:
        return ap_by_norm_nat[(norm, canon_nat)][0]
    if norm and norm in ap_by_norm:
        return ap_by_norm[norm][0]
    return clean


def generate_puzzles(
    p_clubs, player_metadata, club_to_entities, entity_name, total_puzzles=180, entity_clubs=None
):
    """
    Generates 180 puzzles with iconic target players and expanding constraints.
    Uses entity-level constraint intersection to prevent collisions between different players with same name.
    Strictly preserves Days 1-57 as historical record.
    Upgrades Days 58-180 to complete 4-phase puzzles with descending player pools.
    Returns list of dicts for CSV export.
    """
    print("Selecting target players and designing chains...")
    if entity_clubs is None:
        entity_clubs = defaultdict(set)
        for club, eids in club_to_entities.items():
            for eid in eids:
                entity_clubs[eid].add(club)

    # Pre-resolve each entity ID to one fixed canonical display spelling before step intersection
    fixed_entity_name, ap_by_exact, ap_by_norm_nat, ap_by_norm = _build_canonical_entity_name_map(
        entity_name, player_metadata=player_metadata
    )

    # Load destination players to use as primary star candidates
    df_dest = pd.read_csv("daily_destination_games.csv")
    dest_stars = list(dict.fromkeys(df_dest["player_name"].tolist()))

    # Curate primary target players starting with Day 1: Roberto Baggio!
    priority_stars = [
        "Roberto Baggio",
        "Zlatan Ibrahimović",
        "Cristiano Ronaldo",
        "Andrea Pirlo",
        "Álvaro Morata",
        "Alexis Sánchez",
        "Cesc Fàbregas",
        "Angel Di Maria",
        "Romelu Lukaku",
        "Pierre-Emerick Aubameyang",
        "Thiago Silva",
        "Luis Figo",
        "Nicolas Anelka",
        "Michael Owen",
        "Clarence Seedorf",
        "Ronaldo",
        "David Beckham",
        "Thierry Henry",
        "Gianluigi Buffon",
        "Xabi Alonso",
        "Mesut Özil",
        "Dani Alves",
        "James Rodríguez",
        "Memphis Depay",
        "Henrikh Mkhitaryan",
        "Christian Pulisic",
        "Karim Benzema",
        "Robert Lewandowski",
        "Erling Haaland",
        "Jude Bellingham",
        "Eden Hazard",
        "Kevin De Bruyne",
        "Mohamed Salah",
        "Sadio Mané",
        "Gareth Bale",
        "Luka Modrić",
        "Toni Kroos",
        "Gonzalo Higuaín",
    ]

    # Compute ML player recognizability scores
    rec_map = build_recognizability_index(p_clubs, player_metadata)

    # Load canonical all_players.json IDs & nationalities so unlisted numeric entities
    # and wrong-country homonyms cannot leak into valid_players.
    ap_valid_ids, ap_nat_by_id = _load_all_players_nationality_map()
    canonical_countries = get_canonical_nationalities()

    # Define helper to compute parallel (valid_players, valid_player_ids) deduplicated by player_id
    def find_valid(club_set):
        if not club_set:
            return [], []
        club_list = list(club_set)
        country_constraints = [c for c in club_list if c in canonical_countries and c != "Monaco"]
        valid_entities = club_to_entities.get(club_list[0], set()).copy()
        for c in club_list[1:]:
            valid_entities &= club_to_entities.get(c, set())
            if not valid_entities:
                break
        by_pid = {}
        for eid in valid_entities:
            if eid not in fixed_entity_name:
                continue
            if ap_valid_ids and isinstance(eid, int) and str(eid) not in ap_valid_ids:
                continue
            neid = normalize_entity_id(eid)
            pid_key = str(neid if neid is not None else eid)
            if country_constraints and pid_key in ap_nat_by_id:
                if not all(
                    is_entity_allowed_for_country(
                        pid_key, ct, canonical_nationality=ap_nat_by_id[pid_key]
                    )
                    for ct in country_constraints
                ):
                    continue
            if pid_key not in by_pid:
                by_pid[pid_key] = (fixed_entity_name[eid], neid if neid is not None else eid)
        sorted_pairs = sorted(by_pid.values(), key=lambda pair: (pair[0], str(pair[1])))
        return [pair[0] for pair in sorted_pairs], [pair[1] for pair in sorted_pairs]

    # Build single-entity lookup: canonical name -> list of entity_ids (never unioned)
    name_to_eids = defaultdict(list)
    for eid, disp in fixed_entity_name.items():
        if disp:
            name_to_eids[disp].append(eid)
        raw_disp = entity_name.get(eid)
        if raw_disp and raw_disp != disp:
            name_to_eids[raw_disp].append(eid)

    def _pick_single_entity(target_name, target_nat, hint_clubs=None):
        """Select the single entity_id matching target_name (+ nationality & club overlap)."""
        cands = name_to_eids.get(target_name, [])
        if not cands:
            return None
        hint_set = set(hint_clubs or [])
        norm_nat = normalize_nationality(target_nat or "")
        best_eid = None
        best_score = None
        for eid in cands:
            e_clubs = entity_clubs.get(eid, set())
            ov = len(hint_set & e_clubs) if hint_set else 0
            nat_ok = 1 if (norm_nat and norm_nat in e_clubs) else 0
            score = (ov, nat_ok, len(e_clubs))
            if best_score is None or score > best_score:
                best_score = score
                best_eid = eid
        return best_eid

    # Check if existing daily_player_chain_games.csv exists to preserve canonical day mapping
    canonical_csv = "daily_player_chain_games.csv"
    canonical_schedule = []
    canonical_rows_by_day = defaultdict(list)
    if os.path.exists(canonical_csv):
        try:
            df_existing = pd.read_csv(canonical_csv)
            for day, g in df_existing.groupby("game_day"):
                target = g["target_player"].iloc[0]
                clubs = g["club"].tolist()
                canonical_schedule.append((int(day), target, clubs))
                canonical_rows_by_day[int(day)] = g.to_dict("records")
        except Exception as e:
            print(f"Notice: Could not load canonical schedule from {canonical_csv}: {e}")

    puzzle_rows = []

    if canonical_schedule:
        print(
            "Compiling puzzles: strictly preserving Days 1–11 (played since launch), upgrading Days 12–180 (tomorrow onward)..."
        )
        for day, raw_target, original_clubs in canonical_schedule:
            # ── STRICT HISTORICAL PRESERVATION (Days 1–11) ──
            if day <= 11:
                for r in canonical_rows_by_day[day]:
                    puzzle_rows.append(r)
                continue

            # ── TOMORROW ONWARD (Day 12+) ──
            meta = player_metadata.get(raw_target, {})
            nat = normalize_nationality(meta.get("nationality", ""))
            target = _resolve_canonical_target_name(
                raw_target, nat, ap_by_exact, ap_by_norm_nat, ap_by_norm
            )
            meta = player_metadata.get(target) or meta
            nat = normalize_nationality(meta.get("nationality", "") or nat)
            pos = meta.get("position", "Forward")
            target_eid = _pick_single_entity(target, nat, hint_clubs=original_clubs)
            if target_eid is None and raw_target != target:
                target_eid = _pick_single_entity(raw_target, nat, hint_clubs=original_clubs)
            cand_clubs = list(entity_clubs.get(target_eid, set())) if target_eid is not None else []

            # Run 4-phase funnel optimizer with national teams
            res = find_best_chain_for_player(
                target,
                cand_clubs,
                club_to_entities,
                rec_map,
                entity_name=fixed_entity_name,
                nationality=nat,
            )
            chain = res[0]
            if chain and len(chain) >= 3:
                selected_clubs = chain
            else:
                selected_clubs = original_clubs

            cum_clubs = []
            cum_constraints = []
            total_steps = len(selected_clubs)

            for step_idx, club in enumerate(selected_clubs):
                cum_clubs.append(club)
                c_text = f"Played for {club}"
                cum_constraints.append(c_text)
                valid, valid_ids = find_valid(set(cum_clubs))
                if target not in valid:
                    target_neid = (
                        normalize_entity_id(target_eid) if target_eid is not None else None
                    )
                    pairs = list(zip(valid, valid_ids))
                    pairs.append((target, target_neid if target_neid is not None else target_eid))
                    pairs.sort(key=lambda pair: (pair[0], str(pair[1])))
                    valid = [pair[0] for pair in pairs]
                    valid_ids = [pair[1] for pair in pairs]

                puzzle_rows.append(
                    {
                        "game_day": day,
                        "target_player": target,
                        "target_nationality": nat,
                        "target_position": pos,
                        "total_steps": total_steps,
                        "step_number": step_idx + 1,
                        "new_constraint": c_text,
                        "club": club,
                        "active_constraints": json.dumps(cum_constraints, ensure_ascii=False),
                        "active_clubs": json.dumps(cum_clubs, ensure_ascii=False),
                        "valid_players": json.dumps(valid, ensure_ascii=False),
                        "valid_player_ids": json.dumps(valid_ids, ensure_ascii=False),
                    }
                )

        print(
            f"Successfully compiled {len(canonical_schedule)} canonical puzzles with {len(puzzle_rows)} total step records."
        )
        return puzzle_rows

    # Fallback to generating new puzzles if no canonical file exists (keyed strictly by entity_id)
    all_candidates = []
    seen = set()
    for s in priority_stars + dest_stars:
        if s not in seen:
            eid = _pick_single_entity(s, player_metadata.get(s, {}).get("nationality", ""))
            if eid is not None and len(entity_clubs.get(eid, set())) >= 3:
                all_candidates.append((s, eid))
                seen.add(s)

    remaining_candidates = []
    for eid, clubs in entity_clubs.items():
        p = fixed_entity_name.get(eid) or entity_name.get(eid)
        if p and p not in seen and len(clubs) >= 3:
            rec = rec_map.get(p, 0.0)
            if rec >= 0.40:
                score = rec * min(len(clubs), 6)
                remaining_candidates.append((score, p, eid))

    remaining_candidates.sort(key=lambda x: x[0], reverse=True)
    for _, p, eid in remaining_candidates:
        if p not in seen:
            all_candidates.append((p, eid))
            seen.add(p)

    all_puzzles = []
    for candidate, cand_eid in all_candidates:
        if len(all_puzzles) >= total_puzzles:
            break

        cand_clubs = list(entity_clubs.get(cand_eid, set()))
        if len(cand_clubs) < 2:
            continue

        res = find_best_chain_for_player(
            candidate, cand_clubs, club_to_entities, rec_map, entity_name=entity_name
        )
        selected_chain = res[0]
        score = res[1]

        if not selected_chain or score == -float("inf") or len(selected_chain) < 2:
            continue

        steps_data = []
        cumulative_clubs = []
        cumulative_constraints = []
        valid_puzzle = True

        for step_idx, club in enumerate(selected_chain):
            cumulative_clubs.append(club)
            constraint_text = f"Played for {club}"
            cumulative_constraints.append(constraint_text)

            valid_for_step, valid_ids_for_step = find_valid(set(cumulative_clubs))
            if candidate not in valid_for_step or len(valid_for_step) == 0:
                valid_puzzle = False
                break

            steps_data.append(
                {
                    "step_number": step_idx + 1,
                    "new_constraint": constraint_text,
                    "club": club,
                    "active_constraints": list(cumulative_constraints),
                    "active_clubs": list(cumulative_clubs),
                    "valid_players": valid_for_step,
                    "valid_player_ids": valid_ids_for_step,
                }
            )

        if not valid_puzzle or len(steps_data) < 2:
            continue

        meta = player_metadata.get(candidate, {})
        nat = meta.get("nationality", "Unknown")
        pos = meta.get("position", "Forward")
        total_steps = len(steps_data)

        puzzle_steps = []
        for step in steps_data:
            puzzle_steps.append(
                {
                    "target_player": candidate,
                    "target_nationality": nat,
                    "target_position": pos,
                    "total_steps": total_steps,
                    "step_number": step["step_number"],
                    "new_constraint": step["new_constraint"],
                    "club": step["club"],
                    "active_constraints": json.dumps(
                        step["active_constraints"], ensure_ascii=False
                    ),
                    "active_clubs": json.dumps(step["active_clubs"], ensure_ascii=False),
                    "valid_players": json.dumps(step["valid_players"], ensure_ascii=False),
                    "valid_player_ids": json.dumps(step["valid_player_ids"], ensure_ascii=False),
                }
            )
        all_puzzles.append(puzzle_steps)

    puzzle_rows = []
    for day_idx, p_steps in enumerate(all_puzzles[:total_puzzles], 1):
        for step in p_steps:
            step["game_day"] = day_idx
            puzzle_rows.append(step)

    print(
        f"Successfully generated {len(all_puzzles)} puzzles with {len(puzzle_rows)} total step records."
    )
    return puzzle_rows


def _read_existing_chain_prefix(csv_path, preserve_max_day=180):
    used_targets = set()

    def _collect_target(row, col_index):
        used_targets.add(normalize_player_name(row[col_index["target_player"]]).lower())

    raw_prefix, header, max_day = read_existing_csv_prefix(
        csv_path, preserve_max_day=preserve_max_day, on_row=_collect_target
    )
    return raw_prefix, header, max_day, used_targets


def generate_append_puzzles(
    p_clubs,
    player_metadata,
    club_to_entities,
    entity_name,
    start_day,
    target_total_puzzles,
    used_targets_norm,
    entity_clubs=None,
):
    """Generate append-only 4-phase puzzles for start_day..target_total_puzzles."""
    needed = max(0, target_total_puzzles - start_day + 1)
    if needed <= 0:
        return []
    if entity_clubs is None:
        entity_clubs = defaultdict(set)
        for club, eids in club_to_entities.items():
            for eid in eids:
                entity_clubs[eid].add(club)

    print(
        f"Generating {needed} new append-only Player Chain puzzles (Days {start_day}..{target_total_puzzles})..."
    )
    df_dest = (
        pd.read_csv("daily_destination_games.csv")
        if os.path.exists("daily_destination_games.csv")
        else pd.DataFrame()
    )
    dest_stars = list(dict.fromkeys(df_dest["player_name"].tolist())) if not df_dest.empty else []

    rec_map = build_recognizability_index(p_clubs, player_metadata)

    # Load all_players.json & all_clubs.json whitelists so every appended puzzle passes PuzzleVerifier
    all_players_norm = set()
    if os.path.exists("all_players.json"):
        with open("all_players.json", encoding="utf-8") as f_ap:
            for item in json.load(f_ap):
                if isinstance(item, dict) and item.get("Name"):
                    all_players_norm.add(normalize_player_name(item["Name"]).lower())
                    for al in item.get("Aliases") or item.get("aliases") or []:
                        if al:
                            all_players_norm.add(normalize_player_name(al).lower())

    all_clubs_norm = set()
    if os.path.exists("all_clubs.json"):
        with open("all_clubs.json", encoding="utf-8") as f_ac:
            for item in json.load(f_ac):
                if isinstance(item, dict) and item.get("name"):
                    all_clubs_norm.add(normalize_player_name(item["name"]).lower())
                    for al in item.get("aliases") or []:
                        if al:
                            all_clubs_norm.add(normalize_player_name(al).lower())

    fixed_entity_name, ap_by_exact, ap_by_norm_nat, ap_by_norm = _build_canonical_entity_name_map(
        entity_name, player_metadata=player_metadata
    )

    ap_valid_ids_append, ap_nat_by_id_append = _load_all_players_nationality_map()
    canonical_countries_append = get_canonical_nationalities()

    def find_valid(club_set):
        if not club_set:
            return [], []
        club_list = list(club_set)
        country_constraints = [
            c for c in club_list if c in canonical_countries_append and c != "Monaco"
        ]
        valid_entities = club_to_entities.get(club_list[0], set()).copy()
        for c in club_list[1:]:
            valid_entities &= club_to_entities.get(c, set())
            if not valid_entities:
                break
        by_pid = {}
        for eid in valid_entities:
            if eid not in fixed_entity_name:
                continue
            if ap_valid_ids_append and isinstance(eid, int) and str(eid) not in ap_valid_ids_append:
                continue
            disp = fixed_entity_name[eid]
            if all_players_norm and normalize_player_name(disp).lower() not in all_players_norm:
                continue
            neid = normalize_entity_id(eid)
            pid_key = str(neid if neid is not None else eid)
            if country_constraints and pid_key in ap_nat_by_id_append:
                if not all(
                    is_entity_allowed_for_country(
                        pid_key, ct, canonical_nationality=ap_nat_by_id_append[pid_key]
                    )
                    for ct in country_constraints
                ):
                    continue
            if pid_key not in by_pid:
                by_pid[pid_key] = (disp, neid if neid is not None else eid)
        sorted_pairs = sorted(by_pid.values(), key=lambda pair: (pair[0], str(pair[1])))
        return [pair[0] for pair in sorted_pairs], [pair[1] for pair in sorted_pairs]

    # Build single-entity candidate list keyed on entity_clubs[eid] (never name-unioned p_clubs)
    name_to_eids = defaultdict(list)
    for eid, disp in fixed_entity_name.items():
        if disp:
            name_to_eids[disp].append(eid)

    seen = set(used_targets_norm)
    all_candidates = []
    for s in dest_stars:
        sn = normalize_player_name(s).lower()
        if sn not in seen and (not all_players_norm or sn in all_players_norm):
            eids = name_to_eids.get(s, [])
            best_eid = max(eids, key=lambda e: len(entity_clubs.get(e, set())), default=None)
            if best_eid is not None and len(entity_clubs.get(best_eid, set())) >= 4:
                all_candidates.append((s, best_eid))
                seen.add(sn)

    remaining_candidates = []
    for eid, clubs in entity_clubs.items():
        p = fixed_entity_name.get(eid) or entity_name.get(eid)
        if not p:
            continue
        pn = normalize_player_name(p).lower()
        if pn not in seen and len(clubs) >= 4:
            if all_players_norm and pn not in all_players_norm:
                continue
            rec = rec_map.get(p, 0.0)
            if rec >= 0.25:
                score = rec * min(len(clubs), 6)
                remaining_candidates.append((score, p, eid))

    remaining_candidates.sort(key=lambda x: x[0], reverse=True)
    for _, p, eid in remaining_candidates:
        pn = normalize_player_name(p).lower()
        if pn not in seen:
            all_candidates.append((p, eid))
            seen.add(pn)

    new_puzzles = []
    for candidate, cand_eid in all_candidates:
        if len(new_puzzles) >= needed:
            break
        meta = player_metadata.get(candidate, {})
        nat = normalize_nationality(meta.get("nationality", "") or "")
        pos = meta.get("position", "Forward") or "Forward"
        cand_clubs = [
            c
            for c in entity_clubs.get(cand_eid, set())
            if c != nat
            and (not all_clubs_norm or normalize_player_name(c).lower() in all_clubs_norm)
        ]
        if len(cand_clubs) + (1 if nat and nat in club_to_entities else 0) < 4:
            continue

        # Sort and cap cand_clubs to top 7 to keep permutation search fast
        cand_clubs.sort(key=lambda c: len(club_to_entities.get(c, set())), reverse=True)
        res = find_best_chain_for_player(
            candidate,
            cand_clubs[:7],
            club_to_entities,
            rec_map,
            entity_name=entity_name,
            nationality=nat,
        )
        chain = res[0]
        if not chain or len(chain) != 4:
            continue

        # Verify all non-nationality clubs exist in all_clubs_norm
        if all_clubs_norm and any(
            c != nat and normalize_player_name(c).lower() not in all_clubs_norm for c in chain
        ):
            continue

        cum_clubs = []
        cum_constraints = []
        steps_rows = []
        prev_pool = float("inf")
        ok = True
        for step_idx, club in enumerate(chain):
            cum_clubs.append(club)
            c_text = f"Played for {club}"
            cum_constraints.append(c_text)
            valid, valid_ids = find_valid(set(cum_clubs))
            if candidate not in valid:
                ok = False
                break
            pool_sz = len(valid)
            if prev_pool > 1 and pool_sz >= prev_pool:
                ok = False
                break
            if prev_pool == 1 and pool_sz != 1:
                ok = False
                break
            prev_pool = pool_sz
            steps_rows.append(
                {
                    "target_player": candidate,
                    "target_nationality": nat,
                    "target_position": pos,
                    "total_steps": len(chain),
                    "step_number": step_idx + 1,
                    "new_constraint": c_text,
                    "club": club,
                    "active_constraints": json.dumps(cum_constraints, ensure_ascii=False),
                    "active_clubs": json.dumps(cum_clubs, ensure_ascii=False),
                    "valid_players": json.dumps(valid, ensure_ascii=False),
                    "valid_player_ids": json.dumps(valid_ids, ensure_ascii=False),
                }
            )

        if not ok or prev_pool > 3:
            continue
        new_puzzles.append(steps_rows)

    puzzle_rows = []
    for idx_p, p_steps in enumerate(new_puzzles):
        day_num = start_day + idx_p
        for st in p_steps:
            st["game_day"] = day_num
            puzzle_rows.append(st)

    print(
        f"Generated {len(new_puzzles)}/{needed} new 4-phase Player Chain puzzles ({len(puzzle_rows)} step rows)."
    )
    return puzzle_rows


def refresh_existing_player_chain_metadata(out_file="daily_player_chain_games.csv"):
    """Rebuilds .player_career_db.pkl in place and refreshes target_position/target_nationality in daily_player_chain_games.csv."""
    _, player_metadata, _, _, _ = reconcile_cached_career_db()
    by_norm = {}
    for name, meta in player_metadata.items():
        nk = normalize_player_name(name)
        if nk and nk not in by_norm:
            by_norm[nk] = meta

    with open(out_file, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    updated = 0
    for row in rows:
        tp = row.get("target_player", "")
        meta = player_metadata.get(tp) or by_norm.get(normalize_player_name(tp))
        new_pos = (meta.get("position") if meta else "") or row.get("target_position", "")
        if new_pos:
            new_pos = to_macro_pos(new_pos)
        if new_pos and row.get("target_position") != new_pos:
            row["target_position"] = new_pos
            updated += 1
        if meta and meta.get("nationality") and not row.get("target_nationality"):
            row["target_nationality"] = meta["nationality"]

    with open(out_file, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Refreshed {updated} step rows in {out_file} from canonicalized career database.")


def _build_verified_pid_clubs_index(entity_clubs, base_dir=None):
    """Build normalized str(player_id) -> set[club_name] using the shared three-source career club loader."""
    root = base_dir or os.path.dirname(os.path.abspath(__file__))
    pid_clubs = defaultdict(set)

    shared_idx = load_cached_career_club_index(root)
    for pkey, clubs in shared_idx["entity_to_clubs"].items():
        if clubs:
            pid_clubs[pkey].update(clubs)

    for eid, clubs in (entity_clubs or {}).items():
        npid = normalize_entity_id(eid)
        if npid is None:
            continue
        pkey = str(npid)
        for c in clubs or ():
            if not c:
                continue
            pid_clubs[pkey].add(c)
            cleaned = clean_club_name(c)
            if cleaned:
                pid_clubs[pkey].add(cleaned)

    return pid_clubs


def refresh_existing_player_chain_pools(out_file="daily_player_chain_games.csv", base_dir=None):
    """
    Refresh valid_players and valid_player_ids for all existing steps in daily_player_chain_games.csv
    offline using the shared three-source career club index, without altering historical puzzle
    schedules, targets, or step prompts.
    """
    root = base_dir or os.path.dirname(os.path.abspath(__file__))
    pkl_path = os.path.join(root, ".player_career_db.pkl")
    career_db = merge_career_db_with_shared_club_index(
        load_career_db_cached(pkl_path), base_dir=root
    )
    _p_clubs, player_metadata, club_to_entities, entity_name, _entity_clubs = career_db

    fixed_entity_name, _ap_by_exact, _ap_by_norm_nat, _ap_by_norm = (
        _build_canonical_entity_name_map(entity_name, player_metadata=player_metadata)
    )
    ap_valid_ids, ap_nat_by_id = _load_all_players_nationality_map()
    canonical_countries = get_canonical_nationalities(root_dir=root)
    resolver = get_canonical_player_resolver(root_dir=root)

    with open(out_file, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    rows_by_day = defaultdict(list)
    for row in rows:
        rows_by_day[int(row["game_day"])].append(row)

    updated_steps = 0
    total_added = 0

    for day in sorted(rows_by_day.keys()):
        drows = sorted(rows_by_day[day], key=lambda r: int(r["step_number"]))
        prev_entries = None

        for r in drows:
            active_clubs = json.loads(r.get("active_clubs") or "[]")
            norm_active_clubs = [_normalize_step_country_token(c) for c in active_clubs]
            country_constraints = [
                c for c in norm_active_clubs if c in canonical_countries and c != "Monaco"
            ]
            club_constraints = [
                clean_club_name(c) or c
                for c in norm_active_clubs
                if not (c in canonical_countries and c != "Monaco")
            ]

            orig_valid = json.loads(r["valid_players"])
            orig_valid_ids = json.loads(r.get("valid_player_ids") or "[]")
            has_aligned = isinstance(orig_valid_ids, list) and len(orig_valid_ids) == len(
                orig_valid
            )

            # Start with existing aligned entries
            entries_by_pid = {}
            if has_aligned:
                for name, raw_pid in zip(orig_valid, orig_valid_ids):
                    npid = normalize_entity_id(raw_pid)
                    if npid is not None:
                        entries_by_pid[str(npid)] = (name, npid)

            # Intersect club_to_entities across all active_clubs (clubs + country constraints)
            lookup_keys = club_constraints + country_constraints
            if lookup_keys:
                matched_eids = club_to_entities.get(lookup_keys[0], set()).copy()
                for key_c in lookup_keys[1:]:
                    matched_eids &= club_to_entities.get(key_c, set())
                    if not matched_eids:
                        break
            else:
                matched_eids = set()

            for eid in matched_eids:
                neid = normalize_entity_id(eid)
                if neid is None:
                    continue
                pid_key = str(neid)
                if pid_key in entries_by_pid:
                    continue
                if ap_valid_ids and pid_key not in ap_valid_ids:
                    continue
                if country_constraints and pid_key in ap_nat_by_id:
                    if not all(
                        is_entity_allowed_for_country(
                            pid_key, ct, canonical_nationality=ap_nat_by_id[pid_key]
                        )
                        for ct in country_constraints
                    ):
                        continue
                disp = fixed_entity_name.get(eid) or fixed_entity_name.get(neid)
                if not disp:
                    disp = resolver.resolve_name(player_id=neid)
                if not disp:
                    continue
                entries_by_pid[pid_key] = (disp, neid)

            # Enforce strict subset monotonicity relative to previous step
            if prev_entries is not None:
                entries_by_pid = {k: v for k, v in entries_by_pid.items() if k in prev_entries}

            sorted_pairs = sorted(entries_by_pid.values(), key=lambda pair: (pair[0], str(pair[1])))
            new_valid = [pair[0] for pair in sorted_pairs]
            new_valid_ids = [pair[1] for pair in sorted_pairs]
            prev_entries = set(entries_by_pid.keys())

            if new_valid != orig_valid or new_valid_ids != orig_valid_ids:
                updated_steps += 1
                total_added += len(new_valid) - len(orig_valid)
                r["valid_players"] = json.dumps(new_valid, ensure_ascii=False)
                r["valid_player_ids"] = json.dumps(new_valid_ids, ensure_ascii=False)

    out_rows = []
    for day in sorted(rows_by_day.keys()):
        out_rows.extend(sorted(rows_by_day[day], key=lambda r: int(r["step_number"])))

    with open(out_file, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(out_rows)

    print(
        f"Refreshed {updated_steps} step rows in {out_file} "
        f"(delta {total_added:+d} valid player entries) using shared three-source career club index."
    )
    return updated_steps, total_added


def _rebuild_chain_for_target_entity(
    target_eid,
    canon_target,
    canon_nat,
    entity_clubs,
    club_to_entities,
    fixed_entity_name,
    pid_clubs,
    ap_nat_by_id,
    catalog_clubs,
    canonical_countries,
    desired_steps=4,
):
    """Deterministically build a valid monotonic club/country chain from entity_clubs[target_eid]."""
    import itertools

    raw_clubs = set()
    if target_eid in entity_clubs:
        raw_clubs.update(entity_clubs[target_eid])
    if str(target_eid) in entity_clubs:
        raw_clubs.update(entity_clubs[str(target_eid)])
    t_pid_key = str(target_eid)
    t_verified_clubs = pid_clubs.get(t_pid_key, set())

    cand_clubs = []
    seen_c = set()
    for c in sorted(raw_clubs):
        if not c:
            continue
        is_country = c in canonical_countries and c != "Monaco"
        if is_country:
            if canon_nat and c == canon_nat and c not in seen_c:
                cand_clubs.append(c)
                seen_c.add(c)
            continue
        norm_c = clean_club_name(c) or c
        if norm_c in seen_c:
            continue
        if norm_c not in t_verified_clubs:
            continue
        if catalog_clubs and norm_c not in catalog_clubs:
            continue
        if not club_to_entities.get(norm_c):
            continue
        cand_clubs.append(norm_c)
        seen_c.add(norm_c)

    if len(cand_clubs) < 3:
        return None

    step_len = min(desired_steps, len(cand_clubs))
    ap_valid_ids = set(ap_nat_by_id.keys())

    # Precompute valid entity sets per candidate club/country
    club_valid_eids = {}
    for c in cand_clubs:
        is_country = c in canonical_countries and c != "Monaco"
        eids = set()
        for eid in club_to_entities.get(c, set()):
            if eid not in fixed_entity_name:
                continue
            neid = normalize_entity_id(eid)
            if neid is None:
                continue
            pk = str(neid)
            if ap_valid_ids and pk not in ap_valid_ids:
                continue
            if is_country:
                if pk in ap_nat_by_id and not is_entity_allowed_for_country(
                    pk, c, canonical_nationality=ap_nat_by_id[pk]
                ):
                    continue
            else:
                if c not in pid_clubs.get(pk, set()):
                    continue
            eids.add(neid)
        eids.add(target_eid)
        club_valid_eids[c] = eids

    best_chain = None
    best_score = None
    for perm in itertools.permutations(cand_clubs, step_len):
        # Require at least one non-country club and avoid country-only final step narrowing to huge pool
        non_countries = [c for c in perm if not (c in canonical_countries and c != "Monaco")]
        if not non_countries:
            continue
        cur = None
        sizes = []
        for c in perm:
            cur = club_valid_eids[c].copy() if cur is None else (cur & club_valid_eids[c])
            sizes.append(len(cur))
        # Prefer smooth narrowing funnel: wide start, strictly narrowing where possible, final pool >= 1
        final_sz = sizes[-1]
        strict_drops = sum(1 for a, b in zip(sizes, sizes[1:]) if b < a)
        # Ideal final pool 1..25, ideal step 1 >= 50
        final_bonus = 20 if 1 <= final_sz <= 15 else (10 if final_sz <= 40 else -final_sz)
        start_bonus = 15 if sizes[0] >= 80 else (5 if sizes[0] >= 25 else 0)
        # Prefer putting country step first or second rather than last if sizes tie
        country_pos_bonus = 0
        for idx_c, c in enumerate(perm):
            if c in canonical_countries and c != "Monaco" and idx_c <= 1:
                country_pos_bonus += 3
        score = (
            strict_drops * 10 + final_bonus + start_bonus + country_pos_bonus,
            -abs(final_sz - 3),
            sizes[0],
            perm,
        )
        if best_score is None or score > best_score:
            best_score = score
            best_chain = list(perm)

    if not best_chain:
        return None

    # Build step payloads
    steps_out = []
    cum_clubs = []
    cum_constraints = []
    cur_eids = None
    for idx, c in enumerate(best_chain, 1):
        cum_clubs.append(c)
        c_text = f"Played for {c}"
        cum_constraints.append(c_text)
        cur_eids = (
            club_valid_eids[c].copy() if cur_eids is None else (cur_eids & club_valid_eids[c])
        )
        cur_eids.add(target_eid)
        pairs = []
        seen_pk = set()
        for eid in cur_eids:
            pk = str(eid)
            if pk in seen_pk:
                continue
            seen_pk.add(pk)
            disp = canon_target if pk == t_pid_key else fixed_entity_name.get(eid, "")
            if disp:
                pairs.append((disp, eid))
        pairs.sort(key=lambda pair: (pair[0], str(pair[1])))
        steps_out.append(
            {
                "step_number": idx,
                "total_steps": len(best_chain),
                "club": c,
                "new_constraint": c_text,
                "active_clubs": list(cum_clubs),
                "active_constraints": list(cum_constraints),
                "valid_players": [p[0] for p in pairs],
                "valid_player_ids": [p[1] for p in pairs],
            }
        )
    return steps_out


def canonicalize_existing_puzzles(out_file="daily_player_chain_games.csv", preserve_max_day=11):
    """
    Canonicalize existing Player Chain rows offline using .player_career_db.pkl and all_players.json.
    Strictly preserves played launch days (<= preserve_max_day).
    For days > preserve_max_day:
      - Resolves target_player to its exact canonical Name in all_players.json.
      - Rebuilds chains for corrupted target_player_id days from entity_clubs[target_eid].
      - Prunes valid_player_ids entries failing entity-ID club membership for active_clubs.
      - Re-aligns valid_players spellings across steps using fixed per-entity canonical spellings
        so consecutive steps are strictly monotonic (step[i+1] <= step[i]) and target_player is
        present by exact match in every step.
    """
    import sys

    csv.field_size_limit(sys.maxsize)
    _, player_metadata, club_to_entities, entity_name, entity_clubs = build_player_career_database()
    fixed_entity_name, ap_by_exact, ap_by_norm_nat, ap_by_norm = _build_canonical_entity_name_map(
        entity_name, player_metadata=player_metadata
    )
    base_dir = os.path.dirname(os.path.abspath(__file__))
    pid_clubs = _build_verified_pid_clubs_index(entity_clubs, base_dir=base_dir)
    canonical_countries = get_canonical_nationalities(root_dir=base_dir)
    ap_valid_ids, ap_nat_by_id = _load_all_players_nationality_map(base_dir=base_dir)
    catalog_clubs = set()
    clubs_json_path = os.path.join(base_dir, "all_clubs.json")
    if os.path.exists(clubs_json_path):
        try:
            with open(clubs_json_path, encoding="utf-8") as f:
                catalog_clubs = {
                    c["name"].strip()
                    for c in json.load(f)
                    if isinstance(c, dict) and isinstance(c.get("name"), str) and c["name"].strip()
                }
        except Exception:
            catalog_clubs = set()

    with open(out_file, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames
        rows = list(reader)

    rows_by_day = defaultdict(list)
    for row in rows:
        rows_by_day[int(row["game_day"])].append(row)

    updated_steps = 0
    for day in sorted(rows_by_day.keys()):
        if day <= preserve_max_day:
            continue
        drows = sorted(rows_by_day[day], key=lambda r: int(r["step_number"]))
        raw_target = drows[0].get("target_player", "")
        raw_nat = drows[0].get("target_nationality", "")
        canon_target = _resolve_canonical_target_name(
            raw_target, raw_nat, ap_by_exact, ap_by_norm_nat, ap_by_norm
        )
        canon_nat = normalize_nationality(raw_nat)
        target_norm = normalize_player_name(canon_target)
        raw_target_pid = normalize_entity_id(drows[0].get("target_player_id"))
        target_pid_key = str(raw_target_pid) if raw_target_pid is not None else ""

        # Check whether target_player_id satisfies all non-country club steps in this chain,
        # OR whether two steps resolve to the same canonical club (e.g. Forest + Nott'm Forest).
        # If either is true, rebuild the chain cleanly from entity_clubs[target_eid].
        if raw_target_pid is not None:
            t_clubs = pid_clubs.get(target_pid_key, set())
            all_day_club_steps = []
            seen_step_canons = set()
            has_duplicate_canonical_club = False
            for r in drows:
                raw_step_club = (r.get("club") or "").strip()
                nc_step = _normalize_step_country_token(raw_step_club)
                if nc_step and not (nc_step in canonical_countries and nc_step != "Monaco"):
                    canon_step = clean_club_name(nc_step) or nc_step
                    if canon_step in seen_step_canons:
                        has_duplicate_canonical_club = True
                    seen_step_canons.add(canon_step)
                for c in json.loads(r.get("active_clubs") or "[]"):
                    nc = _normalize_step_country_token(c)
                    if not (nc in canonical_countries and nc != "Monaco"):
                        all_day_club_steps.append(clean_club_name(nc) or nc)
            target_missing = [c for c in all_day_club_steps if c not in t_clubs]
            if target_missing or has_duplicate_canonical_club:
                rebuilt = _rebuild_chain_for_target_entity(
                    raw_target_pid,
                    canon_target,
                    canon_nat,
                    entity_clubs,
                    club_to_entities,
                    fixed_entity_name,
                    pid_clubs,
                    ap_nat_by_id,
                    catalog_clubs,
                    canonical_countries,
                    desired_steps=len(drows),
                )
                if rebuilt:
                    reason = (
                        "duplicate canonical club"
                        if has_duplicate_canonical_club and not target_missing
                        else f"missing {sorted(set(target_missing))}"
                    )
                    print(
                        f"  Day {day} ({canon_target}, player_id={raw_target_pid}): "
                        f"rebuilt chain ({reason}) -> {[s['club'] for s in rebuilt]}"
                    )
                    template = dict(drows[0])
                    new_drows = []
                    for st in rebuilt:
                        nr = dict(template)
                        nr["game_day"] = str(day)
                        nr["target_player"] = canon_target
                        nr["target_player_id"] = target_pid_key
                        if canon_nat:
                            nr["target_nationality"] = canon_nat
                        nr["total_steps"] = str(st["total_steps"])
                        nr["step_number"] = str(st["step_number"])
                        nr["club"] = st["club"]
                        nr["new_constraint"] = st["new_constraint"]
                        nr["active_clubs"] = json.dumps(st["active_clubs"], ensure_ascii=False)
                        nr["active_constraints"] = json.dumps(
                            st["active_constraints"], ensure_ascii=False
                        )
                        nr["valid_players"] = json.dumps(st["valid_players"], ensure_ascii=False)
                        nr["valid_player_ids"] = json.dumps(
                            st["valid_player_ids"], ensure_ascii=False
                        )
                        new_drows.append(nr)
                    rows_by_day[day] = new_drows
                    updated_steps += len(new_drows)
                    continue

        # Build a single stable spelling map across all steps of this day:
        # prefer fixed_entity_name by player_id when aligned IDs exist, or the final/most-specific
        # step's spelling for normalized names without IDs, and always pin target_player to canon_target.
        day_norm_to_spelling = {}
        day_pid_to_spelling = {}
        # First pass: inspect from last step to first step so surviving entities dictate stable spelling
        for r in reversed(drows):
            step_names = json.loads(r["valid_players"])
            step_ids = json.loads(r.get("valid_player_ids") or "[]")
            has_aligned = isinstance(step_ids, list) and len(step_ids) == len(step_names)
            for idx, name in enumerate(step_names):
                clean = strip_invisible_chars(name)
                if not clean:
                    continue
                nk = normalize_player_name(clean)
                if not nk:
                    continue
                pid = normalize_entity_id(step_ids[idx]) if has_aligned else None
                if pid is not None:
                    pk = str(pid)
                    if target_pid_key and pk == target_pid_key:
                        day_pid_to_spelling[pk] = canon_target
                    elif pk not in day_pid_to_spelling:
                        if pid in fixed_entity_name:
                            day_pid_to_spelling[pk] = fixed_entity_name[pid]
                        elif clean in ap_by_exact:
                            day_pid_to_spelling[pk] = clean
                        elif nk in ap_by_norm:
                            day_pid_to_spelling[pk] = ap_by_norm[nk][0]
                        else:
                            day_pid_to_spelling[pk] = clean
                if nk == target_norm:
                    day_norm_to_spelling[nk] = canon_target
                elif nk not in day_norm_to_spelling:
                    if clean in ap_by_exact:
                        day_norm_to_spelling[nk] = clean
                    elif nk in ap_by_norm:
                        day_norm_to_spelling[nk] = ap_by_norm[nk][0]
                    else:
                        day_norm_to_spelling[nk] = clean

        if target_norm:
            day_norm_to_spelling[target_norm] = canon_target
        if target_pid_key:
            day_pid_to_spelling[target_pid_key] = canon_target

        # Second pass: rewrite each step deduplicating by player_id (when aligned IDs exist),
        # pruning valid_player_ids failing entity-ID club membership for active_clubs,
        # normalizing country & club tokens in club/active_clubs/new_constraint/active_constraints,
        # and enforcing strict subset monotonicity across consecutive steps.
        def _canonicalize_step_token(tok):
            t = _normalize_step_country_token(tok)
            if not t:
                return t
            if t in canonical_countries and t != "Monaco":
                return t
            return clean_club_name(t) or t

        def _canonicalize_constraint_text(label):
            if not isinstance(label, str):
                return label
            prefix = "Played for "
            if label.startswith(prefix):
                return prefix + _canonicalize_step_token(label[len(prefix) :])
            return _canonicalize_step_token(label)

        prev_keys = None
        day_had_club_rename = False
        for r in drows:
            orig_club = r.get("club", "")
            norm_club = _canonicalize_step_token(orig_club)
            orig_new_c = r.get("new_constraint", "")
            norm_new_c = _canonicalize_constraint_text(orig_new_c)
            orig_active_clubs = json.loads(r.get("active_clubs") or "[]")
            norm_active_clubs = [_canonicalize_step_token(c) for c in orig_active_clubs]
            orig_active_constraints = json.loads(r.get("active_constraints") or "[]")
            norm_active_constraints = [
                _canonicalize_constraint_text(c) for c in orig_active_constraints
            ]
            if norm_club != orig_club or norm_active_clubs != orig_active_clubs:
                day_had_club_rename = True
            step_club_constraints = [
                clean_club_name(c) or c
                for c in norm_active_clubs
                if not (c in canonical_countries and c != "Monaco")
            ]

            orig_valid = json.loads(r["valid_players"])
            orig_valid_ids = json.loads(r.get("valid_player_ids") or "[]")
            has_aligned = isinstance(orig_valid_ids, list) and len(orig_valid_ids) == len(
                orig_valid
            )
            mapped_entries = {}
            if day_had_club_rename and norm_active_clubs:
                # Recompute valid pool from rebuilt canonical club_to_entities so players from
                # previously split club tokens are not dropped.
                pool_eids = None
                for ac in norm_active_clubs:
                    c_set = club_to_entities.get(ac, set())
                    pool_eids = set(c_set) if pool_eids is None else (pool_eids & c_set)
                pool_eids = pool_eids or set()
                for eid in pool_eids:
                    if not isinstance(eid, int):
                        continue
                    pk = str(eid)
                    if pk not in ap_valid_ids:
                        continue
                    disp = fixed_entity_name.get(eid) or day_pid_to_spelling.get(pk)
                    if not disp:
                        continue
                    # Enforce country constraints when active_clubs includes a national team
                    p_nat = ap_nat_by_id.get(pk, "")
                    if any(
                        (ac in canonical_countries and ac != "Monaco")
                        and not is_entity_allowed_for_country(pk, ac, canonical_nationality=p_nat)
                        for ac in norm_active_clubs
                    ):
                        continue
                    mapped_entries[("id", pk)] = (disp, eid)
                has_aligned = True
            else:
                for idx, name in enumerate(orig_valid):
                    clean = strip_invisible_chars(name)
                    nk = normalize_player_name(clean)
                    pid = normalize_entity_id(orig_valid_ids[idx]) if has_aligned else None
                    if pid is not None:
                        pk = str(pid)
                        if step_club_constraints and pk != target_pid_key:
                            e_clubs = pid_clubs.get(pk, set())
                            if any(c not in e_clubs for c in step_club_constraints):
                                continue
                        disp = day_pid_to_spelling.get(
                            pk, day_norm_to_spelling.get(nk, clean) if nk else clean
                        )
                        if disp:
                            mapped_entries[("id", pk)] = (disp, pid)
                    else:
                        disp = day_norm_to_spelling.get(nk, clean) if nk else clean
                        if disp:
                            mapped_entries[("name", nk or disp)] = (disp, None)

            if canon_target:
                if has_aligned and raw_target_pid is not None:
                    mapped_entries[("id", target_pid_key)] = (canon_target, raw_target_pid)
                elif not has_aligned:
                    mapped_entries[("name", target_norm or canon_target)] = (canon_target, None)

            if prev_keys is not None:
                mapped_entries = {k: v for k, v in mapped_entries.items() if k in prev_keys}
                if canon_target:
                    if has_aligned and raw_target_pid is not None:
                        mapped_entries[("id", target_pid_key)] = (canon_target, raw_target_pid)
                    elif not has_aligned:
                        mapped_entries[("name", target_norm or canon_target)] = (
                            canon_target,
                            None,
                        )

            if has_aligned:
                sorted_pairs = sorted(
                    mapped_entries.values(), key=lambda pair: (pair[0], str(pair[1]))
                )
                new_valid = [pair[0] for pair in sorted_pairs]
                new_valid_ids = [pair[1] for pair in sorted_pairs]
            else:
                sorted_pairs = sorted(mapped_entries.values(), key=lambda pair: pair[0])
                new_valid = [pair[0] for pair in sorted_pairs]
                new_valid_ids = None
            prev_keys = set(mapped_entries.keys())

            if (
                r["target_player"] != canon_target
                or (canon_nat and r.get("target_nationality") != canon_nat)
                or orig_club != norm_club
                or orig_new_c != norm_new_c
                or orig_active_clubs != norm_active_clubs
                or orig_active_constraints != norm_active_constraints
                or new_valid != orig_valid
                or (new_valid_ids is not None and new_valid_ids != orig_valid_ids)
            ):
                updated_steps += 1
            r["target_player"] = canon_target
            if canon_nat:
                r["target_nationality"] = canon_nat
            if "club" in r:
                r["club"] = norm_club
            if "new_constraint" in r:
                r["new_constraint"] = norm_new_c
            if "active_clubs" in r:
                r["active_clubs"] = json.dumps(norm_active_clubs, ensure_ascii=False)
            if "active_constraints" in r:
                r["active_constraints"] = json.dumps(norm_active_constraints, ensure_ascii=False)
            r["valid_players"] = json.dumps(new_valid, ensure_ascii=False)
            if new_valid_ids is not None:
                r["valid_player_ids"] = json.dumps(new_valid_ids, ensure_ascii=False)

    out_rows = []
    for day in sorted(rows_by_day.keys()):
        out_rows.extend(sorted(rows_by_day[day], key=lambda r: int(r["step_number"])))

    with open(out_file, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(out_rows)
    from scripts.player_id_backfill import backfill_player_chain_csv_player_ids

    backfill_player_chain_csv_player_ids(out_file)
    print(
        f"Canonicalized {updated_steps} step rows in {out_file} (preserved Days 1..{preserve_max_day})."
    )
    return out_rows


def main():
    parser = argparse.ArgumentParser(description="Build or append-expand Player Chain dataset")
    parser.add_argument(
        "--refresh-metadata",
        action="store_true",
        help="Rebuild .player_career_db.pkl metadata from canonicalized all_players.json and refresh daily_player_chain_games.csv",
    )
    parser.add_argument(
        "--refresh-pools",
        action="store_true",
        help="Refresh valid_players/valid_player_ids in daily_player_chain_games.csv offline using the shared three-source career club index",
    )
    parser.add_argument(
        "--canonicalize-existing",
        action="store_true",
        help="Canonicalize target_player and enforce monotonic fixed-spelling valid_players in daily_player_chain_games.csv",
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
    args = parser.parse_args()

    if args.refresh_pools:
        refresh_existing_player_chain_pools("daily_player_chain_games.csv")
        return

    if args.canonicalize_existing:
        canonicalize_existing_puzzles("daily_player_chain_games.csv", preserve_max_day=11)
        return

    if args.refresh_metadata:
        refresh_existing_player_chain_metadata("daily_player_chain_games.csv")
        from scripts.player_id_backfill import backfill_player_chain_csv_player_ids

        backfill_player_chain_csv_player_ids("daily_player_chain_games.csv")
        return

    p_clubs, player_metadata, club_to_entities, entity_name, entity_clubs = (
        build_player_career_database()
    )
    out_file = "daily_player_chain_games.csv"
    fieldnames = [
        "game_day",
        "target_player",
        "target_nationality",
        "target_position",
        "total_steps",
        "step_number",
        "new_constraint",
        "club",
        "active_constraints",
        "active_clubs",
        "valid_players",
        "valid_player_ids",
    ]

    raw_prefix, existing_cols, existing_max_day, used_targets_norm = _read_existing_chain_prefix(
        out_file, preserve_max_day=args.preserve_days
    )
    if existing_max_day > 0 and args.target_days > existing_max_day:
        new_rows = generate_append_puzzles(
            p_clubs,
            player_metadata,
            club_to_entities,
            entity_name,
            start_day=existing_max_day + 1,
            target_total_puzzles=args.target_days,
            used_targets_norm=used_targets_norm,
            entity_clubs=entity_clubs,
        )
        with open(out_file, "w", encoding="utf-8", newline="") as f:
            f.write(raw_prefix)
            writer = csv.DictWriter(
                f, fieldnames=existing_cols or fieldnames, extrasaction="ignore"
            )
            writer.writerows(new_rows)
        from scripts.player_id_backfill import backfill_player_chain_csv_player_ids

        backfill_player_chain_csv_player_ids(out_file)
        print(
            f"Saved append-expanded dataset ({args.target_days} days, preserved 1..{existing_max_day}) to {out_file}."
        )
        return

    puzzle_rows = generate_puzzles(
        p_clubs,
        player_metadata,
        club_to_entities,
        entity_name,
        total_puzzles=args.target_days,
        entity_clubs=entity_clubs,
    )
    with open(out_file, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(puzzle_rows)
    from scripts.player_id_backfill import backfill_player_chain_csv_player_ids

    backfill_player_chain_csv_player_ids(out_file)

    print(f"Saved dataset to {out_file}.")


if __name__ == "__main__":
    main()

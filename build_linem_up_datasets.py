#!/usr/bin/env python3
"""
build_linem_up_datasets.py — Dataset Generator for "Lin'em Up"
=============================================================
Generates curated daily challenges for the 'Lin'em Up' game mode in Playmaker.
Each daily challenge presents an iconic historic football match (UCL Finals,
El Clásicos, title deciders, legendary comebacks) with 100% complete 11 vs 11
starting lineups (22 starters).

Challenge mechanics:
- 8 starters per club are revealed (including the Goalkeeper, who is ALWAYS visible).
- 3 starters per club are hidden / missing (1 DEF, 1 MID, 1 FWD with highest recognizability).
- Total missing players to guess: exactly 6 (3 Home + 3 Away).
- All players resolve to autocomplete catalog (footy-players.js / all_players.json).

Outputs:
  - daily_linem_up_games.csv
  - data/daily_linem_up_games.json
"""

import os
import csv
import json
import argparse
from datetime import date
from collections import defaultdict

try:
    import pandas as pd
except ImportError:
    pd = None

from scripts.alias_utils import (
    build_normalized_club_alias_map,
    filter_and_canonicalize_players,
    get_canonical_player_resolver,
    get_club_alias_map,
    load_aliases_config,
    normalize_nfd_text as normalize_str,
    normalize_search_text,
    normalize_text,
)
from scripts.csv_prefix_utils import read_existing_csv_prefix_df
from scripts.kaggle_cache import resolve_or_download_kaggle_dataset
from scripts.nationality_utils import normalize_nationality, get_flag_emoji
from scripts.transfermarkt_club_aliases import (
    TRANSFERMARKT_COMMON_CLUB_ALIASES,
    strip_club_affixes,
)


def resolve_kaggle_dir(allow_download=True):
    return resolve_or_download_kaggle_dataset(
        "davidcariboo/player-scores",
        default_version="679",
        allow_download=allow_download,
    )


KAGGLE_DIR = resolve_kaggle_dir(allow_download=False)
BASE_DIR = os.path.abspath(os.path.dirname(__file__))
BADGES_DIR = os.path.join(BASE_DIR, "assets", "badges")

# Positional zone mappings
DEF_POSITIONS = {"Centre-Back", "Left-Back", "Right-Back", "Defender", "Sweeper"}
MID_POSITIONS = {
    "Defensive Midfield",
    "Central Midfield",
    "Attacking Midfield",
    "Left Midfield",
    "Right Midfield",
    "Midfield",
    "midfield",
}
FWD_POSITIONS = {"Centre-Forward", "Second Striker", "Left Winger", "Right Winger", "Attack"}


def get_flag(country):
    return get_flag_emoji(country)


def categorize_position(pos):
    if pos == "Goalkeeper":
        return "GK"
    if pos in DEF_POSITIONS:
        return "DEF"
    if pos in MID_POSITIONS:
        return "MID"
    if pos in FWD_POSITIONS:
        return "FWD"
    return "MID"


CLUB_BADGE_MAP = {
    "AC Milan": "assets/badges/ac_milan.png",
    "AS Monaco": "assets/badges/monaco.png",
    "Ajax Amsterdam": "assets/badges/ajax.png",
    "Arsenal FC": "assets/badges/arsenal.png",
    "Associazione Sportiva Roma": "assets/badges/roma.png",
    "Roma": "assets/badges/roma.png",
    "Lazio": "assets/badges/lazio.png",
    "Atlético de Madrid": "assets/badges/atletico_madrid.png",
    "Bayern Munich": "assets/badges/bayern_munich.png",
    "Borussia Dortmund": "assets/badges/borussia_dortmund.png",
    "Borussia Mönchengladbach": "assets/badges/m_nchengladbach.png",
    "Chelsea FC": "assets/badges/chelsea.png",
    "FC Barcelona": "assets/badges/barcelona.png",
    "Inter Milan": "assets/badges/inter_milan.png",
    "Juventus FC": "assets/badges/juventus.png",
    "Leicester City": "assets/badges/leicester_city.png",
    "Liverpool FC": "assets/badges/liverpool.png",
    "Manchester City": "assets/badges/manchester_city.png",
    "Manchester United": "assets/badges/manchester_united.png",
    "Paris Saint-Germain": "assets/badges/paris_saint_germain.png",
    "Real Madrid": "assets/badges/real_madrid.png",
    "Stade Brestois 29": "assets/badges/brest.png",
    "Tottenham Hotspur": "assets/badges/tottenham.png",
}

# Explicit allowlist of Lin'em Up clubs that currently have no PNG crest in assets/badges/.
# Any club outside this set must resolve to a real badge PNG if a matching asset exists on disk.
ALLOWED_MYSTERY_BADGE_CLUBS: frozenset[str] = frozenset(
    {
        "Mainz 05",
        "Montpellier HSC",
        "Köln",
        "Holstein Kiel",
        "R. Strasbourg",
        "Bochum",
    }
)


def _club_badge_slug(name: str) -> str:
    """Return an ASCII-folded underscore slug for badge filename matching."""
    if not isinstance(name, str) or not name.strip():
        return ""
    folded = normalize_text(
        name,
        strip_invisible=True,
        unicode_form="NFKD",
        ascii_only=True,
        lowercase=True,
        punctuation_mode="non_alnum",
        collapse_whitespace=True,
    )
    return folded.replace(" ", "_").strip("_")


def _canonicalize_badge_club_name(club_name: str) -> str:
    raw = str(club_name or "").strip()
    if not raw:
        return ""
    if raw in TRANSFERMARKT_COMMON_CLUB_ALIASES:
        return TRANSFERMARKT_COMMON_CLUB_ALIASES[raw]
    stripped = strip_club_affixes(raw)
    if stripped in TRANSFERMARKT_COMMON_CLUB_ALIASES:
        return TRANSFERMARKT_COMMON_CLUB_ALIASES[stripped]
    return stripped or raw


def resolve_club_badge(club_name, existing_badges):
    raw = str(club_name or "").strip()
    if not raw:
        return "assets/badges/mystery_origin.png"

    if raw in CLUB_BADGE_MAP:
        return CLUB_BADGE_MAP[raw]

    canonical = _canonicalize_badge_club_name(raw)
    if canonical in CLUB_BADGE_MAP:
        return CLUB_BADGE_MAP[canonical]

    existing_set = set(existing_badges)
    candidate_names = [canonical, strip_club_affixes(canonical), strip_club_affixes(raw), raw]
    slugs: list[str] = []
    for name in candidate_names:
        slug = _club_badge_slug(name)
        if slug and slug not in slugs:
            slugs.append(slug)

    # 1. Exact ASCII-folded slug match
    for slug in slugs:
        cand = f"{slug}.png"
        if cand in existing_set:
            return f"assets/badges/{cand}"

    # 2. Safe token-boundary match (never match mystery_origin, youth badges, or short substrings)
    sorted_badges = sorted(existing_set)
    for slug in slugs:
        if len(slug) < 4:
            continue
        padded_slug = f"_{slug}_"
        for b in sorted_badges:
            if b == "mystery_origin.png" or not b.endswith(".png"):
                continue
            base = b[:-4]
            if not base or len(base) < 4 or base.endswith("_jugend"):
                continue
            padded_base = f"_{base}_"
            if padded_base in padded_slug or padded_slug in padded_base:
                return f"assets/badges/{b}"

    return "assets/badges/mystery_origin.png"


def calculate_age(dob_str, match_date_str):
    try:
        dob = date.fromisoformat(str(dob_str)[:10])
        mdate = date.fromisoformat(str(match_date_str)[:10])
        age = mdate.year - dob.year - ((mdate.month, mdate.day) < (dob.month, dob.day))
        return age
    except Exception:
        return None


def build_player_catalog():
    players_csv_path = os.path.join(KAGGLE_DIR, "players.csv")
    all_players_path = os.path.join(BASE_DIR, "all_players.json")

    players_df = pd.read_csv(players_csv_path, on_bad_lines="skip", low_memory=False)
    player_meta = players_df.set_index("player_id")[
        [
            "name",
            "country_of_citizenship",
            "date_of_birth",
            "position",
            "sub_position",
            "market_value_in_eur",
            "highest_market_value_in_eur",
        ]
    ].to_dict(orient="index")

    ap_lookup = {}
    if os.path.exists(all_players_path):
        with open(all_players_path, encoding="utf-8") as f:
            raw_players = json.load(f)
        all_players = filter_and_canonicalize_players(raw_players, load_aliases_config())
        for p in all_players:
            keys = [normalize_str(p.get("Name", ""))] + [
                normalize_str(a) for a in p.get("Aliases", [])
            ]
            for key in keys:
                if not key:
                    continue
                prev = ap_lookup.get(key)
                if prev is None:
                    ap_lookup[key] = p
                else:
                    # Prefer entry with non-empty Nationality and higher MarketValue
                    prev_has_nat = bool(prev.get("Nationality"))
                    cur_has_nat = bool(p.get("Nationality"))
                    if cur_has_nat and not prev_has_nat:
                        ap_lookup[key] = p
                    elif cur_has_nat == prev_has_nat and (p.get("MarketValue", 0) or 0) > (
                        prev.get("MarketValue", 0) or 0
                    ):
                        ap_lookup[key] = p

    return player_meta, ap_lookup


def select_lineup_with_missing(club_starters, player_meta, ap_lookup, match_date, resolver=None):
    if resolver is None:
        resolver = get_canonical_player_resolver(root_dir=BASE_DIR)
    enriched = []
    for _, p in club_starters.iterrows():
        pid = int(p["player_id"])
        pm = player_meta.get(pid, {})
        pname = p["player_name"]
        norm_name = normalize_str(pname)
        ap = resolver.get_record_by_id(pid) or ap_lookup.get(norm_name, {})
        if not ap and pm.get("name"):
            ap = ap_lookup.get(normalize_str(pm.get("name", "")), {})

        raw_nat = pm.get("country_of_citizenship")
        if pd.isna(raw_nat) or not str(raw_nat).strip():
            raw_nat = ap.get("Nationality") or ""
        nat = normalize_nationality(str(raw_nat)) if not pd.isna(raw_nat) else ""
        if not nat:
            nat = "Unknown"
        nat = str(nat).strip()
        dob = pm.get("date_of_birth")
        age = calculate_age(dob, match_date)

        mv = _parse_positive_market_value(pm.get("highest_market_value_in_eur"))
        if mv is None:
            mv = _parse_positive_market_value(pm.get("market_value_in_eur"))
        if mv is None:
            mv = _parse_positive_market_value(ap.get("MarketValue"))

        zone = categorize_position(p["position"])

        # Use verified autocomplete name resolved by player_id first when available
        ac_name = resolver.resolve_name(
            player_id=pid,
            name=ap.get("Name", pname) if ap else pname,
        )

        enriched.append(
            {
                "player_id": pid,
                "player_name": pname,
                "autocomplete_name": ac_name,
                "number": int(p["number"]) if pd.notna(p["number"]) else None,
                "position": p["position"],
                "zone": zone,
                "team_captain": int(p["team_captain"]),
                "nationality": nat,
                "flag": get_flag(nat),
                "age_at_match": age,
                "market_value": mv,
                "in_autocomplete": bool(ap),
            }
        )

    # Positional Rule: Goalkeeper (GK) is NEVER hidden.
    # Hide 1 DEF, 1 MID, 1 FWD with highest verified positive peak market value among players resolved in all_players.json
    def_players = sorted(
        [
            p
            for p in enriched
            if p["zone"] == "DEF"
            and p["in_autocomplete"]
            and _parse_positive_market_value(p["market_value"]) is not None
        ],
        key=lambda x: x["market_value"],
        reverse=True,
    )
    mid_players = sorted(
        [
            p
            for p in enriched
            if p["zone"] == "MID"
            and p["in_autocomplete"]
            and _parse_positive_market_value(p["market_value"]) is not None
        ],
        key=lambda x: x["market_value"],
        reverse=True,
    )
    fwd_players = sorted(
        [
            p
            for p in enriched
            if p["zone"] == "FWD"
            and p["in_autocomplete"]
            and _parse_positive_market_value(p["market_value"]) is not None
        ],
        key=lambda x: x["market_value"],
        reverse=True,
    )

    missing_ids = []
    if def_players:
        missing_ids.append(def_players[0]["player_id"])
    if mid_players:
        missing_ids.append(mid_players[0]["player_id"])
    if fwd_players:
        missing_ids.append(fwd_players[0]["player_id"])

    # Safeguard: if a non-standard formation lacks DEF/MID/FWD, fill up to 3 autocomplete-resolved valued outfielders
    if len(missing_ids) < 3:
        outfield_pool = sorted(
            [
                p
                for p in enriched
                if p["player_id"] not in missing_ids
                and p["zone"] != "GK"
                and p["in_autocomplete"]
                and _parse_positive_market_value(p["market_value"]) is not None
            ],
            key=lambda x: x["market_value"],
            reverse=True,
        )
        for cand in outfield_pool:
            missing_ids.append(cand["player_id"])
            if len(missing_ids) == 3:
                break

    if len(missing_ids) < 3:
        return None

    for p in enriched:
        p["is_hidden"] = p["player_id"] in missing_ids

    return enriched


# Curated list of iconic matches across Champions League, Premier League, La Liga, Serie A, FA Cup
CURATED_ICONIC_MATCHES = [
    # UCL Finals (2014 - 2024)
    2456475,  # Day 1: 2014 UCL Final — Real Madrid 4-1 Atlético de Madrid (La Décima)
    2567502,  # Day 2: 2015 UCL Final — Juventus 1-3 FC Barcelona (MSN Treble)
    2690027,  # Day 3: 2016 UCL Final — Real Madrid 1-1 (6-4p) Atlético de Madrid (San Siro)
    2853591,  # Day 4: 2017 UCL Final — Juventus 1-4 Real Madrid (Cardiff Masterclass)
    3038747,  # Day 5: 2018 UCL Final — Real Madrid 3-1 Liverpool FC (Bale Overhead Kick)
    3183105,  # Day 6: 2019 UCL Final — Tottenham Hotspur 0-2 Liverpool FC (Madrid)
    3421017,  # Day 7: 2020 UCL Final — Paris Saint-Germain 0-1 Bayern Munich (Lisbon)
    3562547,  # Day 8: 2021 UCL Final — Manchester City 0-1 Chelsea FC (Porto)
    3812391,  # Day 9: 2022 UCL Final — Liverpool FC 0-1 Real Madrid (Paris)
    4077814,  # Day 10: 2023 UCL Final — Manchester City 1-0 Inter Milan (Istanbul Treble)
    4343512,  # Day 11: 2024 UCL Final — Borussia Dortmund 0-2 Real Madrid (Wembley 15th)
    # Champions League Legendary Knockouts & Comebacks
    2805651,  # Day 12: 2017 UCL R16 — FC Barcelona 6-1 Paris Saint-Germain (The Remontada)
    3177025,  # Day 13: 2019 UCL SF — Liverpool FC 4-0 FC Barcelona (Corner taken quickly)
    3177024,  # Day 14: 2019 UCL SF — Ajax Amsterdam 2-3 Tottenham Hotspur (Lucas Moura 96')
    3018933,  # Day 15: 2018 UCL QF — AS Roma 3-0 FC Barcelona (Greek God in Rome)
    3414688,  # Day 16: 2020 UCL QF — FC Barcelona 2-8 Bayern Munich (Lisbon Demolition)
    3796968,  # Day 17: 2022 UCL SF — Real Madrid 3-1 Manchester City (Rodrygo 90+1, 90+2)
    3714229,  # Day 18: 2022 UCL R16 — Real Madrid 3-1 Paris Saint-Germain (Benzema 17-min hat-trick)
    3167766,  # Day 19: 2019 UCL QF — Manchester City 4-3 Tottenham Hotspur (VAR Thriller)
    3773448,  # Day 20: 2022 UCL QF — Real Madrid 2-3 Chelsea FC (Modrić Trivela Assist)
    4060797,  # Day 21: 2023 UCL SF — Manchester City 4-0 Real Madrid (Etihad Demolition)
    2560716,  # Day 22: 2015 UCL SF — FC Barcelona 3-0 Bayern Munich (Messi Drops Boateng)
    2452862,  # Day 23: 2014 UCL SF — Real Madrid 1-0 Bayern Munich (Benzema Winner)
    2452864,  # Day 24: 2014 UCL SF — Bayern Munich 0-4 Real Madrid (Ronaldo & Ramos Braces)
    3135808,  # Day 25: 2019 UCL R16 — Paris Saint-Germain 1-3 Manchester United (Rashford 94' Pen)
    3135812,  # Day 26: 2019 UCL R16 — Real Madrid 1-4 Ajax Amsterdam (Tadić Masterclass)
    2805637,  # Day 27: 2017 UCL R16 — Manchester City 5-3 AS Monaco (Aguero & Falcao Thriller)
    2805645,  # Day 28: 2017 UCL R16 — AS Monaco 3-1 Manchester City (Mbappé Emergence)
    # Legendary El Clásicos
    2719034,  # Day 29: 2017 La Liga — Real Madrid 2-3 FC Barcelona (Messi 92' Shirt Celebration)
    2594583,  # Day 30: 2015 La Liga — Real Madrid 0-4 FC Barcelona (Iniesta Standing Ovation)
    3079431,  # Day 31: 2018 La Liga — FC Barcelona 5-1 Real Madrid (Suárez Hat-trick)
    2341314,  # Day 32: 2014 La Liga — Real Madrid 3-4 FC Barcelona (Messi Hat-trick Classic)
    3610564,  # Day 33: 2022 La Liga — Real Madrid 0-4 FC Barcelona (Aubameyang Masterclass)
    # Premier League & FA Cup Blockbusters
    3838015,  # Day 34: 2022 Premier League — Manchester City 6-3 Manchester United (Haaland & Foden)
    3838735,  # Day 35: 2023 Premier League — Liverpool FC 7-0 Manchester United (Anfield Rout)
    2872339,  # Day 36: 2018 Premier League — Liverpool FC 4-3 Manchester City (Ending Unbeaten Run)
    3050363,  # Day 37: 2019 Premier League — Manchester City 2-1 Liverpool FC (11mm Goal-line Clearance)
    3592048,  # Day 38: 2021 Premier League — Manchester United 0-5 Liverpool FC (Salah Hat-trick)
    2578262,  # Day 39: 2016 Premier League — Chelsea FC 2-2 Tottenham Hotspur (Battle of the Bridge)
    2486516,  # Day 40: 2014 Premier League — Leicester City 5-3 Manchester United (Vardy Party)
    3838781,  # Day 41: 2023 Premier League — Arsenal FC 3-2 Manchester United (Nketiah 90' Winner)
    3838651,  # Day 42: 2023 Premier League — Manchester City 4-1 Arsenal FC (Title Decider)
    2849627,  # Day 43: 2017 FA Cup Final — Arsenal FC 2-1 Chelsea FC (Ramsey Winner)
    4064735,  # Day 44: 2023 FA Cup Final — Manchester City 2-1 Manchester United (Gündoğan 12s Volley)
    # Continental Derbies & Showdowns
    3058666,  # Day 45: 2019 Bundesliga — Bayern Munich 5-0 Borussia Dortmund (Der Klassiker Demolition)
    3229392,  # Day 46: 2020 Serie A — Inter Milan 4-2 AC Milan (Madonnina Comeback from 0-2)
    # UEFA Europa League Finals (EL)
    4343513,  # 2024 UEL Final — Atalanta 3-0 Bayer Leverkusen (Lookman Hat-trick)
    4077815,  # 2023 UEL Final — Sevilla 1-1 (4-1p) Roma (Budapest)
    3812392,  # 2022 UEL Final — Eintracht Frankfurt 1-1 (5-4p) Rangers (Seville)
    3562548,  # 2021 UEL Final — Villarreal 1-1 (11-10p) Manchester United (Gdansk)
    3421018,  # 2020 UEL Final — Sevilla 3-2 Inter Milan (Cologne)
    3183106,  # 2019 UEL Final — Chelsea 4-1 Arsenal (Baku)
]

TARGET_TOTAL_MATCHES = 360
ALGORITHMIC_COMPETITIONS = {"CL", "EL", "GB1", "ES1", "IT1", "L1", "FR1"}
COMP_MIN_QUOTAS = {
    "FR1": 18,
    "IT1": 22,
    "L1": 22,
    "GB1": 26,
    "ES1": 26,
    "EL": 20,
    "CL": 45,
}
RECENT_SEASONS = (2024, 2025)
RECENT_SEASON_MIN_QUOTA = 20  # minimum matches per recent season (2024/25 and 2025/26)


_LINEM_UP_CLUB_ALIAS_CACHE: dict[str, object] = {
    "cfg_id": None,
    "alias_map": {},
    "norm_alias_map": {},
}


def _normalize_linem_up_club_name(club_name: str) -> str:
    """Normalize raw Transfermarkt legal club names via data/aliases_config.json before persisting Lin'em Up match records."""
    raw = str(club_name or "").strip()
    if not raw:
        return ""
    cfg = load_aliases_config()
    cfg_id = id(cfg)
    if _LINEM_UP_CLUB_ALIAS_CACHE["cfg_id"] != cfg_id:
        alias_map = get_club_alias_map(cfg)
        _LINEM_UP_CLUB_ALIAS_CACHE["cfg_id"] = cfg_id
        _LINEM_UP_CLUB_ALIAS_CACHE["alias_map"] = alias_map
        _LINEM_UP_CLUB_ALIAS_CACHE["norm_alias_map"] = build_normalized_club_alias_map(alias_map)
    alias_map = _LINEM_UP_CLUB_ALIAS_CACHE["alias_map"]
    norm_alias_map = _LINEM_UP_CLUB_ALIAS_CACHE["norm_alias_map"]
    if raw in alias_map:
        return alias_map[raw]
    norm = normalize_search_text(raw)
    if norm and norm in norm_alias_map:
        return norm_alias_map[norm]
    if raw in TRANSFERMARKT_COMMON_CLUB_ALIASES:
        aliased = TRANSFERMARKT_COMMON_CLUB_ALIASES[raw]
        return (
            alias_map.get(aliased) or norm_alias_map.get(normalize_search_text(aliased)) or aliased
        )
    return raw


def _parse_positive_market_value(val):
    if val is None or isinstance(val, bool):
        return None
    if pd is not None and pd.isna(val):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if num != num or num <= 0:
        return None
    return num


def _is_present(val) -> bool:
    if pd is not None:
        return bool(pd.notna(val))
    return val is not None and val == val


def build_match_record(day_idx, g, home_enriched, away_enriched, comp_map, existing_badges):
    home_hidden = [p["autocomplete_name"] for p in home_enriched if p["is_hidden"]]
    away_hidden = [p["autocomplete_name"] for p in away_enriched if p["is_hidden"]]
    comp_name = comp_map.get(g["competition_id"], g["competition_type"] or "Historic Clash")
    home_club_name = _normalize_linem_up_club_name(g["home_club_name"])
    away_club_name = _normalize_linem_up_club_name(g["away_club_name"])
    home_crest = resolve_club_badge(home_club_name, existing_badges)
    away_crest = resolve_club_badge(away_club_name, existing_badges)
    return {
        "game_day": day_idx,
        "game_id": int(g["game_id"]),
        "clash_name": f"{home_club_name} vs {away_club_name}",
        "competition": g["competition_id"],
        "competition_name": comp_name,
        "season": str(g["season"]),
        "round": str(g["round"]),
        "date": str(g["date"])[:10],
        "stadium": str(g["stadium"]) if _is_present(g["stadium"]) else "Iconic Stadium",
        "attendance": int(g["attendance"]) if _is_present(g["attendance"]) else 0,
        "referee": str(g["referee"]) if _is_present(g["referee"]) else "Official",
        "home_club_id": int(g["home_club_id"]),
        "home_club_name": home_club_name,
        "home_club_crest": home_crest,
        "home_club_score": int(g["home_club_goals"]),
        "home_club_formation": str(g["home_club_formation"])
        if _is_present(g["home_club_formation"])
        else "4-3-3",
        "away_club_id": int(g["away_club_id"]),
        "away_club_name": away_club_name,
        "away_club_crest": away_crest,
        "away_club_score": int(g["away_club_goals"]),
        "away_club_formation": str(g["away_club_formation"])
        if _is_present(g["away_club_formation"])
        else "4-3-3",
        "home_hidden_players": json.dumps(home_hidden),
        "away_hidden_players": json.dumps(away_hidden),
        "total_missing": len(home_hidden) + len(away_hidden),
        "home_lineup": json.dumps(home_enriched),
        "away_lineup": json.dumps(away_enriched),
    }


def _norm_ascii(s):
    return normalize_text(
        s,
        strip_invisible=False,
        latin_map=None,
        unicode_form="NFKD",
        ascii_only=False,
        lowercase=True,
        punctuation_mode="preserve",
        collapse_whitespace=True,
    )


def validate_enriched_match(home_enriched, away_enriched, all_players_norm=None):
    if home_enriched is None or away_enriched is None:
        return False
    if len(home_enriched) != 11 or len(away_enriched) != 11:
        return False
    all_starters = home_enriched + away_enriched
    if any(p.get("flag") == "🌐" for p in all_starters):
        return False
    hidden = [p for p in all_starters if p.get("is_hidden")]
    if len(hidden) != 6:
        return False
    if any(not p.get("in_autocomplete") for p in hidden):
        return False
    if any(_parse_positive_market_value(p.get("market_value")) is None for p in hidden):
        return False
    if all_players_norm is not None:
        for p in all_starters:
            pname = _norm_ascii(p.get("player_name", ""))
            if not pname or pname not in all_players_norm:
                return False
        for p in hidden:
            aname = _norm_ascii(p.get("autocomplete_name", ""))
            pname = _norm_ascii(p.get("player_name", ""))
            if not aname or aname != pname or aname not in all_players_norm:
                return False
    return True


def _read_existing_linem_up_prefix(csv_path, json_path, preserve_max_day=180):
    raw_prefix, header, max_day, existing_df = read_existing_csv_prefix_df(
        csv_path, preserve_max_day=preserve_max_day
    )
    if header is None:
        return "", None, [], 0, existing_df
    existing_json = []
    if os.path.exists(json_path):
        with open(json_path, encoding="utf-8") as jf:
            existing_json = [
                r for r in json.load(jf) if int(r.get("game_day", 0)) <= preserve_max_day
            ]
    return raw_prefix, header, existing_json, max_day, existing_df


def generate_linem_up_dataset(target_days=TARGET_TOTAL_MATCHES, preserve_days=180):
    print(f"Loading datasets (target_days={target_days}, preserve_days={preserve_days})...")
    games_df = pd.read_csv(
        os.path.join(KAGGLE_DIR, "games.csv"), on_bad_lines="skip", low_memory=False
    )
    lineups_df = pd.read_csv(
        os.path.join(KAGGLE_DIR, "game_lineups.csv"), on_bad_lines="skip", low_memory=False
    )
    competitions_df = pd.read_csv(
        os.path.join(KAGGLE_DIR, "competitions.csv"), on_bad_lines="skip", low_memory=False
    )

    comp_map = competitions_df.set_index("competition_id")["name"].to_dict()
    existing_badges = set(os.listdir(BADGES_DIR)) if os.path.exists(BADGES_DIR) else set()

    player_meta, ap_lookup = build_player_catalog()

    all_players_norm = set()
    ap_json = os.path.join(BASE_DIR, "all_players.json")
    if os.path.exists(ap_json):
        with open(ap_json, encoding="utf-8") as f_ap:
            for item in json.load(f_ap):
                if isinstance(item, dict) and item.get("Name"):
                    all_players_norm.add(_norm_ascii(item["Name"]))
                    for al in item.get("Aliases") or item.get("aliases") or []:
                        if al:
                            all_players_norm.add(_norm_ascii(al))

    all_clubs_norm = set()
    ac_json = os.path.join(BASE_DIR, "all_clubs.json")
    if os.path.exists(ac_json):
        with open(ac_json, encoding="utf-8") as f_ac:
            for item in json.load(f_ac):
                if isinstance(item, dict) and item.get("name"):
                    all_clubs_norm.add(_norm_ascii(item["name"]))
                    for al in item.get("aliases") or []:
                        if al:
                            all_clubs_norm.add(_norm_ascii(al))

    # Pre-filter starting lineups and index by game_id for fast hybrid lookup
    starters_df = lineups_df[lineups_df["type"] == "starting_lineup"].copy()
    lineups_by_game = {gid: grp for gid, grp in starters_df.groupby("game_id")}
    games_by_id = games_df.set_index("game_id", drop=False)

    csv_path = os.path.join(BASE_DIR, "daily_linem_up_games.csv")
    json_path = os.path.join(BASE_DIR, "data", "daily_linem_up_games.json")
    raw_prefix, existing_cols, existing_json, existing_max_day, existing_df = (
        _read_existing_linem_up_prefix(csv_path, json_path, preserve_max_day=preserve_days)
    )

    curated_records = []
    used_game_ids = set()
    used_pair_season = set()
    comp_counts = defaultdict(int)
    season_counts = defaultdict(int)

    if existing_max_day > 0:
        for _, row in existing_df.iterrows():
            gid = int(row["game_id"])
            used_game_ids.add(gid)
            pair_key = (
                int(row["season"]),
                tuple(sorted([int(row["home_club_id"]), int(row["away_club_id"])])),
            )
            used_pair_season.add(pair_key)
            comp_counts[str(row["competition"])] += 1
            season_counts[int(row["season"])] += 1
        print(
            f"Preserving existing Days 1..{existing_max_day} verbatim ({len(used_game_ids)} matches)."
        )
    else:
        # 1. Preserve curated iconic matches first (Days 1..46) to protect historical puzzle numbers
        for game_id in CURATED_ICONIC_MATCHES:
            if game_id not in games_by_id.index:
                print(f"Skipping {game_id}: Not found in games.csv")
                continue
            g = games_by_id.loc[game_id]
            if isinstance(g, pd.DataFrame):
                g = g.iloc[0]
            m_lineups = lineups_by_game.get(game_id)
            if m_lineups is None:
                continue
            home_starters = m_lineups[m_lineups["club_id"] == g["home_club_id"]]
            away_starters = m_lineups[m_lineups["club_id"] == g["away_club_id"]]
            if len(home_starters) != 11 or len(away_starters) != 11:
                print(
                    f"Skipping {game_id}: Lineup counts ({len(home_starters)}, {len(away_starters)}) != 11"
                )
                continue
            home_enriched = select_lineup_with_missing(
                home_starters, player_meta, ap_lookup, g["date"]
            )
            away_enriched = select_lineup_with_missing(
                away_starters, player_meta, ap_lookup, g["date"]
            )
            if not validate_enriched_match(home_enriched, away_enriched):
                print(f"Skipping curated {game_id}: failed flag or autocomplete validation")
                continue
            rec = build_match_record(
                len(curated_records) + 1, g, home_enriched, away_enriched, comp_map, existing_badges
            )
            curated_records.append(rec)
            used_game_ids.add(int(game_id))
            pair_key = (
                int(g["season"]),
                tuple(sorted([int(g["home_club_id"]), int(g["away_club_id"])])),
            )
            used_pair_season.add(pair_key)
            comp_counts[g["competition_id"]] += 1
            season_counts[int(g["season"])] += 1

        print(f"Preserved {len(curated_records)} curated iconic matches.")

    # 2. Algorithmic selector over Kaggle games.csv + game_lineups.csv
    cand_games = games_df[
        (games_df["competition_id"].isin(ALGORITHMIC_COMPETITIONS))
        & (games_df["season"] >= 2014)
        & (~games_df["game_id"].isin(used_game_ids))
        & (games_df["home_club_name"].notna())
        & (games_df["away_club_name"].notna())
        & (games_df["home_club_goals"].notna())
        & (games_df["away_club_goals"].notna())
    ].copy()

    # Precompute peak market value lookup for fast candidate scoring
    pid_mv = {
        pid: float(meta.get("highest_market_value_in_eur") or 0.0)
        for pid, meta in player_meta.items()
        if pd.notna(meta.get("highest_market_value_in_eur"))
    }

    scored_candidates = []
    knockout_rounds = {"Final", "Semi-Finals", "Quarter-Finals", "Last 16", "Round of 16"}

    for _, g in cand_games.iterrows():
        gid = int(g["game_id"])
        m_lineups = lineups_by_game.get(gid)
        if m_lineups is None or len(m_lineups) != 22:
            continue
        home_cid = g["home_club_id"]
        away_cid = g["away_club_id"]
        home_cnt = int((m_lineups["club_id"] == home_cid).sum())
        away_cnt = int((m_lineups["club_id"] == away_cid).sum())
        if home_cnt != 11 or away_cnt != 11:
            continue

        combined_mv_m = (
            sum(pid_mv.get(int(pid), 0.0) for pid in m_lineups["player_id"]) / 1_000_000.0
        )
        total_goals = int(g["home_club_goals"]) + int(g["away_club_goals"])
        season_int = int(g["season"])
        round_str = str(g["round"]) if pd.notna(g["round"]) else ""
        comp_id = g["competition_id"]

        score = combined_mv_m
        score += min(total_goals, 7) * 25.0
        if comp_id in ("CL", "EL") and any(
            kr.lower() in round_str.lower() for kr in knockout_rounds
        ):
            score += 140.0 if comp_id == "CL" else 110.0
        if season_int == 2025:
            score += 90.0
        elif season_int == 2024:
            score += 65.0

        scored_candidates.append((score, season_int, gid, comp_id))

    # Deterministic descending sort by score, then season, then game_id
    scored_candidates.sort(key=lambda x: (-x[0], -x[1], x[2]))
    print(f"Evaluated {len(scored_candidates)} valid 11v11 algorithmic match candidates.")

    algo_selected = []  # list of (comp_id, record)

    def try_accept_candidate(gid):
        if gid in used_game_ids:
            return False
        g = games_by_id.loc[gid]
        if isinstance(g, pd.DataFrame):
            g = g.iloc[0]
        pair_key = (
            int(g["season"]),
            tuple(sorted([int(g["home_club_id"]), int(g["away_club_id"])])),
        )
        if pair_key in used_pair_season:
            return False
        if all_clubs_norm:
            if (
                _norm_ascii(g["home_club_name"]) not in all_clubs_norm
                or _norm_ascii(g["away_club_name"]) not in all_clubs_norm
            ):
                return False
        m_lineups = lineups_by_game.get(gid)
        home_starters = m_lineups[m_lineups["club_id"] == g["home_club_id"]]
        away_starters = m_lineups[m_lineups["club_id"] == g["away_club_id"]]
        home_enriched = select_lineup_with_missing(home_starters, player_meta, ap_lookup, g["date"])
        away_enriched = select_lineup_with_missing(away_starters, player_meta, ap_lookup, g["date"])
        if not validate_enriched_match(
            home_enriched, away_enriched, all_players_norm=all_players_norm
        ):
            return False
        rec = build_match_record(0, g, home_enriched, away_enriched, comp_map, existing_badges)
        algo_selected.append((g["competition_id"], rec))
        used_game_ids.add(gid)
        used_pair_season.add(pair_key)
        comp_counts[g["competition_id"]] += 1
        season_counts[int(g["season"])] += 1
        return True

    # Phase A1: Guarantee recent seasons (2024/25 and 2025/26) across leagues, including FR1/IT1/L1/EL
    for target_season in RECENT_SEASONS:
        for req_comp in ["FR1", "IT1", "L1", "GB1", "ES1", "EL", "CL"]:
            added_for_comp = 0
            for _, s_int, gid, cid in scored_candidates:
                if s_int == target_season and cid == req_comp:
                    if try_accept_candidate(gid):
                        added_for_comp += 1
                        if added_for_comp >= 4:
                            break

    # Phase A2: Enforce minimum quotas for FR1, IT1, L1, GB1, ES1, EL, CL
    for req_comp in ["FR1", "IT1", "L1", "GB1", "ES1", "EL", "CL"]:
        min_q = COMP_MIN_QUOTAS[req_comp]
        if comp_counts[req_comp] >= min_q:
            continue
        for _, s_int, gid, cid in scored_candidates:
            if cid != req_comp:
                continue
            if try_accept_candidate(gid):
                if comp_counts[req_comp] >= min_q:
                    break

    # Phase A3: Ensure each recent season meets RECENT_SEASON_MIN_QUOTA
    for target_season in RECENT_SEASONS:
        if season_counts[target_season] >= RECENT_SEASON_MIN_QUOTA:
            continue
        for _, s_int, gid, cid in scored_candidates:
            if s_int != target_season:
                continue
            if try_accept_candidate(gid):
                if season_counts[target_season] >= RECENT_SEASON_MIN_QUOTA:
                    break

    # Phase B: Fill remaining slots up to target_days with highest-scoring remaining candidates
    base_count = existing_max_day if existing_max_day > 0 else len(curated_records)
    needed = max(0, target_days - base_count)
    if len(algo_selected) < needed:
        for _, s_int, gid, cid in scored_candidates:
            if len(algo_selected) >= needed:
                break
            try_accept_candidate(gid)

    # Interleave algorithmic matches deterministically by competition for daily variety
    buckets = defaultdict(list)
    for cid, rec in algo_selected[:needed]:
        buckets[cid].append(rec)
    comp_order = ["CL", "FR1", "IT1", "L1", "GB1", "ES1"]
    interleaved_algo = []
    while any(buckets[c] for c in comp_order):
        for c in comp_order:
            if buckets[c]:
                interleaved_algo.append(buckets[c].pop(0))

    if existing_max_day > 0:
        new_records = []
        for idx_new, rec in enumerate(interleaved_algo):
            rec["game_day"] = existing_max_day + idx_new + 1
            new_records.append(rec)
        print(
            f"Appending {len(new_records)} verified matches (total {existing_max_day + len(new_records)}, preserved 1..{existing_max_day})."
        )
        print(f"Competition breakdown: {dict(comp_counts)}")
        print(f"Recent seasons: 2024/25={season_counts[2024]}, 2025/26={season_counts[2025]}")

        with open(csv_path, "w", encoding="utf-8", newline="") as f_out:
            f_out.write(raw_prefix)
            if new_records:
                df_new = pd.DataFrame(new_records)
                f_out.write(df_new[existing_cols].to_csv(index=False, header=False))
        print(f"Saved dataset to {csv_path} ({existing_max_day + len(new_records)} rows)")

        new_json_records = []
        for r in new_records:
            rec_copy = dict(r)
            rec_copy["home_hidden_players"] = json.loads(r["home_hidden_players"])
            rec_copy["away_hidden_players"] = json.loads(r["away_hidden_players"])
            rec_copy["home_lineup"] = json.loads(r["home_lineup"])
            rec_copy["away_lineup"] = json.loads(r["away_lineup"])
            new_json_records.append(rec_copy)
        combined_json = list(existing_json) + new_json_records
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(combined_json, f, indent=2, ensure_ascii=False)
        print(f"Saved JSON to {json_path} ({len(combined_json)} entries)")
    else:
        match_records = list(curated_records)
        for rec in interleaved_algo:
            rec["game_day"] = len(match_records) + 1
            match_records.append(rec)

        print(
            f"Extracted {len(match_records)} verified matches (curated={len(curated_records)}, algorithmic={len(interleaved_algo)})."
        )
        print(f"Competition breakdown: {dict(comp_counts)}")
        print(f"Recent seasons: 2024/25={season_counts[2024]}, 2025/26={season_counts[2025]}")

        df_out = pd.DataFrame(match_records)
        df_out.to_csv(csv_path, index=False)
        print(f"Saved dataset to {csv_path} ({len(df_out)} rows)")

        json_records = []
        for r in match_records:
            rec_copy = dict(r)
            rec_copy["home_hidden_players"] = json.loads(r["home_hidden_players"])
            rec_copy["away_hidden_players"] = json.loads(r["away_hidden_players"])
            rec_copy["home_lineup"] = json.loads(r["home_lineup"])
            rec_copy["away_lineup"] = json.loads(r["away_lineup"])
            json_records.append(rec_copy)

        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(json_records, f, indent=2, ensure_ascii=False)
        print(f"Saved JSON to {json_path}")


def canonicalize_existing_puzzles(
    json_path=None,
    csv_path=None,
    root_dir=BASE_DIR,
):
    """Canonicalize autocomplete_name and hidden player names by player_id offline."""
    if json_path is None:
        json_path = os.path.join(root_dir, "data", "daily_linem_up_games.json")
    if csv_path is None:
        csv_path = os.path.join(root_dir, "daily_linem_up_games.csv")

    resolver = get_canonical_player_resolver(root_dir=root_dir)
    updated_slots = 0

    def _canon_lineup(lineup):
        nonlocal updated_slots
        changed = False
        for entry in lineup:
            if not isinstance(entry, dict):
                continue
            pid = entry.get("player_id")
            canon = resolver.canonical_name_for_id(pid)
            if canon and entry.get("autocomplete_name") != canon:
                entry["autocomplete_name"] = canon
                entry["in_autocomplete"] = True
                updated_slots += 1
                changed = True
        return changed

    if os.path.exists(json_path):
        with open(json_path, encoding="utf-8") as f:
            records = json.load(f)
        for rec in records:
            h_club = _normalize_linem_up_club_name(rec.get("home_club_name", ""))
            a_club = _normalize_linem_up_club_name(rec.get("away_club_name", ""))
            if h_club and h_club != rec.get("home_club_name"):
                rec["home_club_name"] = h_club
            if a_club and a_club != rec.get("away_club_name"):
                rec["away_club_name"] = a_club
            if h_club and a_club:
                rec["clash_name"] = f"{h_club} vs {a_club}"
            for side_key, hidden_key in (
                ("home_lineup", "home_hidden_players"),
                ("away_lineup", "away_hidden_players"),
            ):
                lineup = rec.get(side_key, [])
                if _canon_lineup(lineup):
                    rec[hidden_key] = [p["autocomplete_name"] for p in lineup if p.get("is_hidden")]
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(records, f, indent=2, ensure_ascii=False)

    csv_updated = 0
    if os.path.exists(csv_path):
        with open(csv_path, "rb") as fb:
            lt = "\r\n" if b"\r\n" in fb.read(4096) else "\n"
        with open(csv_path, encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            fieldnames = reader.fieldnames
            rows = list(reader)
        for row in rows:
            h_club = _normalize_linem_up_club_name(row.get("home_club_name", ""))
            a_club = _normalize_linem_up_club_name(row.get("away_club_name", ""))
            if h_club and h_club != row.get("home_club_name"):
                row["home_club_name"] = h_club
            if a_club and a_club != row.get("away_club_name"):
                row["away_club_name"] = a_club
            if h_club and a_club:
                row["clash_name"] = f"{h_club} vs {a_club}"
            for side_key, hidden_key in (
                ("home_lineup", "home_hidden_players"),
                ("away_lineup", "away_hidden_players"),
            ):
                lineup = json.loads(row.get(side_key) or "[]")
                row_changed = False
                for entry in lineup:
                    if not isinstance(entry, dict):
                        continue
                    canon = resolver.canonical_name_for_id(entry.get("player_id"))
                    if canon and entry.get("autocomplete_name") != canon:
                        entry["autocomplete_name"] = canon
                        entry["in_autocomplete"] = True
                        csv_updated += 1
                        row_changed = True
                if row_changed:
                    row[side_key] = json.dumps(lineup, ensure_ascii=False)
                    row[hidden_key] = json.dumps(
                        [p["autocomplete_name"] for p in lineup if p.get("is_hidden")],
                        ensure_ascii=False,
                    )
        with open(csv_path, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator=lt)
            writer.writeheader()
            writer.writerows(rows)

    print(
        f"Canonicalized {updated_slots} JSON slots and {csv_updated} CSV slots "
        f"in {json_path} / {csv_path}"
    )
    return updated_slots


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build or append-expand Lin'em Up dataset")
    parser.add_argument(
        "--canonicalize-existing",
        action="store_true",
        help="Canonicalize autocomplete_name slots by player_id in existing Lin'em Up JSON/CSV offline",
    )
    parser.add_argument(
        "--target-days",
        type=int,
        default=TARGET_TOTAL_MATCHES,
        help="Target total days (default: 360)",
    )
    parser.add_argument(
        "--preserve-days",
        type=int,
        default=180,
        help="Preserve existing Days 1..N verbatim (default: 180)",
    )
    args = parser.parse_args()
    if args.canonicalize_existing:
        canonicalize_existing_puzzles()
    else:
        generate_linem_up_dataset(target_days=args.target_days, preserve_days=args.preserve_days)

#!/usr/bin/env python3
"""
scripts/build_league_packs.py — Deterministic Static League Pack Generator
==========================================================================
Generates windowed, versioned JSON puzzle packs under:
    games/league-packs/{league_slug}/{game_id}/index.json
    games/league-packs/{league_slug}/{game_id}/c{N}.json
    games/league-packs/_pools/{pool_id}.json

Supports all 7 hubs defined in LEAGUE_CONFIGS (6 domestic/continental leagues
plus the international World Cup hub) across all 12 active modes (81 packs total).
"""

from __future__ import annotations

import copy
import csv
import hashlib
import json
import os
import re
import shutil
import sys
import unicodedata
from collections import defaultdict
from functools import lru_cache

try:
    csv.field_size_limit(sys.maxsize)
except OverflowError:
    csv.field_size_limit(2**31 - 1)

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT_DIR not in sys.path:
    sys.path.insert(0, _ROOT_DIR)

import fetch_daily
import more_or_less_generator
from scripts.alias_utils import get_canonical_player_resolver
from scripts.i18n_locale import localize_anyone_but_label
from scripts.player_catalog_cache import load_cached_player_resolver

WORLD_CUP_CHAMPION_NATIONS: tuple[str, ...] = (
    "Brazil",
    "France",
    "England",
    "Germany",
    "Argentina",
    "Uruguay",
    "Spain",
    "Italy",
)

# Historical FIFA World Cup qualifying nations (1930-2022) using dataset nationality spellings
WORLD_CUP_QUALIFIER_NATIONS: tuple[str, ...] = (
    "Algeria",
    "Angola",
    "Argentina",
    "Australia",
    "Austria",
    "Belgium",
    "Bolivia",
    "Bosnia and Herzegovina",
    "Brazil",
    "Bulgaria",
    "Cameroon",
    "Canada",
    "Chile",
    "China",
    "Colombia",
    "Costa Rica",
    "Croatia",
    "Cuba",
    "Czech Republic",
    "DR Congo",
    "Denmark",
    "Ecuador",
    "Egypt",
    "El Salvador",
    "England",
    "France",
    "Germany",
    "Ghana",
    "Greece",
    "Haiti",
    "Honduras",
    "Hungary",
    "Iceland",
    "Indonesia",
    "Iran",
    "Iraq",
    "Ireland",
    "Israel",
    "Italy",
    "Ivory Coast",
    "Jamaica",
    "Japan",
    "Kuwait",
    "Mexico",
    "Morocco",
    "Netherlands",
    "New Zealand",
    "Nigeria",
    "North Korea",
    "Northern Ireland",
    "Norway",
    "Panama",
    "Paraguay",
    "Peru",
    "Poland",
    "Portugal",
    "Qatar",
    "Romania",
    "Russia",
    "Saudi Arabia",
    "Scotland",
    "Senegal",
    "Serbia",
    "Slovakia",
    "Slovenia",
    "South Africa",
    "South Korea",
    "Spain",
    "Sweden",
    "Switzerland",
    "Togo",
    "Trinidad and Tobago",
    "Tunisia",
    "Turkey",
    "Ukraine",
    "United Arab Emirates",
    "United States",
    "Uruguay",
    "Wales",
)

_WORLD_CUP_CHAMPION_DEMONYMS: tuple[str, ...] = (
    "Brazilian",
    "French",
    "English",
    "German",
    "Argentine",
    "Argentinian",
    "Uruguayan",
    "Spanish",
    "Italian",
)

_WORLD_CUP_QUALIFIER_DEMONYMS: tuple[str, ...] = (
    "Algerian",
    "American",
    "Angolan",
    "Argentine",
    "Argentinian",
    "Australian",
    "Austrian",
    "Belgian",
    "Bolivian",
    "Bosnian",
    "Brazilian",
    "Bulgarian",
    "Cameroonian",
    "Canadian",
    "Chilean",
    "Chinese",
    "Colombian",
    "Congolese",
    "Costa Rican",
    "Croatian",
    "Cuban",
    "Czech",
    "Danish",
    "Dutch",
    "Ecuadorian",
    "Egyptian",
    "Emirati",
    "English",
    "French",
    "German",
    "Ghanaian",
    "Greek",
    "Haitian",
    "Honduran",
    "Hungarian",
    "Icelandic",
    "Indonesian",
    "Iranian",
    "Iraqi",
    "Irish",
    "Israeli",
    "Italian",
    "Ivorian",
    "Jamaican",
    "Japanese",
    "Kuwaiti",
    "Mexican",
    "Moroccan",
    "New Zealand",
    "Nigerian",
    "North Korean",
    "Northern Irish",
    "Norwegian",
    "Panamanian",
    "Paraguayan",
    "Peruvian",
    "Polish",
    "Portuguese",
    "Qatari",
    "Romanian",
    "Russian",
    "Salvadoran",
    "Saudi",
    "Scottish",
    "Senegalese",
    "Serbian",
    "Slovak",
    "Slovenian",
    "South African",
    "South Korean",
    "Spanish",
    "Swedish",
    "Swiss",
    "Togolese",
    "Trinidadian",
    "Tunisian",
    "Turkish",
    "Ukrainian",
    "Uruguayan",
    "Welsh",
)

_WORLD_CUP_DEMONYM_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(d) for d in _WORLD_CUP_CHAMPION_DEMONYMS) + r")\b"
)

_WORLD_CUP_QUALIFIER_DEMONYM_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(d) for d in _WORLD_CUP_QUALIFIER_DEMONYMS) + r")\b"
)

_WORLD_CUP_NATION_OR_DEMONYM_RE = re.compile(
    r"\b(?:"
    + "|".join(
        re.escape(term) for term in (*WORLD_CUP_CHAMPION_NATIONS, *_WORLD_CUP_CHAMPION_DEMONYMS)
    )
    + r")\b"
)

_WORLD_CUP_QUALIFIER_NATION_OR_DEMONYM_RE = re.compile(
    r"\b(?:"
    + "|".join(
        re.escape(term) for term in (*WORLD_CUP_QUALIFIER_NATIONS, *_WORLD_CUP_QUALIFIER_DEMONYMS)
    )
    + r")\b"
)

# Full League Mode pack coverage across all 12 active modes (also rendered on league hubs)
DOMESTIC_MODES: tuple[str, ...] = (
    "top_scorers",
    "top_transfers",
    "linem_up",
    "transfer_destination",
    "teammates",
    "more_or_less",
    "passport_fc",
    "this_and_that",
    "club_connect",
    "player_chain",
    "played_with",
    "anyone_but",
)

# Modes that are structurally club-only and excluded from international hubs
CLUB_ONLY_MODES: tuple[str, ...] = ("club_connect",)

INTERNATIONAL_MODES: tuple[str, ...] = (
    "top_scorers",
    "top_transfers",
    "linem_up",
    "transfer_destination",
    "teammates",
    "more_or_less",
    "passport_fc",
    "this_and_that",
    "player_chain",
    "played_with",
    "anyone_but",
)

# Featured modes linked directly on the 14 league hub pages (full parity with built packs)
HUB_DOMESTIC_MODES: tuple[str, ...] = DOMESTIC_MODES
HUB_INTERNATIONAL_MODES: tuple[str, ...] = INTERNATIONAL_MODES

# Cap per-league pack sizes to keep fetches compact and within hosting budgets
MAX_PLAYER_CHAIN_PUZZLES_PER_LEAGUE: int = 45
MAX_MORE_OR_LESS_PUZZLES_PER_LEAGUE: int = 30
MAX_TEAMMATES_PUZZLES_PER_LEAGUE: int = 80
MAX_PASSPORT_FC_PUZZLES_PER_LEAGUE: int = 60
MAX_THIS_AND_THAT_PUZZLES_PER_LEAGUE: int = 70
MAX_ANYONE_BUT_PUZZLES_PER_LEAGUE: int = 80
MAX_PLAYED_WITH_PUZZLES_PER_LEAGUE: int = 70
MAX_TRANSFER_DESTINATION_PUZZLES_PER_LEAGUE: int = 80
# Number of puzzles per windowed chunk file (c0.json, c1.json, ...)
LEAGUE_PACK_CHUNK_SIZE: int = 10

# Normalized club-name synonyms for league club filtering
_CLUB_EXTRA_SYNONYMS: dict[str, tuple[str, ...]] = {
    "atletico madrid": ("atletico de madrid", "club atletico de madrid"),
    "inter": ("inter milan", "fc internazionale", "internazionale", "fc internazionale milano"),
    "ac milan": ("milan",),
    "roma": ("as roma",),
    "bayern munich": ("fc bayern munich", "bayern munchen", "fc bayern munchen"),
    "rb leipzig": ("leipzig", "rasenballsport leipzig"),
    "borussia dortmund": ("dortmund", "bvb"),
    "bayer leverkusen": ("bayer 04 leverkusen", "leverkusen"),
    "eintracht frankfurt": ("frankfurt", "e frankfurt"),
    "frankfurt": ("eintracht frankfurt", "e frankfurt"),
    "nottingham forest": ("nott m forest", "nottm forest", "nottingham", "forest"),
    "wolfsburg": ("vfl wolfsburg",),
    "paris saint-germain": ("psg", "paris sg", "paris saint germain"),
    "as monaco": ("monaco",),
    "marseille": ("olympique marseille", "olympique de marseille", "om"),
    "lyon": ("olympique lyon", "olympique lyonnais", "ol"),
    "rennes": ("stade rennais", "stade rennais fc"),
    "lille": ("losc lille", "lille osc"),
    "barcelona": ("fc barcelona",),
    "real madrid": ("real madrid cf",),
    "valencia": ("valencia cf",),
    "sevilla": ("sevilla fc",),
    "liverpool": ("liverpool fc",),
    "chelsea": ("chelsea fc",),
    "arsenal": ("arsenal fc",),
    "manchester city": ("man city", "manchester city fc"),
    "manchester united": ("man united", "man utd", "manchester united fc"),
    "tottenham hotspur": ("tottenham", "spurs"),
    "juventus": ("juventus fc",),
    "napoli": ("ssc napoli",),
}

# Canonical Big-5 club membership recovering established top-flight clubs present in
# daily_transfer_games.csv that do not appear in recent top-scorer or lineup seeds.
BIG5_EXTRA_CLUBS: dict[str, tuple[str, ...]] = {
    "premier-league": (
        "Burnley",
        "Birmingham",
        "Blackburn",
        "Ipswich Town",
        "Middlesbrough",
        "Norwich City",
        "Sheffield United",
        "Stoke City",
        "West Brom",
    ),
    "serie-a": (
        "Genoa",
        "Parma",
        "Sampdoria",
        "Palermo",
    ),
    "la-liga": (
        "Dep. La Coruña",
        "Almería",
    ),
    "bundesliga": ("Schalke",),
    "ligue-1": ("G. Bordeaux",),
}


_NORM_NON_ALNUM_SPACE_RE = re.compile(r"[^a-z0-9 ]+")
_MULTI_SPACE_RE = re.compile(r"\s+")
_SLUG_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")


@lru_cache(maxsize=65536)
def _norm_text_cached(val: str) -> str:
    s = val.replace("\u0131", "i").replace("\u0130", "i").lower()
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = _NORM_NON_ALNUM_SPACE_RE.sub(" ", s)
    return _MULTI_SPACE_RE.sub(" ", s).strip()


def _norm_text(val: str) -> str:
    if not val:
        return ""
    return _norm_text_cached(val if type(val) is str else str(val))


_norm_text.cache_info = _norm_text_cached.cache_info
_norm_text.cache_clear = _norm_text_cached.cache_clear


@lru_cache(maxsize=65536)
def _slugify_cached(val: str) -> str:
    return _SLUG_NON_ALNUM_RE.sub("-", _norm_text_cached(val)).strip("-")


def _slugify(val: str) -> str:
    if not val:
        return ""
    return _slugify_cached(val if type(val) is str else str(val))


_slugify.cache_info = _slugify_cached.cache_info
_slugify.cache_clear = _slugify_cached.cache_clear


def _build_alias_reverse_index(alias_map: dict[str, str]) -> dict[str, set[str]]:
    """Map normalized canonical club names to sets of normalized aliases."""
    reverse_index: dict[str, set[str]] = defaultdict(set)
    for raw_alias, canon_name in alias_map.items():
        reverse_index[_norm_text(canon_name)].add(_norm_text(raw_alias))
    return reverse_index


def _build_club_matcher(
    transfer_clubs: list[str],
    alias_map: dict[str, str],
    alias_reverse_index: dict[str, set[str]] | None = None,
) -> set[str]:
    """Return a set of normalized club names matching any club in transfer_clubs."""
    matched: set[str] = set()
    canonical_targets: set[str] = set()
    for club in transfer_clubs:
        norm = _norm_text(club)
        if not norm:
            continue
        matched.add(norm)
        for syn in _CLUB_EXTRA_SYNONYMS.get(norm, ()):
            matched.add(_norm_text(syn))
        canon = alias_map.get(club.lower()) or alias_map.get(norm)
        if canon:
            norm_canon = _norm_text(canon)
            canonical_targets.add(norm_canon)
            matched.add(norm_canon)
    canonical_targets.update(matched)
    if alias_reverse_index is None:
        alias_reverse_index = _build_alias_reverse_index(alias_map)
    for target in canonical_targets:
        aliases = alias_reverse_index.get(target)
        if aliases:
            matched.update(aliases)
    return matched


def _club_matches(club_name: str, matcher: set[str], alias_map: dict[str, str]) -> bool:
    if not club_name:
        return False
    norm = _norm_text(club_name)
    if norm in matcher:
        return True
    canon = alias_map.get(club_name.lower()) or alias_map.get(norm)
    if canon and _norm_text(canon) in matcher:
        return True
    return False


def _build_expanded_alias_map(root_dir: str) -> dict[str, str]:
    """Combine aliases config with canonical aliases from all_clubs.json."""
    alias_map = dict(fetch_daily.get_club_alias_map(fetch_daily.load_aliases_config()))
    clubs_path = os.path.join(root_dir, "all_clubs.json")
    if os.path.isfile(clubs_path):
        with open(clubs_path, encoding="utf-8") as f:
            all_clubs = json.load(f)
        for entry in all_clubs:
            if not isinstance(entry, dict):
                continue
            name = (entry.get("name") or "").strip()
            if not name:
                continue
            for raw_alias in entry.get("aliases") or ():
                al = (raw_alias or "").strip()
                if al:
                    alias_map.setdefault(al.lower(), name)
                    norm_al = _norm_text(al)
                    if norm_al:
                        alias_map.setdefault(norm_al, name)
    return alias_map


# Map domestic and Champions League slugs to Transfermarkt competition IDs in
# data/league_membership_index.json.
_LEAGUE_SLUG_TO_MEMBERSHIP_COMP: dict[str, str] = {
    "premier-league": "GB1",
    "la-liga": "ES1",
    "bundesliga": "L1",
    "serie-a": "IT1",
    "ligue-1": "FR1",
    "champions-league": "CL",
    "europa-league": "EL",
    "brasileirao": "BRA1",
    "copa-libertadores": "CLI",
}

# Minimum Europa League season share (EL / (CL + EL)) required for a club to be
# classified as a primary Europa League club rather than a Champions League regular.
EL_MIN_SEASON_SHARE: float = 2.0 / 3.0


def _parse_club_season_counts(comp_info: dict | None) -> dict[int, int]:
    """Parse club_season_counts mapping {club_id: season_count} from a competition entry."""
    if not isinstance(comp_info, dict):
        return {}
    raw_counts = comp_info.get("club_season_counts")
    if not isinstance(raw_counts, dict):
        return {}
    parsed: dict[int, int] = {}
    for raw_cid, raw_cnt in raw_counts.items():
        cid_int: int | None = None
        if isinstance(raw_cid, int) and not isinstance(raw_cid, bool):
            cid_int = raw_cid
        elif isinstance(raw_cid, str) and raw_cid.isdigit():
            cid_int = int(raw_cid)
        if cid_int is None:
            continue
        if isinstance(raw_cnt, int) and not isinstance(raw_cnt, bool) and raw_cnt > 0:
            parsed[cid_int] = raw_cnt
    return parsed


def _is_primary_el_club(
    club_id: int,
    cl_season_counts: dict[int, int],
    el_season_counts: dict[int, int],
    *,
    min_share: float = EL_MIN_SEASON_SHARE,
) -> bool:
    """Return True when a club's Europa League season share meets the primary-tier threshold."""
    if not el_season_counts:
        return True
    el_n = el_season_counts.get(club_id, 0)
    cl_n = cl_season_counts.get(club_id, 0)
    total = cl_n + el_n
    if total <= 0:
        return False
    return (el_n / total) >= min_share


def _load_membership_index_clubs(
    root_dir: str,
    *,
    el_excluded_out: set[str] | None = None,
) -> dict[str, set[str]]:
    """Map league slugs to club names derived from data/league_membership_index.json.

    Applies primary-competition filtering to ``europa-league`` (``EL``) when
    ``club_season_counts`` is present so Champions League regulars are excluded.
    If ``el_excluded_out`` is provided, populates it with canonical names of
    CL-dominant clubs excluded from ``europa-league``.
    """
    index_path = os.path.join(root_dir, "data", "league_membership_index.json")
    clubs_path = os.path.join(root_dir, "all_clubs.json")
    if not os.path.isfile(index_path) or not os.path.isfile(clubs_path):
        return {}

    with open(index_path, encoding="utf-8") as f:
        raw_index = json.load(f)
    competitions = raw_index.get("competitions") if isinstance(raw_index, dict) else None
    if not isinstance(competitions, dict):
        return {}

    with open(clubs_path, encoding="utf-8") as f:
        all_clubs = json.load(f)
    if not isinstance(all_clubs, list):
        return {}

    club_id_to_name: dict[int, str] = {}
    for entry in all_clubs:
        if not isinstance(entry, dict):
            continue
        name = (entry.get("name") or "").strip()
        if not name:
            continue
        cid = entry.get("club_id")
        if isinstance(cid, int) and not isinstance(cid, bool):
            club_id_to_name[cid] = name
        elif isinstance(cid, str) and cid.isdigit():
            club_id_to_name[int(cid)] = name

    cl_season_counts = _parse_club_season_counts(competitions.get("CL"))
    el_season_counts = _parse_club_season_counts(competitions.get("EL"))

    membership_clubs: dict[str, set[str]] = defaultdict(set)
    for slug, comp_id in _LEAGUE_SLUG_TO_MEMBERSHIP_COMP.items():
        comp_info = competitions.get(comp_id)
        if not isinstance(comp_info, dict):
            continue
        for raw_cid in comp_info.get("club_ids") or ():
            cid_int: int | None = None
            if isinstance(raw_cid, int) and not isinstance(raw_cid, bool):
                cid_int = raw_cid
            elif isinstance(raw_cid, str) and raw_cid.isdigit():
                cid_int = int(raw_cid)
            if cid_int is None:
                continue
            cname = club_id_to_name.get(cid_int)
            if not cname:
                continue
            if comp_id == "EL" and not _is_primary_el_club(
                cid_int, cl_season_counts, el_season_counts
            ):
                if el_excluded_out is not None:
                    el_excluded_out.add(cname)
                continue
            membership_clubs[slug].add(cname)
    return membership_clubs


def _build_league_club_matchers(
    root_dir: str, league_configs: list[dict], alias_map: dict[str, str]
) -> dict[str, set[str]]:
    """Derive expanded normalized club matchers per domestic/Champions League hub.

    Combines data/league_membership_index.json (resolved via all_clubs.json) with
    LEAGUE_CONFIGS.transfer_clubs, BIG5_EXTRA_CLUBS, daily_scorers_games.csv, and
    data/daily_linem_up_games.json. For ``europa-league``, excludes CL-dominant
    clubs that fail the primary-competition season share threshold.
    """
    el_excluded_names: set[str] = set()
    membership_clubs = _load_membership_index_clubs(root_dir, el_excluded_out=el_excluded_names)
    el_excluded_norms: set[str] = {_norm_text(n) for n in el_excluded_names if _norm_text(n)}

    scorers_clubs: dict[str, set[str]] = defaultdict(set)
    scorers_csv = os.path.join(root_dir, "daily_scorers_games.csv")
    if os.path.isfile(scorers_csv):
        with open(scorers_csv, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                target = (row.get("selected_target") or "").strip()
                club = (row.get("club_name") or "").strip()
                if not target or not club:
                    continue
                for cfg in league_configs:
                    prefix = cfg.get("scorers_prefix", "")
                    if prefix and target.startswith(prefix + " "):
                        scorers_clubs[cfg["slug"]].add(club)

    linem_clubs: dict[str, set[str]] = defaultdict(set)
    linem_json = os.path.join(root_dir, "data", "daily_linem_up_games.json")
    if os.path.isfile(linem_json):
        with open(linem_json, encoding="utf-8") as f:
            for match in json.load(f):
                comp = (match.get("competition_name") or "").strip()
                if not comp:
                    continue
                for cfg in league_configs:
                    if cfg.get("linem_up_comp") == comp:
                        for key in ("home_club_name", "away_club_name"):
                            cname = (match.get(key) or "").strip()
                            if cname:
                                linem_clubs[cfg["slug"]].add(cname)

    alias_reverse_index = _build_alias_reverse_index(alias_map)
    matchers: dict[str, set[str]] = {}
    for cfg in league_configs:
        if cfg.get("hub_type") == "international":
            continue
        slug = cfg["slug"]
        raw_extra_seeds = (
            list(cfg.get("transfer_clubs", []))
            + list(BIG5_EXTRA_CLUBS.get(slug, ()))
            + sorted(scorers_clubs.get(slug, set()))
            + sorted(linem_clubs.get(slug, set()))
        )
        if slug == "europa-league" and el_excluded_norms:
            filtered_extra: list[str] = []
            for club in raw_extra_seeds:
                canon = alias_map.get(club.lower()) or alias_map.get(_norm_text(club)) or club
                if _norm_text(canon) not in el_excluded_norms:
                    filtered_extra.append(club)
            seed_clubs = sorted(membership_clubs.get(slug, set())) + filtered_extra
        else:
            seed_clubs = sorted(membership_clubs.get(slug, set())) + raw_extra_seeds
        matchers[slug] = _build_club_matcher(
            seed_clubs, alias_map, alias_reverse_index=alias_reverse_index
        )
    return matchers


def _load_top_scorers_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str] | None = None,
    league_matchers: dict[str, set[str]] | None = None,
) -> dict[str, list[dict]]:
    """Build deduplicated Top Scorers puzzles per domestic, continental, and international league."""
    csv_path = os.path.join(root_dir, "daily_scorers_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    # Load supplementary World Cup tournament top scorers dataset if present
    wc_scorers_path = os.path.join(root_dir, "data", "world_cup_top_scorers.json")
    wc_tournaments: list[dict] = []
    if os.path.isfile(wc_scorers_path):
        with open(wc_scorers_path, encoding="utf-8") as f:
            raw_wc = json.load(f)
            if isinstance(raw_wc, list):
                wc_tournaments = raw_wc

    def _build_csv_scorers(rows: list[dict]) -> list[dict]:
        scorers = []
        for r in rows:
            raw_pid = (r.get("player_id") or "").strip()
            if raw_pid:
                try:
                    player_id = int(float(raw_pid))
                except (ValueError, TypeError):
                    player_id = raw_pid
            else:
                player_id = None
            raw_club = (r.get("club_name") or "").strip()
            club_name = (
                (alias_map.get(raw_club.lower()) or alias_map.get(_norm_text(raw_club)) or raw_club)
                if alias_map and raw_club
                else raw_club
            )
            scorers.append(
                {
                    "player_id": player_id,
                    "player_name": (r.get("player_name") or "").strip(),
                    "club_name": club_name,
                    "goals": int(float(r.get("goals") or 0)),
                    "appearances": int(float(r.get("appearances") or 0)),
                    "nationality": (r.get("nationality") or "").strip(),
                }
            )
        return scorers

    all_prefixes = [
        cfg.get("scorers_prefix", "") for cfg in league_configs if cfg.get("scorers_prefix")
    ]
    effective_alias_map = alias_map or {}

    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        prefix = cfg.get("scorers_prefix", "")
        if not prefix:
            results[cfg["slug"]] = []
            continue
        is_intl = cfg.get("hub_type") == "international"
        matcher = (
            None
            if is_intl
            else (
                league_matchers[cfg["slug"]]
                if league_matchers and cfg["slug"] in league_matchers
                else _build_club_matcher(cfg.get("transfer_clubs", []), effective_alias_map)
            )
        )
        seen_targets: dict[str, dict] = {}
        seen_club_targets: dict[str, dict] = {}
        for day in sorted(by_day.keys()):
            rows = by_day[day]
            target = (rows[0].get("selected_target") or "").strip()
            if target.startswith(prefix + " "):
                if target in seen_targets:
                    continue
                scorers = _build_csv_scorers(rows)
                if scorers:
                    season_str = target[len(prefix) + 1 :].strip()
                    seen_targets[target] = {
                        "season": season_str,
                        "data": {"name": target, "scorers": scorers},
                    }
            elif (
                not is_intl
                and matcher
                and " (" in target
                and not any(target.startswith(p + " ") for p in all_prefixes)
            ):
                if target in seen_club_targets:
                    continue
                club_name = target.split(" (", 1)[0].strip()
                if not club_name or not _club_matches(club_name, matcher, effective_alias_map):
                    continue
                scorers = _build_csv_scorers(rows)
                if scorers:
                    seen_club_targets[target] = {
                        "club_name": club_name,
                        "data": {"name": target, "scorers": scorers},
                    }

        for item in wc_tournaments:
            target = str(item.get("selected_target") or "").strip()
            if not target.startswith(prefix + " ") or target in seen_targets:
                continue
            scorers = []
            for r in item.get("scorers", []):
                raw_pid = r.get("player_id")
                player_id = (
                    fetch_daily.normalize_entity_id(raw_pid) if raw_pid is not None else None
                )
                scorers.append(
                    {
                        "player_id": player_id,
                        "player_name": str(r.get("player_name") or "").strip(),
                        "club_name": str(r.get("club_name") or "").strip(),
                        "goals": int(float(r.get("goals") or 0)),
                        "appearances": int(float(r.get("appearances") or 0)),
                        "nationality": str(r.get("nationality") or "").strip(),
                    }
                )
            if scorers:
                season_str = target[len(prefix) + 1 :].strip()
                seen_targets[target] = {
                    "season": season_str,
                    "data": {"name": target, "scorers": scorers},
                }

        # Sort league-season / World Cup puzzles newest season first (e.g., 2025/26 -> 2012/13)
        ordered = sorted(seen_targets.values(), key=lambda x: x["season"], reverse=True)

        # Append matched club-era puzzles in configured transfer_clubs order, then alphabetically
        if seen_club_targets:
            used_club_targets: set[str] = set()
            for target_club in cfg.get("transfer_clubs", []):
                target_matcher = _build_club_matcher([target_club], effective_alias_map)
                for t_name in sorted(seen_club_targets.keys()):
                    c_item = seen_club_targets[t_name]
                    if t_name not in used_club_targets and _club_matches(
                        c_item["club_name"], target_matcher, effective_alias_map
                    ):
                        used_club_targets.add(t_name)
                        ordered.append(c_item)
            for t_name in sorted(seen_club_targets.keys()):
                if t_name not in used_club_targets:
                    used_club_targets.add(t_name)
                    ordered.append(seen_club_targets[t_name])

        puzzles = []
        for idx, item in enumerate(ordered, start=1):
            puzzles.append(
                {
                    "id": _slugify(item["data"]["name"]),
                    "puzzle_num": idx,
                    "data": item["data"],
                }
            )
        results[cfg["slug"]] = puzzles
    return results


def _load_supplemental_big5_club_transfers(root_dir: str) -> list[dict]:
    """Load verified supplemental Big-5 club transfer records from data/big5_supplemental_club_transfers.json."""
    sup_path = os.path.join(root_dir, "data", "big5_supplemental_club_transfers.json")
    if not os.path.isfile(sup_path):
        return []
    with open(sup_path, encoding="utf-8") as f:
        payload = json.load(f)
    clubs = payload.get("clubs") if isinstance(payload, dict) else None
    if not isinstance(clubs, list):
        return []
    return [c for c in clubs if isinstance(c, dict)]


def _load_top_transfers_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]] | None = None,
    club_index=None,
) -> dict[str, list[dict]]:
    """Build Top Transfers packs: club records for domestic/continental, nationality records for World Cup."""
    results: dict[str, list[dict]] = {}

    # 1. Club transfers
    club_csv = os.path.join(root_dir, "daily_transfer_games.csv")
    by_day_club: dict[int, list[dict]] = defaultdict(list)
    with open(club_csv, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day_club[day].append(row)

    # Deduplicate club puzzles by canonical club name (keep first occurrence in game_day order)
    club_puzzles_by_name: dict[str, dict] = {}
    seen_club_norms: set[str] = set()
    for day in sorted(by_day_club.keys()):
        rows = by_day_club[day]
        raw_club = (rows[0].get("selected_club") or "").strip()
        if not raw_club:
            continue
        club = alias_map.get(raw_club.lower()) or alias_map.get(_norm_text(raw_club)) or raw_club
        if club in club_puzzles_by_name:
            continue
        transfers = [
            {
                "player_id": fetch_daily.normalize_entity_id(r.get("player_id")),
                "player_name": (r.get("player_name") or "").strip(),
                "from_club_name": (r.get("from_club_name") or "").strip(),
                "to_club_name": (r.get("to_club_name") or "").strip(),
                "transfer_fee": (r.get("transfer_fee") or "0").strip(),
                "transfer_date": (r.get("transfer_date") or "").strip(),
            }
            for r in rows
        ]
        if transfers:
            club_puzzles_by_name[club] = {
                "mode": "club",
                "name": club,
                "transfers": transfers,
            }
            norm_club = _norm_text(club)
            if norm_club:
                seen_club_norms.add(norm_club)

    # Supplement with verified Big-5 clubs present in league_membership_index.json
    # but absent from daily_transfer_games.csv.
    supplemental_clubs = _load_supplemental_big5_club_transfers(root_dir)
    if supplemental_clubs:
        if club_index is None:
            club_index = fetch_daily._get_club_catalog_index()
        for entry in supplemental_clubs:
            raw_club = (entry.get("club_name") or "").strip()
            if not raw_club:
                continue
            dedupe_club = (
                alias_map.get(raw_club.lower()) or alias_map.get(_norm_text(raw_club)) or raw_club
            )
            canon_club, _ = fetch_daily._resolve_catalog_club(dedupe_club, club_index=club_index)
            resolved_name = canon_club or dedupe_club
            norm_resolved = _norm_text(resolved_name)
            if (
                resolved_name in club_puzzles_by_name
                or dedupe_club in club_puzzles_by_name
                or (norm_resolved and norm_resolved in seen_club_norms)
            ):
                continue
            raw_transfers = entry.get("transfers")
            if not isinstance(raw_transfers, list) or not raw_transfers:
                continue
            transfers = []
            for r in raw_transfers:
                if not isinstance(r, dict):
                    continue
                pname = (r.get("player_name") or "").strip()
                fee_raw = str(r.get("transfer_fee") or "0").strip()
                try:
                    fee_val = float(fee_raw)
                except ValueError:
                    continue
                if not pname or fee_val <= 0:
                    continue
                raw_from = (r.get("from_club_name") or "").strip()
                canon_from, _ = (
                    fetch_daily._resolve_catalog_club(raw_from, club_index=club_index)
                    if raw_from
                    else ("", None)
                )
                transfers.append(
                    {
                        "player_id": fetch_daily.normalize_entity_id(r.get("player_id")),
                        "player_name": pname,
                        "from_club_name": canon_from or raw_from,
                        "to_club_name": resolved_name,
                        "transfer_fee": fee_raw,
                        "transfer_date": (r.get("transfer_date") or "").strip(),
                    }
                )
            if transfers:
                club_puzzles_by_name[resolved_name] = {
                    "mode": "club",
                    "name": resolved_name,
                    "transfers": transfers,
                }
                if norm_resolved:
                    seen_club_norms.add(norm_resolved)

    for cfg in league_configs:
        if cfg.get("hub_type") == "international":
            continue
        matcher = (
            league_matchers[cfg["slug"]]
            if league_matchers and cfg["slug"] in league_matchers
            else _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
        )
        # Preserve configured club order first, then any extra alias matches alphabetically
        ordered_clubs: list[dict] = []
        used_names: set[str] = set()
        for target_club in cfg.get("transfer_clubs", []):
            target_matcher = _build_club_matcher([target_club], alias_map)
            for club_name, pdata in club_puzzles_by_name.items():
                if (
                    club_name not in used_names
                    and _club_matches(club_name, matcher, alias_map)
                    and _club_matches(club_name, target_matcher, alias_map)
                ):
                    used_names.add(club_name)
                    ordered_clubs.append(pdata)
        for club_name in sorted(club_puzzles_by_name.keys()):
            if club_name not in used_names and _club_matches(club_name, matcher, alias_map):
                used_names.add(club_name)
                ordered_clubs.append(club_puzzles_by_name[club_name])

        results[cfg["slug"]] = [
            {
                "id": _slugify(pdata["name"]),
                "puzzle_num": idx,
                "data": pdata,
            }
            for idx, pdata in enumerate(ordered_clubs, start=1)
        ]

    # 2. International (World Cup) nationality transfers
    nat_csv = os.path.join(root_dir, "daily_nationality_transfer_games.csv")
    by_day_nat: dict[int, list[dict]] = defaultdict(list)
    with open(nat_csv, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day_nat[day].append(row)

    nat_puzzles_by_name: dict[str, dict] = {}
    for day in sorted(by_day_nat.keys()):
        rows = by_day_nat[day]
        nation = (rows[0].get("selected_nationality") or "").strip()
        if not nation or nation in nat_puzzles_by_name:
            continue
        transfers = [
            {
                "player_id": fetch_daily.normalize_entity_id(r.get("player_id")),
                "player_name": (r.get("player_name") or "").strip(),
                "from_club_name": (r.get("from_club_name") or "").strip(),
                "to_club_name": (r.get("to_club_name") or "").strip(),
                "transfer_fee": (r.get("transfer_fee") or "0").strip(),
                "transfer_date": (r.get("transfer_date") or "").strip(),
            }
            for r in rows
        ]
        if transfers:
            nat_puzzles_by_name[nation] = {
                "mode": "nationality",
                "name": nation,
                "transfers": transfers,
            }

    # Filter to verified FIFA World Cup qualifying nations (excluding non-qualifiers like Mali),
    # ordering World Cup champion nations first and remaining qualifiers alphabetically.
    qualifier_set = set(WORLD_CUP_QUALIFIER_NATIONS)
    champ_order = {n: i for i, n in enumerate(WORLD_CUP_CHAMPION_NATIONS)}
    ordered_nations = sorted(
        (p for p in nat_puzzles_by_name.values() if p["name"] in qualifier_set),
        key=lambda p: (
            0 if p["name"] in champ_order else 1,
            champ_order.get(p["name"], 999),
            p["name"],
        ),
    )
    for cfg in league_configs:
        if cfg.get("hub_type") == "international":
            results[cfg["slug"]] = [
                {
                    "id": _slugify(pdata["name"]),
                    "puzzle_num": idx,
                    "data": pdata,
                }
                for idx, pdata in enumerate(ordered_nations, start=1)
            ]

    return results


def _load_linem_up_packs(root_dir: str, league_configs: list[dict]) -> dict[str, list[dict]]:
    """Build Lin'em Up packs filtered by competition_name, newest match first."""
    linem_json = os.path.join(root_dir, "data", "daily_linem_up_games.json")
    with open(linem_json, encoding="utf-8") as f:
        all_matches = json.load(f)

    for extra_name in ("world_cup_linem_up.json", "europa_league_linem_up.json"):
        extra_json = os.path.join(root_dir, "data", extra_name)
        if os.path.isfile(extra_json):
            with open(extra_json, encoding="utf-8") as f:
                extra_matches = json.load(f)
                if isinstance(extra_matches, list):
                    all_matches = [*all_matches, *extra_matches]

    by_comp: dict[str, list[dict]] = defaultdict(list)
    for m in all_matches:
        comp = (m.get("competition_name") or "").strip()
        if comp:
            by_comp[comp].append(m)

    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        comp_key = cfg.get("linem_up_comp", "")
        if not comp_key:
            results[cfg["slug"]] = []
            continue
        matches = sorted(
            by_comp.get(comp_key, []),
            key=lambda m: (m.get("date", ""), int(m.get("game_id", 0) or 0)),
            reverse=True,
        )
        seen_ids: set[int] = set()
        puzzles = []
        for m in matches:
            gid = int(m.get("game_id", 0) or 0)
            if gid and gid in seen_ids:
                continue
            if gid:
                seen_ids.add(gid)
            home_hidden = m.get("home_hidden_players", [])
            away_hidden = m.get("away_hidden_players", [])
            game_data = {
                "game_day": int(m.get("game_day", len(puzzles) + 1) or len(puzzles) + 1),
                "game_id": gid,
                "clash_name": m.get("clash_name", ""),
                "competition": m.get("competition", ""),
                "competition_name": m.get("competition_name", ""),
                "season": str(m.get("season", "")),
                "round": m.get("round", ""),
                "date": m.get("date", ""),
                "stadium": m.get("stadium", ""),
                "attendance": int(m.get("attendance", 0) or 0),
                "referee": m.get("referee", ""),
                "home_club_id": int(m.get("home_club_id", 0) or 0),
                "home_club_name": m.get("home_club_name", ""),
                "home_club_crest": m.get("home_club_crest", ""),
                "home_club_score": int(m.get("home_club_score", 0) or 0),
                "home_club_formation": m.get("home_club_formation", "4-3-3"),
                "away_club_id": int(m.get("away_club_id", 0) or 0),
                "away_club_name": m.get("away_club_name", ""),
                "away_club_crest": m.get("away_club_crest", ""),
                "away_club_score": int(m.get("away_club_score", 0) or 0),
                "away_club_formation": m.get("away_club_formation", "4-3-3"),
                "home_hidden_players": home_hidden,
                "away_hidden_players": away_hidden,
                "total_missing": len(home_hidden) + len(away_hidden),
                "home_lineup": m.get("home_lineup", []),
                "away_lineup": m.get("away_lineup", []),
            }
            puzzles.append(
                {
                    "id": str(gid) if gid else f"match-{len(puzzles) + 1}",
                    "match_id": str(gid) if gid else "",
                    "puzzle_num": len(puzzles) + 1,
                    "data": game_data,
                }
            )
        results[cfg["slug"]] = puzzles
    return results


def _load_transfer_destination_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]] | None = None,
    max_per_league: int = MAX_TRANSFER_DESTINATION_PUZZLES_PER_LEAGUE,
    club_index=None,
) -> dict[str, list[dict]]:
    """Build Transfer Destination packs filtered by league transfer_clubs or World Cup champion nations."""
    csv_path = os.path.join(root_dir, "daily_destination_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    # Pre-build cleaned puzzles once across all days, deduplicated by player_id / player_name
    all_puzzles: list[tuple[int, dict, set[str]]] = []
    seen_players: set[str] = set()
    normalized_alias_map = fetch_daily.build_normalized_club_alias_map(alias_map)
    if club_index is None:
        club_index = fetch_daily._get_club_catalog_index()
    for day in sorted(by_day.keys()):
        day_rows = by_day[day]
        first = day_rows[0]
        player_name = (first.get("player_name") or "").strip()
        if not player_name:
            continue
        pid = fetch_daily.normalize_entity_id(first.get("player_id"))
        dedupe_key = str(pid) if pid is not None else _norm_text(player_name)
        if dedupe_key in seen_players:
            continue
        seen_players.add(dedupe_key)

        cleaned = fetch_daily.clean_career_transfers(
            day_rows, alias_map, normalized_alias_map=normalized_alias_map
        )
        transfers = []
        clubs_touched: set[str] = set()
        for tr in cleaned:
            from_name, from_cid = fetch_daily._resolve_catalog_club(
                tr.get("from_club_name", ""), club_index=club_index
            )
            to_name, to_cid = fetch_daily._resolve_catalog_club(
                tr.get("to_club_name", ""), club_index=club_index
            )
            if not fetch_daily.is_numeric_entity_id(from_cid):
                raw_from = fetch_daily.normalize_entity_id(tr.get("from_club_id"))
                if fetch_daily.is_numeric_entity_id(raw_from):
                    from_cid = raw_from
            if not fetch_daily.is_numeric_entity_id(to_cid):
                raw_to = fetch_daily.normalize_entity_id(tr.get("to_club_id"))
                if fetch_daily.is_numeric_entity_id(raw_to):
                    to_cid = raw_to
            if from_name:
                clubs_touched.add(from_name)
            if to_name:
                clubs_touched.add(to_name)
            transfers.append(
                {
                    "transfer_date": tr.get("transfer_date_str", tr.get("transfer_date", "")),
                    "from_club_name": from_name,
                    "from_club_id": from_cid,
                    "to_club_name": to_name,
                    "to_club_id": to_cid,
                    "transfer_fee": float(tr.get("transfer_fee", 0.0) or 0.0),
                    "market_value_in_eur": float(tr.get("market_value_in_eur", 0.0) or 0.0),
                    "transfer_type": tr.get("transfer_type", ""),
                }
            )
        if not transfers:
            continue
        # Reverse transfers so the game runs from most recent club/transfer back to the first
        transfers.reverse()
        game_data = {
            "player_id": pid,
            "player_name": player_name,
            "nationality": (first.get("country_of_citizenship") or "").strip(),
            "position": (first.get("position") or "").strip(),
            "transfers": transfers,
        }
        all_puzzles.append((day, game_data, clubs_touched))

    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    qualifier_set = set(WORLD_CUP_QUALIFIER_NATIONS)
    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        slug = cfg["slug"]
        if cfg.get("hub_type") == "international":
            scored = [
                (
                    -len(game_data["transfers"]),
                    0 if game_data["nationality"] in champ_set else 1,
                    day,
                    game_data,
                )
                for day, game_data, _ in all_puzzles
                if game_data["nationality"] in qualifier_set
            ]
            scored.sort(key=lambda t: (t[0], t[1], t[2]))
            selected = scored[:max_per_league] if max_per_league > 0 else scored
            selected.sort(key=lambda t: (t[1], t[0], t[2]))
            matched = [g for _, _, _, g in selected]
        else:
            core_matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
            matcher = (
                league_matchers[slug]
                if league_matchers and slug in league_matchers
                else core_matcher
            )
            strict_scored: list[tuple[int, int, int, int, dict]] = []
            fallback_scored: list[tuple[int, int, int, int, dict]] = []
            for day, game_data, clubs_touched in all_puzzles:
                full_hits = sum(1 for c in clubs_touched if _club_matches(c, matcher, alias_map))
                if full_hits == 0:
                    continue
                core_hits = sum(
                    1 for c in clubs_touched if _club_matches(c, core_matcher, alias_map)
                )
                row_tuple = (-core_hits, -full_hits, -len(game_data["transfers"]), day, game_data)
                fallback_scored.append(row_tuple)
                if slug != "champions-league" or core_hits >= 1 or full_hits >= 2:
                    strict_scored.append(row_tuple)
            chosen = strict_scored if strict_scored else fallback_scored
            chosen.sort(key=lambda t: (t[0], t[1], t[2], t[3]))
            matched = [
                g for _, _, _, _, g in (chosen[:max_per_league] if max_per_league > 0 else chosen)
            ]
        results[slug] = [
            {
                "id": str(g["player_id"])
                if g["player_id"] is not None
                else _slugify(g["player_name"]),
                "puzzle_num": idx,
                "data": g,
            }
            for idx, g in enumerate(matched, start=1)
        ]
    return results


def _load_teammates_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]] | None = None,
    max_per_league: int = MAX_TEAMMATES_PUZZLES_PER_LEAGUE,
) -> dict[str, list[dict]]:
    """Build Teammates packs filtered by league transfer_clubs or World Cup champion nations."""
    from scripts.dataset_source_loader import load_delta_portraits

    portraits_delta = load_delta_portraits(root_dir=root_dir)
    fallback_portrait_url = "/assets/player-fallback.svg"

    def _resolve_portrait(raw_pid, existing_url: str = "") -> str:
        if raw_pid is not None:
            rec = portraits_delta.get(str(raw_pid).strip())
            if isinstance(rec, dict):
                wm_url = str(rec.get("image_url") or "").strip()
                if wm_url and "transfermarkt.technology" not in wm_url.lower():
                    return wm_url
        cleaned = str(existing_url or "").strip()
        if (
            cleaned
            and "transfermarkt.technology" not in cleaned.lower()
            and "default.jpg" not in cleaned.lower()
        ):
            return cleaned
        return fallback_portrait_url

    csv_path = os.path.join(root_dir, "daily_teammates_games.csv")
    all_puzzles: list[tuple[int, dict, set[str]]] = []
    seen_players: set[str] = set()

    with open(csv_path, encoding="utf-8") as f:
        rows = sorted(csv.DictReader(f), key=lambda r: int(r.get("game_day", 0) or 0))

    for row in rows:
        day = int(row.get("game_day", 0) or 0)
        pid = int(row.get("player_id", 0) or 0)
        name = (row.get("name") or "").strip()
        if not name:
            continue
        dedupe_key = str(pid) if pid else _norm_text(name)
        if dedupe_key in seen_players:
            continue
        seen_players.add(dedupe_key)

        teammates = json.loads(row.get("teammates", "[]"))
        clubs_touched: set[str] = set()
        for tm in teammates:
            nat = str(tm.get("nationality", "") or "").strip()
            tm["flag"] = fetch_daily.get_flag_emoji(nat) if nat else ""
            tm["image_url"] = _resolve_portrait(tm.get("player_id"), tm.get("image_url", ""))
            raw_clubs = tm.get("shared_clubs", [])
            if isinstance(raw_clubs, list):
                for c in raw_clubs:
                    if c:
                        clubs_touched.add(str(c).strip())
            elif isinstance(raw_clubs, str) and raw_clubs.strip():
                for c in re.split(r"[|,;]", raw_clubs):
                    if c.strip():
                        clubs_touched.add(c.strip())

        game_data = {
            "game_day": day,
            "main_player": {
                "player_id": pid,
                "name": name,
                "nationality": (row.get("nationality") or "").strip(),
                "position": (row.get("position") or "").strip(),
                "peak_value_eur": int(float(row.get("peak_value_eur", 0) or 0)),
                "image_url": _resolve_portrait(pid, row.get("image_url") or ""),
            },
            "teammates": teammates,
        }
        all_puzzles.append((day, game_data, clubs_touched))

    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    qualifier_set = set(WORLD_CUP_QUALIFIER_NATIONS)
    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        slug = cfg["slug"]
        if cfg.get("hub_type") == "international":
            scored = []
            for day, game_data, _ in all_puzzles:
                nat = game_data["main_player"]["nationality"]
                if nat not in qualifier_set:
                    continue
                qual_tm_hits = sum(
                    1 for tm in game_data["teammates"] if tm.get("nationality") in qualifier_set
                )
                scored.append(
                    (
                        -qual_tm_hits,
                        -game_data["main_player"]["peak_value_eur"],
                        0 if nat in champ_set else 1,
                        day,
                        game_data,
                    )
                )
            scored.sort(key=lambda t: (t[0], t[1], t[2], t[3]))
            selected = scored[:max_per_league] if max_per_league > 0 else scored
            selected.sort(key=lambda t: (t[2], t[0], t[1], t[3]))
            matched = [g for _, _, _, _, g in selected]
        else:
            core_matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
            matcher = (
                league_matchers[slug]
                if league_matchers and slug in league_matchers
                else core_matcher
            )
            strict_scored: list[tuple[int, int, int, int, dict]] = []
            fallback_scored: list[tuple[int, int, int, int, dict]] = []
            for day, game_data, clubs_touched in all_puzzles:
                full_hits = sum(1 for c in clubs_touched if _club_matches(c, matcher, alias_map))
                if full_hits == 0:
                    continue
                core_hits = sum(
                    1 for c in clubs_touched if _club_matches(c, core_matcher, alias_map)
                )
                row_tuple = (
                    -core_hits,
                    -full_hits,
                    -game_data["main_player"]["peak_value_eur"],
                    day,
                    game_data,
                )
                fallback_scored.append(row_tuple)
                if slug != "champions-league" or core_hits >= 1 or full_hits >= 2:
                    strict_scored.append(row_tuple)
            chosen = strict_scored if strict_scored else fallback_scored
            chosen.sort(key=lambda t: (t[0], t[1], t[2], t[3]))
            matched = [
                g for _, _, _, _, g in (chosen[:max_per_league] if max_per_league > 0 else chosen)
            ]
        results[slug] = [
            {
                "id": str(g["main_player"]["player_id"])
                if g["main_player"]["player_id"]
                else _slugify(g["main_player"]["name"]),
                "puzzle_num": idx,
                "data": g,
            }
            for idx, g in enumerate(matched, start=1)
        ]
    return results


def _parse_passport_fc_entries(root_dir: str) -> list[tuple[int, int, int, dict]]:
    """Parse deduplicated Passport FC puzzles as (qual_hits, champ_hits, day, game_data)."""
    csv_path = os.path.join(root_dir, "daily_passport_fc_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    qualifier_set = set(WORLD_CUP_QUALIFIER_NATIONS)
    entries: list[tuple[int, int, int, dict]] = []
    seen_sigs: set[tuple] = set()

    for day in sorted(by_day.keys()):
        rows = sorted(by_day[day], key=lambda x: int(x.get("step_number", 1) or 1))
        if not rows:
            continue
        club = (rows[0].get("club") or "").strip()
        nats = tuple((r.get("nationality") or "").strip() for r in rows)
        sig = (club, nats)
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)

        steps = []
        qual_hits = 0
        champ_hits = 0
        for r in rows:
            raw_v_players = json.loads(r.get("valid_players", "[]") or "[]")
            raw_v_ids = json.loads(r.get("valid_player_ids", "[]") or "[]")
            if isinstance(raw_v_ids, list) and len(raw_v_ids) == len(raw_v_players) and raw_v_ids:
                v_players, v_player_ids = fetch_daily._dedupe_players_by_id(
                    raw_v_players, raw_v_ids
                )
            else:
                v_players = fetch_daily._dedupe_canonical_names(raw_v_players)
                v_player_ids = []
            s_players = fetch_daily._dedupe_canonical_names(
                json.loads(r.get("sample_players", "[]") or "[]")
            )
            p_size = len(v_players) if v_players else int(r.get("pool_size", 0) or 0)
            step_nat = (r.get("nationality") or "").strip()
            if step_nat in qualifier_set:
                qual_hits += 1
            if step_nat in champ_set:
                champ_hits += 1
            step_obj = {
                "step_number": int(r.get("step_number", 1) or 1),
                "difficulty": (r.get("difficulty") or "").strip(),
                "nationality": step_nat,
                "pool_size": p_size,
                "valid_players": v_players,
                "valid_player_ids": v_player_ids,
            }
            # passport_fc engine falls back to deduped valid_players[:3] when sample_players is omitted;
            # keep chunk payloads under the 16 KiB gzip budget by omitting redundant sample_players.
            dedup_prefix: list[str] = []
            seen_prefix: set[str] = set()
            for vp_name in v_players:
                vp_key = str(vp_name or "").strip().lower()
                if vp_key and vp_key not in seen_prefix:
                    seen_prefix.add(vp_key)
                    dedup_prefix.append(vp_name)
                    if len(dedup_prefix) >= 3:
                        break
            if s_players and s_players != dedup_prefix:
                step_obj["sample_players"] = s_players
            steps.append(step_obj)
        game_data = {
            "club": club,
            "total_steps": int(rows[0].get("total_steps", len(steps)) or len(steps)),
            "steps": steps,
        }
        entries.append((qual_hits, champ_hits, day, game_data))
    return entries


def _load_passport_fc_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]],
    max_per_league: int = MAX_PASSPORT_FC_PUZZLES_PER_LEAGUE,
) -> dict[str, list[dict]]:
    """Build Passport FC packs for all 7 hubs (domestic/CL by club, World Cup by qualifier nations)."""
    entries = _parse_passport_fc_entries(root_dir)
    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        slug = cfg["slug"]
        if cfg.get("hub_type") == "international":
            wc_entries = [(-qh, -ch, day, g) for qh, ch, day, g in entries if qh >= 2]
            wc_entries.sort(key=lambda t: (t[0], t[1], t[2]))
            selected_wc = wc_entries[:max_per_league] if max_per_league > 0 else wc_entries
            results[slug] = [
                {
                    "id": f"{_slugify(g['club'])}-{idx}",
                    "puzzle_num": idx,
                    "data": g,
                }
                for idx, (_, _, _, g) in enumerate(selected_wc, start=1)
            ]
        else:
            core_matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
            matcher = league_matchers.get(slug) or core_matcher
            scored: list[tuple[int, int, dict]] = []
            for _, _, day, g in entries:
                if not _club_matches(g["club"], matcher, alias_map):
                    continue
                is_core = 0 if _club_matches(g["club"], core_matcher, alias_map) else 1
                scored.append((is_core, day, g))
            scored.sort(key=lambda t: (t[0], t[1]))
            selected = scored[:max_per_league] if max_per_league > 0 else scored
            results[slug] = [
                {
                    "id": f"{_slugify(g['club'])}-{idx}",
                    "puzzle_num": idx,
                    "data": g,
                }
                for idx, (_, _, g) in enumerate(selected, start=1)
            ]
    return results


def _extract_this_and_that_clubs(stmt_a: str, stmt_b: str) -> list[str]:
    clubs: list[str] = []
    for stmt in (stmt_a, stmt_b):
        m = re.search(r"Played for (.+)$", stmt)
        if m:
            clubs.append(m.group(1).strip())
    return clubs


def _load_this_and_that_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]],
    max_per_league: int = MAX_THIS_AND_THAT_PUZZLES_PER_LEAGUE,
) -> dict[str, list[dict]]:
    """Build This & That packs for all 7 hubs."""
    csv_path = os.path.join(root_dir, "daily_this_and_that_games.csv")
    all_entries: list[tuple[int, dict, list[str]]] = []
    seen_sigs: set[tuple[str, str]] = set()

    with open(csv_path, encoding="utf-8") as f:
        rows = sorted(csv.DictReader(f), key=lambda r: int(r.get("game_day", 0) or 0))

    for row in rows:
        day = int(row.get("game_day", 0) or 0)
        category = (row.get("category") or "club_club").strip()
        stmt_a = (row.get("statement_a") or "").strip()
        stmt_b = (row.get("statement_b") or "").strip()
        sig = (stmt_a, stmt_b)
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)

        raw_names = json.loads(row.get("answer_names", "[]"))
        raw_valid_ids = json.loads(row.get("valid_player_ids", "[]") or "[]")
        answer_names, valid_player_ids = fetch_daily._dedupe_canonical_names_with_ids(
            raw_names, raw_valid_ids
        )
        raw_details = json.loads(row.get("answer_details", "[]"))
        answer_details = fetch_daily.dedupe_canonical_records(raw_details, name_key="name")
        for detail in answer_details:
            if isinstance(detail, dict) and detail.get("player_id") is not None:
                detail["player_id"] = fetch_daily.normalize_entity_id(detail.get("player_id"))
        if not answer_names:
            continue

        stmt_a_pt = (
            row.get("statement_a_pt") or ""
        ).strip() or fetch_daily.translate_this_and_that_statement_pt(stmt_a)
        stmt_b_pt = (
            row.get("statement_b_pt") or ""
        ).strip() or fetch_daily.translate_this_and_that_statement_pt(stmt_b)

        game_data = {
            "category": category,
            "statement_a": stmt_a,
            "statement_b": stmt_b,
            "statement_a_es": (row.get("statement_a_es") or "").strip(),
            "statement_b_es": (row.get("statement_b_es") or "").strip(),
            "statement_a_pt": stmt_a_pt,
            "statement_b_pt": stmt_b_pt,
            "total_answers": len(answer_names),
            "answer_names": answer_names,
            "answer_details": answer_details,
        }
        if valid_player_ids:
            game_data["valid_player_ids"] = valid_player_ids
        all_entries.append((day, game_data, _extract_this_and_that_clubs(stmt_a, stmt_b)))

    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        slug = cfg["slug"]
        if cfg.get("hub_type") == "international":
            wc_scored: list[tuple[int, int, int, dict]] = []
            for day, g, _ in all_entries:
                if g["category"] != "club_nation":
                    continue
                combined_stmt = f"{g['statement_a']} {g['statement_b']}"
                if not _WORLD_CUP_QUALIFIER_NATION_OR_DEMONYM_RE.search(combined_stmt):
                    continue
                is_champ = 0 if _WORLD_CUP_NATION_OR_DEMONYM_RE.search(combined_stmt) else 1
                wc_scored.append((is_champ, -len(g["answer_names"]), day, g))
            wc_scored.sort(key=lambda t: (t[0], t[1], t[2]))
            selected_wc = wc_scored[:max_per_league] if max_per_league > 0 else wc_scored
            results[slug] = [
                {
                    "id": f"club-nation-{idx}",
                    "puzzle_num": idx,
                    "data": g,
                }
                for idx, (_, _, _, g) in enumerate(selected_wc, start=1)
            ]
        else:
            core_matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
            matcher = league_matchers.get(slug) or core_matcher
            strict_scored: list[tuple[int, int, int, dict]] = []
            fallback_scored: list[tuple[int, int, int, dict]] = []
            for day, g, clubs in all_entries:
                full_hits = sum(1 for c in clubs if _club_matches(c, matcher, alias_map))
                if full_hits == 0:
                    continue
                core_hits = sum(1 for c in clubs if _club_matches(c, core_matcher, alias_map))
                row_tuple = (-core_hits, -full_hits, day, g)
                fallback_scored.append(row_tuple)
                if slug != "champions-league" or core_hits >= 1 or full_hits >= 2:
                    strict_scored.append(row_tuple)
            chosen = strict_scored if strict_scored else fallback_scored
            chosen.sort(key=lambda t: (t[0], t[1], t[2]))
            selected = chosen[:max_per_league] if max_per_league > 0 else chosen
            results[slug] = [
                {
                    "id": f"{slug}-tat-{idx}",
                    "puzzle_num": idx,
                    "data": g,
                }
                for idx, (_, _, _, g) in enumerate(selected, start=1)
            ]
    return results


def _load_club_connect_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]],
    club_index=None,
) -> dict[str, list[dict]]:
    """Build Club Connect packs from daily_transfer_games.csv for domestic/CL hubs."""
    club_csv = os.path.join(root_dir, "daily_transfer_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(club_csv, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    club_puzzles_by_name: dict[str, dict] = {}
    seen_club_norms: set[str] = set()
    if club_index is None:
        club_index = fetch_daily._get_club_catalog_index()
    player_index = fetch_daily._get_player_catalog_index()

    def _resolve_cc_player_id(row: dict, player_name: str):
        pid = fetch_daily.normalize_entity_id(row.get("player_id"))
        if pid is None and player_name:
            pid = fetch_daily._resolve_single_catalog_player_id(
                player_name, player_index=player_index
            )
        return pid

    for day in sorted(by_day.keys()):
        rows = sorted(by_day[day], key=lambda r: float(r.get("transfer_fee", 0) or 0))
        if not rows:
            continue
        raw_club = (rows[0].get("selected_club") or "").strip()
        if not raw_club:
            continue
        dedupe_club = (
            alias_map.get(raw_club.lower()) or alias_map.get(_norm_text(raw_club)) or raw_club
        )
        if dedupe_club in club_puzzles_by_name:
            continue
        canon_club, club_id = fetch_daily._resolve_catalog_club(dedupe_club, club_index=club_index)
        players = []
        for r in rows[:5]:
            pname = (r.get("player_name") or "").strip()
            players.append(
                {
                    "player_id": _resolve_cc_player_id(r, pname),
                    "player_name": pname,
                    "from_club_name": (r.get("from_club_name") or "").strip(),
                    "transfer_fee": float(r.get("transfer_fee", 0) or 0),
                    "transfer_date": (r.get("transfer_date") or "").strip(),
                }
            )
        if players:
            club_puzzles_by_name[dedupe_club] = {
                "club": canon_club,
                "club_id": club_id,
                "players": players,
            }
            for nm in (dedupe_club, canon_club):
                norm_nm = _norm_text(nm)
                if norm_nm:
                    seen_club_norms.add(norm_nm)

    # Supplement with verified Big-5 clubs present in league_membership_index.json
    # but absent from daily_transfer_games.csv.
    for entry in _load_supplemental_big5_club_transfers(root_dir):
        raw_club = (entry.get("club_name") or "").strip()
        if not raw_club:
            continue
        dedupe_club = (
            alias_map.get(raw_club.lower()) or alias_map.get(_norm_text(raw_club)) or raw_club
        )
        canon_club, club_id = fetch_daily._resolve_catalog_club(dedupe_club, club_index=club_index)
        resolved_name = canon_club or dedupe_club
        norm_resolved = _norm_text(resolved_name)
        if (
            resolved_name in club_puzzles_by_name
            or dedupe_club in club_puzzles_by_name
            or (norm_resolved and norm_resolved in seen_club_norms)
        ):
            continue
        raw_transfers = entry.get("transfers")
        if not isinstance(raw_transfers, list) or not raw_transfers:
            continue
        valid_rows: list[tuple[float, dict]] = []
        for r in raw_transfers:
            if not isinstance(r, dict):
                continue
            pname = (r.get("player_name") or "").strip()
            try:
                fee_val = float(r.get("transfer_fee", 0) or 0)
            except (TypeError, ValueError):
                continue
            if not pname or fee_val <= 0:
                continue
            valid_rows.append((fee_val, r))
        valid_rows.sort(key=lambda item: item[0])
        players = []
        for fee_val, r in valid_rows[:5]:
            pname = (r.get("player_name") or "").strip()
            raw_from = (r.get("from_club_name") or "").strip()
            canon_from, _ = (
                fetch_daily._resolve_catalog_club(raw_from, club_index=club_index)
                if raw_from
                else ("", None)
            )
            players.append(
                {
                    "player_id": _resolve_cc_player_id(r, pname),
                    "player_name": pname,
                    "from_club_name": canon_from or raw_from,
                    "transfer_fee": fee_val,
                    "transfer_date": (r.get("transfer_date") or "").strip(),
                }
            )
        if players:
            club_puzzles_by_name[resolved_name] = {
                "club": canon_club,
                "club_id": club_id,
                "players": players,
            }
            if norm_resolved:
                seen_club_norms.add(norm_resolved)

    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        if cfg.get("hub_type") == "international":
            continue
        slug = cfg["slug"]
        matcher = league_matchers.get(slug) or _build_club_matcher(
            cfg.get("transfer_clubs", []), alias_map
        )
        ordered_clubs: list[dict] = []
        used_names: set[str] = set()
        for target_club in cfg.get("transfer_clubs", []):
            target_matcher = _build_club_matcher([target_club], alias_map)
            for club_name, pdata in club_puzzles_by_name.items():
                if (
                    club_name not in used_names
                    and _club_matches(club_name, matcher, alias_map)
                    and _club_matches(club_name, target_matcher, alias_map)
                ):
                    used_names.add(club_name)
                    ordered_clubs.append(pdata)
        for club_name in sorted(club_puzzles_by_name.keys()):
            if club_name not in used_names and _club_matches(club_name, matcher, alias_map):
                used_names.add(club_name)
                ordered_clubs.append(club_puzzles_by_name[club_name])

        results[slug] = [
            {
                "id": _slugify(pdata["club"]),
                "puzzle_num": idx,
                "data": pdata,
            }
            for idx, pdata in enumerate(ordered_clubs, start=1)
        ]
    return results


def _load_player_chain_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]],
    max_per_league: int = MAX_PLAYER_CHAIN_PUZZLES_PER_LEAGUE,
) -> dict[str, list[dict]]:
    """Build compact Player Chain packs for all 7 hubs (capped per league to respect hosting budget)."""
    csv_path = os.path.join(root_dir, "daily_player_chain_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    candidates: list[tuple[int, str, str, list[str], list[dict]]] = []
    seen_sigs: set[tuple] = set()
    for day in sorted(by_day.keys()):
        rows = sorted(by_day[day], key=lambda x: int(x.get("step_number", 1) or 1))
        if not rows:
            continue
        first = rows[0]
        target_player = (first.get("target_player") or "").strip()
        if not target_player:
            continue
        step_clubs = [(r.get("club") or "").strip() for r in rows]
        sig = (_norm_text(target_player), tuple(step_clubs))
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)
        target_nationality = (first.get("target_nationality") or "").strip()
        candidates.append(
            (day, target_player, target_nationality, [c for c in step_clubs if c], rows)
        )

    materialized_by_day: dict[int, dict] = {}

    def _materialize_game_data(
        day: int, target_player: str, target_nationality: str, rows: list[dict]
    ) -> dict:
        cached = materialized_by_day.get(day)
        if cached is not None:
            return cached
        first = rows[0]
        steps = []
        for r in rows:
            raw_vp = json.loads(r.get("valid_players", "[]"))
            raw_vp_ids = json.loads(r.get("valid_player_ids", "[]") or "[]")
            valid_players, valid_player_ids = fetch_daily._dedupe_canonical_names_with_ids(
                raw_vp, raw_vp_ids
            )
            step_obj = {
                "step_number": int(r.get("step_number", 1) or 1),
                "new_constraint": (r.get("new_constraint") or "").strip(),
                "club": (r.get("club") or "").strip(),
                "active_constraints": json.loads(r.get("active_constraints", "[]")),
                "active_clubs": json.loads(r.get("active_clubs", "[]")),
                "valid_players": valid_players,
            }
            if valid_player_ids:
                step_obj["valid_player_ids"] = valid_player_ids
            steps.append(step_obj)
        game_data = {
            "target_player": target_player,
            "target_player_id": fetch_daily.normalize_entity_id(first.get("target_player_id")),
            "target_nationality": target_nationality,
            "target_position": (first.get("target_position") or "").strip(),
            "total_steps": int(first.get("total_steps", len(steps)) or len(steps)),
            "steps": steps,
        }
        materialized_by_day[day] = game_data
        return game_data

    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    qualifier_set = set(WORLD_CUP_QUALIFIER_NATIONS)
    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        slug = cfg["slug"]
        if cfg.get("hub_type") == "international":
            champ_pool = sorted(
                (
                    (0, day, tp, tnat, rows)
                    for day, tp, tnat, _, rows in candidates
                    if tnat in champ_set
                ),
                key=lambda t: t[1],
            )
            non_champ_pool = sorted(
                (
                    (1, day, tp, tnat, rows)
                    for day, tp, tnat, _, rows in candidates
                    if tnat in qualifier_set and tnat not in champ_set
                ),
                key=lambda t: t[1],
            )
            if max_per_league > 0:
                non_champ_target = (
                    min(len(non_champ_pool), max(1, max_per_league // 5)) if non_champ_pool else 0
                )
                champ_target = min(len(champ_pool), max_per_league - non_champ_target)
                remaining = max_per_league - champ_target - non_champ_target
                if remaining > 0:
                    extra_champ = min(len(champ_pool) - champ_target, remaining)
                    champ_target += extra_champ
                    remaining -= extra_champ
                if remaining > 0:
                    extra_non_champ = min(len(non_champ_pool) - non_champ_target, remaining)
                    non_champ_target += extra_non_champ
                selected = champ_pool[:champ_target] + non_champ_pool[:non_champ_target]
            else:
                selected = champ_pool + non_champ_pool
        else:
            matcher = league_matchers.get(slug) or _build_club_matcher(
                cfg.get("transfer_clubs", []), alias_map
            )
            scored = []
            for day, tp, tnat, clubs, rows in candidates:
                hits = sum(1 for c in clubs if _club_matches(c, matcher, alias_map))
                if hits > 0:
                    scored.append((-hits, day, tp, tnat, rows))
            scored.sort(key=lambda t: (t[0], t[1]))
            selected = scored[:max_per_league] if max_per_league > 0 else scored
        results[slug] = [
            {
                "id": f"{_slugify(tp)}-{idx}",
                "puzzle_num": idx,
                "data": _materialize_game_data(day, tp, tnat, rows),
            }
            for idx, (_, day, tp, tnat, rows) in enumerate(selected, start=1)
        ]
    return results


def _load_played_with_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]],
    max_per_league: int = MAX_PLAYED_WITH_PUZZLES_PER_LEAGUE,
) -> dict[str, list[dict]]:
    """Build Played With packs from daily_played_with_games.csv for all 7 hubs."""
    csv_path = os.path.join(root_dir, "daily_played_with_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    all_puzzles: list[tuple[int, dict, set[str]]] = []
    seen_players: set[str] = set()
    for day in sorted(by_day.keys()):
        rows = sorted(by_day[day], key=lambda x: int(x.get("step_number", 1) or 1))
        if not rows:
            continue
        first = rows[0]
        mystery_player = (first.get("mystery_player") or "").strip()
        if not mystery_player:
            continue
        mid = fetch_daily.normalize_entity_id(first.get("mystery_id"))
        dedupe_key = str(mid) if mid is not None else _norm_text(mystery_player)
        if dedupe_key in seen_players:
            continue
        seen_players.add(dedupe_key)

        steps = []
        clubs_touched: set[str] = set()
        for r in rows:
            shared_c = json.loads(r.get("shared_clubs", "[]"))
            for c in shared_c:
                if c:
                    clubs_touched.add(str(c).strip())
            steps.append(
                {
                    "step_number": int(r.get("step_number", 1) or 1),
                    "clue_tier": (r.get("clue_tier") or "").strip(),
                    "teammate_name": (r.get("teammate_name") or "").strip(),
                    "teammate_id": fetch_daily.normalize_entity_id(r.get("teammate_id")),
                    "teammate_nationality": (r.get("teammate_nationality") or "").strip(),
                    "shared_clubs": shared_c,
                    "appearances_together": int(r.get("appearances_together", 0) or 0),
                }
            )
        if not steps:
            continue
        game_data = {
            "mystery_player": mystery_player,
            "mystery_id": mid,
            "mystery_nationality": (first.get("mystery_nationality") or "").strip(),
            "mystery_position": (first.get("mystery_position") or "").strip(),
            "mystery_peak_value": int(float(first.get("mystery_peak_value", 0) or 0)),
            "total_steps": int(first.get("total_steps", len(steps)) or len(steps)),
            "steps": steps,
        }
        all_puzzles.append((day, game_data, clubs_touched))

    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    qualifier_set = set(WORLD_CUP_QUALIFIER_NATIONS)
    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        slug = cfg["slug"]
        if cfg.get("hub_type") == "international":
            scored = []
            for day, g, _ in all_puzzles:
                nat = g["mystery_nationality"]
                if nat not in qualifier_set:
                    continue
                qual_step_hits = sum(
                    1 for st in g["steps"] if st.get("teammate_nationality") in qualifier_set
                )
                scored.append(
                    (
                        -qual_step_hits,
                        -g["mystery_peak_value"],
                        0 if nat in champ_set else 1,
                        day,
                        g,
                    )
                )
            scored.sort(key=lambda t: (t[0], t[1], t[2], t[3]))
            selected = scored[:max_per_league] if max_per_league > 0 else scored
            selected.sort(key=lambda t: (t[2], t[0], t[1], t[3]))
            matched = [g for _, _, _, _, g in selected]
        else:
            core_matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
            matcher = league_matchers.get(slug) or core_matcher
            strict_scored: list[tuple[int, int, int, int, dict]] = []
            fallback_scored: list[tuple[int, int, int, int, dict]] = []
            for day, g, clubs in all_puzzles:
                full_hits = sum(1 for c in clubs if _club_matches(c, matcher, alias_map))
                if full_hits == 0:
                    continue
                core_hits = sum(1 for c in clubs if _club_matches(c, core_matcher, alias_map))
                row_tuple = (-core_hits, -full_hits, -g["mystery_peak_value"], day, g)
                fallback_scored.append(row_tuple)
                if slug != "champions-league" or core_hits >= 1 or full_hits >= 2:
                    strict_scored.append(row_tuple)
            chosen = strict_scored if strict_scored else fallback_scored
            chosen.sort(key=lambda t: (t[0], t[1], t[2], t[3]))
            matched = [
                g for _, _, _, _, g in (chosen[:max_per_league] if max_per_league > 0 else chosen)
            ]
        results[slug] = [
            {
                "id": str(g["mystery_id"])
                if g["mystery_id"] is not None
                else _slugify(g["mystery_player"]),
                "puzzle_num": idx,
                "data": g,
            }
            for idx, g in enumerate(matched, start=1)
        ]
    return results


def _extract_anyone_but_clubs(labels: list[str]) -> set[str]:
    clubs: set[str] = set()
    for lbl in labels:
        m_both = re.search(r"Played for BOTH (.+?) & (.+)$", lbl)
        if m_both:
            clubs.add(m_both.group(1).strip())
            clubs.add(m_both.group(2).strip())
            continue
        m_who = re.search(r"who played for (.+)$", lbl)
        if m_who:
            clubs.add(m_who.group(1).strip())
            continue
        m_paren = re.search(r"Played for (.+?) \(", lbl)
        if m_paren:
            clubs.add(m_paren.group(1).strip())
    return clubs


def _load_anyone_but_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]],
    max_per_league: int = MAX_ANYONE_BUT_PUZZLES_PER_LEAGUE,
) -> dict[str, list[dict]]:
    """Build Anyone But packs from daily_anyone_but_games.csv for all 7 hubs."""
    csv_path = os.path.join(root_dir, "daily_anyone_but_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    all_puzzles: list[tuple[int, dict, set[str], int, int]] = []
    seen_players: set[str] = set()
    for day in sorted(by_day.keys()):
        rows = sorted(by_day[day], key=lambda x: int(x.get("table_number", 1) or 1))
        if not rows:
            continue
        first = rows[0]
        excluded_player = (first.get("excluded_player") or "").strip()
        if not excluded_player:
            continue
        raw_excl_id = fetch_daily.normalize_entity_id(first.get("excluded_player_id"))
        excl_id = raw_excl_id if raw_excl_id is not None else 0
        dedupe_key = str(excl_id) if excl_id else _norm_text(excluded_player)
        if dedupe_key in seen_players:
            continue
        seen_players.add(dedupe_key)

        tables = []
        labels = []
        for r in rows:
            label = (r.get("table_label") or "").strip()
            label_es = (r.get("table_label_es") or "").strip() or localize_anyone_but_label(
                label, "es"
            )
            label_pt = (r.get("table_label_pt") or "").strip() or localize_anyone_but_label(
                label, "pt"
            )
            labels.append(label)
            raw_answers = json.loads(r.get("answers", "[]"))
            raw_answer_ids = json.loads(r.get("answer_player_ids", "[]") or "[]")
            answers, answer_player_ids = fetch_daily._dedupe_canonical_names_with_ids(
                raw_answers, raw_answer_ids
            )
            tbl_obj = {
                "table_number": int(r.get("table_number", 1) or 1),
                "label": label,
                "label_es": label_es,
                "label_pt": label_pt,
                "answer_count": len(answers),
                "answers": answers,
            }
            if answer_player_ids:
                tbl_obj["answer_player_ids"] = answer_player_ids
            tables.append(tbl_obj)
        if not tables:
            continue
        clubs = _extract_anyone_but_clubs(labels)
        qual_table_hits = sum(1 for lbl in labels if _WORLD_CUP_QUALIFIER_DEMONYM_RE.search(lbl))
        champ_table_hits = sum(1 for lbl in labels if _WORLD_CUP_DEMONYM_RE.search(lbl))
        game_data = {
            "excluded_player": excluded_player,
            "excluded_player_id": excl_id,
            "total_tables": int(first.get("total_tables", len(tables)) or len(tables)),
            "tables": tables,
        }
        all_puzzles.append((day, game_data, clubs, qual_table_hits, champ_table_hits))

    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        slug = cfg["slug"]
        if cfg.get("hub_type") == "international":
            scored = [
                (-qual_hits, -champ_hits, day, g)
                for day, g, _, qual_hits, champ_hits in all_puzzles
                if qual_hits >= 2
            ]
            scored.sort(key=lambda t: (t[0], t[1], t[2]))
            matched = [
                g for _, _, _, g in (scored[:max_per_league] if max_per_league > 0 else scored)
            ]
        else:
            core_matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
            matcher = league_matchers.get(slug) or core_matcher
            strict_scored: list[tuple[int, int, int, dict]] = []
            fallback_scored: list[tuple[int, int, int, dict]] = []
            for day, g, clubs, _, _ in all_puzzles:
                full_hits = sum(1 for c in clubs if _club_matches(c, matcher, alias_map))
                if full_hits == 0:
                    continue
                core_hits = sum(1 for c in clubs if _club_matches(c, core_matcher, alias_map))
                row_tuple = (-core_hits, -full_hits, day, g)
                fallback_scored.append(row_tuple)
                if slug != "champions-league" or core_hits >= 1 or full_hits >= 2:
                    strict_scored.append(row_tuple)
            chosen = strict_scored if strict_scored else fallback_scored
            chosen.sort(key=lambda t: (t[0], t[1], t[2]))
            matched = [
                g for _, _, _, g in (chosen[:max_per_league] if max_per_league > 0 else chosen)
            ]
        results[slug] = [
            {
                "id": str(g["excluded_player_id"])
                if g["excluded_player_id"]
                else _slugify(g["excluded_player"]),
                "puzzle_num": idx,
                "data": g,
            }
            for idx, g in enumerate(matched, start=1)
        ]
    return results


def _load_more_or_less_packs(
    root_dir: str,
    league_configs: list[dict],
    alias_map: dict[str, str],
    league_matchers: dict[str, set[str]],
) -> dict[str, list[dict]]:
    stats_path = os.path.join(root_dir, "data", "player_career_stats_summary.json")
    if not os.path.isfile(stats_path):
        return {cfg["slug"]: [] for cfg in league_configs}

    eligible = more_or_less_generator.load_eligible_profiles(stats_path)
    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    qualifier_set = set(WORLD_CUP_QUALIFIER_NATIONS)
    results: dict[str, list[dict]] = {}

    for cfg in league_configs:
        slug = cfg["slug"]
        if cfg.get("hub_type") == "international":
            pool = sorted(
                (p for p in eligible if p.get("nationality") in qualifier_set),
                key=lambda p: (
                    0 if p.get("nationality") in champ_set else 1,
                    int(p.get("player_id") or 0),
                ),
            )
        else:
            matcher = league_matchers.get(slug) or _build_club_matcher(
                cfg.get("transfer_clubs", []), alias_map
            )
            pool = [
                p
                for p in eligible
                if any(_club_matches(c, matcher, alias_map) for c in (p.get("clubs") or ()))
            ]

        if len(pool) < more_or_less_generator.DEFAULT_CHAIN_ROUNDS + 1:
            results[slug] = []
            continue

        entries: list[dict] = []
        seed_prefix = f"playmaker:more_or_less:league:{slug}:v1"
        for idx in range(1, MAX_MORE_OR_LESS_PUZZLES_PER_LEAGUE + 1):
            game_data = more_or_less_generator.generate_more_or_less_puzzle_from_pool(
                pool=pool,
                puzzle_num=idx,
                seed_prefix=seed_prefix,
                rounds=more_or_less_generator.DEFAULT_CHAIN_ROUNDS,
            )
            for node in game_data.get("chain", []):
                nat = str(node.get("nationality", "") or "").strip()
                node["flag"] = fetch_daily.get_flag_emoji(nat) if nat else ""
            entries.append(
                {
                    "id": f"{slug}-more-or-less-{idx}",
                    "puzzle_num": idx,
                    "data": game_data,
                }
            )
        results[slug] = entries
    return results


def _canonicalize_pack_puzzle_data(game_id: str, data: dict, resolver) -> None:
    """Canonicalize all player display names in a league pack puzzle dict by player_id."""
    if not isinstance(data, dict):
        return

    if game_id == "top_scorers":
        for sc in data.get("scorers", []):
            if isinstance(sc, dict) and sc.get("player_id") is not None:
                canon = resolver.canonical_name_for_id(sc.get("player_id"))
                if canon:
                    if "player_name" in sc:
                        sc["player_name"] = canon
                    if "name" in sc:
                        sc["name"] = canon
    elif game_id == "top_transfers":
        for tr in data.get("transfers", []):
            if isinstance(tr, dict) and tr.get("player_id") is not None:
                canon = resolver.canonical_name_for_id(tr.get("player_id"))
                if canon and "player_name" in tr:
                    tr["player_name"] = canon
    elif game_id == "linem_up":
        for side_key, hidden_key in (
            ("home_lineup", "home_hidden_players"),
            ("away_lineup", "away_hidden_players"),
        ):
            lineup = data.get(side_key, [])
            if isinstance(lineup, list):
                for p in lineup:
                    if isinstance(p, dict) and p.get("player_id") is not None:
                        canon = resolver.canonical_name_for_id(p.get("player_id"))
                        if canon:
                            p["autocomplete_name"] = canon
                            p["in_autocomplete"] = True
                data[hidden_key] = [
                    p["autocomplete_name"]
                    for p in lineup
                    if isinstance(p, dict) and p.get("is_hidden")
                ]
    elif game_id == "transfer_destination":
        if data.get("player_id") is not None:
            canon = resolver.canonical_name_for_id(data.get("player_id"))
            if canon:
                data["player_name"] = canon
    elif game_id == "teammates":
        mp = data.get("main_player")
        if isinstance(mp, dict) and mp.get("player_id") is not None:
            canon = resolver.canonical_name_for_id(mp.get("player_id"))
            if canon:
                mp["name"] = canon
        for tm in data.get("teammates", []):
            if isinstance(tm, dict) and tm.get("player_id") is not None:
                canon = resolver.canonical_name_for_id(tm.get("player_id"))
                if canon:
                    tm["name"] = canon
    elif game_id == "more_or_less":
        for node in data.get("chain", []):
            if isinstance(node, dict) and node.get("player_id") is not None:
                canon = resolver.canonical_name_for_id(node.get("player_id"))
                if canon:
                    node["name"] = canon
    elif game_id == "played_with":
        if data.get("mystery_id") is not None:
            canon = resolver.canonical_name_for_id(data.get("mystery_id"))
            if canon:
                data["mystery_player"] = canon
        for st in data.get("steps", []):
            if isinstance(st, dict) and st.get("teammate_id") is not None:
                canon = resolver.canonical_name_for_id(st.get("teammate_id"))
                if canon:
                    st["teammate_name"] = canon
    elif game_id == "anyone_but":
        ex_pid = data.get("excluded_player_id")
        ex_name = data.get("excluded_player", "")
        if ex_pid:
            canon_ex = resolver.canonical_name_for_id(ex_pid)
            if canon_ex:
                data["excluded_player"] = canon_ex
                ex_name = canon_ex
        for tbl in data.get("tables", []):
            if not isinstance(tbl, dict):
                continue
            raw_answers = tbl.get("answers", [])
            raw_ids = tbl.get("answer_player_ids")
            has_aligned_ids = isinstance(raw_ids, list) and len(raw_ids) == len(raw_answers)
            seen_keys: set[str] = set()
            clean_pairs: list[tuple[str, object]] = []
            for idx, raw_a in enumerate(raw_answers):
                provided_pid = (
                    fetch_daily.normalize_entity_id(raw_ids[idx]) if has_aligned_ids else None
                )
                ans_pid = (
                    provided_pid
                    if provided_pid is not None
                    else resolver.resolve_player_id(name=raw_a)
                )
                canon_a = resolver.resolve_name(player_id=ans_pid, name=raw_a)
                if not canon_a:
                    continue
                if resolver.is_same_player(
                    pid_a=ans_pid, name_a=canon_a, pid_b=ex_pid or None, name_b=ex_name
                ):
                    continue
                ikey = resolver.canonical_identity_key(player_id=ans_pid, name=canon_a)
                if ikey in seen_keys:
                    continue
                seen_keys.add(ikey)
                clean_pairs.append((canon_a, ans_pid))
            clean_pairs.sort(key=lambda pair: pair[0])
            clean_ans, clean_ids = fetch_daily._dedupe_canonical_names_with_ids(
                [p[0] for p in clean_pairs],
                [p[1] for p in clean_pairs] if (has_aligned_ids or raw_ids is not None) else [],
            )
            tbl["answers"] = clean_ans
            tbl["answer_count"] = len(clean_ans)
            if clean_ids:
                tbl["answer_player_ids"] = clean_ids
            elif "answer_player_ids" in tbl:
                tbl.pop("answer_player_ids", None)
    elif game_id == "passport_fc":
        for st in data.get("steps", []):
            if not isinstance(st, dict):
                continue
            nat = st.get("nationality", "")
            raw_vp = st.get("valid_players")
            raw_vp_ids = st.get("valid_player_ids")
            if (
                isinstance(raw_vp, list)
                and isinstance(raw_vp_ids, list)
                and len(raw_vp_ids) == len(raw_vp)
                and raw_vp_ids
            ):
                seen_pids: set[str] = set()
                new_vp: list[str] = []
                new_vp_ids: list[object] = []
                for raw_p, raw_pid in zip(raw_vp, raw_vp_ids):
                    pid = fetch_daily.normalize_entity_id(raw_pid)
                    if pid is None:
                        continue
                    pid_key = str(pid)
                    if pid_key in seen_pids:
                        continue
                    seen_pids.add(pid_key)
                    canon_p = resolver.canonical_name_for_id(pid) or str(raw_p or "").strip()
                    if not canon_p:
                        continue
                    new_vp.append(canon_p)
                    new_vp_ids.append(pid)
                st["valid_players"] = new_vp
                st["valid_player_ids"] = new_vp_ids
                st["pool_size"] = len(new_vp)
            elif isinstance(raw_vp, list):
                seen_keys: set[str] = set()
                deduped: list[str] = []
                for raw_p in raw_vp:
                    pid = resolver.resolve_player_id(name=raw_p, nationality=nat)
                    canon_p = resolver.resolve_name(player_id=pid, name=raw_p, nationality=nat)
                    ikey = resolver.canonical_identity_key(
                        player_id=pid, name=canon_p, nationality=nat
                    )
                    if ikey not in seen_keys:
                        seen_keys.add(ikey)
                        deduped.append(canon_p)
                st["valid_players"] = deduped
                st["pool_size"] = len(deduped)

            if isinstance(st.get("sample_players"), list):
                seen_sp: set[str] = set()
                deduped_sp: list[str] = []
                for raw_p in st["sample_players"]:
                    pid = resolver.resolve_player_id(name=raw_p, nationality=nat)
                    canon_p = resolver.resolve_name(player_id=pid, name=raw_p, nationality=nat)
                    ikey = resolver.canonical_identity_key(
                        player_id=pid, name=canon_p, nationality=nat
                    )
                    if ikey not in seen_sp:
                        seen_sp.add(ikey)
                        deduped_sp.append(canon_p)
                st["sample_players"] = deduped_sp
    elif game_id == "player_chain":
        tp_id = data.get("target_player_id")
        tp = data.get("target_player", "")
        if tp_id is not None:
            canon_tp = resolver.canonical_name_for_id(tp_id)
            if canon_tp:
                data["target_player"] = canon_tp
        elif tp and tp not in resolver.exact_name_to_records:
            data["target_player"] = resolver.resolve_name(
                name=tp, nationality=data.get("target_nationality")
            )
        for st in data.get("steps", []):
            if isinstance(st, dict) and isinstance(st.get("valid_players"), list):
                raw_vp = st["valid_players"]
                raw_vp_ids = st.get("valid_player_ids")
                has_aligned_ids = isinstance(raw_vp_ids, list) and len(raw_vp_ids) == len(raw_vp)
                seen_keys: set[tuple[str, str]] = set()
                new_pairs: list[tuple[str, object]] = []
                for idx, vp in enumerate(raw_vp):
                    pid = (
                        fetch_daily.normalize_entity_id(raw_vp_ids[idx])
                        if has_aligned_ids
                        else None
                    )
                    if pid is not None:
                        canon_by_id = resolver.canonical_name_for_id(pid)
                        cvp = (
                            canon_by_id
                            if canon_by_id
                            else (
                                vp
                                if vp in resolver.exact_name_to_records
                                else resolver.resolve_name(name=vp)
                            )
                        )
                    else:
                        cvp = (
                            vp
                            if vp in resolver.exact_name_to_records
                            else resolver.resolve_name(name=vp)
                        )
                    seen_key = ("id", str(pid)) if pid is not None else ("name", cvp)
                    if seen_key not in seen_keys:
                        seen_keys.add(seen_key)
                        new_pairs.append(
                            (
                                cvp,
                                pid
                                if pid is not None
                                else (raw_vp_ids[idx] if has_aligned_ids else None),
                            )
                        )
                if has_aligned_ids:
                    new_pairs.sort(key=lambda pair: (pair[0], str(pair[1])))
                    st["valid_players"] = [pair[0] for pair in new_pairs]
                    st["valid_player_ids"] = [pair[1] for pair in new_pairs]
                else:
                    new_pairs.sort(key=lambda pair: pair[0])
                    st["valid_players"] = [pair[0] for pair in new_pairs]


def _short_sha256(raw: bytes, length: int = 12) -> str:
    """Return a deterministic short hex SHA-256 content hash."""
    return hashlib.sha256(raw).hexdigest()[:length]


def _serialize_compact_json(obj: object) -> bytes:
    """Serialize obj to compact UTF-8 JSON bytes."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _externalize_player_chain_puzzles(
    puzzles: list[dict],
    pools_by_id: dict[str, tuple[str, bytes]],
    name_pools_by_id: dict[str, tuple[str, bytes]] | None = None,
    *,
    compact_step_cache: dict[object, tuple[str, str, bytes, str | None, str | None, bytes | None]]
    | None = None,
) -> tuple[list[dict], dict[str, str], list[str | None]]:
    """Replace step-0 valid_players with shared compact _pools/ references without mutating input dicts."""
    transformed: list[dict] = []
    used_pools: dict[str, str] = {}
    puzzle_pools: list[str | None] = []
    step_cache = compact_step_cache if compact_step_cache is not None else {}

    for entry in puzzles:
        data = entry.get("data") if isinstance(entry, dict) else None
        steps = data.get("steps") if isinstance(data, dict) else None
        if isinstance(steps, list) and steps and isinstance(steps[0].get("valid_players"), list):
            obj_key = ("obj", id(data))
            cached_step = step_cache.get(obj_key)
            if cached_step is None:
                step0_vp = steps[0]["valid_players"]
                step0_vp_ids = steps[0].get("valid_player_ids")
                content_key: object | None = None
                if isinstance(step0_vp_ids, list) and len(step0_vp_ids) == len(step0_vp):
                    raw_buckets = data.get("rarity_buckets")
                    buckets_key = (
                        tuple(raw_buckets) if isinstance(raw_buckets, list) else raw_buckets
                    )
                    content_key = (
                        "compact",
                        tuple(step0_vp),
                        tuple(step0_vp_ids),
                        steps[0].get("rarity_weights"),
                        buckets_key,
                    )
                    cached_step = step_cache.get(content_key)

                if cached_step is None:
                    name_pool_id: str | None = None
                    name_pool_hash: str | None = None
                    name_pool_bytes: bytes | None = None
                    if isinstance(step0_vp_ids, list) and len(step0_vp_ids) == len(step0_vp):
                        compact_fields, name_pool_id, name_pool_hash, name_pool_bytes = (
                            fetch_daily.build_compact_player_chain_step(
                                step0_vp,
                                step0_vp_ids,
                                rarity_weights=steps[0].get("rarity_weights"),
                                rarity_buckets=data.get("rarity_buckets"),
                            )
                        )
                        pool_payload: object = compact_fields
                    elif isinstance(step0_vp_ids, list):
                        pool_payload = {
                            "valid_players": step0_vp,
                            "valid_player_ids": step0_vp_ids,
                        }
                    else:
                        pool_payload = step0_vp
                    pool_bytes = _serialize_compact_json(pool_payload)
                    pool_hash = _short_sha256(pool_bytes)
                    pool_id = f"pc_{pool_hash}"
                    cached_step = (
                        pool_id,
                        pool_hash,
                        pool_bytes,
                        name_pool_id,
                        name_pool_hash,
                        name_pool_bytes,
                    )
                    if content_key is not None:
                        step_cache[content_key] = cached_step
                step_cache[obj_key] = cached_step

            pool_id, pool_hash, pool_bytes, name_pool_id, name_pool_hash, name_pool_bytes = (
                cached_step
            )
            if (
                name_pools_by_id is not None
                and name_pool_id is not None
                and name_pool_hash is not None
                and name_pool_bytes is not None
                and name_pool_id not in name_pools_by_id
            ):
                name_pools_by_id[name_pool_id] = (name_pool_hash, name_pool_bytes)
            if pool_id not in pools_by_id:
                pools_by_id[pool_id] = (pool_hash, pool_bytes)
            used_pools[pool_id] = pool_hash
            puzzle_pools.append(pool_id)

            new_step0 = {
                k: v
                for k, v in steps[0].items()
                if k not in ("valid_players", "valid_player_ids", "rarity_weights")
            }
            new_step0["valid_players_pool"] = {"id": pool_id, "v": pool_hash}
            new_steps = [new_step0, *steps[1:]]
            new_data = {**data, "steps": new_steps}
            new_entry = {**entry, "data": new_data}
            transformed.append(new_entry)
        else:
            puzzle_pools.append(None)
            transformed.append(entry)

    return transformed, used_pools, puzzle_pools


def _load_league_mode_override_ledger_entries(
    root_dir: str,
    ledger_path: str | None = None,
) -> dict[tuple[str, str, str], list[dict]]:
    """Load League Mode override entries from data/approved_override_ledger.json grouped by (slug, game_id, raw_id)."""
    path = ledger_path or os.path.join(root_dir, "data", "approved_override_ledger.json")
    if not path or not os.path.isfile(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        return {}
    entries = data.get("entries") if isinstance(data, dict) else None
    if not isinstance(entries, list) or not entries:
        return {}

    from scripts.verify_daily_puzzles import (
        VAR_OVERRIDE_ALLOWED_GAMES,
        parse_league_mode_puzzle_id,
    )

    grouped: dict[tuple[str, str, str], list[dict]] = defaultdict(list)
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        gid = str(entry.get("gameId") or "").strip()
        if gid not in VAR_OVERRIDE_ALLOWED_GAMES:
            continue
        raw_pid = str(entry.get("puzzleId") or "").strip()
        slug, raw_id = parse_league_mode_puzzle_id(raw_pid)
        if slug is None or raw_id is None:
            continue
        grouped[(slug, gid, raw_id)].append(entry)
    return grouped


def _replay_league_mode_overrides_for_pack(
    slug: str,
    game_id: str,
    raw_puzzles: list[dict],
    ledger_by_target: dict[tuple[str, str, str], list[dict]],
    override_ledger_index: set[tuple] | None = None,
) -> list[dict]:
    """Replay approved League Mode ledger entries onto canonicalized pack puzzles without mutating shared dicts."""
    if not ledger_by_target:
        return raw_puzzles

    from scripts.verify_daily_puzzles import apply_override_to_league_puzzle_data

    replayed: list[dict] = []
    for entry in raw_puzzles:
        if not isinstance(entry, dict):
            replayed.append(entry)
            continue
        raw_id = str(entry.get("id") or entry.get("puzzle_num") or "").strip()
        matching = ledger_by_target.get((slug, game_id, raw_id))
        if not matching:
            replayed.append(entry)
            continue

        cloned = copy.deepcopy(entry)
        pdata = cloned.get("data")
        if isinstance(pdata, dict):
            full_pid = f"league:{slug}:{raw_id}"
            for l_entry in matching:
                override_data = (
                    l_entry.get("override_data")
                    if isinstance(l_entry.get("override_data"), dict)
                    else {}
                )
                replay_item = {
                    **override_data,
                    "gameId": game_id,
                    "puzzleId": full_pid,
                    "player_name": l_entry.get("player_name")
                    or l_entry.get("canonical_name")
                    or "",
                    "canonical_name": l_entry.get("canonical_name")
                    or l_entry.get("player_name")
                    or "",
                    "player_id": l_entry.get("player_id"),
                }
                canonical_name = str(
                    l_entry.get("canonical_name") or l_entry.get("player_name") or ""
                ).strip()
                resolved_pid = fetch_daily.normalize_entity_id(l_entry.get("player_id"))
                is_club_override = game_id in ("club_connect", "transfer_destination")
                apply_override_to_league_puzzle_data(
                    game_id,
                    pdata,
                    replay_item,
                    canonical_player_name=None if is_club_override else canonical_name,
                    resolved_override_pid=None if is_club_override else resolved_pid,
                    canonical_club=canonical_name if is_club_override else None,
                    override_ledger_index=override_ledger_index,
                    puzzle_id=full_pid,
                    target_slot=l_entry.get("target_slot"),
                )
        replayed.append(cloned)
    return replayed


def _load_league_mode_review_ledger_entries(
    root_dir: str,
    review_ledger_path: str | None = None,
) -> dict[tuple[str, str, str], list[dict]]:
    """Load League Mode review entries from data/approved_league_review_ledger.json grouped by (slug, game_id, raw_id)."""
    path = review_ledger_path or os.path.join(
        root_dir, "data", "approved_league_review_ledger.json"
    )
    if not path or not os.path.isfile(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        return {}
    entries = data.get("entries") if isinstance(data, dict) else None
    if not isinstance(entries, list) or not entries:
        return {}

    from scripts.verify_daily_puzzles import (
        LEAGUE_PACK_GAME_MODES,
        parse_league_mode_puzzle_id,
    )

    grouped: dict[tuple[str, str, str], list[dict]] = defaultdict(list)
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        gid = str(entry.get("gameId") or "").strip()
        if gid not in LEAGUE_PACK_GAME_MODES:
            continue
        raw_pid = str(entry.get("puzzleId") or "").strip()
        slug, raw_id = parse_league_mode_puzzle_id(raw_pid)
        if slug is None or raw_id is None:
            continue
        grouped[(slug, gid, raw_id)].append(entry)
    return grouped


def _replay_league_mode_reviews_for_pack(
    slug: str,
    game_id: str,
    raw_puzzles: list[dict],
    review_ledger_by_target: dict[tuple[str, str, str], list[dict]],
) -> list[dict]:
    """Replay approved League Mode review ledger entries onto canonicalized pack puzzles."""
    if not review_ledger_by_target:
        return raw_puzzles

    from scripts.verify_daily_puzzles import (
        _apply_review_to_league_puzzle_data,
        _parse_scoped_review_field,
    )

    replayed: list[dict] = []
    for entry in raw_puzzles:
        if not isinstance(entry, dict):
            replayed.append(entry)
            continue
        raw_id = str(entry.get("id") or entry.get("puzzle_num") or "").strip()
        matching = review_ledger_by_target.get((slug, game_id, raw_id))
        if not matching:
            replayed.append(entry)
            continue

        cloned = copy.deepcopy(entry)
        pdata = cloned.get("data")
        if isinstance(pdata, dict):
            full_pid = f"league:{slug}:{raw_id}"
            for r_entry in matching:
                raw_field = str(r_entry.get("field") or "").strip()
                field, parsed_step, parsed_table, parsed_player = _parse_scoped_review_field(
                    raw_field
                )
                step_filter = parsed_step if parsed_step is not None else r_entry.get("stepNumber")
                table_filter = (
                    parsed_table if parsed_table is not None else r_entry.get("tableNumber")
                )
                effective_entry = r_entry
                if (
                    parsed_player
                    and not str(
                        r_entry.get("playerName") or r_entry.get("player_name") or ""
                    ).strip()
                ):
                    effective_entry = dict(r_entry)
                    effective_entry["playerName"] = parsed_player
                curr = "" if r_entry.get("current") is None else str(r_entry.get("current")).strip()
                corr = "" if r_entry.get("correct") is None else str(r_entry.get("correct")).strip()
                if not corr:
                    continue
                _apply_review_to_league_puzzle_data(
                    game_id,
                    pdata,
                    effective_entry,
                    field=field,
                    step_filter=step_filter,
                    table_filter=table_filter,
                    curr=curr,
                    corr=corr,
                    puzzle_id=full_pid,
                )
        replayed.append(cloned)
    return replayed


def build_all_league_pack_files(
    root_dir: str = _ROOT_DIR,
    *,
    name_pools_out: dict[str, tuple[str, bytes]] | None = None,
    ledger_path: str | None = None,
) -> dict[str, bytes]:
    """Build all 83 deterministic windowed league pack files and shared pools in memory.

    Returns a mapping of POSIX relative paths under ``games/league-packs/`` (e.g.
    ``premier-league/anyone_but/index.json``, ``premier-league/anyone_but/c0.json``,
    ``_pools/pc_<hash>.json``) to their exact compact UTF-8 JSON bytes.
    """
    from scripts import build_content_hubs

    players_path = os.path.join(root_dir, "all_players.json")
    resolver = (
        load_cached_player_resolver(path=players_path, root_dir=root_dir)
        if os.path.exists(players_path)
        else get_canonical_player_resolver(root_dir=root_dir)
    )
    club_index = fetch_daily._get_club_catalog_index()
    league_configs = [
        *build_content_hubs.LEAGUE_CONFIGS,
        *build_content_hubs.LATAM_LEAGUE_CONFIGS,
    ]
    alias_map = _build_expanded_alias_map(root_dir)
    league_matchers = _build_league_club_matchers(root_dir, league_configs, alias_map)

    scorers_packs = _load_top_scorers_packs(
        root_dir, league_configs, alias_map=alias_map, league_matchers=league_matchers
    )
    transfers_packs = _load_top_transfers_packs(
        root_dir, league_configs, alias_map, league_matchers, club_index=club_index
    )
    linem_packs = _load_linem_up_packs(root_dir, league_configs)
    dest_packs = _load_transfer_destination_packs(
        root_dir, league_configs, alias_map, league_matchers, club_index=club_index
    )
    teammates_packs = _load_teammates_packs(root_dir, league_configs, alias_map, league_matchers)
    more_or_less_packs = _load_more_or_less_packs(
        root_dir, league_configs, alias_map, league_matchers
    )
    passport_packs = _load_passport_fc_packs(root_dir, league_configs, alias_map, league_matchers)
    this_and_that_packs = _load_this_and_that_packs(
        root_dir, league_configs, alias_map, league_matchers
    )
    club_connect_packs = _load_club_connect_packs(
        root_dir, league_configs, alias_map, league_matchers, club_index=club_index
    )
    player_chain_packs = _load_player_chain_packs(
        root_dir, league_configs, alias_map, league_matchers
    )
    played_with_packs = _load_played_with_packs(
        root_dir, league_configs, alias_map, league_matchers
    )
    anyone_but_packs = _load_anyone_but_packs(root_dir, league_configs, alias_map, league_matchers)

    files: dict[str, bytes] = {}
    pools_by_id: dict[str, tuple[str, bytes]] = {}
    name_pools_by_id: dict[str, tuple[str, bytes]] = {}
    canonicalized_data_ids: set[tuple[str, int]] = set()
    compact_step_cache: dict[
        object, tuple[str, str, bytes, str | None, str | None, bytes | None]
    ] = {}
    ledger_by_target = _load_league_mode_override_ledger_entries(root_dir, ledger_path=ledger_path)
    review_ledger_by_target = _load_league_mode_review_ledger_entries(root_dir)
    override_ledger_index = None
    if ledger_by_target:
        from scripts.verify_daily_puzzles import load_approved_override_index

        effective_lp = ledger_path or os.path.join(
            root_dir, "data", "approved_override_ledger.json"
        )
        override_ledger_index = load_approved_override_index(ledger_path=effective_lp)

    for cfg in league_configs:
        slug = cfg["slug"]
        is_intl = cfg.get("hub_type") == "international"
        if is_intl:
            mode_map = {
                "top_scorers": scorers_packs.get(slug, []),
                "top_transfers": transfers_packs.get(slug, []),
                "linem_up": linem_packs.get(slug, []),
                "transfer_destination": dest_packs.get(slug, []),
                "teammates": teammates_packs.get(slug, []),
                "more_or_less": more_or_less_packs.get(slug, []),
                "passport_fc": passport_packs.get(slug, []),
                "this_and_that": this_and_that_packs.get(slug, []),
                "player_chain": player_chain_packs.get(slug, []),
                "played_with": played_with_packs.get(slug, []),
                "anyone_but": anyone_but_packs.get(slug, []),
            }
        else:
            mode_map = {
                "top_scorers": scorers_packs.get(slug, []),
                "top_transfers": transfers_packs.get(slug, []),
                "linem_up": linem_packs.get(slug, []),
                "transfer_destination": dest_packs.get(slug, []),
                "teammates": teammates_packs.get(slug, []),
                "more_or_less": more_or_less_packs.get(slug, []),
                "passport_fc": passport_packs.get(slug, []),
                "this_and_that": this_and_that_packs.get(slug, []),
                "club_connect": club_connect_packs.get(slug, []),
                "player_chain": player_chain_packs.get(slug, []),
                "played_with": played_with_packs.get(slug, []),
                "anyone_but": anyone_but_packs.get(slug, []),
            }

        for game_id, raw_puzzles in mode_map.items():
            if not raw_puzzles:
                continue
            for entry in raw_puzzles:
                if isinstance(entry, dict):
                    pdata = entry.get("data")
                    if isinstance(pdata, dict):
                        canon_key = (game_id, id(pdata))
                        if canon_key not in canonicalized_data_ids:
                            _canonicalize_pack_puzzle_data(game_id, pdata, resolver)
                            canonicalized_data_ids.add(canon_key)

            if ledger_by_target:
                raw_puzzles = _replay_league_mode_overrides_for_pack(
                    slug,
                    game_id,
                    raw_puzzles,
                    ledger_by_target,
                    override_ledger_index=override_ledger_index,
                )
            if review_ledger_by_target:
                raw_puzzles = _replay_league_mode_reviews_for_pack(
                    slug,
                    game_id,
                    raw_puzzles,
                    review_ledger_by_target,
                )

            used_pools: dict[str, str] = {}
            puzzle_pools: list[str | None] = []
            if game_id == "player_chain":
                puzzles, used_pools, puzzle_pools = _externalize_player_chain_puzzles(
                    raw_puzzles,
                    pools_by_id,
                    name_pools_by_id=name_pools_by_id,
                    compact_step_cache=compact_step_cache,
                )
            else:
                puzzles = raw_puzzles

            chunk_hashes: list[str] = []
            for chunk_idx, start in enumerate(range(0, len(puzzles), LEAGUE_PACK_CHUNK_SIZE)):
                chunk_slice = puzzles[start : start + LEAGUE_PACK_CHUNK_SIZE]
                chunk_bytes = _serialize_compact_json({"puzzles": chunk_slice})
                chunk_hash = _short_sha256(chunk_bytes)
                chunk_hashes.append(chunk_hash)
                files[f"{slug}/{game_id}/c{chunk_idx}.json"] = chunk_bytes

            manifest_core: dict[str, object] = {
                "league": slug,
                "name_en": cfg["name_en"],
                "name_es": cfg["name_es"],
                "name_pt": cfg["name_pt"],
                "hub_en": cfg["en_path"],
                "hub_es": cfg["es_path"],
                "hub_pt": cfg["pt_path"],
                "game_id": game_id,
                "count": len(puzzles),
                "chunk_size": LEAGUE_PACK_CHUNK_SIZE,
                "chunks": chunk_hashes,
            }
            if game_id == "linem_up":
                manifest_core["match_ids"] = [
                    str(entry.get("match_id") or entry.get("data", {}).get("game_id") or "")
                    for entry in puzzles
                ]
            if game_id == "player_chain" and used_pools:
                manifest_core["pools"] = dict(sorted(used_pools.items()))
                manifest_core["puzzle_pools"] = puzzle_pools

            version_hash = _short_sha256(_serialize_compact_json(manifest_core))
            manifest = {**manifest_core, "version": version_hash}
            files[f"{slug}/{game_id}/index.json"] = _serialize_compact_json(manifest)

    for pool_id in sorted(pools_by_id.keys()):
        _, pool_bytes = pools_by_id[pool_id]
        files[f"_pools/{pool_id}.json"] = pool_bytes

    if name_pools_out is not None:
        name_pools_out.update(name_pools_by_id)

    return files


def generate_all_league_packs(root_dir: str = _ROOT_DIR) -> list[str]:
    """Generate all 81 deterministic windowed league packs and shared pools under games/league-packs/."""
    name_pools: dict[str, tuple[str, bytes]] = {}
    files = build_all_league_pack_files(root_dir=root_dir, name_pools_out=name_pools)
    out_root = os.path.join(root_dir, "games", "league-packs")
    os.makedirs(out_root, exist_ok=True)

    # Remove stale legacy monolithic files and recreate pack / pool directories cleanly
    from scripts import build_content_hubs

    for cfg in (
        *build_content_hubs.LEAGUE_CONFIGS,
        *build_content_hubs.LATAM_LEAGUE_CONFIGS,
    ):
        league_dir = os.path.join(out_root, cfg["slug"])
        os.makedirs(league_dir, exist_ok=True)
        for existing_name in os.listdir(league_dir):
            existing_path = os.path.join(league_dir, existing_name)
            if os.path.isfile(existing_path) and existing_name.endswith(".json"):
                os.remove(existing_path)
            elif os.path.isdir(existing_path):
                shutil.rmtree(existing_path)

    pools_dir = os.path.join(out_root, "_pools")
    if os.path.isdir(pools_dir):
        shutil.rmtree(pools_dir)
    os.makedirs(pools_dir, exist_ok=True)

    written: list[str] = []
    for rel_path in sorted(files.keys()):
        out_path = os.path.join(out_root, *rel_path.split("/"))
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        with open(out_path, "wb") as f:
            f.write(files[rel_path])
        written.append(out_path)

    shared_name_pools_dir = os.path.join(root_dir, "games", "pools")
    for name_pool_id in sorted(name_pools.keys()):
        _, name_pool_bytes = name_pools[name_pool_id]
        fetch_daily._write_lazy_name_pool(shared_name_pools_dir, name_pool_id, name_pool_bytes)

    return written


def main() -> None:
    written = generate_all_league_packs(_ROOT_DIR)
    total_bytes = sum(os.path.getsize(p) for p in written)
    manifests = [p for p in written if os.path.basename(p) == "index.json"]
    chunks = [p for p in written if os.path.basename(p).startswith("c") and p.endswith(".json")]
    pools = [p for p in written if f"{os.sep}_pools{os.sep}" in p]
    print(
        f"✓ Generated {len(manifests)} league packs "
        f"({len(chunks)} chunks, {len(pools)} shared pools, {len(written)} files total; "
        f"{total_bytes / 1024:.1f} KB / {total_bytes / (1024 * 1024):.2f} MiB):"
    )
    for p in manifests:
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        pack_dir = os.path.dirname(p)
        pack_bytes = sum(
            os.path.getsize(os.path.join(pack_dir, fn))
            for fn in os.listdir(pack_dir)
            if fn.endswith(".json")
        )
        rel = os.path.relpath(pack_dir, _ROOT_DIR)
        print(
            f"  - {rel}/: {d['count']} puzzles, {len(d['chunks'])} chunks ({pack_bytes / 1024:.1f} KB)"
        )


if __name__ == "__main__":
    main()

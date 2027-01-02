#!/usr/bin/env python3
"""
scripts/sync_fixtures_calendar.py — Fixtures & Derbies Ingestion Service
========================================================================
Validates, curates, and synchronizes real-world football fixtures (Top 5 leagues,
UEFA Champions League, Europa League, international tournaments) into
`data/fixtures_calendar.json` for contextual puzzle scheduling and social trend-jacking.

Usage:
  python scripts/sync_fixtures_calendar.py --list
  python scripts/sync_fixtures_calendar.py --validate
  python scripts/sync_fixtures_calendar.py --add-fixture --date 2026-11-15 --name "North London Derby" --home "Arsenal" --away "Tottenham Hotspur" --comp "Premier League"
  python scripts/sync_fixtures_calendar.py --sync-api [--api-key YOUR_KEY]
"""

import os
import sys
import json
import argparse
import concurrent.futures
import datetime
import email.utils
import threading
import urllib.request
import urllib.error

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.alias_utils import (
    canonicalize_club_key,
    get_club_alias_map,
    is_numeric_entity_id,
    load_aliases_config,
    normalize_search_text,
)

FIXTURES_FILE = os.path.join(BASE_DIR, "data", "fixtures_calendar.json")
DEFAULT_RAW_CACHE_FILE = os.path.join(BASE_DIR, "data", "raw_api", "football_data_raw.json")
DEFAULT_LEDGER_FILE = os.path.join(BASE_DIR, "data", "puzzle_schedule_ledger.json")
ALL_CLUBS_FILE = os.path.join(BASE_DIR, "all_clubs.json")
REQUIRED_COMPETITIONS = ("PL", "PD", "SA", "BL1", "FL1", "CL", "EL", "ECL")
DOMESTIC_CUP_COMPETITIONS = ("FAC", "CDR", "DFB", "CIT", "CDF")
LATAM_COMPETITIONS = ("BSA", "LIB", "ARG")
OPTIONAL_COMPETITIONS = (*DOMESTIC_CUP_COMPETITIONS, *LATAM_COMPETITIONS)
UEFA_SINGLE_GIANT_COMPETITIONS = frozenset({"CL", "EL", "ECL"})
CONTINENTAL_SINGLE_GIANT_COMPETITIONS = UEFA_SINGLE_GIANT_COMPETITIONS | frozenset({"LIB"})
SINGLE_GIANT_COMPETITIONS = CONTINENTAL_SINGLE_GIANT_COMPETITIONS | frozenset(
    DOMESTIC_CUP_COMPETITIONS
)
DOMESTIC_LEAGUE_COMPETITIONS = frozenset({"PL", "PD", "SA", "BL1", "FL1", "BSA", "ARG"})
ESPN_ONLY_COMPETITIONS = frozenset(
    {"EL", "ECL", "FAC", "CDR", "DFB", "CIT", "CDF", "BSA", "LIB", "ARG"}
)
ESPN_COMPETITION_SLUGS = {
    "PL": "eng.1",
    "PD": "esp.1",
    "SA": "ita.1",
    "BL1": "ger.1",
    "FL1": "fra.1",
    "CL": "uefa.champions",
    "EL": "uefa.europa",
    "ECL": "uefa.europa.conf",
    "FAC": "eng.fa",
    "CDR": "esp.copa_del_rey",
    "DFB": "ger.dfb_pokal",
    "CIT": "ita.coppa_italia",
    "CDF": "fra.coupe_de_france",
    "BSA": "bra.1",
    "LIB": "conmebol.libertadores",
    "ARG": "arg.1",
}
COMP_NAMES = {
    "PL": "Premier League",
    "PD": "La Liga",
    "SA": "Serie A",
    "BL1": "Bundesliga",
    "FL1": "Ligue 1",
    "CL": "Champions League",
    "EL": "Europa League",
    "ECL": "Conference League",
    "FAC": "FA Cup",
    "CDR": "Copa del Rey",
    "DFB": "DFB-Pokal",
    "CIT": "Coppa Italia",
    "CDF": "Coupe de France",
    "BSA": "Brasileirão",
    "LIB": "Copa Libertadores",
    "ARG": "Argentine Primera División",
}
EUROPEAN_CLUB_COMPETITION_NAMES = frozenset(COMP_NAMES[c] for c in REQUIRED_COMPETITIONS)
NAMED_DERBY_ALLOWLIST = frozenset(
    {
        frozenset({"Liverpool", "Everton"}),  # Merseyside Derby
        frozenset({"Barcelona", "Espanyol"}),  # Derbi Barceloní
        frozenset({"Juventus", "Torino"}),  # Derby della Mole
        frozenset({"Chelsea", "Fulham"}),  # West London Derby
    }
)
ESPN_STATUS_MAP = {
    "STATUS_FULL_TIME": "FINISHED",
    "STATUS_FINAL": "FINISHED",
    "STATUS_FINAL_AET": "FINISHED",
    "STATUS_FINAL_PEN": "FINISHED",
    "STATUS_SCHEDULED": "SCHEDULED",
    "STATUS_POSTPONED": "POSTPONED",
    "STATUS_CANCELED": "CANCELLED",
    "STATUS_CANCELLED": "CANCELLED",
    "STATUS_IN_PROGRESS": "IN_PLAY",
    "STATUS_FIRST_HALF": "IN_PLAY",
    "STATUS_SECOND_HALF": "IN_PLAY",
    "STATUS_HALFTIME": "PAUSED",
    "STATUS_SUSPENDED": "SUSPENDED",
}
NON_PLAYABLE_STATUSES = frozenset({"POSTPONED", "CANCELLED", "SUSPENDED"})
EUROPEAN_TOP_TEAMS = {
    "Real Madrid",
    "Barcelona",
    "Arsenal",
    "Chelsea",
    "Manchester City",
    "Manchester United",
    "Liverpool",
    "Tottenham",
    "Bayern Munich",
    "Borussia Dortmund",
    "Bayer Leverkusen",
    "RB Leipzig",
    "Inter",
    "AC Milan",
    "Juventus",
    "Napoli",
    "Paris Saint-Germain",
    "Atletico Madrid",
    "Roma",
    "Lazio",
    "Marseille",
    "AS Monaco",
    "Lyon",
    "Lille",
    "Benfica",
    # Expanded La Liga & European contenders
    "Sevilla",
    "Real Betis",
    "Athletic Club",
    "Real Sociedad",
    "Villarreal",
    "Valencia",
    "Aston Villa",
    "Newcastle United",
    "Atalanta",
    "Fiorentina",
    "Eintracht Frankfurt",
    "Stuttgart",
    "Porto",
    "Sporting CP",
    "Feyenoord",
    "PSV Eindhoven",
    "Ajax",
}
SOUTH_AMERICAN_TOP_TEAMS = {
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
}
TOP_TEAMS = EUROPEAN_TOP_TEAMS | SOUTH_AMERICAN_TOP_TEAMS
FIFA_WINDOW_INTERNATIONAL_COMPETITIONS = frozenset(
    {"UEFA Nations League", "Nations League", "International"}
)
CONTINENTAL_TOURNAMENT_COMPETITIONS = frozenset({"AFC Asian Cup", "CONCACAF Gold Cup", "AFCON"})
INTERNATIONAL_COMPETITIONS = (
    FIFA_WINDOW_INTERNATIONAL_COMPETITIONS | CONTINENTAL_TOURNAMENT_COMPETITIONS
)
NAMED_DERBY_KEYWORDS = (
    "clásico",
    "clasico",
    "clássico",
    "classique",
    "madonnina",
    "klassiker",
    "north london",
    "london derby",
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
    "superclásico",
    "superclasico",
    "fla-flu",
    "derby paulista",
    "gre-nal",
    "clássico dos milhões",
    "majestoso",
    "choque-rei",
    "avellaneda",
    "clássico mineiro",
)
_PRESTIGE_LATAM_LEAGUES = frozenset(
    {
        "brasileirão",
        "brasileirao",
        "argentine primera división",
        "argentine primera division",
    }
)
_PRESTIGE_EURO_CL_COMPS = frozenset(
    {
        "champions league",
        "uefa champions league",
        "uefa super cup",
    }
)
_PRESTIGE_EURO_SECONDARY_COMPS = frozenset(
    {
        "europa league",
        "uefa europa league",
        "conference league",
        "uefa conference league",
    }
)
_PRESTIGE_DOMESTIC_CUPS = frozenset(
    {
        "fa cup",
        "copa del rey",
        "dfb-pokal",
        "dfb pokal",
        "coppa italia",
        "coupe de france",
    }
)
_PRESTIGE_EURO_LEAGUES = frozenset(
    {
        "premier league",
        "la liga",
        "serie a",
        "bundesliga",
        "ligue 1",
    }
)
_PRESTIGE_FIFA_INTL_COMPS = frozenset(
    {
        "uefa nations league",
        "nations league",
        "international",
    }
)
_PRESTIGE_CONTINENTAL_INTL_COMPS = frozenset(
    {
        "afc asian cup",
        "concacaf gold cup",
        "afcon",
    }
)


def _is_top_team(club_name):
    """Return True if club_name (or its canonical normalized form) belongs to TOP_TEAMS."""
    if not club_name:
        return False
    clean = str(club_name).strip()
    if not clean:
        return False
    if clean in TOP_TEAMS:
        return True
    try:
        return normalize_club_name(clean) in TOP_TEAMS
    except Exception:
        return False


def fixture_prestige_tier(fixture):
    """
    Shared deterministic fixture prestige tier (lower integer = higher prestige)
    used by both sync_fixtures_calendar.py and contextual_puzzle_scheduler.py.

    Tier order:
      1: Cup/tournament final milestones, UEFA Super Cup, and non-LatAm named derbies
      2: Two-giant Champions League clashes and non-final Champions League knockout milestones
      3: Two-giant European top-flight league, Europa/Conference League, or domestic cup clashes;
         FIFA-window international fixtures; non-final Europa/Conference milestones
      4: Single-giant Champions League ties
      5: Single-giant Europa/Conference League, domestic cup, and European league ties
      6: Non-final continental international tournament matches (AFC Asian Cup, Gold Cup, AFCON)
         and non-final Copa Libertadores matches
      7: LatAm domestic league named derbies (Brasileirão, Argentine Primera División)
      8: LatAm domestic league regular clashes and other fixtures
    """
    if not isinstance(fixture, dict):
        return 8

    clash_lower = str(fixture.get("clash_name") or "").strip().lower()
    comp_lower = str(fixture.get("competition") or "").strip().lower()
    is_milestone = bool(fixture.get("milestone"))
    is_final = (
        "final" in clash_lower
        and "semi-final" not in clash_lower
        and "semifinal" not in clash_lower
        and "quarter-final" not in clash_lower
        and "quarterfinal" not in clash_lower
    )
    is_derby = any(kw in clash_lower for kw in NAMED_DERBY_KEYWORDS)
    giant_count = int(_is_top_team(fixture.get("home_club"))) + int(
        _is_top_team(fixture.get("away_club"))
    )

    # LatAm domestic leagues sit below European and international competitions
    if comp_lower in _PRESTIGE_LATAM_LEAGUES:
        return 7 if is_derby else 8

    # Tier 1: Cup/tournament finals (milestones or UEFA Super Cup) and named European derbies
    if (is_milestone and (is_final or comp_lower == "uefa super cup")) or is_derby:
        return 1

    # Tier 2: Two-giant Champions League clashes and UEFA Champions League knockout milestones
    if comp_lower in _PRESTIGE_EURO_CL_COMPS and (giant_count >= 2 or is_milestone):
        return 2

    # Tier 3: Two-giant European league / Europa / Conference / domestic cup clashes,
    #         FIFA-window internationals, and non-final Europa/Conference milestones
    if comp_lower in _PRESTIGE_FIFA_INTL_COMPS:
        return 3
    if comp_lower in _PRESTIGE_EURO_SECONDARY_COMPS and (giant_count >= 2 or is_milestone):
        return 3
    if comp_lower in (_PRESTIGE_EURO_LEAGUES | _PRESTIGE_DOMESTIC_CUPS) and giant_count >= 2:
        return 3

    # Tier 4: Single-giant Champions League ties
    if comp_lower in _PRESTIGE_EURO_CL_COMPS:
        return 4

    # Tier 5: Single-giant Europa/Conference League, domestic cup, and European league ties
    if comp_lower in (
        _PRESTIGE_EURO_SECONDARY_COMPS | _PRESTIGE_DOMESTIC_CUPS | _PRESTIGE_EURO_LEAGUES
    ):
        return 5

    # Tier 6: Non-final continental tournaments and Copa Libertadores
    if comp_lower in _PRESTIGE_CONTINENTAL_INTL_COMPS or comp_lower == "copa libertadores":
        return 6

    return 8


DEDUP_WINDOW_DAYS = 2
DEFAULT_CACHE_TTL_HOURS = 168.0  # 7 days
API_MAX_RETRIES = 3
API_BASE_BACKOFF_SECONDS = 5.0
API_MAX_RETRY_WAIT_SECONDS = 30.0
ESPN_FETCH_MAX_WORKERS = 6
_ESPN_FETCH_SEMAPHORE = threading.Semaphore(ESPN_FETCH_MAX_WORKERS)

_CLUB_CANONICAL_LOOKUP_CACHE = None
_CANONICAL_CLUB_NAMES_CACHE = None


def _get_canonical_club_names():
    """Return cached set of exact canonical club display names from all_clubs.json."""
    global _CANONICAL_CLUB_NAMES_CACHE
    if _CANONICAL_CLUB_NAMES_CACHE is not None:
        return _CANONICAL_CLUB_NAMES_CACHE

    names = set()
    if os.path.exists(ALL_CLUBS_FILE):
        try:
            with open(ALL_CLUBS_FILE, encoding="utf-8") as f:
                clubs_data = json.load(f)
            for club in clubs_data:
                if isinstance(club, dict) and club.get("name"):
                    clean = str(club["name"]).strip()
                    if clean:
                        names.add(clean)
        except Exception as e:
            print(f"⚠️ Warning: Could not load canonical club names from {ALL_CLUBS_FILE}: {e}")
    _CANONICAL_CLUB_NAMES_CACHE = frozenset(names)
    return _CANONICAL_CLUB_NAMES_CACHE


def should_include_fixture(comp_code, home_club, away_club, canonical_clubs=None):
    """
    Tiered competition inclusion gate for raw fixture ingestion:
    - Both clubs must be non-empty and resolve to canonical entries in all_clubs.json.
    - CL / EL / ECL, Copa Libertadores (LIB), and domestic cups (FAC, CDR, DFB, CIT, CDF):
      admit any canonical match where at least one club is in TOP_TEAMS.
    - Domestic leagues (PL, PD, SA, BL1, FL1, BSA, ARG):
      admit if both clubs are in TOP_TEAMS or the club pair is in NAMED_DERBY_ALLOWLIST.
    - Any other competition: require both clubs in TOP_TEAMS.
    """
    if not home_club or not away_club:
        return False
    valid_clubs = _get_canonical_club_names() if canonical_clubs is None else canonical_clubs
    if valid_clubs and (home_club not in valid_clubs or away_club not in valid_clubs):
        return False

    if comp_code in SINGLE_GIANT_COMPETITIONS:
        return home_club in TOP_TEAMS or away_club in TOP_TEAMS

    if comp_code in DOMESTIC_LEAGUE_COMPETITIONS:
        if home_club in TOP_TEAMS and away_club in TOP_TEAMS:
            return True
        return frozenset({home_club, away_club}) in NAMED_DERBY_ALLOWLIST

    return home_club in TOP_TEAMS and away_club in TOP_TEAMS


def _get_club_canonical_lookup():
    """
    Build cached lookup maps from scripts/alias_utils.py + all_clubs.json
    so external API feeds resolve to canonical Playmaker club display names.
    """
    global _CLUB_CANONICAL_LOOKUP_CACHE
    if _CLUB_CANONICAL_LOOKUP_CACHE is not None:
        return _CLUB_CANONICAL_LOOKUP_CACHE

    by_norm = {}
    by_canon = {}
    numeric_norms = set()
    numeric_canons = set()

    # 1. Load canonical display names from all_clubs.json (prefer numeric Transfermarkt clubs)
    if os.path.exists(ALL_CLUBS_FILE):
        try:
            with open(ALL_CLUBS_FILE, encoding="utf-8") as f:
                clubs_data = json.load(f)
            # Process numeric clubs first so they always take precedence over custom entries
            ordered = sorted(
                (c for c in clubs_data if isinstance(c, dict) and c.get("name")),
                key=lambda c: (
                    0 if is_numeric_entity_id(c.get("club_id")) else 1,
                    -int(c.get("market_value") or 0),
                ),
            )
            for club in ordered:
                display = str(club["name"]).strip()
                if not display:
                    continue
                is_numeric = is_numeric_entity_id(club.get("club_id"))
                d_norm = normalize_search_text(display)
                d_canon = canonicalize_club_key(display)
                if d_norm and d_norm not in by_norm:
                    by_norm[d_norm] = display
                if d_norm and is_numeric:
                    numeric_norms.add(d_norm)
                if d_canon and d_canon not in by_canon:
                    by_canon[d_canon] = display
                if d_canon and is_numeric:
                    numeric_canons.add(d_canon)
                for alias in club.get("aliases") or []:
                    if not isinstance(alias, str) or not alias.strip():
                        continue
                    a_norm = normalize_search_text(alias)
                    a_canon = canonicalize_club_key(alias)
                    if a_norm and a_norm not in by_norm:
                        by_norm[a_norm] = display
                    if a_norm and is_numeric:
                        numeric_norms.add(a_norm)
                    if a_canon and a_canon not in by_canon:
                        by_canon[a_canon] = display
                    if a_canon and is_numeric:
                        numeric_canons.add(a_canon)
        except Exception as e:
            print(f"⚠️ Warning: Could not load {ALL_CLUBS_FILE}: {e}")

    # 2. Overlay aliases_config.json groups (resolving each group's display_name to all_clubs.json)
    alias_cfg = load_aliases_config(BASE_DIR)
    alias_map = get_club_alias_map(alias_cfg)
    for variant, target in alias_map.items():
        t_canon = canonicalize_club_key(target)
        t_norm = normalize_search_text(target)
        resolved_target = by_norm.get(t_norm) or by_canon.get(t_canon) or target
        v_norm = normalize_search_text(variant)
        v_canon = canonicalize_club_key(variant)
        if v_norm and (v_norm not in by_norm or v_norm not in numeric_norms):
            by_norm[v_norm] = resolved_target
        if v_canon and (v_canon not in by_canon or v_canon not in numeric_canons):
            by_canon[v_canon] = resolved_target

    # 3. Overlay minimal external-feed short-name overrides and scheduler nickname variants
    #    that map to canonical all_clubs.json names (preserving FootyUI.CLUB_ALIASES 1:1 parity).
    for variant, target in (
        ("Angers", "Angers SCO"),
        ("Racing Santander", "Racing"),
        ("The Gunners", "Arsenal"),
        ("Atalanta Bergamo", "Atalanta"),
        ("BVB", "Borussia Dortmund"),
        ("The Blues", "Chelsea"),
        ("Fenerbahce Istanbul", "Fenerbahçe"),
        ("Galatasaray Istanbul", "Galatasaray"),
        ("The Reds", "Liverpool"),
        ("ManCity", "Manchester City"),
        ("Manchester Utd", "Manchester United"),
        ("ACMilan", "AC Milan"),
        ("Glasgow Rangers", "Rangers"),
        ("Los Blancos", "Real Madrid"),
        ("Real Sociedad de Futbol", "Real Sociedad"),
        ("Hapoel Be'er", "H. Beer Sheva"),
        ("Union St.-Gilloise", "Union SG"),
        ("AGF", "Aarhus GF"),
        ("Borac Banja Luka", "B. Banja Luka"),
        ("Egnatia", "KF Egnatia"),
        ("F.C. København", "FC Copenhagen"),
        ("Inter D'Escaldes", "Inter Escaldes"),
        ("KuPS Kuopio", "KuPS"),
        ("Lincoln Red Imps", "Lincoln"),
        ("Sint-Truidense", "Sint-Truidense VV"),
        # South American ESPN display-name & ASCII overrides -> canonical all_clubs.json names
        ("Atletico Mineiro", "Atlético-MG"),
        ("Atlético Mineiro", "Atlético-MG"),
        ("Clube Atlético Mineiro", "Atlético-MG"),
        ("Sao Paulo", "São Paulo"),
        ("Gremio", "Grêmio"),
        ("Vasco da Gama", "Vasco Da Gama"),
        ("Liga de Quito", "LDU Quito"),
        ("Melgar", "FBC Melgar"),
        ("Penarol", "Peñarol"),
        ("Velez Sarsfield", "Vélez Sarsfield"),
    ):
        t_norm = normalize_search_text(target)
        t_canon = canonicalize_club_key(target)
        resolved_target = by_norm.get(t_norm) or by_canon.get(t_canon) or target
        v_norm = normalize_search_text(variant)
        v_canon = canonicalize_club_key(variant)
        if v_norm and v_norm not in by_norm:
            by_norm[v_norm] = resolved_target
        if v_canon and v_canon not in by_canon:
            by_canon[v_canon] = resolved_target

    _CLUB_CANONICAL_LOOKUP_CACHE = (by_norm, by_canon)
    return _CLUB_CANONICAL_LOOKUP_CACHE


def normalize_club_name(name):
    """Normalize club names to canonical all_clubs.json display names using shared alias_utils."""
    if not name:
        return ""
    clean = str(name).strip()
    if not clean:
        return ""
    by_norm, by_canon = _get_club_canonical_lookup()
    norm = normalize_search_text(clean)
    if norm in by_norm:
        return by_norm[norm]
    canon = canonicalize_club_key(clean)
    if canon in by_canon:
        return by_canon[canon]
    return clean


def load_fixtures():
    """Load fixtures from data/fixtures_calendar.json."""
    if not os.path.exists(FIXTURES_FILE):
        return []
    try:
        with open(FIXTURES_FILE, encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        print(f"❌ Error loading {FIXTURES_FILE}: {e}")
        return []


def save_fixtures(fixtures):
    """Save fixtures list to data/fixtures_calendar.json, sorted by date (preserving intra-date rank)."""
    os.makedirs(os.path.dirname(FIXTURES_FILE), exist_ok=True)
    # Timsort is stable: preserves deterministic priority ranking within each date
    fixtures.sort(key=lambda x: x.get("date", ""))
    tmp_path = f"{FIXTURES_FILE}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(fixtures, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp_path, FIXTURES_FILE)
    print(f"✅ Saved {len(fixtures)} fixtures to {FIXTURES_FILE}")


def generate_default_hook_and_tags(clash_name, home_club, away_club, competition):
    """Auto-generate high-converting social hooks and hashtags."""
    c_home = home_club.replace(" ", "")
    c_away = away_club.replace(" ", "")
    comp_tag = f"#{competition.replace(' ', '')}"

    derby_keywords = ["derby", "clásico", "clasico", "klassiker", "superclásico", "final"]
    is_derby = any(k in clash_name.lower() for k in derby_keywords)

    if is_derby:
        hook = f"⚔️ {clash_name.upper()} SPECIAL!"
    elif "Champions League" in competition:
        hook = "⭐ CHAMPIONS LEAGUE SHOWDOWN!"
    elif "Europa League" in competition:
        hook = "⭐ EUROPA LEAGUE SHOWDOWN!"
    elif "Conference League" in competition:
        hook = "⭐ CONFERENCE LEAGUE SHOWDOWN!"
    elif "Nations League" in competition or "International" in competition:
        hook = "🌍 NATIONS LEAGUE SHOWDOWN!"
    else:
        hook = f"⚔️ {competition.upper()} MATCHDAY SPECIAL!"

    tags = [f"#{c_home}", f"#{c_away}", comp_tag]
    if "clásico" in clash_name.lower() or "clasico" in clash_name.lower():
        tags.insert(0, "#ElClasico")
    elif "manchester derby" in clash_name.lower():
        tags.insert(0, "#ManchesterDerby")
    elif "north london derby" in clash_name.lower():
        tags.insert(0, "#NorthLondonDerby")
    elif "der klassiker" in clash_name.lower():
        tags.insert(0, "#DerKlassiker")
    elif "derby della capitale" in clash_name.lower():
        tags.insert(0, "#DerbyDellaCapitale")
    elif "Champions League" in competition:
        tags.insert(0, "#UCL")
    elif "Europa League" in competition:
        tags.insert(0, "#UEL")
    elif "Conference League" in competition:
        tags.insert(0, "#UECL")
    elif "Nations League" in competition:
        tags.insert(0, "#NationsLeague")

    # Deduplicate while preserving order
    seen = set()
    dedup_tags = []
    for t in tags:
        if t not in seen:
            seen.add(t)
            dedup_tags.append(t)

    return hook, dedup_tags


HOOK_ES_MAP = {
    "⚔️ BUNDESLIGA MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE JORNADA DE LA BUNDESLIGA!",
    "⚔️ BUNDESLIGA TITANS CLASH!": "⚔️ ¡CHOQUE DE TITANES EN LA BUNDESLIGA!",
    "⚔️ COPA DEL REY MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE LA COPA DEL REY!",
    "⚔️ COPPA ITALIA MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE LA COPPA ITALIA!",
    "⚔️ COUPE DE FRANCE MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE LA COUPE DE FRANCE!",
    "⚔️ DER KLASSIKER SPECIAL!": "⚔️ ¡ESPECIAL DE DER KLASSIKER!",
    "⚔️ DERBI BARCELONÍ SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI BARCELONÍ!",
    "⚔️ DERBY D'ITALIA SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DE ITALIA!",
    "⚔️ DERBY DEL SOLE SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DEL SOL!",
    "⚔️ DERBY DELLA CAPITALE SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DE LA CAPITAL!",
    "⚔️ DERBY DELLA MADONNINA SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DE LA MADONNINA!",
    "⚔️ DERBY DELLA MOLE SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DE TURÍN!",
    "⚔️ DFB-POKAL MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE LA DFB-POKAL!",
    "⚔️ EL CLÁSICO SPECIAL!": "⚔️ ¡ESPECIAL DE EL CLÁSICO!",
    "⚔️ FA CUP MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE LA FA CUP!",
    "⚔️ LA LIGA MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE JORNADA DE LA LIGA!",
    "⚔️ LA LIGA TITANS SHOWDOWN!": "⚔️ ¡DUELO DE TITANES EN LA LIGA!",
    "⚔️ LE CLASSIQUE SPECIAL!": "⚔️ ¡ESPECIAL DE LE CLASSIQUE!",
    "⚔️ LIGUE 1 GIANTS SHOWDOWN!": "⚔️ ¡DUELO DE GIGANTES EN LA LIGUE 1!",
    "⚔️ LIGUE 1 MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE JORNADA DE LA LIGUE 1!",
    "⚔️ LONDON DERBY CLASH!": "⚔️ ¡CHOQUE DEL DERBI DE LONDRES!",
    "⚔️ LONDON DERBY SHOWDOWN!": "⚔️ ¡DUELO DEL DERBI DE LONDRES!",
    "⚔️ MADRID DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI MADRILEÑO!",
    "⚔️ MANCHESTER DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DE MÁNCHESTER!",
    "⚔️ MERSEYSIDE DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DE MERSEYSIDE!",
    "⚔️ NORTH LONDON DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DEL NORTE DE LONDRES!",
    "⚔️ NORTH WEST DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL CLÁSICO DEL NOROESTE!",
    "⚔️ OLYMPICO SPECIAL!": "⚔️ ¡ESPECIAL DEL OLYMPICO!",
    "⚔️ PREMIER LEAGUE BLOCKBUSTER!": "⚔️ ¡PARTIDAZO DE LA PREMIER LEAGUE!",
    "⚔️ PREMIER LEAGUE MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE JORNADA DE LA PREMIER!",
    "⚔️ PREMIER LEAGUE RIVALRY SPECIAL!": "⚔️ ¡ESPECIAL DE RIVALIDAD EN LA PREMIER!",
    "⚔️ PREMIER LEAGUE TITANS CLASH!": "⚔️ ¡CHOQUE DE TITANES EN LA PREMIER!",
    "⚔️ PREMIER LEAGUE TITLE SHOWDOWN!": "⚔️ ¡DUELO POR EL TÍTULO DE LA PREMIER!",
    "⚔️ SERIE A CLASSIC SHOWDOWN!": "⚔️ ¡DUELO CLÁSICO DE LA SERIE A!",
    "⚔️ SERIE A HEAVYWEIGHT SHOWDOWN!": "⚔️ ¡DUELO DE GIGANTES EN LA SERIE A!",
    "⚔️ SERIE A MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE JORNADA DE LA SERIE A!",
    "⚔️ SERIE A TITLE CLASH!": "⚔️ ¡CHOQUE POR EL TÍTULO DE LA SERIE A!",
    "⚔️ WEST LONDON DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DEL OESTE DE LONDRES!",
    "⚔️ SEVILLE DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL GRAN DERBI SEVILLANO!",
    "⚔️ BASQUE DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI VASCO!",
    "⚔️ VALENCIAN DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI VALENCIANO!",
    "⚔️ O CLÁSSICO SPECIAL!": "⚔️ ¡ESPECIAL DE O CLÁSSICO!",
    "⚔️ DERBY DE LISBOA SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI DE LISBOA!",
    "⚔️ DUTCH TITANS CLASH!": "⚔️ ¡CHOQUE DE TITANES EN PAÍSES BAJOS!",
    "⭐ BRITISH SHOWDOWN IN EUROPE!": "⭐ ¡DUELO BRITÁNICO EN EUROPA!",
    "⭐ CHAMPIONS LEAGUE NIGHT!": "⭐ ¡NOCHE DE CHAMPIONS LEAGUE!",
    "⭐ CHAMPIONS LEAGUE SHOWDOWN!": "⭐ ¡DUELO DE CHAMPIONS LEAGUE!",
    "⭐ EUROPA LEAGUE BLOCKBUSTER!": "⭐ ¡PARTIDAZO DE EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE CLASH!": "⭐ ¡CHOQUE DE EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE GIANTS CLASH!": "⭐ ¡CHOQUE DE GIGANTES EN EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE NIGHT!": "⭐ ¡NOCHE DE EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE SHOWDOWN!": "⭐ ¡DUELO DE EUROPA LEAGUE!",
    "⭐ CONFERENCE LEAGUE NIGHT!": "⭐ ¡NOCHE DE CONFERENCE LEAGUE!",
    "⭐ CONFERENCE LEAGUE SHOWDOWN!": "⭐ ¡DUELO DE CONFERENCE LEAGUE!",
    "🌍 NATIONS LEAGUE BLOCKBUSTER!": "🌍 ¡PARTIDAZO DE NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE CLASH!": "🌍 ¡CHOQUE DE NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE HEAVYWEIGHT CLASH!": "🌍 ¡DUELO DE GIGANTES EN NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE NIGHT!": "🌍 ¡NOCHE DE NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE QUARTER-FINAL!": "🌍 ¡CUARTOS DE FINAL DE NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE SHOWDOWN!": "🌍 ¡DUELO DE NATIONS LEAGUE!",
    "🌍 EURO 2028 QUALIFIER!": "🌍 ¡CLASIFICATORIO EURO 2028!",
    "🌍 INTERNATIONAL SHOWDOWN!": "🌍 ¡DUELO INTERNACIONAL!",
    "⚔️ SUPERCLÁSICO SPECIAL!": "⚔️ ¡ESPECIAL DEL SUPERCLÁSICO!",
    "⚔️ FLA-FLU DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL CLÁSICO FLA-FLU!",
    "⚔️ DERBY PAULISTA SPECIAL!": "⚔️ ¡ESPECIAL DEL DERBI PAULISTA!",
    "⚔️ BRASILEIRÃO TITANS CLASH!": "⚔️ ¡CHOQUE DE TITANES EN EL BRASILEIRÃO!",
    "⚔️ BRASILEIRÃO MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE JORNADA DEL BRASILEIRÃO!",
    "⚔️ GRE-NAL DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL CLÁSICO GRE-NAL!",
    "⚔️ CLÁSSICO DOS MILHÕES SPECIAL!": "⚔️ ¡ESPECIAL DEL CLÁSSICO DOS MILHÕES!",
    "⚔️ MAJESTOSO DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL CLÁSICO MAJESTOSO!",
    "⚔️ CHOQUE-REI DERBY SPECIAL!": "⚔️ ¡ESPECIAL DEL CHOQUE-REI!",
    "⚔️ CLÁSICO DE AVELLANEDA SPECIAL!": "⚔️ ¡ESPECIAL DEL CLÁSICO DE AVELLANEDA!",
    "⚔️ CLÁSSICO MINEIRO SPECIAL!": "⚔️ ¡ESPECIAL DEL CLÁSSICO MINEIRO!",
    "🏆 COPA LIBERTADORES NIGHT!": "🏆 ¡NOCHE DE COPA LIBERTADORES!",
    "⚔️ PRIMERA DIVISIÓN MATCHDAY SPECIAL!": "⚔️ ¡ESPECIAL DE LA PRIMERA DIVISIÓN ARGENTINA!",
    "🌍 AFC ASIAN CUP MATCHDAY SPECIAL!": "🌍 ¡ESPECIAL DE LA COPA ASIÁTICA!",
    "🌍 CONCACAF GOLD CUP MATCHDAY SPECIAL!": "🌍 ¡ESPECIAL DE LA COPA ORO!",
    "🌍 AFCON MATCHDAY SPECIAL!": "🌍 ¡ESPECIAL DE LA COPA AFRICANA!",
    "🏆 COPA DEL REY FINAL SPECIAL!": "🏆 ¡ESPECIAL FINAL DE LA COPA DEL REY!",
    "🏆 COPPA ITALIA FINAL SPECIAL!": "🏆 ¡ESPECIAL FINAL DE LA COPPA ITALIA!",
    "🏆 FA CUP FINAL SPECIAL!": "🏆 ¡ESPECIAL FINAL DE LA FA CUP!",
    "🏆 DFB-POKAL FINAL SPECIAL!": "🏆 ¡ESPECIAL FINAL DE LA DFB-POKAL!",
    "🏆 COUPE DE FRANCE FINAL SPECIAL!": "🏆 ¡ESPECIAL FINAL DE LA COUPE DE FRANCE!",
    "⭐ CHAMPIONS LEAGUE LEAGUE PHASE NIGHT!": "⭐ ¡NOCHE DE FASE DE LIGA DE CHAMPIONS!",
    "⭐ CHAMPIONS LEAGUE LEAGUE PHASE DECIDER!": "⭐ ¡JORNADA DECISIVA DE CHAMPIONS LEAGUE!",
    "⭐ EUROPA LEAGUE LEAGUE PHASE NIGHT!": "⭐ ¡NOCHE DE FASE DE LIGA DE EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE LEAGUE PHASE DECIDER!": "⭐ ¡JORNADA DECISIVA DE EUROPA LEAGUE!",
    "⭐ CONFERENCE LEAGUE LEAGUE PHASE NIGHT!": "⭐ ¡NOCHE DE FASE DE LIGA DE CONFERENCE LEAGUE!",
    "⭐ CONFERENCE LEAGUE LEAGUE PHASE FINALE!": "⭐ ¡CIERRE DE FASE DE LIGA DE CONFERENCE LEAGUE!",
    "🌍 AUTUMN FIFA INTERNATIONAL WINDOW!": "🌍 ¡VENTANA INTERNACIONAL FIFA DE OTOÑO!",
    "⚔️ PREMIER LEAGUE 2027/28 KICKOFF SPECIAL!": "⚔️ ¡ESTRENO DE LA PREMIER LEAGUE 2027/28!",
    "⚔️ LA LIGA 2027/28 KICKOFF SPECIAL!": "⚔️ ¡ESTRENO DE LA LIGA 2027/28!",
    "⚔️ SERIE A 2027/28 KICKOFF SPECIAL!": "⚔️ ¡ESTRENO DE LA SERIE A 2027/28!",
    "⚔️ BUNDESLIGA 2027/28 KICKOFF SPECIAL!": "⚔️ ¡ESTRENO DE LA BUNDESLIGA 2027/28!",
    "⚔️ LIGUE 1 2027/28 KICKOFF SPECIAL!": "⚔️ ¡ESTRENO DE LA LIGUE 1 2027/28!",
    "⚔️ PREMIER LEAGUE BOXING DAY SPECIAL!": "⚔️ ¡ESPECIAL DE BOXING DAY EN LA PREMIER!",
    "⚔️ PREMIER LEAGUE FESTIVE FINALE!": "⚔️ ¡CIERRE FESTIVO DE LA PREMIER LEAGUE!",
    "⚔️ PREMIER LEAGUE NEW YEAR SPECIAL!": "⚔️ ¡ESPECIAL DE AÑO NUEVO EN LA PREMIER!",
    "⚔️ LA LIGA FESTIVE MATCHDAY SPECIAL!": "⚔️ ¡JORNADA FESTIVA DE LA LIGA!",
    "⚔️ LA LIGA NEW YEAR RETURN!": "⚔️ ¡REGRESO DE AÑO NUEVO EN LA LIGA!",
    "⚔️ SERIE A FESTIVE MATCHDAY SPECIAL!": "⚔️ ¡JORNADA FESTIVA DE LA SERIE A!",
    "⚔️ SERIE A NEW YEAR SPECIAL!": "⚔️ ¡ESPECIAL DE AÑO NUEVO EN LA SERIE A!",
    "⚔️ BUNDESLIGA WINTER FINALE SPECIAL!": "⚔️ ¡CIERRE INVERNAL DE LA BUNDESLIGA!",
    "⚔️ BUNDESLIGA WINTER RETURN!": "⚔️ ¡REGRESO INVERNAL DE LA BUNDESLIGA!",
    "⚔️ LIGUE 1 WINTER FINALE SPECIAL!": "⚔️ ¡CIERRE INVERNAL DE LA LIGUE 1!",
    "⚔️ LIGUE 1 WINTER RETURN!": "⚔️ ¡REGRESO INVERNAL DE LA LIGUE 1!",
}


def generate_hook_es(hook, clash_name="", competition=""):
    """Return an idiomatic Spanish social hook distinct from the English hook."""
    hook_clean = str(hook or "").strip()
    if hook_clean in HOOK_ES_MAP:
        return HOOK_ES_MAP[hook_clean]

    comp_clean = str(competition or "").strip()
    comp_lower = comp_clean.lower()
    if "champions league" in comp_lower:
        return "⭐ ¡NOCHE DE CHAMPIONS LEAGUE!"
    if "europa league" in comp_lower:
        return "⭐ ¡NOCHE DE EUROPA LEAGUE!"
    if "conference league" in comp_lower:
        return "⭐ ¡NOCHE DE CONFERENCE LEAGUE!"
    if "libertadores" in comp_lower:
        return "🏆 ¡NOCHE DE COPA LIBERTADORES!"
    if "brasileir" in comp_lower:
        return "⚔️ ¡ESPECIAL DE JORNADA DEL BRASILEIRÃO!"
    if "argentine" in comp_lower or "primera divisi" in comp_lower:
        return "⚔️ ¡ESPECIAL DE LA PRIMERA DIVISIÓN ARGENTINA!"
    if "asian cup" in comp_lower:
        return "🌍 ¡ESPECIAL DE LA COPA ASIÁTICA!"
    if "gold cup" in comp_lower:
        return "🌍 ¡ESPECIAL DE LA COPA ORO!"
    if "afcon" in comp_lower:
        return "🌍 ¡ESPECIAL DE LA COPA AFRICANA!"
    if "nations league" in comp_lower:
        return "🌍 ¡DUELO DE NATIONS LEAGUE!"
    if "international" in comp_lower:
        return "🌍 ¡DUELO INTERNACIONAL!"
    if comp_clean:
        return f"⚔️ ¡ESPECIAL DE JORNADA DE {comp_clean.upper()}!"
    return "⚔️ ¡ESPECIAL DE JORNADA!"


HOOK_PT_MAP = {
    "⚔️ BUNDESLIGA MATCHDAY SPECIAL!": "⚔️ ESPECIAL DE RODADA DA BUNDESLIGA!",
    "⚔️ BUNDESLIGA TITANS CLASH!": "⚔️ DUELO DE TITÃS NA BUNDESLIGA!",
    "⚔️ COPA DEL REY MATCHDAY SPECIAL!": "⚔️ ESPECIAL DA COPA DO REI!",
    "⚔️ COPPA ITALIA MATCHDAY SPECIAL!": "⚔️ ESPECIAL DA COPA DA ITÁLIA!",
    "⚔️ COUPE DE FRANCE MATCHDAY SPECIAL!": "⚔️ ESPECIAL DA COPA DA FRANÇA!",
    "⚔️ DER KLASSIKER SPECIAL!": "⚔️ ESPECIAL DO DER KLASSIKER!",
    "⚔️ DERBI BARCELONÍ SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE BARCELONA!",
    "⚔️ DERBY D'ITALIA SPECIAL!": "⚔️ ESPECIAL DO DERBY D'ITALIA!",
    "⚔️ DERBY DEL SOLE SPECIAL!": "⚔️ ESPECIAL DO DERBY DEL SOLE!",
    "⚔️ DERBY DELLA CAPITALE SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DA CAPITAL!",
    "⚔️ DERBY DELLA MADONNINA SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE MILÃO!",
    "⚔️ DERBY DELLA MOLE SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE TURIM!",
    "⚔️ DFB-POKAL MATCHDAY SPECIAL!": "⚔️ ESPECIAL DA COPA DA ALEMANHA!",
    "⚔️ EL CLÁSICO SPECIAL!": "⚔️ ESPECIAL DO EL CLÁSICO!",
    "⚔️ FA CUP MATCHDAY SPECIAL!": "⚔️ ESPECIAL DA FA CUP!",
    "⚔️ LA LIGA MATCHDAY SPECIAL!": "⚔️ ESPECIAL DE RODADA DE LA LIGA!",
    "⚔️ LA LIGA TITANS SHOWDOWN!": "⚔️ DUELO DE TITÃS EM LA LIGA!",
    "⚔️ LE CLASSIQUE SPECIAL!": "⚔️ ESPECIAL DO LE CLASSIQUE!",
    "⚔️ LIGUE 1 GIANTS SHOWDOWN!": "⚔️ DUELO DE GIGANTES NA LIGUE 1!",
    "⚔️ LIGUE 1 MATCHDAY SPECIAL!": "⚔️ ESPECIAL DE RODADA DA LIGUE 1!",
    "⚔️ LONDON DERBY CLASH!": "⚔️ CHOQUE NO DÉRBI DE LONDRES!",
    "⚔️ LONDON DERBY SHOWDOWN!": "⚔️ DUELO NO DÉRBI DE LONDRES!",
    "⚔️ MADRID DERBY SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE MADRI!",
    "⚔️ MANCHESTER DERBY SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE MANCHESTER!",
    "⚔️ MERSEYSIDE DERBY SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE MERSEYSIDE!",
    "⚔️ NORTH LONDON DERBY SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DO NORTE DE LONDRES!",
    "⚔️ NORTH WEST DERBY SPECIAL!": "⚔️ ESPECIAL DO CLÁSSICO DO NOROESTE!",
    "⚔️ OLYMPICO SPECIAL!": "⚔️ ESPECIAL DO OLYMPICO!",
    "⚔️ PREMIER LEAGUE BLOCKBUSTER!": "⚔️ JOGAÇO DA PREMIER LEAGUE!",
    "⚔️ PREMIER LEAGUE MATCHDAY SPECIAL!": "⚔️ ESPECIAL DE RODADA DA PREMIER LEAGUE!",
    "⚔️ PREMIER LEAGUE RIVALRY SPECIAL!": "⚔️ ESPECIAL DE RIVALIDADE NA PREMIER LEAGUE!",
    "⚔️ PREMIER LEAGUE TITANS CLASH!": "⚔️ DUELO DE TITÃS NA PREMIER LEAGUE!",
    "⚔️ PREMIER LEAGUE TITLE SHOWDOWN!": "⚔️ DUELO PELO TÍTULO DA PREMIER LEAGUE!",
    "⚔️ SERIE A CLASSIC SHOWDOWN!": "⚔️ CLÁSSICO DA SERIE A!",
    "⚔️ SERIE A HEAVYWEIGHT SHOWDOWN!": "⚔️ DUELO DE GIGANTES NA SERIE A!",
    "⚔️ SERIE A MATCHDAY SPECIAL!": "⚔️ ESPECIAL DE RODADA DA SERIE A!",
    "⚔️ SERIE A TITLE CLASH!": "⚔️ DUELO PELO TÍTULO DA SERIE A!",
    "⚔️ WEST LONDON DERBY SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DO OESTE DE LONDRES!",
    "⚔️ SEVILLE DERBY SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE SEVILHA!",
    "⚔️ BASQUE DERBY SPECIAL!": "⚔️ ESPECIAL DO DÉRBI BASCO!",
    "⚔️ VALENCIAN DERBY SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE VALÊNCIA!",
    "⚔️ O CLÁSSICO SPECIAL!": "⚔️ ESPECIAL DE O CLÁSSICO!",
    "⚔️ DERBY DE LISBOA SPECIAL!": "⚔️ ESPECIAL DO DÉRBI DE LISBOA!",
    "⚔️ DUTCH TITANS CLASH!": "⚔️ DUELO DE TITÃS NA HOLANDA!",
    "⭐ BRITISH SHOWDOWN IN EUROPE!": "⭐ DUELO BRITÂNICO NA EUROPA!",
    "⭐ CHAMPIONS LEAGUE NIGHT!": "⭐ NOITE DE CHAMPIONS LEAGUE!",
    "⭐ CHAMPIONS LEAGUE SHOWDOWN!": "⭐ DUELO DE CHAMPIONS LEAGUE!",
    "⭐ CHAMPIONS LEAGUE KNOCKOUT NIGHT!": "⭐ NOITE DE MATA-MATA DA CHAMPIONS!",
    "⭐ CHAMPIONS LEAGUE DECIDER NIGHT!": "⭐ NOITE DECISIVA DE CHAMPIONS LEAGUE!",
    "⭐ CHAMPIONS LEAGUE ROUND OF 16!": "⭐ OITAVAS DE FINAL DA CHAMPIONS LEAGUE!",
    "⭐ CHAMPIONS LEAGUE ROUND OF 16 DECIDER!": "⭐ VOLTA DAS OITAVAS DA CHAMPIONS LEAGUE!",
    "⭐ CHAMPIONS LEAGUE QUARTER-FINALS!": "⭐ QUARTAS DE FINAL DA CHAMPIONS LEAGUE!",
    "⭐ CHAMPIONS LEAGUE QUARTER-FINAL DECIDER!": "⭐ VOLTA DAS QUARTAS DA CHAMPIONS LEAGUE!",
    "⭐ EUROPA LEAGUE BLOCKBUSTER!": "⭐ JOGAÇO DA EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE CLASH!": "⭐ CONFRONTO DA EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE GIANTS CLASH!": "⭐ DUELO DE GIGANTES NA EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE NIGHT!": "⭐ NOITE DE EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE SHOWDOWN!": "⭐ DUELO DE EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE KNOCKOUT NIGHT!": "⭐ NOITE DE MATA-MATA DA EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE ROUND OF 16!": "⭐ OITAVAS DE FINAL DA EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE QUARTER-FINALS!": "⭐ QUARTAS DE FINAL DA EUROPA LEAGUE!",
    "⭐ CONFERENCE LEAGUE NIGHT!": "⭐ NOITE DE CONFERENCE LEAGUE!",
    "⭐ CONFERENCE LEAGUE SHOWDOWN!": "⭐ DUELO DE CONFERENCE LEAGUE!",
    "⭐ CONFERENCE LEAGUE KNOCKOUT NIGHT!": "⭐ NOITE DE MATA-MATA DA CONFERENCE LEAGUE!",
    "⭐ CONFERENCE LEAGUE ROUND OF 16!": "⭐ OITAVAS DE FINAL DA CONFERENCE LEAGUE!",
    "⭐ CONFERENCE LEAGUE QUARTER-FINALS!": "⭐ QUARTAS DE FINAL DA CONFERENCE LEAGUE!",
    "🏆 CHAMPIONS LEAGUE SEMI-FINALS!": "🏆 SEMIFINAIS DA CHAMPIONS LEAGUE!",
    "🏆 EUROPA LEAGUE SEMI-FINALS!": "🏆 SEMIFINAIS DA EUROPA LEAGUE!",
    "🏆 ROAD TO MADRID — UCL SEMI-FINALS!": "🏆 RUMO A MADRI — SEMIFINAIS DA CHAMPIONS!",
    "🏆 CONFERENCE LEAGUE SEMI-FINALS!": "🏆 SEMIFINAIS DA CONFERENCE LEAGUE!",
    "🏆 EUROPA LEAGUE FINAL SPECIAL!": "🏆 ESPECIAL FINAL DA EUROPA LEAGUE!",
    "🏆 CONFERENCE LEAGUE FINAL SPECIAL!": "🏆 ESPECIAL FINAL DA CONFERENCE LEAGUE!",
    "🏆 CHAMPIONS LEAGUE FINAL SPECIAL!": "🏆 ESPECIAL FINAL DA CHAMPIONS LEAGUE!",
    "🏆 UEFA SUPER CUP SPECIAL!": "🏆 ESPECIAL SUPERCOPA DA UEFA!",
    "🌍 NATIONS LEAGUE BLOCKBUSTER!": "🌍 JOGAÇO DA NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE CLASH!": "🌍 CONFRONTO DA NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE HEAVYWEIGHT CLASH!": "🌍 DUELO DE GIGANTES NA NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE NIGHT!": "🌍 NOITE DE NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE QUARTER-FINAL!": "🌍 QUARTAS DE FINAL DA NATIONS LEAGUE!",
    "🌍 NATIONS LEAGUE SHOWDOWN!": "🌍 DUELO DA NATIONS LEAGUE!",
    "🌍 EURO 2028 QUALIFIER!": "🌍 ELIMINATÓRIAS DA EURO 2028!",
    "🌍 INTERNATIONAL BLOCKBUSTER!": "🌍 JOGAÇO INTERNACIONAL!",
    "🌍 INTERNATIONAL RIVALRY SPECIAL!": "🌍 CLÁSSICO INTERNACIONAL!",
    "🌍 INTERNATIONAL SHOWDOWN!": "🌍 DUELO INTERNACIONAL!",
    "🏆 COPA DEL REY FINAL SPECIAL!": "🏆 ESPECIAL FINAL DA COPA DO REI!",
    "🏆 COPPA ITALIA FINAL SPECIAL!": "🏆 ESPECIAL FINAL DA COPA DA ITÁLIA!",
    "🏆 FA CUP FINAL SPECIAL!": "🏆 ESPECIAL FINAL DA FA CUP!",
    "🏆 DFB-POKAL FINAL SPECIAL!": "🏆 ESPECIAL FINAL DA COPA DA ALEMANHA!",
    "🏆 COUPE DE FRANCE FINAL SPECIAL!": "🏆 ESPECIAL FINAL DA COPA DA FRANÇA!",
    "⚔️ SUPERCLÁSICO SPECIAL!": "⚔️ ESPECIAL DO SUPERCLÁSICO!",
    "⚔️ FLA-FLU DERBY SPECIAL!": "⚔️ ESPECIAL DO CLÁSSICO FLA-FLU!",
    "⚔️ DERBY PAULISTA SPECIAL!": "⚔️ ESPECIAL DO DÉRBI PAULISTA!",
    "⚔️ BRASILEIRÃO TITANS CLASH!": "⚔️ DUELO DE TITÃS NO BRASILEIRÃO!",
    "⚔️ BRASILEIRÃO MATCHDAY SPECIAL!": "⚔️ ESPECIAL DE RODADA DO BRASILEIRÃO!",
    "⚔️ GRE-NAL DERBY SPECIAL!": "⚔️ ESPECIAL DO CLÁSSICO GRE-NAL!",
    "⚔️ CLÁSSICO DOS MILHÕES SPECIAL!": "⚔️ ESPECIAL DO CLÁSSICO DOS MILHÕES!",
    "⚔️ MAJESTOSO DERBY SPECIAL!": "⚔️ ESPECIAL DO CLÁSSICO MAJESTOSO!",
    "⚔️ CHOQUE-REI DERBY SPECIAL!": "⚔️ ESPECIAL DO CHOQUE-REI!",
    "⚔️ CLÁSICO DE AVELLANEDA SPECIAL!": "⚔️ ESPECIAL DO CLÁSICO DE AVELLANEDA!",
    "⚔️ CLÁSSICO MINEIRO SPECIAL!": "⚔️ ESPECIAL DO CLÁSSICO MINEIRO!",
    "🏆 COPA LIBERTADORES NIGHT!": "🏆 NOITE DE COPA LIBERTADORES!",
    "⚔️ PRIMERA DIVISIÓN MATCHDAY SPECIAL!": "⚔️ ESPECIAL DA PRIMERA DIVISIÓN ARGENTINA!",
    "🌍 AFC ASIAN CUP MATCHDAY SPECIAL!": "🌍 ESPECIAL DA COPA DA ÁSIA!",
    "🌍 CONCACAF GOLD CUP MATCHDAY SPECIAL!": "🌍 ESPECIAL DA COPA OURO!",
    "🌍 AFCON MATCHDAY SPECIAL!": "🌍 ESPECIAL DA COPA AFRICANA!",
    "⭐ CHAMPIONS LEAGUE LEAGUE PHASE NIGHT!": "⭐ NOITE DE FASE DE LIGA DA CHAMPIONS!",
    "⭐ CHAMPIONS LEAGUE LEAGUE PHASE DECIDER!": "⭐ RODADA DECISIVA DA CHAMPIONS LEAGUE!",
    "⭐ EUROPA LEAGUE LEAGUE PHASE NIGHT!": "⭐ NOITE DE FASE DE LIGA DA EUROPA LEAGUE!",
    "⭐ EUROPA LEAGUE LEAGUE PHASE DECIDER!": "⭐ RODADA DECISIVA DA EUROPA LEAGUE!",
    "⭐ CONFERENCE LEAGUE LEAGUE PHASE NIGHT!": "⭐ NOITE DE FASE DE LIGA DA CONFERENCE LEAGUE!",
    "⭐ CONFERENCE LEAGUE LEAGUE PHASE FINALE!": "⭐ RODADA FINAL DA FASE DE LIGA DA CONFERENCE!",
    "🌍 AUTUMN FIFA INTERNATIONAL WINDOW!": "🌍 DATA FIFA INTERNACIONAL DE OUTONO!",
    "⚔️ PREMIER LEAGUE 2027/28 KICKOFF SPECIAL!": "⚔️ ESTREIA DA PREMIER LEAGUE 2027/28!",
    "⚔️ LA LIGA 2027/28 KICKOFF SPECIAL!": "⚔️ ESTREIA DE LA LIGA 2027/28!",
    "⚔️ SERIE A 2027/28 KICKOFF SPECIAL!": "⚔️ ESTREIA DA SERIE A 2027/28!",
    "⚔️ BUNDESLIGA 2027/28 KICKOFF SPECIAL!": "⚔️ ESTREIA DA BUNDESLIGA 2027/28!",
    "⚔️ LIGUE 1 2027/28 KICKOFF SPECIAL!": "⚔️ ESTREIA DA LIGUE 1 2027/28!",
    "⚔️ PREMIER LEAGUE BOXING DAY SPECIAL!": "⚔️ ESPECIAL DE BOXING DAY NA PREMIER LEAGUE!",
    "⚔️ PREMIER LEAGUE FESTIVE FINALE!": "⚔️ RODADA FESTIVA DE FIM DE ANO NA PREMIER!",
    "⚔️ PREMIER LEAGUE NEW YEAR SPECIAL!": "⚔️ ESPECIAL DE ANO NOVO NA PREMIER LEAGUE!",
    "⚔️ LA LIGA FESTIVE MATCHDAY SPECIAL!": "⚔️ RODADA FESTIVA DE LA LIGA!",
    "⚔️ LA LIGA NEW YEAR RETURN!": "⚔️ RETORNO DE ANO NOVO EM LA LIGA!",
    "⚔️ SERIE A FESTIVE MATCHDAY SPECIAL!": "⚔️ RODADA FESTIVA DA SERIE A!",
    "⚔️ SERIE A NEW YEAR SPECIAL!": "⚔️ ESPECIAL DE ANO NOVO NA SERIE A!",
    "⚔️ BUNDESLIGA WINTER FINALE SPECIAL!": "⚔️ ÚLTIMA RODADA DO ANO NA BUNDESLIGA!",
    "⚔️ BUNDESLIGA WINTER RETURN!": "⚔️ RETORNO DE INVERNO DA BUNDESLIGA!",
    "⚔️ LIGUE 1 WINTER FINALE SPECIAL!": "⚔️ ÚLTIMA RODADA DO ANO NA LIGUE 1!",
    "⚔️ LIGUE 1 WINTER RETURN!": "⚔️ RETORNO DE INVERNO DA LIGUE 1!",
}


def generate_hook_pt(hook, clash_name="", competition=""):
    """Return an idiomatic Brazilian Portuguese social hook distinct from the English hook."""
    hook_clean = str(hook or "").strip()
    if hook_clean in HOOK_PT_MAP:
        return HOOK_PT_MAP[hook_clean]

    comp_clean = str(competition or "").strip()
    comp_lower = comp_clean.lower()
    if "champions league" in comp_lower:
        return "⭐ NOITE DE CHAMPIONS LEAGUE!"
    if "europa league" in comp_lower:
        return "⭐ NOITE DE EUROPA LEAGUE!"
    if "conference league" in comp_lower:
        return "⭐ NOITE DE CONFERENCE LEAGUE!"
    if "libertadores" in comp_lower:
        return "🏆 NOITE DE COPA LIBERTADORES!"
    if "brasileir" in comp_lower:
        return "⚔️ ESPECIAL DE RODADA DO BRASILEIRÃO!"
    if "argentine" in comp_lower or "primera divisi" in comp_lower:
        return "⚔️ ESPECIAL DA PRIMERA DIVISIÓN ARGENTINA!"
    if "asian cup" in comp_lower:
        return "🌍 ESPECIAL DA COPA DA ÁSIA!"
    if "gold cup" in comp_lower:
        return "🌍 ESPECIAL DA COPA OURO!"
    if "afcon" in comp_lower:
        return "🌍 ESPECIAL DA COPA AFRICANA!"
    if "nations league" in comp_lower:
        return "🌍 DUELO DA NATIONS LEAGUE!"
    if "international" in comp_lower:
        return "🌍 DUELO INTERNACIONAL!"
    if comp_clean:
        return f"⚔️ ESPECIAL DE RODADA — {comp_clean.upper()}!"
    return "⚔️ ESPECIAL DE RODADA!"


def _fixture_dedup_key(event):
    """Canonical deduplication key: (competition, sorted normalized club pair)."""
    comp = str(event.get("competition") or "").strip()
    home = normalize_club_name(event.get("home_club") or "")
    away = normalize_club_name(event.get("away_club") or "")
    return (comp, tuple(sorted([home, away])))


def _canonical_comp_key(comp):
    """Normalize competition names for milestone superseding and deduplication."""
    norm = normalize_search_text(comp or "")
    if not norm:
        return ""
    aliases = {
        "uefa champions league": "champions league",
        "champions league": "champions league",
        "ucl": "champions league",
        "cl": "champions league",
        "uefa europa league": "europa league",
        "europa league": "europa league",
        "uel": "europa league",
        "el": "europa league",
        "uefa conference league": "conference league",
        "uefa europa conference league": "conference league",
        "conference league": "conference league",
        "uecl": "conference league",
        "ecl": "conference league",
        "uefa super cup": "uefa super cup",
        "super cup": "uefa super cup",
        "uefa nations league": "nations league",
        "nations league": "nations league",
        "fa cup": "fa cup",
        "fa-cup": "fa cup",
        "copa del rey": "copa del rey",
        "copa-del-rey": "copa del rey",
        "dfb pokal": "dfb pokal",
        "dfb-pokal": "dfb pokal",
        "coppa italia": "coppa italia",
        "coppa-italia": "coppa italia",
        "coupe de france": "coupe de france",
        "coupe-de-france": "coupe de france",
        "brasileirao": "brasileirao",
        "brasileirão": "brasileirao",
        "copa libertadores": "copa libertadores",
        "conmebol libertadores": "copa libertadores",
        "libertadores": "copa libertadores",
        "argentine primera division": "argentine primera division",
        "argentine primera división": "argentine primera division",
        "afc asian cup": "afc asian cup",
        "concacaf gold cup": "concacaf gold cup",
        "afcon": "afcon",
    }
    return aliases.get(norm, norm)


def _is_competition_milestone(event):
    """Return True if a fixture event is a competition-level curated milestone without drawn clubs."""
    if not isinstance(event, dict):
        return False
    if event.get("milestone"):
        return True
    home = str(event.get("home_club") or "").strip()
    away = str(event.get("away_club") or "").strip()
    return not home and not away


def _parse_iso_date(date_str):
    """Parse YYYY-MM-DD into datetime.date or return None."""
    if not isinstance(date_str, str) or not date_str.strip():
        return None
    try:
        return datetime.date.fromisoformat(date_str.strip())
    except ValueError:
        return None


def deduplicate_fixtures(api_events, curated_events=None, window_days=DEDUP_WINDOW_DAYS):
    """
    Deduplicate fixtures across a +/- window_days window keyed by (competition, sorted club pair).
    When an API event and a curated event match within window_days:
      - Retain the API event's date, competition, home_club, and away_club.
      - Merge curated display metadata (clash_name, hook, hashtags) when present.
    Competition-level curated milestones automatically yield to any real API fixture for the same
    canonical competition within +/- window_days once official draws are published.
    Also collapses self-duplicates within window_days while preserving distinct colliding clashes.
    """
    curated_events = curated_events or []
    merged_records = []  # list of {"event": dict, "date_obj": date|None, "source": "api"|"curated"}
    by_key = {}  # dedup_key -> list of record indices
    api_dates_by_comp = {}  # canonical_comp_key -> list of (date_obj, date_str)
    milestone_dates_by_comp = {}  # canonical_comp_key -> list of (date_obj, date_str)

    def _find_within_window(dedup_key, date_obj):
        for idx in by_key.get(dedup_key, ()):
            existing = merged_records[idx]
            ex_date = existing["date_obj"]
            if date_obj is not None and ex_date is not None:
                if abs((date_obj - ex_date).days) <= window_days:
                    return existing
            elif existing["event"].get("date") == (date_obj.isoformat() if date_obj else None):
                return existing
        return None

    def _has_comp_match_within_window(dates_map, comp_key, date_obj, date_str):
        for ex_date, ex_str in dates_map.get(comp_key, ()):
            if date_obj is not None and ex_date is not None:
                if abs((date_obj - ex_date).days) <= window_days:
                    return True
            elif ex_str == date_str:
                return True
        return False

    deferred_milestones = []
    for raw_ev in api_events:
        if _is_competition_milestone(raw_ev):
            deferred_milestones.append(raw_ev)
            continue
        ev = dict(raw_ev)
        ev["home_club"] = normalize_club_name(ev.get("home_club", ""))
        ev["away_club"] = normalize_club_name(ev.get("away_club", ""))
        d_obj = _parse_iso_date(ev.get("date"))
        key = _fixture_dedup_key(ev)
        if _find_within_window(key, d_obj) is not None:
            continue
        idx = len(merged_records)
        merged_records.append({"event": ev, "date_obj": d_obj, "source": "api"})
        by_key.setdefault(key, []).append(idx)
        comp_key = _canonical_comp_key(ev.get("competition", ""))
        if comp_key:
            api_dates_by_comp.setdefault(comp_key, []).append((d_obj, ev.get("date")))

    for raw_ev in list(curated_events) + deferred_milestones:
        ev = dict(raw_ev)
        d_obj = _parse_iso_date(ev.get("date"))
        if _is_competition_milestone(ev):
            comp_key = _canonical_comp_key(ev.get("competition", ""))
            if comp_key and _has_comp_match_within_window(
                api_dates_by_comp, comp_key, d_obj, ev.get("date")
            ):
                # Real API fixture(s) for this competition and date window supersede the milestone
                continue
            if comp_key and _has_comp_match_within_window(
                milestone_dates_by_comp, comp_key, d_obj, ev.get("date")
            ):
                continue
            ev["home_club"] = normalize_club_name(ev.get("home_club", ""))
            ev["away_club"] = normalize_club_name(ev.get("away_club", ""))
            ev["milestone"] = True
            idx = len(merged_records)
            merged_records.append({"event": ev, "date_obj": d_obj, "source": "curated"})
            if comp_key:
                milestone_dates_by_comp.setdefault(comp_key, []).append((d_obj, ev.get("date")))
            continue

        ev["home_club"] = normalize_club_name(ev.get("home_club", ""))
        ev["away_club"] = normalize_club_name(ev.get("away_club", ""))
        key = _fixture_dedup_key(ev)
        existing = _find_within_window(key, d_obj)
        if existing is not None:
            # Retain API date/teams; merge curated display metadata
            target = existing["event"]
            if ev.get("clash_name"):
                target["clash_name"] = ev["clash_name"]
            if ev.get("hook"):
                target["hook"] = ev["hook"]
            if ev.get("hook_es"):
                target["hook_es"] = ev["hook_es"]
            if ev.get("hook_pt"):
                target["hook_pt"] = ev["hook_pt"]
            if ev.get("hashtags"):
                target["hashtags"] = list(ev["hashtags"])
            continue
        idx = len(merged_records)
        merged_records.append({"event": ev, "date_obj": d_obj, "source": "curated"})
        by_key.setdefault(key, []).append(idx)

    return [rec["event"] for rec in merged_records]


def _has_non_empty_matches(payload):
    """Return True iff payload is a dict containing a non-empty list under 'matches'."""
    if not isinstance(payload, dict):
        return False
    matches = payload.get("matches")
    return isinstance(matches, list) and len(matches) > 0


def _is_non_playable_match(match):
    """Return True if match has a normalized status in NON_PLAYABLE_STATUSES."""
    if not isinstance(match, dict):
        return False
    raw_status = match.get("status")
    if raw_status is None:
        return False
    return str(raw_status).strip().upper() in NON_PLAYABLE_STATUSES


def validate_raw_api_cache(
    raw_cache_path=DEFAULT_RAW_CACHE_FILE,
    max_age_hours=None,
    now_utc=None,
):
    """
    Validate raw API cache for all 8 required competitions, non-empty matches lists,
    non-null valid ISO-8601 fetched_at timestamps, and optional maximum cache age (TTL staleness).
    Returns (is_valid: bool, errors: list[str]).
    """
    errors = []
    if not os.path.exists(raw_cache_path):
        return False, [f"Raw API cache file missing: {raw_cache_path}"]
    try:
        with open(raw_cache_path, encoding="utf-8") as f:
            raw_data = json.load(f)
    except Exception as e:
        return False, [f"Failed to read raw API cache {raw_cache_path}: {e}"]

    if not isinstance(raw_data, dict):
        return False, [f"Raw API cache must be a JSON object: {raw_cache_path}"]

    for comp in REQUIRED_COMPETITIONS:
        entry = raw_data.get(comp)
        if not isinstance(entry, dict):
            errors.append(f"Raw API cache missing required competition '{comp}'")
            continue
        if not _has_non_empty_matches(entry):
            errors.append(f"Raw API cache competition '{comp}' has empty or missing matches list")
        fetched_at = entry.get("fetched_at")
        if _parse_iso_utc(fetched_at) is None:
            errors.append(
                f"Raw API cache competition '{comp}' has null or invalid fetched_at timestamp: {fetched_at!r}"
            )
            continue
        if max_age_hours is not None and _is_cache_entry_stale(
            entry, ttl_hours=max_age_hours, now_utc=now_utc
        ):
            errors.append(
                f"Raw API cache competition '{comp}' is stale (fetched_at={fetched_at!r}, "
                f"max_age_hours={max_age_hours})"
            )
    return (len(errors) == 0), errors


def _load_raw_api_club_match_dates(raw_cache_path):
    """Return dict mapping ISO date -> list of (comp_code, home, away) from raw API cache."""
    club_dates = {}
    if not raw_cache_path or not os.path.exists(raw_cache_path):
        return club_dates
    try:
        with open(raw_cache_path, encoding="utf-8") as f:
            raw_data = json.load(f)
    except Exception:
        return club_dates
    if not isinstance(raw_data, dict):
        return club_dates
    for comp_code, comp_data in raw_data.items():
        if comp_code not in REQUIRED_COMPETITIONS or not isinstance(comp_data, dict):
            continue
        matches = comp_data.get("matches")
        if not isinstance(matches, list):
            continue
        for m in matches:
            if not isinstance(m, dict) or _is_non_playable_match(m):
                continue
            d_str = str(m.get("utcDate") or "")[:10]
            if len(d_str) == 10:
                home = (m.get("homeTeam") or {}).get("name", "")
                away = (m.get("awayTeam") or {}).get("name", "")
                club_dates.setdefault(d_str, []).append((comp_code, home, away))
    return club_dates


def _collect_horizon_warnings(
    raw_cache_path,
    ledger_path=DEFAULT_LEDGER_FILE,
    curated_fixtures=None,
    now_date=None,
):
    """
    Compare per-competition raw cache coverage and future curated international fixtures
    against the schedule ledger horizon, returning non-blocking warning strings.
    """
    if not ledger_path or not os.path.exists(ledger_path):
        return []
    try:
        with open(ledger_path, encoding="utf-8") as f:
            ledger_data = json.load(f)
    except Exception:
        return []
    if not isinstance(ledger_data, dict):
        return []

    ledger_dates = [d for d in (_parse_iso_date(k) for k in ledger_data.keys()) if d is not None]
    if not ledger_dates:
        return []
    ledger_horizon = max(ledger_dates)

    warnings = []
    curated_list = CURATED_TOURNAMENT_FIXTURES if curated_fixtures is None else curated_fixtures
    curated_milestone_dates_by_comp = {}
    for ev in curated_list:
        if not isinstance(ev, dict) or not _is_competition_milestone(ev):
            continue
        d_obj = _parse_iso_date(ev.get("date"))
        comp_key = _canonical_comp_key(ev.get("competition", ""))
        if d_obj is not None and comp_key:
            curated_milestone_dates_by_comp.setdefault(comp_key, []).append(d_obj)

    if raw_cache_path and os.path.exists(raw_cache_path):
        try:
            with open(raw_cache_path, encoding="utf-8") as f:
                raw_data = json.load(f)
        except Exception:
            raw_data = None
        if isinstance(raw_data, dict):
            for comp in REQUIRED_COMPETITIONS:
                entry = raw_data.get(comp)
                if not isinstance(entry, dict):
                    continue
                matches = entry.get("matches")
                if not isinstance(matches, list):
                    continue
                comp_dates = []
                for m in matches:
                    if not isinstance(m, dict) or _is_non_playable_match(m):
                        continue
                    d_obj = _parse_iso_date(str(m.get("utcDate") or "")[:10])
                    if d_obj is not None:
                        comp_dates.append(d_obj)
                comp_key = _canonical_comp_key(COMP_NAMES.get(comp, ""))
                if comp_key:
                    comp_dates.extend(curated_milestone_dates_by_comp.get(comp_key, ()))
                if comp_dates:
                    max_comp_date = max(comp_dates)
                    if max_comp_date < ledger_horizon:
                        gap_days = (ledger_horizon - max_comp_date).days
                        warnings.append(
                            f"Competition '{comp}' raw cache coverage ends on "
                            f"{max_comp_date.isoformat()}, falling short of schedule ledger "
                            f"horizon {ledger_horizon.isoformat()} by {gap_days} days"
                        )

    ref_date = now_date or datetime.datetime.now(datetime.UTC).date()
    future_curated_dates = [
        d_obj
        for ev in curated_list
        if isinstance(ev, dict)
        and (d_obj := _parse_iso_date(ev.get("date"))) is not None
        and d_obj >= ref_date
    ]
    if not future_curated_dates:
        warnings.append(
            f"CURATED_TOURNAMENT_FIXTURES has 0 future international entries "
            f"(as of {ref_date.isoformat()}); schedule ledger horizon extends to "
            f"{ledger_horizon.isoformat()}"
        )
    else:
        max_curated_date = max(future_curated_dates)
        if max_curated_date < ledger_horizon:
            gap_days = (ledger_horizon - max_curated_date).days
            warnings.append(
                f"CURATED_TOURNAMENT_FIXTURES future coverage ({len(future_curated_dates)} "
                f"entries) ends on {max_curated_date.isoformat()}, falling short of schedule "
                f"ledger horizon {ledger_horizon.isoformat()} by {gap_days} days"
            )

    return warnings


def validate_fixtures(
    fixtures=None,
    raw_cache_path=DEFAULT_RAW_CACHE_FILE,
    check_raw_cache=False,
    window_days=DEDUP_WINDOW_DAYS,
    max_cache_age_hours=None,
    ledger_path=DEFAULT_LEDGER_FILE,
):
    """
    Validate fixtures dataset for format, dates, canonical club normalization, +/-2-day
    duplicate clashes, international-vs-club date collisions, and (optionally strictly)
    raw API cache completeness and freshness.
    """
    if fixtures is None:
        fixtures = load_fixtures()
    print(f"\n🔍 Validating {len(fixtures)} fixtures...")
    errors = []
    dates_seen = set()
    by_dedup_key = {}
    club_dates_in_cal = {}
    intl_fixtures = []
    milestone_fixtures = []
    real_dates_by_comp = {}

    for idx, f in enumerate(fixtures):
        date_str = f.get("date")
        date_obj = _parse_iso_date(date_str)
        if date_obj is None:
            errors.append(f"Fixture #{idx + 1}: Invalid ISO date '{date_str}'")

        is_milestone = _is_competition_milestone(f)
        req_fields = (
            ["clash_name", "competition"]
            if is_milestone
            else ["clash_name", "competition", "home_club", "away_club"]
        )
        for req in req_fields:
            if not f.get(req):
                errors.append(f"Fixture on {date_str}: Missing required field '{req}'")

        # Strictly verify canonical club names without mutating fixture dicts in memory
        raw_home = f.get("home_club")
        raw_away = f.get("away_club")
        if raw_home:
            h_norm = normalize_club_name(raw_home)
            if h_norm != raw_home:
                errors.append(
                    f"Fixture on {date_str}: Non-canonical home_club '{raw_home}' "
                    f"(expected '{h_norm}')"
                )
        if raw_away:
            a_norm = normalize_club_name(raw_away)
            if a_norm != raw_away:
                errors.append(
                    f"Fixture on {date_str}: Non-canonical away_club '{raw_away}' "
                    f"(expected '{a_norm}')"
                )

        dates_seen.add(date_str)

        if date_obj is not None:
            dkey = _fixture_dedup_key(f)
            by_dedup_key.setdefault(dkey, []).append((date_obj, f))

            comp = str(f.get("competition") or "").strip()
            comp_key = _canonical_comp_key(comp)
            if is_milestone:
                milestone_fixtures.append((date_obj, comp_key, f))
            elif comp in INTERNATIONAL_COMPETITIONS:
                intl_fixtures.append((date_str, f))
            else:
                club_dates_in_cal.setdefault(date_str, []).append(f)
                if comp_key:
                    real_dates_by_comp.setdefault(comp_key, []).append((date_obj, f))

    # Check consecutive-day / +/- window_days duplicate clashes
    for dkey, entries in sorted(by_dedup_key.items()):
        entries_sorted = sorted(entries, key=lambda item: item[0])
        for i in range(len(entries_sorted) - 1):
            d1, ev1 = entries_sorted[i]
            d2, ev2 = entries_sorted[i + 1]
            gap = (d2 - d1).days
            if gap <= window_days:
                errors.append(
                    f"Duplicate clash within {window_days} days for {dkey[0]} "
                    f"({dkey[1][0]} vs {dkey[1][1]}): {d1.isoformat()} and {d2.isoformat()} "
                    f"(gap={gap}d)"
                )

    # Ensure competition-level curated milestones never overlap real API fixtures on the same competition/window
    for m_date, comp_key, m_ev in milestone_fixtures:
        for real_date, real_ev in real_dates_by_comp.get(comp_key, ()):
            gap = abs((m_date - real_date).days)
            if gap <= window_days:
                errors.append(
                    f"Curated milestone '{m_ev.get('clash_name')}' on {m_date.isoformat()} "
                    f"was not superseded by real {real_ev.get('competition')} fixture "
                    f"'{real_ev.get('clash_name')}' on {real_date.isoformat()} (gap={gap}d)"
                )
                break

    # Check curated FIFA-window international dates colliding with real European club fixtures
    raw_club_dates = _load_raw_api_club_match_dates(raw_cache_path)
    for date_str, intl_ev in intl_fixtures:
        if intl_ev.get("competition") not in FIFA_WINDOW_INTERNATIONAL_COMPETITIONS:
            continue
        cal_clubs = [
            c
            for c in club_dates_in_cal.get(date_str, [])
            if c.get("competition") in EUROPEAN_CLUB_COMPETITION_NAMES
        ]
        raw_clubs = raw_club_dates.get(date_str, [])
        if cal_clubs:
            sample = ", ".join(
                f"{c.get('competition')}: {c.get('clash_name')}" for c in cal_clubs[:2]
            )
            errors.append(
                f"International fixture '{intl_ev.get('clash_name')}' on {date_str} "
                f"collides with club fixture(s): {sample}"
            )
        elif raw_clubs:
            sample = ", ".join(f"{c[0]}: {c[1]} vs {c[2]}" for c in raw_clubs[:2])
            errors.append(
                f"International fixture '{intl_ev.get('clash_name')}' on {date_str} "
                f"collides with raw API club matchday ({len(raw_clubs)} matches, e.g. {sample})"
            )

    # Check raw API cache completeness, fetched_at timestamps, and optional TTL freshness
    if raw_cache_path:
        raw_ok, raw_errors = validate_raw_api_cache(
            raw_cache_path, max_age_hours=max_cache_age_hours
        )
        if not raw_ok:
            if check_raw_cache:
                errors.extend(raw_errors)
            else:
                print(f"⚠️ Raw API cache warnings ({len(raw_errors)}):")
                for w in raw_errors:
                    print(f"  • {w}")

    # Emit non-blocking horizon warnings when competition or curated coverage trails the ledger
    horizon_warnings = _collect_horizon_warnings(raw_cache_path, ledger_path=ledger_path)
    if horizon_warnings:
        print(f"⚠️ Coverage horizon warnings ({len(horizon_warnings)}):")
        for w in horizon_warnings:
            print(f"  • {w}")

    if errors:
        print(f"❌ Found {len(errors)} validation errors:")
        for err in errors:
            print(f"  • {err}")
        return False
    else:
        print(
            f"✅ All {len(fixtures)} fixtures are strictly valid across {len(dates_seen)} distinct matchdays."
        )
        return True


def add_fixture(date_str, clash_name, home_club, away_club, competition, hook=None, hashtags=None):
    """Add or update a fixture in the calendar."""
    fixtures = load_fixtures()
    home_club = normalize_club_name(home_club)
    away_club = normalize_club_name(away_club)

    if not hook or not hashtags:
        gen_hook, gen_tags = generate_default_hook_and_tags(
            clash_name, home_club, away_club, competition
        )
        hook = hook or gen_hook
        hashtags = hashtags or gen_tags

    hook_es = generate_hook_es(hook, clash_name=clash_name, competition=competition)
    hook_pt = generate_hook_pt(hook, clash_name=clash_name, competition=competition)

    # Check if matching fixture exists on date
    updated = False
    target_pair = {home_club, away_club}
    for f in fixtures:
        if f.get("date") == date_str and {f.get("home_club"), f.get("away_club")} == target_pair:
            f["clash_name"] = clash_name
            f["competition"] = competition
            f["home_club"] = home_club
            f["away_club"] = away_club
            f["hook"] = hook
            f["hook_es"] = hook_es
            f["hook_pt"] = hook_pt
            f["hashtags"] = hashtags
            updated = True
            print(f"🔄 Updated existing fixture on {date_str}: {clash_name}")
            break

    if not updated:
        fixtures.append(
            {
                "date": date_str,
                "clash_name": clash_name,
                "competition": competition,
                "home_club": home_club,
                "away_club": away_club,
                "hashtags": hashtags,
                "hook": hook,
                "hook_es": hook_es,
                "hook_pt": hook_pt,
            }
        )
        print(f"➕ Added new fixture on {date_str}: {clash_name}")

    save_fixtures(fixtures)


def get_derby_metadata(home, away, comp):
    """
    Returns (clash_name, hook, hashtags) with specific branding for famous rivalries.
    """
    pair = set([home, away])
    if pair == {"Real Madrid", "Barcelona"}:
        return (
            "El Clásico",
            "⚔️ EL CLÁSICO SPECIAL!",
            ["#ElClasico", "#RealMadrid", "#FCBarcelona", "#LaLiga"],
        )
    if pair == {"Atletico Madrid", "Real Madrid"}:
        return (
            "Madrid Derby",
            "⚔️ MADRID DERBY SPECIAL!",
            ["#DerbiMadrileno", "#RealMadrid", "#Atleti", "#LaLiga"],
        )
    if pair == {"Barcelona", "Atletico Madrid"}:
        return (
            "Barcelona vs Atletico Madrid",
            "⚔️ LA LIGA TITANS SHOWDOWN!",
            ["#BarcaAtleti", "#LaLiga", "#Barcelona", "#Atleti"],
        )
    if pair == {"Manchester City", "Manchester United"}:
        return (
            "Manchester Derby",
            "⚔️ MANCHESTER DERBY SPECIAL!",
            ["#ManchesterDerby", "#ManCity", "#MUFC", "#PremierLeague"],
        )
    if pair == {"Arsenal", "Tottenham"}:
        return (
            "North London Derby",
            "⚔️ NORTH LONDON DERBY SPECIAL!",
            ["#NorthLondonDerby", "#Arsenal", "#COYS", "#PremierLeague"],
        )
    if pair == {"Liverpool", "Manchester United"}:
        return (
            "North West Derby",
            "⚔️ NORTH WEST DERBY SPECIAL!",
            ["#NorthWestDerby", "#LFC", "#MUFC", "#PremierLeague"],
        )
    if pair == {"Arsenal", "Chelsea"}:
        return (
            "Arsenal vs Chelsea (London Derby)",
            "⚔️ LONDON DERBY SHOWDOWN!",
            ["#LondonDerby", "#Arsenal", "#Chelsea", "#PremierLeague"],
        )
    if pair == {"Chelsea", "Tottenham"}:
        return (
            "Chelsea vs Tottenham",
            "⚔️ LONDON DERBY CLASH!",
            ["#LondonDerby", "#Chelsea", "#COYS", "#PremierLeague"],
        )
    if comp == "Premier League":
        if pair == {"Manchester City", "Arsenal"}:
            return (
                "Manchester City vs Arsenal",
                "⚔️ PREMIER LEAGUE TITLE SHOWDOWN!",
                ["#TitleRace", "#ManCity", "#Arsenal", "#PremierLeague"],
            )
        if pair == {"Liverpool", "Manchester City"}:
            return (
                "Liverpool vs Manchester City",
                "⚔️ PREMIER LEAGUE TITANS CLASH!",
                ["#LIVMCI", "#Liverpool", "#ManCity", "#PremierLeague"],
            )
        if pair == {"Chelsea", "Manchester City"}:
            return (
                "Chelsea vs Manchester City",
                "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
                ["#CHEMCI", "#Chelsea", "#ManCity", "#PremierLeague"],
            )
        if pair == {"Chelsea", "Liverpool"}:
            return (
                "Chelsea vs Liverpool",
                "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
                ["#CHELIV", "#Chelsea", "#Liverpool", "#PremierLeague"],
            )
        if pair == {"Liverpool", "Arsenal"}:
            return (
                "Liverpool vs Arsenal",
                "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
                ["#LIVARS", "#Liverpool", "#Arsenal", "#PremierLeague"],
            )
        if pair == {"Manchester United", "Arsenal"}:
            return (
                "Manchester United vs Arsenal",
                "⚔️ PREMIER LEAGUE RIVALRY SPECIAL!",
                ["#MUNARS", "#MUFC", "#Arsenal", "#PremierLeague"],
            )
        if pair == {"Manchester United", "Chelsea"}:
            return (
                "Manchester United vs Chelsea",
                "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
                ["#MUNCHE", "#MUFC", "#Chelsea", "#PremierLeague"],
            )
        if pair == {"Tottenham", "Manchester City"}:
            return (
                "Tottenham vs Manchester City",
                "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
                ["#TOTMCI", "#COYS", "#ManCity", "#PremierLeague"],
            )
        if pair == {"Tottenham", "Liverpool"}:
            return (
                "Tottenham vs Liverpool",
                "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
                ["#TOTLIV", "#COYS", "#Liverpool", "#PremierLeague"],
            )
        if pair == {"Tottenham", "Manchester United"}:
            return (
                "Tottenham vs Manchester United",
                "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
                ["#TOTMUN", "#COYS", "#MUFC", "#PremierLeague"],
            )
    if pair == {"Inter", "AC Milan"}:
        return (
            "Derby della Madonnina",
            "⚔️ DERBY DELLA MADONNINA SPECIAL!",
            ["#InterMilan", "#DerbyMilano", "#SerieA", "#Inter", "#ACMilan"],
        )
    if pair == {"Inter", "Juventus"}:
        return (
            "Derby d'Italia",
            "⚔️ DERBY D'ITALIA SPECIAL!",
            ["#InterJuve", "#DerbyDItalia", "#SerieA", "#Inter", "#Juventus"],
        )
    if pair == {"AC Milan", "Juventus"}:
        return (
            "AC Milan vs Juventus",
            "⚔️ SERIE A CLASSIC SHOWDOWN!",
            ["#MilanJuve", "#SerieA", "#ACMilan", "#Juventus"],
        )
    if pair == {"Roma", "Lazio"}:
        return (
            "Derby della Capitale",
            "⚔️ DERBY DELLA CAPITALE SPECIAL!",
            ["#DerbyDellaCapitale", "#Roma", "#Lazio", "#SerieA"],
        )
    if pair == {"Bayern Munich", "Borussia Dortmund"}:
        return (
            "Der Klassiker",
            "⚔️ DER KLASSIKER SPECIAL!",
            ["#DerKlassiker", "#BVBFCB", "#Bundesliga", "#BayernMunich", "#BVB"],
        )
    if pair == {"Paris Saint-Germain", "Marseille"}:
        return "Le Classique", "⚔️ LE CLASSIQUE SPECIAL!", ["#LeClassique", "#PSG", "#OM", "#Ligue1"]
    if pair == {"Sevilla", "Real Betis"}:
        return (
            "Seville Derby",
            "⚔️ SEVILLE DERBY SPECIAL!",
            ["#ElGranDerbi", "#SevilleDerby", "#SevillaFC", "#RealBetis", "#LaLiga"],
        )
    if pair == {"Athletic Club", "Real Sociedad"}:
        return (
            "Basque Derby",
            "⚔️ BASQUE DERBY SPECIAL!",
            ["#BasqueDerby", "#EuskalDerbia", "#AthleticClub", "#RealSociedad", "#LaLiga"],
        )
    if pair == {"Valencia", "Villarreal"}:
        return (
            "Valencian Community Derby",
            "⚔️ VALENCIAN DERBY SPECIAL!",
            ["#DerbiComunitat", "#Valencia", "#Villarreal", "#LaLiga"],
        )
    if pair == {"Porto", "Benfica"}:
        return (
            "O Clássico",
            "⚔️ O CLÁSSICO SPECIAL!",
            ["#OClassico", "#FCPorto", "#Benfica", "#" + comp.replace(" ", "")],
        )
    if pair == {"Sporting CP", "Benfica"}:
        return (
            "Derby de Lisboa",
            "⚔️ DERBY DE LISBOA SPECIAL!",
            ["#DerbyDeLisboa", "#SportingCP", "#Benfica", "#" + comp.replace(" ", "")],
        )
    if pair == {"Feyenoord", "PSV Eindhoven"}:
        return (
            "Feyenoord vs PSV Eindhoven",
            "⚔️ DUTCH TITANS CLASH!",
            ["#FEYPSV", "#Feyenoord", "#PSV", "#" + comp.replace(" ", "")],
        )
    comp_tag = "#" + comp.replace(" ", "")
    if pair == {"Liverpool", "Everton"}:
        return (
            "Merseyside Derby",
            "⚔️ MERSEYSIDE DERBY SPECIAL!",
            ["#MerseysideDerby", "#LFC", "#EFC", comp_tag],
        )
    if pair == {"Barcelona", "Espanyol"}:
        return (
            "Derbi Barceloní",
            "⚔️ DERBI BARCELONÍ SPECIAL!",
            ["#DerbiBarceloni", "#FCBarcelona", "#Espanyol", comp_tag],
        )
    if pair == {"Juventus", "Torino"}:
        return (
            "Derby della Mole",
            "⚔️ DERBY DELLA MOLE SPECIAL!",
            ["#DerbyDellaMole", "#Juventus", "#Torino", comp_tag],
        )
    if pair == {"Chelsea", "Fulham"}:
        return (
            "West London Derby",
            "⚔️ WEST LONDON DERBY SPECIAL!",
            ["#WestLondonDerby", "#Chelsea", "#Fulham", comp_tag],
        )
    if pair == {"Napoli", "Roma"}:
        return (
            "Derby del Sole",
            "⚔️ DERBY DEL SOLE SPECIAL!",
            ["#DerbyDelSole", "#Napoli", "#Roma", comp_tag],
        )
    if pair == {"Marseille", "Lyon"}:
        return (
            "Olympico",
            "⚔️ OLYMPICO SPECIAL!",
            ["#Olympico", "#OM", "#OL", comp_tag],
        )
    if pair == {"Bayern Munich", "Bayer Leverkusen"}:
        return (
            f"{home} vs {away}",
            "⚔️ BUNDESLIGA TITANS CLASH!",
            ["#FCBB04", "#BayernMunich", "#BayerLeverkusen", comp_tag],
        )
    if pair == {"Paris Saint-Germain", "Lyon"}:
        return (
            f"{home} vs {away}",
            "⚔️ LIGUE 1 GIANTS SHOWDOWN!",
            ["#PSGOL", "#PSG", "#OL", comp_tag],
        )
    if pair == {"Inter", "Napoli"}:
        return (
            f"{home} vs {away}",
            "⚔️ SERIE A TITLE CLASH!",
            ["#InterNapoli", "#Inter", "#Napoli", comp_tag],
        )
    if pair == {"Juventus", "Napoli"}:
        return (
            f"{home} vs {away}",
            "⚔️ SERIE A HEAVYWEIGHT SHOWDOWN!",
            ["#JuveNapoli", "#Juventus", "#Napoli", comp_tag],
        )
    # Marquee South American rivalries
    if pair == {"River Plate", "Boca Juniors"}:
        return (
            "Superclásico",
            "⚔️ SUPERCLÁSICO SPECIAL!",
            ["#Superclasico", "#RiverPlate", "#BocaJuniors", comp_tag],
        )
    if pair == {"Flamengo", "Fluminense"}:
        return (
            "Fla-Flu",
            "⚔️ FLA-FLU DERBY SPECIAL!",
            ["#FlaFlu", "#Flamengo", "#Fluminense", comp_tag],
        )
    if pair == {"Palmeiras", "Corinthians"}:
        return (
            "Derby Paulista",
            "⚔️ DERBY PAULISTA SPECIAL!",
            ["#DerbyPaulista", "#Palmeiras", "#Corinthians", comp_tag],
        )
    if pair == {"Flamengo", "Palmeiras"}:
        return (
            f"{home} vs {away}",
            "⚔️ BRASILEIRÃO TITANS CLASH!",
            ["#FLAPAL", "#Flamengo", "#Palmeiras", comp_tag],
        )
    if pair == {"Grêmio", "Internacional"}:
        return (
            "Gre-Nal",
            "⚔️ GRE-NAL DERBY SPECIAL!",
            ["#GreNal", "#Gremio", "#Internacional", comp_tag],
        )
    if pair == {"Flamengo", "Vasco Da Gama"}:
        return (
            "Clássico dos Milhões",
            "⚔️ CLÁSSICO DOS MILHÕES SPECIAL!",
            ["#ClassicoDosMilhoes", "#Flamengo", "#Vasco", comp_tag],
        )
    if pair == {"São Paulo", "Corinthians"}:
        return (
            "Majestoso",
            "⚔️ MAJESTOSO DERBY SPECIAL!",
            ["#Majestoso", "#SaoPaulo", "#Corinthians", comp_tag],
        )
    if pair == {"São Paulo", "Palmeiras"}:
        return (
            "Choque-Rei",
            "⚔️ CHOQUE-REI DERBY SPECIAL!",
            ["#ChoqueRei", "#SaoPaulo", "#Palmeiras", comp_tag],
        )
    if pair == {"Racing Club", "Independiente"}:
        return (
            "Clásico de Avellaneda",
            "⚔️ CLÁSICO DE AVELLANEDA SPECIAL!",
            ["#ClasicoDeAvellaneda", "#RacingClub", "#Independiente", comp_tag],
        )
    if pair == {"Atlético-MG", "Cruzeiro"}:
        return (
            "Clássico Mineiro",
            "⚔️ CLÁSSICO MINEIRO SPECIAL!",
            ["#ClassicoMineiro", "#AtleticoMG", "#Cruzeiro", comp_tag],
        )

    th = "#" + home.replace(" ", "")
    ta = "#" + away.replace(" ", "")
    if comp == "Champions League":
        return (
            f"{home} vs {away}",
            "⭐ CHAMPIONS LEAGUE NIGHT!",
            ["#UCL", "#ChampionsLeague", th, ta],
        )
    if comp in ["Europa League", "UEFA Europa League"]:
        return f"{home} vs {away}", "⭐ EUROPA LEAGUE NIGHT!", ["#UEL", "#EuropaLeague", th, ta]
    if comp in ["Conference League", "UEFA Conference League"]:
        return (
            f"{home} vs {away}",
            "⭐ CONFERENCE LEAGUE NIGHT!",
            ["#UECL", "#ConferenceLeague", th, ta],
        )
    if comp == "Copa Libertadores":
        return (
            f"{home} vs {away}",
            "🏆 COPA LIBERTADORES NIGHT!",
            ["#Libertadores", "#CopaLibertadores", th, ta],
        )
    if comp == "Brasileirão":
        return (
            f"{home} vs {away}",
            "⚔️ BRASILEIRÃO MATCHDAY SPECIAL!",
            ["#Brasileirao", th, ta],
        )
    if comp == "Argentine Primera División":
        return (
            f"{home} vs {away}",
            "⚔️ PRIMERA DIVISIÓN MATCHDAY SPECIAL!",
            ["#LigaProfesional", th, ta],
        )
    if comp in ["UEFA Nations League", "Nations League"]:
        return f"{home} vs {away}", "🌍 NATIONS LEAGUE NIGHT!", ["#NationsLeague", th, ta]
    if comp == "AFC Asian Cup":
        return (
            f"{home} vs {away}",
            "🌍 AFC ASIAN CUP MATCHDAY SPECIAL!",
            ["#AsianCup2027", th, ta],
        )
    if comp == "CONCACAF Gold Cup":
        return (
            f"{home} vs {away}",
            "🌍 CONCACAF GOLD CUP MATCHDAY SPECIAL!",
            ["#GoldCup2027", th, ta],
        )
    if comp == "AFCON":
        return f"{home} vs {away}", "🌍 AFCON MATCHDAY SPECIAL!", ["#AFCON2027", th, ta]
    return (
        f"{home} vs {away}",
        f"⚔️ {comp.upper()} MATCHDAY SPECIAL!",
        [th, ta, "#" + comp.replace(" ", "")],
    )


# Curated International (UEFA Nations League) matchday events on verified non-club windows
CURATED_TOURNAMENT_FIXTURES = [
    # UEFA Nations League International Windows (non-colliding with domestic/UCL club matchdays)
    {
        "date": "2026-11-14",
        "clash_name": "France vs Italy",
        "competition": "UEFA Nations League",
        "home_club": "France",
        "away_club": "Italy",
        "hashtags": ["#NationsLeague", "#France", "#Italy", "#FRAITA"],
        "hook": "🌍 NATIONS LEAGUE BLOCKBUSTER!",
        "hook_es": "🌍 ¡PARTIDAZO DE NATIONS LEAGUE!",
    },
    {
        "date": "2026-11-17",
        "clash_name": "Spain vs Switzerland",
        "competition": "UEFA Nations League",
        "home_club": "Spain",
        "away_club": "Switzerland",
        "hashtags": ["#NationsLeague", "#Spain", "#Switzerland", "#SUIESP"],
        "hook": "🌍 NATIONS LEAGUE CLASH!",
        "hook_es": "🌍 ¡CHOQUE DE NATIONS LEAGUE!",
    },
    {
        "date": "2027-03-25",
        "clash_name": "Netherlands vs Spain",
        "competition": "UEFA Nations League",
        "home_club": "Netherlands",
        "away_club": "Spain",
        "hashtags": ["#NationsLeague", "#Netherlands", "#Spain", "#NEDESP"],
        "hook": "🌍 NATIONS LEAGUE QUARTER-FINAL!",
        "hook_es": "🌍 ¡CUARTOS DE FINAL DE NATIONS LEAGUE!",
    },
    {
        "date": "2027-03-28",
        "clash_name": "France vs Croatia",
        "competition": "UEFA Nations League",
        "home_club": "France",
        "away_club": "Croatia",
        "hashtags": ["#NationsLeague", "#France", "#Croatia", "#FRACRO"],
        "hook": "🌍 NATIONS LEAGUE QUARTER-FINAL!",
        "hook_es": "🌍 ¡CUARTOS DE FINAL DE NATIONS LEAGUE!",
    },
    # Verified 2026/27 UEFA Knockout Milestones & UEFA Super Cup
    # Competition-level placeholders automatically superseded once official draws arrive from API sync.
    {
        "date": "2027-02-16",
        "clash_name": "UEFA Champions League Knockout Play-offs",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLKnockouts"],
        "hook": "⭐ CHAMPIONS LEAGUE KNOCKOUT NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE ELIMINATORIAS DE CHAMPIONS!",
    },
    {
        "date": "2027-02-18",
        "clash_name": "UEFA Europa League Knockout Play-offs",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELKnockouts"],
        "hook": "⭐ EUROPA LEAGUE KNOCKOUT NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE ELIMINATORIAS DE EUROPA LEAGUE!",
    },
    {
        "date": "2027-02-23",
        "clash_name": "UEFA Champions League Knockout Play-offs (2nd Leg)",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLKnockouts"],
        "hook": "⭐ CHAMPIONS LEAGUE DECIDER NIGHT!",
        "hook_es": "⭐ ¡NOCHE DECISIVA DE CHAMPIONS LEAGUE!",
    },
    {
        "date": "2027-02-25",
        "clash_name": "UEFA Conference League Knockout Play-offs",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLKnockouts"],
        "hook": "⭐ CONFERENCE LEAGUE KNOCKOUT NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE ELIMINATORIAS DE CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-03-09",
        "clash_name": "UEFA Champions League Round of 16",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLR16"],
        "hook": "⭐ CHAMPIONS LEAGUE ROUND OF 16!",
        "hook_es": "⭐ ¡OCTAVOS DE FINAL DE CHAMPIONS LEAGUE!",
    },
    {
        "date": "2027-03-11",
        "clash_name": "UEFA Europa League Round of 16",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELR16"],
        "hook": "⭐ EUROPA LEAGUE ROUND OF 16!",
        "hook_es": "⭐ ¡OCTAVOS DE FINAL DE EUROPA LEAGUE!",
    },
    {
        "date": "2027-03-16",
        "clash_name": "UEFA Champions League Round of 16 (2nd Leg)",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLR16"],
        "hook": "⭐ CHAMPIONS LEAGUE ROUND OF 16 DECIDER!",
        "hook_es": "⭐ ¡VUELTA DE OCTAVOS DE CHAMPIONS LEAGUE!",
    },
    {
        "date": "2027-03-18",
        "clash_name": "UEFA Conference League Round of 16",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLR16"],
        "hook": "⭐ CONFERENCE LEAGUE ROUND OF 16!",
        "hook_es": "⭐ ¡OCTAVOS DE FINAL DE CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-04-06",
        "clash_name": "UEFA Champions League Quarter-Finals",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLQF"],
        "hook": "⭐ CHAMPIONS LEAGUE QUARTER-FINALS!",
        "hook_es": "⭐ ¡CUARTOS DE FINAL DE CHAMPIONS LEAGUE!",
    },
    {
        "date": "2027-04-08",
        "clash_name": "UEFA Europa League Quarter-Finals",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELQF"],
        "hook": "⭐ EUROPA LEAGUE QUARTER-FINALS!",
        "hook_es": "⭐ ¡CUARTOS DE FINAL DE EUROPA LEAGUE!",
    },
    {
        "date": "2027-04-13",
        "clash_name": "UEFA Champions League Quarter-Finals (2nd Leg)",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLQF"],
        "hook": "⭐ CHAMPIONS LEAGUE QUARTER-FINAL DECIDER!",
        "hook_es": "⭐ ¡VUELTA DE CUARTOS DE CHAMPIONS LEAGUE!",
    },
    {
        "date": "2027-04-15",
        "clash_name": "UEFA Conference League Quarter-Finals",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLQF"],
        "hook": "⭐ CONFERENCE LEAGUE QUARTER-FINALS!",
        "hook_es": "⭐ ¡CUARTOS DE FINAL DE CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-04-27",
        "clash_name": "UEFA Champions League Semi-Finals",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLSF"],
        "hook": "🏆 CHAMPIONS LEAGUE SEMI-FINALS!",
        "hook_es": "🏆 ¡SEMIFINALES DE CHAMPIONS LEAGUE!",
    },
    {
        "date": "2027-04-29",
        "clash_name": "UEFA Europa League Semi-Finals",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELSF"],
        "hook": "🏆 EUROPA LEAGUE SEMI-FINALS!",
        "hook_es": "🏆 ¡SEMIFINALES DE EUROPA LEAGUE!",
    },
    {
        "date": "2027-05-04",
        "clash_name": "UEFA Champions League Semi-Finals (2nd Leg)",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLSF"],
        "hook": "🏆 ROAD TO MADRID — UCL SEMI-FINALS!",
        "hook_es": "🏆 ¡RUMBO A MADRID — SEMIFINALES DE CHAMPIONS!",
    },
    {
        "date": "2027-05-06",
        "clash_name": "UEFA Conference League Semi-Finals",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLSF"],
        "hook": "🏆 CONFERENCE LEAGUE SEMI-FINALS!",
        "hook_es": "🏆 ¡SEMIFINALES DE CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-05-26",
        "clash_name": "UEFA Europa League Final (Frankfurt)",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UELFinal", "#UEL", "#EuropaLeague"],
        "hook": "🏆 EUROPA LEAGUE FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE EUROPA LEAGUE!",
    },
    {
        "date": "2027-06-02",
        "clash_name": "UEFA Conference League Final (Istanbul)",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECLFinal", "#UECL", "#ConferenceLeague"],
        "hook": "🏆 CONFERENCE LEAGUE FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-06-05",
        "clash_name": "UEFA Champions League Final (Madrid)",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCLFinal", "#UCL", "#ChampionsLeague"],
        "hook": "🏆 CHAMPIONS LEAGUE FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE CHAMPIONS LEAGUE!",
    },
    {
        "date": "2027-08-11",
        "clash_name": "UEFA Super Cup (Salzburg)",
        "competition": "UEFA Super Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#SuperCup", "#UEFASuperCup", "#UCL"],
        "hook": "🏆 UEFA SUPER CUP SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL SUPERCOPA DE EUROPA!",
    },
    # Verified 2026/27 European Domestic Cup Final Milestones
    # Competition-level placeholders automatically superseded once official finalists arrive from ESPN feed.
    {
        "date": "2027-04-24",
        "clash_name": "Copa del Rey Final (Seville)",
        "competition": "Copa del Rey",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#CopaDelReyFinal", "#CopaDelRey", "#LaLiga"],
        "hook": "🏆 COPA DEL REY FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE LA COPA DEL REY!",
    },
    {
        "date": "2027-05-12",
        "clash_name": "Coppa Italia Final (Rome)",
        "competition": "Coppa Italia",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#CoppaItaliaFinal", "#CoppaItalia", "#SerieA"],
        "hook": "🏆 COPPA ITALIA FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE LA COPPA ITALIA!",
    },
    {
        "date": "2027-05-22",
        "clash_name": "FA Cup Final (Wembley)",
        "competition": "FA Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#FACupFinal", "#FACup", "#Wembley"],
        "hook": "🏆 FA CUP FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE LA FA CUP!",
    },
    {
        "date": "2027-05-29",
        "clash_name": "DFB-Pokal Final (Berlin)",
        "competition": "DFB-Pokal",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#DFBPokalFinal", "#DFBPokal", "#Bundesliga"],
        "hook": "🏆 DFB-POKAL FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE LA DFB-POKAL!",
    },
    {
        "date": "2027-05-29",
        "clash_name": "Coupe de France Final (Paris)",
        "competition": "Coupe de France",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#CoupeDeFranceFinal", "#CoupeDeFrance", "#Ligue1"],
        "hook": "🏆 COUPE DE FRANCE FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE LA COUPE DE FRANCE!",
    },
    # Verified 2027 FIFA International Windows (marquee top-pool nations, non-colliding with club matchdays)
    {
        "date": "2027-06-11",
        "clash_name": "Spain vs England",
        "competition": "International",
        "home_club": "Spain",
        "away_club": "England",
        "hashtags": ["#EURO2028", "#Spain", "#England", "#ESPENG"],
        "hook": "🌍 INTERNATIONAL BLOCKBUSTER!",
        "hook_es": "🌍 ¡PARTIDAZO INTERNACIONAL!",
    },
    {
        "date": "2027-06-14",
        "clash_name": "France vs Italy",
        "competition": "International",
        "home_club": "France",
        "away_club": "Italy",
        "hashtags": ["#EURO2028", "#France", "#Italy", "#FRAITA"],
        "hook": "🌍 INTERNATIONAL BLOCKBUSTER!",
        "hook_es": "🌍 ¡PARTIDAZO INTERNACIONAL!",
    },
    {
        "date": "2027-09-23",
        "clash_name": "Germany vs Netherlands",
        "competition": "International",
        "home_club": "Germany",
        "away_club": "Netherlands",
        "hashtags": ["#EURO2028", "#Germany", "#Netherlands", "#GERNED"],
        "hook": "🌍 INTERNATIONAL RIVALRY SPECIAL!",
        "hook_es": "🌍 ¡CLÁSICO INTERNACIONAL!",
    },
    {
        "date": "2027-09-27",
        "clash_name": "Portugal vs Brazil",
        "competition": "International",
        "home_club": "Portugal",
        "away_club": "Brazil",
        "hashtags": ["#InternationalBreak", "#Portugal", "#Brazil", "#PORBRA"],
        "hook": "🌍 INTERNATIONAL BLOCKBUSTER!",
        "hook_es": "🌍 ¡PARTIDAZO INTERNACIONAL!",
    },
    {
        "date": "2027-10-04",
        "clash_name": "England vs Argentina",
        "competition": "International",
        "home_club": "England",
        "away_club": "Argentina",
        "hashtags": ["#InternationalBreak", "#England", "#Argentina", "#ENGARG"],
        "hook": "🌍 INTERNATIONAL RIVALRY SPECIAL!",
        "hook_es": "🌍 ¡CLÁSICO INTERNACIONAL!",
    },
    {
        "date": "2027-11-15",
        "clash_name": "Spain vs Germany",
        "competition": "International",
        "home_club": "Spain",
        "away_club": "Germany",
        "hashtags": ["#EURO2028", "#Spain", "#Germany", "#ESPGER"],
        "hook": "🌍 INTERNATIONAL BLOCKBUSTER!",
        "hook_es": "🌍 ¡PARTIDAZO INTERNACIONAL!",
    },
    {
        "date": "2027-11-16",
        "clash_name": "Italy vs France",
        "competition": "International",
        "home_club": "Italy",
        "away_club": "France",
        "hashtags": ["#EURO2028", "#Italy", "#France", "#ITAFRA"],
        "hook": "🌍 INTERNATIONAL BLOCKBUSTER!",
        "hook_es": "🌍 ¡PARTIDAZO INTERNACIONAL!",
    },
    # Verified 2027 AFC Asian Cup (Saudi Arabia, Jan 7 – Feb 5, 2027)
    {
        "date": "2027-01-08",
        "clash_name": "AFC Asian Cup 2027 Opening Match",
        "competition": "AFC Asian Cup",
        "home_club": "Saudi Arabia",
        "away_club": "Japan",
        "hashtags": ["#AsianCup2027", "#SaudiArabia", "#Japan"],
        "hook": "🌍 AFC ASIAN CUP 2027 OPENER!",
        "hook_es": "🌍 ¡INAUGURACIÓN DE LA COPA ASIÁTICA 2027!",
    },
    {
        "date": "2027-01-12",
        "clash_name": "Japan vs South Korea",
        "competition": "AFC Asian Cup",
        "home_club": "Japan",
        "away_club": "South Korea",
        "hashtags": ["#AsianCup2027", "#Japan", "#SouthKorea"],
        "hook": "🌍 AFC ASIAN CUP RIVALRY CLASH!",
        "hook_es": "🌍 ¡CLÁSICO ASIÁTICO EN LA COPA ASIÁTICA!",
    },
    {
        "date": "2027-01-18",
        "clash_name": "AFC Asian Cup 2027 Group Stage Deciders",
        "competition": "AFC Asian Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#AsianCup2027", "#AsianCup"],
        "hook": "🌍 AFC ASIAN CUP GROUP DECIDERS!",
        "hook_es": "🌍 ¡JORNADA DECISIVA DE LA COPA ASIÁTICA!",
    },
    {
        "date": "2027-01-25",
        "clash_name": "AFC Asian Cup 2027 Quarter-Finals",
        "competition": "AFC Asian Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#AsianCup2027", "#AsianCupQF"],
        "hook": "🌍 AFC ASIAN CUP QUARTER-FINALS!",
        "hook_es": "🌍 ¡CUARTOS DE FINAL DE LA COPA ASIÁTICA!",
    },
    {
        "date": "2027-02-01",
        "clash_name": "AFC Asian Cup 2027 Semi-Finals",
        "competition": "AFC Asian Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#AsianCup2027", "#AsianCupSF"],
        "hook": "🏆 AFC ASIAN CUP SEMI-FINALS!",
        "hook_es": "🏆 ¡SEMIFINALES DE LA COPA ASIÁTICA!",
    },
    {
        "date": "2027-02-05",
        "clash_name": "AFC Asian Cup 2027 Final (Riyadh)",
        "competition": "AFC Asian Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#AsianCup2027", "#AsianCupFinal"],
        "hook": "🏆 AFC ASIAN CUP 2027 FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE LA COPA ASIÁTICA 2027!",
    },
    # Verified 2027 UEFA Nations League Finals (June 9–13, 2027)
    {
        "date": "2027-06-09",
        "clash_name": "UEFA Nations League 2027 Semi-Finals",
        "competition": "UEFA Nations League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#NationsLeague", "#UNLFinals"],
        "hook": "🏆 NATIONS LEAGUE FINALS SEMI-FINALS!",
        "hook_es": "🏆 ¡SEMIFINALES DE LA FINAL FOUR DE NATIONS LEAGUE!",
    },
    {
        "date": "2027-06-13",
        "clash_name": "UEFA Nations League 2027 Final",
        "competition": "UEFA Nations League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#NationsLeague", "#UNLFinal"],
        "hook": "🏆 UEFA NATIONS LEAGUE 2027 FINAL!",
        "hook_es": "🏆 ¡FINAL DE LA UEFA NATIONS LEAGUE 2027!",
    },
    # Verified 2027 CONCACAF Gold Cup (June–July 2027)
    {
        "date": "2027-06-15",
        "clash_name": "United States vs Canada",
        "competition": "CONCACAF Gold Cup",
        "home_club": "United States",
        "away_club": "Canada",
        "hashtags": ["#GoldCup2027", "#USMNT", "#CANMNT"],
        "hook": "🌍 CONCACAF GOLD CUP BLOCKBUSTER!",
        "hook_es": "🌍 ¡PARTIDAZO DE LA COPA ORO!",
    },
    {
        "date": "2027-06-18",
        "clash_name": "Mexico vs Costa Rica",
        "competition": "CONCACAF Gold Cup",
        "home_club": "Mexico",
        "away_club": "Costa Rica",
        "hashtags": ["#GoldCup2027", "#Mexico", "#CostaRica"],
        "hook": "🌍 CONCACAF GOLD CUP CLASH!",
        "hook_es": "🌍 ¡CHOQUE DE LA COPA ORO!",
    },
    {
        "date": "2027-06-22",
        "clash_name": "CONCACAF Gold Cup 2027 Group Stage Matchday 2",
        "competition": "CONCACAF Gold Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#GoldCup2027", "#GoldCup"],
        "hook": "🌍 CONCACAF GOLD CUP MATCHDAY SPECIAL!",
        "hook_es": "🌍 ¡ESPECIAL DE LA COPA ORO!",
    },
    {
        "date": "2027-06-26",
        "clash_name": "CONCACAF Gold Cup 2027 Group Stage Deciders",
        "competition": "CONCACAF Gold Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#GoldCup2027", "#GoldCup"],
        "hook": "🌍 CONCACAF GOLD CUP GROUP DECIDERS!",
        "hook_es": "🌍 ¡JORNADA DECISIVA DE LA COPA ORO!",
    },
    {
        "date": "2027-07-02",
        "clash_name": "CONCACAF Gold Cup 2027 Quarter-Finals",
        "competition": "CONCACAF Gold Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#GoldCup2027", "#GoldCupQF"],
        "hook": "🌍 CONCACAF GOLD CUP QUARTER-FINALS!",
        "hook_es": "🌍 ¡CUARTOS DE FINAL DE LA COPA ORO!",
    },
    {
        "date": "2027-07-07",
        "clash_name": "CONCACAF Gold Cup 2027 Semi-Finals",
        "competition": "CONCACAF Gold Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#GoldCup2027", "#GoldCupSF"],
        "hook": "🏆 CONCACAF GOLD CUP SEMI-FINALS!",
        "hook_es": "🏆 ¡SEMIFINALES DE LA COPA ORO!",
    },
    {
        "date": "2027-07-11",
        "clash_name": "CONCACAF Gold Cup 2027 Final",
        "competition": "CONCACAF Gold Cup",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#GoldCup2027", "#GoldCupFinal"],
        "hook": "🏆 CONCACAF GOLD CUP 2027 FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE LA COPA ORO 2027!",
    },
    # Verified 2027 AFCON (Kenya, Tanzania & Uganda, June 19 – July 18, 2027)
    {
        "date": "2027-06-19",
        "clash_name": "Morocco vs Senegal",
        "competition": "AFCON",
        "home_club": "Morocco",
        "away_club": "Senegal",
        "hashtags": ["#AFCON2027", "#Morocco", "#Senegal"],
        "hook": "🌍 AFCON 2027 TITANS CLASH!",
        "hook_es": "🌍 ¡CHOQUE DE TITANES EN LA COPA AFRICANA!",
    },
    {
        "date": "2027-06-20",
        "clash_name": "Egypt vs Nigeria",
        "competition": "AFCON",
        "home_club": "Egypt",
        "away_club": "Nigeria",
        "hashtags": ["#AFCON2027", "#Egypt", "#Nigeria"],
        "hook": "🌍 AFCON 2027 BLOCKBUSTER!",
        "hook_es": "🌍 ¡PARTIDAZO DE LA COPA AFRICANA 2027!",
    },
    {
        "date": "2027-06-23",
        "clash_name": "Ivory Coast vs Cameroon",
        "competition": "AFCON",
        "home_club": "Ivory Coast",
        "away_club": "Cameroon",
        "hashtags": ["#AFCON2027", "#IvoryCoast", "#Cameroon"],
        "hook": "🌍 AFCON 2027 RIVALRY CLASH!",
        "hook_es": "🌍 ¡CLÁSICO AFRICANO EN LA COPA AFRICANA!",
    },
    {
        "date": "2027-06-24",
        "clash_name": "Algeria vs Ghana",
        "competition": "AFCON",
        "home_club": "Algeria",
        "away_club": "Ghana",
        "hashtags": ["#AFCON2027", "#Algeria", "#Ghana"],
        "hook": "🌍 AFCON 2027 HEAVYWEIGHT SHOWDOWN!",
        "hook_es": "🌍 ¡DUELO DE GIGANTES EN LA COPA AFRICANA!",
    },
    {
        "date": "2027-06-27",
        "clash_name": "Cameroon vs Ghana",
        "competition": "AFCON",
        "home_club": "Cameroon",
        "away_club": "Ghana",
        "hashtags": ["#AFCON2027", "#Cameroon", "#Ghana"],
        "hook": "🌍 AFCON 2027 CLASSIC SHOWDOWN!",
        "hook_es": "🌍 ¡DUELO CLÁSICO EN LA COPA AFRICANA!",
    },
    {
        "date": "2027-06-28",
        "clash_name": "Senegal vs Nigeria",
        "competition": "AFCON",
        "home_club": "Senegal",
        "away_club": "Nigeria",
        "hashtags": ["#AFCON2027", "#Senegal", "#Nigeria"],
        "hook": "🌍 AFCON 2027 WEST AFRICAN CLASH!",
        "hook_es": "🌍 ¡CHOQUE DE POTENCIAS EN LA COPA AFRICANA!",
    },
    {
        "date": "2027-06-30",
        "clash_name": "Ivory Coast vs Mali",
        "competition": "AFCON",
        "home_club": "Ivory Coast",
        "away_club": "Mali",
        "hashtags": ["#AFCON2027", "#IvoryCoast", "#Mali"],
        "hook": "🌍 AFCON 2027 GROUP DECIDER!",
        "hook_es": "🌍 ¡JORNADA DECISIVA DE LA COPA AFRICANA!",
    },
    {
        "date": "2027-07-04",
        "clash_name": "AFCON 2027 Round of 16",
        "competition": "AFCON",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#AFCON2027", "#AFCONR16"],
        "hook": "🌍 AFCON 2027 ROUND OF 16!",
        "hook_es": "🌍 ¡OCTAVOS DE FINAL DE LA COPA AFRICANA!",
    },
    {
        "date": "2027-07-09",
        "clash_name": "AFCON 2027 Quarter-Finals",
        "competition": "AFCON",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#AFCON2027", "#AFCONQF"],
        "hook": "🌍 AFCON 2027 QUARTER-FINALS!",
        "hook_es": "🌍 ¡CUARTOS DE FINAL DE LA COPA AFRICANA!",
    },
    {
        "date": "2027-07-14",
        "clash_name": "AFCON 2027 Semi-Finals",
        "competition": "AFCON",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#AFCON2027", "#AFCONSF"],
        "hook": "🏆 AFCON 2027 SEMI-FINALS!",
        "hook_es": "🏆 ¡SEMIFINALES DE LA COPA AFRICANA!",
    },
    {
        "date": "2027-07-17",
        "clash_name": "AFCON 2027 Final Weekend",
        "competition": "AFCON",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#AFCON2027", "#AFCONFinal"],
        "hook": "🏆 AFCON 2027 FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE LA COPA AFRICANA 2027!",
    },
    # Verified 2027 Copa Libertadores Knockout Milestones (auto-superseded once ESPN publishes official draws)
    {
        "date": "2027-08-18",
        "clash_name": "Copa Libertadores 2027 Round of 16",
        "competition": "Copa Libertadores",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Libertadores", "#CopaLibertadores"],
        "hook": "🏆 COPA LIBERTADORES ROUND OF 16!",
        "hook_es": "🏆 ¡OCTAVOS DE FINAL DE COPA LIBERTADORES!",
    },
    {
        "date": "2027-08-26",
        "clash_name": "Copa Libertadores 2027 Round of 16 (2nd Leg)",
        "competition": "Copa Libertadores",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Libertadores", "#CopaLibertadores"],
        "hook": "🏆 COPA LIBERTADORES R16 DECIDER!",
        "hook_es": "🏆 ¡VUELTA DE OCTAVOS DE LIBERTADORES!",
    },
    {
        "date": "2027-09-15",
        "clash_name": "Copa Libertadores 2027 Quarter-Finals",
        "competition": "Copa Libertadores",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Libertadores", "#CopaLibertadores"],
        "hook": "🏆 COPA LIBERTADORES QUARTER-FINALS!",
        "hook_es": "🏆 ¡CUARTOS DE FINAL DE COPA LIBERTADORES!",
    },
    {
        "date": "2027-09-22",
        "clash_name": "Copa Libertadores 2027 Quarter-Finals (2nd Leg)",
        "competition": "Copa Libertadores",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Libertadores", "#CopaLibertadores"],
        "hook": "🏆 COPA LIBERTADORES QF DECIDER!",
        "hook_es": "🏆 ¡VUELTA DE CUARTOS DE LIBERTADORES!",
    },
    {
        "date": "2027-10-20",
        "clash_name": "Copa Libertadores 2027 Semi-Finals",
        "competition": "Copa Libertadores",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Libertadores", "#CopaLibertadores"],
        "hook": "🏆 COPA LIBERTADORES SEMI-FINALS!",
        "hook_es": "🏆 ¡SEMIFINALES DE COPA LIBERTADORES!",
    },
    {
        "date": "2027-10-28",
        "clash_name": "Copa Libertadores 2027 Semi-Finals (2nd Leg)",
        "competition": "Copa Libertadores",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Libertadores", "#CopaLibertadores"],
        "hook": "🏆 COPA LIBERTADORES SF DECIDER!",
        "hook_es": "🏆 ¡VUELTA DE SEMIFINALES DE LIBERTADORES!",
    },
    {
        "date": "2027-11-29",
        "clash_name": "Copa Libertadores 2027 Final",
        "competition": "Copa Libertadores",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Libertadores", "#LibertadoresFinal"],
        "hook": "🏆 COPA LIBERTADORES 2027 FINAL SPECIAL!",
        "hook_es": "🏆 ¡ESPECIAL FINAL DE COPA LIBERTADORES 2027!",
    },
    # Deterministic 2027/28 Big-5 Domestic League Kickoff Milestones (auto-superseded once API schedules publish)
    {
        "date": "2027-08-14",
        "clash_name": "La Liga 2027/28 Opening Weekend",
        "competition": "La Liga",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#LaLiga", "#LaLiga202728"],
        "hook": "⚔️ LA LIGA 2027/28 KICKOFF SPECIAL!",
        "hook_es": "⚔️ ¡ESTRENO DE LA LIGA 2027/28!",
        "hook_pt": "⚔️ ESTREIA DE LA LIGA 2027/28!",
    },
    {
        "date": "2027-08-14",
        "clash_name": "Premier League 2027/28 Opening Weekend",
        "competition": "Premier League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#PremierLeague", "#PL202728"],
        "hook": "⚔️ PREMIER LEAGUE 2027/28 KICKOFF SPECIAL!",
        "hook_es": "⚔️ ¡ESTRENO DE LA PREMIER LEAGUE 2027/28!",
        "hook_pt": "⚔️ ESTREIA DA PREMIER LEAGUE 2027/28!",
    },
    {
        "date": "2027-08-14",
        "clash_name": "Ligue 1 2027/28 Opening Weekend",
        "competition": "Ligue 1",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Ligue1", "#Ligue1202728"],
        "hook": "⚔️ LIGUE 1 2027/28 KICKOFF SPECIAL!",
        "hook_es": "⚔️ ¡ESTRENO DE LA LIGUE 1 2027/28!",
        "hook_pt": "⚔️ ESTREIA DA LIGUE 1 2027/28!",
    },
    {
        "date": "2027-08-22",
        "clash_name": "Serie A 2027/28 Opening Weekend",
        "competition": "Serie A",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#SerieA", "#SerieA202728"],
        "hook": "⚔️ SERIE A 2027/28 KICKOFF SPECIAL!",
        "hook_es": "⚔️ ¡ESTRENO DE LA SERIE A 2027/28!",
        "hook_pt": "⚔️ ESTREIA DA SERIE A 2027/28!",
    },
    {
        "date": "2027-08-22",
        "clash_name": "Bundesliga 2027/28 Opening Weekend",
        "competition": "Bundesliga",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Bundesliga", "#Bundesliga202728"],
        "hook": "⚔️ BUNDESLIGA 2027/28 KICKOFF SPECIAL!",
        "hook_es": "⚔️ ¡ESTRENO DE LA BUNDESLIGA 2027/28!",
        "hook_pt": "⚔️ ESTREIA DA BUNDESLIGA 2027/28!",
    },
    # Deterministic 2027/28 UEFA Champions League League Phase MD1-MD6 (+ Jan 2028 MD7)
    {
        "date": "2027-09-09",
        "clash_name": "UEFA Champions League 2027/28 League Phase MD1",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLMD1"],
        "hook": "⭐ CHAMPIONS LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CHAMPIONS!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CHAMPIONS!",
    },
    {
        "date": "2027-10-12",
        "clash_name": "UEFA Champions League 2027/28 League Phase MD2",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLMD2"],
        "hook": "⭐ CHAMPIONS LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CHAMPIONS!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CHAMPIONS!",
    },
    {
        "date": "2027-10-20",
        "clash_name": "UEFA Champions League 2027/28 League Phase MD3",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLMD3"],
        "hook": "⭐ CHAMPIONS LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CHAMPIONS!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CHAMPIONS!",
    },
    {
        "date": "2027-11-02",
        "clash_name": "UEFA Champions League 2027/28 League Phase MD4",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLMD4"],
        "hook": "⭐ CHAMPIONS LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CHAMPIONS!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CHAMPIONS!",
    },
    {
        "date": "2027-11-23",
        "clash_name": "UEFA Champions League 2027/28 League Phase MD5",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLMD5"],
        "hook": "⭐ CHAMPIONS LEAGUE LEAGUE PHASE DECIDER!",
        "hook_es": "⭐ ¡JORNADA DECISIVA DE CHAMPIONS LEAGUE!",
        "hook_pt": "⭐ RODADA DECISIVA DA CHAMPIONS LEAGUE!",
    },
    {
        "date": "2027-12-07",
        "clash_name": "UEFA Champions League 2027/28 League Phase MD6",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLMD6"],
        "hook": "⭐ CHAMPIONS LEAGUE LEAGUE PHASE DECIDER!",
        "hook_es": "⭐ ¡JORNADA DECISIVA DE CHAMPIONS LEAGUE!",
        "hook_pt": "⭐ RODADA DECISIVA DA CHAMPIONS LEAGUE!",
    },
    {
        "date": "2028-01-18",
        "clash_name": "UEFA Champions League 2027/28 League Phase MD7",
        "competition": "Champions League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UCL", "#ChampionsLeague", "#UCLMD7"],
        "hook": "⭐ CHAMPIONS LEAGUE LEAGUE PHASE DECIDER!",
        "hook_es": "⭐ ¡JORNADA DECISIVA DE CHAMPIONS LEAGUE!",
        "hook_pt": "⭐ RODADA DECISIVA DA CHAMPIONS LEAGUE!",
    },
    # Deterministic 2027/28 UEFA Europa League League Phase MD1-MD6 (+ Jan 2028 MD7)
    {
        "date": "2027-09-16",
        "clash_name": "UEFA Europa League 2027/28 League Phase MD1",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELMD1"],
        "hook": "⭐ EUROPA LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE EUROPA LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA EUROPA LEAGUE!",
    },
    {
        "date": "2027-10-14",
        "clash_name": "UEFA Europa League 2027/28 League Phase MD2",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELMD2"],
        "hook": "⭐ EUROPA LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE EUROPA LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA EUROPA LEAGUE!",
    },
    {
        "date": "2027-10-21",
        "clash_name": "UEFA Europa League 2027/28 League Phase MD3",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELMD3"],
        "hook": "⭐ EUROPA LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE EUROPA LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA EUROPA LEAGUE!",
    },
    {
        "date": "2027-11-04",
        "clash_name": "UEFA Europa League 2027/28 League Phase MD4",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELMD4"],
        "hook": "⭐ EUROPA LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE EUROPA LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA EUROPA LEAGUE!",
    },
    {
        "date": "2027-11-25",
        "clash_name": "UEFA Europa League 2027/28 League Phase MD5",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELMD5"],
        "hook": "⭐ EUROPA LEAGUE LEAGUE PHASE DECIDER!",
        "hook_es": "⭐ ¡JORNADA DECISIVA DE EUROPA LEAGUE!",
        "hook_pt": "⭐ RODADA DECISIVA DA EUROPA LEAGUE!",
    },
    {
        "date": "2027-12-09",
        "clash_name": "UEFA Europa League 2027/28 League Phase MD6",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELMD6"],
        "hook": "⭐ EUROPA LEAGUE LEAGUE PHASE DECIDER!",
        "hook_es": "⭐ ¡JORNADA DECISIVA DE EUROPA LEAGUE!",
        "hook_pt": "⭐ RODADA DECISIVA DA EUROPA LEAGUE!",
    },
    {
        "date": "2028-01-20",
        "clash_name": "UEFA Europa League 2027/28 League Phase MD7",
        "competition": "Europa League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UEL", "#EuropaLeague", "#UELMD7"],
        "hook": "⭐ EUROPA LEAGUE LEAGUE PHASE DECIDER!",
        "hook_es": "⭐ ¡JORNADA DECISIVA DE EUROPA LEAGUE!",
        "hook_pt": "⭐ RODADA DECISIVA DA EUROPA LEAGUE!",
    },
    # Deterministic 2027/28 UEFA Conference League League Phase MD1-MD6 (+ Feb 2028 Knockout Play-offs)
    {
        "date": "2027-10-14",
        "clash_name": "UEFA Conference League 2027/28 League Phase MD1",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLMD1"],
        "hook": "⭐ CONFERENCE LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CONFERENCE LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-10-21",
        "clash_name": "UEFA Conference League 2027/28 League Phase MD2",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLMD2"],
        "hook": "⭐ CONFERENCE LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CONFERENCE LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-11-04",
        "clash_name": "UEFA Conference League 2027/28 League Phase MD3",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLMD3"],
        "hook": "⭐ CONFERENCE LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CONFERENCE LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-11-25",
        "clash_name": "UEFA Conference League 2027/28 League Phase MD4",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLMD4"],
        "hook": "⭐ CONFERENCE LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CONFERENCE LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-12-09",
        "clash_name": "UEFA Conference League 2027/28 League Phase MD5",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLMD5"],
        "hook": "⭐ CONFERENCE LEAGUE LEAGUE PHASE NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE FASE DE LIGA DE CONFERENCE LEAGUE!",
        "hook_pt": "⭐ NOITE DE FASE DE LIGA DA CONFERENCE LEAGUE!",
    },
    {
        "date": "2027-12-16",
        "clash_name": "UEFA Conference League 2027/28 League Phase MD6",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLMD6"],
        "hook": "⭐ CONFERENCE LEAGUE LEAGUE PHASE FINALE!",
        "hook_es": "⭐ ¡CIERRE DE FASE DE LIGA DE CONFERENCE LEAGUE!",
        "hook_pt": "⭐ RODADA FINAL DA FASE DE LIGA DA CONFERENCE!",
    },
    {
        "date": "2028-02-17",
        "clash_name": "UEFA Conference League 2027/28 Knockout Play-offs",
        "competition": "Conference League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#UECL", "#ConferenceLeague", "#UECLKnockouts"],
        "hook": "⭐ CONFERENCE LEAGUE KNOCKOUT NIGHT!",
        "hook_es": "⭐ ¡NOCHE DE ELIMINATORIAS DE CONFERENCE LEAGUE!",
        "hook_pt": "⭐ NOITE DE MATA-MATA DA CONFERENCE LEAGUE!",
    },
    # Autumn 2027 FIFA International Break Window Milestones (non-colliding FIFA break dates)
    {
        "date": "2027-09-24",
        "clash_name": "Autumn 2027 FIFA International Break (Sep Window)",
        "competition": "UEFA Nations League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#InternationalBreak", "#EURO2028", "#NationsLeague"],
        "hook": "🌍 AUTUMN FIFA INTERNATIONAL WINDOW!",
        "hook_es": "🌍 ¡VENTANA INTERNACIONAL FIFA DE OTOÑO!",
        "hook_pt": "🌍 DATA FIFA INTERNACIONAL DE OUTONO!",
    },
    {
        "date": "2027-09-28",
        "clash_name": "Autumn 2027 FIFA International Break (Sep/Oct Window)",
        "competition": "UEFA Nations League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#InternationalBreak", "#EURO2028", "#NationsLeague"],
        "hook": "🌍 AUTUMN FIFA INTERNATIONAL WINDOW!",
        "hook_es": "🌍 ¡VENTANA INTERNACIONAL FIFA DE OTOÑO!",
        "hook_pt": "🌍 DATA FIFA INTERNACIONAL DE OUTONO!",
    },
    {
        "date": "2027-10-05",
        "clash_name": "Autumn 2027 FIFA International Break (Oct Window)",
        "competition": "UEFA Nations League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#InternationalBreak", "#EURO2028", "#NationsLeague"],
        "hook": "🌍 AUTUMN FIFA INTERNATIONAL WINDOW!",
        "hook_es": "🌍 ¡VENTANA INTERNACIONAL FIFA DE OTOÑO!",
        "hook_pt": "🌍 DATA FIFA INTERNACIONAL DE OUTONO!",
    },
    {
        "date": "2027-11-11",
        "clash_name": "Autumn 2027 FIFA International Break (Nov Window)",
        "competition": "UEFA Nations League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#InternationalBreak", "#EURO2028", "#NationsLeague"],
        "hook": "🌍 AUTUMN FIFA INTERNATIONAL WINDOW!",
        "hook_es": "🌍 ¡VENTANA INTERNACIONAL FIFA DE OTOÑO!",
        "hook_pt": "🌍 DATA FIFA INTERNACIONAL DE OUTONO!",
    },
    {
        "date": "2027-11-14",
        "clash_name": "Autumn 2027 FIFA International Break (Nov Decider)",
        "competition": "UEFA Nations League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#InternationalBreak", "#EURO2028", "#NationsLeague"],
        "hook": "🌍 AUTUMN FIFA INTERNATIONAL WINDOW!",
        "hook_es": "🌍 ¡VENTANA INTERNACIONAL FIFA DE OTOÑO!",
        "hook_pt": "🌍 DATA FIFA INTERNACIONAL DE OUTONO!",
    },
    # Deterministic 2027/28 Big-5 December Festive & New Year Milestones through 2027-12-30 and Jan 2028
    {
        "date": "2027-12-18",
        "clash_name": "Bundesliga 2027/28 Winter Finale",
        "competition": "Bundesliga",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Bundesliga", "#WinterFinale"],
        "hook": "⚔️ BUNDESLIGA WINTER FINALE SPECIAL!",
        "hook_es": "⚔️ ¡CIERRE INVERNAL DE LA BUNDESLIGA!",
        "hook_pt": "⚔️ ÚLTIMA RODADA DO ANO NA BUNDESLIGA!",
    },
    {
        "date": "2027-12-18",
        "clash_name": "Ligue 1 2027/28 Winter Finale",
        "competition": "Ligue 1",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Ligue1", "#WinterFinale"],
        "hook": "⚔️ LIGUE 1 WINTER FINALE SPECIAL!",
        "hook_es": "⚔️ ¡CIERRE INVERNAL DE LA LIGUE 1!",
        "hook_pt": "⚔️ ÚLTIMA RODADA DO ANO NA LIGUE 1!",
    },
    {
        "date": "2027-12-18",
        "clash_name": "La Liga 2027/28 Festive Matchday",
        "competition": "La Liga",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#LaLiga", "#FestiveFootball"],
        "hook": "⚔️ LA LIGA FESTIVE MATCHDAY SPECIAL!",
        "hook_es": "⚔️ ¡JORNADA FESTIVA DE LA LIGA!",
        "hook_pt": "⚔️ RODADA FESTIVA DE LA LIGA!",
    },
    {
        "date": "2027-12-26",
        "clash_name": "Premier League Boxing Day 2027",
        "competition": "Premier League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#PremierLeague", "#BoxingDay"],
        "hook": "⚔️ PREMIER LEAGUE BOXING DAY SPECIAL!",
        "hook_es": "⚔️ ¡ESPECIAL DE BOXING DAY EN LA PREMIER!",
        "hook_pt": "⚔️ ESPECIAL DE BOXING DAY NA PREMIER LEAGUE!",
    },
    {
        "date": "2027-12-30",
        "clash_name": "Serie A 2027/28 Festive Matchday",
        "competition": "Serie A",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#SerieA", "#FestiveFootball"],
        "hook": "⚔️ SERIE A FESTIVE MATCHDAY SPECIAL!",
        "hook_es": "⚔️ ¡JORNADA FESTIVA DE LA SERIE A!",
        "hook_pt": "⚔️ RODADA FESTIVA DA SERIE A!",
    },
    {
        "date": "2027-12-30",
        "clash_name": "Premier League 2027/28 Festive Finale",
        "competition": "Premier League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#PremierLeague", "#FestiveFootball"],
        "hook": "⚔️ PREMIER LEAGUE FESTIVE FINALE!",
        "hook_es": "⚔️ ¡CIERRE FESTIVO DE LA PREMIER LEAGUE!",
        "hook_pt": "⚔️ RODADA FESTIVA DE FIM DE ANO NA PREMIER!",
    },
    {
        "date": "2028-01-03",
        "clash_name": "Premier League 2027/28 New Year's Matchday",
        "competition": "Premier League",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#PremierLeague", "#NewYearsFootball"],
        "hook": "⚔️ PREMIER LEAGUE NEW YEAR SPECIAL!",
        "hook_es": "⚔️ ¡ESPECIAL DE AÑO NUEVO EN LA PREMIER!",
        "hook_pt": "⚔️ ESPECIAL DE ANO NOVO NA PREMIER LEAGUE!",
    },
    {
        "date": "2028-01-03",
        "clash_name": "La Liga 2027/28 New Year's Return",
        "competition": "La Liga",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#LaLiga", "#NewYearsFootball"],
        "hook": "⚔️ LA LIGA NEW YEAR RETURN!",
        "hook_es": "⚔️ ¡REGRESO DE AÑO NUEVO EN LA LIGA!",
        "hook_pt": "⚔️ RETORNO DE ANO NOVO EM LA LIGA!",
    },
    {
        "date": "2028-01-03",
        "clash_name": "Serie A 2027/28 New Year's Matchday",
        "competition": "Serie A",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#SerieA", "#NewYearsFootball"],
        "hook": "⚔️ SERIE A NEW YEAR SPECIAL!",
        "hook_es": "⚔️ ¡ESPECIAL DE AÑO NUEVO EN LA SERIE A!",
        "hook_pt": "⚔️ ESPECIAL DE ANO NOVO NA SERIE A!",
    },
    {
        "date": "2028-01-08",
        "clash_name": "Ligue 1 2027/28 Winter Return",
        "competition": "Ligue 1",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Ligue1", "#WinterReturn"],
        "hook": "⚔️ LIGUE 1 WINTER RETURN!",
        "hook_es": "⚔️ ¡REGRESO INVERNAL DE LA LIGUE 1!",
        "hook_pt": "⚔️ RETORNO DE INVERNO DA LIGUE 1!",
    },
    {
        "date": "2028-01-08",
        "clash_name": "Bundesliga 2027/28 Winter Return",
        "competition": "Bundesliga",
        "home_club": "",
        "away_club": "",
        "milestone": True,
        "hashtags": ["#Bundesliga", "#WinterReturn"],
        "hook": "⚔️ BUNDESLIGA WINTER RETURN!",
        "hook_es": "⚔️ ¡REGRESO INVERNAL DE LA BUNDESLIGA!",
        "hook_pt": "⚔️ RETORNO DE INVERNO DA BUNDESLIGA!",
    },
]

for _curated_fx in CURATED_TOURNAMENT_FIXTURES:
    _curated_fx.setdefault(
        "hook_pt",
        generate_hook_pt(
            _curated_fx.get("hook", ""),
            clash_name=_curated_fx.get("clash_name", ""),
            competition=_curated_fx.get("competition", ""),
        ),
    )


def _parse_iso_utc(timestamp_str):
    """Parse an ISO-8601 UTC timestamp string into a timezone-aware datetime, or None."""
    if not isinstance(timestamp_str, str) or not timestamp_str.strip():
        return None
    try:
        dt = datetime.datetime.fromisoformat(timestamp_str.strip())
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.UTC)
        return dt.astimezone(datetime.UTC)
    except ValueError:
        return None


def _is_cache_entry_stale(entry, ttl_hours=None, now_utc=None):
    """
    Determine whether a cached competition entry should be re-fetched.
    - Missing or invalid fetched_at timestamps are always treated as stale.
    - When ttl_hours is explicitly set: ttl_hours <= 0 or age >= ttl_hours is stale.
    - When ttl_hours is None: entries expire after DEFAULT_CACHE_TTL_HOURS.
    """
    if not isinstance(entry, dict):
        return True
    if ttl_hours is not None and ttl_hours <= 0:
        return True
    fetched_dt = _parse_iso_utc(entry.get("fetched_at"))
    if fetched_dt is None:
        return True
    now_dt = now_utc or datetime.datetime.now(datetime.UTC)
    effective_ttl = DEFAULT_CACHE_TTL_HOURS if ttl_hours is None else ttl_hours
    return (now_dt - fetched_dt).total_seconds() >= (effective_ttl * 3600.0)


def _parse_retry_after_seconds(headers, now_utc=None):
    """Parse an HTTP Retry-After header (seconds or HTTP-date) capped to API_MAX_RETRY_WAIT_SECONDS."""
    if not headers:
        return None
    raw = headers.get("Retry-After")
    if raw is None:
        return None
    raw_str = str(raw).strip()
    if not raw_str:
        return None
    try:
        delay = float(raw_str)
    except ValueError:
        try:
            retry_dt = email.utils.parsedate_to_datetime(raw_str)
            if retry_dt.tzinfo is None:
                retry_dt = retry_dt.replace(tzinfo=datetime.UTC)
            now_dt = now_utc or datetime.datetime.now(datetime.UTC)
            delay = (retry_dt.astimezone(datetime.UTC) - now_dt).total_seconds()
        except (TypeError, ValueError):
            return None
    return max(0.0, min(delay, API_MAX_RETRY_WAIT_SECONDS))


def _fetch_json_with_retry(
    url,
    label,
    headers=None,
    max_attempts=API_MAX_RETRIES,
    base_backoff=API_BASE_BACKOFF_SECONDS,
    max_retry_wait=API_MAX_RETRY_WAIT_SECONDS,
    timeout=15,
):
    """
    Fetch a JSON dict from `url` with bounded exponential backoff retries
    on HTTP 429, HTTP 5xx, and transient network errors.
    """
    import time

    attempts = max(1, int(max_attempts))
    req_headers = headers or {}

    for attempt in range(1, attempts + 1):
        req = urllib.request.Request(url, headers=req_headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if isinstance(data, dict):
                    return data
                print(f"  ❌ {label} error: unexpected non-dict JSON payload")
                return None
        except urllib.error.HTTPError as e:
            retryable = e.code == 429 or 500 <= e.code < 600
            if retryable and attempt < attempts:
                retry_after = _parse_retry_after_seconds(getattr(e, "headers", None))
                backoff = min(base_backoff * (2 ** (attempt - 1)), max_retry_wait)
                wait_s = min(retry_after, max_retry_wait) if retry_after is not None else backoff
                print(
                    f"  ⚠️ {label} HTTP {e.code} (attempt {attempt}/{attempts}); "
                    f"retrying in {wait_s:.1f}s..."
                )
                time.sleep(wait_s)
                continue
            print(f"  ❌ {label} error: {e}")
            return None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            if attempt < attempts:
                wait_s = min(base_backoff * (2 ** (attempt - 1)), max_retry_wait)
                print(
                    f"  ⚠️ {label} transient network error (attempt {attempt}/{attempts}): {e}; "
                    f"retrying in {wait_s:.1f}s..."
                )
                time.sleep(wait_s)
                continue
            print(f"  ❌ {label} error: {e}")
            return None
        except Exception as e:
            print(f"  ❌ {label} error: {e}")
            return None
    return None


def _fetch_competition_matches(
    comp,
    headers,
    max_attempts=API_MAX_RETRIES,
    base_backoff=API_BASE_BACKOFF_SECONDS,
    max_retry_wait=API_MAX_RETRY_WAIT_SECONDS,
):
    """
    Fetch matches for a single competition from Football-Data.org with bounded
    exponential backoff retries on HTTP 429, HTTP 5xx, and transient network errors.
    """
    url = f"https://api.football-data.org/v4/competitions/{comp}/matches"
    return _fetch_json_with_retry(
        url,
        label=comp,
        headers=headers,
        max_attempts=max_attempts,
        base_backoff=base_backoff,
        max_retry_wait=max_retry_wait,
    )


def _normalize_espn_event(event, comp=None):
    """Normalize a single ESPN Soccer scoreboard event into football_data_raw.json match schema."""
    if not isinstance(event, dict):
        return None
    dt = _parse_iso_utc(event.get("date"))
    if dt is None:
        return None
    competitions = event.get("competitions") or []
    comp_obj = competitions[0] if competitions and isinstance(competitions[0], dict) else {}
    competitors = comp_obj.get("competitors") or []
    home_name = ""
    away_name = ""
    for item in competitors:
        if not isinstance(item, dict):
            continue
        team = item.get("team") or {}
        display_name = str(team.get("displayName") or team.get("name") or "").strip()
        if not display_name:
            continue
        if comp == "LIB" and display_name == "Liverpool":
            display_name = "Liverpool Montevideo"
        side = str(item.get("homeAway") or "").lower()
        if side == "home":
            home_name = display_name
        elif side == "away":
            away_name = display_name
    if not home_name or not away_name:
        return None

    status_type = ((event.get("status") or {}).get("type") or {}).get("name") or ""
    status = ESPN_STATUS_MAP.get(str(status_type).strip().upper(), "SCHEDULED")
    return {
        "utcDate": dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status": status,
        "homeTeam": {"name": home_name},
        "awayTeam": {"name": away_name},
    }


def _fetch_espn_competition_matches(
    comp,
    now_utc=None,
    max_attempts=API_MAX_RETRIES,
    base_backoff=API_BASE_BACKOFF_SECONDS,
    max_retry_wait=API_MAX_RETRY_WAIT_SECONDS,
    forward_horizon_days=365,
):
    """
    Free, zero-key deterministic fallback adapter using public ESPN Soccer schedule JSON endpoints.
    Fetches the active European football season (starting July 1) plus a rolling forward horizon
    (default 365 days across the July 1 season boundary) so next-season league fixtures ingest
    automatically as soon as ESPN publishes them.
    """
    slug = ESPN_COMPETITION_SLUGS.get(comp)
    if not slug:
        print(f"  ❌ {comp} ESPN fallback error: unsupported competition code")
        return None

    now_dt = now_utc or datetime.datetime.now(datetime.UTC)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=datetime.UTC)
    else:
        now_dt = now_dt.astimezone(datetime.UTC)

    season_start_year = now_dt.year if now_dt.month >= 7 else now_dt.year - 1
    season_start_iso = f"{season_start_year}-07-01T00:00:00Z"
    season_end_dt = datetime.datetime(season_start_year + 1, 7, 1, tzinfo=datetime.UTC)
    horizon_end_dt = now_dt + datetime.timedelta(days=max(0, int(forward_horizon_days)))
    effective_end_dt = max(season_end_dt, horizon_end_dt)
    effective_end_iso = effective_end_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    years_to_fetch = [season_start_year, season_start_year + 1]
    if effective_end_dt.year >= season_start_year + 2:
        years_to_fetch.append(season_start_year + 2)

    headers = {"User-Agent": "FootyArcade/1.0"}
    seen_keys = set()
    normalized_matches = []

    def _fetch_year(year):
        url = (
            f"https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/scoreboard"
            f"?dates={year}&limit=1000"
        )
        with _ESPN_FETCH_SEMAPHORE:
            return _fetch_json_with_retry(
                url,
                label=f"{comp} (ESPN {slug} {year})",
                headers=headers,
                max_attempts=max_attempts,
                base_backoff=base_backoff,
                max_retry_wait=max_retry_wait,
            )

    with concurrent.futures.ThreadPoolExecutor(
        max_workers=max(1, min(len(years_to_fetch), ESPN_FETCH_MAX_WORKERS))
    ) as executor:
        year_futures = [(year, executor.submit(_fetch_year, year)) for year in years_to_fetch]
        year_payloads = [(year, future.result()) for year, future in year_futures]

    for year, payload in year_payloads:
        if not isinstance(payload, dict):
            if year >= season_start_year + 2:
                # Far-future next-season calendar year may not be published yet on ESPN
                continue
            return None
        for ev in payload.get("events") or []:
            match = _normalize_espn_event(ev, comp=comp)
            if not match:
                continue
            utc_date = match["utcDate"]
            if not (season_start_iso <= utc_date < effective_end_iso):
                continue
            dedup_id = str(ev.get("id") or "") or (
                utc_date,
                match["homeTeam"]["name"],
                match["awayTeam"]["name"],
            )
            if dedup_id in seen_keys:
                continue
            seen_keys.add(dedup_id)
            normalized_matches.append(match)

    normalized_matches.sort(
        key=lambda m: (m["utcDate"], m["homeTeam"]["name"], m["awayTeam"]["name"])
    )
    return {
        "competition": {"code": comp},
        "matches": normalized_matches,
        "source": "espn",
    }


def sync_football_data_api(
    api_key=None,
    raw_cache_path=DEFAULT_RAW_CACHE_FILE,
    ttl_hours=None,
    refresh=False,
    strict_sync=False,
):
    """
    Sync and build authentic calendar from Football-Data.org API (when FOOTBALL_DATA_API_KEY
    is configured) with automatic per-competition failover to the free zero-key ESPN Soccer
    schedule JSON fallback (and direct ESPN routing for EL and ECL).
    Competitions: PL (Premier League), PD (La Liga), SA (Serie A), BL1 (Bundesliga),
    FL1 (Ligue 1), CL (Champions League), EL (Europa League), ECL (Conference League).
    """
    import time

    token = api_key or os.environ.get("FOOTBALL_DATA_API_KEY")
    raw_data = {}

    # Check if cached raw API file exists
    if os.path.exists(raw_cache_path):
        print(f"📦 Loading cached matches from {raw_cache_path}...")
        try:
            with open(raw_cache_path, encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    raw_data = loaded
        except Exception as e:
            print(f"⚠️ Could not read cache: {e}")

    comps = [
        "CL",
        "EL",
        "ECL",
        "PD",
        "SA",
        "BL1",
        "PL",
        "FL1",
        *DOMESTIC_CUP_COMPETITIONS,
        *LATAM_COMPETITIONS,
    ]
    canonical_clubs = _get_canonical_club_names()
    now_utc = datetime.datetime.now(datetime.UTC)
    if refresh:
        stale_comps = list(comps)
    else:
        stale_comps = [
            c
            for c in comps
            if c not in raw_data
            or _is_cache_entry_stale(raw_data.get(c), ttl_hours=ttl_hours, now_utc=now_utc)
        ]

    if stale_comps:
        if not token:
            print(
                "⚠️ FOOTBALL_DATA_API_KEY is not configured; using free zero-key ESPN fallback "
                f"for stale competitions: {', '.join(stale_comps)}"
            )
        headers = {"X-Auth-Token": token} if token else None
        updated_entries = {}
        failed_comps = []

        fd_comps = [c for c in stale_comps if token and c not in ESPN_ONLY_COMPETITIONS]
        espn_direct_comps = [
            c for c in stale_comps if not (token and c not in ESPN_ONLY_COMPETITIONS)
        ]

        primary_results = {}
        espn_futures = {}
        with concurrent.futures.ThreadPoolExecutor(
            max_workers=ESPN_FETCH_MAX_WORKERS
        ) as espn_executor:
            for comp in espn_direct_comps:
                if comp in ESPN_ONLY_COMPETITIONS:
                    print(f"Fetching {comp} directly from free zero-key ESPN Soccer feed...")
                else:
                    print(f"Fetching {comp} from free zero-key ESPN Soccer fallback...")
                espn_futures[comp] = espn_executor.submit(
                    _fetch_espn_competition_matches, comp, now_utc=now_utc
                )

            for idx, comp in enumerate(fd_comps):
                print(f"Fetching {comp} from Football-Data API (rate limit safety: 6.5s delay)...")
                primary_data = _fetch_competition_matches(comp, headers)
                if _has_non_empty_matches(primary_data):
                    primary_results[comp] = (primary_data, "football-data.org")
                else:
                    if isinstance(primary_data, dict):
                        print(
                            f"  ⚠️ {comp} primary fetch returned empty or invalid matches payload; "
                            "trying free zero-key ESPN fallback..."
                        )
                    else:
                        print(
                            f"  ⚠️ {comp} primary fetch failed; trying free zero-key ESPN fallback..."
                        )
                    print(f"Fetching {comp} from free zero-key ESPN Soccer fallback...")
                    espn_futures[comp] = espn_executor.submit(
                        _fetch_espn_competition_matches, comp, now_utc=now_utc
                    )
                if idx < len(fd_comps) - 1:
                    time.sleep(6.5)  # respect 10 calls/min rate limit

            espn_results = {comp: future.result() for comp, future in espn_futures.items()}

        for comp in stale_comps:
            data = None
            source = None
            if comp in primary_results:
                data, source = primary_results[comp]
            elif comp in espn_results:
                fallback_data = espn_results[comp]
                if _has_non_empty_matches(fallback_data):
                    data = fallback_data
                    source = fallback_data.get("source") or "espn"
                elif isinstance(fallback_data, dict):
                    print(
                        f"  ⚠️ {comp} ESPN fallback returned empty or invalid matches payload; "
                        "preserving existing cache entry."
                    )

            if _has_non_empty_matches(data):
                if comp in OPTIONAL_COMPETITIONS and canonical_clubs:
                    # Retain only matches whose clubs resolve to canonical all_clubs.json entries
                    # so amateur/lower-tier/TBD ties never pollute the raw cache.
                    filtered_matches = [
                        m
                        for m in data.get("matches", [])
                        if isinstance(m, dict)
                        and normalize_club_name((m.get("homeTeam") or {}).get("name", ""))
                        in canonical_clubs
                        and normalize_club_name((m.get("awayTeam") or {}).get("name", ""))
                        in canonical_clubs
                    ]
                    data = dict(data)
                    data["matches"] = filtered_matches
                data["fetched_at"] = datetime.datetime.now(datetime.UTC).strftime(
                    "%Y-%m-%dT%H:%M:%SZ"
                )
                data["source"] = source
                updated_entries[comp] = data
                print(
                    f"  ✓ {comp}: {len(data.get('matches', []))} matches received (source={source})"
                )
            else:
                failed_comps.append(comp)

        required_failed_comps = [c for c in failed_comps if c in REQUIRED_COMPETITIONS]
        optional_failed_comps = [c for c in failed_comps if c not in REQUIRED_COMPETITIONS]
        if optional_failed_comps:
            print(
                "⚠️ Optional competition feed(s) returned no matches or failed "
                f"(degrading gracefully): {', '.join(optional_failed_comps)}"
            )
        if strict_sync and required_failed_comps:
            print(
                "❌ Strict sync failed: unable to refresh required competition(s) across primary "
                f"and fallback sources: {', '.join(required_failed_comps)}"
            )
            sys.exit(1)

        if updated_entries:
            raw_data.update(updated_entries)
            cache_dir = os.path.dirname(raw_cache_path)
            if cache_dir:
                os.makedirs(cache_dir, exist_ok=True)
            tmp_cache = f"{raw_cache_path}.tmp"
            with open(tmp_cache, "w", encoding="utf-8") as f:
                json.dump(raw_data, f, indent=2, ensure_ascii=False)
                f.write("\n")
            os.replace(tmp_cache, raw_cache_path)

    # Process all matches
    api_events = []
    for comp_code in comps:
        comp_data = raw_data.get(comp_code, {})
        if not isinstance(comp_data, dict):
            continue
        comp_name = COMP_NAMES.get(comp_code, "Champions League")
        for m in comp_data.get("matches") or []:
            if not isinstance(m, dict) or _is_non_playable_match(m):
                continue
            h = normalize_club_name(m.get("homeTeam", {}).get("name", ""))
            a = normalize_club_name(m.get("awayTeam", {}).get("name", ""))
            d = m.get("utcDate", "")[:10]
            if should_include_fixture(comp_code, h, a, canonical_clubs=canonical_clubs):
                clash_name, hook, tags = get_derby_metadata(h, a, comp_name)
                api_events.append(
                    {
                        "date": d,
                        "clash_name": clash_name,
                        "competition": comp_name,
                        "home_club": h,
                        "away_club": a,
                        "hashtags": tags,
                        "hook": hook,
                        "hook_es": generate_hook_es(
                            hook, clash_name=clash_name, competition=comp_name
                        ),
                        "hook_pt": generate_hook_pt(
                            hook, clash_name=clash_name, competition=comp_name
                        ),
                    }
                )

    deduped_events = deduplicate_fixtures(
        api_events,
        CURATED_TOURNAMENT_FIXTURES,
        window_days=DEDUP_WINDOW_DAYS,
    )

    def match_priority(e):
        return fixture_prestige_tier(e)

    # Retain all distinct colliding marquee clashes per date in deterministic priority order
    events_by_date = {}
    for e in deduped_events:
        d = e["date"]
        events_by_date.setdefault(d, []).append(e)

    final_fixtures = []
    for d in sorted(events_by_date.keys()):
        ranked = sorted(
            events_by_date[d],
            key=lambda e: (
                match_priority(e),
                0 if (e.get("home_club") in TOP_TEAMS and e.get("away_club") in TOP_TEAMS) else 1,
                e.get("competition", ""),
                e.get("clash_name", ""),
                e.get("home_club", ""),
                e.get("away_club", ""),
            ),
        )
        final_fixtures.extend(ranked)

    save_fixtures(final_fixtures)
    print(
        f"🎉 Successfully synchronized {len(final_fixtures)} actual season fixtures across "
        f"{len(events_by_date)} matchdays from football-data.org and European cups!"
    )


def main():
    parser = argparse.ArgumentParser(description="Fixtures Calendar Ingestion & Sync Tool")
    parser.add_argument("--list", action="store_true", help="List all registered matchday fixtures")
    parser.add_argument(
        "--validate", action="store_true", help="Validate fixtures file format and schema"
    )
    parser.add_argument(
        "--strict-raw-cache",
        action="store_true",
        help="Fail --validate if football_data_raw.json is missing any of the 8 competitions, has null fetched_at, or exceeds --max-cache-age-hours",
    )
    parser.add_argument(
        "--max-cache-age-hours",
        type=float,
        default=None,
        help="Fail raw cache validation if any required competition fetched_at is older than this many hours",
    )
    parser.add_argument("--add-fixture", action="store_true", help="Add or update a fixture entry")
    parser.add_argument("--date", help="Fixture date (YYYY-MM-DD)")
    parser.add_argument("--name", help="Clash name (e.g. El Clásico)")
    parser.add_argument("--home", help="Home club name")
    parser.add_argument("--away", help="Away club name")
    parser.add_argument("--comp", default="Premier League", help="Competition name")
    parser.add_argument("--hook", help="Custom video hook badge")
    parser.add_argument(
        "--sync-api", action="store_true", help="Sync upcoming fixtures from Football-Data.org API"
    )
    parser.add_argument("--api-key", help="Football-Data.org API Token")
    parser.add_argument(
        "--ttl-hours",
        type=float,
        default=None,
        help="Re-fetch cached competitions older than this many hours (default: 168h for timestamped entries)",
    )
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Force re-fetch all configured competitions ignoring cache TTL",
    )
    parser.add_argument(
        "--strict-sync",
        action="store_true",
        help="Exit non-zero if FOOTBALL_DATA_API_KEY is missing while competitions are stale or if all API fetches fail",
    )

    args = parser.parse_args()

    if args.list:
        fixtures = load_fixtures()
        print(f"\n📅 Registered Fixtures Calendar ({len(fixtures)} events):")
        print("-" * 75)
        for f in fixtures:
            print(
                f"  {f.get('date')} | {f.get('competition'):<16} | {f.get('clash_name'):<32} | {f.get('hook')}"
            )
        print("-" * 75)
        return

    if args.validate:
        valid = validate_fixtures(
            check_raw_cache=args.strict_raw_cache,
            max_cache_age_hours=args.max_cache_age_hours,
        )
        sys.exit(0 if valid else 1)

    if args.add_fixture:
        if not args.date or not args.name or not args.home or not args.away:
            print("❌ Error: --date, --name, --home, and --away are required.")
            sys.exit(1)
        add_fixture(args.date, args.name, args.home, args.away, args.comp, args.hook)
        return

    if args.sync_api:
        sync_football_data_api(
            args.api_key,
            ttl_hours=args.ttl_hours,
            refresh=args.refresh,
            strict_sync=args.strict_sync,
        )
        return

    # Default to validate & summary
    validate_fixtures()


if __name__ == "__main__":
    main()

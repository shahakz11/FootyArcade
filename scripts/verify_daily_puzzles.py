#!/usr/bin/env python3
"""
verify_daily_puzzles.py — Proactive Daily Puzzle Verification & Auto-Sync Engine
================================================================================
Audits daily puzzles for Playmaker / FootyArcade across all registered games:
- Top Transfers (top_transfers)
- Transfer Destination (transfer_destination)
- Top Scorers (top_scorers)
- Club Connect (club_connect)
- Player Chain (player_chain)
- Passport FC (passport_fc)

Key Capabilities:
1. Target tomorrow's puzzles before user release (--offset 1 default) or specific puzzles/dates.
2. Tier 1 (Deterministic Integrity):
   - Validates positive fees, goals, appearances, non-empty pools, chronological timelines.
   - For Passport FC: enforces that from Step 2 onward, all available responses matching
     criteria are present and accounted for in valid_players.
   - Ensures 100% of answer clubs and players exist in master dictionaries (all_clubs.json, all_players.json).
3. Tier 2 (Proactive AI Fact-Check & Consensus Guard):
   - Transfer Destination: checks clubs, years, and transfer fees with LLM.
   - Player Chain: from Step 2 onward, asks LLM which players played for the combination of teams,
     compares against the pool, and if missing players are confirmed by Model 2, populates the pool.
   - Passport FC: from Step 2 onward, asks LLM which players played for Club and Nationality,
     compares against pool, and if missing players are confirmed by Model 2, populates the pool.
   - Top Transfers / Top Scorers / Club Connect: verifies factual validity against official records.
4. Auto-Sync Mode (--fix):
   - Automatically adds missing clubs/players to all_clubs.json/all_players.json, updates pools, and recompiles game HTML.
5. Reporting:
   - Local JSON report in reports/audit_<YYYY-MM-DD>.json.
   - Live audit logging to Google Sheet via Apps Script webhook (Puzzle Audits tab).
"""

import glob
import hashlib
import math
import os
import sys
import json
import csv
import re
import time
import argparse
import tempfile
import threading
import concurrent.futures
import urllib.request  # noqa: F401
from contextlib import nullcontext
from datetime import date, datetime, timedelta, UTC
from email.utils import parsedate_to_datetime

# Increase CSV field size limit
csv.field_size_limit(sys.maxsize)

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)
os.chdir(PROJECT_ROOT)

try:
    from scripts.dataset_source_loader import load_tracked_csv_peak_market_values
except ImportError:
    from dataset_source_loader import load_tracked_csv_peak_market_values
try:
    from scripts.gas_http_client import GasHttpError, post_gas_json
except ImportError:
    from gas_http_client import GasHttpError, post_gas_json

from fetch_daily import (
    GAMES_JSON,
    TOTAL_DAYS,
    compile_game,
    export_published_puzzle_archive,
    load_schedule_ledger,
    load_top_transfers,
    load_transfer_destination,
    load_top_scorers,
    load_club_connect,
    load_player_chain,
    load_played_with,
    load_passport_fc,
    load_this_and_that,
    load_anyone_but,
    load_linem_up,
    load_career_flight,
    _dedupe_canonical_names,
    _get_club_catalog_index,
)
from scripts.nationality_utils import (
    normalize_nationality,
    is_known_nationality,
    is_entity_allowed_for_country,
    get_canonical_nationalities,
    get_nation_from_demonym,
)
from types import MappingProxyType

_NON_LATIN_CLUB_LABEL_RE = re.compile(r"[\u0400-\u04FF\u0370-\u03FF\u0600-\u06FF\u4E00-\u9FFF]")
_UNNORMALIZED_FUSSBALLCLUB_RE = re.compile(r"\bfu(?:ß|ss)ballclub\b", re.IGNORECASE)
_UNNORMALIZED_SOCIETA_SPORTIVA_RE = re.compile(r"\bsociet[àa]\s+sportiva\b", re.IGNORECASE)
_UNNORMALIZED_SPA_RE = re.compile(r"\bS\.p\.A\.", re.IGNORECASE)
_UNNORMALIZED_ASSOCIAZIONE_SPORTIVA_RE = re.compile(r"\bassociazione\s+sportiva\b", re.IGNORECASE)
_UNNORMALIZED_SYNDESMOS_FILATHLON_RE = re.compile(r"\bsyndesmos\s+filathlon\b", re.IGNORECASE)
_UNNORMALIZED_LEGAL_PREFIX_RE = re.compile(r"^(AO|A\.G\.S\.?|APS|PFK|RFK)\s+")
_CACHED_BADGE_FILENAMES: frozenset[str] | None = None
_BALLON_DOR_RANGE_RE = re.compile(r"(1956)[–-](\d{4})")

# Canonical set of all 47 distinct Ballon d'Or / FIFA Ballon d'Or winner Wikidata QIDs (1956–2025).
# Used by audit_master_entities() to block Wikidata vandalism or sub-award leakage into ballon_dor.
VERIFIED_BALLON_DOR_WINNER_QIDS = frozenset(
    {
        "Q216140",  # 1956 Stanley Matthews
        "Q164546",  # 1957, 1959 Alfredo Di Stéfano
        "Q123118",  # 1958 Raymond Kopa
        "Q270367",  # 1960 Luis Suárez Miramontes
        "Q220700",  # 1961 Omar Sívori
        "Q223158",  # 1962 Josef Masopust
        "Q167828",  # 1963 Lev Yashin
        "Q233565",  # 1964 Denis Law
        "Q162043",  # 1965 Eusébio
        "Q171583",  # 1966 Bobby Charlton
        "Q201534",  # 1967 Flórián Albert
        "Q164521",  # 1968 George Best
        "Q230046",  # 1969 Gianni Rivera
        "Q43744",  # 1970 Gerd Müller
        "Q17163",  # 1971, 1973, 1974 Johan Cruyff
        "Q4457",  # 1972, 1976 Franz Beckenbauer
        "Q186691",  # 1975 Oleg Blokhin
        "Q153463",  # 1977 Allan Simonsen
        "Q152832",  # 1978, 1979 Kevin Keegan
        "Q152871",  # 1980, 1981 Karl-Heinz Rummenigge
        "Q178628",  # 1982 Paolo Rossi
        "Q4261",  # 1983, 1984, 1985 Michel Platini
        "Q311410",  # 1986 Igor Belanov
        "Q173972",  # 1987 Ruud Gullit
        "Q483629",  # 1988, 1989, 1992 Marco van Basten
        "Q36386",  # 1990 Lothar Matthäus
        "Q13494",  # 1991 Jean-Pierre Papin
        "Q67964",  # 1993 Roberto Baggio
        "Q187125",  # 1994 Hristo Stoichkov
        "Q173139",  # 1995 George Weah
        "Q57183",  # 1996 Matthias Sammer
        "Q529207",  # 1997, 2002 Ronaldo
        "Q1835",  # 1998 Zinedine Zidane
        "Q483577",  # 1999 Rivaldo
        "Q483145",  # 2000 Luís Figo
        "Q128829",  # 2001 Michael Owen
        "Q171295",  # 2003 Pavel Nedvěd
        "Q41244",  # 2004 Andriy Shevchenko
        "Q39444",  # 2005 Ronaldinho
        "Q102027",  # 2006 Fabio Cannavaro
        "Q531814",  # 2007 Kaká
        "Q11571",  # 2008, 2013, 2014, 2016, 2017 Cristiano Ronaldo
        "Q615",  # 2009–2012, 2015, 2019, 2021, 2023 Lionel Messi
        "Q483837",  # 2018 Luka Modrić
        "Q1912",  # 2022 Karim Benzema
        "Q20994118",  # 2024 Rodri
        "Q20851003",  # 2025 Ousmane Dembélé
    }
)

# Canonical set of all 231 distinct FIFA World Cup winner Wikidata QIDs (1990–2026).
# Used by audit_master_entities() to enforce full 1990–2026 squad completeness in world_cup_winner.
VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS = frozenset(
    {
        "Q159045",  # 1990 Andreas Brehme
        "Q154856",  # 1990 Andreas Köpke
        "Q155919",  # 1990 Andreas Möller
        "Q833002",  # 1990 Bodo Illgner
        "Q550144",  # 1990 Frank Mill
        "Q77305",  # 1990 Guido Buchwald
        "Q694904",  # 1990 Günter Hermann
        "Q551633",  # 1990 Hans Pflügler
        "Q57079",  # 1990 Jürgen Klinsmann
        "Q308925",  # 1990 Jürgen Kohler
        "Q159951",  # 1990 Karl-Heinz Riedle
        "Q159948",  # 1990 Klaus Augenthaler
        "Q36386",  # 1990 Lothar Matthäus
        "Q366493",  # 1990 Olaf Thon
        "Q698937",  # 1990 Paul Steiner
        "Q47516",  # 1990 Pierre Littbarski
        "Q380629",  # 1990 Raimond Aumann
        "Q44464",  # 1990 Rudi Völler
        "Q327285",  # 1990 Stefan Reuter
        "Q57433",  # 1990 Thomas Berthold
        "Q155911",  # 1990 Thomas Häßler
        "Q455161",  # 1990 Uwe Bein
        "Q297721",  # 1994 Aldair
        "Q204825",  # 1994 Bebeto
        "Q351827",  # 1994 Branco
        "Q178683",  # 1994, 2002 Cafu
        "Q295891",  # 1994 Cláudio Taffarel
        "Q215890",  # 1994 Dunga
        "Q2015814",  # 1994 Gilmar Rinaldi
        "Q163750",  # 1994 Jorginho
        "Q46741",  # 1994 Leonardo
        "Q342457",  # 1994 Mauro Silva
        "Q350761",  # 1994 Mazinho
        "Q1526974",  # 1994 Márcio Santos
        "Q381729",  # 1994 Müller
        "Q316229",  # 1994 Paulo Sérgio
        "Q312895",  # 1994 Raí
        "Q428431",  # 1994 Ricardo Rocha
        "Q178649",  # 1994 Romário
        "Q529207",  # 1994, 2002 Ronaldo
        "Q929023",  # 1994 Ronaldão
        "Q509812",  # 1994 Viola
        "Q196897",  # 1994 Zetti
        "Q204555",  # 1994 Zinho
        "Q350738",  # 1998 Alain Boghossian
        "Q372046",  # 1998 Bernard Diomède
        "Q314328",  # 1998 Bernard Lama
        "Q44073",  # 1998 Bixente Lizarazu
        "Q286511",  # 1998 Christian Karembeu
        "Q176755",  # 1998 Christophe Dugarry
        "Q183967",  # 1998 David Trezeguet
        "Q508711",  # 1998 Didier Deschamps
        "Q269883",  # 1998 Emmanuel Petit
        "Q191139",  # 1998 Fabien Barthez
        "Q290769",  # 1998 Frank Leboeuf
        "Q1839",  # 1998 Laurent Blanc
        "Q180326",  # 1998 Lilian Thuram
        "Q2332935",  # 1998 Lionel Charbonnier
        "Q193625",  # 1998 Marcel Desailly
        "Q46347",  # 1998 Patrick Vieira
        "Q113156",  # 1998 Robert Pires
        "Q125669",  # 1998 Stéphane Guivarc'h
        "Q45901",  # 1998 Thierry Henry
        "Q299624",  # 1998 Vincent Candela
        "Q217482",  # 1998 Youri Djorkaeff
        "Q1835",  # 1998 Zinedine Zidane
        "Q252711",  # 2002 Anderson Polga
        "Q311641",  # 2002 Denílson
        "Q188544",  # 2002 Dida
        "Q296058",  # 2002 Edmílson
        "Q535429",  # 2002 Edílson
        "Q190142",  # 2002 Gilberto Silva
        "Q237561",  # 2002 Juliano Belletti
        "Q318184",  # 2002 Juninho Paulista
        "Q1990849",  # 2002 Júnior
        "Q531814",  # 2002 Kaká
        "Q311035",  # 2002 Kléberson
        "Q350756",  # 2002 Luizão
        "Q156822",  # 2002 Lúcio
        "Q342474",  # 2002 Marcos
        "Q72886",  # 2002 Ricardinho
        "Q483577",  # 2002 Rivaldo
        "Q429039",  # 2002 Roberto Carlos
        "Q1249859",  # 2002 Rogério Ceni
        "Q39444",  # 2002 Ronaldinho
        "Q315831",  # 2002 Roque Júnior
        "Q1982869",  # 2002 Vampeta
        "Q182451",  # 2006 Alberto Gilardino
        "Q624",  # 2006 Alessandro Del Piero
        "Q227892",  # 2006 Alessandro Nesta
        "Q107051",  # 2006 Andrea Barzagli
        "Q43926",  # 2006 Andrea Pirlo
        "Q294565",  # 2006 Angelo Peruzzi
        "Q154478",  # 2006 Cristian Zaccardo
        "Q168497",  # 2006 Daniele De Rossi
        "Q102027",  # 2006 Fabio Cannavaro
        "Q230529",  # 2006 Fabio Grosso
        "Q126503",  # 2006 Filippo Inzaghi
        "Q20110",  # 2006 Francesco Totti
        "Q116980",  # 2006 Gennaro Gattuso
        "Q182907",  # 2006 Gianluca Zambrotta
        "Q68060",  # 2006 Gianluigi Buffon
        "Q186478",  # 2006 Luca Toni
        "Q234866",  # 2006 Marco Amelia
        "Q185081",  # 2006 Marco Materazzi
        "Q125438",  # 2006 Massimo Oddo
        "Q189716",  # 2006 Mauro Camoranesi
        "Q299105",  # 2006 Simone Barone
        "Q232789",  # 2006 Simone Perrotta
        "Q191869",  # 2006 Vincenzo Iaquinta
        "Q43729",  # 2010 Andrés Iniesta
        "Q17158",  # 2010 Carles Puyol
        "Q186415",  # 2010 Carlos Marchena
        "Q17499",  # 2010 Cesc Fàbregas
        "Q161069",  # 2010 David Silva
        "Q83006",  # 2010 David Villa
        "Q187891",  # 2010 Fernando Llorente
        "Q42731",  # 2010 Fernando Torres
        "Q17507",  # 2010 Gerard Piqué
        "Q11584",  # 2010 Iker Casillas
        "Q201752",  # 2010 Javi Martínez
        "Q185093",  # 2010 Jesús Navas
        "Q188793",  # 2010 Joan Capdevila
        "Q168740",  # 2010 Juan Mata
        "Q179773",  # 2010 Pedro
        "Q163666",  # 2010 Pepe Reina
        "Q4599",  # 2010 Raúl Albiol
        "Q49704",  # 2010 Sergio Busquets
        "Q483309",  # 2010 Sergio Ramos
        "Q47548",  # 2010 Víctor Valdés
        "Q208104",  # 2010 Xabi Alonso
        "Q17500",  # 2010 Xavi
        "Q250901",  # 2010 Álvaro Arbeloa
        "Q58377",  # 2014 André Schürrle
        "Q44298",  # 2014 Bastian Schweinsteiger
        "Q152897",  # 2014 Benedikt Höwedes
        "Q1085348",  # 2014 Christoph Kramer
        "Q823064",  # 2014 Erik Durm
        "Q315697",  # 2014 Julian Draxler
        "Q151260",  # 2014 Jérôme Boateng
        "Q158367",  # 2014 Kevin Großkreutz
        "Q134976",  # 2014 Lukas Podolski
        "Q107365",  # 2014 Manuel Neuer
        "Q104454",  # 2014 Mario Götze
        "Q110053",  # 2014 Mats Hummels
        "Q129109",  # 2014 Matthias Ginter
        "Q83488",  # 2014 Mesut Özil
        "Q80471",  # 2014 Miroslav Klose
        "Q70550",  # 2014 Per Mertesacker
        "Q43682",  # 2014 Philipp Lahm
        "Q154397",  # 2014 Roman Weidenfeller
        "Q155049",  # 2014 Ron-Robert Zieler
        "Q54094",  # 2014 Sami Khedira
        "Q694014",  # 2014 Shkodran Mustafi
        "Q43666",  # 2014 Thomas Müller
        "Q131234",  # 2014 Toni Kroos
        "Q1909",  # 2018 Adil Rami
        "Q2839693",  # 2018 Alphonse Areola
        "Q455462",  # 2018 Antoine Griezmann
        "Q2896171",  # 2018 Benjamin Mendy
        "Q19599124",  # 2018 Benjamin Pavard
        "Q1921",  # 2018 Blaise Matuidi
        "Q15406583",  # 2018 Corentin Tolisso
        "Q66737676",  # 2018 Djibril Sidibé
        "Q27476",  # 2018 Florian Thauvin
        "Q1907",  # 2018 Hugo Lloris
        "Q21621995",  # 2018 Kylian Mbappé
        "Q18924954",  # 2018 Lucas Hernández
        "Q16665941",  # 2018 N'Golo Kanté
        "Q14778629",  # 2018 Nabil Fekir
        "Q1911",  # 2018 Olivier Giroud
        "Q20851003",  # 2018 Ousmane Dembélé
        "Q129027",  # 2018 Paul Pogba
        "Q18325379",  # 2018 Presnel Kimpembe
        "Q489039",  # 2018 Raphaël Varane
        "Q13308",  # 2018 Samuel Umtiti
        "Q1924",  # 2018 Steve Mandanda
        "Q442492",  # 2018 Steven Nzonzi
        "Q15081905",  # 2018 Thomas Lemar
        "Q33297140",  # 2022 Alexis Mac Allister
        "Q28058687",  # 2022 Cristian Romero
        "Q3275904",  # 2022 Emiliano Martínez
        "Q96105248",  # 2022 Enzo Fernández
        "Q19345715",  # 2022 Exequiel Palacios
        "Q5484508",  # 2022 Franco Armani
        "Q3761173",  # 2022 Germán Pezzella
        "Q5879014",  # 2022 Gerónimo Rulli
        "Q26255087",  # 2022 Gonzalo Montiel
        "Q18224850",  # 2022 Guido Rodríguez
        "Q29841260",  # 2022 Juan Foyth
        "Q59381180",  # 2022 Julián Alvarez
        "Q21484126",  # 2022 Lautaro Martínez
        "Q630170",  # 2022 Leandro Paredes
        "Q615",  # 2022 Lionel Messi
        "Q30881092",  # 2022 Lisandro Martínez
        "Q17462635",  # 2022 Marcos Acuña
        "Q22082590",  # 2022 Nahuel Molina
        "Q182063",  # 2022 Nicolás Otamendi
        "Q3876530",  # 2022 Nicolás Tagliafico
        "Q965846",  # 2022 Papu Gómez
        "Q166317",  # 2022 Paulo Dybala
        "Q6110670",  # 2022 Rodrigo De Paul
        "Q57293140",  # 2022 Thiago Almada
        "Q10855654",  # 2022 Ángel Correa
        "Q251683",  # 2022 Ángel Di María
        "Q921324",  # 2026 Alejandro Grimaldo
        "Q3855340",  # 2026 Aymeric Laporte
        "Q18719485",  # 2026 Borja Iglesias
        "Q19560313",  # 2026 Dani Olmo
        "Q19665907",  # 2026 David Raya
        "Q59938996",  # 2026 Eric García
        "Q18637930",  # 2026 Fabián Ruiz
        "Q44297797",  # 2026 Ferran Torres
        "Q108111889",  # 2026 Gavi
        "Q110258306",  # 2026 Joan García
        "Q113704154",  # 2026 Lamine Yamal
        "Q22082505",  # 2026 Marc Cucurella
        "Q110220404",  # 2026 Marc Pubill
        "Q21130285",  # 2026 Marcos Llorente
        "Q63384759",  # 2026 Martín Zubimendi
        "Q17612631",  # 2026 Mikel Merino
        "Q21195147",  # 2026 Mikel Oyarzabal
        "Q104414736",  # 2026 Nico Williams
        "Q118473161",  # 2026 Pau Cubarsí
        "Q66606355",  # 2026 Pedri
        "Q44080929",  # 2026 Pedro Porro
        "Q20994118",  # 2026 Rodri
        "Q23908113",  # 2026 Unai Simón
        "Q121422889",  # 2026 Víctor Muñoz
        "Q100735281",  # 2026 Yéremy Pino
        "Q97404267",  # 2026 Álex Baena
    }
)


def _find_unnormalized_club_label_issue(label: str) -> str | None:
    """Return a diagnostic message if a club label contains non-Latin scripts or unnormalized legal prefixes."""
    text = str(label or "").strip()
    if not text:
        return None
    if _NON_LATIN_CLUB_LABEL_RE.search(text):
        return f"contains non-Latin script characters ('{text}')"
    if _UNNORMALIZED_FUSSBALLCLUB_RE.search(text):
        return f"contains unnormalized 'Fußballclub' legal prefix ('{text}')"
    if _UNNORMALIZED_SOCIETA_SPORTIVA_RE.search(text):
        return f"contains unnormalized 'Società Sportiva' legal prefix ('{text}')"
    if _UNNORMALIZED_SPA_RE.search(text):
        return f"contains unnormalized 'S.p.A.' legal suffix ('{text}')"
    if _UNNORMALIZED_ASSOCIAZIONE_SPORTIVA_RE.search(text):
        return f"contains unnormalized 'Associazione Sportiva' legal prefix ('{text}')"
    if _UNNORMALIZED_SYNDESMOS_FILATHLON_RE.search(text):
        return f"contains unnormalized 'Syndesmos Filathlon' legal name ('{text}')"
    prefix_match = _UNNORMALIZED_LEGAL_PREFIX_RE.match(text)
    if prefix_match:
        return f"contains unnormalized '{prefix_match.group(1)}' legal prefix ('{text}')"
    return None


def _get_existing_badge_filenames() -> frozenset[str]:
    """Return cached PNG filenames from assets/badges/."""
    global _CACHED_BADGE_FILENAMES
    if _CACHED_BADGE_FILENAMES is None:
        badges_dir = os.path.join(PROJECT_ROOT, "assets", "badges")
        if os.path.isdir(badges_dir):
            _CACHED_BADGE_FILENAMES = frozenset(
                f for f in os.listdir(badges_dir) if f.endswith(".png")
            )
        else:
            _CACHED_BADGE_FILENAMES = frozenset()
    return _CACHED_BADGE_FILENAMES


from scripts.player_catalog_cache import (
    build_verifier_player_indexes,
    evict_json_cache_path,
    load_cached_career_club_index,
    load_cached_derived_stat_view,
    load_cached_player_resolver,
    load_cached_shard_player_ids,
    load_cached_verifier_club_indexes,
    load_cached_verifier_player_indexes,
    load_career_db_cached,
    load_json_cached,
    load_merged_career_db_cached,
    load_raw_all_players,
)

try:
    from scripts.player_scores_utils import YOUTH_CLUB_NAME_RE
except ImportError:
    from player_scores_utils import YOUTH_CLUB_NAME_RE

from build_player_chain_datasets import clean_club_name

try:
    from scripts.alias_utils import (
        CLUB_CANONICAL_ALIASES,
        INVISIBLE_CHARS_RE as INVISIBLE_UNICODE_RE,
        SENIOR_CLUB_ALLOWLIST,
        build_normalized_club_alias_map,
        canonical_club_name,
        canonicalize_club_key,
        canonicalize_country,
        get_club_alias_map,
        has_invisible_format_chars,
        has_mixed_cyrillic_latin,
        is_cross_club_alias_leak,
        is_mangled_club_name,
        is_national_team_country_name,
        is_numeric_entity_id,
        is_placeholder_or_punctuation_club_name,
        is_womens_club_name,
        is_youth_or_reserve_club_name,
        load_aliases_config,
        make_custom_club_id,
        normalize_entity_id,
        normalize_search_text,
        normalize_verifier_text as normalize_str,
        strip_club_legal_stem,
        validate_aliases_config,
    )
except ImportError:
    from alias_utils import (
        CLUB_CANONICAL_ALIASES,
        INVISIBLE_CHARS_RE as INVISIBLE_UNICODE_RE,
        SENIOR_CLUB_ALLOWLIST,
        build_normalized_club_alias_map,
        canonical_club_name,
        canonicalize_club_key,
        canonicalize_country,
        get_club_alias_map,
        has_invisible_format_chars,
        has_mixed_cyrillic_latin,
        is_cross_club_alias_leak,
        is_mangled_club_name,
        is_national_team_country_name,
        is_numeric_entity_id,
        is_placeholder_or_punctuation_club_name,
        is_womens_club_name,
        is_youth_or_reserve_club_name,
        load_aliases_config,
        make_custom_club_id,
        normalize_entity_id,
        normalize_search_text,
        normalize_verifier_text as normalize_str,
        strip_club_legal_stem,
        validate_aliases_config,
    )
from scripts.name_normalization import normalize_player_name, dedupe_canonical_names
from scripts.llm_verify_utils import (
    DEFAULT_PROVIDER_MIN_INTERVAL_SEC as DEFAULT_PROVIDER_MIN_INTERVAL_SEC,
    NON_RETRYABLE_HTTP_CODES as NON_RETRYABLE_HTTP_CODES,
    ModelHealthTracker as ModelHealthTracker,
    ProviderRateLimiter,
    atomic_write_csv as _atomic_write_csv,
    build_player_catalog_lookup,
    call_gemini as _shared_call_gemini,
    evaluate_anyone_but_numeric_cutoffs,
    expand_player_aliases,
    get_gemini_api_key,
    get_gemini_models,
    load_career_stats_profiles_lookup,
    max_answers_for_category,
    update_anyone_but_csv_pools,
    update_pool_csv_rows,
    update_this_and_that_csv_pools,
)

_FOOTY_CLUB_PREFIX_RE = re.compile(
    r"^(1\s+fc|1\s+fsv|fc|cf|ac|as|ss|sv|sc|sd|cd|ud|rc|rcd|fk|sk|bk|if|ifk|ogc|us|afc|ca|vfb|vfl|tsg|bsc|fsv)\s+"
)
_FOOTY_CLUB_SUFFIX_RE = re.compile(
    r"\s+(fc|cf|sc|bk|sv|ac|sd|ud|rc|united|city|hotspur|wanderers|albion|b|ii)$"
)
_FOOTY_TRAILING_ALL_RE = re.compile(r"(?:\s*\(\s*all\s*\)|\s+all)$", re.IGNORECASE)
_CONSECUTIVE_WHITESPACE_RE = re.compile(r"\s{2,}")


def footy_normalize_club_str(s):
    """Mirrors FootyUI.normalizeStr in games/footy-ui.js:L73-L129."""
    if not s:
        return ""
    raw = str(s).replace("&", " and ")
    norm = normalize_search_text(raw)
    if norm.endswith("all") or norm.endswith(")"):
        norm = _FOOTY_TRAILING_ALL_RE.sub("", norm).strip()
    return norm


def footy_canonical_club(s):
    """Mirrors FootyUI.canonicalClub in games/footy-ui.js:L267-L277."""
    norm = footy_normalize_club_str(s)
    if not norm:
        return ""
    if norm in CLUB_CANONICAL_ALIASES:
        return CLUB_CANONICAL_ALIASES[norm]
    stripped = _FOOTY_CLUB_PREFIX_RE.sub("", norm)
    stripped = _FOOTY_CLUB_SUFFIX_RE.sub("", stripped).strip()
    if stripped in CLUB_CANONICAL_ALIASES:
        return CLUB_CANONICAL_ALIASES[stripped]
    return stripped or norm


FEEDBACK_WEBHOOK_URL = "https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec"


def build_primary_ai_models(models=None):
    """Builds the ordered search-grounded Gemini model list, honoring GEMINI_AUDIT_MODELS."""
    model_names = tuple(models) if models is not None else get_gemini_models()
    return [
        {"provider": "gemini", "model": model_name, "use_search": True}
        for model_name in model_names
    ]


def build_consensus_ai_models(models=None):
    """Builds the rotated search-grounded Gemini consensus model list, honoring GEMINI_AUDIT_MODELS."""
    model_names = tuple(models) if models is not None else get_gemini_models()
    rotated = model_names[1:] + model_names[:1]
    return [
        {"provider": "gemini", "model": model_name, "use_search": True} for model_name in rotated
    ]


PRIMARY_AI_MODELS = build_primary_ai_models()

CONSENSUS_AI_MODELS = build_consensus_ai_models()


def _build_master_club_set(clubs_path):
    from scripts.alias_utils import canonicalize_club_key

    all_clubs = load_json_cached(clubs_path)
    club_set = set()
    for c in all_clubs:
        if isinstance(c, str):
            club_set.add(normalize_str(c))
            ckey = canonicalize_club_key(c)
            if ckey:
                club_set.add(ckey)
        elif isinstance(c, dict) and "name" in c:
            club_set.add(normalize_str(c["name"]))
            ckey = canonicalize_club_key(c["name"])
            if ckey:
                club_set.add(ckey)
            for alias in c.get("aliases") or []:
                if alias:
                    club_set.add(normalize_str(alias))
                    akey = canonicalize_club_key(alias)
                    if akey:
                        club_set.add(akey)
    return frozenset(club_set)


def load_master_entities():
    all_clubs = []
    all_players = []
    club_set = set()
    player_set = set()

    if os.path.exists("all_clubs.json"):
        all_clubs = list(load_json_cached("all_clubs.json"))
        club_set = set(
            load_cached_derived_stat_view(
                "verify_master_club_set", "all_clubs.json", _build_master_club_set
            )
        )

    if os.path.exists("all_players.json"):
        all_players = list(load_raw_all_players("all_players.json"))
        player_set = load_cached_verifier_player_indexes("all_players.json")["player_set"]

    return all_clubs, all_players, club_set, player_set


def _build_primary_club_catalog_index(all_clubs):
    """Builds primary-name lookup tables from all_clubs.json for strict canonical & club_id verification."""
    from scripts.alias_utils import canonicalize_club_key, normalize_entity_id

    primary_by_name = {}
    primary_by_canon = {}
    for c in all_clubs:
        if isinstance(c, dict) and c.get("name"):
            name = c["name"].strip()
            cid = normalize_entity_id(
                c.get("club_id") if c.get("club_id") is not None else c.get("id")
            )
            entry = {
                "name": name,
                "club_id": cid,
                "aliases": list(c.get("aliases") or []),
            }
            primary_by_name[name] = entry
            ckey = canonicalize_club_key(name)
            if ckey and ckey not in primary_by_canon:
                primary_by_canon[ckey] = entry
        elif isinstance(c, str) and c.strip():
            name = c.strip()
            entry = {"name": name, "club_id": None, "aliases": []}
            primary_by_name[name] = entry
            ckey = canonicalize_club_key(name)
            if ckey and ckey not in primary_by_canon:
                primary_by_canon[ckey] = entry
    return primary_by_name, primary_by_canon


def _matches_cached_sequence(candidate, cached):
    """Returns True only when `candidate` matches the exact in-memory items of `cached`."""
    if candidate is cached:
        return True
    if not isinstance(candidate, (list, tuple)) or not isinstance(cached, (list, tuple)):
        return False
    if len(candidate) != len(cached):
        return False
    return all(a is b for a, b in zip(candidate, cached))


def _build_verifier_club_index_bundle(all_clubs):
    """Builds a read-only club lookup bundle for PuzzleVerifier."""
    from scripts.alias_utils import normalize_search_text

    primary_by_name, primary_by_canon = _build_primary_club_catalog_index(all_clubs)
    primary_by_norm = {}
    primary_by_alias_norm = {}
    club_primary_names = set()
    selectable_club_norms = set()
    selectable_club_canons = set()
    for c in all_clubs:
        if isinstance(c, dict):
            cname = c.get("name", "")
            stripped = (cname or "").strip()
            if stripped:
                club_primary_names.add(stripped)
                entry = primary_by_name.get(stripped)
                if entry is not None:
                    p_norm = normalize_search_text(stripped)
                    if p_norm and p_norm not in primary_by_norm:
                        primary_by_norm[p_norm] = entry
                    for alias in entry.get("aliases") or ():
                        if isinstance(alias, str) and alias.strip():
                            a_norm = normalize_search_text(alias)
                            if a_norm and a_norm not in primary_by_alias_norm:
                                primary_by_alias_norm[a_norm] = entry
        elif isinstance(c, str):
            cname = c
            stripped = cname.strip()
            if stripped:
                entry = primary_by_name.get(stripped)
                if entry is not None:
                    p_norm = normalize_search_text(stripped)
                    if p_norm and p_norm not in primary_by_norm:
                        primary_by_norm[p_norm] = entry
        else:
            cname = ""
        if not cname:
            continue
        norm = footy_normalize_club_str(cname)
        if norm:
            selectable_club_norms.add(norm)
            canon = footy_canonical_club(norm)
            if canon:
                selectable_club_canons.add(canon)

    return MappingProxyType(
        {
            "primary_clubs_by_name": MappingProxyType(primary_by_name),
            "primary_clubs_by_canon": MappingProxyType(primary_by_canon),
            "primary_clubs_by_norm": MappingProxyType(primary_by_norm),
            "primary_clubs_by_alias_norm": MappingProxyType(primary_by_alias_norm),
            "club_primary_names": frozenset(club_primary_names),
            "_selectable_club_norms": frozenset(selectable_club_norms),
            "_selectable_club_canons": frozenset(selectable_club_canons),
        }
    )


def _build_verifier_club_index_bundle_from_path(clubs_path):
    return _build_verifier_club_index_bundle(load_json_cached(clubs_path))


def _python_is_club_match(guess_obj, target_obj):
    """Python parity mirror of FootyUI.isClubMatch (ID-first numeric check, then normalized/canonical/alias)."""
    from scripts.alias_utils import (
        canonicalize_club_key,
        is_numeric_entity_id,
        normalize_entity_id,
        normalize_search_text,
    )

    if not guess_obj or not target_obj:
        return False

    id_g = normalize_entity_id(guess_obj.get("club_id")) if isinstance(guess_obj, dict) else None
    id_t = normalize_entity_id(target_obj.get("club_id")) if isinstance(target_obj, dict) else None
    if id_g is not None and id_t is not None:
        if str(id_g) == str(id_t):
            return True
        if is_numeric_entity_id(id_g) and is_numeric_entity_id(id_t):
            return False

    str_g = guess_obj.get("name", "") if isinstance(guess_obj, dict) else str(guess_obj)
    str_t = target_obj.get("name", "") if isinstance(target_obj, dict) else str(target_obj)
    if not str_g or not str_t:
        return False

    norm_g = normalize_search_text(str_g)
    norm_t = normalize_search_text(str_t)
    if norm_g and norm_t and norm_g == norm_t:
        return True

    canon_g = canonicalize_club_key(norm_g)
    canon_t = canonicalize_club_key(norm_t)
    if canon_g and canon_t and canon_g == canon_t:
        return True

    aliases_g = (guess_obj.get("aliases") or []) if isinstance(guess_obj, dict) else []
    aliases_t = (target_obj.get("aliases") or []) if isinstance(target_obj, dict) else []
    for a in aliases_g:
        na = normalize_search_text(a)
        if na and (na == norm_t or canonicalize_club_key(na) == canon_t):
            return True
    for a in aliases_t:
        na = normalize_search_text(a)
        if na and (na == norm_g or canonicalize_club_key(na) == canon_g):
            return True

    return False


def _load_cycle_days_map():
    if not os.path.exists(GAMES_JSON):
        return {}
    try:
        with open(GAMES_JSON, encoding="utf-8") as f:
            games = json.load(f)
        return {
            g["id"]: int(g["cycleDays"])
            for g in games
            if g.get("id") and g.get("cycleDays") is not None and int(g["cycleDays"]) > 0
        }
    except Exception:
        return {}


_CACHED_SCHEDULE_LEDGER = None


def _load_schedule_ledger_cached():
    global _CACHED_SCHEDULE_LEDGER
    if _CACHED_SCHEDULE_LEDGER is None:
        _CACHED_SCHEDULE_LEDGER = load_schedule_ledger()
    return _CACHED_SCHEDULE_LEDGER


def calculate_puzzle_num(
    offset_days,
    launch_date_str="",
    cycle_days=None,
    game_id="",
    base_date=None,
    schedule_ledger=None,
):
    from scripts.schedule_resolver import resolve_puzzle_ids

    if base_date is None:
        base_dt = datetime.now(UTC).date()
    elif isinstance(base_date, datetime):
        base_dt = base_date.date()
    elif isinstance(base_date, str):
        base_dt = date.fromisoformat(base_date)
    else:
        base_dt = base_date

    target_date = base_dt + timedelta(days=offset_days)
    if cycle_days is None and game_id:
        cycle_days = _load_cycle_days_map().get(game_id)
    effective_cycle = int(cycle_days) if cycle_days and int(cycle_days) > 0 else TOTAL_DAYS
    ledger = schedule_ledger if schedule_ledger is not None else _load_schedule_ledger_cached()
    chrono_pnum, content_id = resolve_puzzle_ids(
        target_date,
        launch_date_str,
        game_id,
        effective_cycle,
        ledger,
        default_cycle_days=TOTAL_DAYS,
    )
    return chrono_pnum, content_id


def find_scheduled_day_offsets_for_content_id(
    gcfg,
    content_id,
    *,
    base_date=None,
    schedule_ledger=None,
):
    """Find live/archive (day_offset, chrono_pnum) slots in 0..maxBackDays whose content_id matches."""
    if (
        not gcfg
        or not isinstance(content_id, int)
        or isinstance(content_id, bool)
        or content_id <= 0
    ):
        return []

    gid = gcfg.get("id", "")
    launch_date_str = gcfg.get("launchDate", "")
    cycle_days = gcfg.get("cycleDays")
    max_back_days = max(0, int(gcfg.get("maxBackDays", 7)))
    ledger = schedule_ledger if schedule_ledger is not None else _load_schedule_ledger_cached()

    matches = []
    for day_offset in range(max_back_days + 1):
        chrono_pnum, resolved_content_id = calculate_puzzle_num(
            -day_offset,
            launch_date_str,
            cycle_days=cycle_days,
            game_id=gid,
            base_date=base_date,
            schedule_ledger=ledger,
        )
        if chrono_pnum is None or resolved_content_id is None:
            continue
        if chrono_pnum > 0 and resolved_content_id == content_id:
            matches.append((day_offset, chrono_pnum))
    return matches


def _refresh_published_puzzle_archive(
    gcfg,
    *,
    base_date=None,
    schedule_ledger=None,
    export_archive_fn=None,
):
    """Re-export published permalink JSON archives (1..today) with force=True using offset 0."""
    if not gcfg:
        return None
    gid = gcfg.get("id", "")
    ledger = schedule_ledger if schedule_ledger is not None else _load_schedule_ledger_cached()
    today_chrono_pnum, _ = calculate_puzzle_num(
        0,
        gcfg.get("launchDate", ""),
        cycle_days=gcfg.get("cycleDays"),
        game_id=gid,
        base_date=base_date,
        schedule_ledger=ledger,
    )
    if (
        not isinstance(today_chrono_pnum, int)
        or isinstance(today_chrono_pnum, bool)
        or today_chrono_pnum < 1
    ):
        return None
    exporter = (
        export_archive_fn if export_archive_fn is not None else export_published_puzzle_archive
    )
    return exporter(
        gcfg,
        today_chrono_pnum,
        force=True,
        schedule_ledger=ledger,
    )


def recompile_scheduled_days_for_content_id(
    gcfg,
    content_id,
    *,
    base_date=None,
    schedule_ledger=None,
    compile_fn=None,
    export_archive_fn=None,
):
    """Recompile only live/archive day offsets (0..maxBackDays) currently serving content_id."""
    if not gcfg:
        return []
    compiler = compile_fn if compile_fn is not None else compile_game
    matches = find_scheduled_day_offsets_for_content_id(
        gcfg,
        content_id,
        base_date=base_date,
        schedule_ledger=schedule_ledger,
    )
    recompiled = []
    gid = gcfg.get("id", "")
    for day_offset, chrono_pnum in matches:
        compiler(
            gcfg,
            chrono_pnum,
            day_offset=day_offset,
            content_puzzle_id=content_id,
        )
        recompiled.append((gid, chrono_pnum, day_offset, content_id))
    if recompiled and (export_archive_fn is not None or compile_fn is None):
        _refresh_published_puzzle_archive(
            gcfg,
            base_date=base_date,
            schedule_ledger=schedule_ledger,
            export_archive_fn=export_archive_fn,
        )
    return recompiled


def _format_puzzles_verified_for_report(puzzles_verified):
    """Format puzzles_verified cleanly for JSON audit reports."""
    formatted = {}
    for gid, entry in puzzles_verified.items():
        if isinstance(entry, tuple) and len(entry) == 2:
            chrono_pnum, content_id = entry
            formatted[gid] = {
                "chrono_puzzle_num": chrono_pnum,
                "content_id": content_id,
            }
        else:
            formatted[gid] = entry
    return formatted


def _extract_sample_puzzle_num(puzzles_verified):
    """Extract a scalar puzzle number for webhook reporting from puzzles_verified."""
    if not puzzles_verified:
        return 0
    first_val = next(iter(puzzles_verified.values()))
    if isinstance(first_val, tuple) and len(first_val) == 2:
        chrono_pnum, content_id = first_val
        if chrono_pnum is not None:
            return chrono_pnum
        if content_id is not None:
            return content_id
        return 0
    return first_val


_DEFAULT_RATE_LIMITER = ProviderRateLimiter()
_DEFAULT_MODEL_HEALTH = ModelHealthTracker()


def reset_ai_runtime_state():
    """Reset per-run model health and provider rate-limiter state."""
    _DEFAULT_MODEL_HEALTH.reset()
    _DEFAULT_RATE_LIMITER.reset()


def _parse_retry_after(http_error, default_delay=2.0, max_delay=60.0):
    """Parse HTTP 429 Retry-After header (seconds or HTTP-date), falling back to default_delay."""
    headers = getattr(http_error, "headers", None)
    if headers is None:
        return default_delay
    raw_val = headers.get("Retry-After")
    if raw_val is None:
        return default_delay
    val = str(raw_val).strip()
    if not val:
        return default_delay
    try:
        parsed_sec = float(val)
        return max(0.0, min(parsed_sec, max_delay))
    except ValueError:
        pass
    try:
        dt = parsedate_to_datetime(val)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        delta = (dt - datetime.now(UTC)).total_seconds()
        return max(0.0, min(delta, max_delay))
    except Exception:
        return default_delay


def call_ai_api(
    models_to_try,
    system_prompt,
    user_prompt,
    health_tracker=None,
    rate_limiter=None,
    concurrency_semaphore=None,
):
    """
    Query AI API using search-grounded Gemini models only.
    Ungrounded models and Groq providers are strictly disallowed.
    """
    gemini_key = get_gemini_api_key()
    if not gemini_key:
        return {"status": "skipped", "reason": "GEMINI_API_KEY is not configured"}

    tracker = health_tracker if health_tracker is not None else _DEFAULT_MODEL_HEALTH
    limiter = rate_limiter if rate_limiter is not None else _DEFAULT_RATE_LIMITER
    sem_ctx = concurrency_semaphore if concurrency_semaphore is not None else nullcontext()

    # Strictly enforce search-grounded Gemini models only
    gemini_models = [
        (step.get("model", ""), True)
        for step in models_to_try
        if isinstance(step, dict)
        and step.get("provider", "") == "gemini"
        and bool(step.get("use_search", False))
        and step.get("model", "")
    ]

    return _shared_call_gemini(
        system_prompt,
        user_prompt,
        use_search=True,
        api_key=gemini_key,
        models=gemini_models,
        max_attempts=2,
        retry_429_sleep=2.0,
        timeout=25,
        wrap_list_key=None,
        missing_key_status="skipped",
        missing_key_reason="GEMINI_API_KEY is not configured",
        exhausted_reason="All search-grounded Gemini model attempts failed",
        model_used_suffix=" (Search Grounded)",
        health_tracker=tracker,
        rate_limiter=limiter,
        concurrency_semaphore=sem_ctx,
        non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
        retry_after_fn=_parse_retry_after,
        sleep_fn=time.sleep,
    )


def _normalize_ai_model_id(model_label):
    """Normalizes a model label (e.g. 'gemini-2.5-flash (Search Grounded)') to its base model ID."""
    if not model_label or not isinstance(model_label, str):
        return ""
    cleaned = re.sub(r"\s*\([^)]*\)\s*$", "", model_label.strip())
    return cleaned.strip().lower()


def _filter_distinct_consensus_models(primary_model_used, consensus_models=None):
    """Returns consensus models excluding the normalized base model used by Model 1."""
    primary_id = _normalize_ai_model_id(primary_model_used)
    models = CONSENSUS_AI_MODELS if consensus_models is None else consensus_models
    if not primary_id:
        return list(models)
    filtered = []
    for entry in models:
        model_name = entry.get("model", "") if isinstance(entry, dict) else str(entry)
        if _normalize_ai_model_id(model_name) != primary_id:
            filtered.append(entry)
    return filtered


_FACT_CHECK_JSON_SCHEMA = (
    "Answer ONLY in valid JSON matching this schema:\n"
    "{\n"
    '  "all_factual": true/false,\n'
    '  "confidence": 0.0 to 1.0,\n'
    '  "discrepancies": ["description of definite factual falsehood"],\n'
    '  "suggested_corrections": [\n'
    '    {"field": "<schema_column or schema_column (Player: Exact Player Name)>", '
    '"current": "<exact current value>", "correct": "<exact replacement value>", "reason": "..."}\n'
    "  ],\n"
    '  "notes": "1-sentence referee remark"\n'
    "}\n"
    "Each suggested_corrections item MUST target exactly one atomic schema column with exact "
    "current and correct scalar values (never emit no-op edits where current equals correct, "
    "and never use a bare player name as field)."
)

_TRANSFER_MODE_PROMPT_SPEC = {
    "rules": (
        "1. Verify official Transfermarkt club history, transfer direction (from_club -> to_club), and year-level transfer dates.\n"
        "2. Scope (PR #527): transfer puzzles cover verified paid permanent senior transfers only; loans and free transfers are strictly excluded. Do NOT flag missing loan moves or free transfers as omissions, and DO flag any listed entry that was actually a loan or free transfer.\n"
        "3. IGNORE exact calendar day or month discrepancies (only years matter) and ignore minor reported fee variations (e.g. €35m vs €37m or add-ons/bonuses).\n"
        "4. Dataset cutoff: records follow data/freshness_config.json (through June 2026). Modern paid transfers from 2024, 2025, and up through June 2026 in the database are confirmed official Transfermarkt records (do NOT flag them as non-existent), and transfers occurring after the June 2026 dataset cutoff are out of scope.\n"
        "5. Only flag a discrepancy if a player NEVER completed that paid permanent transfer, the move was a loan/free transfer, the direction is reversed, or there is a severe, unquestionable historical error."
    ),
    "user_instruction": (
        "Check strictly against official Transfermarkt club history and paid permanent transfer records "
        "(loans and free transfers are excluded; dataset cutoff is June 2026 per data/freshness_config.json). "
        "Verify transfer direction and year-level dates (ignore exact day/month and minor fee rounding). "
        "Flag only definite factual mistakes."
    ),
}

_TOP_SCORERS_PROMPT_SPEC = {
    "rules": (
        "1. Verify official competition or club goal totals, appearances, and ranking order for each listed scorer.\n"
        "2. Competition scope: for club-span puzzles (`<Club> (YYYY-YYYY)`), totals count ONLY Big-5 top-flight leagues (Premier League, La Liga, Serie A, Bundesliga, Ligue 1) plus UEFA Champions League and UEFA Europa League main-tournament goals within the stated year span. Second-tier/lower-division leagues (e.g. Championship, 2. Bundesliga, Segunda Division, Serie B, Ligue 2) and domestic cups (e.g. FA Cup, EFL Cup, DFB-Pokal, Copa del Rey, Coppa Italia, Coupe de France) are strictly EXCLUDED—do NOT flag missing lower-division or domestic-cup goals as discrepancies. For single-season league or UEFA competition puzzles, count only goals in that exact competition and season.\n"
        "3. The current year is 2026; active players' totals up to June 2026 are valid and may reflect recent 2024-2026 seasons.\n"
        "4. Ignore minor 1-2 goal or appearance discrepancies caused by differing statistical providers unless the player clearly does not belong in the top scorers ranking or the ranking order is materially wrong."
    ),
    "user_instruction": (
        "Check strictly against official competition or club top-scorer records. "
        "For club-span puzzles (`<Club> (YYYY-YYYY)`), count ONLY Big-5 top-flight leagues, UEFA Champions League, and UEFA Europa League main-tournament goals within the year span and ignore excluded second-tier/lower-division and domestic-cup totals. "
        "Verify goal totals, appearances, and ranking order for the stated scope. "
        "Flag only definite factual errors or materially wrong rankings."
    ),
}

_MORE_OR_LESS_PROMPT_SPEC = {
    "rules": (
        "1. Verify each player's career stat values (goals, assists, appearances, trophies, or market value) and the More-or-Less comparison direction between consecutive players.\n"
        "2. The stored values are sourced from Playmaker's data/player_career_stats_summary.json snapshot (covering senior careers through June 2026).\n"
        "3. Ignore minor stat-provider rounding differences that do NOT invert the comparison direction (More vs Less).\n"
        "4. Flag a discrepancy if a stat value is severely wrong or if the comparison direction between two players is factually inverted."
    ),
    "user_instruction": (
        "Check each player's career stat values and the More-or-Less comparison direction against official career statistics "
        "(sourced from data/player_career_stats_summary.json). Flag definite stat errors or inverted comparisons."
    ),
}

_LINEM_UP_PROMPT_SPEC = {
    "rules": (
        "1. Verify the official starting XI lineups for both teams (club or national-team fixtures), the match date, competition, stadium, and every hidden player name.\n"
        "2. Confirm that every listed hidden player actually started in that exact club or international match (not an unused substitute or different fixture).\n"
        "3. Ignore minor spelling/transliteration variants or standard club, national-team, or stadium display names.\n"
        "4. Flag a discrepancy if the match metadata (date, competition, stadium) is wrong or if any listed player was not in the starting XI."
    ),
    "user_instruction": (
        "Check strictly against official match reports for this club or national-team fixture. "
        "Verify both starting XI lineups, match date, competition, stadium, and hidden player names. "
        "Flag any player who did not start or any wrong match metadata."
    ),
}

_TEAMMATES_PROMPT_SPEC = {
    "rules": (
        "1. Verify shared club overlap and official competitive co-appearance records between the mystery/target player and each listed teammate.\n"
        "2. Confirm both players actually played together at the stated shared club(s) during overlapping seasons (not merely at the same club in different eras).\n"
        "3. Ignore minor +/- 1-3 co-appearance count differences across stat providers, and note the dataset covers careers through June 2026.\n"
        "4. Flag a discrepancy if two listed players NEVER shared a club squad/pitch together or if the stated shared club is factually wrong."
    ),
    "user_instruction": (
        "Check strictly against official club squad overlap and competitive co-appearance records. "
        "Verify that every listed teammate actually shared the stated club(s) and played together with the target player. "
        "Flag only definite factual errors."
    ),
}

NON_POOL_AI_PROMPTS = {
    "top_transfers": _TRANSFER_MODE_PROMPT_SPEC,
    "transfer_destination": _TRANSFER_MODE_PROMPT_SPEC,
    "club_connect": _TRANSFER_MODE_PROMPT_SPEC,
    "top_scorers": _TOP_SCORERS_PROMPT_SPEC,
    "more_or_less": _MORE_OR_LESS_PROMPT_SPEC,
    "linem_up": _LINEM_UP_PROMPT_SPEC,
    "played_with": _TEAMMATES_PROMPT_SPEC,
    "teammates": _TEAMMATES_PROMPT_SPEC,
}


_PLAYER_SCOPED_REVIEW_GAMES = frozenset(
    {
        "top_scorers",
        "top_transfers",
        "club_connect",
        "transfer_destination",
        "played_with",
        "more_or_less",
    }
)


def build_fact_check_prompts(game_id, puzzle_num, question, current_data_summary):
    """Builds mode-specific (system_prompt, user_prompt) for non-pool Tier 2 fact-checking."""
    gid = str(game_id or "").strip()
    spec = NON_POOL_AI_PROMPTS.get(gid, _TRANSFER_MODE_PROMPT_SPEC)
    schema = GAME_CSV_SCHEMAS.get(gid)
    allowed_fields = sorted(schema["fields"]) if schema and schema.get("fields") else []
    allowed_fields_hint = (
        f"For suggested_corrections[].field, use ONLY one of these valid schema fields for '{gid}': "
        f"{', '.join(allowed_fields)}.\n"
        if allowed_fields
        else ""
    )
    player_scope_hint = (
        f"Because '{gid}' has multiple player rows per puzzle, emit one atomic schema column per "
        "suggested_corrections item and ALWAYS include '(Player: <exact player name>)' in "
        "suggested_corrections[].field (for example, 'goals (Player: Duván Zapata)' or "
        "'from_club_name (Player: Jude Bellingham)').\n"
        if gid in _PLAYER_SCOPED_REVIEW_GAMES
        else "Emit one atomic schema column per suggested_corrections item.\n"
    )
    system_prompt = (
        f"You are the senior fact-checking referee for Playmaker Football trivia ({gid or 'daily puzzle'}).\n"
        "Your job is to verify whether the answers for an upcoming daily puzzle are true, complete, and accurate.\n"
        "IMPORTANT FACT-CHECKING RULES:\n"
        f"{spec['rules']}\n"
        f"{allowed_fields_hint}"
        f"{player_scope_hint}"
        f"{_FACT_CHECK_JSON_SCHEMA}"
    )
    user_prompt = (
        f"Game: {game_id} (Puzzle #{puzzle_num})\n"
        f"Question / Scope: {question}\n\n"
        f"Our Stored Puzzle Answers:\n{current_data_summary}\n\n"
        f"{spec['user_instruction']}"
    )
    return system_prompt, user_prompt


def cross_examine_fact_with_ai(
    game_id,
    puzzle_num,
    question,
    current_data_summary,
    health_tracker=None,
    rate_limiter=None,
    concurrency_semaphore=None,
):
    """
    General Proactive AI Verification with 2-Model Consensus and mode-specific prompts.
    """
    system_prompt, user_prompt = build_fact_check_prompts(
        game_id, puzzle_num, question, current_data_summary
    )

    res1 = call_ai_api(
        PRIMARY_AI_MODELS,
        system_prompt,
        user_prompt,
        health_tracker=health_tracker,
        rate_limiter=rate_limiter,
        concurrency_semaphore=concurrency_semaphore,
    )
    if res1.get("status") in ("skipped", "error"):
        return res1

    if res1.get("all_factual", True):
        return {
            "consensus": True,
            "all_factual": True,
            "primary_model": res1.get("model_used"),
            "notes": res1.get("notes", "All records confirmed factual."),
        }

    # Step 2: Discrepancy detected by Model 1! Trigger a distinct Model 2 for verification consensus
    primary_model = res1.get("model_used")
    primary_model_id = _normalize_ai_model_id(primary_model)
    distinct_consensus_models = _filter_distinct_consensus_models(primary_model)
    if not distinct_consensus_models:
        return {
            "status": "single_model_unconfirmed",
            "consensus": False,
            "confirmed_discrepancy": False,
            "all_factual": False,
            "primary_model": primary_model,
            "secondary_model": "Unavailable",
            "model1_discrepancies": res1.get("discrepancies", []),
            "suggested_corrections": res1.get("suggested_corrections", []),
            "review_confidence": "single_model_unconfirmed",
            "notes": (
                f"Model 1 ({primary_model}) flagged issues: {res1.get('discrepancies')}, "
                f"but no distinct Model 2 was available."
            ),
        }

    print(
        f"  🤖 Model 1 ({primary_model}) flagged an issue. Cross-checking with distinct Model 2..."
    )
    res2 = call_ai_api(
        distinct_consensus_models,
        system_prompt,
        user_prompt,
        health_tracker=health_tracker,
        rate_limiter=rate_limiter,
        concurrency_semaphore=concurrency_semaphore,
    )
    secondary_model = res2.get("model_used")
    secondary_model_id = _normalize_ai_model_id(secondary_model)
    if (
        res2.get("status") in ("skipped", "error")
        or not primary_model_id
        or not secondary_model_id
        or secondary_model_id == primary_model_id
    ):
        return {
            "status": "single_model_unconfirmed",
            "consensus": False,
            "confirmed_discrepancy": False,
            "all_factual": False,
            "primary_model": primary_model,
            "secondary_model": "Unavailable"
            if res2.get("status") in ("skipped", "error")
            else (secondary_model or "Unavailable"),
            "model1_discrepancies": res1.get("discrepancies", []),
            "suggested_corrections": res1.get("suggested_corrections", []),
            "review_confidence": "single_model_unconfirmed",
            "notes": (
                f"Model 1 ({primary_model}) flagged issues: {res1.get('discrepancies')}, "
                f"but no distinct Model 2 succeeded (single-model unconfirmed)."
            ),
        }

    model2_flagged = not res2.get("all_factual", True)
    if model2_flagged:
        return {
            "consensus": True,
            "all_factual": False,
            "confirmed_discrepancy": True,
            "primary_model": primary_model,
            "secondary_model": secondary_model,
            "model1_discrepancies": res1.get("discrepancies", []),
            "model2_discrepancies": res2.get("discrepancies", []),
            "suggested_corrections": res1.get("suggested_corrections", [])
            or res2.get("suggested_corrections", []),
            "notes": f"Both {primary_model} and {secondary_model} agree on discrepancy!",
        }
    else:
        return {
            "consensus": False,
            "all_factual": True,
            "confirmed_discrepancy": False,
            "primary_model": primary_model,
            "secondary_model": secondary_model,
            "notes": "Model 1 flagged an issue, but Model 2 rejected it as a false alarm. Maintained original puzzle.",
        }


def _pool_review_field_and_scope(game_id, step_num):
    """Returns (field_label, scope_label) for Puzzle Review rows on pool findings."""
    if game_id == "anyone_but":
        return f"answers (Table {step_num})", f"Table {step_num}"
    if game_id == "this_and_that":
        return "answer_names", "This & That pool"
    return f"valid_players (Step {step_num})", f"Step {step_num}"


def _build_unconfirmed_pool_corrections(
    game_id, step_num, criteria_desc, candidates, primary_model
):
    """Builds review-only suggested_corrections for unconfirmed single-model pool findings."""
    field_label, scope_label = _pool_review_field_and_scope(game_id, step_num)
    return [
        {
            "field": field_label,
            "current": f"Missing from {scope_label}",
            "correct": candidate,
            "reason": (
                f"[UNCONFIRMED 1/2 MODELS] Model 1 ({primary_model}) flagged missing qualifying "
                f"player for {scope_label} ({criteria_desc}); distinct Model 2 unavailable."
            ),
        }
        for candidate in candidates
        if candidate
    ]


def _default_player_catalog_lookup():
    """Lazily builds an alias-aware lookup from all_players.json when no lookup is passed."""
    try:
        catalog_path = os.path.join(PROJECT_ROOT, "all_players.json")
        if not os.path.exists(catalog_path):
            catalog_path = "all_players.json"
        if os.path.exists(catalog_path):
            return _build_player_catalog_lookup(load_json_cached(catalog_path))
    except Exception:
        pass
    return {}


def cross_examine_pool_with_ai(
    game_id,
    puzzle_num,
    step_num,
    criteria_desc,
    existing_players,
    health_tracker=None,
    rate_limiter=None,
    concurrency_semaphore=None,
    consensus_max_workers=3,
    max_candidates=8,
    catalog_lookup=None,
    batch_consensus=None,
):
    """
    Proactive Pool Verification for Player Chain, Passport FC, Anyone But, and This & That:
    1. Query Model 1: 'Which professional footballers played for [teams / club + nationality / criteria]?'
    2. Compare returned players against existing_players in database.
    3. If Model 1 suggests missing players:
       Query Model 2 with strict senior appearance verification (up to max_candidates).
    4. If Model 2 agrees with Model 1 -> return confirmed additions and any overflow_count.
    """
    system_prompt = (
        "You are an exhaustive senior football database researcher for Playmaker trivia.\n"
        "Your task is to identify ALL professional footballers who meet specific criteria.\n"
        "IMPORTANT RULES:\n"
        "1. Be EXHAUSTIVE: list every single prominent senior footballer who factually qualifies (do not stop at just 1 player if there are 2 or more).\n"
        "2. Use standard commonly-known football names (e.g., 'Alexis Sanchez' or 'Philippe Senderos', NEVER 4-word legal registration names like 'Alexis Alejandro Sánchez Sánchez').\n"
        "Answer ONLY in valid JSON matching this schema:\n"
        "{\n"
        '  "qualifying_players": ["Common Name 1", "Common Name 2", ...],\n'
        '  "confidence": 0.0 to 1.0,\n'
        '  "notes": "Brief explanation"\n'
        "}"
    )

    user_prompt = (
        f"Criteria: {criteria_desc}\n\n"
        f"List ALL prominent senior professional footballers who factually meet this exact criteria.\n"
        f"Search thoroughly across all eras and decades (1990s, 2000s, 2010s, 2020s) to ensure you do not miss any well-known player.\n"
        f"A player only qualifies if they made official senior competitive first-team appearances for EVERY specified club (or nationality requirement).\n"
        f"Do not guess or hallucinate. Return official common full names in JSON format."
    )

    res1 = call_ai_api(
        PRIMARY_AI_MODELS,
        system_prompt,
        user_prompt,
        health_tracker=health_tracker,
        rate_limiter=rate_limiter,
        concurrency_semaphore=concurrency_semaphore,
    )
    if res1.get("status") in ("skipped", "error"):
        return res1

    model1_players = res1.get("qualifying_players", [])
    if not isinstance(model1_players, list):
        return {"status": "error", "reason": "Invalid response structure from Model 1"}

    lookup = (
        catalog_lookup if isinstance(catalog_lookup, dict) else _default_player_catalog_lookup()
    )
    existing_norms = expand_player_aliases(existing_players, lookup)
    seen_candidate_norms = set(existing_norms)
    potential_missing = []
    for p in model1_players:
        if not p or not isinstance(p, str):
            continue
        norm_p = normalize_str(p)
        if not norm_p or norm_p in seen_candidate_norms:
            continue
        cand_aliases = expand_player_aliases([p], lookup)
        if cand_aliases & seen_candidate_norms:
            continue
        seen_candidate_norms.update(cand_aliases)
        potential_missing.append(p)

    if not potential_missing:
        return {
            "status": "complete",
            "confirmed_discrepancy": False,
            "missing_added": [],
            "suggested_corrections": [],
            "overflow_count": 0,
            "notes": f"All qualifying players identified by {res1.get('model_used')} already exist in pool.",
        }

    # Step 2: Double-check up to max_candidates missing players against a distinct Model 2
    candidate_cap = max(1, int(max_candidates or 8))
    candidates = potential_missing[:candidate_cap]
    overflow_count = max(0, len(potential_missing) - len(candidates))
    primary_model = res1.get("model_used")
    primary_model_id = _normalize_ai_model_id(primary_model)
    distinct_consensus_models = _filter_distinct_consensus_models(primary_model)
    if not distinct_consensus_models:
        unconfirmed_corrections = _build_unconfirmed_pool_corrections(
            game_id, step_num, criteria_desc, candidates, primary_model
        )
        return {
            "status": "single_model_unconfirmed",
            "consensus": False,
            "confirmed_discrepancy": False,
            "missing_added": [],
            "suggested_corrections": unconfirmed_corrections,
            "review_confidence": "single_model_unconfirmed",
            "overflow_count": overflow_count,
            "primary_model": primary_model,
            "secondary_model": "Unavailable",
            "notes": (
                f"Model 1 ({primary_model}) found {len(potential_missing)} potential missing player(s), "
                f"but no distinct Model 2 was available (0 players added)."
            ),
        }

    print(
        f"  🤖 Step {step_num}: Model 1 ({primary_model}) found {len(potential_missing)} potential missing player(s) "
        f"(verifying {len(candidates)}, overflow={overflow_count}): {candidates}. Cross-verifying with distinct Model 2..."
    )

    verify_sys = (
        "You are a strict football historian referee. "
        "Verify EVERY stated constraint in the criteria — including official competitive senior "
        "first-team club appearances, nationality, peak market value cutoffs, career goal thresholds, "
        "trophy or award criteria, and any excluded-player rule. "
        "Answer ONLY in valid JSON matching this format:\n"
        '{"verified": true/false, "reason": "1-sentence explanation"}'
    )

    def _verify_candidate(candidate):
        verify_prompt = (
            f"Player: {candidate}\n"
            f"Criteria: {criteria_desc}\n\n"
            f"Verify EVERY stated constraint in the criteria above for {candidate}: "
            f"official competitive senior first-team club appearances, nationality, "
            f"peak market value cutoff, career goal threshold, trophy or award criteria, "
            f"and any excluded-player rule.\n"
            f"Answer true ONLY if {candidate} factually satisfies ALL stated constraints in the criteria. "
            f"If they fail ANY constraint (never played a senior match for a required club, wrong nationality, "
            f"below peak market value or career goal threshold, did not win a required trophy or award, "
            f"or is the excluded player), answer false."
        )
        return call_ai_api(
            distinct_consensus_models,
            verify_sys,
            verify_prompt,
            health_tracker=health_tracker,
            rate_limiter=rate_limiter,
            concurrency_semaphore=concurrency_semaphore,
        )

    use_batch = (
        os.environ.get("GEMINI_BATCH_POOL_CONSENSUS", "").strip().lower() in ("1", "true", "yes")
        if batch_consensus is None
        else bool(batch_consensus)
    )
    if use_batch and len(candidates) > 1:
        batch_verify_sys = (
            "You are a strict football historian referee. "
            "Verify EVERY stated constraint in the criteria for EACH player — including official "
            "competitive senior first-team club appearances, nationality, peak market value cutoffs, "
            "career goal thresholds, trophy or award criteria, and any excluded-player rule. "
            "Answer ONLY in valid JSON matching this format:\n"
            '{"results": [{"player": "<exact name>", "verified": true/false, "reason": "1-sentence explanation"}]}'
        )
        candidates_block = "\n".join(f"- {c}" for c in candidates)
        batch_verify_prompt = (
            f"Criteria: {criteria_desc}\n\n"
            f"Candidates to verify independently:\n{candidates_block}\n\n"
            f"For EACH candidate, answer verified=true ONLY if they factually satisfy ALL stated "
            f"constraints in the criteria. Return one entry per candidate using their exact name."
        )
        batch_res = call_ai_api(
            distinct_consensus_models,
            batch_verify_sys,
            batch_verify_prompt,
            health_tracker=health_tracker,
            rate_limiter=rate_limiter,
            concurrency_semaphore=concurrency_semaphore,
        )
        if batch_res.get("status") in ("skipped", "error"):
            candidate_results = [(c, batch_res) for c in candidates]
        else:
            raw_entries = batch_res.get("results")
            by_norm = {}
            if isinstance(raw_entries, list):
                for entry in raw_entries:
                    if isinstance(entry, dict) and isinstance(entry.get("player"), str):
                        by_norm[normalize_str(entry["player"])] = entry
            batch_model_used = batch_res.get("model_used")
            candidate_results = []
            for c in candidates:
                matched = by_norm.get(normalize_str(c))
                if matched is not None and isinstance(matched.get("verified"), bool):
                    candidate_results.append(
                        (
                            c,
                            {
                                "verified": matched["verified"],
                                "reason": matched.get("reason") or "",
                                "model_used": batch_model_used,
                            },
                        )
                    )
                else:
                    candidate_results.append(
                        (
                            c,
                            {
                                "status": "error",
                                "reason": f"Missing batch verification entry for {c}",
                            },
                        )
                    )
    else:
        worker_count = max(1, min(int(consensus_max_workers or 1), len(candidates)))
        if worker_count == 1 or len(candidates) == 1:
            candidate_results = [(c, _verify_candidate(c)) for c in candidates]
        else:
            with concurrent.futures.ThreadPoolExecutor(max_workers=worker_count) as sub_executor:
                futures = [(c, sub_executor.submit(_verify_candidate, c)) for c in candidates]
                candidate_results = [(c, fut.result()) for c, fut in futures]

    confirmed_additions = []
    suggested_corrections = []
    field_label, scope_label = _pool_review_field_and_scope(game_id, step_num)
    distinct_responses = 0
    distinct_secondary_models = []
    for candidate, res2 in candidate_results:
        is_failed = res2.get("status") in ("skipped", "error")
        sec_model = res2.get("model_used")
        sec_model_id = _normalize_ai_model_id(sec_model)
        is_distinct = (
            not is_failed
            and bool(primary_model_id)
            and bool(sec_model_id)
            and sec_model_id != primary_model_id
        )
        if not is_distinct:
            reason = (
                res2.get("reason", "Distinct Model 2 unavailable")
                if is_failed
                else f"Model 2 ({sec_model}) matched Model 1 ({primary_model})"
            )
            print(f"    ⚠️  Unconfirmed (single model only): {candidate} ({reason})")
            continue
        distinct_responses += 1
        if sec_model and sec_model not in distinct_secondary_models:
            distinct_secondary_models.append(sec_model)
        if res2.get("verified") is True:
            confirmed_additions.append(candidate)
            m2_reason = (res2.get("reason") or "Confirmed senior appearances").strip()
            suggested_corrections.append(
                {
                    "field": field_label,
                    "current": f"Missing from {scope_label}",
                    "correct": candidate,
                    "reason": (
                        f"Confirmed missing qualifying player for {scope_label} "
                        f"({criteria_desc}) by {primary_model} & {sec_model}: {m2_reason}"
                    ),
                }
            )
            print(f"    ✓ Confirmed by distinct Model 2 ({sec_model}): {candidate}")
        else:
            print(
                f"    ✗ Rejected by Model 2 ({sec_model}): {candidate} ({res2.get('reason', 'Verification failed')})"
            )

    if distinct_responses == 0:
        unconfirmed_corrections = _build_unconfirmed_pool_corrections(
            game_id, step_num, criteria_desc, candidates, primary_model
        )
        return {
            "status": "single_model_unconfirmed",
            "consensus": False,
            "confirmed_discrepancy": False,
            "missing_added": [],
            "suggested_corrections": unconfirmed_corrections,
            "review_confidence": "single_model_unconfirmed",
            "overflow_count": overflow_count,
            "primary_model": primary_model,
            "secondary_model": "Unavailable",
            "notes": (
                f"Model 1 ({primary_model}) found {len(potential_missing)} potential missing player(s), "
                f"but no distinct Model 2 succeeded (single-model unconfirmed; 0 players added)."
            ),
        }

    return {
        "status": "success",
        "consensus": True,
        "confirmed_discrepancy": bool(confirmed_additions),
        "missing_added": confirmed_additions,
        "suggested_corrections": suggested_corrections,
        "overflow_count": overflow_count,
        "primary_model": primary_model,
        "secondary_model": distinct_secondary_models[0] if distinct_secondary_models else "",
        "notes": (
            f"Found {len(confirmed_additions)} missing qualifying player(s) confirmed by 2 distinct models."
            if confirmed_additions
            else "All Model 1 candidates were rejected by Model 2; 0 missing players confirmed."
        ),
    }


_ANYONE_BUT_REF_CACHE = None

_AB_CLUB_CLUB_RE = re.compile(r"^Played for BOTH (.+?) & (.+)$", re.I)
_AB_NAT_CLUB_RE = re.compile(r"^(.+?)\s+(?:players\s+)?who played for\s+(.+)$", re.I)
_AB_CLUB_VALUE_RE = re.compile(
    r"^Played for (.+?)\s*\(peak market value\s*[≥>=]+\s*€(\d+)M\)$", re.I
)
_AB_NAT_GOALS_RE = re.compile(r"^(.+?)\s+(?:players\s+)?with\s+(\d+)\+\s*career goals$", re.I)


def _get_anyone_but_ref_data(reload_cache=False):
    """Lazily load and cache ID-keyed Anyone But reference data for deterministic Tier 1 checks."""
    global _ANYONE_BUT_REF_CACHE
    if _ANYONE_BUT_REF_CACHE is not None and not reload_cache:
        return _ANYONE_BUT_REF_CACHE

    from build_anyone_but_datasets import (
        load_player_whitelist_with_lookups,
        load_career_goals,
    )
    from build_player_chain_datasets import clean_club_name

    players, by_id, by_norm_name_nat = load_player_whitelist_with_lookups()
    id_goals = load_career_goals(players, by_id=by_id, by_norm_name_nat=by_norm_name_nat)

    goals_by_nat = {}
    for rec in id_goals.values():
        nat = normalize_nationality(rec.get("nationality", ""))
        name = rec.get("name", "")
        g = int(rec.get("goals", 0) or 0)
        if nat and name and g > 0:
            goals_by_nat.setdefault(nat, []).append((name, g))

    hist_clubs_by_pid = {}
    legend_catalog_by_nat = {}
    hist_path = os.path.join(PROJECT_ROOT, "historical_careers.json")
    if os.path.exists(hist_path):
        for hname, hdata in load_json_cached(hist_path).items():
            if not isinstance(hdata, dict):
                continue
            hpid = normalize_entity_id(hdata.get("player_id"))
            if hpid is not None:
                pkey = str(hpid)
                hist_clubs_by_pid[pkey] = {
                    clean_club_name(c) or c for c in (hdata.get("clubs") or []) if c
                }
                pos = (hdata.get("position") or "").strip()
                if pos in ("Attack", "Midfield"):
                    id_rec = by_id.get(pkey) or {}
                    canon_nat = normalize_nationality(
                        id_rec.get("nationality") or hdata.get("nationality") or ""
                    )
                    canon_name = id_rec.get("name") or hname
                    if canon_nat:
                        legend_catalog_by_nat.setdefault(canon_nat, {})[pkey] = {
                            "player_id": pkey,
                            "name": canon_name,
                            "position": pos,
                            "source": "historical_careers",
                        }

    honours_path = os.path.join(PROJECT_ROOT, "data", "honours_registry.json")
    if os.path.exists(honours_path):
        hpayload = load_json_cached(honours_path)
        for honour in hpayload.get("honours", []) if isinstance(hpayload, dict) else []:
            if not isinstance(honour, dict) or honour.get("id") != "ballon_dor":
                continue
            for entry in honour.get("entries", []):
                if not isinstance(entry, dict):
                    continue
                bpid = normalize_entity_id(entry.get("player_id"))
                if bpid is None:
                    continue
                pkey = str(bpid)
                id_rec = by_id.get(pkey) or {}
                canon_nat = normalize_nationality(
                    id_rec.get("nationality") or entry.get("nationality") or ""
                )
                canon_name = id_rec.get("name") or entry.get("canonical_name") or ""
                if canon_nat and canon_name:
                    legend_catalog_by_nat.setdefault(canon_nat, {}).setdefault(
                        pkey,
                        {
                            "player_id": pkey,
                            "name": canon_name,
                            "position": id_rec.get("position") or "",
                            "source": "ballon_dor",
                        },
                    )

    historical_career_goals_by_pid = {}
    hist_goals_path = os.path.join(PROJECT_ROOT, "data", "historical_career_goals.json")
    if os.path.exists(hist_goals_path):
        hg_payload = load_json_cached(hist_goals_path)
        hg_players = hg_payload.get("players", {}) if isinstance(hg_payload, dict) else {}
        if isinstance(hg_players, dict):
            for pid_str, rec in hg_players.items():
                if not isinstance(rec, dict):
                    continue
                hpid = normalize_entity_id(rec.get("player_id", pid_str))
                if hpid is None or rec.get("career_goals") is None:
                    continue
                try:
                    historical_career_goals_by_pid[str(hpid)] = int(rec["career_goals"])
                except (TypeError, ValueError):
                    continue

    stats_clubs_by_pid = {}
    stats_mv_by_pid = {}
    stats_goals_by_pid = {}
    stats_path = os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json")
    if os.path.exists(stats_path):
        profiles = load_json_cached(stats_path).get("profiles", {})
        if isinstance(profiles, dict):
            for pid_str, prof in profiles.items():
                if not isinstance(prof, dict):
                    continue
                spid = normalize_entity_id(prof.get("player_id", pid_str))
                if spid is None:
                    continue
                pkey = str(spid)
                pmv = float(prof.get("peak_market_value") or 0.0)
                if pmv > stats_mv_by_pid.get(pkey, 0.0):
                    stats_mv_by_pid[pkey] = pmv
                sclubs = (prof.get("club") or {}).get("clubs") or []
                if sclubs:
                    stats_clubs_by_pid[pkey] = {clean_club_name(c) or c for c in sclubs if c}
                club_g = (prof.get("club") or {}).get("goals")
                total_g = (prof.get("overall") or {}).get("total_goals")
                if club_g is not None or total_g is not None:
                    stats_goals_by_pid[pkey] = max(int(club_g or 0), int(total_g or 0))

    csv_nat_goals = {}
    csv_path = os.path.join(PROJECT_ROOT, "daily_anyone_but_games.csv")
    if os.path.exists(csv_path):
        with open(csv_path, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                lbl = r.get("table_label", "")
                m_ng = _AB_NAT_GOALS_RE.match(lbl)
                if not m_ng:
                    continue
                nat = get_nation_from_demonym(m_ng.group(1).strip())
                thresh = int(m_ng.group(2))
                if not nat:
                    continue
                gday = int(r.get("game_day", 0) or 0)
                excl_norm = normalize_player_name(r.get("excluded_player", ""))
                ans_norm = {normalize_player_name(a) for a in json.loads(r.get("answers", "[]"))}
                csv_nat_goals.setdefault(nat, []).append(
                    {
                        "game_day": gday,
                        "table_number": int(r.get("table_number", 0) or 0),
                        "excluded_norm": excl_norm,
                        "threshold": thresh,
                        "answers_norm": ans_norm,
                        "label": lbl,
                    }
                )

    tracked_csv_mv_by_pid = load_tracked_csv_peak_market_values(root_dir=PROJECT_ROOT)

    _ANYONE_BUT_REF_CACHE = {
        "players": players,
        "by_id": by_id,
        "by_norm_name_nat": by_norm_name_nat,
        "id_goals": id_goals,
        "goals_by_nat": goals_by_nat,
        "csv_nat_goals": csv_nat_goals,
        "hist_clubs_by_pid": hist_clubs_by_pid,
        "stats_clubs_by_pid": stats_clubs_by_pid,
        "stats_mv_by_pid": stats_mv_by_pid,
        "tracked_csv_mv_by_pid": tracked_csv_mv_by_pid,
        "legend_catalog_by_nat": legend_catalog_by_nat,
        "historical_career_goals_by_pid": historical_career_goals_by_pid,
        "stats_goals_by_pid": stats_goals_by_pid,
    }
    return _ANYONE_BUT_REF_CACHE


def _get_anyone_but_career_db():
    """Lazily load merged career DB (including post-cutoff delta clubs) when verifying nat_club homonyms."""
    cache_path = os.path.join(PROJECT_ROOT, ".player_career_db.pkl")
    if os.path.exists(cache_path):
        _, _, club_to_entities, entity_name, _ = load_merged_career_db_cached(
            base_dir=PROJECT_ROOT, pkl_path=cache_path
        )
        return (club_to_entities, entity_name)
    return ({}, {})


def _get_anyone_but_entity_clubs_map():
    """Lazily load entity_clubs from the shared three-source career club index."""
    return load_cached_career_club_index(PROJECT_ROOT)["entity_to_clubs"]


def _get_anyone_but_club_to_entities_map():
    """Lazily load club_to_entities from the shared three-source career club index."""
    return load_cached_career_club_index(PROJECT_ROOT)["club_to_entities"]


def _get_anyone_but_pid_clubs(pid_key, ref_data):
    """Return all verified canonical clubs for a specific player_id across career DB, historical_careers, and stats summary."""
    entity_clubs = ref_data.get("entity_clubs") if ref_data is not None else None
    if entity_clubs is None:
        entity_clubs = _get_anyone_but_entity_clubs_map()
        if isinstance(ref_data, dict):
            ref_data["entity_clubs"] = entity_clubs
    raw_clubs = set()
    if pid_key in entity_clubs:
        raw_clubs.update(entity_clubs[pid_key])
    try:
        int_pid = int(pid_key)
        if int_pid in entity_clubs:
            raw_clubs.update(entity_clubs[int_pid])
    except (ValueError, TypeError):
        pass
    raw_clubs.update(ref_data.get("hist_clubs_by_pid", {}).get(pid_key, ()))
    raw_clubs.update(ref_data.get("stats_clubs_by_pid", {}).get(pid_key, ()))
    clubs = set()
    for c in raw_clubs:
        if not c:
            continue
        clubs.add(c)
        cleaned = clean_club_name(c)
        if cleaned:
            clubs.add(cleaned)
    return clubs


def _get_anyone_but_pid_peak_mv(pid_key, ref_data):
    """Return verified peak market value / tracked-CSV floor in EUR for a specific player_id (never catalog fame weights)."""
    stats_mv = float(ref_data.get("stats_mv_by_pid", {}).get(pid_key, 0.0) or 0.0)
    if stats_mv > 0.0:
        return stats_mv
    cat_pmv = float(ref_data.get("by_id", {}).get(pid_key, {}).get("peak_market_value") or 0.0)
    csv_mv = float(ref_data.get("tracked_csv_mv_by_pid", {}).get(pid_key, 0.0) or 0.0)
    return max(cat_pmv, csv_mv)


def _expected_nat_goals_pool(ref_data, canon_nat, thresh, excluded_player):
    """Return dict[normalized_name -> canonical_name] for the complete ID-verified nat_goals pool."""
    excl_norm = normalize_player_name(excluded_player)
    raw = [
        name
        for name, g in ref_data["goals_by_nat"].get(canon_nat, [])
        if g >= thresh and normalize_player_name(name) != excl_norm
    ]
    deduped = dedupe_canonical_names(raw)
    return {normalize_player_name(n): n for n in deduped}


def _verify_nat_club_answer_nationality(answer_name, req_nat, club_raw, ref_data, answer_pid=None):
    """
    Verify that `answer_name` (and `answer_pid` when provided) matches `req_nat` and `club_raw`
    in all_players.json and canonical career metadata for `nat_club` tables.
    Returns (is_valid, reason).
    """
    players = ref_data["players"]
    by_id = ref_data["by_id"]
    by_norm_name_nat = ref_data["by_norm_name_nat"]

    if answer_pid is not None and str(answer_pid).strip() != "":
        norm_pid = normalize_entity_id(answer_pid)
        if norm_pid is None:
            return False, f"invalid player_id={answer_pid!r}"
        pid_key = str(norm_pid)
        id_rec = by_id.get(pid_key)
        if id_rec is None:
            return False, f"player_id={pid_key} not found in all_players.json"
        actual_nat = normalize_nationality(id_rec.get("nationality", ""))
        if actual_nat != req_nat:
            return (
                False,
                f"player_id={pid_key} has nationality '{actual_nat or 'Unknown'}', expected '{req_nat}'",
            )
        from build_player_chain_datasets import clean_club_name

        canon_club = clean_club_name(club_raw) or club_raw
        pid_clubs = _get_anyone_but_pid_clubs(pid_key, ref_data)
        if canon_club not in pid_clubs:
            return False, f"player_id={pid_key} is not club-verified for '{canon_club}'"
        return True, ""

    clean_a = re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff]", "", str(answer_name or "")).strip()
    norm_a = normalize_search_text(clean_a)

    # 1. Exact canonical match in all_players.json
    canon_rec = players.get(clean_a)
    if canon_rec is not None and canon_rec.get("nationality") == req_nat:
        return True, ""

    # 2. Check if a (norm_name, req_nat) record exists in all_players.json
    homonym_rec = by_norm_name_nat.get((norm_a, req_nat))
    if homonym_rec is None:
        canon_nat = canon_rec.get("nationality", "Unknown") if canon_rec else "Unknown"
        return False, f"canonical nationality is '{canon_nat}', expected '{req_nat}'"

    # If the canonical record wasn't found by exact string (e.g. diacritic/invisible alias like Nemanja Vidić)
    if canon_rec is None:
        return True, ""

    # Canonical player has a DIFFERENT nationality (potential wrong-nationality homonym like Robinho/Danilo/Simão).
    # Only allow if a player_id with `req_nat` actually played for `club_raw` in the career database.
    from build_player_chain_datasets import clean_club_name

    canon_club = clean_club_name(club_raw) or club_raw
    club_to_entities, entity_name = _get_anyone_but_career_db()
    for eid in club_to_entities.get(canon_club, set()):
        ename = entity_name.get(eid, "")
        if normalize_search_text(ename) != norm_a:
            continue
        id_rec = by_id.get(str(eid))
        if id_rec and id_rec.get("nationality") == req_nat:
            return True, ""

    return False, (
        f"wrong-nationality homonym (canonical nationality is '{canon_rec.get('nationality', 'Unknown')}', "
        f"no '{req_nat}' player_id verified for '{canon_club}')"
    )


class PuzzleVerifier:
    _BASE_CATALOG_CACHE_ATTRS = frozenset(
        {"player_ids_in_all", "players_by_id", "_shard_player_ids"}
    )
    _LEGEND_CATALOG_CACHE_ATTRS = frozenset({"_legend_crosswalk_cache", "canonical_nationalities"})
    _ALL_CATALOG_CACHE_ATTRS = _BASE_CATALOG_CACHE_ATTRS | _LEGEND_CATALOG_CACHE_ATTRS

    def _invalidate_catalog_caches(self, attr_name):
        d = self.__dict__
        if attr_name in self._BASE_CATALOG_CACHE_ATTRS:
            cache = d.get("_verified_player_id_cache")
            if cache:
                cache.clear()
            norms_cache = d.get("_accepted_norms_by_pid_cache")
            if norms_cache:
                norms_cache.clear()
        elif attr_name in self._LEGEND_CATALOG_CACHE_ATTRS:
            cache = d.get("_verified_player_id_cache")
            if cache:
                d["_verified_player_id_cache"] = {k for k in cache if not k[0]}
            if attr_name == "canonical_nationalities":
                if "_normalized_canonical_nationalities" in d:
                    d["_normalized_canonical_nationalities"] = None
                    d["_normalized_canonical_nationalities_state"] = None
            elif attr_name == "_legend_crosswalk_cache":
                if "_legend_crosswalk_pids" in d:
                    d["_legend_crosswalk_pids"] = None
                    d["_legend_by_norm_name"] = None
                    d["_legend_crosswalk_index_state"] = None

    def __setattr__(self, name, value):
        object.__setattr__(self, name, value)
        if name in self._ALL_CATALOG_CACHE_ATTRS:
            self._invalidate_catalog_caches(name)

    def __delattr__(self, name):
        object.__delattr__(self, name)
        if name in self._ALL_CATALOG_CACHE_ATTRS:
            self._invalidate_catalog_caches(name)

    def __init__(
        self,
        fix_mode=False,
        dry_run=False,
        check_pool_parity=True,
        strict_league_data=False,
        override_ledger_path=None,
    ):
        self.fix_mode = fix_mode
        self.dry_run = dry_run
        self.check_pool_parity = check_pool_parity
        self.strict_league_data = strict_league_data
        self._override_ledger_path = override_ledger_path
        self._override_ledger_index = None
        self.all_clubs, self.all_players, self.club_set, self.player_set = load_master_entities()
        self._shard_player_ids = None

        clubs_path = (
            os.path.realpath("all_clubs.json") if os.path.exists("all_clubs.json") else None
        )
        if clubs_path is not None and _matches_cached_sequence(
            self.all_clubs, load_json_cached(clubs_path)
        ):
            club_indexes = load_cached_verifier_club_indexes(
                clubs_path, builder=_build_verifier_club_index_bundle_from_path
            )
        else:
            club_indexes = _build_verifier_club_index_bundle(self.all_clubs)

        players_path = (
            os.path.realpath("all_players.json") if os.path.exists("all_players.json") else None
        )
        if players_path is not None and _matches_cached_sequence(
            self.all_players, load_raw_all_players(players_path)
        ):
            player_indexes = load_cached_verifier_player_indexes(players_path)
            self._cached_players_path = players_path
        else:
            player_indexes = build_verifier_player_indexes(self.all_players)
            self._cached_players_path = None

        self.primary_clubs_by_name = club_indexes["primary_clubs_by_name"]
        self.primary_clubs_by_canon = club_indexes["primary_clubs_by_canon"]
        self.primary_clubs_by_norm = club_indexes["primary_clubs_by_norm"]
        self.primary_clubs_by_alias_norm = club_indexes["primary_clubs_by_alias_norm"]
        self.club_primary_names = club_indexes["club_primary_names"]
        self._club_indexes_bundle = club_indexes
        self._club_indexes_list_ref = self.all_clubs
        self._club_indexes_all_clubs_len = len(self.all_clubs)

        self.player_ids_in_all = player_indexes["player_ids_in_all"]
        self._player_ids = player_indexes["_player_ids"]
        self.players_by_id = player_indexes["players_by_id"]
        self.nationality_set = player_indexes["nationality_set"]
        self._player_nationalities_by_norm = player_indexes["_player_nationalities_by_norm"]
        self.player_exact_names = player_indexes["player_exact_names"]
        self.player_exact_nationalities = player_indexes["player_exact_nationalities"]
        self.player_set = player_indexes["player_set"]
        self._pid_to_nationality = player_indexes["pid_to_nationality"]
        self._homonyms_by_norm_nat = player_indexes["homonyms_by_norm_nat"]
        self.raw_nationalities = player_indexes["raw_nationalities"]
        self._player_indexes_list_ref = self.all_players
        self._player_indexes_all_players_len = len(self.all_players)

        self._played_with_pair_clubs = None
        self._played_with_pair_counts = None
        self.canonical_nationalities = get_canonical_nationalities()
        self._init_instance_caches()
        self.issues = []
        self.fixes = []
        self.ai_checks = []
        self.skipped_league_checks = []
        self._tat_engine = None
        self._player_resolver_cache = None
        self._player_resolver_list_ref = None
        self._player_resolver_len = None
        self._transfer_cutoff_date = self._load_transfer_cutoff_date()
        self._cross_csv_transfer_clubs_checked = False
        self._all_transfer_csv_days_checked = False
        self._top_scorers_seen_high_totals = {}

        if self.fix_mode and not self.dry_run:
            self.all_clubs = list(self.all_clubs)
            self.all_players = list(self.all_players)
            self._player_indexes_list_ref = self.all_players
            self._player_indexes_all_players_len = len(self.all_players)
            self.club_set = set(self.club_set)
            self.player_set = set(self.player_set)
            self._selectable_club_norms = set(club_indexes["_selectable_club_norms"])
            self._selectable_club_canons = set(club_indexes["_selectable_club_canons"])
        else:
            self._selectable_club_norms = club_indexes["_selectable_club_norms"]
            self._selectable_club_canons = club_indexes["_selectable_club_canons"]

    def _is_approved_override(self, game_id, puzzle_num, target_slot, player_name):
        """Return True iff the exact (gameId, puzzleNum, target_slot, normalized_player_name) is in the committed override ledger."""
        if self._override_ledger_index is None:
            self._override_ledger_index = load_approved_override_index(
                ledger_path=self._override_ledger_path
            )
        if not self._override_ledger_index:
            return False
        try:
            pnum_int = int(puzzle_num)
        except (TypeError, ValueError):
            return False
        norm_name = _normalize_override_ledger_name(player_name)
        if not norm_name:
            return False
        return (
            str(game_id).strip(),
            pnum_int,
            str(target_slot).strip(),
            norm_name,
        ) in self._override_ledger_index

    def _rebuild_selectable_club_index(self):
        """Precompute normalized and FootyUI.canonicalClub keys for selectable club names in all_clubs.json."""
        self._selectable_club_norms = set()
        self._selectable_club_canons = set()
        for c in self.all_clubs:
            cname = c.get("name", "") if isinstance(c, dict) else (c if isinstance(c, str) else "")
            if not cname:
                continue
            norm = footy_normalize_club_str(cname)
            if norm:
                self._selectable_club_norms.add(norm)
                canon = footy_canonical_club(norm)
                if canon:
                    self._selectable_club_canons.add(canon)

    def is_selectable_club_match(self, club_name):
        """
        Verify whether `club_name` can be matched on the frontend by selecting a club
        from all_clubs.json (mirrors transfer_destination_template.html calling
        FootyUI.isClubMatch(matched.name, targetClub)).
        """
        if not club_name:
            return False
        norm = footy_normalize_club_str(club_name)
        if not norm:
            return False
        if norm in self._selectable_club_norms:
            return True
        canon = footy_canonical_club(norm)
        if canon and canon in self._selectable_club_canons:
            return True
        return False

    def _get_tat_engine(self):
        """Lazily initialize ThisAndThatEngine for Tier 1 pool-parity checks."""
        if self._tat_engine is None:
            if not (
                os.path.exists(".player_career_db.pkl")
                and os.path.exists("all_players.json")
                and os.path.exists(os.path.join("data", "honours_registry.json"))
            ):
                return None
            from build_this_and_that_datasets import ThisAndThatEngine

            self._tat_engine = ThisAndThatEngine()
        return self._tat_engine

    def _compute_expected_this_and_that_pool(self, st_a, st_b, puzzle_num=None):
        """Compute full expected intersection pool for recognized This & That statements.
        Returns dict {name: mv} or None if statements are not recognized deterministic templates."""
        from build_this_and_that_datasets import LEAGUES

        def _parse_stmt(stmt):
            if stmt.startswith("Played for "):
                return ("club", stmt[len("Played for ") :].strip())
            if stmt.startswith("Represented ") and stmt.endswith(" internationally"):
                return ("nation", stmt[len("Represented ") : -len(" internationally")].strip())
            for lid, linfo in LEAGUES.items():
                if stmt == linfo["en"]:
                    return ("league", lid)
            if stmt.startswith("Won the "):
                engine = self._get_tat_engine()
                if engine is not None:
                    for h in engine.honours:
                        if stmt == h["en"]:
                            return ("trophy", h["id"])
            return (None, None)

        kind_a, val_a = _parse_stmt(st_a)
        kind_b, val_b = _parse_stmt(st_b)
        if not kind_a or not kind_b:
            return None

        engine = self._get_tat_engine()
        if engine is None:
            return None

        # Ensure referenced clubs actually exist in career DB (skip synthetic test mocks)
        if kind_a == "club" and val_a not in engine.club_to_entities:
            return None
        if kind_b == "club" and val_b not in engine.club_to_entities:
            return None

        if kind_a == "club" and kind_b == "club":
            return engine.get_club_club_members(val_a, val_b)

        by_kind = {kind_a: val_a, kind_b: val_b}
        if "club" in by_kind and "nation" in by_kind:
            return engine.get_nation_members(by_kind["club"], by_kind["nation"])
        if "club" in by_kind and "trophy" in by_kind:
            return engine.get_trophy_club_members(by_kind["trophy"], by_kind["club"])
        if "club" in by_kind and "league" in by_kind:
            league_id = by_kind["league"]
            league_cfg = LEAGUES.get(league_id, {})
            bad_homonym_keys = sorted(
                set(league_cfg.get("clubs", [])) & {"Al-Ahli", "Al-Ittihad", "Miami"}
            )
            if bad_homonym_keys:
                self.log_issue(
                    "this_and_that",
                    puzzle_num if puzzle_num is not None else 0,
                    "ERROR",
                    f"Ambiguous bare homonym club key(s) {bad_homonym_keys} configured in "
                    f"LEAGUES['{league_id}']['clubs']; use Transfermarkt-disambiguated club names",
                    "league",
                    league_id,
                )
                return None
            comp_ids = league_cfg.get("comp_ids", [])
            league_index_pids = getattr(engine, "league_index_pids", None)
            has_index_pids = isinstance(league_index_pids, dict) and any(
                bool(league_index_pids.get(cid)) for cid in comp_ids
            )
            if (
                not league_cfg.get("roster_complete")
                and not engine.pid_leagues
                and not has_index_pids
            ):
                severity = "ERROR" if self.strict_league_data else "WARNING"
                self.skipped_league_checks.append((puzzle_num, league_id, st_a, st_b))
                self.log_issue(
                    "this_and_that",
                    puzzle_num if puzzle_num is not None else 0,
                    severity,
                    f"Skipped league pool-parity check for '{st_a}' AND '{st_b}' (league='{league_id}'): "
                    f"appearances.csv missing and league_membership_index.json has no data",
                )
                return None
            return engine.get_league_members(by_kind["club"], league_id)
        return None

    def log_issue(self, game_id, puzzle_num, severity, message, entity_type=None, entity_val=None):
        issue = {
            "game_id": game_id,
            "puzzle_num": puzzle_num,
            "severity": severity,
            "message": message,
            "entity_type": entity_type,
            "entity_val": entity_val,
        }
        self.issues.append(issue)
        return issue

    def log_fix(self, game_id, puzzle_num, action, detail):
        fix = {"game_id": game_id, "puzzle_num": puzzle_num, "action": action, "detail": detail}
        self.fixes.append(fix)
        return fix

    def ensure_club_exists(self, club_name, game_id, puzzle_num):
        if not club_name:
            return
        norm = normalize_str(club_name)
        if (
            norm in self.nationality_set
            or normalize_str(canonicalize_country(club_name)) in self.nationality_set
        ):
            return
        from scripts.alias_utils import canonicalize_club_key

        ckey = canonicalize_club_key(club_name)
        if norm not in self.club_set and (not ckey or ckey not in self.club_set):
            self.log_issue(
                game_id,
                puzzle_num,
                "ERROR",
                f"Club '{club_name}' missing from all_clubs.json",
                "club",
                club_name,
            )
            if self.fix_mode and not self.dry_run:
                self.all_clubs.append(club_name)
                self.club_set.add(norm)
                if ckey:
                    self.club_set.add(ckey)
                self._rebuild_selectable_club_index()
                self.log_fix(
                    game_id, puzzle_num, "add_club", f"Added '{club_name}' to all_clubs.json"
                )

    def _get_shard_player_ids(self):
        """Lazily load all unpacked player_ids from exported games/catalog/players/*.json shards."""
        if self._shard_player_ids is not None:
            return self._shard_player_ids
        shard_dir = os.path.join(PROJECT_ROOT, "games", "catalog", "players")
        self._shard_player_ids = load_cached_shard_player_ids(shard_dir)
        return self._shard_player_ids

    def _get_legend_crosswalk(self):
        """Lazily load historical_careers.json legend crosswalk and career clubs."""
        if hasattr(self, "_legend_crosswalk_cache"):
            return self._legend_crosswalk_cache
        hist_path = os.path.join(PROJECT_ROOT, "historical_careers.json")
        data = {}
        if os.path.exists(hist_path):
            try:
                data = load_json_cached(hist_path)
            except Exception:
                data = {}
        self._legend_crosswalk_cache = data
        return data

    def _init_instance_caches(self):
        """Initialize instance-scoped memoization and lazy index containers."""
        self._verified_player_id_cache = set()
        self._accepted_norms_by_pid_cache = {}
        self._normalized_player_name_cache = {}
        self._verified_player_exists_cache = set()
        self._verified_player_exists_state = None
        self._legend_crosswalk_pids = None
        self._legend_by_norm_name = None
        self._legend_crosswalk_index_state = None
        self._normalized_canonical_nationalities = None
        self._normalized_canonical_nationalities_state = None
        self._career_db_norm_name_to_eids = None
        self._career_db_norm_name_to_eids_state = None
        self._pid_clubs_cache = {}

    def _get_legend_crosswalk_indexes(self):
        """Lazily build and cache crosswalk PID set and normalized legend name map on this instance."""
        if "_legend_crosswalk_pids" not in self.__dict__:
            self._init_instance_caches()
        hc = self._get_legend_crosswalk()
        hc_state = (id(hc), len(hc))
        if (
            self._legend_crosswalk_pids is not None
            and self._legend_by_norm_name is not None
            and self._legend_crosswalk_index_state == hc_state
        ):
            return hc, self._legend_crosswalk_pids, self._legend_by_norm_name
        crosswalk_pids = frozenset(
            str(normalize_entity_id(v.get("player_id")))
            for v in hc.values()
            if isinstance(v, dict) and v.get("player_id") is not None
        )
        legend_by_norm_name = {}
        for hname, hdata in hc.items():
            norm_hname = normalize_search_text(hname)
            if norm_hname not in legend_by_norm_name:
                legend_by_norm_name[norm_hname] = hdata
        self._legend_crosswalk_pids = crosswalk_pids
        self._legend_by_norm_name = legend_by_norm_name
        self._legend_crosswalk_index_state = hc_state
        return hc, crosswalk_pids, legend_by_norm_name

    def _get_normalized_canonical_nationalities(self):
        """Lazily build and cache normalized canonical nationality tokens on this instance."""
        if "_normalized_canonical_nationalities" not in self.__dict__:
            self._init_instance_caches()
        cn = self.canonical_nationalities
        cn_state = (id(cn), len(cn))
        if (
            self._normalized_canonical_nationalities is not None
            and self._normalized_canonical_nationalities_state == cn_state
        ):
            return self._normalized_canonical_nationalities
        norm_cn = frozenset(normalize_search_text(n) for n in cn)
        self._normalized_canonical_nationalities = norm_cn
        self._normalized_canonical_nationalities_state = cn_state
        return norm_cn

    def _get_career_db_entities(self):
        """Lazily load (club_to_entities, entity_name, entity_clubs) from merged career DB."""
        if hasattr(self, "_career_db_entities_cache"):
            return self._career_db_entities_cache
        pkl_path = os.path.join(PROJECT_ROOT, ".player_career_db.pkl")
        result = ({}, {}, {})
        if os.path.exists(pkl_path):
            try:
                _pc, _pm, c2e, ename, eclubs = load_merged_career_db_cached(
                    base_dir=PROJECT_ROOT, pkl_path=pkl_path
                )
                result = (c2e, ename, eclubs)
            except Exception:
                result = ({}, {}, {})
        self._career_db_entities_cache = result
        return result

    def _get_career_db_norm_name_to_eids(self):
        """Lazily build and cache norm_name -> frozenset[eid] from career DB entity names."""
        if "_career_db_norm_name_to_eids" not in self.__dict__:
            self._init_instance_caches()
        _c2e, ename, _eclubs = self._get_career_db_entities()
        ename_state = (id(ename), len(ename))
        if (
            self._career_db_norm_name_to_eids is not None
            and self._career_db_norm_name_to_eids_state == ename_state
        ):
            return self._career_db_norm_name_to_eids
        by_norm = {}
        for eid, raw_name in ename.items():
            norm_name = normalize_search_text(raw_name or "")
            by_norm.setdefault(norm_name, []).append(eid)
        norm_name_to_eids = {k: frozenset(v) for k, v in by_norm.items()}
        self._career_db_norm_name_to_eids = norm_name_to_eids
        self._career_db_norm_name_to_eids_state = ename_state
        return norm_name_to_eids

    def _get_catalog_accepted_norms(self, pid_key, catalog_rec):
        """Lazily build and cache accepted normalized names/aliases for a catalog record."""
        if "_accepted_norms_by_pid_cache" not in self.__dict__:
            self._init_instance_caches()
        use_cache = not getattr(self, "fix_mode", False)
        if use_cache:
            cached = self._accepted_norms_by_pid_cache.get(pid_key)
            if cached is not None and cached[0] is catalog_rec:
                return cached[1]
        catalog_name = catalog_rec.get("Name") or ""
        catalog_aliases = catalog_rec.get("Aliases") or catalog_rec.get("aliases") or []
        accepted = {normalize_search_text(catalog_name)}
        for alias in catalog_aliases:
            norm_alias = normalize_search_text(alias)
            if norm_alias:
                accepted.add(norm_alias)
        accepted_frozen = frozenset(accepted)
        if use_cache:
            self._accepted_norms_by_pid_cache[pid_key] = (catalog_rec, accepted_frozen)
        return accepted_frozen

    def _normalize_player_name_cached(self, player_name):
        """Normalize a player name with instance-scoped memoization."""
        cache = self.__dict__.get("_normalized_player_name_cache")
        if cache is None:
            self._init_instance_caches()
            cache = self._normalized_player_name_cache
        norm = cache.get(player_name)
        if norm is None:
            norm = normalize_str(player_name)
            cache[player_name] = norm
        return norm

    def _get_pid_clubs_cached(self, pid_key, ref_data):
        """Instance-scoped memoization for _get_anyone_but_pid_clubs."""
        if getattr(self, "fix_mode", False):
            return _get_anyone_but_pid_clubs(pid_key, ref_data)
        cache = self.__dict__.get("_pid_clubs_cache")
        if cache is None:
            self._init_instance_caches()
            cache = self._pid_clubs_cache
        cache_key = (id(ref_data), pid_key)
        clubs = cache.get(cache_key)
        if clubs is None:
            clubs = _get_anyone_but_pid_clubs(pid_key, ref_data)
            cache[cache_key] = clubs
        return clubs

    def verify_player_id_in_catalog(
        self, player_id, player_name, game_id, puzzle_num, check_legend_hijack=None
    ):
        """
        Tier-1 check: verify that a CSV player_id is non-empty, positive (if numeric),
        exists in both all_players.json and exported games/catalog/players/*.json shards,
        and does not bind a verified retired legend to a hijacked/zero-overlap numeric ID.
        """
        check_legend_hijack_bool = (
            game_id == "anyone_but" if check_legend_hijack is None else bool(check_legend_hijack)
        )
        d = self.__dict__
        use_cache = not d.get("fix_mode", False)
        cache = None
        raw_cacheable = False
        if use_cache:
            cache = d.get("_verified_player_id_cache")
            if cache is None:
                self._init_instance_caches()
                cache = d["_verified_player_id_cache"]
            pid_type = type(player_id)
            if (pid_type is int or pid_type is str) and (
                type(player_name) is str or player_name is None
            ):
                raw_cacheable = True
                if (check_legend_hijack_bool, player_id, player_name) in cache:
                    return True

        norm_pid = normalize_entity_id(player_id)
        if norm_pid is None or (isinstance(norm_pid, int) and norm_pid <= 0):
            self.log_issue(
                game_id,
                puzzle_num,
                "ERROR",
                f"Missing or invalid player_id ({player_id!r}) for '{player_name}'",
                "player",
                player_name,
            )
            return False

        pid_key = str(norm_pid)
        cache_key = (check_legend_hijack_bool, pid_key, player_name)
        if use_cache and cache_key in cache:
            if raw_cacheable:
                cache.add((check_legend_hijack_bool, player_id, player_name))
            return True

        ok = True
        if pid_key not in self.player_ids_in_all:
            self.log_issue(
                game_id,
                puzzle_num,
                "ERROR",
                f"Player '{player_name}' (player_id={pid_key}) missing from all_players.json",
                "player",
                player_name,
            )
            ok = False

        shard_ids = self._get_shard_player_ids()
        if shard_ids and pid_key not in shard_ids:
            self.log_issue(
                game_id,
                puzzle_num,
                "ERROR",
                f"Player '{player_name}' (player_id={pid_key}) missing from exported games/catalog/players/*.json shards",
                "player",
                player_name,
            )
            ok = False

        # Tier-1 hijacked legend ID / zero-overlap check (Anyone But resolves
        # excluded_player_id from legend/career data, whereas transfer_destination,
        # top_scorers, played_with, and teammates use raw Transfermarkt match/transfer
        # player_ids where same-name modern players like Luis Suárez 424784, Aílton
        # 32860, or Ronaldo 866670 are legitimate distinct entities).
        if check_legend_hijack_bool and player_name and is_numeric_entity_id(norm_pid):
            hc, all_crosswalk_pids, legend_by_norm_name = self._get_legend_crosswalk_indexes()
            if pid_key not in all_crosswalk_pids:
                legend_entry = hc.get(player_name)
                if legend_entry is None:
                    norm_pname = normalize_search_text(player_name)
                    legend_entry = legend_by_norm_name.get(norm_pname)
                if legend_entry:
                    expected_pid = normalize_entity_id(legend_entry.get("player_id"))
                    legend_clubs = {
                        normalize_search_text(c)
                        for c in (legend_entry.get("clubs") or [])
                        if normalize_search_text(c)
                    }
                    if expected_pid is not None and str(expected_pid) != pid_key:
                        _c2e, _ename, eclubs = self._get_career_db_entities()
                        ent_clubs = {
                            normalize_search_text(c)
                            for c in (eclubs.get(int(norm_pid), set()) or set())
                            if normalize_search_text(c)
                        }
                        # Exclude country tokens when checking senior club overlap
                        ent_senior = ent_clubs - self._get_normalized_canonical_nationalities()
                        overlap = len(legend_clubs & ent_senior)
                        if legend_clubs and (not ent_senior or overlap == 0):
                            self.log_issue(
                                game_id,
                                puzzle_num,
                                "ERROR",
                                f"Hijacked legend player_id={pid_key} for '{player_name}': "
                                f"zero senior club overlap with historical career (expected player_id={expected_pid})",
                                "player",
                                player_name,
                            )
                            ok = False

        catalog_rec = self.players_by_id.get(pid_key)
        norm_csv_name = normalize_search_text(player_name) if player_name else ""
        if catalog_rec and norm_csv_name:
            accepted_norms = self._get_catalog_accepted_norms(pid_key, catalog_rec)
            if norm_csv_name not in accepted_norms:
                catalog_name = catalog_rec.get("Name") or ""
                catalog_aliases = catalog_rec.get("Aliases") or catalog_rec.get("aliases") or []
                self.log_issue(
                    game_id,
                    puzzle_num,
                    "ERROR",
                    f"Player '{player_name}' (player_id={pid_key}) does not match catalog Name '{catalog_name}' or Aliases {catalog_aliases!r}",
                    "player",
                    player_name,
                )
                ok = False

        if ok and use_cache:
            # Re-read cache in case lazy loaders (_get_shard_player_ids / _get_legend_crosswalk)
            # triggered write-invalidation and replaced the set object.
            cache = d["_verified_player_id_cache"]
            cache.add(cache_key)
            if raw_cacheable:
                cache.add((check_legend_hijack_bool, player_id, player_name))
        return ok

    def ensure_player_exists(
        self,
        player_name,
        game_id,
        puzzle_num,
        nationality="",
        position="Player",
        market_value=10000000,
    ):
        if not player_name:
            return
        if "_verified_player_exists_cache" not in self.__dict__:
            self._init_instance_caches()
        use_cache = not getattr(self, "fix_mode", False)
        if use_cache:
            ps_state = (id(self.player_set), len(self.player_set))
            if self._verified_player_exists_state != ps_state:
                self._verified_player_exists_cache.clear()
                self._verified_player_exists_state = ps_state
            elif player_name in self._verified_player_exists_cache:
                return
        norm = self._normalize_player_name_cached(player_name)
        if norm not in self.player_set:
            self.log_issue(
                game_id,
                puzzle_num,
                "ERROR",
                f"Player '{player_name}' missing from all_players.json",
                "player",
                player_name,
            )
        elif use_cache:
            self._verified_player_exists_cache.add(player_name)

    def audit_master_entities(self):
        """
        Deterministic Tier 1 audit of master entity catalogs (all_players.json and all_clubs.json):
        - Invisible Unicode characters (ZWSP/LRM/RLM/BOM/directional marks)
        - Missing, broken, or duplicate canonical IDs
        - custom:player:* or custom:club:* entries colliding with numeric Transfermarkt IDs
        - Duplicate player records with conflicting positions or broken IDs
        """
        issues_before = len(self.issues)

        # 1. Audit all_players.json in a single pass
        seen_player_ids = {}
        nat_lower_cache = {}
        players_by_norm_name = {}
        clubs_by_pid = self._get_entity_senior_clubs_map() if self.all_players else {}
        numeric_with_clubs = []
        custom_entries = []
        collect_ap_name_by_id = len(self.all_players) >= 1000
        ap_name_by_id = {}
        verified_peak_mv_map = self._load_peak_market_values()
        tracked_csv_peak_mv_map = load_tracked_csv_peak_market_values(root_dir=PROJECT_ROOT)
        unprofiled_synthetic_threshold = 80_000_000

        for idx, p in enumerate(self.all_players):
            if not isinstance(p, dict):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}]: non-dict entry '{p}'",
                    "player",
                    str(p),
                )
                continue

            name = p.get("Name", "")
            nat = p.get("Nationality", "")
            pos = p.get("Position", "")
            pid = p.get("player_id")
            aliases = p.get("Aliases") or p.get("aliases") or []

            # Invisible Unicode checks
            if isinstance(name, str) and not name.isascii() and INVISIBLE_UNICODE_RE.search(name):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ({pid}): invisible Unicode character in Name {name!r}",
                    "player",
                    name,
                )
            if isinstance(nat, str) and not nat.isascii() and INVISIBLE_UNICODE_RE.search(nat):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ({pid}): invisible Unicode character in Nationality {nat!r}",
                    "player",
                    name,
                )
            if isinstance(pos, str) and not pos.isascii() and INVISIBLE_UNICODE_RE.search(pos):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ({pid}): invisible Unicode character in Position {pos!r}",
                    "player",
                    name,
                )
            if isinstance(aliases, list):
                for alias in aliases:
                    if (
                        isinstance(alias, str)
                        and not alias.isascii()
                        and INVISIBLE_UNICODE_RE.search(alias)
                    ):
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"all_players.json[{idx}] ({pid}): invisible Unicode character in alias {alias!r}",
                            "player",
                            name,
                        )

            # Double-space name check
            if isinstance(name, str) and _CONSECUTIVE_WHITESPACE_RE.search(name):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ({pid}): consecutive whitespace in Name {name!r}",
                    "player",
                    name,
                )

            # Raw compound Transfermarkt position string check
            if isinstance(pos, str) and " - " in pos:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ({pid}): raw compound Position string {pos!r}",
                    "player",
                    name,
                )

            # Placeholder or empty Position check
            pos_str = str(pos or "").strip()
            if not pos_str or pos_str.lower() in ("player", "missing", "unknown"):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ({pid}): placeholder or empty Position {pos!r}",
                    "player",
                    name,
                )

            # Empty Nationality check
            nat_str = str(nat or "").strip()
            if not nat_str:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ({pid}): empty Nationality",
                    "player",
                    name,
                )

            # Tier 1 verified peak_market_value integrity check (must never contradict
            # data/player_career_stats_summary.json or carry an unprofiled synthetic fame floor)
            raw_pmv = p.get("peak_market_value")
            if raw_pmv is not None:
                pid_str_pmv = str(pid).strip() if pid is not None else ""
                try:
                    pmv_val = float(raw_pmv)
                except (TypeError, ValueError):
                    pmv_val = None
                if pmv_val is None or pmv_val <= 0:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_players.json[{idx}] ({pid}): invalid non-positive peak_market_value={raw_pmv!r}",
                        "player",
                        name,
                    )
                else:
                    verified_pmv = verified_peak_mv_map.get(pid_str_pmv)
                    if verified_pmv is not None:
                        if pmv_val > verified_pmv:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"all_players.json[{idx}] ({pid}, '{name}'): peak_market_value={int(pmv_val)} "
                                f"contradicts verified Transfermarkt peak_market_value={int(verified_pmv)} "
                                f"in data/player_career_stats_summary.json",
                                "player",
                                name,
                            )
                    else:
                        tracked_csv_pmv = tracked_csv_peak_mv_map.get(pid_str_pmv)
                        is_verified_csv_floor = tracked_csv_pmv is not None and pmv_val <= float(
                            tracked_csv_pmv
                        )
                        if not is_verified_csv_floor and pmv_val >= unprofiled_synthetic_threshold:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"all_players.json[{idx}] ({pid}, '{name}'): unprofiled synthetic legend-tier "
                                f"peak_market_value={int(pmv_val)} (>= {unprofiled_synthetic_threshold})",
                                "player",
                                name,
                            )

            # Canonical player_id validation & duplicate check
            is_numeric_pid = is_numeric_entity_id(pid)
            is_custom_pid = isinstance(pid, str) and pid.startswith("custom:player:")
            valid_id = is_numeric_pid or (is_custom_pid and len(pid) > len("custom:player:"))
            pid_key = str(pid) if pid is not None else ""
            if not valid_id:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ('{name}'): broken or missing canonical player_id={pid!r}",
                    "player",
                    name,
                )
            else:
                if pid_key in seen_player_ids:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_players.json[{idx}] ('{name}'): duplicate canonical player_id={pid!r} "
                        f"(first seen at index {seen_player_ids[pid_key]})",
                        "player",
                        name,
                    )
                else:
                    seen_player_ids[pid_key] = idx

            norm_name = normalize_search_text(name)
            if nat:
                norm_nat = nat_lower_cache.get(nat)
                if norm_nat is None:
                    norm_nat = canonicalize_country(str(nat).strip()).strip().lower()
                    nat_lower_cache[nat] = norm_nat
            else:
                norm_nat = ""
            if norm_name:
                bucket = players_by_norm_name.get(norm_name)
                entry = (idx, pid, name, norm_nat, pos, is_numeric_pid, p)
                if bucket is None:
                    players_by_norm_name[norm_name] = [entry]
                else:
                    bucket.append(entry)

            if clubs_by_pid and name and nat and norm_nat:
                if is_numeric_pid:
                    n_clubs = clubs_by_pid.get(pid_key)
                    if n_clubs and len(n_clubs) >= 2:
                        numeric_with_clubs.append((pid, pid_key, name, norm_nat, n_clubs))
                elif is_custom_pid:
                    c_clubs = clubs_by_pid.get(pid_key)
                    if c_clubs and len(c_clubs) >= 2:
                        custom_entries.append((idx, pid, pid_key, name, norm_nat))

            if collect_ap_name_by_id and pid is not None:
                if isinstance(pid, int) and not isinstance(pid, bool) and pid > 0:
                    npid_key = pid_key
                else:
                    npid = normalize_entity_id(pid)
                    npid_key = str(npid) if npid is not None else None
                if npid_key is not None and npid_key not in ap_name_by_id:
                    ap_name_by_id[npid_key] = str(name or "").strip()

        # Check custom:player:* collisions with numeric IDs (same role bucket or unknown position)
        # & duplicate player records with conflicting positions
        def _role_bucket_audit(pos_val):
            p_low = (pos_val or "").strip().lower()
            if not p_low or p_low in ("player", "unknown", "missing"):
                return "unknown"
            return "gk" if p_low == "goalkeeper" else "outfield"

        dup_norm_name_groups = [
            (nm, entries) for nm, entries in players_by_norm_name.items() if len(entries) >= 2
        ]

        for _nm, entries in dup_norm_name_groups:
            by_nat = {}
            for idx, pid, name, norm_nat, pos, is_numeric_pid, _p in entries:
                by_nat.setdefault(norm_nat, []).append((idx, pid, name, pos, is_numeric_pid))
            for norm_nat, recs in by_nat.items():
                if len(recs) < 2:
                    continue
                numeric_recs = [
                    (pid, name, pos) for (_idx, pid, name, pos, is_num) in recs if is_num
                ]
                custom_or_broken = [
                    (idx, pid, name, pos) for (idx, pid, name, pos, is_num) in recs if not is_num
                ]
                if not custom_or_broken:
                    continue

                if numeric_recs:
                    num_ids = [r[0] for r in numeric_recs]
                    num_positions = {r[2] for r in numeric_recs if r[2] and r[2] != "Unknown"}
                    for idx, pid, name, pos in custom_or_broken:
                        if isinstance(pid, str) and pid.startswith("custom:player:"):
                            pos_note = ""
                            if (
                                pos
                                and pos != "Unknown"
                                and num_positions
                                and pos not in num_positions
                            ):
                                pos_note = (
                                    f" with conflicting position '{pos}' vs {sorted(num_positions)}"
                                )
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"all_players.json[{idx}] ('{name}', {norm_nat or 'unknown'}): "
                                f"custom player_id '{pid}' collides with numeric Transfermarkt player_id(s) {num_ids}{pos_note}",
                                "player",
                                name,
                            )

                # Flag duplicate non-numeric records sharing (norm_name, norm_nat) with conflicting positions
                # within the same role bucket (allowing distinct Goalkeeper vs outfield homonyms)
                if not numeric_recs:
                    outfield_positions = sorted(
                        {pos for _, _, _, pos, _ in recs if _role_bucket_audit(pos) == "outfield"}
                    )
                    has_unknown = any(
                        _role_bucket_audit(pos) == "unknown" for _, _, _, pos, _ in recs
                    )
                    if len(outfield_positions) > 1 or (has_unknown and len(recs) > 1):
                        sample_name = recs[0][2]
                        pids = [r[1] for r in recs]
                        distinct_positions = sorted(
                            {pos for _, _, _, pos, _ in recs if pos and pos != "Unknown"}
                        )
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"all_players.json ('{sample_name}', {norm_nat or 'unknown'}): "
                            f"duplicate player records {pids} have conflicting positions {distinct_positions}",
                            "player",
                            sample_name,
                        )

        # 1a-ii. Fuzzy custom:player:* collision gate against numeric Transfermarkt IDs:
        # Flag any custom:player:* record sharing nationality, >= 2 senior clubs, and a
        # token-reordered, mononym, prefix, or transliterated name match with a numeric player_id.
        if clubs_by_pid and custom_entries:
            custom_nat_clubs = set()
            for _idx, _cpid, cpid_key, _cname, cnat in custom_entries:
                for club in clubs_by_pid.get(cpid_key, ()):
                    custom_nat_clubs.add((cnat, club))
            numeric_by_nat_club = {}
            numeric_info_by_key = {}
            for pid, pid_key, name, norm_nat, n_clubs in numeric_with_clubs:
                matched = False
                for club in n_clubs:
                    nc_key = (norm_nat, club)
                    if nc_key in custom_nat_clubs:
                        matched = True
                        bucket = numeric_by_nat_club.get(nc_key)
                        if bucket is None:
                            numeric_by_nat_club[nc_key] = [pid_key]
                        else:
                            bucket.append(pid_key)
                if matched:
                    numeric_info_by_key[pid_key] = (pid, name, n_clubs)
            self._audit_fuzzy_custom_legend_collisions(
                precomputed=(
                    clubs_by_pid,
                    numeric_by_nat_club,
                    numeric_info_by_key,
                    custom_entries,
                )
            )

        # 1b. Audit cloned high-tier MarketValue (>= €5M) across same-name homonyms
        #     and ensure every colliding (Name, Nationality, Position) group has distinct Disambiguators
        for nm, entries in dup_norm_name_groups:
            mv_buckets = {}
            for _idx, _pid, _name, _norm_nat, _pos, _is_num, r in entries:
                mv_val = int(float(r.get("MarketValue") or 0))
                if mv_val >= 5000000:
                    mv_buckets.setdefault(mv_val, []).append(r)
            for mv_val, dup_recs in mv_buckets.items():
                if len(dup_recs) >= 2:
                    pids = [r.get("player_id") for r in dup_recs]
                    sample_name = dup_recs[0].get("Name", nm)
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_players.json ('{sample_name}'): cloned high-tier MarketValue €{mv_val:,} "
                        f"across homonym player_ids {pids}",
                        "player",
                        sample_name,
                    )

        raw_id_disambig_re = re.compile(r"^#\d+$")
        for r in self.all_players:
            if not isinstance(r, dict):
                continue
            disambig_val = str(r.get("Disambiguator") or "").strip()
            if disambig_val and raw_id_disambig_re.match(disambig_val):
                sample_name = r.get("Name", "")
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json ('{sample_name}', player_id={r.get('player_id')}): "
                    f"raw numeric Disambiguator '{disambig_val}' must be replaced with a club label",
                    "player",
                    sample_name,
                )

        for nm, entries in dup_norm_name_groups:
            by_np = {}
            for _idx, _pid, _name, norm_nat, pos, _is_num, r in entries:
                pos_k = str(pos or "").strip().lower()
                by_np.setdefault((norm_nat, pos_k), []).append(r)
            for (nat_k, pos_k), recs in by_np.items():
                if len(recs) < 2:
                    continue
                sample_name = recs[0].get("Name", nm)
                disambigs = [str(r.get("Disambiguator") or "").strip() for r in recs]
                missing = [r.get("player_id") for r, d in zip(recs, disambigs) if not d]
                if missing:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_players.json ('{sample_name}', {nat_k}, {pos_k}): colliding homonym row(s) "
                        f"{missing} missing non-empty Disambiguator",
                        "player",
                        sample_name,
                    )
                elif len({normalize_search_text(d) for d in disambigs}) < len(recs):
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_players.json ('{sample_name}', {nat_k}, {pos_k}): colliding homonym rows "
                        f"have non-distinct Disambiguators {disambigs}",
                        "player",
                        sample_name,
                    )

        # 1c. Audit data/aliases_config.json for orphaned '(All)' player groups & normalized alias conflicts
        repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        aliases_cfg_path = os.path.join(repo_root, "data", "aliases_config.json")
        if os.path.exists(aliases_cfg_path):
            try:
                aliases_cfg = load_json_cached(aliases_cfg_path)
                p_groups = aliases_cfg.get("players", {}).get("groups", [])
                norm_alias_owners = {}
                for g in p_groups:
                    dn = str(g.get("display_name") or "").strip()
                    if re.search(r"\(\s*all\s*\)$", dn, re.IGNORECASE):
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"data/aliases_config.json: orphaned '(All)' player alias group '{dn}'",
                            "player",
                            dn,
                        )
                    for alias_str in [dn] + list(g.get("aliases") or []):
                        na = normalize_search_text(str(alias_str or ""))
                        if na:
                            norm_alias_owners.setdefault(na, set()).add(dn)
                for na, owners in sorted(norm_alias_owners.items()):
                    if len(owners) > 1:
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"data/aliases_config.json: normalized player alias conflict for '{na}' "
                            f"across groups {sorted(owners)}",
                            "player",
                            na,
                        )
            except Exception as exc:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"Failed to audit data/aliases_config.json: {exc}",
                    "player",
                    "aliases_config.json",
                )

        # 1b. Tier-1 cross-check: verify every CSV player_id exists in all_players.json and player shards
        if collect_ap_name_by_id:
            shard_ids = self._get_shard_player_ids()
            csv_id_specs = [
                ("daily_scorers_games.csv", [("player_id", "player_name")], None),
                ("daily_destination_games.csv", [("player_id", "player_name")], None),
                (
                    "daily_played_with_games.csv",
                    [("mystery_id", "mystery_player"), ("teammate_id", "teammate_name")],
                    None,
                ),
                ("daily_anyone_but_games.csv", [("excluded_player_id", "excluded_player")], None),
                ("daily_teammates_games.csv", [("player_id", "name")], "teammates"),
            ]
            for csv_name, col_pairs, nested_col in csv_id_specs:
                csv_path = os.path.join(PROJECT_ROOT, csv_name)
                if not os.path.exists(csv_path):
                    continue
                seen_missing = set()
                with open(csv_path, encoding="utf-8") as f:
                    for r in csv.DictReader(f):
                        gday = int(r.get("game_day", 0) or 0)
                        pairs_to_check = [
                            (r.get(id_col), r.get(name_col, "")) for id_col, name_col in col_pairs
                        ]
                        if nested_col:
                            for item in json.loads(r.get(nested_col) or "[]"):
                                pairs_to_check.append((item.get("player_id"), item.get("name", "")))
                        for raw_pid, pname in pairs_to_check:
                            norm_pid = normalize_entity_id(raw_pid)
                            if norm_pid is None or (isinstance(norm_pid, int) and norm_pid <= 0):
                                key = (csv_name, "invalid", str(raw_pid), pname)
                                if key not in seen_missing:
                                    seen_missing.add(key)
                                    self.log_issue(
                                        "master_entities",
                                        gday,
                                        "ERROR",
                                        f"{csv_name} (day {gday}): missing or non-positive player_id={raw_pid!r} for '{pname}'",
                                        "player",
                                        pname,
                                    )
                                continue
                            pid_key = str(norm_pid)
                            if pid_key not in seen_player_ids:
                                key = (csv_name, "all_players", pid_key)
                                if key not in seen_missing:
                                    seen_missing.add(key)
                                    self.log_issue(
                                        "master_entities",
                                        gday,
                                        "ERROR",
                                        f"{csv_name} (day {gday}): player_id={pid_key} ('{pname}') missing from all_players.json",
                                        "player",
                                        pname,
                                    )
                            else:
                                expected_name = ap_name_by_id.get(pid_key, "")
                                clean_pname = str(pname or "").strip()
                                if expected_name and clean_pname and clean_pname != expected_name:
                                    key = (csv_name, "name_parity", pid_key, clean_pname)
                                    if key not in seen_missing:
                                        seen_missing.add(key)
                                        self.log_issue(
                                            "master_entities",
                                            gday,
                                            "ERROR",
                                            f"{csv_name} (day {gday}): player_id={pid_key} name '{clean_pname}' "
                                            f"does not match canonical all_players.json Name '{expected_name}'",
                                            "player",
                                            clean_pname,
                                        )
                            if shard_ids and pid_key not in shard_ids:
                                key = (csv_name, "shards", pid_key)
                                if key not in seen_missing:
                                    seen_missing.add(key)
                                    self.log_issue(
                                        "master_entities",
                                        gday,
                                        "ERROR",
                                        f"{csv_name} (day {gday}): player_id={pid_key} ('{pname}') missing from games/catalog/players/*.json shards",
                                        "player",
                                        pname,
                                    )

        # 1b-2. Check daily_destination_games.csv for raw compound " - " position strings
        dest_csv_path = getattr(self, "_destination_csv_path", None)
        if dest_csv_path is None and len(self.all_players) >= 1000:
            dest_csv_path = os.path.join(PROJECT_ROOT, "daily_destination_games.csv")
        if dest_csv_path and os.path.exists(dest_csv_path):
            seen_dest_compound = set()
            with open(dest_csv_path, encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    raw_dpos = str(r.get("position") or "").strip()
                    if " - " in raw_dpos:
                        dpid = str(r.get("player_id") or "").strip()
                        dname = str(r.get("player_name") or "").strip()
                        gday = int(r.get("game_day", 0) or 0)
                        ckey = (dpid, raw_dpos)
                        if ckey not in seen_dest_compound:
                            seen_dest_compound.add(ckey)
                            self.log_issue(
                                "master_entities",
                                gday,
                                "ERROR",
                                f"daily_destination_games.csv (day {gday}): player '{dname}' "
                                f"(player_id={dpid}) has raw compound position string {raw_dpos!r}",
                                "player",
                                dname,
                            )

        # 1b-3. Check Position and Nationality parity between all_players.json and
        # data/player_career_stats_summary.json strictly by numeric player_id
        career_profiles = getattr(self, "_career_stats_profiles", None)
        if career_profiles is None and len(self.all_players) >= 1000:
            stats_summary_path = os.path.join(
                PROJECT_ROOT, "data", "player_career_stats_summary.json"
            )
            if os.path.exists(stats_summary_path):
                try:
                    stats_payload = load_json_cached(stats_summary_path)
                    if isinstance(stats_payload, dict):
                        career_profiles = stats_payload.get("profiles") or {}
                except Exception as exc:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"Failed to load data/player_career_stats_summary.json for metadata parity check: {exc}",
                        "player",
                        "player_career_stats_summary.json",
                    )
        if isinstance(career_profiles, dict) and career_profiles:
            from scripts.enrich_player_market_values import to_macro_pos as _to_macro_pos

            for p in self.all_players:
                if not isinstance(p, dict):
                    continue
                pid = p.get("player_id")
                if not is_numeric_entity_id(pid):
                    continue
                prof = career_profiles.get(str(pid))
                if not isinstance(prof, dict):
                    continue
                pname = str(p.get("Name") or "").strip()
                ap_nat = canonicalize_country(str(p.get("Nationality") or "").strip())
                st_nat = canonicalize_country(str(prof.get("nationality") or "").strip())
                if st_nat and ap_nat != st_nat:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_players.json ('{pname}', player_id={pid}): Nationality contradiction "
                        f"'{ap_nat}' vs data/player_career_stats_summary.json '{st_nat}'",
                        "player",
                        pname,
                    )
                ap_pos = _to_macro_pos(str(p.get("Position") or "").strip(), log_missing=False)
                st_pos = _to_macro_pos(str(prof.get("position") or "").strip(), log_missing=False)
                if st_pos and st_pos != "Player" and ap_pos != st_pos:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_players.json ('{pname}', player_id={pid}): Position contradiction "
                        f"'{ap_pos}' vs data/player_career_stats_summary.json '{st_pos}'",
                        "player",
                        pname,
                    )

        # 1b-4. Tier-1 numeric homonym reconciliation & career-country contradiction guard:
        # Validates 100% of numeric homonym groups in all_players.json against
        # .player_catalog_cache.json club overlap (>= 2 unique senior clubs) and
        # data/club_locations.json career-country contradictions.
        self._audit_numeric_homonym_metadata()

        # 1d. Tier-1 Legend crosswalk & senior club overlap audit
        hc_data = self._get_legend_crosswalk()
        if hc_data:
            from scripts.alias_utils import normalize_entity_id as _norm_eid

            _c2e, _ename, eclubs = self._get_career_db_entities()
            country_norms = {normalize_search_text(n) for n in self.canonical_nationalities}
            ap_by_id = {
                str(p.get("player_id")): p
                for p in self.all_players
                if isinstance(p, dict) and p.get("player_id") is not None
            }
            for lname, linfo in hc_data.items():
                l_norm = normalize_search_text(lname)
                l_nat = canonicalize_country(str(linfo.get("nationality") or "")).lower()
                raw_lpos = str(linfo.get("position") or "").strip()
                if " - " in raw_lpos:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"historical_careers.json ('{lname}'): raw compound position string {raw_lpos!r}",
                        "player",
                        lname,
                    )
                l_pos = raw_lpos.lower()
                from build_player_chain_datasets import clean_club_name as _clean_club

                for hc_club in linfo.get("clubs") or []:
                    hc_club_str = str(hc_club or "").strip()
                    if not hc_club_str:
                        continue
                    canon_hc_club, is_non_canon_hc = self._canonicalize_club_token(hc_club_str)
                    if is_non_canon_hc:
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"historical_careers.json ('{lname}'): non-canonical club '{hc_club_str}' "
                            f"(expected '{canon_hc_club}')",
                            "club",
                            hc_club_str,
                        )

                l_clubs = {
                    normalize_search_text(_clean_club(c) or c)
                    for c in (linfo.get("clubs") or [])
                    if normalize_search_text(_clean_club(c) or c)
                }
                expected_pid = _norm_eid(linfo.get("player_id"))
                if len(self.all_players) >= 1000 and expected_pid is not None:
                    if str(expected_pid) not in ap_by_id:
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"historical_careers.json ('{lname}'): crosswalk player_id={expected_pid} missing from all_players.json",
                            "player",
                            lname,
                        )
                    else:
                        ap_rec = ap_by_id[str(expected_pid)]
                        canonical_hc_name = str(ap_rec.get("Name") or "").strip()
                        if canonical_hc_name and lname != canonical_hc_name:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"historical_careers.json ('{lname}'): key name does not match canonical "
                                f"all_players.json Name '{canonical_hc_name}' for player_id={expected_pid}",
                                "player",
                                lname,
                            )
                        ap_nat = canonicalize_country(str(ap_rec.get("Nationality") or "")).lower()
                        if l_nat and ap_nat and l_nat != ap_nat:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"historical_careers.json ('{lname}'): nationality '{linfo.get('nationality')}' "
                                f"disagrees with all_players.json '{ap_rec.get('Nationality')}' for player_id={expected_pid}",
                                "player",
                                lname,
                            )
                        ap_pos = str(ap_rec.get("Position") or "").strip().lower()
                        if (
                            l_pos
                            and l_pos != "player"
                            and ap_pos
                            and ap_pos != "player"
                            and l_pos != ap_pos
                        ):
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"historical_careers.json ('{lname}'): position '{raw_lpos}' "
                                f"disagrees with all_players.json '{ap_rec.get('Position')}' for player_id={expected_pid}",
                                "player",
                                lname,
                            )
                # Check any high-value numeric record in all_players.json matching this legend
                for (
                    _idx,
                    rpid,
                    _rname,
                    rnat,
                    rpos_raw,
                    is_num_rpid,
                    rec,
                ) in players_by_norm_name.get(l_norm, ()):
                    if not is_num_rpid:
                        continue
                    rmv = int(float(rec.get("MarketValue") or 0))
                    if rmv < 50_000_000:
                        continue
                    rpos = str(rpos_raw or "").strip().lower()
                    if l_nat and rnat and l_nat != rnat:
                        continue
                    if l_pos and rpos and rpos != "player" and l_pos != rpos:
                        continue
                    if l_clubs and eclubs:
                        ent_clubs = {
                            normalize_search_text(c)
                            for c in (eclubs.get(int(rpid), set()) or set())
                            if normalize_search_text(c)
                        } - country_norms
                        if ent_clubs and len(l_clubs & ent_clubs) == 0:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"all_players.json ('{lname}', player_id={rpid}): zero-overlap legend mapping "
                                f"(high-value numeric ID shares 0 senior clubs with historical_careers.json)",
                                "player",
                                lname,
                            )

        # 1e. Tier-1 Honours registry Wikidata P2446 consistency & Ballon d'Or verification audit
        honours_path = getattr(self, "_honours_registry_path", None) or os.path.join(
            PROJECT_ROOT, "data", "honours_registry.json"
        )
        if os.path.exists(honours_path):
            try:
                hr_payload = load_json_cached(honours_path)
                payload_cov_window = str(hr_payload.get("coverage_window") or "")
                payload_bd_match = _BALLON_DOR_RANGE_RE.search(payload_cov_window)
                payload_bd_range = (
                    f"{payload_bd_match.group(1)}–{payload_bd_match.group(2)}"
                    if payload_bd_match
                    else None
                )
                _c2e, _ename, career_entity_clubs = self._get_career_db_entities()
                check_honours_clubs = (
                    bool(career_entity_clubs) or hasattr(self, "_career_db_entities_cache")
                ) and (
                    len(self.all_players) >= 1000
                    or getattr(self, "_honours_registry_path", None) is not None
                )
                country_tokens = get_canonical_nationalities() if check_honours_clubs else set()
                for h_obj in hr_payload.get("honours", []):
                    hid = h_obj.get("id", "unknown")
                    entries = h_obj.get("entries", [])
                    players_list = h_obj.get("players", [])
                    if hid == "ballon_dor":
                        cov_en = str(h_obj.get("coverage") or "")
                        cov_es = str(h_obj.get("coverage_es") or "")
                        en_m = _BALLON_DOR_RANGE_RE.search(cov_en)
                        es_m = _BALLON_DOR_RANGE_RE.search(cov_es)
                        en_range = f"{en_m.group(1)}–{en_m.group(2)}" if en_m else None
                        es_range = f"{es_m.group(1)}–{es_m.group(2)}" if es_m else None
                        if not payload_bd_range or not en_range or not es_range:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"data/honours_registry.json (ballon_dor): missing 1956–YYYY coverage window "
                                f"(coverage_window={payload_cov_window!r}, coverage={cov_en!r}, coverage_es={cov_es!r})",
                                "player",
                                "honours_registry.json",
                            )
                        elif len({payload_bd_range, en_range, es_range}) > 1:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"data/honours_registry.json (ballon_dor): coverage window mismatch "
                                f"(coverage_window={payload_bd_range!r}, coverage={en_range!r}, coverage_es={es_range!r})",
                                "player",
                                "honours_registry.json",
                            )
                        else:
                            from scripts.sync_honours_registry import HONOUR_DEFINITIONS

                            bd_def = next(
                                (d for d in HONOUR_DEFINITIONS if d.get("id") == "ballon_dor"),
                                None,
                            )
                            expected_max = bd_def.get("max_year") if bd_def else None
                            if expected_max is not None and en_range != f"1956–{expected_max}":
                                self.log_issue(
                                    "master_entities",
                                    0,
                                    "ERROR",
                                    f"data/honours_registry.json (ballon_dor): coverage window {en_range!r} "
                                    f"disagrees with HONOUR_DEFINITIONS max_year={expected_max}",
                                    "player",
                                    "honours_registry.json",
                                )
                        entry_names = {
                            str(e.get("canonical_name") or "").strip()
                            for e in entries
                            if isinstance(e, dict)
                        }
                        for pname in players_list:
                            if str(pname).strip() not in entry_names:
                                self.log_issue(
                                    "master_entities",
                                    0,
                                    "ERROR",
                                    f"data/honours_registry.json (ballon_dor): player '{pname}' "
                                    f"listed in 'players' without a verified entry in 'entries'",
                                    "player",
                                    str(pname),
                                )
                        resolved_qids = {
                            str(e.get("wikidata_qid") or "").strip()
                            for e in entries
                            if isinstance(e, dict) and str(e.get("wikidata_qid") or "").strip()
                        }
                        if len(self.all_players) >= 1000:
                            missing_qids = sorted(VERIFIED_BALLON_DOR_WINNER_QIDS - resolved_qids)
                            if missing_qids:
                                self.log_issue(
                                    "master_entities",
                                    0,
                                    "ERROR",
                                    f"data/honours_registry.json (ballon_dor): missing {len(missing_qids)} "
                                    f"of {len(VERIFIED_BALLON_DOR_WINNER_QIDS)} verified Ballon d'Or winners "
                                    f"({', '.join(missing_qids)})",
                                    "player",
                                    "honours_registry.json",
                                )
                    elif hid == "world_cup_winner":
                        resolved_qids = {
                            str(e.get("wikidata_qid") or "").strip()
                            for e in entries
                            if isinstance(e, dict) and str(e.get("wikidata_qid") or "").strip()
                        }
                        if len(self.all_players) >= 1000:
                            missing_qids = sorted(
                                VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS - resolved_qids
                            )
                            if missing_qids:
                                self.log_issue(
                                    "master_entities",
                                    0,
                                    "ERROR",
                                    f"data/honours_registry.json (world_cup_winner): missing {len(missing_qids)} "
                                    f"of {len(VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS)} verified 1990–2026 "
                                    f"FIFA World Cup winners ({', '.join(missing_qids)})",
                                    "player",
                                    "honours_registry.json",
                                )
                    for entry in entries:
                        epid = entry.get("player_id")
                        method = entry.get("match_method", "")
                        cname = entry.get("canonical_name", "")
                        if hid == "ballon_dor":
                            wd_qid = str(entry.get("wikidata_qid") or "").strip()
                            if wd_qid not in VERIFIED_BALLON_DOR_WINNER_QIDS:
                                self.log_issue(
                                    "master_entities",
                                    0,
                                    "ERROR",
                                    f"data/honours_registry.json (ballon_dor): unverified Ballon d'Or entry "
                                    f"'{cname}' (player_id={epid}, wikidata_qid={wd_qid!r}) is not a verified winner",
                                    "player",
                                    cname,
                                )
                        if is_numeric_entity_id(epid) and method != "p2446_transfermarkt_id":
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"data/honours_registry.json ({hid}): numeric player_id={epid} ('{cname}') "
                                f"matched via '{method}' instead of Wikidata P2446",
                                "player",
                                cname,
                            )
                        if (
                            len(self.all_players) >= 1000
                            and epid is not None
                            and str(epid) not in seen_player_ids
                        ):
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"data/honours_registry.json ({hid}): player_id={epid} ('{cname}') missing from all_players.json",
                                "player",
                                cname,
                            )
                        if check_honours_clubs and epid is not None:
                            raw_clubs = (
                                career_entity_clubs.get(epid)
                                or career_entity_clubs.get(str(epid))
                                or (
                                    career_entity_clubs.get(int(epid))
                                    if isinstance(epid, str) and epid.isdigit()
                                    else None
                                )
                                or set()
                            )
                            senior_clubs = {c for c in raw_clubs if c not in country_tokens}
                            if not senior_clubs:
                                self.log_issue(
                                    "master_entities",
                                    0,
                                    "ERROR",
                                    f"data/honours_registry.json ({hid}): player_id={epid} ('{cname}') "
                                    f"has 0 club records in .player_career_db.pkl",
                                    "player",
                                    cname,
                                )
            except Exception as exc:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"Failed to audit data/honours_registry.json: {exc}",
                    "player",
                    "honours_registry.json",
                )

        # 1d. Tier-1 career completeness check: every verified player in
        # data/player_career_stats_summary.json with senior clubs must have a
        # non-empty senior club set in the shared three-source career club index.
        explicit_stats_path = getattr(self, "_stats_summary_path", None)
        stats_summary_path = explicit_stats_path or os.path.join(
            PROJECT_ROOT, "data", "player_career_stats_summary.json"
        )
        if (explicit_stats_path or len(self.all_players) >= 1000) and os.path.exists(
            stats_summary_path
        ):
            try:
                from build_player_chain_datasets import clean_club_name as _clean_senior_club

                stats_payload = load_json_cached(stats_summary_path)
                profiles = (
                    stats_payload.get("profiles", {}) if isinstance(stats_payload, dict) else {}
                )
                canon_nats_stats = get_canonical_nationalities(root_dir=PROJECT_ROOT)
                if isinstance(profiles, dict):
                    for pid_str, prof in profiles.items():
                        if not isinstance(prof, dict):
                            continue
                        club_sec = prof.get("club") or {}
                        raw_clubs = club_sec.get("clubs") or []
                        club_apps = club_sec.get("appearances", 0)
                        completeness = prof.get("club_stats_completeness", "complete")
                        norm_pid = normalize_entity_id(prof.get("player_id", pid_str))
                        pid_key = str(norm_pid) if norm_pid is not None else str(pid_str)
                        pname = str(prof.get("name") or pid_key).strip()
                        if not raw_clubs:
                            if (
                                isinstance(club_apps, (int, float))
                                and not isinstance(club_apps, bool)
                                and club_apps > 0
                                and completeness == "complete"
                            ):
                                self.log_issue(
                                    "master_entities",
                                    0,
                                    "ERROR",
                                    f"data/player_career_stats_summary.json: verified player "
                                    f"'{pname}' (player_id={pid_key}) has club.appearances={club_apps} "
                                    f"with empty club.clubs while marked club_stats_completeness='complete'",
                                    "player",
                                    pname,
                                )
                            continue
                        expected_senior = [
                            c_clean
                            for raw_c in raw_clubs
                            if isinstance(raw_c, str)
                            and raw_c.strip()
                            and not YOUTH_CLUB_NAME_RE.search(raw_c.strip())
                            for c_clean in (_clean_senior_club(raw_c.strip()),)
                            if c_clean and (c_clean == "Monaco" or c_clean not in canon_nats_stats)
                        ]
                        if not expected_senior:
                            continue
                        if norm_pid is None:
                            continue
                        if not clubs_by_pid.get(pid_key):
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"data/player_career_stats_summary.json: verified player "
                                f"'{pname}' (player_id={pid_key}) has empty senior club set "
                                f"in shared career club index",
                                "player",
                                pname,
                            )
            except Exception as exc:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"Failed to audit data/player_career_stats_summary.json career completeness: {exc}",
                    "player",
                    "player_career_stats_summary.json",
                )

        # 2. Audit all_clubs.json
        seen_club_ids = {}
        seen_club_norms = {}
        seen_club_canon_names = {}
        numeric_clubs_by_norm = {}
        numeric_clubs_by_canon = {}
        numeric_clubs_by_legal_stem = {}
        custom_clubs = []
        unknown_club_id_re = re.compile(r"^custom:club:unknown(?:-\d+)?$")

        from scripts.alias_utils import HTML_ENTITY_RE

        for idx, c in enumerate(self.all_clubs):
            if isinstance(c, str):
                if INVISIBLE_UNICODE_RE.search(c):
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_clubs.json[{idx}]: invisible Unicode character in club name {c!r}",
                        "club",
                        c,
                    )
                if HTML_ENTITY_RE.search(c):
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_clubs.json[{idx}]: raw HTML entity in club name {c!r}",
                        "club",
                        c,
                    )
                continue
            if not isinstance(c, dict):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}]: non-dict entry '{c}'",
                    "club",
                    str(c),
                )
                continue

            cname = c.get("name", "")
            cid = c.get("club_id")
            aliases = c.get("aliases") or []

            if isinstance(cname, str) and INVISIBLE_UNICODE_RE.search(cname):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ({cid}): invisible Unicode character in club name {cname!r}",
                    "club",
                    cname,
                )
            if isinstance(cname, str) and HTML_ENTITY_RE.search(cname):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ({cid}): raw HTML entity in club name {cname!r}",
                    "club",
                    cname,
                )
            if isinstance(aliases, list):
                for alias in aliases:
                    if isinstance(alias, str) and INVISIBLE_UNICODE_RE.search(alias):
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"all_clubs.json[{idx}] ({cid}): invisible Unicode character in alias {alias!r}",
                            "club",
                            cname,
                        )
                    if isinstance(alias, str) and HTML_ENTITY_RE.search(alias):
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"all_clubs.json[{idx}] ({cid}): raw HTML entity in alias {alias!r}",
                            "club",
                            cname,
                        )

            valid_cid = is_numeric_entity_id(cid) or (
                isinstance(cid, str)
                and cid.startswith("custom:club:")
                and len(cid) > len("custom:club:")
            )
            if not valid_cid:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ('{cname}'): broken or missing canonical club_id={cid!r}",
                    "club",
                    cname,
                )
            else:
                cid_key = str(cid)
                if cid_key in seen_club_ids:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_clubs.json[{idx}] ('{cname}'): duplicate canonical club_id={cid!r} "
                        f"(first seen at index {seen_club_ids[cid_key]})",
                        "club",
                        cname,
                    )
                else:
                    seen_club_ids[cid_key] = idx

            if isinstance(cid, str) and unknown_club_id_re.match(cid):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ('{cname}'): placeholder unknown club_id={cid!r}",
                    "club",
                    cname,
                )

            if is_placeholder_or_punctuation_club_name(cname):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ({cid}): punctuation-only or placeholder club name {cname!r}",
                    "club",
                    cname,
                )

            if isinstance(cname, str) and has_mixed_cyrillic_latin(cname):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ({cid}): mixed Cyrillic/Latin homoglyph in club name {cname!r}",
                    "club",
                    cname,
                )

            if isinstance(cname, str) and is_mangled_club_name(cname):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ({cid}): mangled/truncated club name {cname!r}",
                    "club",
                    cname,
                )

            if isinstance(cname, str) and is_youth_or_reserve_club_name(cname):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ({cid}): youth, reserve, academy, or school club name {cname!r}",
                    "club",
                    cname,
                )

            if isinstance(cname, str) and is_womens_club_name(cname):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ({cid}): women's club name {cname!r}",
                    "club",
                    cname,
                )

            if isinstance(cname, str) and is_national_team_country_name(cname):
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ({cid}): bare national-team country name {cname!r}",
                    "club",
                    cname,
                )

            if isinstance(cid, str) and cid.startswith("custom:club:") and cname:
                expected_custom_cid = make_custom_club_id(cname)
                if cid != expected_custom_cid:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_clubs.json[{idx}] ('{cname}'): custom club_id '{cid}' fails "
                        f"makeCustomClubId() round-trip (expected '{expected_custom_cid}')",
                        "club",
                        cname,
                    )

            norm_c = normalize_search_text(cname)
            canon_c = canonicalize_club_key(cname)
            legal_stem_c = strip_club_legal_stem(cname)
            if isinstance(aliases, list):
                for alias in aliases:
                    if not isinstance(alias, str) or not alias.strip():
                        continue
                    if is_cross_club_alias_leak(cname, alias, cid):
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f"all_clubs.json[{idx}] ('{cname}', club_id={cid!r}): cross-club "
                            f"alias leak '{alias}' must not be attached to '{cname}'",
                            "club",
                            cname,
                        )
            canon_display_c = canonical_club_name(cname) if isinstance(cname, str) else ""
            if canon_display_c:
                if canon_display_c in seen_club_canon_names:
                    first_idx, first_cid, first_name = seen_club_canon_names[canon_display_c]
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_clubs.json[{idx}] ('{cname}', club_id={cid!r}): duplicate canonical "
                        f"club '{canon_display_c}' (collides with [{first_idx}] '{first_name}', "
                        f"club_id={first_cid!r})",
                        "club",
                        cname,
                    )
                else:
                    seen_club_canon_names[canon_display_c] = (idx, cid, cname)
            if norm_c:
                if norm_c in seen_club_norms:
                    first_idx, first_cid, first_name = seen_club_norms[norm_c]
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"all_clubs.json[{idx}] ('{cname}', club_id={cid!r}): duplicate normalized "
                        f"club name '{norm_c}' (collides with [{first_idx}] '{first_name}', club_id={first_cid!r})",
                        "club",
                        cname,
                    )
                else:
                    seen_club_norms[norm_c] = (idx, cid, cname)
            if is_numeric_entity_id(cid):
                if norm_c:
                    numeric_clubs_by_norm.setdefault(norm_c, []).append((cid, cname))
                if canon_c:
                    numeric_clubs_by_canon.setdefault(canon_c, []).append((cid, cname))
                if legal_stem_c:
                    numeric_clubs_by_legal_stem.setdefault(legal_stem_c, []).append((cid, cname))
                if isinstance(aliases, list):
                    for alias in aliases:
                        if not isinstance(alias, str) or not alias.strip():
                            continue
                        a_norm = normalize_search_text(alias)
                        a_canon = canonicalize_club_key(alias)
                        a_legal = strip_club_legal_stem(alias)
                        if a_norm:
                            numeric_clubs_by_norm.setdefault(a_norm, []).append((cid, cname))
                        if a_canon:
                            numeric_clubs_by_canon.setdefault(a_canon, []).append((cid, cname))
                        if a_legal:
                            numeric_clubs_by_legal_stem.setdefault(a_legal, []).append((cid, cname))
            elif isinstance(cid, str) and cid.startswith("custom:club:"):
                custom_clubs.append(
                    (
                        idx,
                        cid,
                        cname,
                        norm_c,
                        canon_c,
                        legal_stem_c,
                        aliases if isinstance(aliases, list) else [],
                    )
                )

        for idx, cid, cname, norm_c, canon_c, legal_stem_c, c_aliases in custom_clubs:
            matches = list(
                numeric_clubs_by_norm.get(norm_c)
                or numeric_clubs_by_canon.get(canon_c)
                or (
                    numeric_clubs_by_legal_stem.get(legal_stem_c)
                    if legal_stem_c and legal_stem_c != norm_c
                    else None
                )
                or []
            )
            if not matches and c_aliases:
                for alias in c_aliases:
                    if not isinstance(alias, str) or not alias.strip():
                        continue
                    a_norm = normalize_search_text(alias)
                    a_canon = canonicalize_club_key(alias)
                    a_legal = strip_club_legal_stem(alias)
                    alias_matches = (
                        numeric_clubs_by_norm.get(a_norm)
                        or numeric_clubs_by_canon.get(a_canon)
                        or (
                            numeric_clubs_by_legal_stem.get(a_legal)
                            if a_legal and a_legal != a_norm
                            else None
                        )
                        or []
                    )
                    if alias_matches:
                        matches.extend(alias_matches)
                        break
            if matches:
                num_ids = sorted({m[0] for m in matches}, key=lambda x: str(x))
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_clubs.json[{idx}] ('{cname}'): custom club_id '{cid}' collides with "
                    f"numeric Transfermarkt club_id(s) {num_ids}",
                    "club",
                    cname,
                )

        # 2a. Verify .player_career_db.pkl contains zero youth, reserve, academy, or school clubs
        explicit_career_db_path = getattr(self, "_career_db_path", None)
        career_db_audit_path = (
            explicit_career_db_path
            if explicit_career_db_path is not None
            else os.path.join(PROJECT_ROOT, ".player_career_db.pkl")
        )
        if os.path.exists(career_db_audit_path) and (
            explicit_career_db_path is not None or len(self.all_clubs) >= 100
        ):
            try:
                career_db_tuple = load_career_db_cached(career_db_audit_path)
                if isinstance(career_db_tuple, tuple) and len(career_db_tuple) >= 3:
                    cdb_club_to_entities = career_db_tuple[2]
                    youth_cdb_clubs = sorted(
                        (club_name, len(eids))
                        for club_name, eids in cdb_club_to_entities.items()
                        if isinstance(club_name, str)
                        and eids
                        and (
                            is_youth_or_reserve_club_name(club_name)
                            or is_womens_club_name(club_name)
                        )
                    )
                    if youth_cdb_clubs:
                        sample_desc = ", ".join(
                            f"{name!r} ({cnt})" for name, cnt in youth_cdb_clubs[:10]
                        )
                        total_edges = sum(cnt for _, cnt in youth_cdb_clubs)
                        self.log_issue(
                            "master_entities",
                            0,
                            "ERROR",
                            f".player_career_db.pkl contains {len(youth_cdb_clubs)} youth, reserve, "
                            f"academy, school, or women's club(s) ({total_edges} edges); sample: {sample_desc}",
                            "club",
                            ".player_career_db.pkl",
                        )
            except Exception as exc:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"Failed to audit .player_career_db.pkl for non-senior clubs: {exc}",
                    "club",
                    ".player_career_db.pkl",
                )

        # 2b. Verify games/catalog/clubs/*.json shard parity with all_clubs.json
        explicit_club_catalog_dir = getattr(self, "_club_catalog_dir", None)
        club_catalog_dir = (
            explicit_club_catalog_dir
            if explicit_club_catalog_dir is not None
            else os.path.join(PROJECT_ROOT, "games", "catalog", "clubs")
        )
        if os.path.isdir(club_catalog_dir) and (
            explicit_club_catalog_dir is not None or len(self.all_clubs) >= 100
        ):
            expected_club_ids = set(seen_club_ids.keys())
            shard_club_ids = set()
            shard_bad_names = []
            try:
                shard_files = sorted(
                    fname
                    for fname in os.listdir(club_catalog_dir)
                    if fname.endswith(".json") and fname not in ("_seed.json", "_manifest.json")
                )
            except OSError:
                shard_files = []

            for fname in shard_files:
                fpath = os.path.join(club_catalog_dir, fname)
                try:
                    with open(fpath, encoding="utf-8") as f:
                        rows = json.load(f)
                except Exception as e:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"games/catalog/clubs/{fname}: failed to parse shard ({e})",
                        "club",
                        fname,
                    )
                    continue
                if not isinstance(rows, list):
                    continue
                for row in rows:
                    if not isinstance(row, list) or not row:
                        continue
                    s_name = row[0] if isinstance(row[0], str) else ""
                    if is_placeholder_or_punctuation_club_name(s_name):
                        shard_bad_names.append((fname, s_name))
                    if (
                        len(row) >= 3
                        and not isinstance(row[2], list)
                        and row[2] is not None
                        and row[2] != ""
                    ):
                        s_cid = str(row[2])
                    else:
                        s_cid = make_custom_club_id(s_name)
                    if s_cid:
                        shard_club_ids.add(s_cid)

            missing_in_shards = sorted(expected_club_ids - shard_club_ids)
            stale_in_shards = sorted(shard_club_ids - expected_club_ids)
            if missing_in_shards:
                sample = missing_in_shards[:10]
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"games/catalog/clubs/*.json is missing {len(missing_in_shards)} club_id(s) "
                    f"present in all_clubs.json (sample: {sample})",
                    "club",
                    "games/catalog/clubs",
                )
            if stale_in_shards:
                sample = stale_in_shards[:10]
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"games/catalog/clubs/*.json contains {len(stale_in_shards)} stale club_id(s) "
                    f"absent from all_clubs.json (sample: {sample})",
                    "club",
                    "games/catalog/clubs",
                )
            for fname, bad_name in shard_bad_names[:10]:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"games/catalog/clubs/{fname}: placeholder/status/junk club name {bad_name!r}",
                    "club",
                    bad_name,
                )

            seed_path = os.path.join(club_catalog_dir, "_seed.json")
            if os.path.isfile(seed_path):
                try:
                    with open(seed_path, encoding="utf-8") as f:
                        seed_rows = json.load(f)
                    if isinstance(seed_rows, list):
                        stale_seed_ids = []
                        for row in seed_rows:
                            if not isinstance(row, list) or not row:
                                continue
                            s_name = row[0] if isinstance(row[0], str) else ""
                            if (
                                len(row) >= 3
                                and not isinstance(row[2], list)
                                and row[2] is not None
                                and row[2] != ""
                            ):
                                s_cid = str(row[2])
                            else:
                                s_cid = make_custom_club_id(s_name)
                            if s_cid and s_cid not in expected_club_ids:
                                stale_seed_ids.append(s_cid)
                        if stale_seed_ids:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"games/catalog/clubs/_seed.json contains {len(stale_seed_ids)} "
                                f"stale club_id(s) absent from all_clubs.json (sample: {stale_seed_ids[:10]})",
                                "club",
                                "games/catalog/clubs/_seed.json",
                            )
                except Exception as e:
                    self.log_issue(
                        "master_entities",
                        0,
                        "ERROR",
                        f"games/catalog/clubs/_seed.json: failed to parse ({e})",
                        "club",
                        "games/catalog/clubs/_seed.json",
                    )

        # 3. Audit data/aliases_config.json using unified validate_aliases_config() rules
        alias_cfg = load_aliases_config(PROJECT_ROOT)
        c2e, _ename, _eclubs = self._get_career_db_entities()
        for violation in validate_aliases_config(
            alias_cfg, all_clubs=self.all_clubs, club_to_entities=c2e
        ):
            self.log_issue(
                "master_entities",
                0,
                "ERROR",
                f"data/aliases_config.json: {violation['message']}",
                violation.get("entity_type") or "club",
                violation.get("group") or "",
            )

        # 4. Audit data/fixtures_calendar.json for non-canonical club names
        fixtures_path = os.path.join(PROJECT_ROOT, "data", "fixtures_calendar.json")
        if os.path.exists(fixtures_path):
            canonical_club_names = {
                c.get("name", "").strip()
                for c in self.all_clubs
                if isinstance(c, dict) and c.get("name")
            }
            international_comps = {
                "UEFA Nations League",
                "Nations League",
                "World Cup",
                "FIFA World Cup",
                "UEFA Euro",
                "Copa America",
                "AFC Asian Cup",
                "CONCACAF Gold Cup",
                "AFCON",
                "International",
            }
            try:
                with open(fixtures_path, encoding="utf-8") as f:
                    fixtures_data = json.load(f)
                for idx, ev in enumerate(fixtures_data):
                    comp = (ev.get("competition") or "").strip()
                    if comp in international_comps:
                        continue
                    for side in ("home_club", "away_club"):
                        team = (ev.get(side) or "").strip()
                        if team and team not in canonical_club_names:
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"data/fixtures_calendar.json[{idx}] ({ev.get('date')}): "
                                f"non-canonical {side} '{team}' not found in all_clubs.json",
                                "club",
                                team,
                            )
            except Exception as e:
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"data/fixtures_calendar.json: failed to parse ({e})",
                    "club",
                    "fixtures_calendar.json",
                )

        return len(self.issues) - issues_before

    @staticmethod
    def _load_transfer_cutoff_date(freshness_config_path=None):
        """Read dataset_cutoff.default.iso_date from data/freshness_config.json as inclusive YYYY-MM-DD."""
        import calendar

        if freshness_config_path is None:
            freshness_config_path = os.path.join("data", "freshness_config.json")
        if not os.path.exists(freshness_config_path):
            return None
        cfg = load_json_cached(freshness_config_path)
        iso_date = str(
            cfg.get("dataset_cutoff", {}).get("default", {}).get("iso_date") or ""
        ).strip()
        if not iso_date:
            return None
        parts = iso_date.split("-")
        if len(parts) == 2:
            year, month = int(parts[0]), int(parts[1])
            last_day = calendar.monthrange(year, month)[1]
            return f"{year:04d}-{month:02d}-{last_day:02d}"
        if len(parts) == 3:
            year, month, day = int(parts[0]), int(parts[1]), int(parts[2])
            return f"{year:04d}-{month:02d}-{day:02d}"
        return None

    def audit_cross_csv_transfer_club_names(self, csv_paths=None):
        """Flag identical (player_id, transfer_date, transfer_fee) rows with conflicting club names and identical (player_id, transfer_date) rows with conflicting fees across transfer CSVs."""
        if csv_paths is None:
            csv_paths = (
                "daily_transfer_games.csv",
                "daily_nationality_transfer_games.csv",
                "daily_destination_games.csv",
            )
        by_key = {}
        fees_by_transfer = {}
        for path in csv_paths:
            if not os.path.exists(path):
                continue
            with open(path, encoding="utf-8", newline="") as f:
                for row in csv.DictReader(f):
                    pid = str(row.get("player_id") or "").strip()
                    dt = str(row.get("transfer_date") or "").strip()[:10]
                    if not pid or not dt:
                        continue
                    try:
                        fee = float(row.get("transfer_fee") or 0)
                    except (TypeError, ValueError):
                        fee = 0.0
                    fc = (row.get("from_club_name") or "").strip()
                    tc = (row.get("to_club_name") or "").strip()
                    entry = by_key.setdefault((pid, dt, fee), {"from": set(), "to": set()})
                    if fc:
                        entry["from"].add(fc)
                    if tc:
                        entry["to"].add(tc)
                    fee_sources = fees_by_transfer.setdefault((pid, dt), {})
                    fee_sources.setdefault(round(fee, 2), set()).add(os.path.basename(path))

        conflicts = 0
        for (pid, dt, fee), clubs in sorted(by_key.items()):
            if len(clubs["from"]) > 1:
                conflicts += 1
                self.log_issue(
                    "top_transfers",
                    0,
                    "ERROR",
                    f"Cross-CSV from_club_name conflict for player_id={pid} on {dt} (€{fee:,.0f}): {sorted(clubs['from'])}",
                )
            if len(clubs["to"]) > 1:
                conflicts += 1
                self.log_issue(
                    "top_transfers",
                    0,
                    "ERROR",
                    f"Cross-CSV to_club_name conflict for player_id={pid} on {dt} (€{fee:,.0f}): {sorted(clubs['to'])}",
                )
        for (pid, dt), fee_sources in sorted(fees_by_transfer.items()):
            if len(fee_sources) > 1:
                conflicts += 1
                details = ", ".join(
                    f"€{fee:,.0f} ({'/'.join(sorted(srcs))})"
                    for fee, srcs in sorted(fee_sources.items())
                )
                self.log_issue(
                    "top_transfers",
                    0,
                    "ERROR",
                    f"Cross-CSV transfer_fee conflict for player_id={pid} on {dt}: {details}",
                )
        return conflicts

    def _validate_top_transfers_puzzle(self, puzzle_num, game_data):
        """Validate a single Top Transfers puzzle payload (club or nationality mode)."""
        name = game_data.get("name", "")
        mode = game_data.get("mode", "")
        transfers = game_data.get("transfers", [])

        if not name:
            self.log_issue("top_transfers", puzzle_num, "ERROR", f"Empty target theme ({mode})")
        if len(transfers) < 10:
            self.log_issue(
                "top_transfers",
                puzzle_num,
                "ERROR",
                f"Only {len(transfers)} transfers present (minimum 10 required)",
            )

        if mode == "club":
            self.ensure_club_exists(name, "top_transfers", puzzle_num)
            if name and self.club_primary_names and name not in self.club_primary_names:
                self.log_issue(
                    "top_transfers",
                    puzzle_num,
                    "ERROR",
                    f"Non-canonical selected_club '{name}' (not an exact primary name in all_clubs.json)",
                    "club",
                    name,
                )
        elif mode == "nationality" and name:
            if name not in self.canonical_nationalities:
                expected_nat = normalize_nationality(name)
                self.log_issue(
                    "top_transfers",
                    puzzle_num,
                    "ERROR",
                    f"Non-canonical selected_nationality '{name}' (expected '{expected_nat}')",
                )

        summary_lines = []
        flat_6m_count = 0
        for tr in transfers:
            p_name = tr.get("player_name", "")
            fc = tr.get("from_club_name", "")
            tc = tr.get("to_club_name", "")
            fee = float(tr.get("transfer_fee", 0) or 0)
            if abs(fee - 6_000_000.0) < 1e-6:
                flat_6m_count += 1
            date = tr.get("transfer_date", "")
            date_iso = str(date or "").strip()[:10]
            is_override = self._is_approved_override(
                "top_transfers", puzzle_num, "transfers", p_name
            )
            if (
                self._transfer_cutoff_date
                and date_iso
                and date_iso > self._transfer_cutoff_date
                and not is_override
            ):
                self.log_issue(
                    "top_transfers",
                    puzzle_num,
                    "ERROR",
                    f"Transfer date '{date_iso}' for '{p_name}' ({fc} -> {tc}) exceeds dataset cutoff '{self._transfer_cutoff_date}'",
                )

            if not p_name:
                self.log_issue(
                    "top_transfers", puzzle_num, "ERROR", "Empty player name in transfer record"
                )
            else:
                self.ensure_player_exists(
                    p_name,
                    "top_transfers",
                    puzzle_num,
                    market_value=int(fee) if fee > 0 else 10000000,
                )
                self.verify_player_id_in_catalog(
                    tr.get("player_id"), p_name, "top_transfers", puzzle_num
                )
                if self.player_exact_names and p_name not in self.player_exact_names:
                    self.log_issue(
                        "top_transfers",
                        puzzle_num,
                        "ERROR",
                        f"Non-canonical player_name '{p_name}' (not an exact primary Name in all_players.json)",
                        "player",
                        p_name,
                    )
                if mode == "nationality" and name and not is_override:
                    norm_pid = normalize_entity_id(tr.get("player_id"))
                    pid_key = str(norm_pid) if norm_pid is not None else ""
                    catalog_rec = self.players_by_id.get(pid_key) if pid_key else None
                    if catalog_rec is not None:
                        actual_nat = normalize_nationality(catalog_rec.get("Nationality") or "")
                        expected_nat = normalize_nationality(name)
                        if expected_nat and actual_nat != expected_nat:
                            self.log_issue(
                                "top_transfers",
                                puzzle_num,
                                "ERROR",
                                f"Nationality mismatch for '{p_name}' (player_id={pid_key}) "
                                f"in nationality transfer '{name}' "
                                f"(all_players.json has '{actual_nat or 'MISSING'}')",
                                "player",
                                p_name,
                            )
                    else:
                        p_nats = self.player_exact_nationalities.get(p_name, set())
                        if name not in p_nats:
                            self.log_issue(
                                "top_transfers",
                                puzzle_num,
                                "ERROR",
                                f"Nationality mismatch for '{p_name}' in nationality transfer '{name}' "
                                f"(all_players.json has {sorted(p_nats)})",
                                "player",
                                p_name,
                            )

            if fc and not (is_override and fc == "Unknown"):
                self.ensure_club_exists(fc, "top_transfers", puzzle_num)
                if self.club_primary_names and fc not in self.club_primary_names:
                    self.log_issue(
                        "top_transfers",
                        puzzle_num,
                        "ERROR",
                        f"Non-canonical from_club_name '{fc}' (not an exact primary name in all_clubs.json)",
                        "club",
                        fc,
                    )
            if tc and not (is_override and tc == "Unknown"):
                self.ensure_club_exists(tc, "top_transfers", puzzle_num)
                if self.club_primary_names and tc not in self.club_primary_names:
                    self.log_issue(
                        "top_transfers",
                        puzzle_num,
                        "ERROR",
                        f"Non-canonical to_club_name '{tc}' (not an exact primary name in all_clubs.json)",
                        "club",
                        tc,
                    )

            summary_lines.append(f"- {p_name} | Fee: €{fee:,.0f} | From: {fc} -> To: {tc} ({date})")

        if flat_6m_count >= 5:
            self.log_issue(
                "top_transfers",
                puzzle_num,
                "ERROR",
                f"Suspicious flat €6,000,000 fee cluster for {mode} '{name}': "
                f"{flat_6m_count}/{len(transfers)} transfers share exact €6,000,000 fee",
            )

        question = f"Are these the top record signings for {mode.upper()} '{name}'?"
        summary_str = f"Target {mode}: {name}\n" + "\n".join(summary_lines)
        return question, summary_str, {"type": "standard"}

    def audit_all_transfer_csv_days(
        self,
        club_csv_path="daily_transfer_games.csv",
        nationality_csv_path="daily_nationality_transfer_games.csv",
    ):
        """Audit all days of both club and nationality transfer CSVs regardless of even/odd parity."""
        issues_before = len(self.issues)
        csv_specs = (
            ("club", club_csv_path, "selected_club"),
            ("nationality", nationality_csv_path, "selected_nationality"),
        )
        for mode, csv_path, name_field in csv_specs:
            if not csv_path or not os.path.exists(csv_path):
                continue
            rows_by_day = {}
            with open(csv_path, encoding="utf-8", newline="") as f:
                for row in csv.DictReader(f):
                    try:
                        day_num = int(float(row.get("game_day") or 0))
                    except (TypeError, ValueError):
                        day_num = 0
                    rows_by_day.setdefault(day_num, []).append(row)

            if self._override_ledger_index is None:
                self._override_ledger_index = load_approved_override_index(
                    ledger_path=self._override_ledger_path
                )
            overridden_days = {
                key[1]
                for key in (self._override_ledger_index or ())
                if len(key) >= 2 and key[0] == "top_transfers"
            }
            seen_themes = {}
            for day_num in sorted(rows_by_day.keys()):
                day_rows = rows_by_day[day_num]
                theme_name = ""
                transfers = []
                for r in day_rows:
                    if not theme_name:
                        theme_name = (r.get(name_field) or "").strip()
                    transfers.append(
                        {
                            "player_id": normalize_entity_id(r.get("player_id")),
                            "player_name": (r.get("player_name") or "").strip(),
                            "nationality": (r.get("nationality_name") or "").strip(),
                            "from_club_name": (r.get("from_club_name") or "").strip(),
                            "to_club_name": (r.get("to_club_name") or "").strip(),
                            "transfer_fee": r.get("transfer_fee", "0"),
                            "transfer_date": r.get("transfer_date", ""),
                        }
                    )
                if theme_name and day_num not in overridden_days:
                    signature = tuple(
                        sorted(
                            (
                                str(tr["player_id"] or ""),
                                tr["player_name"],
                                round(float(tr["transfer_fee"] or 0), 2),
                            )
                            for tr in transfers
                        )
                    )
                    if theme_name not in seen_themes:
                        seen_themes[theme_name] = (day_num, signature)
                    elif seen_themes[theme_name][1] != signature:
                        first_day, _ = seen_themes[theme_name]
                        self.log_issue(
                            "top_transfers",
                            day_num,
                            "ERROR",
                            f"Repeated {mode} '{theme_name}' on Day {day_num} differs from Day {first_day} "
                            f"(conflicting top-10 player set or transfer fees)",
                        )
                self._validate_top_transfers_puzzle(
                    day_num,
                    {"mode": mode, "name": theme_name, "transfers": transfers},
                )
        return len(self.issues) - issues_before

    # ── Tier 1 Deterministic Audits ──────────────────────────
    def audit_top_transfers(self, puzzle_num):
        if not self._cross_csv_transfer_clubs_checked:
            self._cross_csv_transfer_clubs_checked = True
            self.audit_cross_csv_transfer_club_names()
        if not self._all_transfer_csv_days_checked:
            self._all_transfer_csv_days_checked = True
            self.audit_all_transfer_csv_days()
        game_data, _ = load_top_transfers(puzzle_num, players_by_id=self.players_by_id)
        if not game_data:
            self.log_issue("top_transfers", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        return self._validate_top_transfers_puzzle(puzzle_num, game_data)

    def audit_transfer_destination(self, puzzle_num):
        if not self._cross_csv_transfer_clubs_checked:
            self._cross_csv_transfer_clubs_checked = True
            self.audit_cross_csv_transfer_club_names()
        game_data, _ = load_transfer_destination(puzzle_num)
        if not game_data:
            self.log_issue(
                "transfer_destination", puzzle_num, "ERROR", "Failed to load puzzle data"
            )
            return None, "", {}

        p_name = game_data.get("player_name", "")
        transfers = game_data.get("transfers", [])

        if not p_name:
            self.log_issue("transfer_destination", puzzle_num, "ERROR", "Empty target player name")
        else:
            self.ensure_player_exists(
                p_name,
                "transfer_destination",
                puzzle_num,
                nationality=game_data.get("nationality", ""),
                position=game_data.get("position", ""),
            )
            if "player_id" in game_data:
                self.verify_player_id_in_catalog(
                    game_data.get("player_id"), p_name, "transfer_destination", puzzle_num
                )

        if len(transfers) < 2:
            self.log_issue(
                "transfer_destination",
                puzzle_num,
                "ERROR",
                f"Transfer Destination puzzle has fewer than 2 transfers ({len(transfers)})",
            )

        from scripts.alias_utils import (
            canonicalize_club_key,
            is_numeric_entity_id,
            normalize_entity_id,
        )

        # Check for non-adjacent duplicate (from_club, to_club) pairs in chronological order
        # (transfers are stored reverse-chronologically: index 0 is most recent)
        chrono_transfers = list(reversed(transfers))
        seen_pairs = []  # list of (from_l, to_l)
        for tr_c in chrono_transfers:
            c_from = (tr_c.get("from_club_name") or "").strip().lower()
            c_to = (tr_c.get("to_club_name") or "").strip().lower()
            if c_from and c_to:
                for prev_idx in range(len(seen_pairs) - 1, -1, -1):
                    if seen_pairs[prev_idx] == (c_from, c_to):
                        returned_to_origin = any(
                            mid_to == c_from for _, mid_to in seen_pairs[prev_idx + 1 :]
                        )
                        if not returned_to_origin:
                            self.log_issue(
                                "transfer_destination",
                                puzzle_num,
                                "ERROR",
                                f"Duplicate (from_club, to_club) pair detected without intermediate return: "
                                f"'{tr_c.get('from_club_name', '')}' -> '{tr_c.get('to_club_name', '')}'",
                            )
                        break
                seen_pairs.append((c_from, c_to))

        summary_lines = []
        for i in range(len(transfers)):
            tr = transfers[i]
            fc = tr.get("from_club_name", "")
            tc = tr.get("to_club_name", "")
            fc_id = normalize_entity_id(tr.get("from_club_id"))
            tc_id = normalize_entity_id(tr.get("to_club_id"))
            dt = tr.get("transfer_date", "")
            dt_iso = str(dt or "").strip()[:10]
            fee = float(tr.get("transfer_fee", 0) or 0)
            if self._transfer_cutoff_date and dt_iso and dt_iso > self._transfer_cutoff_date:
                self.log_issue(
                    "transfer_destination",
                    puzzle_num,
                    "ERROR",
                    f"Transfer date '{dt_iso}' for '{p_name}' ({fc} -> {tc}) exceeds dataset cutoff '{self._transfer_cutoff_date}'",
                )
            if fc and tc and fc.strip().lower() == tc.strip().lower():
                self.log_issue(
                    "transfer_destination",
                    puzzle_num,
                    "ERROR",
                    f"Same club transfer detected: '{fc}' -> '{tc}'",
                )
            if i < len(transfers) - 1:
                next_fc = transfers[i + 1].get("from_club_name", "")
                if fc and next_fc and fc.strip().lower() == next_fc.strip().lower():
                    self.log_issue(
                        "transfer_destination",
                        puzzle_num,
                        "ERROR",
                        f"Consecutive duplicate guessing target detected: '{fc}'",
                    )
            for label, cname, cid in (("from_club_name", fc, fc_id), ("to_club_name", tc, tc_id)):
                if not cname:
                    continue
                self.ensure_club_exists(cname, "transfer_destination", puzzle_num)
                if not self.is_selectable_club_match(cname):
                    self.log_issue(
                        "transfer_destination",
                        puzzle_num,
                        "ERROR",
                        f"Transfer {label} '{cname}' cannot match any selectable club in all_clubs.json via FootyUI.isClubMatch",
                        "club",
                        cname,
                    )
                cat_entry = self.primary_clubs_by_name.get(cname)
                if cat_entry is None:
                    ckey = canonicalize_club_key(cname)
                    suggested = self.primary_clubs_by_canon.get(ckey)
                    hint = (
                        f" (expected primary catalog name '{suggested['name']}')"
                        if suggested
                        else ""
                    )
                    self.log_issue(
                        "transfer_destination",
                        puzzle_num,
                        "ERROR",
                        f"Non-canonical {label} '{cname}' does not match primary catalog name in all_clubs.json{hint}",
                        "club",
                        cname,
                    )
                    cat_entry = suggested
                if cat_entry is not None:
                    cat_cid = cat_entry.get("club_id")
                    if (
                        is_numeric_entity_id(cid)
                        and is_numeric_entity_id(cat_cid)
                        and cid != cat_cid
                    ):
                        self.log_issue(
                            "transfer_destination",
                            puzzle_num,
                            "ERROR",
                            f"Club ID conflict on {label} '{cname}': transfer has {cid} vs catalog {cat_cid}",
                            "club",
                            cname,
                        )
                    target_obj = (
                        {"name": cname, "club_id": cid} if cid is not None else {"name": cname}
                    )
                    if not _python_is_club_match(cat_entry, target_obj):
                        self.log_issue(
                            "transfer_destination",
                            puzzle_num,
                            "ERROR",
                            f"FootyUI.isClubMatch parity failure for {label} '{cname}' against catalog club '{cat_entry['name']}'",
                            "club",
                            cname,
                        )
            for acc_club in tr.get("accepted_clubs") or []:
                if not acc_club:
                    continue
                self.ensure_club_exists(acc_club, "transfer_destination", puzzle_num)
                if not self.is_selectable_club_match(acc_club):
                    self.log_issue(
                        "transfer_destination",
                        puzzle_num,
                        "ERROR",
                        f"Transfer accepted_clubs entry '{acc_club}' cannot match any selectable club in all_clubs.json",
                        "club",
                        acc_club,
                    )
            summary_lines.append(
                f"- Career Transfer: From '{fc}' to '{tc}' | Year/Date: {dt} | Fee: €{fee:,.0f}"
            )

        # Requirement 1: Check years and fees as well as clubs
        question = (
            f"Verify the career path for {p_name}: Did they play for these clubs in this chronological order, "
            f"and are the transfer years and fees historically accurate?"
        )
        summary_str = f"Player: {p_name}\n" + "\n".join(summary_lines)
        return (
            question,
            summary_str,
            {"type": "transfer_destination", "player": p_name, "transfers": transfers},
        )

    def audit_top_scorers(self, puzzle_num):
        game_data, _ = load_top_scorers(puzzle_num)
        if not game_data:
            self.log_issue("top_scorers", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        name = game_data.get("name", "")
        scorers = game_data.get("scorers", [])

        if not name:
            self.log_issue("top_scorers", puzzle_num, "ERROR", "Empty competition/team target name")
        else:
            target_label_issue = _find_unnormalized_club_label_issue(name)
            if target_label_issue:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Top Scorers target title {target_label_issue}",
                )
        if len(scorers) < 10:
            self.log_issue(
                "top_scorers",
                puzzle_num,
                "ERROR",
                f"Only {len(scorers)} scorers present (minimum 10 required)",
            )

        is_club_era = "(2012–2026)" in name or "(2012-2026)" in name
        seen_player_names = {}
        seen_player_ids = set()
        rows_goals_gt_apps = 0
        rows_goals_ge_apps = 0
        synthetic_app_rows = 0
        total_goals = 0
        total_apps = 0
        max_goals = 0

        summary_lines = []
        for sc in scorers:
            p_id = sc.get("player_id")
            p_name = sc.get("player_name", "")
            club = sc.get("club_name", "")
            raw_goals = sc.get("goals", 0)
            raw_apps = sc.get("appearances", 0)
            goals = int(raw_goals) if raw_goals not in (None, "") else 0
            apps = int(raw_apps) if raw_apps not in (None, "") else 0
            nat = sc.get("nationality", "")
            is_override = self._is_approved_override("top_scorers", puzzle_num, "scorers", p_name)

            if not (is_override and apps == 0):
                if goals > apps:
                    rows_goals_gt_apps += 1
                if goals >= apps:
                    rows_goals_ge_apps += 1

            total_goals += goals
            total_apps += apps
            if goals > max_goals:
                max_goals = goals

            if not p_name:
                self.log_issue("top_scorers", puzzle_num, "ERROR", "Empty scorer player name")
            else:
                self.ensure_player_exists(p_name, "top_scorers", puzzle_num, nationality=nat)
                norm_p = normalize_search_text(p_name)
                norm_pid = normalize_entity_id(p_id)
                pid_token = (
                    str(norm_pid)
                    if norm_pid is not None
                    and (not self.players_by_id or str(norm_pid) in self.players_by_id)
                    else None
                )
                if norm_p in seen_player_names:
                    prev_pids = seen_player_names[norm_p]
                    if pid_token is None or None in prev_pids or pid_token in prev_pids:
                        self.log_issue(
                            "top_scorers",
                            puzzle_num,
                            "ERROR",
                            f"Duplicate scorer player_name '{p_name}' on Top Scorers board",
                            "player",
                            p_name,
                        )
                    else:
                        prev_pids.add(pid_token)
                else:
                    seen_player_names[norm_p] = {pid_token}

            if p_id is None or str(p_id).strip() == "":
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Missing player_id for scorer '{p_name}'",
                    "player",
                    p_name,
                )
            else:
                pid_key = str(p_id).strip()
                if pid_key in seen_player_ids:
                    self.log_issue(
                        "top_scorers",
                        puzzle_num,
                        "ERROR",
                        f"Duplicate scorer player_id '{pid_key}' ({p_name}) on Top Scorers board",
                        "player",
                        p_name,
                    )
                else:
                    seen_player_ids.add(pid_key)
                self.verify_player_id_in_catalog(p_id, p_name, "top_scorers", puzzle_num)
                cat_player = self.players_by_id.get(pid_key)
                if cat_player is not None:
                    row_nat = normalize_nationality(nat) if nat else ""
                    cat_nat_raw = str(cat_player.get("Nationality") or "").strip()
                    cat_nat = normalize_nationality(cat_nat_raw) if cat_nat_raw else ""
                    if row_nat and cat_nat and row_nat != cat_nat and not is_override:
                        self.log_issue(
                            "top_scorers",
                            puzzle_num,
                            "ERROR",
                            f"Scorer '{p_name}' (player_id={pid_key}) nationality '{nat}' "
                            f"disagrees with all_players.json '{cat_nat_raw}'",
                            "player",
                            p_name,
                        )
                    cat_pos = str(cat_player.get("Position") or "").strip()
                    if goals > 0 and cat_pos.lower() == "goalkeeper":
                        self.log_issue(
                            "top_scorers",
                            puzzle_num,
                            "ERROR",
                            f"Scorer '{p_name}' (player_id={pid_key}, {goals} goals) "
                            f"maps to Goalkeeper entry in all_players.json",
                            "player",
                            p_name,
                        )

            if goals < 0:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Negative goals ({goals}) for scorer '{p_name}'",
                    "player",
                    p_name,
                )
            if apps < 0:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Negative appearances ({apps}) for scorer '{p_name}'",
                    "player",
                    p_name,
                )
            if apps == 0 and goals > 0 and not is_override:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Scorer '{p_name}' has {goals} goals with 0 appearances",
                    "player",
                    p_name,
                )
            elif apps > 0 and goals > apps:
                severity = "ERROR" if goals > apps * 3 else "WARNING"
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    severity,
                    f"Scorer '{p_name}' has goals ({goals}) > appearances ({apps})",
                    "player",
                    p_name,
                )

            if goals >= 50 and apps == max(goals * 2, 100):
                synthetic_app_rows += 1

            if not is_club_era and not is_override and (apps > 65 or goals > 75):
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Implausible single-season totals on '{name}' for scorer '{p_name}': "
                    f"{goals} goals in {apps} appearances (caps: goals <= 75, appearances <= 65)",
                    "player",
                    p_name,
                )

            if goals >= 50 and p_id is not None and str(p_id).strip() != "":
                dup_key = (str(p_id).strip(), goals, apps)
                prev_seen = self._top_scorers_seen_high_totals.get(dup_key)
                if prev_seen is None:
                    self._top_scorers_seen_high_totals[dup_key] = (puzzle_num, name)
                elif prev_seen[1] != name:
                    self.log_issue(
                        "top_scorers",
                        puzzle_num,
                        "ERROR",
                        f"Cross-board career-total duplication for '{p_name}' "
                        f"(player_id={dup_key[0]}, {goals} goals, {apps} appearances) "
                        f"on '{name}': verbatim match with '{prev_seen[1]}' (puzzle #{prev_seen[0]})",
                        "player",
                        p_name,
                    )

            if club and not (is_override and club == "Unknown"):
                club_label_issue = _find_unnormalized_club_label_issue(club)
                if club_label_issue:
                    self.log_issue(
                        "top_scorers",
                        puzzle_num,
                        "ERROR",
                        f"Scorer '{p_name}' club_name {club_label_issue}",
                    )
                self.ensure_club_exists(club, "top_scorers", puzzle_num)

            summary_lines.append(f"- {p_name} ({club}, {nat}) — Goals: {goals}, Apps: {apps}")

        if synthetic_app_rows >= 2:
            self.log_issue(
                "top_scorers",
                puzzle_num,
                "ERROR",
                f"Synthetic appearance counts detected on board '{name}': "
                f"{synthetic_app_rows}/{len(scorers)} rows match appearances == max(goals * 2, 100) "
                f"with goals >= 50",
            )

        # Guard against corrupted appearance aggregation (e.g. pre-filtering goals > 0 before counting apps)
        if is_club_era:
            if rows_goals_gt_apps >= 2 or rows_goals_ge_apps >= 3:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Corrupted appearance counts on club-era board '{name}': "
                    f"{rows_goals_gt_apps}/{len(scorers)} rows have goals > appearances "
                    f"({rows_goals_ge_apps}/{len(scorers)} have goals >= appearances)",
                )
        elif rows_goals_ge_apps >= 6:
            self.log_issue(
                "top_scorers",
                puzzle_num,
                "ERROR",
                f"Corrupted appearance counts on seasonal board '{name}': "
                f"{rows_goals_ge_apps}/{len(scorers)} rows have goals >= appearances",
            )

        # Guard against UEFA-only totals under a full (2012–2026) club-era label
        if is_club_era and len(scorers) >= 10:
            club_base = name.replace("(2012–2026)", "").replace("(2012-2026)", "").strip().lower()
            major_non_big5_clubs = {
                "ajax",
                "benfica",
                "porto",
                "psv eindhoven",
                "sporting cp",
                "galatasaray",
                "fenerbahce",
                "besiktas",
                "celtic",
                "rangers",
                "feyenoord",
                "krasnodar",
                "zenit",
                "shakhtar donetsk",
                "club brugge",
                "anderlecht",
                "olympiacos",
                "copenhagen",
            }
            uncovered_league_markers = (
                "red bull salzburg",
                "young boys",
                "dinamo zagreb",
                "red star belgrade",
                "fcsb",
                "viktoria plzen",
                "bodø/glimt",
            )
            if any(marker in club_base for marker in uncovered_league_markers):
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Club-era board '{name}' belongs to a domestic league without full post-2012 coverage (UEFA-only totals)",
                )
            elif total_apps < 180 or (
                club_base in major_non_big5_clubs and (max_goals < 25 or total_goals < 150)
            ):
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"UEFA-only totals suspected for club-era board '{name}' "
                    f"(top scorer {max_goals} goals, total {total_goals} goals across {total_apps} appearances)",
                )

        # Tier 1 check: club-era boards must disclose domestic top-flight & UEFA-only competition scope
        competition_scope = str(game_data.get("competition_scope") or "").strip()
        if is_club_era:
            scope_lower = competition_scope.lower()
            if not competition_scope or (
                "top-flight" not in scope_lower and "uefa" not in scope_lower
            ):
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Club-era board '{name}' is missing top-flight/UEFA competition_scope label",
                )

        # Tier 1 check: club-era minimum 10th-place cutoff threshold (> 10 goals for newly scheduled boards)
        cutoff_goals = (
            int(scorers[-1].get("goals") or 0)
            if len(scorers) >= 10 and scorers[-1].get("goals") not in (None, "")
            else 0
        )
        if is_club_era and len(scorers) >= 10:
            if cutoff_goals <= 0:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Club-era board '{name}' has invalid 10th-place cutoff ({cutoff_goals} goals)",
                )
            elif cutoff_goals <= 10:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR" if puzzle_num > 360 else "WARNING",
                    f"Club-era board '{name}' has 10th-place cutoff <= 10 goals ({cutoff_goals}g)",
                )

        # Tier 1 check: tied-at-10th scorer completeness and validity
        tied_valid = game_data.get("tied_valid_scorers")
        if tied_valid is not None and not isinstance(tied_valid, list):
            self.log_issue(
                "top_scorers",
                puzzle_num,
                "ERROR",
                f"Invalid tied_valid_scorers field on board '{name}' (expected list)",
            )
            tied_valid = []
        tied_list = tied_valid if isinstance(tied_valid, list) else []
        present_tied_pids = set()
        present_tied_names = set()
        for t_sc in tied_list:
            if not isinstance(t_sc, dict):
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Malformed tied_valid_scorers entry on board '{name}'",
                )
                continue
            t_pid = t_sc.get("player_id")
            t_name = str(t_sc.get("player_name") or "").strip()
            t_goals = int(t_sc.get("goals") or 0) if t_sc.get("goals") not in (None, "") else 0
            if not t_name:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Empty player_name in tied_valid_scorers on board '{name}'",
                )
            else:
                present_tied_names.add(normalize_search_text(t_name))
            if t_pid is None or str(t_pid).strip() == "":
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Missing player_id for tied scorer '{t_name}' on board '{name}'",
                    "player",
                    t_name,
                )
            else:
                t_pid_key = str(t_pid).strip()
                if t_pid_key in seen_player_ids:
                    self.log_issue(
                        "top_scorers",
                        puzzle_num,
                        "ERROR",
                        f"Tied scorer '{t_name}' (player_id={t_pid_key}) duplicates primary top-10 row on '{name}'",
                        "player",
                        t_name,
                    )
                present_tied_pids.add(t_pid_key)
                self.verify_player_id_in_catalog(t_pid, t_name, "top_scorers", puzzle_num)
            if cutoff_goals > 0 and t_goals != cutoff_goals:
                self.log_issue(
                    "top_scorers",
                    puzzle_num,
                    "ERROR",
                    f"Tied scorer '{t_name}' on '{name}' has {t_goals} goals != 10th-place cutoff ({cutoff_goals})",
                    "player",
                    t_name,
                )

        # Verify no known/expected tied-at-10th scorer is omitted from tied_valid_scorers
        expected_ties_by_target = {
            "Premier League 2017/18": [
                (171424, "Riyad Mahrez", 12),
                (91845, "Heung-min Son", 12),
            ],
            "UEFA Champions League 2018/19": [
                (148455, "Mohamed Salah", 5),
            ],
        }
        expected_for_board = list(expected_ties_by_target.get(name, ()))
        ties_artifact_path = os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "data",
            "top_scorers_ties.json",
        )
        if os.path.exists(ties_artifact_path):
            try:
                if not hasattr(self, "_cached_top_scorers_ties_days"):
                    with open(ties_artifact_path, encoding="utf-8") as f_ties:
                        ties_doc = json.load(f_ties)
                    self._cached_top_scorers_ties_days = (
                        ties_doc.get("days", {}) if isinstance(ties_doc, dict) else {}
                    )
                day_entry = self._cached_top_scorers_ties_days.get(str(puzzle_num), {})
                if (
                    isinstance(day_entry, dict)
                    and day_entry.get("selected_target") == name
                    and isinstance(day_entry.get("tied_valid_scorers"), list)
                ):
                    for exp in day_entry["tied_valid_scorers"]:
                        if isinstance(exp, dict) and exp.get("player_name"):
                            expected_for_board.append(
                                (
                                    exp.get("player_id"),
                                    str(exp.get("player_name")).strip(),
                                    int(exp.get("goals") or 0),
                                )
                            )
            except Exception:
                pass

        checked_expected = set()
        for exp_pid, exp_name, exp_goals in expected_for_board:
            exp_pid_key = str(exp_pid).strip() if exp_pid is not None else ""
            exp_norm = normalize_search_text(exp_name)
            dedup_tok = exp_pid_key or exp_norm
            if dedup_tok in checked_expected:
                continue
            checked_expected.add(dedup_tok)
            if cutoff_goals > 0 and exp_goals != cutoff_goals:
                continue
            if (exp_pid_key and exp_pid_key in seen_player_ids) or exp_norm in seen_player_names:
                continue
            if (exp_pid_key and exp_pid_key in present_tied_pids) or exp_norm in present_tied_names:
                continue
            self.log_issue(
                "top_scorers",
                puzzle_num,
                "ERROR",
                f"Omitted tied-at-10th scorer '{exp_name}' (player_id={exp_pid_key or 'unknown'}, "
                f"{cutoff_goals} goals) on board '{name}'",
                "player",
                exp_name,
            )

        question = f"Are these the top scorers for {name}?"
        summary_str = f"Competition / Target: {name}\n" + "\n".join(summary_lines)
        return question, summary_str, {"type": "standard"}

    def audit_club_connect(self, puzzle_num):
        game_data, _ = load_club_connect(puzzle_num)
        if not game_data:
            self.log_issue("club_connect", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        club = game_data.get("club", "")
        players = game_data.get("players", [])

        if not club:
            self.log_issue("club_connect", puzzle_num, "ERROR", "Empty answer club")
        else:
            self.ensure_club_exists(club, "club_connect", puzzle_num)
        for acc_club in game_data.get("accepted_clubs") or []:
            if not acc_club:
                continue
            self.ensure_club_exists(acc_club, "club_connect", puzzle_num)
            if not self.is_selectable_club_match(acc_club):
                self.log_issue(
                    "club_connect",
                    puzzle_num,
                    "ERROR",
                    f"Club Connect accepted_clubs entry '{acc_club}' cannot match any selectable club in all_clubs.json",
                    "club",
                    acc_club,
                )

        if len(players) < 5:
            self.log_issue(
                "club_connect",
                puzzle_num,
                "ERROR",
                f"Club Connect has fewer than 5 players ({len(players)})",
            )
        else:
            clue_fees = [round(float(p.get("transfer_fee", 0) or 0), 2) for p in players[:5]]
            if len(set(clue_fees)) == 1:
                self.log_issue(
                    "club_connect",
                    puzzle_num,
                    "ERROR",
                    f"Club Connect '{club}' has 5 identical transfer fees (€{clue_fees[0]:,.0f}), "
                    f"breaking least-to-most-expensive ordering",
                )

        summary_lines = []
        for p in players:
            p_name = p.get("player_name", "")
            fc = p.get("from_club_name", "")
            fee = p.get("transfer_fee", 0)
            if not p_name:
                self.log_issue("club_connect", puzzle_num, "ERROR", "Empty signing player name")
            else:
                self.ensure_player_exists(p_name, "club_connect", puzzle_num)
            if fc:
                self.ensure_club_exists(fc, "club_connect", puzzle_num)
            summary_lines.append(f"- {p_name} (Signed from {fc} for €{fee:,.0f})")

        question = f"Did all 5 of these players factually sign for {club}?"
        summary_str = f"Target Club: {club}\n" + "\n".join(summary_lines)
        return question, summary_str, {"type": "standard"}

    def _get_entity_senior_clubs_map(self):
        """
        Returns a read-only mapping {str(entity_id): frozenset[str]} of senior clubs
        (excluding non-Monaco country tokens) built from the shared three-source
        career club loader (.player_career_db.pkl, historical_careers.json, and
        data/player_career_stats_summary.json).
        """
        if hasattr(self, "_entity_senior_clubs_cache"):
            return self._entity_senior_clubs_cache
        clubs_by_pid = load_cached_career_club_index(PROJECT_ROOT)["entity_to_clubs"]
        self._entity_senior_clubs_cache = clubs_by_pid
        return clubs_by_pid

    def _get_entity_senior_club_keys_map(self):
        """
        Returns a cached mapping {str(entity_id): frozenset[str]} of normalized canonical
        club keys (via scripts.alias_utils.canonicalize_club_key) for deterministic
        career-club membership checks.
        """
        if hasattr(self, "_entity_senior_club_keys_cache"):
            return self._entity_senior_club_keys_cache
        from scripts.alias_utils import canonicalize_club_key

        clubs_by_pid = self._get_entity_senior_clubs_map()
        club_keys_by_pid = {
            str(pid_key).strip(): frozenset(canonicalize_club_key(c) for c in clubs if c)
            for pid_key, clubs in clubs_by_pid.items()
        }
        self._entity_senior_club_keys_cache = club_keys_by_pid
        return club_keys_by_pid

    def _verify_shared_club_career_membership(
        self,
        game_id,
        puzzle_num,
        club_label,
        player_a_id,
        player_a_name,
        player_b_id,
        player_b_name,
        *,
        context_label="",
    ):
        """Verify via canonical player_id and club key that both players played for club_label."""
        if not club_label:
            return
        from scripts.alias_utils import canonicalize_club_key

        ckey = canonicalize_club_key(club_label)
        if not ckey:
            return
        club_keys_by_pid = self._get_entity_senior_club_keys_map()
        if not club_keys_by_pid:
            return
        for raw_pid, pname in ((player_a_id, player_a_name), (player_b_id, player_b_name)):
            pid_str = "" if raw_pid is None else str(raw_pid).strip()
            if not pid_str:
                continue
            known_clubs = club_keys_by_pid.get(pid_str)
            if known_clubs is not None and ckey not in known_clubs:
                self.log_issue(
                    game_id,
                    puzzle_num,
                    "ERROR",
                    f"{context_label}shared club '{club_label}' is not in career clubs for "
                    f"'{pname}' (player_id={pid_str})",
                    "club",
                    club_label,
                )

    @staticmethod
    def _fuzzy_legend_name_match(name_a, name_b):
        """
        Returns match reason ('token-reordered', 'mononym', 'prefix/transliterated',
        'transliterated') when two normalized player names are fuzzy variants of the same
        person, or None otherwise. Exact matches are already caught by exact key checks.
        """
        from difflib import SequenceMatcher

        na = normalize_search_text(name_a)
        nb = normalize_search_text(name_b)
        if not na or not nb or na == nb:
            return None
        ta = na.split()
        tb = nb.split()
        if len(ta) >= 2 and sorted(ta) == sorted(tb):
            return "token-reordered"
        if len(ta) == 1 and len(tb) >= 2 and (tb[0] == ta[0] or tb[-1] == ta[0]):
            return "mononym"
        if len(tb) == 1 and len(ta) >= 2 and (ta[0] == tb[0] or ta[-1] == tb[0]):
            return "mononym"
        if len(ta) == len(tb) and len(ta) >= 2:
            surname_ok = ta[-1] == tb[-1] or SequenceMatcher(None, ta[-1], tb[-1]).ratio() >= 0.80
            first_ok = (
                ta[0].startswith(tb[0])
                or tb[0].startswith(ta[0])
                or SequenceMatcher(None, ta[0], tb[0]).ratio() >= 0.75
            )
            if surname_ok and first_ok:
                return "prefix/transliterated"
        if len(ta) == 1 and len(tb) == 1 and SequenceMatcher(None, na, nb).ratio() >= 0.85:
            return "transliterated"
        return None

    def _audit_fuzzy_custom_legend_collisions(self, precomputed=None):
        """
        Flags custom:player:* entries in all_players.json that share nationality, >= 2 senior
        clubs, and a token-reordered, mononym, prefix, or transliterated name match with a
        numeric Transfermarkt player_id.
        """
        if precomputed is not None:
            clubs_by_pid, numeric_by_nat_club, numeric_info_by_key, custom_entries = precomputed
            if not clubs_by_pid or not custom_entries:
                return
        else:
            clubs_by_pid = self._get_entity_senior_clubs_map()
            if not clubs_by_pid:
                return

            numeric_by_nat_club = {}
            numeric_info_by_key = {}
            custom_entries = []
            nat_cache = {}

            for idx, p in enumerate(self.all_players):
                if not isinstance(p, dict):
                    continue
                pid = p.get("player_id")
                name = p.get("Name", "")
                nat = p.get("Nationality", "")
                if not name or not nat:
                    continue
                norm_nat = nat_cache.get(nat)
                if norm_nat is None:
                    norm_nat = canonicalize_country(nat).strip().lower()
                    nat_cache[nat] = norm_nat
                if not norm_nat:
                    continue
                pid_key = str(pid)
                if is_numeric_entity_id(pid):
                    n_clubs = clubs_by_pid.get(pid_key)
                    if not n_clubs or len(n_clubs) < 2:
                        continue
                    numeric_info_by_key[pid_key] = (pid, name, n_clubs)
                    for club in n_clubs:
                        numeric_by_nat_club.setdefault((norm_nat, club), []).append(pid_key)
                elif isinstance(pid, str) and pid.startswith("custom:player:"):
                    custom_entries.append((idx, pid, pid_key, name, norm_nat))

        for idx, cpid, cpid_key, cname, cnat in custom_entries:
            c_clubs = clubs_by_pid.get(cpid_key)
            if not c_clubs or len(c_clubs) < 2:
                continue
            overlap_counts = {}
            for club in c_clubs:
                for npid_key in numeric_by_nat_club.get((cnat, club), ()):
                    overlap_counts[npid_key] = overlap_counts.get(npid_key, 0) + 1

            for npid_key, count in overlap_counts.items():
                if count < 2:
                    continue
                npid, nname, n_clubs = numeric_info_by_key[npid_key]
                reason = self._fuzzy_legend_name_match(cname, nname)
                if not reason:
                    continue
                overlap = sorted(c_clubs & n_clubs)
                self.log_issue(
                    "master_entities",
                    0,
                    "ERROR",
                    f"all_players.json[{idx}] ('{cname}', {cnat}): custom player_id '{cpid}' "
                    f"has fuzzy ({reason}) legend collision with numeric player_id {npid} "
                    f"('{nname}') sharing {len(overlap)} senior clubs {overlap[:4]}",
                    "player",
                    cname,
                )

    def _get_player_id_nationality_map(self):
        """Lazily maps str(player_id) -> canonical nationality from self.all_players."""
        if hasattr(self, "_pid_to_nationality_cache"):
            return self._pid_to_nationality_cache
        shared_map = getattr(self, "_pid_to_nationality", None)
        if (
            shared_map is not None
            and getattr(self, "all_players", None)
            is getattr(self, "_player_indexes_list_ref", None)
            and len(self.all_players) == getattr(self, "_player_indexes_all_players_len", -1)
        ):
            self._pid_to_nationality_cache = shared_map
            return shared_map
        mapping = {}
        nat_cache = {}
        for p in self.all_players:
            if not isinstance(p, dict) or p.get("player_id") is None:
                continue
            raw_nat = (p.get("Nationality") or "").strip()
            if not raw_nat:
                continue
            nat = nat_cache.get(raw_nat)
            if nat is None:
                nat = normalize_nationality(raw_nat, root_dir=PROJECT_ROOT)
                nat_cache[raw_nat] = nat
            if nat:
                mapping[str(p["player_id"]).strip()] = nat
        self._pid_to_nationality_cache = mapping
        return mapping

    def _get_club_alias_maps(self):
        """Lazily load (alias_map, norm_alias_map) from data/aliases_config.json."""
        from scripts.alias_utils import (
            build_normalized_club_alias_map,
            get_club_alias_map,
            load_aliases_config,
        )

        cfg = load_aliases_config()
        cfg_id = id(cfg)
        cached = getattr(self, "_club_alias_maps_cache", None)
        if cached is not None and cached[0] == cfg_id:
            return cached[1], cached[2]
        alias_map = get_club_alias_map(cfg)
        norm_alias_map = build_normalized_club_alias_map(alias_map)
        self._club_alias_maps_cache = (cfg_id, alias_map, norm_alias_map)
        return alias_map, norm_alias_map

    def _get_club_catalog_indexes(self):
        """Return up-to-date club catalog indexes, rebuilding lazily if self.all_clubs was replaced."""
        all_clubs = getattr(self, "all_clubs", None) or []
        if (
            getattr(self, "_club_indexes_bundle", None) is None
            or getattr(self, "_club_indexes_list_ref", None) is not all_clubs
            or getattr(self, "_club_indexes_all_clubs_len", None) != len(all_clubs)
        ):
            bundle = _build_verifier_club_index_bundle(all_clubs)
            self._club_indexes_bundle = bundle
            self._club_indexes_list_ref = all_clubs
            self._club_indexes_all_clubs_len = len(all_clubs)
            self.primary_clubs_by_name = bundle["primary_clubs_by_name"]
            self.primary_clubs_by_canon = bundle["primary_clubs_by_canon"]
            self.primary_clubs_by_norm = bundle["primary_clubs_by_norm"]
            self.primary_clubs_by_alias_norm = bundle["primary_clubs_by_alias_norm"]
            self.club_primary_names = bundle["club_primary_names"]
        return self._club_indexes_bundle

    def _canonicalize_club_token(self, club_name):
        """Return (canonical_name, is_non_canonical) for a club token via the authoritative canonicalizer
        and all_clubs.json canonical names and aliases."""
        from scripts.alias_utils import canonicalize_club_name, normalize_search_text

        raw = str(club_name or "").strip()
        if not raw:
            return "", False
        if raw in self.canonical_nationalities and raw != "Monaco":
            return raw, False
        alias_map, norm_alias_map = self._get_club_alias_maps()
        canon = canonicalize_club_name(
            raw,
            alias_map=alias_map,
            normalized_alias_map=norm_alias_map,
            filter_youth=False,
            filter_non_clubs=False,
            use_config_aliases=True,
        )
        resolved = canon or raw
        club_idx = self._get_club_catalog_indexes()
        primary_by_name = club_idx["primary_clubs_by_name"]
        if primary_by_name and resolved not in primary_by_name:
            primary_by_norm = club_idx["primary_clubs_by_norm"]
            primary_by_alias_norm = club_idx["primary_clubs_by_alias_norm"]
            for candidate in (resolved, raw):
                c_norm = normalize_search_text(candidate)
                if not c_norm:
                    continue
                entry = primary_by_norm.get(c_norm) or primary_by_alias_norm.get(c_norm)
                if entry and entry.get("name"):
                    resolved = entry["name"]
                    break
        return resolved, resolved != raw

    def audit_player_chain(self, puzzle_num):
        game_data, _ = load_player_chain(puzzle_num, include_rarity=False)
        if not game_data:
            self.log_issue("player_chain", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        target = game_data.get("target_player", "")
        target_player_id = game_data.get("target_player_id")
        steps = game_data.get("steps", [])

        if not target:
            self.log_issue("player_chain", puzzle_num, "ERROR", "Empty target player")
        else:
            self.ensure_player_exists(
                target,
                "player_chain",
                puzzle_num,
                nationality=game_data.get("target_nationality", ""),
            )
            self.verify_player_id_in_catalog(target_player_id, target, "player_chain", puzzle_num)

        if not steps:
            self.log_issue("player_chain", puzzle_num, "ERROR", "Player Chain has 0 steps")

        from build_player_chain_datasets import clean_club_name

        if "_normalized_player_name_cache" not in self.__dict__:
            self._init_instance_caches()
        summary_lines = []
        step_combos = []
        target_norm = self._normalize_player_name_cached(target) if target else ""
        canonical_countries = self.canonical_nationalities
        norm_name_cache = self._normalized_player_name_cache
        prev_valid_len = None
        prev_valid_set = None
        prev_valid_id_keys = None
        seen_canonical_clubs = {}
        for st in steps:
            s_num = st.get("step_number", 1)
            club = st.get("club", "")
            valid = st.get("valid_players", [])
            active_clubs = st.get("active_clubs", [club])

            if club:
                self.ensure_club_exists(club, "player_chain", puzzle_num)
                canon_club, is_non_canon = self._canonicalize_club_token(club)
                if is_non_canon:
                    self.log_issue(
                        "player_chain",
                        puzzle_num,
                        "ERROR",
                        f"Step {s_num} uses non-canonical club '{club}' (expected '{canon_club}')",
                        "club",
                        club,
                    )
                if not (club in canonical_countries and club != "Monaco") and canon_club:
                    if canon_club in seen_canonical_clubs:
                        prev_s, prev_raw = seen_canonical_clubs[canon_club]
                        self.log_issue(
                            "player_chain",
                            puzzle_num,
                            "ERROR",
                            f"Step {s_num} repeats canonical club '{canon_club}' "
                            f"('{club}' duplicates step {prev_s} '{prev_raw}')",
                            "club",
                            club,
                        )
                    else:
                        seen_canonical_clubs[canon_club] = (s_num, club)

            if isinstance(active_clubs, list):
                active_seen_canons = set()
                for ac in active_clubs:
                    if not ac or (ac in canonical_countries and ac != "Monaco"):
                        continue
                    ac_canon, ac_non_canon = self._canonicalize_club_token(ac)
                    if ac_non_canon and ac != club:
                        self.log_issue(
                            "player_chain",
                            puzzle_num,
                            "ERROR",
                            f"Step {s_num} active_clubs contains non-canonical club '{ac}' "
                            f"(expected '{ac_canon}')",
                            "club",
                            ac,
                        )
                    if ac_canon:
                        if ac_canon in active_seen_canons:
                            self.log_issue(
                                "player_chain",
                                puzzle_num,
                                "ERROR",
                                f"Step {s_num} active_clubs repeats canonical club '{ac_canon}'",
                                "club",
                                ac,
                            )
                        active_seen_canons.add(ac_canon)

            # Tier 1 .player_career_db.pkl club-key and pool-parity audit
            if getattr(self, "check_pool_parity", False):
                pc_c2e, _pc_ename, pc_eclubs = self._get_career_db_entities()
                if pc_c2e:
                    step_club_keys = []
                    if club and not (club in canonical_countries and club != "Monaco"):
                        step_club_keys.append(club)
                    if isinstance(active_clubs, list):
                        for ac in active_clubs:
                            if ac and not (ac in canonical_countries and ac != "Monaco"):
                                if ac not in step_club_keys:
                                    step_club_keys.append(ac)
                    for ck in step_club_keys:
                        if ck not in pc_c2e:
                            self.log_issue(
                                "player_chain",
                                puzzle_num,
                                "ERROR",
                                f"Step {s_num} club key '{ck}' is absent from .player_career_db.pkl",
                                "club",
                                ck,
                            )
                    if step_club_keys:
                        norm_tpid = normalize_entity_id(target_player_id)
                        if norm_tpid is not None:
                            t_pkl_clubs = pc_eclubs.get(norm_tpid, ())
                            missing_t_pkl = [ck for ck in step_club_keys if ck not in t_pkl_clubs]
                            if missing_t_pkl:
                                self.log_issue(
                                    "player_chain",
                                    puzzle_num,
                                    "ERROR",
                                    f"Step {s_num} career-DB parity mismatch: target_player '{target}' "
                                    f"(player_id={target_player_id}) lacks senior club(s) {missing_t_pkl} "
                                    f"in .player_career_db.pkl",
                                    "player",
                                    target,
                                )
                        step_vids = st.get("valid_player_ids")
                        if isinstance(step_vids, list) and len(step_vids) == len(valid):
                            for vp, vpid in zip(valid, step_vids):
                                if self._is_approved_override(
                                    "player_chain", puzzle_num, f"step:{s_num}", vp
                                ):
                                    continue
                                norm_vpid = normalize_entity_id(vpid)
                                v_pkl_clubs = (
                                    pc_eclubs.get(norm_vpid, ()) if norm_vpid is not None else ()
                                )
                                missing_v_pkl = [
                                    ck for ck in step_club_keys if ck not in v_pkl_clubs
                                ]
                                if missing_v_pkl:
                                    self.log_issue(
                                        "player_chain",
                                        puzzle_num,
                                        "ERROR",
                                        f"Step {s_num} career-DB parity mismatch: player '{vp}' "
                                        f"(player_id={vpid}) lacks senior club(s) {missing_v_pkl} "
                                        f"in .player_career_db.pkl",
                                        "player",
                                        vp,
                                    )

            if not valid or len(valid) == 0:
                self.log_issue(
                    "player_chain", puzzle_num, "ERROR", f"Step {s_num} has 0 valid players"
                )
            else:
                if prev_valid_len is not None and len(valid) > prev_valid_len:
                    self.log_issue(
                        "player_chain",
                        puzzle_num,
                        "ERROR",
                        f"Step {s_num} valid_players pool increased from {prev_valid_len} to {len(valid)} (must be non-increasing)",
                    )
                valid_norms = set()
                for vp in valid:
                    self.ensure_player_exists(vp, "player_chain", puzzle_num)
                    vp_norm = norm_name_cache.get(vp)
                    if vp_norm is None:
                        vp_norm = self._normalize_player_name_cached(vp)
                    valid_norms.add(vp_norm)
                valid_ids = st.get("valid_player_ids")
                if not isinstance(valid_ids, list) or len(valid_ids) != len(valid):
                    self.log_issue(
                        "player_chain",
                        puzzle_num,
                        "ERROR",
                        f"Step {s_num} valid_player_ids count ({len(valid_ids) if isinstance(valid_ids, list) else 0}) "
                        f"does not match valid_players count ({len(valid)})",
                    )
                    prev_valid_id_keys = None
                else:
                    valid_id_keys = set()
                    step_id_to_names = {}
                    country_constraints = [
                        c for c in active_clubs if c in canonical_countries and c != "Monaco"
                    ]
                    club_constraints = [
                        clean_club_name(c) or c
                        for c in active_clubs
                        if not (c in canonical_countries and c != "Monaco")
                    ]
                    pid_to_nat = (
                        self._get_player_id_nationality_map() if country_constraints else {}
                    )
                    ab_ref_data = _get_anyone_but_ref_data() if club_constraints else None
                    for vp, vpid in zip(valid, valid_ids):
                        self.verify_player_id_in_catalog(vpid, vp, "player_chain", puzzle_num)
                        if vpid is not None and str(vpid).strip():
                            vpid_key = str(vpid).strip()
                            valid_id_keys.add(vpid_key)
                            step_id_to_names.setdefault(vpid_key, []).append(vp)
                            if (
                                country_constraints
                                and vpid_key in pid_to_nat
                                and not self._is_approved_override(
                                    "player_chain", puzzle_num, f"step:{s_num}", vp
                                )
                            ):
                                p_nat = pid_to_nat[vpid_key]
                                for ct in country_constraints:
                                    if not is_entity_allowed_for_country(
                                        vpid_key,
                                        ct,
                                        canonical_nationality=p_nat,
                                        root_dir=PROJECT_ROOT,
                                    ):
                                        self.log_issue(
                                            "player_chain",
                                            puzzle_num,
                                            "ERROR",
                                            f"Step {s_num} wrong-country answer '{vp}' "
                                            f"(player_id={vpid_key}, nationality='{p_nat}') "
                                            f"on national-team step '{ct}'",
                                            "player",
                                            vp,
                                        )
                            if (
                                club_constraints
                                and ab_ref_data is not None
                                and not self._is_approved_override(
                                    "player_chain", puzzle_num, f"step:{s_num}", vp
                                )
                            ):
                                norm_vpid = normalize_entity_id(vpid)
                                norm_vpid_key = (
                                    str(norm_vpid) if norm_vpid is not None else vpid_key
                                )
                                v_clubs = self._get_pid_clubs_cached(norm_vpid_key, ab_ref_data)
                                missing_clubs = [c for c in club_constraints if c not in v_clubs]
                                if missing_clubs:
                                    self.log_issue(
                                        "player_chain",
                                        puzzle_num,
                                        "ERROR",
                                        f"Step {s_num} answer '{vp}' (player_id={vpid_key}) "
                                        f"is not club-verified for {missing_clubs}",
                                        "player",
                                        vp,
                                    )
                    target_pid_key = (
                        str(target_player_id).strip()
                        if target_player_id is not None and str(target_player_id).strip()
                        else ""
                    )
                    if target_pid_key and target_pid_key not in valid_id_keys:
                        self.log_issue(
                            "player_chain",
                            puzzle_num,
                            "ERROR",
                            f"Step {s_num} valid_player_ids does not include target_player_id '{target_pid_key}' for '{target}'",
                            "player",
                            target,
                        )
                    if prev_valid_id_keys is not None and not valid_id_keys.issubset(
                        prev_valid_id_keys
                    ):
                        added_ids = sorted(
                            aid
                            for aid in (valid_id_keys - prev_valid_id_keys)
                            if not any(
                                self._is_approved_override(
                                    "player_chain", puzzle_num, f"step:{s_num}", nm
                                )
                                for nm in step_id_to_names.get(aid, ())
                            )
                        )
                        if added_ids:
                            self.log_issue(
                                "player_chain",
                                puzzle_num,
                                "ERROR",
                                f"Step {s_num} breaks valid_player_ids subset monotonicity: player_ids not in previous step: {added_ids[:5]}",
                            )
                    prev_valid_id_keys = valid_id_keys
                if target_norm and target_norm not in valid_norms:
                    self.log_issue(
                        "player_chain",
                        puzzle_num,
                        "ERROR",
                        f"Step {s_num} valid_players pool does not include target_player '{target}'",
                    )

                valid_set = set(valid)
                if target and target not in valid_set:
                    self.log_issue(
                        "player_chain",
                        puzzle_num,
                        "ERROR",
                        f"Step {s_num} omits exact-match target_player '{target}' from valid_players",
                        "player",
                        target,
                    )
                if prev_valid_set is not None and not valid_set.issubset(prev_valid_set):
                    added_players = sorted(
                        ap
                        for ap in (valid_set - prev_valid_set)
                        if not self._is_approved_override(
                            "player_chain", puzzle_num, f"step:{s_num}", ap
                        )
                    )
                    if added_players:
                        self.log_issue(
                            "player_chain",
                            puzzle_num,
                            "ERROR",
                            f"Step {s_num} breaks subset monotonicity: players not in previous step: {added_players[:5]}",
                        )
                prev_valid_set = valid_set
            prev_valid_len = len(valid) if isinstance(valid, list) else 0

            # Tier-1 entity-ID single-entity Frankencareer check on Player Chain target_player
            if target and active_clubs:
                step_club_constraints = [
                    clean_club_name(c) or c
                    for c in active_clubs
                    if not (c in canonical_countries and c != "Monaco")
                ]
                norm_target_pid = normalize_entity_id(target_player_id)
                if step_club_constraints and norm_target_pid is not None:
                    ab_ref_data = _get_anyone_but_ref_data()
                    t_clubs = self._get_pid_clubs_cached(str(norm_target_pid), ab_ref_data)
                    missing_t_clubs = [c for c in step_club_constraints if c not in t_clubs]
                    if missing_t_clubs:
                        self.log_issue(
                            "player_chain",
                            puzzle_num,
                            "ERROR",
                            f"Step {s_num} target_player '{target}' (player_id={norm_target_pid}) "
                            f"is not club-verified for {missing_t_clubs} in active_clubs {active_clubs}",
                            "player",
                            target,
                        )
                elif active_clubs:
                    c2e, _ename, _eclubs = self._get_career_db_entities()
                    if c2e and all(c in c2e for c in active_clubs):
                        t_norm = normalize_search_text(target)
                        norm_name_to_eids = self._get_career_db_norm_name_to_eids()
                        has_single_entity = any(
                            all(eid in c2e[c] for c in active_clubs)
                            for eid in norm_name_to_eids.get(t_norm, ())
                        )
                        if not has_single_entity:
                            self.log_issue(
                                "player_chain",
                                puzzle_num,
                                "ERROR",
                                f"Step {s_num} multi-entity Frankencareer target_player '{target}': "
                                f"no single entity_id satisfies all active_clubs {active_clubs}",
                                "player",
                                target,
                            )

            summary_lines.append(
                f"- Step {s_num}: Clubs combination {active_clubs} ({len(valid)} qualifying players: e.g. {valid[:3]})"
            )
            step_combos.append(
                {"step_number": s_num, "active_clubs": active_clubs, "valid_players": valid}
            )

        question = (
            f"Did {target} play for the chain clubs and are the qualifying teammates accurate?"
        )
        summary_str = f"Target Player: {target}\n" + "\n".join(summary_lines)
        return (
            question,
            summary_str,
            {"type": "player_chain", "target": target, "steps": step_combos},
        )

    def _get_passport_fc_career_index(self):
        """Lazily load offline career club index and homonym lookup for Passport FC auditing."""
        if hasattr(self, "_passport_fc_career_index_cache"):
            return self._passport_fc_career_index_cache
        from build_passport_fc_datasets import load_offline_career_club_index

        entity_to_clubs, club_alias_norm = load_offline_career_club_index(PROJECT_ROOT)
        shared_homonyms = getattr(self, "_homonyms_by_norm_nat", None)
        shared_pid_to_nat = getattr(self, "_pid_to_nationality", None)
        if (
            shared_homonyms is not None
            and shared_pid_to_nat is not None
            and getattr(self, "all_players", None)
            is getattr(self, "_player_indexes_list_ref", None)
            and len(self.all_players) == getattr(self, "_player_indexes_all_players_len", -1)
        ):
            homonyms_by_norm_nat = shared_homonyms
            pid_to_nat = shared_pid_to_nat
        else:
            from scripts.alias_utils import normalize_entity_id, normalize_search_text

            homonyms_by_norm_nat = {}
            pid_to_nat = {}
            nat_cache = {}
            for p in self.all_players:
                if not isinstance(p, dict):
                    continue
                pid = normalize_entity_id(p.get("player_id"))
                name = (p.get("Name") or "").strip()
                raw_nat = (p.get("Nationality") or "").strip()
                if pid is None or not name or not raw_nat:
                    continue
                nat = nat_cache.get(raw_nat)
                if nat is None:
                    nat = normalize_nationality(raw_nat)
                    nat_cache[raw_nat] = nat
                if not nat:
                    continue
                pid_key = str(pid)
                pid_to_nat[pid_key] = nat
                nk = (normalize_search_text(name), nat)
                homonyms_by_norm_nat.setdefault(nk, set()).add(pid_key)
        self._passport_fc_career_index_cache = (
            entity_to_clubs,
            club_alias_norm,
            homonyms_by_norm_nat,
            pid_to_nat,
        )
        return self._passport_fc_career_index_cache

    def audit_passport_fc(self, puzzle_num):
        from build_passport_fc_datasets import normalize_passport_club_key
        from scripts.alias_utils import normalize_entity_id, normalize_search_text

        game_data, _ = load_passport_fc(puzzle_num)
        if not game_data:
            self.log_issue("passport_fc", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        club = game_data.get("club", "")
        steps = game_data.get("steps", [])

        if not club:
            self.log_issue("passport_fc", puzzle_num, "ERROR", "Empty club in Passport FC")
        else:
            self.ensure_club_exists(club, "passport_fc", puzzle_num)

        if not steps:
            self.log_issue("passport_fc", puzzle_num, "ERROR", "Passport FC has 0 steps")

        (
            entity_to_clubs,
            club_alias_norm,
            homonyms_by_norm_nat,
            pid_to_nat,
        ) = self._get_passport_fc_career_index()
        club_key = normalize_passport_club_key(club, club_alias_norm) if club else ""

        check_pool_parity = getattr(self, "check_pool_parity", False)
        pf_pkl_c2e, _pf_pkl_ename, pf_pkl_eclubs = (
            self._get_career_db_entities() if check_pool_parity else ({}, {}, {})
        )
        if check_pool_parity and pf_pkl_c2e and club and club not in pf_pkl_c2e:
            self.log_issue(
                "passport_fc",
                puzzle_num,
                "ERROR",
                f"Club key '{club}' is absent from .player_career_db.pkl",
                "club",
                club,
            )

        summary_lines = []
        step_combos = []
        for st in steps:
            s_num = st.get("step_number", 1)
            nat = (st.get("nationality") or "").strip()
            norm_nat = normalize_nationality(nat) if nat else ""
            valid = st.get("valid_players", [])
            valid_ids = st.get("valid_player_ids")

            if nat and nat not in self.canonical_nationalities:
                self.log_issue(
                    "passport_fc",
                    puzzle_num,
                    "ERROR",
                    f"Step {s_num} has non-canonical nationality '{nat}' (expected '{norm_nat}')",
                )

            if not valid or len(valid) == 0:
                self.log_issue(
                    "passport_fc", puzzle_num, "ERROR", f"Step {s_num} ({nat}) has 0 valid players"
                )
            else:
                if not isinstance(valid_ids, list) or len(valid_ids) == 0:
                    self.log_issue(
                        "passport_fc",
                        puzzle_num,
                        "ERROR",
                        f"Step {s_num} ({nat}) has missing or empty valid_player_ids",
                    )
                elif len(valid_ids) != len(valid):
                    self.log_issue(
                        "passport_fc",
                        puzzle_num,
                        "ERROR",
                        f"Step {s_num} ({nat}) valid_player_ids count ({len(valid_ids)}) "
                        f"does not match valid_players count ({len(valid)})",
                    )
                else:
                    seen_step_pids = set()
                    for vp, vpid in zip(valid, valid_ids):
                        self.verify_player_id_in_catalog(vpid, vp, "passport_fc", puzzle_num)
                        norm_vpid = normalize_entity_id(vpid)
                        if norm_vpid is None:
                            continue
                        pid_key = str(norm_vpid)
                        if pid_key in seen_step_pids:
                            self.log_issue(
                                "passport_fc",
                                puzzle_num,
                                "ERROR",
                                f"Step {s_num} ({nat}): duplicate player_id '{pid_key}' for '{vp}'",
                                "player",
                                vp,
                            )
                        seen_step_pids.add(pid_key)

                        actual_pid_nat = pid_to_nat.get(pid_key)
                        is_override = self._is_approved_override(
                            "passport_fc", puzzle_num, f"step:{s_num}", vp
                        )
                        if (
                            norm_nat
                            and actual_pid_nat
                            and actual_pid_nat != norm_nat
                            and not is_override
                        ):
                            self.log_issue(
                                "passport_fc",
                                puzzle_num,
                                "ERROR",
                                f"Step {s_num} ({nat}): player '{vp}' (player_id={pid_key}) "
                                f"nationality mismatch vs all_players.json (expected '{norm_nat}', found '{actual_pid_nat}')",
                                "player",
                                vp,
                            )

                        # Club-membership guard: every player indexed in the offline career
                        # database (and any same-nationality homonym) MUST be club-verified
                        # for this step's club unless covered by an approved override.
                        homonym_ids = homonyms_by_norm_nat.get(
                            (normalize_search_text(vp), norm_nat), set()
                        )
                        is_indexed = pid_key in entity_to_clubs
                        if (
                            club_key
                            and (is_indexed or len(homonym_ids) > 1)
                            and club_key not in entity_to_clubs.get(pid_key, set())
                            and not is_override
                        ):
                            label = "homonym player" if len(homonym_ids) > 1 else "player"
                            self.log_issue(
                                "passport_fc",
                                puzzle_num,
                                "ERROR",
                                f"Step {s_num} ({club} / {nat}): {label} '{vp}' "
                                f"(player_id={pid_key}) is not club-verified for '{club}'",
                                "player",
                                vp,
                            )

                        # Tier 1 .player_career_db.pkl pool-parity guard
                        if (
                            check_pool_parity
                            and pf_pkl_c2e
                            and club
                            and club in pf_pkl_c2e
                            and not is_override
                            and not (
                                pid_key.startswith("custom:player:")
                                and norm_vpid not in pf_pkl_eclubs
                            )
                            and club not in pf_pkl_eclubs.get(norm_vpid, ())
                        ):
                            self.log_issue(
                                "passport_fc",
                                puzzle_num,
                                "ERROR",
                                f"Step {s_num} ({club} / {nat}) career-DB parity mismatch: "
                                f"player '{vp}' (player_id={pid_key}) lacks senior club '{club}' "
                                f"in .player_career_db.pkl",
                                "player",
                                vp,
                            )

                for vp in valid:
                    self.ensure_player_exists(vp, "passport_fc", puzzle_num, nationality=nat)
                    if vp not in self.player_exact_nationalities:
                        self.log_issue(
                            "passport_fc",
                            puzzle_num,
                            "ERROR",
                            f"Step {s_num} ({nat}): player '{vp}' has no exact-name match in all_players.json",
                            "player",
                            vp,
                        )
                    elif (
                        norm_nat
                        and norm_nat not in self.player_exact_nationalities[vp]
                        and not self._is_approved_override(
                            "passport_fc", puzzle_num, f"step:{s_num}", vp
                        )
                    ):
                        actual_nats = sorted(self.player_exact_nationalities[vp])
                        self.log_issue(
                            "passport_fc",
                            puzzle_num,
                            "ERROR",
                            f"Step {s_num} ({nat}): player '{vp}' nationality contradiction "
                            f"(nationality mismatch vs all_players.json; expected '{norm_nat}', found {actual_nats})",
                            "player",
                            vp,
                        )

            summary_lines.append(
                f"- Step {s_num} ({nat}): {len(valid)} qualifying players (e.g. {valid[:3]})"
            )
            step_combos.append({"step_number": s_num, "nationality": nat, "valid_players": valid})

        question = f"Did these players play for {club} with the specified nationalities?"
        summary_str = f"Club: {club}\n" + "\n".join(summary_lines)
        return question, summary_str, {"type": "passport_fc", "club": club, "steps": step_combos}

    def _get_player_resolver(self):
        current_len = len(self.all_players) if isinstance(self.all_players, (list, tuple)) else None
        if (
            getattr(self, "_player_resolver_cache", None) is not None
            and self.all_players is getattr(self, "_player_resolver_list_ref", None)
            and current_len == getattr(self, "_player_resolver_len", None)
        ):
            return self._player_resolver_cache

        cached_path = getattr(self, "_cached_players_path", None)
        if cached_path and os.path.exists(cached_path):
            candidate_path = cached_path
        elif os.path.exists("all_players.json"):
            candidate_path = os.path.realpath("all_players.json")
        else:
            candidate_path = None

        if candidate_path is not None and _matches_cached_sequence(
            self.all_players, load_raw_all_players(candidate_path)
        ):
            resolver = load_cached_player_resolver(path=candidate_path, root_dir=PROJECT_ROOT)
        else:
            from scripts.alias_utils import CanonicalPlayerResolver

            resolver = CanonicalPlayerResolver(all_players=self.all_players, root_dir=PROJECT_ROOT)

        self._player_resolver_cache = resolver
        self._player_resolver_list_ref = self.all_players
        self._player_resolver_len = current_len
        return resolver

    def audit_anyone_but(self, puzzle_num):
        game_data, _ = load_anyone_but(puzzle_num)
        if not game_data:
            self.log_issue("anyone_but", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        excluded_player = game_data.get("excluded_player", "")
        excluded_player_id = game_data.get("excluded_player_id")
        excluded_pid_key = (
            str(excluded_player_id).strip()
            if excluded_player_id is not None and str(excluded_player_id).strip()
            else ""
        )
        tables = game_data.get("tables", [])
        resolver = self._get_player_resolver()

        if not excluded_player:
            self.log_issue("anyone_but", puzzle_num, "ERROR", "Empty excluded player in Anyone But")
        else:
            self.ensure_player_exists(excluded_player, "anyone_but", puzzle_num)
            self.verify_player_id_in_catalog(
                excluded_player_id, excluded_player, "anyone_but", puzzle_num
            )
            if excluded_pid_key:
                canon_ex = resolver.canonical_name_for_id(excluded_player_id)
                if canon_ex and excluded_player.strip() != canon_ex:
                    self.log_issue(
                        "anyone_but",
                        puzzle_num,
                        "ERROR",
                        f"excluded_player '{excluded_player}' does not match canonical "
                        f"all_players.json Name '{canon_ex}' for excluded_player_id={excluded_player_id}",
                        "player",
                        excluded_player,
                    )

        if not tables:
            self.log_issue("anyone_but", puzzle_num, "ERROR", "Anyone But has 0 tables")

        ref_data = _get_anyone_but_ref_data()
        if not hasattr(self, "_seen_anyone_but_nat_goals"):
            self._seen_anyone_but_nat_goals = {}

        excluded_norm = normalize_player_name(excluded_player)
        resolved_ex_pid = resolver.resolve_player_id(
            player_id=excluded_player_id, name=excluded_player
        )
        summary_lines = []
        table_list = []
        day_nat_goals = []

        for tbl in tables:
            t_num = tbl.get("table_number", 1)
            t_label = tbl.get("label", "")
            answers = tbl.get("answers", [])

            if not t_label:
                self.log_issue("anyone_but", puzzle_num, "ERROR", f"Table {t_num} has empty label")

            if not answers or len(answers) == 0:
                self.log_issue("anyone_but", puzzle_num, "ERROR", f"Table {t_num} has 0 answers")
            else:
                m_nc_pre = _AB_NAT_CLUB_RE.match(t_label)
                m_ng_pre = _AB_NAT_GOALS_RE.match(t_label)
                table_nat = None
                if m_nc_pre:
                    table_nat = get_nation_from_demonym(m_nc_pre.group(1).strip())
                elif m_ng_pre:
                    table_nat = get_nation_from_demonym(m_ng_pre.group(1).strip())

                answer_ids = tbl.get("answer_player_ids")
                has_aligned_ids = isinstance(answer_ids, list) and len(answer_ids) == len(answers)

                seen_ident_keys = {}
                for idx_a, a in enumerate(answers):
                    raw_aid = answer_ids[idx_a] if has_aligned_ids else None
                    self.ensure_player_exists(a, "anyone_but", puzzle_num)
                    ans_pid = resolver.resolve_player_id(
                        player_id=raw_aid, name=a, nationality=table_nat
                    )
                    is_excl_leak = bool(
                        excluded_norm and normalize_player_name(a) == excluded_norm
                    ) or resolver.is_same_player(
                        pid_a=ans_pid,
                        name_a=a,
                        pid_b=resolved_ex_pid,
                        name_b=excluded_player,
                    )
                    if is_excl_leak:
                        self.log_issue(
                            "anyone_but",
                            puzzle_num,
                            "ERROR",
                            f"Table {t_num} contains excluded player '{excluded_player}' (matched '{a}')",
                        )
                    ident_key = resolver.canonical_identity_key(
                        player_id=ans_pid, name=a, nationality=table_nat
                    )
                    if ident_key in seen_ident_keys:
                        self.log_issue(
                            "anyone_but",
                            puzzle_num,
                            "ERROR",
                            f"Table {t_num} contains duplicate player slot '{a}' "
                            f"(same canonical player as '{seen_ident_keys[ident_key]}', key={ident_key})",
                        )
                    else:
                        seen_ident_keys[ident_key] = a
                if not has_aligned_ids:
                    self.log_issue(
                        "anyone_but",
                        puzzle_num,
                        "ERROR",
                        f"Table {t_num} answer_player_ids count ({len(answer_ids) if isinstance(answer_ids, list) else 0}) "
                        f"does not match answers count ({len(answers)})",
                    )
                else:
                    for a, aid in zip(answers, answer_ids):
                        self.verify_player_id_in_catalog(
                            aid, a, "anyone_but", puzzle_num, check_legend_hijack=False
                        )
                        aid_key = str(aid).strip() if aid is not None else ""
                        if excluded_pid_key and aid_key and aid_key == excluded_pid_key:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "WARNING",
                                f"Table {t_num} answer_player_ids contains excluded_player_id '{excluded_pid_key}' ('{excluded_player}' via alias '{a}')",
                                "player",
                                a,
                            )

                # Tier 1 ID-keyed table validation across nat_club, nat_goals, club_club, and club_value
                m_nc = _AB_NAT_CLUB_RE.match(t_label)
                m_ng = _AB_NAT_GOALS_RE.match(t_label)
                m_cc = _AB_CLUB_CLUB_RE.match(t_label)
                m_cv = _AB_CLUB_VALUE_RE.match(t_label)

                # Validate excluded_player_id satisfies the table criteria
                norm_ex_pid = normalize_entity_id(excluded_player_id)
                norm_ex_pid_key = str(norm_ex_pid) if norm_ex_pid is not None else ""
                if (
                    norm_ex_pid_key
                    and excluded_player
                    and not self._is_approved_override(
                        "anyone_but", puzzle_num, f"table:{t_num}", excluded_player
                    )
                ):
                    from build_player_chain_datasets import clean_club_name

                    ex_rec = ref_data["by_id"].get(norm_ex_pid_key)
                    ex_nat = normalize_nationality(ex_rec.get("nationality", "")) if ex_rec else ""
                    if m_nc:
                        req_nat_ex = get_nation_from_demonym(m_nc.group(1).strip())
                        club_ex = clean_club_name(m_nc.group(2).strip()) or m_nc.group(2).strip()
                        if req_nat_ex and (not ex_rec or ex_nat != req_nat_ex):
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): excluded_player '{excluded_player}' "
                                f"(player_id={excluded_player_id}) has nationality '{ex_nat or 'Unknown'}', "
                                f"expected '{req_nat_ex}'",
                                "player",
                                excluded_player,
                            )
                        ex_clubs = _get_anyone_but_pid_clubs(norm_ex_pid_key, ref_data)
                        if club_ex not in ex_clubs:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): excluded_player '{excluded_player}' "
                                f"(player_id={excluded_player_id}) is not club-verified for '{club_ex}'",
                                "player",
                                excluded_player,
                            )
                    elif m_ng:
                        req_nat_ex = get_nation_from_demonym(m_ng.group(1).strip())
                        thresh_ex = int(m_ng.group(2))
                        if req_nat_ex and (not ex_rec or ex_nat != req_nat_ex):
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): excluded_player '{excluded_player}' "
                                f"(player_id={excluded_player_id}) has nationality '{ex_nat or 'Unknown'}', "
                                f"expected '{req_nat_ex}'",
                                "player",
                                excluded_player,
                            )
                        ex_grec = ref_data["id_goals"].get(norm_ex_pid_key)
                        ex_goals = int(ex_grec.get("goals", 0) or 0) if ex_grec else 0
                        if ex_goals < thresh_ex:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): excluded_player '{excluded_player}' "
                                f"(player_id={excluded_player_id}) has {ex_goals} verified career goals "
                                f"(< {thresh_ex}+)",
                                "player",
                                excluded_player,
                            )
                    elif m_cc:
                        ca_ex = clean_club_name(m_cc.group(1).strip()) or m_cc.group(1).strip()
                        cb_ex = clean_club_name(m_cc.group(2).strip()) or m_cc.group(2).strip()
                        ex_clubs = _get_anyone_but_pid_clubs(norm_ex_pid_key, ref_data)
                        missing_ex = [c for c in (ca_ex, cb_ex) if c not in ex_clubs]
                        if missing_ex:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): excluded_player '{excluded_player}' "
                                f"(player_id={excluded_player_id}) is not club-verified for {missing_ex}",
                                "player",
                                excluded_player,
                            )
                    elif m_cv:
                        club_ex = clean_club_name(m_cv.group(1).strip()) or m_cv.group(1).strip()
                        thresh_eur_ex = int(m_cv.group(2)) * 1_000_000
                        ex_clubs = _get_anyone_but_pid_clubs(norm_ex_pid_key, ref_data)
                        if club_ex not in ex_clubs:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): excluded_player '{excluded_player}' "
                                f"(player_id={excluded_player_id}) is not club-verified for '{club_ex}'",
                                "player",
                                excluded_player,
                            )
                        ex_peak_mv = _get_anyone_but_pid_peak_mv(norm_ex_pid_key, ref_data)
                        if ex_peak_mv <= 0:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): excluded_player '{excluded_player}' "
                                f"(player_id={excluded_player_id}) lacks a verified peak market value "
                                f"(unprofiled; required >= €{thresh_eur_ex // 1_000_000}M)",
                                "player",
                                excluded_player,
                            )
                        elif ex_peak_mv < thresh_eur_ex:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): excluded_player '{excluded_player}' "
                                f"(player_id={excluded_player_id}) verified peak market value "
                                f"€{ex_peak_mv / 1_000_000:.1f}M is below €{thresh_eur_ex // 1_000_000}M threshold",
                                "player",
                                excluded_player,
                            )

                if m_nc:
                    req_nat = get_nation_from_demonym(m_nc.group(1).strip())
                    club_raw = m_nc.group(2).strip()
                    if req_nat:
                        for idx_a, a in enumerate(answers):
                            if self._is_approved_override(
                                "anyone_but", puzzle_num, f"table:{t_num}", a
                            ):
                                continue
                            aid = answer_ids[idx_a] if has_aligned_ids else None
                            ok_nat, reason = _verify_nat_club_answer_nationality(
                                a, req_nat, club_raw, ref_data, answer_pid=aid
                            )
                            if not ok_nat:
                                self.log_issue(
                                    "anyone_but",
                                    puzzle_num,
                                    "ERROR",
                                    f"Table {t_num} ({t_label}): nationality mismatch for '{a}' ({reason})",
                                    "player",
                                    a,
                                )
                elif m_ng:
                    req_nat = get_nation_from_demonym(m_ng.group(1).strip())
                    thresh = int(m_ng.group(2))
                    if req_nat:
                        if has_aligned_ids:
                            for a, aid in zip(answers, answer_ids):
                                if self._is_approved_override(
                                    "anyone_but", puzzle_num, f"table:{t_num}", a
                                ):
                                    continue
                                norm_aid = normalize_entity_id(aid)
                                pid_key = str(norm_aid) if norm_aid is not None else ""
                                id_rec = ref_data["by_id"].get(pid_key)
                                actual_nat = (
                                    normalize_nationality(id_rec.get("nationality", ""))
                                    if id_rec
                                    else ""
                                )
                                if not id_rec or actual_nat != req_nat:
                                    self.log_issue(
                                        "anyone_but",
                                        puzzle_num,
                                        "ERROR",
                                        f"Table {t_num} ({t_label}): player '{a}' (player_id={aid}) has "
                                        f"nationality '{actual_nat or 'Unknown'}', expected '{req_nat}'",
                                        "player",
                                        a,
                                    )
                                    continue
                                grec = ref_data["id_goals"].get(pid_key)
                                actual_goals = int(grec.get("goals", 0) or 0) if grec else 0
                                if actual_goals < thresh:
                                    self.log_issue(
                                        "anyone_but",
                                        puzzle_num,
                                        "ERROR",
                                        f"Table {t_num} ({t_label}): player '{a}' (player_id={aid}) has "
                                        f"{actual_goals} verified career goals (< {thresh}+)",
                                        "player",
                                        a,
                                    )

                        expected_map = _expected_nat_goals_pool(
                            ref_data, req_nat, thresh, excluded_player
                        )
                        actual_map = {normalize_player_name(a): a for a in answers}

                        # Check for unverified / wrong-nationality answers
                        for norm_a, disp_a in actual_map.items():
                            if norm_a not in expected_map:
                                if self._is_approved_override(
                                    "anyone_but", puzzle_num, f"table:{t_num}", disp_a
                                ):
                                    continue
                                canon_rec = ref_data["players"].get(disp_a)
                                canon_nat = (
                                    canon_rec.get("nationality", "Unknown")
                                    if canon_rec
                                    else "Unknown"
                                )
                                self.log_issue(
                                    "anyone_but",
                                    puzzle_num,
                                    "ERROR",
                                    f"Table {t_num} ({t_label}): wrong-nationality or unverified answer '{disp_a}' "
                                    f"(canonical nationality: '{canon_nat}', required: '{req_nat}' with {thresh}+ career goals)",
                                )

                        # Check for truncated / missing ID-verified qualifying players
                        missing_norms = sorted(set(expected_map.keys()) - set(actual_map.keys()))
                        if missing_norms:
                            missing_sample = [expected_map[k] for k in missing_norms[:5]]
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): truncated nat_goals pool missing {len(missing_norms)} "
                                f"ID-verified qualifying player(s): {missing_sample}",
                            )

                        # Non-circular Tier 1 legend completeness gate: verify Attack/Midfield
                        # historical_careers.json legends and Ballon d'Or winners directly against
                        # data/historical_career_goals.json and data/player_career_stats_summary.json
                        # without relying solely on load_career_goals().
                        hist_goals_by_pid = ref_data.get("historical_career_goals_by_pid") or {}
                        stats_goals_by_pid = ref_data.get("stats_goals_by_pid") or {}
                        actual_pid_keys = (
                            {
                                str(normalize_entity_id(aid))
                                for aid in answer_ids
                                if normalize_entity_id(aid) is not None
                            }
                            if has_aligned_ids
                            else set()
                        )
                        for lpid_key, lrec in (
                            ref_data.get("legend_catalog_by_nat", {}).get(req_nat, {}).items()
                        ):
                            lname = lrec.get("name", "")
                            lnorm = normalize_player_name(lname)
                            if (norm_ex_pid_key and lpid_key == norm_ex_pid_key) or (
                                lnorm and lnorm == excluded_norm
                            ):
                                continue
                            has_hist = lpid_key in hist_goals_by_pid
                            has_stats = lpid_key in stats_goals_by_pid
                            if not has_hist and not has_stats:
                                self.log_issue(
                                    "anyone_but",
                                    puzzle_num,
                                    "ERROR",
                                    f"Table {t_num} ({t_label}): unprofiled {lrec.get('source', 'legend')} "
                                    f"legend '{lname}' (player_id={lpid_key}) lacks verified career-goal "
                                    f"entry in data/historical_career_goals.json and "
                                    f"data/player_career_stats_summary.json",
                                    "player",
                                    lname,
                                )
                                continue
                            indep_goals = max(
                                int(hist_goals_by_pid.get(lpid_key, 0) or 0),
                                int(stats_goals_by_pid.get(lpid_key, 0) or 0),
                            )
                            if indep_goals >= thresh:
                                in_answers = (lnorm in actual_map) or (lpid_key in actual_pid_keys)
                                if not in_answers and not self._is_approved_override(
                                    "anyone_but", puzzle_num, f"table:{t_num}", lname
                                ):
                                    self.log_issue(
                                        "anyone_but",
                                        puzzle_num,
                                        "ERROR",
                                        f"Table {t_num} ({t_label}): missing qualifying "
                                        f"{lrec.get('source', 'legend')} legend '{lname}' "
                                        f"(player_id={lpid_key}, {indep_goals} verified career goals >= {thresh}+)",
                                        "player",
                                        lname,
                                    )

                        day_nat_goals.append(
                            {
                                "game_day": puzzle_num,
                                "table_number": t_num,
                                "nationality": req_nat,
                                "threshold": thresh,
                                "excluded_norm": excluded_norm,
                                "answers_norm": set(actual_map.keys()),
                                "label": t_label,
                            }
                        )
                elif m_cc and has_aligned_ids:
                    from build_player_chain_datasets import clean_club_name

                    ca = clean_club_name(m_cc.group(1).strip()) or m_cc.group(1).strip()
                    cb = clean_club_name(m_cc.group(2).strip()) or m_cc.group(2).strip()
                    for a, aid in zip(answers, answer_ids):
                        if self._is_approved_override(
                            "anyone_but", puzzle_num, f"table:{t_num}", a
                        ):
                            continue
                        norm_aid = normalize_entity_id(aid)
                        pid_key = str(norm_aid) if norm_aid is not None else ""
                        pid_clubs = _get_anyone_but_pid_clubs(pid_key, ref_data)
                        if ca not in pid_clubs or cb not in pid_clubs:
                            missing = [c for c in (ca, cb) if c not in pid_clubs]
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): player '{a}' (player_id={aid}) is not "
                                f"club-verified for {missing}",
                                "player",
                                a,
                            )
                elif m_cv and has_aligned_ids:
                    from build_player_chain_datasets import clean_club_name

                    club = clean_club_name(m_cv.group(1).strip()) or m_cv.group(1).strip()
                    thresh_eur = int(m_cv.group(2)) * 1_000_000
                    for a, aid in zip(answers, answer_ids):
                        if self._is_approved_override(
                            "anyone_but", puzzle_num, f"table:{t_num}", a
                        ):
                            continue
                        norm_aid = normalize_entity_id(aid)
                        pid_key = str(norm_aid) if norm_aid is not None else ""
                        pid_clubs = _get_anyone_but_pid_clubs(pid_key, ref_data)
                        if club not in pid_clubs:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): player '{a}' (player_id={aid}) is not "
                                f"club-verified for '{club}'",
                                "player",
                                a,
                            )
                        peak_mv = _get_anyone_but_pid_peak_mv(pid_key, ref_data)
                        if peak_mv <= 0:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): player '{a}' (player_id={aid}) lacks a verified "
                                f"peak market value (unprofiled; required >= €{thresh_eur // 1_000_000}M)",
                                "player",
                                a,
                            )
                        elif peak_mv < thresh_eur:
                            self.log_issue(
                                "anyone_but",
                                puzzle_num,
                                "ERROR",
                                f"Table {t_num} ({t_label}): player '{a}' (player_id={aid}) verified peak market value "
                                f"€{peak_mv / 1_000_000:.1f}M is below €{thresh_eur // 1_000_000}M threshold",
                                "player",
                                a,
                            )

                    # Tier 1 club_value pool-completeness check: flag any whitelisted non-excluded player
                    # whose club history matches and whose verified peak MV or tracked-CSV floor meets threshold
                    club_to_entities = ref_data.get("club_to_entities")
                    if club_to_entities is None:
                        club_to_entities = _get_anyone_but_club_to_entities_map()
                        ref_data["club_to_entities"] = club_to_entities
                    actual_cv_pids = {
                        str(normalize_entity_id(aid))
                        for aid in answer_ids
                        if normalize_entity_id(aid) is not None
                    }
                    actual_cv_norms = {normalize_player_name(a) for a in answers}
                    resolver = self._get_player_resolver()
                    for cand_eid in club_to_entities.get(club, ()):
                        norm_cand_eid = normalize_entity_id(cand_eid)
                        if norm_cand_eid is None:
                            continue
                        cand_key = str(norm_cand_eid)
                        cand_rec = ref_data["by_id"].get(cand_key)
                        if not cand_rec:
                            continue
                        raw_cand_name = cand_rec.get("name", "")
                        cand_name = (
                            resolver.resolve_name(player_id=norm_cand_eid, name=raw_cand_name)
                            if resolver is not None
                            else raw_cand_name
                        ) or raw_cand_name
                        cand_norm = normalize_player_name(cand_name)
                        if (norm_ex_pid_key and cand_key == norm_ex_pid_key) or (
                            cand_norm and cand_norm == excluded_norm
                        ):
                            continue
                        cand_peak_mv = _get_anyone_but_pid_peak_mv(cand_key, ref_data)
                        if cand_peak_mv < thresh_eur:
                            continue
                        if cand_key in actual_cv_pids or (
                            cand_norm and cand_norm in actual_cv_norms
                        ):
                            continue
                        if self._is_approved_override(
                            "anyone_but", puzzle_num, f"table:{t_num}", cand_name
                        ):
                            continue
                        self.log_issue(
                            "anyone_but",
                            puzzle_num,
                            "ERROR",
                            f"Table {t_num} ({t_label}): omitted qualifying player '{cand_name}' "
                            f"(player_id={cand_key}, verified peak MV €{cand_peak_mv / 1_000_000:.2f}M "
                            f">= €{thresh_eur // 1_000_000}M)",
                            "player",
                            cand_name,
                        )

                # Tier 1 .player_career_db.pkl club-key and pool-parity audit
                if getattr(self, "check_pool_parity", False) and (m_cc or m_nc or m_cv):
                    ab_pkl_c2e, _ab_pkl_ename, ab_pkl_eclubs = self._get_career_db_entities()
                    if ab_pkl_c2e:
                        from build_player_chain_datasets import clean_club_name as _ab_clean_club

                        if m_cc:
                            ab_req_clubs = [
                                _ab_clean_club(m_cc.group(1).strip()) or m_cc.group(1).strip(),
                                _ab_clean_club(m_cc.group(2).strip()) or m_cc.group(2).strip(),
                            ]
                        elif m_nc:
                            ab_req_clubs = [
                                _ab_clean_club(m_nc.group(2).strip()) or m_nc.group(2).strip()
                            ]
                        else:
                            ab_req_clubs = [
                                _ab_clean_club(m_cv.group(1).strip()) or m_cv.group(1).strip()
                            ]
                        for ck in ab_req_clubs:
                            if ck not in ab_pkl_c2e:
                                self.log_issue(
                                    "anyone_but",
                                    puzzle_num,
                                    "ERROR",
                                    f"Table {t_num} ({t_label}): club key '{ck}' is absent from .player_career_db.pkl",
                                    "club",
                                    ck,
                                )
                        norm_ex_pid_ab = normalize_entity_id(excluded_player_id)
                        if norm_ex_pid_ab is not None and not self._is_approved_override(
                            "anyone_but", puzzle_num, f"table:{t_num}", excluded_player
                        ):
                            ex_pkl_clubs = ab_pkl_eclubs.get(norm_ex_pid_ab, ())
                            missing_ex_pkl = [c for c in ab_req_clubs if c not in ex_pkl_clubs]
                            if missing_ex_pkl:
                                self.log_issue(
                                    "anyone_but",
                                    puzzle_num,
                                    "ERROR",
                                    f"Table {t_num} ({t_label}) career-DB parity mismatch: "
                                    f"excluded_player '{excluded_player}' (player_id={excluded_player_id}) "
                                    f"lacks senior club(s) {missing_ex_pkl} in .player_career_db.pkl",
                                    "player",
                                    excluded_player,
                                )
                        if has_aligned_ids:
                            for a, aid in zip(answers, answer_ids):
                                if self._is_approved_override(
                                    "anyone_but", puzzle_num, f"table:{t_num}", a
                                ):
                                    continue
                                norm_aid_ab = normalize_entity_id(aid)
                                a_pkl_clubs = (
                                    ab_pkl_eclubs.get(norm_aid_ab, ())
                                    if norm_aid_ab is not None
                                    else ()
                                )
                                missing_a_pkl = [c for c in ab_req_clubs if c not in a_pkl_clubs]
                                if missing_a_pkl:
                                    self.log_issue(
                                        "anyone_but",
                                        puzzle_num,
                                        "ERROR",
                                        f"Table {t_num} ({t_label}) career-DB parity mismatch: "
                                        f"player '{a}' (player_id={aid}) lacks senior club(s) "
                                        f"{missing_a_pkl} in .player_career_db.pkl",
                                        "player",
                                        a,
                                    )

            summary_lines.append(
                f"- Table {t_num} ({t_label}): {len(answers)} answers (e.g. {answers[:3]})"
            )
            table_list.append({"table_number": t_num, "label": t_label, "answers": answers})

        # Tier 1 Check 2: Same-day subset monotonicity across nat_goals tables of the same nationality
        for i in range(len(day_nat_goals)):
            for j in range(i + 1, len(day_nat_goals)):
                a_tbl = day_nat_goals[i]
                b_tbl = day_nat_goals[j]
                if a_tbl["nationality"] != b_tbl["nationality"]:
                    continue
                low, high = (
                    (a_tbl, b_tbl) if a_tbl["threshold"] <= b_tbl["threshold"] else (b_tbl, a_tbl)
                )
                if low["threshold"] < high["threshold"]:
                    inversions = sorted(
                        inv
                        for inv in (high["answers_norm"] - low["answers_norm"])
                        if not self._is_approved_override(
                            "anyone_but", puzzle_num, f"table:{high['table_number']}", inv
                        )
                    )
                    if inversions:
                        self.log_issue(
                            "anyone_but",
                            puzzle_num,
                            "ERROR",
                            f"Same-day subset inversion for {low['nationality']}: Table {high['table_number']} "
                            f"({high['threshold']}+) contains players missing from Table {low['table_number']} "
                            f"({low['threshold']}+): {inversions[:5]}",
                        )

        # Tier 1 Check 2b: Cross-day subset monotonicity across nat_goals tables of the same nationality
        for cur in day_nat_goals:
            nat = cur["nationality"]
            peer_entries = list(ref_data["csv_nat_goals"].get(nat, [])) + list(
                self._seen_anyone_but_nat_goals.get(nat, [])
            )
            for peer in peer_entries:
                if peer["game_day"] == puzzle_num:
                    continue
                if cur["threshold"] < peer["threshold"]:
                    inversions = sorted(
                        inv
                        for inv in (
                            (peer["answers_norm"] - {cur["excluded_norm"]}) - cur["answers_norm"]
                        )
                        if not self._is_approved_override(
                            "anyone_but", peer["game_day"], f"table:{peer['table_number']}", inv
                        )
                    )
                    if inversions:
                        self.log_issue(
                            "anyone_but",
                            puzzle_num,
                            "ERROR",
                            f"Cross-day subset inversion for {nat}: Day {peer['game_day']} ({peer['threshold']}+) "
                            f"contains players missing from Day {puzzle_num} Table {cur['table_number']} ({cur['threshold']}+): {inversions[:5]}",
                        )
                        break
                elif cur["threshold"] > peer["threshold"]:
                    inversions = sorted(
                        inv
                        for inv in (
                            (cur["answers_norm"] - {peer["excluded_norm"]}) - peer["answers_norm"]
                        )
                        if not self._is_approved_override(
                            "anyone_but", puzzle_num, f"table:{cur['table_number']}", inv
                        )
                    )
                    if inversions:
                        self.log_issue(
                            "anyone_but",
                            puzzle_num,
                            "ERROR",
                            f"Cross-day subset inversion for {nat}: Day {puzzle_num} Table {cur['table_number']} "
                            f"({cur['threshold']}+) contains players missing from Day {peer['game_day']} ({peer['threshold']}+): {inversions[:5]}",
                        )
                        break
                else:
                    inversions = sorted(
                        inv
                        for inv in (
                            (cur["answers_norm"] - {peer["excluded_norm"]}) - peer["answers_norm"]
                        )
                        if not self._is_approved_override(
                            "anyone_but", puzzle_num, f"table:{cur['table_number']}", inv
                        )
                    )
                    if inversions:
                        self.log_issue(
                            "anyone_but",
                            puzzle_num,
                            "ERROR",
                            f"Cross-day monotonicity mismatch for {nat} ({cur['threshold']}+): Day {puzzle_num} "
                            f"Table {cur['table_number']} has players missing from Day {peer['game_day']}: {inversions[:5]}",
                        )
                        break

            self._seen_anyone_but_nat_goals.setdefault(nat, []).append(cur)

        question = f"For excluded player {excluded_player}, are the table criteria and answers accurate without missing prominent qualifying players?"
        summary_str = f"Excluded Player: {excluded_player}\n" + "\n".join(summary_lines)
        return (
            question,
            summary_str,
            {"type": "anyone_but", "excluded_player": excluded_player, "tables": table_list},
        )

    def audit_played_with(self, puzzle_num):
        game_data, _ = load_played_with(puzzle_num)
        if not game_data:
            self.log_issue("played_with", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        mystery_player = game_data.get("mystery_player", "")
        steps = game_data.get("steps", [])

        mystery_nat = (game_data.get("mystery_nationality") or "").strip()
        if not mystery_nat:
            self.log_issue(
                "played_with",
                puzzle_num,
                "ERROR",
                f"Missing or empty mystery_nationality for '{mystery_player}'",
            )
        elif mystery_nat not in self.canonical_nationalities:
            expected_nat = normalize_nationality(mystery_nat)
            self.log_issue(
                "played_with",
                puzzle_num,
                "ERROR",
                f"Non-canonical mystery_nationality '{mystery_nat}' for '{mystery_player}' "
                f"(expected '{expected_nat}')",
            )

        if not mystery_player:
            self.log_issue(
                "played_with", puzzle_num, "ERROR", "Empty mystery player in Played With"
            )
        else:
            self.ensure_player_exists(
                mystery_player,
                "played_with",
                puzzle_num,
                nationality=mystery_nat,
                position=game_data.get("mystery_position", "Player"),
                market_value=int(game_data.get("mystery_peak_value", 0) or 10000000),
            )
            if "mystery_id" in game_data:
                self.verify_player_id_in_catalog(
                    game_data.get("mystery_id"), mystery_player, "played_with", puzzle_num
                )

        if len(steps) != 5:
            self.log_issue(
                "played_with",
                puzzle_num,
                "ERROR",
                f"Played With must have exactly 5 teammate steps, found {len(steps)}",
            )

        mystery_norm = normalize_str(mystery_player)
        mystery_id = game_data.get("mystery_id")
        mystery_id_str = "" if mystery_id is None else str(mystery_id).strip()
        seen_teammates = set()
        prev_step_num = 0
        prev_apps = None
        summary_lines = []

        for idx, st in enumerate(steps, start=1):
            s_num = int(st.get("step_number", 0) or 0)
            t_name = st.get("teammate_name", "")
            t_nat = (st.get("teammate_nationality") or "").strip()
            shared_clubs = st.get("shared_clubs", [])
            apps = int(st.get("appearances_together", 0) or 0)

            if not t_nat:
                self.log_issue(
                    "played_with",
                    puzzle_num,
                    "ERROR",
                    f"Step {idx} ('{t_name}') has missing or empty teammate_nationality",
                )
            elif t_nat not in self.canonical_nationalities:
                expected_nat = normalize_nationality(t_nat)
                self.log_issue(
                    "played_with",
                    puzzle_num,
                    "ERROR",
                    f"Step {idx} ('{t_name}') has non-canonical teammate_nationality '{t_nat}' "
                    f"(expected '{expected_nat}')",
                )

            if s_num != idx or s_num <= prev_step_num:
                self.log_issue(
                    "played_with",
                    puzzle_num,
                    "ERROR",
                    f"Teammate steps not strictly ordered 1..5 (expected step {idx}, got {s_num})",
                )
            prev_step_num = s_num

            if not t_name:
                self.log_issue(
                    "played_with", puzzle_num, "ERROR", f"Step {idx} has empty teammate_name"
                )
            else:
                self.ensure_player_exists(t_name, "played_with", puzzle_num, nationality=t_nat)
                t_norm = normalize_str(t_name)
                t_id = st.get("teammate_id")
                if "teammate_id" in st:
                    self.verify_player_id_in_catalog(t_id, t_name, "played_with", puzzle_num)
                if mystery_norm and t_norm == mystery_norm:
                    self.log_issue(
                        "played_with",
                        puzzle_num,
                        "ERROR",
                        f"Step {idx} lists mystery player '{mystery_player}' as own teammate",
                    )
                if t_id is not None and str(t_id).strip():
                    dedupe_key = ("id", str(t_id).strip())
                elif t_nat:
                    dedupe_key = ("name_nat", t_norm, normalize_str(t_nat))
                else:
                    dedupe_key = ("name", t_norm)
                if dedupe_key in seen_teammates:
                    self.log_issue(
                        "played_with",
                        puzzle_num,
                        "ERROR",
                        f"Duplicate teammate '{t_name}' at step {idx}",
                    )
                seen_teammates.add(dedupe_key)

            if not shared_clubs or not isinstance(shared_clubs, list):
                self.log_issue(
                    "played_with", puzzle_num, "ERROR", f"Step {idx} ({t_name}) has no shared clubs"
                )
            else:
                t_id_for_career = st.get("teammate_id")
                for club_name in shared_clubs:
                    club_label_issue = _find_unnormalized_club_label_issue(club_name)
                    if club_label_issue:
                        self.log_issue(
                            "played_with",
                            puzzle_num,
                            "ERROR",
                            f"Step {idx} ({t_name}) shared_clubs entry {club_label_issue}",
                        )
                    self.ensure_club_exists(club_name, "played_with", puzzle_num)
                    self._verify_shared_club_career_membership(
                        "played_with",
                        puzzle_num,
                        club_name,
                        mystery_id_str,
                        mystery_player,
                        t_id_for_career,
                        t_name,
                        context_label=f"Step {idx} ({t_name}): ",
                    )

            if apps <= 0:
                self.log_issue(
                    "played_with",
                    puzzle_num,
                    "ERROR",
                    f"Step {idx} ({t_name}) has non-positive appearances_together ({apps})",
                )
            elif prev_apps is not None and apps < prev_apps:
                self.log_issue(
                    "played_with",
                    puzzle_num,
                    "ERROR",
                    f"Teammate appearances_together decreased at step {idx}: {prev_apps} -> {apps}",
                )
            prev_apps = apps

            summary_lines.append(
                f"- Step {s_num}: {t_name} ({apps} apps together at {', '.join(shared_clubs)})"
            )

        question = f"Did {mystery_player} share competitive appearances with these 5 teammates in ascending order?"
        summary_str = f"Mystery Player: {mystery_player}\n" + "\n".join(summary_lines)
        return (
            question,
            summary_str,
            {"type": "played_with", "mystery_player": mystery_player, "steps": steps},
        )

    def audit_this_and_that(self, puzzle_num):
        game_data, _ = load_this_and_that(puzzle_num)
        if not game_data:
            self.log_issue("this_and_that", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        st_a = (game_data.get("statement_a") or "").strip()
        st_b = (game_data.get("statement_b") or "").strip()
        answers = game_data.get("answer_names", [])

        if not st_a:
            self.log_issue("this_and_that", puzzle_num, "ERROR", "Empty statement_a in This & That")
        if not st_b:
            self.log_issue("this_and_that", puzzle_num, "ERROR", "Empty statement_b in This & That")

        def _check_nation_statement(field_label, stmt_text):
            prefix = "Represented "
            suffix = " internationally"
            if stmt_text.startswith(prefix) and stmt_text.endswith(suffix):
                raw_nat = stmt_text[len(prefix) : -len(suffix)].strip()
                if raw_nat and raw_nat not in self.canonical_nationalities:
                    expected_nat = normalize_nationality(raw_nat)
                    self.log_issue(
                        "this_and_that",
                        puzzle_num,
                        "ERROR",
                        f"Non-canonical country '{raw_nat}' in {field_label} (expected '{expected_nat}')",
                    )

        _check_nation_statement("statement_a", st_a)
        _check_nation_statement("statement_b", st_b)

        from scripts.alias_utils import normalize_entity_id as _norm_ent_id
        from scripts.enrich_player_market_values import to_macro_pos as _to_macro_pos

        for idx, detail in enumerate(game_data.get("answer_details") or [], start=1):
            if not isinstance(detail, dict):
                continue
            d_name = (detail.get("name") or "").strip()
            self.verify_player_id_in_catalog(
                detail.get("player_id"),
                d_name,
                "this_and_that",
                puzzle_num,
            )
            d_nat = (detail.get("nationality") or "").strip()
            if d_nat and d_nat not in self.canonical_nationalities:
                expected_nat = normalize_nationality(d_nat)
                self.log_issue(
                    "this_and_that",
                    puzzle_num,
                    "ERROR",
                    f"Non-canonical country '{d_nat}' in answer_details[{idx}].nationality (expected '{expected_nat}')",
                )
            norm_pid = _norm_ent_id(detail.get("player_id"))
            catalog_rec = self.players_by_id.get(str(norm_pid)) if norm_pid is not None else None
            if catalog_rec:
                cat_nat = normalize_nationality(str(catalog_rec.get("Nationality") or "").strip())
                if cat_nat and d_nat != cat_nat:
                    self.log_issue(
                        "this_and_that",
                        puzzle_num,
                        "ERROR",
                        f"Metadata nationality mismatch for answer_details[{idx}] '{d_name}' (player_id={norm_pid}): "
                        f"'{d_nat}' vs all_players.json '{cat_nat}'",
                        "player",
                        d_name,
                    )
                d_pos = _to_macro_pos(str(detail.get("position") or "").strip())
                cat_pos = _to_macro_pos(str(catalog_rec.get("Position") or "").strip())
                if cat_pos and cat_pos != "Player" and d_pos != cat_pos:
                    self.log_issue(
                        "this_and_that",
                        puzzle_num,
                        "ERROR",
                        f"Metadata position mismatch for answer_details[{idx}] '{d_name}' (player_id={norm_pid}): "
                        f"'{d_pos}' vs all_players.json '{cat_pos}'",
                        "player",
                        d_name,
                    )
                d_mv = int(detail.get("market_value") or 0)
                cat_mv = int(catalog_rec.get("MarketValue") or 0)
                if d_mv != cat_mv:
                    self.log_issue(
                        "this_and_that",
                        puzzle_num,
                        "ERROR",
                        f"Metadata market_value mismatch for answer_details[{idx}] '{d_name}' (player_id={norm_pid}): "
                        f"{d_mv} vs all_players.json {cat_mv}",
                        "player",
                        d_name,
                    )
            for dk in ("detail_a", "detail_b"):
                d_stmt = (detail.get(dk) or "").strip()
                if d_stmt:
                    _check_nation_statement(f"answer_details[{idx}].{dk}", d_stmt)
        if not answers or len(answers) == 0:
            self.log_issue("this_and_that", puzzle_num, "ERROR", "This & That puzzle has 0 answers")
        else:
            max_tat_answers = max_answers_for_category(game_data.get("category", ""))
            if not (4 <= len(answers) <= max_tat_answers):
                self.log_issue(
                    "this_and_that",
                    puzzle_num,
                    "ERROR",
                    f"This & That pool size {len(answers)} outside allowed [4, {max_tat_answers}] range",
                )
            valid_ids = game_data.get("valid_player_ids")
            has_aligned_valid_ids = isinstance(valid_ids, list) and len(valid_ids) == len(answers)
            if not has_aligned_valid_ids:
                self.log_issue(
                    "this_and_that",
                    puzzle_num,
                    "ERROR",
                    f"This & That valid_player_ids count ({len(valid_ids) if isinstance(valid_ids, list) else 0}) "
                    f"does not match answer_names count ({len(answers)})",
                )
            seen_norms = {}
            seen_player_ids = set()
            for idx, ans in enumerate(answers):
                vpid = valid_ids[idx] if has_aligned_valid_ids else None
                norm_pid = normalize_entity_id(vpid) if has_aligned_valid_ids else None
                pid_token = (
                    str(norm_pid)
                    if norm_pid is not None
                    and (not self.players_by_id or str(norm_pid) in self.players_by_id)
                    else None
                )
                if not ans or not isinstance(ans, str) or not ans.strip():
                    self.log_issue(
                        "this_and_that",
                        puzzle_num,
                        "ERROR",
                        "Empty player name in This & That answer_names",
                    )
                else:
                    self.ensure_player_exists(ans, "this_and_that", puzzle_num)
                    anorm = normalize_str(ans)
                    if anorm in seen_norms:
                        prev_pids = seen_norms[anorm]
                        if pid_token is None or None in prev_pids or pid_token in prev_pids:
                            self.log_issue(
                                "this_and_that",
                                puzzle_num,
                                "ERROR",
                                f"Duplicate answer '{ans}' in This & That",
                            )
                        else:
                            prev_pids.add(pid_token)
                    else:
                        seen_norms[anorm] = {pid_token}
                if has_aligned_valid_ids:
                    if norm_pid is not None:
                        pid_key = str(norm_pid)
                        if pid_key in seen_player_ids:
                            self.log_issue(
                                "this_and_that",
                                puzzle_num,
                                "ERROR",
                                f"Duplicate player_id '{pid_key}' ({ans}) in This & That",
                            )
                        else:
                            seen_player_ids.add(pid_key)
                    self.verify_player_id_in_catalog(vpid, ans, "this_and_that", puzzle_num)

            # Tier-1 single-entity check on This & That trophy ∩ club rows
            if st_a and st_b:
                m_a_club = re.match(r"^Played for (.+)$", st_a)
                m_b_club = re.match(r"^Played for (.+)$", st_b)
                honours_path = os.path.join(PROJECT_ROOT, "data", "honours_registry.json")
                if (m_a_club or m_b_club) and os.path.exists(honours_path):
                    if not hasattr(self, "_honour_stmt_to_pids"):
                        h_map = {}
                        try:
                            for h_obj in load_json_cached(honours_path).get("honours", []):
                                h_map[h_obj.get("en", "")] = {
                                    str(e.get("player_id"))
                                    for e in h_obj.get("entries", [])
                                    if e.get("player_id") is not None
                                }
                        except Exception:
                            h_map = {}
                        self._honour_stmt_to_pids = h_map
                    h_pids = None
                    h_club = None
                    if st_a in self._honour_stmt_to_pids and m_b_club:
                        h_pids = self._honour_stmt_to_pids[st_a]
                        h_club = m_b_club.group(1).strip()
                    elif st_b in self._honour_stmt_to_pids and m_a_club:
                        h_pids = self._honour_stmt_to_pids[st_b]
                        h_club = m_a_club.group(1).strip()
                    if h_pids and h_club:
                        c2e, ename, _eclubs = self._get_career_db_entities()
                        shared_c2e = load_cached_career_club_index(PROJECT_ROOT)["club_to_entities"]
                        club_eids = set(c2e.get(h_club, ())) | set(shared_c2e.get(h_club, ()))
                        if club_eids:
                            ap_by_id = {
                                str(p.get("player_id")): p
                                for p in self.all_players
                                if isinstance(p, dict) and p.get("player_id") is not None
                            }
                            valid_single_norms = set()
                            for eid in club_eids:
                                if str(eid) in h_pids:
                                    rec = ap_by_id.get(str(eid))
                                    if rec and rec.get("Name"):
                                        valid_single_norms.add(normalize_str(rec["Name"]))
                                    if eid in ename:
                                        valid_single_norms.add(normalize_str(ename[eid]))
                            for ans in answers:
                                if normalize_str(ans) not in valid_single_norms:
                                    if self._is_approved_override(
                                        "this_and_that", puzzle_num, "answer_names", ans
                                    ):
                                        continue
                                    self.log_issue(
                                        "this_and_that",
                                        puzzle_num,
                                        "ERROR",
                                        f"Multi-entity Frankencareer answer '{ans}': no single entity_id "
                                        f"satisfies both '{st_a}' and '{st_b}'",
                                        "player",
                                        ans,
                                    )

            # Tier 1 ID-keyed league membership index verification for club_league puzzles
            if st_a and st_b and isinstance(valid_ids, list) and len(valid_ids) == len(answers):
                from build_this_and_that_datasets import LEAGUES as _TAT_LEAGUES

                matched_league_id = None
                for _lid, _linfo in _TAT_LEAGUES.items():
                    if st_a == _linfo.get("en") or st_b == _linfo.get("en"):
                        matched_league_id = _lid
                        break
                if matched_league_id is not None:
                    engine = self._get_tat_engine()
                    if engine is not None:
                        _comp_ids = _TAT_LEAGUES[matched_league_id].get("comp_ids", [])
                        _league_index_pids = getattr(engine, "league_index_pids", None)
                        _indexed_pids = set()
                        if isinstance(_league_index_pids, dict):
                            for _cid in _comp_ids:
                                _indexed_pids.update(_league_index_pids.get(_cid, set()))
                        if _indexed_pids:
                            for ans, vpid in zip(answers, valid_ids):
                                norm_vpid = _norm_ent_id(vpid)
                                if isinstance(norm_vpid, int) and norm_vpid not in _indexed_pids:
                                    if self._is_approved_override(
                                        "this_and_that", puzzle_num, "answer_names", ans
                                    ):
                                        continue
                                    self.log_issue(
                                        "this_and_that",
                                        puzzle_num,
                                        "ERROR",
                                        f"Unverified league answer '{ans}' (player_id={norm_vpid}): "
                                        f"not present in data/league_membership_index.json for "
                                        f"league '{matched_league_id}' ({_comp_ids})",
                                        "player",
                                        ans,
                                    )

            # Tier 1 deterministic pool-parity audit against .player_career_db.pkl,
            # all_players.json, data/league_membership_index.json, and data/honours_registry.json
            if getattr(self, "check_pool_parity", False) and st_a and st_b:
                expected_pool = self._compute_expected_this_and_that_pool(
                    st_a, st_b, puzzle_num=puzzle_num
                )
                if expected_pool is not None:
                    from scripts.alias_utils import normalize_search_text

                    expected_by_norm = {normalize_search_text(n): n for n in expected_pool}
                    actual_by_norm = {
                        normalize_search_text(n): n for n in answers if isinstance(n, str)
                    }

                    missing = sorted(
                        expected_by_norm[k] for k in expected_by_norm if k not in actual_by_norm
                    )
                    extra = sorted(
                        actual_by_norm[k]
                        for k in actual_by_norm
                        if k not in expected_by_norm
                        and not self._is_approved_override(
                            "this_and_that", puzzle_num, "answer_names", actual_by_norm[k]
                        )
                    )
                    if missing:
                        self.log_issue(
                            "this_and_that",
                            puzzle_num,
                            "ERROR",
                            f"Pool parity mismatch for '{st_a}' AND '{st_b}': missing qualifying player(s): {missing}",
                        )
                    if extra:
                        self.log_issue(
                            "this_and_that",
                            puzzle_num,
                            "ERROR",
                            f"Pool parity mismatch for '{st_a}' AND '{st_b}': non-qualifying player(s): {extra}",
                        )

        question = f"Do all listed players satisfy BOTH '{st_a}' AND '{st_b}'?"
        summary_str = f"Statement A: {st_a}\nStatement B: {st_b}\nAnswers ({len(answers)}): {', '.join(answers)}"
        return (
            question,
            summary_str,
            {
                "type": "this_and_that",
                "category": (game_data.get("category") or "").strip(),
                "statement_a": st_a,
                "statement_b": st_b,
                "answers": answers,
            },
        )

    def audit_linem_up(self, puzzle_num):
        game_data, _ = load_linem_up(puzzle_num)
        if not game_data:
            self.log_issue("linem_up", puzzle_num, "ERROR", "Failed to load puzzle data")
            return None, "", {}

        home_club = (game_data.get("home_club_name") or "").strip()
        away_club = (game_data.get("away_club_name") or "").strip()
        home_hidden = game_data.get("home_hidden_players", [])
        away_hidden = game_data.get("away_hidden_players", [])
        home_lineup = game_data.get("home_lineup", [])
        away_lineup = game_data.get("away_lineup", [])

        if not home_club:
            self.log_issue("linem_up", puzzle_num, "ERROR", "Empty home_club_name in Line'm Up")
        else:
            home_label_issue = _find_unnormalized_club_label_issue(home_club)
            if home_label_issue:
                self.log_issue(
                    "linem_up",
                    puzzle_num,
                    "ERROR",
                    f"home_club_name {home_label_issue}",
                )
            self.ensure_club_exists(home_club, "linem_up", puzzle_num)

        if not away_club:
            self.log_issue("linem_up", puzzle_num, "ERROR", "Empty away_club_name in Line'm Up")
        else:
            away_label_issue = _find_unnormalized_club_label_issue(away_club)
            if away_label_issue:
                self.log_issue(
                    "linem_up",
                    puzzle_num,
                    "ERROR",
                    f"away_club_name {away_label_issue}",
                )
            self.ensure_club_exists(away_club, "linem_up", puzzle_num)

        existing_badges = _get_existing_badge_filenames()
        if existing_badges:
            from build_linem_up_datasets import resolve_club_badge

            for side_label, club_nm, crest_path in (
                ("home", home_club, (game_data.get("home_club_crest") or "").strip()),
                ("away", away_club, (game_data.get("away_club_crest") or "").strip()),
            ):
                if club_nm and crest_path.endswith("mystery_origin.png"):
                    resolved_badge = resolve_club_badge(club_nm, existing_badges)
                    if resolved_badge != "assets/badges/mystery_origin.png":
                        self.log_issue(
                            "linem_up",
                            puzzle_num,
                            "ERROR",
                            f"{side_label}_club_crest uses mystery_origin.png for '{club_nm}' "
                            f"despite matching badge '{resolved_badge}' on disk",
                        )

        if not isinstance(home_hidden, list) or len(home_hidden) != 3:
            self.log_issue(
                "linem_up",
                puzzle_num,
                "ERROR",
                f"Expected exactly 3 home hidden players, found {len(home_hidden) if isinstance(home_hidden, list) else 0}",
            )
        if not isinstance(away_hidden, list) or len(away_hidden) != 3:
            self.log_issue(
                "linem_up",
                puzzle_num,
                "ERROR",
                f"Expected exactly 3 away hidden players, found {len(away_hidden) if isinstance(away_hidden, list) else 0}",
            )
        total_hidden = (len(home_hidden) if isinstance(home_hidden, list) else 0) + (
            len(away_hidden) if isinstance(away_hidden, list) else 0
        )
        if total_hidden != 6:
            self.log_issue(
                "linem_up",
                puzzle_num,
                "ERROR",
                f"Expected exactly 6 total hidden players, found {total_hidden}",
            )

        peak_mv_map = self._load_peak_market_values()

        def _validate_lineup(side_label, lineup, hidden_list):
            if not isinstance(lineup, list) or len(lineup) != 11:
                self.log_issue(
                    "linem_up",
                    puzzle_num,
                    "ERROR",
                    f"{side_label} lineup must have 11 players, found {len(lineup) if isinstance(lineup, list) else 0}",
                )
                return
            resolver = self._get_player_resolver()
            lineup_norms = set()
            for idx, entry in enumerate(lineup, start=1):
                if not isinstance(entry, dict):
                    self.log_issue(
                        "linem_up",
                        puzzle_num,
                        "ERROR",
                        f"{side_label} lineup entry #{idx} is not an object",
                    )
                    continue
                pname = (entry.get("player_name") or "").strip()
                ac_name = (entry.get("autocomplete_name") or "").strip()
                entry_pid = entry.get("player_id")
                canon_ac = (
                    resolver.canonical_name_for_id(entry_pid) if entry_pid is not None else None
                )
                if canon_ac and ac_name != canon_ac:
                    self.log_issue(
                        "linem_up",
                        puzzle_num,
                        "ERROR",
                        f"{side_label} lineup entry #{idx} (player_id={entry_pid}): autocomplete_name "
                        f"'{ac_name}' does not match canonical all_players.json Name '{canon_ac}'",
                        "player",
                        ac_name or pname,
                    )
                if not pname:
                    self.log_issue(
                        "linem_up",
                        puzzle_num,
                        "ERROR",
                        f"{side_label} lineup entry #{idx} has empty player_name",
                    )
                else:
                    if (
                        normalize_str(pname) not in self.player_set
                        and ac_name
                        and normalize_str(ac_name) in self.player_set
                    ):
                        pass
                    else:
                        self.ensure_player_exists(
                            pname,
                            "linem_up",
                            puzzle_num,
                            nationality=entry.get("nationality", ""),
                            position=entry.get("position", "Player"),
                        )
                    self.verify_player_id_in_catalog(
                        entry.get("player_id"), pname, "linem_up", puzzle_num
                    )
                    lineup_norms.add(normalize_str(pname))
                    if ac_name:
                        lineup_norms.add(normalize_str(ac_name))
                is_hidden_slot = bool(entry.get("is_hidden"))
                if "market_value" in entry:
                    mv = entry.get("market_value")
                    if mv is None:
                        pid_str = str(entry_pid).strip() if entry_pid is not None else ""
                        peak_mv = peak_mv_map.get(pid_str) if pid_str else None
                        if is_hidden_slot:
                            self.log_issue(
                                "linem_up",
                                puzzle_num,
                                "ERROR",
                                f"{side_label} lineup entry #{idx} ({pname}, player_id={entry_pid}): "
                                f"hidden player has null market_value"
                                + (
                                    f" despite verified peak_market_value={peak_mv}"
                                    if peak_mv is not None
                                    else ""
                                ),
                                "player",
                                ac_name or pname,
                            )
                        elif peak_mv is not None:
                            self.log_issue(
                                "linem_up",
                                puzzle_num,
                                "ERROR",
                                f"{side_label} lineup entry #{idx} ({pname}, player_id={entry_pid}): "
                                f"market_value is null despite verified peak_market_value={peak_mv}",
                                "player",
                                ac_name or pname,
                            )
                    elif isinstance(mv, bool) or not isinstance(mv, (int, float)):
                        self.log_issue(
                            "linem_up",
                            puzzle_num,
                            "ERROR",
                            f"{side_label} lineup entry #{idx} ({pname}): invalid non-numeric market_value={mv!r}",
                            "player",
                            ac_name or pname,
                        )
                    elif mv <= 0:
                        self.log_issue(
                            "linem_up",
                            puzzle_num,
                            "ERROR",
                            f"{side_label} lineup entry #{idx} ({pname}): non-positive market_value={mv} "
                            f"(expected verified positive valuation or null if unverified)",
                            "player",
                            ac_name or pname,
                        )
                elif is_hidden_slot:
                    self.log_issue(
                        "linem_up",
                        puzzle_num,
                        "ERROR",
                        f"{side_label} lineup entry #{idx} ({pname}, player_id={entry_pid}): "
                        f"hidden player is missing market_value",
                        "player",
                        ac_name or pname,
                    )
            if isinstance(hidden_list, list):
                for hp in hidden_list:
                    hp_name = (
                        (hp.get("player_name") or hp.get("name") or "").strip()
                        if isinstance(hp, dict)
                        else str(hp or "").strip()
                    )
                    if not hp_name:
                        self.log_issue(
                            "linem_up",
                            puzzle_num,
                            "ERROR",
                            f"Empty hidden player name in {side_label}",
                        )
                    else:
                        self.ensure_player_exists(hp_name, "linem_up", puzzle_num)
                        if normalize_str(hp_name) not in lineup_norms:
                            self.log_issue(
                                "linem_up",
                                puzzle_num,
                                "ERROR",
                                f"Hidden player '{hp_name}' not found in {side_label} lineup",
                            )

        _validate_lineup("home", home_lineup, home_hidden)
        _validate_lineup("away", away_lineup, away_hidden)

        clash = game_data.get("clash_name") or f"{home_club} vs {away_club}"
        stadium = (game_data.get("stadium") or "").strip()
        home_xi = [
            (e.get("player_name") or e.get("autocomplete_name") or "").strip()
            for e in (home_lineup if isinstance(home_lineup, list) else [])
            if isinstance(e, dict)
        ]
        away_xi = [
            (e.get("player_name") or e.get("autocomplete_name") or "").strip()
            for e in (away_lineup if isinstance(away_lineup, list) else [])
            if isinstance(e, dict)
        ]
        question = f"Are the starting lineups and 6 hidden players for '{clash}' ({game_data.get('date', '')}) accurate?"
        summary_str = (
            f"Match: {clash} ({game_data.get('competition_name', '')}, {game_data.get('date', '')})\n"
            f"Stadium: {stadium}\n"
            f"Home ({home_club}) Starting XI: {', '.join(p for p in home_xi if p)}\n"
            f"Away ({away_club}) Starting XI: {', '.join(p for p in away_xi if p)}\n"
            f"Home ({home_club}) hidden: {home_hidden}\n"
            f"Away ({away_club}) hidden: {away_hidden}"
        )
        return (
            question,
            summary_str,
            {
                "type": "linem_up",
                "clash_name": clash,
                "home_hidden": home_hidden,
                "away_hidden": away_hidden,
            },
        )

    def _normalize_club_key(self, club_name):
        norm = footy_normalize_club_str(club_name)
        canon = footy_canonical_club(norm) if norm else ""
        return canon or normalize_str(club_name)

    def _get_played_with_pair_clubs(self, root_dir=PROJECT_ROOT):
        """Lazily index (player_a_norm, player_b_norm) -> shared clubs and appearance counts from daily_played_with_games.csv."""
        if self._played_with_pair_clubs is not None:
            return self._played_with_pair_clubs
        pair_clubs = {}
        pair_counts = {}
        pw_path = os.path.join(root_dir, "daily_played_with_games.csv")
        if os.path.exists(pw_path):
            with open(pw_path, encoding="utf-8", newline="") as f:
                for row in csv.DictReader(f):
                    m_norm = normalize_str(row.get("mystery_player", ""))
                    t_norm = normalize_str(row.get("teammate_name", ""))
                    if not (m_norm and t_norm):
                        continue
                    pair_key = tuple(sorted((m_norm, t_norm)))
                    raw_apps = row.get("appearances_together")
                    try:
                        apps_int = (
                            int(raw_apps) if raw_apps is not None and str(raw_apps).strip() else 0
                        )
                    except (TypeError, ValueError):
                        apps_int = 0
                    if apps_int > 0:
                        pair_counts.setdefault(pair_key, set()).add(apps_int)
                    raw_clubs = row.get("shared_clubs", "")
                    if not raw_clubs:
                        continue
                    try:
                        clubs = json.loads(raw_clubs)
                    except Exception:
                        continue
                    if not isinstance(clubs, list):
                        continue
                    club_keys = {self._normalize_club_key(c) for c in clubs if c}
                    if club_keys:
                        pair_clubs.setdefault(pair_key, set()).update(club_keys)
        self._played_with_pair_clubs = pair_clubs
        self._played_with_pair_counts = pair_counts
        return pair_clubs

    def _get_played_with_pair_counts(self, root_dir=PROJECT_ROOT):
        """Lazily index (player_a_norm, player_b_norm) -> set[int] appearances_together from daily_played_with_games.csv."""
        if self._played_with_pair_counts is None:
            self._get_played_with_pair_clubs(root_dir=root_dir)
        return self._played_with_pair_counts or {}

    def audit_supporting_datasets(self, root_dir=PROJECT_ROOT):
        """
        Deterministic Tier 1 audit of supporting JSON datasets:
        - data/player_career_stats_summary.json
        - historical_careers.json
        """
        issues_before = len(self.issues)
        canonical_set = get_canonical_nationalities(root_dir=root_dir)
        aliases_cfg = load_aliases_config()
        club_alias_map = get_club_alias_map(aliases_cfg)
        club_norm_alias_map = build_normalized_club_alias_map(club_alias_map)

        def _check_nat(dataset_label, entry_label, raw_val, allow_empty=False):
            val = "" if raw_val is None else str(raw_val).strip()
            if not val:
                if not allow_empty:
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{entry_label}: missing or empty nationality",
                    )
                return
            if val.lower() in ("unknown", "nan", "none"):
                if not allow_empty:
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{entry_label}: invalid placeholder nationality '{val}'",
                    )
                return
            if val in GERMAN_TRANSFERMARKT_LABELS:
                self.log_issue(
                    dataset_label,
                    0,
                    "ERROR",
                    f"{entry_label}: German Transfermarkt nationality label '{val}'",
                )
                return
            canon = normalize_nationality(val, root_dir=root_dir)
            if canon != val:
                self.log_issue(
                    dataset_label,
                    0,
                    "ERROR",
                    f"{entry_label}: non-canonical nationality '{val}' (expected '{canon}')",
                )
                return
            if val not in canonical_set or not is_known_nationality(val, root_dir=root_dir):
                self.log_issue(
                    dataset_label,
                    0,
                    "ERROR",
                    f"{entry_label}: unmapped nationality '{val}' not in data/nationality_taxonomy.json",
                )

        # 1. Audit data/player_career_stats_summary.json
        pcs_path = os.path.join(root_dir, "data", "player_career_stats_summary.json")
        if os.path.exists(pcs_path):
            try:
                pcs = load_json_cached(pcs_path)
            except Exception as exc:
                self.log_issue(
                    "player_career_stats_summary",
                    0,
                    "ERROR",
                    f"data/player_career_stats_summary.json: failed to parse JSON ({exc})",
                )
                pcs = None

            if pcs is not None:
                if not isinstance(pcs, dict):
                    self.log_issue(
                        "player_career_stats_summary",
                        0,
                        "ERROR",
                        "data/player_career_stats_summary.json: top-level JSON must be an object",
                    )
                else:
                    profiles = pcs.get("profiles")
                    count = pcs.get("count")
                    as_of_date = pcs.get("as_of_date")
                    if not isinstance(as_of_date, str) or not re.match(
                        r"^\d{4}-\d{2}-\d{2}$", as_of_date.strip()
                    ):
                        self.log_issue(
                            "player_career_stats_summary",
                            0,
                            "ERROR",
                            f"data/player_career_stats_summary.json: missing or invalid 'as_of_date' ({as_of_date!r}); expected YYYY-MM-DD",
                        )
                    else:
                        # Verify freshness date alignment with games.json[more_or_less]
                        games_json_path = os.path.join(root_dir, "games.json")
                        if os.path.exists(games_json_path):
                            try:
                                with open(games_json_path, encoding="utf-8") as gf:
                                    games_list = json.load(gf)
                                mol_cfg = next(
                                    (
                                        g
                                        for g in games_list
                                        if isinstance(g, dict) and g.get("id") == "more_or_less"
                                    ),
                                    None,
                                )
                                if mol_cfg:
                                    yyyy, mm, _dd = as_of_date.strip().split("-")
                                    en_months = {
                                        "01": "January",
                                        "02": "February",
                                        "03": "March",
                                        "04": "April",
                                        "05": "May",
                                        "06": "June",
                                        "07": "July",
                                        "08": "August",
                                        "09": "September",
                                        "10": "October",
                                        "11": "November",
                                        "12": "December",
                                    }
                                    es_months = {
                                        "01": "enero",
                                        "02": "febrero",
                                        "03": "marzo",
                                        "04": "abril",
                                        "05": "mayo",
                                        "06": "junio",
                                        "07": "julio",
                                        "08": "agosto",
                                        "09": "septiembre",
                                        "10": "octubre",
                                        "11": "noviembre",
                                        "12": "diciembre",
                                    }
                                    expected_en = f"{en_months.get(mm, '')} {yyyy}".strip()
                                    expected_es = f"{es_months.get(mm, '')} de {yyyy}".strip()
                                    if mol_cfg.get("freshnessDate") != expected_en:
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"games.json[more_or_less].freshnessDate={mol_cfg.get('freshnessDate')!r} "
                                            f"drifts from player_career_stats_summary.json as_of_date={as_of_date!r} "
                                            f"(expected {expected_en!r})",
                                        )
                                    if mol_cfg.get("freshnessDate_es") != expected_es:
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"games.json[more_or_less].freshnessDate_es={mol_cfg.get('freshnessDate_es')!r} "
                                            f"drifts from player_career_stats_summary.json as_of_date={as_of_date!r} "
                                            f"(expected {expected_es!r})",
                                        )
                            except Exception:
                                pass

                    if not isinstance(profiles, dict):
                        self.log_issue(
                            "player_career_stats_summary",
                            0,
                            "ERROR",
                            "data/player_career_stats_summary.json: 'profiles' must be an object",
                        )
                    else:
                        if not isinstance(count, int) or count != len(profiles):
                            self.log_issue(
                                "player_career_stats_summary",
                                0,
                                "ERROR",
                                f"data/player_career_stats_summary.json: count={count!r} does not match len(profiles)={len(profiles)}",
                            )
                        intl_scorer_counts_by_nat: dict[str, list[int]] = {}
                        total_intl_5plus_scorers = 0
                        total_intl_5plus_zero_breakdown = 0
                        hist_career_goals_by_pid: dict[str, int] = {}
                        hcg_path = os.path.join(root_dir, "data", "historical_career_goals.json")
                        if os.path.exists(hcg_path):
                            try:
                                hcg_payload = load_json_cached(hcg_path)
                                for h_pid, h_rec in (
                                    (hcg_payload.get("players") or {})
                                    if isinstance(hcg_payload, dict)
                                    else {}
                                ).items():
                                    if isinstance(h_rec, dict):
                                        cg = h_rec.get("career_goals")
                                        if (
                                            isinstance(cg, int)
                                            and not isinstance(cg, bool)
                                            and cg >= 0
                                        ):
                                            hist_career_goals_by_pid[str(h_pid)] = cg
                            except Exception:
                                pass
                        for key, prof in profiles.items():
                            label = f"data/player_career_stats_summary.json[{key}]"
                            if not isinstance(prof, dict):
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"{label}: profile entry must be an object",
                                )
                                continue
                            pid = prof.get("player_id")
                            pid_str = "" if pid is None else str(pid).strip()
                            if not pid_str or pid_str != str(key):
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"{label}: player_id={pid!r} does not match profile key '{key}'",
                                )
                            elif pid_str not in self._player_ids:
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"{label} ({prof.get('name', '')}): player_id '{pid_str}' missing from all_players.json",
                                )
                            pname_raw = str(prof.get("name") or "")
                            if has_invisible_format_chars(pname_raw):
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"{label}: player name contains invisible Unicode format character(s): {pname_raw!r}",
                                )
                            _check_nat(
                                "player_career_stats_summary",
                                f"{label} ({pname_raw})",
                                prof.get("nationality", ""),
                                allow_empty=False,
                            )
                            peak_mv = prof.get("peak_market_value")
                            if isinstance(peak_mv, bool) or (
                                peak_mv is not None and not isinstance(peak_mv, (int, float))
                            ):
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"{label}: invalid non-numeric peak_market_value={peak_mv!r}",
                                )
                            elif isinstance(peak_mv, (int, float)) and peak_mv < 0:
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"{label}: negative peak_market_value={peak_mv}",
                                )
                            elif isinstance(peak_mv, (int, float)) and peak_mv == 0:
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"{label}: non-positive peak_market_value={peak_mv} "
                                    f"(expected positive valuation or null)",
                                )
                            if "image_url" in prof:
                                from more_or_less_generator import is_valid_portrait_url

                                img_url = str(prof.get("image_url") or "").strip()
                                if "transfermarkt.technology" in img_url.lower():
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label} ({pname_raw}): prohibited Transfermarkt CDN hotlink image_url={img_url!r}",
                                    )
                                elif img_url and not is_valid_portrait_url(img_url):
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label} ({pname_raw}): unverified or placeholder portrait image_url={img_url!r}",
                                    )
                            club_sec = prof.get("club")
                            if not isinstance(club_sec, dict):
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"{label}: missing or invalid 'club' stats object",
                                )
                            else:
                                clubs = club_sec.get("clubs")
                                if not isinstance(clubs, list) or any(
                                    not isinstance(c, str) or not c.strip() for c in clubs
                                ):
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label}: club.clubs must be a list of non-empty strings",
                                    )
                                else:
                                    youth_clubs = [
                                        c
                                        for c in clubs
                                        if is_youth_or_reserve_club_name(c)
                                        or is_womens_club_name(c)
                                        or (
                                            c.strip().lower() not in SENIOR_CLUB_ALLOWLIST
                                            and YOUTH_CLUB_NAME_RE.search(c)
                                        )
                                    ]
                                    if youth_clubs:
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"{label} ({prof.get('name', '')}): youth/reserve/B-team club(s) leaked into club.clubs: {youth_clubs}",
                                        )
                                    seen_canon: dict[str, str] = {}
                                    dup_canon_clubs: list[str] = []
                                    for c in clubs:
                                        canon_c = (
                                            canonical_club_name(
                                                c,
                                                alias_map=club_alias_map,
                                                normalized_alias_map=club_norm_alias_map,
                                            )
                                            or c.strip()
                                        )
                                        if canon_c in seen_canon:
                                            dup_canon_clubs.append(
                                                f"{seen_canon[canon_c]!r} vs {c!r} -> {canon_c!r}"
                                            )
                                        else:
                                            seen_canon[canon_c] = c
                                    if dup_canon_clubs:
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"{label} ({prof.get('name', '')}): duplicate canonical club(s) in club.clubs: {dup_canon_clubs}",
                                        )
                                    if "distinct_clubs_count" in club_sec:
                                        dcc = club_sec.get("distinct_clubs_count")
                                        if (
                                            not isinstance(dcc, int)
                                            or isinstance(dcc, bool)
                                            or dcc != len(clubs)
                                        ):
                                            self.log_issue(
                                                "player_career_stats_summary",
                                                0,
                                                "ERROR",
                                                f"{label} ({prof.get('name', '')}): distinct_clubs_count={dcc!r} does not match len(club.clubs)={len(clubs)}",
                                            )
                            for sec_name in ("club", "international", "overall"):
                                sec_data = prof.get(sec_name)
                                if isinstance(sec_data, dict):
                                    for stat_k, stat_v in sec_data.items():
                                        if (
                                            isinstance(stat_v, (int, float))
                                            and not isinstance(stat_v, bool)
                                            and stat_v < 0
                                        ):
                                            self.log_issue(
                                                "player_career_stats_summary",
                                                0,
                                                "ERROR",
                                                f"{label}: negative stat {sec_name}.{stat_k}={stat_v}",
                                            )

                            intl_sec = prof.get("international")
                            overall_sec = prof.get("overall")
                            valid_completeness_vals = {
                                "complete",
                                "partial_post_2012",
                                "incomplete",
                            }
                            if "club_stats_completeness" in prof:
                                raw_comp = prof.get("club_stats_completeness")
                                if raw_comp not in valid_completeness_vals:
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label} ({prof.get('name', '')}): invalid club_stats_completeness={raw_comp!r}",
                                    )
                            if "club_stats_source" in prof:
                                raw_src = prof.get("club_stats_source")
                                if not isinstance(raw_src, str) or not raw_src.strip():
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label} ({prof.get('name', '')}): invalid club_stats_source={raw_src!r}",
                                    )
                            completeness = prof.get("club_stats_completeness", "complete")
                            if isinstance(club_sec, dict) and isinstance(intl_sec, dict):
                                club_apps = club_sec.get("appearances", 0)
                                intl_caps = intl_sec.get("caps", 0)
                                intl_goals = intl_sec.get("goals", 0)
                                club_list = club_sec.get("clubs")

                                if (
                                    completeness == "complete"
                                    and isinstance(club_apps, (int, float))
                                    and not isinstance(club_apps, bool)
                                    and isinstance(intl_caps, (int, float))
                                    and not isinstance(intl_caps, bool)
                                    and 0 <= club_apps < intl_caps
                                ):
                                    if club_apps == 0 and intl_caps >= 50:
                                        msg = f"{label} ({prof.get('name', '')}): zero club appearances with {intl_caps} international caps"
                                    else:
                                        msg = f"{label} ({prof.get('name', '')}): club.appearances ({club_apps}) < international.caps ({intl_caps}) while marked club_stats_completeness='complete'"
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        msg,
                                    )

                                if (
                                    completeness == "complete"
                                    and isinstance(club_apps, (int, float))
                                    and not isinstance(club_apps, bool)
                                    and club_apps > 0
                                    and isinstance(club_list, list)
                                    and len(club_list) == 0
                                ):
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label} ({prof.get('name', '')}): club.appearances={club_apps} with empty club.clubs while marked club_stats_completeness='complete'",
                                    )

                                if (
                                    completeness == "complete"
                                    and isinstance(overall_sec, dict)
                                    and pid_str in hist_career_goals_by_pid
                                ):
                                    tot_g_val = overall_sec.get("total_goals")
                                    hist_g_val = hist_career_goals_by_pid[pid_str]
                                    if (
                                        isinstance(tot_g_val, (int, float))
                                        and not isinstance(tot_g_val, bool)
                                        and (hist_g_val - tot_g_val) >= 50
                                    ):
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"{label} ({prof.get('name', '')}): overall.total_goals ({tot_g_val}) trails historical_career_goals.json ({hist_g_val}) by {hist_g_val - tot_g_val} goals while marked club_stats_completeness='complete'",
                                        )

                                wc_goals = intl_sec.get("world_cup_goals", 0)
                                if (
                                    isinstance(wc_goals, (int, float))
                                    and not isinstance(wc_goals, bool)
                                    and wc_goals > 16
                                ):
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label} ({prof.get('name', '')}): impossible world_cup_goals={wc_goals} (> 16 FIFA World Cup finals record)",
                                    )

                                sub_keys = (
                                    "world_cup_goals",
                                    "euro_goals",
                                    "copa_america_goals",
                                    "qualifier_goals",
                                    "friendly_goals",
                                )
                                sub_vals = [
                                    intl_sec.get(k, 0)
                                    for k in sub_keys
                                    if isinstance(intl_sec.get(k, 0), (int, float))
                                    and not isinstance(intl_sec.get(k, 0), bool)
                                ]
                                sub_total = sum(sub_vals)
                                if (
                                    isinstance(intl_goals, (int, float))
                                    and not isinstance(intl_goals, bool)
                                    and sub_total > intl_goals
                                ):
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label} ({prof.get('name', '')}): international tournament/qualifier sub-total ({sub_total}) exceeds international.goals ({intl_goals})",
                                    )
                                if (
                                    isinstance(intl_goals, (int, float))
                                    and not isinstance(intl_goals, bool)
                                    and intl_goals >= 5
                                ):
                                    total_intl_5plus_scorers += 1
                                    is_silent_drop = sub_total == 0
                                    if is_silent_drop:
                                        total_intl_5plus_zero_breakdown += 1
                                    nat_key = str(prof.get("nationality") or "").strip()
                                    if nat_key and nat_key.lower() != "unknown":
                                        counts = intl_scorer_counts_by_nat.setdefault(
                                            nat_key, [0, 0]
                                        )
                                        counts[0] += 1
                                        if is_silent_drop:
                                            counts[1] += 1

                                # Verified senior exceptions whose genuine senior goals exceed caps
                                # (418560: Erling Haaland, 647384: Thelo Aasgaard)
                                senior_goals_gt_caps_allowlist = {"418560", "647384"}
                                if (
                                    isinstance(intl_goals, (int, float))
                                    and isinstance(intl_caps, (int, float))
                                    and not isinstance(intl_goals, bool)
                                    and not isinstance(intl_caps, bool)
                                    and intl_goals > intl_caps
                                    and pid_str not in senior_goals_gt_caps_allowlist
                                ):
                                    self.log_issue(
                                        "player_career_stats_summary",
                                        0,
                                        "ERROR",
                                        f"{label} ({prof.get('name', '')}): unallowlisted international.goals ({intl_goals}) > international.caps ({intl_caps})",
                                    )

                                if isinstance(overall_sec, dict):
                                    club_goals = club_sec.get("goals", 0)
                                    club_assists = club_sec.get("assists", 0)
                                    tot_apps = overall_sec.get("total_appearances")
                                    tot_goals = overall_sec.get("total_goals")
                                    tot_assists = overall_sec.get("total_assists")
                                    tot_ga = overall_sec.get("total_ga")

                                    if (
                                        isinstance(tot_apps, (int, float))
                                        and isinstance(club_apps, (int, float))
                                        and isinstance(intl_caps, (int, float))
                                        and tot_apps != club_apps + intl_caps
                                    ):
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"{label} ({prof.get('name', '')}): overall.total_appearances ({tot_apps}) != club.appearances + international.caps ({club_apps + intl_caps})",
                                        )
                                    if (
                                        isinstance(tot_goals, (int, float))
                                        and isinstance(club_goals, (int, float))
                                        and isinstance(intl_goals, (int, float))
                                        and tot_goals != club_goals + intl_goals
                                    ):
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"{label} ({prof.get('name', '')}): overall.total_goals ({tot_goals}) != club.goals + international.goals ({club_goals + intl_goals})",
                                        )
                                    if (
                                        isinstance(tot_assists, (int, float))
                                        and isinstance(club_assists, (int, float))
                                        and tot_assists < club_assists
                                    ):
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"{label} ({prof.get('name', '')}): overall.total_assists ({tot_assists}) < club.assists ({club_assists})",
                                        )
                                    if (
                                        isinstance(tot_ga, (int, float))
                                        and isinstance(tot_goals, (int, float))
                                        and isinstance(tot_assists, (int, float))
                                        and tot_ga != tot_goals + tot_assists
                                    ):
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"{label} ({prof.get('name', '')}): overall.total_ga ({tot_ga}) != overall.total_goals + overall.total_assists ({tot_goals + tot_assists})",
                                        )

                        # Tier 1 silent-drop coverage invariant for martj42 international breakdowns
                        for nat_name, (nat_total, nat_zero) in sorted(
                            intl_scorer_counts_by_nat.items()
                        ):
                            if nat_total >= 5 and nat_zero == nat_total:
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"data/player_career_stats_summary.json: nationality '{nat_name}' has 100% "
                                    f"all-zero international tournament breakdowns ({nat_zero}/{nat_total} scorers "
                                    f"with international.goals >= 5)",
                                )
                        max_silent_drop_rate = 0.125
                        if total_intl_5plus_scorers >= 20:
                            drop_rate = total_intl_5plus_zero_breakdown / total_intl_5plus_scorers
                            if drop_rate > max_silent_drop_rate:
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"data/player_career_stats_summary.json: international tournament silent-drop "
                                    f"rate {drop_rate:.1%} ({total_intl_5plus_zero_breakdown}/{total_intl_5plus_scorers} "
                                    f"scorers with international.goals >= 5) exceeds regression ceiling "
                                    f"{max_silent_drop_rate:.1%}",
                                )

                        # Canonical display-name parity against all_players.json strictly by numeric player_id
                        ap_path = os.path.join(root_dir, "all_players.json")
                        if os.path.exists(ap_path):
                            try:
                                ap_rows = load_json_cached(ap_path)
                            except Exception:
                                ap_rows = None
                            if isinstance(ap_rows, list):
                                ap_name_by_pid = {}
                                for ap_entry in ap_rows:
                                    if not isinstance(ap_entry, dict):
                                        continue
                                    ap_pid = ap_entry.get("player_id")
                                    if isinstance(ap_pid, int) or (
                                        isinstance(ap_pid, str) and ap_pid.isdigit()
                                    ):
                                        ap_nm = str(ap_entry.get("Name") or "").strip()
                                        if ap_nm:
                                            ap_name_by_pid[str(int(ap_pid))] = ap_nm
                                for key, prof in profiles.items():
                                    if not isinstance(prof, dict):
                                        continue
                                    pid_s = str(prof.get("player_id") or key).strip()
                                    expected_nm = ap_name_by_pid.get(pid_s)
                                    actual_nm = str(prof.get("name") or "").strip()
                                    if expected_nm and actual_nm != expected_nm:
                                        self.log_issue(
                                            "player_career_stats_summary",
                                            0,
                                            "ERROR",
                                            f"data/player_career_stats_summary.json[{key}]: display name "
                                            f"'{actual_nm}' drifts from canonical all_players.json Name '{expected_nm}'",
                                        )

                        # Cross-mode monotonicity: daily_scorers_games.csv rows must not exceed career club totals
                        scorers_csv_path = os.path.join(root_dir, "daily_scorers_games.csv")
                        if os.path.exists(scorers_csv_path):
                            try:
                                with open(scorers_csv_path, encoding="utf-8", newline="") as sf:
                                    for row_num, srow in enumerate(csv.DictReader(sf), start=2):
                                        spid = str(srow.get("player_id") or "").strip()
                                        if not spid or spid not in profiles:
                                            continue
                                        sprof = profiles[spid]
                                        if not isinstance(sprof, dict):
                                            continue
                                        sclub = sprof.get("club")
                                        if not isinstance(sclub, dict):
                                            continue
                                        try:
                                            row_goals = int(srow.get("goals") or 0)
                                        except (TypeError, ValueError):
                                            row_goals = 0
                                        try:
                                            row_apps = int(srow.get("appearances") or 0)
                                        except (TypeError, ValueError):
                                            row_apps = 0
                                        club_goals_val = int(sclub.get("goals") or 0)
                                        club_apps_val = int(sclub.get("appearances") or 0)
                                        target_lbl = str(srow.get("selected_target") or "").strip()
                                        if row_goals > club_goals_val:
                                            self.log_issue(
                                                "player_career_stats_summary",
                                                0,
                                                "ERROR",
                                                f"Cross-mode goal inversion at daily_scorers_games.csv:{row_num} "
                                                f"(player_id={spid}, {sprof.get('name', '')}, {target_lbl}): "
                                                f"Top Scorers goals ({row_goals}) > career club.goals ({club_goals_val})",
                                            )
                                        if row_apps > club_apps_val:
                                            self.log_issue(
                                                "player_career_stats_summary",
                                                0,
                                                "ERROR",
                                                f"Cross-mode appearance inversion at daily_scorers_games.csv:{row_num} "
                                                f"(player_id={spid}, {sprof.get('name', '')}, {target_lbl}): "
                                                f"Top Scorers appearances ({row_apps}) > career club.appearances ({club_apps_val})",
                                            )
                            except Exception as exc:
                                self.log_issue(
                                    "player_career_stats_summary",
                                    0,
                                    "ERROR",
                                    f"Failed cross-mode monotonicity check against daily_scorers_games.csv ({exc})",
                                )

        # 1b. Audit canonical shared_clubs in daily_teammates_games.csv and daily_played_with_games.csv
        teammates_csv_path = os.path.join(root_dir, "daily_teammates_games.csv")
        if os.path.exists(teammates_csv_path):
            try:
                with open(teammates_csv_path, encoding="utf-8", newline="") as tf:
                    for row_num, trow in enumerate(csv.DictReader(tf), start=2):
                        raw_tms = trow.get("teammates") or ""
                        if not raw_tms.strip():
                            continue
                        try:
                            tms_list = json.loads(raw_tms)
                        except Exception:
                            continue
                        if not isinstance(tms_list, list):
                            continue
                        gday = int(trow.get("game_day") or 0)
                        for tm in tms_list:
                            if not isinstance(tm, dict):
                                continue
                            for sc in tm.get("shared_clubs") or []:
                                if not isinstance(sc, str) or not sc.strip():
                                    continue
                                canon_sc = (
                                    canonical_club_name(
                                        sc,
                                        alias_map=club_alias_map,
                                        normalized_alias_map=club_norm_alias_map,
                                    )
                                    or sc.strip()
                                )
                                if canon_sc != sc:
                                    self.log_issue(
                                        "teammates",
                                        gday,
                                        "ERROR",
                                        f"daily_teammates_games.csv:{row_num} ({trow.get('name', '')} / {tm.get('name', '')}): "
                                        f"non-canonical shared_clubs entry {sc!r} (expected {canon_sc!r})",
                                    )
            except Exception as exc:
                self.log_issue(
                    "teammates",
                    0,
                    "ERROR",
                    f"Failed shared_clubs canonicalization audit for daily_teammates_games.csv ({exc})",
                )

        played_with_csv_path = os.path.join(root_dir, "daily_played_with_games.csv")
        if os.path.exists(played_with_csv_path):
            try:
                with open(played_with_csv_path, encoding="utf-8", newline="") as pwf:
                    for row_num, pwrow in enumerate(csv.DictReader(pwf), start=2):
                        raw_sc = pwrow.get("shared_clubs") or ""
                        if not raw_sc.strip():
                            continue
                        try:
                            sc_list = json.loads(raw_sc)
                        except Exception:
                            continue
                        if not isinstance(sc_list, list):
                            continue
                        gday = int(pwrow.get("game_day") or 0)
                        for sc in sc_list:
                            if not isinstance(sc, str) or not sc.strip():
                                continue
                            canon_sc = (
                                canonical_club_name(
                                    sc,
                                    alias_map=club_alias_map,
                                    normalized_alias_map=club_norm_alias_map,
                                )
                                or sc.strip()
                            )
                            if canon_sc != sc:
                                self.log_issue(
                                    "played_with",
                                    gday,
                                    "ERROR",
                                    f"daily_played_with_games.csv:{row_num} ({pwrow.get('mystery_player', '')} / {pwrow.get('teammate_name', '')}): "
                                    f"non-canonical shared_clubs entry {sc!r} (expected {canon_sc!r})",
                                )
            except Exception as exc:
                self.log_issue(
                    "played_with",
                    0,
                    "ERROR",
                    f"Failed shared_clubs canonicalization audit for daily_played_with_games.csv ({exc})",
                )

        # 2. Audit historical_careers.json
        hc_path = os.path.join(root_dir, "historical_careers.json")
        if os.path.exists(hc_path):
            try:
                hc = load_json_cached(hc_path)
            except Exception as exc:
                self.log_issue(
                    "historical_careers",
                    0,
                    "ERROR",
                    f"historical_careers.json: failed to parse JSON ({exc})",
                )
                hc = None

            if hc is not None:
                if not isinstance(hc, dict) or not hc:
                    self.log_issue(
                        "historical_careers",
                        0,
                        "ERROR",
                        "historical_careers.json: top-level JSON must be a non-empty object",
                    )
                else:
                    resolver = self._get_player_resolver()
                    ap_nat_by_id = {}
                    for _ap in self.all_players:
                        if isinstance(_ap, dict) and _ap.get("player_id") is not None:
                            _ap_nat = canonicalize_country(
                                str(_ap.get("Nationality") or "").strip()
                            )
                            if _ap_nat:
                                ap_nat_by_id[str(_ap["player_id"]).strip()] = _ap_nat
                    for pname, rec in hc.items():
                        label = f"historical_careers.json['{pname}']"
                        if not isinstance(rec, dict):
                            self.log_issue(
                                "historical_careers",
                                0,
                                "ERROR",
                                f"{label}: entry must be an object",
                            )
                            continue
                        if normalize_str(pname) not in self.player_set:
                            self.log_issue(
                                "historical_careers",
                                0,
                                "ERROR",
                                f"{label}: player '{pname}' missing from all_players.json",
                            )
                        hc_pid = rec.get("player_id")
                        if hc_pid is not None:
                            canon_hc = resolver.canonical_name_for_id(hc_pid)
                            if canon_hc and pname != canon_hc:
                                self.log_issue(
                                    "historical_careers",
                                    0,
                                    "ERROR",
                                    f"{label}: key name '{pname}' does not match canonical "
                                    f"all_players.json Name '{canon_hc}' for player_id={hc_pid}",
                                )
                            hc_nat_canon = canonicalize_country(
                                str(rec.get("nationality") or "").strip()
                            )
                            ap_nat_canon = ap_nat_by_id.get(str(hc_pid).strip(), "")
                            if hc_nat_canon and ap_nat_canon and hc_nat_canon != ap_nat_canon:
                                self.log_issue(
                                    "historical_careers",
                                    0,
                                    "ERROR",
                                    f"{label} (player_id={hc_pid}): Nationality contradiction "
                                    f"'{hc_nat_canon}' vs all_players.json '{ap_nat_canon}'",
                                )
                        _check_nat(
                            "historical_careers",
                            label,
                            rec.get("nationality", ""),
                            allow_empty=False,
                        )
                        clubs = rec.get("clubs")
                        if (
                            not isinstance(clubs, list)
                            or not clubs
                            or any(not isinstance(c, str) or not c.strip() for c in clubs)
                        ):
                            self.log_issue(
                                "historical_careers",
                                0,
                                "ERROR",
                                f"{label}: 'clubs' must be a non-empty list of non-empty strings",
                            )
                        else:
                            for club in clubs:
                                self.ensure_club_exists(club.strip(), "historical_careers", 0)

        # 2b. Audit data/world_cup_top_scorers.json
        wc_ts_path = os.path.join(root_dir, "data", "world_cup_top_scorers.json")
        if os.path.exists(wc_ts_path):
            try:
                with open(wc_ts_path, encoding="utf-8") as f:
                    wc_ts = json.load(f)
            except Exception as exc:
                self.log_issue(
                    "world_cup_top_scorers",
                    0,
                    "ERROR",
                    f"data/world_cup_top_scorers.json: failed to parse JSON ({exc})",
                )
                wc_ts = None

            if wc_ts is not None:
                if not isinstance(wc_ts, list) or not wc_ts:
                    self.log_issue(
                        "world_cup_top_scorers",
                        0,
                        "ERROR",
                        "data/world_cup_top_scorers.json: top-level JSON must be a non-empty list",
                    )
                else:
                    career_profiles_map = self._load_career_stats_profiles(root_dir=root_dir)
                    self._audit_world_cup_top_scorers_entries(
                        wc_ts,
                        dataset_label="world_cup_top_scorers",
                        source_label="data/world_cup_top_scorers.json",
                        root_dir=root_dir,
                        career_profiles_map=career_profiles_map,
                    )

        # 2c. Audit data/world_cup_linem_up.json
        wc_lu_path = os.path.join(root_dir, "data", "world_cup_linem_up.json")
        if os.path.exists(wc_lu_path):
            try:
                with open(wc_lu_path, encoding="utf-8") as f:
                    wc_lu = json.load(f)
            except Exception as exc:
                self.log_issue(
                    "world_cup_linem_up",
                    0,
                    "ERROR",
                    f"data/world_cup_linem_up.json: failed to parse JSON ({exc})",
                )
                wc_lu = None

            if wc_lu is not None:
                if not isinstance(wc_lu, list) or not wc_lu:
                    self.log_issue(
                        "world_cup_linem_up",
                        0,
                        "ERROR",
                        "data/world_cup_linem_up.json: top-level JSON must be a non-empty list",
                    )
                else:
                    peak_mv_map = self._load_peak_market_values(root_dir=root_dir)
                    career_profiles_map = self._load_career_stats_profiles(root_dir=root_dir)
                    self._audit_world_cup_linem_up_matches(
                        wc_lu,
                        dataset_label="world_cup_linem_up",
                        source_label="data/world_cup_linem_up.json",
                        root_dir=root_dir,
                        peak_mv_map=peak_mv_map,
                        career_profiles_map=career_profiles_map,
                    )

        # 2c-ii. Audit data/europa_league_linem_up.json
        el_lu_path = os.path.join(root_dir, "data", "europa_league_linem_up.json")
        if os.path.exists(el_lu_path):
            try:
                with open(el_lu_path, encoding="utf-8") as f:
                    el_lu = json.load(f)
            except Exception as exc:
                self.log_issue(
                    "europa_league_linem_up",
                    0,
                    "ERROR",
                    f"data/europa_league_linem_up.json: failed to parse JSON ({exc})",
                )
                el_lu = None

            if el_lu is not None:
                if not isinstance(el_lu, list) or not el_lu:
                    self.log_issue(
                        "europa_league_linem_up",
                        0,
                        "ERROR",
                        "data/europa_league_linem_up.json: top-level JSON must be a non-empty list",
                    )
                else:
                    peak_mv_map = self._load_peak_market_values(root_dir=root_dir)
                    career_profiles_map = self._load_career_stats_profiles(root_dir=root_dir)
                    self._audit_world_cup_linem_up_matches(
                        el_lu,
                        dataset_label="europa_league_linem_up",
                        source_label="data/europa_league_linem_up.json",
                        root_dir=root_dir,
                        peak_mv_map=peak_mv_map,
                        career_profiles_map=career_profiles_map,
                        national_team_mode=False,
                    )

        # 2d. Audit data/league_membership_index.json
        lmi_path = os.path.join(root_dir, "data", "league_membership_index.json")
        if os.path.exists(lmi_path):
            try:
                with open(lmi_path, encoding="utf-8") as f:
                    lmi = json.load(f)
            except Exception as exc:
                self.log_issue(
                    "league_membership_index",
                    0,
                    "ERROR",
                    f"data/league_membership_index.json: failed to parse JSON ({exc})",
                )
                lmi = None

            if lmi is not None:
                comps = lmi.get("competitions") if isinstance(lmi, dict) else None
                if not isinstance(comps, dict) or not comps:
                    self.log_issue(
                        "league_membership_index",
                        0,
                        "ERROR",
                        "data/league_membership_index.json: 'competitions' must be a non-empty object",
                    )
                else:
                    numeric_club_ids = {
                        c["club_id"]
                        for c in self.all_clubs
                        if isinstance(c, dict)
                        and isinstance(c.get("club_id"), int)
                        and not isinstance(c.get("club_id"), bool)
                        and c["club_id"] > 0
                    }
                    for comp_id, comp_data in comps.items():
                        if not isinstance(comp_data, dict):
                            self.log_issue(
                                "league_membership_index",
                                0,
                                "ERROR",
                                f"data/league_membership_index.json[{comp_id}]: competition entry must be an object",
                            )
                            continue
                        club_ids = comp_data.get("club_ids")
                        if not isinstance(club_ids, list):
                            self.log_issue(
                                "league_membership_index",
                                0,
                                "ERROR",
                                f"data/league_membership_index.json[{comp_id}]: 'club_ids' must be a list",
                            )
                        else:
                            missing_cids = []
                            for cid in club_ids:
                                if not (
                                    isinstance(cid, int) and not isinstance(cid, bool) and cid > 0
                                ):
                                    self.log_issue(
                                        "league_membership_index",
                                        0,
                                        "ERROR",
                                        f"data/league_membership_index.json[{comp_id}]: non-numeric or invalid club_id={cid!r}",
                                    )
                                elif numeric_club_ids and cid not in numeric_club_ids:
                                    missing_cids.append(cid)
                            for cid in missing_cids[:25]:
                                self.log_issue(
                                    "league_membership_index",
                                    0,
                                    "ERROR",
                                    f"data/league_membership_index.json[{comp_id}]: club_id={cid} missing from all_clubs.json",
                                    "club",
                                    str(cid),
                                )
                            if len(missing_cids) > 25:
                                self.log_issue(
                                    "league_membership_index",
                                    0,
                                    "ERROR",
                                    f"data/league_membership_index.json[{comp_id}]: {len(missing_cids) - 25} additional club_id(s) missing from all_clubs.json",
                                )

                        player_ids = comp_data.get("player_ids")
                        if not isinstance(player_ids, list):
                            self.log_issue(
                                "league_membership_index",
                                0,
                                "ERROR",
                                f"data/league_membership_index.json[{comp_id}]: 'player_ids' must be a list",
                            )
                        else:
                            missing_pids = []
                            for pid in player_ids:
                                if not (
                                    isinstance(pid, int) and not isinstance(pid, bool) and pid > 0
                                ):
                                    self.log_issue(
                                        "league_membership_index",
                                        0,
                                        "ERROR",
                                        f"data/league_membership_index.json[{comp_id}]: non-numeric or invalid player_id={pid!r}",
                                    )
                                elif self._player_ids and str(pid) not in self._player_ids:
                                    missing_pids.append(pid)
                            for pid in missing_pids[:25]:
                                self.log_issue(
                                    "league_membership_index",
                                    0,
                                    "ERROR",
                                    f"data/league_membership_index.json[{comp_id}]: player_id={pid} missing from all_players.json",
                                    "player",
                                    str(pid),
                                )
                            if len(missing_pids) > 25:
                                self.log_issue(
                                    "league_membership_index",
                                    0,
                                    "ERROR",
                                    f"data/league_membership_index.json[{comp_id}]: {len(missing_pids) - 25} additional player_id(s) missing from all_players.json",
                                )
                            if comp_id == "GB1":
                                pid_set = {
                                    pid
                                    for pid in player_ids
                                    if isinstance(pid, int) and not isinstance(pid, bool)
                                }
                                forbidden_lower_div_gb1 = {
                                    136581: "Aaron Martin (Southampton 2009-2012 lower division)",
                                    84781: "Oscar Gobern (Southampton 2008-2011 lower division)",
                                    31555: "Dan Harding (Southampton/Reading 2008-2012 lower division)",
                                }
                                for bad_pid, desc in forbidden_lower_div_gb1.items():
                                    if bad_pid in pid_set:
                                        self.log_issue(
                                            "league_membership_index",
                                            0,
                                            "ERROR",
                                            f"data/league_membership_index.json[GB1]: lower-division-only player_id={bad_pid} ({desc}) must not be indexed",
                                            "player",
                                            str(bad_pid),
                                        )

        # 2e. Audit data/top5_club_seasons.json
        t5_path = os.path.join(root_dir, "data", "top5_club_seasons.json")
        if os.path.exists(t5_path):
            try:
                with open(t5_path, encoding="utf-8") as f:
                    t5_data = json.load(f)
            except Exception as exc:
                self.log_issue(
                    "top5_club_seasons",
                    0,
                    "ERROR",
                    f"data/top5_club_seasons.json: failed to parse JSON ({exc})",
                )
                t5_data = None

            if t5_data is not None:
                t5_comps = t5_data.get("competitions") if isinstance(t5_data, dict) else None
                required_top5 = ("GB1", "ES1", "L1", "IT1", "FR1")
                if not isinstance(t5_comps, dict) or not t5_comps:
                    self.log_issue(
                        "top5_club_seasons",
                        0,
                        "ERROR",
                        "data/top5_club_seasons.json: 'competitions' must be a non-empty object",
                    )
                else:
                    numeric_club_ids = {
                        c["club_id"]
                        for c in self.all_clubs
                        if isinstance(c, dict)
                        and isinstance(c.get("club_id"), int)
                        and not isinstance(c.get("club_id"), bool)
                        and c["club_id"] > 0
                    }
                    for req_comp in required_top5:
                        if req_comp not in t5_comps:
                            self.log_issue(
                                "top5_club_seasons",
                                0,
                                "ERROR",
                                f"data/top5_club_seasons.json: missing required Top-5 competition '{req_comp}'",
                            )

                    excluded_relegated_checks = {
                        ("GB1", 180): ("Southampton", set(range(2005, 2012))),
                        ("GB1", 512): ("Stoke City", set(range(1985, 2008))),
                        ("GB1", 1071): ("Wigan Athletic", set(range(1950, 2005))),
                        ("GB1", 399): ("Leeds United", set(range(2004, 2012))),
                        ("GB1", 762): ("Newcastle United", {2009}),
                        ("ES1", 3709): ("Getafe", set(range(1950, 2004))),
                        ("ES1", 681): ("Real Sociedad", {2007, 2008, 2009}),
                        ("ES1", 13): ("Atletico Madrid", {2000, 2001}),
                        ("L1", 533): ("TSG Hoffenheim", set(range(1950, 2008))),
                        ("IT1", 6195): ("Napoli", set(range(2001, 2007))),
                        ("IT1", 506): ("Juventus", {2006}),
                        ("FR1", 162): ("AS Monaco", {2011}),
                    }

                    for comp_id, comp_entry in t5_comps.items():
                        if comp_id not in required_top5:
                            self.log_issue(
                                "top5_club_seasons",
                                0,
                                "ERROR",
                                f"data/top5_club_seasons.json: unexpected competition key '{comp_id}'",
                            )
                            continue
                        if not isinstance(comp_entry, dict):
                            self.log_issue(
                                "top5_club_seasons",
                                0,
                                "ERROR",
                                f"data/top5_club_seasons.json[{comp_id}]: entry must be an object",
                            )
                            continue
                        clubs_map = comp_entry.get("clubs")
                        if not isinstance(clubs_map, dict) or not clubs_map:
                            self.log_issue(
                                "top5_club_seasons",
                                0,
                                "ERROR",
                                f"data/top5_club_seasons.json[{comp_id}]: 'clubs' must be a non-empty object",
                            )
                            continue

                        missing_cids = []
                        for cid_key, seasons in clubs_map.items():
                            if not (
                                isinstance(cid_key, str) and cid_key.isdigit() and int(cid_key) > 0
                            ):
                                self.log_issue(
                                    "top5_club_seasons",
                                    0,
                                    "ERROR",
                                    f"data/top5_club_seasons.json[{comp_id}]: non-numeric or invalid club_id key={cid_key!r}",
                                )
                                continue
                            cid_int = int(cid_key)
                            if numeric_club_ids and cid_int not in numeric_club_ids:
                                missing_cids.append(cid_int)
                            if not isinstance(seasons, list) or not seasons:
                                self.log_issue(
                                    "top5_club_seasons",
                                    0,
                                    "ERROR",
                                    f"data/top5_club_seasons.json[{comp_id}][{cid_int}]: seasons must be a non-empty list",
                                )
                                continue
                            invalid_years = [
                                y
                                for y in seasons
                                if not (
                                    isinstance(y, int)
                                    and not isinstance(y, bool)
                                    and 1950 <= y <= 2011
                                )
                            ]
                            if invalid_years:
                                self.log_issue(
                                    "top5_club_seasons",
                                    0,
                                    "ERROR",
                                    f"data/top5_club_seasons.json[{comp_id}][{cid_int}]: invalid season year(s) {invalid_years[:10]} (expected 1950..2011)",
                                )
                                continue
                            if seasons != sorted(set(seasons)):
                                self.log_issue(
                                    "top5_club_seasons",
                                    0,
                                    "ERROR",
                                    f"data/top5_club_seasons.json[{comp_id}][{cid_int}]: season list must be strictly sorted and deduplicated",
                                )
                            check_entry = excluded_relegated_checks.get((comp_id, cid_int))
                            if check_entry:
                                club_label, forbidden_years = check_entry
                                bad_overlap = sorted(set(seasons) & forbidden_years)
                                if bad_overlap:
                                    self.log_issue(
                                        "top5_club_seasons",
                                        0,
                                        "ERROR",
                                        f"data/top5_club_seasons.json[{comp_id}][{cid_int}]: {club_label} includes relegated/lower-division season(s) {bad_overlap}",
                                    )

                        for cid in missing_cids[:25]:
                            self.log_issue(
                                "top5_club_seasons",
                                0,
                                "ERROR",
                                f"data/top5_club_seasons.json[{comp_id}]: club_id={cid} missing from all_clubs.json",
                                "club",
                                str(cid),
                            )
                        if len(missing_cids) > 25:
                            self.log_issue(
                                "top5_club_seasons",
                                0,
                                "ERROR",
                                f"data/top5_club_seasons.json[{comp_id}]: {len(missing_cids) - 25} additional club_id(s) missing from all_clubs.json",
                            )

        # 3. Audit all static League Mode packs under games/league-packs/ for player_id -> Name parity
        self.audit_league_packs(root_dir=root_dir)

        # 4. Deterministic Tier 1 club-homonym collision regression checks
        self.audit_club_homonym_regressions(root_dir=root_dir)

        # 5. Deterministic Tier 1 free delta pipeline crosswalk, freshness, and hotlink checks
        self.audit_free_delta_pipeline(root_dir=root_dir)

        return sum(1 for i in self.issues[issues_before:] if i.get("severity") == "ERROR")

    def audit_free_delta_pipeline(self, root_dir=PROJECT_ROOT):
        """Deterministic Tier 1 audit for data/entity_crosswalk.json and data/delta/*.json."""
        issues_before = len(self.issues)
        cw_path = os.path.join(root_dir, "data", "entity_crosswalk.json")
        if os.path.exists(cw_path):
            try:
                cw = load_json_cached(cw_path)
            except Exception as exc:
                self.log_issue(
                    "entity_crosswalk",
                    0,
                    "ERROR",
                    f"data/entity_crosswalk.json: failed to parse JSON ({exc})",
                )
                cw = None
            if isinstance(cw, dict):
                unresolved = cw.get("unresolved_homonyms") or []
                if unresolved:
                    self.log_issue(
                        "entity_crosswalk",
                        0,
                        "ERROR",
                        f"data/entity_crosswalk.json: {len(unresolved)} unresolved homonym collision(s) require review in data/aliases_config.json",
                    )
                cov = cw.get("coverage") or {}
                top5_pct = float(cov.get("top5_clubs_pct") or 0.0)
                players_pct = float(cov.get("prominent_players_pct") or 0.0)
                if top5_pct < 95.0:
                    self.log_issue(
                        "entity_crosswalk",
                        0,
                        "ERROR",
                        f"data/entity_crosswalk.json: top5_clubs_pct={top5_pct:.2f}% below 95.0% threshold",
                    )
                if players_pct < 95.0:
                    self.log_issue(
                        "entity_crosswalk",
                        0,
                        "ERROR",
                        f"data/entity_crosswalk.json: prominent_players_pct={players_pct:.2f}% below 95.0% threshold",
                    )
                for bucket_name in ("clubs", "players"):
                    bucket = cw.get(bucket_name) or {}
                    seen_qids: dict[str, str] = {}
                    for eid, rec in bucket.items():
                        if not isinstance(rec, dict):
                            continue
                        qid = rec.get("wikidata_qid")
                        if qid:
                            if qid in seen_qids and seen_qids[qid] != str(eid):
                                self.log_issue(
                                    "entity_crosswalk",
                                    0,
                                    "ERROR",
                                    f"data/entity_crosswalk.json[{bucket_name}]: duplicate wikidata_qid={qid} for {seen_qids[qid]} and {eid}",
                                )
                            else:
                                seen_qids[qid] = str(eid)

        delta_dir = os.path.join(root_dir, "data", "delta")
        for fname in (
            "club_stints_delta.json",
            "portraits_delta.json",
            "squads_delta.json",
            "scorers_delta.json",
        ):
            fpath = os.path.join(delta_dir, fname)
            if not os.path.exists(fpath):
                continue
            try:
                payload = load_json_cached(fpath)
            except Exception as exc:
                self.log_issue(
                    "free_delta_pipeline",
                    0,
                    "ERROR",
                    f"data/delta/{fname}: failed to parse JSON ({exc})",
                )
                continue
            if not isinstance(payload, dict):
                self.log_issue(
                    "free_delta_pipeline",
                    0,
                    "ERROR",
                    f"data/delta/{fname}: top-level JSON must be an object",
                )
                continue
            as_of = str(payload.get("as_of_date") or "").strip()
            if not re.match(r"^\d{4}-\d{2}-\d{2}$", as_of):
                self.log_issue(
                    "free_delta_pipeline",
                    0,
                    "ERROR",
                    f"data/delta/{fname}: invalid or missing as_of_date={as_of!r}",
                )
            if fname == "portraits_delta.json":
                for pid, rec in (payload.get("portraits") or {}).items():
                    if not isinstance(rec, dict):
                        continue
                    img_url = str(rec.get("image_url") or "")
                    if "transfermarkt.technology" in img_url.lower():
                        self.log_issue(
                            "free_delta_pipeline",
                            0,
                            "ERROR",
                            f"data/delta/portraits_delta.json[{pid}]: prohibited Transfermarkt hotlink {img_url!r}",
                        )
            elif fname == "club_stints_delta.json":
                all_clubs_path = os.path.join(root_dir, "all_clubs.json")
                if not os.path.exists(all_clubs_path):
                    all_clubs_path = os.path.join(PROJECT_ROOT, "all_clubs.json")
                canonical_club_names: set[str] = set()
                if os.path.exists(all_clubs_path):
                    try:
                        all_clubs_raw = load_json_cached(all_clubs_path)
                        if isinstance(all_clubs_raw, list):
                            canonical_club_names = {
                                str(c.get("name") or "").strip()
                                for c in all_clubs_raw
                                if isinstance(c, dict) and str(c.get("name") or "").strip()
                            }
                    except Exception:
                        canonical_club_names = set()
                for idx, stint in enumerate(payload.get("stints") or []):
                    if not isinstance(stint, dict):
                        continue
                    cname = str(stint.get("club_name") or "").strip()
                    cid = stint.get("club_id")
                    if cid is None:
                        self.log_issue(
                            "free_delta_pipeline",
                            0,
                            "ERROR",
                            f"data/delta/club_stints_delta.json[{idx}]: unresolved club_id=None for club_name={cname!r}",
                        )
                    cname_lower = cname.lower()
                    if (
                        "national football team" in cname_lower
                        or "national soccer team" in cname_lower
                        or "national team" in cname_lower
                        or " men's national " in cname_lower
                        or " women's national " in cname_lower
                        or is_national_team_country_name(cname)
                        or is_youth_or_reserve_club_name(cname)
                        or is_womens_club_name(cname)
                    ):
                        self.log_issue(
                            "free_delta_pipeline",
                            0,
                            "ERROR",
                            f"data/delta/club_stints_delta.json[{idx}]: prohibited national/non-senior team {cname!r}",
                        )
                    elif canonical_club_names and cname not in canonical_club_names:
                        self.log_issue(
                            "free_delta_pipeline",
                            0,
                            "ERROR",
                            f"data/delta/club_stints_delta.json[{idx}]: uncanonicalized club_name={cname!r} absent from all_clubs.json",
                        )
            elif fname == "squads_delta.json":
                comps = payload.get("competitions") or {}
                total_teams = sum(
                    len(c.get("teams") or []) for c in comps.values() if isinstance(c, dict)
                )
                if total_teams == 0:
                    fd_mode = str(payload.get("mode") or "unknown")
                    severity = "ERROR" if fd_mode == "live_free_tier" else "WARNING"
                    self.log_issue(
                        "free_delta_pipeline",
                        0,
                        severity,
                        f"data/delta/squads_delta.json: 0 teams populated across {len(comps)} competitions (mode={fd_mode})",
                    )
            elif fname == "scorers_delta.json":
                comps = payload.get("competitions") or {}
                total_scorers = sum(
                    len(c.get("scorers") or []) for c in comps.values() if isinstance(c, dict)
                )
                if total_scorers == 0:
                    fd_mode = str(payload.get("mode") or "unknown")
                    severity = "ERROR" if fd_mode == "live_free_tier" else "WARNING"
                    self.log_issue(
                        "free_delta_pipeline",
                        0,
                        severity,
                        f"data/delta/scorers_delta.json: 0 scorers populated across {len(comps)} competitions (mode={fd_mode})",
                    )

        # Tier 1 Transfermarkt hotlink guard across daily_teammates_games.csv and Teammates league packs
        tm_csv_path = os.path.join(root_dir, "daily_teammates_games.csv")
        if os.path.exists(tm_csv_path):
            try:
                with open(tm_csv_path, encoding="utf-8") as fh:
                    tm_csv_text = fh.read()
                if "transfermarkt.technology" in tm_csv_text.lower():
                    hit_count = tm_csv_text.lower().count("transfermarkt.technology")
                    self.log_issue(
                        "free_delta_pipeline",
                        0,
                        "ERROR",
                        f"daily_teammates_games.csv: {hit_count} prohibited Transfermarkt hotlink URL(s) detected",
                    )
            except OSError as exc:
                self.log_issue(
                    "free_delta_pipeline",
                    0,
                    "ERROR",
                    f"daily_teammates_games.csv: failed to read for hotlink audit ({exc})",
                )

        lp_pattern = os.path.join(root_dir, "games", "league-packs", "*", "teammates", "*.json")
        for lp_path in sorted(glob.glob(lp_pattern)):
            try:
                with open(lp_path, encoding="utf-8") as fh:
                    lp_text = fh.read()
                if "transfermarkt.technology" in lp_text.lower():
                    hit_count = lp_text.lower().count("transfermarkt.technology")
                    rel_lp = os.path.relpath(lp_path, root_dir)
                    self.log_issue(
                        "free_delta_pipeline",
                        0,
                        "ERROR",
                        f"{rel_lp}: {hit_count} prohibited Transfermarkt hotlink URL(s) detected",
                    )
            except OSError as exc:
                rel_lp = os.path.relpath(lp_path, root_dir)
                self.log_issue(
                    "free_delta_pipeline",
                    0,
                    "ERROR",
                    f"{rel_lp}: failed to read for hotlink audit ({exc})",
                )
        return len(self.issues) - issues_before

    def audit_club_homonym_regressions(self, root_dir=PROJECT_ROOT):
        """
        Deterministic Tier 1 regression guard rejecting known club-homonym false
        positives across .player_career_db.pkl, daily puzzle CSVs, and static
        league packs under games/league-packs/.
        """
        issues_before = len(self.issues)

        # Known homonym false-positive (player_id, club_name, description) edges
        forbidden_club_edges = (
            (15453, "Al-Ittihad", "Dario Baccin (Al-Ittihad Tripoli != Al-Ittihad Jeddah)"),
            (856143, "Liverpool", "Luciano Rodríguez (Liverpool Montevideo != Liverpool FC)"),
            (468174, "Barcelona", "Félix Torres (Barcelona SC Guayaquil != FC Barcelona)"),
            (37834, "Barcelona", "Felipe Caicedo (Barcelona SC Guayaquil != FC Barcelona)"),
        )
        forbidden_pfc_pairs = {
            ("Barcelona", "Ecuador"),
            ("Everton", "Chile"),
        }

        # 1. Career DB checks (when present in root_dir)
        career_db_path = os.path.join(root_dir, ".player_career_db.pkl")
        if os.path.isfile(career_db_path):
            try:
                _, _, c2e, _en, ec = load_career_db_cached(career_db_path)
            except Exception as exc:
                self.log_issue(
                    "club_homonym_guard",
                    0,
                    "ERROR",
                    f".player_career_db.pkl: failed to load for homonym audit ({exc})",
                )
            else:
                for pid, club_name, reason in forbidden_club_edges:
                    if club_name in ec.get(pid, set()) or pid in c2e.get(club_name, set()):
                        self.log_issue(
                            "club_homonym_guard",
                            0,
                            "ERROR",
                            f".player_career_db.pkl: forbidden homonym edge player_id={pid} -> '{club_name}' ({reason})",
                            "player",
                            str(pid),
                        )
                for club_name, nat in sorted(forbidden_pfc_pairs):
                    overlap = c2e.get(club_name, set()) & c2e.get(nat, set())
                    if overlap:
                        self.log_issue(
                            "club_homonym_guard",
                            0,
                            "ERROR",
                            f".player_career_db.pkl: unexpected homonym overlap for {club_name} + {nat} ({len(overlap)} entity/entities)",
                            "club",
                            club_name,
                        )

        # 2. Daily Passport FC CSV checks
        pfc_csv = os.path.join(root_dir, "daily_passport_fc_games.csv")
        if os.path.isfile(pfc_csv):
            with open(pfc_csv, newline="", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    day = int(row.get("game_day") or 0)
                    club = (row.get("club") or "").strip()
                    nat = (row.get("nationality") or "").strip()
                    if (club, nat) in forbidden_pfc_pairs:
                        self.log_issue(
                            "passport_fc",
                            day,
                            "ERROR",
                            f"Homonym false-positive Passport FC pair ({club} + {nat}) in daily_passport_fc_games.csv",
                            "club",
                            club,
                        )
                    try:
                        pids = set(json.loads(row.get("valid_player_ids") or "[]"))
                    except Exception:
                        pids = set()
                    for pid, bad_club, reason in forbidden_club_edges:
                        if club == bad_club and (pid in pids or str(pid) in pids):
                            self.log_issue(
                                "passport_fc",
                                day,
                                "ERROR",
                                f"Homonym false-positive player_id={pid} in {club} pool ({reason})",
                                "player",
                                str(pid),
                            )

        # 3. Daily This & That CSV checks
        tat_csv = os.path.join(root_dir, "daily_this_and_that_games.csv")
        if os.path.isfile(tat_csv):
            with open(tat_csv, newline="", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    day = int(row.get("game_day") or 0)
                    st_a = row.get("statement_a") or ""
                    st_b = row.get("statement_b") or ""
                    combined = f"{st_a} | {st_b}"
                    try:
                        pids = set(json.loads(row.get("valid_player_ids") or "[]"))
                    except Exception:
                        pids = set()
                    if "Saudi Pro League" in combined and (15453 in pids or "15453" in pids):
                        self.log_issue(
                            "this_and_that",
                            day,
                            "ERROR",
                            "Homonym false-positive Dario Baccin (15453) in Saudi Pro League pool",
                            "player",
                            "15453",
                        )
                    if "Liverpool" in combined and (856143 in pids or "856143" in pids):
                        self.log_issue(
                            "this_and_that",
                            day,
                            "ERROR",
                            "Homonym false-positive Luciano Rodríguez (856143) in Liverpool pool",
                            "player",
                            "856143",
                        )

        # 4. Daily Player Chain CSV checks
        pc_csv = os.path.join(root_dir, "daily_player_chain_games.csv")
        if os.path.isfile(pc_csv):
            with open(pc_csv, newline="", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    day = int(row.get("game_day") or 0)
                    try:
                        active_clubs = set(json.loads(row.get("active_clubs") or "[]"))
                        pids = set(json.loads(row.get("valid_player_ids") or "[]"))
                    except Exception:
                        continue
                    for pid, bad_club, reason in forbidden_club_edges:
                        if bad_club in active_clubs and (pid in pids or str(pid) in pids):
                            self.log_issue(
                                "player_chain",
                                day,
                                "ERROR",
                                f"Homonym false-positive player_id={pid} in Player Chain '{bad_club}' pool ({reason})",
                                "player",
                                str(pid),
                            )

        # 5. Static league packs under games/league-packs/
        lp_root = os.path.join(root_dir, "games", "league-packs")
        if os.path.isdir(lp_root):
            for dirpath, _dirnames, filenames in os.walk(lp_root):
                for fn in sorted(filenames):
                    if not (fn.startswith("c") and fn.endswith(".json")):
                        continue
                    fpath = os.path.join(dirpath, fn)
                    rel = os.path.relpath(fpath, root_dir)
                    try:
                        payload = load_json_cached(fpath)
                    except Exception:
                        continue
                    for puzzle in payload.get("puzzles", []):
                        pz_id = puzzle.get("id", fn)
                        data = puzzle.get("data") or {}
                        # Passport FC pack
                        if "steps" in data and "club" in data:
                            club = (data.get("club") or "").strip()
                            for step in data.get("steps", []):
                                nat = (step.get("nationality") or "").strip()
                                if (club, nat) in forbidden_pfc_pairs:
                                    self.log_issue(
                                        "league_packs",
                                        0,
                                        "ERROR",
                                        f"{rel} ({pz_id}): homonym false-positive Passport FC pair ({club} + {nat})",
                                        "club",
                                        club,
                                    )
                        # This & That pack
                        if "statement_a" in data and "statement_b" in data:
                            combined = (
                                f"{data.get('statement_a', '')} | {data.get('statement_b', '')}"
                            )
                            pids = set(data.get("valid_player_ids") or [])
                            if "Saudi Pro League" in combined and (
                                15453 in pids or "15453" in pids
                            ):
                                self.log_issue(
                                    "league_packs",
                                    0,
                                    "ERROR",
                                    f"{rel} ({pz_id}): homonym false-positive Dario Baccin (15453) in Saudi Pro League pool",
                                    "player",
                                    "15453",
                                )
                            if "Liverpool" in combined and (856143 in pids or "856143" in pids):
                                self.log_issue(
                                    "league_packs",
                                    0,
                                    "ERROR",
                                    f"{rel} ({pz_id}): homonym false-positive Luciano Rodríguez (856143) in Liverpool pool",
                                    "player",
                                    "856143",
                                )

        return len(self.issues) - issues_before

    # Verified World Cup tactical position shifts / catalog-position discrepancies
    # keyed by (game_id, player_id) so DEF <-> ATT/FWD inversions remain strictly guarded.
    WORLD_CUP_TACTICAL_SHIFT_ALLOWLIST = frozenset(
        {
            (90201004, 15951),  # Dani Alves: 2010 QF NED vs BRA (started Right Winger)
            (90201403, 4010),  # Dirk Kuyt: 2014 SF NED vs ARG (started Right-Back)
            (90201406, 4010),  # Dirk Kuyt: 2014 3rd-place BRA vs NED (started Right-Back)
            (90201802, 373170),  # Cristian Pavón: 2018 R16 FRA vs ARG (started Right Winger)
            (
                91202401,
                193082,
            ),  # Alejandro Grimaldo: 2024 EL Final ATA vs LEV (started Left Winger)
            (91201601, 71905),  # Coke: 2016 EL Final LIV vs SEV (started Right Winger)
        }
    )

    # Verified pre-2015 catalog entries whose canonical all_players.json player_id is >= 1,000,000
    # (empty after 2014 EL Finalists Beto and Guilherme Siqueira were moved to dedicated custom IDs).
    VERIFIED_PRE2015_HIGH_ID_ALLOWLIST = frozenset()

    # Verified foreign-league internationals in multi-nationality homonym groups whose
    # club_locations.json-mapped clubs all sit in a namesake's country (e.g. Welsh/NI/Cape Verde
    # internationals playing in England/Portugal, or Brazilian/Argentine players in Portugal/Italy).
    VERIFIED_HOMONYM_FOREIGN_LEAGUE_ALLOWLIST = frozenset(
        {
            3672,  # Andy Johnson (Wales, played in England)
            817612,  # Luke Harris (Wales, played in England)
            696631,  # Isaiah Jones (Sierra Leone, played in England)
            103934,  # Michael Smith (Northern Ireland, played in England/Scotland)
            565232,  # André Silva (Brazil, played in Portugal & São Paulo)
            409553,  # Franco Ferrari (Argentina, played in Italy)
            92042,  # Tiago Almeida (Cape Verde, played in Portugal)
            86062,  # Adilson (Brazil, played in Botafogo-SP & Portugal)
            377576,  # Hugo Gomes (Brazil, played in Atlético-GO & Portugal)
            298410,  # João Pedro (Guinea-Bissau international, played in Portugal)
        }
    )

    def _audit_numeric_homonym_metadata(self):
        """Tier-1 check 1b-4: validate 100% of numeric homonym groups in all_players.json
        against .player_catalog_cache.json club overlap and data/club_locations.json
        career-country contradictions."""
        if not self.all_players:
            return

        from build_player_chain_datasets import clean_club_name as _clean_club_name
        from scripts.enrich_player_market_values import (
            HOMONYM_CACHE_ANOMALY_ALLOWLIST,
            _load_catalog_cache_records,
            _load_player_metadata_overrides,
        )

        by_norm = {}
        all_nats_norm = {normalize_search_text(n) for n in self.canonical_nationalities if n}
        for p in self.all_players:
            if not isinstance(p, dict):
                continue
            p_nat_raw = canonicalize_country(str(p.get("Nationality") or "").strip())
            if p_nat_raw:
                all_nats_norm.add(normalize_search_text(p_nat_raw))
            pid = normalize_entity_id(p.get("player_id"))
            if not is_numeric_entity_id(pid):
                continue
            nm = normalize_search_text(str(p.get("Name") or "").strip())
            if nm:
                by_norm.setdefault(nm, []).append((pid, p))

        homonym_groups = {nm: recs for nm, recs in by_norm.items() if len(recs) >= 2}
        if not homonym_groups:
            return

        career_clubs_by_pid = getattr(self, "_career_clubs_by_pid", None)
        if career_clubs_by_pid is None:
            _c2e, _ename, eclubs = self._get_career_db_entities()
            career_clubs_by_pid = eclubs or {}

        cache_records = getattr(self, "_catalog_cache_records", None)
        if cache_records is None and len(self.all_players) >= 1000:
            cache_records = _load_catalog_cache_records(PROJECT_ROOT)

        club_locations = getattr(self, "_club_locations", None)
        if club_locations is None and len(self.all_players) >= 1000:
            club_locs_path = os.path.join(PROJECT_ROOT, "data", "club_locations.json")
            if os.path.exists(club_locs_path):
                try:
                    club_locations = load_json_cached(club_locs_path)
                except Exception:
                    club_locations = {}

        overrides_by_id = getattr(self, "_metadata_overrides_by_id", None)
        if overrides_by_id is None and len(self.all_players) >= 1000:
            overrides_by_id = _load_player_metadata_overrides(PROJECT_ROOT)
        overrides_by_id = overrides_by_id or {}

        def _norm_club_set(raw_clubs):
            out = set()
            for raw_c in raw_clubs:
                c_str = str(raw_c or "").strip()
                if not c_str:
                    continue
                cleaned = _clean_club_name(c_str) or c_str
                nc = normalize_search_text(cleaned)
                if nc and nc not in all_nats_norm:
                    out.add(nc)
            return out

        # Index .player_catalog_cache.json for homonym names only
        cache_by_norm = {}
        if isinstance(cache_records, list) and cache_records:
            for c in cache_records:
                if not isinstance(c, dict):
                    continue
                cn = normalize_search_text(str(c.get("Name") or c.get("norm_name") or "").strip())
                if cn and cn in homonym_groups:
                    clubs_raw = c.get("Clubs") or ""
                    if isinstance(clubs_raw, str):
                        parts = [x.strip() for x in clubs_raw.split(",") if x.strip()]
                    elif isinstance(clubs_raw, (list, tuple, set)):
                        parts = list(clubs_raw)
                    else:
                        parts = []
                    c_clubs = _norm_club_set(parts)
                    if len(c_clubs) < 2:
                        continue
                    c_nat = canonicalize_country(str(c.get("Nationality") or "").strip())
                    cache_by_norm.setdefault(cn, []).append((c_clubs, c_nat))

        # Index data/club_locations.json -> normalized club name -> canonical country
        club_country = {}
        if isinstance(club_locations, dict) and club_locations:
            for raw_k, info in club_locations.items():
                if isinstance(info, dict) and info.get("country"):
                    country = canonicalize_country(str(info["country"]).strip())
                    if not country:
                        continue
                    nk = normalize_search_text(raw_k)
                    if nk:
                        club_country[nk] = country
                    ck = _clean_club_name(raw_k)
                    if ck:
                        nck = normalize_search_text(ck)
                        if nck:
                            club_country[nck] = country

        for nm, recs in homonym_groups.items():
            group_nats = {
                canonicalize_country(str(p.get("Nationality") or "").strip())
                for _pid, p in recs
                if canonicalize_country(str(p.get("Nationality") or "").strip())
            }
            if len(group_nats) < 2:
                continue

            cands = cache_by_norm.get(nm) or []
            for pid, p in recs:
                ov = overrides_by_id.get(str(pid)) or overrides_by_id.get(pid)
                if isinstance(ov, dict) and ov.get("Nationality"):
                    continue

                pname = str(p.get("Name") or "").strip()
                p_nat = canonicalize_country(str(p.get("Nationality") or "").strip())
                raw_clubs = career_clubs_by_pid.get(pid) or career_clubs_by_pid.get(str(pid)) or ()
                p_clubs = _norm_club_set(raw_clubs)
                if len(p_clubs) < 2:
                    continue

                # 1b-4a. Cache club-overlap homonym parity check
                flagged_by_cache = False
                if cands and pid not in HOMONYM_CACHE_ANOMALY_ALLOWLIST:
                    best_ov = 0
                    best_nats = []
                    for c_clubs, c_nat in cands:
                        ov_cnt = len(p_clubs & c_clubs)
                        if ov_cnt < 2:
                            continue
                        if ov_cnt > best_ov:
                            best_ov = ov_cnt
                            best_nats = [c_nat]
                        elif ov_cnt == best_ov:
                            best_nats.append(c_nat)
                    if len(best_nats) == 1:
                        win_nat = best_nats[0]
                        if win_nat and win_nat in group_nats and win_nat != p_nat:
                            flagged_by_cache = True
                            self.log_issue(
                                "master_entities",
                                0,
                                "ERROR",
                                f"all_players.json ('{pname}', player_id={pid}): homonym Nationality "
                                f"swap '{p_nat}' vs .player_catalog_cache.json '{win_nat}' "
                                f"({best_ov} overlapping senior clubs)",
                                "player",
                                pname,
                            )

                # 1b-4b. Career-country contradiction check via data/club_locations.json
                if (
                    not flagged_by_cache
                    and club_country
                    and pid not in self.VERIFIED_HOMONYM_FOREIGN_LEAGUE_ALLOWLIST
                ):
                    mapped_countries = [club_country[c] for c in p_clubs if c in club_country]
                    if len(mapped_countries) >= 2:
                        distinct_countries = set(mapped_countries)
                        if len(distinct_countries) == 1:
                            only_country = next(iter(distinct_countries))
                            if only_country in group_nats and only_country != p_nat:
                                self.log_issue(
                                    "master_entities",
                                    0,
                                    "ERROR",
                                    f"all_players.json ('{pname}', player_id={pid}): homonym "
                                    f"career-country contradiction '{p_nat}' vs {len(mapped_countries)} "
                                    f"club_locations.json clubs all in '{only_country}'",
                                    "player",
                                    pname,
                                )

    def _load_career_stats_profiles(self, root_dir=PROJECT_ROOT):
        """Load profiles dict {str(player_id): profile} from player_career_stats_summary.json."""
        candidates = [os.path.join(root_dir, "data", "player_career_stats_summary.json")]
        if os.path.abspath(root_dir) != os.path.abspath(PROJECT_ROOT):
            candidates.append(
                os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json")
            )
        for pcs_path in candidates:
            if not os.path.isfile(pcs_path):
                continue
            try:
                if os.path.abspath(pcs_path) == os.path.abspath(
                    os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json")
                ):
                    pcs = load_json_cached(pcs_path)
                else:
                    with open(pcs_path, encoding="utf-8") as f:
                        pcs = json.load(f)
            except Exception:
                continue
            profiles = pcs.get("profiles") if isinstance(pcs, dict) else None
            if isinstance(profiles, dict):
                return profiles
        return {}

    def _load_peak_market_values(self, root_dir=PROJECT_ROOT):
        """Load verified peak_market_value map {str(player_id): float} from player_career_stats_summary.json."""
        candidates = [os.path.join(root_dir, "data", "player_career_stats_summary.json")]
        if os.path.abspath(root_dir) != os.path.abspath(PROJECT_ROOT):
            candidates.append(
                os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json")
            )
        for pcs_path in candidates:
            if not os.path.isfile(pcs_path):
                continue
            try:
                if os.path.abspath(pcs_path) == os.path.abspath(
                    os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json")
                ):
                    pcs = load_json_cached(pcs_path)
                else:
                    with open(pcs_path, encoding="utf-8") as f:
                        pcs = json.load(f)
            except Exception:
                continue
            profiles = pcs.get("profiles") if isinstance(pcs, dict) else None
            if not isinstance(profiles, dict):
                continue
            peak_map = {}
            for pid, prof in profiles.items():
                if not isinstance(prof, dict):
                    continue
                pmv = prof.get("peak_market_value")
                if isinstance(pmv, (int, float)) and not isinstance(pmv, bool) and pmv > 0:
                    peak_map[str(pid)] = float(pmv)
            return peak_map
        return {}

    def _audit_world_cup_top_scorers_entries(
        self,
        tournaments,
        dataset_label="world_cup_top_scorers",
        source_label="data/world_cup_top_scorers.json",
        root_dir=PROJECT_ROOT,
        career_profiles_map=None,
    ):
        """Validate World Cup top scorers tournaments for catalog-ID parity, nationality, caps/goals, and descending goal order."""
        from scripts.alias_utils import normalize_entity_id, normalize_nationality

        resolver = self._get_player_resolver()
        if career_profiles_map is None:
            career_profiles_map = self._load_career_stats_profiles(root_dir=root_dir)
        for t_idx, raw_entry in enumerate(tournaments):
            if not isinstance(raw_entry, dict):
                self.log_issue(
                    dataset_label,
                    0,
                    "ERROR",
                    f"{source_label}[{t_idx}]: tournament entry must be an object",
                )
                continue
            entry = raw_entry.get("data") if isinstance(raw_entry.get("data"), dict) else raw_entry
            target = str(
                entry.get("selected_target") or entry.get("name") or f"entry[{t_idx}]"
            ).strip()
            m_year = re.search(r"\b(19\d\d|20\d\d)\b", target)
            tournament_year = int(m_year.group(1)) if m_year else None
            scorers = entry.get("scorers")
            if not isinstance(scorers, list) or not scorers:
                self.log_issue(
                    dataset_label,
                    0,
                    "ERROR",
                    f"{source_label} ({target}): missing or empty 'scorers' list",
                )
                continue

            prev_goals = None
            for s_idx, scorer in enumerate(scorers):
                if not isinstance(scorer, dict):
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{source_label} ({target})[{s_idx}]: scorer entry must be an object",
                    )
                    continue
                raw_pid = scorer.get("player_id")
                pid = normalize_entity_id(raw_pid)
                pname = str(scorer.get("player_name") or scorer.get("name") or "").strip()
                if pid is None:
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{source_label} ({target})[{s_idx}] ({pname}): missing player_id",
                        "player",
                        pname,
                    )
                else:
                    canon = resolver.canonical_name_for_id(pid)
                    if canon is None:
                        self.log_issue(
                            dataset_label,
                            0,
                            "ERROR",
                            f"{source_label} ({target})[{s_idx}]: player_id={pid} ('{pname}') "
                            f"missing from all_players.json catalog",
                            "player",
                            pname,
                        )
                    elif pname and pname != canon:
                        self.log_issue(
                            dataset_label,
                            0,
                            "ERROR",
                            f"{source_label} ({target})[{s_idx}]: player_id={pid} name '{pname}' "
                            f"!= canonical all_players.json Name '{canon}'",
                            "player",
                            pname,
                        )

                    cat_rec = resolver.get_record_by_id(pid)
                    scorer_nat_raw = str(scorer.get("nationality") or "").strip()
                    cat_nat_raw = (
                        str(cat_rec.get("Nationality") or "").strip()
                        if isinstance(cat_rec, dict)
                        else ""
                    )
                    scorer_nat = normalize_nationality(scorer_nat_raw) if scorer_nat_raw else ""
                    cat_nat = normalize_nationality(cat_nat_raw) if cat_nat_raw else ""
                    if scorer_nat and cat_nat and scorer_nat != cat_nat:
                        self.log_issue(
                            dataset_label,
                            0,
                            "ERROR",
                            f"{source_label} ({target})[{s_idx}]: player_id={pid} ('{pname}') "
                            f"nationality '{scorer_nat}' != catalog Nationality '{cat_nat}'",
                            "player",
                            pname,
                        )

                    profile = (
                        career_profiles_map.get(str(pid))
                        if isinstance(career_profiles_map, dict)
                        else None
                    )
                    if isinstance(profile, dict):
                        intl = profile.get("international")
                        if isinstance(intl, dict):
                            caps = intl.get("caps")
                            intl_goals = intl.get("goals")
                            if (
                                isinstance(caps, (int, float))
                                and not isinstance(caps, bool)
                                and caps == 0
                            ):
                                self.log_issue(
                                    dataset_label,
                                    0,
                                    "ERROR",
                                    f"{source_label} ({target})[{s_idx}]: player_id={pid} ('{pname}') "
                                    f"has international.caps == 0 in player_career_stats_summary.json",
                                    "player",
                                    pname,
                                )
                            if (
                                isinstance(intl_goals, (int, float))
                                and not isinstance(intl_goals, bool)
                                and intl_goals == 0
                            ):
                                self.log_issue(
                                    dataset_label,
                                    0,
                                    "ERROR",
                                    f"{source_label} ({target})[{s_idx}]: player_id={pid} ('{pname}') "
                                    f"has international.goals == 0 in player_career_stats_summary.json",
                                    "player",
                                    pname,
                                )
                    elif (
                        isinstance(pid, int)
                        and not isinstance(pid, bool)
                        and pid > 300000
                        and tournament_year is not None
                        and tournament_year < 2010
                    ):
                        self.log_issue(
                            dataset_label,
                            0,
                            "ERROR",
                            f"{source_label} ({target})[{s_idx}]: unprofiled high numeric "
                            f"player_id={pid} ('{pname}') on pre-2010 tournament "
                            f"({tournament_year}); likely younger homonym",
                            "player",
                            pname,
                        )

                goals = scorer.get("goals")
                if isinstance(goals, bool) or not isinstance(goals, (int, float)) or goals <= 0:
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{source_label} ({target})[{s_idx}] ({pname}): invalid goals={goals!r}",
                    )
                else:
                    if prev_goals is not None and goals > prev_goals:
                        self.log_issue(
                            dataset_label,
                            0,
                            "ERROR",
                            f"{source_label} ({target})[{s_idx}] ({pname}): scorers not sorted "
                            f"descending by goals ({goals} > previous {prev_goals})",
                        )
                    prev_goals = goals

    def _audit_world_cup_linem_up_matches(
        self,
        matches,
        dataset_label="world_cup_linem_up",
        source_label="data/world_cup_linem_up.json",
        root_dir=PROJECT_ROOT,
        peak_mv_map=None,
        career_profiles_map=None,
        national_team_mode=True,
    ):
        """Validate World Cup Lin'em Up matches for catalog-ID parity, nationality, position, caps, valuation bounds, and non-placeholder crests."""
        from scripts.alias_utils import normalize_entity_id, normalize_nationality

        resolver = self._get_player_resolver()
        if peak_mv_map is None:
            peak_mv_map = self._load_peak_market_values(root_dir=root_dir)
        if career_profiles_map is None:
            career_profiles_map = self._load_career_stats_profiles(root_dir=root_dir)
        unprofiled_synthetic_threshold = 80_000_000

        for m_idx, raw_match in enumerate(matches):
            if not isinstance(raw_match, dict):
                self.log_issue(
                    dataset_label,
                    0,
                    "ERROR",
                    f"{source_label}[{m_idx}]: match entry must be an object",
                )
                continue
            match = raw_match.get("data") if isinstance(raw_match.get("data"), dict) else raw_match
            clash = str(
                match.get("clash_name")
                or f"{match.get('home_club_name', '?')} vs {match.get('away_club_name', '?')}"
            ).strip()
            match_label = f"{source_label} ({clash} {match.get('date', '')})".strip()
            raw_gid = match.get("game_id")
            try:
                game_id_int = (
                    int(raw_gid) if raw_gid is not None and not isinstance(raw_gid, bool) else None
                )
            except (TypeError, ValueError):
                game_id_int = None
            date_str = str(match.get("date") or match.get("season") or "").strip()
            m_year = re.search(r"\b(19\d\d|20\d\d)\b", date_str)
            match_year = int(m_year.group(1)) if m_year else None

            for crest_key in ("home_club_crest", "away_club_crest"):
                crest_val = str(match.get(crest_key) or "").strip()
                if not crest_val:
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{match_label}: missing {crest_key}",
                    )
                    continue
                if "mystery_origin.png" in crest_val.lower():
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{match_label}: {crest_key} uses placeholder crest '{crest_val}'",
                    )
                    continue
                crest_abs = os.path.join(root_dir, crest_val.lstrip("/"))
                if not os.path.isfile(crest_abs):
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{match_label}: {crest_key} file '{crest_val}' does not exist",
                    )

            for side, team_key in (
                ("home_lineup", "home_club_name"),
                ("away_lineup", "away_club_name"),
            ):
                lineup = match.get(side)
                if not isinstance(lineup, list) or not lineup:
                    self.log_issue(
                        dataset_label,
                        0,
                        "ERROR",
                        f"{match_label}: missing or empty {side}",
                    )
                    continue
                team_name_raw = str(match.get(team_key) or "").strip()
                team_nat = normalize_nationality(team_name_raw) if team_name_raw else ""
                for s_idx, slot in enumerate(lineup):
                    if not isinstance(slot, dict):
                        self.log_issue(
                            dataset_label,
                            0,
                            "ERROR",
                            f"{match_label} {side}[{s_idx}]: lineup slot must be an object",
                        )
                        continue
                    raw_pid = slot.get("player_id")
                    pid = normalize_entity_id(raw_pid)
                    slot_name = str(
                        slot.get("autocomplete_name")
                        or slot.get("player_name")
                        or slot.get("name")
                        or ""
                    ).strip()
                    if pid is None:
                        self.log_issue(
                            dataset_label,
                            0,
                            "ERROR",
                            f"{match_label} {side}[{s_idx}] ({slot_name}): missing player_id",
                            "player",
                            slot_name,
                        )
                    else:
                        canon = resolver.canonical_name_for_id(pid)
                        if canon is None:
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}]: player_id={pid} ('{slot_name}') "
                                f"missing from all_players.json catalog",
                                "player",
                                slot_name,
                            )
                        elif slot_name and slot_name != canon:
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}]: player_id={pid} name '{slot_name}' "
                                f"!= canonical all_players.json Name '{canon}'",
                                "player",
                                slot_name,
                            )

                        cat_rec = resolver.get_record_by_id(pid)
                        slot_nat_raw = str(slot.get("nationality") or "").strip()
                        slot_nat = normalize_nationality(slot_nat_raw) if slot_nat_raw else ""
                        cat_nat_raw = (
                            str(cat_rec.get("Nationality") or "").strip()
                            if isinstance(cat_rec, dict)
                            else ""
                        )
                        cat_nat = normalize_nationality(cat_nat_raw) if cat_nat_raw else ""
                        if national_team_mode and team_nat and slot_nat and slot_nat != team_nat:
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                f"slot nationality '{slot_nat}' != national team '{team_nat}'",
                                "player",
                                slot_name,
                            )
                        if national_team_mode and cat_nat and team_nat and cat_nat != team_nat:
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                f"catalog Nationality '{cat_nat}' != national team '{team_nat}'",
                                "player",
                                slot_name,
                            )
                        elif cat_nat and slot_nat and cat_nat != slot_nat:
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                f"catalog Nationality '{cat_nat}' != slot nationality '{slot_nat}'",
                                "player",
                                slot_name,
                            )

                        slot_zone = str(slot.get("zone") or "").strip().upper()
                        cat_pos = (
                            str(cat_rec.get("Position") or "").strip()
                            if isinstance(cat_rec, dict)
                            else ""
                        )
                        if slot_zone and cat_pos:
                            if (slot_zone == "GK") != (cat_pos == "Goalkeeper"):
                                self.log_issue(
                                    dataset_label,
                                    0,
                                    "ERROR",
                                    f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                    f"incompatible goalkeeper position zone='{slot_zone}' "
                                    f"vs catalog Position='{cat_pos}'",
                                    "player",
                                    slot_name,
                                )
                            elif (slot_zone == "DEF" and cat_pos == "Attack") or (
                                slot_zone in ("ATT", "FWD") and cat_pos == "Defender"
                            ):
                                if (
                                    game_id_int,
                                    pid,
                                ) not in self.WORLD_CUP_TACTICAL_SHIFT_ALLOWLIST:
                                    self.log_issue(
                                        dataset_label,
                                        0,
                                        "ERROR",
                                        f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                        f"incompatible outfield position zone='{slot_zone}' "
                                        f"vs catalog Position='{cat_pos}'",
                                        "player",
                                        slot_name,
                                    )

                        profile = (
                            career_profiles_map.get(str(pid))
                            if isinstance(career_profiles_map, dict)
                            else None
                        )
                        if isinstance(profile, dict):
                            if national_team_mode:
                                intl = profile.get("international")
                                if isinstance(intl, dict):
                                    caps = intl.get("caps")
                                    if (
                                        isinstance(caps, (int, float))
                                        and not isinstance(caps, bool)
                                        and caps == 0
                                    ):
                                        self.log_issue(
                                            dataset_label,
                                            0,
                                            "ERROR",
                                            f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                            f"World Cup starter has international.caps == 0 in "
                                            f"player_career_stats_summary.json",
                                            "player",
                                            slot_name,
                                        )
                        elif (
                            isinstance(pid, int)
                            and not isinstance(pid, bool)
                            and pid > 300000
                            and match_year is not None
                            and match_year < 2015
                            and (game_id_int, pid) not in self.VERIFIED_PRE2015_HIGH_ID_ALLOWLIST
                        ):
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                f"unprofiled high numeric player_id={pid} on pre-2015 match "
                                f"({match_year}); likely younger homonym",
                                "player",
                                slot_name,
                            )

                    mv = slot.get("market_value")
                    if mv is not None:
                        if isinstance(mv, bool) or not isinstance(mv, (int, float)):
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}] ({slot_name}): invalid market_value={mv!r}",
                            )
                        elif mv <= 0:
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}] ({slot_name}): non-positive "
                                f"market_value={mv} (expected verified peak_market_value or null)",
                            )
                        else:
                            pid_str = str(pid) if pid is not None else ""
                            peak_mv = peak_mv_map.get(pid_str)
                            if peak_mv is not None:
                                if mv > peak_mv:
                                    self.log_issue(
                                        dataset_label,
                                        0,
                                        "ERROR",
                                        f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                        f"market_value={mv} exceeds verified peak_market_value={peak_mv}",
                                    )
                            elif mv >= unprofiled_synthetic_threshold:
                                self.log_issue(
                                    dataset_label,
                                    0,
                                    "ERROR",
                                    f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                    f"unprofiled synthetic legend-tier market_value={mv} "
                                    f"(>= {unprofiled_synthetic_threshold})",
                                )
                    else:
                        pid_str = str(pid) if pid is not None else ""
                        peak_mv = peak_mv_map.get(pid_str)
                        if slot.get("is_hidden"):
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                f"hidden player has null market_value"
                                + (
                                    f" despite verified peak_market_value={peak_mv}"
                                    if peak_mv is not None
                                    else ""
                                ),
                            )
                        elif peak_mv is not None:
                            self.log_issue(
                                dataset_label,
                                0,
                                "ERROR",
                                f"{match_label} {side}[{s_idx}] ({slot_name}, player_id={pid}): "
                                f"market_value is null despite verified peak_market_value={peak_mv}",
                            )

    def audit_league_packs(self, root_dir=PROJECT_ROOT):
        """Audit all JSON packs under games/league-packs/ for player_id -> canonical Name parity."""
        packs_dir = os.path.join(root_dir, "games", "league-packs")
        if not os.path.isdir(packs_dir):
            return 0

        from scripts.alias_utils import normalize_entity_id
        from scripts.stage_hosting_dist import EXPECTED_LEAGUE_PACK_COUNT

        resolver = self._get_player_resolver()
        issues_before = len(self.issues)
        pack_files = []
        for dirpath, _dirnames, filenames in os.walk(packs_dir):
            for fname in sorted(filenames):
                if fname.endswith(".json"):
                    pack_files.append(os.path.join(dirpath, fname))
        pack_files.sort()

        manifest_files = [p for p in pack_files if os.path.basename(p) == "index.json"]
        if os.path.abspath(root_dir) == os.path.abspath(PROJECT_ROOT) and self.strict_league_data:
            if len(manifest_files) != EXPECTED_LEAGUE_PACK_COUNT:
                self.log_issue(
                    "league_packs",
                    0,
                    "ERROR",
                    f"Expected {EXPECTED_LEAGUE_PACK_COUNT} league pack manifests (index.json) under games/league-packs/, found {len(manifest_files)}",
                )

        id_name_pairs = (
            ("player_id", "name"),
            ("player_id", "player_name"),
            ("player_id", "target_player"),
            ("target_player_id", "target_player"),
            ("mystery_id", "mystery_player"),
            ("teammate_id", "teammate_name"),
            ("excluded_player_id", "excluded_player"),
        )

        def _walk_pack(obj, rel_path, json_path):
            if isinstance(obj, dict):
                if "player_id" in obj and "autocomplete_name" in obj:
                    pid = normalize_entity_id(obj.get("player_id"))
                    canon = resolver.canonical_name_for_id(pid) if pid is not None else None
                    ac_name = str(obj.get("autocomplete_name") or "").strip()
                    if canon and ac_name != canon:
                        self.log_issue(
                            "league_packs",
                            0,
                            "ERROR",
                            f"{rel_path}{json_path}: player_id={pid} autocomplete_name '{ac_name}' "
                            f"!= canonical all_players.json Name '{canon}'",
                            "player",
                            ac_name,
                        )
                else:
                    for ik, nk in id_name_pairs:
                        if ik in obj and nk in obj:
                            pid = normalize_entity_id(obj.get(ik))
                            canon = resolver.canonical_name_for_id(pid) if pid is not None else None
                            nm = str(obj.get(nk) or "").strip()
                            if canon and nm and nm != canon:
                                self.log_issue(
                                    "league_packs",
                                    0,
                                    "ERROR",
                                    f"{rel_path}{json_path}: {ik}={pid} {nk} '{nm}' "
                                    f"!= canonical all_players.json Name '{canon}'",
                                    "player",
                                    nm,
                                )
                for k, v in obj.items():
                    _walk_pack(v, rel_path, f"{json_path}.{k}")
            elif isinstance(obj, list):
                for idx, v in enumerate(obj):
                    _walk_pack(v, rel_path, f"{json_path}[{idx}]")

        def _check_lp_club(club_val, location, field_label="club"):
            raw_club = str(club_val or "").strip()
            if not raw_club or (raw_club in self.canonical_nationalities and raw_club != "Monaco"):
                return
            canon_club, is_non_canon = self._canonicalize_club_token(raw_club)
            if is_non_canon:
                self.log_issue(
                    "league_packs",
                    0,
                    "ERROR",
                    f"{location}: non-canonical {field_label} '{raw_club}' (expected '{canon_club}')",
                    "club",
                    raw_club,
                )
            else:
                primary_by_name = self._get_club_catalog_indexes()["primary_clubs_by_name"]
                if primary_by_name and canon_club not in primary_by_name:
                    self.log_issue(
                        "league_packs",
                        0,
                        "ERROR",
                        f"{location}: uncatalogued {field_label} '{raw_club}' missing from all_clubs.json",
                        "club",
                        raw_club,
                    )

        def _extract_anyone_but_clubs(label):
            lbl = str(label or "").strip()
            if not lbl:
                return []
            m_both = re.match(r"^Played for BOTH (.+?) & (.+)$", lbl)
            if m_both:
                return [m_both.group(1).strip(), m_both.group(2).strip()]
            m_who = re.search(r"who played for (.+)$", lbl)
            if m_who:
                return [m_who.group(1).strip()]
            return []

        def _extract_this_and_that_club(statement):
            stmt = str(statement or "").strip()
            if stmt.startswith("Played for "):
                return stmt[len("Played for ") :].strip()
            return ""

        peak_mv_map = None
        career_profiles_map = None
        for pack_path in pack_files:
            rel_path = os.path.relpath(pack_path, root_dir)
            try:
                with open(pack_path, encoding="utf-8") as f:
                    payload = json.load(f)
            except Exception as exc:
                self.log_issue(
                    "league_packs",
                    0,
                    "ERROR",
                    f"{rel_path}: failed to parse JSON ({exc})",
                )
                continue
            _walk_pack(payload, rel_path, "")

            rel_posix = rel_path.replace(os.sep, "/")
            if not (rel_posix.endswith(".json") and isinstance(payload, dict)):
                continue
            puzzles = payload.get("puzzles")
            if not isinstance(puzzles, list):
                continue

            # World Cup specialized structural & factual audits (do not skip club-token auditing)
            if rel_posix.startswith("games/league-packs/world-cup/top_scorers/c"):
                if career_profiles_map is None:
                    career_profiles_map = self._load_career_stats_profiles(root_dir=root_dir)
                self._audit_world_cup_top_scorers_entries(
                    puzzles,
                    dataset_label="league_packs",
                    source_label=rel_posix,
                    root_dir=root_dir,
                    career_profiles_map=career_profiles_map,
                )
            elif rel_posix.startswith(
                (
                    "games/league-packs/world-cup/linem_up/c",
                    "games/league-packs/europa-league/linem_up/c",
                )
            ):
                if peak_mv_map is None:
                    peak_mv_map = self._load_peak_market_values(root_dir=root_dir)
                if career_profiles_map is None:
                    career_profiles_map = self._load_career_stats_profiles(root_dir=root_dir)
                self._audit_world_cup_linem_up_matches(
                    puzzles,
                    dataset_label="league_packs",
                    source_label=rel_posix,
                    root_dir=root_dir,
                    peak_mv_map=peak_mv_map,
                    career_profiles_map=career_profiles_map,
                    national_team_mode=rel_posix.startswith(
                        "games/league-packs/world-cup/linem_up/c"
                    ),
                )

            # Club-token canonicalization audits across all 12 league-pack modes
            if "/player_chain/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    target_lbl = str(gdata.get("target_player") or f"#{p_idx}").strip()
                    seen_lp_canons = {}
                    for st in gdata.get("steps", []) or []:
                        if not isinstance(st, dict):
                            continue
                        s_num = st.get("step_number", 1)
                        club = str(st.get("club") or "").strip()
                        if club and not (club in self.canonical_nationalities and club != "Monaco"):
                            canon_club, is_non_canon = self._canonicalize_club_token(club)
                            if is_non_canon:
                                self.log_issue(
                                    "league_packs",
                                    0,
                                    "ERROR",
                                    f"{rel_posix}[{p_idx}] ({target_lbl}) step {s_num}: "
                                    f"non-canonical club '{club}' (expected '{canon_club}')",
                                    "club",
                                    club,
                                )
                            if canon_club:
                                if canon_club in seen_lp_canons:
                                    prev_s, prev_raw = seen_lp_canons[canon_club]
                                    self.log_issue(
                                        "league_packs",
                                        0,
                                        "ERROR",
                                        f"{rel_posix}[{p_idx}] ({target_lbl}) step {s_num}: "
                                        f"duplicate canonical club '{canon_club}' "
                                        f"('{club}' duplicates step {prev_s} '{prev_raw}')",
                                        "club",
                                        club,
                                    )
                                else:
                                    seen_lp_canons[canon_club] = (s_num, club)
                        active_clubs = st.get("active_clubs")
                        if isinstance(active_clubs, list):
                            for ac in active_clubs:
                                ac_str = str(ac or "").strip()
                                if not ac_str or (
                                    ac_str in self.canonical_nationalities and ac_str != "Monaco"
                                ):
                                    continue
                                ac_canon, ac_non_canon = self._canonicalize_club_token(ac_str)
                                if ac_non_canon and ac_str != club:
                                    self.log_issue(
                                        "league_packs",
                                        0,
                                        "ERROR",
                                        f"{rel_posix}[{p_idx}] ({target_lbl}) step {s_num}: "
                                        f"active_clubs contains non-canonical club '{ac_str}' "
                                        f"(expected '{ac_canon}')",
                                        "club",
                                        ac_str,
                                    )
                        vp = st.get("valid_players")
                        vp_ids = st.get("valid_player_ids")
                        if isinstance(vp, list) and isinstance(vp_ids, list):
                            if len(vp_ids) != len(vp):
                                self.log_issue(
                                    "league_packs",
                                    0,
                                    "ERROR",
                                    f"{rel_posix}[{p_idx}] ({target_lbl}) step {s_num}: "
                                    f"valid_player_ids length ({len(vp_ids)}) != valid_players length ({len(vp)})",
                                )
                            else:
                                for v_name, v_pid in zip(vp, vp_ids):
                                    pid = normalize_entity_id(v_pid)
                                    canon_nm = (
                                        resolver.canonical_name_for_id(pid)
                                        if pid is not None
                                        else None
                                    )
                                    if canon_nm and str(v_name or "").strip() != canon_nm:
                                        self.log_issue(
                                            "league_packs",
                                            0,
                                            "ERROR",
                                            f"{rel_posix}[{p_idx}] ({target_lbl}) step {s_num}: "
                                            f"valid_player_id={pid} name '{v_name}' != canonical '{canon_nm}'",
                                            "player",
                                            str(v_name or ""),
                                        )
            elif "/top_scorers/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    for s_idx, sc in enumerate(gdata.get("scorers", []) or []):
                        if not isinstance(sc, dict):
                            continue
                        _check_lp_club(
                            sc.get("club_name"),
                            f"{rel_posix}[{p_idx}].scorers[{s_idx}]",
                            field_label="club_name",
                        )
            elif "/linem_up/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    for c_key in ("home_club_name", "away_club_name"):
                        _check_lp_club(gdata.get(c_key), f"{rel_posix}[{p_idx}].{c_key}")
            elif "/top_transfers/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    if str(gdata.get("mode") or "").strip().lower() == "club":
                        _check_lp_club(gdata.get("name"), f"{rel_posix}[{p_idx}].name")
                    for t_idx, tr in enumerate(gdata.get("transfers", []) or []):
                        if not isinstance(tr, dict):
                            continue
                        for c_key in ("from_club_name", "to_club_name"):
                            _check_lp_club(
                                tr.get(c_key),
                                f"{rel_posix}[{p_idx}].transfers[{t_idx}].{c_key}",
                                field_label=c_key,
                            )
            elif "/transfer_destination/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    for t_idx, tr in enumerate(gdata.get("transfers", []) or []):
                        if not isinstance(tr, dict):
                            continue
                        for c_key in ("from_club_name", "to_club_name"):
                            _check_lp_club(
                                tr.get(c_key),
                                f"{rel_posix}[{p_idx}].transfers[{t_idx}].{c_key}",
                                field_label=c_key,
                            )
            elif "/passport_fc/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    _check_lp_club(gdata.get("club"), f"{rel_posix}[{p_idx}].club")
            elif "/club_connect/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    _check_lp_club(gdata.get("club"), f"{rel_posix}[{p_idx}].club")
                    for pl_idx, pl in enumerate(gdata.get("players", []) or []):
                        if not isinstance(pl, dict):
                            continue
                        _check_lp_club(
                            pl.get("from_club_name"),
                            f"{rel_posix}[{p_idx}].players[{pl_idx}].from_club_name",
                            field_label="from_club_name",
                        )
            elif "/anyone_but/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    for t_idx, tbl in enumerate(gdata.get("tables", []) or []):
                        if not isinstance(tbl, dict):
                            continue
                        for club_tok in _extract_anyone_but_clubs(tbl.get("label")):
                            _check_lp_club(
                                club_tok,
                                f"{rel_posix}[{p_idx}].tables[{t_idx}].label",
                            )
            elif "/this_and_that/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    for s_key in ("statement_a", "statement_b"):
                        club_tok = _extract_this_and_that_club(gdata.get(s_key))
                        if club_tok:
                            _check_lp_club(club_tok, f"{rel_posix}[{p_idx}].{s_key}")
                    for d_idx, det in enumerate(gdata.get("answer_details", []) or []):
                        if not isinstance(det, dict):
                            continue
                        for d_key in ("detail_a", "detail_b"):
                            club_tok = _extract_this_and_that_club(det.get(d_key))
                            if club_tok:
                                _check_lp_club(
                                    club_tok,
                                    f"{rel_posix}[{p_idx}].answer_details[{d_idx}].{d_key}",
                                )
            elif "/played_with/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    for st_idx, st in enumerate(gdata.get("steps", []) or []):
                        if not isinstance(st, dict):
                            continue
                        for c_val in st.get("shared_clubs", []) or []:
                            _check_lp_club(
                                c_val,
                                f"{rel_posix}[{p_idx}].steps[{st_idx}].shared_clubs",
                            )
            elif "/teammates/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    for tm_idx, tm in enumerate(gdata.get("teammates", []) or []):
                        if not isinstance(tm, dict):
                            continue
                        for c_val in tm.get("shared_clubs", []) or []:
                            _check_lp_club(
                                c_val,
                                f"{rel_posix}[{p_idx}].teammates[{tm_idx}].shared_clubs",
                            )
            elif "/more_or_less/c" in rel_posix:
                for p_idx, raw_pz in enumerate(puzzles):
                    if not isinstance(raw_pz, dict):
                        continue
                    gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz
                    for c_key in ("club", "club_name"):
                        if gdata.get(c_key):
                            _check_lp_club(gdata.get(c_key), f"{rel_posix}[{p_idx}].{c_key}")
                    for ch_idx, item in enumerate(gdata.get("chain", []) or []):
                        if not isinstance(item, dict):
                            continue
                        for c_key in ("club", "club_name", "disambiguation"):
                            val = str(item.get(c_key) or "").strip()
                            if not val:
                                continue
                            if c_key == "disambiguation" and (
                                val.startswith("b. ") or val.isdigit()
                            ):
                                continue
                            _check_lp_club(
                                val,
                                f"{rel_posix}[{p_idx}].chain[{ch_idx}].{c_key}",
                            )

        return len(self.issues) - issues_before

    def audit_teammates(self, puzzle_num):
        from fetch_daily import load_teammates

        res = load_teammates(puzzle_num)
        game_data = res[0] if isinstance(res, tuple) else res
        if not game_data:
            self.log_issue("teammates", puzzle_num, "ERROR", "Missing or invalid puzzle data")
            return None, "", {}

        main_player = game_data.get("main_player") or {}
        main_name = (main_player.get("name") or "").strip()
        main_norm = normalize_str(main_name) if main_name else ""
        main_id = main_player.get("player_id")
        main_id_str = "" if main_id is None else str(main_id).strip()
        if not main_name:
            self.log_issue("teammates", puzzle_num, "ERROR", "Missing main_player name")
        else:
            self.ensure_player_exists(main_name, "teammates", puzzle_num)
            self.verify_player_id_in_catalog(
                main_player.get("player_id"), main_name, "teammates", puzzle_num
            )

        main_nat = (main_player.get("nationality") or "").strip()
        if main_nat and main_nat not in self.canonical_nationalities:
            expected_nat = normalize_nationality(main_nat)
            self.log_issue(
                "teammates",
                puzzle_num,
                "ERROR",
                f"Main player '{main_name}' has non-canonical nationality '{main_nat}' (expected '{expected_nat}')",
            )

        main_val = float(main_player.get("peak_value_eur") or 0)
        if main_val <= 40_000_000:
            self.log_issue(
                "teammates",
                puzzle_num,
                "ERROR",
                f"Main player '{main_name}' peak_value_eur {main_val} <= 40M",
            )

        main_img_url = (main_player.get("image_url") or "").strip()
        if "transfermarkt.technology" in main_img_url.lower():
            self.log_issue(
                "teammates",
                puzzle_num,
                "ERROR",
                f"Main player '{main_name}' uses prohibited Transfermarkt hotlink image_url={main_img_url!r}",
            )
        elif not main_img_url or "default.jpg" in main_img_url.lower():
            self.log_issue(
                "teammates",
                puzzle_num,
                "ERROR",
                f"Main player '{main_name}' missing valid portrait image_url",
            )

        teammates = game_data.get("teammates") or []
        if len(teammates) != 10:
            self.log_issue(
                "teammates", puzzle_num, "ERROR", f"Expected 10 teammates, found {len(teammates)}"
            )

        pw_pair_clubs = self._get_played_with_pair_clubs()
        seen_teammates = set()
        prev_val = None
        for idx, t in enumerate(teammates, 1):
            t_name = (t.get("name") or "").strip()
            t_norm = normalize_str(t_name) if t_name else ""
            t_id = t.get("player_id")
            t_id_str = "" if t_id is None else str(t_id).strip()
            if not t_name:
                self.log_issue(
                    "teammates", puzzle_num, "ERROR", f"Empty teammate name at round {idx}"
                )
            else:
                self.ensure_player_exists(t_name, "teammates", puzzle_num)
                self.verify_player_id_in_catalog(
                    t.get("player_id"), t_name, "teammates", puzzle_num
                )
                if (main_id_str and t_id_str and t_id_str == main_id_str) or (
                    main_norm and t_norm == main_norm
                ):
                    self.log_issue(
                        "teammates",
                        puzzle_num,
                        "ERROR",
                        f"Round {idx} lists main player '{main_name}' as own teammate",
                    )
                dedupe_key = ("id", t_id_str) if t_id_str else ("name", t_norm)
                if dedupe_key in seen_teammates:
                    self.log_issue(
                        "teammates",
                        puzzle_num,
                        "ERROR",
                        f"Duplicate teammate '{t_name}' at round {idx}",
                    )
                seen_teammates.add(dedupe_key)

            raw_matches = t.get("matches_together")
            try:
                matches_together = int(raw_matches) if raw_matches is not None else 0
            except (TypeError, ValueError):
                matches_together = 0
            if matches_together <= 0:
                self.log_issue(
                    "teammates",
                    puzzle_num,
                    "ERROR",
                    f"Teammate '{t_name}' at round {idx} has non-positive matches_together ({raw_matches!r})",
                )

            t_nat = (t.get("nationality") or "").strip()
            if t_nat and t_nat not in self.canonical_nationalities:
                expected_nat = normalize_nationality(t_nat)
                self.log_issue(
                    "teammates",
                    puzzle_num,
                    "ERROR",
                    f"Teammate '{t_name}' at round {idx} has non-canonical nationality '{t_nat}' (expected '{expected_nat}')",
                )

            t_val = float(t.get("peak_value_eur") or 0)
            if t_val <= 10_000_000:
                self.log_issue(
                    "teammates",
                    puzzle_num,
                    "ERROR",
                    f"Teammate '{t_name}' peak_value_eur {t_val} <= 10M",
                )
            if prev_val is not None and t_val > prev_val:
                self.log_issue(
                    "teammates",
                    puzzle_num,
                    "ERROR",
                    f"Teammate '{t_name}' ({t_val}) breaks descending difficulty order (prev {prev_val})",
                )
            prev_val = t_val

            img_url = (t.get("image_url") or "").strip()
            if "transfermarkt.technology" in img_url.lower():
                self.log_issue(
                    "teammates",
                    puzzle_num,
                    "ERROR",
                    f"Teammate '{t_name}' uses prohibited Transfermarkt hotlink image_url={img_url!r}",
                )
            elif not img_url or "default.jpg" in img_url.lower():
                self.log_issue(
                    "teammates",
                    puzzle_num,
                    "ERROR",
                    f"Teammate '{t_name}' missing valid portrait image_url",
                )
            shared_clubs = t.get("shared_clubs") or []
            if not shared_clubs:
                self.log_issue(
                    "teammates", puzzle_num, "ERROR", f"Teammate '{t_name}' missing shared_clubs"
                )
            else:
                for club_label in shared_clubs:
                    club_label_issue = _find_unnormalized_club_label_issue(club_label)
                    if club_label_issue:
                        self.log_issue(
                            "teammates",
                            puzzle_num,
                            "ERROR",
                            f"Teammate '{t_name}' at round {idx} shared_clubs entry {club_label_issue}",
                        )
                    self.ensure_club_exists(club_label, "teammates", puzzle_num)
                    self._verify_shared_club_career_membership(
                        "teammates",
                        puzzle_num,
                        club_label,
                        main_id_str,
                        main_name,
                        t_id_str,
                        t_name,
                        context_label=f"Round {idx} ({t_name}): ",
                    )
            if shared_clubs and main_norm and t_norm:
                pair_key = tuple(sorted((main_norm, t_norm)))
                pw_clubs = pw_pair_clubs.get(pair_key)
                if pw_clubs:
                    t_club_keys = {self._normalize_club_key(c) for c in shared_clubs if c}
                    if not (t_club_keys & pw_clubs):
                        self.log_issue(
                            "teammates",
                            puzzle_num,
                            "ERROR",
                            f"Cross-mode shared_clubs mismatch for '{main_name}' & '{t_name}': "
                            f"teammates={shared_clubs} vs played_with={sorted(pw_clubs)}",
                        )
                pw_counts = self._get_played_with_pair_counts().get(pair_key)
                if pw_counts and matches_together > 0 and matches_together not in pw_counts:
                    self.log_issue(
                        "teammates",
                        puzzle_num,
                        "ERROR",
                        f"Cross-mode match count mismatch for '{main_name}' & '{t_name}': "
                        f"teammates matches_together={matches_together} vs "
                        f"played_with appearances_together={sorted(pw_counts)}",
                    )

        teammate_details = []
        teammate_parts = []
        for idx, t in enumerate(teammates, 1):
            t_name = (t.get("name") or "").strip()
            t_clubs = [str(c).strip() for c in (t.get("shared_clubs") or []) if str(c).strip()]
            raw_m = t.get("matches_together")
            try:
                m_cnt = int(raw_m) if raw_m is not None else 0
            except (TypeError, ValueError):
                m_cnt = 0
            teammate_details.append(
                {
                    "name": t_name,
                    "shared_clubs": t_clubs,
                    "matches_together": m_cnt,
                }
            )
            clubs_txt = ", ".join(t_clubs) if t_clubs else "Unknown"
            teammate_parts.append(f"{idx}. {t_name} ({clubs_txt}; {m_cnt} matches)")

        question = f"Did all 10 teammates ({main_name}) play together at the listed shared clubs?"
        summary_str = (
            f"Main Player: {main_name} (€{int(main_val / 1e6)}M) | "
            f"Teammates ({len(teammates)}): " + "; ".join(teammate_parts)
        )
        return (
            question,
            summary_str,
            {
                "type": "teammates",
                "main_player": main_name,
                "teammates_count": len(teammates),
                "teammates": teammate_details,
            },
        )

    def audit_more_or_less(self, puzzle_num):
        from more_or_less_generator import (
            COMPARABLE_STAT_KEYS,
            STAT_META_BY_KEY,
            _normalize_name_key,
            generate_more_or_less_puzzle,
            get_homonym_name_keys,
            is_valid_portrait_url,
        )

        mol_resolver = (GAME_CSV_SCHEMAS.get("more_or_less") or {}).get("csv_resolver")
        resolved_stats = mol_resolver(puzzle_num) if callable(mol_resolver) else None
        if resolved_stats and os.path.isabs(resolved_stats):
            stats_path = resolved_stats
        else:
            stats_path = os.path.join(
                PROJECT_ROOT,
                resolved_stats or os.path.join("data", "player_career_stats_summary.json"),
            )
        if not os.path.exists(stats_path):
            self.log_issue(
                "more_or_less",
                puzzle_num,
                "ERROR",
                "data/player_career_stats_summary.json not found",
            )
            return None, "", {}

        if not hasattr(self, "_mol_stats_profiles"):
            self._mol_stats_profiles = load_json_cached(stats_path).get("profiles") or {}
        if not hasattr(self, "_mol_homonym_names"):
            self._mol_homonym_names = get_homonym_name_keys(stats_path)

        puzzle = generate_more_or_less_puzzle(puzzle_num, stats_path=stats_path)
        chain = puzzle.get("chain") or []
        total_rounds = int(puzzle.get("total_rounds") or 0)
        if len(chain) != total_rounds + 1 or total_rounds < 1:
            self.log_issue(
                "more_or_less",
                puzzle_num,
                "ERROR",
                f"Invalid chain length {len(chain)} for total_rounds={total_rounds}",
            )

        for idx, node in enumerate(chain):
            pid_key = str(node.get("player_id"))
            sk = node.get("stat_key")
            val = node.get("stat_value")
            node_name = str(node.get("name") or "")
            node_nat = str(node.get("nationality") or "").strip()
            if sk == "overall.total_assists":
                self.log_issue(
                    "more_or_less",
                    puzzle_num,
                    "ERROR",
                    f"Node {idx} ({node_name}) uses forbidden club-only stat_key 'overall.total_assists'",
                )
            if has_invisible_format_chars(node_name):
                self.log_issue(
                    "more_or_less",
                    puzzle_num,
                    "ERROR",
                    f"Node {idx} name contains invisible Unicode format character(s): {node_name!r}",
                )
            if not node_nat or node_nat.lower() in ("unknown", "nan", "none"):
                self.log_issue(
                    "more_or_less",
                    puzzle_num,
                    "ERROR",
                    f"Node {idx} ({node_name}) has missing or invalid nationality {node_nat!r}",
                )
            node_img = str(node.get("image_url") or "").strip()
            if not is_valid_portrait_url(node_img):
                self.log_issue(
                    "more_or_less",
                    puzzle_num,
                    "ERROR",
                    f"Node {idx} ({node_name}, player_id={pid_key}) has missing, placeholder, or unverified portrait image_url={node_img!r}",
                )
            if (
                _normalize_name_key(node_name) in self._mol_homonym_names
                and not str(node.get("disambiguation") or "").strip()
            ):
                self.log_issue(
                    "more_or_less",
                    puzzle_num,
                    "ERROR",
                    f"Node {idx} homonym '{node_name}' (player_id={pid_key}) is missing a disambiguation hint",
                )
            if sk not in COMPARABLE_STAT_KEYS:
                self.log_issue(
                    "more_or_less",
                    puzzle_num,
                    "ERROR",
                    f"Node {idx} uses unsupported stat_key '{sk}'",
                )
            prof = self._mol_stats_profiles.get(pid_key)
            if not prof:
                self.log_issue(
                    "more_or_less",
                    puzzle_num,
                    "ERROR",
                    f"Node {idx} player_id={pid_key} not found in player_career_stats_summary.json",
                )
            else:
                sec, field, _, _ = STAT_META_BY_KEY[sk]
                expected_val = (prof.get(sec) or {}).get(field)
                if expected_val != val:
                    self.log_issue(
                        "more_or_less",
                        puzzle_num,
                        "ERROR",
                        f"Node {idx} stat mismatch for {node.get('name')} ({sk}): got {val}, expected {expected_val}",
                    )
            if idx > 0:
                prev = chain[idx - 1]
                if str(prev.get("player_id")) == pid_key:
                    self.log_issue(
                        "more_or_less",
                        puzzle_num,
                        "ERROR",
                        f"Consecutive duplicate player at nodes {idx - 1} and {idx}: {node.get('name')}",
                    )
                if prev.get("stat_key") == sk:
                    self.log_issue(
                        "more_or_less",
                        puzzle_num,
                        "ERROR",
                        f"Consecutive duplicate stat_key at nodes {idx - 1} and {idx}: {sk}",
                    )
                if prev.get("stat_value") == val:
                    self.log_issue(
                        "more_or_less",
                        puzzle_num,
                        "ERROR",
                        f"Consecutive tied stat_value at nodes {idx - 1} and {idx}: {val}",
                    )

        chain_details = []
        chain_parts = []
        for idx, node in enumerate(chain):
            n_name = str(node.get("name") or "").strip()
            n_sk = node.get("stat_key")
            n_val = node.get("stat_value")
            chain_details.append(
                {
                    "name": n_name,
                    "stat_key": n_sk,
                    "stat_value": n_val,
                }
            )
            chain_parts.append(f"{idx}. {n_name} [{n_sk}={n_val}]")

        question = f"Are the player career stats accurate and all {total_rounds} More or Less stat comparisons distinct and non-tied?"
        summary_str = f"Chain nodes: {len(chain)} | Rounds: {total_rounds} | " + "; ".join(
            chain_parts
        )
        return (
            question,
            summary_str,
            {
                "type": "more_or_less",
                "rounds": total_rounds,
                "nodes": len(chain),
                "chain": chain_details,
            },
        )

    def audit_career_flight(self, puzzle_num):
        from scripts.alias_utils import canonicalize_club_name

        data, _ = load_career_flight(puzzle_num)
        if not data:
            self.log_issue(
                "career_flight",
                puzzle_num,
                "ERROR",
                f"Failed to load career_flight puzzle #{puzzle_num}",
            )
            return None, "", {}

        player_name = str(data.get("player_name") or "").strip()
        player_id = data.get("player_id")
        player_id_str = "" if player_id is None else str(player_id).strip()
        legs = data.get("legs") or []
        if not player_name:
            self.log_issue("career_flight", puzzle_num, "ERROR", "Missing player_name")
        if not legs:
            self.log_issue("career_flight", puzzle_num, "ERROR", "Empty legs list")
        elif len(legs) < 3:
            self.log_issue(
                "career_flight",
                puzzle_num,
                "ERROR",
                f"Career Flight puzzle requires at least 3 legs, found {len(legs)}",
            )
        if not data.get("verified_geo") or data.get("geo_fallback_clubs"):
            self.log_issue(
                "career_flight",
                puzzle_num,
                "ERROR",
                f"Unmapped Central Europe fallback clubs: {data.get('geo_fallback_clubs')}",
            )
        prev_date = ""
        prev_to_club = ""
        for idx, leg in enumerate(legs):
            tdate = str(leg.get("transfer_date") or "")
            if prev_date and tdate and tdate < prev_date:
                self.log_issue(
                    "career_flight",
                    puzzle_num,
                    "ERROR",
                    f"Leg {idx} out of chronological order ({tdate} < {prev_date})",
                )
            prev_date = tdate or prev_date
            dist_km = float(leg.get("distance_km", -1))
            if dist_km <= 0:
                self.log_issue(
                    "career_flight",
                    puzzle_num,
                    "ERROR",
                    f"Leg {idx} has non-positive distance_km ({dist_km})",
                )
            from_club = str(leg.get("from_club") or "").strip()
            to_club = str(leg.get("to_club") or "").strip()
            if idx > 0 and prev_to_club and from_club:
                prev_canon = canonicalize_club_name(
                    prev_to_club, filter_youth=False, filter_non_clubs=False
                )
                curr_canon = canonicalize_club_name(
                    from_club, filter_youth=False, filter_non_clubs=False
                )
                if (prev_canon or prev_to_club) != (curr_canon or from_club):
                    self.log_issue(
                        "career_flight",
                        puzzle_num,
                        "ERROR",
                        f"Disjoint leg transition at leg {idx}: previous to_club '{prev_to_club}' != from_club '{from_club}'",
                    )
            prev_to_club = to_club

        # Cross-mode guard: Career Flight must not duplicate Transfer Destination on the same day
        td_data, _ = load_transfer_destination(puzzle_num)
        if td_data:
            td_name = str(td_data.get("player_name") or "").strip()
            td_id = td_data.get("player_id")
            td_id_str = "" if td_id is None else str(td_id).strip()
            id_match = bool(player_id_str and td_id_str and player_id_str == td_id_str)
            name_match = bool(
                player_name and td_name and normalize_str(player_name) == normalize_str(td_name)
            )
            if id_match or name_match:
                self.log_issue(
                    "career_flight",
                    puzzle_num,
                    "ERROR",
                    f"Same-day player collision with transfer_destination: '{player_name}' (id={player_id_str}) matches '{td_name}' (id={td_id_str})",
                )

        summary_str = (
            f"Career Flight #{puzzle_num}: {player_name} "
            f"({len(legs)} legs, {data.get('total_distance_km', 0)} km)"
        )
        return (
            f"Verify chronological career flight route for {player_name}",
            summary_str,
            {
                "type": "career_flight",
                "player_name": player_name,
                "legs": len(legs),
                "total_distance_km": data.get("total_distance_km", 0),
            },
        )

    def audit_footy_grid(self, puzzle_num):
        csv_path = os.path.join(PROJECT_ROOT, "daily_footy_grid_games.csv")
        if not os.path.exists(csv_path):
            self.log_issue(
                "footy_grid",
                puzzle_num,
                "ERROR",
                "daily_footy_grid_games.csv not found",
            )
            return None, "", {}

        if not hasattr(self, "_footy_grid_rows_by_day"):
            rows_by_day = {}
            with open(csv_path, encoding="utf-8", newline="") as f:
                for row in csv.DictReader(f):
                    try:
                        day_val = int(str(row.get("game_day") or "").strip())
                    except ValueError:
                        continue
                    rows_by_day[day_val] = row
            self._footy_grid_rows_by_day = rows_by_day

        row = self._footy_grid_rows_by_day.get(int(puzzle_num))
        if not row:
            self.log_issue(
                "footy_grid",
                puzzle_num,
                "ERROR",
                f"Puzzle #{puzzle_num} not found in daily_footy_grid_games.csv",
            )
            return None, "", {}

        try:
            rows_meta = json.loads(row.get("rows_json") or "[]")
            cols_meta = json.loads(row.get("cols_json") or "[]")
            cells_meta = json.loads(row.get("cells_json") or "[]")
        except json.JSONDecodeError as exc:
            self.log_issue(
                "footy_grid",
                puzzle_num,
                "ERROR",
                f"Invalid JSON payload in daily_footy_grid_games.csv: {exc}",
            )
            return None, "", {}

        if len(rows_meta) != 3 or len(cols_meta) != 3 or len(cells_meta) != 9:
            self.log_issue(
                "footy_grid",
                puzzle_num,
                "ERROR",
                f"Expected 3 rows, 3 cols, 9 cells; got {len(rows_meta)}, {len(cols_meta)}, {len(cells_meta)}",
            )

        axis_ids = [str(a.get("id") or "").strip() for a in rows_meta + cols_meta]
        if len(set(axis_ids)) != len(axis_ids) or any(not aid for aid in axis_ids):
            self.log_issue(
                "footy_grid",
                puzzle_num,
                "ERROR",
                f"Duplicate or empty axis criteria IDs: {axis_ids}",
            )

        for axis in rows_meta + cols_meta:
            for key in ("id", "type", "label_en", "label_es", "label_pt"):
                if not str(axis.get(key) or "").strip():
                    self.log_issue(
                        "footy_grid",
                        puzzle_num,
                        "ERROR",
                        f"Missing '{key}' on axis {axis.get('id')!r}",
                    )

        honours_path = getattr(self, "_honours_registry_path", None) or os.path.join(
            PROJECT_ROOT, "data", "honours_registry.json"
        )
        if getattr(self, "_footy_grid_honour_pids_path", None) != honours_path:
            honour_pids_by_id = {}
            if os.path.exists(honours_path):
                try:
                    hr_payload = load_json_cached(honours_path)
                    for h_obj in hr_payload.get("honours", []):
                        if not isinstance(h_obj, dict):
                            continue
                        hid = str(h_obj.get("id") or "").strip()
                        if not hid:
                            continue
                        pid_set = set()
                        for entry in h_obj.get("entries") or []:
                            if not isinstance(entry, dict):
                                continue
                            norm_pid = normalize_entity_id(entry.get("player_id"))
                            if norm_pid is not None:
                                pk = str(norm_pid).strip()
                                if pk:
                                    pid_set.add(pk)
                        honour_pids_by_id[hid] = pid_set
                except Exception as exc:
                    self.log_issue(
                        "footy_grid",
                        puzzle_num,
                        "ERROR",
                        f"Failed to load honours registry '{honours_path}': {exc}",
                    )
            self._footy_grid_honour_pids = honour_pids_by_id
            self._footy_grid_honour_pids_path = honours_path
        honour_pids_by_id = getattr(self, "_footy_grid_honour_pids", {})

        pid_lists = []
        for idx, cell in enumerate(cells_meta):
            pids = [str(p).strip() for p in (cell.get("player_ids") or []) if str(p).strip()]
            if len(pids) != len(set(pids)):
                self.log_issue(
                    "footy_grid",
                    puzzle_num,
                    "ERROR",
                    f"Cell {idx} contains duplicate player IDs",
                )
            if len(pids) < 5:
                self.log_issue(
                    "footy_grid",
                    puzzle_num,
                    "ERROR",
                    f"Cell {idx} has fewer than 5 valid players ({len(pids)})",
                )
            if len(rows_meta) == 3 and len(cols_meta) == 3 and idx < 9:
                r_idx, c_idx = divmod(idx, 3)
                row_axis = rows_meta[r_idx]
                col_axis = cols_meta[c_idx]
                for axis in (row_axis, col_axis):
                    axis_id = str(axis.get("id") or "").strip()
                    axis_type = str(axis.get("type") or "").strip()
                    if axis_type != "honour" and not axis_id.startswith("honour:"):
                        continue
                    honour_id = axis_id.removeprefix("honour:").strip()
                    valid_honour_pids = honour_pids_by_id.get(honour_id)
                    if valid_honour_pids is None:
                        self.log_issue(
                            "footy_grid",
                            puzzle_num,
                            "ERROR",
                            f"Cell {idx} references unknown honour '{honour_id}' not found in data/honours_registry.json",
                        )
                        continue
                    invalid_pids = []
                    for raw_pid in pids:
                        norm_pid = normalize_entity_id(raw_pid)
                        pk = str(norm_pid).strip() if norm_pid is not None else raw_pid
                        if pk not in valid_honour_pids:
                            invalid_pids.append(raw_pid)
                    if invalid_pids:
                        sample = ", ".join(invalid_pids[:10])
                        self.log_issue(
                            "footy_grid",
                            puzzle_num,
                            "ERROR",
                            f"Cell {idx} ({row_axis.get('id')} x {col_axis.get('id')}) contains "
                            f"{len(invalid_pids)} player_id(s) not in data/honours_registry.json "
                            f"'{honour_id}': [{sample}]",
                        )
            pid_lists.append(pids)

        # Verify a 9-distinct-player bipartite matching exists across the 3x3 grid
        if len(pid_lists) == 9:
            match_to_cell = {}

            def _dfs(cell_idx, visited):
                for pid in pid_lists[cell_idx]:
                    if pid in visited:
                        continue
                    visited.add(pid)
                    if pid not in match_to_cell or _dfs(match_to_cell[pid], visited):
                        match_to_cell[pid] = cell_idx
                        return True
                return False

            matched = sum(1 for i in range(9) if _dfs(i, set()))
            if matched != 9:
                self.log_issue(
                    "footy_grid",
                    puzzle_num,
                    "ERROR",
                    f"Grid fails 9-distinct-player bipartite matching (matched {matched}/9)",
                )

        row_labels = [str(a.get("label_en") or a.get("id") or "") for a in rows_meta]
        col_labels = [str(a.get("label_en") or a.get("id") or "") for a in cols_meta]
        question = (
            f"Are all 9 Footy Grid intersections ({' / '.join(row_labels)} x {' / '.join(col_labels)}) "
            "valid with >= 5 verified footballers per cell and a 9-distinct-player solution?"
        )
        summary_str = (
            f"Rows: {', '.join(row_labels)} | Cols: {', '.join(col_labels)} | "
            f"Cell pool sizes: {[len(p) for p in pid_lists]}"
        )
        return (
            question,
            summary_str,
            {
                "type": "footy_grid",
                "rows": row_labels,
                "cols": col_labels,
                "cell_counts": [len(p) for p in pid_lists],
            },
        )

    def run_deterministic_audit(self, game_id, puzzle_num):
        audit_map = {
            "top_transfers": self.audit_top_transfers,
            "transfer_destination": self.audit_transfer_destination,
            "top_scorers": self.audit_top_scorers,
            "club_connect": self.audit_club_connect,
            "player_chain": self.audit_player_chain,
            "played_with": self.audit_played_with,
            "passport_fc": self.audit_passport_fc,
            "this_and_that": self.audit_this_and_that,
            "anyone_but": self.audit_anyone_but,
            "linem_up": self.audit_linem_up,
            "teammates": self.audit_teammates,
            "more_or_less": self.audit_more_or_less,
            "footy_grid": self.audit_footy_grid,
            "career_flight": self.audit_career_flight,
        }
        if game_id in audit_map:
            return audit_map[game_id](puzzle_num)
        self.log_issue(
            game_id,
            puzzle_num,
            "ERROR",
            f"No deterministic auditor registered for game '{game_id}'",
        )
        return None, "", {}

    def save_fixes(self):
        if self.dry_run or not self.fix_mode:
            return 0

        applied_count = len(self.fixes)
        if applied_count == 0:
            return 0

        if any(f["action"] == "add_club" for f in self.fixes):
            with open("all_clubs.json", "w", encoding="utf-8") as f:
                json.dump(self.all_clubs, f, indent=2, ensure_ascii=False)
            evict_json_cache_path("all_clubs.json")
            print(
                f"  [Auto-Sync] Updated all_clubs.json (+{sum(1 for f in self.fixes if f['action'] == 'add_club')} clubs)"
            )

        if any(f["action"] == "add_player" for f in self.fixes):
            with open("all_players.json", "w", encoding="utf-8") as f:
                json.dump(self.all_players, f, indent=2, ensure_ascii=False)
            evict_json_cache_path("all_players.json")
            print("  [Auto-Sync] Updated all_players.json with verified players")

        return applied_count


def _batch_update_pool_csv(
    csv_path, key_col, pool_col, updates, count_col=None, id_col=None, catalog=None
):
    """
    Apply multiple (puzzle_num, step_or_table_num, new_players) updates to a CSV file
    in a single read and single atomic write pass via the shared ID-synced pool writer.
    """
    updated, _ = update_pool_csv_rows(
        csv_path=csv_path,
        updates=updates,
        pool_col=pool_col,
        key_col=key_col,
        id_col=id_col,
        count_col=count_col,
        catalog=catalog,
        write_fn=_atomic_write_csv,
    )
    return updated


def update_player_chain_pools(updates, csv_path="daily_player_chain_games.csv", catalog=None):
    expanded_updates = []
    for item in updates or []:
        puzzle_num, step_num, new_players = item
        if not new_players:
            continue
        step_int = int(step_num)
        for target_step in range(1, step_int + 1):
            expanded_updates.append((puzzle_num, target_step, new_players))
    return _batch_update_pool_csv(
        csv_path,
        "step_number",
        "valid_players",
        expanded_updates,
        count_col=None,
        id_col="valid_player_ids",
        catalog=catalog,
    )


def update_passport_fc_pools(updates, csv_path="daily_passport_fc_games.csv", catalog=None):
    return _batch_update_pool_csv(
        csv_path,
        "step_number",
        "valid_players",
        updates,
        count_col="pool_size",
        id_col="valid_player_ids",
        catalog=catalog,
    )


def update_anyone_but_pools(updates, csv_path="daily_anyone_but_games.csv", catalog=None):
    return update_anyone_but_csv_pools(
        updates, csv_path=csv_path, write_fn=_atomic_write_csv, catalog=catalog
    )


def _build_player_catalog_lookup(all_players):
    """Build a normalized name/alias -> player record lookup from all_players.json entries."""
    return build_player_catalog_lookup(all_players if all_players is not None else [])


def update_this_and_that_pools(
    updates, csv_path="daily_this_and_that_games.csv", catalog_lookup=None
):
    """
    Apply multiple (puzzle_num, new_players) updates to daily_this_and_that_games.csv
    in a single read and single atomic write pass, enforcing the maximum pool size of 9
    and synchronizing valid_player_ids and answer_details[].player_id.
    """
    updated, _ = update_this_and_that_csv_pools(
        updates,
        csv_path=csv_path,
        catalog=catalog_lookup,
        write_fn=_atomic_write_csv,
    )
    return updated


HIGH_DISPUTE_LEAGUE_PACKS = (
    "premier-league",
    "champions-league",
    "world-cup",
    "europa-league",
)
STANDARD_LEAGUE_PACKS = (
    "la-liga",
    "serie-a",
    "bundesliga",
    "ligue-1",
    "brasileirao",
    "copa-libertadores",
)
HIGH_DISPUTE_LEAGUE_WEIGHT = 2
STANDARD_LEAGUE_WEIGHT = 1
LEAGUE_PACK_GAME_MODES = (
    "top_transfers",
    "transfer_destination",
    "top_scorers",
    "club_connect",
    "player_chain",
    "passport_fc",
    "anyone_but",
    "played_with",
    "this_and_that",
    "linem_up",
    "teammates",
    "more_or_less",
)
_ISO_DATE_SEED_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_ISO_WEEK_SEED_RE = re.compile(r"^(\d{4})-W(\d{1,2})$", re.IGNORECASE)
_CHUNK_FILE_RE = re.compile(r"^c(\d+)\.json$")


def _stable_league_hash_int(key):
    return int(hashlib.sha256(str(key).encode("utf-8")).hexdigest()[:16], 16)


def _resolve_league_pack_rotation_index(seed_key=None):
    """Resolve a deterministic non-negative rotation index from a date, ISO week, or arbitrary seed."""
    raw = str(seed_key or "").strip()
    if not raw:
        raw = datetime.now(UTC).strftime("%Y-%m-%d")
    m_date = _ISO_DATE_SEED_RE.match(raw)
    if m_date:
        y, mo, d = int(m_date.group(1)), int(m_date.group(2)), int(m_date.group(3))
        try:
            dt = date(y, mo, d)
            return max(0, dt.toordinal() - date(2026, 1, 1).toordinal()), raw
        except ValueError:
            pass
    m_week = _ISO_WEEK_SEED_RE.match(raw)
    if m_week:
        y, wk = int(m_week.group(1)), int(m_week.group(2))
        if 1 <= wk <= 53:
            return max(0, (y - 2026) * 53 + (wk - 1)), raw
    return _stable_league_hash_int(f"league-pack-seed-v1:{raw}"), raw


def _parse_league_pack_leagues_filter(leagues_filter):
    """Normalize a comma-separated string or iterable of league slugs into a deduplicated list."""
    if not leagues_filter:
        return []
    if isinstance(leagues_filter, str):
        tokens = leagues_filter.split(",")
    else:
        tokens = list(leagues_filter)
    result = []
    seen = set()
    for tok in tokens:
        slug = str(tok or "").strip().lower()
        if slug and slug not in seen:
            seen.add(slug)
            result.append(slug)
    return result


def discover_league_pack_puzzles(root_dir=PROJECT_ROOT, leagues_filter=None, game_filter=None):
    """
    Discover static league-pack puzzle entries under games/league-packs/<league>/<game>/c*.json.
    Returns a dict mapping league_slug -> list of puzzle descriptor dicts sorted deterministically.
    """
    packs_dir = os.path.join(root_dir, "games", "league-packs")
    if not os.path.isdir(packs_dir):
        return {}

    available_leagues = sorted(
        d
        for d in os.listdir(packs_dir)
        if not d.startswith("_") and os.path.isdir(os.path.join(packs_dir, d))
    )
    requested_leagues = _parse_league_pack_leagues_filter(leagues_filter)
    if requested_leagues:
        unknown = [slug for slug in requested_leagues if slug not in available_leagues]
        if unknown:
            raise ValueError(
                f"Unknown league pack slug(s): {', '.join(unknown)}. "
                f"Available: {', '.join(available_leagues)}"
            )
        target_leagues = requested_leagues
    else:
        target_leagues = available_leagues

    game_filter_clean = str(game_filter or "").strip()
    by_league = {}
    for league_slug in target_leagues:
        league_dir = os.path.join(packs_dir, league_slug)
        entries = []
        mode_dirs = sorted(
            d
            for d in os.listdir(league_dir)
            if not d.startswith("_") and os.path.isdir(os.path.join(league_dir, d))
        )
        for game_id in mode_dirs:
            if game_id not in LEAGUE_PACK_GAME_MODES:
                continue
            if game_filter_clean and game_id != game_filter_clean:
                continue
            mode_dir = os.path.join(league_dir, game_id)
            chunk_files = []
            for fname in os.listdir(mode_dir):
                m_chunk = _CHUNK_FILE_RE.match(fname)
                if m_chunk:
                    chunk_files.append((int(m_chunk.group(1)), fname))
            chunk_files.sort()
            for chunk_idx, fname in chunk_files:
                chunk_path = os.path.join(mode_dir, fname)
                try:
                    with open(chunk_path, encoding="utf-8") as f:
                        chunk_data = json.load(f)
                except Exception:
                    continue
                puzzles = chunk_data.get("puzzles") if isinstance(chunk_data, dict) else None
                if not isinstance(puzzles, list):
                    continue
                for idx, entry in enumerate(puzzles):
                    if not isinstance(entry, dict):
                        continue
                    raw_id = str(entry.get("id") or entry.get("puzzle_num") or idx + 1).strip()
                    if not raw_id:
                        continue
                    entries.append(
                        {
                            "league_slug": league_slug,
                            "game_id": game_id,
                            "raw_id": raw_id,
                            "league_puzzle_id": f"league:{league_slug}:{raw_id}",
                            "puzzle_num": entry.get("puzzle_num", idx + 1),
                            "chunk_index": chunk_idx,
                            "chunk_file": os.path.relpath(chunk_path, root_dir),
                            "entry": entry,
                        }
                    )
        if entries:
            by_league[league_slug] = entries
    return by_league


def _build_weighted_league_cycle(active_leagues):
    """
    Build an interleaved weighted rotation cycle giving high-dispute league packs weight 2
    and remaining league packs weight 1 so every contiguous batch prioritizes high-dispute packs.
    """
    active_set = set(active_leagues)
    high_ordered = [s for s in HIGH_DISPUTE_LEAGUE_PACKS if s in active_set]
    std_ordered = [s for s in STANDARD_LEAGUE_PACKS if s in active_set]
    extra_ordered = sorted(
        s for s in active_leagues if s not in high_ordered and s not in std_ordered
    )
    std_all = std_ordered + extra_ordered

    high_slots = []
    for _ in range(HIGH_DISPUTE_LEAGUE_WEIGHT):
        high_slots.extend(high_ordered)
    std_slots = []
    for _ in range(STANDARD_LEAGUE_WEIGHT):
        std_slots.extend(std_all)

    if not high_slots:
        return std_slots
    if not std_slots:
        return high_slots

    # Interleave high-dispute and standard slots proportionally (typically 2 high : 1 standard)
    cycle = []
    h_idx = 0
    s_idx = 0
    total_h = len(high_slots)
    total_s = len(std_slots)
    while h_idx < total_h or s_idx < total_s:
        if h_idx < total_h:
            ratio_h = h_idx / total_h
            ratio_s = s_idx / total_s if total_s else 1.0
            if s_idx >= total_s or ratio_h <= ratio_s:
                cycle.append(high_slots[h_idx])
                h_idx += 1
                continue
        if s_idx < total_s:
            cycle.append(std_slots[s_idx])
            s_idx += 1
    return cycle


def _build_interleaved_league_queue(league_slug, entries):
    """
    Deterministically shuffle each game mode's puzzles within a league and spread each mode
    uniformly across [0.0, 1.0) so every contiguous window on any calendar date covers a
    diverse mix of all available game modes without exhausting smaller modes early.
    """
    by_mode = {}
    for rec in entries:
        by_mode.setdefault(rec["game_id"], []).append(rec)

    positioned = []
    for mode in sorted(by_mode.keys()):
        mode_items = sorted(
            by_mode[mode],
            key=lambda r: (
                _stable_league_hash_int(
                    f"league-puzzle-order-v1:{league_slug}:{mode}:{r['raw_id']}"
                ),
                r["raw_id"],
            ),
        )
        count = len(mode_items)
        phase = (
            _stable_league_hash_int(f"league-mode-phase-v1:{league_slug}:{mode}") % 10000
        ) / 10000.0
        for idx, rec in enumerate(mode_items):
            frac = (idx + phase) / count
            positioned.append((frac, mode, rec["raw_id"], rec))

    positioned.sort(key=lambda item: (item[0], item[1], item[2]))
    return [item[3] for item in positioned]


def select_league_pack_sample(
    sample_size,
    *,
    seed_key=None,
    leagues_filter=None,
    game_filter=None,
    root_dir=PROJECT_ROOT,
):
    """
    Select a deterministic rotating sample of `sample_size` league-pack puzzles prioritized
    towards high-dispute packs (Premier League, Champions League, World Cup, Europa League).
    Consecutive calendar dates/weeks advance through non-overlapping slices without state files.
    Returns (sampled_records, resolved_seed_key).
    """
    n = int(sample_size or 0)
    rotation_idx, resolved_seed = _resolve_league_pack_rotation_index(seed_key)
    if n <= 0:
        return [], resolved_seed

    by_league = discover_league_pack_puzzles(
        root_dir=root_dir,
        leagues_filter=leagues_filter,
        game_filter=game_filter,
    )
    if not by_league:
        return [], resolved_seed

    queues = {slug: _build_interleaved_league_queue(slug, recs) for slug, recs in by_league.items()}
    total_available = sum(len(q) for q in queues.values())
    target_count = min(n, total_available)

    weighted_cycle = _build_weighted_league_cycle(list(queues.keys()))
    cycle_len = len(weighted_cycle)
    if cycle_len == 0:
        return [], resolved_seed

    count_in_cycle = {}
    for slug in weighted_cycle:
        count_in_cycle[slug] = count_in_cycle.get(slug, 0) + 1

    start_pos = rotation_idx * target_count
    selected = []
    seen_keys = set()
    probe = 0
    max_probes = max(total_available * 2, target_count * cycle_len * 2)

    while len(selected) < target_count and probe < max_probes:
        g_pos = start_pos + probe
        probe += 1
        rem = g_pos % cycle_len
        slug = weighted_cycle[rem]
        q = queues[slug]
        if not q:
            continue
        full_cycles = g_pos // cycle_len
        prior_in_cycle = sum(1 for s in weighted_cycle[:rem] if s == slug)
        pick_idx = (full_cycles * count_in_cycle[slug] + prior_in_cycle) % len(q)
        rec = q[pick_idx]
        dedup_key = (rec["game_id"], rec["league_puzzle_id"])
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        selected.append(rec)

    return selected, resolved_seed


def _resolve_league_pack_player_chain_step_players(
    step, *, root_dir=PROJECT_ROOT, players_by_id=None
):
    """Extract valid_players list for a league-pack player_chain step, decoding _pools/ if needed."""
    inline = step.get("valid_players")
    if isinstance(inline, list) and inline:
        return [str(p).strip() for p in inline if str(p or "").strip()]

    pool_ref = step.get("valid_players_pool")
    if not isinstance(pool_ref, dict):
        return []
    pool_id = str(pool_ref.get("id") or "").strip()
    if not pool_id:
        return []
    pool_path = os.path.join(root_dir, "games", "league-packs", "_pools", f"{pool_id}.json")
    if not os.path.isfile(pool_path):
        return []
    try:
        with open(pool_path, encoding="utf-8") as f:
            pool_payload = json.load(f)
    except Exception:
        return []
    if not isinstance(pool_payload, dict):
        return []

    # Prefer lazy names pool if present on disk
    names_ref = pool_payload.get("valid_names_pool")
    if isinstance(names_ref, dict) and names_ref.get("id"):
        names_path = os.path.join(
            root_dir, "games", "league-packs", "_pools", f"{names_ref['id']}.json"
        )
        if os.path.isfile(names_path):
            try:
                with open(names_path, encoding="utf-8") as f:
                    names_payload = json.load(f)
                if isinstance(names_payload, dict) and isinstance(names_payload.get("names"), list):
                    return [str(n).strip() for n in names_payload["names"] if str(n or "").strip()]
                if isinstance(names_payload, list):
                    return [str(n).strip() for n in names_payload if str(n or "").strip()]
            except Exception:
                pass

    # Otherwise decode delta-encoded numeric IDs + custom IDs via players_by_id
    id_map = players_by_id if isinstance(players_by_id, dict) else {}
    resolved = []
    acc = 0
    for delta in pool_payload.get("valid_id_deltas") or []:
        try:
            acc += int(delta)
        except (TypeError, ValueError):
            continue
        rec = id_map.get(str(acc))
        name = (rec.get("Name") or "").strip() if isinstance(rec, dict) else f"player_id:{acc}"
        if name:
            resolved.append(name)
    for cid in pool_payload.get("valid_custom_ids") or []:
        cid_str = str(cid or "").strip()
        if not cid_str:
            continue
        rec = id_map.get(cid_str)
        name = (rec.get("Name") or "").strip() if isinstance(rec, dict) else cid_str
        if name:
            resolved.append(name)
    for raw_name in pool_payload.get("valid_names_no_id") or []:
        clean = str(raw_name or "").strip()
        if clean:
            resolved.append(clean)
    return resolved


def _safe_float(val, default=0.0):
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def build_league_pack_tier2_entry(
    league_slug,
    game_id,
    puzzle_entry,
    *,
    root_dir=PROJECT_ROOT,
    players_by_id=None,
):
    """
    Translate a single league-pack JSON puzzle entry across all 12 game modes into
    (league_puzzle_id, question, summary_str, meta) compatible with build_tier2_tasks,
    build_fact_check_prompts, cross_examine_fact_with_ai, and cross_examine_pool_with_ai.
    """
    if not isinstance(puzzle_entry, dict):
        return None
    raw_id = str(puzzle_entry.get("id") or puzzle_entry.get("puzzle_num") or "").strip()
    if not raw_id:
        return None
    data = puzzle_entry.get("data")
    if not isinstance(data, dict):
        return None

    gid = str(game_id or "").strip()
    league_puzzle_id = f"league:{league_slug}:{raw_id}"
    base_meta = {"league_slug": league_slug, "league_puzzle_id": league_puzzle_id}

    if gid == "top_transfers":
        mode = str(data.get("mode") or "club").strip()
        name = str(data.get("name") or raw_id).strip()
        transfers = data.get("transfers") if isinstance(data.get("transfers"), list) else []
        lines = []
        for t in transfers:
            if not isinstance(t, dict):
                continue
            pname = str(t.get("player_name") or "").strip()
            fc = str(t.get("from_club_name") or "").strip()
            tc = str(t.get("to_club_name") or "").strip()
            fee = _safe_float(t.get("transfer_fee"))
            dt = str(t.get("transfer_date") or "").strip()
            lines.append(f"- {pname} ({fc} -> {tc}, €{fee:,.0f}, {dt})")
        if not lines:
            return None
        question = (
            f"[League Pack: {league_slug}] Are these the top record signings for "
            f"{mode.upper()} '{name}'?"
        )
        summary_str = f"Target {mode}: {name}\n" + "\n".join(lines)
        return league_puzzle_id, question, summary_str, {**base_meta, "type": "standard"}

    if gid == "transfer_destination":
        p_name = str(data.get("player_name") or "").strip()
        transfers = data.get("transfers") if isinstance(data.get("transfers"), list) else []
        lines = []
        for t in transfers:
            if not isinstance(t, dict):
                continue
            fc = str(t.get("from_club_name") or "").strip()
            tc = str(t.get("to_club_name") or "").strip()
            fee = _safe_float(t.get("transfer_fee"))
            dt = str(t.get("transfer_date") or t.get("transfer_date_str") or "").strip()
            lines.append(
                f"- Career Transfer: From '{fc}' to '{tc}' | Year/Date: {dt} | Fee: €{fee:,.0f}"
            )
        if not p_name or not lines:
            return None
        question = (
            f"[League Pack: {league_slug}] Verify the career path for {p_name}: "
            f"Did they play for these clubs in this chronological order, "
            f"and are the transfer years and fees historically accurate?"
        )
        summary_str = f"Player: {p_name}\n" + "\n".join(lines)
        return (
            league_puzzle_id,
            question,
            summary_str,
            {**base_meta, "type": "transfer_destination", "player": p_name, "transfers": transfers},
        )

    if gid == "top_scorers":
        name = str(data.get("name") or raw_id).strip()
        scorers = data.get("scorers") if isinstance(data.get("scorers"), list) else []
        lines = []
        for s in scorers:
            if not isinstance(s, dict):
                continue
            pname = str(s.get("player_name") or "").strip()
            club = str(s.get("club_name") or "").strip()
            goals = s.get("goals", 0)
            apps = s.get("appearances", 0)
            nat = str(s.get("nationality") or "").strip()
            lines.append(f"- {pname} ({club}, {nat}): {goals} goals in {apps} apps")
        if not lines:
            return None
        question = f"[League Pack: {league_slug}] Are these the top scorers for {name}?"
        summary_str = f"Competition / Target: {name}\n" + "\n".join(lines)
        return league_puzzle_id, question, summary_str, {**base_meta, "type": "standard"}

    if gid == "club_connect":
        club = str(data.get("club") or raw_id).strip()
        players = data.get("players") if isinstance(data.get("players"), list) else []
        lines = []
        for p in players:
            if not isinstance(p, dict):
                continue
            pname = str(p.get("player_name") or "").strip()
            fc = str(p.get("from_club_name") or "").strip()
            fee = _safe_float(p.get("transfer_fee"))
            lines.append(f"- {pname} (Signed from {fc} for €{fee:,.0f})")
        if not club or not lines:
            return None
        question = (
            f"[League Pack: {league_slug}] Did all {len(lines)} of these players "
            f"factually sign for {club}?"
        )
        summary_str = f"Target Club: {club}\n" + "\n".join(lines)
        return league_puzzle_id, question, summary_str, {**base_meta, "type": "standard"}

    if gid == "played_with":
        mystery_player = str(data.get("mystery_player") or "").strip()
        steps = data.get("steps") if isinstance(data.get("steps"), list) else []
        lines = []
        for st in steps:
            if not isinstance(st, dict):
                continue
            s_num = st.get("step_number", "")
            t_name = str(st.get("teammate_name") or "").strip()
            apps = st.get("appearances_together", 0)
            clubs = [str(c).strip() for c in (st.get("shared_clubs") or []) if str(c).strip()]
            lines.append(f"- Step {s_num}: {t_name} ({apps} apps together at {', '.join(clubs)})")
        if not mystery_player or not lines:
            return None
        question = (
            f"[League Pack: {league_slug}] Did {mystery_player} share competitive appearances "
            f"with these {len(lines)} teammates in ascending order?"
        )
        summary_str = f"Mystery Player: {mystery_player}\n" + "\n".join(lines)
        return (
            league_puzzle_id,
            question,
            summary_str,
            {**base_meta, "type": "played_with", "mystery_player": mystery_player, "steps": steps},
        )

    if gid == "teammates":
        main_obj = data.get("main_player") if isinstance(data.get("main_player"), dict) else {}
        main_name = str(main_obj.get("name") or "").strip()
        main_val = _safe_float(main_obj.get("peak_value_eur"))
        teammates = data.get("teammates") if isinstance(data.get("teammates"), list) else []
        parts = []
        for idx, t in enumerate(teammates, 1):
            if not isinstance(t, dict):
                continue
            t_name = str(t.get("name") or "").strip()
            t_clubs = [str(c).strip() for c in (t.get("shared_clubs") or []) if str(c).strip()]
            m_cnt = t.get("matches_together", 0)
            clubs_txt = ", ".join(t_clubs) if t_clubs else "Unknown"
            parts.append(f"{idx}. {t_name} ({clubs_txt}; {m_cnt} matches)")
        if not main_name or not parts:
            return None
        question = (
            f"[League Pack: {league_slug}] Did all {len(parts)} teammates ({main_name}) "
            f"play together at the listed shared clubs?"
        )
        summary_str = (
            f"Main Player: {main_name} (€{int(main_val / 1e6)}M) | "
            f"Teammates ({len(parts)}): " + "; ".join(parts)
        )
        return (
            league_puzzle_id,
            question,
            summary_str,
            {**base_meta, "type": "teammates", "main_player": main_name},
        )

    if gid == "linem_up":
        home_club = str(data.get("home_club_name") or "").strip()
        away_club = str(data.get("away_club_name") or "").strip()
        clash = str(data.get("clash_name") or f"{home_club} vs {away_club}").strip()
        stadium = str(data.get("stadium") or "").strip()
        match_date = str(data.get("date") or "").strip()
        comp_name = str(data.get("competition_name") or league_slug).strip()
        home_lineup = data.get("home_lineup") if isinstance(data.get("home_lineup"), list) else []
        away_lineup = data.get("away_lineup") if isinstance(data.get("away_lineup"), list) else []
        home_hidden = data.get("home_hidden_players") or []
        away_hidden = data.get("away_hidden_players") or []
        home_xi = [
            str(e.get("player_name") or e.get("autocomplete_name") or "").strip()
            for e in home_lineup
            if isinstance(e, dict)
        ]
        away_xi = [
            str(e.get("player_name") or e.get("autocomplete_name") or "").strip()
            for e in away_lineup
            if isinstance(e, dict)
        ]
        if not clash or (not home_xi and not away_xi):
            return None
        question = (
            f"[League Pack: {league_slug}] Are the starting lineups and hidden players "
            f"for '{clash}' ({match_date}) accurate?"
        )
        summary_str = (
            f"Match: {clash} ({comp_name}, {match_date})\n"
            f"Stadium: {stadium}\n"
            f"Home ({home_club}) Starting XI: {', '.join(p for p in home_xi if p)}\n"
            f"Away ({away_club}) Starting XI: {', '.join(p for p in away_xi if p)}\n"
            f"Home ({home_club}) hidden: {home_hidden}\n"
            f"Away ({away_club}) hidden: {away_hidden}"
        )
        return (
            league_puzzle_id,
            question,
            summary_str,
            {
                **base_meta,
                "type": "linem_up",
                "clash_name": clash,
                "home_hidden": home_hidden,
                "away_hidden": away_hidden,
            },
        )

    if gid == "more_or_less":
        chain = data.get("chain") if isinstance(data.get("chain"), list) else []
        total_rounds = int(data.get("total_rounds") or max(0, len(chain) - 1))
        parts = []
        for idx, node in enumerate(chain, 1):
            if not isinstance(node, dict):
                continue
            n_name = str(node.get("name") or "").strip()
            n_sk = str(node.get("stat_key") or "").strip()
            n_val = node.get("stat_value")
            disamb = str(node.get("disambiguation") or "").strip()
            scope_txt = f" ({disamb})" if disamb else ""
            parts.append(f"{idx}. {n_name}{scope_txt} [{n_sk}={n_val}]")
        if not parts:
            return None
        question = (
            f"[League Pack: {league_slug}] Are the player career stats accurate and all "
            f"{total_rounds} More or Less stat comparisons distinct and non-tied?"
        )
        summary_str = f"Chain nodes: {len(parts)} | Rounds: {total_rounds} | " + "; ".join(parts)
        return (
            league_puzzle_id,
            question,
            summary_str,
            {**base_meta, "type": "more_or_less", "rounds": total_rounds, "nodes": len(parts)},
        )

    if gid == "player_chain":
        target_player = str(data.get("target_player") or "").strip()
        raw_steps = data.get("steps") if isinstance(data.get("steps"), list) else []
        step_combos = []
        lines = []
        for st in raw_steps:
            if not isinstance(st, dict):
                continue
            s_num = int(st.get("step_number") or (len(step_combos) + 1))
            active_clubs = [
                str(c).strip() for c in (st.get("active_clubs") or []) if str(c).strip()
            ]
            valid = _resolve_league_pack_player_chain_step_players(
                st, root_dir=root_dir, players_by_id=players_by_id
            )
            step_combos.append(
                {
                    "step_number": s_num,
                    "active_clubs": active_clubs,
                    "valid_players": valid,
                }
            )
            lines.append(
                f"- Step {s_num} ({' & '.join(active_clubs)}): {len(valid)} qualifying players (e.g. {valid[:3]})"
            )
        if not step_combos:
            return None
        question = (
            f"[League Pack: {league_slug}] Are the Player Chain club intersection pools "
            f"for target '{target_player}' accurate and complete?"
        )
        summary_str = f"Target Player: {target_player}\n" + "\n".join(lines)
        return (
            league_puzzle_id,
            question,
            summary_str,
            {
                **base_meta,
                "type": "player_chain",
                "target_player": target_player,
                "steps": step_combos,
            },
        )

    if gid == "passport_fc":
        club = str(data.get("club") or "").strip()
        raw_steps = data.get("steps") if isinstance(data.get("steps"), list) else []
        step_combos = []
        lines = []
        for st in raw_steps:
            if not isinstance(st, dict):
                continue
            s_num = int(st.get("step_number") or (len(step_combos) + 1))
            nat = str(st.get("nationality") or "").strip()
            valid = [str(p).strip() for p in (st.get("valid_players") or []) if str(p).strip()]
            step_combos.append(
                {
                    "step_number": s_num,
                    "nationality": nat,
                    "valid_players": valid,
                }
            )
            lines.append(
                f"- Step {s_num} ({nat}): {len(valid)} qualifying players (e.g. {valid[:3]})"
            )
        if not club or not step_combos:
            return None
        question = (
            f"[League Pack: {league_slug}] Did these players play for {club} with the "
            f"specified nationalities?"
        )
        summary_str = f"Club: {club}\n" + "\n".join(lines)
        return (
            league_puzzle_id,
            question,
            summary_str,
            {**base_meta, "type": "passport_fc", "club": club, "steps": step_combos},
        )

    if gid == "anyone_but":
        excluded_player = str(data.get("excluded_player") or "").strip()
        raw_tables = data.get("tables") if isinstance(data.get("tables"), list) else []
        table_list = []
        lines = []
        for tbl in raw_tables:
            if not isinstance(tbl, dict):
                continue
            t_num = int(tbl.get("table_number") or (len(table_list) + 1))
            label = str(tbl.get("label") or "").strip()
            answers = [str(a).strip() for a in (tbl.get("answers") or []) if str(a).strip()]
            table_list.append({"table_number": t_num, "label": label, "answers": answers})
            lines.append(f"- Table {t_num} ({label}): {len(answers)} answers")
        if not excluded_player or not table_list:
            return None
        question = (
            f"[League Pack: {league_slug}] For excluded player {excluded_player}, are the "
            f"table criteria and answers accurate without missing prominent qualifying players?"
        )
        summary_str = f"Excluded Player: {excluded_player}\n" + "\n".join(lines)
        return (
            league_puzzle_id,
            question,
            summary_str,
            {
                **base_meta,
                "type": "anyone_but",
                "excluded_player": excluded_player,
                "tables": table_list,
            },
        )

    if gid == "this_and_that":
        st_a = str(data.get("statement_a") or "").strip()
        st_b = str(data.get("statement_b") or "").strip()
        category = str(data.get("category") or "").strip()
        answers = [str(a).strip() for a in (data.get("answer_names") or []) if str(a).strip()]
        if not st_a or not st_b:
            return None
        question = (
            f"[League Pack: {league_slug}] Do all listed players satisfy BOTH "
            f"'{st_a}' AND '{st_b}'?"
        )
        summary_str = (
            f"Statement A: {st_a}\nStatement B: {st_b}\n"
            f"Answers ({len(answers)}): {', '.join(answers)}"
        )
        return (
            league_puzzle_id,
            question,
            summary_str,
            {
                **base_meta,
                "type": "this_and_that",
                "category": category,
                "statement_a": st_a,
                "statement_b": st_b,
                "answers": answers,
            },
        )

    return None


def record_game_meta_entry(game_meta, gid, p_num, question, summary_str, meta):
    """Appends a Phase 1 puzzle audit entry to game_meta[gid], deduplicating by puzzle number."""
    if not question or not summary_str:
        return
    existing = game_meta.get(gid)
    if existing is None:
        entries = []
        game_meta[gid] = entries
    elif isinstance(existing, list):
        entries = existing
    else:
        entries = [existing]
        game_meta[gid] = entries
    if any(entry[0] == p_num for entry in entries):
        return
    entries.append((p_num, question, summary_str, meta))


def build_tier2_tasks(game_meta, include_step1=False):
    """
    Build a flat, deterministically ordered list of independent Tier 2 AI verification tasks
    from Phase 1 game metadata. Each task represents one standard game fact-check or one
    pool-check step/table. Supports both single-tuple entries and multi-offset lists per game.
    """
    tasks = []
    for gid, raw_entries in game_meta.items():
        entries = raw_entries if isinstance(raw_entries, list) else [raw_entries]
        for p_num, question, summary_str, meta in entries:
            m_type = meta.get("type", "standard")
            if m_type == "player_chain":
                for st in meta.get("steps", []):
                    s_num = st["step_number"]
                    existing = list(st["valid_players"])
                    if s_num < 2 and not include_step1 and len(existing) >= 10:
                        print(
                            f"  ℹ️  Skipping [{gid} #{p_num}] Step {s_num} "
                            f"(pool size {len(existing)} >= 10; pass --include-step1 to verify)"
                        )
                        continue
                    c_clubs = " & ".join(st["active_clubs"])
                    c_desc = f"Played for all of these clubs during their career: {c_clubs}"
                    tasks.append(
                        {
                            "order": len(tasks),
                            "kind": "player_chain_step",
                            "game_id": gid,
                            "puzzle_num": p_num,
                            "step_num": s_num,
                            "criteria_desc": c_desc,
                            "existing_players": existing,
                        }
                    )
            elif m_type == "passport_fc":
                pfc_club = meta.get("club", "")
                for st in meta.get("steps", []):
                    s_num = st["step_number"]
                    existing = list(st["valid_players"])
                    if s_num < 2 and not include_step1 and len(existing) >= 10:
                        print(
                            f"  ℹ️  Skipping [{gid} #{p_num}] Step {s_num} "
                            f"(pool size {len(existing)} >= 10; pass --include-step1 to verify)"
                        )
                        continue
                    pfc_nat = st["nationality"]
                    c_desc = f"Played for {pfc_club} and is of {pfc_nat} nationality"
                    tasks.append(
                        {
                            "order": len(tasks),
                            "kind": "passport_fc_step",
                            "game_id": gid,
                            "puzzle_num": p_num,
                            "step_num": s_num,
                            "nationality": pfc_nat,
                            "criteria_desc": c_desc,
                            "existing_players": existing,
                        }
                    )
            elif m_type == "anyone_but":
                excluded_star = meta.get("excluded_player", "")
                for tbl in meta.get("tables", []):
                    t_num = tbl["table_number"]
                    t_label = tbl["label"]
                    t_answers = tbl["answers"]
                    c_desc = f"{t_label} (excluding {excluded_star})"
                    tasks.append(
                        {
                            "order": len(tasks),
                            "kind": "anyone_but_table",
                            "game_id": gid,
                            "puzzle_num": p_num,
                            "table_num": t_num,
                            "excluded_star": excluded_star,
                            "criteria_desc": c_desc,
                            "existing_players": list(t_answers),
                        }
                    )
            elif m_type == "this_and_that":
                st_a = (meta.get("statement_a") or "").strip()
                st_b = (meta.get("statement_b") or "").strip()
                category = (meta.get("category") or "").strip()
                max_tat_answers = max_answers_for_category(category)
                answers = list(meta.get("answers") or [])
                if len(answers) >= max_tat_answers:
                    print(
                        f"  ℹ️  Skipping [{gid} #{p_num}] This & That pool "
                        f"(already at maximum size {len(answers)} >= {max_tat_answers})"
                    )
                    continue
                c_desc = f"Satisfies BOTH: {st_a} AND {st_b}"
                tasks.append(
                    {
                        "order": len(tasks),
                        "kind": "this_and_that_pool",
                        "game_id": gid,
                        "puzzle_num": p_num,
                        "category": category,
                        "max_pool_size": max_tat_answers,
                        "statement_a": st_a,
                        "statement_b": st_b,
                        "criteria_desc": c_desc,
                        "existing_players": answers,
                    }
                )
            else:
                tasks.append(
                    {
                        "order": len(tasks),
                        "kind": "standard",
                        "game_id": gid,
                        "puzzle_num": p_num,
                        "question": question,
                        "summary_str": summary_str,
                    }
                )
    return tasks


def execute_tier2_tasks(
    verifier,
    game_meta,
    max_workers=2,
    dry_run=False,
    fix_mode=True,
    health_tracker=None,
    rate_limiter=None,
    max_pool_candidates=8,
    include_step1=False,
):
    """
    Execute independent Tier 2 AI verification tasks concurrently using a bounded
    ThreadPoolExecutor, collect results in deterministic task order on the main thread,
    mutate verifier state sequentially, and flush batched CSV pool updates once per file.
    """
    tasks = build_tier2_tasks(game_meta, include_step1=include_step1)
    if not tasks:
        return []

    worker_count = max(1, int(max_workers or 1))
    pool_candidate_cap = max(1, int(max_pool_candidates or 8))
    concurrency_sem = threading.Semaphore(worker_count)
    player_catalog_lookup = _build_player_catalog_lookup(verifier.all_players)

    def _run_task(task):
        kind = task["kind"]
        try:
            if kind in ("player_chain_step", "passport_fc_step"):
                return cross_examine_pool_with_ai(
                    task["game_id"],
                    task["puzzle_num"],
                    task["step_num"],
                    task["criteria_desc"],
                    task["existing_players"],
                    health_tracker=health_tracker,
                    rate_limiter=rate_limiter,
                    concurrency_semaphore=concurrency_sem,
                    consensus_max_workers=min(3, worker_count),
                    max_candidates=pool_candidate_cap,
                    catalog_lookup=player_catalog_lookup,
                )
            elif kind == "anyone_but_table":
                return cross_examine_pool_with_ai(
                    task["game_id"],
                    task["puzzle_num"],
                    task["table_num"],
                    task["criteria_desc"],
                    task["existing_players"],
                    health_tracker=health_tracker,
                    rate_limiter=rate_limiter,
                    concurrency_semaphore=concurrency_sem,
                    consensus_max_workers=min(3, worker_count),
                    max_candidates=pool_candidate_cap,
                    catalog_lookup=player_catalog_lookup,
                )
            elif kind == "this_and_that_pool":
                return cross_examine_pool_with_ai(
                    task["game_id"],
                    task["puzzle_num"],
                    1,
                    task["criteria_desc"],
                    task["existing_players"],
                    health_tracker=health_tracker,
                    rate_limiter=rate_limiter,
                    concurrency_semaphore=concurrency_sem,
                    consensus_max_workers=min(3, worker_count),
                    max_candidates=pool_candidate_cap,
                    catalog_lookup=player_catalog_lookup,
                )
            else:
                return cross_examine_fact_with_ai(
                    task["game_id"],
                    task["puzzle_num"],
                    task["question"],
                    task["summary_str"],
                    health_tracker=health_tracker,
                    rate_limiter=rate_limiter,
                    concurrency_semaphore=concurrency_sem,
                )
        except Exception as exc:
            return {"status": "error", "reason": str(exc)}

    results_by_order = [None] * len(tasks)
    if worker_count == 1 or len(tasks) == 1:
        for task in tasks:
            results_by_order[task["order"]] = _run_task(task)
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=worker_count) as executor:
            future_to_order = {executor.submit(_run_task, task): task["order"] for task in tasks}
            for fut in concurrent.futures.as_completed(future_to_order):
                order_idx = future_to_order[fut]
                try:
                    results_by_order[order_idx] = fut.result()
                except Exception as exc:
                    results_by_order[order_idx] = {"status": "error", "reason": str(exc)}

    # Apply all mutations in deterministic task order on the main thread
    pending_player_chain_updates = []
    pending_passport_fc_updates = []
    pending_anyone_but_updates = []
    pending_this_and_that_updates = []
    announced_games = set()
    career_stats_lookup = (
        load_career_stats_profiles_lookup()
        if any(t.get("kind") == "anyone_but_table" for t in tasks)
        else None
    )

    def _filter_pool_additions(
        gid,
        p_num,
        sub_num,
        task,
        res,
        max_pool_size=None,
        excluded_star="",
        criteria_desc="",
        stats_lookup=None,
    ):
        """
        Enforces all_players.json catalog whitelisting, alias-aware deduplication,
        optional excluded_star filtering (Anyone But), shared numeric cutoffs (Anyone But
        peak market value and career goals), and optional pool cap (This & That).
        Routes non-catalog candidates and career-goal candidates absent from
        data/player_career_stats_summary.json to Puzzle Review via
        res['suggested_corrections'] and res['confirmed_discrepancy'] instead of
        auto-appending unverified or ID-less players.
        """
        raw_additions = res.get("missing_added") or []
        if not raw_additions:
            return []

        field_label, scope_label = _pool_review_field_and_scope(gid, sub_num)
        existing_players = task.get("existing_players") or []
        existing_norms = expand_player_aliases(existing_players, player_catalog_lookup)
        excluded_norms = (
            expand_player_aliases([excluded_star], player_catalog_lookup)
            if excluded_star
            else set()
        )
        slots = (
            max(0, int(max_pool_size) - len(existing_players))
            if max_pool_size is not None
            else None
        )

        approved = []
        non_catalog = []
        career_goals_review = []
        excluded_hits = set()
        pruned_over_cap = set()
        cutoff_rejected_hits = set()
        for add_p in raw_additions:
            if not add_p or not isinstance(add_p, str):
                continue
            norm_p = normalize_str(add_p)
            if not norm_p:
                continue
            if norm_p in excluded_norms:
                excluded_hits.add(norm_p)
                print(
                    f"    ⚠️  Skipped excluded star candidate for [{gid} #{p_num}] {scope_label}: {add_p}"
                )
                continue
            if norm_p in existing_norms:
                continue

            if slots is not None and slots <= 0:
                pruned_over_cap.add(norm_p)
                continue

            rec = player_catalog_lookup.get(norm_p)
            if not isinstance(rec, dict):
                non_catalog.append(add_p)
                print(
                    f"    ⚠️  Routed unindexed {gid} candidate not in all_players.json to Puzzle Review: {add_p}"
                )
                continue

            canonical_name = re.sub(r"\s*\(All\)$", "", rec.get("Name", add_p)).strip()
            norm_canonical = normalize_str(canonical_name)
            if not norm_canonical:
                continue
            if norm_canonical in excluded_norms:
                excluded_hits.add(norm_p)
                excluded_hits.add(norm_canonical)
                print(
                    f"    ⚠️  Skipped excluded star alias for [{gid} #{p_num}] {scope_label}: {add_p} -> {canonical_name}"
                )
                continue
            if norm_canonical in existing_norms:
                continue

            if gid == "anyone_but" and criteria_desc:
                cutoff_decision, cutoff_reason = evaluate_anyone_but_numeric_cutoffs(
                    criteria_desc,
                    rec,
                    canonical_name=canonical_name,
                    career_stats_lookup=stats_lookup,
                )
                if cutoff_decision == "reject":
                    cutoff_rejected_hits.add(norm_p)
                    cutoff_rejected_hits.add(norm_canonical)
                    print(
                        f"    ⚠️  Rejected {gid} candidate failing numeric cutoff for [{gid} #{p_num}] "
                        f"{scope_label}: {canonical_name} ({cutoff_reason})"
                    )
                    continue
                if cutoff_decision == "review":
                    career_goals_review.append((canonical_name, add_p, cutoff_reason))
                    print(
                        f"    ⚠️  Routed {gid} career-goal candidate absent from "
                        f"data/player_career_stats_summary.json to Puzzle Review for "
                        f"[{gid} #{p_num}] {scope_label}: {canonical_name}"
                    )
                    continue

            if slots is not None and slots <= 0:
                pruned_over_cap.add(norm_p)
                pruned_over_cap.add(norm_canonical)
                continue

            existing_norms.add(norm_p)
            existing_norms.add(norm_canonical)
            existing_norms.update(expand_player_aliases([canonical_name], player_catalog_lookup))
            approved.append(canonical_name)
            if slots is not None:
                slots -= 1

        # Remove excluded_star, over-cap, and numeric-cutoff-rejected entries from suggested_corrections
        pruned_norms = excluded_hits | pruned_over_cap | cutoff_rejected_hits
        existing_corrections = list(res.get("suggested_corrections") or [])
        if pruned_norms and existing_corrections:
            existing_corrections = [
                c
                for c in existing_corrections
                if normalize_str(str(c.get("correct", ""))) not in pruned_norms
            ]

        # Ensure non-catalog candidates are routed to Puzzle Review with explicit catalog guidance
        if non_catalog:
            existing_corr_norms = {
                normalize_str(str(c.get("correct", ""))) for c in existing_corrections
            }
            for nc in non_catalog:
                nc_norm = normalize_str(nc)
                if nc_norm not in existing_corr_norms:
                    existing_corrections.append(
                        {
                            "field": field_label,
                            "current": f"Missing from {scope_label} (not in all_players.json)",
                            "correct": nc,
                            "reason": (
                                f"Candidate '{nc}' confirmed for {scope_label} but absent from "
                                f"all_players.json — add canonical player_id before updating pool."
                            ),
                        }
                    )
                    existing_corr_norms.add(nc_norm)
                else:
                    for c in existing_corrections:
                        if normalize_str(str(c.get("correct", ""))) == nc_norm:
                            c["current"] = f"Missing from {scope_label} (not in all_players.json)"
                            if "all_players.json" not in str(c.get("reason", "")):
                                c["reason"] = (
                                    f"{c.get('reason', '')} "
                                    f"[Not in all_players.json — add canonical player_id before updating pool.]"
                                ).strip()

        # Route career-goal candidates absent from player_career_stats_summary.json to human review
        if career_goals_review:
            existing_corr_norms = {
                normalize_str(str(c.get("correct", ""))) for c in existing_corrections
            }
            for canon_name, raw_name, review_reason in career_goals_review:
                canon_norm = normalize_str(canon_name)
                raw_norm = normalize_str(raw_name)
                matched = False
                for c in existing_corrections:
                    c_norm = normalize_str(str(c.get("correct", "")))
                    if c_norm in (canon_norm, raw_norm):
                        c["correct"] = canon_name
                        c["current"] = (
                            f"Missing from {scope_label} (absent from player_career_stats_summary.json)"
                        )
                        if "player_career_stats_summary.json" not in str(c.get("reason", "")):
                            c["reason"] = (f"{c.get('reason', '')} [{review_reason}]").strip()
                        matched = True
                if not matched and canon_norm not in existing_corr_norms:
                    existing_corrections.append(
                        {
                            "field": field_label,
                            "current": (
                                f"Missing from {scope_label} (absent from player_career_stats_summary.json)"
                            ),
                            "correct": canon_name,
                            "reason": (
                                f"Candidate '{canon_name}' for {scope_label}: {review_reason}"
                            ),
                        }
                    )
                    existing_corr_norms.add(canon_norm)

        if existing_corrections:
            res["suggested_corrections"] = existing_corrections
        elif pruned_norms:
            res["suggested_corrections"] = []

        if non_catalog or approved or career_goals_review:
            res["confirmed_discrepancy"] = True
        elif pruned_norms and not approved and not non_catalog and not career_goals_review:
            res["confirmed_discrepancy"] = False

        return approved

    def _log_overflow_warning(gid, p_num, scope_label, res):
        overflow = int(res.get("overflow_count") or 0)
        if overflow > 0:
            verifier.log_issue(
                gid,
                p_num,
                "WARNING",
                f"Pool candidate cap ({pool_candidate_cap}) reached for {scope_label}: "
                f"{overflow} additional Model 1 candidate(s) were not cross-examined "
                f"(raise --max-pool-candidates to inspect more)",
            )

    def _log_single_model_warning(gid, p_num, scope_label, res):
        if res.get("status") == "single_model_unconfirmed":
            verifier.log_issue(
                gid,
                p_num,
                "WARNING",
                f"Single-model AI check unconfirmed for {scope_label} "
                f"(primary={res.get('primary_model')}): {res.get('notes', 'Distinct Model 2 unavailable')}",
            )

    def _log_ai_error_or_skipped_warning(gid, p_num, scope_label, res):
        status = res.get("status")
        if status in ("error", "skipped"):
            reason = res.get("reason") or res.get("notes") or "Unknown AI verification failure"
            prefix = "AI verification skipped" if status == "skipped" else "AI verification error"
            scope_part = f" for {scope_label}" if scope_label else ""
            verifier.log_issue(
                gid,
                p_num,
                "WARNING",
                f"{prefix}{scope_part}: {reason}",
            )
            print(f"  ⚠️  [{gid} #{p_num}] {prefix}{scope_part}: {reason}")
            return True
        return False

    for task, res in zip(tasks, results_by_order):
        kind = task["kind"]
        gid = task["game_id"]
        p_num = task["puzzle_num"]

        if kind == "player_chain_step":
            if (gid, p_num) not in announced_games:
                print(f"  Checking [{gid} #{p_num}] Player Chain combination teams...")
                announced_games.add((gid, p_num))
            s_num = task["step_num"]
            verifier.ai_checks.append(
                {
                    "game": gid,
                    "game_id": gid,
                    "puzzle_num": p_num,
                    "step": s_num,
                    "result": res,
                }
            )
            if _log_ai_error_or_skipped_warning(gid, p_num, f"Step {s_num}", res):
                continue
            approved_additions = _filter_pool_additions(gid, p_num, s_num, task, res)
            _log_overflow_warning(gid, p_num, f"Step {s_num}", res)
            _log_single_model_warning(gid, p_num, f"Step {s_num}", res)
            if approved_additions:
                if not dry_run and fix_mode and parse_league_mode_puzzle_id(p_num)[0] is None:
                    for add_p in approved_additions:
                        verifier.log_fix(
                            gid,
                            p_num,
                            "expand_pool",
                            f"Added verified teammate '{add_p}' to Step {s_num}",
                        )
                    pending_player_chain_updates.append((p_num, s_num, approved_additions))

        elif kind == "passport_fc_step":
            if (gid, p_num) not in announced_games:
                print(f"  Checking [{gid} #{p_num}] Passport FC club + nationality...")
                announced_games.add((gid, p_num))
            s_num = task["step_num"]
            verifier.ai_checks.append(
                {
                    "game": gid,
                    "game_id": gid,
                    "puzzle_num": p_num,
                    "step": s_num,
                    "result": res,
                }
            )
            if _log_ai_error_or_skipped_warning(gid, p_num, f"Step {s_num}", res):
                continue
            approved_additions = _filter_pool_additions(gid, p_num, s_num, task, res)
            _log_overflow_warning(gid, p_num, f"Step {s_num}", res)
            _log_single_model_warning(gid, p_num, f"Step {s_num}", res)
            if approved_additions:
                if not dry_run and fix_mode and parse_league_mode_puzzle_id(p_num)[0] is None:
                    for add_p in approved_additions:
                        verifier.log_fix(
                            gid,
                            p_num,
                            "expand_pool",
                            f"Added verified player '{add_p}' to Step {s_num}",
                        )
                    pending_passport_fc_updates.append((p_num, s_num, approved_additions))

        elif kind == "anyone_but_table":
            if (gid, p_num) not in announced_games:
                print(f"  Checking [{gid} #{p_num}] Anyone But tables for missing answers...")
                announced_games.add((gid, p_num))
            t_num = task["table_num"]
            verifier.ai_checks.append(
                {
                    "game": gid,
                    "game_id": gid,
                    "puzzle_num": p_num,
                    "table": t_num,
                    "result": res,
                }
            )
            if _log_ai_error_or_skipped_warning(gid, p_num, f"Table {t_num}", res):
                continue
            approved_additions = _filter_pool_additions(
                gid,
                p_num,
                t_num,
                task,
                res,
                excluded_star=task.get("excluded_star", ""),
                criteria_desc=task.get("criteria_desc", ""),
                stats_lookup=career_stats_lookup,
            )
            _log_overflow_warning(gid, p_num, f"Table {t_num}", res)
            _log_single_model_warning(gid, p_num, f"Table {t_num}", res)
            if approved_additions:
                if not dry_run and fix_mode and parse_league_mode_puzzle_id(p_num)[0] is None:
                    for add_p in approved_additions:
                        verifier.log_fix(
                            gid,
                            p_num,
                            "expand_pool",
                            f"Added verified player '{add_p}' to Table {t_num}",
                        )
                    pending_anyone_but_updates.append((p_num, t_num, approved_additions))

        elif kind == "this_and_that_pool":
            if (gid, p_num) not in announced_games:
                print(f"  Checking [{gid} #{p_num}] This & That pool for missing answers...")
                announced_games.add((gid, p_num))
            verifier.ai_checks.append(
                {"game": gid, "game_id": gid, "puzzle_num": p_num, "result": res}
            )
            if _log_ai_error_or_skipped_warning(gid, p_num, "This & That pool", res):
                continue
            max_tat_pool = task.get("max_pool_size")
            if max_tat_pool is None:
                max_tat_pool = max_answers_for_category(task.get("category", ""))
            approved_additions = _filter_pool_additions(
                gid, p_num, 1, task, res, max_pool_size=max_tat_pool
            )
            _log_overflow_warning(gid, p_num, "This & That pool", res)
            _log_single_model_warning(gid, p_num, "This & That pool", res)
            if approved_additions:
                if not dry_run and fix_mode and parse_league_mode_puzzle_id(p_num)[0] is None:
                    for canonical_name in approved_additions:
                        verifier.log_fix(
                            gid,
                            p_num,
                            "expand_pool",
                            f"Added verified player '{canonical_name}' to This & That pool",
                        )
                    pending_this_and_that_updates.append((p_num, approved_additions))

        else:
            print(f"  Checking [{gid} #{p_num}] with Primary Model...")
            verifier.ai_checks.append({"game_id": gid, "puzzle_num": p_num, "result": res})
            if res.get("confirmed_discrepancy"):
                verifier.log_issue(
                    gid,
                    p_num,
                    "ERROR",
                    f"AI Consensus Discrepancy confirmed by {res.get('primary_model')} & {res.get('secondary_model')}: {res.get('notes')}",
                )
            elif res.get("status") == "single_model_unconfirmed":
                verifier.log_issue(
                    gid,
                    p_num,
                    "WARNING",
                    f"Single-model AI check unconfirmed (primary={res.get('primary_model')}): {res.get('notes')}",
                )
            elif _log_ai_error_or_skipped_warning(gid, p_num, "", res):
                pass
            else:
                status_note = res.get("notes", "Confirmed factual")
                print(f"  ✓ [{gid} #{p_num}] Verified by AI: {status_note}")

    # Flush batched CSV pool updates once per modified file
    if not dry_run and fix_mode:
        if pending_player_chain_updates:
            update_player_chain_pools(pending_player_chain_updates, catalog=player_catalog_lookup)
        if pending_passport_fc_updates:
            update_passport_fc_pools(pending_passport_fc_updates, catalog=player_catalog_lookup)
        if pending_anyone_but_updates:
            update_anyone_but_pools(pending_anyone_but_updates, catalog=player_catalog_lookup)
        if pending_this_and_that_updates:
            update_this_and_that_pools(
                pending_this_and_that_updates, catalog_lookup=player_catalog_lookup
            )

    return results_by_order


GAME_CSV_SCHEMAS = {
    "top_transfers": {
        "csv_resolver": lambda pnum: (
            "daily_nationality_transfer_games.csv"
            if int(pnum) % 2 == 0
            else "daily_transfer_games.csv"
        ),
        "fields": {
            "player_name",
            "from_club_name",
            "to_club_name",
            "transfer_fee",
            "transfer_date",
            "selected_club",
            "selected_nationality",
            "nationality_name",
        },
        "pool_fields": {},
    },
    "transfer_destination": {
        "csv_resolver": lambda _pnum: "daily_destination_games.csv",
        "fields": {
            "player_name",
            "from_club_name",
            "to_club_name",
            "transfer_fee",
            "transfer_date",
            "transfer_date_str",
            "transfer_season",
            "transfer_type",
            "country_of_citizenship",
            "position",
            "accepted_clubs",
        },
        "pool_fields": {},
    },
    "top_scorers": {
        "csv_resolver": lambda _pnum: "daily_scorers_games.csv",
        "fields": {
            "selected_target",
            "player_name",
            "club_name",
            "goals",
            "appearances",
            "nationality",
        },
        "pool_fields": {},
    },
    "club_connect": {
        "csv_resolver": lambda _pnum: "daily_transfer_games.csv",
        "fields": {
            "selected_club",
            "player_name",
            "from_club_name",
            "transfer_fee",
            "transfer_date",
            "accepted_clubs",
        },
        "pool_fields": {},
    },
    "player_chain": {
        "csv_resolver": lambda _pnum: "daily_player_chain_games.csv",
        "fields": {
            "target_player",
            "target_nationality",
            "target_position",
            "new_constraint",
            "club",
            "active_constraints",
            "active_clubs",
            "valid_players",
        },
        "pool_fields": {"valid_players": None},
    },
    "passport_fc": {
        "csv_resolver": lambda _pnum: "daily_passport_fc_games.csv",
        "fields": {"club", "difficulty", "nationality", "sample_players", "valid_players"},
        "pool_fields": {"valid_players": "pool_size", "sample_players": None},
    },
    "played_with": {
        "csv_resolver": lambda _pnum: "daily_played_with_games.csv",
        "fields": {
            "mystery_player",
            "mystery_nationality",
            "mystery_position",
            "teammate_name",
            "teammate_nationality",
            "shared_clubs",
            "appearances_together",
        },
        "pool_fields": {"shared_clubs": None},
    },
    "this_and_that": {
        "csv_resolver": lambda _pnum: "daily_this_and_that_games.csv",
        "fields": {
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "answer_names",
        },
        "pool_fields": {"answer_names": "total_answers"},
    },
    "anyone_but": {
        "csv_resolver": lambda _pnum: "daily_anyone_but_games.csv",
        "fields": {"excluded_player", "table_label", "answers"},
        "pool_fields": {"answers": "answer_count"},
    },
    "linem_up": {
        "csv_resolver": lambda _pnum: "daily_linem_up_games.csv",
        "fields": {
            "clash_name",
            "competition_name",
            "season",
            "round",
            "date",
            "stadium",
            "referee",
            "home_club_name",
            "away_club_name",
            "home_hidden_players",
            "away_hidden_players",
            "home_lineup",
            "away_lineup",
        },
        "pool_fields": {"home_hidden_players": None, "away_hidden_players": None},
    },
    "teammates": {
        "csv_resolver": lambda _pnum: "daily_teammates_games.csv",
        "fields": {
            "player_id",
            "name",
            "nationality",
            "position",
            "peak_value_eur",
            "image_url",
            "teammates",
        },
        "pool_fields": {},
    },
    "more_or_less": {
        "csv_resolver": lambda _pnum: "data/player_career_stats_summary.json",
        "storage_type": "json",
        "fields": {
            "name",
            "nationality",
            "position",
            "peak_market_value",
            "club.appearances",
            "club.goals",
            "club.assists",
            "club.distinct_clubs_count",
            "international.caps",
            "international.goals",
            "international.world_cup_goals",
            "international.euro_goals",
            "international.copa_america_goals",
            "overall.total_appearances",
            "overall.total_goals",
            "overall.total_assists",
            "overall.total_ga",
            "overall.goals_per_game",
            "overall.mins_per_ga",
        },
        "pool_fields": {},
    },
    "footy_grid": {
        "csv_resolver": lambda _pnum: "daily_footy_grid_games.csv",
        "key_col": "game_day",
        "fields": {
            "rows_json",
            "cols_json",
            "cells_json",
        },
        "pool_fields": {},
    },
}


def _atomic_write_bytes(file_path, content_bytes):
    """Atomically writes raw bytes (used for rollback on failed re-validation)."""
    abs_path = os.path.abspath(file_path)
    parent_dir = os.path.dirname(abs_path) or "."
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_rollback_", suffix=".csv", dir=parent_dir)
    try:
        with os.fdopen(fd, "wb") as tmp_f:
            tmp_f.write(content_bytes)
            tmp_f.flush()
            os.fsync(tmp_f.fileno())
        os.replace(tmp_path, abs_path)
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        raise


def get_admin_api_token():
    """Returns the ADMIN_API_TOKEN secret from environment variables, or empty string if unset."""
    return os.environ.get("ADMIN_API_TOKEN", "").strip()


def _post_sheets_mark_applied(action_type, payload_fields, applied_date=None):
    """Posts a mark-applied payload to the Google Sheets webhook with admin authentication."""
    admin_token = get_admin_api_token()
    if not admin_token:
        print(f"  [Google Sheets] Warning: ADMIN_API_TOKEN not set; skipping {action_type}.")
        return False
    iso_ts = applied_date or (
        datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    )
    payload = {
        "type": action_type,
        "adminToken": admin_token,
        **payload_fields,
        "appliedDate": iso_ts,
    }
    try:
        post_gas_json(
            FEEDBACK_WEBHOOK_URL,
            payload,
            expected_statuses=("success",),
            timeout=15,
            headers={"User-Agent": "Mozilla/5.0"},
            max_retries=3,
            initial_backoff_seconds=1.0,
            max_backoff_seconds=8.0,
            max_total_backoff_seconds=15.0,
            context_label=action_type,
        )
        return True
    except GasHttpError as err:
        print(f"  [Google Sheets] Warning: {action_type} failed: {err}")
        return False
    except Exception as err:
        print(f"  [Google Sheets] Warning: {action_type} failed: {err}")
        return False


def mark_review_applied(row_index, game_id, puzzle_num, applied_date=None, *, puzzle_id=None):
    """Calls Google Apps Script mark_review_applied endpoint to write Applied Date (col J)."""
    payload_fields = {"rowIndex": row_index, "gameId": game_id}
    pid_str = ""
    if puzzle_id is not None and str(puzzle_id).strip():
        pid_str = str(puzzle_id).strip()
    elif puzzle_num is not None and str(puzzle_num).strip():
        pid_str = str(puzzle_num).strip()
    if puzzle_num is not None:
        payload_fields["puzzleNum"] = puzzle_num
    if pid_str:
        payload_fields["puzzleId"] = pid_str
    return _post_sheets_mark_applied(
        "mark_review_applied",
        payload_fields,
        applied_date,
    )


_REVIEW_PLAYER_ID_MAP = None


def _resolve_catalog_player_id(player_name):
    """Resolves a player display name or alias to its canonical player_id from all_players.json."""
    global _REVIEW_PLAYER_ID_MAP
    if _REVIEW_PLAYER_ID_MAP is None:
        id_map = {}
        try:
            repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            catalog_path = os.path.join(repo_root, "all_players.json")
            if not os.path.exists(catalog_path):
                catalog_path = "all_players.json"
            if os.path.exists(catalog_path):
                with open(catalog_path, encoding="utf-8") as cf:
                    players = json.load(cf)
                for p in players:
                    name = p.get("Name")
                    pid = p.get("player_id")
                    if not name or pid is None or str(pid).strip() == "":
                        continue
                    mv = p.get("MarketValue") or p.get("market_value") or 0
                    try:
                        mv_val = float(mv)
                    except (TypeError, ValueError):
                        mv_val = 0.0

                    # Index primary Name with higher priority (1) than Aliases (0)
                    key = normalize_str(str(name))
                    if key:
                        prev = id_map.get(key)
                        score = (1, mv_val)
                        if prev is None or score > prev[1]:
                            id_map[key] = (pid, score)

                    aliases = p.get("Aliases") or []
                    if isinstance(aliases, list):
                        for alias in aliases:
                            if not alias or not isinstance(alias, str):
                                continue
                            alias_key = normalize_str(alias)
                            if not alias_key:
                                continue
                            prev = id_map.get(alias_key)
                            score = (0, mv_val)
                            if prev is None or score > prev[1]:
                                id_map[alias_key] = (pid, score)
        except Exception:
            pass
        _REVIEW_PLAYER_ID_MAP = {k: v[0] for k, v in id_map.items()}
    return _REVIEW_PLAYER_ID_MAP.get(normalize_str(str(player_name)))


def _resolve_override_player_id(item, player_name):
    """Returns canonical player_id from an override item or falls back to catalog lookup."""
    raw_pid = item.get("player_id")
    if raw_pid is not None:
        raw_str = str(raw_pid).strip()
        if raw_str and raw_str != "0":
            return int(raw_str) if raw_str.isdigit() else raw_str
    return _resolve_catalog_player_id(player_name)


def _resolve_catalog_player_record(player_id):
    """Returns the canonical all_players.json record for player_id, or None if unavailable."""
    if player_id is None or str(player_id).strip() == "":
        return None
    norm_pid = normalize_entity_id(player_id)
    if norm_pid is None:
        return None
    try:
        catalog_path = "all_players.json"
        if not os.path.exists(catalog_path):
            repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            catalog_path = os.path.join(repo_root, "all_players.json")
        if not os.path.exists(catalog_path):
            return None
        players_by_id = load_cached_verifier_player_indexes(os.path.realpath(catalog_path)).get(
            "players_by_id", {}
        )
        return players_by_id.get(str(norm_pid))
    except Exception:
        return None


def _canonicalize_override_player(item, raw_player_name):
    """Resolves (canonical_name, resolved_pid) for a player override using all_players.json.

    Falls back to the raw sheet name only when no matching catalog record exists.
    """
    resolved_pid = _resolve_override_player_id(item, raw_player_name)
    canonical_name = str(raw_player_name or "").strip()
    if resolved_pid is not None:
        cat_rec = _resolve_catalog_player_record(resolved_pid)
        if isinstance(cat_rec, dict):
            cat_name = str(cat_rec.get("Name") or "").strip()
            if cat_name:
                canonical_name = cat_name
    return canonical_name, resolved_pid


def _row_matches_override_player(row, norm_incoming_pid, norm_names):
    """Returns True if an existing CSV row represents the same player as an incoming override.

    Compares normalized player_id when both existing and incoming entries have valid IDs so
    distinct-ID homonyms are not collapsed; falls back to normalized name only when either
    side lacks a valid player_id.
    """
    existing_pid = normalize_entity_id(row.get("player_id"))
    if existing_pid is not None and norm_incoming_pid is not None:
        return str(existing_pid) == str(norm_incoming_pid)
    return normalize_str(str(row.get("player_name", ""))) in norm_names


def _sync_pool_player_ids(
    row, fieldnames, id_col, old_names, new_names, extra_name_to_id=None, explicit_ids=None
):
    """Keeps a CSV pool ID column (e.g. valid_player_ids) 1:1 aligned with updated names."""
    if not id_col or id_col not in fieldnames:
        return
    try:
        existing_ids = json.loads(row.get(id_col, "[]") or "[]")
        if not isinstance(existing_ids, list):
            existing_ids = []
    except Exception:
        existing_ids = []

    name_to_id = {}
    for idx, old_name in enumerate(old_names or []):
        if idx < len(existing_ids) and existing_ids[idx] not in (None, ""):
            name_to_id.setdefault(normalize_str(str(old_name)), existing_ids[idx])
    if isinstance(extra_name_to_id, dict):
        for norm_k, pid_v in extra_name_to_id.items():
            if norm_k and pid_v not in (None, ""):
                name_to_id.setdefault(norm_k, pid_v)

    synced_ids = []
    for name in new_names:
        norm_name = normalize_str(str(name))
        pid = name_to_id.get(norm_name)
        if pid is None and explicit_ids:
            pid = explicit_ids.get(norm_name)
        if pid is None:
            pid = _resolve_catalog_player_id(name)
        synced_ids.append(pid)
    row[id_col] = json.dumps(synced_ids, ensure_ascii=False)


def _sync_this_and_that_answer_details(
    row, fieldnames, new_names, new_ids=None, catalog_lookup=None
):
    """Keeps This & That answer_details 1:1 aligned with answer_names and valid_player_ids."""
    if "answer_details" not in fieldnames:
        return
    try:
        existing_details = json.loads(row.get("answer_details", "[]") or "[]")
        if not isinstance(existing_details, list):
            existing_details = []
    except Exception:
        existing_details = []

    existing_by_id = {}
    existing_by_name = {}
    for detail in existing_details:
        if not isinstance(detail, dict):
            continue
        d_pid = normalize_entity_id(detail.get("player_id"))
        if d_pid is not None:
            existing_by_id.setdefault(str(d_pid), detail)
        d_name_norm = normalize_str(str(detail.get("name") or ""))
        if d_name_norm:
            existing_by_name.setdefault(d_name_norm, detail)

    lookup = catalog_lookup if catalog_lookup is not None else build_player_catalog_lookup(None)
    synced_details = []
    for idx, raw_name in enumerate(new_names):
        name = str(raw_name)
        name_norm = normalize_str(name)
        raw_pid = new_ids[idx] if (new_ids and idx < len(new_ids)) else None
        norm_pid = normalize_entity_id(raw_pid)

        matched = None
        if norm_pid is not None:
            matched = existing_by_id.get(str(norm_pid))
        if matched is None and name_norm:
            matched = existing_by_name.get(name_norm)

        if matched is not None:
            detail = dict(matched)
            detail["name"] = name
            if raw_pid not in (None, "") and detail.get("player_id") in (None, ""):
                detail["player_id"] = raw_pid
            synced_details.append(detail)
            continue

        rec = lookup.get(name_norm) if isinstance(lookup, dict) and name_norm else None
        p_entry = rec if isinstance(rec, dict) else {}
        raw_nat = str(p_entry.get("Nationality") or "").strip()
        detail = {
            "name": name,
            "nationality": normalize_nationality(raw_nat) if raw_nat else "",
            "position": p_entry.get("Position", ""),
            "market_value": p_entry.get("MarketValue", 0),
            "detail_a": row.get("statement_a", ""),
            "detail_b": row.get("statement_b", ""),
            "detail_a_es": row.get("statement_a_es", ""),
            "detail_b_es": row.get("statement_b_es", ""),
        }
        resolved_pid = raw_pid if raw_pid not in (None, "") else p_entry.get("player_id")
        if resolved_pid not in (None, ""):
            detail["player_id"] = resolved_pid
        synced_details.append(detail)

    row["answer_details"] = json.dumps(synced_details, ensure_ascii=False)


def _dedupe_pool_entries_with_ids(row, fieldnames, id_col, existing_names, add_name, add_pid):
    """
    (player_id, normalized_name)-aware pool deduplication for VAR overrides.
    Preserves existing distinct-ID homonyms and appends `add_name` when its resolved
    player_id is absent from existing IDs (falling back to normalized-name dedupe when
    no ID column exists or no ID can be resolved).
    Returns (deduped_names, deduped_ids_or_None).
    """
    id_col_present = bool(id_col and id_col in fieldnames)
    existing_ids = []
    if id_col_present:
        try:
            parsed_ids = json.loads(row.get(id_col, "[]") or "[]")
            if isinstance(parsed_ids, list):
                existing_ids = parsed_ids
        except Exception:
            existing_ids = []

    seen_keys = set()
    seen_norms = set()
    deduped_names = []
    deduped_ids = []

    def _clean_name(raw):
        text = INVISIBLE_UNICODE_RE.sub("", str(raw or "")).strip()
        return text

    for idx, raw_name in enumerate(existing_names or []):
        clean = _clean_name(raw_name)
        if not clean:
            continue
        norm_name = normalize_str(clean)
        if not norm_name:
            continue
        pid = None
        if id_col_present:
            raw_id = existing_ids[idx] if idx < len(existing_ids) else None
            pid = normalize_entity_id(raw_id)
            if pid is None:
                pid = normalize_entity_id(_resolve_catalog_player_id(clean))
        key = ("id", str(pid)) if (id_col_present and pid is not None) else ("name", norm_name)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        seen_norms.add(norm_name)
        deduped_names.append(clean)
        if id_col_present:
            deduped_ids.append(pid)

    clean_add = _clean_name(add_name)
    norm_add = normalize_str(clean_add) if clean_add else ""
    if clean_add and norm_add:
        norm_add_pid = normalize_entity_id(add_pid) if id_col_present else None
        if id_col_present and norm_add_pid is not None:
            add_key = ("id", str(norm_add_pid))
            if add_key not in seen_keys:
                seen_keys.add(add_key)
                seen_norms.add(norm_add)
                deduped_names.append(clean_add)
                deduped_ids.append(norm_add_pid)
        else:
            if norm_add not in seen_norms:
                seen_keys.add(("name", norm_add))
                seen_norms.add(norm_add)
                deduped_names.append(clean_add)
                if id_col_present:
                    deduped_ids.append(None)

    return deduped_names, (deduped_ids if id_col_present else None)


def _canonicalize_override_club(raw_club, fallback="Unknown"):
    """Canonicalizes an override club string via _resolve_verified_club_name, defaulting to fallback when absent."""
    cleaned = str(raw_club or "").strip()
    if not cleaned:
        return fallback
    resolved = _resolve_verified_club_name(cleaned)
    return resolved or cleaned


_POOL_FIELD_TO_ID_COL = {
    ("this_and_that", "answer_names"): "valid_player_ids",
    ("player_chain", "valid_players"): "valid_player_ids",
    ("passport_fc", "valid_players"): "valid_player_ids",
    ("anyone_but", "answers"): "answer_player_ids",
}

DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH = os.path.join(
    PROJECT_ROOT, "data", "approved_override_ledger.json"
)
APPROVED_OVERRIDE_LEDGER_PATH = DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH


def _normalize_override_ledger_name(player_name):
    from scripts.alias_utils import normalize_search_text

    return normalize_search_text(str(player_name or ""))


def _resolve_override_ledger_path(csv_path=None, ledger_path=None):
    if ledger_path is not None:
        return ledger_path
    if APPROVED_OVERRIDE_LEDGER_PATH != DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH:
        return APPROVED_OVERRIDE_LEDGER_PATH
    if csv_path is not None:
        csv_dir = os.path.dirname(os.path.abspath(csv_path))
        if csv_dir != os.path.abspath(PROJECT_ROOT):
            return os.path.join(csv_dir, "approved_override_ledger.json")
    return APPROVED_OVERRIDE_LEDGER_PATH


def load_approved_override_ledger(ledger_path=None):
    path = _resolve_override_ledger_path(ledger_path=ledger_path)
    if not path or not os.path.exists(path):
        return {"version": 1, "entries": []}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("entries"), list):
            return {"version": int(data.get("version") or 1), "entries": list(data["entries"])}
    except Exception:
        pass
    return {"version": 1, "entries": []}


_LEAGUE_PUZZLE_ID_RE = re.compile(r"^league:([a-z0-9-]+):(.+)$")


def parse_league_mode_puzzle_id(puzzle_id):
    """Parse namespaced 'league:<slug>:<raw_id>' -> (slug, raw_id), or (None, None)."""
    raw = str(puzzle_id or "").strip()
    m = _LEAGUE_PUZZLE_ID_RE.match(raw)
    if not m:
        return None, None
    slug = m.group(1).strip()
    raw_id = m.group(2).strip()
    if not slug or not raw_id:
        return None, None
    return slug, raw_id


def load_approved_override_index(ledger_path=None):
    ledger = load_approved_override_ledger(ledger_path=ledger_path)
    index = set()
    for entry in ledger.get("entries", []):
        if not isinstance(entry, dict):
            continue
        gid = str(entry.get("gameId") or "").strip()
        target_slot = str(entry.get("target_slot") or "").strip()
        raw_norm = entry.get("normalized_player_name") or entry.get("player_name") or ""
        norm_name = _normalize_override_ledger_name(raw_norm)
        raw_canon = entry.get("normalized_canonical_name") or entry.get("canonical_name") or ""
        norm_canon = _normalize_override_ledger_name(raw_canon)
        raw_pid = str(entry.get("puzzleId") or "").strip()
        slug, _ = parse_league_mode_puzzle_id(raw_pid)
        if slug is not None:
            if gid and target_slot:
                if norm_name:
                    index.add((gid, raw_pid, target_slot, norm_name))
                if norm_canon:
                    index.add((gid, raw_pid, target_slot, norm_canon))
            continue
        try:
            pnum = int(entry.get("puzzleNum"))
        except (TypeError, ValueError):
            continue
        if gid and pnum > 0 and target_slot:
            if norm_name:
                index.add((gid, pnum, target_slot, norm_name))
            if norm_canon:
                index.add((gid, pnum, target_slot, norm_canon))
    return index


def _override_ledger_entry_key(entry):
    gid = str(entry.get("gameId") or "").strip()
    target_slot = str(entry.get("target_slot") or "").strip()
    norm_name = _normalize_override_ledger_name(
        entry.get("normalized_player_name") or entry.get("player_name") or ""
    )
    raw_pid = str(entry.get("puzzleId") or "").strip()
    slug, _ = parse_league_mode_puzzle_id(raw_pid)
    if slug is not None:
        return (gid, raw_pid, target_slot, norm_name)
    return (gid, int(entry.get("puzzleNum")), target_slot, norm_name)


def _override_ledger_sort_key(entry):
    gid = str(entry.get("gameId") or "")
    raw_pid = str(entry.get("puzzleId") or "").strip()
    slug, _ = parse_league_mode_puzzle_id(raw_pid)
    if slug is not None:
        return (
            gid,
            1,
            0,
            raw_pid,
            str(entry.get("target_slot") or ""),
            str(entry.get("normalized_player_name") or ""),
        )
    try:
        pnum = int(entry.get("puzzleNum") or 0)
    except (TypeError, ValueError):
        pnum = 0
    return (
        gid,
        0,
        pnum,
        raw_pid,
        str(entry.get("target_slot") or ""),
        str(entry.get("normalized_player_name") or ""),
    )


def record_approved_override_ledger_entries(new_entries, ledger_path=None):
    """Upsert approved override entries into the Git-tracked JSON ledger atomically.

    Returns (changed: bool, original_bytes: bytes | None).
    """
    path = _resolve_override_ledger_path(ledger_path=ledger_path)
    original_bytes = None
    if os.path.exists(path):
        with open(path, "rb") as orig_f:
            original_bytes = orig_f.read()

    ledger = load_approved_override_ledger(ledger_path=path)
    entries = list(ledger.get("entries", []))
    by_key = {}
    for idx, existing in enumerate(entries):
        if not isinstance(existing, dict):
            continue
        try:
            by_key[_override_ledger_entry_key(existing)] = idx
        except (TypeError, ValueError):
            continue

    changed = False
    for entry in new_entries:
        key = _override_ledger_entry_key(entry)
        if key in by_key:
            existing = entries[by_key[key]]
            # Preserve existing entry unless new metadata (e.g. rowIndex or player_id) is missing
            updated = dict(existing)
            if entry.get("rowIndex") is not None and updated.get("rowIndex") is None:
                updated["rowIndex"] = entry["rowIndex"]
            if entry.get("player_id") and not updated.get("player_id"):
                updated["player_id"] = entry["player_id"]
            if entry.get("canonical_name") and not updated.get("canonical_name"):
                updated["canonical_name"] = entry["canonical_name"]
                updated["normalized_canonical_name"] = entry.get(
                    "normalized_canonical_name"
                ) or _normalize_override_ledger_name(entry["canonical_name"])
            if entry.get("override_data") and not updated.get("override_data"):
                updated["override_data"] = entry["override_data"]
            if updated != existing:
                entries[by_key[key]] = updated
                changed = True
        else:
            entries.append(entry)
            by_key[key] = len(entries) - 1
            changed = True

    if not changed:
        return False, original_bytes

    entries.sort(key=_override_ledger_sort_key)
    payload = {"version": 1, "entries": entries}
    parent_dir = os.path.dirname(os.path.abspath(path))
    if parent_dir and not os.path.exists(parent_dir):
        os.makedirs(parent_dir, exist_ok=True)
    _atomic_write_bytes(
        path,
        (json.dumps(payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8"),
    )
    return True, original_bytes


def extract_applied_manifest_from_merge(ledger_path=None, base_ledger_json=None, pr_body=""):
    """Build a deduplicated applied-override manifest from the committed ledger delta
    and validated PR body manifest. Raises ValueError if no valid entries are found."""
    combined = []
    seen = set()

    def _add_candidate(raw_entry):
        if not isinstance(raw_entry, dict):
            return
        row_index = raw_entry.get("rowIndex")
        gid = str(raw_entry.get("gameId") or "").strip()
        if row_index is None or not gid:
            return
        try:
            row_index_int = int(row_index)
        except (TypeError, ValueError):
            return
        if row_index_int <= 0:
            return
        pnum = raw_entry.get("puzzleNum")
        puzzle_id = str(raw_entry.get("puzzleId") or pnum or "").strip()
        player_name = str(raw_entry.get("player_name") or "").strip()
        dedup_key = (row_index_int, gid, puzzle_id)
        if dedup_key in seen:
            return
        seen.add(dedup_key)
        item = {
            "rowIndex": row_index_int,
            "gameId": gid,
            "puzzleId": puzzle_id,
            "player_name": player_name,
        }
        if pnum is not None:
            try:
                item["puzzleNum"] = int(pnum)
            except (TypeError, ValueError):
                pass
        combined.append(item)

    # 1. Committed ledger delta (HEAD vs base commit)
    base_keys = set()
    if base_ledger_json:
        try:
            base_data = json.loads(base_ledger_json)
            if isinstance(base_data, dict) and isinstance(base_data.get("entries"), list):
                for entry in base_data["entries"]:
                    if isinstance(entry, dict):
                        try:
                            base_keys.add(_override_ledger_entry_key(entry))
                        except (TypeError, ValueError):
                            pass
        except Exception:
            pass

    head_ledger = load_approved_override_ledger(ledger_path=ledger_path)
    for entry in head_ledger.get("entries", []):
        if not isinstance(entry, dict):
            continue
        try:
            key = _override_ledger_entry_key(entry)
        except (TypeError, ValueError):
            continue
        if key not in base_keys:
            _add_candidate(entry)

    # 2. Validated PR body manifest
    if pr_body:
        match = re.search(
            r"<!--\s*OVERRIDE_SYNC_MANIFEST_START\s*(.*?)\s*OVERRIDE_SYNC_MANIFEST_END\s*-->",
            pr_body,
            re.DOTALL,
        )
        if match:
            try:
                parsed = json.loads(match.group(1))
                if isinstance(parsed, list):
                    for entry in parsed:
                        _add_candidate(entry)
            except Exception as err:
                raise ValueError(f"Invalid JSON in PR body OVERRIDE_SYNC_MANIFEST: {err}") from err

    if not combined:
        raise ValueError(
            "No applied override manifest entries found in committed ledger delta or PR body."
        )
    return combined


_SCOPED_REVIEW_FIELD_RE = re.compile(
    r"^(?P<base>[A-Za-z0-9_.]+)\s*\(\s*"
    r"(?:(?P<scope_kind>Table|Step)\s+(?P<scope_num>\d+)"
    r"|Player\s*:\s*(?P<player_name>[^()]+?))\s*\)$",
    re.IGNORECASE,
)

_CSV_PLAYER_SCOPE_COLUMNS = (
    "player_name",
    "teammate_name",
    "name",
    "target_player",
    "excluded_player",
)


def _parse_scoped_review_field(raw_field):
    """
    Parses scoped review field labels, e.g.:
    - 'answers (Table 2)' -> ('answers', None, 2, None)
    - 'valid_players (Step 3)' -> ('valid_players', 3, None, None)
    - 'goals (Player: Duván Zapata)' -> ('goals', None, None, 'Duván Zapata')
    - 'answer_names' -> ('answer_names', None, None, None)
    """
    cleaned = str(raw_field or "").strip()
    m = _SCOPED_REVIEW_FIELD_RE.match(cleaned)
    if not m:
        return cleaned, None, None, None
    base_field = m.group("base").strip()
    raw_player = m.group("player_name")
    if raw_player is not None:
        player_name = raw_player.strip()
        if not player_name:
            return cleaned, None, None, None
        return base_field, None, None, player_name
    scope_kind = m.group("scope_kind").strip().lower()
    scope_num = int(m.group("scope_num"))
    if scope_kind == "step":
        return base_field, scope_num, None, None
    return base_field, None, scope_num, None


def validate_flagged_review_item(game_id, puzzle_num, corr, default_reason=""):
    """
    Validates a single AI suggested_correction before queuing to 'Puzzle Review'.
    Returns (validated_item_or_None, skip_reason_or_None).
    """
    gid = str(game_id or "").strip()
    schema = GAME_CSV_SCHEMAS.get(gid)
    if not schema:
        return None, "invalid_game_id"
    if not isinstance(corr, dict):
        return None, "invalid_payload"

    raw_field = "" if corr.get("field") is None else str(corr.get("field")).strip()
    if not raw_field:
        return None, "missing_field"

    base_field, parsed_step, parsed_table, _parsed_player = _parse_scoped_review_field(raw_field)
    if (parsed_step is not None and parsed_step <= 0) or (
        parsed_table is not None and parsed_table <= 0
    ):
        return None, "invalid_scope"
    if base_field not in schema["fields"]:
        return None, "invalid_field"

    current_val = "" if corr.get("current") is None else str(corr.get("current")).strip()
    correct_val = "" if corr.get("correct") is None else str(corr.get("correct")).strip()
    if not correct_val:
        return None, "empty_correct"
    if normalize_str(current_val) == normalize_str(correct_val):
        return None, "noop"

    reason_raw = corr.get("reason")
    reason_val = (
        str(reason_raw).strip()
        if reason_raw is not None and str(reason_raw).strip()
        else str(default_reason or "").strip()
    )
    return (
        {
            "game_id": gid,
            "puzzle_num": puzzle_num,
            "field": raw_field,
            "current": current_val,
            "correct": correct_val,
            "reason": reason_val,
        },
        None,
    )


def build_validated_flagged_reviews(ai_checks):
    """
    Builds validated 'Puzzle Review' rows from Tier 2 AI check results.
    Drops invalid fields, no-ops, empty corrections, and non-actionable placeholders,
    returning (flagged_reviews, skipped_counts).
    """
    flagged_reviews = []
    skipped_counts = {}
    for check in ai_checks or []:
        res = check.get("result") or {}
        is_confirmed = bool(res.get("confirmed_discrepancy"))
        is_unconfirmed_single = res.get("status") == "single_model_unconfirmed"
        if not is_confirmed and not is_unconfirmed_single:
            continue
        gid = check.get("game_id", "")
        pnum = check.get("puzzle_num", 0)
        corrections = res.get("suggested_corrections") or []
        if not corrections:
            skipped_counts["no_structured_correction"] = (
                skipped_counts.get("no_structured_correction", 0) + 1
            )
            continue
        default_reason = res.get("notes", "")
        for corr in corrections:
            validated, skip_reason = validate_flagged_review_item(
                gid, pnum, corr, default_reason=default_reason
            )
            if validated is not None:
                if is_unconfirmed_single and not str(validated.get("reason") or "").startswith(
                    "[UNCONFIRMED 1/2 MODELS]"
                ):
                    existing_reason = str(validated.get("reason") or "").strip()
                    validated["reason"] = (
                        f"[UNCONFIRMED 1/2 MODELS] {existing_reason}".strip()
                        if existing_reason
                        else "[UNCONFIRMED 1/2 MODELS]"
                    )
                flagged_reviews.append(validated)
            elif skip_reason:
                skipped_counts[skip_reason] = skipped_counts.get(skip_reason, 0) + 1
    return flagged_reviews, skipped_counts


def _get_dot_path_value(obj, dot_path):
    """Reads a dot-separated path from a nested dict. Returns (found: bool, value)."""
    cur = obj
    for part in str(dot_path).split("."):
        if not isinstance(cur, dict) or part not in cur:
            return False, None
        cur = cur[part]
    return True, cur


def _set_dot_path_value(obj, dot_path, value):
    """Sets a dot-separated path in a nested dict, creating intermediate dicts if needed."""
    parts = str(dot_path).split(".")
    cur = obj
    for part in parts[:-1]:
        if part not in cur or not isinstance(cur[part], dict):
            cur[part] = {}
        cur = cur[part]
    cur[parts[-1]] = value


def _coerce_more_or_less_value(field, existing_val, raw_corr):
    """Coerces a replacement string to match the JSON type of a more_or_less dot-path field."""
    corr_str = str(raw_corr).strip()
    numeric_float_fields = {
        "peak_market_value",
        "overall.goals_per_game",
        "overall.mins_per_ga",
    }
    numeric_int_fields = {
        "club.appearances",
        "club.goals",
        "club.assists",
        "club.distinct_clubs_count",
        "international.caps",
        "international.goals",
        "international.world_cup_goals",
        "international.euro_goals",
        "international.copa_america_goals",
        "overall.total_appearances",
        "overall.total_goals",
        "overall.total_assists",
        "overall.total_ga",
    }
    cleaned_num = corr_str.replace(",", "").replace("€", "").strip()
    if isinstance(existing_val, bool):
        return True, corr_str
    if isinstance(existing_val, int) or field in numeric_int_fields:
        try:
            fval = float(cleaned_num)
            if not fval.is_integer():
                return False, f"Expected integer value for '{field}', got '{corr_str}'"
            return True, int(fval)
        except (TypeError, ValueError):
            return False, f"Invalid integer value '{corr_str}' for '{field}'"
    if isinstance(existing_val, float) or field in numeric_float_fields:
        try:
            return True, float(cleaned_num)
        except (TypeError, ValueError):
            return False, f"Invalid numeric value '{corr_str}' for '{field}'"
    return True, corr_str


def _more_or_less_values_equal(existing_val, raw_str):
    """Compares a JSON stat/string value with a review string representation."""
    if raw_str is None:
        return False
    s = str(raw_str).strip()
    if isinstance(existing_val, (int, float)) and not isinstance(existing_val, bool):
        cleaned = s.replace(",", "").replace("€", "").strip()
        try:
            return float(existing_val) == float(cleaned)
        except (TypeError, ValueError):
            return False
    return str(existing_val).strip().lower() == s.lower() or normalize_str(
        str(existing_val)
    ) == normalize_str(s)


def _apply_more_or_less_review_to_json(item, schema, games_by_id=None, recompile=True):
    """
    Applies an approved 'more_or_less' review item atomically to
    data/player_career_stats_summary.json, validates with audit_more_or_less,
    and rolls back atomically on any ERROR severity issue.
    """
    raw_pnum = item.get("puzzleNum")
    try:
        pnum = int(raw_pnum)
        if pnum <= 0:
            return False, f"Invalid puzzleNum '{raw_pnum}'"
    except (TypeError, ValueError):
        return False, f"Invalid puzzleNum '{raw_pnum}'"

    raw_field = (item.get("field") or "").strip()
    field, parsed_step, parsed_table, parsed_player = _parse_scoped_review_field(raw_field)
    if (parsed_step is not None and parsed_step <= 0) or (
        parsed_table is not None and parsed_table <= 0
    ):
        return False, f"Invalid scope number in field '{raw_field}' for game 'more_or_less'"
    if field not in schema["fields"]:
        return False, f"Unknown field '{raw_field}' for game 'more_or_less'"

    curr = "" if item.get("current") is None else str(item.get("current")).strip()
    corr = "" if item.get("correct") is None else str(item.get("correct")).strip()
    if not corr:
        return False, f"Empty replacement value for [more_or_less #{pnum}] {field}"

    json_path = schema["csv_resolver"](pnum)
    if not os.path.exists(json_path):
        return False, f"Backing JSON '{json_path}' does not exist"

    with open(json_path, "rb") as orig_f:
        original_bytes = orig_f.read()

    try:
        payload = json.loads(original_bytes.decode("utf-8"))
    except Exception as exc:
        return False, f"Malformed JSON in '{json_path}': {exc}"

    profiles = payload.get("profiles") if isinstance(payload, dict) else None
    if not isinstance(profiles, dict):
        return False, f"Missing 'profiles' object in '{json_path}'"

    import more_or_less_generator as mol_gen

    target_pid_key = None
    explicit_pid = item.get("playerId")
    if explicit_pid is None:
        explicit_pid = item.get("player_id")
    if explicit_pid is not None and str(explicit_pid).strip():
        pid_str = str(explicit_pid).strip()
        if pid_str not in profiles:
            return False, f"player_id '{pid_str}' not found in '{json_path}'"
        target_pid_key = pid_str
    else:
        try:
            puzzle = mol_gen.generate_more_or_less_puzzle(pnum, stats_path=json_path)
            chain = puzzle.get("chain") or []
        except Exception as exc:
            return False, f"Failed to generate more_or_less puzzle #{pnum}: {exc}"

        explicit_name = str(item.get("playerName") or item.get("player_name") or "").strip()
        if parsed_player is not None:
            if explicit_name and normalize_str(explicit_name) != normalize_str(parsed_player):
                return (
                    False,
                    f"Conflicting player scope in field '{raw_field}' vs player_name='{explicit_name}'",
                )
            explicit_name = parsed_player
        curr_val_str = curr
        curr_name_hint = ""
        if ":" in curr:
            prefix, suffix = curr.split(":", 1)
            if prefix.strip() and suffix.strip():
                curr_name_hint = prefix.strip()
                curr_val_str = suffix.strip()
        elif "=" in curr and "[" in curr and "]" in curr:
            # e.g. "Miroslav Klose [overall.total_goals=303]"
            m_node = re.match(r"^(?:\d+\.\s*)?(.+?)\s*\[[^=\]]+=([^\]]+)\]$", curr)
            if m_node:
                curr_name_hint = m_node.group(1).strip()
                curr_val_str = m_node.group(2).strip()

        reason_norm = normalize_str(str(item.get("reason") or ""))
        chain_candidates = []
        seen_pids = set()
        for node in chain:
            pid_k = str(node.get("player_id") or "").strip()
            if not pid_k or pid_k in seen_pids or pid_k not in profiles:
                continue
            seen_pids.add(pid_k)
            prof = profiles[pid_k]
            node_name = str(node.get("name") or prof.get("name") or "").strip()
            node_norm = normalize_str(node_name)
            found, cur_val = _get_dot_path_value(prof, field)
            chain_candidates.append(
                {
                    "pid_key": pid_k,
                    "name": node_name,
                    "norm": node_norm,
                    "stat_key": node.get("stat_key"),
                    "found": found,
                    "cur_val": cur_val,
                }
            )

        filtered = chain_candidates
        if explicit_name:
            exp_norm = normalize_str(explicit_name)
            filtered = [c for c in filtered if c["norm"] == exp_norm]
        elif curr_name_hint:
            hint_norm = normalize_str(curr_name_hint)
            name_matched = [c for c in filtered if c["norm"] == hint_norm]
            if name_matched:
                filtered = name_matched

        if curr_val_str:
            val_matched = [
                c
                for c in filtered
                if c["found"] and _more_or_less_values_equal(c["cur_val"], curr_val_str)
            ]
            if val_matched:
                filtered = val_matched
            else:
                # Also check raw curr in case ':' was part of the value
                raw_matched = [
                    c
                    for c in filtered
                    if c["found"] and _more_or_less_values_equal(c["cur_val"], curr)
                ]
                filtered = raw_matched

        if len(filtered) > 1:
            # Disambiguate by matching stat_key in chain, then by player name in reason
            sk_matched = [c for c in filtered if c["stat_key"] == field]
            if len(sk_matched) == 1:
                filtered = sk_matched
            elif reason_norm:
                r_matched = [c for c in filtered if c["norm"] and c["norm"] in reason_norm]
                if len(r_matched) == 1:
                    filtered = r_matched

        if not filtered:
            return (
                False,
                f"No player in more_or_less #{pnum} matched field '{field}' with current='{curr}' "
                f"in '{json_path}'",
            )
        if len(filtered) > 1:
            names = ", ".join(c["name"] for c in filtered)
            return (
                False,
                f"Ambiguous target player in more_or_less #{pnum} for field '{field}' "
                f"(candidates: {names}); provide playerId or playerName",
            )
        target_pid_key = filtered[0]["pid_key"]

    target_prof = profiles[target_pid_key]
    found, existing_val = _get_dot_path_value(target_prof, field)
    ok_coerce, new_val = _coerce_more_or_less_value(field, existing_val if found else None, corr)
    if not ok_coerce:
        return False, new_val

    if found and existing_val == new_val:
        return True, f"Already present in {json_path} [more_or_less #{pnum}] {field}"

    _set_dot_path_value(target_prof, field, new_val)

    new_bytes = (json.dumps(payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    _atomic_write_bytes(json_path, new_bytes)
    evict_json_cache_path(json_path)
    mol_gen._CACHED_PROFILES.clear()

    check_verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
    check_verifier.run_deterministic_audit("more_or_less", pnum)
    errors = [i for i in check_verifier.issues if i["severity"] == "ERROR"]
    if errors:
        _atomic_write_bytes(json_path, original_bytes)
        evict_json_cache_path(json_path)
        mol_gen._CACHED_PROFILES.clear()
        return (
            False,
            f"Deterministic re-validation failed after edit (rolled back): {errors[0]['message']}",
        )

    if recompile:
        if games_by_id is None and os.path.exists(GAMES_JSON):
            with open(GAMES_JSON, encoding="utf-8") as gf:
                games_by_id = {g["id"]: g for g in json.load(gf)}
        gcfg = (games_by_id or {}).get("more_or_less")
        if gcfg:
            recompile_scheduled_days_for_content_id(gcfg, pnum)

    return True, f"Updated {json_path} [more_or_less #{pnum}] {field} (player_id={target_pid_key})"


def _apply_structured_array_review_patch(gid, field, existing_array, curr, corr):
    """
    Applies a structured JSON-object array update for:
      - teammates: 'teammates'
      - linem_up: 'home_lineup', 'away_lineup'
    Supports full JSON array replacement ([...]), single JSON object patch ({...}),
    and scalar player-name replacement (syncing canonical catalog fields when found).
    Returns (ok: bool, new_array_or_err_msg, changed: bool).
    """
    if not isinstance(existing_array, list):
        return False, f"Malformed JSON array in '{field}' for '{gid}'", False

    if corr.startswith("["):
        try:
            parsed = json.loads(corr)
        except Exception:
            return False, f"Invalid JSON array in 'correct' for '{field}'", False
        if not isinstance(parsed, list) or not all(isinstance(el, dict) for el in parsed):
            return False, f"Expected JSON array of objects for '{field}'", False
        return True, parsed, parsed != existing_array

    def _entry_name_norms(entry):
        norms = set()
        for key in ("name", "player_name", "autocomplete_name"):
            val = entry.get(key)
            if val:
                n = normalize_str(str(val))
                if n:
                    norms.add(n)
        return norms

    def _find_matching_idx(target_curr, corr_obj=None):
        if target_curr and target_curr.startswith("{"):
            try:
                curr_obj = json.loads(target_curr)
            except Exception:
                curr_obj = None
            if isinstance(curr_obj, dict):
                curr_pid = curr_obj.get("player_id")
                curr_norms = _entry_name_norms(curr_obj)
                for idx, entry in enumerate(existing_array):
                    if not isinstance(entry, dict):
                        continue
                    if entry == curr_obj:
                        return idx
                    if curr_pid is not None and str(entry.get("player_id")) == str(curr_pid):
                        return idx
                    if curr_norms and (_entry_name_norms(entry) & curr_norms):
                        return idx

        if target_curr:
            curr_norm = normalize_str(target_curr)
            for idx, entry in enumerate(existing_array):
                if not isinstance(entry, dict):
                    continue
                if curr_norm in _entry_name_norms(entry):
                    return idx
                if str(entry.get("player_id", "")).strip() == target_curr:
                    return idx

        if isinstance(corr_obj, dict):
            corr_pid = corr_obj.get("player_id")
            corr_norms = _entry_name_norms(corr_obj)
            for idx, entry in enumerate(existing_array):
                if not isinstance(entry, dict):
                    continue
                if corr_pid is not None and str(entry.get("player_id")) == str(corr_pid):
                    return idx
                if corr_norms and (_entry_name_norms(entry) & corr_norms):
                    return idx

        return None

    new_array = [dict(el) if isinstance(el, dict) else el for el in existing_array]
    catalog_lookup = build_player_catalog_lookup(None)

    if corr.startswith("{"):
        try:
            corr_obj = json.loads(corr)
        except Exception:
            return False, f"Invalid JSON object in 'correct' for '{field}'", False
        if not isinstance(corr_obj, dict):
            return False, f"Expected JSON object in 'correct' for '{field}'", False
        match_idx = _find_matching_idx(curr, corr_obj=corr_obj)
        if match_idx is None:
            return (
                False,
                f"No matching object found in '{field}' for current='{curr}'",
                False,
            )
        patched = dict(new_array[match_idx])
        patched.update(corr_obj)
        if gid == "linem_up" and "player_name" in corr_obj and "autocomplete_name" not in corr_obj:
            rec = catalog_lookup.get(normalize_str(str(corr_obj["player_name"])))
            if isinstance(rec, dict):
                canon = re.sub(r"\s*\(All\)$", "", rec.get("Name", "")).strip()
                if canon:
                    patched["autocomplete_name"] = canon
                if "player_id" not in corr_obj and rec.get("player_id") is not None:
                    patched["player_id"] = rec["player_id"]
        new_array[match_idx] = patched
        return True, new_array, new_array != existing_array

    # Scalar player-name replacement inside structured JSON-object array
    match_idx = _find_matching_idx(curr)
    if match_idx is None:
        return (
            False,
            f"No matching object found in '{field}' for current='{curr}'",
            False,
        )

    patched = dict(new_array[match_idx])
    rec = catalog_lookup.get(normalize_str(corr))
    canonical_name = (
        re.sub(r"\s*\(All\)$", "", rec.get("Name", corr)).strip() if isinstance(rec, dict) else corr
    )

    if gid == "teammates":
        patched["name"] = canonical_name
        if isinstance(rec, dict):
            if rec.get("player_id") is not None:
                patched["player_id"] = rec["player_id"]
            if rec.get("Nationality"):
                patched["nationality"] = rec["Nationality"]
            if rec.get("Position"):
                patched["position"] = rec["Position"]
            if rec.get("MarketValue") is not None:
                patched["peak_value_eur"] = rec["MarketValue"]
            if rec.get("ImageURL") or rec.get("image_url"):
                patched["image_url"] = rec.get("ImageURL") or rec.get("image_url")
    elif gid == "linem_up":
        patched["player_name"] = canonical_name
        patched["autocomplete_name"] = canonical_name
        if isinstance(rec, dict):
            if rec.get("player_id") is not None:
                patched["player_id"] = rec["player_id"]
            if rec.get("Nationality"):
                patched["nationality"] = rec["Nationality"]

    new_array[match_idx] = patched
    return True, new_array, new_array != existing_array


def apply_approved_review_to_csv(item, games_by_id=None, recompile=True):
    """
    Validates an approved review item against GAME_CSV_SCHEMAS, parses scoped pool field labels
    (e.g. 'answers (Table 2)', 'valid_players (Step 3)'), applies the update atomically to the
    backing daily_*.csv (or data/player_career_stats_summary.json for more_or_less), runs
    deterministic re-validation (rolling back on any ERROR), and recompiles the affected game HTML.
    Returns (success: bool, message: str).
    """
    gid = (item.get("gameId") or "").strip()
    schema = GAME_CSV_SCHEMAS.get(gid)
    if not schema:
        return False, f"Unknown gameId '{gid}'"

    if gid == "more_or_less" or schema.get("storage_type") == "json":
        return _apply_more_or_less_review_to_json(
            item, schema, games_by_id=games_by_id, recompile=recompile
        )

    raw_pnum = item.get("puzzleNum")
    try:
        pnum = int(raw_pnum)
        if pnum <= 0:
            return False, f"Invalid puzzleNum '{raw_pnum}'"
    except (TypeError, ValueError):
        return False, f"Invalid puzzleNum '{raw_pnum}'"

    raw_field = (item.get("field") or "").strip()
    field, parsed_step, parsed_table, parsed_player = _parse_scoped_review_field(raw_field)
    if (parsed_step is not None and parsed_step <= 0) or (
        parsed_table is not None and parsed_table <= 0
    ):
        return False, f"Invalid scope number in field '{raw_field}' for game '{gid}'"
    if field not in schema["fields"]:
        return False, f"Unknown field '{raw_field}' for game '{gid}'"

    curr = "" if item.get("current") is None else str(item.get("current")).strip()
    corr = "" if item.get("correct") is None else str(item.get("correct")).strip()
    if not corr:
        return False, f"Empty replacement value for [{gid} #{pnum}] {field}"

    csv_path = schema["csv_resolver"](pnum)
    if not os.path.exists(csv_path):
        return False, f"Backing CSV '{csv_path}' does not exist"

    with open(csv_path, "rb") as orig_f:
        original_bytes = orig_f.read()

    is_optional_accepted_clubs = field == "accepted_clubs" and gid in (
        "transfer_destination",
        "club_connect",
    )

    with open(csv_path, encoding="utf-8") as f:
        reader = csv.DictReader(f)
        fieldnames = list(reader.fieldnames or [])
        if field not in fieldnames:
            if is_optional_accepted_clubs:
                fieldnames.append("accepted_clubs")
            else:
                return False, f"Column '{field}' not present in CSV '{csv_path}'"
        rows = list(reader)

    step_filter = item.get("stepNumber")
    if step_filter is None:
        step_filter = item.get("step_number")
    if parsed_step is not None:
        if step_filter is not None and str(step_filter).strip() != str(parsed_step):
            return (
                False,
                f"Conflicting step scope in field '{raw_field}' vs step_number='{step_filter}'",
            )
        step_filter = parsed_step

    table_filter = item.get("tableNumber")
    if table_filter is None:
        table_filter = item.get("table_number")
    if parsed_table is not None:
        if table_filter is not None and str(table_filter).strip() != str(parsed_table):
            return (
                False,
                f"Conflicting table scope in field '{raw_field}' vs table_number='{table_filter}'",
            )
        table_filter = parsed_table

    player_filter = item.get("playerName")
    if player_filter is None:
        player_filter = item.get("player_name")
    if player_filter is not None:
        player_filter = str(player_filter).strip() or None
    if parsed_player is not None:
        if player_filter is not None and normalize_str(player_filter) != normalize_str(
            parsed_player
        ):
            return (
                False,
                f"Conflicting player scope in field '{raw_field}' vs player_name='{player_filter}'",
            )
        player_filter = parsed_player

    player_col = next((col for col in _CSV_PLAYER_SCOPE_COLUMNS if col in fieldnames), None)
    if player_filter is not None and player_col is None:
        return (
            False,
            f"Player scope '(Player: {player_filter})' is not supported for '{csv_path}' (no player column)",
        )
    player_filter_norm = normalize_str(player_filter) if player_filter is not None else None

    matching_indices = []
    for idx, r in enumerate(rows):
        try:
            row_day = int(r.get("game_day", 0))
        except (TypeError, ValueError):
            continue
        if row_day != pnum:
            continue
        if step_filter is not None and "step_number" in r:
            if str(r.get("step_number", "")).strip() != str(step_filter).strip():
                continue
        if table_filter is not None and "table_number" in r:
            if str(r.get("table_number", "")).strip() != str(table_filter).strip():
                continue
        if player_filter_norm is not None:
            if normalize_str(str(r.get(player_col, ""))) != player_filter_norm:
                continue
        matching_indices.append(idx)

    if not matching_indices:
        if player_filter is not None:
            return (
                False,
                f"No matching rows found in '{csv_path}' for puzzle #{pnum} and player '{player_filter}'",
            )
        return False, f"No matching rows found in '{csv_path}' for puzzle #{pnum}"

    is_pool_field = field in schema["pool_fields"]
    is_structured_array_field = (gid == "teammates" and field == "teammates") or (
        gid == "linem_up" and field in ("home_lineup", "away_lineup")
    )
    count_col = schema["pool_fields"].get(field)
    updated = False
    already_present = False
    already_written_atomically = False

    if is_optional_accepted_clubs:
        target_indices = list(matching_indices)
        if gid == "transfer_destination":
            if step_filter is not None:
                step_num = _parse_positive_int(step_filter)
                if step_num is None or step_num > len(matching_indices):
                    return (
                        False,
                        f"Invalid step_number {step_filter} for [{gid} #{pnum}] "
                        f"(only {len(matching_indices)} transfer step(s))",
                    )
                # load_transfer_destination reverses chronological CSV rows so Step 1 is most recent
                target_indices = [matching_indices[len(matching_indices) - step_num]]
            elif curr:
                curr_norm = normalize_str(curr)
                narrowed = [
                    idx
                    for idx in matching_indices
                    if normalize_str(str(rows[idx].get("to_club_name", ""))) == curr_norm
                    or normalize_str(str(rows[idx].get("from_club_name", ""))) == curr_norm
                ]
                if narrowed:
                    target_indices = narrowed

        if corr.startswith("["):
            try:
                parsed_clubs = json.loads(corr)
            except Exception:
                return False, "Invalid JSON list in 'correct' for 'accepted_clubs'"
            if not isinstance(parsed_clubs, list) or not parsed_clubs:
                return False, "Expected non-empty JSON list of club names for 'accepted_clubs'"
            canonical_clubs = []
            seen_club_norms = set()
            for raw_club in parsed_clubs:
                canon = _resolve_verified_club_name(str(raw_club or "").strip())
                if not canon:
                    return (
                        False,
                        f"Unknown club '{raw_club}' not found in all_clubs.json for [{gid} #{pnum}]",
                    )
                cnorm = normalize_str(canon)
                if cnorm not in seen_club_norms:
                    seen_club_norms.add(cnorm)
                    canonical_clubs.append(canon)
            for idx in target_indices:
                r = rows[idx]
                raw_acc = str(r.get("accepted_clubs") or "").strip()
                existing_clubs = []
                if raw_acc:
                    try:
                        existing_clubs = json.loads(raw_acc)
                        if not isinstance(existing_clubs, list):
                            return False, f"Malformed accepted_clubs list in [{gid} #{pnum}]"
                    except Exception:
                        return False, f"Malformed JSON in accepted_clubs for [{gid} #{pnum}]"
                if existing_clubs == canonical_clubs:
                    already_present = True
                else:
                    r["accepted_clubs"] = json.dumps(canonical_clubs, ensure_ascii=False)
                    updated = True
        else:
            canonical_club = _resolve_verified_club_name(corr)
            if not canonical_club:
                return (
                    False,
                    f"Unknown club '{corr}' not found in all_clubs.json for [{gid} #{pnum}]",
                )
            norm_canon = normalize_str(canonical_club)
            curr_norm = normalize_str(curr) if curr else ""
            for idx in target_indices:
                r = rows[idx]
                raw_acc = str(r.get("accepted_clubs") or "").strip()
                if raw_acc:
                    try:
                        existing_clubs = json.loads(raw_acc)
                        if not isinstance(existing_clubs, list):
                            return False, f"Malformed accepted_clubs list in [{gid} #{pnum}]"
                    except Exception:
                        return False, f"Malformed JSON in accepted_clubs for [{gid} #{pnum}]"
                else:
                    existing_clubs = []
                new_clubs = list(existing_clubs)
                replaced = False
                if curr_norm:
                    for c_idx, existing_c in enumerate(new_clubs):
                        if normalize_str(str(existing_c)) == curr_norm:
                            new_clubs[c_idx] = canonical_club
                            replaced = True
                            break
                if not replaced and not any(normalize_str(str(c)) == norm_canon for c in new_clubs):
                    new_clubs.append(canonical_club)
                # Deduplicate preserving order
                deduped_clubs = []
                seen_norms = set()
                for c in new_clubs:
                    cn = normalize_str(str(c))
                    if cn and cn not in seen_norms:
                        seen_norms.add(cn)
                        deduped_clubs.append(c)
                if deduped_clubs == existing_clubs:
                    already_present = True
                else:
                    r["accepted_clubs"] = json.dumps(deduped_clubs, ensure_ascii=False)
                    updated = True

    elif gid == "this_and_that" and field == "answer_names" and not corr.startswith("["):
        first_row = rows[matching_indices[0]]
        try:
            existing_list = json.loads(first_row.get(field, "[]"))
            if not isinstance(existing_list, list):
                existing_list = []
        except Exception:
            return False, f"Malformed JSON list in '{field}' for [{gid} #{pnum}]"

        curr_matches_existing = bool(
            curr
            and any(normalize_str(str(entry)) == normalize_str(curr) for entry in existing_list)
        )
        if not curr_matches_existing:
            catalog_lookup = build_player_catalog_lookup(None)
            existing_norms = expand_player_aliases(existing_list, catalog_lookup)
            if normalize_str(corr) in existing_norms:
                return True, f"Already present in {csv_path} [{gid} #{pnum}] {field}"
            max_tat_answers = max_answers_for_category(first_row.get("category", ""))
            if len(existing_list) >= max_tat_answers:
                return (
                    False,
                    f"Pool for [{gid} #{pnum}] {field} is already at maximum size ({max_tat_answers}); "
                    f"cannot append '{corr}'",
                )
            updated, _added = update_this_and_that_csv_pools(
                [(pnum, [corr])],
                csv_path=csv_path,
                catalog=catalog_lookup,
                write_fn=_atomic_write_csv,
            )
            if not updated:
                return True, f"Already present in {csv_path} [{gid} #{pnum}] {field}"
            already_written_atomically = True

    if (
        not already_written_atomically
        and not is_optional_accepted_clubs
        and not is_structured_array_field
        and not is_pool_field
    ):
        if len(matching_indices) == 1:
            r = rows[matching_indices[0]]
            existing_val = str(r.get(field, "")).strip()
            if not curr or (
                existing_val.lower() == curr.lower()
                or normalize_str(existing_val) == normalize_str(curr)
            ):
                if existing_val == corr:
                    already_present = True
                else:
                    r[field] = corr
                    updated = True
        else:
            if not curr:
                return (
                    False,
                    f"Ambiguous multi-row scalar update for [{gid} #{pnum}] field '{field}': "
                    f"{len(matching_indices)} rows matched; specify '(Player: <name>)' to target a single row",
                )
            value_matched_indices = [
                idx
                for idx in matching_indices
                if str(rows[idx].get(field, "")).strip().lower() == curr.lower()
                or normalize_str(str(rows[idx].get(field, "")).strip()) == normalize_str(curr)
            ]
            if len(value_matched_indices) > 1:
                return (
                    False,
                    f"Ambiguous multi-row scalar update for [{gid} #{pnum}] field '{field}' "
                    f"with current='{curr}': {len(value_matched_indices)} rows matched; "
                    "specify '(Player: <name>)' to target a single row",
                )
            if len(value_matched_indices) == 1:
                r = rows[value_matched_indices[0]]
                existing_val = str(r.get(field, "")).strip()
                if existing_val == corr:
                    already_present = True
                else:
                    r[field] = corr
                    updated = True
    elif not already_written_atomically and not is_optional_accepted_clubs:
        for idx in matching_indices:
            r = rows[idx]
            if is_structured_array_field:
                try:
                    existing_array = json.loads(r.get(field, "[]"))
                except Exception:
                    return False, f"Malformed JSON array in '{field}' for [{gid} #{pnum}]"
                ok_patch, patch_res, patch_changed = _apply_structured_array_review_patch(
                    gid, field, existing_array, curr, corr
                )
                if not ok_patch:
                    return False, f"{patch_res} for [{gid} #{pnum}]"
                if not patch_changed:
                    already_present = True
                else:
                    r[field] = json.dumps(patch_res, ensure_ascii=False)
                    updated = True
            elif is_pool_field:
                try:
                    existing_list = json.loads(r.get(field, "[]"))
                    if not isinstance(existing_list, list):
                        existing_list = []
                except Exception:
                    return False, f"Malformed JSON list in '{field}' for [{gid} #{pnum}]"

                if corr.startswith("["):
                    try:
                        parsed_corr = json.loads(corr)
                        if not isinstance(parsed_corr, list):
                            return False, f"Expected JSON list for '{field}'"
                        new_list = _dedupe_canonical_names(parsed_corr)
                    except Exception:
                        return False, f"Invalid JSON list in 'correct' for '{field}'"
                elif curr:
                    curr_norm = normalize_str(curr)
                    replaced = False
                    new_list = []
                    for entry in existing_list:
                        if normalize_str(str(entry)) == curr_norm and not replaced:
                            new_list.append(corr)
                            replaced = True
                        else:
                            new_list.append(entry)
                    if not replaced:
                        new_list.append(corr)
                    new_list = _dedupe_canonical_names(new_list)
                else:
                    new_list = _dedupe_canonical_names(existing_list + [corr])

                if new_list == existing_list:
                    already_present = True
                    if step_filter is None and table_filter is None and not curr:
                        break
                    continue

                if gid == "this_and_that" and field == "answer_names":
                    max_tat_answers = max_answers_for_category(r.get("category", ""))
                    if len(new_list) > max_tat_answers:
                        return (
                            False,
                            f"Pool for [{gid} #{pnum}] {field} exceeds maximum size ({max_tat_answers}) "
                            f"({len(new_list)} entries)",
                        )

                r[field] = json.dumps(new_list, ensure_ascii=False)
                if count_col and count_col in fieldnames:
                    r[count_col] = str(len(new_list))
                id_col = _POOL_FIELD_TO_ID_COL.get((gid, field))
                if id_col:
                    _sync_pool_player_ids(r, fieldnames, id_col, existing_list, new_list)
                if gid == "this_and_that" and field == "answer_names":
                    synced_ids = []
                    if id_col and id_col in fieldnames:
                        try:
                            parsed_ids = json.loads(r.get(id_col, "[]") or "[]")
                            if isinstance(parsed_ids, list):
                                synced_ids = parsed_ids
                        except Exception:
                            synced_ids = []
                    _sync_this_and_that_answer_details(r, fieldnames, new_list, new_ids=synced_ids)
                if gid == "player_chain" and field == "valid_players":
                    cur_step = _parse_positive_int(r.get("step_number"))
                    existing_norms = {normalize_str(str(entry)) for entry in existing_list}
                    added_players = [
                        p for p in new_list if normalize_str(str(p)) not in existing_norms
                    ]
                    if cur_step is not None and cur_step >= 2 and added_players:
                        for earlier_r in rows:
                            try:
                                earlier_day = int(earlier_r.get("game_day", 0))
                            except (TypeError, ValueError):
                                continue
                            if earlier_day != pnum:
                                continue
                            earlier_step = _parse_positive_int(earlier_r.get("step_number"))
                            if earlier_step is None or earlier_step >= cur_step:
                                continue
                            try:
                                earlier_existing = json.loads(earlier_r.get(field, "[]"))
                                if not isinstance(earlier_existing, list):
                                    earlier_existing = []
                            except Exception:
                                earlier_existing = []
                            earlier_new = _dedupe_canonical_names(earlier_existing + added_players)
                            if earlier_new != earlier_existing:
                                earlier_r[field] = json.dumps(earlier_new, ensure_ascii=False)
                                if id_col:
                                    _sync_pool_player_ids(
                                        earlier_r,
                                        fieldnames,
                                        id_col,
                                        earlier_existing,
                                        earlier_new,
                                    )
                updated = True
                if step_filter is None and table_filter is None and not curr:
                    break

    if not updated:
        if already_present:
            return True, f"Already present in {csv_path} [{gid} #{pnum}] {field}"
        return False, f"No row matched field '{field}' with current='{curr}' for [{gid} #{pnum}]"

    # Atomically write updated CSV, then re-validate deterministically
    if not already_written_atomically:
        _atomic_write_csv(csv_path, fieldnames, rows)

    check_verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
    check_verifier.run_deterministic_audit(gid, pnum)
    errors = [i for i in check_verifier.issues if i["severity"] == "ERROR"]
    if errors:
        _atomic_write_bytes(csv_path, original_bytes)
        return (
            False,
            f"Deterministic re-validation failed after edit (rolled back): {errors[0]['message']}",
        )

    if recompile:
        if games_by_id is None and os.path.exists(GAMES_JSON):
            with open(GAMES_JSON, encoding="utf-8") as gf:
                games_by_id = {g["id"]: g for g in json.load(gf)}
        gcfg = (games_by_id or {}).get(gid)
        if gcfg:
            recompile_scheduled_days_for_content_id(gcfg, pnum)

    return True, f"Updated {csv_path} [{gid} #{pnum}] {field}"


def _resolve_review_puzzle_id(item):
    """Returns canonical string puzzleId from a review item (falling back to puzzleNum)."""
    raw_pid = item.get("puzzleId")
    pid_str = str(raw_pid).strip() if raw_pid is not None else ""
    if pid_str and pid_str != "0":
        return pid_str
    raw_pnum = item.get("puzzleNum")
    pnum_str = str(raw_pnum).strip() if raw_pnum is not None else ""
    if pnum_str and pnum_str != "0":
        return pnum_str
    return ""


def extract_applied_reviews_manifest_from_pr_body(pr_body=""):
    """Extracts deduplicated applied-review manifest entries from a PR body comment block."""
    if not pr_body:
        return []
    match = re.search(
        r"<!--\s*REVIEW_SYNC_MANIFEST_START\s*(.*?)\s*REVIEW_SYNC_MANIFEST_END\s*-->",
        pr_body,
        re.DOTALL,
    )
    if not match:
        return []
    try:
        parsed = json.loads(match.group(1))
    except Exception as err:
        raise ValueError(f"Invalid JSON in PR body REVIEW_SYNC_MANIFEST: {err}") from err
    if not isinstance(parsed, list):
        raise ValueError("PR body REVIEW_SYNC_MANIFEST must be a JSON list")

    combined = []
    seen = set()
    for raw_entry in parsed:
        if not isinstance(raw_entry, dict):
            continue
        row_index = raw_entry.get("rowIndex")
        gid = str(raw_entry.get("gameId") or "").strip()
        if row_index is None or not gid:
            continue
        try:
            row_index_int = int(row_index)
        except (TypeError, ValueError):
            continue
        if row_index_int <= 0:
            continue

        raw_pid = str(raw_entry.get("puzzleId") or "").strip()
        raw_pnum = raw_entry.get("puzzleNum")
        candidate_pid = raw_pid or (str(raw_pnum).strip() if raw_pnum is not None else "")
        slug, _raw_id = parse_league_mode_puzzle_id(candidate_pid)
        if slug is not None:
            canonical_pid = candidate_pid
            pnum_int = _parse_positive_int(raw_pnum)
        else:
            pnum_int = _parse_positive_int(raw_pnum)
            if pnum_int is None and raw_pid:
                pnum_int = _parse_positive_int(raw_pid)
            if pnum_int is None:
                continue
            canonical_pid = str(pnum_int)

        field = str(raw_entry.get("field") or "").strip()
        correct = str(raw_entry.get("correct") or "").strip()
        dedup_key = (row_index_int, gid, canonical_pid, field)
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        combined.append(
            {
                "rowIndex": row_index_int,
                "gameId": gid,
                "puzzleId": canonical_pid,
                "puzzleNum": pnum_int,
                "field": field,
                "correct": correct,
            }
        )
    return combined


def _mark_items_applied_from_manifest(
    manifest_path, item_label, parse_entry, mark_fn, require_non_empty=False
):
    """Reads a JSON manifest of applied rows and stamps Applied Date via mark_fn."""
    if not manifest_path or not os.path.exists(manifest_path):
        print(f"  [Google Sheets] {item_label} manifest file not found: {manifest_path}")
        return 0, (1 if require_non_empty else 0)
    with open(manifest_path, encoding="utf-8") as mf:
        entries = json.load(mf)
    if not isinstance(entries, list) or not entries:
        print(f"  [Google Sheets] Manifest contains no {item_label.lower()}s to mark as applied.")
        return 0, (1 if require_non_empty else 0)

    marked, failed = 0, 0
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        desc = str(entry)
        try:
            parsed = parse_entry(entry)
            if parsed is None:
                failed += 1
                print(f"  ✗ Skipping malformed {item_label.lower()} manifest entry: {entry}")
                continue
            call_args, call_kwargs, desc = parsed
            ok = bool(mark_fn(*call_args, **call_kwargs))
        except Exception as err:
            failed += 1
            print(f"  ✗ Error marking Applied Date for {desc}: {err}")
            continue
        marked += ok
        failed += not ok
        print(f"  {'✓ Marked' if ok else '✗ Failed to mark'} Applied Date for {desc}")
    return marked, failed


def _sync_approved_sheet_items(
    kind,
    apply_fn,
    build_manifest_entry,
    mark_entry_fn,
    *,
    recompile=True,
    mark_applied=True,
    manifest_path=None,
    pre_filter=None,
    raise_on_error=False,
):
    """Fetches approved Google Sheets rows, applies CSV updates, and handles Applied Date stamping."""
    applied_items, plural = [], f"{kind}s"
    try:
        admin_token = get_admin_api_token()
        if not admin_token:
            msg = f"ADMIN_API_TOKEN not set; cannot sync approved {plural}."
            if raise_on_error:
                raise RuntimeError(msg)
            print(f"  [Google Sheets] ADMIN_API_TOKEN not set; skipping approved {plural} sync.")
            return 0
        payload = {"type": f"get_approved_{plural}", "adminToken": admin_token}
        data = post_gas_json(
            FEEDBACK_WEBHOOK_URL,
            payload,
            expected_statuses=("success",),
            timeout=15,
            headers={"User-Agent": "Mozilla/5.0"},
            max_retries=3,
            initial_backoff_seconds=1.0,
            max_backoff_seconds=8.0,
            max_total_backoff_seconds=15.0,
            context_label=f"get_approved_{plural}",
        )
        approved = data.get("approved", [])
        if not approved:
            return 0

        games_by_id = {}
        if os.path.exists(GAMES_JSON):
            with open(GAMES_JSON, encoding="utf-8") as gf:
                games_by_id = {g["id"]: g for g in json.load(gf)}

        print(f"\n📋 Found {len(approved)} Approved Puzzle {kind.capitalize()}(s); applying...")
        applied_count = 0
        for item in approved:
            desc = f"[{str(item.get('gameId') or '').strip()} #{item.get('puzzleId') or item.get('puzzleNum')} row {item.get('rowIndex')}]"
            applied_date = str(item.get("appliedDate") or item.get("applied_date") or "").strip()
            if applied_date:
                print(f"  ⏭️ Skipping already-applied {kind} {desc} ({applied_date})")
                continue
            if pre_filter is not None and pre_filter(item):
                continue

            ok, msg = apply_fn(item, games_by_id=games_by_id, recompile=recompile)
            if not ok:
                print(f"  ✗ Rejected approved {kind} {desc}: {msg}")
                continue

            entry = build_manifest_entry(item)
            row_index = entry.get("rowIndex")
            if msg.startswith("Already present") and not mark_applied and row_index is not None:
                try:
                    stamped = bool(mark_entry_fn(entry))
                except Exception as err:
                    stamped = False
                    print(f"  ⚠️ {msg} — direct stamp error ({err}); keeping in manifest")
                else:
                    print(
                        f"  {'✓' if stamped else '⚠️'} {msg} — direct stamp {'succeeded' if stamped else 'failed; keeping in manifest'}"
                    )
                if not stamped:
                    applied_items.append(entry)
                applied_count += 1
                continue

            applied_items.append(entry)
            if mark_applied and row_index is not None:
                try:
                    mark_entry_fn(entry)
                except Exception as err:
                    print(f"  ⚠️ Applied CSV {kind} for {desc}, but mark failed: {err}")
            print(f"  ✓ {msg}")
            applied_count += 1
        return applied_count
    except Exception as e:
        print(f"  [Google Sheets] Error: Could not fetch approved {plural}: {e}")
        if raise_on_error:
            raise
        return 0
    finally:
        _write_applied_manifest(manifest_path, applied_items)


def mark_reviews_applied_from_manifest(manifest_path, require_non_empty=False):
    """Reads a review manifest and stamps Applied Date via mark_review_applied()."""

    def _parse(entry):
        row_index = _parse_positive_int(entry.get("rowIndex"))
        gid = str(entry.get("gameId") or "").strip()
        if row_index is None or not gid:
            return None
        raw_pid = str(entry.get("puzzleId") or "").strip()
        raw_pnum = entry.get("puzzleNum")
        candidate_pid = raw_pid or (str(raw_pnum).strip() if raw_pnum is not None else "")
        slug, _raw_id = parse_league_mode_puzzle_id(candidate_pid)
        if slug is not None:
            pnum_int = _parse_positive_int(raw_pnum)
            return (
                (row_index, gid, pnum_int),
                {"puzzle_id": candidate_pid},
                f"Review row {row_index} [{gid} #{candidate_pid}]",
            )
        pnum_int = _parse_positive_int(raw_pnum)
        if pnum_int is None and raw_pid:
            pnum_int = _parse_positive_int(raw_pid)
        if pnum_int is None:
            return None
        return (row_index, gid, pnum_int), {}, f"Review row {row_index} [{gid} #{pnum_int}]"

    return _mark_items_applied_from_manifest(
        manifest_path, "Review", _parse, mark_review_applied, require_non_empty
    )


def sync_approved_reviews(
    recompile=True,
    mark_applied=True,
    manifest_path=None,
    *,
    raise_on_error=False,
):
    """Syncs approved Puzzle Review rows from Google Sheets to daily CSVs and static league packs."""

    def _apply_daily_or_league(item, games_by_id=None, recompile=True):
        raw_pid = _resolve_review_puzzle_id(item)
        slug, _raw_id = parse_league_mode_puzzle_id(raw_pid)
        if slug is not None:
            return apply_approved_review_to_league_pack(
                item, games_by_id=games_by_id, recompile=recompile
            )
        if item.get("puzzleNum") is None and raw_pid:
            parsed_num = _parse_positive_int(raw_pid)
            if parsed_num is not None:
                item = {**item, "puzzleNum": parsed_num}
        return apply_approved_review_to_csv(item, games_by_id=games_by_id, recompile=recompile)

    def _build_entry(item):
        raw_pid = _resolve_review_puzzle_id(item)
        slug, _raw_id = parse_league_mode_puzzle_id(raw_pid)
        if slug is not None:
            pnum = _parse_positive_int(item.get("puzzleNum"))
            return {
                "rowIndex": item.get("rowIndex"),
                "gameId": str(item.get("gameId") or "").strip(),
                "puzzleId": raw_pid,
                "puzzleNum": pnum,
                "field": str(item.get("field") or "").strip(),
                "correct": str(item.get("correct") or "").strip(),
            }
        pnum = _parse_positive_int(item.get("puzzleNum"))
        if pnum is None:
            pnum = _parse_positive_int(raw_pid)
        return {
            "rowIndex": item.get("rowIndex"),
            "gameId": str(item.get("gameId") or "").strip(),
            "puzzleId": raw_pid or (str(pnum) if pnum is not None else ""),
            "puzzleNum": pnum,
            "field": str(item.get("field") or "").strip(),
            "correct": str(item.get("correct") or "").strip(),
        }

    def _mark_entry(e):
        pnum = e.get("puzzleNum")
        pid = str(e.get("puzzleId") or "").strip()
        if pnum is not None and pid in ("", str(pnum)):
            return mark_review_applied(e["rowIndex"], e["gameId"], pnum)
        return mark_review_applied(e["rowIndex"], e["gameId"], pnum, puzzle_id=pid)

    return _sync_approved_sheet_items(
        "review",
        _apply_daily_or_league,
        _build_entry,
        _mark_entry,
        recompile=recompile,
        mark_applied=mark_applied,
        manifest_path=manifest_path,
        raise_on_error=raise_on_error,
    )


VAR_OVERRIDE_ALLOWED_GAMES = {
    "top_transfers",
    "top_scorers",
    "passport_fc",
    "player_chain",
    "this_and_that",
    "anyone_but",
    "club_connect",
    "transfer_destination",
}


def _resolve_verified_club_name(raw_club_name):
    """Validates a club name against all_clubs.json and returns its canonical name, or None."""
    cleaned = str(raw_club_name or "").strip()
    if not cleaned:
        return None
    by_norm, by_canon = _get_club_catalog_index()
    hit = by_norm.get(normalize_str(cleaned))
    if not hit:
        hit = by_canon.get(canonicalize_club_key(cleaned))
    if hit and isinstance(hit, dict) and hit.get("name"):
        return str(hit["name"]).strip()
    return None


def _parse_positive_int(val):
    if val is None or isinstance(val, bool):
        return None
    try:
        parsed = int(str(val).strip())
        return parsed if parsed > 0 else None
    except (TypeError, ValueError):
        return None


def _parse_override_table_numbers(raw_table_numbers, raw_table_number=None):
    nums = []
    seen = set()

    def _add(v):
        n = _parse_positive_int(v)
        if n is not None and n not in seen:
            seen.add(n)
            nums.append(n)

    if isinstance(raw_table_numbers, (list, tuple)):
        for entry in raw_table_numbers:
            _add(entry)
    elif isinstance(raw_table_numbers, str):
        trimmed = raw_table_numbers.strip()
        if trimmed:
            if trimmed.startswith("["):
                try:
                    parsed = json.loads(trimmed)
                    if isinstance(parsed, list):
                        for entry in parsed:
                            _add(entry)
                except Exception:
                    pass
            else:
                for part in trimmed.split(","):
                    _add(part)
    elif raw_table_numbers is not None:
        _add(raw_table_numbers)

    if not nums and raw_table_number is not None:
        _add(raw_table_number)

    nums.sort()
    return nums


def _resolve_override_daily_puzzle_num(item):
    """
    Resolves (puzzle_num: int | None, is_league_mode: bool) for a Puzzle Overrides item.
    Non-numeric puzzleId values (e.g. 'premier-league-2025-26', 'lazio-1') are flagged as
    League Mode so daily CSV writeback skips them cleanly.
    """
    raw_pid = item.get("puzzleId")
    pid_str = "" if raw_pid is None else str(raw_pid).strip()
    if pid_str and pid_str != "0":
        if re.fullmatch(r"\d+", pid_str):
            pnum = int(pid_str)
            return (pnum if pnum > 0 else None), False
        return None, True

    pnum = _parse_positive_int(item.get("puzzleNum"))
    return pnum, False


def mark_override_applied(
    row_index, game_id, puzzle_id, puzzle_num=None, player_name=None, applied_date=None
):
    """Calls Google Apps Script mark_override_applied endpoint to write Applied Date."""
    payload_fields = {"rowIndex": row_index, "gameId": game_id, "puzzleId": str(puzzle_id)}
    if puzzle_num is not None:
        payload_fields["puzzleNum"] = int(puzzle_num)
    if player_name:
        payload_fields["player_name"] = str(player_name).strip()
    return _post_sheets_mark_applied("mark_override_applied", payload_fields, applied_date)


def apply_approved_override_to_csv(item, games_by_id=None, recompile=True, ledger_path=None):
    """
    Validates an approved Puzzle Overrides row for one of the 6 VAR games, applies it
    atomically to the backing daily_*.csv file, records the override in the approved
    override ledger, runs deterministic re-validation (rolling back CSV and ledger on
    any ERROR), and recompiles the affected game HTML.
    Returns (success: bool, message: str).
    """
    applied_date = str(item.get("appliedDate") or item.get("applied_date") or "").strip()
    if applied_date:
        return False, f"Override already applied on {applied_date}; refusing to replay"

    gid = str(item.get("gameId") or "").strip()
    if gid not in VAR_OVERRIDE_ALLOWED_GAMES:
        return False, f"Unsupported VAR override gameId '{gid}'"

    schema = GAME_CSV_SCHEMAS.get(gid)
    if not schema:
        return False, f"Unknown gameId '{gid}'"

    pnum, is_league_mode = _resolve_override_daily_puzzle_num(item)
    if is_league_mode:
        return False, f"Skipped non-numeric League Mode puzzleId '{item.get('puzzleId')}'"
    if pnum is None:
        return (
            False,
            f"Invalid puzzleId/puzzleNum '{item.get('puzzleId') or item.get('puzzleNum')}'",
        )

    player_name = str(item.get("player_name") or "").strip()
    if not player_name and gid == "club_connect":
        player_name = str(
            item.get("club") or item.get("to_club") or item.get("from_club") or ""
        ).strip()
    elif not player_name and gid == "transfer_destination":
        player_name = str(item.get("from_club") or item.get("club") or "").strip()
    if not player_name:
        return False, f"Empty player_name for [{gid} #{pnum}]"

    csv_path = schema["csv_resolver"](pnum)
    if not os.path.exists(csv_path):
        return False, f"Backing CSV '{csv_path}' does not exist"

    with open(csv_path, "rb") as orig_f:
        original_bytes = orig_f.read()

    with open(csv_path, encoding="utf-8") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames or []
        rows = list(reader)

    day_indices = []
    for idx, r in enumerate(rows):
        try:
            row_day = int(r.get("game_day", 0))
        except (TypeError, ValueError):
            continue
        if row_day == pnum:
            day_indices.append(idx)

    if not day_indices:
        return False, f"No matching rows found in '{csv_path}' for puzzle #{pnum}"

    norm_target = normalize_str(player_name)
    raw_item_pid = str(item.get("player_id") or "").strip()
    if raw_item_pid == "0":
        raw_item_pid = ""

    is_club_override = gid in ("club_connect", "transfer_destination")
    if is_club_override:
        canonical_player_name = player_name
        resolved_override_pid = None
    else:
        canonical_player_name, resolved_override_pid = _canonicalize_override_player(
            item, player_name
        )
    norm_canonical_target = normalize_str(canonical_player_name)
    norm_override_names = {n for n in (norm_target, norm_canonical_target) if n}
    norm_incoming_pid = normalize_entity_id(resolved_override_pid)

    row_changed = False
    ledger_slots = []
    ledger_player_name = player_name
    ledger_canonical_name = canonical_player_name
    ledger_player_id = raw_item_pid
    if resolved_override_pid is not None and not ledger_player_id:
        ledger_player_id = str(resolved_override_pid).strip()

    effective_ledger_path = _resolve_override_ledger_path(
        csv_path=csv_path, ledger_path=ledger_path
    )

    def _is_protected_override_row(row, target_slot, ledger_index):
        if not ledger_index:
            return False
        row_norm = _normalize_override_ledger_name(row.get("player_name", ""))
        if not row_norm:
            return False
        return (gid, pnum, target_slot, row_norm) in ledger_index

    if gid == "top_transfers":
        try:
            fee_val = float(item.get("fee_amount") or 0)
        except (TypeError, ValueError):
            fee_val = 0.0
        if fee_val <= 0:
            return False, f"Invalid fee_amount '{item.get('fee_amount')}' for [{gid} #{pnum}]"

        day_rows = [rows[idx] for idx in day_indices]
        already_present = any(
            _row_matches_override_player(r, norm_incoming_pid, norm_override_names)
            for r in day_rows
        )
        ledger_slots = ["transfers"]
        if not already_present:
            existing_fees = []
            for r in day_rows:
                try:
                    existing_fees.append(float(r.get("transfer_fee", 0) or 0))
                except (TypeError, ValueError):
                    existing_fees.append(0.0)
            if len(day_rows) >= 10 and existing_fees and fee_val < min(existing_fees):
                return (
                    False,
                    f"Transfer fee {fee_val} for '{player_name}' is below cutoff {min(existing_fees)}",
                )

            template_row = day_rows[0]
            year_raw = str(item.get("year") or "").strip()
            if re.fullmatch(r"\d{4}", year_raw):
                transfer_date = f"{year_raw}-07-01"
            elif re.fullmatch(r"\d{4}-\d{2}-\d{2}", year_raw):
                transfer_date = year_raw
            else:
                transfer_date = "2020-07-01"

            from_club = _canonicalize_override_club(item.get("from_club"), fallback="Unknown")
            new_row = {col: "" for col in fieldnames}
            new_row["game_day"] = str(pnum)
            new_row["player_name"] = canonical_player_name
            new_row["from_club_name"] = from_club
            new_row["transfer_fee"] = str(fee_val)
            new_row["transfer_date"] = transfer_date
            if "selected_club" in fieldnames:
                selected_club = str(template_row.get("selected_club") or "").strip()
                new_row["selected_club"] = selected_club
                new_row["to_club_name"] = _canonicalize_override_club(
                    item.get("to_club") or item.get("club"),
                    fallback=selected_club or "Unknown",
                )
            else:
                selected_nat = str(template_row.get("selected_nationality") or "").strip()
                new_row["selected_nationality"] = selected_nat
                if "nationality_name" in fieldnames:
                    new_row["nationality_name"] = (
                        str(item.get("nationality") or selected_nat).strip() or selected_nat
                    )
                new_row["to_club_name"] = _canonicalize_override_club(
                    item.get("to_club") or item.get("club"),
                    fallback="Unknown",
                )
            if "player_id" in fieldnames:
                new_row["player_id"] = (
                    "" if resolved_override_pid is None else str(resolved_override_pid).strip()
                )

            override_ledger_index = load_approved_override_index(ledger_path=effective_ledger_path)

            def _transfer_sort_key(r):
                try:
                    metric = float(r.get("transfer_fee", 0) or 0)
                except (TypeError, ValueError):
                    metric = 0.0
                if r is new_row:
                    priority = 1
                elif _is_protected_override_row(r, "transfers", override_ledger_index):
                    priority = 2
                else:
                    priority = 0
                return (metric, priority)

            combined = day_rows + [new_row]
            combined.sort(key=_transfer_sort_key, reverse=True)
            trimmed = combined[: len(day_indices)]
            if not any(
                _row_matches_override_player(r, norm_incoming_pid, norm_override_names)
                for r in trimmed
            ):
                return (
                    False,
                    f"Override '{player_name}' did not survive top-{len(day_indices)} cutoff for [{gid} #{pnum}]",
                )
            for pos, idx in enumerate(day_indices):
                rows[idx] = trimmed[pos]
            row_changed = True

    elif gid == "top_scorers":
        goals_val = _parse_positive_int(item.get("goals"))
        if goals_val is None:
            return False, f"Invalid goals '{item.get('goals')}' for [{gid} #{pnum}]"

        day_rows = [rows[idx] for idx in day_indices]
        already_present = any(
            _row_matches_override_player(r, norm_incoming_pid, norm_override_names)
            for r in day_rows
        )
        ledger_slots = ["scorers"]
        if not already_present:
            existing_goals = []
            for r in day_rows:
                try:
                    existing_goals.append(int(r.get("goals", 0) or 0))
                except (TypeError, ValueError):
                    existing_goals.append(0)
            if len(day_rows) >= 10 and existing_goals and goals_val < min(existing_goals):
                return (
                    False,
                    f"Goals {goals_val} for '{player_name}' is below cutoff {min(existing_goals)}",
                )

            template_row = day_rows[0]
            new_row = {col: "" for col in fieldnames}
            new_row["game_day"] = str(pnum)
            if "selected_target" in fieldnames:
                new_row["selected_target"] = template_row.get("selected_target", "")
            new_row["player_name"] = canonical_player_name
            if "club_name" in fieldnames:
                new_row["club_name"] = _canonicalize_override_club(
                    item.get("club") or item.get("to_club") or item.get("from_club"),
                    fallback="Unknown",
                )
            new_row["goals"] = str(goals_val)
            if "appearances" in fieldnames:
                new_row["appearances"] = str(item.get("appearances") or "").strip() or "0"
            if "nationality" in fieldnames:
                new_row["nationality"] = str(item.get("nationality") or "").strip()
            if "player_id" in fieldnames:
                new_row["player_id"] = (
                    "" if resolved_override_pid is None else str(resolved_override_pid).strip()
                )

            override_ledger_index = load_approved_override_index(ledger_path=effective_ledger_path)

            def _scorer_sort_key(r):
                try:
                    metric = int(r.get("goals", 0) or 0)
                except (TypeError, ValueError):
                    metric = 0
                if r is new_row:
                    priority = 1
                elif _is_protected_override_row(r, "scorers", override_ledger_index):
                    priority = 2
                else:
                    priority = 0
                return (metric, priority)

            combined = day_rows + [new_row]
            combined.sort(key=_scorer_sort_key, reverse=True)
            trimmed = combined[: len(day_indices)]
            if not any(
                _row_matches_override_player(r, norm_incoming_pid, norm_override_names)
                for r in trimmed
            ):
                return (
                    False,
                    f"Override '{player_name}' did not survive top-{len(day_indices)} cutoff for [{gid} #{pnum}]",
                )
            for pos, idx in enumerate(day_indices):
                rows[idx] = trimmed[pos]
            row_changed = True

    elif gid in ("passport_fc", "player_chain"):
        step_num = _parse_positive_int(item.get("step_number") or item.get("stepNumber"))
        if step_num is None:
            return False, f"Missing required step_number for [{gid} #{pnum}] '{player_name}'"

        exact_step_indices = [
            idx
            for idx in day_indices
            if _parse_positive_int(rows[idx].get("step_number")) == step_num
        ]
        if not exact_step_indices:
            return False, f"No row found for [{gid} #{pnum}] step {step_num}"

        if gid == "player_chain":
            target_step_pairs = sorted(
                (
                    (_parse_positive_int(rows[idx].get("step_number")), idx)
                    for idx in day_indices
                    if _parse_positive_int(rows[idx].get("step_number")) is not None
                    and 1 <= _parse_positive_int(rows[idx].get("step_number")) <= step_num
                ),
                key=lambda pair: pair[0],
            )
            step_indices = [idx for _, idx in target_step_pairs]
            ledger_slots = [f"step:{s}" for s in range(1, step_num + 1)]
        else:
            step_indices = exact_step_indices
            ledger_slots = [f"step:{step_num}"]

        for idx in step_indices:
            r = rows[idx]
            row_step = _parse_positive_int(r.get("step_number")) or step_num
            try:
                existing_list = json.loads(r.get("valid_players", "[]"))
                if not isinstance(existing_list, list):
                    return False, f"Malformed valid_players list in [{gid} #{pnum}] step {row_step}"
            except Exception:
                return False, f"Malformed JSON in valid_players for [{gid} #{pnum}] step {row_step}"

            prev_valid_players = r.get("valid_players", "")
            prev_valid_ids = r.get("valid_player_ids", "")
            prev_pool_size = r.get("pool_size", "")
            new_list, new_ids = _dedupe_pool_entries_with_ids(
                r,
                fieldnames,
                "valid_player_ids",
                existing_list,
                canonical_player_name,
                resolved_override_pid,
            )
            r["valid_players"] = json.dumps(new_list, ensure_ascii=False)
            if new_ids is not None:
                r["valid_player_ids"] = json.dumps(new_ids, ensure_ascii=False)
            if gid == "passport_fc" and "pool_size" in fieldnames:
                r["pool_size"] = str(len(new_list))
            if (
                r.get("valid_players", "") != prev_valid_players
                or r.get("valid_player_ids", "") != prev_valid_ids
                or r.get("pool_size", "") != prev_pool_size
            ):
                row_changed = True

    elif gid == "this_and_that":
        ledger_slots = ["answer_names"]
        resolved_pid = resolved_override_pid
        norm_resolved_pid = norm_incoming_pid

        for idx in day_indices:
            r = rows[idx]
            try:
                existing_list = json.loads(r.get("answer_names", "[]"))
                if not isinstance(existing_list, list):
                    return False, f"Malformed answer_names list in [{gid} #{pnum}]"
            except Exception:
                return False, f"Malformed JSON in answer_names for [{gid} #{pnum}]"

            new_list, new_ids = _dedupe_pool_entries_with_ids(
                r,
                fieldnames,
                "valid_player_ids",
                existing_list,
                canonical_player_name,
                resolved_pid,
            )
            max_tat_answers = max_answers_for_category(r.get("category", ""))
            if not (4 <= len(new_list) <= max_tat_answers):
                return (
                    False,
                    f"This & That pool size {len(new_list)} outside allowed [4, {max_tat_answers}] range for [{gid} #{pnum}]",
                )
            prev_answer_names = r.get("answer_names", "")
            prev_valid_ids = r.get("valid_player_ids", "")
            prev_total = r.get("total_answers", "")
            prev_details = r.get("answer_details", "")
            r["answer_names"] = json.dumps(new_list, ensure_ascii=False)
            if new_ids is not None:
                r["valid_player_ids"] = json.dumps(new_ids, ensure_ascii=False)
            if "total_answers" in fieldnames:
                r["total_answers"] = str(len(new_list))
            if "answer_details" in fieldnames and r.get("answer_details"):
                try:
                    details = json.loads(r.get("answer_details", "[]"))
                    if isinstance(details, list):
                        has_detail = any(
                            isinstance(d, dict)
                            and (
                                (
                                    norm_resolved_pid is not None
                                    and d.get("player_id") is not None
                                    and str(normalize_entity_id(d.get("player_id")))
                                    == str(norm_resolved_pid)
                                )
                                or (
                                    (norm_resolved_pid is None or d.get("player_id") is None)
                                    and normalize_str(str(d.get("name", ""))) in norm_override_names
                                )
                            )
                            for d in details
                        )
                        if not has_detail:
                            detail_nat = str(item.get("nationality") or "").strip()
                            detail_pos = ""
                            detail_mv = 0
                            cat_rec = _resolve_catalog_player_record(resolved_pid)
                            if isinstance(cat_rec, dict):
                                from scripts.enrich_player_market_values import (
                                    to_macro_pos as _to_macro_pos,
                                )

                                cat_nat = normalize_nationality(
                                    str(cat_rec.get("Nationality") or "").strip()
                                )
                                if cat_nat:
                                    detail_nat = cat_nat
                                raw_cat_pos = str(cat_rec.get("Position") or "").strip()
                                cat_pos = _to_macro_pos(raw_cat_pos)
                                detail_pos = (
                                    cat_pos if cat_pos and cat_pos != "Player" else raw_cat_pos
                                )
                                try:
                                    detail_mv = int(cat_rec.get("MarketValue") or 0)
                                except (TypeError, ValueError):
                                    detail_mv = 0
                            detail_entry = {
                                "name": canonical_player_name,
                                "nationality": detail_nat,
                                "position": detail_pos,
                                "market_value": detail_mv,
                                "detail_a": r.get("statement_a", ""),
                                "detail_b": r.get("statement_b", ""),
                                "detail_a_es": r.get("statement_a_es", ""),
                                "detail_b_es": r.get("statement_b_es", ""),
                            }
                            if resolved_pid is not None:
                                detail_entry["player_id"] = resolved_pid
                            details.append(detail_entry)
                            r["answer_details"] = json.dumps(details, ensure_ascii=False)
                except Exception:
                    pass
            if (
                r.get("answer_names", "") != prev_answer_names
                or r.get("valid_player_ids", "") != prev_valid_ids
                or r.get("total_answers", "") != prev_total
                or r.get("answer_details", "") != prev_details
            ):
                row_changed = True

    elif gid == "anyone_but":
        target_tables = _parse_override_table_numbers(
            item.get("table_numbers"), item.get("table_number")
        )
        if not target_tables:
            return (
                False,
                f"Missing required table_number/table_numbers for [{gid} #{pnum}] '{player_name}'",
            )

        table_row_map = {}
        for idx in day_indices:
            tnum = _parse_positive_int(rows[idx].get("table_number"))
            if tnum is not None:
                table_row_map[tnum] = idx

        missing_tables = [t for t in target_tables if t not in table_row_map]
        if missing_tables:
            return (
                False,
                f"Table number(s) {missing_tables} not found for [{gid} #{pnum}]",
            )

        ledger_slots = [f"table:{tnum}" for tnum in target_tables]

        for tnum in target_tables:
            r = rows[table_row_map[tnum]]
            try:
                existing_list = json.loads(r.get("answers", "[]"))
                if not isinstance(existing_list, list):
                    return False, f"Malformed answers list in [{gid} #{pnum}] table {tnum}"
            except Exception:
                return False, f"Malformed JSON in answers for [{gid} #{pnum}] table {tnum}"

            prev_answers = r.get("answers", "")
            prev_answer_ids = r.get("answer_player_ids", "")
            prev_count = r.get("answer_count", "")
            new_list, new_ids = _dedupe_pool_entries_with_ids(
                r,
                fieldnames,
                "answer_player_ids",
                existing_list,
                canonical_player_name,
                resolved_override_pid,
            )
            r["answers"] = json.dumps(new_list, ensure_ascii=False)
            if new_ids is not None:
                r["answer_player_ids"] = json.dumps(new_ids, ensure_ascii=False)
            if "answer_count" in fieldnames:
                r["answer_count"] = str(len(new_list))
            if (
                r.get("answers", "") != prev_answers
                or r.get("answer_player_ids", "") != prev_answer_ids
                or r.get("answer_count", "") != prev_count
            ):
                row_changed = True

    elif gid == "club_connect":
        canonical_club = _resolve_verified_club_name(player_name)
        if not canonical_club:
            return (
                False,
                f"Unknown club '{player_name}' not found in all_clubs.json for [{gid} #{pnum}]",
            )
        if "accepted_clubs" not in fieldnames:
            fieldnames = list(fieldnames) + ["accepted_clubs"]
        norm_canon = normalize_str(canonical_club)
        ledger_slots = ["accepted_clubs"]
        ledger_canonical_name = canonical_club
        for idx in day_indices:
            r = rows[idx]
            raw_acc = str(r.get("accepted_clubs") or "").strip()
            if raw_acc:
                try:
                    existing_clubs = json.loads(raw_acc)
                    if not isinstance(existing_clubs, list):
                        return False, f"Malformed accepted_clubs list in [{gid} #{pnum}]"
                except Exception:
                    return False, f"Malformed JSON in accepted_clubs for [{gid} #{pnum}]"
            else:
                existing_clubs = []
            already_has = any(normalize_str(str(c)) == norm_canon for c in existing_clubs)
            if not already_has:
                existing_clubs.append(canonical_club)
                row_changed = True
            r["accepted_clubs"] = json.dumps(existing_clubs, ensure_ascii=False)

    elif gid == "transfer_destination":
        step_num = _parse_positive_int(item.get("step_number") or item.get("stepNumber"))
        if step_num is None:
            return False, f"Missing required step_number for [{gid} #{pnum}] '{player_name}'"
        if step_num > len(day_indices):
            return (
                False,
                f"Invalid step_number {step_num} for [{gid} #{pnum}] (only {len(day_indices)} transfer step(s))",
            )
        canonical_club = _resolve_verified_club_name(player_name)
        if not canonical_club:
            return (
                False,
                f"Unknown club '{player_name}' not found in all_clubs.json for [{gid} #{pnum}]",
            )
        # load_transfer_destination reverses chronological CSV rows so Step 1 is the most recent transfer
        target_idx = day_indices[len(day_indices) - step_num]
        r = rows[target_idx]
        if "accepted_clubs" not in fieldnames:
            fieldnames = list(fieldnames) + ["accepted_clubs"]
        raw_acc = str(r.get("accepted_clubs") or "").strip()
        if raw_acc:
            try:
                existing_clubs = json.loads(raw_acc)
                if not isinstance(existing_clubs, list):
                    return (
                        False,
                        f"Malformed accepted_clubs list in [{gid} #{pnum}] step {step_num}",
                    )
            except Exception:
                return (
                    False,
                    f"Malformed JSON in accepted_clubs for [{gid} #{pnum}] step {step_num}",
                )
        else:
            existing_clubs = []
        norm_canon = normalize_str(canonical_club)
        ledger_slots = [f"step:{step_num}"]
        ledger_canonical_name = canonical_club
        already_has = any(normalize_str(str(c)) == norm_canon for c in existing_clubs)
        if not already_has:
            existing_clubs.append(canonical_club)
            row_changed = True
        r["accepted_clubs"] = json.dumps(existing_clubs, ensure_ascii=False)

    if not row_changed:
        return True, f"Already present in {csv_path} [{gid} #{pnum}] '{player_name}'"

    # Atomically write updated CSV and ledger, then re-validate deterministically
    if not ledger_player_id and not is_club_override and resolved_override_pid is not None:
        ledger_player_id = str(resolved_override_pid).strip()

    now_iso = datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    ledger_entries = []
    for slot in ledger_slots:
        entry = {
            "gameId": gid,
            "puzzleNum": pnum,
            "puzzleId": str(item.get("puzzleId") or pnum),
            "target_slot": slot,
            "player_name": ledger_player_name,
            "normalized_player_name": _normalize_override_ledger_name(ledger_player_name),
            "canonical_name": ledger_canonical_name,
            "normalized_canonical_name": _normalize_override_ledger_name(ledger_canonical_name),
            "applied_at": now_iso,
        }
        if ledger_player_id:
            entry["player_id"] = ledger_player_id
        if item.get("rowIndex") is not None:
            entry["rowIndex"] = item.get("rowIndex")
        ledger_entries.append(entry)

    def _rollback_override_writes():
        _atomic_write_bytes(csv_path, original_bytes)
        if ledger_changed:
            if original_ledger_bytes is None:
                if os.path.exists(effective_ledger_path):
                    try:
                        os.unlink(effective_ledger_path)
                    except OSError:
                        pass
            else:
                _atomic_write_bytes(effective_ledger_path, original_ledger_bytes)

    _atomic_write_csv(csv_path, fieldnames, rows)
    ledger_changed = False
    original_ledger_bytes = None
    try:
        ledger_changed, original_ledger_bytes = record_approved_override_ledger_entries(
            ledger_entries, ledger_path=effective_ledger_path
        )
        check_verifier = PuzzleVerifier(
            fix_mode=False,
            dry_run=True,
            check_pool_parity=False,
            override_ledger_path=effective_ledger_path,
        )
        check_verifier.run_deterministic_audit(gid, pnum)
        errors = [i for i in check_verifier.issues if i["severity"] == "ERROR"]
    except Exception as exc:
        _rollback_override_writes()
        return (
            False,
            f"Deterministic re-validation crashed after override (rolled back): {type(exc).__name__}: {exc}",
        )

    if errors:
        _rollback_override_writes()
        return (
            False,
            f"Deterministic re-validation failed after override (rolled back): {errors[0]['message']}",
        )

    if recompile:
        if games_by_id is None and os.path.exists(GAMES_JSON):
            with open(GAMES_JSON, encoding="utf-8") as gf:
                games_by_id = {g["id"]: g for g in json.load(gf)}
        gcfg = (games_by_id or {}).get(gid)
        if gcfg:
            recompile_scheduled_days_for_content_id(gcfg, pnum)

    return True, f"Applied override '{player_name}' to {csv_path} [{gid} #{pnum}]"


def _short_sha256_pack(raw_bytes, length=12):
    """Matches scripts.build_league_packs._short_sha256 exactly."""
    return hashlib.sha256(raw_bytes).hexdigest()[:length]


def _serialize_compact_pack_json(obj):
    """Matches scripts.build_league_packs._serialize_compact_json exactly."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _get_valid_league_slugs():
    from scripts import build_content_hubs

    return {
        cfg["slug"]
        for cfg in (*build_content_hubs.LEAGUE_CONFIGS, *build_content_hubs.LATAM_LEAGUE_CONFIGS)
    }


def _dedupe_pack_pool_list(existing_names, existing_ids, add_name, add_pid, *, sort_pairs=False):
    """(player_id, normalized_name)-aware dedupe for league pack JSON arrays.

    Returns (new_names, new_ids_or_None).
    """
    has_ids = isinstance(existing_ids, list)
    seen_keys = set()
    seen_norms = set()
    pairs = []

    def _clean(raw):
        return INVISIBLE_UNICODE_RE.sub("", str(raw or "")).strip()

    for idx, raw_name in enumerate(existing_names or []):
        clean = _clean(raw_name)
        if not clean:
            continue
        norm_name = normalize_str(clean)
        if not norm_name:
            continue
        pid = None
        if has_ids:
            raw_id = existing_ids[idx] if idx < len(existing_ids) else None
            pid = normalize_entity_id(raw_id)
            if pid is None:
                pid = normalize_entity_id(_resolve_catalog_player_id(clean))
        key = ("id", str(pid)) if (has_ids and pid is not None) else ("name", norm_name)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        seen_norms.add(norm_name)
        pairs.append((clean, pid))

    clean_add = _clean(add_name)
    norm_add = normalize_str(clean_add) if clean_add else ""
    if clean_add and norm_add:
        norm_add_pid = normalize_entity_id(add_pid) if has_ids else None
        if has_ids and norm_add_pid is not None:
            add_key = ("id", str(norm_add_pid))
            if add_key not in seen_keys:
                seen_keys.add(add_key)
                seen_norms.add(norm_add)
                pairs.append((clean_add, norm_add_pid))
        else:
            if norm_add not in seen_norms:
                seen_keys.add(("name", norm_add))
                seen_norms.add(norm_add)
                pairs.append((clean_add, None))

    if sort_pairs:
        if has_ids:
            pairs.sort(key=lambda pair: (pair[0], str(pair[1])))
        else:
            pairs.sort(key=lambda pair: pair[0])

    new_names = [p[0] for p in pairs]
    new_ids = [p[1] for p in pairs] if has_ids else None
    return new_names, new_ids


def _patch_compact_player_chain_pool(pool_payload, existing_names, add_name, add_pid):
    """Patches a compact player_chain step-0 pool and its lazy name pool identically
    to fetch_daily.build_compact_player_chain_step.

    Returns (changed, pool_id, pool_hash, pool_bytes, name_pool_id, name_pool_hash, name_pool_bytes).
    """
    from fetch_daily import normalize_player_name

    # Decode delta-encoded sorted numeric IDs
    numeric_ids = []
    acc = 0
    for delta in pool_payload.get("valid_id_deltas") or []:
        acc += int(delta)
        numeric_ids.append(acc)
    custom_ids = [str(c) for c in (pool_payload.get("valid_custom_ids") or []) if str(c)]
    no_id_names = [str(n) for n in (pool_payload.get("valid_names_no_id") or []) if str(n)]

    if isinstance(existing_names, dict):
        names_list = list(existing_names.get("names") or [])
    elif isinstance(existing_names, list):
        names_list = list(existing_names)
    else:
        names_list = []

    clean_add = INVISIBLE_UNICODE_RE.sub("", str(add_name or "")).strip()
    norm_add_pid = normalize_entity_id(add_pid)
    norm_add_name = normalize_player_name(clean_add) or clean_add.lower()

    changed = False
    if norm_add_pid is not None:
        pid_str = str(norm_add_pid).strip()
        if pid_str.isdigit():
            num_id = int(pid_str)
            if num_id not in set(numeric_ids):
                numeric_ids.append(num_id)
                changed = True
        elif pid_str:
            if pid_str not in set(custom_ids):
                custom_ids.append(pid_str)
                changed = True
    else:
        existing_no_id_norms = {normalize_player_name(n) or n.lower() for n in no_id_names}
        if clean_add and norm_add_name not in existing_no_id_norms:
            no_id_names.append(clean_add)
            changed = True

    existing_display_norms = {normalize_player_name(n) or n.lower() for n in names_list}
    if clean_add and norm_add_name not in existing_display_norms:
        names_list.append(clean_add)
        names_list.sort()
        changed = True

    if not changed:
        old_bytes = _serialize_compact_pack_json(pool_payload)
        old_hash = _short_sha256_pack(old_bytes)
        old_name_ref = pool_payload.get("valid_names_pool") or {}
        old_name_bytes = _serialize_compact_pack_json(existing_names)
        return (
            False,
            f"pc_{old_hash}",
            old_hash,
            old_bytes,
            old_name_ref.get("id"),
            old_name_ref.get("v"),
            old_name_bytes,
        )

    numeric_ids.sort()
    custom_ids.sort()
    no_id_names.sort()

    valid_id_deltas = []
    prev_id = 0
    for num_id in numeric_ids:
        valid_id_deltas.append(num_id - prev_id)
        prev_id = num_id

    name_pool_bytes = _serialize_compact_pack_json(names_list)
    name_pool_hash = _short_sha256_pack(name_pool_bytes)
    name_pool_id = f"pc_names_{name_pool_hash}"

    compact_fields = {
        "valid_id_deltas": valid_id_deltas,
        "valid_players_count": len(names_list),
        "valid_names_pool": {"id": name_pool_id, "v": name_pool_hash},
    }
    if custom_ids:
        compact_fields["valid_custom_ids"] = custom_ids
    if no_id_names:
        compact_fields["valid_names_no_id"] = no_id_names

    pool_bytes = _serialize_compact_pack_json(compact_fields)
    pool_hash = _short_sha256_pack(pool_bytes)
    pool_id = f"pc_{pool_hash}"
    return True, pool_id, pool_hash, pool_bytes, name_pool_id, name_pool_hash, name_pool_bytes


def apply_override_to_league_puzzle_data(
    gid,
    pdata,
    item,
    *,
    canonical_player_name=None,
    resolved_override_pid=None,
    canonical_club=None,
    override_ledger_index=None,
    puzzle_id="",
    target_slot=None,
):
    """Apply a single validated override to a canonicalized league pack puzzle `data` dict.

    Shared by both in-place patching (`apply_approved_override_to_league_pack`) and full
    rebuilds (`scripts/build_league_packs.py:build_all_league_pack_files`) so both paths
    produce byte-identical chunk and manifest hashes.

    Returns `(ok: bool, changed: bool, message: str, ledger_slots: list[str], replay_data: dict)`.
    """
    if not isinstance(pdata, dict):
        return False, False, f"Malformed puzzle data for [{gid} {puzzle_id}]", [], {}

    raw_player_name = str(item.get("player_name") or "").strip()
    if not raw_player_name and gid == "club_connect":
        raw_player_name = str(
            item.get("club") or item.get("to_club") or item.get("from_club") or ""
        ).strip()
    elif not raw_player_name and gid == "transfer_destination":
        raw_player_name = str(item.get("from_club") or item.get("club") or "").strip()

    is_club_override = gid in ("club_connect", "transfer_destination")
    if is_club_override:
        if canonical_club is None:
            canonical_club = _resolve_verified_club_name(
                item.get("canonical_name") or raw_player_name
            )
        if not canonical_club:
            return (
                False,
                False,
                f"Unknown club '{raw_player_name}' not found in all_clubs.json for [{gid} {puzzle_id}]",
                [],
                {},
            )
    else:
        if canonical_player_name is None:
            canonical_player_name, resolved_override_pid = _canonicalize_override_player(
                item, raw_player_name
            )
        if not canonical_player_name:
            return False, False, f"Empty player_name for [{gid} {puzzle_id}]", [], {}

    norm_override_names = {
        n for n in (normalize_str(raw_player_name), normalize_str(canonical_player_name or "")) if n
    }
    norm_incoming_pid = normalize_entity_id(resolved_override_pid)
    replay_data = {}

    def _is_protected(entry_name, slot):
        if not override_ledger_index or not puzzle_id:
            return False
        rn = _normalize_override_ledger_name(entry_name)
        return bool(rn and (gid, puzzle_id, slot, rn) in override_ledger_index)

    if gid == "top_transfers":
        try:
            fee_val = float(item.get("fee_amount") or 0)
        except (TypeError, ValueError):
            fee_val = 0.0
        if fee_val <= 0:
            return (
                False,
                False,
                f"Invalid fee_amount '{item.get('fee_amount')}' for [{gid} {puzzle_id}]",
                [],
                {},
            )

        transfers = pdata.get("transfers")
        if not isinstance(transfers, list) or not transfers:
            return False, False, f"Missing transfers list for [{gid} {puzzle_id}]", [], {}

        already_present = any(
            _row_matches_override_player(t, norm_incoming_pid, norm_override_names)
            for t in transfers
            if isinstance(t, dict)
        )
        year_raw = str(item.get("year") or "").strip()
        if re.fullmatch(r"\d{4}", year_raw):
            transfer_date = f"{year_raw}-07-01"
        elif re.fullmatch(r"\d{4}-\d{2}-\d{2}", year_raw):
            transfer_date = year_raw
        else:
            transfer_date = "2020-07-01"

        from_club = _canonicalize_override_club(item.get("from_club"), fallback="Unknown")
        mode = str(pdata.get("mode") or "club").strip()
        default_to_club = str(pdata.get("name") or "").strip() if mode == "club" else ""
        to_club = _canonicalize_override_club(
            item.get("to_club") or item.get("club"),
            fallback=default_to_club or "Unknown",
        )
        replay_data = {
            "fee_amount": fee_val,
            "from_club": from_club,
            "to_club": to_club,
            "year": transfer_date,
        }
        if already_present:
            return (
                True,
                False,
                f"Already present in [{gid} {puzzle_id}]",
                ["transfers"],
                replay_data,
            )

        existing_fees = []
        for t in transfers:
            try:
                existing_fees.append(float(t.get("transfer_fee", 0) or 0))
            except (TypeError, ValueError):
                existing_fees.append(0.0)
        if len(transfers) >= 10 and existing_fees and fee_val < min(existing_fees):
            return (
                False,
                False,
                f"Transfer fee {fee_val} for '{canonical_player_name}' is below cutoff {min(existing_fees)}",
                [],
                {},
            )

        new_entry = {}
        if norm_incoming_pid is not None:
            new_entry["player_id"] = norm_incoming_pid
        new_entry["player_name"] = canonical_player_name
        new_entry["from_club_name"] = from_club
        new_entry["to_club_name"] = to_club
        new_entry["transfer_fee"] = str(fee_val)
        new_entry["transfer_date"] = transfer_date

        def _tt_sort_key(t):
            try:
                metric = float(t.get("transfer_fee", 0) or 0)
            except (TypeError, ValueError):
                metric = 0.0
            if t is new_entry:
                priority = 1
            elif _is_protected(t.get("player_name", ""), "transfers"):
                priority = 2
            else:
                priority = 0
            return (metric, priority)

        combined = list(transfers) + [new_entry]
        combined.sort(key=_tt_sort_key, reverse=True)
        trimmed = combined[: len(transfers)]
        if not any(
            _row_matches_override_player(t, norm_incoming_pid, norm_override_names) for t in trimmed
        ):
            return (
                False,
                False,
                f"Override '{canonical_player_name}' did not survive top-{len(transfers)} cutoff for [{gid} {puzzle_id}]",
                [],
                {},
            )
        pdata["transfers"] = trimmed
        return True, True, "Applied top_transfers override", ["transfers"], replay_data

    if gid == "top_scorers":
        goals_val = _parse_positive_int(item.get("goals"))
        if goals_val is None:
            return (
                False,
                False,
                f"Invalid goals '{item.get('goals')}' for [{gid} {puzzle_id}]",
                [],
                {},
            )

        scorers = pdata.get("scorers")
        if not isinstance(scorers, list) or not scorers:
            return False, False, f"Missing scorers list for [{gid} {puzzle_id}]", [], {}

        club_name = _canonicalize_override_club(
            item.get("club") or item.get("to_club") or item.get("from_club"),
            fallback="Unknown",
        )
        try:
            apps_val = int(str(item.get("appearances") or "0").strip() or "0")
        except (TypeError, ValueError):
            apps_val = 0
        nat_raw = str(item.get("nationality") or "").strip()
        if not nat_raw and norm_incoming_pid is not None:
            cat_rec = _resolve_catalog_player_record(norm_incoming_pid)
            if isinstance(cat_rec, dict):
                nat_raw = normalize_nationality(str(cat_rec.get("Nationality") or "").strip())
        elif nat_raw:
            nat_raw = normalize_nationality(nat_raw)

        replay_data = {
            "goals": goals_val,
            "club": club_name,
            "appearances": apps_val,
            "nationality": nat_raw,
        }
        already_present = any(
            _row_matches_override_player(s, norm_incoming_pid, norm_override_names)
            for s in scorers
            if isinstance(s, dict)
        )
        if already_present:
            return True, False, f"Already present in [{gid} {puzzle_id}]", ["scorers"], replay_data

        existing_goals = []
        for s in scorers:
            try:
                existing_goals.append(int(s.get("goals", 0) or 0))
            except (TypeError, ValueError):
                existing_goals.append(0)
        if len(scorers) >= 10 and existing_goals and goals_val < min(existing_goals):
            return (
                False,
                False,
                f"Goals {goals_val} for '{canonical_player_name}' is below cutoff {min(existing_goals)}",
                [],
                {},
            )

        new_entry = {}
        if norm_incoming_pid is not None:
            new_entry["player_id"] = norm_incoming_pid
        new_entry["player_name"] = canonical_player_name
        new_entry["club_name"] = club_name
        new_entry["goals"] = goals_val
        new_entry["appearances"] = apps_val
        new_entry["nationality"] = nat_raw

        def _ts_sort_key(s):
            try:
                metric = int(s.get("goals", 0) or 0)
            except (TypeError, ValueError):
                metric = 0
            if s is new_entry:
                priority = 1
            elif _is_protected(s.get("player_name", ""), "scorers"):
                priority = 2
            else:
                priority = 0
            return (metric, priority)

        combined = list(scorers) + [new_entry]
        combined.sort(key=_ts_sort_key, reverse=True)
        trimmed = combined[: len(scorers)]
        if not any(
            _row_matches_override_player(s, norm_incoming_pid, norm_override_names) for s in trimmed
        ):
            return (
                False,
                False,
                f"Override '{canonical_player_name}' did not survive top-{len(scorers)} cutoff for [{gid} {puzzle_id}]",
                [],
                {},
            )
        pdata["scorers"] = trimmed
        return True, True, "Applied top_scorers override", ["scorers"], replay_data

    if gid == "passport_fc":
        step_num = None
        if target_slot and str(target_slot).startswith("step:"):
            step_num = _parse_positive_int(str(target_slot).split(":", 1)[1])
        if step_num is None:
            step_num = _parse_positive_int(item.get("step_number") or item.get("stepNumber"))
        if step_num is None:
            return (
                False,
                False,
                f"Missing required step_number for [{gid} {puzzle_id}] '{canonical_player_name}'",
                [],
                {},
            )

        steps = pdata.get("steps")
        if not isinstance(steps, list):
            return False, False, f"Missing steps list for [{gid} {puzzle_id}]", [], {}

        target_steps = [
            st
            for st in steps
            if isinstance(st, dict) and _parse_positive_int(st.get("step_number")) == step_num
        ]
        if not target_steps:
            return False, False, f"No step {step_num} found for [{gid} {puzzle_id}]", [], {}

        changed = False
        for st in target_steps:
            existing_vp = st.get("valid_players")
            if not isinstance(existing_vp, list):
                return (
                    False,
                    False,
                    f"Malformed valid_players in [{gid} {puzzle_id}] step {step_num}",
                    [],
                    {},
                )
            existing_ids = (
                st.get("valid_player_ids") if isinstance(st.get("valid_player_ids"), list) else None
            )
            new_vp, new_ids = _dedupe_pack_pool_list(
                existing_vp, existing_ids, canonical_player_name, norm_incoming_pid
            )
            if new_vp != existing_vp or (new_ids is not None and new_ids != existing_ids):
                st["valid_players"] = new_vp
                if new_ids is not None:
                    st["valid_player_ids"] = new_ids
                st["pool_size"] = len(new_vp)
                changed = True
        return (
            True,
            changed,
            "Applied passport_fc override",
            [f"step:{step_num}"],
            {"step_number": step_num},
        )

    if gid == "player_chain":
        exact_slot_step = None
        if target_slot and str(target_slot).startswith("step:"):
            exact_slot_step = _parse_positive_int(str(target_slot).split(":", 1)[1])
        step_num = exact_slot_step or _parse_positive_int(
            item.get("step_number") or item.get("stepNumber")
        )
        if step_num is None:
            return (
                False,
                False,
                f"Missing required step_number for [{gid} {puzzle_id}] '{canonical_player_name}'",
                [],
                {},
            )

        steps = pdata.get("steps")
        if not isinstance(steps, list) or not steps:
            return False, False, f"Missing steps list for [{gid} {puzzle_id}]", [], {}

        step_by_num = {}
        for st in steps:
            if isinstance(st, dict):
                snum = _parse_positive_int(st.get("step_number"))
                if snum is not None:
                    step_by_num[snum] = st
        if step_num not in step_by_num:
            return False, False, f"No step {step_num} found for [{gid} {puzzle_id}]", [], {}

        if exact_slot_step is not None:
            target_step_nums = [exact_slot_step]
        else:
            target_step_nums = [s for s in sorted(step_by_num.keys()) if 1 <= s <= step_num]

        changed = False
        for snum in target_step_nums:
            st = step_by_num[snum]
            if isinstance(st.get("valid_players"), list):
                existing_vp = st["valid_players"]
                existing_ids = (
                    st.get("valid_player_ids")
                    if isinstance(st.get("valid_player_ids"), list)
                    else None
                )
                new_vp, new_ids = _dedupe_pack_pool_list(
                    existing_vp,
                    existing_ids,
                    canonical_player_name,
                    norm_incoming_pid,
                    sort_pairs=True,
                )
                if new_vp != existing_vp or (new_ids is not None and new_ids != existing_ids):
                    st["valid_players"] = new_vp
                    if new_ids is not None:
                        st["valid_player_ids"] = new_ids
                    changed = True
            elif isinstance(st.get("valid_players_pool"), dict):
                # Externalized step-0 pool is patched by apply_approved_override_to_league_pack
                continue
            else:
                return (
                    False,
                    False,
                    f"Malformed valid_players in [{gid} {puzzle_id}] step {snum}",
                    [],
                    {},
                )

        slots = [f"step:{s}" for s in target_step_nums]
        return True, changed, "Applied player_chain override", slots, {"step_number": step_num}

    if gid == "this_and_that":
        existing_names = pdata.get("answer_names")
        if not isinstance(existing_names, list):
            return False, False, f"Malformed answer_names list in [{gid} {puzzle_id}]", [], {}
        existing_ids = (
            pdata.get("valid_player_ids")
            if isinstance(pdata.get("valid_player_ids"), list)
            else None
        )
        new_names, new_ids = _dedupe_pack_pool_list(
            existing_names, existing_ids, canonical_player_name, norm_incoming_pid
        )
        from build_this_and_that_datasets import max_answers_for_category

        max_tat_answers = max_answers_for_category(pdata.get("category", ""))
        if not (4 <= len(new_names) <= max_tat_answers):
            return (
                False,
                False,
                f"This & That pool size {len(new_names)} outside allowed [4, {max_tat_answers}] range for [{gid} {puzzle_id}]",
                [],
                {},
            )

        changed = False
        if new_names != existing_names or (new_ids is not None and new_ids != existing_ids):
            pdata["answer_names"] = new_names
            if new_ids is not None:
                pdata["valid_player_ids"] = new_ids
            pdata["total_answers"] = len(new_names)
            changed = True

        details = pdata.get("answer_details")
        detail_nat = str(item.get("nationality") or "").strip()
        if isinstance(details, list):
            has_detail = any(
                isinstance(d, dict)
                and (
                    (
                        norm_incoming_pid is not None
                        and d.get("player_id") is not None
                        and str(normalize_entity_id(d.get("player_id"))) == str(norm_incoming_pid)
                    )
                    or (
                        (norm_incoming_pid is None or d.get("player_id") is None)
                        and normalize_str(str(d.get("name", ""))) in norm_override_names
                    )
                )
                for d in details
            )
            if not has_detail:
                detail_pos = ""
                detail_mv = 0
                cat_rec = _resolve_catalog_player_record(norm_incoming_pid)
                if isinstance(cat_rec, dict):
                    from scripts.enrich_player_market_values import to_macro_pos as _to_macro_pos

                    cat_nat = normalize_nationality(str(cat_rec.get("Nationality") or "").strip())
                    if cat_nat:
                        detail_nat = cat_nat
                    raw_cat_pos = str(cat_rec.get("Position") or "").strip()
                    cat_pos = _to_macro_pos(raw_cat_pos)
                    detail_pos = cat_pos if cat_pos and cat_pos != "Player" else raw_cat_pos
                    try:
                        detail_mv = int(cat_rec.get("MarketValue") or 0)
                    except (TypeError, ValueError):
                        detail_mv = 0
                detail_entry = {
                    "name": canonical_player_name,
                    "nationality": detail_nat,
                    "position": detail_pos,
                    "market_value": detail_mv,
                    "detail_a": pdata.get("statement_a", ""),
                    "detail_b": pdata.get("statement_b", ""),
                    "detail_a_es": pdata.get("statement_a_es", ""),
                    "detail_b_es": pdata.get("statement_b_es", ""),
                }
                if norm_incoming_pid is not None:
                    detail_entry["player_id"] = norm_incoming_pid
                details.append(detail_entry)
                changed = True

        if detail_nat:
            replay_data["nationality"] = detail_nat
        return True, changed, "Applied this_and_that override", ["answer_names"], replay_data

    if gid == "anyone_but":
        target_tables = []
        if target_slot and str(target_slot).startswith("table:"):
            tnum = _parse_positive_int(str(target_slot).split(":", 1)[1])
            if tnum is not None:
                target_tables = [tnum]
        if not target_tables:
            target_tables = _parse_override_table_numbers(
                item.get("table_numbers"), item.get("table_number")
            )
        if not target_tables:
            return (
                False,
                False,
                f"Missing required table_number/table_numbers for [{gid} {puzzle_id}] '{canonical_player_name}'",
                [],
                {},
            )

        tables = pdata.get("tables")
        if not isinstance(tables, list):
            return False, False, f"Missing tables list for [{gid} {puzzle_id}]", [], {}

        table_map = {}
        for tbl in tables:
            if isinstance(tbl, dict):
                tnum = _parse_positive_int(tbl.get("table_number"))
                if tnum is not None:
                    table_map[tnum] = tbl
        missing = [t for t in target_tables if t not in table_map]
        if missing:
            return (
                False,
                False,
                f"Table number(s) {missing} not found for [{gid} {puzzle_id}]",
                [],
                {},
            )

        changed = False
        for tnum in target_tables:
            tbl = table_map[tnum]
            existing_ans = tbl.get("answers")
            if not isinstance(existing_ans, list):
                return (
                    False,
                    False,
                    f"Malformed answers list in [{gid} {puzzle_id}] table {tnum}",
                    [],
                    {},
                )
            existing_ids = (
                tbl.get("answer_player_ids")
                if isinstance(tbl.get("answer_player_ids"), list)
                else None
            )
            new_ans, new_ids = _dedupe_pack_pool_list(
                existing_ans, existing_ids, canonical_player_name, norm_incoming_pid
            )
            if new_ans != existing_ans or (new_ids is not None and new_ids != existing_ids):
                tbl["answers"] = new_ans
                if new_ids is not None:
                    tbl["answer_player_ids"] = new_ids
                tbl["answer_count"] = len(new_ans)
                changed = True

        slots = [f"table:{t}" for t in target_tables]
        return True, changed, "Applied anyone_but override", slots, {"table_numbers": target_tables}

    if gid == "club_connect":
        existing_clubs = pdata.get("accepted_clubs")
        if existing_clubs is None:
            existing_clubs = []
        elif not isinstance(existing_clubs, list):
            return False, False, f"Malformed accepted_clubs list in [{gid} {puzzle_id}]", [], {}
        norm_canon = normalize_str(canonical_club)
        already_has = any(normalize_str(str(c)) == norm_canon for c in existing_clubs)
        if already_has:
            return True, False, f"Already present in [{gid} {puzzle_id}]", ["accepted_clubs"], {}
        new_clubs = list(existing_clubs) + [canonical_club]
        pdata["accepted_clubs"] = new_clubs
        return True, True, "Applied club_connect override", ["accepted_clubs"], {}

    if gid == "transfer_destination":
        step_num = None
        if target_slot and str(target_slot).startswith("step:"):
            step_num = _parse_positive_int(str(target_slot).split(":", 1)[1])
        if step_num is None:
            step_num = _parse_positive_int(item.get("step_number") or item.get("stepNumber"))
        if step_num is None:
            return (
                False,
                False,
                f"Missing required step_number for [{gid} {puzzle_id}] '{canonical_club}'",
                [],
                {},
            )
        transfers = pdata.get("transfers")
        if not isinstance(transfers, list) or not transfers:
            return False, False, f"Missing transfers list for [{gid} {puzzle_id}]", [], {}
        if step_num > len(transfers):
            return (
                False,
                False,
                f"Invalid step_number {step_num} for [{gid} {puzzle_id}] (only {len(transfers)} transfer step(s))",
                [],
                {},
            )
        tr = transfers[step_num - 1]
        if not isinstance(tr, dict):
            return (
                False,
                False,
                f"Malformed transfer entry at step {step_num} for [{gid} {puzzle_id}]",
                [],
                {},
            )
        existing_clubs = tr.get("accepted_clubs")
        if existing_clubs is None:
            existing_clubs = []
        elif not isinstance(existing_clubs, list):
            return (
                False,
                False,
                f"Malformed accepted_clubs list in [{gid} {puzzle_id}] step {step_num}",
                [],
                {},
            )
        norm_canon = normalize_str(canonical_club)
        already_has = any(normalize_str(str(c)) == norm_canon for c in existing_clubs)
        if already_has:
            return (
                True,
                False,
                f"Already present in [{gid} {puzzle_id}]",
                [f"step:{step_num}"],
                {"step_number": step_num},
            )
        tr["accepted_clubs"] = list(existing_clubs) + [canonical_club]
        return (
            True,
            True,
            "Applied transfer_destination override",
            [f"step:{step_num}"],
            {"step_number": step_num},
        )

    return False, False, f"Unsupported VAR override gameId '{gid}'", [], {}


def validate_patched_league_pack_entry(
    gid,
    slug,
    raw_id,
    chunk_path,
    manifest_path,
    chunk_idx,
    puzzle_idx_in_chunk,
    global_puzzle_idx,
    *,
    league_packs_root,
    name_pools_dir,
    is_club_override=False,
    resolved_override_pid=None,
    skip_override_player_check=False,
):
    """Deterministic validation of a patched league pack chunk, manifest, and shared pool(s).

    Returns a list of error strings (empty list means valid).
    """
    errors = []
    if not skip_override_player_check and not is_club_override:
        if (
            resolved_override_pid is None
            or _resolve_catalog_player_record(resolved_override_pid) is None
        ):
            errors.append(
                f"Override player not found in all_players.json catalog for [{gid} league:{slug}:{raw_id}]"
            )
            return errors

    try:
        with open(chunk_path, "rb") as cf:
            chunk_bytes = cf.read()
        chunk_data = json.loads(chunk_bytes.decode("utf-8"))
        with open(manifest_path, "rb") as mf:
            manifest = json.loads(mf.read().decode("utf-8"))
    except Exception as exc:
        return [f"Failed to read patched chunk or manifest: {exc}"]

    chunks_list = manifest.get("chunks")
    if not isinstance(chunks_list, list) or chunk_idx >= len(chunks_list):
        errors.append("Manifest chunks list missing or out of bounds")
        return errors
    actual_chunk_hash = _short_sha256_pack(chunk_bytes)
    if chunks_list[chunk_idx] != actual_chunk_hash:
        errors.append(
            f"Manifest chunk hash mismatch: expected {actual_chunk_hash}, got {chunks_list[chunk_idx]}"
        )

    manifest_core = {k: v for k, v in manifest.items() if k != "version"}
    expected_version = _short_sha256_pack(_serialize_compact_pack_json(manifest_core))
    if manifest.get("version") != expected_version:
        errors.append(
            f"Manifest version hash mismatch: expected {expected_version}, got {manifest.get('version')}"
        )

    puzzles = chunk_data.get("puzzles")
    if not isinstance(puzzles, list) or puzzle_idx_in_chunk >= len(puzzles):
        errors.append("Patched puzzle entry missing from chunk")
        return errors

    entry = puzzles[puzzle_idx_in_chunk]
    pdata = entry.get("data") if isinstance(entry, dict) else None
    if not isinstance(pdata, dict):
        errors.append("Patched puzzle entry has invalid data dict")
        return errors

    if gid == "top_transfers":
        transfers = pdata.get("transfers")
        if not isinstance(transfers, list) or not transfers:
            errors.append("top_transfers missing transfers list")
        else:
            prev_fee = None
            for idx, tr in enumerate(transfers):
                try:
                    fee = float(tr.get("transfer_fee", 0) or 0)
                except (TypeError, ValueError):
                    fee = 0.0
                if fee <= 0:
                    errors.append(f"top_transfers[{idx}] has non-positive fee")
                if prev_fee is not None and fee > prev_fee:
                    errors.append("top_transfers not sorted descending by transfer_fee")
                prev_fee = fee
                if not str(tr.get("player_name") or "").strip():
                    errors.append(f"top_transfers[{idx}] missing player_name")

    elif gid == "top_scorers":
        scorers = pdata.get("scorers")
        if not isinstance(scorers, list) or not scorers:
            errors.append("top_scorers missing scorers list")
        else:
            prev_goals = None
            for idx, sc in enumerate(scorers):
                try:
                    goals = int(sc.get("goals", 0) or 0)
                except (TypeError, ValueError):
                    goals = 0
                if goals <= 0:
                    errors.append(f"top_scorers[{idx}] has non-positive goals")
                if prev_goals is not None and goals > prev_goals:
                    errors.append("top_scorers not sorted descending by goals")
                prev_goals = goals
                if not str(sc.get("player_name") or "").strip():
                    errors.append(f"top_scorers[{idx}] missing player_name")

    elif gid == "passport_fc":
        for st in pdata.get("steps") or []:
            vp = st.get("valid_players")
            if not isinstance(vp, list) or not vp:
                errors.append(f"passport_fc step {st.get('step_number')} has empty valid_players")
            elif st.get("pool_size") != len(vp):
                errors.append(f"passport_fc step {st.get('step_number')} pool_size mismatch")
            if isinstance(st.get("valid_player_ids"), list) and len(st["valid_player_ids"]) != len(
                vp
            ):
                errors.append(
                    f"passport_fc step {st.get('step_number')} valid_player_ids length mismatch"
                )

    elif gid == "player_chain":
        steps = pdata.get("steps") or []
        if not steps:
            errors.append("player_chain missing steps")
        else:
            st0 = steps[0]
            pool_ref = st0.get("valid_players_pool")
            if not isinstance(pool_ref, dict) or not pool_ref.get("id") or not pool_ref.get("v"):
                errors.append("player_chain step 0 missing valid_players_pool reference")
            else:
                pool_id = pool_ref["id"]
                pool_path = os.path.join(league_packs_root, "_pools", f"{pool_id}.json")
                if not os.path.isfile(pool_path):
                    errors.append(f"Missing player_chain pool file {pool_path}")
                else:
                    with open(pool_path, "rb") as pf:
                        p_bytes = pf.read()
                    if _short_sha256_pack(p_bytes) != pool_ref["v"]:
                        errors.append(f"Pool hash mismatch for {pool_id}")
                    p_obj = json.loads(p_bytes.decode("utf-8"))
                    if p_obj.get("valid_players_count", 0) <= 0:
                        errors.append(f"Empty compact pool {pool_id}")
                    n_ref = p_obj.get("valid_names_pool")
                    if not isinstance(n_ref, dict) or not n_ref.get("id"):
                        errors.append(f"Missing valid_names_pool in {pool_id}")
                    else:
                        np_path = os.path.join(name_pools_dir, f"{n_ref['id']}.json")
                        if not os.path.isfile(np_path):
                            errors.append(f"Missing lazy name pool {np_path}")
                        else:
                            with open(np_path, "rb") as npf:
                                np_bytes = npf.read()
                            if _short_sha256_pack(np_bytes) != n_ref.get("v"):
                                errors.append(f"Lazy name pool hash mismatch for {n_ref['id']}")
                puzzle_pools = manifest.get("puzzle_pools") or []
                if (
                    global_puzzle_idx >= len(puzzle_pools)
                    or puzzle_pools[global_puzzle_idx] != pool_id
                ):
                    errors.append("Manifest puzzle_pools mismatch for patched player_chain entry")
                if (manifest.get("pools") or {}).get(pool_id) != pool_ref["v"]:
                    errors.append("Manifest pools map missing patched pool hash")

            # Verify steps 1+ alignment
            for st in steps[1:]:
                vp = st.get("valid_players")
                if not isinstance(vp, list) or not vp:
                    errors.append(
                        f"player_chain step {st.get('step_number')} has empty valid_players"
                    )
                elif isinstance(st.get("valid_player_ids"), list) and len(
                    st["valid_player_ids"]
                ) != len(vp):
                    errors.append(
                        f"player_chain step {st.get('step_number')} valid_player_ids length mismatch"
                    )

    elif gid == "this_and_that":
        from build_this_and_that_datasets import max_answers_for_category

        ans = pdata.get("answer_names")
        max_tat = max_answers_for_category(pdata.get("category", ""))
        if not isinstance(ans, list) or not (4 <= len(ans) <= max_tat):
            errors.append(f"this_and_that answer_names count out of bounds [4, {max_tat}]")
        elif pdata.get("total_answers") != len(ans):
            errors.append("this_and_that total_answers mismatch")
        if isinstance(pdata.get("valid_player_ids"), list) and len(
            pdata["valid_player_ids"]
        ) != len(ans):
            errors.append("this_and_that valid_player_ids length mismatch")

    elif gid == "anyone_but":
        excl_name = normalize_str(str(pdata.get("excluded_player") or ""))
        excl_pid = normalize_entity_id(pdata.get("excluded_player_id"))
        for tbl in pdata.get("tables") or []:
            ans = tbl.get("answers")
            if not isinstance(ans, list) or not ans:
                errors.append(f"anyone_but table {tbl.get('table_number')} has empty answers")
                continue
            if tbl.get("answer_count") != len(ans):
                errors.append(f"anyone_but table {tbl.get('table_number')} answer_count mismatch")
            ans_ids = tbl.get("answer_player_ids")
            if isinstance(ans_ids, list) and len(ans_ids) != len(ans):
                errors.append(
                    f"anyone_but table {tbl.get('table_number')} answer_player_ids length mismatch"
                )
            for idx, name in enumerate(ans):
                pid = (
                    normalize_entity_id(ans_ids[idx])
                    if isinstance(ans_ids, list) and idx < len(ans_ids)
                    else None
                )
                if (excl_pid is not None and pid is not None and str(pid) == str(excl_pid)) or (
                    excl_pid is None and excl_name and normalize_str(str(name)) == excl_name
                ):
                    errors.append(
                        f"anyone_but table {tbl.get('table_number')} contains excluded player '{pdata.get('excluded_player')}'"
                    )

    elif gid == "club_connect":
        if not str(pdata.get("club") or "").strip():
            errors.append("club_connect missing club")
        for c in pdata.get("accepted_clubs") or []:
            if not _resolve_verified_club_name(c):
                errors.append(f"club_connect unverified accepted_club '{c}'")

    elif gid == "transfer_destination":
        transfers = pdata.get("transfers")
        if not isinstance(transfers, list) or not transfers:
            errors.append("transfer_destination missing transfers")
        else:
            for idx, tr in enumerate(transfers):
                for c in tr.get("accepted_clubs") or []:
                    if not _resolve_verified_club_name(c):
                        errors.append(
                            f"transfer_destination step {idx + 1} unverified accepted_club '{c}'"
                        )

    elif gid == "played_with":
        if not str(pdata.get("mystery_player") or "").strip():
            errors.append("played_with missing mystery_player")
        steps = pdata.get("steps")
        if not isinstance(steps, list) or not steps:
            errors.append("played_with missing steps")
        else:
            for idx, st in enumerate(steps):
                if not isinstance(st, dict) or not str(st.get("teammate_name") or "").strip():
                    errors.append(f"played_with step {idx + 1} missing teammate_name")
                apps = st.get("appearances_together") if isinstance(st, dict) else None
                if apps is not None:
                    try:
                        if int(apps) <= 0:
                            errors.append(
                                f"played_with step {idx + 1} has non-positive appearances_together"
                            )
                    except (TypeError, ValueError):
                        errors.append(
                            f"played_with step {idx + 1} has invalid appearances_together"
                        )

    elif gid == "linem_up":
        if not str(pdata.get("home_club_name") or "").strip():
            errors.append("linem_up missing home_club_name")
        if not str(pdata.get("away_club_name") or "").strip():
            errors.append("linem_up missing away_club_name")
        for side_key in ("home_lineup", "away_lineup"):
            lineup = pdata.get(side_key)
            if not isinstance(lineup, list) or not lineup:
                errors.append(f"linem_up missing {side_key}")
            else:
                for idx, pl in enumerate(lineup):
                    if not isinstance(pl, dict) or not str(pl.get("player_name") or "").strip():
                        errors.append(f"linem_up {side_key}[{idx}] missing player_name")

    elif gid == "teammates":
        main_p = pdata.get("main_player")
        if not isinstance(main_p, dict) or not str(main_p.get("name") or "").strip():
            errors.append("teammates missing main_player.name")
        tms = pdata.get("teammates")
        if not isinstance(tms, list) or not tms:
            errors.append("teammates missing teammates list")
        else:
            for idx, tm in enumerate(tms):
                if not isinstance(tm, dict) or not str(tm.get("name") or "").strip():
                    errors.append(f"teammates[{idx}] missing name")

    elif gid == "more_or_less":
        chain = pdata.get("chain")
        if not isinstance(chain, list) or not chain:
            errors.append("more_or_less missing chain")
        else:
            for idx, node in enumerate(chain):
                if not isinstance(node, dict) or not str(node.get("name") or "").strip():
                    errors.append(f"more_or_less chain[{idx}] missing name")
                    continue
                if not str(node.get("stat_key") or "").strip():
                    errors.append(f"more_or_less chain[{idx}] missing stat_key")
                sv = node.get("stat_value")
                if isinstance(sv, bool) or not isinstance(sv, (int, float)) or sv < 0:
                    errors.append(f"more_or_less chain[{idx}] has invalid stat_value '{sv}'")

    return errors


def _is_league_player_chain_pool_referenced(packs_root, pool_id):
    """Return True if pool_id is still referenced by any league's player_chain/index.json manifest."""
    if not pool_id or not packs_root or not os.path.isdir(packs_root):
        return False
    for entry in sorted(os.listdir(packs_root)):
        if entry == "_pools":
            continue
        manifest_path = os.path.join(packs_root, entry, "player_chain", "index.json")
        if not os.path.isfile(manifest_path):
            continue
        with open(manifest_path, encoding="utf-8") as mf:
            manifest = json.load(mf)
        pools_map = manifest.get("pools") or {}
        if isinstance(pools_map, dict) and pool_id in pools_map:
            return True
        puzzle_pools = manifest.get("puzzle_pools") or []
        if isinstance(puzzle_pools, list) and pool_id in puzzle_pools:
            return True
    return False


def apply_approved_override_to_league_pack(
    item,
    games_by_id=None,
    recompile=False,
    ledger_path=None,
    league_packs_root=None,
    name_pools_dir=None,
):
    """Validates an approved League Mode (`league:<slug>:<raw_id>`) Puzzle Overrides row,
    patches `games/league-packs/<slug>/<game_id>/c{N}.json` (plus shared pools for
    `player_chain` step 0), recomputes chunk & manifest hashes, upserts into
    `data/approved_override_ledger.json`, and rolls back atomically on any validation error.

    Returns (success: bool, message: str).
    """
    applied_date = str(item.get("appliedDate") or item.get("applied_date") or "").strip()
    if applied_date:
        return False, f"Override already applied on {applied_date}; refusing to replay"

    gid = str(item.get("gameId") or "").strip()
    if gid not in VAR_OVERRIDE_ALLOWED_GAMES:
        return False, f"Unsupported VAR override gameId '{gid}'"

    raw_puzzle_id = str(item.get("puzzleId") or "").strip()
    slug, raw_id = parse_league_mode_puzzle_id(raw_puzzle_id)
    if slug is None or raw_id is None:
        return False, f"Invalid League Mode puzzleId '{raw_puzzle_id}'"

    valid_slugs = _get_valid_league_slugs()
    if slug not in valid_slugs:
        return False, f"Unknown league slug '{slug}' in puzzleId '{raw_puzzle_id}'"

    packs_root = league_packs_root or os.path.join(PROJECT_ROOT, "games", "league-packs")
    pools_root = name_pools_dir or os.path.join(PROJECT_ROOT, "games", "pools")
    pack_dir = os.path.join(packs_root, slug, gid)
    manifest_path = os.path.join(pack_dir, "index.json")
    if not os.path.isfile(manifest_path):
        return False, f"League pack manifest '{manifest_path}' does not exist"

    with open(manifest_path, "rb") as mf:
        original_manifest_bytes = mf.read()
    manifest = json.loads(original_manifest_bytes.decode("utf-8"))
    chunk_hashes = list(manifest.get("chunks") or [])
    if not chunk_hashes:
        return False, f"League pack manifest '{manifest_path}' has no chunks"

    # Locate the matching puzzle entry across chunks
    found_chunk_idx = None
    found_puzzle_idx = None
    found_global_idx = None
    found_chunk_path = None
    original_chunk_bytes = None
    chunk_payload = None
    global_offset = 0

    for c_idx in range(len(chunk_hashes)):
        c_path = os.path.join(pack_dir, f"c{c_idx}.json")
        if not os.path.isfile(c_path):
            return False, f"Missing chunk file '{c_path}'"
        with open(c_path, "rb") as cf:
            c_bytes = cf.read()
        c_obj = json.loads(c_bytes.decode("utf-8"))
        c_puzzles = c_obj.get("puzzles") or []
        for p_idx, entry in enumerate(c_puzzles):
            if not isinstance(entry, dict):
                continue
            entry_raw_id = str(entry.get("id") or entry.get("puzzle_num") or "").strip()
            if entry_raw_id == raw_id:
                found_chunk_idx = c_idx
                found_puzzle_idx = p_idx
                found_global_idx = global_offset + p_idx
                found_chunk_path = c_path
                original_chunk_bytes = c_bytes
                chunk_payload = c_obj
                break
        if found_chunk_idx is not None:
            break
        global_offset += len(c_puzzles)

    if found_chunk_idx is None:
        return False, f"Puzzle '{raw_id}' not found in league pack '{slug}/{gid}'"

    player_name = str(item.get("player_name") or "").strip()
    if not player_name and gid == "club_connect":
        player_name = str(
            item.get("club") or item.get("to_club") or item.get("from_club") or ""
        ).strip()
    elif not player_name and gid == "transfer_destination":
        player_name = str(item.get("from_club") or item.get("club") or "").strip()
    if not player_name:
        return False, f"Empty player_name for [{gid} {raw_puzzle_id}]"

    is_club_override = gid in ("club_connect", "transfer_destination")
    if is_club_override:
        canonical_club = _resolve_verified_club_name(player_name)
        if not canonical_club:
            return (
                False,
                f"Unknown club '{player_name}' not found in all_clubs.json for [{gid} {raw_puzzle_id}]",
            )
        canonical_player_name = canonical_club
        resolved_override_pid = None
    else:
        canonical_club = None
        canonical_player_name, resolved_override_pid = _canonicalize_override_player(
            item, player_name
        )

    effective_ledger_path = _resolve_override_ledger_path(ledger_path=ledger_path)
    override_ledger_index = load_approved_override_index(ledger_path=effective_ledger_path)

    entry = chunk_payload["puzzles"][found_puzzle_idx]
    pdata = entry.get("data")

    ok, data_changed, msg, ledger_slots, replay_data = apply_override_to_league_puzzle_data(
        gid,
        pdata,
        item,
        canonical_player_name=canonical_player_name,
        resolved_override_pid=resolved_override_pid,
        canonical_club=canonical_club,
        override_ledger_index=override_ledger_index,
        puzzle_id=raw_puzzle_id,
    )
    if not ok:
        return False, msg

    # Handle externalized player_chain step-0 pool patching
    pool_writes = []  # list of (path, new_bytes, orig_bytes_or_None)
    pool_changed = False
    replaced_old_pool_id = None
    replaced_old_pool_path = None
    if gid == "player_chain":
        steps = pdata.get("steps") or []
        if (
            steps
            and isinstance(steps[0], dict)
            and isinstance(steps[0].get("valid_players_pool"), dict)
        ):
            old_pool_ref = steps[0]["valid_players_pool"]
            old_pool_id = old_pool_ref.get("id")
            old_pool_path = os.path.join(packs_root, "_pools", f"{old_pool_id}.json")
            if not os.path.isfile(old_pool_path):
                return False, f"Missing player_chain pool file '{old_pool_path}'"
            with open(old_pool_path, encoding="utf-8") as pf:
                old_pool_payload = json.load(pf)
            old_name_ref = old_pool_payload.get("valid_names_pool") or {}
            old_name_id = old_name_ref.get("id")
            old_name_path = os.path.join(pools_root, f"{old_name_id}.json")
            if not os.path.isfile(old_name_path):
                return False, f"Missing player_chain lazy name pool '{old_name_path}'"
            with open(old_name_path, encoding="utf-8") as npf:
                old_names = json.load(npf)

            (
                p_changed,
                new_pool_id,
                new_pool_hash,
                new_pool_bytes,
                new_name_pool_id,
                new_name_pool_hash,
                new_name_pool_bytes,
            ) = _patch_compact_player_chain_pool(
                old_pool_payload, old_names, canonical_player_name, resolved_override_pid
            )
            if p_changed:
                pool_changed = True
                if old_pool_id and old_pool_id != new_pool_id:
                    replaced_old_pool_id = old_pool_id
                    replaced_old_pool_path = old_pool_path
                steps[0]["valid_players_pool"] = {"id": new_pool_id, "v": new_pool_hash}

                new_pool_path = os.path.join(packs_root, "_pools", f"{new_pool_id}.json")
                orig_new_pool = None
                if os.path.isfile(new_pool_path):
                    with open(new_pool_path, "rb") as f_existing:
                        orig_new_pool = f_existing.read()
                pool_writes.append((new_pool_path, new_pool_bytes, orig_new_pool))

                new_name_path = os.path.join(pools_root, f"{new_name_pool_id}.json")
                orig_new_name = None
                if os.path.isfile(new_name_path):
                    with open(new_name_path, "rb") as f_existing:
                        orig_new_name = f_existing.read()
                pool_writes.append((new_name_path, new_name_pool_bytes, orig_new_name))

                # Update manifest puzzle_pools & pools map
                puzzle_pools = list(manifest.get("puzzle_pools") or [])
                if found_global_idx < len(puzzle_pools):
                    puzzle_pools[found_global_idx] = new_pool_id
                manifest["puzzle_pools"] = puzzle_pools

                pools_map = dict(manifest.get("pools") or {})
                pools_map[new_pool_id] = new_pool_hash
                if old_pool_id and old_pool_id != new_pool_id and old_pool_id not in puzzle_pools:
                    pools_map.pop(old_pool_id, None)
                manifest["pools"] = dict(sorted(pools_map.items()))

    if not data_changed and not pool_changed:
        return (
            True,
            f"Already present in {found_chunk_path} [{gid} {raw_puzzle_id}] '{player_name}'",
        )

    # Recompute compact chunk bytes, chunk hash, and manifest version hash
    new_chunk_bytes = _serialize_compact_pack_json(chunk_payload)
    new_chunk_hash = _short_sha256_pack(new_chunk_bytes)
    chunk_hashes[found_chunk_idx] = new_chunk_hash
    manifest["chunks"] = chunk_hashes

    manifest_core = {k: v for k, v in manifest.items() if k != "version"}
    new_version = _short_sha256_pack(_serialize_compact_pack_json(manifest_core))
    new_manifest = {**manifest_core, "version": new_version}
    new_manifest_bytes = _serialize_compact_pack_json(new_manifest)

    # Prepare ledger entries
    raw_item_pid = str(item.get("player_id") or "").strip()
    if raw_item_pid == "0":
        raw_item_pid = ""
    ledger_player_id = raw_item_pid
    if not ledger_player_id and not is_club_override and resolved_override_pid is not None:
        ledger_player_id = str(resolved_override_pid).strip()

    now_iso = datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    parsed_pnum = _parse_positive_int(item.get("puzzleNum"))
    ledger_entries = []
    for slot in ledger_slots:
        l_entry = {
            "gameId": gid,
            "puzzleId": raw_puzzle_id,
            "target_slot": slot,
            "player_name": player_name,
            "normalized_player_name": _normalize_override_ledger_name(player_name),
            "canonical_name": canonical_player_name,
            "normalized_canonical_name": _normalize_override_ledger_name(canonical_player_name),
            "applied_at": now_iso,
        }
        if parsed_pnum is not None:
            l_entry["puzzleNum"] = parsed_pnum
        if ledger_player_id:
            l_entry["player_id"] = ledger_player_id
        if item.get("rowIndex") is not None:
            l_entry["rowIndex"] = item.get("rowIndex")
        if replay_data:
            l_entry["override_data"] = dict(replay_data)
        ledger_entries.append(l_entry)

    ledger_changed = False
    original_ledger_bytes = None
    written_pool_records = []

    def _rollback_league_writes():
        _atomic_write_bytes(found_chunk_path, original_chunk_bytes)
        _atomic_write_bytes(manifest_path, original_manifest_bytes)
        for p_path, orig_bytes in written_pool_records:
            if orig_bytes is None:
                if os.path.exists(p_path):
                    try:
                        os.unlink(p_path)
                    except OSError:
                        pass
            else:
                _atomic_write_bytes(p_path, orig_bytes)
        if ledger_changed:
            if original_ledger_bytes is None:
                if os.path.exists(effective_ledger_path):
                    try:
                        os.unlink(effective_ledger_path)
                    except OSError:
                        pass
            else:
                _atomic_write_bytes(effective_ledger_path, original_ledger_bytes)

    try:
        for p_path, p_bytes, orig_bytes in pool_writes:
            os.makedirs(os.path.dirname(os.path.abspath(p_path)), exist_ok=True)
            _atomic_write_bytes(p_path, p_bytes)
            written_pool_records.append((p_path, orig_bytes))
        _atomic_write_bytes(found_chunk_path, new_chunk_bytes)
        _atomic_write_bytes(manifest_path, new_manifest_bytes)
        ledger_changed, original_ledger_bytes = record_approved_override_ledger_entries(
            ledger_entries, ledger_path=effective_ledger_path
        )
        errors = validate_patched_league_pack_entry(
            gid,
            slug,
            raw_id,
            found_chunk_path,
            manifest_path,
            found_chunk_idx,
            found_puzzle_idx,
            found_global_idx,
            league_packs_root=packs_root,
            name_pools_dir=pools_root,
            is_club_override=is_club_override,
            resolved_override_pid=resolved_override_pid,
        )
    except Exception as exc:
        _rollback_league_writes()
        return (
            False,
            f"Deterministic re-validation crashed after League Mode override (rolled back): {type(exc).__name__}: {exc}",
        )

    if errors:
        _rollback_league_writes()
        return (
            False,
            f"Deterministic re-validation failed after League Mode override (rolled back): {errors[0]}",
        )

    if (
        replaced_old_pool_id
        and replaced_old_pool_path
        and not _is_league_player_chain_pool_referenced(packs_root, replaced_old_pool_id)
    ):
        try:
            os.unlink(replaced_old_pool_path)
        except FileNotFoundError:
            pass

    return (
        True,
        f"Applied League Mode override '{player_name}' to {found_chunk_path} [{gid} {raw_puzzle_id}]",
    )


_LEAGUE_PACK_REVIEW_EXTRA_FIELDS = {
    "top_transfers": {"name"},
    "transfer_destination": {"nationality"},
    "top_scorers": {"name"},
    "club_connect": {"club"},
    "anyone_but": {"label"},
    "linem_up": {
        "home_club_score",
        "away_club_score",
        "home_club_formation",
        "away_club_formation",
        "attendance",
    },
    "more_or_less": {"stat_value", "stat_key", "disambiguation"},
}


def _get_league_pack_allowed_review_fields(gid):
    schema = GAME_CSV_SCHEMAS.get(gid) or {}
    return set(schema.get("fields") or ()) | _LEAGUE_PACK_REVIEW_EXTRA_FIELDS.get(gid, set())


def _coerce_numeric_review_value(raw_val, *, allow_float=False):
    cleaned = str(raw_val or "").strip().replace(",", "").replace("€", "").strip()
    if not cleaned:
        return False, "Empty numeric value"
    try:
        if allow_float:
            fval = float(cleaned)
            return True, int(fval) if fval.is_integer() and "." not in cleaned else fval
        return True, int(float(cleaned)) if "." not in cleaned else int(cleaned)
    except (TypeError, ValueError):
        return False, f"Invalid numeric value '{raw_val}'"


def _review_scalar_matches(existing_val, curr):
    if not curr:
        return True
    if existing_val is None:
        return False
    if isinstance(existing_val, (int, float)) and not isinstance(existing_val, bool):
        cleaned = str(curr).strip().replace(",", "").replace("€", "").strip()
        try:
            return float(existing_val) == float(cleaned)
        except (TypeError, ValueError):
            pass
    s_ex = str(existing_val).strip()
    s_cu = str(curr).strip()
    return s_ex.lower() == s_cu.lower() or normalize_str(s_ex) == normalize_str(s_cu)


def _patch_league_pack_pool_list(existing_list, curr, corr):
    """Applies a review patch (JSON list, single-name replace, or append) to a string pool list."""
    if not isinstance(existing_list, list):
        return False, "Malformed pool list", False
    if corr.startswith("["):
        try:
            parsed_corr = json.loads(corr)
        except Exception:
            return False, "Invalid JSON list in 'correct'", False
        if not isinstance(parsed_corr, list):
            return False, "Expected JSON list in 'correct'", False
        new_list = _dedupe_canonical_names(parsed_corr)
    elif curr:
        curr_norm = normalize_str(curr)
        replaced = False
        new_list = []
        for entry in existing_list:
            if normalize_str(str(entry)) == curr_norm and not replaced:
                new_list.append(corr)
                replaced = True
            else:
                new_list.append(entry)
        if not replaced:
            new_list.append(corr)
        new_list = _dedupe_canonical_names(new_list)
    else:
        new_list = _dedupe_canonical_names(existing_list + [corr])
    return True, new_list, new_list != existing_list


def _sync_league_pack_pool_player_ids(existing_names, existing_ids, new_names):
    """Keeps a parallel *_player_ids list aligned with an updated pool name list."""
    if not isinstance(existing_ids, list):
        return None
    existing_map = {}
    for idx, name in enumerate(existing_names or []):
        if idx < len(existing_ids):
            norm = normalize_str(str(name))
            if norm and norm not in existing_map:
                existing_map[norm] = existing_ids[idx]
    synced = []
    for name in new_names:
        norm = normalize_str(str(name))
        if norm in existing_map:
            synced.append(existing_map[norm])
        else:
            synced.append(_resolve_catalog_player_id(name))
    return synced


def _patch_league_pack_accepted_clubs(existing_clubs, curr, corr, gid, puzzle_id):
    """Applies a verified club list or single-club review patch to accepted_clubs."""
    if existing_clubs is None:
        existing_clubs = []
    elif not isinstance(existing_clubs, list):
        return False, f"Malformed accepted_clubs list in [{gid} {puzzle_id}]", False

    if corr.startswith("["):
        try:
            parsed_clubs = json.loads(corr)
        except Exception:
            return False, "Invalid JSON list in 'correct' for 'accepted_clubs'", False
        if not isinstance(parsed_clubs, list) or not parsed_clubs:
            return False, "Expected non-empty JSON list of club names for 'accepted_clubs'", False
        canonical_clubs = []
        seen_norms = set()
        for raw_club in parsed_clubs:
            canon = _resolve_verified_club_name(str(raw_club or "").strip())
            if not canon:
                return (
                    False,
                    f"Unknown club '{raw_club}' not found in all_clubs.json for [{gid} {puzzle_id}]",
                    False,
                )
            cnorm = normalize_str(canon)
            if cnorm not in seen_norms:
                seen_norms.add(cnorm)
                canonical_clubs.append(canon)
        return True, canonical_clubs, canonical_clubs != existing_clubs

    canonical_club = _resolve_verified_club_name(corr)
    if not canonical_club:
        return (
            False,
            f"Unknown club '{corr}' not found in all_clubs.json for [{gid} {puzzle_id}]",
            False,
        )
    norm_canon = normalize_str(canonical_club)
    curr_norm = normalize_str(curr) if curr else ""
    new_clubs = list(existing_clubs)
    replaced = False
    if curr_norm:
        for c_idx, existing_c in enumerate(new_clubs):
            if normalize_str(str(existing_c)) == curr_norm:
                new_clubs[c_idx] = canonical_club
                replaced = True
                break
    if not replaced and not any(normalize_str(str(c)) == norm_canon for c in new_clubs):
        new_clubs.append(canonical_club)
    deduped = []
    seen = set()
    for c in new_clubs:
        cn = normalize_str(str(c))
        if cn and cn not in seen:
            seen.add(cn)
            deduped.append(c)
    return True, deduped, deduped != existing_clubs


def _build_compact_player_chain_pool_from_names(names_list):
    """Rebuilds a compact player_chain step-0 pool and lazy name pool from a list of names."""
    from fetch_daily import normalize_player_name

    catalog_lookup = build_player_catalog_lookup(None)
    numeric_ids = set()
    custom_ids = set()
    no_id_names = []
    display_names = []
    seen_display = set()

    for raw_name in names_list:
        clean = INVISIBLE_UNICODE_RE.sub("", str(raw_name or "")).strip()
        if not clean:
            continue
        rec = catalog_lookup.get(normalize_str(clean))
        display = (
            re.sub(r"\s*\(All\)$", "", rec.get("Name", clean)).strip()
            if isinstance(rec, dict)
            else clean
        )
        norm_disp = normalize_player_name(display) or display.lower()
        if norm_disp in seen_display:
            continue
        seen_display.add(norm_disp)
        display_names.append(display)

        pid = rec.get("player_id") if isinstance(rec, dict) else _resolve_catalog_player_id(display)
        norm_pid = normalize_entity_id(pid)
        if norm_pid is not None:
            pid_str = str(norm_pid).strip()
            if pid_str.isdigit():
                numeric_ids.add(int(pid_str))
            elif pid_str:
                custom_ids.add(pid_str)
        else:
            no_id_names.append(display)

    sorted_numeric = sorted(numeric_ids)
    sorted_custom = sorted(custom_ids)
    sorted_no_id = sorted(no_id_names)
    display_names.sort()

    valid_id_deltas = []
    prev_id = 0
    for num_id in sorted_numeric:
        valid_id_deltas.append(num_id - prev_id)
        prev_id = num_id

    name_pool_bytes = _serialize_compact_pack_json(display_names)
    name_pool_hash = _short_sha256_pack(name_pool_bytes)
    name_pool_id = f"pc_names_{name_pool_hash}"

    compact_fields = {
        "valid_id_deltas": valid_id_deltas,
        "valid_players_count": len(display_names),
        "valid_names_pool": {"id": name_pool_id, "v": name_pool_hash},
    }
    if sorted_custom:
        compact_fields["valid_custom_ids"] = sorted_custom
    if sorted_no_id:
        compact_fields["valid_names_no_id"] = sorted_no_id

    pool_bytes = _serialize_compact_pack_json(compact_fields)
    pool_hash = _short_sha256_pack(pool_bytes)
    pool_id = f"pc_{pool_hash}"
    return pool_id, pool_hash, pool_bytes, name_pool_id, name_pool_hash, name_pool_bytes


def _patch_compact_player_chain_pool_for_review(pool_payload, existing_names, curr, corr):
    """Patches a compact player_chain step-0 pool for an approved review (JSON list, replace, or append)."""
    if isinstance(existing_names, dict):
        names_list = list(existing_names.get("names") or [])
    elif isinstance(existing_names, list):
        names_list = list(existing_names)
    else:
        names_list = []

    if corr.startswith("["):
        try:
            parsed = json.loads(corr)
        except Exception:
            return False, "Invalid JSON list in 'correct' for 'valid_players'", None
        if not isinstance(parsed, list):
            return False, "Expected JSON list in 'correct' for 'valid_players'", None
        new_names = _dedupe_canonical_names(parsed)
        res = _build_compact_player_chain_pool_from_names(new_names)
        old_bytes = _serialize_compact_pack_json(pool_payload)
        changed = res[2] != old_bytes
        return True, "", (changed, *res)

    curr_norm = normalize_str(curr) if curr else ""
    matches_existing = bool(
        curr_norm and any(normalize_str(str(n)) == curr_norm for n in names_list)
    )
    if matches_existing:
        replaced = False
        new_names = []
        for n in names_list:
            if normalize_str(str(n)) == curr_norm and not replaced:
                new_names.append(corr)
                replaced = True
            else:
                new_names.append(n)
        new_names = _dedupe_canonical_names(new_names)
        res = _build_compact_player_chain_pool_from_names(new_names)
        old_bytes = _serialize_compact_pack_json(pool_payload)
        changed = res[2] != old_bytes
        return True, "", (changed, *res)

    catalog_lookup = build_player_catalog_lookup(None)
    rec = catalog_lookup.get(normalize_str(corr))
    canonical_name = (
        re.sub(r"\s*\(All\)$", "", rec.get("Name", corr)).strip() if isinstance(rec, dict) else corr
    )
    resolved_pid = (
        rec.get("player_id")
        if isinstance(rec, dict)
        else _resolve_catalog_player_id(canonical_name)
    )
    res = _patch_compact_player_chain_pool(
        pool_payload, existing_names, canonical_name, resolved_pid
    )
    return True, "", res


def _apply_review_to_league_puzzle_data(
    gid,
    pdata,
    item,
    *,
    field,
    step_filter,
    table_filter,
    curr,
    corr,
    puzzle_id,
):
    """Applies a validated review field update to a single league-pack puzzle's data dict.

    Returns (ok: bool, changed: bool, msg: str, step0_pool_ops: list).
    """
    if not isinstance(pdata, dict):
        return False, False, f"Malformed puzzle data dict for [{gid} {puzzle_id}]", []

    catalog_lookup = build_player_catalog_lookup(None)
    step0_pool_ops = []

    def _select_list_items(items_list, key_name, *, allow_step=True):
        if not isinstance(items_list, list) or not items_list:
            return None, f"Missing list for [{gid} {puzzle_id}]"
        if allow_step and step_filter is not None:
            step_num = _parse_positive_int(step_filter)
            if step_num is None or step_num > len(items_list):
                return (
                    None,
                    f"Invalid step_number {step_filter} for [{gid} {puzzle_id}] "
                    f"(only {len(items_list)} entry/entries)",
                )
            return [items_list[step_num - 1]], None
        if curr:
            matched = [
                el
                for el in items_list
                if isinstance(el, dict) and _review_scalar_matches(el.get(key_name), curr)
            ]
            if matched:
                return matched, None
            return (
                None,
                f"No entry matched field '{field}' with current='{curr}' for [{gid} {puzzle_id}]",
            )
        if len(items_list) == 1:
            return [items_list[0]], None
        return (
            None,
            f"Ambiguous target for '{field}' in [{gid} {puzzle_id}]; provide current or step scope",
        )

    if gid == "top_transfers":
        if field in ("name", "selected_club", "selected_nationality", "nationality_name"):
            existing = pdata.get("name")
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] {field}", []
            pdata["name"] = corr
            return True, True, f"Updated {field}", []

        transfers = pdata.get("transfers")
        targets, err = _select_list_items(transfers, field)
        if err:
            return False, False, err, []
        new_val = corr
        if field == "transfer_fee":
            ok_num, new_val = _coerce_numeric_review_value(corr, allow_float=True)
            if not ok_num:
                return False, False, f"{new_val} for [{gid} {puzzle_id}] {field}", []
        changed = False
        for tr in targets:
            if tr.get(field) != new_val:
                tr[field] = new_val
                if field == "player_name":
                    rec = catalog_lookup.get(normalize_str(corr))
                    if isinstance(rec, dict) and rec.get("player_id") is not None:
                        tr["player_id"] = rec["player_id"]
                changed = True
        if changed and field == "transfer_fee" and new_val > 0:
            transfers.sort(key=lambda t: float(t.get("transfer_fee") or 0), reverse=True)
        return True, changed, (f"Updated {field}" if changed else "Already present"), []

    if gid == "transfer_destination":
        if field in ("player_name", "nationality", "country_of_citizenship", "position"):
            target_key = "nationality" if field == "country_of_citizenship" else field
            existing = pdata.get(target_key)
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] {field}", []
            pdata[target_key] = corr
            return True, True, f"Updated {target_key}", []

        transfers = pdata.get("transfers")
        if field == "accepted_clubs":
            if not isinstance(transfers, list) or not transfers:
                return False, False, f"Missing transfers list for [{gid} {puzzle_id}]", []
            if step_filter is not None:
                step_num = _parse_positive_int(step_filter)
                if step_num is None or step_num > len(transfers):
                    return (
                        False,
                        False,
                        f"Invalid step_number {step_filter} for [{gid} {puzzle_id}]",
                        [],
                    )
                target_trs = [transfers[step_num - 1]]
            elif curr:
                curr_norm = normalize_str(curr)
                narrowed = [
                    tr
                    for tr in transfers
                    if normalize_str(str(tr.get("to_club_name", ""))) == curr_norm
                    or normalize_str(str(tr.get("from_club_name", ""))) == curr_norm
                ]
                target_trs = narrowed or transfers
            else:
                target_trs = transfers
            changed = False
            for tr in target_trs:
                ok_c, res_c, ch_c = _patch_league_pack_accepted_clubs(
                    tr.get("accepted_clubs"), curr, corr, gid, puzzle_id
                )
                if not ok_c:
                    return False, False, res_c, []
                if ch_c:
                    tr["accepted_clubs"] = res_c
                    changed = True
            return True, changed, (f"Updated {field}" if changed else "Already present"), []

        target_key = "transfer_date" if field == "transfer_date_str" else field
        targets, err = _select_list_items(transfers, target_key)
        if err:
            return False, False, err, []
        new_val = corr
        if target_key == "transfer_fee":
            ok_num, new_val = _coerce_numeric_review_value(corr, allow_float=True)
            if not ok_num:
                return False, False, f"{new_val} for [{gid} {puzzle_id}] {field}", []
        changed = False
        for tr in targets:
            if tr.get(target_key) != new_val:
                tr[target_key] = new_val
                changed = True
        return True, changed, (f"Updated {target_key}" if changed else "Already present"), []

    if gid == "top_scorers":
        if field in ("name", "selected_target"):
            existing = pdata.get("name")
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] {field}", []
            pdata["name"] = corr
            return True, True, f"Updated {field}", []

        scorers = pdata.get("scorers")
        targets, err = _select_list_items(scorers, field)
        if err:
            return False, False, err, []
        new_val = corr
        if field in ("goals", "appearances"):
            ok_num, new_val = _coerce_numeric_review_value(corr, allow_float=False)
            if not ok_num:
                return False, False, f"{new_val} for [{gid} {puzzle_id}] {field}", []
        changed = False
        for sc in targets:
            if sc.get(field) != new_val:
                sc[field] = new_val
                if field == "player_name":
                    rec = catalog_lookup.get(normalize_str(corr))
                    if isinstance(rec, dict) and rec.get("player_id") is not None:
                        sc["player_id"] = rec["player_id"]
                changed = True
        if changed and field == "goals" and new_val > 0:
            scorers.sort(key=lambda s: int(s.get("goals") or 0), reverse=True)
        return True, changed, (f"Updated {field}" if changed else "Already present"), []

    if gid == "club_connect":
        if field in ("club", "selected_club"):
            existing = pdata.get("club")
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] {field}", []
            pdata["club"] = corr
            return True, True, "Updated club", []
        if field == "accepted_clubs":
            ok_c, res_c, ch_c = _patch_league_pack_accepted_clubs(
                pdata.get("accepted_clubs"), curr, corr, gid, puzzle_id
            )
            if not ok_c:
                return False, False, res_c, []
            if ch_c:
                pdata["accepted_clubs"] = res_c
            return True, ch_c, ("Updated accepted_clubs" if ch_c else "Already present"), []

        players = pdata.get("players")
        targets, err = _select_list_items(players, field)
        if err:
            return False, False, err, []
        new_val = corr
        if field == "transfer_fee":
            ok_num, new_val = _coerce_numeric_review_value(corr, allow_float=True)
            if not ok_num:
                return False, False, f"{new_val} for [{gid} {puzzle_id}] {field}", []
        changed = False
        for pl in targets:
            if pl.get(field) != new_val:
                pl[field] = new_val
                changed = True
        return True, changed, (f"Updated {field}" if changed else "Already present"), []

    if gid == "player_chain":
        if field in ("target_player", "target_nationality", "target_position"):
            existing = pdata.get(field)
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] {field}", []
            pdata[field] = corr
            if field == "target_player":
                rec = catalog_lookup.get(normalize_str(corr))
                if isinstance(rec, dict) and rec.get("player_id") is not None:
                    pdata["target_player_id"] = rec["player_id"]
            return True, True, f"Updated {field}", []

        steps = pdata.get("steps")
        if not isinstance(steps, list) or not steps:
            return False, False, f"Missing steps list for [{gid} {puzzle_id}]", []

        target_steps = steps
        if step_filter is not None:
            step_num = _parse_positive_int(step_filter)
            target_steps = [
                st for st in steps if _parse_positive_int(st.get("step_number")) == step_num
            ]
            if not target_steps:
                return False, False, f"No step {step_filter} found in [{gid} {puzzle_id}]", []

        if field == "valid_players":
            if step_filter is None:
                target_steps = [steps[0]]
            changed = False
            for st in target_steps:
                cur_step_num = _parse_positive_int(st.get("step_number")) or 1
                if isinstance(st.get("valid_players_pool"), dict):
                    step0_pool_ops.append(("review", curr, corr))
                    continue
                existing_list = st.get("valid_players")
                if not isinstance(existing_list, list):
                    return False, False, f"Malformed valid_players in [{gid} {puzzle_id}]", []
                ok_p, new_list, ch_p = _patch_league_pack_pool_list(existing_list, curr, corr)
                if not ok_p:
                    return False, False, f"{new_list} for [{gid} {puzzle_id}]", []
                if ch_p:
                    existing_norms = {normalize_str(str(n)) for n in existing_list}
                    added_players = [
                        n for n in new_list if normalize_str(str(n)) not in existing_norms
                    ]
                    synced_ids = _sync_league_pack_pool_player_ids(
                        existing_list, st.get("valid_player_ids"), new_list
                    )
                    st["valid_players"] = new_list
                    if synced_ids is not None:
                        st["valid_player_ids"] = synced_ids
                    changed = True
                    # Propagate newly added players to earlier steps
                    if cur_step_num >= 2 and added_players:
                        for earlier_st in steps:
                            earlier_num = _parse_positive_int(earlier_st.get("step_number")) or 0
                            if earlier_num >= cur_step_num:
                                continue
                            if isinstance(earlier_st.get("valid_players_pool"), dict):
                                for added_p in added_players:
                                    step0_pool_ops.append(("append", "", added_p))
                            elif isinstance(earlier_st.get("valid_players"), list):
                                e_old = earlier_st["valid_players"]
                                e_new = _dedupe_canonical_names(e_old + added_players)
                                if e_new != e_old:
                                    e_ids = _sync_league_pack_pool_player_ids(
                                        e_old, earlier_st.get("valid_player_ids"), e_new
                                    )
                                    earlier_st["valid_players"] = e_new
                                    if e_ids is not None:
                                        earlier_st["valid_player_ids"] = e_ids
            return (
                True,
                changed,
                ("Updated valid_players" if changed else "Already present"),
                step0_pool_ops,
            )

        if field in ("active_constraints", "active_clubs"):
            changed = False
            for st in target_steps:
                existing_list = st.get(field)
                if not isinstance(existing_list, list):
                    continue
                ok_p, new_list, ch_p = _patch_league_pack_pool_list(existing_list, curr, corr)
                if not ok_p:
                    return False, False, f"{new_list} for [{gid} {puzzle_id}]", []
                if ch_p:
                    st[field] = new_list
                    changed = True
            return True, changed, (f"Updated {field}" if changed else "Already present"), []

        # Scalar step fields: new_constraint, club
        targets, err = _select_list_items(target_steps, field, allow_step=False)
        if err:
            return False, False, err, []
        changed = False
        for st in targets:
            if str(st.get(field) or "").strip() != corr:
                st[field] = corr
                changed = True
        return True, changed, (f"Updated {field}" if changed else "Already present"), []

    if gid == "passport_fc":
        if field == "club":
            existing = pdata.get("club")
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] club", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] club", []
            pdata["club"] = corr
            return True, True, "Updated club", []

        steps = pdata.get("steps")
        if not isinstance(steps, list) or not steps:
            return False, False, f"Missing steps list for [{gid} {puzzle_id}]", []
        target_steps = steps
        if step_filter is not None:
            step_num = _parse_positive_int(step_filter)
            target_steps = [
                st for st in steps if _parse_positive_int(st.get("step_number")) == step_num
            ]
            if not target_steps:
                return False, False, f"No step {step_filter} found in [{gid} {puzzle_id}]", []

        if field in ("valid_players", "sample_players"):
            if step_filter is None and not curr:
                target_steps = [steps[0]]
            changed = False
            for st in target_steps:
                existing_list = st.get(field)
                if not isinstance(existing_list, list):
                    return False, False, f"Malformed {field} in [{gid} {puzzle_id}]", []
                ok_p, new_list, ch_p = _patch_league_pack_pool_list(existing_list, curr, corr)
                if not ok_p:
                    return False, False, f"{new_list} for [{gid} {puzzle_id}]", []
                if ch_p:
                    if field == "valid_players":
                        synced_ids = _sync_league_pack_pool_player_ids(
                            existing_list, st.get("valid_player_ids"), new_list
                        )
                        st["valid_players"] = new_list
                        st["pool_size"] = len(new_list)
                        if synced_ids is not None:
                            st["valid_player_ids"] = synced_ids
                    else:
                        st[field] = new_list
                    changed = True
            return True, changed, (f"Updated {field}" if changed else "Already present"), []

        targets, err = _select_list_items(target_steps, field, allow_step=False)
        if err:
            return False, False, err, []
        changed = False
        for st in targets:
            if str(st.get(field) or "").strip() != corr:
                st[field] = corr
                changed = True
        return True, changed, (f"Updated {field}" if changed else "Already present"), []

    if gid == "anyone_but":
        if field == "excluded_player":
            existing = pdata.get("excluded_player")
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] {field}", []
            pdata["excluded_player"] = corr
            rec = catalog_lookup.get(normalize_str(corr))
            if isinstance(rec, dict) and rec.get("player_id") is not None:
                pdata["excluded_player_id"] = rec["player_id"]
            return True, True, "Updated excluded_player", []

        tables = pdata.get("tables")
        if not isinstance(tables, list) or not tables:
            return False, False, f"Missing tables list for [{gid} {puzzle_id}]", []
        target_tables = tables
        if table_filter is not None:
            tbl_num = _parse_positive_int(table_filter)
            target_tables = [
                tb for tb in tables if _parse_positive_int(tb.get("table_number")) == tbl_num
            ]
            if not target_tables:
                return False, False, f"No table {table_filter} found in [{gid} {puzzle_id}]", []

        if field == "answers":
            if table_filter is None and not curr:
                target_tables = [tables[0]]
            changed = False
            for tb in target_tables:
                existing_list = tb.get("answers")
                if not isinstance(existing_list, list):
                    return False, False, f"Malformed answers in [{gid} {puzzle_id}]", []
                ok_p, new_list, ch_p = _patch_league_pack_pool_list(existing_list, curr, corr)
                if not ok_p:
                    return False, False, f"{new_list} for [{gid} {puzzle_id}]", []
                if ch_p:
                    synced_ids = _sync_league_pack_pool_player_ids(
                        existing_list, tb.get("answer_player_ids"), new_list
                    )
                    tb["answers"] = new_list
                    tb["answer_count"] = len(new_list)
                    if synced_ids is not None:
                        tb["answer_player_ids"] = synced_ids
                    changed = True
            return True, changed, ("Updated answers" if changed else "Already present"), []

        # label / table_label
        targets, err = _select_list_items(target_tables, "label", allow_step=False)
        if err:
            return False, False, err, []
        changed = False
        for tb in targets:
            if str(tb.get("label") or "").strip() != corr:
                tb["label"] = corr
                changed = True
        return True, changed, ("Updated label" if changed else "Already present"), []

    if gid == "played_with":
        if field in ("mystery_player", "mystery_nationality", "mystery_position"):
            existing = pdata.get(field)
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] {field}", []
            pdata[field] = corr
            return True, True, f"Updated {field}", []

        steps = pdata.get("steps")
        if not isinstance(steps, list) or not steps:
            return False, False, f"Missing steps list for [{gid} {puzzle_id}]", []
        target_steps = steps
        if step_filter is not None:
            step_num = _parse_positive_int(step_filter)
            target_steps = [
                st for st in steps if _parse_positive_int(st.get("step_number")) == step_num
            ]
            if not target_steps:
                return False, False, f"No step {step_filter} found in [{gid} {puzzle_id}]", []

        if field == "shared_clubs":
            if step_filter is None and not curr:
                target_steps = [steps[0]]
            changed = False
            for st in target_steps:
                existing_list = st.get("shared_clubs")
                if not isinstance(existing_list, list):
                    return False, False, f"Malformed shared_clubs in [{gid} {puzzle_id}]", []
                ok_p, new_list, ch_p = _patch_league_pack_pool_list(existing_list, curr, corr)
                if not ok_p:
                    return False, False, f"{new_list} for [{gid} {puzzle_id}]", []
                if ch_p:
                    st["shared_clubs"] = new_list
                    changed = True
            return True, changed, ("Updated shared_clubs" if changed else "Already present"), []

        targets, err = _select_list_items(target_steps, field, allow_step=False)
        if err:
            return False, False, err, []
        new_val = corr
        if field == "appearances_together":
            ok_num, new_val = _coerce_numeric_review_value(corr, allow_float=False)
            if not ok_num:
                return False, False, f"{new_val} for [{gid} {puzzle_id}] {field}", []
        changed = False
        for st in targets:
            if st.get(field) != new_val:
                st[field] = new_val
                if field == "teammate_name":
                    rec = catalog_lookup.get(normalize_str(corr))
                    if isinstance(rec, dict) and rec.get("player_id") is not None:
                        st["teammate_id"] = rec["player_id"]
                changed = True
        return True, changed, (f"Updated {field}" if changed else "Already present"), []

    if gid == "this_and_that":
        if field in (
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
        ):
            existing = pdata.get(field)
            if curr and not _review_scalar_matches(existing, curr):
                return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
            if str(existing or "").strip() == corr:
                return True, False, f"Already present in [{gid} {puzzle_id}] {field}", []
            pdata[field] = corr
            return True, True, f"Updated {field}", []

        if field == "answer_names":
            existing_list = pdata.get("answer_names")
            if not isinstance(existing_list, list):
                return False, False, f"Malformed answer_names in [{gid} {puzzle_id}]", []
            ok_p, new_list, ch_p = _patch_league_pack_pool_list(existing_list, curr, corr)
            if not ok_p:
                return False, False, f"{new_list} for [{gid} {puzzle_id}]", []
            if not ch_p:
                return True, False, "Already present", []
            synced_ids = _sync_league_pack_pool_player_ids(
                existing_list, pdata.get("valid_player_ids"), new_list
            )
            pdata["answer_names"] = new_list
            pdata["total_answers"] = len(new_list)
            if synced_ids is not None:
                pdata["valid_player_ids"] = synced_ids
            if isinstance(pdata.get("answer_details"), list):
                old_details = {
                    normalize_str(str(d.get("name") or "")): d
                    for d in pdata["answer_details"]
                    if isinstance(d, dict) and d.get("name")
                }
                new_details = []
                for idx, name in enumerate(new_list):
                    norm = normalize_str(str(name))
                    if norm in old_details:
                        new_details.append(old_details[norm])
                    else:
                        rec = catalog_lookup.get(norm)
                        pid_val = (
                            synced_ids[idx]
                            if isinstance(synced_ids, list) and idx < len(synced_ids)
                            else (rec.get("player_id") if isinstance(rec, dict) else None)
                        )
                        new_details.append(
                            {
                                "name": name,
                                "nationality": (rec.get("Nationality") or "")
                                if isinstance(rec, dict)
                                else "",
                                "position": (rec.get("Position") or "")
                                if isinstance(rec, dict)
                                else "",
                                "market_value": (rec.get("MarketValue") or 0)
                                if isinstance(rec, dict)
                                else 0,
                                "detail_a": "",
                                "detail_b": "",
                                "detail_a_es": "",
                                "detail_b_es": "",
                                "player_id": pid_val,
                            }
                        )
                pdata["answer_details"] = new_details
            return True, True, "Updated answer_names", []

    if gid == "linem_up":
        if field in ("home_lineup", "away_lineup"):
            existing_arr = pdata.get(field)
            ok_s, res_s, ch_s = _apply_structured_array_review_patch(
                gid, field, existing_arr, curr, corr
            )
            if not ok_s:
                return False, False, f"{res_s} for [{gid} {puzzle_id}]", []
            if ch_s:
                pdata[field] = res_s
            return True, ch_s, (f"Updated {field}" if ch_s else "Already present"), []
        if field in ("home_hidden_players", "away_hidden_players"):
            existing_list = pdata.get(field)
            ok_p, new_list, ch_p = _patch_league_pack_pool_list(existing_list, curr, corr)
            if not ok_p:
                return False, False, f"{new_list} for [{gid} {puzzle_id}]", []
            if ch_p:
                pdata[field] = new_list
                pdata["total_missing"] = len(pdata.get("home_hidden_players") or []) + len(
                    pdata.get("away_hidden_players") or []
                )
            return True, ch_p, (f"Updated {field}" if ch_p else "Already present"), []

        existing = pdata.get(field)
        if curr and not _review_scalar_matches(existing, curr):
            return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
        new_val = corr
        if field in ("home_club_score", "away_club_score", "attendance"):
            ok_num, new_val = _coerce_numeric_review_value(corr, allow_float=False)
            if not ok_num:
                return False, False, f"{new_val} for [{gid} {puzzle_id}] {field}", []
        if existing == new_val:
            return True, False, "Already present", []
        pdata[field] = new_val
        return True, True, f"Updated {field}", []

    if gid == "teammates":
        if field == "teammates":
            existing_arr = pdata.get("teammates")
            ok_s, res_s, ch_s = _apply_structured_array_review_patch(
                gid, "teammates", existing_arr, curr, corr
            )
            if not ok_s:
                return False, False, f"{res_s} for [{gid} {puzzle_id}]", []
            if ch_s:
                pdata["teammates"] = res_s
            return True, ch_s, ("Updated teammates" if ch_s else "Already present"), []

        main_p = pdata.get("main_player")
        if not isinstance(main_p, dict):
            return False, False, f"Missing main_player dict for [{gid} {puzzle_id}]", []
        existing = main_p.get(field)
        if curr and not _review_scalar_matches(existing, curr):
            return False, False, f"Current value mismatch for [{gid} {puzzle_id}] {field}", []
        new_val = corr
        if field in ("peak_value_eur", "player_id"):
            ok_num, new_val = _coerce_numeric_review_value(corr, allow_float=False)
            if not ok_num:
                return False, False, f"{new_val} for [{gid} {puzzle_id}] {field}", []
        if existing == new_val:
            return True, False, "Already present", []
        main_p[field] = new_val
        return True, True, f"Updated main_player.{field}", []

    if gid == "more_or_less":
        chain = pdata.get("chain")
        if not isinstance(chain, list) or not chain:
            return False, False, f"Missing chain list for [{gid} {puzzle_id}]", []

        is_stat_key_field = field == "stat_value" or "." in field or field == "peak_market_value"
        if is_stat_key_field:
            candidates = list(chain)
            if step_filter is not None:
                step_num = _parse_positive_int(step_filter)
                if step_num is None or step_num > len(chain):
                    return (
                        False,
                        False,
                        f"Invalid step_number {step_filter} for [{gid} {puzzle_id}]",
                        [],
                    )
                candidates = [chain[step_num - 1]]
            elif field != "stat_value":
                by_key = [
                    n for n in candidates if isinstance(n, dict) and n.get("stat_key") == field
                ]
                if by_key:
                    candidates = by_key

            explicit_name = str(item.get("playerName") or item.get("player_name") or "").strip()
            if explicit_name:
                exp_norm = normalize_str(explicit_name)
                candidates = [
                    n for n in candidates if normalize_str(str(n.get("name") or "")) == exp_norm
                ]
            if curr:
                curr_matched = [
                    n for n in candidates if _more_or_less_values_equal(n.get("stat_value"), curr)
                ]
                if curr_matched:
                    candidates = curr_matched
                else:
                    return (
                        False,
                        False,
                        f"No chain node matched '{field}' with current='{curr}' for [{gid} {puzzle_id}]",
                        [],
                    )
            if not candidates:
                return False, False, f"No matching chain node for [{gid} {puzzle_id}] {field}", []
            if len(candidates) > 1:
                return (
                    False,
                    False,
                    f"Ambiguous chain node for [{gid} {puzzle_id}] {field}; provide step or current",
                    [],
                )
            node = candidates[0]
            stat_field = node.get("stat_key") if field == "stat_value" else field
            ok_c, new_val = _coerce_more_or_less_value(stat_field, node.get("stat_value"), corr)
            if not ok_c:
                return False, False, f"{new_val} for [{gid} {puzzle_id}] {field}", []
            if node.get("stat_value") == new_val:
                return True, False, "Already present", []
            node["stat_value"] = new_val
            return True, True, f"Updated chain stat_value ({stat_field})", []

        targets, err = _select_list_items(chain, field)
        if err:
            return False, False, err, []
        changed = False
        for node in targets:
            if str(node.get(field) or "").strip() != corr:
                node[field] = corr
                changed = True
        return True, changed, (f"Updated chain.{field}" if changed else "Already present"), []

    return False, False, f"Unsupported League Mode review gameId '{gid}'", []


DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH = os.path.join(
    PROJECT_ROOT, "data", "approved_league_review_ledger.json"
)


def load_approved_league_review_ledger(ledger_path=None):
    """Loads the replayable approved League Mode review ledger."""
    path = ledger_path or DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH
    if not path or not os.path.isfile(path):
        return {"version": 1, "entries": []}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("entries"), list):
            return {"version": int(data.get("version") or 1), "entries": list(data["entries"])}
    except Exception:
        pass
    return {"version": 1, "entries": []}


def record_approved_league_review_ledger_entry(entry, ledger_path=None):
    """Appends a deduplicated League Mode review entry to the review ledger atomically.

    Returns (changed: bool, original_bytes_or_None).
    """
    path = ledger_path or DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH
    original_bytes = None
    if os.path.isfile(path):
        with open(path, "rb") as f:
            original_bytes = f.read()
    ledger = load_approved_league_review_ledger(ledger_path=path)
    entries = list(ledger.get("entries") or [])

    def _entry_key(e):
        return (
            str(e.get("gameId") or "").strip(),
            str(e.get("puzzleId") or "").strip(),
            str(e.get("field") or "").strip(),
            str(e.get("current") or "").strip(),
            str(e.get("correct") or "").strip(),
            e.get("stepNumber"),
            e.get("tableNumber"),
            str(e.get("playerName") or "").strip(),
        )

    new_key = _entry_key(entry)
    if any(_entry_key(existing) == new_key for existing in entries if isinstance(existing, dict)):
        return False, original_bytes

    entries.append(dict(entry))
    new_payload = {"version": int(ledger.get("version") or 1), "entries": entries}
    new_bytes = (json.dumps(new_payload, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    _atomic_write_bytes(path, new_bytes)
    return True, original_bytes


def apply_approved_review_to_league_pack(
    item,
    games_by_id=None,
    recompile=False,
    *,
    league_packs_root=None,
    name_pools_dir=None,
    review_ledger_path=None,
):
    """Validates an approved League Mode (`league:<slug>:<raw_id>`) Puzzle Review row,
    patches `games/league-packs/<slug>/<game_id>/c{N}.json` (plus shared pools under
    `games/league-packs/_pools/` and `games/pools/` for `player_chain` when required),
    recomputes compact chunk and `index.json` hashes, validates with
    `validate_patched_league_pack_entry`, and rolls back atomically on any failure.

    Returns (success: bool, message: str).
    """
    applied_date = str(item.get("appliedDate") or item.get("applied_date") or "").strip()
    if applied_date:
        return False, f"Review already applied on {applied_date}; refusing to replay"

    gid = str(item.get("gameId") or "").strip()
    if gid not in LEAGUE_PACK_GAME_MODES:
        return False, f"Unsupported League Mode review gameId '{gid}'"

    raw_puzzle_id = _resolve_review_puzzle_id(item)
    slug, raw_id = parse_league_mode_puzzle_id(raw_puzzle_id)
    if slug is None or raw_id is None:
        return False, f"Invalid League Mode puzzleId '{raw_puzzle_id}'"

    valid_slugs = _get_valid_league_slugs()
    if slug not in valid_slugs:
        return False, f"Unknown league slug '{slug}' in puzzleId '{raw_puzzle_id}'"

    raw_field = (item.get("field") or "").strip()
    field, parsed_step, parsed_table, parsed_player = _parse_scoped_review_field(raw_field)
    if (parsed_step is not None and parsed_step <= 0) or (
        parsed_table is not None and parsed_table <= 0
    ):
        return False, f"Invalid scope number in field '{raw_field}' for game '{gid}'"
    allowed_fields = _get_league_pack_allowed_review_fields(gid)
    if field not in allowed_fields:
        return False, f"Unknown field '{raw_field}' for game '{gid}'"

    curr = "" if item.get("current") is None else str(item.get("current")).strip()
    corr = "" if item.get("correct") is None else str(item.get("correct")).strip()
    if not corr:
        return False, f"Empty replacement value for [{gid} {raw_puzzle_id}] {field}"

    step_filter = item.get("stepNumber")
    if step_filter is None:
        step_filter = item.get("step_number")
    if parsed_step is not None:
        if step_filter is not None and str(step_filter).strip() != str(parsed_step):
            return (
                False,
                f"Conflicting step scope in field '{raw_field}' vs step_number='{step_filter}'",
            )
        step_filter = parsed_step

    table_filter = item.get("tableNumber")
    if table_filter is None:
        table_filter = item.get("table_number")
    if parsed_table is not None:
        if table_filter is not None and str(table_filter).strip() != str(parsed_table):
            return (
                False,
                f"Conflicting table scope in field '{raw_field}' vs table_number='{table_filter}'",
            )
        table_filter = parsed_table

    explicit_player_name = str(item.get("playerName") or item.get("player_name") or "").strip()
    if parsed_player is not None:
        if explicit_player_name and normalize_str(explicit_player_name) != normalize_str(
            parsed_player
        ):
            return (
                False,
                f"Conflicting player scope in field '{raw_field}' vs player_name='{explicit_player_name}'",
            )
        explicit_player_name = parsed_player

    effective_item = item
    if explicit_player_name and not str(item.get("playerName") or "").strip():
        effective_item = dict(item)
        effective_item["playerName"] = explicit_player_name

    packs_root = league_packs_root or os.path.join(PROJECT_ROOT, "games", "league-packs")
    pools_root = name_pools_dir or os.path.join(PROJECT_ROOT, "games", "pools")
    pack_dir = os.path.join(packs_root, slug, gid)
    manifest_path = os.path.join(pack_dir, "index.json")
    if not os.path.isfile(manifest_path):
        return False, f"League pack manifest '{manifest_path}' does not exist"

    with open(manifest_path, "rb") as mf:
        original_manifest_bytes = mf.read()
    manifest = json.loads(original_manifest_bytes.decode("utf-8"))
    chunk_hashes = list(manifest.get("chunks") or [])
    if not chunk_hashes:
        return False, f"League pack manifest '{manifest_path}' has no chunks"

    found_chunk_idx = None
    found_puzzle_idx = None
    found_global_idx = None
    found_chunk_path = None
    original_chunk_bytes = None
    chunk_payload = None
    global_offset = 0

    for c_idx in range(len(chunk_hashes)):
        c_path = os.path.join(pack_dir, f"c{c_idx}.json")
        if not os.path.isfile(c_path):
            return False, f"Missing chunk file '{c_path}'"
        with open(c_path, "rb") as cf:
            c_bytes = cf.read()
        c_obj = json.loads(c_bytes.decode("utf-8"))
        c_puzzles = c_obj.get("puzzles") or []
        for p_idx, entry in enumerate(c_puzzles):
            if not isinstance(entry, dict):
                continue
            entry_raw_id = str(entry.get("id") or entry.get("puzzle_num") or "").strip()
            if entry_raw_id == raw_id:
                found_chunk_idx = c_idx
                found_puzzle_idx = p_idx
                found_global_idx = global_offset + p_idx
                found_chunk_path = c_path
                original_chunk_bytes = c_bytes
                chunk_payload = c_obj
                break
        if found_chunk_idx is not None:
            break
        global_offset += len(c_puzzles)

    if found_chunk_idx is None:
        return False, f"Puzzle '{raw_id}' not found in league pack '{slug}/{gid}'"

    entry = chunk_payload["puzzles"][found_puzzle_idx]
    pdata = entry.get("data")

    ok, data_changed, msg, step0_pool_ops = _apply_review_to_league_puzzle_data(
        gid,
        pdata,
        effective_item,
        field=field,
        step_filter=step_filter,
        table_filter=table_filter,
        curr=curr,
        corr=corr,
        puzzle_id=raw_puzzle_id,
    )
    if not ok:
        return False, msg

    # Handle externalized player_chain step-0 pool patching if required
    pool_writes = []  # list of (path, new_bytes, orig_bytes_or_None)
    pool_changed = False
    replaced_old_pool_id = None
    replaced_old_pool_path = None
    if gid == "player_chain" and step0_pool_ops:
        steps = pdata.get("steps") or []
        if (
            steps
            and isinstance(steps[0], dict)
            and isinstance(steps[0].get("valid_players_pool"), dict)
        ):
            old_pool_ref = steps[0]["valid_players_pool"]
            old_pool_id = old_pool_ref.get("id")
            old_pool_path = os.path.join(packs_root, "_pools", f"{old_pool_id}.json")
            if not os.path.isfile(old_pool_path):
                return False, f"Missing player_chain pool file '{old_pool_path}'"
            with open(old_pool_path, encoding="utf-8") as pf:
                cur_pool_payload = json.load(pf)
            old_name_ref = cur_pool_payload.get("valid_names_pool") or {}
            old_name_id = old_name_ref.get("id")
            old_name_path = os.path.join(pools_root, f"{old_name_id}.json")
            if not os.path.isfile(old_name_path):
                return False, f"Missing player_chain lazy name pool '{old_name_path}'"
            with open(old_name_path, encoding="utf-8") as npf:
                cur_names = json.load(npf)

            latest_pool_tuple = None
            for _op_mode, op_curr, op_corr in step0_pool_ops:
                ok_pool, err_pool, pool_res = _patch_compact_player_chain_pool_for_review(
                    cur_pool_payload, cur_names, op_curr, op_corr
                )
                if not ok_pool:
                    return False, err_pool
                if pool_res[0]:
                    pool_changed = True
                    latest_pool_tuple = pool_res
                    cur_pool_payload = json.loads(pool_res[3].decode("utf-8"))
                    cur_names = json.loads(pool_res[6].decode("utf-8"))

            if pool_changed and latest_pool_tuple is not None:
                (
                    _p_ch,
                    new_pool_id,
                    new_pool_hash,
                    new_pool_bytes,
                    new_name_pool_id,
                    new_name_pool_hash,
                    new_name_pool_bytes,
                ) = latest_pool_tuple
                if old_pool_id and old_pool_id != new_pool_id:
                    replaced_old_pool_id = old_pool_id
                    replaced_old_pool_path = old_pool_path
                steps[0]["valid_players_pool"] = {"id": new_pool_id, "v": new_pool_hash}

                new_pool_path = os.path.join(packs_root, "_pools", f"{new_pool_id}.json")
                orig_new_pool = None
                if os.path.isfile(new_pool_path):
                    with open(new_pool_path, "rb") as f_existing:
                        orig_new_pool = f_existing.read()
                pool_writes.append((new_pool_path, new_pool_bytes, orig_new_pool))

                new_name_path = os.path.join(pools_root, f"{new_name_pool_id}.json")
                orig_new_name = None
                if os.path.isfile(new_name_path):
                    with open(new_name_path, "rb") as f_existing:
                        orig_new_name = f_existing.read()
                pool_writes.append((new_name_path, new_name_pool_bytes, orig_new_name))

                puzzle_pools = list(manifest.get("puzzle_pools") or [])
                if found_global_idx < len(puzzle_pools):
                    puzzle_pools[found_global_idx] = new_pool_id
                manifest["puzzle_pools"] = puzzle_pools

                pools_map = dict(manifest.get("pools") or {})
                pools_map[new_pool_id] = new_pool_hash
                if old_pool_id and old_pool_id != new_pool_id and old_pool_id not in puzzle_pools:
                    pools_map.pop(old_pool_id, None)
                manifest["pools"] = dict(sorted(pools_map.items()))

    if not data_changed and not pool_changed:
        return (
            True,
            f"Already present in {found_chunk_path} [{gid} {raw_puzzle_id}] {field}",
        )

    # Recompute compact chunk bytes, chunk hash, and manifest version hash
    new_chunk_bytes = _serialize_compact_pack_json(chunk_payload)
    new_chunk_hash = _short_sha256_pack(new_chunk_bytes)
    chunk_hashes[found_chunk_idx] = new_chunk_hash
    manifest["chunks"] = chunk_hashes

    manifest_core = {k: v for k, v in manifest.items() if k != "version"}
    new_version = _short_sha256_pack(_serialize_compact_pack_json(manifest_core))
    new_manifest = {**manifest_core, "version": new_version}
    new_manifest_bytes = _serialize_compact_pack_json(new_manifest)

    effective_review_ledger_path = review_ledger_path
    if effective_review_ledger_path is None and league_packs_root is None:
        effective_review_ledger_path = DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH

    review_ledger_entry = None
    if effective_review_ledger_path:
        now_iso = datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        review_ledger_entry = {
            "gameId": gid,
            "puzzleId": raw_puzzle_id,
            "field": raw_field,
            "current": curr,
            "correct": corr,
            "applied_at": now_iso,
        }
        if step_filter is not None:
            review_ledger_entry["stepNumber"] = step_filter
        if table_filter is not None:
            review_ledger_entry["tableNumber"] = table_filter
        if explicit_player_name:
            review_ledger_entry["playerName"] = explicit_player_name
        if item.get("rowIndex") is not None:
            review_ledger_entry["rowIndex"] = item.get("rowIndex")

    review_ledger_changed = False
    original_review_ledger_bytes = None
    written_pool_records = []

    def _rollback_league_review_writes():
        _atomic_write_bytes(found_chunk_path, original_chunk_bytes)
        _atomic_write_bytes(manifest_path, original_manifest_bytes)
        for p_path, orig_bytes in written_pool_records:
            if orig_bytes is None:
                if os.path.exists(p_path):
                    try:
                        os.unlink(p_path)
                    except OSError:
                        pass
            else:
                _atomic_write_bytes(p_path, orig_bytes)
        if review_ledger_changed and effective_review_ledger_path:
            if original_review_ledger_bytes is None:
                if os.path.exists(effective_review_ledger_path):
                    try:
                        os.unlink(effective_review_ledger_path)
                    except OSError:
                        pass
            else:
                _atomic_write_bytes(effective_review_ledger_path, original_review_ledger_bytes)

    try:
        for p_path, p_bytes, orig_bytes in pool_writes:
            os.makedirs(os.path.dirname(os.path.abspath(p_path)), exist_ok=True)
            _atomic_write_bytes(p_path, p_bytes)
            written_pool_records.append((p_path, orig_bytes))
        _atomic_write_bytes(found_chunk_path, new_chunk_bytes)
        _atomic_write_bytes(manifest_path, new_manifest_bytes)
        if effective_review_ledger_path and review_ledger_entry is not None:
            review_ledger_changed, original_review_ledger_bytes = (
                record_approved_league_review_ledger_entry(
                    review_ledger_entry, ledger_path=effective_review_ledger_path
                )
            )
        errors = validate_patched_league_pack_entry(
            gid,
            slug,
            raw_id,
            found_chunk_path,
            manifest_path,
            found_chunk_idx,
            found_puzzle_idx,
            found_global_idx,
            league_packs_root=packs_root,
            name_pools_dir=pools_root,
            skip_override_player_check=True,
        )
    except Exception as exc:
        _rollback_league_review_writes()
        return (
            False,
            f"Deterministic re-validation crashed after League Mode review (rolled back): {type(exc).__name__}: {exc}",
        )

    if errors:
        _rollback_league_review_writes()
        return (
            False,
            f"Deterministic re-validation failed after League Mode review (rolled back): {errors[0]}",
        )

    if (
        replaced_old_pool_id
        and replaced_old_pool_path
        and not _is_league_player_chain_pool_referenced(packs_root, replaced_old_pool_id)
    ):
        try:
            os.unlink(replaced_old_pool_path)
        except FileNotFoundError:
            pass

    return (
        True,
        f"Updated {found_chunk_path} [{gid} {raw_puzzle_id}] {field}",
    )


def _write_applied_manifest(manifest_path, applied_items):
    if not manifest_path:
        return
    manifest_dir = os.path.dirname(os.path.abspath(manifest_path))
    if manifest_dir and not os.path.exists(manifest_dir):
        os.makedirs(manifest_dir, exist_ok=True)
    _atomic_write_bytes(
        manifest_path,
        json.dumps(applied_items, indent=2, ensure_ascii=False).encode("utf-8"),
    )


def mark_overrides_applied_from_manifest(manifest_path, require_non_empty=False):
    """Reads an override manifest and stamps Applied Date via mark_override_applied()."""

    def _parse(entry):
        row_index, gid = entry.get("rowIndex"), str(entry.get("gameId") or "").strip()
        if row_index is None or not gid:
            return None
        puzzle_id = str(entry.get("puzzleId") or entry.get("puzzleNum") or "").strip()
        player_name = str(entry.get("player_name") or "").strip()
        return (
            (row_index, gid, puzzle_id),
            {"puzzle_num": entry.get("puzzleNum"), "player_name": player_name},
            f"[{gid} #{puzzle_id} row {row_index}] '{player_name}'",
        )

    return _mark_items_applied_from_manifest(
        manifest_path, "Override", _parse, mark_override_applied, require_non_empty
    )


def sync_approved_overrides(
    recompile=True,
    mark_applied=True,
    manifest_path=None,
    *,
    raise_on_error=False,
):
    """Syncs approved Puzzle Overrides rows from Google Sheets to daily CSVs and static league packs."""

    def _skip_unscoped_non_numeric(item):
        _, is_non_numeric = _resolve_override_daily_puzzle_num(item)
        if not is_non_numeric:
            return False
        slug, _ = parse_league_mode_puzzle_id(item.get("puzzleId"))
        if slug is not None:
            return False
        row_index = item.get("rowIndex")
        game_id = item.get("gameId")
        puzzle_id = item.get("puzzleId")
        warning_msg = (
            f"Skipping unscoped non-numeric override "
            f"(rowIndex={row_index}, gameId={game_id}, puzzleId={puzzle_id}): "
            f"expected league:<slug>:<raw_id> format"
        )
        print(f"  ⏭️ {warning_msg}")
        if os.environ.get("GITHUB_ACTIONS", "").strip().lower() == "true":
            print(f"::warning::{warning_msg}")
        return True

    def _apply_daily_or_league(item, games_by_id=None, recompile=True):
        slug, _ = parse_league_mode_puzzle_id(item.get("puzzleId"))
        if slug is not None:
            return apply_approved_override_to_league_pack(
                item, games_by_id=games_by_id, recompile=recompile
            )
        return apply_approved_override_to_csv(item, games_by_id=games_by_id, recompile=recompile)

    def _build_entry(item):
        slug, _ = parse_league_mode_puzzle_id(item.get("puzzleId"))
        if slug is not None:
            pnum = _parse_positive_int(item.get("puzzleNum"))
            return {
                "rowIndex": item.get("rowIndex"),
                "gameId": str(item.get("gameId") or "").strip(),
                "puzzleId": str(item.get("puzzleId") or "").strip(),
                "puzzleNum": pnum,
                "player_name": str(item.get("player_name") or "").strip(),
            }
        pnum, _ = _resolve_override_daily_puzzle_num(item)
        return {
            "rowIndex": item.get("rowIndex"),
            "gameId": str(item.get("gameId") or "").strip(),
            "puzzleId": str(item.get("puzzleId") or pnum),
            "puzzleNum": pnum,
            "player_name": str(item.get("player_name") or "").strip(),
        }

    return _sync_approved_sheet_items(
        "override",
        _apply_daily_or_league,
        _build_entry,
        lambda e: mark_override_applied(
            e["rowIndex"],
            e["gameId"],
            e["puzzleId"],
            puzzle_num=e["puzzleNum"],
            player_name=e["player_name"],
        ),
        recompile=recompile,
        mark_applied=mark_applied,
        manifest_path=manifest_path,
        pre_filter=_skip_unscoped_non_numeric,
        raise_on_error=raise_on_error,
    )


def send_webhook_report(
    target_date,
    puzzle_num,
    status,
    games_audited,
    issues_count,
    fixes_count,
    exec_time,
    summary,
    flagged_reviews=None,
):
    admin_token = get_admin_api_token()
    if not admin_token:
        print("  [Google Sheets] Warning: ADMIN_API_TOKEN not set; skipping webhook report.")
        return False

    payload = {
        "type": "puzzle_audit",
        "adminToken": admin_token,
        "targetDate": target_date,
        "puzzleNum": puzzle_num,
        "status": status,
        "gamesAudited": games_audited,
        "issuesCount": issues_count,
        "fixesCount": fixes_count,
        "execTimeSec": round(exec_time, 2),
        "summary": summary,
        "flaggedReviews": flagged_reviews or [],
    }

    try:
        res_json = post_gas_json(
            FEEDBACK_WEBHOOK_URL,
            payload,
            expected_statuses=("success",),
            timeout=15,
            max_retries=3,
            initial_backoff_seconds=1.0,
            max_backoff_seconds=8.0,
            max_total_backoff_seconds=15.0,
            context_label="puzzle_audit",
        )
        print(
            f"  [Google Sheets] Audit logged to 'Puzzle Audits' & 'Puzzle Review' tabs: "
            f"{json.dumps(res_json, ensure_ascii=False)}"
        )
        return True
    except GasHttpError as e:
        print(f"  [Google Sheets] Warning: Failed to send webhook report: {e}")
        return False
    except Exception as e:
        print(f"  [Google Sheets] Warning: Failed to send webhook report: {e}")
        return False


_OFFSET_RANGE_RE = re.compile(r"^\s*(-?\d+)\s*-\s*(-?\d+)\s*$")


def parse_offsets_arg(offsets_str, default_offset):
    """Parse --offsets argument (e.g. '0-7', '-7-0', '-7--1', or '0,1,2') into integer day offsets."""
    if not offsets_str:
        return [default_offset]
    result = []
    for part in offsets_str.split(","):
        part = part.strip()
        if not part:
            continue
        match = _OFFSET_RANGE_RE.match(part)
        if match:
            start_i, end_i = int(match.group(1)), int(match.group(2))
            if end_i < start_i:
                raise ValueError(f"Invalid offset range '{part}'")
            result.extend(range(start_i, end_i + 1))
        else:
            result.append(int(part))
    return result or [default_offset]


GERMAN_TRANSFERMARKT_LABELS = {
    "Neukaledonien",
    "St. Vincent & Grenadinen",
    "Turks- and Caicosinseln",
}

KNOWN_SPLIT_NON_CANONICAL_LABELS = {
    "Türkiye",
    "Korea, South",
    "Korea, North",
    "Cote d'Ivoire",
    "Côte d'Ivoire",
    "Bosnia-Herzegovina",
    "Bosnia & Herzegovina",
    "Neukaledonien",
    "St. Vincent & Grenadinen",
    "Turks- and Caicosinseln",
    "Southern Sudan",
    "Hongkong",
    "Republic of Ireland",
}


def verify_nationality_taxonomy(root_dir=PROJECT_ROOT, verifier=None):
    """
    Build-time taxonomy audit across all_players.json, .player_career_db.pkl,
    all daily game CSVs, and data/daily_linem_up_games.json.

    Verifies:
      - Zero split / non-canonical nation labels
      - Zero German Transfermarkt labels
      - Zero unmapped nationalities (every non-empty value is in data/nationality_taxonomy.json)
      - Zero '🌐' fallback flags in Lin'em Up datasets

    Returns list of error strings (empty list means PASS).
    """
    canonical_set = get_canonical_nationalities(root_dir=root_dir)
    errors = []

    def _check_value(source, raw_val):
        if raw_val is None:
            return
        val = str(raw_val).strip()
        if not val or val.lower() in ("unknown", "nan", "none"):
            return
        if val in GERMAN_TRANSFERMARKT_LABELS:
            errors.append(f"{source}: German Transfermarkt label found: '{val}'")
            return
        canon = normalize_nationality(val, root_dir=root_dir)
        if canon != val:
            errors.append(f"{source}: Non-canonical/split nationality '{val}' (expected '{canon}')")
            return
        if val not in canonical_set or not is_known_nationality(val, root_dir=root_dir):
            errors.append(
                f"{source}: Unmapped nationality not in data/nationality_taxonomy.json: '{val}'"
            )

    # 1. all_players.json
    ap_path = os.path.join(root_dir, "all_players.json")
    if os.path.exists(ap_path):
        verifier_ap_path = getattr(verifier, "_cached_players_path", None)
        verifier_raw_nats = getattr(verifier, "raw_nationalities", None)
        if (
            verifier is not None
            and verifier_raw_nats is not None
            and verifier_ap_path is not None
            and os.path.realpath(ap_path) == os.path.realpath(verifier_ap_path)
            and getattr(verifier, "all_players", None)
            is getattr(verifier, "_player_indexes_list_ref", None)
            and len(verifier.all_players)
            == getattr(verifier, "_player_indexes_all_players_len", -1)
        ):
            for nat in sorted(verifier_raw_nats):
                _check_value("all_players.json", nat)
        else:
            ap_data = load_raw_all_players(ap_path)
            seen_ap = set()
            for p in ap_data:
                nat = p.get("Nationality", "")
                if nat and nat not in seen_ap:
                    seen_ap.add(nat)
                    _check_value("all_players.json", nat)

    # 2. .player_career_db.pkl
    pkl_path = os.path.join(root_dir, ".player_career_db.pkl")
    if os.path.exists(pkl_path):
        db = load_career_db_cached(pkl_path)
        if isinstance(db, tuple) and len(db) >= 3:
            player_metadata = db[1]
            club_to_entities = db[2]
            seen_pkl = set()
            for meta in player_metadata.values():
                if isinstance(meta, dict):
                    nat = meta.get("nationality", "")
                    if nat and nat not in seen_pkl:
                        seen_pkl.add(nat)
                        _check_value(".player_career_db.pkl (player_metadata)", nat)
            for bad_label in sorted(KNOWN_SPLIT_NON_CANONICAL_LABELS):
                if bad_label in club_to_entities:
                    errors.append(
                        f".player_career_db.pkl (club_to_entities): Non-canonical country key '{bad_label}'"
                    )
            youth_pkl_clubs = sorted(
                club_key
                for club_key, eids in club_to_entities.items()
                if isinstance(club_key, str)
                and eids
                and (is_youth_or_reserve_club_name(club_key) or is_womens_club_name(club_key))
            )
            if youth_pkl_clubs:
                errors.append(
                    f".player_career_db.pkl (club_to_entities): Found {len(youth_pkl_clubs)} "
                    f"youth/reserve/school/women's club(s) (sample: {youth_pkl_clubs[:5]})"
                )

    # 3. Simple daily CSVs
    csv_checks = [
        ("daily_scorers_games.csv", ["nationality"]),
        ("daily_nationality_transfer_games.csv", ["nationality_name", "selected_nationality"]),
        ("daily_passport_fc_games.csv", ["nationality"]),
        ("daily_played_with_games.csv", ["mystery_nationality", "teammate_nationality"]),
        ("daily_destination_games.csv", ["country_of_citizenship"]),
        ("daily_player_chain_games.csv", ["target_nationality"]),
        ("daily_teammates_games.csv", ["nationality"]),
    ]
    for fname, cols in csv_checks:
        fpath = os.path.join(root_dir, fname)
        if not os.path.exists(fpath):
            continue
        seen_vals = set()
        with open(fpath, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                for col in cols:
                    val = row.get(col, "")
                    if val and (col, val) not in seen_vals:
                        seen_vals.add((col, val))
                        _check_value(f"{fname}[{col}]", val)

    # 4. daily_this_and_that_games.csv (JSON answer_details)
    tat_path = os.path.join(root_dir, "daily_this_and_that_games.csv")
    if os.path.exists(tat_path):
        seen_tat = set()
        with open(tat_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                if not row.get("answer_details"):
                    continue
                for detail in json.loads(row["answer_details"]):
                    if isinstance(detail, dict):
                        nat = detail.get("nationality", "")
                        if nat and nat not in seen_tat:
                            seen_tat.add(nat)
                            _check_value("daily_this_and_that_games.csv[answer_details]", nat)

    # 5. data/daily_linem_up_games.json
    lu_json_path = os.path.join(root_dir, "data", "daily_linem_up_games.json")
    if os.path.exists(lu_json_path):
        with open(lu_json_path, encoding="utf-8") as f:
            lu_games = json.load(f)
        seen_lu = set()
        for g in lu_games:
            gday = g.get("game_day")
            for side in ("home_lineup", "away_lineup"):
                for p in g.get(side, []):
                    nat = p.get("nationality", "")
                    if nat and nat not in seen_lu:
                        seen_lu.add(nat)
                        _check_value("data/daily_linem_up_games.json", nat)
                    if p.get("flag") == "🌐":
                        errors.append(
                            f"data/daily_linem_up_games.json (Day {gday}): Fallback globe '🌐' for {p.get('player_name')} ({nat})"
                        )

    # 6. daily_linem_up_games.csv
    lu_csv_path = os.path.join(root_dir, "daily_linem_up_games.csv")
    if os.path.exists(lu_csv_path):
        seen_lu_csv = set()
        with open(lu_csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                gday = row.get("game_day")
                for col in ("home_lineup", "away_lineup"):
                    if not row.get(col):
                        continue
                    for p in json.loads(row[col]):
                        if isinstance(p, dict):
                            nat = p.get("nationality", "")
                            if nat and nat not in seen_lu_csv:
                                seen_lu_csv.add(nat)
                                _check_value("daily_linem_up_games.csv", nat)
                            if p.get("flag") == "🌐":
                                errors.append(
                                    f"daily_linem_up_games.csv (Day {gday}): Fallback globe '🌐' for {p.get('player_name')} ({nat})"
                                )

    # 7. daily_teammates_games.csv (nested teammates[].nationality)
    tm_csv_path = os.path.join(root_dir, "daily_teammates_games.csv")
    if os.path.exists(tm_csv_path):
        seen_tm_nested = set()
        with open(tm_csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                raw_tms = row.get("teammates")
                if not raw_tms:
                    continue
                for tm in json.loads(raw_tms):
                    if isinstance(tm, dict):
                        nat = tm.get("nationality", "")
                        if nat and nat not in seen_tm_nested:
                            seen_tm_nested.add(nat)
                            _check_value("daily_teammates_games.csv[teammates[].nationality]", nat)

    # 8. daily_player_chain_games.csv step country labels (club, active_clubs, new_constraint, active_constraints)
    def _check_step_country_label(source, raw_val):
        if raw_val is None:
            return
        val = str(raw_val).strip()
        if not val:
            return
        if val.startswith("Played for "):
            val = val[len("Played for ") :].strip()
        if not val:
            return
        if val in GERMAN_TRANSFERMARKT_LABELS:
            errors.append(f"{source}: German Transfermarkt label found: '{val}'")
            return
        if is_known_nationality(val, root_dir=root_dir):
            canon = normalize_nationality(val, root_dir=root_dir)
            if canon and canon != val:
                errors.append(
                    f"{source}: Non-canonical/split country label '{val}' (expected '{canon}')"
                )

    pc_csv_path = os.path.join(root_dir, "daily_player_chain_games.csv")
    if os.path.exists(pc_csv_path):
        seen_pc_step = set()
        with open(pc_csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                for col in ("club", "new_constraint"):
                    val = (row.get(col) or "").strip()
                    if val and (col, val) not in seen_pc_step:
                        seen_pc_step.add((col, val))
                        _check_step_country_label(f"daily_player_chain_games.csv[{col}]", val)
                for col in ("active_clubs", "active_constraints"):
                    raw_list = row.get(col)
                    if not raw_list:
                        continue
                    for item in json.loads(raw_list):
                        if item and (col, item) not in seen_pc_step:
                            seen_pc_step.add((col, item))
                            _check_step_country_label(f"daily_player_chain_games.csv[{col}]", item)

    # 9. League-pack player_chain JSON files
    lp_root = os.path.join(root_dir, "games", "league-packs")
    if os.path.isdir(lp_root):
        for league_slug in sorted(os.listdir(lp_root)):
            pc_dir = os.path.join(lp_root, league_slug, "player_chain")
            if not os.path.isdir(pc_dir):
                continue
            for fname in sorted(os.listdir(pc_dir)):
                if not fname.endswith(".json"):
                    continue
                jf = os.path.join(pc_dir, fname)
                rel_src = os.path.relpath(jf, root_dir)
                try:
                    with open(jf, encoding="utf-8") as f:
                        payload = json.load(f)
                except Exception:
                    continue
                seen_lp = set()
                for puzzle in payload.get("puzzles", []):
                    pdata = puzzle.get("data") or {}
                    tnat = pdata.get("target_nationality", "")
                    if tnat and ("target_nationality", tnat) not in seen_lp:
                        seen_lp.add(("target_nationality", tnat))
                        _check_value(f"{rel_src}[target_nationality]", tnat)
                    for st in pdata.get("steps", []):
                        for col in ("club", "new_constraint"):
                            val = (st.get(col) or "").strip()
                            if val and (col, val) not in seen_lp:
                                seen_lp.add((col, val))
                                _check_step_country_label(f"{rel_src}[{col}]", val)
                        for col in ("active_clubs", "active_constraints"):
                            for item in st.get(col) or []:
                                if item and (col, item) not in seen_lp:
                                    seen_lp.add((col, item))
                                    _check_step_country_label(f"{rel_src}[{col}]", item)

    if verifier is not None:
        for err in errors:
            verifier.log_issue("nationality_taxonomy", 0, "ERROR", err)

    return errors


def recompile_fixed_games(
    games,
    puzzles_verified,
    offset,
    compile_fn=None,
    export_archive_fn=None,
    *,
    base_date=None,
    schedule_ledger=None,
    exported_games=None,
):
    """Recompile live/archive HTML only for today (offset=0) or in-window past archive offsets."""
    if offset > 0:
        print(
            f"\n⏭️ Skipping HTML recompilation for forward offset +{offset} "
            "(database fixes saved without overwriting live or archive HTML)."
        )
        return []

    archive_day_offset = abs(offset)
    compiler = compile_fn if compile_fn is not None else compile_game
    should_export_archive = export_archive_fn is not None or compile_fn is None
    exported = exported_games if exported_games is not None else set()
    recompiled = []

    print(
        f"\n🔄 Recompiling game HTML files with fresh entities (day_offset={archive_day_offset})..."
    )
    for g in games:
        gid = g["id"]
        entry = puzzles_verified.get(gid)
        if isinstance(entry, tuple) and len(entry) == 2:
            chrono_pnum, content_id = entry
        elif isinstance(entry, int) and not isinstance(entry, bool):
            raise TypeError(
                f"recompile_fixed_games expected a (chrono_pnum, content_id) tuple for '{gid}', "
                f"got bare int {entry!r}"
            )
        else:
            continue

        if (
            not isinstance(chrono_pnum, int)
            or isinstance(chrono_pnum, bool)
            or chrono_pnum <= 0
            or not isinstance(content_id, int)
            or isinstance(content_id, bool)
            or content_id <= 0
        ):
            continue

        max_back_days = int(g.get("maxBackDays", 7))
        if archive_day_offset <= max_back_days:
            compiler(
                g,
                chrono_pnum,
                day_offset=archive_day_offset,
                content_puzzle_id=content_id,
            )
            recompiled.append((gid, chrono_pnum, archive_day_offset, content_id))
            if should_export_archive and gid not in exported:
                _refresh_published_puzzle_archive(
                    g,
                    base_date=base_date,
                    schedule_ledger=schedule_ledger,
                    export_archive_fn=export_archive_fn,
                )
                exported.add(gid)
    return recompiled


def _parse_ai_outage_threshold(raw_value):
    try:
        value = float(raw_value)
    except (TypeError, ValueError) as exc:
        raise argparse.ArgumentTypeError(
            f"invalid --ai-outage-threshold value {raw_value!r}: expected a float in (0.0, 1.0]"
        ) from exc
    if not math.isfinite(value) or value <= 0.0 or value > 1.0:
        raise argparse.ArgumentTypeError(
            f"invalid --ai-outage-threshold value {raw_value!r}: must be in (0.0, 1.0]"
        )
    return value


def main():
    start_time = time.time()
    parser = argparse.ArgumentParser(
        description="Proactive Daily Puzzle Verification & Auto-Sync Cron"
    )
    parser.add_argument(
        "--offset",
        type=int,
        default=1,
        help="Day offset to audit (default: 1 = tomorrow's puzzle).",
    )
    parser.add_argument(
        "--offsets",
        type=str,
        default="",
        help="Range or comma-separated day offsets to audit (e.g. '0-7' for freshness check).",
    )
    parser.add_argument(
        "--all-days",
        action="store_true",
        default=False,
        help="Audit all 1..cycleDays from games.json across all active modes plus master entity catalogs.",
    )
    parser.add_argument(
        "--audit-master-entities",
        action="store_true",
        default=False,
        help="Run master entity catalog integrity audit on all_players.json and all_clubs.json.",
    )
    parser.add_argument(
        "--strict-league-data",
        action="store_true",
        default=False,
        help="Treat missing appearances.csv / empty league data as ERROR instead of WARNING.",
    )
    parser.add_argument(
        "--puzzle", type=int, default=0, help="Explicit puzzle number (1..cycleDays) to verify."
    )
    parser.add_argument(
        "--game",
        type=str,
        default="",
        help="Specific game ID to verify (default: all active games).",
    )
    parser.add_argument(
        "--fix",
        action="store_true",
        default=True,
        help="Automatically fix missing entities and recompile (default: True).",
    )
    parser.add_argument(
        "--no-fix", dest="fix", action="store_false", help="Do not apply auto-fixes."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Audit only without writing any files or changes to disk.",
    )
    parser.add_argument(
        "--ai-guard",
        action="store_true",
        default=True,
        help="Enable proactive search-grounded Gemini fact-checking (default: True).",
    )
    parser.add_argument(
        "--no-ai-guard", dest="ai_guard", action="store_false", help="Disable LLM fact-checking."
    )
    parser.add_argument(
        "--max-workers",
        type=int,
        default=2,
        help="Maximum concurrent worker threads for Tier 2 AI verification (default: 2).",
    )
    parser.add_argument(
        "--max-pool-candidates",
        type=int,
        default=8,
        help="Maximum Model 1 candidate players cross-examined per pool step/table (default: 8).",
    )
    parser.add_argument(
        "--include-step1",
        action="store_true",
        default=False,
        help="Always include Step 1 for player_chain and passport_fc in Tier 2 pool checks (pools < 10 are included automatically).",
    )
    parser.add_argument(
        "--report-sheet",
        action="store_true",
        default=True,
        help="Post audit summary to Google Sheet (default: True).",
    )
    parser.add_argument(
        "--no-report-sheet",
        dest="report_sheet",
        action="store_false",
        help="Skip Google Sheet webhook reporting.",
    )
    parser.add_argument(
        "--taxonomy-only",
        action="store_true",
        default=False,
        help="Run only the nationality taxonomy & flag integrity check across all datasets.",
    )
    parser.add_argument(
        "--sync-overrides-only",
        action="store_true",
        default=False,
        help="Run only approved Puzzle Overrides sync independently of --fix.",
    )
    parser.add_argument(
        "--sync-reviews-only",
        action="store_true",
        default=False,
        help="Run only approved Puzzle Reviews sync independently of --fix.",
    )
    parser.add_argument(
        "--defer-mark-applied",
        action="store_true",
        default=False,
        help="Do not stamp Applied Date in Google Sheets during --sync-overrides-only or --sync-reviews-only (for PR-based sync).",
    )
    parser.add_argument(
        "--applied-manifest",
        type=str,
        default="",
        help="Optional path to write a JSON manifest of applied rows during --sync-overrides-only or --sync-reviews-only.",
    )
    parser.add_argument(
        "--mark-applied-from-manifest",
        type=str,
        default="",
        help="Stamp Applied Date in Google Sheets for all override rows listed in the given JSON manifest and exit.",
    )
    parser.add_argument(
        "--mark-reviews-applied-from-manifest",
        type=str,
        default="",
        help="Stamp Applied Date in Google Sheets for all review rows listed in the given JSON manifest and exit.",
    )
    parser.add_argument(
        "--require-non-empty-manifest",
        action="store_true",
        default=False,
        help="Fail non-zero when --mark-applied-from-manifest or --mark-reviews-applied-from-manifest receives a missing or empty manifest.",
    )
    parser.add_argument(
        "--fail-on-ai-outage",
        action="store_true",
        default=False,
        help=(
            "Exit non-zero when --ai-guard runs without GEMINI_API_KEY, when 100%% of AI checks "
            "return error/skipped (AI_OUTAGE), or when AI failure rate meets or exceeds "
            "--ai-outage-threshold (AI_DEGRADED)."
        ),
    )
    parser.add_argument(
        "--ai-outage-threshold",
        type=_parse_ai_outage_threshold,
        default=0.5,
        help=(
            "Failure rate threshold in (0.0, 1.0] for classifying partial AI outages as "
            "AI_DEGRADED when --ai-guard is active (default: 0.5)."
        ),
    )
    parser.add_argument(
        "--league-pack-sample",
        type=int,
        default=0,
        help=(
            "Audit a deterministic rotating sample of N static League Mode puzzles from "
            "games/league-packs/ in advisory league-only mode (skips daily CSV audits)."
        ),
    )
    parser.add_argument(
        "--league-pack-seed",
        type=str,
        default="",
        help=(
            "Optional rotation seed for --league-pack-sample (YYYY-MM-DD date, YYYY-Www ISO week, "
            "or custom string; defaults to UTC calendar date)."
        ),
    )
    parser.add_argument(
        "--league-pack-leagues",
        type=str,
        default="",
        help=(
            "Optional comma-separated league slugs to filter --league-pack-sample "
            "(e.g. 'premier-league,champions-league')."
        ),
    )
    parser.add_argument(
        "--exit-zero",
        action="store_true",
        default=False,
        help="Always exit with status code 0 even if issues are flagged.",
    )
    args = parser.parse_args()

    if args.mark_applied_from_manifest:
        print(f"📝 Marking overrides applied from manifest: {args.mark_applied_from_manifest}")
        marked, failed = mark_overrides_applied_from_manifest(
            args.mark_applied_from_manifest,
            require_non_empty=args.require_non_empty_manifest,
        )
        print(f"  Summary: {marked} marked applied, {failed} failed.")
        if failed > 0 and not args.exit_zero:
            sys.exit(1)
        return

    if args.mark_reviews_applied_from_manifest:
        print(
            f"📝 Marking reviews applied from manifest: {args.mark_reviews_applied_from_manifest}"
        )
        marked, failed = mark_reviews_applied_from_manifest(
            args.mark_reviews_applied_from_manifest,
            require_non_empty=args.require_non_empty_manifest,
        )
        print(f"  Summary: {marked} marked applied, {failed} failed.")
        if failed > 0 and not args.exit_zero:
            sys.exit(1)
        return

    if args.sync_overrides_only:
        print("🔄 Running standalone approved Puzzle Overrides sync...")
        try:
            applied = sync_approved_overrides(
                recompile=not args.dry_run,
                mark_applied=not args.defer_mark_applied,
                manifest_path=args.applied_manifest or None,
                raise_on_error=True,
            )
        except Exception as err:
            print(f"❌ Approved overrides sync FAILED: {err}", file=sys.stderr)
            if not args.exit_zero:
                sys.exit(1)
            return
        print(f"✅ Approved overrides sync complete: {applied} override(s) applied.")
        return

    if args.sync_reviews_only:
        print("🔄 Running standalone approved Puzzle Reviews sync...")
        try:
            applied = sync_approved_reviews(
                recompile=not args.dry_run,
                mark_applied=not args.defer_mark_applied,
                manifest_path=args.applied_manifest or None,
                raise_on_error=True,
            )
        except Exception as err:
            print(f"❌ Approved reviews sync FAILED: {err}", file=sys.stderr)
            if not args.exit_zero:
                sys.exit(1)
            return
        print(f"✅ Approved reviews sync complete: {applied} review(s) applied.")
        return

    if args.taxonomy_only:
        print("🔍 Running build-time nationality taxonomy & flag check...")
        tax_errors = verify_nationality_taxonomy(root_dir=PROJECT_ROOT)
        if tax_errors:
            print(f"❌ Nationality taxonomy check FAILED with {len(tax_errors)} error(s):")
            for err in tax_errors:
                print(f"  - {err}")
            if not args.exit_zero:
                sys.exit(1)
        else:
            print(
                "✅ Nationality taxonomy check PASSED: zero split nations, zero German labels, zero unmapped nationalities, zero '🌐' fallback flags."
            )
        return

    league_pack_mode = int(args.league_pack_sample or 0) > 0
    if args.league_pack_sample < 0:
        parser.error("--league-pack-sample must be >= 0")

    offsets = parse_offsets_arg(args.offsets, args.offset)
    primary_offset = offsets[0]

    with open(GAMES_JSON, encoding="utf-8") as f:
        games = json.load(f)

    if args.game:
        games = [g for g in games if g["id"] == args.game]
        if not games:
            print(f"ERROR: Game ID '{args.game}' not found in {GAMES_JSON}")
            sys.exit(1)

    target_dt = (
        datetime.now(UTC)
        if league_pack_mode
        else (datetime.now(UTC) + timedelta(days=primary_offset))
    )
    target_date_str = target_dt.strftime("%Y-%m-%d")

    effective_fix_mode = False if league_pack_mode else args.fix
    verifier = PuzzleVerifier(
        fix_mode=effective_fix_mode,
        dry_run=args.dry_run,
        strict_league_data=args.strict_league_data,
    )

    print("\n=======================================================")
    print("🔍 PLAYMAKER PROACTIVE PUZZLE VERIFIER & AI FACT-CHECK")
    print("=======================================================")
    if league_pack_mode:
        print(
            f"Audit Scope:       LEAGUE PACK SAMPLE (N={args.league_pack_sample}, "
            f"seed={args.league_pack_seed or target_date_str}, "
            f"leagues={args.league_pack_leagues or 'all (high-dispute weighted)'})"
        )
    elif args.all_days:
        print("Audit Scope:       FULL CYCLE (1..cycleDays per game)")
    else:
        print(f"Target Date:       {target_date_str} (offsets: {offsets})")
    print(f"Games to Audit:    {len(games)} ({', '.join(g['id'] for g in games)})")
    print(
        f"Auto-Fix Mode:     {'ENABLED' if effective_fix_mode and not args.dry_run else 'DISABLED'}"
    )
    print(f"Dry Run:           {args.dry_run}")
    print(f"Strict League Data:{args.strict_league_data}")
    print(f"Proactive AI Guard:{'ENABLED' if args.ai_guard else 'DISABLED'}")
    print(f"Google Sheet Log:  {args.report_sheet}")
    print("-------------------------------------------------------\n")

    puzzles_verified = {}
    puzzles_by_offset = {}
    game_meta = {}
    league_pack_sample_info = None
    schedule_ledger = None

    if league_pack_mode:
        try:
            sampled_records, resolved_seed = select_league_pack_sample(
                args.league_pack_sample,
                seed_key=args.league_pack_seed or target_date_str,
                leagues_filter=args.league_pack_leagues or None,
                game_filter=args.game or None,
                root_dir=PROJECT_ROOT,
            )
        except ValueError as err:
            print(f"❌ Invalid league-pack sampling parameters: {err}", file=sys.stderr)
            sys.exit(2)

        sampled_summary = []
        for rec in sampled_records:
            adapted = build_league_pack_tier2_entry(
                rec["league_slug"],
                rec["game_id"],
                rec["entry"],
                root_dir=PROJECT_ROOT,
                players_by_id=verifier.players_by_id,
            )
            if not adapted:
                continue
            lp_id, question, summary_str, meta = adapted
            record_game_meta_entry(game_meta, rec["game_id"], lp_id, question, summary_str, meta)
            puzzles_verified.setdefault(rec["game_id"], []).append(lp_id)
            sampled_summary.append(
                {
                    "league": rec["league_slug"],
                    "game_id": rec["game_id"],
                    "puzzle_id": lp_id,
                    "chunk_file": rec["chunk_file"],
                }
            )
            print(
                f"🎯 [League Pack Sample] Selected [{rec['game_id']}] {lp_id} ({rec['chunk_file']})"
            )

        league_pack_sample_info = {
            "seed": resolved_seed,
            "requestedSampleSize": args.league_pack_sample,
            "selectedCount": len(sampled_summary),
            "leaguesFilter": _parse_league_pack_leagues_filter(args.league_pack_leagues),
            "gameFilter": args.game or "",
            "sampledPuzzles": sampled_summary,
        }
        print(
            f"\n  ✓ Selected {len(sampled_summary)} league-pack puzzle(s) for Tier 2 AI audit "
            f"(seed={resolved_seed})."
        )
    else:
        # Phase 0: Sync any Human-Approved Reviews & VAR Overrides from Google Sheet
        if not args.dry_run and args.fix:
            sync_approved_reviews()
            sync_approved_overrides()

        # Phase 0.5: Build-time nationality taxonomy & flag integrity check
        tax_errors = verify_nationality_taxonomy(root_dir=PROJECT_ROOT, verifier=verifier)
        if not tax_errors:
            print(
                "  ✓ [nationality_taxonomy] Zero split nations, zero German labels, zero unmapped nationalities, zero '🌐' fallback flags."
            )

        # Phase 0.75: Master catalog & supporting JSON dataset integrity audits
        if args.all_days or args.audit_master_entities:
            master_issues = verifier.audit_master_entities()
            if master_issues == 0:
                print(
                    "  ✓ [master_entities] Zero invisible Unicode characters, duplicate/broken IDs, or custom:* ID collisions."
                )
            else:
                print(
                    f"  ❌ [master_entities] Found {master_issues} master catalog integrity issue(s)."
                )

        dataset_issues = verifier.audit_supporting_datasets(root_dir=PROJECT_ROOT)
        if dataset_issues == 0:
            print(
                "  ✓ [supporting_datasets] data/player_career_stats_summary.json and historical_careers.json passed schema, parity, taxonomy, and ID alignment checks."
            )
        else:
            print(
                f"  ❌ [supporting_datasets] Found {dataset_issues} supporting JSON dataset issue(s)."
            )

        # Phase 1: Tier 1 Deterministic Audits (across all cycleDays or requested offsets)
        schedule_ledger = load_schedule_ledger()
        for g in games:
            gid = g["id"]
            if g.get("status") == "coming_soon" and not args.game:
                continue

            if args.all_days:
                cycle_days = int(g.get("cycleDays") or TOTAL_DAYS)
                before_count = len(verifier.issues)
                print(
                    f"🔍 [Tier 1 Full-Cycle] Checking [{g['name']}] — all {cycle_days} cycle days (1..{cycle_days})..."
                )
                for p_num in range(1, cycle_days + 1):
                    verifier.run_deterministic_audit(gid, p_num)
                puzzles_verified[gid] = f"1..{cycle_days}"
                g_errors = sum(
                    1 for i in verifier.issues[before_count:] if i["severity"] == "ERROR"
                )
                g_warnings = sum(
                    1 for i in verifier.issues[before_count:] if i["severity"] == "WARNING"
                )
                icon = "✓" if g_errors == 0 else "❌"
                print(
                    f"  {icon} [{gid}] 1..{cycle_days}: {g_errors} error(s), {g_warnings} warning(s)"
                )
                continue

            seen_pnums = []
            for off in offsets:
                if args.puzzle > 0:
                    chrono_pnum, content_id = None, args.puzzle
                else:
                    chrono_pnum, content_id = calculate_puzzle_num(
                        off,
                        g.get("launchDate", ""),
                        cycle_days=g.get("cycleDays"),
                        game_id=gid,
                        schedule_ledger=schedule_ledger,
                    )
                    if chrono_pnum is None or content_id is None:
                        print(
                            f"⏭️ [Tier 1 Deterministic] Skipping [{g['name']}] — offset {off} "
                            f"(pre-launch date before {g.get('launchDate', 'launch')})."
                        )
                        continue
                audit_pnum = content_id
                seen_pnums.append(audit_pnum)
                puzzles_by_offset.setdefault(off, {})[gid] = (chrono_pnum, content_id)
                if off == primary_offset or gid not in puzzles_verified:
                    puzzles_verified[gid] = (chrono_pnum, content_id)
                puzzle_label = (
                    f"Puzzle #{chrono_pnum}, content #{audit_pnum}"
                    if chrono_pnum is not None and chrono_pnum != audit_pnum
                    else f"Puzzle #{audit_pnum}"
                )
                print(
                    f"🔍 [Tier 1 Deterministic] Checking [{g['name']}] — offset {off} ({puzzle_label})..."
                )
                question, summary_str, meta = verifier.run_deterministic_audit(gid, audit_pnum)
                record_game_meta_entry(game_meta, gid, audit_pnum, question, summary_str, meta)

            # Freshness check: when auditing multiple offsets without an explicit --puzzle override,
            # consecutive scheduled daily offsets must resolve to distinct puzzle numbers.
            if len(seen_pnums) > 1 and args.puzzle == 0 and len(set(seen_pnums)) < len(seen_pnums):
                verifier.log_issue(
                    gid,
                    seen_pnums[0],
                    "ERROR",
                    f"Puzzle freshness violation across offsets {offsets}: repeated puzzle numbers {seen_pnums}",
                )

    # Phase 2: Tier 2 Proactive AI Fact-Check & Pool Expansion (Search-Grounded Gemini ONLY)
    gemini_key = get_gemini_api_key()
    has_ai_key = bool(gemini_key)
    if gemini_key and not os.environ.get("GEMINI_API_KEY"):
        os.environ["GEMINI_API_KEY"] = gemini_key

    if args.ai_guard:
        if not has_ai_key:
            print(
                "\n⚠️  SKIPPED AI FACT-CHECK: GEMINI_API_KEY is not set in environment or config.json."
            )
            print(
                "    Proactive search-grounded Gemini fact-checking was skipped cleanly (Tier 1 deterministic check ran)."
            )
            print(
                "    Set GEMINI_API_KEY in your environment, config.json, or GitHub Secrets to enable advisory AI checks."
            )
        else:
            max_workers = max(1, int(args.max_workers))
            max_pool_candidates = max(1, int(args.max_pool_candidates))
            reset_ai_runtime_state()
            print(
                f"\n🤖 [Tier 2 AI Guard] Running proactive 2-Model Consensus Verification "
                f"(max_workers={max_workers}, max_pool_candidates={max_pool_candidates}, include_step1={args.include_step1})..."
            )
            execute_tier2_tasks(
                verifier,
                game_meta,
                max_workers=max_workers,
                dry_run=args.dry_run,
                fix_mode=effective_fix_mode,
                max_pool_candidates=max_pool_candidates,
                include_step1=args.include_step1,
            )

    # Phase 3: Save database fixes (disabled in league-pack advisory mode)
    fixes_count = 0 if league_pack_mode else verifier.save_fixes()

    # Recompile if fixes applied
    if fixes_count > 0 and not args.dry_run and not league_pack_mode:
        if args.puzzle > 0:
            for g in games:
                if g["id"] in puzzles_verified:
                    recompile_scheduled_days_for_content_id(
                        g,
                        args.puzzle,
                        schedule_ledger=schedule_ledger,
                    )
        else:
            exported_games = set()
            for off in dict.fromkeys(offsets):
                offset_puzzles = puzzles_by_offset.get(off, {})
                if offset_puzzles:
                    recompile_fixed_games(
                        games,
                        offset_puzzles,
                        off,
                        schedule_ledger=schedule_ledger,
                        exported_games=exported_games,
                    )

    exec_time = time.time() - start_time
    error_count = sum(1 for i in verifier.issues if i["severity"] == "ERROR")
    warning_count = sum(1 for i in verifier.issues if i["severity"] == "WARNING")
    ai_error_count = sum(
        1
        for check in verifier.ai_checks
        if isinstance(check, dict)
        and isinstance(check.get("result"), dict)
        and check["result"].get("status") == "error"
    )
    ai_skipped_count = sum(
        1
        for check in verifier.ai_checks
        if isinstance(check, dict)
        and isinstance(check.get("result"), dict)
        and check["result"].get("status") == "skipped"
    )
    ai_single_model_count = sum(
        1
        for check in verifier.ai_checks
        if isinstance(check, dict)
        and isinstance(check.get("result"), dict)
        and check["result"].get("status") == "single_model_unconfirmed"
    )

    ai_failure_count = ai_error_count + ai_skipped_count
    ai_failure_rate = (
        ai_failure_count / len(verifier.ai_checks) if len(verifier.ai_checks) > 0 else 0.0
    )
    ai_combined_degraded_rate = (
        (ai_failure_count + ai_single_model_count) / len(verifier.ai_checks)
        if len(verifier.ai_checks) > 0
        else 0.0
    )

    ai_outage = bool(
        args.ai_guard
        and (
            not has_ai_key
            or (len(verifier.ai_checks) > 0 and ai_failure_count == len(verifier.ai_checks))
        )
    )
    ai_degraded = bool(
        args.ai_guard
        and not ai_outage
        and len(verifier.ai_checks) > 0
        and (
            ai_failure_rate >= args.ai_outage_threshold
            or (
                len(verifier.ai_checks) >= 3
                and ai_single_model_count >= 3
                and ai_combined_degraded_rate >= args.ai_outage_threshold
            )
        )
    )

    if error_count > 0:
        overall_status = "PARTIAL_FIX" if fixes_count > 0 else "FAIL"
    elif ai_outage:
        overall_status = "AI_OUTAGE"
    elif ai_degraded:
        overall_status = "AI_DEGRADED"
    elif fixes_count > 0:
        overall_status = "FIXED"
    else:
        overall_status = "PASS"

    print("\n-------------------------------------------------------")
    print(f"VERIFICATION SUMMARY: {overall_status}")
    print(
        f"  Total Issues Found:  {len(verifier.issues)} ({error_count} errors, {warning_count} warnings)"
    )
    if verifier.skipped_league_checks:
        print(
            f"  Skipped League Checks: {len(verifier.skipped_league_checks)} "
            f"(appearances.csv missing / empty league data; pass --strict-league-data to fail)"
        )
    print(f"  Auto-Fixes Applied:  {fixes_count}")
    single_model_suffix = (
        f", {ai_single_model_count} single-model unconfirmed" if ai_single_model_count > 0 else ""
    )
    print(
        f"  AI Fact-Checks Run:  {len(verifier.ai_checks)} "
        f"({ai_error_count} errors, {ai_skipped_count} skipped{single_model_suffix})"
    )
    print(f"  Execution Time:      {exec_time:.2f}s")
    print("-------------------------------------------------------\n")

    if verifier.issues:
        for i in verifier.issues:
            icon = "❌" if i["severity"] == "ERROR" else "⚠️"
            print(f"  {icon} [{i['game_id']} #{i['puzzle_num']}] {i['message']}")
        print()

    # Save local audit report (never write files when --dry-run is active)
    if not args.dry_run:
        os.makedirs("reports", exist_ok=True)
        report_filename = (
            f"audit_league_packs_{target_date_str}.json"
            if league_pack_mode
            else f"audit_{target_date_str}.json"
        )
        report_path = os.path.join("reports", report_filename)
        report_data = {
            "timestamp": datetime.now(UTC).isoformat(),
            "targetDate": target_date_str,
            "offset": args.offset,
            "allDays": args.all_days,
            "leaguePackSample": league_pack_sample_info,
            "status": overall_status,
            "puzzles": _format_puzzles_verified_for_report(puzzles_verified),
            "skippedLeagueChecks": len(verifier.skipped_league_checks),
            "aiErrorCount": ai_error_count,
            "aiSkippedCount": ai_skipped_count,
            "aiSingleModelCount": ai_single_model_count,
            "aiOutage": ai_outage,
            "aiDegraded": ai_degraded,
            "aiFailureRate": round(ai_failure_rate, 4),
            "aiOutageThreshold": args.ai_outage_threshold,
            "issues": verifier.issues,
            "fixes": verifier.fixes,
            "ai_checks": verifier.ai_checks,
            "execTimeSec": round(exec_time, 2),
        }
        with open(report_path, "w", encoding="utf-8") as f:
            json.dump(report_data, f, indent=2, ensure_ascii=False)
        print(f"  [Local Report] Saved to {report_path}")
    else:
        print("  [Local Report] Skipped (--dry-run)")

    # Post to Google Sheet Webhook
    if args.report_sheet:
        scope_prefix = (
            f"[League Pack Sample N={league_pack_sample_info['selectedCount']} "
            f"seed={league_pack_sample_info['seed']}] "
            if league_pack_sample_info
            else ""
        )
        summary_text = (
            f"{scope_prefix}Status: {overall_status} | "
            f"Games: {', '.join(puzzles_verified.keys())} | "
            f"Errors: {error_count}, Warnings: {warning_count}, Fixes: {fixes_count} | "
            f"AI Checks: {len(verifier.ai_checks)} ({ai_error_count} errors, {ai_skipped_count} skipped)"
        )
        # Collect validated discrepancies and suggestions for the 'Puzzle Review' sheet
        flagged_reviews, skipped_review_counts = build_validated_flagged_reviews(verifier.ai_checks)
        total_skipped_reviews = sum(skipped_review_counts.values())
        if total_skipped_reviews > 0:
            skipped_detail = ", ".join(
                f"{reason}={count}" for reason, count in sorted(skipped_review_counts.items())
            )
            summary_text += (
                f" | Review Queue: {len(flagged_reviews)} queued, "
                f"{total_skipped_reviews} skipped ({skipped_detail})"
            )

        if league_pack_sample_info:
            sampled_list = league_pack_sample_info.get("sampledPuzzles") or []
            sample_pnum = (
                sampled_list[0]["puzzle_id"]
                if sampled_list
                else f"league-sample:{league_pack_sample_info['selectedCount']}"
            )
        else:
            sample_pnum = _extract_sample_puzzle_num(puzzles_verified)
        explicit_report_sheet = "--report-sheet" in sys.argv[1:]
        has_admin_token = bool(get_admin_api_token())
        webhook_ok = send_webhook_report(
            target_date=target_date_str,
            puzzle_num=sample_pnum,
            status=overall_status,
            games_audited=", ".join(puzzles_verified.keys()),
            issues_count=len(verifier.issues),
            fixes_count=fixes_count,
            exec_time=exec_time,
            summary=summary_text,
            flagged_reviews=flagged_reviews,
        )
        webhook_required = explicit_report_sheet or has_admin_token
        if not webhook_ok and webhook_required:
            print(
                "❌ [Google Sheets] Webhook report failed; failing run (pass --exit-zero to ignore).",
                file=sys.stderr,
            )
    else:
        webhook_ok = True
        webhook_required = False

    if not args.exit_zero and (
        overall_status == "FAIL"
        or ((ai_outage or ai_degraded) and args.fail_on_ai_outage)
        or (args.report_sheet and webhook_required and not webhook_ok)
    ):
        sys.exit(1)


if __name__ == "__main__":
    main()

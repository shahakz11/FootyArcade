#!/usr/bin/env python3
"""
scripts/i18n_es.py — Shared Spanish Localization Glossary Helpers
=================================================================
Single Python consumer of ``data/i18n_es_glossary.json``, shared across
``fetch_daily.py``, ``scripts/build_trivia_and_answers.py``, and
``scripts/build_content_hubs.py`` so Python static-HTML generators and the
JavaScript runtime (``games/footy-i18n.js`` / ``games/footy-i18n.es.min.js``)
never drift.
"""

import json
import os
import re

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GLOSSARY_PATH = os.path.join(_ROOT_DIR, "data", "i18n_es_glossary.json")


def load_es_glossary(path: str = GLOSSARY_PATH) -> dict:
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


GLOSSARY = load_es_glossary()

POSITIONS_ES: dict[str, str] = dict(GLOSSARY["positions"])
CORE_NATIONALITIES_ES: dict[str, str] = dict(GLOSSARY["nationalities"])
ADDITIONAL_NATIONALITIES_ES: dict[str, str] = dict(GLOSSARY.get("additional_nationalities", {}))
NATIONALITIES_ES: dict[str, str] = {**CORE_NATIONALITIES_ES, **ADDITIONAL_NATIONALITIES_ES}
DEMONYMS_BY_COUNTRY_ES: dict[str, str] = dict(GLOSSARY["demonyms_by_country"])
DEMONYM_EN_TO_ES: dict[str, str] = dict(GLOSSARY["demonyms_en_to_es"])
CLUE_TIERS_ES: dict[str, str] = dict(GLOSSARY["clue_tiers"])
PASSPORT_TIERS_ES: dict[str, str] = dict(GLOSSARY["passport_tiers"])
MATCH_ROUNDS_ES: dict[str, str] = dict(GLOSSARY["match_rounds"])
ZONES_ES: dict[str, str] = dict(GLOSSARY["zones"])
FORMATION_MODIFIERS_ES: dict[str, str] = dict(GLOSSARY["formation_modifiers"])

_FORMATION_MOD_RE = re.compile(
    r"\b(double\s+6|diamond|attacking|defending|flat)\b",
    re.IGNORECASE,
)


def translate_nationality_es(value: str) -> str:
    """Translate an English country/nationality name into Spanish."""
    if not value:
        return ""
    raw = str(value).strip()
    return NATIONALITIES_ES.get(raw, raw)


def translate_position_es(value: str) -> str:
    """Translate an English football position into Spanish."""
    if not value:
        return ""
    raw = str(value).strip()
    return POSITIONS_ES.get(raw, raw)


def translate_clue_tier_es(value: str) -> str:
    """Translate a Played With clue tier label into Spanish."""
    if not value:
        return ""
    raw = str(value).strip()
    return CLUE_TIERS_ES.get(raw, raw)


def translate_passport_tier_es(value: str) -> str:
    """Translate a Passport FC difficulty tier into Spanish."""
    if not value:
        return ""
    raw = str(value).strip()
    return PASSPORT_TIERS_ES.get(raw, raw)


def translate_match_round(round_str: str, lang: str = "es") -> str:
    """Translate match-round labels into Spanish, mirroring FootyI18n.translateMatchRound."""
    if not round_str:
        return ""
    raw = str(round_str).strip()
    if lang != "es":
        return raw
    m = re.match(r"^(?:(\d+)\.\s*matchday|matchday\s*(\d+))$", raw, re.IGNORECASE)
    if m:
        return f"Jornada {m.group(1) or m.group(2)}"
    leg = re.search(r"\s+(1st|2nd)\s+leg$", raw, re.IGNORECASE)
    base = raw[: leg.start()].strip() if leg else raw
    tx = MATCH_ROUNDS_ES.get(base.lower())
    if tx:
        suffix = (" (Ida)" if leg.group(1).startswith("1") else " (Vuelta)") if leg else ""
        return f"{tx}{suffix}"
    g = re.match(r"^group\s+([a-z0-9]+)$", raw, re.IGNORECASE)
    return f"Grupo {g.group(1).upper()}" if g else raw


def translate_formation_es(formation: str) -> str:
    """Translate English tactical formation modifiers (e.g. 'double 6', 'diamond') into Spanish."""
    if not formation:
        return ""
    raw = str(formation).strip()
    return _FORMATION_MOD_RE.sub(
        lambda m: FORMATION_MODIFIERS_ES.get(re.sub(r"\s+", " ", m.group(0).lower()), m.group(0)),
        raw,
    )


def localize_anyone_but_label_es(label: str) -> str:
    """Translate an Anyone But table/category rule label into Spanish."""
    if not label:
        return ""
    raw = str(label).strip()

    # 1. Played for BOTH {club_a} & {club_b}
    m = re.match(r"^Played for BOTH (.+?) & (.+?)$", raw)
    if m:
        return f"Jugó tanto en {m.group(1)} como en {m.group(2)}"

    # 2. Played for {club} (peak market value ≥ €{N}M)
    m = re.match(r"^Played for (.+?) \(peak (?:market value )?[≥>=]+ €(\d+)M\)$", raw)
    if m:
        return f"Jugó en {m.group(1)} (valor de mercado máx. ≥ €{m.group(2)}M)"

    # 3. {Nationality} who played for {club}
    m = re.match(r"^(.+?) who played for (.+?)$", raw)
    if m:
        nat_es = DEMONYM_EN_TO_ES.get(m.group(1), m.group(1))
        return f"{nat_es} que jugó en {m.group(2)}"

    # 4. {Nationality} with {N}+ career goals
    m = re.match(r"^(.+?) with (\d+)\+ career goals$", raw)
    if m:
        nat_es = DEMONYM_EN_TO_ES.get(m.group(1), m.group(1))
        return f"{nat_es} con {m.group(2)}+ goles en su carrera"

    return raw

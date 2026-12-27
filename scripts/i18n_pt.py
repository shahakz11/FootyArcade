#!/usr/bin/env python3
"""
scripts/i18n_pt.py — Shared Brazilian Portuguese Localization Glossary Helpers
==============================================================================
Single Python consumer of ``data/i18n_pt_glossary.json``, shared across
``fetch_daily.py``, ``scripts/build_entity_hubs.py``, and
``scripts/build_content_hubs.py`` so Python static-HTML generators and the
JavaScript runtime (``games/footy-i18n.js`` / ``games/footy-i18n.pt.min.js``)
never drift.
"""

import json
import os
import re

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GLOSSARY_PATH = os.path.join(_ROOT_DIR, "data", "i18n_pt_glossary.json")


def load_pt_glossary(path: str = GLOSSARY_PATH) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


GLOSSARY = load_pt_glossary()

PT_PILOT_GAME_IDS: tuple[str, ...] = (
    "top_transfers",
    "transfer_destination",
    "top_scorers",
    "club_connect",
    "player_chain",
    "played_with",
    "passport_fc",
    "this_and_that",
    "anyone_but",
    "linem_up",
    "teammates",
    "more_or_less",
)

POSITIONS_PT: dict[str, str] = dict(GLOSSARY["positions"])
CORE_NATIONALITIES_PT: dict[str, str] = dict(GLOSSARY["nationalities"])
ADDITIONAL_NATIONALITIES_PT: dict[str, str] = dict(GLOSSARY.get("additional_nationalities", {}))
NATIONALITIES_PT: dict[str, str] = {**CORE_NATIONALITIES_PT, **ADDITIONAL_NATIONALITIES_PT}
DEMONYMS_BY_COUNTRY_PT: dict[str, str] = dict(GLOSSARY["demonyms_by_country"])
DEMONYM_EN_TO_PT: dict[str, str] = dict(GLOSSARY["demonyms_en_to_pt"])
CLUE_TIERS_PT: dict[str, str] = dict(GLOSSARY["clue_tiers"])
PASSPORT_TIERS_PT: dict[str, str] = dict(GLOSSARY["passport_tiers"])
MATCH_ROUNDS_PT: dict[str, str] = dict(GLOSSARY["match_rounds"])
ZONES_PT: dict[str, str] = dict(GLOSSARY["zones"])
FORMATION_MODIFIERS_PT: dict[str, str] = dict(GLOSSARY["formation_modifiers"])

_FORMATION_MOD_RE = re.compile(
    r"\b(double\s+6|diamond|attacking|defending|flat)\b",
    re.IGNORECASE,
)


def translate_nationality_pt(value: str) -> str:
    """Translate an English country/nationality name into Brazilian Portuguese."""
    if not value:
        return ""
    raw = str(value).strip()
    return NATIONALITIES_PT.get(raw, raw)


def translate_position_pt(value: str) -> str:
    """Translate an English football position into Brazilian Portuguese."""
    if not value:
        return ""
    raw = str(value).strip()
    return POSITIONS_PT.get(raw, raw)


def translate_clue_tier_pt(value: str) -> str:
    """Translate a Played With clue tier label into Brazilian Portuguese."""
    if not value:
        return ""
    raw = str(value).strip()
    return CLUE_TIERS_PT.get(raw, raw)


def translate_passport_tier_pt(value: str) -> str:
    """Translate a Passport FC difficulty tier into Brazilian Portuguese."""
    if not value:
        return ""
    raw = str(value).strip()
    return PASSPORT_TIERS_PT.get(raw, raw)


def translate_match_round_pt(round_str: str, lang: str = "pt") -> str:
    """Translate match-round labels into Brazilian Portuguese, mirroring FootyI18n.translateMatchRound."""
    if not round_str:
        return ""
    raw = str(round_str).strip()
    if lang not in ("pt", "pt-BR"):
        return raw
    m = re.match(r"^(?:(\d+)\.\s*matchday|matchday\s*(\d+))$", raw, re.IGNORECASE)
    if m:
        return f"{m.group(1) or m.group(2)}ª Rodada"
    leg = re.search(r"\s+(1st|2nd)\s+leg$", raw, re.IGNORECASE)
    base = raw[: leg.start()].strip() if leg else raw
    tx = MATCH_ROUNDS_PT.get(base.lower())
    if tx:
        suffix = (" (Ida)" if leg.group(1).startswith("1") else " (Volta)") if leg else ""
        return f"{tx}{suffix}"
    g = re.match(r"^group\s+([a-z0-9]+)$", raw, re.IGNORECASE)
    return f"Grupo {g.group(1).upper()}" if g else raw


def translate_formation_pt(formation: str) -> str:
    """Translate English tactical formation modifiers (e.g. 'double 6', 'diamond') into Brazilian Portuguese."""
    if not formation:
        return ""
    raw = str(formation).strip()
    return _FORMATION_MOD_RE.sub(
        lambda m: FORMATION_MODIFIERS_PT.get(re.sub(r"\s+", " ", m.group(0).lower()), m.group(0)),
        raw,
    )


def localize_anyone_but_label_pt(label: str) -> str:
    """Translate an Anyone But table/category rule label into Brazilian Portuguese."""
    if not label:
        return ""
    raw = str(label).strip()

    # 1. Played for BOTH {club_a} & {club_b}
    m = re.match(r"^Played for BOTH (.+?) & (.+?)$", raw)
    if m:
        return f"Jogou tanto por {m.group(1)} quanto por {m.group(2)}"

    # 2. Played for {club} (peak market value ≥ €{N}M)
    m = re.match(r"^Played for (.+?) \(peak (?:market value )?[≥>=]+ €(\d+)M\)$", raw)
    if m:
        return f"Jogou por {m.group(1)} (valor de mercado máx. ≥ €{m.group(2)}M)"

    # 3. {Nationality} who played for {club}
    m = re.match(r"^(.+?) who played for (.+?)$", raw)
    if m:
        nat_pt = DEMONYM_EN_TO_PT.get(m.group(1), m.group(1))
        return f"{nat_pt} que jogou por {m.group(2)}"

    # 4. {Nationality} with {N}+ career goals
    m = re.match(r"^(.+?) with (\d+)\+ career goals$", raw)
    if m:
        nat_pt = DEMONYM_EN_TO_PT.get(m.group(1), m.group(1))
        return f"{nat_pt} com {m.group(2)}+ gols na carreira"

    return raw

#!/usr/bin/env python3
"""
scripts/i18n_es.py — Compatibility Shim Delegating to ``scripts/i18n_locale.py``
================================================================================
Preserves all legacy Spanish glossary exports while delegating to the
parameterized ``scripts/i18n_locale.py`` module backed by ``data/i18n/es.json``.
"""

from __future__ import annotations

import os

try:
    from scripts.i18n_locale import (
        get_glossary_maps,
        load_locale_glossary,
        localize_anyone_but_label,
        translate_clue_tier,
        translate_formation,
        translate_match_round as _translate_match_round,
        translate_nationality,
        translate_passport_tier,
        translate_position,
    )
except ImportError:
    from i18n_locale import (
        get_glossary_maps,
        load_locale_glossary,
        localize_anyone_but_label,
        translate_clue_tier,
        translate_formation,
        translate_match_round as _translate_match_round,
        translate_nationality,
        translate_passport_tier,
        translate_position,
    )

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GLOSSARY_PATH = os.path.join(_ROOT_DIR, "data", "i18n", "es.json")


def load_es_glossary(path: str | None = None) -> dict:
    if path and path != GLOSSARY_PATH:
        import json

        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
            return data.get("glossary", data) if isinstance(data, dict) else data
    return load_locale_glossary("es")


GLOSSARY = load_es_glossary()
_MAPS = get_glossary_maps("es")

POSITIONS_ES: dict[str, str] = _MAPS["positions"]
CORE_NATIONALITIES_ES: dict[str, str] = _MAPS["core_nationalities"]
ADDITIONAL_NATIONALITIES_ES: dict[str, str] = _MAPS["additional_nationalities"]
NATIONALITIES_ES: dict[str, str] = _MAPS["nationalities"]
DEMONYMS_BY_COUNTRY_ES: dict[str, str] = _MAPS["demonyms_by_country"]
DEMONYM_EN_TO_ES: dict[str, str] = _MAPS["demonyms_en_to_locale"]
CLUE_TIERS_ES: dict[str, str] = _MAPS["clue_tiers"]
PASSPORT_TIERS_ES: dict[str, str] = _MAPS["passport_tiers"]
MATCH_ROUNDS_ES: dict[str, str] = _MAPS["match_rounds"]
ZONES_ES: dict[str, str] = _MAPS["zones"]
FORMATION_MODIFIERS_ES: dict[str, str] = _MAPS["formation_modifiers"]


def translate_nationality_es(value: str) -> str:
    return translate_nationality(value, "es")


def translate_position_es(value: str) -> str:
    return translate_position(value, "es")


def translate_clue_tier_es(value: str) -> str:
    return translate_clue_tier(value, "es")


def translate_passport_tier_es(value: str) -> str:
    return translate_passport_tier(value, "es")


def translate_match_round(round_str: str, lang: str = "es") -> str:
    return _translate_match_round(round_str, lang)


def translate_formation_es(formation: str) -> str:
    return translate_formation(formation, "es")


def localize_anyone_but_label_es(label: str) -> str:
    return localize_anyone_but_label(label, "es")

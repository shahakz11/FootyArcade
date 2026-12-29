#!/usr/bin/env python3
"""
scripts/i18n_pt.py — Compatibility Shim Delegating to ``scripts/i18n_locale.py``
================================================================================
Preserves all legacy Brazilian Portuguese glossary exports while delegating to
the parameterized ``scripts/i18n_locale.py`` module backed by ``data/locales.json``
and ``data/i18n/pt.json``.
"""

from __future__ import annotations

import os

try:
    from scripts.i18n_locale import (
        get_active_games,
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
        get_active_games,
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
GLOSSARY_PATH = os.path.join(_ROOT_DIR, "data", "i18n", "pt.json")


def load_pt_glossary(path: str | None = None) -> dict:
    if path and path != GLOSSARY_PATH:
        import json

        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
            return data.get("glossary", data) if isinstance(data, dict) else data
    return load_locale_glossary("pt")


GLOSSARY = load_pt_glossary()
PT_PILOT_GAME_IDS: tuple[str, ...] = get_active_games("pt")
_MAPS = get_glossary_maps("pt")

POSITIONS_PT: dict[str, str] = _MAPS["positions"]
CORE_NATIONALITIES_PT: dict[str, str] = _MAPS["core_nationalities"]
ADDITIONAL_NATIONALITIES_PT: dict[str, str] = _MAPS["additional_nationalities"]
NATIONALITIES_PT: dict[str, str] = _MAPS["nationalities"]
DEMONYMS_BY_COUNTRY_PT: dict[str, str] = _MAPS["demonyms_by_country"]
DEMONYM_EN_TO_PT: dict[str, str] = _MAPS["demonyms_en_to_locale"]
CLUE_TIERS_PT: dict[str, str] = _MAPS["clue_tiers"]
PASSPORT_TIERS_PT: dict[str, str] = _MAPS["passport_tiers"]
MATCH_ROUNDS_PT: dict[str, str] = _MAPS["match_rounds"]
ZONES_PT: dict[str, str] = _MAPS["zones"]
FORMATION_MODIFIERS_PT: dict[str, str] = _MAPS["formation_modifiers"]


def translate_nationality_pt(value: str) -> str:
    return translate_nationality(value, "pt")


def translate_position_pt(value: str) -> str:
    return translate_position(value, "pt")


def translate_clue_tier_pt(value: str) -> str:
    return translate_clue_tier(value, "pt")


def translate_passport_tier_pt(value: str) -> str:
    return translate_passport_tier(value, "pt")


def translate_match_round_pt(round_str: str, lang: str = "pt") -> str:
    if lang not in ("pt", "pt-BR"):
        return str(round_str).strip() if round_str else ""
    return _translate_match_round(round_str, "pt")


def translate_formation_pt(formation: str) -> str:
    return translate_formation(formation, "pt")


def localize_anyone_but_label_pt(label: str) -> str:
    return localize_anyone_but_label(label, "pt")

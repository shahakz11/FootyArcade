#!/usr/bin/env python3
"""
scripts/i18n_locale.py — Parameterized Build-Time Locale Registry & i18n Engine
===============================================================================
Single Python source of truth for:
  - ``data/locales.json`` (declarative locale registry)
  - ``data/i18n/<locale>.json`` (per-locale template catalog, runtime copy, and glossary)
  - Build-time ``{{t.key}}`` template rendering with fail-fast validation
  - Parameterized football glossary translators and language switcher rendering
"""

from __future__ import annotations

from functools import lru_cache
import json
import os
import re

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOCALES_PATH = os.path.join(_ROOT_DIR, "data", "locales.json")
I18N_DIR = os.path.join(_ROOT_DIR, "data", "i18n")

TEMPLATE_PLACEHOLDER_RE = re.compile(r"\{\{t\.([a-zA-Z0-9_.-]+)\}\}")
UNRENDERED_T_RE = re.compile(r"\{\{t\.[^}]*\}\}")

_FORMATION_MOD_RE = re.compile(
    r"\b(double\s+6|diamond|attacking|defending|flat)\b",
    re.IGNORECASE,
)

_SWITCHER_ACTIVE_CLS = (
    "px-2 py-0.5 rounded transition-all bg-accent/20 text-accent font-bold shadow-sm"
)
_SWITCHER_IDLE_CLS = "px-2 py-0.5 rounded transition-all text-on-surface-variant hover:text-white"


def normalize_locale_code(locale: str | None) -> str:
    """Normalize locale identifiers like 'pt-BR' or 'es_ES' to registry codes ('pt', 'es', 'en')."""
    if not locale:
        return "en"
    raw = str(locale).strip().replace("_", "-").lower()
    if raw.startswith("pt"):
        return "pt"
    if raw.startswith("es"):
        return "es"
    if raw.startswith("en"):
        return "en"
    return raw.split("-", 1)[0]


@lru_cache(maxsize=8)
def load_locales_registry(path: str = LOCALES_PATH) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def get_supported_locales(path: str = LOCALES_PATH) -> tuple[str, ...]:
    registry = load_locales_registry(path)
    return tuple(entry["code"] for entry in registry.get("locales", ()))


def get_locale_config(locale: str, path: str = LOCALES_PATH) -> dict:
    code = normalize_locale_code(locale)
    registry = load_locales_registry(path)
    for entry in registry.get("locales", ()):
        if entry["code"] == code:
            return entry
    raise KeyError(f"Unsupported locale {locale!r} (normalized: {code!r}) in {path}")


def get_locale_dir(locale: str, path: str = LOCALES_PATH) -> str:
    cfg = get_locale_config(locale, path=path)
    direction = str(cfg.get("dir", "ltr")).strip().lower()
    return direction if direction in ("ltr", "rtl") else "ltr"


def get_locale_route(
    locale: str,
    route_key: str,
    default: str = "",
    path: str = LOCALES_PATH,
) -> str:
    cfg = get_locale_config(locale, path=path)
    return str(cfg.get("routes", {}).get(route_key, default))


def get_game_locale_field(
    game: dict,
    field: str,
    locale: str = "en",
    default=None,
):
    """Resolve a localized field from a games.json entry (nested locales map first, then flat suffix)."""
    code = normalize_locale_code(locale)
    locales_map = game.get("locales")
    if isinstance(locales_map, dict):
        loc_entry = locales_map.get(code)
        if (
            isinstance(loc_entry, dict)
            and field in loc_entry
            and loc_entry[field] not in (None, "")
        ):
            return loc_entry[field]
    if code != "en":
        suffixed = f"{field}_{code}"
        if suffixed in game and game[suffixed] not in (None, ""):
            return game[suffixed]
    if isinstance(locales_map, dict):
        en_entry = locales_map.get("en")
        if isinstance(en_entry, dict) and field in en_entry and en_entry[field] not in (None, ""):
            return en_entry[field]
    if field in game and game[field] not in (None, ""):
        return game[field]
    return "" if default is None else default


def get_active_games(locale: str, path: str = LOCALES_PATH) -> tuple[str, ...]:
    cfg = get_locale_config(locale, path=path)
    return tuple(cfg.get("activeGames", ()))


def get_locales_for_game(game_id: str, path: str = LOCALES_PATH) -> tuple[dict, ...]:
    registry = load_locales_registry(path)
    return tuple(
        entry for entry in registry.get("locales", ()) if game_id in entry.get("activeGames", ())
    )


def get_locale_regex_alternation(path: str = LOCALES_PATH) -> str:
    return "|".join(re.escape(code) for code in get_supported_locales(path))


@lru_cache(maxsize=16)
def load_locale_catalog(locale: str, root_dir: str = _ROOT_DIR) -> dict:
    code = normalize_locale_code(locale)
    catalog_path = os.path.join(root_dir, "data", "i18n", f"{code}.json")
    with open(catalog_path, encoding="utf-8") as fh:
        return json.load(fh)


def load_locale_glossary(locale: str, root_dir: str = _ROOT_DIR) -> dict:
    return load_locale_catalog(locale, root_dir=root_dir).get("glossary", {})


def load_locale_templates(locale: str, root_dir: str = _ROOT_DIR) -> dict[str, str]:
    return load_locale_catalog(locale, root_dir=root_dir).get("templates", {})


def get_glossary_maps(locale: str, root_dir: str = _ROOT_DIR) -> dict[str, dict[str, str]]:
    glossary = load_locale_glossary(locale, root_dir=root_dir)
    core_nat = dict(glossary.get("nationalities", {}))
    extra_nat = dict(glossary.get("additional_nationalities", {}))
    demonyms_en_key = f"demonyms_en_to_{normalize_locale_code(locale)}"
    demonyms_en = dict(glossary.get("demonyms_en_to_locale") or glossary.get(demonyms_en_key, {}))
    return {
        "positions": dict(glossary.get("positions", {})),
        "core_nationalities": core_nat,
        "additional_nationalities": extra_nat,
        "nationalities": {**core_nat, **extra_nat},
        "demonyms_by_country": dict(glossary.get("demonyms_by_country", {})),
        "demonyms_en_to_locale": demonyms_en,
        "clue_tiers": dict(glossary.get("clue_tiers", {})),
        "passport_tiers": dict(glossary.get("passport_tiers", {})),
        "match_rounds": dict(glossary.get("match_rounds", {})),
        "zones": dict(glossary.get("zones", {})),
        "formation_modifiers": dict(glossary.get("formation_modifiers", {})),
        "match_round_patterns": dict(glossary.get("match_round_patterns", {})),
        "anyone_but_patterns": dict(glossary.get("anyone_but_patterns", {})),
    }


def translate_nationality(value: str, locale: str = "es") -> str:
    if not value:
        return ""
    raw = str(value).strip()
    code = normalize_locale_code(locale)
    if code == "en":
        return raw
    return get_glossary_maps(code)["nationalities"].get(raw, raw)


def translate_position(value: str, locale: str = "es") -> str:
    if not value:
        return ""
    raw = str(value).strip()
    code = normalize_locale_code(locale)
    if code == "en":
        return raw
    return get_glossary_maps(code)["positions"].get(raw, raw)


def translate_clue_tier(value: str, locale: str = "es") -> str:
    if not value:
        return ""
    raw = str(value).strip()
    code = normalize_locale_code(locale)
    if code == "en":
        return raw
    return get_glossary_maps(code)["clue_tiers"].get(raw, raw)


def translate_passport_tier(value: str, locale: str = "es") -> str:
    if not value:
        return ""
    raw = str(value).strip()
    code = normalize_locale_code(locale)
    if code == "en":
        return raw
    return get_glossary_maps(code)["passport_tiers"].get(raw, raw)


def translate_match_round(round_str: str, locale: str = "es") -> str:
    if not round_str:
        return ""
    raw = str(round_str).strip()
    code = normalize_locale_code(locale)
    if code == "en":
        return raw
    maps = get_glossary_maps(code)
    patterns = maps["match_round_patterns"]
    match_rounds = maps["match_rounds"]

    m = re.match(r"^(?:(\d+)\.\s*matchday|matchday\s*(\d+))$", raw, re.IGNORECASE)
    if m:
        n = m.group(1) or m.group(2)
        tpl = patterns.get("matchday", "Matchday {n}")
        return tpl.format(n=n)

    leg = re.search(r"\s+(1st|2nd)\s+leg$", raw, re.IGNORECASE)
    base = raw[: leg.start()].strip() if leg else raw
    tx = match_rounds.get(base.lower())
    if tx:
        suffix = (
            (
                patterns.get("leg1", " (1st leg)")
                if leg.group(1).startswith("1")
                else patterns.get("leg2", " (2nd leg)")
            )
            if leg
            else ""
        )
        return f"{tx}{suffix}"

    g = re.match(r"^group\s+([a-z0-9]+)$", raw, re.IGNORECASE)
    if g:
        tpl = patterns.get("group", "Group {group}")
        return tpl.format(group=g.group(1).upper())
    return raw


def translate_formation(formation: str, locale: str = "es") -> str:
    if not formation:
        return ""
    raw = str(formation).strip()
    code = normalize_locale_code(locale)
    if code == "en":
        return raw
    mods = get_glossary_maps(code)["formation_modifiers"]
    return _FORMATION_MOD_RE.sub(
        lambda m: mods.get(re.sub(r"\s+", " ", m.group(0).lower()), m.group(0)),
        raw,
    )


def localize_anyone_but_label(label: str, locale: str = "es") -> str:
    if not label:
        return ""
    raw = str(label).strip()
    code = normalize_locale_code(locale)
    if code == "en":
        return raw
    maps = get_glossary_maps(code)
    patterns = maps["anyone_but_patterns"]
    demonyms = maps["demonyms_en_to_locale"]

    m = re.match(r"^Played for BOTH (.+?) & (.+?)$", raw)
    if m and "both_clubs" in patterns:
        return patterns["both_clubs"].format(club_a=m.group(1), club_b=m.group(2))

    m = re.match(r"^Played for (.+?) \(peak (?:market value )?[≥>=]+ €(\d+)M\)$", raw)
    if m and "club_value" in patterns:
        return patterns["club_value"].format(club=m.group(1), value=m.group(2))

    m = re.match(r"^(.+?) who played for (.+?)$", raw)
    if m and "nat_club" in patterns:
        nat_tx = demonyms.get(m.group(1), m.group(1))
        return patterns["nat_club"].format(nat=nat_tx, club=m.group(2))

    m = re.match(r"^(.+?) with (\d+)\+ career goals$", raw)
    if m and "nat_goals" in patterns:
        nat_tx = demonyms.get(m.group(1), m.group(1))
        return patterns["nat_goals"].format(nat=nat_tx, goals=m.group(2))

    return raw


def render_template_i18n(
    html: str,
    locale: str,
    *,
    root_dir: str = _ROOT_DIR,
    extra_vars: dict[str, str] | None = None,
) -> str:
    """Render all ``{{t.key}}`` placeholders for ``locale``; fail fast if any key is missing or unrendered."""
    code = normalize_locale_code(locale)
    catalog = load_locale_catalog(code, root_dir=root_dir)
    merged = {**catalog.get("runtime", {}), **catalog.get("templates", {}), **(extra_vars or {})}
    missing: list[str] = []

    def _replace(match: re.Match[str]) -> str:
        key = match.group(1)
        if key not in merged:
            missing.append(key)
            return match.group(0)
        return str(merged[key])

    rendered = TEMPLATE_PLACEHOLDER_RE.sub(_replace, html)
    if missing:
        unique_missing = sorted(set(missing))
        raise KeyError(
            f"Missing {len(unique_missing)} i18n template key(s) for locale '{code}': "
            + ", ".join(unique_missing[:15])
        )
    leftovers = UNRENDERED_T_RE.findall(rendered)
    if leftovers:
        raise ValueError(
            f"Unrendered i18n template placeholder(s) remaining for locale '{code}': "
            + ", ".join(sorted(set(leftovers))[:15])
        )
    return rendered


def render_language_switcher(
    game_id: str,
    active_locale: str,
    day_offset: int = 0,
    path: str = LOCALES_PATH,
) -> str:
    """Render the localized ``#lang-switcher`` block from ``data/locales.json``."""
    active_code = normalize_locale_code(active_locale)
    locales = get_locales_for_game(game_id, path=path)
    suffix = f"_d{day_offset}" if day_offset and int(day_offset) > 0 else ""

    items: list[str] = []
    for entry in locales:
        code = entry["code"]
        hreflang = entry["hreflang"]
        prefix = entry["urlPrefix"]
        href = f"{prefix}/games/{game_id}{suffix}.html"
        is_active = code == active_code
        cls = _SWITCHER_ACTIVE_CLS if is_active else _SWITCHER_IDLE_CLS
        label = entry["switcherLabel"]
        title = entry["switcherTitle"]
        if code == "en" and active_code == "es":
            title = "Cambiar a Inglés"
        elif code == "en" and active_code == "pt":
            title = "Mudar para Inglês"
        elif code == "es" and active_code == "pt":
            title = "Mudar para Espanhol"
        elif code == "pt" and active_code == "es":
            title = "Cambiar a Portugués"

        inner = (
            f'<span lang="en">{label}</span>' if (code == "en" and active_code != "en") else label
        )
        lang_attr = "" if is_active or code == "en" else f' lang="{hreflang}"'
        dir_val = str(entry.get("dir", "ltr")).strip().lower()
        dir_attr = f' dir="{dir_val}"' if dir_val in ("ltr", "rtl") else ""
        items.append(
            f"<a href=\"{href}\" onclick=\"if(typeof FootyI18n!=='undefined')FootyI18n.setLang('{code}')\" "
            f'class="{cls}" title="{title}" hreflang="{hreflang}"{lang_attr}{dir_attr}>{inner}</a>'
        )

    sep = '\n            <span class="text-white/20 text-[10px] select-none">|</span>\n            '
    body = sep.join(items)
    return (
        '<div id="lang-switcher" class="flex items-center bg-white/5 border border-white/10 '
        'rounded-lg p-0.5 font-mono text-xs select-none">\n'
        f"            {body}\n"
        "        </div>"
    )

#!/usr/bin/env python3
"""
scripts/video_copy_i18n.py — Shared Short-Video HUD Copy & Localization Helpers
===============================================================================
Single source of truth for short-form video HUD copy, FIFA alpha-3 badges,
Spanish country localization, English demonym prompts, Unicode flag lookups,
competition display titles, and bilingual CTA URLs across all video renderers
and upload scripts.

Backed by ``data/nationality_taxonomy.json`` (via ``scripts/nationality_utils.py``)
and ``data/i18n_es_glossary.json`` (via ``scripts/i18n_es.py``). Zero third-party
dependencies (Python stdlib only).
"""

from __future__ import annotations

try:
    from scripts.i18n_es import (
        NATIONALITIES_ES,
        translate_nationality_es,
    )
    from scripts.i18n_locale import (
        normalize_locale_code as _normalize_locale_code,
        translate_match_round as _translate_match_round_locale,
    )
    from scripts.i18n_pt import (
        NATIONALITIES_PT,
        translate_nationality_pt,
    )
    from scripts.nationality_utils import (
        get_demonym,
        get_fifa_code,
        get_flag_emoji,
        is_known_nationality,
        normalize_nationality,
    )
except ImportError:
    from i18n_es import (
        NATIONALITIES_ES,
        translate_nationality_es,
    )
    from i18n_locale import (
        normalize_locale_code as _normalize_locale_code,
        translate_match_round as _translate_match_round_locale,
    )
    from i18n_pt import (
        NATIONALITIES_PT,
        translate_nationality_pt,
    )
    from nationality_utils import (
        get_demonym,
        get_fifa_code,
        get_flag_emoji,
        is_known_nationality,
        normalize_nationality,
    )

# Canonical display names for competition slugs used in Line'm Up and video HUDs.
COMPETITION_DISPLAY_NAMES: dict[str, dict[str, str]] = {
    "uefa-champions-league": {
        "en": "UEFA Champions League",
        "es": "UEFA Champions League",
        "pt": "UEFA Champions League",
    },
    "premier-league": {
        "en": "Premier League",
        "es": "Premier League",
        "pt": "Premier League",
    },
    "laliga": {
        "en": "LaLiga",
        "es": "LaLiga",
        "pt": "LaLiga",
    },
    "bundesliga": {
        "en": "Bundesliga",
        "es": "Bundesliga",
        "pt": "Bundesliga",
    },
    "serie-a": {
        "en": "Serie A",
        "es": "Serie A",
        "pt": "Serie A",
    },
    "ligue-1": {
        "en": "Ligue 1",
        "es": "Ligue 1",
        "pt": "Ligue 1",
    },
    "fa-cup": {
        "en": "FA Cup",
        "es": "FA Cup",
        "pt": "FA Cup",
    },
    "uefa-europa-league": {
        "en": "UEFA Europa League",
        "es": "UEFA Europa League",
        "pt": "UEFA Europa League",
    },
    "copa-del-rey": {
        "en": "Copa del Rey",
        "es": "Copa del Rey",
        "pt": "Copa do Rei",
    },
    "eredivisie": {
        "en": "Eredivisie",
        "es": "Eredivisie",
        "pt": "Eredivisie",
    },
    "copa-libertadores": {
        "en": "Copa Libertadores",
        "es": "Copa Libertadores",
        "pt": "Copa Libertadores",
    },
    "brasileirao": {
        "en": "Brasileirão",
        "es": "Brasileirão",
        "pt": "Brasileirão",
    },
    "argentine-primera-division": {
        "en": "Argentine Primera División",
        "es": "Primera División Argentina",
        "pt": "Primeira Divisão Argentina",
    },
}

# Fallback competition code aliases if competition_name is absent.
_COMPETITION_CODE_TO_SLUG: dict[str, str] = {
    "CL": "uefa-champions-league",
    "GB1": "premier-league",
    "ES1": "laliga",
    "L1": "bundesliga",
    "IT1": "serie-a",
    "FR1": "ligue-1",
    "FAC": "fa-cup",
    "EL": "uefa-europa-league",
}


def normalize_lang(lang: str | None = "en") -> str:
    """Normalizes a language tag to 'en', 'es', or 'pt'."""
    code = _normalize_locale_code(lang)
    return code if code in ("en", "es", "pt") else "en"


def format_fifa_code(nationality: str, *, strict: bool = False) -> str:
    """
    Resolves a nationality/country string to its official FIFA alpha-3 code
    via ``data/nationality_taxonomy.json``. Never slices raw strings.
    """
    raw = str(nationality or "").strip()
    if not raw:
        if strict:
            raise ValueError("Empty nationality cannot be mapped to a FIFA alpha-3 code")
        return ""
    code = get_fifa_code(raw)
    if not code and strict:
        raise ValueError(f"Unmapped nationality for FIFA alpha-3 code: {raw!r}")
    return code


# Raw dataset club abbreviations mapped to clean human-readable display names.
# Keys are matched case-insensitively after stripping whitespace; raw keys in CSVs
# and club_locations.json remain untouched for game verification and geo-resolution.
CLUB_DISPLAY_NAME_OVERRIDES: dict[str, str] = {
    "zenit s-pb": "Zenit",
    "sh sipg": "Shanghai Port",
    "sh shenhua": "Shanghai Shenhua",
    "bj guoan": "Beijing Guoan",
    "gz evergrande": "Guangzhou",
    "gz r&f": "Guangzhou City",
    "js suning": "Jiangsu Suning",
    "shakhtar d.": "Shakhtar Donetsk",
    "vit. guimarães": "Vitória Guimarães",
    "g. bordeaux": "Bordeaux",
    "r. strasbourg": "Strasbourg",
    "c. rizespor": "Çaykur Rizespor",
    "recr. huelva": "Recreativo Huelva",
    "apol. limassol": "Apollon Limassol",
    "atl. nacional": "Atlético Nacional",
    "indep. santa fe": "Santa Fe",
    "u. católica": "Universidad Católica",
    "argentinos jrs.": "Argentinos Juniors",
}


def format_club_display_name(club_name: str) -> str:
    """Maps raw dataset club abbreviations to clean human-readable display names."""
    raw = str(club_name or "").strip()
    if not raw:
        return ""
    return CLUB_DISPLAY_NAME_OVERRIDES.get(raw.lower(), raw)


def get_career_flight_mystery_header(lang: str = "en") -> str:
    """Returns the trilingual mystery-quiz header shown before the Career Flight outro reveal."""
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        return "¿ADIVINA EL JUGADOR?"
    if norm_lang == "pt":
        return "ADIVINHE O JOGADOR"
    return "GUESS THE PLAYER"


def get_career_flight_outro_status_label(lang: str = "en") -> str:
    """Returns the trilingual top-right odometer status label shown during the outro recap."""
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        return "COMPLETA"
    if norm_lang == "pt":
        return "COMPLETO"
    return "COMPLETE"


def format_mystery_player_fifa_badge(nationality: str, *, strict: bool = False) -> str:
    """Formats the masked Career Flight portrait badge pill as ``??? [FIFA]``."""
    code = format_fifa_code(nationality, strict=strict)
    if code:
        return f"??? [{code}]"
    return "???"


def format_player_fifa_badge(player_name: str, nationality: str, *, strict: bool = False) -> str:
    """Formats the Career Flight portrait badge pill as ``PLAYER NAME [FIFA]``."""
    name_upper = str(player_name or "").strip().upper()
    code = format_fifa_code(nationality, strict=strict)
    if code:
        return f"{name_upper} [{code}]"
    return name_upper


def localize_country_name(country: str, lang: str = "en") -> str:
    """
    Localizes an English country/nationality name for HUD display.
    In Spanish and Portuguese, checks the shared locale glossary maps directly
    and via canonical nationality normalization so aliases resolve cleanly.
    """
    raw = str(country or "").strip()
    if not raw:
        return ""
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        if raw in NATIONALITIES_ES:
            return NATIONALITIES_ES[raw]
        canon = normalize_nationality(raw)
        if canon and canon in NATIONALITIES_ES:
            return NATIONALITIES_ES[canon]
        return translate_nationality_es(raw)
    if norm_lang == "pt":
        if raw in NATIONALITIES_PT:
            return NATIONALITIES_PT[raw]
        canon = normalize_nationality(raw)
        if canon and canon in NATIONALITIES_PT:
            return NATIONALITIES_PT[canon]
        return translate_nationality_pt(raw)
    return raw


def is_ugc_country_entity(value: str) -> bool:
    """Returns True if value is a known nation in ``data/nationality_taxonomy.json``."""
    return is_known_nationality(value)


def get_ugc_country_flag(country: str, *, strict: bool = False) -> str:
    """Returns the Unicode flag emoji for a country via ``data/nationality_taxonomy.json``."""
    raw = str(country or "").strip()
    if not raw:
        if strict:
            raise ValueError("Empty country cannot be mapped to a flag emoji")
        return "🌐"
    flag = get_flag_emoji(raw)
    if strict and (not flag or flag == "🌐" or flag.isascii()):
        raise ValueError(f"Unmapped or non-emoji flag for country: {raw!r} -> {flag!r}")
    return flag


def normalize_player_chain_entities(
    clubs: list[str] | tuple[str, ...],
) -> dict[str, str | bool]:
    """
    Normalizes a Player Chain entity pair so that whenever one slot is a known
    country and the other is a club, the club is returned as ``entity_1`` and
    the country as ``entity_2`` with ``is_country=True`` and its Unicode flag.
    """
    cleaned = [str(c or "").strip() for c in (clubs or ())]
    if not cleaned:
        return {"entity_1": "", "entity_2": "", "is_country": False, "flag": ""}

    raw_0 = cleaned[0]
    if len(cleaned) == 1:
        return {"entity_1": raw_0, "entity_2": raw_0, "is_country": False, "flag": ""}

    raw_1 = cleaned[1]
    is_c0 = is_ugc_country_entity(raw_0)
    is_c1 = is_ugc_country_entity(raw_1)

    if is_c0 and not is_c1:
        return {
            "entity_1": raw_1,
            "entity_2": raw_0,
            "is_country": True,
            "flag": get_ugc_country_flag(raw_0),
        }
    if is_c1 and not is_c0:
        return {
            "entity_1": raw_0,
            "entity_2": raw_1,
            "is_country": True,
            "flag": get_ugc_country_flag(raw_1),
        }
    return {"entity_1": raw_0, "entity_2": raw_1, "is_country": False, "flag": ""}


def _lowercase_leading_verb(clause: str) -> str:
    """Lowercases the leading verb of a trivia statement while preserving acronyms."""
    text = str(clause or "").strip()
    if not text:
        return ""
    first_word = text.split(None, 1)[0]
    if len(first_word) > 1 and first_word.isupper():
        return text
    return text[0].lower() + text[1:]


def format_this_and_that_youtube_title(
    statement_a: str,
    statement_b: str,
    lang: str = "en",
    *,
    max_length: int = 100,
) -> str:
    """
    Formats a bilingual YouTube Shorts title for This & That using natural
    relative-clause grammar with lowercased leading verbs, falling back to a
    concise interrogative template whenever the primary title exceeds
    ``max_length`` (default: YouTube's 100-character limit).
    """
    norm_lang = normalize_lang(lang)
    clause_a = _lowercase_leading_verb(statement_a)
    clause_b = _lowercase_leading_verb(statement_b)

    if norm_lang == "es":
        primary = f"Nombra UN jugador que {clause_a} y {clause_b} ⚽️ #Shorts"
        if len(primary) <= max_length:
            return primary
        return f"¿Quién {clause_a} y {clause_b}? ⚽️ #Shorts"

    if norm_lang == "pt":
        primary = f"Cite UM jogador que {clause_a} e {clause_b} ⚽️ #Shorts"
        if len(primary) <= max_length:
            return primary
        return f"Quem {clause_a} e {clause_b}? ⚽️ #Shorts"

    primary = f"Name ONE player who {clause_a} & {clause_b} ⚽️ #Shorts"
    if len(primary) <= max_length:
        return primary
    return f"Who {clause_a} & {clause_b}? ⚽️ #Shorts"


SURNAME_PARTICLES: frozenset[str] = frozenset(
    {
        "de",
        "del",
        "da",
        "di",
        "van",
        "der",
        "den",
        "ter",
        "ten",
        "ben",
        "le",
        "la",
        "el",
        "mac",
        "mc",
        "st.",
        "ait",
        "al",
        "dos",
        "das",
    }
)


def extract_player_surname(full_name: str) -> str:
    """
    Extracts a player's surname from a full name, walking backwards from the
    final token to include contiguous compound-surname particles (e.g. 'de Gea',
    'van Dijk', 'van de Beek', 'Van der Brempt') while never consuming the
    first-name token at index 0.
    """
    tokens = str(full_name or "").strip().split()
    if not tokens:
        return ""
    if len(tokens) == 1:
        return tokens[0]
    start_idx = len(tokens) - 1
    while start_idx > 1 and tokens[start_idx - 1].lower() in SURNAME_PARTICLES:
        start_idx -= 1
    return " ".join(tokens[start_idx:])


def format_ugc_nationality_prompt_lines(
    club: str,
    nationality: str,
    lang: str = "en",
    *,
    strict: bool = False,
) -> tuple[str, str]:
    """
    Returns the two-line on-screen UGC prompt for Passport FC or nationality-based
    Player Chain puzzles:
      - EN: ("Name ONE Dutch player", "who played for Barcelona")
      - ES: ("Nombra UN jugador de Países Bajos", "que jugó en Barcelona")
    """
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        country_es = localize_country_name(nationality, lang="es")
        return (f"Nombra UN jugador de {country_es}", f"que jugó en {club}")
    if norm_lang == "pt":
        country_pt = localize_country_name(nationality, lang="pt")
        return (f"Cite UM jogador de {country_pt}", f"que jogou no {club}")
    if strict and not is_known_nationality(nationality):
        raise ValueError(f"Unmapped nationality for English demonym prompt: {nationality!r}")
    demonym = get_demonym(nationality) or str(nationality).strip()
    return (f"Name ONE {demonym} player", f"who played for {club}")


def format_ugc_nationality_caption_lead(
    club: str,
    nationality: str,
    lang: str = "en",
    *,
    strict: bool = False,
) -> str:
    """Formats the opening challenge sentence for Instagram/TikTok captions."""
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        country_es = localize_country_name(nationality, lang="es")
        return f"Nombra UN jugador de {country_es} que jugó en {club}"
    if norm_lang == "pt":
        country_pt = localize_country_name(nationality, lang="pt")
        return f"Cite UM jogador de {country_pt} que jogou no {club}"
    if strict and not is_known_nationality(nationality):
        raise ValueError(f"Unmapped nationality for English demonym caption: {nationality!r}")
    demonym = get_demonym(nationality) or str(nationality).strip()
    return f"Name ONE {demonym} player to play for {club}"


def format_ugc_youtube_title(
    entity_1: str,
    entity_2: str,
    *,
    is_nationality: bool,
    lang: str = "en",
    strict: bool = False,
) -> str:
    """Formats trilingual YouTube Shorts titles for Passport FC and Player Chain."""
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        if is_nationality:
            nat_es = localize_country_name(entity_2, lang="es")
            return f"Nombra UN jugador de {nat_es} en {entity_1} (Nadie más lo dirá) ⚽️ #Shorts"
        return f"Nombra UN jugador de {entity_1} y {entity_2} (Nadie más lo dirá) ⚽️ #Shorts"
    if norm_lang == "pt":
        if is_nationality:
            nat_pt = localize_country_name(entity_2, lang="pt")
            return f"Cite UM jogador de {nat_pt} no {entity_1} (Ninguém mais vai dizer) ⚽️ #Shorts"
        return f"Cite UM jogador de {entity_1} e {entity_2} (Ninguém mais vai dizer) ⚽️ #Shorts"

    if is_nationality:
        if strict and not is_known_nationality(entity_2):
            raise ValueError(f"Unmapped nationality for English YouTube title: {entity_2!r}")
        demonym = get_demonym(entity_2) or str(entity_2).strip()
        return f"Name ONE {demonym} player for {entity_1} (No one else will say) ⚽️ #Shorts"
    return f"Name ONE player for {entity_1} & {entity_2} (No one else will say) ⚽️ #Shorts"


def format_ugc_youtube_description(
    entity_1: str,
    entity_2: str,
    *,
    is_nationality: bool,
    play_url: str,
    lang: str = "en",
    strict: bool = False,
) -> str:
    """Formats full trilingual YouTube Shorts descriptions with UTM links for UGC modes."""
    norm_lang = normalize_lang(lang)
    if norm_lang == "es":
        if is_nationality:
            lead = format_ugc_nationality_caption_lead(entity_1, entity_2, lang="es", strict=strict)
        else:
            lead = f"Nombra UN jugador que jugó en AMBOS {entity_1} y {entity_2}"
        return (
            f"{lead} que NADIE MÁS dirá en los comentarios.\n\n"
            f"Deja el tuyo abajo 👇⚽️\n\n"
            f"🎮 Juega el reto diario gratis (sin descargas ni registro):\n"
            f"👉 {play_url}\n\n"
            f"#Shorts #futbol #fútbol #quizdefutbol #triviafutbol #playmaker"
        )
    if norm_lang == "pt":
        if is_nationality:
            lead = format_ugc_nationality_caption_lead(entity_1, entity_2, lang="pt", strict=strict)
        else:
            lead = f"Cite UM jogador que jogou pelos DOIS: {entity_1} e {entity_2}"
        return (
            f"{lead} que NINGUÉM MAIS vai dizer nos comentários.\n\n"
            f"Deixe o seu abaixo 👇⚽️\n\n"
            f"🎮 Jogue o desafio diário grátis (sem baixar e sem cadastro):\n"
            f"👉 {play_url}\n\n"
            f"#Shorts #futebol #quizdefutebol #triviafutebol #playmaker"
        )

    if is_nationality:
        lead = format_ugc_nationality_caption_lead(entity_1, entity_2, lang="en", strict=strict)
    else:
        lead = f"Name ONE player who played for BOTH {entity_1} and {entity_2}"
    return (
        f"{lead} that NO ONE ELSE in the comments will say.\n\n"
        f"Drop yours below 👇⚽️\n\n"
        f"🎮 Play today's free daily puzzle (no download, no sign up):\n"
        f"👉 {play_url}\n\n"
        f"#Shorts #football #soccer #ballknowledge #trivia #playmaker"
    )


def format_competition_name(
    competition_slug: str,
    lang: str = "en",
    *,
    strict: bool = False,
) -> str:
    """
    Formats a raw competition slug (e.g. 'uefa-champions-league', 'laliga') or
    competition code (e.g. 'CL', 'ES1') into a human-readable display title.
    """
    norm_lang = normalize_lang(lang)
    raw = str(competition_slug or "").strip()
    if not raw:
        if strict:
            raise ValueError("Empty competition slug cannot be formatted")
        return ""

    slug_key = raw.lower()
    if slug_key in COMPETITION_DISPLAY_NAMES:
        return COMPETITION_DISPLAY_NAMES[slug_key][norm_lang]

    code_slug = _COMPETITION_CODE_TO_SLUG.get(raw.upper())
    if code_slug and code_slug in COMPETITION_DISPLAY_NAMES:
        return COMPETITION_DISPLAY_NAMES[code_slug][norm_lang]

    # Accept already-formatted canonical display titles without error.
    for titles in COMPETITION_DISPLAY_NAMES.values():
        if raw.lower() in tuple(t.lower() for t in titles.values()):
            return titles[norm_lang]

    if strict:
        raise ValueError(f"Unmapped competition slug: {raw!r}")
    return raw.replace("-", " ").title()


def format_linem_up_subtitle(
    competition_name: str,
    season: str = "",
    match_round: str = "",
    lang: str = "en",
    *,
    strict: bool = False,
) -> str:
    """
    Formats the Line'm Up HUD subtitle bar combining formatted competition name,
    season, and localized match round (translated via ``i18n_locale.translate_match_round``).
    """
    norm_lang = normalize_lang(lang)
    comp_display = format_competition_name(competition_name, lang=norm_lang, strict=strict)
    season_str = str(season or "").strip()
    raw_round = str(match_round or "").strip()
    round_display = _translate_match_round_locale(raw_round, locale=norm_lang) if raw_round else ""
    parts = [p for p in (comp_display, season_str, round_display) if p]
    return " ".join(parts)


def get_cta_display_url(lang: str = "en", *, uppercase: bool = False) -> str:
    """Returns the canonical trilingual Playmaker CTA display URL."""
    norm_lang = normalize_lang(lang)
    url = f"playmaker.best/{norm_lang}" if norm_lang in ("es", "pt") else "playmaker.best"
    return url.upper() if uppercase else url


def get_this_and_that_footer_btn_text(lang: str = "en") -> str:
    """Returns the localized This & That footer button CTA label."""
    norm_lang = normalize_lang(lang)
    cta_url = get_cta_display_url(norm_lang, uppercase=True)
    if norm_lang == "es":
        return f"JUEGA EL RETO EN {cta_url} ⚽"
    if norm_lang == "pt":
        return f"JOGUE O DESAFIO EM {cta_url} ⚽"
    return f"PLAY FULL PUZZLE AT {cta_url} ⚽"

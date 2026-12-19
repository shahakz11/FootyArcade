"""
fetch_daily.py — Playmaker Game Compiler
==========================================
Reads games.json to discover all registered games and compiles
each game's HTML for today and past N days (back-in-time).

Usage
-----
  python fetch_daily.py                        # today's puzzles (all games)
  python fetch_daily.py --offset -1            # yesterday's puzzles (all games)
  python fetch_daily.py --puzzle 42            # force a specific puzzle number
  python fetch_daily.py --random               # random puzzle number
  python fetch_daily.py --max-back-days 7      # also compile last 7 days (default)
  python fetch_daily.py --game top_transfers   # compile only one game

Adding a new game
-----------------
1. Add an entry to games.json with all required fields.
2. Create a template in templates/<templateFile>.
3. Add the game's CSV data file (for fetch_daily.py to read).
4. Add a loader section in the GAME DATA LOADERS dict below.
5. Run this script — all output files are auto-generated.
"""

import os
import sys
import re
import json
import csv
import html as html_lib
import argparse
import subprocess
import random as rand_mod
from datetime import datetime, timedelta, timezone
from scripts.alias_utils import (
    load_aliases_config,
    get_club_alias_map,
    filter_and_canonicalize_clubs,
    filter_and_canonicalize_players,
    clean_career_transfers,
    canonicalize_club_key,
    canonicalize_country,
    is_numeric_entity_id,
    make_custom_club_id,
    make_custom_player_id,
    normalize_entity_id,
    normalize_search_text,
)
from scripts.name_normalization import (
    dedupe_canonical_names,
    dedupe_canonical_records,
)
from scripts.nationality_utils import get_flag_emoji
from scripts import build_geo_surfaces
from scripts.consent_inline import inject_inline_consent

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))

# Increase CSV field size limit for large JSON arrays
csv.field_size_limit(sys.maxsize)

# ─────────────────────────────────────────────────────────────
# Constants
# ─────────────────────────────────────────────────────────────
TOTAL_DAYS = 180  # default fallback puzzle cycle length when cycleDays is omitted in games.json
GAMES_JSON = "games.json"


def load_game_cycle_days(games_json_path=None, games=None):
    """Return a dict mapping game_id -> explicit cycleDays from games.json."""
    if games is None:
        path = games_json_path or os.path.join(ROOT_DIR, GAMES_JSON)
        if not os.path.exists(path):
            return {}
        try:
            with open(path, "r", encoding="utf-8") as f:
                games = json.load(f)
        except Exception:
            return {}
    result = {}
    for g in games:
        gid = g.get("id")
        cd = g.get("cycleDays")
        if gid and cd is not None:
            try:
                cd_int = int(cd)
                if cd_int > 0:
                    result[gid] = cd_int
            except (TypeError, ValueError):
                pass
    return result


def get_game_cycle_days(game_id, games=None, default=TOTAL_DAYS):
    """Return configured cycleDays for game_id from games.json, falling back to default."""
    if not game_id:
        return default
    return load_game_cycle_days(games=games).get(game_id, default)


TEMPLATES_DIR = "templates"
OUTPUT_DIR = "games"
CATALOG_DIR = os.path.join(OUTPUT_DIR, "catalog")
ES_OUTPUT_DIR = os.path.join("es", "games")
LEDGER_FILE = os.path.join("data", "puzzle_schedule_ledger.json")
SEO_METADATA_FILE = os.path.join("data", "seo_metadata.json")
ASSET_VERSION = "17"
CATALOG_SEED_LIMIT = 500
CATALOG_SPLIT_THRESHOLD = 2000

from scripts import build_content_hubs

DEMONYM_EN_TO_ES = {
    "Algerian": "Argelino",
    "American": "Estadounidense",
    "Argentinian": "Argentino",
    "Austrian": "Austriaco",
    "Belgian": "Belga",
    "Bosnian": "Bosnio",
    "Brazilian": "Brasileño",
    "Chilean": "Chileno",
    "Colombian": "Colombiano",
    "Croatian": "Croata",
    "Danish": "Danés",
    "Dutch": "Neerlandés",
    "Egyptian": "Egipcio",
    "English": "Inglés",
    "French": "Francés",
    "German": "Alemán",
    "Ghanaian": "Ghanés",
    "Greek": "Griego",
    "Hungarian": "Húngaro",
    "Icelandic": "Islandés",
    "Irish": "Irlandés",
    "Italian": "Italiano",
    "Ivorian": "Marfileño",
    "Japanese": "Japonés",
    "Mexican": "Mexicano",
    "Moroccan": "Marroquí",
    "Nigerian": "Nigeriano",
    "Northern Irish": "Norirlandés",
    "Norwegian": "Noruego",
    "Paraguayan": "Paraguayo",
    "Peruvian": "Peruano",
    "Polish": "Polaco",
    "Portuguese": "Portugués",
    "Romanian": "Rumano",
    "Scottish": "Escocés",
    "Senegalese": "Senegalés",
    "Serbian": "Serbio",
    "Slovak": "Eslovaco",
    "Slovenian": "Esloveno",
    "South African": "Sudafricano",
    "South Korean": "Surcoreano",
    "Spanish": "Español",
    "Swedish": "Sueco",
    "Swiss": "Suizo",
    "Turkish": "Turco",
    "Ukrainian": "Ucraniano",
    "Uruguayan": "Uruguayo",
    "Venezuelan": "Venezolano",
    "Welsh": "Galés",
}


def localize_anyone_but_label_es(label: str) -> str:
    # 1. Played for BOTH {club_a} & {club_b}
    m = re.match(r"^Played for BOTH (.+?) & (.+?)$", label)
    if m:
        return f"Jugó tanto en {m.group(1)} como en {m.group(2)}"

    # 2. Played for {club} (peak market value ≥ €{N}M)
    m = re.match(r"^Played for (.+?) \(peak (?:market value )?[≥>=]+ €(\d+)M\)$", label)
    if m:
        return f"Jugó en {m.group(1)} (valor de mercado máx. ≥ €{m.group(2)}M)"

    # 3. {Nationality} who played for {club}
    m = re.match(r"^(.+?) who played for (.+?)$", label)
    if m:
        nat_es = DEMONYM_EN_TO_ES.get(m.group(1), m.group(1))
        return f"{nat_es} que jugó en {m.group(2)}"

    # 4. {Nationality} with {N}+ career goals
    m = re.match(r"^(.+?) with (\d+)\+ career goals$", label)
    if m:
        nat_es = DEMONYM_EN_TO_ES.get(m.group(1), m.group(1))
        return f"{nat_es} con {m.group(2)}+ goles en su carrera"

    return label


_CACHED_SEO_METADATA = None


def load_seo_metadata(path=None):
    """Loads the bilingual SEO metadata and JSON-LD registry from data/seo_metadata.json."""
    global _CACHED_SEO_METADATA
    if path is None and _CACHED_SEO_METADATA is not None:
        return _CACHED_SEO_METADATA
    resolved_path = path if path is not None else os.path.join(ROOT_DIR, SEO_METADATA_FILE)
    with open(resolved_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if path is None:
        _CACHED_SEO_METADATA = data
    return data


def _escape_attr_value(value, quote='"'):
    escaped = html_lib.escape(str(value), quote=False)
    if quote == '"':
        return escaped.replace('"', "&quot;")
    return escaped.replace("'", "&#x27;")


def _set_or_insert_meta_tag(head_html, attr_name, attr_val, content_val, insert_after_pattern=None):
    """Updates an existing <meta attr_name="attr_val" content="..."> tag or inserts it if missing."""
    found = False

    def _replace_tag(match):
        nonlocal found
        tag = match.group(0)
        if not re.search(
            rf'\b{re.escape(attr_name)}\s*=\s*(["\']){re.escape(attr_val)}\1',
            tag,
            flags=re.IGNORECASE,
        ):
            return tag
        found = True

        def _replace_content(attr_match):
            prefix = attr_match.group(1)
            quote = attr_match.group(2)
            return f"{prefix}{quote}{_escape_attr_value(content_val, quote)}{quote}"

        if re.search(r'\bcontent\s*=\s*(["\']).*?\1', tag, flags=re.IGNORECASE | re.DOTALL):
            return re.sub(
                r'(\bcontent\s*=\s*)(["\']).*?\2',
                _replace_content,
                tag,
                count=1,
                flags=re.IGNORECASE | re.DOTALL,
            )
        return re.sub(
            r"\s*/?>$",
            f' content="{_escape_attr_value(content_val, chr(34))}"/>',
            tag,
        )

    updated = re.sub(r"<meta\b[^>]*>", _replace_tag, head_html, flags=re.IGNORECASE)
    if not found and insert_after_pattern:
        m = re.search(insert_after_pattern, updated, flags=re.IGNORECASE)
        if m:
            indent_match = re.search(r"(?:^|\n)([ \t]*)$", updated[: m.start()])
            indent = indent_match.group(1) if indent_match else "    "
            new_tag = f'\n{indent}<meta {attr_name}="{attr_val}" content="{_escape_attr_value(content_val, chr(34))}"/>'
            updated = updated[: m.end()] + new_tag + updated[m.end() :]
    return updated


def build_game_jsonld_from_registry(game_id, lang, seo_metadata=None):
    """Builds the canonical VideoGame, BreadcrumbList, HowTo, and FAQPage JSON-LD @graph from data/seo_metadata.json."""
    registry = seo_metadata if seo_metadata is not None else load_seo_metadata()
    if game_id not in registry or lang not in registry[game_id]:
        raise ValueError(
            f"Missing SEO metadata entry in {SEO_METADATA_FILE} for game '{game_id}' ({lang})"
        )

    entry = registry[game_id][lang]
    ld = entry["jsonld"]
    game_url = entry["og_url"]
    home_url = ld["breadcrumb_home_url"]
    logo_url = "https://playmaker.best/assets/logo.png"
    social_share_url = "https://playmaker.best/assets/social_share.png"

    return {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "VideoGame",
                "name": ld["video_game_name"],
                "description": ld["video_game_description"],
                "inLanguage": lang,
                "url": game_url,
                "image": social_share_url,
                "genre": ld["genre"],
                "gamePlatform": "Web",
                "operatingSystem": "Web",
                "playMode": "SinglePlayer",
                "applicationCategory": "GameApplication",
                "isAccessibleForFree": True,
                "author": {
                    "@type": "Organization",
                    "name": "Playmaker",
                    "url": home_url,
                    "logo": logo_url,
                },
                "publisher": {"@id": build_geo_surfaces.ORG_ID},
                "offers": {
                    "@type": "Offer",
                    "price": "0",
                    "priceCurrency": "USD",
                },
            },
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {
                        "@type": "ListItem",
                        "position": 1,
                        "name": ld["breadcrumb_home"],
                        "item": home_url,
                    },
                    {
                        "@type": "ListItem",
                        "position": 2,
                        "name": ld["breadcrumb_game"],
                        "item": game_url,
                    },
                ],
            },
            {
                "@type": "HowTo",
                "name": ld["howto_name"],
                "description": ld["howto_description"],
                "step": [
                    {
                        "@type": "HowToStep",
                        "position": idx,
                        "name": step["name"],
                        "text": step["text"],
                    }
                    for idx, step in enumerate(ld["howto_steps"], start=1)
                ],
            },
            {
                "@type": "FAQPage",
                "mainEntity": [
                    {
                        "@type": "Question",
                        "name": faq["question"],
                        "acceptedAnswer": {
                            "@type": "Answer",
                            "text": faq["answer"],
                        },
                    }
                    for faq in ld["faqs"]
                ],
            },
        ],
    }


def format_archive_title(
    base_title, lang="en", puzzle_num=None, day_offset=0, is_back_in_time=False
):
    """
    Formats a localized archive title when building a back-in-time archive page
    (day_offset > 0 or is_back_in_time is True), placing the unique archive label
    and puzzle number at the front of the title (WCAG 2.2 SC 2.4.2 / G88 / G127).
    Returns base_title unchanged for today's daily page.
    """
    clean_base = str(base_title).strip()
    is_archive = bool(is_back_in_time) or (day_offset is not None and day_offset > 0)
    if not is_archive:
        return clean_base
    prefix = "Archivo" if lang == "es" else "Archive"
    if puzzle_num is not None:
        return f"{prefix} #{puzzle_num} | {clean_base}"
    return f"{prefix} | {clean_base}"


def _rewrite_title_tags(head_html, game_id, title_val, og_title_val=None, twitter_title_val=None):
    """
    Rewrites <title>, og:title, and twitter:title strictly inside <head> with proper HTML escaping.
    Fails fast with ValueError if no <title> element is present.
    """
    title_text_escaped = html_lib.escape(title_val, quote=False)

    head_html, title_count = re.subn(
        r"(<title\b[^>]*>)(.*?)(</title>)",
        lambda m: f"{m.group(1)}{title_text_escaped}{m.group(3)}",
        head_html,
        count=1,
        flags=re.IGNORECASE | re.DOTALL,
    )
    if title_count == 0:
        raise ValueError(f"Missing <title> element in compiled HTML for game '{game_id}'")

    resolved_og = title_val if og_title_val is None else og_title_val
    resolved_twitter = title_val if twitter_title_val is None else twitter_title_val
    head_html = _set_or_insert_meta_tag(head_html, "property", "og:title", resolved_og)
    head_html = _set_or_insert_meta_tag(head_html, "name", "twitter:title", resolved_twitter)
    return head_html


def render_head_metadata_and_jsonld(
    html_content,
    game_id,
    lang="en",
    seo_metadata=None,
    title_override=None,
    puzzle_num=None,
    day_offset=0,
    is_back_in_time=False,
):
    """
    Renders <title>, <meta name="description">, OpenGraph tags, Twitter Card tags,
    and the <script type="application/ld+json"> block strictly inside <head> from data/seo_metadata.json.
    """
    registry = seo_metadata if seo_metadata is not None else load_seo_metadata()
    entry = registry.get(game_id, {}).get(lang)
    if entry is None and title_override is None:
        raise ValueError(
            f"Missing SEO metadata entry in {SEO_METADATA_FILE} for game '{game_id}' ({lang})"
        )

    head_end_match = re.search(r"</head>", html_content, flags=re.IGNORECASE)
    if head_end_match:
        head_html = html_content[: head_end_match.start()]
        rest_html = html_content[head_end_match.start() :]
    else:
        head_html = html_content
        rest_html = ""

    base_title = (
        title_override.strip()
        if isinstance(title_override, str) and title_override.strip()
        else entry["title"].strip()
    )
    base_og_title = base_title if title_override else entry["og_title"].strip()
    base_twitter_title = base_title if title_override else entry["twitter_title"].strip()

    title_val = format_archive_title(
        base_title,
        lang=lang,
        puzzle_num=puzzle_num,
        day_offset=day_offset,
        is_back_in_time=is_back_in_time,
    )
    og_title_val = format_archive_title(
        base_og_title,
        lang=lang,
        puzzle_num=puzzle_num,
        day_offset=day_offset,
        is_back_in_time=is_back_in_time,
    )
    twitter_title_val = format_archive_title(
        base_twitter_title,
        lang=lang,
        puzzle_num=puzzle_num,
        day_offset=day_offset,
        is_back_in_time=is_back_in_time,
    )

    head_html = _rewrite_title_tags(
        head_html,
        game_id,
        title_val,
        og_title_val=og_title_val,
        twitter_title_val=twitter_title_val,
    )

    if entry is not None:
        head_html = _set_or_insert_meta_tag(head_html, "name", "description", entry["description"])
        head_html = _set_or_insert_meta_tag(
            head_html, "property", "og:description", entry["og_description"]
        )
        head_html = _set_or_insert_meta_tag(head_html, "property", "og:url", entry["og_url"])
        head_html = _set_or_insert_meta_tag(
            head_html,
            "property",
            "og:locale",
            entry["og_locale"],
            insert_after_pattern=r'<meta\b[^>]*property\s*=\s*["\']og:type["\'][^>]*>',
        )
        head_html = _set_or_insert_meta_tag(
            head_html,
            "property",
            "og:locale:alternate",
            entry["og_locale_alternate"],
            insert_after_pattern=r'<meta\b[^>]*property\s*=\s*["\']og:locale["\'][^>]*>',
        )
        head_html = _set_or_insert_meta_tag(
            head_html, "property", "og:image:alt", entry["og_image_alt"]
        )
        head_html = _set_or_insert_meta_tag(
            head_html, "name", "twitter:description", entry["twitter_description"]
        )
        head_html = _set_or_insert_meta_tag(
            head_html,
            "name",
            "twitter:image",
            entry["twitter_image"],
            insert_after_pattern=r'<meta\b[^>]*name\s*=\s*["\']twitter:description["\'][^>]*>',
        )

        # Render JSON-LD @graph via json.dumps(..., ensure_ascii=False)
        payload = json.dumps(
            build_game_jsonld_from_registry(game_id, lang, seo_metadata=registry),
            indent=2,
            ensure_ascii=False,
        )
        indented_payload = "\n".join(
            ("    " + line if line else "") for line in payload.splitlines()
        )
        jsonld_script = (
            f'    <script type="application/ld+json">\n{indented_payload}\n    </script>'
        )
        if "<!-- GEO:JSONLD_START -->" in head_html and "<!-- GEO:JSONLD_END -->" in head_html:
            head_html = re.sub(
                r"(<!-- GEO:JSONLD_START -->)[\s\S]*?(<!-- GEO:JSONLD_END -->)",
                lambda m: f"{m.group(1)}\n{jsonld_script}\n{m.group(2)}",
                head_html,
                count=1,
            )
        elif re.search(
            r'<script\s+type=["\']application/ld\+json["\']\s*>[\s\S]*?</script>',
            head_html,
            flags=re.IGNORECASE,
        ):
            head_html = re.sub(
                r'<script\s+type=["\']application/ld\+json["\']\s*>[\s\S]*?</script>',
                lambda _m: jsonld_script.lstrip(),
                head_html,
                count=1,
                flags=re.IGNORECASE,
            )

    return head_html + rest_html


def _split_script_segments(html_body):
    """Splits HTML body into alternating [non_script_html, script_block, ...] segments."""
    return re.split(r"(<script\b[^>]*>[\s\S]*?</script>)", html_body, flags=re.IGNORECASE)


def localize_for_spanish(html, game_cfg, puzzle_num, is_back_in_time, all_games=None):
    """
    Transforms English compiled HTML into a fully localized Spanish game page:
    - lang="es", canonical URL, and <head> metadata + JSON-LD rendered from data/seo_metadata.json
    - Assets and scripts mapped to ../../ relative depth
    - UI, table headers, headings, dynamic JS strings, and <article> replacements scoped strictly to <body>
    - Sets active state on the ES switcher button
    - Injects Spanish game note and FootyI18n language trigger
    """
    game_id = game_cfg["id"]
    seo_metadata = load_seo_metadata()

    # Validate title_es fail-fast contract
    title_override = None
    if "title_es" in game_cfg:
        raw_title_es = game_cfg.get("title_es")
        if not isinstance(raw_title_es, str) or not raw_title_es.strip():
            raise ValueError(
                f"Missing required non-empty 'title_es' in games.json for game '{game_id}'"
            )
        reg_title_es = seo_metadata.get(game_id, {}).get("es", {}).get("title")
        if raw_title_es.strip() != reg_title_es:
            title_override = raw_title_es.strip()
    elif game_id not in seo_metadata or not seo_metadata[game_id].get("es", {}).get("title"):
        raise ValueError(
            f"Missing required non-empty 'title_es' in games.json or {SEO_METADATA_FILE} for game '{game_id}'"
        )

    # Split document strictly into <head> and <body> so UI replacements never corrupt <head> or JSON-LD
    head_end_match = re.search(r"</head>", html, flags=re.IGNORECASE)
    if head_end_match:
        head_html = html[: head_end_match.start()]
        es_html = html[head_end_match.start() :]
    else:
        head_html = html
        es_html = ""

    # 1. Localize <head>: lang="es", canonical URL, asset depth, and registry metadata + JSON-LD
    head_html = re.sub(r'<html\b([^>]*?)\blang="en"([^>]*?)>', r'<html\1lang="es"\2>', head_html)
    head_html = head_html.replace(
        f'<link rel="canonical" href="https://playmaker.best/games/{game_id}.html"',
        f'<link rel="canonical" href="https://playmaker.best/es/games/{game_id}.html"',
    )
    head_html = head_html.replace('href="../assets/', 'href="../../assets/')
    head_html = head_html.replace('src="../assets/', 'src="../../assets/')
    head_html = head_html.replace('href="../games/', 'href="../../games/')
    head_html = head_html.replace('src="../games/', 'src="../../games/')
    head_html = head_html.replace('href="../manifest.json"', 'href="../../manifest.json"')
    head_html = head_html.replace('href="../favicon.ico"', 'href="../../favicon.ico"')
    head_html = render_head_metadata_and_jsonld(
        head_html,
        game_id,
        lang="es",
        seo_metadata=seo_metadata,
        title_override=title_override,
        puzzle_num=puzzle_num,
        is_back_in_time=is_back_in_time,
    )
    if game_id == "linem_up":
        head_html = head_html.replace(
            'content="lin\'em up, line up quiz, football lineups, soccer starting xi, football trivia, playmaker, champions league lineups"',
            'content="once inicial, quiz alineaciones historicas futbol, onces iniciales, trivia de futbol, playmaker, alineaciones champions league"',
        )

    # 2. Update relative asset paths in <body> for 2-level depth (es/games/)
    es_html = es_html.replace('href="../assets/', 'href="../../assets/')
    es_html = es_html.replace('src="../assets/', 'src="../../assets/')
    es_html = es_html.replace('href="../games/', 'href="../../games/')
    es_html = es_html.replace('src="../games/', 'src="../../games/')
    es_html = es_html.replace('href="../manifest.json"', 'href="../../manifest.json"')
    es_html = es_html.replace('href="../favicon.ico"', 'href="../../favicon.ico"')
    es_html = re.sub(
        r'<a\s+href="\.\./about\.html"([^>]*)>About</a>',
        r'<a href="../about.html"\1>Acerca de</a>',
        es_html,
    )
    es_html = re.sub(
        r'<a\s+href="\.\./contact\.html"([^>]*)>Contact</a>',
        r'<a href="../contact.html"\1>Contacto</a>',
        es_html,
    )
    es_html = re.sub(
        r'<a\s+href="\.\./report-bug\.html"([^>]*)>Report Bug</a>',
        r'<a href="../report-bug.html"\1>Reportar Error</a>',
        es_html,
    )
    es_html = es_html.replace(
        'aria-label="Report puzzle issue" title="Report puzzle issue"',
        'aria-label="Reportar problema del puzzle" title="Reportar problema del puzzle"',
    )
    es_html = re.sub(
        r'<a\s+href="\.\./privacy\.html"([^>]*)>Privacy Policy</a>',
        r'<a href="../privacy.html"\1>Política de Privacidad</a>',
        es_html,
    )
    es_html = re.sub(
        r'<a\s+href="\.\./terms\.html"([^>]*)>Terms (?:&amp;|&) Conditions</a>',
        r'<a href="../terms.html"\1>Términos y Condiciones</a>',
        es_html,
    )

    # 3. Swap active switcher button state and localize English switcher tooltip with H58 lang="en"
    es_html = re.sub(
        r'class="px-2 py-0\.5 rounded transition-all bg-accent/20 text-accent font-bold shadow-sm"\s+title="Switch to English">EN</a>',
        'class="px-2 py-0.5 rounded transition-all text-on-surface-variant hover:text-white" title="Cambiar a Inglés" hreflang="en"><span lang="en">EN</span></a>',
        es_html,
    )
    es_html = re.sub(
        r'class="px-2 py-0\.5 rounded transition-all text-on-surface-variant hover:text-white"\s+(?:lang="es"\s+)?title="Cambiar a Español"(?:\s+lang="es")?>ES</a>',
        'class="px-2 py-0.5 rounded transition-all bg-accent/20 text-accent font-bold shadow-sm" title="Cambiar a Español" hreflang="es">ES</a>',
        es_html,
    )

    # 4. Global UI, Navigation, Counter, and Button replacements
    global_replacements = [
        # How to Play Modal content (Placed first to avoid single-token collisions like 'Lives:' -> 'Vidas:')
        # Passport FC
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Fill today\'s club passport by collecting all 4 nationality stamps for the featured <strong class="text-on-background font-title">Anchor Club</strong>.</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Completa el pasaporte del club reuniendo los 4 sellos de nacionalidad para el <strong class="text-on-background font-title">Club Ancla</strong> destacado.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Progressive Stamps:</strong> Name any qualifying footballer who played for today\'s anchor club and represented the designated nationality. Each destination unlocks once you solve the previous one!</p>',
            '<p><strong class="text-on-background font-title">1. Sellos Progresivos:</strong> Nombra a cualquier futbolista válido que haya jugado en el club ancla representando a la nacionalidad indicada. ¡Cada país se desbloquea al acertar el anterior!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Escalating Difficulty:</strong> The passport starts with major footballing nations (large talent pool) and ascends to <em>The Unicorn</em> — a rare nation with only 1 or 2 eligible legends in club history.</p>',
            '<p><strong class="text-on-background font-title">2. Dificultad Creciente:</strong> El pasaporte empieza con grandes potencias futbolísticas y asciende hasta <em>El Unicornio</em> — un país insólito con solo 1 o 2 leyendas en la historia del club.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Any Valid Player Works:</strong> If Barcelona &amp; France is active, you can name any French player who wore the Blaugrana shirt (e.g. Henry, Griezmann, Dembélé, Thuram, Umtiti, or Koundé).</p>',
            '<p><strong class="text-on-background font-title">3. Cualquier Jugador Válido Sirve:</strong> Si el reto es Barcelona y Francia, puedes nombrar a cualquier francés que haya vestido la camiseta blaugrana (ej. Henry, Griezmann, Dembélé, Thuram, Umtiti o Koundé).</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Lives &amp; VAR:</strong> Incorrect guesses deduct 1 life. If you believe your player qualifies, appeal the decision via official VAR review.</p>',
            '<p><strong class="text-on-background font-title">4. Vidas y VAR:</strong> Los fallos restan 1 vida. Si crees que tu jugador es válido, apela la decisión mediante la revisión oficial del VAR.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Hints &amp; Skip:</strong> Reveal position clues if you need guidance, or skip ahead to the next destination without losing a life.</p>',
            '<p><strong class="text-on-background font-title">5. Pistas y Saltar:</strong> Revela pistas de posición si necesitas ayuda, o salta al siguiente país sin perder vidas.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">6. Database Scope:</strong> Includes official senior club appearances and transfers since 1990 alongside verified historic legends throughout club history (updated to June 2026).</p>',
            '<p><strong class="text-on-background font-title">6. Base de Datos:</strong> Incluye partidos y fichajes oficiales del primer equipo desde 1990 más leyendas históricas verificadas (actualizado a junio de 2026).</p>',
        ),
        # Top Transfers
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Uncover the top 10 most expensive transfer signings for today\'s featured club or nationality.</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Descubre el top 10 de fichajes más caros del club o país destacado de hoy.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Search &amp; Guess:</strong> Type and select any footballer from the search bar. If they are among the top 10 record signings, their row is revealed and your score increases!</p>',
            '<p><strong class="text-on-background font-title">1. Buscar y Adivinar:</strong> Escribe y selecciona cualquier futbolista en el buscador. Si está entre los 10 fichajes récord, ¡su fila se revelará y sumará a tu puntuación!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Free Clues &amp; Reveals:</strong> Click the lightbulb icon on any row to reveal transfer fee, year, and previous club clues. Click the eye icon to reveal the player if you are stuck.</p>',
            '<p><strong class="text-on-background font-title">2. Pistas y Revelaciones:</strong> Pulsa la bombilla en cualquier fila para ver el coste, año y club de origen. Pulsa el icono del ojo si quieres revelar directamente al jugador.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Lives &amp; VAR:</strong> Incorrect guesses deduct 1 life. If you believe your player belongs in the top 10 rankings, submit a VAR appeal for automated review.</p>',
            '<p><strong class="text-on-background font-title">3. Vidas y VAR:</strong> Los fallos restan 1 vida. Si crees que tu jugador pertenece al top 10, envía una apelación al VAR para su revisión automática.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Winning:</strong> Discover all 10 record signings before running out of lives to achieve a Mastermind victory!</p>',
            '<p><strong class="text-on-background font-title">4. Victoria:</strong> ¡Descubre los 10 fichajes récord antes de quedarte sin vidas para lograr la victoria!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Database Scope:</strong> Covers confirmed senior incoming transfers in the modern era (2012–Present) sourced from official transfer records.</p>',
            '<p><strong class="text-on-background font-title">5. Base de Datos:</strong> Incluye transferencias oficiales confirmadas del primer equipo en la era moderna (2012–Presente).</p>',
        ),
        # Top Scorers
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Name the top 10 goalscorers for today\'s featured league and season.</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Nombra al top 10 de máximos goleadores de la liga y temporada destacada de hoy.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Search &amp; Guess:</strong> Type and select players from the search bar. Any correct player in the top 10 rankings instantly populates their leaderboard row!</p>',
            '<p><strong class="text-on-background font-title">1. Buscar y Adivinar:</strong> Escribe y selecciona futbolistas en el buscador. ¡Cualquier acierto en el top 10 completará al instante su fila en la tabla!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Free Clues &amp; Reveals:</strong> Click the lightbulb icon on any row to uncover nationality, club, and appearance hints. Click the eye icon to reveal the player if you are stuck.</p>',
            '<p><strong class="text-on-background font-title">2. Pistas y Revelaciones:</strong> Pulsa la bombilla en cualquier fila para desbloquear pistas de país, club y partidos. Pulsa el icono del ojo si quieres revelar directamente al jugador.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Lives &amp; VAR:</strong> Incorrect guesses deduct 1 life. If your player scored enough goals to qualify, appeal the decision via official VAR review.</p>',
            '<p><strong class="text-on-background font-title">3. Vidas y VAR:</strong> Los fallos restan 1 vida. Si tu jugador marcó suficientes goles para calificar, apela la decisión mediante el VAR.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Winning:</strong> Identify all 10 top goalscorers before running out of lives to clear the board!</p>',
            '<p><strong class="text-on-background font-title">4. Victoria:</strong> ¡Identifica a los 10 máximos goleadores antes de quedarte sin vidas para completar la tabla!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Database Scope:</strong> Includes official league goals scored across the designated season or tournament.</p>',
            '<p><strong class="text-on-background font-title">5. Base de Datos:</strong> Incluye goles oficiales anotados en liga durante la temporada o torneo designado.</p>',
        ),
        # Transfer Destination
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Retrace the featured footballer\'s career path club-by-club back to where it all began!</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> ¡Recorre la trayectoria del futbolista destacado club a club hasta sus orígenes!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Reverse Chronology:</strong> Start at the player\'s most recent club and work backwards. For each step, identify the previous club they transferred from.</p>',
            '<p><strong class="text-on-background font-title">1. Orden Cronológico Inverso:</strong> Empieza en el club más reciente y retrocede en el tiempo. En cada paso, identifica el club de procedencia del traspaso.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Timeline Clues:</strong> Each card displays the transfer year and fee. The destination club is visible—your mission is to name the originating club.</p>',
            '<p><strong class="text-on-background font-title">2. Pistas de la Línea Temporal:</strong> Cada tarjeta muestra el año y coste del fichaje. El club de destino es visible: tu misión es acertar el club de origen.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Step Reveals:</strong> Stuck on a difficult club? Click the reveal icon to uncover the step and keep moving back in time.</p>',
            '<p><strong class="text-on-background font-title">3. Revelar Pasos:</strong> ¿Atascado en un club difícil? Pulsa el icono de revelar para desbloquear el paso y seguir retrocediendo en su carrera.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Lives:</strong> Incorrect club guesses deduct 1 life. The game ends if your lives reach 0.</p>',
            '<p><strong class="text-on-background font-title">4. Vidas:</strong> Los intentos erróneos de club restan 1 vida. La partida termina si las vidas llegan a 0.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Winning:</strong> Successfully navigate the player\'s entire career history from start to finish!</p>',
            '<p><strong class="text-on-background font-title">5. Victoria:</strong> ¡Recorre con éxito toda la trayectoria deportiva del jugador de principio a fin!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">6. Database Scope:</strong> Includes all official senior transfers, loans, and career moves up to 2026.</p>',
            '<p><strong class="text-on-background font-title">6. Base de Datos:</strong> Incluye todos los traspasos oficiales, cesiones y movimientos del primer equipo hasta 2026.</p>',
        ),
        # Player Chain
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Unmask the mystery <strong class="text-on-background font-title">Player of the Day</strong> by identifying footballers across an expanding chain of career clubs.</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Descubre al misterioso <strong class="text-on-background font-title">Jugador del Día</strong> identificando futbolistas a lo largo de una cadena creciente de clubes.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Chain Progression:</strong> Start with 1 club. Each step adds another club to the chain—name any player who represented all active clubs in the chain to advance.</p>',
            '<p><strong class="text-on-background font-title">1. Progresión de la Cadena:</strong> Empieza con 1 club. Cada paso añade otro club a la cadena: nombra a cualquier jugador que haya vestido la camiseta de todos los clubes activos para avanzar.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. 🎯 Instant Win:</strong> Guess the Player of the Day at <em>any</em> stage to end the game immediately in victory!</p>',
            '<p><strong class="text-on-background font-title">2. 🎯 Victoria Directa:</strong> ¡Adivina al Jugador del Día en <em>cualquier</em> paso para ganar la partida de inmediato!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Clues &amp; Skip:</strong> Reveal Nationality or Position hints for the mystery player, or skip a tricky club combination without penalty.</p>',
            '<p><strong class="text-on-background font-title">3. Pistas y Saltar:</strong> Revela pistas de Nacionalidad o Posición del jugador misterioso, o salta una combinación difícil sin penalización.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Lives &amp; VAR:</strong> Guessing an invalid player who does not match all active clubs deducts 1 life. Appeal disputed answers via official VAR review.</p>',
            '<p><strong class="text-on-background font-title">4. Vidas y VAR:</strong> Proponer un jugador no válido que no coincida con todos los clubes activos resta 1 vida. Apela decisiones dudosas mediante el VAR oficial.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. No Repeat Guesses:</strong> Once a footballer is submitted, they cannot be reused in that session.</p>',
            '<p><strong class="text-on-background font-title">5. Sin Repetir Jugadores:</strong> Una vez enviado un futbolista, no se puede volver a utilizar en la misma partida.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">6. Database Scope:</strong> Includes official senior club appearances and transfers since 1990 alongside verified historic legends throughout football history.</p>',
            '<p><strong class="text-on-background font-title">6. Base de Datos:</strong> Incluye partidos y traspasos oficiales del primer equipo desde 1990 junto a leyendas históricas verificadas de toda la historia del fútbol.</p>',
        ),
        # Club Connect
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Identify the single mystery club that signed all 5 featured footballers.</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Identifica el club misterioso que fichó a los 5 futbolistas destacados.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Sequential Clues:</strong> Players are revealed one by one in order of transfer fee, from the bargain signing up to the record transfer.</p>',
            '<p><strong class="text-on-background font-title">1. Pistas Secuenciales:</strong> Los jugadores se revelan uno a uno por orden de coste de traspaso, desde el fichaje más barato hasta el traspaso récord.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Guessing the Club:</strong> After each reveal, type and submit the club you believe signed all currently visible players.</p>',
            '<p><strong class="text-on-background font-title">2. Adivinar el Club:</strong> Tras cada pista, escribe y envía el club que crees que fichó a todos los jugadores actualmente visibles.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Card Hints:</strong> Click the lightbulb on any revealed player card to uncover the club they were signed from and their transfer fee.</p>',
            '<p><strong class="text-on-background font-title">3. Pistas de Tarjeta:</strong> Pulsa la bombilla en cualquier tarjeta visible para descubrir el club de origen y el coste de su traspaso.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Lives &amp; Penalties:</strong> Incorrect guesses deduct 1 life and automatically unlock the next player clue to help you connect the dots.</p>',
            '<p><strong class="text-on-background font-title">4. Vidas y Penalizaciones:</strong> Cada fallo resta 1 vida y desbloquea automáticamente la siguiente pista para ayudarte a conectar los puntos.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Winning:</strong> Correctly identify the mystery club at any stage before lives run out to claim victory!</p>',
            '<p><strong class="text-on-background font-title">5. Victoria:</strong> ¡Identifica correctamente el club misterioso en cualquier momento antes de quedarte sin vidas para ganar!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">6. Database Scope:</strong> Covers official senior transfers and signings across European and international football.</p>',
            '<p><strong class="text-on-background font-title">6. Base de Datos:</strong> Cubre traspasos oficiales y fichajes del primer equipo en el fútbol europeo e internacional.</p>',
        ),
        # Played With
        (
            '<p><strong class="text-white font-title">1. Goal:</strong> Deduce today\'s Mystery Player using 5 teammate clues revealed one by one.</p>',
            '<p><strong class="text-white font-title">1. Objetivo:</strong> Deduce al Jugador Misterioso de hoy usando 5 pistas de compañeros reveladas una a una.</p>',
        ),
        (
            "<div>🔥 <strong>Clue 1:</strong> Least frequent teammate (fewest matches shared)</div>",
            "<div>🔥 <strong>Pista 1:</strong> Compañero menos frecuente (menos partidos juntos)</div>",
        ),
        (
            "<div>🧠 <strong>Clue 2:</strong> Low-mid frequency teammate</div>",
            "<div>🧠 <strong>Pista 2:</strong> Compañero de nivel medio-bajo</div>",
        ),
        (
            "<div>⚡ <strong>Clue 3:</strong> Mid-frequency teammate</div>",
            "<div>⚡ <strong>Pista 3:</strong> Compañero de frecuencia media</div>",
        ),
        (
            "<div>🎯 <strong>Clue 4:</strong> 10th most frequent teammate</div>",
            "<div>🎯 <strong>Pista 4:</strong> 10º compañero más frecuente</div>",
        ),
        (
            "<div>🎁 <strong>Clue 5:</strong> #1 all-time most frequent partner</div>",
            "<div>🎁 <strong>Pista 5:</strong> Compañero #1 más frecuente de su carrera</div>",
        ),
        (
            "<p><strong class=\"text-white font-title\">2. Lives & Guesses:</strong> You have 5 lives. An incorrect guess or clicking 'Skip' deducts a life and reveals the next teammate card.</p>",
            "<p><strong class=\"text-white font-title\">2. Vidas e Intentos:</strong> Tienes 5 vidas. Un fallo o pulsar 'Saltar' resta 1 vida y revela la siguiente tarjeta de compañero.</p>",
        ),
        (
            '<p><strong class="text-white font-title">3. Hints:</strong> Click the lightbulb on any revealed card to reveal the exact number of matches shared together.</p>',
            '<p><strong class="text-white font-title">3. Pistas:</strong> Pulsa la bombilla en cualquier tarjeta visible para descubrir el número exacto de partidos juntos.</p>',
        ),
        (
            '<p><strong class="text-white font-title">4. Scoring:</strong> Solving on Clue 1 awards a perfect 5/5 score ⭐⭐⭐⭐⭐!</p>',
            '<p><strong class="text-white font-title">4. Puntuación:</strong> ¡Acertar en la Pista 1 otorga una puntuación perfecta de 5/5 ⭐⭐⭐⭐⭐!</p>',
        ),
        ("Guess the Mystery Player", "Adivina el Jugador Misterioso"),
        (
            "5 teammates revealed by appearances together from least to most frequent. Deduce the mystery star!",
            "5 compañeros revelados por partidos juntos de menor a mayor frecuencia. ¡Deduce la estrella misteriosa!",
        ),
        ("GUESS THE MYSTERY PLAYER:", "ADIVINA EL JUGADOR MISTERIOSO:"),
        ("Search footballer...", "Buscar futbolista..."),
        ("Reveal next teammate clue", "Revelar siguiente pista de compañero"),
        ('title="Reveal appearances together"', 'title="Revelar partidos jugados juntos"'),
        ("<span>Matches</span>", "<span>Partidos</span>"),
        ("is not the mystery player of the day!", "no es el jugador misterioso de hoy."),
        ("is today's mystery player!", "es el jugador misterioso de hoy."),
        ("Reveals after incorrect guess or skip", "Se revela tras un fallo o al saltar"),
        ("THE MYSTERY PLAYER WAS", "EL JUGADOR MISTERIOSO ERA"),
        # Anyone But
        ("The Inverse Football Trivia", "La Trivia Inversa de Fútbol"),
        (
            'Name players who satisfy the 3 criteria tables below. You can guess <strong class="text-white">ANYONE</strong> — except today\'s excluded star!',
            'Nombra futbolistas que cumplan los 3 criterios de abajo. Puedes adivinar a <strong class="text-white">CUALQUIERA</strong> — ¡excepto la estrella excluida de hoy!',
        ),
        ("<span>Anyone But</span>", "<span>Cualquiera Menos</span>"),
        ("<span>ANYONE BUT</span>", "<span>CUALQUIERA MENOS</span>"),
        ("THE EXCLUDED PLAYER", "CUALQUIERA MENOS"),
        ("Type a footballer name...", "Escribe el nombre de un futbolista..."),
        ('Solved: <span id="solved-count">', 'Aciertos: <span id="solved-count">'),
        ('Solved: <span id="found-count">', 'Aciertos: <span id="found-count">'),
        ("Wrong Guesses:", "Intentos Fallidos:"),
        (
            '<strong class="text-white font-title">1. Anyone But:</strong> At the top, you\'ll see today\'s excluded star. They fit all 3 tables below, but you <strong class="text-error">CANNOT</strong> guess them!',
            '<strong class="text-white font-title">1. Cualquiera Menos:</strong> Arriba verás a la estrella excluida de hoy. Cumple con las 3 tablas, ¡pero <strong class="text-error">NO PUEDES</strong> adivinarlo!',
        ),
        (
            '<strong class="text-white font-title">1. The Excluded Player:</strong> At the top, you\'ll see today\'s excluded star. They fit all 3 tables below, but you <strong class="text-error">CANNOT</strong> guess them!',
            '<strong class="text-white font-title">1. El Jugador Excluido:</strong> Arriba verás a la estrella excluida de hoy. Cumple con las 3 tablas, ¡pero <strong class="text-error">NO PUEDES</strong> adivinarlo!',
        ),
        (
            '<strong class="text-white font-title">2. 3 Criteria Tables:</strong> Each table represents a career milestone, club combination, or goal count. Name other players who satisfy each table.',
            '<strong class="text-white font-title">2. 3 Tablas de Criterios:</strong> Cada tabla representa un hito de carrera, combinación de clubes o goles. Nombra a otros jugadores que cumplan con cada tabla.',
        ),
        (
            '<strong class="text-white font-title">3. Multi-Hit Crossovers:</strong> A player who fits multiple tables will automatically fill slots across all matching tables with a single guess!',
            '<strong class="text-white font-title">3. Aciertos Múltiples:</strong> ¡Un jugador que coincida con varias tablas completará casillas en todas ellas con un solo intento!',
        ),
        (
            '<strong class="text-white font-title">4. Lives &amp; VAR:</strong> You start with 5 lives. An incorrect guess deducts 1 life (guessing the excluded star reminds you without costing a life). Think a rejected guess qualifies? Appeal with VAR!',
            '<strong class="text-white font-title">4. Vidas y VAR:</strong> Empiezas con 5 vidas. Un fallo resta 1 vida (adivinar a la estrella excluida te avisará sin restar vidas). ¿Crees que un intento rechazado es válido? ¡Apela con el VAR!',
        ),
        (
            '<strong class="text-white font-title">4. Lives:</strong> You start with 5 lives. An incorrect guess deducts 1 life. (Guessing the excluded star will remind you without costing a life!)',
            '<strong class="text-white font-title">4. Vidas:</strong> Empiezas con 5 vidas. Un fallo resta 1 vida. (¡Adivinar a la estrella excluida te avisará sin restar vidas!)',
        ),
        (
            '<strong class="text-white font-title">4. Lives:</strong> You start with 5 lives. An incorrect guess or guessing the excluded player deducts 1 life.',
            '<strong class="text-white font-title">4. Vidas:</strong> Empiezas con 5 vidas. Un intento incorrecto o adivinar al jugador excluido resta 1 vida.',
        ),
        (
            '<strong class="text-white font-title">5. Goal:</strong> Fill as many slots as you can before lives run out!',
            '<strong class="text-white font-title">5. Objetivo:</strong> ¡Completa tantas casillas como puedas antes de quedarte sin vidas!',
        ),
        # Lin'em Up How to Play Modal
        (
            '<strong class="text-white">Objective:</strong> Guess the 6 missing starting players (3 from each team) from today\'s featured historic football match.',
            '<strong class="text-white">Objetivo:</strong> Adivina los 6 futbolistas titulares que faltan (3 de cada equipo) del partido histórico de hoy.',
        ),
        (
            '<strong class="text-white">1. The Match:</strong> Every day features an iconic historic clash (Champions League Finals, El Clásicos, title deciders) with 22 starting players.',
            '<strong class="text-white">1. El Partido:</strong> Cada día presenta un clásico histórico legendario (Finales de Champions, Clásicos, definiciones de título) con 22 titulares.',
        ),
        (
            '<strong class="text-white">2. The Lineup:</strong> The starting 11 for both teams are displayed in their tactical positions. The 8 revealed players have their names displayed; the 3 missing players per team are displayed in blank.',
            '<strong class="text-white">2. Las Alineaciones:</strong> El 11 inicial de ambos equipos se muestra en sus posiciones tácticas. Los 8 jugadores revelados muestran sus nombres; los 3 faltantes por equipo aparecen en blanco.',
        ),
        (
            '<strong class="text-white">3. Guessing:</strong> Type a footballer\'s name in the search bar. Guesses apply to both teams! Correct guesses slot in automatically with their name and position.',
            '<strong class="text-white">3. Adivinar:</strong> Escribe el nombre de un futbolista en el buscador. ¡Los intentos valen para ambos equipos! Los aciertos se colocan automáticamente en su posición.',
        ),
        (
            '<strong class="text-white">4. Win Condition:</strong> Identify all 6 missing starters before losing 5 lives.',
            '<strong class="text-white">4. Victoria:</strong> Identifica a los 6 titulares que faltan antes de perder 5 vidas.',
        ),
        # Navigation & Badges
        (">Prev<", ">Ant.<"),
        (">Next<", ">Sig.<"),
        ("`PUZZLE #${puzzleNum} — PAST`", "`PUZZLE #${puzzleNum} — ANTERIOR`"),
        (
            'title="Play previous puzzle (back in time)"',
            'title="Jugar puzzle anterior (modo retro)"',
        ),
        ('title="Play newer/today\'s puzzle"', 'title="Jugar puzzle más reciente / de hoy"'),
        (
            'title="Daily puzzle number. Use arrows to play past puzzles!"',
            'title="Número de puzzle diario. ¡Usa las flechas para jugar retos anteriores!"',
        ),
        # Lives & Progress
        ("Lives:&nbsp;", "Vidas:&nbsp;"),
        ("Guessed:&nbsp;", "Adivinados:&nbsp;"),
        ("Guessed:", "Adivinados:"),
        ("Progress:", "Progreso:"),
        ("Progress: ", "Progreso: "),
        ("Step:", "Paso:"),
        ("Stamp:", "Sello:"),
        ("+1 Life", "+1 Vida"),
        ("Give Up", "Rendirse"),
        (">GUESS<", ">ADIVINAR<"),
        (">SUBMIT<", ">ENVIAR<"),
        (">SKIP<", ">SALTAR<"),
        ("Skip</span>", "Saltar</span>"),
        ('title="Skip this step if stuck"', 'title="Saltar este paso si te quedas atascado"'),
        ('title="Skip this nationality stamp"', 'title="Saltar este sello de nacionalidad"'),
        ('title="Reveal this step (costs 1 life)"', 'title="Revelar este paso (cuesta 1 vida)"'),
        ('title="Reveal this player"', 'title="Revelar este jugador"'),
        ('title="Reveal all hints for this row"', 'title="Revelar todas las pistas de esta fila"'),
        # Table Headers (Top Transfers & Top Scorers)
        (
            '<th scope="col" class="py-3 px-3">Player</th>',
            '<th scope="col" class="py-3 px-3">Jugador</th>',
        ),
        (
            '<th scope="col" id="th-club-header" class="py-3 px-3 hidden sm:table-cell">From Club</th>',
            '<th scope="col" id="th-club-header" class="py-3 px-3 hidden sm:table-cell">Traspaso</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 text-right">Fee</th>',
            '<th scope="col" class="py-3 px-3 text-right">Coste</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 text-center hidden md:table-cell">Year</th>',
            '<th scope="col" class="py-3 px-3 text-center hidden md:table-cell">Año</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 text-right">Goals</th>',
            '<th scope="col" class="py-3 px-3 text-right">Goles</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 hidden sm:table-cell">Club</th>',
            '<th scope="col" class="py-3 px-3 hidden sm:table-cell">Club</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 text-center hidden md:table-cell">Apps</th>',
            '<th scope="col" class="py-3 px-3 text-center hidden md:table-cell">Partidos</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 hidden lg:table-cell">Nationality</th>',
            '<th scope="col" class="py-3 px-3 hidden lg:table-cell">Nacionalidad</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 w-24 text-center">Actions</th>',
            '<th scope="col" class="py-3 px-3 w-24 text-center">Acciones</th>',
        ),
        # Hero Banners & Section Labels (Static substrings)
        (">RECORD SIGNINGS FOR<", ">FICHAJES RÉCORD DE<"),
        (">MOST EXPENSIVE TRANSFERS FOR<", ">LOS FICHAJES MÁS CAROS DE<"),
        (">TOP 10 SCORERS IN<", ">TOP 10 GOLEADORES DE<"),
        (">ALL-TIME GOALSCORERS FOR<", ">MÁXIMOS GOLEADORES DE<"),
        (">Player of the Day<", ">Jugador del Día<"),
        (">Player of the Day</span>", ">Jugador del Día</span>"),
        (">Mystery Player of the Day<", ">Jugador Misterioso del Día<"),
        (">Mystery Player of the Day</span>", ">Jugador Misterioso del Día</span>"),
        (">TODAY'S CLUB PASSPORT<", ">PASAPORTE DEL CLUB DE HOY<"),
        (">TODAY'S CLUB PASSPORT</span>", ">PASAPORTE DEL CLUB DE HOY</span>"),
        (">MYSTERY CLUB CONNECTION<", ">CONEXIÓN DE CLUB MISTERIOSO<"),
        (">REVEAL NEXT CLUE<", ">REVELAR SIGUIENTE PISTA<"),
        (">TEAMMATE CHAIN<", ">CADENA DE COMPAÑEROS<"),
        (">STARTING PLAYER<", ">JUGADOR INICIAL<"),
        (">TARGET PLAYER<", ">JUGADOR OBJETIVO<"),
        (">CLUB PASSPORT<", ">PASAPORTE DE CLUB<"),
        (">CAREER TIMELINE<", ">TRAYECTORIA DEPORTIVA<"),
        (">INCORRECT GUESSES<", ">INTENTOS INCORRECTOS<"),
        (">Career Chain Progression<", ">Progresión de la Cadena de Clubes<"),
        (">No Repeat Guesses<", ">Sin Repetir Jugadores<"),
        (">The Nationality Ladder<", ">La Escalera de Nacionalidades<"),
        (">Large Pool &rarr; Rare Unicorn<", ">Gran Potencia &rarr; Unicornio Raro<"),
        (">CAREER RECAP<", ">RESUMEN DE TRAYECTORIA<"),
        (
            ">Explore the complete club chain and all eligible footballers for each step.<",
            ">Explora la cadena completa de clubes y todos los futbolistas válidos de cada paso.<",
        ),
        (">Step-by-Step Breakdown<", ">Desglose Paso a Paso<"),
        (
            ">Click any step to view valid answers<",
            ">Haz clic en cualquier paso para ver las respuestas válidas<",
        ),
        (">View Results<", ">Ver Resultados<"),
        (">GAME COMPLETED<", ">JUEGO COMPLETADO<"),
        (
            ">Explore all eligible footballers who played for the anchor club for each nation.<",
            ">Explora todos los futbolistas válidos que jugaron en el club ancla para cada país.<",
        ),
        # Clues & Hints
        ("<span>Hint: Nationality</span>", "<span>Pista: Nacionalidad</span>"),
        ("<span>Hint: Position</span>", "<span>Pista: Posición</span>"),
        ('title="Reveal player nationality"', 'title="Revelar nacionalidad del jugador"'),
        ('title="Reveal player position"', 'title="Revelar posición del jugador"'),
        ('<span id="hint-btn-text">Hint</span>', '<span id="hint-btn-text">Pista</span>'),
        (">Instant Win:</strong>", ">Victoria Directa:</strong>"),
        (
            "Guess this mystery player at <em>any</em> stage to win instantly!",
            "¡Adivina al jugador misterioso en <em>cualquier</em> paso para ganar directamente!",
        ),
        # Placeholders & Labels
        (">Guess player</label>", ">Adivinar jugador</label>"),
        (">Guess club</label>", ">Adivinar club</label>"),
        (
            'placeholder="Type and select player name..."',
            'placeholder="Escribe y selecciona el nombre del jugador..."',
        ),
        (
            'placeholder="Type and select club name..."',
            'placeholder="Escribe y selecciona el nombre del club..."',
        ),
        ('placeholder="Type and select club..."', 'placeholder="Escribe y selecciona el club..."'),
        ('placeholder="Type club name..."', 'placeholder="Escribe el nombre del club..."'),
        (
            'placeholder="Type a footballer\'s name..."',
            'placeholder="Escribe el nombre de un futbolista..."',
        ),
        (
            'placeholder="Search player or guess direct win..."',
            'placeholder="Buscar jugador o ganar directamente..."',
        ),
        ('placeholder="Search eligible player..."', 'placeholder="Buscar jugador elegible..."'),
        # Error & Alert Messages
        (
            "Please select a player name from the dropdown.",
            "Por favor selecciona un jugador de la lista desplegable.",
        ),
        (
            "Please select a valid footballer from the list.",
            "Por favor selecciona un futbolista válido de la lista.",
        ),
        (
            "Please select a footballer from the dropdown list.",
            "Por favor selecciona un futbolista de la lista desplegable.",
        ),
        (
            "Please select a club from the autocomplete list.",
            "Por favor selecciona un club de la lista desplegable.",
        ),
        (
            "Please select a club from the dropdown.",
            "Por favor selecciona un club de la lista desplegable.",
        ),
        (
            "Please pick a footballer from the dropdown.",
            "Por favor selecciona un futbolista de la lista desplegable.",
        ),
        # Modal End-Game Strings
        (">PUZZLE COMPLETE!<", ">¡PUZZLE COMPLETADO!<"),
        (">CONNECTED!<", ">¡CONECTADO!<"),
        (">THE PLAYER WAS<", ">EL JUGADOR ERA<"),
        (">Guessed</span>", ">Adivinados</span>"),
        (">Streak</span>", ">Racha</span>"),
        (">Best</span>", ">Récord</span>"),
        (">Score</span>", ">Puntuación</span>"),
        (">Stamps</span>", ">Sellos</span>"),
        (">Steps</span>", ">Pasos</span>"),
        (">Step</span>", ">Paso</span>"),
        (">Play Past Puzzles</p>", ">Jugar Puzzles Anteriores</p>"),
        (">Play Past Puzzles<", ">Jugar Puzzles Anteriores<"),
        (">SHARE</button>", ">COMPARTIR</button>"),
        (">CLOSE</button>", ">CERRAR</button>"),
        (">GOT IT</button>", ">ENTENDIDO</button>"),
        (">THE MYSTERY PLAYER WAS<", ">EL JUGADOR MISTERIOSO ERA<"),
        (">MYSTERY PLAYER OF THE DAY<", ">JUGADOR MISTERIOSO DEL DÍA<"),
        (">THE MYSTERY CLUB WAS<", ">EL CLUB MISTERIOSO ERA<"),
        (">THE MYSTERY CLUB<", ">EL CLUB MISTERIOSO<"),
        (">COMPLETED</h2>", ">¡COMPLETADO!</h2>"),
        (">COMPLETED</h3>", ">¡COMPLETADO!</h3>"),
        (">COMPLETED<", ">¡COMPLETADO!<"),
        # Lin'em Up Specific Translations
        (">LINEUPS SOLVED!<", ">¡LÍNEAS COMPLETAS!<"),
        (">LINEUPS COMPLETED!<", ">¡LÍNEAS COMPLETAS!<"),
        (">SOLID EFFORT!<", ">¡BUEN INTENTO!<"),
        (">MATCH COMPLETED<", ">PARTIDO FINALIZADO<"),
        (">SURRENDERED<", ">RENDIDO<"),
        (
            ">GUESS ANY MISSING STARTER FROM EITHER TEAM<",
            ">ADIVINA CUALQUIER TITULAR (DE CUALQUIER EQUIPO)<",
        ),
        (
            ">GUESS ANY MISSING STARTER (FROM EITHER TEAM)<",
            ">ADIVINA CUALQUIER TITULAR (DE CUALQUIER EQUIPO)<",
        ),
        (">SOLVED</span>", ">ACERTADOS</span>"),
        (">LIVES</span>", ">VIDAS</span>"),
        (">LIVES<", ">VIDAS<"),
        (">GIVE UP</button>", ">RENDIRSE</button>"),
        (">GIVE UP<", ">RENDIRSE<"),
        (">Give Up</button>", ">Rendirse</button>"),
        ('placeholder="Type footballer name..."', 'placeholder="Escribe un futbolista..."'),
        (">3 MISSING<", ">3 FALTAN<"),
        (">0/3 FOUND<", ">0/3 ENCONTRADOS<"),
        (">1/3 FOUND<", ">1/3 ENCONTRADOS<"),
        (">2/3 FOUND<", ">2/3 ENCONTRADOS<"),
        (">3/3 FOUND<", ">3/3 ENCONTRADOS<"),
        (">SHARE RESULT<", ">COMPARTIR RESULTADO<"),
        (">PAST CHALLENGES:<", ">RETOS ANTERIORES:<"),
        (
            "Lin'em Up — Guess Missing Starters from Historic Football Match Lineups | Playmaker",
            "Lin'em Up — Adivina los Titulares que Faltan en Alineaciones Históricas | Playmaker",
        ),
        (
            "Guess the 6 missing starting players from iconic historic match lineups.",
            "Adivina los 6 jugadores titulares que faltan en las alineaciones de partidos históricos legendarios.",
        ),
        # SEO / Footer Section
        (">HOW TO PLAY</h2>", ">CÓMO JUGAR</h2>"),
        (">HOW TO PLAY</h3>", ">CÓMO JUGAR</h3>"),
        (">MORE DAILY CHALLENGES</h3>", ">MÁS RETOS DIARIOS</h3>"),
        (">MORE DAILY CHALLENGES</h2>", ">MÁS RETOS DIARIOS</h2>"),
        (">Transfer Destination</span>", ">Destino de Fichaje</span>"),
        (
            '<p class="text-on-surface-variant text-xs">Guess a player\'s career path</p>',
            '<p class="text-on-surface-variant text-xs">Adivina la trayectoria de un jugador</p>',
        ),
        (">Top Scorers</span>", ">Máximos Goleadores</span>"),
        (
            '<p class="text-on-surface-variant text-xs">Name the top goalscorers</p>',
            '<p class="text-on-surface-variant text-xs">Nombra a los máximos goleadores</p>',
        ),
        (
            '<p class="text-on-surface-variant text-xs">Guess the top goalscorers</p>',
            '<p class="text-on-surface-variant text-xs">Nombra a los máximos goleadores</p>',
        ),
        (">Club Connect</span>", ">Conexión de Clubes</span>"),
        (
            '<p class="text-on-surface-variant text-xs">5 players, 1 club signed them all — spot the mystery connection</p>',
            '<p class="text-on-surface-variant text-xs">5 jugadores, 1 club los fichó a todos — descubre la conexión misteriosa</p>',
        ),
        (
            '<p class="text-on-surface-variant text-xs">5 players, 1 club signed them all</p>',
            '<p class="text-on-surface-variant text-xs">5 jugadores, 1 club los fichó a todos</p>',
        ),
        (">Top Transfers</span>", ">Top Fichajes</span>"),
        (
            '<p class="text-on-surface-variant text-xs">Guess the record transfer signings</p>',
            '<p class="text-on-surface-variant text-xs">Adivina los fichajes récord de clubes y países</p>',
        ),
        (
            '<p class="text-on-surface-variant text-xs">Guess the record signings</p>',
            '<p class="text-on-surface-variant text-xs">Adivina los fichajes récord de clubes y países</p>',
        ),
        (">Player Chain</span>", ">Cadena de Jugadores</span>"),
        (
            '<p class="text-on-surface-variant text-xs">Connect players across an expanding club chain</p>',
            '<p class="text-on-surface-variant text-xs">Conecta jugadores a lo largo de una cadena de clubes</p>',
        ),
        (
            '<p class="text-on-surface-variant text-xs">Connect consecutive clubs through shared teammates</p>',
            '<p class="text-on-surface-variant text-xs">Conecta clubes consecutivos mediante compañeros de equipo</p>',
        ),
        (">Passport FC</span>", ">Pasaporte FC</span>"),
        (
            '<p class="text-on-surface-variant text-xs">Collect nationality stamps from major pools to unicorns</p>',
            '<p class="text-on-surface-variant text-xs">Consigue sellos de nacionalidad de potencias a unicornios</p>',
        ),
        ("← Back to Playmaker Lobby", "← Volver al Lobby de Playmaker"),
        ("← BACK TO PLAYMAKER LOBBY", "← VOLVER AL LOBBY DE PLAYMAKER"),
        ("Back to Playmaker Lobby", "Volver al Lobby de Playmaker"),
        ("BACK TO PLAYMAKER LOBBY", "VOLVER AL LOBBY DE PLAYMAKER"),
        ("Playmaker Lobby", "Lobby de Playmaker"),
        ("← Back to Playmaker", "← Volver a Playmaker"),
        ("← BACK TO PLAYMAKER", "← VOLVER A PLAYMAKER"),
        ("Privacy Policy", "Política de Privacidad"),
        ("Terms & Conditions", "Términos y Condiciones"),
        ("Terms &amp; Conditions", "Términos y Condiciones"),
        (
            "PLAYMAKER &copy; 2026. ALL RIGHTS RESERVED.",
            "PLAYMAKER &copy; 2026. TODOS LOS DERECHOS RESERVADOS.",
        ),
        ("Cookie Preferences", "Preferencias de Cookies"),
        ("COOKIE PREFERENCES", "PREFERENCIAS DE COOKIES"),
        ("All Games", "Todos los Juegos"),
        ("Arcade Lobby", "Lobby Arcade"),
        (
            "STEP 1 &mdash; NAME A QUALIFYING FOOTBALLER:",
            "PASO 1 &mdash; NOMBRA A UN JUGADOR VÁLIDO:",
        ),
        ("STEP 1 — NAME A QUALIFYING FOOTBALLER:", "PASO 1 — NOMBRA A UN JUGADOR VÁLIDO:"),
        ("Type player name...", "Escribe el nombre del jugador..."),
        (">GUESS</button>", ">ADIVINAR</button>"),
        (">GUESS\n                </button>", ">ADIVINAR\n                </button>"),
        (
            "Connect consecutive clubs through shared teammates to uncover the mystery player of the day. Each step adds a new club or national team constraint. Guess an eligible teammate to advance, or identify the mystery player directly for an instant win!",
            "Conecta clubes consecutivos mediante compañeros de equipo para descubrir al jugador misterioso del día. Cada paso añade una restricción de club o selección. ¡Adivina un compañero válido para avanzar o identifica al jugador misterioso directamente para ganar!",
        ),
        # Played With HTML Elements & Labels
        ("GUESS THE MYSTERY PLAYER:", "ADIVINA AL JUGADOR MISTERIOSO:"),
        (">GUESS THE MYSTERY PLAYER:<", ">ADIVINA AL JUGADOR MISTERIOSO:<"),
        ('placeholder="Search footballer..."', 'placeholder="Buscar futbolista..."'),
        (
            "Please pick a footballer from the dropdown list.",
            "Por favor selecciona un futbolista de la lista desplegable.",
        ),
        ('>Revealed: <span id="progress-step">', '>Revelados: <span id="progress-step">'),
        (">Revealed:&nbsp;", ">Revelados:&nbsp;"),
        (">Revealed:", ">Revelados:"),
        ('title="Reveal next teammate clue"', 'title="Revelar siguiente compañero"'),
        (
            '<span class="hidden sm:inline">Skip</span>',
            '<span class="hidden sm:inline">Saltar</span>',
        ),
        (">Skip</button>", ">Saltar</button>"),
        (">Skip</span>", ">Saltar</span>"),
        ("<span>Mystery Player of the Day</span>", "<span>Jugador Misterioso del Día</span>"),
        ("Mystery Player of the Day", "Jugador Misterioso del Día"),
        ("<span>Reveal Matches</span>", "<span>Revelar Partidos</span>"),
        ('title="Reveal matches together"', 'title="Revelar partidos jugados juntos"'),
        ('title="Reveal appearances together"', 'title="Revelar partidos jugados juntos"'),
        (
            'title="Reveal number of competitive matches played together"',
            'title="Revelar partidos jugados juntos"',
        ),
        (">Clues</span>", ">Pistas</span>"),
        # Played With How To Play Modal
        (
            '<p><strong class="text-white font-title">1. Goal:</strong> Deduce today\'s Mystery Player using 5\n                    teammate clues revealed one by one.</p>',
            '<p><strong class="text-white font-title">1. Objetivo:</strong> Deduce al Jugador Misterioso de hoy usando 5 pistas de compañeros revelados uno a uno.</p>',
        ),
        (
            '<p><strong class="text-white font-title">1. Goal:</strong> Deduce today\'s Mystery Player using 5 teammate clues revealed one by one.</p>',
            '<p><strong class="text-white font-title">1. Objetivo:</strong> Deduce al Jugador Misterioso de hoy usando 5 pistas de compañeros revelados uno a uno.</p>',
        ),
        (
            "<div>🔥 <strong>Clue 1:</strong> 20th most frequent teammate</div>",
            "<div>🔥 <strong>Pista 1:</strong> 20º compañero más frecuente</div>",
        ),
        (
            "<div>🧠 <strong>Clue 2:</strong> 10th most frequent teammate</div>",
            "<div>🧠 <strong>Pista 2:</strong> 10º compañero más frecuente</div>",
        ),
        (
            "<div>⚡ <strong>Clue 3:</strong> 5th most frequent teammate</div>",
            "<div>⚡ <strong>Pista 3:</strong> 5º compañero más frecuente</div>",
        ),
        (
            "<div>🎯 <strong>Clue 4:</strong> 2nd most frequent teammate</div>",
            "<div>🎯 <strong>Pista 4:</strong> 2º compañero más frecuente</div>",
        ),
        (
            "<div>🎁 <strong>Clue 5:</strong> #1 most frequent teammate</div>",
            "<div>🎁 <strong>Pista 5:</strong> Compañero #1 más frecuente de su carrera</div>",
        ),
        (
            '<p><strong class="text-white font-title">2. Lives & Guesses:</strong> You have 5 lives. An incorrect\n                    guess deducts 1 life and reveals the next teammate card. You can also skip to reveal the next clue\n                    without losing a life.</p>',
            '<p><strong class="text-white font-title">2. Vidas e Intentos:</strong> Tienes 5 vidas. Un fallo resta 1 vida y revela la siguiente carta de compañero. También puedes saltar para revelar la siguiente pista sin perder vidas.</p>',
        ),
        (
            '<p><strong class="text-white font-title">2. Lives & Guesses:</strong> You have 5 lives. An incorrect guess deducts 1 life and reveals the next teammate card. You can also skip to reveal the next clue without losing a life.</p>',
            '<p><strong class="text-white font-title">2. Vidas e Intentos:</strong> Tienes 5 vidas. Un fallo resta 1 vida y revela la siguiente carta de compañero. También puedes saltar para revelar la siguiente pista sin perder vidas.</p>',
        ),
        (
            '<p><strong class="text-white font-title">3. Hints:</strong> Click the lightbulb on any revealed card to\n                    reveal the exact number of matches shared together.</p>',
            '<p><strong class="text-white font-title">3. Pistas:</strong> Haz clic en la bombilla de cualquier carta revelada para ver la cantidad exacta de partidos jugados juntos.</p>',
        ),
        (
            '<p><strong class="text-white font-title">3. Hints:</strong> Click the lightbulb on any revealed card to reveal the exact number of matches shared together.</p>',
            '<p><strong class="text-white font-title">3. Pistas:</strong> Haz clic en la bombilla de cualquier carta revelada para ver la cantidad exacta de partidos jugados juntos.</p>',
        ),
        (
            '<p><strong class="text-white font-title">4. Scoring:</strong> Solving on Clue 1 awards a perfect 5/5\n                    score ⭐⭐⭐⭐⭐!</p>',
            '<p><strong class="text-white font-title">4. Puntuación:</strong> ¡Acertar en la Pista 1 otorga una puntuación perfecta de 5/5 ⭐⭐⭐⭐⭐!</p>',
        ),
        (
            '<p><strong class="text-white font-title">4. Scoring:</strong> Solving on Clue 1 awards a perfect 5/5 score ⭐⭐⭐⭐⭐!</p>',
            '<p><strong class="text-white font-title">4. Puntuación:</strong> ¡Acertar en la Pista 1 otorga una puntuación perfecta de 5/5 ⭐⭐⭐⭐⭐!</p>',
        ),
        # Played With SEO Article footer
        (
            "Official senior competitive matches across top 5 European leagues, domestic cups, and UEFA competitions.",
            "Partidos oficiales de primer equipo en las 5 grandes ligas europeas, copas nacionales y competiciones UEFA.",
        ),
        (
            "<strong>Database Coverage:</strong> Official senior competitive matches across top 5 European leagues, domestic cups, and UEFA competitions.",
            "<strong>Cobertura de la Base de Datos:</strong> Partidos oficiales de primer equipo en las 5 grandes ligas europeas, copas nacionales y competiciones UEFA.",
        ),
        (
            "<strong>Daily Reset:</strong> A new puzzle unlocks every day at 00:00 UTC.",
            "<strong>Reinicio Diario:</strong> Un nuevo puzzle se desbloquea cada día a las 00:00 UTC.",
        ),
        # Accessibility & Button titles
        ('aria-label="How to play instructions"', 'aria-label="Instrucciones de cómo jugar"'),
        ('title="How to play"', 'title="Cómo jugar"'),
        (
            'aria-label="Reveal this step (costs 1 life)"',
            'aria-label="Revelar este paso (cuesta 1 vida)"',
        ),
        ('title="Reveal this step (costs 1 life)"', 'title="Revelar este paso (cuesta 1 vida)"'),
        ('aria-label="Close how to play modal"', 'aria-label="Cerrar ventana de cómo jugar"'),
        ('aria-label="Close how to play"', 'aria-label="Cerrar cómo jugar"'),
        ('aria-label="Back to game lobby"', 'aria-label="Volver al lobby de juegos"'),
        (
            'aria-label="Game Guide and More Challenges"',
            'aria-label="Guía del juego y más desafíos"',
        ),
        ('aria-label="Playmaker on Instagram"', 'aria-label="Playmaker en Instagram"'),
        ('aria-label="Playmaker on TikTok"', 'aria-label="Playmaker en TikTok"'),
        ('aria-label="Playmaker on YouTube"', 'aria-label="Playmaker en YouTube"'),
        ('aria-label="Revealed player cards"', 'aria-label="Tarjetas de jugadores reveladas"'),
        ('aria-label="Teammate Clue Cards"', 'aria-label="Tarjetas de pistas de compañeros"'),
        (
            'aria-label="This &amp; That Answers Board"',
            'aria-label="Tablero de respuestas de Esto y Aquello"',
        ),
        (
            'aria-label="This & That Answers Board"',
            'aria-label="Tablero de respuestas de Esto y Aquello"',
        ),
        ('title="Switch to English"', 'title="Cambiar a Inglés"'),
        ('title="Play previous puzzle"', 'title="Jugar puzzle anterior"'),
        ('title="Play newer puzzle"', 'title="Jugar puzzle más reciente"'),
        ('alt="Giphy GIF"', 'alt="GIF animado de Giphy"'),
        ('alt="Player celebration GIF"', 'alt="GIF de celebración del jugador"'),
        ('alt="Featured player portrait"', 'alt="Retrato del jugador destacado"'),
        ('aria-label="10-round progress"', 'aria-label="Progreso de 10 rondas"'),
        ('alt="Mystery teammate portrait"', 'alt="Retrato del compañero misterioso"'),
        # This & That How to Play Modal & UI
        (
            '<strong class="text-white">Objective:</strong> Name every footballer who matches <strong class="text-white">BOTH</strong> statements displayed at the top of the board.',
            '<strong class="text-white">Objetivo:</strong> Nombra a todos los futbolistas que cumplen <strong class="text-white">AMBAS</strong> condiciones mostradas arriba.',
        ),
        (
            '<strong class="text-white font-title">Objective:</strong>',
            '<strong class="text-white font-title">Objetivo:</strong>',
        ),
        (
            '<strong class="text-white">Objective:</strong>',
            '<strong class="text-white">Objetivo:</strong>',
        ),
        (
            'Name every footballer who matches <strong class="text-white">BOTH</strong> statements displayed at the top of the board.',
            'Nombra a todos los futbolistas que cumplen <strong class="text-white">AMBAS</strong> condiciones mostradas arriba.',
        ),
        (
            '<strong class="text-white font-title">Guessing:</strong>',
            '<strong class="text-white font-title">Respuestas:</strong>',
        ),
        (
            '<strong class="text-white">Guessing:</strong>',
            '<strong class="text-white">Respuestas:</strong>',
        ),
        (
            "Type any player's name and select them from the autocomplete dropdown list.",
            "Escribe el nombre de un jugador y selecciónalo de la lista desplegable.",
        ),
        (
            '<strong class="text-white font-title">Lives &amp; Strikes:</strong>',
            '<strong class="text-white font-title">Vidas e Intentos:</strong>',
        ),
        (
            '<strong class="text-white">Lives &amp; Strikes:</strong>',
            '<strong class="text-white">Vidas e Intentos:</strong>',
        ),
        (
            "You have 5 lives. An incorrect guess loses 1 life. Guessing a player who matches only one statement is a strike!",
            "Tienes 5 vidas. Un fallo resta 1 vida. ¡Adivinar a un jugador que solo cumple una condición cuenta como fallo!",
        ),
        (
            '<strong class="text-white font-title">Card Reveal:</strong>',
            '<strong class="text-white font-title">Tarjetas:</strong>',
        ),
        (
            '<strong class="text-white">Card Reveal:</strong>',
            '<strong class="text-white">Tarjetas:</strong>',
        ),
        (
            "Each correct footballer flips their card on the board, revealing their photo, details, and verified career evidence.",
            "Cada acierto da la vuelta a una tarjeta del panel, mostrando su foto, detalles y trayectoria verificada.",
        ),
        (
            '<strong class="text-white font-title">Surrender:</strong>',
            '<strong class="text-white font-title">Rendirse:</strong>',
        ),
        (
            '<strong class="text-white">Surrender:</strong>',
            '<strong class="text-white">Rendirse:</strong>',
        ),
        (
            "If you're stuck, you can give up at any time to reveal all remaining answers.",
            "Si te bloqueas, puedes rendirte en cualquier momento para revelar todas las respuestas restantes.",
        ),
        (
            "Name all footballers who match BOTH statements simultaneously!",
            "¡Nombra a todos los futbolistas que cumplen AMBAS condiciones simultáneamente!",
        ),
        ("DUAL CRITERIA CHALLENGE", "RETO DE DOBLE CRITERIO"),
        ("STATEMENT A (THIS)", "CONDICIÓN A (ESTO)"),
        ("STATEMENT B (THAT)", "CONDICIÓN B (AQUELLO)"),
        (
            'Name all players matching <strong class="text-white">BOTH</strong> statements:',
            'Nombra a todos los jugadores que coinciden con <strong class="text-white">AMBAS</strong> condiciones:',
        ),
        ("FOUND</span>", "ENCONTRADOS</span>"),
        ("ENTER A QUALIFYING FOOTBALLER:", "ESCRIBE UN FUTBOLISTA VÁLIDO:"),
        ("Give Up</span>", "Rendirse</span>"),
        (">GIVE UP?</h3>", ">¿RENDIRSE?</h3>"),
        (
            "Are you sure you want to give up? All remaining qualifying footballers will be revealed and this puzzle will be marked as surrendered.",
            "¿Estás seguro de que quieres rendirte? Se revelarán todos los futbolistas restantes y el reto quedará como rendido.",
        ),
        (">Cancel</button>", ">Cancelar</button>"),
        (">Give Up</button>", ">Rendirse</button>"),
        (">THIS &amp; THAT</h1>", ">ESTO Y AQUELLO</h1>"),
        (">THIS &amp; THAT</span>", ">ESTO Y AQUELLO</span>"),
        (">THIS & THAT</h1>", ">ESTO Y AQUELLO</h1>"),
        (
            '<strong class="text-white font-title">Objective:</strong> Name every footballer who matches <strong class="text-white">BOTH</strong> statements displayed at the top of the board.',
            '<strong class="text-white font-title">Objetivo:</strong> Nombra a todos los futbolistas que cumplen <strong class="text-white">AMBAS</strong> premisas mostradas en la parte superior del tablero.',
        ),
        (
            '<strong class="text-white font-title">Guessing:</strong> Type any player\'s name and select them from the autocomplete dropdown list.',
            '<strong class="text-white font-title">Adivinar:</strong> Escribe el nombre de cualquier jugador y selecciónalo de la lista desplegable de autocompletado.',
        ),
        (
            '<strong class="text-white font-title">Hints:</strong> Click the lightbulb on any locked card to uncover nationality and position clues.',
            '<strong class="text-white font-title">Pistas:</strong> Haz clic en la bombilla de cualquier casilla bloqueada para descubrir pistas de nacionalidad y posición.',
        ),
        (
            '<strong class="text-white font-title">Lives &amp; Strikes:</strong> You have 5 lives. An incorrect guess loses 1 life. Guessing a player who matches only one statement is a strike!',
            '<strong class="text-white font-title">Vidas y Fallos:</strong> Tienes 5 vidas. Cada fallo resta 1 vida. ¡Adivinar a un jugador que solo cumple una condición cuenta como fallo!',
        ),
        (
            '<strong class="text-white font-title">VAR Review:</strong> Appeal disputed answers with the automated video assistant referee to verify real-world career records.',
            '<strong class="text-white font-title">Revisión del VAR:</strong> Apela decisiones discutidas con el asistente de vídeo arbitral automático para verificar registros reales de su carrera.',
        ),
        (
            '<strong class="text-white font-title">Card Reveal:</strong> Each correct footballer flips their card on the board, revealing their photo, details, and verified career evidence.',
            '<strong class="text-white font-title">Revelación de Ficha:</strong> Cada futbolista acertado da la vuelta a su ficha en el tablero, mostrando su foto, datos y registros de carrera verificados.',
        ),
        (
            '<strong class="text-white font-title">Database Scope:</strong> Official senior club spells and league rosters from 1990 to June 2026 (Transfermarkt), plus UEFA Champions League &amp; FIFA World Cup winners (1990–2026) and Ballon d\'Or winners (1956–2026) synced from Wikidata.',
            '<strong class="text-white font-title">Base de Datos:</strong> Etapas en clubes sénior y plantillas de liga de 1990 a junio de 2026 (Transfermarkt), más campeones de UEFA Champions League y Copa del Mundo (1990–2026) y ganadores del Balón de Oro (1956–2026) sincronizados desde Wikidata.',
        ),
        (
            '<strong class="text-white font-title">Database Scope:</strong> Official senior appearances, transfers, and honours from 1990 up to June 2026 alongside verified historic legends.',
            '<strong class="text-white font-title">Base de Datos:</strong> Apariciones, traspasos y títulos oficiales en categoría sénior desde 1990 hasta junio de 2026 junto a leyendas históricas verificadas.',
        ),
        (
            "<strong>Database Coverage:</strong> Official senior appearances, transfers, and honours from 1990 up to June 2026 alongside verified historic legends.",
            "<strong>Cobertura de Datos:</strong> Apariciones, traspasos y títulos oficiales en categoría sénior desde 1990 hasta junio de 2026 junto a leyendas históricas verificadas.",
        ),
        (
            "Official senior appearances, transfers, and honours from 1990 up to June 2026 alongside verified historic legends.",
            "Apariciones, traspasos y títulos oficiales en categoría sénior desde 1990 hasta junio de 2026 junto a leyendas históricas verificadas.",
        ),
        # Teammates Static UI & How to Play Modal
        ("Difficulty: Easiest → Hardest", "Dificultad: Más fácil → Más difícil"),
        (
            'Round <span id="current-round-num">1</span>/10',
            'Ronda <span id="current-round-num">1</span>/10',
        ),
        (
            'Score: <span id="current-score-num">0</span>/10',
            'Puntuación: <span id="current-score-num">0</span>/10',
        ),
        (">Hint: Shared Clubs<", ">Pista: Clubes en Común<"),
        (">Hint: Nationality<", ">Pista: Nacionalidad<"),
        (">Shared Club(s)<", ">Club(es) en Común<"),
        (
            'placeholder="Type teammate\'s name..."',
            'placeholder="Escribe el nombre del compañero..."',
        ),
        ('title="Skip this round"', 'title="Saltar esta ronda"'),
        (">FINAL SCORE<", ">PUNTUACIÓN FINAL<"),
        (">Portrait Unavailable<", ">Retrato No Disponible<"),
        (
            '<p><strong class="text-white font-title">1. Today\'s Star:</strong> Each daily puzzle features one star footballer and 10 of their career teammates.</p>',
            '<p><strong class="text-white font-title">1. La Estrella de Hoy:</strong> Cada reto diario presenta a una estrella del fútbol y a 10 de sus compañeros de carrera.</p>',
        ),
        (
            '<p><strong class="text-white font-title">2. 10 Progressive Rounds:</strong> Teammates are ordered from highest peak market value (Round 1, easiest) to lowest (Round 10, hardest).</p>',
            '<p><strong class="text-white font-title">2. 10 Rondas Progresivas:</strong> Los compañeros se ordenan de mayor valor de mercado máximo (Ronda 1, más fácil) a menor (Ronda 10, más difícil).</p>',
        ),
        (
            '<p><strong class="text-white font-title">3. Name or Skip:</strong> Type the teammate\'s name using autocomplete (or exact name) to score, or skip to move to the next round.</p>',
            '<p><strong class="text-white font-title">3. Nombra o Salta:</strong> Escribe el nombre del compañero usando el autocompletado (o nombre exacto) para sumar puntos, o salta a la siguiente ronda.</p>',
        ),
        (
            '<p><strong class="text-white font-title">4. Per-Round Hints:</strong> Tap <em>Hint: Shared Clubs</em> to see shared club(s) and co-appearances, or <em>Hint: Nationality</em> to reveal the teammate\'s country and flag.</p>',
            '<p><strong class="text-white font-title">4. Pistas por Ronda:</strong> Pulsa <em>Pista: Clubes en Común</em> para ver los clubes y partidos compartidos, o <em>Pista: Nacionalidad</em> para revelar el país y la bandera del compañero.</p>',
        ),
        # Static HTML elements previously translated via js_replacements (scoped to HTML-only phase)
        (
            "STEP 1 — NAME ANY PLAYER WHO PLAYED FOR:",
            "PASO 1 — NOMBRA A UN JUGADOR QUE HAYA JUGADO EN:",
        ),
        (
            '<span>Nationality: <strong id="revealed-target-nat"',
            '<span>Nacionalidad: <strong id="revealed-target-nat"',
        ),
        (
            '<span>Position: <strong id="revealed-target-pos"',
            '<span>Posición: <strong id="revealed-target-pos"',
        ),
        ("Collect all 4 nationality stamps for", "¡Consigue los 4 sellos de nacionalidad de"),
        ("Position: Forward", "Posición: Delantero"),
        ("Position: Midfield", "Posición: Centrocampista"),
        ("Position: Defender", "Posición: Defensa"),
        ("Position: Goalkeeper", "Posición: Portero"),
        ("The Solution Board", "El Panel de Respuestas"),
        ("Find all matching players", "Encuentra a todos los jugadores"),
        ("Locked Player", "Jugador Bloqueado"),
        ("What is This & That?", "¿Qué es Esto y Aquello?"),
        ("Full Board Revealed", "Panel Completo Revelado"),
        (
            "Review all matching players and their verified career credentials above.",
            "Revisa todos los jugadores elegibles y sus registros de carrera verificados arriba.",
        ),
        ("VIEW RESULTS &amp; SHARE", "VER RESULTADOS Y COMPARTIR"),
        ("Surrender", "Rendirse"),
        ("Peak: €", "Pico: €"),
    ]

    # Split body into alternating non-script HTML segments (even indices) and <script> blocks (odd indices)
    # so HTML token replacements like "Lives:" and "Step:" never mutate JavaScript identifiers/keys.
    body_segments = _split_script_segments(es_html)

    # Multiline / Flexible whitespace heading replacements (HTML-only phase)
    regex_headings = [
        (r">\s*The Career Path Puzzle\s*<", ">El Puzzle de Trayectoria<"),
        (r">\s*Stamp The Club Passport\s*<", ">Sella el Pasaporte del Club<"),
        (r">\s*Which Club Signed All 5 Players\?\s*<", ">¿Qué Club Fichó a los 5 Jugadores?<"),
        (r">\s*Career Path Challenge\s*<", ">Reto de Trayectoria Deportiva<"),
        (r">\s*Full Career Path &amp; Answers\s*<", ">Trayectoria Completa y Respuestas<"),
        (r">\s*Full Career Path & Answers\s*<", ">Trayectoria Completa y Respuestas<"),
        (r">\s*Complete Ladder &amp; Answers\s*<", ">Escalera Completa y Respuestas<"),
        (r">\s*Complete Ladder & Answers\s*<", ">Escalera Completa y Respuestas<"),
        (
            r">\s*Top Modern Era Signings \(2012–Present\)\s*<",
            ">Fichajes Récord de la Era Moderna (2012–Presente)<",
        ),
        (
            r">\s*Top Scorers per League &amp; Season\s*<",
            ">Máximos Goleadores por Liga y Temporada<",
        ),
        (r">\s*Top Scorers per League & Season\s*<", ">Máximos Goleadores por Liga y Temporada<"),
        (r">\s*All-Time Top Goalscorers\s*<", ">Máximos Goleadores Históricos<"),
        (r">\s*Nationality Transfer Records\s*<", ">Récords de Fichajes por Nacionalidad<"),
        (r">\s*Club Record Signings\s*<", ">Fichajes Récord del Club<"),
        (r">\s*MORE DAILY CHALLENGES\s*<", ">MÁS RETOS DIARIOS<"),
        (r">\s*GUESS\s*</button>", ">ADIVINAR</button>"),
        (r">\s*SUBMIT\s*</button>", ">ENVIAR</button>"),
        (r">\s*What is Passport FC\?\s*<", ">¿Qué es Pasaporte FC?<"),
        (r">\s*CLOSE\s*</button>", ">CERRAR</button>"),
        (r">\s*SHARE\s*</button>", ">COMPARTIR</button>"),
        (r">\s*GOT IT\s*</button>", ">ENTENDIDO</button>"),
        (r">\s*INCORRECT GUESSES\s*<", ">INTENTOS INCORRECTOS<"),
        (r">\s*GUESS THE MYSTERY PLAYER:\s*<", ">ADIVINA AL JUGADOR MISTERIOSO:<"),
        (r">\s*Revealed:\s*<span", ">Revelados: <span"),
        (r">\s*MAGNIFICENT!\s*<", ">¡MAGNÍFICO!<"),
        (r'aria-label="Close modal"', 'aria-label="Cerrar ventana"'),
        (r">\s*THE\s+MYSTERY\s+PLAYER\s+WAS\s*<", ">EL JUGADOR MISTERIOSO ERA<"),
        (r">\s*THE\s+PLAYER\s+WAS\s*<", ">EL JUGADOR ERA<"),
        (r">\s*MATCH\s+COMPLETED\s*<", ">PARTIDO FINALIZADO<"),
        (r">\s*PUZZLE\s+COMPLETE!\s*<", ">¡PUZZLE COMPLETADO!<"),
        (r">\s*CONNECTED!\s*<", ">¡CONECTADO!<"),
        (
            r">\s*Review all 22 starters from this historic clash below\.\s*<",
            ">Revisa los 22 titulares de este partido histórico abajo.<",
        ),
        (
            r">\s*Explore all eligible footballers who played for the anchor club for each nation\.\s*<",
            ">Explora todos los futbolistas válidos que jugaron en el club ancla para cada país.<",
        ),
        (
            r">\s*Explore the complete club chain and all eligible footballers for each step\.\s*<",
            ">Explora la cadena completa de clubes y todos los futbolistas válidos de cada paso.<",
        ),
        (r">\s*TODAY\'S STAR\s*<", ">LA ESTRELLA DE HOY<"),
        (r">\s*Round 1/10\s*<", ">Ronda 1/10<"),
        (r">\s*Who is this teammate\?\s*<", ">¿Quién es este compañero?<"),
        (r">\s*ROUND BREAKDOWN\s*<", ">RESUMEN POR RONDA<"),
        (r">\s*SUMMARY\s*</button>", ">RESUMEN</button>"),
        (r">\s*MYSTERY PLAYER OF THE DAY\s*<", ">JUGADOR MISTERIOSO DEL DÍA<"),
        (
            r'<span class="material-symbols-outlined text-md" aria-hidden="true">share</span>\s*SHARE',
            '<span class="material-symbols-outlined text-md" aria-hidden="true">share</span> COMPARTIR',
        ),
        (r">\s*THIS &amp; THAT\s*<", ">ESTO Y AQUELLO<"),
        (r">\s*THIS & THAT\s*<", ">ESTO Y AQUELLO<"),
        (r">\s*DUAL CRITERIA CHALLENGE\s*<", ">RETO DE DOBLE CRITERIO<"),
        (r">\s*GIVE UP\?\s*<", ">¿RENDIRSE?<"),
        (r">\s*Give Up\s*<", ">Rendirse<"),
        (r'Solved:\s*<span id="found-count">', 'Aciertos: <span id="found-count">'),
        (r">\s*Solved\s*</span>", ">Aciertos</span>"),
        (r">\s*([0-3])/3\s+FOUND\s*<", r">\1/3 ENCONTRADOS<"),
        (r">\s*([0-3])\s+MISSING\s*<", r">\1 FALTAN<"),
        (
            r">\s*Please select a footballer from the dropdown list\.\s*<",
            ">Por favor selecciona un futbolista de la lista desplegable.<",
        ),
    ]

    for seg_idx in range(0, len(body_segments), 2):
        seg = body_segments[seg_idx]
        for orig, rep in global_replacements:
            seg = seg.replace(orig, rep)
        seg = re.sub(r"(?<![A-Za-z0-9_$])Lives:", "Vidas:", seg)
        for pattern, rep in regex_headings:
            seg = re.sub(pattern, rep, seg)
        body_segments[seg_idx] = seg

    # 5. JavaScript Dynamic Logic Replacements (script-only phase)
    js_replacements = [
        # Shared script-level labels & dropdown alerts
        ("`PUZZLE #${puzzleNum} — PAST`", "`PUZZLE #${puzzleNum} — ANTERIOR`"),
        (
            "Please select a footballer from the dropdown list.",
            "Por favor selecciona un futbolista de la lista desplegable.",
        ),
        (
            "Please select a player name from the dropdown.",
            "Por favor selecciona un jugador de la lista desplegable.",
        ),
        (
            "Please select a valid footballer from the list.",
            "Por favor selecciona un futbolista válido de la lista.",
        ),
        (
            "Please select a club from the autocomplete list.",
            "Por favor selecciona un club de la lista desplegable.",
        ),
        (
            "Please select a club from the dropdown.",
            "Por favor selecciona un club de la lista desplegable.",
        ),
        (
            "Please pick a footballer from the dropdown.",
            "Por favor selecciona un futbolista de la lista desplegable.",
        ),
        ('title="Reveal matches together"', 'title="Revelar partidos jugados juntos"'),
        # Catalog network-error fallback strings across all 11 modes
        (
            "'Could not verify player — connection issue. Check your connection and try again.'",
            "'No se pudo verificar el jugador — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'",
        ),
        (
            "'Could not verify club — connection issue. Check your connection and try again.'",
            "'No se pudo verificar el club — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'",
        ),
        # Top Transfers end-game modal copy
        ("'MASTERMIND'", "'¡GENIO TOTAL!'"),
        (
            "'Incredible! You solved the transfer grid flawlessly.'",
            "'¡Increíble! Resolviste la tabla de fichajes sin fallos.'",
        ),
        (
            "`Hard-fought shift! You cleared the board and found ${score} out of ${total} record transfers.`",
            "`¡Gran esfuerzo! Completaste el tablero y acertaste ${score} de ${total} fichajes récord.`",
        ),
        (
            "`You found ${score} out of ${total} record transfers.`",
            "`Acertaste ${score} de ${total} fichajes récord.`",
        ),
        # Top Scorers end-game modal copy
        ("'GOLDEN BOOT'", "'¡BOTA DE ORO!'"),
        (
            "'Incredible! You solved the scorers grid flawlessly.'",
            "'¡Increíble! Resolviste la tabla de goleadores sin fallos.'",
        ),
        (
            "`Full time whistle! You cleared the board and found ${score} out of ${total} top scorers.`",
            "`¡Pitido final! Completaste el tablero y acertaste ${score} de ${total} máximos goleadores.`",
        ),
        (
            "`You found ${score} out of ${total} top scorers.`",
            "`Acertaste ${score} de ${total} máximos goleadores.`",
        ),
        # Shared restore & end-game modal fallbacks (Transfer Destination / Top 10)
        ("'CAREER SOLVED!'", "'¡TRAYECTORIA COMPLETADA!'"),
        ("'CAREER SURVIVED!'", "'¡TRAYECTORIA SUPERADA!'"),
        ("'GAME OVER'", "'FIN DE LA PARTIDA'"),
        (
            "'You have already completed this puzzle.'",
            "'Ya has completado este puzzle.'",
        ),
        (
            "`You already played this puzzle. Final score: ${score} / ${total}.`",
            "`Ya jugaste este puzzle. Puntuación final: ${score} / ${total}.`",
        ),
        # Player Chain runtime feedback & toasts
        ("title: '⭐️ INSTANT WIN! ⭐️'", "title: '⭐️ ¡VICTORIA DIRECTA! ⭐️'"),
        (
            "`You guessed the Player of the Day (${activeGameData.target_player}) directly!`",
            "`¡Adivinaste directamente al Jugador del Día (${activeGameData.target_player})!`",
        ),
        ("title: 'STEP SOLVED!'", "title: '¡PASO SUPERADO!'"),
        (
            "`${matched} meets all active constraints!`",
            "`¡${matched} cumple con todos los criterios activos!`",
        ),
        ("title: 'WRONG GUESS'", "title: 'INTENTO INCORRECTO'"),
        (
            "`${matched} did not play for ${activeClubsStr}. Lost 1 life.`",
            "`${matched} no jugó en ${activeClubsStr}. Pierdes 1 vida.`",
        ),
        (
            '`VAR Overruled: Step ${currStep.step_number} solved with "${matched}"!`',
            '`VAR Corrige: ¡Paso ${currStep.step_number} resuelto con "${matched}"!`',
        ),
        (
            '`VAR Overruled: ${currentStep.nationality} stamp unlocked with "${matched}"!`',
            '`VAR Corrige: ¡Sello de ${currentStep.nationality} desbloqueado con "${matched}"!`',
        ),
        (
            "`Skipped Step ${currStep.step_number}. Next constraint unlocked!`",
            "`Paso ${currStep.step_number} saltado. ¡Siguiente criterio desbloqueado!`",
        ),
        # Top Transfers JS dynamic labels
        (
            "document.getElementById('game-title').textContent    = 'Club Record Signings';",
            "document.getElementById('game-title').textContent = 'Fichajes Récord del Club';",
        ),
        (
            "document.getElementById('target-label').textContent  = 'RECORD SIGNINGS FOR';",
            "document.getElementById('target-label').textContent = 'FICHAJES RÉCORD DE';",
        ),
        (
            "document.getElementById('game-title').textContent    = 'Nationality Transfer Records';",
            "document.getElementById('game-title').textContent = 'Récords de Fichajes por Nacionalidad';",
        ),
        (
            "document.getElementById('target-label').textContent  = 'MOST EXPENSIVE TRANSFERS FOR';",
            "document.getElementById('target-label').textContent = 'LOS FICHAJES MÁS CAROS DE';",
        ),
        (
            "document.getElementById('th-club-header').textContent = 'Transfer';",
            "document.getElementById('th-club-header').textContent = 'Fichaje';",
        ),
        ("title: 'REVEAL PLAYER?'", "title: '¿REVELAR JUGADOR?'"),
        (
            "message: 'Are you sure you want to reveal this player?'",
            "message: '¿Estás seguro de que quieres revelar este jugador?'",
        ),
        ("confirmText: 'REVEAL'", "confirmText: 'REVELAR'"),
        ("cancelText: 'CANCEL'", "cancelText: 'CANCELAR'"),
        ("title: 'CORRECT!'", "title: '¡CORRECTO!'"),
        ("title: 'INCORRECT!'", "title: '¡INCORRECTO!'"),
        ("was already guessed!", "ya fue adivinado!"),
        ("is on the list!", "está en la lista!"),
        ("is not on the list. Lost 1 life.", "no está en la lista. Pierdes 1 vida."),
        # Transfer Destination JS dynamic labels
        (
            "document.getElementById('active-step-label').textContent =\n                    `GUESS CLUB BEFORE ${activeGameData.transfers[i].to_club_name.toUpperCase()}`;",
            "document.getElementById('active-step-label').textContent =\n                    `ADIVINA EL CLUB ANTES DE ${activeGameData.transfers[i].to_club_name.toUpperCase()}`;",
        ),
        (
            "`GUESS CLUB BEFORE ${activeGameData.transfers[i].to_club_name.toUpperCase()}`",
            "`ADIVINA EL CLUB ANTES DE ${activeGameData.transfers[i].to_club_name.toUpperCase()}`",
        ),
        ("<span>Season: ${year}</span>", "<span>Temporada: ${year}</span>"),
        (
            "title: won ? 'CAREER SOLVED!' : (isPartial ? 'CAREER SURVIVED!' : 'GAME OVER')",
            "title: won ? '¡TRAYECTORIA COMPLETADA!' : (isPartial ? '¡TRAYECTORIA SUPERADA!' : 'FIN DE LA PARTIDA')",
        ),
        (
            "'Brilliant! You predicted the complete transfer trajectory.'",
            "'¡Excelente! Has acertado toda la trayectoria de fichajes.'",
        ),
        (
            "`Resilient finish! You navigated the full career timeline, scoring ${score} of ${total} clubs.`",
            "`¡Gran resistencia! Completaste la trayectoria con ${score} de ${total} clubes.`",
        ),
        (
            "'You couldn\\'t predict the entire career path.'",
            "'No pudiste predecir toda la trayectoria deportiva.'",
        ),
        ("is not the previous club. Lost 1 life.", "no es el club anterior. Pierdes 1 vida."),
        ("is correct!", "es correcto!"),
        # Top Scorers JS dynamic labels
        (
            "document.getElementById('game-title').textContent    = 'All-Time Top Goalscorers';",
            "document.getElementById('game-title').textContent = 'Máximos Goleadores Históricos';",
        ),
        (
            "document.getElementById('target-label').textContent  = 'ALL-TIME GOALSCORERS FOR';",
            "document.getElementById('target-label').textContent = 'MÁXIMOS GOLEADORES DE';",
        ),
        (
            "document.getElementById('game-title').textContent    = 'Top Scorers per League & Season';",
            "document.getElementById('game-title').textContent = 'Máximos Goleadores por Liga y Temporada';",
        ),
        (
            "document.getElementById('target-label').textContent  = 'TOP 10 SCORERS IN';",
            "document.getElementById('target-label').textContent = 'TOP 10 GOLEADORES DE';",
        ),
        # Club Connect JS dynamic labels
        (
            "answerLabel.textContent = won ? 'THE MYSTERY CLUB' : 'THE MYSTERY CLUB WAS';",
            "answerLabel.textContent = won ? 'EL CLUB MISTERIOSO' : 'EL CLUB MISTERIOSO ERA';",
        ),
        (
            "title:           won ? 'CONNECTED!' : 'GAME OVER',",
            "title: won ? '¡CONECTADO!' : 'FIN DE LA PARTIDA',",
        ),
        ("title:     'WRONG CLUB!',", "title: '¡CLUB INCORRECTO!',"),
        (
            "`Not ${guessedName}. Here's another player hint.`",
            "`No es el ${guessedName}. Aquí tienes otra pista.`",
        ),
        (
            "`Unbelievable! You spotted ${activeGameData.club} from just one player!`",
            "`¡Increíble! ¡Descubriste al ${activeGameData.club} con un solo jugador!`",
        ),
        (
            "`Clutch! You connected all players to ${activeGameData.club} on the final reveal!`",
            "`¡En el último momento! Conectaste a todos los jugadores con el ${activeGameData.club} en la última pista.`",
        ),
        (
            "`Brilliant! You connected all players to ${activeGameData.club} after ${score} reveals!`",
            "`¡Excelente! Conectaste a todos los jugadores con el ${activeGameData.club} tras ${score} pistas.`",
        ),
        (
            "`Today's mystery club was ${activeGameData.club}. Better luck tomorrow!`",
            "`El club misterioso de hoy era el ${activeGameData.club}. ¡Mejor suerte mañana!`",
        ),
        (
            "score === 1 ? '1 card' : `${score} cards`",
            "score === 1 ? '1 pista' : `${score} pistas`",
        ),
        # Player Chain JS dynamic labels & step progression
        (
            "`STEP ${i + 1} — NAME ANY PLAYER WHO PLAYED FOR:`",
            "`PASO ${i + 1} — NOMBRA A UN JUGADOR QUE HAYA JUGADO EN:`",
        ),
        (
            "STEP 1 — NAME ANY PLAYER WHO PLAYED FOR:",
            "PASO 1 — NOMBRA A UN JUGADOR QUE HAYA JUGADO EN:",
        ),
        (
            '<span>Nationality: <strong id="revealed-target-nat"',
            '<span>Nacionalidad: <strong id="revealed-target-nat"',
        ),
        (
            '<span>Position: <strong id="revealed-target-pos"',
            '<span>Posición: <strong id="revealed-target-pos"',
        ),
        ("CURRENT STEP ${step.step_number}", "PASO ACTUAL ${step.step_number}"),
        (
            '<span class="text-[10px] sm:text-[11px] font-mono text-accent font-bold px-2 py-1 bg-accent/10 rounded-md border border-accent/20">ACTIVE</span>',
            '<span class="text-[10px] sm:text-[11px] font-mono text-accent font-bold px-2 py-1 bg-accent/10 rounded-md border border-accent/20">ACTIVO</span>',
        ),
        (
            "<span>Must have played for all ${step.active_clubs.length} clubs / teams:</span>",
            "<span>Debe haber jugado en los ${step.active_clubs.length} clubes / selecciones:</span>",
        ),
        (
            "<span>Must have played for all ${step.active_clubs.length} clubs:</span>",
            "<span>Debe haber jugado en los ${step.active_clubs.length} clubes:</span>",
        ),
        ("badgeText   = 'SOLVED';", "badgeText = 'COMPLETADO';"),
        ("badgeText   = 'INSTANT WIN ⭐️';", "badgeText = 'VICTORIA DIRECTA ⭐️';"),
        ("badgeText   = 'SKIPPED';", "badgeText = 'SALTADO';"),
        ("Step ${step.step_number}: + ${step.club}", "Paso ${step.step_number}: + ${step.club}"),
        ("Step ${step.step_number} — Locked", "Paso ${step.step_number} — Bloqueado"),
        (
            "Complete Step ${step.step_number - 1} to reveal next constraint",
            "Completa el Paso ${step.step_number - 1} para desbloquear la siguiente pista",
        ),
        (
            '<span class="text-[10px] font-mono uppercase text-on-surface-variant mr-1">Clubs:</span>',
            '<span class="text-[10px] font-mono uppercase text-on-surface-variant mr-1">Clubes:</span>',
        ),
        (
            'Your pick: <strong class="font-bold">${rec.guessed}</strong>',
            'Tu elección: <strong class="font-bold">${rec.guessed}</strong>',
        ),
        (
            '<span class="text-xs font-mono px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/25">Skipped</span>',
            '<span class="text-xs font-mono px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/25">Saltado</span>',
        ),
        ("STEP ${step.step_number} · ${step.club}", "PASO ${step.step_number} · ${step.club}"),
        (
            'Played for: <span class="text-accent">${constraintsStr}</span>',
            'Jugó en: <span class="text-accent">${constraintsStr}</span>',
        ),
        (
            '<span class="font-medium">Show all ${validList.length} valid footballers</span>',
            '<span class="font-medium">Mostrar los ${validList.length} futbolistas válidos</span>',
        ),
        (
            "title: didInstantWin ? 'INSTANT WIN!' : (result.won ? 'CHAIN COMPLETED!' : (isPartial ? 'CHAIN SURVIVED!' : 'GAME OVER'))",
            "title: didInstantWin ? '¡VICTORIA DIRECTA!' : (result.won ? '¡CADENA COMPLETADA!' : (isPartial ? '¡CADENA SUPERADA!' : 'FIN DE LA PARTIDA'))",
        ),
        ("let modalTitle = 'CHAIN COMPLETED!';", "let modalTitle = '¡CADENA COMPLETADA!';"),
        ("modalTitle = 'INSTANT WIN!';", "modalTitle = '¡VICTORIA DIRECTA!';"),
        ("modalTitle = 'CHAIN SURVIVED!';", "modalTitle = '¡CADENA SUPERADA!';"),
        ("modalTitle = 'GAME OVER';", "modalTitle = 'FIN DE LA PARTIDA';"),
        (
            "`Incredible football IQ! You identified ${activeGameData.target_player} directly and cracked the chain.`",
            "`¡Increíble IQ futbolístico! Identificaste a ${activeGameData.target_player} directamente y completaste la cadena.`",
        ),
        (
            "`Masterclass! You connected every club in the chain to reveal ${activeGameData.target_player}.`",
            "`¡Magistral! Conectaste todos los clubes de la cadena para descubrir a ${activeGameData.target_player}.`",
        ),
        (
            "`You navigated the teammate chain to ${activeGameData.target_player}! Solved ${result.score} of ${activeGameData.total_steps} links.`",
            "`¡Superaste la cadena de compañeros hasta ${activeGameData.target_player}! Acertaste ${result.score} de ${activeGameData.total_steps} enlaces.`",
        ),
        (
            "`You navigated the teammate chain to ${activeGameData.target_player}! Solved ${finalScore} of ${totalSteps} links.`",
            "`¡Superaste la cadena de compañeros hasta ${activeGameData.target_player}! Acertaste ${finalScore} de ${totalSteps} enlaces.`",
        ),
        (
            "`Tough luck! Today's mystery player was ${activeGameData.target_player}. Review the full chain below!`",
            "`¡Mala suerte! El jugador misterioso de hoy era ${activeGameData.target_player}. ¡Revisa la cadena completa abajo!`",
        ),
        (
            "`STEP ${currStep.step_number} CRITERIA — NAME ANY PLAYER WHO PLAYED FOR:`",
            "`CRITERIO PASO ${currStep.step_number} — NOMBRA A UN JUGADOR QUE HAYA JUGADO EN:`",
        ),
        # Passport FC JS dynamic labels
        ("Collect all 4 nationality stamps for", "¡Consigue los 4 sellos de nacionalidad de"),
        ("Position: Forward", "Posición: Delantero"),
        ("Position: Midfield", "Posición: Centrocampista"),
        ("Position: Defender", "Posición: Defensa"),
        ("Position: Goalkeeper", "Posición: Portero"),
        ("STAMP #${idx + 1}", "SELLO #${idx + 1}"),
        ("Stamp #${idx + 1}", "Sello #${idx + 1}"),
        ("'The Unicorn Stamp'", "'El Sello Unicornio'"),
        ('"The Unicorn Stamp"', '"El Sello Unicornio"'),
        (">LOCKED</span>", ">BLOQUEADO</span>"),
        (
            "Complete Stamp #${idx} to reveal destination",
            "Completa el Sello #${idx} para revelar el destino",
        ),
        (
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span> Locked</span>',
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">lock</span> Bloqueado</span>',
        ),
        ("Only 1 Qualifying Unicorn!", "¡Solo 1 Unicornio Elegible!"),
        ("${poolCount} Qualifying Players", "${poolCount} Futbolistas Elegibles"),
        (
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">cancel</span> Skipped</span>',
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">cancel</span> Saltado</span>',
        ),
        (
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">check_circle</span> Solved</span>',
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">check_circle</span> Completado</span>',
        ),
        (
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">sync</span> In Progress</span>',
            '<span class="material-symbols-outlined text-sm" aria-hidden="true">sync</span> En Curso</span>',
        ),
        (
            'Your answer: <strong class="text-white font-bold">${rec.guessed}</strong>',
            'Tu respuesta: <strong class="text-white font-bold">${rec.guessed}</strong>',
        ),
        ("${poolCount} total qualifying", "${poolCount} total elegibles"),
        ('Valid: <strong class="text-white">', 'Válidos: <strong class="text-white">'),
        # Played With JS dynamic labels & strings
        ("'CLUE 1 · 20TH MOST FREQUENT 🔥'", "'PISTA 1 · 20º MÁS FRECUENTE 🔥'"),
        ("'CLUE 2 · 10TH MOST FREQUENT 🧠'", "'PISTA 2 · 10º MÁS FRECUENTE 🧠'"),
        ("'CLUE 3 · 5TH MOST FREQUENT ⚡'", "'PISTA 3 · 5º MÁS FRECUENTE ⚡'"),
        ("'CLUE 4 · 2ND MOST FREQUENT 🎯'", "'PISTA 4 · 2º MÁS FRECUENTE 🎯'"),
        ("'CLUE 5 · #1 MOST FREQUENT 🎁'", "'PISTA 5 · #1 MÁS FRECUENTE 🎁'"),
        ("('CLUE ' + (idx + 1))", "('PISTA ' + (idx + 1))"),
        ("Reveals after incorrect guess or skip", "Se desbloquea tras un fallo o al saltar"),
        (
            '<span class="text-[9px] font-mono text-accent uppercase font-bold tracking-tight">Matches</span>',
            '<span class="text-[9px] font-mono text-accent uppercase font-bold tracking-tight">Partidos</span>',
        ),
        ("<span>Reveal Matches</span>", "<span>Revelar Partidos</span>"),
        ("title: 'SKIP CLUE?'", "title: '¿SALTAR PISTA?'"),
        (
            "`Are you sure you want to reveal Clue ${nextClue + 1} without submitting a guess?`",
            "`¿Estás seguro de que quieres revelar la Pista ${nextClue + 1} sin enviar un intento?`",
        ),
        ("confirmText: 'SKIP CLUE'", "confirmText: 'SALTAR PISTA'"),
        ("cancelText: 'KEEP GUESSING'", "cancelText: 'SEGUIR JUGANDO'"),
        ("title: 'GIVE UP?'", "title: '¿RENDIRSE?'"),
        (
            "'Are you sure you want to give up? The mystery player will be revealed.'",
            "'¿Estás seguro de que quieres rendirte? Se revelará el jugador misterioso.'",
        ),
        ("confirmText: 'GIVE UP'", "confirmText: 'RENDIRSE'"),
        ("cancelText: 'KEEP PLAYING'", "cancelText: 'SEGUIR JUGANDO'"),
        ("title: 'BRILLIANT!'", "title: '¡MAGNÍFICO!'"),
        (
            "`${playerName} is today's mystery player!`",
            "`¡${playerName} es el jugador misterioso de hoy!`",
        ),
        ("title: 'INCORRECT GUESS'", "title: '¡INTENTO INCORRECTO!'"),
        (
            "`${playerName} is not the mystery player of the day!`",
            "`¡${playerName} no es el jugador misterioso de hoy!`",
        ),
        (
            "title: won ? 'MAGNIFICENT!' : 'GAME OVER'",
            "title: won ? '¡MAGNÍFICO!' : 'FIN DE LA PARTIDA'",
        ),
        # This & That Spanish labels & strings
        ("`THIS & THAT #${puzzleNum} ⚽", "`ESTO Y AQUELLO #${puzzleNum} ⚽"),
        ("DUAL CRITERIA CHALLENGE", "DESAFÍO DE DOBLE CRITERIO"),
        ("STATEMENT A (THIS)", "CONDICIÓN A (ESTO)"),
        ("STATEMENT B (THAT)", "CONDICIÓN B (AQUELLO)"),
        (
            'Name all players matching <strong class="text-white">BOTH</strong> statements:',
            'Nombra a todos los jugadores que cumplen <strong class="text-white">AMBAS</strong> condiciones:',
        ),
        ("ENTER A QUALIFYING FOOTBALLER:", "INTRODUCE UN FUTBOLISTA ELEGIBLE:"),
        ("Type player name...", "Escribe el nombre del jugador..."),
        (
            "Please pick a footballer from the dropdown list.",
            "Por favor elige un futbolista de la lista desplegable.",
        ),
        ("The Solution Board", "El Panel de Respuestas"),
        ("Find all matching players", "Encuentra a todos los jugadores"),
        ("Locked Player", "Jugador Bloqueado"),
        ("What is This & That?", "¿Qué es Esto y Aquello?"),
        ("Full Board Revealed", "Panel Completo Revelado"),
        (
            "Review all matching players and their verified career credentials above.",
            "Revisa todos los jugadores elegibles y sus registros de carrera verificados arriba.",
        ),
        ("VIEW RESULTS &amp; SHARE", "VER RESULTADOS Y COMPARTIR"),
        ("GIVE UP?", "¿RENDIRSE?"),
        (
            "Are you sure you want to surrender? All remaining answers will be revealed and your streak will end.",
            "¿Estás seguro de que deseas rendirte? Se revelarán todas las respuestas restantes y perderás tu racha.",
        ),
        ("Surrender", "Rendirse"),
        ("Give Up", "Rendirse"),
        (
            "title: isWon ? 'MAGNIFICENT!' : 'GAME OVER'",
            "title: isWon ? '¡MAGNÍFICO!' : 'FIN DE LA PARTIDA'",
        ),
        (
            "`You deduced ${pName} in ${cluesNeeded} clue(s)!`",
            "`¡Dedujiste a ${pName} en ${cluesNeeded} pista(s)!`",
        ),
        (
            "`The mystery player was ${pName}. Better luck tomorrow!`",
            "`El jugador misterioso era ${pName}. ¡Mejor suerte mañana!`",
        ),
        ("`You deduced ${pName}!`", "`¡Dedujiste a ${pName}!`"),
        ("`The mystery player was ${pName}.`", "`El jugador misterioso era ${pName}.`"),
        (
            "`💡 ${step.teammate_name} played ${step.appearances_together} matches together!`",
            "`💡 ¡${step.teammate_name} jugó ${step.appearances_together} partidos juntos!`",
        ),
        ("`You already guessed ${playerName}!`", "`¡Ya habías intentado con ${playerName}!`"),
        ("`Clue ${nextClue + 1} revealed!`", "`¡Pista ${nextClue + 1} revelada!`"),
        (
            "'All 5 teammate clues are already revealed!'",
            "'¡Las 5 pistas de compañeros ya están reveladas!'",
        ),
        ("'+1 Life restored!'", "'¡+1 Vida restaurada!'"),
        ("'You already guessed this player!'", "'¡Ya habías intentado con este jugador!'"),
        (
            "'Player not recognized. Please pick from the dropdown.'",
            "'Jugador no reconocido. Por favor elige de la lista desplegable.'",
        ),
        ("Peak: €", "Pico: €"),
        (
            "`PLAYED WITH #${puzzleNum} ⚽\\n${grid} (${won ? score + '/5' : 'X/5'})\\nLives: ${hearts}\\nhttps://playmaker.best/games/played_with.html`",
            "`JUGÓ CON #${puzzleNum} ⚽\\n${grid} (${won ? score + '/5' : 'X/5'})\\nVidas: ${hearts}\\nhttps://playmaker.best/es/games/played_with.html`",
        ),
        (
            "`PLAYED WITH #${puzzleNum} ⚽\\n${grid} (${won ? score + '/5' : 'X/5'})\\nVidas: ${hearts}\\nhttps://playmaker.best/games/played_with.html`",
            "`JUGÓ CON #${puzzleNum} ⚽\\n${grid} (${won ? score + '/5' : 'X/5'})\\nVidas: ${hearts}\\nhttps://playmaker.best/es/games/played_with.html`",
        ),
        # Remaining FootyUI.confirm() dialogs across Spanish games
        (
            "'Are you sure you want to give up and reveal all answers?'",
            "'¿Estás seguro de que quieres rendirte y revelar todas las respuestas?'",
        ),
        (
            "'Are you sure you want to give up and reveal the full career path?'",
            "'¿Estás seguro de que quieres rendirte y revelar toda la trayectoria?'",
        ),
        ("title: 'REVEAL STEP?'", "title: '¿REVELAR PASO?'"),
        (
            "'Are you sure you want to reveal the previous club for this step? It will count as unsolved/incorrect.'",
            "'¿Estás seguro de que quieres revelar el club anterior de este paso? Contará como fallo.'",
        ),
        (
            "'Are you sure you want to give up and reveal the answer?'",
            "'¿Estás seguro de que quieres rendirte y revelar la respuesta?'",
        ),
        ("cancelText:  'KEEP PLAYING'", "cancelText:  'SEGUIR JUGANDO'"),
        (
            "'Are you sure you want to give up? The mystery player and full chain will be revealed.'",
            "'¿Estás seguro de que quieres rendirte? Se revelará el jugador misterioso y la cadena completa.'",
        ),
        (
            "'Are you sure you want to give up? The full ladder answers will be revealed.'",
            "'¿Estás seguro de que quieres rendirte? Se revelarán todas las respuestas del pasaporte.'",
        ),
        ("title: 'SKIP THIS STAMP?'", "title: '¿SALTAR ESTE SELLO?'"),
        (
            "'Skip this nationality stamp and proceed to the next country?'",
            "'¿Saltar este sello de nacionalidad y pasar al siguiente país?'",
        ),
        ("confirmText: 'SKIP STAMP'", "confirmText: 'SALTAR SELLO'"),
        ("cancelText: 'KEEP TRYING'", "cancelText: 'SEGUIR INTENTANDO'"),
        # Hardcoded English share URLs in Spanish games
        (
            "`🔗 https://playmaker.best/games/anyone_but.html`",
            "`🔗 https://playmaker.best/es/games/anyone_but.html`",
        ),
        (
            "`PASSPORT FC #${puzzleNum} ✈️\\nAnchor: ${activeGameData.club}\\n${grid}\\nScore: ${score}/${total} • ${hearts}\\nhttps://playmaker.best/games/passport_fc.html`",
            "`PASAPORTE FC #${puzzleNum} ✈️\\nClub: ${activeGameData.club}\\n${grid}\\nPuntuación: ${score}/${total} • ${hearts}\\nhttps://playmaker.best/es/games/passport_fc.html`",
        ),
        (
            "url: 'https://playmaker.best/games/player_chain.html'",
            "url: 'https://playmaker.best/es/games/player_chain.html'",
        ),
        # Lin'em Up JS fallback labels (runtime uses FootyI18n.t)
        ("'LINEUPS COMPLETED!'", "'¡LÍNEAS COMPLETAS!'"),
        ("'SOLID EFFORT!'", "'¡BUEN INTENTO!'"),
        ("'MATCH COMPLETED'", "'PARTIDO FINALIZADO'"),
    ]

    for seg_idx in range(1, len(body_segments), 2):
        seg = body_segments[seg_idx]
        for orig, rep in js_replacements:
            seg = seg.replace(orig, rep)
        body_segments[seg_idx] = seg

    es_html = "".join(body_segments)

    # 6. Game Specific Titles, Descriptions & SEO Meta Tags
    game_titles = {
        "top_transfers": ("TOP TRANSFERS", "TOP FICHAJES"),
        "transfer_destination": ("TRANSFER DESTINATION", "DESTINO DE FICHAJE"),
        "top_scorers": ("TOP SCORERS", "MÁXIMOS GOLEADORES"),
        "club_connect": ("CLUB CONNECT", "CONEXIÓN DE CLUBES"),
        "player_chain": ("PLAYER CHAIN", "CADENA DE JUGADORES"),
        "passport_fc": ("PASSPORT FC", "PASAPORTE FC"),
        "played_with": ("PLAYED WITH", "JUGÓ CON"),
        "this_and_that": ("THIS & THAT", "ESTO Y AQUELLO"),
        "anyone_but": ("ANYONE BUT", "CUALQUIERA MENOS"),
        "linem_up": ("LIN'EM UP", "ONCE INICIAL"),
        "teammates": ("TEAMMATES", "COMPAÑEROS"),
    }
    if game_id in game_titles:
        en_t, es_t = game_titles[game_id]
        es_html = re.sub(rf">\s*{re.escape(en_t)}\s*<", f">{es_t}<", es_html)

    game_intent_subtitles = {
        "top_transfers": (
            "Daily Football &amp; Soccer Transfer Quiz",
            "Quiz Diario de Fichajes de Fútbol",
        ),
        "transfer_destination": (
            "Daily Football &amp; Soccer Career Path Quiz",
            "Quiz Diario de Trayectorias de Fútbol",
        ),
        "top_scorers": (
            "Daily Football &amp; Soccer Top Scorers Quiz",
            "Quiz Diario de Máximos Goleadores de Fútbol",
        ),
        "club_connect": (
            "Daily Guess the Football &amp; Soccer Club Quiz",
            "Quiz Diario: Adivina el Club de Fútbol",
        ),
        "player_chain": (
            "Daily Football &amp; Soccer Wordle Career Chain",
            "Wordle Diario de Fútbol por Clubes",
        ),
        "played_with": (
            "Daily Guess the Footballer &amp; Soccer Teammates Quiz",
            "Adivina el Futbolista por Compañeros",
        ),
        "passport_fc": (
            "Daily Football &amp; Soccer Nationality Quiz",
            "Quiz Diario de Nacionalidades de Fútbol",
        ),
        "this_and_that": (
            "Daily Football &amp; Soccer Trivia Grid Quiz",
            "Quiz Diario de Intersección de Fútbol",
        ),
        "anyone_but": (
            "Daily Inverse Football &amp; Soccer Trivia Quiz",
            "Trivia Inversa Diaria de Fútbol",
        ),
        "linem_up": (
            "Daily Missing 11 Football &amp; Soccer Lineup Quiz",
            "Quiz Diario de Alineaciones Históricas de Fútbol",
        ),
        "teammates": (
            "Daily Football &amp; Soccer Teammate Portrait Quiz",
            "Quiz Diario de Retratos de Compañeros de Fútbol",
        ),
    }
    if game_id in game_intent_subtitles:
        en_sub, es_sub = game_intent_subtitles[game_id]
        es_html = es_html.replace(en_sub, es_sub)

    game_h1_modifiers = {
        "top_transfers": ("· Daily Football Transfer Quiz", "· Quiz de Fichajes de Fútbol"),
        "transfer_destination": ("· Football Career Path Quiz", "· Trayectorias de Fútbol"),
        "top_scorers": ("· Daily Football Top Scorers Quiz", "· Quiz de Goleadores de Fútbol"),
        "club_connect": ("· Daily Football Club Quiz", "· Clubes de Fútbol"),
        "player_chain": ("· Daily Football Career Trivia", "· Trivia de Fútbol"),
        "played_with": ("· Daily Football Teammates Quiz", "· Quiz de Compañeros de Fútbol"),
        "passport_fc": ("· Daily Football Nationality Quiz", "· Nacionalidades de Fútbol"),
        "this_and_that": ("· Daily Football Trivia Grid", "· Trivia Cruzada de Fútbol"),
        "anyone_but": ("· Daily Inverse Football Trivia", "· Trivia Inversa de Fútbol"),
        "linem_up": ("· Missing XI Football Quiz", "· Quiz de Alineaciones de Fútbol"),
        "teammates": ("· Daily Football Teammates Quiz", "· Quiz de Compañeros de Fútbol"),
    }
    if game_id in game_h1_modifiers:
        en_mod, es_mod = game_h1_modifiers[game_id]
        es_html = es_html.replace(en_mod, es_mod)

    game_descriptions = {
        "this_and_that": (
            "Name all footballers who match BOTH statements simultaneously! Every correct guess reveals verified career records. Solve the full board before running out of lives.",
            "¡Nombra a todos los futbolistas que cumplen AMBAS condiciones simultáneamente! Cada acierto revela registros oficiales de su carrera. ¡Completa el panel antes de quedarte sin vidas!",
        ),
        "top_transfers": (
            'Fill the transfers table below for the given club or nationality. Use the search bar to guess players. Only players from the search dropdown can be guessed. Use the hints (<span class="material-symbols-outlined text-xs inline-block align-middle text-accent" aria-hidden="true">lightbulb</span>) or reveal individual players if you are stuck!',
            'Completa la tabla de fichajes para el club o nacionalidad indicada. Usa el buscador para adivinar los jugadores. Solo los jugadores de la lista desplegable son válidos. ¡Usa las pistas (<span class="material-symbols-outlined text-xs inline-block align-middle text-accent" aria-hidden="true">lightbulb</span>) o revela jugadores si te quedas atascado!',
        ),
        "transfer_destination": (
            "Guess each previous club in the player's career, starting from their most recent destination back to where it all began!",
            "¡Adivina cada club anterior en la carrera del jugador, empezando desde su destino más reciente hasta sus inicios!",
        ),
        "top_scorers": (
            'Fill the scorers table below for the given league and season. Use the search bar to guess players. Only players from the search dropdown can be guessed. Use the hints (<span class="material-symbols-outlined text-xs inline-block align-middle text-accent" aria-hidden="true">lightbulb</span>) or reveal individual players if you are stuck!',
            'Completa la tabla de goleadores para la liga o competición indicada. Usa el buscador para adivinar los jugadores. Solo los jugadores de la lista desplegable son válidos. ¡Usa las pistas (<span class="material-symbols-outlined text-xs inline-block align-middle text-accent" aria-hidden="true">lightbulb</span>) o revela jugadores si te quedas atascado!',
        ),
        "club_connect": (
            "Players are revealed one by one — cheapest signing first. Guess the mystery club after each reveal. Wrong answer = next player unlocks &amp; 1 life lost.",
            "Los jugadores se revelan uno a uno, del fichaje más barato al más caro. Adivina el club misterioso tras cada pista. Fallo = se desbloquea el siguiente jugador y pierdes 1 vida.",
        ),
        "player_chain": (
            "Guess the mystery Player of the Day by identifying footballers across an expanding chain of career clubs.",
            "Adivina al Jugador Misterioso del Día identificando futbolistas a lo largo de una cadena de clubes.",
        ),
        "passport_fc": (
            "Name qualifying footballers across 4 progressive nationality tiers to fill today's club passport — from major talent pools down to rare 1-player unicorns.",
            "Nombra futbolistas elegibles en 4 niveles progresivos de nacionalidad para completar el pasaporte del club de hoy — desde grandes potencias hasta unicornios de un solo jugador.",
        ),
        "played_with": (
            "5 teammates revealed: 20th, 10th, 5th, 2nd, and #1 most appearances together. Deduce the mystery star!",
            "5 compañeros revelados: 20º, 10º, 5º, 2º y #1 con más partidos juntos. ¡Deduce la estrella misteriosa!",
        ),
        "anyone_but": (
            'Name players who satisfy the 3 criteria tables below. You can guess <strong class="text-white">ANYONE</strong> — except today\'s excluded star!',
            'Nombra futbolistas que cumplan con las 3 tablas de criterios de abajo. ¡Puedes elegir a <strong class="text-white">CUALQUIERA</strong> — excepto a la estrella excluida de hoy!',
        ),
        "teammates": (
            "Name 10 Teammates of Today's Star",
            "Nombra 10 Compañeros de la Estrella de Hoy",
        ),
    }
    if game_id in game_descriptions:
        en_d, es_d = game_descriptions[game_id]
        es_html = es_html.replace(en_d, es_d)

    if game_id == "teammates":
        es_html = es_html.replace("What is Teammates?", "¿Qué es Compañeros?")
        es_html = es_html.replace(
            "Teammates is a daily 10-round football and soccer portrait challenge by Playmaker. Each day spotlights one elite star from Europe's top five leagues and 10 of their verified career teammates, sorted in descending order of peak market value from Round 1 (easiest) to Round 10 (hardest). Examine each Transfermarkt portrait, type the player's name using fast autocomplete, or skip when stumped. Need a clue? Reveal the shared club or clubs where both footballers appeared together, along with their co-appearance count and playing position. Whether you follow Premier League, LaLiga, Bundesliga, Serie A, or Ligue 1, Teammates tests your memory of iconic dressing rooms and unexpected squad links across modern football history. Complete all 10 rounds to view your full round-by-round breakdown and share your emoji grid.",
            "Compañeros es un reto diario de 10 rondas de retratos de fútbol y soccer de Playmaker. Cada día destaca a una estrella de las cinco grandes ligas de Europa y a 10 compañeros verificados de su carrera, ordenados de mayor a menor valor de mercado máximo desde la Ronda 1 (más fácil) hasta la Ronda 10 (más difícil). Examina cada retrato de Transfermarkt, escribe el nombre del futbolista con el autocompletado rápido o salta la ronda si te atascas. ¿Necesitas una pista? Revela el club o clubes compartidos donde jugaron juntos, además de sus partidos juntos y posición. Ya sigas la Premier League, LaLiga, Bundesliga, Serie A o Ligue 1, Compañeros pone a prueba tu memoria sobre vestuarios icónicos. Completa las 10 rondas para ver el desglose y compartir tu cuadrícula.",
        )
        es_html = es_html.replace(
            "<strong>Data Source:</strong> Verified Transfermarkt player portraits, valuations, and co-appearance records (updated June 2026).",
            "<strong>Fuente de Datos:</strong> Retratos, valoraciones y registros de partidos juntos verificados en Transfermarkt (actualizado en junio de 2026).",
        )
        es_html = es_html.replace(
            "<strong>Daily Reset:</strong> A new puzzle unlocks every day at 00:00 UTC with 7 days of archive challenges.",
            "<strong>Reinicio Diario:</strong> Un nuevo puzzle se desbloquea cada día a las 00:00 UTC con 7 días de archivo jugable.",
        )

    # Localize Anyone But table criteria labels in compiled JSON data
    if game_id == "anyone_but":

        def _rep_label(match):
            return f'"label": "{localize_anyone_but_label_es(match.group(1))}"'

        es_html = re.sub(r'"label":\s*"([^"]+)"', _rep_label, es_html)

    # 7. Inject Spanish game note and language setter in JS data
    safe_note_es = game_cfg.get("note_es", "").replace("\\", "\\\\").replace('"', '\\"')
    if safe_note_es:
        es_html = re.sub(
            r'const GAME_NOTE = ".*";', f'const GAME_NOTE = "{safe_note_es}";', es_html
        )

    es_html = es_html.replace(
        "const MAX_BACK_DAYS",
        "if (typeof FootyI18n !== 'undefined') FootyI18n.setLang('es');\n        const MAX_BACK_DAYS",
    )

    # 8. Inject canonical Spanish <article>, visible How-To/FAQ, and static sibling links in <body>
    es_html = build_geo_surfaces.inject_game_geo_blocks(
        es_html, game_cfg, lang="es", seo_metadata=load_seo_metadata()
    )
    resolved_games = all_games if all_games is not None else load_all_games()
    es_html = build_geo_surfaces.inject_game_static_links(
        es_html, resolved_games, game_id, lang="es"
    )

    return head_html + es_html


def load_schedule_ledger(ledger_path=LEDGER_FILE):
    """Loads pre-computed contextual puzzle schedule ledger if present."""
    if os.path.exists(ledger_path):
        try:
            with open(ledger_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            print(
                f"⚠️ Warning: Could not read schedule ledger ({e}). Falling back to linear modulo."
            )
    return {}


_CACHED_PROCESSED_CLUBS = None
_CACHED_PROCESSED_PLAYERS = None


def get_processed_all_clubs():
    global _CACHED_PROCESSED_CLUBS
    if _CACHED_PROCESSED_CLUBS is not None:
        return _CACHED_PROCESSED_CLUBS
    if not os.path.exists("all_clubs.json"):
        print("  WARNING: all_clubs.json not found.")
        _CACHED_PROCESSED_CLUBS = "[]"
        return _CACHED_PROCESSED_CLUBS
    try:
        with open("all_clubs.json", "r", encoding="utf-8") as f:
            raw_clubs = json.load(f)
        alias_cfg = load_aliases_config()
        filtered = filter_and_canonicalize_clubs(raw_clubs, alias_cfg, as_objects=True)
        _CACHED_PROCESSED_CLUBS = json.dumps(filtered, ensure_ascii=False)
    except Exception as e:
        print(f"  WARNING: Error processing all_clubs.json: {e}")
        _CACHED_PROCESSED_CLUBS = "[]"
    return _CACHED_PROCESSED_CLUBS


def get_processed_all_players():
    global _CACHED_PROCESSED_PLAYERS
    if _CACHED_PROCESSED_PLAYERS is not None:
        return _CACHED_PROCESSED_PLAYERS
    if not os.path.exists("all_players.json"):
        print("  WARNING: all_players.json not found.")
        _CACHED_PROCESSED_PLAYERS = "[]"
        return _CACHED_PROCESSED_PLAYERS
    try:
        with open("all_players.json", "r", encoding="utf-8") as f:
            raw_players = json.load(f)
        alias_cfg = load_aliases_config()
        filtered = filter_and_canonicalize_players(raw_players, alias_cfg)
        filtered.sort(
            key=lambda p: (
                (
                    -float(p.get("MarketValue") or p.get("market_value") or 0),
                    str(p.get("Name") or p.get("name") or p.get("player_name") or "").lower(),
                    str(p.get("Name") or p.get("name") or p.get("player_name") or ""),
                )
                if isinstance(p, dict)
                else (0.0, str(p).lower(), str(p))
            )
        )
        _CACHED_PROCESSED_PLAYERS = json.dumps(filtered, ensure_ascii=False)
    except Exception as e:
        print(f"  WARNING: Error processing all_players.json: {e}")
        _CACHED_PROCESSED_PLAYERS = "[]"
    return _CACHED_PROCESSED_PLAYERS


def normalize_catalog_str(value):
    """Mirrors FootyUI.normalizeStr in games/footy-ui.js for exact shard/query parity."""
    if not value:
        return ""
    s = normalize_search_text(value)
    s = re.sub(r"\s*\(\s*all\s*\)$", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\s+all$", "", s, flags=re.IGNORECASE)
    return s.strip()


def _bucket_prefix(prefix):
    """Maps 2-char [a-z]{2} prefixes directly and buckets numeric/mixed prefixes into _other."""
    return prefix if re.fullmatch(r"[a-z]{2}", prefix) else "_other"


def _extract_catalog_tokens(texts):
    """Returns all normalized alphanumeric word and collapsed tokens (len >= 2) for a list of strings."""
    tokens = set()
    for text in texts:
        norm = normalize_catalog_str(text)
        if not norm:
            continue
        for word in norm.split():
            clean_word = re.sub(r"[^a-z0-9]", "", word)
            if len(clean_word) >= 2:
                tokens.add(clean_word)
        collapsed = re.sub(r"[^a-z0-9]", "", norm)
        if len(collapsed) >= 2:
            tokens.add(collapsed)
    return tokens


def _extract_terminal_short_tokens(texts):
    """Returns (short2, short3) sets of exact 2- or 3-letter tokens that end a name/alias query."""
    short2 = set()
    short3 = set()
    for text in texts:
        norm = normalize_catalog_str(text)
        if not norm:
            continue
        raw_words = norm.split()
        first_idx = -1
        first_tok = None
        for idx, word in enumerate(raw_words):
            clean_word = re.sub(r"[^a-z0-9]", "", word)
            if len(clean_word) >= 2:
                first_idx = idx
                first_tok = clean_word
                break
        if first_tok is None:
            collapsed = re.sub(r"[^a-z0-9]", "", norm)
            if len(collapsed) >= 2:
                first_tok = collapsed
                first_idx = len(raw_words) - 1
        if first_tok is not None and first_idx == len(raw_words) - 1:
            if len(first_tok) == 2 and re.fullmatch(r"[a-z]{2}", first_tok):
                short2.add(first_tok)
            elif len(first_tok) == 3 and re.fullmatch(r"[a-z]{3}", first_tok):
                short3.add(first_tok)
    return short2, short3


def resolve_catalog_shard_prefix(query, manifest=None):
    """Mirrors FootyCatalog.getShardPrefix(query, manifest) in games/footy-ui.js."""
    norm = normalize_catalog_str(query)
    if not norm:
        return None
    raw_words = norm.split()
    tok = None
    tok_idx = -1
    for idx, word in enumerate(raw_words):
        clean_word = re.sub(r"[^a-z0-9]", "", word)
        if len(clean_word) >= 2:
            tok = clean_word
            tok_idx = idx
            break
    if tok is None:
        collapsed = re.sub(r"[^a-z0-9]", "", norm)
        if len(collapsed) >= 2:
            tok = collapsed
            tok_idx = len(raw_words) - 1
    if tok is None:
        return None
    p2 = tok[:2]
    if not re.fullmatch(r"[a-z]{2}", p2):
        return "_other"
    split2 = set(manifest.get("split2") or []) if isinstance(manifest, dict) else set()
    if p2 not in split2:
        return p2
    if len(tok) == 2:
        return f"{p2}_" if tok_idx < len(raw_words) - 1 else p2
    c3 = tok[2]
    p3 = p2 + (c3 if "a" <= c3 <= "z" else "_")
    split3 = set(manifest.get("split3") or []) if isinstance(manifest, dict) else set()
    if p3 not in split3:
        return p3
    if len(tok) == 3:
        return f"{p3}_" if tok_idx < len(raw_words) - 1 else p3
    c4 = tok[3]
    return p3 + (c4 if "a" <= c4 <= "z" else "_")


def _extract_prefixes(texts):
    """Returns all normalized 2-character word prefixes for a list of strings."""
    return {_bucket_prefix(tok[:2]) for tok in _extract_catalog_tokens(texts)}


def _player_to_tuple(p):
    name = p.get("Name", "")
    nat = p.get("Nationality", "") or ""
    pos = p.get("Position", "") or ""
    mv = int(p.get("MarketValue") or 0)
    pid = p.get("player_id")
    default_custom = make_custom_player_id(name, nat, pos)
    is_default_custom = pid is None or pid == "" or pid == default_custom
    aliases = p.get("Aliases") or []
    disambig = str(p.get("Disambiguator") or p.get("disambiguator") or "").strip()
    if disambig:
        pid_token = "p" if is_default_custom else pid
        if aliases:
            return [name, nat, pos, mv, pid_token, aliases, disambig]
        return [name, nat, pos, mv, pid_token, disambig]
    if is_default_custom:
        if aliases:
            return [name, nat, pos, mv, aliases]
        return [name, nat, pos, mv]
    if aliases:
        return [name, nat, pos, mv, pid, aliases]
    return [name, nat, pos, mv, pid]


def _club_to_tuple(c):
    if isinstance(c, str):
        return [c, 0]
    name = c.get("name", "")
    mv = int(c.get("market_value") or 0)
    cid = c.get("club_id")
    default_custom = make_custom_club_id(name)
    is_default_custom = cid is None or cid == "" or cid == default_custom
    aliases = c.get("aliases") or []
    if is_default_custom:
        if aliases:
            return [name, mv, aliases]
        return [name, mv]
    if aliases:
        return [name, mv, cid, aliases]
    return [name, mv, cid]


_CACHED_CLUB_INDEX = None
_CACHED_PLAYER_INDEX = None


def _get_club_catalog_index():
    """Returns lookup maps from normalized name / canonical club key -> processed club dict."""
    global _CACHED_CLUB_INDEX
    if _CACHED_CLUB_INDEX is not None:
        return _CACHED_CLUB_INDEX
    clubs = json.loads(get_processed_all_clubs())
    by_norm = {}
    by_canon = {}
    for c in clubs:
        if not isinstance(c, dict):
            continue
        nm = c.get("name", "")
        if not nm:
            continue
        n = normalize_catalog_str(nm)
        if n and n not in by_norm:
            by_norm[n] = c
        ck = canonicalize_club_key(nm)
        if ck and ck not in by_canon:
            by_canon[ck] = c
        for a in c.get("aliases") or []:
            na = normalize_catalog_str(a)
            if na and na not in by_norm:
                by_norm[na] = c
            cka = canonicalize_club_key(a)
            if cka and cka not in by_canon:
                by_canon[cka] = c
    _CACHED_CLUB_INDEX = (by_norm, by_canon)
    return _CACHED_CLUB_INDEX


def _resolve_catalog_club(raw_club_name):
    """Resolves a raw club name to its canonical (display_name, club_id) from the exported club catalog."""
    if not raw_club_name:
        return "", None
    by_norm, by_canon = _get_club_catalog_index()
    n = normalize_catalog_str(raw_club_name)
    hit = by_norm.get(n)
    if not hit:
        ck = canonicalize_club_key(raw_club_name)
        hit = by_canon.get(ck)
    if hit:
        return hit.get("name", raw_club_name), hit.get("club_id")
    return raw_club_name, make_custom_club_id(raw_club_name)


def _get_player_catalog_index():
    """Returns lookup maps from (norm_name, norm_nat) and norm_name -> list of processed player dicts."""
    global _CACHED_PLAYER_INDEX
    if _CACHED_PLAYER_INDEX is not None:
        return _CACHED_PLAYER_INDEX
    players = json.loads(get_processed_all_players())
    by_name_nat = {}
    by_name = {}
    by_id = {}
    for p in players:
        if not isinstance(p, dict):
            continue
        pid = p.get("player_id")
        if pid is not None:
            by_id[str(pid)] = p
        nat_norm = normalize_catalog_str(canonicalize_country(p.get("Nationality", "")))
        names = [p.get("Name", "")] + list(p.get("Aliases") or [])
        for nm in names:
            nn = normalize_catalog_str(nm)
            if not nn:
                continue
            by_name.setdefault(nn, []).append(p)
            if nat_norm:
                by_name_nat.setdefault((nn, nat_norm), []).append(p)
    _CACHED_PLAYER_INDEX = (by_name_nat, by_name, by_id)
    return _CACHED_PLAYER_INDEX


def _resolve_catalog_player_ids(player_name, nationality=""):
    """Resolves a player name (with optional nationality) to matching canonical player_id(s)."""
    if not player_name:
        return []
    by_name_nat, by_name, _ = _get_player_catalog_index()
    nn = normalize_catalog_str(player_name)
    if not nn:
        return []
    if nationality:
        nat_norm = normalize_catalog_str(canonicalize_country(nationality))
        hits = by_name_nat.get((nn, nat_norm))
        if hits:
            return [h["player_id"] for h in hits if h.get("player_id") is not None]
    hits = by_name.get(nn) or []
    return [h["player_id"] for h in hits if h.get("player_id") is not None]


def verify_puzzle_entity_integrity(root_dir=ROOT_DIR):
    """
    Compile-time entity integrity check verifying that 100% of puzzle answers
    across all 10 game modes resolve to an exported catalog player_id or club_id.
    Returns a dict summary with per-game counts and any unresolved entities.
    """
    _, by_player_name, by_player_id = _get_player_catalog_index()
    by_club_norm, by_club_canon = _get_club_catalog_index()

    def _has_player(name, pid=None, strict_id=False):
        norm_pid = normalize_entity_id(pid)
        if strict_id:
            if norm_pid is None or (isinstance(norm_pid, int) and norm_pid <= 0):
                return False
            return str(norm_pid) in by_player_id
        if norm_pid is not None:
            if isinstance(norm_pid, int) and norm_pid <= 0:
                return False
            if is_numeric_entity_id(norm_pid):
                return str(norm_pid) in by_player_id
            if str(norm_pid) in by_player_id:
                return True
        nn = normalize_catalog_str(name)
        return bool(nn and nn in by_player_name)

    def _has_club(name):
        n = normalize_catalog_str(name)
        if n in by_club_norm:
            return True
        ck = canonicalize_club_key(name)
        return bool(ck and ck in by_club_canon)

    unresolved = {}

    def _record(game_key, entity):
        unresolved.setdefault(game_key, set()).add(entity)

    def _csv_path(name):
        return os.path.join(root_dir, name)

    # 1. top_transfers (club) + club_connect
    p = _csv_path("daily_transfer_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("player_name") and not _has_player(r["player_name"]):
                    _record("top_transfers_club", r["player_name"])
                if r.get("selected_club") and not _has_club(r["selected_club"]):
                    _record("club_connect", r["selected_club"])

    # 2. top_transfers (nationality)
    p = _csv_path("daily_nationality_transfer_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("player_name") and not _has_player(r["player_name"]):
                    _record("top_transfers_nationality", r["player_name"])

    # 3. transfer_destination
    p = _csv_path("daily_destination_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("player_name") and not _has_player(
                    r["player_name"], r.get("player_id"), strict_id=True
                ):
                    _record(
                        "transfer_destination",
                        f"{r['player_name']} (id={r.get('player_id')})",
                    )
                for col in ("from_club_name", "to_club_name"):
                    if r.get(col) and not _has_club(r[col]):
                        _record("transfer_destination", r[col])

    # 4. top_scorers
    p = _csv_path("daily_scorers_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("player_name") and not _has_player(
                    r["player_name"], r.get("player_id"), strict_id=True
                ):
                    _record("top_scorers", f"{r['player_name']} (id={r.get('player_id')})")

    # 5. player_chain
    p = _csv_path("daily_player_chain_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("target_player") and not _has_player(r["target_player"]):
                    _record("player_chain", r["target_player"])
                for vp in json.loads(r.get("valid_players") or "[]"):
                    if vp and not _has_player(vp):
                        _record("player_chain", vp)

    # 6. passport_fc
    p = _csv_path("daily_passport_fc_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                for vp in json.loads(r.get("valid_players") or "[]"):
                    if vp and not _has_player(vp):
                        _record("passport_fc", vp)

    # 7. played_with
    p = _csv_path("daily_played_with_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("mystery_player") and not _has_player(
                    r["mystery_player"], r.get("mystery_id"), strict_id=True
                ):
                    _record("played_with", f"{r['mystery_player']} (id={r.get('mystery_id')})")
                if r.get("teammate_name") and not _has_player(
                    r["teammate_name"], r.get("teammate_id"), strict_id=True
                ):
                    _record("played_with", f"{r['teammate_name']} (id={r.get('teammate_id')})")

    # 8. anyone_but
    p = _csv_path("daily_anyone_but_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("excluded_player") and not _has_player(
                    r["excluded_player"], r.get("excluded_player_id"), strict_id=True
                ):
                    _record(
                        "anyone_but",
                        f"{r['excluded_player']} (id={r.get('excluded_player_id')})",
                    )
                for ans in json.loads(r.get("answers") or "[]"):
                    if ans and not _has_player(ans):
                        _record("anyone_but", ans)

    # 9. this_and_that
    p = _csv_path("daily_this_and_that_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                for ans in json.loads(r.get("answer_names") or "[]"):
                    if ans and not _has_player(ans):
                        _record("this_and_that", ans)

    # 10. linem_up
    p = _csv_path("daily_linem_up_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                for side in ("home_lineup", "away_lineup"):
                    for lp in json.loads(r.get(side) or "[]"):
                        if lp.get("is_hidden"):
                            nm = lp.get("player_name") or lp.get("autocomplete_name") or ""
                            if nm and not _has_player(nm, lp.get("player_id")):
                                _record("linem_up", f"{nm} (id={lp.get('player_id')})")

    # 11. teammates
    p = _csv_path("daily_teammates_games.csv")
    if os.path.exists(p):
        with open(p, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("name") and not _has_player(r["name"], r.get("player_id"), strict_id=True):
                    _record("teammates", f"{r['name']} (id={r.get('player_id')})")
                for tm in json.loads(r.get("teammates") or "[]"):
                    tname = tm.get("name") or ""
                    if tname and not _has_player(tname, tm.get("player_id"), strict_id=True):
                        _record("teammates", f"{tname} (id={tm.get('player_id')})")

    return {k: sorted(v) for k, v in unresolved.items()}


def _write_catalog_shards(entity_dir, items, tuple_fn, text_fn, sort_key_fn, split_threshold=None):
    """Writes prefix JSON shards, _seed.json, and optional adaptive _manifest.json for an entity catalog."""
    os.makedirs(entity_dir, exist_ok=True)
    # Remove stale shard files from previous runs
    for fname in os.listdir(entity_dir):
        if fname.endswith(".json"):
            os.remove(os.path.join(entity_dir, fname))

    sorted_items = sorted(items, key=sort_key_fn)
    sorted_tuples = [tuple_fn(item) for item in sorted_items]

    # Top-500 seed file for instant 1-char suggestions and offline fallback
    seed_tuples = sorted_tuples[:CATALOG_SEED_LIMIT]
    seed_path = os.path.join(entity_dir, "_seed.json")
    with open(seed_path, "w", encoding="utf-8") as f:
        json.dump(seed_tuples, f, ensure_ascii=False, separators=(",", ":"))

    if not split_threshold:
        # Standard 2-char prefix buckets (e.g. clubs)
        shards = {}
        for item, tup in zip(sorted_items, sorted_tuples):
            for prefix in _extract_prefixes(text_fn(item)) or {"_other"}:
                shards.setdefault(prefix, []).append(tup)

        total_bytes = 0
        for prefix, bucket in sorted(shards.items()):
            shard_path = os.path.join(entity_dir, f"{prefix}.json")
            payload = json.dumps(bucket, ensure_ascii=False, separators=(",", ":"))
            with open(shard_path, "w", encoding="utf-8") as f:
                f.write(payload)
            total_bytes += len(payload.encode("utf-8"))

        return len(shards), total_bytes, os.path.getsize(seed_path)

    # Adaptive 2 -> 3 -> 4 prefix sub-sharding for large catalogs (players)
    item_tokens = []
    item_shorts = []
    buckets2 = {}
    for idx, item in enumerate(sorted_items):
        texts = text_fn(item)
        tokens = _extract_catalog_tokens(texts)
        item_tokens.append(tokens)
        item_shorts.append(_extract_terminal_short_tokens(texts))
        for p2 in {_bucket_prefix(tok[:2]) for tok in tokens}:
            buckets2.setdefault(p2, []).append(idx)

    split2 = sorted(
        p2 for p2, idxs in buckets2.items() if p2 != "_other" and len(idxs) > split_threshold
    )
    split2_set = set(split2)

    buckets3 = {}
    for p2 in split2:
        for idx in buckets2[p2]:
            seen3 = set()
            for tok in item_tokens[idx]:
                if tok[:2] != p2:
                    continue
                if len(tok) == 2:
                    seen3.add(f"{p2}_")
                else:
                    c3 = tok[2]
                    seen3.add(p2 + (c3 if "a" <= c3 <= "z" else "_"))
            for k3 in seen3:
                buckets3.setdefault(k3, []).append(idx)

    split3 = sorted(
        p3 for p3, idxs in buckets3.items() if not p3.endswith("_") and len(idxs) > split_threshold
    )
    split3_set = set(split3)

    buckets4 = {}
    for p3 in split3:
        for idx in buckets3[p3]:
            seen4 = set()
            for tok in item_tokens[idx]:
                if len(tok) < 3 or tok[:3] != p3:
                    continue
                if len(tok) == 3:
                    seen4.add(f"{p3}_")
                else:
                    c4 = tok[3]
                    seen4.add(p3 + (c4 if "a" <= c4 <= "z" else "_"))
            for k4 in seen4:
                buckets4.setdefault(k4, []).append(idx)

    final_shards = {}
    for p2, idxs in buckets2.items():
        if p2 not in split2_set:
            final_shards[p2] = idxs
        else:
            preview = list(idxs[:CATALOG_SEED_LIMIT])
            preview_set = set(preview)
            for idx in idxs[CATALOG_SEED_LIMIT:]:
                if p2 in item_shorts[idx][0] and idx not in preview_set:
                    preview.append(idx)
                    preview_set.add(idx)
            final_shards[p2] = preview

    for k3, idxs in buckets3.items():
        if k3 not in split3_set:
            final_shards[k3] = idxs
        else:
            preview = list(idxs[:CATALOG_SEED_LIMIT])
            preview_set = set(preview)
            for idx in idxs[CATALOG_SEED_LIMIT:]:
                if k3 in item_shorts[idx][1] and idx not in preview_set:
                    preview.append(idx)
                    preview_set.add(idx)
            final_shards[k3] = preview

    for k4, idxs in buckets4.items():
        final_shards[k4] = idxs

    manifest_path = os.path.join(entity_dir, "_manifest.json")
    manifest_payload = json.dumps(
        {"split2": split2, "split3": split3},
        ensure_ascii=False,
        separators=(",", ":"),
    )
    with open(manifest_path, "w", encoding="utf-8") as f:
        f.write(manifest_payload)

    total_bytes = len(manifest_payload.encode("utf-8"))
    for prefix, idxs in sorted(final_shards.items()):
        shard_path = os.path.join(entity_dir, f"{prefix}.json")
        bucket = [sorted_tuples[i] for i in idxs]
        payload = json.dumps(bucket, ensure_ascii=False, separators=(",", ":"))
        with open(shard_path, "w", encoding="utf-8") as f:
            f.write(payload)
        total_bytes += len(payload.encode("utf-8"))

    return len(final_shards), total_bytes, os.path.getsize(seed_path)


def export_static_libraries():
    """Exports prefix-sharded JSON catalogs + top-500 seed files under games/catalog/."""
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    players_dir = os.path.join(CATALOG_DIR, "players")
    clubs_dir = os.path.join(CATALOG_DIR, "clubs")

    players = json.loads(get_processed_all_players())
    p_shards, p_bytes, p_seed_bytes = _write_catalog_shards(
        players_dir,
        players,
        tuple_fn=_player_to_tuple,
        text_fn=lambda p: [p.get("Name", "")] + list(p.get("Aliases") or []),
        sort_key_fn=lambda p: (-int(p.get("MarketValue") or 0), p.get("Name", "")),
        split_threshold=CATALOG_SPLIT_THRESHOLD,
    )
    print(
        f"  ✓ Exported {p_shards} player shards to {players_dir} "
        f"({p_bytes:,} bytes total, seed {p_seed_bytes:,} bytes)"
    )

    clubs = json.loads(get_processed_all_clubs())
    c_shards, c_bytes, c_seed_bytes = _write_catalog_shards(
        clubs_dir,
        clubs,
        tuple_fn=_club_to_tuple,
        text_fn=lambda c: (
            ([c.get("name", "")] + list(c.get("aliases") or []))
            if isinstance(c, dict)
            else [str(c)]
        ),
        sort_key_fn=lambda c: (
            (-int(c.get("market_value") or 0), c.get("name", ""))
            if isinstance(c, dict)
            else (0, str(c))
        ),
        split_threshold=None,
    )
    print(
        f"  ✓ Exported {c_shards} club shards to {clubs_dir} "
        f"({c_bytes:,} bytes total, seed {c_seed_bytes:,} bytes)"
    )

    # Remove legacy monolithic JS catalogs if present so hosting stays lightweight
    for legacy_file in ("footy-players.js", "footy-clubs.js"):
        legacy_path = os.path.join(OUTPUT_DIR, legacy_file)
        if os.path.exists(legacy_path):
            os.remove(legacy_path)
            print(f"  ✓ Removed legacy monolithic catalog {legacy_path}")


def inject_asset_version(html_text, version=ASSET_VERSION, root_dir=ROOT_DIR):
    """Normalizes ?v=<version> on shared UI, engine, lobby, and CSS assets and inlines consent init."""
    pattern = re.compile(
        r'((?:href|src)=["\'](?:\.\./|/)*games/(?:tailwind\.min\.css|footy-ui\.min\.css|footy-ui\.min\.js|footy-permalink\.min\.js|footy-top10-engine\.min\.js|footy-i18n\.min\.js|footy-lobby\.min\.js))(?:\?v=[^"\']*)?(["\'])'
    )
    updated = pattern.sub(rf"\1?v={version}\2", html_text)
    return inject_inline_consent(updated, root_dir=root_dir)


def sync_service_worker_and_homepages(root_dir=ROOT_DIR, version=ASSET_VERSION):
    """Aligns sw.js CACHE_NAME + precached ?v= URLs and homepage asset tags with ASSET_VERSION."""
    sw_path = os.path.join(root_dir, "sw.js")
    if os.path.exists(sw_path):
        with open(sw_path, "r", encoding="utf-8") as f:
            sw_text = f.read()
        sw_updated = re.sub(
            r"(const\s+CACHE_NAME\s*=\s*['\"])playmaker-v\d+(['\"])",
            rf"\1playmaker-v{version}\2",
            sw_text,
            count=1,
        )
        sw_updated = re.sub(
            r"(['\"](?:\./|/)games/(?:tailwind\.min\.css|footy-ui\.min\.css|footy-ui\.min\.js|footy-permalink\.min\.js|footy-top10-engine\.min\.js|footy-i18n\.min\.js|footy-lobby\.min\.js))(?:\?v=[^'\"]*)?(['\"])",
            rf"\1?v={version}\2",
            sw_updated,
        )
        if sw_updated != sw_text:
            with open(sw_path, "w", encoding="utf-8") as f:
                f.write(sw_updated)

    static_public_pages = (
        "index.html",
        os.path.join("es", "index.html"),
        "about.html",
        os.path.join("es", "about.html"),
        "contact.html",
        os.path.join("es", "contact.html"),
        "report-bug.html",
        os.path.join("es", "report-bug.html"),
        "privacy.html",
        os.path.join("es", "privacy.html"),
        "terms.html",
        os.path.join("es", "terms.html"),
        "marketing.html",
        "404.html",
    )
    for rel_page in static_public_pages:
        page_path = os.path.join(root_dir, rel_page)
        if os.path.exists(page_path):
            with open(page_path, "r", encoding="utf-8") as f:
                page_text = f.read()
            page_updated = inject_asset_version(page_text, version, root_dir=root_dir)
            if page_updated != page_text:
                with open(page_path, "w", encoding="utf-8") as f:
                    f.write(page_updated)


# ─────────────────────────────────────────────────────────────
# Game data loaders  (one function per game id)
# ─────────────────────────────────────────────────────────────
def load_top_transfers(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the top_transfers game."""
    game_mode = "nationality" if puzzle_num % 2 == 0 else "club"
    game_data = {"mode": game_mode, "name": "", "transfers": []}

    if game_mode == "club":
        csv_path = "daily_transfer_games.csv"
        if not os.path.exists(csv_path):
            print(f"  ERROR: {csv_path} not found.")
            return None, None
        with open(csv_path, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if int(r.get("game_day", 1)) == puzzle_num:
                    if not game_data["name"]:
                        game_data["name"] = r.get("selected_club", "")
                    game_data["transfers"].append(
                        {
                            "player_name": r.get("player_name", ""),
                            "from_club_name": r.get("from_club_name", ""),
                            "to_club_name": r.get("to_club_name", ""),
                            "transfer_fee": r.get("transfer_fee", "0"),
                            "transfer_date": r.get("transfer_date", ""),
                        }
                    )
    else:
        csv_path = "daily_nationality_transfer_games.csv"
        if not os.path.exists(csv_path):
            print(f"  ERROR: {csv_path} not found.")
            return None, None
        with open(csv_path, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if int(r.get("game_day", 1)) == puzzle_num:
                    if not game_data["name"]:
                        game_data["name"] = r.get("selected_nationality", "")
                    game_data["transfers"].append(
                        {
                            "player_name": r.get("player_name", ""),
                            "from_club_name": r.get("from_club_name", ""),
                            "to_club_name": r.get("to_club_name", ""),
                            "transfer_fee": r.get("transfer_fee", "0"),
                            "transfer_date": r.get("transfer_date", ""),
                        }
                    )

    if not game_data["name"]:
        print(f"  WARNING: No top_transfers data for puzzle #{puzzle_num}")
        return None, None

    extra = {}
    return game_data, extra


def load_transfer_destination(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the transfer_destination game."""
    game_data = {
        "player_id": None,
        "player_name": "",
        "nationality": "",
        "position": "",
        "transfers": [],
    }

    csv_path = "daily_destination_games.csv"
    if not os.path.exists(csv_path):
        print(f"  WARNING: {csv_path} not found.")
        return None, None

    alias_map = get_club_alias_map(load_aliases_config())
    day_rows = []

    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r.get("game_day", 1)) == puzzle_num:
                if not game_data["player_name"]:
                    game_data["player_id"] = normalize_entity_id(r.get("player_id"))
                    game_data["player_name"] = r.get("player_name", "")
                    game_data["nationality"] = r.get("country_of_citizenship", "")
                    game_data["position"] = r.get("position", "")
                day_rows.append(r)

    if not day_rows or not game_data["player_name"]:
        print(f"  WARNING: No transfer_destination data for puzzle #{puzzle_num}")
        return None, None

    cleaned_transfers = clean_career_transfers(day_rows, alias_map)
    for tr in cleaned_transfers:
        from_name, from_cid = _resolve_catalog_club(tr.get("from_club_name", ""))
        to_name, to_cid = _resolve_catalog_club(tr.get("to_club_name", ""))
        if not is_numeric_entity_id(from_cid):
            raw_from_cid = normalize_entity_id(tr.get("from_club_id"))
            if is_numeric_entity_id(raw_from_cid):
                from_cid = raw_from_cid
        if not is_numeric_entity_id(to_cid):
            raw_to_cid = normalize_entity_id(tr.get("to_club_id"))
            if is_numeric_entity_id(raw_to_cid):
                to_cid = raw_to_cid
        game_data["transfers"].append(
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

    # Reverse transfers so the game runs from most recent club/transfer back to the first
    game_data["transfers"].reverse()

    extra = {}
    return game_data, extra


def load_top_scorers(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the top_scorers game."""
    game_data = {"name": "", "scorers": []}

    csv_path = "daily_scorers_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r.get("game_day", 1)) == puzzle_num:
                if not game_data["name"]:
                    game_data["name"] = r.get("selected_target", "")
                raw_pid = (r.get("player_id") or "").strip()
                if raw_pid:
                    try:
                        player_id = int(float(raw_pid))
                    except (ValueError, TypeError):
                        player_id = raw_pid
                else:
                    player_id = None
                game_data["scorers"].append(
                    {
                        "player_id": player_id,
                        "player_name": r.get("player_name", ""),
                        "club_name": r.get("club_name", ""),
                        "goals": int(float(r.get("goals", "0"))),
                        "appearances": int(float(r.get("appearances", "0"))),
                        "nationality": r.get("nationality", ""),
                    }
                )

    if not game_data["name"]:
        print(f"  WARNING: No top_scorers data for puzzle #{puzzle_num}")
        return None, None

    extra = {}
    return game_data, extra


def load_club_connect(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the club_connect game."""
    csv_path = "daily_transfer_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    all_rows = []
    answer_clubs = set()
    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            answer_clubs.add(r.get("selected_club", ""))
            if int(r.get("game_day", 1)) == puzzle_num:
                all_rows.append(r)

    if not all_rows:
        print(f"  WARNING: No club_connect data for puzzle #{puzzle_num}")
        return None, None

    # Sort ascending by fee → cheapest (most obscure) signing revealed first
    all_rows.sort(key=lambda r: float(r.get("transfer_fee", 0) or 0))

    raw_club = all_rows[0].get("selected_club", "")
    canon_club, club_id = _resolve_catalog_club(raw_club)
    players = [
        {
            "player_name": r.get("player_name", ""),
            "from_club_name": r.get("from_club_name", ""),
            "transfer_fee": float(r.get("transfer_fee", 0) or 0),
            "transfer_date": r.get("transfer_date", ""),
        }
        for r in all_rows[:5]
    ]

    game_data = {"club": canon_club, "club_id": club_id, "players": players}
    canon_answer_clubs = {}
    for c in answer_clubs - {""}:
        c_name, c_id = _resolve_catalog_club(c)
        key = str(c_id) if c_id is not None else c_name.lower()
        if key not in canon_answer_clubs:
            canon_answer_clubs[key] = {"club_id": c_id, "name": c_name}
    sorted_clubs = sorted(canon_answer_clubs.values(), key=lambda x: x["name"].lower())
    extra = {
        "ANSWER_CLUBS": json.dumps(sorted_clubs, ensure_ascii=False),
    }
    return game_data, extra


def load_player_chain(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the player_chain game."""
    csv_path = "daily_player_chain_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r.get("game_day", 1)) == puzzle_num:
                rows.append(r)

    if not rows:
        print(f"  WARNING: No player_chain data for puzzle #{puzzle_num}")
        return None, None

    rows.sort(key=lambda x: int(x.get("step_number", 1)))
    first = rows[0]

    game_data = {
        "target_player": first.get("target_player", ""),
        "target_nationality": first.get("target_nationality", ""),
        "target_position": first.get("target_position", ""),
        "total_steps": int(first.get("total_steps", len(rows))),
        "steps": [],
    }

    for r in rows:
        valid_players = _dedupe_canonical_names(json.loads(r.get("valid_players", "[]")))
        game_data["steps"].append(
            {
                "step_number": int(r.get("step_number", 1)),
                "new_constraint": r.get("new_constraint", ""),
                "club": r.get("club", ""),
                "active_constraints": json.loads(r.get("active_constraints", "[]")),
                "active_clubs": json.loads(r.get("active_clubs", "[]")),
                "valid_players": valid_players,
            }
        )

    extra = {}
    return game_data, extra


def _dedupe_canonical_names(names):
    if not isinstance(names, list):
        return []
    return dedupe_canonical_names(names)


def load_passport_fc(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the passport_fc game."""
    csv_path = "daily_passport_fc_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r.get("game_day", 1)) == puzzle_num:
                rows.append(r)

    if not rows:
        print(f"  WARNING: No passport_fc data for puzzle #{puzzle_num}")
        return None, None

    rows.sort(key=lambda x: int(x.get("step_number", 1)))
    first = rows[0]

    game_data = {
        "club": first.get("club", ""),
        "total_steps": int(first.get("total_steps", len(rows))),
        "steps": [],
    }

    for r in rows:
        v_players = _dedupe_canonical_names(json.loads(r.get("valid_players", "[]")))
        s_players = _dedupe_canonical_names(json.loads(r.get("sample_players", "[]")))
        p_size = len(v_players) if v_players else int(r.get("pool_size", 0))
        step_nat = r.get("nationality", "")
        v_player_ids = []
        seen_vpids = set()
        for vp in v_players:
            for pid in _resolve_catalog_player_ids(vp, step_nat):
                if str(pid) not in seen_vpids:
                    seen_vpids.add(str(pid))
                    v_player_ids.append(pid)
        game_data["steps"].append(
            {
                "step_number": int(r.get("step_number", 1)),
                "difficulty": r.get("difficulty", ""),
                "nationality": step_nat,
                "pool_size": p_size,
                "sample_players": s_players,
                "valid_players": v_players,
                "valid_player_ids": v_player_ids,
            }
        )

    extra = {}
    return game_data, extra


def load_played_with(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the played_with game."""
    csv_path = "daily_played_with_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r.get("game_day", 1)) == puzzle_num:
                rows.append(r)

    if not rows:
        print(f"  WARNING: No played_with data for puzzle #{puzzle_num}")
        return None, None

    rows.sort(key=lambda x: int(x.get("step_number", 1)))
    first = rows[0]

    game_data = {
        "mystery_player": first.get("mystery_player", ""),
        "mystery_id": normalize_entity_id(first.get("mystery_id")),
        "mystery_nationality": first.get("mystery_nationality", ""),
        "mystery_position": first.get("mystery_position", ""),
        "mystery_peak_value": int(first.get("mystery_peak_value", 0)),
        "total_steps": int(first.get("total_steps", len(rows))),
        "steps": [],
    }

    for r in rows:
        shared_c = json.loads(r.get("shared_clubs", "[]"))
        game_data["steps"].append(
            {
                "step_number": int(r.get("step_number", 1)),
                "clue_tier": r.get("clue_tier", ""),
                "teammate_name": r.get("teammate_name", ""),
                "teammate_id": normalize_entity_id(r.get("teammate_id")),
                "teammate_nationality": r.get("teammate_nationality", ""),
                "shared_clubs": shared_c,
                "appearances_together": int(r.get("appearances_together", 0)),
            }
        )

    extra = {}
    return game_data, extra


def load_anyone_but(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the anyone_but game."""
    csv_path = "daily_anyone_but_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r.get("game_day", 1)) == puzzle_num:
                rows.append(r)

    if not rows:
        print(f"  WARNING: No anyone_but data for puzzle #{puzzle_num}")
        return None, None

    rows.sort(key=lambda x: int(x.get("table_number", 1)))
    first = rows[0]

    raw_excl_id = normalize_entity_id(first.get("excluded_player_id"))
    game_data = {
        "excluded_player": first.get("excluded_player", ""),
        "excluded_player_id": raw_excl_id if raw_excl_id is not None else 0,
        "total_tables": int(first.get("total_tables", len(rows))),
        "tables": [],
    }

    for r in rows:
        answers = _dedupe_canonical_names(json.loads(r.get("answers", "[]")))
        game_data["tables"].append(
            {
                "table_number": int(r.get("table_number", 1)),
                "label": r.get("table_label", ""),
                "answer_count": len(answers),
                "answers": answers,
            }
        )

    extra = {}
    return game_data, extra


def load_this_and_that(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the this_and_that game."""
    csv_path = "daily_this_and_that_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    row = None
    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r.get("game_day", 1)) == puzzle_num:
                row = r
                break

    if not row:
        print(f"  WARNING: No this_and_that data for puzzle #{puzzle_num}")
        return None, None

    raw_names = json.loads(row.get("answer_names", "[]"))
    answer_names = _dedupe_canonical_names(raw_names)
    raw_details = json.loads(row.get("answer_details", "[]"))
    answer_details = dedupe_canonical_records(raw_details, name_key="name")

    game_data = {
        "category": row.get("category", "club_club"),
        "statement_a": row.get("statement_a", ""),
        "statement_b": row.get("statement_b", ""),
        "statement_a_es": row.get("statement_a_es", ""),
        "statement_b_es": row.get("statement_b_es", ""),
        "total_answers": len(answer_names),
        "answer_names": answer_names,
        "answer_details": answer_details,
    }

    extra = {}
    return game_data, extra


def load_linem_up(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the linem_up game."""
    csv_path = "daily_linem_up_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    if not rows:
        print(f"  ERROR: {csv_path} is empty.")
        return None, None

    # Seamless cycle if puzzle_num exceeds the initial pool
    target_day = ((puzzle_num - 1) % len(rows)) + 1
    row = next((r for r in rows if int(r.get("game_day", 1)) == target_day), rows[0])

    home_hidden = json.loads(row.get("home_hidden_players", "[]"))
    away_hidden = json.loads(row.get("away_hidden_players", "[]"))
    home_lineup = json.loads(row.get("home_lineup", "[]"))
    away_lineup = json.loads(row.get("away_lineup", "[]"))

    game_data = {
        "game_day": int(row.get("game_day", puzzle_num)),
        "game_id": int(row.get("game_id", 0)),
        "clash_name": row.get("clash_name", ""),
        "competition": row.get("competition", ""),
        "competition_name": row.get("competition_name", ""),
        "season": row.get("season", ""),
        "round": row.get("round", ""),
        "date": row.get("date", ""),
        "stadium": row.get("stadium", ""),
        "attendance": int(row.get("attendance", 0)),
        "referee": row.get("referee", ""),
        "home_club_id": int(row.get("home_club_id", 0)),
        "home_club_name": row.get("home_club_name", ""),
        "home_club_crest": row.get("home_club_crest", ""),
        "home_club_score": int(row.get("home_club_score", 0)),
        "home_club_formation": row.get("home_club_formation", "4-3-3"),
        "away_club_id": int(row.get("away_club_id", 0)),
        "away_club_name": row.get("away_club_name", ""),
        "away_club_crest": row.get("away_club_crest", ""),
        "away_club_score": int(row.get("away_club_score", 0)),
        "away_club_formation": row.get("away_club_formation", "4-3-3"),
        "home_hidden_players": home_hidden,
        "away_hidden_players": away_hidden,
        "total_missing": len(home_hidden) + len(away_hidden),
        "home_lineup": home_lineup,
        "away_lineup": away_lineup,
    }

    extra = {}
    return game_data, extra


def load_teammates(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the teammates game."""
    csv_path = "daily_teammates_games.csv"
    if not os.path.exists(csv_path):
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    row = None
    with open(csv_path, "r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if int(r.get("game_day", 0)) == puzzle_num:
                row = r
                break

    if not row:
        print(f"  WARNING: No teammates data for puzzle #{puzzle_num}")
        return None, None

    teammates = json.loads(row.get("teammates", "[]"))
    for tm in teammates:
        nat = str(tm.get("nationality", "") or "").strip()
        tm["flag"] = get_flag_emoji(nat) if nat else ""
    game_data = {
        "game_day": int(row.get("game_day", puzzle_num)),
        "main_player": {
            "player_id": int(row.get("player_id", 0)),
            "name": row.get("name", ""),
            "nationality": row.get("nationality", ""),
            "position": row.get("position", ""),
            "peak_value_eur": int(float(row.get("peak_value_eur", 0))),
            "image_url": row.get("image_url", ""),
        },
        "teammates": teammates,
    }
    return game_data, {}


# Map game id → loader function
GAME_LOADERS = {
    "top_transfers": load_top_transfers,
    "transfer_destination": load_transfer_destination,
    "top_scorers": load_top_scorers,
    "club_connect": load_club_connect,
    "player_chain": load_player_chain,
    "passport_fc": load_passport_fc,
    "played_with": load_played_with,
    "this_and_that": load_this_and_that,
    "anyone_but": load_anyone_but,
    "linem_up": load_linem_up,
    "teammates": load_teammates,
}

# Map game id → the JS variable name for the main data object
GAME_DATA_VAR = {
    "top_transfers": "DAILY_TRANSFER_GAME",
    "transfer_destination": "DAILY_DESTINATION_GAME",
    "top_scorers": "DAILY_SCORERS_GAME",
    "club_connect": "DAILY_CLUBCONNECT_GAME",
    "player_chain": "DAILY_CHAIN_GAME",
    "passport_fc": "DAILY_PASSPORT_GAME",
    "played_with": "DAILY_PLAYEDWITH_GAME",
    "this_and_that": "DAILY_THISANDTHAT_GAME",
    "anyone_but": "DAILY_ANYONEBUT_GAME",
    "linem_up": "DAILY_LINEMUP_GAME",
    "teammates": "TEAMMATES_DATA",
}

# Patterns to strip from a template before injecting fresh data
STRIP_PATTERNS = {
    "top_transfers": [
        r"const\s+DAILY_TRANSFER_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "transfer_destination": [
        r"const\s+DAILY_DESTINATION_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_CLUBS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "top_scorers": [
        r"const\s+DAILY_SCORERS_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "club_connect": [
        r"const\s+DAILY_CLUBCONNECT_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_CLUBS\s*=\s*\[[\s\S]*?\];",
        r"const\s+ANSWER_CLUBS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "player_chain": [
        r"const\s+DAILY_CHAIN_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "passport_fc": [
        r"const\s+DAILY_PASSPORT_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "played_with": [
        r"const\s+DAILY_PLAYEDWITH_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "this_and_that": [
        r"const\s+DAILY_THISANDTHAT_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "anyone_but": [
        r"const\s+DAILY_ANYONEBUT_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "linem_up": [
        r"const\s+DAILY_LINEMUP_GAME\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
    "teammates": [
        r"const\s+TEAMMATES_DATA\s*=\s*\{[\s\S]*?\};",
        r"const\s+ALL_PLAYERS\s*=\s*\[[\s\S]*?\];",
        r"const\s+PUZZLE_NUMBER\s*=\s*\d+;",
        r"const\s+PUZZLE_ID\s*=\s*\d+;",
        r"const\s+IS_BACK_IN_TIME\s*=\s*(true|false);",
        r"const\s+MAX_BACK_DAYS\s*=\s*\d+;",
        r"const\s+DAY_OFFSET\s*=\s*\d+;",
        r'const\s+GAME_NOTE\s*=\s*"[^"]*";',
    ],
}


_CACHED_ALL_GAMES = None


def load_all_games(games_json_path=None):
    """Loads games.json (cached when called with default path)."""
    global _CACHED_ALL_GAMES
    if games_json_path is None and _CACHED_ALL_GAMES is not None:
        return _CACHED_ALL_GAMES
    resolved_path = (
        games_json_path if games_json_path is not None else os.path.join(ROOT_DIR, GAMES_JSON)
    )
    if not os.path.exists(resolved_path):
        return []
    with open(resolved_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if games_json_path is None:
        _CACHED_ALL_GAMES = data
    return data


def _get_stable_file_lastmod(rel_path, root_dir=ROOT_DIR):
    """Returns a stable YYYY-MM-DD modification date for a utility page (git commit date or file mtime)."""
    abs_path = os.path.join(root_dir, rel_path)
    try:
        res = subprocess.run(
            ["git", "log", "-1", "--format=%cs", "--", rel_path],
            cwd=root_dir,
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode == 0:
            git_date = res.stdout.strip()
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", git_date):
                return git_date
    except Exception:
        pass

    if os.path.exists(abs_path):
        return datetime.fromtimestamp(os.path.getmtime(abs_path), tz=timezone.utc).strftime(
            "%Y-%m-%d"
        )
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def generate_sitemap_xml(games, root_dir=ROOT_DIR, build_date=None):
    """
    Deterministically generates sitemap.xml from live entries in games.json.
    - Includes xmlns:xhtml="http://www.w3.org/1999/xhtml" with bidirectional en, es, and x-default alternates
      on both hubs and all live English and Spanish game URLs.
    - Uses current UTC date (YYYY-MM-DD) for daily hub and game URLs, and stable file modification dates
      for utility pages (about.html, contact.html, report-bug.html, privacy.html, terms.html).
    - Excludes back-in-time archive variants (*_d1.html ... *_d7.html).
    """
    site_url = "https://playmaker.best"
    daily_lastmod = build_date or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    live_games = [g for g in games if g.get("status") != "coming_soon"]

    def _url_block(loc, lastmod, changefreq, priority, alternates=None):
        block = [
            "  <url>",
            f"    <loc>{loc}</loc>",
            f"    <lastmod>{lastmod}</lastmod>",
            f"    <changefreq>{changefreq}</changefreq>",
            f"    <priority>{priority}</priority>",
        ]
        if alternates:
            for hreflang, href in alternates:
                block.append(
                    f'    <xhtml:link rel="alternate" hreflang="{hreflang}" href="{href}"/>'
                )
        block.append("  </url>")
        return "\n".join(block)

    hub_alternates = [
        ("en", f"{site_url}/"),
        ("es", f"{site_url}/es/"),
        ("x-default", f"{site_url}/"),
    ]

    sections = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
        '        xmlns:xhtml="http://www.w3.org/1999/xhtml">',
        "  <!-- English Pages -->",
        _url_block(f"{site_url}/", daily_lastmod, "daily", "1.0", hub_alternates),
    ]

    content_hub_pairs = [
        ("leagues/premier-league/", "es/ligas/premier-league/", "weekly", "0.85"),
        ("leagues/la-liga/", "es/ligas/la-liga/", "weekly", "0.85"),
        ("leagues/champions-league/", "es/ligas/champions-league/", "weekly", "0.85"),
        ("leagues/serie-a/", "es/ligas/serie-a/", "weekly", "0.85"),
        ("leagues/bundesliga/", "es/ligas/bundesliga/", "weekly", "0.85"),
        ("leagues/ligue-1/", "es/ligas/ligue-1/", "weekly", "0.85"),
        ("leagues/world-cup/", "es/ligas/mundial/", "weekly", "0.85"),
        ("guides/", "es/guias/", "monthly", "0.85"),
        ("guides/football-wordle-games/", "es/guias/juegos-wordle-futbol/", "monthly", "0.85"),
        ("guides/how-to-play/", "es/guias/como-jugar/", "monthly", "0.85"),
        (
            "guides/transfer-trivia-fact-check/",
            "es/guias/verificacion-datos-fichajes/",
            "monthly",
            "0.85",
        ),
        ("trivia/", "es/trivia/", "weekly", "0.85"),
        ("answers/", "es/respuestas/", "daily", "0.85"),
    ]

    for g in live_games:
        gid = g["id"]
        en_url = f"{site_url}/games/{gid}.html"
        es_url = f"{site_url}/es/games/{gid}.html"
        alts = [("en", en_url), ("es", es_url), ("x-default", en_url)]
        sections.append(_url_block(en_url, daily_lastmod, "daily", "0.9", alts))

    sections.append("")
    sections.append("  <!-- English League Hubs & Evergreen Guides -->")
    for en_path, es_path, changefreq, priority in content_hub_pairs:
        en_url = f"{site_url}/{en_path}"
        es_url = f"{site_url}/{es_path}"
        alts = [("en", en_url), ("es", es_url), ("x-default", en_url)]
        sections.append(_url_block(en_url, daily_lastmod, changefreq, priority, alts))

    sections.append("")
    sections.append("  <!-- Spanish Pages -->")
    sections.append(_url_block(f"{site_url}/es/", daily_lastmod, "daily", "1.0", hub_alternates))

    for g in live_games:
        gid = g["id"]
        en_url = f"{site_url}/games/{gid}.html"
        es_url = f"{site_url}/es/games/{gid}.html"
        alts = [("en", en_url), ("es", es_url), ("x-default", en_url)]
        sections.append(_url_block(es_url, daily_lastmod, "daily", "0.9", alts))

    sections.append("")
    sections.append("  <!-- Spanish League Hubs & Evergreen Guides -->")
    for en_path, es_path, changefreq, priority in content_hub_pairs:
        en_url = f"{site_url}/{en_path}"
        es_url = f"{site_url}/{es_path}"
        alts = [("en", en_url), ("es", es_url), ("x-default", en_url)]
        sections.append(_url_block(es_url, daily_lastmod, changefreq, priority, alts))

    sections.append("")
    sections.append("  <!-- Legal / Trust -->")
    trust_pairs = [
        ("about.html", "es/about.html", "0.8"),
        ("contact.html", "es/contact.html", "0.8"),
        ("report-bug.html", "es/report-bug.html", "0.8"),
    ]
    for en_file, es_file, priority in trust_pairs:
        en_url = f"{site_url}/{en_file}"
        es_url = f"{site_url}/{es_file}"
        alts = [("en", en_url), ("es", es_url), ("x-default", en_url)]
        sections.append(
            _url_block(
                en_url,
                _get_stable_file_lastmod(en_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )
        sections.append(
            _url_block(
                es_url,
                _get_stable_file_lastmod(es_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )

    legal_pairs = [
        ("privacy.html", "es/privacy.html", "0.6"),
        ("terms.html", "es/terms.html", "0.6"),
    ]
    for en_file, es_file, priority in legal_pairs:
        en_url = f"{site_url}/{en_file}"
        es_url = f"{site_url}/{es_file}"
        alts = [("en", en_url), ("es", es_url), ("x-default", en_url)]
        sections.append(
            _url_block(
                en_url,
                _get_stable_file_lastmod(en_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )
        sections.append(
            _url_block(
                es_url,
                _get_stable_file_lastmod(es_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )

    sections.append("</urlset>")
    xml_content = "\n".join(sections) + "\n"

    out_path = os.path.join(root_dir, "sitemap.xml")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(xml_content)
    return out_path


# ─────────────────────────────────────────────────────────────
# Core compiler
# ─────────────────────────────────────────────────────────────
def _escape_inline_script_json(raw_json: str) -> str:
    """Escape characters that can break out of an inline HTML <script> block."""
    return (
        raw_json.replace("</", "<\\/")
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )


def compile_game(
    game_cfg,
    puzzle_num,
    day_offset=0,
    max_back_days=7,
    content_puzzle_id=None,
    all_games=None,
    force=False,
    puzzle_date=None,
):
    """
    Compile a single game HTML for a given puzzle_num.
    day_offset=0 → today's file (game_id.html)
    day_offset=1 → yesterday's file (game_id_d1.html)
    etc.
    Also emits immutable puzzle-numbered permalink files (game_id_p{puzzle_num}.html)
    in both EN and ES with noindex, follow, skipping already-compiled _p{N}.html
    files unless force=True.
    puzzle_num: The chronological user-facing puzzle number (e.g. PUZZLE #47).
    content_puzzle_id: The specific dataset row ID to load. If None, defaults to puzzle_num.
    """
    game_id = game_cfg["id"]
    template_file = game_cfg.get("templateFile", f"{game_id}_template.html")
    template_path = os.path.join(TEMPLATES_DIR, template_file)
    game_note = game_cfg.get("note", "")

    if not os.path.exists(template_path):
        print(f"  ERROR: template not found: {template_path}")
        return False

    loader = GAME_LOADERS.get(game_id)
    if not loader:
        print(f"  ERROR: no loader registered for game id '{game_id}'")
        return False

    content_id = content_puzzle_id if content_puzzle_id is not None else puzzle_num
    game_data, extra = loader(content_id)
    if game_data is None:
        return False

    with open(template_path, "r", encoding="utf-8") as f:
        html = f.read()

    # Strip any previously injected data
    for pattern in STRIP_PATTERNS.get(game_id, []):
        html = re.sub(pattern, "", html)

    is_back_in_time = day_offset > 0
    resolved_puzzle_date = (
        puzzle_date
        if isinstance(puzzle_date, str) and re.match(r"^\d{4}-\d{2}-\d{2}$", puzzle_date)
        else (datetime.now(timezone.utc) - timedelta(days=day_offset)).strftime("%Y-%m-%d")
    )
    data_var_name = GAME_DATA_VAR.get(game_id, "DAILY_GAME")

    # Build shared data pieces once
    extra_lines = []
    for var_name, json_str in (extra or {}).items():
        safe_extra_json = _escape_inline_script_json(json_str)
        extra_lines.append(f"        const {var_name} = {safe_extra_json};")

    # Inject game note (escaped for JS string and inline script context)
    safe_note = _escape_inline_script_json(game_note.replace("\\", "\\\\").replace('"', '\\"'))
    extra_lines.append(f'        const GAME_NOTE = "{safe_note}";')

    safe_game_data_json = _escape_inline_script_json(json.dumps(game_data, ensure_ascii=False))
    resolved_games = all_games if all_games is not None else load_all_games()
    seo_meta = load_seo_metadata()

    def _render_en_and_es(is_archive_page, is_permalink_page=False):
        if is_permalink_page:
            back_in_time_lines = (
                f'        const PUZZLE_DATE      = "{resolved_puzzle_date}";\n'
                f"        const IS_BACK_IN_TIME  = new Date().toISOString().slice(0, 10) !== PUZZLE_DATE;"
            )
        else:
            back_in_time_lines = (
                f"        const IS_BACK_IN_TIME  = {'true' if is_archive_page else 'false'};"
            )
        injection = f"""
    <script id="daily-game-data">
        const {data_var_name} = {safe_game_data_json};
{chr(10).join(extra_lines)}
        const PUZZLE_NUMBER    = {puzzle_num};
        const PUZZLE_ID        = {content_id};
{back_in_time_lines}
        const MAX_BACK_DAYS    = {max_back_days};
        const DAY_OFFSET       = {day_offset};
    </script>
    """

        # Inject before the game-specific script (marker comment)
        marker = "<!-- Micro-interaction Script -->"
        if marker in html:
            en_html = html.replace(marker, injection + "\n" + marker)
        else:
            en_html = html.replace("</body>", injection + "\n</body>")

        # Inject canonical English <article>, visible How-To/FAQ, and static sibling links
        en_html = build_geo_surfaces.inject_game_geo_blocks(
            en_html, game_cfg, lang="en", seo_metadata=seo_meta
        )
        en_html = build_geo_surfaces.inject_game_static_links(
            en_html, resolved_games, game_id, lang="en"
        )

        # Render English <head> metadata and JSON-LD from data/seo_metadata.json
        en_html = render_head_metadata_and_jsonld(
            en_html,
            game_id,
            lang="en",
            puzzle_num=puzzle_num,
            day_offset=day_offset,
            is_back_in_time=is_archive_page,
        )

        # Normalize shared asset query string versions across EN and ES compiled pages
        en_html = inject_asset_version(en_html, ASSET_VERSION)

        # Mark back-in-time and permalink archive pages as noindex, follow so crawlers consolidate canonicals
        if is_archive_page:
            en_html = re.sub(
                r'<meta\s+name="robots"\s+content="[^"]*"\s*/?>',
                '<meta name="robots" content="noindex, follow"/>',
                en_html,
                count=1,
                flags=re.IGNORECASE,
            )

        es_html = localize_for_spanish(
            en_html, game_cfg, puzzle_num, is_archive_page, all_games=resolved_games
        )
        es_html = inject_asset_version(es_html, ASSET_VERSION)
        if is_archive_page:
            es_html = re.sub(
                r'<meta\s+name="robots"\s+content="[^"]*"\s*/?>',
                '<meta name="robots" content="noindex, follow"/>',
                es_html,
                count=1,
                flags=re.IGNORECASE,
            )
        return en_html, es_html

    compiled, es_compiled = _render_en_and_es(is_back_in_time)

    # Determine output filename
    if day_offset == 0:
        out_name = f"{game_id}.html"
    else:
        out_name = f"{game_id}_d{day_offset}.html"

    # Write English version
    out_path = os.path.join(OUTPUT_DIR, out_name)
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(compiled)

    # Write Spanish version
    es_out_path = os.path.join(ES_OUTPUT_DIR, out_name)
    os.makedirs(ES_OUTPUT_DIR, exist_ok=True)
    with open(es_out_path, "w", encoding="utf-8") as f:
        f.write(es_compiled)

    back_label = f" (back-in-time d{day_offset})" if is_back_in_time else ""
    print(f"  ✓ {out_path} & {es_out_path}  [puzzle #{puzzle_num}{back_label}]")
    return True


def export_published_puzzle_archive(
    game_cfg,
    today_puzzle_num,
    output_dir=None,
    force=False,
):
    """
    Export compact JSON payloads to `games/puzzles/{game_id}/p{N}.json` for every
    published puzzle `1 <= N <= today_puzzle_num`.

    Never exports future puzzles (`N > today_puzzle_num`) and removes any stale
    `p{M}.json` with `M > today_puzzle_num` in the game's archive directory.
    """
    game_id = game_cfg["id"]
    loader = GAME_LOADERS.get(game_id)
    if not loader or today_puzzle_num is None or int(today_puzzle_num) < 1:
        return {"written": 0, "skipped": 0, "removed": 0}

    max_published = int(today_puzzle_num)
    base_out_dir = output_dir if output_dir is not None else OUTPUT_DIR
    archive_dir = os.path.join(base_out_dir, "puzzles", game_id)
    os.makedirs(archive_dir, exist_ok=True)

    # Remove any stale future puzzle files (N > max_published)
    removed = 0
    for fname in os.listdir(archive_dir):
        m = re.fullmatch(r"p(\d+)\.json", fname)
        if m and int(m.group(1)) > max_published:
            os.remove(os.path.join(archive_dir, fname))
            removed += 1

    written = 0
    skipped = 0
    for pnum in range(1, max_published + 1):
        out_file = os.path.join(archive_dir, f"p{pnum}.json")
        if not force and os.path.isfile(out_file):
            skipped += 1
            continue
        game_data, _ = loader(pnum)
        if game_data is None:
            continue
        payload = {
            "puzzleNum": pnum,
            "puzzleId": pnum,
            "data": game_data,
        }
        with open(out_file, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        written += 1

    return {"written": written, "skipped": skipped, "removed": removed}


# ─────────────────────────────────────────────────────────────
# Entry point
# ─────────────────────────────────────────────────────────────
def main():
    parser = argparse.ArgumentParser(description="Playmaker Game Compiler")
    parser.add_argument("--offset", type=int, default=0, help="Offset today's date by N days.")
    parser.add_argument(
        "--puzzle", type=int, default=0, help="Force a specific puzzle index (1-indexed)."
    )
    parser.add_argument("--random", action="store_true", help="Compile a random puzzle.")
    parser.add_argument(
        "--max-back-days", type=int, default=7, help="Number of past days to compile (default 7)."
    )
    parser.add_argument(
        "--game", type=str, default="", help="Compile only this game id (default: all)."
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Force recompiling existing puzzle-numbered _p{N}.html archive files.",
    )
    args = parser.parse_args()

    # Load games registry
    if not os.path.exists(GAMES_JSON):
        print(f"ERROR: {GAMES_JSON} not found.")
        return

    with open(GAMES_JSON, "r", encoding="utf-8") as f:
        all_games = json.load(f)

    games = all_games
    if args.game:
        games = [g for g in all_games if g["id"] == args.game]
        if not games:
            print(f"ERROR: Game id '{args.game}' not found in {GAMES_JSON}.")
            return

    # Base default launch date: 2026-07-27 is Day 1 (Puzzle #1)
    DEFAULT_LAUNCH_DATE = datetime(2026, 7, 27)
    schedule_ledger = load_schedule_ledger()
    if schedule_ledger:
        print(f"📖 Loaded schedule ledger ({len(schedule_ledger)} dates mapped)")

    cycle_days_by_game = load_game_cycle_days(games=all_games)

    # Determine (chronological_puzzle_num, content_puzzle_id) for target date and game
    def puzzle_for_offset(off, launch_date_str="", game_id="", cycle_days=None):
        target_date = datetime.today() + timedelta(days=args.offset - off)
        date_str = target_date.strftime("%Y-%m-%d")
        today_str = datetime.today().strftime("%Y-%m-%d")
        if cycle_days is None and game_id:
            cycle_days = cycle_days_by_game.get(game_id, TOTAL_DAYS)
        effective_cycle = int(cycle_days) if cycle_days and int(cycle_days) > 0 else TOTAL_DAYS

        if args.random:
            rand_p = rand_mod.randint(1, effective_cycle)
            return rand_p, rand_p
        if args.puzzle > 0:
            p = args.puzzle - off
            if p < 1:
                return None, None
            return p, p

        # 1. Chronological puzzle number (always strictly linear by days from launch)
        launch_dt = (
            datetime.strptime(launch_date_str, "%Y-%m-%d")
            if launch_date_str
            else DEFAULT_LAUNCH_DATE
        )
        days_diff = (target_date.date() - launch_dt.date()).days
        if days_diff < 0:
            return None, None
        chrono_pnum = (days_diff % effective_cycle) + 1

        # 2. Content puzzle ID:
        # For past and today (date_str <= today_str): strictly maintain historical puzzle content.
        # For future dates (date_str > today_str): pull contextual matchday / rotation from schedule ledger.
        content_id = chrono_pnum
        if date_str > today_str and schedule_ledger and date_str in schedule_ledger:
            ledger_content = schedule_ledger[date_str].get("puzzles", {}).get(game_id)
            if ledger_content is not None:
                content_id = ledger_content

        return chrono_pnum, content_id

    max_back = args.max_back_days

    print(f"\n=== Playmaker Compiler — {datetime.today().strftime('%Y-%m-%d')} ===")
    print(f"Compiling {len(games)} game(s), today + {max_back} back-in-time days\n")

    # Export standalone player and club libraries
    export_static_libraries()
    unresolved_entities = verify_puzzle_entity_integrity(ROOT_DIR)
    if unresolved_entities:
        print(f"  ⚠️ Entity integrity warnings: {unresolved_entities}")
    else:
        print(
            "  ✓ Entity integrity check passed: 100% of puzzle answers resolve to exported catalog IDs"
        )

    for game_cfg in games:
        gid = game_cfg["id"]

        # Skip games not yet ready unless explicitly requested via --game
        if game_cfg.get("status") == "coming_soon" and not args.game:
            print(f"── {game_cfg['name']} ({gid}) — SKIPPED (coming soon)\n")
            continue

        print(f"── {game_cfg['name']} ({gid}) ──")

        # Today (offset 0)
        g_launch = game_cfg.get("launchDate", "")
        g_cycle_days = game_cfg.get("cycleDays", TOTAL_DAYS)
        pnum_today, content_today = puzzle_for_offset(
            0, g_launch, game_id=gid, cycle_days=g_cycle_days
        )
        if pnum_today is not None:
            today_puzzle_date = (datetime.today() + timedelta(days=args.offset)).strftime(
                "%Y-%m-%d"
            )
            compile_game(
                game_cfg,
                pnum_today,
                day_offset=0,
                max_back_days=max_back,
                content_puzzle_id=content_today,
                all_games=all_games,
                force=args.force,
                puzzle_date=today_puzzle_date,
            )

        # Back-in-time files
        for d in range(1, max_back + 1):
            pnum_past, content_past = puzzle_for_offset(
                d, g_launch, game_id=gid, cycle_days=g_cycle_days
            )
            if pnum_past is None:
                out_name = f"{gid}_d{d}.html"
                out_path = os.path.join(OUTPUT_DIR, out_name)
                if os.path.exists(out_path):
                    os.remove(out_path)
                es_out_path = os.path.join(ES_OUTPUT_DIR, out_name)
                if os.path.exists(es_out_path):
                    os.remove(es_out_path)
                continue
            past_puzzle_date = (datetime.today() + timedelta(days=args.offset - d)).strftime(
                "%Y-%m-%d"
            )
            compile_game(
                game_cfg,
                pnum_past,
                day_offset=d,
                max_back_days=max_back,
                content_puzzle_id=content_past,
                all_games=all_games,
                force=args.force,
                puzzle_date=past_puzzle_date,
            )

        # Export published-only compact JSON archive (1 <= N <= today_puzzle_num)
        if pnum_today is not None:
            archive_stats = export_published_puzzle_archive(
                game_cfg,
                pnum_today,
                output_dir=OUTPUT_DIR,
                force=args.force,
            )
            print(
                f"  ✓ games/puzzles/{gid}/p1..p{pnum_today}.json "
                f"(written={archive_stats['written']}, cached={archive_stats['skipped']}, "
                f"pruned={archive_stats['removed']})"
            )

        print()

    build_base_date = (datetime.now(timezone.utc) + timedelta(days=args.offset)).date()
    is_full_build = not (args.game or args.offset != 0 or args.puzzle > 0 or args.random)
    if is_full_build:
        # Regenerate llms.txt, EN/ES homepage GEO surfaces, legal footers, and sitemap.xml deterministically
        geo_outputs = build_geo_surfaces.generate_all_geo_surfaces(all_games, ROOT_DIR)
        sync_service_worker_and_homepages(ROOT_DIR, ASSET_VERSION)
        sitemap_path = generate_sitemap_xml(
            all_games, ROOT_DIR, build_date=build_base_date.isoformat()
        )
        print(
            f"✓ Regenerated GEO surfaces: {geo_outputs['llms']}, "
            f"{geo_outputs['en_home']}, {geo_outputs['es_home']}"
        )
        print(f"✓ Synced sw.js and homepages to ASSET_VERSION={ASSET_VERSION}")
        print(f"✓ Regenerated sitemap: {sitemap_path}")
    else:
        print(
            "ℹ Skipping hub, legal footer, and sitemap rewrites (partial/custom build flags active)"
        )

    # Regenerate bilingual league hubs, evergreen guides, trivia banks, and yesterday answer hubs
    hub_outputs = build_content_hubs.generate_all_content_hubs(
        ROOT_DIR,
        puzzle_for_offset_fn=puzzle_for_offset,
        build_date=build_base_date,
    )
    print(f"✓ Regenerated {len(hub_outputs)} bilingual content hubs, trivia banks, and answer hubs")

    print("=== Compilation complete ===\n")


if __name__ == "__main__":
    main()

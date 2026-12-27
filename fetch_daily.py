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
import hashlib
import csv
import math
import html as html_lib
import argparse
import random as rand_mod
from datetime import date, datetime, timedelta, UTC
from functools import lru_cache
from scripts.alias_utils import (
    build_normalized_club_alias_map,
    load_aliases_config,
    get_club_alias_map,
    get_config_path,
    clean_career_transfers,
    canonicalize_club_key,
    canonicalize_country,
    is_numeric_entity_id,
    make_custom_club_id,
    make_custom_player_id,
    normalize_entity_id,
    normalize_search_text,
)
from scripts.jsonld_graph import (
    CURATED_LEAGUE_MODE_ROUTES,
    get_manifest_lastmod,
    get_stable_file_lastmod,
)
from scripts.name_normalization import (
    dedupe_canonical_names,
    dedupe_canonical_records,
    normalize_player_name,
    prefer_canonical_display_name,
    strip_invisible_chars,
)
from scripts.nationality_utils import get_flag_emoji
from scripts.player_catalog_cache import (
    get_player_catalog_cache_key,
    load_cached_club_catalog_index,
    load_cached_club_catalog_snapshot,
    load_canonical_player_indexes,
    load_sorted_canonical_all_players,
)
from scripts import build_geo_surfaces, build_offline_pages
from scripts.schedule_resolver import (
    DEFAULT_LAUNCH_DATE as SHARED_DEFAULT_LAUNCH_DATE,
    LEDGER_CUTOVER_DATE,
    resolve_puzzle_ids,
)
from more_or_less_generator import generate_more_or_less_puzzle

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
            with open(path, encoding="utf-8") as f:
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


TEMPLATES_DIR = "templates"
PARTIALS_DIR = os.path.join(TEMPLATES_DIR, "partials")
OUTPUT_DIR = "games"
CATALOG_DIR = os.path.join(OUTPUT_DIR, "catalog")
ES_OUTPUT_DIR = os.path.join("es", "games")
PT_OUTPUT_DIR = os.path.join("pt", "games")
from scripts.i18n_pt import PT_PILOT_GAME_IDS  # noqa: E402

LEDGER_FILE = os.path.join("data", "puzzle_schedule_ledger.json")
SEO_METADATA_FILE = os.path.join("data", "seo_metadata.json")
ASSET_VERSION = "142"
CATALOG_SEED_LIMIT = 500
CATALOG_SPLIT_THRESHOLD = 800
CATALOG_SCHEMA_VERSION = 1
CATALOG_BUILD_MANIFEST_FILE = os.path.join("data", "catalog_build_manifest.json")
ALL_PLAYERS_FILE = "all_players.json"
ALL_CLUBS_FILE = "all_clubs.json"
ALIASES_CONFIG_FILE = os.path.join("data", "aliases_config.json")


def load_inline_consent_init_code(root_dir=ROOT_DIR):
    """Reads games/footy-consent-init.min.js and defensively escapes closing script tags."""
    min_path = os.path.join(root_dir, "games", "footy-consent-init.min.js")
    with open(min_path, encoding="utf-8") as f:
        code = f.read().strip()
    return re.sub(r"</(script)", r"<\/\1", code, flags=re.IGNORECASE)


def render_inline_consent_init_tag(root_dir=ROOT_DIR):
    """Returns the marked inline <script data-footy-consent-init> tag."""
    return f"<script data-footy-consent-init>{load_inline_consent_init_code(root_dir)}</script>"


def inject_inline_consent_init(html_text, root_dir=ROOT_DIR):
    """Replaces external or existing inline consent-init script tags with the current minified snippet."""
    inline_tag = render_inline_consent_init_tag(root_dir)
    pattern = re.compile(
        r'<script\b[^>]*\bsrc=["\'](?:\.\./|/)*games/footy-consent-init\.js(?:\?v=[^"\']*)?["\'][^>]*></script>'
        r"|<script\b[^>]*\bdata-footy-consent-init\b[^>]*>.*?</script>",
        flags=re.IGNORECASE | re.DOTALL,
    )
    return pattern.sub(lambda _m: inline_tag, html_text, count=1)


def load_inline_route_prefetch_code(root_dir=ROOT_DIR):
    """Reads games/footy-route-prefetch.min.js and defensively escapes closing script tags."""
    min_path = os.path.join(root_dir, "games", "footy-route-prefetch.min.js")
    with open(min_path, encoding="utf-8") as f:
        code = f.read().strip()
    return re.sub(r"</(script)", r"<\/\1", code, flags=re.IGNORECASE)


def render_inline_route_prefetch_tag(root_dir=ROOT_DIR):
    """Returns the marked inline <script data-footy-route-prefetch> tag."""
    return f"<script data-footy-route-prefetch>{load_inline_route_prefetch_code(root_dir)}</script>"


def inject_inline_route_prefetch(html_text, root_dir=ROOT_DIR):
    """Replaces existing inline route-prefetch script tag or inserts it in <head> after footy-ui.min.css."""
    inline_tag = render_inline_route_prefetch_tag(root_dir)
    existing_re = re.compile(
        r"<script\b[^>]*\bdata-footy-route-prefetch\b[^>]*>.*?</script>",
        flags=re.IGNORECASE | re.DOTALL,
    )
    if existing_re.search(html_text):
        return existing_re.sub(lambda _m: inline_tag, html_text, count=1)
    css_re = re.compile(
        r'(<link\b[^>]*href=["\'][^"\']*footy-ui\.min\.css(?:\?v=[^"\']*)?["\'][^>]*/?>)',
        flags=re.IGNORECASE,
    )
    if css_re.search(html_text):
        return css_re.sub(lambda m: f"{m.group(1)}\n    {inline_tag}", html_text, count=1)
    return re.sub(
        r"</head>", lambda _m: f"    {inline_tag}\n</head>", html_text, count=1, flags=re.IGNORECASE
    )


def _compact_inline_css(css_text):
    """Losslessly compacts inline CSS inside <style> blocks without altering selectors or property spacing."""
    css = re.sub(r"/\*.*?\*/", "", css_text, flags=re.DOTALL)
    css = re.sub(r"\s+", " ", css)
    css = re.sub(r"\s*([{};>~])\s*", r"\1", css)
    return css.replace(";}", "}").strip()


def compact_compiled_game_html(html_text):
    """Losslessly compacts compiled game HTML (strips non-marker HTML comments outside scripts/styles, compacts JSON-LD, inline <style>, daily-game-data JSON, and inter-line tag whitespace)."""
    parts = re.split(
        r"(<script\b[^>]*>.*?</script>|<style\b[^>]*>.*?</style>)",
        html_text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    out = []
    for idx, part in enumerate(parts):
        if idx % 2 == 1:
            # Compact JSON-LD, inline <style>, and daily-game-data blocks safely; leave executable scripts untouched
            ld_match = re.fullmatch(
                r'(<script\b[^>]*\btype=["\']application/ld\+json["\'][^>]*>)(.*?)(</script>)',
                part,
                flags=re.IGNORECASE | re.DOTALL,
            )
            if ld_match:
                try:
                    compact_json = json.dumps(
                        json.loads(ld_match.group(2)),
                        ensure_ascii=False,
                        separators=(",", ":"),
                    )
                    out.append(f"{ld_match.group(1)}{compact_json}{ld_match.group(3)}")
                    continue
                except Exception:
                    pass
            style_match = re.fullmatch(
                r"(<style\b[^>]*>)(.*?)(</style>)",
                part,
                flags=re.IGNORECASE | re.DOTALL,
            )
            if style_match:
                out.append(
                    f"{style_match.group(1)}{_compact_inline_css(style_match.group(2))}{style_match.group(3)}"
                )
                continue
            data_match = re.fullmatch(
                r'(<script\b[^>]*\bid=["\']daily-game-data["\'][^>]*>)(.*?)(</script>)',
                part,
                flags=re.IGNORECASE | re.DOTALL,
            )
            if data_match:
                lines = []
                for raw_line in data_match.group(2).splitlines():
                    s = raw_line.strip()
                    if not s:
                        continue
                    cm = re.fullmatch(r"(const\s+[A-Z0-9_]+\s*=\s*)([{\[].+);", s)
                    if cm:
                        try:
                            val = _escape_inline_script_json(
                                json.dumps(
                                    json.loads(cm.group(2)),
                                    ensure_ascii=False,
                                    separators=(",", ":"),
                                )
                            )
                            s = f"{cm.group(1)}{val};"
                        except Exception:
                            pass
                    lines.append(s)
                sep = "" if lines and all(line.endswith(";") for line in lines) else "\n"
                out.append(f"{data_match.group(1)}{sep.join(lines)}{data_match.group(3)}")
                continue
            out.append(part)
        else:
            cleaned = re.sub(
                r"<!--(?!\s*GEO:).*?-->",
                "",
                part,
                flags=re.DOTALL,
            )
            cleaned = re.sub(r">[ \t]*\n\s*<", "><", cleaned)
            cleaned = re.sub(r"\s*\n\s*", " ", cleaned)
            cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
            cleaned = re.sub(r" +(/?>)", r"\1", cleaned)
            cleaned = re.sub(
                r"(<(?:html|head|body|title|p|h[1-6]|ul|ol|li|dl|dt|dd|summary|details|div|section|article|header|footer|main|nav|table|thead|tbody|tr|td|th|form|fieldset|figure|figcaption|blockquote)\b[^>]*>)\s+",
                r"\1",
                cleaned,
                flags=re.IGNORECASE,
            )
            cleaned = re.sub(
                r"\s+(</(?:html|head|body|title|p|h[1-6]|ul|ol|li|dl|dt|dd|summary|details|div|section|article|header|footer|main|nav|table|thead|tbody|tr|td|th|form|fieldset|figure|figcaption|blockquote)>)",
                r"\1",
                cleaned,
                flags=re.IGNORECASE,
            )
            cleaned = cleaned.strip()
            cleaned = re.sub(
                r"(?<=>)(<link\s+rel=\"(?:stylesheet|modulepreload)\"\s+href=\"[^\"]*games/(?:footy-ui\.min\.css|chunks/)[^\"]*\"[^>]*/?>)",
                r"\n\1",
                cleaned,
            )
            cleaned = re.sub(
                r"(<link\s+rel=\"(?:stylesheet|modulepreload)\"\s+href=\"[^\"]*games/(?:footy-ui\.min\.css|chunks/)[^\"]*\"[^>]*/?>)(?=<)",
                r"\1\n",
                cleaned,
            )
            out.append(cleaned)
    return "".join(out)


if __name__ == "__main__":
    sys.modules.setdefault("fetch_daily", sys.modules[__name__])

from scripts import build_content_hubs
from scripts.i18n_es import DEMONYM_EN_TO_ES, localize_anyone_but_label_es  # noqa: F401


def load_seo_metadata(path=None):
    """Loads the bilingual SEO metadata and JSON-LD registry from data/seo_metadata.json."""
    return build_geo_surfaces.load_seo_metadata(path=path, strict=True)


def _escape_attr_value(value, quote='"'):
    escaped = html_lib.escape(str(value), quote=False)
    if quote == '"':
        return escaped.replace('"', "&quot;")
    return escaped.replace("'", "&#x27;")


def _remove_meta_tag(head_html, attr_name, attr_val):
    """Removes any existing <meta attr_name="attr_val" ...> tag from head_html."""

    def _strip_match(match):
        tag = match.group(0)
        if re.search(
            rf'\b{re.escape(attr_name)}\s*=\s*(["\']){re.escape(attr_val)}\1',
            tag,
            flags=re.IGNORECASE,
        ):
            return ""
        return tag

    return re.sub(r"[ \t]*<meta\b[^>]*>[ \t]*\r?\n?", _strip_match, head_html, flags=re.IGNORECASE)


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


def build_game_jsonld_from_registry(
    game_id, lang="en", seo_metadata=None, games=None, date_modified=None
):
    """Builds the canonical Organization, WebSite, VideoGame, BreadcrumbList, HowTo, and FAQPage JSON-LD @graph from data/seo_metadata.json."""
    return build_geo_surfaces.build_game_jsonld_from_registry(
        game_id,
        lang=lang,
        seo_metadata=seo_metadata,
        games=games,
        date_modified=date_modified,
    )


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
    prefix = "Arquivo" if lang == "pt" else ("Archivo" if lang == "es" else "Archive")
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
        if entry.get("keywords"):
            head_html = _set_or_insert_meta_tag(
                head_html,
                "name",
                "keywords",
                entry["keywords"],
                insert_after_pattern=r'<meta\b[^>]*name\s*=\s*["\']description["\'][^>]*>',
            )
        elif lang == "es":
            head_html = _remove_meta_tag(head_html, "name", "keywords")
        head_html = _set_or_insert_meta_tag(
            head_html,
            "property",
            "og:site_name",
            "Playmaker",
            insert_after_pattern=r'<meta\b[^>]*property\s*=\s*["\']og:title["\'][^>]*>',
        )
        head_html = _set_or_insert_meta_tag(
            head_html, "property", "og:description", entry["og_description"]
        )
        head_html = _set_or_insert_meta_tag(head_html, "property", "og:url", entry["og_url"])
        og_image_url = (
            entry.get("og_image")
            or entry.get("twitter_image")
            or (f"https://playmaker.best/assets/og/game-{game_id}-{lang}.png")
        )
        head_html = _set_or_insert_meta_tag(head_html, "property", "og:image", og_image_url)
        head_html = _set_or_insert_meta_tag(
            head_html, "property", "og:image:secure_url", og_image_url
        )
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
            entry.get("twitter_image") or og_image_url,
            insert_after_pattern=r'<meta\b[^>]*name\s*=\s*["\']twitter:description["\'][^>]*>',
        )
        head_html = _set_or_insert_meta_tag(
            head_html,
            "name",
            "twitter:image:alt",
            entry.get("twitter_image_alt") or entry["og_image_alt"],
            insert_after_pattern=r'<meta\b[^>]*name\s*=\s*["\']twitter:image["\'][^>]*>',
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


def _rewrite_lang_switcher_archive_hrefs(html, game_id, day_offset):
    """Preserve _d{N}.html archive suffix on static #lang-switcher links when day_offset > 0."""
    if not day_offset or int(day_offset) <= 0:
        return html
    offset_int = int(day_offset)
    href_re = re.compile(rf'href="(/(?:es|pt))?/games/{re.escape(game_id)}\.html"')

    def _replace_switcher(match):
        return href_re.sub(rf'href="\1/games/{game_id}_d{offset_int}.html"', match.group(0))

    return re.sub(
        r'<div\b[^>]*\bid="lang-switcher"[^>]*>.*?</div>',
        _replace_switcher,
        html,
        count=1,
        flags=re.DOTALL | re.IGNORECASE,
    )


def _inject_pt_pilot_head_and_switcher(html, game_id, lang="en", day_offset=0):
    """Adds hreflang="pt-BR" and the PT link in #lang-switcher strictly for the 6 PT pilot games."""
    if game_id not in PT_PILOT_GAME_IDS:
        return html

    pt_canonical = f"https://playmaker.best/pt/games/{game_id}.html"
    if 'hreflang="pt-BR"' not in html:
        html = re.sub(
            r'(<link\s+rel="alternate"\s+hreflang="es"\s+href="[^"]+"\s*/?>)',
            rf'\1\n    <link rel="alternate" hreflang="pt-BR" href="{pt_canonical}"/>',
            html,
            count=1,
            flags=re.IGNORECASE,
        )

    suffix = f"_d{int(day_offset)}" if (day_offset and int(day_offset) > 0) else ""
    pt_href = f"/pt/games/{game_id}{suffix}.html"
    active_cls = "px-2 py-0.5 rounded transition-all bg-accent/20 text-accent font-bold shadow-sm"
    idle_cls = "px-2 py-0.5 rounded transition-all text-on-surface-variant hover:text-white"
    pt_cls = active_cls if lang == "pt" else idle_cls
    pt_title = (
        "Mudar para Português"
        if lang == "pt"
        else ("Cambiar a Portugués" if lang == "es" else "Switch to Portuguese")
    )
    pt_label = "PT" if lang == "pt" else '<span lang="pt-BR">PT</span>'

    def _update_switcher(match):
        block = match.group(0)
        if f"/pt/games/{game_id}" in block:
            return block
        pt_snippet = (
            '\n                <span class="text-white/20 text-[10px] select-none">|</span>\n'
            f'                <a href="{pt_href}" onclick="if(typeof FootyI18n!==\'undefined\')FootyI18n.setLang(\'pt\')" class="{pt_cls}" title="{pt_title}" hreflang="pt-BR">{pt_label}</a>\n'
        )
        return block[:-6] + pt_snippet + "            </div>"

    return re.sub(
        r'<div\b[^>]*\bid="lang-switcher"[^>]*>.*?</div>',
        _update_switcher,
        html,
        count=1,
        flags=re.DOTALL | re.IGNORECASE,
    )


def localize_for_portuguese(
    html, game_cfg, puzzle_num, is_back_in_time, all_games=None, day_offset=0
):
    """
    Transforms English compiled HTML into a localized Brazilian Portuguese (pt-BR) pilot game page:
    - lang="pt-BR", canonical URL, and <head> metadata + JSON-LD from data/seo_metadata.json
    - Assets and scripts mapped to ../../ relative depth + footy-i18n.pt.min.js + ../manifest.json
    - Strict 3-way hreflang (en, es, pt-BR, x-default) and EN | ES | PT switcher with PT active
    - Pre-rendered PT-BR UI text, GEO blocks, and sibling pilot links
    """
    game_id = game_cfg["id"]
    seo_metadata = load_seo_metadata()

    head_end_match = re.search(r"</head>", html, flags=re.IGNORECASE)
    if head_end_match:
        head_html = html[: head_end_match.start()]
        pt_html = html[head_end_match.start() :]
    else:
        head_html = html
        pt_html = ""

    # 1. Localize <head>
    head_html = re.sub(r'<html\b([^>]*?)\blang="en"([^>]*?)>', r'<html\1lang="pt-BR"\2>', head_html)
    head_html = head_html.replace(
        f'<link rel="canonical" href="https://playmaker.best/games/{game_id}.html"',
        f'<link rel="canonical" href="https://playmaker.best/pt/games/{game_id}.html"',
    )
    head_html = head_html.replace('href="../assets/', 'href="../../assets/')
    head_html = head_html.replace('src="../assets/', 'src="../../assets/')
    head_html = head_html.replace('href="../games/', 'href="../../games/')
    head_html = head_html.replace('src="../games/', 'src="../../games/')
    head_html = head_html.replace("footy-i18n.en.min.js", "footy-i18n.pt.min.js")
    head_html = head_html.replace('href="../favicon.ico"', 'href="../../favicon.ico"')
    head_html = render_head_metadata_and_jsonld(
        head_html,
        game_id,
        lang="pt",
        seo_metadata=seo_metadata,
        puzzle_num=puzzle_num,
        day_offset=day_offset,
        is_back_in_time=is_back_in_time,
    )

    # 2. Update relative asset paths in <body> for 2-level depth (pt/games/)
    pt_html = pt_html.replace('href="../assets/', 'href="../../assets/')
    pt_html = pt_html.replace('src="../assets/', 'src="../../assets/')
    pt_html = pt_html.replace('href="../games/', 'href="../../games/')
    pt_html = pt_html.replace('src="../games/', 'src="../../games/')
    pt_html = pt_html.replace("footy-i18n.en.min.js", "footy-i18n.pt.min.js")
    pt_html = pt_html.replace('href="../favicon.ico"', 'href="../../favicon.ico"')
    pt_html = pt_html.replace('href="../about.html"', 'href="/pt/about.html"')
    pt_html = pt_html.replace('href="../contact.html"', 'href="/pt/contact.html"')
    pt_html = pt_html.replace('href="../privacy.html"', 'href="/pt/privacy.html"')
    pt_html = pt_html.replace('href="../terms.html"', 'href="/pt/terms.html"')
    pt_html = pt_html.replace('href="../report-bug.html"', 'href="/pt/report-bug.html"')
    pt_html = pt_html.replace('href="../"', 'href="/pt/"')
    pt_html = pt_html.replace('href="/"', 'href="/pt/"')

    # 3. Set active state on PT in #lang-switcher (and idle on EN/ES)
    active_cls = "px-2 py-0.5 rounded transition-all bg-accent/20 text-accent font-bold shadow-sm"
    idle_cls = "px-2 py-0.5 rounded transition-all text-on-surface-variant hover:text-white"

    def _normalize_pt_switcher(match):
        block = match.group(0)
        block = block.replace(active_cls, idle_cls)
        block = re.sub(
            r'(<a\s+href="/pt/games/[^"]+"[^>]*class=")[^"]*(")',
            rf"\1{active_cls}\2",
            block,
            count=1,
        )
        return block

    pt_html = re.sub(
        r'<div\b[^>]*\bid="lang-switcher"[^>]*>.*?</div>',
        _normalize_pt_switcher,
        pt_html,
        count=1,
        flags=re.DOTALL | re.IGNORECASE,
    )

    # 4. Localize visible HTML UI copy and attributes (strictly outside <script> and <head> blocks)
    ui_replacements = [
        # How to Play Modal content (all 6 PT-BR pilot games)
        # Top Transfers
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Uncover the top 10 most expensive transfer signings for today\'s featured club or nationality.</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Descubra as 10 contratações mais caras do clube ou nacionalidade em destaque hoje.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Search &amp; Guess:</strong> Type and select any footballer from the search bar. If they are among the top 10 record signings, their row is revealed and your score increases!</p>',
            '<p><strong class="text-on-background font-title">1. Buscar e Chutar:</strong> Digite e selecione qualquer jogador na barra de busca. Se ele estiver entre as 10 contratações recordes, sua linha é revelada e sua pontuação aumenta!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Free Clues &amp; Reveals:</strong> Click the lightbulb icon on any row to reveal transfer fee, year, and previous club clues. Click the eye icon to reveal the player if you are stuck.</p>',
            '<p><strong class="text-on-background font-title">2. Dicas e Revelações:</strong> Clique no ícone de lâmpada em qualquer linha para revelar valor da transferência, ano e clube anterior. Clique no ícone de olho para revelar o jogador se travar.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Lives &amp; VAR:</strong> Incorrect guesses deduct 1 life. If you believe your player belongs in the top 10 rankings, submit a VAR appeal for automated review.</p>',
            '<p><strong class="text-on-background font-title">3. Vidas e VAR:</strong> Palpites incorretos descontam 1 vida. Se você acredita que seu jogador pertence ao top 10, envie um recurso ao VAR para revisão automática.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Winning:</strong> Discover all 10 record signings before running out of lives to achieve a Mastermind victory!</p>',
            '<p><strong class="text-on-background font-title">4. Vitória:</strong> Descubra todas as 10 contratações recordes antes de ficar sem vidas para conquistar a vitória!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Database Scope:</strong> Covers confirmed senior incoming transfers in the modern era (2012–Present) sourced from official transfer records.</p>',
            '<p><strong class="text-on-background font-title">5. Base de Dados:</strong> Cobre transferências profissionais confirmadas na era moderna (2012–Presente) obtidas em registros oficiais.</p>',
        ),
        # Transfer Destination
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Retrace the featured footballer\'s career path club-by-club back to where it all began!</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Reconstrua a carreira do jogador em destaque clube por clube até onde tudo começou!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Reverse Chronology:</strong> Start at the player\'s most recent club and work backwards. For each step, identify the previous club they transferred from.</p>',
            '<p><strong class="text-on-background font-title">1. Ordem Cronológica Inversa:</strong> Comece pelo clube mais recente do jogador e volte no tempo. Em cada etapa, identifique o clube anterior de onde ele se transferiu.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Timeline Clues:</strong> Each card displays the transfer year and fee. The destination club is visible—your mission is to name the originating club.</p>',
            '<p><strong class="text-on-background font-title">2. Pistas da Linha do Tempo:</strong> Cada cartão exibe o ano e o valor da transferência. O clube de destino fica visível — sua missão é acertar o clube de origem.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Step Reveals:</strong> Stuck on a difficult club? Click the reveal icon to uncover the step and keep moving back in time.</p>',
            '<p><strong class="text-on-background font-title">3. Revelar Etapas:</strong> Travou em um clube difícil? Clique no ícone de revelar para descobrir a etapa e continuar voltando no tempo.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Lives:</strong> Incorrect club guesses deduct 1 life. The game ends if your lives reach 0.</p>',
            '<p><strong class="text-on-background font-title">4. Vidas:</strong> Palpites incorretos de clube descontam 1 vida. O jogo termina se suas vidas chegarem a 0.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Winning:</strong> Successfully navigate the player\'s entire career history from start to finish!</p>',
            '<p><strong class="text-on-background font-title">5. Vitória:</strong> Percorra com sucesso toda a trajetória do jogador do início ao fim!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">6. Database Scope:</strong> Covers verified paid permanent senior transfers updated to June 2026 (excludes loans and free transfers).</p>',
            '<p><strong class="text-on-background font-title">6. Base de Dados:</strong> Cobre transferências definitivas pagas verificadas atualizadas até junho de 2026 (exclui empréstimos e transferências livres).</p>',
        ),
        # Top Scorers
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Name the top 10 goalscorers for today\'s featured league and season.</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Nomeie os 10 maiores artilheiros da liga e temporada em destaque hoje.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Search &amp; Guess:</strong> Type and select players from the search bar. Any correct player in the top 10 rankings instantly populates their leaderboard row!</p>',
            '<p><strong class="text-on-background font-title">1. Buscar e Chutar:</strong> Digite e selecione jogadores na barra de busca. Qualquer acerto no top 10 preenche instantaneamente sua linha na tabela!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Free Clues &amp; Reveals:</strong> Click the lightbulb icon on any row to uncover nationality, club, and appearance hints. Click the eye icon to reveal the player if you are stuck.</p>',
            '<p><strong class="text-on-background font-title">2. Dicas e Revelações:</strong> Clique no ícone de lâmpada em qualquer linha para revelar dicas de nacionalidade, clube e jogos. Clique no ícone de olho para revelar o jogador se travar.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Lives &amp; VAR:</strong> Incorrect guesses deduct 1 life. If your player scored enough goals to qualify, appeal the decision via official VAR review.</p>',
            '<p><strong class="text-on-background font-title">3. Vidas e VAR:</strong> Palpites incorretos descontam 1 vida. Se o seu jogador marcou gols suficientes para entrar, recorra à revisão oficial do VAR.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Winning:</strong> Identify all 10 top goalscorers before running out of lives to clear the board!</p>',
            '<p><strong class="text-on-background font-title">4. Vitória:</strong> Identifique todos os 10 maiores artilheiros antes de ficar sem vidas para completar a tabela!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Database Scope:</strong> Includes official league goals scored across the designated season or tournament.</p>',
            '<p><strong class="text-on-background font-title">5. Base de Dados:</strong> Inclui gols oficiais marcados na liga durante a temporada ou torneio indicado.</p>',
        ),
        # Lin'em Up
        (
            '<strong class="text-white">Objective:</strong> Guess the 6 missing starting players (3 from each team) from today\'s featured historic football match.',
            '<strong class="text-white">Objetivo:</strong> Adivinhe os 6 titulares que faltam (3 de cada time) da partida histórica em destaque hoje.',
        ),
        (
            '<strong class="text-white">1. The Match:</strong> Every day features an iconic historic clash (Champions League Finals, El Clásicos, title deciders) with 22 starting players.',
            '<strong class="text-white">1. A Partida:</strong> Todo dia traz um confronto histórico marcante (Finais da Liga dos Campeões, clássicos, decisões de título) com 22 titulares.',
        ),
        (
            '<strong class="text-white">2. The Lineup:</strong> The starting 11 for both teams are displayed in their tactical positions. The 8 revealed players have their names displayed; the 3 missing players per team are displayed in blank.',
            '<strong class="text-white">2. A Escalação:</strong> Os 11 titulares de ambos os times aparecem em suas posições táticas. Os 8 jogadores revelados exibem seus nomes; os 3 faltantes por time aparecem em branco.',
        ),
        (
            '<strong class="text-white">3. Guessing:</strong> Type a footballer\'s name in the search bar. Guesses apply to both teams! Correct guesses slot in automatically with their name and position.',
            '<strong class="text-white">3. Palpites:</strong> Digite o nome de um jogador na barra de busca. Os palpites valem para os dois times! Acertos entram automaticamente com nome e posição.',
        ),
        (
            '<strong class="text-white">4. Win Condition:</strong> Identify all 6 missing starters before losing 5 lives.',
            '<strong class="text-white">4. Vitória:</strong> Identifique todos os 6 titulares que faltam antes de perder 5 vidas.',
        ),
        # Passport FC
        (
            '<p><strong class="text-on-background font-title">Goal:</strong> Fill today\'s club passport by collecting all 4 nationality stamps for the featured <strong class="text-on-background font-title">Anchor Club</strong>.</p>',
            '<p><strong class="text-on-background font-title">Objetivo:</strong> Complete o passaporte do clube hoje reunindo os 4 carimbos de nacionalidade do <strong class="text-on-background font-title">Clube-Base</strong> em destaque.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">1. Progressive Stamps:</strong> Name any qualifying footballer who played for today\'s anchor club and represented the designated nationality. Each destination unlocks once you solve the previous one!</p>',
            '<p><strong class="text-on-background font-title">1. Carimbos Progressivos:</strong> Nomeie qualquer jogador válido que atuou pelo clube-base de hoje e representou a nacionalidade pedida. Cada destino desbloqueia ao acertar o anterior!</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">2. Escalating Difficulty:</strong> The passport starts with major footballing nations (large talent pool) and ascends to <em>The Unicorn</em> — a rare nation with only 1 or 2 eligible legends in club history.</p>',
            '<p><strong class="text-on-background font-title">2. Dificuldade Crescente:</strong> O passaporte começa com grandes seleções (muitos jogadores elegíveis) e sobe até <em>O Unicórnio</em> — uma nacionalidade rara com apenas 1 ou 2 lendas na história do clube.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">3. Any Valid Player Works:</strong> If Barcelona &amp; France is active, you can name any French player who wore the Blaugrana shirt (e.g. Henry, Griezmann, Dembélé, Thuram, Umtiti, or Koundé).</p>',
            '<p><strong class="text-on-background font-title">3. Qualquer Jogador Válido Serve:</strong> Se o desafio for Barcelona e França, você pode citar qualquer francês que vestiu a camisa blaugrana (ex.: Henry, Griezmann, Dembélé, Thuram, Umtiti ou Koundé).</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">4. Lives &amp; VAR:</strong> Incorrect guesses deduct 1 life. If you believe your player qualifies, appeal the decision via official VAR review.</p>',
            '<p><strong class="text-on-background font-title">4. Vidas e VAR:</strong> Palpites incorretos descontam 1 vida. Se você acredita que seu jogador se qualifica, recorra à revisão oficial do VAR.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">5. Hints &amp; Skip:</strong> Reveal position clues if you need guidance, or skip ahead to the next destination without losing a life.</p>',
            '<p><strong class="text-on-background font-title">5. Dicas e Pular:</strong> Revele dicas de posição se precisar de ajuda, ou pule para o próximo destino sem perder vidas.</p>',
        ),
        (
            '<p><strong class="text-on-background font-title">6. Database Scope:</strong> Includes official senior club appearances and transfers since 1990 alongside verified historic legends throughout club history (updated to June 2026).</p>',
            '<p><strong class="text-on-background font-title">6. Base de Dados:</strong> Inclui jogos e transferências oficiais no profissional desde 1990 além de lendas históricas verificadas na história do clube (atualizado até junho de 2026).</p>',
        ),
        # More or Less
        (
            "<p><strong class=\"text-white font-title\">1. Goal:</strong> Compare the Anchor player's revealed stat against the Challenger player's hidden stat across 10 rounds.</p>",
            '<p><strong class="text-white font-title">1. Objetivo:</strong> Compare a estatística revelada do jogador Base com a estatística oculta do Desafiante ao longo de 10 rodadas.</p>',
        ),
        (
            '<p><strong class="text-white font-title">2. Pick More or Less:</strong> Choose whether the Challenger\'s stat is higher or lower (or use ↑/M and ↓/L on your keyboard).</p>',
            '<p><strong class="text-white font-title">2. Escolha Mais ou Menos:</strong> Decida se a estatística do Desafiante é maior ou menor (ou use ↑/M e ↓/L no teclado).</p>',
        ),
        (
            '<p><strong class="text-white font-title">3. Sliding Chain:</strong> After each reveal, the Challenger slides into the Anchor slot against a brand-new player and stat.</p>',
            '<p><strong class="text-white font-title">3. Corrente Deslizante:</strong> Após cada revelação, o Desafiante passa para a posição de Base contra um novo jogador e uma nova estatística.</p>',
        ),
        (
            '<p><strong class="text-white font-title">4. 5 Lives &amp; 10 Rounds:</strong> Every matchup has a clear winner with zero ties. Complete all 10 rounds before losing 5 lives!</p>',
            '<p><strong class="text-white font-title">4. 5 Vidas e 10 Rodadas:</strong> Todo duelo tem um vencedor claro, sem empates. Complete todas as 10 rodadas antes de perder 5 vidas!</p>',
        ),
        # Game Descriptions & Intro Copy
        (
            'Fill the transfers table below for the given club or nationality. Use the search bar to guess players. Only players from the search dropdown can be guessed. Use the hints (<span class="material-symbols-outlined text-xs inline-block align-middle text-accent" aria-hidden="true">lightbulb</span>) or reveal individual players if you are stuck!',
            'Preencha a tabela de transferências abaixo para o clube ou nacionalidade indicado. Use a barra de busca para chutar jogadores. Apenas jogadores da lista suspensa podem ser escolhidos. Use as dicas (<span class="material-symbols-outlined text-xs inline-block align-middle text-accent" aria-hidden="true">lightbulb</span>) ou revele jogadores individuais se travar!',
        ),
        (
            'Fill the scorers table below for the given league and season. Use the search bar to guess players. Only players from the search dropdown can be guessed. Use the hints (<span class="material-symbols-outlined text-xs inline-block align-middle text-accent" aria-hidden="true">lightbulb</span>) or reveal individual players if you are stuck!',
            'Preencha a tabela de artilheiros abaixo para a liga e temporada indicadas. Use a barra de busca para chutar jogadores. Apenas jogadores da lista suspensa podem ser escolhidos. Use as dicas (<span class="material-symbols-outlined text-xs inline-block align-middle text-accent" aria-hidden="true">lightbulb</span>) ou revele jogadores individuais se travar!',
        ),
        (
            "Guess each previous club in the player's career, starting from their most recent destination back to where it all began!",
            "Adivinhe cada clube anterior na carreira do jogador, começando do destino mais recente até onde tudo começou!",
        ),
        (
            "Name qualifying footballers across 4 progressive nationality tiers to fill today's club passport — from major talent pools down to rare 1-player unicorns.",
            "Nomeie jogadores elegíveis em 4 níveis progressivos de nacionalidade para preencher o passaporte do clube de hoje — de grandes seleções a raros unicórnios de 1 jogador.",
        ),
        (
            "Compare Verified Career Stats Across 10 Rounds",
            "Compare Estatísticas Verificadas de Carreira em 10 Rodadas",
        ),
        # H1 intent subtitles & modifiers (must precede short game titles via longest-first sort)
        ("Daily Football &amp; Soccer Transfer Quiz", "Quiz Diário de Transferências de Futebol"),
        ("Daily Football &amp; Soccer Career Path Quiz", "Quiz Diário de Carreira no Futebol"),
        ("Daily Football &amp; Soccer Top Scorers Quiz", "Quiz Diário de Artilheiros de Futebol"),
        (
            "Daily Missing 11 Football &amp; Soccer Lineup Quiz",
            "Quiz Diário de Escalações Históricas de Futebol",
        ),
        (
            "Daily Football &amp; Soccer Nationality Quiz",
            "Quiz Diário de Nacionalidades de Futebol",
        ),
        (
            "Daily Football &amp; Soccer Stats Higher or Lower Quiz",
            "Quiz Diário de Estatísticas de Futebol: Mais ou Menos",
        ),
        ("· Daily Football Transfer Quiz", "· Quiz Diário de Transferências"),
        ("· Football Career Path Quiz", "· Quiz Diário de Carreira"),
        ("· Daily Football Career Path Quiz", "· Quiz Diário de Carreira"),
        ("· Daily Football Top Scorers Quiz", "· Quiz Diário de Artilheiros"),
        ("· Missing XI Football Quiz", "· Quiz Diário de Escalações"),
        ("· Daily Football Starting XI Quiz", "· Quiz Diário de Escalações"),
        ("· Daily Football Nationality Quiz", "· Quiz Diário de Nacionalidades"),
        ("· Football Higher or Lower Quiz", "· Quiz de Futebol Mais ou Menos"),
        # Game titles (uppercase & title-case)
        (">TOP TRANSFERS<", ">TOP TRANSFERÊNCIAS<"),
        (">TRANSFER DESTINATION<", ">DESTINO DA TRANSFERÊNCIA<"),
        (">TOP SCORERS<", ">ARTILHEIROS<"),
        (">LIN'EM UP<", ">ESCALAÇÃO<"),
        (">PASSPORT FC<", ">PASSAPORTE FC<"),
        (">MORE OR LESS<", ">MAIS OU MENOS<"),
        ("Top Transfers", "Top Transferências"),
        ("Transfer Destination", "Destino da Transferência"),
        ("Top Scorers", "Artilheiros"),
        ("Club Connect", "Conexão de Clubes"),
        ("CLUB CONNECT", "CONEXÃO DE CLUBES"),
        ("Player Chain", "Cadeia de Jogadores"),
        ("PLAYER CHAIN", "CADEIA DE JOGADORES"),
        ("Played With", "Jogou Com"),
        ("PLAYED WITH", "JOGOU COM"),
        ("This &amp; That", "Isso e Aquilo"),
        ("THIS &amp; THAT", "ISSO E AQUILO"),
        ("This & That", "Isso e Aquilo"),
        ("Anyone But", "Qualquer Um Menos"),
        ("ANYONE BUT", "QUALQUER UM MENOS"),
        ("Lin'em Up", "Escalação"),
        ("Teammates", "Companheiros"),
        ("TEAMMATES", "COMPANHEIROS"),
        ("Passport FC", "Passaporte FC"),
        ("More or Less", "Mais ou Menos"),
        ("· Daily Football Transfer Quiz", "· Quiz Diário de Transferências"),
        ("· Daily Football Career Path Quiz", "· Quiz Diário de Carreira"),
        ("· Daily Football Top Scorers Quiz", "· Quiz Diário de Artilheiros"),
        ("· Daily Football Club Quiz", "· Quiz Diário de Clubes de Futebol"),
        ("· Daily Football Career Trivia", "· Trivia Diária de Carreiras no Futebol"),
        ("· Daily Guess the Player Quiz", "· Quiz Diário Adivinhe o Jogador"),
        ("· Daily Football Starting XI Quiz", "· Quiz Diário de Escalações"),
        ("· Daily Football Nationality Quiz", "· Quiz Diário de Nacionalidades"),
        ("· Daily Football Trivia Grid", "· Grade Diária de Trivia de Futebol"),
        ("· Daily Inverse Football Trivia", "· Trivia Inversa Diária de Futebol"),
        ("· Daily Football Teammates Photo Quiz", "· Quiz Diário de Fotos de Companheiros"),
        ("· Football Higher or Lower Quiz", "· Quiz de Futebol Mais ou Menos"),
        # Sub-headings & banners
        (
            "Top Modern Era Signings (2012–Present)",
            "Maiores Contratações da Era Moderna (2012–Presente)",
        ),
        ("Top Scorers per League &amp; Season", "Artilheiros por Liga e Temporada"),
        ("Top Scorers per League & Season", "Artilheiros por Liga e Temporada"),
        ("Career Path Challenge", "Desafio de Carreira"),
        ("Stamp The Club Passport", "Carimbe o Passaporte do Clube"),
        ("RECORD SIGNINGS FOR", "CONTRATAÇÕES RECORDES DE"),
        ("TOP 10 SCORERS IN", "TOP 10 ARTILHEIROS EM"),
        (">Player of the Day<", ">Jogador do Dia<"),
        (">TODAY'S CLUB PASSPORT<", ">PASSAPORTE DO CLUBE DE HOJE<"),
        ("Collect all 4 nationality stamps for", "Colecione os 4 carimbos de nacionalidade de"),
        ("STEP 1 — NAME A QUALIFYING FOOTBALLER:", "ETAPA 1 — NOMEIE UM JOGADOR ELEGÍVEL:"),
        ("The Nationality Ladder", "A Escada de Nacionalidades"),
        ("Large Pool &rarr; Rare Unicorn", "Grande Seleção &rarr; Unicórnio Raro"),
        ("Large Pool → Rare Unicorn", "Grande Seleção → Unicórnio Raro"),
        ("Complete Ladder &amp; Answers", "Escada Completa e Respostas"),
        ("Complete Ladder & Answers", "Escada Completa e Respostas"),
        (
            "Explore all eligible footballers who played for the anchor club for each nation.",
            "Explore todos os jogadores elegíveis que atuaram pelo clube-base em cada nacionalidade.",
        ),
        ("GAME COMPLETED", "JOGO CONCLUÍDO"),
        ("View Results", "Ver Resultados"),
        ("GUESS DESTINATION FOR STEP 1", "ADIVINHE O DESTINO DA ETAPA 1"),
        (
            "GUESS ANY MISSING STARTER FROM EITHER TEAM",
            "ADIVINHE QUALQUER TITULAR FALTANDO DE AMBOS OS TIMES",
        ),
        ("MATCH COMPLETED", "PARTIDA ENCERRADA"),
        (
            "Review all 22 starters from this historic clash below.",
            "Veja todos os 22 titulares deste confronto histórico abaixo.",
        ),
        ("VIEW RESULTS &amp; SHARE", "VER RESULTADOS E COMPARTILHAR"),
        ("VIEW RESULTS & SHARE", "VER RESULTADOS E COMPARTILHAR"),
        ("INCORRECT GUESSES", "PALPITES INCORRETOS"),
        ("Does the challenger have MORE or LESS?", "O desafiante tem MAIS ou MENOS?"),
        (
            "Keyboard: ↑ / M for More · ↓ / L for Less",
            "Teclado: ↑ / M para Mais · ↓ / L para Menos",
        ),
        (">ANCHOR<", ">BASE<"),
        (">CHALLENGER<", ">DESAFIANTE<"),
        (">Club Goals<", ">Gols por Clubes<"),
        (">International Caps<", ">Jogos pela Seleção<"),
        (">MORE<", ">MAIS<"),
        (">LESS<", ">MENOS<"),
        (">FINAL SCORE<", ">PLACAR FINAL<"),
        (">SUMMARY<", ">RESUMO<"),
        (">ROUND BREAKDOWN<", ">RESUMO POR RODADA<"),
        # Header / Footer links & global chrome
        ("DAILY ARCADE", "ARCADE DIÁRIO"),
        ("How to Play", "Como Jogar"),
        (">HOW TO PLAY<", ">COMO JOGAR<"),
        (">GOT IT<", ">ENTENDI<"),
        ("Give Up", "Desistir"),
        (">GIVE UP<", ">DESISTIR<"),
        ("Check VAR", "Revisar VAR"),
        ("Report Bug", "Reportar Erro"),
        ("Privacy Policy", "Política de Privacidade"),
        ("Terms &amp; Conditions", "Termos de Uso"),
        ("Cookie Preferences", "Preferências de Cookies"),
        ("ALL RIGHTS RESERVED.", "TODOS OS DIREITOS RESERVADOS."),
        (">About</a>", ">Sobre</a>"),
        (">Contact</a>", ">Contato</a>"),
        (">All Games</a>", ">Todos os Jogos</a>"),
        # Controls, counters, buttons & labels
        (">Prev<", ">Ant.<"),
        (">Next<", ">Próx.<"),
        ("PUZZLE #", "DESAFIO #"),
        ("Lives:&nbsp;", "Vidas:&nbsp;"),
        ("Lives:", "Vidas:"),
        (">LIVES<", ">VIDAS<"),
        (">SOLVED<", ">ACERTOS<"),
        ("+1 Life", "+1 Vida"),
        ("Pass &amp; Play", "Passar e Jogar"),
        ("Pass & Play", "Passar e Jogar"),
        ("Guessed:&nbsp;", "Acertos:&nbsp;"),
        ("Guessed:", "Acertos:"),
        ("Progress:&nbsp;", "Progresso:&nbsp;"),
        ("Progress:", "Progresso:"),
        ("Stamp:&nbsp;", "Carimbo:&nbsp;"),
        ("Stamp:", "Carimbo:"),
        ("Round ", "Rodada "),
        ("Score:&nbsp;", "Placar:&nbsp;"),
        ("Score:", "Placar:"),
        (">SOLVED<", ">ACERTOS<"),
        (">Guess player</label>", ">Adivinhar jogador</label>"),
        (">GUESS<", ">CHUTAR<"),
        (">SUBMIT<", ">ENVIAR<"),
        (">Skip<", ">Pular<"),
        (">Hint<", ">Dica<"),
        ("Position: Forward", "Posição: Atacante"),
        (">Loading...<", ">Carregando...<"),
        # Table headers
        (
            '<th scope="col" class="py-3 px-3">Player</th>',
            '<th scope="col" class="py-3 px-3">Jogador</th>',
        ),
        (
            '<th scope="col" id="th-club-header" class="py-3 px-3 hidden sm:table-cell">From Club</th>',
            '<th scope="col" id="th-club-header" class="py-3 px-3 hidden sm:table-cell">Clube de Origem</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 text-right">Fee</th>',
            '<th scope="col" class="py-3 px-3 text-right">Valor</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 text-center hidden md:table-cell">Year</th>',
            '<th scope="col" class="py-3 px-3 text-center hidden md:table-cell">Ano</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 text-right">Goals</th>',
            '<th scope="col" class="py-3 px-3 text-right">Gols</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 hidden sm:table-cell">Club</th>',
            '<th scope="col" class="py-3 px-3 hidden sm:table-cell">Clube</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 text-center hidden md:table-cell">Apps</th>',
            '<th scope="col" class="py-3 px-3 text-center hidden md:table-cell">Jogos</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 hidden lg:table-cell">Nationality</th>',
            '<th scope="col" class="py-3 px-3 hidden lg:table-cell">Nacionalidade</th>',
        ),
        (
            '<th scope="col" class="py-3 px-3 w-24 text-center">Actions</th>',
            '<th scope="col" class="py-3 px-3 w-24 text-center">Ações</th>',
        ),
        # Error messages
        (
            "Please select a player name from the dropdown.",
            "Por favor, selecione o nome de um jogador na lista.",
        ),
        (
            "Please select a club from the autocomplete list.",
            "Por favor, selecione um clube na lista suspensa.",
        ),
        (
            "Please select a footballer from the dropdown list.",
            "Por favor, selecione um jogador na lista suspensa.",
        ),
        (
            "Please pick a footballer from the dropdown.",
            "Por favor, escolha um jogador na lista suspensa.",
        ),
        (
            "Please pick a footballer from the dropdown list.",
            "Por favor, escolha um jogador na lista suspensa.",
        ),
        (
            "Please select a valid footballer from the list.",
            "Por favor, selecione um jogador válido na lista.",
        ),
        (
            "Please select a club from the dropdown.",
            "Por favor, selecione um clube na lista suspensa.",
        ),
        ("Hint: Nationality", "Dica: Nacionalidade"),
        ("<span>Nationality: ", "<span>Nacionalidade: "),
        ("<span>Position: ", "<span>Posição: "),
        (
            "Reveal Nationality or Position hints for the mystery player, or skip a tricky club combination without penalty.",
            "Revele dicas de Nacionalidade ou Posição do jogador misterioso, ou pule uma combinação difícil de clubes sem penalidade.",
        ),
        ("6. Database Scope:", "6. Base de Dados:"),
        ("Database Scope:", "Base de Dados:"),
        # Result modal
        (">COMPLETED<", ">CONCLUÍDO<"),
        (">LINEUPS SOLVED!<", ">ESCALAÇÕES COMPLETAS!<"),
        (">THE PLAYER WAS<", ">O JOGADOR ERA<"),
        (">ANCHOR CLUB<", ">CLUBE-BASE<"),
        (">Guessed</span>", ">Acertos</span>"),
        (">Found</span>", ">Encontrados</span>"),
        (">Steps</span>", ">Etapas</span>"),
        (">Score</span>", ">Placar</span>"),
        (">Streak</span>", ">Sequência</span>"),
        (">Best</span>", ">Recorde</span>"),
        (">Play Past Puzzles<", ">Jogar Desafios Anteriores<"),
        (">SHARE<", ">COMPARTILHAR<"),
        (">CLOSE<", ">FECHAR<"),
        # HTML Attributes (placeholder, aria-label, title, alt)
        (
            'placeholder="Type and select player name..."',
            'placeholder="Digite e selecione o jogador..."',
        ),
        ('placeholder="Type and select club..."', 'placeholder="Digite e selecione o clube..."'),
        ('placeholder="Search player..."', 'placeholder="Buscar jogador..."'),
        ('placeholder="Type footballer name..."', 'placeholder="Digite o nome do jogador..."'),
        ('placeholder="Type player name..."', 'placeholder="Digite o nome do jogador..."'),
        ('aria-label="Back to game lobby"', 'aria-label="Voltar ao lobby de jogos"'),
        ('aria-label="How to play instructions"', 'aria-label="Instruções de como jogar"'),
        ('aria-label="Report puzzle issue"', 'aria-label="Reportar problema no desafio"'),
        ('aria-label="Playmaker on Instagram"', 'aria-label="Playmaker no Instagram"'),
        ('aria-label="Playmaker on TikTok"', 'aria-label="Playmaker no TikTok"'),
        ('aria-label="Playmaker on YouTube"', 'aria-label="Playmaker no YouTube"'),
        ('aria-label="Close how to play modal"', 'aria-label="Fechar janela de como jogar"'),
        ('aria-label="Close modal"', 'aria-label="Fechar janela"'),
        (
            'aria-label="Game Guide and More Challenges"',
            'aria-label="Guia do jogo e mais desafios"',
        ),
        (
            'aria-label="Reveal this step (costs 1 life)"',
            'aria-label="Revelar esta etapa (custa 1 vida)"',
        ),
        ('aria-label="10-round progress"', 'aria-label="Progresso de 10 rodadas"'),
        ('title="Switch to English"', 'title="Mudar para Inglês"'),
        ('title="Cambiar a Español"', 'title="Mudar para Espanhol"'),
        ('title="How to play"', 'title="Como jogar"'),
        ('title="Report puzzle issue"', 'title="Reportar problema no desafio"'),
        ('title="Local 2-Player Pass &amp; Play"', 'title="2 Jogadores Locais (Passar e Jogar)"'),
        ('title="Local 2-Player Pass & Play"', 'title="2 Jogadores Locais (Passar e Jogar)"'),
        (
            'title="Daily puzzle number. Use arrows to play past puzzles!"',
            'title="Número do desafio diário. Use as setas para jogar desafios anteriores!"',
        ),
        (
            'title="Play previous puzzle (back in time)"',
            'title="Jogar desafio anterior (voltar no tempo)"',
        ),
        ('title="Play newer/today\'s puzzle"', 'title="Jogar desafio mais recente / de hoje"'),
        ('title="Play previous puzzle"', 'title="Jogar desafio anterior"'),
        ('title="Play newer puzzle"', 'title="Jogar desafio mais recente"'),
        ('title="Reveal this step (costs 1 life)"', 'title="Revelar esta etapa (custa 1 vida)"'),
        ('title="Skip this nationality stamp"', 'title="Pular este carimbo de nacionalidade"'),
        ('alt="Giphy GIF"', 'alt="GIF animado do Giphy"'),
        ('alt="Player celebration GIF"', 'alt="GIF de comemoração do jogador"'),
        ('alt="Anchor player portrait"', 'alt="Retrato do jogador base"'),
        ('alt="Challenger player portrait"', 'alt="Retrato do jogador desafiante"'),
        ('alt="Featured player portrait"', 'alt="Retrato do jogador em destaque"'),
    ]
    # Sort descending by source string length so multi-word phrases always match before shorter tokens.
    ui_replacements.sort(key=lambda pair: len(pair[0]), reverse=True)

    regex_pt_replacements = [
        (r">\s*TOP TRANSFERS\s*<", ">TOP TRANSFERÊNCIAS<"),
        (r">\s*TRANSFER DESTINATION\s*<", ">DESTINO DA TRANSFERÊNCIA<"),
        (r">\s*TOP SCORERS\s*<", ">ARTILHEIROS<"),
        (r">\s*LIN'EM UP\s*<", ">ESCALAÇÃO<"),
        (r">\s*PASSPORT FC\s*<", ">PASSAPORTE FC<"),
        (r">\s*MORE OR LESS\s*<", ">MAIS OU MENOS<"),
        (r">\s*HOW TO PLAY\s*<", ">COMO JOGAR<"),
        (r">\s*GOT IT\s*</button>", ">ENTENDI</button>"),
        (r">\s*CLOSE\s*</button>", ">FECHAR</button>"),
        (r">\s*SHARE\s*</button>", ">COMPARTILHAR</button>"),
        (
            r'<span class="material-symbols-outlined text-md" aria-hidden="true">share</span>\s*SHARE',
            '<span class="material-symbols-outlined text-md" aria-hidden="true">share</span> COMPARTILHAR',
        ),
        (r">\s*GUESS\s*</button>", ">CHUTAR</button>"),
        (r">\s*SUBMIT\s*</button>", ">ENVIAR</button>"),
        (r">\s*SUMMARY\s*</button>", ">RESUMO</button>"),
        (r">\s*GIVE UP\s*</button>", ">DESISTIR</button>"),
        (r">\s*GIVE UP\s*<", ">DESISTIR<"),
        (r">\s*LIVES\s*</span>", ">VIDAS</span>"),
        (r">\s*SOLVED\s*</span>", ">ACERTOS</span>"),
        (r">\s*([0-3])/3\s+FOUND\s*<", r">\1/3 ENCONTRADOS<"),
        (r">\s*([0-3])\s+MISSING\s*<", r">\1 FALTANDO<"),
        (r">\s*FT\s*</span>", ">FIM</span>"),
        (r">\s*MATCH\s+COMPLETED\s*<", ">PARTIDA ENCERRADA<"),
        (r">\s*THE\s+PLAYER\s+WAS\s*<", ">O JOGADOR ERA<"),
        (r">\s*ANCHOR\s+CLUB\s*<", ">CLUBE-BASE<"),
        (r">\s*INCORRECT\s+GUESSES\s*<", ">PALPITES INCORRETOS<"),
        (r">\s*GUESS\s+DESTINATION\s+FOR\s+STEP\s+1\s*<", ">ADIVINHE O DESTINO DA ETAPA 1<"),
        (r">\s*Loading\.\.\.\s*<", ">Carregando...<"),
        (r">\s*ANCHOR\s*<", ">BASE<"),
        (r">\s*CHALLENGER\s*<", ">DESAFIANTE<"),
        (r">\s*MORE\s*<", ">MAIS<"),
        (r">\s*LESS\s*<", ">MENOS<"),
        (r">\s*FINAL\s+SCORE\s*<", ">PLACAR FINAL<"),
        (r">\s*ROUND\s+BREAKDOWN\s*<", ">RESUMO POR RODADA<"),
        (r">\s*Club Goals\s*<", ">Gols por Clubes<"),
        (r">\s*International Caps\s*<", ">Jogos pela Seleção<"),
        (r">\s*Stamp The Club Passport\s*<", ">Carimbe o Passaporte do Clube<"),
        (r">\s*Career Path Challenge\s*<", ">Desafio de Carreira<"),
        (
            r">\s*Top Modern Era Signings \(2012–Present\)\s*<",
            ">Maiores Contratações da Era Moderna (2012–Presente)<",
        ),
        (
            r">\s*Top Scorers per League &amp; Season\s*<",
            ">Artilheiros por Liga e Temporada<",
        ),
        (r">\s*Top Scorers per League & Season\s*<", ">Artilheiros por Liga e Temporada<"),
        (
            r">\s*Review all 22 starters from this historic clash below\.\s*<",
            ">Veja todos os 22 titulares deste confronto histórico abaixo.<",
        ),
        (
            r">\s*Explore all eligible footballers who played for the anchor club for each nation\.\s*<",
            ">Explore todos os jogadores elegíveis que atuaram pelo clube-base em cada nacionalidade.<",
        ),
        (
            r">\s*Please select a footballer from the dropdown list\.\s*<",
            ">Por favor, selecione um jogador na lista suspensa.<",
        ),
        (r">\s*Round\s*<span", ">Rodada <span"),
    ]

    segments = _split_script_segments(pt_html)
    for idx in range(0, len(segments), 2):
        seg = segments[idx]
        for en_str, pt_str in ui_replacements:
            seg = seg.replace(en_str, pt_str)
        for pattern, rep in regex_pt_replacements:
            seg = re.sub(pattern, rep, seg)
        segments[idx] = seg
    pt_html = "".join(segments)

    # 5. Inject Portuguese GAME_NOTE and FootyI18n.setLang('pt') before MAX_BACK_DAYS
    safe_note_pt = game_cfg.get("note_pt", "").replace("\\", "\\\\").replace('"', '\\"')
    if safe_note_pt:
        pt_html = re.sub(
            r'const GAME_NOTE = ".*";', f'const GAME_NOTE = "{safe_note_pt}";', pt_html
        )

    pt_html = pt_html.replace(
        "const MAX_BACK_DAYS",
        "if (typeof FootyI18n !== 'undefined') FootyI18n.setLang('pt');\n        const MAX_BACK_DAYS",
    )

    # 6. Inject canonical PT-BR <article>, Quick Facts, How-To/FAQ, and sibling pilot links
    pt_html = build_geo_surfaces.inject_game_geo_blocks(
        pt_html, game_cfg, lang="pt", seo_metadata=seo_metadata
    )
    resolved_games = all_games if all_games is not None else load_all_games()
    pt_html = build_geo_surfaces.inject_game_static_links(
        pt_html, resolved_games, game_id, lang="pt"
    )

    full_pt = _inject_pt_pilot_head_and_switcher(
        head_html + pt_html, game_id, lang="pt", day_offset=day_offset
    )
    return full_pt


def generate_pt_manifest(root_dir=ROOT_DIR):
    """Writes pt/manifest.json for the staged Brazilian Portuguese PWA scope."""
    manifest = {
        "id": "/pt/",
        "name": "Playmaker | Trivia Diária de Futebol",
        "short_name": "Playmaker",
        "description": "Desafios diários gratuitos de transferências, carreiras, artilheiros, escalações e Passaporte FC.",
        "lang": "pt-BR",
        "start_url": "/pt/?utm_source=pwa&utm_medium=homescreen",
        "scope": "/pt/",
        "display": "standalone",
        "orientation": "portrait",
        "background_color": "#f8fafc",
        "theme_color": "#f8fafc",
        "categories": ["games", "sports", "trivia"],
        "icons": [
            {
                "src": "/assets/favicon-192.png",
                "sizes": "192x192",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": "/assets/favicon.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": "/assets/icon-maskable-192.png",
                "sizes": "192x192",
                "type": "image/png",
                "purpose": "maskable",
            },
            {
                "src": "/assets/icon-maskable-512.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "maskable",
            },
        ],
        "shortcuts": [
            {
                "name": "Top Transferências",
                "short_name": "Transferências",
                "description": "Adivinhe as 10 maiores contratações do clube ou seleção do dia.",
                "url": "/pt/games/top_transfers.html?utm_source=pwa&utm_medium=shortcut&utm_content=top_transfers",
                "icons": [
                    {"src": "/assets/favicon-192.png", "sizes": "192x192", "type": "image/png"}
                ],
            },
            {
                "name": "Escalação",
                "short_name": "Escalação",
                "description": "Monte os 11 titulares de uma partida histórica.",
                "url": "/pt/games/linem_up.html?utm_source=pwa&utm_medium=shortcut&utm_content=linem_up",
                "icons": [
                    {"src": "/assets/favicon-192.png", "sizes": "192x192", "type": "image/png"}
                ],
            },
            {
                "name": "Passaporte FC",
                "short_name": "Passaporte",
                "description": "Complete 4 níveis de nacionalidades verificadas por um grande clube.",
                "url": "/pt/games/passport_fc.html?utm_source=pwa&utm_medium=shortcut&utm_content=passport_fc",
                "icons": [
                    {"src": "/assets/favicon-192.png", "sizes": "192x192", "type": "image/png"}
                ],
            },
        ],
    }
    out_path = os.path.join(root_dir, "pt", "manifest.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")
    return out_path


def generate_pt_homepage(games, root_dir=ROOT_DIR, build_date=None):
    """Generates pt/index.html with zero-signup above-the-fold pilot games and Lusophone/LatAm hubs."""
    from scripts import build_content_hubs
    from scripts.jsonld_graph import (
        SITE_URL,
        build_breadcrumb_node,
        build_faq_node,
        build_item_list_node,
        build_organization_node,
        build_website_node,
        resolve_date_modified,
    )

    date_modified = resolve_date_modified(build_date)
    pilot_cards = [
        (
            "top_transfers",
            "Top Transferências",
            "Adivinhe as 10 maiores contratações em euros (€) de um clube ou seleção.",
            "payments",
            "accent",
        ),
        (
            "transfer_destination",
            "Destino da Transferência",
            "Reconstrua a carreira de um craque clube a clube em ordem inversa.",
            "route",
            "cyan",
        ),
        (
            "top_scorers",
            "Artilheiros",
            "Nomeie os 10 maiores goleadores das grandes ligas e clubes desde 2012.",
            "sports_soccer",
            "purple",
        ),
        (
            "club_connect",
            "Conexão de Clubes",
            "5 jogadores, 1 clube misterioso contratou todos. Adivinhe qual clube é.",
            "hub",
            "purple",
        ),
        (
            "player_chain",
            "Cadeia de Jogadores",
            "Adivinhe o Jogador Misterioso conectando uma cadeia crescente de clubes.",
            "link",
            "cyan",
        ),
        (
            "played_with",
            "Jogou Com",
            "5 companheiros revelados por jogos juntos. Descubra o craque misterioso.",
            "group",
            "amber",
        ),
        (
            "passport_fc",
            "Passaporte FC",
            "Complete 4 níveis de nacionalidades verificadas até O Unicórnio.",
            "badge",
            "cyan",
        ),
        (
            "this_and_that",
            "Isso e Aquilo",
            "Nomeie todos os jogadores que cumprem ambas as condições na grade diária.",
            "join_inner",
            "purple",
        ),
        (
            "anyone_but",
            "Qualquer Um Menos",
            "Trivia inversa: preencha 3 tabelas evitando o craque excluído do dia.",
            "person_off",
            "amber",
        ),
        (
            "linem_up",
            "Escalação",
            "Monte os 11 titulares de finais e clássicos inesquecíveis no campo tático.",
            "groups",
            "amber",
        ),
        (
            "teammates",
            "Companheiros",
            "Identifique 10 companheiros do craque do dia por fotos e clubes em comum.",
            "diversity_3",
            "cyan",
        ),
        (
            "more_or_less",
            "Mais ou Menos",
            "Compare valores de transferência, gols e marcas de carreira em 10 rodadas.",
            "swap_vert",
            "accent",
        ),
    ]
    faqs = [
        (
            "Os jogos diários do Playmaker em português são gratuitos?",
            "Sim. Todos os 12 modos diários em português rodam direto no navegador, 100% grátis e sem cadastro, com novo desafio todos os dias às 00:00 UTC.",
        ),
        (
            "De onde vêm os dados de transferências, artilheiros e clubes?",
            "Todos os valores em euros (€), carreiras, elencos do Brasileirão Série A e Copa Libertadores são verificados no Transfermarkt até junho de 2026.",
        ),
        (
            "Posso alternar entre Português, Inglês e Espanhol?",
            "Sim. Use o seletor EN | ES | PT no topo da página para alternar instantaneamente mantendo sua preferência salva no navegador.",
        ),
    ]

    canonical_url = f"{SITE_URL}/pt/"
    title = "Jogos Diários de Futebol Grátis em Português | Playmaker"
    description = (
        "Jogue 12 desafios diários grátis de trivia de futebol em português: Top Transferências, "
        "Artilheiros, Escalação, Passaporte FC, Jogou Com e Mais ou Menos."
    )
    jsonld_obj = {
        "@context": "https://schema.org",
        "@graph": [
            build_organization_node(games=games, lang="pt"),
            build_website_node(
                lang="pt",
                description=description,
                date_published="2026-06-01",
                date_modified=date_modified,
            ),
            {
                "@type": "WebApplication",
                "name": "Playmaker PT-BR",
                "url": canonical_url,
                "inLanguage": "pt-BR",
                "description": description,
                "applicationCategory": "GameApplication",
                "operatingSystem": "Web",
                "isAccessibleForFree": True,
                "dateModified": date_modified,
                "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
            },
            build_item_list_node(
                name="Jogos Diários de Futebol PT-BR",
                items=[(name, f"{SITE_URL}/pt/games/{gid}.html") for gid, name, *_ in pilot_cards],
                node_id=f"{canonical_url}#itemlist",
            ),
            build_breadcrumb_node(
                [("Início", canonical_url)], node_id=f"{canonical_url}#breadcrumb"
            ),
            build_faq_node(faqs),
        ],
    }

    head_html = build_content_hubs.render_head(
        "pt",
        title,
        description,
        "/pt/",
        "/",
        "/es/",
        "../",
        jsonld_obj,
        og_type="website",
        og_image_url=f"{SITE_URL}/assets/og/default-pt.png",
        og_image_alt="Playmaker — Trivia Diária de Futebol em Português",
        pt_path="/pt/",
    )
    header_html = build_content_hubs.render_header("pt", "../", "/", "/es/", pt_path="/pt/")
    footer_html = build_content_hubs.render_footer("pt", "../")

    game_cards_html = "\n".join(
        f"""                <a href="/pt/games/{gid}.html" class="glass-card rounded-2xl p-5 border border-white/10 hover:border-accent/40 transition-all flex flex-col justify-between gap-4 group">
                    <div class="space-y-2.5">
                        <div class="flex items-center justify-between gap-2">
                            <span class="font-mono text-[11px] uppercase tracking-widest fa-accent-{hue} font-bold">DESAFIO DIÁRIO</span>
                            <span class="w-9 h-9 rounded-xl flex items-center justify-center border fa-accent-badge-{hue}">
                                <span class="material-symbols-outlined text-[18px]" aria-hidden="true">{icon}</span>
                            </span>
                        </div>
                        <h2 class="font-headline text-2xl italic uppercase tracking-tight text-on-background group-hover:text-accent transition-colors">{html_lib.escape(name)}</h2>
                        <p class="font-body text-sm text-on-surface-variant leading-relaxed">{html_lib.escape(desc)}</p>
                    </div>
                    <div class="flex items-center justify-between pt-2 border-t border-white/5 font-mono text-xs font-bold text-accent uppercase tracking-wider">
                        <span>Jogar agora</span>
                        <span aria-hidden="true">→</span>
                    </div>
                </a>"""
        for gid, name, desc, icon, hue in pilot_cards
    )

    latam_cards_html = "\n".join(
        f"""                <a href="{href}" class="glass-card rounded-2xl p-5 border border-white/10 hover:border-accent/40 transition-colors flex flex-col justify-between gap-3 group">
                    <div class="space-y-1.5">
                        <span class="font-mono text-[11px] uppercase tracking-widest text-accent font-bold">{badge}</span>
                        <h3 class="font-headline text-2xl italic uppercase text-on-background group-hover:text-accent transition-colors">{name}</h3>
                        <p class="font-body text-sm text-on-surface-variant">{desc}</p>
                    </div>
                    <span class="font-mono text-xs uppercase tracking-wider text-accent font-bold">Explorar hub →</span>
                </a>"""
        for href, badge, name, desc in (
            (
                "/pt/ligas/brasileirao/",
                "BRASIL · BRA1",
                "Brasileirão Série A",
                "17 clubes verificados, 252 jogadores catalogados e transferências recordes em euros (€).",
            ),
            (
                "/pt/ligas/copa-libertadores/",
                "CONMEBOL · CLI",
                "Copa Libertadores",
                "32 clubes sul-americanos verificados, 405 jogadores catalogados e ídolos continentais.",
            ),
        )
    )

    lusophone_links_html = "\n".join(
        f"""                <a href="{href}" class="glass-card rounded-xl px-4 py-3.5 border border-white/10 hover:border-accent/40 transition-colors flex items-center justify-between gap-2 group">
                    <span class="font-title text-sm font-bold text-on-background group-hover:text-accent transition-colors">{label}</span>
                    <span class="font-mono text-xs text-accent" aria-hidden="true">→</span>
                </a>"""
        for href, label in (
            ("/pt/selecoes/brasil/", "Seleção Brasileira (5★)"),
            ("/pt/selecoes/portugal/", "Seleção de Portugal"),
            ("/pt/clubes/flamengo/", "Flamengo"),
            ("/pt/clubes/palmeiras/", "Palmeiras"),
            ("/pt/clubes/benfica/", "Benfica"),
            ("/pt/clubes/porto/", "FC Porto"),
            ("/pt/clubes/sporting-cp/", "Sporting CP"),
        )
    )

    faq_html = "\n".join(
        f"""                <details class="glass-card rounded-2xl p-5 border border-white/10 group"{" open" if idx == 0 else ""}>
                    <summary class="flex items-center justify-between gap-3 font-title text-sm font-bold text-on-background cursor-pointer list-none group-open:text-accent">
                        <span>{html_lib.escape(q)}</span>
                        <span class="font-mono text-xs text-accent">+</span>
                    </summary>
                    <p class="mt-3 font-body text-sm text-on-surface-variant leading-relaxed">{html_lib.escape(a)}</p>
                </details>"""
        for idx, (q, a) in enumerate(faqs)
    )

    page_html = f"""{head_html}
<body class="bg-background text-on-background font-body hub-hero-glow min-h-screen flex flex-col">
{header_html}
    <main class="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-24 pb-12 space-y-12">
        <section class="text-center max-w-3xl mx-auto space-y-3">
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-accent/30 bg-accent/10 font-mono text-[11px] uppercase tracking-widest text-accent font-bold">
                <span>100% GRÁTIS · SEM CADASTRO · REINICIA 00:00 UTC</span>
            </div>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">
                JOGOS DIÁRIOS DE <span class="text-primary-container neon-text-glow">FUTEBOL</span>
            </h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">
                12 desafios diários de futebol em português com dados verificados do Transfermarkt até junho de 2026. Escolha um modo e jogue na hora.
            </p>
        </section>

        <section aria-labelledby="pt-games-heading" class="space-y-4">
            <div class="flex items-center justify-between border-b border-white/10 pb-2">
                <h2 id="pt-games-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant">12 MODOS DIÁRIOS EM PORTUGUÊS</h2>
                <span class="font-mono text-xs text-accent">ARCADE COMPLETO PT-BR</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
{game_cards_html}
            </div>
        </section>

        <section aria-labelledby="pt-latam-heading" class="space-y-4">
            <h2 id="pt-latam-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">COMPETIÇÕES DA AMÉRICA DO SUL</h2>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
{latam_cards_html}
            </div>
        </section>

        <section aria-labelledby="pt-lusophone-heading" class="space-y-4">
            <h2 id="pt-lusophone-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">SELEÇÕES E CLUBES LUSÓFONOS</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
{lusophone_links_html}
            </div>
        </section>

        <section aria-labelledby="pt-faq-heading" class="space-y-4">
            <h2 id="pt-faq-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">PERGUNTAS FREQUENTES</h2>
            <div class="space-y-3">
{faq_html}
            </div>
        </section>
    </main>
{footer_html}
"""
    out_path = os.path.join(root_dir, "pt", "index.html")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(page_html)
    generate_pt_manifest(root_dir=root_dir)
    return out_path


def localize_for_spanish(html, game_cfg, puzzle_num, is_back_in_time, all_games=None, day_offset=0):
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
    head_html = head_html.replace("footy-i18n.en.min.js", "footy-i18n.es.min.js")
    head_html = head_html.replace('href="../favicon.ico"', 'href="../../favicon.ico"')
    head_html = render_head_metadata_and_jsonld(
        head_html,
        game_id,
        lang="es",
        seo_metadata=seo_metadata,
        title_override=title_override,
        puzzle_num=puzzle_num,
        day_offset=day_offset,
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
    es_html = es_html.replace("footy-i18n.en.min.js", "footy-i18n.es.min.js")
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
    es_html = _rewrite_lang_switcher_archive_hrefs(es_html, game_id, day_offset)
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
            '<p><strong class="text-on-background font-title">6. Database Scope:</strong> Covers verified paid permanent senior transfers updated to June 2026 (excludes loans and free transfers).</p>',
            '<p><strong class="text-on-background font-title">6. Base de Datos:</strong> Cubre traspasos sénior permanentes con coste verificado actualizados a junio de 2026 (excluye cesiones y agentes libres).</p>',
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
            '<p><strong class="text-on-background font-title">4. Lives &amp; Penalties:</strong> You start with 3 lives. Incorrect guesses deduct 1 life and automatically unlock the next player clue to help you connect the dots.</p>',
            '<p><strong class="text-on-background font-title">4. Vidas y Penalizaciones:</strong> Empiezas con 3 vidas. Cada fallo resta 1 vida y desbloquea automáticamente la siguiente pista para ayudarte a conectar los puntos.</p>',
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
        ('placeholder="Search player..."', 'placeholder="Buscar jugador..."'),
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
        ('title="Local 2-Player Pass &amp; Play"', 'title="2 Jugadores Locales (Pasar y Jugar)"'),
        (" Pass &amp; Play", " Pasar y Jugar"),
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
        # More or Less specific static template strings
        ('alt="Anchor player portrait"', 'alt="Retrato del jugador base"'),
        ('alt="Challenger player portrait"', 'alt="Retrato del jugador retador"'),
        (">MORE<", ">MÁS<"),
        (">LESS<", ">MENOS<"),
        (
            "Does the challenger have MORE or LESS?",
            "¿Tiene el retador MÁS o MENOS?",
        ),
        (
            "Keyboard: ↑ / M for More · ↓ / L for Less",
            "Teclado: ↑ / M para Más · ↓ / L para Menos",
        ),
        (
            "<p><strong class=\"text-white font-title\">1. Goal:</strong> Compare the Anchor player's revealed stat against the Challenger player's hidden stat across 10 rounds.</p>",
            '<p><strong class="text-white font-title">1. Objetivo:</strong> Compara la estadística revelada del jugador base frente a la estadística oculta del retador durante 10 rondas.</p>',
        ),
        (
            '<p><strong class="text-white font-title">2. Pick More or Less:</strong> Choose whether the Challenger\'s stat is higher or lower (or use ↑/M and ↓/L on your keyboard).</p>',
            '<p><strong class="text-white font-title">2. Elige Más o Menos:</strong> Decide si la estadística del retador es mayor o menor (o usa ↑/M y ↓/L en tu teclado).</p>',
        ),
        (
            '<p><strong class="text-white font-title">3. Sliding Chain:</strong> After each reveal, the Challenger slides into the Anchor slot against a brand-new player and stat.</p>',
            '<p><strong class="text-white font-title">3. Cadena Deslizante:</strong> Tras cada revelación, el retador pasa a ser la carta base frente a un nuevo jugador y una nueva estadística.</p>',
        ),
        (
            '<p><strong class="text-white font-title">4. 5 Lives &amp; 10 Rounds:</strong> Every matchup has a clear winner with zero ties. Complete all 10 rounds before losing 5 lives!</p>',
            '<p><strong class="text-white font-title">4. 5 Vidas y 10 Rondas:</strong> Cada duelo tiene un ganador claro sin empates. ¡Completa las 10 rondas antes de perder tus 5 vidas!</p>',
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
        (
            r">\s*GUESS DESTINATION FOR STEP 1\s*<",
            ">ADIVINA EL DESTINO DEL PASO 1<",
        ),
        (
            r">\s*Loading\.\.\.\s*<",
            ">Cargando...<",
        ),
        (
            r">\s*FT\s*</span>",
            ">FIN</span>",
        ),
        (
            r">\s*Guessed In\s*<",
            ">Adivinado en<",
        ),
        (
            r">\s*ANCHOR CLUB\s*<",
            ">CLUB ANCLA<",
        ),
        (
            r">\s*Found\s*</span>",
            ">Encontrados</span>",
        ),
        (r">\s*ANCHOR\s*<", ">BASE<"),
        (r">\s*CHALLENGER\s*<", ">RETADOR<"),
        (r">\s*Club Goals\s*<", ">Goles en Clubes<"),
        (r">\s*International Caps\s*<", ">Partidos Internacionales<"),
        (
            r'(<strong\b[^>]*\bid="revealed-target-nat"[^>]*>)\s*Italy\s*(</strong>)',
            r"\1Italia\2",
        ),
        (
            r'(<strong\b[^>]*\bid="revealed-target-pos"[^>]*>)\s*Attack - Second Striker\s*(</strong>)',
            r"\1Delantero - Segundo Delantero\2",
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

    # 5. Dynamic game engine localization is handled at runtime via FootyI18n.t(...)
    # in the externalized games/engines/*.min.js bundles; <script> blocks are not mutated.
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
        "more_or_less": ("MORE OR LESS", "MÁS O MENOS"),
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
        "more_or_less": (
            "Daily Football &amp; Soccer Stats Higher or Lower Quiz",
            "Quiz Diario de Estadísticas de Fútbol: Más o Menos",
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
        "played_with": ("· Daily Guess the Player Quiz", "· Quiz Diario Adivina el Jugador"),
        "passport_fc": ("· Daily Football Nationality Quiz", "· Nacionalidades de Fútbol"),
        "this_and_that": ("· Daily Football Trivia Grid", "· Trivia Cruzada de Fútbol"),
        "anyone_but": ("· Daily Inverse Football Trivia", "· Trivia Inversa de Fútbol"),
        "linem_up": ("· Missing XI Football Quiz", "· Quiz de Alineaciones de Fútbol"),
        "teammates": (
            "· Daily Football Teammates Photo Quiz",
            "· Quiz Diario de Retratos de Compañeros",
        ),
        "more_or_less": ("· Football Higher or Lower Quiz", "· Quiz de Fútbol Mayor o Menor"),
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
        "more_or_less": (
            "Compare Verified Career Stats Across 10 Rounds",
            "Compara Estadísticas Verificadas en 10 Rondas",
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
            try:
                decoded = json.loads(match.group(1))
            except json.JSONDecodeError:
                return match.group(0)
            localized = localize_anyone_but_label_es(decoded)
            safe_localized = _escape_inline_script_json(json.dumps(localized, ensure_ascii=False))
            return f'"label": {safe_localized}'

        es_html = re.sub(r'"label":\s*("(?:[^"\\]|\\.)*")', _rep_label, es_html)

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
        es_html, game_cfg, lang="es", seo_metadata=seo_metadata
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
            with open(ledger_path, encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            print(
                f"⚠️ Warning: Could not read schedule ledger ({e}). Falling back to linear modulo."
            )
    return {}


_CACHED_PROCESSED_CLUBS = None
_CACHED_PROCESSED_CLUBS_SIG = None
_CACHED_PROCESSED_CLUBS_LIST = None
_CACHED_PROCESSED_CLUBS_LIST_SIG = None
_CACHED_PROCESSED_PLAYERS = None
_CACHED_PROCESSED_PLAYERS_KEY = None


def _get_club_catalog_cache_sig():
    return (_get_file_signature("all_clubs.json"), _get_file_signature(get_config_path()))


def get_processed_all_clubs_list():
    """Returns the cached canonicalized club list directly (no JSON round-trip)."""
    global _CACHED_PROCESSED_CLUBS_LIST, _CACHED_PROCESSED_CLUBS_LIST_SIG
    file_sig = _get_club_catalog_cache_sig()
    if _CACHED_PROCESSED_CLUBS_LIST is not None and _CACHED_PROCESSED_CLUBS_LIST_SIG == file_sig:
        return _CACHED_PROCESSED_CLUBS_LIST
    if not os.path.exists("all_clubs.json"):
        print("  WARNING: all_clubs.json not found.")
        _CACHED_PROCESSED_CLUBS_LIST = []
        _CACHED_PROCESSED_CLUBS_LIST_SIG = file_sig
        return _CACHED_PROCESSED_CLUBS_LIST
    try:
        snapshot = load_cached_club_catalog_snapshot("all_clubs.json")
        _CACHED_PROCESSED_CLUBS_LIST = list(snapshot["processed_clubs"])
    except Exception as e:
        print(f"  WARNING: Error processing all_clubs.json: {e}")
        _CACHED_PROCESSED_CLUBS_LIST = []
    _CACHED_PROCESSED_CLUBS_LIST_SIG = file_sig
    return _CACHED_PROCESSED_CLUBS_LIST


_DEFAULT_GET_PROCESSED_ALL_CLUBS_LIST = get_processed_all_clubs_list


def get_processed_all_clubs():
    global _CACHED_PROCESSED_CLUBS, _CACHED_PROCESSED_CLUBS_SIG
    file_sig = _get_club_catalog_cache_sig()
    if _CACHED_PROCESSED_CLUBS is not None and _CACHED_PROCESSED_CLUBS_SIG == file_sig:
        return _CACHED_PROCESSED_CLUBS
    filtered = get_processed_all_clubs_list()
    _CACHED_PROCESSED_CLUBS = json.dumps(filtered, ensure_ascii=False)
    _CACHED_PROCESSED_CLUBS_SIG = file_sig
    return _CACHED_PROCESSED_CLUBS


def get_processed_all_players_list():
    """Returns the cached sorted canonicalized player sequence directly (no JSON round-trip)."""
    if not os.path.exists("all_players.json"):
        print("  WARNING: all_players.json not found.")
        return ()
    try:
        return load_sorted_canonical_all_players("all_players.json")
    except Exception as e:
        print(f"  WARNING: Error processing all_players.json: {e}")
        return ()


def get_processed_all_players():
    global _CACHED_PROCESSED_PLAYERS, _CACHED_PROCESSED_PLAYERS_KEY
    if not os.path.exists("all_players.json"):
        print("  WARNING: all_players.json not found.")
        _CACHED_PROCESSED_PLAYERS = "[]"
        _CACHED_PROCESSED_PLAYERS_KEY = None
        return _CACHED_PROCESSED_PLAYERS
    try:
        cache_key = get_player_catalog_cache_key("all_players.json")
        if _CACHED_PROCESSED_PLAYERS is not None and _CACHED_PROCESSED_PLAYERS_KEY == cache_key:
            return _CACHED_PROCESSED_PLAYERS
        filtered = load_sorted_canonical_all_players("all_players.json")
        _CACHED_PROCESSED_PLAYERS = json.dumps(filtered, ensure_ascii=False)
        _CACHED_PROCESSED_PLAYERS_KEY = cache_key
    except Exception as e:
        print(f"  WARNING: Error processing all_players.json: {e}")
        _CACHED_PROCESSED_PLAYERS = "[]"
        _CACHED_PROCESSED_PLAYERS_KEY = None
    return _CACHED_PROCESSED_PLAYERS


_TRAILING_PAREN_ALL_RE = re.compile(r"\s*\(\s*all\s*\)$", re.IGNORECASE)
_TRAILING_WORD_ALL_RE = re.compile(r"\s+all$", re.IGNORECASE)
_ALPHA2_RE = re.compile(r"[a-z]{2}")
_ALPHA3_RE = re.compile(r"[a-z]{3}")
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]")


@lru_cache(maxsize=131072)
def _normalize_catalog_str_cached(value):
    s = normalize_search_text(value)
    s = _TRAILING_PAREN_ALL_RE.sub("", s)
    s = _TRAILING_WORD_ALL_RE.sub("", s)
    return s.strip()


def normalize_catalog_str(value):
    """Mirrors FootyUI.normalizeStr in games/footy-ui.js for exact shard/query parity."""
    if not value:
        return ""
    return _normalize_catalog_str_cached(value if type(value) is str else str(value))


normalize_catalog_str.cache_info = _normalize_catalog_str_cached.cache_info
normalize_catalog_str.cache_clear = _normalize_catalog_str_cached.cache_clear


def _bucket_prefix(prefix):
    """Maps 2-char [a-z]{2} prefixes directly and buckets numeric/mixed prefixes into _other."""
    return prefix if _ALPHA2_RE.fullmatch(prefix) else "_other"


def _extract_catalog_tokens(texts):
    """Returns all normalized alphanumeric word and collapsed tokens (len >= 2) for a list of strings."""
    tokens = set()
    for text in texts:
        norm = normalize_catalog_str(text)
        if not norm:
            continue
        for word in norm.split():
            clean_word = _NON_ALNUM_RE.sub("", word)
            if len(clean_word) >= 2:
                tokens.add(clean_word)
        collapsed = _NON_ALNUM_RE.sub("", norm)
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
            clean_word = _NON_ALNUM_RE.sub("", word)
            if len(clean_word) >= 2:
                first_idx = idx
                first_tok = clean_word
                break
        if first_tok is None:
            collapsed = _NON_ALNUM_RE.sub("", norm)
            if len(collapsed) >= 2:
                first_tok = collapsed
                first_idx = len(raw_words) - 1
        if first_tok is not None and first_idx == len(raw_words) - 1:
            if len(first_tok) == 2 and _ALPHA2_RE.fullmatch(first_tok):
                short2.add(first_tok)
            elif len(first_tok) == 3 and _ALPHA3_RE.fullmatch(first_tok):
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
        clean_word = _NON_ALNUM_RE.sub("", word)
        if len(clean_word) >= 2:
            tok = clean_word
            tok_idx = idx
            break
    if tok is None:
        collapsed = _NON_ALNUM_RE.sub("", norm)
        if len(collapsed) >= 2:
            tok = collapsed
            tok_idx = len(raw_words) - 1
    if tok is None:
        return None
    p2 = tok[:2]
    if not _ALPHA2_RE.fullmatch(p2):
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
_CACHED_CLUB_INDEX_SIG = None


def _get_club_catalog_index():
    """Returns lookup maps from normalized name / canonical club key -> processed club dict."""
    global _CACHED_CLUB_INDEX, _CACHED_CLUB_INDEX_SIG
    if get_processed_all_clubs_list is _DEFAULT_GET_PROCESSED_ALL_CLUBS_LIST and os.path.exists(
        "all_clubs.json"
    ):
        return load_cached_club_catalog_index("all_clubs.json")
    file_sig = _get_club_catalog_cache_sig()
    if _CACHED_CLUB_INDEX is not None and _CACHED_CLUB_INDEX_SIG == file_sig:
        return _CACHED_CLUB_INDEX
    clubs = get_processed_all_clubs_list()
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
    _CACHED_CLUB_INDEX_SIG = file_sig
    return _CACHED_CLUB_INDEX


def _resolve_catalog_club(raw_club_name, club_index=None):
    """Resolves a raw club name to its canonical (display_name, club_id) from the exported club catalog."""
    if not raw_club_name:
        return "", None
    by_norm, by_canon = _get_club_catalog_index() if club_index is None else club_index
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
    if not os.path.exists("all_players.json"):
        return {}, {}, {}
    return load_canonical_player_indexes(path="all_players.json")["fetch_daily"]


def _resolve_catalog_player_ids(player_name, nationality="", player_index=None):
    """Resolves a player name (with optional nationality) to matching canonical player_id(s)."""
    if not player_name:
        return []
    by_name_nat, by_name, _ = _get_player_catalog_index() if player_index is None else player_index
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

    def _check_aligned_player_list(game_key, names_raw, ids_raw, context_label=""):
        try:
            names_list = json.loads(names_raw or "[]")
        except (ValueError, TypeError):
            names_list = None
        try:
            ids_list = json.loads(ids_raw or "[]")
        except (ValueError, TypeError):
            ids_list = None
        if (
            not isinstance(names_list, list)
            or not isinstance(ids_list, list)
            or len(ids_list) != len(names_list)
        ):
            n_len = len(names_list) if isinstance(names_list, list) else "invalid"
            i_len = len(ids_list) if isinstance(ids_list, list) else "invalid"
            suffix = f" ({context_label})" if context_label else ""
            _record(game_key, f"misaligned player IDs ({i_len} vs {n_len}){suffix}")
            return
        for pname, pid in zip(names_list, ids_list):
            if pname and not _has_player(pname, pid, strict_id=True):
                _record(game_key, f"{pname} (id={pid})")

    # 1. top_transfers (club) + club_connect
    p = _csv_path("daily_transfer_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("player_name") and not _has_player(
                    r["player_name"], r.get("player_id"), strict_id=True
                ):
                    _record("top_transfers_club", f"{r['player_name']} (id={r.get('player_id')})")
                if r.get("selected_club") and not _has_club(r["selected_club"]):
                    _record("club_connect", r["selected_club"])

    # 2. top_transfers (nationality)
    p = _csv_path("daily_nationality_transfer_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("player_name") and not _has_player(
                    r["player_name"], r.get("player_id"), strict_id=True
                ):
                    _record(
                        "top_transfers_nationality",
                        f"{r['player_name']} (id={r.get('player_id')})",
                    )

    # 3. transfer_destination
    p = _csv_path("daily_destination_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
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
        with open(p, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("player_name") and not _has_player(
                    r["player_name"], r.get("player_id"), strict_id=True
                ):
                    _record("top_scorers", f"{r['player_name']} (id={r.get('player_id')})")

    # 5. player_chain
    p = _csv_path("daily_player_chain_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("target_player") and not _has_player(
                    r["target_player"], r.get("target_player_id"), strict_id=True
                ):
                    _record(
                        "player_chain",
                        f"{r['target_player']} (id={r.get('target_player_id')})",
                    )
                _check_aligned_player_list(
                    "player_chain",
                    r.get("valid_players"),
                    r.get("valid_player_ids"),
                    context_label=f"day={r.get('game_day', '')}, target={r.get('target_player', '')}",
                )

    # 6. passport_fc
    p = _csv_path("daily_passport_fc_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                _check_aligned_player_list(
                    "passport_fc",
                    r.get("valid_players"),
                    r.get("valid_player_ids"),
                    context_label=f"day={r.get('game_day', '')}, club={r.get('club', '')}",
                )

    # 7. played_with
    p = _csv_path("daily_played_with_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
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
        with open(p, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("excluded_player") and not _has_player(
                    r["excluded_player"], r.get("excluded_player_id"), strict_id=True
                ):
                    _record(
                        "anyone_but",
                        f"{r['excluded_player']} (id={r.get('excluded_player_id')})",
                    )
                _check_aligned_player_list(
                    "anyone_but",
                    r.get("answers"),
                    r.get("answer_player_ids"),
                    context_label=f"day={r.get('game_day', '')}, table={r.get('table_number', '')}",
                )

    # 9. this_and_that
    p = _csv_path("daily_this_and_that_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                _check_aligned_player_list(
                    "this_and_that",
                    r.get("answer_names"),
                    r.get("valid_player_ids"),
                    context_label=f"day={r.get('game_day', '')}",
                )

    # 10. linem_up
    p = _csv_path("daily_linem_up_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            for r in csv.DictReader(f):
                for side in ("home_lineup", "away_lineup"):
                    for lp in json.loads(r.get(side) or "[]"):
                        if lp.get("is_hidden"):
                            nm = lp.get("player_name") or lp.get("autocomplete_name") or ""
                            if nm and not _has_player(nm, lp.get("player_id"), strict_id=True):
                                _record("linem_up", f"{nm} (id={lp.get('player_id')})")

    # 11. teammates
    p = _csv_path("daily_teammates_games.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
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


def _hash_file_into(hasher, file_path, label):
    """Feeds raw file bytes (or a missing-file marker) into a SHA-256 hasher with framing."""
    if not os.path.isfile(file_path):
        hasher.update(f"file:{label}:missing\0".encode())
        return
    file_size = os.path.getsize(file_path)
    hasher.update(f"file:{label}:present:{file_size}\0".encode())
    with open(file_path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            hasher.update(chunk)
    hasher.update(b"\0")


def _compute_catalog_fingerprint(catalog_kind):
    """Computes an independent SHA-256 input fingerprint for 'players' or 'clubs'."""
    hasher = hashlib.sha256()
    hasher.update(f"catalog:{catalog_kind}\0".encode())
    hasher.update(f"schema_version:{CATALOG_SCHEMA_VERSION}\0".encode())
    hasher.update(f"seed_limit:{CATALOG_SEED_LIMIT}\0".encode())
    if catalog_kind == "players":
        hasher.update(f"split_threshold:{CATALOG_SPLIT_THRESHOLD}\0".encode())
        _hash_file_into(hasher, ALL_PLAYERS_FILE, "all_players.json")
        _hash_file_into(hasher, ALIASES_CONFIG_FILE, "data/aliases_config.json")
    elif catalog_kind == "clubs":
        _hash_file_into(hasher, ALL_CLUBS_FILE, "all_clubs.json")
        _hash_file_into(hasher, ALIASES_CONFIG_FILE, "data/aliases_config.json")
    else:
        raise ValueError(f"Unsupported catalog kind: {catalog_kind!r}")
    return hasher.hexdigest()


def _load_catalog_build_manifest(manifest_path=None):
    """Loads data/catalog_build_manifest.json, failing closed (None) if missing or invalid."""
    path = manifest_path or CATALOG_BUILD_MANIFEST_FILE
    if not os.path.isfile(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError, TypeError):
        return None
    if not isinstance(data, dict) or data.get("schema_version") != CATALOG_SCHEMA_VERSION:
        return None
    return data


def _save_catalog_build_manifest(manifest_data, manifest_path=None):
    """Persists the catalog build manifest as formatted JSON."""
    path = manifest_path or CATALOG_BUILD_MANIFEST_FILE
    parent_dir = os.path.dirname(path)
    if parent_dir:
        os.makedirs(parent_dir, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(manifest_data, f, indent=2, sort_keys=True)
        f.write("\n")


def _count_catalog_json_files(entity_dir):
    """Counts .json files directly inside an exported catalog directory."""
    count = 0
    with os.scandir(entity_dir) as entries:
        for entry in entries:
            if entry.name.endswith(".json") and entry.is_file():
                count += 1
    return count


def _verify_catalog_output_integrity(entity_dir, expected_file_count, require_adaptive_manifest):
    """Verifies on-disk catalog directory integrity before allowing a cache hit."""
    min_files = 2 if require_adaptive_manifest else 1
    if (
        not isinstance(expected_file_count, int)
        or isinstance(expected_file_count, bool)
        or expected_file_count < min_files
    ):
        return False
    if not os.path.isdir(entity_dir):
        return False

    seed_path = os.path.join(entity_dir, "_seed.json")
    if not os.path.isfile(seed_path):
        return False

    adaptive_manifest_path = os.path.join(entity_dir, "_manifest.json")
    if require_adaptive_manifest:
        if not os.path.isfile(adaptive_manifest_path):
            return False
        try:
            with open(adaptive_manifest_path, encoding="utf-8") as f:
                adaptive_manifest = json.load(f)
        except (OSError, ValueError, TypeError):
            return False
        if (
            not isinstance(adaptive_manifest, dict)
            or not isinstance(adaptive_manifest.get("split2"), list)
            or not isinstance(adaptive_manifest.get("split3"), list)
        ):
            return False
    else:
        if os.path.exists(adaptive_manifest_path):
            return False

    try:
        actual_file_count = _count_catalog_json_files(entity_dir)
    except OSError:
        return False
    return actual_file_count == expected_file_count


def _is_catalog_cache_hit(
    manifest_entry, expected_fingerprint, entity_dir, require_adaptive_manifest
):
    """Returns True when the saved manifest entry matches the fingerprint and on-disk integrity passes."""
    if not isinstance(manifest_entry, dict):
        return False
    if manifest_entry.get("fingerprint") != expected_fingerprint:
        return False
    return _verify_catalog_output_integrity(
        entity_dir,
        manifest_entry.get("file_count"),
        require_adaptive_manifest=require_adaptive_manifest,
    )


def export_static_libraries(force_rebuild=False):
    """Exports prefix-sharded JSON catalogs + top-500 seed files under games/catalog/."""
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    players_dir = os.path.join(CATALOG_DIR, "players")
    clubs_dir = os.path.join(CATALOG_DIR, "clubs")

    players_fp = _compute_catalog_fingerprint("players")
    clubs_fp = _compute_catalog_fingerprint("clubs")
    manifest = None if force_rebuild else _load_catalog_build_manifest()

    players_entry = manifest.get("players") if isinstance(manifest, dict) else None
    clubs_entry = manifest.get("clubs") if isinstance(manifest, dict) else None

    players_cached = (not force_rebuild) and _is_catalog_cache_hit(
        players_entry,
        players_fp,
        players_dir,
        require_adaptive_manifest=True,
    )
    clubs_cached = (not force_rebuild) and _is_catalog_cache_hit(
        clubs_entry,
        clubs_fp,
        clubs_dir,
        require_adaptive_manifest=False,
    )

    manifest_dirty = manifest is None

    if players_cached:
        print(
            f"  ✓ Skipped player catalog rebuild (unchanged, {players_entry['file_count']} files cached in {players_dir})"
        )
    else:
        players = get_processed_all_players_list()
        p_shards, p_bytes, p_seed_bytes = _write_catalog_shards(
            players_dir,
            players,
            tuple_fn=_player_to_tuple,
            text_fn=lambda p: [p.get("Name", "")] + list(p.get("Aliases") or []),
            sort_key_fn=lambda p: (-int(p.get("MarketValue") or 0), p.get("Name", "")),
            split_threshold=CATALOG_SPLIT_THRESHOLD,
        )
        players_entry = {
            "fingerprint": players_fp,
            "file_count": _count_catalog_json_files(players_dir),
            "shard_count": p_shards,
            "total_bytes": p_bytes,
            "seed_bytes": p_seed_bytes,
        }
        manifest_dirty = True
        print(
            f"  ✓ Exported {p_shards} player shards to {players_dir} "
            f"({p_bytes:,} bytes total, seed {p_seed_bytes:,} bytes)"
        )

    if clubs_cached:
        print(
            f"  ✓ Skipped club catalog rebuild (unchanged, {clubs_entry['file_count']} files cached in {clubs_dir})"
        )
    else:
        clubs = get_processed_all_clubs_list()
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
        clubs_entry = {
            "fingerprint": clubs_fp,
            "file_count": _count_catalog_json_files(clubs_dir),
            "shard_count": c_shards,
            "total_bytes": c_bytes,
            "seed_bytes": c_seed_bytes,
        }
        manifest_dirty = True
        print(
            f"  ✓ Exported {c_shards} club shards to {clubs_dir} "
            f"({c_bytes:,} bytes total, seed {c_seed_bytes:,} bytes)"
        )

    if manifest_dirty:
        _save_catalog_build_manifest(
            {
                "schema_version": CATALOG_SCHEMA_VERSION,
                "players": players_entry,
                "clubs": clubs_entry,
            }
        )

    # Remove legacy monolithic JS catalogs if present so hosting stays lightweight
    for legacy_file in ("footy-players.js", "footy-clubs.js"):
        legacy_path = os.path.join(OUTPUT_DIR, legacy_file)
        if os.path.exists(legacy_path):
            os.remove(legacy_path)
            print(f"  ✓ Removed legacy monolithic catalog {legacy_path}")


OFFLINE_ESSENTIAL_CHUNK_PREFIXES = (
    "daily-scorecard-share",
    "modal",
    "onboarding",
    "settings",
    "share",
    "stats",
    "var",
)

PRECACHE_BOOT_CHUNK_PREFIXES = (
    "delegated-analytics",
    "header-overflow",
)


def _is_offline_essential_chunk_name(chunk_name):
    return any(chunk_name.startswith(f"{prefix}-") for prefix in OFFLINE_ESSENTIAL_CHUNK_PREFIXES)


def _is_precache_boot_chunk_name(chunk_name):
    return any(chunk_name.startswith(f"{prefix}-") for prefix in PRECACHE_BOOT_CHUNK_PREFIXES)


def get_static_entry_chunks(
    entry_rel_path="games/footy-ui.min.js",
    root_dir=ROOT_DIR,
    include_offline_essential=False,
    include_precache_boot=False,
):
    """Extracts sorted static ESM chunks imported by an entry bundle (optionally plus offline-essential or precache boot chunks)."""
    entry_path = os.path.join(root_dir, *entry_rel_path.split("/"))
    if not os.path.isfile(entry_path):
        return []
    with open(entry_path, encoding="utf-8") as f:
        entry_text = f.read()

    static_entry_re = re.compile(r"""(?:\bfrom|\bimport)\s*["']\./chunks/([^"']+\.js)["']""")
    dynamic_entry_re = re.compile(r"""\bimport\s*\(\s*["']\./chunks/([^"']+\.js)["']\s*\)""")
    static_chunk_re = re.compile(r"""(?:\bfrom|\bimport)\s*["']\./([^/"']+\.js)["']""")

    visited = set()
    queue = []
    for chunk_name in static_entry_re.findall(entry_text):
        if chunk_name not in visited:
            visited.add(chunk_name)
            queue.append(chunk_name)

    if include_offline_essential or include_precache_boot:
        for chunk_name in dynamic_entry_re.findall(entry_text):
            matches_dynamic = (
                include_offline_essential and _is_offline_essential_chunk_name(chunk_name)
            ) or (include_precache_boot and _is_precache_boot_chunk_name(chunk_name))
            if matches_dynamic and chunk_name not in visited:
                visited.add(chunk_name)
                queue.append(chunk_name)

    while queue:
        current = queue.pop(0)
        chunk_path = os.path.join(root_dir, "games", "chunks", current)
        if not os.path.isfile(chunk_path):
            continue
        with open(chunk_path, encoding="utf-8") as f:
            chunk_text = f.read()
        for dep_name in static_chunk_re.findall(chunk_text):
            if dep_name not in visited:
                visited.add(dep_name)
                queue.append(dep_name)

    return sorted(visited)


def get_static_footy_ui_chunks(
    root_dir=ROOT_DIR,
    include_offline_essential=False,
    include_precache_boot=False,
):
    """Extracts sorted static ESM chunks imported by games/footy-ui.min.js (optionally plus offline-essential or precache boot chunks)."""
    return get_static_entry_chunks(
        entry_rel_path="games/footy-ui.min.js",
        root_dir=root_dir,
        include_offline_essential=include_offline_essential,
        include_precache_boot=include_precache_boot,
    )


def get_static_footy_shell_chunks(root_dir=ROOT_DIR):
    """Extracts sorted static ESM chunks imported by games/footy-shell.min.js."""
    return get_static_entry_chunks(
        entry_rel_path="games/footy-shell.min.js",
        root_dir=root_dir,
        include_offline_essential=False,
    )


def get_precache_footy_ui_chunks(root_dir=ROOT_DIR):
    """Extracts sorted static ESM chunks and boot chunks (with transitive static deps) for sw.js precaching."""
    return get_static_footy_ui_chunks(
        root_dir=root_dir,
        include_offline_essential=False,
        include_precache_boot=True,
    )


def get_daily_pack_lazy_chunks(root_dir=ROOT_DIR):
    """Extracts sorted core offline lazy ESM chunks (and non-precached transitive deps) for daily pack caching."""
    all_offline_chunks = get_static_footy_ui_chunks(
        root_dir=root_dir, include_offline_essential=True
    )
    precache_set = set(get_precache_footy_ui_chunks(root_dir=root_dir))
    return sorted(chunk for chunk in all_offline_chunks if chunk not in precache_set)


def inject_static_chunk_modulepreloads(html_text, root_dir=ROOT_DIR, static_chunks=None):
    """Idempotently syncs <link rel="modulepreload"> tags for static footy-ui.min.js or footy-shell.min.js chunks."""
    if "footy-ui.min.js" in html_text:
        default_chunks = (
            static_chunks
            if static_chunks is not None
            else get_static_footy_ui_chunks(root_dir=root_dir)
        )
    elif "footy-shell.min.js" in html_text:
        default_chunks = (
            static_chunks
            if static_chunks is not None
            else get_static_footy_shell_chunks(root_dir=root_dir)
        )
    else:
        return html_text
    chunks = sorted(set(default_chunks))
    cleaned = re.sub(
        r'^[ \t]*<link\s+rel="modulepreload"\s+href="[^"]*games/chunks/[^"]+\.js"\s*/?>[ \t]*\r?\n?',
        "",
        html_text,
        flags=re.MULTILINE,
    )
    if not chunks:
        return cleaned

    css_pattern = re.compile(
        r'^([ \t]*)(<link\s+rel="stylesheet"\s+href="((?:\.\./|/)*)games/footy-ui\.min\.css(?:\?v=[^"]*)?"\s*/?>)',
        flags=re.MULTILINE,
    )
    if not css_pattern.search(cleaned):
        return cleaned

    def _replace_css(match):
        indent, css_tag, prefix = match.group(1), match.group(2), match.group(3)
        preload_lines = [
            f'{indent}<link rel="modulepreload" href="{prefix}games/chunks/{chunk}"/>'
            for chunk in chunks
        ]
        return f"{indent}{css_tag}\n" + "\n".join(preload_lines)

    return css_pattern.sub(_replace_css, cleaned, count=1)


def inject_asset_version(html_text, version=ASSET_VERSION):
    """Normalizes the ?v=<version> query string on shared UI, engine, lobby, and CSS assets."""
    pattern = re.compile(
        r'((?:href|src)=["\'](?:\.\./|/)*games/(?:tailwind\.min\.css|footy-ui\.min\.css|footy-ui-deferred\.min\.css|footy-lobby-deferred\.min\.css|footy-gameplay-deferred\.min\.css|footy-shell\.min\.js|footy-ui\.min\.js|footy-permalink\.min\.js|footy-league-mode\.min\.js|footy-league-hub\.min\.js|footy-engine-kit\.min\.js|footy-i18n(?:-shell)?\.(?:en|es|pt)\.min\.js|footy-lobby\.min\.js|footy-top10-engine\.min\.js|engines/[a-z0-9_-]+\.min\.js))(?:\?v=[^"\']*)?(["\'])'
    )
    updated = pattern.sub(rf"\1?v={version}\2", html_text)
    inline_i18n_pattern = re.compile(
        r'(["\'](?:\.\./|/)*games/footy-i18n(?:-shell)?\.(?:en|es|pt)\.min\.js)(?:\?v=[^"\']*)?(["\'])'
    )
    return inline_i18n_pattern.sub(rf"\1?v={version}\2", updated)


def inject_static_day_nav_hrefs(
    html_text,
    game_id,
    day_offset=0,
    max_back_days=7,
    puzzle_num=0,
    is_permalink_page=False,
):
    """Emits static compile-time fallback hrefs on #nav-back-btn and #nav-front-btn.

    Matches FootyUI.initDayNavigation() daily/archive rules so clicking Prev/Next still
    navigates even if client JS has not hydrated or throws during boot. Runtime
    FootyUI.initDayNavigation() remains authoritative for _p{N}.html permalinks,
    ?league= mode, and boundary states.
    """
    if is_permalink_page or not game_id:
        return html_text

    off = int(day_offset) if day_offset is not None else 0
    max_back = int(max_back_days) if max_back_days is not None else 7
    p_num = int(puzzle_num) if puzzle_num is not None else 0

    if off + 1 <= max_back and (p_num == 0 or p_num > 1):
        back_href = f"{game_id}_d{off + 1}.html"
    elif off >= max_back and p_num > 1:
        back_href = f"{game_id}_p{p_num - 1}.html"
    else:
        back_href = None
    if off > 1:
        front_href = f"{game_id}_d{off - 1}.html"
    elif off == 1:
        front_href = f"{game_id}.html"
    else:
        front_href = None

    def _patch_anchor(tag_html, btn_id, target_href):
        # Strip any prior href / aria-disabled / tabindex for idempotent recompilation
        cleaned = re.sub(r'\s+href="[^"]*"', "", tag_html, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+href='[^']*'", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s+aria-disabled="[^"]*"', "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s+tabindex="[^"]*"', "", cleaned, flags=re.IGNORECASE)
        id_pat = re.compile(rf'(\bid=["\']{re.escape(btn_id)}["\'])', re.IGNORECASE)
        if target_href:
            cleaned = id_pat.sub(rf'\1 href="{target_href}"', cleaned, count=1)

            def _drop_hidden_class(m):
                classes = [c for c in m.group(2).split() if c != "hidden"]
                return f"{m.group(1)}{' '.join(classes)}{m.group(3)}"

            cleaned = re.sub(
                r'(class=["\'])([^"\']*)(["\'])',
                _drop_hidden_class,
                cleaned,
                count=1,
                flags=re.IGNORECASE,
            )
        else:
            cleaned = id_pat.sub(r'\1 aria-disabled="true" tabindex="-1"', cleaned, count=1)
        return cleaned

    updated = html_text
    for btn_id, target_href in (("nav-back-btn", back_href), ("nav-front-btn", front_href)):
        anchor_re = re.compile(
            rf'<a\b[^>]*\bid=["\']{re.escape(btn_id)}["\'][^>]*>',
            flags=re.IGNORECASE,
        )
        updated = anchor_re.sub(
            lambda m, _id=btn_id, _href=target_href: _patch_anchor(m.group(0), _id, _href),
            updated,
            count=1,
        )
    return updated


def sync_service_worker_and_homepages(root_dir=ROOT_DIR, version=ASSET_VERSION):
    """Aligns sw.js CACHE_NAME + precached ?v= URLs and homepage asset tags with ASSET_VERSION."""
    sw_path = os.path.join(root_dir, "sw.js")
    if os.path.exists(sw_path):
        with open(sw_path, encoding="utf-8") as f:
            sw_text = f.read()
        sw_updated = re.sub(
            r"(const\s+CACHE_NAME\s*=\s*['\"])playmaker-v\d+(['\"])",
            rf"\1playmaker-v{version}\2",
            sw_text,
            count=1,
        )
        sw_updated = re.sub(
            r"(['\"](?:\./|/)games/(?:tailwind\.min\.css|footy-ui\.min\.css|footy-ui-deferred\.min\.css|footy-lobby-deferred\.min\.css|footy-gameplay-deferred\.min\.css|footy-shell\.min\.js|footy-ui\.min\.js|footy-permalink\.min\.js|footy-league-mode\.min\.js|footy-league-hub\.min\.js|footy-engine-kit\.min\.js|footy-i18n(?:-shell)?\.(?:en|es|pt)\.min\.js|footy-lobby\.min\.js|footy-pass-and-play\.min\.js|footy-sfx\.min\.js|footy-top10-engine\.min\.js|engines/[a-z0-9_-]+\.min\.js|fonts/material-symbols-outlined\.woff2))(?:\?v=[^'\"]*)?(['\"])",
            rf"\1?v={version}\2",
            sw_updated,
        )
        precache_chunks = get_precache_footy_ui_chunks(root_dir=root_dir)
        precache_re = re.compile(r"(const\s+PRECACHE_ASSETS\s*=\s*\[)(.*?)(\];)", re.DOTALL)
        precache_match = precache_re.search(sw_updated)
        if precache_match:
            existing_entries = [
                entry
                for entry in re.findall(r"'([^']+)'", precache_match.group(2))
                if not re.match(r"^\./games/chunks/[^/]+\.js$", entry)
            ]
            chunk_entries = [f"./games/chunks/{chunk}" for chunk in precache_chunks]
            ui_idx = next(
                (
                    idx
                    for idx, entry in enumerate(existing_entries)
                    if re.match(r"^\./games/footy-ui\.min\.js(?:\?v=[^']*)?$", entry)
                ),
                None,
            )
            if ui_idx is not None:
                existing_entries[ui_idx + 1 : ui_idx + 1] = chunk_entries
            else:
                existing_entries.extend(chunk_entries)
            formatted_entries = "\n".join(f"  '{entry}'," for entry in existing_entries)
            sw_updated = precache_re.sub(
                rf"\1\n{formatted_entries}\n\3",
                sw_updated,
                count=1,
            )
        if sw_updated != sw_text:
            with open(sw_path, "w", encoding="utf-8") as f:
                f.write(sw_updated)

    static_public_pages = (
        "index.html",
        os.path.join("es", "index.html"),
        os.path.join("pt", "index.html"),
        "about.html",
        os.path.join("es", "about.html"),
        os.path.join("pt", "about.html"),
        "contact.html",
        os.path.join("es", "contact.html"),
        os.path.join("pt", "contact.html"),
        "report-bug.html",
        os.path.join("es", "report-bug.html"),
        os.path.join("pt", "report-bug.html"),
        "privacy.html",
        os.path.join("es", "privacy.html"),
        os.path.join("pt", "privacy.html"),
        "terms.html",
        os.path.join("es", "terms.html"),
        os.path.join("pt", "terms.html"),
        "marketing.html",
        os.path.join("es", "marketing.html"),
        "404.html",
    )
    for rel_page in static_public_pages:
        page_path = os.path.join(root_dir, rel_page)
        if os.path.exists(page_path):
            with open(page_path, encoding="utf-8") as f:
                page_text = f.read()
            page_updated = inject_asset_version(page_text, version)
            page_updated = inject_inline_consent_init(page_updated, root_dir)
            if page_updated != page_text:
                with open(page_path, "w", encoding="utf-8") as f:
                    f.write(page_updated)


# ─────────────────────────────────────────────────────────────
# Game data loaders  (one function per game id)
# ─────────────────────────────────────────────────────────────
_CSV_ROW_INDEX_CACHE = {}
_CLUB_CONNECT_ANSWER_CLUBS_CACHE = {}
_ALIASES_CONFIG_CACHE = {}
_CLUB_ALIAS_MAP_CACHE = {}


def _get_file_signature(path):
    """Returns (abs_path, st_mtime_ns, st_size, st_ino) for an existing file, or None."""
    abs_path = os.path.realpath(path)
    try:
        st = os.stat(abs_path)
    except OSError:
        return None
    return (abs_path, st.st_mtime_ns, st.st_size, st.st_ino)


def clear_csv_loader_cache(*, include_catalog=True):
    """Clears cached daily CSV row indexes and (optionally) derived club/alias catalog caches."""
    global _CACHED_PROCESSED_CLUBS, _CACHED_PROCESSED_CLUBS_SIG
    global _CACHED_PROCESSED_CLUBS_LIST, _CACHED_PROCESSED_CLUBS_LIST_SIG
    global _CACHED_CLUB_INDEX, _CACHED_CLUB_INDEX_SIG
    _CSV_ROW_INDEX_CACHE.clear()
    _CLUB_CONNECT_ANSWER_CLUBS_CACHE.clear()
    if include_catalog:
        _ALIASES_CONFIG_CACHE.clear()
        _CLUB_ALIAS_MAP_CACHE.clear()
        _CACHED_PROCESSED_CLUBS = None
        _CACHED_PROCESSED_CLUBS_SIG = None
        _CACHED_PROCESSED_CLUBS_LIST = None
        _CACHED_PROCESSED_CLUBS_LIST_SIG = None
        _CACHED_CLUB_INDEX = None
        _CACHED_CLUB_INDEX_SIG = None


def _get_cached_aliases_config():
    """Returns cached aliases_config.json payload keyed on file signature."""
    cfg_path = os.path.realpath(get_config_path())
    file_sig = _get_file_signature(cfg_path)
    cached = _ALIASES_CONFIG_CACHE.get(cfg_path)
    if cached is not None and cached[0] == file_sig:
        return cached[1]

    cfg = load_aliases_config()
    _ALIASES_CONFIG_CACHE[cfg_path] = (file_sig, cfg)
    return cfg


def _get_cached_club_alias_maps():
    """Returns cached (alias_map, normalized_alias_map) keyed on aliases_config.json file signature."""
    cfg_path = os.path.realpath(get_config_path())
    file_sig = _get_file_signature(cfg_path)
    cached = _CLUB_ALIAS_MAP_CACHE.get(cfg_path)
    if cached is not None and cached[0] == file_sig:
        return cached[1]

    alias_map = get_club_alias_map(_get_cached_aliases_config())
    normalized_alias_map = build_normalized_club_alias_map(alias_map)
    result = (alias_map, normalized_alias_map)
    _CLUB_ALIAS_MAP_CACHE[cfg_path] = (file_sig, result)
    return result


def _get_csv_row_index(csv_path, default_day=1):
    """
    Returns an in-process CSV row index grouped by integer game_day, keyed on
    (abs_path, st_mtime_ns, st_size, st_ino). Returns None if csv_path does not exist.
    Superseded entries for the same abs_path are evicted automatically on change.
    """
    resolved_path = csv_path
    if not os.path.isabs(resolved_path) and not os.path.exists(resolved_path):
        root_candidate = os.path.join(ROOT_DIR, resolved_path)
        if os.path.exists(root_candidate):
            resolved_path = root_candidate
    abs_path = os.path.realpath(resolved_path)
    file_sig = _get_file_signature(abs_path)
    if file_sig is None:
        _CSV_ROW_INDEX_CACHE.pop(abs_path, None)
        _CLUB_CONNECT_ANSWER_CLUBS_CACHE.pop(abs_path, None)
        return None

    cache_key = (file_sig, default_day)
    cached = _CSV_ROW_INDEX_CACHE.get(abs_path)
    if cached is not None and cached[0] == cache_key:
        return cached[1]

    grouped = {}
    row_count = 0
    first_row = None
    with open(abs_path, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if first_row is None:
                first_row = r
            row_count += 1
            day = int(r.get("game_day", default_day))
            grouped.setdefault(day, []).append(r)

    rows_by_day = {day: tuple(day_rows) for day, day_rows in grouped.items()}
    entry = {
        "signature": file_sig,
        "rows_by_day": rows_by_day,
        "row_count": row_count,
        "first_row": first_row,
    }
    _CSV_ROW_INDEX_CACHE[abs_path] = (cache_key, entry)
    return entry


def _get_club_connect_answer_clubs_json(csv_index):
    """Returns cached sorted ANSWER_CLUBS JSON string keyed on CSV and all_clubs.json signatures."""
    csv_sig = csv_index["signature"]
    clubs_sig = _get_file_signature("all_clubs.json") or (os.path.realpath("all_clubs.json"), None)
    cache_key = (csv_sig, clubs_sig)
    csv_abs_path = csv_sig[0]
    cached = _CLUB_CONNECT_ANSWER_CLUBS_CACHE.get(csv_abs_path)
    if cached is not None and cached[0] == cache_key:
        return cached[1]

    answer_clubs = set()
    for day_rows in csv_index["rows_by_day"].values():
        for r in day_rows:
            club_name = r.get("selected_club", "")
            if club_name:
                answer_clubs.add(club_name)

    canon_answer_clubs = {}
    club_index = _get_club_catalog_index()
    for c in answer_clubs:
        c_name, c_id = _resolve_catalog_club(c, club_index=club_index)
        key = str(c_id) if c_id is not None else c_name.lower()
        if key not in canon_answer_clubs:
            canon_answer_clubs[key] = {"club_id": c_id, "name": c_name}
    sorted_clubs = sorted(canon_answer_clubs.values(), key=lambda x: x["name"].lower())
    answer_clubs_json = json.dumps(sorted_clubs, ensure_ascii=False)
    _CLUB_CONNECT_ANSWER_CLUBS_CACHE[csv_abs_path] = (cache_key, answer_clubs_json)
    return answer_clubs_json


def load_top_transfers(puzzle_num, players_by_id=None):
    """Returns (game_data_dict, extra_data_dict) for the top_transfers game."""
    game_mode = "nationality" if puzzle_num % 2 == 0 else "club"
    game_data = {"mode": game_mode, "name": "", "transfers": []}

    if game_mode == "club":
        csv_path = "daily_transfer_games.csv"
        name_field = "selected_club"
    else:
        csv_path = "daily_nationality_transfer_games.csv"
        name_field = "selected_nationality"

    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    if players_by_id is not None:
        by_player_id = players_by_id
    else:
        _, _, by_player_id = _get_player_catalog_index()

    for r in index["rows_by_day"].get(puzzle_num, ()):
        if not game_data["name"]:
            game_data["name"] = r.get(name_field, "")
        pid = normalize_entity_id(r.get("player_id"))
        nationality = (r.get("nationality_name") or "").strip()
        if not nationality and pid is not None:
            cat_player = by_player_id.get(str(pid))
            if cat_player:
                nationality = (
                    cat_player.get("Nationality") or cat_player.get("nationality") or ""
                ).strip()
        if not nationality and game_mode == "nationality":
            nationality = (r.get("selected_nationality") or "").strip()
        game_data["transfers"].append(
            {
                "player_id": pid,
                "player_name": r.get("player_name", ""),
                "nationality": nationality,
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
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  WARNING: {csv_path} not found.")
        return None, None

    alias_map, normalized_alias_map = _get_cached_club_alias_maps()
    day_rows = list(index["rows_by_day"].get(puzzle_num, ()))

    for r in day_rows:
        if not game_data["player_name"]:
            game_data["player_id"] = normalize_entity_id(r.get("player_id"))
            game_data["player_name"] = r.get("player_name", "")
            game_data["nationality"] = r.get("country_of_citizenship", "")
            game_data["position"] = r.get("position", "")

    if not day_rows or not game_data["player_name"]:
        print(f"  WARNING: No transfer_destination data for puzzle #{puzzle_num}")
        return None, None

    cleaned_transfers = clean_career_transfers(
        day_rows, alias_map, normalized_alias_map=normalized_alias_map
    )
    club_index = _get_club_catalog_index()
    for tr in cleaned_transfers:
        from_name, from_cid = _resolve_catalog_club(
            tr.get("from_club_name", ""), club_index=club_index
        )
        to_name, to_cid = _resolve_catalog_club(tr.get("to_club_name", ""), club_index=club_index)
        if not is_numeric_entity_id(from_cid):
            raw_from_cid = normalize_entity_id(tr.get("from_club_id"))
            if is_numeric_entity_id(raw_from_cid):
                from_cid = raw_from_cid
        if not is_numeric_entity_id(to_cid):
            raw_to_cid = normalize_entity_id(tr.get("to_club_id"))
            if is_numeric_entity_id(raw_to_cid):
                to_cid = raw_to_cid
        raw_accepted = tr.get("accepted_clubs")
        accepted_clubs = []
        if isinstance(raw_accepted, list):
            accepted_clubs = [str(c).strip() for c in raw_accepted if str(c).strip()]
        elif isinstance(raw_accepted, str) and raw_accepted.strip():
            try:
                parsed_acc = json.loads(raw_accepted)
                if isinstance(parsed_acc, list):
                    accepted_clubs = [str(c).strip() for c in parsed_acc if str(c).strip()]
            except Exception:
                pass
        entry = {
            "transfer_date": tr.get("transfer_date_str", tr.get("transfer_date", "")),
            "from_club_name": from_name,
            "from_club_id": from_cid,
            "to_club_name": to_name,
            "to_club_id": to_cid,
            "transfer_fee": float(tr.get("transfer_fee", 0.0) or 0.0),
            "market_value_in_eur": float(tr.get("market_value_in_eur", 0.0) or 0.0),
            "transfer_type": tr.get("transfer_type", ""),
        }
        if accepted_clubs:
            entry["accepted_clubs"] = accepted_clubs
        game_data["transfers"].append(entry)

    # Reverse transfers so the game runs from most recent club/transfer back to the first
    game_data["transfers"].reverse()

    extra = {}
    return game_data, extra


def load_top_scorers(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the top_scorers game."""
    game_data = {"name": "", "scorers": []}

    csv_path = "daily_scorers_games.csv"
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    for r in index["rows_by_day"].get(puzzle_num, ()):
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
                "goals": int(float((r.get("goals") or "").strip() or "0")),
                "appearances": int(float((r.get("appearances") or "").strip() or "0")),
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
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    day_rows = index["rows_by_day"].get(puzzle_num, ())
    if not day_rows:
        print(f"  WARNING: No club_connect data for puzzle #{puzzle_num}")
        return None, None

    # Sort ascending by fee → cheapest (most obscure) signing revealed first
    all_rows = sorted(day_rows, key=lambda r: float(r.get("transfer_fee", 0) or 0))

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

    accepted_clubs = []
    seen_acc = set()
    for r in day_rows:
        raw_acc = r.get("accepted_clubs")
        if isinstance(raw_acc, str) and raw_acc.strip():
            try:
                parsed_acc = json.loads(raw_acc)
                if isinstance(parsed_acc, list):
                    for c in parsed_acc:
                        c_str = str(c).strip()
                        if c_str and c_str.lower() not in seen_acc:
                            seen_acc.add(c_str.lower())
                            accepted_clubs.append(c_str)
            except Exception:
                pass

    game_data = {"club": canon_club, "club_id": club_id, "players": players}
    if accepted_clubs:
        game_data["accepted_clubs"] = accepted_clubs
    extra = {
        "ANSWER_CLUBS": _get_club_connect_answer_clubs_json(index),
    }
    return game_data, extra


_CACHED_PLAYER_MARKET_VALUES = None
_CACHED_PLAYER_MARKET_VALUES_KEY = None

# Compact quantized rarity buckets (1..99, lower is rarer).
# Index 5 (weight 50) is the conservative neutral fallback for unpriced/retired players (MarketValue == 0).
RARITY_BUCKETS = (5, 10, 15, 25, 35, 50, 65, 75, 85, 95)
NEUTRAL_RARITY_BUCKET_IDX = 5
_RARITY_MV_LOG_MIN = math.log10(50_000)
_RARITY_MV_LOG_MAX = math.log10(150_000_000)
_RARITY_POOL_LOG_MAX = math.log10(500)


def _get_player_market_value_map():
    """Returns a cached {normalized_player_name: max_market_value_int} lookup from all_players.json."""
    global _CACHED_PLAYER_MARKET_VALUES, _CACHED_PLAYER_MARKET_VALUES_KEY
    if not os.path.exists("all_players.json"):
        return {}
    try:
        cache_key = get_player_catalog_cache_key("all_players.json")
        if (
            _CACHED_PLAYER_MARKET_VALUES is not None
            and _CACHED_PLAYER_MARKET_VALUES_KEY == cache_key
        ):
            return _CACHED_PLAYER_MARKET_VALUES
        mv_map = {}
        for p in get_processed_all_players_list():
            raw_name = p.get("Name") or p.get("name") or ""
            norm_name = normalize_catalog_str(raw_name)
            if not norm_name:
                continue
            try:
                mv = int(p.get("MarketValue") or 0)
            except (TypeError, ValueError):
                mv = 0
            if mv > mv_map.get(norm_name, 0):
                mv_map[norm_name] = mv
            elif norm_name not in mv_map:
                mv_map[norm_name] = 0
        _CACHED_PLAYER_MARKET_VALUES = mv_map
        _CACHED_PLAYER_MARKET_VALUES_KEY = cache_key
        return mv_map
    except Exception as e:
        print(f"  WARNING: Error building player market value map: {e}")
        return {}


def compute_player_rarity_bucket(player_name, pool_size, mv_map=None):
    """Returns a deterministic quantized bucket index (0..9) for a player in a given pool size."""
    if mv_map is None:
        mv_map = _get_player_market_value_map()
    norm_name = normalize_catalog_str(player_name)
    mv = mv_map.get(norm_name, 0) if norm_name else 0
    if mv <= 0:
        return NEUTRAL_RARITY_BUCKET_IDX

    mv_log = math.log10(max(mv, 1))
    mv_norm = max(
        0.0, min(1.0, (mv_log - _RARITY_MV_LOG_MIN) / (_RARITY_MV_LOG_MAX - _RARITY_MV_LOG_MIN))
    )
    pool_val = max(int(pool_size or 1), 1)
    pool_factor = max(0.0, min(1.0, math.log10(pool_val) / _RARITY_POOL_LOG_MAX))
    raw_weight = 1.0 + 98.0 * (0.85 * mv_norm + 0.15 * (1.0 - pool_factor))

    best_idx = 0
    best_diff = abs(RARITY_BUCKETS[0] - raw_weight)
    for idx in range(1, len(RARITY_BUCKETS)):
        diff = abs(RARITY_BUCKETS[idx] - raw_weight)
        if diff < best_diff:
            best_diff = diff
            best_idx = idx
    return best_idx


def compute_player_rarity_weight(player_name, pool_size, mv_map=None):
    """Returns the quantized deterministic rarity weight (1..99) for a player."""
    return RARITY_BUCKETS[compute_player_rarity_bucket(player_name, pool_size, mv_map=mv_map)]


def encode_rarity_weights(player_names, pool_size=None, mv_map=None):
    """Encodes per-player rarity bucket indices as a compact digit string aligned with player_names."""
    if not player_names:
        return ""
    if mv_map is None:
        mv_map = _get_player_market_value_map()
    effective_pool = pool_size if pool_size and pool_size > 0 else len(player_names)
    return "".join(
        str(compute_player_rarity_bucket(name, effective_pool, mv_map=mv_map))
        for name in player_names
    )


COMPACT_PLAYER_CHAIN_MIN_PLAYERS = 100
PLAYER_CHAIN_NAME_POOLS_DIR = os.path.join("games", "pools")


def _compute_slot_rarity_benchmarks(valid_players, rarity_weights, rarity_buckets=None):
    """Compute mostPopular and rarestPossible benchmarks matching FootyEngineKit.getSlotRarityBenchmarks."""
    if not valid_players or not isinstance(rarity_weights, str) or not rarity_weights:
        return None
    buckets = rarity_buckets if rarity_buckets else RARITY_BUCKETS
    limit = min(len(valid_players), len(rarity_weights))
    most_popular = None
    rarest_possible = None
    for idx in range(limit):
        raw_entry = valid_players[idx]
        name = (
            raw_entry.get("Name") or raw_entry.get("name") or raw_entry.get("player_name") or ""
            if isinstance(raw_entry, dict)
            else str(raw_entry or "")
        ).strip()
        if not name:
            continue
        digit = ord(rarity_weights[idx]) - 48
        weight = (
            buckets[digit]
            if 0 <= digit < len(buckets)
            else RARITY_BUCKETS[NEUTRAL_RARITY_BUCKET_IDX]
        )
        weight = max(1, min(99, int(round(weight))))
        if most_popular is None or weight > most_popular["weight"]:
            most_popular = {"name": name, "weight": weight}
        if rarest_possible is None or weight < rarest_possible["weight"]:
            rarest_possible = {"name": name, "weight": weight}
    if most_popular is None or rarest_possible is None:
        return None
    return {"mostPopular": most_popular, "rarestPossible": rarest_possible}


def build_compact_player_chain_step(
    valid_players,
    valid_player_ids,
    *,
    rarity_weights=None,
    rarity_buckets=None,
):
    """Encode aligned (valid_players, valid_player_ids) into delta-ID validation fields + lazy name pool.

    Returns ``(compact_fields, pool_id, pool_hash, name_pool_bytes)``.
    """
    has_weights = isinstance(rarity_weights, str) and len(rarity_weights) == len(valid_players)
    neutral_char = str(NEUTRAL_RARITY_BUCKET_IDX)

    numeric_entries = []
    custom_entries = []
    no_id_entries = []
    seen_num_ids = set()
    seen_custom_ids = set()
    seen_no_id_names = set()

    # Deduplicated display names for the lazy end-game drawer
    deduped_names = []
    deduped_weight_chars = []
    seen_display_norms = set()

    for idx, raw_name in enumerate(valid_players):
        name = str(raw_name or "").strip()
        if not name:
            continue
        w_char = rarity_weights[idx] if has_weights else neutral_char
        raw_pid = valid_player_ids[idx] if idx < len(valid_player_ids) else None
        pid = normalize_entity_id(raw_pid)

        norm_name = normalize_player_name(name) or name.lower()

        if pid is not None:
            pid_str = str(pid).strip()
            if pid_str.isdigit():
                num_id = int(pid_str)
                if num_id not in seen_num_ids:
                    seen_num_ids.add(num_id)
                    numeric_entries.append((num_id, name, w_char))
            elif pid_str:
                if pid_str not in seen_custom_ids:
                    seen_custom_ids.add(pid_str)
                    custom_entries.append((pid_str, name, w_char))
        else:
            if norm_name not in seen_no_id_names:
                seen_no_id_names.add(norm_name)
                no_id_entries.append((name, w_char))

        if norm_name not in seen_display_norms:
            seen_display_norms.add(norm_name)
            deduped_names.append(name)
            if has_weights:
                deduped_weight_chars.append(w_char)

    numeric_entries.sort(key=lambda item: item[0])
    custom_entries.sort(key=lambda item: item[0])
    no_id_entries.sort(key=lambda item: item[0])

    valid_id_deltas = []
    prev_id = 0
    for num_id, _, _ in numeric_entries:
        valid_id_deltas.append(num_id - prev_id)
        prev_id = num_id

    if has_weights:
        name_pool_payload = {
            "names": deduped_names,
            "rarity_weights": "".join(deduped_weight_chars),
        }
    else:
        name_pool_payload = deduped_names

    name_pool_bytes = json.dumps(
        name_pool_payload, ensure_ascii=False, separators=(",", ":")
    ).encode("utf-8")
    pool_hash = hashlib.sha256(name_pool_bytes).hexdigest()[:12]
    pool_id = f"pc_names_{pool_hash}"

    compact_fields = {
        "valid_id_deltas": valid_id_deltas,
        "valid_players_count": len(deduped_names),
        "valid_names_pool": {"id": pool_id, "v": pool_hash},
    }
    if custom_entries:
        compact_fields["valid_custom_ids"] = [item[0] for item in custom_entries]
    if no_id_entries:
        compact_fields["valid_names_no_id"] = [item[0] for item in no_id_entries]

    if has_weights:
        compact_fields["rarity_weights"] = (
            "".join(item[2] for item in numeric_entries)
            + "".join(item[2] for item in custom_entries)
            + "".join(item[1] for item in no_id_entries)
        )
        benchmarks = _compute_slot_rarity_benchmarks(
            valid_players, rarity_weights, rarity_buckets=rarity_buckets
        )
        if benchmarks:
            compact_fields["rarity_benchmarks"] = benchmarks

    return compact_fields, pool_id, pool_hash, name_pool_bytes


def _write_lazy_name_pool(pools_dir, pool_id, pool_bytes):
    """Write an immutable content-hashed display-name pool file if missing or changed."""
    if not pools_dir:
        return
    os.makedirs(pools_dir, exist_ok=True)
    out_path = os.path.join(pools_dir, f"{pool_id}.json")
    if os.path.isfile(out_path):
        try:
            with open(out_path, "rb") as existing:
                if existing.read() == pool_bytes:
                    return
        except OSError:
            pass
    with open(out_path, "wb") as f:
        f.write(pool_bytes)


def compact_player_chain_game_data(
    game_data,
    *,
    min_players=COMPACT_PLAYER_CHAIN_MIN_PLAYERS,
    pools_dir=PLAYER_CHAIN_NAME_POOLS_DIR,
    write_pools=True,
):
    """Return a copy of player_chain game_data with large steps compacted to delta-encoded IDs."""
    if not isinstance(game_data, dict):
        return game_data
    steps = game_data.get("steps")
    if not isinstance(steps, list) or not steps:
        return game_data

    rarity_buckets = game_data.get("rarity_buckets") or RARITY_BUCKETS
    new_steps = []
    changed = False

    for step in steps:
        if not isinstance(step, dict):
            new_steps.append(step)
            continue
        vp = step.get("valid_players")
        vids = step.get("valid_player_ids")
        if (
            isinstance(vp, list)
            and len(vp) >= min_players
            and isinstance(vids, list)
            and len(vids) == len(vp)
        ):
            compact_fields, pool_id, _, pool_bytes = build_compact_player_chain_step(
                vp,
                vids,
                rarity_weights=step.get("rarity_weights"),
                rarity_buckets=rarity_buckets,
            )
            if write_pools and pools_dir:
                _write_lazy_name_pool(pools_dir, pool_id, pool_bytes)
            new_step = {
                k: v
                for k, v in step.items()
                if k not in ("valid_players", "valid_player_ids", "rarity_weights")
            }
            new_step.update(compact_fields)
            new_steps.append(new_step)
            changed = True
        else:
            new_steps.append(step)

    if not changed:
        return game_data
    return {**game_data, "steps": new_steps}


def load_player_chain(puzzle_num, include_rarity=True):
    """Returns (game_data_dict, extra_data_dict) for the player_chain game."""
    csv_path = "daily_player_chain_games.csv"
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    day_rows = index["rows_by_day"].get(puzzle_num, ())
    if not day_rows:
        print(f"  WARNING: No player_chain data for puzzle #{puzzle_num}")
        return None, None

    rows = sorted(day_rows, key=lambda x: int(x.get("step_number", 1)))
    first = rows[0]
    mv_map = _get_player_market_value_map() if include_rarity else None

    game_data = {
        "target_player": first.get("target_player", ""),
        "target_player_id": normalize_entity_id(first.get("target_player_id")),
        "target_nationality": first.get("target_nationality", ""),
        "target_position": first.get("target_position", ""),
        "total_steps": int(first.get("total_steps", len(rows))),
        "rarity_buckets": list(RARITY_BUCKETS),
        "steps": [],
    }

    for r in rows:
        raw_valid_players = json.loads(r.get("valid_players", "[]"))
        raw_valid_ids = json.loads(r.get("valid_player_ids", "[]") or "[]")
        valid_players, valid_player_ids = _dedupe_canonical_names_with_ids(
            raw_valid_players, raw_valid_ids
        )
        step_obj = {
            "step_number": int(r.get("step_number", 1)),
            "new_constraint": r.get("new_constraint", ""),
            "club": r.get("club", ""),
            "active_constraints": json.loads(r.get("active_constraints", "[]")),
            "active_clubs": json.loads(r.get("active_clubs", "[]")),
            "valid_players": valid_players,
        }
        if include_rarity:
            step_obj["rarity_weights"] = encode_rarity_weights(
                valid_players, pool_size=len(valid_players), mv_map=mv_map
            )
        if valid_player_ids:
            step_obj["valid_player_ids"] = valid_player_ids
        game_data["steps"].append(step_obj)

    extra = {}
    return game_data, extra


def _dedupe_canonical_names(names):
    if not isinstance(names, list):
        return []
    return dedupe_canonical_names(names)


def _dedupe_canonical_names_with_ids(names, ids):
    if not isinstance(names, list):
        return [], []
    if not isinstance(ids, list) or len(ids) != len(names):
        return _dedupe_canonical_names(names), []
    seen = {}
    for raw_name, raw_id in zip(names, ids):
        if not raw_name or not isinstance(raw_name, str):
            continue
        clean = strip_invisible_chars(raw_name)
        if not clean:
            continue
        norm_k = normalize_player_name(clean)
        if not norm_k:
            continue
        pid = normalize_entity_id(raw_id)
        key = ("id", str(pid)) if pid is not None else ("name", norm_k)
        if key not in seen:
            seen[key] = [clean, pid]
        else:
            seen[key][0] = prefer_canonical_display_name(seen[key][0], clean)
    deduped_names = [entry[0] for entry in seen.values()]
    aligned_ids = [entry[1] for entry in seen.values()]
    return deduped_names, aligned_ids


def _dedupe_players_by_id(names, ids):
    """
    Deduplicate aligned (valid_players, valid_player_ids) lists strictly by normalized player_id
    so legitimate same-club homonyms remain distinct while duplicate IDs are removed.
    """
    if not isinstance(names, list):
        return [], []
    if not isinstance(ids, list) or len(ids) != len(names):
        return _dedupe_canonical_names(names), []

    deduped_names = []
    deduped_ids = []
    seen_pids = set()
    for raw_name, raw_id in zip(names, ids):
        name = str(raw_name or "").strip()
        norm_pid = normalize_entity_id(raw_id)
        if not name or norm_pid is None:
            continue
        pid_key = str(norm_pid)
        if pid_key in seen_pids:
            continue
        seen_pids.add(pid_key)
        deduped_names.append(name)
        deduped_ids.append(norm_pid)
    return deduped_names, deduped_ids


def load_passport_fc(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the passport_fc game."""
    csv_path = "daily_passport_fc_games.csv"
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    day_rows = index["rows_by_day"].get(puzzle_num, ())
    if not day_rows:
        print(f"  WARNING: No passport_fc data for puzzle #{puzzle_num}")
        return None, None

    rows = sorted(day_rows, key=lambda x: int(x.get("step_number", 1)))
    first = rows[0]
    mv_map = _get_player_market_value_map()

    game_data = {
        "club": first.get("club", ""),
        "total_steps": int(first.get("total_steps", len(rows))),
        "rarity_buckets": list(RARITY_BUCKETS),
        "steps": [],
    }

    for r in rows:
        raw_v_players = json.loads(r.get("valid_players", "[]") or "[]")
        raw_v_ids = json.loads(r.get("valid_player_ids", "[]") or "[]")
        if isinstance(raw_v_ids, list) and len(raw_v_ids) == len(raw_v_players) and raw_v_ids:
            v_players, v_player_ids = _dedupe_players_by_id(raw_v_players, raw_v_ids)
        else:
            v_players = _dedupe_canonical_names(raw_v_players)
            v_player_ids = []
        s_players = _dedupe_canonical_names(json.loads(r.get("sample_players", "[]") or "[]"))
        p_size = len(v_players) if v_players else int(r.get("pool_size", 0))
        step_nat = r.get("nationality", "")
        game_data["steps"].append(
            {
                "step_number": int(r.get("step_number", 1)),
                "difficulty": r.get("difficulty", ""),
                "nationality": step_nat,
                "pool_size": p_size,
                "sample_players": s_players,
                "valid_players": v_players,
                "valid_player_ids": v_player_ids,
                "rarity_weights": encode_rarity_weights(v_players, pool_size=p_size, mv_map=mv_map),
            }
        )

    extra = {}
    return game_data, extra


def load_played_with(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the played_with game."""
    csv_path = "daily_played_with_games.csv"
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    day_rows = index["rows_by_day"].get(puzzle_num, ())
    if not day_rows:
        print(f"  WARNING: No played_with data for puzzle #{puzzle_num}")
        return None, None

    rows = sorted(day_rows, key=lambda x: int(x.get("step_number", 1)))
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


def load_anyone_but(puzzle_num, csv_path="daily_anyone_but_games.csv"):
    """Returns (game_data_dict, extra_data_dict) for the anyone_but game."""
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    day_rows = index["rows_by_day"].get(puzzle_num, ())
    if not day_rows:
        print(f"  WARNING: No anyone_but data for puzzle #{puzzle_num}")
        return None, None

    rows = sorted(day_rows, key=lambda x: int(x.get("table_number", 1)))
    first = rows[0]

    raw_excl_id = normalize_entity_id(first.get("excluded_player_id"))
    mv_map = _get_player_market_value_map()
    game_data = {
        "excluded_player": first.get("excluded_player", ""),
        "excluded_player_id": raw_excl_id if raw_excl_id is not None else 0,
        "total_tables": int(first.get("total_tables", len(rows))),
        "rarity_buckets": list(RARITY_BUCKETS),
        "tables": [],
    }

    for r in rows:
        raw_answers = json.loads(r.get("answers", "[]"))
        raw_answer_ids = json.loads(r.get("answer_player_ids", "[]") or "[]")
        answers, answer_player_ids = _dedupe_canonical_names_with_ids(raw_answers, raw_answer_ids)
        table_obj = {
            "table_number": int(r.get("table_number", 1)),
            "label": r.get("table_label", ""),
            "answer_count": len(answers),
            "answers": answers,
            "rarity_weights": encode_rarity_weights(answers, pool_size=len(answers), mv_map=mv_map),
        }
        if answer_player_ids:
            table_obj["answer_player_ids"] = answer_player_ids
        game_data["tables"].append(table_obj)

    extra = {}
    return game_data, extra


def load_this_and_that(puzzle_num, csv_path="daily_this_and_that_games.csv"):
    """Returns (game_data_dict, extra_data_dict) for the this_and_that game."""
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    day_rows = index["rows_by_day"].get(puzzle_num, ())
    row = day_rows[0] if day_rows else None
    if not row:
        print(f"  WARNING: No this_and_that data for puzzle #{puzzle_num}")
        return None, None

    raw_names = json.loads(row.get("answer_names", "[]"))
    raw_valid_ids = json.loads(row.get("valid_player_ids", "[]") or "[]")
    answer_names, valid_player_ids = _dedupe_canonical_names_with_ids(raw_names, raw_valid_ids)
    raw_details = json.loads(row.get("answer_details", "[]"))
    answer_details = dedupe_canonical_records(raw_details, name_key="name")
    mv_map = _get_player_market_value_map()
    for detail in answer_details:
        if isinstance(detail, dict) and detail.get("player_id") is not None:
            detail["player_id"] = normalize_entity_id(detail.get("player_id"))

    game_data = {
        "category": row.get("category", "club_club"),
        "statement_a": row.get("statement_a", ""),
        "statement_b": row.get("statement_b", ""),
        "statement_a_es": row.get("statement_a_es", ""),
        "statement_b_es": row.get("statement_b_es", ""),
        "total_answers": len(answer_names),
        "answer_names": answer_names,
        "answer_details": answer_details,
        "rarity_buckets": list(RARITY_BUCKETS),
        "rarity_weights": encode_rarity_weights(
            answer_names, pool_size=len(answer_names), mv_map=mv_map
        ),
    }
    if valid_player_ids:
        game_data["valid_player_ids"] = valid_player_ids

    extra = {}
    return game_data, extra


def load_linem_up(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the linem_up game."""
    csv_path = "daily_linem_up_games.csv"
    index = _get_csv_row_index(csv_path)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    row_count = index["row_count"]
    if row_count == 0:
        print(f"  ERROR: {csv_path} is empty.")
        return None, None

    # Seamless cycle if puzzle_num exceeds the initial pool
    target_day = ((puzzle_num - 1) % row_count) + 1
    target_rows = index["rows_by_day"].get(target_day)
    row = target_rows[0] if target_rows else index["first_row"]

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
    index = _get_csv_row_index(csv_path, default_day=0)
    if index is None:
        print(f"  ERROR: {csv_path} not found.")
        return None, None

    day_rows = index["rows_by_day"].get(puzzle_num, ())
    row = day_rows[0] if day_rows else None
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


def load_more_or_less(puzzle_num):
    """Returns (game_data_dict, extra_data_dict) for the more_or_less game."""
    stats_path = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
    if not os.path.exists(stats_path):
        print(f"  ERROR: {stats_path} not found.")
        return None, None

    game_data = generate_more_or_less_puzzle(puzzle_num, stats_path=stats_path)
    for node in game_data.get("chain", []):
        nat = str(node.get("nationality", "") or "").strip()
        node["flag"] = get_flag_emoji(nat) if nat else ""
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
    "more_or_less": load_more_or_less,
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
    "more_or_less": "DAILY_MOREORLESS_GAME",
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
    "more_or_less": [
        r"const\s+DAILY_MOREORLESS_GAME\s*=\s*\{[\s\S]*?\};",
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
    with open(resolved_path, encoding="utf-8") as f:
        data = json.load(f)
    if games_json_path is None:
        _CACHED_ALL_GAMES = data
    return data


def _get_stable_file_lastmod(rel_path, root_dir=ROOT_DIR):
    """Returns a stable YYYY-MM-DD modification date for a utility page (git commit date or file mtime)."""
    return get_stable_file_lastmod(rel_path, root_dir=root_dir)


def generate_sitemap_xml(games, root_dir=ROOT_DIR, build_date=None):
    """
    Deterministically generates sitemap.xml (<sitemapindex>), sitemap-core.xml, and
    sitemap-archive.xml from live entries in games.json and retained dated archives.
    - Includes xmlns:xhtml="http://www.w3.org/1999/xhtml" with bidirectional en, es, and x-default alternates
      on every URL in both sitemap-core.xml and sitemap-archive.xml.
    - Uses current UTC date (YYYY-MM-DD) for daily hub and game URLs, immutable archive dates for
      dated answer recaps, and stable file modification dates for utility pages.
    - Excludes back-in-time playable archive variants (*_d1.html ... *_d7.html).
    """
    site_url = "https://playmaker.best"
    daily_lastmod = build_date or datetime.now(UTC).strftime("%Y-%m-%d")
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
        ("pt-BR", f"{site_url}/pt/"),
        ("x-default", f"{site_url}/"),
    ]

    core_sections = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
        '        xmlns:xhtml="http://www.w3.org/1999/xhtml">',
        "  <!-- English Pages -->",
        _url_block(f"{site_url}/", daily_lastmod, "daily", "1.0", hub_alternates),
    ]

    content_hub_pairs = [
        ("leagues/", "es/ligas/", "weekly", "0.85"),
        ("leagues/premier-league/", "es/ligas/premier-league/", "weekly", "0.85"),
        ("leagues/la-liga/", "es/ligas/la-liga/", "weekly", "0.85"),
        ("leagues/champions-league/", "es/ligas/champions-league/", "weekly", "0.85"),
        ("leagues/serie-a/", "es/ligas/serie-a/", "weekly", "0.85"),
        ("leagues/bundesliga/", "es/ligas/bundesliga/", "weekly", "0.85"),
        ("leagues/ligue-1/", "es/ligas/ligue-1/", "weekly", "0.85"),
        ("leagues/world-cup/", "es/ligas/mundial/", "weekly", "0.85"),
        ("leagues/brasileirao/", "es/ligas/brasileirao/", "weekly", "0.85"),
        ("leagues/copa-libertadores/", "es/ligas/copa-libertadores/", "weekly", "0.85"),
        ("guides/", "es/guias/", "monthly", "0.85"),
        ("guides/football-wordle-games/", "es/guias/juegos-wordle-futbol/", "monthly", "0.85"),
        ("guides/how-to-play/", "es/guias/como-jugar/", "monthly", "0.85"),
        (
            "guides/transfer-trivia-fact-check/",
            "es/guias/verificacion-datos-fichajes/",
            "monthly",
            "0.85",
        ),
        (
            "guides/more-or-less-strategy/",
            "es/guias/estrategia-mas-o-menos/",
            "monthly",
            "0.85",
        ),
        (
            "guides/transfer-destination-strategy/",
            "es/guias/estrategia-destino-de-fichaje/",
            "monthly",
            "0.85",
        ),
        (
            "guides/linem-up-strategy/",
            "es/guias/estrategia-once-inicial/",
            "monthly",
            "0.85",
        ),
        (
            "guides/top-transfers-strategy/",
            "es/guias/estrategia-top-fichajes/",
            "monthly",
            "0.85",
        ),
        (
            "guides/club-connect-strategy/",
            "es/guias/estrategia-conexion-de-clubes/",
            "monthly",
            "0.85",
        ),
        (
            "guides/player-chain-strategy/",
            "es/guias/estrategia-cadena-de-jugadores/",
            "monthly",
            "0.85",
        ),
        (
            "guides/teammates-strategy/",
            "es/guias/estrategia-companeros/",
            "monthly",
            "0.85",
        ),
        (
            "guides/top-scorers-strategy/",
            "es/guias/estrategia-maximos-goleadores/",
            "monthly",
            "0.85",
        ),
        (
            "guides/this-and-that-strategy/",
            "es/guias/estrategia-esto-y-aquello/",
            "monthly",
            "0.85",
        ),
        (
            "guides/played-with-strategy/",
            "es/guias/estrategia-jugo-con/",
            "monthly",
            "0.85",
        ),
        (
            "guides/passport-fc-strategy/",
            "es/guias/estrategia-pasaporte-fc/",
            "monthly",
            "0.85",
        ),
        (
            "guides/anyone-but-strategy/",
            "es/guias/estrategia-cualquiera-menos/",
            "monthly",
            "0.85",
        ),
        (
            "guides/daily-football-trivia-alternatives/",
            "es/guias/alternativas-trivia-futbol-diaria/",
            "monthly",
            "0.85",
        ),
        (
            "guides/2-player-football-trivia/",
            "es/guias/trivia-futbol-2-jugadores/",
            "monthly",
            "0.85",
        ),
        (
            "guides/football-trivia-mistakes/",
            "es/guias/errores-trivia-futbol/",
            "monthly",
            "0.85",
        ),
        *(
            (en_path.lstrip("/"), es_path.lstrip("/"), "weekly", "0.85")
            for en_path, es_path in __import__(
                "scripts.build_entity_hubs", fromlist=["ALL_ENTITY_ROUTES"]
            ).ALL_ENTITY_ROUTES
        ),
        *(
            (en_path.lstrip("/"), es_path.lstrip("/"), "weekly", "0.85")
            for en_path, es_path in __import__(
                "scripts.build_play_modifier_hubs", fromlist=["PLAY_MODIFIER_ROUTES"]
            ).PLAY_MODIFIER_ROUTES
        ),
        *(
            (en_path.lstrip("/"), es_path.lstrip("/"), "weekly", "0.85")
            for _, en_path, es_path in CURATED_LEAGUE_MODE_ROUTES
        ),
        ("trivia/", "es/trivia/", "weekly", "0.85"),
        ("answers/", "es/respuestas/", "daily", "0.85"),
    ]

    try:
        base_dt = date.fromisoformat(daily_lastmod)
    except ValueError:
        base_dt = datetime.now(UTC).date()
    from scripts.build_trivia_and_answers import DATED_ARCHIVE_RETENTION_DAYS

    cutoff_dt = base_dt - timedelta(days=DATED_ARCHIVE_RETENTION_DAYS)
    en_answers_dir = os.path.join(root_dir, "answers")
    es_answers_dir = os.path.join(root_dir, "es", "respuestas")
    discovered_dates = []
    if os.path.isdir(en_answers_dir) and os.path.isdir(es_answers_dir):
        for entry in sorted(os.listdir(en_answers_dir), reverse=True):
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", entry):
                continue
            try:
                entry_dt = date.fromisoformat(entry)
            except ValueError:
                continue
            if not (cutoff_dt <= entry_dt < base_dt):
                continue
            if os.path.isfile(os.path.join(en_answers_dir, entry, "index.html")) and os.path.isfile(
                os.path.join(es_answers_dir, entry, "index.html")
            ):
                discovered_dates.append(entry)
    if not discovered_dates:
        discovered_dates = [(base_dt - timedelta(days=d)).strftime("%Y-%m-%d") for d in range(1, 8)]
    dated_answer_pairs = [
        (
            f"answers/{archive_date}/",
            f"es/respuestas/{archive_date}/",
            archive_date,
            "weekly",
            "0.75",
        )
        for archive_date in discovered_dates
    ]

    pt_hub_by_en_path = {
        "leagues/brasileirao/": "pt/ligas/brasileirao/",
        "leagues/copa-libertadores/": "pt/ligas/copa-libertadores/",
        "nations/brazil/": "pt/selecoes/brasil/",
        "nations/portugal/": "pt/selecoes/portugal/",
        "clubs/flamengo/": "pt/clubes/flamengo/",
        "clubs/palmeiras/": "pt/clubes/palmeiras/",
        "clubs/benfica/": "pt/clubes/benfica/",
        "clubs/porto/": "pt/clubes/porto/",
        "clubs/sporting-cp/": "pt/clubes/sporting-cp/",
    }

    for g in live_games:
        gid = g["id"]
        en_url = f"{site_url}/games/{gid}.html"
        es_url = f"{site_url}/es/games/{gid}.html"
        alts = [("en", en_url), ("es", es_url)]
        if gid in PT_PILOT_GAME_IDS:
            alts.append(("pt-BR", f"{site_url}/pt/games/{gid}.html"))
        alts.append(("x-default", en_url))
        core_sections.append(_url_block(en_url, daily_lastmod, "daily", "0.9", alts))

    core_sections.append("")
    core_sections.append("  <!-- English League Hubs & Evergreen Guides -->")
    daily_content_hub_paths = {"answers/", "es/respuestas/"}
    for en_path, es_path, changefreq, priority in content_hub_pairs:
        en_url = f"{site_url}/{en_path}"
        es_url = f"{site_url}/{es_path}"
        alts = [("en", en_url), ("es", es_url)]
        if en_path in pt_hub_by_en_path:
            alts.append(("pt-BR", f"{site_url}/{pt_hub_by_en_path[en_path]}"))
        alts.append(("x-default", en_url))
        en_lastmod = (
            daily_lastmod
            if en_path in daily_content_hub_paths
            else get_manifest_lastmod(en_path, root_dir=root_dir, fallback_date=daily_lastmod)
        )
        core_sections.append(_url_block(en_url, en_lastmod, changefreq, priority, alts))

    core_sections.append("")
    core_sections.append("  <!-- Spanish Pages -->")
    core_sections.append(
        _url_block(f"{site_url}/es/", daily_lastmod, "daily", "1.0", hub_alternates)
    )

    for g in live_games:
        gid = g["id"]
        en_url = f"{site_url}/games/{gid}.html"
        es_url = f"{site_url}/es/games/{gid}.html"
        alts = [("en", en_url), ("es", es_url)]
        if gid in PT_PILOT_GAME_IDS:
            alts.append(("pt-BR", f"{site_url}/pt/games/{gid}.html"))
        alts.append(("x-default", en_url))
        core_sections.append(_url_block(es_url, daily_lastmod, "daily", "0.9", alts))

    core_sections.append("")
    core_sections.append("  <!-- Spanish League Hubs & Evergreen Guides -->")
    for en_path, es_path, changefreq, priority in content_hub_pairs:
        en_url = f"{site_url}/{en_path}"
        es_url = f"{site_url}/{es_path}"
        alts = [("en", en_url), ("es", es_url)]
        if en_path in pt_hub_by_en_path:
            alts.append(("pt-BR", f"{site_url}/{pt_hub_by_en_path[en_path]}"))
        alts.append(("x-default", en_url))
        es_lastmod = (
            daily_lastmod
            if es_path in daily_content_hub_paths
            else get_manifest_lastmod(es_path, root_dir=root_dir, fallback_date=daily_lastmod)
        )
        core_sections.append(_url_block(es_url, es_lastmod, changefreq, priority, alts))

    core_sections.append("")
    core_sections.append("  <!-- Portuguese (PT-BR) Core Pilot Pages -->")
    core_sections.append(
        _url_block(f"{site_url}/pt/", daily_lastmod, "daily", "1.0", hub_alternates)
    )
    for g in live_games:
        gid = g["id"]
        if gid not in PT_PILOT_GAME_IDS:
            continue
        en_url = f"{site_url}/games/{gid}.html"
        es_url = f"{site_url}/es/games/{gid}.html"
        pt_url = f"{site_url}/pt/games/{gid}.html"
        alts = [("en", en_url), ("es", es_url), ("pt-BR", pt_url), ("x-default", en_url)]
        core_sections.append(_url_block(pt_url, daily_lastmod, "daily", "0.9", alts))
    for en_path, es_path, changefreq, priority in content_hub_pairs:
        pt_path = pt_hub_by_en_path.get(en_path)
        if not pt_path:
            continue
        en_url = f"{site_url}/{en_path}"
        es_url = f"{site_url}/{es_path}"
        pt_url = f"{site_url}/{pt_path}"
        alts = [("en", en_url), ("es", es_url), ("pt-BR", pt_url), ("x-default", en_url)]
        pt_lastmod = get_manifest_lastmod(pt_path, root_dir=root_dir, fallback_date=daily_lastmod)
        core_sections.append(_url_block(pt_url, pt_lastmod, changefreq, priority, alts))

    core_sections.append("")
    core_sections.append("  <!-- Legal / Trust -->")
    trust_pairs = [
        ("about.html", "es/about.html", "pt/about.html", "0.8"),
        ("contact.html", "es/contact.html", "pt/contact.html", "0.8"),
        ("report-bug.html", "es/report-bug.html", "pt/report-bug.html", "0.8"),
        ("marketing.html", "es/marketing.html", None, "0.7"),
    ]
    for en_file, es_file, pt_file, priority in trust_pairs:
        en_url = f"{site_url}/{en_file}"
        es_url = f"{site_url}/{es_file}"
        alts = [("en", en_url), ("es", es_url)]
        if pt_file:
            pt_url = f"{site_url}/{pt_file}"
            alts.append(("pt-BR", pt_url))
        alts.append(("x-default", en_url))
        core_sections.append(
            _url_block(
                en_url,
                _get_stable_file_lastmod(en_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )
        core_sections.append(
            _url_block(
                es_url,
                _get_stable_file_lastmod(es_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )
        if pt_file:
            core_sections.append(
                _url_block(
                    pt_url,
                    _get_stable_file_lastmod(pt_file, root_dir=root_dir),
                    "monthly",
                    priority,
                    alts,
                )
            )

    legal_pairs = [
        ("privacy.html", "es/privacy.html", "pt/privacy.html", "0.6"),
        ("terms.html", "es/terms.html", "pt/terms.html", "0.6"),
    ]
    for en_file, es_file, pt_file, priority in legal_pairs:
        en_url = f"{site_url}/{en_file}"
        es_url = f"{site_url}/{es_file}"
        pt_url = f"{site_url}/{pt_file}"
        alts = [("en", en_url), ("es", es_url), ("pt-BR", pt_url), ("x-default", en_url)]
        core_sections.append(
            _url_block(
                en_url,
                _get_stable_file_lastmod(en_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )
        core_sections.append(
            _url_block(
                es_url,
                _get_stable_file_lastmod(es_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )
        core_sections.append(
            _url_block(
                pt_url,
                _get_stable_file_lastmod(pt_file, root_dir=root_dir),
                "monthly",
                priority,
                alts,
            )
        )

    core_sections.append("</urlset>")
    core_xml = "\n".join(core_sections) + "\n"
    core_path = os.path.join(root_dir, "sitemap-core.xml")
    with open(core_path, "w", encoding="utf-8") as f:
        f.write(core_xml)

    archive_sections = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
        '        xmlns:xhtml="http://www.w3.org/1999/xhtml">',
        "  <!-- English Rolling 90-Day Dated Answer Archives -->",
    ]
    for en_path, es_path, archive_date, changefreq, priority in dated_answer_pairs:
        en_url = f"{site_url}/{en_path}"
        es_url = f"{site_url}/{es_path}"
        alts = [("en", en_url), ("es", es_url), ("x-default", en_url)]
        archive_sections.append(_url_block(en_url, archive_date, changefreq, priority, alts))

    archive_sections.append("")
    archive_sections.append("  <!-- Spanish Rolling 90-Day Dated Answer Archives -->")
    for en_path, es_path, archive_date, changefreq, priority in dated_answer_pairs:
        en_url = f"{site_url}/{en_path}"
        es_url = f"{site_url}/{es_path}"
        alts = [("en", en_url), ("es", es_url), ("x-default", en_url)]
        archive_sections.append(_url_block(es_url, archive_date, changefreq, priority, alts))

    archive_sections.append("</urlset>")
    archive_xml = "\n".join(archive_sections) + "\n"
    archive_path = os.path.join(root_dir, "sitemap-archive.xml")
    with open(archive_path, "w", encoding="utf-8") as f:
        f.write(archive_xml)

    archive_lastmod = discovered_dates[0] if discovered_dates else daily_lastmod
    index_xml = (
        "\n".join(
            [
                '<?xml version="1.0" encoding="UTF-8"?>',
                '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
                "  <sitemap>",
                f"    <loc>{site_url}/sitemap-core.xml</loc>",
                f"    <lastmod>{daily_lastmod}</lastmod>",
                "  </sitemap>",
                "  <sitemap>",
                f"    <loc>{site_url}/sitemap-archive.xml</loc>",
                f"    <lastmod>{archive_lastmod}</lastmod>",
                "  </sitemap>",
                "</sitemapindex>",
            ]
        )
        + "\n"
    )
    out_path = os.path.join(root_dir, "sitemap.xml")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(index_xml)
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


_PARTIAL_HEADER_RE = re.compile(r"<!--\s*PARTIAL:game_header\s*-->")
_PARTIAL_FOOTER_RE = re.compile(r"<!--\s*PARTIAL:game_footer\s*-->")
_PARTIAL_HTP_RE = re.compile(
    r"<!--\s*PARTIAL:how_to_play_modal\s*-->(.*?)<!--\s*/PARTIAL:how_to_play_modal\s*-->",
    re.DOTALL,
)
_PARTIAL_RESULT_BLOCK_RE = re.compile(
    r"<!--\s*PARTIAL:result_modal(?P<attrs>[^>]*?)-->(?P<body>.*?)<!--\s*/PARTIAL:result_modal\s*-->",
    re.DOTALL,
)
_PARTIAL_ATTR_RE = re.compile(r'([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*"([^"]*)"')
_SLOT_RE = re.compile(
    r"<!--\s*SLOT:(?P<name>[a-zA-Z0-9_]+)\s*-->(?P<content>.*?)<!--\s*/SLOT:(?P=name)\s*-->",
    re.DOTALL,
)
_UNRESOLVED_PARTIAL_TOKEN_RE = re.compile(r"<!--\s*/?(?:PARTIAL|SLOT):[^>]*-->|\{\{[A-Z0-9_]+\}\}")


def _resolve_partials_dir(partials_dir=None):
    if partials_dir is not None:
        return partials_dir
    if os.path.isabs(PARTIALS_DIR):
        return PARTIALS_DIR
    return os.path.join(ROOT_DIR, PARTIALS_DIR)


def _load_partial_file(partial_name, resolved_partials_dir):
    path = os.path.join(resolved_partials_dir, f"{partial_name}.html")
    if not os.path.isfile(path):
        raise FileNotFoundError(f"Template partial not found: {path}")
    with open(path, encoding="utf-8") as f:
        return f.read().rstrip("\n")


def expand_template_partials(html, game_cfg, partials_dir=None):
    """Expand build-time HTML partials and game-specific slots using Python stdlib only."""
    resolved_partials_dir = _resolve_partials_dir(partials_dir)
    expanded = html

    if _PARTIAL_HEADER_RE.search(expanded):
        game_slug = (game_cfg or {}).get("id")
        if not game_slug or not isinstance(game_slug, str):
            raise ValueError("game_cfg['id'] is required to expand PARTIAL:game_header")
        header_tpl = _load_partial_file("game_header", resolved_partials_dir)
        header_html = header_tpl.replace("{{GAME_SLUG}}", game_slug)
        expanded = _PARTIAL_HEADER_RE.sub(lambda _m: header_html, expanded)

    if _PARTIAL_FOOTER_RE.search(expanded):
        footer_html = _load_partial_file("game_footer", resolved_partials_dir)
        expanded = _PARTIAL_FOOTER_RE.sub(lambda _m: footer_html, expanded)

    if _PARTIAL_HTP_RE.search(expanded):
        htp_tpl = _load_partial_file("how_to_play_modal", resolved_partials_dir)

        def _replace_htp(match):
            body = match.group(1).strip("\n")
            if not body.strip():
                raise ValueError("PARTIAL:how_to_play_modal requires a non-empty rules body")
            return htp_tpl.replace("{{HOW_TO_PLAY_BODY}}", body)

        expanded = _PARTIAL_HTP_RE.sub(_replace_htp, expanded)

    if _PARTIAL_RESULT_BLOCK_RE.search(expanded):
        result_tpl = _load_partial_file("result_modal", resolved_partials_dir)

        def _replace_result(match):
            attrs = dict(_PARTIAL_ATTR_RE.findall(match.group("attrs") or ""))
            title = attrs.get("title", "").strip()
            score_label = attrs.get("score_label", "").strip()
            score_id = attrs.get("score_id", "modal-score").strip() or "modal-score"
            score_initial = attrs.get("score_initial", "0/0").strip() or "0/0"

            if not title:
                raise ValueError("PARTIAL:result_modal requires a non-empty 'title' attribute")
            if not score_label:
                raise ValueError(
                    "PARTIAL:result_modal requires a non-empty 'score_label' attribute"
                )

            body = match.group("body") or ""
            slots = {}
            for slot_m in _SLOT_RE.finditer(body):
                slot_name = slot_m.group("name")
                if slot_name not in ("extra", "post_stats"):
                    raise ValueError(f"Unsupported SLOT:{slot_name} inside PARTIAL:result_modal")
                slots[slot_name] = slot_m.group("content").strip("\n")

            extra_html = f"\n{slots['extra']}\n" if slots.get("extra", "").strip() else ""
            post_stats_html = (
                f"\n{slots['post_stats']}\n" if slots.get("post_stats", "").strip() else ""
            )

            return (
                result_tpl.replace("{{RESULT_MODAL_TITLE}}", title)
                .replace("{{RESULT_MODAL_SCORE_LABEL}}", score_label)
                .replace("{{RESULT_MODAL_SCORE_ID}}", score_id)
                .replace("{{RESULT_MODAL_SCORE_INITIAL}}", score_initial)
                .replace("{{RESULT_MODAL_EXTRA}}", extra_html)
                .replace("{{RESULT_MODAL_POST_STATS}}", post_stats_html)
            )

        expanded = _PARTIAL_RESULT_BLOCK_RE.sub(_replace_result, expanded)

    leftovers = _UNRESOLVED_PARTIAL_TOKEN_RE.findall(expanded)
    if leftovers:
        raise ValueError(
            f"Unresolved template partial/placeholder token(s): {', '.join(leftovers)}"
        )

    return expanded


def compile_game(
    game_cfg,
    puzzle_num,
    day_offset=0,
    max_back_days=7,
    content_puzzle_id=None,
    all_games=None,
    force=False,
    puzzle_date=None,
    output_dir=None,
    es_output_dir=None,
    pools_dir=None,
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

    with open(template_path, encoding="utf-8") as f:
        html = f.read()

    html = expand_template_partials(html, game_cfg)

    # Strip any previously injected data
    for pattern in STRIP_PATTERNS.get(game_id, []):
        html = re.sub(pattern, "", html)

    is_back_in_time = day_offset > 0
    resolved_puzzle_date = (
        puzzle_date
        if isinstance(puzzle_date, str) and re.match(r"^\d{4}-\d{2}-\d{2}$", puzzle_date)
        else (datetime.now(UTC) - timedelta(days=day_offset)).strftime("%Y-%m-%d")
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

    if game_id == "player_chain" and isinstance(game_data, dict):
        compact_kwargs = {}
        if pools_dir is not None:
            compact_kwargs["pools_dir"] = pools_dir
        serialized_game_data = compact_player_chain_game_data(game_data, **compact_kwargs)
        safe_game_data_json = _escape_inline_script_json(
            json.dumps(serialized_game_data, ensure_ascii=False, separators=(",", ":"))
        )
    else:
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
            seo_metadata=seo_meta,
            puzzle_num=puzzle_num,
            day_offset=day_offset,
            is_back_in_time=is_archive_page,
        )

        # Normalize shared asset query string versions and inline consent/prefetch snippets across EN and ES compiled pages
        en_html = inject_asset_version(en_html, ASSET_VERSION)
        en_html = inject_static_chunk_modulepreloads(en_html, ROOT_DIR)
        en_html = inject_static_day_nav_hrefs(
            en_html,
            game_id=game_id,
            day_offset=day_offset,
            max_back_days=max_back_days,
            puzzle_num=puzzle_num,
            is_permalink_page=is_permalink_page,
        )
        en_html = inject_inline_consent_init(en_html, ROOT_DIR)
        en_html = inject_inline_route_prefetch(en_html, ROOT_DIR)

        # Mark back-in-time and permalink archive pages as noindex, follow so crawlers consolidate canonicals
        if is_archive_page:
            en_html = re.sub(
                r'<meta\s+name="robots"\s+content="[^"]*"\s*/?>',
                '<meta name="robots" content="noindex, follow"/>',
                en_html,
                count=1,
                flags=re.IGNORECASE,
            )
            if not is_permalink_page and day_offset > 0:
                en_html = _rewrite_lang_switcher_archive_hrefs(en_html, game_id, day_offset)

        pt_html = None
        if game_id in PT_PILOT_GAME_IDS:
            pt_html = localize_for_portuguese(
                en_html,
                game_cfg,
                puzzle_num,
                is_archive_page,
                all_games=resolved_games,
                day_offset=0 if is_permalink_page else day_offset,
            )
            pt_html = inject_asset_version(pt_html, ASSET_VERSION)
            pt_html = inject_static_chunk_modulepreloads(pt_html, ROOT_DIR)
            pt_html = inject_inline_consent_init(pt_html, ROOT_DIR)
            pt_html = inject_inline_route_prefetch(pt_html, ROOT_DIR)
            if is_archive_page:
                pt_html = re.sub(
                    r'<meta\s+name="robots"\s+content="[^"]*"\s*/?>',
                    '<meta name="robots" content="noindex, follow"/>',
                    pt_html,
                    count=1,
                    flags=re.IGNORECASE,
                )
            pt_html = compact_compiled_game_html(pt_html)

        es_html = localize_for_spanish(
            en_html,
            game_cfg,
            puzzle_num,
            is_archive_page,
            all_games=resolved_games,
            day_offset=0 if is_permalink_page else day_offset,
        )
        es_html = inject_asset_version(es_html, ASSET_VERSION)
        es_html = inject_static_chunk_modulepreloads(es_html, ROOT_DIR)
        es_html = inject_inline_consent_init(es_html, ROOT_DIR)
        es_html = inject_inline_route_prefetch(es_html, ROOT_DIR)
        if is_archive_page:
            es_html = re.sub(
                r'<meta\s+name="robots"\s+content="[^"]*"\s*/?>',
                '<meta name="robots" content="noindex, follow"/>',
                es_html,
                count=1,
                flags=re.IGNORECASE,
            )
        if game_id in PT_PILOT_GAME_IDS:
            en_html = _inject_pt_pilot_head_and_switcher(
                en_html, game_id, lang="en", day_offset=0 if is_permalink_page else day_offset
            )
            es_html = _inject_pt_pilot_head_and_switcher(
                es_html, game_id, lang="es", day_offset=0 if is_permalink_page else day_offset
            )
        en_html = compact_compiled_game_html(en_html)
        es_html = compact_compiled_game_html(es_html)
        return en_html, es_html, pt_html

    compiled, es_compiled, pt_compiled = _render_en_and_es(is_back_in_time)

    # Determine output filename
    if day_offset == 0:
        out_name = f"{game_id}.html"
    else:
        out_name = f"{game_id}_d{day_offset}.html"

    # Write English version
    target_out_dir = output_dir if output_dir is not None else OUTPUT_DIR
    out_path = os.path.join(target_out_dir, out_name)
    os.makedirs(target_out_dir, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(compiled)

    # Write Spanish version
    target_es_out_dir = es_output_dir if es_output_dir is not None else ES_OUTPUT_DIR
    es_out_path = os.path.join(target_es_out_dir, out_name)
    os.makedirs(target_es_out_dir, exist_ok=True)
    with open(es_out_path, "w", encoding="utf-8") as f:
        f.write(es_compiled)

    # Write Portuguese pilot version when enabled
    if pt_compiled is not None and output_dir is None and es_output_dir is None:
        pt_out_path = os.path.join(PT_OUTPUT_DIR, out_name)
        os.makedirs(PT_OUTPUT_DIR, exist_ok=True)
        with open(pt_out_path, "w", encoding="utf-8") as f:
            f.write(pt_compiled)

    back_label = f" (back-in-time d{day_offset})" if is_back_in_time else ""
    print(f"  ✓ {out_path} & {es_out_path}  [puzzle #{puzzle_num}{back_label}]")
    return True


def export_published_puzzle_archive(
    game_cfg,
    today_puzzle_num,
    output_dir=None,
    force=False,
    schedule_ledger=None,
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

    launch_date_str = game_cfg.get("launchDate", "")
    launch_dt = (
        date.fromisoformat(launch_date_str) if launch_date_str else SHARED_DEFAULT_LAUNCH_DATE
    )
    cycle_days = game_cfg.get("cycleDays", TOTAL_DAYS)
    ledger = schedule_ledger if schedule_ledger is not None else load_schedule_ledger()

    written = 0
    skipped = 0
    for pnum in range(1, max_published + 1):
        out_file = os.path.join(archive_dir, f"p{pnum}.json")
        puzzle_date = launch_dt + timedelta(days=pnum - 1)
        _, content_id = resolve_puzzle_ids(
            puzzle_date,
            launch_date_str,
            game_id,
            cycle_days,
            ledger,
            cutover_date=LEDGER_CUTOVER_DATE,
            default_cycle_days=TOTAL_DAYS,
        )
        resolved_content_id = content_id if content_id is not None else pnum
        game_data, _ = loader(resolved_content_id)
        if game_data is None:
            continue
        if game_id == "player_chain" and isinstance(game_data, dict):
            game_data = compact_player_chain_game_data(game_data)
        payload = {
            "puzzleNum": pnum,
            "puzzleId": resolved_content_id,
            "data": game_data,
        }
        serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        if not force and os.path.isfile(out_file):
            try:
                with open(out_file, encoding="utf-8") as existing_f:
                    if existing_f.read() == serialized:
                        skipped += 1
                        continue
            except (OSError, UnicodeDecodeError):
                pass
        with open(out_file, "w", encoding="utf-8") as f:
            f.write(serialized)
        written += 1

    return {"written": written, "skipped": skipped, "removed": removed}


def puzzle_for_offset(
    off,
    launch_date_str="",
    game_id="",
    cycle_days=None,
    *,
    base_date=None,
    date_offset=0,
    forced_puzzle=0,
    random_puzzle=False,
    schedule_ledger=None,
    cycle_days_by_game=None,
):
    """Resolve `(chronological_puzzle_num, content_puzzle_id)` for a target date offset."""
    if base_date is None:
        base_dt = datetime.now(UTC).date()
    elif isinstance(base_date, datetime):
        base_dt = base_date.date()
    elif isinstance(base_date, str):
        base_dt = date.fromisoformat(base_date)
    else:
        base_dt = base_date

    target_date = base_dt + timedelta(days=date_offset - off)
    if cycle_days is None and game_id:
        cycle_map = cycle_days_by_game if cycle_days_by_game is not None else load_game_cycle_days()
        cycle_days = cycle_map.get(game_id, TOTAL_DAYS)
    effective_cycle = int(cycle_days) if cycle_days and int(cycle_days) > 0 else TOTAL_DAYS

    if random_puzzle:
        rand_p = rand_mod.randint(1, effective_cycle)
        return rand_p, rand_p
    if forced_puzzle > 0:
        p = forced_puzzle - off
        if p < 1:
            return None, None
        return p, p

    ledger = schedule_ledger if schedule_ledger is not None else load_schedule_ledger()
    return resolve_puzzle_ids(
        target_date,
        launch_date_str,
        game_id,
        effective_cycle,
        ledger,
        cutover_date=LEDGER_CUTOVER_DATE,
        default_cycle_days=TOTAL_DAYS,
    )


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
    parser.add_argument(
        "--rebuild-hubs",
        action="store_true",
        help="Regenerate bilingual content hubs, trivia banks, and answer hubs even on partial/custom builds.",
    )
    parser.add_argument(
        "--force-catalog-rebuild",
        action="store_true",
        help="Bypass catalog input fingerprint manifest and regenerate player and club shards from scratch.",
    )
    args = parser.parse_args()

    # Load games registry
    if not os.path.exists(GAMES_JSON):
        print(f"ERROR: {GAMES_JSON} not found.")
        return

    with open(GAMES_JSON, encoding="utf-8") as f:
        all_games = json.load(f)

    games = all_games
    if args.game:
        games = [g for g in all_games if g["id"] == args.game]
        if not games:
            print(f"ERROR: Game id '{args.game}' not found in {GAMES_JSON}.")
            return

    schedule_ledger = load_schedule_ledger()
    if schedule_ledger:
        print(f"📖 Loaded schedule ledger ({len(schedule_ledger)} dates mapped)")

    cycle_days_by_game = load_game_cycle_days(games=all_games)

    utc_now = datetime.now(UTC)

    # Determine (chronological_puzzle_num, content_puzzle_id) for target date and game
    def _puzzle_for_offset(off, launch_date_str="", game_id="", cycle_days=None):
        return puzzle_for_offset(
            off,
            launch_date_str=launch_date_str,
            game_id=game_id,
            cycle_days=cycle_days,
            base_date=utc_now.date(),
            date_offset=args.offset,
            forced_puzzle=args.puzzle,
            random_puzzle=args.random,
            schedule_ledger=schedule_ledger,
            cycle_days_by_game=cycle_days_by_game,
        )

    max_back = args.max_back_days

    print(f"\n=== Playmaker Compiler — {utc_now.strftime('%Y-%m-%d')} ===")
    print(f"Compiling {len(games)} game(s), today + {max_back} back-in-time days\n")

    # Export standalone player and club libraries
    export_static_libraries(force_rebuild=args.force_catalog_rebuild)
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
        pnum_today, content_today = _puzzle_for_offset(
            0, g_launch, game_id=gid, cycle_days=g_cycle_days
        )
        if pnum_today is not None:
            today_puzzle_date = (utc_now + timedelta(days=args.offset)).strftime("%Y-%m-%d")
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
            pnum_past, content_past = _puzzle_for_offset(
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
            past_puzzle_date = (utc_now + timedelta(days=args.offset - d)).strftime("%Y-%m-%d")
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
        should_export_archive = args.offset == 0 and args.puzzle == 0 and not args.random
        if pnum_today is not None and should_export_archive:
            archive_stats = export_published_puzzle_archive(
                game_cfg,
                pnum_today,
                output_dir=OUTPUT_DIR,
                force=args.force,
                schedule_ledger=schedule_ledger,
            )
            print(
                f"  ✓ games/puzzles/{gid}/p1..p{pnum_today}.json "
                f"(written={archive_stats['written']}, cached={archive_stats['skipped']}, "
                f"pruned={archive_stats['removed']})"
            )
        elif pnum_today is not None:
            print(
                f"  ℹ Skipping games/puzzles/{gid}/ archive export "
                "(custom --offset/--puzzle/--random flag active)"
            )

        print()

    build_base_date = (utc_now + timedelta(days=args.offset)).date()
    is_full_build = not (args.game or args.offset != 0 or args.puzzle > 0 or args.random)
    should_rebuild_hubs = is_full_build or args.rebuild_hubs
    if is_full_build:
        # Regenerate llms.txt, EN/ES homepage GEO surfaces, and legal footers deterministically
        geo_outputs = build_geo_surfaces.generate_all_geo_surfaces(
            all_games, ROOT_DIR, build_date=build_base_date.isoformat()
        )
        pt_home_path = generate_pt_homepage(
            all_games, ROOT_DIR, build_date=build_base_date.isoformat()
        )
        offline_outputs = build_offline_pages.generate_offline_pages(ROOT_DIR)
        sync_service_worker_and_homepages(ROOT_DIR, ASSET_VERSION)
        print(
            f"✓ Regenerated GEO surfaces: {geo_outputs['llms']}, "
            f"{geo_outputs['en_home']}, {geo_outputs['es_home']}, {pt_home_path}"
        )
        print(f"✓ Regenerated offline pages: {offline_outputs['en']}, {offline_outputs['es']}")
        print(f"✓ Synced sw.js and homepages to ASSET_VERSION={ASSET_VERSION}")
    elif args.rebuild_hubs:
        print(
            "ℹ Skipping GEO surface, legal footer, and sitemap rewrites "
            "(partial/custom build flags active; rebuilding content hubs via --rebuild-hubs)"
        )
    else:
        print(
            "ℹ Skipping content hub, GEO surface, legal footer, and sitemap rewrites "
            "(partial/custom build flags active)"
        )

    if should_rebuild_hubs:
        # Regenerate bilingual league hubs, evergreen guides, trivia banks, and yesterday answer hubs
        hub_outputs = build_content_hubs.generate_all_content_hubs(
            ROOT_DIR,
            puzzle_for_offset_fn=_puzzle_for_offset,
            build_date=build_base_date,
        )
        print(
            f"✓ Regenerated {len(hub_outputs)} bilingual content hubs, trivia banks, and answer hubs"
        )

    if is_full_build:
        # Regenerate sitemap.xml after all static hubs & trust pages have updated data/lastmod_manifest.json
        sitemap_path = generate_sitemap_xml(
            all_games, ROOT_DIR, build_date=build_base_date.isoformat()
        )
        print(f"✓ Regenerated sitemap: {sitemap_path}")

    print("=== Compilation complete ===\n")


if __name__ == "__main__":
    main()

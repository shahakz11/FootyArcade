#!/usr/bin/env python3
"""Generate bilingual offline fallback pages from one shared HTML template.

Renders ``offline.html`` (English) and ``es/offline.html`` (Spanish) from
``templates/offline/offline.html`` using explicit locale token dictionaries.
Uses only the Python standard library so it runs in lightweight CI jobs and
during full ``fetch_daily.py`` builds.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.build_league_mode_pages import LEAGUE_META, PROMOTED_MODES

TEMPLATE_REL_PATH = Path("templates") / "offline" / "offline.html"
PLACEHOLDER_RE = re.compile(r"\{\{([A-Z0-9_]+)\}\}")

LOCALE_OUTPUT_PATHS: dict[str, Path] = {
    "en": Path("offline.html"),
    "es": Path("es") / "offline.html",
    "pt": Path("pt") / "offline.html",
}

_PT_GAME_TITLES: dict[str, str] = {
    "top_transfers": "Top Transferências",
    "transfer_destination": "Destino da Transferência",
    "top_scorers": "Artilheiros",
    "club_connect": "Conexão de Clubes",
    "player_chain": "Cadeia de Jogadores",
    "played_with": "Jogou Com",
    "passport_fc": "Passaporte FC",
    "this_and_that": "Isso e Aquilo",
    "anyone_but": "Qualquer Um Menos",
    "linem_up": "Escalação",
    "teammates": "Companheiros",
    "more_or_less": "Mais ou Menos",
}

_PT_MODE_SLUGS: dict[str, str] = {
    "club_connect": "conexao-de-clubes",
    "top_transfers": "maiores-transferencias",
    "top_scorers": "maiores-artilheiros",
    "linem_up": "escalacao-historica",
    "this_and_that": "isso-e-aquilo",
    "player_chain": "cadeia-de-jogadores",
    "transfer_destination": "destino-da-transferencia",
    "played_with": "jogou-com",
    "teammates": "companheiros",
    "passport_fc": "passaporte-fc",
    "anyone_but": "qualquer-um-menos",
    "more_or_less": "mais-ou-menos",
}

_PT_LEAGUE_LABELS: dict[str, str] = {
    "brasileirao": "Brasileirão Série A",
    "copa-libertadores": "Copa Libertadores",
    "premier-league": "Premier League",
    "la-liga": "La Liga",
    "champions-league": "Liga dos Campeões",
    "europa-league": "Liga Europa",
    "copa-do-mundo": "Copa do Mundo",
    "world-cup": "Copa do Mundo",
    "serie-a": "Serie A",
    "bundesliga": "Bundesliga",
    "ligue-1": "Ligue 1",
}


def _js_object_literal(mapping: dict[str, str]) -> str:
    """Serialize a string-to-string dict as a compact JS object literal."""
    return json.dumps(mapping, ensure_ascii=False, separators=(",", ":"))


def _build_league_path_regex(prefix_escaped: str, _slug_key: str = "") -> str:
    """Build a compact JS regex literal matching League Mode routes while excluding hubs."""
    return rf"/^{prefix_escaped}([a-z0-9-]+)\/([a-z0-9-]+)(?:\/(?:index\.html)?)?$/"


def _build_league_mode_id_expr(slug_key: str) -> str:
    """Build a JS lookup expression mapping a locale's mode slug to its canonical game_id."""
    if slug_key == "slug_pt":
        mode_map = {_PT_MODE_SLUGS[mode["game_id"]]: mode["game_id"] for mode in PROMOTED_MODES}
        club_connect_slug = _PT_MODE_SLUGS["club_connect"]
        return (
            f"lg==='copa-do-mundo'&&lm[2]==='{club_connect_slug}'?'':"
            f"({_js_object_literal(mode_map)})[lm[2]]"
        )
    if all(mode[slug_key] == mode["game_id"].replace("_", "-") for mode in PROMOTED_MODES):
        return "((k)=>T[k]?k:'')(lm[2].replace(/-/g,'_'))"
    mode_map = {mode[slug_key]: mode["game_id"] for mode in PROMOTED_MODES}
    return f"({_js_object_literal(mode_map)})[lm[2]]"


def _build_league_label_expr(locale: str) -> str:
    """Build a JS expression mapping a league slug to its localized display label."""
    label_map: dict[str, str] = {}
    if locale == "es":
        for league_slug, meta in LEAGUE_META.items():
            es_slug = meta["hub_es"].strip("/").split("/")[-1]
            label_map[es_slug] = meta["name_es"]
            if league_slug != es_slug:
                # Retain legacy /es/ligas/world-cup/ compatibility for previously cached entries.
                label_map[league_slug] = meta["name_es"]
    elif locale == "pt":
        label_map.update(_PT_LEAGUE_LABELS)
        for league_slug, meta in LEAGUE_META.items():
            label_map.setdefault(league_slug, meta["name_en"])
    else:
        for league_slug, meta in LEAGUE_META.items():
            label_map[league_slug] = meta["name_en"]
    return f"({_js_object_literal(label_map)})[lg]||tc(lg)"


LOCALE_CONFIGS: dict[str, dict[str, str]] = {
    "en": {
        "LANG": "en",
        "PAGE_TITLE": "Offline | Playmaker",
        "MANIFEST_HREF": "/manifest.json",
        "APPLE_TOUCH_ICON_HREF": "/assets/apple-touch-icon.png",
        "HOME_HREF": "/",
        "HEADER_LOBBY_LABEL": "Arcade Lobby",
        "BADGE_TEXT": "Connection Lost",
        "HEADING_TEXT": "You're Offline",
        "DESCRIPTION_TEXT": (
            "This match hasn't been saved for offline play yet. "
            "Check your internet connection and try again, or return to the Playmaker lobby."
        ),
        "CACHED_GAMES_HEADING": "Play Cached Games",
        "RETRY_BUTTON_LABEL": "Try Again",
        "LOBBY_BUTTON_LABEL": "Back to Arcade Lobby",
        "LANG_SWITCH_PROMPT": "Other languages:",
        "ALT1_LANG": "es",
        "ALT1_OFFLINE_HREF": "/es/offline.html",
        "ALT1_OFFLINE_LABEL": "Ver en español",
        "ALT2_LANG": "pt-BR",
        "ALT2_OFFLINE_HREF": "/pt/offline.html",
        "ALT2_OFFLINE_LABEL": "Ver em português",
        "FOOTER_HOME_LABEL": "Home",
        "ALT1_HOME_HREF": "/es/",
        "FOOTER_ALT1_LANG_LABEL": "Español",
        "ALT2_HOME_HREF": "/pt/",
        "FOOTER_ALT2_LANG_LABEL": "Português",
        "LOBBY_PATH_CHECK_EXPR": "p==='/'||p==='/index.html'",
        "GAME_PATH_REGEX": r"/^\/games\/([a-z0-9_-]+?)(_d\d+)?(?:_p\d+)?\.html$/",
        "GAME_PATH_PREFIX": "/games/",
        "LEAGUE_PATH_REGEX": _build_league_path_regex(r"\/leagues\/", "slug_en"),
        "LEAGUE_PATH_PREFIX": "/leagues/",
        "LEAGUE_MODE_ID_EXPR": _build_league_mode_id_expr("slug_en"),
        "LEAGUE_LABEL_EXPR": _build_league_label_expr("en"),
    },
    "es": {
        "LANG": "es",
        "PAGE_TITLE": "Sin Conexión | Playmaker",
        "MANIFEST_HREF": "/es/manifest.json",
        "APPLE_TOUCH_ICON_HREF": "/assets/apple-touch-icon.png",
        "HOME_HREF": "/es/",
        "HEADER_LOBBY_LABEL": "Lobby del Arcade",
        "BADGE_TEXT": "Conexión Perdida",
        "HEADING_TEXT": "Estás Sin Conexión",
        "DESCRIPTION_TEXT": (
            "Este reto aún no está guardado para jugar sin internet. "
            "Comprueba tu conexión e inténtalo de nuevo, o vuelve al lobby de Playmaker."
        ),
        "CACHED_GAMES_HEADING": "Juegos Guardados Sin Conexión",
        "RETRY_BUTTON_LABEL": "Reintentar",
        "LOBBY_BUTTON_LABEL": "Volver al Lobby del Arcade",
        "LANG_SWITCH_PROMPT": "Otros idiomas:",
        "ALT1_LANG": "en",
        "ALT1_OFFLINE_HREF": "/offline.html",
        "ALT1_OFFLINE_LABEL": "View in English",
        "ALT2_LANG": "pt-BR",
        "ALT2_OFFLINE_HREF": "/pt/offline.html",
        "ALT2_OFFLINE_LABEL": "Ver em português",
        "FOOTER_HOME_LABEL": "Inicio",
        "ALT1_HOME_HREF": "/",
        "FOOTER_ALT1_LANG_LABEL": "English",
        "ALT2_HOME_HREF": "/pt/",
        "FOOTER_ALT2_LANG_LABEL": "Português",
        "LOBBY_PATH_CHECK_EXPR": "p==='/es/'||p==='/es'||p==='/es/index.html'",
        "GAME_PATH_REGEX": r"/^\/es\/games\/([a-z0-9_-]+?)(_d\d+)?(?:_p\d+)?\.html$/",
        "GAME_PATH_PREFIX": "/es/games/",
        "LEAGUE_PATH_REGEX": _build_league_path_regex(r"\/es\/ligas\/", "slug_es"),
        "LEAGUE_PATH_PREFIX": "/es/ligas/",
        "LEAGUE_MODE_ID_EXPR": _build_league_mode_id_expr("slug_es"),
        "LEAGUE_LABEL_EXPR": _build_league_label_expr("es"),
    },
    "pt": {
        "LANG": "pt-BR",
        "PAGE_TITLE": "Sem Conexão | Playmaker",
        "MANIFEST_HREF": "/pt/manifest.json",
        "APPLE_TOUCH_ICON_HREF": "/assets/apple-touch-icon.png",
        "HOME_HREF": "/pt/",
        "HEADER_LOBBY_LABEL": "Lobby do Arcade",
        "BADGE_TEXT": "Conexão Perdida",
        "HEADING_TEXT": "Você Está Sem Conexão",
        "DESCRIPTION_TEXT": (
            "Este desafio ainda não foi salvo para jogar sem internet. "
            "Verifique sua conexão e tente novamente, ou volte ao lobby do Playmaker."
        ),
        "CACHED_GAMES_HEADING": "Jogos Salvos Sem Conexão",
        "RETRY_BUTTON_LABEL": "Tentar Novamente",
        "LOBBY_BUTTON_LABEL": "Voltar ao Lobby do Arcade",
        "LANG_SWITCH_PROMPT": "Outros idiomas:",
        "ALT1_LANG": "en",
        "ALT1_OFFLINE_HREF": "/offline.html",
        "ALT1_OFFLINE_LABEL": "View in English",
        "ALT2_LANG": "es",
        "ALT2_OFFLINE_HREF": "/es/offline.html",
        "ALT2_OFFLINE_LABEL": "Ver en español",
        "FOOTER_HOME_LABEL": "Início",
        "ALT1_HOME_HREF": "/",
        "FOOTER_ALT1_LANG_LABEL": "English",
        "ALT2_HOME_HREF": "/es/",
        "FOOTER_ALT2_LANG_LABEL": "Español",
        "LOBBY_PATH_CHECK_EXPR": "p==='/pt/'||p==='/pt'||p==='/pt/index.html'",
        "GAME_PATH_REGEX": r"/^\/pt\/games\/([a-z0-9_-]+?)(_d\d+)?(?:_p\d+)?\.html$/",
        "GAME_PATH_PREFIX": "/pt/games/",
        "LEAGUE_PATH_REGEX": _build_league_path_regex(r"\/pt\/ligas\/", "slug_pt"),
        "LEAGUE_PATH_PREFIX": "/pt/ligas/",
        "LEAGUE_MODE_ID_EXPR": _build_league_mode_id_expr("slug_pt"),
        "LEAGUE_LABEL_EXPR": _build_league_label_expr("pt"),
    },
}


def load_offline_template(root_dir: str | Path | None = None) -> str:
    """Read the canonical offline HTML template from disk."""
    base_dir = Path(root_dir) if root_dir is not None else ROOT_DIR
    template_path = base_dir / TEMPLATE_REL_PATH
    return template_path.read_text(encoding="utf-8")


def load_offline_game_titles(
    locale: str,
    root_dir: str | Path | None = None,
) -> dict[str, str]:
    """Read compact ``id`` -> localized title mapping from ``games.json``."""
    if locale not in LOCALE_CONFIGS:
        raise ValueError(f"Unsupported offline page locale: {locale!r}")

    base_dir = Path(root_dir) if root_dir is not None else ROOT_DIR
    games_path = base_dir / "games.json"
    if not games_path.is_file():
        games_path = ROOT_DIR / "games.json"

    catalog = json.loads(games_path.read_text(encoding="utf-8"))
    if not isinstance(catalog, list):
        raise ValueError("games.json must contain a JSON array")

    titles: dict[str, str] = {}
    for entry in catalog:
        if not isinstance(entry, dict):
            continue
        game_id = entry.get("id")
        if not isinstance(game_id, str) or not game_id:
            continue
        if locale == "es":
            title = entry.get("name_es") or entry.get("name") or ""
        elif locale == "pt":
            title = _PT_GAME_TITLES.get(game_id) or entry.get("name_pt") or entry.get("name") or ""
        else:
            title = entry.get("name") or ""
        titles[game_id] = str(title)
    return titles


def serialize_offline_game_titles_js(titles: dict[str, str]) -> str:
    """Serialize title map as compact inline JS object literal safe inside <script>."""
    raw = json.dumps(titles, ensure_ascii=False, separators=(",", ":"))
    return raw.replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def render_offline_page(
    locale: str,
    template_text: str | None = None,
    root_dir: str | Path | None = None,
) -> str:
    """Render an offline fallback page for ``locale`` ('en' or 'es')."""
    if locale not in LOCALE_CONFIGS:
        raise ValueError(f"Unsupported offline page locale: {locale!r}")

    source = (
        template_text if template_text is not None else load_offline_template(root_dir=root_dir)
    )
    tokens = dict(LOCALE_CONFIGS[locale])
    tokens["CATALOG_TITLES_JSON"] = serialize_offline_game_titles_js(
        load_offline_game_titles(locale, root_dir=root_dir)
    )

    def _replace(match: re.Match[str]) -> str:
        key = match.group(1)
        if key not in tokens:
            raise KeyError(f"Missing token {key!r} for locale {locale!r}")
        return tokens[key]

    rendered = PLACEHOLDER_RE.sub(_replace, source)
    leftover = PLACEHOLDER_RE.findall(rendered)
    if leftover:
        raise ValueError(
            f"Unreplaced placeholders remain for locale {locale!r}: {sorted(set(leftover))}"
        )
    return rendered


def generate_offline_pages(
    root_dir: str | Path | None = None,
    template_root_dir: str | Path | None = None,
) -> dict[str, str]:
    """Generate ``offline.html`` and ``es/offline.html`` under ``root_dir``.

    Returns a mapping of locale code to the written file path string.
    """
    out_root = Path(root_dir) if root_dir is not None else ROOT_DIR
    tpl_root = Path(template_root_dir) if template_root_dir is not None else ROOT_DIR
    if not (tpl_root / TEMPLATE_REL_PATH).is_file() and (out_root / TEMPLATE_REL_PATH).is_file():
        tpl_root = out_root

    template_text = load_offline_template(root_dir=tpl_root)
    written: dict[str, str] = {}

    for locale, rel_output in LOCALE_OUTPUT_PATHS.items():
        rendered = render_offline_page(locale, template_text=template_text, root_dir=tpl_root)
        target_path = out_root / rel_output
        target_path.parent.mkdir(parents=True, exist_ok=True)
        with target_path.open("w", encoding="utf-8", newline="\n") as fh:
            fh.write(rendered)
        written[locale] = str(target_path)

    return written


def main() -> int:
    outputs = generate_offline_pages(ROOT_DIR)
    for locale, path in outputs.items():
        print(f"Generated offline page ({locale}): {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

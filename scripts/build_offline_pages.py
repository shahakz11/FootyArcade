#!/usr/bin/env python3
"""Generate bilingual offline fallback pages from one shared HTML template.

Renders ``offline.html`` (English) and ``es/offline.html`` (Spanish) from
``templates/offline/offline.html`` using explicit locale token dictionaries.
Uses only the Python standard library so it runs in lightweight CI jobs and
during full ``fetch_daily.py`` builds.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
TEMPLATE_REL_PATH = Path("templates") / "offline" / "offline.html"
PLACEHOLDER_RE = re.compile(r"\{\{([A-Z0-9_]+)\}\}")

LOCALE_OUTPUT_PATHS: dict[str, Path] = {
    "en": Path("offline.html"),
    "es": Path("es") / "offline.html",
}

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
        "ALT_LANG": "es",
        "LANG_SWITCH_PROMPT": "¿Prefieres español?",
        "ALT_OFFLINE_HREF": "/es/offline.html",
        "LANG_SWITCH_LINK_LABEL": "Ver en español",
        "FOOTER_HOME_LABEL": "Home",
        "ALT_HOME_HREF": "/es/",
        "FOOTER_ALT_LANG_LABEL": "Español",
        "CATALOG_TITLE_EXPR": "x.name||''",
        "LOBBY_PATH_CHECK_EXPR": "p==='/'||p==='/index.html'",
        "GAME_PATH_REGEX": r"/^\/games\/([a-z0-9_-]+?)(_d\d+)?(?:_p\d+)?\.html$/",
        "GAME_PATH_PREFIX": "/games/",
        "LEAGUE_PATH_REGEX": r"/^\/leagues\/([a-z0-9-]+)\/(top-transfers|top-scorers|club-connect|linem-up)(?:\/(?:index\.html)?)?$/",
        "LEAGUE_PATH_PREFIX": "/leagues/",
        "LEAGUE_MODE_ID_EXPR": "lm[2].replace(/-/g,'_')",
        "LEAGUE_LABEL_EXPR": "tc(lg)",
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
        "ALT_LANG": "en",
        "LANG_SWITCH_PROMPT": "Prefer English?",
        "ALT_OFFLINE_HREF": "/offline.html",
        "LANG_SWITCH_LINK_LABEL": "View in English",
        "FOOTER_HOME_LABEL": "Inicio",
        "ALT_HOME_HREF": "/",
        "FOOTER_ALT_LANG_LABEL": "English",
        "CATALOG_TITLE_EXPR": "x.name_es||x.name||''",
        "LOBBY_PATH_CHECK_EXPR": "p==='/es/'||p==='/es'||p==='/es/index.html'",
        "GAME_PATH_REGEX": r"/^\/es\/games\/([a-z0-9_-]+?)(_d\d+)?(?:_p\d+)?\.html$/",
        "GAME_PATH_PREFIX": "/es/games/",
        "LEAGUE_PATH_REGEX": r"/^\/es\/ligas\/([a-z0-9-]+)\/(top-fichajes|maximos-goleadores|conexion-de-clubes|once-inicial)(?:\/(?:index\.html)?)?$/",
        "LEAGUE_PATH_PREFIX": "/es/ligas/",
        "LEAGUE_MODE_ID_EXPR": (
            "({'top-fichajes':'top_transfers','maximos-goleadores':'top_scorers',"
            "'conexion-de-clubes':'club_connect','once-inicial':'linem_up'})[lm[2]]"
        ),
        "LEAGUE_LABEL_EXPR": "lg==='world-cup'?'Mundial':tc(lg)",
    },
}


def load_offline_template(root_dir: str | Path | None = None) -> str:
    """Read the canonical offline HTML template from disk."""
    base_dir = Path(root_dir) if root_dir is not None else ROOT_DIR
    template_path = base_dir / TEMPLATE_REL_PATH
    return template_path.read_text(encoding="utf-8")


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
    tokens = LOCALE_CONFIGS[locale]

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
        rendered = render_offline_page(locale, template_text=template_text)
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

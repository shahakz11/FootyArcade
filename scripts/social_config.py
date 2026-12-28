#!/usr/bin/env python3
"""Shared social copy configuration, live mode loader, and UTM URL builder.

Loads live active game modes dynamically from ``games.json`` so publishing
scripts, comment auto-replies, carousels, and video renderers stay synchronized
with the live Playmaker catalog and emit standardized UTM query parameters.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlencode, urlsplit

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_GAMES_JSON_PATH = REPO_ROOT / "games.json"
SITE_BASE_URL = "https://playmaker.best"
SITE_DISPLAY_DOMAIN = "playmaker.best"

# Video/social format aliases that route to a canonical game mode in games.json.
GAME_ROUTE_ALIASES: dict[str, str] = {
    "career_flight": "transfer_destination",
}

_INACTIVE_STATUSES = frozenset({"inactive", "coming_soon", "disabled", "archived"})
_PLAYMAKER_URL_RE = re.compile(r"https?://(?:www\.)?playmaker\.best[^\s)\]]*", re.IGNORECASE)


def _resolve_games_path(games_json_path: str | Path | None = None) -> Path:
    if games_json_path is None:
        return DEFAULT_GAMES_JSON_PATH
    return Path(games_json_path)


def load_active_games(games_json_path: str | Path | None = None) -> list[dict[str, Any]]:
    """Load all live active game entries from ``games.json``."""
    path = _resolve_games_path(games_json_path)
    with path.open("r", encoding="utf-8") as fh:
        raw_games = json.load(fh)

    active_games: list[dict[str, Any]] = []
    for entry in raw_games:
        if not isinstance(entry, dict):
            continue
        if entry.get("active") is False:
            continue
        status = str(entry.get("status") or "").strip().lower()
        if status in _INACTIVE_STATUSES:
            continue
        active_games.append(entry)
    return active_games


def get_active_mode_count(games_json_path: str | Path | None = None) -> int:
    """Return the live count of active daily game modes from ``games.json``."""
    return len(load_active_games(games_json_path=games_json_path))


def get_game_metadata(
    game_id: str | None,
    games_json_path: str | Path | None = None,
) -> dict[str, Any] | None:
    """Return the ``games.json`` entry for ``game_id`` (resolving known aliases)."""
    if not game_id:
        return None
    canonical_id = GAME_ROUTE_ALIASES.get(str(game_id).strip(), str(game_id).strip())
    for game in load_active_games(games_json_path=games_json_path):
        if game.get("id") == canonical_id:
            return game
    return None


try:
    from scripts.i18n_locale import normalize_locale_code as _normalize_locale_code
except ImportError:
    from i18n_locale import normalize_locale_code as _normalize_locale_code

SUPPORTED_SOCIAL_LANGS: tuple[str, ...] = ("en", "es", "pt")


def normalize_lang(lang: str | None = "en") -> str:
    """Normalize a language tag to 'en', 'es', or 'pt' (defaulting to 'en')."""
    code = _normalize_locale_code(lang)
    return code if code in SUPPORTED_SOCIAL_LANGS else "en"


def get_game_name(
    game_id: str | None,
    lang: str = "en",
    games_json_path: str | Path | None = None,
) -> str:
    """Return the localized display name for ``game_id`` from ``games.json``."""
    meta = get_game_metadata(game_id, games_json_path=games_json_path)
    if not meta:
        return "Playmaker"
    normalized_lang = normalize_lang(lang)
    if normalized_lang == "es":
        return str(meta.get("name_es") or meta.get("name") or "Playmaker")
    if normalized_lang == "pt":
        return str(meta.get("name_pt") or meta.get("name") or "Playmaker")
    return str(meta.get("name") or "Playmaker")


def get_game_route(
    game_id: str | None = None,
    lang: str = "en",
    games_json_path: str | Path | None = None,
) -> str:
    """Resolve the canonical site path for a mode (or homepage if omitted)."""
    normalized_lang = normalize_lang(lang)
    home_route = f"/{normalized_lang}/" if normalized_lang in ("es", "pt") else "/"
    if not game_id:
        return home_route

    meta = get_game_metadata(game_id, games_json_path=games_json_path)
    if not meta:
        return home_route

    if normalized_lang == "es":
        raw_link = meta.get("link_es")
    elif normalized_lang == "pt":
        raw_link = meta.get("link_pt")
        if not raw_link and meta.get("link"):
            base_link = str(meta.get("link")).strip().lstrip("/")
            raw_link = f"pt/{base_link}" if base_link else ""
    else:
        raw_link = meta.get("link")

    if not raw_link:
        raw_link = meta.get("link") or ""
    clean_link = str(raw_link).strip()
    if not clean_link:
        return home_route
    return clean_link if clean_link.startswith("/") else f"/{clean_link}"


def build_utm_url(
    source: str,
    medium: str,
    campaign: str | None = None,
    game_id: str | None = None,
    lang: str = "en",
    content: str | None = None,
    games_json_path: str | Path | None = None,
) -> str:
    """Construct a canonical ``https://playmaker.best`` URL with UTM parameters."""
    utm_source = str(source or "").strip().lower()
    utm_medium = str(medium or "").strip().lower()
    if not utm_source:
        raise ValueError("utm_source must be a non-empty string")
    if not utm_medium:
        raise ValueError("utm_medium must be a non-empty string")

    if campaign:
        utm_campaign = str(campaign).strip().lower()
    elif game_id:
        utm_campaign = f"{str(game_id).strip().lower()}_daily"
    else:
        utm_campaign = "daily_trivia"

    route = get_game_route(game_id=game_id, lang=lang, games_json_path=games_json_path)
    params: list[tuple[str, str]] = [
        ("utm_source", utm_source),
        ("utm_medium", utm_medium),
        ("utm_campaign", utm_campaign),
    ]
    if content:
        params.append(("utm_content", str(content).strip()))

    return f"{SITE_BASE_URL}{route}?{urlencode(params)}"


def get_display_domain(lang: str = "en") -> str:
    """Return the clean display domain for non-clickable social CTAs."""
    normalized_lang = normalize_lang(lang)
    if normalized_lang in ("es", "pt"):
        return f"{SITE_DISPLAY_DOMAIN}/{normalized_lang}/"
    return SITE_DISPLAY_DOMAIN


def format_platform_cta_url(
    platform: str,
    medium: str = "social",
    campaign: str | None = None,
    game_id: str | None = None,
    lang: str = "en",
    content: str | None = None,
    games_json_path: str | Path | None = None,
) -> str:
    """Return platform-appropriate Playmaker CTA text or clickable UTM URL.

    Instagram and TikTok captions/replies are not clickable, so they receive the
    clean display domain (``playmaker.best``, ``playmaker.best/es/``, or
    ``playmaker.best/pt/``). YouTube descriptions and replies remain clickable
    and receive full UTM-tagged URLs.
    """
    normalized_platform = str(platform or "").strip().lower()
    if normalized_platform in ("instagram", "tiktok"):
        return get_display_domain(lang=lang)
    if normalized_platform == "youtube":
        normalized_lang = normalize_lang(lang)
        resolved_content = (
            content if content is not None else (normalized_lang if normalized_lang in ("es", "pt") else None)
        )
        return build_utm_url(
            source="youtube",
            medium=medium,
            campaign=campaign,
            game_id=game_id,
            lang=normalized_lang,
            content=resolved_content,
            games_json_path=games_json_path,
        )
    raise ValueError(f"Unsupported CTA platform: {platform!r}")


def strip_playmaker_urls_to_display_domain(text: str, lang: str | None = None) -> str:
    """Replace any ``https://playmaker.best`` URLs in ``text`` with clean display domains."""
    if not text:
        return text

    default_lang = normalize_lang(lang) if lang else "en"

    def _replace(match: re.Match[str]) -> str:
        raw_url = match.group(0)
        trailing = ""
        while raw_url and raw_url[-1] in ".,!?;:":
            trailing = raw_url[-1] + trailing
            raw_url = raw_url[:-1]
        parts = urlsplit(raw_url)
        path_lower = (parts.path or "").lower()
        query_lower = (parts.query or "").lower()
        if (
            path_lower.startswith("/pt/")
            or path_lower == "/pt"
            or "utm_content=pt" in query_lower
        ):
            target_lang = "pt"
        elif (
            path_lower.startswith("/es/")
            or path_lower == "/es"
            or "utm_content=es" in query_lower
        ):
            target_lang = "es"
        else:
            target_lang = default_lang
        return get_display_domain(target_lang) + trailing

    return _PLAYMAKER_URL_RE.sub(_replace, text)


def get_comment_reply_templates(
    platform: str = "instagram",
    is_played_with: bool = False,
    game_id: str | None = None,
    lang: str = "en",
    games_json_path: str | Path | None = None,
) -> list[str]:
    """Return platform-appropriate comment reply templates with live mode count.

    YouTube templates use direct UTM-tagged links and never include ``link in bio``
    phrasing. Instagram and TikTok templates preserve bio-appropriate CTAs.
    """
    normalized_platform = str(platform or "").strip().lower()
    if normalized_platform not in ("youtube", "instagram", "tiktok"):
        raise ValueError(f"Unsupported comment reply platform: {platform!r}")

    normalized_lang = normalize_lang(lang)
    mode_count = get_active_mode_count(games_json_path=games_json_path)
    resolved_game_id = game_id or ("played_with" if is_played_with else None)
    campaign = f"{resolved_game_id}_reply" if resolved_game_id else "comment_reply"

    if normalized_platform == "youtube":
        play_url = format_platform_cta_url(
            platform="youtube",
            medium="comment_reply",
            campaign=campaign,
            game_id=resolved_game_id,
            lang=normalized_lang,
            content=normalized_lang if normalized_lang in ("es", "pt") else None,
            games_json_path=games_json_path,
        )
        if normalized_lang == "pt":
            if is_played_with:
                return [
                    f"🎯 Na mosca! É o {{player}}! Conhecimento absurdo de futebol 👏 Jogue os {mode_count} desafios diários grátis aqui: {play_url} ⚽",
                    f"🔥 Boa! {{player}} está 100% certo! 🧠 Encare o desafio completo de hoje em {play_url} 🏆",
                    f"🧠 Que craque! É exatamente o {{player}} ⚽ Teste seu futebol nos {mode_count} jogos diários: {play_url}",
                    f"👏 Acertou em cheio com {{player}}! Impecável. Jogue todos os {mode_count} jogos diários grátis em {play_url} 🎮",
                    f"🎯 Verificado! {{player}} é o jogador misterioso ⚽ Resolva o desafio de hoje aqui: {play_url}",
                ]
            return [
                f"🎯 Na mosca com {{player}}! Conhecimento absurdo de futebol 👏 Jogue os {mode_count} desafios diários grátis aqui: {play_url} ⚽",
                f"🔥 {{player}}! 100% verificado! 🧠 Encare o desafio completo de hoje em {play_url} 🏆",
                f"🧠 Quanto futebol você sabe! {{player}} está certo ⚽ Jogue os {mode_count} jogos diários grátis: {play_url}",
                f"👏 Ótimo palpite com {{player}}! Exato. Teste seus conhecimentos nos {mode_count} jogos diários em {play_url} 🎮",
                f"🎯 Verificado! {{player}} está nas respostas oficiais ⚽ Vença o desafio de hoje aqui: {play_url}",
            ]

        if normalized_lang == "es":
            if is_played_with:
                return [
                    f"🎯 ¡Clavado! ¡Es {{player}}! Nivel top de fútbol 👏 Juega los {mode_count} retos diarios gratis aquí: {play_url} ⚽",
                    f"🔥 ¡Boom! ¡{{player}} es 100% correcto! 🧠 Supera el reto completo de hoy en {play_url} 🏆",
                    f"🧠 ¡Qué crack! Efectivamente es {{player}} ⚽ Pon a prueba tu fútbol con {mode_count} juegos diarios: {play_url}",
                    f"👏 ¡Acertaste con {{player}}! Impecable. Juega los {mode_count} juegos diarios gratis en {play_url} 🎮",
                    f"🎯 ¡Verificado! {{player}} es el futbolista misterioso ⚽ Resuelve el reto de hoy aquí: {play_url}",
                ]
            return [
                f"🎯 ¡Clavado con {{player}}! Nivel top de fútbol 👏 Juega los {mode_count} retos diarios gratis aquí: {play_url} ⚽",
                f"🔥 ¡{{player}}! ¡100% verificado! 🧠 Supera el reto completo de hoy en {play_url} 🏆",
                f"🧠 ¡Cuánto fútbol sabes! {{player}} es correcto ⚽ Juega los {mode_count} juegos diarios gratis: {play_url}",
                f"👏 ¡Gran respuesta con {{player}}! Exacto. Pon a prueba tus conocimientos con {mode_count} juegos diarios en {play_url} 🎮",
                f"🎯 ¡Verificado! {{player}} está en las respuestas oficiales ⚽ Supera el reto de hoy aquí: {play_url}",
            ]

        if is_played_with:
            return [
                f"🎯 Spot on! It's {{player}}! Elite ball knowledge 👏 Try all {mode_count} daily puzzles here: {play_url} ⚽",
                f"🔥 Boom! {{player}} is 100% correct! 🧠 Play today's full challenge at {play_url} 🏆",
                f"🧠 Big brain shout! It is indeed {{player}} ⚽ Test your ball knowledge across {mode_count} daily games: {play_url}",
                f"👏 Quality guess with {{player}}! Nailed it. Play all {mode_count} free daily games at {play_url} 🎮",
                f"🎯 Verified! {{player}} is the mystery footballer! ⚽ Solve today's live puzzle here: {play_url}",
            ]
        return [
            f"🎯 Spot on with {{player}}! Elite ball knowledge 👏 Try all {mode_count} daily puzzles here: {play_url} ⚽",
            f"🔥 {{player}}! That's 100% verified! 🧠 Beat today's full challenge at {play_url} 🏆",
            f"🧠 Big brain ball knowledge! {{player}} is correct ⚽ Play all {mode_count} free daily football games: {play_url}",
            f"👏 Quality shout with {{player}}! Spot on. Test your knowledge with {mode_count} free daily games at {play_url} 🎮",
            f"🎯 Verified! {{player}} is in the official answer pool ⚽ Beat today's puzzle here: {play_url}",
        ]

    # Instagram and TikTok retain clean domain CTAs while dynamically reporting live mode count.
    play_url = format_platform_cta_url(
        platform=normalized_platform,
        medium="comment_reply",
        campaign=campaign,
        game_id=resolved_game_id,
        lang=normalized_lang,
        games_json_path=games_json_path,
    )
    if normalized_lang == "pt":
        if is_played_with:
            return [
                f"🎯 Na mosca! É o {{player}}! Conhecimento absurdo de futebol 👏 Jogue os {mode_count} desafios diários em {play_url} (link na bio) ⚽",
                f"🔥 Boa! {{player}} está 100% certo! 🧠 Consegue vencer o desafio completo de hoje em {play_url}? (link na bio) 🏆",
                f"🧠 Que craque! É exatamente o {{player}} ⚽ Teste seu futebol nos {mode_count} jogos diários em {play_url} (link na bio)!",
                f"👏 Acertou em cheio com {{player}}! Impecável. Jogue todos os {mode_count} desafios diários grátis em {play_url} (link na bio) 🎮",
                f"🎯 Verificado! {{player}} é o jogador misterioso ⚽ Resolva o desafio de hoje em {play_url} (link na bio)!",
            ]
        return [
            f"🎯 Na mosca com {{player}}! Conhecimento absurdo de futebol 👏 Jogue os {mode_count} desafios diários em {play_url} (link na bio) ⚽",
            f"🔥 {{player}}! 100% verificado! 🧠 Consegue vencer o desafio completo de hoje em {play_url}? (link na bio) 🏆",
            f"🧠 Quanto futebol você sabe! {{player}} está certo ⚽ Jogue os {mode_count} jogos diários grátis em {play_url} (link na bio)!",
            f"👏 Ótimo palpite com {{player}}! Exato. Jogue {mode_count} desafios diários grátis em {play_url} (link na bio) 🎮",
            f"🎯 Verificado! {{player}} está nas respostas oficiais ⚽ Vença o desafio de hoje em {play_url} (link na bio)!",
        ]

    if normalized_lang == "es":
        if is_played_with:
            return [
                f"🎯 ¡Clavado! ¡Es {{player}}! Nivel top de fútbol 👏 Prueba los {mode_count} retos diarios en {play_url} (enlace en la bio) ⚽",
                f"🔥 ¡Boom! ¡{{player}} es 100% correcto! 🧠 ¿Puedes superar el reto completo de hoy en {play_url}? (enlace en la bio) 🏆",
                f"🧠 ¡Qué crack! Efectivamente es {{player}} ⚽ Pon a prueba tu fútbol con {mode_count} juegos diarios en {play_url} (enlace en la bio)!",
                f"👏 ¡Acertaste con {{player}}! Impecable. Juega los {mode_count} retos diarios gratis en {play_url} (enlace en la bio) 🎮",
                f"🎯 ¡Verificado! {{player}} es el futbolista misterioso ⚽ Resuelve el reto de hoy en {play_url} (enlace en la bio)!",
            ]
        return [
            f"🎯 ¡Clavado con {{player}}! Nivel top de fútbol 👏 Prueba los {mode_count} retos diarios en {play_url} (enlace en la bio) ⚽",
            f"🔥 ¡{{player}}! ¡100% verificado! 🧠 ¿Puedes superar el reto completo de hoy en {play_url}? (enlace en la bio) 🏆",
            f"🧠 ¡Cuánto fútbol sabes! {{player}} es correcto ⚽ Juega los {mode_count} juegos diarios gratis en {play_url} (enlace en la bio)!",
            f"👏 ¡Gran respuesta con {{player}}! Exacto. Juega {mode_count} retos diarios gratis en {play_url} (enlace en la bio) 🎮",
            f"🎯 ¡Verificado! {{player}} está en las respuestas oficiales ⚽ Supera el reto de hoy en {play_url} (enlace en la bio)!",
        ]

    if is_played_with:
        return [
            f"🎯 Spot on! It's {{player}}! Elite ball knowledge 👏 Try today's {mode_count} daily puzzles at {play_url} (link in bio) ⚽",
            f"🔥 Boom! {{player}} is 100% correct! 🧠 Can you beat today's full challenge on {play_url}? (link in bio) 🏆",
            f"🧠 Big brain shout! It is indeed {{player}} ⚽ Test your ball knowledge across {mode_count} daily games at {play_url} (link in bio)!",
            f"👏 Quality guess with {{player}}! Nailed it. Play all {mode_count} daily games at {play_url} (link in bio) 🎮",
            f"🎯 Verified! {{player}} is the mystery footballer! ⚽ Can you solve today's live puzzle at {play_url} (link in bio)!",
        ]
    return [
        f"🎯 Spot on with {{player}}! Elite ball knowledge 👏 Try today's {mode_count} daily puzzles at {play_url} (link in bio) ⚽",
        f"🔥 {{player}}! That's 100% verified! 🧠 Can you beat today's full challenge on {play_url}? (link in bio) 🏆",
        f"🧠 Big brain ball knowledge! {{player}} is correct ⚽ Play all {mode_count} daily football games at {play_url} (link in bio)!",
        f"👏 Quality shout with {{player}}! Spot on. Test your knowledge with {mode_count} free daily games on {play_url} (link in bio) 🎮",
        f"🎯 Verified! {{player}} is in the official answer pool ⚽ Beat today's puzzle at {play_url} (link in bio)!",
    ]

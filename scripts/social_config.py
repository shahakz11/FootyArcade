#!/usr/bin/env python3
"""Shared social copy configuration, live mode loader, and UTM URL builder.

Loads live active game modes dynamically from ``games.json`` so publishing
scripts, comment auto-replies, carousels, and video renderers stay synchronized
with the live Playmaker catalog and emit standardized UTM query parameters.
"""

from __future__ import annotations

import json
import random
import re
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_GAMES_JSON_PATH = REPO_ROOT / "games.json"
SITE_BASE_URL = "https://playmaker.best"

# Video/social format aliases that route to a canonical game mode in games.json.
GAME_ROUTE_ALIASES: dict[str, str] = {
    "career_flight": "transfer_destination",
}

_INACTIVE_STATUSES = frozenset({"inactive", "coming_soon", "disabled", "archived"})
_PLAYMAKER_URL_RE = re.compile(r"https://playmaker\.best[^\s)\]]*")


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


def get_game_name(
    game_id: str | None,
    lang: str = "en",
    games_json_path: str | Path | None = None,
) -> str:
    """Return the localized display name for ``game_id`` from ``games.json``."""
    meta = get_game_metadata(game_id, games_json_path=games_json_path)
    if not meta:
        return "Playmaker"
    if lang == "es":
        return str(meta.get("name_es") or meta.get("name") or "Playmaker")
    return str(meta.get("name") or "Playmaker")


def get_game_route(
    game_id: str | None = None,
    lang: str = "en",
    games_json_path: str | Path | None = None,
) -> str:
    """Resolve the canonical site path for a mode (or homepage if omitted)."""
    normalized_lang = "es" if str(lang).strip().lower() == "es" else "en"
    if not game_id:
        return "/es/" if normalized_lang == "es" else "/"

    meta = get_game_metadata(game_id, games_json_path=games_json_path)
    if not meta:
        return "/es/" if normalized_lang == "es" else "/"

    raw_link = meta.get("link_es") if normalized_lang == "es" else meta.get("link")
    if not raw_link:
        raw_link = meta.get("link") or ""
    clean_link = str(raw_link).strip()
    if not clean_link:
        return "/es/" if normalized_lang == "es" else "/"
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


def rewrite_utm_params(
    text: str,
    source: str,
    medium: str,
    campaign: str | None = None,
) -> str:
    """Rewrite UTM parameters on any ``https://playmaker.best`` URLs inside ``text``."""
    if not text:
        return text

    utm_source = str(source).strip().lower()
    utm_medium = str(medium).strip().lower()

    def _replace(match: re.Match[str]) -> str:
        raw_url = match.group(0)
        trailing = ""
        while raw_url and raw_url[-1] in ".,!?;:":
            trailing = raw_url[-1] + trailing
            raw_url = raw_url[:-1]
        parts = urlsplit(raw_url)
        query_items = dict(parse_qsl(parts.query, keep_blank_values=False))
        query_items["utm_source"] = utm_source
        query_items["utm_medium"] = utm_medium
        if campaign:
            query_items["utm_campaign"] = str(campaign).strip().lower()
        elif "utm_campaign" not in query_items:
            query_items["utm_campaign"] = "daily_trivia"
        new_url = urlunsplit(
            (parts.scheme, parts.netloc, parts.path or "/", urlencode(query_items), parts.fragment)
        )
        return new_url + trailing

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

    normalized_lang = "es" if str(lang or "").strip().lower() == "es" else "en"
    mode_count = get_active_mode_count(games_json_path=games_json_path)
    resolved_game_id = game_id or ("played_with" if is_played_with else None)
    campaign = f"{resolved_game_id}_reply" if resolved_game_id else "comment_reply"

    if normalized_platform == "tiktok":
        play_url = build_utm_url(
            source="tiktok",
            medium="comment_reply",
            campaign=campaign,
            game_id=resolved_game_id,
            lang=normalized_lang,
            content="es" if normalized_lang == "es" else None,
            games_json_path=games_json_path,
        )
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

    if normalized_platform == "youtube":
        play_url = build_utm_url(
            source="youtube",
            medium="comment_reply",
            campaign=campaign,
            game_id=resolved_game_id,
            lang=normalized_lang,
            content="es" if normalized_lang == "es" else None,
            games_json_path=games_json_path,
        )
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

    # Instagram retains bio-appropriate CTAs while dynamically reporting live mode count.
    if normalized_lang == "es":
        if is_played_with:
            return [
                f"🎯 ¡Clavado! ¡Es {{player}}! Nivel top de fútbol 👏 Prueba los {mode_count} retos diarios en playmaker.best/es/ (enlace en la bio) ⚽",
                "🔥 ¡Boom! ¡{player} es 100% correcto! 🧠 ¿Puedes superar el reto completo de hoy en playmaker.best/es/? (enlace en la bio) 🏆",
                f"🧠 ¡Qué crack! Efectivamente es {{player}} ⚽ Pon a prueba tu fútbol con {mode_count} juegos diarios en playmaker.best/es/ (enlace en la bio)!",
                f"👏 ¡Acertaste con {{player}}! Impecable. Juega los {mode_count} retos diarios gratis en playmaker.best/es/ (enlace en la bio) 🎮",
                "🎯 ¡Verificado! {player} es el futbolista misterioso ⚽ Resuelve el reto de hoy en playmaker.best/es/ (enlace en la bio)!",
            ]
        return [
            f"🎯 ¡Clavado con {{player}}! Nivel top de fútbol 👏 Prueba los {mode_count} retos diarios en playmaker.best/es/ (enlace en la bio) ⚽",
            "🔥 ¡{player}! ¡100% verificado! 🧠 ¿Puedes superar el reto completo de hoy en playmaker.best/es/? (enlace en la bio) 🏆",
            f"🧠 ¡Cuánto fútbol sabes! {{player}} es correcto ⚽ Juega los {mode_count} juegos diarios gratis en playmaker.best/es/ (enlace en la bio)!",
            f"👏 ¡Gran respuesta con {{player}}! Exacto. Juega {mode_count} retos diarios gratis en playmaker.best/es/ (enlace en la bio) 🎮",
            "🎯 ¡Verificado! {player} está en las respuestas oficiales ⚽ Supera el reto de hoy en playmaker.best/es/ (enlace en la bio)!",
        ]

    if is_played_with:
        return [
            f"🎯 Spot on! It's {{player}}! Elite ball knowledge 👏 Try today's {mode_count} daily puzzles at playmaker.best (link in bio) ⚽",
            "🔥 Boom! {player} is 100% correct! 🧠 Can you beat today's full challenge on playmaker.best? (link in bio) 🏆",
            f"🧠 Big brain shout! It is indeed {{player}} ⚽ Test your ball knowledge across {mode_count} daily games at playmaker.best (link in bio)!",
            f"👏 Quality guess with {{player}}! Nailed it. Play all {mode_count} daily games at playmaker.best (link in bio) 🎮",
            "🎯 Verified! {player} is the mystery footballer! ⚽ Can you solve today's live puzzle at playmaker.best (link in bio)!",
        ]
    return [
        f"🎯 Spot on with {{player}}! Elite ball knowledge 👏 Try today's {mode_count} daily puzzles at playmaker.best (link in bio) ⚽",
        "🔥 {player}! That's 100% verified! 🧠 Can you beat today's full challenge on playmaker.best? (link in bio) 🏆",
        f"🧠 Big brain ball knowledge! {{player}} is correct ⚽ Play all {mode_count} daily football games at playmaker.best (link in bio)!",
        f"👏 Quality shout with {{player}}! Spot on. Test your knowledge with {mode_count} free daily games on playmaker.best (link in bio) 🎮",
        "🎯 Verified! {player} is in the official answer pool ⚽ Beat today's puzzle at playmaker.best (link in bio)!",
    ]


def format_comment_reply(
    player: str,
    platform: str = "instagram",
    is_played_with: bool = False,
    game_id: str | None = None,
    lang: str = "en",
    template_index: int | None = None,
    games_json_path: str | Path | None = None,
) -> str:
    """Format a platform-specific comment reply for a matched player."""
    templates = get_comment_reply_templates(
        platform=platform,
        is_played_with=is_played_with,
        game_id=game_id,
        lang=lang,
        games_json_path=games_json_path,
    )
    if template_index is not None:
        template = templates[template_index % len(templates)]
    else:
        template = random.choice(templates)
    return template.format(player=player)

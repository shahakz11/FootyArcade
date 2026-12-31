#!/usr/bin/env python3
"""
Playmaker Instagram Reels Uploader & Resilient Queue Scheduler.
Uses Meta Graph API's Resumable Binary Upload protocol to publish Reels directly.
Handles delayed publishing via a lightweight local background queue daemon with sleep catch-up.
"""

import os
import re
import sys
import time
import json
import urllib.request
import urllib.parse
import urllib.error
import base64
import datetime
import argparse
import subprocess

try:
    from scripts.social_config import format_platform_cta_url, get_active_mode_count
except ImportError:
    from social_config import format_platform_cta_url, get_active_mode_count

try:
    from scripts.social_uploader_utils import (
        GAME_DEDUP_PATTERNS,
        PLAYMAKER_TZ as PLAYMAKER_TZ,
        build_ledger_key as _ledger_key,
        load_json_config,
        load_json_file,
        load_matchday_context_for_date,
        log_uploader_message,
        normalize_lang as _normalize_lang,
        record_posted_ledger_entry,
        resolve_matchday_hook,
        save_json_file,
        to_playmaker_date_str as _to_playmaker_date_str,
    )
except ImportError:
    from social_uploader_utils import (
        GAME_DEDUP_PATTERNS,
        PLAYMAKER_TZ as PLAYMAKER_TZ,
        build_ledger_key as _ledger_key,
        load_json_config,
        load_json_file,
        load_matchday_context_for_date,
        log_uploader_message,
        normalize_lang as _normalize_lang,
        record_posted_ledger_entry,
        resolve_matchday_hook,
        save_json_file,
        to_playmaker_date_str as _to_playmaker_date_str,
    )


BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRIVATE_DIR = os.path.join(BASE_DIR, "private")
CONFIG_FILE = os.path.join(PRIVATE_DIR, "instagram_config.json")
QUEUE_FILE = os.path.join(PRIVATE_DIR, "instagram_queue.json")
LEDGER_FILE = os.path.join(PRIVATE_DIR, "instagram_ledger.json")
LOG_FILE = os.path.join(PRIVATE_DIR, "instagram_uploader.log")
PID_FILE = os.path.join(PRIVATE_DIR, "instagram_daemon.pid")


def log_message(msg):
    log_uploader_message(msg, LOG_FILE, log_dir=PRIVATE_DIR)


def load_config():
    return load_json_config(
        CONFIG_FILE,
        f"❌ Instagram configuration not found at {CONFIG_FILE}!\n"
        "Please ensure private/instagram_config.json exists with your Meta tokens.",
    )


def check_connection(silent=False):
    """Verifies token validity and prints connected Instagram business profile."""
    config = load_config()
    token = config["access_token"]
    page_id = config["page_id"]

    query = urllib.parse.urlencode(
        {
            "fields": "id,name,instagram_business_account{id,username}",
        }
    )
    url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(page_id), safe='')}?{query}"
    try:
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            ig_account = data.get("instagram_business_account")
            if not ig_account:
                raise RuntimeError(
                    "Facebook page is not connected to an Instagram Business account."
                )
            username = ig_account.get("username", "unknown")
            ig_id = ig_account.get("id", config.get("ig_user_id"))
            if not silent:
                print(f"✅ Connected to Instagram: @{username} (ID: {ig_id})")
            return username, ig_id
    except urllib.error.HTTPError as e:
        err_msg = e.read().decode("utf-8")
        raise RuntimeError(f"Meta Graph API authentication failed (HTTP {e.code}): {err_msg}")
    except Exception as e:
        raise RuntimeError(f"Could not connect to Instagram: {e}")


def _detect_instagram_post_lang(caption=""):
    lower = (caption or "").lower()
    if "/pt/" in lower or "utm_content=pt" in lower:
        return "pt"
    if "/es/" in lower or "utm_content=es" in lower:
        return "es"
    if "playmaker.best/" in lower:
        return "en"
    pt_markers = (
        "link na bio",
        "quem sou eu",
        "você consegue",
        "voce consegue",
        "adivinhe ",
        "#futebol",
        "#quizdefutebol",
        "#triviafutebol",
        "#brasileirao",
    )
    if any(marker in lower for marker in pt_markers):
        return "pt"
    es_markers = (
        "enlace en la bio",
        "¿quién",
        "¿quien",
        "¿puedes",
        "¿adivinas",
        "adivina ",
        "#quizdefutbol",
        "#triviafutbol",
    )
    if any(marker in lower for marker in es_markers):
        return "es"
    return "en"


def build_instagram_caption(
    game_id="top_transfers",
    target_name="",
    matchday_context=None,
    date_str=None,
    lang="en",
    puzzle_date=None,
    context_date=None,
    explicit_day=None,
):
    """Generates an engaging, high-converting caption with hashtags for Instagram Reels, gating matchday context on relevance."""
    norm_lang = _normalize_lang(lang)
    if matchday_context is None:
        matchday_context = load_matchday_context_for_date(date_str)

    effective_context_date = context_date if context_date is not None else date_str
    try:
        from scripts.youtube_uploader import is_puzzle_context_matched

        is_matched = is_puzzle_context_matched(
            game_id,
            target_name,
            matchday_context,
            puzzle_date=puzzle_date,
            context_date=effective_context_date,
            explicit_day=explicit_day,
        )
    except Exception:
        is_matched = bool(matchday_context)

    mode_count = get_active_mode_count()
    play_url = format_platform_cta_url(
        platform="instagram",
        medium="organic_video",
        campaign=f"{game_id}_daily",
        game_id=game_id,
        lang=norm_lang,
    )

    if norm_lang == "es":
        game_hooks_es = {
            "top_transfers": f"¿Adivinas el fichaje #1 récord de {target_name or 'este club'}? ¡Solo el 1% lo sabe! ⚽",
            "transfer_destination": f"¡Adivina la carrera de {target_name or 'esta estrella'} al revés! ¿Cuál fue su club de cantera? ⚽",
            "career_flight": f"¡Siguiendo toda la ruta de vuelos de la carrera de {target_name or 'esta estrella'} por el mundo! ✈️🌍",
            "player_chain": "¿Puedes completar esta cadena de compañeros? ⚽",
            "club_connect": "¿A qué equipo ficharon todos estos jugadores? ⚽",
            "top_scorers": f"¿Quién marcó más goles en {target_name or 'esta temporada'}? ⚽",
            "passport_fc": f"¿Puedes completar el pasaporte de clubes de {target_name or 'hoy'}? ✈️",
            "linem_up": f"⚔️ {target_name or 'Partido Icónico'} — ¿Quién fue MEJOR en su prime? ¡8 duelos titulares!",
            "played_with": "¿Quién soy? Adivina al futbolista con 5 compañeros ⚽",
            "this_and_that": "¿Adivinas qué jugador jugó en AMBOS clubes? ⚽",
        }
        base_hook = game_hooks_es.get(game_id, "¡Quiz diario de fútbol! ¿Cuántos aciertas? ⚽")

        hook_line = base_hook
        matchday_tags_str = ""
        if is_matched and matchday_context:
            hook_badge = resolve_matchday_hook(matchday_context, lang=norm_lang)
            hook_line = f"{hook_badge}\n{base_hook}"
            raw_tags = matchday_context.get("hashtags", [])
            if raw_tags:
                matchday_tags_str = " ".join(raw_tags) + " "

        comment_cta_es = {
            "top_transfers": "👇 ¡DEJA TU RESPUESTA PARA EL NÚMERO UNO EN LOS COMENTARIOS! (Sin Google 😉)",
            "transfer_destination": "👇 ¡COMENTA EL CLUB MISTERIOSO ANTES DE QUE SE REPITA!",
            "career_flight": "👇 ¡CALIFICA SU CARRERA DEL 1 AL 10 EN LOS COMENTARIOS!",
            "linem_up": "👇 SI NO ESTÁS DE ACUERDO CON ALGUNA ELECCIÓN, ¡COMENTA ABAJO!",
        }.get(game_id, "👇 ¡DEJA TU RESPUESTA EN LOS COMENTARIOS ANTES DE QUE SE REPITA!")

        return (
            f"{hook_line}\n\n"
            f"{comment_cta_es}\n\n"
            f"🎮 Respuesta completa y {mode_count} juegos diarios gratis en: {play_url} (enlace en la bio)\n\n"
            f"{matchday_tags_str}#reels #futbol #fútbol #quizdefutbol #triviafutbol #laliga #realmadrid "
            f"#championsleague #playmaker #futbolistas"
        )

    if norm_lang == "pt":
        game_hooks_pt = {
            "top_transfers": f"Consegue adivinhar a maior contratação de {target_name or 'este clube'}? Só 1% acerta! ⚽",
            "transfer_destination": f"Adivinhe a carreira de {target_name or 'este craque'} ao contrário! Qual foi o clube da base? ⚽",
            "career_flight": f"Seguindo toda a rota de voos da carreira de {target_name or 'este craque'} pelo mundo! ✈️🌍",
            "player_chain": "Consegue completar esta corrente de companheiros? ⚽",
            "club_connect": "Para qual clube todos esses jogadores foram? ⚽",
            "top_scorers": f"Quem fez mais gols em {target_name or 'esta temporada'}? ⚽",
            "passport_fc": f"Consegue completar o passaporte de clubes de {target_name or 'hoje'}? ✈️",
            "linem_up": f"⚔️ {target_name or 'Jogo Icônico'} — Quem foi MELHOR no auge? 8 duelos titulares!",
            "played_with": "Quem sou eu? Adivinhe o jogador com 5 companheiros ⚽",
            "this_and_that": "Adivinhe qual jogador jogou nos DOIS clubes! ⚽",
        }
        base_hook = game_hooks_pt.get(game_id, "Quiz diário de futebol! Quantos você acerta? ⚽")

        hook_line = base_hook
        matchday_tags_str = ""
        if is_matched and matchday_context:
            hook_badge = resolve_matchday_hook(matchday_context, lang=norm_lang)
            hook_line = f"{hook_badge}\n{base_hook}"
            raw_tags = matchday_context.get("hashtags", [])
            if raw_tags:
                matchday_tags_str = " ".join(raw_tags) + " "

        comment_cta_pt = {
            "top_transfers": "👇 DEIXE SEU PALPITE PARA O NÚMERO UM NOS COMENTÁRIOS! (Sem Google 😉)",
            "transfer_destination": "👇 COMENTE O CLUBE MISTERIOSO ANTES QUE O VÍDEO RECOMECE!",
            "career_flight": "👇 DÊ UMA NOTA DE 1 A 10 PARA A CARREIRA DELE NOS COMENTÁRIOS!",
            "linem_up": "👇 DISCORDA DE ALGUMA ESCOLHA? COMENTE ABAIXO!",
        }.get(game_id, "👇 DEIXE SUA RESPOSTA NOS COMENTÁRIOS ANTES QUE RECOMECE!")

        return (
            f"{hook_line}\n\n"
            f"{comment_cta_pt}\n\n"
            f"🎮 Resposta completa e {mode_count} jogos diários grátis em: {play_url} (link na bio)\n\n"
            f"{matchday_tags_str}#reels #futebol #quizdefutebol #triviafutebol #brasileirao #premierleague "
            f"#championsleague #playmaker #futebolbrasileiro"
        )

    game_hooks = {
        "top_transfers": f"Can you guess {target_name or 'the club'}'s #1 record signing? Only 1% know! ⚽",
        "transfer_destination": f"Guess {target_name or 'this superstar'}'s career path backwards! What was his youth club? ⚽",
        "career_flight": f"Tracing {target_name or 'this superstar'}'s entire career flight path across the globe! ✈️🌍",
        "player_chain": "Can you complete this teammate chain? ⚽",
        "club_connect": "Can you guess which team all of these players transferred to? ⚽",
        "top_scorers": f"Who scored the most goals in {target_name or 'this season'}? ⚽",
        "passport_fc": f"Can you complete {target_name or 'today'}'s club passport? ✈️",
        "linem_up": f"⚔️ {target_name or 'Iconic Match'} — Who was BETTER in their prime? 8 Starter Battles!",
    }
    base_hook = game_hooks.get(game_id, "Daily Football Quiz Challenge! ⚽")

    hook_line = base_hook
    matchday_tags_str = ""
    if is_matched and matchday_context:
        hook_badge = resolve_matchday_hook(matchday_context, lang=norm_lang)
        hook_line = f"{hook_badge}\n{base_hook}"
        raw_tags = matchday_context.get("hashtags", [])
        if raw_tags:
            matchday_tags_str = " ".join(raw_tags) + " "

    comment_cta = {
        "top_transfers": "👇 DROP YOUR GUESS FOR NUMBER ONE IN THE COMMENTS! (No Google allowed 😉)",
        "transfer_destination": "👇 DROP THE MYSTERY CLUB IN THE COMMENTS BEFORE IT LOOPS!",
        "career_flight": "👇 RATE HIS CAREER FROM 1 TO 10 IN THE COMMENTS!",
        "linem_up": "👇 IF YOU DISAGREE WITH ANY OF MARCO'S PICKS, DROP A COMMENT BELOW!",
    }.get(game_id, "👇 DROP YOUR ANSWER IN THE COMMENTS BEFORE IT LOOPS!")

    caption = (
        f"{hook_line}\n\n"
        f"{comment_cta}\n\n"
        f"🎮 Full answer & {mode_count} free daily games live at: {play_url} (link in bio!)\n\n"
        f"{matchday_tags_str}#reels #football #soccer #footballquiz #soccerquiz #premierleague #realmadrid "
        f"#championsleague #footballtrivia #playmaker #ballknowledge"
    )
    return caption


# ── Ledger (Deduplication) ───────────────────────────────────────────────────


def _load_ledger():
    return load_json_file(LEDGER_FILE, default={})


def _save_ledger(ledger):
    save_json_file(LEDGER_FILE, ledger, parent_dir=PRIVATE_DIR)


def is_already_posted(game_id, date_str, target_name="", lang="en"):
    """
    Checks if a reel for game_id (in the given language) was already posted on date_str.
    Checks both the local ledger and live Instagram Graph API.
    Returns (already_posted: bool, permalink_or_reason: str).
    """
    norm_lang = _normalize_lang(lang)
    # 1. Check local ledger
    ledger = _load_ledger()
    key = _ledger_key(date_str, game_id, norm_lang)
    if key in ledger:
        return True, ledger[key].get("permalink", "In Local Ledger")

    # 2. Check live Instagram Graph API
    try:
        config = load_config()
        token = config.get("access_token")
        ig_user_id = config.get("ig_user_id")
        if not token or not ig_user_id:
            return False, ""
        query = urllib.parse.urlencode(
            {
                "fields": "id,caption,timestamp,permalink",
                "limit": 15,
            }
        )
        url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}/media?{query}"
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8"))

            patterns = GAME_DEDUP_PATTERNS.get(game_id, ())

            for item in data.get("data", []):
                pub_date = _to_playmaker_date_str(item.get("timestamp", ""))
                caption = (item.get("caption") or "").lower()
                permalink = item.get(
                    "permalink", f"https://www.instagram.com/reel/{item.get('id')}/"
                )

                # Scope deduplication by language so EN and ES posts on the same day never block each other
                if _detect_instagram_post_lang(caption) != norm_lang:
                    continue

                # Check if published on the given date
                if pub_date == date_str:
                    # If target_name is specified, evaluate target matching
                    if target_name and target_name.strip():
                        target_matches = False
                        if " & " in target_name:
                            parts = [p.strip().lower() for p in target_name.split(" & ")]
                            if parts and all(p in caption for p in parts if len(p) > 2):
                                target_matches = True
                        elif (
                            len(target_name.strip()) > 2 and target_name.strip().lower() in caption
                        ):
                            target_matches = True

                        if target_matches:
                            mark_as_posted(
                                game_id, date_str, permalink, item.get("id"), lang=norm_lang
                            )
                            return True, permalink

                    # Fall back to game-specific patterns when target_name is absent or did not match
                    if any(p in caption for p in patterns):
                        mark_as_posted(game_id, date_str, permalink, item.get("id"), lang=norm_lang)
                        return True, permalink
    except Exception as e:
        log_message(f"⚠️ Instagram live deduplication check warning: {e}")

    return False, ""


def mark_as_posted(
    game_id,
    date_str,
    permalink,
    ig_media_id,
    lang="en",
    account_handle=None,
    account_id=None,
):
    extra_fields = {
        "permalink": permalink,
        "ig_media_id": ig_media_id,
    }
    if account_handle:
        extra_fields["account_handle"] = str(account_handle)
    if account_id:
        extra_fields["account_id"] = str(account_id)
    record_posted_ledger_entry(
        _load_ledger,
        _save_ledger,
        game_id,
        date_str,
        extra_fields,
        lang=lang,
    )


def fetch_trending_audio(audio_type="music", search_query=None):
    """
    Fetches trending audio tracks or original sounds directly from Instagram Audio API (GET /ig_audio).
    Returns a list of available audio tracks with audio_id, title, and artist.
    """
    try:
        config = load_config()
        token = config.get("access_token")
        ig_user_id = config.get("ig_user_id")
        if not token or not ig_user_id:
            return []

        params = {
            "audio_type": audio_type,
            "ig_user_id": ig_user_id,
        }
        if search_query:
            params["search_query"] = search_query

        url = f"https://graph.facebook.com/v21.0/ig_audio?{urllib.parse.urlencode(params)}"
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data.get("audio", data.get("data", []))
    except Exception as e:
        log_message(f"⚠️ Could not fetch Instagram trending audio: {e}")
        return []


# ── Resumable Reel Upload ────────────────────────────────────────────────────


def upload_reel_now(
    video_path,
    caption=None,
    share_to_feed=True,
    audio_name=None,
    use_trending_audio=False,
    max_retries=3,
):
    """
    Directly uploads and publishes an MP4 video as an Instagram Reel using
    Meta's official Resumable Upload protocol.
    Optionally attaches trending Instagram audio directly via the Instagram Audio API.
    Returns (ig_media_id, permalink).
    """
    if not os.path.exists(video_path):
        raise FileNotFoundError(f"Video file not found: {video_path}")

    file_size = os.path.getsize(video_path)
    if file_size == 0:
        raise ValueError(f"Video file is empty: {video_path}")

    config = load_config()
    token = config["access_token"]
    ig_user_id = config["ig_user_id"]

    # Check for trending audio if requested
    selected_audio_name = audio_name
    if use_trending_audio and not selected_audio_name:
        trending = fetch_trending_audio(audio_type="music")
        if trending:
            first_track = trending[0]
            selected_audio_name = (
                first_track.get("title") or first_track.get("audio_id") or first_track.get("id")
            )
            artist = first_track.get("display_artist", first_track.get("artist_name", "Unknown"))
            log_message(
                f"🎵 [Instagram] Selected trending audio: '{first_track.get('title')}' by {artist}"
            )

    log_message(
        f"🚀 [Instagram] Initializing Reels container for {os.path.basename(video_path)} ({file_size / (1024 * 1024):.2f} MB)..."
    )

    # Step 1: Create media container
    container_url = (
        f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}/media"
    )
    container_data = {
        "upload_type": "resumable",
        "media_type": "REELS",
        "share_to_feed": "true" if share_to_feed else "false",
    }
    if caption:
        container_data["caption"] = caption
    if selected_audio_name:
        container_data["audio_name"] = selected_audio_name

    encoded_data = urllib.parse.urlencode(container_data).encode("utf-8")
    req = urllib.request.Request(
        container_url,
        data=encoded_data,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            res = json.loads(resp.read().decode("utf-8"))
            container_id = res["id"]
            upload_uri = res["uri"]
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8")
        raise RuntimeError(
            f"Failed to create Instagram media container (HTTP {e.code}): {err_body}"
        )

    log_message(f"📦 [Instagram] Container created (ID: {container_id}). Uploading binary data...")

    # Step 2: Resumable binary upload to rupload.facebook.com
    with open(video_path, "rb") as vf:
        video_bytes = vf.read()

    upload_headers = {
        "Authorization": f"OAuth {token}",
        "file_size": str(file_size),
        "offset": "0",
        "Content-Type": "application/octet-stream",
    }

    upload_req = urllib.request.Request(
        upload_uri, data=video_bytes, headers=upload_headers, method="POST"
    )

    upload_success = False
    for attempt in range(1, max_retries + 1):
        try:
            with urllib.request.urlopen(upload_req, timeout=120) as resp:
                upload_resp = json.loads(resp.read().decode("utf-8"))
                if upload_resp.get("success") is True or resp.status in (200, 201):
                    upload_success = True
                    break
        except Exception as e:
            log_message(f"⚠️ [Instagram] Binary upload attempt {attempt}/{max_retries} error: {e}")
            if attempt < max_retries:
                time.sleep(3 * attempt)
            else:
                raise RuntimeError(
                    f"Failed to upload video binary after {max_retries} attempts: {e}"
                )

    if not upload_success:
        raise RuntimeError("Video binary upload did not receive success confirmation.")

    log_message("⏳ [Instagram] Binary uploaded. Polling Meta video processing...")

    # Step 3: Poll container status until FINISHED
    status_query = urllib.parse.urlencode({"fields": "status_code,status"})
    status_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(container_id), safe='')}?{status_query}"
    max_polls = 60  # 5 minutes total (60 * 5s)
    processed = False

    for poll in range(max_polls):
        time.sleep(5)
        try:
            req = urllib.request.Request(status_url, headers={"Authorization": f"Bearer {token}"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                status_res = json.loads(resp.read().decode("utf-8"))
                status_code = status_res.get("status_code", "")
                if status_code == "FINISHED":
                    processed = True
                    break
                elif status_code == "ERROR":
                    err_detail = status_res.get("status", "Unknown transcoding error")
                    raise RuntimeError(f"Meta video processing failed: {err_detail}")
                elif status_code == "IN_PROGRESS":
                    if poll % 4 == 0:
                        log_message(
                            f"⏳ [Instagram] Video processing in progress... ({poll * 5}s elapsed)"
                        )
        except urllib.error.HTTPError as e:
            log_message(f"⚠️ Polling warning (HTTP {e.code}): {e.read().decode('utf-8')}")

    if not processed:
        raise TimeoutError(f"Meta video processing timed out after {max_polls * 5} seconds.")

    log_message("✨ [Instagram] Video processed! Publishing Reel...")

    # Step 4: Publish media
    publish_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}/media_publish"
    publish_data = urllib.parse.urlencode(
        {
            "creation_id": container_id,
        }
    ).encode("utf-8")

    pub_req = urllib.request.Request(
        publish_url,
        data=publish_data,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(pub_req, timeout=30) as resp:
            pub_res = json.loads(resp.read().decode("utf-8"))
            ig_media_id = pub_res["id"]
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8")
        raise RuntimeError(f"Failed to publish Reel (HTTP {e.code}): {err_body}")

    # Step 5: Query permalink
    permalink = f"https://www.instagram.com/reel/{ig_media_id}/"
    try:
        detail_query = urllib.parse.urlencode({"fields": "permalink"})
        detail_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_media_id), safe='')}?{detail_query}"
        req = urllib.request.Request(detail_url, headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            detail_res = json.loads(resp.read().decode("utf-8"))
            if "permalink" in detail_res:
                permalink = detail_res["permalink"]
    except Exception:
        pass

    log_message(f"🎉 [Instagram] Reel published successfully! Link: {permalink}")
    return ig_media_id, permalink


# ── Queue & Scheduler ────────────────────────────────────────────────────────


def _load_queue():
    return load_json_file(QUEUE_FILE, default=[])


def _save_queue(queue):
    save_json_file(QUEUE_FILE, queue, parent_dir=PRIVATE_DIR)


def queue_reel(
    video_path, caption, scheduled_utc_iso, game_id, date_str, target_name="", lang="en"
):
    """Adds a reel to the local queue for delayed publishing."""
    norm_lang = _normalize_lang(lang)
    queue = _load_queue()
    # Check if this exact item is already queued
    for item in queue:
        if (
            item.get("game_id") == game_id
            and item.get("date_str") == date_str
            and _normalize_lang(item.get("lang", "en")) == norm_lang
            and item.get("status") == "pending"
        ):
            log_message(
                f"ℹ️ [Instagram Queue] {game_id} ({norm_lang}) for {date_str} already in queue."
            )
            return

    queue.append(
        {
            "video_path": os.path.abspath(video_path),
            "caption": caption,
            "scheduled_utc": scheduled_utc_iso,
            "game_id": game_id,
            "date_str": date_str,
            "lang": norm_lang,
            "target_name": target_name,
            "status": "pending",
            "retries": 0,
            "added_at": datetime.datetime.now(datetime.UTC).isoformat(),
        }
    )
    _save_queue(queue)
    log_message(f"📅 [Instagram Queue] Scheduled {game_id} ({norm_lang}) for {scheduled_utc_iso}")


def get_queue_status():
    queue = _load_queue()
    pending = [q for q in queue if q.get("status") == "pending"]
    return {"total": len(queue), "pending": len(pending), "items": pending}


def process_queue(force_all=False):
    """
    Evaluates queued reels. If scheduled_utc <= now (or force_all), uploads and publishes.
    Returns list of processed items and their results.
    """
    queue = _load_queue()
    if not queue:
        return []

    now_utc = datetime.datetime.now(datetime.UTC)
    remaining_queue = []
    processed_results = []

    for item in queue:
        if item.get("status") != "pending":
            continue

        sched_str = item.get("scheduled_utc")
        try:
            sched_dt = datetime.datetime.fromisoformat(sched_str)
        except Exception:
            sched_dt = now_utc

        is_due = (sched_dt <= now_utc) or force_all
        game_id = item.get("game_id")
        date_str = item.get("date_str")
        video_path = item.get("video_path")

        if not is_due:
            remaining_queue.append(item)
            continue

        # Deduplication check
        item_lang = _normalize_lang(item.get("lang", "en"))
        already_done, existing_link = is_already_posted(
            game_id, date_str, target_name=item.get("target_name", ""), lang=item_lang
        )
        if already_done:
            log_message(
                f"ℹ️ [Instagram Queue] {game_id} ({date_str}, {item_lang}) is already recorded in ledger or posted online ({existing_link}). Skipping."
            )
            item["status"] = "already_posted"
            processed_results.append({"game_id": game_id, "status": "Already Posted"})
            continue

        try:
            ig_id, permalink = upload_reel_now(video_path=video_path, caption=item.get("caption"))
            mark_as_posted(game_id, date_str, permalink, ig_id, lang=item_lang)
            item["status"] = "published"
            item["permalink"] = permalink
            processed_results.append(
                {"game_id": game_id, "status": "Published", "permalink": permalink}
            )
        except Exception as e:
            log_message(f"❌ [Instagram Queue] Failed to publish {game_id}: {e}")
            retries = item.get("retries", 0) + 1
            item["retries"] = retries
            if retries >= 3:
                item["status"] = f"failed: {e}"
                processed_results.append({"game_id": game_id, "status": f"Failed: {e}"})
            else:
                # Keep in queue to retry on next loop
                remaining_queue.append(item)

    _save_queue(remaining_queue)
    return processed_results


def wait_for_container(container_id, token, max_attempts=20, delay=2):
    """Polls a Meta Graph API container until status is FINISHED, raises on ERROR, or returns False on timeout."""
    status_query = urllib.parse.urlencode({"fields": "status_code,status"})
    status_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(container_id), safe='')}?{status_query}"
    for attempt in range(max_attempts):
        time.sleep(delay)
        try:
            req = urllib.request.Request(status_url, headers={"Authorization": f"Bearer {token}"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                status_res = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            log_message(f"⚠️ Container poll warning (HTTP {e.code}): {e.read().decode('utf-8')}")
            continue
        except Exception as e:
            log_message(f"⚠️ Container poll error: {e}")
            continue

        status_code = status_res.get("status_code", "")
        if status_code == "FINISHED":
            return True
        elif status_code == "ERROR":
            err_detail = status_res.get("status", "Unknown container processing error")
            raise RuntimeError(f"Meta container processing failed: {err_detail}")
    return False


def fetch_permalink(media_id, token):
    """Retrieves permalink URL for published Instagram media."""
    permalink = f"https://www.instagram.com/p/{media_id}/"
    try:
        detail_query = urllib.parse.urlencode({"fields": "permalink"})
        detail_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(media_id), safe='')}?{detail_query}"
        req = urllib.request.Request(detail_url, headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            detail_res = json.loads(resp.read().decode("utf-8"))
            if "permalink" in detail_res:
                permalink = detail_res["permalink"]
    except Exception:
        pass
    return permalink


def upload_image_to_cdn(filepath):
    """
    Uploads a local slide image to a fast temporary CDN to obtain a public HTTPS URL for Meta Graph API.
    Uses a robust multi-tier fallback architecture:
      1. freeimage.host (fast, stable CDN direct image links on iili.io)
      2. tmpfiles.org (direct download links)
      3. uguu.se (fast temporary anonymous upload)
      4. catbox.moe (standard multipart with modern browser User-Agent)
      5. litterbox.catbox.moe (24h retention fallback)
    """
    if not os.path.exists(filepath):
        raise FileNotFoundError(f"Slide file not found: {filepath}")

    with open(filepath, "rb") as f:
        file_bytes = f.read()

    chrome_ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    boundary = "----WebKitFormBoundaryPlaymakerCarouselUpload"

    # Strategy 1: freeimage.host (Fast, highly reliable CDN with direct image URLs)
    try:
        b64 = base64.b64encode(file_bytes).decode("utf-8")
        freeimage_key = os.environ.get("FREEIMAGE_API_KEY") or "6d207e02198a847aa98d0a2a901485a5"
        post_data = urllib.parse.urlencode(
            {
                "key": freeimage_key,
                "action": "upload",
                "source": b64,
                "format": "json",
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            "https://freeimage.host/api/1/upload", data=post_data, headers={"User-Agent": chrome_ua}
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            url = data.get("image", {}).get("url")
            if url and url.startswith("http"):
                return url
    except Exception as e:
        log_message(f"⚠️ freeimage.host upload notice ({e}), falling back...")

    # Strategy 2: tmpfiles.org
    try:
        body = bytearray()
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(b'Content-Disposition: form-data; name="file"; filename="slide.png"\r\n')
        body.extend(b"Content-Type: image/png\r\n\r\n")
        body.extend(file_bytes)
        body.extend(f"\r\n--{boundary}--\r\n".encode())

        req = urllib.request.Request(
            "https://tmpfiles.org/api/v1/upload",
            data=body,
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "User-Agent": chrome_ua,
            },
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            res = json.loads(resp.read().decode("utf-8"))
            orig_url = res.get("data", {}).get("url", "")
            if orig_url:
                direct_url = re.sub(
                    r"^https?://tmpfiles\.org/(?!dl/)",
                    "https://tmpfiles.org/dl/",
                    orig_url,
                )
                return direct_url
    except Exception as e:
        log_message(f"⚠️ tmpfiles.org upload notice ({e}), falling back...")

    # Strategy 3: uguu.se
    try:
        body = bytearray()
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(b'Content-Disposition: form-data; name="files[]"; filename="slide.png"\r\n')
        body.extend(b"Content-Type: image/png\r\n\r\n")
        body.extend(file_bytes)
        body.extend(f"\r\n--{boundary}--\r\n".encode())

        req = urllib.request.Request(
            "https://uguu.se/upload",
            data=body,
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "User-Agent": chrome_ua,
            },
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            res = json.loads(resp.read().decode("utf-8"))
            url = res.get("files", [{}])[0].get("url")
            if url and url.startswith("http"):
                return url
    except Exception as e:
        log_message(f"⚠️ uguu.se upload notice ({e}), falling back...")

    # Strategy 4: Catbox
    try:
        body = bytearray()
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(b'Content-Disposition: form-data; name="reqtype"\r\n\r\nfileupload\r\n')
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(
            b'Content-Disposition: form-data; name="fileToUpload"; filename="slide.png"\r\n'
        )
        body.extend(b"Content-Type: image/png\r\n\r\n")
        body.extend(file_bytes)
        body.extend(f"\r\n--{boundary}--\r\n".encode())

        req = urllib.request.Request(
            "https://catbox.moe/user/api.php",
            data=body,
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "User-Agent": chrome_ua,
            },
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            res_url = resp.read().decode("utf-8").strip()
            if res_url.startswith("http"):
                return res_url
    except Exception as e:
        log_message(f"⚠️ Catbox upload notice ({e}), falling back to Litterbox...")

    # Strategy 5: Litterbox
    try:
        body = bytearray()
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(b'Content-Disposition: form-data; name="reqtype"\r\n\r\nfileupload\r\n')
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(b'Content-Disposition: form-data; name="time"\r\n\r\n24h\r\n')
        body.extend(f"--{boundary}\r\n".encode())
        body.extend(
            b'Content-Disposition: form-data; name="fileToUpload"; filename="slide.png"\r\n'
        )
        body.extend(b"Content-Type: image/png\r\n\r\n")
        body.extend(file_bytes)
        body.extend(f"\r\n--{boundary}--\r\n".encode())

        req = urllib.request.Request(
            "https://litterbox.catbox.moe/resources/internals/api.php",
            data=body,
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "User-Agent": chrome_ua,
            },
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            res_url = resp.read().decode("utf-8").strip()
            if res_url.startswith("http"):
                return res_url
            raise RuntimeError(f"Litterbox returned non-URL response: {res_url!r}")
    except Exception as e:
        raise RuntimeError(f"Failed to upload slide across all CDN fallbacks: {e}")


def upload_local_slides_to_temp_cdn(slide_paths):
    """Uploads a list of local slide file paths to CDN and returns list of public HTTPS URLs."""
    urls = []
    log_message(
        f"☁️ [Instagram Carousel] Hosting {len(slide_paths)} slide images on CDN for Meta ingestion..."
    )
    for idx, sp in enumerate(slide_paths):
        if sp.startswith("http://") or sp.startswith("https://"):
            urls.append(sp)
        else:
            url = upload_image_to_cdn(sp)
            urls.append(url)
            log_message(f"  ✓ Slide {idx + 1}/{len(slide_paths)} hosted: {url}")
    return urls


def run_daemon(max_iterations=120):
    """Background daemon loop: wakes every 60s, processes due reels, exits when queue is clear."""
    # In CI or non-interactive environments, do an immediate queue flush and exit
    if os.environ.get("CI") == "true":
        log_message("⚡ [Instagram CI Mode] Running immediate queue flush...")
        process_queue(force_all=True)
        return

    pid = os.getpid()
    with open(PID_FILE, "w") as f:
        f.write(str(pid))
    log_message(f"🤖 [Instagram Daemon] Started with PID {pid}")

    iterations = 0
    try:
        while iterations < max_iterations:
            queue = _load_queue()
            pending = [q for q in queue if q.get("status") == "pending"]
            if not pending:
                log_message(
                    "🎉 [Instagram Daemon] All queued reels have been processed! Exiting cleanly."
                )
                break

            process_queue(force_all=False)
            time.sleep(60)
            iterations += 1
    finally:
        if os.path.exists(PID_FILE):
            try:
                os.remove(PID_FILE)
            except Exception:
                pass


# ── Instagram Carousel Upload ────────────────────────────────────────────────


def upload_carousel_item_container(image_url, token, ig_user_id):
    """Creates a single carousel item container on Instagram Graph API."""
    url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}/media"
    data = {
        "image_url": image_url,
        "is_carousel_item": "true",
    }
    encoded = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=encoded,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        res = json.loads(resp.read().decode("utf-8"))
        return res["id"]


def upload_carousel_now(slides_or_urls, caption=None, max_retries=3):
    """
    Publishes a multi-slide Carousel post to Instagram feed using Meta Graph API.
    slides_or_urls: list of 2-10 image URLs OR local PNG file paths.
    Returns (ig_media_id, permalink).
    """
    if not slides_or_urls or len(slides_or_urls) < 2 or len(slides_or_urls) > 10:
        raise ValueError(
            f"Instagram Carousels require between 2 and 10 images. Provided: {len(slides_or_urls) if slides_or_urls else 0}"
        )

    # If local files are passed, upload them to CDN first
    if not all(str(s).startswith("http") for s in slides_or_urls):
        image_urls = upload_local_slides_to_temp_cdn(slides_or_urls)
    else:
        image_urls = list(slides_or_urls)

    config = load_config()
    token = config["access_token"]
    ig_user_id = config["ig_user_id"]

    log_message(f"🎠 [Instagram] Starting Carousel upload with {len(image_urls)} slides...")

    # Step 1: Create child item containers and wait for each to finish processing
    child_ids = []
    for idx, img_url in enumerate(image_urls):
        log_message(f"  • Creating container for slide {idx + 1}/{len(image_urls)}...")
        item_id = upload_carousel_item_container(img_url, token, ig_user_id)
        if not wait_for_container(item_id, token, max_attempts=20, delay=2):
            raise TimeoutError(
                f"Timed out waiting for Instagram carousel child container {item_id} "
                f"(slide {idx + 1}/{len(image_urls)})"
            )
        child_ids.append(item_id)
        time.sleep(0.5)

    # Step 2: Create parent CAROUSEL container
    log_message(
        f"📦 [Instagram] Creating parent CAROUSEL container with {len(child_ids)} slides..."
    )
    parent_url = (
        f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}/media"
    )
    parent_data = {
        "media_type": "CAROUSEL",
        "children": ",".join(child_ids),
    }
    if caption:
        parent_data["caption"] = caption

    encoded = urllib.parse.urlencode(parent_data).encode("utf-8")
    req = urllib.request.Request(
        parent_url,
        data=encoded,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        parent_res = json.loads(resp.read().decode("utf-8"))
        carousel_container_id = parent_res["id"]

    # Step 3: Wait for processing readiness
    log_message(
        f"⏳ [Instagram] Container created (ID: {carousel_container_id}). Waiting for media readiness..."
    )
    if not wait_for_container(carousel_container_id, token, max_attempts=20, delay=2):
        raise TimeoutError(
            f"Timed out waiting for Instagram carousel container {carousel_container_id}"
        )

    # Step 4: Publish carousel
    log_message(f"🚀 [Instagram] Publishing Carousel (Container ID: {carousel_container_id})...")
    publish_url = f"https://graph.facebook.com/v21.0/{urllib.parse.quote(str(ig_user_id), safe='')}/media_publish"
    publish_data = urllib.parse.urlencode(
        {
            "creation_id": carousel_container_id,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        publish_url,
        data=publish_data,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        pub_res = json.loads(resp.read().decode("utf-8"))
        ig_media_id = pub_res["id"]

    permalink = fetch_permalink(ig_media_id, token)
    log_message(f"🎉 [Instagram] Carousel successfully published! Live URL: {permalink}")
    return ig_media_id, permalink


def start_background_daemon():
    """Spawns the background daemon detached from the current process."""
    if os.path.exists(PID_FILE):
        try:
            with open(PID_FILE) as f:
                old_pid = int(f.read().strip())
            # Check if running
            os.kill(old_pid, 0)
            log_message(
                f"ℹ️ [Instagram Daemon] Background scheduler already active (PID {old_pid})."
            )
            return
        except (OSError, ValueError):
            # Stale PID file
            pass

    log_message("🚀 Spawning background Instagram scheduler daemon...")
    os.makedirs(PRIVATE_DIR, exist_ok=True)
    with open(LOG_FILE, "a", encoding="utf-8") as out:
        subprocess.Popen(
            [sys.executable, os.path.abspath(__file__), "--daemon"],
            stdout=out,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )


# ── CLI Interface ────────────────────────────────────────────────────────────


def main():
    parser = argparse.ArgumentParser(description="Playmaker Instagram Reels Uploader & Scheduler")
    parser.add_argument(
        "--check", action="store_true", help="Verify Instagram connection and credentials"
    )
    parser.add_argument("--file", help="Path to video file to upload immediately")
    parser.add_argument("--caption", help="Caption for the reel")
    parser.add_argument("--game", default="top_transfers", help="Game ID for caption generation")
    parser.add_argument("--target", default="", help="Target name for caption generation")
    parser.add_argument(
        "--trending-audio", action="store_true", help="Fetch and attach trending Instagram audio"
    )
    parser.add_argument("--audio-name", default=None, help="Specific audio name to attach to Reel")
    parser.add_argument(
        "--list-audio",
        action="store_true",
        help="Query and list top trending audios from Instagram API",
    )
    parser.add_argument("--daemon", action="store_true", help="Run background queue processor loop")
    parser.add_argument(
        "--process-now", action="store_true", help="Process all due queued reels now"
    )
    parser.add_argument(
        "--force-queue", action="store_true", help="Force publish all queued reels immediately"
    )
    parser.add_argument("--queue-status", action="store_true", help="Print current queue status")

    args = parser.parse_args()

    if args.list_audio:
        tracks = fetch_trending_audio(audio_type="music")
        if not tracks:
            print("ℹ️ No tracks returned (or token expired).")
        else:
            print(f"🎵 Top Trending Audio Tracks ({len(tracks)}):")
            for t in tracks:
                artist = t.get("display_artist", t.get("artist_name", "Unknown"))
                audio_id = t.get("audio_id", t.get("id", ""))
                print(f"  • {t.get('title', 'Unknown')} - {artist} (Audio ID: {audio_id})")
        return

    if args.check:
        try:
            check_connection(silent=False)
        except Exception as e:
            print(f"❌ Connection check failed: {e}")
            sys.exit(1)
        return

    if args.queue_status:
        st = get_queue_status()
        print(f"Queue Status: {st['pending']} pending items out of {st['total']} total.")
        for item in st["items"]:
            print(
                f"  • {item['game_id']} | Scheduled: {item['scheduled_utc']} | Retries: {item['retries']}"
            )
        return

    if args.process_now or args.force_queue:
        results = process_queue(force_all=args.force_queue)
        print("Processed results:", results)
        return

    if args.daemon:
        run_daemon()
        return

    if args.file:
        caption = args.caption or build_instagram_caption(args.game, args.target)
        try:
            ig_id, permalink = upload_reel_now(
                args.file,
                caption,
                audio_name=args.audio_name,
                use_trending_audio=args.trending_audio,
            )
            print(f"✅ Success! Reel URL: {permalink}")
        except Exception as e:
            print(f"❌ Upload failed: {e}")
            sys.exit(1)
        return

    parser.print_help()


if __name__ == "__main__":
    main()

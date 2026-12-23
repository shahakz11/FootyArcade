#!/usr/bin/env python3
"""
Playmaker Social Video Narration & Commentary Engine.
Uses edge-tts (zero-cost neural voice synthesis) with energetic sports commentary delivery
to narrate daily football shorts and reels.
"""

import os
import re
import math
import asyncio
import tempfile
import subprocess
import numpy as np
import scipy.io.wavfile as wavfile
import imageio_ffmpeg

SAMPLE_RATE = 44100
DEFAULT_VOICE = "en-GB-RyanNeural"  # Energetic British sports commentator tone
SPANISH_VOICE = "es-ES-AlvaroNeural"  # Energetic Spanish sports commentator tone
VOICE_BY_LANG = {
    "en": DEFAULT_VOICE,
    "es": SPANISH_VOICE,
}
DEFAULT_RATE = "+28%"
DEFAULT_MIN_CUE_GAP_SEC = 0.15
DEFAULT_TTS_CONCURRENCY = 4
DEFAULT_TTS_TIMEOUT_SEC = 20.0
DEFAULT_FFMPEG_TIMEOUT_SEC = 15.0

PRONUNCIATION_REPLACEMENTS_EN = (
    (r"\bplaymaker\.best\b", "Playmaker dot best", re.IGNORECASE),
    (r"\bFC\b", "F C", 0),
    (r"\bUCL\b", "Champions League", 0),
    (r"\bPL\b", "Premier League", 0),
    (r"\bCR7\b", "Cristiano Ronaldo", 0),
    (r"\bPSG\b", "Paris Saint-Germain", 0),
    (r"\bRB\b", "R B", 0),
    (r"\bAC\b", "A C", 0),
    (r"\bAS\b", "A S", 0),
    (r"\bVfB\b", "V f B", 0),
    (r"\bTSG\b", "T S G", 0),
    (r"\bSC\b", "S C", 0),
    (r"\bXI\b", "eleven", 0),
)

PRONUNCIATION_REPLACEMENTS_ES = (
    (r"\bplaymaker\.best\b", "Playmaker punto best", re.IGNORECASE),
    (r"\bFC\b", "efe ce", 0),
    (r"\bUCL\b", "Champions League", 0),
    (r"\bPL\b", "Premier League", 0),
    (r"\bCR7\b", "Cristiano Ronaldo", 0),
    (r"\bPSG\b", "Paris Saint-Germain", 0),
    (r"\bRB\b", "erre be", 0),
    (r"\bAC\b", "a ce", 0),
    (r"\bAS\b", "a ese", 0),
    (r"\bVfB\b", "uve efe be", 0),
    (r"\bTSG\b", "te ese ge", 0),
    (r"\bSC\b", "ese ce", 0),
    (r"\bXI\b", "once", 0),
)

PRONUNCIATION_REPLACEMENTS = PRONUNCIATION_REPLACEMENTS_EN


def get_voice_for_lang(lang="en", voice=None):
    """Resolves the edge-tts voice for the given language unless an explicit voice override is set."""
    if voice:
        return voice
    normalized = "es" if str(lang or "").strip().lower() == "es" else "en"
    return VOICE_BY_LANG.get(normalized, DEFAULT_VOICE)


def _clean_text_for_speech(text, lang="en"):
    """Sanitizes text for clean pronunciation by the TTS engine."""
    normalized_lang = "es" if str(lang or "").strip().lower() == "es" else "en"
    t = str(text or "").strip()
    replacements = (
        PRONUNCIATION_REPLACEMENTS_ES if normalized_lang == "es" else PRONUNCIATION_REPLACEMENTS_EN
    )
    # Expand domain name and common football club / squad abbreviations
    for pattern, replacement, flags in replacements:
        t = re.sub(pattern, replacement, t, flags=flags)
    if normalized_lang == "es":
        t = re.sub(r"#(\d+)", r"número \1", t)
    else:
        t = re.sub(r"#(\d+)", r"number \1", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


async def synthesize_text_to_wav(
    text,
    output_wav_path,
    voice=None,
    rate=DEFAULT_RATE,
    lang="en",
    tts_timeout=DEFAULT_TTS_TIMEOUT_SEC,
    ffmpeg_timeout=DEFAULT_FFMPEG_TIMEOUT_SEC,
):
    """
    Synthesizes a short text line to a 44.1kHz mono WAV file using edge-tts and FFmpeg.
    Returns output_wav_path on success, or None on failure or timeout.
    """
    resolved_voice = get_voice_for_lang(lang=lang, voice=voice)
    cleaned = _clean_text_for_speech(text, lang=lang)
    if not cleaned:
        return None

    try:
        import edge_tts
    except ImportError:
        print("⚠️ edge-tts is not installed. Skipping voice synthesis.")
        return None

    temp_mp3 = output_wav_path + ".tmp.mp3"
    try:
        communicate = edge_tts.Communicate(cleaned, voice=resolved_voice, rate=rate)
        await asyncio.wait_for(communicate.save(temp_mp3), timeout=tts_timeout)

        if not os.path.exists(temp_mp3) or os.path.getsize(temp_mp3) < 100:
            return None

        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
        cmd = [
            ffmpeg_exe,
            "-y",
            "-i",
            temp_mp3,
            "-ar",
            str(SAMPLE_RATE),
            "-ac",
            "1",
            output_wav_path,
        ]
        res = subprocess.run(cmd, capture_output=True, timeout=ffmpeg_timeout)
        if res.returncode == 0 and os.path.exists(output_wav_path):
            return output_wav_path
        else:
            return None
    except (asyncio.TimeoutError, subprocess.TimeoutExpired) as e:
        print(f"⚠️ TTS synthesis timeout for '{text[:30]}...': {e}")
        return None
    except Exception as e:
        print(f"⚠️ TTS synthesis error for '{text[:30]}...': {e}")
        return None
    finally:
        if os.path.exists(temp_mp3):
            try:
                os.remove(temp_mp3)
            except Exception:
                pass


def format_fee_spoken(fee, lang="en"):
    """Formats numeric transfer fees into natural spoken phrases."""
    normalized_lang = "es" if str(lang or "").strip().lower() == "es" else "en"
    try:
        f = float(fee)
        if math.isnan(f) or math.isinf(f):
            return "fichaje récord" if normalized_lang == "es" else "record fee"
        if f <= 0:
            return "gratis" if normalized_lang == "es" else "free"
        if f <= 500_000:
            k = max(1, round(f / 1000.0))
            return f"{k} mil" if normalized_lang == "es" else f"{k} thousand"
        m = max(1, round(f / 1_000_000.0))
        if normalized_lang == "es":
            return "1 millón" if m == 1 else f"{m} millones"
        return f"{m} million"
    except Exception:
        return "fichaje récord" if normalized_lang == "es" else "record fee"


def _extract_teammate_name(teammates, idx, fallback):
    """Extracts a non-blank teammate name from dict ('name' then 'teammate_name') or string entries."""
    if teammates and len(teammates) > idx:
        entry = teammates[idx]
        if isinstance(entry, dict):
            for key in ("name", "teammate_name"):
                raw = entry.get(key)
                if raw is not None:
                    cleaned = str(raw).strip()
                    if cleaned:
                        return cleaned
        elif entry is not None:
            cleaned = str(entry).strip()
            if cleaned:
                return cleaned
    return fallback


def _extract_chain_player_name(chain, idx, fallback):
    """Extracts a non-blank player name from a more_or_less chain node or returns fallback."""
    if chain and len(chain) > idx:
        node = chain[idx]
        if isinstance(node, dict):
            raw = node.get("name")
            if raw is not None:
                cleaned = str(raw).strip()
                if cleaned:
                    return cleaned
        elif node is not None:
            cleaned = str(node).strip()
            if cleaned:
                return cleaned
    return fallback


def get_game_voice_script(game_id, target_name="", extra_data=None, lang="en"):
    """
    Generates a structured commentary script tailored to today's specific puzzle data.
    Concise phrases (<= 16 words) designed for non-overlapping, spoiler-free staging.
    """
    extra_data = extra_data or {}
    clean_target = str(target_name or "").strip()
    normalized_lang = "es" if str(lang or "").strip().lower() == "es" else "en"

    if normalized_lang == "es":
        if game_id == "top_transfers":
            transfers = extra_data.get("transfers", [])
            t1_fee = (
                format_fee_spoken(transfers[0].get("transfer_fee"), lang="es")
                if len(transfers) > 0
                else "fichaje récord"
            )
            t2_from = (
                transfers[1].get("from_club_name", "otro club")
                if len(transfers) > 1
                else "otro club"
            )
            t2_fee = (
                format_fee_spoken(transfers[1].get("transfer_fee"), lang="es")
                if len(transfers) > 1
                else "una fortuna"
            )
            p2_name = (
                transfers[1].get("player_name", "esta estrella")
                if len(transfers) > 1
                else "esta estrella"
            )
            t5_from = (
                transfers[4].get("from_club_name", "otro club")
                if len(transfers) > 4
                else "otro club"
            )
            t5_fee = (
                format_fee_spoken(transfers[4].get("transfer_fee"), lang="es")
                if len(transfers) > 4
                else "un gran fichaje"
            )
            p5_name = (
                transfers[4].get("player_name", "este crack")
                if len(transfers) > 4
                else "este crack"
            )
            return {
                "intro": f"¿Adivinas los fichajes récord de {clean_target or 'este club'}? ¡Solo cracks saben el número uno!",
                "guess_5": f"Número cinco: llegó desde {t5_from} por {t5_fee}. ¿Quién es?",
                "guess_5_reveal": f"¡Es {p5_name}!",
                "guess_2": f"Número dos: llegó desde {t2_from} por {t2_fee}. ¿Quién es?",
                "guess_2_reveal": f"¡Es {p2_name}!",
                "cliffhanger": f"¡Ahora el grande! Número uno por {t1_fee}. ¿Quién es? ¡Adivina ya!",
                "outro": "¡Deja tu respuesta en los comentarios y juega en playmaker.best!",
            }
        elif game_id == "top_scorers":
            scorers = extra_data.get("scorers", [])
            s1_goals = scorers[0].get("goals", "récord") if len(scorers) > 0 else "récord"
            s2 = scorers[1] if len(scorers) > 1 else {}
            s5 = scorers[4] if len(scorers) > 4 else {}
            return {
                "intro": f"¡Máximos goleadores de {clean_target or 'este equipo'}! ¡Nómbralos!",
                "guess_5": f"¡Número cinco! {s5.get('goals', 14)} goles en {s5.get('club_name', 'su club')}!",
                "guess_2": f"¡Número dos! {s2.get('goals', 15)} goles en {s2.get('club_name', 'su club')}!",
                "cliffhanger": f"¿Quién es el número uno con {s1_goals} goles? ¡Comenta antes del bucle!",
            }
        elif game_id == "transfer_destination":
            transfers = extra_data.get("transfers", [])
            step1_to = (
                transfers[0].get("to_club_name", "su club actual")
                if len(transfers) > 0
                else "su club actual"
            )
            step1_from = (
                transfers[0].get("from_club_name", "su club anterior")
                if len(transfers) > 0
                else "su club anterior"
            )
            step2_from = (
                transfers[1].get("from_club_name", "su club previo")
                if len(transfers) > 1
                else "otro club"
            )
            target_player = clean_target or "esta leyenda misteriosa"
            return {
                "intro": f"¡Adivina la carrera de {target_player} hacia atrás! ¡Demuestra cuánto sabes de fútbol!",
                "step_1": f"Jugó en {step1_to}. ¿De qué club llegó?",
                "step_1_reveal": f"¡Antes de eso, {step1_from}!",
                "step_2": "¡Un paso más atrás! ¿En qué club estuvo antes?",
                "step_2_reveal": f"¡Antes de eso, {step2_from}!",
                "cliffhanger": "¿Y en qué club empezó su carrera? ¡Comenta antes del bucle!",
                "outro": "¡Deja el club misterioso en los comentarios y juega en playmaker.best!",
            }
        elif game_id == "club_connect":
            players = extra_data.get("players", [])
            p1 = players[0] if len(players) > 0 else "esta estrella"
            p2 = players[1] if len(players) > 1 else "esta estrella"
            return {
                "intro": "¿Qué club conecta a estas estrellas?",
                "clue_1": f"¡Primera pista! ¡{p1} jugó aquí!",
                "clue_2": f"¡Segunda pista! ¡{p2} también jugó aquí!",
                "cliffhanger": "¿Qué club los une? ¡Comenta antes de que se repita!",
            }
        elif game_id == "player_chain":
            steps = extra_data.get("steps", [])
            s1_club = steps[0].get("club", "este club") if steps else "este club"
            s2_clubs = (
                " y ".join(steps[1].get("active_clubs", [])) if len(steps) > 1 else "estos clubes"
            )
            return {
                "intro": "¡Resuelve la Cadena de Jugadores de hoy!",
                "step_1": f"¡Compañero en {s1_club}!",
                "step_2": f"¡Conectando {s2_clubs}!",
                "cliffhanger": "¿Quién es el jugador misterioso? ¡Comenta ya!",
            }
        elif game_id == "passport_fc":
            steps = extra_data.get("steps", [])
            n1 = steps[0].get("nationality", "primera nación") if steps else "primera nación"
            n2 = (
                steps[1].get("nationality", "segunda nación")
                if len(steps) > 1
                else "segunda nación"
            )
            return {
                "intro": f"¡Completa el pasaporte de {clean_target or 'este club'}!",
                "step_1": f"¡Nombra una estrella de {n1} en {clean_target}!",
                "step_2": f"¡Nombra una estrella de {n2} en este club!",
                "cliffhanger": "¡Nombra los que faltan en los comentarios!",
            }
        elif game_id == "anyone_but":
            excluded = (
                clean_target
                or str(extra_data.get("excluded_player", "")).strip()
                or "esta estrella"
            )
            categories = extra_data.get("categories", [])
            cat1 = (
                categories[0].get("title", "primera tabla")
                if categories and isinstance(categories[0], dict)
                else (str(categories[0]) if categories else "primera tabla")
            )
            cat2 = (
                categories[1].get("title", "segunda tabla")
                if len(categories) > 1 and isinstance(categories[1], dict)
                else (str(categories[1]) if len(categories) > 1 else "segunda tabla")
            )
            return {
                "intro": f"¡Cualquiera menos {excluded}! ¿Puedes llenar las tres tablas?",
                "clue_1": f"Primera tabla: {cat1}. ¡No elijas a {excluded}!",
                "clue_2": f"Siguiente: {cat2}. ¡Busca un crack que sirva!",
                "cliffhanger": "¿Quién barre las tres tablas? ¡Comenta ya!",
                "outro": "¡Deja tu mejor combo en comentarios y juega en playmaker.best!",
            }
        elif game_id == "linem_up":
            match_title = (
                clean_target
                or str(extra_data.get("match_title") or extra_data.get("fixture") or "").strip()
                or "este partidazo"
            )
            home_team = str(extra_data.get("home_team", "")).strip() or "el equipo local"
            away_team = str(extra_data.get("away_team", "")).strip() or "el equipo visitante"
            return {
                "intro": f"¡Alinéalos! ¡Nombra los titulares ocultos de {match_title}!",
                "clue_1": f"Faltan tres titulares en {home_team}. ¿Quién salió en el once?",
                "clue_2": f"Ahora el once de {away_team}. ¿Quién fue titular?",
                "cliffhanger": "¿Puedes completar ambos onces? ¡Comenta antes del bucle!",
                "outro": "¡Deja los titulares en los comentarios y juega en playmaker.best!",
            }
        elif game_id == "played_with":
            teammates = extra_data.get("teammates", [])
            tm1 = _extract_teammate_name(teammates, 0, "este compañero")
            tm2 = _extract_teammate_name(teammates, 1, "otra estrella")
            return {
                "intro": "¡Jugó Con! ¡Adivina al futbolista misterioso por sus compañeros!",
                "clue_1": f"Primera pista: compartió vestuario con {tm1}!",
                "clue_2": f"¡Más cerca! También jugó junto a {tm2}!",
                "cliffhanger": "¿Quién jugó con los cinco? ¡Deja tu respuesta en los comentarios!",
                "outro": "¡Comenta el jugador misterioso y juega en playmaker.best!",
            }
        elif game_id == "teammates":
            main_player = extra_data.get("main_player")
            star = (
                clean_target
                or (main_player.get("name", "") if isinstance(main_player, dict) else "")
                or "la estrella de hoy"
            )
            teammates = extra_data.get("teammates", [])
            shared_clubs = (
                teammates[0].get("shared_clubs", [])
                if teammates and isinstance(teammates[0], dict)
                else []
            )
            club_hint = shared_clubs[0] if shared_clubs else "un gran club"
            return {
                "intro": f"¡Adivina los compañeros de {star} por su retrato!",
                "clue_1": f"¡Ronda uno! ¡Compartieron vestuario en {club_hint}!",
                "clue_2": "¡Mira la foto! ¡Cada ronda es más difícil!",
                "cliffhanger": f"¿Adivinas los diez compañeros de {star}? ¡Comenta ya!",
                "outro": "¡Comenta tu puntuación y juega cada día en playmaker.best!",
            }
        elif game_id == "this_and_that":
            stmt_a = str(extra_data.get("statement_a", "")).strip() or "club uno"
            stmt_b = str(extra_data.get("statement_b", "")).strip() or "club dos"
            headline = clean_target or f"{stmt_a} y {stmt_b}"
            return {
                "intro": f"¡Esto y Aquello! ¡Nombra jugadores que cumplan {headline}!",
                "clue_1": f"Condición uno: {stmt_a}. ¿Quién se te ocurre?",
                "clue_2": f"Condición dos: {stmt_b}. ¡Deben cumplir ambas!",
                "cliffhanger": "¿Quién cumple las dos? ¡Deja tu respuesta en los comentarios!",
                "outro": "¡Comenta todos los cracks que sepas y juega en playmaker.best!",
            }
        elif game_id == "more_or_less":
            chain = extra_data.get("chain", [])
            p1 = _extract_chain_player_name(chain, 0, clean_target or "esta estrella")
            p2 = _extract_chain_player_name(chain, 1, "el rival")
            p3 = _extract_chain_player_name(chain, 2, "el siguiente crack")
            return {
                "intro": f"¡Más o Menos! ¿Supera {p2} a {p1}? ¡Demuestra cuánto sabes!",
                "clue_1": f"Primer duelo: {p1} contra {p2}. ¿Más o menos?",
                "clue_2": f"¡Siguiente! {p3} entra en la racha. ¡No falles!",
                "cliffhanger": "¿Hasta dónde llega tu racha? ¡Comenta tu puntuación antes del bucle!",
                "outro": "¡Deja tu mejor racha en comentarios y juega en playmaker.best!",
            }
        else:
            return {
                "intro": "¡Quiz Diario de Fútbol! ¡Adivina la respuesta!",
                "cliffhanger": "¡Deja tu respuesta en los comentarios antes del bucle!",
            }

    if game_id == "top_transfers":
        transfers = extra_data.get("transfers", [])
        t1_fee = (
            format_fee_spoken(transfers[0].get("transfer_fee"))
            if len(transfers) > 0
            else "record fee"
        )
        t2_from = (
            transfers[1].get("from_club_name", "another club")
            if len(transfers) > 1
            else "another club"
        )
        t2_fee = (
            format_fee_spoken(transfers[1].get("transfer_fee"))
            if len(transfers) > 1
            else "huge fee"
        )
        p2_name = (
            transfers[1].get("player_name", "this superstar")
            if len(transfers) > 1
            else "this superstar"
        )
        t5_from = (
            transfers[4].get("from_club_name", "another club")
            if len(transfers) > 4
            else "another club"
        )
        t5_fee = (
            format_fee_spoken(transfers[4].get("transfer_fee")) if len(transfers) > 4 else "big fee"
        )
        p5_name = (
            transfers[4].get("player_name", "this baller") if len(transfers) > 4 else "this baller"
        )

        return {
            "intro": f"Can you guess {clean_target or 'this club'}'s record signings? Only real ballers know number one!",
            "guess_5": f"Number five: signed from {t5_from} for {t5_fee}. Who is it?",
            "guess_5_reveal": f"It's {p5_name}!",
            "guess_2": f"Number two: signed from {t2_from} for {t2_fee}. Who is it?",
            "guess_2_reveal": f"It's {p2_name}!",
            "cliffhanger": f"Now the big one! Number one for {t1_fee}! Who is this superstar? Guess now!",
            "outro": "Drop your guess in the comments right now! Check your answer on playmaker.best!",
        }
    elif game_id == "top_scorers":
        scorers = extra_data.get("scorers", [])
        s1_goals = scorers[0].get("goals", "top") if len(scorers) > 0 else "record"
        s2 = scorers[1] if len(scorers) > 1 else {}
        s5 = scorers[4] if len(scorers) > 4 else {}

        return {
            "intro": f"{clean_target or 'Team'} top goalscorers! Name them!",
            "guess_5": f"Number five! {s5.get('goals', 14)} goals, {s5.get('club_name', 'his club')}!",
            "guess_2": f"Number two! {s2.get('goals', 15)} goals, {s2.get('club_name', 'his club')}!",
            "cliffhanger": f"Who is number one with {s1_goals} goals? Comment before it loops!",
        }
    elif game_id == "transfer_destination":
        transfers = extra_data.get("transfers", [])
        step1_to = (
            transfers[0].get("to_club_name", "his current club")
            if len(transfers) > 0
            else "his current club"
        )
        step1_from = (
            transfers[0].get("from_club_name", "his previous club")
            if len(transfers) > 0
            else "his previous club"
        )
        step2_from = (
            transfers[1].get("from_club_name", "his earlier club")
            if len(transfers) > 1
            else "another club"
        )
        target_player = clean_target or "this mystery legend"

        return {
            "intro": f"Guess {target_player}'s career backwards! Let's test your ball knowledge!",
            "step_1": f"He played for {step1_to}. Which club did he join from?",
            "step_1_reveal": f"Before that, {step1_from}!",
            "step_2": "Going one step further back! Which club came before that?",
            "step_2_reveal": f"Before that, {step2_from}!",
            "cliffhanger": "Before that... which club did he start at? Guess before it loops!",
            "outro": "Drop the mystery club in the comments! Check your score on playmaker.best!",
        }
    elif game_id == "club_connect":
        players = extra_data.get("players", [])
        p1 = players[0] if len(players) > 0 else "this star"
        p2 = players[1] if len(players) > 1 else "this star"

        return {
            "intro": "Which club connects these stars?",
            "clue_1": f"Clue one! {p1} played here!",
            "clue_2": f"Clue two! {p2} played here!",
            "cliffhanger": "What club connects them? Guess before it loops!",
        }
    elif game_id == "player_chain":
        steps = extra_data.get("steps", [])
        s1_club = steps[0].get("club", "this club") if steps else "this club"
        s2_clubs = (
            " and ".join(steps[1].get("active_clubs", [])) if len(steps) > 1 else "these clubs"
        )

        return {
            "intro": "Crack today's teammate chain!",
            "step_1": f"Teammate at {s1_club}!",
            "step_2": f"Connecting {s2_clubs}!",
            "cliffhanger": "Who is the mystery target? Guess before it loops!",
        }
    elif game_id == "passport_fc":
        steps = extra_data.get("steps", [])
        n1 = steps[0].get("nationality", "first nationality") if steps else "first nationality"
        n2 = (
            steps[1].get("nationality", "second nationality")
            if len(steps) > 1
            else "second nationality"
        )

        return {
            "intro": f"Complete the {clean_target or 'club'} passport!",
            "step_1": f"Name a {n1} star for {clean_target}!",
            "step_2": f"Name a {n2} star for this club!",
            "cliffhanger": "Name the remaining stars! Comment before it loops!",
        }
    elif game_id == "anyone_but":
        excluded = clean_target or str(extra_data.get("excluded_player", "")).strip() or "this star"
        categories = extra_data.get("categories", [])
        if categories and isinstance(categories[0], dict):
            cat1 = categories[0].get("title", "category one")
        elif categories:
            cat1 = str(categories[0])
        else:
            cat1 = "category one"
        if len(categories) > 1 and isinstance(categories[1], dict):
            cat2 = categories[1].get("title", "category two")
        elif len(categories) > 1:
            cat2 = str(categories[1])
        else:
            cat2 = "category two"

        return {
            "intro": f"Anyone but {excluded}! Can you fill all three tables?",
            "clue_1": f"First table: {cat1}. Don't pick {excluded}!",
            "clue_2": f"Next up: {cat2}. Find a combo baller!",
            "cliffhanger": "Who sweeps all three tables? Drop your guess before it loops!",
            "outro": "Comment your best combo! Play daily at playmaker.best!",
        }
    elif game_id == "linem_up":
        match_title = (
            clean_target
            or str(extra_data.get("match_title") or extra_data.get("fixture") or "").strip()
            or "this classic match"
        )
        home_team = str(extra_data.get("home_team", "")).strip() or "the home side"
        away_team = str(extra_data.get("away_team", "")).strip() or "the away side"

        return {
            "intro": f"Lin'em Up! Name the missing starters from {match_title}!",
            "clue_1": f"Three starters missing for {home_team}. Who made the eleven?",
            "clue_2": f"Now check {away_team}'s lineup. Who started this classic?",
            "cliffhanger": "Can you complete both starting elevens? Guess before it loops!",
            "outro": "Drop the missing starters in the comments! Play on playmaker.best!",
        }
    elif game_id == "played_with":
        teammates = extra_data.get("teammates", [])
        tm1 = _extract_teammate_name(teammates, 0, "this teammate")
        tm2 = _extract_teammate_name(teammates, 1, "another star")

        return {
            "intro": "Played With! Guess the mystery baller from his teammates!",
            "clue_1": f"First teammate clue: he shared the pitch with {tm1}!",
            "clue_2": f"Getting closer! He also played alongside {tm2}!",
            "cliffhanger": "Who played with all five stars? Comment your guess before it loops!",
            "outro": "Drop the mystery player in the comments! Play on playmaker.best!",
        }
    elif game_id == "teammates":
        main_player = extra_data.get("main_player")
        star = (
            clean_target
            or (main_player.get("name", "") if isinstance(main_player, dict) else "")
            or "today's star"
        )
        teammates = extra_data.get("teammates", [])
        shared_clubs = (
            teammates[0].get("shared_clubs", [])
            if teammates and isinstance(teammates[0], dict)
            else []
        )
        club_hint = shared_clubs[0] if shared_clubs else "a top club"

        return {
            "intro": f"Guess {star}'s career teammates from their portraits!",
            "clue_1": f"Round one! They shared a dressing room at {club_hint}!",
            "clue_2": "Spot the face! Every round gets harder to name!",
            "cliffhanger": f"Can you name all ten of {star}'s teammates? Guess before it loops!",
            "outro": "Comment your score out of ten! Play daily at playmaker.best!",
        }
    elif game_id == "this_and_that":
        stmt_a = str(extra_data.get("statement_a", "")).strip() or "club one"
        stmt_b = str(extra_data.get("statement_b", "")).strip() or "club two"
        headline = clean_target or f"{stmt_a} and {stmt_b}"

        return {
            "intro": f"This and That! Name players matching {headline}!",
            "clue_1": f"Condition one: {stmt_a}. Who comes to mind?",
            "clue_2": f"Condition two: {stmt_b}. They must match both!",
            "cliffhanger": "Who ticks both boxes? Drop your best guess before it loops!",
            "outro": "Comment every crossover star you know! Play at playmaker.best!",
        }
    elif game_id == "more_or_less":
        chain = extra_data.get("chain", [])
        p1 = _extract_chain_player_name(chain, 0, clean_target or "this star")
        p2 = _extract_chain_player_name(chain, 1, "the challenger")
        p3 = _extract_chain_player_name(chain, 2, "the next star")

        return {
            "intro": f"More or Less! Does {p2} beat {p1}? Test your ball knowledge!",
            "clue_1": f"First matchup: {p1} versus {p2}. Higher or lower?",
            "clue_2": f"Next up: {p3} enters the chain! Keep your streak alive!",
            "cliffhanger": "How long can your streak survive? Comment your score before it loops!",
            "outro": "Drop your best streak in the comments! Play daily at playmaker.best!",
        }
    else:
        return {
            "intro": "Daily Football Quiz! Guess the answer!",
            "cliffhanger": "Drop your guess before the video loops!",
        }


def schedule_cue_placements(cue_items, min_gap_sec=DEFAULT_MIN_CUE_GAP_SEC):
    """
    Duration-aware non-overlapping scheduler.
    cue_items: iterable of dicts with keys:
      - 'requested_start': float (seconds)
      - 'duration': float (seconds)
      - optional metadata keys ('key', 'wav_path', etc.)
    Sorts cues by requested_start (stable on original index), tracks active cursor end
    sample + min_gap_sec, and shifts any colliding cue forward instead of overlapping.
    Returns a list of resolved placement dicts with 'start', 'end', and 'duration' in seconds.
    """
    gap_samples = max(0, int(round(max(0.0, float(min_gap_sec)) * SAMPLE_RATE)))
    indexed = []
    for idx, item in enumerate(cue_items):
        req_start = float(item.get("requested_start", -1.0))
        duration = float(item.get("duration", 0.0))
        if req_start < 0 or duration <= 0:
            continue
        indexed.append((req_start, idx, item))

    indexed.sort(key=lambda x: (x[0], x[1]))

    resolved = []
    cursor_end_sample = None
    for req_start, _, item in indexed:
        req_sample = max(0, int(round(req_start * SAMPLE_RATE)))
        dur_samples = max(1, int(round(float(item["duration"]) * SAMPLE_RATE)))
        if cursor_end_sample is None:
            actual_start_sample = req_sample
        else:
            actual_start_sample = max(req_sample, cursor_end_sample + gap_samples)
        actual_end_sample = actual_start_sample + dur_samples
        cursor_end_sample = actual_end_sample

        entry = dict(item)
        entry["requested_start"] = req_start
        entry["start"] = actual_start_sample / float(SAMPLE_RATE)
        entry["end"] = actual_end_sample / float(SAMPLE_RATE)
        entry["duration"] = dur_samples / float(SAMPLE_RATE)
        entry["start_sample"] = actual_start_sample
        entry["end_sample"] = actual_end_sample
        resolved.append(entry)

    return resolved


async def pre_synthesize_voice_script(
    script_dict,
    temp_dir,
    voice=None,
    rate=DEFAULT_RATE,
    max_concurrency=DEFAULT_TTS_CONCURRENCY,
    lang="en",
):
    """
    Concurrently synthesizes each cue in script_dict to temp_dir with bounded concurrency
    and returns: { cue_key: {"text": text, "wav_path": path, "duration": dur_sec} }
    """
    items = [(key, text) for key, text in script_dict.items() if text]
    if not items:
        return {}

    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    resolved_voice = get_voice_for_lang(lang=norm_lang, voice=voice)
    synth_kwargs = {"voice": resolved_voice, "rate": rate}
    if norm_lang != "en":
        synth_kwargs["lang"] = norm_lang
    semaphore = asyncio.Semaphore(max(1, int(max_concurrency)))

    async def _synth_cue(key, text):
        async with semaphore:
            out_wav = os.path.join(temp_dir, f"cue_{key}.wav")
            res = await synthesize_text_to_wav(text, out_wav, **synth_kwargs)
            if res and os.path.exists(res):
                try:
                    sr, data = wavfile.read(res)
                    dur = len(data) / float(sr)
                    return key, {"text": text, "wav_path": res, "duration": dur}
                except Exception:
                    return key, {"text": text, "wav_path": res, "duration": 2.0}
            return key, {"text": text, "wav_path": None, "duration": 2.0}

    pairs = await asyncio.gather(*(_synth_cue(key, text) for key, text in items))
    return dict(pairs)


def _load_wav_as_mono_float32(wav_path):
    """Loads a WAV file and normalizes it to 1D float32 mono."""
    sr, data = wavfile.read(wav_path)
    if data.dtype == np.int16:
        clip_float = data.astype(np.float32) / 32768.0
    elif data.dtype == np.int32:
        clip_float = data.astype(np.float32) / 2147483648.0
    else:
        clip_float = data.astype(np.float32)

    if len(clip_float.shape) > 1:
        clip_float = np.mean(clip_float, axis=1)

    return sr, clip_float


def generate_narration_audio_track_from_cues(
    cue_placements,
    total_duration,
    output_wav_path,
    min_gap_sec=DEFAULT_MIN_CUE_GAP_SEC,
    return_timeline=False,
):
    """
    Assembles synthesized audio cue files placed at specific timestamps into a single WAV track
    using a duration-aware scheduler so voice clips never overlap.
    cue_placements: list of (wav_path, timestamp_sec)
    Returns output_wav_path (or (output_wav_path, resolved_timeline) when return_timeline=True).
    """
    loaded_cues = []
    for idx, (wav_path, time_sec) in enumerate(cue_placements):
        if not wav_path or not os.path.exists(wav_path) or time_sec < 0:
            continue
        try:
            sr, clip_float = _load_wav_as_mono_float32(wav_path)
            if len(clip_float) == 0:
                continue
            loaded_cues.append(
                {
                    "idx": idx,
                    "wav_path": wav_path,
                    "requested_start": float(time_sec),
                    "duration": len(clip_float) / float(sr),
                    "clip_float": clip_float,
                }
            )
        except Exception as e:
            print(f"⚠️ Error loading cue {wav_path}: {e}")

    if not loaded_cues:
        return (None, []) if return_timeline else None

    loaded_cues.sort(key=lambda c: (c["requested_start"], c["idx"]))
    gap_samples = max(0, int(round(max(0.0, float(min_gap_sec)) * SAMPLE_RATE)))

    scheduled = []
    cursor_end_sample = None
    for cue in loaded_cues:
        clip_float = cue["clip_float"]
        req_sample = max(0, int(round(cue["requested_start"] * SAMPLE_RATE)))
        if cursor_end_sample is None:
            start_sample = req_sample
        else:
            start_sample = max(req_sample, cursor_end_sample + gap_samples)
        end_sample = start_sample + len(clip_float)
        cursor_end_sample = end_sample
        scheduled.append((start_sample, end_sample, cue))

    base_samples = int(SAMPLE_RATE * (total_duration + 1.0))
    total_samples = max(base_samples, cursor_end_sample)
    master_audio = np.zeros(total_samples, dtype=np.float32)

    resolved_timeline = []
    for start_sample, end_sample, cue in scheduled:
        clip_float = cue["clip_float"]
        master_audio[start_sample:end_sample] = clip_float
        resolved_timeline.append(
            {
                "wav_path": cue["wav_path"],
                "requested_start": cue["requested_start"],
                "start": start_sample / float(SAMPLE_RATE),
                "end": end_sample / float(SAMPLE_RATE),
                "duration": len(clip_float) / float(SAMPLE_RATE),
            }
        )

    max_val = np.max(np.abs(master_audio))
    if max_val > 0.95:
        master_audio = master_audio / max_val * 0.95

    audio_pcm = (master_audio * 32767).astype(np.int16)
    wavfile.write(output_wav_path, SAMPLE_RATE, audio_pcm)
    if return_timeline:
        return output_wav_path, resolved_timeline
    return output_wav_path


async def generate_narration_audio_track(
    voice_events,
    total_duration,
    output_wav_path,
    voice=None,
    rate=DEFAULT_RATE,
    min_gap_sec=DEFAULT_MIN_CUE_GAP_SEC,
    max_concurrency=DEFAULT_TTS_CONCURRENCY,
    return_timeline=False,
    lang="en",
):
    """
    Given a list of (cue_text, timestamp_sec), concurrently synthesizes each cue and places it
    on a silent 44.1kHz audio buffer using the duration-aware non-overlapping scheduler.
    Returns output_wav_path (or (output_wav_path, resolved_timeline) when return_timeline=True),
    or None (or (None, [])) on failure.
    """
    if not voice_events:
        return (None, []) if return_timeline else None

    valid_events = [
        (idx, cue_text, float(time_sec))
        for idx, (cue_text, time_sec) in enumerate(voice_events)
        if cue_text and time_sec >= 0
    ]
    if not valid_events:
        return (None, []) if return_timeline else None

    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    resolved_voice = get_voice_for_lang(lang=norm_lang, voice=voice)
    synth_kwargs = {"voice": resolved_voice, "rate": rate}
    if norm_lang != "en":
        synth_kwargs["lang"] = norm_lang
    semaphore = asyncio.Semaphore(max(1, int(max_concurrency)))

    with tempfile.TemporaryDirectory() as temp_dir:

        async def _synth_event(idx, cue_text, time_sec):
            async with semaphore:
                clip_wav = os.path.join(temp_dir, f"clip_{idx}.wav")
                res_path = await synthesize_text_to_wav(cue_text, clip_wav, **synth_kwargs)
                if res_path and os.path.exists(res_path):
                    return (res_path, time_sec)
                return None

        synthesized = await asyncio.gather(
            *(_synth_event(idx, cue_text, time_sec) for idx, cue_text, time_sec in valid_events)
        )
        cue_placements = [item for item in synthesized if item is not None]
        if not cue_placements:
            return (None, []) if return_timeline else None

        return generate_narration_audio_track_from_cues(
            cue_placements,
            total_duration,
            output_wav_path,
            min_gap_sec=min_gap_sec,
            return_timeline=return_timeline,
        )


if __name__ == "__main__":
    # Quick standalone test
    async def _test():
        script = get_game_voice_script("top_transfers", "Chelsea")
        print("Test Script:", script)
        events = [(script["intro"], 0.2), (script["guess_5"], 4.0), (script["cliffhanger"], 8.0)]
        out_path = "test_narration.wav"
        res = await generate_narration_audio_track(events, 14.0, out_path)
        if res and os.path.exists(res):
            print(
                f"✅ Narration track successfully generated: {res} ({os.path.getsize(res)} bytes)"
            )
            os.remove(res)

    asyncio.run(_test())

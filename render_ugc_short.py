#!/usr/bin/env python3
"""
Playmaker Organic UGC Short Video Generator (9:16 Vertical Video).
Renders authentic, minimalist, human-feeling Instagram Reels / TikTok shorts:
Clean bold white text with dark outline over real casual B-roll footage (freestyle skills, pitch drills).
Directly extracts Step 2 from daily Player Chain & Passport FC puzzles.
Guarantees unique, non-repeating B-roll videos across daily runs.
"""

import os
import sys
import json
import random
import argparse
import cv2
import pandas as pd
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from audio_sfx import build_audio_track
from scripts.broll_manager import select_broll_clip
from scripts.audio_manager import select_audio_track
from scripts.brand_tokens import (
    DARK_EMERALD_RGBA,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    TEXT_CRISP_RGBA,
)
from scripts.social_uploader_utils import get_operational_date
from scripts.video_copy_i18n import (
    format_ugc_nationality_caption_lead,
    format_ugc_nationality_prompt_lines,
    format_ugc_youtube_title,
    get_cta_display_url,
    get_ugc_country_flag,
    normalize_player_chain_entities,
)
from scripts.render_helpers import (
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    center_crop_and_fill,
    dispatch_short_uploads,
    draw_fitted_text,
    fit_text_to_box,
    open_rawvideo_ffmpeg_pipe,
    resolve_short_puzzle_ids,
    run_rawvideo_audio_render_pipeline,
)

WIDTH = 1080
HEIGHT = 1920
FPS = 30
DURATION_SEC = 7.0
MAX_DURATION_SEC = 12.0


def get_country_flag(country: str) -> str:
    """Returns the Unicode flag emoji for any known nationality via data/nationality_taxonomy.json."""
    return get_ugc_country_flag(country)


def get_today_puzzle_day(game_id, target_date=None):
    """Resolves the puzzle content ID for target_date (default: Asia/Jerusalem operational date) via schedule_resolver."""
    if target_date is None:
        target_date = get_operational_date()
    _, content_id = resolve_short_puzzle_ids(game_id, target_date=target_date)
    return content_id


def extract_puzzle_data(game_type, day=None, custom_seed=None, target_date=None):
    """Extracts Step 2 challenge data and a random right answer from daily CSVs."""
    if day is None:
        day = get_today_puzzle_day(game_type, target_date=target_date)

    if game_type == "player_chain":
        csv_path = os.path.join(BASE_DIR, "daily_player_chain_games.csv")
        df = pd.read_csv(csv_path)
        day_rows = df[df["game_day"] == day]
        if day_rows.empty:
            day_rows = df[df["game_day"] == 1]
            day = 1

        step_row = day_rows[day_rows["step_number"] == 2]
        if step_row.empty:
            step_row = day_rows.iloc[1:2]
        else:
            step_row = step_row.iloc[0:1]

        row = step_row.iloc[0]
        clubs = json.loads(row["active_clubs"])
        valid_players = json.loads(row["valid_players"])
        target_player = row.get("target_player", "")

        candidates = [p for p in valid_players if p != target_player]
        if not candidates:
            candidates = valid_players

        seed_player = custom_seed if custom_seed else random.choice(candidates)

        normalized = normalize_player_chain_entities(clubs)
        return {
            "mode": "player_chain",
            "entity_1": normalized["entity_1"],
            "entity_2": normalized["entity_2"],
            "is_country": normalized["is_country"],
            "flag": normalized["flag"],
            "seed_player": seed_player,
            "pool_size": len(valid_players),
            "game_day": int(day),
        }

    else:  # passport_fc
        csv_path = os.path.join(BASE_DIR, "daily_passport_fc_games.csv")
        df = pd.read_csv(csv_path)
        day_rows = df[df["game_day"] == day]
        if day_rows.empty:
            day_rows = df[df["game_day"] == 1]
            day = 1

        step_row = day_rows[day_rows["step_number"] == 2]
        if step_row.empty:
            step_row = day_rows.iloc[1:2]
        else:
            step_row = step_row.iloc[0:1]

        row = step_row.iloc[0]
        club = row["club"]
        nationality = row["nationality"]
        valid_players = json.loads(row["valid_players"])

        seed_player = custom_seed if custom_seed else random.choice(valid_players)

        return {
            "mode": "passport_fc",
            "entity_1": club,
            "entity_2": nationality,
            "is_country": True,
            "flag": get_country_flag(nationality),
            "seed_player": seed_player,
            "pool_size": int(row["pool_size"]),
            "game_day": int(day),
        }


def _norm_ugc_lang(lang: str | None = "en") -> str:
    raw = str(lang or "en").strip().replace("_", "-").lower()
    if raw == "es" or raw.startswith("es-"):
        return "es"
    if raw == "pt" or raw.startswith("pt-"):
        return "pt"
    return "en"


def build_ugc_static_overlay(data: dict, lang: str = "en") -> Image.Image:
    """Builds the 1080x1920 RGBA typography overlay for UGC shorts strictly inside safe zones."""
    norm_lang = _norm_ugc_lang(lang)

    static_overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 50))
    draw = ImageDraw.Draw(static_overlay)

    # Center all typography inside x = SAFE_LEFT..SAFE_RIGHT (48..920)
    safe_cx = (SAFE_LEFT + SAFE_RIGHT) // 2  # 484
    safe_max_w = (SAFE_RIGHT - SAFE_LEFT) - 24  # 848px inner budget for stroke + shadow clearance
    ugc_shadow = (0, 0, 0, 150)

    def _fit_and_draw(
        text: str,
        cy: float,
        *,
        max_size: int,
        min_size: int = 24,
        role: str = "ui",
        fill_color: tuple[int, ...] = TEXT_CRISP_RGBA,
        stroke_width: int = 5,
        max_lines: int = 2,
        line_spacing: int = 10,
        min_top: float | None = None,
        max_bottom: float | None = None,
    ) -> tuple[float, float, float, float]:
        fitted = fit_text_to_box(
            text,
            safe_max_w,
            max_size=max_size,
            min_size=min_size,
            max_lines=max_lines,
            line_spacing=line_spacing,
            bold=True,
            role=role,
            stroke_width=stroke_width,
            shadow_offset=stroke_width + 4,
            center_x=safe_cx,
            center_y=cy,
            enforce_right_rail=True,
        )
        half_h = fitted["height"] / 2.0
        resolved_cy = cy
        if min_top is not None:
            resolved_cy = max(resolved_cy, min_top + half_h)
        if max_bottom is not None:
            resolved_cy = min(resolved_cy, max_bottom - half_h)
        return draw_fitted_text(
            draw,
            fitted,
            (safe_cx, resolved_cy),
            fill_color=fill_color,
            stroke_width=stroke_width,
            shadow_color=ugc_shadow,
            with_outline_and_shadow=True,
        )

    # 1. TOP HEADER (strictly below SAFE_TOP = 240)
    _fit_and_draw(
        "TEST DE FÚTBOL"
        if norm_lang == "es"
        else ("TESTE DE FUTEBOL" if norm_lang == "pt" else "BALL KNOWLEDGE TEST"),
        460,
        max_size=62,
        min_size=36,
        role="headline",
        fill_color=TEXT_CRISP_RGBA,
        stroke_width=6,
        max_lines=1,
    )

    main_max_size = 50 if norm_lang in ("es", "pt") else 54
    highlight_max_size = 58 if norm_lang in ("es", "pt") else 62
    seed_max_size = 50 if norm_lang in ("es", "pt") else 54
    sub_prompt = (
        "que nadie más dirá en comentarios"
        if norm_lang == "es"
        else (
            "que ninguém mais vai dizer nos comentários"
            if norm_lang == "pt"
            else "no one else in the comments will say"
        )
    )
    seed_text = (
        f"Empiezo yo... {data['seed_player']}"
        if norm_lang == "es"
        else (
            f"Eu começo... {data['seed_player']}"
            if norm_lang == "pt"
            else f"I'll start... {data['seed_player']}"
        )
    )
    cta_top_guard = SAFE_BOTTOM - 285  # Keep seed line clear of CTA footer at SAFE_BOTTOM - 240

    # 2. MAIN PROMPT
    if data["mode"] == "player_chain" and not data.get("is_country"):
        b1 = _fit_and_draw(
            "Nombra UN jugador"
            if norm_lang == "es"
            else ("Cite UM jogador" if norm_lang == "pt" else "Name ONE player"),
            635,
            max_size=main_max_size,
            min_size=28,
            role="ui",
            stroke_width=5,
            max_lines=1,
        )
        b2 = _fit_and_draw(
            "que jugó en AMBOS"
            if norm_lang == "es"
            else ("que jogou nos DOIS" if norm_lang == "pt" else "who played for BOTH"),
            715,
            max_size=main_max_size,
            min_size=28,
            role="ui",
            stroke_width=5,
            max_lines=1,
            min_top=b1[3] + 18,
        )
        clubs_text = (
            f"{data['entity_1']} y {data['entity_2']}"
            if norm_lang == "es"
            else (
                f"{data['entity_1']} e {data['entity_2']}"
                if norm_lang == "pt"
                else f"{data['entity_1']} & {data['entity_2']}"
            )
        )
        b3 = _fit_and_draw(
            clubs_text,
            835,
            max_size=highlight_max_size,
            min_size=26,
            role="headline",
            fill_color=DARK_EMERALD_RGBA,
            stroke_width=6,
            max_lines=2,
            min_top=b2[3] + 24,
        )
        b4 = _fit_and_draw(
            sub_prompt,
            970,
            max_size=44,
            min_size=24,
            role="ui",
            stroke_width=5,
            max_lines=2,
            min_top=b3[3] + 28,
        )
        _fit_and_draw(
            seed_text,
            1140,
            max_size=seed_max_size,
            min_size=26,
            role="ui",
            stroke_width=5,
            max_lines=2,
            min_top=b4[3] + 40,
            max_bottom=cta_top_guard,
        )
    else:
        line1, line2 = format_ugc_nationality_prompt_lines(
            data["entity_1"], data["entity_2"], lang=norm_lang
        )
        b1 = _fit_and_draw(
            line1,
            650,
            max_size=main_max_size,
            min_size=26,
            role="ui",
            stroke_width=5,
            max_lines=2,
        )
        b2 = _fit_and_draw(
            line2,
            765,
            max_size=highlight_max_size,
            min_size=26,
            role="headline",
            fill_color=DARK_EMERALD_RGBA,
            stroke_width=6,
            max_lines=2,
            min_top=b1[3] + 24,
        )
        b3 = _fit_and_draw(
            sub_prompt,
            930,
            max_size=44,
            min_size=24,
            role="ui",
            stroke_width=5,
            max_lines=2,
            min_top=b2[3] + 32,
        )
        _fit_and_draw(
            seed_text,
            1110,
            max_size=seed_max_size,
            min_size=26,
            role="ui",
            stroke_width=5,
            max_lines=2,
            min_top=b3[3] + 44,
            max_bottom=cta_top_guard,
        )

    # 3. CTA FOOTER + VISIBLE PLAYMAKER.BEST LINE (strictly above caption safe zone & SAFE_BOTTOM = 1520)
    _fit_and_draw(
        "Deja el tuyo en comentarios"
        if norm_lang == "es"
        else (
            "Deixe o seu nos comentários"
            if norm_lang == "pt"
            else "Drop yours in the comments"
        ),
        SAFE_BOTTOM - 240,
        max_size=40,
        min_size=24,
        role="ui",
        fill_color=TEXT_CRISP_RGBA,
        stroke_width=4,
        max_lines=1,
    )
    _fit_and_draw(
        f"JUEGA DIARIO EN {get_cta_display_url('es', uppercase=True)}"
        if norm_lang == "es"
        else (
            f"JOGUE DIÁRIO EM {get_cta_display_url('pt', uppercase=True)}"
            if norm_lang == "pt"
            else f"PLAY DAILY AT {get_cta_display_url('en', uppercase=True)}"
        ),
        SAFE_BOTTOM - 175,
        max_size=34 if norm_lang in ("es", "pt") else 36,
        min_size=22,
        role="data",
        fill_color=DARK_EMERALD_RGBA,
        stroke_width=4,
        max_lines=1,
    )

    return static_overlay


def render_ugc_video(
    data,
    output_path,
    bg_video_path=None,
    audio_path=None,
    duration=DURATION_SEC,
    fps=FPS,
    lang="en",
):
    """Renders authentic clean white text over background video with mixed music bed and SFX."""
    norm_lang = _norm_ugc_lang(lang)

    if not bg_video_path or not os.path.exists(bg_video_path):
        raise FileNotFoundError(f"❌ Background video file not found: {bg_video_path}")

    # Select background music track if not explicitly passed
    if not audio_path:
        audio_path = select_audio_track(game_id=data.get("mode", "player_chain"))

    cap = cv2.VideoCapture(bg_video_path)
    if not cap.isOpened():
        raise OSError(f"❌ Could not open background video: {bg_video_path}")

    static_overlay = build_ugc_static_overlay(data, lang=norm_lang)

    bed_audio = audio_path if (audio_path and os.path.exists(audio_path)) else None
    effective_duration = float(duration)
    total_frames = int(round(effective_duration * fps))
    print(
        f"🎬 Rendering {total_frames} frames ({effective_duration:.2f}s, UGC Minimalist Style) -> {output_path}"
    )

    sfx_events = [
        ("whoosh", 0.05),
        ("sub_drop", effective_duration * 0.28),
        ("tick_3", effective_duration * 0.45),
        ("tick_2", effective_duration * 0.60),
        ("tick_1", effective_duration * 0.75),
    ]

    def _render_ugc_frame(frame, _frame_idx: int) -> Image.Image:
        bg_img = Image.fromarray(
            cv2.cvtColor(center_crop_and_fill(frame, WIDTH, HEIGHT), cv2.COLOR_BGR2RGB)
        )
        bg_img.paste(static_overlay, (0, 0), static_overlay)
        return bg_img

    run_rawvideo_audio_render_pipeline(
        output_path,
        fps=fps,
        total_frames=total_frames,
        duration=effective_duration,
        sfx_events=sfx_events,
        render_frame=_render_ugc_frame,
        cap=cap,
        require_capture=True,
        capture_error_message="❌ Failed to read frame from background video",
        music_bed_path=bed_audio,
        progress_interval=45,
        ffmpeg_exe=FFMPEG_EXE,
        audio_builder=build_audio_track,
        pipe_cmd_builder=build_rawvideo_pipe_cmd,
        pipe_opener=open_rawvideo_ffmpeg_pipe,
    )

    print(
        f"🎉 Successfully generated UGC video: {output_path} (Music: {os.path.basename(audio_path) if audio_path else 'None'})"
    )
    return output_path, audio_path


def generate_social_copy(data, lang="en"):
    """Generates viral Instagram/TikTok captions with clean Playmaker domain CTAs."""
    from scripts.social_config import format_platform_cta_url

    norm_lang = _norm_ugc_lang(lang)
    mode = data.get("mode") or "player_chain"
    play_url = format_platform_cta_url(
        platform="instagram",
        medium="reels",
        campaign=f"{mode}_ugc",
        game_id=mode,
        lang=norm_lang,
    )
    if norm_lang == "pt":
        if mode == "player_chain":
            if data.get("is_country"):
                flag = data.get("flag") or get_country_flag(data["entity_2"])
                lead = format_ugc_nationality_caption_lead(
                    data["entity_1"], data["entity_2"], lang="pt"
                )
                return (
                    f"{flag} {lead} "
                    f"que NINGUÉM MAIS vai dizer nos comentários.\n\n"
                    f"Eu começo... {data['seed_player']}\n\n"
                    f"Deixe o seu abaixo 👇⚽️\n\n"
                    f"Jogue o desafio completo de Cadeia de Jogadores hoje em {play_url} (link na bio)\n\n"
                    f"#futebol #quizdefutebol #triviafutebol #laliga #premierleague #seriea #championsleague #reels"
                )
            return (
                f"Cite UM jogador que jogou pelos DOIS: {data['entity_1']} e {data['entity_2']} "
                f"que NINGUÉM MAIS vai dizer nos comentários.\n\n"
                f"Eu começo... {data['seed_player']}\n\n"
                f"Deixe o seu abaixo 👇⚽️\n\n"
                f"Jogue o desafio completo de Cadeia de Jogadores hoje em {play_url} (link na bio)\n\n"
                f"#futebol #quizdefutebol #triviafutebol #laliga #premierleague #seriea #championsleague #reels"
            )
        flag = data.get("flag") or get_country_flag(data["entity_2"])
        lead = format_ugc_nationality_caption_lead(data["entity_1"], data["entity_2"], lang="pt")
        return (
            f"{flag} {lead} "
            f"que NINGUÉM MAIS vai dizer nos comentários.\n\n"
            f"Eu começo... {data['seed_player']}\n\n"
            f"Deixe o seu abaixo 👇⚽️\n\n"
            f"Jogue o desafio completo de Passaporte FC hoje em {play_url} (link na bio)\n\n"
            f"#futebol #quizdefutebol #triviafutebol #barcelona #realmadrid #championsleague #reels"
        )
    if norm_lang == "es":
        if mode == "player_chain":
            if data.get("is_country"):
                flag = data.get("flag") or get_country_flag(data["entity_2"])
                lead = format_ugc_nationality_caption_lead(
                    data["entity_1"], data["entity_2"], lang="es"
                )
                return (
                    f"{flag} {lead} "
                    f"que NADIE MÁS dirá en los comentarios.\n\n"
                    f"Empiezo yo... {data['seed_player']}\n\n"
                    f"Deja el tuyo abajo 👇⚽️\n\n"
                    f"Juega el reto completo de Cadena de Jugadores hoy en {play_url} (enlace en la bio)\n\n"
                    f"#futbol #fútbol #quizdefutbol #triviafutbol #laliga #premierleague #seriea #championsleague #reels"
                )
            return (
                f"Nombra UN jugador que jugó en AMBOS {data['entity_1']} y {data['entity_2']} "
                f"que NADIE MÁS dirá en los comentarios.\n\n"
                f"Empiezo yo... {data['seed_player']}\n\n"
                f"Deja el tuyo abajo 👇⚽️\n\n"
                f"Juega el reto completo de Cadena de Jugadores hoy en {play_url} (enlace en la bio)\n\n"
                f"#futbol #fútbol #quizdefutbol #triviafutbol #laliga #premierleague #seriea #championsleague #reels"
            )
        flag = data.get("flag") or get_country_flag(data["entity_2"])
        lead = format_ugc_nationality_caption_lead(data["entity_1"], data["entity_2"], lang="es")
        return (
            f"{flag} {lead} "
            f"que NADIE MÁS dirá en los comentarios.\n\n"
            f"Empiezo yo... {data['seed_player']}\n\n"
            f"Deja el tuyo abajo 👇⚽️\n\n"
            f"Juega el reto completo de Pasaporte FC hoy en {play_url} (enlace en la bio)\n\n"
            f"#futbol #fútbol #quizdefutbol #triviafutbol #barcelona #realmadrid #championsleague #reels"
        )

    if mode == "player_chain":
        if data.get("is_country"):
            flag = data.get("flag") or get_country_flag(data["entity_2"])
            lead = format_ugc_nationality_caption_lead(
                data["entity_1"], data["entity_2"], lang="en"
            )
            caption = (
                f"{flag} {lead} "
                f"that NO ONE ELSE in the comments will say.\n\n"
                f"I'll start... {data['seed_player']}\n\n"
                f"Drop yours below 👇⚽️\n\n"
                f"Play today's full Player Chain puzzle at {play_url} (link in bio)!\n\n"
                f"#football #soccer #ballknowledge #trivia #footballquiz #premierleague #laliga #seriea #championsleague #reels"
            )
        else:
            caption = (
                f"Name ONE player who played for BOTH {data['entity_1']} and {data['entity_2']} "
                f"that NO ONE ELSE in the comments will say.\n\n"
                f"I'll start... {data['seed_player']}\n\n"
                f"Drop yours below 👇⚽️\n\n"
                f"Play today's full Player Chain puzzle at {play_url} (link in bio)!\n\n"
                f"#football #soccer #ballknowledge #trivia #footballquiz #premierleague #laliga #seriea #championsleague #reels"
            )
    else:
        flag = data.get("flag") or get_country_flag(data["entity_2"])
        lead = format_ugc_nationality_caption_lead(data["entity_1"], data["entity_2"], lang="en")
        caption = (
            f"{flag} {lead} "
            f"that NO ONE ELSE in the comments will say.\n\n"
            f"I'll start... {data['seed_player']}\n\n"
            f"Drop yours below 👇⚽️\n\n"
            f"Play today's full Passport FC puzzle at {play_url} (link in bio)!\n\n"
            f"#football #soccer #ballknowledge #trivia #footballquiz #barcelona #realmadrid #championsleague #reels"
        )
    return caption


def main():
    parser = argparse.ArgumentParser(description="Render Organic UGC Reverse Rarity Short Video")
    parser.add_argument(
        "--game", choices=["player_chain", "passport_fc"], default="player_chain", help="Game type"
    )
    parser.add_argument(
        "--day", type=int, default=None, help="Daily puzzle day number (defaults to today)"
    )
    parser.add_argument("--seed", type=str, default=None, help="Custom seed player override")
    parser.add_argument("--bg", type=str, default=None, help="Path to raw background video clip")
    parser.add_argument(
        "--exclude-bg",
        nargs="*",
        default=None,
        help="B-roll paths to exclude (e.g. used in video 1)",
    )
    parser.add_argument("--output", type=str, default=None, help="Output MP4 file path")
    parser.add_argument(
        "--lang",
        type=str,
        default="en",
        choices=["en", "es", "pt"],
        help="Language for on-screen text and post metadata (en, es, or pt)",
    )
    parser.add_argument(
        "--upload",
        action="store_true",
        help="Automatically upload to YouTube Shorts and Instagram Reels",
    )
    args = parser.parse_args()

    data = extract_puzzle_data(args.game, day=args.day, custom_seed=args.seed)

    if args.bg and os.path.exists(args.bg):
        bg_clip = args.bg
    else:
        bg_clip = select_broll_clip(exclude_paths=args.exclude_bg, game_id=args.game)

    if not args.output:
        os.makedirs(os.path.join(BASE_DIR, "output_shorts"), exist_ok=True)
        lang_suffix = f"_{args.lang}" if args.lang in ("es", "pt") else ""
        filename = f"ugc_rarity_{args.game}_day{data['game_day']}{lang_suffix}.mp4"
        output_path = os.path.join(BASE_DIR, "output_shorts", filename)
    else:
        output_path = args.output

    print(
        f"\n--- [UGC SHORT: {args.game.upper()} (DAY {data['game_day']}, {args.lang.upper()})] ---"
    )
    print(f"Entities: {data['entity_1']} + {data['entity_2']}")
    print(f"Random Seed Player: {data['seed_player']}")
    print(f"B-Roll Background: {bg_clip}")
    print("---------------------------------------------------\n")

    render_ugc_video(data, output_path, bg_video_path=bg_clip, lang=args.lang)

    caption = generate_social_copy(data, lang=args.lang)
    print("\n📝 --- [INSTAGRAM / TIKTOK READY CAPTION] ---")
    print(caption)
    print("---------------------------------------------\n")

    if args.upload:
        is_nat = data["mode"] == "passport_fc" or bool(data.get("is_country"))
        yt_title = format_ugc_youtube_title(
            data["entity_1"],
            data["entity_2"],
            is_nationality=is_nat,
            lang=args.lang,
        )
        dispatch_short_uploads(
            output_path,
            youtube_title=yt_title,
            caption=caption,
            lang=args.lang,
            base_dir=BASE_DIR,
        )


if __name__ == "__main__":
    main()

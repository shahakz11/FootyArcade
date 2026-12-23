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
import subprocess
import cv2
import pandas as pd
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from scripts.broll_manager import select_broll_clip
from scripts.audio_manager import select_audio_track
from scripts.i18n_es import translate_nationality_es
from scripts.brand_tokens import (
    PITCH_NEON_RGBA,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    TEXT_CRISP_RGBA,
)
from scripts.schedule_resolver import resolve_game_puzzle_ids
from scripts.social_uploader_utils import get_operational_date
from scripts.render_helpers import (
    DEFAULT_CAPTION_SAFE_X,
    DEFAULT_CAPTION_SAFE_Y,
    DEFAULT_NARRATION_TAIL_PAD_SEC,
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    center_crop_and_fill,
    compute_effective_duration,
    draw_caption_overlay,
    draw_fitted_text,
    fit_text_to_box,
    get_active_caption_text,
    open_rawvideo_ffmpeg_pipe,
    prepare_narrated_audio_and_captions,
)

WIDTH = 1080
HEIGHT = 1920
FPS = 30
DURATION_SEC = 7.0
MAX_DURATION_SEC = 12.0

# Country Flag Emojis
COUNTRY_FLAGS = {
    "France": "🇫🇷",
    "Argentina": "🇦🇷",
    "Brazil": "🇧🇷",
    "Germany": "🇩🇪",
    "Spain": "🇪🇸",
    "England": "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    "Italy": "🇮🇹",
    "Netherlands": "🇳🇱",
    "Portugal": "🇵🇹",
    "Belgium": "🇧🇪",
    "Croatia": "🇭🇷",
    "Uruguay": "🇺🇾",
    "Colombia": "🇨🇴",
    "Ivory Coast": "🇨🇮",
    "Nigeria": "🇳🇬",
    "Senegal": "🇸🇳",
    "Ghana": "🇬🇭",
    "Cameroon": "🇨🇲",
    "Egypt": "🇪🇬",
    "Morocco": "🇲🇦",
    "Algeria": "🇩🇿",
    "Japan": "🇯🇵",
    "South Korea": "🇰🇷",
    "Australia": "🇦🇺",
    "United States": "🇺🇸",
    "Mexico": "🇲🇽",
    "Chile": "🇨🇱",
    "Sweden": "🇸🇪",
    "Norway": "🇳🇴",
    "Denmark": "🇩🇰",
    "Poland": "🇵🇱",
    "Austria": "🇦🇹",
    "Switzerland": "SUI",
    "Turkey": "TUR",
    "Greece": "GRE",
    "Ukraine": "UKR",
    "Serbia": "SRB",
    "Czech Republic": "CZE",
    "Scotland": "SCO",
    "Wales": "WAL",
    "Iceland": "ISL",
    "Bosnia": "BIH",
    "Paraguay": "PAR",
    "Ecuador": "ECU",
}


def get_today_puzzle_day(game_id, target_date=None):
    """Resolves the puzzle content ID for target_date (default: Asia/Jerusalem operational date) via schedule_resolver."""
    if target_date is None:
        target_date = get_operational_date()
    _, content_id = resolve_game_puzzle_ids(game_id, target_date=target_date)
    return content_id if content_id is not None else 1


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

        return {
            "mode": "player_chain",
            "entity_1": clubs[0],
            "entity_2": clubs[1] if len(clubs) > 1 else clubs[0],
            "is_country": len(clubs) > 1 and clubs[1] in COUNTRY_FLAGS,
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
            "seed_player": seed_player,
            "pool_size": int(row["pool_size"]),
            "game_day": int(day),
        }


def build_ugc_static_overlay(data: dict, lang: str = "en") -> Image.Image:
    """Builds the 1080x1920 RGBA typography overlay for UGC shorts strictly inside safe zones."""
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"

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
        "TEST DE FÚTBOL" if norm_lang == "es" else "BALL KNOWLEDGE TEST",
        460,
        max_size=62,
        min_size=36,
        role="headline",
        fill_color=TEXT_CRISP_RGBA,
        stroke_width=6,
        max_lines=1,
    )

    main_max_size = 50 if norm_lang == "es" else 54
    highlight_max_size = 58 if norm_lang == "es" else 62
    seed_max_size = 50 if norm_lang == "es" else 54
    sub_prompt = (
        "que nadie más dirá en comentarios"
        if norm_lang == "es"
        else "no one else in the comments will say"
    )
    seed_text = (
        f"Empiezo yo... {data['seed_player']}"
        if norm_lang == "es"
        else f"I'll start... {data['seed_player']}"
    )
    cta_top_guard = SAFE_BOTTOM - 285  # Keep seed line clear of CTA footer at SAFE_BOTTOM - 240

    # 2. MAIN PROMPT
    if data["mode"] == "player_chain" and not data.get("is_country"):
        b1 = _fit_and_draw(
            "Nombra UN jugador" if norm_lang == "es" else "Name ONE player",
            635,
            max_size=main_max_size,
            min_size=28,
            role="ui",
            stroke_width=5,
            max_lines=1,
        )
        b2 = _fit_and_draw(
            "que jugó en AMBOS" if norm_lang == "es" else "who played for BOTH",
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
            else f"{data['entity_1']} & {data['entity_2']}"
        )
        b3 = _fit_and_draw(
            clubs_text,
            835,
            max_size=highlight_max_size,
            min_size=26,
            role="headline",
            fill_color=PITCH_NEON_RGBA,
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
        country_label = (
            translate_nationality_es(data["entity_2"]) if norm_lang == "es" else data["entity_2"]
        )
        line1 = (
            f"Nombra UN jugador de {country_label}"
            if norm_lang == "es"
            else f"Name ONE {data['entity_2']} player"
        )
        line2 = (
            f"que jugó en {data['entity_1']}"
            if norm_lang == "es"
            else f"who played for {data['entity_1']}"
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
            fill_color=PITCH_NEON_RGBA,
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
        "Deja el tuyo en comentarios" if norm_lang == "es" else "Drop yours in the comments",
        SAFE_BOTTOM - 240,
        max_size=40,
        min_size=24,
        role="ui",
        fill_color=TEXT_CRISP_RGBA,
        stroke_width=4,
        max_lines=1,
    )
    _fit_and_draw(
        "JUEGA DIARIO EN PLAYMAKER.BEST/ES"
        if norm_lang == "es"
        else "PLAY DAILY AT PLAYMAKER.BEST",
        SAFE_BOTTOM - 175,
        max_size=34 if norm_lang == "es" else 36,
        min_size=22,
        role="data",
        fill_color=PITCH_NEON_RGBA,
        stroke_width=4,
        max_lines=1,
    )

    return static_overlay


def build_ugc_narration_cues(
    data: dict,
    duration: float = DURATION_SEC,
    lang: str = "en",
) -> list[tuple[str, float]]:
    """Builds concise bilingual narration prompt and CTA cues for player_chain and passport_fc."""
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    mode = data.get("mode", "player_chain")
    e1 = str(data.get("entity_1") or "").strip()
    e2 = str(data.get("entity_2") or "").strip()
    seed = str(data.get("seed_player") or "").strip()

    if mode == "player_chain" and not data.get("is_country"):
        if norm_lang == "es":
            prompt = f"Nombra un jugador que jugó en {e1} y {e2}."
        else:
            prompt = f"Name one player who played for both {e1} and {e2}."
    else:
        if norm_lang == "es":
            e2_es = translate_nationality_es(e2)
            prompt = f"Nombra un jugador de {e2_es} que jugó en {e1}."
        else:
            prompt = f"Name one {e2} player who played for {e1}."

    seed_cue = (
        (f"Empiezo yo: {seed}." if norm_lang == "es" else f"I'll start: {seed}.") if seed else ""
    )
    cta_cue = (
        "¡Deja el tuyo en comentarios!" if norm_lang == "es" else "Drop yours in the comments!"
    )

    cues: list[tuple[str, float]] = [(prompt, 0.15)]
    if seed_cue:
        cues.append((seed_cue, max(2.4, float(duration) * 0.42)))
    cues.append((cta_cue, max(4.2, float(duration) * 0.70)))
    return cues


def render_ugc_video(
    data,
    output_path,
    bg_video_path=None,
    audio_path=None,
    duration=DURATION_SEC,
    fps=FPS,
    lang="en",
):
    """Renders authentic clean white text over background video with bilingual voiceover, captions, and ducked music."""
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"

    if not bg_video_path or not os.path.exists(bg_video_path):
        raise FileNotFoundError(f"❌ Background video file not found: {bg_video_path}")

    # Select background music track if not explicitly passed
    if not audio_path:
        audio_path = select_audio_track(game_id=data.get("mode", "player_chain"))

    cap = cv2.VideoCapture(bg_video_path)
    if not cap.isOpened():
        raise OSError(f"❌ Could not open background video: {bg_video_path}")

    out_dir = os.path.dirname(os.path.abspath(output_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    static_overlay = build_ugc_static_overlay(data, lang=norm_lang)

    bed_audio = audio_path if (audio_path and os.path.exists(audio_path)) else None
    narration_cues = build_ugc_narration_cues(data, duration=duration, lang=norm_lang)

    caption_cache: dict = {}
    try:
        with prepare_narrated_audio_and_captions(
            narration_cues,
            duration,
            bed_audio_path=bed_audio,
            lang=norm_lang,
            rate="+18%",
            bed_volume=0.22,
            loop_bed=True,
            tail_pad_sec=DEFAULT_NARRATION_TAIL_PAD_SEC,
            max_duration=MAX_DURATION_SEC,
            ffmpeg_exe=FFMPEG_EXE,
        ) as (resolved_audio, caption_schedule):
            effective_duration = compute_effective_duration(
                duration,
                caption_schedule,
                tail_pad_sec=DEFAULT_NARRATION_TAIL_PAD_SEC,
                max_duration=MAX_DURATION_SEC,
            )
            total_frames = int(round(effective_duration * fps))
            print(
                f"🎬 Rendering {total_frames} frames ({effective_duration:.2f}s, UGC Minimalist Style) -> {output_path}"
            )
            loop_audio = bool(resolved_audio and resolved_audio == bed_audio)
            cmd = build_rawvideo_pipe_cmd(
                output_path,
                width=WIDTH,
                height=HEIGHT,
                fps=fps,
                audio_input=resolved_audio,
                loop_audio=loop_audio,
                faststart=True,
                ffmpeg_exe=FFMPEG_EXE,
            )
            with open_rawvideo_ffmpeg_pipe(cmd) as pipe_stdin:
                for frame_idx in range(total_frames):
                    if frame_idx % 45 == 0:
                        print(
                            f"  Frame {frame_idx}/{total_frames} ({frame_idx / total_frames * 100:.1f}%)"
                        )

                    ret, frame = cap.read()
                    if not ret:
                        cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                        ret, frame = cap.read()

                    if not ret:
                        raise OSError("❌ Failed to read frame from background video")

                    # Smart center-crop to 1080x1920
                    cropped_bgr = center_crop_and_fill(frame, WIDTH, HEIGHT)
                    frame_rgb = cv2.cvtColor(cropped_bgr, cv2.COLOR_BGR2RGB)
                    bg_img = Image.fromarray(frame_rgb)
                    bg_img.paste(static_overlay, (0, 0), static_overlay)

                    active_caption = get_active_caption_text(
                        caption_schedule, frame_idx / float(fps)
                    )
                    if active_caption:
                        bg_img = draw_caption_overlay(
                            bg_img,
                            active_caption,
                            cache=caption_cache,
                            safe_x=DEFAULT_CAPTION_SAFE_X,
                            safe_y=DEFAULT_CAPTION_SAFE_Y,
                            font_size=34,
                            min_font_size=22,
                            max_lines=2,
                            padding_x=24,
                            padding_y=10,
                            line_spacing=6,
                        ).convert("RGB")

                    pipe_stdin.write(bg_img.tobytes())
    finally:
        cap.release()

    print(
        f"🎉 Successfully generated UGC video: {output_path} (Music: {os.path.basename(audio_path) if audio_path else 'None'})"
    )
    return output_path, audio_path


def generate_social_copy(data, lang="en"):
    """Generates viral Instagram/TikTok captions with UTM-tagged Playmaker URLs."""
    from scripts.social_config import build_utm_url

    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    mode = data.get("mode") or "player_chain"
    play_url = build_utm_url(
        source="instagram",
        medium="reels",
        campaign=f"{mode}_ugc",
        game_id=mode,
        lang=norm_lang,
        content="es" if norm_lang == "es" else None,
    )
    if norm_lang == "es":
        if mode == "player_chain":
            if data.get("is_country"):
                country_es = translate_nationality_es(data["entity_2"])
                return (
                    f"Nombra UN jugador de {country_es} que jugó en {data['entity_1']} "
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
        country_es = translate_nationality_es(data["entity_2"])
        return (
            f"Nombra UN jugador de {country_es} que jugó en {data['entity_1']} "
            f"que NADIE MÁS dirá en los comentarios.\n\n"
            f"Empiezo yo... {data['seed_player']}\n\n"
            f"Deja el tuyo abajo 👇⚽️\n\n"
            f"Juega el reto completo de Pasaporte FC hoy en {play_url} (enlace en la bio)\n\n"
            f"#futbol #fútbol #quizdefutbol #triviafutbol #barcelona #realmadrid #championsleague #reels"
        )

    if mode == "player_chain":
        if data.get("is_country"):
            caption = (
                f"Name ONE {data['entity_2']} player to play for {data['entity_1']} "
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
        caption = (
            f"Name ONE {data['entity_2']} player to play for {data['entity_1']} "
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
        choices=["en", "es"],
        help="Language for on-screen text and captions (en or es)",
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
        lang_suffix = "_es" if args.lang == "es" else ""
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
        print("🚀 Auto-upload enabled: Publishing to YouTube Shorts & Instagram Reels...")

        if args.lang == "es":
            if data["mode"] == "passport_fc" or data.get("is_country"):
                country_es = translate_nationality_es(data["entity_2"])
                yt_title = f"Nombra UN jugador de {country_es} en {data['entity_1']} (Nadie más lo dirá) ⚽️ #Shorts"
            else:
                yt_title = f"Nombra UN jugador de {data['entity_1']} y {data['entity_2']} (Nadie más lo dirá) ⚽️ #Shorts"
        else:
            if data["mode"] == "passport_fc" or data.get("is_country"):
                yt_title = f"Name ONE {data['entity_2']} player for {data['entity_1']} (No one else will say) ⚽️ #Shorts"
            else:
                yt_title = f"Name ONE player for {data['entity_1']} & {data['entity_2']} (No one else will say) ⚽️ #Shorts"

        cmd_yt = [
            sys.executable,
            os.path.join(BASE_DIR, "scripts", "youtube_uploader.py"),
            "--file",
            output_path,
            "--title",
            yt_title,
            "--privacy",
            "public",
            "--lang",
            args.lang,
        ]
        try:
            subprocess.run(cmd_yt, check=True)
        except Exception as e:
            print(f"⚠️ YouTube upload error: {e}")

        cmd_ig = [
            sys.executable,
            os.path.join(BASE_DIR, "scripts", "instagram_uploader.py"),
            "--file",
            output_path,
            "--caption",
            caption,
        ]
        try:
            subprocess.run(cmd_ig, check=True)
        except Exception as e:
            print(f"⚠️ Instagram upload error: {e}")


if __name__ == "__main__":
    main()

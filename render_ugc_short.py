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
import datetime
import subprocess
import cv2
import pandas as pd
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from scripts.broll_manager import select_broll_clip
from scripts.audio_manager import select_audio_track
from scripts.brand_tokens import (
    PITCH_NEON_RGBA,
    SAFE_BOTTOM,
    SAFE_RIGHT,
    TEXT_CRISP_RGBA,
)
from scripts.schedule_resolver import resolve_game_puzzle_ids
from scripts.render_helpers import (
    DEFAULT_CAPTION_SAFE_X,
    DEFAULT_CAPTION_SAFE_Y,
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    center_crop_and_fill,
    draw_caption_overlay,
    draw_text_with_outline_and_shadow,
    get_active_caption_text,
    get_font,
    open_rawvideo_ffmpeg_pipe,
    prepare_narrated_audio_and_captions,
)

WIDTH = 1080
HEIGHT = 1920
FPS = 30
DURATION_SEC = 7.0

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
    """Resolves the puzzle content ID for target_date (default: today UTC) via schedule_resolver."""
    if target_date is None:
        target_date = datetime.datetime.now(datetime.UTC).date()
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
    font_header = get_font(62, bold=True, role="headline")
    font_main = get_font(50 if norm_lang == "es" else 54, bold=True, role="ui")
    font_highlight = get_font(58 if norm_lang == "es" else 62, bold=True, role="headline")
    font_seed = get_font(50 if norm_lang == "es" else 54, bold=True, role="ui")
    font_cta = get_font(40, bold=True, role="ui")
    font_url = get_font(34 if norm_lang == "es" else 36, bold=True, role="data")

    static_overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 50))
    draw = ImageDraw.Draw(static_overlay)

    # Center text inside x <= SAFE_RIGHT (920) for rows y >= 900
    text_cx = WIDTH // 2
    lower_cx = (60 + SAFE_RIGHT) // 2  # 490

    # 1. TOP HEADER (strictly below SAFE_TOP = 240)
    ugc_shadow = (0, 0, 0, 150)
    draw_text_with_outline_and_shadow(
        draw,
        (text_cx, 460),
        "TEST DE FÚTBOL" if norm_lang == "es" else "BALL KNOWLEDGE TEST",
        font_header,
        fill_color=TEXT_CRISP_RGBA,
        stroke_width=6,
        shadow_color=ugc_shadow,
    )

    # 2. MAIN PROMPT
    if data["mode"] == "player_chain":
        if data.get("is_country"):
            line1 = (
                f"Nombra UN jugador de {data['entity_2']}"
                if norm_lang == "es"
                else f"Name ONE {data['entity_2']} player"
            )
            line2 = (
                f"que jugó en {data['entity_1']}"
                if norm_lang == "es"
                else f"who played for {data['entity_1']}"
            )
            draw_text_with_outline_and_shadow(
                draw,
                (text_cx, 660),
                line1,
                font_main,
                fill_color=TEXT_CRISP_RGBA,
                stroke_width=5,
                shadow_color=ugc_shadow,
            )
            draw_text_with_outline_and_shadow(
                draw,
                (text_cx, 750),
                line2,
                font_highlight,
                fill_color=PITCH_NEON_RGBA,
                stroke_width=6,
                shadow_color=ugc_shadow,
            )
        else:
            draw_text_with_outline_and_shadow(
                draw,
                (text_cx, 650),
                "Nombra UN jugador" if norm_lang == "es" else "Name ONE player",
                font_main,
                fill_color=TEXT_CRISP_RGBA,
                stroke_width=5,
                shadow_color=ugc_shadow,
            )
            draw_text_with_outline_and_shadow(
                draw,
                (text_cx, 735),
                "que jugó en AMBOS" if norm_lang == "es" else "who played for BOTH",
                font_main,
                fill_color=TEXT_CRISP_RGBA,
                stroke_width=5,
                shadow_color=ugc_shadow,
            )
            clubs_text = (
                f"{data['entity_1']} y {data['entity_2']}"
                if norm_lang == "es"
                else f"{data['entity_1']} & {data['entity_2']}"
            )
            draw_text_with_outline_and_shadow(
                draw,
                (text_cx, 835),
                clubs_text,
                font_highlight,
                fill_color=PITCH_NEON_RGBA,
                stroke_width=6,
                shadow_color=ugc_shadow,
            )

        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 955),
            "que nadie más dirá en comentarios"
            if norm_lang == "es"
            else "no one else in the comments will say",
            get_font(44, bold=True, role="ui"),
            fill_color=TEXT_CRISP_RGBA,
            stroke_width=5,
            shadow_color=ugc_shadow,
        )

        seed_text = (
            f"Empiezo yo... {data['seed_player']}"
            if norm_lang == "es"
            else f"I'll start... {data['seed_player']}"
        )
        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 1140),
            seed_text,
            font_seed,
            fill_color=TEXT_CRISP_RGBA,
            stroke_width=5,
            shadow_color=ugc_shadow,
        )
    else:
        draw_text_with_outline_and_shadow(
            draw,
            (text_cx, 660),
            f"Nombra UN jugador de {data['entity_2']}"
            if norm_lang == "es"
            else f"Name ONE {data['entity_2']} player",
            font_main,
            fill_color=TEXT_CRISP_RGBA,
            stroke_width=5,
            shadow_color=ugc_shadow,
        )
        draw_text_with_outline_and_shadow(
            draw,
            (text_cx, 750),
            f"que jugó en {data['entity_1']}"
            if norm_lang == "es"
            else f"who played for {data['entity_1']}",
            font_highlight,
            fill_color=PITCH_NEON_RGBA,
            stroke_width=6,
            shadow_color=ugc_shadow,
        )
        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 915),
            "que nadie más dirá en comentarios"
            if norm_lang == "es"
            else "no one else in the comments will say",
            get_font(44, bold=True, role="ui"),
            fill_color=TEXT_CRISP_RGBA,
            stroke_width=5,
            shadow_color=ugc_shadow,
        )

        seed_text = (
            f"Empiezo yo... {data['seed_player']}"
            if norm_lang == "es"
            else f"I'll start... {data['seed_player']}"
        )
        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 1100),
            seed_text,
            font_seed,
            fill_color=TEXT_CRISP_RGBA,
            stroke_width=5,
            shadow_color=ugc_shadow,
        )

    # 3. CTA FOOTER + VISIBLE PLAYMAKER.BEST LINE (strictly above caption safe zone & SAFE_BOTTOM = 1520)
    draw_text_with_outline_and_shadow(
        draw,
        (lower_cx, SAFE_BOTTOM - 240),
        "Deja el tuyo en comentarios" if norm_lang == "es" else "Drop yours in the comments",
        font_cta,
        fill_color=TEXT_CRISP_RGBA,
        stroke_width=4,
        shadow_color=ugc_shadow,
    )
    draw_text_with_outline_and_shadow(
        draw,
        (lower_cx, SAFE_BOTTOM - 175),
        "JUEGA DIARIO EN PLAYMAKER.BEST/ES"
        if norm_lang == "es"
        else "PLAY DAILY AT PLAYMAKER.BEST",
        font_url,
        fill_color=PITCH_NEON_RGBA,
        stroke_width=4,
        shadow_color=ugc_shadow,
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
            prompt = f"Nombra un jugador de {e2} que jugó en {e1}."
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
    total_frames = int(duration * fps)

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

    print(f"🎬 Rendering {total_frames} frames (UGC Minimalist Style) -> {output_path}")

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
            ffmpeg_exe=FFMPEG_EXE,
        ) as (resolved_audio, caption_schedule):
            cmd = build_rawvideo_pipe_cmd(
                output_path,
                width=WIDTH,
                height=HEIGHT,
                fps=fps,
                audio_input=resolved_audio,
                loop_audio=True,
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
                return (
                    f"Nombra UN jugador de {data['entity_2']} que jugó en {data['entity_1']} "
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
        return (
            f"Nombra UN jugador de {data['entity_2']} que jugó en {data['entity_1']} "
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
                yt_title = f"Nombra UN jugador de {data['entity_2']} en {data['entity_1']} (Nadie más lo dirá) ⚽️ #Shorts"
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

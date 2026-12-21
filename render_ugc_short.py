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
from scripts.render_helpers import (
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    center_crop_and_fill,
    draw_text_with_outline_and_shadow,
    get_font,
    open_rawvideo_ffmpeg_pipe,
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


def get_today_puzzle_day(game_id):
    """Calculates today's puzzle number based on games.json configuration."""
    games_json_path = os.path.join(BASE_DIR, "games.json")
    if os.path.exists(games_json_path):
        with open(games_json_path, "r", encoding="utf-8") as f:
            games = json.load(f)
        for g in games:
            if g["id"] == game_id:
                launch_str = g.get("launchDate", "2026-07-10")
                launch_d = datetime.datetime.strptime(launch_str, "%Y-%m-%d").date()
                cycle_days = int(g.get("cycleDays") or 180)
                today = datetime.date.today()
                diff = (today - launch_d).days
                return (diff % cycle_days) + 1 if diff >= 0 else 1
    return 1


def extract_puzzle_data(game_type, day=None, custom_seed=None):
    """Extracts Step 2 challenge data and a random right answer from daily CSVs."""
    if day is None:
        day = get_today_puzzle_day(game_type)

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


def render_ugc_video(
    data,
    output_path,
    bg_video_path=None,
    audio_path=None,
    duration=DURATION_SEC,
    fps=FPS,
    lang="en",
):
    """Renders authentic clean white text over background video with rotating background music."""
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

    font_header = get_font(60, bold=True)
    font_main = get_font(54 if norm_lang == "es" else 58, bold=True)
    font_highlight = get_font(60 if norm_lang == "es" else 64, bold=True)
    font_seed = get_font(54 if norm_lang == "es" else 58, bold=True)
    font_cta = get_font(42, bold=True)

    # Pre-render static 20% dark overlay and outlined typography once outside the frame loop
    static_overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 50))
    draw = ImageDraw.Draw(static_overlay)

    # 1. TOP HEADER
    ugc_shadow = (0, 0, 0, 150)
    draw_text_with_outline_and_shadow(
        draw,
        (WIDTH // 2, 480),
        "TEST DE FÚTBOL" if norm_lang == "es" else "BALL KNOWLEDGE TEST",
        font_header,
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
                (WIDTH // 2, 680),
                line1,
                font_main,
                stroke_width=5,
                shadow_color=ugc_shadow,
            )
            draw_text_with_outline_and_shadow(
                draw,
                (WIDTH // 2, 770),
                line2,
                font_highlight,
                stroke_width=6,
                shadow_color=ugc_shadow,
            )
        else:
            draw_text_with_outline_and_shadow(
                draw,
                (WIDTH // 2, 680),
                "Nombra UN jugador" if norm_lang == "es" else "Name ONE player",
                font_main,
                stroke_width=5,
                shadow_color=ugc_shadow,
            )
            draw_text_with_outline_and_shadow(
                draw,
                (WIDTH // 2, 765),
                "que jugó en AMBOS" if norm_lang == "es" else "who played for BOTH",
                font_main,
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
                (WIDTH // 2, 865),
                clubs_text,
                font_highlight,
                stroke_width=6,
                shadow_color=ugc_shadow,
            )

        draw_text_with_outline_and_shadow(
            draw,
            (WIDTH // 2, 970),
            "que nadie más dirá en comentarios"
            if norm_lang == "es"
            else "no one else in the comments will say",
            font_main,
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
            (WIDTH // 2, 1180),
            seed_text,
            font_seed,
            stroke_width=5,
            shadow_color=ugc_shadow,
        )
    else:
        draw_text_with_outline_and_shadow(
            draw,
            (WIDTH // 2, 680),
            f"Nombra UN jugador de {data['entity_2']}"
            if norm_lang == "es"
            else f"Name ONE {data['entity_2']} player",
            font_main,
            stroke_width=5,
            shadow_color=ugc_shadow,
        )
        draw_text_with_outline_and_shadow(
            draw,
            (WIDTH // 2, 770),
            f"que jugó en {data['entity_1']}"
            if norm_lang == "es"
            else f"who played for {data['entity_1']}",
            font_highlight,
            stroke_width=6,
            shadow_color=ugc_shadow,
        )
        draw_text_with_outline_and_shadow(
            draw,
            (WIDTH // 2, 875),
            "que nadie más dirá en comentarios"
            if norm_lang == "es"
            else "no one else in the comments will say",
            font_main,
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
            (WIDTH // 2, 1120),
            seed_text,
            font_seed,
            stroke_width=5,
            shadow_color=ugc_shadow,
        )

    # 3. SUBTLE CTA FOOTER
    draw_text_with_outline_and_shadow(
        draw,
        (WIDTH // 2, HEIGHT - 240),
        "Deja el tuyo en comentarios" if norm_lang == "es" else "Drop yours in the comments",
        font_cta,
        stroke_width=4,
        shadow_color=ugc_shadow,
    )

    resolved_audio = audio_path if (audio_path and os.path.exists(audio_path)) else None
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

    print(f"🎬 Rendering {total_frames} frames (UGC Minimalist Style) -> {output_path}")

    try:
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

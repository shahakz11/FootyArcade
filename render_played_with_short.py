#!/usr/bin/env python3
"""
Playmaker "Played With" Vertical Video Generator (9:16 Vertical Short).
Renders high-retention vertical videos (1080x1920 @ 30fps) for the "Played With" daily football puzzle.

Key Features:
- Strict n-2 date selection logic protecting active gameplay
- 5-tier static clue ladder with difficulty-coded colors (#E53935 to #43A047)
- Adaptive typography scaling (44px down to 34px) so long names fit within 840px safe zone
- Progressive highlight animation culminating in prominent "WHO AM I?" terminal hook card
- Looped background audio muxing (-stream_loop -1 -shortest) with OpenCV + Pillow + imageio_ffmpeg
- Viral social copy and YouTube title generation (< 95 chars)
"""

import os
import sys
import math
import argparse
import datetime
from typing import Any

import numpy as np
import cv2
import pandas as pd
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from audio_sfx import build_audio_track
from scripts.broll_manager import select_broll_clip
from scripts.audio_manager import select_audio_track
from scripts.brand_tokens import (
    SLATE_CARD_RGB,
    MUTED_SLATE_RGB,
    DEEP_SLATE_RGB,
    DARK_EMERALD_RGB,
    SAFE_BOTTOM,
    SAFE_TOP,
    TEXT_CRISP_RGB,
    rgba,
)
from scripts.video_copy_i18n import extract_player_surname
from scripts.render_helpers import (
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    center_crop_and_fill,
    center_crop_and_fill_pil,
    dispatch_short_uploads,
    draw_text_with_outline_and_shadow,
    get_dim_overlay,
    get_font,
    get_n_minus_2_date,
    open_rawvideo_ffmpeg_pipe,
    resolve_short_puzzle_ids,
    run_rawvideo_audio_render_pipeline,
)

WIDTH = 1080
HEIGHT = 1920
FPS = 30
DURATION_SEC = 7.5
MAX_DURATION_SEC = 14.0
MAX_SAFE_WIDTH = 840

# Clue card horizontal geometry and inner text bounds
CARD_X1 = 60
CARD_WIDTH = MAX_SAFE_WIDTH
CARD_X2 = CARD_X1 + CARD_WIDTH  # 900 <= SAFE_RIGHT (920)
CARD_ACCENT_BAR_OFFSET = 10
CARD_ACCENT_BAR_WIDTH = 10
CARD_ACCENT_BAR_X1 = CARD_X1 + CARD_ACCENT_BAR_OFFSET  # 70
CARD_ACCENT_BAR_X2 = CARD_ACCENT_BAR_X1 + CARD_ACCENT_BAR_WIDTH  # 80
CARD_INNER_PADDING_X = 24
CLUE_SHADOW_OFFSET = 6
CARD_TEXT_LEFT = CARD_ACCENT_BAR_X2 + CARD_INNER_PADDING_X  # 104
CARD_TEXT_RIGHT = CARD_X2 - CARD_INNER_PADDING_X  # 876
CARD_TEXT_CENTER_X = (CARD_TEXT_LEFT + CARD_TEXT_RIGHT) // 2  # 490
CARD_TEXT_MAX_WIDTH = (CARD_TEXT_RIGHT - CARD_TEXT_LEFT) - CLUE_SHADOW_OFFSET  # 766

CSV_PATH = os.path.join(BASE_DIR, "daily_played_with_games.csv")

# 5-Tier Difficulty Color Palette:
# Step 1 (Hardest, 20th most frequent): Crimson #E53935
# Step 2 (10th most frequent): Dark Orange #FB8C00
# Step 3 (5th most frequent): Amber #FDD835
# Step 4 (2nd most frequent): Light Green #7CB342
# Step 5 (Easiest, Most frequent): Vibrant Green #43A047
DIFFICULTY_COLORS = {
    1: (229, 57, 53),  # Crimson #E53935
    2: (251, 140, 0),  # Orange #FB8C00
    3: (253, 216, 53),  # Amber #FDD835
    4: (124, 179, 66),  # Light Green #7CB342
    5: (67, 160, 71),  # Vibrant Green #43A047
}


def get_puzzle_ids_for_date(date_obj: datetime.date) -> tuple[int, int]:
    """
    Maps calendar date to `(chrono_pnum, content_id)` via schedule_resolver
    using games.json launchDate/cycleDays and data/puzzle_schedule_ledger.json.
    Falls back to `(1, 1)` for dates preceding launchDate.
    """
    return resolve_short_puzzle_ids("played_with", target_date=date_obj, default_cycle_days=365)


def get_puzzle_day_for_date(date_obj: datetime.date) -> int:
    """
    Maps calendar date to puzzle content ID (1 to 365) via schedule_resolver
    using games.json launchDate/cycleDays and data/puzzle_schedule_ledger.json.
    Falls back to 1 for dates preceding launchDate.
    """
    _, content_id = get_puzzle_ids_for_date(date_obj)
    return content_id


def load_played_with_puzzle(day: int | None = None, date_str: str | None = None) -> dict[str, Any]:
    """
    Loads 5-tier Played With puzzle from daily_played_with_games.csv.
    Raises ValueError on invalid day (< 1 or > 365) or malformed date_str.
    """
    if day is not None:
        try:
            day_int = int(day)
        except (ValueError, TypeError):
            raise ValueError(f"Day must be an integer, got {day}")
        if day_int < 1 or day_int > 365:
            raise ValueError(f"Day {day_int} is out of bounds (1..365)")
        chrono_pnum = day_int
        puzzle_day = day_int
    elif date_str is not None:
        try:
            if isinstance(date_str, datetime.date):
                dt = date_str
            else:
                dt = datetime.date.fromisoformat(date_str)
        except Exception as e:
            raise ValueError(f"Invalid date format '{date_str}', expected YYYY-MM-DD: {e}")
        chrono_pnum, puzzle_day = get_puzzle_ids_for_date(dt)
    else:
        target_date = get_n_minus_2_date()
        chrono_pnum, puzzle_day = get_puzzle_ids_for_date(target_date)

    if not os.path.exists(CSV_PATH):
        raise FileNotFoundError(f"Puzzle CSV not found at {CSV_PATH}")

    df = pd.read_csv(CSV_PATH)
    day_rows = df[df["game_day"] == puzzle_day]
    if day_rows.empty:
        raise ValueError(f"No puzzle data found for day {puzzle_day}")

    day_rows = day_rows.sort_values("step_number")
    first_row = day_rows.iloc[0]

    steps = []
    for _, r in day_rows.iterrows():
        steps.append(
            {
                "step_number": int(r["step_number"]),
                "teammate_name": str(r["teammate_name"]),
                "teammate_id": int(r["teammate_id"]) if pd.notna(r.get("teammate_id")) else 0,
                "teammate_nationality": str(r["teammate_nationality"])
                if pd.notna(r.get("teammate_nationality"))
                else "",
                "teammate_position": str(r["teammate_position"])
                if pd.notna(r.get("teammate_position"))
                else "",
                "appearances_together": int(r["appearances_together"]),
                "clue_tier": str(r["clue_tier"]),
                "shared_clubs": str(r.get("shared_clubs", "[]")),
            }
        )

    return {
        "game_day": int(puzzle_day),
        "content_id": int(puzzle_day),
        "chrono_pnum": int(chrono_pnum),
        "puzzle_num": int(chrono_pnum),
        "mystery_player": str(first_row["mystery_player"]),
        "mystery_position": str(first_row["mystery_position"]),
        "mystery_nationality": str(first_row["mystery_nationality"]),
        "mystery_id": int(first_row.get("mystery_id", 0))
        if pd.notna(first_row.get("mystery_id"))
        else 0,
        "mystery_peak_value": int(first_row.get("mystery_peak_value", 0))
        if pd.notna(first_row.get("mystery_peak_value"))
        else 0,
        "steps": steps,
    }


# Backwards compatibility alias
extract_puzzle_data = load_played_with_puzzle


def _norm_lang(lang: str | None) -> str:
    raw = (lang or "en").strip().lower().replace("_", "-")
    if raw == "es" or raw.startswith("es-"):
        return "es"
    if raw == "pt" or raw.startswith("pt-"):
        return "pt"
    return "en"


def calculate_adaptive_font_size(
    clues: list,
    max_width: int = CARD_TEXT_MAX_WIDTH,
    base_size: int = 44,
    min_size: int = 24,
    stroke_width: int = 5,
    lang: str = "en",
    shadow_offset: int = CLUE_SHADOW_OFFSET,
) -> int:
    """
    Finds the optimal uniform font size across all clues so all text lines
    fit comfortably within max_width (default CARD_TEXT_MAX_WIDTH = 766px)
    without clipping or overlapping the left accent bar, accounting for
    stroke outline width and drop shadow clearance.
    Steps down from base_size to min_size.
    """
    if not clues:
        return base_size

    norm_lang = _norm_lang(lang)
    effective_min = min_size
    shadow_clearance = max(0, int(shadow_offset))
    for size in range(base_size, effective_min - 1, -1):
        font = get_font(size, bold=True, role="ui")
        fits_all = True
        for clue in clues:
            if isinstance(clue, dict):
                apps = clue.get("appearances_together", "")
                name = clue.get("teammate_name", "")
                if norm_lang == "es":
                    text = f"Jugué {apps} partidos con {name}"
                elif norm_lang == "pt":
                    text = f"Joguei {apps} jogos com {name}"
                else:
                    text = f"I played {apps} games with {name}"
            elif isinstance(clue, str):
                text = clue
            else:
                text = str(clue)
            try:
                bbox = font.getbbox(text, stroke_width=stroke_width)
                w = bbox[2] - bbox[0]
            except TypeError:
                bbox = font.getbbox(text)
                w = (bbox[2] - bbox[0]) + stroke_width * 2
            if (w + shadow_clearance) > max_width:
                fits_all = False
                break
        if fits_all:
            return size
    return effective_min


class SocialCopy(dict):
    """
    Dict subclass providing backward-compatible string access:
    str(copy) and "WHO AM I?" in copy work as if copy were a caption string,
    while copy["caption"], copy["youtube_title"], copy["hashtags"] work as a dict.
    """

    def __contains__(self, item):
        if super().__contains__(item):
            return True
        return item in self.get("caption", "")

    def __str__(self):
        return self.get("caption", "")


def generate_youtube_title(puzzle_data: dict, lang: str = "en") -> str:
    """Generates engaging YouTube Shorts title strictly < 95 characters."""
    norm_lang = _norm_lang(lang)
    day = puzzle_data.get("chrono_pnum") or puzzle_data.get("game_day") or puzzle_data.get("day")
    steps = puzzle_data.get("steps", [])

    if norm_lang == "pt":
        day_prefix = f"QUEM SOU EU? #{day} | " if day else "QUEM SOU EU? | "
        if len(steps) >= 5:
            s4 = extract_player_surname(steps[3]["teammate_name"])
            s5 = extract_player_surname(steps[4]["teammate_name"])
            title = f"{day_prefix}Joguei com {s4} e {s5}... Me adivinha? ⚽️ #Shorts"
        else:
            title = (
                f"QUEM SOU EU? #{day} ⚽️ Adivinhe o jogador com 5 companheiros! #Shorts"
                if day
                else "QUEM SOU EU? ⚽️ Adivinhe o jogador com 5 companheiros! #Shorts"
            )
        if len(title) >= 95:
            title = (
                f"QUEM SOU EU? #{day} ⚽️ Adivinhe o jogador com 5 companheiros! #Shorts"
                if day
                else "QUEM SOU EU? ⚽️ Adivinhe o jogador com 5 companheiros! #Shorts"
            )
        if len(title) >= 95:
            title = f"QUEM SOU EU? #{day} ⚽️ #Shorts" if day else "QUEM SOU EU? ⚽️ #Shorts"
        return title

    if norm_lang == "es":
        day_prefix = f"¿QUIÉN SOY? #{day} | " if day else "¿QUIÉN SOY? | "
        if len(steps) >= 5:
            s4 = extract_player_surname(steps[3]["teammate_name"])
            s5 = extract_player_surname(steps[4]["teammate_name"])
            title = f"{day_prefix}Jugué con {s4} y {s5}... ¿Me adivinas? ⚽️ #Shorts"
        else:
            title = (
                f"¿QUIÉN SOY? #{day} ⚽️ ¡Adivina al futbolista con 5 compañeros! #Shorts"
                if day
                else "¿QUIÉN SOY? ⚽️ ¡Adivina al futbolista con 5 compañeros! #Shorts"
            )
        if len(title) >= 95:
            title = (
                f"¿QUIÉN SOY? #{day} ⚽️ ¡Adivina al futbolista con 5 compañeros! #Shorts"
                if day
                else "¿QUIÉN SOY? ⚽️ ¡Adivina al futbolista con 5 compañeros! #Shorts"
            )
        if len(title) >= 95:
            title = f"¿QUIÉN SOY? #{day} ⚽️ #Shorts" if day else "¿QUIÉN SOY? ⚽️ #Shorts"
        return title

    day_prefix = f"WHO AM I? #{day} | " if day else "WHO AM I? | "
    if len(steps) >= 5:
        s4 = extract_player_surname(steps[3]["teammate_name"])
        s5 = extract_player_surname(steps[4]["teammate_name"])
        title = f"{day_prefix}I played with {s4} & {s5}... Can you guess me? ⚽️ #Shorts"
    else:
        title = (
            f"WHO AM I? #{day} ⚽️ Guess this footballer from 5 teammates! #Shorts"
            if day
            else "WHO AM I? ⚽️ Guess this footballer from 5 teammates! #Shorts"
        )

    if len(title) >= 95:
        title = (
            f"WHO AM I? #{day} ⚽️ Guess this footballer from 5 teammates! #Shorts"
            if day
            else "WHO AM I? ⚽️ Guess this footballer from 5 teammates! #Shorts"
        )

    if len(title) >= 95:
        title = f"WHO AM I? #{day} ⚽️ #Shorts" if day else "WHO AM I? ⚽️ #Shorts"
    return title


def generate_social_copy(puzzle_data: dict, lang: str = "en") -> SocialCopy:
    """
    Generates high-converting platform social copy, YouTube Shorts title,
    comment CTA, and playmaker.best promo.
    """
    norm_lang = _norm_lang(lang)
    day = puzzle_data.get("chrono_pnum") or puzzle_data.get("game_day") or puzzle_data.get("day")
    steps = puzzle_data.get("steps", [])

    from scripts.social_config import format_platform_cta_url, get_active_mode_count

    mode_count = get_active_mode_count()
    play_url = format_platform_cta_url(
        platform="instagram",
        medium="reels",
        campaign="played_with_daily",
        game_id="played_with",
        lang=norm_lang,
    )

    if norm_lang == "pt":
        clue_bullets = "\n".join(
            [
                f"• Joguei {s['appearances_together']} jogos com {s['teammate_name']}"
                for s in steps
            ]
        )
        header = f"QUEM SOU EU? #{day} ⚽️🤔" if day else "QUEM SOU EU? ⚽️🤔"
        day_tag = f"#jogoucom_{day}" if day else "#jogoucom"
        hashtags = [
            day_tag,
            "#jogoucom",
            "#futebol",
            "#quizdefutebol",
            "#triviafutebol",
            "#brasileirao",
            "#premierleague",
            "#championsleague",
            "#laliga",
            "#reels",
            "#shorts",
        ]
        tags_str = " ".join(hashtags)
        caption = (
            f"{header}\n\n"
            f"Joguei com esses 5 companheiros na minha carreira:\n"
            f"{clue_bullets}\n\n"
            f"Consegue adivinhar este jogador antes de olhar os comentários? 👇 Deixe seu palpite abaixo!\n\n"
            f"🎮 Vença os {mode_count} quizzes diários de futebol hoje em {play_url} (link na bio)\n\n"
            f"{tags_str}"
        )
        youtube_title = generate_youtube_title(puzzle_data, lang="pt")
        return SocialCopy(
            {"caption": caption, "youtube_title": youtube_title, "hashtags": hashtags}
        )

    if norm_lang == "es":
        clue_bullets = "\n".join(
            [
                f"• Jugué {s['appearances_together']} partidos con {s['teammate_name']}"
                for s in steps
            ]
        )
        header = f"¿QUIÉN SOY? #{day} ⚽️🤔" if day else "¿QUIÉN SOY? ⚽️🤔"
        day_tag = f"#jugocon_{day}" if day else "#jugocon"
        hashtags = [
            day_tag,
            "#jugocon",
            "#futbol",
            "#fútbol",
            "#quizdefutbol",
            "#triviafutbol",
            "#laliga",
            "#premierleague",
            "#championsleague",
            "#seriea",
            "#reels",
            "#shorts",
        ]
        tags_str = " ".join(hashtags)
        caption = (
            f"{header}\n\n"
            f"Jugué con estos 5 compañeros durante mi carrera:\n"
            f"{clue_bullets}\n\n"
            f"¿Puedes adivinar a este futbolista antes de ver los comentarios? 👇 ¡Deja tu respuesta abajo!\n\n"
            f"🎮 Supera los {mode_count} quizzes diarios de fútbol hoy en {play_url} (enlace en la bio)\n\n"
            f"{tags_str}"
        )
        youtube_title = generate_youtube_title(puzzle_data, lang="es")
        return SocialCopy(
            {"caption": caption, "youtube_title": youtube_title, "hashtags": hashtags}
        )

    clue_bullets = "\n".join(
        [f"• I played {s['appearances_together']} games with {s['teammate_name']}" for s in steps]
    )

    header = f"WHO AM I? #{day} ⚽️🤔" if day else "WHO AM I? ⚽️🤔"
    day_tag = f"#playedwith_{day}" if day else "#playedwith"

    hashtags = [
        day_tag,
        "#football",
        "#soccer",
        "#ballknowledge",
        "#trivia",
        "#footballquiz",
        "#premierleague",
        "#laliga",
        "#championsleague",
        "#seriea",
        "#reels",
        "#shorts",
    ]
    tags_str = " ".join(hashtags)

    caption = (
        f"{header}\n\n"
        f"I played with these 5 teammates during my career:\n"
        f"{clue_bullets}\n\n"
        f"Can you name this player before checking the comments? 👇 Drop your shout below!\n\n"
        f"🎮 Beat all {mode_count} daily football puzzles today on {play_url} (link in bio)!\n\n"
        f"{tags_str}"
    )

    youtube_title = generate_youtube_title(puzzle_data, lang="en")

    return SocialCopy({"caption": caption, "youtube_title": youtube_title, "hashtags": hashtags})


def _build_played_with_ui_overlay(
    puzzle_data: dict,
    active_step: int | None,
    revealed_steps: set[int],
    is_hook_active: bool,
    font_size: int,
    hook_frame: int = 0,
    lang: str = "en",
) -> Image.Image:
    """Renders translucent clue cards, hook card, and typography onto a transparent RGBA overlay."""
    overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw_ol = ImageDraw.Draw(overlay)

    norm_lang = _norm_lang(lang)
    steps = puzzle_data.get("steps", [])

    # Clue ladder vertical centers (strictly inside SAFE_TOP..SAFE_BOTTOM & left of right rail)
    centers = [465, 585, 705, 825, 945]
    card_h = 96
    x1 = CARD_X1
    x2 = CARD_X2  # 900 <= SAFE_RIGHT (920)
    content_cx = (x1 + x2) // 2  # 480
    clue_text_cx = CARD_TEXT_CENTER_X  # 490 (centered strictly right of bar_x2)

    for i in range(5):
        step_num = i + 1
        cy = centers[i]
        y1 = cy - card_h // 2
        y2 = cy + card_h // 2
        diff_col = DIFFICULTY_COLORS.get(step_num, MUTED_SLATE_RGB)

        if step_num == active_step:
            # Active clue currently being highlighted
            pill_fill = rgba(SLATE_CARD_RGB, 232)
            pill_outline = (*diff_col, 255)
            border_w = 4
            accent_fill = (*diff_col, 255)
        elif step_num in revealed_steps:
            # Already revealed clue
            pill_fill = rgba(SLATE_CARD_RGB, 195)
            pill_outline = (*diff_col, 195)
            border_w = 2
            accent_fill = (*diff_col, 240)
        else:
            # Base static pill before reveal
            pill_fill = rgba(DEEP_SLATE_RGB, 175)
            pill_outline = rgba(TEXT_CRISP_RGB, 55)
            border_w = 2
            accent_fill = (*diff_col, 130)

        # Draw rounded card
        draw_ol.rounded_rectangle(
            (x1, y1, x2, y2), radius=22, fill=pill_fill, outline=pill_outline, width=border_w
        )

        # Left difficulty-coded accent bar
        bar_x1 = CARD_ACCENT_BAR_X1
        bar_x2 = CARD_ACCENT_BAR_X2
        bar_y1 = y1 + 14
        bar_y2 = y2 - 14
        draw_ol.rounded_rectangle((bar_x1, bar_y1, bar_x2, bar_y2), radius=4, fill=accent_fill)

    # Terminal Hook Card (strictly inside y <= 1520 & x <= 920)
    hook_cx = content_cx
    hook_cy = 1150
    hook_w = 640
    hook_h = 116
    hx1 = hook_cx - hook_w // 2
    hx2 = hook_cx + hook_w // 2
    hy1 = hook_cy - hook_h // 2
    hy2 = hook_cy + hook_h // 2

    if is_hook_active:
        pulse_alpha = int(210 + 45 * math.sin(hook_frame * 0.3))
        hook_fill = rgba(SLATE_CARD_RGB, 235)
        hook_outline = (*DARK_EMERALD_RGB, pulse_alpha)
        hook_border_w = 5
    else:
        hook_fill = rgba(DEEP_SLATE_RGB, 185)
        hook_outline = rgba(TEXT_CRISP_RGB, 55)
        hook_border_w = 2

    draw_ol.rounded_rectangle(
        (hx1, hy1, hx2, hy2), radius=26, fill=hook_fill, outline=hook_outline, width=hook_border_w
    )

    # Typography Rendering on the same RGBA overlay (bundled OFL brand fonts)
    font_header = get_font(56, bold=True, role="headline")
    font_sub = get_font(34, bold=True, role="ui")
    font_clue = get_font(font_size, bold=True, role="ui")
    font_cta1 = get_font(38, bold=True, role="ui")
    font_cta2 = get_font(30, bold=True, role="data")

    # Top Header (strictly below SAFE_TOP = 240)
    if norm_lang == "es":
        header_text = "TEST DE FÚTBOL"
        sub_text = "¿Puedes adivinar a este futbolista?"
    elif norm_lang == "pt":
        header_text = "TESTE DE FUTEBOL"
        sub_text = "Consegue adivinhar este jogador?"
    else:
        header_text = "BALL KNOWLEDGE TEST"
        sub_text = "Can you name this mystery footballer?"
    draw_text_with_outline_and_shadow(
        draw_ol,
        (WIDTH // 2, SAFE_TOP + 52),
        header_text,
        font=font_header,
        fill_color=TEXT_CRISP_RGB,
        stroke_color=(0, 0, 0, 240),
        stroke_width=6,
        anchor="mm",
    )
    draw_text_with_outline_and_shadow(
        draw_ol,
        (WIDTH // 2, SAFE_TOP + 116),
        sub_text,
        font=font_sub,
        fill_color=DARK_EMERALD_RGB,
        stroke_color=(0, 0, 0, 240),
        stroke_width=4,
        anchor="mm",
    )

    # 5 Clue texts
    for i in range(5):
        if i < len(steps):
            s = steps[i]
            cy = centers[i]
            step_num = i + 1

            if step_num == active_step or step_num in revealed_steps:
                if norm_lang == "es":
                    clue_text = (
                        f"Jugué {s['appearances_together']} partidos con {s['teammate_name']}"
                    )
                elif norm_lang == "pt":
                    clue_text = (
                        f"Joguei {s['appearances_together']} jogos com {s['teammate_name']}"
                    )
                else:
                    clue_text = (
                        f"I played {s['appearances_together']} games with {s['teammate_name']}"
                    )
                text_col = TEXT_CRISP_RGB
                stroke_w = 5 if step_num == active_step else 4
            else:
                if norm_lang in ("es", "pt"):
                    clue_text = f"PISTA #{step_num} • BLOQUEADA"
                else:
                    clue_text = f"CLUE #{step_num} • LOCKED"
                text_col = MUTED_SLATE_RGB
                stroke_w = 4

            draw_text_with_outline_and_shadow(
                draw_ol,
                (clue_text_cx, cy),
                clue_text,
                font=font_clue,
                fill_color=text_col,
                stroke_color=(0, 0, 0, 240),
                stroke_width=stroke_w,
                anchor="mm",
                shadow_offset=CLUE_SHADOW_OFFSET,
            )

    # Hook Card Text ("WHO AM I?" / "¿QUIÉN SOY?" / "QUEM SOU EU?")
    if is_hook_active:
        hook_font = get_font(82 if norm_lang in ("es", "pt") else 84, bold=True, role="headline")
        hook_col = DARK_EMERALD_RGB
        hook_stroke_w = 7
        hook_shadow = 10
    else:
        hook_font = get_font(78 if norm_lang in ("es", "pt") else 80, bold=True, role="headline")
        hook_col = DARK_EMERALD_RGB
        hook_stroke_w = 6
        hook_shadow = 8

    if norm_lang == "es":
        hook_label = "¿QUIÉN SOY?"
    elif norm_lang == "pt":
        hook_label = "QUEM SOU EU?"
    else:
        hook_label = "WHO AM I?"
    draw_text_with_outline_and_shadow(
        draw_ol,
        (hook_cx, hook_cy),
        hook_label,
        font=hook_font,
        fill_color=hook_col,
        stroke_color=(0, 0, 0, 255),
        stroke_width=hook_stroke_w,
        anchor="mm",
        shadow_offset=hook_shadow,
    )

    # Secondary Call To Action (strictly above SAFE_BOTTOM = 1520 & left of SAFE_RIGHT = 920)
    if norm_lang == "es":
        cta1_text = "Deja tu respuesta en comentarios"
        cta2_text = "PLAYMAKER.BEST/ES • QUIZZES DIARIOS"
    elif norm_lang == "pt":
        cta1_text = "Deixe seu palpite nos comentários"
        cta2_text = "PLAYMAKER.BEST/PT • QUIZZES DIÁRIOS"
    else:
        cta1_text = "Drop your guess in the comments"
        cta2_text = "PLAYMAKER.BEST • DAILY FOOTBALL PUZZLES"
    draw_text_with_outline_and_shadow(
        draw_ol,
        (content_cx, SAFE_BOTTOM - 220),
        cta1_text,
        font=font_cta1,
        fill_color=TEXT_CRISP_RGB,
        stroke_color=(0, 0, 0, 240),
        stroke_width=4,
        anchor="mm",
    )
    draw_text_with_outline_and_shadow(
        draw_ol,
        (content_cx, SAFE_BOTTOM - 165),
        cta2_text,
        font=font_cta2,
        fill_color=DARK_EMERALD_RGB,
        stroke_color=(0, 0, 0, 240),
        stroke_width=4,
        anchor="mm",
    )

    return overlay


def render_played_with_frame(
    bg_image: Any,
    puzzle_data: dict,
    frame_idx: int = 0,
    total_frames: int = 225,
    font_size: int | None = None,
    lang: str = "en",
    state_cache: dict[Any, Image.Image] | None = None,
) -> Image.Image:
    """
    Renders a single 1080x1920 frame for the Played With Short:
    - Dimmed B-roll background (25%)
    - Top Header (Y=350, 420)
    - 5-Tier Static Clue Ladder (Y=580, 725, 870, 1015, 1160) with progressive difficulty highlighting
    - Terminal Hook Card ("WHO AM I?", Y=1460, neon green)
    - Secondary CTA (Y=1655, 1720)
    """
    # 1. Prepare base image in RGBA
    dim_overlay = get_dim_overlay(WIDTH, HEIGHT, (0, 0, 0, 65))
    if bg_image is None:
        if state_cache is not None and "dimmed_default_bg" in state_cache:
            base = state_cache["dimmed_default_bg"]
        else:
            raw_bg = Image.new("RGBA", (WIDTH, HEIGHT), rgba(DEEP_SLATE_RGB, 255))
            base = Image.alpha_composite(raw_bg, dim_overlay)
            if state_cache is not None:
                state_cache["dimmed_default_bg"] = base
    elif isinstance(bg_image, np.ndarray):
        if bg_image.shape[:2] != (HEIGHT, WIDTH):
            bg_image = center_crop_and_fill(bg_image, WIDTH, HEIGHT)
        rgb_arr = cv2.cvtColor(bg_image, cv2.COLOR_BGR2RGB)
        base = Image.alpha_composite(Image.fromarray(rgb_arr).convert("RGBA"), dim_overlay)
    elif isinstance(bg_image, Image.Image):
        base = bg_image.convert("RGBA")
        if base.size != (WIDTH, HEIGHT):
            base = center_crop_and_fill_pil(base, WIDTH, HEIGHT)
        base = Image.alpha_composite(base, dim_overlay)
    else:
        base = Image.alpha_composite(
            Image.new("RGBA", (WIDTH, HEIGHT), rgba(DEEP_SLATE_RGB, 255)), dim_overlay
        )

    # 2. Compute progressive timeline state
    # Total ladder reveal runs across first 77% of duration, remaining 23% is terminal hook
    hook_start_frame = int(round(total_frames * 0.77))
    step_duration = max(1.0, hook_start_frame / 5.0)

    if frame_idx < hook_start_frame:
        active_step = min(5, int(frame_idx / step_duration) + 1)
        revealed_steps = set(range(1, active_step + 1))
        is_hook_active = False
        hook_frame = 0
    else:
        active_step = None
        revealed_steps = {1, 2, 3, 4, 5}
        is_hook_active = True
        hook_frame = frame_idx - hook_start_frame

    norm_lang = _norm_lang(lang)
    steps = puzzle_data.get("steps", [])
    if font_size is None:
        font_size = calculate_adaptive_font_size(
            steps, max_width=CARD_TEXT_MAX_WIDTH, lang=norm_lang
        )

    # 3. Reuse cached UI overlay for the 5 discrete pre-hook states
    if not is_hook_active and state_cache is not None:
        cache_key = ("step", active_step, font_size, norm_lang)
        ui_overlay = state_cache.get(cache_key)
        if ui_overlay is None:
            ui_overlay = _build_played_with_ui_overlay(
                puzzle_data,
                active_step=active_step,
                revealed_steps=revealed_steps,
                is_hook_active=False,
                font_size=font_size,
                lang=norm_lang,
            )
            state_cache[cache_key] = ui_overlay
    else:
        ui_overlay = _build_played_with_ui_overlay(
            puzzle_data,
            active_step=active_step,
            revealed_steps=revealed_steps,
            is_hook_active=is_hook_active,
            font_size=font_size,
            hook_frame=hook_frame,
            lang=norm_lang,
        )

    return Image.alpha_composite(base, ui_overlay)


def render_played_with_video(
    puzzle_data: dict,
    output_path: str,
    bg_clip: str | None = None,
    audio_track: str | None = None,
    duration: float = DURATION_SEC,
    fps: int = FPS,
    lang: str = "en",
) -> str:
    """
    Renders 1080x1920 30fps vertical MP4 video with mixed background music and SFX:
    - Centers and crops B-roll clip
    - Applies progressive ladder animation & WHO AM I / ¿QUIÉN SOY? hook
    - Mixes timeline SFX over curated music bed with 1.5s fade-out via build_audio_track
    - Returns output_path string
    """
    norm_lang = _norm_lang(lang)
    if duration < 7.0 or duration > MAX_DURATION_SEC:
        raise ValueError(
            f"Target duration must be strictly between 7.0 and {MAX_DURATION_SEC:.1f} seconds, got {duration}"
        )

    if not bg_clip or not os.path.exists(bg_clip):
        bg_clip = select_broll_clip(game_id="played_with")

    if not bg_clip or not os.path.exists(bg_clip):
        raise FileNotFoundError(f"No valid B-roll video found at {bg_clip}")

    if not audio_track or not os.path.exists(audio_track):
        audio_track = select_audio_track(game_id="played_with")

    cap = cv2.VideoCapture(bg_clip)
    if not cap.isOpened():
        raise OSError(f"Could not open background video: {bg_clip}")

    bed_audio = audio_track if (audio_track and os.path.exists(audio_track)) else None
    adaptive_size = calculate_adaptive_font_size(
        puzzle_data.get("steps", []), max_width=CARD_TEXT_MAX_WIDTH, lang=norm_lang
    )

    state_cache: dict[Any, Image.Image] = {}
    effective_duration = float(duration)
    total_frames = int(round(effective_duration * fps))
    print(
        f"🎬 Rendering Played With Short [{norm_lang.upper()}] ({total_frames} frames @ {fps}fps, {effective_duration:.2f}s, font {adaptive_size}px) -> {output_path}"
    )

    hook_start_frame = int(round(total_frames * 0.77))
    step_duration_frames = max(1.0, hook_start_frame / 5.0)
    step_cue_types = ("whoosh", "tick_3", "tick_2", "tick_1", "whoosh")
    sfx_events = [
        (
            step_cue_types[step_idx],
            max(0.05, (step_idx * step_duration_frames) / float(fps)),
        )
        for step_idx in range(5)
    ]
    sfx_events.append(("sub_drop", hook_start_frame / float(fps)))

    run_rawvideo_audio_render_pipeline(
        output_path,
        fps=fps,
        total_frames=total_frames,
        duration=effective_duration,
        sfx_events=sfx_events,
        render_frame=lambda frame, f_idx: render_played_with_frame(
            frame,
            puzzle_data,
            frame_idx=f_idx,
            total_frames=total_frames,
            font_size=adaptive_size,
            lang=norm_lang,
            state_cache=state_cache,
        ),
        cap=cap,
        require_capture=True,
        capture_error_message=lambda f_idx: f"Failed to read frame {f_idx} from {bg_clip}",
        music_bed_path=bed_audio,
        progress_interval=45,
        ffmpeg_exe=FFMPEG_EXE,
        audio_builder=build_audio_track,
        pipe_cmd_builder=build_rawvideo_pipe_cmd,
        pipe_opener=open_rawvideo_ffmpeg_pipe,
    )

    print(
        f"✅ Successfully rendered Played With short: {output_path} ({os.path.getsize(output_path):,} bytes)"
    )
    return output_path


def main():
    parser = argparse.ArgumentParser(description="Render 'Played With' 9:16 Vertical Video Short")
    parser.add_argument("--day", type=int, default=None, help="Puzzle day number (1-365)")
    parser.add_argument("--date", type=str, default=None, help="Target date YYYY-MM-DD")
    parser.add_argument("--bg", type=str, default=None, help="Path to custom B-roll clip")
    parser.add_argument("--audio", type=str, default=None, help="Path to custom audio track")
    parser.add_argument("--output", type=str, default=None, help="Output MP4 or image file path")
    parser.add_argument(
        "--duration",
        type=float,
        default=DURATION_SEC,
        help=f"Video duration in seconds (7.0-{MAX_DURATION_SEC:.1f})",
    )
    parser.add_argument("--fps", type=int, default=FPS, help="Frames per second (default 30)")
    parser.add_argument(
        "--lang",
        type=str,
        default="en",
        choices=["en", "es", "pt"],
        help="Language for on-screen text and post metadata (en, es, or pt)",
    )
    parser.add_argument(
        "--preview",
        action="store_true",
        help="Generate single preview JPEG frame instead of full video",
    )
    parser.add_argument(
        "--upload", action="store_true", help="Auto-upload to YouTube Shorts and Instagram Reels"
    )

    args = parser.parse_args()

    puzzle = load_played_with_puzzle(day=args.day, date_str=args.date)
    print(
        f"🎯 Loaded Played With Puzzle #{puzzle['game_day']}: {puzzle['mystery_player']} ({puzzle['mystery_nationality']}, {puzzle['mystery_position']})"
    )

    social_copy = generate_social_copy(puzzle, lang=args.lang)
    print(f"\n📺 YouTube Shorts Title: {social_copy['youtube_title']}")
    print(f"\n📝 Caption:\n{social_copy['caption']}\n")

    if args.preview:
        lang_suffix = f"_{args.lang}" if args.lang in ("es", "pt") else ""
        out_img = (
            args.output
            if (args.output and (args.output.endswith(".jpg") or args.output.endswith(".png")))
            else f"preview_played_with{lang_suffix}.jpg"
        )
        bg_clip = (
            args.bg
            if (args.bg and os.path.exists(args.bg))
            else select_broll_clip(game_id="played_with", record_usage=False)
        )
        cap = cv2.VideoCapture(bg_clip)
        frame = None
        if cap.isOpened():
            # Grab frame at ~5.8s
            target_f = min(int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) - 1, int(5.8 * 30))
            cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, target_f))
            ret, frame = cap.read()
            cap.release()

        pil_img = render_played_with_frame(
            frame, puzzle, frame_idx=180, total_frames=225, lang=args.lang
        )
        pil_img.convert("RGB").save(out_img, quality=95)
        print(f"📸 Preview frame saved to {out_img}")
        return

    output_path = args.output
    if not output_path:
        out_dir = os.path.join(BASE_DIR, "output")
        os.makedirs(out_dir, exist_ok=True)
        lang_suffix = f"_{args.lang}" if args.lang in ("es", "pt") else ""
        output_path = os.path.join(
            out_dir, f"played_with_day_{puzzle['game_day']}{lang_suffix}.mp4"
        )

    render_played_with_video(
        puzzle_data=puzzle,
        output_path=output_path,
        bg_clip=args.bg,
        audio_track=args.audio,
        duration=args.duration,
        fps=args.fps,
        lang=args.lang,
    )

    if args.upload:
        dispatch_short_uploads(
            output_path,
            youtube_title=social_copy["youtube_title"],
            caption=social_copy["caption"],
            lang=args.lang,
            base_dir=BASE_DIR,
        )


if __name__ == "__main__":
    main()

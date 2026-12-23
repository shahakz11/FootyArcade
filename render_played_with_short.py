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
import subprocess
from typing import Any

import numpy as np
import cv2
import pandas as pd
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from scripts.broll_manager import select_broll_clip
from scripts.audio_manager import select_audio_track
from scripts.brand_tokens import (
    DEEP_CHARCOAL_RGB,
    MUTED_SLATE_RGB,
    PITCH_BLACK_RGB,
    PITCH_NEON_RGB,
    SAFE_BOTTOM,
    SAFE_TOP,
    TEXT_CRISP_RGB,
    rgba,
)
from scripts.schedule_resolver import resolve_game_puzzle_ids
from scripts.render_helpers import (
    DEFAULT_CAPTION_SAFE_X,
    DEFAULT_CAPTION_SAFE_Y,
    DEFAULT_NARRATION_TAIL_PAD_SEC,
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    center_crop_and_fill,
    center_crop_and_fill_pil,
    compute_effective_duration,
    draw_caption_overlay,
    draw_text_with_outline_and_shadow,
    get_active_caption_text,
    get_font,
    get_n_minus_2_date,
    mix_narration_over_bed,
    open_rawvideo_ffmpeg_pipe,
    prepare_narrated_audio_and_captions,
)

WIDTH = 1080
HEIGHT = 1920
FPS = 30
DURATION_SEC = 7.5
MAX_DURATION_SEC = 14.0
MAX_SAFE_WIDTH = 840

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


def get_puzzle_day_for_date(date_obj: datetime.date) -> int:
    """
    Maps calendar date to puzzle content ID (1 to 365) via schedule_resolver
    using games.json launchDate/cycleDays and data/puzzle_schedule_ledger.json.
    Falls back to 1 for dates preceding launchDate.
    """
    _, content_id = resolve_game_puzzle_ids(
        "played_with",
        target_date=date_obj,
        default_cycle_days=365,
    )
    return content_id if content_id is not None else 1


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
        puzzle_day = day_int
    elif date_str is not None:
        try:
            if isinstance(date_str, datetime.date):
                dt = date_str
            else:
                dt = datetime.datetime.strptime(date_str, "%Y-%m-%d").date()
        except Exception as e:
            raise ValueError(f"Invalid date format '{date_str}', expected YYYY-MM-DD: {e}")
        puzzle_day = get_puzzle_day_for_date(dt)
    else:
        target_date = get_n_minus_2_date()
        puzzle_day = get_puzzle_day_for_date(target_date)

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


def calculate_adaptive_font_size(
    clues: list,
    max_width: int = MAX_SAFE_WIDTH,
    base_size: int = 44,
    min_size: int = 32,
    stroke_width: int = 5,
    lang: str = "en",
) -> int:
    """
    Finds the optimal uniform font size across all clues so all text lines
    fit comfortably within max_width (default 840px) without clipping,
    accounting for stroke outline width padding (stroke_width * 2 = 10px).
    Steps down from base_size to min_size.
    """
    if not clues:
        return base_size

    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    effective_min = 28 if (norm_lang == "es" and min_size == 32) else min_size
    stroke_padding = stroke_width * 2
    for size in range(base_size, effective_min - 1, -1):
        font = get_font(size, bold=True)
        fits_all = True
        for clue in clues:
            if isinstance(clue, dict):
                apps = clue.get("appearances_together", "")
                name = clue.get("teammate_name", "")
                if norm_lang == "es":
                    text = f"Jugué {apps} partidos con {name}"
                else:
                    text = f"I played {apps} games with {name}"
            elif isinstance(clue, str):
                text = clue
            else:
                text = str(clue)
            bbox = font.getbbox(text)
            w = bbox[2] - bbox[0]
            if (w + stroke_padding) > max_width:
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
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    day = puzzle_data.get("game_day") or puzzle_data.get("day")
    steps = puzzle_data.get("steps", [])

    if norm_lang == "es":
        day_prefix = f"¿QUIÉN SOY? #{day} | " if day else "¿QUIÉN SOY? | "
        if len(steps) >= 5:
            s4 = steps[3]["teammate_name"].split()[-1]
            s5 = steps[4]["teammate_name"].split()[-1]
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
        s4 = steps[3]["teammate_name"].split()[-1]
        s5 = steps[4]["teammate_name"].split()[-1]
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
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    day = puzzle_data.get("game_day") or puzzle_data.get("day")
    steps = puzzle_data.get("steps", [])

    from scripts.social_config import build_utm_url, get_active_mode_count

    mode_count = get_active_mode_count()
    play_url = build_utm_url(
        source="instagram",
        medium="reels",
        campaign="played_with_daily",
        game_id="played_with",
        lang=norm_lang,
        content="es" if norm_lang == "es" else None,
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


_DIM_OVERLAY: Image.Image | None = None


def _get_dim_overlay() -> Image.Image:
    global _DIM_OVERLAY
    if _DIM_OVERLAY is None:
        _DIM_OVERLAY = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 65))
    return _DIM_OVERLAY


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

    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    steps = puzzle_data.get("steps", [])

    # Clue ladder vertical centers (strictly inside SAFE_TOP..SAFE_BOTTOM & left of right rail)
    centers = [465, 585, 705, 825, 945]
    card_w = 840
    card_h = 96
    x1 = 60
    x2 = x1 + card_w  # 900 <= SAFE_RIGHT (920)
    content_cx = (x1 + x2) // 2  # 480

    for i in range(5):
        step_num = i + 1
        cy = centers[i]
        y1 = cy - card_h // 2
        y2 = cy + card_h // 2
        diff_col = DIFFICULTY_COLORS.get(step_num, MUTED_SLATE_RGB)

        if step_num == active_step:
            # Active clue currently being highlighted
            pill_fill = rgba(DEEP_CHARCOAL_RGB, 232)
            pill_outline = (*diff_col, 255)
            border_w = 4
            accent_fill = (*diff_col, 255)
        elif step_num in revealed_steps:
            # Already revealed clue
            pill_fill = rgba(DEEP_CHARCOAL_RGB, 195)
            pill_outline = (*diff_col, 195)
            border_w = 2
            accent_fill = (*diff_col, 240)
        else:
            # Base static pill before reveal
            pill_fill = rgba(PITCH_BLACK_RGB, 175)
            pill_outline = rgba(TEXT_CRISP_RGB, 55)
            border_w = 2
            accent_fill = (*diff_col, 130)

        # Draw rounded card
        draw_ol.rounded_rectangle(
            (x1, y1, x2, y2), radius=22, fill=pill_fill, outline=pill_outline, width=border_w
        )

        # Left difficulty-coded accent bar
        bar_x1 = x1 + 10
        bar_x2 = x1 + 20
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
        hook_fill = rgba(DEEP_CHARCOAL_RGB, 235)
        hook_outline = (*PITCH_NEON_RGB, pulse_alpha)
        hook_border_w = 5
    else:
        hook_fill = rgba(PITCH_BLACK_RGB, 185)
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
    header_text = "TEST DE FÚTBOL" if norm_lang == "es" else "BALL KNOWLEDGE TEST"
    sub_text = (
        "¿Puedes adivinar a este futbolista?"
        if norm_lang == "es"
        else "Can you name this mystery footballer?"
    )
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
        fill_color=PITCH_NEON_RGB,
        stroke_color=(0, 0, 0, 240),
        stroke_width=4,
        anchor="mm",
    )

    # 5 Clue texts
    for i in range(5):
        if i < len(steps):
            s = steps[i]
            if norm_lang == "es":
                clue_text = f"Jugué {s['appearances_together']} partidos con {s['teammate_name']}"
            else:
                clue_text = f"I played {s['appearances_together']} games with {s['teammate_name']}"
            cy = centers[i]
            step_num = i + 1

            if step_num == active_step:
                text_col = TEXT_CRISP_RGB
                stroke_w = 5
            elif step_num in revealed_steps:
                text_col = TEXT_CRISP_RGB
                stroke_w = 4
            else:
                text_col = MUTED_SLATE_RGB
                stroke_w = 4

            draw_text_with_outline_and_shadow(
                draw_ol,
                (content_cx, cy),
                clue_text,
                font=font_clue,
                fill_color=text_col,
                stroke_color=(0, 0, 0, 240),
                stroke_width=stroke_w,
                anchor="mm",
                shadow_offset=6,
            )

    # Hook Card Text ("WHO AM I?" / "¿QUIÉN SOY?")
    if is_hook_active:
        hook_font = get_font(82 if norm_lang == "es" else 84, bold=True, role="headline")
        hook_col = PITCH_NEON_RGB
        hook_stroke_w = 7
        hook_shadow = 10
    else:
        hook_font = get_font(78 if norm_lang == "es" else 80, bold=True, role="headline")
        hook_col = PITCH_NEON_RGB
        hook_stroke_w = 6
        hook_shadow = 8

    hook_label = "¿QUIÉN SOY?" if norm_lang == "es" else "WHO AM I?"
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
    cta1_text = (
        "Deja tu respuesta en comentarios"
        if norm_lang == "es"
        else "Drop your guess in the comments"
    )
    cta2_text = (
        "PLAYMAKER.BEST/ES • QUIZZES DIARIOS"
        if norm_lang == "es"
        else "PLAYMAKER.BEST • DAILY FOOTBALL PUZZLES"
    )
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
        fill_color=PITCH_NEON_RGB,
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
    caption_text: str | None = None,
    caption_cache: dict[Any, Image.Image] | None = None,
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
    if bg_image is None:
        if state_cache is not None and "dimmed_default_bg" in state_cache:
            base = state_cache["dimmed_default_bg"]
        else:
            raw_bg = Image.new("RGBA", (WIDTH, HEIGHT), rgba(PITCH_BLACK_RGB, 255))
            base = Image.alpha_composite(raw_bg, _get_dim_overlay())
            if state_cache is not None:
                state_cache["dimmed_default_bg"] = base
    elif isinstance(bg_image, np.ndarray):
        if bg_image.shape[:2] != (HEIGHT, WIDTH):
            bg_image = center_crop_and_fill(bg_image, WIDTH, HEIGHT)
        rgb_arr = cv2.cvtColor(bg_image, cv2.COLOR_BGR2RGB)
        base = Image.alpha_composite(Image.fromarray(rgb_arr).convert("RGBA"), _get_dim_overlay())
    elif isinstance(bg_image, Image.Image):
        base = bg_image.convert("RGBA")
        if base.size != (WIDTH, HEIGHT):
            base = center_crop_and_fill_pil(base, WIDTH, HEIGHT)
        base = Image.alpha_composite(base, _get_dim_overlay())
    else:
        base = Image.alpha_composite(
            Image.new("RGBA", (WIDTH, HEIGHT), rgba(PITCH_BLACK_RGB, 255)), _get_dim_overlay()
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

    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    steps = puzzle_data.get("steps", [])
    if font_size is None:
        font_size = calculate_adaptive_font_size(steps, max_width=MAX_SAFE_WIDTH, lang=norm_lang)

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

    composited = Image.alpha_composite(base, ui_overlay)
    if caption_text:
        composited = draw_caption_overlay(
            composited,
            caption_text,
            cache=caption_cache,
            safe_x=DEFAULT_CAPTION_SAFE_X,
            safe_y=DEFAULT_CAPTION_SAFE_Y,
            font_size=34,
            min_font_size=22,
            max_lines=2,
            padding_x=24,
            padding_y=10,
            line_spacing=6,
        )
    return composited


def build_played_with_narration_cues(
    puzzle_data: dict,
    duration: float = DURATION_SEC,
    lang: str = "en",
) -> list[tuple[str, float]]:
    """Builds concise bilingual narration cues synced to the Played With clue ladder and CTA."""
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    steps = puzzle_data.get("steps", [])
    if not steps:
        return []
    teammate_names = [s.get("teammate_name", "") for s in steps[:5] if s.get("teammate_name")]
    if not teammate_names:
        return []

    dur = float(duration)
    first_group_ts = 1.0
    second_group_ts = max(3.4, dur * 0.45)
    cta_ts = max(5.2, dur * 0.72)

    if len(teammate_names) >= 4:
        group_1 = teammate_names[:3]
        group_2 = teammate_names[3:]
        if norm_lang == "es":
            g1_text = f"Jugué con {', '.join(group_1)}."
            if len(group_2) >= 2:
                g2_text = f"Y con {', '.join(group_2[:-1])} y {group_2[-1]}."
            else:
                g2_text = f"Y con {group_2[0]}."
            return [
                ("¿Quién soy?", 0.15),
                (g1_text, first_group_ts),
                (g2_text, second_group_ts),
                ("¡Deja tu respuesta en comentarios!", cta_ts),
            ]
        g1_text = f"I played with {', '.join(group_1)}."
        if len(group_2) >= 2:
            g2_text = f"Plus {', '.join(group_2[:-1])} and {group_2[-1]}."
        else:
            g2_text = f"Plus {group_2[0]}."
        return [
            ("Who am I?", 0.15),
            (g1_text, first_group_ts),
            (g2_text, second_group_ts),
            ("Drop your guess in the comments!", cta_ts),
        ]

    if norm_lang == "es":
        if len(teammate_names) >= 2:
            joined = ", ".join(teammate_names[:-1]) + f" y {teammate_names[-1]}"
        else:
            joined = ", ".join(teammate_names)
        return [
            ("¿Quién soy?", 0.15),
            (f"Jugué con {joined}.", first_group_ts),
            ("¡Deja tu respuesta en comentarios!", cta_ts),
        ]

    if len(teammate_names) >= 2:
        joined = ", ".join(teammate_names[:-1]) + f" and {teammate_names[-1]}"
    else:
        joined = ", ".join(teammate_names)
    return [
        ("Who am I?", 0.15),
        (f"I played with {joined}.", first_group_ts),
        ("Drop your guess in the comments!", cta_ts),
    ]


def synthesize_played_with_narration(
    puzzle_data: dict,
    wav_output_path: str,
    lang: str = "es",
) -> str | None:
    """Synthesizes concise Spanish narration WAV for Played With using edge-tts."""
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    steps = puzzle_data.get("steps", [])
    if not steps:
        return None
    try:
        from narration_tts import synthesize_text_to_wav
    except Exception as e:
        print(f"⚠️ Could not import narration_tts for Played With narration: {e}")
        return None

    teammate_names = [s.get("teammate_name", "") for s in steps[:5] if s.get("teammate_name")]
    if norm_lang == "es":
        if len(teammate_names) >= 2:
            joined = ", ".join(teammate_names[:-1]) + f" y {teammate_names[-1]}"
        else:
            joined = ", ".join(teammate_names)
        script = f"¿Quién soy? Jugué con {joined}. ¡Deja tu respuesta en comentarios!"
    else:
        if len(teammate_names) >= 2:
            joined = ", ".join(teammate_names[:-1]) + f" and {teammate_names[-1]}"
        else:
            joined = ", ".join(teammate_names)
        script = f"Who am I? I played with {joined}. Drop your guess in the comments!"

    try:
        import asyncio
        import concurrent.futures
        import inspect

        coro_or_res = synthesize_text_to_wav(script, wav_output_path, rate="+12%", lang=norm_lang)
        if inspect.isawaitable(coro_or_res):
            try:
                asyncio.get_running_loop()
            except RuntimeError:
                ok = asyncio.run(coro_or_res)
            else:
                with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                    ok = pool.submit(asyncio.run, coro_or_res).result()
        else:
            ok = coro_or_res
        if ok and os.path.exists(wav_output_path) and os.path.getsize(wav_output_path) > 0:
            print(f"🎙️ Generated {norm_lang.upper()} narration WAV: {wav_output_path}")
            return wav_output_path
    except Exception as e:
        print(f"⚠️ Narration synthesis warning ({norm_lang}): {e}")
    return None


def _mix_narration_and_music(
    narration_wav: str, music_path: str | None, mixed_wav_path: str, duration: float
) -> str:
    """Mixes narration WAV over ducked background music (or returns narration WAV directly)."""
    return mix_narration_over_bed(
        narration_wav,
        music_path,
        mixed_wav_path,
        duration,
        bed_volume=0.22,
        voice_volume=1.0,
        loop_bed=True,
        ffmpeg_exe=FFMPEG_EXE,
    )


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
    Renders 1080x1920 30fps vertical MP4 video with looped audio (and Spanish TTS narration when lang='es'):
    - Centers and crops B-roll clip
    - Applies progressive ladder animation & WHO AM I / ¿QUIÉN SOY? hook
    - Muxes with looped audio (-stream_loop -1 -shortest) or mixed Spanish narration WAV
    - Returns output_path string
    """
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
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

    # Ensure parent output directory exists
    out_dir = os.path.dirname(os.path.abspath(output_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    bed_audio = audio_track if (audio_track and os.path.exists(audio_track)) else None
    narration_cues = build_played_with_narration_cues(
        puzzle_data, duration=duration, lang=norm_lang
    )

    adaptive_size = calculate_adaptive_font_size(
        puzzle_data.get("steps", []), max_width=MAX_SAFE_WIDTH, lang=norm_lang
    )

    state_cache: dict[Any, Image.Image] = {}
    caption_cache: dict[Any, Image.Image] = {}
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
                f"🎬 Rendering Played With Short [{norm_lang.upper()}] ({total_frames} frames @ {fps}fps, {effective_duration:.2f}s, font {adaptive_size}px) -> {output_path}"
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
                for f_idx in range(total_frames):
                    ret, frame = cap.read()
                    if not ret:
                        cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                        ret, frame = cap.read()
                    if not ret:
                        raise OSError(f"Failed to read frame {f_idx} from {bg_clip}")

                    active_caption = get_active_caption_text(caption_schedule, f_idx / float(fps))
                    pil_frame = render_played_with_frame(
                        frame,
                        puzzle_data,
                        frame_idx=f_idx,
                        total_frames=total_frames,
                        font_size=adaptive_size,
                        lang=norm_lang,
                        state_cache=state_cache,
                        caption_text=active_caption,
                        caption_cache=caption_cache,
                    )

                    pipe_stdin.write(pil_frame.convert("RGB").tobytes())

                    if (f_idx + 1) % 45 == 0 or f_idx == total_frames - 1:
                        pct = ((f_idx + 1) / float(total_frames)) * 100.0
                        print(f"   Progress: {f_idx + 1}/{total_frames} ({pct:.1f}%)")
    finally:
        cap.release()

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
        choices=["en", "es"],
        help="Language for on-screen captions, metadata, and narration (en or es)",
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
        out_img = (
            args.output
            if (args.output and (args.output.endswith(".jpg") or args.output.endswith(".png")))
            else f"preview_played_with{'_es' if args.lang == 'es' else ''}.jpg"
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
        lang_suffix = "_es" if args.lang == "es" else ""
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
        print("🚀 Auto-upload enabled: Publishing to YouTube Shorts & Instagram Reels...")
        cmd_yt = [
            sys.executable,
            os.path.join(BASE_DIR, "scripts", "youtube_uploader.py"),
            "--file",
            output_path,
            "--title",
            social_copy["youtube_title"],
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
            social_copy["caption"],
        ]
        try:
            subprocess.run(cmd_ig, check=True)
        except Exception as e:
            print(f"⚠️ Instagram upload error: {e}")


if __name__ == "__main__":
    main()

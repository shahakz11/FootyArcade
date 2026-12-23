#!/usr/bin/env python3
"""
Playmaker / FootyArcade "Teammates" Vertical Video Generator (9:16 Vertical Short).
Renders high-retention vertical videos (1080x1920 @ 30fps) for the "Teammates" daily football puzzle.

Visual Flow:
1. Hook: "GUESS THE TEAMMATE" + Main Player name
2. Clue: Teammate Transfermarkt portrait + shared club(s) hint + difficulty tier
3. Countdown: 3-2-1 timer with progress bar
4. Reveal: Teammate name & peak market value
5. CTA: Play daily at Playmaker / FootyArcade (playmaker.best)
"""

import os
import sys
import json
import math
import asyncio
import hashlib
import argparse
import datetime
import tempfile
import urllib.request
from io import BytesIO
from typing import Any

import numpy as np
import cv2
import pandas as pd
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

try:
    from scripts.broll_manager import select_broll_clip
except Exception:
    select_broll_clip = None

try:
    from scripts.audio_manager import select_audio_track
except Exception:
    select_audio_track = None

from audio_sfx import build_audio_track
from narration_tts import (
    generate_narration_audio_track_from_cues,
    pre_synthesize_voice_script,
)
from scripts.brand_tokens import (
    DEEP_CHARCOAL_RGB,
    PITCH_BLACK_RGB,
    PITCH_NEON_RGB,
    SAFE_BOTTOM,
    SAFE_RIGHT,
    SAFE_TOP,
    TEXT_CRISP_RGB,
    rgba,
)
from scripts.schedule_resolver import resolve_game_puzzle_ids
from scripts.render_helpers import (
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    center_crop_and_fill,
    center_crop_and_fill_pil,
    draw_caption_overlay,
    draw_text_with_outline_and_shadow,
    get_active_caption_text,
    get_font,
    get_n_minus_2_date,
    open_rawvideo_ffmpeg_pipe,
)

WIDTH = 1080
HEIGHT = 1920
FPS = 30
DURATION_SEC = 10.5
MAX_SAFE_WIDTH = 840

CSV_PATH = os.path.join(BASE_DIR, "daily_teammates_games.csv")
PORTRAIT_CACHE_DIR = os.path.join(BASE_DIR, "assets", "portraits")

# Difficulty tier colors by round (1-10)
DIFFICULTY_TIERS = {
    (1, 3): ("EASY", (67, 160, 71)),  # Vibrant Green #43A047
    (4, 6): ("MEDIUM", (253, 216, 53)),  # Amber #FDD835
    (7, 8): ("HARD", (251, 140, 0)),  # Orange #FB8C00
    (9, 10): ("EXPERT", (229, 57, 53)),  # Crimson #E53935
}


DIFFICULTY_TIERS_ES = {
    (1, 3): ("FÁCIL", (67, 160, 71)),
    (4, 6): ("MEDIO", (253, 216, 53)),
    (7, 8): ("DIFÍCIL", (251, 140, 0)),
    (9, 10): ("EXPERTO", (229, 57, 53)),
}


def get_difficulty_tier(round_num: int, lang: str = "en") -> tuple[str, tuple[int, int, int]]:
    """Returns (label, RGB tuple) for a 1-indexed round (1..10)."""
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    table = DIFFICULTY_TIERS_ES if norm_lang == "es" else DIFFICULTY_TIERS
    for (lo, hi), val in table.items():
        if lo <= round_num <= hi:
            return val
    return ("MEDIO", (253, 216, 53)) if norm_lang == "es" else ("MEDIUM", (253, 216, 53))


def calculate_adaptive_font_size(
    text: str,
    max_width: int = MAX_SAFE_WIDTH,
    base_size: int = 52,
    min_size: int = 26,
    stroke_width: int = 5,
) -> int:
    """Scales font size down from base_size to min_size so text fits within max_width."""
    if not text:
        return base_size
    stroke_padding = stroke_width * 2
    for size in range(base_size, min_size - 1, -2):
        font = get_font(size, bold=True)
        bbox = font.getbbox(text)
        w = bbox[2] - bbox[0]
        if (w + stroke_padding) <= max_width:
            return size
    return min_size


def format_market_value(value_eur: Any) -> str:
    """Formats EUR market value into readable string like €45.0M or €850K."""
    try:
        val = float(value_eur)
    except (TypeError, ValueError):
        return "N/A"
    if val <= 0:
        return "N/A"
    if val >= 1_000_000:
        m = val / 1_000_000.0
        if abs(m - round(m)) < 0.05:
            return f"€{int(round(m))}M"
        return f"€{m:.1f}M"
    if val >= 1_000:
        return f"€{int(round(val / 1_000.0))}K"
    return f"€{int(round(val))}"


def create_fallback_background(width: int = WIDTH, height: int = HEIGHT) -> Image.Image:
    """Generates a sleek Pitch Black -> Deep Charcoal stadium gradient background."""
    y_grad = np.linspace(0, 1, height, dtype=np.float32)[:, None]
    r = (14 + 5 * (1 - y_grad)).astype(np.uint8)
    g = (14 + 8 * (1 - y_grad)).astype(np.uint8)
    b = (14 + 5 * (1 - y_grad)).astype(np.uint8)
    arr = np.repeat(np.stack([r, g, b], axis=-1), width, axis=1)
    return Image.fromarray(arr, mode="RGB").convert("RGBA")


def create_placeholder_portrait(player_name: str = "", size: int = 440) -> Image.Image:
    """Creates a clean stylized placeholder portrait with initials when offline/unavailable."""
    img = Image.new("RGBA", (size, size), rgba(DEEP_CHARCOAL_RGB, 255))
    draw = ImageDraw.Draw(img)

    # Subtle radial-like concentric rings
    cx, cy = size // 2, size // 2
    draw.ellipse(
        (16, 16, size - 16, size - 16),
        fill=(26, 26, 26, 255),
        outline=rgba(PITCH_NEON_RGB, 190),
        width=4,
    )

    # Silhouette head + shoulders
    head_r = int(size * 0.16)
    draw.ellipse(
        (cx - head_r, cy - int(size * 0.22), cx + head_r, cy - int(size * 0.22) + head_r * 2),
        fill=(62, 62, 62, 220),
    )
    sh_w, sh_h = int(size * 0.56), int(size * 0.34)
    draw.pieslice(
        (cx - sh_w // 2, cy + int(size * 0.08), cx + sh_w // 2, cy + int(size * 0.08) + sh_h * 2),
        180,
        360,
        fill=(62, 62, 62, 220),
    )

    # Optional initials badge
    parts = [p for p in str(player_name or "").strip().split() if p]
    initials = "".join(p[0].upper() for p in parts[:2]) if parts else "?"
    font = get_font(int(size * 0.22), bold=True, role="headline")
    draw_text_with_outline_and_shadow(
        draw,
        (cx, cy + int(size * 0.02)),
        initials,
        font=font,
        fill_color=(255, 255, 255, 235),
        stroke_width=4,
    )
    return img


def download_or_cache_portrait(
    image_url: str,
    player_id: Any = None,
    player_name: str = "",
    cache_dir: str = PORTRAIT_CACHE_DIR,
    size: int = 440,
    timeout: float = 8.0,
) -> Image.Image:
    """
    Downloads and caches a Transfermarkt portrait image.
    Falls back gracefully to a stylized placeholder portrait if offline or invalid.
    """
    url = str(image_url or "").strip()
    if not url or "default.jpg" in url.lower() or not url.startswith(("http://", "https://")):
        return create_placeholder_portrait(player_name, size=size)

    os.makedirs(cache_dir, exist_ok=True)
    if player_id is not None and str(player_id).strip() not in ("", "0", "None"):
        safe_id = "".join(c for c in str(player_id) if c.isalnum() or c in ("-", "_"))
        cache_key = f"tm_{safe_id}.jpg"
    else:
        cache_key = f"tm_{hashlib.md5(url.encode('utf-8')).hexdigest()[:12]}.jpg"

    cache_path = os.path.join(cache_dir, cache_key)

    # 1. Check local cache
    if os.path.exists(cache_path) and os.path.getsize(cache_path) > 500:
        try:
            with Image.open(cache_path) as im:
                return im.convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
        except Exception:
            pass

    # 2. Download with browser-like User-Agent
    try:
        headers = {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        }
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw_bytes = resp.read()
        with Image.open(BytesIO(raw_bytes)) as im:
            rgb = im.convert("RGB")
            tmp_path = cache_path + ".tmp"
            rgb.save(tmp_path, format="JPEG", quality=92)
            os.replace(tmp_path, cache_path)
            return rgb.convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
    except Exception:
        return create_placeholder_portrait(player_name, size=size)


def get_puzzle_day_for_date(date_obj: datetime.date, total_puzzles: int = 365) -> int:
    """Maps calendar date to 1-indexed puzzle content ID via schedule_resolver."""
    _, content_id = resolve_game_puzzle_ids(
        "teammates",
        target_date=date_obj,
        default_cycle_days=max(1, total_puzzles),
    )
    return content_id if content_id is not None else 1


def _parse_shared_clubs(raw_val: Any) -> list[str]:
    """Parses shared_clubs from JSON list, python list, or comma-separated string."""
    if isinstance(raw_val, list):
        return [str(x).strip() for x in raw_val if str(x).strip()]
    if raw_val is None or (isinstance(raw_val, float) and math.isnan(raw_val)):
        return []
    s = str(raw_val).strip()
    if not s or s == "[]":
        return []
    try:
        parsed = json.loads(s)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except Exception:
        pass
    return [p.strip() for p in s.split(",") if p.strip()]


def load_teammates_puzzle(
    puzzle_num: int | None = None,
    date_str: str | None = None,
    csv_path: str = CSV_PATH,
) -> dict[str, Any]:
    """
    Loads a Teammates puzzle from daily_teammates_games.csv.
    Supports both JSON-embedded teammate lists and flat/long CSV schemas.
    """
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"Teammates CSV not found at {csv_path}")

    df = pd.read_csv(csv_path)
    if df.empty:
        raise ValueError(f"Teammates CSV is empty: {csv_path}")

    # Determine puzzle identifier column
    id_col = None
    for candidate in ("puzzle_num", "game_day", "day", "puzzle_id"):
        if candidate in df.columns:
            id_col = candidate
            break

    total_puzzles = int(df[id_col].nunique()) if id_col else len(df)

    if puzzle_num is not None:
        try:
            target_num = int(puzzle_num)
        except (ValueError, TypeError):
            raise ValueError(f"puzzle_num must be an integer, got {puzzle_num}")
        if target_num < 1:
            raise ValueError(f"puzzle_num {target_num} must be >= 1")
    elif date_str is not None:
        try:
            dt = (
                date_str
                if isinstance(date_str, datetime.date)
                else datetime.datetime.strptime(date_str, "%Y-%m-%d").date()
            )
        except Exception as e:
            raise ValueError(f"Invalid date format '{date_str}', expected YYYY-MM-DD: {e}")
        target_num = get_puzzle_day_for_date(dt, total_puzzles=total_puzzles)
    else:
        target_num = get_puzzle_day_for_date(get_n_minus_2_date(), total_puzzles=total_puzzles)

    if id_col:
        # Wrap around if target_num exceeds available puzzles
        unique_nums = sorted(df[id_col].dropna().unique().tolist())
        if target_num in unique_nums:
            sel_num = target_num
        else:
            sel_num = unique_nums[(target_num - 1) % len(unique_nums)]
        rows = df[df[id_col] == sel_num]
    else:
        idx = (target_num - 1) % len(df)
        rows = df.iloc[[idx]]
        sel_num = target_num

    first = rows.iloc[0]

    # Extract main player info flexibly
    main_player = {
        "player_id": int(first.get("main_player_id", first.get("player_id", 0)) or 0),
        "name": str(first.get("main_player_name", first.get("main_name", first.get("name", "")))),
        "nationality": str(
            first.get("main_player_nationality", first.get("nationality", "")) or ""
        ),
        "position": str(first.get("main_player_position", first.get("position", "")) or ""),
        "peak_value_eur": int(
            float(first.get("main_player_peak_value_eur", first.get("peak_value_eur", 0)) or 0)
        ),
        "image_url": str(first.get("main_player_image_url", first.get("image_url", "")) or ""),
    }

    # Extract teammates list (either JSON column, multi-row, or numbered columns)
    teammates: list[dict[str, Any]] = []
    for json_col in ("teammates_json", "teammates"):
        if json_col in rows.columns and pd.notna(first.get(json_col)):
            try:
                raw_tm = json.loads(str(first[json_col]))
                if isinstance(raw_tm, list):
                    for idx_tm, tm in enumerate(raw_tm, start=1):
                        teammates.append(
                            {
                                "round": int(tm.get("round", idx_tm)),
                                "player_id": int(tm.get("player_id", 0) or 0),
                                "name": str(tm.get("name", "")),
                                "nationality": str(tm.get("nationality", "") or ""),
                                "position": str(tm.get("position", "") or ""),
                                "peak_value_eur": int(
                                    float(
                                        tm.get(
                                            "peak_value_eur",
                                            tm.get("highest_market_value_in_eur", 0),
                                        )
                                        or 0
                                    )
                                ),
                                "image_url": str(tm.get("image_url", "") or ""),
                                "shared_clubs": _parse_shared_clubs(tm.get("shared_clubs", [])),
                                "matches_together": int(tm.get("matches_together", 0) or 0),
                            }
                        )
                    break
            except Exception:
                pass

    if not teammates and len(rows) > 1:
        # Long format: one row per teammate
        for idx_tm, (_, r) in enumerate(rows.iterrows(), start=1):
            teammates.append(
                {
                    "round": int(r.get("round", r.get("step_number", idx_tm))),
                    "player_id": int(r.get("teammate_id", r.get("teammate_player_id", 0)) or 0),
                    "name": str(r.get("teammate_name", "")),
                    "nationality": str(r.get("teammate_nationality", "") or ""),
                    "position": str(r.get("teammate_position", "") or ""),
                    "peak_value_eur": int(
                        float(r.get("teammate_peak_value_eur", r.get("peak_value_eur", 0)) or 0)
                    ),
                    "image_url": str(r.get("teammate_image_url", r.get("image_url", "")) or ""),
                    "shared_clubs": _parse_shared_clubs(r.get("shared_clubs", [])),
                    "matches_together": int(r.get("matches_together", 0) or 0),
                }
            )

    if not teammates:
        # Numbered columns fallback (teammate_1_name .. teammate_10_name)
        for i in range(1, 11):
            prefix = f"teammate_{i}_"
            if f"{prefix}name" in first.index and pd.notna(first.get(f"{prefix}name")):
                teammates.append(
                    {
                        "round": i,
                        "player_id": int(
                            first.get(f"{prefix}player_id", first.get(f"{prefix}id", 0)) or 0
                        ),
                        "name": str(first.get(f"{prefix}name", "")),
                        "nationality": str(first.get(f"{prefix}nationality", "") or ""),
                        "position": str(first.get(f"{prefix}position", "") or ""),
                        "peak_value_eur": int(float(first.get(f"{prefix}peak_value_eur", 0) or 0)),
                        "image_url": str(first.get(f"{prefix}image_url", "") or ""),
                        "shared_clubs": _parse_shared_clubs(first.get(f"{prefix}shared_clubs", [])),
                        "matches_together": int(first.get(f"{prefix}matches_together", 0) or 0),
                    }
                )

    if not teammates:
        raise ValueError(f"No teammates found in puzzle #{sel_num}")

    return {
        "puzzle_num": int(sel_num),
        "main_player": main_player,
        "teammates": teammates,
    }


def generate_social_copy(
    puzzle_data: dict[str, Any], round_num: int = 5, lang: str = "en"
) -> dict[str, Any]:
    """Generates YouTube Shorts title (<95 chars), caption, and hashtags."""
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    p_num = puzzle_data.get("puzzle_num", 1)
    main_name = puzzle_data.get("main_player", {}).get(
        "name", "esta estrella" if norm_lang == "es" else "this star"
    )
    teammates = puzzle_data.get("teammates", [])
    idx = max(0, min(len(teammates) - 1, round_num - 1))
    tm = teammates[idx] if teammates else {}
    clubs = ", ".join(tm.get("shared_clubs", [])[:2]) or (
        "grandes clubes" if norm_lang == "es" else "top clubs"
    )

    from scripts.social_config import build_utm_url

    play_url = build_utm_url(
        source="instagram",
        medium="reels",
        campaign="teammates_daily",
        game_id="teammates",
        lang=norm_lang,
        content="es" if norm_lang == "es" else None,
    )

    if norm_lang == "es":
        title = f"¡ADIVINA al compañero de {main_name}! #{p_num} ⚽️ ({clubs}) #Shorts"
        if len(title) >= 95:
            title = f"¡ADIVINA al compañero de {main_name}! #{p_num} ⚽️ #Shorts"
        if len(title) >= 95:
            title = f"Adivina al Compañero #{p_num} ⚽️ #Shorts"
        hashtags = [
            f"#companeros_{p_num}",
            "#futbol",
            "#fútbol",
            "#quizdefutbol",
            "#triviafutbol",
            "#laliga",
            "#premierleague",
            "#championsleague",
            "#shorts",
            "#reels",
        ]
        caption = (
            f"ADIVINA AL COMPAÑERO #{p_num} ⚽️🤔\n\n"
            f"Jugador principal: {main_name}\n"
            f"Club(es) en común: {clubs}\n"
            f"Dificultad: Ronda {round_num}/10\n\n"
            f"¿Lo acertaste antes de que el contador llegara a 0? 👇 ¡Deja tu puntuación abajo!\n\n"
            f"🎮 Juega las 10 rondas diarias en {play_url} (enlace en la bio)\n\n"
            + " ".join(hashtags)
        )
        return {
            "youtube_title": title,
            "caption": caption,
            "hashtags": hashtags,
        }

    title = f"GUESS {main_name}'s Teammate! #{p_num} ⚽️ ({clubs}) #Shorts"
    if len(title) >= 95:
        title = f"GUESS {main_name}'s Teammate! #{p_num} ⚽️ #Shorts"
    if len(title) >= 95:
        title = f"Guess the Teammate #{p_num} ⚽️ #Shorts"

    hashtags = [
        f"#teammates_{p_num}",
        "#football",
        "#soccer",
        "#ballknowledge",
        "#footballquiz",
        "#premierleague",
        "#laliga",
        "#championsleague",
        "#shorts",
        "#reels",
    ]
    caption = (
        f"GUESS THE TEAMMATE #{p_num} ⚽️🤔\n\n"
        f"Main Player: {main_name}\n"
        f"Shared Club(s): {clubs}\n"
        f"Difficulty: Round {round_num}/10\n\n"
        f"Did you get it before the countdown hit 0? 👇 Drop your score below!\n\n"
        f"🎮 Play all 10 rounds daily on {play_url} (link in bio)!\n\n" + " ".join(hashtags)
    )
    return {
        "youtube_title": title,
        "caption": caption,
        "hashtags": hashtags,
    }


def _apply_circular_mask(
    img: Image.Image, border_color: tuple[int, int, int], border_width: int = 10
) -> Image.Image:
    """Crops portrait into a crisp circle with a glowing colored border."""
    w, h = img.size
    out = Image.new("RGBA", (w + border_width * 2, h + border_width * 2), (0, 0, 0, 0))
    draw = ImageDraw.Draw(out)
    draw.ellipse(
        (0, 0, w + border_width * 2 - 1, h + border_width * 2 - 1), fill=(*border_color, 255)
    )

    mask = Image.new("L", (w, h), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.ellipse((0, 0, w - 1, h - 1), fill=255)

    circ = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    circ.paste(img.convert("RGBA"), (0, 0), mask)
    out.alpha_composite(circ, (border_width, border_width))
    return out


_DIM_OVERLAY: Image.Image | None = None


def _get_dim_overlay() -> Image.Image:
    global _DIM_OVERLAY
    if _DIM_OVERLAY is None:
        _DIM_OVERLAY = Image.new("RGBA", (WIDTH, HEIGHT), rgba(PITCH_BLACK_RGB, 145))
    return _DIM_OVERLAY


def _get_cached_circular_portrait(
    portrait_img: Image.Image | None,
    border_col: tuple[int, int, int],
    render_cache: dict[str, Any] | None = None,
) -> Image.Image | None:
    if portrait_img is None:
        return None
    cache_key = f"circ_portrait_{id(portrait_img)}_{border_col}"
    if render_cache is not None and cache_key in render_cache:
        return render_cache[cache_key]
    resized_key = f"resized_portrait_{id(portrait_img)}"
    if render_cache is not None and resized_key in render_cache:
        resized = render_cache[resized_key]
    else:
        resized = portrait_img.resize((320, 320), Image.Resampling.LANCZOS)
        if render_cache is not None:
            render_cache[resized_key] = resized
    circ_portrait = _apply_circular_mask(resized, border_col, border_width=8)
    if render_cache is not None:
        render_cache[cache_key] = circ_portrait
    return circ_portrait


def _build_teammates_static_overlay(
    phase: str,
    main_name: str,
    round_num: int,
    tier_label: str,
    tier_color: tuple[int, int, int],
    clubs_text: str,
    tm_name: str,
    peak_val_str: str,
    circ_portrait: Image.Image | None,
    lang: str = "en",
) -> Image.Image:
    """Builds the static RGBA UI overlay (cards, portrait, typography) inside 1080x1920 safe zones."""
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    show_clue = phase != "intro"
    show_countdown = phase == "countdown"
    show_reveal = phase == "reveal"

    overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw_ol = ImageDraw.Draw(overlay)

    # Horizontal bounds for lower cards (strictly left of right rail x <= 920)
    lower_x0 = 60
    lower_x1 = SAFE_RIGHT - 12  # 908 <= 920
    lower_cx = (lower_x0 + lower_x1) // 2  # 484

    # Top Hook Card (strictly below SAFE_TOP = 240)
    draw_ol.rounded_rectangle(
        (60, SAFE_TOP + 8, WIDTH - 60, SAFE_TOP + 178),
        radius=26,
        fill=rgba(DEEP_CHARCOAL_RGB, 232),
        outline=rgba(PITCH_NEON_RGB, 225),
        width=4,
    )

    # Difficulty Pill
    draw_ol.rounded_rectangle(
        (220, SAFE_TOP + 194, WIDTH - 220, SAFE_TOP + 256),
        radius=22,
        fill=rgba(DEEP_CHARCOAL_RGB, 230),
        outline=(*tier_color, 255),
        width=3,
    )

    if show_clue:
        # Shared Clubs Hint Pill (y = 868..1018, x <= 908)
        draw_ol.rounded_rectangle(
            (lower_x0, 868, lower_x1, 1018),
            radius=24,
            fill=rgba(DEEP_CHARCOAL_RGB, 232),
            outline=rgba(PITCH_NEON_RGB, 210),
            width=3,
        )

    if show_countdown:
        # Static Countdown Banner + Progress Bar Background Track (y = 1038..1265, x <= 908)
        draw_ol.rounded_rectangle(
            (lower_x0, 1038, lower_x1, 1265),
            radius=26,
            fill=rgba(DEEP_CHARCOAL_RGB, 238),
            outline=rgba(PITCH_NEON_RGB, 235),
            width=4,
        )
        draw_ol.rounded_rectangle(
            (120, 1220, 848, 1242), radius=11, fill=rgba(PITCH_BLACK_RGB, 220)
        )

    if show_reveal:
        # Reveal Card (Teammate Name + Peak Value, y = 1038..1265, x <= 908)
        draw_ol.rounded_rectangle(
            (lower_x0, 1038, lower_x1, 1265),
            radius=28,
            fill=rgba(DEEP_CHARCOAL_RGB, 242),
            outline=rgba(PITCH_NEON_RGB, 255),
            width=5,
        )

    # Bottom CTA Pill (strictly above SAFE_BOTTOM = 1520 & left of SAFE_RIGHT = 920)
    draw_ol.rounded_rectangle(
        (lower_x0, SAFE_BOTTOM - 200, lower_x1, SAFE_BOTTOM - 20),
        radius=24,
        fill=rgba(DEEP_CHARCOAL_RGB, 235),
        outline=rgba(PITCH_NEON_RGB, 215),
        width=3,
    )

    # Composite circular portrait in center (Y=512..848)
    if show_clue and circ_portrait is not None:
        px = (WIDTH - circ_portrait.width) // 2
        py = 512
        overlay.alpha_composite(circ_portrait, (px, py))

    draw = ImageDraw.Draw(overlay)

    # Header Texts
    draw_text_with_outline_and_shadow(
        draw,
        (WIDTH // 2, SAFE_TOP + 62),
        "ADIVINA AL COMPAÑERO" if norm_lang == "es" else "GUESS THE TEAMMATE",
        font=get_font(54 if norm_lang == "es" else 56, bold=True, role="headline"),
        fill_color=TEXT_CRISP_RGB,
        stroke_width=6,
    )
    main_label = f"Jugó con: {main_name}" if norm_lang == "es" else f"Played with: {main_name}"
    main_fs = calculate_adaptive_font_size(main_label, max_width=860, base_size=42, min_size=26)
    draw_text_with_outline_and_shadow(
        draw,
        (WIDTH // 2, SAFE_TOP + 132),
        main_label,
        font=get_font(main_fs, bold=True, role="ui"),
        fill_color=PITCH_NEON_RGB,
        stroke_width=4,
    )

    # Difficulty Badge Text
    round_label = (
        f"RONDA {round_num}/10  •  {tier_label}"
        if norm_lang == "es"
        else f"ROUND {round_num}/10  •  {tier_label}"
    )
    draw_text_with_outline_and_shadow(
        draw,
        (WIDTH // 2, SAFE_TOP + 225),
        round_label,
        font=get_font(30, bold=True, role="ui"),
        fill_color=tier_color,
        stroke_width=4,
    )

    if not show_clue:
        draw_text_with_outline_and_shadow(
            draw,
            (WIDTH // 2, 760),
            "¿QUIÉN ES ESTE CRACK?" if norm_lang == "es" else "WHO IS THIS BALLER?",
            font=get_font(58 if norm_lang == "es" else 60, bold=True, role="headline"),
            fill_color=TEXT_CRISP_RGB,
            stroke_width=6,
        )
    else:
        # Shared Clubs Hint
        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 908),
            "CLUB(ES) EN COMÚN" if norm_lang == "es" else "SHARED CLUB(S)",
            font=get_font(28, bold=True, role="ui"),
            fill_color=PITCH_NEON_RGB,
            stroke_width=4,
        )
        clubs_fs = calculate_adaptive_font_size(
            clubs_text, max_width=780, base_size=40, min_size=24
        )
        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 970),
            clubs_text,
            font=get_font(clubs_fs, bold=True, role="ui"),
            fill_color=TEXT_CRISP_RGB,
            stroke_width=4,
        )

    if show_countdown:
        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 1082),
            "¡SUELTA TU RESPUESTA!" if norm_lang == "es" else "LOCK IN YOUR GUESS!",
            font=get_font(32, bold=True, role="ui"),
            fill_color=PITCH_NEON_RGB,
            stroke_width=4,
        )

    if show_reveal:
        name_fs = calculate_adaptive_font_size(tm_name, max_width=780, base_size=56, min_size=28)
        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 1118),
            tm_name,
            font=get_font(name_fs, bold=True, role="headline"),
            fill_color=PITCH_NEON_RGB,
            stroke_width=6,
        )
        draw_text_with_outline_and_shadow(
            draw,
            (lower_cx, 1205),
            f"Valor Máximo: {peak_val_str}"
            if norm_lang == "es"
            else f"Peak Market Value: {peak_val_str}",
            font=get_font(36, bold=True, role="data"),
            fill_color=TEXT_CRISP_RGB,
            stroke_width=4,
        )

    # Bottom CTA (strictly inside y <= 1520 & x <= 920)
    draw_text_with_outline_and_shadow(
        draw,
        (lower_cx, SAFE_BOTTOM - 140),
        "JUEGA LAS 10 RONDAS DIARIAS" if norm_lang == "es" else "PLAY ALL 10 ROUNDS DAILY",
        font=get_font(34 if norm_lang == "es" else 36, bold=True, role="headline"),
        fill_color=TEXT_CRISP_RGB,
        stroke_width=4,
    )
    draw_text_with_outline_and_shadow(
        draw,
        (lower_cx, SAFE_BOTTOM - 72),
        "PLAYMAKER.BEST/ES  •  TRIVIA DIARIA"
        if norm_lang == "es"
        else "PLAYMAKER.BEST  •  DAILY TRIVIA",
        font=get_font(28 if norm_lang == "es" else 30, bold=True, role="ui"),
        fill_color=PITCH_NEON_RGB,
        stroke_width=4,
    )

    return overlay


def render_teammates_frame(
    bg_image: Any,
    puzzle_data: dict[str, Any],
    portrait_img: Image.Image,
    round_num: int = 5,
    frame_idx: int = 0,
    total_frames: int = 315,
    lang: str = "en",
    render_cache: dict[str, Any] | None = None,
    caption_text: str | None = None,
    caption_cache: dict[Any, Image.Image] | None = None,
) -> Image.Image:
    """
    Renders a single 1080x1920 frame for the Teammates Short:
    - Phase 1 (0.00 - 0.20): Hook ("GUESS THE TEAMMATE" + Main Player)
    - Phase 2 (0.20 - 0.45): Teammate Photo + Shared Club(s) + Difficulty Tier
    - Phase 3 (0.45 - 0.72): 3-2-1 Countdown Timer
    - Phase 4 (0.72 - 1.00): Reveal (Teammate Name + Peak Market Value) + CTA
    """
    dim_overlay = _get_dim_overlay()
    if bg_image is None:
        if render_cache is not None and "dimmed_fallback_bg" in render_cache:
            base = render_cache["dimmed_fallback_bg"]
        else:
            base = Image.alpha_composite(create_fallback_background(WIDTH, HEIGHT), dim_overlay)
            if render_cache is not None:
                render_cache["dimmed_fallback_bg"] = base
    elif isinstance(bg_image, np.ndarray):
        if bg_image.shape[:2] != (HEIGHT, WIDTH):
            bg_image = center_crop_and_fill(bg_image, WIDTH, HEIGHT)
        base = Image.alpha_composite(
            Image.fromarray(cv2.cvtColor(bg_image, cv2.COLOR_BGR2RGB)).convert("RGBA"),
            dim_overlay,
        )
    elif isinstance(bg_image, Image.Image):
        if (
            render_cache is not None
            and "fallback_bg_id" in render_cache
            and id(bg_image) == render_cache["fallback_bg_id"]
            and "dimmed_fallback_bg" in render_cache
        ):
            base = render_cache["dimmed_fallback_bg"]
        else:
            base_raw = bg_image.convert("RGBA")
            if base_raw.size != (WIDTH, HEIGHT):
                base_raw = center_crop_and_fill_pil(base_raw, WIDTH, HEIGHT)
            base = Image.alpha_composite(base_raw, dim_overlay)
            if (
                render_cache is not None
                and "fallback_bg_id" in render_cache
                and id(bg_image) == render_cache["fallback_bg_id"]
            ):
                render_cache["dimmed_fallback_bg"] = base
    else:
        base = Image.alpha_composite(create_fallback_background(WIDTH, HEIGHT), dim_overlay)

    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    progress = frame_idx / max(1, total_frames - 1)
    main_player = puzzle_data.get("main_player", {})
    main_name = main_player.get("name", "Mystery Star")
    teammates = puzzle_data.get("teammates", [])
    idx = max(0, min(len(teammates) - 1, round_num - 1))
    tm = teammates[idx] if teammates else {}

    tm_name = tm.get("name", "Jugador Desconocido" if norm_lang == "es" else "Unknown Player")
    shared_clubs = tm.get("shared_clubs", [])
    clubs_text = (
        ", ".join(shared_clubs[:3])
        if shared_clubs
        else ("Mismo Club" if norm_lang == "es" else "Same Club")
    )
    if len(shared_clubs) > 3:
        clubs_text += f" +{len(shared_clubs) - 3}"
    peak_val_str = format_market_value(tm.get("peak_value_eur", 0))
    tier_label, tier_color = get_difficulty_tier(round_num, lang=norm_lang)

    # Determine discrete visual phase
    show_clue = progress >= 0.15
    show_countdown = 0.45 <= progress < 0.72
    show_reveal = progress >= 0.72
    if not show_clue:
        phase = "intro"
    elif show_reveal:
        phase = "reveal"
    elif show_countdown:
        phase = "countdown"
    else:
        phase = "clue"

    overlay_key = f"phase_overlay_{phase}_{norm_lang}"
    static_overlay = render_cache.get(overlay_key) if render_cache is not None else None
    if static_overlay is None:
        circ_portrait = None
        if show_clue and portrait_img is not None:
            border_col = PITCH_NEON_RGB if show_reveal else tier_color
            circ_portrait = _get_cached_circular_portrait(
                portrait_img, border_col, render_cache=render_cache
            )
        static_overlay = _build_teammates_static_overlay(
            phase=phase,
            main_name=main_name,
            round_num=round_num,
            tier_label=tier_label,
            tier_color=tier_color,
            clubs_text=clubs_text,
            tm_name=tm_name,
            peak_val_str=peak_val_str,
            circ_portrait=circ_portrait,
            lang=norm_lang,
        )
        if render_cache is not None:
            render_cache[overlay_key] = static_overlay

    base = Image.alpha_composite(base, static_overlay)

    if show_countdown:
        draw = ImageDraw.Draw(base)
        cd_frac = (progress - 0.45) / 0.27
        bar_w = int(728 * max(0.0, min(1.0, 1.0 - cd_frac)))
        if bar_w > 12:
            draw.rounded_rectangle(
                (120, 1220, 120 + bar_w, 1242), radius=11, fill=rgba(PITCH_NEON_RGB, 255)
            )
        cd_num = 3 - min(2, int(cd_frac * 3))
        draw_text_with_outline_and_shadow(
            draw,
            (484, 1158),
            str(cd_num),
            font=get_font(80, bold=True, role="headline"),
            fill_color=TEXT_CRISP_RGB,
            stroke_width=6,
        )

    if caption_text:
        base = draw_caption_overlay(
            base,
            caption_text,
            cache=caption_cache,
            safe_x=(60, SAFE_RIGHT - 12),
            safe_y=(1268, SAFE_BOTTOM - 205),
            font_size=32,
            min_font_size=22,
            max_lines=2,
            padding_x=24,
            padding_y=10,
            line_spacing=6,
        )

    return base


async def _synthesize_teammates_voice(
    puzzle_data: dict[str, Any],
    round_num: int,
    duration: float,
    temp_dir: str,
    lang: str = "en",
) -> tuple[str | None, list[dict[str, Any]]]:
    """
    Concurrently synthesizes TTS cues via pre_synthesize_voice_script, returning
    (master_voice_wav_path, resolved_caption_schedule).
    """
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    main_name = puzzle_data.get("main_player", {}).get(
        "name", "esta estrella" if norm_lang == "es" else "this star"
    )
    teammates = puzzle_data.get("teammates", [])
    idx = max(0, min(len(teammates) - 1, round_num - 1))
    tm = teammates[idx] if teammates else {}
    tm_name = tm.get("name", "")
    clubs = ", ".join(tm.get("shared_clubs", [])[:2]) or (
        "el mismo club" if norm_lang == "es" else "the same club"
    )

    if norm_lang == "es":
        cue_specs = [
            ("intro", f"¡Adivina al compañero de {main_name}!", 0.15),
            ("clue", f"Jugaron juntos en {clubs}.", duration * 0.22),
            ("reveal", f"¡Es {tm_name}!" if tm_name else "¡Hora de revelar!", duration * 0.72),
        ]
    else:
        cue_specs = [
            ("intro", f"Guess {main_name}'s teammate!", 0.15),
            ("clue", f"They played together at {clubs}.", duration * 0.22),
            ("reveal", f"It's {tm_name}!" if tm_name else "Reveal time!", duration * 0.72),
        ]
    script_dict = {key: txt for key, txt, _ in cue_specs if txt}
    if norm_lang != "en":
        synthesized = await pre_synthesize_voice_script(script_dict, temp_dir, lang=norm_lang)
    else:
        synthesized = await pre_synthesize_voice_script(script_dict, temp_dir)

    cue_placements = []
    meta_by_wav: dict[str, tuple[str, str]] = {}
    for key, txt, ts in cue_specs:
        info = synthesized.get(key)
        if not info:
            continue
        wav_path = info.get("wav_path")
        if wav_path and os.path.exists(wav_path):
            cue_placements.append((wav_path, ts))
            meta_by_wav[wav_path] = (key, info.get("text") or txt)

    if not cue_placements:
        return None, []

    voice_wav = os.path.join(temp_dir, "voice_master.wav")
    res_wav, resolved_timeline = generate_narration_audio_track_from_cues(
        cue_placements, duration, voice_wav, return_timeline=True
    )
    caption_schedule: list[dict[str, Any]] = []
    for entry in resolved_timeline:
        key, txt = meta_by_wav.get(entry.get("wav_path", ""), ("", ""))
        caption_schedule.append({**entry, "key": key, "text": txt})
    return res_wav, caption_schedule


def render_teammates_video(
    puzzle_data: dict[str, Any],
    output_path: str,
    round_num: int = 5,
    bg_clip: str | None = None,
    audio_path: str | None = None,
    duration: float = DURATION_SEC,
    fps: int = FPS,
    no_tts: bool = False,
    offline_portrait: bool = False,
    lang: str = "en",
) -> str:
    """
    Renders 1080x1920 vertical MP4 for the Teammates puzzle with SFX & optional TTS.
    """
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    total_frames = max(1, int(round(duration * fps)))
    teammates = puzzle_data.get("teammates", [])
    idx = max(0, min(len(teammates) - 1, round_num - 1))
    tm = teammates[idx] if teammates else {}

    # 1. Portrait download/cache (with placeholder fallback)
    if offline_portrait:
        portrait_img = create_placeholder_portrait(tm.get("name", ""), size=440)
    else:
        portrait_img = download_or_cache_portrait(
            tm.get("image_url", ""),
            player_id=tm.get("player_id"),
            player_name=tm.get("name", ""),
            size=440,
        )

    # 2. Optional B-roll clip
    cap = None
    if bg_clip is None and select_broll_clip is not None:
        try:
            bg_clip = select_broll_clip(game_id="teammates")
        except Exception:
            bg_clip = None

    if bg_clip and os.path.exists(bg_clip):
        cap = cv2.VideoCapture(bg_clip)
        if not cap.isOpened():
            cap = None

    out_dir = os.path.dirname(os.path.abspath(output_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    with tempfile.TemporaryDirectory() as temp_dir:
        # 3. Build SFX + optional TTS audio track before opening FFmpeg pipe
        voice_wav = None
        caption_schedule: list[dict[str, Any]] = []
        if not no_tts:
            try:
                voice_wav, caption_schedule = asyncio.run(
                    _synthesize_teammates_voice(
                        puzzle_data, round_num, duration, temp_dir, lang=norm_lang
                    )
                )
            except Exception as e:
                print(f"⚠️ TTS unavailable, falling back to SFX only: {e}")
                voice_wav = None
                caption_schedule = []

        sfx_events = [
            ("whoosh", 0.05),
            ("whoosh", duration * 0.15),
            ("sub_drop", duration * 0.44),
            ("tick_3", duration * 0.45),
            ("tick_2", duration * 0.54),
            ("tick_1", duration * 0.63),
            ("correct", duration * 0.72),
        ]
        music_bed = audio_path if (audio_path and os.path.exists(audio_path)) else None
        if music_bed is None and select_audio_track is not None:
            music_bed = select_audio_track(game_id="teammates")

        master_wav = os.path.join(temp_dir, "master_audio.wav")
        build_audio_track(
            sfx_events,
            duration,
            master_wav,
            voice_wav_path=voice_wav,
            music_bed_path=music_bed,
        )

        # 4. Stream raw RGB frames directly into single-pass H.264/AAC FFmpeg pipe
        cmd = build_rawvideo_pipe_cmd(
            output_path,
            width=WIDTH,
            height=HEIGHT,
            fps=fps,
            audio_input=master_wav,
            loop_audio=False,
            faststart=True,
            ffmpeg_exe=FFMPEG_EXE,
        )
        fallback_bg = create_fallback_background(WIDTH, HEIGHT)
        render_cache: dict[str, Any] = {"fallback_bg_id": id(fallback_bg)}
        caption_cache: dict[Any, Image.Image] = {}
        try:
            with open_rawvideo_ffmpeg_pipe(cmd) as pipe_stdin:
                for f_idx in range(total_frames):
                    bg_frame = fallback_bg
                    if cap is not None:
                        ret, frame = cap.read()
                        if not ret:
                            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                            ret, frame = cap.read()
                        if ret and frame is not None:
                            bg_frame = frame

                    active_caption = get_active_caption_text(caption_schedule, f_idx / fps)
                    pil_frame = render_teammates_frame(
                        bg_frame,
                        puzzle_data,
                        portrait_img=portrait_img,
                        round_num=round_num,
                        frame_idx=f_idx,
                        total_frames=total_frames,
                        lang=norm_lang,
                        render_cache=render_cache,
                        caption_text=active_caption,
                        caption_cache=caption_cache,
                    )
                    pipe_stdin.write(pil_frame.convert("RGB").tobytes())
        finally:
            if cap is not None:
                cap.release()

    if not os.path.exists(output_path) or os.path.getsize(output_path) == 0:
        raise RuntimeError(f"Failed to generate MP4 at {output_path}")

    print(f"✅ Rendered Teammates Short: {output_path} ({os.path.getsize(output_path):,} bytes)")
    return output_path


def main():
    parser = argparse.ArgumentParser(description="Render 'Teammates' 9:16 Vertical Video Short")
    parser.add_argument("--puzzle-num", type=int, default=None, help="1-indexed puzzle number")
    parser.add_argument("--date", type=str, default=None, help="Target date YYYY-MM-DD")
    parser.add_argument(
        "--round", type=int, default=5, help="Teammate round to feature (1-10, default 5)"
    )
    parser.add_argument("--output", type=str, default=None, help="Output MP4 file path")
    parser.add_argument("--bg", type=str, default=None, help="Optional custom B-roll clip path")
    parser.add_argument(
        "--duration", type=float, default=DURATION_SEC, help="Video duration in seconds"
    )
    parser.add_argument("--fps", type=int, default=FPS, help="Frames per second (default 30)")
    parser.add_argument(
        "--no-tts", action="store_true", help="Disable edge-tts narration (fast / offline mode)"
    )
    parser.add_argument(
        "--fast", action="store_true", help="Fast test mode (2.0s duration, no TTS, no B-roll)"
    )
    parser.add_argument(
        "--lang",
        type=str,
        default="en",
        choices=["en", "es"],
        help="Language for on-screen text, captions, and narration (en or es)",
    )
    parser.add_argument(
        "--audio", type=str, default=None, help="Optional custom background music WAV path"
    )
    parser.add_argument(
        "--preview", action="store_true", help="Render single preview JPEG instead of MP4"
    )
    args = parser.parse_args()

    puzzle = load_teammates_puzzle(puzzle_num=args.puzzle_num, date_str=args.date)
    social = generate_social_copy(puzzle, round_num=args.round, lang=args.lang)
    print(f"🎯 Loaded Teammates Puzzle #{puzzle['puzzle_num']}: {puzzle['main_player']['name']}")
    print(f"📺 YouTube Title: {social['youtube_title']}")

    if args.preview:
        lang_suffix = "_es" if args.lang == "es" else ""
        out_img = args.output or f"preview_teammates_{puzzle['puzzle_num']}{lang_suffix}.jpg"
        teammates = puzzle.get("teammates", [])
        tm = teammates[max(0, min(len(teammates) - 1, args.round - 1))]
        portrait = download_or_cache_portrait(
            tm.get("image_url", ""), player_id=tm.get("player_id"), player_name=tm.get("name", "")
        )
        frame = render_teammates_frame(
            None,
            puzzle,
            portrait,
            round_num=args.round,
            frame_idx=240,
            total_frames=315,
            lang=args.lang,
        )
        frame.convert("RGB").save(out_img, quality=95)
        print(f"📸 Preview saved to {out_img}")
        return

    output_path = args.output
    if not output_path:
        out_dir = os.path.join(BASE_DIR, "output")
        os.makedirs(out_dir, exist_ok=True)
        lang_suffix = "_es" if args.lang == "es" else ""
        output_path = os.path.join(
            out_dir, f"teammates_puzzle_{puzzle['puzzle_num']}_r{args.round}{lang_suffix}.mp4"
        )

    dur = 2.0 if args.fast else args.duration
    no_tts = True if args.fast else args.no_tts
    bg = "" if args.fast else args.bg

    render_teammates_video(
        puzzle_data=puzzle,
        output_path=output_path,
        round_num=args.round,
        bg_clip=bg,
        audio_path=args.audio,
        duration=dur,
        fps=args.fps,
        no_tts=no_tts,
        lang=args.lang,
    )


if __name__ == "__main__":
    main()

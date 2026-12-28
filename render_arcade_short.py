#!/usr/bin/env python3
"""
Playmaker Arcade Video Generator (9:16 Vertical Video).
Renders high-octane sports broadcast HUD shorts for Instagram Reels, YouTube Shorts, and TikTok.
Directly composes 1080x1920 frames using Pillow, NumPy, OpenCV, and FFmpeg with official club badges.
"""

import os
import sys
import re
import math
import datetime
import asyncio
import tempfile
from PIL import Image, ImageDraw

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from scripts.audio_manager import select_audio_track
from scripts.badge_manager import get_club_badge, normalize_club_name
from scripts.render_helpers import (
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    draw_fitted_text,
    fit_text_to_box,
    get_font,
    open_rawvideo_ffmpeg_pipe,
)
from scripts.schedule_resolver import resolve_game_puzzle_ids
from scripts.social_uploader_utils import (
    get_operational_date,
    normalize_lang as _normalize_lang,
)
from audio_sfx import build_audio_track
from scripts.brand_tokens import (
    SLATE_CARD_RGB,
    MUTED_SLATE_RGB,
    DEEP_SLATE_RGB,
    DARK_EMERALD_RGB,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    SAFE_TOP,
    TEXT_CRISP_RGB,
    rgba,
)

WIDTH = 1080
HEIGHT = 1920
FPS = 30
BASE_TOTAL_DURATION = 19.0

# Canonical Pitch Neon brand colors
DEEP_SLATE = DEEP_SLATE_RGB  # #0E0E0E
SLATE_CARD = SLATE_CARD_RGB  # #131313
TEXT_CRISP = TEXT_CRISP_RGB  # #E5E2E1
MUTED_SLATE = MUTED_SLATE_RGB  # #A3A3A3
WHITE = TEXT_CRISP_RGB

# Safe-zone layout coordinates (1080x1920)
HEADER_Y = SAFE_TOP  # 240
HEADER_HEIGHT = 200
CARD_X = 60
CARD_WIDTH = 860  # x1 = 920 <= SAFE_RIGHT
CARD_STAGE_1_Y = 450
CARD_STAGE_2_Y = 635
CARD_MYSTERY_Y = 825
CTA_HEIGHT = 220
CTA_Y = SAFE_BOTTOM - CTA_HEIGHT  # 1300 (bottom = 1520 <= SAFE_BOTTOM)


def format_fee(fee):
    try:
        val = float(fee)
        if val >= 1_000_000:
            m = val / 1_000_000.0
            return f"€{m:.1f}M" if m % 1 != 0 else f"€{int(m)}M"
        elif val >= 1_000:
            return f"€{int(val / 1000)}K"
        return f"€{int(val)}"
    except Exception:
        return str(fee)


def create_stadium_background(width=WIDTH, height=HEIGHT):
    """Creates a sleek, atmospheric Pitch Black sports stadium background."""
    img = Image.new("RGBA", (width, height), rgba(DEEP_SLATE_RGB, 255))
    draw = ImageDraw.Draw(img)

    # Vertical Pitch Black -> Deep Charcoal gradient with subtle turf tint at bottom
    for y in range(height):
        ratio = y / height
        r = int(14 + 5 * ratio)
        g = int(14 + 14 * (ratio**1.8))
        b = int(14 + 5 * (1 - ratio))
        draw.line([(0, y), (width, y)], fill=(r, g, b, 255))

    # Stadium floodlight beams from top corners (Pitch Neon atmospheric wash)
    beam_layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(beam_layer)
    bdraw.polygon(
        [(0, 0), (int(width * 0.45), height), (0, height)], fill=rgba(DARK_EMERALD_RGB, 10)
    )
    bdraw.polygon(
        [(width, 0), (width, height), (int(width * 0.55), height)], fill=rgba(DARK_EMERALD_RGB, 12)
    )

    # Pitch line arcs at bottom
    bdraw.arc(
        [int(width * 0.1), height - 260, int(width * 0.9), height + 400],
        start=180,
        end=360,
        fill=rgba(TEXT_CRISP_RGB, 20),
        width=3,
    )
    bdraw.line([(0, height - 140), (width, height - 140)], fill=rgba(TEXT_CRISP_RGB, 22), width=3)

    img = Image.alpha_composite(img, beam_layer)
    return img


def draw_player_silhouette(size=(220, 240)):
    """Generates a clean athletic player silhouette with subtle Pitch Neon edge glow."""
    w, h = size
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im)

    center_x = w // 2
    head_r = int(w * 0.22)
    head_cy = int(h * 0.30)
    draw.ellipse(
        [center_x - head_r, head_cy - head_r, center_x + head_r, head_cy + head_r],
        fill=(28, 28, 28, 240),
    )

    torso_top = int(h * 0.48)
    draw.chord(
        [int(w * 0.05), torso_top, int(w * 0.95), int(h * 1.3)],
        start=180,
        end=360,
        fill=(28, 28, 28, 240),
    )

    draw.ellipse(
        [center_x - head_r, head_cy - head_r, center_x + head_r, head_cy + head_r],
        outline=rgba(DARK_EMERALD_RGB, 110),
        width=2,
    )
    return im


def render_transfer_card(
    from_club,
    to_club,
    fee_str,
    player_name=None,
    rank=None,
    is_mystery=False,
    mystery_countdown=None,
    card_width=CARD_WIDTH,
    card_height=170,
    lang="en",
):
    """
    Renders an individual glassmorphism transfer card with official club crests.
    """
    norm_lang = _normalize_lang(lang)
    is_es = norm_lang == "es"
    is_pt = norm_lang == "pt"
    card = Image.new("RGBA", (card_width, card_height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(card)

    bg_fill = rgba(SLATE_CARD_RGB, 240) if not is_mystery else rgba(DEEP_SLATE_RGB, 246)
    border_color = rgba(DARK_EMERALD_RGB, 190) if not is_mystery else (255, 215, 0, 230)
    border_width = 3 if not is_mystery else 4

    # Card background
    draw.rounded_rectangle(
        [0, 0, card_width, card_height],
        radius=24,
        fill=bg_fill,
        outline=border_color,
        width=border_width,
    )

    # Rank badge on top left corner
    if rank is not None:
        badge_w, badge_h = 70, 42
        badge_fill = rgba(DARK_EMERALD_RGB, 245) if not is_mystery else (255, 215, 0, 255)
        badge_text_color = rgba(DEEP_SLATE_RGB, 255)
        draw.rounded_rectangle([18, 6, 18 + badge_w, 6 + badge_h], radius=12, fill=badge_fill)
        font_rank = get_font(26, bold=True, role="ui")
        draw.text((53, 27), f"#{rank}", fill=badge_text_color, font=font_rank, anchor="mm")

    # Left: From Club Badge
    badge_size = (104, 104)
    from_badge = get_club_badge(from_club, size=badge_size)
    badge_y = (card_height - badge_size[1]) // 2
    card.alpha_composite(from_badge, (46, badge_y))

    # Right: To Club Badge
    to_badge = get_club_badge(to_club, size=badge_size)
    card.alpha_composite(to_badge, (card_width - 46 - badge_size[0], badge_y))

    # Center: Arrow & Transfer Fee
    center_x = card_width // 2
    font_fee = get_font(34, bold=True, role="data")
    draw.text((center_x, 48), fee_str, fill=rgba(TEXT_CRISP_RGB, 255), font=font_fee, anchor="mm")

    # Neon arrow
    arrow_y = 84
    arrow_color = rgba(DARK_EMERALD_RGB, 255) if not is_mystery else (255, 215, 0, 255)
    draw.line([(center_x - 55, arrow_y), (center_x + 45, arrow_y)], fill=arrow_color, width=5)
    draw.polygon(
        [(center_x + 40, arrow_y - 8), (center_x + 58, arrow_y), (center_x + 40, arrow_y + 8)],
        fill=arrow_color,
    )

    # Player Name or Mystery status
    font_player = get_font(34, bold=True, role="ui")
    if is_mystery:
        if mystery_countdown is not None and mystery_countdown > 0:
            secs = int(math.ceil(mystery_countdown))
            if is_es:
                status_text = f"⏱️ ADIVINA EN {secs}s..."
            elif is_pt:
                status_text = f"⏱️ ADIVINHE EM {secs}s..."
            else:
                status_text = f"⏱️ GUESS IN {secs}s..."
            status_color = (255, 215, 0, 255)
        else:
            if is_es:
                status_text = "❓ ¿QUIÉN ES EL NÚMERO UNO? ❓"
            elif is_pt:
                status_text = "❓ QUEM É O NÚMERO UM? ❓"
            else:
                status_text = "❓ WHO IS NUMBER ONE? ❓"
            status_color = rgba(DARK_EMERALD_RGB, 255)
        draw.text((center_x, 132), status_text, fill=status_color, font=font_player, anchor="mm")
    else:
        default_verified = "✔ VERIFICADO" if (is_es or is_pt) else "✔ VERIFIED"
        name_str = f"✔ {player_name.upper()}" if player_name else default_verified
        draw.text(
            (center_x, 132),
            name_str,
            fill=rgba(DARK_EMERALD_RGB, 255),
            font=font_player,
            anchor="mm",
        )

    return card


def _build_mystery_spotlight_card_base(
    from_club, to_club, fee_str, card_width=CARD_WIDTH, card_height=400, lang="en"
):
    """Pre-renders the static portion of the Mystery Centerpiece Card."""
    norm_lang = _normalize_lang(lang)
    is_es = norm_lang == "es"
    is_pt = norm_lang == "pt"
    card = Image.new("RGBA", (card_width, card_height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(card)

    # Pitch Neon pulsating outline on Deep Charcoal
    draw.rounded_rectangle(
        [0, 0, card_width, card_height],
        radius=30,
        fill=rgba(SLATE_CARD_RGB, 248),
        outline=rgba(DARK_EMERALD_RGB, 255),
        width=5,
    )

    # Badge: NUMBER 1 RECORD SIGNING
    draw.rounded_rectangle(
        [card_width // 2 - 200, 12, card_width // 2 + 200, 62],
        radius=16,
        fill=rgba(DARK_EMERALD_RGB, 255),
    )
    font_head = get_font(28, bold=True, role="ui")
    draw.text(
        (card_width // 2, 37),
        "🏆 #1 FICHAJE RÉCORD"
        if is_es
        else ("🏆 #1 CONTRATAÇÃO RECORDE" if is_pt else "🏆 #1 RECORD SIGNING"),
        fill=rgba(DEEP_SLATE_RGB, 255),
        font=font_head,
        anchor="mm",
    )

    # Club Badges
    badge_size = (122, 122)
    from_badge = get_club_badge(from_club, size=badge_size)
    to_badge = get_club_badge(to_club, size=badge_size)
    card.alpha_composite(from_badge, (44, 102))
    card.alpha_composite(to_badge, (card_width - 44 - badge_size[0], 102))

    # Center: Fee and Arrow
    center_x = card_width // 2
    font_fee = get_font(44, bold=True, role="data")
    draw.text((center_x, 112), fee_str, fill=rgba(TEXT_CRISP_RGB, 255), font=font_fee, anchor="mm")

    arrow_y = 148
    draw.line(
        [(center_x - 65, arrow_y), (center_x + 55, arrow_y)],
        fill=rgba(DARK_EMERALD_RGB, 255),
        width=6,
    )
    draw.polygon(
        [(center_x + 50, arrow_y - 10), (center_x + 72, arrow_y), (center_x + 50, arrow_y + 10)],
        fill=rgba(DARK_EMERALD_RGB, 255),
    )

    # Center Silhouette
    sil = draw_player_silhouette(size=(180, 185))
    card.alpha_composite(sil, (center_x - 90, 168))

    # Circular Countdown Timer Dial
    timer_cy = 266
    dial_r = 48
    draw.ellipse(
        [center_x - dial_r, timer_cy - dial_r, center_x + dial_r, timer_cy + dial_r],
        fill=rgba(DEEP_SLATE_RGB, 245),
        outline=rgba(DARK_EMERALD_RGB, 255),
        width=4,
    )

    # Bottom Mystery Teaser Text
    font_teaser = get_font(30, bold=True, role="headline")
    draw.text(
        (center_x, 366),
        "¿LO NOMBRAS ANTES DEL TIEMPO?"
        if is_es
        else ("ACERTA ANTES DO TEMPO ACABAR?" if is_pt else "CAN YOU NAME HIM BEFORE TIME OUT?"),
        fill=rgba(TEXT_CRISP_RGB, 255),
        font=font_teaser,
        anchor="mm",
    )

    return card


def render_mystery_spotlight_card(
    from_club,
    to_club,
    fee_str,
    countdown_sec,
    card_width=CARD_WIDTH,
    card_height=400,
    base_card=None,
    lang="en",
):
    """
    Renders the dramatic large Mystery Centerpiece Card with player silhouette,
    circular countdown dial, and glowing mystery aura.
    """
    if base_card is not None:
        card = base_card.copy()
    else:
        card = _build_mystery_spotlight_card_base(
            from_club, to_club, fee_str, card_width=card_width, card_height=card_height, lang=lang
        )

    # Dynamic Arc countdown
    if countdown_sec is not None:
        draw = ImageDraw.Draw(card)
        center_x = card_width // 2
        timer_cy = 266
        dial_r = 48
        rem_clamped = max(0.0, min(3.0, countdown_sec))
        frac = rem_clamped / 3.0
        angle = int(360 * frac)
        if angle > 0:
            draw.arc(
                [center_x - dial_r, timer_cy - dial_r, center_x + dial_r, timer_cy + dial_r],
                start=-90,
                end=-90 + angle,
                fill=rgba(TEXT_CRISP_RGB, 255),
                width=6,
            )

        display_sec = int(math.ceil(rem_clamped)) if rem_clamped > 0 else 0
        timer_text = f"{display_sec}s" if display_sec > 0 else "0s"
        font_timer = get_font(40, bold=True, role="headline")
        draw.text(
            (center_x, timer_cy - 2),
            timer_text,
            fill=rgba(DARK_EMERALD_RGB, 255),
            font=font_timer,
            anchor="mm",
        )

    return card


def render_career_step_card(
    step_num,
    from_club,
    to_club,
    fee_str,
    is_mystery=False,
    mystery_countdown=None,
    card_width=CARD_WIDTH,
    card_height=165,
    lang="en",
):
    """
    Renders a backwards career path card for Transfer Destination.
    """
    norm_lang = _normalize_lang(lang)
    is_es = norm_lang == "es"
    is_pt = norm_lang == "pt"
    card = Image.new("RGBA", (card_width, card_height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(card)

    bg_fill = rgba(SLATE_CARD_RGB, 240) if not is_mystery else rgba(DEEP_SLATE_RGB, 246)
    border_color = rgba(DARK_EMERALD_RGB, 195) if not is_mystery else (255, 215, 0, 240)
    draw.rounded_rectangle(
        [0, 0, card_width, card_height], radius=22, fill=bg_fill, outline=border_color, width=3
    )

    # Step indicator pill
    font_step = get_font(22, bold=True, role="ui")
    draw.rounded_rectangle([18, 12, 124, 48], radius=10, fill=rgba(DARK_EMERALD_RGB, 240))
    draw.text(
        (71, 30),
        f"PASO {step_num}" if is_es else (f"PASSO {step_num}" if is_pt else f"STEP {step_num}"),
        fill=rgba(DEEP_SLATE_RGB, 255),
        font=font_step,
        anchor="mm",
    )

    # Badges
    badge_size = (96, 96)
    to_badge = get_club_badge(to_club, size=badge_size)
    from_badge = get_club_badge(from_club, size=badge_size) if not is_mystery else None

    card.alpha_composite(to_badge, (44, 54))

    center_x = card_width // 2
    # Arrow
    draw.line([(center_x - 50, 92), (center_x + 40, 92)], fill=rgba(DARK_EMERALD_RGB, 255), width=5)
    draw.polygon(
        [(center_x - 50, 84), (center_x - 68, 92), (center_x - 50, 100)],
        fill=rgba(DARK_EMERALD_RGB, 255),
    )

    font_sub = get_font(22, bold=False, role="data")
    draw.text(
        (center_x, 58),
        "TRASPASADO DESDE"
        if is_es
        else ("TRANSFERIDO DE" if is_pt else "TRANSFERRED FROM"),
        fill=rgba(MUTED_SLATE_RGB, 255),
        font=font_sub,
        anchor="mm",
    )

    if is_mystery:
        draw.rounded_rectangle(
            [card_width - 150, 38, card_width - 36, 140],
            radius=16,
            fill=rgba(DARK_EMERALD_RGB, 35),
            outline=rgba(DARK_EMERALD_RGB, 240),
            width=3,
        )
        font_q = get_font(48, bold=True, role="headline")
        draw.text((card_width - 93, 89), "❓", font=font_q, anchor="mm")

        font_label = get_font(28, bold=True, role="ui")
        draw.text(
            (center_x, 128),
            "CLUB DE ORIGEN OCULTO"
            if is_es
            else ("CLUBE DE ORIGEM OCULTO" if is_pt else "MYSTERY ORIGIN CLUB"),
            fill=rgba(DARK_EMERALD_RGB, 255),
            font=font_label,
            anchor="mm",
        )
    else:
        card.alpha_composite(from_badge, (card_width - 44 - badge_size[0], 54))
        font_club = get_font(30, bold=True, role="ui")
        draw.text(
            (center_x, 128),
            normalize_club_name(from_club).upper(),
            fill=rgba(TEXT_CRISP_RGB, 255),
            font=font_club,
            anchor="mm",
        )

    return card


def render_top_header(title_text, subtitle_text="🔥 ONLY 1% CAN SOLVE THIS!"):
    """Renders the top Pitch Neon arcade title banner (composited at y >= SAFE_TOP)."""
    header = Image.new("RGBA", (WIDTH, HEADER_HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(header)

    # Top Banner Box
    bx0, by0, bx1, by1 = SAFE_LEFT, 12, WIDTH - SAFE_LEFT, HEADER_HEIGHT - 12
    draw.rounded_rectangle(
        [bx0, by0, bx1, by1],
        radius=24,
        fill=rgba(SLATE_CARD_RGB, 244),
        outline=rgba(DARK_EMERALD_RGB, 255),
        width=4,
    )

    # Subtitle pill (Pitch Neon with Pitch Black text)
    pill_w, pill_h = 460, 42
    pill_y0 = 132
    px0 = (WIDTH - pill_w) // 2
    draw.rounded_rectangle(
        [px0, pill_y0, px0 + pill_w, pill_y0 + pill_h],
        radius=12,
        fill=rgba(DARK_EMERALD_RGB, 255),
    )
    font_sub = get_font(22, bold=True, role="ui")
    draw.text(
        (WIDTH // 2, pill_y0 + pill_h // 2),
        subtitle_text,
        fill=rgba(DEEP_SLATE_RGB, 255),
        font=font_sub,
        anchor="mm",
    )

    # Title text fitted inside padded banner box (bx0 + 32 .. bx1 - 32) above subtitle pill
    title_max_w = (bx1 - 32) - (bx0 + 32)
    title_top = by0 + 10
    title_bottom = pill_y0 - 10
    title_max_h = title_bottom - title_top
    title_cy = (title_top + title_bottom) / 2.0

    fitted_title = fit_text_to_box(
        title_text.upper(),
        title_max_w,
        max_size=48,
        min_size=32,
        max_lines=2,
        max_height=title_max_h,
        line_spacing=6,
        bold=True,
        role="headline",
        center_x=WIDTH / 2.0,
        center_y=HEADER_Y + title_cy,
        enforce_right_rail=False,
    )
    draw_fitted_text(
        draw,
        fitted_title,
        (WIDTH / 2.0, title_cy),
        fill_color=rgba(TEXT_CRISP_RGB, 255),
        with_outline_and_shadow=False,
    )

    return header


def render_bottom_cta(lang="en"):
    """Renders the bottom high-contrast Pitch Neon CTA banner (clears y <= 1520 & x <= 920)."""
    norm_lang = _normalize_lang(lang)
    is_es = norm_lang == "es"
    is_pt = norm_lang == "pt"
    cta = Image.new("RGBA", (WIDTH, CTA_HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(cta)

    # CTA Button Box strictly left of right rail (x1 <= SAFE_RIGHT)
    bx0, by0, bx1, by1 = 60, 10, SAFE_RIGHT, 118
    cx = (bx0 + bx1) // 2
    draw.rounded_rectangle(
        [bx0, by0, bx1, by1],
        radius=24,
        fill=rgba(SLATE_CARD_RGB, 245),
        outline=rgba(DARK_EMERALD_RGB, 255),
        width=4,
    )

    font_cta = get_font(40, bold=True, role="headline")
    draw.text(
        (cx, 64),
        "👇 COMENTA TU RESPUESTA"
        if is_es
        else ("👇 COMENTE SUA RESPOSTA" if is_pt else "👇 COMMENT YOUR ANSWER"),
        fill=rgba(DARK_EMERALD_RGB, 255),
        font=font_cta,
        anchor="mm",
    )

    # Website link strictly above CTA_HEIGHT bottom
    font_url = get_font(28, bold=True, role="ui")
    draw.text(
        (cx, 152),
        f"playmaker.best/{norm_lang}" if norm_lang in ("es", "pt") else "playmaker.best",
        fill=rgba(TEXT_CRISP_RGB, 245),
        font=font_url,
        anchor="mm",
    )

    return cta


def load_game_payload(game_id, day_offset=0, target_date=None, day=None):
    """
    Loads the daily puzzle payload directly from the checked-in CSV datasets
    using `scripts/schedule_resolver.py` for the target date (or explicit `day` override).
    Never depends on stale checked-in `games/{game_id}.html` files.
    """
    if game_id not in ("top_transfers", "transfer_destination"):
        raise ValueError(f"Unsupported game_id: {game_id}")

    if day is not None:
        explicit_day = int(day)
        chrono_pnum, content_id = explicit_day, explicit_day
    else:
        base_date = get_operational_date(target_date)
        resolved_date = base_date + datetime.timedelta(days=int(day_offset or 0))
        chrono_pnum, content_id = resolve_game_puzzle_ids(game_id, target_date=resolved_date)
        if content_id is None:
            chrono_pnum, content_id = 1, 1
        elif chrono_pnum is None:
            chrono_pnum = content_id

    import fetch_daily

    if game_id == "top_transfers":
        data, _ = fetch_daily.load_top_transfers(content_id)
        if not data:
            raise ValueError(f"No top_transfers dataset row found for content_id={content_id}")
        target_name = data.get("name", "Unknown")
        mode = data.get("mode", "club")
        raw_transfers = data.get("transfers", [])
        sorted_transfers = sorted(
            raw_transfers, key=lambda x: float(x.get("transfer_fee", 0)), reverse=True
        )
        return {
            "game_id": "top_transfers",
            "chrono_pnum": int(chrono_pnum),
            "content_id": int(content_id),
            "target_name": target_name,
            "mode": mode,
            "transfers": sorted_transfers[:5],
        }

    data, _ = fetch_daily.load_transfer_destination(content_id)
    if not data:
        raise ValueError(f"No transfer_destination dataset row found for content_id={content_id}")
    target_player = data.get("player_name", "Mystery Player")
    return {
        "game_id": "transfer_destination",
        "chrono_pnum": int(chrono_pnum),
        "content_id": int(content_id),
        "target_name": target_player,
        "nationality": data.get("nationality", ""),
        "position": data.get("position", ""),
        "transfers": data.get("transfers", []),
    }


def build_arcade_timeline(game_id):
    """
    Builds the SFX timeline and total duration for an Arcade short.
    Returns (sfx_timeline, total_duration).
    """
    del game_id  # Preserved for signature compatibility across arcade modes
    sfx_timeline = [
        ("whoosh", 0.1),
        ("whoosh", 3.4),
        ("correct", 5.5),
        ("whoosh", 6.9),
        ("correct", 9.0),
        ("sub_drop", 10.4),
        ("tick_3", 13.0),
        ("tick_2", 14.0),
        ("tick_1", 15.0),
    ]
    return sfx_timeline, BASE_TOTAL_DURATION


async def render_arcade_video(
    game_id="top_transfers",
    output_path=None,
    force=False,
    lang="en",
    audio_path=None,
    day_offset=0,
    target_date=None,
    day=None,
):
    """
    Synthesizes the complete 1080x1920 MP4 video for game_id using direct canvas rendering.
    """
    norm_lang = _normalize_lang(lang)
    is_es = norm_lang == "es"
    is_pt = norm_lang == "pt"
    print(f"🎬 Initializing Arcade Video Synthesis for '{game_id}' [{norm_lang.upper()}]...")
    payload = load_game_payload(game_id, day_offset=day_offset, target_date=target_date, day=day)
    target_name = payload["target_name"]
    resolved_date = get_operational_date(target_date) + datetime.timedelta(
        days=int(day_offset or 0)
    )
    date_str = resolved_date.strftime("%Y-%m-%d")

    if not output_path:
        sanitized = re.sub(r"[^\w\-]", "", target_name.replace(" ", "_"))
        lang_suffix = f"_{norm_lang}" if norm_lang in ("es", "pt") else ""
        output_path = os.path.join(
            BASE_DIR, f"output_arcade_{game_id}_{sanitized}_{date_str}{lang_suffix}.mp4"
        )

    if not force and os.path.exists(output_path) and os.path.getsize(output_path) > 1000000:
        print(f"⚡ Video already exists: {output_path}. Skipping.")
        return output_path

    with tempfile.TemporaryDirectory(prefix=f"arcade_{game_id}_") as temp_dir:
        # 1. Build composite SFX + background music audio track
        sfx_timeline, TOTAL_DURATION = build_arcade_timeline(game_id)
        TOTAL_FRAMES = int(math.ceil(TOTAL_DURATION * FPS))

        music_bed = audio_path if (audio_path and os.path.exists(audio_path)) else None
        if music_bed is None:
            music_bed = select_audio_track(game_id=game_id)

        master_audio_wav = os.path.join(temp_dir, "master_audio.wav")
        build_audio_track(
            sfx_timeline,
            TOTAL_DURATION,
            master_audio_wav,
            music_bed_path=music_bed,
        )

        # 2. Render Video Frames directly into single-pass FFmpeg pipe
        print(f"🖼️ Rendering {TOTAL_FRAMES} high-resolution frames (1080x1920 @ {FPS}fps)...")

        # Pre-render static base templates
        bg_base = create_stadium_background(WIDTH, HEIGHT)
        if is_es:
            header_title = (
                f"¿ADIVINAS LOS FICHAJES RÉCORD DE {target_name}?"
                if game_id == "top_transfers"
                else f"¡ADIVINA LA CARRERA DE {target_name} AL REVÉS!"
            )
            header_subtitle = "🔥 ¡SOLO EL 1% LO RESUELVE!"
        elif is_pt:
            header_title = (
                f"ACERTA AS CONTRATAÇÕES RECORDES DO {target_name}?"
                if game_id == "top_transfers"
                else f"ADIVINHE A CARREIRA DE {target_name} DE TRÁS PRA FRENTE!"
            )
            header_subtitle = "🔥 SÓ 1% CONSEGUE ACERTAR!"
        else:
            header_title = (
                f"CAN YOU GUESS {target_name}'S RECORD TRANSFERS?"
                if game_id == "top_transfers"
                else f"GUESS {target_name}'S CAREER BACKWARDS!"
            )
            header_subtitle = "🔥 ONLY 1% CAN SOLVE THIS!"
        header_base = render_top_header(header_title, subtitle_text=header_subtitle)
        cta_base = render_bottom_cta(lang=norm_lang)

        transfers = payload["transfers"]

        # Pre-render static transfer / career step cards once outside the frame loop
        static_card_5 = None
        static_card_2 = None
        static_step_1 = None
        static_step_2 = None

        if game_id == "top_transfers":
            if len(transfers) > 4:
                t5 = transfers[4]
                static_card_5 = render_transfer_card(
                    from_club=t5.get("from_club_name", "Club A"),
                    to_club=t5.get("to_club_name") or target_name,
                    fee_str=format_fee(t5.get("transfer_fee", 0)),
                    player_name=t5.get("player_name", ""),
                    rank=5,
                    lang=norm_lang,
                )
            if len(transfers) > 1:
                t2 = transfers[1]
                static_card_2 = render_transfer_card(
                    from_club=t2.get("from_club_name", "Club B"),
                    to_club=t2.get("to_club_name") or target_name,
                    fee_str=format_fee(t2.get("transfer_fee", 0)),
                    player_name=t2.get("player_name", ""),
                    rank=2,
                    lang=norm_lang,
                )
        else:  # transfer_destination
            if len(transfers) > 0:
                s1 = transfers[0]
                static_step_1 = render_career_step_card(
                    step_num=1,
                    from_club=s1.get("from_club_name", "Previous Club"),
                    to_club=s1.get("to_club_name", "Current Club"),
                    fee_str=format_fee(s1.get("transfer_fee", 0)),
                    lang=norm_lang,
                )
            if len(transfers) > 1:
                s1_from = transfers[0].get("from_club_name", "Club")
                s2 = transfers[1]
                static_step_2 = render_career_step_card(
                    step_num=2,
                    from_club=s2.get("from_club_name", "Earlier Club"),
                    to_club=s2.get("to_club_name", s1_from),
                    fee_str=format_fee(s2.get("transfer_fee", 0)),
                    lang=norm_lang,
                )

        # Pre-render static mystery spotlight card base once outside the frame loop
        static_mystery_base = None
        mystery_from_club = ""
        mystery_to_club = ""
        mystery_fee_str = ""
        if len(transfers) > 0:
            if game_id == "top_transfers":
                t1 = transfers[0]
                mystery_from_club = t1.get("from_club_name", "Origin Club")
                mystery_to_club = t1.get("to_club_name") or target_name
                mystery_fee_str = format_fee(t1.get("transfer_fee", 0))
            else:
                s_mystery = transfers[-1]
                mystery_from_club = "Mystery Origin"
                mystery_to_club = s_mystery.get("to_club_name") or s_mystery.get(
                    "from_club_name", "First Club"
                )
                mystery_fee_str = (
                    format_fee(s_mystery.get("transfer_fee", 0))
                    if s_mystery.get("transfer_fee")
                    else (
                        "CANTERA / JUVENIL"
                        if is_es
                        else ("BASE / JUVENIL" if is_pt else "YOUTH / ACADEMY")
                    )
                )
            static_mystery_base = _build_mystery_spotlight_card_base(
                from_club=mystery_from_club,
                to_club=mystery_to_club,
                fee_str=mystery_fee_str,
                lang=norm_lang,
            )

        cmd = build_rawvideo_pipe_cmd(
            output_path,
            width=WIDTH,
            height=HEIGHT,
            fps=FPS,
            audio_input=master_audio_wav,
            loop_audio=False,
            faststart=True,
            ffmpeg_exe=FFMPEG_EXE,
        )
        # Pre-compose static canvas layers shared across all frames (strictly inside safe zone)
        base_canvas = bg_base.copy()
        base_canvas.alpha_composite(header_base, (0, HEADER_Y))
        base_canvas.alpha_composite(cta_base, (0, CTA_Y))

        frame_bytes_cache = {}
        with open_rawvideo_ffmpeg_pipe(cmd) as pipe_stdin:
            for f_idx in range(TOTAL_FRAMES):
                t = f_idx / FPS
                has_stage_1 = t >= 3.5
                has_stage_2 = t >= 7.0
                has_mystery = t >= 10.5 and static_mystery_base is not None

                if has_mystery:
                    countdown_rem = max(0.0, 16.0 - t) if t < 16.0 else 0.0
                    rem_clamped = max(0.0, min(3.0, countdown_rem))
                    angle = int(360 * (rem_clamped / 3.0))
                    display_sec = int(math.ceil(rem_clamped)) if rem_clamped > 0 else 0
                    state_key = (
                        has_stage_1,
                        has_stage_2,
                        True,
                        angle,
                        display_sec,
                    )
                else:
                    countdown_rem = None
                    state_key = (has_stage_1, has_stage_2, False, None, None)

                frame_bytes = frame_bytes_cache.get(state_key)
                if frame_bytes is None:
                    frame_img = base_canvas.copy()

                    if game_id == "top_transfers":
                        if has_stage_1 and static_card_5 is not None:
                            frame_img.alpha_composite(static_card_5, (CARD_X, CARD_STAGE_1_Y))
                        if has_stage_2 and static_card_2 is not None:
                            frame_img.alpha_composite(static_card_2, (CARD_X, CARD_STAGE_2_Y))
                        if has_mystery:
                            c1 = render_mystery_spotlight_card(
                                from_club=mystery_from_club,
                                to_club=mystery_to_club,
                                fee_str=mystery_fee_str,
                                countdown_sec=countdown_rem,
                                base_card=static_mystery_base,
                            )
                            frame_img.alpha_composite(c1, (CARD_X, CARD_MYSTERY_Y))
                    else:  # transfer_destination
                        if has_stage_1 and static_step_1 is not None:
                            frame_img.alpha_composite(static_step_1, (CARD_X, CARD_STAGE_1_Y))
                        if has_stage_2 and static_step_2 is not None:
                            frame_img.alpha_composite(static_step_2, (CARD_X, CARD_STAGE_2_Y))
                        if has_mystery:
                            c_myst = render_mystery_spotlight_card(
                                from_club=mystery_from_club,
                                to_club=mystery_to_club,
                                fee_str=mystery_fee_str,
                                countdown_sec=countdown_rem,
                                base_card=static_mystery_base,
                            )
                            frame_img.alpha_composite(c_myst, (CARD_X, CARD_MYSTERY_Y))

                    frame_bytes = frame_img.convert("RGB").tobytes()
                    # Cache non-countdown states and reuse across identical frames
                    if not has_mystery or countdown_rem == 0.0 or countdown_rem >= 3.0:
                        frame_bytes_cache[state_key] = frame_bytes

                pipe_stdin.write(frame_bytes)

                if f_idx % 60 == 0:
                    print(
                        f"   Progress: {f_idx}/{TOTAL_FRAMES} frames ({int(f_idx / TOTAL_FRAMES * 100)}%)..."
                    )

        if os.path.exists(output_path):
            file_size_mb = os.path.getsize(output_path) / 1024 / 1024
            print(f"🎉 Successfully rendered Arcade Short: {output_path} ({file_size_mb:.2f} MB)")
            return output_path
        else:
            raise RuntimeError("FFmpeg encoding produced no output file.")


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--game", default="top_transfers", choices=["top_transfers", "transfer_destination"]
    )
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--lang", default="en", choices=["en", "es", "pt"])
    parser.add_argument("--audio", type=str, default=None, help="Path to custom music WAV bed")
    parser.add_argument("--date", type=str, default=None, help="Target date override (YYYY-MM-DD)")
    parser.add_argument("--day", type=int, default=None, help="Explicit puzzle day override")
    args = parser.parse_args()

    asyncio.run(
        render_arcade_video(
            game_id=args.game,
            force=args.force,
            lang=args.lang,
            audio_path=args.audio,
            target_date=args.date,
            day=args.day,
        )
    )

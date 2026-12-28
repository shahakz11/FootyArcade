#!/usr/bin/env python3
"""
Playmaker Career Flight Map Short Video Generator (9:16 Vertical Video).
Format 6: 'Player Career Flight Map / Globe Journey'

Inspired by viral football career flight animations (e.g. Arturo Vidal's career journey).
Traces an iconic footballer's transfers across the globe:
- 3D rotating Earth globe with realistic satellite texture and glowing atmospheric halo
- Airplane icon flying along great-circle geodesic trajectories with altitude curvature
- Live odometer accumulating total kilometers flown
- High-res club crest badges, city & country tags, season and transfer fee pills
- Player portrait in broadcast HUD layout
- Chronological ordering (from first club to last club)
- Automatic selection of transfer destination puzzle from n-2 (two days ago)
"""

import os
import sys
import math
import argparse
import datetime
import tempfile
import numpy as np
import cv2
import pandas as pd
from PIL import Image, ImageDraw, ImageFilter

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE_DIR)

from scripts.geo_manager import (
    get_club_location,
    haversine_distance_km,
    latlon_to_vec3,
    vec3_to_latlon,
    slerp,
    project_point_to_screen,
    is_same_country,
)
from scripts.audio_manager import select_audio_track
from scripts.badge_manager import get_club_badge
from scripts.player_image_manager import resolve_player_image_path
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
from scripts.render_helpers import (
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    draw_fitted_text,
    fit_text_to_box,
    get_font,
    get_n_minus_2_date,
    open_rawvideo_ffmpeg_pipe,
)
from scripts.schedule_resolver import resolve_game_puzzle_ids
from scripts.social_uploader_utils import get_operational_date
from scripts.video_copy_i18n import (
    format_club_display_name,
    format_mystery_player_fifa_badge,
    format_player_fifa_badge,
    get_career_flight_mystery_header,
    get_career_flight_outro_status_label,
    get_cta_display_url,
    localize_country_name,
)
from audio_sfx import (
    SAMPLE_RATE,
    apply_linear_fade_out,
    generate_whoosh_sound,
    generate_car_drive_sound,
    generate_correct_sound,
    generate_sub_drop_sound,
    generate_background_rhythm_bed,
    load_music_bed,
)

WIDTH = 1080
HEIGHT = 1920
FPS = 30

GLOBE_CX = 540
GLOBE_CY = 840
DEFAULT_GLOBE_R = 640

EARTH_TEX_PATH = os.path.join(BASE_DIR, "assets", "map", "earth_day_2048.jpg")
AIRPLANE_PATH = os.path.join(BASE_DIR, "assets", "map", "airplane.png")
CAR_PATH = os.path.join(BASE_DIR, "assets", "map", "car.png")
DESTINATION_CSV = os.path.join(BASE_DIR, "daily_destination_games.csv")

# HUD geometry constants shared by render_flight_frame and fit_career_flight_hud_text
HUD_HEADER_CENTER_X = 430
HUD_HEADER_CENTER_Y = SAFE_TOP + 50
HUD_ODO_X0 = WIDTH - 248  # 832
HUD_PORTRAIT_SIZE = 200
HUD_PORTRAIT_X0 = SAFE_RIGHT - HUD_PORTRAIT_SIZE - 20  # 700 (x1 = 900 <= 920)
HUD_PORTRAIT_Y0 = SAFE_BOTTOM - HUD_PORTRAIT_SIZE - 70  # 1250 (y1 = 1450 <= 1520)
HUD_BADGE_BOX = (
    HUD_PORTRAIT_X0 - 20,
    HUD_PORTRAIT_Y0 + HUD_PORTRAIT_SIZE + 12,
    SAFE_RIGHT - 4,
    SAFE_BOTTOM - 12,
)  # (680, 1462, 916, 1508)


def _norm_lang(lang: str | None) -> str:
    raw = (lang or "en").strip().lower().replace("_", "-")
    if raw == "es" or raw.startswith("es-"):
        return "es"
    if raw == "pt" or raw.startswith("pt-"):
        return "pt"
    return "en"


def fit_career_flight_hud_text(
    surface: str,
    text: str,
    *,
    lang: str = "en",
    render_cache: dict | None = None,
    base_dir: str | None = None,
) -> dict:
    """Fits a Career Flight HUD text surface to its container and caches results in render_cache."""
    norm_lang = _norm_lang(lang)
    cache_key = (surface, text, norm_lang)
    text_cache = None
    if render_cache is not None and base_dir is None:
        text_cache = render_cache.setdefault("fitted_text", {})
        cached = text_cache.get(cache_key)
        if cached is not None:
            return cached

    if surface == "header":
        fitted = fit_text_to_box(
            text,
            max_width=760,
            max_size=44 if norm_lang in ("es", "pt") else 46,
            min_size=24,
            step=2,
            max_lines=1,
            role="headline",
            base_dir=base_dir,
            center_x=HUD_HEADER_CENTER_X,
            center_y=HUD_HEADER_CENTER_Y,
            enforce_right_rail=True,
        )
    elif surface == "club_title":
        fitted = fit_text_to_box(
            text,
            max_width=750,
            max_size=40,
            min_size=22,
            step=2,
            max_lines=1,
            role="headline",
            base_dir=base_dir,
        )
    elif surface == "fee_pill":
        fitted = fit_text_to_box(
            text,
            max_width=300,
            max_height=34,
            max_size=18,
            min_size=12,
            step=1,
            max_lines=1,
            role="ui",
            base_dir=base_dir,
        )
    elif surface == "portrait_badge":
        badge_cx = (HUD_BADGE_BOX[0] + HUD_BADGE_BOX[2]) // 2
        badge_cy = (HUD_BADGE_BOX[1] + HUD_BADGE_BOX[3]) // 2
        fitted = fit_text_to_box(
            text,
            max_width=216,
            max_height=38,
            max_size=20,
            min_size=11,
            step=1,
            max_lines=2,
            line_spacing=2,
            role="ui",
            base_dir=base_dir,
            center_x=badge_cx,
            center_y=badge_cy,
            enforce_right_rail=True,
        )
    else:
        raise ValueError(f"Unknown Career Flight HUD text surface: {surface!r}")

    if text_cache is not None:
        text_cache[cache_key] = fitted
    return fitted


# ─────────────────────────────────────────────────────────────
# Procedural Flag & Graphic Helpers
# ─────────────────────────────────────────────────────────────
def draw_flag_badge(country_name, size=(44, 30)):
    """Draws a clean, vector-procedural flag badge with rounded border."""
    w, h = size
    flag = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    base = Image.new("RGBA", (w, h), (255, 255, 255, 255))
    bdraw = ImageDraw.Draw(base)
    nat = str(country_name or "").strip().title()

    if nat in ["France", "Francia"]:
        sw = w // 3
        bdraw.rectangle([0, 0, sw, h], fill=(0, 35, 149, 255))
        bdraw.rectangle([sw, 0, sw * 2, h], fill=(255, 255, 255, 255))
        bdraw.rectangle([sw * 2, 0, w, h], fill=(237, 41, 57, 255))
    elif nat in ["Italy", "Italia"]:
        sw = w // 3
        bdraw.rectangle([0, 0, sw, h], fill=(0, 146, 70, 255))
        bdraw.rectangle([sw, 0, sw * 2, h], fill=(255, 255, 255, 255))
        bdraw.rectangle([sw * 2, 0, w, h], fill=(206, 43, 55, 255))
    elif nat in ["England", "Inglaterra", "Uk", "United Kingdom", "Great Britain"]:
        bdraw.rectangle([0, 0, w, h], fill=(255, 255, 255, 255))
        cw = max(2, w // 7)
        ch = max(2, h // 5)
        bdraw.rectangle([w // 2 - cw // 2, 0, w // 2 + cw // 2, h], fill=(207, 20, 43, 255))
        bdraw.rectangle([0, h // 2 - ch // 2, w, h // 2 + ch // 2], fill=(207, 20, 43, 255))
    elif nat in ["Spain", "España"]:
        sh = h // 4
        bdraw.rectangle([0, 0, w, sh], fill=(170, 21, 27, 255))
        bdraw.rectangle([0, sh, w, sh * 3], fill=(241, 191, 0, 255))
        bdraw.rectangle([0, sh * 3, w, h], fill=(170, 21, 27, 255))
    elif nat in ["Germany", "Alemania"]:
        sh = h // 3
        bdraw.rectangle([0, 0, w, sh], fill=(0, 0, 0, 255))
        bdraw.rectangle([0, sh, w, sh * 2], fill=(221, 0, 0, 255))
        bdraw.rectangle([0, sh * 2, w, h], fill=(255, 206, 0, 255))
    elif nat in ["Chile"]:
        bdraw.rectangle([0, 0, w, h // 2], fill=(255, 255, 255, 255))
        bdraw.rectangle([0, 0, w // 3, h // 2], fill=(0, 57, 166, 255))
        bdraw.rectangle([0, h // 2, w, h], fill=(213, 43, 30, 255))
    elif nat in ["Portugal"]:
        sw = int(w * 0.4)
        bdraw.rectangle([0, 0, sw, h], fill=(0, 102, 0, 255))
        bdraw.rectangle([sw, 0, w, h], fill=(255, 0, 0, 255))
    elif nat in ["Netherlands", "Holland"]:
        sh = h // 3
        bdraw.rectangle([0, 0, w, sh], fill=(174, 28, 40, 255))
        bdraw.rectangle([0, sh, w, sh * 2], fill=(255, 255, 255, 255))
        bdraw.rectangle([0, sh * 2, w, h], fill=(33, 70, 139, 255))
    elif nat in ["Brazil", "Brasil"]:
        bdraw.rectangle([0, 0, w, h], fill=(0, 156, 59, 255))
        bdraw.polygon(
            [(w // 2, 2), (w - 3, h // 2), (w // 2, h - 3), (3, h // 2)], fill=(255, 223, 0, 255)
        )
        bdraw.ellipse([w // 2 - 6, h // 2 - 6, w // 2 + 6, h // 2 + 6], fill=(0, 39, 118, 255))
    elif nat in ["Argentina"]:
        sh = h // 3
        bdraw.rectangle([0, 0, w, sh], fill=(117, 170, 219, 255))
        bdraw.rectangle([0, sh, w, sh * 2], fill=(255, 255, 255, 255))
        bdraw.rectangle([0, sh * 2, w, h], fill=(117, 170, 219, 255))
        bdraw.ellipse([w // 2 - 4, h // 2 - 4, w // 2 + 4, h // 2 + 4], fill=(255, 184, 28, 255))
    elif nat in ["Saudi Arabia"]:
        bdraw.rectangle([0, 0, w, h], fill=(0, 108, 53, 255))
    elif nat in ["Turkey"]:
        bdraw.rectangle([0, 0, w, h], fill=(227, 10, 23, 255))
        bdraw.ellipse([w // 2 - 8, h // 2 - 8, w // 2 + 8, h // 2 + 8], fill=(255, 255, 255, 255))
        bdraw.ellipse([w // 2 - 6, h // 2 - 6, w // 2 + 6, h // 2 + 6], fill=(227, 10, 23, 255))
    else:
        bdraw.rectangle([0, 0, w, h], fill=(20, 60, 120, 255))

    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w, h], radius=5, fill=255)
    flag.paste(base, (0, 0), mask)
    ImageDraw.Draw(flag).rounded_rectangle(
        [0, 0, w - 1, h - 1], radius=5, outline=(255, 255, 255, 200), width=1
    )
    return flag


def format_fee_label(fee_val, lang="en"):
    """Formats transfer fee cleanly: e.g. '€105M FEE' or 'FREE TRANSFER' (or ES/PT equivalents)."""
    norm_lang = _norm_lang(lang)
    try:
        f = float(fee_val or 0.0)
    except Exception:
        f = 0.0
    if norm_lang == "es":
        if f <= 0.0:
            return "LIBRE"
        elif f >= 1_000_000:
            m = f / 1_000_000.0
            return f"€{m:.1f}M" if m % 1 != 0 else f"€{int(m)}M"
        elif f >= 1_000:
            return f"€{int(f / 1000)}K"
        return f"€{int(f)}"
    if norm_lang == "pt":
        if f <= 0.0:
            return "LIVRE"
        elif f >= 1_000_000:
            m = f / 1_000_000.0
            return f"€{m:.1f}M" if m % 1 != 0 else f"€{int(m)}M"
        elif f >= 1_000:
            return f"€{int(f / 1000)}K"
        return f"€{int(f)}"
    if f <= 0.0:
        return "FREE TRANSFER"
    elif f >= 1_000_000:
        m = f / 1_000_000.0
        return f"€{m:.1f}M FEE" if m % 1 != 0 else f"€{int(m)}M FEE"
    elif f >= 1_000:
        return f"€{int(f / 1000)}K FEE"
    return f"€{int(f)} FEE"


# ─────────────────────────────────────────────────────────────
# 3D Earth Globe Renderer
# ─────────────────────────────────────────────────────────────
class GlobeRenderer:
    """High-performance 3D Earth Globe renderer using OpenCV remap and NASA textures."""

    def __init__(self, texture_path=EARTH_TEX_PATH):
        if not os.path.exists(texture_path):
            raise FileNotFoundError(f"Earth texture not found at {texture_path}")
        self.tex = cv2.imread(texture_path)
        self.th, self.tw = self.tex.shape[:2]
        self._grid_cache = {}

    def _get_sphere_grid(self, radius, cx, cy, h, w):
        key = (radius, cx, cy, h, w)
        cached = self._grid_cache.get(key)
        if cached is not None:
            return cached

        x0, x1 = max(0, cx - radius), min(w, cx + radius)
        y0, y1 = max(0, cy - radius), min(h, cy + radius)
        bw, bh = x1 - x0, y1 - y0
        if bw <= 0 or bh <= 0:
            result = None
        else:
            y_idx, x_idx = np.indices((bh, bw), dtype=np.float32)
            dx = (x_idx + x0 - cx) / radius
            dy = (cy - (y_idx + y0)) / radius
            rho2 = dx**2 + dy**2
            mask = rho2 <= 1.0
            z = np.sqrt(np.maximum(0.0, 1.0 - rho2))

            rim = np.clip((rho2 - 0.65) / 0.35, 0.0, 1.0) * 0.45
            rim_b = rim * 255.0
            rim_g = rim * 190.0

            halo_mask = (rho2 > 1.0) & (rho2 <= 1.25)
            halo_intensity = np.clip((1.25 - rho2) / 0.25, 0.0, 1.0) * 0.35
            halo_b = halo_intensity[halo_mask] * 240
            halo_g = halo_intensity[halo_mask] * 130
            halo_r = halo_intensity[halo_mask] * 40

            result = (
                x0,
                x1,
                y0,
                y1,
                dx,
                dy,
                mask,
                z,
                rim_b,
                rim_g,
                halo_mask,
                halo_b,
                halo_g,
                halo_r,
            )

        if len(self._grid_cache) >= 256:
            self._grid_cache.pop(next(iter(self._grid_cache)))
        self._grid_cache[key] = result
        return result

    def render_globe(
        self,
        cam_lat_deg,
        cam_lon_deg,
        radius=DEFAULT_GLOBE_R,
        cx=GLOBE_CX,
        cy=GLOBE_CY,
        canvas_shape=(HEIGHT, WIDTH),
    ):
        """Renders 3D sphere projection of Earth onto canvas with glowing atmosphere."""
        h, w = canvas_shape
        canvas = np.zeros((h, w, 3), dtype=np.uint8)
        canvas[:] = [10, 8, 5]  # Deep space navy

        grid = self._get_sphere_grid(radius, cx, cy, h, w)
        if grid is None:
            return canvas

        x0, x1, y0, y1, dx, dy, mask, z, rim_b, rim_g, halo_mask, halo_b, halo_g, halo_r = grid

        lat0 = math.radians(cam_lat_deg)
        lon0 = math.radians(cam_lon_deg)

        y_rot = dy * math.cos(lat0) + z * math.sin(lat0)
        z_rot = -dy * math.sin(lat0) + z * math.cos(lat0)
        x_rot = dx

        lat = np.arcsin(np.clip(y_rot, -1.0, 1.0))
        lon = lon0 + np.arctan2(x_rot, z_rot)

        map_x = ((lon + np.pi) / (2.0 * np.pi) % 1.0) * (self.tw - 1)
        map_y = ((np.pi / 2.0 - lat) / np.pi) * (self.th - 1)

        patch = cv2.remap(
            self.tex, map_x.astype(np.float32), map_y.astype(np.float32), cv2.INTER_LINEAR
        )

        # Fresnel limb atmospheric glow on the rim
        patch_f = patch.astype(np.float32)
        patch_f[:, :, 0] += rim_b  # Blue
        patch_f[:, :, 1] += rim_g  # Green
        patch = np.clip(patch_f, 0, 255).astype(np.uint8)

        target_area = canvas[y0:y1, x0:x1]
        target_area[mask] = patch[mask]

        # Soft corona atmosphere outside sphere edge
        target_area[halo_mask, 0] = np.clip(target_area[halo_mask, 0] + halo_b, 0, 255)
        target_area[halo_mask, 1] = np.clip(target_area[halo_mask, 1] + halo_g, 0, 255)
        target_area[halo_mask, 2] = np.clip(target_area[halo_mask, 2] + halo_r, 0, 255)

        return canvas


# ─────────────────────────────────────────────────────────────
# Dataset Loader & Chronological Reversal
# ─────────────────────────────────────────────────────────────
def load_destination_puzzle(target_date=None, puzzle_num_override=None):
    """
    Loads player and transfers for transfer_destination game.
    Defaults to n-2 (two days ago).
    Switches order from puzzle's reverse sequence to chronological (first to last club).
    """
    if puzzle_num_override:
        puzzle_id = int(puzzle_num_override)
        target_dt = target_date if target_date else get_operational_date()
    else:
        target_dt = target_date if target_date else get_n_minus_2_date()
        _, puzzle_id = resolve_game_puzzle_ids("transfer_destination", target_date=target_dt)

    if not os.path.exists(DESTINATION_CSV):
        raise FileNotFoundError(f"Missing {DESTINATION_CSV}")

    df = pd.read_csv(DESTINATION_CSV)
    p_df = df[df["game_day"] == puzzle_id].copy() if puzzle_id is not None else df.iloc[0:0].copy()
    if p_df.empty:
        # Fallback to puzzle #75 (Pogba) if day out of range
        p_df = df[df["game_day"] == 75].copy()
        puzzle_id = 75

    # Switch order: The actual puzzle presents transfers in reverse order (last to first).
    # We switch it up to chronological order (first club to last club).
    p_df["transfer_date_dt"] = pd.to_datetime(
        p_df["transfer_date"], format="mixed", errors="coerce"
    )
    p_df = p_df.sort_values("transfer_date_dt", ascending=True)

    player_name = p_df["player_name"].iloc[0]
    nationality = p_df["country_of_citizenship"].iloc[0]
    position = p_df["position"].iloc[0] if "position" in p_df.columns else "Player"

    legs = []
    # Origin club: from_club_name of the first transfer
    first_from = p_df["from_club_name"].iloc[0]
    prev_club = first_from

    for _, row in p_df.iterrows():
        from_club = row["from_club_name"] or prev_club
        to_club = row["to_club_name"]
        season = row.get("transfer_season", "")
        fee = row.get("transfer_fee", 0.0)

        loc_from = get_club_location(from_club)
        loc_to = get_club_location(to_club)

        # Detect unmapped fallback coordinates to prevent silent rendering glitches
        for cname, loc in [(from_club, loc_from), (to_club, loc_to)]:
            if (
                loc.get("country") == "Europe"
                and abs(loc.get("lat", 0.0) - 48.8566) < 0.001
                and abs(loc.get("lon", 0.0) - 2.3522) < 0.001
            ):
                print(
                    f"⚠️ [GEO WARNING] Club '{cname}' is using default Central Europe fallback! Please map it in data/club_locations.json."
                )

        dist_km = haversine_distance_km(
            loc_from["lat"], loc_from["lon"], loc_to["lat"], loc_to["lon"]
        )
        is_domestic = is_same_country(loc_from, loc_to)
        travel_method = "car" if is_domestic else "flight"

        legs.append(
            {
                "from_club": from_club,
                "to_club": to_club,
                "season": str(season),
                "fee": fee,
                "from_loc": loc_from,
                "to_loc": loc_to,
                "distance_km": dist_km,
                "travel_method": travel_method,
                "is_domestic": is_domestic,
            }
        )
        prev_club = to_club

    return {
        "puzzle_id": puzzle_id,
        "target_date": target_dt.strftime("%Y-%m-%d"),
        "player_name": player_name,
        "nationality": nationality,
        "position": position,
        "origin_club": first_from,
        "legs": legs,
    }


def generate_career_flight_metadata(puzzle_data, lang="en"):
    """
    Generates high-exposure, SEO-optimized metadata for YouTube Shorts and Instagram Reels:
    - YouTube Title: punchy, under 70 characters with #Shorts
    - YouTube Description: complete route, km stats, interactive trivia hook, Playmaker game link, viral tags
    - YouTube Tags: target player, clubs, general football SEO tags
    - Instagram Caption: emoji route timeline, engaging rating question, call to action, 18+ high-intent hashtags
    """
    norm_lang = _norm_lang(lang)
    default_legend = (
        "Leyenda del Fútbol"
        if norm_lang == "es"
        else ("Lenda do Futebol" if norm_lang == "pt" else "Football Legend")
    )
    player = puzzle_data.get("player_name", default_legend)
    origin = puzzle_data.get("origin_club", "")
    legs = puzzle_data.get("legs", [])

    # Calculate flight & drive stats
    total_km = sum(float(leg_item.get("distance_km", 0.0)) for leg_item in legs)
    flight_km = sum(
        float(leg_item.get("distance_km", 0.0))
        for leg_item in legs
        if leg_item.get("travel_method") != "car"
    )
    drive_km = sum(
        float(leg_item.get("distance_km", 0.0))
        for leg_item in legs
        if leg_item.get("travel_method") == "car"
    )
    has_flight = any(leg_item.get("travel_method") != "car" for leg_item in legs)
    has_car = any(leg_item.get("travel_method") == "car" for leg_item in legs)
    all_car = has_car and not has_flight

    # Build route sequence using human-readable club display names
    origin_display = format_club_display_name(origin)
    route_clubs = [origin_display] if origin_display else []
    for leg in legs:
        to_c = format_club_display_name(leg.get("to_club", ""))
        if to_c and (not route_clubs or to_c != route_clubs[-1]):
            route_clubs.append(to_c)

    route_arrow_str = " ➡️ ".join(route_clubs)

    # Calculate fees summary
    total_fees = 0.0
    for leg in legs:
        f = leg.get("fee", 0.0)
        if isinstance(f, (int, float)) and not math.isnan(f):
            total_fees += f

    if total_fees >= 1000000:
        fee_str = f"€{total_fees / 1000000:.1f}M"
    elif total_fees > 0:
        fee_str = f"€{total_fees / 1000:.0f}K"
    else:
        fee_str = (
            "Agente Libre / Cantera"
            if norm_lang == "es"
            else ("Sem Custos / Base" if norm_lang == "pt" else "Free Transfers / Academy")
        )

    clean_tag = player.replace(" ", "").replace("'", "").replace("-", "")

    from scripts.social_config import build_utm_url, format_platform_cta_url

    utm_content = norm_lang if norm_lang in ("es", "pt") else None
    yt_mode_url = build_utm_url(
        source="youtube",
        medium="shorts",
        campaign="career_flight_daily",
        game_id="transfer_destination",
        lang=norm_lang,
        content=utm_content,
    )
    yt_home_url = build_utm_url(
        source="youtube",
        medium="shorts",
        campaign="career_flight_hub",
        lang=norm_lang,
        content=utm_content,
    )
    ig_mode_url = format_platform_cta_url(
        platform="instagram",
        medium="reels",
        campaign="career_flight_daily",
        game_id="transfer_destination",
        lang=norm_lang,
    )

    leg_bullets = []
    for leg in legs:
        from_c = format_club_display_name(leg.get("from_club", ""))
        to_c = format_club_display_name(leg.get("to_club", ""))
        season = leg.get("season", "")
        season_str = f" ({season})" if season else ""
        icon = "🚗" if leg.get("travel_method") == "car" else "✈️"
        leg_bullets.append(f"• {from_c} {icon} {to_c}{season_str}")
    route_bullets_str = "\n".join(leg_bullets) if leg_bullets else f"• {route_arrow_str}"

    if norm_lang == "pt":
        if all_car:
            yt_title = "Adivinhe o jogador pela rota de carro! 🚗⚽ #Shorts"
            desc_intro = (
                "🚗 Consegue adivinhar o jogador misterioso só pela rota de carro da carreira?\n"
            )
            dist_str = f"📏 Distância total percorrida: {int(total_km):,} km\n"
            route_label = "🚗 Rota"
            ig_header = (
                "🚗 ADIVINHE O JOGADOR POR ESTA ROTA DE CARRO!\n"
                f"{int(total_km):,} km percorridos em toda a carreira.\n\n"
            )
        elif has_car and has_flight:
            yt_title = "Adivinhe o jogador pela trajetória da carreira! ✈️🚗 #Shorts"
            desc_intro = (
                "✈️🚗 Consegue adivinhar o jogador misterioso pelos voos e viagens da carreira?\n"
            )
            dist_str = f"📏 Distância total: {int(total_km):,} km ({int(flight_km):,} km voados, {int(drive_km):,} km de carro)\n"
            route_label = "🛫/🚗 Rota"
            ig_header = (
                "✈️🚗 ADIVINHE O JOGADOR POR ESTA TRAJETÓRIA!\n"
                f"{int(total_km):,} km percorridos ({int(flight_km):,} km voados, {int(drive_km):,} km de carro).\n\n"
            )
        else:
            yt_title = "Adivinhe o jogador pelo mapa de voos! ✈️🌍 #Shorts"
            desc_intro = (
                "✈️ Consegue adivinhar o jogador misterioso pelo mapa de voos da carreira?\n"
            )
            dist_str = f"📏 Distância total voada: {int(total_km):,} km\n"
            route_label = "🛫 Rota"
            ig_header = (
                "✈️🌍 ADIVINHE O JOGADOR POR ESTE MAPA DE VOOS!\n"
                f"{int(total_km):,} km voados em toda a carreira.\n\n"
            )

        yt_desc = (
            f"{desc_intro}"
            f"Assista até o final para ver a resposta e comente se você acertou! 🤔\n\n"
            f"📍 Origem: {origin_display}\n"
            f"{route_label}: {route_arrow_str}\n"
            f"{dist_str}"
            f"💰 Total em transferências: {fee_str}\n\n"
            f"🎮 Adivinhe o destino misterioso de hoje grátis (sem cadastro):\n"
            f"👉 {yt_mode_url}\n"
            f"👉 {yt_home_url}\n\n"
            f"#Shorts #futebol #{clean_tag} #transferencias #mapadevoos #carreira #triviafutebol #quizdefutebol #playmaker"
        )
        yt_tags = [
            "Shorts",
            "futebol",
            player,
            "transferencias",
            "mapa de voos",
            "carreira",
            "trivia futebol",
            "quiz de futebol",
            "playmaker",
            "brasileirao",
            "champions league",
        ]
        for c in route_clubs[:4]:
            if c and c not in yt_tags:
                yt_tags.append(c)

        ig_caption = (
            f"{ig_header}"
            f"Comente quem é ANTES de a resposta aparecer no final 🤔\n\n"
            f"📍 A trajetória completa:\n"
            f"{route_bullets_str}\n\n"
            f"👇 DEIXE SEU PALPITE NOS COMENTÁRIOS ANTES DO FINAL!\n\n"
            f"🎮 Adivinhe o destino misterioso de hoje em {ig_mode_url} (link na bio)\n\n"
            f"#reels #futebol #{clean_tag} #transferencias #mercadodabola #mapadevoos "
            f"#carreira #quizdefutebol #triviafutebol #playmaker #brasileirao #championsleague"
        )
        return {
            "youtube_title": yt_title,
            "youtube_description": yt_desc,
            "youtube_tags": yt_tags,
            "instagram_caption": ig_caption,
            "target_name": player,
            "total_km": total_km,
            "flight_km": flight_km,
            "drive_km": drive_km,
            "route_str": route_arrow_str,
        }

    if norm_lang == "es":
        if all_car:
            yt_title = "¿Adivinas el jugador por su ruta en coche? 🚗⚽ #Shorts"
            desc_intro = (
                "🚗 ¿Puedes adivinar al futbolista misterioso solo con su ruta por carretera?\n"
            )
            dist_str = f"📏 Distancia total recorrida: {int(total_km):,} km\n"
            route_label = "🚗 Ruta"
            ig_header = (
                "🚗 ¿ADIVINAS EL JUGADOR POR ESTA RUTA EN COCHE?\n"
                f"{int(total_km):,} km recorridos en toda su carrera.\n\n"
            )
        elif has_car and has_flight:
            yt_title = "¿Adivinas el jugador por su trayectoria? ✈️🚗 #Shorts"
            desc_intro = "✈️🚗 ¿Puedes adivinar al futbolista misterioso por sus vuelos y viajes de carrera?\n"
            dist_str = f"📏 Distancia total: {int(total_km):,} km ({int(flight_km):,} km volados, {int(drive_km):,} km por carretera)\n"
            route_label = "🛫/🚗 Ruta"
            ig_header = (
                "✈️🚗 ¿ADIVINAS EL JUGADOR POR ESTA TRAYECTORIA?\n"
                f"{int(total_km):,} km recorridos ({int(flight_km):,} km volados, {int(drive_km):,} km en coche).\n\n"
            )
        else:
            yt_title = "¿Adivinas el jugador por su mapa de vuelos? ✈️🌍 #Shorts"
            desc_intro = (
                "✈️ ¿Puedes adivinar al futbolista misterioso por el mapa de vuelos de su carrera?\n"
            )
            dist_str = f"📏 Distancia total volada: {int(total_km):,} km\n"
            route_label = "🛫 Ruta"
            ig_header = (
                "✈️🌍 ¿ADIVINAS EL JUGADOR POR ESTE MAPA DE VUELOS?\n"
                f"{int(total_km):,} km volados en toda su carrera.\n\n"
            )

        yt_desc = (
            f"{desc_intro}"
            f"¡Mira hasta el final para descubrir la respuesta y comenta si acertaste! 🤔\n\n"
            f"📍 Origen: {origin_display}\n"
            f"{route_label}: {route_arrow_str}\n"
            f"{dist_str}"
            f"💰 Total en fichajes: {fee_str}\n\n"
            f"🎮 Adivina el destino misterioso de hoy gratis (sin registro):\n"
            f"👉 {yt_mode_url}\n"
            f"👉 {yt_home_url}\n\n"
            f"#Shorts #futbol #fútbol #{clean_tag} #fichajes #mapadevuelos #trayectoria #triviafutbol #quizdefutbol #playmaker"
        )
        yt_tags = [
            "Shorts",
            "futbol",
            "fútbol",
            player,
            "fichajes",
            "mapa de vuelos",
            "trayectoria",
            "trivia futbol",
            "quiz de futbol",
            "playmaker",
            "la liga",
            "champions league",
        ]
        for c in route_clubs[:4]:
            if c and c not in yt_tags:
                yt_tags.append(c)

        ig_caption = (
            f"{ig_header}"
            f"Comenta quién es ANTES de que salga la respuesta al final 🤔\n\n"
            f"📍 La trayectoria completa:\n"
            f"{route_bullets_str}\n\n"
            f"👇 ¡DEJA TU RESPUESTA EN LOS COMENTARIOS ANTES DEL FINAL!\n\n"
            f"🎮 Adivina el destino misterioso de hoy en {ig_mode_url} (enlace en la bio)\n\n"
            f"#reels #futbol #fútbol #{clean_tag} #fichajes #mercadodefichajes #mapadevuelos "
            f"#trayectoria #quizdefutbol #triviafutbol #playmaker #laliga #championsleague"
        )
        return {
            "youtube_title": yt_title,
            "youtube_description": yt_desc,
            "youtube_tags": yt_tags,
            "instagram_caption": ig_caption,
            "target_name": player,
            "total_km": total_km,
            "flight_km": flight_km,
            "drive_km": drive_km,
            "route_str": route_arrow_str,
        }

    # 1. YouTube Title (< 70 chars for clean mobile truncation; mystery framing without spoiling player)
    if all_car:
        yt_title = "Guess the Player from His Career Road Trip! 🚗⚽ #Shorts"
    elif has_car and has_flight:
        yt_title = "Guess the Player from His Career Journey! ✈️🚗 #Shorts"
    else:
        yt_title = "Guess the Player from His Career Flight Map! ✈️🌍 #Shorts"

    # 2. YouTube Description
    if all_car:
        desc_intro = "🚗 Can you guess the mystery footballer from his complete career road trip?\n"
        dist_str = f"📏 Total Distance Driven: {int(total_km):,} km\n"
        route_label = "🚗 Route"
    elif has_car and has_flight:
        desc_intro = (
            "✈️🚗 Can you guess the mystery footballer from his career flight & road journey?\n"
        )
        dist_str = f"📏 Total Distance: {int(total_km):,} km ({int(flight_km):,} km flown, {int(drive_km):,} km driven)\n"
        route_label = "🛫/🚗 Route"
    else:
        desc_intro = "✈️ Can you guess the mystery footballer from his career flight map?\n"
        dist_str = f"📏 Total Distance Flown: {int(total_km):,} km\n"
        route_label = "🛫 Route"

    yt_desc = (
        f"{desc_intro}"
        f"Watch until the outro reveal and comment if you got it right! 🤔\n\n"
        f"📍 Origin: {origin_display}\n"
        f"{route_label}: {route_arrow_str}\n"
        f"{dist_str}"
        f"💰 Career Transfer Fees: {fee_str}\n\n"
        f"🎮 Guess today's mystery transfer destination live (free, no sign up):\n"
        f"👉 {yt_mode_url}\n"
        f"👉 {yt_home_url}\n\n"
        f"#Shorts #football #soccer #{clean_tag} #transfers #transfermarket #flightmap #career #trivia #ballknowledge #playmaker #footballquiz"
    )

    # 3. YouTube Tags
    yt_tags = [
        "Shorts",
        "football",
        "soccer",
        player,
        "transfers",
        "career flight map",
        "transfer destination",
        "flight radar",
        "football trivia",
        "ball knowledge",
        "playmaker",
        "football quiz",
        "soccer quiz",
        "career journey",
        "premier league",
        "champions league",
    ]
    if has_car:
        yt_tags.extend(["career road trip", "car travel", "road trip"])
    # Add clubs to tags
    for c in route_clubs[:4]:
        if c and c not in yt_tags:
            yt_tags.append(c)

    # 4. Instagram Caption
    if all_car:
        ig_header = (
            "🚗 GUESS THE PLAYER FROM THIS CAREER ROAD TRIP!\n"
            f"{int(total_km):,} km driven across this football journey.\n\n"
        )
    elif has_car and has_flight:
        ig_header = (
            "✈️🚗 GUESS THE PLAYER FROM THIS CAREER JOURNEY!\n"
            f"{int(total_km):,} km traveled ({int(flight_km):,} km flown, {int(drive_km):,} km driven).\n\n"
        )
    else:
        ig_header = (
            "✈️🌍 GUESS THE PLAYER FROM THIS CAREER FLIGHT MAP!\n"
            f"{int(total_km):,} km flown across this football journey.\n\n"
        )

    ig_caption = (
        f"{ig_header}"
        f"Can you name him BEFORE the outro reveal? 🤔\n\n"
        f"📍 The Career Journey:\n"
        f"{route_bullets_str}\n\n"
        f"👇 DROP YOUR GUESS IN THE COMMENTS BEFORE THE REVEAL!\n\n"
        f"🎮 Guess today's mystery transfer destination live at {ig_mode_url} (link in bio!)\n\n"
        f"#reels #football #soccer #{clean_tag} #transfers #transferwindow #transfermarket "
        f"#flightradar #globe #careerjourney #ballknowledge #footballquiz #soccerquiz "
        f"#footballreels #playmaker #calcio #premierleague #championsleague"
    )

    return {
        "youtube_title": yt_title,
        "youtube_description": yt_desc,
        "youtube_tags": yt_tags,
        "instagram_caption": ig_caption,
        "target_name": player,
        "total_km": total_km,
        "flight_km": flight_km,
        "drive_km": drive_km,
        "route_str": route_arrow_str,
    }


# ─────────────────────────────────────────────────────────────
# Video Scene Timeline Layout
# ─────────────────────────────────────────────────────────────
def build_video_timeline(puzzle_data):
    """
    Builds the frame-by-frame animation timeline:
    - Beat 1: Intro / Takeoff at Origin Club (~2.5s)
    - Beat 2: Flight legs (each ~4.0s - 4.5s)
    - Beat 3: Outro / Complete Career Overview (~3.5s)
    """
    legs = puzzle_data["legs"]
    num_legs = len(legs)

    INTRO_DUR = 2.4
    OUTRO_DUR = 3.6
    # Scale leg duration so total video is ~20-25 seconds
    LEG_DUR = max(3.2, min(4.8, 18.0 / max(1, num_legs)))

    total_duration = INTRO_DUR + (num_legs * LEG_DUR) + OUTRO_DUR
    total_frames = int(total_duration * FPS)

    timeline = {
        "total_duration": total_duration,
        "total_frames": total_frames,
        "intro_frames": int(INTRO_DUR * FPS),
        "outro_frames": int(OUTRO_DUR * FPS),
        "leg_duration": LEG_DUR,
        "leg_frames": int(LEG_DUR * FPS),
        "legs": legs,
    }
    return timeline


# ─────────────────────────────────────────────────────────────
# Audio Track Generator
# ─────────────────────────────────────────────────────────────
def synthesize_career_audio(
    timeline,
    output_wav_path,
    music_bed_path=None,
    music_bed_gain=0.32,
    fade_out_sec: float = 1.5,
    rng: np.random.Generator | None = None,
):
    """Builds energetic sports audio track with jet whooshes, engine zooms, arrival chimes, and curated or procedural bed."""
    if rng is None:
        rng = np.random.default_rng()
    total_samples = int(SAMPLE_RATE * timeline["total_duration"])
    audio = np.zeros(total_samples, dtype=np.float32)

    # 1. Curated WAV music bed (falling back to procedural 128 BPM rhythm bed),
    #    faded out at legs_end_sec so only the outro sub_drop impact plays over the static outro card.
    legs_end_sec = (timeline["intro_frames"] / float(FPS)) + (
        len(timeline["legs"]) * float(timeline["leg_duration"])
    )
    bed_track = np.zeros(total_samples, dtype=np.float32)
    curated_bed = load_music_bed(music_bed_path, total_samples, sample_rate=SAMPLE_RATE)
    if curated_bed is not None:
        bed_track[: len(curated_bed)] = curated_bed * float(music_bed_gain)
    else:
        bed = generate_background_rhythm_bed(timeline["total_duration"], bpm=128, rng=rng)
        bed_track[: len(bed)] = bed * 0.45

    bed_end_sec = min(legs_end_sec, float(timeline["total_duration"]))
    bed_fade_sec = min(0.8, float(fade_out_sec or 0.8), bed_end_sec)
    bed_track = apply_linear_fade_out(
        bed_track,
        bed_end_sec,
        fade_out_sec=bed_fade_sec,
        sample_rate=SAMPLE_RATE,
    )
    audio += bed_track

    def add_sfx(sound_arr, start_sec, gain=1.0):
        start_s = int(start_sec * SAMPLE_RATE)
        end_s = min(start_s + len(sound_arr), total_samples)
        valid = end_s - start_s
        if valid > 0:
            audio[start_s:end_s] += sound_arr[:valid] * gain

    whoosh = generate_whoosh_sound(rng=rng)
    car_sound = generate_car_drive_sound(rng=rng)
    chime = generate_correct_sound()
    sub_drop = generate_sub_drop_sound()

    # Intro whoosh
    add_sfx(whoosh, 0.2, 0.9)

    curr_time = timeline["intro_frames"] / FPS
    for i, leg in enumerate(timeline["legs"]):
        is_car = leg.get("travel_method") == "car"
        if is_car:
            add_sfx(car_sound, curr_time + 0.1, 0.85)
        else:
            add_sfx(whoosh, curr_time + 0.1, 0.85)
        # Landing chime (at 75% of leg duration)
        landing_time = curr_time + (timeline["leg_duration"] * 0.72)
        add_sfx(chime, landing_time, 0.95)
        curr_time += timeline["leg_duration"]

    # Outro reveal impact (clean sub_drop decay over silent outro bed)
    add_sfx(sub_drop, curr_time + 0.2, 1.0)

    # Normalize audio
    max_val = np.max(np.abs(audio))
    if max_val > 0.01:
        audio = (audio / max_val) * 0.92

    audio = apply_linear_fade_out(
        audio,
        timeline["total_duration"],
        fade_out_sec=fade_out_sec,
        sample_rate=SAMPLE_RATE,
    )

    audio_int16 = (audio * 32767).astype(np.int16)
    import scipy.io.wavfile as wavfile

    wavfile.write(output_wav_path, SAMPLE_RATE, audio_int16)
    return output_wav_path


# ─────────────────────────────────────────────────────────────
# Frame Compositor
# ─────────────────────────────────────────────────────────────
def render_flight_frame(
    frame_idx,
    timeline,
    puzzle_data,
    globe_renderer,
    airplane_sprite,
    player_portrait_img,
    car_sprite=None,
    lang="en",
    render_cache=None,
):
    """Renders a single 1080x1920 video frame with 3D Earth, flight/road trajectory, and HUD cards."""
    norm_lang = _norm_lang(lang)
    if car_sprite is None and os.path.exists(CAR_PATH):
        try:
            car_sprite = Image.open(CAR_PATH).convert("RGBA")
        except Exception:
            pass

    total_frames = timeline["total_frames"]
    intro_frames = timeline["intro_frames"]
    leg_frames = timeline["leg_frames"]
    legs = timeline["legs"]
    num_legs = len(legs)

    player_name = puzzle_data["player_name"]
    nationality = puzzle_data["nationality"]
    origin_club = puzzle_data["origin_club"]
    origin_loc = get_club_location(origin_club)

    # 1. Determine Current Scene State
    if frame_idx < intro_frames:
        # Phase 1: Intro / Takeoff at Origin Club
        progress = frame_idx / float(intro_frames)
        cam_lat = origin_loc["lat"]
        cam_lon = origin_loc["lon"]
        cam_R = DEFAULT_GLOBE_R + 60.0 * (1.0 - progress)
        active_leg_idx = 0
        leg_progress = 0.0
        is_intro = True
        is_outro = False
        accumulated_dist = 0
    elif frame_idx < total_frames - timeline["outro_frames"]:
        # Phase 2: Active Flight Leg
        is_intro = False
        is_outro = False
        elapsed = frame_idx - intro_frames
        active_leg_idx = min(int(elapsed // leg_frames), num_legs - 1)
        leg_progress = (elapsed % leg_frames) / float(leg_frames)

        leg = legs[active_leg_idx]
        v_from = latlon_to_vec3(leg["from_loc"]["lat"], leg["from_loc"]["lon"])
        v_to = latlon_to_vec3(leg["to_loc"]["lat"], leg["to_loc"]["lon"])

        # Camera smoothly tracks plane with smooth ease
        ease_p = 0.5 - 0.5 * math.cos(math.pi * leg_progress)
        v_cam = slerp(v_from, v_to, ease_p)
        cam_lat, cam_lon = vec3_to_latlon(v_cam)
        # Dynamic zoom: zooms out slightly during mid-flight cruise
        cam_R = DEFAULT_GLOBE_R - 40.0 * math.sin(math.pi * leg_progress)

        # Calculate accumulated distance
        past_dist = sum(leg_item["distance_km"] for leg_item in legs[:active_leg_idx])
        curr_dist = leg["distance_km"] * leg_progress
        accumulated_dist = int(past_dist + curr_dist)
    else:
        # Phase 3: Outro Recap / Full Global View
        if render_cache is not None and "outro_frame" in render_cache:
            return render_cache["outro_frame"]
        is_intro = False
        is_outro = True
        active_leg_idx = num_legs - 1
        leg_progress = 1.0
        cam_lat = 45.0
        cam_lon = 5.0
        cam_R = DEFAULT_GLOBE_R - 60.0
        accumulated_dist = int(sum(leg_item["distance_km"] for leg_item in legs))

    # 2. Render 3D Globe with Atmosphere
    globe_canvas = globe_renderer.render_globe(
        cam_lat, cam_lon, radius=int(cam_R), cx=GLOBE_CX, cy=GLOBE_CY
    )
    frame = Image.fromarray(cv2.cvtColor(globe_canvas, cv2.COLOR_BGR2RGBA))
    draw = ImageDraw.Draw(frame, "RGBA")

    # 3. Draw Completed & Active Flight/Road Trails
    for idx, leg in enumerate(legs):
        is_car_leg = leg.get("travel_method") == "car"
        v1 = latlon_to_vec3(leg["from_loc"]["lat"], leg["from_loc"]["lon"])
        v2 = latlon_to_vec3(leg["to_loc"]["lat"], leg["to_loc"]["lon"])

        if idx < active_leg_idx or is_outro:
            # Fully completed past leg
            max_step = 40
            pts = []
            for s in range(max_step + 1):
                vt = slerp(v1, v2, s / float(max_step))
                lat_d, lon_d = vec3_to_latlon(vt)
                if is_car_leg:
                    alt = 1.002
                else:
                    alt = 1.0 + 0.03 * math.sin(math.pi * (s / float(max_step)))
                px, py, vis = project_point_to_screen(
                    lat_d, lon_d, cam_lat, cam_lon, GLOBE_CX, GLOBE_CY, cam_R, alt
                )
                if vis:
                    pts.append((px, py))
            if len(pts) > 1:
                if is_car_leg:
                    for k in range(len(pts) - 1):
                        draw.line([pts[k], pts[k + 1]], fill=(255, 190, 0, 80), width=6)
                        draw.line([pts[k], pts[k + 1]], fill=(255, 245, 200, 160), width=2)
                else:
                    for k in range(len(pts) - 1):
                        draw.line([pts[k], pts[k + 1]], fill=(0, 240, 255, 60), width=6)
                        draw.line([pts[k], pts[k + 1]], fill=(255, 255, 255, 140), width=2)
        elif idx == active_leg_idx and not is_intro:
            # Active currently traveling leg
            max_step = max(2, int(40 * leg_progress))
            pts = []
            for s in range(max_step + 1):
                t_sub = (s / float(max_step)) * leg_progress
                vt = slerp(v1, v2, t_sub)
                lat_d, lon_d = vec3_to_latlon(vt)
                if is_car_leg:
                    alt = 1.002
                else:
                    alt = 1.0 + 0.045 * math.sin(math.pi * t_sub)
                px, py, vis = project_point_to_screen(
                    lat_d, lon_d, cam_lat, cam_lon, GLOBE_CX, GLOBE_CY, cam_R, alt
                )
                if vis:
                    pts.append((px, py))
            if len(pts) > 1:
                if is_car_leg:
                    # Outer amber/gold road glow
                    for k in range(len(pts) - 1):
                        draw.line([pts[k], pts[k + 1]], fill=(255, 200, 0, 140), width=10)
                    # Core bright road trail
                    for k in range(len(pts) - 1):
                        draw.line([pts[k], pts[k + 1]], fill=(255, 255, 240, 240), width=4)
                else:
                    # Outer Pitch Neon glow
                    for k in range(len(pts) - 1):
                        draw.line([pts[k], pts[k + 1]], fill=rgba(DARK_EMERALD_RGB, 125), width=10)
                    # Core bright trail
                    for k in range(len(pts) - 1):
                        draw.line([pts[k], pts[k + 1]], fill=rgba(TEXT_CRISP_RGB, 240), width=4)

            # Draw Vehicle Icon at Current Head (Car or Airplane)
            if pts:
                head_x, head_y = pts[-1]
                # Tangent angle
                if len(pts) >= 2:
                    p_prev = pts[-2]
                    dx = head_x - p_prev[0]
                    dy = head_y - p_prev[1]
                else:
                    dx, dy = 1, 0
                angle_deg = math.degrees(math.atan2(dy, dx)) + 90.0
                active_sprite = (
                    car_sprite if (is_car_leg and car_sprite is not None) else airplane_sprite
                )
                sprite_size = (64, 64) if is_car_leg else (72, 72)
                half_sz = sprite_size[0] // 2
                vehicle_rot = active_sprite.resize(sprite_size).rotate(
                    -angle_deg, resample=Image.Resampling.BICUBIC
                )
                frame.alpha_composite(vehicle_rot, (head_x - half_sz, head_y - half_sz))

    # 4. Draw Waypoints & Radar Pins
    all_visited_locs = [origin_loc] + [
        leg_item["to_loc"]
        for leg_item in legs[: active_leg_idx + (1 if leg_progress > 0.7 or is_outro else 0)]
    ]
    for i_loc, loc in enumerate(all_visited_locs):
        px, py, vis = project_point_to_screen(
            loc["lat"], loc["lon"], cam_lat, cam_lon, GLOBE_CX, GLOBE_CY, cam_R
        )
        if vis:
            is_loc_car = False
            if i_loc > 0 and i_loc - 1 < len(legs):
                is_loc_car = legs[i_loc - 1].get("travel_method") == "car"
            dot_color = (255, 200, 0, 240) if is_loc_car else rgba(DARK_EMERALD_RGB, 240)
            draw.ellipse(
                [px - 7, py - 7, px + 7, py + 7],
                fill=dot_color,
                outline=rgba(TEXT_CRISP_RGB, 255),
                width=2,
            )
            # Radar pulse rings on latest destination
            if not is_outro and loc == legs[active_leg_idx]["to_loc"] and leg_progress > 0.7:
                is_active_car = legs[active_leg_idx].get("travel_method") == "car"
                pulse_color = (255, 200, 0, 180) if is_active_car else rgba(DARK_EMERALD_RGB, 180)
                pulse_r = 12 + int(14 * ((frame_idx % 20) / 20.0))
                draw.ellipse(
                    [px - pulse_r, py - pulse_r, px + pulse_r, py + pulse_r],
                    outline=pulse_color,
                    width=2,
                )

    # 5. Top Header Banner (strictly below SAFE_TOP = 240)
    header_y0 = SAFE_TOP
    header_y1 = SAFE_TOP + 155
    draw.rectangle([0, header_y0, WIDTH, header_y1], fill=rgba(SLATE_CARD_RGB, 238))
    draw.line([(0, header_y1), (WIDTH, header_y1)], fill=rgba(DARK_EMERALD_RGB, 220), width=3)

    if is_outro:
        if norm_lang == "es":
            header_title = f"CARRERA DE {player_name.upper()}"
        elif norm_lang == "pt":
            header_title = f"CARREIRA DE {player_name.upper()}"
        else:
            header_title = f"{player_name.upper()}'S CAREER"
    else:
        header_title = get_career_flight_mystery_header(norm_lang)
    # Title centered in available left-to-right area (clearing odo_x0 = 832)
    header_fitted = fit_career_flight_hud_text(
        "header", header_title, lang=norm_lang, render_cache=render_cache
    )
    draw_fitted_text(
        draw,
        header_fitted,
        (HUD_HEADER_CENTER_X, header_y0 + 50),
        fill_color=rgba(TEXT_CRISP_RGB, 255),
        with_outline_and_shadow=False,
    )

    # Subtitle Pill with Nationality Flag
    pill_w, pill_h = 420, 38
    pill_x0 = 430 - (pill_w // 2)
    pill_y0 = header_y0 + 98
    curr_is_car = (
        not is_intro and not is_outro and legs[active_leg_idx].get("travel_method") == "car"
    )
    all_car = all(leg_item.get("travel_method") == "car" for leg_item in legs)

    if curr_is_car or (is_intro and all_car):
        subtitle_text = (
            "RUTA DE CARRERA • PLAYMAKER"
            if norm_lang == "es"
            else (
                "ROTA DE CARREIRA • PLAYMAKER"
                if norm_lang == "pt"
                else "CAREER ROAD TRIP • PLAYMAKER"
            )
        )
        pill_border = (255, 200, 0)
        pill_text_col = (255, 200, 0)
    else:
        subtitle_text = (
            "MAPA DE VUELOS • PLAYMAKER"
            if norm_lang == "es"
            else (
                "MAPA DE VOOS • PLAYMAKER"
                if norm_lang == "pt"
                else "CAREER FLIGHT MAP • PLAYMAKER"
            )
        )
        pill_border = DARK_EMERALD_RGB
        pill_text_col = DARK_EMERALD_RGB

    draw.rounded_rectangle(
        [pill_x0, pill_y0, pill_x0 + pill_w, pill_y0 + pill_h],
        radius=14,
        fill=DEEP_SLATE_RGB,
        outline=pill_border,
        width=2,
    )
    flag_ico = None
    if render_cache is not None:
        flag_ico = render_cache.get("flag_ico")
    if flag_ico is None:
        flag_ico = draw_flag_badge(nationality, size=(30, 20))
        if render_cache is not None:
            render_cache["flag_ico"] = flag_ico
    frame.alpha_composite(flag_ico, (pill_x0 + 12, pill_y0 + 9))
    draw.text(
        (pill_x0 + 52, pill_y0 + 19),
        subtitle_text,
        fill=pill_text_col,
        font=get_font(18, True, role="ui"),
        anchor="lm",
    )

    # 6. Live Distance Odometer (Top Right, inside safe header band)
    odo_x0, odo_y0 = WIDTH - 248, header_y0 + 18
    odo_x1, odo_y1 = WIDTH - SAFE_LEFT, header_y0 + 82
    draw.rounded_rectangle(
        [odo_x0, odo_y0, odo_x1, odo_y1],
        radius=12,
        fill=rgba(DEEP_SLATE_RGB, 235),
        outline=rgba(DARK_EMERALD_RGB, 200),
        width=2,
    )
    if is_outro:
        leg_counter_text = get_career_flight_outro_status_label(norm_lang)
    else:
        leg_counter_text = (
            f"ETAPA {min(active_leg_idx + 1, num_legs)} DE {num_legs}"
            if norm_lang in ("es", "pt")
            else f"LEG {min(active_leg_idx + 1, num_legs)} OF {num_legs}"
        )
    draw.text(
        ((odo_x0 + odo_x1) // 2, odo_y0 + 20),
        leg_counter_text,
        fill=rgba(DARK_EMERALD_RGB, 255),
        font=get_font(15, True, role="ui"),
        anchor="mm",
    )
    draw.text(
        ((odo_x0 + odo_x1) // 2, odo_y0 + 44),
        f"{accumulated_dist:,} KM",
        fill=rgba(TEXT_CRISP_RGB, 255),
        font=get_font(22, True, role="data"),
        anchor="mm",
    )

    # 7. Destination Club Glassmorphic Card (Center HUD below header)
    if not is_outro:
        card_x, card_y, card_w, card_h = 60, header_y1 + 20, 960, 205
        glass = Image.new("RGBA", (card_w, card_h), rgba(SLATE_CARD_RGB, 236))
        ImageDraw.Draw(glass).rounded_rectangle(
            [0, 0, card_w, card_h], radius=24, outline=rgba(DARK_EMERALD_RGB, 200), width=2
        )
        frame.alpha_composite(glass, (card_x, card_y))

        curr_leg = legs[active_leg_idx]
        is_car_leg = curr_leg.get("travel_method") == "car"
        if is_intro:
            disp_club = origin_club
            disp_loc = origin_loc
            if norm_lang == "es":
                disp_tag = "ORIGEN / INICIOS"
                disp_fee = "SALIDA"
                disp_dist = "CLUB DE ORIGEN"
            elif norm_lang == "pt":
                disp_tag = "ORIGEM / BASE"
                disp_fee = "PARTIDA"
                disp_dist = "CLUBE DE ORIGEM"
            else:
                disp_tag = "ORIGIN / EARLY CAREER"
                disp_fee = "DEPARTURE"
                disp_dist = "HOME BASE"
        else:
            disp_club = curr_leg["to_club"]
            disp_loc = curr_leg["to_loc"]
            if norm_lang == "es":
                disp_tag = f"TEMP. {curr_leg['season']}" if curr_leg["season"] else "FICHAJE"
                disp_fee = format_fee_label(curr_leg["fee"], lang="es")
                disp_dist = (
                    f"+{int(curr_leg['distance_km']):,} KM COCHE"
                    if is_car_leg
                    else f"+{int(curr_leg['distance_km']):,} KM VUELO"
                )
            elif norm_lang == "pt":
                disp_tag = f"TEMP. {curr_leg['season']}" if curr_leg["season"] else "TRANSFER."
                disp_fee = format_fee_label(curr_leg["fee"], lang="pt")
                disp_dist = (
                    f"+{int(curr_leg['distance_km']):,} KM CARRO"
                    if is_car_leg
                    else f"+{int(curr_leg['distance_km']):,} KM VOO"
                )
            else:
                disp_tag = f"SEASON {curr_leg['season']}" if curr_leg["season"] else "TRANSFER"
                disp_fee = format_fee_label(curr_leg["fee"], lang="en")
                disp_dist = (
                    f"+{int(curr_leg['distance_km']):,} KM DRIVEN"
                    if is_car_leg
                    else f"+{int(curr_leg['distance_km']):,} KM FLOWN"
                )

        # High-contrast light backing plate for badge so dark and light crests stand out
        badge_cx, badge_cy = card_x + 95, card_y + 102
        draw.ellipse(
            [badge_cx - 64, badge_cy - 64, badge_cx + 64, badge_cy + 64],
            fill=rgba(TEXT_CRISP_RGB, 230),
            outline=rgba(DARK_EMERALD_RGB, 235),
            width=3,
        )
        badge = get_club_badge(disp_club, (112, 112))
        frame.alpha_composite(badge, (badge_cx - 56, badge_cy - 56))

        # Club Title (left-aligned, normalized display name fitted inside destination card)
        disp_club_label = format_club_display_name(disp_club)
        club_fitted = fit_career_flight_hud_text(
            "club_title", disp_club_label.upper(), lang=norm_lang, render_cache=render_cache
        )
        if club_fitted["lines"]:
            draw.text(
                (card_x + 185, card_y + 38),
                club_fitted["lines"][0],
                fill=rgba(TEXT_CRISP_RGB, 255),
                font=club_fitted["font"],
            )

        # City & Country
        localized_country = localize_country_name(disp_loc["country"], lang=norm_lang)
        city_line = f"{disp_loc['city'].upper()}, {localized_country.upper()} [{disp_loc['code']}]"
        marker_color = (
            (255, 200, 0, 255) if (not is_intro and is_car_leg) else rgba(DARK_EMERALD_RGB, 255)
        )
        draw.ellipse([card_x + 188, card_y + 102, card_x + 200, card_y + 114], fill=marker_color)
        draw.text(
            (card_x + 210, card_y + 96),
            city_line,
            fill=rgba(MUTED_SLATE_RGB, 255),
            font=get_font(24, False, role="data"),
        )

        # Transfer & Distance Pills
        # Left pill (Fee / Tag)
        draw.rounded_rectangle(
            [card_x + 185, card_y + 140, card_x + 505, card_y + 182],
            radius=10,
            fill=rgba(DARK_EMERALD_RGB, 235),
        )
        fee_pill_text = f"{disp_tag} • {disp_fee}"
        fee_fitted = fit_career_flight_hud_text(
            "fee_pill", fee_pill_text, lang=norm_lang, render_cache=render_cache
        )
        draw_fitted_text(
            draw,
            fee_fitted,
            (card_x + 345, card_y + 161),
            fill_color=rgba(DEEP_SLATE_RGB, 255),
            with_outline_and_shadow=False,
        )

        # Right pill (Distance)
        dist_fill = (
            (255, 200, 0, 230) if (not is_intro and is_car_leg) else rgba(DEEP_SLATE_RGB, 240)
        )
        dist_text_col = (
            rgba(DEEP_SLATE_RGB, 255)
            if (not is_intro and is_car_leg)
            else rgba(DARK_EMERALD_RGB, 255)
        )
        draw.rounded_rectangle(
            [card_x + 520, card_y + 140, card_x + 780, card_y + 182],
            radius=10,
            fill=dist_fill,
            outline=rgba(DARK_EMERALD_RGB, 210),
            width=2,
        )
        draw.text(
            (card_x + 650, card_y + 161),
            disp_dist,
            fill=dist_text_col,
            font=get_font(18, True, role="ui"),
            anchor="mm",
        )
    else:
        # Outro Full Recap Summary Card
        card_x, card_y, card_w, card_h = 60, header_y1 + 20, 960, 220
        glass = Image.new("RGBA", (card_w, card_h), rgba(SLATE_CARD_RGB, 242))
        ImageDraw.Draw(glass).rounded_rectangle(
            [0, 0, card_w, card_h], radius=24, outline=rgba(DARK_EMERALD_RGB, 220), width=2
        )
        frame.alpha_composite(glass, (card_x, card_y))

        outro_title = (
            "RUTA COMPLETA DE CARRERA"
            if norm_lang == "es"
            else ("ROTA COMPLETA DE CARREIRA" if norm_lang == "pt" else "COMPLETE CAREER ROUTE")
        )
        draw.text(
            (card_x + card_w // 2, card_y + 35),
            outro_title,
            fill=rgba(DARK_EMERALD_RGB, 255),
            font=get_font(34, True, role="headline"),
            anchor="mm",
        )

        # Stats grid
        total_km = sum(leg_item["distance_km"] for leg_item in legs)
        total_fees = sum(float(leg_item["fee"] or 0) for leg_item in legs) / 1_000_000.0

        col_w = card_w // 3
        # Stat 1: Total Clubs
        draw.text(
            (card_x + col_w * 0.5, card_y + 85),
            f"{num_legs + 1}",
            fill=rgba(TEXT_CRISP_RGB, 255),
            font=get_font(44, True, role="data"),
            anchor="mm",
        )
        draw.text(
            (card_x + col_w * 0.5, card_y + 130),
            "CLUBES" if norm_lang in ("es", "pt") else "CLUBS PLAYED",
            fill=rgba(MUTED_SLATE_RGB, 255),
            font=get_font(18, True, role="ui"),
            anchor="mm",
        )

        # Stat 2: Total Km
        draw.text(
            (card_x + col_w * 1.5, card_y + 85),
            f"{int(total_km):,}",
            fill=rgba(DARK_EMERALD_RGB, 255),
            font=get_font(44, True, role="data"),
            anchor="mm",
        )
        draw.text(
            (card_x + col_w * 1.5, card_y + 130),
            "KM RECORRIDOS"
            if norm_lang == "es"
            else ("KM PERCORRIDOS" if norm_lang == "pt" else "KM TRAVELED"),
            fill=rgba(MUTED_SLATE_RGB, 255),
            font=get_font(18, True, role="ui"),
            anchor="mm",
        )

        # Stat 3: Total Fees
        fee_str = (
            f"€{int(total_fees)}M"
            if total_fees >= 1
            else ("LIBRE" if norm_lang == "es" else ("LIVRE" if norm_lang == "pt" else "FREE"))
        )
        draw.text(
            (card_x + col_w * 2.5, card_y + 85),
            fee_str,
            fill=rgba(DARK_EMERALD_RGB, 255),
            font=get_font(44, True, role="data"),
            anchor="mm",
        )
        draw.text(
            (card_x + col_w * 2.5, card_y + 130),
            "FICHAJES"
            if norm_lang == "es"
            else ("TRANSFERÊNCIAS" if norm_lang == "pt" else "TOTAL FEES"),
            fill=rgba(MUTED_SLATE_RGB, 255),
            font=get_font(18, True, role="ui"),
            anchor="mm",
        )

        # CTA Bar
        draw.rounded_rectangle(
            [card_x + 40, card_y + 160, card_x + card_w - 40, card_y + 200],
            radius=10,
            fill=DEEP_SLATE_RGB,
            outline=DARK_EMERALD_RGB,
            width=2,
        )
        if norm_lang == "es":
            cta_bar_text = f"¿LO ADIVINASTE? JUEGA EL RETO DE HOY EN {get_cta_display_url('es', uppercase=True)}"
        elif norm_lang == "pt":
            cta_bar_text = f"ACERTOU? JOGUE O DESAFIO DE HOJE EM {get_cta_display_url('pt', uppercase=True)}"
        else:
            cta_bar_text = f"DID YOU GUESS IT? PLAY TODAY'S PUZZLE ON {get_cta_display_url('en', uppercase=True)}"
        draw.text(
            (card_x + card_w // 2, card_y + 180),
            cta_bar_text,
            fill=rgba(DARK_EMERALD_RGB, 255),
            font=get_font(17 if norm_lang in ("es", "pt") else 18, True, role="ui"),
            anchor="mm",
        )

    # 8. Player Persona Portrait (Bottom Right, strictly inside y <= 1520 and x <= 920)
    if player_portrait_img:
        pw, ph = 200, 200
        portrait_x0 = SAFE_RIGHT - pw - 20  # 700 (x1 = 900 <= 920)
        portrait_y0 = SAFE_BOTTOM - ph - 70  # 1250 (y1 = 1450 <= 1520)

        if is_outro:
            cached_portrait = (
                render_cache.get("portrait_masked") if render_cache is not None else None
            )
            if cached_portrait is not None:
                p_circ, mask_c = cached_portrait
            else:
                p_circ = player_portrait_img.resize((pw, ph), Image.Resampling.LANCZOS)
                mask_c = Image.new("L", (pw, ph), 0)
                ImageDraw.Draw(mask_c).ellipse((0, 0, pw, ph), fill=255)
                if render_cache is not None:
                    render_cache["portrait_masked"] = (p_circ, mask_c)
        else:
            cached_mystery = (
                render_cache.get("portrait_mystery_masked") if render_cache is not None else None
            )
            if cached_mystery is not None:
                p_circ, mask_c = cached_mystery
            else:
                blurred = player_portrait_img.resize((pw, ph), Image.Resampling.LANCZOS).filter(
                    ImageFilter.GaussianBlur(radius=18)
                )
                scrim = Image.new("RGBA", (pw, ph), rgba(DEEP_SLATE_RGB, 215))
                p_circ = Image.alpha_composite(blurred.convert("RGBA"), scrim)
                mystery_draw = ImageDraw.Draw(p_circ, "RGBA")
                mystery_draw.text(
                    (pw // 2, ph // 2),
                    "?",
                    fill=rgba(DARK_EMERALD_RGB, 255),
                    font=get_font(104, True, role="headline"),
                    anchor="mm",
                )
                mask_c = Image.new("L", (pw, ph), 0)
                ImageDraw.Draw(mask_c).ellipse((0, 0, pw, ph), fill=255)
                if render_cache is not None:
                    render_cache["portrait_mystery_masked"] = (p_circ, mask_c)

        # Outer glowing ring
        draw.ellipse(
            [portrait_x0 - 5, portrait_y0 - 5, portrait_x0 + pw + 5, portrait_y0 + ph + 5],
            outline=rgba(DARK_EMERALD_RGB, 235),
            width=6,
        )
        frame.paste(p_circ, (portrait_x0, portrait_y0), mask_c)

        # Name Badge Pill under portrait (strictly y1 <= 1520 and x1 <= 920)
        badge_box = [portrait_x0 - 20, portrait_y0 + ph + 12, SAFE_RIGHT - 4, SAFE_BOTTOM - 12]
        draw.rounded_rectangle(
            badge_box,
            radius=12,
            fill=rgba(SLATE_CARD_RGB, 242),
            outline=rgba(DARK_EMERALD_RGB, 210),
            width=2,
        )
        if is_outro:
            badge_text = format_player_fifa_badge(player_name, puzzle_data.get("nationality", ""))
        else:
            badge_text = format_mystery_player_fifa_badge(puzzle_data.get("nationality", ""))
        badge_fitted = fit_career_flight_hud_text(
            "portrait_badge", badge_text, lang=norm_lang, render_cache=render_cache
        )
        draw_fitted_text(
            draw,
            badge_fitted,
            ((badge_box[0] + badge_box[2]) // 2, (badge_box[1] + badge_box[3]) // 2),
            fill_color=rgba(TEXT_CRISP_RGB, 255),
            with_outline_and_shadow=False,
        )

    # 9. Brand Watermark & Link (Bottom Left, strictly above caption safe zone & y <= 1520)
    draw.text(
        (60, SAFE_BOTTOM - 215),
        get_cta_display_url(norm_lang),
        fill=rgba(DARK_EMERALD_RGB, 245),
        font=get_font(30, True, role="ui"),
    )
    draw.text(
        (60, SAFE_BOTTOM - 175),
        "Quizzes Diarios de Fichajes"
        if norm_lang == "es"
        else (
            "Quizzes Diários de Transferências"
            if norm_lang == "pt"
            else "Daily Football Transfer Puzzles"
        ),
        fill=rgba(MUTED_SLATE_RGB, 230),
        font=get_font(20, False, role="data"),
    )

    result = frame.convert("RGB")
    if is_outro and render_cache is not None:
        render_cache["outro_frame"] = result
    return result


# ─────────────────────────────────────────────────────────────
# Main Video Synthesis Engine
# ─────────────────────────────────────────────────────────────
def render_career_flight_video(
    target_date=None,
    puzzle_num=None,
    output_path=None,
    force=False,
    preview_only=False,
    lang="en",
    audio_path=None,
):
    """
    Synthesizes the complete 1080x1920 MP4 video for the career flight short.
    Uses FFmpeg stdin pipe to encode at high speed without creating millions of temp image files on disk.
    """
    norm_lang = _norm_lang(lang)
    print(f"🌍 Initializing Playmaker Career Flight Video Generator [{norm_lang.upper()}]...")

    puzzle_data = load_destination_puzzle(target_date=target_date, puzzle_num_override=puzzle_num)
    player_name = puzzle_data["player_name"]
    date_str = puzzle_data["target_date"]
    p_id = puzzle_data["puzzle_id"]

    print(f"🎯 Target Player: {player_name} (Puzzle #{p_id}, Date: {date_str})")
    print(f"🌍 Total Career Journey Legs: {len(puzzle_data['legs'])}")
    for i, leg in enumerate(puzzle_data["legs"]):
        m_ico = "🚗" if leg.get("travel_method") == "car" else "✈️"
        print(
            f"   Leg {i + 1} [{m_ico} {leg.get('travel_method', 'flight').upper()}]: {leg['from_club']} -> {leg['to_club']} ({leg['season']}) [{int(leg['distance_km']):,} km]"
        )

    sanitized = player_name.replace(" ", "_").replace("'", "")
    lang_suffix = f"_{norm_lang}" if norm_lang in ("es", "pt") else ""
    if not output_path:
        output_path = os.path.join(
            BASE_DIR, f"output_career_flight_{sanitized}_{date_str}{lang_suffix}.mp4"
        )

    if (
        not force
        and not preview_only
        and os.path.exists(output_path)
        and os.path.getsize(output_path) > 1_000_000
    ):
        print(f"⚡ Video already exists at {output_path}. Skipping.")
        return output_path

    # Initialize Assets
    globe_renderer = GlobeRenderer()
    airplane_sprite = Image.open(AIRPLANE_PATH).convert("RGBA")
    car_sprite = Image.open(CAR_PATH).convert("RGBA") if os.path.exists(CAR_PATH) else None

    # Resolve Player Image
    portrait_path = resolve_player_image_path(player_name)
    player_portrait_img = None
    if os.path.exists(portrait_path):
        try:
            player_portrait_img = Image.open(portrait_path).convert("RGBA")
        except Exception:
            pass

    timeline = build_video_timeline(puzzle_data)
    print(
        f"⏱️ Total Video Duration: {timeline['total_duration']:.1f}s ({timeline['total_frames']} frames @ {FPS} FPS)"
    )

    if preview_only:
        preview_frame_idx = timeline["intro_frames"] + int(timeline["leg_frames"] * 0.5)
        print(f"📸 Generating single preview frame at frame #{preview_frame_idx}...")
        img = render_flight_frame(
            preview_frame_idx,
            timeline,
            puzzle_data,
            globe_renderer,
            airplane_sprite,
            player_portrait_img,
            car_sprite=car_sprite,
            lang=norm_lang,
        )
        preview_dir = os.path.join(BASE_DIR, "output_shorts")
        os.makedirs(preview_dir, exist_ok=True)
        preview_out = os.path.join(
            preview_dir, f"preview_career_flight_{sanitized}{lang_suffix}.jpg"
        )
        img.save(preview_out, quality=95)
        print(f"✓ Saved preview frame to {preview_out}")
        return preview_out

    # 1. Synthesize Curated Music Bed + Procedural SFX
    with tempfile.TemporaryDirectory(prefix="career_flight_") as temp_dir:
        music_bed = audio_path if (audio_path and os.path.exists(audio_path)) else None
        if music_bed is None:
            music_bed = select_audio_track(game_id="career_flight")

        audio_wav = os.path.join(temp_dir, "career_audio.wav")
        print("🎵 Synthesizing dynamic sports audio track...")
        synthesize_career_audio(timeline, audio_wav, music_bed_path=music_bed)

        # 2. Pipe Video Frames Directly to FFmpeg
        print(f"🎬 Encoding video frames with FFmpeg to {output_path}...")
        ffmpeg_cmd = build_rawvideo_pipe_cmd(
            output_path,
            width=WIDTH,
            height=HEIGHT,
            fps=FPS,
            audio_input=audio_wav,
            faststart=True,
            ffmpeg_exe=FFMPEG_EXE,
        )

        render_cache = {}
        outro_start_idx = timeline["total_frames"] - timeline["outro_frames"]
        outro_bytes = None
        with open_rawvideo_ffmpeg_pipe(ffmpeg_cmd) as pipe_stdin:
            for f_idx in range(timeline["total_frames"]):
                if f_idx >= outro_start_idx and outro_bytes is not None:
                    pipe_stdin.write(outro_bytes)
                else:
                    frame_img = render_flight_frame(
                        f_idx,
                        timeline,
                        puzzle_data,
                        globe_renderer,
                        airplane_sprite,
                        player_portrait_img,
                        car_sprite=car_sprite,
                        lang=norm_lang,
                        render_cache=render_cache,
                    )
                    frame_bytes = frame_img.tobytes()
                    if f_idx >= outro_start_idx:
                        outro_bytes = frame_bytes
                    pipe_stdin.write(frame_bytes)

                if (f_idx + 1) % 60 == 0 or f_idx == timeline["total_frames"] - 1:
                    pct = ((f_idx + 1) / float(timeline["total_frames"])) * 100.0
                    print(f"   Rendering: {f_idx + 1}/{timeline['total_frames']} ({pct:.1f}%)")

    print(
        f"✅ Successfully rendered career flight short: {output_path} ({os.path.getsize(output_path):,} bytes)"
    )
    return output_path


# ─────────────────────────────────────────────────────────────
# CLI Entry Point
# ─────────────────────────────────────────────────────────────
def main():
    parser = argparse.ArgumentParser(
        description="Playmaker Career Flight Map Short Video Generator"
    )
    parser.add_argument(
        "--date",
        type=str,
        default=None,
        help="Target date YYYY-MM-DD (defaults to n-2, two days ago)",
    )
    parser.add_argument(
        "--days-back", type=int, default=2, help="Number of days back from today (default 2)"
    )
    parser.add_argument(
        "--puzzle", type=int, default=None, help="Direct puzzle number override (1..cycleDays)"
    )
    parser.add_argument("--output", type=str, default=None, help="Output MP4 video path")
    parser.add_argument(
        "--lang",
        type=str,
        default="en",
        choices=["en", "es", "pt"],
        help="Language for on-screen labels and metadata (en, es, or pt)",
    )
    parser.add_argument(
        "--preview",
        action="store_true",
        help="Generate single preview JPEG frame instead of full video",
    )
    parser.add_argument(
        "--audio", type=str, default=None, help="Optional custom background music WAV path"
    )
    parser.add_argument(
        "--force", action="store_true", help="Force re-rendering even if output file exists"
    )

    args = parser.parse_args()

    target_dt = None
    if args.date:
        target_dt = datetime.date.fromisoformat(args.date)
    elif args.days_back:
        target_dt = get_operational_date() - datetime.timedelta(days=args.days_back)

    render_career_flight_video(
        target_date=target_dt,
        puzzle_num=args.puzzle,
        output_path=args.output,
        force=args.force,
        preview_only=args.preview,
        lang=args.lang,
        audio_path=args.audio,
    )


if __name__ == "__main__":
    main()

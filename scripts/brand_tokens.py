"""
scripts/brand_tokens.py

Canonical Playmaker ("Editorial Emerald") dark-surface brand color tokens,
typography roles, and 1080x1920 vertical social safe-zone geometry shared
across all Python short-form video renderers.

Single source of truth: brand_tokens.json (mirrored by MARKETING.md and
video_engine/src/theme.ts).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

REPO_ROOT: Path = Path(__file__).resolve().parent.parent
BRAND_TOKENS_PATH: Path = REPO_ROOT / "brand_tokens.json"


def _load_brand_tokens() -> dict[str, Any]:
    with BRAND_TOKENS_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) != 6:
        raise ValueError(f"Expected 6-digit hex color, got {hex_color!r}")
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))


BRAND_TOKENS: dict[str, Any] = _load_brand_tokens()
_COLORS: dict[str, str] = dict(BRAND_TOKENS["colors"])
_FONTS: dict[str, str] = dict(BRAND_TOKENS["fonts"])
_FONT_FILES: dict[str, str] = dict(BRAND_TOKENS["font_files"])
_SAFE_ZONE: dict[str, int] = {k: int(v) for k, v in BRAND_TOKENS["safe_zone"].items()}

# ---------------------------------------------------------------------------
# Canonical Editorial Emerald Hex Color Tokens (dark-surface video palette)
# ---------------------------------------------------------------------------
DARK_EMERALD: str = _COLORS["DARK_EMERALD"]
EDITORIAL_EMERALD: str = _COLORS["EDITORIAL_EMERALD"]
DEEP_SLATE: str = _COLORS["DEEP_SLATE"]
SLATE_CARD: str = _COLORS["SLATE_CARD"]
TEXT_CRISP: str = _COLORS["TEXT_CRISP"]
MUTED_SLATE: str = _COLORS["MUTED_SLATE"]
CTA_INK: str = _COLORS["CTA_INK"]

BRAND_COLORS: dict[str, str] = {
    "DARK_EMERALD": DARK_EMERALD,
    "EDITORIAL_EMERALD": EDITORIAL_EMERALD,
    "DEEP_SLATE": DEEP_SLATE,
    "SLATE_CARD": SLATE_CARD,
    "TEXT_CRISP": TEXT_CRISP,
    "MUTED_SLATE": MUTED_SLATE,
    "CTA_INK": CTA_INK,
}

# ---------------------------------------------------------------------------
# RGB & RGBA Tuples for Pillow / OpenCV Renderers
# ---------------------------------------------------------------------------
DARK_EMERALD_RGB: tuple[int, int, int] = _hex_to_rgb(DARK_EMERALD)
EDITORIAL_EMERALD_RGB: tuple[int, int, int] = _hex_to_rgb(EDITORIAL_EMERALD)
DEEP_SLATE_RGB: tuple[int, int, int] = _hex_to_rgb(DEEP_SLATE)
SLATE_CARD_RGB: tuple[int, int, int] = _hex_to_rgb(SLATE_CARD)
TEXT_CRISP_RGB: tuple[int, int, int] = _hex_to_rgb(TEXT_CRISP)
MUTED_SLATE_RGB: tuple[int, int, int] = _hex_to_rgb(MUTED_SLATE)
CTA_INK_RGB: tuple[int, int, int] = _hex_to_rgb(CTA_INK)

DARK_EMERALD_RGBA: tuple[int, int, int, int] = (*DARK_EMERALD_RGB, 255)
TEXT_CRISP_RGBA: tuple[int, int, int, int] = (*TEXT_CRISP_RGB, 255)
CTA_INK_RGBA: tuple[int, int, int, int] = (*CTA_INK_RGB, 255)


def rgba(rgb: tuple[int, int, int], alpha: int = 255) -> tuple[int, int, int, int]:
    """Returns an RGBA 4-tuple from an RGB 3-tuple and 0..255 alpha."""
    return (rgb[0], rgb[1], rgb[2], max(0, min(255, int(alpha))))


# ---------------------------------------------------------------------------
# Bundled OFL Brand Font Filenames (assets/fonts/ & video_engine/public/fonts/)
# ---------------------------------------------------------------------------
BRAND_FONTS: dict[str, str] = dict(_FONTS)

FONT_HEADLINE: str = _FONT_FILES["HEADLINE"]
FONT_HEADLINE_BOLD: str = _FONT_FILES["HEADLINE_BOLD"]
FONT_HEADLINE_ITALIC: str = _FONT_FILES["HEADLINE_ITALIC"]
FONT_HEADLINE_EXTRABOLD_ITALIC: str = _FONT_FILES["HEADLINE_EXTRABOLD_ITALIC"]
FONT_UI_REGULAR: str = _FONT_FILES["UI_REGULAR"]
FONT_UI_SEMIBOLD: str = _FONT_FILES["UI_SEMIBOLD"]
FONT_UI_BOLD: str = _FONT_FILES["UI_BOLD"]
FONT_DATA_REGULAR: str = _FONT_FILES["DATA_REGULAR"]
FONT_DATA_BOLD: str = _FONT_FILES["DATA_BOLD"]

BUNDLED_FONT_FILES: tuple[str, ...] = tuple(
    dict.fromkeys(
        (
            FONT_HEADLINE_BOLD,
            FONT_HEADLINE,
            FONT_HEADLINE_ITALIC,
            FONT_HEADLINE_EXTRABOLD_ITALIC,
            FONT_UI_REGULAR,
            FONT_UI_SEMIBOLD,
            FONT_UI_BOLD,
            FONT_DATA_REGULAR,
            FONT_DATA_BOLD,
        )
    )
)

# ---------------------------------------------------------------------------
# 1080x1920 Vertical Social Safe-Zone Bounds (TikTok / Reels / Shorts)
# ---------------------------------------------------------------------------
FRAME_WIDTH: int = _SAFE_ZONE["FRAME_WIDTH"]
FRAME_HEIGHT: int = _SAFE_ZONE["FRAME_HEIGHT"]

# Top platform chrome (search, tabs, live badges): y < 240
SAFE_TOP: int = _SAFE_ZONE["SAFE_TOP"]

# Bottom caption / audio ticker / CTA danger zone: y > 1520
SAFE_BOTTOM: int = _SAFE_ZONE["SAFE_BOTTOM"]

# Left horizontal margin
SAFE_LEFT: int = _SAFE_ZONE["SAFE_LEFT"]

# Right interactive action rail (like/comment/share/bookmark): x > 920 at y = 900..1650
SAFE_RIGHT: int = _SAFE_ZONE["SAFE_RIGHT"]
RIGHT_RAIL_Y_MIN: int = _SAFE_ZONE["RIGHT_RAIL_Y_MIN"]
RIGHT_RAIL_Y_MAX: int = _SAFE_ZONE["RIGHT_RAIL_Y_MAX"]
SAFE_RIGHT_FULL: int = FRAME_WIDTH - SAFE_LEFT  # 1032 when outside right-rail rows

SAFE_ZONE: dict[str, int] = dict(_SAFE_ZONE)


def is_rect_in_safe_zone(
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    *,
    enforce_right_rail: bool = True,
) -> bool:
    """Checks whether a bounding box (x0, y0, x1, y1) stays within the 1080x1920 safe zone."""
    if y0 < SAFE_TOP or y1 > SAFE_BOTTOM:
        return False
    if x0 < SAFE_LEFT:
        return False
    intersects_right_rail_rows = y1 > RIGHT_RAIL_Y_MIN and y0 < RIGHT_RAIL_Y_MAX
    if enforce_right_rail and intersects_right_rail_rows:
        return x1 <= SAFE_RIGHT
    return x1 <= SAFE_RIGHT_FULL

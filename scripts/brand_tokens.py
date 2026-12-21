"""
scripts/brand_tokens.py

Canonical Playmaker ("Pitch Neon") brand color tokens, typography roles, and
1080x1920 vertical social safe-zone geometry shared across all Python short-form
video renderers.

Source of truth: MARKETING.md (Brand Design Tokens & Typography) and
video_engine/src/theme.ts (Remotion TypeScript parity).
"""

from __future__ import annotations

# ---------------------------------------------------------------------------
# Canonical MARKETING.md Hex Color Tokens
# ---------------------------------------------------------------------------
PITCH_NEON: str = "#39FF14"
PITCH_BLACK: str = "#0E0E0E"
DEEP_CHARCOAL: str = "#131313"
TEXT_CRISP: str = "#E5E2E1"
MUTED_SLATE: str = "#A3A3A3"

BRAND_COLORS: dict[str, str] = {
    "PITCH_NEON": PITCH_NEON,
    "PITCH_BLACK": PITCH_BLACK,
    "DEEP_CHARCOAL": DEEP_CHARCOAL,
    "TEXT_CRISP": TEXT_CRISP,
    "MUTED_SLATE": MUTED_SLATE,
}

# ---------------------------------------------------------------------------
# RGB & RGBA Tuples for Pillow / OpenCV Renderers
# ---------------------------------------------------------------------------
PITCH_NEON_RGB: tuple[int, int, int] = (57, 255, 20)
PITCH_BLACK_RGB: tuple[int, int, int] = (14, 14, 14)
DEEP_CHARCOAL_RGB: tuple[int, int, int] = (19, 19, 19)
TEXT_CRISP_RGB: tuple[int, int, int] = (229, 226, 225)
MUTED_SLATE_RGB: tuple[int, int, int] = (163, 163, 163)

PITCH_NEON_RGBA: tuple[int, int, int, int] = (57, 255, 20, 255)
PITCH_BLACK_RGBA: tuple[int, int, int, int] = (14, 14, 14, 255)
DEEP_CHARCOAL_RGBA: tuple[int, int, int, int] = (19, 19, 19, 255)
TEXT_CRISP_RGBA: tuple[int, int, int, int] = (229, 226, 225, 255)
MUTED_SLATE_RGBA: tuple[int, int, int, int] = (163, 163, 163, 255)


def rgba(rgb: tuple[int, int, int], alpha: int = 255) -> tuple[int, int, int, int]:
    """Returns an RGBA 4-tuple from an RGB 3-tuple and 0..255 alpha."""
    return (rgb[0], rgb[1], rgb[2], max(0, min(255, int(alpha))))


# ---------------------------------------------------------------------------
# Bundled OFL Brand Font Filenames (assets/fonts/ & video_engine/public/fonts/)
# ---------------------------------------------------------------------------
FONT_HEADLINE: str = "Anton-Regular.ttf"
FONT_UI_REGULAR: str = "SpaceGrotesk-Regular.ttf"
FONT_UI_SEMIBOLD: str = "SpaceGrotesk-SemiBold.ttf"
FONT_UI_BOLD: str = "SpaceGrotesk-Bold.ttf"
FONT_DATA_REGULAR: str = "ArchivoNarrow-Regular.ttf"
FONT_DATA_BOLD: str = "ArchivoNarrow-Bold.ttf"

BUNDLED_FONT_FILES: tuple[str, ...] = (
    FONT_HEADLINE,
    FONT_UI_REGULAR,
    FONT_UI_SEMIBOLD,
    FONT_UI_BOLD,
    FONT_DATA_REGULAR,
    FONT_DATA_BOLD,
)

# ---------------------------------------------------------------------------
# 1080x1920 Vertical Social Safe-Zone Bounds (TikTok / Reels / Shorts)
# ---------------------------------------------------------------------------
FRAME_WIDTH: int = 1080
FRAME_HEIGHT: int = 1920

# Top platform chrome (search, tabs, live badges): y < 240
SAFE_TOP: int = 240

# Bottom caption / audio ticker / CTA danger zone: y > 1520
SAFE_BOTTOM: int = 1520

# Left horizontal margin
SAFE_LEFT: int = 48

# Right interactive action rail (like/comment/share/bookmark): x > 920 at y = 900..1650
SAFE_RIGHT: int = 920
RIGHT_RAIL_Y_MIN: int = 900
RIGHT_RAIL_Y_MAX: int = 1650
SAFE_RIGHT_FULL: int = FRAME_WIDTH - SAFE_LEFT  # 1032 when outside right-rail rows

SAFE_ZONE: dict[str, int] = {
    "FRAME_WIDTH": FRAME_WIDTH,
    "FRAME_HEIGHT": FRAME_HEIGHT,
    "SAFE_TOP": SAFE_TOP,
    "SAFE_BOTTOM": SAFE_BOTTOM,
    "SAFE_LEFT": SAFE_LEFT,
    "SAFE_RIGHT": SAFE_RIGHT,
    "RIGHT_RAIL_Y_MIN": RIGHT_RAIL_Y_MIN,
    "RIGHT_RAIL_Y_MAX": RIGHT_RAIL_Y_MAX,
}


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

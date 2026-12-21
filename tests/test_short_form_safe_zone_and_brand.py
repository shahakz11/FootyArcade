"""Tests for the canonical Pitch Neon brand system and 1080x1920 vertical social safe zones."""

from __future__ import annotations

import os
import re
from pathlib import Path

import numpy as np
import pytest
from PIL import ImageFont

from scripts.brand_tokens import (
    BRAND_COLORS,
    BUNDLED_FONT_FILES,
    DEEP_CHARCOAL,
    FRAME_HEIGHT,
    FRAME_WIDTH,
    MUTED_SLATE,
    PITCH_BLACK,
    PITCH_NEON,
    RIGHT_RAIL_Y_MAX,
    RIGHT_RAIL_Y_MIN,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    SAFE_TOP,
    SAFE_ZONE,
    TEXT_CRISP,
    is_rect_in_safe_zone,
)
from scripts.render_helpers import (
    DEFAULT_CAPTION_SAFE_X,
    DEFAULT_CAPTION_SAFE_Y,
    get_font,
)

REPO_ROOT = Path(__file__).resolve().parent.parent

PYTHON_RENDERERS = [
    REPO_ROOT / "render_career_flight_short.py",
    REPO_ROOT / "record_real_ui_short.py",
    REPO_ROOT / "render_arcade_short.py",
    REPO_ROOT / "render_played_with_short.py",
    REPO_ROOT / "render_teammates_short.py",
    REPO_ROOT / "render_ugc_short.py",
]

REMOTION_COMPONENTS = [
    REPO_ROOT / "video_engine" / "src" / "components" / "HUDOverlay.tsx",
    REPO_ROOT / "video_engine" / "src" / "components" / "BackgroundLayer.tsx",
    REPO_ROOT / "video_engine" / "src" / "components" / "ComparisonCard.tsx",
    REPO_ROOT / "video_engine" / "src" / "LineMUpComposition.tsx",
]


def _extract_ts_object_map(source: str, export_name: str) -> dict[str, str]:
    pattern = rf"export const {export_name}\s*=\s*\{{([^}}]+)\}}"
    match = re.search(pattern, source, flags=re.DOTALL)
    assert match, f"Could not find `export const {export_name}` in theme.ts"
    body = match.group(1)
    pairs: dict[str, str] = {}
    for key, val in re.findall(r"([A-Z0-9_]+)\s*:\s*([^,\n]+)", body):
        pairs[key.strip()] = val.strip().strip("'\"")
    return pairs


def test_brand_tokens_match_marketing_md_and_remotion_theme():
    marketing_md = (REPO_ROOT / "MARKETING.md").read_text(encoding="utf-8")
    for token_name, hex_value in BRAND_COLORS.items():
        assert hex_value.lower() in marketing_md.lower(), (
            f"{token_name} ({hex_value}) missing from MARKETING.md"
        )

    assert PITCH_NEON == "#39FF14"
    assert PITCH_BLACK == "#0E0E0E"
    assert DEEP_CHARCOAL == "#131313"
    assert TEXT_CRISP == "#E5E2E1"
    assert MUTED_SLATE == "#A3A3A3"

    theme_ts = (REPO_ROOT / "video_engine" / "src" / "theme.ts").read_text(encoding="utf-8")
    ts_colors = _extract_ts_object_map(theme_ts, "BRAND_COLORS")
    assert ts_colors == BRAND_COLORS

    ts_safe_zone = {k: int(v) for k, v in _extract_ts_object_map(theme_ts, "SAFE_ZONE").items()}
    assert ts_safe_zone == SAFE_ZONE
    assert (FRAME_WIDTH, FRAME_HEIGHT) == (1080, 1920)
    assert (SAFE_TOP, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT) == (240, 1520, 48, 920)
    assert (RIGHT_RAIL_Y_MIN, RIGHT_RAIL_Y_MAX) == (900, 1650)


def test_safe_zone_helper_bounds():
    assert is_rect_in_safe_zone(48, 240, 920, 1520)
    assert not is_rect_in_safe_zone(48, 239, 920, 400)
    assert not is_rect_in_safe_zone(48, 1300, 920, 1521)
    assert not is_rect_in_safe_zone(48, 1000, 950, 1200)
    # Outside right-rail rows (y < 900), full horizontal margin up to 1032 is allowed
    assert is_rect_in_safe_zone(48, 260, 1020, 420)


def test_bundled_ofl_fonts_exist_and_load():
    assets_fonts = REPO_ROOT / "assets" / "fonts"
    remotion_fonts = REPO_ROOT / "video_engine" / "public" / "fonts"

    # Existing Arial fallback fonts must remain intact
    assert (assets_fonts / "Arial.ttf").is_file()
    assert (assets_fonts / "Arial-Bold.ttf").is_file()

    for font_filename in BUNDLED_FONT_FILES:
        py_path = assets_fonts / font_filename
        ts_path = remotion_fonts / font_filename
        assert py_path.is_file(), f"Missing Python bundled font: {py_path}"
        assert ts_path.is_file(), f"Missing Remotion bundled font: {ts_path}"
        assert py_path.stat().st_size > 10_000
        assert ts_path.stat().st_size > 10_000

    for role, bold, expected_stem in [
        ("headline", True, "Anton-Regular"),
        ("ui", False, "SpaceGrotesk-Regular"),
        ("ui", True, "SpaceGrotesk-Bold"),
        ("data", False, "ArchivoNarrow-Regular"),
        ("data", True, "ArchivoNarrow-Bold"),
    ]:
        loaded = get_font(42, bold=bold, role=role)
        assert isinstance(loaded, ImageFont.FreeTypeFont)
        assert expected_stem in os.path.basename(getattr(loaded, "path", ""))


def test_remotion_style_css_uses_local_fonts_only():
    css = (REPO_ROOT / "video_engine" / "src" / "style.css").read_text(encoding="utf-8")
    assert "fonts.googleapis.com" not in css
    assert "@import" not in css
    assert "@font-face" in css
    for family in ("Anton", "Space Grotesk", "Archivo Narrow"):
        assert family in css
    for font_filename in BUNDLED_FONT_FILES:
        assert f"fonts/{font_filename}" in css


def test_tight_header_stadium_html_brand_and_safe_zone():
    html = (REPO_ROOT / "tight_header_stadium.html").read_text(encoding="utf-8")
    assert "#060911" not in html.upper()
    assert "#00F0FF" not in html.upper()
    assert PITCH_NEON in html.upper()
    assert PITCH_BLACK in html.upper()
    for family in ("Anton", "Space Grotesk", "Archivo Narrow"):
        assert family in html
    footer_match = re.search(
        r"\.broadcast-footer\s*\{[^}]*bottom:\s*(\d+)px", html, flags=re.DOTALL
    )
    assert footer_match, "Expected .broadcast-footer bottom offset in tight_header_stadium.html"
    assert int(footer_match.group(1)) >= 400


@pytest.mark.parametrize("renderer_path", PYTHON_RENDERERS, ids=lambda p: p.name)
def test_python_renderers_import_brand_tokens_and_drop_off_brand_colors(renderer_path: Path):
    source = renderer_path.read_text(encoding="utf-8")
    assert "brand_tokens" in source, f"{renderer_path.name} must import scripts.brand_tokens"

    forbidden_tokens = [
        "#ff0055",
        "#00f0ff",
        "CYAN_SHOCK",
        "ACCENT_PINK",
        "(0, 240, 255)",
        "(64, 196, 255)",
        "(0, 230, 118)",
        "#060911",
    ]
    lowered = source.lower()
    for bad in forbidden_tokens:
        assert bad.lower() not in lowered, f"Found off-brand token {bad!r} in {renderer_path.name}"


@pytest.mark.parametrize("component_path", REMOTION_COMPONENTS, ids=lambda p: p.name)
def test_remotion_components_use_theme_and_drop_off_brand_colors(component_path: Path):
    source = component_path.read_text(encoding="utf-8")
    assert "theme" in source, f"{component_path.name} must import from theme.ts"

    forbidden_tokens = [
        "#040B1A",
        "#0A1428",
        "#060911",
        "#00F0FF",
        "#FF0055",
        "rgba(59, 130, 246",
        "rgba(37, 99, 235",
    ]
    upper = source.upper()
    for bad in forbidden_tokens:
        assert bad.upper() not in upper, f"Found off-brand token {bad!r} in {component_path.name}"


def test_render_helpers_default_caption_in_safe_zone():
    assert DEFAULT_CAPTION_SAFE_X[0] >= SAFE_LEFT
    assert DEFAULT_CAPTION_SAFE_X[1] <= SAFE_RIGHT
    assert DEFAULT_CAPTION_SAFE_Y[0] >= SAFE_TOP
    assert DEFAULT_CAPTION_SAFE_Y[1] <= SAFE_BOTTOM


def test_arcade_layout_constants_and_rendered_frame_in_safe_zone():
    import render_arcade_short as arcade

    assert arcade.HEADER_Y >= SAFE_TOP
    assert arcade.CTA_Y + arcade.CTA_HEIGHT <= SAFE_BOTTOM
    assert arcade.CARD_X >= SAFE_LEFT
    assert arcade.CARD_X + arcade.CARD_WIDTH <= SAFE_RIGHT

    header = arcade.render_top_header("CAN YOU GUESS THIS CLUB?")
    assert header.size == (FRAME_WIDTH, arcade.HEADER_HEIGHT)
    assert is_rect_in_safe_zone(
        SAFE_LEFT,
        arcade.HEADER_Y,
        FRAME_WIDTH - SAFE_LEFT,
        arcade.HEADER_Y + header.height,
        enforce_right_rail=False,
    )

    cta = arcade.render_bottom_cta()
    assert cta.size == (FRAME_WIDTH, arcade.CTA_HEIGHT)
    # Check CTA non-transparent pixels stay left of SAFE_RIGHT (x <= 920)
    cta_alpha = np.asarray(cta)[:, :, 3]
    _, cta_xs = np.where(cta_alpha > 20)
    assert len(cta_xs) > 0
    assert int(cta_xs.min()) >= SAFE_LEFT
    assert int(cta_xs.max()) <= SAFE_RIGHT

    card = arcade.render_transfer_card(
        "AS Monaco", "Real Madrid", "€180M", player_name="Kylian Mbappé"
    )
    assert card.size[0] == arcade.CARD_WIDTH
    assert arcade.CARD_X + card.size[0] <= SAFE_RIGHT


def test_ugc_static_overlay_pixels_stay_in_safe_zone():
    import render_ugc_short as ugc

    sample = {
        "mode": "player_chain",
        "is_country": False,
        "entity_1": "Real Madrid",
        "entity_2": "Chelsea",
        "seed_player": "Eden Hazard",
    }
    overlay = ugc.build_ugc_static_overlay(sample)
    assert overlay.size == (FRAME_WIDTH, FRAME_HEIGHT)

    alpha = np.asarray(overlay)[:, :, 3]
    # Base scrim has alpha == 50; rendered text & strokes have alpha > 80
    fg_mask = alpha > 80
    ys, xs = np.where(fg_mask)
    assert len(ys) > 0, "UGC overlay should contain visible text"
    assert int(ys.min()) >= SAFE_TOP, f"UGC text entered top danger zone: y={ys.min()}"
    assert int(ys.max()) <= SAFE_BOTTOM, f"UGC text entered bottom danger zone: y={ys.max()}"

    rail_mask = fg_mask[RIGHT_RAIL_Y_MIN:SAFE_BOTTOM, SAFE_RIGHT + 1 :]
    assert not rail_mask.any(), "UGC text entered right interactive rail (x > 920 at y >= 900)"


def test_real_ui_short_overlay_css_in_safe_zone_and_non_blocking():
    source = (REPO_ROOT / "record_real_ui_short.py").read_text(encoding="utf-8")
    assert "pointer-events: none" in source
    assert "bottom: 205px" in source or "bottom: 200px" in source
    assert "top: 124px" in source or "top: 120px" in source
    assert PITCH_NEON in source or "PITCH_NEON" in source

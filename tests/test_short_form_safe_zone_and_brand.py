"""Tests for the canonical Pitch Neon brand system and 1080x1920 vertical social safe zones."""

from __future__ import annotations

import os
import re
import unittest
from pathlib import Path

import numpy as np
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
    REPO_ROOT / "render_this_and_that_final_video.py",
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
    if not match:
        raise AssertionError(f"Could not find `export const {export_name}` in theme.ts")
    body = match.group(1)
    pairs: dict[str, str] = {}
    for key, val in re.findall(r"([A-Z0-9_]+)\s*:\s*([^,\n]+)", body):
        pairs[key.strip()] = val.strip().strip("'\"")
    return pairs


class TestShortFormSafeZoneAndBrand(unittest.TestCase):
    def test_brand_tokens_match_marketing_md_and_remotion_theme(self):
        marketing_md = (REPO_ROOT / "MARKETING.md").read_text(encoding="utf-8")
        for token_name, hex_value in BRAND_COLORS.items():
            self.assertIn(
                hex_value.lower(),
                marketing_md.lower(),
                f"{token_name} ({hex_value}) missing from MARKETING.md",
            )

        self.assertEqual(PITCH_NEON, "#39FF14")
        self.assertEqual(PITCH_BLACK, "#0E0E0E")
        self.assertEqual(DEEP_CHARCOAL, "#131313")
        self.assertEqual(TEXT_CRISP, "#E5E2E1")
        self.assertEqual(MUTED_SLATE, "#A3A3A3")

        theme_ts = (REPO_ROOT / "video_engine" / "src" / "theme.ts").read_text(encoding="utf-8")
        ts_colors = _extract_ts_object_map(theme_ts, "BRAND_COLORS")
        self.assertEqual(ts_colors, BRAND_COLORS)

        ts_safe_zone = {k: int(v) for k, v in _extract_ts_object_map(theme_ts, "SAFE_ZONE").items()}
        self.assertEqual(ts_safe_zone, SAFE_ZONE)
        self.assertEqual((FRAME_WIDTH, FRAME_HEIGHT), (1080, 1920))
        self.assertEqual((SAFE_TOP, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT), (240, 1520, 48, 920))
        self.assertEqual((RIGHT_RAIL_Y_MIN, RIGHT_RAIL_Y_MAX), (900, 1650))

    def test_safe_zone_helper_bounds(self):
        self.assertTrue(is_rect_in_safe_zone(48, 240, 920, 1520))
        self.assertFalse(is_rect_in_safe_zone(48, 239, 920, 400))
        self.assertFalse(is_rect_in_safe_zone(48, 1300, 920, 1521))
        self.assertFalse(is_rect_in_safe_zone(48, 1000, 950, 1200))
        # Outside right-rail rows (y < 900), full horizontal margin up to 1032 is allowed
        self.assertTrue(is_rect_in_safe_zone(48, 260, 1020, 420))

    def test_bundled_ofl_fonts_exist_and_load(self):
        assets_fonts = REPO_ROOT / "assets" / "fonts"
        remotion_fonts = REPO_ROOT / "video_engine" / "public" / "fonts"

        # Existing Arial fallback fonts must remain intact
        self.assertTrue((assets_fonts / "Arial.ttf").is_file())
        self.assertTrue((assets_fonts / "Arial-Bold.ttf").is_file())

        for font_filename in BUNDLED_FONT_FILES:
            py_path = assets_fonts / font_filename
            ts_path = remotion_fonts / font_filename
            self.assertTrue(py_path.is_file(), f"Missing Python bundled font: {py_path}")
            self.assertTrue(ts_path.is_file(), f"Missing Remotion bundled font: {ts_path}")
            self.assertGreater(py_path.stat().st_size, 10_000)
            self.assertGreater(ts_path.stat().st_size, 10_000)

        for role, bold, expected_stem in [
            ("headline", True, "Anton-Regular"),
            ("ui", False, "SpaceGrotesk-Regular"),
            ("ui", True, "SpaceGrotesk-Bold"),
            ("data", False, "ArchivoNarrow-Regular"),
            ("data", True, "ArchivoNarrow-Bold"),
        ]:
            loaded = get_font(42, bold=bold, role=role)
            self.assertIsInstance(loaded, ImageFont.FreeTypeFont)
            self.assertIn(expected_stem, os.path.basename(getattr(loaded, "path", "")))

    def test_remotion_style_css_uses_local_fonts_only(self):
        css = (REPO_ROOT / "video_engine" / "src" / "style.css").read_text(encoding="utf-8")
        self.assertNotIn("fonts.googleapis.com", css)
        self.assertNotIn("@import", css)
        self.assertIn("@font-face", css)
        for family in ("Anton", "Space Grotesk", "Archivo Narrow"):
            self.assertIn(family, css)
        for font_filename in BUNDLED_FONT_FILES:
            self.assertIn(f"fonts/{font_filename}", css)

    def test_tight_header_stadium_html_brand_and_safe_zone(self):
        from scripts.render_helpers import render_caption_overlay
        import render_this_and_that_final_video as tat

        html = (REPO_ROOT / "tight_header_stadium.html").read_text(encoding="utf-8")
        self.assertNotIn("fonts.googleapis.com", html)
        self.assertNotIn("#060911", html.upper())
        self.assertNotIn("#00F0FF", html.upper())
        self.assertIn(PITCH_NEON, html.upper())
        self.assertIn(PITCH_BLACK, html.upper())
        for family in ("Anton", "Space Grotesk", "Archivo Narrow"):
            self.assertIn(family, html)

        footer_block_match = re.search(r"\.broadcast-footer\s*\{([^}]*)\}", html, flags=re.DOTALL)
        self.assertIsNotNone(
            footer_block_match, "Expected .broadcast-footer rule in tight_header_stadium.html"
        )
        footer_css = footer_block_match.group(1)
        bottom_match = re.search(r"bottom:\s*(\d+)px", footer_css)
        left_match = re.search(r"left:\s*(\d+)px", footer_css)
        width_match = re.search(r"width:\s*(\d+)px", footer_css)
        self.assertIsNotNone(bottom_match, "Expected bottom offset in .broadcast-footer")
        self.assertIsNotNone(left_match, "Expected left offset in .broadcast-footer")
        self.assertIsNotNone(width_match, "Expected width in .broadcast-footer")

        footer_bottom = int(bottom_match.group(1))
        footer_left = int(left_match.group(1))
        footer_width = int(width_match.group(1))
        self.assertGreaterEqual(footer_bottom, 400)
        self.assertGreaterEqual(footer_left, SAFE_LEFT)
        self.assertLessEqual(footer_left + footer_width, SAFE_RIGHT)
        self.assertTrue(
            is_rect_in_safe_zone(
                footer_left,
                FRAME_HEIGHT - footer_bottom - 140,
                footer_left + footer_width,
                FRAME_HEIGHT - footer_bottom,
            )
        )

        # Verify rendered caption pills stay strictly inside [SAFE_LEFT, SAFE_RIGHT] x [SAFE_TOP, SAFE_BOTTOM]
        for sample_caption in (
            "This and That! Name players matching Played for Chelsea and Played for Bayern Munich!",
            "¡Esto y Aquello! ¡Nombra jugadores que cumplan Jugó en el Chelsea y Jugó en el Bayern Munich!",
        ):
            pill = render_caption_overlay(
                sample_caption,
                width=FRAME_WIDTH,
                height=FRAME_HEIGHT,
                safe_x=DEFAULT_CAPTION_SAFE_X,
                safe_y=tat.CAPTION_SAFE_Y,
            )
            alpha = np.asarray(pill)[:, :, 3]
            ys, xs = np.where(alpha > 20)
            self.assertGreater(len(xs), 0)
            self.assertGreaterEqual(int(xs.min()), SAFE_LEFT)
            self.assertLessEqual(int(xs.max()), SAFE_RIGHT)
            self.assertGreaterEqual(int(ys.min()), SAFE_TOP)
            self.assertLessEqual(int(ys.max()), SAFE_BOTTOM)

    def test_python_renderers_import_brand_tokens_and_drop_off_brand_colors(self):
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
        for renderer_path in PYTHON_RENDERERS:
            with self.subTest(renderer=renderer_path.name):
                source = renderer_path.read_text(encoding="utf-8")
                self.assertIn(
                    "brand_tokens", source, f"{renderer_path.name} must import scripts.brand_tokens"
                )
                lowered = source.lower()
                for bad in forbidden_tokens:
                    self.assertNotIn(
                        bad.lower(),
                        lowered,
                        f"Found off-brand token {bad!r} in {renderer_path.name}",
                    )

    def test_remotion_components_use_theme_and_drop_off_brand_colors(self):
        forbidden_tokens = [
            "#040B1A",
            "#0A1428",
            "#060911",
            "#00F0FF",
            "#FF0055",
            "rgba(59, 130, 246",
            "rgba(37, 99, 235",
        ]
        for component_path in REMOTION_COMPONENTS:
            with self.subTest(component=component_path.name):
                source = component_path.read_text(encoding="utf-8")
                self.assertIn("theme", source, f"{component_path.name} must import from theme.ts")
                upper = source.upper()
                for bad in forbidden_tokens:
                    self.assertNotIn(
                        bad.upper(),
                        upper,
                        f"Found off-brand token {bad!r} in {component_path.name}",
                    )

    def test_render_helpers_default_caption_in_safe_zone(self):
        self.assertGreaterEqual(DEFAULT_CAPTION_SAFE_X[0], SAFE_LEFT)
        self.assertLessEqual(DEFAULT_CAPTION_SAFE_X[1], SAFE_RIGHT)
        self.assertGreaterEqual(DEFAULT_CAPTION_SAFE_Y[0], SAFE_TOP)
        self.assertLessEqual(DEFAULT_CAPTION_SAFE_Y[1], SAFE_BOTTOM)

    def test_arcade_layout_constants_and_rendered_frame_in_safe_zone(self):
        import render_arcade_short as arcade

        self.assertGreaterEqual(arcade.HEADER_Y, SAFE_TOP)
        self.assertLessEqual(arcade.CTA_Y + arcade.CTA_HEIGHT, SAFE_BOTTOM)
        self.assertGreaterEqual(arcade.CARD_X, SAFE_LEFT)
        self.assertLessEqual(arcade.CARD_X + arcade.CARD_WIDTH, SAFE_RIGHT)

        header = arcade.render_top_header("CAN YOU GUESS THIS CLUB?")
        self.assertEqual(header.size, (FRAME_WIDTH, arcade.HEADER_HEIGHT))
        self.assertTrue(
            is_rect_in_safe_zone(
                SAFE_LEFT,
                arcade.HEADER_Y,
                FRAME_WIDTH - SAFE_LEFT,
                arcade.HEADER_Y + header.height,
                enforce_right_rail=False,
            )
        )

        cta = arcade.render_bottom_cta()
        self.assertEqual(cta.size, (FRAME_WIDTH, arcade.CTA_HEIGHT))
        # Check CTA non-transparent pixels stay left of SAFE_RIGHT (x <= 920)
        cta_alpha = np.asarray(cta)[:, :, 3]
        _, cta_xs = np.where(cta_alpha > 20)
        self.assertGreater(len(cta_xs), 0)
        self.assertGreaterEqual(int(cta_xs.min()), SAFE_LEFT)
        self.assertLessEqual(int(cta_xs.max()), SAFE_RIGHT)

        card = arcade.render_transfer_card(
            "AS Monaco", "Real Madrid", "€180M", player_name="Kylian Mbappé"
        )
        self.assertEqual(card.size[0], arcade.CARD_WIDTH)
        self.assertLessEqual(arcade.CARD_X + card.size[0], SAFE_RIGHT)

    def test_ugc_static_overlay_pixels_stay_in_safe_zone(self):
        import render_ugc_short as ugc

        sample = {
            "mode": "player_chain",
            "is_country": False,
            "entity_1": "Real Madrid",
            "entity_2": "Chelsea",
            "seed_player": "Eden Hazard",
        }
        overlay = ugc.build_ugc_static_overlay(sample)
        self.assertEqual(overlay.size, (FRAME_WIDTH, FRAME_HEIGHT))

        alpha = np.asarray(overlay)[:, :, 3]
        # Base scrim has alpha == 50; rendered text & strokes have alpha > 80
        fg_mask = alpha > 80
        ys, xs = np.where(fg_mask)
        self.assertGreater(len(ys), 0, "UGC overlay should contain visible text")
        self.assertGreaterEqual(
            int(ys.min()), SAFE_TOP, f"UGC text entered top danger zone: y={ys.min()}"
        )
        self.assertLessEqual(
            int(ys.max()), SAFE_BOTTOM, f"UGC text entered bottom danger zone: y={ys.max()}"
        )

        rail_mask = fg_mask[RIGHT_RAIL_Y_MIN:SAFE_BOTTOM, SAFE_RIGHT + 1 :]
        self.assertFalse(
            rail_mask.any(), "UGC text entered right interactive rail (x > 920 at y >= 900)"
        )

    def test_real_ui_short_overlay_css_in_safe_zone_and_non_blocking(self):
        source = (REPO_ROOT / "record_real_ui_short.py").read_text(encoding="utf-8")
        self.assertIn("pointer-events: none", source)
        self.assertTrue("bottom: 205px" in source or "bottom: 200px" in source)
        self.assertTrue("top: 124px" in source or "top: 120px" in source)
        self.assertTrue(PITCH_NEON in source or "PITCH_NEON" in source)


if __name__ == "__main__":
    unittest.main()

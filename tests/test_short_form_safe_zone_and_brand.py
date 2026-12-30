"""Tests for the canonical Editorial Emerald brand system and 1080x1920 vertical social safe zones."""

from __future__ import annotations

import json
import os
import re
import unittest
from pathlib import Path

import numpy as np
from PIL import ImageFont

from scripts.brand_tokens import (
    BRAND_COLORS,
    BRAND_FONTS,
    BRAND_TOKENS_PATH,
    BUNDLED_FONT_FILES,
    CTA_INK,
    DARK_EMERALD,
    DEEP_SLATE,
    EDITORIAL_EMERALD,
    FRAME_HEIGHT,
    FRAME_WIDTH,
    MUTED_SLATE,
    RIGHT_RAIL_Y_MAX,
    RIGHT_RAIL_Y_MIN,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    SAFE_TOP,
    SAFE_ZONE,
    SLATE_CARD,
    TEXT_CRISP,
    is_rect_in_safe_zone,
)
from scripts.render_helpers import get_font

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
        manifest = json.loads(BRAND_TOKENS_PATH.read_text(encoding="utf-8"))
        self.assertEqual(manifest["colors"], BRAND_COLORS)
        self.assertEqual(manifest["fonts"], BRAND_FONTS)
        self.assertEqual(manifest["safe_zone"], SAFE_ZONE)

        marketing_md = (REPO_ROOT / "MARKETING.md").read_text(encoding="utf-8")
        for token_name, hex_value in BRAND_COLORS.items():
            self.assertIn(
                hex_value.lower(),
                marketing_md.lower(),
                f"{token_name} ({hex_value}) missing from MARKETING.md",
            )

        self.assertEqual(DARK_EMERALD, "#10B981")
        self.assertEqual(EDITORIAL_EMERALD, "#059669")
        self.assertEqual(DEEP_SLATE, "#0F172A")
        self.assertEqual(SLATE_CARD, "#1E293B")
        self.assertEqual(TEXT_CRISP, "#F8FAFC")
        self.assertEqual(MUTED_SLATE, "#94A3B8")
        self.assertEqual(CTA_INK, "#020617")

        theme_ts = (REPO_ROOT / "video_engine" / "src" / "theme.ts").read_text(encoding="utf-8")
        self.assertIn("brand_tokens.json", theme_ts)
        ts_colors = _extract_ts_object_map(theme_ts, "BRAND_COLORS")
        self.assertEqual(set(ts_colors.keys()), set(BRAND_COLORS.keys()))
        for key, expr in ts_colors.items():
            self.assertEqual(expr, f"brandTokens.colors.{key}")

        ts_safe_zone = _extract_ts_object_map(theme_ts, "SAFE_ZONE")
        self.assertEqual(set(ts_safe_zone.keys()), set(SAFE_ZONE.keys()))
        for key, expr in ts_safe_zone.items():
            self.assertEqual(expr, f"brandTokens.safe_zone.{key}")

        ts_fonts = _extract_ts_object_map(theme_ts, "BRAND_FONTS")
        self.assertEqual(set(ts_fonts.keys()), set(BRAND_FONTS.keys()))
        for key, expr in ts_fonts.items():
            self.assertEqual(expr, f"brandTokens.fonts.{key}")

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
            ("headline", True, "BarlowCondensed-ExtraBold"),
            ("headline", False, "BarlowCondensed-Bold"),
            ("headline_italic", True, "BarlowCondensed-ExtraBoldItalic"),
            ("ui", False, "PlusJakartaSans-Regular"),
            ("ui", True, "PlusJakartaSans-Bold"),
            ("data", False, "PlusJakartaSans-Regular"),
            ("data", True, "PlusJakartaSans-Bold"),
        ]:
            loaded = get_font(42, bold=bold, role=role)
            self.assertIsInstance(loaded, ImageFont.FreeTypeFont)
            self.assertIn(expected_stem, os.path.basename(getattr(loaded, "path", "")))

    def test_remotion_style_css_uses_local_fonts_only(self):
        css = (REPO_ROOT / "video_engine" / "src" / "style.css").read_text(encoding="utf-8")
        self.assertNotIn("fonts.googleapis.com", css)
        self.assertNotIn("@import", css)
        self.assertIn("@font-face", css)
        for family in ("Barlow Condensed", "Plus Jakarta Sans"):
            self.assertIn(family, css)
        for font_filename in BUNDLED_FONT_FILES:
            self.assertIn(f"fonts/{font_filename}", css)
        for legacy in ("#39ff14", "#0e0e0e", "anton", "space grotesk", "archivo narrow"):
            self.assertNotIn(legacy, css.lower())

    def test_tight_header_stadium_html_brand_and_safe_zone(self):
        html = (REPO_ROOT / "tight_header_stadium.html").read_text(encoding="utf-8")
        self.assertNotIn("fonts.googleapis.com", html)
        for legacy in (
            "#060911",
            "#00F0FF",
            "#39FF14",
            "#0E0E0E",
            "ANTON",
            "SPACE GROTESK",
            "ARCHIVO NARROW",
        ):
            self.assertNotIn(
                legacy,
                html.upper(),
                f"Forbidden legacy token {legacy!r} in tight_header_stadium.html",
            )
        self.assertIn(DARK_EMERALD, html.upper())
        self.assertIn(DEEP_SLATE, html.upper())
        self.assertIn(CTA_INK, html.upper())
        for family in ("Barlow Condensed", "Plus Jakarta Sans"):
            self.assertIn(family, html)

        viewport_block_match = re.search(r"\.stadium-viewport\s*\{([^}]*)\}", html, flags=re.DOTALL)
        self.assertIsNotNone(
            viewport_block_match, "Expected .stadium-viewport rule in tight_header_stadium.html"
        )
        viewport_css = viewport_block_match.group(1)
        vp_top_match = re.search(r"top:\s*(\d+)(?:px)?\s*;", viewport_css)
        vp_height_match = re.search(r"height:\s*(\d+)px\s*;", viewport_css)
        self.assertIsNotNone(vp_top_match)
        self.assertIsNotNone(vp_height_match)
        self.assertEqual(int(vp_top_match.group(1)), 0)
        self.assertEqual(int(vp_height_match.group(1)), FRAME_HEIGHT)

        bowl_block_match = re.search(r"\.stadium-bowl\s*\{([^}]*)\}", html, flags=re.DOTALL)
        self.assertIsNotNone(bowl_block_match)
        tilt_match = re.search(r"rotateX\((\d+)deg\)", bowl_block_match.group(1))
        self.assertIsNotNone(tilt_match)
        tilt_deg = int(tilt_match.group(1))
        self.assertGreaterEqual(tilt_deg, 16)
        self.assertLessEqual(tilt_deg, 20)

        revealed_block_match = re.search(
            r"\.nameplate\.revealed\s*\{([^}]*)\}", html, flags=re.DOTALL
        )
        self.assertIsNotNone(revealed_block_match)
        rev_font_match = re.search(r"font-size:\s*(\d+)px\s*;", revealed_block_match.group(1))
        self.assertIsNotNone(rev_font_match)
        self.assertGreaterEqual(int(rev_font_match.group(1)), 22)

        header_block_match = re.search(r"\.broadcast-header\s*\{([^}]*)\}", html, flags=re.DOTALL)
        self.assertIsNotNone(
            header_block_match, "Expected .broadcast-header rule in tight_header_stadium.html"
        )
        header_css = header_block_match.group(1)
        header_top_match = re.search(r"top:\s*(\d+)px", header_css)
        header_left_match = re.search(r"left:\s*(\d+)px", header_css)
        header_width_match = re.search(r"width:\s*(\d+)px", header_css)
        self.assertIsNotNone(header_top_match, "Expected top offset in .broadcast-header")
        self.assertIsNotNone(header_left_match, "Expected left offset in .broadcast-header")
        self.assertIsNotNone(header_width_match, "Expected width in .broadcast-header")

        header_top = int(header_top_match.group(1))
        header_left = int(header_left_match.group(1))
        header_width = int(header_width_match.group(1))
        self.assertGreaterEqual(header_top, SAFE_TOP)
        self.assertGreaterEqual(header_left, SAFE_LEFT)
        self.assertEqual(header_width, SAFE_RIGHT - SAFE_LEFT)
        self.assertLessEqual(header_left + header_width, SAFE_RIGHT)
        self.assertTrue(
            is_rect_in_safe_zone(
                header_left,
                header_top,
                header_left + header_width,
                header_top + 220,
            )
        )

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

    def test_python_renderers_import_brand_tokens_and_drop_off_brand_colors(self):
        forbidden_tokens = [
            "#ff0055",
            "#00f0ff",
            "#39ff14",
            "pitch_neon",
            "pitch_black",
            "deep_charcoal",
            "anton",
            "space grotesk",
            "archivo narrow",
            "cyan_shock",
            "accent_pink",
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
            "#39FF14",
            "RGBA(57, 255, 20",
            "ANTON",
            "SPACE GROTESK",
            "ARCHIVO NARROW",
            "RGBA(59, 130, 246",
            "RGBA(37, 99, 235",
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
        self.assertTrue(DARK_EMERALD in source or "DARK_EMERALD" in source)

    def test_all_1080_daily_puzzles_fit_ugc_and_arcade_safe_zones(self):
        import csv
        import json
        import sys

        csv.field_size_limit(sys.maxsize)

        import render_arcade_short as arcade
        import render_ugc_short as ugc
        from scripts.render_helpers import fit_text_to_box
        from scripts.video_copy_i18n import (
            format_ugc_nationality_prompt_lines,
            is_ugc_country_entity,
        )

        safe_cx = (SAFE_LEFT + SAFE_RIGHT) // 2
        ugc_max_w = (SAFE_RIGHT - SAFE_LEFT) - 24

        # 1. All 360 daily Player Chain puzzles (Step 2, EN + ES)
        pc_days_checked = 0
        worst_pc_sample = None
        worst_pc_len = -1
        with open(REPO_ROOT / "daily_player_chain_games.csv", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                if int(row["step_number"]) != 2:
                    continue
                pc_days_checked += 1
                clubs = json.loads(row["active_clubs"])
                valid_players = json.loads(row["valid_players"])
                e1 = clubs[0]
                e2 = clubs[1] if len(clubs) > 1 else clubs[0]
                is_country = len(clubs) > 1 and is_ugc_country_entity(e2)
                longest_seed = max(valid_players, key=len) if valid_players else ""
                if len(f"{e1} & {e2}") > worst_pc_len:
                    worst_pc_len = len(f"{e1} & {e2}")
                    worst_pc_sample = {
                        "mode": "player_chain",
                        "is_country": is_country,
                        "entity_1": e1,
                        "entity_2": e2,
                        "seed_player": longest_seed,
                    }

                for lang in ("en", "es"):
                    if is_country:
                        line1, line2 = format_ugc_nationality_prompt_lines(e1, e2, lang=lang)
                        prompts = [
                            (
                                line1,
                                50 if lang == "es" else 54,
                                "ui",
                                5,
                                650,
                            ),
                            (
                                line2,
                                58 if lang == "es" else 62,
                                "headline",
                                6,
                                765,
                            ),
                        ]
                    else:
                        prompts = [
                            (
                                f"{e1} y {e2}" if lang == "es" else f"{e1} & {e2}",
                                58 if lang == "es" else 62,
                                "headline",
                                6,
                                835,
                            ),
                        ]
                    seed_line = (
                        f"Empiezo yo... {longest_seed}"
                        if lang == "es"
                        else f"I'll start... {longest_seed}"
                    )
                    prompts.append((seed_line, 50 if lang == "es" else 54, "ui", 5, 1140))

                    for txt, max_sz, role, sw, cy in prompts:
                        fitted = fit_text_to_box(
                            txt,
                            ugc_max_w,
                            max_size=max_sz,
                            min_size=26,
                            max_lines=2,
                            role=role,
                            stroke_width=sw,
                            shadow_offset=sw + 4,
                            center_x=safe_cx,
                            center_y=cy,
                            enforce_right_rail=True,
                        )
                        self.assertTrue(
                            fitted["in_safe_zone"],
                            f"Player Chain day {row['game_day']} ({lang}) breached safe zone: {txt!r} bbox={fitted['bbox']}",
                        )
                        self.assertIsNotNone(fitted["bbox"])
                        self.assertGreaterEqual(fitted["bbox"][0], SAFE_LEFT)
                        self.assertLessEqual(fitted["bbox"][2], SAFE_RIGHT)
                        self.assertLessEqual(fitted["bbox"][2], FRAME_WIDTH)

        self.assertGreaterEqual(pc_days_checked, 360)

        # Render worst-case Player Chain overlay (including day 213) and verify pixels
        for day_sample in (
            worst_pc_sample,
            ugc.extract_puzzle_data("player_chain", day=213, custom_seed="Matheus Cunha"),
        ):
            for lang in ("en", "es"):
                ov = ugc.build_ugc_static_overlay(day_sample, lang=lang)
                alpha = np.asarray(ov)[:, :, 3]
                ys, xs = np.where(alpha > 80)
                self.assertGreaterEqual(int(xs.min()), SAFE_LEFT)
                self.assertLessEqual(int(xs.max()), SAFE_RIGHT)
                self.assertGreaterEqual(int(ys.min()), SAFE_TOP)
                self.assertLessEqual(int(ys.max()), SAFE_BOTTOM)

        # 2. All 360 daily Passport FC puzzles (Step 2, EN + ES)
        pf_days_checked = 0
        worst_pf_sample = None
        worst_pf_len = -1
        with open(REPO_ROOT / "daily_passport_fc_games.csv", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                if int(row["step_number"]) != 2:
                    continue
                pf_days_checked += 1
                club = row["club"]
                nat = row["nationality"]
                valid_players = json.loads(row["valid_players"])
                longest_seed = max(valid_players, key=len) if valid_players else ""
                if len(club) + len(nat) > worst_pf_len:
                    worst_pf_len = len(club) + len(nat)
                    worst_pf_sample = {
                        "mode": "passport_fc",
                        "entity_1": club,
                        "entity_2": nat,
                        "seed_player": longest_seed,
                    }

                for lang in ("en", "es"):
                    prompts = [
                        (
                            f"Nombra UN jugador de {nat}"
                            if lang == "es"
                            else f"Name ONE {nat} player",
                            50 if lang == "es" else 54,
                            "ui",
                            5,
                            650,
                        ),
                        (
                            f"que jugó en {club}" if lang == "es" else f"who played for {club}",
                            58 if lang == "es" else 62,
                            "headline",
                            6,
                            765,
                        ),
                        (
                            f"Empiezo yo... {longest_seed}"
                            if lang == "es"
                            else f"I'll start... {longest_seed}",
                            50 if lang == "es" else 54,
                            "ui",
                            5,
                            1110,
                        ),
                    ]
                    for txt, max_sz, role, sw, cy in prompts:
                        fitted = fit_text_to_box(
                            txt,
                            ugc_max_w,
                            max_size=max_sz,
                            min_size=26,
                            max_lines=2,
                            role=role,
                            stroke_width=sw,
                            shadow_offset=sw + 4,
                            center_x=safe_cx,
                            center_y=cy,
                            enforce_right_rail=True,
                        )
                        self.assertTrue(
                            fitted["in_safe_zone"],
                            f"Passport FC day {row['game_day']} ({lang}) breached safe zone: {txt!r} bbox={fitted['bbox']}",
                        )
                        self.assertGreaterEqual(fitted["bbox"][0], SAFE_LEFT)
                        self.assertLessEqual(fitted["bbox"][2], SAFE_RIGHT)

        self.assertGreaterEqual(pf_days_checked, 360)
        for lang in ("en", "es"):
            ov = ugc.build_ugc_static_overlay(worst_pf_sample, lang=lang)
            alpha = np.asarray(ov)[:, :, 3]
            ys, xs = np.where(alpha > 80)
            self.assertGreaterEqual(int(xs.min()), SAFE_LEFT)
            self.assertLessEqual(int(xs.max()), SAFE_RIGHT)
            self.assertGreaterEqual(int(ys.min()), SAFE_TOP)
            self.assertLessEqual(int(ys.max()), SAFE_BOTTOM)

        # 3. All 360 daily Top Transfers puzzles (EN + ES arcade headers)
        tt_days_checked = 0
        seen_tt_days: set[int] = set()
        bx0, by0, bx1 = SAFE_LEFT, 12, FRAME_WIDTH - SAFE_LEFT
        title_max_w = (bx1 - 32) - (bx0 + 32)
        title_top = by0 + 10
        title_bottom = 132 - 10
        title_max_h = title_bottom - title_top
        title_cy = (title_top + title_bottom) / 2.0
        with open(REPO_ROOT / "daily_transfer_games.csv", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                day_num = int(row["game_day"])
                if day_num in seen_tt_days:
                    continue
                seen_tt_days.add(day_num)
                tt_days_checked += 1
                club = row["selected_club"]
                for lang, title in (
                    ("en", f"CAN YOU GUESS {club}'S RECORD TRANSFERS?"),
                    ("es", f"¿ADIVINAS LOS FICHAJES RÉCORD DE {club}?"),
                ):
                    fitted = fit_text_to_box(
                        title.upper(),
                        title_max_w,
                        max_size=48,
                        min_size=32,
                        max_lines=2,
                        max_height=title_max_h,
                        line_spacing=6,
                        bold=True,
                        role="headline",
                        center_x=FRAME_WIDTH / 2.0,
                        center_y=arcade.HEADER_Y + title_cy,
                        enforce_right_rail=False,
                    )
                    self.assertTrue(
                        fitted["in_safe_zone"],
                        f"Top Transfers day {day_num} ({lang}) breached safe zone: {title!r} bbox={fitted['bbox']}",
                    )
                    self.assertLessEqual(len(fitted["lines"]), 2)
                    self.assertGreaterEqual(fitted["bbox"][0], bx0 + 32 - 1)
                    self.assertLessEqual(fitted["bbox"][2], bx1 - 32 + 1)
                    self.assertLessEqual(fitted["height"], title_max_h)

        self.assertGreaterEqual(tt_days_checked, 360)

        # Pixel verification for worst-case Borussia Mönchengladbach header
        gladbach_hdr = arcade.render_top_header(
            "CAN YOU GUESS BORUSSIA MÖNCHENGLADBACH'S RECORD TRANSFERS?"
        )
        arr = np.asarray(gladbach_hdr)
        # Bright crisp title pixels (RGB > 180) must stay inside padded banner and above subtitle pill (y < 132)
        white_mask = (arr[:, :, 0] > 180) & (arr[:, :, 1] > 180) & (arr[:, :, 2] > 180)
        wys, wxs = np.where(white_mask)
        self.assertGreater(len(wxs), 0)
        self.assertGreaterEqual(int(wxs.min()), bx0 + 24)
        self.assertLessEqual(int(wxs.max()), bx1 - 24)
        self.assertLess(int(wys.max()), 132, "Wrapped arcade header title overlapped subtitle pill")

    def test_record_real_ui_short_css_offsets_in_safe_zone(self):
        import record_real_ui_short as ui_short

        offsets = ui_short.compute_ui_safe_css_offsets()
        scale_x = FRAME_WIDTH / ui_short.VIEWPORT_WIDTH
        scale_y = FRAME_HEIGHT / ui_short.VIEWPORT_HEIGHT

        self.assertGreaterEqual(offsets["body_padding_top_px"], 120)
        self.assertGreaterEqual(offsets["body_padding_top_px"] * scale_y, SAFE_TOP)
        self.assertGreaterEqual(offsets["timer_top_px"] * scale_y, SAFE_TOP)
        self.assertGreaterEqual(offsets["timer_right_px"], 72)
        self.assertLessEqual(
            (ui_short.VIEWPORT_WIDTH - offsets["timer_right_px"]) * scale_x, SAFE_RIGHT
        )
        self.assertLessEqual(
            (ui_short.VIEWPORT_HEIGHT - offsets["cta_bottom_px"]) * scale_y, SAFE_BOTTOM
        )

        source = (REPO_ROOT / "record_real_ui_short.py").read_text(encoding="utf-8")
        self.assertNotIn("safe_x=(70, 1010)", source)
        self.assertNotIn("safe_y=(1465, 1650)", source)

    def test_remotion_intro_modal_and_comparison_card_safe_zone_geometry(self):
        comp_src = (REPO_ROOT / "video_engine" / "src" / "LineMUpComposition.tsx").read_text(
            encoding="utf-8"
        )
        card_src = (
            REPO_ROOT / "video_engine" / "src" / "components" / "ComparisonCard.tsx"
        ).read_text(encoding="utf-8")

        # Intro modal must align with SAFE_ZONE.SAFE_LEFT..SAFE_RIGHT, matching outro modal
        self.assertNotIn("left: 60,", comp_src)
        self.assertNotIn("width: 960,", comp_src)
        self.assertGreaterEqual(comp_src.count("left: SAFE_ZONE.SAFE_LEFT"), 3)
        self.assertGreaterEqual(
            comp_src.count("width: SAFE_ZONE.SAFE_RIGHT - SAFE_ZONE.SAFE_LEFT"), 3
        )

        # ComparisonCard must anchor scaling inward and stay within SAFE_LEFT..SAFE_RIGHT at 1.05x
        self.assertIn("side === 'left' ? 'center left' : 'center right'", card_src)
        width_match = re.search(r"COMPARISON_CARD_WIDTH\s*=\s*(\d+)", card_src)
        scale_match = re.search(r"WINNER_SCALE\s*=\s*([0-9.]+)", card_src)
        self.assertIsNotNone(width_match)
        self.assertIsNotNone(scale_match)
        card_w = int(width_match.group(1))
        winner_scale = float(scale_match.group(1))

        # Left card anchored at center left (x0 = SAFE_LEFT); right card anchored at center right (x1 = SAFE_RIGHT)
        left_x0 = SAFE_LEFT
        left_x1 = SAFE_LEFT + card_w * winner_scale
        right_x1 = SAFE_RIGHT
        right_x0 = SAFE_RIGHT - card_w * winner_scale
        self.assertGreaterEqual(left_x0, SAFE_LEFT)
        self.assertLessEqual(right_x1, SAFE_RIGHT)
        # Winner + loser must not collide across the container width
        self.assertLess(card_w * winner_scale + card_w * 0.94, SAFE_RIGHT - SAFE_LEFT)
        self.assertLessEqual(left_x1, SAFE_RIGHT)
        self.assertGreaterEqual(right_x0, SAFE_LEFT)


if __name__ == "__main__":
    unittest.main()

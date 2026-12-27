#!/usr/bin/env python3
"""
tests/test_this_and_that_fonts_e2e.py

Playwright E2E test verifying that Chromium loads all bundled Editorial Emerald
OFL font faces (Barlow Condensed 700/800, Plus Jakarta Sans 400/600/700) from
assets/fonts/ with zero fallback/error when tight_header_stadium.html is opened
from a temporary directory with <base href>, and that .broadcast-header and
.broadcast-footer bounding boxes stay strictly within scripts/brand_tokens.py
safe-zone limits for both English and Spanish copy.
"""

from __future__ import annotations

import os
from pathlib import Path
import tempfile
import unittest

from playwright.sync_api import sync_playwright

from scripts.brand_tokens import (
    FRAME_HEIGHT,
    FRAME_WIDTH,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    SAFE_TOP,
    is_rect_in_safe_zone,
)
from tests._playwright_e2e_helpers import create_isolated_page

REPO_ROOT = Path(__file__).resolve().parent.parent

EXPECTED_FONT_FACES = (
    ("Barlow Condensed", "700"),
    ("Barlow Condensed", "800"),
    ("Plus Jakarta Sans", "400"),
    ("Plus Jakarta Sans", "600"),
    ("Plus Jakarta Sans", "700"),
)

LOCALIZED_FIXTURES = {
    "en": {
        "header_prompt": "CAN YOU NAME THE PLAYERS WHO MATCH BOTH?",
        "crit_sub_a": "PLAYED FOR",
        "crit_main_a": "Paris Saint-Germain",
        "crit_sub_b": "WON THE",
        "crit_main_b": "FIFA World Cup",
        "footer_cta_text": "💬 CAN YOU NAME THE OTHER 4? COMMENT 👇",
        "footer_btn_text": "PLAY FULL PUZZLE AT PLAYMAKER.BEST ⚽",
    },
    "es": {
        "header_prompt": "¿PUEDES NOMBRAR A LOS JUGADORES QUE CUMPLEN AMBAS?",
        "crit_sub_a": "JUGÓ EN",
        "crit_main_a": "Paris Saint-Germain",
        "crit_sub_b": "SELECCIÓN",
        "crit_main_b": "Costa de Marfil",
        "footer_cta_text": "💬 ¿NOMBRAS A LOS 4 QUE FALTAN? COMENTA 👇",
        "footer_btn_text": "JUEGA EL RETO EN PLAYMAKER.BEST ⚽",
    },
}


def _build_temp_html(lang: str) -> str:
    template = (REPO_ROOT / "tight_header_stadium.html").read_text(encoding="utf-8")
    base_uri = REPO_ROOT.as_uri().rstrip("/") + "/"
    html = template.replace("<head>", f'<head>\n<base href="{base_uri}">', 1)
    html = html.replace("{html_lang}", lang)
    html = html.replace('<html lang="en">', f'<html lang="{lang}">', 1)
    html = html.replace("{connector_and}", "Y" if lang == "es" else "&")
    fixture = LOCALIZED_FIXTURES[lang]
    html = html.replace("{card_icon_a}", '<div class="crit-emoji">⚽</div>')
    html = html.replace("{card_icon_b}", '<div class="crit-emoji">🏆</div>')
    for key, val in fixture.items():
        html = html.replace("{" + key + "}", val)
    return html


class TestThisAndThatFontsAndSafeZoneE2E(unittest.TestCase):
    def test_chromium_loads_all_editorial_emerald_fonts_and_respects_safe_zones(self):
        launch_kwargs: dict = {}
        custom_chrome = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
        if custom_chrome:
            launch_kwargs["executable_path"] = custom_chrome
            launch_kwargs["args"] = ["--no-sandbox"]

        with sync_playwright() as p:
            browser = p.chromium.launch(**launch_kwargs)
            try:
                for lang in ("en", "es"):
                    with self.subTest(lang=lang), tempfile.TemporaryDirectory() as td:
                        temp_html = Path(td) / "index.html"
                        temp_html.write_text(_build_temp_html(lang), encoding="utf-8")

                        context, page, guard = create_isolated_page(
                            browser,
                            viewport={"width": FRAME_WIDTH, "height": FRAME_HEIGHT},
                        )
                        try:
                            page.goto(temp_html.as_uri(), wait_until="networkidle")
                            fonts_status = page.evaluate(
                                """async () => {
                                    const faces = Array.from(document.fonts);
                                    await Promise.all(faces.map(f => f.load().catch(() => null)));
                                    await document.fonts.ready;
                                    return Array.from(document.fonts).map(f => ({
                                        family: String(f.family || '').replace(/^["']|["']$/g, ''),
                                        weight: String(f.weight || ''),
                                        status: String(f.status || ''),
                                    }));
                                }"""
                            )

                            errored = [f for f in fonts_status if f["status"] == "error"]
                            self.assertEqual(errored, [], f"Font load errors in {lang}: {errored}")
                            loaded = {
                                (f["family"], f["weight"])
                                for f in fonts_status
                                if f["status"] == "loaded"
                            }
                            for pair in EXPECTED_FONT_FACES:
                                self.assertIn(
                                    pair,
                                    loaded,
                                    f"Expected bundled font {pair} to be loaded in {lang}; got {fonts_status}",
                                )

                            header_box = page.locator(".broadcast-header").bounding_box()
                            footer_box = page.locator(".broadcast-footer").bounding_box()
                            self.assertIsNotNone(header_box)
                            self.assertIsNotNone(footer_box)

                            hx0 = header_box["x"]
                            hy0 = header_box["y"]
                            hx1 = hx0 + header_box["width"]
                            hy1 = hy0 + header_box["height"]
                            self.assertGreaterEqual(hx0, SAFE_LEFT)
                            self.assertLessEqual(hx1, SAFE_RIGHT)
                            self.assertGreaterEqual(hy0, SAFE_TOP)
                            self.assertLessEqual(hy1, SAFE_BOTTOM)
                            self.assertTrue(
                                is_rect_in_safe_zone(hx0, hy0, hx1, hy1),
                                f"Header box out of safe zone for {lang}: {header_box}",
                            )

                            countdown_box = page.locator(".countdown-hud").bounding_box()
                            self.assertIsNotNone(countdown_box)
                            self.assertGreaterEqual(countdown_box["x"], SAFE_LEFT)
                            self.assertLessEqual(
                                countdown_box["x"] + countdown_box["width"], SAFE_RIGHT
                            )

                            fx0 = footer_box["x"]
                            fy0 = footer_box["y"]
                            fx1 = fx0 + footer_box["width"]
                            fy1 = fy0 + footer_box["height"]
                            self.assertGreaterEqual(fx0, SAFE_LEFT)
                            self.assertLessEqual(fx1, SAFE_RIGHT)
                            self.assertGreaterEqual(fy0, SAFE_TOP)
                            self.assertLessEqual(fy1, SAFE_BOTTOM)
                            self.assertTrue(
                                is_rect_in_safe_zone(fx0, fy0, fx1, fy1),
                                f"Footer box out of safe zone for {lang}: {footer_box}",
                            )

                            guard.assert_no_errors(f"this_and_that_fonts {lang}")
                        finally:
                            context.close()
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()

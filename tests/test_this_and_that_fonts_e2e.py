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
        "html_lang": "en",
        "connector_and": "&",
        "reveal_label": "REVEAL",
        "locked_nat": "🔒 NAT",
        "header_prompt": "CAN YOU NAME THE PLAYERS WHO MATCH BOTH?",
        "crit_sub_a": "PLAYED FOR",
        "crit_main_a": "Paris Saint-Germain",
        "crit_sub_b": "WON THE",
        "crit_main_b": "FIFA World Cup",
        "footer_cta_text": "💬 CAN YOU NAME THE OTHER 4? COMMENT 👇",
        "footer_btn_text": "PLAY FULL PUZZLE AT PLAYMAKER.BEST ⚽",
    },
    "es": {
        "html_lang": "es",
        "connector_and": "Y",
        "reveal_label": "SOLUCIÓN",
        "locked_nat": "🔒 PAÍS",
        "header_prompt": "¿PUEDES NOMBRAR A LOS JUGADORES QUE CUMPLEN AMBAS?",
        "crit_sub_a": "JUGÓ EN",
        "crit_main_a": "Paris Saint-Germain",
        "crit_sub_b": "SELECCIÓN",
        "crit_main_b": "Costa de Marfil",
        "footer_cta_text": "💬 ¿NOMBRAS A LOS 4 QUE FALTAN? COMENTA 👇",
        "footer_btn_text": "JUEGA EL RETO EN PLAYMAKER.BEST ⚽",
    },
    "pt": {
        "html_lang": "pt-BR",
        "connector_and": "E",
        "reveal_label": "RESPOSTA",
        "locked_nat": "🔒 PAÍS",
        "header_prompt": "CONSEGUE CITAR OS JOGADORES QUE CUMPREM AS DUAS?",
        "crit_sub_a": "JOGOU NO",
        "crit_main_a": "Paris Saint-Germain",
        "crit_sub_b": "SELEÇÃO",
        "crit_main_b": "Costa do Marfim",
        "footer_cta_text": "💬 CITA OS OUTROS 4? COMENTE 👇",
        "footer_btn_text": "JOGUE O DESAFIO EM PLAYMAKER.BEST/PT ⚽",
    },
}


def _boxes_overlap(a: dict, b: dict) -> bool:
    return (
        a["x"] < b["x"] + b["width"]
        and a["x"] + a["width"] > b["x"]
        and a["y"] < b["y"] + b["height"]
        and a["y"] + a["height"] > b["y"]
    )


def _build_temp_html(lang: str) -> str:
    template = (REPO_ROOT / "tight_header_stadium.html").read_text(encoding="utf-8")
    base_uri = REPO_ROOT.as_uri().rstrip("/") + "/"
    fixture = LOCALIZED_FIXTURES[lang]
    html = template.replace("<head>", f'<head>\n<base href="{base_uri}">', 1)
    html = html.replace("{html_lang}", fixture["html_lang"])
    html = html.replace('<html lang="en">', f'<html lang="{fixture["html_lang"]}">', 1)
    html = html.replace("{connector_and}", fixture["connector_and"])
    html = html.replace("{card_icon_a}", '<div class="crit-emoji">⚽</div>')
    html = html.replace("{card_icon_b}", '<div class="crit-emoji">🏆</div>')
    for key in (
        "header_prompt",
        "crit_sub_a",
        "crit_main_a",
        "crit_sub_b",
        "crit_main_b",
        "footer_cta_text",
        "footer_btn_text",
    ):
        html = html.replace("{" + key + "}", fixture[key])
    # Simulate post-countdown reveal state with localized reveal pill, 0% bar, and locked labels
    html = html.replace("🔒 NAT", fixture["locked_nat"])
    html = html.replace(
        '<div class="countdown-hud" id="countdown-hud">',
        '<div class="countdown-hud" id="countdown-hud" style="opacity: 1;">',
        1,
    )
    html = html.replace(
        '<div class="countdown-fill" id="countdown-fill"></div>',
        '<div class="countdown-fill" id="countdown-fill" style="width: 0%;"></div>',
        1,
    )
    html = html.replace(
        '<div class="countdown-pill" id="countdown-pill">3</div>',
        f'<div class="countdown-pill is-reveal" id="countdown-pill">{fixture["reveal_label"]}</div>',
        1,
    )
    html = html.replace(
        '<div class="nameplate">???</div>',
        '<div class="nameplate revealed">PHILIPPE COUTINHO</div>',
        1,
    )
    html = html.replace(
        '<div class="nameplate">???</div>',
        '<div class="nameplate revealed">ROBERT LEWANDOWSKI</div>',
        1,
    )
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
                for lang in ("en", "es", "pt"):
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

                            viewport_box = page.locator(".stadium-viewport").bounding_box()
                            self.assertIsNotNone(viewport_box)
                            self.assertEqual(viewport_box["x"], 0)
                            self.assertEqual(viewport_box["y"], 0)
                            self.assertEqual(viewport_box["width"], FRAME_WIDTH)
                            self.assertEqual(viewport_box["height"], FRAME_HEIGHT)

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

                            # Reveal pill displays localized reveal label and drained 0% bar
                            fixture = LOCALIZED_FIXTURES[lang]
                            pill_text = page.locator("#countdown-pill").inner_text().strip()
                            self.assertEqual(pill_text, fixture["reveal_label"])
                            fill_width = page.evaluate(
                                "document.getElementById('countdown-fill').style.width"
                            )
                            self.assertEqual(fill_width, "0%")

                            # Locked badges carry localized clue-type labels (never bare padlock)
                            expected_locked = {"🔒 POS", fixture["locked_nat"]}
                            locked_texts = [
                                txt.strip()
                                for txt in page.locator(".badge-locked").all_inner_texts()
                            ]
                            self.assertEqual(len(locked_texts), 4)
                            for txt in locked_texts:
                                self.assertIn(txt, expected_locked)
                                self.assertNotEqual(txt, "🔒")

                            # All 6 player slots stay within safe zone and never overlap
                            slots = page.locator(".player-slot")
                            self.assertEqual(slots.count(), 6)
                            slot_boxes = []
                            for idx in range(6):
                                sbox = slots.nth(idx).bounding_box()
                                self.assertIsNotNone(sbox)
                                sx0 = sbox["x"]
                                sy0 = sbox["y"]
                                sx1 = sx0 + sbox["width"]
                                sy1 = sy0 + sbox["height"]
                                self.assertTrue(
                                    is_rect_in_safe_zone(sx0, sy0, sx1, sy1),
                                    f"Slot {idx} out of safe zone for {lang}: {sbox}",
                                )
                                self.assertFalse(
                                    _boxes_overlap(sbox, header_box),
                                    f"Slot {idx} overlaps header in {lang}: {sbox} vs {header_box}",
                                )
                                self.assertFalse(
                                    _boxes_overlap(sbox, footer_box),
                                    f"Slot {idx} overlaps footer in {lang}: {sbox} vs {footer_box}",
                                )
                                for prev_idx, prev_box in enumerate(slot_boxes):
                                    self.assertFalse(
                                        _boxes_overlap(sbox, prev_box),
                                        f"Slot {idx} overlaps slot {prev_idx} in {lang}: {sbox} vs {prev_box}",
                                    )
                                slot_boxes.append(sbox)

                            guard.assert_no_errors(f"this_and_that_fonts {lang}")
                        finally:
                            context.close()
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()

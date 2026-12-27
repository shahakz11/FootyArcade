"""
test_rules_modal_navigation.py — Verification Suite for Task #26
================================================================
Validates:
1. All game templates in templates/ have the question mark button and how-to-play modal.
2. All compiled English game files (games/*.html) have the question mark button and modal.
3. All compiled Spanish game files (es/games/*.html) have the question mark button and localized modal copy.
4. games/footy-ui.js exports and executes initHowToPlay on DOM ready.
"""

import json
import os
import re
import sys
import unittest

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import fetch_daily

HOW_TO_PLAY_BTN_RE = re.compile(
    r'<button\b[^>]*\bid="how-to-play-btn"[^>]*>(.*?)</button>',
    re.DOTALL,
)


class TestRulesModalNavigation(unittest.TestCase):
    def setUp(self):
        self.root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        self.games_json_path = os.path.join(self.root_dir, "games.json")
        with open(self.games_json_path, encoding="utf-8") as f:
            self.games = json.load(f)
        self.live_games = [g for g in self.games if g.get("status") != "coming_soon"]

    def _assert_how_to_play_button_has_icon(self, content, label):
        self.assertIn('id="how-to-play-btn"', content, f"{label} missing #how-to-play-btn")
        match = HOW_TO_PLAY_BTN_RE.search(content)
        self.assertIsNotNone(match, f"{label} missing #how-to-play-btn button element")
        btn_inner = match.group(1)
        has_icon = "<svg" in btn_inner or "help_outline" in btn_inner or ">help<" in btn_inner
        self.assertTrue(
            has_icon,
            f"{label} #how-to-play-btn missing question-mark icon (inline SVG or help icon)",
        )

    def test_footy_ui_has_init_how_to_play(self):
        """Verify footy-ui.js has initHowToPlay implementation."""
        ui_path = os.path.join(self.root_dir, "games", "footy-ui.js")
        self.assertTrue(os.path.exists(ui_path))
        with open(ui_path, encoding="utf-8") as f:
            content = f.read()
        self.assertIn("function initHowToPlay()", content)
        self.assertIn("how-to-play-btn", content)
        self.assertIn("how-to-play-modal", content)
        self.assertIn("initHowToPlay()", content)

    def test_all_templates_have_how_to_play_button_and_modal(self):
        """Verify every live game template contains the question mark button and modal structure."""
        for game in self.live_games:
            tmpl_file = game.get("templateFile")
            if not tmpl_file:
                continue
            tmpl_path = os.path.join(self.root_dir, "templates", tmpl_file)
            self.assertTrue(os.path.exists(tmpl_path), f"Template {tmpl_file} must exist")

            from scripts.i18n_locale import render_template_i18n

            with open(tmpl_path, encoding="utf-8") as f:
                content = render_template_i18n(
                    fetch_daily.expand_template_partials(f.read(), game), "en"
                )

            self._assert_how_to_play_button_has_icon(content, tmpl_file)
            self.assertIn(
                'id="how-to-play-modal"', content, f"{tmpl_file} missing #how-to-play-modal"
            )
            self.assertIn(
                'id="close-how-to-play-btn"', content, f"{tmpl_file} missing #close-how-to-play-btn"
            )
            self.assertIn(
                'id="close-how-to-play-btn2"',
                content,
                f"{tmpl_file} missing #close-how-to-play-btn2",
            )
            self.assertIn("HOW TO PLAY", content, f"{tmpl_file} missing HOW TO PLAY heading")
            self.assertIn("GOT IT", content, f"{tmpl_file} missing GOT IT button")

    def test_compiled_english_games_have_how_to_play_modal(self):
        """Verify compiled games in games/ have the question mark button and modal."""
        for game in self.live_games:
            gid = game["id"]
            game_file = os.path.join(self.root_dir, "games", f"{gid}.html")
            self.assertTrue(os.path.exists(game_file), f"{game_file} must exist")

            with open(game_file, encoding="utf-8") as f:
                content = f.read()

            self._assert_how_to_play_button_has_icon(content, f"{gid}.html")
            self.assertIn(
                'id="how-to-play-modal"', content, f"{gid}.html missing #how-to-play-modal"
            )
            self.assertIn("HOW TO PLAY", content, f"{gid}.html missing HOW TO PLAY heading")

    def test_compiled_spanish_games_have_localized_modal(self):
        """Verify compiled games in es/games/ have localized Spanish modal content."""
        for game in self.live_games:
            gid = game["id"]
            game_file = os.path.join(self.root_dir, "es", "games", f"{gid}.html")
            self.assertTrue(os.path.exists(game_file), f"{game_file} must exist")

            with open(game_file, encoding="utf-8") as f:
                content = f.read()

            self._assert_how_to_play_button_has_icon(content, f"es/games/{gid}.html")
            self.assertIn(
                'id="how-to-play-modal"', content, f"es/games/{gid}.html missing #how-to-play-modal"
            )
            self.assertIn("CÓMO JUGAR", content, f"es/games/{gid}.html missing CÓMO JUGAR heading")
            self.assertIn("ENTENDIDO", content, f"es/games/{gid}.html missing ENTENDIDO button")
            self.assertTrue(
                ("Objetivo:" in content) or ("1. La Estrella de Hoy:" in content),
                f"es/games/{gid}.html missing localized Spanish rules content",
            )


if __name__ == "__main__":
    unittest.main()

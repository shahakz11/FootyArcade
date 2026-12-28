"""
tests/test_template_partials_parity.py
======================================
Verifies build-time HTML partial extraction across all 12 daily game templates:
1. Canonical partial files exist in templates/partials/ with reconciled header,
   footer, modal, and #bit-wrapper markup.
2. All 12 templates/*_template.html files reference partial markers rather than
   duplicating inline <header>, <footer>, #how-to-play-modal, or #result-modal.
3. fetch_daily.expand_template_partials expands all 12 templates cleanly with
   zero leftover markers/placeholders, preserves required DOM IDs & ARIA
   attributes, and raises clear errors on missing partials or required slots.
4. Compiled EN (games/*.html) and ES (es/games/*.html) pages share canonical
   header/footer/modal/#bit-wrapper chrome with intact GEO links and ES parity.
"""

import json
import os
import re
import sys
import tempfile
import unittest

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import fetch_daily

PARTIALS_DIR = os.path.join(ROOT_DIR, "templates", "partials")
TEMPLATES_DIR = os.path.join(ROOT_DIR, "templates")

REQUIRED_DOM_IDS = (
    "lang-switcher",
    "how-to-play-btn",
    "how-to-play-modal",
    "close-how-to-play-btn",
    "close-how-to-play-btn2",
    "result-modal",
    "bit-wrapper",
    "back-in-time-container",
    "modal-title",
    "modal-share-btn",
    "modal-close-btn",
    "modal-close-btn2",
)

UNRESOLVED_TOKEN_RE = re.compile(r"<!--\s*/?(?:PARTIAL|SLOT):[^>]*-->|\{\{[A-Z0-9_]+\}\}")


class TestTemplatePartialsParity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            cls.games = [g for g in json.load(f) if g.get("status") != "coming_soon"]
        assert len(cls.games) == 12, f"Expected 12 live games, got {len(cls.games)}"

    def test_canonical_partial_files_exist_and_reconcile_drifts(self):
        for name in (
            "game_header.html",
            "game_footer.html",
            "how_to_play_modal.html",
            "result_modal.html",
        ):
            path = os.path.join(PARTIALS_DIR, name)
            self.assertTrue(os.path.isfile(path), f"Missing partial: {path}")

        with open(os.path.join(PARTIALS_DIR, "game_header.html"), encoding="utf-8") as f:
            header = f.read()
        self.assertIn("fa-game-header", header)
        self.assertIn("fa-game-header-brand", header)
        self.assertIn("fa-game-header-controls", header)
        self.assertIn("/games/{{GAME_SLUG}}.html", header)
        self.assertIn("/es/games/{{GAME_SLUG}}.html", header)

        with open(os.path.join(PARTIALS_DIR, "game_footer.html"), encoding="utf-8") as f:
            footer = f.read()
        from scripts.i18n_locale import render_template_i18n

        rendered_en_footer = render_template_i18n(footer, "en")
        self.assertIn("gap-4", footer)
        self.assertNotIn("gap-6", footer)
        self.assertIn("All Games", rendered_en_footer)
        self.assertNotIn("Arcade Lobby", rendered_en_footer)
        self.assertIn("<!-- GEO:GAME_FOOTER_LINKS_START -->", footer)
        self.assertIn("<!-- GEO:GAME_FOOTER_LINKS_END -->", footer)
        # Contact-first order: Contact appears before Privacy Policy
        self.assertLess(
            footer.index("../contact.html"),
            footer.index("../privacy.html"),
            "Canonical footer must use contact-first link order",
        )

        with open(os.path.join(PARTIALS_DIR, "result_modal.html"), encoding="utf-8") as f:
            result_modal = f.read()
        self.assertIn('id="bit-wrapper" class="hidden space-y-2"', result_modal)
        self.assertIn('id="back-in-time-container"', result_modal)

    def test_all_12_templates_use_partial_markers_without_inline_chrome(self):
        for game in self.games:
            gid = game["id"]
            tmpl_file = game.get("templateFile", f"{gid}_template.html")
            tmpl_path = os.path.join(TEMPLATES_DIR, tmpl_file)
            with open(tmpl_path, encoding="utf-8") as f:
                raw = f.read()

            with self.subTest(template=tmpl_file):
                self.assertIn("<!-- PARTIAL:game_header -->", raw)
                self.assertIn("<!-- PARTIAL:game_footer -->", raw)
                self.assertIn("<!-- PARTIAL:how_to_play_modal -->", raw)
                self.assertIn("<!-- /PARTIAL:how_to_play_modal -->", raw)
                self.assertIn("<!-- PARTIAL:result_modal ", raw)
                self.assertIn("<!-- /PARTIAL:result_modal -->", raw)

                self.assertNotRegex(raw, r"<header\b")
                self.assertNotRegex(raw, r"<footer\b")
                self.assertNotIn('id="how-to-play-modal"', raw)
                self.assertNotIn('id="result-modal"', raw)

    def test_expand_template_partials_all_12_templates(self):
        for game in self.games:
            gid = game["id"]
            tmpl_file = game.get("templateFile", f"{gid}_template.html")
            tmpl_path = os.path.join(TEMPLATES_DIR, tmpl_file)
            with open(tmpl_path, encoding="utf-8") as f:
                raw = f.read()

            expanded = fetch_daily.expand_template_partials(raw, game)
            with self.subTest(game=gid):
                self.assertEqual(
                    UNRESOLVED_TOKEN_RE.findall(expanded),
                    [],
                    f"{tmpl_file} still has unresolved tokens after expansion",
                )
                for dom_id in REQUIRED_DOM_IDS:
                    self.assertIn(
                        f'id="{dom_id}"',
                        expanded,
                        f"{tmpl_file} missing #{dom_id} after expansion",
                    )
                self.assertIn(f'href="/games/{gid}.html"', expanded)
                self.assertIn(f'href="/es/games/{gid}.html"', expanded)
                self.assertIn("fa-game-header", expanded)
                self.assertIn("fa-game-header-brand", expanded)
                self.assertIn("fa-game-header-controls", expanded)
                self.assertIn('id="bit-wrapper" class="hidden space-y-2"', expanded)
                self.assertIn('role="dialog"', expanded)
                self.assertIn('aria-modal="true"', expanded)
                self.assertIn('aria-labelledby="how-to-play-title"', expanded)
                self.assertIn('aria-labelledby="modal-title"', expanded)

    def test_expand_template_partials_error_handling(self):
        with tempfile.TemporaryDirectory() as empty_dir:
            with self.assertRaises(FileNotFoundError):
                fetch_daily.expand_template_partials(
                    "<!-- PARTIAL:game_header -->", {"id": "linem_up"}, partials_dir=empty_dir
                )

        with self.assertRaises(ValueError):
            fetch_daily.expand_template_partials("<!-- PARTIAL:game_header -->", {})

        with self.assertRaises(ValueError):
            fetch_daily.expand_template_partials(
                "<!-- PARTIAL:how_to_play_modal -->   <!-- /PARTIAL:how_to_play_modal -->",
                {"id": "linem_up"},
            )

        with self.assertRaises(ValueError):
            fetch_daily.expand_template_partials(
                '<!-- PARTIAL:result_modal score_label="Score" --><!-- /PARTIAL:result_modal -->',
                {"id": "linem_up"},
            )

        with self.assertRaises(ValueError):
            fetch_daily.expand_template_partials(
                '<!-- PARTIAL:result_modal title="COMPLETED" --><!-- /PARTIAL:result_modal -->',
                {"id": "linem_up"},
            )

        with self.assertRaises(ValueError):
            fetch_daily.expand_template_partials(
                "<!-- PARTIAL:unknown_partial -->", {"id": "linem_up"}
            )

    def test_compiled_en_and_es_pages_parity(self):
        for game in self.games:
            gid = game["id"]
            en_path = os.path.join(ROOT_DIR, "games", f"{gid}.html")
            es_path = os.path.join(ROOT_DIR, "es", "games", f"{gid}.html")
            with open(en_path, encoding="utf-8") as f:
                en_html = f.read()
            with open(es_path, encoding="utf-8") as f:
                es_html = f.read()

            with self.subTest(game=gid):
                for label, html in (
                    (f"games/{gid}.html", en_html),
                    (f"es/games/{gid}.html", es_html),
                ):
                    self.assertEqual(
                        UNRESOLVED_TOKEN_RE.findall(html),
                        [],
                        f"{label} contains unresolved partial/placeholder token",
                    )
                    for dom_id in REQUIRED_DOM_IDS:
                        self.assertIn(f'id="{dom_id}"', html, f"{label} missing #{dom_id}")
                    self.assertIn("fa-game-header", html, f"{label} missing fa-game-header")
                    self.assertIn(
                        "fa-game-header-brand", html, f"{label} missing fa-game-header-brand"
                    )
                    self.assertIn(
                        "fa-game-header-controls",
                        html,
                        f"{label} missing fa-game-header-controls",
                    )
                    self.assertIn(
                        'id="bit-wrapper" class="hidden space-y-2"',
                        html,
                        f"{label} missing canonical #bit-wrapper classes",
                    )
                    self.assertIn(
                        "<!-- GEO:GAME_FOOTER_LINKS_START -->",
                        html,
                        f"{label} missing GEO footer links block",
                    )

                # EN canonical labels
                self.assertIn(">All Games</a>", en_html)
                self.assertNotIn(">Arcade Lobby</a>", en_html)
                self.assertIn("HOW TO PLAY", en_html)
                self.assertIn("GOT IT", en_html)
                self.assertIn("Play Past Puzzles", en_html)

                # ES localized parity
                self.assertIn(">Todos los Juegos</a>", es_html)
                self.assertIn("CÓMO JUGAR", es_html)
                self.assertIn("ENTENDIDO", es_html)
                self.assertIn("Jugar Puzzles Anteriores", es_html)
                self.assertIn("COMPARTIR", es_html)
                self.assertIn("CERRAR", es_html)


if __name__ == "__main__":
    unittest.main()

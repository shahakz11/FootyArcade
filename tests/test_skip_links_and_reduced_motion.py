"""
test_skip_links_and_reduced_motion.py
=====================================
Verifies WCAG 2.2 SC 2.4.1 (Bypass Blocks), SC 2.2.2 (Pause, Stop, Hide),
and SC 2.3.3 (Animation from Interactions) across Playmaker pages:
- Static .fa-skip-link targeting #main-content as first focusable element in <body>
- <main id="main-content" tabindex="-1"> landmark on all English and Spanish pages
- Spanish localization ("Saltar al contenido principal") in es/index.html and es/games/*.html
- Shared CSS rules for .fa-skip-link, #main-content, and @media (prefers-reduced-motion: reduce)
- Shared JS helpers FootyUI.prefersReducedMotion() and FootyUI.scrollToElement()
- No raw scrollIntoView({ behavior: 'smooth' }) calls remaining in game templates
"""

import glob
import json
import os
import re
import subprocess
import unittest


class TestSkipLinksAndReducedMotion(unittest.TestCase):

    def setUp(self):
        self.root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(self.root_dir, "games.json"), "r", encoding="utf-8") as f:
            self.games = json.load(f)
        self.live_game_ids = [g["id"] for g in self.games if g.get("status") != "coming_soon"]

    def _assert_skip_link_and_main(self, rel_path, expected_text):
        full_path = os.path.join(self.root_dir, rel_path)
        self.assertTrue(os.path.exists(full_path), f"Missing file: {rel_path}")
        with open(full_path, "r", encoding="utf-8") as f:
            html = f.read()

        # Verify skip link appears right after <body ...> before <header>
        body_match = re.search(r"<body\b[^>]*>(.*?)<header\b", html, re.DOTALL | re.IGNORECASE)
        self.assertIsNotNone(body_match, f"Could not locate <body>...<header> in {rel_path}")
        between_body_and_header = body_match.group(1)

        expected_tag = f'<a href="#main-content" class="fa-skip-link">{expected_text}</a>'
        self.assertIn(
            expected_tag,
            between_body_and_header,
            f"{rel_path} must contain '{expected_tag}' between <body> and <header>",
        )

        # Ensure no other <a> or <button> precedes the skip link inside <body>
        before_skip = between_body_and_header.split(expected_tag)[0]
        self.assertIsNone(
            re.search(r"<(?:a|button|input|select|textarea)\b", before_skip, re.IGNORECASE),
            f"{rel_path} has focusable elements before the skip link",
        )

        # Verify <main id="main-content" tabindex="-1" ...>
        self.assertRegex(
            html,
            r'<main\b[^>]*\bid="main-content"[^>]*\btabindex="-1"',
            f"{rel_path} must have <main id=\"main-content\" tabindex=\"-1\">",
        )

    def test_english_static_pages_and_templates(self):
        pages = ["index.html", "privacy.html", "terms.html"]
        pages.extend(
            os.path.relpath(p, self.root_dir)
            for p in sorted(glob.glob(os.path.join(self.root_dir, "templates", "*_template.html")))
        )
        self.assertEqual(len(pages), 13, "Expected 3 top-level EN pages + 10 game templates")
        for rel_path in pages:
            self._assert_skip_link_and_main(rel_path, "Skip to main content")

    def test_spanish_hub_and_compiled_games(self):
        self._assert_skip_link_and_main(os.path.join("es", "index.html"), "Saltar al contenido principal")

        for gid in self.live_game_ids:
            self._assert_skip_link_and_main(os.path.join("games", f"{gid}.html"), "Skip to main content")
            self._assert_skip_link_and_main(
                os.path.join("es", "games", f"{gid}.html"),
                "Saltar al contenido principal",
            )

        # Also check all compiled back-in-time pages in games/ and es/games/
        en_compiled = sorted(glob.glob(os.path.join(self.root_dir, "games", "*.html")))
        es_compiled = sorted(glob.glob(os.path.join(self.root_dir, "es", "games", "*.html")))
        self.assertGreaterEqual(len(en_compiled), 10)
        self.assertGreaterEqual(len(es_compiled), 10)

        for path in en_compiled:
            self._assert_skip_link_and_main(os.path.relpath(path, self.root_dir), "Skip to main content")
        for path in es_compiled:
            self._assert_skip_link_and_main(
                os.path.relpath(path, self.root_dir),
                "Saltar al contenido principal",
            )

    def test_footy_ui_css_skip_link_and_reduced_motion_rules(self):
        css_path = os.path.join(self.root_dir, "games", "footy-ui.css")
        with open(css_path, "r", encoding="utf-8") as f:
            css = f.read()

        self.assertIn(".fa-skip-link", css)
        self.assertIn(".fa-skip-link:focus", css)
        self.assertIn("z-index: 100002", css)
        self.assertIn("background: #39ff14", css)
        self.assertIn("color: #000000", css)
        self.assertIn("#main-content", css)
        self.assertIn("scroll-margin-top: 5rem", css)
        self.assertIn("#main-content:focus", css)

        self.assertIn("@media (prefers-reduced-motion: reduce)", css)
        self.assertIn("animation-duration: 0.01ms !important", css)
        self.assertIn("animation-iteration-count: 1 !important", css)
        self.assertIn("transition-duration: 0.01ms !important", css)
        self.assertIn("scroll-behavior: auto !important", css)

        for selector in [
            ".shimmer",
            ".fa-modal-card.is-partial #modal-icon",
            ".fa-var-rec-dot",
            ".fa-var-pulse-bar-fill",
            ".animate-pulse",
            ".animate-spin",
            ".pulse-anim",
            ".star-anim",
            ".card-locked .lock-icon",
            ".card-current .card-locked",
            ".glass-card:hover",
            ".fa-suggestion-card:hover",
            ".fa-feedback-trigger:hover",
        ]:
            self.assertIn(selector, css, f"Missing reduced-motion coverage for {selector}")

    def test_no_raw_smooth_scroll_in_templates(self):
        templates = sorted(glob.glob(os.path.join(self.root_dir, "templates", "*_template.html")))
        for tpl in templates:
            with open(tpl, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertNotIn(
                "scrollIntoView({ behavior: 'smooth'",
                content,
                f"Raw smooth scrollIntoView found in {os.path.relpath(tpl, self.root_dir)}",
            )

    def test_footy_ui_js_reduced_motion_helpers(self):
        node_script = """
        const fs = require('fs');
        const vm = require('vm');
        const code = fs.readFileSync('games/footy-ui.js', 'utf8');

        function runWithReduced(reduced) {
            const sandbox = {
                window: {
                    location: { hostname: 'localhost', pathname: '/games/top_transfers.html', search: '', hash: '' },
                    matchMedia: (q) => ({ matches: reduced && q.includes('prefers-reduced-motion: reduce') }),
                    addEventListener: () => {},
                    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
                    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
                },
                document: {
                    readyState: 'loading',
                    addEventListener: () => {},
                    getElementById: () => null,
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    documentElement: { lang: 'en', style: { setProperty: () => {} } },
                },
                navigator: { userAgent: 'node' },
                console,
                setTimeout,
                clearTimeout,
                URLSearchParams,
            };
            sandbox.globalThis = sandbox.window;
            vm.runInNewContext(code, sandbox);
            const ui = sandbox.window.FootyUI;
            let captured = null;
            const fakeEl = { scrollIntoView: (opts) => { captured = opts; } };
            ui.scrollToElement(fakeEl, { block: 'center' });
            return {
                prefers: ui.prefersReducedMotion(),
                captured,
            };
        }

        const reducedRes = runWithReduced(true);
        const normalRes = runWithReduced(false);
        console.log(JSON.stringify({ reducedRes, normalRes }));
        """
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=self.root_dir,
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, f"Node helper test failed: {res.stderr}")
        data = json.loads(res.stdout.strip())
        self.assertTrue(data["reducedRes"]["prefers"])
        self.assertEqual(data["reducedRes"]["captured"], {"block": "center", "behavior": "auto"})
        self.assertFalse(data["normalRes"]["prefers"])
        self.assertEqual(data["normalRes"]["captured"], {"block": "center", "behavior": "smooth"})


if __name__ == "__main__":
    unittest.main()

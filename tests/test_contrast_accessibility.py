"""
tests/test_contrast_accessibility.py — WCAG 2.2 SC 1.4.3 Contrast Verification
==============================================================================
Validates:
1. WCAG 2.2 AA (>= 4.5:1) contrast ratios for This & That and Anyone But color pairs.
2. Token updates in templates/this_and_that_template.html and templates/anyone_but_template.html.
3. Registry accentHex synchronization across games.json, games/footy-ui.js, and games/footy-lobby.js.
4. Compiled HTML outputs in games/*.html and es/games/*.html reflect the updated tokens.
5. Zero axe-core color-contrast violations across both games in headless Chromium (when Playwright + axe-core are available).
"""

import functools
import http.server
import json
import os
import re
import socketserver
import threading
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def hex_to_rgb(hex_color: str):
    h = hex_color.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def composite_rgba(fg_hex: str, alpha: float, bg_hex: str):
    fr, fg, fb = hex_to_rgb(fg_hex)
    br, bg, bb = hex_to_rgb(bg_hex)
    return (
        round(fr * alpha + br * (1 - alpha)),
        round(fg * alpha + bg * (1 - alpha)),
        round(fb * alpha + bb * (1 - alpha)),
    )


def relative_luminance(rgb):
    def channel(c):
        s = c / 255.0
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4

    r, g, b = rgb
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)


def contrast_ratio(rgb1, rgb2):
    l1 = relative_luminance(rgb1)
    l2 = relative_luminance(rgb2)
    lighter, darker = max(l1, l2), min(l1, l2)
    return (lighter + 0.05) / (darker + 0.05)


class TestContrastAccessibility(unittest.TestCase):

    def test_wcag_aa_contrast_ratios(self):
        """Verify all updated text/button color pairs meet WCAG 2.2 AA (>= 4.5:1)."""
        # This & That pairs
        accent_tat = hex_to_rgb("#c084fc")
        surface_container = hex_to_rgb("#201f1f")
        background = hex_to_rgb("#0e0e0e")
        muted = hex_to_rgb("#a3a3a3")
        black = hex_to_rgb("#000000")

        self.assertGreaterEqual(contrast_ratio(accent_tat, surface_container), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_tat, background), 4.5)
        self.assertGreaterEqual(
            contrast_ratio(accent_tat, composite_rgba("#c084fc", 0.10, "#0e0e0e")), 4.5
        )
        self.assertGreaterEqual(
            contrast_ratio(accent_tat, composite_rgba("#c084fc", 0.20, "#0e0e0e")), 4.5
        )
        self.assertGreaterEqual(contrast_ratio(black, accent_tat), 4.5)
        self.assertGreaterEqual(contrast_ratio(muted, surface_container), 4.5)

        # Anyone But pairs
        accent_ab = hex_to_rgb("#ff0055")
        surface = hex_to_rgb("#131313")

        self.assertGreaterEqual(contrast_ratio(black, accent_ab), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_ab, surface), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_ab, background), 4.5)
        self.assertGreaterEqual(contrast_ratio(muted, surface), 4.5)
        self.assertGreaterEqual(contrast_ratio(muted, background), 4.5)

    def test_this_and_that_template_and_compiled_tokens(self):
        """Verify This & That template and compiled pages use #c084fc and text-on-surface-variant."""
        paths = [
            os.path.join(PROJECT_ROOT, "templates", "this_and_that_template.html"),
            os.path.join(PROJECT_ROOT, "games", "this_and_that.html"),
            os.path.join(PROJECT_ROOT, "es", "games", "this_and_that.html"),
        ]
        for path in paths:
            with open(path, "r", encoding="utf-8") as f:
                content = f.read()

            self.assertNotIn("#a855f7", content, f"Legacy #a855f7 found in {path}")
            self.assertNotIn("168, 85, 247", content, f"Legacy RGB 168, 85, 247 found in {path}")
            self.assertIn("#c084fc", content, f"Expected #c084fc in {path}")
            self.assertIn("192, 132, 252", content, f"Expected RGB 192, 132, 252 in {path}")
            self.assertIn(
                'id="card-name-${i}" class="font-headline text-base sm:text-lg text-on-surface-variant',
                content,
                f"Locked card name must use text-on-surface-variant in {path}",
            )
            self.assertIn(
                "nameEl.classList.remove('text-on-surface-variant');",
                content,
                f"revealPlayerCard must strip text-on-surface-variant in {path}",
            )
            self.assertNotIn("text-white/40", content, f"Low-contrast text-white/40 found in {path}")

    def test_anyone_but_template_and_compiled_tokens(self):
        """Verify Anyone But buttons use text-black and slots/footer use text-on-surface-variant."""
        paths = [
            os.path.join(PROJECT_ROOT, "templates", "anyone_but_template.html"),
            os.path.join(PROJECT_ROOT, "games", "anyone_but.html"),
            os.path.join(PROJECT_ROOT, "es", "games", "anyone_but.html"),
        ]
        for path in paths:
            with open(path, "r", encoding="utf-8") as f:
                content = f.read()

            for btn_id in ("submit-btn", "close-how-to-play-btn2", "modal-share-btn"):
                match = re.search(rf'<button id="{btn_id}"[^>]*class="([^"]+)"', content)
                self.assertIsNotNone(match, f"Button #{btn_id} missing in {path}")
                classes = match.group(1).split()
                self.assertIn("bg-accent", classes, f"#{btn_id} should use bg-accent in {path}")
                self.assertIn("text-black", classes, f"#{btn_id} should use text-black in {path}")
                self.assertNotIn("text-white", classes, f"#{btn_id} must not use text-white in {path}")

            self.assertNotIn(
                "text-on-surface-variant/40",
                content,
                f"Low-contrast text-on-surface-variant/40 found in {path}",
            )
            self.assertIn(
                '<footer class="mt-20 text-center text-xs text-on-surface-variant pb-12 font-mono space-y-4">',
                content,
                f"Footer must use text-on-surface-variant in {path}",
            )

    def test_this_and_that_registry_sync(self):
        """Verify #c084fc is synced across games.json, footy-ui.js, and footy-lobby.js."""
        with open(os.path.join(PROJECT_ROOT, "games.json"), "r", encoding="utf-8") as f:
            games = json.load(f)
        tat = next(g for g in games if g["id"] == "this_and_that")
        self.assertEqual(tat["accentHex"].lower(), "#c084fc")

        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.js"), "r", encoding="utf-8") as f:
            ui_js = f.read()
        self.assertRegex(ui_js, r"id:\s*'this_and_that'[\s\S]*?color:\s*'#c084fc'")

        with open(os.path.join(PROJECT_ROOT, "games", "footy-lobby.js"), "r", encoding="utf-8") as f:
            lobby_js = f.read()
        self.assertRegex(lobby_js, r"id:\s*'this_and_that'[\s\S]*?accentHex:\s*'#c084fc'")

    def test_axe_core_zero_color_contrast_violations(self):
        """Run axe-core color-contrast audit across This & That and Anyone But in headless Chromium."""
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright not installed")

        axe_candidates = [
            os.environ.get("AXE_CORE_PATH", ""),
            os.path.join(PROJECT_ROOT, "node_modules", "axe-core", "axe.min.js"),
            "/tmp/axe_pkg/node_modules/axe-core/axe.min.js",
        ]
        axe_path = next((p for p in axe_candidates if p and os.path.exists(p)), None)
        if not axe_path:
            self.skipTest("axe-core bundle not found (set AXE_CORE_PATH to run live axe audit)")

        class QuietHandler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=PROJECT_ROOT, **kwargs)

            def log_message(self, format, *args):
                pass

        httpd = socketserver.TCPServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                context = browser.new_context(viewport={"width": 1280, "height": 900})
                page = context.new_page()

                for route in (
                    "/games/this_and_that.html",
                    "/es/games/this_and_that.html",
                    "/games/anyone_but.html",
                    "/es/games/anyone_but.html",
                ):
                    page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                    page.add_script_tag(path=axe_path)
                    violations = page.evaluate(
                        """async () => {
                            const res = await axe.run(document, {
                                runOnly: { type: 'rule', values: ['color-contrast'] }
                            });
                            return res.violations;
                        }"""
                    )
                    self.assertEqual(
                        len(violations),
                        0,
                        f"axe-core color-contrast violations on {route}: {json.dumps(violations, indent=2)}",
                    )

                browser.close()
        finally:
            httpd.shutdown()


if __name__ == "__main__":
    unittest.main()

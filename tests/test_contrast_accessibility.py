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

    def test_marketing_page_contrast_landmarks_and_headings(self):
        """Verify marketing.html uses compliant footer contrast, a single <main> landmark, and sequential headings."""
        path = os.path.join(PROJECT_ROOT, "marketing.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        # WCAG 2.2 SC 1.4.3: footer must use full-opacity text-on-surface-variant (#a3a3a3 on #0e0e0e = 7.65:1)
        self.assertNotIn(
            "text-on-surface-variant/40",
            content,
            "Low-contrast text-on-surface-variant/40 found in marketing.html",
        )
        footer_match = re.search(r'<footer[^>]*class="([^"]+)"', content)
        self.assertIsNotNone(footer_match, "<footer> missing in marketing.html")
        footer_classes = footer_match.group(1).split()
        self.assertIn(
            "text-on-surface-variant",
            footer_classes,
            "<footer> must use text-on-surface-variant in marketing.html",
        )

        # WCAG 2.2 SC 1.3.1 (ARIA11): exactly one <main> landmark between <header> and <footer>
        main_opens = list(re.finditer(r"<main\b[^>]*>", content))
        main_closes = list(re.finditer(r"</main>", content))
        self.assertEqual(len(main_opens), 1, "marketing.html must define exactly one <main> landmark")
        self.assertEqual(len(main_closes), 1, "marketing.html must close its single <main> landmark")

        header_close = re.search(r"</header>", content)
        footer_open = re.search(r"<footer\b", content)
        self.assertIsNotNone(header_close, "<header> closing tag missing in marketing.html")
        self.assertIsNotNone(footer_open, "<footer> opening tag missing in marketing.html")
        self.assertLess(
            header_close.end(),
            main_opens[0].start(),
            "<header> must appear outside and before <main> in marketing.html",
        )
        self.assertLess(
            main_closes[0].end(),
            footer_open.start(),
            "<footer> must appear outside and after </main> in marketing.html",
        )

        # WCAG 2.2 SC 1.3.1 (G141): no skipped heading levels (e.g., h1 -> h3)
        heading_levels = [int(m.group(1)) for m in re.finditer(r"<h([1-6])\b", content)]
        self.assertGreaterEqual(len(heading_levels), 2, "Expected headings in marketing.html")
        self.assertEqual(heading_levels[0], 1, "First heading in marketing.html must be <h1>")
        for prev_level, curr_level in zip(heading_levels, heading_levels[1:]):
            self.assertLessEqual(
                curr_level,
                prev_level + 1,
                f"Heading level skip detected in marketing.html: h{prev_level} -> h{curr_level} ({heading_levels})",
            )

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

                context.close()

                # Audit /marketing.html in both first-visit (banner visible) and returning-user (consent granted) states
                marketing_rules = [
                    "color-contrast",
                    "landmark-one-main",
                    "region",
                    "heading-order",
                ]
                for state_name, init_script in (
                    ("first-visit", None),
                    ("returning-user", "localStorage.setItem('playmaker_cookie_consent', 'granted');"),
                ):
                    m_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
                    if init_script:
                        m_ctx.add_init_script(init_script)
                    m_page = m_ctx.new_page()
                    m_page.goto(f"http://127.0.0.1:{port}/marketing.html", wait_until="networkidle")
                    m_page.add_script_tag(path=axe_path)
                    violations = m_page.evaluate(
                        """async (rules) => {
                            const res = await axe.run(document, {
                                runOnly: { type: 'rule', values: rules }
                            });
                            return res.violations;
                        }""",
                        marketing_rules,
                    )
                    self.assertEqual(
                        len(violations),
                        0,
                        f"axe-core violations on /marketing.html ({state_name}): {json.dumps(violations, indent=2)}",
                    )
                    m_ctx.close()

                browser.close()
        finally:
            httpd.shutdown()


if __name__ == "__main__":
    unittest.main()

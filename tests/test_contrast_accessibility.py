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

import glob
import http.server
import json
import os
import re
import socketserver
import threading
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class _ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=PROJECT_ROOT, **kwargs)

    def log_message(self, format, *args):
        pass


def _parse_css_rgba(color_str: str):
    nums = [float(x) for x in re.findall(r"[\d.]+", color_str)]
    if len(nums) == 3:
        return (nums[0], nums[1], nums[2], 1.0)
    if len(nums) >= 4:
        return (nums[0], nums[1], nums[2], nums[3])
    return (0.0, 0.0, 0.0, 0.0)


def _composite_rgba_over_rgb(fg_rgba, bg_rgb):
    r, g, b, a = fg_rgba
    br, bg, bb = bg_rgb
    return (
        round(r * a + br * (1.0 - a)),
        round(g * a + bg * (1.0 - a)),
        round(b * a + bb * (1.0 - a)),
    )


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


class _ContrastAccessibilityMixin:
    _httpd = None
    _port = None
    _playwright = None
    _browser = None

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls._httpd = None
        cls._port = None
        cls._playwright = None
        cls._browser = None
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            return

        cls._httpd = _ThreadingHTTPServer(("127.0.0.1", 0), _QuietHandler)
        cls._port = cls._httpd.server_address[1]
        thread = threading.Thread(target=cls._httpd.serve_forever, daemon=True)
        thread.start()
        try:
            cls._playwright = sync_playwright().start()
            cls._browser = cls._playwright.chromium.launch(headless=True)
        except Exception:
            if cls._browser is not None:
                cls._browser.close()
                cls._browser = None
            if cls._playwright is not None:
                cls._playwright.stop()
                cls._playwright = None
            cls._httpd.shutdown()
            cls._httpd.server_close()
            cls._httpd = None
            cls._port = None
            raise

    @classmethod
    def tearDownClass(cls):
        try:
            if cls._browser is not None:
                cls._browser.close()
                cls._browser = None
            if cls._playwright is not None:
                cls._playwright.stop()
                cls._playwright = None
        finally:
            if cls._httpd is not None:
                cls._httpd.shutdown()
                cls._httpd.server_close()
                cls._httpd = None
                cls._port = None
            super().tearDownClass()

    def _require_browser(self):
        if self._browser is None:
            self.skipTest("playwright not installed")
        return self._browser, self._port

    @classmethod
    def _get_embedded_puzzle_clock_iso(cls):
        if not hasattr(cls, "_embedded_puzzle_clock_iso"):
            puzzle_html = os.path.join(PROJECT_ROOT, "games", "played_with.html")
            with open(puzzle_html, encoding="utf-8") as fh:
                match = re.search(r'PUZZLE_DATE\s*=\s*"(\d{4}-\d{2}-\d{2})"', fh.read())
            cls._embedded_puzzle_clock_iso = f"{match.group(1)}T12:00:00Z" if match else None
        return cls._embedded_puzzle_clock_iso

    def _new_context(self, browser, **kwargs):
        from tests._playwright_e2e_helpers import install_external_route_blocker

        ctx = browser.new_context(**kwargs)
        install_external_route_blocker(ctx)
        clock_iso = self._get_embedded_puzzle_clock_iso()
        if clock_iso:
            ctx.clock.install(time=clock_iso)
        return ctx

    def _open_guarded_page(self, context, **kwargs):
        from tests._playwright_e2e_helpers import open_guarded_page

        return open_guarded_page(context, **kwargs)

    def _require_axe_path(self):
        axe_candidates = [
            os.environ.get("AXE_CORE_PATH", ""),
            os.path.join(PROJECT_ROOT, "node_modules", "axe-core", "axe.min.js"),
            "/tmp/axe_pkg/node_modules/axe-core/axe.min.js",
        ]
        axe_path = next((p for p in axe_candidates if p and os.path.exists(p)), None)
        if not axe_path:
            self.skipTest("axe-core bundle not found (set AXE_CORE_PATH to run live axe audit)")
        return axe_path


class TestContrastAccessibilityCore(_ContrastAccessibilityMixin, unittest.TestCase):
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
        accent_ab = hex_to_rgb("#ff94b8")
        surface = hex_to_rgb("#131313")
        pill_bar = hex_to_rgb("#121212")
        white_5_over_bg = composite_rgba("#ffffff", 0.05, "#0e0e0e")
        white_5_over_surface = composite_rgba("#ffffff", 0.05, "#131313")
        lang_pill_layered_bg = _composite_rgba_over_rgb((*accent_ab, 0.20), white_5_over_bg)

        self.assertGreaterEqual(contrast_ratio(black, accent_ab), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_ab, surface), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_ab, background), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_ab, lang_pill_layered_bg), 4.5)
        self.assertGreaterEqual(
            contrast_ratio(accent_ab, composite_rgba("#ff94b8", 0.20, "#121212")), 4.5
        )
        self.assertGreaterEqual(
            contrast_ratio(accent_ab, composite_rgba("#ff94b8", 0.15, "#131313")), 4.5
        )
        self.assertGreaterEqual(
            contrast_ratio(accent_ab, composite_rgba("#ff94b8", 0.05, "#131313")), 4.5
        )
        self.assertGreaterEqual(contrast_ratio(accent_ab, white_5_over_bg), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_ab, white_5_over_surface), 4.5)
        self.assertGreaterEqual(contrast_ratio(muted, surface), 4.5)
        self.assertGreaterEqual(contrast_ratio(muted, background), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_ab, pill_bar), 4.5)

        # More or Less pairs (#fb7185)
        accent_mol = hex_to_rgb("#fb7185")
        mol_lang_pill_bg = _composite_rgba_over_rgb((*accent_mol, 0.20), white_5_over_bg)
        mol_challenger_badge_bg = composite_rgba("#fb7185", 0.15, "#201f1f")
        mol_guide_cta_bg = composite_rgba("#fb7185", 0.15, "#131313")

        self.assertGreaterEqual(contrast_ratio(accent_mol, mol_lang_pill_bg), 4.5)
        self.assertGreaterEqual(
            contrast_ratio(accent_mol, composite_rgba("#fb7185", 0.20, "#121212")), 4.5
        )
        self.assertGreaterEqual(contrast_ratio(accent_mol, mol_challenger_badge_bg), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_mol, mol_guide_cta_bg), 4.5)
        self.assertGreaterEqual(contrast_ratio(accent_mol, pill_bar), 4.5)
        self.assertGreaterEqual(contrast_ratio(black, accent_mol), 4.5)

    def test_this_and_that_template_and_compiled_tokens(self):
        """Verify This & That template and compiled pages use #d8b4fe (216, 180, 254) dark accent default and text-on-surface-variant."""
        paths = [
            os.path.join(PROJECT_ROOT, "templates", "this_and_that_template.html"),
            os.path.join(PROJECT_ROOT, "games", "this_and_that.html"),
            os.path.join(PROJECT_ROOT, "es", "games", "this_and_that.html"),
        ]
        with open(
            os.path.join(PROJECT_ROOT, "src", "engines", "this_and_that.js"),
            encoding="utf-8",
        ) as f:
            tat_engine = f.read()
        self.assertIn("#c084fc", tat_engine, "Expected #c084fc in src/engines/this_and_that.js")
        self.assertIn(
            'id="card-name-${i}" class="font-headline text-base sm:text-lg text-on-surface-variant',
            tat_engine,
            "Locked card name must use text-on-surface-variant in src/engines/this_and_that.js",
        )
        self.assertIn(
            "nameEl.classList.remove('text-on-surface-variant');",
            tat_engine,
            "revealPlayerCard must strip text-on-surface-variant in src/engines/this_and_that.js",
        )
        self.assertNotIn("text-white/40", tat_engine)

        for path in paths:
            with open(path, encoding="utf-8") as f:
                content = f.read()

            self.assertNotIn("#a855f7", content, f"Legacy #a855f7 found in {path}")
            self.assertNotIn("168, 85, 247", content, f"Legacy RGB 168, 85, 247 found in {path}")
            self.assertIn("216, 180, 254", content, f"Expected RGB 216, 180, 254 in {path}")
            self.assertIn("engines/this_and_that.min.js?v=", content)
            self.assertNotIn(
                "text-white/40", content, f"Low-contrast text-white/40 found in {path}"
            )

    def test_anyone_but_template_and_compiled_tokens(self):
        """Verify Anyone But uses #ff94b8 (255, 148, 184), full-opacity hint labels, text-black buttons, and compliant footer."""
        compiled_en = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "anyone_but*.html")))
        compiled_es = sorted(
            glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "anyone_but*.html"))
        )
        self.assertEqual(
            len(compiled_en), 1, f"Expected 1 EN Anyone But daily shell, got {compiled_en}"
        )
        self.assertEqual(
            len(compiled_es), 1, f"Expected 1 ES Anyone But daily shell, got {compiled_es}"
        )
        paths = [
            os.path.join(PROJECT_ROOT, "templates", "anyone_but_template.html"),
            *compiled_en,
            *compiled_es,
        ]
        with open(
            os.path.join(PROJECT_ROOT, "src", "engines", "anyone_but.js"),
            encoding="utf-8",
        ) as f:
            ab_engine = f.read()
        self.assertIn("#ff94b8", ab_engine, "Expected #ff94b8 in src/engines/anyone_but.js")
        self.assertNotIn("#ff0055", ab_engine)
        self.assertNotIn("text-accent/70", ab_engine)

        for path in paths:
            with open(path, encoding="utf-8") as f:
                content = f.read()
            if path.endswith("_template.html"):
                import fetch_daily

                content = fetch_daily.expand_template_partials(content, {"id": "anyone_but"})

            self.assertNotIn("#ff0055", content, f"Legacy #ff0055 found in {path}")
            self.assertNotIn("255, 0, 85", content, f"Legacy RGB 255, 0, 85 found in {path}")
            self.assertIn("255, 148, 184", content, f"Expected RGB 255, 148, 184 in {path}")
            self.assertIn("engines/anyone_but.min.js?v=", content)
            self.assertNotIn(
                "text-accent/70",
                content,
                f"Low-contrast text-accent/70 found in {path}",
            )

            for btn_id in ("submit-btn", "close-how-to-play-btn2", "modal-share-btn"):
                match = re.search(rf'<button id="{btn_id}"[^>]*class="([^"]+)"', content)
                self.assertIsNotNone(match, f"Button #{btn_id} missing in {path}")
                classes = match.group(1).split()
                self.assertIn("bg-accent", classes, f"#{btn_id} should use bg-accent in {path}")
                self.assertIn("text-black", classes, f"#{btn_id} should use text-black in {path}")
                self.assertNotIn(
                    "text-white", classes, f"#{btn_id} must not use text-white in {path}"
                )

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

    def test_anyone_but_registry_sync(self):
        """Verify #ff94b8 is synced across games.json, footy-ui.js, registry.js, and footy-lobby.js."""
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        ab = next(g for g in games if g["id"] == "anyone_but")
        self.assertEqual(ab["accentHex"].lower(), "#ff94b8")

        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.js"), encoding="utf-8") as f:
            ui_js = f.read()
        self.assertRegex(ui_js, r"id:\s*'anyone_but'[\s\S]*?color:\s*'#ff94b8'")

        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "js", "registry.js"),
            encoding="utf-8",
        ) as f:
            reg_js = f.read()
        self.assertRegex(reg_js, r"id:\s*'anyone_but'[\s\S]*?color:\s*'#ff94b8'")

        with open(os.path.join(PROJECT_ROOT, "games", "footy-lobby.js"), encoding="utf-8") as f:
            lobby_js = f.read()
        self.assertRegex(lobby_js, r"id:\s*'anyone_but'[\s\S]*?accentHex:\s*'#ff94b8'")

    def test_this_and_that_registry_sync(self):
        """Verify #c084fc is synced across games.json, footy-ui.js, and footy-lobby.js."""
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        tat = next(g for g in games if g["id"] == "this_and_that")
        self.assertEqual(tat["accentHex"].lower(), "#c084fc")

        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.js"), encoding="utf-8") as f:
            ui_js = f.read()
        self.assertRegex(ui_js, r"id:\s*'this_and_that'[\s\S]*?color:\s*'#c084fc'")

        with open(os.path.join(PROJECT_ROOT, "games", "footy-lobby.js"), encoding="utf-8") as f:
            lobby_js = f.read()
        self.assertRegex(lobby_js, r"id:\s*'this_and_that'[\s\S]*?accentHex:\s*'#c084fc'")

    def test_marketing_page_contrast_landmarks_and_headings(self):
        """Verify marketing.html uses compliant footer contrast, a single <main> landmark, and sequential headings."""
        path = os.path.join(PROJECT_ROOT, "marketing.html")
        with open(path, encoding="utf-8") as f:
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
        self.assertEqual(
            len(main_opens), 1, "marketing.html must define exactly one <main> landmark"
        )
        self.assertEqual(
            len(main_closes), 1, "marketing.html must close its single <main> landmark"
        )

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
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        context = self._new_context(
            browser,
            viewport={"width": 1280, "height": 900},
            service_workers="block",
        )
        try:
            context.add_init_script("localStorage.setItem('playmaker_cookie_consent', 'granted');")
            page, guard = self._open_guarded_page(context)

            for route in (
                "/games/this_and_that.html",
                "/es/games/this_and_that.html",
                "/games/anyone_but.html",
                "/es/games/anyone_but.html",
                "/answers/index.html",
                "/es/respuestas/index.html",
                "/trivia/index.html",
                "/es/trivia/index.html",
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
                guard.assert_no_errors(route)
                guard.clear()
        finally:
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
            (
                "returning-user",
                "localStorage.setItem('playmaker_cookie_consent', 'granted');",
            ),
        ):
            m_ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 900},
                service_workers="block",
            )
            try:
                if init_script:
                    m_ctx.add_init_script(init_script)
                m_page, m_guard = self._open_guarded_page(m_ctx)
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
                m_guard.assert_no_errors(f"/marketing.html ({state_name})")
            finally:
                m_ctx.close()

    def test_guess_input_css_rules_and_sw_cache_bump(self):
        """Verify shared #guess-input resting/hover/focus/forced-colors rules and SW cache bump."""
        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.css"), encoding="utf-8") as f:
            css = f.read()

        self.assertIn("--fa-input-border-resting: #94a3b8;", css)
        self.assertRegex(
            css,
            r"input#guess-input\s*\{\s*border-color:\s*var\(--fa-input-border-resting,\s*#8a8a8a\);\s*\}",
        )
        self.assertNotRegex(
            css,
            r"input#guess-input\s*\{[^}]*!important",
            "Resting input#guess-input border-color must not use !important",
        )
        self.assertRegex(
            css,
            r"input#guess-input:hover\s*\{\s*border-color:\s*#a3a3a3;\s*\}",
        )
        self.assertRegex(
            css,
            r"input#guess-input:focus\s*\{\s*border-color:\s*rgb\(var\(--fa-accent-rgb,\s*56,\s*189,\s*248\)\);\s*\}",
        )
        self.assertIn("input#guess-input:focus-visible", css)
        self.assertRegex(
            css,
            r"@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?input#guess-input\s*\{\s*border-color:\s*CanvasText;\s*\}",
        )

        with open(os.path.join(PROJECT_ROOT, "sw.js"), encoding="utf-8") as f:
            sw = f.read()
        cache_match = re.search(r"const\s+CACHE_NAME\s*=\s*'playmaker-v(\d+)'", sw)
        self.assertIsNotNone(cache_match, "CACHE_NAME not found in sw.js")
        self.assertGreaterEqual(int(cache_match.group(1)), 14)

    def test_feedback_input_and_icon_action_css_and_templates(self):
        """Verify .fa-feedback-input and .fa-icon-action-btn SC 1.4.11 CSS rules, forced-colors, and Anyone But compilation."""
        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.css"), encoding="utf-8") as f:
            css = f.read()
        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "feedback-modal.css"),
            encoding="utf-8",
        ) as f:
            deferred_css = f.read()

        # .fa-feedback-input resting border uses --fa-input-border-resting without !important
        feedback_block = re.search(r"\.fa-feedback-input\s*\{([^}]*)\}", deferred_css)
        self.assertIsNotNone(feedback_block, ".fa-feedback-input rule block not found")
        self.assertIn(
            "border: 1px solid var(--fa-input-border-resting, #8a8a8a);",
            feedback_block.group(1),
        )
        self.assertNotIn(
            "!important",
            feedback_block.group(1),
            "Resting .fa-feedback-input border must not use !important",
        )
        self.assertRegex(
            deferred_css,
            r"\.fa-feedback-input:hover\s*\{\s*border-color:\s*#a3a3a3;\s*\}",
        )
        self.assertIn(".fa-feedback-input:focus-visible", deferred_css)

        # Shared .fa-icon-action-btn resting, hover, and focus-visible rules
        icon_btn_block = re.search(r"\.fa-icon-action-btn\s*\{([^}]*)\}", css)
        self.assertIsNotNone(icon_btn_block, ".fa-icon-action-btn rule block not found")
        self.assertIn(
            "color: rgb(var(--fa-accent-rgb, 4, 120, 87));",
            icon_btn_block.group(1),
        )
        icon_btn_hover = re.search(r"\.fa-icon-action-btn:hover\s*\{([^}]*)\}", css)
        self.assertIsNotNone(icon_btn_hover, ".fa-icon-action-btn:hover rule block not found")
        self.assertIn(
            "rgba(var(--fa-accent-rgb, 4, 120, 87), 0.15)",
            icon_btn_hover.group(1),
        )
        icon_btn_focus = re.search(r"\.fa-icon-action-btn:focus-visible\s*\{([^}]*)\}", css)
        self.assertIsNotNone(
            icon_btn_focus, ".fa-icon-action-btn:focus-visible rule block not found"
        )
        self.assertIn(
            "outline: 2px solid rgb(var(--fa-accent-rgb, 4, 120, 87));",
            icon_btn_focus.group(1),
        )

        # Forced-colors (Windows High Contrast Mode) rules
        self.assertRegex(
            css,
            r"@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?\.fa-feedback-input\s*\{\s*border-color:\s*CanvasText;\s*\}",
        )
        self.assertRegex(
            css,
            r"@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?\.fa-icon-action-btn\s*\{\s*color:\s*ButtonText;\s*\}",
        )

        # Verify template and compiled EN/ES Anyone But daily shells use .fa-icon-action-btn with zero text-accent/60
        import glob as _glob

        ab_files = (
            [os.path.join(PROJECT_ROOT, "templates", "anyone_but_template.html")]
            + sorted(_glob.glob(os.path.join(PROJECT_ROOT, "games", "anyone_but*.html")))
            + sorted(_glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "anyone_but*.html")))
        )
        self.assertEqual(
            len(ab_files),
            3,
            f"Expected 1 template + 2 compiled Anyone But daily shells, found {len(ab_files)}",
        )
        with open(
            os.path.join(PROJECT_ROOT, "src", "engines", "anyone_but.js"),
            encoding="utf-8",
        ) as f:
            ab_engine = f.read()
        self.assertNotIn("text-accent/60", ab_engine)
        self.assertIn(
            "fa-icon-action-btn", ab_engine, "src/engines/anyone_but.js missing fa-icon-action-btn"
        )
        for path in ab_files:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, PROJECT_ROOT)
            self.assertNotIn(
                "text-accent/60", html, f"{rel} still contains low-contrast text-accent/60"
            )
            self.assertIn(
                "engines/anyone_but.min.js?v=",
                html,
                f"{rel} missing versioned engines/anyone_but.min.js",
            )

    def test_guess_input_non_text_contrast_all_daily_games(self):
        """WCAG 2.2 SC 1.4.11: verify resting #guess-input border >= 3:1 against fill and parent across all daily games."""
        browser, port = self._require_browser()

        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            games = [g for g in json.load(f) if g.get("id") != "more_or_less"]
        self.assertGreaterEqual(
            len(games), 11, "Expected at least 11 daily text-input games in games.json"
        )

        def parse_css_rgba(color_str):
            return _parse_css_rgba(color_str)

        def composite(fg_rgba, bg_rgb):
            return _composite_rgba_over_rgb(fg_rgba, bg_rgb)

        context = self._new_context(
            browser,
            viewport={"width": 1280, "height": 800},
            service_workers="block",
        )
        try:
            context.add_init_script(
                """
                localStorage.setItem('playmaker_cookie_consent', 'granted');
                localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                    essential: true, analytics: false, timestamp: Date.now()
                }));
                const m = window.location.pathname.match(/\\/games\\/([a-zA-Z0-9_-]+?)(?:_d\\d+)?\\.html/);
                if (m && m[1]) {
                    localStorage.setItem('footy_v2_' + m[1] + '_htp_seen', '1');
                }
                """
            )
            page, guard = self._open_guarded_page(context)

            for game in games:
                route = "/" + game["link"].lstrip("/")
                page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")

                # Blur autofocused inputs (e.g. passport_fc.html) and wait 300ms for CSS transitions
                page.evaluate(
                    """() => {
                        const input = document.getElementById('guess-input');
                        if (input) input.blur();
                    }"""
                )
                page.wait_for_timeout(300)

                resting = page.evaluate(
                    """() => {
                        const input = document.getElementById('guess-input');
                        if (!input) return null;
                        const inputStyle = getComputedStyle(input);
                        const ancestors = [];
                        let el = input.parentElement;
                        while (el) {
                            ancestors.push(getComputedStyle(el).backgroundColor);
                            el = el.parentElement;
                        }
                        return {
                            borderColor: inputStyle.borderTopColor,
                            borderWidth: inputStyle.borderTopWidth,
                            backgroundColor: inputStyle.backgroundColor,
                            ancestors,
                        };
                    }"""
                )
                self.assertIsNotNone(resting, f"#guess-input not found on {route}")
                self.assertNotEqual(
                    resting["borderWidth"],
                    "0px",
                    f"#guess-input has 0px border on {route}",
                )

                # Resolve effective parent background by compositing ancestor stack from root down
                parent_rgb = (14, 14, 14)  # fallback canvas (#0e0e0e)
                for bg_str in reversed(resting["ancestors"]):
                    rgba = parse_css_rgba(bg_str)
                    if rgba[3] > 0:
                        parent_rgb = composite(rgba, parent_rgb)

                fill_rgb = composite(parse_css_rgba(resting["backgroundColor"]), parent_rgb)
                border_rgb = composite(parse_css_rgba(resting["borderColor"]), parent_rgb)

                ratio_vs_fill = contrast_ratio(border_rgb, fill_rgb)
                ratio_vs_parent = contrast_ratio(border_rgb, parent_rgb)

                self.assertGreaterEqual(
                    ratio_vs_fill,
                    3.0,
                    f"{route}: resting #guess-input border {border_rgb} vs fill {fill_rgb} "
                    f"contrast {ratio_vs_fill:.2f}:1 < 3.0:1",
                )
                self.assertGreaterEqual(
                    ratio_vs_parent,
                    3.0,
                    f"{route}: resting #guess-input border {border_rgb} vs parent {parent_rgb} "
                    f"contrast {ratio_vs_parent:.2f}:1 < 3.0:1",
                )

                # Verify keyboard focus preserves 2px accent outline and accent border (G195 / no F78)
                page.evaluate(
                    """() => {
                        const input = document.getElementById('guess-input');
                        if (input) input.focus({ focusVisible: true });
                    }"""
                )
                page.wait_for_timeout(300)
                focused = page.evaluate(
                    """() => {
                        const input = document.getElementById('guess-input');
                        const style = getComputedStyle(input);
                        const accentVar = getComputedStyle(document.documentElement)
                            .getPropertyValue('--fa-accent-rgb').trim();
                        return {
                            borderColor: style.borderTopColor,
                            outlineWidth: style.outlineWidth,
                            outlineStyle: style.outlineStyle,
                            outlineColor: style.outlineColor,
                            accentVar,
                            matchesFocusVisible: input.matches(':focus-visible'),
                        };
                    }"""
                )
                if focused["accentVar"]:
                    expected_accent = tuple(
                        int(round(float(c)))
                        for c in re.findall(r"[\d.]+", focused["accentVar"])[:3]
                    )
                else:
                    expected_accent = hex_to_rgb(game["accentHex"])
                focused_border_rgb = tuple(
                    round(c) for c in parse_css_rgba(focused["borderColor"])[:3]
                )
                self.assertEqual(
                    focused_border_rgb,
                    expected_accent,
                    f"{route}: focused #guess-input border {focused_border_rgb} != accent {expected_accent}",
                )
                if focused["matchesFocusVisible"]:
                    self.assertEqual(
                        focused["outlineWidth"],
                        "2px",
                        f"{route}: expected 2px focus-visible outline",
                    )
                    self.assertEqual(
                        focused["outlineStyle"],
                        "solid",
                        f"{route}: expected solid focus-visible outline",
                    )
                    focused_outline_rgb = tuple(
                        round(c) for c in parse_css_rgba(focused["outlineColor"])[:3]
                    )
                    self.assertEqual(
                        focused_outline_rgb,
                        expected_accent,
                        f"{route}: focus-visible outline {focused_outline_rgb} != accent {expected_accent}",
                    )
                guard.assert_no_errors(route)
                guard.clear()
        finally:
            context.close()

    def test_centralized_aa_contrast_tokens_and_static_markup(self):
        """Verify centralized AA tokens in footy-ui.css and clean contrast markup across all templates, static, compiled, and generated pages."""
        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.css"), encoding="utf-8") as f:
            css = f.read()

        for token in (
            "--fa-text-muted: #b0becf;",
            "--fa-text-placeholder: #b0becf;",
            "--fa-text-locked: #b0becf;",
            "--fa-text-geo-meta: #b0becf;",
        ):
            self.assertIn(token, css, f"Missing AA contrast token {token} in games/footy-ui.css")

        self.assertRegex(
            css,
            r"input#guess-input::placeholder\s*\{[^}]*color:\s*var\(--fa-text-placeholder,\s*#a3a3a3\);[^}]*opacity:\s*1;",
        )
        self.assertRegex(
            css,
            r"footer\s*\{[^}]*color:\s*var\(--fa-text-muted,\s*#a3a3a3\);",
        )
        self.assertRegex(
            css,
            r"\.fa-geo-meta\s*\{[^}]*background-color:\s*var\(--fa-surface-bg,\s*#131313\);[^}]*color:\s*var\(--fa-text-geo-meta,\s*#a3a3a3\);",
        )
        self.assertRegex(
            css,
            r"\.fa-locked-surface\s*\{[^}]*background-color:\s*var\(--fa-locked-bg,\s*#131313\)(?:\s*!important)?;[^}]*color:\s*var\(--fa-text-locked,\s*#a3a3a3\);",
        )
        self.assertRegex(
            css,
            r"\.fa-locked-text\s*\{[^}]*color:\s*var\(--fa-text-locked,\s*#a3a3a3\);",
        )

        # Verify zero failing footer opacity, placeholder opacity, GEO metadata /70, or empty archive /40 across all HTML outputs
        static_pages = [
            "index.html",
            "es/index.html",
            "about.html",
            "es/about.html",
            "contact.html",
            "es/contact.html",
            "privacy.html",
            "es/privacy.html",
            "terms.html",
            "es/terms.html",
            "404.html",
        ]
        all_html = (
            [os.path.join(PROJECT_ROOT, p) for p in static_pages]
            + sorted(glob.glob(os.path.join(PROJECT_ROOT, "templates", "*.html")))
            + sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "*.html")))
            + sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "*.html")))
            + sorted(glob.glob(os.path.join(PROJECT_ROOT, "leagues", "*", "index.html")))
            + sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "ligas", "*", "index.html")))
            + sorted(glob.glob(os.path.join(PROJECT_ROOT, "guides", "*", "index.html")))
            + sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "guias", "*", "index.html")))
            + [
                os.path.join(PROJECT_ROOT, "trivia", "index.html"),
                os.path.join(PROJECT_ROOT, "es", "trivia", "index.html"),
                os.path.join(PROJECT_ROOT, "answers", "index.html"),
                os.path.join(PROJECT_ROOT, "es", "respuestas", "index.html"),
            ]
        )

        footer_bad_re = re.compile(r"<footer\b[^>]*text-on-surface-variant/(?:40|60)")
        placeholder_bad_re = re.compile(
            r'id="guess-input"[^>]*?(?:placeholder:text-white/\d+|placeholder-white/\d+|placeholder:text-on-surface-variant/\d+)'
        )
        geo_bad_re = re.compile(
            r"border-t border-white/5 pt-3 space-y-2 text-xs font-mono text-on-surface-variant/70"
        )
        archive_empty_bad = 'text-center text-on-surface-variant/40">—</td>'

        for path in all_html:
            rel = os.path.relpath(path, PROJECT_ROOT)
            with open(path, encoding="utf-8") as f:
                html = f.read()
            self.assertIsNone(
                footer_bad_re.search(html), f"Low-contrast footer opacity class in {rel}"
            )
            self.assertIsNone(
                placeholder_bad_re.search(html),
                f"Low-contrast #guess-input placeholder opacity class in {rel}",
            )
            self.assertIsNone(
                geo_bad_re.search(html), f"Low-contrast GEO metadata /70 class in {rel}"
            )
            self.assertNotIn(archive_empty_bad, html, f"Low-contrast empty archive cell in {rel}")

    def test_playwright_composited_luminance_aa_contrast(self):
        """WCAG 2.2 SC 1.4.3: verify composited luminance contrast >= 4.5:1 (3:1 large) across homepages, all 11 games, trust pages, 404, hubs, guides, trivia, and answers."""
        browser, port = self._require_browser()

        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            games = json.load(f)

        game_routes = ["/" + g["link"].lstrip("/") for g in games] + [
            "/" + g["link_es"].lstrip("/") for g in games
        ]
        static_routes = [
            "/index.html",
            "/es/index.html",
            "/about.html",
            "/es/about.html",
            "/contact.html",
            "/es/contact.html",
            "/privacy.html",
            "/es/privacy.html",
            "/terms.html",
            "/es/terms.html",
            "/404.html",
        ]
        hub_routes = [
            "/leagues/premier-league/index.html",
            "/es/ligas/premier-league/index.html",
            "/guides/football-wordle-games/index.html",
            "/es/guias/juegos-wordle-futbol/index.html",
            "/trivia/index.html",
            "/es/trivia/index.html",
            "/answers/index.html",
            "/es/respuestas/index.html",
        ]

        js_probe = """() => {
            function isVisible(el) {
                const st = getComputedStyle(el);
                if (st.display === 'none' || st.visibility === 'hidden') return false;
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
            }
            function effectiveOpacity(el) {
                let op = 1.0;
                let cur = el;
                while (cur && cur.nodeType === 1) {
                    op *= parseFloat(getComputedStyle(cur).opacity || '1');
                    cur = cur.parentElement;
                }
                return op;
            }
            function bgStack(el) {
                const stack = [];
                let cur = el;
                while (cur && cur.nodeType === 1) {
                    const st = getComputedStyle(cur);
                    stack.push({ bg: st.backgroundColor, opacity: parseFloat(st.opacity || '1') });
                    cur = cur.parentElement;
                }
                return stack;
            }
            function sample(el, label, pseudo) {
                const st = pseudo ? getComputedStyle(el, pseudo) : getComputedStyle(el);
                const fontSize = parseFloat(st.fontSize || '16');
                const fontWeight = parseInt(st.fontWeight || '400', 10) || 400;
                const op = effectiveOpacity(el) * (pseudo ? parseFloat(st.opacity || '1') : 1.0);
                return {
                    label,
                    color: st.color,
                    fontSize,
                    fontWeight,
                    opacity: op,
                    bgStack: bgStack(el),
                };
            }
            const results = [];
            const footer = document.querySelector('footer');
            if (footer && isVisible(footer)) {
                results.push(sample(footer, 'footer', null));
                const firstLink = footer.querySelector('a');
                if (firstLink && isVisible(firstLink)) {
                    results.push(sample(firstLink, 'footer a', null));
                }
            }
            const input = document.getElementById('guess-input');
            if (input && isVisible(input)) {
                results.push(sample(input, '#guess-input::placeholder', '::placeholder'));
            }
            for (const el of document.querySelectorAll('.fa-geo-meta')) {
                if (isVisible(el)) {
                    results.push(sample(el, '.fa-geo-meta', null));
                }
            }
            for (const el of document.querySelectorAll('.fa-locked-text')) {
                if (isVisible(el) && (el.textContent || '').trim().length > 0) {
                    results.push(sample(el, '.fa-locked-text:' + (el.textContent || '').trim().slice(0, 24), null));
                }
            }
            for (const td of document.querySelectorAll('table td')) {
                if (isVisible(td) && (td.textContent || '').trim() === '—') {
                    results.push(sample(td, 'archive-empty-cell', null));
                    break;
                }
            }
            return results;
        }"""

        def evaluate_sample(route, item):
            bg_rgb = (14, 14, 14)  # #0e0e0e canvas fallback
            for layer in reversed(item["bgStack"]):
                r, g, b, a = _parse_css_rgba(layer["bg"])
                eff_a = a * layer["opacity"]
                if eff_a > 0:
                    bg_rgb = _composite_rgba_over_rgb((r, g, b, eff_a), bg_rgb)
            fr, fg, fb, fa = _parse_css_rgba(item["color"])
            fg_rgb = _composite_rgba_over_rgb((fr, fg, fb, fa * item["opacity"]), bg_rgb)
            ratio = contrast_ratio(fg_rgb, bg_rgb)
            is_large = item["fontSize"] >= 24.0 or (
                item["fontSize"] >= 18.66 and item["fontWeight"] >= 700
            )
            threshold = 3.0 if is_large else 4.5
            self.assertGreaterEqual(
                ratio,
                threshold,
                f"{route} [{item['label']}]: composited contrast {ratio:.2f}:1 < {threshold}:1 "
                f"(fg={fg_rgb}, bg={bg_rgb}, opacity={item['opacity']:.2f}, size={item['fontSize']}px)",
            )

        for route in static_routes + game_routes + hub_routes:
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script("localStorage.setItem('playmaker_cookie_consent', 'granted');")
                page, guard = self._open_guarded_page(ctx)
                page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                page.wait_for_timeout(150)
                samples = page.evaluate(js_probe)
                self.assertGreater(len(samples), 0, f"No contrast probe elements found on {route}")
                for item in samples:
                    evaluate_sample(route, item)
                guard.assert_no_errors(route)
            finally:
                ctx.close()

    def test_feedback_modal_and_anyone_but_icon_non_text_contrast(self):
        """WCAG 2.2 SC 1.4.11: verify #fa-feedback-modal input borders and Anyone But hint icons achieve >= 3:1 contrast."""
        browser, port = self._require_browser()

        def parse_css_rgba(color_str):
            return _parse_css_rgba(color_str)

        def composite(fg_rgba, bg_rgb):
            return _composite_rgba_over_rgb(fg_rgba, bg_rgb)

        def resolve_parent_bg(ancestors):
            parent_rgb = (14, 14, 14)
            for bg_str in reversed(ancestors):
                rgba = parse_css_rgba(bg_str)
                if rgba[3] > 0:
                    parent_rgb = composite(rgba, parent_rgb)
            return parent_rgb

        # 1. Verify Anyone But slot hint icons on both EN and ES pages
        for route in ("/games/anyone_but.html", "/es/games/anyone_but.html"):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 900},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    """
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                        essential: true, analytics: false, timestamp: Date.now()
                    }));
                    const m = window.location.pathname.match(/\\/games\\/([a-zA-Z0-9_-]+?)(?:_d\\d+)?\\.html/);
                    if (m && m[1]) {
                        localStorage.setItem('footy_v2_' + m[1] + '_htp_seen', '1');
                    }
                    """
                )
                page, guard = self._open_guarded_page(ctx)
                page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                page.wait_for_timeout(300)

                hint_buttons = page.evaluate(
                    """() => {
                        const btns = Array.from(document.querySelectorAll('button.fa-icon-action-btn'));
                        return btns.map((btn) => {
                            const icon = btn.querySelector('.material-symbols-outlined') || btn;
                            const style = getComputedStyle(icon);
                            const ancestors = [];
                            let el = btn;
                            while (el) {
                                ancestors.push(getComputedStyle(el).backgroundColor);
                                el = el.parentElement;
                            }
                            return {
                                color: style.color,
                                ancestors,
                            };
                        });
                    }"""
                )
                self.assertGreater(
                    len(hint_buttons),
                    0,
                    f"Expected rendered slot hint buttons on {route}",
                )
                for idx, btn_info in enumerate(hint_buttons):
                    bg_rgb = resolve_parent_bg(btn_info["ancestors"])
                    icon_rgb = composite(parse_css_rgba(btn_info["color"]), bg_rgb)
                    ratio = contrast_ratio(icon_rgb, bg_rgb)
                    self.assertGreaterEqual(
                        ratio,
                        3.0,
                        f"{route}: hint button #{idx} icon {icon_rgb} vs bg {bg_rgb} "
                        f"contrast {ratio:.2f}:1 < 3.0:1",
                    )

                # Verify keyboard focus-visible outline on slot hint button
                focus_info = page.evaluate(
                    """() => {
                        const btn = document.querySelector('button.fa-icon-action-btn');
                        if (!btn) return null;
                        btn.focus({ focusVisible: true });
                        const style = getComputedStyle(btn);
                        return {
                            outlineWidth: style.outlineWidth,
                            outlineStyle: style.outlineStyle,
                            matchesFocusVisible: btn.matches(':focus-visible'),
                        };
                    }"""
                )
                self.assertIsNotNone(focus_info)
                if focus_info["matchesFocusVisible"]:
                    self.assertEqual(focus_info["outlineWidth"], "2px")
                    self.assertEqual(focus_info["outlineStyle"], "solid")

                # 2. On EN page, open #fa-feedback-modal and verify all three .fa-feedback-input borders
                if route == "/games/anyone_but.html":
                    trigger = page.locator("#fa-feedback-trigger, .fa-feedback-trigger").first
                    trigger.click()
                    page.wait_for_timeout(300)
                    page.evaluate("if (document.activeElement) document.activeElement.blur();")
                    page.wait_for_timeout(300)

                    for field_id in (
                        "fa-feedback-category",
                        "fa-feedback-message",
                        "fa-feedback-email",
                    ):
                        field_info = page.evaluate(
                            """(id) => {
                                const el = document.getElementById(id);
                                if (!el) return null;
                                const style = getComputedStyle(el);
                                const ancestors = [];
                                let p = el.parentElement;
                                while (p) {
                                    ancestors.push(getComputedStyle(p).backgroundColor);
                                    p = p.parentElement;
                                }
                                return {
                                    borderColor: style.borderTopColor,
                                    borderWidth: style.borderTopWidth,
                                    backgroundColor: style.backgroundColor,
                                    ancestors,
                                };
                            }""",
                            field_id,
                        )
                        self.assertIsNotNone(
                            field_info, f"#{field_id} not found inside #fa-feedback-modal"
                        )
                        self.assertNotEqual(field_info["borderWidth"], "0px")
                        parent_rgb = resolve_parent_bg(field_info["ancestors"])
                        fill_rgb = composite(
                            parse_css_rgba(field_info["backgroundColor"]), parent_rgb
                        )
                        border_rgb = composite(
                            parse_css_rgba(field_info["borderColor"]), parent_rgb
                        )
                        ratio_vs_parent = contrast_ratio(border_rgb, parent_rgb)
                        ratio_vs_fill = contrast_ratio(border_rgb, fill_rgb)
                        self.assertGreaterEqual(
                            ratio_vs_parent,
                            3.0,
                            f"#{field_id}: resting border {border_rgb} vs parent {parent_rgb} "
                            f"contrast {ratio_vs_parent:.2f}:1 < 3.0:1",
                        )
                        self.assertGreaterEqual(
                            ratio_vs_fill,
                            3.0,
                            f"#{field_id}: resting border {border_rgb} vs fill {fill_rgb} "
                            f"contrast {ratio_vs_fill:.2f}:1 < 3.0:1",
                        )

                        # Verify keyboard focus-visible outline is preserved
                        f_focus = page.evaluate(
                            """(id) => {
                                const el = document.getElementById(id);
                                el.focus({ focusVisible: true });
                                const style = getComputedStyle(el);
                                return {
                                    outlineWidth: style.outlineWidth,
                                    outlineStyle: style.outlineStyle,
                                    matchesFocusVisible: el.matches(':focus-visible'),
                                };
                            }""",
                            field_id,
                        )
                        if f_focus["matchesFocusVisible"]:
                            self.assertEqual(f_focus["outlineWidth"], "2px")
                            self.assertEqual(f_focus["outlineStyle"], "solid")
                guard.assert_no_errors(route)
            finally:
                ctx.close()

    def test_contact_and_feedback_placeholder_static_rules(self):
        """Verify contact pages use .fa-feedback-input and footy-ui CSS defines high-contrast .fa-feedback-input::placeholder."""
        # WCAG 2.2 SC 1.4.11 (>= 3.0:1) & SC 1.4.3 (>= 4.5:1) token math
        input_bg = hex_to_rgb("#0e0e0e")
        resting_border = hex_to_rgb("#8a8a8a")
        placeholder_fg = hex_to_rgb("#a3a3a3")
        self.assertGreaterEqual(contrast_ratio(resting_border, input_bg), 3.0)
        self.assertGreaterEqual(contrast_ratio(placeholder_fg, input_bg), 4.5)

        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "feedback-modal.css"),
            encoding="utf-8",
        ) as f:
            feedback_dev_css = f.read()
        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.min.css"), encoding="utf-8") as f:
            min_css = f.read()
        feedback_chunk_paths = sorted(
            glob.glob(os.path.join(PROJECT_ROOT, "games", "chunks", "feedback-*.js"))
        )
        self.assertTrue(
            feedback_chunk_paths,
            "Expected compiled lazy feedback chunk under games/chunks/feedback-*.js",
        )
        with open(feedback_chunk_paths[0], encoding="utf-8") as f:
            feedback_chunk_js = f.read()

        self.assertRegex(
            feedback_dev_css,
            r"\.fa-feedback-input::placeholder\s*\{[^}]*color:\s*var\(--fa-text-placeholder,\s*#a3a3a3\);[^}]*opacity:\s*1;",
            "src/footy-ui/css/feedback-modal.css missing .fa-feedback-input::placeholder AA contrast rule",
        )
        self.assertRegex(
            min_css,
            r":root\{[^}]*--fa-text-placeholder:#475569\b",
            "games/footy-ui.min.css missing :root --fa-text-placeholder:#475569 token",
        )
        self.assertRegex(
            min_css,
            r":root\[data-theme=dark\]\{[^}]*--fa-text-placeholder:#b0becf\b",
            "games/footy-ui.min.css missing :root[data-theme=dark] --fa-text-placeholder:#b0becf token",
        )
        self.assertRegex(
            feedback_chunk_js,
            r"\.fa-feedback-input::placeholder\{[^}]*color:var\(--fa-text-placeholder(?:,\s*#a3a3a3)?\)[^}]*opacity:1",
            "games/chunks/feedback-*.js missing compiled .fa-feedback-input::placeholder rule",
        )

        for rel_path in ("contact.html", os.path.join("es", "contact.html")):
            with open(os.path.join(PROJECT_ROOT, rel_path), encoding="utf-8") as f:
                html = f.read()

            for tag, field_id, extra_check in (
                ("select", "contact-category", None),
                ("input", "contact-email", None),
                ("textarea", "contact-message", "resize-y"),
            ):
                match = re.search(rf"<{tag}\b[^>]*\bid=\"{field_id}\"[^>]*>", html)
                self.assertIsNotNone(match, f"<{tag} id='{field_id}'> not found in {rel_path}")
                elem_tag = match.group(0)
                class_match = re.search(r'\bclass="([^"]+)"', elem_tag)
                self.assertIsNotNone(class_match, f"#{field_id} missing class attr in {rel_path}")
                classes = class_match.group(1).split()
                self.assertIn(
                    "fa-feedback-input",
                    classes,
                    f"#{field_id} must use .fa-feedback-input in {rel_path}",
                )
                for forbidden in (
                    "border-white/15",
                    "focus:outline-none",
                    "placeholder:text-on-surface-variant/60",
                ):
                    self.assertNotIn(
                        forbidden,
                        classes,
                        f"#{field_id} must not use {forbidden} in {rel_path}",
                    )
                if extra_check == "resize-y":
                    self.assertIn(
                        "resize-y", classes, f"#{field_id} must keep resize-y in {rel_path}"
                    )
                elif extra_check:
                    self.assertIn(
                        extra_check,
                        elem_tag,
                        f"#{field_id} must keep {extra_check} in {rel_path}",
                    )

    def test_contact_bug_report_and_feedback_modal_contrast_and_focus(self):
        """WCAG 2.2 SC 1.4.11, SC 1.4.3 & G195: verify resting borders (>=3:1), placeholders (>=4.5:1), and :focus-visible outlines across contact, report-bug, and #fa-feedback-modal."""
        browser, port = self._require_browser()

        def resolve_parent_bg(ancestors):
            parent_rgb = (14, 14, 14)
            for bg_str in reversed(ancestors):
                rgba = _parse_css_rgba(bg_str)
                if rgba[3] > 0:
                    parent_rgb = _composite_rgba_over_rgb(rgba, parent_rgb)
            return parent_rgb

        def verify_fields(page, label, field_ids):
            page.evaluate("if (document.activeElement) document.activeElement.blur();")
            page.wait_for_timeout(250)

            for field_id in field_ids:
                info = page.evaluate(
                    """(id) => {
                        const el = document.getElementById(id);
                        if (!el) return null;
                        const st = getComputedStyle(el);
                        const ph = el.hasAttribute('placeholder')
                            ? getComputedStyle(el, '::placeholder')
                            : null;
                        const ancestors = [];
                        let p = el.parentElement;
                        while (p) {
                            ancestors.push(getComputedStyle(p).backgroundColor);
                            p = p.parentElement;
                        }
                        return {
                            borderColor: st.borderTopColor,
                            borderWidth: st.borderTopWidth,
                            backgroundColor: st.backgroundColor,
                            ancestors,
                            hasPlaceholder: Boolean(ph),
                            placeholderColor: ph ? ph.color : null,
                            placeholderOpacity: ph ? parseFloat(ph.opacity || '1') : 1.0,
                        };
                    }""",
                    field_id,
                )
                self.assertIsNotNone(info, f"{label}: #{field_id} not found")
                self.assertNotEqual(
                    info["borderWidth"], "0px", f"{label}: #{field_id} has 0px border"
                )

                parent_rgb = resolve_parent_bg(info["ancestors"])
                fill_rgb = _composite_rgba_over_rgb(
                    _parse_css_rgba(info["backgroundColor"]), parent_rgb
                )
                border_rgb = _composite_rgba_over_rgb(
                    _parse_css_rgba(info["borderColor"]), parent_rgb
                )

                ratio_vs_fill = contrast_ratio(border_rgb, fill_rgb)
                ratio_vs_parent = contrast_ratio(border_rgb, parent_rgb)
                self.assertGreaterEqual(
                    ratio_vs_fill,
                    3.0,
                    f"{label} #{field_id}: resting border {border_rgb} vs fill {fill_rgb} "
                    f"contrast {ratio_vs_fill:.2f}:1 < 3.0:1",
                )
                self.assertGreaterEqual(
                    ratio_vs_parent,
                    3.0,
                    f"{label} #{field_id}: resting border {border_rgb} vs parent {parent_rgb} "
                    f"contrast {ratio_vs_parent:.2f}:1 < 3.0:1",
                )

                if info["hasPlaceholder"]:
                    pr, pg, pb, pa = _parse_css_rgba(info["placeholderColor"])
                    ph_rgb = _composite_rgba_over_rgb(
                        (pr, pg, pb, pa * info["placeholderOpacity"]), fill_rgb
                    )
                    ph_ratio = contrast_ratio(ph_rgb, fill_rgb)
                    self.assertGreaterEqual(
                        ph_ratio,
                        4.5,
                        f"{label} #{field_id}::placeholder: {ph_rgb} vs fill {fill_rgb} "
                        f"contrast {ph_ratio:.2f}:1 < 4.5:1",
                    )

                # Verify visible :focus-visible outline (WCAG 2.2 G195 / no F78)
                focus_info = page.evaluate(
                    """(id) => {
                        const el = document.getElementById(id);
                        el.focus({ focusVisible: true });
                        const st = getComputedStyle(el);
                        return {
                            outlineWidth: st.outlineWidth,
                            outlineStyle: st.outlineStyle,
                            outlineColor: st.outlineColor,
                            matchesFocusVisible: el.matches(':focus-visible'),
                        };
                    }""",
                    field_id,
                )
                self.assertTrue(
                    focus_info["matchesFocusVisible"],
                    f"{label} #{field_id}: expected :focus-visible to match",
                )
                self.assertEqual(
                    focus_info["outlineWidth"],
                    "2px",
                    f"{label} #{field_id}: expected 2px :focus-visible outline",
                )
                self.assertEqual(
                    focus_info["outlineStyle"],
                    "solid",
                    f"{label} #{field_id}: expected solid :focus-visible outline",
                )
                outline_rgb = _composite_rgba_over_rgb(
                    _parse_css_rgba(focus_info["outlineColor"]), parent_rgb
                )
                outline_ratio = contrast_ratio(outline_rgb, parent_rgb)
                self.assertGreaterEqual(
                    outline_ratio,
                    3.0,
                    f"{label} #{field_id}: focus-visible outline {outline_rgb} vs parent "
                    f"{parent_rgb} contrast {outline_ratio:.2f}:1 < 3.0:1",
                )

        routes_and_fields = (
            (
                "/contact.html",
                ("contact-category", "contact-email", "contact-message"),
            ),
            (
                "/es/contact.html",
                ("contact-category", "contact-email", "contact-message"),
            ),
            (
                "/report-bug.html",
                (
                    "rb-game",
                    "rb-puzzle",
                    "rb-category",
                    "rb-guess",
                    "rb-message",
                    "rb-email",
                ),
            ),
            (
                "/es/report-bug.html",
                (
                    "rb-game",
                    "rb-puzzle",
                    "rb-category",
                    "rb-guess",
                    "rb-message",
                    "rb-email",
                ),
            ),
        )

        for route, field_ids in routes_and_fields:
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script("localStorage.setItem('playmaker_cookie_consent', 'granted');")
                page, guard = self._open_guarded_page(ctx)
                page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                verify_fields(page, route, field_ids)

                if route == "/contact.html":
                    page.locator("#fa-feedback-trigger, .fa-feedback-trigger").first.click()
                    page.wait_for_timeout(300)
                    verify_fields(
                        page,
                        "#fa-feedback-modal",
                        (
                            "fa-feedback-category",
                            "fa-feedback-message",
                            "fa-feedback-email",
                        ),
                    )
                guard.assert_no_errors(route)
            finally:
                ctx.close()

    def test_teammates_portrait_fallback_contrast(self):
        """WCAG 2.2 SC 1.4.3: verify #teammate-img-fallback label omits opacity-70 and meets >= 4.5:1 contrast."""
        # Contrast math: #a3a3a3 (text-on-surface-variant) at full opacity
        fg_muted = hex_to_rgb("#a3a3a3")
        surface_container = hex_to_rgb("#201f1f")
        # .portrait-frame radial-gradient peak: rgba(56, 189, 248, 0.16) over #201f1f -> rgb(36, 56, 66)
        gradient_peak = composite_rgba("#38bdf8", 0.16, "#201f1f")
        self.assertEqual(gradient_peak, (36, 56, 66))

        self.assertGreaterEqual(contrast_ratio(fg_muted, surface_container), 4.5)
        self.assertGreaterEqual(contrast_ratio(fg_muted, gradient_peak), 4.5)

        compiled_en = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "teammates*.html")))
        compiled_es = sorted(
            glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "teammates*.html"))
        )
        self.assertGreaterEqual(
            len(compiled_en), 1, f"Expected compiled EN Teammates daily shell, got {compiled_en}"
        )
        self.assertGreaterEqual(
            len(compiled_es), 1, f"Expected compiled ES Teammates daily shell, got {compiled_es}"
        )

        fallback_block_re = re.compile(
            r'<div\s+id="teammate-img-fallback"[^>]*class="([^"]+)"[^>]*>([\s\S]*?)</div>'
        )
        label_span_re = re.compile(
            r'<span\s+class="([^"]+)">\s*(Portrait Unavailable|Retrato No Disponible|\{\{t\.tpl_portrait_unavailable\}\})\s*</span>'
        )

        paths = [
            os.path.join(PROJECT_ROOT, "templates", "teammates_template.html"),
            *compiled_en,
            *compiled_es,
        ]
        for path in paths:
            rel = os.path.relpath(path, PROJECT_ROOT)
            with open(path, encoding="utf-8") as f:
                content = f.read()

            block_match = fallback_block_re.search(content)
            self.assertIsNotNone(block_match, f"#teammate-img-fallback not found in {rel}")
            container_classes = block_match.group(1).split()
            self.assertIn(
                "text-on-surface-variant",
                container_classes,
                f"#teammate-img-fallback must keep text-on-surface-variant in {rel}",
            )

            label_match = label_span_re.search(block_match.group(2))
            self.assertIsNotNone(label_match, f"Portrait fallback label span not found in {rel}")
            span_classes = label_match.group(1).split()
            self.assertNotIn(
                "opacity-70",
                span_classes,
                f"Low-contrast opacity-70 found on #teammate-img-fallback label in {rel}",
            )
            if rel == os.path.join("templates", "teammates_template.html"):
                self.assertEqual(
                    label_match.group(2),
                    "{{t.tpl_portrait_unavailable}}",
                    f"Expected i18n template placeholder in {rel}",
                )
            elif rel.startswith(os.path.join("es", "games")):
                self.assertEqual(
                    label_match.group(2),
                    "Retrato No Disponible",
                    f"Expected Spanish fallback label in {rel}",
                )
            else:
                self.assertEqual(
                    label_match.group(2),
                    "Portrait Unavailable",
                    f"Expected English fallback label in {rel}",
                )

    def test_teammates_portrait_fallback_playwright_contrast(self):
        """WCAG 2.2 SC 1.4.3: verify live #teammate-img-fallback label renders at full opacity (>= 4.5:1) on EN and ES pages."""
        browser, port = self._require_browser()

        for route, expected_text in (
            ("/games/teammates.html", "Portrait Unavailable"),
            ("/es/games/teammates.html", "Retrato No Disponible"),
        ):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script("localStorage.setItem('playmaker_cookie_consent', 'granted');")
                page, guard = self._open_guarded_page(ctx)
                page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                page.evaluate(
                    """() => {
                        const img = document.getElementById('teammate-img');
                        const fb = document.getElementById('teammate-img-fallback');
                        if (img) img.classList.add('hidden');
                        if (fb) fb.classList.remove('hidden');
                    }"""
                )
                info = page.evaluate(
                    """() => {
                        const span = document.querySelector('#teammate-img-fallback span:not([aria-hidden="true"])');
                        if (!span) return null;
                        const st = getComputedStyle(span);
                        let op = 1.0;
                        let cur = span;
                        while (cur && cur.nodeType === 1) {
                            op *= parseFloat(getComputedStyle(cur).opacity || '1');
                            cur = cur.parentElement;
                        }
                        return {
                            text: (span.textContent || '').trim(),
                            color: st.color,
                            opacity: op,
                        };
                    }"""
                )
                self.assertIsNotNone(info, f"Fallback label span not found on {route}")
                self.assertEqual(info["text"], expected_text)
                self.assertAlmostEqual(
                    info["opacity"],
                    1.0,
                    places=2,
                    msg=f"{route}: expected full opacity on fallback label, got {info['opacity']}",
                )
                fr, fg, fb, fa = _parse_css_rgba(info["color"])
                for bg_label, bg_rgb in (
                    ("#f1f5f9", (241, 245, 249)),
                    (".portrait-frame light peak rgb(226,232,240)", (226, 232, 240)),
                ):
                    fg_rgb = _composite_rgba_over_rgb((fr, fg, fb, fa * info["opacity"]), bg_rgb)
                    ratio = contrast_ratio(fg_rgb, bg_rgb)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"{route}: fallback label {fg_rgb} vs {bg_label} contrast {ratio:.2f}:1 < 4.5:1",
                    )
                guard.assert_no_errors(route)
            finally:
                ctx.close()

    def test_more_or_less_template_compiled_and_registry_accessibility(self):
        """Verify More or Less uses #fb7185 engine accent with #fda4af (253, 164, 175) dark inline RGB default, aria-hidden #lives-container, and focusable #modal-breakdown-list."""
        paths = [
            os.path.join(PROJECT_ROOT, "templates", "more_or_less_template.html"),
            os.path.join(PROJECT_ROOT, "games", "more_or_less.html"),
            os.path.join(PROJECT_ROOT, "es", "games", "more_or_less.html"),
        ]

        with open(
            os.path.join(PROJECT_ROOT, "src", "engines", "more_or_less.js"),
            encoding="utf-8",
        ) as f:
            mol_engine = f.read()
        self.assertIn("#fb7185", mol_engine, "Expected #fb7185 in src/engines/more_or_less.js")
        self.assertNotIn(
            "#f43f5e", mol_engine, "Legacy #f43f5e found in src/engines/more_or_less.js"
        )

        for path in paths:
            rel = os.path.relpath(path, PROJECT_ROOT)
            with open(path, encoding="utf-8") as f:
                content = f.read()

            self.assertNotIn("#f43f5e", content, f"Legacy #f43f5e found in {rel}")
            self.assertNotIn("244, 63, 94", content, f"Legacy RGB 244, 63, 94 found in {rel}")
            self.assertIn("253, 164, 175", content, f"Expected RGB 253, 164, 175 in {rel}")
            self.assertIn("engines/more_or_less.min.js?v=", content, f"Missing engine ref in {rel}")

            lives_match = re.search(r'<div[^>]*id="lives-container"[^>]*>', content)
            self.assertIsNotNone(lives_match, f"#lives-container missing in {rel}")
            lives_tag = lives_match.group(0)
            self.assertIn(
                'aria-hidden="true"', lives_tag, f"#lives-container must be aria-hidden in {rel}"
            )
            self.assertNotIn(
                "aria-label=", lives_tag, f"Prohibited aria-label on #lives-container in {rel}"
            )

            breakdown_match = re.search(r'<div[^>]*id="modal-breakdown-list"[^>]*>', content)
            self.assertIsNotNone(breakdown_match, f"#modal-breakdown-list missing in {rel}")
            breakdown_tag = breakdown_match.group(0)
            self.assertIn(
                'tabindex="0"',
                breakdown_tag,
                f"#modal-breakdown-list missing tabindex='0' in {rel}",
            )
            self.assertIn(
                'role="region"',
                breakdown_tag,
                f"#modal-breakdown-list missing role='region' in {rel}",
            )
            self.assertIn(
                'aria-labelledby="modal-breakdown-heading"',
                breakdown_tag,
                f"#modal-breakdown-list missing aria-labelledby in {rel}",
            )

        # Registry & guide metadata sync
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        mol = next(g for g in games if g["id"] == "more_or_less")
        self.assertEqual(mol["accentHex"].lower(), "#fb7185")

        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.js"), encoding="utf-8") as f:
            ui_js = f.read()
        self.assertRegex(ui_js, r"id:\s*'more_or_less'[\s\S]*?color:\s*'#fb7185'")

        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "js", "registry.js"),
            encoding="utf-8",
        ) as f:
            reg_js = f.read()
        self.assertRegex(reg_js, r"id:\s*'more_or_less'[\s\S]*?color:\s*'#fb7185'")

        with open(os.path.join(PROJECT_ROOT, "games", "footy-lobby.js"), encoding="utf-8") as f:
            lobby_js = f.read()
        self.assertRegex(lobby_js, r"id:\s*'more_or_less'[\s\S]*?accentHex:\s*'#fb7185'")

    def test_axe_core_more_or_less_accessibility(self):
        """Run axe-core on EN & ES More or Less in default dark, high-contrast dark, and Game Over modal states, plus verify round focus restoration."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        axe_rules = ["color-contrast", "aria-prohibited-attr", "scrollable-region-focusable"]

        for route in ("/games/more_or_less.html", "/es/games/more_or_less.html"):
            for contrast_mode in ("default", "high"):
                ctx = self._new_context(
                    browser,
                    viewport={"width": 1280, "height": 900},
                    service_workers="block",
                    reduced_motion="reduce",
                )
                try:
                    ctx.add_init_script(
                        f"""
                        localStorage.setItem('playmaker_cookie_consent', 'granted');
                        localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');
                        localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{
                            theme: 'dark', contrast: '{contrast_mode}'
                        }}));
                        """
                    )
                    page, guard = self._open_guarded_page(ctx)
                    page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                    page.wait_for_timeout(200)
                    page.add_script_tag(path=axe_path)
                    violations = page.evaluate(
                        """async (rules) => {
                            const res = await axe.run(document, {
                                runOnly: { type: 'rule', values: rules }
                            });
                            return res.violations;
                        }""",
                        axe_rules,
                    )
                    self.assertEqual(
                        len(violations),
                        0,
                        f"axe-core violations on {route} (contrast={contrast_mode}): "
                        f"{json.dumps(violations, indent=2)}",
                    )

                    # In default dark mode, also verify keyboard focus restoration and Game Over modal
                    if contrast_mode == "default":
                        initial_anchor = page.locator("#anchor-name").text_content()
                        page.locator("#btn-more").focus()
                        page.keyboard.press("Enter")
                        page.wait_for_function(
                            """(prevAnchor) => {
                                const btn = document.getElementById('btn-more');
                                const anchor = document.getElementById('anchor-name');
                                return Boolean(
                                    btn && !btn.disabled && anchor && anchor.textContent !== prevAnchor
                                );
                            }""",
                            arg=initial_anchor,
                            timeout=5000,
                        )
                        active_id = page.evaluate(
                            "() => document.activeElement && document.activeElement.id"
                        )
                        self.assertEqual(
                            active_id,
                            "btn-more",
                            f"{route}: expected focus restored to #btn-more after round 1 reveal",
                        )

                        for _ in range(15):
                            modal_hidden = page.evaluate(
                                "() => document.getElementById('result-modal')?.classList.contains('hidden')"
                            )
                            if not modal_hidden:
                                break
                            btn = page.locator("#btn-more")
                            if btn.is_enabled():
                                prev_anchor = page.locator("#anchor-name").text_content()
                                btn.click()
                                page.wait_for_function(
                                    """(prevAnchor) => {
                                        const modal = document.getElementById('result-modal');
                                        if (modal && !modal.classList.contains('hidden')) return true;
                                        const b = document.getElementById('btn-more');
                                        const a = document.getElementById('anchor-name');
                                        return Boolean(
                                            b && !b.disabled && a && a.textContent !== prevAnchor
                                        );
                                    }""",
                                    arg=prev_anchor,
                                    timeout=5000,
                                )
                            else:
                                page.wait_for_timeout(150)

                        page.wait_for_timeout(250)
                        modal_violations = page.evaluate(
                            """async (rules) => {
                                const res = await axe.run(document, {
                                    runOnly: { type: 'rule', values: rules }
                                });
                                return res.violations;
                            }""",
                            axe_rules,
                        )
                        self.assertEqual(
                            len(modal_violations),
                            0,
                            f"axe-core Game Over modal violations on {route}: "
                            f"{json.dumps(modal_violations, indent=2)}",
                        )
                    guard.assert_no_errors(f"{route} (contrast={contrast_mode})")
                finally:
                    ctx.close()

    def test_onboarding_active_badge_css_rule_and_contrast_tokens(self):
        """WCAG 2.2 SC 1.4.3: .htp-v.htp-c-a restores --fa-text-strong and prevents duplicate translucent compositing."""
        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "onboarding.css"),
            encoding="utf-8",
        ) as fh:
            css = fh.read()
        match = re.search(r"\.htp-v\.htp-c-a\s*\{([^}]*)\}", css)
        self.assertIsNotNone(
            match,
            "src/footy-ui/css/onboarding.css: missing .htp-v.htp-c-a compound selector rule",
        )
        body = match.group(1)
        self.assertIn(
            "color: var(--fa-text-strong)",
            body,
            "src/footy-ui/css/onboarding.css: .htp-v.htp-c-a must set color: var(--fa-text-strong)",
        )
        self.assertIn(
            "background: transparent",
            body,
            "src/footy-ui/css/onboarding.css: .htp-v.htp-c-a must set background: transparent to avoid double-compositing",
        )
        onboarding_chunks = sorted(
            glob.glob(os.path.join(PROJECT_ROOT, "games", "chunks", "onboarding-*.js"))
        )
        self.assertTrue(
            onboarding_chunks,
            "Expected compiled lazy onboarding chunk under games/chunks/onboarding-*.js",
        )
        with open(onboarding_chunks[0], encoding="utf-8") as fh:
            onboarding_chunk_js = fh.read()
        self.assertIn(
            ".htp-v.htp-c-a{",
            onboarding_chunk_js,
            "games/chunks/onboarding-*.js missing compiled .htp-v.htp-c-a rule",
        )

        # Verify expected single-composite contrast ratios in dark/HC-dark and light/HC-light modes
        dark_tile_bg = composite_rgba("#ffffff", 0.1, "#0c0d10")
        self.assertGreaterEqual(
            contrast_ratio(hex_to_rgb("#ffffff"), dark_tile_bg),
            15.0,
            "Dark / HC-dark .htp-v.htp-c-a contrast must exceed 15:1",
        )
        light_tile_bg = composite_rgba("#0f172a", 0.09, "#f1f5f9")
        self.assertGreaterEqual(
            contrast_ratio(hex_to_rgb("#0f172a"), light_tile_bg),
            13.0,
            "Light / HC-light .htp-v.htp-c-a contrast must exceed 13:1",
        )

    def test_modal_streak_freeze_pill_contrast(self):
        """WCAG 2.2 SC 1.4.3 (G18): .fa-modal-streak-pill.is-freeze meets >= 4.5:1 contrast in Light, Light High-Contrast, and Dark modes."""
        modals_path = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "modals.css")
        with open(modals_path, encoding="utf-8") as fh:
            modals_css = fh.read()

        light_match = re.search(r"(?m)^\.fa-modal-streak-pill\.is-freeze\s*\{([^}]*)\}", modals_css)
        self.assertIsNotNone(
            light_match,
            "src/footy-ui/css/modals.css: missing Light-default .fa-modal-streak-pill.is-freeze rule",
        )
        dark_match = re.search(
            r":root\[data-theme=['\"]dark['\"]\]\s+\.fa-modal-streak-pill\.is-freeze\s*\{([^}]*)\}",
            modals_css,
        )
        self.assertIsNotNone(
            dark_match,
            "src/footy-ui/css/modals.css: missing :root[data-theme='dark'] .fa-modal-streak-pill.is-freeze rule",
        )

        def parse_rule_colors(body, label):
            color_m = re.search(r"color\s*:\s*(#[0-9a-fA-F]{6})\b", body)
            bg_m = re.search(r"background(?:-color)?\s*:\s*(rgba?\([^)]+\))", body)
            self.assertIsNotNone(color_m, f"{label}: missing hex color declaration")
            self.assertIsNotNone(bg_m, f"{label}: missing rgb/rgba background declaration")
            return hex_to_rgb(color_m.group(1)), _parse_css_rgba(bg_m.group(1))

        light_fg, light_bg_rgba = parse_rule_colors(
            light_match.group(1), "Light .fa-modal-streak-pill.is-freeze"
        )
        dark_fg, dark_bg_rgba = parse_rule_colors(
            dark_match.group(1), "Dark .fa-modal-streak-pill.is-freeze"
        )

        # Light & Light High-Contrast: over #ffffff and over --fa-surface-subtle-bg (rgba(15, 23, 42, 0.04) on #ffffff)
        light_white = hex_to_rgb("#ffffff")
        light_subtle = _composite_rgba_over_rgb((15, 23, 42, 0.04), light_white)
        light_over_white = _composite_rgba_over_rgb(light_bg_rgba, light_white)
        light_over_subtle = _composite_rgba_over_rgb(light_bg_rgba, light_subtle)
        self.assertGreaterEqual(
            contrast_ratio(light_fg, light_over_white),
            4.5,
            f"Light .fa-modal-streak-pill.is-freeze over #ffffff must be >= 4.5:1 (got {contrast_ratio(light_fg, light_over_white):.2f}:1)",
        )
        self.assertGreaterEqual(
            contrast_ratio(light_fg, light_over_subtle),
            4.5,
            f"Light .fa-modal-streak-pill.is-freeze over --fa-surface-subtle-bg must be >= 4.5:1 (got {contrast_ratio(light_fg, light_over_subtle):.2f}:1)",
        )

        # Dark & Dark High-Contrast: over #0f172a and over #1e293b + --fa-surface-subtle-bg (rgba(148, 163, 184, 0.08))
        dark_slate = hex_to_rgb("#0f172a")
        dark_surface = hex_to_rgb("#1e293b")
        dark_subtle = _composite_rgba_over_rgb((148, 163, 184, 0.08), dark_surface)
        dark_over_slate = _composite_rgba_over_rgb(dark_bg_rgba, dark_slate)
        dark_over_subtle = _composite_rgba_over_rgb(dark_bg_rgba, dark_subtle)
        self.assertGreaterEqual(
            contrast_ratio(dark_fg, dark_over_slate),
            4.5,
            f"Dark .fa-modal-streak-pill.is-freeze over #0f172a must be >= 4.5:1 (got {contrast_ratio(dark_fg, dark_over_slate):.2f}:1)",
        )
        self.assertGreaterEqual(
            contrast_ratio(dark_fg, dark_over_subtle),
            4.5,
            f"Dark .fa-modal-streak-pill.is-freeze over --fa-surface-subtle-bg must be >= 4.5:1 (got {contrast_ratio(dark_fg, dark_over_subtle):.2f}:1)",
        )

        # Verify compiled modal CSS chunk(s) stay in sync with src/footy-ui/css/modals.css
        shared_chunks = sorted(
            glob.glob(os.path.join(PROJECT_ROOT, "games", "chunks", "chunk-*.js"))
        )
        self.assertTrue(shared_chunks, "Expected compiled chunk(s) under games/chunks/chunk-*.js")
        chunk_parts = []
        for p in shared_chunks:
            with open(p, encoding="utf-8") as fh:
                chunk_parts.append(fh.read())
        compiled_chunks_js = "\n".join(chunk_parts)
        self.assertIn(
            ".fa-modal-streak-pill.is-freeze{",
            compiled_chunks_js,
            "Compiled modal chunk missing .fa-modal-streak-pill.is-freeze rule",
        )
        self.assertIn(
            ":root[data-theme=dark] .fa-modal-streak-pill.is-freeze{",
            compiled_chunks_js,
            "Compiled modal chunk missing :root[data-theme=dark] .fa-modal-streak-pill.is-freeze rule",
        )
        self.assertIn(
            "color:#0369a1",
            compiled_chunks_js,
            "Compiled modal chunk missing Light #0369a1 freeze pill color",
        )

    def test_onboarding_active_badge_playwright_axe_core_all_modes(self):
        """WCAG 2.2 SC 1.4.3: passport_fc and linem_up onboarding active badges compute --fa-text-strong with zero axe color-contrast violations across all four theme modes."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        modes = (
            ("dark", "default", (255, 255, 255), (12, 13, 16)),
            ("dark", "high", (255, 255, 255), (12, 13, 16)),
            ("light", "default", (15, 23, 42), (241, 245, 249)),
            ("light", "high", (15, 23, 42), (241, 245, 249)),
        )
        routes = ("/games/passport_fc.html", "/games/linem_up.html")

        for route in routes:
            for theme, contrast, expected_text_rgb, htp_surface_rgb in modes:
                prefs = json.dumps({"theme": theme, "contrast": contrast})
                ctx = self._new_context(
                    browser,
                    viewport={"width": 1280, "height": 800},
                    service_workers="block",
                )
                try:
                    ctx.add_init_script(
                        f"""
                        localStorage.setItem('playmaker_cookie_consent', 'granted');
                        localStorage.setItem('footy_v2_display_prefs', {json.dumps(prefs)});
                        """
                    )
                    page, guard = self._open_guarded_page(ctx)
                    page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                    page.locator("#how-to-play-btn").click()
                    page.wait_for_selector(".htp-v.htp-c-a", state="visible", timeout=10000)

                    badge_state = page.evaluate(
                        """() => {
                            const badge = document.querySelector('.htp-v.htp-c-a');
                            const tile = badge?.closest('.htp-c.htp-c-a');
                            const bs = getComputedStyle(badge);
                            const ts = getComputedStyle(tile);
                            const rootCs = getComputedStyle(document.documentElement);
                            return {
                                color: bs.color,
                                bg: bs.backgroundColor,
                                borderStyle: bs.borderTopStyle,
                                tileBg: ts.backgroundColor,
                                textStrongVar: rootCs.getPropertyValue('--fa-text-strong').trim(),
                            };
                        }"""
                    )

                    fg_rgba = _parse_css_rgba(badge_state["color"])
                    self.assertEqual(
                        tuple(round(c) for c in fg_rgba[:3]),
                        expected_text_rgb,
                        f"{route} ({theme}/{contrast}): .htp-v.htp-c-a must compute --fa-text-strong ({expected_text_rgb}), got {badge_state['color']}",
                    )
                    badge_bg_rgba = _parse_css_rgba(badge_state["bg"])
                    self.assertEqual(
                        badge_bg_rgba[3],
                        0.0,
                        f"{route} ({theme}/{contrast}): .htp-v.htp-c-a background must be transparent, got {badge_state['bg']}",
                    )
                    self.assertEqual(
                        badge_state["borderStyle"],
                        "dashed",
                        f"{route} ({theme}/{contrast}): .htp-v.htp-c-a must preserve dashed accent border",
                    )

                    eff_bg = _composite_rgba_over_rgb(
                        _parse_css_rgba(badge_state["tileBg"]), htp_surface_rgb
                    )
                    ratio = contrast_ratio(fg_rgba[:3], eff_bg)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"{route} ({theme}/{contrast}): .htp-v.htp-c-a contrast {ratio:.2f}:1 < 4.5:1",
                    )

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
                        violations,
                        [],
                        f"{route} ({theme}/{contrast}): axe-core color-contrast violations: {json.dumps(violations, indent=2)}",
                    )
                    guard.assert_no_errors(f"{route} ({theme}/{contrast})")
                finally:
                    ctx.close()

    def test_offline_pages_contrast_and_lang_attributes(self):
        """WCAG 2.2 SC 1.4.3 & SC 3.1.2: verify offline.html, es/offline.html, and pt/offline.html tokens, per-link lang attrs, and >= 4.5:1 contrast across all 4 theme/contrast modes."""
        offline_specs = (
            (
                "offline.html",
                "/offline.html",
                "en",
                (
                    ("es", "/es/offline.html", "/es/", "Español"),
                    ("pt-BR", "/pt/offline.html", "/pt/", "Português"),
                ),
            ),
            (
                os.path.join("es", "offline.html"),
                "/es/offline.html",
                "es",
                (
                    ("en", "/offline.html", "/", "English"),
                    ("pt-BR", "/pt/offline.html", "/pt/", "Português"),
                ),
            ),
            (
                os.path.join("pt", "offline.html"),
                "/pt/offline.html",
                "pt-BR",
                (
                    ("en", "/offline.html", "/", "English"),
                    ("es", "/es/offline.html", "/es/", "Español"),
                ),
            ),
        )

        # 1. Static token & cross-language markup assertions
        for rel_path, _route, page_lang, siblings in offline_specs:
            with open(os.path.join(PROJECT_ROOT, rel_path), encoding="utf-8") as f:
                html = f.read()

            self.assertIn(f'<html lang="{page_lang}">', html)
            self.assertIn(
                "--footer-muted: #475569;",
                html,
                f"{rel_path} must use #475569 footer-muted in light mode",
            )
            self.assertNotIn(
                "--footer-muted: #64748b;",
                html,
                f"{rel_path} must not use legacy #64748b footer-muted",
            )

            hc_light_match = re.search(r':root\[data-contrast="high"\]\s*\{([^}]+)\}', html)
            self.assertIsNotNone(
                hc_light_match, f"{rel_path} missing light high-contrast token block"
            )
            hc_block = hc_light_match.group(1)
            for expected_decl in (
                "--accent: #9a3412;",
                "--accent-dark: #ffffff;",
                "--accent-soft: rgba(154, 52, 18, 0.1);",
                "--accent-soft-hover: rgba(154, 52, 18, 0.18);",
                "--accent-border: rgba(154, 52, 18, 0.45);",
                "--accent-shadow: rgba(154, 52, 18, 0.22);",
                "--bg-glow: rgba(154, 52, 18, 0.08);",
            ):
                self.assertIn(expected_decl, hc_block, f"{rel_path} missing {expected_decl}")
            self.assertNotIn("#c2410c", hc_block, f"{rel_path} must not use legacy #c2410c accent")
            self.assertNotIn(
                "194, 65, 12", hc_block, f"{rel_path} must not use legacy 194, 65, 12 rgba"
            )

            for other_lang, other_offline_href, other_home_href, other_label in siblings:
                self.assertIn(
                    f'<a href="{other_offline_href}" lang="{other_lang}">',
                    html,
                    f"{rel_path} .lang-row link to {other_offline_href} must declare lang={other_lang!r}",
                )
                self.assertIn(
                    f'<a href="{other_home_href}" lang="{other_lang}">{other_label}</a>',
                    html,
                    f"{rel_path} footer language link must declare lang={other_lang!r}",
                )

        # 2. Live browser contrast audit across all 4 theme/contrast modes
        browser, port = self._require_browser()
        axe_candidates = [
            os.environ.get("AXE_CORE_PATH", ""),
            os.path.join(PROJECT_ROOT, "node_modules", "axe-core", "axe.min.js"),
            "/tmp/axe_pkg/node_modules/axe-core/axe.min.js",
        ]
        axe_path = next((p for p in axe_candidates if p and os.path.exists(p)), None)

        modes = (
            ("dark", "default", (8, 11, 18)),
            ("dark", "high", (8, 11, 18)),
            ("light", "default", (246, 247, 249)),
            ("light", "high", (246, 247, 249)),
        )
        selectors = [
            ".brand",
            ".header-link",
            ".badge",
            "h1",
            ".card p",
            ".btn-primary",
            ".lang-row",
            ".lang-row a",
            "footer",
            "footer a",
        ]

        def resolve_bg(bg_stack, canvas_rgb):
            rgb = canvas_rgb
            for bg_str in reversed(bg_stack):
                rgba = _parse_css_rgba(bg_str)
                if rgba[3] > 0:
                    rgb = _composite_rgba_over_rgb(rgba, rgb)
            return rgb

        for theme, contrast, canvas_rgb in modes:
            prefs_json = json.dumps({"theme": theme, "contrast": contrast})
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    f"localStorage.setItem('footy_v2_display_prefs', {json.dumps(prefs_json)});"
                )
                page, guard = self._open_guarded_page(ctx)
                for _rel_path, route, _page_lang, siblings in offline_specs:
                    page.goto(f"http://127.0.0.1:{port}{route}", wait_until="load")

                    attrs = page.evaluate(
                        """({ siblings }) => ({
                            theme: document.documentElement.getAttribute('data-theme'),
                            contrast: document.documentElement.getAttribute('data-contrast'),
                            langRowLangs: siblings.map(([, offlineHref]) =>
                                document.querySelector(`.lang-row a[href="${offlineHref}"]`)?.getAttribute('lang')
                            ),
                            footerOtherLangs: siblings.map(([, , homeHref]) =>
                                document.querySelector(`footer a[href="${homeHref}"]`)?.getAttribute('lang')
                            ),
                        })""",
                        {"siblings": [list(s) for s in siblings]},
                    )
                    expected_langs = [s[0] for s in siblings]
                    self.assertEqual(attrs["theme"], theme)
                    self.assertEqual(attrs["contrast"], contrast)
                    self.assertEqual(attrs["langRowLangs"], expected_langs)
                    self.assertEqual(attrs["footerOtherLangs"], expected_langs)

                    # Measure resting contrast for all key text elements
                    metrics = page.evaluate(
                        """(sels) => {
                            const out = [];
                            for (const sel of sels) {
                                for (const el of document.querySelectorAll(sel)) {
                                    const s = getComputedStyle(el);
                                    if (s.display === 'none' || s.visibility === 'hidden') continue;
                                    const stack = [s.backgroundColor];
                                    let cur = el.parentElement;
                                    while (cur) {
                                        stack.push(getComputedStyle(cur).backgroundColor);
                                        cur = cur.parentElement;
                                    }
                                    out.push({ sel, fg: s.color, stack });
                                }
                            }
                            return out;
                        }""",
                        selectors,
                    )
                    for item in metrics:
                        bg_rgb = resolve_bg(item["stack"], canvas_rgb)
                        fg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(item["fg"]), bg_rgb)
                        ratio = contrast_ratio(fg_rgb, bg_rgb)
                        self.assertGreaterEqual(
                            ratio,
                            4.5,
                            f"{route} ({theme}/{contrast}) {item['sel']}: {fg_rgb} on {bg_rgb} = {ratio:.2f}:1 < 4.5:1",
                        )

                    # Measure .header-link hover contrast
                    page.hover(".header-link")
                    hover_metric = page.evaluate(
                        """() => {
                            const el = document.querySelector('.header-link');
                            const s = getComputedStyle(el);
                            const stack = [s.backgroundColor];
                            let cur = el.parentElement;
                            while (cur) {
                                stack.push(getComputedStyle(cur).backgroundColor);
                                cur = cur.parentElement;
                            }
                            return { fg: s.color, stack };
                        }"""
                    )
                    hover_bg = resolve_bg(hover_metric["stack"], canvas_rgb)
                    hover_fg = _composite_rgba_over_rgb(
                        _parse_css_rgba(hover_metric["fg"]), hover_bg
                    )
                    hover_ratio = contrast_ratio(hover_fg, hover_bg)
                    self.assertGreaterEqual(
                        hover_ratio,
                        4.5,
                        f"{route} ({theme}/{contrast}) .header-link:hover: {hover_fg} on {hover_bg} = {hover_ratio:.2f}:1 < 4.5:1",
                    )

                    if axe_path:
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
                            f"{route} ({theme}/{contrast}) axe color-contrast violations: {json.dumps(violations, indent=2)}",
                        )
                    guard.assert_no_errors(f"{route} ({theme}/{contrast})")
                    guard.clear()
            finally:
                ctx.close()


class TestContrastAccessibilityThemesAndOverlays(_ContrastAccessibilityMixin, unittest.TestCase):
    def test_shared_css_modules_use_semantic_theme_tokens(self):
        """Guard against re-introducing bare dark-only hex pairs in shared CSS component modules."""
        css_dir = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css")
        bare_dark_only_re = re.compile(
            r"(?:^|[;\s{])(?:background(?:-color)?\s*:\s*#(?:131313|1c1b1b|0e0e0e|0c0d10|14161b)\b"
            r"|color\s*:\s*#(?:e5e2e1|efffe3)\b)",
            re.IGNORECASE,
        )
        exempt_files = {"tokens-and-base.css", "index.css"}
        offenders = []
        for path in sorted(glob.glob(os.path.join(css_dir, "*.css"))):
            fname = os.path.basename(path)
            if fname in exempt_files:
                continue
            with open(path, encoding="utf-8") as f:
                for lineno, line in enumerate(f, start=1):
                    if "var(" in line:
                        continue
                    if bare_dark_only_re.search(line):
                        offenders.append(f"{fname}:{lineno}: {line.strip()}")
        self.assertEqual(
            offenders,
            [],
            "Found bare dark-only hex declarations outside var() fallbacks in shared CSS modules:\n"
            + "\n".join(offenders),
        )

    def test_light_mode_computed_contrast_across_shared_and_game_surfaces(self):
        """Verify >= 4.5:1 computed contrast in Light Mode and Light + High Contrast Mode across key surfaces."""
        browser, port = self._require_browser()

        for contrast_mode in ("default", "high"):
            ctx = self._new_context(
                browser,
                viewport={"width": 390, "height": 844},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                    "localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({essential:true,analytics:false,timestamp:Date.now()}));"
                    f"localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme:'light',contrast:'{contrast_mode}'}}));"
                    "const _m = window.location.pathname.match(/\\/games\\/([a-zA-Z0-9_-]+?)(?:_d\\d+)?\\.html/);"
                    "if (_m && _m[1]) { localStorage.setItem('footy_v2_' + _m[1] + '_htp_seen', '1'); }"
                )
                page, guard = self._open_guarded_page(ctx)

                def _assert_theme_active():
                    attrs = page.evaluate(
                        "() => ({ theme: document.documentElement.getAttribute('data-theme'), contrast: document.documentElement.getAttribute('data-contrast') })"
                    )
                    self.assertEqual(attrs["theme"], "light")
                    self.assertEqual(attrs["contrast"], contrast_mode)

                def _measure_contrast(selector, min_ratio=4.5, label=None):
                    data = page.evaluate(
                        """(sel) => {
                            const el = document.querySelector(sel);
                            if (!el) return null;
                            const st = getComputedStyle(el);
                            // Walk up ancestors to composite effective opaque background
                            const bgs = [];
                            let cur = el;
                            while (cur && cur.nodeType === 1) {
                                const bg = getComputedStyle(cur).backgroundColor;
                                if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
                                    bgs.push(bg);
                                }
                                cur = cur.parentElement;
                            }
                            return { color: st.color, bgs };
                        }""",
                        selector,
                    )
                    self.assertIsNotNone(
                        data, f"[{contrast_mode}] Missing element for selector: {selector}"
                    )
                    bg_rgb = (246, 247, 249)
                    for bg_str in reversed(data["bgs"]):
                        bg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(bg_str), bg_rgb)
                    fg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(data["color"]), bg_rgb)
                    ratio = contrast_ratio(fg_rgb, bg_rgb)
                    self.assertGreaterEqual(
                        ratio,
                        min_ratio,
                        f"[{contrast_mode}] {label or selector}: fg={fg_rgb} bg={bg_rgb} contrast={ratio:.2f}:1 < {min_ratio}:1",
                    )

                # 1. top_transfers: autocomplete dropdown, active row, badge, lang switcher, geo meta
                page.goto(
                    f"http://127.0.0.1:{port}/games/top_transfers.html",
                    wait_until="networkidle",
                )
                _assert_theme_active()
                inp = page.locator("#guess-input")
                inp.click()
                inp.fill("Mes")
                page.wait_for_selector(".fa-dropdown-row", timeout=4000)
                page.keyboard.press("ArrowDown")
                page.wait_for_selector(".fa-dropdown-row.fa-active", timeout=4000)
                _measure_contrast(".fa-dropdown-row", 4.5, "top_transfers dropdown row")
                _measure_contrast(
                    ".fa-dropdown-row.fa-active", 4.5, "top_transfers active dropdown row"
                )
                _measure_contrast(".fa-row-badge", 4.5, "top_transfers dropdown badge")
                _measure_contrast("#lang-switcher span", 4.5, "top_transfers inactive lang label")
                guard.assert_no_errors(f"/games/top_transfers.html ({contrast_mode})")
                guard.clear()

                # 2. more_or_less: MORE / LESS buttons
                page.goto(
                    f"http://127.0.0.1:{port}/games/more_or_less.html",
                    wait_until="networkidle",
                )
                page.wait_for_selector("#btn-more", timeout=4000)
                _measure_contrast("#btn-more", 4.5, "more_or_less MORE button")
                _measure_contrast("#btn-less", 4.5, "more_or_less LESS button")
                guard.assert_no_errors(f"/games/more_or_less.html ({contrast_mode})")
                guard.clear()

                # 3. linem_up: pitch blank slot HINT button & revealed starter
                page.goto(
                    f"http://127.0.0.1:{port}/games/linem_up.html",
                    wait_until="networkidle",
                )
                page.wait_for_selector(".slot-hint-btn", timeout=4000)
                _measure_contrast(".slot-hint-btn", 4.5, "linem_up HINT button")
                guard.assert_no_errors(f"/games/linem_up.html ({contrast_mode})")
                guard.clear()

                # 4. club_connect: card-hint-btn & revealed player name & locked card
                page.goto(
                    f"http://127.0.0.1:{port}/games/club_connect.html",
                    wait_until="networkidle",
                )
                page.wait_for_selector(".card-hint-btn", timeout=4000)
                _measure_contrast(".card-hint-btn", 4.5, "club_connect HINT button")
                _measure_contrast(".card-revealed", 4.5, "club_connect revealed card text")
                guard.assert_no_errors(f"/games/club_connect.html ({contrast_mode})")
            finally:
                ctx.close()

    def test_hub_cards_css_uses_semantic_theme_tokens(self):
        """Guard against re-introducing bare dark-only hex/rgba pairs in src/hub-cards.css."""
        hub_css_path = os.path.join(PROJECT_ROOT, "src", "hub-cards.css")
        with open(hub_css_path, encoding="utf-8") as f:
            css = f.read()

        for required_selector in (
            ":root[data-theme='dark']",
            ":root[data-contrast='high']",
            ":root[data-theme='dark'][data-contrast='high']",
        ):
            self.assertIn(
                required_selector,
                css,
                f"Expected {required_selector} override in src/hub-cards.css",
            )

        bare_dark_only_re = re.compile(
            r"(?:^|[;\s{])(?:"
            r"background(?:-color)?\s*:\s*rgba\(\s*(?:17,\s*17,\s*17|0,\s*0,\s*0|255,\s*255,\s*255,\s*0\.[0-5])"
            r"|border(?:-(?:top|bottom|left|right|color))?\s*:[^;]*rgba\(\s*255,\s*255,\s*255,\s*0\.[0-5]"
            r"|color\s*:\s*#(?:ffffff|fff|adaaaa|39ff14|00f0ff|f59e0b)\b"
            r")",
            re.IGNORECASE,
        )
        offenders = []
        for lineno, line in enumerate(css.splitlines(), start=1):
            stripped = line.strip()
            if stripped.startswith("/*") or stripped.startswith("*") or "var(" in line:
                continue
            if bare_dark_only_re.search(line):
                offenders.append(f"src/hub-cards.css:{lineno}: {stripped}")
        self.assertEqual(
            offenders,
            [],
            "Found bare dark-only hex/rgba declarations in src/hub-cards.css:\n"
            + "\n".join(offenders),
        )

    def test_hub_cards_light_and_high_contrast_accessibility(self):
        """Verify 0 axe-core color-contrast violations and compliant computed ratios on Answers & Trivia hub pages."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        routes = (
            "/answers/index.html",
            "/es/respuestas/index.html",
            "/answers/2026-12-20/index.html",
            "/trivia/index.html",
            "/es/trivia/index.html",
        )

        for contrast_mode in ("default", "high"):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
                reduced_motion="reduce",
            )
            try:
                ctx.add_init_script(
                    "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                    "localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({essential:true,analytics:false,timestamp:Date.now()}));"
                    f"localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme:'light',contrast:'{contrast_mode}'}}));"
                )
                page, guard = self._open_guarded_page(ctx)

                def _measure_contrast(route_label, selector, min_ratio=4.5):
                    data = page.evaluate(
                        """(sel) => {
                            const el = document.querySelector(sel);
                            if (!el) return null;
                            const st = getComputedStyle(el);
                            const bgs = [];
                            let cur = el;
                            let op = 1.0;
                            while (cur && cur.nodeType === 1) {
                                const cst = getComputedStyle(cur);
                                op *= parseFloat(cst.opacity || '1');
                                const bg = cst.backgroundColor;
                                if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
                                    bgs.push(bg);
                                }
                                cur = cur.parentElement;
                            }
                            return { color: st.color, bgs, opacity: op };
                        }""",
                        selector,
                    )
                    self.assertIsNotNone(
                        data,
                        f"[{contrast_mode}] {route_label}: missing element for selector {selector}",
                    )
                    bg_rgb = (246, 247, 249)
                    for bg_str in reversed(data["bgs"]):
                        bg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(bg_str), bg_rgb)
                    fr, fg, fb, fa = _parse_css_rgba(data["color"])
                    fg_rgb = _composite_rgba_over_rgb((fr, fg, fb, fa * data["opacity"]), bg_rgb)
                    ratio = contrast_ratio(fg_rgb, bg_rgb)
                    self.assertGreaterEqual(
                        ratio,
                        min_ratio,
                        f"[{contrast_mode}] {route_label} {selector}: fg={fg_rgb} bg={bg_rgb} contrast={ratio:.2f}:1 < {min_ratio}:1",
                    )

                for route in routes:
                    page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                    attrs = page.evaluate(
                        "() => ({ theme: document.documentElement.getAttribute('data-theme'), contrast: document.documentElement.getAttribute('data-contrast') })"
                    )
                    self.assertEqual(attrs["theme"], "light")
                    self.assertEqual(attrs["contrast"], contrast_mode)

                    # Expand representative details elements (answer cards, trivia cards, FAQs)
                    page.evaluate(
                        "() => { document.querySelectorAll('main details').forEach((d, i) => { if (i < 3 || d.classList.contains('fa-faq')) d.open = true; }); }"
                    )
                    page.wait_for_timeout(100)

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
                        f"{route} (light/{contrast_mode}) axe color-contrast violations: {json.dumps(violations, indent=2)}",
                    )

                    if "trivia" in route:
                        for sel in (
                            ".fa-qbadge-easy",
                            ".fa-qbadge-medium",
                            ".fa-qbadge-hard",
                            ".fa-qlink",
                            ".fa-qsum",
                            ".fa-qbody > p",
                            ".fa-qfoot",
                            ".fa-qlink-acc",
                            ".fa-faq > p",
                        ):
                            _measure_contrast(route, sel, 4.5)
                    else:
                        _measure_contrast(route, ".fa-atitle", 3.0)
                        for sel in (
                            ".fa-asub",
                            ".fa-aprompt",
                            ".fa-asum",
                            ".fa-alist > li",
                            ".fa-actl",
                            ".fa-actr",
                        ):
                            _measure_contrast(route, sel, 4.5)
                        if route.endswith("/answers/index.html") or route.endswith(
                            "/es/respuestas/index.html"
                        ):
                            _measure_contrast(route, ".fa-faq > p", 4.5)
                            _measure_contrast(route, ".fa-dlink .fa-asub", 4.5)
                    guard.assert_no_errors(f"{route} ({contrast_mode})")
                    guard.clear()
            finally:
                ctx.close()

    def test_semantic_accent_token_palette_wcag_aa(self):
        """Verify all 12 semantic accent tokens exist and pass WCAG AA in Light and Light High-Contrast modes."""
        tokens_path = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "tokens-and-base.css")
        with open(tokens_path, encoding="utf-8") as f:
            css = f.read()

        hues = (
            "cyan",
            "green",
            "amber",
            "lime",
            "fuchsia",
            "sky",
            "orange",
            "emerald",
            "purple",
            "pink",
            "teal",
            "rose",
        )

        def extract_block(selector_pattern: str) -> str:
            m = re.search(selector_pattern, css)
            self.assertIsNotNone(m, f"Missing CSS block matching {selector_pattern}")
            start = m.end()
            end = css.index("}", start)
            return css[start:end]

        light_block = extract_block(r":root\s*\{")
        dark_block = extract_block(r":root\[data-theme=['\"]dark['\"]\]\s*\{")
        light_hc_block = extract_block(r":root\[data-contrast=['\"]high['\"]\]\s*\{")

        white = hex_to_rgb("#ffffff")
        surface_low = hex_to_rgb("#f1f5f9")

        for hue in hues:
            self.assertRegex(
                dark_block,
                rf"--fa-accent-{hue}:\s*#[0-9a-fA-F]{{6}};",
                f"Missing Dark Mode --fa-accent-{hue}",
            )
            self.assertIn(f".fa-accent-{hue}", css)
            self.assertIn(f".fa-accent-badge-{hue}", css)

            for mode_name, block in (
                ("light", light_block),
                ("light+high-contrast", light_hc_block),
            ):
                m = re.search(rf"--fa-accent-{hue}:\s*(#[0-9a-fA-F]{{6}});", block)
                self.assertIsNotNone(m, f"Missing {mode_name} --fa-accent-{hue}")
                hx = m.group(1)
                rgb = hex_to_rgb(hx)
                for bg_name, bg_rgb in (
                    ("#ffffff", white),
                    ("#f1f4f8", surface_low),
                    ("badge-on-white", composite_rgba(hx, 0.10, "#ffffff")),
                    ("badge-on-surface-low", composite_rgba(hx, 0.10, "#f1f4f8")),
                ):
                    ratio = contrast_ratio(rgb, bg_rgb)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"{mode_name} --fa-accent-{hue} ({hx}) on {bg_name} contrast {ratio:.2f}:1 < 4.5:1",
                    )

        settings_path = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "settings.css")
        with open(settings_path, encoding="utf-8") as f:
            settings_css = f.read()
        self.assertNotIn(
            '.glass-card span[style*="rgb("]',
            settings_css,
            "Legacy .glass-card span[style*='rgb('] override should be removed",
        )

        lobby_path = os.path.join(PROJECT_ROOT, "games", "footy-lobby.js")
        with open(lobby_path, encoding="utf-8") as f:
            lobby_js = f.read()
        self.assertNotIn(
            "--fa-accent-rgb:${rgb}",
            lobby_js,
            "Lobby cards must not shadow :root[data-theme='light'] --fa-accent-rgb",
        )

    def test_light_mode_discovery_accent_contrast_playwright(self):
        """Verify Light Mode and Light High-Contrast Mode discovery accents pass WCAG AA across EN/ES routes."""
        browser, port = self._require_browser()

        audit_js = """
        () => {
          function parseColor(str) {
            if (!str) return [0, 0, 0, 0];
            const m = str.match(/rgba?\\(([^)]+)\\)/);
            if (!m) return [0, 0, 0, 0];
            const parts = m[1].split(/[\\s,/]+/).filter(Boolean).map(Number);
            return [parts[0] || 0, parts[1] || 0, parts[2] || 0, parts.length >= 4 ? parts[3] : 1];
          }
          function blend(fg, bg) {
            const a = fg[3];
            return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
          }
          function getEffectiveBg(el) {
            const chain = [];
            let cur = el;
            while (cur && cur.nodeType === 1) {
              const c = parseColor(getComputedStyle(cur).backgroundColor);
              if (c[3] > 0) chain.unshift(c);
              cur = cur.parentElement;
            }
            let bg = [246, 247, 249, 1];
            for (const c of chain) bg = blend(c, bg);
            return bg;
          }
          function lum(rgb) {
            const [r, g, b] = rgb.map((v) => {
              const s = v / 255;
              return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          }
          function ratio(fg, bg) {
            const l1 = lum(fg), l2 = lum(bg);
            return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          }
          const fails = [];
          let checked = 0;
          for (const el of document.querySelectorAll('[class*="fa-accent-"], .fa-new-game-tag')) {
            const text = (el.innerText || '').trim();
            if (!text) continue;
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) continue;
            if (el.classList.contains('material-symbols-outlined') || el.getAttribute('aria-hidden') === 'true') continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            checked++;
            const fgRaw = parseColor(st.color);
            const bg = getEffectiveBg(el);
            const fg = fgRaw[3] < 1 ? blend(fgRaw, bg) : fgRaw;
            const r = ratio(fg, bg);
            if (r < 4.5) {
              fails.push({ text: text.slice(0, 40), color: st.color, ratio: Number(r.toFixed(2)) });
            }
          }
          return { checked, fails };
        }
        """

        routes = (
            "/",
            "/es/",
            "/leagues/premier-league/",
            "/es/ligas/premier-league/",
            "/guides/",
            "/es/guias/",
        )
        for contrast in ("default", "high"):
            for w, h in ((390, 844), (1280, 800)):
                ctx = self._new_context(
                    browser,
                    viewport={"width": w, "height": h},
                    service_workers="block",
                )
                try:
                    ctx.add_init_script(
                        f"localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme: 'light', contrast: '{contrast}'}}));"
                        "localStorage.setItem('playmaker_cookie_consent', 'denied');"
                    )
                    page, guard = self._open_guarded_page(ctx)
                    for route in routes:
                        page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                        res = page.evaluate(audit_js)
                        self.assertGreater(
                            res["checked"],
                            0,
                            f"Expected semantic accent nodes on {route}",
                        )
                        self.assertEqual(
                            res["fails"],
                            [],
                            f"Light ({contrast}) {w}x{h} {route} accent contrast failures: {res['fails']}",
                        )
                        guard.assert_no_errors(f"{route} ({contrast} {w}x{h})")
                        guard.clear()
                finally:
                    ctx.close()

    def test_light_and_high_contrast_light_token_ratios(self):
        """WCAG 2.2 SC 1.4.3 & SC 1.4.11: verify Light and High-Contrast Light tokens, HC >= Light invariant, and template/JS hygiene."""
        white = hex_to_rgb("#ffffff")
        bg_light = hex_to_rgb("#f8fafc")
        surface_high = hex_to_rgb("#e2e8f0")

        light_accent = hex_to_rgb("#065f46")
        hc_light_accent = hex_to_rgb("#8c2d0b")
        hc_light_partial = hex_to_rgb("#075985")
        light_error = hex_to_rgb("#b91c1c")
        hc_light_error = hex_to_rgb("#075985")

        # Light Mode accent contrast >= 4.5:1 on white, surface-container-high, and 12%-tinted surface-container
        self.assertGreaterEqual(contrast_ratio(light_accent, white), 7.5)
        self.assertGreaterEqual(contrast_ratio(light_accent, surface_high), 6.0)
        self.assertGreaterEqual(
            contrast_ratio(light_accent, composite_rgba("#065f46", 0.12, "#f1f5f9")), 5.5
        )

        # High-Contrast Light accent strictly exceeds Light Mode on every shared surface
        self.assertGreater(
            contrast_ratio(hc_light_accent, white), contrast_ratio(light_accent, white)
        )
        self.assertGreater(
            contrast_ratio(hc_light_accent, surface_high),
            contrast_ratio(light_accent, surface_high),
        )
        self.assertGreaterEqual(contrast_ratio(hc_light_partial, white), 7.5)
        self.assertGreaterEqual(
            contrast_ratio(hc_light_partial, composite_rgba("#075985", 0.16, "#f1f5f9")), 5.0
        )
        self.assertGreaterEqual(
            contrast_ratio(light_error, composite_rgba("#b91c1c", 0.15, "#f8fafc")), 4.5
        )
        self.assertGreater(
            contrast_ratio(hc_light_error, bg_light), contrast_ratio(light_error, bg_light)
        )

        # Non-text contrast: unchecked switch thumb (#334155 on #cbd5e1) >= 3.0:1
        self.assertGreaterEqual(contrast_ratio(hex_to_rgb("#334155"), hex_to_rgb("#cbd5e1")), 3.0)

        # CTA pill: white text on rgba(0,0,0,0.22) scrim over Light and HC-Light accents > 8.0:1
        self.assertGreaterEqual(
            contrast_ratio(white, composite_rgba("#000000", 0.22, "#065f46")), 8.0
        )
        self.assertGreaterEqual(
            contrast_ratio(white, composite_rgba("#000000", 0.22, "#8c2d0b")), 8.0
        )

        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "tokens-and-base.css"),
            encoding="utf-8",
        ) as f:
            tokens_css = f.read()
        self.assertIn("--fa-correct-hex: #065f46;", tokens_css)
        self.assertIn("--fa-correct-hex: #8c2d0b;", tokens_css)
        self.assertIn("--fa-partial-text: #075985;", tokens_css)
        self.assertIn("color: var(--fa-text-muted);", tokens_css)

        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "js", "feedback.js"),
            encoding="utf-8",
        ) as f:
            feedback_js = f.read()
        self.assertNotIn('style="color-scheme: dark;"', feedback_js)
        self.assertNotIn("text-red-300", feedback_js)
        self.assertNotIn("text-red-400", feedback_js)
        self.assertIn("fa-support-status--error", feedback_js)
        self.assertIn("fa-support-status--ok", feedback_js)

        for support_rel in (
            "contact.html",
            os.path.join("es", "contact.html"),
            "report-bug.html",
            os.path.join("es", "report-bug.html"),
        ):
            with open(os.path.join(PROJECT_ROOT, support_rel), encoding="utf-8") as f:
                support_html = f.read()
            self.assertNotIn(
                'style="color-scheme: dark;"',
                support_html,
                f"Found inline dark color-scheme on <select> in {support_rel}",
            )

        with open(
            os.path.join(PROJECT_ROOT, "games", "footy-ui-deferred.css"),
            encoding="utf-8",
        ) as f:
            deferred_css = f.read()
        self.assertIn(".fa-support-status--ok", deferred_css)
        self.assertIn(".fa-support-status--error", deferred_css)
        self.assertIn("var(--fa-error-banner-text)", deferred_css)

        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "theme-overrides.css"),
            encoding="utf-8",
        ) as f:
            theme_overrides_css = f.read()
        error_bridge_match = re.search(
            r":root:not\(\[data-theme=['\"]dark['\"]\]\)\s*:is\(([^)]+)\)\s*\{[^}]*color:\s*var\(--fa-error-hex\)(?:\s*!important)?\s*(?:;|\})",
            theme_overrides_css,
        )
        self.assertIsNotNone(
            error_bridge_match,
            "src/footy-ui/css/theme-overrides.css missing light-theme :is(...) error utility bridge mapping to var(--fa-error-hex)",
        )
        error_bridge_selectors = {
            selector.strip()
            for selector in error_bridge_match.group(1).split(",")
            if selector.strip()
        }
        for expected_selector in (
            ".text-red-300",
            ".text-red-400",
            ".text-rose-300",
            ".text-rose-400",
            ".text-error",
            r".text-error\/80",
            r".text-error\/85",
            r".text-error\/90",
            r".hover\:text-error:hover",
        ):
            self.assertIn(
                expected_selector,
                error_bridge_selectors,
                f"Expected {expected_selector} in light-theme error utility bridge in theme-overrides.css",
            )

        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "accessibility-and-reflow.css"),
            encoding="utf-8",
        ) as f:
            a11y_css = f.read()
        self.assertIn("@media (forced-colors: active)", a11y_css)

        for rel_path in (
            os.path.join("templates", "more_or_less_template.html"),
            os.path.join("games", "more_or_less.html"),
            os.path.join("es", "games", "more_or_less.html"),
        ):
            with open(os.path.join(PROJECT_ROOT, rel_path), encoding="utf-8") as f:
                html = f.read()
            self.assertNotIn(
                "text-emerald-300", html, f"Found dark-only text-emerald-300 in {rel_path}"
            )
            self.assertNotIn("text-rose-300", html, f"Found dark-only text-rose-300 in {rel_path}")
            self.assertIn("text-positive-text", html, f"Expected text-positive-text in {rel_path}")
            self.assertIn("text-negative-text", html, f"Expected text-negative-text in {rel_path}")

    def test_light_and_high_contrast_light_axe_core_and_nontext_contrast(self):
        """WCAG 2.2 SC 1.4.3 & SC 1.4.11: zero axe color-contrast violations across all 14 core pages and interactive modals in Light and High-Contrast Light modes."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        core_routes = (
            "/index.html",
            "/es/index.html",
            "/games/top_transfers.html",
            "/games/transfer_destination.html",
            "/games/top_scorers.html",
            "/games/club_connect.html",
            "/games/player_chain.html",
            "/games/played_with.html",
            "/games/passport_fc.html",
            "/games/this_and_that.html",
            "/games/anyone_but.html",
            "/games/linem_up.html",
            "/games/teammates.html",
            "/games/more_or_less.html",
        )
        htp_seen_keys = (
            "footy_v2_top_transfers_htp_seen",
            "footy_v2_transfer_destination_htp_seen",
            "footy_v2_top_scorers_htp_seen",
            "footy_v2_club_connect_htp_seen",
            "footy_v2_player_chain_htp_seen",
            "footy_v2_played_with_htp_seen",
            "footy_v2_passport_fc_htp_seen",
            "footy_v2_this_and_that_htp_seen",
            "footy_v2_anyone_but_htp_seen",
            "footy_v2_linem_up_htp_seen",
            "footy_v2_teammates_htp_seen",
            "footy_v2_more_or_less_htp_seen",
        )

        def run_axe(page):
            page.add_script_tag(path=axe_path)
            return page.evaluate(
                """async () => {
                    const res = await axe.run(document, {
                        runOnly: { type: 'rule', values: ['color-contrast'] }
                    });
                    return res.violations;
                }"""
            )

        for mode_name, contrast in (("light", "default"), ("hc-light", "high")):
            prefs = json.dumps({"theme": "light", "contrast": contrast})
            init_lines = [
                "localStorage.setItem('playmaker_cookie_consent', 'granted');",
                f"localStorage.setItem('footy_v2_display_prefs', {json.dumps(prefs)});",
            ] + [f"localStorage.setItem({json.dumps(k)}, '1');" for k in htp_seen_keys]
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 900},
                service_workers="block",
                reduced_motion="reduce",
            )
            try:
                ctx.add_init_script("\n".join(init_lines))
                page, guard = self._open_guarded_page(ctx)

                for route in core_routes:
                    page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                    violations = run_axe(page)
                    self.assertEqual(
                        len(violations),
                        0,
                        f"{mode_name} axe color-contrast violations on {route}: {json.dumps(violations, indent=2)}",
                    )
                    guard.assert_no_errors(f"{mode_name} {route}")
                    guard.clear()

                # Settings modal + unchecked .fa-switch-thumb non-text contrast (>= 3:1)
                page.goto(f"http://127.0.0.1:{port}/index.html", wait_until="networkidle")
                page.locator("#fa-settings-btn").click()
                page.wait_for_function(
                    """() => {
                        const modal = document.querySelector('#fa-settings-modal');
                        if (!modal || modal.classList.contains('hidden')) return false;
                        const style = getComputedStyle(modal);
                        if (style.position !== 'fixed') return false;
                        const anims = typeof modal.getAnimations === 'function' ? modal.getAnimations() : [];
                        if (anims.some((a) => a.playState === 'running')) return false;
                        return parseFloat(style.opacity) >= 0.99;
                    }""",
                    timeout=2000,
                )
                violations = run_axe(page)
                self.assertEqual(
                    len(violations),
                    0,
                    f"{mode_name} axe color-contrast violations in #fa-settings-modal: {json.dumps(violations, indent=2)}",
                )
                switch_colors = page.evaluate(
                    """() => {
                        const sw = document.querySelector('#fa-toggle-dark-theme');
                        const thumb = sw && sw.querySelector('.fa-switch-thumb');
                        if (!sw || !thumb) return null;
                        return {
                            track: getComputedStyle(sw).backgroundColor,
                            thumb: getComputedStyle(thumb).backgroundColor,
                        };
                    }"""
                )
                self.assertIsNotNone(switch_colors)
                track_rgb = _parse_css_rgba(switch_colors["track"])[:3]
                thumb_rgb = _parse_css_rgba(switch_colors["thumb"])[:3]
                self.assertGreaterEqual(
                    contrast_ratio(thumb_rgb, track_rgb),
                    3.0,
                    f"{mode_name}: unchecked .fa-switch-thumb contrast < 3.0:1 ({thumb_rgb} on {track_rgb})",
                )
                page.keyboard.press("Escape")

                # Feedback modal
                page.locator("#fa-feedback-btn").click()
                page.wait_for_function(
                    """() => {
                        const modal = document.querySelector('#fa-feedback-modal');
                        const card = modal && modal.querySelector('.fa-feedback-modal-card');
                        if (!modal || !card || modal.classList.contains('hidden')) return false;
                        const mStyle = getComputedStyle(modal);
                        if (mStyle.position !== 'fixed') return false;
                        const anims = [
                            ...(typeof modal.getAnimations === 'function' ? modal.getAnimations() : []),
                            ...(typeof card.getAnimations === 'function' ? card.getAnimations() : []),
                        ];
                        if (anims.some((a) => a.playState === 'running')) return false;
                        return (
                            parseFloat(mStyle.opacity) >= 0.99 &&
                            parseFloat(getComputedStyle(card).opacity) >= 0.99
                        );
                    }""",
                    timeout=2000,
                )
                violations = run_axe(page)
                self.assertEqual(
                    len(violations),
                    0,
                    f"{mode_name} axe color-contrast violations in #fa-feedback-modal: {json.dumps(violations, indent=2)}",
                )
                page.keyboard.press("Escape")
                guard.assert_no_errors(f"{mode_name} /index.html modals")
                guard.clear()

                # Open FootyDropdown
                page.goto(
                    f"http://127.0.0.1:{port}/games/top_transfers.html",
                    wait_until="networkidle",
                )
                inp = page.locator("#guess-input")
                inp.click()
                inp.fill("Mess")
                page.wait_for_timeout(400)
                violations = run_axe(page)
                self.assertEqual(
                    len(violations),
                    0,
                    f"{mode_name} axe color-contrast violations in FootyDropdown: {json.dumps(violations, indent=2)}",
                )

                # How to Play modal + .htp-i.htp-g non-text contrast (>= 3:1)
                page.locator("#how-to-play-btn").click()
                page.wait_for_timeout(200)
                violations = run_axe(page)
                self.assertEqual(
                    len(violations),
                    0,
                    f"{mode_name} axe color-contrast violations in How to Play modal: {json.dumps(violations, indent=2)}",
                )
                htp_icon = page.evaluate(
                    """() => {
                        const ico = document.querySelector('#how-to-play-modal .htp-i.htp-g');
                        const pill = ico && ico.closest('.htp-k, .htp-p, .htp-cd');
                        if (!ico || !pill) return null;
                        return {
                            fg: getComputedStyle(ico).color,
                            bg: getComputedStyle(pill).backgroundColor,
                        };
                    }"""
                )
                self.assertIsNotNone(htp_icon)
                self.assertGreaterEqual(
                    contrast_ratio(
                        _parse_css_rgba(htp_icon["fg"])[:3],
                        _parse_css_rgba(htp_icon["bg"])[:3],
                    ),
                    3.0,
                    f"{mode_name}: .htp-i.htp-g contrast < 3.0:1 ({htp_icon})",
                )
                guard.assert_no_errors(f"{mode_name} /games/top_transfers.html")
                guard.clear()

                # This & That card icons non-text contrast (>= 3:1)
                page.goto(
                    f"http://127.0.0.1:{port}/games/this_and_that.html",
                    wait_until="networkidle",
                )
                tat_icons = page.evaluate(
                    """() => {
                        const card = document.getElementById('answer-card-0');
                        if (!card) return null;
                        const bg = getComputedStyle(card).backgroundColor;
                        const selectors = ['#hint-btn-0', '#reveal-btn-0', '#card-status-0 .material-symbols-outlined'];
                        return selectors.map(sel => {
                            const el = document.querySelector(sel);
                            return { sel, fg: el ? getComputedStyle(el).color : null, bg };
                        });
                    }"""
                )
                self.assertIsNotNone(tat_icons)
                for item in tat_icons:
                    self.assertIsNotNone(item["fg"], f"Missing {item['sel']}")
                    bg_rgb = _parse_css_rgba(item["bg"])[:3]
                    fg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(item["fg"]), bg_rgb)
                    self.assertGreaterEqual(
                        contrast_ratio(fg_rgb, bg_rgb),
                        3.0,
                        f"{mode_name}: this_and_that {item['sel']} contrast < 3.0:1 ({fg_rgb} on {bg_rgb})",
                    )
                guard.assert_no_errors(f"{mode_name} /games/this_and_that.html")
            finally:
                ctx.close()

    def test_high_contrast_semantic_tokens_and_surfaces(self):
        """Verify High Contrast Mode uses orange & sky blue tokens across audited routes with WCAG AA contrast."""
        browser, port = self._require_browser()

        def norm_rgb_var(val: str):
            return tuple(int(round(float(x))) for x in re.findall(r"[\d.]+", val)[:3])

        # 1. Dark High Contrast Mode: --fa-accent-rgb switches to orange (253, 186, 116) on all audited routes
        for route in (
            "/index.html",
            "/games/more_or_less.html",
            "/games/linem_up.html",
            "/games/top_transfers.html",
        ):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    """
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({theme: 'dark', contrast: 'high'}));
                    localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');
                    localStorage.setItem('footy_v2_linem_up_htp_seen', '1');
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    """
                )
                page, guard = self._open_guarded_page(ctx)
                page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                page.wait_for_timeout(150)
                vars_state = page.evaluate(
                    """() => {
                        const cs = getComputedStyle(document.documentElement);
                        return {
                            accent: cs.getPropertyValue('--fa-accent-rgb').trim(),
                            correct: cs.getPropertyValue('--fa-correct-rgb').trim(),
                            error: cs.getPropertyValue('--fa-error-rgb').trim(),
                        };
                    }"""
                )
                self.assertEqual(
                    norm_rgb_var(vars_state["accent"]),
                    (253, 186, 116),
                    f"{route}: dark HC --fa-accent-rgb must be (253, 186, 116), got {vars_state['accent']}",
                )
                self.assertEqual(
                    norm_rgb_var(vars_state["correct"]),
                    (253, 186, 116),
                    f"{route}: dark HC --fa-correct-rgb must be (253, 186, 116), got {vars_state['correct']}",
                )
                self.assertEqual(
                    norm_rgb_var(vars_state["error"]),
                    (56, 189, 248),
                    f"{route}: dark HC --fa-error-rgb must be (56, 189, 248), got {vars_state['error']}",
                )
                guard.assert_no_errors(route)
            finally:
                ctx.close()

        # 2. More or Less controls, lives, outcome badges, and onboarding chips in dark & light HC
        for theme, expected_pos, expected_neg, surface_rgb in (
            ("dark", (253, 186, 116), (56, 189, 248), (19, 19, 19)),
            ("light", (194, 65, 12), (3, 105, 161), (255, 255, 255)),
        ):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    f"""
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme: '{theme}', contrast: 'high'}}));
                    localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');
                    """
                )
                page, guard = self._open_guarded_page(ctx)
                page.goto(
                    f"http://127.0.0.1:{port}/games/more_or_less.html",
                    wait_until="networkidle",
                )
                page.wait_for_timeout(200)
                styles = page.evaluate(
                    """() => {
                        const pick = (sel) => {
                            const el = document.querySelector(sel);
                            if (!el) return null;
                            const s = getComputedStyle(el);
                            return {
                                bg: s.backgroundColor,
                                border: s.borderTopColor,
                                color: s.color,
                            };
                        };
                        const probe = document.createElement('div');
                        probe.innerHTML = `
                            <span id="p-solved" class="fa-outcome-badge fa-outcome-badge--solved">Solved</span>
                            <span id="p-revealed" class="fa-outcome-badge fa-outcome-badge--revealed">Revealed</span>
                            <span id="p-missed" class="fa-outcome-badge fa-outcome-badge--missed">Missed</span>
                            <span id="p-htp-h" class="htp-c htp-c-h">Match</span>
                            <span id="p-htp-e" class="htp-e">Miss</span>
                            <span id="p-wrong" class="fa-wrong-badge">Wrong</span>
                        `;
                        document.body.appendChild(probe);
                        const out = {
                            more: pick('#btn-more'),
                            less: pick('#btn-less'),
                            lifePip: pick('#lives-container span[data-alive="true"]'),
                            solved: pick('#p-solved'),
                            revealed: pick('#p-revealed'),
                            missed: pick('#p-missed'),
                            htpH: pick('#p-htp-h'),
                            htpE: pick('#p-htp-e'),
                            wrong: pick('#p-wrong'),
                        };
                        probe.remove();
                        return out;
                    }"""
                )

                # Verify #btn-more uses orange border and #btn-less / lives pip use sky blue
                self.assertEqual(
                    tuple(round(c) for c in _parse_css_rgba(styles["more"]["border"])[:3]),
                    expected_pos,
                    f"more_or_less ({theme} HC): #btn-more border mismatch",
                )
                self.assertEqual(
                    tuple(round(c) for c in _parse_css_rgba(styles["less"]["border"])[:3]),
                    expected_neg,
                    f"more_or_less ({theme} HC): #btn-less border mismatch",
                )
                self.assertEqual(
                    tuple(round(c) for c in _parse_css_rgba(styles["lifePip"]["bg"])[:3]),
                    expected_neg,
                    f"more_or_less ({theme} HC): life pip bg mismatch",
                )

                # Verify WCAG AA text contrast (>= 4.5:1) and non-text border contrast (>= 3.0:1)
                for key in (
                    "more",
                    "less",
                    "solved",
                    "revealed",
                    "missed",
                    "htpH",
                    "htpE",
                    "wrong",
                ):
                    st = styles[key]
                    eff_bg = _composite_rgba_over_rgb(_parse_css_rgba(st["bg"]), surface_rgb)
                    fg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(st["color"]), eff_bg)
                    txt_ratio = contrast_ratio(fg_rgb, eff_bg)
                    self.assertGreaterEqual(
                        txt_ratio,
                        4.5,
                        f"{theme} HC {key}: text contrast {txt_ratio:.2f}:1 < 4.5:1 (fg={fg_rgb}, bg={eff_bg})",
                    )
                    if key in ("more", "less", "solved", "revealed", "missed"):
                        border_rgb = _composite_rgba_over_rgb(
                            _parse_css_rgba(st["border"]), surface_rgb
                        )
                        b_ratio = contrast_ratio(border_rgb, surface_rgb)
                        self.assertGreaterEqual(
                            b_ratio,
                            3.0,
                            f"{theme} HC {key}: border contrast {b_ratio:.2f}:1 < 3.0:1",
                        )
                guard.assert_no_errors(f"/games/more_or_less.html ({theme} HC)")
            finally:
                ctx.close()

    def test_dark_high_contrast_accent_palette_and_core_routes_axe(self):
        """WCAG 2.2 SC 1.4.3: All 12 Dark HC --fa-accent-<color> tokens meet >= 4.5:1 on #1e293b & #334155 and all 15 core routes pass axe color-contrast."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as fh:
            games = json.load(fh)
        game_routes = ["/" + g["link"].lstrip("/") for g in games]
        core_routes = ["/", "/es/", "/pt/"] + game_routes
        htp_init = "".join(
            f"localStorage.setItem('{g['storageKey']}_htp_seen', '1');"
            for g in games
            if g.get("storageKey")
        )

        accent_colors = (
            "cyan",
            "green",
            "amber",
            "lime",
            "fuchsia",
            "sky",
            "orange",
            "emerald",
            "purple",
            "pink",
            "teal",
            "rose",
        )
        surface_card = hex_to_rgb("#1e293b")
        surface_high = hex_to_rgb("#334155")

        ctx = self._new_context(
            browser,
            viewport={"width": 1280, "height": 800},
            service_workers="block",
        )
        try:
            ctx.add_init_script(
                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                "localStorage.setItem('footy_consent', 'accepted');"
                "localStorage.setItem('footy_v2_display_prefs', JSON.stringify({theme: 'dark', contrast: 'high'}));"
                + htp_init
            )
            page, guard = self._open_guarded_page(ctx)

            # 1. Verify all 12 --fa-accent-<color> tokens against #1e293b and #334155
            page.goto(f"http://127.0.0.1:{port}/", wait_until="networkidle")
            page.wait_for_timeout(150)
            token_values = page.evaluate(
                """(colors) => {
                    const cs = getComputedStyle(document.documentElement);
                    const out = {};
                    for (const c of colors) {
                        out[c] = cs.getPropertyValue(`--fa-accent-${c}`).trim();
                    }
                    return out;
                }""",
                list(accent_colors),
            )
            for color_name in accent_colors:
                raw_hex = token_values.get(color_name, "")
                self.assertTrue(
                    raw_hex.startswith("#"),
                    f"Dark HC --fa-accent-{color_name} must resolve to a hex color, got {raw_hex!r}",
                )
                fg_rgb = hex_to_rgb(raw_hex)
                for surface_name, bg_rgb in (("#1e293b", surface_card), ("#334155", surface_high)):
                    ratio = contrast_ratio(fg_rgb, bg_rgb)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"Dark HC --fa-accent-{color_name} ({raw_hex}) on {surface_name} "
                        f"contrast {ratio:.2f}:1 < 4.5:1",
                    )

            # 2. Verify zero axe-core color-contrast violations across /, /es/, /pt/, and all 12 daily games
            for route in core_routes:
                guard.clear()
                page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                page.wait_for_timeout(200)
                page.evaluate(
                    """() => {
                        const modal = document.getElementById('how-to-play-modal');
                        if (modal && !modal.classList.contains('hidden')) {
                            const btn =
                                document.getElementById('close-how-to-play-btn') ||
                                document.getElementById('close-how-to-play-btn2') ||
                                modal.querySelector('button');
                            if (btn) btn.click();
                        }
                    }"""
                )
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
                    f"Dark HC axe color-contrast violations on {route}: {json.dumps(violations, indent=2)}",
                )
                guard.assert_no_errors(f"dark HC {route}")
        finally:
            ctx.close()

    def test_var_feedback_and_ios_pwa_overlays_contrast(self):
        """WCAG 2.2 SC 1.4.3, SC 1.4.11 & Failure F24: VAR modal states, transient feedback card, and iOS PWA sheet pass axe color-contrast and >=3:1 icon contrast across all 4 display modes."""
        # Static Failure F24 check: no hardcoded dark inline colors on tokenized overlays
        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "js", "var.js"), encoding="utf-8"
        ) as fh:
            var_js = fh.read()
        with open(
            os.path.join(PROJECT_ROOT, "src", "footy-ui", "js", "pwa.js"), encoding="utf-8"
        ) as fh:
            pwa_js = fh.read()
        for forbidden in ("#39ff14", "#ff4d4d", "#f59e0b", "#e5e2e1", "#a3a3a3", "color:#fff"):
            self.assertNotIn(
                forbidden,
                var_js,
                f"src/footy-ui/js/var.js must not hardcode inline dark color {forbidden}",
            )
        for forbidden in ("#39ff14", "rgba(255,255,255,0.7)"):
            self.assertNotIn(
                forbidden,
                pwa_js,
                f"src/footy-ui/js/pwa.js must not hardcode inline dark color {forbidden}",
            )

        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        def run_axe_on(page, selector):
            page.wait_for_function(
                """(sel) => {
                    const target = document.querySelector(sel);
                    if (!target) return false;
                    for (let cur = target; cur && cur.nodeType === 1; cur = cur.parentElement) {
                        if (parseFloat(getComputedStyle(cur).opacity || '1') < 1) return false;
                    }
                    return true;
                }""",
                arg=selector,
                timeout=5000,
            )
            if not page.evaluate("() => typeof window.axe !== 'undefined'"):
                page.add_script_tag(path=axe_path)
            return page.evaluate(
                """async (sel) => {
                    const target = document.querySelector(sel);
                    if (!target) return [{ id: 'missing-target', description: sel }];
                    const res = await axe.run(target, {
                        runOnly: { type: 'rule', values: ['color-contrast'] }
                    });
                    return res.violations;
                }""",
                selector,
            )

        def effective_surface(bg_css, fallback_rgb):
            rgba = _parse_css_rgba(bg_css)
            return _composite_rgba_over_rgb(rgba, fallback_rgb)

        modes = (
            ("dark", "dark", "default", (19, 19, 19)),
            ("hc-dark", "dark", "high", (19, 19, 19)),
            ("light", "light", "default", (255, 255, 255)),
            ("hc-light", "light", "high", (255, 255, 255)),
        )
        for mode_name, theme, contrast, base_rgb in modes:
            prefs = json.dumps({"theme": theme, "contrast": contrast})
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
                reduced_motion="reduce",
            )
            try:
                ctx.add_init_script(
                    "\n".join(
                        [
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');",
                            f"localStorage.setItem('footy_v2_display_prefs', {json.dumps(prefs)});",
                            "localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');",
                        ]
                    )
                )
                page, guard = self._open_guarded_page(ctx)
                game_url = f"http://127.0.0.1:{port}/games/top_transfers.html"

                # 1. Transient feedback card (correct & incorrect with VAR button)
                page.goto(game_url, wait_until="networkidle")
                for is_correct, title, msg in (
                    (True, "Top 10 Signing!", "Julian Alvarez is #1 on the list."),
                    (False, "Not in Top 10", "Sample Player was not found."),
                ):
                    page.evaluate(
                        """([isCorrect, title, message]) => {
                            window.FootyUI.showFeedback({
                                isCorrect,
                                title,
                                message,
                                guess: 'Sample Player',
                                gameId: 'top_transfers',
                                canVar: !isCorrect,
                            });
                        }""",
                        [is_correct, title, msg],
                    )
                    page.wait_for_timeout(120)
                    violations = run_axe_on(page, ".fa-feedback-card")
                    self.assertEqual(
                        len(violations),
                        0,
                        f"{mode_name} feedback (correct={is_correct}) axe violations: {json.dumps(violations, indent=2)}",
                    )
                    ico_info = page.evaluate(
                        """() => {
                            const card = document.querySelector('.fa-feedback-card');
                            const ico = card && card.querySelector('.fa-feedback-ico');
                            if (!card || !ico) return null;
                            return {
                                fg: getComputedStyle(ico).color,
                                bg: getComputedStyle(card).backgroundColor,
                            };
                        }"""
                    )
                    self.assertIsNotNone(ico_info)
                    card_rgb = effective_surface(ico_info["bg"], base_rgb)
                    ico_rgb = effective_surface(ico_info["fg"], card_rgb)
                    self.assertGreaterEqual(
                        contrast_ratio(ico_rgb, card_rgb),
                        3.0,
                        f"{mode_name} feedback icon contrast < 3.0:1 ({ico_rgb} on {card_rgb})",
                    )
                    page.evaluate(
                        "document.querySelectorAll('.fa-feedback-backdrop').forEach(e => e.remove())"
                    )

                # 2. VAR modal — loading state
                page.reload(wait_until="networkidle")
                page.evaluate(
                    """() => {
                        window.fetch = () => new Promise(() => {});
                        window.FootyUI.startVarReview({
                            gameId: 'top_transfers',
                            puzzleNum: 1,
                            guess: 'Julian Alvarez',
                            theme: 'Atletico Madrid',
                        });
                    }"""
                )
                page.wait_for_timeout(150)
                violations = run_axe_on(page, ".fa-var-modal-card")
                self.assertEqual(
                    len(violations),
                    0,
                    f"{mode_name} VAR loading axe violations: {json.dumps(violations, indent=2)}",
                )
                loading_metrics = page.evaluate(
                    """() => {
                        const card = document.querySelector('.fa-var-modal-card');
                        const ico = document.querySelector('.fa-var-brand-ico');
                        const lbl = document.querySelector('.fa-var-spinner-lbl');
                        const mon = document.querySelector('.fa-var-monitor');
                        return {
                            cardBg: getComputedStyle(card).backgroundColor,
                            icoFg: getComputedStyle(ico).color,
                            lblFg: getComputedStyle(lbl).color,
                            monBg: getComputedStyle(mon).backgroundColor,
                        };
                    }"""
                )
                card_rgb = effective_surface(loading_metrics["cardBg"], base_rgb)
                self.assertGreaterEqual(
                    contrast_ratio(effective_surface(loading_metrics["icoFg"], card_rgb), card_rgb),
                    3.0,
                    f"{mode_name} VAR brand icon contrast < 3.0:1",
                )
                mon_rgb = effective_surface(loading_metrics["monBg"], (0, 0, 0))
                self.assertEqual(mon_rgb, (0, 0, 0), f"{mode_name} .fa-var-monitor must be #000")
                self.assertGreaterEqual(
                    contrast_ratio(effective_surface(loading_metrics["lblFg"], mon_rgb), mon_rgb),
                    4.5,
                    f"{mode_name} VAR monitor spinner label contrast < 4.5:1",
                )

                # 3. VAR modal — accepted, rejected, rate-limited, and technical error states
                var_states = (
                    (
                        "accepted",
                        {"accepted": True, "reason": "Verified €75M transfer in 2024."},
                        True,
                    ),
                    (
                        "rejected",
                        {"accepted": False, "reason": "Fee is below the top 10 cutoff."},
                        True,
                    ),
                    (
                        "rate_limited",
                        {
                            "accepted": False,
                            "isError": True,
                            "rateLimited": True,
                            "rateLimitScope": "window",
                            "retryAfterSec": 45,
                            "reason": "Too many VAR appeals.",
                        },
                        False,
                    ),
                    (
                        "error",
                        {
                            "accepted": False,
                            "isError": True,
                            "reason": "VAR server timed out. Token restored.",
                        },
                        False,
                    ),
                )
                for state_name, payload, has_box_icon in var_states:
                    page.reload(wait_until="networkidle")
                    page.evaluate(
                        """(resp) => {
                            window.fetch = () => Promise.resolve({
                                text: () => Promise.resolve(JSON.stringify(resp)),
                            });
                            window.FootyUI.startVarReview({
                                gameId: 'top_transfers',
                                puzzleNum: 1,
                                guess: 'Sample Player',
                                theme: 'Atletico Madrid',
                            });
                        }""",
                        payload,
                    )
                    page.wait_for_timeout(200)
                    violations = run_axe_on(page, ".fa-var-modal-card")
                    self.assertEqual(
                        len(violations),
                        0,
                        f"{mode_name} VAR {state_name} axe violations: {json.dumps(violations, indent=2)}",
                    )
                    if has_box_icon:
                        box_metrics = page.evaluate(
                            """() => {
                                const card = document.querySelector('.fa-var-modal-card');
                                const box = document.querySelector('.fa-var-box');
                                const ico = box && box.querySelector('.fa-var-box-ico');
                                return {
                                    cardBg: getComputedStyle(card).backgroundColor,
                                    boxBg: getComputedStyle(box).backgroundColor,
                                    icoFg: getComputedStyle(ico).color,
                                };
                            }"""
                        )
                        c_rgb = effective_surface(box_metrics["cardBg"], base_rgb)
                        b_rgb = effective_surface(box_metrics["boxBg"], c_rgb)
                        i_rgb = effective_surface(box_metrics["icoFg"], b_rgb)
                        self.assertGreaterEqual(
                            contrast_ratio(i_rgb, b_rgb),
                            3.0,
                            f"{mode_name} VAR {state_name} icon contrast < 3.0:1 ({i_rgb} on {b_rgb})",
                        )
                    if state_name == "rejected":
                        has_close_cls = page.evaluate(
                            "() => document.querySelector('#var-dismiss-btn')?.classList.contains('fa-var-close-btn')"
                        )
                        self.assertTrue(
                            has_close_cls,
                            f"{mode_name} rejected VAR dismiss button must reuse .fa-var-close-btn",
                        )
                    if state_name == "error":
                        paused_lbl = page.evaluate(
                            """() => {
                                const lbl = document.querySelector('.fa-var-paused-lbl');
                                const mon = document.querySelector('.fa-var-monitor');
                                return {
                                    fg: getComputedStyle(lbl).color,
                                    bg: getComputedStyle(mon).backgroundColor,
                                };
                            }"""
                        )
                        m_rgb = effective_surface(paused_lbl["bg"], (0, 0, 0))
                        p_rgb = effective_surface(paused_lbl["fg"], m_rgb)
                        self.assertGreaterEqual(
                            contrast_ratio(p_rgb, m_rgb),
                            4.5,
                            f"{mode_name} VAR paused signal label contrast < 4.5:1 ({p_rgb} on {m_rgb})",
                        )

                # 4. iOS PWA install sheet
                page.reload(wait_until="networkidle")
                page.evaluate("window.FootyUI.showIOSInstallSheet()")
                page.wait_for_timeout(150)
                violations = run_axe_on(page, ".fa-pwa-ios-sheet")
                self.assertEqual(
                    len(violations),
                    0,
                    f"{mode_name} iOS PWA sheet axe violations: {json.dumps(violations, indent=2)}",
                )
                pwa_icons = page.evaluate(
                    """() => {
                        const sheet = document.querySelector('.fa-pwa-ios-sheet');
                        const sheetBg = getComputedStyle(sheet).backgroundColor;
                        return Array.from(sheet.querySelectorAll('.fa-pwa-ios-ico, .fa-pwa-ios-ico-inline')).map(el => {
                            const step = el.closest('.fa-pwa-ios-step');
                            return {
                                cls: el.getAttribute('class'),
                                fg: getComputedStyle(el).color,
                                stepBg: step ? getComputedStyle(step).backgroundColor : null,
                                sheetBg,
                            };
                        });
                    }"""
                )
                self.assertEqual(
                    len(pwa_icons),
                    3,
                    f"{mode_name} expected 3 themed SVG icons in iOS PWA install sheet",
                )
                for item in pwa_icons:
                    sheet_rgb = effective_surface(item["sheetBg"], base_rgb)
                    bg_rgb = (
                        effective_surface(item["stepBg"], sheet_rgb)
                        if item["stepBg"]
                        else sheet_rgb
                    )
                    fg_rgb = effective_surface(item["fg"], bg_rgb)
                    self.assertGreaterEqual(
                        contrast_ratio(fg_rgb, bg_rgb),
                        3.0,
                        f"{mode_name} iOS PWA icon ({item['cls']}) contrast < 3.0:1 ({fg_rgb} on {bg_rgb})",
                    )
                guard.assert_no_errors(f"/games/top_transfers.html ({mode_name})")
            finally:
                ctx.close()

    def test_rarity_badges_and_breakdown_accessibility_across_all_modes(self):
        """Verify rarity badges (>=4.5:1), semantic breakdown table, keyboard scroll, and 320px reflow across all 4 modes."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()
        with open(axe_path, encoding="utf-8") as f:
            axe_src = f.read()

        modes = (
            ("dark/default", "dark", "default", (14, 14, 14)),
            ("dark/high", "dark", "high", (14, 14, 14)),
            ("light/default", "light", "default", (246, 247, 249)),
            ("light/high", "light", "high", (246, 247, 249)),
        )

        for mode_name, theme, contrast, base_rgb in modes:
            ctx = self._new_context(browser, viewport={"width": 1280, "height": 800})
            try:
                page, guard = self._open_guarded_page(ctx)
                page.add_init_script(
                    f"""
                    localStorage.setItem('playmaker_display_prefs', JSON.stringify({{theme: '{theme}', contrast: '{contrast}'}}));
                    localStorage.setItem('playmaker_htp_seen_anyone_but', '1');
                    localStorage.setItem('playmaker_consent_v1', JSON.stringify({{analytics: false, decidedAt: Date.now()}}));
                    """
                )
                page.goto(
                    f"http://127.0.0.1:{port}/games/anyone_but.html", wait_until="networkidle"
                )
                for close_sel in ("#close-how-to-play-btn2", "#close-how-to-play-btn"):
                    btn = page.locator(close_sel)
                    if btn.count() > 0 and btn.is_visible():
                        btn.click()
                        page.wait_for_timeout(120)
                        break

                # Solve 5 slots so breakdown overflows max-height and scrolls
                answers = page.evaluate(
                    """() => {
                        const g = typeof DAILY_ANYONEBUT_GAME !== 'undefined' ? DAILY_ANYONEBUT_GAME : window.DAILY_ANYONEBUT_GAME;
                        if (!g || !Array.isArray(g.tables)) return [];
                        const out = [];
                        for (const tbl of g.tables) {
                            if (Array.isArray(tbl.answers)) {
                                let addedFromTable = 0;
                                for (const a of tbl.answers) {
                                    if (!out.includes(a)) {
                                        out.push(a);
                                        addedFromTable += 1;
                                        if (out.length >= 5) return out;
                                        if (addedFromTable >= 2) break;
                                    }
                                }
                            }
                        }
                        return out;
                    }"""
                )
                self.assertGreaterEqual(
                    len(answers), 5, f"{mode_name} expected >=5 Anyone But answers"
                )
                for ans in answers:
                    page.fill("#guess-input", ans)
                    page.click("#submit-btn")
                    page.wait_for_timeout(80)

                page.click("#give-up-btn")
                confirm_btn = page.locator(
                    "#fa-confirm-ok, #fa-confirm-yes, #confirm-modal-ok"
                ).first
                confirm_btn.wait_for(state="visible", timeout=5000)
                confirm_btn.click()
                page.wait_for_timeout(250)

                # Also ensure a missed breakdown row is present to verify --missed badge contrast
                page.evaluate(
                    """() => {
                        const row = document.getElementById('modal-rarity-row');
                        if (!row || !window.FootyEngineKit) return;
                        const existing = Array.from(row.querySelectorAll('tbody tr')).map((tr, i) => ({
                            name: 'Player ' + (i + 1),
                            label: 'Category ' + (i + 1),
                            weight: 20 + i * 10,
                            mostPopular: { name: 'Popular Star ' + (i + 1), weight: 85 },
                            rarestPossible: { name: 'Rare Gem ' + (i + 1), weight: 10 },
                        }));
                        existing.push({
                            name: null,
                            solved: false,
                            label: 'Missed Category',
                            mostPopular: { name: 'Top Pick', weight: 90 },
                            rarestPossible: { name: 'Hidden Gem', weight: 5 },
                        });
                        window.FootyEngineKit.renderModalRarityRow(row, {
                            rarityScore: 350,
                            rarityTierKey: 'rarity_tier_cult_hero',
                            rarityTier: 'Cult Hero',
                            rarestPick: { name: 'Player 1', weight: 20 },
                            pickBreakdown: existing,
                        });
                    }"""
                )
                page.wait_for_timeout(100)

                # 1. Run axe-core on #modal-rarity-row
                page.add_script_tag(content=axe_src)
                violations = page.evaluate(
                    """async () => {
                        const res = await axe.run('#modal-rarity-row', {
                            rules: { 'color-contrast': { enabled: true } }
                        });
                        return res.violations;
                    }"""
                )
                self.assertEqual(
                    len(violations),
                    0,
                    f"{mode_name} #modal-rarity-row axe violations: {json.dumps(violations, indent=2)}",
                )

                # 2. Verify composited contrast >= 4.5:1 on every rarity badge variant
                badge_styles = page.evaluate(
                    """() => {
                        const selectors = [
                            '.fa-rarity-badge',
                            '.fa-pick-rarity-badge--pick',
                            '.fa-pick-rarity-badge--popular',
                            '.fa-pick-rarity-badge--rarest',
                            '.fa-pick-rarity-badge--missed',
                        ];
                        return selectors.map(sel => {
                            const el = document.querySelector(sel);
                            if (!el) return { sel, found: false };
                            const cs = getComputedStyle(el);
                            return {
                                sel,
                                found: true,
                                color: cs.color,
                                bg: cs.backgroundColor,
                                hasSr: Boolean(el.querySelector('.fa-sr-only')),
                            };
                        });
                    }"""
                )
                for item in badge_styles:
                    self.assertTrue(
                        item["found"], f"{mode_name} missing badge selector {item['sel']}"
                    )
                    bg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(item["bg"]), base_rgb)
                    fg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(item["color"]), bg_rgb)
                    ratio = contrast_ratio(fg_rgb, bg_rgb)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"{mode_name} {item['sel']} contrast {ratio:.2f}:1 < 4.5:1 ({fg_rgb} on {bg_rgb})",
                    )
                    if item["sel"].startswith(".fa-pick-rarity-badge"):
                        self.assertTrue(
                            item["hasSr"],
                            f"{mode_name} {item['sel']} must include .fa-sr-only accessible text",
                        )

                # 2b. Verify #modal-rarity-breakdown starts collapsed in <details> and expands cleanly
                details_closed = page.evaluate(
                    "() => { const d = document.getElementById('modal-rarity-breakdown'); return Boolean(d && d.tagName === 'DETAILS' && !d.open); }"
                )
                self.assertTrue(
                    details_closed,
                    f"{mode_name} #modal-rarity-breakdown must start collapsed inside <details>",
                )
                page.locator("#modal-rarity-breakdown > summary").click()
                page.wait_for_function(
                    "() => Boolean(document.getElementById('modal-rarity-breakdown')?.open)",
                    timeout=2000,
                )

                # 3. Verify semantic table, inline benchmark names, keyboard focus ring & arrow-key scroll
                a11y_info = page.evaluate(
                    """() => {
                        const wrap = document.querySelector('#modal-rarity-breakdown .fa-rarity-breakdown-scroll');
                        const table = wrap && wrap.querySelector('table');
                        const caption = table && table.querySelector('caption.fa-sr-only');
                        const ths = table ? Array.from(table.querySelectorAll('thead th[scope="col"]')) : [];
                        const names = table ? Array.from(table.querySelectorAll('.fa-rarity-benchmark-name')).map(n => n.textContent.trim()).filter(Boolean) : [];
                        return {
                            hasWrap: Boolean(wrap),
                            tabindex: wrap ? wrap.getAttribute('tabindex') : null,
                            role: wrap ? wrap.getAttribute('role') : null,
                            ariaLabel: wrap ? wrap.getAttribute('aria-label') : null,
                            hasTable: Boolean(table),
                            hasCaption: Boolean(caption && caption.textContent.trim()),
                            thCount: ths.length,
                            inlineNameCount: names.length,
                            scrollable: wrap ? wrap.scrollHeight > wrap.clientHeight : false,
                        };
                    }"""
                )
                self.assertTrue(a11y_info["hasWrap"], f"{mode_name} missing scroll region")
                self.assertEqual(a11y_info["tabindex"], "0")
                self.assertEqual(a11y_info["role"], "region")
                self.assertTrue(bool(a11y_info["ariaLabel"]))
                self.assertTrue(a11y_info["hasTable"], f"{mode_name} missing semantic <table>")
                self.assertTrue(
                    a11y_info["hasCaption"], f"{mode_name} missing <caption class='fa-sr-only'>"
                )
                self.assertEqual(a11y_info["thCount"], 3)
                self.assertGreaterEqual(a11y_info["inlineNameCount"], 10)
                self.assertTrue(
                    a11y_info["scrollable"], f"{mode_name} breakdown should be scrollable"
                )

                # Focus scroll region via Tab key and verify :focus-visible outline + arrow-key scrolling
                for _ in range(12):
                    page.keyboard.press("Tab")
                    if page.evaluate(
                        "() => document.activeElement?.classList?.contains('fa-rarity-breakdown-scroll')"
                    ):
                        break
                focus_state = page.evaluate(
                    """() => {
                        const el = document.activeElement;
                        const cs = el ? getComputedStyle(el) : null;
                        return {
                            isScrollRegion: Boolean(el && el.classList && el.classList.contains('fa-rarity-breakdown-scroll')),
                            focusVisible: Boolean(el && el.matches(':focus-visible')),
                            outlineStyle: cs ? cs.outlineStyle : 'none',
                            outlineWidth: cs ? parseFloat(cs.outlineWidth) || 0 : 0,
                            scrollTop: el ? el.scrollTop : 0,
                        };
                    }"""
                )
                self.assertTrue(
                    focus_state["isScrollRegion"],
                    f"{mode_name} Tab key should reach .fa-rarity-breakdown-scroll",
                )
                self.assertTrue(
                    focus_state["focusVisible"],
                    f"{mode_name} .fa-rarity-breakdown-scroll should match :focus-visible on Tab",
                )
                self.assertNotEqual(focus_state["outlineStyle"], "none")
                self.assertGreaterEqual(focus_state["outlineWidth"], 2.0)

                scroll_before = focus_state["scrollTop"]
                page.keyboard.press("ArrowDown")
                page.wait_for_function(
                    "(prev) => document.activeElement && document.activeElement.scrollTop > prev",
                    arg=scroll_before,
                    timeout=2000,
                )
                scroll_after = page.evaluate("() => document.activeElement.scrollTop")
                self.assertGreater(
                    scroll_after,
                    scroll_before,
                    f"{mode_name} ArrowDown should scroll #modal-rarity-breakdown region",
                )

                # 4. Verify 320px viewport has zero horizontal page overflow
                page.set_viewport_size({"width": 320, "height": 640})
                page.wait_for_timeout(100)
                overflow = page.evaluate(
                    "() => ({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth })"
                )
                self.assertLessEqual(
                    overflow["scrollW"],
                    overflow["innerW"],
                    f"{mode_name} horizontal overflow at 320px: {overflow}",
                )
                guard.assert_no_errors(f"/games/anyone_but.html ({mode_name})")
            finally:
                ctx.close()

    def test_shared_cta_tokens_archive_badges_and_league_quiz_static_rules(self):
        """WCAG 2.2 SC 1.4.3: verify Editorial Light CTA tokens (resting & hover), Daily Sweep button, Back-in-Time status tokens, and 14 EN/ES league hub quiz surfaces."""
        white = hex_to_rgb("#ffffff")
        cta_start = hex_to_rgb("#047857")
        cta_end = hex_to_rgb("#065f46")
        self.assertGreaterEqual(contrast_ratio(white, cta_start), 4.5)
        self.assertGreaterEqual(contrast_ratio(white, cta_end), 4.5)

        # Hover filter: brightness(1.06) and brightness(1.1) on #047857 must stay >= 4.5:1
        for factor in (1.06, 1.1):
            brightened = tuple(min(255, round(c * factor)) for c in cta_start)
            self.assertGreaterEqual(
                contrast_ratio(white, brightened),
                4.5,
                f"#047857 at brightness({factor}) fell below 4.5:1",
            )

        # Dark-mode CTA tokens (#06120c on #00ff87..#00e676)
        dark_cta_text = hex_to_rgb("#06120c")
        self.assertGreaterEqual(contrast_ratio(dark_cta_text, hex_to_rgb("#00ff87")), 4.5)
        self.assertGreaterEqual(contrast_ratio(dark_cta_text, hex_to_rgb("#00e676")), 4.5)

        # High-contrast light & dark CTA tokens
        self.assertGreaterEqual(contrast_ratio(white, hex_to_rgb("#8c2d0b")), 4.5)
        self.assertGreaterEqual(contrast_ratio(hex_to_rgb("#0b0d0e"), hex_to_rgb("#f5793a")), 4.5)

        with open(os.path.join(PROJECT_ROOT, "games", "footy-ui.min.css"), encoding="utf-8") as f:
            min_css = f.read()
        with open(
            os.path.join(PROJECT_ROOT, "games", "footy-lobby-deferred.min.css"), encoding="utf-8"
        ) as f:
            lobby_deferred_min_css = f.read()

        self.assertRegex(
            min_css,
            r":root\{[^}]*--fa-cta-start:#047857;[^}]*--fa-cta-end:#065f46;[^}]*--fa-cta-rgb:4,120,87;[^}]*--fa-cta-text:#fff(?:fff)?\b",
            "games/footy-ui.min.css missing updated Editorial Light CTA tokens",
        )
        self.assertIn(
            r".bg-black\/25",
            min_css,
            "games/footy-ui.min.css missing .bg-black\\/25 light-mode bridge selector",
        )
        modal_chunk_paths = sorted(
            glob.glob(os.path.join(PROJECT_ROOT, "games", "chunks", "modal-*.js"))
        )
        self.assertTrue(
            modal_chunk_paths,
            "Expected compiled lazy modal chunk under games/chunks/modal-*.js",
        )
        with open(modal_chunk_paths[0], encoding="utf-8") as f:
            modal_chunk_js = f.read()
        self.assertRegex(
            modal_chunk_js,
            r"#fa-modal-share-scorecard-btn\.is-daily-sweep-primary\{[^}]*var\(--fa-cta-start\)[^}]*var\(--fa-cta-end\)[^}]*color:var\(--fa-cta-text\)!important",
            "games/chunks/modal-*.js must wire #fa-modal-share-scorecard-btn.is-daily-sweep-primary to CTA tokens",
        )
        lazy_chunk_parts = []
        for chunk_path in sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "chunks", "*.js"))):
            with open(chunk_path, encoding="utf-8") as cf:
                lazy_chunk_parts.append(cf.read())
        all_lazy_chunks_js = "\n".join(lazy_chunk_parts)
        for cls_name, token_name in (
            ("won", "--fa-positive-text"),
            ("partial", "--fa-partial-text"),
            ("loss", "--fa-error-text"),
            ("in_progress", "--fa-in-progress-text"),
        ):
            self.assertRegex(
                all_lazy_chunks_js,
                rf"\.fa-bit-status--{cls_name}\{{[^}}]*color:var\({token_name}(?:,|\))",
                f"games/chunks/*.js .fa-bit-status--{cls_name} must use {token_name}",
            )
            self.assertNotIn(
                f".fa-bit-status--{cls_name}{{",
                lobby_deferred_min_css,
                f"games/footy-lobby-deferred.min.css must not retain .fa-bit-status--{cls_name}",
            )

        with open(
            os.path.join(PROJECT_ROOT, "scripts", "build_league_quizzes.py"), encoding="utf-8"
        ) as f:
            quiz_builder_src = f.read()
        self.assertIn(
            '<details data-quiz-crawlable="true" class="rounded-xl border border-white/10 bg-surface-container px-4 py-1.5">',
            quiz_builder_src,
        )

        league_hub_paths = [
            "leagues/premier-league/index.html",
            "leagues/la-liga/index.html",
            "leagues/serie-a/index.html",
            "leagues/bundesliga/index.html",
            "leagues/ligue-1/index.html",
            "leagues/champions-league/index.html",
            "leagues/world-cup/index.html",
            "es/ligas/premier-league/index.html",
            "es/ligas/la-liga/index.html",
            "es/ligas/serie-a/index.html",
            "es/ligas/bundesliga/index.html",
            "es/ligas/ligue-1/index.html",
            "es/ligas/champions-league/index.html",
            "es/ligas/mundial/index.html",
        ]
        for rel_path in league_hub_paths:
            with open(os.path.join(PROJECT_ROOT, rel_path), encoding="utf-8") as f:
                html = f.read()
            m = re.search(r'<details\b[^>]*data-quiz-crawlable="true"[^>]*>', html)
            self.assertIsNotNone(m, f"{rel_path} missing crawlable quiz <details>")
            self.assertIn(
                "bg-surface-container", m.group(0), f"{rel_path} must use bg-surface-container"
            )
            self.assertNotIn("bg-black/25", m.group(0), f"{rel_path} must not use bg-black/25")

    def test_shared_cta_archive_badges_daily_sweep_and_league_quiz_playwright(self):
        """WCAG 2.2 SC 1.4.3: Playwright + axe-core verification on Editorial Light lobby CTAs/skip link, archive badges, dark Daily Sweep button, and EN/ES league hub quizzes."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()
        with open(axe_path, encoding="utf-8") as f:
            axe_src = f.read()

        def open_ctx(theme="light", contrast="normal"):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
                reduced_motion="reduce",
            )
            ctx.add_init_script(
                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                "localStorage.setItem('footy_consent', 'accepted');"
                "localStorage.setItem('footy_cookie_consent_v1', 'accepted');"
                "localStorage.setItem('footy_onboarding_done', '1');"
                "localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');"
                "localStorage.setItem('footy_rules_seen_top_transfers', '1');"
                f"localStorage.setItem('footy_theme', '{theme}');"
                f"localStorage.setItem('footy_contrast', '{contrast}');"
            )
            return ctx

        # 1. Editorial Light lobby: focused skip link + daily strip CTA
        ctx = open_ctx("light")
        try:
            page, guard = self._open_guarded_page(ctx)
            page.goto(f"http://127.0.0.1:{port}/", wait_until="domcontentloaded")
            page.wait_for_load_state("networkidle")
            page.keyboard.press("Tab")
            page.wait_for_timeout(120)

            cta_styles = page.evaluate(
                """() => {
                    const skip = document.querySelector('.fa-skip-link');
                    const cta = document.querySelector('.fa-daily-strip-cta');
                    return {
                        skipFocused: document.activeElement === skip,
                        skipColor: skip ? getComputedStyle(skip).color : null,
                        skipBg: skip ? getComputedStyle(skip).backgroundColor : null,
                        ctaColor: cta ? getComputedStyle(cta).color : null,
                        ctaBg: cta ? getComputedStyle(cta).backgroundColor : null,
                    };
                }"""
            )
            self.assertTrue(cta_styles["skipFocused"], "Tab must focus .fa-skip-link")
            skip_ratio = contrast_ratio(
                _parse_css_rgba(cta_styles["skipColor"])[:3],
                _parse_css_rgba(cta_styles["skipBg"])[:3],
            )
            self.assertGreaterEqual(skip_ratio, 4.5, f"Skip link contrast {skip_ratio:.2f}:1 < 4.5")
            cta_ratio = contrast_ratio(
                _parse_css_rgba(cta_styles["ctaColor"])[:3],
                _parse_css_rgba(cta_styles["ctaBg"])[:3],
            )
            self.assertGreaterEqual(
                cta_ratio, 4.5, f"Daily strip CTA contrast {cta_ratio:.2f}:1 < 4.5"
            )

            page.add_script_tag(content=axe_src)
            violations = page.evaluate(
                """async () => {
                    const res = await axe.run({ include: [['.fa-skip-link'], ['.fa-daily-strip-cta']] }, {
                        rules: { 'color-contrast': { enabled: true } }
                    });
                    return res.violations;
                }"""
            )
            self.assertEqual(violations, [], f"Lobby CTA/skip-link axe violations: {violations}")
            guard.assert_no_errors("/")
        finally:
            ctx.close()

        # 2. Archive status badges (Editorial Light & Dark) + Daily Sweep share button (Dark & Light)
        for theme in ("light", "dark"):
            ctx = open_ctx(theme)
            try:
                page, guard = self._open_guarded_page(ctx)
                page.goto(
                    f"http://127.0.0.1:{port}/games/top_transfers.html",
                    wait_until="domcontentloaded",
                )
                page.wait_for_load_state("networkidle")
                page.evaluate(
                    f"""() => {{
                        document.documentElement.setAttribute('data-theme', '{theme}');
                        const htp = document.getElementById('how-to-play-modal');
                        if (htp) htp.classList.add('hidden');
                        const main = document.querySelector('main');
                        if (main) main.inert = false;
                    }}"""
                )
                page.click("#give-up-btn")
                confirm_btn = page.locator(
                    "#fa-confirm-ok, #fa-confirm-yes, #confirm-modal-ok"
                ).first
                confirm_btn.wait_for(state="visible", timeout=5000)
                confirm_btn.click()
                page.locator("#modal-share-btn").wait_for(state="visible", timeout=10000)

                page.evaluate(
                    """() => {
                        const zone = document.getElementById('fa-modal-action-zone') || document.body;
                        let sweepBtn = document.getElementById('fa-modal-share-scorecard-btn');
                        if (!sweepBtn) {
                            sweepBtn = document.createElement('button');
                            sweepBtn.id = 'fa-modal-share-scorecard-btn';
                            sweepBtn.type = 'button';
                            sweepBtn.className = 'fa-modal-share-scorecard-btn is-daily-sweep-primary';
                            sweepBtn.textContent = 'SHARE DAILY SCORECARD';
                            zone.appendChild(sweepBtn);
                        }
                        const drawer = document.getElementById('fa-modal-secondary-drawer');
                        if (drawer) drawer.open = true;
                        const bit = document.getElementById('back-in-time-container');
                        if (bit) {
                            bit.classList.remove('hidden');
                            if (bit.parentElement) bit.parentElement.classList.remove('hidden');
                            bit.innerHTML = `
                                <a class="fa-bit-link fa-bit-link--won" href="#"><span>D1</span><span class="fa-bit-status fa-bit-status--won">Solved</span></a>
                                <a class="fa-bit-link fa-bit-link--partial" href="#"><span>D2</span><span class="fa-bit-status fa-bit-status--partial">Partial</span></a>
                                <a class="fa-bit-link fa-bit-link--in_progress" href="#"><span>D3</span><span class="fa-bit-status fa-bit-status--in_progress">In progress</span></a>
                                <a class="fa-bit-link fa-bit-link--loss" href="#"><span>D4</span><span class="fa-bit-status fa-bit-status--loss">Missed</span></a>
                            `;
                        }
                    }"""
                )
                page.wait_for_timeout(150)

                # Verify composited contrast on all 4 Back-in-Time status badges
                badge_info = page.evaluate(
                    """() => {
                        const statuses = ['won', 'partial', 'in_progress', 'loss'];
                        return statuses.map((s) => {
                            const el = document.querySelector(`.fa-bit-status--${s}`);
                            const cs = getComputedStyle(el);
                            const ancestors = [];
                            let p = el.parentElement;
                            while (p) {
                                ancestors.push(getComputedStyle(p).backgroundColor);
                                p = p.parentElement;
                            }
                            return { status: s, color: cs.color, bg: cs.backgroundColor, ancestors };
                        });
                    }"""
                )
                base_rgb = (248, 250, 252) if theme == "light" else (14, 14, 14)
                for item in badge_info:
                    bg_rgb = base_rgb
                    for anc_bg in reversed(item["ancestors"]):
                        rgba = _parse_css_rgba(anc_bg)
                        if rgba[3] > 0:
                            bg_rgb = _composite_rgba_over_rgb(rgba, bg_rgb)
                    pill_bg = _composite_rgba_over_rgb(_parse_css_rgba(item["bg"]), bg_rgb)
                    fg_rgb = _parse_css_rgba(item["color"])[:3]
                    ratio = contrast_ratio(fg_rgb, pill_bg)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"[{theme}] .fa-bit-status--{item['status']} contrast {ratio:.2f}:1 < 4.5",
                    )

                # Verify Daily Sweep share button color matches theme CTA token
                sweep_info = page.evaluate(
                    """() => {
                        const btn = document.getElementById('fa-modal-share-scorecard-btn');
                        const cs = getComputedStyle(btn);
                        return { color: cs.color, bgImage: cs.backgroundImage };
                    }"""
                )
                if theme == "dark":
                    self.assertEqual(sweep_info["color"], "rgb(2, 6, 23)")
                    self.assertIn("rgb(16, 185, 129)", sweep_info["bgImage"])
                else:
                    self.assertEqual(sweep_info["color"], "rgb(255, 255, 255)")
                    self.assertIn("rgb(4, 120, 87)", sweep_info["bgImage"])

                page.add_script_tag(content=axe_src)
                violations = page.evaluate(
                    """async () => {
                        const res = await axe.run({ include: [['#back-in-time-container']] }, {
                            rules: { 'color-contrast': { enabled: true } }
                        });
                        return res.violations;
                    }"""
                )
                self.assertEqual(
                    violations,
                    [],
                    f"[{theme}] #back-in-time-container axe violations: {violations}",
                )
                guard.assert_no_errors(f"/games/top_transfers.html ({theme})")
            finally:
                ctx.close()

        # 3. EN & ES league hub crawlable quiz summary
        for route in ("/leagues/premier-league/", "/es/ligas/premier-league/"):
            ctx = open_ctx("light")
            try:
                page, guard = self._open_guarded_page(ctx)
                page.goto(f"http://127.0.0.1:{port}{route}", wait_until="domcontentloaded")
                page.wait_for_load_state("networkidle")

                quiz_info = page.evaluate(
                    """() => {
                        const details = document.querySelector('details[data-quiz-crawlable="true"]');
                        const summary = details ? details.querySelector('summary') : null;
                        if (!details || !summary) return null;
                        const ds = getComputedStyle(details);
                        const ss = getComputedStyle(summary);
                        return { bg: ds.backgroundColor, color: ss.color };
                    }"""
                )
                self.assertIsNotNone(quiz_info, f"{route}: crawlable quiz details missing")
                quiz_bg = _composite_rgba_over_rgb(
                    _parse_css_rgba(quiz_info["bg"]), (255, 255, 255)
                )
                quiz_fg = _parse_css_rgba(quiz_info["color"])[:3]
                quiz_ratio = contrast_ratio(quiz_fg, quiz_bg)
                self.assertGreaterEqual(
                    quiz_ratio,
                    4.5,
                    f"{route} crawlable quiz summary contrast {quiz_ratio:.2f}:1 < 4.5",
                )

                page.add_script_tag(content=axe_src)
                violations = page.evaluate(
                    """async () => {
                        const res = await axe.run('details[data-quiz-crawlable="true"]', {
                            rules: { 'color-contrast': { enabled: true } }
                        });
                        return res.violations;
                    }"""
                )
                self.assertEqual(
                    violations, [], f"{route} crawlable quiz axe violations: {violations}"
                )
                guard.assert_no_errors(route)
            finally:
                ctx.close()

    def test_modal_input_resting_border_and_focus_visible_css_rules(self):
        """WCAG 2.2 SC 1.4.11 (G209) & SC 2.4.7 (G195): modal inputs use --fa-input-border-resting and visible :focus-visible outlines."""
        lb_path = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "leaderboard.css")
        modal_lb_card_path = os.path.join(
            PROJECT_ROOT, "src", "footy-ui", "css", "modal-leaderboard-card.css"
        )
        modals_path = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "modals.css")
        ch_path = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "challenge.css")

        with open(lb_path, encoding="utf-8") as f:
            lb_css = f.read()
        with open(modal_lb_card_path, encoding="utf-8") as f:
            modal_lb_card_css = f.read()
        with open(modals_path, encoding="utf-8") as f:
            modals_css = f.read()
        with open(ch_path, encoding="utf-8") as f:
            ch_css = f.read()

        # Read compiled co-located CSS from lazy ESM chunks
        def read_chunk_bundle(pattern, label):
            paths = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "chunks", pattern)))
            self.assertTrue(
                paths, f"Expected compiled chunk(s) matching games/chunks/{pattern} ({label})"
            )
            parts = []
            for p in paths:
                with open(p, encoding="utf-8") as fh:
                    parts.append(fh.read())
            return "\n".join(parts)

        lb_chunk_js = read_chunk_bundle("leaderboard-*.js", "leaderboard")
        ch_chunk_js = read_chunk_bundle("challenge-*.js", "challenge")
        shared_chunks_js = read_chunk_bundle("chunk-*.js", "shared modal css")

        # Verify resting border declarations in source CSS
        expected_source_blocks = [
            (
                "leaderboard.css (.fa-lb-search-input)",
                lb_css,
                r"\.fa-lb-search-input\s*\{([^}]*)\}",
            ),
            (
                "modal-leaderboard-card.css (.fa-lb-nick-input)",
                modal_lb_card_css,
                r"\.fa-lb-nick-input\s*\{([^}]*)\}",
            ),
            (
                "modals.css (#fa-challenge-name-input)",
                modals_css,
                r"#fa-challenge-name-input\s*\{([^}]*)\}",
            ),
            (
                "challenge.css (.fa-oc-input)",
                ch_css,
                r"\.fa-oc-input\s*\{([^}]*)\}",
            ),
            (
                "challenge.css (.fa-oc-url-input)",
                ch_css,
                r"\.fa-oc-url-input\s*\{([^}]*)\}",
            ),
        ]
        for label, css_text, pattern in expected_source_blocks:
            match = re.search(pattern, css_text)
            self.assertIsNotNone(match, f"{label}: rule block not found")
            body = match.group(1)
            self.assertIn(
                "border: 1px solid var(--fa-input-border-resting, #8a8a8a);",
                body,
                f"{label}: must use var(--fa-input-border-resting, #8a8a8a)",
            )
            self.assertNotIn(
                "--fa-border-default",
                body,
                f"{label}: must not regress to --fa-border-default",
            )
            self.assertNotIn(
                "--fa-border-subtle",
                body,
                f"{label}: must not regress to --fa-border-subtle",
            )
            self.assertNotIn(
                "!important",
                body,
                f"{label}: resting border must not use !important",
            )

        # Verify compiled minified rules in co-located lazy ESM chunks
        expected_chunk_blocks = [
            (
                "leaderboard chunk (.fa-lb-search-input)",
                lb_chunk_js,
                r"\.fa-lb-search-input\{([^}]*)\}",
            ),
            (
                "shared modal leaderboard card chunk (.fa-lb-nick-input)",
                shared_chunks_js,
                r"\.fa-lb-nick-input\{([^}]*)\}",
            ),
            (
                "shared modal chunk (#fa-challenge-name-input)",
                shared_chunks_js,
                r"#fa-challenge-name-input\{([^}]*)\}",
            ),
            (
                "challenge chunk (.fa-oc-input)",
                ch_chunk_js,
                r"\.fa-oc-input\{([^}]*)\}",
            ),
            (
                "challenge chunk (.fa-oc-url-input)",
                ch_chunk_js,
                r"\.fa-oc-url-input\{([^}]*)\}",
            ),
        ]
        for label, chunk_text, pattern in expected_chunk_blocks:
            match = re.search(pattern, chunk_text)
            self.assertIsNotNone(match, f"{label}: compiled rule block not found")
            body = match.group(1)
            self.assertRegex(
                body,
                r"border:1px solid var\(--fa-input-border-resting(?:,\s*#8a8a8a)?\)",
                f"{label}: must compile with var(--fa-input-border-resting)",
            )
            self.assertNotIn("--fa-border-default", body)
            self.assertNotIn("--fa-border-subtle", body)
            self.assertNotIn("!important", body)

        # Verify visible :focus-visible outlines (G195 / no F78) in compiled chunks
        focus_checks = [
            (
                "leaderboard chunk (.fa-lb-search-input)",
                lb_chunk_js,
                r"\.fa-lb-search-input:focus-visible\{([^}]*)\}",
            ),
            (
                "shared modal leaderboard card chunk (.fa-lb-nick-input)",
                shared_chunks_js,
                r"\.fa-lb-nick-input:focus-visible\{([^}]*)\}",
            ),
            (
                "shared modal chunk (#fa-challenge-name-input)",
                shared_chunks_js,
                r"#fa-challenge-name-input:focus-visible\{([^}]*)\}",
            ),
            (
                "challenge chunk (.fa-oc-input)",
                ch_chunk_js,
                r"\.fa-oc-input:focus-visible\{([^}]*)\}",
            ),
            (
                "challenge chunk (.fa-oc-url-input)",
                ch_chunk_js,
                r"\.fa-oc-url-input:focus-visible\{([^}]*)\}",
            ),
        ]
        for label, chunk_text, pattern in focus_checks:
            match = re.search(pattern, chunk_text)
            self.assertIsNotNone(match, f"{label}: missing :focus-visible rule matching {pattern}")
            body = match.group(1)
            self.assertIn("outline:2px solid", body)
            self.assertIn("outline-offset:2px", body)

        # Preserve invalid border override on .fa-oc-input in compiled challenge chunk
        self.assertRegex(
            ch_chunk_js,
            r"\.fa-oc-input\[aria-invalid=['\"]?true['\"]?\]\{border-color:var\(--fa-error-hex\)\}",
        )

    def test_modal_inputs_non_text_contrast_and_focus_states_playwright(self):
        """WCAG 2.2 SC 1.4.11: verify computed resting border contrast >= 3.0:1 and :focus-visible outlines on modal inputs in Light and Dark themes."""
        browser, port = self._require_browser()

        def assert_modal_input(page, selector, theme, label):
            resting = page.evaluate(
                """(sel) => {
                    const el = document.querySelector(sel);
                    if (!el) return null;
                    el.blur();
                    const cs = getComputedStyle(el);
                    const ancestors = [];
                    let p = el.parentElement;
                    while (p) {
                        ancestors.push(getComputedStyle(p).backgroundColor);
                        p = p.parentElement;
                    }
                    return {
                        borderColor: cs.borderTopColor,
                        borderWidth: cs.borderTopWidth,
                        bg: cs.backgroundColor,
                        ancestors,
                    };
                }""",
                selector,
            )
            self.assertIsNotNone(resting, f"[{theme}] {label} ({selector}) not found")
            self.assertNotEqual(
                resting["borderWidth"], "0px", f"[{theme}] {label} has 0px resting border"
            )

            base_rgb = (248, 250, 252) if theme == "light" else (14, 14, 14)
            parent_rgb = base_rgb
            for anc_bg in reversed(resting["ancestors"]):
                rgba = _parse_css_rgba(anc_bg)
                if rgba[3] > 0:
                    parent_rgb = _composite_rgba_over_rgb(rgba, parent_rgb)
            fill_rgb = _composite_rgba_over_rgb(_parse_css_rgba(resting["bg"]), parent_rgb)
            border_rgb = _composite_rgba_over_rgb(
                _parse_css_rgba(resting["borderColor"]), parent_rgb
            )

            ratio_fill = contrast_ratio(border_rgb, fill_rgb)
            ratio_parent = contrast_ratio(border_rgb, parent_rgb)
            self.assertGreaterEqual(
                ratio_fill,
                3.0,
                f"[{theme}] {label} resting border {border_rgb} vs fill {fill_rgb} "
                f"contrast {ratio_fill:.2f}:1 < 3.0:1",
            )
            self.assertGreaterEqual(
                ratio_parent,
                3.0,
                f"[{theme}] {label} resting border {border_rgb} vs parent {parent_rgb} "
                f"contrast {ratio_parent:.2f}:1 < 3.0:1",
            )

            # Verify keyboard :focus-visible outline (G195 / no F78)
            focused = page.evaluate(
                """(sel) => {
                    const el = document.querySelector(sel);
                    el.focus({ focusVisible: true });
                    const cs = getComputedStyle(el);
                    return {
                        outlineWidth: cs.outlineWidth,
                        outlineStyle: cs.outlineStyle,
                        matchesFocusVisible: el.matches(':focus-visible'),
                    };
                }""",
                selector,
            )
            if focused["matchesFocusVisible"]:
                outline_px = float(focused["outlineWidth"].replace("px", "") or "0")
                self.assertGreaterEqual(
                    outline_px,
                    2.0,
                    f"[{theme}] {label} expected >= 2px :focus-visible outline, got {focused['outlineWidth']}",
                )
                self.assertEqual(
                    focused["outlineStyle"],
                    "solid",
                    f"[{theme}] {label} expected solid :focus-visible outline",
                )
            page.evaluate(
                "(sel) => { const el = document.querySelector(sel); if (el) el.blur(); }", selector
            )

        for theme in ("light", "dark"):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                    "localStorage.setItem('footy_consent', 'accepted');"
                    "localStorage.setItem('footy_cookie_consent_v1', 'accepted');"
                    "localStorage.setItem('footy_onboarding_done', '1');"
                    "localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');"
                    "localStorage.setItem('footy_rules_seen_top_transfers', '1');"
                    f"localStorage.setItem('footy_theme', '{theme}');"
                )
                page, guard = self._open_guarded_page(ctx)

                # 1. Leaderboard modal inputs (#fa-lb-search-input, #fa-lb-nickname-input)
                page.goto(f"http://127.0.0.1:{port}/", wait_until="domcontentloaded")
                page.wait_for_load_state("networkidle")
                page.evaluate(
                    f"document.documentElement.setAttribute('data-theme', '{theme}');"
                    "window.FootyUI.openDailyLeaderboardModal();"
                )
                page.locator("#fa-lb-search-input").wait_for(state="visible", timeout=10000)
                page.wait_for_timeout(120)
                assert_modal_input(page, "#fa-lb-search-input", theme, "Leaderboard search")
                assert_modal_input(page, "#fa-lb-nickname-input", theme, "Leaderboard nickname")
                guard.assert_no_errors(f"/ leaderboard modal ({theme})")
                guard.clear()

                # 2. Post-Game modal inputs (#fa-challenge-name-input, .fa-modal-lb-card .fa-lb-nick-input)
                page.goto(
                    f"http://127.0.0.1:{port}/games/top_transfers.html",
                    wait_until="domcontentloaded",
                )
                page.wait_for_load_state("networkidle")
                page.evaluate(
                    f"""() => {{
                        document.documentElement.setAttribute('data-theme', '{theme}');
                        const htp = document.getElementById('how-to-play-modal');
                        if (htp) htp.classList.add('hidden');
                        const main = document.querySelector('main');
                        if (main) main.inert = false;
                    }}"""
                )
                page.click("#give-up-btn")
                confirm_btn = page.locator(
                    "#fa-confirm-ok, #fa-confirm-yes, #confirm-modal-ok"
                ).first
                confirm_btn.wait_for(state="visible", timeout=5000)
                confirm_btn.click()
                secondary_summary = page.locator("#fa-modal-secondary-summary")
                secondary_summary.wait_for(state="visible", timeout=10000)
                if not page.evaluate(
                    "() => Boolean(document.getElementById('fa-modal-secondary-drawer')?.open)"
                ):
                    secondary_summary.click()
                page.locator("#fa-challenge-name-input").wait_for(state="visible", timeout=10000)
                page.wait_for_timeout(120)
                assert_modal_input(
                    page, "#fa-challenge-name-input", theme, "Post-game challenge name"
                )
                assert_modal_input(
                    page,
                    ".fa-modal-lb-card .fa-lb-nick-input",
                    theme,
                    "Post-game leaderboard nickname",
                )

                # 3. Open Challenge modal create mode (#fa-oc-name-input / .fa-oc-input)
                page.evaluate(
                    "window.FootyUI.openOpenChallengeModal({ mode: 'create', gameId: 'top_transfers', puzzleNum: 1 });"
                )
                page.locator("#fa-oc-name-input").wait_for(state="visible", timeout=10000)
                page.wait_for_timeout(120)
                assert_modal_input(
                    page, "#fa-oc-name-input", theme, "Open Challenge name (.fa-oc-input)"
                )

                # Verify aria-invalid='true' overrides resting border with --fa-error-hex
                invalid_border = page.evaluate(
                    """() => {
                        const el = document.getElementById('fa-oc-name-input');
                        el.blur();
                        el.setAttribute('aria-invalid', 'true');
                        return getComputedStyle(el).borderTopColor;
                    }"""
                )
                expected_err_rgb = (185, 28, 28) if theme == "light" else (255, 77, 77)
                actual_err_rgb = tuple(round(c) for c in _parse_css_rgba(invalid_border)[:3])
                self.assertEqual(
                    actual_err_rgb,
                    expected_err_rgb,
                    f"[{theme}] .fa-oc-input[aria-invalid='true'] border {actual_err_rgb} != {expected_err_rgb}",
                )

                # 4. Open Challenge modal share mode (#fa-oc-share-url-input / .fa-oc-url-input)
                page.evaluate(
                    """() => {
                        window.FootyUI.openOpenChallengeModal({
                            mode: 'dashboard',
                            challenge: {
                                code: 'TEST01',
                                gameId: 'top_transfers',
                                puzzleNum: 1,
                                hostName: 'Alex',
                                entries: [{ name: 'Alex', score: 8, maxScore: 10, won: true, livesLeft: 2, solveMs: 42000, isHost: true }]
                            }
                        });
                    }"""
                )
                page.locator(".fa-oc-share-toggle").wait_for(state="visible", timeout=10000)
                page.evaluate(
                    """() => {
                        const toggle = document.querySelector('.fa-oc-share-toggle');
                        if (toggle && toggle.getAttribute('aria-expanded') !== 'true') {
                            toggle.click();
                        }
                        const drawer = document.querySelector('.fa-oc-share-drawer');
                        if (drawer) { drawer.hidden = false; drawer.classList.remove('hidden'); }
                    }"""
                )
                page.locator("#fa-oc-share-url-input").wait_for(state="visible", timeout=10000)
                page.wait_for_timeout(120)
                assert_modal_input(
                    page,
                    "#fa-oc-share-url-input",
                    theme,
                    "Open Challenge share URL (.fa-oc-url-input)",
                )
                guard.assert_no_errors(f"/games/top_transfers.html modals ({theme})")
            finally:
                ctx.close()

    def test_inline_body_links_have_persistent_underlines_static(self):
        """WCAG 2.2 SC 1.4.1: verify inline body links use underline underline-offset-2 and Tailwind emits the utility."""
        expected_links = {
            "marketing.html": [
                'href="mailto:press@playmaker.best" class="text-accent font-mono underline underline-offset-2"',
            ],
            os.path.join("es", "marketing.html"): [
                'href="mailto:press@playmaker.best" class="text-accent font-mono underline underline-offset-2"',
            ],
            "contact.html": [
                'href="report-bug.html" class="text-accent underline underline-offset-2 font-medium"',
                'href="report-bug.html" class="text-accent underline underline-offset-2"',
            ],
            os.path.join("es", "contact.html"): [
                'href="report-bug.html" class="text-accent underline underline-offset-2 font-medium"',
                'href="report-bug.html" class="text-accent underline underline-offset-2"',
            ],
        }
        for rel_path, snippets in expected_links.items():
            full_path = os.path.join(PROJECT_ROOT, rel_path)
            with open(full_path, encoding="utf-8") as f:
                html = f.read()
            for snippet in snippets:
                self.assertIn(
                    snippet,
                    html,
                    f"{rel_path} missing persistent underline snippet: {snippet}",
                )

        with open(os.path.join(PROJECT_ROOT, "tailwind.config.js"), encoding="utf-8") as f:
            tw_config = f.read()
        self.assertIn(
            "'./es/marketing.html'",
            tw_config,
            "tailwind.config.js must include './es/marketing.html' in content",
        )

        with open(os.path.join(PROJECT_ROOT, "games", "tailwind.min.css"), encoding="utf-8") as f:
            tw_css = f.read()
        self.assertIn(
            ".underline{text-decoration-line:underline}",
            tw_css,
            "games/tailwind.min.css missing .underline utility",
        )
        self.assertIn(
            ".underline-offset-2{text-underline-offset:2px}",
            tw_css,
            "games/tailwind.min.css missing .underline-offset-2 utility",
        )

    def test_inline_body_links_axe_zero_link_in_text_block_violations(self):
        """WCAG 2.2 SC 1.4.1: assert zero axe-core link-in-text-block violations on EN/ES marketing and contact pages in Light and Dark themes."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        route_selectors = {
            "/marketing.html": ['#press-contact p a[href="mailto:press@playmaker.best"]'],
            "/es/marketing.html": ['#press-contact p a[href="mailto:press@playmaker.best"]'],
            "/contact.html": ['main p a[href="report-bug.html"]'],
            "/es/contact.html": ['main p a[href="report-bug.html"]'],
        }

        for theme in ("light", "dark"):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    f"""
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme: '{theme}', contrast: 'default'}}));
                    """
                )
                page, guard = self._open_guarded_page(ctx)
                for route, selectors in route_selectors.items():
                    page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                    for sel in selectors:
                        styles = page.evaluate(
                            """(selector) => {
                                const els = Array.from(document.querySelectorAll(selector));
                                return els.map((el) => {
                                    const cs = getComputedStyle(el);
                                    return {
                                        text: el.textContent.trim(),
                                        decoration: cs.textDecorationLine,
                                        offset: cs.textUnderlineOffset,
                                    };
                                });
                            }""",
                            sel,
                        )
                        self.assertGreater(
                            len(styles),
                            0,
                            f"{route} ({theme}): expected inline link(s) matching {sel}",
                        )
                        for item in styles:
                            self.assertIn(
                                "underline",
                                item["decoration"],
                                f"{route} ({theme}) link '{item['text']}' missing persistent underline",
                            )
                            self.assertEqual(
                                item["offset"],
                                "2px",
                                f"{route} ({theme}) link '{item['text']}' expected text-underline-offset 2px, got {item['offset']}",
                            )

                    page.add_script_tag(path=axe_path)
                    violations = page.evaluate(
                        """async () => {
                            const res = await axe.run(document, {
                                runOnly: { type: 'rule', values: ['link-in-text-block'] }
                            });
                            return res.violations;
                        }"""
                    )
                    self.assertEqual(
                        violations,
                        [],
                        f"{route} ({theme}) axe-core link-in-text-block violations: {json.dumps(violations, indent=2)}",
                    )
                    guard.assert_no_errors(f"{route} ({theme})")
                    guard.clear()
            finally:
                ctx.close()

    def test_light_theme_hover_overrides_contrast(self):
        """WCAG 2.2 SC 1.4.3: verify hovered secondary/dismiss controls keep dark high-contrast text in Light/Light+HC and white text in Dark/Dark+HC with zero axe-core color-contrast violations."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()

        def set_theme_and_dismiss_htp(page, theme, contrast):
            page.evaluate(
                f"""() => {{
                    document.documentElement.setAttribute('data-theme', '{theme}');
                    if ('{contrast}' === 'high') {{
                        document.documentElement.setAttribute('data-contrast', 'high');
                    }} else {{
                        document.documentElement.removeAttribute('data-contrast');
                    }}
                    const htp = document.getElementById('how-to-play-modal');
                    if (htp) htp.classList.add('hidden');
                    document.querySelectorAll('[inert]').forEach((el) => {{ el.inert = false; }});
                }}"""
            )

        def hover_and_verify(page, selector, theme, contrast, label, expected_light_bg=None):
            loc = page.locator(selector).first
            loc.wait_for(state="visible", timeout=10000)
            loc.scroll_into_view_if_needed()
            loc.hover()
            expected_color = "rgb(15, 23, 42)" if theme == "light" else "rgb(255, 255, 255)"
            page.wait_for_function(
                """([sel, expected]) => {
                    const el = document.querySelector(sel);
                    return el && getComputedStyle(el).color === expected;
                }""",
                arg=[selector, expected_color],
                timeout=3000,
            )
            styles = page.evaluate(
                """(sel) => {
                    const el = document.querySelector(sel);
                    const cs = getComputedStyle(el);
                    let bgEl = el;
                    let bg = cs.backgroundColor;
                    while (bgEl && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) {
                        bgEl = bgEl.parentElement;
                        if (bgEl) bg = getComputedStyle(bgEl).backgroundColor;
                    }
                    return {
                        color: cs.color,
                        ownBg: cs.backgroundColor,
                        effectiveBg: bg,
                    };
                }""",
                selector,
            )
            self.assertEqual(
                styles["color"],
                expected_color,
                f"[{theme}+{contrast}] {label} ({selector}) hover color {styles['color']} != {expected_color}",
            )
            if theme == "light" and expected_light_bg is not None:
                self.assertEqual(
                    styles["ownBg"],
                    expected_light_bg,
                    f"[{theme}+{contrast}] {label} ({selector}) hover bg {styles['ownBg']} != {expected_light_bg}",
                )

            fg_rgb = _parse_css_rgba(styles["color"])[:3]
            bg_rgba = _parse_css_rgba(styles["effectiveBg"])
            base_surface = (255, 255, 255) if theme == "light" else (15, 23, 42)
            composited_bg = (
                _composite_rgba_over_rgb(bg_rgba, base_surface) if bg_rgba[3] < 1.0 else bg_rgba[:3]
            )
            ratio = contrast_ratio(fg_rgb, composited_bg)
            self.assertGreaterEqual(
                ratio,
                4.5,
                f"[{theme}+{contrast}] {label} ({selector}) hover contrast {ratio:.2f}:1 < 4.5:1 "
                f"(fg={styles['color']}, bg={styles['effectiveBg']})",
            )

            if not page.evaluate("() => typeof window.axe !== 'undefined'"):
                page.add_script_tag(path=axe_path)
            violations = page.evaluate(
                """async (sel) => {
                    const el = document.querySelector(sel);
                    const res = await axe.run(el, {
                        runOnly: { type: 'rule', values: ['color-contrast'] }
                    });
                    return res.violations;
                }""",
                selector,
            )
            self.assertEqual(
                violations,
                [],
                f"[{theme}+{contrast}] {label} ({selector}) axe-core color-contrast violations: "
                f"{json.dumps(violations, indent=2)}",
            )

        for theme, contrast in (
            ("light", "standard"),
            ("light", "high"),
            ("dark", "standard"),
            ("dark", "high"),
        ):
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    f"""
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme: '{theme}', contrast: '{contrast}'}}));
                    """
                )
                page, guard = self._open_guarded_page(ctx)

                # 1. /games/teammates.html: #give-up-btn, #modal-close-btn, #fa-feedback-close
                page.goto(
                    f"http://127.0.0.1:{port}/games/teammates.html",
                    wait_until="domcontentloaded",
                )
                page.wait_for_load_state("networkidle")
                set_theme_and_dismiss_htp(page, theme, contrast)
                hover_and_verify(
                    page,
                    "#give-up-btn",
                    theme,
                    contrast,
                    "/games/teammates.html #give-up-btn",
                    expected_light_bg="rgba(15, 23, 42, 0.08)",
                )

                # Verify solid .bg-accent and .bg-error hover:text-white buttons remain light
                if theme == "light":
                    solid_colors = page.evaluate(
                        """() => {
                            const results = {};
                            for (const cls of ['bg-accent', 'bg-error']) {
                                const btn = document.createElement('button');
                                btn.className = `${cls} text-white hover:text-white`;
                                btn.textContent = 'Solid';
                                document.body.appendChild(btn);
                                results[cls] = getComputedStyle(btn).color;
                                btn.remove();
                            }
                            return results;
                        }"""
                    )
                    for cls, col in solid_colors.items():
                        self.assertEqual(
                            col,
                            "rgb(255, 255, 255)",
                            f"[{theme}+{contrast}] .{cls}.text-white should retain white text, got {col}",
                        )

                # Open feedback modal and hover #fa-feedback-close
                fb_trigger = page.locator("#fa-feedback-trigger, .fa-feedback-trigger").first
                fb_trigger.click()
                page.locator("#fa-feedback-close").wait_for(state="visible", timeout=10000)
                hover_and_verify(
                    page,
                    "#fa-feedback-close",
                    theme,
                    contrast,
                    "/games/teammates.html #fa-feedback-close",
                )
                page.click("#fa-feedback-close")
                page.wait_for_timeout(120)
                page.evaluate(
                    "document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; })"
                )

                # Open result modal via #give-up-btn and hover #modal-close-btn
                page.click("#give-up-btn")
                confirm_btn = page.locator(
                    "#fa-confirm-ok, #fa-confirm-yes, #confirm-modal-ok"
                ).first
                confirm_btn.wait_for(state="visible", timeout=5000)
                confirm_btn.click()
                page.locator("#modal-close-btn").wait_for(state="visible", timeout=10000)
                hover_and_verify(
                    page,
                    "#modal-close-btn",
                    theme,
                    contrast,
                    "/games/teammates.html #modal-close-btn",
                    expected_light_bg="rgba(15, 23, 42, 0.12)",
                )
                guard.assert_no_errors(f"/games/teammates.html ({theme}+{contrast})")
                guard.clear()

                # 2. /games/more_or_less.html: #give-up-btn
                page.goto(
                    f"http://127.0.0.1:{port}/games/more_or_less.html",
                    wait_until="domcontentloaded",
                )
                page.wait_for_load_state("networkidle")
                set_theme_and_dismiss_htp(page, theme, contrast)
                hover_and_verify(
                    page,
                    "#give-up-btn",
                    theme,
                    contrast,
                    "/games/more_or_less.html #give-up-btn",
                    expected_light_bg="rgba(15, 23, 42, 0.08)",
                )
                guard.assert_no_errors(f"/games/more_or_less.html ({theme}+{contrast})")
                guard.clear()

                # 3. /games/player_chain.html: #skip-step-btn
                page.goto(
                    f"http://127.0.0.1:{port}/games/player_chain.html",
                    wait_until="domcontentloaded",
                )
                page.wait_for_load_state("networkidle")
                set_theme_and_dismiss_htp(page, theme, contrast)
                hover_and_verify(
                    page,
                    "#skip-step-btn",
                    theme,
                    contrast,
                    "/games/player_chain.html #skip-step-btn",
                    expected_light_bg="rgba(15, 23, 42, 0.08)",
                )
                guard.assert_no_errors(f"/games/player_chain.html ({theme}+{contrast})")
                guard.clear()
            finally:
                ctx.close()

            # 4. /index.html (fresh context without cookie consent): #fa-consent-decline
            consent_ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                consent_ctx.add_init_script(
                    f"""
                    localStorage.removeItem('playmaker_cookie_consent');
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme: '{theme}', contrast: '{contrast}'}}));
                    """
                )
                cpage, cguard = self._open_guarded_page(consent_ctx)
                cpage.goto(f"http://127.0.0.1:{port}/index.html", wait_until="domcontentloaded")
                cpage.wait_for_load_state("networkidle")
                set_theme_and_dismiss_htp(cpage, theme, contrast)
                hover_and_verify(
                    cpage,
                    "#fa-consent-decline",
                    theme,
                    contrast,
                    "/index.html #fa-consent-decline",
                )
                cguard.assert_no_errors(f"/index.html consent ({theme}+{contrast})")
            finally:
                consent_ctx.close()

    def test_archive_browser_contrast_focus_and_dialog_isolation(self):
        """Verify Archive Browser WCAG 2.2 AA contrast (>= 4.5:1) across all 4 themes, FootyDialog inert isolation, focus retention, and dimmed link Tab-order exclusion."""
        browser, port = self._require_browser()
        themes = [
            ("light", "normal"),
            ("dark", "normal"),
            ("light", "high"),
            ("dark", "high"),
        ]

        measure_js = """(selector) => {
            const el = document.querySelector(selector);
            if (!el) return null;
            const cs = getComputedStyle(el);
            const layers = [];
            let cur = el;
            while (cur && cur.nodeType === 1) {
                const bg = getComputedStyle(cur).backgroundColor;
                if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
                    layers.push(bg);
                }
                cur = cur.parentElement;
            }
            return { color: cs.color, layers };
        }"""

        def effective_bg(layers, theme):
            base = (15, 23, 42) if theme == "dark" else (255, 255, 255)
            for layer in reversed(layers):
                base = _composite_rgba_over_rgb(_parse_css_rgba(layer), base)
            return base

        for theme, contrast in themes:
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
                reduced_motion="reduce",
            )
            try:
                ctx.add_init_script(
                    f"""
                    localStorage.setItem('htp_seen_club_connect', '1');
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme: '{theme}', contrast: '{contrast}'}}));
                    localStorage.setItem('playmaker_cookie_consent', 'accepted');
                    """
                )
                page, guard = self._open_guarded_page(ctx)
                page.goto(
                    f"http://127.0.0.1:{port}/games/club_connect.html",
                    wait_until="domcontentloaded",
                )
                page.wait_for_load_state("networkidle")
                page.evaluate(
                    f"""() => {{
                        document.documentElement.dataset.theme = '{theme}';
                        if ('{contrast}' === 'high') document.documentElement.dataset.contrast = 'high';
                        else delete document.documentElement.dataset.contrast;
                        const st = new window.FootyUI.FootyStorage('club_connect', {{ dailyOnly: true }});
                        const today = window.FootyUI.getGamePuzzleNum('club_connect');
                        st.recordResult(today, true, 5, 5, true, 'win');
                        st.recordResult(today - 1, true, 5, 5, true, 'win');
                        st.recordResult(today - 2, false, 3, 5, true, 'partial');
                        st.recordResult(today - 3, false, 0, 5, true, 'loss');
                    }}"""
                )

                # Open Archive Browser via #puzzle-badge
                page.click("#puzzle-badge")
                page.locator("#fa-archive-dialog").wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    "() => Boolean(window.FootyUI?.FootyDialog?.isOpen?.())",
                    timeout=5000,
                )

                # Verify FootyDialog sibling inert isolation
                isolation = page.evaluate(
                    """() => {
                        const backdrop = document.getElementById('fa-archive-backdrop');
                        const skipIds = new Set(['fa-toast-container', 'fa-live-polite', 'fa-live-assertive']);
                        const skipTags = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);
                        const siblings = Array.from(document.body.children).filter(
                            (el) => el !== backdrop && !skipTags.has(el.tagName) && !skipIds.has(el.id)
                        );
                        const inertCount = siblings.filter(
                            (el) => el.inert || el.getAttribute('aria-hidden') === 'true'
                        ).length;
                        return { total: siblings.length, inertCount };
                    }"""
                )
                self.assertGreater(isolation["total"], 0)
                self.assertEqual(
                    isolation["inertCount"],
                    isolation["total"],
                    f"[{theme}+{contrast}] All background siblings must be inert/aria-hidden: {isolation}",
                )

                # Trigger jump validation error so .fa-ab-jerr is visible
                page.fill("#fa-ab-jump-input", "99999")
                page.click(".fa-ab-jbtn")
                page.locator(".fa-ab-jerr").wait_for(state="visible", timeout=3000)

                # Assert WCAG AA (>= 4.5:1) contrast on 4 visible calendar-view selectors
                for sel in (
                    ".fa-ab-sub",
                    ".fa-ab-jbtn",
                    '.fa-ab-pill[aria-pressed="true"]',
                    ".fa-ab-jerr",
                ):
                    info = page.evaluate(measure_js, sel)
                    self.assertIsNotNone(info, f"[{theme}+{contrast}] Missing selector {sel}")
                    bg_rgb = effective_bg(info["layers"], theme)
                    fg_rgb = _composite_rgba_over_rgb(_parse_css_rgba(info["color"]), bg_rgb)
                    ratio = contrast_ratio(fg_rgb, bg_rgb)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"[{theme}+{contrast}] {sel} contrast {ratio:.2f}:1 < 4.5:1 (fg={fg_rgb}, bg={bg_rgb})",
                    )

                # On light+normal, also verify focus retention and dimmed link Tab-order exclusion
                if theme == "light" and contrast == "normal":
                    page.focus('[data-ab-filter="unplayed"]')
                    page.keyboard.press("Enter")
                    focus_state = page.evaluate(
                        """() => {
                            const active = document.activeElement;
                            const dialog = document.getElementById('fa-archive-dialog');
                            const dimmed = Array.from(dialog.querySelectorAll('.fa-ab-cell--dim'));
                            return {
                                activeFilter: active?.getAttribute?.('data-ab-filter'),
                                inDialog: Boolean(dialog?.contains(active)),
                                dimmedCount: dimmed.length,
                                badTabIndex: dimmed.filter((el) => el.getAttribute('tabindex') !== '-1').length,
                                badAriaDisabled: dimmed.filter((el) => el.getAttribute('aria-disabled') !== 'true').length,
                            };
                        }"""
                    )
                    self.assertEqual(focus_state["activeFilter"], "unplayed")
                    self.assertTrue(focus_state["inDialog"])
                    self.assertGreater(focus_state["dimmedCount"], 0)
                    self.assertEqual(focus_state["badTabIndex"], 0)
                    self.assertEqual(focus_state["badAriaDisabled"], 0)

                    # Month navigation retains focus inside dialog (and moves to next button when prev disables)
                    page.focus('[data-ab-month="-1"]')
                    for _ in range(4):
                        disabled = page.evaluate(
                            "() => Boolean(document.querySelector('[data-ab-month=\"-1\"]')?.disabled)"
                        )
                        if disabled:
                            break
                        page.keyboard.press("Enter")
                    month_focus = page.evaluate(
                        """() => {
                            const active = document.activeElement;
                            const dialog = document.getElementById('fa-archive-dialog');
                            return {
                                inDialog: Boolean(dialog?.contains(active)),
                                monthAttr: active?.getAttribute?.('data-ab-month'),
                                prevDisabled: Boolean(dialog?.querySelector('[data-ab-month="-1"]')?.disabled),
                            };
                        }"""
                    )
                    self.assertTrue(month_focus["inDialog"])
                    self.assertTrue(month_focus["prevDisabled"])
                    self.assertEqual(month_focus["monthAttr"], "1")

                # Switch to List view + Solved filter on an unplayed mode to measure .fa-ab-empty contrast
                page.select_option("[data-ab-mode]", "teammates")
                page.click('[data-ab-filter="solved"]')
                page.click('[data-ab-view="list"]')
                page.locator(".fa-ab-empty").wait_for(state="visible", timeout=3000)
                empty_info = page.evaluate(measure_js, ".fa-ab-empty")
                self.assertIsNotNone(empty_info, f"[{theme}+{contrast}] Missing .fa-ab-empty")
                empty_bg = effective_bg(empty_info["layers"], theme)
                empty_fg = _composite_rgba_over_rgb(_parse_css_rgba(empty_info["color"]), empty_bg)
                empty_ratio = contrast_ratio(empty_fg, empty_bg)
                self.assertGreaterEqual(
                    empty_ratio,
                    4.5,
                    f"[{theme}+{contrast}] .fa-ab-empty contrast {empty_ratio:.2f}:1 < 4.5:1 (fg={empty_fg}, bg={empty_bg})",
                )

                # Escape closes modal, clears inert, and restores focus to #puzzle-badge
                page.keyboard.press("Escape")
                page.locator("#fa-archive-dialog").wait_for(state="detached", timeout=3000)
                after_close = page.evaluate(
                    """() => ({
                        isOpen: Boolean(window.FootyUI?.FootyDialog?.isOpen?.()),
                        inertCount: document.querySelectorAll('body > [inert]').length,
                        activeId: document.activeElement?.id || null,
                    })"""
                )
                self.assertFalse(after_close["isOpen"])
                self.assertEqual(after_close["inertCount"], 0)
                self.assertEqual(after_close["activeId"], "puzzle-badge")
                guard.assert_no_errors(f"/games/club_connect.html archive ({theme}+{contrast})")
            finally:
                ctx.close()

    def test_custom_studio_contrast_all_themes(self):
        """WCAG 2.2 SC 1.4.3: verify Custom Puzzle Studio (/play/create/) contrast >= 4.5:1 across all 4 themes."""
        browser, port = self._require_browser()

        themes = [
            ("light", "default", (248, 250, 252)),
            ("dark", "default", (15, 23, 42)),
            ("light", "high", (248, 250, 252)),
            ("dark", "high", (15, 23, 42)),
        ]

        def measure_contrast(page, selector, fallback_bg):
            info = page.evaluate(
                """(sel) => {
                    const el = document.querySelector(sel);
                    if (!el) return null;
                    const style = getComputedStyle(el);
                    const bgs = [];
                    let cur = el;
                    while (cur) {
                        bgs.push(getComputedStyle(cur).backgroundColor);
                        cur = cur.parentElement;
                    }
                    return { color: style.color, bgs };
                }""",
                selector,
            )
            self.assertIsNotNone(info, f"Missing element {selector} on /play/create/")
            bg = fallback_bg
            for bg_str in reversed(info["bgs"]):
                rgba = _parse_css_rgba(bg_str)
                if rgba[3] > 0:
                    bg = _composite_rgba_over_rgb(rgba, bg)
            fg = _composite_rgba_over_rgb(_parse_css_rgba(info["color"]), bg)
            return contrast_ratio(fg, bg), fg, bg

        for theme, contrast, fallback_bg in themes:
            label = f"/play/create/ ({theme}+{contrast})"
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
            )
            try:
                ctx.add_init_script(
                    f"""
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({{
                        essential: true, analytics: false, timestamp: Date.now()
                    }}));
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{
                        theme: '{theme}', contrast: '{contrast}'
                    }}));
                    """
                )
                page, guard = self._open_guarded_page(ctx)
                page.goto(f"http://127.0.0.1:{port}/play/create/", wait_until="networkidle")
                page.locator("#cps-validation-box.is-error").wait_for(
                    state="visible", timeout=10000
                )

                # 1. Validation error banner in initial empty/invalid state
                err_ratio, err_fg, err_bg = measure_contrast(
                    page, "#cps-validation-box.is-error", fallback_bg
                )
                self.assertGreaterEqual(
                    err_ratio,
                    4.5,
                    f"{label}: #cps-validation-box.is-error contrast {err_ratio:.2f}:1 < 4.5:1 "
                    f"(fg={err_fg}, bg={err_bg})",
                )

                # 2. Load example puzzle to verify valid state elements
                page.click("#cps-example-btn")
                page.locator("#cps-validation-box.is-ok").wait_for(state="visible", timeout=10000)
                page.locator(".cps-slot.is-verified .cps-slot-num").first.wait_for(
                    state="visible", timeout=10000
                )

                for selector in (
                    "#cps-copy-btn",
                    ".cps-slot.is-verified .cps-slot-num",
                    ".cps-preview-row-num",
                    ".cps-preview-toggle button[aria-pressed='false']",
                    "#cps-url-preview",
                ):
                    ratio, fg, bg = measure_contrast(page, selector, fallback_bg)
                    self.assertGreaterEqual(
                        ratio,
                        4.5,
                        f"{label}: {selector} contrast {ratio:.2f}:1 < 4.5:1 (fg={fg}, bg={bg})",
                    )

                # 3. Verify hover states on primary CTA, chip button, and secondary button
                for hover_sel in ("#cps-copy-btn", "#cps-example-btn", "#cps-test-play-btn"):
                    loc = page.locator(hover_sel).first
                    loc.scroll_into_view_if_needed()
                    loc.hover()
                    page.wait_for_timeout(180)
                    h_ratio, h_fg, h_bg = measure_contrast(page, hover_sel, fallback_bg)
                    self.assertGreaterEqual(
                        h_ratio,
                        4.5,
                        f"{label}: {hover_sel}:hover contrast {h_ratio:.2f}:1 < 4.5:1 "
                        f"(fg={h_fg}, bg={h_bg})",
                    )

                guard.assert_no_errors(label)
            finally:
                ctx.close()

    def test_modal_share_btn_cta_token_and_contrast_static(self):
        """WCAG 2.2 SC 1.4.3: verify default light #modal-share-btn uses #047857 / var(--fa-cta-start, #047857) in source & compiled modal chunk and meets >=4.5:1 across all four themes (resting & hover)."""
        css_path = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css", "modal-daily-progress.css")
        with open(css_path, encoding="utf-8") as f:
            modal_css = f.read()

        default_block = re.search(
            r"(?m)^\.fa-modal-share-actions\s*>\s*#modal-share-btn\s*\{([^}]+)\}",
            modal_css,
        )
        self.assertIsNotNone(
            default_block,
            "Missing default .fa-modal-share-actions > #modal-share-btn rule in modal-daily-progress.css",
        )
        block_body = default_block.group(1)
        self.assertRegex(
            block_body,
            r"background:\s*(?:var\(--fa-cta-start,\s*#047857\)|#047857)\s*!important",
            "Default light #modal-share-btn must use var(--fa-cta-start, #047857) or #047857",
        )
        self.assertNotIn(
            "#059669",
            block_body,
            "Default light #modal-share-btn must not regress to low-contrast #059669",
        )

        modal_chunk_paths = sorted(
            glob.glob(os.path.join(PROJECT_ROOT, "games", "chunks", "modal-*.js"))
        )
        self.assertTrue(
            modal_chunk_paths,
            "Expected compiled lazy modal chunk under games/chunks/modal-*.js",
        )
        with open(modal_chunk_paths[0], encoding="utf-8") as f:
            modal_chunk_js = f.read()
        self.assertRegex(
            modal_chunk_js,
            r"\.fa-modal-share-actions>#modal-share-btn\{[^}]*background:(?:var\(--fa-cta-start,#047857\)|#047857)!important",
            "Compiled games/chunks/modal-*.js must ship the compliant #modal-share-btn CTA token",
        )

        # Verify resting and hover (filter: brightness(1.06)) contrast across all four themes
        theme_palettes = [
            ("light", "#ffffff", "#047857"),
            ("dark", "#022c22", "#10b981"),
            ("light+high", "#ffffff", "#047857"),
            ("dark+high", "#020617", "#34d399"),
        ]
        for label, fg_hex, bg_hex in theme_palettes:
            fg_rgb = hex_to_rgb(fg_hex)
            bg_rgb = hex_to_rgb(bg_hex)
            rest_ratio = contrast_ratio(fg_rgb, bg_rgb)
            self.assertGreaterEqual(
                rest_ratio,
                4.5,
                f"[{label}] #modal-share-btn resting contrast {rest_ratio:.2f}:1 < 4.5:1",
            )
            hover_bg = tuple(min(255, round(c * 1.06)) for c in bg_rgb)
            hover_fg = tuple(min(255, round(c * 1.06)) for c in fg_rgb)
            hover_ratio = contrast_ratio(hover_fg, hover_bg)
            self.assertGreaterEqual(
                hover_ratio,
                4.5,
                f"[{label}] #modal-share-btn hover brightness(1.06) contrast {hover_ratio:.2f}:1 < 4.5:1",
            )

    def test_modal_share_btn_contrast_all_themes_playwright(self):
        """WCAG 2.2 SC 1.4.3: Playwright + axe-core check that #modal-share-btn meets >=4.5:1 at rest and on hover across Light, Dark, Light HC, and Dark HC."""
        browser, port = self._require_browser()
        axe_path = self._require_axe_path()
        with open(axe_path, encoding="utf-8") as f:
            axe_src = f.read()

        expected_bgs = {
            ("light", "normal"): (4, 120, 87),
            ("dark", "normal"): (16, 185, 129),
            ("light", "high"): (4, 120, 87),
            ("dark", "high"): (52, 211, 153),
        }

        for (theme, contrast), expected_bg in expected_bgs.items():
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
                reduced_motion="reduce",
            )
            try:
                ctx.add_init_script(
                    f"""
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('footy_consent', 'accepted');
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{theme: '{theme}', contrast: '{contrast}'}}));
                    """
                )
                page, guard = self._open_guarded_page(ctx)
                page.goto(
                    f"http://127.0.0.1:{port}/games/top_transfers.html",
                    wait_until="domcontentloaded",
                )
                page.wait_for_load_state("networkidle")
                page.evaluate(
                    f"""() => {{
                        document.documentElement.setAttribute('data-theme', '{theme}');
                        if ('{contrast}' === 'high') {{
                            document.documentElement.setAttribute('data-contrast', 'high');
                        }} else {{
                            document.documentElement.removeAttribute('data-contrast');
                        }}
                        const htp = document.getElementById('how-to-play-modal');
                        if (htp) htp.classList.add('hidden');
                        const main = document.querySelector('main');
                        if (main) main.inert = false;
                    }}"""
                )
                page.click("#give-up-btn")
                confirm_btn = page.locator(
                    "#fa-confirm-ok, #fa-confirm-yes, #confirm-modal-ok"
                ).first
                confirm_btn.wait_for(state="visible", timeout=5000)
                confirm_btn.click()
                page.locator("#modal-share-btn").wait_for(state="visible", timeout=10000)
                page.wait_for_timeout(120)

                rest_styles = page.evaluate(
                    """() => {
                        const el = document.getElementById('modal-share-btn');
                        const cs = getComputedStyle(el);
                        return { color: cs.color, bg: cs.backgroundColor, filter: cs.filter };
                    }"""
                )
                fg_rgb = _parse_css_rgba(rest_styles["color"])[:3]
                bg_rgb = _parse_css_rgba(rest_styles["bg"])[:3]
                self.assertEqual(
                    bg_rgb,
                    expected_bg,
                    f"[{theme}+{contrast}] unexpected #modal-share-btn background {bg_rgb}, expected {expected_bg}",
                )
                rest_ratio = contrast_ratio(fg_rgb, bg_rgb)
                self.assertGreaterEqual(
                    rest_ratio,
                    4.5,
                    f"[{theme}+{contrast}] #modal-share-btn resting contrast {rest_ratio:.2f}:1 < 4.5:1",
                )

                # Verify hover state contrast including CSS filter: brightness(...)
                page.hover("#modal-share-btn")
                page.wait_for_timeout(120)
                hover_styles = page.evaluate(
                    """() => {
                        const el = document.getElementById('modal-share-btn');
                        const cs = getComputedStyle(el);
                        return { color: cs.color, bg: cs.backgroundColor, filter: cs.filter };
                    }"""
                )
                h_fg = _parse_css_rgba(hover_styles["color"])[:3]
                h_bg = _parse_css_rgba(hover_styles["bg"])[:3]
                m_bright = re.search(r"brightness\(([\d.]+)\)", hover_styles["filter"] or "")
                if m_bright:
                    factor = float(m_bright.group(1))
                    h_fg = tuple(min(255, round(c * factor)) for c in h_fg)
                    h_bg = tuple(min(255, round(c * factor)) for c in h_bg)
                hover_ratio = contrast_ratio(h_fg, h_bg)
                self.assertGreaterEqual(
                    hover_ratio,
                    4.5,
                    f"[{theme}+{contrast}] #modal-share-btn hover contrast {hover_ratio:.2f}:1 < 4.5:1 "
                    f"(filter={hover_styles['filter']!r})",
                )

                # Verify axe-core color-contrast passes on #modal-share-btn
                page.add_script_tag(content=axe_src)
                violations = page.evaluate(
                    """async () => {
                        const res = await axe.run('#modal-share-btn', {
                            runOnly: { type: 'rule', values: ['color-contrast'] }
                        });
                        return res.violations;
                    }"""
                )
                self.assertEqual(
                    violations,
                    [],
                    f"[{theme}+{contrast}] axe color-contrast violations on #modal-share-btn: {violations}",
                )
                guard.assert_no_errors(
                    f"/games/top_transfers.html #modal-share-btn ({theme}+{contrast})"
                )
            finally:
                ctx.close()

    def test_streak_repair_cta_high_contrast_e2e(self):
        """Verify #stats-cal-repair-cta meets >= 4.5:1 WCAG AA contrast across all 4 themes in resting & hover states."""
        theme_overrides_path = os.path.join(
            PROJECT_ROOT, "src", "footy-ui", "css", "theme-overrides.css"
        )
        with open(theme_overrides_path, encoding="utf-8") as fh:
            theme_css = fh.read()
        repair_rule = re.search(
            r":root\[data-contrast=['\"]high['\"]\]\s*\.fa-cal-detail-cta\.is-repair[^{]*\{([^}]+)\}",
            theme_css,
        )
        self.assertIsNotNone(
            repair_rule,
            "theme-overrides.css must declare :root[data-contrast='high'] .fa-cal-detail-cta.is-repair",
        )
        self.assertIn(
            "var(--fa-accent-btn-text)",
            repair_rule.group(1),
            "High Contrast .fa-cal-detail-cta.is-repair must use var(--fa-accent-btn-text)",
        )
        self.assertNotIn(
            "#000000",
            repair_rule.group(1),
            "High Contrast .fa-cal-detail-cta.is-repair must not hardcode #000000",
        )
        self.assertRegex(
            theme_css,
            r":root\[data-contrast=['\"]high['\"]\]\s*\.fa-cal-detail-cta\.is-repair:hover",
            "theme-overrides.css must guard :hover on High Contrast .fa-cal-detail-cta.is-repair",
        )

        browser, port = self._require_browser()
        axe_path = self._require_axe_path()
        with open(axe_path, encoding="utf-8") as fh:
            axe_src = fh.read()

        ref_date = "2026-12-28"
        yesterday = "2026-12-27"
        two_days_ago = "2026-12-26"
        three_days_ago = "2026-12-25"

        modes = [
            ("light", "default"),
            ("dark", "default"),
            ("light", "high"),
            ("dark", "high"),
        ]

        for theme, contrast in modes:
            ctx = self._new_context(
                browser,
                viewport={"width": 1280, "height": 800},
                service_workers="block",
                reduced_motion="reduce",
            )
            try:
                ctx.add_init_script(
                    f"""
                    localStorage.setItem('playmaker_cookie_consent', 'granted');
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({{
                        essential: true, analytics: false, timestamp: Date.now()
                    }}));
                    localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{
                        theme: '{theme}', contrast: '{contrast}'
                    }}));
                    localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({{
                        current: 0,
                        best: 5,
                        lastPlayedDate: '{two_days_ago}',
                        freezes: 0,
                        maxFreezes: 2,
                        lastEarnedAtStreak: 0,
                        frozenDates: [],
                        repairedDates: [],
                        playedDates: ['{three_days_ago}', '{two_days_ago}'],
                        previousStreak: 5,
                    }}));
                    localStorage.setItem('footy_v2_top_transfers', JSON.stringify({{
                        played: 2,
                        won: 2,
                        streak: 0,
                        bestStreak: 2,
                        lastPlayedDate: '{two_days_ago}',
                        lastPuzzleNum: 153,
                        history: {{
                            152: {{ date: '{three_days_ago}', won: true, outcome: 'win', score: 5, maxScore: 5 }},
                            153: {{ date: '{two_days_ago}', won: true, outcome: 'win', score: 5, maxScore: 5 }},
                        }},
                    }}));
                    """
                )
                page, guard = self._open_guarded_page(ctx)
                page.goto(f"http://127.0.0.1:{port}/index.html", wait_until="networkidle")
                page.evaluate(
                    f"() => window.FootyUI?.openStatsModal?.('lobby', null, {{ view: 'calendar', referenceDate: '{ref_date}' }})"
                )
                day_btn = page.locator(f'button.fa-cal-cell[data-cal-date="{yesterday}"]')
                day_btn.wait_for(state="visible", timeout=8000)
                day_btn.click()
                cta = page.locator("#stats-cal-repair-cta")
                cta.wait_for(state="visible", timeout=5000)
                page.wait_for_timeout(120)

                rest = page.evaluate(
                    """() => {
                        const el = document.getElementById('stats-cal-repair-cta');
                        const cs = getComputedStyle(el);
                        return { color: cs.color, bg: cs.backgroundColor };
                    }"""
                )
                rest_ratio = contrast_ratio(
                    _parse_css_rgba(rest["color"])[:3],
                    _parse_css_rgba(rest["bg"])[:3],
                )
                self.assertGreaterEqual(
                    rest_ratio,
                    4.5,
                    f"[{theme}+{contrast}] #stats-cal-repair-cta resting contrast {rest_ratio:.2f}:1 < 4.5:1 "
                    f"(color={rest['color']}, bg={rest['bg']})",
                )

                cta.hover()
                page.wait_for_timeout(120)
                hov = page.evaluate(
                    """() => {
                        const el = document.getElementById('stats-cal-repair-cta');
                        const cs = getComputedStyle(el);
                        return { color: cs.color, bg: cs.backgroundColor };
                    }"""
                )
                hov_ratio = contrast_ratio(
                    _parse_css_rgba(hov["color"])[:3],
                    _parse_css_rgba(hov["bg"])[:3],
                )
                self.assertGreaterEqual(
                    hov_ratio,
                    4.5,
                    f"[{theme}+{contrast}] #stats-cal-repair-cta hover contrast {hov_ratio:.2f}:1 < 4.5:1 "
                    f"(color={hov['color']}, bg={hov['bg']})",
                )

                page.add_script_tag(content=axe_src)
                violations = page.evaluate(
                    """async () => {
                        const res = await axe.run('#stats-cal-repair-cta', {
                            runOnly: { type: 'rule', values: ['color-contrast'] }
                        });
                        return res.violations;
                    }"""
                )
                self.assertEqual(
                    violations,
                    [],
                    f"[{theme}+{contrast}] axe color-contrast violations on #stats-cal-repair-cta: {violations}",
                )
                guard.assert_no_errors(f"/index.html #stats-cal-repair-cta ({theme}+{contrast})")
            finally:
                ctx.close()


if __name__ == "__main__":
    unittest.main()

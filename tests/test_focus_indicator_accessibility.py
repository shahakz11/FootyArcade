"""
tests/test_focus_indicator_accessibility.py — WCAG 2.2 SC 2.4.7 / 1.4.11 / 2.4.13
==================================================================================
Validates:
1. :root in games/footy-ui.css declares `color-scheme: light` (and
   `:root[data-theme="dark"]` declares `color-scheme: dark`).
2. Shared zero-specificity-wrapped `:where(...):focus-visible` two-color ring
   (2px solid accent outline, 2px offset, `var(--fa-focus-ring-inner)` inner halo) without `outline: none` / `0`.
3. Element-qualified input focus rules (`input#guess-input:focus-visible`,
   `input.fa-feedback-input:focus-visible`) remain intact over Tailwind Play CDN.
4. Focusable shared classes (`.glass-card`, `.fa-var-btn`, `.fa-pwa-btn-install`,
   `.fa-suggestion-card`) do not use `transition: all`.
5. `@media (forced-colors: active)` preserves a visible 2px focus outline.
6. Headless Chromium Playwright keyboard-focus contrast audit reports 0 failures
   (< 3:1 contrast) across index.html, games/top_transfers.html,
   es/games/top_transfers.html, games/teammates.html, contact.html,
   trivia/index.html, and about.html.
"""

import http.server
import os
import re
import socketserver
import threading
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FOOTY_UI_CSS = os.path.join(PROJECT_ROOT, "games", "footy-ui.css")
FOOTY_UI_DEFERRED_CSS = os.path.join(PROJECT_ROOT, "games", "footy-ui-deferred.css")

AUDITED_ROUTES = [
    "/index.html",
    "/games/top_transfers.html",
    "/es/games/top_transfers.html",
    "/games/teammates.html",
    "/contact.html",
    "/trivia/index.html",
    "/about.html",
]


def parse_css_rgba(color_str):
    nums = [float(x) for x in re.findall(r"[\d.]+", color_str)]
    if len(nums) == 3:
        return (nums[0], nums[1], nums[2], 1.0)
    if len(nums) >= 4:
        return (nums[0], nums[1], nums[2], nums[3])
    return (0.0, 0.0, 0.0, 1.0)


def composite(fg_rgba, bg_rgb):
    r, g, b, a = fg_rgba
    br, bg, bb = bg_rgb
    return (
        round(r * a + br * (1.0 - a)),
        round(g * a + bg * (1.0 - a)),
        round(b * a + bb * (1.0 - a)),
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


class TestFocusIndicatorAccessibility(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        css_parts = []
        for path in (FOOTY_UI_CSS, FOOTY_UI_DEFERRED_CSS):
            with open(path, encoding="utf-8") as f:
                css_parts.append(f.read())
        css_dir = os.path.join(PROJECT_ROOT, "src", "footy-ui", "css")
        for fn in sorted(os.listdir(css_dir)):
            if fn.endswith(".css"):
                with open(os.path.join(css_dir, fn), encoding="utf-8") as f:
                    css_parts.append(f.read())
        cls.css = "\n".join(css_parts)

    def test_root_declares_dark_color_scheme(self):
        match = re.search(r":root\s*\{([^}]+)\}", self.css)
        self.assertIsNotNone(match, ":root block must exist in games/footy-ui.css")
        self.assertRegex(
            match.group(1),
            r"color-scheme\s*:\s*light\s*;",
            ":root must declare `color-scheme: light;`",
        )
        dark_match = re.search(r":root\[data-theme=['\"]?dark['\"]?\]\s*\{([^}]+)\}", self.css)
        self.assertIsNotNone(
            dark_match, ":root[data-theme='dark'] block must exist in games/footy-ui.css"
        )
        self.assertRegex(
            dark_match.group(1),
            r"color-scheme\s*:\s*dark\s*;",
            ":root[data-theme='dark'] must declare `color-scheme: dark;`",
        )

    def test_shared_focus_visible_two_color_ring_and_guardrails(self):
        rule_match = re.search(
            r":where\(\s*a\s*,\s*button\s*,\s*summary\s*,\s*input\s*,\s*select\s*,\s*textarea\s*,\s*\[tabindex\]:not\(\[tabindex=\"-1\"\]\)\s*\):focus-visible\s*\{([^}]+)\}",
            self.css,
        )
        self.assertIsNotNone(
            rule_match,
            'Shared :where(a, button, summary, input, select, textarea, [tabindex]:not([tabindex="-1"])):focus-visible rule must exist',
        )
        body = rule_match.group(1)
        self.assertIn(
            "outline: 2px solid rgb(var(--fa-accent-rgb, 4, 120, 87));",
            body,
            "Shared :focus-visible rule must set 2px solid accent outline",
        )
        self.assertRegex(
            body,
            r"outline-offset\s*:\s*2px\s*;",
            "Shared :focus-visible rule must set outline-offset: 2px",
        )
        self.assertRegex(
            body,
            r"box-shadow\s*:\s*0\s+0\s+0\s+2px\s+var\(--fa-focus-ring-inner\)\s*;",
            "Shared :focus-visible rule must set var(--fa-focus-ring-inner) inner separation halo",
        )

        # Guardrail: no rule in games/footy-ui.css may suppress focus outlines (Failure F78)
        css_no_comments = re.sub(r"/\*[\s\S]*?\*/", "", self.css)
        self.assertNotRegex(
            css_no_comments,
            r"\boutline\s*:\s*(?:none|0)(?:\s*!important)?\s*(?:;|\}|$)",
            "games/footy-ui.css must not remove outlines with `outline: none` or `outline: 0` (F78)",
        )

        # Element-qualified form input focus rules must remain preserved over Tailwind Play CDN / Forms
        self.assertIn("input#guess-input:focus-visible", self.css)
        self.assertIn("input.fa-feedback-input:focus-visible", self.css)
        self.assertIn("textarea.fa-manual-copy-textarea:focus-visible", self.css)

    def test_no_transition_all_on_focusable_shared_classes(self):
        focusable_classes = [
            ".glass-card",
            ".fa-var-btn",
            ".fa-pwa-btn-install",
            ".fa-suggestion-card",
        ]
        for cls_name in focusable_classes:
            pattern = re.escape(cls_name) + r"\s*\{([^}]+)\}"
            matches = list(re.finditer(pattern, self.css))
            self.assertTrue(
                matches,
                f"{cls_name} rule must exist in games/footy-ui.css or games/footy-ui-deferred.css",
            )
            for match in matches:
                self.assertNotRegex(
                    match.group(1),
                    r"transition\s*:\s*all\b",
                    f"{cls_name} must not use `transition: all` (interpolates focus outlines)",
                )

    def test_forced_colors_preserves_focus_outline(self):
        match = re.search(r"@media\s*\(forced-colors:\s*active\)\s*\{([\s\S]*?)\n\}", self.css)
        self.assertIsNotNone(match, "@media (forced-colors: active) block must exist")
        block = match.group(1)
        self.assertIn(":focus-visible", block, "forced-colors block must style :focus-visible")
        self.assertIn(
            "textarea.fa-manual-copy-textarea:focus-visible",
            block,
            "forced-colors block must style textarea.fa-manual-copy-textarea:focus-visible",
        )
        self.assertRegex(
            block,
            r"outline\s*:\s*2px\s+solid\s+(Highlight|CanvasText)\s*;",
            "forced-colors :focus-visible rule must preserve a 2px Highlight/CanvasText outline",
        )

    def test_playwright_keyboard_focus_contrast_audit(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright is not installed in this environment")

        class QuietHandler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=PROJECT_ROOT, **kwargs)

            def log_message(self, format, *args):
                pass

        httpd = socketserver.TCPServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        failures = []
        total_audited = 0

        try:
            with sync_playwright() as p:
                from tests._playwright_e2e_helpers import (
                    install_external_route_blocker,
                    open_guarded_page,
                )

                browser = p.chromium.launch(headless=True)
                context = browser.new_context(viewport={"width": 1280, "height": 800})
                install_external_route_blocker(context)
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
                page, guard = open_guarded_page(context)

                for route in AUDITED_ROUTES:
                    page.goto(f"http://127.0.0.1:{port}{route}", wait_until="domcontentloaded")
                    page.wait_for_timeout(400)

                    # 1. Verify html computes color-scheme: light (Playmaker Editorial Sports default)
                    color_scheme = page.evaluate(
                        "() => getComputedStyle(document.documentElement).colorScheme"
                    )
                    self.assertIn(
                        "light",
                        color_scheme,
                        f"{route}: expected html color-scheme to include 'light', got {color_scheme!r}",
                    )

                    # 2. Enter keyboard modality and audit every visible focusable control
                    page.keyboard.press("Tab")
                    controls = page.evaluate(
                        """() => {
                            const sel = [
                                'a[href]',
                                'button:not([disabled])',
                                'summary',
                                'input:not([type="hidden"]):not([disabled])',
                                'select:not([disabled])',
                                'textarea:not([disabled])',
                                '[tabindex]:not([tabindex="-1"])'
                            ].join(', ');
                            const nodes = Array.from(document.querySelectorAll(sel));
                            const results = [];
                            for (const el of nodes) {
                                const rect = el.getBoundingClientRect();
                                const baseStyle = getComputedStyle(el);
                                if (
                                    rect.width < 2 ||
                                    rect.height < 2 ||
                                    baseStyle.display === 'none' ||
                                    baseStyle.visibility === 'hidden' ||
                                    parseFloat(baseStyle.opacity) === 0
                                ) {
                                    continue;
                                }
                                el.focus({ focusVisible: true });
                                if (typeof el.getAnimations === 'function') {
                                    for (const anim of el.getAnimations()) {
                                        try { anim.finish(); } catch (_) {}
                                    }
                                }
                                const s = getComputedStyle(el);
                                const ancestors = [];
                                let cur = el.parentElement;
                                while (cur) {
                                    ancestors.push(getComputedStyle(cur).backgroundColor);
                                    cur = cur.parentElement;
                                }
                                results.push({
                                    tag: el.tagName.toLowerCase(),
                                    id: el.id || '',
                                    cls: (typeof el.className === 'string' ? el.className : '').slice(0, 80),
                                    matchesFocusVisible: el.matches(':focus-visible'),
                                    outlineStyle: s.outlineStyle,
                                    outlineWidth: s.outlineWidth,
                                    outlineColor: s.outlineColor,
                                    outlineOffset: s.outlineOffset,
                                    boxShadow: s.boxShadow,
                                    backgroundColor: s.backgroundColor,
                                    ancestors,
                                });
                            }
                            return results;
                        }"""
                    )

                    self.assertGreater(
                        len(controls),
                        0,
                        f"{route}: expected visible focusable controls",
                    )

                    for ctrl in controls:
                        if not ctrl["matchesFocusVisible"]:
                            continue
                        total_audited += 1
                        label = f"{route} <{ctrl['tag']}#{ctrl['id']}> ({ctrl['cls']})"

                        width_px = float(re.findall(r"[\d.]+", ctrl["outlineWidth"] or "0")[0])
                        if ctrl["outlineStyle"] == "none" or width_px < 1.5:
                            failures.append(
                                f"{label}: missing/thin outline ({ctrl['outlineWidth']} {ctrl['outlineStyle']})"
                            )
                            continue

                        parent_rgb = (248, 250, 252)  # #f8fafc canvas fallback
                        for bg_str in reversed(ctrl["ancestors"]):
                            rgba = parse_css_rgba(bg_str)
                            if rgba[3] > 0:
                                parent_rgb = composite(rgba, parent_rgb)

                        outline_rgb = composite(parse_css_rgba(ctrl["outlineColor"]), parent_rgb)
                        ratio_vs_parent = contrast_ratio(outline_rgb, parent_rgb)
                        if ratio_vs_parent < 3.0:
                            failures.append(
                                f"{label}: outline {outline_rgb} vs parent {parent_rgb} = {ratio_vs_parent:.2f}:1 (< 3.0:1)"
                            )

                    # 3. Verify Tailwind Play CDN does not override input#guess-input on games/teammates.html
                    if route == "/games/teammates.html":
                        page.evaluate(
                            """() => {
                                const el = document.getElementById('guess-input');
                                if (el) el.focus({ focusVisible: true });
                            }"""
                        )
                        page.wait_for_timeout(250)
                        tm_input = page.evaluate(
                            """() => {
                                const el = document.getElementById('guess-input');
                                if (!el) return null;
                                const s = getComputedStyle(el);
                                return {
                                    outlineWidth: s.outlineWidth,
                                    outlineStyle: s.outlineStyle,
                                    outlineColor: s.outlineColor,
                                    matchesFocusVisible: el.matches(':focus-visible'),
                                };
                            }"""
                        )
                        self.assertIsNotNone(
                            tm_input, "games/teammates.html must have #guess-input"
                        )
                        self.assertTrue(tm_input["matchesFocusVisible"])
                        self.assertEqual(tm_input["outlineWidth"], "2px")
                        self.assertEqual(tm_input["outlineStyle"], "solid")
                        tm_outline_rgb = tuple(
                            round(c) for c in parse_css_rgba(tm_input["outlineColor"])[:3]
                        )
                        self.assertGreaterEqual(
                            contrast_ratio(tm_outline_rgb, (248, 250, 252)),
                            3.0,
                            f"games/teammates.html #guess-input outline {tm_outline_rgb} contrast < 3:1",
                        )

                    guard.assert_no_errors(route)
                    guard.clear()

                # 4. Verify forced-colors: active preserves a visible 2px solid focus outline
                page.emulate_media(forced_colors="active")
                page.goto(f"http://127.0.0.1:{port}/index.html", wait_until="domcontentloaded")
                page.wait_for_timeout(300)
                page.keyboard.press("Tab")
                fc_info = page.evaluate(
                    """() => {
                        const el = document.querySelector('details summary');
                        if (!el) return null;
                        el.focus({ focusVisible: true });
                        const s = getComputedStyle(el);
                        return {
                            outlineWidth: s.outlineWidth,
                            outlineStyle: s.outlineStyle,
                            matchesFocusVisible: el.matches(':focus-visible'),
                        };
                    }"""
                )
                self.assertIsNotNone(fc_info)
                self.assertTrue(fc_info["matchesFocusVisible"])
                self.assertEqual(fc_info["outlineWidth"], "2px")
                self.assertEqual(fc_info["outlineStyle"], "solid")

                guard.assert_no_errors("/index.html forced-colors")
                context.close()
                browser.close()
        finally:
            httpd.shutdown()

        self.assertGreater(
            total_audited, 100, f"Expected >100 audited controls, got {total_audited}"
        )
        self.assertEqual(
            failures,
            [],
            f"Found {len(failures)} focus-visible contrast failures out of {total_audited} controls:\n"
            + "\n".join(failures[:20]),
        )

    def test_offline_pages_focus_visible_indicators(self):
        """WCAG 2.2 SC 2.4.7: verify offline.html and es/offline.html define and render :focus-visible rings on every link across all 4 modes."""
        offline_files = (
            ("offline.html", "/offline.html"),
            (os.path.join("es", "offline.html"), "/es/offline.html"),
        )

        # 1. Static CSS checks
        for rel_path, _route in offline_files:
            with open(os.path.join(PROJECT_ROOT, rel_path), encoding="utf-8") as f:
                html = f.read()

            style_match = re.search(r"<style>([\s\S]*?)</style>", html)
            self.assertIsNotNone(style_match, f"{rel_path} missing inline <style> block")
            style_css = style_match.group(1)

            self.assertNotRegex(
                style_css,
                r"\boutline\s*:\s*(?:none|0)(?:\s*!important)?\s*(?:;|\}|$)",
                f"{rel_path} must not suppress focus outlines",
            )
            for selector in (
                r"\.brand:focus-visible",
                r"\.lang-row\s+a:focus-visible",
                r"footer\s+a:focus-visible",
            ):
                rule_match = re.search(selector + r"\s*\{([^}]+)\}", style_css)
                self.assertIsNotNone(rule_match, f"{rel_path} missing {selector} rule")
                body = rule_match.group(1)
                self.assertIn("outline: 2px solid var(--accent);", body)
                self.assertIn("outline-offset: 2px;", body)
                self.assertIn("border-radius: 0.25rem;", body)

            footer_focus = re.search(r"footer\s+a:focus-visible\s*\{([^}]+)\}", style_css)
            self.assertIn("color: var(--accent);", footer_focus.group(1))
            self.assertIn("text-decoration: underline;", footer_focus.group(1))

            primary_focus = re.search(
                r"\.btn-primary:hover\s*,\s*\.btn-primary:focus-visible\s*\{([^}]+)\}", style_css
            )
            self.assertIsNotNone(
                primary_focus, f"{rel_path} missing .btn-primary:focus-visible rule"
            )
            self.assertIn("outline: 2px solid var(--focus-primary);", primary_focus.group(1))

        # 2. Live Playwright keyboard-focus audit across all 4 theme/contrast modes
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright is not installed in this environment")

        import json

        class QuietHandler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=PROJECT_ROOT, **kwargs)

            def log_message(self, format, *args):
                pass

        httpd = socketserver.TCPServer(("127.0.0.1", 0), QuietHandler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        modes = (
            ("dark", "default", (15, 23, 42), (248, 250, 252)),
            ("dark", "high", (15, 23, 42), (248, 250, 252)),
            ("light", "default", (248, 250, 252), (15, 23, 42)),
            ("light", "high", (248, 250, 252), (15, 23, 42)),
        )

        try:
            with sync_playwright() as p:
                from tests._playwright_e2e_helpers import (
                    install_external_route_blocker,
                    open_guarded_page,
                )

                browser = p.chromium.launch(headless=True)
                for theme, contrast, canvas_rgb, expected_primary_focus in modes:
                    prefs_json = json.dumps({"theme": theme, "contrast": contrast})
                    context = browser.new_context(
                        viewport={"width": 1280, "height": 800},
                        service_workers="block",
                    )
                    install_external_route_blocker(context)
                    context.add_init_script(
                        f"localStorage.setItem('footy_v2_display_prefs', {json.dumps(prefs_json)});"
                    )
                    try:
                        page, guard = open_guarded_page(context)
                        for _rel_path, route in offline_files:
                            page.goto(f"http://127.0.0.1:{port}{route}", wait_until="load")
                            page.keyboard.press("Tab")
                            controls = page.evaluate(
                                """() => {
                                    const nodes = Array.from(document.querySelectorAll('a[href], button:not([disabled])'));
                                    const out = [];
                                    for (const el of nodes) {
                                        const rect = el.getBoundingClientRect();
                                        const base = getComputedStyle(el);
                                        if (rect.width < 2 || rect.height < 2 || base.display === 'none' || base.visibility === 'hidden') {
                                            continue;
                                        }
                                        el.focus({ focusVisible: true });
                                        const s = getComputedStyle(el);
                                        const ancestors = [];
                                        let cur = el.parentElement;
                                        while (cur) {
                                            ancestors.push(getComputedStyle(cur).backgroundColor);
                                            cur = cur.parentElement;
                                        }
                                        out.push({
                                            tag: el.tagName.toLowerCase(),
                                            cls: el.className || '',
                                            inFooter: Boolean(el.closest('footer')),
                                            matchesFocusVisible: el.matches(':focus-visible'),
                                            outlineStyle: s.outlineStyle,
                                            outlineWidth: s.outlineWidth,
                                            outlineOffset: s.outlineOffset,
                                            outlineColor: s.outlineColor,
                                            textDecorationLine: s.textDecorationLine,
                                            ancestors,
                                        });
                                    }
                                    return out;
                                }"""
                            )
                            self.assertGreaterEqual(
                                len(controls),
                                6,
                                f"{route} ({theme}/{contrast}) expected at least 6 focusable controls",
                            )
                            for ctrl in controls:
                                label = f"{route} ({theme}/{contrast}) <{ctrl['tag']} class={ctrl['cls']!r}>"
                                self.assertTrue(
                                    ctrl["matchesFocusVisible"],
                                    f"{label} did not match :focus-visible",
                                )
                                self.assertEqual(
                                    ctrl["outlineStyle"], "solid", f"{label} outlineStyle"
                                )
                                self.assertEqual(
                                    ctrl["outlineWidth"], "2px", f"{label} outlineWidth"
                                )
                                self.assertEqual(
                                    ctrl["outlineOffset"], "2px", f"{label} outlineOffset"
                                )

                                parent_rgb = canvas_rgb
                                for bg_str in reversed(ctrl["ancestors"]):
                                    rgba = parse_css_rgba(bg_str)
                                    if rgba[3] > 0:
                                        parent_rgb = composite(rgba, parent_rgb)
                                outline_rgb = composite(
                                    parse_css_rgba(ctrl["outlineColor"]), parent_rgb
                                )
                                ratio = contrast_ratio(outline_rgb, parent_rgb)
                                self.assertGreaterEqual(
                                    ratio,
                                    3.0,
                                    f"{label}: outline {outline_rgb} vs parent {parent_rgb} = {ratio:.2f}:1 < 3.0:1",
                                )

                                if "btn-primary" in ctrl["cls"]:
                                    self.assertEqual(
                                        outline_rgb,
                                        expected_primary_focus,
                                        f"{label}: .btn-primary focus outline must stay var(--focus-primary)",
                                    )
                                if ctrl["inFooter"]:
                                    self.assertIn(
                                        "underline",
                                        ctrl["textDecorationLine"],
                                        f"{label}: footer a:focus-visible must be underlined",
                                    )
                            guard.assert_no_errors(f"{route} ({theme}/{contrast})")
                            guard.clear()
                    finally:
                        context.close()
                browser.close()
        finally:
            httpd.shutdown()

    def test_var_report_error_link_focus_indicator_e2e(self):
        """Verify #var-report-error-link renders a >= 2px visible outline across all 4 themes when focused via Tab."""
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright is not installed in this environment")

        import json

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
                from tests._playwright_e2e_helpers import (
                    install_external_route_blocker,
                    open_guarded_page,
                )

                browser = p.chromium.launch(headless=True)
                try:
                    for theme, contrast in (
                        ("light", "default"),
                        ("dark", "default"),
                        ("light", "high"),
                        ("dark", "high"),
                    ):
                        label = (
                            f"/games/top_transfers.html #var-report-error-link ({theme}/{contrast})"
                        )
                        context = browser.new_context(
                            viewport={"width": 1280, "height": 800},
                            service_workers="block",
                            reduced_motion="reduce",
                        )
                        try:
                            install_external_route_blocker(context)
                            context.route(
                                "**/macros/s/**",
                                lambda r: r.fulfill(
                                    status=200,
                                    content_type="application/json",
                                    body=json.dumps(
                                        {
                                            "status": "ok",
                                            "accepted": False,
                                            "reason": "Transfer fee did not rank inside the top 10.",
                                        }
                                    ),
                                ),
                            )
                            context.add_init_script(
                                f"""
                                localStorage.setItem('playmaker_cookie_consent', 'granted');
                                localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({{
                                    essential: true, analytics: false, timestamp: Date.now()
                                }}));
                                localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{
                                    theme: '{theme}', contrast: '{contrast}'
                                }}));
                                localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                                """
                            )
                            page, guard = open_guarded_page(context)
                            page.goto(
                                f"http://127.0.0.1:{port}/games/top_transfers.html",
                                wait_until="networkidle",
                            )
                            page.evaluate(
                                """() => {
                                    const htp = document.getElementById('how-to-play-modal');
                                    if (htp) htp.classList.add('hidden');
                                    window.FootyUI?.startVarReview?.({
                                        gameId: 'top_transfers',
                                        puzzleNum: 142,
                                        puzzleId: 'tt-142',
                                        guess: 'Luka Modric',
                                        theme: 'Real Madrid',
                                        context: 'Top 10 record transfers',
                                    });
                                }"""
                            )
                            page.wait_for_selector("#var-report-error-link", timeout=10000)
                            page.locator("#var-dismiss-btn").focus()
                            reached = False
                            for _ in range(5):
                                page.keyboard.press("Tab")
                                if page.evaluate(
                                    "() => document.activeElement?.id === 'var-report-error-link'"
                                ):
                                    reached = True
                                    break
                            self.assertTrue(
                                reached, f"{label}: Tab did not reach #var-report-error-link"
                            )
                            styles = page.evaluate(
                                """() => {
                                    const el = document.getElementById('var-report-error-link');
                                    const cs = getComputedStyle(el);
                                    return {
                                        matchesFocusVisible: el.matches(':focus-visible'),
                                        outlineStyle: cs.outlineStyle,
                                        outlineWidthPx: parseFloat(cs.outlineWidth) || 0,
                                    };
                                }"""
                            )
                            self.assertTrue(
                                styles["matchesFocusVisible"],
                                f"{label}: #var-report-error-link did not match :focus-visible",
                            )
                            self.assertNotEqual(
                                styles["outlineStyle"],
                                "none",
                                f"{label}: outlineStyle must not be 'none'",
                            )
                            self.assertGreaterEqual(
                                styles["outlineWidthPx"],
                                2.0,
                                f"{label}: outlineWidth {styles['outlineWidthPx']}px < 2px",
                            )
                            guard.assert_no_errors(label)
                        finally:
                            context.close()
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()

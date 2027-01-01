#!/usr/bin/env python3
"""
tests/test_text_spacing.py
==========================
Validates WCAG 2.2 SC 1.4.12 (Text Spacing) compliance across:
1. Shared fluid wrapping CSS rules (.fa-wrap-text, .fa-wrap-card-copy,
   .fa-wrap-club-name) and non-clipping .fa-outcome-badge rules in games/footy-ui.css.
2. Removal of line-clamp-* and truncate clipping in games/footy-lobby.js and
   templates (linem_up, transfer_destination, club_connect, player_chain).
3. Parity across compiled English/Spanish game pages and archive puzzles.
4. Live Playwright SC 1.4.12 measurements at 390x844 and 1280x800 across all
   12 core pages, archive spot-checks, and revealed game states.
"""

import functools
import http.server
import json
import os
import re
import socketserver
import threading
import unittest
from urllib.parse import urlsplit

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
_ARCHIVE_REWRITE_RE = re.compile(
    r"^/((?:es|pt)/)?games/([a-z0-9_-]+)_(?:d|p)\d+\.html$", re.IGNORECASE
)

SC_1_4_12_CSS = """
* {
    line-height: 1.5 !important;
    letter-spacing: 0.12em !important;
    word-spacing: 0.16em !important;
}
p {
    margin-bottom: 2em !important;
}
"""

CHECK_CLIPPING_JS = """
() => {
    const clipped = [];
    for (const el of document.querySelectorAll('body *')) {
        if (
            el.classList.contains('sr-only') ||
            el.classList.contains('fa-sr-only') ||
            el.closest('.sr-only, .fa-sr-only') ||
            (el.classList.contains('fa-skip-link') && !el.matches(':focus-visible'))
        ) {
            continue;
        }
        if (
            el.classList.contains('material-symbols-outlined') ||
            el.classList.contains('sr-only') ||
            el.classList.contains('fa-h1-mod')
        ) {
            continue;
        }
        const style = window.getComputedStyle(el);
        if (
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            style.opacity === '0'
        ) {
            continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        let hasDirectText = false;
        for (const node of el.childNodes) {
            if (node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0) {
                hasDirectText = true;
                break;
            }
        }
        if (!hasDirectText) continue;

        const clipsX =
            (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
            el.scrollWidth > el.clientWidth + 2;
        const clipsY =
            (style.overflowY === 'hidden' || style.overflowY === 'clip') &&
            el.scrollHeight > el.clientHeight + 2;
        const isClamped =
            Boolean(style.webkitLineClamp) &&
            style.webkitLineClamp !== 'none' &&
            style.webkitLineClamp !== '0';

        if (clipsX || clipsY || isClamped) {
            clipped.push({
                tag: el.tagName.toLowerCase(),
                id: el.id || '',
                classes: typeof el.className === 'string' ? el.className.slice(0, 120) : '',
                text: el.textContent.trim().slice(0, 60),
                scrollW: el.scrollWidth,
                clientW: el.clientWidth,
                scrollH: el.scrollHeight,
                clientH: el.clientHeight,
                clipsX,
                clipsY,
                isClamped,
            });
        }
    }
    return clipped;
}
"""

CORE_PAGES = (
    "/index.html",
    "/es/index.html",
    "/games/linem_up.html",
    "/games/transfer_destination.html",
    "/games/club_connect.html",
    "/games/player_chain.html",
    "/games/passport_fc.html",
    "/games/this_and_that.html",
    "/games/anyone_but.html",
    "/games/played_with.html",
    "/games/top_transfers.html",
    "/games/top_scorers.html",
)


def read_file(rel_path: str) -> str:
    with open(os.path.join(BASE_DIR, rel_path), encoding="utf-8") as f:
        return f.read()


class TestTextSpacing(unittest.TestCase):
    def test_footy_ui_css_fluid_wrapping_and_outcome_badge_rules(self):
        css = read_file("games/footy-ui.css")

        # Requirement 1: Shared fluid wrapping classes (Technique C36)
        for selector in (".fa-wrap-text", ".fa-wrap-card-copy", ".fa-wrap-club-name"):
            self.assertIn(selector, css, f"Missing {selector} in games/footy-ui.css")

        wrap_match = re.search(
            r"\.fa-wrap-text,\s*\.fa-wrap-card-copy,\s*\.fa-wrap-club-name\s*\{([^}]+)\}",
            css,
        )
        self.assertIsNotNone(wrap_match, "Shared .fa-wrap-* block missing")
        wrap_body = wrap_match.group(1)
        self.assertIn("overflow-wrap: anywhere", wrap_body)
        self.assertIn("white-space: normal", wrap_body)
        self.assertIn("min-width: 0", wrap_body)

        # Requirement 5: .fa-outcome-badge and .fa-outcome-badge__label wrap instead of clipping
        gameplay_css = read_file("games/footy-gameplay-deferred.css")
        badge_match = re.search(r"(?m)^\.fa-outcome-badge\s*\{([^}]+)\}", gameplay_css)
        self.assertIsNotNone(badge_match, ".fa-outcome-badge rule missing")
        badge_body = badge_match.group(1)
        self.assertNotIn("white-space: nowrap", badge_body)
        self.assertIn("white-space: normal", badge_body)

        label_match = re.search(r"(?m)^\.fa-outcome-badge__label\s*\{([^}]+)\}", gameplay_css)
        self.assertIsNotNone(label_match, ".fa-outcome-badge__label rule missing")
        label_body = label_match.group(1)
        self.assertNotIn("overflow: hidden", label_body)
        self.assertNotIn("text-overflow: ellipsis", label_body)
        self.assertIn("overflow-wrap: anywhere", label_body)
        self.assertIn("white-space: normal", label_body)
        self.assertIn("min-width: 0", label_body)

    def test_lobby_and_templates_remove_clamping_and_truncation(self):
        # Requirement 2: Lobby card descriptions
        lobby_js = read_file("games/footy-lobby.js")
        self.assertNotIn("line-clamp-3", lobby_js)
        self.assertGreaterEqual(lobby_js.count("fa-wrap-card-copy"), 1)
        # Every rendered card description uses fa-wrap-card-copy (fallback cards delegate to buildGameCard).
        self.assertRegex(
            lobby_js,
            r'class="[^"]*\bfa-wrap-card-copy\b[^"]*">\$\{game\.description\}</p>',
        )
        self.assertIn("buildGameCard(localizeGame(rawGame, lang), lang, copy)", lobby_js)

        # Requirement 3: Line 'Em Up template + engine
        linem_up = read_file("templates/linem_up_template.html") + read_file(
            "src/engines/linem_up.js"
        )
        self.assertNotIn("line-clamp-", linem_up)
        self.assertNotRegex(linem_up, r"\btruncate\b")
        self.assertIn('id="match-stadium" class="fa-wrap-text"', linem_up)
        self.assertIn('id="home-club-name"', linem_up)
        self.assertIn('id="away-club-name"', linem_up)
        self.assertGreaterEqual(linem_up.count("fa-wrap-club-name"), 2)
        self.assertGreaterEqual(linem_up.count("fa-wrap-text"), 7)

        # Requirement 4: Transfer Destination, Club Connect, Player Chain templates + engines
        transfer_dest = read_file("templates/transfer_destination_template.html") + read_file(
            "src/engines/transfer_destination.js"
        )
        self.assertNotIn("line-clamp-2", transfer_dest)
        self.assertGreaterEqual(transfer_dest.count("fa-wrap-club-name"), 2)

        club_connect = read_file("templates/club_connect_template.html") + read_file(
            "src/engines/club_connect.js"
        )
        self.assertNotRegex(club_connect, r'player-fee[^"]*truncate')
        self.assertIn("fa-wrap-text", club_connect)

        player_chain = read_file("templates/player_chain_template.html") + read_file(
            "src/engines/player_chain.js"
        )
        self.assertNotRegex(player_chain, r'id="revealed-target-name"[^>]*truncate')
        self.assertRegex(player_chain, r'id="revealed-target-name"[^>]*fa-wrap-text')

    def test_compiled_en_es_and_archive_pages_match_templates(self):
        # Requirement 6: Compiled EN, ES, and PT daily shell HTML pages (served for _d1.._d7 via rewrites) include template fixes and load engines
        for rel in (
            "games/linem_up.html",
            "es/games/linem_up.html",
            "pt/games/linem_up.html",
        ):
            html = read_file(rel)
            self.assertNotIn("line-clamp-", html, f"{rel} still contains line-clamp-*")
            self.assertNotRegex(html, r"\btruncate\b", f"{rel} still contains truncate")
            self.assertIn("fa-wrap-club-name", html, f"{rel} missing fa-wrap-club-name")
            self.assertIn("fa-wrap-text", html, f"{rel} missing fa-wrap-text")
            self.assertIn("engines/linem_up.min.js?v=", html)

        for rel in (
            "games/transfer_destination.html",
            "es/games/transfer_destination.html",
        ):
            html = read_file(rel)
            self.assertNotIn("line-clamp-2", html, f"{rel} still contains line-clamp-2")
            self.assertIn("engines/transfer_destination.min.js?v=", html)

        for rel in (
            "games/club_connect.html",
            "es/games/club_connect.html",
        ):
            html = read_file(rel)
            self.assertIn("engines/club_connect.min.js?v=", html)

        for rel in (
            "games/player_chain.html",
            "es/games/player_chain.html",
        ):
            html = read_file(rel)
            self.assertIn("fa-wrap-text", html, f"{rel} missing fa-wrap-text")
            self.assertIn("engines/player_chain.min.js?v=", html)

    def test_playwright_sc_1_4_12_zero_clipped_text(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright not installed")

        from tests._playwright_e2e_helpers import try_serve_puzzle_json

        class QuietHandler(http.server.SimpleHTTPRequestHandler):
            def do_GET(self):
                if try_serve_puzzle_json(self, urlsplit(self.path).path):
                    return
                super().do_GET()

            def translate_path(self, path: str) -> str:
                req_path = urlsplit(path).path
                m_arch = _ARCHIVE_REWRITE_RE.match(req_path)
                if m_arch:
                    disk_path = os.path.join(self.directory, req_path.lstrip("/"))
                    if not os.path.isfile(disk_path):
                        prefix = m_arch.group(1) or ""
                        gid = m_arch.group(2)
                        return super().translate_path(f"/{prefix}games/{gid}.html")
                return super().translate_path(path)

            def log_message(self, format, *args):
                pass

        handler = functools.partial(QuietHandler, directory=BASE_DIR)
        httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                try:
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    # 1. All 12 core pages at 390x844 and 1280x800
                    for width, height in ((390, 844), (1280, 800)):
                        ctx = browser.new_context(viewport={"width": width, "height": height})
                        try:
                            install_external_route_blocker(ctx)
                            ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                            )
                            page, guard = open_guarded_page(ctx)
                            for route in CORE_PAGES:
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}", wait_until="networkidle"
                                )
                                page.add_style_tag(content=SC_1_4_12_CSS)
                                page.wait_for_timeout(100)
                                clipped = page.evaluate(CHECK_CLIPPING_JS)
                                self.assertEqual(
                                    clipped,
                                    [],
                                    f"Clipped text on {route} at {width}x{height}: {json.dumps(clipped, indent=2)}",
                                )
                                guard.assert_no_errors(f"{route} at {width}x{height}")
                                guard.clear()
                        finally:
                            ctx.close()

                    # 2. Archive spot-checks & revealed states at 390x844
                    ctx = browser.new_context(viewport={"width": 390, "height": 844})
                    try:
                        install_external_route_blocker(ctx)
                        ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'granted');"
                        )
                        page, guard = open_guarded_page(ctx)

                        for archive_route in ("/games/linem_up_d1.html", "/games/linem_up_d3.html"):
                            page.goto(
                                f"http://127.0.0.1:{port}{archive_route}", wait_until="networkidle"
                            )
                            page.wait_for_selector("[data-player-id]")
                            page.add_style_tag(content=SC_1_4_12_CSS)
                            page.wait_for_timeout(100)
                            clipped = page.evaluate(CHECK_CLIPPING_JS)
                            self.assertEqual(
                                clipped,
                                [],
                                f"Clipped text on {archive_route} at 390x844: {json.dumps(clipped, indent=2)}",
                            )
                            guard.assert_no_errors(f"{archive_route} at 390x844")
                            guard.clear()

                        # Line 'Em Up revealed state (hints + give up)
                        page.goto(
                            f"http://127.0.0.1:{port}/games/linem_up.html", wait_until="networkidle"
                        )
                        page.wait_for_selector("[data-player-id]")
                        page.add_style_tag(content=SC_1_4_12_CSS)
                        page.evaluate(
                            "() => document.querySelectorAll('.slot-hint-btn').forEach(b => b.click())"
                        )
                        page.wait_for_timeout(100)
                        clipped_hints = page.evaluate(CHECK_CLIPPING_JS)
                        self.assertEqual(
                            clipped_hints,
                            [],
                            f"Clipped text in linem_up hints state: {json.dumps(clipped_hints, indent=2)}",
                        )
                        page.evaluate(
                            "() => { const b = document.getElementById('give-up-btn'); if (b) b.click(); }"
                        )
                        page.wait_for_timeout(150)
                        clipped_giveup = page.evaluate(CHECK_CLIPPING_JS)
                        self.assertEqual(
                            clipped_giveup,
                            [],
                            f"Clipped text in linem_up revealed state: {json.dumps(clipped_giveup, indent=2)}",
                        )
                        guard.assert_no_errors("/games/linem_up.html revealed state")
                        guard.clear()

                        # Transfer Destination revealed state
                        page.goto(
                            f"http://127.0.0.1:{port}/games/transfer_destination.html",
                            wait_until="networkidle",
                        )
                        page.add_style_tag(content=SC_1_4_12_CSS)
                        page.evaluate("""() => {
                            document.querySelectorAll('[id^="revealed-from-"], [id^="revealed-dest-"]').forEach(el => el.classList.remove('hidden'));
                            document.querySelectorAll('[id^="redacted-from-"], [id^="redacted-dest-"]').forEach(el => el.classList.add('hidden'));
                        }""")
                        page.wait_for_timeout(100)
                        clipped_td = page.evaluate(CHECK_CLIPPING_JS)
                        self.assertEqual(
                            clipped_td,
                            [],
                            f"Clipped text in transfer_destination revealed state: {json.dumps(clipped_td, indent=2)}",
                        )
                        guard.assert_no_errors("/games/transfer_destination.html revealed state")
                        guard.clear()

                        # Club Connect revealed state
                        page.goto(
                            f"http://127.0.0.1:{port}/games/club_connect.html",
                            wait_until="networkidle",
                        )
                        page.add_style_tag(content=SC_1_4_12_CSS)
                        page.evaluate("""() => {
                            if (typeof revealCard === 'function') {
                                for (let i = 0; i < 5; i++) revealCard(i);
                            }
                            if (typeof revealCardHint === 'function') {
                                for (let i = 0; i < 5; i++) revealCardHint(i, true);
                            }
                        }""")
                        page.wait_for_timeout(250)
                        clipped_cc = page.evaluate(CHECK_CLIPPING_JS)
                        self.assertEqual(
                            clipped_cc,
                            [],
                            f"Clipped text in club_connect revealed state: {json.dumps(clipped_cc, indent=2)}",
                        )
                        guard.assert_no_errors("/games/club_connect.html revealed state")
                        guard.clear()

                        # Player Chain revealed state
                        page.goto(
                            f"http://127.0.0.1:{port}/games/player_chain.html",
                            wait_until="networkidle",
                        )
                        page.add_style_tag(content=SC_1_4_12_CSS)
                        page.evaluate("""() => {
                            const el = document.getElementById('revealed-target-name');
                            if (el) {
                                const sec = el.closest('section');
                                if (sec) sec.classList.remove('hidden');
                                el.textContent = 'Pierre-Emerick Aubameyang';
                            }
                        }""")
                        page.wait_for_timeout(100)
                        clipped_pc = page.evaluate(CHECK_CLIPPING_JS)
                        self.assertEqual(
                            clipped_pc,
                            [],
                            f"Clipped text in player_chain revealed state: {json.dumps(clipped_pc, indent=2)}",
                        )
                        guard.assert_no_errors("/games/player_chain.html revealed state")
                    finally:
                        ctx.close()
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""
tests/test_responsive_reflow.py
===============================
Validates WCAG 2.2 SC 1.4.10 Reflow shared CSS rules in games/footy-ui.css,
template/lobby class wiring, and compiled English/Spanish HTML output.
"""

import http.server
import os
import re
import socketserver
import threading
import unittest
from urllib.parse import urlsplit

try:
    from playwright.sync_api import sync_playwright

    HAS_PLAYWRIGHT = True
except ImportError:
    HAS_PLAYWRIGHT = False

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def read_file(rel_path: str) -> str:
    with open(os.path.join(BASE_DIR, rel_path), encoding="utf-8") as f:
        return f.read()


_ARCHIVE_REWRITE_RE = re.compile(
    r"^/((?:es|pt)/)?games/([a-z0-9_-]+)_(?:d|p)\d+\.html$", re.IGNORECASE
)


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def do_GET(self):
        from tests._playwright_e2e_helpers import try_serve_puzzle_json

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


class _ThreadedHTTPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


class TestResponsiveReflow(unittest.TestCase):
    def test_footy_ui_css_reflow_rules(self):
        css = read_file("games/footy-ui.css")
        deferred_css = read_file("games/footy-ui-deferred.css")
        lobby_deferred_css = read_file("games/footy-lobby-deferred.css")
        gameplay_deferred_css = read_file("games/footy-gameplay-deferred.css")
        all_css = f"{css}\n{deferred_css}\n{lobby_deferred_css}\n{gameplay_deferred_css}"

        # Requirement 1: #fa-lives-bar wraps cleanly (WCAG Technique C31)
        lives_match = re.search(r"#fa-lives-bar\s*\{([^}]+)\}", css)
        self.assertIsNotNone(lives_match, "#fa-lives-bar rule missing")
        self.assertIn("flex-wrap: wrap", lives_match.group(1))
        self.assertIn("gap:", lives_match.group(1))

        # Requirement 2: .fa-leaderboard-table mobile reflow (WCAG Technique C32)
        self.assertIn("table.fa-leaderboard-table", all_css)
        self.assertIn("table-layout: fixed", all_css)
        self.assertIn("overflow-wrap: anywhere", all_css)
        self.assertIn(".fa-leaderboard-table .redacted-box", all_css)
        self.assertIn("max-width: 7rem", all_css)
        self.assertIn(".fa-leaderboard-table button:focus-visible", all_css)

        # Requirement 4: .fa-game-header mobile reflow
        self.assertIn("header.fa-game-header", css)
        self.assertIn(".fa-game-header-brand", css)
        self.assertIn(".fa-game-header-controls", css)
        self.assertIn(".fa-game-header-title", css)

        # Requirement 5: .fa-standings-stats fluid 3-column grid
        self.assertIn("div.fa-standings-stats", lobby_deferred_css)
        self.assertIn("grid-template-columns: repeat(3, minmax(0, 1fr))", lobby_deferred_css)
        self.assertIn("min-width: 0", all_css)

    def test_leaderboard_templates_and_compiled_pages(self):
        engine_js = read_file("games/footy-top10-engine.js")
        self.assertNotIn(
            "redacted-box w-28",
            engine_js,
            "games/footy-top10-engine.js still has fixed w-28 redacted bar",
        )
        self.assertIn(
            "redacted-box w-full max-w-[7rem]",
            engine_js,
            "games/footy-top10-engine.js missing fluid redacted bar",
        )

        for rel in (
            "templates/top_transfers_template.html",
            "templates/top_scorers_template.html",
            "games/top_transfers.html",
            "es/games/top_transfers.html",
            "games/top_scorers.html",
            "es/games/top_scorers.html",
        ):
            html = read_file(rel)
            self.assertIn("fa-leaderboard-table", html, f"{rel} missing .fa-leaderboard-table")
            self.assertNotIn("redacted-box w-28", html, f"{rel} still has fixed w-28 redacted bar")
            self.assertIn(
                "footy-top10-engine.min.js",
                html,
                f"{rel} missing shared footy-top10-engine.min.js include",
            )

        # Ensure Spanish table headers stayed localized during compilation
        es_transfers = read_file("es/games/top_transfers.html")
        self.assertIn(">Coste<", es_transfers)
        self.assertIn(">Acciones<", es_transfers)

        es_scorers = read_file("es/games/top_scorers.html")
        self.assertIn(">Goles<", es_scorers)
        self.assertIn(">Acciones<", es_scorers)

    def test_linem_up_header_classes(self):
        for rel in (
            "templates/linem_up_template.html",
            "games/linem_up.html",
            "es/games/linem_up.html",
        ):
            html = read_file(rel)
            if rel.startswith("templates/"):
                import fetch_daily

                html = fetch_daily.expand_template_partials(html, {"id": "linem_up"})
            self.assertIn("fa-game-header", html, f"{rel} missing .fa-game-header")
            self.assertIn("fa-game-header-brand", html, f"{rel} missing .fa-game-header-brand")
            self.assertIn("fa-game-header-title", html, f"{rel} missing .fa-game-header-title")
            self.assertIn(
                "fa-game-header-controls", html, f"{rel} missing .fa-game-header-controls"
            )

            # Mobile stacked scoreboard columns and badges
            self.assertIn(
                "flex-1 flex flex-col-reverse items-center text-center gap-1.5 sm:flex-row sm:justify-end sm:text-right sm:gap-3 min-w-0",
                html,
                f"{rel} missing stacked mobile home scoreboard column",
            )
            self.assertIn(
                "flex-1 flex flex-col items-center text-center gap-1.5 sm:flex-row sm:justify-start sm:text-left sm:gap-3 min-w-0",
                html,
                f"{rel} missing stacked mobile away scoreboard column",
            )
            for badge_id in (
                "home-formation-badge",
                "home-found-badge",
                "away-formation-badge",
                "away-found-badge",
            ):
                m = re.search(rf'id="{badge_id}"[^>]*class="([^"]+)"', html)
                self.assertIsNotNone(m, f"{rel} missing #{badge_id}")
                classes = m.group(1)
                self.assertNotIn(
                    "py-0.2", classes, f"{rel} #{badge_id} still has invalid py-0.2 padding"
                )
                self.assertIn(
                    "whitespace-nowrap", classes, f"{rel} #{badge_id} missing whitespace-nowrap"
                )
                self.assertIn("max-w-full", classes, f"{rel} #{badge_id} missing max-w-full")
                self.assertIn("py-0.5", classes, f"{rel} #{badge_id} missing py-0.5")

            # Shortened placeholder text
            rendered_html = html
            if rel.startswith("templates/"):
                from scripts.i18n_locale import render_template_i18n

                rendered_html = render_template_i18n(html, "en")
            if rel.startswith("es/"):
                self.assertIn(
                    'placeholder="Escribe un futbolista..."',
                    rendered_html,
                    f"{rel} missing shortened ES placeholder",
                )
            else:
                self.assertIn(
                    'placeholder="Type footballer name..."',
                    rendered_html,
                    f"{rel} missing shortened EN placeholder",
                )

    @unittest.skipUnless(HAS_PLAYWRIGHT, "playwright is not installed")
    def test_linem_up_mobile_scoreboard_and_placeholder_layout(self):
        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    routes = [
                        ("/games/linem_up.html", "Type footballer name..."),
                        ("/es/games/linem_up.html", "Escribe un futbolista..."),
                        ("/es/games/linem_up_d1.html", "Escribe un futbolista..."),
                    ]
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    for route, expected_placeholder in routes:
                        ctx = browser.new_context(
                            viewport={"width": 390, "height": 844},
                            service_workers="block",
                        )
                        try:
                            install_external_route_blocker(ctx)
                            ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'accepted');"
                            )
                            page, guard = open_guarded_page(ctx)
                            page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                            page.wait_for_selector("#match-header-card")

                            metrics = page.evaluate("""() => {
                                const rect = (id) => {
                                    const el = document.getElementById(id);
                                    const r = el.getBoundingClientRect();
                                    return {left: r.left, right: r.right, width: r.width, height: r.height};
                                };
                                const inp = document.getElementById('guess-input');
                                return {
                                    card: rect('match-header-card'),
                                    badges: {
                                        homeForm: rect('home-formation-badge'),
                                        homeFound: rect('home-found-badge'),
                                        awayForm: rect('away-formation-badge'),
                                        awayFound: rect('away-found-badge'),
                                    },
                                    placeholder: inp ? inp.placeholder : '',
                                };
                            }""")
                            guard.assert_no_errors(route)
                        finally:
                            ctx.close()

                        card = metrics["card"]
                        for name, badge in metrics["badges"].items():
                            self.assertGreaterEqual(
                                badge["left"],
                                card["left"],
                                f"{route} {name} overflows #match-header-card left edge",
                            )
                            self.assertLessEqual(
                                badge["right"],
                                card["right"],
                                f"{route} {name} overflows #match-header-card right edge",
                            )
                            self.assertLessEqual(
                                badge["height"],
                                24.0,
                                f"{route} {name} wrapped onto multiple lines (height={badge['height']})",
                            )
                        self.assertEqual(
                            metrics["placeholder"],
                            expected_placeholder,
                            f"{route} #guess-input placeholder mismatch",
                        )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()

    def test_lobby_standings_stats_classes(self):
        lobby_deferred_css = read_file("games/footy-lobby-deferred.css")
        self.assertIn("overflow-wrap: break-word", lobby_deferred_css)

        for rel in ("index.html", "es/index.html", "pt/index.html", "fetch_daily.py"):
            html = read_file(rel)
            match = re.search(
                r'class="([^"]*\bfa-standings-stats\b[^"]*\bfa-standings-stats-5\b[^"]*)"',
                html,
            )
            self.assertIsNotNone(match, f"{rel} missing .fa-standings-stats.fa-standings-stats-5")
            grid_classes = match.group(1).split()
            self.assertIn("w-full", grid_classes, f"{rel} standings grid missing w-full")
            self.assertNotIn(
                "shrink-0",
                grid_classes,
                f"{rel} standings grid must not use shrink-0",
            )
            self.assertNotIn(
                "md:w-auto",
                grid_classes,
                f"{rel} standings grid must not use md:w-auto",
            )
            section_match = re.search(
                r'<!-- Arcade Standings -->\s*<section class="([^"]+)">([\s\S]*?)</section>',
                html,
            )
            self.assertIsNotNone(section_match, f"{rel} missing Arcade Standings section")
            section_classes = section_match.group(1).split()
            self.assertIn("flex-col", section_classes, f"{rel} standings card missing flex-col")
            self.assertNotIn(
                "md:flex-row",
                section_classes,
                f"{rel} standings card must not use md:flex-row on outer section",
            )
            self.assertNotIn(
                "min-w-[100px]",
                section_match.group(2),
                f"{rel} standings tiles must use min-w-0 instead of min-w-[100px]",
            )

    @unittest.skipUnless(HAS_PLAYWRIGHT, "playwright is not installed")
    def test_lobby_standings_zero_overflow_across_locales_and_viewports(self):
        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    routes = ("/", "/es/", "/pt/")
                    viewports = (
                        (1280, 800),
                        (1024, 768),
                        (768, 1024),
                        (390, 844),
                    )
                    for route in routes:
                        for width, height in viewports:
                            ctx = browser.new_context(
                                viewport={"width": width, "height": height},
                                service_workers="block",
                            )
                            try:
                                install_external_route_blocker(ctx)
                                ctx.add_init_script(
                                    "localStorage.setItem('playmaker_cookie_consent', 'accepted');"
                                )
                                page, guard = open_guarded_page(ctx)
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}", wait_until="networkidle"
                                )
                                page.wait_for_selector("div.fa-standings-stats")

                                metrics = page.evaluate("""() => {
                                    const stats = document.querySelector('div.fa-standings-stats');
                                    const card = stats.closest('section.glass-card');
                                    const cardRect = card.getBoundingClientRect();
                                    const statsRect = stats.getBoundingClientRect();
                                    const tiles = Array.from(stats.children).map((el) => {
                                        const r = el.getBoundingClientRect();
                                        return { left: r.left, right: r.right, width: r.width };
                                    });
                                    return {
                                        innerWidth: window.innerWidth,
                                        scrollWidth: document.documentElement.scrollWidth,
                                        cardLeft: cardRect.left,
                                        cardRight: cardRect.right,
                                        statsLeft: statsRect.left,
                                        statsRight: statsRect.right,
                                        tiles,
                                    };
                                }""")
                                guard.assert_no_errors(f"{route}@{width}x{height}")
                            finally:
                                ctx.close()

                            label = f"{route}@{width}x{height}"
                            self.assertLessEqual(
                                metrics["scrollWidth"],
                                metrics["innerWidth"],
                                f"{label} document horizontal overflow: scrollWidth={metrics['scrollWidth']} > innerWidth={metrics['innerWidth']}",
                            )
                            self.assertGreaterEqual(
                                metrics["statsLeft"],
                                metrics["cardLeft"] - 0.5,
                                f"{label} .fa-standings-stats overflows card left edge",
                            )
                            self.assertLessEqual(
                                metrics["statsRight"],
                                metrics["cardRight"] + 0.5,
                                f"{label} .fa-standings-stats overflows card right edge",
                            )
                            self.assertEqual(
                                len(metrics["tiles"]),
                                5,
                                f"{label} expected 5 standings stat tiles",
                            )
                            for idx, tile in enumerate(metrics["tiles"]):
                                self.assertGreaterEqual(
                                    tile["left"],
                                    metrics["cardLeft"] - 0.5,
                                    f"{label} tile[{idx}] overflows card left edge",
                                )
                                self.assertLessEqual(
                                    tile["right"],
                                    metrics["cardRight"] + 0.5,
                                    f"{label} tile[{idx}] overflows card right edge",
                                )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()

    def test_shared_action_bar_and_intro_header_reflow_wiring(self):
        css = read_file("games/footy-ui.css")
        self.assertIn(
            ":is(#fa-lives-bar, #status-hud) div:has(> #fa-oc-lobby-btn)",
            css,
            "games/footy-ui.css missing broadened #fa-lives-bar / #status-hud wrapping rule",
        )
        self.assertNotIn(
            "#fa-lives-bar > div:first-child:has(#fa-oc-lobby-btn)",
            css,
            "games/footy-ui.css should not restrict action-bar wrapping to :first-child",
        )
        self.assertIn(
            "#pnp-trigger-btn",
            css,
            "games/footy-ui.css missing #pnp-trigger-btn mobile 44px touch target rule",
        )

        for rel in (
            "templates/linem_up_template.html",
            "games/linem_up.html",
            "es/games/linem_up.html",
        ):
            html = read_file(rel)
            self.assertIn(
                'class="flex flex-wrap items-center gap-2 sm:gap-3"',
                html,
                f"{rel} missing flex-wrap on #fa-lives-bar action group",
            )

        for rel in (
            "templates/more_or_less_template.html",
            "games/more_or_less.html",
            "es/games/more_or_less.html",
        ):
            html = read_file(rel)
            self.assertIn(
                '<div class="flex flex-wrap items-center gap-2">',
                html,
                f"{rel} missing flex-wrap on #status-hud action group",
            )

        for rel in (
            "templates/player_chain_template.html",
            "games/player_chain.html",
            "es/games/player_chain.html",
        ):
            html = read_file(rel)
            self.assertRegex(
                html,
                r'class="[^"]*\bfa-game-header-title\b[^"]*\bflex\s+flex-wrap\s+sm:flex-nowrap\s+items-center\s+justify-between\s+gap-2\b[^"]*"',
                f"{rel} missing responsive .fa-game-header-title wrapper on intro header",
            )
            self.assertIn(
                'class="flex flex-wrap items-center gap-2.5"',
                html,
                f"{rel} missing flex-wrap on #fa-lives-bar action group",
            )

    @unittest.skipUnless(HAS_PLAYWRIGHT, "playwright is not installed")
    def test_320px_reflow_and_touch_targets_on_affected_games(self):
        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    routes = [
                        "/games/club_connect.html",
                        "/games/linem_up.html",
                        "/es/games/linem_up.html",
                        "/games/more_or_less.html",
                        "/es/games/more_or_less.html",
                        "/games/player_chain.html",
                        "/es/games/player_chain.html",
                    ]
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    for route in routes:
                        is_more_or_less = "more_or_less" in route
                        expected_control_ids = (
                            (
                                "fa-header-more-btn",
                                "nav-back-btn",
                                "puzzle-badge",
                                "nav-front-btn",
                                "btn-more",
                                "btn-less",
                            )
                            if is_more_or_less
                            else (
                                "fa-lives-actions-btn",
                                "nav-back-btn",
                                "puzzle-badge",
                                "nav-front-btn",
                            )
                        )
                        ctx = browser.new_context(
                            viewport={"width": 320, "height": 667},
                            service_workers="block",
                        )
                        try:
                            install_external_route_blocker(ctx)
                            ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'accepted');"
                                "localStorage.setItem('footy_v2_club_connect_htp_seen', '1');"
                                "localStorage.setItem('footy_v2_linem_up_htp_seen', '1');"
                                "localStorage.setItem('footy_v2_player_chain_htp_seen', '1');"
                                "localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');"
                            )
                            page, guard = open_guarded_page(ctx)
                            page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                            page.wait_for_selector(
                                "#fa-header-more-btn"
                                if is_more_or_less
                                else "#fa-lives-actions-btn"
                            )

                            metrics = page.evaluate(
                                """(ids) => {
                                    const controls = {};
                                    for (const id of ids) {
                                        const el = document.getElementById(id);
                                        if (!el || el.classList.contains('hidden')) continue;
                                        const r = el.getBoundingClientRect();
                                        controls[id] = {
                                            left: r.left,
                                            right: r.right,
                                            width: r.width,
                                            height: r.height,
                                        };
                                    }
                                    const lb = document.getElementById('fa-lives-bar');
                                    return {
                                        scrollWidth: document.documentElement.scrollWidth,
                                        livesBarHeight: lb ? lb.getBoundingClientRect().height : null,
                                        controls,
                                    };
                                }""",
                                list(expected_control_ids),
                            )

                            menu_items = []
                            esc_restored = False
                            menu_dom_info = None
                            shift_tab_restored = False
                            tab_exit_info = None
                            trigger_diff_info = None
                            scroll_anchor_info = None
                            header_overflow_source_ids = []
                            if not is_more_or_less:
                                btn = page.locator("#fa-lives-actions-btn")
                                btn.click()
                                page.wait_for_selector("#fa-lives-actions-menu:not(.hidden)")
                                menu_dom_info = page.evaluate(
                                    """() => {
                                        const btn = document.getElementById('fa-lives-actions-btn');
                                        const menu = document.getElementById('fa-lives-actions-menu');
                                        return {
                                            parentId: menu?.parentElement?.id || '',
                                            immediatelyAfterBtn: btn?.nextElementSibling === menu,
                                        };
                                    }"""
                                )
                                trigger_diff_info = page.evaluate(
                                    """() => {
                                        const livesBtn = document.getElementById('fa-lives-actions-btn');
                                        const moreBtn = document.getElementById('fa-header-more-btn');
                                        return {
                                            livesAria: livesBtn?.getAttribute('aria-label') || '',
                                            moreAria: moreBtn?.getAttribute('aria-label') || '',
                                            livesPath: livesBtn?.querySelector('svg path')?.getAttribute('d') || '',
                                            morePath: moreBtn?.querySelector('svg path')?.getAttribute('d') || '',
                                        };
                                    }"""
                                )
                                menu_items = page.evaluate(
                                    """() => Array.from(document.querySelectorAll('#fa-lives-actions-menu [role="menuitem"]')).map((el) => {
                                        const r = el.getBoundingClientRect();
                                        const mat = el.querySelector('.material-symbols-outlined');
                                        return {
                                            sourceId: el.getAttribute('data-source-id') || '',
                                            matIcon: mat ? mat.textContent.trim() : '',
                                            left: r.left,
                                            right: r.right,
                                            width: r.width,
                                            height: r.height,
                                        };
                                    })"""
                                )
                                scroll_anchor_info = page.evaluate(
                                    """() => {
                                        const btn = document.getElementById('fa-lives-actions-btn');
                                        const menu = document.getElementById('fa-lives-actions-menu');
                                        const beforeGap = menu.getBoundingClientRect().top - btn.getBoundingClientRect().bottom;
                                        window.scrollTo(0, 150);
                                        const afterGap = menu.getBoundingClientRect().top - btn.getBoundingClientRect().bottom;
                                        window.scrollTo(0, 0);
                                        return { beforeGap, afterGap };
                                    }"""
                                )
                                page.keyboard.press("Escape")
                                esc_restored = page.evaluate(
                                    """() => document.activeElement?.id === 'fa-lives-actions-btn' && document.getElementById('fa-lives-actions-btn')?.getAttribute('aria-expanded') === 'false'"""
                                )

                                # Verify header overflow menu does not duplicate Open Challenge
                                page.locator("#fa-header-more-btn").click()
                                page.wait_for_selector("#fa-header-overflow-menu:not(.hidden)")
                                header_overflow_source_ids = page.evaluate(
                                    """() => Array.from(document.querySelectorAll('#fa-header-overflow-menu [role="menuitem"]')).map((el) => el.getAttribute('data-source-id') || '')"""
                                )
                                page.keyboard.press("Escape")

                                # Shift+Tab from first menuitem closes menu and restores focus to trigger
                                btn.click()
                                page.wait_for_selector("#fa-lives-actions-menu:not(.hidden)")
                                page.keyboard.press("Shift+Tab")
                                shift_tab_restored = page.evaluate(
                                    """() => {
                                        const menu = document.getElementById('fa-lives-actions-menu');
                                        const trigger = document.getElementById('fa-lives-actions-btn');
                                        return Boolean(
                                            menu?.classList.contains('hidden') &&
                                            trigger?.getAttribute('aria-expanded') === 'false' &&
                                            document.activeElement === trigger
                                        );
                                    }"""
                                )

                                # Tab past last menuitem closes menu and focuses a control in <main> (not BODY)
                                btn.click()
                                page.wait_for_selector("#fa-lives-actions-menu:not(.hidden)")
                                for _ in range(len(menu_items)):
                                    page.keyboard.press("Tab")
                                tab_exit_info = page.evaluate(
                                    """() => {
                                        const menu = document.getElementById('fa-lives-actions-menu');
                                        const trigger = document.getElementById('fa-lives-actions-btn');
                                        const active = document.activeElement;
                                        return {
                                            menuHidden: Boolean(menu?.classList.contains('hidden')),
                                            ariaExpanded: trigger?.getAttribute('aria-expanded'),
                                            activeTag: active?.tagName || '',
                                            activeId: active?.id || '',
                                            inMain: Boolean(active?.closest?.('main')),
                                        };
                                    }"""
                                )
                            else:
                                page.locator("#fa-header-more-btn").click()
                                page.wait_for_selector("#fa-header-overflow-menu:not(.hidden)")
                                header_overflow_source_ids = page.evaluate(
                                    """() => Array.from(document.querySelectorAll('#fa-header-overflow-menu [role="menuitem"]')).map((el) => el.getAttribute('data-source-id') || '')"""
                                )
                                page.keyboard.press("Escape")

                            guard.assert_no_errors(route)
                        finally:
                            ctx.close()

                        self.assertLessEqual(
                            metrics["scrollWidth"],
                            320,
                            f"{route} overflows 320px viewport (scrollWidth={metrics['scrollWidth']})",
                        )
                        if not is_more_or_less:
                            self.assertIsNotNone(metrics["livesBarHeight"])
                            self.assertLessEqual(
                                metrics["livesBarHeight"],
                                48.0,
                                f"{route} #fa-lives-bar exceeds 48px single-row cap ({metrics['livesBarHeight']}px)",
                            )
                            self.assertNotEqual(
                                trigger_diff_info["livesAria"],
                                trigger_diff_info["moreAria"],
                                f"{route} #fa-lives-actions-btn and #fa-header-more-btn share identical aria-label ({trigger_diff_info})",
                            )
                            self.assertNotEqual(
                                trigger_diff_info["livesPath"],
                                trigger_diff_info["morePath"],
                                f"{route} #fa-lives-actions-btn and #fa-header-more-btn share identical SVG icon path ({trigger_diff_info})",
                            )
                            self.assertNotIn(
                                "fa-open-challenge-btn",
                                header_overflow_source_ids,
                                f"{route} #fa-header-overflow-menu must not duplicate Open Challenge when #fa-lives-bar is present",
                            )
                            self.assertLessEqual(
                                abs(
                                    scroll_anchor_info["afterGap"] - scroll_anchor_info["beforeGap"]
                                ),
                                2.0,
                                f"{route} #fa-lives-actions-menu detached on 150px scroll ({scroll_anchor_info})",
                            )
                            self.assertLessEqual(
                                scroll_anchor_info["afterGap"],
                                8.0,
                                f"{route} #fa-lives-actions-menu drifted below #fa-lives-actions-btn after 150px scroll ({scroll_anchor_info})",
                            )
                            source_ids = {item["sourceId"] for item in menu_items}
                            self.assertTrue(
                                {"pnp-trigger-btn", "give-up-btn"}.issubset(source_ids),
                                f"{route} #fa-lives-actions-menu missing expected secondary actions: {source_ids}",
                            )
                            give_up_item = next(
                                (item for item in menu_items if item["sourceId"] == "give-up-btn"),
                                None,
                            )
                            self.assertIsNotNone(give_up_item)
                            self.assertEqual(
                                give_up_item["matIcon"],
                                "flag",
                                f"{route} Give Up menuitem must render flag icon (got {give_up_item})",
                            )
                        else:
                            for expected_id in (
                                "fa-open-challenge-btn",
                                "pnp-trigger-btn",
                                "give-up-btn",
                            ):
                                self.assertIn(
                                    expected_id,
                                    header_overflow_source_ids,
                                    f"{route} #fa-header-overflow-menu must keep {expected_id} when #fa-lives-bar is absent",
                                )
                        if not is_more_or_less:
                            self.assertTrue(
                                "fa-oc-lobby-btn" in source_ids
                                or "fa-open-challenge-btn" in source_ids,
                                f"{route} #fa-lives-actions-menu missing Open Challenge action: {source_ids}",
                            )
                            for item in menu_items:
                                self.assertGreaterEqual(item["height"], 44.0)
                                self.assertGreaterEqual(item["left"], 0.0)
                                self.assertLessEqual(item["right"], 320.0)
                            self.assertTrue(
                                esc_restored,
                                f"{route} Escape did not close #fa-lives-actions-menu and restore focus to #fa-lives-actions-btn",
                            )
                            self.assertEqual(
                                menu_dom_info["parentId"],
                                "fa-lives-bar",
                                f"{route} #fa-lives-actions-menu must mount inside #fa-lives-bar (got {menu_dom_info})",
                            )
                            self.assertTrue(
                                menu_dom_info["immediatelyAfterBtn"],
                                f"{route} #fa-lives-actions-menu must immediately follow #fa-lives-actions-btn",
                            )
                            self.assertTrue(
                                shift_tab_restored,
                                f"{route} Shift+Tab from first menuitem did not close #fa-lives-actions-menu and restore focus to #fa-lives-actions-btn",
                            )
                            self.assertTrue(
                                tab_exit_info["menuHidden"],
                                f"{route} Tab past last menuitem did not close #fa-lives-actions-menu ({tab_exit_info})",
                            )
                            self.assertEqual(
                                tab_exit_info["ariaExpanded"],
                                "false",
                                f"{route} Tab past last menuitem did not reset aria-expanded ({tab_exit_info})",
                            )
                            self.assertNotEqual(
                                tab_exit_info["activeTag"],
                                "BODY",
                                f"{route} Tab past last menuitem dropped focus to BODY ({tab_exit_info})",
                            )
                            self.assertTrue(
                                tab_exit_info["inMain"],
                                f"{route} Tab past last menuitem did not focus a control inside <main> ({tab_exit_info})",
                            )
                        for cid in expected_control_ids:
                            self.assertIn(
                                cid,
                                metrics["controls"],
                                f"{route} missing visible #{cid} at 320x640",
                            )
                            box = metrics["controls"][cid]
                            min_height = 44.0
                            self.assertGreaterEqual(
                                box["left"],
                                0.0,
                                f"{route} #{cid} clips left edge (left={box['left']})",
                            )
                            self.assertLessEqual(
                                box["right"],
                                320.0,
                                f"{route} #{cid} overflows 320px right edge (right={box['right']})",
                            )
                            self.assertGreaterEqual(
                                box["height"],
                                min_height,
                                f"{route} #{cid} height below {int(min_height)}px touch target ({box['height']}px)",
                            )
                            self.assertGreaterEqual(
                                box["width"],
                                44.0,
                                f"{route} #{cid} width below 44px touch target ({box['width']}px)",
                            )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()

    def test_hub_index_entity_grid_reflow_classes(self):
        tailwind_css = read_file("games/tailwind.min.css")
        self.assertIn(
            r"min-\[360px\]\:grid-cols-2",
            tailwind_css,
            "games/tailwind.min.css missing compiled min-[360px]:grid-cols-2 utility",
        )

        expected_grid_counts = {
            "leagues/index.html": 2,
            "es/ligas/index.html": 2,
            "guides/index.html": 1,
            "es/guias/index.html": 1,
        }
        card_pattern = re.compile(
            r'<a href="/(?:clubs|es/clubes|nations|es/selecciones)/[^"]+" '
            r'class="([^"]+)">'
            r'<span class="([^"]+)">[^<]+</span>'
            r'<span class="([^"]+)" aria-hidden="true">arrow_forward</span></a>'
        )
        for rel, expected_count in expected_grid_counts.items():
            html = read_file(rel)
            self.assertNotIn(
                'class="grid grid-cols-2 sm:grid-cols-4 gap-3"',
                html,
                f"{rel} still uses 2-column grid below 360px",
            )
            self.assertEqual(
                html.count("grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-4 gap-3"),
                expected_count,
                f"{rel} missing expected responsive entity hub grid wrapper count",
            )
            matches = card_pattern.findall(html)
            self.assertGreaterEqual(
                len(matches),
                16,
                f"{rel} expected at least 16 club/nation hub cards, found {len(matches)}",
            )
            for anchor_cls, label_cls, icon_cls in matches:
                self.assertIn("min-w-0", anchor_cls, f"{rel} entity card anchor missing min-w-0")
                self.assertIn("gap-2", anchor_cls, f"{rel} entity card anchor missing gap-2")
                self.assertIn("min-w-0", label_cls, f"{rel} entity card label missing min-w-0")
                self.assertIn(
                    "break-words", label_cls, f"{rel} entity card label missing break-words"
                )
                self.assertNotIn(
                    "truncate",
                    label_cls,
                    f"{rel} entity card label must not truncate club/nation names",
                )
                self.assertIn(
                    "shrink-0", icon_cls, f"{rel} entity card arrow icon missing shrink-0"
                )

    @unittest.skipUnless(HAS_PLAYWRIGHT, "playwright is not installed")
    def test_320px_reflow_on_hub_index_pages(self):
        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    routes = (
                        "/leagues/",
                        "/es/ligas/",
                        "/guides/",
                        "/es/guias/",
                    )
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    for route in routes:
                        for theme in ("light", "dark"):
                            ctx = browser.new_context(
                                viewport={"width": 320, "height": 568},
                                service_workers="block",
                            )
                            try:
                                install_external_route_blocker(ctx)
                                ctx.add_init_script(
                                    f"""
                                    localStorage.setItem('playmaker_cookie_consent', 'accepted');
                                    localStorage.setItem(
                                        'footy_v2_display_prefs',
                                        JSON.stringify({{theme: '{theme}', contrast: 'default'}})
                                    );
                                    """
                                )
                                page, guard = open_guarded_page(ctx)
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}", wait_until="networkidle"
                                )
                                page.wait_for_selector('a[href*="/clubs/"], a[href*="/es/clubes/"]')

                                metrics = page.evaluate(
                                    """() => {
                                        const links = Array.from(
                                            document.querySelectorAll(
                                                'a[href*="/clubs/"], a[href*="/es/clubes/"], a[href*="/nations/"], a[href*="/es/selecciones/"]'
                                            )
                                        );
                                        let maxRight = 0;
                                        let minLeft = Infinity;
                                        for (const a of links) {
                                            const r = a.getBoundingClientRect();
                                            maxRight = Math.max(maxRight, r.right);
                                            minLeft = Math.min(minLeft, r.left);
                                            for (const sp of a.querySelectorAll('span')) {
                                                const sr = sp.getBoundingClientRect();
                                                maxRight = Math.max(maxRight, sr.right);
                                                minLeft = Math.min(minLeft, sr.left);
                                            }
                                        }
                                        return {
                                            scrollWidth: document.documentElement.scrollWidth,
                                            cardCount: links.length,
                                            maxRight,
                                            minLeft,
                                        };
                                    }"""
                                )
                                guard.assert_no_errors(f"{route} ({theme})")
                            finally:
                                ctx.close()

                            self.assertLessEqual(
                                metrics["scrollWidth"],
                                320,
                                f"{route} ({theme}) overflows 320px viewport (scrollWidth={metrics['scrollWidth']})",
                            )
                            self.assertGreaterEqual(
                                metrics["cardCount"],
                                16,
                                f"{route} ({theme}) missing entity hub cards",
                            )
                            self.assertGreaterEqual(
                                metrics["minLeft"],
                                0.0,
                                f"{route} ({theme}) entity hub card clips left edge (minLeft={metrics['minLeft']})",
                            )
                            self.assertLessEqual(
                                metrics["maxRight"],
                                320.0,
                                f"{route} ({theme}) entity hub card overflows 320px right edge (maxRight={metrics['maxRight']})",
                            )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()

    def test_static_footer_social_reflow_guardrail_and_markup(self):
        css = read_file("games/footy-ui.css")
        tailwind_css = read_file("games/tailwind.min.css")

        guardrail_match = re.search(
            r"\.fa-footer-social,\s*footer div:has\(> \.fa-social-link\)\s*\{([^}]+)\}",
            css,
        )
        self.assertIsNotNone(
            guardrail_match,
            "games/footy-ui.css missing shared .fa-footer-social / footer div:has(> .fa-social-link) reflow guardrail",
        )
        guardrail_body = guardrail_match.group(1)
        self.assertIn("flex-wrap: wrap", guardrail_body)
        self.assertIn("max-width: 100%", guardrail_body)
        self.assertIn("row-gap: 0.5rem", guardrail_body)

        mobile_gap_match = re.search(
            r"@media\s*\(max-width:\s*640px\)\s*\{\s*\.fa-footer-social,\s*footer div:has\(> \.fa-social-link\)\s*\{([^}]+)\}",
            css,
            re.DOTALL,
        )
        self.assertIsNotNone(
            mobile_gap_match,
            "games/footy-ui.css missing @media (max-width: 640px) column-gap guardrail for footer social links",
        )
        self.assertIn("column-gap: 1rem", mobile_gap_match.group(1))

        for utility in (".flex-wrap{", ".gap-x-4{", ".gap-y-2{", r"sm\:gap-x-6"):
            self.assertIn(
                utility,
                tailwind_css,
                f"games/tailwind.min.css missing compiled {utility} utility",
            )

        expected_container = (
            'class="fa-footer-social flex flex-wrap items-center justify-center '
            'gap-x-4 gap-y-2 sm:gap-x-6 text-on-surface-variant"'
        )
        legacy_container = 'class="flex items-center justify-center gap-6 text-on-surface-variant"'
        for rel in (
            "contact.html",
            "es/contact.html",
            "report-bug.html",
            "es/report-bug.html",
            "about.html",
            "es/about.html",
        ):
            html = read_file(rel)
            self.assertIn(
                expected_container,
                html,
                f"{rel} missing .fa-footer-social wrapping container classes",
            )
            self.assertNotIn(
                legacy_container,
                html,
                f"{rel} still has unwrapped gap-6 footer social link container",
            )

    @unittest.skipUnless(HAS_PLAYWRIGHT, "playwright is not installed")
    def test_320px_reflow_on_static_footer_pages(self):
        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    routes = (
                        "/contact.html",
                        "/es/contact.html",
                        "/report-bug.html",
                        "/es/report-bug.html",
                        "/about.html",
                        "/es/about.html",
                    )
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    for route in routes:
                        for theme in ("light", "dark"):
                            ctx = browser.new_context(
                                viewport={"width": 320, "height": 568},
                                service_workers="block",
                            )
                            try:
                                install_external_route_blocker(ctx)
                                ctx.add_init_script(
                                    f"""
                                    localStorage.setItem('playmaker_cookie_consent', 'accepted');
                                    localStorage.setItem(
                                        'footy_v2_display_prefs',
                                        JSON.stringify({{theme: '{theme}', contrast: 'default'}})
                                    );
                                    """
                                )
                                page, guard = open_guarded_page(ctx)
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}", wait_until="networkidle"
                                )
                                page.wait_for_selector("footer .fa-social-link")

                                metrics = page.evaluate(
                                    """() => {
                                        const links = Array.from(
                                            document.querySelectorAll('footer .fa-social-link')
                                        ).map((el) => {
                                            const r = el.getBoundingClientRect();
                                            const cs = getComputedStyle(el);
                                            return {
                                                ariaLabel: el.getAttribute('aria-label') || '',
                                                visible: cs.display !== 'none' && cs.visibility !== 'hidden',
                                                left: r.left,
                                                right: r.right,
                                                width: r.width,
                                                height: r.height,
                                            };
                                        });
                                        return {
                                            scrollWidth: document.documentElement.scrollWidth,
                                            links,
                                        };
                                    }"""
                                )
                                guard.assert_no_errors(f"{route} ({theme})")
                            finally:
                                ctx.close()

                            self.assertLessEqual(
                                metrics["scrollWidth"],
                                320,
                                f"{route} ({theme}) overflows 320px viewport (scrollWidth={metrics['scrollWidth']})",
                            )
                            self.assertEqual(
                                len(metrics["links"]),
                                3,
                                f"{route} ({theme}) expected 3 footer .fa-social-link anchors",
                            )
                            for link in metrics["links"]:
                                self.assertTrue(
                                    link["visible"],
                                    f"{route} ({theme}) footer link {link['ariaLabel']!r} is hidden",
                                )
                                self.assertTrue(
                                    bool(link["ariaLabel"].strip()),
                                    f"{route} ({theme}) footer .fa-social-link missing aria-label",
                                )
                                self.assertGreaterEqual(
                                    link["width"],
                                    44.0,
                                    f"{route} ({theme}) {link['ariaLabel']!r} width below 44px ({link['width']}px)",
                                )
                                self.assertGreaterEqual(
                                    link["height"],
                                    44.0,
                                    f"{route} ({theme}) {link['ariaLabel']!r} height below 44px ({link['height']}px)",
                                )
                                self.assertGreaterEqual(
                                    link["left"],
                                    0.0,
                                    f"{route} ({theme}) {link['ariaLabel']!r} clips left edge (left={link['left']})",
                                )
                                self.assertLessEqual(
                                    link["right"],
                                    320.0,
                                    f"{route} ({theme}) {link['ariaLabel']!r} overflows right edge (right={link['right']})",
                                )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()

    @unittest.skipUnless(HAS_PLAYWRIGHT, "playwright is not installed")
    def test_lobby_streak_risk_banner_mobile_reflow(self):
        import datetime
        import json

        def utc_day_shift(days: int) -> str:
            return (datetime.datetime.now(datetime.UTC) + datetime.timedelta(days=days)).strftime(
                "%Y-%m-%d"
            )

        d1 = utc_day_shift(-1)
        history = {
            str(100 + i): {"won": True, "score": 5, "maxScore": 5, "date": utc_day_shift(-(7 - i))}
            for i in range(7)
        }
        game_state = {
            "played": 7,
            "won": 7,
            "streak": 7,
            "bestStreak": 7,
            "lastPlayedDate": d1,
            "lastPuzzleNum": 106,
            "history": history,
        }
        arcade_streak = {
            "version": 1,
            "current": 7,
            "best": 12,
            "freezes": 1,
            "lastPlayedDate": d1,
            "lastEarnedAtStreak": 7,
            "frozenDates": [],
            "repairedDates": [],
        }
        seed_script = (
            "localStorage.setItem('playmaker_cookie_consent', 'accepted');\n"
            f"localStorage.setItem('footy_v2_top_transfers', {json.dumps(json.dumps(game_state))});\n"
            f"localStorage.setItem('footy_v2_arcade_streak', {json.dumps(json.dumps(arcade_streak))});\n"
        )

        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    routes = (
                        ("/index.html", "Play"),
                        ("/es/index.html", "Jugar"),
                        ("/pt/index.html", "Jogar"),
                    )
                    viewports = (
                        (390, 844, 180.0, True),
                        (320, 568, 120.0, True),
                        (480, 844, 300.0, False),
                    )
                    for route, expected_short_cta in routes:
                        for width, height, min_copy_width, is_compact in viewports:
                            ctx = browser.new_context(
                                viewport={"width": width, "height": height},
                                service_workers="block",
                            )
                            try:
                                install_external_route_blocker(ctx)
                                ctx.add_init_script(seed_script)
                                page, guard = open_guarded_page(ctx)
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}", wait_until="networkidle"
                                )
                                page.wait_for_selector("#fa-streak-risk-banner")

                                metrics = page.evaluate(
                                    """() => {
                                        const rect = (sel) => {
                                            const el = document.querySelector(sel);
                                            if (!el) return null;
                                            const r = el.getBoundingClientRect();
                                            const cs = getComputedStyle(el);
                                            return {
                                                left: r.left,
                                                right: r.right,
                                                width: r.width,
                                                height: r.height,
                                                display: cs.display,
                                                text: (el.innerText || '').trim(),
                                                ariaLabel: el.getAttribute('aria-label') || '',
                                            };
                                        };
                                        return {
                                            innerWidth: window.innerWidth,
                                            scrollWidth: document.documentElement.scrollWidth,
                                            copy: rect('#fa-streak-risk-banner .fa-streak-risk-copy'),
                                            title: rect('#fa-streak-risk-banner .fa-streak-risk-title'),
                                            desc: rect('#fa-streak-risk-banner .fa-streak-risk-desc'),
                                            playBtn: rect('#fa-streak-risk-play-btn'),
                                            remindBtn: rect('#fa-streak-risk-remind-btn'),
                                            dismissBtn: rect('#fa-streak-risk-dismiss-btn'),
                                        };
                                    }"""
                                )
                                guard.assert_no_errors(f"{route} {width}x{height}")
                            finally:
                                ctx.close()

                            label = f"{route} {width}x{height}"
                            self.assertEqual(
                                metrics["scrollWidth"],
                                width,
                                f"{label} horizontal overflow (scrollWidth={metrics['scrollWidth']})",
                            )
                            self.assertGreaterEqual(
                                metrics["copy"]["width"],
                                min_copy_width,
                                f"{label} .fa-streak-risk-copy width below {min_copy_width}px ({metrics['copy']['width']})",
                            )
                            self.assertGreater(
                                metrics["title"]["height"],
                                0.0,
                                f"{label} banner title not visible",
                            )
                            self.assertGreater(
                                metrics["desc"]["height"],
                                0.0,
                                f"{label} banner description not visible",
                            )
                            self.assertGreaterEqual(
                                metrics["playBtn"]["width"],
                                44.0,
                                f"{label} #fa-streak-risk-play-btn width below 44px",
                            )
                            self.assertGreaterEqual(
                                metrics["playBtn"]["height"],
                                44.0,
                                f"{label} #fa-streak-risk-play-btn height below 44px",
                            )
                            self.assertGreaterEqual(
                                metrics["dismissBtn"]["width"],
                                44.0,
                                f"{label} #fa-streak-risk-dismiss-btn width below 44px",
                            )
                            self.assertGreaterEqual(
                                metrics["dismissBtn"]["height"],
                                44.0,
                                f"{label} #fa-streak-risk-dismiss-btn height below 44px",
                            )
                            self.assertLessEqual(
                                metrics["dismissBtn"]["right"],
                                float(width),
                                f"{label} #fa-streak-risk-dismiss-btn clips right edge ({metrics['dismissBtn']['right']})",
                            )
                            self.assertTrue(
                                bool(metrics["playBtn"]["ariaLabel"].strip()),
                                f"{label} #fa-streak-risk-play-btn missing full aria-label",
                            )
                            if is_compact:
                                self.assertEqual(
                                    metrics["playBtn"]["text"],
                                    expected_short_cta,
                                    f"{label} expected compact CTA {expected_short_cta!r}, got {metrics['playBtn']['text']!r}",
                                )
                                self.assertEqual(
                                    metrics["remindBtn"]["display"],
                                    "none",
                                    f"{label} #fa-streak-risk-remind-btn must be hidden under 480px",
                                )
                            else:
                                self.assertNotEqual(
                                    metrics["remindBtn"]["display"],
                                    "none",
                                    f"{label} #fa-streak-risk-remind-btn must be visible at >= 480px",
                                )
                                self.assertIn(
                                    "→",
                                    metrics["playBtn"]["text"],
                                    f"{label} expected full Play CTA at >= 480px",
                                )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()

    @unittest.skipUnless(HAS_PLAYWRIGHT, "playwright is not installed")
    def test_mobile_44px_touch_targets_and_wordle_cards(self):
        audit_js = """() => {
            const sub44 = [];
            for (const el of document.querySelectorAll('a[href], button')) {
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) {
                    continue;
                }
                if (el.closest('[hidden], [aria-hidden="true"], .hidden')) continue;
                if (el.classList.contains('sr-only') || el.classList.contains('fa-skip-link')) {
                    continue;
                }
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) continue;
                if (r.height < 43.5) {
                    sub44.push({
                        tag: el.tagName,
                        text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 60),
                        href: el.getAttribute('href') || '',
                        w: Math.round(r.width * 10) / 10,
                        h: Math.round(r.height * 10) / 10,
                    });
                }
            }
            const mobileCards = Array.from(
                document.querySelectorAll('[data-wordle-mobile-cards]')
            ).map((el) => {
                const r = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return {
                    kind: el.getAttribute('data-wordle-mobile-cards'),
                    display: cs.display,
                    height: r.height,
                    scrollWidth: el.scrollWidth,
                    clientWidth: el.clientWidth,
                };
            });
            const wordleTables = Array.from(
                document.querySelectorAll(
                    '.fa-scroll-region[aria-labelledby="wordle-format-comparison-heading"], '
                    + '.fa-scroll-region[aria-labelledby="playmaker-modes-comparison-heading"]'
                )
            ).map((el) => {
                const r = el.getBoundingClientRect();
                const tableSub44 = Array.from(el.querySelectorAll('a[href], button'))
                    .map((link) => {
                        const lr = link.getBoundingClientRect();
                        return {
                            text: (link.innerText || '').trim().slice(0, 60),
                            w: Math.round(lr.width * 10) / 10,
                            h: Math.round(lr.height * 10) / 10,
                        };
                    })
                    .filter((item) => item.h > 0 && item.h < 43.5);
                return {
                    labelledBy: el.getAttribute('aria-labelledby'),
                    height: r.height,
                    width: r.width,
                    tableSub44,
                };
            });
            return {
                innerWidth: window.innerWidth,
                scrollWidth: document.documentElement.scrollWidth,
                sub44,
                mobileCards,
                wordleTables,
            };
        }"""

        mobile_routes = (
            "/guides/football-wordle-games/",
            "/es/guias/juegos-wordle-futbol/",
            "/pt/guias/alternativas-trivia-futebol-diaria/",
            "/pt/guias/como-jogar/",
            "/pt/guias/jogos-wordle-futebol/",
            "/pt/guias/trivia-futebol-2-jogadores/",
            "/pt/guias/verificacao-dados-transferencias/",
            "/games/passport_fc.html",
            "/es/games/passport_fc.html",
            "/",
            "/es/",
        )
        wordle_routes = {
            "/guides/football-wordle-games/",
            "/es/guias/juegos-wordle-futbol/",
        }

        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    for width, height in ((320, 568), (390, 844)):
                        ctx = browser.new_context(
                            viewport={"width": width, "height": height},
                            service_workers="block",
                        )
                        try:
                            install_external_route_blocker(ctx)
                            ctx.add_init_script(
                                "localStorage.setItem('playmaker_cookie_consent', 'accepted');"
                                "localStorage.setItem('footy_cookie_consent', 'accepted');"
                            )
                            page, guard = open_guarded_page(ctx)
                            for route in mobile_routes:
                                page.goto(
                                    f"http://127.0.0.1:{port}{route}", wait_until="networkidle"
                                )
                                if "/games/" in route:
                                    page.evaluate(
                                        "document.querySelectorAll('#rules-modal, .modal-backdrop')"
                                        ".forEach((el) => { el.style.display = 'none'; });"
                                    )
                                metrics = page.evaluate(audit_js)
                                guard.assert_no_errors(f"{route} {width}x{height}")

                                label = f"{route} {width}x{height}"
                                self.assertLessEqual(
                                    metrics["scrollWidth"],
                                    width,
                                    f"{label} horizontal overflow (scrollWidth={metrics['scrollWidth']})",
                                )
                                self.assertEqual(
                                    metrics["sub44"],
                                    [],
                                    f"{label} found sub-44px interactive targets: {metrics['sub44']}",
                                )
                                if route in wordle_routes:
                                    self.assertEqual(
                                        len(metrics["mobileCards"]),
                                        2,
                                        f"{label} expected 2 mobile stacked card sections",
                                    )
                                    for card_group in metrics["mobileCards"]:
                                        self.assertNotEqual(
                                            card_group["display"],
                                            "none",
                                            f"{label} mobile cards ({card_group['kind']}) must be visible below 640px",
                                        )
                                        self.assertGreater(
                                            card_group["height"],
                                            0.0,
                                            f"{label} mobile cards ({card_group['kind']}) rendered with 0 height",
                                        )
                                        self.assertLessEqual(
                                            card_group["scrollWidth"],
                                            card_group["clientWidth"],
                                            f"{label} mobile cards ({card_group['kind']}) overflow horizontally",
                                        )
                                    self.assertEqual(
                                        len(metrics["wordleTables"]),
                                        2,
                                        f"{label} expected 2 desktop comparison table wrappers",
                                    )
                                    for tbl in metrics["wordleTables"]:
                                        self.assertEqual(
                                            tbl["height"],
                                            0.0,
                                            f"{label} desktop table ({tbl['labelledBy']}) must be hidden below 640px",
                                        )
                        finally:
                            ctx.close()

                    # Verify desktop (>= 640px) retains semantic 5-column tables with 44px links
                    ctx = browser.new_context(
                        viewport={"width": 1280, "height": 800},
                        service_workers="block",
                    )
                    try:
                        install_external_route_blocker(ctx)
                        ctx.add_init_script(
                            "localStorage.setItem('playmaker_cookie_consent', 'accepted');"
                            "localStorage.setItem('footy_cookie_consent', 'accepted');"
                        )
                        page, guard = open_guarded_page(ctx)
                        for route in sorted(wordle_routes):
                            page.goto(f"http://127.0.0.1:{port}{route}", wait_until="networkidle")
                            metrics = page.evaluate(audit_js)
                            guard.assert_no_errors(f"{route} 1280x800")

                            label = f"{route} 1280x800"
                            for card_group in metrics["mobileCards"]:
                                self.assertEqual(
                                    card_group["display"],
                                    "none",
                                    f"{label} mobile cards ({card_group['kind']}) must be hidden at >= 640px",
                                )
                            for tbl in metrics["wordleTables"]:
                                self.assertGreater(
                                    tbl["height"],
                                    0.0,
                                    f"{label} desktop table ({tbl['labelledBy']}) must be visible at >= 640px",
                                )
                                self.assertEqual(
                                    tbl["tableSub44"],
                                    [],
                                    f"{label} desktop table ({tbl['labelledBy']}) has sub-44px links: {tbl['tableSub44']}",
                                )
                    finally:
                        ctx.close()
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()

    def test_standalone_support_pages_inline_feedback_input_css(self):
        """Verify all six EN/ES/PT support pages inline critical .fa-feedback-input CSS and sizing utilities."""
        support_pages = (
            "report-bug.html",
            "es/report-bug.html",
            "pt/report-bug.html",
            "contact.html",
            "es/contact.html",
            "pt/contact.html",
        )
        required_declarations = (
            "width: 100%",
            "max-width: 100%",
            "min-height: 44px",
            "box-sizing: border-box",
            "background: var(--fa-surface-input-bg)",
            "border: 1px solid var(--fa-input-border-resting, #8a8a8a)",
            "border-radius: 12px",
            "padding: 10px 14px",
            "font-size: 0.875rem",
            "color: var(--fa-text-primary)",
        )
        for rel in support_pages:
            html = read_file(rel)
            head_match = re.search(r"<head>([\s\S]*?)</head>", html, re.IGNORECASE)
            self.assertIsNotNone(head_match, f"{rel} missing <head> section")
            style_blocks = re.findall(
                r"<style[^>]*>([\s\S]*?)</style>", head_match.group(1), re.IGNORECASE
            )
            inline_css = "\n".join(style_blocks)
            rule_match = re.search(r"\.fa-feedback-input\s*\{([^}]*)\}", inline_css)
            self.assertIsNotNone(
                rule_match,
                f"{rel} missing inline .fa-feedback-input rule in <head><style>",
            )
            rule_body = rule_match.group(1)
            for decl in required_declarations:
                self.assertIn(
                    decl,
                    rule_body,
                    f"{rel} inline .fa-feedback-input rule missing '{decl}'",
                )
            self.assertNotIn(
                "!important",
                rule_body,
                f"{rel} inline .fa-feedback-input rule must not use !important",
            )

        report_bug_ids = (
            "rb-game",
            "rb-puzzle",
            "rb-category",
            "rb-guess",
            "rb-message",
            "rb-email",
        )
        for rel in ("report-bug.html", "es/report-bug.html", "pt/report-bug.html"):
            html = read_file(rel)
            for control_id in report_bug_ids:
                tag_match = re.search(
                    rf'<(?:input|select|textarea)\b[^>]*\bid="{re.escape(control_id)}"[^>]*>',
                    html,
                )
                self.assertIsNotNone(tag_match, f"{rel} missing #{control_id} form control")
                class_match = re.search(r'class="([^"]+)"', tag_match.group(0))
                self.assertIsNotNone(class_match, f"{rel} #{control_id} missing class attribute")
                classes = class_match.group(1).split()
                for required_cls in ("fa-feedback-input", "w-full", "min-h-[44px]"):
                    self.assertIn(
                        required_cls,
                        classes,
                        f"{rel} #{control_id} missing '{required_cls}' utility class",
                    )

    @unittest.skipUnless(HAS_PLAYWRIGHT, "playwright is not installed")
    def test_pre_hydration_reflow_on_standalone_support_pages(self):
        """Verify zero overflow, >= 44px controls, and 0px form height shift before vs after feedback chunk hydration."""
        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-gpu"])
                try:
                    from tests._playwright_e2e_helpers import (
                        install_external_route_blocker,
                        open_guarded_page,
                    )

                    routes = (
                        ("/report-bug.html", "#report-bug-form"),
                        ("/es/report-bug.html", "#report-bug-form"),
                        ("/pt/report-bug.html", "#report-bug-form"),
                        ("/contact.html", "#contact-form"),
                        ("/es/contact.html", "#contact-form"),
                        ("/pt/contact.html", "#contact-form"),
                    )
                    viewports = ((390, 844), (320, 568))
                    measure_js = """(formSel) => {
                        const form = document.querySelector(formSel);
                        const controls = Array.from(
                            form ? form.querySelectorAll('.fa-feedback-input') : []
                        ).map((el) => {
                            const r = el.getBoundingClientRect();
                            return {
                                id: el.id || el.tagName,
                                left: r.left,
                                right: r.right,
                                width: r.width,
                                height: r.height,
                            };
                        });
                        return {
                            scrollWidth: document.documentElement.scrollWidth,
                            clientWidth: document.documentElement.clientWidth,
                            formHeight: form ? form.getBoundingClientRect().height : 0,
                            controls,
                        };
                    }"""

                    for route, form_sel in routes:
                        for width, height in viewports:
                            for theme in ("light", "dark"):
                                label = f"{route} {width}x{height} ({theme})"
                                init_script = f"""
                                    localStorage.setItem('playmaker_cookie_consent', 'accepted');
                                    localStorage.setItem(
                                        'footy_v2_display_prefs',
                                        JSON.stringify({{theme: '{theme}', contrast: 'default'}})
                                    );
                                """

                                # 1. Pre-hydration: block lazy feedback-*.js chunk
                                ctx_pre = browser.new_context(
                                    viewport={"width": width, "height": height},
                                    service_workers="block",
                                )
                                try:
                                    install_external_route_blocker(ctx_pre)
                                    ctx_pre.route(
                                        "**/games/chunks/feedback-*.js",
                                        lambda r: r.abort(),
                                    )
                                    ctx_pre.add_init_script(init_script)
                                    page_pre = ctx_pre.new_page()
                                    page_pre.goto(
                                        f"http://127.0.0.1:{port}{route}",
                                        wait_until="load",
                                    )
                                    page_pre.wait_for_selector(f"{form_sel} .fa-feedback-input")
                                    pre = page_pre.evaluate(measure_js, form_sel)
                                finally:
                                    ctx_pre.close()

                                self.assertLessEqual(
                                    pre["scrollWidth"],
                                    pre["clientWidth"],
                                    f"{label} pre-hydration overflows viewport "
                                    f"(scrollWidth={pre['scrollWidth']}, clientWidth={pre['clientWidth']})",
                                )
                                self.assertGreater(
                                    len(pre["controls"]),
                                    0,
                                    f"{label} expected .fa-feedback-input controls inside {form_sel}",
                                )
                                for ctrl in pre["controls"]:
                                    self.assertGreaterEqual(
                                        ctrl["height"],
                                        44.0,
                                        f"{label} pre-hydration #{ctrl['id']} height below 44px ({ctrl['height']}px)",
                                    )
                                    self.assertGreaterEqual(
                                        ctrl["left"],
                                        0.0,
                                        f"{label} pre-hydration #{ctrl['id']} clips left edge ({ctrl['left']})",
                                    )
                                    self.assertLessEqual(
                                        ctrl["right"],
                                        float(width),
                                        f"{label} pre-hydration #{ctrl['id']} overflows right edge ({ctrl['right']})",
                                    )

                                # 2. Post-hydration: allow feedback-*.js chunk and verify 0px height shift
                                ctx_post = browser.new_context(
                                    viewport={"width": width, "height": height},
                                    service_workers="block",
                                )
                                try:
                                    install_external_route_blocker(ctx_post)
                                    ctx_post.add_init_script(init_script)
                                    page_post, guard = open_guarded_page(ctx_post)
                                    page_post.goto(
                                        f"http://127.0.0.1:{port}{route}",
                                        wait_until="networkidle",
                                    )
                                    page_post.wait_for_selector(f"{form_sel} .fa-feedback-input")
                                    post = page_post.evaluate(measure_js, form_sel)
                                    guard.assert_no_errors(label)
                                finally:
                                    ctx_post.close()

                                self.assertLessEqual(
                                    post["scrollWidth"],
                                    post["clientWidth"],
                                    f"{label} post-hydration overflows viewport "
                                    f"(scrollWidth={post['scrollWidth']}, clientWidth={post['clientWidth']})",
                                )
                                delta = round(post["formHeight"] - pre["formHeight"], 2)
                                self.assertEqual(
                                    delta,
                                    0.0,
                                    f"{label} form height shifted by {delta}px on hydration "
                                    f"(pre={pre['formHeight']}, post={post['formHeight']})",
                                )
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()

    def test_shortcuts_modal_mobile_reflow_e2e(self):
        """Verify #fa-shortcuts-modal uses modal-shell.css with 0px overflow across EN/ES/PT at 320x640 and 390x844."""
        shortcuts_css = re.sub(r"/\*[\s\S]*?\*/", "", read_file("src/footy-ui/css/shortcuts.css"))
        for removed_selector in (
            "#fa-shortcuts-modal",
            ".fa-shortcuts-header",
            ".fa-shortcuts-title",
            ".fa-shortcuts-close-btn",
            ".fa-shortcuts-divider",
        ):
            self.assertNotIn(
                removed_selector,
                shortcuts_css,
                f"src/footy-ui/css/shortcuts.css must not duplicate shared shell selector {removed_selector}",
            )

        modal_shell_css = read_file("src/footy-ui/css/modal-shell.css")
        self.assertIn(".fa-dialog-header > div", modal_shell_css)
        self.assertIn("min-width: 0", modal_shell_css)
        self.assertIn("overflow-wrap: break-word", modal_shell_css)
        self.assertIn(".fa-dialog-close-btn:focus-visible", modal_shell_css)

        if not HAS_PLAYWRIGHT:
            self.skipTest("playwright not installed")

        from tests._playwright_e2e_helpers import install_external_route_blocker, open_guarded_page

        server = _ThreadedHTTPServer(("127.0.0.1", 0), _QuietHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                try:
                    locales = [
                        ("en", "/index.html"),
                        ("es", "/es/index.html"),
                        ("pt", "/pt/index.html"),
                    ]
                    viewports = [(320, 640), (390, 844)]
                    themes = ("light", "dark")

                    for width, height in viewports:
                        for theme in themes:
                            for locale_code, route in locales:
                                label = f"{locale_code} {route} {width}x{height} ({theme})"
                                ctx = browser.new_context(
                                    viewport={"width": width, "height": height},
                                    service_workers="block",
                                    reduced_motion="reduce",
                                )
                                try:
                                    install_external_route_blocker(ctx)
                                    ctx.add_init_script(
                                        f"""
                                        localStorage.setItem('playmaker_cookie_consent', 'granted');
                                        localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({{
                                            essential: true, analytics: false, timestamp: Date.now()
                                        }}));
                                        localStorage.setItem('footy_v2_display_prefs', JSON.stringify({{
                                            theme: '{theme}', contrast: 'default'
                                        }}));
                                        """
                                    )
                                    page, guard = open_guarded_page(ctx)
                                    page.goto(
                                        f"http://127.0.0.1:{port}{route}",
                                        wait_until="networkidle",
                                    )
                                    page.evaluate(
                                        "() => window.FootyUI?.FootyShortcuts?.openModal?.()"
                                    )
                                    page.wait_for_selector(
                                        "#fa-shortcuts-modal:not(.hidden) #fa-shortcuts-close-btn",
                                        timeout=8000,
                                    )
                                    page.wait_for_timeout(150)

                                    geom = page.evaluate(
                                        """() => {
                                            const modal = document.getElementById('fa-shortcuts-modal');
                                            const card = modal.querySelector('.fa-dialog-card');
                                            const header = modal.querySelector('.fa-dialog-header');
                                            const title = document.getElementById('fa-shortcuts-title');
                                            const closeBtn = document.getElementById('fa-shortcuts-close-btn');
                                            const cr = card.getBoundingClientRect();
                                            const hr = header.getBoundingClientRect();
                                            const br = closeBtn.getBoundingClientRect();
                                            const tr = title.getBoundingClientRect();
                                            const lh = parseFloat(getComputedStyle(title).lineHeight) || 24;
                                            return {
                                                hasBackdropClass: modal.classList.contains('fa-dialog-backdrop'),
                                                cardOverflow: card.scrollWidth - card.clientWidth,
                                                headerOverflow: header.scrollWidth - header.clientWidth,
                                                cardRight: cr.right,
                                                closeRight: br.right,
                                                closeWidth: br.width,
                                                closeHeight: br.height,
                                                headerHeight: hr.height,
                                                titleLines: Math.round(tr.height / lh),
                                            };
                                        }"""
                                    )
                                    self.assertTrue(
                                        geom["hasBackdropClass"],
                                        f"{label}: #fa-shortcuts-modal must use .fa-dialog-backdrop",
                                    )
                                    self.assertEqual(
                                        geom["cardOverflow"],
                                        0,
                                        f"{label}: card horizontal overflow {geom['cardOverflow']}px != 0",
                                    )
                                    self.assertEqual(
                                        geom["headerOverflow"],
                                        0,
                                        f"{label}: header horizontal overflow {geom['headerOverflow']}px != 0",
                                    )
                                    self.assertGreaterEqual(
                                        geom["closeWidth"],
                                        44.0,
                                        f"{label}: #fa-shortcuts-close-btn width {geom['closeWidth']} < 44",
                                    )
                                    self.assertGreaterEqual(
                                        geom["closeHeight"],
                                        44.0,
                                        f"{label}: #fa-shortcuts-close-btn height {geom['closeHeight']} < 44",
                                    )
                                    self.assertLessEqual(
                                        geom["closeRight"],
                                        geom["cardRight"] + 0.5,
                                        f"{label}: close button clips card right edge "
                                        f"(closeRight={geom['closeRight']}, cardRight={geom['cardRight']})",
                                    )
                                    if width == 320 and locale_code in ("es", "pt"):
                                        self.assertLess(
                                            geom["headerHeight"],
                                            130.0,
                                            f"{label}: header height {geom['headerHeight']}px too tall",
                                        )
                                        self.assertLessEqual(
                                            geom["titleLines"],
                                            2,
                                            f"{label}: title wrapped to {geom['titleLines']} lines (> 2)",
                                        )
                                    guard.assert_no_errors(label)
                                finally:
                                    ctx.close()
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()

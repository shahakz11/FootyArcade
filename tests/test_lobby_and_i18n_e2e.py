"""Playwright E2E tests for EN/ES arcade lobbies and #lang-switcher navigation."""

from __future__ import annotations

import base64
import fnmatch
import http.server
import json
import re
import threading
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

import fetch_daily

REPO_ROOT = Path(__file__).resolve().parent.parent
FIREBASE_JSON_PATH = REPO_ROOT / "firebase.json"
GAMES_JSON_PATH = REPO_ROOT / "games.json"

LOCAL_HOSTS = {"127.0.0.1", "localhost"}
COUNTDOWN_RE = re.compile(r"^\d{2}:\d{2}:\d{2}$")
PUZZLE_JSON_RE = re.compile(r"^/games/puzzles/([a-z0-9_]+)/p(\d+)\.json$")

CATEGORY_EXPECTATIONS = (
    ("transfers", 3),
    ("connections", 3),
    ("records", 3),
    ("logic", 3),
    ("all", 12),
)


def _load_permalink_rewrites() -> list[tuple[str, str]]:
    data = json.loads(FIREBASE_JSON_PATH.read_text(encoding="utf-8"))
    rewrites = data.get("hosting", {}).get("rewrites", [])
    return [
        (entry["source"], entry["destination"])
        for entry in rewrites
        if "_p*.html" in entry.get("source", "")
    ]


def _get_embedded_puzzle_num(game_rel_path: str) -> int:
    html = (REPO_ROOT / game_rel_path).read_text(encoding="utf-8")
    match = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", html)
    if not match:
        raise AssertionError(f"Could not find PUZZLE_NUMBER in {game_rel_path}")
    return int(match.group(1))


def _encode_challenge_payload(
    score: int,
    max_score: int,
    lives: int,
    outcome: str = "w",
    name: str = "Alex",
) -> str:
    compact = {"v": 1, "s": score, "m": max_score, "l": lives, "o": outcome, "n": name}
    raw = json.dumps(compact, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


class _ReusableHTTPServer(http.server.HTTPServer):
    allow_reuse_address = True


def _make_rewrite_handler(rewrites: list[tuple[str, str]]):
    class _QuietRewriteHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(REPO_ROOT), **kwargs)

        def do_GET(self):
            req_path = urlsplit(self.path).path
            match = PUZZLE_JSON_RE.match(req_path)
            if match:
                disk_path = REPO_ROOT / req_path.lstrip("/")
                if disk_path.is_file():
                    return super().do_GET()

                game_id = match.group(1)
                puzzle_num = int(match.group(2))
                loader = fetch_daily.GAME_LOADERS.get(game_id)
                if loader and 1 <= puzzle_num <= 500:
                    game_data, _ = loader(puzzle_num)
                    if game_data is not None:
                        payload = json.dumps(
                            {
                                "puzzleNum": puzzle_num,
                                "puzzleId": puzzle_num,
                                "data": game_data,
                            },
                            ensure_ascii=False,
                            separators=(",", ":"),
                        ).encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json; charset=utf-8")
                        self.send_header("Content-Length", str(len(payload)))
                        self.end_headers()
                        self.wfile.write(payload)
                        return

                self.send_error(404, "Puzzle archive not found")
                return

            return super().do_GET()

        def translate_path(self, path: str) -> str:
            req_path = urlsplit(path).path
            for src, dst in rewrites:
                if fnmatch.fnmatch(req_path, src):
                    req_path = dst
                    break
            return super().translate_path(req_path)

        def log_message(self, format, *args):
            pass

    return _QuietRewriteHandler


class TestLobbyAndI18nE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rewrites = _load_permalink_rewrites()
        cls.expected_games = json.loads(GAMES_JSON_PATH.read_text(encoding="utf-8"))
        cls.expected_game_ids = {g["id"] for g in cls.expected_games}

        handler_cls = _make_rewrite_handler(cls.rewrites)
        cls.httpd = _ReusableHTTPServer(("127.0.0.1", 0), handler_cls)
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.server_thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.server_thread.start()

        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(headless=True, args=["--no-sandbox"])

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "browser", None) is not None:
            cls.browser.close()
        if getattr(cls, "playwright", None) is not None:
            cls.playwright.stop()
        if getattr(cls, "httpd", None) is not None:
            cls.httpd.shutdown()
            cls.httpd.server_close()

    def _new_monitored_page(self, viewport: dict[str, int] | None = None):
        ctx = self.browser.new_context(
            viewport=viewport or {"width": 1280, "height": 900},
            service_workers="block",
        )
        ctx.add_init_script(
            """
            localStorage.setItem('playmaker_cookie_consent', 'granted');
            localStorage.setItem(
                'fa_cookie_consent_v1',
                JSON.stringify({ essential: true, analytics: false, timestamp: Date.now() })
            );
            localStorage.setItem('footy_v2_played_with_htp_seen', '1');
            localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
            """
        )

        def _block_external(route):
            hostname = urlsplit(route.request.url).hostname
            if hostname in LOCAL_HOSTS:
                route.continue_()
            else:
                route.abort()

        ctx.route("**/*", _block_external)
        page = ctx.new_page()

        page_errors: list[str] = []
        http_errors: list[tuple[str, int]] = []

        page.on("pageerror", lambda err: page_errors.append(str(err)))

        def _on_response(resp):
            parts = urlsplit(resp.url)
            if parts.hostname in LOCAL_HOSTS and resp.status >= 400:
                http_errors.append((parts.path, resp.status))

        page.on("response", _on_response)
        self.addCleanup(ctx.close)
        return page, page_errors, http_errors

    def _assert_clean_session(
        self, page_errors: list[str], http_errors: list[tuple[str, int]], label: str
    ) -> None:
        self.assertEqual(page_errors, [], f"{label} raised browser pageerror(s): {page_errors}")
        self.assertEqual(
            http_errors, [], f"{label} returned local HTTP 4xx/5xx response(s): {http_errors}"
        )

    def _wait_for_lobby_cards(self, page, expected_count: int = 12) -> None:
        page.wait_for_function(
            f"() => document.querySelectorAll('#games-grid a[data-game-id]:not([hidden])').length === {expected_count}",
            timeout=5000,
        )

    def test_lobby_fresh_hydration_en_and_es(self):
        """Fresh /index.html and /es/index.html hydrate 12 cards, progress strip, and live reset timer."""
        cases = (
            ("en", "/index.html", "0 / 12 PLAYED TODAY", "Showing 12 of 12", "games/"),
            ("es", "/es/index.html", "0 / 12 JUGADOS HOY", "Mostrando 12 de 12", "games/"),
        )
        for lang, route, expected_strip_label, expected_showing, expected_href_prefix in cases:
            with self.subTest(lang=lang, route=route):
                page, page_errors, http_errors = self._new_monitored_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 12)

                cards = page.evaluate(
                    """() => Array.from(document.querySelectorAll('#games-grid a[data-game-id]')).map((el) => ({
                        id: el.getAttribute('data-game-id'),
                        href: el.getAttribute('href'),
                        status: el.getAttribute('data-card-status'),
                        category: el.getAttribute('data-category'),
                        title: el.querySelector('h4')?.textContent?.trim() || '',
                    }))"""
                )
                self.assertEqual(len(cards), 12, f"{route} should render 12 game cards")
                self.assertEqual(
                    {c["id"] for c in cards},
                    self.expected_game_ids,
                    f"{route} rendered unexpected game IDs",
                )
                for card in cards:
                    self.assertTrue(
                        card["href"]
                        and card["href"].startswith(expected_href_prefix)
                        and card["href"].endswith(".html"),
                        f"{route} invalid card href for {card['id']}: {card['href']!r}",
                    )
                    self.assertTrue(card["title"], f"{route} missing title for {card['id']}")
                    self.assertEqual(card["status"], "unplayed")

                strip = page.locator("#fa-daily-progress-strip")
                self.assertTrue(
                    strip.is_visible(), f"{route} daily progress strip should be visible"
                )
                self.assertIn(
                    expected_strip_label,
                    strip.locator(".fa-daily-strip-count").inner_text().strip(),
                )
                self.assertEqual(
                    page.locator("#fa-lobby-filters .fa-filter-count").inner_text().strip(),
                    expected_showing,
                )

                timer = page.locator("#fa-hub-reset-timer")
                self.assertTrue(timer.is_visible(), f"{route} reset timer should be visible")
                t1 = timer.inner_text().strip()
                self.assertRegex(t1, COUNTDOWN_RE, f"{route} invalid timer format: {t1!r}")
                page.wait_for_function(
                    "(prev) => { const el = document.getElementById('fa-hub-reset-timer'); return el && el.textContent.trim() !== prev; }",
                    arg=t1,
                    timeout=3000,
                )
                t2 = timer.inner_text().strip()
                self.assertRegex(t2, COUNTDOWN_RE, f"{route} invalid ticked timer format: {t2!r}")

                self._assert_clean_session(page_errors, http_errors, f"fresh hydration {route}")

    def test_lobby_category_filters_en_and_es(self):
        """Clicking each category pill filters to 3 cards and All restores 12 cards with localized counts."""
        cases = (
            ("en", "/index.html", lambda shown, total: f"Showing {shown} of {total}"),
            ("es", "/es/index.html", lambda shown, total: f"Mostrando {shown} de {total}"),
        )
        for lang, route, showing_fmt in cases:
            with self.subTest(lang=lang, route=route):
                page, page_errors, http_errors = self._new_monitored_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 12)

                page.evaluate(
                    """() => {
                        window.__faInitialCards = Array.from(document.querySelectorAll('#games-grid a[data-game-id]'));
                        window.__faInitialTimer = document.getElementById('fa-hub-reset-timer');
                    }"""
                )

                for cat, expected_count in CATEGORY_EXPECTATIONS:
                    btn = page.locator(f"#fa-lobby-filters button[data-category='{cat}']")
                    btn.click()
                    self._wait_for_lobby_cards(page, expected_count)

                    self.assertEqual(
                        page.locator(
                            f"#fa-lobby-filters button[data-category='{cat}']"
                        ).get_attribute("aria-pressed"),
                        "true",
                        f"{route} category pill {cat} should have aria-pressed=true",
                    )
                    self.assertEqual(
                        page.locator("#fa-lobby-filters .fa-filter-count").inner_text().strip(),
                        showing_fmt(expected_count, 12),
                        f"{route} showing count mismatch for category {cat}",
                    )
                    dom_check = page.evaluate(
                        """() => {
                            const allCards = Array.from(document.querySelectorAll('#games-grid a[data-game-id]'));
                            const visibleCards = Array.from(document.querySelectorAll('#games-grid a[data-game-id]:not([hidden])'));
                            const hiddenCards = Array.from(document.querySelectorAll('#games-grid a[data-game-id][hidden]'));
                            return {
                                sameCardNodes: allCards.length === window.__faInitialCards.length &&
                                    allCards.every((el, idx) => el === window.__faInitialCards[idx]),
                                sameTimerNode: document.getElementById('fa-hub-reset-timer') === window.__faInitialTimer,
                                hiddenAllDisplayNone: hiddenCards.every((el) => getComputedStyle(el).display === 'none'),
                                visibleRanks: visibleCards.map((el) => el.getAttribute('data-sort-rank')),
                                visibleCats: visibleCards.map((el) => el.getAttribute('data-category')),
                            };
                        }"""
                    )
                    self.assertTrue(
                        dom_check["sameCardNodes"],
                        f"{route} category {cat} must keep all game cards mounted without recreation",
                    )
                    self.assertTrue(
                        dom_check["sameTimerNode"],
                        f"{route} category {cat} must keep #fa-hub-reset-timer mounted without teardown",
                    )
                    self.assertTrue(
                        dom_check["hiddenAllDisplayNone"],
                        f"{route} category {cat} hidden cards must compute display:none",
                    )
                    self.assertEqual(
                        dom_check["visibleRanks"],
                        [str(i) for i in range(1, expected_count + 1)],
                        f"{route} category {cat} visible cards must have 1-based data-sort-rank",
                    )
                    if cat != "all":
                        self.assertEqual(
                            dom_check["visibleCats"],
                            [cat] * expected_count,
                            f"{route} cards did not all match category {cat}: {dom_check['visibleCats']}",
                        )

                self._assert_clean_session(page_errors, http_errors, f"category filters {route}")

    def test_lobby_two_player_filter_badges_and_pnp_links_en_and_es(self):
        """2-Player filter chip, 2P card badges, and ?mode=pass-and-play links work in EN and ES lobbies."""
        expected_pnp_ids = {
            "this_and_that",
            "anyone_but",
            "passport_fc",
            "top_transfers",
            "top_scorers",
            "more_or_less",
        }
        cases = (
            ("en", "/index.html", "Showing 6 of 12", "Showing 12 of 12"),
            ("es", "/es/index.html", "Mostrando 6 de 12", "Mostrando 12 de 12"),
        )
        for lang, route, expected_2p_showing, expected_all_showing in cases:
            with self.subTest(lang=lang, route=route):
                page, page_errors, http_errors = self._new_monitored_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 12)

                chip_2p = page.locator(
                    "#fa-lobby-filters button.fa-filter-chip-2p[data-category='two_player']"
                )
                self.assertTrue(
                    chip_2p.is_visible(),
                    f"{route} 2-Player filter chip (.fa-filter-chip-2p) should be visible",
                )

                # Verify [data-pnp-badge="true"] is present on exactly the 6 Pass & Play games
                badged_ids = set(
                    page.evaluate(
                        """() => Array.from(document.querySelectorAll('#games-grid a[data-game-id]'))
                            .filter((card) => Boolean(card.querySelector('[data-pnp-badge="true"]')))
                            .map((card) => card.getAttribute('data-game-id'))"""
                    )
                )
                self.assertEqual(
                    badged_ids,
                    expected_pnp_ids,
                    f"{route} [data-pnp-badge='true'] mismatch: got {badged_ids}",
                )

                # Activate 2-Player filter chip
                chip_2p.click()
                self._wait_for_lobby_cards(page, 6)
                self.assertEqual(
                    chip_2p.get_attribute("aria-pressed"),
                    "true",
                    f"{route} 2-Player filter chip should have aria-pressed='true'",
                )
                self.assertEqual(
                    page.locator("#fa-lobby-filters .fa-filter-count").inner_text().strip(),
                    expected_2p_showing,
                    f"{route} showing count mismatch for two_player filter",
                )

                visible_2p_cards = page.evaluate(
                    """() => Array.from(document.querySelectorAll('#games-grid a[data-game-id]:not([hidden])')).map((el) => ({
                        id: el.getAttribute('data-game-id'),
                        href: el.getAttribute('href') || '',
                        hasBadge: Boolean(el.querySelector('[data-pnp-badge="true"]')),
                    }))"""
                )
                self.assertEqual(
                    {c["id"] for c in visible_2p_cards},
                    expected_pnp_ids,
                    f"{route} two_player filter should show only the 6 supported games",
                )
                for card in visible_2p_cards:
                    self.assertTrue(
                        card["hasBadge"],
                        f"{route} visible 2P card {card['id']} missing [data-pnp-badge='true']",
                    )
                    self.assertIn(
                        "?mode=pass-and-play",
                        card["href"],
                        f"{route} 2P card {card['id']} href must include ?mode=pass-and-play, got {card['href']!r}",
                    )

                # Switching back to All restores 12 cards and strips ?mode=pass-and-play from hrefs
                page.locator("#fa-lobby-filters button[data-category='all']").click()
                self._wait_for_lobby_cards(page, 12)
                self.assertEqual(
                    page.locator("#fa-lobby-filters .fa-filter-count").inner_text().strip(),
                    expected_all_showing,
                )
                restored_hrefs = page.evaluate(
                    """() => Array.from(document.querySelectorAll('#games-grid a[data-game-id]')).map((el) => el.getAttribute('href') || '')"""
                )
                self.assertTrue(
                    all("mode=pass-and-play" not in href for href in restored_hrefs),
                    f"{route} restoring All filter must remove mode=pass-and-play from card hrefs: {restored_hrefs}",
                )

                self._assert_clean_session(
                    page_errors, http_errors, f"two_player lobby discovery {route}"
                )

    def test_lobby_seeded_progress_scorecard_and_unplayed_toggle_en_and_es(self):
        """Seeding 1 won + 1 partial game updates sorting, badges, strip, streak, counters, scorecard, and Unplayed-only."""
        cases = (
            {
                "lang": "en",
                "route": "/index.html",
                "won_badge": "Solved (10/10)",
                "partial_badge": "Partial (7/10)",
                "strip_count": "2 / 12 PLAYED TODAY",
                "streak_pill": "1-DAY STREAK",
                "scorecard_title": "Playmaker Daily Scorecard",
                "scorecard_completed": "2/12 Completed",
                "scorecard_streak": "1-day Arcade Streak",
                "scorecard_url_part": "playmaker.best/?",
                "unplayed_showing": "Showing 10 of 12",
            },
            {
                "lang": "es",
                "route": "/es/index.html",
                "won_badge": "Completado (10/10)",
                "partial_badge": "Parcial (7/10)",
                "strip_count": "2 / 12 JUGADOS HOY",
                "streak_pill": "RACHA DE 1 DÍA",
                "scorecard_title": "Resumen Diario de Playmaker",
                "scorecard_completed": "2/12 Completados",
                "scorecard_streak": "Racha Arcade de 1 día",
                "scorecard_url_part": "playmaker.best/es/?",
                "unplayed_showing": "Mostrando 10 de 12",
            },
        )
        for cfg in cases:
            route = cfg["route"]
            with self.subTest(lang=cfg["lang"], route=route):
                page, page_errors, http_errors = self._new_monitored_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 12)

                # Seed 2 completed daily games (one won, one partial) via FootyStorage
                page.evaluate(
                    """() => {
                        const sWon = new FootyUI.FootyStorage('top_transfers');
                        sWon.recordResult(101, true, 10, 10, false, 'win');
                        const sPartial = new FootyUI.FootyStorage('top_scorers');
                        sPartial.recordResult(101, false, 7, 10, false, 'partial');
                    }"""
                )
                page.reload(wait_until="networkidle")
                self._wait_for_lobby_cards(page, 12)

                cards = page.evaluate(
                    """() => Array.from(document.querySelectorAll('#games-grid a[data-game-id]')).map((el) => ({
                        id: el.getAttribute('data-game-id'),
                        status: el.getAttribute('data-card-status'),
                        wonBadge: el.querySelector('.fa-status-badge-won')?.textContent?.trim() || '',
                        partialBadge: el.querySelector('.fa-status-badge-partial')?.textContent?.trim() || '',
                    }))"""
                )
                self.assertEqual(len(cards), 12)
                # First 10 cards must be unplayed, last 2 must be bottom-sorted completed games (won, then partial)
                self.assertTrue(
                    all(c["status"] == "unplayed" for c in cards[:10]),
                    f"{route} expected first 10 cards unplayed, got {[c['status'] for c in cards[:10]]}",
                )
                self.assertEqual(
                    [c["id"] for c in cards[10:]],
                    ["top_transfers", "top_scorers"],
                    f"{route} completed cards should be sorted to bottom (won then partial): {cards[10:]}",
                )
                self.assertEqual([c["status"] for c in cards[10:]], ["won", "partial"])
                self.assertIn(cfg["won_badge"], cards[10]["wonBadge"])
                self.assertIn(cfg["partial_badge"], cards[11]["partialBadge"])

                # Progress strip, streak pill, share button, and global counters
                self.assertIn(
                    cfg["strip_count"],
                    page.locator("#fa-daily-progress-strip .fa-daily-strip-count")
                    .inner_text()
                    .strip(),
                )
                streak_pill = page.locator("#fa-hub-arcade-streak-pill")
                self.assertTrue(streak_pill.is_visible(), f"{route} streak pill should be visible")
                self.assertEqual(streak_pill.inner_text().strip(), cfg["streak_pill"])
                self.assertTrue(
                    page.locator("#fa-hub-share-scorecard-btn").is_visible(),
                    f"{route} share scorecard button should be visible after completions",
                )

                self.assertEqual(page.locator("#global-played").inner_text().strip(), "2")
                self.assertEqual(page.locator("#global-wins").inner_text().strip(), "1")
                self.assertEqual(page.locator("#global-streak").inner_text().strip(), "1")
                self.assertEqual(page.locator("#global-arcade-streak").inner_text().strip(), "1")

                # Localized FootyLobby.buildDailyScorecardText() output
                scorecard = page.evaluate(
                    "(lang) => FootyLobby.buildDailyScorecardText({ lang })",
                    cfg["lang"],
                )
                self.assertIn(cfg["scorecard_title"], scorecard)
                self.assertIn(cfg["scorecard_completed"], scorecard)
                self.assertIn("🟩", scorecard)
                self.assertIn("🟨", scorecard)
                self.assertIn(cfg["scorecard_streak"], scorecard)
                self.assertIn(cfg["scorecard_url_part"], scorecard)

                # Unplayed-only toggle hides the 2 completed games -> 10 visible cards
                unplayed_btn = page.locator("#fa-lobby-filters button[data-filter-unplayed]")
                unplayed_btn.click()
                self._wait_for_lobby_cards(page, 10)
                self.assertEqual(
                    page.locator("#fa-lobby-filters button[data-filter-unplayed]").get_attribute(
                        "aria-pressed"
                    ),
                    "true",
                )
                self.assertEqual(
                    page.locator("#fa-lobby-filters .fa-filter-count").inner_text().strip(),
                    cfg["unplayed_showing"],
                )
                remaining_ids = page.evaluate(
                    """() => Array.from(document.querySelectorAll('#games-grid a[data-game-id]:not([hidden])'))
                        .map((el) => el.getAttribute('data-game-id'))"""
                )
                self.assertNotIn("top_transfers", remaining_ids)
                self.assertNotIn("top_scorers", remaining_ids)

                self._assert_clean_session(
                    page_errors, http_errors, f"seeded state & unplayed toggle {route}"
                )

    def test_lobby_filter_focus_live_region_and_ring_clearance_en_and_es(self):
        """Filter chips, unplayed toggle, and reset preserve focus, live-region node identity, and 4px ring clearance."""
        conn_ids = [g["id"] for g in self.expected_games if g.get("category") == "connections"]
        cases = (
            ("en", "/index.html", lambda s, t: f"Showing {s} of {t}"),
            ("es", "/es/index.html", lambda s, t: f"Mostrando {s} de {t}"),
        )
        viewports = (
            ("desktop", {"width": 1280, "height": 800}),
            ("mobile", {"width": 375, "height": 812}),
        )

        for lang, route, showing_fmt in cases:
            for vp_name, vp in viewports:
                with self.subTest(lang=lang, route=route, viewport=vp_name):
                    page, page_errors, http_errors = self._new_monitored_page(viewport=vp)
                    page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                    self._wait_for_lobby_cards(page, 12)

                    # Store references to mounted filter controls and live region
                    page.evaluate(
                        """() => {
                            window.__faConnChip = document.querySelector("#fa-lobby-filters button[data-category='connections']");
                            window.__faAllChip = document.querySelector("#fa-lobby-filters button[data-category='all']");
                            window.__faToggleBtn = document.querySelector("#fa-lobby-filters button[data-filter-unplayed]");
                            window.__faCountEl = document.querySelector("#fa-lobby-filters .fa-filter-count");
                        }"""
                    )

                    # Keyboard-activate Connections chip -> focus and live-region node stay mounted
                    page.keyboard.press("Tab")
                    page.locator("#fa-lobby-filters button[data-category='connections']").focus()
                    page.keyboard.press("Enter")
                    self._wait_for_lobby_cards(page, len(conn_ids))

                    chip_state = page.evaluate(
                        """() => {
                            const countEl = document.querySelector("#fa-lobby-filters .fa-filter-count");
                            const connChip = document.querySelector("#fa-lobby-filters button[data-category='connections']");
                            return {
                                focusKeptOnChip: document.activeElement === window.__faConnChip,
                                chipNodeSame: connChip === window.__faConnChip,
                                countNodeSame: countEl === window.__faCountEl,
                                ariaLive: countEl ? countEl.getAttribute('aria-live') : null,
                                ariaPressed: connChip ? connChip.getAttribute('aria-pressed') : null,
                                countText: countEl ? countEl.textContent.trim() : '',
                            };
                        }"""
                    )
                    self.assertTrue(
                        chip_state["focusKeptOnChip"],
                        f"{route} ({vp_name}): focus dropped after activating category chip: {chip_state}",
                    )
                    self.assertTrue(chip_state["chipNodeSame"])
                    self.assertTrue(
                        chip_state["countNodeSame"],
                        f"{route} ({vp_name}): .fa-filter-count node was replaced on category filter",
                    )
                    self.assertEqual(chip_state["ariaLive"], "polite")
                    self.assertEqual(chip_state["ariaPressed"], "true")
                    self.assertEqual(chip_state["countText"], showing_fmt(len(conn_ids), 12))

                    # Keyboard-activate Unplayed toggle -> focus and live-region node stay mounted
                    page.locator("#fa-lobby-filters button[data-filter-unplayed]").focus()
                    page.keyboard.press("Enter")
                    toggle_state = page.evaluate(
                        """() => ({
                            focusKeptOnToggle: document.activeElement === window.__faToggleBtn,
                            countNodeSame: document.querySelector("#fa-lobby-filters .fa-filter-count") === window.__faCountEl,
                            ariaPressed: document.querySelector("#fa-lobby-filters button[data-filter-unplayed]")?.getAttribute('aria-pressed'),
                        })"""
                    )
                    self.assertTrue(
                        toggle_state["focusKeptOnToggle"],
                        f"{route} ({vp_name}): focus dropped after activating unplayed toggle",
                    )
                    self.assertTrue(toggle_state["countNodeSame"])
                    self.assertEqual(toggle_state["ariaPressed"], "true")

                    # Verify 4px focus ring clearance inside .fa-filter-pills (no clipping on any edge)
                    clearance = page.evaluate(
                        """() => {
                            const pills = document.querySelector("#fa-lobby-filters .fa-filter-pills");
                            const chips = Array.from(pills.querySelectorAll(".fa-filter-chip"));
                            const pillsStyle = getComputedStyle(pills);
                            pills.scrollLeft = 0;
                            const pillsRect = pills.getBoundingClientRect();
                            const firstChip = chips[0];
                            firstChip.focus({ focusVisible: true });
                            const firstStyle = getComputedStyle(firstChip);
                            const firstRect = firstChip.getBoundingClientRect();

                            const verticalClear = chips.every((chip) => {
                                const r = chip.getBoundingClientRect();
                                return (r.top - 4) >= (pillsRect.top - 0.5) && (r.bottom + 4) <= (pillsRect.bottom + 0.5);
                            });
                            const leftClear = (firstRect.left - 4) >= (pillsRect.left - 0.5);

                            pills.scrollLeft = pills.scrollWidth;
                            const lastRect = chips[chips.length - 1].getBoundingClientRect();
                            const pillsRectEnd = pills.getBoundingClientRect();
                            const rightClear = (lastRect.right + 4) <= (pillsRectEnd.right + 0.5);

                            return {
                                padTop: parseFloat(pillsStyle.paddingTop),
                                padRight: parseFloat(pillsStyle.paddingRight),
                                padBottom: parseFloat(pillsStyle.paddingBottom),
                                padLeft: parseFloat(pillsStyle.paddingLeft),
                                outlineWidth: firstStyle.outlineWidth,
                                outlineOffset: firstStyle.outlineOffset,
                                boxShadow: firstStyle.boxShadow,
                                verticalClear,
                                leftClear,
                                rightClear,
                            };
                        }"""
                    )
                    for side in ("padTop", "padRight", "padBottom", "padLeft"):
                        self.assertGreaterEqual(
                            clearance[side],
                            4.0,
                            f"{route} ({vp_name}): .fa-filter-pills {side} must be >= 4px, got {clearance}",
                        )
                    self.assertEqual(clearance["outlineWidth"], "2px")
                    self.assertEqual(clearance["outlineOffset"], "2px")
                    self.assertNotEqual(clearance["boxShadow"], "none")
                    self.assertTrue(
                        clearance["verticalClear"],
                        f"{route} ({vp_name}): vertical ring clipped: {clearance}",
                    )
                    self.assertTrue(
                        clearance["leftClear"],
                        f"{route} ({vp_name}): left ring clipped: {clearance}",
                    )
                    self.assertTrue(
                        clearance["rightClear"],
                        f"{route} ({vp_name}): right ring clipped: {clearance}",
                    )

                    # Empty-state reset restores focus to the "All" chip without replacing .fa-filter-count
                    page.evaluate(
                        """(ids) => {
                            for (const id of ids) {
                                const s = new FootyUI.FootyStorage(id);
                                s.recordResult(101, true, 5, 5, false, 'win');
                            }
                        }""",
                        conn_ids,
                    )
                    page.reload(wait_until="networkidle")
                    self._wait_for_lobby_cards(page, 12)
                    page.evaluate(
                        """() => {
                            window.__faAllChipReset = document.querySelector("#fa-lobby-filters button[data-category='all']");
                            window.__faCountElReset = document.querySelector("#fa-lobby-filters .fa-filter-count");
                        }"""
                    )
                    page.locator("#fa-lobby-filters button[data-category='connections']").click()
                    page.locator("#fa-lobby-filters button[data-filter-unplayed]").click()
                    reset_btn = page.locator(".fa-filter-reset-btn")
                    reset_btn.wait_for(state="visible", timeout=3000)
                    reset_btn.focus()
                    page.keyboard.press("Enter")
                    self._wait_for_lobby_cards(page, 12)

                    reset_state = page.evaluate(
                        """() => ({
                            focusOnAllChip: document.activeElement === window.__faAllChipReset,
                            countNodeSame: document.querySelector("#fa-lobby-filters .fa-filter-count") === window.__faCountElReset,
                            countText: document.querySelector("#fa-lobby-filters .fa-filter-count")?.textContent?.trim() || '',
                        })"""
                    )
                    self.assertTrue(
                        reset_state["focusOnAllChip"],
                        f"{route} ({vp_name}): focus must move to All chip after reset: {reset_state}",
                    )
                    self.assertTrue(reset_state["countNodeSame"])
                    self.assertEqual(reset_state["countText"], showing_fmt(12, 12))

                    self._assert_clean_session(
                        page_errors, http_errors, f"filter focus a11y {route} ({vp_name})"
                    )

    def test_lang_switcher_transitions_en_and_es(self):
        """Bidirectional #lang-switcher clicks preserve query/hash, update <html lang>, and re-hydrate challenge banners."""
        today_num = _get_embedded_puzzle_num("games/played_with.html")
        challenge_code = _encode_challenge_payload(
            score=4, max_score=5, lives=3, outcome="w", name="Alex"
        )
        challenge_hash = f"#c={challenge_code}"

        transitions = (
            {
                "name": "lobby_en_to_es_and_back",
                "start": "/index.html",
                "steps": (
                    ("es", "/es/", "", "", False),
                    ("en", "/", "", "", False),
                ),
            },
            {
                "name": "game_en_to_es_and_back",
                "start": "/games/played_with.html",
                "steps": (
                    ("es", "/es/games/played_with.html", "", "", False),
                    ("en", "/games/played_with.html", "", "", False),
                ),
            },
            {
                "name": "challenge_en_to_es_and_back",
                "start": f"/games/played_with.html?ref=1{challenge_hash}",
                "steps": (
                    ("es", "/es/games/played_with.html", "?ref=1", challenge_hash, True),
                    ("en", "/games/played_with.html", "?ref=1", challenge_hash, True),
                ),
            },
            {
                "name": "permalink_en_to_es_and_back",
                "start": f"/games/played_with_p{today_num}.html?ref=1",
                "steps": (
                    ("es", f"/es/games/played_with_p{today_num}.html", "?ref=1", "", False),
                    ("en", f"/games/played_with_p{today_num}.html", "?ref=1", "", False),
                ),
            },
        )

        for case in transitions:
            with self.subTest(case=case["name"]):
                page, page_errors, http_errors = self._new_monitored_page()
                page.goto(f"{self.base_url}{case['start']}", wait_until="networkidle")

                if case["name"] == "challenge_en_to_es_and_back":
                    banner = page.locator("#fa-challenge-banner")
                    banner.wait_for(state="visible", timeout=5000)
                    self.assertIn("Alex", banner.inner_text())

                for (
                    target_lang,
                    expected_path,
                    expected_search,
                    expected_hash,
                    expect_banner,
                ) in case["steps"]:
                    switcher_link = page.locator(
                        f"#lang-switcher a[data-target-lang='{target_lang}']"
                    )
                    switcher_link.wait_for(state="visible", timeout=5000)
                    with page.expect_navigation(wait_until="networkidle", timeout=10000):
                        switcher_link.click()

                    loc = page.evaluate(
                        """() => ({
                            pathname: window.location.pathname,
                            search: window.location.search,
                            hash: window.location.hash,
                            htmlLang: document.documentElement.lang,
                        })"""
                    )
                    self.assertEqual(
                        loc["pathname"],
                        expected_path,
                        f"{case['name']} -> {target_lang}: unexpected pathname {loc}",
                    )
                    self.assertEqual(
                        loc["search"],
                        expected_search,
                        f"{case['name']} -> {target_lang}: query string not preserved {loc}",
                    )
                    self.assertEqual(
                        loc["hash"],
                        expected_hash,
                        f"{case['name']} -> {target_lang}: hash not preserved {loc}",
                    )
                    self.assertEqual(
                        loc["htmlLang"],
                        target_lang,
                        f"{case['name']} -> {target_lang}: <html lang> not updated {loc}",
                    )

                    if expect_banner:
                        banner = page.locator("#fa-challenge-banner")
                        banner.wait_for(state="visible", timeout=5000)
                        banner_text = banner.inner_text()
                        self.assertIn("Alex", banner_text)
                        if target_lang == "es":
                            self.assertIn("te retó", banner_text)
                        else:
                            self.assertIn("challenged you", banner_text)

                self._assert_clean_session(page_errors, http_errors, case["name"])


if __name__ == "__main__":
    unittest.main()

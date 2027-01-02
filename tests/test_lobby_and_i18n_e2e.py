"""Playwright E2E tests for EN/ES/PT-BR arcade lobbies, #lang-switcher navigation, and Settings backup/restore."""

from __future__ import annotations

import base64
import fnmatch
import http.server
import json
import os
import re
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

import fetch_daily
from tests._playwright_e2e_helpers import create_isolated_page

REPO_ROOT = Path(__file__).resolve().parent.parent
FIREBASE_JSON_PATH = REPO_ROOT / "firebase.json"
GAMES_JSON_PATH = REPO_ROOT / "games.json"
LOCALES_JSON_PATH = REPO_ROOT / "data" / "locales.json"

COUNTDOWN_RE = re.compile(r"^\d{2}:\d{2}:\d{2}$")
PUZZLE_JSON_RE = re.compile(r"^/games/puzzles/([a-z0-9_]+)/p(\d+)\.json$")

CATEGORY_EXPECTATIONS = (
    ("transfers", 4),
    ("connections", 3),
    ("records", 3),
    ("logic", 4),
    ("all", 14),
)


def _load_permalink_rewrites() -> list[tuple[str, str]]:
    data = json.loads(FIREBASE_JSON_PATH.read_text(encoding="utf-8"))
    rewrites = data.get("hosting", {}).get("rewrites", [])
    return [
        (entry["source"], entry["destination"])
        for entry in rewrites
        if "_p*.html" in entry.get("source", "") or "_d*.html" in entry.get("source", "")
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


class _ReusableHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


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

        def handle_one_request(self):
            try:
                super().handle_one_request()
            except (BrokenPipeError, ConnectionResetError):
                pass

        def log_message(self, format, *args):
            pass

    return _QuietRewriteHandler


class TestLobbyAndI18nE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rewrites = _load_permalink_rewrites()
        cls.expected_games = json.loads(GAMES_JSON_PATH.read_text(encoding="utf-8"))
        cls.expected_game_ids = {g["id"] for g in cls.expected_games}
        locales_cfg = json.loads(LOCALES_JSON_PATH.read_text(encoding="utf-8"))
        cls.active_games_by_locale = {
            entry["code"]: list(entry.get("activeGames") or [])
            for entry in locales_cfg.get("locales", [])
        }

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

    def _new_guarded_page(
        self,
        viewport: dict[str, int] | None = None,
        locale: str | None = None,
    ):
        """Create an offline-isolated page monitored by PageErrorGuard."""
        context_kwargs: dict[str, object] = {"accept_downloads": True}
        if locale is not None:
            context_kwargs["locale"] = locale
        ctx, page, guard = create_isolated_page(
            self.browser,
            viewport=viewport or {"width": 1280, "height": 900},
            **context_kwargs,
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
            localStorage.setItem('footy_v2_player_chain_htp_seen', '1');
            localStorage.setItem('footy_v2_this_and_that_htp_seen', '1');
            """
        )

        def _close_ctx(context=ctx):
            try:
                context.close()
            except Exception:
                pass

        self.addCleanup(_close_ctx)
        return page, guard

    def _wait_for_lobby_cards(self, page, expected_count: int | None = None) -> None:
        if expected_count is None:
            expected_count = len(self.expected_game_ids)
        page.wait_for_function(
            f"() => document.querySelectorAll('#games-grid a[data-game-id]:not([hidden])').length === {expected_count}",
            timeout=5000,
        )

    def _require_axe_path(self) -> str:
        axe_candidates = [
            os.environ.get("AXE_CORE_PATH", ""),
            str(REPO_ROOT / "node_modules" / "axe-core" / "axe.min.js"),
            "/tmp/axe_pkg/node_modules/axe-core/axe.min.js",
        ]
        axe_path = next((p for p in axe_candidates if p and os.path.exists(p)), None)
        if not axe_path:
            self.skipTest("axe-core bundle not found (set AXE_CORE_PATH to run live axe audit)")
        return axe_path

    def test_lobby_filters_region_role_and_axe_aria_prohibited_attr_en_and_es(self):
        """#fa-lobby-filters has role=region, non-empty aria-label, and passes axe aria-prohibited-attr on / and /es/."""
        axe_path = self._require_axe_path()
        cases = (
            ("en", "/", "Filter challenges"),
            ("es", "/es/", "Filtrar retos"),
        )
        for lang, route, expected_label in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                filters_el = page.locator("#fa-lobby-filters")
                self.assertEqual(
                    filters_el.get_attribute("role"),
                    "region",
                    f"{route}: #fa-lobby-filters must declare role='region'",
                )
                aria_label = (filters_el.get_attribute("aria-label") or "").strip()
                self.assertTrue(
                    aria_label,
                    f"{route}: #fa-lobby-filters must have a non-empty aria-label",
                )
                self.assertEqual(
                    aria_label,
                    expected_label,
                    f"{route}: unexpected aria-label on #fa-lobby-filters",
                )

                page.add_script_tag(path=axe_path)
                axe_result = page.evaluate(
                    """async () => {
                        const res = await axe.run(document, {
                            runOnly: { type: 'rule', values: ['aria-prohibited-attr'] }
                        });
                        const matchesFilterContainer = (node) => {
                            const targets = Array.isArray(node.target) ? node.target : [];
                            return (
                                targets.some((t) => String(t).includes('#fa-lobby-filters')) ||
                                String(node.html || '').includes('id="fa-lobby-filters"')
                            );
                        };
                        const filterNodes = (items) =>
                            items
                                .map((item) => ({
                                    id: item.id,
                                    impact: item.impact,
                                    nodes: (item.nodes || []).filter(matchesFilterContainer),
                                }))
                                .filter((item) => item.nodes.length > 0);
                        return {
                            violations: filterNodes(res.violations || []),
                            incomplete: filterNodes(res.incomplete || []),
                        };
                    }"""
                )
                self.assertEqual(
                    axe_result["violations"],
                    [],
                    f"{route}: axe aria-prohibited-attr violations for #fa-lobby-filters: "
                    f"{json.dumps(axe_result['violations'], indent=2)}",
                )
                self.assertEqual(
                    axe_result["incomplete"],
                    [],
                    f"{route}: axe aria-prohibited-attr incomplete results for #fa-lobby-filters: "
                    f"{json.dumps(axe_result['incomplete'], indent=2)}",
                )

                guard.assert_no_errors(f"lobby filters region role {route}")

    def test_lobby_fresh_hydration_en_and_es(self):
        """Fresh /index.html and /es/index.html hydrate 12 cards, progress strip, and live reset timer."""
        cases = (
            ("en", "/index.html", "0 / 14 PLAYED TODAY", "Showing 14 of 14", "games/"),
            ("es", "/es/index.html", "0 / 14 JUGADOS HOY", "Mostrando 14 de 14", "games/"),
        )
        for lang, route, expected_strip_label, expected_showing, expected_href_prefix in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                cards = page.evaluate(
                    """() => Array.from(document.querySelectorAll('#games-grid a[data-game-id]')).map((el) => ({
                        id: el.getAttribute('data-game-id'),
                        href: el.getAttribute('href'),
                        status: el.getAttribute('data-card-status'),
                        category: el.getAttribute('data-category'),
                        title: el.querySelector('h4')?.textContent?.trim() || '',
                    }))"""
                )
                self.assertEqual(len(cards), 14, f"{route} should render 14 game cards")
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

                guard.assert_no_errors(f"fresh hydration {route}")

    def test_lobby_category_filters_en_and_es(self):
        """Clicking each category pill filters to 3 cards and All restores 12 cards with localized counts."""
        cases = (
            ("en", "/index.html", lambda shown, total: f"Showing {shown} of {total}"),
            ("es", "/es/index.html", lambda shown, total: f"Mostrando {shown} de {total}"),
        )
        for lang, route, showing_fmt in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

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
                        showing_fmt(expected_count, 14),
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

                guard.assert_no_errors(f"category filters {route}")

    def test_lobby_two_player_filter_badges_and_pnp_links_en_and_es(self):
        """2-Player filter chip, 2P card badges, and ?mode=pass-and-play links work in EN and ES lobbies."""
        expected_pnp_ids = {
            "this_and_that",
            "anyone_but",
            "passport_fc",
            "top_transfers",
            "top_scorers",
            "more_or_less",
            "linem_up",
            "teammates",
            "player_chain",
            "transfer_destination",
            "club_connect",
            "played_with",
            "footy_grid",
        }
        cases = (
            ("en", "/index.html", "Showing 13 of 14", "Showing 14 of 14"),
            ("es", "/es/index.html", "Mostrando 13 de 14", "Mostrando 14 de 14"),
        )
        for lang, route, expected_2p_showing, expected_all_showing in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                chip_2p = page.locator(
                    "#fa-lobby-filters button.fa-filter-chip-2p[data-category='two_player']"
                )
                self.assertTrue(
                    chip_2p.is_visible(),
                    f"{route} 2-Player filter chip (.fa-filter-chip-2p) should be visible",
                )

                # Verify [data-pnp-badge="true"] is present on all 12 Pass & Play games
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
                self._wait_for_lobby_cards(page, len(expected_pnp_ids))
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
                    f"{route} two_player filter should show all 13 supported games",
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
                self._wait_for_lobby_cards(page, 14)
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

                guard.assert_no_errors(f"two_player lobby discovery {route}")

    def test_lobby_seeded_progress_scorecard_and_unplayed_toggle_en_and_es(self):
        """Seeding 1 won + 1 partial game updates sorting, badges, strip, streak, counters, scorecard, and Unplayed-only."""
        cases = (
            {
                "lang": "en",
                "route": "/index.html",
                "won_badge": "Solved (10/10)",
                "partial_badge": "Partial (7/10)",
                "strip_count": "2 / 14 PLAYED TODAY",
                "streak_pill": "1-DAY STREAK",
                "scorecard_title": "Playmaker Daily Scorecard",
                "scorecard_completed": "2/14 Completed",
                "scorecard_streak": "1-day Arcade Streak",
                "scorecard_url_part": "playmaker.best/?",
                "unplayed_showing": "Showing 12 of 14",
            },
            {
                "lang": "es",
                "route": "/es/index.html",
                "won_badge": "Completado (10/10)",
                "partial_badge": "Parcial (7/10)",
                "strip_count": "2 / 14 JUGADOS HOY",
                "streak_pill": "RACHA DE 1 DÍA",
                "scorecard_title": "Resumen Diario de Playmaker",
                "scorecard_completed": "2/14 Completados",
                "scorecard_streak": "Racha Arcade de 1 día",
                "scorecard_url_part": "playmaker.best/es/?",
                "unplayed_showing": "Mostrando 12 de 14",
            },
            {
                "lang": "pt",
                "route": "/pt/index.html",
                "won_badge": "Resolvido (10/10)",
                "partial_badge": "Parcial (7/10)",
                "strip_count": "2 / 14 JOGADOS HOJE",
                "streak_pill": "SEQUÊNCIA DE 1 DIA",
                "scorecard_title": "Placar Diário Playmaker",
                "scorecard_completed": "2/14 Concluídos",
                "scorecard_streak": "Sequência de 1 dia no Arcade",
                "scorecard_url_part": "playmaker.best/pt/?",
                "unplayed_showing": "Mostrando 12 de 14",
            },
        )
        for cfg in cases:
            route = cfg["route"]
            with self.subTest(lang=cfg["lang"], route=route):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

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
                self._wait_for_lobby_cards(page, 14)

                cards = page.evaluate(
                    """() => Array.from(document.querySelectorAll('#games-grid a[data-game-id]')).map((el) => ({
                        id: el.getAttribute('data-game-id'),
                        status: el.getAttribute('data-card-status'),
                        wonBadge: el.querySelector('.fa-status-badge-won')?.textContent?.trim() || '',
                        partialBadge: el.querySelector('.fa-status-badge-partial')?.textContent?.trim() || '',
                    }))"""
                )
                self.assertEqual(len(cards), 14)
                # First 12 cards must be unplayed, last 2 must be bottom-sorted completed games (won, then partial)
                self.assertTrue(
                    all(c["status"] == "unplayed" for c in cards[:12]),
                    f"{route} expected first 12 cards unplayed, got {[c['status'] for c in cards[:12]]}",
                )
                self.assertEqual(
                    [c["id"] for c in cards[12:]],
                    ["top_transfers", "top_scorers"],
                    f"{route} completed cards should be sorted to bottom (won then partial): {cards[12:]}",
                )
                self.assertEqual([c["status"] for c in cards[12:]], ["won", "partial"])
                self.assertIn(cfg["won_badge"], cards[12]["wonBadge"])
                self.assertIn(cfg["partial_badge"], cards[13]["partialBadge"])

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

                # Unplayed-only toggle hides the 2 completed games -> 12 visible cards
                unplayed_btn = page.locator("#fa-lobby-filters button[data-filter-unplayed]")
                unplayed_btn.click()
                self._wait_for_lobby_cards(page, 12)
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

                guard.assert_no_errors(f"seeded state & unplayed toggle {route}")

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
                    page, guard = self._new_guarded_page(viewport=vp)
                    page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                    self._wait_for_lobby_cards(page, 14)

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
                    self.assertEqual(chip_state["countText"], showing_fmt(len(conn_ids), 14))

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
                    self._wait_for_lobby_cards(page, 14)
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
                    self._wait_for_lobby_cards(page, 14)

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
                    self.assertEqual(reset_state["countText"], showing_fmt(14, 14))

                    guard.assert_no_errors(f"filter focus a11y {route} ({vp_name})")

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
            {
                "name": "league_player_chain_en_to_es_and_back",
                "start": "/leagues/premier-league/player-chain/?ref=1#chain",
                "steps": (
                    (
                        "es",
                        "/es/ligas/premier-league/cadena-de-jugadores/",
                        "?ref=1",
                        "#chain",
                        False,
                    ),
                    ("en", "/leagues/premier-league/player-chain/", "?ref=1", "#chain", False),
                ),
            },
            {
                "name": "league_this_and_that_en_to_es_and_back",
                "start": "/leagues/world-cup/this-and-that/",
                "steps": (
                    ("es", "/es/ligas/mundial/esto-y-aquello/", "", "", False),
                    ("en", "/leagues/world-cup/this-and-that/", "", "", False),
                ),
            },
            {
                "name": "club_hub_en_to_es_and_back",
                "start": "/clubs/real-madrid/?ref=1",
                "steps": (
                    ("es", "/es/clubes/real-madrid/", "?ref=1", "", False),
                    ("en", "/clubs/real-madrid/", "?ref=1", "", False),
                ),
            },
            {
                "name": "club_hub_es_to_en_and_back",
                "start": "/es/clubes/barcelona/",
                "steps": (
                    ("en", "/clubs/barcelona/", "", "", False),
                    ("es", "/es/clubes/barcelona/", "", "", False),
                ),
            },
            {
                "name": "nation_hub_translated_slug_en_to_es_and_back",
                "start": "/nations/germany/",
                "steps": (
                    ("es", "/es/selecciones/alemania/", "", "", False),
                    ("en", "/nations/germany/", "", "", False),
                ),
            },
            {
                "name": "nation_hub_translated_slug_es_to_en_and_back",
                "start": "/es/selecciones/brasil/",
                "steps": (
                    ("en", "/nations/brazil/", "", "", False),
                    ("es", "/es/selecciones/brasil/", "", "", False),
                ),
            },
            {
                "name": "var_guide_en_to_es_and_back",
                "start": "/guides/football-trivia-mistakes/",
                "steps": (
                    ("es", "/es/guias/errores-trivia-futbol/", "", "", False),
                    ("en", "/guides/football-trivia-mistakes/", "", "", False),
                ),
            },
            {
                "name": "europa_league_hub_en_to_es_and_back",
                "start": "/leagues/europa-league/?ref=1#hub",
                "steps": (
                    ("es", "/es/ligas/europa-league/", "?ref=1", "#hub", False),
                    ("en", "/leagues/europa-league/", "?ref=1", "#hub", False),
                ),
            },
            {
                "name": "ballon_dor_hub_en_to_es_and_back",
                "start": "/awards/ballon-dor/?ref=1",
                "steps": (
                    ("es", "/es/premios/balon-de-oro/", "?ref=1", "", False),
                    ("en", "/awards/ballon-dor/", "?ref=1", "", False),
                ),
            },
            {
                "name": "clubs_directory_en_to_es_and_back",
                "start": "/clubs/",
                "steps": (
                    ("es", "/es/clubes/", "", "", False),
                    ("en", "/clubs/", "", "", False),
                ),
            },
            {
                "name": "new_club_hub_en_to_es_and_back",
                "start": "/clubs/sporting-cp/?ref=1",
                "steps": (
                    ("es", "/es/clubes/sporting-cp/", "?ref=1", "", False),
                    ("en", "/clubs/sporting-cp/", "?ref=1", "", False),
                ),
            },
            {
                "name": "new_club_hub_es_to_en_and_back",
                "start": "/es/clubes/flamengo/#top",
                "steps": (
                    ("en", "/clubs/flamengo/", "", "#top", False),
                    ("es", "/es/clubes/flamengo/", "", "#top", False),
                ),
            },
        )

        for case in transitions:
            with self.subTest(case=case["name"]):
                page, guard = self._new_guarded_page()
                start_resp = page.goto(f"{self.base_url}{case['start']}", wait_until="load")
                self.assertIsNotNone(
                    start_resp, f"{case['name']}: initial navigation response was None"
                )
                self.assertEqual(
                    start_resp.status,
                    200,
                    f"{case['name']}: initial load {case['start']} returned HTTP {start_resp.status}",
                )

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
                    with page.expect_navigation(wait_until="load", timeout=25000) as nav_info:
                        switcher_link.click()
                    nav_resp = nav_info.value
                    self.assertIsNotNone(
                        nav_resp,
                        f"{case['name']} -> {target_lang}: navigation response was None",
                    )
                    self.assertEqual(
                        nav_resp.status,
                        200,
                        f"{case['name']} -> {target_lang}: expected HTTP 200, got {nav_resp.status}",
                    )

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

                guard.assert_no_errors(case["name"])

    def test_clubs_directory_renders_all_40_club_links_en_and_es(self):
        """/clubs/ and /es/clubes/ render all 40 club hub links with valid localized href prefixes."""
        cases = (
            ("en", "/clubs/", "/clubs/", re.compile(r"^/clubs/([a-z0-9-]+)/$")),
            ("es", "/es/clubes/", "/es/clubes/", re.compile(r"^/es/clubes/([a-z0-9-]+)/$")),
        )
        slugs_by_lang: dict[str, set[str]] = {}

        for lang, route, expected_prefix, href_re in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_guarded_page()
                resp = page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self.assertIsNotNone(resp, f"{route}: navigation response was None")
                self.assertEqual(resp.status, 200, f"{route}: expected HTTP 200, got {resp.status}")
                self.assertEqual(
                    page.evaluate("() => document.documentElement.lang"),
                    lang,
                    f"{route}: expected <html lang='{lang}'>",
                )

                cards = page.evaluate(
                    """() => Array.from(
                        document.querySelectorAll('main section.grid a.glass-card')
                    ).map((a) => ({
                        href: a.getAttribute('href') || '',
                        title: (a.querySelector('h2')?.textContent || '').trim(),
                        text: (a.textContent || '').trim(),
                    }))"""
                )
                self.assertEqual(
                    len(cards),
                    40,
                    f"{route}: expected 40 club hub links, found {len(cards)}",
                )

                slugs: list[str] = []
                for card in cards:
                    href = card["href"]
                    self.assertTrue(
                        href.startswith(expected_prefix),
                        f"{route}: club link {href!r} must start with {expected_prefix!r}",
                    )
                    match = href_re.match(href)
                    self.assertIsNotNone(
                        match,
                        f"{route}: club link {href!r} does not match {href_re.pattern}",
                    )
                    self.assertTrue(
                        card["title"],
                        f"{route}: club link {href!r} is missing an <h2> title",
                    )
                    self.assertNotIn(
                        "<",
                        card["text"],
                        f"{route}: club link {href!r} contains broken markup in text: {card['text']!r}",
                    )
                    self.assertNotIn(
                        ">",
                        card["text"],
                        f"{route}: club link {href!r} contains broken markup in text: {card['text']!r}",
                    )
                    slugs.append(match.group(1))

                self.assertEqual(
                    len(set(slugs)),
                    40,
                    f"{route}: expected 40 unique club slugs, found {len(set(slugs))}",
                )
                slugs_by_lang[lang] = set(slugs)
                guard.assert_no_errors(f"clubs directory {route}")

        self.assertEqual(
            slugs_by_lang["en"],
            slugs_by_lang["es"],
            "EN /clubs/ and ES /es/clubes/ must expose identical 40 club slug sets",
        )

    def test_lobby_stats_modal_lazy_load_and_mobile_drilldown_en_and_es(self):
        """Lobby #lobby-stats-btn lazy-loads stats chunk, drills into a game, and restores focus on mobile."""
        cases = (
            ("en", "/index.html"),
            ("es", "/es/index.html"),
        )
        for lang, route in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_guarded_page(viewport={"width": 390, "height": 844})
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                page.evaluate(
                    """() => {
                        const sWon = new FootyUI.FootyStorage('top_transfers');
                        sWon.recordResult(101, true, 10, 10, false, 'win', { solveTimeSec: 54 });
                        const sPartial = new FootyUI.FootyStorage('top_scorers');
                        sPartial.recordResult(101, false, 7, 10, false, 'partial');
                    }"""
                )
                page.reload(wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                stats_btn = page.locator("#lobby-stats-btn")
                stats_btn.wait_for(state="visible", timeout=5000)

                with page.expect_response(
                    lambda resp: "/games/chunks/stats-" in resp.url and resp.url.endswith(".js"),
                    timeout=10000,
                ) as resp_info:
                    stats_btn.click()

                self.assertEqual(
                    resp_info.value.status,
                    200,
                    f"{route}: lazy stats chunk must return HTTP 200",
                )

                lobby_card = page.locator("#stats-modal .fa-stats-card--lobby")
                lobby_card.wait_for(state="visible", timeout=5000)

                row_btn = page.locator('#stats-modal button[data-lobby-game-id="top_transfers"]')
                row_btn.wait_for(state="visible", timeout=5000)
                row_btn.click()

                back_btn = page.locator("#stats-lobby-back-btn")
                back_btn.wait_for(state="visible", timeout=5000)
                drill_state = page.evaluate(
                    """() => {
                        const card = document.querySelector('#stats-modal .fa-stats-card--lobby');
                        const active = document.activeElement;
                        return {
                            isDrilldown: Boolean(card && card.classList.contains('is-drilldown')),
                            activeId: active ? active.id : '',
                        };
                    }"""
                )
                self.assertTrue(
                    drill_state["isDrilldown"],
                    f"{route}: lobby stats card should enter .is-drilldown on mobile",
                )
                self.assertEqual(
                    drill_state["activeId"],
                    "stats-lobby-back-btn",
                    f"{route}: mobile drill-down should focus #stats-lobby-back-btn",
                )

                back_btn.click()
                page.wait_for_function(
                    """() => {
                        const card = document.querySelector('#stats-modal .fa-stats-card--lobby');
                        return Boolean(card && !card.classList.contains('is-drilldown'));
                    }""",
                    timeout=5000,
                )
                returned_game_id = page.evaluate(
                    """() => document.activeElement?.getAttribute?.('data-lobby-game-id') || ''"""
                )
                self.assertEqual(
                    returned_game_id,
                    "top_transfers",
                    f"{route}: #stats-lobby-back-btn must restore focus to the selected game row",
                )

                guard.assert_no_errors(f"lobby stats modal {route}")

    def test_lobby_png_scorecard_download_en_and_es(self):
        """Clicking #fa-hub-share-image-btn after a completed game downloads a valid PNG in EN and ES."""
        png_signature = b"\x89PNG\r\n\x1a\n"
        cases = (
            ("en", "/index.html"),
            ("es", "/es/index.html"),
        )
        for lang, route in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                page.evaluate(
                    """() => {
                        const sWon = new FootyUI.FootyStorage('top_transfers');
                        sWon.recordResult(101, true, 10, 10, false, 'win', { solveTimeSec: 48 });
                    }"""
                )
                page.reload(wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                image_btn = page.locator("#fa-hub-share-image-btn")
                image_btn.wait_for(state="visible", timeout=5000)

                with page.expect_download(timeout=15000) as download_info:
                    image_btn.click()

                download = download_info.value
                with tempfile.TemporaryDirectory() as tmpdir:
                    target = Path(tmpdir) / (download.suggested_filename or "scorecard.png")
                    download.save_as(str(target))
                    data = target.read_bytes()

                self.assertGreater(len(data), len(png_signature), f"{route}: PNG must be non-empty")
                self.assertEqual(
                    data[:8],
                    png_signature,
                    f"{route}: downloaded file does not start with 8-byte PNG signature",
                )

                guard.assert_no_errors(f"lobby PNG scorecard {route}")

    def test_lobby_settings_daily_reminders_en_and_es(self):
        """Lobby Settings updates Google Calendar link and downloads a valid recurring .ics in EN and ES."""
        chosen_time = "19:45"
        cases = (
            ("en", "/index.html"),
            ("es", "/es/index.html"),
        )
        for lang, route in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                settings_btn = page.locator("#fa-settings-btn")
                settings_btn.wait_for(state="visible", timeout=5000)
                settings_btn.click()

                time_input = page.locator("#fa-reminder-time-input")
                time_input.wait_for(state="visible", timeout=5000)
                time_input.fill(chosen_time)
                time_input.dispatch_event("change")

                gcal_btn = page.locator("#fa-reminder-gcal-btn")
                gcal_btn.wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    """() => {
                        const a = document.getElementById('fa-reminder-gcal-btn');
                        const href = a ? a.getAttribute('href') || '' : '';
                        return href.includes('calendar.google.com') && href.includes('T194500');
                    }""",
                    timeout=5000,
                )
                gcal_href = gcal_btn.get_attribute("href") or ""
                self.assertIn("calendar.google.com", gcal_href)
                self.assertIn("RRULE%3AFREQ%3DDAILY", gcal_href)
                self.assertIn("T194500", gcal_href)

                ics_btn = page.locator("#fa-reminder-ics-btn")
                with page.expect_download(timeout=10000) as download_info:
                    ics_btn.click()

                download = download_info.value
                with tempfile.TemporaryDirectory() as tmpdir:
                    target = Path(tmpdir) / (download.suggested_filename or "reminder.ics")
                    download.save_as(str(target))
                    ics_text = target.read_text(encoding="utf-8")

                self.assertIn("BEGIN:VCALENDAR", ics_text)
                self.assertIn("RRULE:FREQ=DAILY", ics_text)
                self.assertIn("T194500", ics_text)
                self.assertNotIn(
                    "TZID=",
                    ics_text,
                    f"{route}: RFC 5545 floating reminder .ics must not emit TZID=",
                )
                self.assertRegex(
                    ics_text,
                    r"(?m)^DTSTART:\d{8}T194500\r?$",
                    f"{route}: expected floating DTSTART line at 19:45:00 in .ics",
                )
                self.assertRegex(
                    ics_text,
                    r"(?m)^DTEND:\d{8}T\d{6}\r?$",
                    f"{route}: expected floating DTEND line in .ics",
                )

                guard.assert_no_errors(f"lobby settings daily reminders {route}")

    def _seed_lobby_comeback_repair_state(self, page) -> None:
        """Install fixed UTC clock and seed localStorage for a repair_available comeback state."""
        page.clock.install(time="2026-12-23T12:00:00Z")
        page.add_init_script(
            """
            localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({
                version: 1,
                current: 3,
                best: 5,
                lastPlayedDate: '2026-12-21',
                freezes: 0,
                maxFreezes: 2,
                lastEarnedAtStreak: 0,
                frozenDates: [],
                repairedDates: []
            }));
            localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
                played: 3,
                won: 3,
                streak: 3,
                bestStreak: 3,
                lastPlayedDate: '2026-12-21',
                lastPuzzleNum: 100,
                history: {
                    '98': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-19' },
                    '99': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-20' },
                    '100': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-21' }
                }
            }));
            """
        )

    def test_lobby_comeback_states_and_streak_risk_play_ctas_en_and_es(self):
        """Comeback pill/tag labels (repair_available, freeze_ready, frozen_grace) and streak-at-risk Play CTAs work in EN and ES."""
        comeback_cases = (
            (
                "repair_available",
                0,
                [],
                "fa-daily-strip-streak--repair",
                {
                    "en": ("3-DAY STREAK · REPAIRABLE", "Repairable"),
                    "es": ("RACHA DE 3 DÍAS · REPARABLE", "Reparable"),
                },
            ),
            (
                "freeze_ready",
                1,
                [],
                "fa-daily-strip-streak--frost",
                {
                    "en": ("3-DAY STREAK · FREEZE READY", "Freeze Ready"),
                    "es": ("RACHA DE 3 DÍAS · ESCUDO LISTO", "Escudo Listo"),
                },
            ),
            (
                "frozen_grace",
                0,
                ["2026-12-22"],
                "fa-daily-strip-streak--frost",
                {
                    "en": ("3-DAY STREAK · PROTECTED", "Protected"),
                    "es": ("RACHA DE 3 DÍAS · PROTEGIDA", "Protegida"),
                },
            ),
        )
        locales = (("en", "/index.html", "/games/"), ("es", "/es/index.html", "/es/games/"))

        for lang, route, expected_game_prefix in locales:
            for status, freezes, frozen_dates, expected_cls, expected_copy in comeback_cases:
                with self.subTest(case="comeback", lang=lang, status=status):
                    page, guard = self._new_guarded_page()
                    try:
                        page.clock.install(time="2026-12-23T12:00:00Z")
                        page.add_init_script(
                            f"""
                        localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({{
                            version: 1,
                            current: 3,
                            best: 5,
                            lastPlayedDate: '2026-12-21',
                            freezes: {freezes},
                            maxFreezes: 2,
                            lastEarnedAtStreak: 0,
                            frozenDates: {json.dumps(frozen_dates)},
                            repairedDates: []
                        }}));
                        localStorage.setItem('footy_v2_top_transfers', JSON.stringify({{
                            played: 3,
                            won: 3,
                            streak: 3,
                            bestStreak: 3,
                            lastPlayedDate: '2026-12-21',
                            lastPuzzleNum: 100,
                            history: {{
                                '98': {{ won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-19' }},
                                '99': {{ won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-20' }},
                                '100': {{ won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-21' }}
                            }}
                        }}));
                        """
                        )
                        page.goto(f"{self.base_url}{route}", wait_until="load")
                        self._wait_for_lobby_cards(page, 14)

                        expected_pill_text, expected_tag_text = expected_copy[lang]
                        pill = page.locator("#fa-hub-arcade-streak-pill")
                        pill.wait_for(state="visible", timeout=5000)
                        self.assertEqual(
                            pill.get_attribute("data-comeback-status"),
                            status,
                            f"{route} ({status}): pill data-comeback-status mismatch",
                        )
                        self.assertIn(
                            expected_cls,
                            pill.get_attribute("class") or "",
                            f"{route} ({status}): pill CSS modifier class missing",
                        )
                        self.assertEqual(
                            pill.inner_text().strip(),
                            expected_pill_text,
                            f"{route} ({status}): lobby streak pill copy mismatch",
                        )

                        page.locator("#lobby-stats-btn").click()
                        tag = page.locator("#stats-val-comeback-tag")
                        tag.wait_for(state="visible", timeout=5000)
                        self.assertEqual(
                            tag.get_attribute("data-comeback-status"),
                            status,
                            f"{route} ({status}): #stats-val-comeback-tag data-comeback-status mismatch",
                        )
                        self.assertEqual(
                            tag.inner_text().strip(),
                            expected_tag_text,
                            f"{route} ({status}): #stats-val-comeback-tag copy mismatch",
                        )

                        guard.assert_no_errors(f"lobby comeback state {status} {route}")
                    finally:
                        page.context.close()

            # Streak-at-risk Play CTAs: lobby banner (#fa-streak-risk-play-btn) and Stats modal (#stats-streak-risk-play-btn)
            risk_seed = """
            localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({
                version: 1,
                current: 3,
                best: 5,
                lastPlayedDate: '2026-12-22',
                freezes: 0,
                maxFreezes: 2,
                lastEarnedAtStreak: 0,
                frozenDates: [],
                repairedDates: []
            }));
            localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
                played: 3,
                won: 3,
                streak: 3,
                bestStreak: 3,
                lastPlayedDate: '2026-12-22',
                lastPuzzleNum: 100,
                history: {
                    '98': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-20' },
                    '99': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-21' },
                    '100': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-22' }
                }
            }));
            """
            with self.subTest(case="streak_risk_lobby_play_cta", lang=lang):
                page, guard = self._new_guarded_page()
                try:
                    page.clock.install(time="2026-12-23T12:00:00Z")
                    page.add_init_script(risk_seed)
                    page.goto(f"{self.base_url}{route}", wait_until="load")
                    self._wait_for_lobby_cards(page, 14)

                    play_btn = page.locator("#fa-streak-risk-play-btn")
                    play_btn.wait_for(state="visible", timeout=5000)
                    href = play_btn.get_attribute("href") or ""
                    self.assertIn(
                        "games/",
                        href,
                        f"{route}: #fa-streak-risk-play-btn href should target a game, got {href!r}",
                    )
                    with page.expect_navigation(wait_until="load", timeout=25000):
                        play_btn.click()
                    self.assertTrue(
                        urlsplit(page.url).path.startswith(expected_game_prefix),
                        f"{route}: clicking #fa-streak-risk-play-btn should navigate to an unplayed {lang} game, got {page.url!r}",
                    )
                    guard.assert_no_errors(f"lobby streak-risk play CTA {route}")
                finally:
                    page.context.close()

            with self.subTest(case="streak_risk_stats_play_cta", lang=lang):
                page, guard = self._new_guarded_page()
                try:
                    page.clock.install(time="2026-12-23T12:00:00Z")
                    page.add_init_script(risk_seed)
                    page.goto(f"{self.base_url}{route}", wait_until="load")
                    self._wait_for_lobby_cards(page, 14)

                    page.locator("#lobby-stats-btn").click()
                    stats_play_btn = page.locator("#stats-streak-risk-play-btn")
                    stats_play_btn.wait_for(state="visible", timeout=5000)
                    href = stats_play_btn.get_attribute("href") or ""
                    self.assertIn(
                        "games/",
                        href,
                        f"{route}: #stats-streak-risk-play-btn href should target a game, got {href!r}",
                    )
                    with page.expect_navigation(wait_until="load", timeout=25000):
                        stats_play_btn.click()
                    self.assertTrue(
                        urlsplit(page.url).path.startswith(expected_game_prefix),
                        f"{route}: clicking #stats-streak-risk-play-btn should navigate to an unplayed {lang} game, got {page.url!r}",
                    )
                    guard.assert_no_errors(f"stats streak-risk play CTA {route}")
                finally:
                    page.context.close()

    def test_day2_habit_nudge_banner_en_and_es(self):
        """Day-2 players with a 1-day streak see the Day-2 habit banner on Lobby and Stats modal with Play, Remind Me, and synced Dismiss."""
        day1_seed = """
        localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({
            version: 1,
            current: 1,
            best: 1,
            lastPlayedDate: '2026-12-22',
            freezes: 0,
            maxFreezes: 2,
            lastEarnedAtStreak: 0,
            frozenDates: [],
            repairedDates: []
        }));
        localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
            played: 1,
            won: 1,
            streak: 1,
            bestStreak: 1,
            lastPlayedDate: '2026-12-22',
            lastPuzzleNum: 100,
            history: {
                '100': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-22' }
            }
        }));
        """
        locales = (
            ("en", "/index.html", "/games/", "Make it a 2-day streak today!"),
            ("es", "/es/index.html", "/es/games/", "¡Consigue hoy una racha de 2 días!"),
        )
        for lang, route, expected_game_prefix, expected_title in locales:
            with self.subTest(case="day2_lobby_and_stats_sync", lang=lang):
                page, guard = self._new_guarded_page()
                page.clock.install(time="2026-12-23T12:00:00Z")
                page.add_init_script(day1_seed)
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                lobby_banner = page.locator("#fa-streak-risk-banner")
                lobby_banner.wait_for(state="visible", timeout=5000)
                self.assertIn(
                    "fa-streak-risk-banner--day1", lobby_banner.get_attribute("class") or ""
                )
                self.assertEqual(lobby_banner.get_attribute("data-risk-tier"), "day1_nudge")
                self.assertIn(expected_title, lobby_banner.inner_text())

                # Open Stats modal -> same Day-2 habit variant appears
                page.locator("#lobby-stats-btn").click()
                stats_banner = page.locator("#stats-streak-risk-banner")
                stats_banner.wait_for(state="visible", timeout=5000)
                self.assertIn(
                    "fa-streak-risk-banner--day1", stats_banner.get_attribute("class") or ""
                )
                self.assertEqual(stats_banner.get_attribute("data-risk-tier"), "day1_nudge")
                self.assertIn(expected_title, stats_banner.inner_text())
                self.assertEqual(
                    page.locator("#stats-streak-risk-play-btn").get_attribute(
                        "data-banner-variant"
                    ),
                    "day1_nudge",
                )

                # Dismiss from Stats modal hides both banners for the current UTC day
                page.locator("#stats-streak-risk-dismiss-btn").click()
                self.assertEqual(page.locator("#stats-streak-risk-banner").count(), 0)
                self.assertEqual(page.locator("#fa-streak-risk-banner").count(), 0)
                self.assertEqual(
                    page.evaluate("localStorage.getItem('footy_v2_streak_risk_dismissed')"),
                    "2026-12-23",
                )
                guard.assert_no_errors(f"day2 habit banner sync {route}")

            with self.subTest(case="day2_lobby_play_cta", lang=lang):
                page, guard = self._new_guarded_page()
                page.clock.install(time="2026-12-23T12:00:00Z")
                page.add_init_script(day1_seed)
                page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                play_btn = page.locator("#fa-streak-risk-play-btn")
                play_btn.wait_for(state="visible", timeout=5000)
                with page.expect_navigation(wait_until="networkidle", timeout=25000):
                    play_btn.click()
                self.assertTrue(
                    urlsplit(page.url).path.startswith(expected_game_prefix),
                    f"{route}: Day-2 Play CTA should navigate to localized game, got {page.url!r}",
                )
                guard.assert_no_errors(f"day2 lobby play CTA {route}")

    def test_mobile_day2_habit_banner_compact_layout_en_es_pt(self):
        """Mobile 320x568 and 390x844 EN/ES/PT-BR lobbies render compact single-row Day-2 banner (<72px), short copy, 44px hit targets, hidden Remind Me, and zero overflow."""
        day1_seed = """
        localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({
            version: 1,
            current: 1,
            best: 1,
            lastPlayedDate: '2026-12-22',
            freezes: 0,
            maxFreezes: 2,
            lastEarnedAtStreak: 0,
            frozenDates: [],
            repairedDates: []
        }));
        localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
            played: 1,
            won: 1,
            streak: 1,
            bestStreak: 1,
            lastPlayedDate: '2026-12-22',
            lastPuzzleNum: 100,
            history: {
                '100': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-22' }
            }
        }));
        """
        viewports = (
            {"width": 320, "height": 568},
            {"width": 390, "height": 844},
        )
        locales = (
            ("en", "/index.html", "Make it a 2-day streak!", "Play"),
            ("es", "/es/index.html", "¡Racha de 2 días hoy!", "Jugar"),
            ("pt", "/pt/index.html", "Chegue a 2 dias hoje!", "Jogar"),
        )

        for lang, route, expected_short_title, expected_short_cta in locales:
            for viewport in viewports:
                vp_label = f"{viewport['width']}x{viewport['height']}"
                with self.subTest(lang=lang, route=route, viewport=vp_label):
                    page, guard = self._new_guarded_page(viewport=viewport)
                    try:
                        page.clock.install(time="2026-12-23T12:00:00Z")
                        page.add_init_script(day1_seed)
                        page.goto(f"{self.base_url}{route}", wait_until="load")
                        self._wait_for_lobby_cards(page, 14)
                        page.wait_for_function(
                            """() => {
                                const link = document.querySelector('link[href*="footy-lobby-deferred"]');
                                return !link || (link.media === 'all' && Boolean(link.sheet));
                            }""",
                            timeout=5000,
                        )

                        banner = page.locator("#fa-streak-risk-banner.fa-streak-risk-banner--day1")
                        banner.wait_for(state="visible", timeout=5000)
                        self.assertEqual(
                            banner.get_attribute("data-risk-tier"),
                            "day1_nudge",
                            f"{route} ({vp_label}): expected day1_nudge risk tier",
                        )

                        state = page.evaluate(
                            """() => {
                                const bannerEl = document.getElementById('fa-streak-risk-banner');
                                const bannerStyle = getComputedStyle(bannerEl);
                                const bannerRect = bannerEl.getBoundingClientRect();
                                const shortEls = Array.from(
                                    bannerEl.querySelectorAll('.fa-streak-risk-cta-short')
                                );
                                const fullEls = Array.from(
                                    bannerEl.querySelectorAll('.fa-streak-risk-cta-full')
                                );
                                const remindEl = bannerEl.querySelector('.fa-streak-risk-remind-cta');
                                const playEl = document.getElementById('fa-streak-risk-play-btn');
                                const playRect = playEl ? playEl.getBoundingClientRect() : null;
                                const dismissEl = document.getElementById('fa-streak-risk-dismiss-btn');
                                const dismissRect = dismissEl ? dismissEl.getBoundingClientRect() : null;
                                return {
                                    flexDirection: bannerStyle.flexDirection,
                                    bannerHeight: bannerRect.height,
                                    shortCount: shortEls.length,
                                    shortDisplays: shortEls.map((el) => getComputedStyle(el).display),
                                    shortTexts: shortEls.map((el) => el.textContent.trim()),
                                    fullCount: fullEls.length,
                                    fullDisplays: fullEls.map((el) => getComputedStyle(el).display),
                                    remindPresent: Boolean(remindEl),
                                    remindDisplay: remindEl ? getComputedStyle(remindEl).display : null,
                                    playAriaLabel: playEl?.getAttribute('aria-label') || '',
                                    playWidth: playRect ? playRect.width : 0,
                                    playHeight: playRect ? playRect.height : 0,
                                    dismissWidth: dismissRect ? dismissRect.width : 0,
                                    dismissHeight: dismissRect ? dismissRect.height : 0,
                                    scrollWidth: document.documentElement.scrollWidth,
                                    innerWidth: window.innerWidth,
                                };
                            }"""
                        )

                        self.assertEqual(
                            state["flexDirection"],
                            "row",
                            f"{route} ({vp_label}): Day-2 banner must stay single-row",
                        )
                        self.assertLess(
                            state["bannerHeight"],
                            72,
                            f"{route} ({vp_label}): Day-2 banner height {state['bannerHeight']}px exceeded 72px",
                        )
                        self.assertGreaterEqual(
                            state["shortCount"],
                            3,
                            f"{route} ({vp_label}): expected short spans for title, desc, and Play CTA",
                        )
                        for disp in state["shortDisplays"]:
                            self.assertNotEqual(
                                disp,
                                "none",
                                f"{route} ({vp_label}): .fa-streak-risk-cta-short must be visible on mobile",
                            )
                        self.assertIn(expected_short_title, state["shortTexts"])
                        self.assertIn(expected_short_cta, state["shortTexts"])

                        self.assertGreaterEqual(
                            state["fullCount"],
                            3,
                            f"{route} ({vp_label}): expected full spans for title, desc, and Play CTA",
                        )
                        for disp in state["fullDisplays"]:
                            self.assertEqual(
                                disp,
                                "none",
                                f"{route} ({vp_label}): .fa-streak-risk-cta-full must be hidden on mobile",
                            )
                        self.assertTrue(
                            state["remindPresent"],
                            f"{route} ({vp_label}): expected .fa-streak-risk-remind-cta in DOM",
                        )
                        self.assertEqual(
                            state["remindDisplay"],
                            "none",
                            f"{route} ({vp_label}): .fa-streak-risk-remind-cta must be hidden below 480px",
                        )
                        self.assertTrue(
                            bool(state["playAriaLabel"].strip()),
                            f"{route} ({vp_label}): #fa-streak-risk-play-btn must have full aria-label",
                        )
                        self.assertGreaterEqual(
                            state["playWidth"],
                            44,
                            f"{route} ({vp_label}): Play CTA width {state['playWidth']}px < 44px",
                        )
                        self.assertGreaterEqual(
                            state["playHeight"],
                            44,
                            f"{route} ({vp_label}): Play CTA height {state['playHeight']}px < 44px",
                        )
                        self.assertGreaterEqual(
                            state["dismissWidth"],
                            44,
                            f"{route} ({vp_label}): Dismiss button width {state['dismissWidth']}px < 44px",
                        )
                        self.assertGreaterEqual(
                            state["dismissHeight"],
                            44,
                            f"{route} ({vp_label}): Dismiss button height {state['dismissHeight']}px < 44px",
                        )
                        self.assertLessEqual(
                            state["scrollWidth"],
                            state["innerWidth"],
                            f"{route} ({vp_label}): horizontal overflow {state['scrollWidth']} > {state['innerWidth']}",
                        )
                        guard.assert_no_errors(f"mobile day2 habit banner {route} ({vp_label})")
                    finally:
                        page.context.close()

    def test_mobile_streak_banner_accessibility_tree_en_es_pt(self):
        """CDP Accessibility.getFullAXTree exposes short copy at 320x667 and full copy without duplication at 480x667 across EN/ES/PT and all three banner states."""
        state_seeds = {
            "at_risk": """
            localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({
                version: 1,
                current: 3,
                best: 5,
                lastPlayedDate: '2026-12-22',
                freezes: 1,
                maxFreezes: 2,
                lastEarnedAtStreak: 3,
                frozenDates: [],
                repairedDates: []
            }));
            localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
                played: 3,
                won: 3,
                streak: 3,
                bestStreak: 3,
                lastPlayedDate: '2026-12-22',
                lastPuzzleNum: 100,
                history: {
                    '98': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-20' },
                    '99': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-21' },
                    '100': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-22' }
                }
            }));
            """,
            "comeback": """
            localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({
                version: 1,
                current: 3,
                best: 5,
                lastPlayedDate: '2026-12-21',
                freezes: 0,
                maxFreezes: 2,
                lastEarnedAtStreak: 0,
                frozenDates: [],
                repairedDates: []
            }));
            localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
                played: 3,
                won: 3,
                streak: 3,
                bestStreak: 3,
                lastPlayedDate: '2026-12-21',
                lastPuzzleNum: 100,
                history: {
                    '98': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-19' },
                    '99': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-20' },
                    '100': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-21' }
                }
            }));
            """,
            "day1_nudge": """
            localStorage.setItem('footy_v2_arcade_streak', JSON.stringify({
                version: 1,
                current: 1,
                best: 1,
                lastPlayedDate: '2026-12-22',
                freezes: 0,
                maxFreezes: 2,
                lastEarnedAtStreak: 0,
                frozenDates: [],
                repairedDates: []
            }));
            localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
                played: 1,
                won: 1,
                streak: 1,
                bestStreak: 1,
                lastPlayedDate: '2026-12-22',
                lastPuzzleNum: 100,
                history: {
                    '100': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-22' }
                }
            }));
            """,
        }

        expected_copy = {
            "en": {
                "route": "/index.html",
                "at_risk": (
                    "3-day streak at risk",
                    "1 game today ·",
                    "Your 3-day Played Streak is at risk!",
                    "Complete 1 game today before",
                ),
                "comeback": (
                    "3-day streak repairable",
                    "1 yesterday puzzle ·",
                    "Your 3-day Played Streak can be repaired!",
                    "Complete 1 yesterday archive puzzle before",
                ),
                "day1_nudge": (
                    "Make it a 2-day streak!",
                    "1 game today ·",
                    "Make it a 2-day streak today!",
                    "You started a 1-day streak yesterday.",
                ),
            },
            "es": {
                "route": "/es/index.html",
                "at_risk": (
                    "Racha de 3 días en riesgo",
                    "1 juego hoy ·",
                    "¡Tu Racha Jugada de 3 días está en riesgo!",
                    "Completa 1 juego hoy antes de",
                ),
                "comeback": (
                    "Racha de 3 días reparable",
                    "1 puzzle de ayer ·",
                    "¡Tu Racha Jugada de 3 días se puede reparar!",
                    "Completa 1 puzzle del archivo de ayer antes de",
                ),
                "day1_nudge": (
                    "¡Racha de 2 días hoy!",
                    "1 juego hoy ·",
                    "¡Consigue hoy una racha de 2 días!",
                    "Ayer empezaste una racha de 1 día.",
                ),
            },
            "pt": {
                "route": "/pt/index.html",
                "at_risk": (
                    "Sequência de 3 dias em risco",
                    "1 jogo hoje ·",
                    "Sua sequência de 3 dias está em risco!",
                    "Complete 1 jogo hoje antes de",
                ),
                "comeback": (
                    "Sequência de 3 dias reparável",
                    "1 puzzle de ontem ·",
                    "Sua sequência de 3 dias pode ser recuperada!",
                    "Complete 1 desafio de ontem no arquivo antes de",
                ),
                "day1_nudge": (
                    "Chegue a 2 dias hoje!",
                    "1 jogo hoje ·",
                    "Chegue a 2 dias seguidos hoje!",
                    "Você começou uma sequência de 1 dia ontem.",
                ),
            },
        }

        viewports = (
            {"width": 320, "height": 667},
            {"width": 480, "height": 667},
        )

        def _get_banner_ax_static_texts(cdp) -> tuple[str, list[str]]:
            doc = cdp.send("DOM.getDocument", {"depth": -1})
            query = cdp.send(
                "DOM.querySelector",
                {"nodeId": doc["root"]["nodeId"], "selector": "#fa-streak-risk-banner"},
            )
            desc = cdp.send("DOM.describeNode", {"nodeId": query["nodeId"]})
            target_backend_id = desc["node"]["backendNodeId"]
            tree = cdp.send("Accessibility.getFullAXTree")
            nodes = tree.get("nodes", [])
            by_id = {n["nodeId"]: n for n in nodes}
            status_node = next(
                (n for n in nodes if n.get("backendDOMNodeId") == target_backend_id),
                None,
            )
            self.assertIsNotNone(status_node, "Expected #fa-streak-risk-banner in AXTree")
            status_role = (status_node.get("role") or {}).get("value", "")
            static_texts: list[str] = []

            def _walk(node_id: str) -> None:
                node = by_id.get(node_id)
                if not node:
                    return
                if not node.get("ignored"):
                    role = (node.get("role") or {}).get("value", "")
                    name = (node.get("name") or {}).get("value", "")
                    if role == "StaticText" and name.strip():
                        static_texts.append(name.strip())
                for child_id in node.get("childIds", []):
                    _walk(child_id)

            _walk(status_node["nodeId"])
            return status_role, static_texts

        for lang, lang_spec in expected_copy.items():
            route = lang_spec["route"]
            for state_name, seed in state_seeds.items():
                short_title, short_desc_prefix, full_title, full_desc_prefix = lang_spec[state_name]
                for viewport in viewports:
                    vp_label = f"{viewport['width']}x{viewport['height']}"
                    with self.subTest(lang=lang, state=state_name, viewport=vp_label):
                        page, guard = self._new_guarded_page(viewport=viewport)
                        try:
                            page.clock.install(time="2026-12-23T12:00:00Z")
                            page.add_init_script(seed)
                            page.goto(f"{self.base_url}{route}", wait_until="load")
                            self._wait_for_lobby_cards(page, 14)
                            page.wait_for_function(
                                """() => {
                                    const link = document.querySelector('link[href*="footy-lobby-deferred"]');
                                    return !link || (link.media === 'all' && Boolean(link.sheet));
                                }""",
                                timeout=5000,
                            )

                            banner = page.locator("#fa-streak-risk-banner")
                            banner.wait_for(state="visible", timeout=5000)

                            cdp = page.context.new_cdp_session(page)
                            try:
                                role, static_texts = _get_banner_ax_static_texts(cdp)
                            finally:
                                cdp.detach()

                            self.assertEqual(
                                role,
                                "status",
                                f"{route} {state_name} ({vp_label}): expected role='status' on #fa-streak-risk-banner",
                            )
                            if viewport["width"] < 480:
                                self.assertIn(
                                    short_title,
                                    static_texts,
                                    f"{route} {state_name} ({vp_label}): missing short title in AXTree: {static_texts!r}",
                                )
                                self.assertTrue(
                                    any(t.startswith(short_desc_prefix) for t in static_texts),
                                    f"{route} {state_name} ({vp_label}): missing short desc ({short_desc_prefix!r}) in AXTree: {static_texts!r}",
                                )
                                self.assertNotIn(
                                    full_title,
                                    static_texts,
                                    f"{route} {state_name} ({vp_label}): hidden full title leaked into AXTree: {static_texts!r}",
                                )
                                self.assertFalse(
                                    any(t.startswith(full_desc_prefix) for t in static_texts),
                                    f"{route} {state_name} ({vp_label}): hidden full desc leaked into AXTree: {static_texts!r}",
                                )
                            else:
                                self.assertIn(
                                    full_title,
                                    static_texts,
                                    f"{route} {state_name} ({vp_label}): missing full title in AXTree: {static_texts!r}",
                                )
                                self.assertTrue(
                                    any(t.startswith(full_desc_prefix) for t in static_texts),
                                    f"{route} {state_name} ({vp_label}): missing full desc ({full_desc_prefix!r}) in AXTree: {static_texts!r}",
                                )
                                self.assertNotIn(
                                    short_title,
                                    static_texts,
                                    f"{route} {state_name} ({vp_label}): hidden short title duplicated in AXTree: {static_texts!r}",
                                )
                                self.assertFalse(
                                    any(t.startswith(short_desc_prefix) for t in static_texts),
                                    f"{route} {state_name} ({vp_label}): hidden short desc duplicated in AXTree: {static_texts!r}",
                                )
                            guard.assert_no_errors(
                                f"streak banner AXTree {route} {state_name} ({vp_label})"
                            )
                        finally:
                            page.context.close()

    def test_mobile_lobby_chrome_streak_repair_and_compact_counts_en_and_es(self):
        """Mobile 320x568 and 390x667 EN/ES lobbies render compact streak-repair banner, short CTA copy, compact filter count, and zero overflow."""
        viewports = (
            {"width": 320, "height": 568},
            {"width": 390, "height": 667},
        )
        en_total = len(self.active_games_by_locale.get("en", self.expected_game_ids))
        es_total = len(self.active_games_by_locale.get("es", self.expected_game_ids))
        locales = (
            ("en", "/index.html", "/games/", f"{en_total}/{en_total}", f"/{en_total}", en_total),
            (
                "es",
                "/es/index.html",
                "/es/games/",
                f"{es_total} de {es_total}",
                f" de {es_total}",
                es_total,
            ),
        )

        for (
            lang,
            route,
            expected_prefix,
            expected_compact,
            filtered_suffix,
            expected_total,
        ) in locales:
            for viewport in viewports:
                vp_label = f"{viewport['width']}x{viewport['height']}"
                with self.subTest(lang=lang, route=route, viewport=vp_label):
                    page, guard = self._new_guarded_page(viewport=viewport)
                    self._seed_lobby_comeback_repair_state(page)
                    page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                    self._wait_for_lobby_cards(page, expected_total)
                    page.wait_for_function(
                        """() => {
                            const link = document.querySelector('link[href*="footy-lobby-deferred"]');
                            return !link || (link.media === 'all' && Boolean(link.sheet));
                        }""",
                        timeout=5000,
                    )

                    banner = page.locator("#fa-streak-risk-banner")
                    banner.wait_for(state="visible", timeout=5000)
                    self.assertEqual(
                        banner.get_attribute("data-comeback-status"),
                        "repair_available",
                        f"{route} ({vp_label}): expected repair_available banner status",
                    )

                    banner_state = page.evaluate(
                        """() => {
                            const bannerEl = document.getElementById('fa-streak-risk-banner');
                            const bannerStyle = getComputedStyle(bannerEl);
                            const bannerRect = bannerEl.getBoundingClientRect();
                            const shortEls = Array.from(
                                bannerEl.querySelectorAll('.fa-streak-risk-cta-short')
                            );
                            const fullEls = Array.from(
                                bannerEl.querySelectorAll('.fa-streak-risk-cta-full')
                            );
                            const remindEl = bannerEl.querySelector('.fa-streak-risk-remind-cta');
                            const ctaEl = document.getElementById('fa-streak-comeback-cta');
                            const ctaRect = ctaEl ? ctaEl.getBoundingClientRect() : null;
                            const countEl = document.querySelector('.fa-filter-count[data-compact-count]');
                            const countStyle = countEl ? getComputedStyle(countEl) : null;
                            const countAfter = countEl ? getComputedStyle(countEl, '::after').content : '';
                            return {
                                flexDirection: bannerStyle.flexDirection,
                                bannerHeight: bannerRect.height,
                                shortCount: shortEls.length,
                                shortDisplays: shortEls.map((el) => getComputedStyle(el).display),
                                fullCount: fullEls.length,
                                fullDisplays: fullEls.map((el) => getComputedStyle(el).display),
                                remindPresent: Boolean(remindEl),
                                remindDisplay: remindEl ? getComputedStyle(remindEl).display : null,
                                ctaHeight: ctaRect ? ctaRect.height : 0,
                                ctaAction: ctaEl?.getAttribute('data-comeback-action') || '',
                                ctaHref: ctaEl?.getAttribute('href') || '',
                                compactCountAttr: countEl?.getAttribute('data-compact-count') || '',
                                countFontSize: countStyle ? countStyle.fontSize : '',
                                countAfterContent: countAfter,
                                scrollWidth: document.documentElement.scrollWidth,
                                innerWidth: window.innerWidth,
                            };
                        }"""
                    )

                    self.assertEqual(
                        banner_state["flexDirection"],
                        "row",
                        f"{route} ({vp_label}): #fa-streak-risk-banner must stay single-row",
                    )
                    self.assertLess(
                        banner_state["bannerHeight"],
                        72,
                        f"{route} ({vp_label}): #fa-streak-risk-banner height {banner_state['bannerHeight']}px exceeded 72px",
                    )
                    self.assertGreater(
                        banner_state["shortCount"],
                        0,
                        f"{route} ({vp_label}): expected .fa-streak-risk-cta-short elements",
                    )
                    for disp in banner_state["shortDisplays"]:
                        self.assertNotEqual(
                            disp,
                            "none",
                            f"{route} ({vp_label}): .fa-streak-risk-cta-short must be visible on mobile",
                        )
                    self.assertGreater(
                        banner_state["fullCount"],
                        0,
                        f"{route} ({vp_label}): expected .fa-streak-risk-cta-full elements",
                    )
                    for disp in banner_state["fullDisplays"]:
                        self.assertEqual(
                            disp,
                            "none",
                            f"{route} ({vp_label}): .fa-streak-risk-cta-full must be hidden on mobile",
                        )
                    if banner_state["remindPresent"]:
                        self.assertEqual(
                            banner_state["remindDisplay"],
                            "none",
                            f"{route} ({vp_label}): .fa-streak-risk-remind-cta must be hidden on mobile",
                        )

                    self.assertGreaterEqual(
                        banner_state["ctaHeight"],
                        44,
                        f"{route} ({vp_label}): #fa-streak-comeback-cta height {banner_state['ctaHeight']}px must be >= 44px",
                    )
                    self.assertEqual(
                        banner_state["ctaAction"],
                        "repair",
                        f"{route} ({vp_label}): #fa-streak-comeback-cta data-comeback-action mismatch",
                    )
                    self.assertTrue(
                        banner_state["ctaHref"].startswith(expected_prefix)
                        and banner_state["ctaHref"].endswith("_d1.html"),
                        f"{route} ({vp_label}): expected localized *_d1.html href, got {banner_state['ctaHref']!r}",
                    )

                    self.assertEqual(
                        banner_state["compactCountAttr"],
                        expected_compact,
                        f"{route} ({vp_label}): data-compact-count mismatch",
                    )
                    self.assertEqual(
                        banner_state["countFontSize"],
                        "0px",
                        f"{route} ({vp_label}): .fa-filter-count[data-compact-count] must set font-size: 0px on mobile",
                    )
                    self.assertIn(
                        expected_compact,
                        banner_state["countAfterContent"],
                        f"{route} ({vp_label}): .fa-filter-count::after content mismatch: {banner_state['countAfterContent']!r}",
                    )
                    self.assertLessEqual(
                        banner_state["scrollWidth"],
                        banner_state["innerWidth"],
                        f"{route} ({vp_label}): horizontal overflow detected ({banner_state['scrollWidth']} > {banner_state['innerWidth']})",
                    )

                    # Click a category filter chip and confirm compact count updates with zero horizontal overflow
                    category_chip = page.locator(
                        "#fa-lobby-filters button.fa-filter-chip[data-category='transfers']"
                    )
                    category_chip.wait_for(state="visible", timeout=5000)
                    category_chip.click()
                    page.wait_for_function(
                        """(initialCount) => {
                            const el = document.querySelector('.fa-filter-count[data-compact-count]');
                            return Boolean(el) && el.getAttribute('data-compact-count') !== initialCount;
                        }""",
                        arg=expected_compact,
                        timeout=5000,
                    )
                    post_filter = page.evaluate(
                        """() => {
                            const countEl = document.querySelector('.fa-filter-count[data-compact-count]');
                            return {
                                compactCountAttr: countEl?.getAttribute('data-compact-count') || '',
                                scrollWidth: document.documentElement.scrollWidth,
                                innerWidth: window.innerWidth,
                            };
                        }"""
                    )
                    self.assertTrue(
                        post_filter["compactCountAttr"].endswith(filtered_suffix),
                        f"{route} ({vp_label}): filtered data-compact-count mismatch: {post_filter['compactCountAttr']!r}",
                    )
                    self.assertLessEqual(
                        post_filter["scrollWidth"],
                        post_filter["innerWidth"],
                        f"{route} ({vp_label}): horizontal overflow after filter click ({post_filter['scrollWidth']} > {post_filter['innerWidth']})",
                    )

                    # Click #fa-streak-comeback-cta and verify localized *_d1.html navigation without errors
                    cta_btn = page.locator("#fa-streak-comeback-cta")
                    with page.expect_navigation(wait_until="networkidle", timeout=25000):
                        cta_btn.click()
                    nav_path = urlsplit(page.url).path
                    self.assertTrue(
                        nav_path.startswith(expected_prefix) and nav_path.endswith("_d1.html"),
                        f"{route} ({vp_label}): clicking #fa-streak-comeback-cta navigated to unexpected path {nav_path!r}",
                    )
                    guard.assert_no_errors(f"mobile lobby streak repair {lang} {vp_label}")

    def test_lobby_utc_midnight_rollover_and_live_sync(self):
        """Open Lobby refreshes strip, cards, stats, and games.json across 00:00 UTC, storage, and pageshow."""
        page, guard = self._new_guarded_page()
        games_json_fetches = 0

        def _count_games_json(route):
            nonlocal games_json_fetches
            games_json_fetches += 1
            route.continue_()

        page.route("**/games.json*", _count_games_json)
        page.clock.install(time="2026-12-23T23:59:58Z")
        page.add_init_script(
            """
            localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
                played: 5, won: 5, streak: 5, bestStreak: 5,
                lastPlayedDate: '2026-12-23', lastPuzzleNum: 150,
                history: { '150': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-23' } }
            }));
            localStorage.setItem('footy_v2_club_connect', JSON.stringify({
                played: 3, won: 3, streak: 3, bestStreak: 3,
                lastPlayedDate: '2026-12-23', lastPuzzleNum: 146,
                history: { '146': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-23' } }
            }));
            """
        )

        page.goto(f"{self.base_url}/index.html", wait_until="domcontentloaded")
        self._wait_for_lobby_cards(page, 14)
        page.wait_for_selector("#fa-hub-reset-timer", timeout=5000)

        strip = page.locator("#fa-daily-progress-strip")
        self.assertIn("2 / 14", strip.inner_text())
        self.assertEqual(
            page.locator('#games-grid a[data-game-id="top_transfers"]').get_attribute(
                "data-card-status"
            ),
            "won",
        )
        fetches_before_rollover = games_json_fetches

        # Advance clock across 00:00:00 UTC -> open Lobby must auto-refresh without reload
        page.clock.fast_forward(4000)
        page.wait_for_function(
            """() => {
                const strip = document.getElementById('fa-daily-progress-strip');
                return strip && strip.textContent.includes('0 / 14');
            }""",
            timeout=5000,
        )
        self.assertGreater(
            games_json_fetches,
            fetches_before_rollover,
            "00:00 UTC rollover must re-fetch games.json",
        )
        self.assertEqual(
            page.locator('#games-grid a[data-game-id="top_transfers"]').get_attribute(
                "data-card-status"
            ),
            "unplayed",
            "Day D+1 card must reset to unplayed after 00:00 UTC rollover",
        )

        # Cross-tab storage write updates Lobby strip and card badge immediately
        page.evaluate(
            """() => {
                const key = 'footy_v2_top_transfers';
                const val = JSON.stringify({
                    played: 6, won: 6, streak: 6, bestStreak: 6,
                    lastPlayedDate: '2026-12-24', lastPuzzleNum: 151,
                    history: {
                        '150': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-23' },
                        '151': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-24' }
                    }
                });
                localStorage.setItem(key, val);
                window.dispatchEvent(new StorageEvent('storage', { key, newValue: val }));
            }"""
        )
        self.assertIn("1 / 14", strip.inner_text())
        self.assertEqual(
            page.locator('#games-grid a[data-game-id="top_transfers"]').get_attribute(
                "data-card-status"
            ),
            "won",
        )

        # bfcache pageshow restore updates Lobby strip and card badge immediately
        page.evaluate(
            """() => {
                const key = 'footy_v2_club_connect';
                localStorage.setItem(key, JSON.stringify({
                    played: 4, won: 4, streak: 4, bestStreak: 4,
                    lastPlayedDate: '2026-12-24', lastPuzzleNum: 147,
                    history: {
                        '146': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-23' },
                        '147': { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-24' }
                    }
                }));
                window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
            }"""
        )
        self.assertIn("2 / 14", strip.inner_text())
        self.assertEqual(
            page.locator('#games-grid a[data-game-id="club_connect"]').get_attribute(
                "data-card-status"
            ),
            "won",
        )

        guard.assert_no_errors("lobby UTC rollover and live sync")

    def test_lobby_unified_bit_and_live_archive_progress(self):
        """Lobby card archive badge unifies bit_<n> and canonical-date live <n> history, ignores mismatched dates, and targets first unplayed _d<N>.html."""
        for locale, route in (("en", "/index.html"), ("es", "/es/index.html")):
            with self.subTest(locale=locale, route=route):
                page, guard = self._new_guarded_page()
                page.clock.install(time="2026-12-23T12:00:00Z")
                page.clock.pause_at("2026-12-23T12:00:00Z")
                # On 2026-12-23, top_transfers (launchDate 2026-07-27) is puzzle #150.
                # Archive window covers d=1..7 (#149..#143):
                #   d=1 (#149): bit_149 archive win -> counted (1)
                #   d=2 (#148): live '148' with canonical date 2026-12-21 -> counted (2)
                #   d=3 (#147): live '147' with mismatched date 2026-01-01 -> ignored (first unplayed!)
                #   d=4 (#146): bit_146 archive win -> counted (3)
                #   d=5 (#145): live '145' with canonical date 2026-12-18 -> counted (4)
                page.add_init_script(
                    """
                    localStorage.setItem('footy_v2_top_transfers', JSON.stringify({
                        played: 4, won: 4, streak: 0, bestStreak: 2,
                        lastPlayedDate: '2026-12-21', lastPuzzleNum: 148,
                        history: {
                            'bit_149': { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-23' },
                            '148': { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-21' },
                            '147': { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-01-01' },
                            'bit_146': { won: true, outcome: 'win', score: 10, maxScore: 10, date: '2026-12-22' },
                            '145': { won: true, outcome: 'partial', score: 7, maxScore: 10, date: '2026-12-18' }
                        }
                    }));
                    """
                )

                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                self._wait_for_lobby_cards(page, 14)
                page.wait_for_selector(
                    '#games-grid a[data-archive-game-id="top_transfers"]',
                    timeout=5000,
                )

                archive_info = page.evaluate(
                    """() => {
                        const link = document.querySelector('#games-grid a[data-archive-game-id="top_transfers"]');
                        const badge = link ? link.querySelector('[data-archive-progress="true"]') : null;
                        return {
                            href: link ? link.getAttribute('href') : null,
                            daysAgo: link ? link.getAttribute('data-days-ago') : null,
                            progressText: badge ? badge.textContent.trim() : null,
                        };
                    }"""
                )
                self.assertEqual(
                    archive_info["progressText"],
                    "4/90",
                    f"{route}: expected 4/90 unified archive progress (2 bit_ + 2 valid live, ignoring mismatched date), got {archive_info}",
                )
                self.assertEqual(
                    archive_info["daysAgo"],
                    "3",
                    f"{route}: expected firstUnplayedDay=3 (mismatched live d=3 skipped), got {archive_info}",
                )
                self.assertTrue(
                    (archive_info["href"] or "").endswith("top_transfers_d3.html"),
                    f"{route}: expected archive href ending with top_transfers_d3.html, got {archive_info}",
                )
                guard.assert_no_errors(f"lobby unified archive progress {route}")

    def test_mobile_lobby_cue_mask_and_mol_theme_breakdown_polish(self):
        """Verify 390x844 EN/ES lobby cue opaque backdrop, light MoL portrait frames, and zero-guess breakdown hiding."""
        themes = (
            ("dark", "normal", "rgb(15, 23, 42)"),
            ("light", "normal", "rgb(248, 250, 252)"),
            ("light", "high", "rgb(248, 250, 252)"),
        )
        for theme, contrast, expected_bg_rgb in themes:
            for lang, lobby_route, mol_route in (
                ("en", "/", "/games/more_or_less.html"),
                ("es", "/es/", "/es/games/more_or_less.html"),
            ):
                with self.subTest(theme=theme, contrast=contrast, lang=lang):
                    page, guard = self._new_guarded_page(viewport={"width": 390, "height": 844})
                    page.add_init_script(
                        f"""
                        localStorage.setItem('footy_theme', '{theme}');
                        localStorage.setItem('footy_contrast', '{contrast}');
                        localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');
                        """
                    )
                    # 1. Lobby filter pills scroll cue opaque backdrop
                    page.goto(f"{self.base_url}{lobby_route}", wait_until="domcontentloaded")
                    page.wait_for_selector(".fa-filter-pills-cue", timeout=5000)
                    page.wait_for_selector(
                        ".fa-filter-pills-wrap.has-overflow-right",
                        timeout=5000,
                    )
                    page.evaluate(
                        """([t, c]) => {
                            document.documentElement.setAttribute('data-theme', t);
                            if (c === 'high') document.documentElement.setAttribute('data-contrast', 'high');
                            else document.documentElement.removeAttribute('data-contrast');
                        }""",
                        [theme, contrast],
                    )
                    cue_info = page.evaluate(
                        """() => {
                            const wrap = document.querySelector('.fa-filter-pills-wrap');
                            const cue = document.querySelector('.fa-filter-pills-cue');
                            const st = getComputedStyle(cue);
                            return {
                                hasOverflowRight: wrap ? wrap.classList.contains('has-overflow-right') : false,
                                bgImage: st.backgroundImage,
                            };
                        }"""
                    )
                    self.assertTrue(
                        cue_info["hasOverflowRight"],
                        f"{lobby_route}: expected horizontal pill overflow on 390px mobile",
                    )
                    self.assertIn(
                        expected_bg_rgb,
                        cue_info["bgImage"],
                        f"{lobby_route} ({theme}/{contrast}): cue must use opaque {expected_bg_rgb}, got {cue_info['bgImage']}",
                    )
                    self.assertNotIn(
                        "0.98)",
                        cue_info["bgImage"],
                        f"{lobby_route}: cue must not use translucent 0.98 outer stop",
                    )

                    # 2. More or Less portrait frame theme & zero-guess surrender breakdown hiding
                    page.goto(f"{self.base_url}{mol_route}", wait_until="domcontentloaded")
                    page.wait_for_selector("#anchor-card", timeout=5000)
                    page.evaluate(
                        """([t, c]) => {
                            document.documentElement.setAttribute('data-theme', t);
                            if (c === 'high') document.documentElement.setAttribute('data-contrast', 'high');
                            else document.documentElement.removeAttribute('data-contrast');
                            const htp = document.getElementById('how-to-play-modal');
                            if (htp) htp.classList.add('hidden');
                        }""",
                        [theme, contrast],
                    )
                    frame_info = page.evaluate(
                        """() => {
                            const frame = document.querySelector('#anchor-card .mol-portrait-frame');
                            const st = getComputedStyle(frame);
                            return { bgImage: st.backgroundImage, borderColor: st.borderColor };
                        }"""
                    )
                    self.assertNotIn(
                        "rgba(19, 19, 19",
                        frame_info["bgImage"],
                        f"{mol_route}: .mol-portrait-frame must not hardcode dark rgba(19, 19, 19)",
                    )
                    if theme == "light":
                        expected_outer = (
                            "rgba(255, 255, 255, 0.98)"
                            if contrast == "high"
                            else "rgba(248, 250, 252, 0.96)"
                        )
                        self.assertIn(
                            expected_outer,
                            frame_info["bgImage"],
                            f"{mol_route} ({theme}/{contrast}): unexpected frame bg {frame_info['bgImage']}",
                        )
                        self.assertIn(
                            "rgba(15, 23, 42",
                            frame_info["borderColor"],
                            f"{mol_route} ({theme}/{contrast}): anchor frame must have visible light border, got {frame_info['borderColor']}",
                        )

                    page.locator("#fa-header-more-btn").click()
                    page.locator('#fa-header-overflow-menu [data-source-id="give-up-btn"]').click()
                    page.locator("#fa-confirm-ok").wait_for(state="visible", timeout=5000)
                    page.locator("#fa-confirm-ok").click()
                    page.wait_for_selector("#result-modal:not(.hidden)", timeout=5000)
                    modal_info = page.evaluate(
                        """() => {
                            const h = document.getElementById('modal-breakdown-heading');
                            const l = document.getElementById('modal-breakdown-list');
                            return {
                                headingHidden: h ? h.classList.contains('hidden') : false,
                                headingDisplay: h ? getComputedStyle(h).display : '',
                                listHidden: l ? l.classList.contains('hidden') : false,
                            };
                        }"""
                    )
                    self.assertTrue(
                        modal_info["headingHidden"] and modal_info["headingDisplay"] == "none",
                        f"{mol_route}: zero-guess surrender must hide #modal-breakdown-heading: {modal_info}",
                    )
                    self.assertTrue(
                        modal_info["listHidden"],
                        f"{mol_route}: zero-guess surrender must hide #modal-breakdown-list: {modal_info}",
                    )
                    guard.assert_no_errors(f"mobile polish {lang} {theme}/{contrast}")

    def test_lobby_accessible_names_label_in_name_en_and_es(self):
        """EN and ES lobby pages pass axe-core label-content-name-mismatch in Light and Dark themes after badge chip hydration."""
        axe_path_env = os.environ.get("AXE_CORE_PATH", "")
        axe_path = (
            Path(axe_path_env)
            if axe_path_env
            else (REPO_ROOT / "node_modules" / "axe-core" / "axe.min.js")
        )
        axe_src = axe_path.read_text(encoding="utf-8") if axe_path.is_file() else ""

        cases = [
            ("/", "en", "0 Badges", "light"),
            ("/", "en", "0 Badges", "dark"),
            ("/es/", "es", "0 Logros", "light"),
            ("/es/", "es", "0 Logros", "dark"),
        ]
        for route, lang, expected_chip_text, theme in cases:
            with self.subTest(route=route, lang=lang, theme=theme):
                page, guard = self._new_guarded_page(viewport={"width": 1280, "height": 800})
                page.add_init_script(f"localStorage.setItem('footy_theme', {theme!r});")
                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                page.evaluate(
                    "(t) => document.documentElement.setAttribute('data-theme', t)", theme
                )
                page.wait_for_function(
                    """(expected) => {
                        const el = document.querySelector('#fa-hub-badges-chip .fa-badges-chip-count');
                        return Boolean(el && el.textContent.trim() === expected);
                    }""",
                    arg=expected_chip_text,
                    timeout=5000,
                )

                chip_info = page.evaluate(
                    """() => {
                        const chip = document.getElementById('fa-hub-badges-chip');
                        const svg = chip?.querySelector('svg');
                        return {
                            hasAriaLabel: chip ? chip.hasAttribute('aria-label') : null,
                            text: chip ? chip.textContent.trim() : '',
                            svgAriaHidden: svg ? svg.getAttribute('aria-hidden') : null,
                        };
                    }"""
                )
                self.assertFalse(
                    chip_info["hasAriaLabel"],
                    f"{route} ({theme}): #fa-hub-badges-chip must not set static aria-label",
                )
                self.assertEqual(chip_info["text"], expected_chip_text)
                self.assertEqual(chip_info["svgAriaHidden"], "true")

                if axe_src:
                    page.add_script_tag(content=axe_src)
                    violations = page.evaluate(
                        """async () => {
                            const res = await axe.run(document, {
                                runOnly: { type: 'rule', values: ['label-content-name-mismatch'] }
                            });
                            return res.violations;
                        }"""
                    )
                    self.assertEqual(
                        violations,
                        [],
                        f"axe-core label-content-name-mismatch violations on {route} ({theme}): {violations}",
                    )

                guard.assert_no_errors(f"lobby label-in-name {lang} {theme}")

    def test_result_modal_accessible_names_label_in_name_en_and_es(self):
        """EN and ES post-game result modals align #modal-x-btn accessible name, keep #modal-emoji-preview non-interactive, and pass axe-core label-content-name-mismatch in Light and Dark themes."""
        axe_path_env = os.environ.get("AXE_CORE_PATH", "")
        axe_path = (
            Path(axe_path_env)
            if axe_path_env
            else (REPO_ROOT / "node_modules" / "axe-core" / "axe.min.js")
        )
        axe_src = axe_path.read_text(encoding="utf-8") if axe_path.is_file() else ""

        cases = [
            (
                "/games/more_or_less.html",
                "en",
                "light",
                {"width": 1280, "height": 800},
                "X",
            ),
            (
                "/games/more_or_less.html",
                "en",
                "dark",
                {"width": 320, "height": 640},
                "X",
            ),
            (
                "/es/games/more_or_less.html",
                "es",
                "light",
                {"width": 1280, "height": 800},
                "X",
            ),
            (
                "/es/games/more_or_less.html",
                "es",
                "dark",
                {"width": 320, "height": 640},
                "X",
            ),
        ]
        for (
            route,
            lang,
            theme,
            viewport,
            expected_x_text,
        ) in cases:
            with self.subTest(route=route, lang=lang, theme=theme, viewport=viewport):
                page, guard = self._new_guarded_page(viewport=viewport)
                page.add_init_script(
                    f"""
                    localStorage.setItem('footy_theme', {theme!r});
                    localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');
                    """
                )
                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)",
                    timeout=10000,
                )
                page.evaluate(
                    """(t) => {
                        document.documentElement.setAttribute('data-theme', t);
                        const htp = document.getElementById('how-to-play-modal');
                        if (htp) htp.classList.add('hidden');
                        const m = new window.FootyUI.FootyModal({ modalId: 'result-modal' });
                        m.show({
                            gameId: 'more_or_less',
                            puzzleNum: 142,
                            won: true,
                            outcome: 'win',
                            score: 5,
                            maxScore: 5,
                            lives: 3,
                            emojiGrid: '🟢🟢🟢🟢🟢',
                            isRestore: true,
                        });
                    }""",
                    theme,
                )
                page.locator("#modal-x-btn").wait_for(state="visible", timeout=5000)
                page.locator("#modal-emoji-preview").wait_for(state="visible", timeout=5000)

                info = page.evaluate(
                    """() => {
                        const xBtn = document.getElementById('modal-x-btn');
                        const xSvg = xBtn?.querySelector('svg');
                        const emojiPreview = document.getElementById('modal-emoji-preview');
                        const previewButtons = emojiPreview ? emojiPreview.querySelectorAll('button').length : -1;
                        return {
                            xHasAria: xBtn ? xBtn.hasAttribute('aria-label') : null,
                            xText: xBtn ? xBtn.textContent.replace(/\\s+/g, ' ').trim() : '',
                            xSvgHidden: xSvg ? xSvg.getAttribute('aria-hidden') : null,
                            previewButtons,
                            previewText: emojiPreview ? emojiPreview.textContent.replace(/\\s+/g, ' ').trim() : '',
                        };
                    }"""
                )
                self.assertFalse(
                    info["xHasAria"],
                    f"{route} ({theme}): #modal-x-btn must not set conflicting aria-label",
                )
                self.assertEqual(info["xText"], expected_x_text)
                self.assertEqual(info["xSvgHidden"], "true")
                self.assertEqual(
                    info["previewButtons"],
                    0,
                    f"{route} ({theme}): #modal-emoji-preview must render zero <button> elements",
                )
                self.assertIn("🟩🟩🟩🟩🟩", info["previewText"])

                if axe_src:
                    page.add_script_tag(content=axe_src)
                    violations = page.evaluate(
                        """async () => {
                            const res = await axe.run('#result-modal', {
                                runOnly: { type: 'rule', values: ['label-content-name-mismatch'] }
                            });
                            return res.violations;
                        }"""
                    )
                    self.assertEqual(
                        violations,
                        [],
                        f"axe-core label-content-name-mismatch violations on #result-modal ({lang} {theme} {viewport}): {violations}",
                    )

                guard.assert_no_errors(f"result modal label-in-name {lang} {theme}")

    def test_permalink_nav_label_in_name_en_and_es(self):
        """EN and ES daily and _d1 archive game pages pass axe-core label-content-name-mismatch in Light and Dark themes and retain mobile accessible names."""
        axe_path_env = os.environ.get("AXE_CORE_PATH", "")
        axe_path = (
            Path(axe_path_env)
            if axe_path_env
            else (REPO_ROOT / "node_modules" / "axe-core" / "axe.min.js")
        )
        axe_src = axe_path.read_text(encoding="utf-8") if axe_path.is_file() else ""

        desktop_cases = [
            ("/games/top_transfers.html", "en", "Prev", None, "light"),
            ("/games/top_transfers.html", "en", "Prev", None, "dark"),
            ("/games/top_transfers_d1.html", "en", "Prev", "Next", "light"),
            ("/games/top_transfers_d1.html", "en", "Prev", "Next", "dark"),
            ("/es/games/top_transfers.html", "es", "Ant.", None, "light"),
            ("/es/games/top_transfers.html", "es", "Ant.", None, "dark"),
            ("/es/games/top_transfers_d1.html", "es", "Ant.", "Sig.", "light"),
            ("/es/games/top_transfers_d1.html", "es", "Ant.", "Sig.", "dark"),
            ("/games/linem_up.html", "en", "Prev", None, "light"),
            ("/es/games/linem_up_d1.html", "es", "Ant.", "Sig.", "dark"),
        ]
        for route, lang, expected_back_prefix, expected_front_prefix, theme in desktop_cases:
            with self.subTest(route=route, lang=lang, theme=theme, viewport="desktop"):
                page, guard = self._new_guarded_page(viewport={"width": 1280, "height": 800})
                page.add_init_script(
                    f"""
                    localStorage.setItem('footy_theme', {theme!r});
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_top_transfers', '1');
                    localStorage.setItem('footy_v2_linem_up_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_linem_up', '1');
                    localStorage.setItem('footy_cookie_consent', 'declined');
                    """
                )
                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                page.evaluate(
                    "(t) => document.documentElement.setAttribute('data-theme', t)", theme
                )
                page.wait_for_function(
                    "() => Boolean(document.getElementById('nav-back-btn')?.getAttribute('data-nav-status'))",
                    timeout=5000,
                )

                nav_info = page.evaluate(
                    """() => {
                        const inspect = (id) => {
                            const btn = document.getElementById(id);
                            if (!btn) return null;
                            const dot = btn.querySelector('.fa-nav-status-dot');
                            const svg = btn.querySelector('svg');
                            return {
                                ariaLabel: btn.getAttribute('aria-label') || '',
                                title: btn.getAttribute('title') || '',
                                dotAriaHidden: dot ? dot.getAttribute('aria-hidden') : null,
                                svgAriaHidden: svg ? svg.getAttribute('aria-hidden') : null,
                            };
                        };
                        return {
                            back: inspect('nav-back-btn'),
                            front: inspect('nav-front-btn'),
                        };
                    }"""
                )
                self.assertTrue(
                    nav_info["back"]["ariaLabel"].startswith(expected_back_prefix),
                    f"{route} ({theme}): #nav-back-btn aria-label must start with {expected_back_prefix!r}, got {nav_info['back']['ariaLabel']!r}",
                )
                self.assertEqual(nav_info["back"]["ariaLabel"], nav_info["back"]["title"])
                self.assertEqual(nav_info["back"]["dotAriaHidden"], "true")
                self.assertEqual(nav_info["back"]["svgAriaHidden"], "true")

                if expected_front_prefix is not None:
                    self.assertTrue(
                        nav_info["front"]["ariaLabel"].startswith(expected_front_prefix),
                        f"{route} ({theme}): #nav-front-btn aria-label must start with {expected_front_prefix!r}, got {nav_info['front']['ariaLabel']!r}",
                    )
                    self.assertEqual(nav_info["front"]["ariaLabel"], nav_info["front"]["title"])
                    self.assertEqual(nav_info["front"]["dotAriaHidden"], "true")
                    self.assertEqual(nav_info["front"]["svgAriaHidden"], "true")

                if axe_src:
                    page.add_script_tag(content=axe_src)
                    violations = page.evaluate(
                        """async () => {
                            const res = await axe.run(document, {
                                runOnly: { type: 'rule', values: ['label-content-name-mismatch'] }
                            });
                            return res.violations;
                        }"""
                    )
                    self.assertEqual(
                        violations,
                        [],
                        f"axe-core label-content-name-mismatch violations on {route} ({theme}): {violations}",
                    )

                guard.assert_no_errors(f"permalink nav label-in-name {route} {theme}")

        # Mobile 320x640 check: hidden sm:inline hides the visible text span, so aria-label must stay populated
        for route, expected_back_prefix, expected_front_prefix in (
            ("/games/top_transfers_d1.html", "Prev", "Next"),
            ("/es/games/top_transfers_d1.html", "Ant.", "Sig."),
        ):
            with self.subTest(route=route, viewport="320x640"):
                page, guard = self._new_guarded_page(viewport={"width": 320, "height": 640})
                page.add_init_script(
                    """
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_top_transfers', '1');
                    localStorage.setItem('footy_cookie_consent', 'declined');
                    """
                )
                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                page.wait_for_function(
                    "() => Boolean(document.getElementById('nav-back-btn')?.getAttribute('data-nav-status'))",
                    timeout=5000,
                )
                mobile_labels = page.evaluate(
                    """() => ({
                        back: document.getElementById('nav-back-btn')?.getAttribute('aria-label') || '',
                        front: document.getElementById('nav-front-btn')?.getAttribute('aria-label') || '',
                    })"""
                )
                self.assertTrue(
                    mobile_labels["back"].startswith(expected_back_prefix),
                    f"{route} (320x640): expected #nav-back-btn aria-label starting with {expected_back_prefix!r}, got {mobile_labels['back']!r}",
                )
                self.assertTrue(
                    mobile_labels["front"].startswith(expected_front_prefix),
                    f"{route} (320x640): expected #nav-front-btn aria-label starting with {expected_front_prefix!r}, got {mobile_labels['front']!r}",
                )
                guard.assert_no_errors(f"permalink nav mobile accessible name {route}")

    def test_lobby_and_modal_resume_cta_priority_en_and_es(self):
        """in_progress games outrank unplayed in lobby/modal with RESUME:/REANUDAR:/CONTINUAR:, while cold-start shows PLAY NEXT + 2 quick-pick chips."""
        cases = (
            ("en", "/index.html", "/games/played_with.html", "PLAY NEXT:", "RESUME:"),
            ("es", "/es/index.html", "/es/games/played_with.html", "SIGUIENTE:", "REANUDAR:"),
            ("pt", "/pt/index.html", "/pt/games/played_with.html", "PRÓXIMO:", "CONTINUAR:"),
        )
        for lang, lobby_route, game_route, expected_play_prefix, expected_resume_prefix in cases:
            with self.subTest(lang=lang):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{lobby_route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                # Phase 1: Cold-start lobby CTA shows PLAY NEXT / SIGUIENTE / PRÓXIMO for a low-friction game (not top_transfers)
                hub_cta = page.locator("#fa-hub-next-game-cta")
                self.assertTrue(
                    hub_cta.is_visible(), f"{lobby_route}: #fa-hub-next-game-cta must be visible"
                )
                self.assertNotEqual(
                    hub_cta.get_attribute("data-cta-mode"),
                    "resume",
                    f"{lobby_route}: cold-start #fa-hub-next-game-cta must not use resume mode",
                )
                self.assertIn(
                    hub_cta.get_attribute("data-game-id"),
                    {"more_or_less", "teammates", "this_and_that", "footy_grid"},
                    f"{lobby_route}: cold-start hub CTA must pitch a low-friction or newly launched game",
                )
                hub_title = hub_cta.locator(".fa-daily-strip-cta-title").inner_text().strip()
                self.assertTrue(
                    hub_title.upper().startswith(expected_play_prefix),
                    f"{lobby_route}: expected hub CTA title starting with {expected_play_prefix!r}, got {hub_title!r}",
                )

                # Phase 2: Seed top_scorers as in_progress while other games remain unplayed -> RESUME wins immediately
                page.evaluate(
                    """() => {
                        const pNum = window.FootyUI.getGamePuzzleNum('top_scorers');
                        const storage = new window.FootyUI.FootyStorage('top_scorers');
                        storage.saveInProgress(pNum, { probe: true }, false);
                    }"""
                )
                page.reload(wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                hub_cta = page.locator("#fa-hub-next-game-cta")
                self.assertEqual(
                    hub_cta.get_attribute("data-game-id"),
                    "top_scorers",
                    f"{lobby_route}: in_progress top_scorers must outrank unplayed games in hub CTA",
                )
                self.assertEqual(
                    hub_cta.get_attribute("data-cta-mode"),
                    "resume",
                    f"{lobby_route}: #fa-hub-next-game-cta must set data-cta-mode='resume'",
                )
                hub_title = hub_cta.locator(".fa-daily-strip-cta-title").inner_text().strip()
                self.assertTrue(
                    hub_title.upper().startswith(expected_resume_prefix),
                    f"{lobby_route}: expected hub CTA title starting with {expected_resume_prefix!r}, got {hub_title!r}",
                )

                # Navigate to another game, finish it, and verify modal primary RESUME CTA + 2 quick-pick chips
                page.goto(f"{self.base_url}{game_route}", wait_until="domcontentloaded")
                page.wait_for_selector("#clue-cards-section > div", timeout=5000)
                page.locator("#give-up-btn").click()
                page.locator("#fa-confirm-ok").wait_for(state="visible", timeout=5000)
                page.locator("#fa-confirm-ok").click()
                page.wait_for_selector("#result-modal:not(.hidden)", timeout=5000)

                modal_cta = page.locator("#fa-modal-next-game-cta")
                modal_cta.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    modal_cta.get_attribute("data-game-id"),
                    "top_scorers",
                    f"{game_route}: in_progress top_scorers must outrank unplayed games in modal CTA",
                )
                self.assertEqual(
                    modal_cta.get_attribute("data-cta-mode"),
                    "resume",
                    f"{game_route}: #fa-modal-next-game-cta must set data-cta-mode='resume'",
                )
                self.assertEqual(modal_cta.get_attribute("data-cta-slot"), "primary")
                self.assertEqual(modal_cta.get_attribute("data-pick-rank"), "1")
                modal_title = modal_cta.locator(".fa-modal-next-cta-title").inner_text().strip()
                self.assertTrue(
                    modal_title.upper().startswith(expected_resume_prefix),
                    f"{game_route}: expected modal CTA title starting with {expected_resume_prefix!r}, got {modal_title!r}",
                )

                quick_picks = page.locator("#fa-modal-quick-picks a.fa-modal-quick-pick")
                self.assertEqual(
                    quick_picks.count(),
                    2,
                    f"{game_route}: expected 2 quick-pick chips beneath primary CTA",
                )
                chip2 = page.locator("#fa-modal-quick-pick-2")
                chip3 = page.locator("#fa-modal-quick-pick-3")
                self.assertEqual(chip2.get_attribute("data-cta-slot"), "quick_pick")
                self.assertEqual(chip2.get_attribute("data-pick-rank"), "2")
                self.assertEqual(chip3.get_attribute("data-cta-slot"), "quick_pick")
                self.assertEqual(chip3.get_attribute("data-pick-rank"), "3")
                target_chip2_href = chip2.get_attribute("href") or ""
                target_chip2_id = chip2.get_attribute("data-game-id") or ""
                self.assertTrue(target_chip2_href.endswith(".html"))

                # Verify touch target ergonomics (>= 44px after modal entrance animation) and click navigation on quick-pick #2
                page.wait_for_function(
                    "() => (document.getElementById('fa-modal-quick-pick-2')?.getBoundingClientRect().height || 0) >= 44",
                    timeout=3000,
                )
                chip2_box = chip2.bounding_box()
                self.assertIsNotNone(chip2_box)
                self.assertGreaterEqual(
                    chip2_box["height"],
                    44,
                    f"{game_route}: quick-pick chip must meet >= 44px touch target height",
                )
                with page.expect_navigation(wait_until="domcontentloaded", timeout=25000):
                    chip2.click()
                self.assertIn(
                    target_chip2_href.split("?")[0],
                    page.url,
                    f"{game_route}: clicking quick-pick #2 ({target_chip2_id}) must navigate to {target_chip2_href!r}",
                )

                guard.assert_no_errors(f"resume CTA priority {lang}")

    def test_lobby_archive_overflow_to_permalink_when_all_seven_days_completed_en_and_es(self):
        """Completing all 7 recent archive days (_d1.._d7) for a game with puzzleNum > 8 links to _p{N-8}.html."""
        cases = (
            ("en", "/index.html"),
            ("es", "/es/index.html"),
        )
        for lang, lobby_route in cases:
            with self.subTest(lang=lang, route=lobby_route):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{lobby_route}", wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                puzzle_num = page.evaluate(
                    """() => {
                        const pNum = window.FootyUI.getGamePuzzleNum('top_transfers');
                        const storage = new window.FootyUI.FootyStorage('top_transfers');
                        for (let d = 1; d <= 7; d++) {
                            storage.recordResult(pNum - d, true, 10, 10, true, 'win');
                        }
                        return pNum;
                    }"""
                )
                self.assertGreater(
                    puzzle_num,
                    8,
                    f"{lobby_route}: expected top_transfers puzzleNum > 8, got {puzzle_num}",
                )

                page.reload(wait_until="networkidle")
                self._wait_for_lobby_cards(page, 14)

                archive_link = page.locator(
                    'a.fa-card-archive-link[data-archive-game-id="top_transfers"]'
                )
                archive_link.wait_for(state="visible", timeout=5000)
                href = archive_link.get_attribute("href") or ""
                expected_suffix = f"top_transfers_p{puzzle_num - 8}.html"
                self.assertTrue(
                    href.endswith(expected_suffix),
                    f"{lobby_route}: expected 7/7 archive link ending with {expected_suffix!r}, got {href!r}",
                )
                self.assertNotIn(
                    "_d1.html",
                    href,
                    f"{lobby_route}: 7/7 archive link must not wrap back to _d1.html: {href!r}",
                )
                self.assertEqual(archive_link.get_attribute("data-days-ago"), "8")

                progress_el = archive_link.locator('[data-archive-progress="true"]')
                expected_total = min(90, puzzle_num - 1)
                self.assertEqual(progress_el.inner_text().strip(), f"7/{expected_total}")
                self.assertNotIn("is-complete", (progress_el.get_attribute("class") or "").split())

                guard.assert_no_errors(f"lobby 7/7 archive overflow {lang}")

    def test_pt_lobby_and_representative_games_hydration(self):
        """/pt/index.html and representative /pt/games/*.html routes hydrate cleanly with lang='pt-BR' and zero runtime errors."""
        page, guard = self._new_guarded_page()
        resp = page.goto(f"{self.base_url}/pt/index.html", wait_until="networkidle")
        self.assertIsNotNone(resp, "/pt/index.html: navigation response was None")
        self.assertEqual(resp.status, 200, f"/pt/index.html: expected HTTP 200, got {resp.status}")
        page.locator("#fa-settings-btn").wait_for(state="visible", timeout=5000)
        page.locator("#games-grid a[data-card-primary]").first.wait_for(
            state="visible", timeout=5000
        )

        lobby_state = page.evaluate(
            """() => ({
                htmlLang: document.documentElement.lang,
                i18nLang: window.FootyI18n?.getLang?.() || '',
                hasProgressStrip: Boolean(document.querySelector('#fa-daily-progress-strip')),
                hasOfflinePill: Boolean(document.querySelector('#fa-hub-offline-pill')),
                hasLobbyFilters: Boolean(document.querySelector('#fa-lobby-filters .fa-filter-chip')),
                hasLeaderboardSection: Boolean(document.querySelector('#fa-daily-leaderboard-section')),
                cards: Array.from(
                    document.querySelectorAll('#games-grid a[data-card-primary]')
                ).map((el) => ({
                    id: el.getAttribute('data-game-id') || '',
                    href: el.getAttribute('href') || '',
                    resolvedPath: new URL(el.href, window.location.href).pathname,
                    title: el.querySelector('h4')?.textContent?.trim() || '',
                })),
            })"""
        )
        self.assertEqual(lobby_state["htmlLang"], "pt-BR")
        self.assertEqual(lobby_state["i18nLang"], "pt")
        self.assertTrue(
            lobby_state["hasProgressStrip"], "/pt/index.html missing #fa-daily-progress-strip"
        )
        self.assertTrue(
            lobby_state["hasOfflinePill"], "/pt/index.html missing #fa-hub-offline-pill"
        )
        self.assertTrue(
            lobby_state["hasLobbyFilters"], "/pt/index.html missing #fa-lobby-filters chips"
        )
        self.assertTrue(
            lobby_state["hasLeaderboardSection"],
            "/pt/index.html missing #fa-daily-leaderboard-section",
        )
        self.assertEqual(len(lobby_state["cards"]), 14)
        rendered_ids = {c["id"] for c in lobby_state["cards"]}
        self.assertEqual(rendered_ids, self.expected_game_ids)
        for card in lobby_state["cards"]:
            self.assertEqual(
                card["href"],
                f"/pt/games/{card['id']}.html",
                f"/pt/index.html invalid card href: {card['href']!r}",
            )
            self.assertEqual(
                card["resolvedPath"],
                f"/pt/games/{card['id']}.html",
                f"/pt/index.html invalid resolved card path: {card['resolvedPath']!r}",
            )
            self.assertTrue(card["title"], f"/pt/index.html missing title for {card['id']!r}")

        guard.assert_no_errors("pt lobby hydration")

        representative_games = (
            "/pt/games/played_with.html",
            "/pt/games/top_transfers.html",
            "/pt/games/more_or_less.html",
            "/pt/games/passport_fc.html",
        )
        for route in representative_games:
            with self.subTest(route=route):
                g_page, g_guard = self._new_guarded_page()
                g_page.add_init_script(
                    """
                    localStorage.setItem('footy_v2_more_or_less_htp_seen', '1');
                    localStorage.setItem('footy_v2_passport_fc_htp_seen', '1');
                    """
                )
                g_resp = g_page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self.assertIsNotNone(g_resp, f"{route}: navigation response was None")
                self.assertEqual(
                    g_resp.status, 200, f"{route}: expected HTTP 200, got {g_resp.status}"
                )
                g_state = g_page.evaluate(
                    """() => ({
                        htmlLang: document.documentElement.lang,
                        i18nLang: window.FootyI18n?.getLang?.() || '',
                        hasFootyUI: Boolean(window.FootyUI),
                    })"""
                )
                self.assertEqual(g_state["htmlLang"], "pt-BR", f"{route}: expected lang='pt-BR'")
                self.assertEqual(
                    g_state["i18nLang"], "pt", f"{route}: expected FootyI18n lang 'pt'"
                )
                self.assertTrue(g_state["hasFootyUI"], f"{route}: expected window.FootyUI")
                g_guard.assert_no_errors(f"pt representative game {route}")

    def test_pt_lobby_social_league_leaderboard_and_open_challenge_parity(self):
        """/pt/?league=CODE, /pt/#fa-daily-leaderboard-section, and /pt/?cat=open_challenge hydrate in Portuguese."""
        # 1. /pt/?league=TEST12 triggers leaderboard hydration in Portuguese without errors.
        league_page, league_guard = self._new_guarded_page()
        league_page.add_init_script(
            """
            window.__faCapturedLbOpts = [];
            const _poll = setInterval(() => {
              if (window.FootyUI && typeof window.FootyUI.initLobbyLeaderboard === 'function' && !window.FootyUI.initLobbyLeaderboard.__wrapped) {
                const orig = window.FootyUI.initLobbyLeaderboard.bind(window.FootyUI);
                const wrapped = (opts) => {
                  window.__faCapturedLbOpts.push(opts || {});
                  return orig(opts);
                };
                wrapped.__wrapped = true;
                window.FootyUI.initLobbyLeaderboard = wrapped;
                clearInterval(_poll);
              }
            }, 5);
            """
        )
        resp = league_page.goto(
            f"{self.base_url}/pt/index.html?league=TEST12", wait_until="networkidle"
        )
        self.assertIsNotNone(resp)
        self.assertEqual(resp.status, 200)
        league_page.wait_for_function(
            "() => document.querySelectorAll('#games-grid a[data-game-id]').length === 14",
            timeout=5000,
        )
        league_page.wait_for_function(
            "() => (window.__faCapturedLbOpts && window.__faCapturedLbOpts.length > 0) || document.getElementById('fa-daily-leaderboard-section')?.dataset?.lbHydrated === 'true' || Boolean(document.querySelector('#fa-daily-leaderboard-section [data-lb-period=\"daily\"]'))",
            timeout=5000,
        )
        league_state = league_page.evaluate(
            """() => ({
                i18nLang: window.FootyI18n?.getLang?.() || '',
                lbTitle: document.getElementById('fa-lb-title')?.textContent?.trim() || '',
                dailyTab: document.getElementById('fa-lb-tab-daily')?.textContent?.trim() || '',
                weeklyTab: document.getElementById('fa-lb-tab-weekly')?.textContent?.trim() || '',
                scopePills: Array.from(document.querySelectorAll('#fa-lb-scope-bar .fa-lb-scope-pill')).map((el) => el.textContent.trim()),
                capturedOpts: window.__faCapturedLbOpts || [],
            })"""
        )
        self.assertEqual(league_state["i18nLang"], "pt")
        self.assertIn("CLASSIFICAÇÃO", league_state["lbTitle"].upper())
        self.assertEqual(league_state["dailyTab"], "Diária")
        self.assertEqual(league_state["weeklyTab"], "Semanal")
        self.assertIn("Global", league_state["scopePills"])
        if league_state["capturedOpts"]:
            self.assertEqual(league_state["capturedOpts"][0].get("lang"), "pt")
        league_guard.assert_no_errors("pt ?league=TEST12 hydration")

        # 2. /pt/#fa-daily-leaderboard-section hydrates leaderboard controls in Portuguese.
        lb_page, lb_guard = self._new_guarded_page()
        resp = lb_page.goto(
            f"{self.base_url}/pt/index.html#fa-daily-leaderboard-section",
            wait_until="networkidle",
        )
        self.assertIsNotNone(resp)
        self.assertEqual(resp.status, 200)
        lb_page.locator("#fa-daily-leaderboard-section").wait_for(state="visible", timeout=5000)
        lb_page.locator("#fa-lb-tab-weekly").click()
        lb_state = lb_page.evaluate(
            """() => ({
                dailySelected: document.getElementById('fa-lb-tab-daily')?.getAttribute('aria-selected'),
                weeklySelected: document.getElementById('fa-lb-tab-weekly')?.getAttribute('aria-selected'),
                scopeAddText: document.querySelector('#fa-lb-scope-bar [data-lb-action="open-league-manage"]')?.textContent?.trim() || '',
            })"""
        )
        self.assertEqual(lb_state["weeklySelected"], "true")
        self.assertEqual(lb_state["dailySelected"], "false")
        self.assertIn("Liga", lb_state["scopeAddText"])
        lb_guard.assert_no_errors("pt #fa-daily-leaderboard-section hydration")

        # 3. /pt/?cat=open_challenge activates Desafio Aberto chip, hint, and Open Challenge CTAs.
        oc_page, oc_guard = self._new_guarded_page()
        resp = oc_page.goto(
            f"{self.base_url}/pt/index.html?cat=open_challenge", wait_until="networkidle"
        )
        self.assertIsNotNone(resp)
        self.assertEqual(resp.status, 200)
        oc_page.wait_for_function(
            "() => document.querySelectorAll('#games-grid a[data-game-id]').length === 14",
            timeout=5000,
        )
        oc_state = oc_page.evaluate(
            """() => {
                const chip = document.querySelector('#fa-lobby-filters button[data-category="open_challenge"]');
                const hint = document.querySelector('#fa-lobby-filters .fa-oc-active-hint');
                const cards = Array.from(document.querySelectorAll('#games-grid a[data-game-id]'));
                return {
                    chipText: chip?.textContent?.trim() || '',
                    chipPressed: chip?.getAttribute('aria-pressed') || '',
                    hintHidden: hint ? Boolean(hint.hidden) : true,
                    hintText: hint?.textContent?.trim() || '',
                    cardCount: cards.length,
                    sampleCta: cards[0]?.querySelector('[data-card-cta]')?.textContent?.trim() || '',
                    allHaveOcMode: cards.every((c) => (c.getAttribute('href') || '').includes('mode=open-challenge')),
                };
            }"""
        )
        self.assertIn("Desafio Aberto", oc_state["chipText"])
        self.assertEqual(oc_state["chipPressed"], "true")
        self.assertFalse(oc_state["hintHidden"])
        self.assertIn("Compartilhe", oc_state["hintText"])
        self.assertEqual(oc_state["cardCount"], 14)
        self.assertEqual(oc_state["sampleCta"], "CRIAR DESAFIO ABERTO")
        self.assertTrue(oc_state["allHaveOcMode"])
        oc_guard.assert_no_errors("pt ?cat=open_challenge hydration")

    def test_mobile_pt_lobby_overflow_and_layout_stability(self):
        """/pt/index.html renders all active /pt/games/*.html cards with zero overflow and zero runtime errors at 320x568 and 390x667."""
        pt_expected_ids = set(self.active_games_by_locale.get("pt", self.expected_game_ids))
        pt_expected_count = len(pt_expected_ids)
        viewports = (
            {"width": 320, "height": 568},
            {"width": 390, "height": 667},
        )
        for viewport in viewports:
            vp_label = f"{viewport['width']}x{viewport['height']}"
            with self.subTest(route="/pt/index.html", viewport=vp_label):
                page, guard = self._new_guarded_page(viewport=viewport)
                resp = page.goto(f"{self.base_url}/pt/index.html", wait_until="networkidle")
                self.assertIsNotNone(
                    resp, f"/pt/index.html ({vp_label}): navigation response was None"
                )
                self.assertEqual(
                    resp.status,
                    200,
                    f"/pt/index.html ({vp_label}): expected HTTP 200, got {resp.status}",
                )
                page.locator("#fa-settings-btn").wait_for(state="visible", timeout=5000)
                self._wait_for_lobby_cards(page, pt_expected_count)

                pt_state = page.evaluate(
                    """() => ({
                        scrollWidth: document.documentElement.scrollWidth,
                        innerWidth: window.innerWidth,
                        cards: Array.from(
                            document.querySelectorAll('#games-grid a[data-card-primary]')
                        ).map((el) => el.getAttribute('href') || ''),
                    })"""
                )
                self.assertEqual(
                    len(pt_state["cards"]),
                    pt_expected_count,
                    f"/pt/index.html ({vp_label}): expected {pt_expected_count} PT game cards, got {len(pt_state['cards'])}",
                )
                rendered_ids = {
                    href.removeprefix("/pt/games/").removesuffix(".html")
                    for href in pt_state["cards"]
                }
                self.assertEqual(rendered_ids, pt_expected_ids)
                self.assertLessEqual(
                    pt_state["scrollWidth"],
                    pt_state["innerWidth"],
                    f"/pt/index.html ({vp_label}): horizontal overflow detected ({pt_state['scrollWidth']} > {pt_state['innerWidth']})",
                )
                guard.assert_no_errors(f"pt mobile lobby {vp_label}")

    def test_lang_switcher_en_es_pt_transitions(self):
        """#lang-switcher navigates EN -> ES -> PT-BR -> EN across lobby and game routes with updated <html lang>."""
        transitions = (
            {
                "name": "lobby_en_es_pt_en",
                "start": "/index.html?ref=1",
                "steps": (
                    ("es", "/es/", "?ref=1", "es"),
                    ("pt", "/pt/", "?ref=1", "pt-BR"),
                    ("en", "/", "?ref=1", "en"),
                ),
            },
            {
                "name": "game_en_es_pt_en",
                "start": "/games/played_with.html?ref=1",
                "steps": (
                    ("es", "/es/games/played_with.html", "?ref=1", "es"),
                    ("pt", "/pt/games/played_with.html", "?ref=1", "pt-BR"),
                    ("en", "/games/played_with.html", "?ref=1", "en"),
                ),
            },
        )
        for case in transitions:
            with self.subTest(case=case["name"]):
                page, guard = self._new_guarded_page()
                start_resp = page.goto(f"{self.base_url}{case['start']}", wait_until="networkidle")
                self.assertIsNotNone(start_resp)
                self.assertEqual(start_resp.status, 200)

                for target_lang, expected_path, expected_search, expected_html_lang in case[
                    "steps"
                ]:
                    switcher_link = page.locator(
                        f"#lang-switcher a[data-target-lang='{target_lang}']"
                    )
                    switcher_link.wait_for(state="visible", timeout=5000)
                    with page.expect_navigation(
                        wait_until="networkidle", timeout=25000
                    ) as nav_info:
                        switcher_link.click()
                    nav_resp = nav_info.value
                    self.assertIsNotNone(nav_resp)
                    self.assertEqual(
                        nav_resp.status,
                        200,
                        f"{case['name']} -> {target_lang}: expected HTTP 200, got {nav_resp.status}",
                    )
                    loc = page.evaluate(
                        """() => ({
                            pathname: window.location.pathname,
                            search: window.location.search,
                            htmlLang: document.documentElement.lang,
                        })"""
                    )
                    self.assertEqual(loc["pathname"], expected_path)
                    self.assertEqual(loc["search"], expected_search)
                    self.assertEqual(loc["htmlLang"], expected_html_lang)

                guard.assert_no_errors(case["name"])

    def test_settings_backup_restore_and_localized_errors_en_es_pt(self):
        """Settings Backup & Restore supports export/restore round-trip and localized empty/invalid errors across EN, ES, and PT-BR."""
        cases = (
            {
                "lang": "en",
                "route": "/index.html",
                "empty_msg": "Paste a backup code or import a JSON file first.",
                "invalid_msg": "Could not read that backup. Check that you pasted the full code or chose a Playmaker file.",
                "success_fragment": "Data restored",
            },
            {
                "lang": "es",
                "route": "/es/index.html",
                "empty_msg": "Pega un código de copia o selecciona un archivo JSON.",
                "invalid_msg": "No pudimos leer esa copia. Comprueba que pegaste el código completo o elegiste un archivo de Playmaker.",
                "success_fragment": "Datos restaurados",
            },
            {
                "lang": "pt",
                "route": "/pt/index.html",
                "empty_msg": "Cole um código de backup ou importe um arquivo JSON primeiro.",
                "invalid_msg": "Não foi possível ler esse backup. Confira se colou o código completo ou escolheu um arquivo do Playmaker.",
                "success_fragment": "Dados restaurados",
            },
        )

        for cfg in cases:
            with self.subTest(lang=cfg["lang"], route=cfg["route"]):
                page, guard = self._new_guarded_page()
                page.add_init_script(
                    """
                    window.__copiedBackupCode = '';
                    Object.defineProperty(navigator, 'clipboard', {
                        configurable: true,
                        value: {
                            writeText: (txt) => {
                                window.__copiedBackupCode = String(txt || '');
                                return Promise.resolve();
                            },
                        },
                    });
                    """
                )
                page.goto(f"{self.base_url}{cfg['route']}", wait_until="networkidle")
                page.locator("#fa-settings-btn").wait_for(state="visible", timeout=5000)

                # Seed local progress to verify export/restore round-trip
                page.evaluate(
                    """() => {
                        const s = new window.FootyUI.FootyStorage('top_transfers');
                        s.recordResult(101, true, 10, 10, false, 'win');
                    }"""
                )

                page.locator("#fa-settings-btn").click()
                restore_btn = page.locator("#fa-backup-restore-btn")
                restore_btn.wait_for(state="visible", timeout=5000)
                status_el = page.locator("#fa-backup-status")
                input_el = page.locator("#fa-backup-code-input")

                # 1. Empty backup error
                input_el.fill("")
                restore_btn.click()
                status_el.wait_for(state="visible", timeout=5000)
                self.assertIn("is-error", (status_el.get_attribute("class") or "").split())
                self.assertEqual(status_el.inner_text().strip(), cfg["empty_msg"])

                # 2. Malformed JSON backup error
                input_el.fill("{not-valid-json")
                restore_btn.click()
                self.assertIn("is-error", (status_el.get_attribute("class") or "").split())
                self.assertEqual(status_el.inner_text().strip(), cfg["invalid_msg"])

                # 3. Export -> wipe -> restore round-trip
                page.locator("#fa-backup-copy-btn").click()
                page.wait_for_function(
                    "() => window.__copiedBackupCode.startsWith('PM1.')", timeout=5000
                )
                exported_code = page.evaluate("() => window.__copiedBackupCode")
                self.assertTrue(exported_code.startswith("PM1."))

                page.evaluate("() => localStorage.removeItem('footy_v2_top_transfers')")
                self.assertIsNone(
                    page.evaluate("() => localStorage.getItem('footy_v2_top_transfers')")
                )

                input_el.fill(exported_code)
                restore_btn.click()
                self.assertIn("is-success", (status_el.get_attribute("class") or "").split())
                self.assertIn(cfg["success_fragment"], status_el.inner_text().strip())

                restored = page.evaluate(
                    "() => JSON.parse(localStorage.getItem('footy_v2_top_transfers') || 'null')"
                )
                self.assertIsNotNone(restored)
                self.assertEqual(restored.get("won"), 1)

                guard.assert_no_errors(f"settings backup restore {cfg['lang']}")

        # 4. Verify PT-BR _BACKUP_ERROR_FALLBACKS when modal i18n keys are unavailable
        with self.subTest(lang="pt", mode="fallback_without_modal_i18n"):
            page, guard = self._new_guarded_page()
            page.route(
                "**/*footy-i18n-modals*",
                lambda route: route.fulfill(
                    status=200,
                    content_type="application/javascript",
                    body="",
                ),
            )
            page.goto(f"{self.base_url}/pt/about.html", wait_until="networkidle")
            page.locator("#fa-settings-btn").wait_for(state="visible", timeout=5000)

            page.locator("#fa-settings-btn").click()
            restore_btn = page.locator("#fa-backup-restore-btn")
            restore_btn.wait_for(state="visible", timeout=5000)
            status_el = page.locator("#fa-backup-status")
            input_el = page.locator("#fa-backup-code-input")

            # Confirm backup_error_* keys are not in FootyI18n so _BACKUP_ERROR_FALLBACKS is exercised
            self.assertIsNone(
                page.evaluate(
                    "() => window.FootyI18n?.TRANSLATIONS?.pt?.backup_error_empty ?? null"
                )
            )

            input_el.fill("")
            restore_btn.click()
            status_el.wait_for(state="visible", timeout=5000)
            self.assertEqual(
                status_el.inner_text().strip(),
                "Cole um código de backup ou importe um arquivo JSON primeiro.",
            )

            input_el.fill("{not-valid-json")
            restore_btn.click()
            self.assertEqual(
                status_el.inner_text().strip(),
                "Não foi possível ler esse backup. Confira se colou o código completo ou escolheu um arquivo do Playmaker.",
            )

            guard.assert_no_errors("settings backup PT-BR fallback without modal i18n")

    def test_es_offline_daily_pack_localizes_settings_and_stats_modals(self) -> None:
        """Saving the Spanish Daily Pack caches footy-i18n-modals.es.min.js and localizes Settings and Stats modals offline."""
        from tests._playwright_e2e_helpers import create_service_worker_context, open_guarded_page

        context = create_service_worker_context(
            self.browser,
            viewport={"width": 1280, "height": 800},
            init_script="""(() => {
                try {
                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                        essential: true, analytics: false, timestamp: Date.now()
                    }));
                    localStorage.setItem('playmaker_cookie_consent', 'denied');
                } catch (e) {}
            })()""",
        )
        try:
            page, guard = open_guarded_page(context)
            page.goto(f"{self.base_url}/es/", wait_until="networkidle")
            page.evaluate(
                """async () => {
                    await navigator.serviceWorker.ready;
                    if (!navigator.serviceWorker.controller) {
                        await new Promise((resolve) => {
                            navigator.serviceWorker.addEventListener(
                                'controllerchange',
                                () => resolve(),
                                { once: true }
                            );
                        });
                    }
                }"""
            )

            # Save the Spanish Daily Pack via #fa-hub-offline-pill
            page.wait_for_function(
                "() => document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state') === 'save'",
                timeout=10000,
            )
            page.locator("#fa-hub-offline-pill").click()
            page.wait_for_function(
                "() => document.getElementById('fa-hub-offline-pill')?.getAttribute('data-offline-state') === 'ready'",
                timeout=20000,
            )

            # Verify footy-i18n-modals.es.min.js?v=... is cached in the active SW cache
            has_modal_i18n = page.evaluate(
                """async () => {
                    const names = await caches.keys();
                    for (const name of names) {
                        const cache = await caches.open(name);
                        const keys = (await cache.keys()).map((r) => r.url);
                        if (keys.some((u) => u.includes('/games/footy-i18n-modals.es.min.js?v='))) {
                            return true;
                        }
                    }
                    return false;
                }"""
            )
            self.assertTrue(
                has_modal_i18n,
                "Spanish Daily Pack must cache /games/footy-i18n-modals.es.min.js?v=...",
            )

            # 1. Switch offline on /es/ lobby and verify Settings and Stats modals open cleanly in Spanish
            context.set_offline(True)
            page.wait_for_function("() => navigator.onLine === false", timeout=5000)
            page.locator("#fa-settings-btn").wait_for(state="visible", timeout=10000)
            page.locator("#fa-settings-btn").click()
            page.locator("#fa-settings-modal").wait_for(state="visible", timeout=10000)
            self.assertIn(
                "PREFERENCIAS DE PANTALLA", page.locator("#fa-settings-modal").inner_text()
            )
            page.keyboard.press("Escape")
            page.locator("#fa-settings-modal").wait_for(state="hidden", timeout=5000)

            page.locator("#lobby-stats-btn").dispatch_event("click")
            page.locator("#stats-modal").wait_for(state="visible", timeout=10000)
            lobby_stats_text = page.locator("#stats-modal").inner_text()
            self.assertIn("JUGADAS", lobby_stats_text)
            self.assertIn("COPIA / RESTAURAR", lobby_stats_text)
            page.keyboard.press("Escape")
            page.locator("#stats-modal").wait_for(state="hidden", timeout=5000)

            # 2. Visit a Spanish shell-i18n page (/es/about.html) online so it is cached
            # (loads footy-i18n-shell.es.min.js, requiring lazy footy-i18n-modals.es.min.js on modal open)
            context.set_offline(False)
            page.goto(f"{self.base_url}/es/about.html", wait_until="load")
            page.locator("#fa-settings-btn").wait_for(state="visible", timeout=10000)

            # Switch offline and reload /es/about.html so shell boots fresh with navigator.onLine === false
            context.set_offline(True)
            page.reload(wait_until="load")
            page.locator("#fa-settings-btn").wait_for(state="visible", timeout=10000)
            self.assertFalse(page.evaluate("() => navigator.onLine"))
            self.assertIsNone(
                page.evaluate(
                    "() => window.FootyI18n?.TRANSLATIONS?.es?.feedback_submit_btn ?? null"
                ),
                "Modal i18n keys should not be preloaded on /es/about.html before opening a modal",
            )

            # Open Settings modal offline and verify cached footy-i18n-modals.es.min.js hydrates Spanish copy
            page.locator("#fa-settings-btn").click()
            page.locator("#fa-settings-modal").wait_for(state="visible", timeout=10000)
            settings_text = page.locator("#fa-settings-modal").inner_text()
            for expected_es in (
                "PREFERENCIAS DE PANTALLA",
                "Tema Oscuro",
                "Modo Alto Contraste",
                "RECORDATORIOS DIARIOS",
                "COPIA DE SEGURIDAD Y RESTAURACIÓN",
                "Restaurar Datos",
            ):
                self.assertIn(
                    expected_es,
                    settings_text,
                    f"Offline Spanish Settings modal missing {expected_es!r}",
                )
            for forbidden_en in ("DISPLAY PREFERENCES", "Dark Theme", "BACKUP & RESTORE"):
                self.assertNotIn(
                    forbidden_en,
                    settings_text,
                    f"Offline Spanish Settings modal leaked English fallback {forbidden_en!r}",
                )
            page.keyboard.press("Escape")
            page.locator("#fa-settings-modal").wait_for(state="hidden", timeout=5000)

            # Open Stats modal offline on /es/about.html and verify Spanish labels render
            page.evaluate("() => window.FootyUI.openStatsModal('lobby')")
            page.locator("#stats-modal").wait_for(state="visible", timeout=10000)
            stats_text = page.locator("#stats-modal").inner_text()
            for expected_es in (
                "JUGADAS",
                "% VICTORIA",
                "RACHA JUGADA",
                "MEJOR RACHA JUGADA",
                "MEJOR RACHA GANADA",
                "COPIA / RESTAURAR",
                "Cerrar",
            ):
                self.assertIn(
                    expected_es,
                    stats_text,
                    f"Offline Spanish Stats modal missing {expected_es!r}",
                )
            for forbidden_fallback in (
                "WIN_PCT",
                "PLAYED_STREAK",
                "NEXT_PUZZLE_IN",
                "STATS_BACKUP_BTN",
            ):
                self.assertNotIn(
                    forbidden_fallback,
                    stats_text,
                    f"Offline Spanish Stats modal leaked fallback {forbidden_fallback!r}",
                )

            guard.assert_no_errors("ES offline Daily Pack localized Settings and Stats modals")
        finally:
            context.close()

    def test_pt_hubs_and_support_pages_hydration(self):
        """PT-BR league/nation/club hubs and all 5 support pages load with HTTP 200, lang='pt-BR', and zero errors."""
        pt_routes = (
            "/pt/ligas/brasileirao/index.html",
            "/pt/ligas/copa-libertadores/index.html",
            "/pt/selecoes/brasil/index.html",
            "/pt/selecoes/portugal/index.html",
            "/pt/clubes/flamengo/index.html",
            "/pt/about.html",
            "/pt/contact.html",
            "/pt/privacy.html",
            "/pt/report-bug.html",
            "/pt/terms.html",
        )
        page, guard = self._new_guarded_page()
        for route in pt_routes:
            with self.subTest(route=route):
                guard.clear()
                resp = page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                self.assertIsNotNone(resp, f"{route}: navigation response was None")
                self.assertEqual(resp.status, 200, f"{route}: expected HTTP 200, got {resp.status}")
                state = page.evaluate(
                    """() => ({
                        htmlLang: document.documentElement.lang,
                        h1Text: document.querySelector('h1')?.textContent?.trim() || '',
                    })"""
                )
                self.assertEqual(state["htmlLang"], "pt-BR", f"{route}: expected lang='pt-BR'")
                self.assertTrue(state["h1Text"], f"{route}: expected non-empty <h1>")
                guard.assert_no_errors(f"pt hub/support page {route}")

    def test_locale_prompt_banner_renders_and_navigates_to_counterpart(self):
        """Lazy-loaded #fa-locale-prompt-banner renders localized copy and navigates to /es/ or /pt/ counterparts."""
        cases = (
            {
                "name": "lobby_es",
                "route": "/index.html",
                "locale": "es-ES",
                "target_lang": "es",
                "expected_banner_lang": "es",
                "expected_hreflang": "es",
                "expected_region_label": "Sugerencia de idioma",
                "expected_msg": "¿Prefieres jugar en español?",
                "expected_cta": "Cambiar a Español",
                "expected_path": "/es/",
                "expected_html_lang": "es",
            },
            {
                "name": "lobby_pt",
                "route": "/index.html",
                "locale": "pt-BR",
                "target_lang": "pt",
                "expected_banner_lang": "pt-BR",
                "expected_hreflang": "pt-BR",
                "expected_region_label": "Sugestão de idioma",
                "expected_msg": "Prefere jogar em português?",
                "expected_cta": "Mudar para Português",
                "expected_path": "/pt/",
                "expected_html_lang": "pt-BR",
            },
            {
                "name": "career_flight_es",
                "route": "/games/career_flight.html",
                "locale": "es-ES",
                "target_lang": "es",
                "expected_banner_lang": "es",
                "expected_hreflang": "es",
                "expected_region_label": "Sugerencia de idioma",
                "expected_msg": "¿Prefieres jugar en español?",
                "expected_cta": "Cambiar a Español",
                "expected_path": "/es/games/career_flight.html",
                "expected_html_lang": "es",
            },
            {
                "name": "career_flight_pt",
                "route": "/games/career_flight.html",
                "locale": "pt-BR",
                "target_lang": "pt",
                "expected_banner_lang": "pt-BR",
                "expected_hreflang": "pt-BR",
                "expected_region_label": "Sugestão de idioma",
                "expected_msg": "Prefere jogar em português?",
                "expected_cta": "Mudar para Português",
                "expected_path": "/pt/games/career_flight.html",
                "expected_html_lang": "pt-BR",
            },
        )
        for case in cases:
            with self.subTest(case=case["name"]):
                page, guard = self._new_guarded_page(locale=case["locale"])
                resp = page.goto(f"{self.base_url}{case['route']}", wait_until="networkidle")
                self.assertIsNotNone(resp)
                self.assertEqual(resp.status, 200)

                banner = page.locator("#fa-locale-prompt-banner")
                banner.wait_for(state="visible", timeout=5000)

                banner_state = page.evaluate(
                    """() => {
                        const b = document.getElementById('fa-locale-prompt-banner');
                        const msg = b?.querySelector('.fa-locale-prompt-msg');
                        const cta = b?.querySelector('.fa-locale-prompt-cta');
                        return {
                            role: b?.getAttribute('role'),
                            ariaLabel: b?.getAttribute('aria-label'),
                            lang: b?.getAttribute('lang'),
                            msgText: msg?.textContent?.trim(),
                            ctaText: cta?.textContent?.trim(),
                            ctaHref: cta?.getAttribute('href'),
                            ctaHreflang: cta?.getAttribute('hreflang'),
                            ctaTargetLang: cta?.getAttribute('data-target-lang'),
                            savedLangBefore: localStorage.getItem('playmaker_lang'),
                            dismissedBefore: localStorage.getItem('playmaker_locale_prompt_dismissed'),
                        };
                    }"""
                )
                self.assertEqual(banner_state["role"], "region")
                self.assertEqual(banner_state["ariaLabel"], case["expected_region_label"])
                self.assertEqual(banner_state["lang"], case["expected_banner_lang"])
                self.assertEqual(banner_state["msgText"], case["expected_msg"])
                self.assertEqual(banner_state["ctaText"], case["expected_cta"])
                self.assertEqual(banner_state["ctaHref"], case["expected_path"])
                self.assertEqual(banner_state["ctaHreflang"], case["expected_hreflang"])
                self.assertEqual(banner_state["ctaTargetLang"], case["target_lang"])
                self.assertIsNone(banner_state["savedLangBefore"])
                self.assertIsNone(banner_state["dismissedBefore"])

                cta = banner.locator(".fa-locale-prompt-cta")
                with page.expect_navigation(wait_until="networkidle", timeout=25000) as nav_info:
                    cta.click()
                nav_resp = nav_info.value
                self.assertIsNotNone(nav_resp)
                self.assertEqual(
                    nav_resp.status,
                    200,
                    f"{case['name']}: expected HTTP 200 after CTA click, got {nav_resp.status}",
                )

                nav_state = page.evaluate(
                    """() => ({
                        pathname: window.location.pathname,
                        htmlLang: document.documentElement.lang,
                        savedLang: localStorage.getItem('playmaker_lang'),
                        bannerCount: document.querySelectorAll('#fa-locale-prompt-banner').length,
                    })"""
                )
                self.assertEqual(nav_state["pathname"], case["expected_path"])
                self.assertEqual(nav_state["htmlLang"], case["expected_html_lang"])
                self.assertEqual(nav_state["savedLang"], case["target_lang"])
                self.assertEqual(nav_state["bannerCount"], 0)
                guard.assert_no_errors(f"locale prompt CTA navigation {case['name']}")

    def test_locale_prompt_banner_dismiss_persists_and_restores_focus(self):
        """Dismissing #fa-locale-prompt-banner unmounts it, saves dismissed flag, restores focus safely, and persists across reload."""
        cases = (
            ("lobby_es", "/index.html", "es-ES"),
            ("lobby_pt", "/index.html", "pt-BR"),
            ("career_flight_es", "/games/career_flight.html", "es-ES"),
        )
        for name, route, locale in cases:
            with self.subTest(case=name):
                page, guard = self._new_guarded_page(locale=locale)
                resp = page.goto(f"{self.base_url}{route}", wait_until="networkidle")
                self.assertIsNotNone(resp)
                self.assertEqual(resp.status, 200)

                banner = page.locator("#fa-locale-prompt-banner")
                banner.wait_for(state="visible", timeout=5000)

                dismiss_btn = banner.locator(".fa-locale-prompt-dismiss")
                dismiss_btn.focus()
                self.assertTrue(
                    page.evaluate(
                        "() => document.activeElement?.classList?.contains('fa-locale-prompt-dismiss') === true"
                    ),
                    f"{name}: expected dismiss button to hold focus before click",
                )
                dismiss_btn.click()
                banner.wait_for(state="detached", timeout=5000)

                after_dismiss = page.evaluate(
                    """() => {
                        const active = document.activeElement;
                        const main = document.querySelector('main');
                        return {
                            dismissed: localStorage.getItem('playmaker_locale_prompt_dismissed'),
                            bannerPresent: Boolean(document.getElementById('fa-locale-prompt-banner')),
                            activeConnected: Boolean(active && active.isConnected),
                            activeIsMain: Boolean(main && active === main),
                            activeTag: active?.tagName || '',
                        };
                    }"""
                )
                self.assertEqual(after_dismiss["dismissed"], "1")
                self.assertFalse(after_dismiss["bannerPresent"])
                self.assertTrue(after_dismiss["activeConnected"])
                self.assertTrue(
                    after_dismiss["activeIsMain"] or after_dismiss["activeTag"] in ("A", "BODY"),
                    f"{name}: unexpected post-dismiss activeElement tag={after_dismiss['activeTag']!r}",
                )

                reload_resp = page.reload(wait_until="networkidle")
                self.assertIsNotNone(reload_resp)
                self.assertEqual(reload_resp.status, 200)
                page.wait_for_timeout(300)
                self.assertEqual(
                    page.locator("#fa-locale-prompt-banner").count(),
                    0,
                    f"{name}: banner should remain hidden after reload once dismissed",
                )
                self.assertEqual(
                    page.evaluate(
                        "() => localStorage.getItem('playmaker_locale_prompt_dismissed')"
                    ),
                    "1",
                )
                guard.assert_no_errors(f"locale prompt dismiss {name}")

    def test_locale_prompt_banner_suppression_cases(self):
        """#fa-locale-prompt-banner stays absent for en-US, non-EN routes, saved playmaker_lang, and routes lacking a PT counterpart."""
        cases = (
            {
                "name": "en_us_lobby",
                "route": "/index.html",
                "locale": "en-US",
                "saved_lang": None,
                "expect_no_pt_counterpart": False,
            },
            {
                "name": "en_us_career_flight",
                "route": "/games/career_flight.html",
                "locale": "en-US",
                "saved_lang": None,
                "expect_no_pt_counterpart": False,
            },
            {
                "name": "es_route_with_es_locale",
                "route": "/es/",
                "locale": "es-ES",
                "saved_lang": None,
                "expect_no_pt_counterpart": False,
            },
            {
                "name": "pt_route_with_pt_locale",
                "route": "/pt/",
                "locale": "pt-BR",
                "saved_lang": None,
                "expect_no_pt_counterpart": False,
            },
            {
                "name": "saved_playmaker_lang_es",
                "route": "/index.html",
                "locale": "es-ES",
                "saved_lang": "en",
                "expect_no_pt_counterpart": False,
            },
            {
                "name": "saved_playmaker_lang_pt",
                "route": "/index.html",
                "locale": "pt-BR",
                "saved_lang": "en",
                "expect_no_pt_counterpart": False,
            },
            {
                "name": "pt_locale_on_route_without_pt_counterpart",
                "route": "/clubs/ajax/index.html",
                "locale": "pt-BR",
                "saved_lang": None,
                "expect_no_pt_counterpart": True,
            },
        )
        for case in cases:
            with self.subTest(case=case["name"]):
                page, guard = self._new_guarded_page(locale=case["locale"])
                if case["saved_lang"] is not None:
                    page.add_init_script(
                        f"localStorage.setItem('playmaker_lang', {json.dumps(case['saved_lang'])});"
                    )
                resp = page.goto(f"{self.base_url}{case['route']}", wait_until="networkidle")
                self.assertIsNotNone(resp)
                self.assertEqual(resp.status, 200)
                page.wait_for_function(
                    "() => typeof window.FootyI18n !== 'undefined'", timeout=5000
                )
                page.wait_for_timeout(300)

                if case["expect_no_pt_counterpart"]:
                    self.assertFalse(
                        page.evaluate("() => window.FootyI18n.hasPortugueseCounterpart()"),
                        f"{case['route']}: expected hasPortugueseCounterpart() to be false",
                    )

                self.assertEqual(
                    page.locator("#fa-locale-prompt-banner").count(),
                    0,
                    f"{case['name']}: expected #fa-locale-prompt-banner to stay absent",
                )
                guard.assert_no_errors(f"locale prompt suppression {case['name']}")


if __name__ == "__main__":
    unittest.main()

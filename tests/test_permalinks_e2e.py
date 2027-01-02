"""Playwright E2E tests for English and Spanish _p{N}.html permanent puzzle routes."""

from __future__ import annotations

import fnmatch
import http.server
import json
import re
import socketserver
import threading
import time
import unittest
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from tests._playwright_e2e_helpers import create_isolated_page, load_puzzle_archive_payload

REPO_ROOT = Path(__file__).resolve().parent.parent
FIREBASE_JSON_PATH = REPO_ROOT / "firebase.json"
PUZZLE_JSON_RE = re.compile(r"^/games/puzzles/([a-z0-9_]+)/p(\d+)\.json$")
ALL_DAILY_GAME_IDS = (
    "top_transfers",
    "top_scorers",
    "anyone_but",
    "club_connect",
    "linem_up",
    "more_or_less",
    "passport_fc",
    "played_with",
    "player_chain",
    "teammates",
    "this_and_that",
    "transfer_destination",
    "footy_grid",
    "career_flight",
)


def _load_permalink_rewrites() -> list[tuple[str, str]]:
    data = json.loads(FIREBASE_JSON_PATH.read_text(encoding="utf-8"))
    rewrites = data.get("hosting", {}).get("rewrites", [])
    return [
        (entry["source"], entry["destination"])
        for entry in rewrites
        if "_p*.html" in entry.get("source", "") or "_d*.html" in entry.get("source", "")
    ]


class _ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def _make_rewrite_handler(rewrites: list[tuple[str, str]], missing_paths: set[str]):
    class _PermalinkRewriteHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(REPO_ROOT), **kwargs)

        def do_GET(self):
            req_path = urlsplit(self.path).path
            if req_path in missing_paths:
                self.send_error(404, "Simulated missing puzzle archive")
                return

            match = PUZZLE_JSON_RE.match(req_path)
            if match:
                disk_path = REPO_ROOT / req_path.lstrip("/")
                if disk_path.is_file():
                    return super().do_GET()

                game_id = match.group(1)
                puzzle_num = int(match.group(2))
                payload_obj = load_puzzle_archive_payload(game_id, puzzle_num, root_dir=REPO_ROOT)
                if payload_obj is not None:
                    payload = json.dumps(
                        payload_obj,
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

        def translate_path(self, path):
            req_path = urlsplit(path).path
            for src, dst in rewrites:
                if fnmatch.fnmatch(req_path, src):
                    req_path = dst
                    break
            return super().translate_path(req_path)

        def log_message(self, format, *args):
            pass

        def handle_one_request(self):
            try:
                super().handle_one_request()
            except (BrokenPipeError, ConnectionResetError):
                pass

    return _PermalinkRewriteHandler


def _get_embedded_puzzle_num(game_rel_path: str) -> int:
    html = (REPO_ROOT / game_rel_path).read_text(encoding="utf-8")
    m = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", html)
    if not m:
        raise AssertionError(f"Could not find PUZZLE_NUMBER in {game_rel_path}")
    return int(m.group(1))


def _get_puzzle_utc_date(game_id: str, puzzle_num: int) -> str:
    games = json.loads((REPO_ROOT / "games.json").read_text(encoding="utf-8"))
    for entry in games:
        if entry.get("id") == game_id and entry.get("launchDate"):
            launch = date.fromisoformat(entry["launchDate"])
            return (launch + timedelta(days=puzzle_num - 1)).isoformat()
    raise AssertionError(f"Could not resolve launchDate for {game_id!r} in games.json")


def _find_oldest_archive_day_offset(prefix_dir: str, game_id: str) -> int:
    today_num = _get_embedded_puzzle_num(f"{prefix_dir}/{game_id}.html")
    return min(7, max(1, today_num - 1))


class TestPermalinksE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rewrites = _load_permalink_rewrites()
        pw_today = _get_embedded_puzzle_num("games/played_with.html")
        cls.retained_pw_num = max(1, pw_today - 10)
        cls.missing_pw_num = max(1, pw_today - 11)
        tt_today = _get_embedded_puzzle_num("games/top_transfers.html")
        cls.retained_tt_num = max(1, tt_today - 10)
        cls.missing_paths: set[str] = {
            f"/games/puzzles/played_with/p{cls.missing_pw_num}.json",
        }
        handler_cls = _make_rewrite_handler(cls.rewrites, cls.missing_paths)
        cls.httpd = _ReusableTCPServer(("127.0.0.1", 0), handler_cls)
        cls.port = cls.httpd.server_address[1]
        cls.server_thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.server_thread.start()
        time.sleep(0.15)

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

    def _new_page(
        self,
        viewport: dict[str, int] | None = None,
        *,
        allowed_http_errors=None,
        allowed_console_errors=None,
        allowed_page_errors=None,
        **context_kwargs,
    ):
        ctx, page, guard = create_isolated_page(
            self.browser,
            viewport=viewport or {"width": 1280, "height": 800},
            allowed_http_errors=allowed_http_errors,
            allowed_console_errors=allowed_console_errors,
            allowed_page_errors=allowed_page_errors,
            **context_kwargs,
        )
        if context_kwargs.get("java_script_enabled", True):
            ctx.add_init_script(
                """
                localStorage.setItem('playmaker_cookie_consent', 'granted');
                localStorage.setItem(
                  'fa_cookie_consent_v1',
                  JSON.stringify({ analytics: true, ads: true, ts: Date.now() })
                );
                localStorage.setItem('footy_v2_played_with_htp_seen', '1');
                """
            )
        self.addCleanup(ctx.close)
        return page, guard

    def _seed_daily_sweep_and_archive(
        self,
        page,
        game_id: str = "played_with",
        played_archive_nums: tuple[int, ...] | list[int] = (),
    ) -> dict[str, int]:
        """Mark all daily games completed in FootyStorage, record optional archive results, and return puzzle bounds."""
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyStorage && window.FootyUI.FootyDailyProgress)",
            timeout=5000,
        )
        return page.evaluate(
            """({ gameId, playedArchiveNums }) => {
                const ui = window.FootyUI;
                const today = new Date().toISOString().slice(0, 10);
                const snapBefore = ui.FootyDailyProgress.getSnapshot({ context: 'game' });
                for (const game of snapBefore.games || []) {
                    const pNum = (typeof ui.getGamePuzzleNum === 'function' && ui.getGamePuzzleNum(game.id)) || 10;
                    const storage = new ui.FootyStorage(game.id, { dailyOnly: true });
                    storage.recordResult(pNum, true, 5, 5, false, 'win', {
                        puzzleDate: today,
                        solveTimeSec: 42,
                    });
                }
                if (Array.isArray(playedArchiveNums) && playedArchiveNums.length > 0) {
                    const archiveStorage = new ui.FootyStorage(gameId);
                    for (const archiveNum of playedArchiveNums) {
                        archiveStorage.recordResult(archiveNum, true, 5, 5, true, 'win', {
                            solveTimeSec: 42,
                        });
                    }
                }
                const todayNum = typeof ui.getGamePuzzleNum === 'function'
                    ? ui.getGamePuzzleNum(gameId)
                    : Number(window.PUZZLE_NUMBER) || 0;
                const minArchiveNum = typeof ui.getMinArchivePuzzleNum === 'function'
                    ? ui.getMinArchivePuzzleNum(todayNum)
                    : Math.max(1, todayNum - 90);
                const snapAfter = ui.FootyDailyProgress.getSnapshot({ context: 'game' });
                return {
                    completed: snapAfter.completed,
                    total: snapAfter.total,
                    allCompleted: snapAfter.allCompleted ? 1 : 0,
                    todayNum,
                    minArchiveNum,
                };
            }""",
            {"gameId": game_id, "playedArchiveNums": list(played_archive_nums)},
        )

    def _assert_no_horizontal_overflow(self, page, context: str) -> None:
        overflow = page.evaluate(
            """() => {
                const doc = document.documentElement;
                const modal = document.getElementById('result-modal');
                const modalVisible = Boolean(modal && !modal.classList.contains('hidden'));
                const card = modalVisible
                    ? modal.querySelector('.fa-modal-card, [role="dialog"], :scope > div')
                    : null;
                return {
                    docOverflow: doc.scrollWidth - doc.clientWidth,
                    cardOverflow: card ? card.scrollWidth - card.clientWidth : 0,
                };
            }"""
        )
        self.assertLessEqual(
            overflow["docOverflow"],
            0,
            f"{context}: expected zero document horizontal overflow, got {overflow}",
        )
        self.assertLessEqual(
            overflow["cardOverflow"],
            0,
            f"{context}: expected zero modal card horizontal overflow, got {overflow}",
        )

    def test_firebase_has_42_permalink_rewrites(self):
        p_rewrites = [r for r in self.rewrites if "_p*.html" in r[0]]
        d_rewrites = [r for r in self.rewrites if "_d*.html" in r[0]]
        self.assertEqual(
            len(p_rewrites),
            42,
            f"Expected 42 _p*.html rewrites in firebase.json (14 EN + 14 ES + 14 PT), found {len(p_rewrites)}",
        )
        self.assertEqual(
            len(d_rewrites),
            42,
            f"Expected 42 _d*.html rewrites in firebase.json (14 EN + 14 ES + 14 PT), found {len(d_rewrites)}",
        )

    def test_dynamic_day_archive_rewrites_hydrate_en_es_pt_and_set_noindex(self):
        today_num = _get_embedded_puzzle_num("games/played_with.html")
        today_date = _get_puzzle_utc_date("played_with", today_num)
        for lang, prefix, offset in (
            ("en", "/games", 1),
            ("es", "/es/games", 1),
            ("pt", "/pt/games", 7),
        ):
            expected_num = today_num - offset
            route = f"{prefix}/played_with_d{offset}.html"
            expected_json_path = f"/games/puzzles/played_with/p{expected_num}.json"
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_page()
                page.clock.install(time=f"{today_date}T12:00:00Z")
                responses: list[tuple[str, int]] = []
                page.on(
                    "response",
                    lambda resp: responses.append((urlsplit(resp.url).path, resp.status)),
                )
                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#clue-cards-section > div", timeout=5000)
                page.wait_for_function(
                    f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{expected_num}')",
                    timeout=5000,
                )

                self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                self.assertIn((expected_json_path, 200), responses)

                state = page.evaluate(
                    """() => ({
                        dayOffset: window.DAY_OFFSET,
                        isBackInTime: window.IS_BACK_IN_TIME,
                        puzzleNum: window.PUZZLE_NUMBER,
                        robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
                        frontHref: document.getElementById('nav-front-btn')?.getAttribute('href'),
                        backHref: document.getElementById('nav-back-btn')?.getAttribute('href'),
                    })"""
                )
                self.assertEqual(state["dayOffset"], offset)
                self.assertTrue(state["isBackInTime"])
                self.assertEqual(state["puzzleNum"], expected_num)
                self.assertEqual(state["robots"], "noindex, follow")
                expected_front = (
                    "played_with.html" if offset == 1 else f"played_with_d{offset - 1}.html"
                )
                expected_back = (
                    f"played_with_d{offset + 1}.html"
                    if offset < 7
                    else f"played_with_p{expected_num - 1}.html"
                )
                self.assertEqual(state["frontHref"], expected_front)
                self.assertEqual(state["backHref"], expected_back)
                guard.assert_no_errors(f"dynamic day-archive rewrite {route}")

    def test_footy_grid_and_career_flight_dynamic_archive_and_permalink_en_es_pt(self):
        """Dynamic _d{N}.html and _p{N}.html routes for footy_grid and career_flight hydrate cleanly across EN, ES, and PT."""
        mode_configs = (
            ("footy_grid", "#fg-grid-board > *"),
            ("career_flight", "#flight-legs-container > *"),
        )
        for game_id, board_selector in mode_configs:
            today_num = _get_embedded_puzzle_num(f"games/{game_id}.html")
            today_date = _get_puzzle_utc_date(game_id, today_num)

            # 1. Dynamic _d{N}.html day-archive rewrites across EN, ES, and PT
            for lang, prefix, offset in (
                ("en", "/games", 1),
                ("es", "/es/games", 1),
                ("pt", "/pt/games", min(7, max(1, today_num - 1))),
            ):
                expected_num = today_num - offset
                route = f"{prefix}/{game_id}_d{offset}.html"
                expected_json_path = f"/games/puzzles/{game_id}/p{expected_num}.json"
                with self.subTest(game=game_id, kind="day_archive", lang=lang, route=route):
                    page, guard = self._new_page()
                    page.clock.install(time=f"{today_date}T12:00:00Z")
                    responses: list[tuple[str, int]] = []
                    page.on(
                        "response",
                        lambda resp: responses.append((urlsplit(resp.url).path, resp.status)),
                    )
                    page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                    page.wait_for_selector(board_selector, timeout=5000)
                    page.wait_for_function(
                        f"() => window.PUZZLE_NUMBER === {expected_num}",
                        timeout=5000,
                    )

                    self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                    self.assertIn((expected_json_path, 200), responses)

                    state = page.evaluate(
                        """() => ({
                            dayOffset: window.DAY_OFFSET,
                            isBackInTime: window.IS_BACK_IN_TIME,
                            puzzleNum: window.PUZZLE_NUMBER,
                            robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
                            frontHref: document.getElementById('nav-front-btn')?.getAttribute('href'),
                            backHref: document.getElementById('nav-back-btn')?.getAttribute('href'),
                        })"""
                    )
                    self.assertEqual(state["dayOffset"], offset)
                    self.assertTrue(state["isBackInTime"])
                    self.assertEqual(state["puzzleNum"], expected_num)
                    self.assertEqual(state["robots"], "noindex, follow")
                    if game_id == "footy_grid":
                        badge_text = page.locator("#puzzle-badge").inner_text().strip()
                        self.assertIn(f"#{expected_num}", badge_text)
                    else:
                        expected_front = (
                            f"{game_id}.html" if offset == 1 else f"{game_id}_d{offset - 1}.html"
                        )
                        self.assertEqual(state["frontHref"], expected_front)
                        if expected_num > 1:
                            expected_back = (
                                f"{game_id}_d{offset + 1}.html"
                                if offset < 7
                                else f"{game_id}_p{expected_num - 1}.html"
                            )
                            self.assertEqual(state["backHref"], expected_back)
                    guard.assert_no_errors(f"dynamic day-archive rewrite {route}")

            # 2. Archived _p{N}.html permanent routes across EN, ES, and PT
            archive_pnum = max(1, today_num - 2)
            expected_json_path = f"/games/puzzles/{game_id}/p{archive_pnum}.json"
            for lang, prefix in (("en", "/games"), ("es", "/es/games"), ("pt", "/pt/games")):
                route = f"{prefix}/{game_id}_p{archive_pnum}.html"
                with self.subTest(game=game_id, kind="permalink", lang=lang, route=route):
                    page, guard = self._new_page()
                    page.clock.install(time=f"{today_date}T12:00:00Z")
                    responses = []
                    page.on(
                        "response",
                        lambda resp: responses.append((urlsplit(resp.url).path, resp.status)),
                    )
                    page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                    page.wait_for_selector(board_selector, timeout=5000)
                    page.wait_for_function(
                        f"() => window.PUZZLE_NUMBER === {archive_pnum}",
                        timeout=5000,
                    )

                    self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                    self.assertIn((expected_json_path, 200), responses)
                    self.assertTrue(page.evaluate("() => Boolean(window.IS_BACK_IN_TIME)"))
                    guard.assert_no_errors(f"archived permalink {route}")

    def test_archived_permalink_en_and_es_boot_without_404(self):
        pnum = self.retained_pw_num
        expected_json_path = f"/games/puzzles/played_with/p{pnum}.json"
        for lang, route in [
            ("en", f"/games/played_with_p{pnum}.html"),
            ("es", f"/es/games/played_with_p{pnum}.html"),
            ("pt", f"/pt/games/played_with_p{pnum}.html"),
        ]:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_page()
                responses: list[tuple[str, int]] = []
                page.on(
                    "response",
                    lambda resp: responses.append((urlsplit(resp.url).path, resp.status)),
                )

                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#clue-cards-section > div", timeout=5000)
                page.wait_for_timeout(200)

                self.assertEqual(
                    page.locator("#fa-permalink-recovery").count(),
                    0,
                    f"Archived route {route} should not render recovery card",
                )

                puzzle_responses = [
                    status for path, status in responses if path == expected_json_path
                ]
                self.assertEqual(
                    puzzle_responses,
                    [200],
                    f"Expected HTTP 200 for {expected_json_path} on {route}, got {responses}",
                )

                poisoned_404s = [
                    (path, status)
                    for path, status in responses
                    if "/games/engines/" in path and status == 404
                ]
                self.assertEqual(
                    poisoned_404s,
                    [],
                    f"Catalog baseUrl must not be poisoned by engine script URL: {poisoned_404s}",
                )

                badge_text = page.locator("#puzzle-badge").inner_text().strip()
                self.assertIn(f"#{pnum}", badge_text)

                catalog_base = page.evaluate(
                    "() => window.FootyUI.FootyCatalog.getConfig().baseUrl"
                )
                self.assertTrue(
                    catalog_base.endswith("/catalog"),
                    f"Expected FootyCatalog baseUrl ending in /catalog, got {catalog_base!r}",
                )
                self.assertNotIn("engines/", catalog_base)

                # Verify autocomplete shards load cleanly from /games/catalog/
                guess_input = page.locator("#guess-input")
                guess_input.focus()
                guess_input.fill("cristiano")
                page.wait_for_selector("#autocomplete-list .fa-dropdown-row", timeout=5000)
                catalog_200s = [
                    path
                    for path, status in responses
                    if path.startswith("/games/catalog/") and status == 200
                ]
                self.assertGreater(
                    len(catalog_200s),
                    0,
                    f"Expected autocomplete shard requests under /games/catalog/ on {route}",
                )
                guard.assert_no_errors(f"archived permalink {route}")

    def test_same_day_permalink_en_and_es_boot_synchronously_without_archive_fetch(self):
        today_num = _get_embedded_puzzle_num("games/played_with.html")
        today_date = _get_puzzle_utc_date("played_with", today_num)
        for lang, route in [
            ("en", f"/games/played_with_p{today_num}.html"),
            ("es", f"/es/games/played_with_p{today_num}.html"),
            ("pt", f"/pt/games/played_with_p{today_num}.html"),
        ]:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_page(
                    allowed_console_errors=["net::ERR_FAILED"],
                )
                page.clock.install(time=f"{today_date}T12:00:00Z")
                archive_requests: list[str] = []

                def _abort_archive_fetch(req_route):
                    archive_requests.append(urlsplit(req_route.request.url).path)
                    req_route.abort()

                # Abort any speculative <head> prefetch for /games/puzzles/ so we prove
                # same-day permalinks boot synchronously from embedded data without
                # depending on or consuming an archive JSON fetch.
                page.route("**/games/puzzles/**", _abort_archive_fetch)

                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#clue-cards-section > div", timeout=5000)

                self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                self.assertLessEqual(
                    len(archive_requests),
                    1,
                    f"Same-day permalink {route} must not trigger duplicate archive fetches: {archive_requests}",
                )
                prefetch_still_unconsumed = page.evaluate(
                    "() => window.__faRoutePrefetch === undefined || window.__faRoutePrefetch !== null"
                )
                self.assertTrue(
                    prefetch_still_unconsumed,
                    f"Same-day permalink {route} should boot from embedded data without consuming __faRoutePrefetch",
                )
                badge_text = page.locator("#puzzle-badge").inner_text().strip()
                self.assertIn(f"#{today_num}", badge_text)
                guard.assert_no_errors(f"same-day permalink {route}")

    def test_future_and_missing_permalinks_preserve_badge_and_navigation(self):
        cases = [
            (
                "en_future",
                "/games/played_with_p99999.html",
                "/games/puzzles/played_with/p99999.json",
                "isn't available yet",
                "Play Today's Puzzle",
            ),
            (
                "es_future",
                "/es/games/played_with_p99999.html",
                "/games/puzzles/played_with/p99999.json",
                "aún no está disponible",
                "Jugar el puzzle de hoy",
            ),
            (
                "en_missing",
                f"/games/played_with_p{self.missing_pw_num}.html",
                f"/games/puzzles/played_with/p{self.missing_pw_num}.json",
                "could not be found",
                "Play Today's Puzzle",
            ),
            (
                "es_missing",
                f"/es/games/played_with_p{self.missing_pw_num}.html",
                f"/games/puzzles/played_with/p{self.missing_pw_num}.json",
                "No se encontró",
                "Jugar el puzzle de hoy",
            ),
        ]
        for label, route, expected_404_path, expected_heading, expected_cta in cases:
            with self.subTest(case=label, route=route):
                page, guard = self._new_page(
                    allowed_http_errors=[(404, expected_404_path)],
                    allowed_console_errors=[re.compile(r"status of 404\b")],
                )
                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#fa-permalink-recovery", timeout=5000)

                recovery = page.locator("#fa-permalink-recovery")
                self.assertTrue(recovery.is_visible())
                recovery_text = recovery.inner_text()
                self.assertIn(expected_heading, recovery_text)
                self.assertIn(expected_cta, recovery_text)
                self.assertEqual(
                    page.locator("#fa-permalink-retry").count(),
                    0,
                    f"{label} {route} must not render #fa-permalink-retry",
                )
                self.assertEqual(
                    recovery.locator("a").get_attribute("href"),
                    "played_with.html",
                )

                for selector in ("#puzzle-badge", "#nav-back-btn", "#nav-front-btn"):
                    loc = page.locator(selector)
                    self.assertEqual(loc.count(), 1, f"{selector} must remain in DOM on {route}")
                    self.assertTrue(loc.is_visible(), f"{selector} must remain visible on {route}")
                guard.assert_no_errors(f"{label} {route}")

    def test_top_transfers_previous_day_navigation_normal_and_degraded_js(self):
        today_num = _get_embedded_puzzle_num("games/top_transfers.html")
        today_date = _get_puzzle_utc_date("top_transfers", today_num)
        dismiss_modals_script = """
            localStorage.setItem('playmaker_cookie_consent', 'granted');
            localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({analytics: true, ts: Date.now()}));
            localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
        """

        # 1. Normal fresh load: clicking Prev navigates today -> d1, Next navigates d1 -> today
        page, guard = self._new_page()
        page.clock.install(time=f"{today_date}T12:00:00Z")
        page.add_init_script(dismiss_modals_script)
        page.goto(
            f"http://127.0.0.1:{self.port}/games/top_transfers.html", wait_until="networkidle"
        )
        page.wait_for_function(
            "() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#')",
            timeout=5000,
        )
        guard.assert_no_errors("top_transfers.html")
        self.assertEqual(
            page.locator("#nav-back-btn").get_attribute("href"), "top_transfers_d1.html"
        )
        self.assertIsNone(page.locator("#nav-front-btn").get_attribute("href"))

        with page.expect_navigation(
            url=re.compile(r"/games/top_transfers_d1\.html$"), timeout=10000
        ):
            page.locator("#nav-back-btn").click()
        page.wait_for_function(
            f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{today_num - 1}')",
            timeout=5000,
        )
        guard.assert_no_errors("top_transfers_d1.html")
        self.assertEqual(
            page.locator("#nav-back-btn").get_attribute("href"), "top_transfers_d2.html"
        )
        self.assertEqual(page.locator("#nav-front-btn").get_attribute("href"), "top_transfers.html")

        with page.expect_navigation(url=re.compile(r"/games/top_transfers\.html$"), timeout=10000):
            page.locator("#nav-front-btn").click()
        self.assertIn(f"#{today_num}", page.locator("#puzzle-badge").inner_text())
        guard.assert_no_errors("top_transfers return navigation")

        # 2. Degraded JS / simulated stale i18n bundle throwing before FootyUI.initDayNavigation():
        # static compile-time fallback href on #nav-back-btn must still navigate to top_transfers_d1.html
        degraded_page, degraded_guard = self._new_page(
            allowed_page_errors=[re.compile(r"FootyI18n\.tr\b|tr is not a function")],
        )
        degraded_page.add_init_script(dismiss_modals_script)

        def _break_i18n(route):
            resp = route.fetch()
            body = resp.text() + "\n;if (window.FootyI18n) { delete window.FootyI18n.tr; }\n"
            route.fulfill(status=200, content_type="application/javascript", body=body)

        degraded_page.route("**/games/footy-i18n.en.min.js*", _break_i18n)
        degraded_page.goto(
            f"http://127.0.0.1:{self.port}/games/top_transfers.html", wait_until="networkidle"
        )
        self.assertEqual(
            degraded_page.locator("#nav-back-btn").get_attribute("href"),
            "top_transfers_d1.html",
            "Static fallback href must remain present even when JS boot throws",
        )
        with degraded_page.expect_navigation(
            url=re.compile(r"/games/top_transfers_d1\.html$"), timeout=10000
        ):
            degraded_page.locator("#nav-back-btn").click()
        degraded_guard.assert_no_errors("top_transfers degraded JS")

    def test_all_daily_pages_degraded_js_previous_day_navigation(self):
        """All 28 EN and ES daily pages (14 modes) must navigate to _d1.html via static #nav-back-btn href with JS disabled."""
        page, guard = self._new_page(java_script_enabled=False)
        for prefix in ("games", "es/games"):
            for game_id in ALL_DAILY_GAME_IDS:
                route = f"/{prefix}/{game_id}.html"
                expected_d1 = f"{game_id}_d1.html"
                with self.subTest(route=route):
                    page.goto(
                        f"http://127.0.0.1:{self.port}{route}",
                        wait_until="domcontentloaded",
                    )
                    back_btn = page.locator("#nav-back-btn")
                    front_btn = page.locator("#nav-front-btn")
                    self.assertEqual(
                        back_btn.get_attribute("href"),
                        expected_d1,
                        f"{route} must emit static href={expected_d1} on #nav-back-btn",
                    )
                    self.assertIsNone(
                        front_btn.get_attribute("href"),
                        f"{route} #nav-front-btn must omit href on today's puzzle",
                    )
                    self.assertEqual(front_btn.get_attribute("aria-disabled"), "true")
                    self.assertEqual(front_btn.get_attribute("tabindex"), "-1")

                    with page.expect_navigation(
                        url=re.compile(rf"/{re.escape(prefix)}/{re.escape(expected_d1)}$"),
                        timeout=10000,
                    ):
                        back_btn.click()
                    guard.assert_no_errors(f"degraded-JS nav {route}")

    def test_day_navigation_round_trip_en_and_es(self):
        """Hydrated today <-> d1 round-trips on EN and ES top_transfers and this_and_that must succeed cleanly."""
        matrix = (
            ("games", "top_transfers"),
            ("es/games", "top_transfers"),
            ("pt/games", "top_transfers"),
            ("games", "this_and_that"),
            ("es/games", "this_and_that"),
            ("pt/games", "this_and_that"),
        )
        for prefix, game_id in matrix:
            route = f"/{prefix}/{game_id}.html"
            today_num = _get_embedded_puzzle_num(f"{prefix}/{game_id}.html")
            today_date = _get_puzzle_utc_date(game_id, today_num)
            with self.subTest(route=route):
                page, guard = self._new_page()
                page.clock.install(time=f"{today_date}T12:00:00Z")
                page.add_init_script(
                    f"""
                    localStorage.setItem('footy_v2_{game_id}_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_{game_id}', '1');
                    """
                )
                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="networkidle")
                page.wait_for_function(
                    f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{today_num}')",
                    timeout=5000,
                )
                self.assertEqual(
                    page.locator("#nav-back-btn").get_attribute("href"), f"{game_id}_d1.html"
                )
                self.assertIsNone(page.locator("#nav-front-btn").get_attribute("href"))
                self.assertEqual(
                    page.locator("#nav-front-btn").get_attribute("aria-disabled"), "true"
                )

                with page.expect_navigation(
                    url=re.compile(rf"/{re.escape(prefix)}/{re.escape(game_id)}_d1\.html$"),
                    timeout=10000,
                ):
                    page.locator("#nav-back-btn").click()
                page.wait_for_function(
                    f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{today_num - 1}')",
                    timeout=5000,
                )
                self.assertEqual(
                    page.locator("#nav-back-btn").get_attribute("href"), f"{game_id}_d2.html"
                )
                self.assertEqual(
                    page.locator("#nav-front-btn").get_attribute("href"), f"{game_id}.html"
                )

                with page.expect_navigation(
                    url=re.compile(rf"/{re.escape(prefix)}/{re.escape(game_id)}\.html$"),
                    timeout=10000,
                ):
                    page.locator("#nav-front-btn").click()
                page.wait_for_function(
                    f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{today_num}')",
                    timeout=5000,
                )
                guard.assert_no_errors(f"round-trip nav {route}")

    def test_oldest_day_boundary_disabling_en_and_es(self):
        """Oldest archive pages bridge _d7 -> _p{N-1}.html when puzzle_num > 1 and disable #nav-back-btn when puzzle_num <= 1."""
        matrix = (
            ("games", "top_transfers"),
            ("es/games", "top_transfers"),
            ("pt/games", "top_transfers"),
            ("games", "this_and_that"),
            ("es/games", "this_and_that"),
            ("pt/games", "this_and_that"),
            ("games", "more_or_less"),
            ("es/games", "more_or_less"),
            ("pt/games", "more_or_less"),
        )
        for prefix, game_id in matrix:
            oldest_offset = _find_oldest_archive_day_offset(prefix, game_id)
            route = f"/{prefix}/{game_id}_d{oldest_offset}.html"
            expected_front = (
                f"{game_id}_d{oldest_offset - 1}.html" if oldest_offset > 1 else f"{game_id}.html"
            )
            today_num = _get_embedded_puzzle_num(f"{prefix}/{game_id}.html")
            today_date = _get_puzzle_utc_date(game_id, today_num)
            pnum = today_num - oldest_offset
            with self.subTest(route=route):
                page, guard = self._new_page()
                page.clock.install(time=f"{today_date}T12:00:00Z")
                page.add_init_script(
                    f"""
                    localStorage.setItem('footy_v2_{game_id}_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_{game_id}', '1');
                    """
                )
                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="networkidle")
                back_btn = page.locator("#nav-back-btn")
                front_btn = page.locator("#nav-front-btn")
                if pnum > 1:
                    expected_back = f"{game_id}_p{pnum - 1}.html"
                    page.wait_for_function(
                        f"() => document.getElementById('nav-back-btn')?.getAttribute('href') === '{expected_back}'",
                        timeout=5000,
                    )
                    self.assertEqual(back_btn.get_attribute("href"), expected_back)
                    self.assertIsNone(back_btn.get_attribute("aria-disabled"))
                else:
                    page.wait_for_function(
                        "() => document.getElementById('nav-back-btn')?.getAttribute('aria-disabled') === 'true'",
                        timeout=5000,
                    )
                    self.assertIsNone(
                        back_btn.get_attribute("href"),
                        f"Oldest archive {route} must omit href on #nav-back-btn",
                    )
                    self.assertEqual(back_btn.get_attribute("aria-disabled"), "true")
                    self.assertEqual(back_btn.get_attribute("tabindex"), "-1")
                    back_classes = (back_btn.get_attribute("class") or "").split()
                    self.assertIn("opacity-30", back_classes)
                    self.assertIn("pointer-events-none", back_classes)
                self.assertEqual(
                    front_btn.get_attribute("href"),
                    expected_front,
                    f"Oldest archive {route} #nav-front-btn must point to {expected_front}",
                )
                guard.assert_no_errors(f"oldest-day boundary {route}")

    def test_same_day_permalink_utc_rollover_stays_latched_in_daily_mode(self):
        """A same-day _p<today>.html permalink loaded at 23:59:58Z stays latched in daily mode across 00:00:00Z."""
        today_num = _get_embedded_puzzle_num("games/played_with.html")
        puzzle_date = _get_puzzle_utc_date("played_with", today_num)
        next_utc_date = (date.fromisoformat(puzzle_date) + timedelta(days=1)).isoformat()

        for lang, route in (
            ("en", f"/games/played_with_p{today_num}.html"),
            ("es", f"/es/games/played_with_p{today_num}.html"),
        ):
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_page()
                page.clock.install(time=f"{puzzle_date}T23:59:58Z")
                page.clock.pause_at(f"{puzzle_date}T23:59:58Z")

                page.goto(
                    f"http://127.0.0.1:{self.port}{route}",
                    wait_until="domcontentloaded",
                )
                page.wait_for_selector("#clue-cards-section > div", timeout=5000)

                pre_rollover = page.evaluate(
                    """() => ({
                        utcDate: new Date().toISOString().slice(0, 10),
                        isBackInTime: window.FootyUI.getActiveGameMetadata().isBackInTime,
                        puzzleNum: window.FootyUI.getGamePuzzleNum('played_with'),
                    })"""
                )
                self.assertEqual(pre_rollover["utcDate"], puzzle_date)
                self.assertFalse(pre_rollover["isBackInTime"])
                self.assertEqual(pre_rollover["puzzleNum"], today_num)

                # Cross UTC midnight to next day while session stays open on _p<today>.html
                page.clock.fast_forward(4000)

                post_rollover = page.evaluate(
                    """(pNum) => {
                        const storage = new window.FootyUI.FootyStorage('played_with');
                        storage.saveInProgress(pNum, { probe: true }, true);
                        return {
                            utcDate: new Date().toISOString().slice(0, 10),
                            liveTodayNum: window.FootyUI.getGamePuzzleNum('played_with'),
                            isBackInTime: window.FootyUI.getActiveGameMetadata().isBackInTime,
                            dailyInProgress: localStorage.getItem('footy_v2_played_with_inprogress'),
                            bitInProgress: localStorage.getItem('footy_v2_played_with_inprogress_bit'),
                        };
                    }""",
                    today_num,
                )
                self.assertEqual(post_rollover["utcDate"], next_utc_date)
                self.assertEqual(post_rollover["liveTodayNum"], today_num + 1)
                self.assertFalse(
                    post_rollover["isBackInTime"],
                    f"{route}: boot-time latch must keep isBackInTime=false after UTC midnight",
                )
                self.assertIsNotNone(
                    post_rollover["dailyInProgress"],
                    f"{route}: saveInProgress(..., true) after UTC rollover must still write daily in-progress key",
                )
                self.assertIsNone(
                    post_rollover["bitInProgress"],
                    f"{route}: saveInProgress(..., true) after UTC rollover must NOT write bit in-progress key",
                )

                # Finish the game through the real UI after midnight and verify daily storage persistence
                page.locator("#give-up-btn").click()
                page.locator("#fa-confirm-ok").wait_for(state="visible", timeout=5000)
                page.locator("#fa-confirm-ok").click()
                page.wait_for_selector("#result-modal:not(.hidden)", timeout=5000)

                saved = page.evaluate(
                    """() => JSON.parse(localStorage.getItem('footy_v2_played_with') || 'null')"""
                )
                self.assertIsNotNone(saved, f"{route}: expected persisted footy_v2_played_with")
                history = saved.get("history", {})
                self.assertIn(
                    str(today_num),
                    history,
                    f"{route}: expected daily history key {today_num!r}, got {list(history.keys())}",
                )
                self.assertNotIn(
                    f"bit_{today_num}",
                    history,
                    f"{route}: same-day permalink must NOT record under bit_{today_num}",
                )
                self.assertEqual(history[str(today_num)].get("date"), puzzle_date)
                self.assertEqual(saved.get("played"), 1)
                guard.assert_no_errors(f"same-day permalink UTC rollover latch {route}")

    def test_day_navigation_status_dots_and_aria_labels_en_and_es(self):
        """Daily, _d1, and _p{N} nav buttons render data-nav-status, .fa-nav-status-dot, and localized aria-labels for all 5 states."""
        today_num = _get_embedded_puzzle_num("games/top_transfers.html")
        self.assertGreater(today_num, 6, f"Expected top_transfers puzzleNum > 6, got {today_num}")
        puzzle_date = _get_puzzle_utc_date("top_transfers", today_num)

        locale_cases = (
            (
                "en",
                "/games",
                {
                    "won": "Solved",
                    "partial": "Partial",
                    "loss": "Missed",
                    "in_progress": "In progress",
                    "unplayed": "Unplayed",
                },
                ("Prev: puzzle", "Next: puzzle", "Next: Today's puzzle"),
            ),
            (
                "es",
                "/es/games",
                {
                    "won": "Resuelto",
                    "partial": "Parcial",
                    "loss": "Fallado",
                    "in_progress": "En curso",
                    "unplayed": "Sin jugar",
                },
                ("Ant.: puzzle", "Sig.: puzzle", "Sig.: Puzzle de hoy"),
            ),
        )

        for lang, prefix, labels, (prev_lbl, next_lbl, today_lbl) in locale_cases:
            with self.subTest(lang=lang):
                page, guard = self._new_page()
                page.clock.install(time=f"{puzzle_date}T12:00:00Z")
                page.add_init_script(
                    """
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_top_transfers', '1');
                    """
                )

                # Load daily route once to seed all 5 statuses across today..today-4
                page.goto(
                    f"http://127.0.0.1:{self.port}{prefix}/top_transfers.html",
                    wait_until="networkidle",
                )
                page.evaluate(
                    """(todayNum) => {
                        const s = new window.FootyUI.FootyStorage('top_transfers');
                        s.recordResult(todayNum, true, 10, 10, false, 'win');
                        s.recordResult(todayNum - 1, false, 6, 10, true, 'partial');
                        s.recordResult(todayNum - 2, false, 0, 10, true, 'loss');
                        // todayNum - 3 intentionally left unplayed
                        s.saveInProgress(todayNum - 4, { probe: true }, true);
                    }""",
                    today_num,
                )

                def _inspect_btn(btn_id: str) -> dict:
                    return page.evaluate(
                        """(id) => {
                            const btn = document.getElementById(id);
                            const dot = btn ? btn.querySelector('.fa-nav-status-dot') : null;
                            return {
                                status: btn ? btn.getAttribute('data-nav-status') : null,
                                ariaLabel: btn ? btn.getAttribute('aria-label') : null,
                                ariaDisabled: btn ? btn.getAttribute('aria-disabled') : null,
                                dotClasses: dot ? Array.from(dot.classList) : [],
                                dotAriaHidden: dot ? dot.getAttribute('aria-hidden') : null,
                            };
                        }""",
                        btn_id,
                    )

                route_checks = (
                    (
                        f"{prefix}/top_transfers.html",
                        ("partial", f"{prev_lbl} #{today_num - 1} ({labels['partial']})"),
                        None,
                    ),
                    (
                        f"{prefix}/top_transfers_d1.html",
                        ("loss", f"{prev_lbl} #{today_num - 2} ({labels['loss']})"),
                        ("won", f"{today_lbl} ({labels['won']})"),
                    ),
                    (
                        f"{prefix}/top_transfers_p{today_num - 3}.html",
                        (
                            "in_progress",
                            f"{prev_lbl} #{today_num - 4} ({labels['in_progress']})",
                        ),
                        ("loss", f"{next_lbl} #{today_num - 2} ({labels['loss']})"),
                    ),
                    (
                        f"{prefix}/top_transfers_p{today_num - 4}.html",
                        ("unplayed", f"{prev_lbl} #{today_num - 5} ({labels['unplayed']})"),
                        ("unplayed", f"{next_lbl} #{today_num - 3} ({labels['unplayed']})"),
                    ),
                )

                for route, expected_back, expected_front in route_checks:
                    with self.subTest(lang=lang, route=route):
                        page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="networkidle")
                        page.wait_for_function(
                            "() => Boolean(document.getElementById('nav-back-btn')?.getAttribute('data-nav-status'))",
                            timeout=5000,
                        )

                        back_info = _inspect_btn("nav-back-btn")
                        exp_b_status, exp_b_aria = expected_back
                        self.assertEqual(back_info["status"], exp_b_status)
                        self.assertEqual(back_info["ariaLabel"], exp_b_aria)
                        self.assertIn("fa-nav-status-dot", back_info["dotClasses"])
                        self.assertIn(f"fa-nav-status-dot--{exp_b_status}", back_info["dotClasses"])
                        self.assertEqual(back_info["dotAriaHidden"], "true")

                        front_info = _inspect_btn("nav-front-btn")
                        if expected_front is None:
                            self.assertIsNone(front_info["status"])
                            self.assertEqual(front_info["ariaDisabled"], "true")
                            self.assertEqual(front_info["dotClasses"], [])
                        else:
                            exp_f_status, exp_f_aria = expected_front
                            self.assertEqual(front_info["status"], exp_f_status)
                            self.assertEqual(front_info["ariaLabel"], exp_f_aria)
                            self.assertIn("fa-nav-status-dot", front_info["dotClasses"])
                            self.assertIn(
                                f"fa-nav-status-dot--{exp_f_status}", front_info["dotClasses"]
                            )
                            self.assertEqual(front_info["dotAriaHidden"], "true")

                guard.assert_no_errors(f"nav status dots {lang}")

    def test_uncached_permalink_503_offline_recovery_and_retry_en_es_pt(self):
        """Uncached archive permalinks returning HTTP 503 render localized offline recovery with retry across EN/ES/PT."""
        pw_num = self.retained_pw_num
        tt_num = self.retained_tt_num
        cases = (
            (
                "en_played_with",
                "played_with",
                pw_num,
                f"/games/played_with_p{pw_num}.html",
                f"/games/puzzles/played_with/p{pw_num}.json",
                "isn't available offline",
                "Try Again",
                "#clue-cards-section > div",
            ),
            (
                "es_played_with",
                "played_with",
                pw_num,
                f"/es/games/played_with_p{pw_num}.html",
                f"/games/puzzles/played_with/p{pw_num}.json",
                "no está disponible sin conexión",
                "Reintentar",
                "#clue-cards-section > div",
            ),
            (
                "pt_played_with",
                "played_with",
                pw_num,
                f"/pt/games/played_with_p{pw_num}.html",
                f"/games/puzzles/played_with/p{pw_num}.json",
                "não está disponível offline",
                "Tentar novamente",
                "#clue-cards-section > div",
            ),
            (
                "en_top_transfers",
                "top_transfers",
                tt_num,
                f"/games/top_transfers_p{tt_num}.html",
                f"/games/puzzles/top_transfers/p{tt_num}.json",
                "isn't available offline",
                "Try Again",
                "#guess-input",
            ),
        )
        for (
            label,
            game_id,
            pnum,
            route,
            puzzle_json_path,
            expected_heading,
            expected_retry_cta,
            ready_selector,
        ) in cases:
            with self.subTest(case=label, route=route):
                page, guard = self._new_page(
                    allowed_http_errors=[(503, puzzle_json_path)],
                    allowed_console_errors=[re.compile(r"status of 503\b")],
                )
                page.add_init_script(
                    f"""
                    localStorage.setItem('footy_v2_{game_id}_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_{game_id}', '1');
                    """
                )
                state = {"offline": True}

                def _make_handler(flag):
                    def _handle_puzzle(req_route):
                        if flag["offline"]:
                            req_route.fulfill(
                                status=503,
                                content_type="application/json",
                                body='{"error":"offline"}',
                            )
                        else:
                            req_route.continue_()

                    return _handle_puzzle

                page.route(f"**{puzzle_json_path}*", _make_handler(state))

                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#fa-permalink-recovery", timeout=5000)

                recovery = page.locator("#fa-permalink-recovery")
                self.assertTrue(recovery.is_visible())
                self.assertIn(expected_heading, recovery.inner_text())

                retry_btn = page.locator("#fa-permalink-retry")
                self.assertEqual(retry_btn.count(), 1, f"{label}: missing #fa-permalink-retry")
                self.assertTrue(retry_btn.is_visible())
                self.assertIn(expected_retry_cta, retry_btn.inner_text())

                # Verify the real inline <head> prefetcher was consumed (not bypassed)
                self.assertTrue(
                    page.evaluate("() => window.__faRoutePrefetch === null"),
                    f"{label}: expected head prefetcher to be consumed by footy-permalink.js",
                )

                # Switch mocked route to HTTP 200 and click #fa-permalink-retry
                state["offline"] = False
                with page.expect_navigation(wait_until="domcontentloaded", timeout=10000):
                    retry_btn.click()

                page.wait_for_selector(ready_selector, timeout=5000)
                page.wait_for_function(
                    f"() => {{ const t = document.getElementById('puzzle-badge')?.textContent || ''; return t.includes('#{pnum}') && !/OFFLINE|SIN CONEXI/i.test(t); }}",
                    timeout=5000,
                )
                self.assertEqual(
                    page.locator("#fa-permalink-recovery").count(),
                    0,
                    f"{label}: recovery card must be gone after retry succeeds",
                )
                guard.assert_no_errors(f"503 retry recovery {label} {route}")

    def test_uncached_permalink_503_online_event_auto_reloads(self):
        """Firing the browser online event after an HTTP 503 offline recovery card auto-reloads and boots the puzzle."""
        pnum = self.retained_pw_num
        route = f"/games/played_with_p{pnum}.html"
        puzzle_json_path = f"/games/puzzles/played_with/p{pnum}.json"
        page, guard = self._new_page(
            allowed_http_errors=[(503, puzzle_json_path)],
            allowed_console_errors=[re.compile(r"status of 503\b")],
        )
        state = {"offline": True}

        def _handle_puzzle(req_route):
            if state["offline"]:
                req_route.fulfill(
                    status=503,
                    content_type="application/json",
                    body='{"error":"offline"}',
                )
            else:
                req_route.continue_()

        page.route(f"**{puzzle_json_path}*", _handle_puzzle)

        page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
        page.wait_for_selector("#fa-permalink-retry", timeout=5000)
        self.assertIn(
            "isn't available offline", page.locator("#fa-permalink-recovery").inner_text()
        )

        state["offline"] = False
        with page.expect_navigation(wait_until="domcontentloaded", timeout=10000):
            page.evaluate("() => window.dispatchEvent(new Event('online'))")

        page.wait_for_selector("#clue-cards-section > div", timeout=5000)
        page.wait_for_function(
            f"() => {{ const t = document.getElementById('puzzle-badge')?.textContent || ''; return t.includes('#{pnum}') && !/OFFLINE/i.test(t); }}",
            timeout=5000,
        )
        self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
        guard.assert_no_errors(f"503 online auto-reload {route}")

    def test_yesterday_permalink_syncs_puzzle_date_and_repairs_streak(self):
        """Completing a rewritten yesterday _p{today-1}.html route syncs window.PUZZLE_DATE and restores the arcade streak."""
        today_num = _get_embedded_puzzle_num("games/played_with.html")
        self.assertGreater(today_num, 1, "Expected live played_with puzzle number > 1")
        yesterday_num = today_num - 1
        today_date = _get_puzzle_utc_date("played_with", today_num)
        yesterday_date = _get_puzzle_utc_date("played_with", yesterday_num)
        two_days_ago = (date.fromisoformat(today_date) - timedelta(days=2)).isoformat()

        payload_obj = load_puzzle_archive_payload("played_with", yesterday_num, root_dir=REPO_ROOT)
        game_data = payload_obj.get("data") if payload_obj else None
        self.assertIsNotNone(game_data, f"Expected puzzle data for played_with #{yesterday_num}")
        mystery_player = game_data["mystery_player"]

        page, guard = self._new_page()
        page.clock.install(time=f"{today_date}T12:00:00Z")
        page.add_init_script(
            f"""
            localStorage.setItem('footy_v2_played_with_htp_seen', '1');
            localStorage.setItem('footy_rules_seen_played_with', '1');
            localStorage.setItem(
              'footy_v2_top_transfers',
              JSON.stringify({{
                played: 4,
                won: 4,
                streak: 4,
                bestStreak: 4,
                lastPlayedDate: {json.dumps(two_days_ago)},
                lastPuzzleNum: 10,
                history: {{
                  10: {{
                    won: true,
                    outcome: 'win',
                    score: 5,
                    maxScore: 5,
                    date: {json.dumps(two_days_ago)},
                  }},
                }},
              }})
            );
            localStorage.setItem(
              'footy_v2_arcade_streak',
              JSON.stringify({{
                version: 1,
                current: 4,
                best: 4,
                freezes: 0,
                lastPlayedDate: {json.dumps(two_days_ago)},
                lastEarnedAtStreak: 0,
                frozenDates: [],
                repairedDates: [],
              }})
            );
            """
        )

        route = f"/games/played_with_p{yesterday_num}.html"
        page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
        page.wait_for_selector("#clue-cards-section > div", timeout=5000)
        page.wait_for_function(
            f"() => window.PUZZLE_NUMBER === {yesterday_num} && window.PUZZLE_DATE === {json.dumps(yesterday_date)}",
            timeout=5000,
        )

        boot_state = page.evaluate(
            """() => ({
              puzzleNum: window.PUZZLE_NUMBER,
              puzzleDate: window.PUZZLE_DATE,
              isBackInTime: window.IS_BACK_IN_TIME,
              dayOffset: window.DAY_OFFSET,
            })"""
        )
        self.assertEqual(boot_state["puzzleNum"], yesterday_num)
        self.assertEqual(boot_state["puzzleDate"], yesterday_date)
        self.assertTrue(boot_state["isBackInTime"])
        self.assertEqual(boot_state["dayOffset"], 1)

        # Solve yesterday's puzzle via the live UI
        guess_input = page.locator("#guess-input")
        guess_input.focus()
        guess_input.fill(mystery_player)
        guess_input.press("Enter")

        page.wait_for_function(
            f"""() => {{
              const raw = localStorage.getItem('footy_v2_arcade_streak');
              if (!raw) return false;
              const s = JSON.parse(raw);
              return Array.isArray(s.repairedDates) && s.repairedDates.includes({json.dumps(yesterday_date)});
            }}""",
            timeout=5000,
        )

        arcade_streak = page.evaluate(
            "() => JSON.parse(localStorage.getItem('footy_v2_arcade_streak') || '{}')"
        )
        self.assertIn(
            yesterday_date,
            arcade_streak.get("repairedDates", []),
            f"Expected {yesterday_date} in repairedDates, got {arcade_streak}",
        )
        self.assertEqual(
            arcade_streak.get("lastPlayedDate"),
            yesterday_date,
            f"Expected lastPlayedDate to advance to {yesterday_date}, got {arcade_streak}",
        )
        self.assertEqual(
            arcade_streak.get("current"),
            4,
            f"Expected yesterday permalink completion to restore 4-day streak, got {arcade_streak}",
        )
        guard.assert_no_errors(f"yesterday permalink streak repair {route}")

    def test_pruned_archive_permalink_recovers_without_404_and_oldest_retained_disables_prev(self):
        """Pruned permalinks (< today - 90) fail fast with localized 90-day recovery without 404 fetches, and oldest retained disables Prev."""
        today_num = _get_embedded_puzzle_num("games/top_transfers.html")
        today_date = _get_puzzle_utc_date("top_transfers", today_num)
        min_archive_num = max(1, today_num - 90)
        self.assertGreater(
            min_archive_num,
            1,
            f"Expected top_transfers to have min_archive_num > 1 (today_num={today_num})",
        )

        # 1. Pruned permalinks in EN, ES, PT render localized 90-day recovery card with zero 404 puzzle fetches
        for lang, route, expected_heading, expected_days, expected_today_cta in (
            (
                "en",
                "/games/top_transfers_p1.html",
                "no longer in the archive",
                "90 days",
                "Play Today's Puzzle",
            ),
            (
                "es",
                "/es/games/top_transfers_p1.html",
                "ya no está en el archivo",
                "90 días",
                "Jugar el puzzle de hoy",
            ),
            (
                "pt",
                "/pt/games/top_transfers_p1.html",
                "não está mais no arquivo",
                "90 dias",
                "Jogar o desafio de hoje",
            ),
        ):
            with self.subTest(phase="pruned_recovery", lang=lang, route=route):
                page, guard = self._new_page(allowed_console_errors=["net::ERR_FAILED"])
                page.clock.install(time=f"{today_date}T12:00:00Z")
                puzzle_fetches: list[str] = []
                responses_404: list[str] = []

                def _abort_puzzle(req_route):
                    puzzle_fetches.append(urlsplit(req_route.request.url).path)
                    req_route.abort()

                page.route("**/games/puzzles/**", _abort_puzzle)
                page.on(
                    "response",
                    lambda resp: (
                        responses_404.append(urlsplit(resp.url).path)
                        if resp.status == 404 and "/games/puzzles/" in resp.url
                        else None
                    ),
                )

                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#fa-permalink-recovery", timeout=5000)

                self.assertEqual(
                    responses_404,
                    [],
                    f"{route}: expected zero 404 puzzle fetches, got {responses_404}",
                )
                self.assertLessEqual(
                    len(puzzle_fetches),
                    1,
                    f"{route}: footy-permalink.js must not issue a puzzle fetch for pruned permalink: {puzzle_fetches}",
                )
                prefetch_unconsumed = page.evaluate(
                    "() => window.__faRoutePrefetch === undefined || window.__faRoutePrefetch !== null"
                )
                self.assertTrue(
                    prefetch_unconsumed,
                    f"{route}: pruned permalink should fail fast without consuming __faRoutePrefetch",
                )

                recovery = page.locator("#fa-permalink-recovery")
                self.assertTrue(recovery.is_visible())
                recovery_text = recovery.inner_text()
                self.assertIn(expected_heading, recovery_text)
                self.assertIn(expected_days, recovery_text)
                self.assertIn(expected_today_cta, recovery_text)
                self.assertEqual(
                    page.locator("#fa-permalink-today").get_attribute("href"),
                    "top_transfers.html",
                )
                self.assertEqual(
                    page.locator("#fa-permalink-oldest").get_attribute("href"),
                    f"top_transfers_p{min_archive_num}.html",
                )
                guard.assert_no_errors(f"pruned permalink {route}")

        # 2. Oldest retained puzzle disables #nav-back-btn and clamps buildBackInTimeLinks
        oldest_route = f"/games/top_transfers_p{min_archive_num}.html"
        page, guard = self._new_page()
        page.clock.install(time=f"{today_date}T12:00:00Z")
        page.add_init_script(
            """
            localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
            localStorage.setItem('footy_rules_seen_top_transfers', '1');
            """
        )
        page.goto(f"http://127.0.0.1:{self.port}{oldest_route}", wait_until="domcontentloaded")
        page.wait_for_selector("#guess-input", timeout=5000)
        page.wait_for_function(
            f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{min_archive_num}')",
            timeout=5000,
        )

        back_btn = page.locator("#nav-back-btn")
        self.assertEqual(back_btn.get_attribute("aria-disabled"), "true")
        self.assertIsNone(back_btn.get_attribute("href"))
        self.assertEqual(back_btn.locator(".fa-nav-status-dot").count(), 0)

        front_btn = page.locator("#nav-front-btn")
        self.assertEqual(
            front_btn.get_attribute("href"),
            f"top_transfers_p{min_archive_num + 1}.html",
        )

        pill_nums = page.evaluate(
            f"() => window.FootyUI.buildBackInTimeLinks('top_transfers', 7, null, {min_archive_num}).filter((l) => !l.isToday).map((l) => l.puzzleNum)"
        )
        self.assertTrue(
            len(pill_nums) > 0, "Expected newer archive pills on oldest retained puzzle"
        )
        self.assertTrue(
            all(n >= min_archive_num for n in pill_nums),
            f"Archive pill strip must not emit any puzzle < {min_archive_num}, got {pill_nums}",
        )
        guard.assert_no_errors(f"oldest retained puzzle {oldest_route}")

    def test_archive_browser_modal_trilingual_mobile_interactions_and_navigation(self):
        """90-day Archive Browser modal works across EN/ES/PT at 390x844 with zero overflow, filtering, tabs, pagination, Escape focus restore, and permalink navigation."""
        today_num = _get_embedded_puzzle_num("games/top_transfers.html")
        self.assertGreater(today_num, 10, f"Expected top_transfers puzzleNum > 10, got {today_num}")
        today_date = _get_puzzle_utc_date("top_transfers", today_num)
        min_archive_num = max(1, today_num - 90)
        retained_total = max(0, today_num - min_archive_num)
        retained_pnum = self.retained_tt_num

        locale_cases = (
            (
                "en",
                "/games",
                "Top Transfers Archive",
                f"3 / {retained_total} PLAYED",
                "Jump to #",
            ),
            (
                "es",
                "/es/games",
                "Archivo de Top Fichajes",
                f"3 / {retained_total} JUGADOS",
                "Ir al #",
            ),
            (
                "pt",
                "/pt/games",
                "Arquivo de Top Transferências",
                f"3 / {retained_total} JOGADOS",
                "Ir para #",
            ),
        )

        for lang, prefix, expected_title, expected_counter, expected_jump_label in locale_cases:
            route = f"{prefix}/top_transfers.html"
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_page(viewport={"width": 390, "height": 844})
                page.clock.install(time=f"{today_date}T12:00:00Z")
                page.add_init_script(
                    """
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_top_transfers', '1');
                    """
                )

                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector('#puzzle-badge[aria-haspopup="dialog"]', timeout=5000)

                # Seed won, partial, and loss results in the 90-day archive window
                page.evaluate(
                    """(todayNum) => {
                        const s = new window.FootyUI.FootyStorage('top_transfers');
                        s.recordResult(todayNum - 1, true, 10, 10, true, 'win');
                        s.recordResult(todayNum - 2, false, 6, 10, true, 'partial');
                        s.recordResult(todayNum - 3, false, 0, 10, true, 'loss');
                    }""",
                    today_num,
                )

                # 1. Open modal via #puzzle-badge and verify dialog ARIA + localization + zero overflow
                page.locator("#puzzle-badge").click()
                dialog = page.locator("#fa-archive-dialog")
                dialog.wait_for(state="visible", timeout=5000)

                self.assertEqual(dialog.get_attribute("role"), "dialog")
                self.assertEqual(dialog.get_attribute("aria-modal"), "true")
                self.assertEqual(
                    (page.locator("#fa-ab-title").text_content() or "").strip(),
                    expected_title,
                )
                self.assertEqual(
                    (page.locator('[data-ab-counter="true"]').text_content() or "").strip(),
                    expected_counter,
                )
                self.assertEqual(
                    (page.locator(".fa-ab-jlabel").text_content() or "").strip(),
                    expected_jump_label,
                )

                overflow = page.evaluate(
                    """() => {
                        const doc = document.documentElement;
                        const dlg = document.getElementById('fa-archive-dialog');
                        return {
                            docOverflow: doc.scrollWidth - doc.clientWidth,
                            dlgOverflow: dlg ? dlg.scrollWidth - dlg.clientWidth : -1,
                        };
                    }"""
                )
                self.assertLessEqual(
                    overflow["docOverflow"],
                    0,
                    f"{route}: expected zero document horizontal overflow, got {overflow}",
                )
                self.assertLessEqual(
                    overflow["dlgOverflow"],
                    0,
                    f"{route}: expected zero #fa-archive-dialog horizontal overflow, got {overflow}",
                )

                # 2. Switch to List view and verify filter pills (Solved, Unplayed, All)
                list_btn = dialog.locator('button[data-ab-view="list"]')
                cal_btn = dialog.locator('button[data-ab-view="calendar"]')
                list_btn.click()
                self.assertEqual(list_btn.get_attribute("aria-pressed"), "true")
                self.assertEqual(cal_btn.get_attribute("aria-pressed"), "false")
                self.assertTrue(dialog.locator(".fa-ab-list").is_visible())

                solved_btn = dialog.locator('button[data-ab-filter="solved"]')
                unplayed_btn = dialog.locator('button[data-ab-filter="unplayed"]')
                all_btn = dialog.locator('button[data-ab-filter="all"]')

                solved_btn.click()
                self.assertEqual(solved_btn.get_attribute("aria-pressed"), "true")
                solved_rows = dialog.evaluate(
                    """(dlg) => Array.from(dlg.querySelectorAll('.fa-ab-list a[data-ab-pnum]')).map((el) => ({
                        pnum: Number(el.getAttribute('data-ab-pnum')),
                        status: el.getAttribute('data-ab-status'),
                    }))"""
                )
                self.assertEqual(
                    solved_rows,
                    [{"pnum": today_num - 1, "status": "won"}],
                    f"{route}: expected only the seeded won puzzle under Solved filter",
                )

                unplayed_btn.click()
                self.assertEqual(unplayed_btn.get_attribute("aria-pressed"), "true")
                unplayed_rows = dialog.evaluate(
                    """(dlg) => Array.from(dlg.querySelectorAll('.fa-ab-list a[data-ab-pnum]')).map((el) => ({
                        pnum: Number(el.getAttribute('data-ab-pnum')),
                        status: el.getAttribute('data-ab-status'),
                    }))"""
                )
                self.assertGreater(len(unplayed_rows), 0)
                self.assertTrue(
                    all(row["status"] in ("unplayed", "in_progress") for row in unplayed_rows),
                    f"{route}: expected only unplayed rows under Unplayed filter, got {unplayed_rows[:5]}",
                )
                unplayed_pnums = {row["pnum"] for row in unplayed_rows}
                for played_num in (today_num - 1, today_num - 2, today_num - 3):
                    self.assertNotIn(played_num, unplayed_pnums)

                all_btn.click()
                self.assertEqual(all_btn.get_attribute("aria-pressed"), "true")
                all_count = dialog.locator(".fa-ab-list a[data-ab-pnum]").count()
                self.assertEqual(
                    all_count,
                    retained_total + 1,
                    f"{route}: expected {retained_total + 1} rows under All filter, got {all_count}",
                )

                # 3. Switch back to Calendar view, paginate month, and dismiss with Escape
                cal_btn.click()
                self.assertEqual(cal_btn.get_attribute("aria-pressed"), "true")
                self.assertEqual(list_btn.get_attribute("aria-pressed"), "false")
                self.assertTrue(dialog.locator(".fa-ab-grid").is_visible())

                initial_month_label = dialog.locator(".fa-ab-mlabel").inner_text().strip()
                prev_month_btn = dialog.locator('button[data-ab-month="-1"]')
                next_month_btn = dialog.locator('button[data-ab-month="1"]')
                self.assertTrue(next_month_btn.is_disabled())
                self.assertFalse(prev_month_btn.is_disabled())

                prev_month_btn.click()
                updated_month_label = dialog.locator(".fa-ab-mlabel").inner_text().strip()
                self.assertNotEqual(
                    updated_month_label,
                    initial_month_label,
                    f"{route}: expected .fa-ab-mlabel to change after clicking previous month",
                )
                self.assertFalse(
                    dialog.locator('button[data-ab-month="1"]').is_disabled(),
                    f"{route}: expected next month button to be enabled after paginating back",
                )

                page.keyboard.press("Escape")
                page.wait_for_selector("#fa-archive-backdrop", state="detached", timeout=5000)
                self.assertEqual(page.locator("#fa-archive-backdrop").count(), 0)
                active_id = page.evaluate("() => document.activeElement?.id || ''")
                self.assertEqual(
                    active_id,
                    "puzzle-badge",
                    f"{route}: expected Escape dismissal to restore focus to #puzzle-badge",
                )

                # 4. Reopen modal and click an archived permalink link to navigate to _p{N}.html
                page.locator("#puzzle-badge").click()
                dialog.wait_for(state="visible", timeout=5000)
                dialog.locator('button[data-ab-view="list"]').click()

                target_link = dialog.locator(f'a[data-ab-pnum="{retained_pnum}"]')
                target_link.wait_for(state="visible", timeout=5000)
                with page.expect_navigation(wait_until="domcontentloaded", timeout=10000):
                    target_link.click()

                expected_dest = f"{prefix}/top_transfers_p{retained_pnum}.html"
                self.assertEqual(urlsplit(page.url).path, expected_dest)
                page.wait_for_selector("#guess-input", timeout=5000)
                page.wait_for_function(
                    f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{retained_pnum}')",
                    timeout=5000,
                )
                self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                self.assertTrue(page.locator("#guess-input").is_visible())
                guard.assert_no_errors(f"archive browser modal {lang} {route}")

    def test_archive_modal_chaining_and_post_game_bar_sync_en_es_pt(self):
        """Archive modal chaining skips played archive puzzles, syncs #fa-post-game-next-cta, and navigates cleanly across EN/ES/PT on mobile and desktop."""
        embedded_today_num = _get_embedded_puzzle_num("games/played_with.html")
        self.assertGreater(
            embedded_today_num,
            3,
            f"Expected played_with PUZZLE_NUMBER > 3, got {embedded_today_num}",
        )
        today_date = _get_puzzle_utc_date("played_with", embedded_today_num)

        locale_cases = (
            ("en", "/games", "PLAY NEXT ARCHIVE: PUZZLE #{num}"),
            ("es", "/es/games", "SIGUIENTE ARCHIVO: PUZZLE #{num}"),
            ("pt", "/pt/games", "PRÓXIMO ARQUIVO: DESAFIO #{num}"),
        )
        viewports = (
            ("mobile", {"width": 390, "height": 844}),
            ("desktop", {"width": 1280, "height": 800}),
        )

        for lang, prefix, expected_title_tpl in locale_cases:
            for vp_name, viewport in viewports:
                start_num = embedded_today_num - 1
                route = f"{prefix}/played_with_p{start_num}.html"
                with self.subTest(lang=lang, viewport=vp_name, route=route):
                    page, guard = self._new_page(viewport=viewport)
                    page.clock.install(time=f"{today_date}T12:00:00Z")
                    page.add_init_script(
                        "localStorage.setItem('footy_rules_seen_played_with', '1');"
                    )
                    responses: list[tuple[str, int]] = []
                    page.on(
                        "response",
                        lambda resp: responses.append((urlsplit(resp.url).path, resp.status)),
                    )

                    page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                    page.wait_for_selector("#clue-cards-section > div", timeout=5000)
                    page.wait_for_function(
                        f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{start_num}')",
                        timeout=5000,
                    )

                    seeded = self._seed_daily_sweep_and_archive(
                        page,
                        game_id="played_with",
                        played_archive_nums=(embedded_today_num - 2,),
                    )
                    self.assertEqual(seeded["allCompleted"], 1)
                    today_num = seeded["todayNum"]
                    expected_next = today_num - 3
                    self.assertNotEqual(expected_next, self.missing_pw_num)
                    expected_href = f"played_with_p{expected_next}.html"
                    expected_label = expected_title_tpl.format(num=expected_next)

                    page.evaluate(
                        """(curNum) => {
                            const modal = new window.FootyUI.FootyModal({});
                            window.__testArchiveModal = modal;
                            return modal.show({
                                gameId: 'played_with',
                                puzzleNum: curNum,
                                isBackInTime: true,
                                won: true,
                                outcome: 'win',
                                score: 5,
                                maxScore: 5,
                                lives: 4,
                                initialLives: 5,
                                streak: 3,
                                skipConfetti: true,
                            });
                        }""",
                        today_num - 1,
                    )

                    modal_cta = page.locator("#fa-modal-next-archive-cta")
                    modal_cta.wait_for(state="visible", timeout=5000)
                    self.assertEqual(modal_cta.get_attribute("href"), expected_href)
                    self.assertEqual(modal_cta.get_attribute("data-puzzle-num"), str(expected_next))
                    self.assertIn(expected_label, modal_cta.inner_text().upper())
                    self._assert_no_horizontal_overflow(
                        page, f"archive modal chaining {lang} {vp_name}"
                    )

                    # Hide modal and verify #fa-post-game-next-cta stays in sync
                    page.evaluate("() => window.__testArchiveModal.hide()")
                    page.locator("#result-modal").wait_for(state="hidden", timeout=5000)

                    post_cta = page.locator("#fa-post-game-next-cta")
                    post_cta.wait_for(state="visible", timeout=5000)
                    self.assertEqual(post_cta.get_attribute("href"), expected_href)
                    self.assertEqual(post_cta.get_attribute("data-puzzle-num"), str(expected_next))
                    self.assertEqual(
                        post_cta.locator(".fa-post-game-next-cta-title").inner_text().strip(),
                        expected_label,
                    )
                    self._assert_no_horizontal_overflow(
                        page, f"post-game bar archive sync {lang} {vp_name}"
                    )

                    responses.clear()
                    with page.expect_navigation(
                        wait_until="domcontentloaded", timeout=10000
                    ) as nav_info:
                        post_cta.click()

                    self.assertIsNotNone(nav_info.value)
                    self.assertEqual(nav_info.value.status, 200)
                    self.assertEqual(urlsplit(page.url).path, f"{prefix}/{expected_href}")
                    page.wait_for_selector("#clue-cards-section > div", timeout=5000)
                    page.wait_for_function(
                        f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{expected_next}')",
                        timeout=5000,
                    )
                    self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                    self.assertIn(
                        (f"/games/puzzles/played_with/p{expected_next}.json", 200),
                        responses,
                    )
                    guard.assert_no_errors(f"archive chaining {lang} {vp_name} {route}")

    def test_archive_floor_wrap_around_to_latest_archive(self):
        """Completing the oldest retained archive puzzle wraps #fa-modal-next-archive-cta and #fa-post-game-next-cta to todayNum - 1."""
        embedded_today_num = _get_embedded_puzzle_num("games/played_with.html")
        today_date = _get_puzzle_utc_date("played_with", embedded_today_num)

        page, guard = self._new_page(viewport={"width": 390, "height": 844})
        page.clock.install(time=f"{today_date}T12:00:00Z")
        page.add_init_script("localStorage.setItem('footy_rules_seen_played_with', '1');")

        # Boot daily page first to read todayNum and minArchiveNum dynamically from FootyUI
        page.goto(
            f"http://127.0.0.1:{self.port}/games/played_with.html",
            wait_until="domcontentloaded",
        )
        page.wait_for_selector("#clue-cards-section > div", timeout=5000)
        seeded = self._seed_daily_sweep_and_archive(page, game_id="played_with")
        self.assertEqual(seeded["allCompleted"], 1)
        today_num = seeded["todayNum"]
        min_archive_num = seeded["minArchiveNum"]
        self.assertLess(min_archive_num, today_num - 1)
        self.assertNotEqual(min_archive_num, self.missing_pw_num)

        floor_route = f"/games/played_with_p{min_archive_num}.html"
        page.goto(f"http://127.0.0.1:{self.port}{floor_route}", wait_until="domcontentloaded")
        page.wait_for_selector("#clue-cards-section > div", timeout=5000)
        page.wait_for_function(
            f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{min_archive_num}')",
            timeout=5000,
        )

        # Record floor puzzle as played so only newer archives remain unplayed
        page.evaluate(
            """(floorNum) => {
                const s = new window.FootyUI.FootyStorage('played_with');
                s.recordResult(floorNum, true, 5, 5, true, 'win', { solveTimeSec: 42 });
                const modal = new window.FootyUI.FootyModal({});
                window.__testFloorModal = modal;
                return modal.show({
                    gameId: 'played_with',
                    puzzleNum: floorNum,
                    isBackInTime: true,
                    won: true,
                    outcome: 'win',
                    score: 5,
                    maxScore: 5,
                    lives: 4,
                    initialLives: 5,
                    streak: 3,
                    skipConfetti: true,
                });
            }""",
            min_archive_num,
        )

        expected_wrap_num = today_num - 1
        expected_wrap_href = f"played_with_p{expected_wrap_num}.html"

        modal_cta = page.locator("#fa-modal-next-archive-cta")
        modal_cta.wait_for(state="visible", timeout=5000)
        self.assertEqual(modal_cta.get_attribute("href"), expected_wrap_href)
        self.assertEqual(modal_cta.get_attribute("data-puzzle-num"), str(expected_wrap_num))
        self.assertIn(f"PUZZLE #{expected_wrap_num}", modal_cta.inner_text().upper())
        self._assert_no_horizontal_overflow(page, "archive floor wrap-around modal")

        page.evaluate("() => window.__testFloorModal.hide()")
        page.locator("#result-modal").wait_for(state="hidden", timeout=5000)

        post_cta = page.locator("#fa-post-game-next-cta")
        post_cta.wait_for(state="visible", timeout=5000)
        self.assertEqual(post_cta.get_attribute("href"), expected_wrap_href)
        self.assertEqual(post_cta.get_attribute("data-puzzle-num"), str(expected_wrap_num))

        with page.expect_navigation(wait_until="domcontentloaded", timeout=10000) as nav_info:
            post_cta.click()

        self.assertIsNotNone(nav_info.value)
        self.assertEqual(nav_info.value.status, 200)
        self.assertEqual(urlsplit(page.url).path, f"/games/{expected_wrap_href}")
        page.wait_for_selector("#clue-cards-section > div", timeout=5000)
        page.wait_for_function(
            f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{expected_wrap_num}')",
            timeout=5000,
        )
        self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
        guard.assert_no_errors(f"archive floor wrap-around {floor_route}")

    def test_daily_sweep_modal_archive_cta_en_es_pt_mobile(self):
        """Daily Sweep modal renders #fa-modal-sweep-archive-cta beside #fa-modal-all-done-cta with localized labels, zero overflow, and HTTP 200 navigation across EN/ES/PT on mobile."""
        embedded_today_num = _get_embedded_puzzle_num("games/played_with.html")
        today_date = _get_puzzle_utc_date("played_with", embedded_today_num)

        locale_cases = (
            ("en", "/games/played_with.html", "/games", "Play Archive"),
            ("es", "/es/games/played_with.html", "/es/games", "Jugar Archivo"),
            ("pt", "/pt/games/played_with.html", "/pt/games", "Jogar Arquivo"),
        )

        for lang, route, prefix, expected_label in locale_cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_page(viewport={"width": 390, "height": 844})
                page.clock.install(time=f"{today_date}T12:00:00Z")
                page.add_init_script("localStorage.setItem('footy_rules_seen_played_with', '1');")
                responses: list[tuple[str, int]] = []
                page.on(
                    "response",
                    lambda resp: responses.append((urlsplit(resp.url).path, resp.status)),
                )

                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#clue-cards-section > div", timeout=5000)

                seeded = self._seed_daily_sweep_and_archive(page, game_id="played_with")
                self.assertEqual(seeded["allCompleted"], 1)
                today_num = seeded["todayNum"]
                expected_archive_num = today_num - 1
                expected_href = f"played_with_p{expected_archive_num}.html"

                page.evaluate(
                    """(pNum) => {
                        const modal = new window.FootyUI.FootyModal({});
                        return modal.show({
                            gameId: 'played_with',
                            puzzleNum: pNum,
                            isBackInTime: false,
                            won: true,
                            outcome: 'win',
                            score: 5,
                            maxScore: 5,
                            lives: 4,
                            initialLives: 5,
                            streak: 3,
                            skipConfetti: true,
                        });
                    }""",
                    today_num,
                )

                secondary_row = page.locator(".fa-modal-sweep-secondary-row")
                secondary_row.wait_for(state="visible", timeout=5000)
                archive_cta = secondary_row.locator("#fa-modal-sweep-archive-cta")
                all_done_cta = secondary_row.locator("#fa-modal-all-done-cta")
                self.assertTrue(archive_cta.is_visible())
                self.assertTrue(all_done_cta.is_visible())
                self.assertEqual((archive_cta.text_content() or "").strip(), expected_label)
                self.assertEqual(archive_cta.get_attribute("href"), expected_href)
                self.assertEqual(
                    archive_cta.get_attribute("data-puzzle-num"), str(expected_archive_num)
                )

                # Confirm archive CTA renders beside #fa-modal-all-done-cta on the same row
                row_layout = page.evaluate(
                    """() => {
                        const a = document.getElementById('fa-modal-sweep-archive-cta')?.getBoundingClientRect();
                        const b = document.getElementById('fa-modal-all-done-cta')?.getBoundingClientRect();
                        if (!a || !b) return null;
                        return {
                            aLeft: a.left,
                            aRight: a.right,
                            bLeft: b.left,
                            topDelta: Math.abs(a.top - b.top),
                        };
                    }"""
                )
                self.assertIsNotNone(row_layout)
                self.assertLessEqual(
                    row_layout["topDelta"],
                    4,
                    f"{route}: expected archive CTA beside all-done CTA, got {row_layout}",
                )
                self.assertLessEqual(
                    row_layout["aRight"],
                    row_layout["bLeft"] + 1,
                    f"{route}: expected archive CTA left of all-done CTA without overlap, got {row_layout}",
                )
                self._assert_no_horizontal_overflow(page, f"daily sweep archive CTA {lang} mobile")

                responses.clear()
                with page.expect_navigation(
                    wait_until="domcontentloaded", timeout=10000
                ) as nav_info:
                    archive_cta.click()

                self.assertIsNotNone(nav_info.value)
                self.assertEqual(nav_info.value.status, 200)
                self.assertEqual(urlsplit(page.url).path, f"{prefix}/{expected_href}")
                page.wait_for_selector("#clue-cards-section > div", timeout=5000)
                page.wait_for_function(
                    f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{expected_archive_num}')",
                    timeout=5000,
                )
                self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                self.assertIn(
                    (f"/games/puzzles/played_with/p{expected_archive_num}.json", 200),
                    responses,
                )
                guard.assert_no_errors(f"daily sweep archive CTA {lang} {route}")

    def test_streak_calendar_day_detail_and_archive_handoff_en_es_pt_mobile(self):
        """Streak Calendar day detail selection, toggle-off, and archive handoff pre-select the target UTC month across EN/ES/PT at 390x844."""
        today_num = _get_embedded_puzzle_num("games/top_transfers.html")
        today_date = _get_puzzle_utc_date("top_transfers", today_num)
        today_dt = date.fromisoformat(today_date)
        min_archive_num = max(1, today_num - 90)

        # Pick a recent date in today's UTC month and a date in the previous UTC month (within 90 days)
        if today_dt.day > 1:
            recent_dt = today_dt - timedelta(days=1)
            prev_month_dt = today_dt.replace(day=1) - timedelta(days=3)
        else:
            recent_dt = today_dt
            prev_month_dt = today_dt - timedelta(days=1)

        recent_date = recent_dt.isoformat()
        prev_month_date = prev_month_dt.isoformat()
        recent_pnum = today_num - (today_dt - recent_dt).days
        prev_month_pnum = today_num - (today_dt - prev_month_dt).days
        self.assertGreaterEqual(
            prev_month_pnum,
            min_archive_num,
            f"Expected prev_month_pnum ({prev_month_pnum}) >= min_archive_num ({min_archive_num})",
        )

        locale_months = {
            "en": (
                "January",
                "February",
                "March",
                "April",
                "May",
                "June",
                "July",
                "August",
                "September",
                "October",
                "November",
                "December",
            ),
            "es": (
                "Enero",
                "Febrero",
                "Marzo",
                "Abril",
                "Mayo",
                "Junio",
                "Julio",
                "Agosto",
                "Septiembre",
                "Octubre",
                "Noviembre",
                "Diciembre",
            ),
            "pt": (
                "Janeiro",
                "Fevereiro",
                "Março",
                "Abril",
                "Maio",
                "Junho",
                "Julho",
                "Agosto",
                "Setembro",
                "Outubro",
                "Novembro",
                "Dezembro",
            ),
        }

        locale_cases = (
            ("en", "/games/top_transfers.html"),
            ("es", "/es/games/top_transfers.html"),
            ("pt", "/pt/games/top_transfers.html"),
        )

        for lang, route in locale_cases:
            expected_prev_month_label = (
                f"{locale_months[lang][prev_month_dt.month - 1]} {prev_month_dt.year}"
            )
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_page(viewport={"width": 390, "height": 844})
                page.clock.install(time=f"{today_date}T12:00:00Z")
                page.add_init_script(
                    """
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_top_transfers', '1');
                    """
                )

                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector('#puzzle-badge[aria-haspopup="dialog"]', timeout=5000)
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && typeof window.FootyUI.openStatsModal === 'function' && typeof window.FootyUI.openArchiveBrowser === 'function')",
                    timeout=5000,
                )

                # Seed past-month and recent-day results in localStorage
                page.evaluate(
                    """({ recentDate, prevMonthDate, recentPnum, prevMonthPnum }) => {
                        localStorage.setItem(
                            'footy_v2_arcade_streak',
                            JSON.stringify({
                                version: 1,
                                current: 2,
                                best: 3,
                                lastPlayedDate: recentDate,
                                freezes: 0,
                                maxFreezes: 2,
                                lastEarnedAtStreak: 0,
                                frozenDates: [],
                                repairedDates: [],
                                playedDates: [prevMonthDate, recentDate],
                            })
                        );
                        localStorage.setItem(
                            'footy_v2_top_transfers',
                            JSON.stringify({
                                played: 2,
                                won: 2,
                                streak: 1,
                                bestStreak: 2,
                                lastPlayedDate: recentDate,
                                lastPuzzleNum: recentPnum,
                                history: {
                                    [prevMonthPnum]: {
                                        date: prevMonthDate,
                                        won: true,
                                        outcome: 'win',
                                        score: 10,
                                        maxScore: 10,
                                    },
                                    [recentPnum]: {
                                        date: recentDate,
                                        won: true,
                                        outcome: 'win',
                                        score: 10,
                                        maxScore: 10,
                                    },
                                },
                            })
                        );
                    }""",
                    {
                        "recentDate": recent_date,
                        "prevMonthDate": prev_month_date,
                        "recentPnum": recent_pnum,
                        "prevMonthPnum": prev_month_pnum,
                    },
                )

                # Open lobby stats modal and switch to the Calendar tab
                page.evaluate("() => window.FootyUI.openStatsModal('lobby')")
                stats_modal = page.locator("#stats-modal")
                stats_modal.wait_for(state="visible", timeout=5000)

                cal_tab = page.locator("#stats-tab-calendar")
                cal_tab.wait_for(state="visible", timeout=5000)
                cal_tab.click()
                self.assertEqual(cal_tab.get_attribute("aria-selected"), "true")
                page.locator("#stats-cal-grid").wait_for(state="visible", timeout=5000)

                # 1. Click a recent-day interactive cell and verify day detail + aria-pressed + zero overflow
                recent_cell = page.locator(f'button.fa-cal-cell[data-cal-date="{recent_date}"]')
                recent_cell.wait_for(state="visible", timeout=5000)
                self.assertEqual(recent_cell.get_attribute("aria-pressed"), "false")
                recent_cell.click()

                self.assertEqual(recent_cell.get_attribute("aria-pressed"), "true")
                detail = page.locator("#stats-cal-day-detail")
                detail.wait_for(state="visible", timeout=5000)
                self.assertNotIn("is-empty", detail.get_attribute("class") or "")
                self.assertEqual(
                    detail.locator(f'[data-cal-detail-date="{recent_date}"]').count(),
                    1,
                    f"{route}: expected day detail card for {recent_date}",
                )
                self.assertEqual(
                    detail.locator('[data-cal-entry-game="top_transfers"]').count(),
                    1,
                    f"{route}: expected top_transfers activity chip for {recent_date}",
                )

                stats_overflow = page.evaluate(
                    """() => {
                        const doc = document.documentElement;
                        const card = document.querySelector('#stats-modal .fa-stats-card');
                        const det = document.getElementById('stats-cal-day-detail');
                        return {
                            docOverflow: doc.scrollWidth - doc.clientWidth,
                            cardOverflow: card ? card.scrollWidth - card.clientWidth : -1,
                            detailOverflow: det ? det.scrollWidth - det.clientWidth : -1,
                        };
                    }"""
                )
                self.assertLessEqual(
                    stats_overflow["docOverflow"],
                    0,
                    f"{route}: expected zero document overflow in calendar day detail, got {stats_overflow}",
                )
                self.assertLessEqual(
                    stats_overflow["cardOverflow"],
                    0,
                    f"{route}: expected zero stats card overflow in calendar day detail, got {stats_overflow}",
                )
                self.assertLessEqual(
                    stats_overflow["detailOverflow"],
                    0,
                    f"{route}: expected zero day detail overflow, got {stats_overflow}",
                )

                # 2. Clicking the selected cell a second time toggles it off and clears #stats-cal-day-detail
                recent_cell.click()
                self.assertEqual(recent_cell.get_attribute("aria-pressed"), "false")
                self.assertIn("is-empty", detail.get_attribute("class") or "")
                self.assertEqual(
                    (detail.inner_html() or "").strip(),
                    "",
                    f"{route}: expected second click to clear #stats-cal-day-detail",
                )

                # 3. Navigate to previous UTC month, select past-month date, and hand off to Archive Browser
                page.locator("#stats-cal-prev").click()
                month_title = page.locator("#stats-cal-month-title")
                self.assertEqual(
                    month_title.get_attribute("data-cal-year"),
                    str(prev_month_dt.year),
                )
                self.assertEqual(
                    month_title.get_attribute("data-cal-month"),
                    str(prev_month_dt.month - 1),
                )

                prev_cell = page.locator(f'button.fa-cal-cell[data-cal-date="{prev_month_date}"]')
                prev_cell.wait_for(state="visible", timeout=5000)
                prev_cell.click()
                self.assertEqual(prev_cell.get_attribute("aria-pressed"), "true")
                detail.wait_for(state="visible", timeout=5000)

                handoff_btn = detail.locator("#stats-cal-browse-archive-btn")
                handoff_btn.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    handoff_btn.get_attribute("data-cal-archive-date"),
                    prev_month_date,
                )
                handoff_btn.click()

                # Stats modal closes and Archive Browser opens on the target previous UTC month with target date selected
                stats_modal.wait_for(state="hidden", timeout=5000)
                dialog = page.locator("#fa-archive-dialog")
                dialog.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    dialog.locator(".fa-ab-mlabel").inner_text().strip(),
                    expected_prev_month_label,
                    f"{route}: expected Archive Browser to open on {expected_prev_month_label}",
                )

                selected_cell = dialog.locator('a[data-ab-selected="true"]')
                self.assertEqual(
                    selected_cell.count(),
                    1,
                    f"{route}: expected exactly one highlighted a[data-ab-selected='true'] cell",
                )
                self.assertTrue(selected_cell.is_visible())
                self.assertIn("fa-ab-cell--selected", selected_cell.get_attribute("class") or "")
                self.assertEqual(
                    selected_cell.locator(".fa-ab-day").inner_text().strip(),
                    str(prev_month_dt.day),
                    f"{route}: expected selected archive cell day to match {prev_month_dt.day}",
                )

                archive_overflow = page.evaluate(
                    """() => {
                        const doc = document.documentElement;
                        const dlg = document.getElementById('fa-archive-dialog');
                        return {
                            docOverflow: doc.scrollWidth - doc.clientWidth,
                            dlgOverflow: dlg ? dlg.scrollWidth - dlg.clientWidth : -1,
                        };
                    }"""
                )
                self.assertLessEqual(
                    archive_overflow["docOverflow"],
                    0,
                    f"{route}: expected zero document overflow after archive handoff, got {archive_overflow}",
                )
                self.assertLessEqual(
                    archive_overflow["dlgOverflow"],
                    0,
                    f"{route}: expected zero #fa-archive-dialog overflow after archive handoff, got {archive_overflow}",
                )
                guard.assert_no_errors(
                    f"streak calendar day detail & archive handoff {lang} {route}"
                )

    def test_archive_browser_random_unplayed_and_replay_en_es_pt_mobile(self):
        """Archive Browser Random Unplayed and Random Replay shuffle buttons display localized copy and navigate deterministically across EN/ES/PT at 390x844."""
        today_num = _get_embedded_puzzle_num("games/top_transfers.html")
        today_date = _get_puzzle_utc_date("top_transfers", today_num)
        min_archive_num = max(1, today_num - 90)
        self.assertGreater(
            today_num - min_archive_num,
            3,
            f"Expected at least 4 retained archive puzzles (today_num={today_num}, min_archive_num={min_archive_num})",
        )
        expected_unplayed_num = min_archive_num + 1
        expected_replay_num = min_archive_num

        locale_cases = (
            ("en", "/games", "Random Unplayed", "Random Replay"),
            ("es", "/es/games", "Aleatorio sin jugar", "Repetir al azar"),
            ("pt", "/pt/games", "Aleatório não jogado", "Repetir aleatório"),
        )

        for lang, prefix, expected_unplayed_label, expected_replay_label in locale_cases:
            route = f"{prefix}/top_transfers.html"
            with self.subTest(lang=lang, route=route):
                page, guard = self._new_page(viewport={"width": 390, "height": 844})
                page.clock.install(time=f"{today_date}T12:00:00Z")
                page.add_init_script(
                    """
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_rules_seen_top_transfers', '1');
                    """
                )

                page.goto(f"http://127.0.0.1:{self.port}{route}", wait_until="domcontentloaded")
                page.wait_for_selector('#puzzle-badge[aria-haspopup="dialog"]', timeout=5000)

                # 1. Partial progress: seed min_archive_num and today_num - 1 as won so min_archive_num + 1 is first unplayed
                page.evaluate(
                    """({ minArchiveNum, todayNum }) => {
                        const s = new window.FootyUI.FootyStorage('top_transfers');
                        s.recordResult(minArchiveNum, true, 10, 10, true, 'win');
                        s.recordResult(todayNum - 1, true, 10, 10, true, 'win');
                    }""",
                    {"minArchiveNum": min_archive_num, "todayNum": today_num},
                )

                page.locator("#puzzle-badge").click()
                dialog = page.locator("#fa-archive-dialog")
                dialog.wait_for(state="visible", timeout=5000)

                random_btn = dialog.locator('[data-ab-random="true"]')
                random_btn.wait_for(state="visible", timeout=5000)
                self.assertEqual(random_btn.get_attribute("data-ab-random-mode"), "unplayed")
                self.assertEqual(
                    (
                        random_btn.locator('[data-ab-random-label="true"]').text_content() or ""
                    ).strip(),
                    expected_unplayed_label,
                )

                overflow = page.evaluate(
                    """() => {
                        const doc = document.documentElement;
                        const dlg = document.getElementById('fa-archive-dialog');
                        return {
                            docOverflow: doc.scrollWidth - doc.clientWidth,
                            dlgOverflow: dlg ? dlg.scrollWidth - dlg.clientWidth : -1,
                        };
                    }"""
                )
                self.assertLessEqual(
                    overflow["docOverflow"],
                    0,
                    f"{route}: expected zero document overflow with Random Unplayed button, got {overflow}",
                )
                self.assertLessEqual(
                    overflow["dlgOverflow"],
                    0,
                    f"{route}: expected zero #fa-archive-dialog overflow with Random Unplayed button, got {overflow}",
                )

                # Stub Math.random to 0 so candidates[0] (min_archive_num + 1) is picked deterministically
                page.evaluate("() => { Math.random = () => 0; }")
                with page.expect_navigation(wait_until="domcontentloaded", timeout=10000):
                    random_btn.click()

                expected_unplayed_path = f"{prefix}/top_transfers_p{expected_unplayed_num}.html"
                self.assertEqual(urlsplit(page.url).path, expected_unplayed_path)
                page.wait_for_selector("#guess-input", timeout=5000)
                page.wait_for_function(
                    f"() => (document.getElementById('puzzle-badge')?.textContent || '').includes('#{expected_unplayed_num}')",
                    timeout=5000,
                )
                self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                self.assertTrue(page.locator("#guess-input").is_visible())

                # 2. All retained puzzles + today completed -> Random Replay mode navigates deterministically to min_archive_num
                page.evaluate(
                    """({ minArchiveNum, todayNum }) => {
                        const s = new window.FootyUI.FootyStorage('top_transfers');
                        for (let n = minArchiveNum; n <= todayNum; n++) {
                            s.recordResult(n, true, 10, 10, n < todayNum, 'win');
                        }
                    }""",
                    {"minArchiveNum": min_archive_num, "todayNum": today_num},
                )

                page.locator("#puzzle-badge").click()
                dialog.wait_for(state="visible", timeout=5000)

                random_btn = dialog.locator('[data-ab-random="true"]')
                random_btn.wait_for(state="visible", timeout=5000)
                self.assertEqual(random_btn.get_attribute("data-ab-random-mode"), "replay")
                self.assertEqual(
                    (
                        random_btn.locator('[data-ab-random-label="true"]').text_content() or ""
                    ).strip(),
                    expected_replay_label,
                )

                page.evaluate("() => { Math.random = () => 0; }")
                with page.expect_navigation(wait_until="domcontentloaded", timeout=10000):
                    random_btn.click()

                expected_replay_path = f"{prefix}/top_transfers_p{expected_replay_num}.html"
                self.assertEqual(urlsplit(page.url).path, expected_replay_path)
                page.wait_for_function(
                    f"() => window.PUZZLE_NUMBER === {expected_replay_num} && (document.getElementById('puzzle-badge')?.textContent || '').includes('#{expected_replay_num}')",
                    timeout=5000,
                )
                self.assertEqual(page.locator("#fa-permalink-recovery").count(), 0)
                guard.assert_no_errors(f"archive browser random shuffle {lang} {route}")


if __name__ == "__main__":
    unittest.main()

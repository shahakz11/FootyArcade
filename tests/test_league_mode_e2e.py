"""Playwright E2E tests for League Mode across all 12 modes in English and Spanish."""

from __future__ import annotations

import functools
import json
import os
import threading
import unittest
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

REPO_ROOT = Path(__file__).resolve().parent.parent

LEAGUE_SLUG = "premier-league"

ALL_12_MODES = (
    "anyone_but",
    "club_connect",
    "linem_up",
    "more_or_less",
    "passport_fc",
    "played_with",
    "player_chain",
    "teammates",
    "this_and_that",
    "top_scorers",
    "top_transfers",
    "transfer_destination",
)


PROGRESSION_CASES: tuple[tuple[str, str, str], ...] = (
    ("premier-league", "played_with", "en"),
    ("la-liga", "club_connect", "es"),
    ("champions-league", "top_transfers", "en"),
    ("world-cup", "more_or_less", "es"),
)


def _resolve_league_hub_path(slug: str, locale: str) -> str:
    if locale == "es":
        es_slug = "mundial" if slug == "world-cup" else slug
        return f"/es/ligas/{es_slug}/"
    return f"/leagues/{slug}/"


def _load_league_puzzle(slug: str, mode: str, index: int = 0) -> dict:
    chunk_path = REPO_ROOT / "games" / "league-packs" / slug / mode / "c0.json"
    chunk = json.loads(chunk_path.read_text(encoding="utf-8"))
    return chunk["puzzles"][index]["data"]


def _dismiss_htp_if_visible(page) -> None:
    close_htp = page.locator("#close-how-to-play-btn2")
    if close_htp.is_visible():
        close_htp.click()
        page.wait_for_selector("#how-to-play-modal", state="hidden", timeout=3000)


def _submit_league_guess(page, answer: str) -> None:
    guess_input = page.locator("#guess-input")
    guess_input.wait_for(state="visible", timeout=5000)
    guess_input.fill(answer)
    page.locator("#submit-btn").click()
    page.wait_for_function(
        """() => {
            const modal = document.getElementById('result-modal');
            if (modal && !modal.classList.contains('hidden') && modal.offsetParent !== null) {
                return true;
            }
            const input = document.getElementById('guess-input');
            return !input || input.value.trim() === '';
        }""",
        timeout=5000,
    )


def _solve_league_puzzle(page, mode: str, puzzle_data: dict) -> None:
    if mode == "played_with":
        mystery_player = puzzle_data["mystery_player"]
        assert mystery_player, "played_with puzzle must have a mystery_player"
        _submit_league_guess(page, mystery_player)
    elif mode == "club_connect":
        club_name = puzzle_data["club"]
        assert club_name, "club_connect puzzle must have a club"
        _submit_league_guess(page, club_name)
    elif mode == "top_transfers":
        transfers = puzzle_data.get("transfers") or []
        assert transfers, "top_transfers puzzle must have transfers"
        seen: set[str] = set()
        for entry in transfers:
            if page.locator("#result-modal").is_visible():
                break
            player_name = str(entry["player_name"]).strip()
            norm = player_name.lower()
            if norm in seen:
                continue
            seen.add(norm)
            _submit_league_guess(page, player_name)
    elif mode == "more_or_less":
        chain = puzzle_data.get("chain") or []
        total_rounds = int(puzzle_data.get("total_rounds") or max(0, len(chain) - 1))
        assert len(chain) >= total_rounds + 1 and total_rounds > 0, (
            "more_or_less puzzle must have a valid chain"
        )
        for round_idx in range(total_rounds):
            anchor_val = chain[round_idx]["stat_value"]
            challenger_val = chain[round_idx + 1]["stat_value"]
            btn_selector = "#btn-more" if challenger_val > anchor_val else "#btn-less"
            page.locator(btn_selector).wait_for(state="visible", timeout=5000)
            page.locator(btn_selector).click()
            if round_idx + 1 < total_rounds:
                expected_next_round = round_idx + 2
                page.wait_for_function(
                    r"""(targetRound) => {
                        const el = document.getElementById('round-counter-label');
                        const txt = el ? el.textContent.trim() : '';
                        const m = txt.match(/(\d+)\s*\//);
                        return Boolean(m && parseInt(m[1], 10) >= targetRound);
                    }""",
                    arg=expected_next_round,
                    timeout=5000,
                )
    else:
        raise ValueError(f"Unsupported league solver mode: {mode}")


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def _block_external_requests(context) -> None:
    def _handle(route):
        url = route.request.url
        if url.startswith(("http://127.0.0.1:", "http://localhost:", "data:", "blob:")):
            route.continue_()
        else:
            route.abort()

    context.route("**/*", _handle)


@unittest.skipUnless(
    sync_playwright is not None, "Playwright is required for League Mode E2E tests"
)
class TestLeagueModeE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        handler = functools.partial(_QuietHandler, directory=str(REPO_ROOT))
        cls.httpd = HTTPServer(("127.0.0.1", 0), handler)
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.server_thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.server_thread.start()

        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "browser", None) is not None:
            cls.browser.close()
        if getattr(cls, "playwright", None) is not None:
            cls.playwright.stop()
        if getattr(cls, "httpd", None) is not None:
            cls.httpd.shutdown()
            cls.httpd.server_close()

    def test_all_12_modes_boot_cleanly_en_and_es(self):
        """All 12 modes must boot cleanly in EN and ES under ?league=premier-league."""
        context = self.browser.new_context(viewport={"width": 1280, "height": 800})
        _block_external_requests(context)
        try:
            page = context.new_page()
            for locale, prefix in (("en", "/games"), ("es", "/es/games")):
                for mode in ALL_12_MODES:
                    route = f"{prefix}/{mode}.html?league={LEAGUE_SLUG}"
                    page_errors: list[str] = []

                    def _on_error(exc, errors=page_errors):
                        errors.append(str(exc))

                    page.on("pageerror", _on_error)
                    try:
                        page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                        page.wait_for_selector(
                            "#fa-league-mode-bar", state="visible", timeout=10000
                        )
                        page.wait_for_function(
                            "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                            timeout=10000,
                        )
                        active = page.evaluate(
                            """() => {
                                const a = window.FootyLeagueMode && window.FootyLeagueMode.active;
                                return a ? { slug: a.slug, gameId: a.gameId, total: a.total, index: a.index } : null;
                            }"""
                        )
                        error_banner_count = page.locator("#fa-league-error-banner").count()
                    finally:
                        page.remove_listener("pageerror", _on_error)

                    with self.subTest(locale=locale, mode=mode):
                        self.assertEqual(
                            page_errors,
                            [],
                            f"Unexpected pageerror on {route}: {page_errors}",
                        )
                        self.assertIsNotNone(
                            active,
                            f"window.FootyLeagueMode.active was null on {route}",
                        )
                        self.assertEqual(active["slug"], LEAGUE_SLUG)
                        self.assertEqual(active["gameId"], mode)
                        self.assertGreaterEqual(active["total"], 1)
                        self.assertEqual(
                            error_banner_count,
                            0,
                            f"#fa-league-error-banner unexpectedly rendered on {route}",
                        )
        finally:
            context.close()

    def _assert_league_progression_flow(self, *, slug: str, mode: str, locale: str) -> None:
        puzzle_data = _load_league_puzzle(slug, mode, index=0)
        game_prefix = "/es/games" if locale == "es" else "/games"
        route = f"{game_prefix}/{mode}.html?league={slug}"
        hub_path = _resolve_league_hub_path(slug, locale)
        league_storage_key = f"footy_v2_{mode}_league_{slug}"
        daily_storage_key = f"footy_v2_{mode}"

        context = self.browser.new_context(
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
            service_workers="block",
        )
        _block_external_requests(context)
        try:
            page = context.new_page()
            page_errors: list[str] = []
            page.on("pageerror", lambda exc: page_errors.append(str(exc)))

            page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
            page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
            page.wait_for_function(
                "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                timeout=10000,
            )
            _dismiss_htp_if_visible(page)

            counter_text = page.locator("#fa-lm-counter").inner_text().strip()
            self.assertTrue(
                counter_text.startswith("1 / "),
                f"[{slug}/{mode}/{locale}] Expected initial league counter '1 / N', got '{counter_text}'",
            )
            self.assertEqual(page.locator("#fa-league-error-banner").count(), 0)

            # Solve puzzle 1 deterministically from c0.json
            _solve_league_puzzle(page, mode, puzzle_data)

            page.wait_for_selector("#result-modal", state="visible", timeout=5000)
            next_cta = page.locator("#fa-modal-next-league-cta")
            next_cta.wait_for(state="visible", timeout=5000)

            # Verify localStorage isolation: league key populated with won=true, daily key untouched
            storage_snapshot = page.evaluate(
                """([leagueKey, dailyKey]) => ({
                    league: localStorage.getItem(leagueKey),
                    daily: localStorage.getItem(dailyKey),
                })""",
                [league_storage_key, daily_storage_key],
            )
            self.assertIsNotNone(
                storage_snapshot["league"],
                f"League Mode completion must be saved under {league_storage_key}",
            )
            self.assertIsNone(
                storage_snapshot["daily"],
                f"League Mode completion must NOT pollute daily key {daily_storage_key}",
            )
            league_data = json.loads(storage_snapshot["league"])
            self.assertIn("1", league_data.get("history", {}))
            self.assertTrue(
                league_data["history"]["1"].get("won"),
                f"[{slug}/{mode}/{locale}] Expected history['1'].won to be True",
            )

            # Verify post-reload restoration of completed League Mode state
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
            page.wait_for_function(
                "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                timeout=10000,
            )
            if mode == "more_or_less":
                inline_modal_btn = page.locator("#inline-modal-btn")
                inline_modal_btn.wait_for(state="visible", timeout=5000)
                inline_modal_btn.click()
            page.wait_for_selector("#result-modal", state="visible", timeout=5000)
            next_cta = page.locator("#fa-modal-next-league-cta")
            next_cta.wait_for(state="visible", timeout=5000)
            reloaded_counter = page.locator("#fa-lm-counter").inner_text().strip()
            self.assertTrue(
                reloaded_counter.startswith("1 / "),
                f"[{slug}/{mode}/{locale}] Expected reloaded counter '1 / N', got '{reloaded_counter}'",
            )
            storage_after_reload = page.evaluate(
                """([leagueKey, dailyKey]) => ({
                    league: localStorage.getItem(leagueKey),
                    daily: localStorage.getItem(dailyKey),
                })""",
                [league_storage_key, daily_storage_key],
            )
            self.assertIsNotNone(storage_after_reload["league"])
            self.assertIsNone(storage_after_reload["daily"])
            self.assertTrue(
                json.loads(storage_after_reload["league"])["history"]["1"].get("won"),
                f"[{slug}/{mode}/{locale}] Reload lost won=True in {league_storage_key}",
            )

            # Advance to puzzle 2 via #fa-modal-next-league-cta
            next_cta.click()
            page.wait_for_url(
                f"**{game_prefix}/{mode}.html?league={slug}&p=2*",
                timeout=10000,
            )
            page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
            page.wait_for_function(
                "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 1",
                timeout=10000,
            )
            counter_p2 = page.locator("#fa-lm-counter").inner_text().strip()
            self.assertTrue(
                counter_p2.startswith("2 / "),
                f"[{slug}/{mode}/{locale}] Expected puzzle 2 counter '2 / N', got '{counter_p2}'",
            )
            self.assertEqual(page.locator("#fa-league-error-banner").count(), 0)

            # Navigate to localized competition hub and verify progress hydration
            page.goto(f"{self.base_url}{hub_path}", wait_until="domcontentloaded")
            page.wait_for_selector("#fa-league-hub-progress", state="visible", timeout=10000)
            mode_card = page.locator(f'a[data-league-slug="{slug}"][data-game-id="{mode}"]')
            self.assertEqual(
                mode_card.get_attribute("data-solved-count"),
                "1",
                f"[{slug}/{mode}/{locale}] Expected data-solved-count='1' on {hub_path}",
            )
            self.assertIn(
                "p=2",
                mode_card.get_attribute("href") or "",
                f"[{slug}/{mode}/{locale}] Expected next-puzzle href with p=2 on {hub_path}",
            )
            hub_progress_text = page.locator("#fa-league-hub-progress").inner_text()
            self.assertIn(
                "1 /",
                hub_progress_text,
                f"[{slug}/{mode}/{locale}] Expected '1 /' in #fa-league-hub-progress on {hub_path}",
            )

            self.assertEqual(
                page_errors,
                [],
                f"[{slug}/{mode}/{locale}] Unexpected pageerrors during progression: {page_errors}",
            )
        finally:
            context.close()

    def test_multi_pack_engine_progression_reload_isolation_and_hub_hydration_en_and_es(self):
        """Progression, storage isolation, reload restoration, and EN/ES hub hydration hold across packs and engines."""
        for slug, mode, locale in PROGRESSION_CASES:
            with self.subTest(slug=slug, mode=mode, locale=locale):
                self._assert_league_progression_flow(slug=slug, mode=mode, locale=locale)

    def test_league_mode_bar_prev_next_navigation_and_bounds_en_and_es(self):
        """#fa-lm-next and #fa-lm-prev update URL (p=2 -> p=1), counter, and disabled boundary state."""
        nav_cases = (
            (
                "en",
                "/games/played_with.html?league=premier-league",
                "premier-league",
                "played_with",
            ),
            ("es", "/es/games/club_connect.html?league=la-liga", "la-liga", "club_connect"),
        )
        for locale, route, slug, mode in nav_cases:
            with self.subTest(locale=locale, slug=slug, mode=mode):
                context = self.browser.new_context(
                    viewport={"width": 1280, "height": 800},
                    service_workers="block",
                )
                _block_external_requests(context)
                try:
                    page = context.new_page()
                    page_errors: list[str] = []
                    page.on("pageerror", lambda exc: page_errors.append(str(exc)))

                    page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                    page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                    page.wait_for_function(
                        "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 0",
                        timeout=10000,
                    )
                    _dismiss_htp_if_visible(page)

                    # Puzzle 1 boundary: #fa-lm-prev is disabled, #fa-lm-next is enabled
                    prev_btn = page.locator("#fa-lm-prev")
                    next_btn = page.locator("#fa-lm-next")
                    self.assertEqual(
                        prev_btn.get_attribute("aria-disabled"),
                        "true",
                        f"[{locale}/{slug}/{mode}] #fa-lm-prev must be aria-disabled='true' on puzzle 1",
                    )
                    self.assertIsNone(
                        next_btn.get_attribute("aria-disabled"),
                        f"[{locale}/{slug}/{mode}] #fa-lm-next must be enabled on puzzle 1",
                    )
                    self.assertTrue(
                        page.locator("#fa-lm-counter").inner_text().strip().startswith("1 / ")
                    )

                    # Click #fa-lm-next -> p=2, counter '2 / N', #fa-lm-prev enabled
                    next_btn.click()
                    page.wait_for_url(f"**/{mode}.html?league={slug}&p=2*", timeout=10000)
                    page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                    page.wait_for_function(
                        "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 1",
                        timeout=10000,
                    )
                    self.assertTrue(
                        page.locator("#fa-lm-counter").inner_text().strip().startswith("2 / "),
                        f"[{locale}/{slug}/{mode}] Expected counter '2 / N' after clicking #fa-lm-next",
                    )
                    self.assertIsNone(
                        page.locator("#fa-lm-prev").get_attribute("aria-disabled"),
                        f"[{locale}/{slug}/{mode}] #fa-lm-prev must be enabled on puzzle 2",
                    )

                    # Click #fa-lm-prev -> p=1, counter '1 / N', #fa-lm-prev disabled again
                    page.locator("#fa-lm-prev").click()
                    page.wait_for_url(f"**/{mode}.html?league={slug}&p=1*", timeout=10000)
                    page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                    page.wait_for_function(
                        "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 0",
                        timeout=10000,
                    )
                    self.assertTrue(
                        page.locator("#fa-lm-counter").inner_text().strip().startswith("1 / "),
                        f"[{locale}/{slug}/{mode}] Expected counter '1 / N' after clicking #fa-lm-prev",
                    )
                    self.assertEqual(
                        page.locator("#fa-lm-prev").get_attribute("aria-disabled"),
                        "true",
                        f"[{locale}/{slug}/{mode}] #fa-lm-prev must return to aria-disabled='true' on puzzle 1",
                    )
                    self.assertEqual(page_errors, [])
                finally:
                    context.close()

    def test_http_503_pack_fetch_shows_error_banner_without_orphaned_bar(self):
        """Simulated HTTP 503 pack-fetch failure renders #fa-league-error-banner with no #fa-league-mode-bar."""
        context = self.browser.new_context(viewport={"width": 1280, "height": 800})
        _block_external_requests(context)
        try:
            page = context.new_page()
            page_errors: list[str] = []
            page.on("pageerror", lambda exc: page_errors.append(str(exc)))

            page.route(
                f"**/games/league-packs/{LEAGUE_SLUG}/played_with/index.json*",
                lambda route: route.fulfill(status=503, content_type="application/json", body="{}"),
            )
            page.goto(
                f"{self.base_url}/games/played_with.html?league={LEAGUE_SLUG}",
                wait_until="domcontentloaded",
            )
            page.wait_for_selector("#fa-league-error-banner", state="visible", timeout=10000)

            self.assertEqual(
                page.locator("#fa-league-mode-bar").count(),
                0,
                "HTTP 503 pack-fetch failure must not leave an orphaned #fa-league-mode-bar",
            )
            active = page.evaluate(
                "() => (window.FootyLeagueMode ? window.FootyLeagueMode.active : null)"
            )
            self.assertIsNone(active)
            self.assertEqual(page_errors, [])
        finally:
            context.close()

    def test_mobile_league_mode_bar_compact_two_rows_en_and_es(self):
        """On 390x844 mobile, #fa-league-mode-bar stays compact (<95px, single action row) with #guess-input above the fold."""
        context = self.browser.new_context(viewport={"width": 390, "height": 844})
        _block_external_requests(context)
        try:
            page = context.new_page()
            for locale, route in (
                ("en", f"/games/top_transfers.html?league={LEAGUE_SLUG}"),
                ("es", f"/es/games/top_transfers.html?league={LEAGUE_SLUG}"),
            ):
                page_errors: list[str] = []

                def _on_error(exc, errors=page_errors):
                    errors.append(str(exc))

                page.on("pageerror", _on_error)
                try:
                    page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                    page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
                    page.wait_for_function(
                        "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                        timeout=10000,
                    )
                    close_htp = page.locator("#close-how-to-play-btn2")
                    if close_htp.is_visible():
                        close_htp.click()
                        page.wait_for_selector("#how-to-play-modal", state="hidden", timeout=3000)

                    metrics = page.evaluate(
                        """() => {
                            const rect = (sel) => {
                                const el = document.querySelector(sel);
                                if (!el) return null;
                                const r = el.getBoundingClientRect();
                                return {
                                    top: r.top,
                                    bottom: r.bottom,
                                    left: r.left,
                                    right: r.right,
                                    width: r.width,
                                    height: r.height,
                                };
                            };
                            return {
                                bar: rect('#fa-league-mode-bar'),
                                prev: rect('#fa-lm-prev'),
                                next: rect('#fa-lm-next'),
                                hub: rect('#fa-lm-hub'),
                                daily: rect('#fa-lm-daily'),
                                guessInput: rect('#guess-input'),
                                scrollWidth: document.documentElement.scrollWidth,
                                clientWidth: document.documentElement.clientWidth,
                            };
                        }"""
                    )
                finally:
                    page.remove_listener("pageerror", _on_error)

                with self.subTest(locale=locale, route=route):
                    self.assertEqual(
                        page_errors, [], f"Unexpected pageerror on {route}: {page_errors}"
                    )
                    self.assertIsNotNone(metrics["bar"], f"#fa-league-mode-bar missing on {route}")
                    self.assertLess(
                        metrics["bar"]["height"],
                        95,
                        f"#fa-league-mode-bar too tall on {locale} 390x844: {metrics['bar']['height']:.1f}px",
                    )

                    controls = [
                        ("prev", metrics["prev"]),
                        ("next", metrics["next"]),
                        ("hub", metrics["hub"]),
                        ("daily", metrics["daily"]),
                    ]
                    for name, box in controls:
                        self.assertIsNotNone(box, f"Control {name} missing on {route}")
                        self.assertGreaterEqual(
                            box["height"],
                            36,
                            f"Control {name} height < 36px on {locale}: {box['height']:.1f}px",
                        )
                    tops = [box["top"] for _, box in controls]
                    self.assertLessEqual(
                        max(tops) - min(tops),
                        2.0,
                        f"League mode controls wrapped onto multiple rows on {locale}: tops={tops}",
                    )
                    self.assertLessEqual(
                        metrics["scrollWidth"],
                        metrics["clientWidth"],
                        f"Horizontal overflow on {locale} 390x844: scrollWidth={metrics['scrollWidth']} > clientWidth={metrics['clientWidth']}",
                    )
                    self.assertIsNotNone(metrics["guessInput"], f"#guess-input missing on {route}")
                    self.assertLessEqual(
                        metrics["guessInput"]["bottom"],
                        844,
                        f"#guess-input pushed below 844px fold on {locale}: bottom={metrics['guessInput']['bottom']:.1f}px",
                    )
        finally:
            context.close()


if __name__ == "__main__":
    os.environ.setdefault("PYTHONUNBUFFERED", "1")
    unittest.main()

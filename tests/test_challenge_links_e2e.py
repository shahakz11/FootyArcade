"""Playwright E2E tests for stateless friend challenge links (#c= and ?c=).

Verifies real-browser hydration, layout anchoring (#fa-lives-bar and <main>
fallback), EN/ES localization, XSS sanitization in both #fa-challenge-banner
and #fa-modal-h2h, dismiss persistence via sessionStorage across reloads,
silent fallback for malformed/truncated/oversized payloads, and end-game
#fa-modal-h2h win/tie/loss verdicts with #fa-challenge-back-btn.
"""

from __future__ import annotations

import base64
import functools
import json
import threading
import unittest
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit

from tests._playwright_e2e_helpers import PageErrorGuard, install_external_route_blocker

REPO_ROOT = Path(__file__).resolve().parent.parent

LOCAL_HOSTS = {"127.0.0.1", "localhost"}


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def _encode_raw_challenge_payload(payload: dict) -> str:
    """Encode a raw challenge JSON dict to unpadded base64url (matches challenge.js)."""
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


class TestChallengeLinksE2E(unittest.TestCase):
    """Real-browser Playwright E2E coverage for friend challenge flows."""

    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as exc:
            raise unittest.SkipTest("playwright not installed") from exc

        handler = functools.partial(_QuietHandler, directory=str(REPO_ROOT))
        cls.server = HTTPServer(("127.0.0.1", 0), handler)
        cls.port = cls.server.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.server_thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.server_thread.start()

        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(headless=True, args=["--no-sandbox"])

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "browser", None) is not None:
            cls.browser.close()
        if getattr(cls, "playwright", None) is not None:
            cls.playwright.stop()
        if getattr(cls, "server", None) is not None:
            cls.server.shutdown()
            cls.server.server_close()

    def _new_isolated_page(self, viewport: dict[str, int] | None = None):
        """Create an offline-isolated browser context and page with pageerror tracking."""
        ctx = self.browser.new_context(
            viewport=viewport or {"width": 1280, "height": 800},
            service_workers="block",
        )

        # Isolate browser context from all third-party network hosts.
        blocked_external_urls: list[str] = []

        def _route_handler(route):
            hostname = (urlsplit(route.request.url).hostname or "").lower()
            if hostname in LOCAL_HOSTS or route.request.url.startswith(("data:", "blob:")):
                route.continue_()
            else:
                blocked_external_urls.append(route.request.url)
                route.abort()

        ctx.route("**/*", _route_handler)

        # Suppress cookie banner & auto-opened How-To-Play modals across tested games.
        ctx.add_init_script(
            """
            localStorage.setItem('playmaker_cookie_consent', 'denied');
            localStorage.setItem(
              'fa_cookie_consent_v1',
              JSON.stringify({ essential: true, analytics: false, timestamp: Date.now() })
            );
            for (const gid of ['played_with', 'top_transfers', 'more_or_less', 'club_connect', 'teammates']) {
              localStorage.setItem(`footy_v2_${gid}_htp_seen`, '1');
            }
            """
        )

        page = ctx.new_page()
        page_errors: list[str] = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        self.addCleanup(ctx.close)
        return page, page_errors, blocked_external_urls

    def _new_guarded_page(self, viewport: dict[str, int] | None = None):
        """Create an offline-isolated page monitored by PageErrorGuard."""
        ctx = self.browser.new_context(
            viewport=viewport or {"width": 1280, "height": 800},
            service_workers="block",
        )
        ctx.add_init_script(
            """
            localStorage.setItem('playmaker_cookie_consent', 'denied');
            localStorage.setItem(
              'fa_cookie_consent_v1',
              JSON.stringify({ essential: true, analytics: false, timestamp: Date.now() })
            );
            for (const gid of ['played_with', 'top_transfers', 'more_or_less', 'club_connect', 'teammates']) {
              localStorage.setItem(`footy_v2_${gid}_htp_seen`, '1');
            }
            """
        )
        page = ctx.new_page()
        guard = PageErrorGuard(page)
        install_external_route_blocker(page, guard.blocked_external_requests)
        self.addCleanup(ctx.close)
        return page, guard

    def _assert_no_page_errors(self, page_errors: list[str], context_label: str):
        self.assertEqual(
            page_errors,
            [],
            f"Unexpected pageerror(s) during {context_label}: {page_errors}",
        )

    def _wait_for_challenge_module(self, page):
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI._challengeApi)",
            timeout=5000,
        )

    def _show_result_modal(
        self,
        page,
        *,
        score: int,
        max_score: int,
        lives: int,
        won: bool,
        outcome: str,
        solve_time_sec: int | None = None,
    ):
        """Open the real FootyModal with the active game's metadata to trigger #fa-modal-h2h."""
        page.evaluate(
            """
            ({ score, maxScore, lives, won, outcome, solveTimeSec }) => {
              const meta = window.FootyUI.getActiveGameMetadata();
              const modal = new window.FootyUI.FootyModal({});
              const opts = {
                gameId: meta.gameId,
                puzzleNum: meta.puzzleNum,
                won,
                outcome,
                score,
                maxScore,
                lives,
                initialLives: 5,
                streak: won ? 1 : 0,
                skipConfetti: true,
              };
              if (solveTimeSec != null) {
                opts.solveTimeSec = solveTimeSec;
              }
              modal.show(opts);
            }
            """,
            {
                "score": score,
                "maxScore": max_score,
                "lives": lives,
                "won": won,
                "outcome": outcome,
                "solveTimeSec": solve_time_sec,
            },
        )
        page.wait_for_selector("#fa-modal-h2h", state="visible", timeout=5000)

    def test_hash_and_query_hydration_en_and_es(self):
        """Verify #c= and ?c= hydration, ARIA semantics, localization, and layout anchors."""
        cases = [
            # (route, param_style, lang, anchor_kind, payload)
            (
                "/games/played_with.html",
                "hash",
                "en",
                "lives_bar",
                {"v": 1, "s": 4, "m": 5, "l": 3, "o": "w", "n": "Alex"},
            ),
            (
                "/games/top_transfers.html",
                "query",
                "en",
                "lives_bar",
                {"v": 1, "s": 8, "m": 10, "l": 2, "o": "p", "n": "Sam"},
            ),
            (
                "/games/more_or_less.html",
                "hash",
                "en",
                "main_fallback",
                {"v": 1, "s": 7, "m": 10, "l": 4, "o": "p", "n": "Jordan"},
            ),
            (
                "/es/games/played_with.html",
                "query",
                "es",
                "lives_bar",
                {"v": 1, "s": 5, "m": 5, "l": 4, "o": "w", "n": "Marta"},
            ),
            (
                "/es/games/more_or_less.html",
                "hash",
                "es",
                "main_fallback",
                {"v": 1, "s": 9, "m": 10, "l": 3, "o": "p", "n": "Álvaro"},
            ),
        ]

        for route, param_style, lang, anchor_kind, payload in cases:
            encoded = _encode_raw_challenge_payload(payload)
            sep = "#c=" if param_style == "hash" else "?c="
            url = f"{self.base_url}{route}{sep}{encoded}"

            with self.subTest(route=route, param_style=param_style, lang=lang):
                page, page_errors, _ = self._new_isolated_page()
                page.goto(url, wait_until="domcontentloaded")

                banner = page.locator("#fa-challenge-banner")
                banner.wait_for(state="visible", timeout=5000)

                self.assertEqual(banner.get_attribute("role"), "region")
                expected_aria = "Reto de un amigo" if lang == "es" else "Friend challenge"
                self.assertEqual(banner.get_attribute("aria-label"), expected_aria)

                dismiss_btn = page.locator("#fa-challenge-dismiss-btn")
                self.assertTrue(dismiss_btn.is_visible())
                expected_dismiss_aria = "Ocultar reto" if lang == "es" else "Dismiss challenge"
                self.assertEqual(dismiss_btn.get_attribute("aria-label"), expected_dismiss_aria)

                banner_text = banner.inner_text()
                expected_stats = f"{payload['s']}/{payload['m']} ({payload['l']}"
                self.assertIn(payload["n"], banner_text)
                self.assertIn(expected_stats, banner_text)
                if lang == "es":
                    self.assertIn("te retó", banner_text)
                    self.assertIn("Supera", banner_text)
                else:
                    self.assertIn("challenged you", banner_text)
                    self.assertIn("Beat", banner_text)

                # Verify layout anchor placement (#fa-lives-bar vs <main> fallback).
                placement = page.evaluate(
                    """
                    () => {
                      const bannerEl = document.getElementById('fa-challenge-banner');
                      const livesBar = document.getElementById('fa-lives-bar');
                      const mainEl = document.querySelector('main');
                      return {
                        hasLivesBar: Boolean(livesBar),
                        beforeLivesBar: Boolean(livesBar && bannerEl && bannerEl.nextElementSibling === livesBar),
                        insideMain: Boolean(mainEl && bannerEl && bannerEl.parentElement === mainEl),
                      };
                    }
                    """
                )
                if anchor_kind == "lives_bar":
                    self.assertTrue(placement["hasLivesBar"])
                    self.assertTrue(placement["beforeLivesBar"])
                else:
                    self.assertFalse(placement["hasLivesBar"])
                    self.assertTrue(placement["insideMain"])

                self._assert_no_page_errors(page_errors, f"{route} ({param_style})")

    def test_xss_sanitization_in_banner_and_h2h_modal(self):
        """Verify <script> and HTML tags in challenger name are stripped in banner and H2H modal."""
        crafted_name = (
            '<script>window.__faXss=1</script><img src=x onerror="window.__faXss=2"><b>Leo</b>'
        )
        encoded = _encode_raw_challenge_payload(
            {"v": 1, "s": 6, "m": 10, "l": 3, "o": "p", "n": crafted_name}
        )

        page, page_errors, _ = self._new_isolated_page()
        page.goto(
            f"{self.base_url}/games/top_transfers.html#c={encoded}", wait_until="domcontentloaded"
        )

        banner = page.locator("#fa-challenge-banner")
        banner.wait_for(state="visible", timeout=5000)

        banner_check = page.evaluate(
            """
            () => {
              const bannerEl = document.getElementById('fa-challenge-banner');
              return {
                xssGlobal: window.__faXss ?? null,
                scriptCount: bannerEl.querySelectorAll('script').length,
                imgCount: bannerEl.querySelectorAll('img').length,
                boldCount: bannerEl.querySelectorAll('b').length,
                text: bannerEl.textContent,
              };
            }
            """
        )
        self.assertIsNone(banner_check["xssGlobal"])
        self.assertEqual(banner_check["scriptCount"], 0)
        self.assertEqual(banner_check["imgCount"], 0)
        self.assertEqual(banner_check["boldCount"], 0)
        self.assertIn("Leo", banner_check["text"])
        self.assertNotIn("<script", banner_check["text"].lower())
        self.assertNotIn("<img", banner_check["text"].lower())
        self.assertNotIn("onerror", banner_check["text"].lower())

        # Trigger end-game modal and verify #fa-modal-h2h also renders only sanitized plain text.
        self._show_result_modal(page, score=8, max_score=10, lives=4, won=True, outcome="win")

        h2h_check = page.evaluate(
            """
            () => {
              const h2hEl = document.getElementById('fa-modal-h2h');
              return {
                xssGlobal: window.__faXss ?? null,
                scriptCount: h2hEl.querySelectorAll('script').length,
                imgCount: h2hEl.querySelectorAll('img').length,
                boldCount: h2hEl.querySelectorAll('b').length,
                text: h2hEl.textContent,
              };
            }
            """
        )
        self.assertIsNone(h2h_check["xssGlobal"])
        self.assertEqual(h2h_check["scriptCount"], 0)
        self.assertEqual(h2h_check["imgCount"], 0)
        self.assertEqual(h2h_check["boldCount"], 0)
        self.assertIn("Leo", h2h_check["text"])
        self.assertNotIn("<script", h2h_check["text"].lower())
        self.assertNotIn("<img", h2h_check["text"].lower())

        self._assert_no_page_errors(page_errors, "XSS sanitization")

    def test_dismiss_persists_across_reload_via_session_storage(self):
        """Verify clicking #fa-challenge-dismiss-btn removes banner and persists across reload."""
        encoded = _encode_raw_challenge_payload(
            {"v": 1, "s": 4, "m": 5, "l": 2, "o": "w", "n": "Diego"}
        )

        page, page_errors, _ = self._new_isolated_page()
        page.goto(
            f"{self.base_url}/games/played_with.html#c={encoded}", wait_until="domcontentloaded"
        )

        banner = page.locator("#fa-challenge-banner")
        banner.wait_for(state="visible", timeout=5000)

        page.locator("#fa-challenge-dismiss-btn").click()
        page.wait_for_function(
            "() => !document.getElementById('fa-challenge-banner')", timeout=3000
        )

        stored_before_reload = page.evaluate(
            """
            () => {
              const entries = [];
              for (let i = 0; i < sessionStorage.length; i++) {
                const k = sessionStorage.key(i);
                if (k && k.startsWith('fa_challenge_')) {
                  entries.push({ key: k, value: JSON.parse(sessionStorage.getItem(k)) });
                }
              }
              return entries;
            }
            """
        )
        self.assertEqual(len(stored_before_reload), 1)
        self.assertTrue(stored_before_reload[0]["value"]["dismissed"])

        # Reload with the same #c= challenge URL and confirm banner stays hidden.
        page.reload(wait_until="domcontentloaded")
        self._wait_for_challenge_module(page)
        page.wait_for_timeout(150)

        self.assertEqual(page.locator("#fa-challenge-banner").count(), 0)
        active_after_reload = page.evaluate("() => window.FootyUI.getActiveChallenge()")
        self.assertIsNotNone(active_after_reload)
        self.assertTrue(active_after_reload["dismissed"])

        self._assert_no_page_errors(page_errors, "dismiss persistence")

    def test_malformed_truncated_and_oversized_params_show_dismissible_notice(self):
        """Verify malformed, truncated, and oversized #c= and ?c= payloads show a dismissible notice banner and stay solo."""
        valid_encoded = _encode_raw_challenge_payload(
            {"v": 1, "s": 5, "m": 10, "l": 3, "o": "p", "n": "Clara"}
        )
        bad_params = [
            ("malformed_chars", "not-valid-base64!!!"),
            ("truncated", valid_encoded[:10]),
            ("invalid_schema", _encode_raw_challenge_payload({"v": 99, "s": -1, "m": 0, "l": 99})),
            ("oversized", "A" * 240),
        ]

        for label, bad_val in bad_params:
            for param_style in ("hash", "query"):
                sep = "#c=" if param_style == "hash" else "?c="
                url = f"{self.base_url}/games/more_or_less.html{sep}{bad_val}"

                with self.subTest(case=label, param_style=param_style):
                    page, page_errors, _ = self._new_isolated_page()
                    page.goto(url, wait_until="domcontentloaded")
                    self._wait_for_challenge_module(page)

                    banner = page.locator("#fa-challenge-banner")
                    banner.wait_for(state="visible", timeout=5000)
                    self.assertEqual(banner.get_attribute("role"), "status")
                    self.assertEqual(banner.get_attribute("aria-live"), "polite")
                    self.assertIn(
                        "fa-challenge-banner--invalid", banner.get_attribute("class") or ""
                    )
                    banner_text = banner.inner_text()
                    self.assertIn("invalid or expired", banner_text.lower())
                    self.assertNotIn(bad_val[:12], banner_text)

                    page.locator("#fa-challenge-dismiss-btn").click()
                    page.wait_for_function(
                        "() => !document.getElementById('fa-challenge-banner')", timeout=3000
                    )

                    state = page.evaluate(
                        """
                        async () => {
                          const active = await window.FootyUI.getActiveChallenge();
                          const keys = [];
                          for (let i = 0; i < sessionStorage.length; i++) {
                            const k = sessionStorage.key(i);
                            if (k && k.startsWith('fa_challenge_')) keys.push(k);
                          }
                          return { active, keys };
                        }
                        """
                    )
                    self.assertIsNone(state["active"])
                    self.assertEqual(state["keys"], [])
                    self._assert_no_page_errors(page_errors, f"malformed {label} ({param_style})")

        # Also verify Spanish localized invalid-link notice banner.
        page, page_errors, _ = self._new_isolated_page()
        page.goto(
            f"{self.base_url}/es/games/top_transfers.html?c=invalid-link!!!",
            wait_until="domcontentloaded",
        )
        banner = page.locator("#fa-challenge-banner")
        banner.wait_for(state="visible", timeout=5000)
        self.assertEqual(banner.get_attribute("role"), "status")
        self.assertEqual(banner.get_attribute("aria-live"), "polite")
        self.assertIn("no es válido", banner.inner_text().lower())
        self._assert_no_page_errors(page_errors, "malformed ES notice")

    def test_club_connect_and_teammates_metadata_h2h_en_and_es(self):
        """Verify lower-is-better clue/missed display on club_connect and no-hearts display on teammates in EN & ES."""
        # 1. Club Connect (EN & ES): challenger lost (5/5, 0 lives) vs player win (2/5 clues)
        cc_loss_encoded = _encode_raw_challenge_payload(
            {"v": 1, "s": 5, "m": 5, "l": 0, "o": "l", "n": "Alex"}
        )
        for route, lang, expected_clues, expected_missed in [
            ("/games/club_connect.html", "en", "2/5 clues", "Missed"),
            ("/es/games/club_connect.html", "es", "2/5 pistas", "Fallado"),
        ]:
            with self.subTest(mode="club_connect", lang=lang):
                page, page_errors, _ = self._new_isolated_page()
                page.goto(
                    f"{self.base_url}{route}#c={cc_loss_encoded}",
                    wait_until="domcontentloaded",
                )
                banner = page.locator("#fa-challenge-banner")
                banner.wait_for(state="visible", timeout=5000)
                banner_text = banner.inner_text()
                self.assertIn(expected_missed, banner_text)
                self.assertNotIn("5/5", banner_text)

                self._show_result_modal(
                    page, score=2, max_score=5, lives=2, won=True, outcome="win"
                )
                h2h = page.locator("#fa-modal-h2h")
                self.assertEqual(h2h.get_attribute("data-verdict"), "win")
                h2h_text = h2h.inner_text()
                self.assertIn(expected_clues, h2h_text)
                self.assertIn(expected_missed, h2h_text)
                self.assertNotIn("5/5", h2h_text)
                self._assert_no_page_errors(page_errors, f"club_connect {lang}")

        # 2. Teammates (EN & ES): initialLives === 0 must hide heart icons everywhere
        tm_encoded = _encode_raw_challenge_payload(
            {"v": 1, "s": 8, "m": 10, "l": 0, "o": "p", "n": "Sam"}
        )
        for route, lang in [
            ("/games/teammates.html", "en"),
            ("/es/games/teammates.html", "es"),
        ]:
            with self.subTest(mode="teammates", lang=lang):
                page, page_errors, _ = self._new_isolated_page()
                page.goto(
                    f"{self.base_url}{route}#c={tm_encoded}",
                    wait_until="domcontentloaded",
                )
                banner = page.locator("#fa-challenge-banner")
                banner.wait_for(state="visible", timeout=5000)
                banner_text = banner.inner_text()
                self.assertIn("8/10", banner_text)
                self.assertNotIn("❤️", banner_text)

                self._show_result_modal(
                    page, score=9, max_score=10, lives=0, won=False, outcome="partial"
                )
                h2h = page.locator("#fa-modal-h2h")
                self.assertEqual(h2h.get_attribute("data-verdict"), "win")
                h2h_text = h2h.inner_text()
                self.assertIn("9/10", h2h_text)
                self.assertIn("8/10", h2h_text)
                self.assertNotIn("❤️", h2h_text)
                self._assert_no_page_errors(page_errors, f"teammates {lang}")

    def test_h2h_verdicts_win_tie_loss_across_engines_and_locales(self):
        """Verify win, tie, and loss #fa-modal-h2h verdicts and #fa-challenge-back-btn."""
        scenarios = [
            # #fa-lives-bar layout: played_with (EN) - win, tie, loss
            {
                "route": "/games/played_with.html",
                "lang": "en",
                "challenger": {"v": 1, "s": 3, "m": 5, "l": 2, "o": "p", "n": "Alex"},
                "verdicts": [
                    ("win", 5, 5, 4, True, "win", "YOU BEAT ALEX!"),
                    ("tie", 3, 5, 2, False, "partial", "IT'S A TIE!"),
                    ("loss", 2, 5, 0, False, "loss", "ALEX WINS!"),
                ],
            },
            # #fa-lives-bar layout: top_transfers (ES) - win, tie, loss
            {
                "route": "/es/games/top_transfers.html",
                "lang": "es",
                "challenger": {"v": 1, "s": 7, "m": 10, "l": 3, "o": "p", "n": "Sofía"},
                "verdicts": [
                    ("win", 9, 10, 4, True, "win", "¡SUPERASTE A SOFÍA!"),
                    ("tie", 7, 10, 3, False, "partial", "¡EMPATE!"),
                    ("loss", 5, 10, 0, False, "loss", "¡GANA SOFÍA!"),
                ],
            },
            # <main> fallback layout: more_or_less (EN) - win (by lives tiebreak), tie, loss
            {
                "route": "/games/more_or_less.html",
                "lang": "en",
                "challenger": {"v": 1, "s": 8, "m": 10, "l": 2, "o": "p", "n": "Jamie"},
                "verdicts": [
                    ("win", 8, 10, 4, False, "partial", "YOU BEAT JAMIE!"),
                    ("tie", 8, 10, 2, False, "partial", "IT'S A TIE!"),
                    ("loss", 6, 10, 0, False, "loss", "JAMIE WINS!"),
                ],
            },
            # <main> fallback layout: more_or_less (ES) - win, tie, loss
            {
                "route": "/es/games/more_or_less.html",
                "lang": "es",
                "challenger": {"v": 1, "s": 6, "m": 10, "l": 2, "o": "p", "n": "Mateo"},
                "verdicts": [
                    ("win", 10, 10, 5, True, "win", "¡SUPERASTE A MATEO!"),
                    ("tie", 6, 10, 2, False, "partial", "¡EMPATE!"),
                    ("loss", 4, 10, 0, False, "loss", "¡GANA MATEO!"),
                ],
            },
        ]

        for scenario in scenarios:
            route = scenario["route"]
            lang = scenario["lang"]
            challenger = scenario["challenger"]
            encoded = _encode_raw_challenge_payload(challenger)
            expected_back_label = "Retar de Vuelta" if lang == "es" else "Challenge Back"

            for expected_verdict, score, max_score, lives, won, outcome, expected_copy in scenario[
                "verdicts"
            ]:
                with self.subTest(route=route, verdict=expected_verdict):
                    page, page_errors, _ = self._new_isolated_page()
                    page.goto(f"{self.base_url}{route}#c={encoded}", wait_until="domcontentloaded")
                    page.locator("#fa-challenge-banner").wait_for(state="visible", timeout=5000)

                    self._show_result_modal(
                        page,
                        score=score,
                        max_score=max_score,
                        lives=lives,
                        won=won,
                        outcome=outcome,
                    )

                    h2h = page.locator("#fa-modal-h2h")
                    self.assertTrue(h2h.is_visible())
                    self.assertEqual(h2h.get_attribute("data-verdict"), expected_verdict)
                    self.assertEqual(h2h.get_attribute("role"), "region")

                    verdict_text = h2h.locator(".fa-h2h-verdict").inner_text().strip().upper()
                    self.assertEqual(verdict_text, expected_copy)

                    h2h_text = h2h.inner_text()
                    self.assertIn(f"{score}/{max_score}", h2h_text)
                    self.assertIn(f"{challenger['s']}/{challenger['m']}", h2h_text)

                    back_btn = page.locator("#fa-challenge-back-btn")
                    self.assertTrue(back_btn.is_visible())
                    self.assertEqual((back_btn.text_content() or "").strip(), expected_back_label)

                    self._assert_no_page_errors(page_errors, f"{route} H2H {expected_verdict}")

    def test_h2h_solve_time_tiebreaker_en_and_es(self):
        """Equal score and lives resolve via solveTimeSec displaying WON ON TIME (EN) and GANADO POR TIEMPO (ES)."""
        cases = (
            {
                "lang": "en",
                "route": "/games/played_with.html",
                "challenger": {"v": 1, "s": 5, "m": 5, "l": 3, "o": "w", "n": "Alex", "t": 95},
                "player_time_sec": 42,
                "expected_player_time": "0:42",
                "expected_challenger_time": "1:35",
                "expected_tie_phrase": "WON ON TIME",
            },
            {
                "lang": "es",
                "route": "/es/games/top_transfers.html",
                "challenger": {"v": 1, "s": 10, "m": 10, "l": 3, "o": "w", "n": "Sofía", "t": 125},
                "player_time_sec": 61,
                "expected_player_time": "1:01",
                "expected_challenger_time": "2:05",
                "expected_tie_phrase": "GANADO POR TIEMPO",
            },
        )
        for cfg in cases:
            with self.subTest(lang=cfg["lang"], route=cfg["route"]):
                challenger = cfg["challenger"]
                encoded = _encode_raw_challenge_payload(challenger)
                page, guard = self._new_guarded_page()
                page.goto(
                    f"{self.base_url}{cfg['route']}#c={encoded}",
                    wait_until="networkidle",
                )
                page.locator("#fa-challenge-banner").wait_for(state="visible", timeout=5000)

                self._show_result_modal(
                    page,
                    score=challenger["s"],
                    max_score=challenger["m"],
                    lives=challenger["l"],
                    won=True,
                    outcome="win",
                    solve_time_sec=cfg["player_time_sec"],
                )

                h2h = page.locator("#fa-modal-h2h")
                self.assertTrue(h2h.is_visible())
                self.assertEqual(h2h.get_attribute("data-verdict"), "win")

                verdict_text = h2h.locator(".fa-h2h-verdict").inner_text().strip().upper()
                self.assertIn(cfg["expected_tie_phrase"], verdict_text)

                h2h_text = h2h.inner_text()
                self.assertIn(cfg["expected_player_time"], h2h_text)
                self.assertIn(cfg["expected_challenger_time"], h2h_text)

                guard.assert_no_errors(f"solveTimeSec tie-breaker {cfg['route']}")


if __name__ == "__main__":
    unittest.main()

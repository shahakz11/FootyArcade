"""Playwright E2E tests for stateless friend challenge links (#c= and ?c=).

Verifies real-browser hydration, layout anchoring (#fa-lives-bar and <main>
fallback), EN/ES localization, XSS sanitization in both #fa-challenge-banner
and #fa-modal-h2h, dismiss persistence via sessionStorage across reloads,
silent fallback for malformed/truncated/oversized payloads, and end-game
#fa-modal-h2h win/tie/loss verdicts with #fa-challenge-back-btn.
"""

from __future__ import annotations

import base64
import json
import unittest

from tests._playwright_e2e_helpers import (
    PlaywrightE2ETestCase,
    trigger_and_verify_scorecard_png_download,
)

_INIT_SUPPRESS_MODALS_SCRIPT = """
localStorage.setItem('playmaker_cookie_consent', 'denied');
localStorage.setItem(
  'fa_cookie_consent_v1',
  JSON.stringify({ essential: true, analytics: false, timestamp: Date.now() })
);
for (const gid of ['played_with', 'top_transfers', 'more_or_less', 'club_connect', 'teammates', 'footy_grid', 'career_flight']) {
  localStorage.setItem(`footy_v2_${gid}_htp_seen`, '1');
}
"""


def _encode_raw_challenge_payload(payload: dict) -> str:
    """Encode a raw challenge JSON dict to unpadded base64url (matches challenge.js)."""
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


class TestChallengeLinksE2E(PlaywrightE2ETestCase):
    """Real-browser Playwright E2E coverage for friend challenge flows."""

    def _new_guarded_page(
        self,
        viewport: dict[str, int] | None = None,
        *,
        accept_downloads: bool = False,
        extra_init_script: str = "",
    ):
        """Create an offline-isolated page monitored by PageErrorGuard."""
        page, guard = self.open_isolated_page(
            viewport=viewport or {"width": 1280, "height": 800},
            accept_downloads=accept_downloads,
        )
        script = _INIT_SUPPRESS_MODALS_SCRIPT
        if extra_init_script:
            script = f"{script}\n{extra_init_script}"
        page.context.add_init_script(script)
        return page, guard

    def _read_active_metadata(
        self, route: str, *, expected_league_slug: str = ""
    ) -> dict[str, int | str]:
        """Load *route* and return its live {gameId, puzzleNum, leagueSlug} metadata."""
        page, guard = self._new_guarded_page()
        page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
        page.wait_for_function(
            """
            (expectedSlug) => {
              if (!window.FootyUI || typeof window.FootyUI.getActiveGameMetadata !== 'function') {
                return false;
              }
              const meta = window.FootyUI.getActiveGameMetadata();
              if (!meta.gameId || !(Number(meta.puzzleNum) >= 1)) return false;
              if (expectedSlug && meta.leagueSlug !== expectedSlug) return false;
              return true;
            }
            """,
            arg=expected_league_slug,
            timeout=10000,
        )
        meta = page.evaluate("() => window.FootyUI.getActiveGameMetadata()")
        guard.assert_no_errors(f"read metadata {route}")
        return {
            "gameId": str(meta["gameId"]),
            "puzzleNum": int(meta["puzzleNum"]),
            "leagueSlug": str(meta.get("leagueSlug") or ""),
        }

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
        wait_for_h2h: bool = True,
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
        if wait_for_h2h:
            page.wait_for_selector("#fa-modal-h2h", state="visible", timeout=5000)
        else:
            page.wait_for_selector("#result-modal", state="visible", timeout=5000)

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
                page, guard = self._new_guarded_page()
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

                guard.assert_no_errors(f"{route} ({param_style})")

    def test_footy_grid_and_career_flight_challenge_hydration_and_h2h_en_es_pt(self):
        """Verify #c= and ?c= hydration, anchor placement, localized ARIA, dismissal, and H2H verdicts for footy_grid and career_flight across EN/ES/PT."""
        locale_copy = {
            "en": {
                "banner_aria": "Friend challenge",
                "dismiss_aria": "Dismiss challenge",
                "challenged": "challenged you",
                "beat": "Beat",
                "back_btn": "Challenge Back",
                "win": "YOU BEAT {name}!",
                "tie": "IT'S A TIE!",
                "loss": "{name} WINS!",
            },
            "es": {
                "banner_aria": "Reto de un amigo",
                "dismiss_aria": "Ocultar reto",
                "challenged": "te retó",
                "beat": "Supera",
                "back_btn": "Retar de Vuelta",
                "win": "¡SUPERASTE A {name}!",
                "tie": "¡EMPATE!",
                "loss": "¡GANA {name}!",
            },
            "pt": {
                "banner_aria": "Desafio de amigo",
                "dismiss_aria": "Dispensar desafio",
                "challenged": "desafiou você",
                "beat": "Supere",
                "back_btn": "Desafiar de Volta",
                "win": "VOCÊ VENCEU {name}!",
                "tie": "EMPATE!",
                "loss": "{name} VENCEU!",
            },
        }
        cases = (
            (
                "/games/footy_grid.html",
                "hash",
                "en",
                {"v": 1, "s": 7, "m": 9, "l": 2, "o": "p", "n": "Alex"},
                (
                    ("win", 9, 9, 3, True, "win"),
                    ("tie", 7, 9, 2, False, "partial"),
                    ("loss", 5, 9, 0, False, "loss"),
                ),
            ),
            (
                "/es/games/footy_grid.html",
                "query",
                "es",
                {"v": 1, "s": 6, "m": 9, "l": 2, "o": "p", "n": "Marta"},
                (
                    ("win", 9, 9, 4, True, "win"),
                    ("tie", 6, 9, 2, False, "partial"),
                    ("loss", 4, 9, 0, False, "loss"),
                ),
            ),
            (
                "/pt/games/footy_grid.html",
                "hash",
                "pt",
                {"v": 1, "s": 7, "m": 9, "l": 1, "o": "p", "n": "Lucas"},
                (
                    ("win", 9, 9, 3, True, "win"),
                    ("tie", 7, 9, 1, False, "partial"),
                    ("loss", 4, 9, 0, False, "loss"),
                ),
            ),
            (
                "/games/career_flight.html",
                "query",
                "en",
                {"v": 1, "s": 3, "m": 5, "l": 3, "o": "w", "n": "Sam"},
                (
                    ("win", 5, 5, 5, True, "win"),
                    ("tie", 3, 5, 3, True, "win"),
                    ("loss", 0, 5, 0, False, "loss"),
                ),
            ),
            (
                "/es/games/career_flight.html",
                "hash",
                "es",
                {"v": 1, "s": 3, "m": 5, "l": 3, "o": "w", "n": "Sofía"},
                (
                    ("win", 5, 5, 5, True, "win"),
                    ("tie", 3, 5, 3, True, "win"),
                    ("loss", 0, 5, 0, False, "loss"),
                ),
            ),
            (
                "/pt/games/career_flight.html",
                "query",
                "pt",
                {"v": 1, "s": 3, "m": 5, "l": 3, "o": "w", "n": "Rafael"},
                (
                    ("win", 5, 5, 5, True, "win"),
                    ("tie", 3, 5, 3, True, "win"),
                    ("loss", 0, 5, 0, False, "loss"),
                ),
            ),
        )

        for route, param_style, lang, challenger, verdicts in cases:
            copy = locale_copy[lang]
            encoded = _encode_raw_challenge_payload(challenger)
            sep = "#c=" if param_style == "hash" else "?c="
            url = f"{self.base_url}{route}{sep}{encoded}"

            # 1. Banner hydration, #fa-lives-bar anchor placement, localized ARIA, and dismissal
            with self.subTest(route=route, param_style=param_style, check="banner_and_dismiss"):
                page, guard = self._new_guarded_page()
                page.goto(url, wait_until="domcontentloaded")

                banner = page.locator("#fa-challenge-banner")
                banner.wait_for(state="visible", timeout=5000)
                self.assertEqual(banner.get_attribute("role"), "region")
                self.assertEqual(banner.get_attribute("aria-label"), copy["banner_aria"])

                dismiss_btn = page.locator("#fa-challenge-dismiss-btn")
                self.assertTrue(dismiss_btn.is_visible())
                self.assertEqual(dismiss_btn.get_attribute("aria-label"), copy["dismiss_aria"])

                banner_text = banner.inner_text()
                self.assertIn(challenger["n"], banner_text)
                self.assertIn(copy["challenged"], banner_text)
                self.assertIn(copy["beat"], banner_text)

                placement = page.evaluate(
                    """() => {
                        const bannerEl = document.getElementById('fa-challenge-banner');
                        const livesBar = document.getElementById('fa-lives-bar');
                        return {
                            hasLivesBar: Boolean(livesBar),
                            beforeLivesBar: Boolean(
                                livesBar && bannerEl && bannerEl.nextElementSibling === livesBar
                            ),
                        };
                    }"""
                )
                self.assertTrue(placement["hasLivesBar"])
                self.assertTrue(placement["beforeLivesBar"])

                dismiss_btn.click()
                page.wait_for_function(
                    "() => !document.getElementById('fa-challenge-banner')", timeout=3000
                )
                guard.assert_no_errors(f"challenge banner {route} ({param_style})")

            # 2. H2H modal verdicts (win, tie, loss)
            for expected_verdict, score, max_score, lives, won, outcome in verdicts:
                with self.subTest(route=route, verdict=expected_verdict):
                    page, guard = self._new_guarded_page()
                    page.goto(url, wait_until="domcontentloaded")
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

                    expected_title = copy[expected_verdict].format(name=challenger["n"].upper())
                    verdict_text = h2h.locator(".fa-h2h-verdict").inner_text().strip().upper()
                    self.assertEqual(verdict_text, expected_title)

                    back_btn = page.locator("#fa-challenge-back-btn")
                    self.assertTrue(back_btn.is_visible())
                    self.assertEqual((back_btn.text_content() or "").strip(), copy["back_btn"])
                    guard.assert_no_errors(f"challenge H2H {route} ({expected_verdict})")

    def test_xss_sanitization_in_banner_and_h2h_modal(self):
        """Verify <script> and HTML tags in challenger name are stripped in banner and H2H modal."""
        crafted_name = (
            '<script>window.__faXss=1</script><img src=x onerror="window.__faXss=2"><b>Leo</b>'
        )
        encoded = _encode_raw_challenge_payload(
            {"v": 1, "s": 6, "m": 10, "l": 3, "o": "p", "n": crafted_name}
        )

        page, guard = self._new_guarded_page()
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

        guard.assert_no_errors("XSS sanitization")

    def test_dismiss_persists_across_reload_via_session_storage(self):
        """Verify clicking #fa-challenge-dismiss-btn removes banner and persists across reload."""
        encoded = _encode_raw_challenge_payload(
            {"v": 1, "s": 4, "m": 5, "l": 2, "o": "w", "n": "Diego"}
        )

        page, guard = self._new_guarded_page()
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

        guard.assert_no_errors("dismiss persistence")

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
                    page, guard = self._new_guarded_page()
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
                    guard.assert_no_errors(f"malformed {label} ({param_style})")

        # Also verify Spanish localized invalid-link notice banner.
        page, guard = self._new_guarded_page()
        page.goto(
            f"{self.base_url}/es/games/top_transfers.html?c=invalid-link!!!",
            wait_until="domcontentloaded",
        )
        banner = page.locator("#fa-challenge-banner")
        banner.wait_for(state="visible", timeout=5000)
        self.assertEqual(banner.get_attribute("role"), "status")
        self.assertEqual(banner.get_attribute("aria-live"), "polite")
        self.assertIn("no es válido", banner.inner_text().lower())
        guard.assert_no_errors("malformed ES notice")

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
                page, guard = self._new_guarded_page()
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
                guard.assert_no_errors(f"club_connect {lang}")

        # 2. Teammates (EN & ES): initialLives === 0 must hide heart icons everywhere
        tm_encoded = _encode_raw_challenge_payload(
            {"v": 1, "s": 8, "m": 10, "l": 0, "o": "p", "n": "Sam"}
        )
        for route, lang in [
            ("/games/teammates.html", "en"),
            ("/es/games/teammates.html", "es"),
        ]:
            with self.subTest(mode="teammates", lang=lang):
                page, guard = self._new_guarded_page()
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
                guard.assert_no_errors(f"teammates {lang}")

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
                    page, guard = self._new_guarded_page()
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

                    guard.assert_no_errors(f"{route} H2H {expected_verdict}")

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

    def test_v2_payload_hydration_and_encode_round_trip_en_and_es(self):
        """Verify v2 payloads (v: 2, g, p) hydrate over #c= and ?c= and encodeChallengePayload emits version 2."""
        cases = (
            ("en", "/games/played_with.html", "hash", 4, 5, 3, "w", "Alex"),
            ("en", "/games/played_with.html", "query", 4, 5, 3, "w", "Sam"),
            ("es", "/es/games/top_transfers.html", "hash", 8, 10, 2, "p", "Sofía"),
            ("es", "/es/games/top_transfers.html", "query", 9, 10, 3, "w", "Mateo"),
        )
        meta_cache: dict[str, dict[str, int | str]] = {}

        for lang, route, param_style, score, max_score, lives, outcome, name in cases:
            if route not in meta_cache:
                meta_cache[route] = self._read_active_metadata(route)
            meta = meta_cache[route]
            payload = {
                "v": 2,
                "s": score,
                "m": max_score,
                "l": lives,
                "o": outcome,
                "n": name,
                "g": meta["gameId"],
                "p": meta["puzzleNum"],
            }
            encoded = _encode_raw_challenge_payload(payload)
            sep = "#c=" if param_style == "hash" else "?c="

            with self.subTest(lang=lang, route=route, param_style=param_style):
                page, guard = self._new_guarded_page()
                page.goto(f"{self.base_url}{route}{sep}{encoded}", wait_until="domcontentloaded")

                banner = page.locator("#fa-challenge-banner")
                banner.wait_for(state="visible", timeout=5000)
                self.assertIn(name, banner.inner_text())

                active = page.evaluate("async () => await window.FootyUI.getActiveChallenge()")
                self.assertIsNotNone(active)
                self.assertEqual(active["version"], 2)
                self.assertEqual(active["gameId"], meta["gameId"])
                self.assertEqual(active["puzzleNum"], meta["puzzleNum"])

                self._show_result_modal(
                    page,
                    score=max_score,
                    max_score=max_score,
                    lives=4,
                    won=True,
                    outcome="win",
                )
                self.assertTrue(page.locator("#fa-modal-h2h").is_visible())
                guard.assert_no_errors(f"v2 hydration {route} ({param_style})")

        # Round-trip check of encodeChallengePayload emitting version: 2
        en_meta = meta_cache["/games/played_with.html"]
        page, guard = self._new_guarded_page()
        page.goto(f"{self.base_url}/games/played_with.html", wait_until="domcontentloaded")
        round_trip = page.evaluate(
            """
            async ({ gameId, puzzleNum }) => {
              const encoded = await window.FootyUI.encodeChallengePayload({
                score: 5,
                maxScore: 5,
                lives: 4,
                outcome: 'win',
                name: 'Alex',
                solveTimeSec: 47,
                gameId,
                puzzleNum,
              });
              const decoded = await window.FootyUI.decodeChallengePayload(encoded);
              return { encoded, decoded };
            }
            """,
            {"gameId": en_meta["gameId"], "puzzleNum": en_meta["puzzleNum"]},
        )
        encoded_str = round_trip["encoded"]
        decoded_obj = round_trip["decoded"]
        self.assertTrue(encoded_str)
        self.assertEqual(decoded_obj["version"], 2)
        self.assertEqual(decoded_obj["gameId"], en_meta["gameId"])
        self.assertEqual(decoded_obj["puzzleNum"], en_meta["puzzleNum"])
        self.assertEqual(decoded_obj["solveTimeSec"], 47)

        # Confirm raw base64url JSON also carries v: 2, g, and p
        padded = encoded_str + "=" * (-len(encoded_str) % 4)
        raw_compact = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        self.assertEqual(raw_compact["v"], 2)
        self.assertEqual(raw_compact["g"], en_meta["gameId"])
        self.assertEqual(raw_compact["p"], en_meta["puzzleNum"])
        guard.assert_no_errors("v2 encodeChallengePayload round-trip")

    def test_v2_game_and_puzzle_mismatch_suppresses_h2h_modal(self):
        """Verify stale p or mismatched g shows invalid banner and suppresses #fa-modal-h2h."""
        routes = (
            ("en", "/games/played_with.html", "top_transfers", 5),
            ("es", "/es/games/top_transfers.html", "played_with", 10),
        )
        for lang, route, wrong_game_id, max_score in routes:
            meta = self._read_active_metadata(route)
            mismatch_cases = (
                (
                    "stale_puzzle",
                    {
                        "v": 2,
                        "s": max_score - 1,
                        "m": max_score,
                        "l": 3,
                        "o": "p",
                        "n": "Alex",
                        "g": meta["gameId"],
                        "p": int(meta["puzzleNum"]) + 1,
                    },
                ),
                (
                    "mismatched_game",
                    {
                        "v": 2,
                        "s": max_score - 1,
                        "m": max_score,
                        "l": 3,
                        "o": "p",
                        "n": "Alex",
                        "g": wrong_game_id,
                        "p": meta["puzzleNum"],
                    },
                ),
            )
            for reason, payload in mismatch_cases:
                with self.subTest(lang=lang, route=route, reason=reason):
                    encoded = _encode_raw_challenge_payload(payload)
                    page, guard = self._new_guarded_page()
                    page.goto(f"{self.base_url}{route}#c={encoded}", wait_until="domcontentloaded")

                    banner = page.locator("#fa-challenge-banner.fa-challenge-banner--invalid")
                    banner.wait_for(state="visible", timeout=5000)

                    active = page.evaluate("async () => await window.FootyUI.getActiveChallenge()")
                    self.assertIsNone(active)

                    self._show_result_modal(
                        page,
                        score=max_score,
                        max_score=max_score,
                        lives=4,
                        won=True,
                        outcome="win",
                        wait_for_h2h=False,
                    )
                    self.assertFalse(
                        page.locator("#fa-modal-h2h").is_visible(),
                        f"{route} ({reason}): #fa-modal-h2h must be suppressed on mismatch",
                    )
                    guard.assert_no_errors(f"v2 mismatch {reason} ({lang})")

    def test_h2h_scorecard_png_export_en_and_es(self):
        """Clicking #fa-h2h-image-btn downloads a 1080x1080 PNG on daily & league routes across themes."""
        cases = (
            ("en", "/games/played_with.html", "", 4, 5, 3, "Alex", "default", None),
            ("es", "/es/games/top_transfers.html", "", 8, 10, 2, "Sofía", "default", None),
            (
                "en",
                "/leagues/premier-league/top-transfers/index.html",
                "premier-league",
                8,
                10,
                3,
                "Alex",
                "default",
                None,
            ),
            (
                "en",
                "/leagues/premier-league/top-transfers/index.html",
                "premier-league",
                8,
                10,
                3,
                "Alex",
                "light",
                {"theme": "light", "contrast": "default", "sound": "on"},
            ),
            (
                "en",
                "/leagues/premier-league/top-transfers/index.html",
                "premier-league",
                8,
                10,
                3,
                "Alex",
                "high_contrast",
                {"theme": "dark", "contrast": "high", "sound": "on"},
            ),
            (
                "es",
                "/es/ligas/premier-league/top-fichajes/index.html",
                "premier-league",
                8,
                10,
                2,
                "Sofía",
                "default",
                None,
            ),
            (
                "es",
                "/es/ligas/premier-league/top-fichajes/index.html",
                "premier-league",
                8,
                10,
                2,
                "Sofía",
                "light",
                {"theme": "light", "contrast": "default", "sound": "on"},
            ),
            (
                "es",
                "/es/ligas/premier-league/top-fichajes/index.html",
                "premier-league",
                8,
                10,
                2,
                "Sofía",
                "light_high_contrast",
                {"theme": "light", "contrast": "high", "sound": "on"},
            ),
        )
        metadata_cache: dict[str, dict[str, int | str]] = {}
        for (
            lang,
            route,
            league_slug,
            score,
            max_score,
            lives,
            name,
            theme_label,
            display_prefs,
        ) in cases:
            if route not in metadata_cache:
                metadata_cache[route] = self._read_active_metadata(
                    route, expected_league_slug=league_slug
                )
            meta = metadata_cache[route]
            encoded = _encode_raw_challenge_payload(
                {
                    "v": 2,
                    "s": score,
                    "m": max_score,
                    "l": lives,
                    "o": "p",
                    "n": name,
                    "g": meta["gameId"],
                    "p": meta["puzzleNum"],
                }
            )
            extra_init = (
                f"localStorage.setItem('footy_v2_display_prefs', {json.dumps(json.dumps(display_prefs))});"
                if display_prefs is not None
                else ""
            )
            ctx = f"h2h_png_{lang}_{league_slug or 'daily'}_{theme_label}"
            with self.subTest(lang=lang, route=route, theme=theme_label):
                page, guard = self._new_guarded_page(
                    accept_downloads=True, extra_init_script=extra_init
                )
                page.goto(f"{self.base_url}{route}#c={encoded}", wait_until="domcontentloaded")
                if league_slug:
                    page.wait_for_function(
                        """
                        (slug) => Boolean(
                          window.FootyUI &&
                          typeof window.FootyUI.getActiveGameMetadata === 'function' &&
                          window.FootyUI.getActiveGameMetadata().leagueSlug === slug
                        )
                        """,
                        arg=league_slug,
                        timeout=10000,
                    )
                page.locator("#fa-challenge-banner").wait_for(state="visible", timeout=5000)

                if display_prefs is not None:
                    applied = page.evaluate(
                        """
                        () => ({
                          theme: document.documentElement.getAttribute('data-theme'),
                          contrast: document.documentElement.getAttribute('data-contrast'),
                        })
                        """
                    )
                    self.assertEqual(applied["theme"], display_prefs["theme"])
                    self.assertEqual(applied["contrast"], display_prefs["contrast"])

                self._show_result_modal(
                    page,
                    score=max_score,
                    max_score=max_score,
                    lives=4,
                    won=True,
                    outcome="win",
                    solve_time_sec=51,
                )

                trigger_and_verify_scorecard_png_download(
                    page,
                    "#fa-h2h-image-btn",
                    context=ctx,
                )
                guard.assert_no_errors(ctx)


if __name__ == "__main__":
    unittest.main()

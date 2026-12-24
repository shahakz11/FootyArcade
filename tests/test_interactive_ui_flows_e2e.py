"""Playwright E2E tests for interactive UI flows in gameplay and support pages.

Covers:
1. FootyDropdown inline clear button and two-step Escape reset across both a
   club-catalog game and a sharded-player-catalog game.
2. Solve-time persistence and game stats modal display (#stats-val-besttime and
   #stats-val-avgtime).
3. Result modal PNG scorecard export (#modal-image-btn) lazy-loading the
   scorecard-image chunk on both a daily route and a nested league route.
4. Nested reminder modal stacking (#fa-modal-reminder-btn -> #fa-settings-modal)
   and two-step Escape unwind back through the result modal.
5. Retryable lazy chunk recovery on EN and ES game routes (aborted stats chunk
   shows localized error toast, second click retries and opens #stats-modal).
6. Sound effects toggle persistence and lazy loading of games/footy-sfx.min.js
   across EN and ES game routes.
7. Support form validation and accessible error attributes on EN/ES contact
   pages plus query-parameter context pill hydration and submission on EN/ES
   report-bug pages.
"""

from __future__ import annotations

import re
import unittest

from tests._playwright_e2e_helpers import (
    PlaywrightE2ETestCase,
    trigger_and_verify_scorecard_png_download,
)

FORMATTED_TIME_RE = re.compile(r"^\d+:\d{2}$")

_INIT_SUPPRESS_MODALS_SCRIPT = """
localStorage.setItem('playmaker_cookie_consent', 'granted');
localStorage.setItem(
  'fa_cookie_consent_v1',
  JSON.stringify({ essential: true, analytics: false, timestamp: Date.now() })
);
for (const gid of [
  'club_connect',
  'played_with',
  'top_transfers',
  'top_scorers',
  'linem_up',
  'teammates',
  'more_or_less',
]) {
  localStorage.setItem(`footy_v2_${gid}_htp_seen`, '1');
}
"""


class TestInteractiveUIFlowsE2E(PlaywrightE2ETestCase):
    """Real-browser E2E coverage for interactive gameplay UI flows."""

    def _open_game_page(
        self,
        rel_path: str,
        *,
        viewport: dict[str, int] | None = None,
        allowed_console_errors: tuple[str | re.Pattern[str], ...] | None = None,
    ):
        page, guard = self.open_isolated_page(
            viewport=viewport or {"width": 1280, "height": 860},
            accept_downloads=True,
            allowed_console_errors=allowed_console_errors,
        )
        page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
        page.goto(self.url_for(rel_path), wait_until="networkidle")
        return page, guard

    def test_footy_dropdown_clear_button_and_two_step_escape(self):
        """FootyDropdown clear button and two-step Escape work for club and sharded-player catalogs."""
        cases = (
            ("club_catalog", "/games/club_connect.html", "guess-input", "autocomplete-list", "Ars"),
            (
                "sharded_player_catalog",
                "/games/played_with.html",
                "guess-input",
                "autocomplete-list",
                "Mes",
            ),
        )
        for label, route, input_id, list_id, query in cases:
            with self.subTest(catalog=label, route=route):
                page, guard = self._open_game_page(route)

                guess_input = page.locator(f"#{input_id}")
                clear_btn = page.locator(f"#{input_id}-clear-btn")
                dropdown_list = page.locator(f"#{list_id}")

                guess_input.wait_for(state="visible", timeout=5000)
                self.assertTrue(
                    clear_btn.is_hidden(),
                    f"{route}: #{input_id}-clear-btn should be hidden when input is empty",
                )

                # Type query -> clear button becomes visible and dropdown opens
                guess_input.click()
                guess_input.fill(query)
                clear_btn.wait_for(state="visible", timeout=5000)
                dropdown_list.wait_for(state="visible", timeout=5000)

                # Click clear button -> resets input, hides clear button, keeps focus on input
                clear_btn.click()
                self.assertEqual(guess_input.input_value(), "")
                self.assertTrue(clear_btn.is_hidden())
                self.assertTrue(dropdown_list.is_hidden())
                active_id = page.evaluate("() => document.activeElement?.id || ''")
                self.assertEqual(
                    active_id,
                    input_id,
                    f"{route}: clicking #{input_id}-clear-btn must preserve focus on #{input_id}",
                )

                # Two-step Escape: 1st closes menu keeping text; 2nd clears input & hides clear button
                guess_input.fill(query)
                clear_btn.wait_for(state="visible", timeout=5000)
                dropdown_list.wait_for(state="visible", timeout=5000)

                guess_input.press("Escape")
                dropdown_list.wait_for(state="hidden", timeout=5000)
                self.assertEqual(
                    guess_input.input_value(),
                    query,
                    f"{route}: first Escape must close menu while preserving typed text",
                )
                self.assertTrue(
                    clear_btn.is_visible(),
                    f"{route}: clear button must remain visible after first Escape",
                )

                guess_input.press("Escape")
                clear_btn.wait_for(state="hidden", timeout=5000)
                self.assertEqual(
                    guess_input.input_value(),
                    "",
                    f"{route}: second Escape must clear input value",
                )
                active_id_after_esc = page.evaluate("() => document.activeElement?.id || ''")
                self.assertEqual(
                    active_id_after_esc,
                    input_id,
                    f"{route}: second Escape must preserve focus on #{input_id}",
                )

                self.assert_no_page_errors(guard, f"dropdown clear & escape {route}")

    def test_solve_time_persistence_and_stats_modal(self):
        """Recorded solveTimeSec persists and renders formatted times in #stats-val-besttime and #stats-val-avgtime."""
        route = "/games/played_with.html"
        page, guard = self._open_game_page(route)

        page.wait_for_function("() => Boolean(window.FootyUI && window.FootyUI.FootyStorage)")
        page.evaluate(
            """() => {
                const meta = window.FootyUI.getActiveGameMetadata();
                const puzzleNum = meta?.puzzleNum || 101;
                const storage = new window.FootyUI.FootyStorage('played_with');
                storage.recordResult(puzzleNum, true, 5, 5, false, 'win', { solveTimeSec: 75 });
            }"""
        )
        page.reload(wait_until="networkidle")

        # Reloading an already-completed daily puzzle auto-opens #result-modal, making header controls inert.
        result_modal = page.locator("#result-modal")
        result_modal.wait_for(state="visible", timeout=5000)
        page.keyboard.press("Escape")
        result_modal.wait_for(state="hidden", timeout=5000)

        stats_btn = page.locator("#stats-btn")
        stats_btn.wait_for(state="visible", timeout=5000)
        stats_btn.click()

        best_time_el = page.locator("#stats-val-besttime")
        avg_time_el = page.locator("#stats-val-avgtime")
        best_time_el.wait_for(state="visible", timeout=5000)
        avg_time_el.wait_for(state="visible", timeout=5000)

        best_time_text = best_time_el.inner_text().strip()
        avg_time_text = avg_time_el.inner_text().strip()

        self.assertRegex(best_time_text, FORMATTED_TIME_RE)
        self.assertRegex(avg_time_text, FORMATTED_TIME_RE)
        self.assertEqual(best_time_text, "1:15")
        self.assertEqual(avg_time_text, "1:15")

        self.assert_no_page_errors(guard, "solve-time persistence & stats modal")

    def test_result_modal_png_scorecard_daily_and_league_routes(self):
        """Clicking #modal-image-btn lazy-loads scorecard-image chunk and downloads a 1080x1080 PNG across routes."""
        cases = (
            ("daily_route", "/games/played_with.html", 5, 5),
            ("nested_league_route", "/leagues/premier-league/top-transfers/index.html", 8, 10),
            ("mystery_mode_en", "/games/club_connect.html", 2, 5),
            ("ten_row_grid_es", "/es/games/top_transfers.html", 9, 10),
        )
        for label, route, score, max_score in cases:
            with self.subTest(route_kind=label, route=route):
                page, guard = self._open_game_page(route)
                page.wait_for_function("() => Boolean(window.FootyUI && window.FootyUI.FootyModal)")

                page.evaluate(
                    """({ score, maxScore }) => {
                        const meta = window.FootyUI.getActiveGameMetadata();
                        const modal = new window.FootyUI.FootyModal({});
                        modal.show({
                            gameId: meta.gameId,
                            puzzleNum: meta.puzzleNum || 1,
                            won: true,
                            outcome: 'win',
                            score,
                            maxScore,
                            lives: 4,
                            initialLives: 5,
                            streak: 2,
                            solveTimeSec: 63,
                            skipConfetti: true,
                        });
                    }""",
                    {"score": score, "maxScore": max_score},
                )

                trigger_and_verify_scorecard_png_download(
                    page,
                    "#modal-image-btn",
                    context=f"result modal PNG {route}",
                )

                self.assert_no_page_errors(guard, f"result modal PNG {route}")

    def test_nested_reminder_modal_stacking_and_escape_unwind(self):
        """#fa-modal-reminder-btn stacks Settings above result modal and Escape unwinds Settings then result modal."""
        route = "/games/played_with.html"
        page, guard = self._open_game_page(route)
        page.wait_for_function("() => Boolean(window.FootyUI && window.FootyUI.FootyModal)")

        page.evaluate(
            """() => {
                const meta = window.FootyUI.getActiveGameMetadata();
                const modal = new window.FootyUI.FootyModal({});
                modal.show({
                    gameId: meta.gameId,
                    puzzleNum: meta.puzzleNum || 1,
                    won: true,
                    outcome: 'win',
                    score: 5,
                    maxScore: 5,
                    lives: 4,
                    initialLives: 5,
                    streak: 1,
                    skipConfetti: true,
                });
            }"""
        )

        result_modal = page.locator("#result-modal")
        result_modal.wait_for(state="visible", timeout=5000)

        reminder_btn = page.locator("#fa-modal-reminder-btn")
        reminder_btn.wait_for(state="visible", timeout=5000)
        reminder_btn.click()

        settings_modal = page.locator("#fa-settings-modal")
        settings_modal.wait_for(state="visible", timeout=5000)
        self.assertTrue(
            result_modal.is_visible(),
            "Result modal should remain open underneath #fa-settings-modal",
        )

        # First Escape closes Settings while keeping the result modal open
        page.keyboard.press("Escape")
        settings_modal.wait_for(state="hidden", timeout=5000)
        self.assertTrue(
            result_modal.is_visible(),
            "First Escape should close Settings while keeping #result-modal open",
        )

        # Second Escape closes the result modal
        page.keyboard.press("Escape")
        result_modal.wait_for(state="hidden", timeout=5000)

        self.assert_no_page_errors(guard, "nested reminder modal stacking & Escape unwind")

    def test_retryable_lazy_chunk_recovery_en_and_es(self):
        """Aborting the first stats chunk request shows a localized error toast; retrying opens #stats-modal."""
        cases = (
            ("en", "/games/played_with.html", "Could not load. Check your connection."),
            ("es", "/es/games/played_with.html", "No se pudo cargar. Comprueba tu conexión."),
        )
        expected_abort_error = re.compile(r"Failed to load resource: net::ERR_FAILED")

        for lang, route, expected_toast in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._open_game_page(
                    route,
                    allowed_console_errors=(expected_abort_error,),
                )

                aborted_count = 0

                def _abort_first_stats_chunk(route_obj):
                    nonlocal aborted_count
                    aborted_count += 1
                    route_obj.abort("failed")

                page.route("**/games/chunks/stats-*.js*", _abort_first_stats_chunk, times=1)

                stats_btn = page.locator("#stats-btn")
                stats_btn.wait_for(state="visible", timeout=5000)

                # First click fails due to aborted stats chunk -> localized error toast, modal stays closed
                stats_btn.click()

                toast_el = page.locator(".fa-toast-item.fa-toast-error").last
                toast_el.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    toast_el.inner_text().strip(),
                    expected_toast,
                    f"{route}: expected localized offline error toast",
                )
                self.assertEqual(
                    page.locator("#stats-modal:not(.hidden)").count(),
                    0,
                    f"{route}: #stats-modal must remain closed after aborted chunk load",
                )
                self.assertEqual(
                    aborted_count,
                    1,
                    f"{route}: first click should abort the initial stats chunk request once",
                )

                # Second click retries the dynamic import cleanly and opens #stats-modal
                with page.expect_response(
                    lambda resp: "/games/chunks/stats-" in resp.url and ".js" in resp.url,
                    timeout=10000,
                ) as resp_info:
                    stats_btn.click()

                self.assertEqual(
                    resp_info.value.status,
                    200,
                    f"{route}: retried stats chunk must return HTTP 200",
                )

                stats_modal = page.locator("#stats-modal")
                stats_modal.wait_for(state="visible", timeout=5000)
                self.assertTrue(
                    stats_modal.evaluate("el => !el.classList.contains('hidden')"),
                    f"{route}: #stats-modal must open on retry",
                )

                self.assert_no_page_errors(guard, f"retryable lazy chunk recovery ({lang})")

    def test_sound_effects_toggle_and_lazy_audio_loading_en_and_es(self):
        """playSfx lazily loads footy-sfx.min.js with HTTP 200 and #fa-toggle-sound-effects persists across reload."""
        cases = (
            ("en", "/games/played_with.html"),
            ("es", "/es/games/played_with.html"),
        )

        for lang, route in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._open_game_page(route)
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && typeof window.FootyUI.playSfx === 'function')"
                )

                # Before any pointer/key interaction, footy-sfx.min.js is not loaded yet.
                # Calling playSfx('correct') lazily fetches games/footy-sfx.min.js with HTTP 200.
                self.assertFalse(
                    page.evaluate("() => Boolean(window.FootySfx && window.FootySfx.play)"),
                    f"{route}: window.FootySfx should not be loaded before first playSfx call",
                )
                with page.expect_response(
                    lambda resp: "/games/footy-sfx.min.js" in resp.url,
                    timeout=10000,
                ) as resp_info:
                    page.evaluate("() => window.FootyUI.playSfx('correct')")

                self.assertEqual(
                    resp_info.value.status,
                    200,
                    f"{route}: games/footy-sfx.min.js must load with HTTP 200",
                )
                page.wait_for_function(
                    "() => Boolean(window.FootySfx && typeof window.FootySfx.play === 'function')",
                    timeout=5000,
                )

                # Open settings modal and verify sound effects defaults to enabled
                settings_btn = page.locator("#fa-settings-btn")
                settings_btn.wait_for(state="visible", timeout=5000)
                settings_btn.click()

                settings_modal = page.locator("#fa-settings-modal")
                settings_modal.wait_for(state="visible", timeout=5000)

                sfx_toggle = page.locator("#fa-toggle-sound-effects")
                sfx_toggle.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    sfx_toggle.get_attribute("aria-checked"),
                    "true",
                    f"{route}: #fa-toggle-sound-effects should default to aria-checked='true'",
                )

                # Toggle sound effects off -> aria-checked becomes false and persists across reload
                sfx_toggle.click()
                self.assertEqual(
                    sfx_toggle.get_attribute("aria-checked"),
                    "false",
                    f"{route}: clicking #fa-toggle-sound-effects must set aria-checked='false'",
                )

                page.reload(wait_until="networkidle")

                settings_btn = page.locator("#fa-settings-btn")
                settings_btn.wait_for(state="visible", timeout=5000)
                settings_btn.click()

                sfx_toggle = page.locator("#fa-toggle-sound-effects")
                sfx_toggle.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    sfx_toggle.get_attribute("aria-checked"),
                    "false",
                    f"{route}: disabled sound preference must persist across page.reload()",
                )

                # Calling playSfx while disabled must not inject footy-sfx.min.js
                page.evaluate("() => window.FootyUI.playSfx('correct')")
                has_sfx_script = page.evaluate(
                    "() => Boolean(document.querySelector('script[src*=\"footy-sfx.min.js\"]'))"
                )
                self.assertFalse(
                    has_sfx_script,
                    f"{route}: playSfx must not inject footy-sfx.min.js when sound is disabled",
                )

                self.assert_no_page_errors(guard, f"sound effects toggle & lazy load ({lang})")

    def test_support_forms_validation_and_report_bug_hydration_en_and_es(self):
        """Contact form ARIA validation and report-bug query-param hydration work on EN and ES routes."""
        contact_cases = (
            (
                "en",
                "/contact.html",
                "Please enter your message before submitting.",
                "Great daily football trivia!",
            ),
            (
                "es",
                "/es/contact.html",
                "Por favor escribe tu mensaje antes de enviar.",
                "¡Excelente trivia diaria de fútbol!",
            ),
        )

        for lang, route, expected_error, valid_message in contact_cases:
            with self.subTest(form="contact", lang=lang, route=route):
                page, guard = self._open_game_page(route)
                page.wait_for_function(
                    "() => document.getElementById('contact-form')?.dataset.supportFormBound === '1'",
                    timeout=10000,
                )

                message_el = page.locator("#contact-message")
                status_el = page.locator("#contact-status")
                submit_btn = page.locator("#contact-submit")

                # Whitespace submission shows error banner and sets ARIA invalid attributes
                message_el.fill("   \t  ")
                submit_btn.click()

                status_el.wait_for(state="visible", timeout=5000)
                status_classes = status_el.get_attribute("class") or ""
                self.assertIn(
                    "fa-support-status--error",
                    status_classes,
                    f"{route}: whitespace submit must apply .fa-support-status--error",
                )
                self.assertEqual(
                    status_el.inner_text().strip(),
                    expected_error,
                    f"{route}: expected localized empty-message validation text",
                )
                self.assertEqual(
                    message_el.get_attribute("aria-invalid"),
                    "true",
                    f"{route}: #contact-message must set aria-invalid='true' on invalid submit",
                )
                self.assertEqual(
                    message_el.get_attribute("aria-describedby"),
                    "contact-status",
                    f"{route}: #contact-message must set aria-describedby='contact-status'",
                )

                # Typing valid text clears ARIA invalid attributes
                message_el.fill(valid_message)
                self.assertIsNone(
                    message_el.get_attribute("aria-invalid"),
                    f"{route}: typing valid text must clear aria-invalid",
                )
                self.assertIsNone(
                    message_el.get_attribute("aria-describedby"),
                    f"{route}: typing valid text must clear aria-describedby",
                )

                # Submitting valid message renders .fa-support-status--ok cleanly offline
                submit_btn.click()
                page.wait_for_function(
                    "() => document.getElementById('contact-status')?.classList.contains('fa-support-status--ok')",
                    timeout=5000,
                )
                self.assertTrue(status_el.is_visible())

                self.assert_no_page_errors(guard, f"contact form validation ({lang})")

        report_bug_cases = (
            (
                "en",
                "/report-bug.html?game=played_with&puzzle=42&guess=Messi",
                "Played With",
                "Guess: Messi",
                "Missing teammate link for puzzle 42.",
            ),
            (
                "es",
                "/es/report-bug.html?game=played_with&puzzle=42&guess=Messi",
                "Jugó Con",
                "Respuesta: Messi",
                "Falta una conexión de compañero en el puzzle 42.",
            ),
        )

        for (
            lang,
            route,
            expected_game_label,
            expected_guess_fragment,
            bug_message,
        ) in report_bug_cases:
            with self.subTest(form="report_bug", lang=lang, route=route):
                page, guard = self._open_game_page(route)
                page.wait_for_function(
                    "() => document.getElementById('report-bug-form')?.dataset.supportFormBound === '1'",
                    timeout=10000,
                )

                pill_el = page.locator("#rb-context-pill")
                pill_el.wait_for(state="visible", timeout=5000)
                pill_text = pill_el.inner_text().strip()
                self.assertIn(
                    expected_game_label,
                    pill_text,
                    f"{route}: #rb-context-pill must include localized game label",
                )
                self.assertIn(
                    "Puzzle #42",
                    pill_text,
                    f"{route}: #rb-context-pill must include hydrated puzzle number",
                )
                self.assertIn(
                    expected_guess_fragment,
                    pill_text,
                    f"{route}: #rb-context-pill must include hydrated guess context",
                )

                page.locator("#rb-message").fill(bug_message)
                page.locator("#rb-submit").click()

                status_el = page.locator("#rb-status")
                status_el.wait_for(state="visible", timeout=5000)
                status_classes = status_el.get_attribute("class") or ""
                self.assertIn(
                    "fa-support-status--ok",
                    status_classes,
                    f"{route}: submitting report-bug form must render .fa-support-status--ok",
                )
                self.assertTrue(
                    bool(status_el.inner_text().strip()),
                    f"{route}: #rb-status must display non-empty status text",
                )

                self.assert_no_page_errors(guard, f"report-bug hydration & submit ({lang})")


if __name__ == "__main__":
    unittest.main()

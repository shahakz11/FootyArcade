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
8. Daily Community Benchmarks in #result-modal and #stats-modal across EN/ES
   routes: ready state, club_connect inverted percentile, low-sample fallback,
   HTTP 500 silent fallback, 2-col vs 3-col layout + average marker + 5-min
   sessionStorage cache reuse, and archive/league zero-fetch gating.
9. 12/12 Daily Sweep inline Scorecard share CTAs (#fa-modal-share-scorecard-btn,
   #fa-modal-share-scorecard-image-btn), lazy chunk loading, 1080x1080 PNG
   export, and _d1.html archive suppression on EN/ES 390x844 mobile viewports.
10. Anchored #fa-modal-action-zone vertical order above #modal-arcade-streak-row
    and #modal-rarity-row plus unified #fa-modal-milestone-banner[data-milestone-tier]
    with zero legacy #modal-streak-milestone nodes on EN/ES 390x844 mobile.
11. Open #fa-png-preview-sheet live-rarity auto-refresh via pngPreviewSeq after
    deferred slotPicks hydration and light-theme WCAG contrast palette tokens
    on EN/ES 390x844 mobile.
12. Post-game Turn-by-Turn Guess & Clue Timeline Drawer (#modal-guess-timeline)
    collapsed-by-default toggle (aria-expanded), localized EN/PT-BR metrics,
    and .fa-timeline-step rendering across Top-10 (/games/top_transfers.html,
    /pt/games/top_transfers.html) and progressive-clue (/games/played_with.html)
    modes, plus seeded legacy localStorage target spoiler sanitization.
13. Post-game social share (#modal-whatsapp-btn, #modal-x-btn) lazy export
    rebinding, receiver-preserving window.open, blocked-popup clipboard fallback
    (null and { closed: true }), manual-copy textarea fallback, and modal reopen
    reset across EN (/games/played_with.html) and ES (/es/games/played_with.html).
14. FootyShortcuts desktop hotkeys (?, /, H, S, Escape), #fa-shortcuts-footer-btn
    mounting, capability-filtered #fa-shortcuts-modal rows across /index.html,
    /games/more_or_less.html, and /games/played_with.html, typing-target and
    active-modal guards, footer button focus restoration, and localized ES modal
    rendering after lazy i18n loading.
15. Give Up dialog rescue actions (#fa-confirm-streak-note, #fa-confirm-rescue,
    #fa-confirm-switch), hint rescue execution and give_up_rescue_hint telemetry,
    cross-game switch navigation and give_up_rescue_switch telemetry, archive
    suppression on /games/passport_fc_d1.html, and partial-surrender streak
    preservation on /games/passport_fc.html.
"""

from __future__ import annotations

import base64
from datetime import date, timedelta
import json
import re
import unittest
from urllib.parse import parse_qs, urlparse

from tests._playwright_e2e_helpers import (
    REPO_ROOT,
    PlaywrightE2ETestCase,
    assert_valid_png_bytes,
    trigger_and_verify_scorecard_png_download,
)

MOBILE_VIEWPORT = {"width": 390, "height": 844}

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
  'passport_fc',
  'player_chain',
  'this_and_that',
  'anyone_but',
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
        wait_until: str = "networkidle",
    ):
        page, guard = self.open_isolated_page(
            viewport=viewport or {"width": 1280, "height": 860},
            accept_downloads=True,
            allowed_console_errors=allowed_console_errors,
        )
        page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
        page.goto(self.url_for(rel_path), wait_until=wait_until)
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
        """Clicking #modal-image-btn lazy-loads scorecard-image chunk, renders inline preview, and #fa-png-save-btn downloads a 1080x1080 PNG."""
        cases = (
            ("daily_route", "/games/played_with.html", 5, 5),
            ("nested_league_route", "/leagues/premier-league/top-transfers/index.html", 8, 10),
            ("mystery_mode_en", "/games/club_connect.html", 2, 5),
            ("ten_row_grid_es", "/es/games/top_transfers.html", 9, 10),
            ("ten_row_grid_pt", "/pt/games/top_transfers.html", 9, 10),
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
                    confirm_selector="#fa-png-save-btn",
                    context=f"result modal PNG {route}",
                )
                preview_img = page.locator("#fa-png-preview-sheet .fa-png-preview-img")
                self.assertTrue(
                    preview_img.is_visible(),
                    f"[{route}] Inline PNG preview image should be visible inside #fa-png-preview-sheet",
                )
                preview_src = preview_img.get_attribute("src") or ""
                self.assertTrue(
                    preview_src.startswith("data:image/png;base64,"),
                    f"Expected inline PNG data URL preview on {route}, got {preview_src[:40]!r}",
                )

                self.assert_no_page_errors(guard, f"result modal PNG {route}")

    def test_nested_reminder_modal_stacking_and_escape_unwind(self):
        """#fa-modal-reminder-btn stacks Settings above result modal, focuses #fa-reminder-time-input, and Escape unwinds."""
        cases = (
            ("en", "/games/played_with.html"),
            ("es", "/es/games/played_with.html"),
        )
        for lang, route in cases:
            with self.subTest(lang=lang, route=route):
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

                reminder_card = page.locator("#fa-modal-reminder-card")
                reminder_card.wait_for(state="visible", timeout=5000)
                # Activate inline .ics calendar reminder to surface #fa-modal-reminder-active badge
                page.locator("#fa-modal-reminder-ics-btn").click()

                reminder_active_btn = page.locator("#fa-modal-reminder-active")
                reminder_active_btn.wait_for(state="visible", timeout=5000)
                reminder_active_btn.click()

                settings_modal = page.locator("#fa-settings-modal")
                settings_modal.wait_for(state="visible", timeout=5000)
                self.assertTrue(
                    result_modal.is_visible(),
                    f"[{route}] Result modal should remain open underneath #fa-settings-modal",
                )
                page.wait_for_function(
                    "() => document.activeElement && document.activeElement.id === 'fa-reminder-time-input'",
                    timeout=5000,
                )

                # First Escape closes Settings while keeping the result modal open
                page.keyboard.press("Escape")
                settings_modal.wait_for(state="hidden", timeout=5000)
                self.assertTrue(
                    result_modal.is_visible(),
                    f"[{route}] First Escape should close Settings while keeping #result-modal open",
                )

                # Second Escape closes the result modal
                page.keyboard.press("Escape")
                result_modal.wait_for(state="hidden", timeout=5000)

                self.assert_no_page_errors(
                    guard, f"nested reminder modal stacking & Escape unwind {route}"
                )

    def test_streak_risk_reminder_focus_routing_en_and_es(self):
        """Opening Settings from #fa-streak-risk-remind-btn and #stats-streak-risk-remind-btn focuses #fa-reminder-time-input."""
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
        cases = (
            ("en", "/index.html"),
            ("es", "/es/index.html"),
        )
        for lang, route in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self.open_isolated_page(
                    viewport={"width": 1280, "height": 860},
                    accept_downloads=True,
                )
                page.clock.install(time="2026-12-23T12:00:00Z")
                page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
                page.add_init_script(risk_seed)
                page.goto(self.url_for(route), wait_until="networkidle")

                # 1. Lobby streak-at-risk banner remind button
                lobby_remind_btn = page.locator("#fa-streak-risk-remind-btn")
                lobby_remind_btn.wait_for(state="visible", timeout=5000)
                lobby_remind_btn.click()

                settings_modal = page.locator("#fa-settings-modal")
                settings_modal.wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    "() => document.activeElement && document.activeElement.id === 'fa-reminder-time-input'",
                    timeout=5000,
                )
                page.keyboard.press("Escape")
                settings_modal.wait_for(state="hidden", timeout=5000)

                # 2. Stats modal streak-at-risk banner remind button
                page.locator("#lobby-stats-btn").click()
                stats_remind_btn = page.locator("#stats-streak-risk-remind-btn")
                stats_remind_btn.wait_for(state="visible", timeout=5000)
                stats_remind_btn.click()

                settings_modal.wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    "() => document.activeElement && document.activeElement.id === 'fa-reminder-time-input'",
                    timeout=5000,
                )
                page.keyboard.press("Escape")
                settings_modal.wait_for(state="hidden", timeout=5000)

                self.assert_no_page_errors(guard, f"streak-risk reminder focus routing {route}")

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

    def _open_game_page_with_benchmark_mock(
        self,
        rel_path: str,
        payload_factory,
        *,
        status: int = 200,
        viewport: dict[str, int] | None = None,
        init_script: str | None = None,
        allowed_console_errors: tuple[str | re.Pattern[str], ...] | None = None,
    ):
        """Open a game route with an action=get_daily_benchmarks mock registered after open_isolated_page."""
        page, guard = self.open_isolated_page(
            viewport=viewport or {"width": 1280, "height": 860},
            accept_downloads=True,
            allowed_console_errors=allowed_console_errors,
        )
        requests_log: list[dict[str, str]] = []

        def _handle_benchmark_route(route_obj):
            url = route_obj.request.url
            qs = parse_qs(urlparse(url).query)
            game_id = (qs.get("gameId") or [""])[0]
            puzzle_num_str = (qs.get("puzzleNum") or ["0"])[0]
            requests_log.append({"url": url, "gameId": game_id, "puzzleNum": puzzle_num_str})
            if status != 200:
                route_obj.fulfill(
                    status=status,
                    content_type="application/json; charset=utf-8",
                    body=json.dumps({"status": "error", "message": "Internal error"}),
                )
                return
            payload = (
                payload_factory(game_id, int(puzzle_num_str) if puzzle_num_str.isdigit() else 0)
                if callable(payload_factory)
                else payload_factory
            )
            route_obj.fulfill(
                status=200,
                content_type="application/json; charset=utf-8",
                body=json.dumps(payload),
            )

        page.route(lambda url: "action=get_daily_benchmarks" in url, _handle_benchmark_route)
        page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
        if init_script:
            page.context.add_init_script(init_script)
        page.goto(self.url_for(rel_path), wait_until="networkidle")
        return page, guard, requests_log

    def test_daily_community_benchmarks_modal_en_es_and_club_connect_inversion(self):
        """#modal-community-benchmark renders localized ready stats on EN/ES and inverts club_connect percentiles."""
        en_es_cases = (
            (
                "en",
                "/games/top_transfers.html",
                "Today's Community",
                "412 players",
                "Community Win Rate",
                "Avg Score",
                "Your Rank",
            ),
            (
                "es",
                "/es/games/top_transfers.html",
                "Comunidad de Hoy",
                "412 jugadores",
                "% Victoria Global",
                "Media",
                "Tu Posición",
            ),
        )
        for (
            lang,
            route,
            expected_title,
            expected_players,
            expected_wr_label,
            expected_avg_label,
            expected_rank_label,
        ) in en_es_cases:
            with self.subTest(case="ready_modal", lang=lang, route=route):
                page, guard, requests_log = self._open_game_page_with_benchmark_mock(
                    route,
                    lambda gid, pnum: {
                        "status": "success",
                        "ready": True,
                        "gameId": gid,
                        "puzzleNum": pnum,
                        "sampleCount": 412,
                        "winRate": 68,
                        "avgScore": 6.4,
                        "maxScore": 10,
                        "scoreHistogram": {"10": 50, "8": 120, "6": 140, "4": 60, "0": 42},
                    },
                )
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
                            score: 8,
                            maxScore: 10,
                            lives: 3,
                            initialLives: 5,
                            streak: 2,
                            skipConfetti: true,
                        });
                    }"""
                )

                bench_el = page.locator("#modal-community-benchmark")
                bench_el.wait_for(state="visible", timeout=5000)
                bench_text = bench_el.text_content() or ""

                self.assertIn(expected_title, bench_text)
                self.assertIn(expected_players, bench_text)
                self.assertIn(expected_wr_label, bench_text)
                self.assertIn(expected_avg_label, bench_text)
                self.assertIn(expected_rank_label, bench_text)
                self.assertIn("68%", bench_text)
                self.assertIn("6.4/10", bench_text)
                self.assertIn("Top 27%", bench_text)
                self.assertEqual(len(requests_log), 1)

                self.assert_no_page_errors(guard, f"community benchmark modal ready ({lang})")

        # Verify club_connect inverted percentile: fewer guesses yield a smaller (better) Top X% rank.
        with self.subTest(case="club_connect_inverted_percentile"):
            cc_payload = lambda gid, pnum: {  # noqa: E731
                "status": "success",
                "ready": True,
                "gameId": gid,
                "puzzleNum": pnum,
                "sampleCount": 100,
                "winRate": 90,
                "avgScore": 2.9,
                "maxScore": 5,
                "scoreHistogram": {"1": 10, "2": 20, "3": 30, "4": 20, "5": 10, "0": 10},
            }
            ranks: dict[int, int] = {}
            for guess_count, expected_pct in ((1, 5), (5, 85)):
                page, guard, _ = self._open_game_page_with_benchmark_mock(
                    "/games/club_connect.html",
                    cc_payload,
                )
                page.wait_for_function("() => Boolean(window.FootyUI && window.FootyUI.FootyModal)")
                page.evaluate(
                    """(score) => {
                        const meta = window.FootyUI.getActiveGameMetadata();
                        const modal = new window.FootyUI.FootyModal({});
                        modal.show({
                            gameId: meta.gameId,
                            puzzleNum: meta.puzzleNum || 1,
                            won: true,
                            outcome: 'win',
                            score,
                            maxScore: 5,
                            lives: 5 - score,
                            initialLives: 5,
                            streak: 1,
                            skipConfetti: true,
                        });
                    }""",
                    guess_count,
                )
                bench_el = page.locator("#modal-community-benchmark")
                bench_el.wait_for(state="visible", timeout=5000)
                bench_text = bench_el.inner_text()
                match = re.search(r"Top\s+(\d+)%", bench_text)
                self.assertIsNotNone(match, f"Expected Top X% badge in: {bench_text!r}")
                pct = int(match.group(1))
                self.assertEqual(pct, expected_pct)
                ranks[guess_count] = pct
                self.assert_no_page_errors(
                    guard, f"club_connect inverted percentile ({guess_count})"
                )

            self.assertLess(
                ranks[1],
                ranks[5],
                "Fewer guesses in club_connect must yield a better (smaller) Top X% rank",
            )

    def test_daily_community_benchmarks_low_sample_and_http_500_fallback(self):
        """Low-sample responses show localized threshold copy; HTTP 500 keeps benchmark hidden silently."""
        low_sample_cases = (
            (
                "en",
                "/games/top_transfers.html",
                "Today's Community",
                "Community stats unlock after 20 daily plays.",
            ),
            (
                "es",
                "/es/games/top_transfers.html",
                "Comunidad de Hoy",
                "Las estadísticas globales se activan tras 20 partidas hoy.",
            ),
        )
        for lang, route, expected_title, expected_msg in low_sample_cases:
            with self.subTest(case="low_sample", lang=lang, route=route):
                page, guard, requests_log = self._open_game_page_with_benchmark_mock(
                    route,
                    lambda gid, pnum: {
                        "status": "success",
                        "ready": False,
                        "gameId": gid,
                        "puzzleNum": pnum,
                        "sampleCount": 7,
                        "minSample": 20,
                    },
                )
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
                            score: 8,
                            maxScore: 10,
                            lives: 3,
                            initialLives: 5,
                            streak: 1,
                            skipConfetti: true,
                        });
                    }"""
                )
                bench_el = page.locator("#modal-community-benchmark")
                bench_el.wait_for(state="visible", timeout=5000)
                bench_text = bench_el.text_content() or ""
                self.assertIn(expected_title, bench_text)
                self.assertIn(expected_msg, bench_text)
                self.assertEqual(len(requests_log), 1)
                self.assert_no_page_errors(guard, f"benchmark low-sample ({lang})")

        with self.subTest(case="http_500_silent_hide"):
            expected_http_500_console = re.compile(
                r"Failed to load resource: the server responded with a status of 500"
            )
            page, guard, requests_log = self._open_game_page_with_benchmark_mock(
                "/games/top_transfers.html",
                {},
                status=500,
                allowed_console_errors=(expected_http_500_console,),
            )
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
                        score: 8,
                        maxScore: 10,
                        lives: 3,
                        initialLives: 5,
                        streak: 1,
                        skipConfetti: true,
                    });
                }"""
            )
            page.locator("#result-modal").wait_for(state="visible", timeout=5000)
            page.wait_for_timeout(300)

            self.assertEqual(len(requests_log), 1)
            self.assertTrue(
                page.locator("#modal-community-benchmark").is_hidden(),
                "#modal-community-benchmark must remain hidden on HTTP 500",
            )
            self.assert_no_page_errors(guard, "benchmark HTTP 500 silent fallback")

    def test_stats_modal_benchmark_layouts_avg_marker_and_session_cache(self):
        """#stats-modal shows 2-col before play, reuses 5-min sessionStorage cache, and shows 3-col + avg marker after play."""
        route = "/games/top_transfers.html"
        page, guard, requests_log = self._open_game_page_with_benchmark_mock(
            route,
            lambda gid, pnum: {
                "status": "success",
                "ready": True,
                "gameId": gid,
                "puzzleNum": pnum,
                "sampleCount": 412,
                "winRate": 68,
                "avgScore": 6.4,
                "maxScore": 10,
                "scoreHistogram": {"10": 50, "8": 120, "6": 140, "4": 60, "0": 42},
            },
        )

        # 1. Before playing today: 2-column layout (.is-two-col), legend hidden, no avg marker, 1 fetch
        page.locator("#stats-btn").click()
        stats_modal = page.locator("#stats-modal")
        stats_modal.wait_for(state="visible", timeout=5000)

        stats_bench = page.locator("#stats-community-benchmark")
        stats_bench.wait_for(state="visible", timeout=5000)
        self.assertEqual(len(requests_log), 1)

        two_col_grid = stats_bench.locator(".fa-community-bench-grid.is-two-col")
        self.assertEqual(two_col_grid.count(), 1, "Unplayed stats modal must use .is-two-col grid")
        self.assertEqual(stats_bench.locator(".fa-community-bench-col").count(), 2)
        self.assertIn("68%", stats_bench.inner_text())
        self.assertIn("6.4/10", stats_bench.inner_text())
        self.assertNotIn("Top ", stats_bench.inner_text())
        self.assertTrue(page.locator("#stats-community-avg-legend").is_hidden())
        self.assertEqual(page.locator("#stats-bars-wrap .fa-stats-avg-marker").count(), 0)

        # Verify sessionStorage cache entry was written
        cache_keys = page.evaluate(
            "() => Object.keys(sessionStorage).filter((k) => k.startsWith('footy_daily_bench_v1_'))"
        )
        self.assertEqual(
            len(cache_keys),
            1,
            f"Expected one footy_daily_bench_v1_* sessionStorage key, found: {cache_keys}",
        )

        # 2. Close & reopen #stats-modal -> reuses 5-min sessionStorage cache (still 1 network fetch)
        page.locator("#stats-close-btn").click()
        stats_modal.wait_for(state="hidden", timeout=5000)
        page.locator("#stats-btn").click()
        stats_bench.wait_for(state="visible", timeout=5000)
        page.wait_for_timeout(200)
        self.assertEqual(
            len(requests_log),
            1,
            "Reopening #stats-modal within 5 minutes must reuse sessionStorage cache without a second fetch",
        )

        # 3. Record today's completed result -> 3-column layout, Top X%, legend + avg marker visible, still 1 fetch
        page.locator("#stats-close-btn").click()
        stats_modal.wait_for(state="hidden", timeout=5000)
        page.evaluate(
            """() => {
                const meta = window.FootyUI.getActiveGameMetadata();
                const puzzleNum = meta?.puzzleNum || 1;
                const todayUtc = new Date().toISOString().slice(0, 10);
                const storage = new window.FootyUI.FootyStorage('top_transfers');
                storage.recordResult(puzzleNum, true, 8, 10, false, 'win', {
                    solveTimeSec: 65,
                    puzzleDate: todayUtc,
                });
            }"""
        )

        page.locator("#stats-btn").click()
        stats_bench.wait_for(state="visible", timeout=5000)
        self.assertEqual(
            stats_bench.locator(".fa-community-bench-grid.is-two-col").count(),
            0,
            "Played stats modal must switch from 2-column to 3-column layout",
        )
        self.assertEqual(stats_bench.locator(".fa-community-bench-col").count(), 3)
        self.assertIn("Top 27%", stats_bench.inner_text())

        legend_el = page.locator("#stats-community-avg-legend")
        legend_el.wait_for(state="visible", timeout=5000)
        marker_el = page.locator("#stats-bars-wrap .fa-stats-avg-marker")
        self.assertEqual(
            marker_el.count(), 1, "Played stats modal must render .fa-stats-avg-marker"
        )
        self.assertEqual(
            len(requests_log),
            1,
            "Playing and reopening #stats-modal must continue reusing cached benchmark payload",
        )

        self.assert_no_page_errors(guard, "stats modal benchmark layouts, avg marker & cache")

    def test_archive_and_league_routes_gate_stats_benchmark_fetch(self):
        """Opening #stats-modal on archive or league routes fires zero get_daily_benchmarks requests."""
        gated_routes = (
            ("archive_route", "/games/top_transfers_d1.html"),
            ("league_route", "/leagues/premier-league/top-transfers/index.html"),
        )
        for label, route in gated_routes:
            with self.subTest(route_kind=label, route=route):
                page, guard, requests_log = self._open_game_page_with_benchmark_mock(
                    route,
                    lambda gid, pnum: {
                        "status": "success",
                        "ready": True,
                        "gameId": gid,
                        "puzzleNum": pnum,
                        "sampleCount": 412,
                        "winRate": 68,
                        "avgScore": 6.4,
                        "maxScore": 10,
                        "scoreHistogram": {"10": 50, "8": 120, "6": 140, "4": 60, "0": 42},
                    },
                )

                stats_btn = page.locator("#stats-btn")
                stats_btn.wait_for(state="visible", timeout=5000)
                stats_btn.click()

                stats_modal = page.locator("#stats-modal")
                stats_modal.wait_for(state="visible", timeout=5000)
                page.wait_for_timeout(300)

                self.assertEqual(
                    len(requests_log),
                    0,
                    f"{route}: opening #stats-modal must fire zero action=get_daily_benchmarks requests",
                )
                self.assertTrue(
                    page.locator("#stats-community-benchmark").is_hidden(),
                    f"{route}: #stats-community-benchmark must stay hidden",
                )

                self.assert_no_page_errors(guard, f"benchmark gate ({label})")

    def test_pre_modal_rarity_badge_computed_styles_across_open_answer_modes(self):
        """All 4 open-answer modes render styled .fa-pick-rarity-badge pills before any modal opens."""
        mode_cases = (
            (
                "passport_fc",
                "/games/passport_fc.html",
                """() => {
                    const g = typeof DAILY_PASSPORT_GAME !== 'undefined' ? DAILY_PASSPORT_GAME : window.DAILY_PASSPORT_GAME;
                    return g?.steps?.[0]?.valid_players?.[0] || null;
                }""",
            ),
            (
                "player_chain",
                "/games/player_chain.html",
                """async () => {
                    const g = typeof DAILY_CHAIN_GAME !== 'undefined' ? DAILY_CHAIN_GAME : window.DAILY_CHAIN_GAME;
                    const s = g?.steps?.[0];
                    if (!s) return null;
                    if (s.valid_players?.[0]) return s.valid_players[0];
                    if (s.valid_names_no_id?.[0]) return s.valid_names_no_id[0];
                    if (s.rarity_benchmarks?.mostPopular?.name) return s.rarity_benchmarks.mostPopular.name;
                    const pool = s.valid_names_pool;
                    const id = typeof pool === 'string' ? pool : pool?.id;
                    if (!id) return null;
                    const v = typeof pool === 'object' && pool ? pool.v || pool.hash || '' : '';
                    const url = `/games/pools/${encodeURIComponent(id)}.json${v ? '?v=' + encodeURIComponent(v) : ''}`;
                    const res = await fetch(url);
                    if (!res.ok) return null;
                    const payload = await res.json();
                    return (Array.isArray(payload) ? payload[0] : payload?.names?.[0]) || null;
                }""",
            ),
            (
                "this_and_that",
                "/games/this_and_that.html",
                """() => {
                    const g = typeof DAILY_THISANDTHAT_GAME !== 'undefined' ? DAILY_THISANDTHAT_GAME : window.DAILY_THISANDTHAT_GAME;
                    return g?.answer_names?.[0] || null;
                }""",
            ),
            (
                "anyone_but",
                "/games/anyone_but.html",
                """() => {
                    const g = typeof DAILY_ANYONEBUT_GAME !== 'undefined' ? DAILY_ANYONEBUT_GAME : window.DAILY_ANYONEBUT_GAME;
                    const tbl = g?.tables?.[0];
                    if (!tbl?.answers?.length) return null;
                    const banned = new Set((tbl.banned || []).map((b) => String(b).toLowerCase()));
                    return tbl.answers.find((a) => !banned.has(String(a).toLowerCase())) || tbl.answers[0];
                }""",
            ),
        )

        for mode, route, answer_js in mode_cases:
            with self.subTest(mode=mode, route=route):
                page, guard = self._open_game_page(route)
                answer = page.evaluate(answer_js)
                self.assertTrue(answer, f"{route}: expected a valid initial answer for {mode}")

                guess_input = page.locator("#guess-input")
                guess_input.wait_for(state="visible", timeout=5000)
                guess_input.fill(answer)
                page.keyboard.press("Enter")

                badge = page.locator(".fa-pick-rarity-badge").first
                badge.wait_for(state="visible", timeout=5000)

                metrics = page.evaluate(
                    """() => {
                        const el = document.querySelector('.fa-pick-rarity-badge');
                        const cs = getComputedStyle(el);
                        const rootPickBg = getComputedStyle(document.documentElement)
                            .getPropertyValue('--fa-rarity-pick-bg')
                            .trim();
                        const probe = document.createElement('span');
                        probe.className = 'fa-pick-rarity-badge fa-pick-rarity-badge--pick';
                        probe.textContent = '25';
                        document.body.appendChild(probe);
                        const probeCs = getComputedStyle(probe);
                        const probeDisplay = probeCs.display;
                        probe.remove();
                        return {
                            display: cs.display,
                            probeDisplay,
                            bg: cs.backgroundColor,
                            borderTopWidth: cs.borderTopWidth,
                            borderRadius: cs.borderRadius,
                            rootPickBg,
                        };
                    }"""
                )
                self.assertIn(
                    metrics["display"],
                    ("inline-flex", "flex"),
                    f"{route}: expected flex/inline-flex display on in-game badge, got {metrics}",
                )
                self.assertEqual(
                    metrics["probeDisplay"],
                    "inline-flex",
                    f"{route}: standalone .fa-pick-rarity-badge must compute display: inline-flex",
                )
                self.assertNotIn(
                    metrics["bg"],
                    ("", "transparent", "rgba(0, 0, 0, 0)"),
                    f"{route}: badge backgroundColor must be non-transparent, got {metrics}",
                )
                self.assertEqual(metrics["borderTopWidth"], "1px", f"{route}: {metrics}")
                self.assertEqual(metrics["borderRadius"], "4px", f"{route}: {metrics}")
                self.assertTrue(
                    bool(metrics["rootPickBg"]),
                    f"{route}: --fa-rarity-pick-bg token must be non-empty before modal open",
                )

                if mode == "passport_fc":
                    for theme, contrast, expected_token in (
                        ("dark", None, "#0f172a"),
                        (None, "high", "#fff7ed"),
                        ("dark", "high", "#18110c"),
                    ):
                        theme_metrics = page.evaluate(
                            """([theme, contrast]) => {
                                const root = document.documentElement;
                                if (theme) root.setAttribute('data-theme', theme);
                                else root.removeAttribute('data-theme');
                                if (contrast) root.setAttribute('data-contrast', contrast);
                                else root.removeAttribute('data-contrast');
                                const el = document.querySelector('.fa-pick-rarity-badge');
                                return {
                                    token: getComputedStyle(root)
                                        .getPropertyValue('--fa-rarity-pick-bg')
                                        .trim(),
                                    bg: getComputedStyle(el).backgroundColor,
                                };
                            }""",
                            [theme, contrast],
                        )
                        self.assertEqual(
                            theme_metrics["token"].lower(),
                            expected_token,
                            f"Expected --fa-rarity-pick-bg={expected_token} for theme={theme}, contrast={contrast}",
                        )
                        self.assertNotIn(
                            theme_metrics["bg"],
                            ("", "transparent", "rgba(0, 0, 0, 0)"),
                        )

                self.assert_no_page_errors(guard, f"pre-modal rarity badge ({mode})")

    def test_daily_open_answer_modal_live_rarity_hydration(self):
        """Daily open-answer result modal upgrades #modal-rarity-row to live percentages on ready slotPicks."""
        page, guard, requests_log = self._open_game_page_with_benchmark_mock(
            "/games/passport_fc.html",
            lambda gid, pnum: {
                "status": "success",
                "ready": True,
                "gameId": gid,
                "puzzleNum": pnum,
                "sampleCount": 184,
                "winRate": 72,
                "avgScore": 3.2,
                "maxScore": 4,
                "scoreHistogram": {"4": 80, "3": 60, "2": 30, "1": 10, "0": 4},
                "slotPicks": {
                    "0": {
                        "total": 184,
                        "top": {"name": "David Silva", "pct": 68},
                        "rates": {"Carlos Soler": 7, "David Silva": 68},
                    },
                    "1": {
                        "total": 184,
                        "top": {"name": "Ferran Torres", "pct": 52},
                        "rates": {"Rodrigo": 24, "Ferran Torres": 52},
                    },
                },
            },
        )
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyModal && window.FootyEngineKit)"
        )
        page.evaluate(
            """() => {
                const meta = window.FootyUI.getActiveGameMetadata();
                const kit = window.FootyEngineKit;
                const summary = kit.computeRaritySummary(
                    [
                        { label: 'Step 1', name: 'Carlos Soler', weight: 35, solved: true },
                        { label: 'Step 2', name: 'Rodrigo', weight: 50, solved: true },
                    ],
                    2
                );
                const modal = new window.FootyUI.FootyModal({});
                modal.show({
                    gameId: meta.gameId || 'passport_fc',
                    puzzleNum: meta.puzzleNum || 1,
                    won: true,
                    outcome: 'win',
                    score: 2,
                    maxScore: 2,
                    totalSlots: 2,
                    lives: 5,
                    initialLives: 5,
                    streak: 2,
                    skipConfetti: true,
                    ...summary,
                });
            }"""
        )

        page.locator('#modal-rarity-row[data-rarity-source="live"]').wait_for(
            state="visible", timeout=5000
        )
        status_text = page.locator("#modal-rarity-status").inner_text()
        self.assertIn("184", status_text)
        breakdown_text = page.locator("#modal-rarity-breakdown").text_content() or ""
        self.assertIn("%", breakdown_text)
        self.assertEqual(len(requests_log), 1)
        self.assert_no_page_errors(guard, "daily open-answer live rarity hydration")

    def test_non_daily_routes_gate_benchmarks_and_show_static_rarity_copy_en_es(self):
        """Archive (_d1), Permalink (_p1), and League (?league=) modals skip benchmark fetches and hide 20-play unlock copy."""
        cases = (
            ("archive_en", "/games/passport_fc_d1.html", None, "Estimated rarity", "20 plays"),
            ("archive_es", "/es/games/passport_fc_d1.html", None, "Rareza estimada", "20 partidas"),
            (
                "permalink_en",
                "/games/passport_fc_p1.html",
                "/games/passport_fc.html",
                "Estimated rarity",
                "20 plays",
            ),
            (
                "permalink_es",
                "/es/games/passport_fc_p1.html",
                "/es/games/passport_fc.html",
                "Rareza estimada",
                "20 partidas",
            ),
            (
                "league_en",
                "/games/passport_fc.html?league=premier-league",
                None,
                "Estimated rarity",
                "20 plays",
            ),
            (
                "league_es",
                "/es/games/passport_fc.html?league=premier-league",
                None,
                "Rareza estimada",
                "20 partidas",
            ),
        )
        for label, route, rewrite_source, expected_text, forbidden_text in cases:
            with self.subTest(case=label, route=route):
                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 860})
                page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
                requests_log: list[str] = []

                def _mock_bench(r, _log=requests_log):
                    _log.append(r.request.url)
                    r.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps({"status": "success", "ready": True, "sampleCount": 99}),
                    )

                page.route("**/exec?*action=get_daily_benchmarks*", _mock_bench)
                if rewrite_source:
                    src_html = (REPO_ROOT / rewrite_source.lstrip("/")).read_text(encoding="utf-8")

                    def _fulfill_permalink(r, _req=None, html=src_html):
                        r.fulfill(
                            status=200,
                            content_type="text/html; charset=utf-8",
                            body=html,
                        )

                    page.route(f"**{route}", _fulfill_permalink)
                    page.route(
                        "**/games/puzzles/passport_fc/p1.json*",
                        lambda r: r.fulfill(
                            status=200,
                            content_type="application/json",
                            body=json.dumps({"puzzleNum": 1, "puzzleId": 1}),
                        ),
                    )

                page.goto(self.url_for(route), wait_until="networkidle")
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal && window.FootyEngineKit)"
                )
                if "league=" in route:
                    page.wait_for_function(
                        "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
                        timeout=10000,
                    )

                page.evaluate(
                    """() => {
                        const kit = window.FootyEngineKit;
                        const summary = kit.computeRaritySummary(
                            [{ label: 'Step 1', name: 'Carlos Soler', weight: 25, solved: true }],
                            1
                        );
                        const modal = new window.FootyUI.FootyModal({});
                        modal.show({
                            gameId: 'passport_fc',
                            puzzleNum: 1,
                            won: true,
                            outcome: 'win',
                            score: 1,
                            maxScore: 1,
                            lives: 5,
                            initialLives: 5,
                            streak: 1,
                            skipConfetti: true,
                            ...summary,
                        });
                    }"""
                )
                status_el = page.locator("#modal-rarity-status")
                status_el.wait_for(state="visible", timeout=5000)
                page.wait_for_timeout(250)

                status_text = status_el.inner_text().strip()
                self.assertEqual(
                    len(requests_log),
                    0,
                    f"{route}: non-daily modal must fire zero get_daily_benchmarks requests",
                )
                self.assertEqual(status_text, expected_text, f"{route}: got {status_text!r}")
                self.assertNotIn(forbidden_text, status_text)
                self.assert_no_page_errors(guard, f"non-daily rarity gating ({label})")

    def test_lazy_css_injection_applies_computed_styles_on_modals(self):
        """Opening settings and result modals injects lazy CSS via adoptedStyleSheets and applies computed styles."""
        page, guard = self._open_game_page("/games/passport_fc.html")

        # 1. Open settings modal and verify lazy CSS injection + computed layout
        page.locator("#fa-settings-btn").click()
        settings_modal = page.locator("#fa-settings-modal")
        settings_modal.wait_for(state="visible", timeout=5000)
        settings_metrics = page.evaluate(
            """() => {
                const closeBtn = document.querySelector('#fa-settings-close-btn');
                const cs = closeBtn ? getComputedStyle(closeBtn) : null;
                return {
                    adoptedCount: document.adoptedStyleSheets.length,
                    closeDisplay: cs ? cs.display : '',
                };
            }"""
        )
        self.assertGreater(
            settings_metrics["adoptedCount"],
            0,
            "Settings modal must inject lazy CSS via document.adoptedStyleSheets",
        )
        self.assertIn(settings_metrics["closeDisplay"], ("inline-flex", "flex"))
        page.locator("#fa-settings-close-btn").click()
        settings_modal.wait_for(state="hidden", timeout=5000)

        # 2. Open result modal and verify modals.css lazy rules apply computed styles
        page.evaluate(
            """() => {
                const kit = window.FootyEngineKit;
                const summary = kit.computeRaritySummary(
                    [{ label: 'Step 1', name: 'Carlos Soler', weight: 25, solved: true }],
                    1
                );
                const modal = new window.FootyUI.FootyModal({});
                modal.show({
                    gameId: 'passport_fc',
                    puzzleNum: 1,
                    won: true,
                    outcome: 'win',
                    score: 1,
                    maxScore: 1,
                    lives: 5,
                    initialLives: 5,
                    streak: 1,
                    skipConfetti: true,
                    ...summary,
                });
            }"""
        )
        page.locator("#modal-rarity-status").wait_for(state="visible", timeout=5000)
        modal_metrics = page.evaluate(
            """() => {
                const statusEl = document.getElementById('modal-rarity-status');
                const closeBtn = document.getElementById('modal-close-btn');
                const statusCs = getComputedStyle(statusEl);
                const closeCs = getComputedStyle(closeBtn);
                return {
                    adoptedCount: document.adoptedStyleSheets.length,
                    statusDisplay: statusCs.display,
                    closeMinWidth: closeCs.minWidth,
                    closeMinHeight: closeCs.minHeight,
                };
            }"""
        )
        self.assertGreater(
            modal_metrics["adoptedCount"],
            1,
            "Result modal must inject lazy modal CSS via document.adoptedStyleSheets",
        )
        self.assertEqual(modal_metrics["statusDisplay"], "inline-flex")
        self.assertEqual(modal_metrics["closeMinWidth"], "44px")
        self.assertEqual(modal_metrics["closeMinHeight"], "44px")
        self.assert_no_page_errors(guard, "lazy modal CSS injection")

    def _assert_no_horizontal_overflow(self, page, context: str) -> None:
        metrics = page.evaluate(
            """() => ({
                scrollWidth: document.documentElement.scrollWidth,
                clientWidth: document.documentElement.clientWidth,
            })"""
        )
        self.assertLessEqual(
            metrics["scrollWidth"],
            metrics["clientWidth"],
            f"[{context}] Horizontal overflow detected: scrollWidth={metrics['scrollWidth']} > clientWidth={metrics['clientWidth']}",
        )

    def _seed_all_daily_games_completed(self, page) -> dict[str, int]:
        """Seed all 12 daily games as won today in localStorage via FootyStorage."""
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyStorage && window.FootyUI.FootyDailyProgress)"
        )
        return page.evaluate(
            """() => {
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
                const snapAfter = ui.FootyDailyProgress.getSnapshot({ context: 'game' });
                return {
                    completed: snapAfter.completed,
                    total: snapAfter.total,
                    allCompleted: snapAfter.allCompleted ? 1 : 0,
                };
            }"""
        )

    def test_daily_sweep_scorecard_share_ctas_and_archive_suppression_mobile_en_es(self):
        """14/14 Daily Sweep elevates inline scorecard CTAs above the fold on mobile EN/ES/PT, exports a 1080x1080 PNG, and suppresses CTAs on _d1 archive routes."""
        cases = (
            ("en", "/games/played_with.html", "/games/played_with_d1.html", "14/14"),
            ("es", "/es/games/played_with.html", "/es/games/played_with_d1.html", "14/14"),
            ("pt", "/pt/games/played_with.html", "/pt/games/played_with_d1.html", "14/14"),
        )
        expected_scorecard_fragments = {
            "pt": (
                "Placar Diário Playmaker",
                "14/14 Concluídos",
                "playmaker.best/pt/?",
            ),
        }
        for lang, daily_route, archive_route, expected_ratio in cases:
            with self.subTest(kind="daily_sweep", lang=lang, route=daily_route):
                page, guard = self._open_game_page(daily_route, viewport=MOBILE_VIEWPORT)
                seeded = self._seed_all_daily_games_completed(page)
                self.assertEqual(
                    seeded["completed"], 14, f"{daily_route}: expected 14 completed games"
                )
                self.assertEqual(
                    seeded["total"], 14, f"{daily_route}: expected 14 total daily games"
                )
                self.assertEqual(seeded["allCompleted"], 1)

                page.evaluate(
                    """() => {
                        const meta = window.FootyUI.getActiveGameMetadata();
                        const modal = new window.FootyUI.FootyModal({});
                        modal.show({
                            gameId: meta.gameId || 'played_with',
                            puzzleNum: meta.puzzleNum || 10,
                            won: true,
                            outcome: 'win',
                            score: 5,
                            maxScore: 5,
                            lives: 4,
                            initialLives: 5,
                            streak: 3,
                            arcadeStreak: 3,
                            skipConfetti: true,
                        });
                    }"""
                )

                page.locator("#result-modal").wait_for(state="visible", timeout=5000)
                sweep_progress = page.locator("#fa-modal-daily-progress.is-daily-sweep")
                share_text_btn = page.locator("#fa-modal-share-scorecard-btn")
                share_img_btn = page.locator("#fa-modal-share-scorecard-image-btn")

                sweep_progress.wait_for(state="visible", timeout=5000)
                share_text_btn.wait_for(state="visible", timeout=5000)
                share_img_btn.wait_for(state="visible", timeout=5000)

                # Both inline 12/12 scorecard CTAs must sit visibly above the 844px mobile fold.
                for selector, loc in (
                    ("#fa-modal-share-scorecard-btn", share_text_btn),
                    ("#fa-modal-share-scorecard-image-btn", share_img_btn),
                ):
                    box = loc.bounding_box()
                    self.assertIsNotNone(box, f"{daily_route}: {selector} must have a bounding box")
                    self.assertGreaterEqual(
                        box["y"], 0, f"{daily_route}: {selector} clipped above viewport"
                    )
                    self.assertLessEqual(
                        box["y"] + box["height"],
                        MOBILE_VIEWPORT["height"],
                        f"{daily_route}: {selector} bottom ({box['y'] + box['height']:.1f}) exceeds mobile fold {MOBILE_VIEWPORT['height']}",
                    )

                self._assert_no_horizontal_overflow(page, f"12/12 daily sweep modal ({lang})")

                # Verify the lazy daily-scorecard-share chunk loads with HTTP 200 and builds 12/12 copy.
                with page.expect_response(
                    lambda resp: (
                        "/games/chunks/daily-scorecard-share-" in resp.url
                        and resp.url.endswith(".js")
                    ),
                    timeout=10000,
                ) as dsc_resp_info:
                    scorecard_text = page.evaluate(
                        "(lang) => window.FootyUI.buildDailyScorecardText({ lang })",
                        lang,
                    )
                self.assertEqual(
                    dsc_resp_info.value.status,
                    200,
                    f"{daily_route}: daily-scorecard-share chunk must return HTTP 200",
                )
                self.assertIn(expected_ratio, scorecard_text)
                if lang == "pt":
                    self.assertIn(
                        "COMPARTILHAR PLACAR DIÁRIO",
                        share_text_btn.inner_text().strip().upper(),
                    )
                for fragment in expected_scorecard_fragments.get(lang, ()):
                    self.assertIn(fragment, scorecard_text)

                # Clicking #fa-modal-share-scorecard-image-btn loads footy-scorecard-image.min.js cleanly
                # and downloads a valid 1080x1080 PNG.
                with page.expect_response(
                    lambda resp: "/games/footy-scorecard-image.min.js" in resp.url,
                    timeout=10000,
                ) as img_mod_resp_info:
                    trigger_and_verify_scorecard_png_download(
                        page,
                        "#fa-modal-share-scorecard-image-btn",
                        expect_chunk_load=False,
                        context=f"12/12 daily sweep PNG ({lang})",
                    )
                self.assertEqual(
                    img_mod_resp_info.value.status,
                    200,
                    f"{daily_route}: footy-scorecard-image.min.js must return HTTP 200",
                )

                self._assert_no_horizontal_overflow(page, f"12/12 daily sweep after PNG ({lang})")
                self.assert_no_page_errors(guard, f"12/12 daily sweep mobile ({lang})")

            with self.subTest(kind="archive_suppression", lang=lang, route=archive_route):
                page, guard = self._open_game_page(archive_route, viewport=MOBILE_VIEWPORT)
                seeded = self._seed_all_daily_games_completed(page)
                self.assertEqual(seeded["allCompleted"], 1)

                page.evaluate(
                    """() => {
                        const meta = window.FootyUI.getActiveGameMetadata();
                        const modal = new window.FootyUI.FootyModal({});
                        modal.show({
                            gameId: meta.gameId || 'played_with',
                            puzzleNum: meta.puzzleNum || 9,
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
                    }"""
                )

                page.locator("#result-modal").wait_for(state="visible", timeout=5000)
                page.locator("#fa-modal-all-done-cta").wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    page.locator("#fa-modal-share-scorecard-btn").count(),
                    0,
                    f"{archive_route}: archive modal must suppress #fa-modal-share-scorecard-btn",
                )
                self.assertEqual(
                    page.locator("#fa-modal-share-scorecard-image-btn").count(),
                    0,
                    f"{archive_route}: archive modal must suppress #fa-modal-share-scorecard-image-btn",
                )
                self._assert_no_horizontal_overflow(page, f"archive 12/12 suppression ({lang})")
                self.assert_no_page_errors(guard, f"archive 12/12 suppression ({lang})")

    def test_modal_action_zone_order_and_unified_milestone_banner_mobile_en_es(self):
        """#fa-modal-action-zone sits strictly above #modal-arcade-streak-row and #modal-rarity-row, with unified milestone banner and zero legacy nodes."""
        cases = (
            ("en", "/games/passport_fc.html"),
            ("es", "/es/games/passport_fc.html"),
        )
        for lang, route in cases:
            with self.subTest(lang=lang, route=route):
                page, guard, _ = self._open_game_page_with_benchmark_mock(
                    route,
                    lambda gid, pnum: {
                        "status": "success",
                        "ready": False,
                        "gameId": gid,
                        "puzzleNum": pnum,
                        "sampleCount": 5,
                        "minSample": 20,
                    },
                    viewport=MOBILE_VIEWPORT,
                )
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal && window.FootyEngineKit)"
                )

                page.evaluate(
                    """() => {
                        const meta = window.FootyUI.getActiveGameMetadata();
                        const kit = window.FootyEngineKit;
                        const summary = kit.computeRaritySummary(
                            [
                                { label: 'Step 1', name: 'Carlos Soler', weight: 35, solved: true },
                                { label: 'Step 2', name: 'Rodrigo', weight: 50, solved: true },
                            ],
                            2
                        );
                        const modal = new window.FootyUI.FootyModal({});
                        modal.show({
                            gameId: meta.gameId || 'passport_fc',
                            puzzleNum: meta.puzzleNum || 1,
                            won: true,
                            outcome: 'win',
                            score: 2,
                            maxScore: 2,
                            totalSlots: 2,
                            lives: 5,
                            initialLives: 5,
                            streak: 7,
                            arcadeStreak: 7,
                            arcadeStreakMilestone: 7,
                            skipConfetti: true,
                            ...summary,
                        });
                    }"""
                )

                emoji_preview = page.locator("#modal-emoji-preview")
                action_zone = page.locator("#fa-modal-action-zone")
                secondary_drawer = page.locator("#fa-modal-secondary-drawer")
                arcade_row = page.locator("#modal-arcade-streak-row")
                rarity_row = page.locator("#modal-rarity-row")
                milestone_banner = page.locator(
                    '#fa-modal-action-zone #fa-modal-milestone-banner[data-milestone-tier="7"]'
                )

                emoji_preview.wait_for(state="visible", timeout=5000)
                action_zone.wait_for(state="visible", timeout=5000)
                rarity_row.wait_for(state="visible", timeout=5000)
                milestone_banner.wait_for(state="visible", timeout=5000)
                self.assertFalse(
                    secondary_drawer.evaluate("el => el.open"),
                    f"{route}: #fa-modal-secondary-drawer must start collapsed by default",
                )

                # Wait for #result-modal .fa-modal-card's entrance animation (fa-modal-card-in:
                # scale(0.9) translateY(20px) -> none) to finish, then read all rects in a single
                # synchronous frame so consecutive CDP calls cannot straddle an upward slide frame.
                page.evaluate(
                    """async () => {
                        const card = document.querySelector('#result-modal .fa-modal-card');
                        if (card && typeof card.getAnimations === 'function') {
                            await Promise.all(
                                card.getAnimations().map((anim) => anim.finished.catch(() => {}))
                            );
                        }
                    }"""
                )
                boxes = page.evaluate(
                    """() => {
                        const rectOf = (sel) => {
                            const el = document.querySelector(sel);
                            if (!el) return null;
                            const r = el.getBoundingClientRect();
                            return { x: r.x, y: r.y, width: r.width, height: r.height };
                        };
                        return {
                            emoji: rectOf('#modal-emoji-preview'),
                            action: rectOf('#fa-modal-action-zone'),
                            rarity: rectOf('#modal-rarity-row'),
                        };
                    }"""
                )
                emoji_box = boxes["emoji"]
                action_box = boxes["action"]
                rarity_box = boxes["rarity"]
                self.assertIsNotNone(emoji_box)
                self.assertIsNotNone(action_box)
                self.assertIsNotNone(rarity_box)

                self.assertLessEqual(
                    emoji_box["y"] + emoji_box["height"],
                    action_box["y"] + 1,
                    f"{route}: #modal-emoji-preview must sit strictly above #fa-modal-action-zone "
                    f"(emoji bottom={emoji_box['y'] + emoji_box['height']:.1f}, action top={action_box['y']:.1f})",
                )
                self.assertLessEqual(
                    action_box["y"] + action_box["height"],
                    rarity_box["y"] + 1,
                    f"{route}: #fa-modal-action-zone must sit strictly above #modal-rarity-row "
                    f"(action bottom={action_box['y'] + action_box['height']:.1f}, rarity top={rarity_box['y']:.1f})",
                )

                page.locator("#fa-modal-secondary-summary").click()
                arcade_row.wait_for(state="visible", timeout=5000)
                boxes_after = page.evaluate(
                    """() => {
                        const rectOf = (sel) => {
                            const el = document.querySelector(sel);
                            if (!el) return null;
                            const r = el.getBoundingClientRect();
                            return { x: r.x, y: r.y, width: r.width, height: r.height };
                        };
                        return {
                            action: rectOf('#fa-modal-action-zone'),
                            arcade: rectOf('#modal-arcade-streak-row'),
                        };
                    }"""
                )
                action_box_after = boxes_after["action"]
                arcade_box = boxes_after["arcade"]
                self.assertIsNotNone(action_box_after)
                self.assertIsNotNone(arcade_box)
                self.assertLessEqual(
                    action_box_after["y"] + action_box_after["height"],
                    arcade_box["y"] + 1,
                    f"{route}: #fa-modal-action-zone must sit strictly above #modal-arcade-streak-row "
                    f"(action bottom={action_box_after['y'] + action_box_after['height']:.1f}, arcade top={arcade_box['y']:.1f})",
                )

                self.assertEqual(
                    milestone_banner.count(),
                    1,
                    f"{route}: expected unified #fa-modal-milestone-banner[data-milestone-tier='7'] inside #fa-modal-action-zone",
                )
                self.assertEqual(
                    page.locator("#modal-streak-milestone").count(),
                    0,
                    f"{route}: legacy #modal-streak-milestone nodes must not exist in DOM",
                )

                self._assert_no_horizontal_overflow(page, f"modal action-zone hierarchy ({lang})")
                self.assert_no_page_errors(guard, f"modal action-zone hierarchy ({lang})")

    def test_open_png_preview_live_rarity_refresh_and_light_theme_tokens_mobile_en_es(self):
        """Deferred slotPicks hydration refreshes an open #fa-png-preview-sheet via pngPreviewSeq and renders light-theme WCAG tokens at 1080x1080."""
        cases = (
            ("en", "/games/passport_fc.html"),
            ("es", "/es/games/passport_fc.html"),
        )
        deferred_fetch_and_light_theme_script = """
        localStorage.setItem(
          'footy_v2_display_prefs',
          JSON.stringify({ theme: 'light', contrast: 'default', sound: 'on' })
        );
        (() => {
          const origFetch = window.fetch.bind(window);
          let releaseFn = null;
          const gate = new Promise((resolve) => {
            releaseFn = resolve;
          });
          window.__benchmarkFetchPending = false;
          window.__releaseBenchmarkFetch = () => {
            if (releaseFn) {
              const fn = releaseFn;
              releaseFn = null;
              fn();
            }
          };
          window.fetch = (input, init) => {
            const url = typeof input === 'string' ? input : input?.url || '';
            if (url.includes('action=get_daily_benchmarks')) {
              window.__benchmarkFetchPending = true;
              return gate.then(() => origFetch(input, init));
            }
            return origFetch(input, init);
          };
        })();
        """
        expected_light_tokens = {
            "pillTextWin": "#06120c",
            "pillTextPartial": "#06120c",
            "pillTextLoss": "#06120c",
            "statusWinText": "#047857",
            "statusPartialText": "#854d0e",
            "statusLossText": "#b91c1c",
            "rarityBg": "rgba(99, 102, 241, 0.12)",
            "rarityBorder": "#6366f1",
            "rarityText": "#4338ca",
            "streakBg": "rgba(245, 158, 11, 0.15)",
            "streakText": "#b45309",
        }

        for lang, route in cases:
            with self.subTest(lang=lang, route=route):
                page, guard, requests_log = self._open_game_page_with_benchmark_mock(
                    route,
                    lambda gid, pnum: {
                        "status": "success",
                        "ready": True,
                        "gameId": gid,
                        "puzzleNum": pnum,
                        "sampleCount": 184,
                        "winRate": 72,
                        "avgScore": 3.2,
                        "maxScore": 4,
                        "scoreHistogram": {"4": 80, "3": 60, "2": 30, "1": 10, "0": 4},
                        "slotPicks": {
                            "0": {
                                "total": 184,
                                "top": {"name": "David Silva", "pct": 68},
                                "rates": {"Carlos Soler": 7, "David Silva": 68},
                            },
                            "1": {
                                "total": 184,
                                "top": {"name": "Ferran Torres", "pct": 52},
                                "rates": {"Rodrigo": 24, "Ferran Torres": 52},
                            },
                        },
                    },
                    viewport=MOBILE_VIEWPORT,
                    init_script=deferred_fetch_and_light_theme_script,
                )
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal && window.FootyEngineKit)"
                )

                # Confirm light-theme mode is active on the document root.
                self.assertEqual(
                    page.evaluate("() => document.documentElement.getAttribute('data-theme')"),
                    "light",
                    f"{route}: expected data-theme='light'",
                )

                page.evaluate(
                    """() => {
                        const meta = window.FootyUI.getActiveGameMetadata();
                        const kit = window.FootyEngineKit;
                        const summary = kit.computeRaritySummary(
                            [
                                { label: 'Step 1', name: 'Carlos Soler', weight: 35, solved: true },
                                { label: 'Step 2', name: 'Rodrigo', weight: 50, solved: true },
                            ],
                            2
                        );
                        const modal = new window.FootyUI.FootyModal({});
                        modal.show({
                            gameId: meta.gameId || 'passport_fc',
                            puzzleNum: meta.puzzleNum || 1,
                            won: true,
                            outcome: 'win',
                            score: 2,
                            maxScore: 2,
                            totalSlots: 2,
                            lives: 5,
                            initialLives: 5,
                            streak: 2,
                            skipConfetti: true,
                            ...summary,
                        });
                    }"""
                )

                page.wait_for_function(
                    "() => window.__benchmarkFetchPending === true", timeout=5000
                )
                self.assertEqual(
                    len(requests_log),
                    0,
                    f"{route}: benchmark response should still be held before opening PNG preview",
                )

                # Open #fa-png-preview-sheet while benchmark response is still held.
                with page.expect_response(
                    lambda resp: (
                        "/games/chunks/scorecard-image-" in resp.url and resp.url.endswith(".js")
                    ),
                    timeout=10000,
                ) as chunk_resp_info:
                    page.locator("#modal-image-btn").click()
                self.assertEqual(chunk_resp_info.value.status, 200)

                preview_img = page.locator("#fa-png-preview-sheet .fa-png-preview-img")
                preview_img.wait_for(state="visible", timeout=5000)
                initial_src = preview_img.get_attribute("src") or ""
                self.assertTrue(
                    initial_src.startswith("data:image/png;base64,"),
                    f"{route}: expected initial PNG data URL, got {initial_src[:40]!r}",
                )
                assert_valid_png_bytes(
                    base64.b64decode(initial_src.split(",", 1)[1]),
                    expected_width=1080,
                    expected_height=1080,
                    context=f"initial light-theme PNG preview ({lang})",
                )

                # Release the held benchmark fetch with live slotPicks and verify pngPreviewSeq refreshes the open preview.
                page.evaluate("() => window.__releaseBenchmarkFetch()")
                page.locator('#modal-rarity-row[data-rarity-source="live"]').wait_for(
                    state="visible", timeout=5000
                )
                page.wait_for_function(
                    """(prevSrc) => {
                        const img = document.querySelector('#fa-png-preview-sheet .fa-png-preview-img');
                        const src = img?.getAttribute('src') || '';
                        return src.startsWith('data:image/png;base64,') && src !== prevSrc;
                    }""",
                    arg=initial_src,
                    timeout=5000,
                )

                refreshed_src = preview_img.get_attribute("src") or ""
                self.assertNotEqual(
                    refreshed_src,
                    initial_src,
                    f"{route}: open #fa-png-preview-sheet must refresh its PNG data URL after live rarity arrives",
                )
                assert_valid_png_bytes(
                    base64.b64decode(refreshed_src.split(",", 1)[1]),
                    expected_width=1080,
                    expected_height=1080,
                    context=f"refreshed live-rarity PNG preview ({lang})",
                )
                self.assertEqual(len(requests_log), 1)

                # Verify light-theme WCAG contrast palette tokens from scorecard-image.js and light canvas pixels.
                light_check = page.evaluate(
                    """async (dataUrl) => {
                        const mod = await import('/games/footy-scorecard-image.min.js');
                        const palette = mod.getScorecardPalette({ theme: 'light', contrast: 'default' });
                        const img = new Image();
                        await new Promise((resolve, reject) => {
                            img.onload = resolve;
                            img.onerror = reject;
                            img.src = dataUrl;
                        });
                        const canvas = document.createElement('canvas');
                        canvas.width = img.naturalWidth;
                        canvas.height = img.naturalHeight;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0);
                        const bgPixel = Array.from(ctx.getImageData(12, 12, 1, 1).data.slice(0, 3));
                        const cardPixel = Array.from(ctx.getImageData(80, 80, 1, 1).data.slice(0, 3));
                        return { palette, bgPixel, cardPixel };
                    }""",
                    refreshed_src,
                )
                for token_name, expected_val in expected_light_tokens.items():
                    self.assertEqual(
                        light_check["palette"].get(token_name),
                        expected_val,
                        f"{route}: light-theme palette token {token_name} mismatch",
                    )
                # Top-left canvas background (#f8fafc -> ~248,250,252) and card surface (#ffffff -> 255,255,255)
                # must be light-mode values (RGB > 220), never dark slate (#0f172a / #1e293b).
                for channel in light_check["bgPixel"]:
                    self.assertGreater(
                        channel,
                        220,
                        f"{route}: expected light-theme background pixel near #f8fafc, got {light_check['bgPixel']}",
                    )
                for channel in light_check["cardPixel"]:
                    self.assertGreater(
                        channel,
                        235,
                        f"{route}: expected light-theme card surface pixel near #ffffff, got {light_check['cardPixel']}",
                    )

                self._assert_no_horizontal_overflow(
                    page, f"live-rarity light-theme PNG preview ({lang})"
                )
                self.assert_no_page_errors(guard, f"live-rarity light-theme PNG preview ({lang})")

    def test_gameplay_deferred_css_tokens_across_themes(self):
        """footy-gameplay-deferred.min.css transitions from media='print' to 'all' and resolves dropdown & rarity tokens across all 4 theme/contrast modes."""
        expected_modes = (
            (
                "default",
                "light",
                "default",
                {
                    "--fa-dropdown-bg": "#ffffff",
                    "--fa-dropdown-text": "#0f172a",
                    "--fa-dropdown-hover-bg": "#f8fafc",
                    "--fa-dropdown-active-bg": "#ecfdf5",
                    "--fa-dropdown-border": "#e2e8f0",
                    "--fa-dropdown-badge-bg": "#f1f5f9",
                    "--fa-dropdown-badge-text": "#334155",
                    "--fa-dropdown-badge-active-bg": "#e2e8f0",
                    "--fa-dropdown-retry-color": "#0369a1",
                    "--fa-rarity-pick-bg": "#ecfdf5",
                    "--fa-rarity-pick-text": "#065f46",
                    "--fa-rarity-rarest-bg": "#dcfce7",
                    "--fa-rarity-rarest-text": "#064e3b",
                    "--fa-rarity-popular-bg": "#f1f5f9",
                    "--fa-rarity-popular-text": "#334155",
                },
            ),
            (
                "dark",
                "dark",
                "default",
                {
                    "--fa-dropdown-bg": "#1e293b",
                    "--fa-dropdown-text": "#f8fafc",
                    "--fa-dropdown-badge-text": "#cbd5e1",
                    "--fa-dropdown-retry-color": "#38bdf8",
                    "--fa-rarity-pick-bg": "#0f172a",
                    "--fa-rarity-rarest-bg": "#0f172a",
                    "--fa-rarity-popular-bg": "#1e293b",
                    "--fa-rarity-popular-text": "#cbd5e1",
                },
            ),
            (
                "high_contrast",
                "light",
                "high",
                {
                    "--fa-dropdown-bg": "#ffffff",
                    "--fa-dropdown-active-bg": "#fff7ed",
                    "--fa-rarity-pick-bg": "#fff7ed",
                    "--fa-rarity-pick-text": "#7c2d12",
                    "--fa-rarity-rarest-bg": "#ffedd5",
                    "--fa-rarity-rarest-border": "#8c2d0b",
                    "--fa-rarity-rarest-text": "#7c2d12",
                    "--fa-rarity-popular-bg": "#f1f5f9",
                    "--fa-rarity-popular-text": "#1e293b",
                },
            ),
            (
                "dark_high_contrast",
                "dark",
                "high",
                {
                    "--fa-dropdown-bg": "#1e293b",
                    "--fa-dropdown-text": "#f8fafc",
                    "--fa-rarity-pick-bg": "#18110c",
                    "--fa-rarity-pick-text": "#ffcfb3",
                    "--fa-rarity-rarest-bg": "#1d130b",
                    "--fa-rarity-rarest-border": "#fdba74",
                    "--fa-rarity-rarest-text": "#ffcfb3",
                    "--fa-rarity-popular-bg": "#1b1e22",
                    "--fa-rarity-popular-text": "#e5e7eb",
                },
            ),
        )

        for route in ("/games/passport_fc.html", "/es/games/passport_fc.html"):
            with self.subTest(route=route):
                page, guard = self._open_game_page(route)

                # Confirm the deferred stylesheet link transitioned from media="print" to media="all"
                page.wait_for_function(
                    """() => {
                        const link = document.querySelector('link[rel="stylesheet"][href*="footy-gameplay-deferred.min.css"]');
                        return Boolean(link && link.media === 'all' && link.sheet);
                    }""",
                    timeout=10000,
                )

                for mode_name, theme, contrast, expected_tokens in expected_modes:
                    with self.subTest(route=route, mode=mode_name):
                        actual = page.evaluate(
                            """({ theme, contrast, tokenNames }) => {
                                const root = document.documentElement;
                                root.setAttribute('data-theme', theme);
                                root.setAttribute('data-contrast', contrast);
                                const cs = getComputedStyle(root);
                                const out = {};
                                for (const name of tokenNames) {
                                    out[name] = cs.getPropertyValue(name).trim().toLowerCase();
                                }
                                return out;
                            }""",
                            {
                                "theme": theme,
                                "contrast": contrast,
                                "tokenNames": list(expected_tokens.keys()),
                            },
                        )
                        for token_name, expected_val in expected_tokens.items():
                            self.assertEqual(
                                actual[token_name],
                                expected_val.lower(),
                                f"{route} [{mode_name}] {token_name}: expected {expected_val!r}, got {actual[token_name]!r}",
                            )

                self.assert_no_page_errors(guard, f"gameplay deferred CSS tokens ({route})")

    def test_settings_modal_sits_above_cookie_consent_banner_on_mobile(self):
        """On 390x844 mobile with #fa-cookie-consent-banner visible, #fa-settings-modal stacks above it and #fa-backup-restore-btn is clickable without force."""
        page, guard = self.open_isolated_page(
            viewport=MOBILE_VIEWPORT,
            accept_downloads=True,
        )
        page.goto(self.url_for("/index.html"), wait_until="networkidle")

        consent_banner = page.locator("#fa-cookie-consent-banner")
        consent_banner.wait_for(state="visible", timeout=10000)

        settings_btn = page.locator("#fa-settings-btn")
        settings_btn.wait_for(state="visible", timeout=5000)
        settings_btn.click()

        settings_modal = page.locator("#fa-settings-modal")
        settings_modal.wait_for(state="visible", timeout=5000)

        backup_restore_btn = page.locator("#fa-backup-restore-btn")
        backup_restore_btn.wait_for(state="visible", timeout=5000)
        backup_restore_btn.scroll_into_view_if_needed()

        hit_info = page.evaluate(
            """() => {
                const btn = document.getElementById('fa-backup-restore-btn');
                const modal = document.getElementById('fa-settings-modal');
                const banner = document.getElementById('fa-cookie-consent-banner');
                const rect = btn.getBoundingClientRect();
                const cx = rect.left + rect.width / 2;
                const cy = rect.top + rect.height / 2;
                const hit = document.elementFromPoint(cx, cy);
                return {
                    insideModal: Boolean(hit && modal && modal.contains(hit)),
                    insideBanner: Boolean(hit && banner && banner.contains(hit)),
                    modalZ: Number.parseInt(getComputedStyle(modal).zIndex, 10),
                    bannerZ: Number.parseInt(getComputedStyle(banner).zIndex, 10),
                    hitTag: hit ? hit.tagName : null,
                    hitId: hit ? hit.id : null,
                    hitClass: hit ? String(hit.className || '') : null,
                };
            }"""
        )
        self.assertGreater(
            hit_info["modalZ"],
            hit_info["bannerZ"],
            f"#fa-settings-modal z-index ({hit_info['modalZ']}) must exceed #fa-cookie-consent-banner ({hit_info['bannerZ']})",
        )
        self.assertTrue(
            hit_info["insideModal"],
            f"elementFromPoint at #fa-backup-restore-btn center should resolve inside #fa-settings-modal, got {hit_info!r}",
        )
        self.assertFalse(
            hit_info["insideBanner"],
            f"elementFromPoint at #fa-backup-restore-btn center must not be intercepted by #fa-cookie-consent-banner, got {hit_info!r}",
        )

        # Standard Playwright click (no force=True) must succeed without interception.
        backup_restore_btn.click(timeout=5000)

        self.assert_no_page_errors(guard, "settings modal above cookie consent banner (mobile)")

    def test_consent_banner_zero_initial_scroll_jump_and_focus_clearance(self):
        """First-visit desktop routes stay at scrollY=0 with h1/breadcrumbs >= 64px; focusing overlapped gameplay inputs clears the consent banner."""
        routes = [
            "/games/played_with.html",
            "/games/passport_fc.html",
            "/es/games/played_with.html",
            "/pt/games/passport_fc.html",
            "/leagues/premier-league/played-with/",
        ]
        viewports = [
            {"width": 1280, "height": 800},
            {"width": 1280, "height": 720},
            {"width": 1440, "height": 900},
        ]

        for route in routes:
            for vp in viewports:
                with self.subTest(route=route, viewport=f"{vp['width']}x{vp['height']}"):
                    page, guard = self.open_isolated_page(viewport=vp)
                    page.goto(self.url_for(route), wait_until="networkidle")
                    consent_banner = page.locator("#fa-cookie-consent-banner")
                    consent_banner.wait_for(state="visible", timeout=10000)

                    # Wait for fa-banner-in animation to settle
                    page.evaluate(
                        """() => Promise.all(
                            (document.getElementById('fa-cookie-consent-banner')?.getAnimations?.() || [])
                                .map((a) => a.finished.catch(() => {}))
                        )"""
                    )

                    metrics = page.evaluate(
                        """() => {
                            const h1 = document.querySelector('h1');
                            const bc = document.querySelector('nav[aria-label*="Breadcrumb" i], nav[aria-label*="Migas" i], .fa-breadcrumb, [data-breadcrumb]');
                            const h1Rect = h1 ? h1.getBoundingClientRect() : null;
                            const bcRect = bc ? bc.getBoundingClientRect() : null;
                            return {
                                scrollY: window.scrollY,
                                h1Top: h1Rect ? h1Rect.top : null,
                                bcTop: bcRect && bcRect.height > 0 ? bcRect.top : null,
                            };
                        }"""
                    )
                    self.assertEqual(
                        metrics["scrollY"],
                        0,
                        f"{route} at {vp['width']}x{vp['height']} jumped to scrollY={metrics['scrollY']} on first visit",
                    )
                    self.assertIsNotNone(metrics["h1Top"], f"{route} missing <h1>")
                    self.assertGreaterEqual(
                        metrics["h1Top"],
                        64,
                        f"{route} at {vp['width']}x{vp['height']} clipped <h1> behind 64px header (top={metrics['h1Top']})",
                    )
                    if metrics["bcTop"] is not None:
                        self.assertGreaterEqual(
                            metrics["bcTop"],
                            64,
                            f"{route} at {vp['width']}x{vp['height']} clipped breadcrumb behind 64px header (top={metrics['bcTop']})",
                        )
                    self.assert_no_page_errors(
                        guard,
                        f"consent initial scroll stability ({route} {vp['width']}x{vp['height']})",
                    )

        # Verify focusing #guess-input and #submit-btn clears an overlapping consent banner without pushing behind the 64px header
        for target_id in ("guess-input", "submit-btn"):
            with self.subTest(focus_target=target_id):
                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
                page.goto(self.url_for("/games/played_with.html"), wait_until="networkidle")
                consent_banner = page.locator("#fa-cookie-consent-banner")
                consent_banner.wait_for(state="visible", timeout=10000)
                page.evaluate(
                    """() => Promise.all(
                        (document.getElementById('fa-cookie-consent-banner')?.getAnimations?.() || [])
                            .map((a) => a.finished.catch(() => {}))
                    )"""
                )

                # Position viewport so target overlaps the consent banner before focus
                pre = page.evaluate(
                    """(id) => {
                        const el = document.getElementById(id);
                        const banner = document.getElementById('fa-cookie-consent-banner');
                        const elRect = el.getBoundingClientRect();
                        const bRect = banner.getBoundingClientRect();
                        const desiredTop = bRect.top + 8;
                        const delta = elRect.top - desiredTop;
                        window.scrollBy({ top: delta, left: 0, behavior: 'instant' });
                        const afterAlign = el.getBoundingClientRect();
                        return {
                            scrollY: window.scrollY,
                            elTop: afterAlign.top,
                            elBottom: afterAlign.bottom,
                            bannerTop: banner.getBoundingClientRect().top,
                        };
                    }""",
                    target_id,
                )
                self.assertGreater(
                    pre["elBottom"],
                    pre["bannerTop"],
                    f"Precondition failed: #{target_id} should overlap banner before focus ({pre!r})",
                )

                page.evaluate(
                    """(id) => {
                        document.getElementById(id)?.focus({ preventScroll: true });
                    }""",
                    target_id,
                )

                post = page.evaluate(
                    """(id) => {
                        const el = document.getElementById(id);
                        const banner = document.getElementById('fa-cookie-consent-banner');
                        const r = el.getBoundingClientRect();
                        const b = banner.getBoundingClientRect();
                        return {
                            scrollY: window.scrollY,
                            elTop: r.top,
                            elBottom: r.bottom,
                            bannerTop: b.top,
                        };
                    }""",
                    target_id,
                )
                self.assertGreater(
                    post["scrollY"],
                    pre["scrollY"],
                    f"Focusing overlapped #{target_id} must scroll viewport to clear consent banner ({pre!r} -> {post!r})",
                )
                self.assertLessEqual(
                    post["elBottom"],
                    post["bannerTop"],
                    f"Focused #{target_id} bottom ({post['elBottom']}) must clear consent banner top ({post['bannerTop']})",
                )
                self.assertGreaterEqual(
                    post["elTop"],
                    64,
                    f"Focused #{target_id} top ({post['elTop']}) must stay below 64px fixed header",
                )
                self.assert_no_page_errors(guard, f"consent focus clearance (#{target_id})")

    def test_web_push_toggle_subscribe_and_unsubscribe_en_and_es(self):
        """Settings #fa-toggle-push-reminders subscribes and unsubscribes via PushManager and posts expected JSON payloads."""
        test_endpoint = "https://fcm.googleapis.com/fcm/send/e2e-test-sub-001"
        test_p256dh = "BTestP256dhKeyValue1234567890"
        test_auth = "TestAuthSecret1234"
        test_vapid_key = "BEJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI"
        push_stub_script = f"""
        (() => {{
            window.__FA_VAPID_PUBLIC_KEY__ = {json.dumps(test_vapid_key)};
            let currentPermission = 'default';
            let activeSub = null;
            const stubState = (window.__faPushE2E = {{
                requestPermissionCalls: 0,
                subscribeCalls: 0,
                unsubscribeCalls: 0,
                lastSubscribeOpts: null,
            }});
            if (typeof window.PushManager === 'undefined') {{
                window.PushManager = function PushManager() {{}};
            }}
            const FakeNotification = function Notification() {{}};
            Object.defineProperty(FakeNotification, 'permission', {{
                configurable: true,
                get: () => currentPermission,
            }});
            FakeNotification.requestPermission = () => {{
                stubState.requestPermissionCalls += 1;
                currentPermission = 'granted';
                return Promise.resolve('granted');
            }};
            Object.defineProperty(window, 'Notification', {{
                configurable: true,
                writable: true,
                value: FakeNotification,
            }});
            const fakePushManager = {{
                getSubscription: () => Promise.resolve(activeSub),
                subscribe: (opts) => {{
                    stubState.subscribeCalls += 1;
                    stubState.lastSubscribeOpts = {{
                        userVisibleOnly: Boolean(opts && opts.userVisibleOnly),
                        keyByteLength: opts && opts.applicationServerKey ? opts.applicationServerKey.byteLength : 0,
                    }};
                    activeSub = {{
                        endpoint: {json.dumps(test_endpoint)},
                        toJSON: () => ({{
                            endpoint: {json.dumps(test_endpoint)},
                            keys: {{
                                p256dh: {json.dumps(test_p256dh)},
                                auth: {json.dumps(test_auth)},
                            }},
                        }}),
                        unsubscribe: () => {{
                            stubState.unsubscribeCalls += 1;
                            activeSub = null;
                            return Promise.resolve(true);
                        }},
                    }};
                    return Promise.resolve(activeSub);
                }},
            }};
            const fakeReg = {{ pushManager: fakePushManager }};
            Object.defineProperty(navigator, 'serviceWorker', {{
                configurable: true,
                value: {{
                    controller: null,
                    register: () => Promise.resolve(fakeReg),
                    getRegistration: () => Promise.resolve(fakeReg),
                    ready: Promise.resolve(fakeReg),
                    addEventListener: () => {{}},
                    removeEventListener: () => {{}},
                }},
            }});
        }})();
        """

        cases = (
            ("en", "/games/played_with.html", "Daily push active for"),
            ("es", "/es/games/played_with.html", "Aviso diario activo a las"),
            ("pt", "/pt/games/played_with.html", "Push diário ativo às"),
        )
        for lang, route, expected_active_fragment in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self.open_isolated_page(
                    viewport={"width": 1280, "height": 860},
                    accept_downloads=True,
                )
                subscribe_requests: list[dict] = []
                unsubscribe_requests: list[dict] = []

                def _handle_config(route_obj):
                    route_obj.fulfill(
                        status=200,
                        content_type="application/json; charset=utf-8",
                        body=json.dumps({"ok": True, "vapidPublicKey": test_vapid_key}),
                    )

                def _handle_subscribe(route_obj):
                    subscribe_requests.append(
                        {
                            "method": route_obj.request.method,
                            "url": route_obj.request.url,
                            "payload": route_obj.request.post_data_json,
                        }
                    )
                    route_obj.fulfill(
                        status=200,
                        content_type="application/json; charset=utf-8",
                        body=json.dumps({"ok": True}),
                    )

                def _handle_unsubscribe(route_obj):
                    unsubscribe_requests.append(
                        {
                            "method": route_obj.request.method,
                            "url": route_obj.request.url,
                            "payload": route_obj.request.post_data_json,
                        }
                    )
                    route_obj.fulfill(
                        status=200,
                        content_type="application/json; charset=utf-8",
                        body=json.dumps({"ok": True}),
                    )

                page.route("**/api/push/config", _handle_config)
                page.route("**/api/push/subscribe", _handle_subscribe)
                page.route("**/api/push/unsubscribe", _handle_unsubscribe)
                page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
                page.add_init_script(push_stub_script)
                page.goto(self.url_for(route), wait_until="networkidle")

                page.locator("#fa-settings-btn").click()
                page.locator("#fa-settings-modal").wait_for(state="visible", timeout=5000)

                push_toggle = page.locator("#fa-toggle-push-reminders")
                status_bar = page.locator("#fa-push-status-bar")
                push_toggle.wait_for(state="visible", timeout=5000)
                self.assertEqual(push_toggle.get_attribute("aria-checked"), "false")
                self.assertTrue(status_bar.is_hidden())

                # Enable Web Push reminders
                push_toggle.click()
                page.wait_for_function(
                    "() => document.getElementById('fa-toggle-push-reminders')?.getAttribute('aria-checked') === 'true'",
                    timeout=5000,
                )
                status_bar.wait_for(state="visible", timeout=5000)
                self.assertIn("is-active", status_bar.get_attribute("class") or "")
                self.assertIn(expected_active_fragment, status_bar.inner_text().strip())

                self.assertEqual(len(subscribe_requests), 1)
                self.assertEqual(subscribe_requests[0]["method"], "POST")
                sub_payload = subscribe_requests[0]["payload"]
                self.assertEqual(sub_payload["endpoint"], test_endpoint)
                self.assertEqual(
                    sub_payload["keys"],
                    {"p256dh": test_p256dh, "auth": test_auth},
                )
                self.assertEqual(sub_payload["locale"], lang)
                self.assertRegex(sub_payload["time"], r"^\d{2}:\d{2}$")
                self.assertTrue(bool(sub_payload["timeZone"]))

                stub_after_sub = page.evaluate("() => window.__faPushE2E")
                self.assertEqual(stub_after_sub["requestPermissionCalls"], 1)
                self.assertEqual(stub_after_sub["subscribeCalls"], 1)
                self.assertTrue(stub_after_sub["lastSubscribeOpts"]["userVisibleOnly"])
                self.assertGreater(stub_after_sub["lastSubscribeOpts"]["keyByteLength"], 0)

                # Disable Web Push reminders
                push_toggle.click()
                page.wait_for_function(
                    "() => document.getElementById('fa-toggle-push-reminders')?.getAttribute('aria-checked') === 'false'",
                    timeout=5000,
                )
                status_bar.wait_for(state="hidden", timeout=5000)

                self.assertEqual(len(unsubscribe_requests), 1)
                self.assertEqual(unsubscribe_requests[0]["method"], "POST")
                self.assertEqual(
                    unsubscribe_requests[0]["payload"],
                    {"endpoint": test_endpoint},
                )
                self.assertEqual(
                    page.evaluate("() => window.__faPushE2E.unsubscribeCalls"),
                    1,
                )

                self.assert_no_page_errors(guard, f"web push subscribe & unsubscribe ({lang})")

    def test_web_push_http_500_cleanup_rollback_and_retry_recovery_en_es_pt(self):
        """HTTP 500 on /api/push/subscribe cleans up created subscriptions, rolls back reminder time, and recovers via #fa-push-retry-btn across EN/ES/PT."""
        test_endpoint = "https://fcm.googleapis.com/fcm/send/e2e-test-sub-500"
        test_p256dh = "BTestP256dhKeyValue1234567890"
        test_auth = "TestAuthSecret1234"
        test_vapid_key = "BEJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI"
        push_stub_script = f"""
        (() => {{
            window.__FA_VAPID_PUBLIC_KEY__ = {json.dumps(test_vapid_key)};
            let currentPermission = 'default';
            let activeSub = null;
            const stubState = (window.__faPushE2E = {{
                requestPermissionCalls: 0,
                subscribeCalls: 0,
                unsubscribeCalls: 0,
            }});
            if (typeof window.PushManager === 'undefined') {{
                window.PushManager = function PushManager() {{}};
            }}
            const FakeNotification = function Notification() {{}};
            Object.defineProperty(FakeNotification, 'permission', {{
                configurable: true,
                get: () => currentPermission,
            }});
            FakeNotification.requestPermission = () => {{
                stubState.requestPermissionCalls += 1;
                currentPermission = 'granted';
                return Promise.resolve('granted');
            }};
            Object.defineProperty(window, 'Notification', {{
                configurable: true,
                writable: true,
                value: FakeNotification,
            }});
            const fakePushManager = {{
                getSubscription: () => Promise.resolve(activeSub),
                subscribe: () => {{
                    stubState.subscribeCalls += 1;
                    activeSub = {{
                        endpoint: {json.dumps(test_endpoint)},
                        toJSON: () => ({{
                            endpoint: {json.dumps(test_endpoint)},
                            keys: {{
                                p256dh: {json.dumps(test_p256dh)},
                                auth: {json.dumps(test_auth)},
                            }},
                        }}),
                        unsubscribe: () => {{
                            stubState.unsubscribeCalls += 1;
                            activeSub = null;
                            return Promise.resolve(true);
                        }},
                    }};
                    return Promise.resolve(activeSub);
                }},
            }};
            const fakeReg = {{ pushManager: fakePushManager }};
            Object.defineProperty(navigator, 'serviceWorker', {{
                configurable: true,
                value: {{
                    controller: null,
                    register: () => Promise.resolve(fakeReg),
                    getRegistration: () => Promise.resolve(fakeReg),
                    ready: Promise.resolve(fakeReg),
                    addEventListener: () => {{}},
                    removeEventListener: () => {{}},
                }},
            }});
        }})();
        """

        cases = (
            (
                "en",
                "/games/played_with.html",
                "Server could not save reminder. Retry.",
                "Daily push active for",
                "07:30 PM",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "Error del servidor. Reintenta.",
                "Aviso diario activo a las",
                "19:30",
            ),
            (
                "pt",
                "/pt/games/played_with.html",
                "O servidor não salvou o horário. Tente novamente.",
                "Push diário ativo às",
                "19:30",
            ),
        )
        for (
            lang,
            route,
            expected_api_error,
            expected_active_fragment,
            expected_updated_display,
        ) in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self.open_isolated_page(
                    viewport={"width": 1280, "height": 860},
                    accept_downloads=True,
                    allowed_http_errors=[(500, "/api/push/subscribe")],
                    allowed_console_errors=["status of 500"],
                )
                subscribe_state = {"status": 500}
                subscribe_requests: list[dict] = []

                def _handle_config(route_obj):
                    route_obj.fulfill(
                        status=200,
                        content_type="application/json; charset=utf-8",
                        body=json.dumps({"ok": True, "vapidPublicKey": test_vapid_key}),
                    )

                def _handle_subscribe(route_obj):
                    status = subscribe_state["status"]
                    subscribe_requests.append(
                        {
                            "method": route_obj.request.method,
                            "status": status,
                            "payload": route_obj.request.post_data_json,
                        }
                    )
                    body = {"ok": True} if status == 200 else {"ok": False, "error": "server_error"}
                    route_obj.fulfill(
                        status=status,
                        content_type="application/json; charset=utf-8",
                        body=json.dumps(body),
                    )

                page.route("**/api/push/config", _handle_config)
                page.route("**/api/push/subscribe", _handle_subscribe)
                page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
                page.add_init_script(push_stub_script)
                page.goto(self.url_for(route), wait_until="networkidle")

                page.locator("#fa-settings-btn").click()
                page.locator("#fa-settings-modal").wait_for(state="visible", timeout=5000)

                push_toggle = page.locator("#fa-toggle-push-reminders")
                status_bar = page.locator("#fa-push-status-bar")
                retry_btn = page.locator("#fa-push-retry-btn")
                time_input = page.locator("#fa-reminder-time-input")
                gcal_btn = page.locator("#fa-reminder-gcal-btn")

                push_toggle.wait_for(state="visible", timeout=5000)
                self.assertEqual(time_input.input_value(), "09:00")
                self.assertEqual(push_toggle.get_attribute("aria-checked"), "false")

                # 1. Initial enable hits HTTP 500 -> cleanupCreatedSubscription calls unsubscribe() once
                push_toggle.click()
                retry_btn.wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    "() => !document.getElementById('fa-toggle-push-reminders')?.hasAttribute('aria-busy')",
                    timeout=5000,
                )

                self.assertEqual(push_toggle.get_attribute("aria-checked"), "false")
                self.assertIn("is-error", status_bar.get_attribute("class") or "")
                self.assertIn(expected_api_error, status_bar.inner_text().strip())
                self.assertTrue(retry_btn.is_visible())

                stub_after_500 = page.evaluate("() => window.__faPushE2E")
                self.assertEqual(stub_after_500["subscribeCalls"], 1)
                self.assertEqual(stub_after_500["unsubscribeCalls"], 1)
                self.assertEqual(len(subscribe_requests), 1)
                self.assertEqual(subscribe_requests[0]["status"], 500)

                # 2. Switch stub to HTTP 200 and retry enable via #fa-push-retry-btn
                subscribe_state["status"] = 200
                retry_btn.click()
                page.wait_for_function(
                    "() => document.getElementById('fa-toggle-push-reminders')?.getAttribute('aria-checked') === 'true'"
                    " && !document.getElementById('fa-toggle-push-reminders')?.hasAttribute('aria-busy')",
                    timeout=5000,
                )
                self.assertIn("is-active", status_bar.get_attribute("class") or "")
                self.assertIn(expected_active_fragment, status_bar.inner_text().strip())
                self.assertEqual(retry_btn.count(), 0)

                stub_after_retry_enable = page.evaluate("() => window.__faPushE2E")
                self.assertEqual(stub_after_retry_enable["subscribeCalls"], 2)
                self.assertEqual(stub_after_retry_enable["unsubscribeCalls"], 1)
                prefs_after_enable = page.evaluate(
                    "() => JSON.parse(localStorage.getItem('footy_v2_reminder_prefs') || 'null')"
                )
                self.assertIsNotNone(prefs_after_enable)
                self.assertTrue(prefs_after_enable.get("pushEnabled"))
                self.assertEqual(prefs_after_enable.get("time"), "09:00")
                gcal_href_before_update = gcal_btn.get_attribute("href") or ""
                self.assertIn("T090000", gcal_href_before_update)

                # 3. Switch stub back to HTTP 500 and change reminder time to 19:30 -> rollback to 09:00
                subscribe_state["status"] = 500
                time_input.fill("19:30")
                retry_btn.wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    "() => document.getElementById('fa-reminder-time-input')?.value === '09:00'",
                    timeout=5000,
                )

                self.assertEqual(time_input.input_value(), "09:00")
                self.assertIn("T090000", gcal_btn.get_attribute("href") or "")
                self.assertIn("is-error", status_bar.get_attribute("class") or "")
                self.assertIn(expected_api_error, status_bar.inner_text().strip())
                self.assertTrue(retry_btn.is_visible())

                prefs_after_rollback = page.evaluate(
                    "() => JSON.parse(localStorage.getItem('footy_v2_reminder_prefs') || 'null')"
                )
                self.assertEqual(prefs_after_rollback.get("time"), "09:00")
                self.assertTrue(prefs_after_rollback.get("pushEnabled"))
                self.assertEqual(
                    page.evaluate("() => window.__faPushE2E.unsubscribeCalls"),
                    1,
                    f"[{lang}] Schedule update HTTP 500 must not unsubscribe an existing PushSubscription",
                )
                self.assertEqual(len(subscribe_requests), 3)
                self.assertEqual(subscribe_requests[2]["payload"]["time"], "19:30")

                # 4. Switch stub to HTTP 200 and retry schedule update via #fa-push-retry-btn
                subscribe_state["status"] = 200
                retry_btn.click()
                page.wait_for_function(
                    "() => document.getElementById('fa-push-status-bar')?.classList.contains('is-active')",
                    timeout=5000,
                )

                self.assertEqual(time_input.input_value(), "19:30")
                self.assertIn("T193000", gcal_btn.get_attribute("href") or "")
                self.assertEqual(retry_btn.count(), 0)
                status_text_after_commit = status_bar.inner_text().strip()
                self.assertIn(expected_active_fragment, status_text_after_commit)
                self.assertIn(expected_updated_display, status_text_after_commit)

                prefs_after_commit = page.evaluate(
                    "() => JSON.parse(localStorage.getItem('footy_v2_reminder_prefs') || 'null')"
                )
                self.assertEqual(prefs_after_commit.get("time"), "19:30")
                self.assertTrue(prefs_after_commit.get("pushEnabled"))
                self.assertEqual(len(subscribe_requests), 4)
                self.assertEqual(subscribe_requests[3]["status"], 200)
                self.assertEqual(subscribe_requests[3]["payload"]["time"], "19:30")

                self.assert_no_page_errors(
                    guard, f"web push HTTP 500 cleanup, rollback & retry ({lang})"
                )

    def test_web_push_permission_denied_renders_blocked_guidance_without_network_en_and_es(self):
        """When Notification.permission === 'denied', #fa-push-status-bar shows localized blocked guidance and sends zero push API requests."""
        denied_stub_script = """
        (() => {
            window.__FA_VAPID_PUBLIC_KEY__ = 'BEJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkI';
            if (typeof window.PushManager === 'undefined') {
                window.PushManager = function PushManager() {};
            }
            const FakeNotification = function Notification() {};
            Object.defineProperty(FakeNotification, 'permission', {
                configurable: true,
                get: () => 'denied',
            });
            FakeNotification.requestPermission = () => Promise.resolve('denied');
            Object.defineProperty(window, 'Notification', {
                configurable: true,
                writable: true,
                value: FakeNotification,
            });
            const fakeReg = {
                pushManager: {
                    getSubscription: () => Promise.resolve(null),
                    subscribe: () => Promise.reject(new Error('Should not subscribe when denied')),
                },
            };
            Object.defineProperty(navigator, 'serviceWorker', {
                configurable: true,
                value: {
                    controller: null,
                    register: () => Promise.resolve(fakeReg),
                    getRegistration: () => Promise.resolve(fakeReg),
                    ready: Promise.resolve(fakeReg),
                    addEventListener: () => {},
                    removeEventListener: () => {},
                },
            });
        })();
        """

        cases = (
            (
                "en",
                "/games/played_with.html",
                "Notifications are blocked in browser settings",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "Las notificaciones están bloqueadas en el navegador",
            ),
            (
                "pt",
                "/pt/games/played_with.html",
                "As notificações estão bloqueadas no navegador",
            ),
        )
        for lang, route, expected_blocked_fragment in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self.open_isolated_page(
                    viewport={"width": 1280, "height": 860},
                    accept_downloads=True,
                )
                push_api_calls: list[str] = []

                def _record_push_api(route_obj):
                    push_api_calls.append(route_obj.request.url)
                    route_obj.fulfill(
                        status=200,
                        content_type="application/json; charset=utf-8",
                        body=json.dumps({"ok": True}),
                    )

                page.route("**/api/push/**", _record_push_api)
                page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
                page.add_init_script(denied_stub_script)
                page.goto(self.url_for(route), wait_until="networkidle")

                page.locator("#fa-settings-btn").click()
                page.locator("#fa-settings-modal").wait_for(state="visible", timeout=5000)

                push_toggle = page.locator("#fa-toggle-push-reminders")
                status_bar = page.locator("#fa-push-status-bar")
                push_toggle.wait_for(state="visible", timeout=5000)
                status_bar.wait_for(state="visible", timeout=5000)

                self.assertEqual(push_toggle.get_attribute("aria-checked"), "false")
                self.assertTrue(
                    push_toggle.is_disabled(),
                    f"[{lang}] Expected #fa-toggle-push-reminders to be disabled when permission is denied",
                )
                self.assertEqual(push_toggle.get_attribute("aria-disabled"), "true")
                self.assertIn("is-warn", status_bar.get_attribute("class") or "")
                self.assertIn(expected_blocked_fragment, status_bar.inner_text().strip())

                # Even a forced click on the disabled toggle must keep it off and send zero API requests
                push_toggle.click(force=True)
                page.wait_for_function(
                    "() => !document.getElementById('fa-toggle-push-reminders')?.hasAttribute('aria-busy')",
                    timeout=5000,
                )
                self.assertEqual(push_toggle.get_attribute("aria-checked"), "false")
                self.assertTrue(push_toggle.is_disabled())
                self.assertIn("is-warn", status_bar.get_attribute("class") or "")
                self.assertIn(expected_blocked_fragment, status_bar.inner_text().strip())
                self.assertEqual(
                    push_api_calls,
                    [],
                    f"[{lang}] Expected zero /api/push/* network requests when permission is denied",
                )

                self.assert_no_page_errors(guard, f"web push permission denied ({lang})")

    def test_web_push_fail_closed_hides_controls_when_vapid_unconfigured_or_invalid(self):
        """When window.__FA_VAPID_PUBLIC_KEY__ is unset or invalid, push controls stay absent across EN/ES/PT while calendar fallbacks remain visible and zero /api/push/* calls fire."""
        vapid_modes = (
            ("unset", None),
            ("placeholder", "REPLACE_WITH_VAPID_PUBLIC_KEY"),
        )
        routes = (
            ("en", "/games/played_with.html"),
            ("es", "/es/games/played_with.html"),
            ("pt", "/pt/games/played_with.html"),
        )
        for vapid_mode, vapid_value in vapid_modes:
            vapid_setup = (
                "delete window.__FA_VAPID_PUBLIC_KEY__;"
                if vapid_value is None
                else f"window.__FA_VAPID_PUBLIC_KEY__ = {json.dumps(vapid_value)};"
            )
            browser_support_stub = f"""
            (() => {{
                {vapid_setup}
                if (typeof window.PushManager === 'undefined') {{
                    window.PushManager = function PushManager() {{}};
                }}
                const FakeNotification = function Notification() {{}};
                Object.defineProperty(FakeNotification, 'permission', {{
                    configurable: true,
                    get: () => 'default',
                }});
                FakeNotification.requestPermission = () => Promise.resolve('default');
                Object.defineProperty(window, 'Notification', {{
                    configurable: true,
                    writable: true,
                    value: FakeNotification,
                }});
                const fakeReg = {{
                    pushManager: {{
                        getSubscription: () => Promise.resolve(null),
                        subscribe: () => Promise.reject(new Error('Should not subscribe when unconfigured')),
                    }},
                }};
                Object.defineProperty(navigator, 'serviceWorker', {{
                    configurable: true,
                    value: {{
                        controller: null,
                        register: () => Promise.resolve(fakeReg),
                        getRegistration: () => Promise.resolve(fakeReg),
                        ready: Promise.resolve(fakeReg),
                        addEventListener: () => {{}},
                        removeEventListener: () => {{}},
                    }},
                }});
            }})();
            """
            for lang, route in routes:
                with self.subTest(vapid_mode=vapid_mode, lang=lang, route=route):
                    page, guard = self.open_isolated_page(
                        viewport={"width": 1280, "height": 860},
                        accept_downloads=True,
                    )
                    push_api_calls: list[str] = []

                    def _record_push_api(route_obj):
                        push_api_calls.append(route_obj.request.url)
                        route_obj.fulfill(
                            status=200,
                            content_type="application/json; charset=utf-8",
                            body=json.dumps({"ok": True}),
                        )

                    page.route("**/api/push/**", _record_push_api)
                    page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
                    page.add_init_script(browser_support_stub)
                    page.goto(self.url_for(route), wait_until="networkidle")

                    page.locator("#fa-settings-btn").click()
                    page.locator("#fa-settings-modal").wait_for(state="visible", timeout=5000)

                    if vapid_mode == "unset":
                        # With allowRemoteVapidKey: true, empty local VAPID key keeps the toggle visible
                        # and defers GET /api/push/config until explicit user click.
                        self.assertEqual(
                            page.locator("#fa-toggle-push-reminders").count(),
                            1,
                            f"[{lang}/{vapid_mode}] #fa-toggle-push-reminders must stay visible with remote VAPID fallback",
                        )
                    else:
                        self.assertEqual(
                            page.locator("#fa-toggle-push-reminders").count(),
                            0,
                            f"[{lang}/{vapid_mode}] #fa-toggle-push-reminders must not render when VAPID is {vapid_mode}",
                        )
                        self.assertEqual(
                            page.locator("#fa-push-status-bar").count(),
                            0,
                            f"[{lang}/{vapid_mode}] #fa-push-status-bar must not render when VAPID is {vapid_mode}",
                        )
                    self.assertTrue(
                        page.locator("#fa-reminder-ics-btn").is_visible(),
                        f"[{lang}/{vapid_mode}] #fa-reminder-ics-btn fallback must remain visible",
                    )
                    self.assertTrue(
                        page.locator("#fa-reminder-gcal-btn").is_visible(),
                        f"[{lang}/{vapid_mode}] #fa-reminder-gcal-btn fallback must remain visible",
                    )
                    self.assertEqual(
                        push_api_calls,
                        [],
                        f"[{lang}/{vapid_mode}] Expected zero /api/push/* requests when VAPID is {vapid_mode}",
                    )

                    self.assert_no_page_errors(
                        guard, f"web push fail-closed VAPID ({lang}, {vapid_mode})"
                    )

    def _dismiss_how_to_play_if_visible(self, page) -> None:
        """Dismiss the first-visit How-to-Play modal cleanly if it is open."""
        for selector in ("#close-how-to-play-btn", "#close-how-to-play-btn2"):
            btn = page.locator(selector)
            if btn.count() > 0 and btn.first.is_visible():
                btn.first.click()
                page.locator("#how-to-play-modal").wait_for(state="hidden", timeout=5000)
                return

    def _assert_guess_timeline_drawer_interaction(
        self,
        page,
        *,
        route: str,
        expected_metric_labels: tuple[str, str, str],
        expected_step_substrings: tuple[str, ...],
        min_steps: int = 1,
    ) -> list[str]:
        """Assert collapsed-by-default state, aria-expanded toggle, localized metrics, and step rows."""
        result_modal = page.locator("#result-modal")
        result_modal.wait_for(state="visible", timeout=5000)

        secondary_drawer = page.locator("#fa-modal-secondary-drawer")
        if secondary_drawer.count() > 0 and not secondary_drawer.evaluate("el => el.open"):
            page.locator("#fa-modal-secondary-summary").click()

        timeline = page.locator("#modal-guess-timeline")
        timeline.wait_for(state="visible", timeout=5000)

        toggle_btn = page.locator("#modal-guess-timeline-toggle")
        panel = page.locator("#modal-guess-timeline-panel")
        metrics_row = page.locator("#modal-guess-timeline-metrics")

        toggle_btn.wait_for(state="visible", timeout=5000)
        metrics_row.wait_for(state="visible", timeout=5000)

        self.assertEqual(
            toggle_btn.get_attribute("aria-expanded"),
            "false",
            f"{route}: #modal-guess-timeline-toggle must start collapsed with aria-expanded='false'",
        )
        self.assertEqual(
            panel.get_attribute("aria-hidden"),
            "true",
            f"{route}: #modal-guess-timeline-panel must start with aria-hidden='true'",
        )
        self.assertIsNotNone(
            panel.get_attribute("inert"),
            f"{route}: #modal-guess-timeline-panel must start inert while collapsed",
        )

        metrics_text = metrics_row.inner_text()
        for label in expected_metric_labels:
            self.assertIn(
                label,
                metrics_text,
                f"{route}: expected localized metric label {label!r} in #modal-guess-timeline-metrics ({metrics_text!r})",
            )

        toggle_btn.scroll_into_view_if_needed()
        toggle_btn.click()

        self.assertEqual(
            toggle_btn.get_attribute("aria-expanded"),
            "true",
            f"{route}: clicking #modal-guess-timeline-toggle must set aria-expanded='true'",
        )
        self.assertEqual(
            panel.get_attribute("aria-hidden"),
            "false",
            f"{route}: expanding #modal-guess-timeline must set panel aria-hidden='false'",
        )
        self.assertIsNone(
            panel.get_attribute("inert"),
            f"{route}: expanding #modal-guess-timeline must remove inert from panel",
        )

        steps_locator = page.locator("#modal-guess-timeline-panel .fa-timeline-step")
        steps_locator.first.wait_for(state="visible", timeout=5000)
        step_texts = [
            steps_locator.nth(i).inner_text().strip() for i in range(steps_locator.count())
        ]
        self.assertGreaterEqual(
            len(step_texts),
            min_steps,
            f"{route}: expected at least {min_steps} .fa-timeline-step item(s), got {step_texts!r}",
        )
        for idx, text in enumerate(step_texts):
            self.assertTrue(
                bool(text),
                f"{route}: .fa-timeline-step[{idx}] must render non-empty text",
            )

        joined_steps = "\n".join(step_texts)
        for expected in expected_step_substrings:
            self.assertIn(
                expected,
                joined_steps,
                f"{route}: expected {expected!r} in rendered .fa-timeline-step text ({joined_steps!r})",
            )
        return step_texts

    def test_guess_timeline_drawer_en_pt_and_played_with(self):
        """#modal-guess-timeline toggles aria-expanded and renders localized metrics & steps across Top-10 (EN/PT-BR) and Played With."""
        top_transfers_cases = (
            ("en", "/games/top_transfers.html", ("Accuracy", "Hints Used", "Turning Point")),
            ("pt", "/pt/games/top_transfers.html", ("Precisão", "Dicas usadas", "Momento chave")),
        )
        for lang, route, expected_labels in top_transfers_cases:
            with self.subTest(mode="top_transfers", lang=lang, route=route):
                page, guard = self._open_game_page(route, wait_until="load")
                self._dismiss_how_to_play_if_visible(page)

                first_player = page.evaluate(
                    "() => (typeof DAILY_TRANSFER_GAME !== 'undefined' && DAILY_TRANSFER_GAME.transfers?.[0]?.player_name) || ''"
                )
                self.assertTrue(
                    bool(first_player),
                    f"{route}: DAILY_TRANSFER_GAME must expose a deterministic first player name",
                )

                guess_input = page.locator("#guess-input")
                guess_input.wait_for(state="visible", timeout=5000)
                guess_input.fill(first_player)
                page.locator("#submit-btn").click()

                page.wait_for_function(
                    "() => Number(document.getElementById('score-counter')?.textContent || '0') >= 1",
                    timeout=5000,
                )

                page.locator("#give-up-btn").click()
                confirm_ok = page.locator("#fa-confirm-ok")
                confirm_ok.wait_for(state="visible", timeout=5000)
                confirm_ok.click()

                self._assert_guess_timeline_drawer_interaction(
                    page,
                    route=route,
                    expected_metric_labels=expected_labels,
                    expected_step_substrings=(first_player,),
                    min_steps=1,
                )
                self.assert_no_page_errors(guard, f"guess timeline drawer {route}")

        with self.subTest(mode="played_with", lang="en", route="/games/played_with.html"):
            route = "/games/played_with.html"
            page, guard = self._open_game_page(route, wait_until="load")
            self._dismiss_how_to_play_if_visible(page)

            mystery_player = page.evaluate(
                "() => (typeof DAILY_PLAYEDWITH_GAME !== 'undefined' && DAILY_PLAYEDWITH_GAME.mystery_player) || ''"
            )
            self.assertTrue(
                bool(mystery_player),
                f"{route}: DAILY_PLAYEDWITH_GAME must expose a deterministic mystery_player",
            )

            # Skip one clue first, then solve with the mystery player to exercise multi-step timeline rendering.
            skip_btn = page.locator("#skip-clue-btn")
            skip_btn.wait_for(state="visible", timeout=5000)
            skip_btn.click()
            confirm_ok = page.locator("#fa-confirm-ok")
            confirm_ok.wait_for(state="visible", timeout=5000)
            confirm_ok.click()

            guess_input = page.locator("#guess-input")
            guess_input.wait_for(state="visible", timeout=5000)
            guess_input.fill(mystery_player)
            page.locator("#submit-btn").click()

            self._assert_guess_timeline_drawer_interaction(
                page,
                route=route,
                expected_metric_labels=("Accuracy", "Clues Used", "Turning Point"),
                expected_step_substrings=("Skipped to Clue 2", mystery_player),
                min_steps=2,
            )
            self.assert_no_page_errors(guard, f"guess timeline drawer {route}")

    def test_top_transfers_legacy_target_spoiler_sanitization(self):
        """Legacy top_transfers localStorage guess steps with target are sanitized and never leak unguessed answers."""
        route = "/games/top_transfers.html"
        page, guard = self._open_game_page(route, wait_until="load")
        self._dismiss_how_to_play_if_visible(page)
        page.wait_for_function(
            "() => Boolean(window.FootyUI && window.FootyUI.FootyStorage && typeof DAILY_TRANSFER_GAME !== 'undefined')"
        )

        seeded = page.evaluate(
            """() => {
                const meta = window.FootyUI.getActiveGameMetadata();
                const puzzleNum = meta?.puzzleNum || (typeof PUZZLE_NUMBER !== 'undefined' ? PUZZLE_NUMBER : 1);
                const transfers = DAILY_TRANSFER_GAME.transfers || [];
                const unguessedPlayer = transfers[0]?.player_name || '';
                const promptName = DAILY_TRANSFER_GAME.name || '';
                const storage = new window.FootyUI.FootyStorage('top_transfers');
                storage.saveInProgress(
                    puzzleNum,
                    {
                        score: 0,
                        lives: 4,
                        guessedPlayers: [],
                        manuallyRevealed: [],
                        revealedHints: [],
                        wrongGuesses: ['Legacy Wrong Guess'],
                        guessHistory: [
                            {
                                step: 1,
                                action: 'guess',
                                outcome: 'wrong',
                                label: 'Legacy Wrong Guess',
                                context: 'Not in Top 10',
                                livesLeft: 4,
                                clueNum: 0,
                                totalClues: transfers.length || 10,
                                target: unguessedPlayer,
                            },
                            {
                                step: 2,
                                action: 'hint',
                                outcome: 'revealed',
                                label: 'Row 2 hint',
                                context: 'Legacy prompt target',
                                livesLeft: 4,
                                clueNum: 2,
                                totalClues: transfers.length || 10,
                                target: promptName,
                            },
                        ],
                    },
                    false
                );
                return { puzzleNum, unguessedPlayer, promptName };
            }"""
        )
        unguessed_player = seeded["unguessedPlayer"]
        self.assertTrue(bool(unguessed_player), "Expected a non-empty unguessed player name")

        # Reload so restoreInProgressState() hydrates and sanitizes the legacy in-progress history.
        page.reload(wait_until="load")
        self._dismiss_how_to_play_if_visible(page)
        page.locator("#guess-input").wait_for(state="visible", timeout=5000)

        # Active state check: row 0 stays redacted and the unguessed player name is not leaked visibly.
        row0_name = page.locator("#row-0 .player-name")
        self.assertTrue(
            row0_name.evaluate("el => el.classList.contains('hidden')"),
            "Row 0 player name must remain hidden in active state after restoring legacy storage",
        )
        visible_body_text = page.evaluate("() => document.body.innerText || ''")
        self.assertNotIn(
            unguessed_player,
            visible_body_text,
            f"Active board must not visibly leak unguessed target {unguessed_player!r}",
        )

        # Trigger a row hint so saveCurrentProgress() re-persists the sanitized in-progress guessHistory.
        hint_btn_0 = page.locator("#hint-btn-0")
        hint_btn_0.wait_for(state="visible", timeout=5000)
        hint_btn_0.click()

        sanitized_in_progress = page.evaluate(
            """() => {
                const raw = localStorage.getItem('footy_v2_top_transfers_inprogress');
                return raw ? JSON.parse(raw)?.state?.guessHistory || [] : [];
            }"""
        )
        self.assertGreaterEqual(len(sanitized_in_progress), 2)
        for entry in sanitized_in_progress:
            self.assertNotIn(
                "target",
                entry,
                f"Sanitized in-progress guessHistory must strip legacy target property: {entry!r}",
            )

        # End the game and expand the Guess Timeline Drawer; legacy target must never render in timeline steps.
        page.locator("#give-up-btn").click()
        confirm_ok = page.locator("#fa-confirm-ok")
        confirm_ok.wait_for(state="visible", timeout=5000)
        confirm_ok.click()

        step_texts = self._assert_guess_timeline_drawer_interaction(
            page,
            route=route,
            expected_metric_labels=("Accuracy", "Hints Used", "Turning Point"),
            expected_step_substrings=("Legacy Wrong Guess",),
            min_steps=2,
        )
        self.assertEqual(
            page.locator("#modal-guess-timeline-panel .fa-timeline-step-target").count(),
            0,
            "Sanitized Top-10 timeline steps must not render any .fa-timeline-step-target spoiler nodes",
        )
        joined_steps = "\n".join(step_texts)
        self.assertNotIn(
            unguessed_player,
            joined_steps,
            f"Rendered timeline steps must not leak unguessed target {unguessed_player!r}",
        )

        persisted_history = page.evaluate(
            """(puzzleNum) => {
                const raw = localStorage.getItem('footy_v2_top_transfers');
                const parsed = raw ? JSON.parse(raw) : null;
                return parsed?.history?.[String(puzzleNum)]?.guessHistory || [];
            }""",
            seeded["puzzleNum"],
        )
        self.assertGreaterEqual(len(persisted_history), 2)
        for entry in persisted_history:
            self.assertNotIn(
                "target",
                entry,
                f"Persisted completed guessHistory must not retain legacy target: {entry!r}",
            )

        self.assert_no_page_errors(guard, "top_transfers legacy target spoiler sanitization")

    def test_club_connect_solo_win_reveal_keeps_cards_visible_on_wrapper(self):
        """Winning Solo Daily Club Connect animates #card-wrapper-* and preserves rotateY(180deg) on #card-revealed-*."""
        page, guard = self.open_isolated_page(
            viewport=MOBILE_VIEWPORT,
            reduced_motion="no-preference",
        )
        page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
        page.goto(self.url_for("/games/club_connect.html"), wait_until="networkidle")

        correct_club = page.evaluate(
            "() => (typeof DAILY_CLUBCONNECT_GAME !== 'undefined' && DAILY_CLUBCONNECT_GAME.club) || ''"
        )
        self.assertTrue(correct_club, "DAILY_CLUBCONNECT_GAME.club must be populated")

        page.locator("#guess-input").fill(correct_club)
        page.locator("#submit-btn").click()

        page.locator("#result-modal").wait_for(state="visible", timeout=10000)
        page.wait_for_function(
            """() => {
                for (let i = 0; i < 5; i++) {
                    const wrapper = document.getElementById(`card-wrapper-${i}`);
                    const inner = document.getElementById(`card-inner-${i}`);
                    const revealed = document.getElementById(`card-revealed-${i}`);
                    if (!wrapper || !inner || !revealed) return false;
                    if (!wrapper.classList.contains('fa-reveal-hero')) return false;
                    if (!inner.classList.contains('flipped')) return false;
                    if (!revealed.classList.contains('answer-revealed')) return false;
                    const anims = typeof wrapper.getAnimations === 'function' ? wrapper.getAnimations() : [];
                    if (anims.some((a) => a.playState === 'running')) return false;
                    if (parseFloat(getComputedStyle(wrapper).opacity) < 0.99) return false;
                }
                return true;
            }""",
            timeout=10000,
        )

        page.keyboard.press("Escape")
        page.locator("#result-modal").wait_for(state="hidden", timeout=5000)

        card_states = page.evaluate(
            """() => {
                const states = [];
                for (let i = 0; i < 5; i++) {
                    const wrapper = document.getElementById(`card-wrapper-${i}`);
                    const revealed = document.getElementById(`card-revealed-${i}`);
                    const rect = revealed.getBoundingClientRect();
                    const revStyle = getComputedStyle(revealed);
                    const wrapStyle = getComputedStyle(wrapper);
                    states.push({
                        index: i,
                        wrapperHasHero: wrapper.classList.contains('fa-reveal-hero'),
                        wrapperOpacity: parseFloat(wrapStyle.opacity),
                        revealedHasHero: revealed.classList.contains('fa-reveal-hero'),
                        revealedHasAnswer: revealed.classList.contains('answer-revealed'),
                        revealedTransform: revStyle.transform,
                        revealedVisibility: revStyle.visibility,
                        revealedOpacity: parseFloat(revStyle.opacity),
                        width: rect.width,
                        height: rect.height,
                    });
                }
                return states;
            }"""
        )

        self.assertEqual(len(card_states), 5)
        for state in card_states:
            idx = state["index"]
            self.assertTrue(
                state["wrapperHasHero"],
                f"#card-wrapper-{idx} must carry .fa-reveal-hero on fresh Solo Daily win",
            )
            self.assertAlmostEqual(
                state["wrapperOpacity"],
                1.0,
                places=2,
                msg=f"#card-wrapper-{idx} must settle at opacity 1",
            )
            self.assertFalse(
                state["revealedHasHero"],
                f"#card-revealed-{idx} must not carry .fa-reveal-hero (breaks 3D backface transform)",
            )
            self.assertTrue(
                state["revealedHasAnswer"],
                f"#card-revealed-{idx} must retain .answer-revealed",
            )
            self.assertEqual(
                state["revealedTransform"],
                "matrix3d(-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1)",
                f"#card-revealed-{idx} must preserve rotateY(180deg) 3D transform",
            )
            self.assertEqual(state["revealedVisibility"], "visible")
            self.assertGreater(state["revealedOpacity"], 0.99)
            self.assertGreater(state["width"], 0)
            self.assertGreater(state["height"], 0)

        self.assert_no_page_errors(guard, "club_connect solo daily win reveal")

    def _show_played_with_result_modal(self, page, *, score: int = 5, max_score: int = 5):
        """Show #result-modal on a played_with page, reusing a stored FootyModal instance."""
        page.evaluate(
            """({ score, maxScore }) => {
                const meta = window.FootyUI.getActiveGameMetadata();
                if (!window.__faTestResultModal) {
                    window.__faTestResultModal = new window.FootyUI.FootyModal({});
                }
                window.__faTestResultModal.show({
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
        page.locator("#result-modal").wait_for(state="visible", timeout=5000)

    def test_social_share_lazy_rebind_and_receiver_preserving_popup_en_and_es(self):
        """Opening #result-modal rebinds lazy share exports and opens receiver-preserving WhatsApp/X popups."""
        cases = (
            ("en", "/games/played_with.html", "Opening WhatsApp…", "Opening X…"),
            ("es", "/es/games/played_with.html", "Abriendo WhatsApp…", "Abriendo X…"),
        )
        for lang, route, expected_wa_toast, expected_x_toast in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._open_game_page(route)
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal "
                    "&& typeof window.FootyUI.shareWhatsApp === 'function' "
                    "&& typeof window.FootyUI.shareX === 'function')",
                    timeout=5000,
                )

                # Capture the initial _bindLazy wrapper references before #result-modal opens.
                page.evaluate(
                    """() => {
                        window.__faInitialShareWA = window.FootyUI.shareWhatsApp;
                        window.__faInitialShareX = window.FootyUI.shareX;
                        window.__faOpenCalls = [];
                        window.open = function(url, target) {
                            const popup = { closed: false, opener: window };
                            window.__faOpenCalls.push({
                                receiverIsWindow: this === window,
                                url: String(url || ''),
                                target: String(target || ''),
                                popup,
                            });
                            return popup;
                        };
                    }"""
                )

                # Show #result-modal -> preloads share chunk and rebinds exports synchronously.
                self._show_played_with_result_modal(page)
                page.wait_for_function(
                    "() => window.FootyUI.shareWhatsApp !== window.__faInitialShareWA "
                    "&& window.FootyUI.shareX !== window.__faInitialShareX",
                    timeout=10000,
                )

                rebind_state = page.evaluate(
                    """() => ({
                        waRebound: window.FootyUI.shareWhatsApp !== window.__faInitialShareWA,
                        xRebound: window.FootyUI.shareX !== window.__faInitialShareX,
                        waIsFn: typeof window.FootyUI.shareWhatsApp === 'function',
                        xIsFn: typeof window.FootyUI.shareX === 'function',
                    })"""
                )
                self.assertTrue(
                    rebind_state["waRebound"] and rebind_state["waIsFn"],
                    f"{route}: window.FootyUI.shareWhatsApp must rebind from _bindLazy wrapper to direct export",
                )
                self.assertTrue(
                    rebind_state["xRebound"] and rebind_state["xIsFn"],
                    f"{route}: window.FootyUI.shareX must rebind from _bindLazy wrapper to direct export",
                )

                # Click #modal-whatsapp-btn -> receiver-preserving window.open, opener nulled, success toast.
                wa_btn = page.locator("#modal-whatsapp-btn")
                wa_btn.wait_for(state="visible", timeout=5000)
                wa_btn.click()

                page.wait_for_function("() => window.__faOpenCalls.length === 1", timeout=5000)
                wa_toast = page.locator(".fa-toast-item.fa-toast-success").last
                wa_toast.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    wa_toast.inner_text().strip(),
                    expected_wa_toast,
                    f"{route}: clicking #modal-whatsapp-btn must show localized success toast",
                )

                wa_call = page.evaluate(
                    """() => {
                        const c = window.__faOpenCalls[0];
                        return {
                            receiverIsWindow: c.receiverIsWindow,
                            url: c.url,
                            target: c.target,
                            openerIsNull: c.popup.opener === null,
                        };
                    }"""
                )
                self.assertTrue(
                    wa_call["receiverIsWindow"],
                    f"{route}: WhatsApp window.open must preserve window receiver (this === window)",
                )
                self.assertEqual(wa_call["target"], "_blank")
                self.assertTrue(
                    wa_call["url"].startswith("https://api.whatsapp.com/send?text="),
                    f"{route}: unexpected WhatsApp intent URL: {wa_call['url']!r}",
                )
                wa_text = (parse_qs(urlparse(wa_call["url"]).query).get("text") or [""])[0]
                self.assertIn("utm_source=whatsapp", wa_text)
                self.assertTrue(
                    wa_call["openerIsNull"],
                    f"{route}: WhatsApp popup.opener must be nulled after open",
                )

                # Click #modal-x-btn -> receiver-preserving window.open, opener nulled, success toast.
                x_btn = page.locator("#modal-x-btn")
                x_btn.wait_for(state="visible", timeout=5000)
                x_btn.click()

                page.wait_for_function("() => window.__faOpenCalls.length === 2", timeout=5000)
                x_toast = page.locator(".fa-toast-item.fa-toast-success").last
                x_toast.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    x_toast.inner_text().strip(),
                    expected_x_toast,
                    f"{route}: clicking #modal-x-btn must show localized success toast",
                )

                x_call = page.evaluate(
                    """() => {
                        const c = window.__faOpenCalls[1];
                        return {
                            receiverIsWindow: c.receiverIsWindow,
                            url: c.url,
                            target: c.target,
                            openerIsNull: c.popup.opener === null,
                        };
                    }"""
                )
                self.assertTrue(
                    x_call["receiverIsWindow"],
                    f"{route}: X window.open must preserve window receiver (this === window)",
                )
                self.assertEqual(x_call["target"], "_blank")
                self.assertTrue(
                    x_call["url"].startswith("https://x.com/intent/tweet?text="),
                    f"{route}: unexpected X intent URL: {x_call['url']!r}",
                )
                x_text = (parse_qs(urlparse(x_call["url"]).query).get("text") or [""])[0]
                self.assertIn("utm_source=x_twitter", x_text)
                self.assertTrue(
                    x_call["openerIsNull"],
                    f"{route}: X popup.opener must be nulled after open",
                )

                self.assert_no_page_errors(guard, f"social share lazy rebind & popup open ({lang})")

    def test_social_share_blocked_popup_clipboard_fallback_en_and_es(self):
        """Blocked popups (null and { closed: true }) fall back to clipboard copy with localized info toast."""
        cases = (
            (
                "en",
                "/games/played_with.html",
                "Pop-up blocked — result copied to clipboard! 📋",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "Ventana bloqueada — ¡resultado copiado al portapapeles! 📋",
            ),
        )
        for lang, route, expected_info_toast in cases:
            for blocked_mode in ("null", "closed_popup"):
                with self.subTest(lang=lang, route=route, blocked_mode=blocked_mode):
                    page, guard = self._open_game_page(route)
                    page.wait_for_function(
                        "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)",
                        timeout=5000,
                    )

                    page.evaluate(
                        """(blockedMode) => {
                            window.__faOpenCalls = [];
                            window.__faCopiedTexts = [];
                            window.open = function(url, target) {
                                window.__faOpenCalls.push({
                                    receiverIsWindow: this === window,
                                    url: String(url || ''),
                                    target: String(target || ''),
                                });
                                return blockedMode === 'closed_popup' ? { closed: true } : null;
                            };
                            Object.defineProperty(navigator, 'clipboard', {
                                configurable: true,
                                value: {
                                    writeText: (text) => {
                                        window.__faCopiedTexts.push(String(text || ''));
                                        return Promise.resolve();
                                    },
                                },
                            });
                        }""",
                        blocked_mode,
                    )

                    self._show_played_with_result_modal(page)

                    # 1. WhatsApp blocked popup -> clipboard copy + localized info toast
                    page.locator("#modal-whatsapp-btn").click()
                    page.wait_for_function(
                        "() => window.__faCopiedTexts.length === 1", timeout=5000
                    )
                    wa_toast = page.locator(".fa-toast-item.fa-toast-info").last
                    wa_toast.wait_for(state="visible", timeout=5000)
                    self.assertEqual(
                        wa_toast.inner_text().strip(),
                        expected_info_toast,
                        f"{route} ({blocked_mode}): WhatsApp blocked popup must show clipboard info toast",
                    )

                    # 2. X blocked popup -> clipboard copy + localized info toast
                    page.locator("#modal-x-btn").click()
                    page.wait_for_function(
                        "() => window.__faCopiedTexts.length === 2", timeout=5000
                    )
                    x_toast = page.locator(".fa-toast-item.fa-toast-info").last
                    x_toast.wait_for(state="visible", timeout=5000)
                    self.assertEqual(
                        x_toast.inner_text().strip(),
                        expected_info_toast,
                        f"{route} ({blocked_mode}): X blocked popup must show clipboard info toast",
                    )

                    captured = page.evaluate(
                        """() => ({
                            openCalls: window.__faOpenCalls,
                            copiedTexts: window.__faCopiedTexts,
                        })"""
                    )
                    self.assertEqual(len(captured["openCalls"]), 2)
                    self.assertTrue(all(c["receiverIsWindow"] for c in captured["openCalls"]))
                    self.assertTrue(
                        captured["openCalls"][0]["url"].startswith(
                            "https://api.whatsapp.com/send?text="
                        )
                    )
                    self.assertTrue(
                        captured["openCalls"][1]["url"].startswith(
                            "https://x.com/intent/tweet?text="
                        )
                    )
                    self.assertIn("utm_source=whatsapp", captured["copiedTexts"][0])
                    self.assertIn("utm_source=x_twitter", captured["copiedTexts"][1])
                    self.assertTrue(
                        page.locator("#fa-manual-copy-box").count() == 0
                        or page.locator("#fa-manual-copy-box").is_hidden(),
                        f"{route} ({blocked_mode}): #fa-manual-copy-box must stay hidden when clipboard succeeds",
                    )

                    self.assert_no_page_errors(
                        guard,
                        f"social share blocked-popup clipboard fallback ({lang}, {blocked_mode})",
                    )

    def test_social_share_manual_copy_fallback_and_modal_reopen_reset_en_and_es(self):
        """Blocked popup + failing clipboard/execCommand renders focused manual-copy textarea and hides it on modal reopen."""
        cases = (
            (
                "en",
                "/games/played_with.html",
                "Copy your result manually:",
                "Pop-up blocked — copy your result below.",
            ),
            (
                "es",
                "/es/games/played_with.html",
                "Copia tu resultado manualmente:",
                "Ventana bloqueada — copia tu resultado abajo.",
            ),
        )
        for lang, route, expected_prompt, expected_error_toast in cases:
            with self.subTest(lang=lang, route=route):
                page, guard = self._open_game_page(route)
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && window.FootyUI.FootyModal)",
                    timeout=5000,
                )

                page.evaluate(
                    """() => {
                        window.__faOpenCalls = [];
                        window.open = function(url, target) {
                            window.__faOpenCalls.push({
                                receiverIsWindow: this === window,
                                url: String(url || ''),
                                target: String(target || ''),
                            });
                            return null;
                        };
                        Object.defineProperty(navigator, 'clipboard', {
                            configurable: true,
                            value: {
                                writeText: () => Promise.reject(new Error('Clipboard denied')),
                            },
                        });
                        document.execCommand = () => false;
                    }"""
                )

                self._show_played_with_result_modal(page)

                manual_box = page.locator("#fa-manual-copy-box")
                manual_label = page.locator("#fa-manual-copy-label")
                manual_ta = page.locator("#fa-manual-copy-textarea")

                # 1. WhatsApp manual-copy fallback
                page.locator("#modal-whatsapp-btn").click()
                manual_box.wait_for(state="visible", timeout=5000)
                manual_label.wait_for(state="visible", timeout=5000)
                manual_ta.wait_for(state="visible", timeout=5000)

                self.assertEqual(
                    (manual_label.text_content() or "").strip(),
                    expected_prompt,
                    f"{route}: #fa-manual-copy-label must render localized prompt",
                )
                wa_ta_state = page.evaluate(
                    """() => {
                        const ta = document.getElementById('fa-manual-copy-textarea');
                        return {
                            readOnly: Boolean(ta && ta.readOnly),
                            hasReadonlyAttr: Boolean(ta && ta.hasAttribute('readonly')),
                            isFocused: Boolean(ta && document.activeElement === ta),
                            value: ta ? ta.value : '',
                        };
                    }"""
                )
                self.assertTrue(wa_ta_state["readOnly"] and wa_ta_state["hasReadonlyAttr"])
                self.assertTrue(
                    wa_ta_state["isFocused"],
                    f"{route}: #fa-manual-copy-textarea must be focused on WhatsApp fallback",
                )
                self.assertIn("utm_source=whatsapp", wa_ta_state["value"])

                wa_err_toast = page.locator(".fa-toast-item.fa-toast-error").last
                wa_err_toast.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    wa_err_toast.inner_text().strip(),
                    expected_error_toast,
                    f"{route}: WhatsApp manual-copy fallback must show localized error toast",
                )

                # 2. X manual-copy fallback updates textarea text and keeps it focused
                page.locator("#modal-x-btn").click()
                page.wait_for_function(
                    "() => (document.getElementById('fa-manual-copy-textarea')?.value || '')"
                    ".includes('utm_source=x_twitter')",
                    timeout=5000,
                )
                x_ta_state = page.evaluate(
                    """() => {
                        const ta = document.getElementById('fa-manual-copy-textarea');
                        return {
                            readOnly: Boolean(ta && ta.readOnly),
                            isFocused: Boolean(ta && document.activeElement === ta),
                            value: ta ? ta.value : '',
                        };
                    }"""
                )
                self.assertTrue(x_ta_state["readOnly"])
                self.assertTrue(
                    x_ta_state["isFocused"],
                    f"{route}: #fa-manual-copy-textarea must be focused on X fallback",
                )
                self.assertIn("utm_source=x_twitter", x_ta_state["value"])

                x_err_toast = page.locator(".fa-toast-item.fa-toast-error").last
                x_err_toast.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    x_err_toast.inner_text().strip(),
                    expected_error_toast,
                    f"{route}: X manual-copy fallback must show localized error toast",
                )

                # 3. Reopening #result-modal fresh hides #fa-manual-copy-box
                self._show_played_with_result_modal(page)
                manual_box.wait_for(state="hidden", timeout=5000)
                self.assertTrue(
                    manual_box.evaluate("el => el.classList.contains('hidden')"),
                    f"{route}: reopening #result-modal must hide #fa-manual-copy-box",
                )

                self.assert_no_page_errors(
                    guard, f"social share manual-copy fallback & modal reopen reset ({lang})"
                )

    @staticmethod
    def _read_shortcuts_modal_rows(page) -> list[tuple[str, list[str]]]:
        """Return (label, [keycaps...]) tuples for all rendered .fa-shortcuts-row entries."""
        return page.evaluate(
            """() => Array.from(document.querySelectorAll('#fa-shortcuts-modal .fa-shortcuts-row')).map(
                (row) => [
                    (row.querySelector('.fa-shortcuts-label')?.textContent || '').trim(),
                    Array.from(row.querySelectorAll('.fa-kbd')).map((k) => (k.textContent || '').trim()),
                ]
            )"""
        )

    def test_footy_shortcuts_modal_capability_rows_and_global_hotkeys(self):
        """FootyShortcuts mounts footer button, renders capability-filtered modal rows, and handles ?, /, H, S, Esc."""
        route_cases = (
            (
                "lobby",
                "/index.html",
                [
                    ("Open statistics", ["S"]),
                    ("Toggle shortcuts guide", ["?"]),
                    ("Close modal or list", ["Esc"]),
                ],
            ),
            (
                "more_or_less",
                "/games/more_or_less.html",
                [
                    ("Choose More (when focused)", ["↑", "M"]),
                    ("Choose Less (when focused)", ["↓", "L"]),
                    ("Open statistics", ["S"]),
                    ("Toggle shortcuts guide", ["?"]),
                    ("Close modal or list", ["Esc"]),
                ],
            ),
            (
                "played_with",
                "/games/played_with.html",
                [
                    ("Focus guess input", ["/"]),
                    ("Reveal hint", ["H"]),
                    ("Open statistics", ["S"]),
                    ("Toggle shortcuts guide", ["?"]),
                    ("Submit autocomplete pick", ["Enter"]),
                    ("Close modal or list", ["Esc"]),
                ],
            ),
        )

        for label, route, expected_rows in route_cases:
            with self.subTest(route_kind=label, route=route):
                page, guard = self._open_game_page(route, viewport={"width": 1280, "height": 860})

                # Wait for #fa-shortcuts-footer-btn (also ensures lazy FootyShortcuts.init() on lobby)
                footer_btn = page.locator("#fa-shortcuts-footer-btn")
                footer_btn.wait_for(state="visible", timeout=8000)

                modal = page.locator("#fa-shortcuts-modal")
                modal_dialog = page.locator('#fa-shortcuts-modal[role="dialog"][aria-modal="true"]')

                # 1. Open modal via '?' and wait for lazy FootyDialog + modal i18n hydration
                page.keyboard.press("?")
                modal_dialog.wait_for(state="visible", timeout=5000)
                page.wait_for_function(
                    "() => (document.getElementById('fa-shortcuts-title')?.textContent || '').trim() === 'Keyboard Shortcuts'",
                    timeout=5000,
                )
                rows = [tuple(row) for row in self._read_shortcuts_modal_rows(page)]
                self.assertEqual(
                    len(rows),
                    len(expected_rows),
                    f"{route}: unexpected .fa-shortcuts-row count ({rows})",
                )
                self.assertEqual(
                    rows,
                    expected_rows,
                    f"{route}: capability-filtered .fa-shortcuts-row labels/keycaps mismatch",
                )

                # 2. Close via Escape
                page.keyboard.press("Escape")
                modal.wait_for(state="hidden", timeout=5000)

                # 3. Reopen via '?' and close via '?' toggle
                page.keyboard.press("?")
                modal_dialog.wait_for(state="visible", timeout=5000)
                page.keyboard.press("?")
                modal.wait_for(state="hidden", timeout=5000)

                # 4. Reopen via '?' and close via #fa-shortcuts-close-btn
                page.keyboard.press("?")
                modal_dialog.wait_for(state="visible", timeout=5000)
                page.locator("#fa-shortcuts-close-btn").click()
                modal.wait_for(state="hidden", timeout=5000)

                if route == "/games/played_with.html":
                    # '/' focuses #guess-input
                    guess_input = page.locator("#guess-input")
                    guess_input.wait_for(state="visible", timeout=5000)
                    page.evaluate("() => document.activeElement?.blur?.()")
                    page.keyboard.press("/")
                    self.assertEqual(
                        page.evaluate("() => document.activeElement?.id || ''"),
                        "guess-input",
                        f"{route}: pressing '/' must focus #guess-input",
                    )
                    # Blur empty #guess-input via Escape so global hotkeys resume
                    page.keyboard.press("Escape")
                    self.assertNotEqual(
                        page.evaluate("() => document.activeElement?.id || ''"),
                        "guess-input",
                        f"{route}: pressing Escape in empty #guess-input must blur input",
                    )

                    # 'h' triggers played_with onHint handler (reveals nationality hint)
                    nat_btn = page.locator("#hint-nat-btn")
                    nat_badge = page.locator("#player-nat-badge")
                    nat_btn.wait_for(state="visible", timeout=5000)
                    page.keyboard.press("h")
                    nat_btn.wait_for(state="hidden", timeout=5000)
                    nat_badge.wait_for(state="visible", timeout=5000)

                    # 's' opens #stats-modal
                    stats_modal = page.locator("#stats-modal")
                    page.keyboard.press("s")
                    stats_modal.wait_for(state="visible", timeout=5000)
                    page.keyboard.press("Escape")
                    stats_modal.wait_for(state="hidden", timeout=5000)

                self.assert_no_page_errors(guard, f"footy shortcuts capability & hotkeys ({route})")

    def test_footy_shortcuts_guards_focus_restoration_and_es_i18n(self):
        """FootyShortcuts enforces typing/modal guards, restores focus to footer button, and localizes ES routes."""
        # Part 1: Guard rails and focus restoration on /games/played_with.html
        route = "/games/played_with.html"
        page, guard = self._open_game_page(route, viewport={"width": 1280, "height": 860})

        footer_btn = page.locator("#fa-shortcuts-footer-btn")
        footer_btn.wait_for(state="visible", timeout=8000)
        guess_input = page.locator("#guess-input")
        guess_input.wait_for(state="visible", timeout=5000)
        modal = page.locator("#fa-shortcuts-modal")

        # 1. Typing-target guard: typing '?' inside #guess-input must NOT open #fa-shortcuts-modal
        guess_input.click()
        guess_input.type("?")
        self.assertEqual(
            guess_input.input_value(),
            "?",
            f"{route}: typing '?' inside #guess-input must insert '?' into the input",
        )
        self.assertTrue(
            modal.count() == 0 or modal.is_hidden(),
            f"{route}: isTypingTarget must suppress #fa-shortcuts-modal while typing '?'",
        )

        # 2. Empty-input Escape blur: clear input while focused, press Escape -> blurs #guess-input
        guess_input.fill("")
        self.assertEqual(
            page.evaluate("() => document.activeElement?.id || ''"),
            "guess-input",
        )
        page.keyboard.press("Escape")
        self.assertNotEqual(
            page.evaluate("() => document.activeElement?.id || ''"),
            "guess-input",
            f"{route}: pressing Escape in empty #guess-input must blur it",
        )

        # 3. Focus restoration: open modal via #fa-shortcuts-footer-btn, close with Escape -> focus returns
        footer_btn.click()
        modal.wait_for(state="visible", timeout=5000)
        self.assertEqual(
            page.evaluate("() => document.activeElement?.id || ''"),
            "fa-shortcuts-close-btn",
            f"{route}: opening #fa-shortcuts-modal must move initial focus to #fa-shortcuts-close-btn",
        )
        page.keyboard.press("Escape")
        modal.wait_for(state="hidden", timeout=5000)
        self.assertEqual(
            page.evaluate("() => document.activeElement?.id || ''"),
            "fa-shortcuts-footer-btn",
            f"{route}: closing #fa-shortcuts-modal with Escape must restore focus to #fa-shortcuts-footer-btn",
        )

        # 4. Active-modal guard: open #stats-modal via 's', press '?' -> #fa-shortcuts-modal stays hidden
        stats_modal = page.locator("#stats-modal")
        page.keyboard.press("s")
        stats_modal.wait_for(state="visible", timeout=5000)
        page.keyboard.press("?")
        self.assertTrue(
            modal.is_hidden(),
            f"{route}: isAnyModalOpen must block #fa-shortcuts-modal behind #stats-modal",
        )
        self.assertTrue(
            stats_modal.is_visible(),
            f"{route}: #stats-modal must remain open after suppressed '?' keypress",
        )
        page.keyboard.press("Escape")
        stats_modal.wait_for(state="hidden", timeout=5000)

        self.assert_no_page_errors(guard, f"footy shortcuts guards & focus restoration ({route})")

        # Part 2: Localized Spanish routes confirm lazy i18n rendering of labels and keycaps
        es_cases = (
            (
                "es_played_with",
                "/es/games/played_with.html",
                [
                    ("Enfocar campo de respuesta", ["/"]),
                    ("Revelar pista", ["H"]),
                    ("Abrir estadísticas", ["S"]),
                    ("Abrir o cerrar guía de atajos", ["?"]),
                    ("Enviar selección del autocompletado", ["Enter"]),
                    ("Cerrar ventana o lista", ["Esc"]),
                ],
            ),
            (
                "es_lobby",
                "/es/index.html",
                [
                    ("Abrir estadísticas", ["S"]),
                    ("Abrir o cerrar guía de atajos", ["?"]),
                    ("Cerrar ventana o lista", ["Esc"]),
                ],
            ),
        )
        for label, es_route, expected_es_rows in es_cases:
            with self.subTest(localized=label, route=es_route):
                es_page, es_guard = self._open_game_page(
                    es_route, viewport={"width": 1280, "height": 860}
                )
                es_footer_btn = es_page.locator("#fa-shortcuts-footer-btn")
                es_footer_btn.wait_for(state="visible", timeout=8000)

                es_modal = es_page.locator("#fa-shortcuts-modal")
                es_modal_dialog = es_page.locator(
                    '#fa-shortcuts-modal[role="dialog"][aria-modal="true"]'
                )
                es_page.keyboard.press("?")
                es_modal_dialog.wait_for(state="visible", timeout=5000)

                # Wait for lazy modal i18n dictionary to hydrate Spanish strings
                es_page.wait_for_function(
                    "() => (document.getElementById('fa-shortcuts-title')?.textContent || '').trim() === 'Atajos de Teclado'",
                    timeout=5000,
                )
                self.assertEqual(
                    es_page.locator("#fa-shortcuts-modal .fa-shortcuts-subtitle")
                    .inner_text()
                    .strip(),
                    "CONTROLES DE ESCRITORIO",
                    f"{es_route}: .fa-shortcuts-subtitle must render Spanish label",
                )
                es_rows = [tuple(row) for row in self._read_shortcuts_modal_rows(es_page)]
                self.assertEqual(
                    es_rows,
                    expected_es_rows,
                    f"{es_route}: localized .fa-shortcuts-row labels/keycaps mismatch",
                )

                es_page.keyboard.press("Escape")
                es_modal.wait_for(state="hidden", timeout=5000)
                self.assert_no_page_errors(es_guard, f"footy shortcuts ES i18n ({es_route})")

    def test_give_up_rescue_modal_rendering_and_hint_rescue_e2e(self):
        """Give Up modal renders rescue actions by capability, executes board hints, and omits exhausted hints."""
        cases = (
            ("passport_fc", "/games/passport_fc.html", True),
            ("player_chain", "/games/player_chain.html", True),
            ("anyone_but", "/games/anyone_but.html", False),
        )
        for game_id, route, expects_hint_rescue in cases:
            with self.subTest(game=game_id, route=route):
                page, guard = self._open_game_page(route, wait_until="load")
                self._dismiss_how_to_play_if_visible(page)
                page.wait_for_function(
                    "() => Boolean(window.FootyUI && typeof window.FootyUI.confirm === 'function')",
                    timeout=8000,
                )

                # Intercept FootyUI.trackEvent to assert rescue telemetry without mutating game logic.
                page.evaluate(
                    """() => {
                        window.__giveUpTrackedEvents = [];
                        const orig = window.FootyUI.trackEvent;
                        window.FootyUI.trackEvent = function (name, params) {
                            window.__giveUpTrackedEvents.push({
                                name,
                                params: params ? { ...params } : null,
                            });
                            if (typeof orig === 'function') {
                                return orig.apply(this, arguments);
                            }
                            return undefined;
                        };
                    }"""
                )

                give_up_btn = page.locator("#give-up-btn")
                give_up_btn.wait_for(state="visible", timeout=5000)
                give_up_btn.click()

                confirm_ok = page.locator("#fa-confirm-ok")
                confirm_ok.wait_for(state="visible", timeout=5000)

                streak_note = page.locator("#fa-confirm-streak-note")
                streak_note.wait_for(state="visible", timeout=5000)
                self.assertEqual(
                    streak_note.get_attribute("data-tone"),
                    "warn",
                    f"{route}: zero-score Give Up must render #fa-confirm-streak-note[data-tone='warn']",
                )

                switch_link = page.locator("#fa-confirm-switch")
                switch_link.wait_for(state="visible", timeout=5000)
                switch_href = (switch_link.get_attribute("href") or "").strip()
                self.assertTrue(
                    switch_href.endswith(".html") and not switch_href.startswith("http"),
                    f"{route}: #fa-confirm-switch must render a valid local .html link, got {switch_href!r}",
                )
                self.assertNotIn(
                    f"{game_id}.html",
                    switch_href,
                    f"{route}: #fa-confirm-switch must not point back to {game_id}",
                )

                rescue_btn = page.locator("#fa-confirm-rescue")
                if not expects_hint_rescue:
                    self.assertEqual(
                        rescue_btn.count(),
                        0,
                        f"{route}: hintless mode must omit #fa-confirm-rescue",
                    )
                    page.locator("#fa-confirm-cancel").click()
                    page.wait_for_function(
                        "() => !document.querySelector('.fa-confirm-backdrop')",
                        timeout=5000,
                    )
                    self.assert_no_page_errors(guard, f"give up rescue modal ({route})")
                    continue

                rescue_btn.wait_for(state="visible", timeout=5000)
                rescue_btn.click()

                # Confirm modal closes immediately when hint rescue is chosen.
                page.wait_for_function(
                    "() => !document.querySelector('.fa-confirm-backdrop')",
                    timeout=5000,
                )

                # Verify the underlying board hint action actually executed.
                if game_id == "passport_fc":
                    hint_box = page.locator("#hint-display-box")
                    hint_box.wait_for(state="visible", timeout=5000)
                    hint_text = (page.locator("#hint-display-text").inner_text() or "").strip()
                    self.assertTrue(
                        bool(hint_text),
                        f"{route}: clicking #fa-confirm-rescue must reveal non-empty #hint-display-text",
                    )
                elif game_id == "player_chain":
                    nat_badge = page.locator("#player-nat-badge")
                    nat_badge.wait_for(state="visible", timeout=5000)
                    self.assertTrue(
                        page.locator("#hint-nat-btn").is_hidden(),
                        f"{route}: clicking #fa-confirm-rescue must consume #hint-nat-btn",
                    )
                    # Exhausted-hint edge case: reopening Give Up omits #fa-confirm-rescue cleanly.
                    give_up_btn.click()
                    confirm_ok.wait_for(state="visible", timeout=5000)
                    self.assertEqual(
                        page.locator("#fa-confirm-rescue").count(),
                        0,
                        f"{route}: exhausted-hint state must omit #fa-confirm-rescue on reopen",
                    )
                    page.locator("#fa-confirm-cancel").click()
                    page.wait_for_function(
                        "() => !document.querySelector('.fa-confirm-backdrop')",
                        timeout=5000,
                    )

                tracked = page.evaluate("() => window.__giveUpTrackedEvents || []")
                hint_events = [e for e in tracked if e.get("name") == "give_up_rescue_hint"]
                self.assertEqual(
                    len(hint_events),
                    1,
                    f"{route}: expected exactly one give_up_rescue_hint event, got {tracked!r}",
                )
                self.assertEqual(hint_events[0]["params"].get("from_game"), game_id)
                self.assertEqual(hint_events[0]["params"].get("surface"), "give_up_modal")
                self.assert_no_page_errors(guard, f"give up hint rescue ({route})")

    def test_give_up_rescue_cross_game_switch_and_archive_suppression_e2e(self):
        """Give Up cross-game switch tracks give_up_rescue_switch before navigating; archive routes suppress solo extras."""
        with self.subTest(case="cross_game_switch", route="/games/passport_fc.html"):
            route = "/games/passport_fc.html"
            page, guard = self._open_game_page(route, wait_until="load")
            self._dismiss_how_to_play_if_visible(page)
            page.wait_for_function(
                "() => Boolean(window.FootyUI && typeof window.FootyUI.confirm === 'function')",
                timeout=8000,
            )

            # Persist intercepted trackEvent calls in sessionStorage so they survive navigation.
            page.evaluate(
                """() => {
                    sessionStorage.removeItem('__giveUpSwitchEvents');
                    const orig = window.FootyUI.trackEvent;
                    window.FootyUI.trackEvent = function (name, params) {
                        const prev = JSON.parse(sessionStorage.getItem('__giveUpSwitchEvents') || '[]');
                        prev.push({ name, params: params ? { ...params } : null });
                        sessionStorage.setItem('__giveUpSwitchEvents', JSON.stringify(prev));
                        if (typeof orig === 'function') {
                            return orig.apply(this, arguments);
                        }
                        return undefined;
                    };
                }"""
            )

            page.locator("#give-up-btn").click()
            switch_link = page.locator("#fa-confirm-switch")
            switch_link.wait_for(state="visible", timeout=5000)

            target_href = (switch_link.get_attribute("href") or "").strip()
            self.assertTrue(
                target_href.endswith(".html"),
                f"{route}: expected local .html switch href, got {target_href!r}",
            )
            expected_filename = target_href.rsplit("/", 1)[-1]
            expected_to_game = expected_filename.removesuffix(".html")

            with page.expect_navigation(wait_until="load", timeout=10000):
                switch_link.click()

            final_path = urlparse(page.url).path
            self.assertTrue(
                final_path.endswith(f"/{expected_filename}"),
                f"{route}: clicking #fa-confirm-switch must navigate to {expected_filename}, got {page.url!r}",
            )

            captured = page.evaluate(
                "() => JSON.parse(sessionStorage.getItem('__giveUpSwitchEvents') || '[]')"
            )
            switch_events = [e for e in captured if e.get("name") == "give_up_rescue_switch"]
            self.assertEqual(
                len(switch_events),
                1,
                f"{route}: expected one give_up_rescue_switch event before navigation, got {captured!r}",
            )
            self.assertEqual(switch_events[0]["params"].get("from_game"), "passport_fc")
            self.assertEqual(switch_events[0]["params"].get("to_game"), expected_to_game)
            self.assertEqual(switch_events[0]["params"].get("surface"), "give_up_modal")
            self.assertTrue(switch_events[0]["params"].get("useBeacon"))
            self.assert_no_page_errors(guard, "give up cross-game switch navigation")

        with self.subTest(case="archive_suppression", route="/games/passport_fc_d1.html"):
            archive_route = "/games/passport_fc_d1.html"
            page, guard = self._open_game_page(archive_route, wait_until="load")
            self._dismiss_how_to_play_if_visible(page)
            page.wait_for_function(
                """() => {
                    const clubEl = document.getElementById('anchor-club-name');
                    const clubText = clubEl ? (clubEl.textContent || '').trim() : '';
                    return Boolean(
                        window.FootyUI &&
                        typeof window.FootyUI.confirm === 'function' &&
                        clubText &&
                        clubText !== '...'
                    );
                }""",
                timeout=10000,
            )

            give_up_btn = page.locator("#give-up-btn")
            give_up_btn.wait_for(state="visible", timeout=5000)
            give_up_btn.click()

            confirm_ok = page.locator("#fa-confirm-ok")
            confirm_ok.wait_for(state="visible", timeout=5000)
            self.assertEqual(
                page.locator("#fa-confirm-streak-note").count(),
                0,
                f"{archive_route}: archive route must omit #fa-confirm-streak-note",
            )
            self.assertEqual(
                page.locator("#fa-confirm-switch").count(),
                0,
                f"{archive_route}: archive route must omit #fa-confirm-switch",
            )
            page.locator("#fa-confirm-cancel").click()
            page.wait_for_function(
                "() => !document.querySelector('.fa-confirm-backdrop')",
                timeout=5000,
            )
            self.assert_no_page_errors(guard, f"give up archive suppression ({archive_route})")

    def test_give_up_partial_surrender_preserves_seeded_streak_e2e(self):
        """Partial-progress surrender on passport_fc shows safe streak note, keeps GAVE UP title, and preserves prior-day streak."""
        route = "/games/passport_fc.html"
        html_text = (REPO_ROOT / "games" / "passport_fc.html").read_text(encoding="utf-8")
        puzzle_date_match = re.search(r'PUZZLE_DATE\s*=\s*"(\d{4}-\d{2}-\d{2})"', html_text)
        self.assertIsNotNone(
            puzzle_date_match,
            "games/passport_fc.html must declare PUZZLE_DATE for deterministic streak seeding",
        )
        puzzle_date = puzzle_date_match.group(1)
        prior_date = (date.fromisoformat(puzzle_date) - timedelta(days=1)).isoformat()

        puzzle_num_match = re.search(r"PUZZLE_NUMBER\s*=\s*(\d+)", html_text)
        puzzle_num = int(puzzle_num_match.group(1)) if puzzle_num_match else 1
        seeded_streak = 4

        page, guard = self.open_isolated_page(
            viewport={"width": 1280, "height": 860},
            accept_downloads=True,
        )
        # Pin browser UTC clock to active daily puzzle date so utcDayDiff stays 1 across UTC rollover.
        page.clock.install(time=f"{puzzle_date}T12:00:00Z")
        page.context.add_init_script(_INIT_SUPPRESS_MODALS_SCRIPT)
        page.add_init_script(
            f"""
            localStorage.setItem(
                'footy_v2_passport_fc',
                JSON.stringify({{
                    played: {seeded_streak},
                    won: {seeded_streak},
                    streak: {seeded_streak},
                    bestStreak: {seeded_streak},
                    lastPlayedDate: {json.dumps(prior_date)},
                    lastPuzzleNum: {max(0, puzzle_num - 1)},
                    history: {{}},
                }})
            );
            """
        )
        page.goto(self.url_for(route), wait_until="load")
        self._dismiss_how_to_play_if_visible(page)

        # Submit one deterministic correct answer for step 1 so score > 0.
        first_valid_player = page.evaluate(
            "() => (typeof DAILY_PASSPORT_GAME !== 'undefined' && DAILY_PASSPORT_GAME.steps?.[0]?.valid_players?.[0]) || ''"
        )
        self.assertTrue(
            bool(first_valid_player),
            f"{route}: DAILY_PASSPORT_GAME.steps[0].valid_players[0] must be non-empty",
        )

        guess_input = page.locator("#guess-input")
        guess_input.wait_for(state="visible", timeout=5000)
        guess_input.fill(first_valid_player)
        page.locator("#submit-btn").click()

        page.wait_for_function(
            "() => Number((document.getElementById('progress-step')?.textContent || '0').trim()) >= 2",
            timeout=5000,
        )

        # Open Give Up dialog and assert safe partial-credit streak note.
        page.locator("#give-up-btn").click()
        streak_note = page.locator("#fa-confirm-streak-note")
        streak_note.wait_for(state="visible", timeout=5000)
        self.assertEqual(
            streak_note.get_attribute("data-tone"),
            "safe",
            f"{route}: score > 0 Give Up must render #fa-confirm-streak-note[data-tone='safe']",
        )
        self.assertIn(
            str(seeded_streak),
            (streak_note.inner_text() or "").strip(),
            f"{route}: safe streak note must mention seeded {seeded_streak}-day streak",
        )

        # Confirm surrender and verify GAVE UP title and persisted partial outcome + preserved streak.
        page.locator("#fa-confirm-ok").click()
        result_modal = page.locator("#result-modal")
        result_modal.wait_for(state="visible", timeout=5000)
        modal_title = (page.locator("#modal-title").inner_text() or "").strip().upper()
        self.assertEqual(
            modal_title,
            "GAVE UP",
            f"{route}: partial surrender result modal must keep GAVE UP title, got {modal_title!r}",
        )

        persisted = page.evaluate(
            """() => {
                const raw = localStorage.getItem('footy_v2_passport_fc');
                return raw ? JSON.parse(raw) : null;
            }"""
        )
        self.assertIsNotNone(persisted, "Expected persisted footy_v2_passport_fc storage record")
        self.assertEqual(
            persisted.get("streak"),
            seeded_streak,
            f"{route}: partial surrender must preserve seeded streak {seeded_streak}, got {persisted!r}",
        )
        self.assertEqual(persisted.get("bestStreak"), seeded_streak)
        self.assertEqual(persisted.get("lastPlayedDate"), puzzle_date)

        hist_entry = (persisted.get("history") or {}).get(str(puzzle_num))
        self.assertIsNotNone(
            hist_entry,
            f"{route}: expected history entry for puzzle {puzzle_num} in {persisted!r}",
        )
        self.assertEqual(hist_entry.get("outcome"), "partial")
        self.assertFalse(hist_entry.get("won"))
        self.assertEqual(hist_entry.get("score"), 1)
        self.assert_no_page_errors(
            guard, f"give up partial surrender streak preservation ({route})"
        )


if __name__ == "__main__":
    unittest.main()

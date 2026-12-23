"""Playwright E2E tests for interactive UI flows in gameplay pages.

Covers:
1. FootyDropdown inline clear button and two-step Escape reset across both a
   club-catalog game and a sharded-player-catalog game.
2. Solve-time persistence and game stats modal display (#stats-val-besttime and
   #stats-val-avgtime).
3. Result modal PNG scorecard export (#modal-image-btn) lazy-loading the
   scorecard-image chunk on both a daily route and a nested league route.
4. Nested reminder modal stacking (#fa-modal-reminder-btn -> #fa-settings-modal)
   and two-step Escape unwind back through the result modal.
"""

from __future__ import annotations

import re
import tempfile
import unittest
from pathlib import Path

from tests._playwright_e2e_helpers import PlaywrightE2ETestCase

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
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

    def _open_game_page(self, rel_path: str, *, viewport: dict[str, int] | None = None):
        page, guard = self.open_isolated_page(
            viewport=viewport or {"width": 1280, "height": 860},
            accept_downloads=True,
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
        """Clicking #modal-image-btn lazy-loads scorecard-image chunk and downloads a valid PNG on daily and league routes."""
        cases = (
            ("daily_route", "/games/played_with.html", 5, 5),
            ("nested_league_route", "/leagues/premier-league/top-transfers/index.html", 8, 10),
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

                image_btn = page.locator("#modal-image-btn")
                image_btn.wait_for(state="visible", timeout=5000)

                with (
                    page.expect_response(
                        lambda resp: (
                            "/games/chunks/scorecard-image-" in resp.url
                            and resp.url.endswith(".js")
                        ),
                        timeout=10000,
                    ) as resp_info,
                    page.expect_download(timeout=15000) as download_info,
                ):
                    image_btn.click()

                self.assertEqual(
                    resp_info.value.status,
                    200,
                    f"{route}: lazy scorecard-image chunk must return HTTP 200",
                )

                download = download_info.value
                with tempfile.TemporaryDirectory() as tmpdir:
                    target = Path(tmpdir) / (download.suggested_filename or "scorecard.png")
                    download.save_as(str(target))
                    data = target.read_bytes()

                self.assertGreater(len(data), len(PNG_SIGNATURE), f"{route}: PNG must be non-empty")
                self.assertEqual(
                    data[:8],
                    PNG_SIGNATURE,
                    f"{route}: downloaded file does not start with 8-byte PNG signature",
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


if __name__ == "__main__":
    unittest.main()

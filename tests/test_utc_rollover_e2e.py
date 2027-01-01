"""Playwright E2E test suite for daily game UTC midnight rollover behavior."""

from __future__ import annotations

import re
import unittest
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import Page, expect

from tests._playwright_e2e_helpers import PlaywrightE2ETestCase

REPO_ROOT = Path(__file__).resolve().parent.parent
PUZZLE_DATE_RE = re.compile(r'const\s+PUZZLE_DATE\s*=\s*"(\d{4}-\d{2}-\d{2})"')

LOCALE_ROLLOVER_CASES = (
    (
        "en",
        "/games/top_transfers.html",
        {
            "title": "Today's new puzzle is live!",
            "desc": "Refresh to play today's daily puzzle.",
            "cta": "Play Today's Puzzle",
            "dismiss": "Dismiss",
        },
    ),
    (
        "es",
        "/es/games/top_transfers.html",
        {
            "title": "¡El nuevo reto de hoy está activo!",
            "desc": "Actualiza para jugar el reto diario de hoy.",
            "cta": "Jugar el de Hoy",
            "dismiss": "Cerrar",
        },
    ),
    (
        "pt",
        "/pt/games/top_transfers.html",
        {
            "title": "O novo desafio de hoje está no ar!",
            "desc": "Atualize para jogar o desafio diário de hoje.",
            "cta": "Jogar o de Hoje",
            "dismiss": "Fechar",
        },
    ),
)


def _read_stamped_puzzle_date(route: str) -> str:
    """Read the checked-in PUZZLE_DATE from the target daily shell HTML file on disk."""
    rel_path = re.sub(r"_(?:d|p)\d+\.html$", ".html", urlsplit(route).path.lstrip("/"))
    html_text = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
    match = PUZZLE_DATE_RE.search(html_text)
    if not match:
        raise AssertionError(f"Could not find stamped PUZZLE_DATE in {rel_path}")
    return match.group(1)


def _next_utc_date(iso_date: str) -> str:
    return (date.fromisoformat(iso_date) + timedelta(days=1)).isoformat()


def _wait_for_game_boot(page: Page) -> None:
    page.wait_for_function(
        "() => Boolean(window.FootyUI && window.FootyUI.FootyDailyProgress && window.FootyUI.FootyStorage && window.PUZZLE_DATE)",
        timeout=10000,
    )


def _dismiss_how_to_play_if_visible(page: Page) -> None:
    htp_modal = page.locator("#how-to-play-modal")
    close_btn = page.locator("#close-how-to-play-btn2")
    if htp_modal.count() > 0 and htp_modal.is_visible():
        expect(close_btn).to_be_visible(timeout=5000)
        close_btn.click()
        expect(htp_modal).to_be_hidden(timeout=5000)


class TestUtcRolloverE2E(PlaywrightE2ETestCase):
    """Real-browser Playwright tests for 00:00 UTC daily game rollover."""

    def test_rollover_banner_mounts_localized_across_en_es_pt(self) -> None:
        """Rollover banner stays hidden before 00:00 UTC and mounts with localized copy after midnight on EN, ES, and PT."""
        for lang, route, expected_copy in LOCALE_ROLLOVER_CASES:
            with self.subTest(lang=lang, route=route):
                stamped_date = _read_stamped_puzzle_date(route)
                live_date = _next_utc_date(stamped_date)

                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
                page.clock.install(time=f"{stamped_date}T23:59:30Z")
                page.goto(self.url_for(route), wait_until="load")
                _wait_for_game_boot(page)
                _dismiss_how_to_play_if_visible(page)

                banner = page.locator("#fa-daily-rollover-banner")
                self.assertEqual(
                    banner.count(),
                    0,
                    f"{route}: rollover banner must stay absent before 00:00 UTC",
                )

                page.clock.fast_forward(35000)
                expect(banner).to_be_visible(timeout=5000)

                self.assertEqual(banner.get_attribute("role"), "status")
                self.assertEqual(banner.get_attribute("aria-live"), "polite")
                self.assertEqual(banner.get_attribute("data-stamped-date"), stamped_date)
                self.assertEqual(banner.get_attribute("data-live-date"), live_date)

                self.assertEqual(
                    (banner.locator(".fa-rollover-banner-title").text_content() or "").strip(),
                    expected_copy["title"],
                )
                self.assertEqual(
                    (banner.locator(".fa-rollover-banner-desc").text_content() or "").strip(),
                    expected_copy["desc"],
                )
                self.assertEqual(
                    (banner.locator("#fa-rollover-refresh-btn").text_content() or "").strip(),
                    expected_copy["cta"],
                )
                self.assertEqual(
                    banner.locator("#fa-rollover-dismiss-btn").get_attribute("aria-label"),
                    expected_copy["dismiss"],
                )

                self.assert_no_page_errors(guard, context=f"rollover banner localization {lang}")

    def test_rollover_banner_dismiss_persists_across_ticks_and_visibilitychange(self) -> None:
        """Clicking #fa-rollover-dismiss-btn removes the banner and keeps it hidden for the same liveDate."""
        route = "/games/top_transfers.html"
        stamped_date = _read_stamped_puzzle_date(route)

        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        page.clock.install(time=f"{stamped_date}T23:59:30Z")
        page.goto(self.url_for(route), wait_until="load")
        _wait_for_game_boot(page)
        _dismiss_how_to_play_if_visible(page)

        banner = page.locator("#fa-daily-rollover-banner")
        self.assertEqual(banner.count(), 0)

        page.clock.fast_forward(35000)
        expect(banner).to_be_visible(timeout=5000)

        page.locator("#fa-rollover-dismiss-btn").click()
        expect(banner).to_have_count(0, timeout=5000)

        # Further clock ticks and visibilitychange on the same liveDate must not remount the banner.
        page.clock.fast_forward(5000)
        page.evaluate("() => { document.dispatchEvent(new Event('visibilitychange')); }")
        page.clock.fast_forward(2000)
        self.assertEqual(
            banner.count(),
            0,
            "Rollover banner must stay dismissed for the same liveDate after ticks and visibilitychange",
        )

        self.assert_no_page_errors(guard, context="rollover banner dismiss persistence")

    def test_rollover_banner_refresh_reloads_page(self) -> None:
        """Clicking #fa-rollover-refresh-btn triggers a full page navigation reload."""
        route = "/games/top_transfers.html"
        stamped_date = _read_stamped_puzzle_date(route)

        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        page.clock.install(time=f"{stamped_date}T23:59:30Z")
        page.goto(self.url_for(route), wait_until="load")
        _wait_for_game_boot(page)
        _dismiss_how_to_play_if_visible(page)

        banner = page.locator("#fa-daily-rollover-banner")
        page.clock.fast_forward(35000)
        expect(banner).to_be_visible(timeout=5000)

        page.evaluate("() => { window.__faRolloverReloadSentinel = 'before-reload'; }")
        with page.expect_navigation(wait_until="load", timeout=10000):
            page.locator("#fa-rollover-refresh-btn").click()

        self.assertEqual(urlsplit(page.url).path, route)
        self.assertIsNone(
            page.evaluate("() => window.__faRolloverReloadSentinel ?? null"),
            "Clicking #fa-rollover-refresh-btn must reload the document and clear window state",
        )

        self.assert_no_page_errors(guard, context="rollover banner refresh reload")

    def test_rollover_banner_suppressed_on_archive_back_in_time_and_league_routes(self) -> None:
        """Archive (_d1), IS_BACK_IN_TIME, and ?league= routes must never mount #fa-daily-rollover-banner after midnight."""
        suppression_cases = (
            ("archive_d1", "/games/top_transfers_d1.html", None),
            ("is_back_in_time", "/games/top_transfers.html", "window.IS_BACK_IN_TIME = true;"),
            ("league_mode", "/games/top_transfers.html?league=premier-league", None),
        )

        for case_name, route, init_script in suppression_cases:
            with self.subTest(case=case_name, route=route):
                stamped_date = _read_stamped_puzzle_date(route)

                page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
                if init_script:
                    page.add_init_script(init_script)
                page.clock.install(time=f"{stamped_date}T23:59:30Z")
                page.goto(self.url_for(route), wait_until="load")
                _wait_for_game_boot(page)

                banner = page.locator("#fa-daily-rollover-banner")
                self.assertEqual(banner.count(), 0)

                page.clock.fast_forward(35000)
                page.evaluate("() => { document.dispatchEvent(new Event('visibilitychange')); }")
                page.clock.fast_forward(2000)
                self.assertEqual(
                    banner.count(),
                    0,
                    f"{case_name} ({route}): rollover banner must stay suppressed after 00:00 UTC",
                )

                self.assert_no_page_errors(guard, context=f"rollover suppression {case_name}")

    def test_stale_tab_completion_preserves_stamped_puzzle_date_and_modal_rollover_banner(
        self,
    ) -> None:
        """Completing a stale-tab daily game after 00:00 UTC stores stamped PUZZLE_DATE, keeps hasPlayedToday() false, and shows modal rollover banner."""
        route = "/games/top_transfers.html"
        stamped_date = _read_stamped_puzzle_date(route)
        live_date = _next_utc_date(stamped_date)

        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        page.clock.install(time=f"{stamped_date}T23:59:30Z")
        page.goto(self.url_for(route), wait_until="load")
        _wait_for_game_boot(page)
        _dismiss_how_to_play_if_visible(page)

        banner = page.locator("#fa-daily-rollover-banner")
        page.clock.fast_forward(35000)
        expect(banner).to_be_visible(timeout=5000)

        page.locator("#give-up-btn").click()
        confirm_ok = page.locator("#fa-confirm-ok")
        expect(confirm_ok).to_be_visible(timeout=5000)
        confirm_ok.click()

        result_modal = page.locator("#result-modal")
        expect(result_modal).to_be_visible(timeout=5000)

        storage_state = page.evaluate(
            """() => {
                const raw = localStorage.getItem('footy_v2_top_transfers');
                const parsed = raw ? JSON.parse(raw) : null;
                const storage = new window.FootyUI.FootyStorage('top_transfers');
                return {
                    windowPuzzleDate: window.PUZZLE_DATE,
                    stored: parsed,
                    hasPlayedToday: storage.hasPlayedToday(),
                };
            }"""
        )

        self.assertEqual(storage_state["windowPuzzleDate"], stamped_date)
        self.assertIsNotNone(
            storage_state["stored"], "Expected footy_v2_top_transfers in localStorage"
        )
        self.assertEqual(
            storage_state["stored"].get("lastPlayedDate"),
            stamped_date,
            f"Stale-tab completion must record stamped PUZZLE_DATE ({stamped_date}), not {live_date}",
        )
        self.assertNotEqual(storage_state["stored"].get("lastPlayedDate"), live_date)
        self.assertFalse(
            storage_state["hasPlayedToday"],
            "hasPlayedToday() must remain false for the new UTC date after stale-tab completion",
        )

        modal_banner = result_modal.locator("#fa-modal-rollover-banner")
        expect(modal_banner).to_be_visible(timeout=5000)
        self.assertEqual(modal_banner.get_attribute("role"), "status")
        self.assertEqual(
            (modal_banner.locator(".fa-modal-rollover-title").text_content() or "").strip(),
            "Today's new puzzle is live!",
        )
        modal_refresh_btn = result_modal.locator("#fa-modal-rollover-refresh-btn")
        expect(modal_refresh_btn).to_be_visible(timeout=5000)
        self.assertEqual((modal_refresh_btn.text_content() or "").strip(), "Play Today's Puzzle")

        self.assert_no_page_errors(guard, context="stale-tab completion rollover storage and modal")


if __name__ == "__main__":
    unittest.main()

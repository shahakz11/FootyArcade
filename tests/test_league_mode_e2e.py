"""Playwright E2E tests for League Mode across all 12 modes in English and Spanish."""

from __future__ import annotations

import json
import os
import re
import unittest
from pathlib import Path

from tests._playwright_e2e_helpers import PlaywrightE2ETestCase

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


class TestLeagueModeE2E(PlaywrightE2ETestCase):
    def test_all_12_modes_boot_cleanly_en_and_es(self):
        """All 12 modes must boot cleanly in EN and ES under ?league=premier-league."""
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        for locale, prefix in (("en", "/games"), ("es", "/es/games")):
            for mode in ALL_12_MODES:
                route = f"{prefix}/{mode}.html?league={LEAGUE_SLUG}"
                guard.clear()
                page.goto(f"{self.base_url}{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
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

                with self.subTest(locale=locale, mode=mode):
                    guard.assert_no_errors(route)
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

    def test_played_with_progression_storage_isolation_and_hub_hydration(self):
        """Completing Played With puzzle 1 isolates storage, advances via CTA, and hydrates hub."""
        chunk_path = REPO_ROOT / "games" / "league-packs" / LEAGUE_SLUG / "played_with" / "c0.json"
        chunk = json.loads(chunk_path.read_text(encoding="utf-8"))
        mystery_player = chunk["puzzles"][0]["data"]["mystery_player"]
        self.assertTrue(
            mystery_player, "Premier League played_with puzzle 1 must have a mystery_player"
        )

        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})

        page.goto(
            f"{self.base_url}/games/played_with.html?league={LEAGUE_SLUG}",
            wait_until="domcontentloaded",
        )
        page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
        page.wait_for_function(
            "() => Boolean(window.FootyLeagueMode && window.FootyLeagueMode.active)",
            timeout=10000,
        )

        # Dismiss How-to-Play modal if shown on first visit
        close_htp = page.locator("#close-how-to-play-btn2")
        if close_htp.is_visible():
            close_htp.click()
            page.wait_for_selector("#how-to-play-modal", state="hidden", timeout=3000)

        counter_text = page.locator("#fa-lm-counter").inner_text().strip()
        self.assertTrue(
            counter_text.startswith("1 / "),
            f"Expected initial league counter '1 / N', got '{counter_text}'",
        )
        self.assertEqual(page.locator("#fa-league-error-banner").count(), 0)

        # Solve puzzle 1 directly
        page.locator("#guess-input").fill(mystery_player)
        page.locator("#submit-btn").click()

        page.wait_for_selector("#result-modal", state="visible", timeout=5000)
        next_cta = page.locator("#fa-modal-next-league-cta")
        next_cta.wait_for(state="visible", timeout=5000)

        # Verify localStorage isolation: league key populated, daily key untouched
        storage_snapshot = page.evaluate(
            """() => ({
                league: localStorage.getItem('footy_v2_played_with_league_premier-league'),
                daily: localStorage.getItem('footy_v2_played_with'),
            })"""
        )
        self.assertIsNotNone(
            storage_snapshot["league"],
            "League Mode completion must be saved under footy_v2_played_with_league_premier-league",
        )
        self.assertIsNone(
            storage_snapshot["daily"],
            "League Mode completion must NOT pollute Daily Mode localStorage key",
        )
        league_data = json.loads(storage_snapshot["league"])
        self.assertIn("1", league_data.get("history", {}))
        self.assertTrue(league_data["history"]["1"].get("won"))

        # Advance to puzzle 2 via #fa-modal-next-league-cta
        next_cta.click()
        page.wait_for_url("**/games/played_with.html?league=premier-league&p=2*", timeout=10000)
        page.wait_for_selector("#fa-league-mode-bar", state="visible", timeout=10000)
        page.wait_for_function(
            "() => window.FootyLeagueMode && window.FootyLeagueMode.active && window.FootyLeagueMode.active.index === 1",
            timeout=10000,
        )
        counter_p2 = page.locator("#fa-lm-counter").inner_text().strip()
        self.assertTrue(
            counter_p2.startswith("2 / "),
            f"Expected puzzle 2 league counter '2 / N', got '{counter_p2}'",
        )
        self.assertEqual(page.locator("#fa-league-error-banner").count(), 0)

        # Navigate to competition hub and verify progress hydration
        page.goto(f"{self.base_url}/leagues/{LEAGUE_SLUG}/", wait_until="domcontentloaded")
        page.wait_for_selector("#fa-league-hub-progress", state="visible", timeout=10000)
        pw_card = page.locator(f'a[data-league-slug="{LEAGUE_SLUG}"][data-game-id="played_with"]')
        self.assertEqual(pw_card.get_attribute("data-solved-count"), "1")
        self.assertIn("p=2", pw_card.get_attribute("href") or "")
        hub_progress_text = page.locator("#fa-league-hub-progress").inner_text()
        self.assertIn("1 /", hub_progress_text)

        guard.assert_no_errors("league progression")

    def test_http_503_pack_fetch_shows_error_banner_without_orphaned_bar(self):
        """Simulated HTTP 503 pack-fetch failure renders #fa-league-error-banner with no #fa-league-mode-bar."""
        pack_index_path = f"/games/league-packs/{LEAGUE_SLUG}/played_with/index.json"
        page, guard = self.open_isolated_page(
            viewport={"width": 1280, "height": 800},
            allowed_http_errors=[(503, pack_index_path)],
            allowed_console_errors=[re.compile(r"status of 503\b")],
        )

        page.route(
            f"**{pack_index_path}*",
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
        guard.assert_no_errors("http 503 pack fetch")

    def test_mobile_league_mode_bar_compact_two_rows_en_and_es(self):
        """On 390x844 mobile, #fa-league-mode-bar stays compact (<95px, single action row) with #guess-input above the fold."""
        page, guard = self.open_isolated_page(viewport={"width": 390, "height": 844})
        for locale, route in (
            ("en", f"/games/top_transfers.html?league={LEAGUE_SLUG}"),
            ("es", f"/es/games/top_transfers.html?league={LEAGUE_SLUG}"),
        ):
            guard.clear()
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

            with self.subTest(locale=locale, route=route):
                guard.assert_no_errors(route)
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


if __name__ == "__main__":
    os.environ.setdefault("PYTHONUNBUFFERED", "1")
    unittest.main()

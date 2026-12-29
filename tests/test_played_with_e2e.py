"""End-to-end Playwright behavioral test suite for Played With."""

from __future__ import annotations

import re
import time
import unittest

from playwright.sync_api import expect

from tests._playwright_e2e_helpers import PlaywrightE2ETestCase

_CANDIDATE_WRONG_QUERIES = ("cristiano", "messi", "modric", "benzema")


class TestPlayedWithE2E(PlaywrightE2ETestCase):
    """Behavioral E2E checks for English desktop, mobile, and Spanish Played With."""

    def test_desktop_core_mechanics(self) -> None:
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        page.goto(self.url_for("games/played_with.html"), wait_until="domcontentloaded")
        page.wait_for_selector("header")

        htp_modal = page.locator("#how-to-play-modal")
        expect(htp_modal).to_be_visible(timeout=5000)
        page.locator("#close-how-to-play-btn2").click()
        expect(htp_modal).to_be_hidden(timeout=3000)

        # 1. Verify Puzzle badge
        puzzle_badge = page.locator("#puzzle-badge").inner_text()
        self.assertIn("PUZZLE #", puzzle_badge, f"Expected PUZZLE #, got {puzzle_badge}")

        # 2. Mystery Player Hero Card (Initial state: ???????)
        mystery_hero = page.locator("#mystery-player-display")
        expect(mystery_hero).to_be_visible()
        hero_initial_text = mystery_hero.inner_text().strip()
        self.assertIn(
            "?",
            hero_initial_text,
            f"Hero should show question marks initially, got {hero_initial_text}",
        )

        # 3. Verify Header & Nav
        expect(page.locator("header img[alt='PLAYMAKER']")).to_be_visible()
        expect(page.locator("#lang-switcher")).to_be_visible()
        self.assertEqual(
            page.locator("header .material-symbols-outlined:has-text('volume_up')").count(), 0
        )
        self.assertEqual(
            page.locator("header .material-symbols-outlined:has-text('bar_chart')").count(), 0
        )

        # 4. Verify Clue Cards - No Teammate Nationality in heading & No Shared Club
        clue_cards = page.locator("#clue-cards-section > div")
        expect(clue_cards).to_have_count(5)
        card1_text = clue_cards.nth(0).inner_text()
        self.assertNotIn("Shared Club", card1_text, "Shared club must NOT be shown on clue card")

        first_teammate_nationality = page.evaluate(
            "DAILY_PLAYEDWITH_GAME.steps[0].teammate_nationality"
        )
        self.assertIsInstance(first_teammate_nationality, str)
        self.assertTrue(
            first_teammate_nationality.strip(),
            "Expected non-empty DAILY_PLAYEDWITH_GAME.steps[0].teammate_nationality",
        )
        self.assertNotIn(
            f"({first_teammate_nationality})",
            card1_text,
            f"Nationality ({first_teammate_nationality}) must not be shown after teammate name",
        )

        # 5. Verify Mystery Player Hints: Nationality & Position
        hint_nat_btn = page.locator("#hint-nat-btn")
        hint_pos_btn = page.locator("#hint-pos-btn")
        expect(hint_nat_btn).to_be_visible()
        expect(hint_pos_btn).to_be_visible()

        hint_nat_btn.click()
        expect(page.locator("#player-nat-badge")).to_be_visible()
        nat_text = page.locator("#mystery-nat-text").inner_text().strip()
        self.assertGreater(len(nat_text), 1, "Nationality hint text should be populated")
        expect(hint_nat_btn).to_be_hidden()

        hint_pos_btn.click()
        expect(page.locator("#player-pos-badge")).to_be_visible()
        pos_text = page.locator("#mystery-pos-text").inner_text().strip()
        self.assertGreater(len(pos_text), 1, "Position hint text should be populated")
        expect(hint_pos_btn).to_be_hidden()

        # 6. Verify Matches Hint Button & Toast
        hint_btn = clue_cards.nth(0).locator(".reveal-matches-btn")
        expect(hint_btn).to_be_visible()
        hint_btn.click()
        matches_toast = page.locator(".fa-toast-item").last
        expect(matches_toast).to_be_visible()
        expect(matches_toast).to_contain_text(re.compile(r"matches|played", re.IGNORECASE))

        # 7. Verify Skip Clue without losing a life & with confirmation modal
        page.locator("#skip-clue-btn").click()
        page.wait_for_selector(".fa-confirm-overlay, #fa-confirm-modal, div:has-text('SKIP CLUE?')")
        confirm_btn = page.locator(
            "button:has-text('SKIP CLUE'), button:has-text('CONFIRM'), button:has-text('YES')"
        ).first
        confirm_btn.click()

        # Clue 2 is now revealed and lives counter must STILL be 5
        expect(page.locator("#progress-step")).to_have_text("2")
        expect(page.locator("#lives-counter")).to_have_text("5")

        # 8. Fast Autocomplete Test with deterministic non-matching wrong-guess candidate
        mystery_player = page.evaluate("DAILY_PLAYEDWITH_GAME.mystery_player")
        self.assertIsInstance(mystery_player, str)
        mystery_lower = mystery_player.strip().lower()
        wrong_query = next(
            (q for q in _CANDIDATE_WRONG_QUERIES if q not in mystery_lower),
            _CANDIDATE_WRONG_QUERIES[-1],
        )

        t0 = time.monotonic()
        guess_input = page.locator("#guess-input")
        guess_input.focus()
        guess_input.fill(wrong_query)
        dropdown_rows = page.locator("#autocomplete-list .fa-dropdown-row")
        expect(dropdown_rows.first).to_be_visible()
        elapsed = time.monotonic() - t0
        dropdown_count = dropdown_rows.count()
        self.assertGreater(dropdown_count, 0, "Autocomplete dropdown should have options")
        self.assertLess(
            elapsed, 1.0, f"Autocomplete search should be sub-second, took {elapsed:.3f}s"
        )

        # Pick the first dropdown row that does not match the daily mystery player
        wrong_row_idx = None
        for idx in range(dropdown_count):
            row_text = dropdown_rows.nth(idx).inner_text().strip().lower()
            if mystery_lower not in row_text:
                wrong_row_idx = idx
                break
        self.assertIsNotNone(
            wrong_row_idx,
            f"Could not find a non-matching candidate in autocomplete for query {wrong_query!r}",
        )
        assert wrong_row_idx is not None

        # 9. Submit Guess (Wrong Guess)
        dropdown_rows.nth(wrong_row_idx).click()
        guessed_name = guess_input.input_value().strip()
        self.assertNotEqual(
            guessed_name.lower(),
            mystery_lower,
            f"Selected wrong guess {guessed_name!r} unexpectedly matched mystery player {mystery_player!r}",
        )
        submit_btn = page.locator("#submit-btn")
        submit_btn.click()

        # Lives should now decrement to 4
        expect(page.locator("#lives-counter")).to_have_text("4")

        # 10. Duplicate Guess Toast Test
        guess_input.fill(wrong_query)
        expect(dropdown_rows.first).to_be_visible()
        used_row = dropdown_rows.nth(wrong_row_idx)
        expect(used_row).to_have_attribute("aria-disabled", "true")
        self.assertIn(
            "fa-dropdown-row-used",
            used_row.get_attribute("class") or "",
            "Already guessed player row should have fa-dropdown-row-used class",
        )
        guess_input.fill(guessed_name)
        submit_btn.click()

        dup_toast = page.locator(".fa-toast-item").filter(
            has_text=re.compile(r"already guessed", re.IGNORECASE)
        )
        expect(dup_toast.first).to_be_visible()

        # 11. Give up and verify Mystery Player is revealed in top hero card & modal
        page.locator("#give-up-btn").click()
        page.wait_for_selector(".fa-confirm-overlay, #fa-confirm-modal, div:has-text('GIVE UP?')")
        page.locator("button:has-text('GIVE UP')").last.click()

        expect(page.locator("#result-modal")).to_be_visible()
        expect(mystery_hero).not_to_contain_text("?")
        hero_final_text = mystery_hero.inner_text().strip()
        self.assertGreater(
            len(hero_final_text),
            2,
            f"Hero card should reveal actual player name, got '{hero_final_text}'",
        )

        self.assert_no_page_errors(guard, "played_with desktop")

    def test_mobile_responsive_layout(self) -> None:
        mobile_page, guard = self.open_isolated_page(viewport={"width": 375, "height": 667})
        mobile_page.goto(self.url_for("games/played_with.html"), wait_until="domcontentloaded")
        mobile_page.wait_for_selector("#fa-guess-panel")

        scroll_width = mobile_page.evaluate("document.documentElement.scrollWidth")
        inner_width = mobile_page.evaluate("window.innerWidth")
        self.assertLessEqual(
            scroll_width,
            inner_width + 1,
            f"Horizontal scroll overflow detected on mobile: {scroll_width} > {inner_width}",
        )

        submit_box = mobile_page.locator("#submit-btn").bounding_box()
        self.assertIsNotNone(submit_box, "Submit button bounding box should be available")
        assert submit_box is not None
        self.assertGreaterEqual(
            submit_box["height"],
            44,
            f"Submit button touch height must be >= 44px, got {submit_box['height']}",
        )

        self.assert_no_page_errors(guard, "played_with mobile")

    def test_spanish_localization(self) -> None:
        es_page, guard = self.open_isolated_page()
        es_page.goto(self.url_for("es/games/played_with.html"), wait_until="domcontentloaded")
        es_page.wait_for_selector("h1")

        h1_text = es_page.locator("h1").inner_text()
        self.assertIn("JUGÓ CON", h1_text)

        article_text = es_page.locator("article").inner_text()
        self.assertIn("jugó con", article_text.lower())
        self.assertNotIn("Played With is a daily football", article_text)
        self.assertIn("reto diario", article_text.lower())

        self.assert_no_page_errors(guard, "played_with es")

    def test_portuguese_localization(self) -> None:
        pt_page, guard = self.open_isolated_page()
        pt_page.goto(self.url_for("pt/games/played_with.html"), wait_until="domcontentloaded")
        pt_page.wait_for_selector("h1")

        self.assertEqual(pt_page.evaluate("document.documentElement.lang"), "pt-BR")
        h1_text = pt_page.locator("h1").inner_text()
        self.assertIn("JOGOU COM", h1_text)

        article_text = pt_page.locator("article").inner_text()
        self.assertIn("jogou com", article_text.lower())
        self.assertNotIn("Played With is a daily football", article_text)

        self.assert_no_page_errors(guard, "played_with pt")


if __name__ == "__main__":
    unittest.main(verbosity=2)

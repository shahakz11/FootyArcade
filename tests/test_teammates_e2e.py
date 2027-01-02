"""End-to-end Playwright behavioral test suite for Teammates."""

from __future__ import annotations

import unittest

from playwright.sync_api import expect

from tests._playwright_e2e_helpers import (
    PlaywrightE2ETestCase,
    load_puzzle_archive_payload,
)


class TestTeammatesE2E(PlaywrightE2ETestCase):
    """Behavioral E2E checks for Teammates (EN desktop, partial, mobile, ES, and d1)."""

    def test_desktop_core_mechanics_and_persistence(self) -> None:
        page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        page.goto(self.url_for("games/teammates.html"), wait_until="domcontentloaded")
        page.wait_for_selector("header")
        page.wait_for_selector("#main-player-name")

        expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

        # 1. Verify Puzzle badge & Main Player header
        puzzle_badge = page.locator("#puzzle-badge").inner_text().strip()
        self.assertIn("PUZZLE #", puzzle_badge, f"Expected PUZZLE #, got {puzzle_badge}")

        main_name = page.locator("#main-player-name").inner_text().strip()
        self.assertGreater(len(main_name), 1, "Main player name should be populated")

        expect(page.locator("#current-round-num")).to_have_text("1")
        expect(page.locator("#current-score-num")).to_have_text("0")

        # 2. Verify Teammate portrait element is present
        teammate_img = page.locator("#teammate-img")
        expect(teammate_img).to_have_count(1)
        img_src = teammate_img.get_attribute("src") or ""
        self.assertGreater(len(img_src), 0, "Teammate portrait src should be set")

        # 3. Verify Shared Club Hint button & panel
        hint_btn = page.locator("#hint-btn")
        expect(hint_btn).to_be_visible()
        hint_btn.click()
        expect(page.locator("#hint-panel")).to_be_visible()
        clubs_text = page.locator("#hint-clubs-list").inner_text().strip()
        self.assertGreater(len(clubs_text), 1, "Shared clubs list should be populated")

        # 3b. Verify Nationality Hint button, flag + country badge, and reload persistence
        hint_nat_btn = page.locator("#hint-nat-btn")
        expect(hint_nat_btn).to_be_visible()
        hint_nat_btn.click()
        expect(page.locator("#teammate-nat-badge")).to_be_visible()
        expect(hint_nat_btn).to_be_hidden()

        nat_flag = page.locator("#teammate-nat-flag").inner_text().strip()
        nat_text = page.locator("#teammate-nat-text").inner_text().strip()
        expected_r1_nat = page.evaluate("TEAMMATES_DATA.teammates[0].nationality")
        expected_r1_flag = page.evaluate("TEAMMATES_DATA.teammates[0].flag")
        self.assertEqual(nat_flag, expected_r1_flag)
        self.assertGreater(len(nat_flag), 0)
        self.assertEqual(nat_text, expected_r1_nat)
        self.assertGreater(len(nat_text), 1)

        # Reload mid-round and verify both hints persist
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#teammate-nat-badge")).to_be_visible()
        expect(page.locator("#hint-panel")).to_be_visible()
        expect(page.locator("#teammate-nat-text")).to_have_text(expected_r1_nat)

        # 4. Autocomplete + Wrong Guess test
        guess_input = page.locator("#guess-input")
        submit_btn = page.locator("#submit-btn")
        submit_label = submit_btn.inner_text().strip()
        self.assertEqual(
            submit_label.lower(),
            "submit",
            f"Expected Submit CTA label, got {submit_label!r}",
        )
        round1_answer = page.evaluate("TEAMMATES_DATA.teammates[0].name")
        wrong_name = (
            "Cristiano Ronaldo" if "ronaldo" not in round1_answer.lower() else "Lionel Messi"
        )

        guess_input.fill(wrong_name)
        submit_btn.click()
        expect(page.locator("#round-wrong-guesses")).to_be_visible()
        expect(page.locator("#round-wrong-guesses")).to_contain_text(wrong_name)
        expect(page.locator("#current-round-num")).to_have_text("1")

        # 5. Correct Guess on Round 1
        guess_input.fill(round1_answer)
        submit_btn.click()
        expect(page.locator("#current-score-num")).to_have_text("1")
        expect(page.locator("#current-round-num")).to_have_text("2")
        expect(page.locator("#hint-nat-btn")).to_be_visible()
        expect(page.locator("#teammate-nat-badge")).to_be_hidden()

        # 6. Skip through rounds 2..10 to reach 10-round summary
        skip_btn = page.locator("#skip-btn")
        for r in range(2, 11):
            expect(page.locator("#current-round-num")).to_have_text(str(r))
            skip_btn.click()
            if r < 10:
                expect(page.locator("#current-round-num")).to_have_text(str(r + 1))
            else:
                expect(page.locator("#result-modal")).to_be_visible()

        modal_score = page.locator("#modal-score").inner_text().strip()
        modal_title = page.locator("#modal-title").inner_text().strip()
        expect(page.locator("#modal-breakdown-list > div")).to_have_count(10)
        self.assertEqual(modal_score, "1/10", f"Expected 1/10 in modal, got {modal_score}")

        # Close modal and verify inline summary card with 10-round breakdown
        page.locator("#modal-close-btn").click()
        expect(page.locator("#inline-summary-card")).to_be_visible()
        expect(page.locator("#inline-score-display")).to_have_text("1/10")
        expect(page.locator("#current-score-num")).to_have_text("1")
        expect(page.locator("#inline-breakdown-list > div")).to_have_count(10)

        # 7. Reload page and verify persisted roundResults restore modal, progress, and breakdown
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#result-modal")).to_be_visible()
        expect(page.locator("#modal-score")).to_have_text(modal_score)
        expect(page.locator("#modal-title")).to_have_text(modal_title)
        expect(page.locator("#modal-breakdown-list > div")).to_have_count(10)

        page.locator("#modal-close-btn").click()
        expect(page.locator("#inline-summary-card")).to_be_visible()
        expect(page.locator("#current-score-num")).to_have_text("1")
        expect(page.locator("#inline-score-display")).to_have_text("1/10")
        expect(page.locator("#inline-breakdown-list > div")).to_have_count(10)

        # 8. Legacy localStorage entry (missing roundResults, won:true + outcome:'partial')
        page.evaluate("""() => {
            const raw = localStorage.getItem('footy_v2_teammates');
            const data = JSON.parse(raw);
            for (const k of Object.keys(data.history || {})) {
                delete data.history[k].roundResults;
                data.history[k].won = true;
                data.history[k].outcome = 'partial';
            }
            localStorage.setItem('footy_v2_teammates', JSON.stringify(data));
        }""")
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#result-modal")).to_be_visible()
        expect(page.locator("#modal-score")).to_have_text("1/10")
        legacy_modal_title = page.locator("#modal-title").inner_text().strip()
        self.assertNotEqual(
            legacy_modal_title,
            "COMPLETED!",
            f"Partial finish must not display COMPLETED!, got {legacy_modal_title}",
        )
        page.locator("#modal-close-btn").click()
        expect(page.locator("#inline-summary-card")).to_be_visible()
        expect(page.locator("#current-score-num")).to_have_text("1")
        expect(page.locator("#inline-score-display")).to_have_text("1/10")

        self.assert_no_page_errors(guard, "teammates desktop")

    def test_partial_finish_records_partial_outcome(self) -> None:
        partial_page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        partial_page.goto(self.url_for("games/teammates.html"), wait_until="domcontentloaded")
        partial_page.wait_for_selector("#main-player-name")

        expect(partial_page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

        tm_answers = partial_page.evaluate("TEAMMATES_DATA.teammates.map(t => t.name)")
        guess_input = partial_page.locator("#guess-input")
        submit_btn = partial_page.locator("#submit-btn")
        skip_btn = partial_page.locator("#skip-btn")

        for idx in range(7):
            guess_input.fill(tm_answers[idx])
            submit_btn.click()
            expect(partial_page.locator("#current-score-num")).to_have_text(str(idx + 1))
            expect(partial_page.locator("#current-round-num")).to_have_text(str(idx + 2))

        for idx in range(7, 10):
            skip_btn.click()
            if idx < 9:
                expect(partial_page.locator("#current-round-num")).to_have_text(str(idx + 2))
            else:
                expect(partial_page.locator("#result-modal")).to_be_visible()

        p_title = partial_page.locator("#modal-title").inner_text().strip()
        p_record = partial_page.evaluate("""() => {
            const raw = JSON.parse(localStorage.getItem('footy_v2_teammates') || '{}');
            const entries = Object.values(raw.history || {});
            const entry = entries[0] || null;
            return {
                won: entry ? entry.won : null,
                outcome: entry ? entry.outcome : null,
                streak: raw.streak,
            };
        }""")
        self.assertNotEqual(
            p_title,
            "COMPLETED!",
            f"7/10 partial finish must not show COMPLETED!, got {p_title}",
        )
        self.assertEqual(
            p_record["outcome"], "partial", f"Expected outcome 'partial', got {p_record}"
        )
        self.assertIs(
            p_record["won"], False, f"Expected won=False for 7/10 partial, got {p_record}"
        )

        self.assert_no_page_errors(guard, "teammates partial finish")

    def test_mobile_responsive_layout(self) -> None:
        mobile_page, guard = self.open_isolated_page(viewport={"width": 375, "height": 667})
        mobile_page.goto(self.url_for("games/teammates.html"), wait_until="domcontentloaded")
        mobile_page.wait_for_selector("#guess-controls")

        scroll_width = mobile_page.evaluate("document.documentElement.scrollWidth")
        inner_width = mobile_page.evaluate("window.innerWidth")
        self.assertLessEqual(
            scroll_width,
            inner_width + 1,
            f"Horizontal overflow on mobile: {scroll_width} > {inner_width}",
        )

        submit_box = mobile_page.locator("#submit-btn").bounding_box()
        self.assertIsNotNone(submit_box, "Submit button bounding box should be available")
        assert submit_box is not None
        self.assertGreaterEqual(
            submit_box["height"],
            44,
            f"Submit button touch height must be >= 44px, got {submit_box['height']}",
        )

        skip_box = mobile_page.locator("#skip-btn").bounding_box()
        self.assertIsNotNone(skip_box, "Skip button bounding box should be available")
        assert skip_box is not None
        self.assertGreaterEqual(
            skip_box["height"],
            44,
            f"Skip button touch height must be >= 44px on mobile, got {skip_box['height']}",
        )
        self.assertGreaterEqual(
            skip_box["y"],
            submit_box["y"] + submit_box["height"] - 1,
            f"Skip button should be positioned below Submit button on mobile: skip={skip_box}, submit={submit_box}",
        )

        self.assert_no_page_errors(guard, "teammates mobile")

    def test_spanish_localization(self) -> None:
        es_page, guard = self.open_isolated_page()
        es_page.goto(self.url_for("es/games/teammates.html"), wait_until="domcontentloaded")
        es_page.wait_for_selector("h1")

        h1_text = es_page.locator("h1").inner_text().strip()
        self.assertIn("COMPAÑEROS", h1_text, f"Expected COMPAÑEROS in Spanish H1, got {h1_text}")

        article_text = es_page.locator("article").inner_text().lower()
        self.assertIn("compañeros", article_text)

        htp_modal = es_page.locator("#how-to-play-modal")
        if htp_modal.is_visible():
            es_page.locator("#close-how-to-play-btn2").click()
            expect(htp_modal).to_be_hidden(timeout=3000)

        es_nat_btn = es_page.locator("#hint-nat-btn")
        expect(es_nat_btn).to_be_visible()
        es_nat_label = es_nat_btn.inner_text().strip()
        self.assertIn(
            "nacionalidad",
            es_nat_label.lower(),
            f"Expected Spanish nationality hint label, got {es_nat_label!r}",
        )
        es_nat_btn.click()
        expect(es_page.locator("#teammate-nat-badge")).to_be_visible()
        es_nat_flag = es_page.locator("#teammate-nat-flag").inner_text().strip()
        es_nat_text = es_page.locator("#teammate-nat-text").inner_text().strip()
        self.assertGreater(len(es_nat_flag), 0)
        self.assertGreater(len(es_nat_text), 1)

        self.assert_no_page_errors(guard, "teammates es")

    def test_portuguese_localization(self) -> None:
        pt_page, guard = self.open_isolated_page()
        pt_page.goto(self.url_for("pt/games/teammates.html"), wait_until="domcontentloaded")
        pt_page.wait_for_selector("h1")

        self.assertEqual(pt_page.evaluate("document.documentElement.lang"), "pt-BR")
        h1_text = pt_page.locator("h1").inner_text().strip()
        self.assertIn("COMPANHEIROS", h1_text, f"Expected COMPANHEIROS in PT H1, got {h1_text}")

        article_text = pt_page.locator("article").inner_text().lower()
        self.assertIn("companheiros", article_text)

        htp_modal = pt_page.locator("#how-to-play-modal")
        if htp_modal.is_visible():
            pt_page.locator("#close-how-to-play-btn2").click()
            expect(htp_modal).to_be_hidden(timeout=3000)

        pt_nat_btn = pt_page.locator("#hint-nat-btn")
        expect(pt_nat_btn).to_be_visible()
        pt_nat_label = pt_nat_btn.inner_text().strip()
        self.assertIn(
            "nacionalidade",
            pt_nat_label.lower(),
            f"Expected PT nationality hint label, got {pt_nat_label!r}",
        )
        pt_nat_btn.click()
        expect(pt_page.locator("#teammate-nat-badge")).to_be_visible()
        pt_nat_flag = pt_page.locator("#teammate-nat-flag").inner_text().strip()
        pt_nat_text = pt_page.locator("#teammate-nat-text").inner_text().strip()
        self.assertGreater(len(pt_nat_flag), 0)
        self.assertGreater(len(pt_nat_text), 1)

        self.assert_no_page_errors(guard, "teammates pt")

    def test_back_in_time_d1_autocomplete_and_submit(self) -> None:
        d1_page, guard = self.open_isolated_page(viewport={"width": 1280, "height": 800})
        d1_page.goto(self.url_for("games/teammates_d1.html"), wait_until="domcontentloaded")
        d1_page.wait_for_selector("#main-player-name")

        expect(d1_page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

        d1_submit_btn = d1_page.locator("#submit-btn")
        d1_submit_label = d1_submit_btn.inner_text().strip()
        self.assertEqual(
            d1_submit_label.lower(),
            "submit",
            f"Expected Submit CTA label on d1, got {d1_submit_label!r}",
        )

        d1_page.wait_for_function(
            "() => window.IS_BACK_IN_TIME === true && window.DAY_OFFSET === 1 && Number(window.PUZZLE_NUMBER) > 0",
            timeout=10000,
        )
        d1_pnum = int(d1_page.evaluate("() => Number(window.PUZZLE_NUMBER)"))
        d1_payload = load_puzzle_archive_payload("teammates", d1_pnum)
        self.assertIsNotNone(
            d1_payload, f"Expected puzzle archive payload for teammates #{d1_pnum}"
        )
        d1_r1_answer = str(d1_payload["data"]["teammates"][0]["name"])
        query = (
            d1_r1_answer.split()[-1][:4] if len(d1_r1_answer.split()[-1]) >= 4 else d1_r1_answer[:4]
        )
        d1_input = d1_page.locator("#guess-input")
        d1_input.click()
        d1_input.type(query, delay=30)

        d1_list = d1_page.locator("#autocomplete-list")
        d1_page.wait_for_function(
            "() => { const el = document.getElementById('autocomplete-list'); "
            "return el && !el.classList.contains('hidden') && el.children.length > 0; }",
            timeout=5000,
        )
        dropdown_text = d1_list.inner_text().strip()
        self.assertGreater(
            len(dropdown_text),
            0,
            "Expected non-empty autocomplete dropdown on teammates_d1.html",
        )

        d1_input.fill(d1_r1_answer)
        d1_submit_btn.click()
        expect(d1_page.locator("#current-score-num")).to_have_text("1")
        expect(d1_page.locator("#current-round-num")).to_have_text("2")

        self.assert_no_page_errors(guard, "teammates d1")

    def test_mobile_portrait_fallback_sr_only_no_clipping(self) -> None:
        """On 390x844 mobile, #teammate-img-fallback label is sr-only so it never clips outside the 64x80 frame."""
        for route, expected_text in (
            ("games/teammates.html", "Portrait Unavailable"),
            ("es/games/teammates.html", "Retrato No Disponible"),
        ):
            with self.subTest(route=route):
                page, guard = self.open_isolated_page(viewport={"width": 390, "height": 844})
                page.goto(self.url_for(route), wait_until="domcontentloaded")
                page.wait_for_selector("#active-round-card")

                metrics = page.evaluate(
                    """() => {
                        const htp = document.getElementById('how-to-play-modal');
                        if (htp) htp.classList.add('hidden');
                        const img = document.getElementById('teammate-img');
                        const fb = document.getElementById('teammate-img-fallback');
                        if (img) img.classList.add('hidden');
                        if (fb) fb.classList.remove('hidden');
                        const frame = document.querySelector('.portrait-frame');
                        const span = document.querySelector('#teammate-img-fallback span:not([aria-hidden="true"])');
                        if (!frame || !span) return null;
                        const fr = frame.getBoundingClientRect();
                        const sr = span.getBoundingClientRect();
                        return {
                            text: (span.textContent || '').trim(),
                            classes: span.className,
                            frameW: fr.width,
                            spanW: sr.width,
                            spanH: sr.height,
                            clipsHorizontally: sr.left < fr.left || sr.right > fr.right,
                        };
                    }"""
                )
                self.assertIsNotNone(metrics, f"Fallback elements missing on {route}")
                assert metrics is not None
                self.assertEqual(metrics["text"], expected_text)
                self.assertIn("sr-only", metrics["classes"].split())
                self.assertIn("sm:not-sr-only", metrics["classes"].split())
                self.assertLessEqual(
                    metrics["spanW"],
                    2.0,
                    f"{route}: expected sr-only width <= 2px on mobile, got {metrics}",
                )
                self.assertFalse(
                    metrics["clipsHorizontally"],
                    f"{route}: fallback label must not clip outside portrait frame: {metrics}",
                )
                self.assert_no_page_errors(guard, f"teammates mobile fallback {route}")

    def test_guess_input_explicit_visible_label_localized(self) -> None:
        """Explicit visible <label for='guess-input'> is present, localized, and persists without runtime aria-label injection."""
        cases = (
            ("games/teammates.html", "Guess player"),
            ("es/games/teammates.html", "Adivinar jugador"),
            ("pt/games/teammates.html", "Adivinhar jogador"),
        )
        viewports = (
            ("desktop", {"width": 1280, "height": 800}),
            ("mobile", {"width": 375, "height": 667}),
        )
        for route, expected_label in cases:
            for vp_name, viewport in viewports:
                with self.subTest(route=route, viewport=vp_name):
                    page, guard = self.open_isolated_page(viewport=viewport)
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    page.wait_for_selector("#guess-controls")

                    htp_modal = page.locator("#how-to-play-modal")
                    if htp_modal.is_visible():
                        page.locator("#close-how-to-play-btn2").click()
                        expect(htp_modal).to_be_hidden(timeout=3000)

                    label = page.locator('label[for="guess-input"]')
                    guess_input = page.locator("#guess-input")
                    expect(label).to_have_count(1)
                    expect(label).to_be_visible()
                    self.assertEqual(label.get_attribute("data-i18n"), "label_guess_player")

                    label_text = label.inner_text().strip()
                    self.assertGreater(len(label_text), 0, f"{route}: label text must be non-empty")
                    self.assertEqual(
                        label_text.lower(),
                        expected_label.lower(),
                        f"{route} ({vp_name}): expected label {expected_label!r}, got {label_text!r}",
                    )

                    # Native HTML label association without relying on runtime aria-label injection
                    self.assertIsNone(
                        guess_input.get_attribute("aria-label"),
                        f"{route} ({vp_name}): #guess-input should not rely on runtime aria-label injection",
                    )
                    associated = page.evaluate(
                        """() => {
                            const inp = document.getElementById('guess-input');
                            const lbl = document.querySelector('label[for="guess-input"]');
                            return Boolean(inp && lbl && inp.labels && inp.labels.length === 1 && inp.labels[0] === lbl);
                        }"""
                    )
                    self.assertTrue(
                        associated,
                        f"{route} ({vp_name}): #guess-input.labels must reference label[for='guess-input']",
                    )

                    # Label sits above #guess-input with zero horizontal overflow
                    label_box = label.bounding_box()
                    input_box = guess_input.bounding_box()
                    self.assertIsNotNone(label_box)
                    self.assertIsNotNone(input_box)
                    assert label_box is not None and input_box is not None
                    self.assertLessEqual(
                        label_box["y"] + label_box["height"],
                        input_box["y"] + 1,
                        f"{route} ({vp_name}): label should sit above #guess-input: label={label_box}, input={input_box}",
                    )

                    scroll_width = page.evaluate("document.documentElement.scrollWidth")
                    inner_width = page.evaluate("window.innerWidth")
                    self.assertLessEqual(
                        scroll_width,
                        inner_width + 1,
                        f"{route} ({vp_name}): horizontal overflow {scroll_width} > {inner_width}",
                    )

                    # Clicking the label focuses #guess-input, and label stays visible after typing
                    label.click()
                    focused_id = page.evaluate(
                        "document.activeElement && document.activeElement.id"
                    )
                    self.assertEqual(
                        focused_id,
                        "guess-input",
                        f"{route} ({vp_name}): clicking label must focus #guess-input",
                    )
                    guess_input.fill("Messi")
                    expect(label).to_be_visible()

                    self.assert_no_page_errors(guard, f"teammates label {route} {vp_name}")


if __name__ == "__main__":
    unittest.main(verbosity=2)

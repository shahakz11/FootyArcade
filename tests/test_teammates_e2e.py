import http.server
import socketserver
import threading
import time
from playwright.sync_api import sync_playwright


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def main():
    httpd = ReusableTCPServer(("", 0), http.server.SimpleHTTPRequestHandler)
    port = httpd.server_address[1]

    server_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    server_thread.start()
    time.sleep(0.2)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # ─────────────────────────────────────────────────────────────
            # 1. Desktop & Core Mechanics Test
            # ─────────────────────────────────────────────────────────────
            page = browser.new_page(viewport={"width": 1280, "height": 800})
            page.goto(f"http://localhost:{port}/games/teammates.html")
            page.wait_for_load_state("domcontentloaded")
            page.wait_for_selector("header")
            page.wait_for_selector("#main-player-name")
            page.wait_for_selector("#how-to-play-modal:not(.hidden)", timeout=5000)
            page.locator("#close-how-to-play-btn2").click()
            page.wait_for_selector("#how-to-play-modal", state="hidden", timeout=3000)

            print(f"Page Title: {page.title()}")

            # 1. Verify Puzzle badge & Main Player header
            puzzle_badge = page.locator("#puzzle-badge").inner_text().strip()
            print(f"✓ Puzzle badge: {puzzle_badge}")
            assert "PUZZLE #" in puzzle_badge, f"Expected PUZZLE #, got {puzzle_badge}"

            main_name = page.locator("#main-player-name").inner_text().strip()
            print(f"✓ Main player: {main_name}")
            assert len(main_name) > 1, "Main player name should be populated"

            assert page.locator("#current-round-num").inner_text().strip() == "1"
            assert page.locator("#current-score-num").inner_text().strip() == "0"

            # 2. Verify Teammate portrait (img or fallback) is present
            teammate_img = page.locator("#teammate-img")
            assert teammate_img.count() == 1, "Teammate image element should exist"
            img_src = teammate_img.get_attribute("src") or ""
            print(f"✓ Teammate portrait src: {img_src[:60]}...")
            assert len(img_src) > 0, "Teammate portrait src should be set"

            # 3. Verify Shared Club Hint button & panel
            hint_btn = page.locator("#hint-btn")
            assert hint_btn.is_visible(), "Hint button should be visible"
            hint_btn.click()
            page.wait_for_selector("#hint-panel:not(.hidden)")
            clubs_text = page.locator("#hint-clubs-list").inner_text().strip()
            print(f"✓ Shared club hint revealed: {clubs_text}")
            assert len(clubs_text) > 1, "Shared clubs list should be populated"

            # 3b. Verify Nationality Hint button, flag + country badge, and reload persistence
            hint_nat_btn = page.locator("#hint-nat-btn")
            assert hint_nat_btn.is_visible(), "Nationality hint button should be visible"
            hint_nat_btn.click()
            page.wait_for_selector("#teammate-nat-badge:not(.hidden)")
            assert not hint_nat_btn.is_visible(), "Nationality hint button should hide after reveal"
            nat_flag = page.locator("#teammate-nat-flag").inner_text().strip()
            nat_text = page.locator("#teammate-nat-text").inner_text().strip()
            expected_r1_nat = page.evaluate("TEAMMATES_DATA.teammates[0].nationality")
            expected_r1_flag = page.evaluate("TEAMMATES_DATA.teammates[0].flag")
            assert nat_flag == expected_r1_flag and len(nat_flag) > 0, (
                f"Expected flag {expected_r1_flag!r}, got {nat_flag!r}"
            )
            assert nat_text == expected_r1_nat and len(nat_text) > 1, (
                f"Expected nationality {expected_r1_nat!r}, got {nat_text!r}"
            )
            print(f"✓ Nationality hint revealed: {nat_flag} {nat_text}")

            # Reload mid-round and verify both hints persist
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("#teammate-nat-badge:not(.hidden)")
            page.wait_for_selector("#hint-panel:not(.hidden)")
            assert page.locator("#teammate-nat-text").inner_text().strip() == expected_r1_nat
            print("✓ Nationality hint persisted across page reload")

            # 4. Autocomplete + Wrong Guess test
            guess_input = page.locator("#guess-input")
            submit_btn = page.locator("#submit-btn")
            submit_label = submit_btn.inner_text().strip()
            assert submit_label.lower() == "submit", (
                f"Expected Submit CTA label, got {submit_label!r}"
            )
            round1_answer = page.evaluate("TEAMMATES_DATA.teammates[0].name")
            wrong_name = (
                "Cristiano Ronaldo" if "ronaldo" not in round1_answer.lower() else "Lionel Messi"
            )

            guess_input.fill(wrong_name)
            page.wait_for_timeout(150)
            submit_btn.click()
            page.wait_for_timeout(150)
            assert page.locator("#current-round-num").inner_text().strip() == "1", (
                "Wrong guess should keep round at 1"
            )
            print(f"✓ Wrong guess '{wrong_name}' handled without advancing round")

            # 5. Correct Guess on Round 1
            guess_input.fill(round1_answer)
            page.wait_for_timeout(100)
            submit_btn.click()
            page.wait_for_timeout(200)
            assert page.locator("#current-score-num").inner_text().strip() == "1", (
                "Score should increment to 1"
            )
            assert page.locator("#current-round-num").inner_text().strip() == "2", (
                "Round should advance to 2"
            )
            assert page.locator("#hint-nat-btn").is_visible(), (
                "Nationality hint button should reset and be visible on Round 2"
            )
            assert page.locator("#teammate-nat-badge").is_hidden(), (
                "Nationality hint badge should hide on Round 2"
            )
            print(
                f"✓ Correct guess '{round1_answer}' incremented score to 1/10 and advanced to Round 2"
            )

            # 6. Skip through rounds 2..10 to reach 10-round summary
            skip_btn = page.locator("#skip-btn")
            for r in range(2, 11):
                assert page.locator("#current-round-num").inner_text().strip() == str(r)
                skip_btn.click()
                page.wait_for_timeout(120)

            page.wait_for_selector("#result-modal:not(.hidden)")
            modal_score = page.locator("#modal-score").inner_text().strip()
            modal_title = page.locator("#modal-title").inner_text().strip()
            modal_breakdown_count = page.locator("#modal-breakdown-list > div").count()
            print(f"✓ Result modal opened with score: {modal_score}, title: {modal_title}")
            assert modal_score == "1/10", f"Expected 1/10 in modal, got {modal_score}"
            assert modal_breakdown_count == 10, (
                f"Expected 10 modal breakdown rows, got {modal_breakdown_count}"
            )

            # Close modal and verify inline summary card with 10-round breakdown
            page.locator("#modal-close-btn").click()
            page.wait_for_selector("#inline-summary-card:not(.hidden)")
            inline_score = page.locator("#inline-score-display").inner_text().strip()
            breakdown_count = page.locator("#inline-breakdown-list > div").count()
            progress_score = page.locator("#current-score-num").inner_text().strip()
            print(f"✓ Inline summary visible: {inline_score}, {breakdown_count} round rows")
            assert inline_score == "1/10"
            assert progress_score == "1", f"Expected progress bar score 1, got {progress_score}"
            assert breakdown_count == 10, f"Expected 10 breakdown rows, got {breakdown_count}"

            # 7. Reload page and verify persisted roundResults restore modal, progress bar, and inline breakdown
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector("#result-modal:not(.hidden)")
            reloaded_modal_score = page.locator("#modal-score").inner_text().strip()
            reloaded_modal_title = page.locator("#modal-title").inner_text().strip()
            reloaded_modal_rows = page.locator("#modal-breakdown-list > div").count()
            assert reloaded_modal_score == modal_score, (
                f"Reloaded modal score mismatch: {reloaded_modal_score} != {modal_score}"
            )
            assert reloaded_modal_title == modal_title, (
                f"Reloaded modal title mismatch: {reloaded_modal_title} != {modal_title}"
            )
            assert reloaded_modal_rows == 10, (
                f"Expected 10 reloaded modal breakdown rows, got {reloaded_modal_rows}"
            )

            page.locator("#modal-close-btn").click()
            page.wait_for_selector("#inline-summary-card:not(.hidden)")
            reloaded_progress_score = page.locator("#current-score-num").inner_text().strip()
            reloaded_inline_score = page.locator("#inline-score-display").inner_text().strip()
            reloaded_inline_rows = page.locator("#inline-breakdown-list > div").count()
            assert reloaded_progress_score == "1", (
                f"Expected reloaded progress score 1, got {reloaded_progress_score}"
            )
            assert reloaded_inline_score == "1/10", (
                f"Expected reloaded inline score 1/10, got {reloaded_inline_score}"
            )
            assert reloaded_inline_rows == 10, (
                f"Expected 10 reloaded inline breakdown rows, got {reloaded_inline_rows}"
            )
            print(
                f"✓ Reloaded completed puzzle restored modal ({reloaded_modal_score}, {reloaded_modal_title}), progress ({reloaded_progress_score}), and {reloaded_inline_rows} breakdown rows"
            )

            # 8. Legacy localStorage entry (missing roundResults, with won:true + outcome:'partial') falls back cleanly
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
            page.wait_for_selector("#result-modal:not(.hidden)")
            legacy_modal_score = page.locator("#modal-score").inner_text().strip()
            legacy_modal_title = page.locator("#modal-title").inner_text().strip()
            assert legacy_modal_score == "1/10", (
                f"Expected legacy fallback modal score 1/10, got {legacy_modal_score}"
            )
            assert legacy_modal_title != "COMPLETED!", (
                f"Partial finish must not display COMPLETED!, got {legacy_modal_title}"
            )
            page.locator("#modal-close-btn").click()
            page.wait_for_selector("#inline-summary-card:not(.hidden)")
            assert page.locator("#current-score-num").inner_text().strip() == "1", (
                "Expected legacy fallback progress score 1"
            )
            assert page.locator("#inline-score-display").inner_text().strip() == "1/10", (
                "Expected legacy fallback inline score 1/10"
            )
            print(
                "✓ Legacy reload fallback without roundResults preserved score 1/10 and partial title"
            )

            # 9. Verify 7/10 partial finish records won=False, outcome='partial' and non-COMPLETED! title
            partial_page = browser.new_page(viewport={"width": 1280, "height": 800})
            partial_page.goto(f"http://localhost:{port}/games/teammates.html")
            partial_page.wait_for_load_state("domcontentloaded")
            partial_page.wait_for_selector("#main-player-name")
            partial_page.evaluate("localStorage.clear()")
            partial_page.reload(wait_until="domcontentloaded")
            partial_page.wait_for_selector("#main-player-name")
            partial_page.wait_for_selector("#how-to-play-modal:not(.hidden)", timeout=5000)
            partial_page.locator("#close-how-to-play-btn2").click()
            partial_page.wait_for_selector("#how-to-play-modal", state="hidden", timeout=3000)
            tm_answers = partial_page.evaluate("TEAMMATES_DATA.teammates.map(t => t.name)")
            for idx in range(7):
                partial_page.locator("#guess-input").fill(tm_answers[idx])
                partial_page.wait_for_timeout(60)
                partial_page.locator("#submit-btn").click()
                partial_page.wait_for_timeout(120)
            for idx in range(7, 10):
                partial_page.locator("#skip-btn").click()
                partial_page.wait_for_timeout(120)
            partial_page.wait_for_selector("#result-modal:not(.hidden)")
            p_title = partial_page.locator("#modal-title").inner_text().strip()
            p_record = partial_page.evaluate("""() => {
                const raw = JSON.parse(localStorage.getItem('footy_v2_teammates') || '{}');
                const entries = Object.values(raw.history || {});
                const entry = entries[0] || null;
                return { won: entry ? entry.won : null, outcome: entry ? entry.outcome : null, streak: raw.streak };
            }""")
            assert p_title != "COMPLETED!", (
                f"7/10 partial finish must not show COMPLETED!, got {p_title}"
            )
            assert p_record["outcome"] == "partial", f"Expected outcome 'partial', got {p_record}"
            assert p_record["won"] is False, f"Expected won=False for 7/10 partial, got {p_record}"
            print(f"✓ 7/10 partial finish verified: title={p_title}, record={p_record}")
            partial_page.close()

            # ─────────────────────────────────────────────────────────────
            # 2. Mobile Responsive Test (375x667 iPhone SE)
            # ─────────────────────────────────────────────────────────────
            mobile_page = browser.new_page(viewport={"width": 375, "height": 667})
            mobile_page.goto(f"http://localhost:{port}/games/teammates.html")
            mobile_page.wait_for_load_state("domcontentloaded")
            mobile_page.wait_for_selector("#guess-controls")

            scroll_width = mobile_page.evaluate("document.documentElement.scrollWidth")
            inner_width = mobile_page.evaluate("window.innerWidth")
            print(f"✓ Mobile Viewport: innerWidth={inner_width}, scrollWidth={scroll_width}")
            assert scroll_width <= inner_width + 1, (
                f"Horizontal overflow on mobile: {scroll_width} > {inner_width}"
            )

            submit_box = mobile_page.locator("#submit-btn").bounding_box()
            assert submit_box is not None and submit_box["height"] >= 44, (
                f"Submit button touch height must be >= 44px, got {submit_box['height'] if submit_box else 0}"
            )
            print("✓ Mobile UX & touch targets verified")

            # ─────────────────────────────────────────────────────────────
            # 3. Spanish Localization & Back-in-Time File Check
            # ─────────────────────────────────────────────────────────────
            es_page = browser.new_page()
            es_page.goto(f"http://localhost:{port}/es/games/teammates.html")
            es_page.wait_for_load_state("domcontentloaded")
            es_page.wait_for_selector("h1")
            h1_text = es_page.locator("h1").inner_text().strip()
            print(f"✓ Spanish H1: {h1_text}")
            assert "COMPAÑEROS" in h1_text, f"Expected COMPAÑEROS in Spanish H1, got {h1_text}"

            article_text = es_page.locator("article").inner_text().lower()
            assert "compañeros" in article_text
            print("✓ Spanish article text verified")

            # Close HTP modal if shown and verify Spanish nationality hint
            if es_page.locator("#how-to-play-modal").is_visible():
                es_page.locator("#close-how-to-play-btn2").click()
                es_page.wait_for_selector("#how-to-play-modal", state="hidden", timeout=3000)
            es_nat_btn = es_page.locator("#hint-nat-btn")
            assert es_nat_btn.is_visible(), "Spanish nationality hint button should be visible"
            es_nat_label = es_nat_btn.inner_text().strip()
            assert "nacionalidad" in es_nat_label.lower(), (
                f"Expected Spanish nationality hint label, got {es_nat_label!r}"
            )
            es_nat_btn.click()
            es_page.wait_for_selector("#teammate-nat-badge:not(.hidden)")
            es_nat_flag = es_page.locator("#teammate-nat-flag").inner_text().strip()
            es_nat_text = es_page.locator("#teammate-nat-text").inner_text().strip()
            assert len(es_nat_flag) > 0 and len(es_nat_text) > 1, (
                f"Expected Spanish nationality flag & text, got {es_nat_flag!r} {es_nat_text!r}"
            )
            print(f"✓ Spanish nationality hint revealed: {es_nat_flag} {es_nat_text}")

            # ─────────────────────────────────────────────────────────────
            # 4. Back-in-Time (teammates_d1.html) Autocomplete Dropdown & Submit Test
            # ─────────────────────────────────────────────────────────────
            d1_page = browser.new_page(viewport={"width": 1280, "height": 800})
            d1_page.goto(f"http://localhost:{port}/games/teammates_d1.html")
            d1_page.wait_for_load_state("domcontentloaded")
            d1_page.wait_for_selector("#main-player-name")
            d1_page.wait_for_selector("#how-to-play-modal:not(.hidden)", timeout=5000)
            d1_page.locator("#close-how-to-play-btn2").click()
            d1_page.wait_for_selector("#how-to-play-modal", state="hidden", timeout=3000)

            d1_submit_btn = d1_page.locator("#submit-btn")
            d1_submit_label = d1_submit_btn.inner_text().strip()
            assert d1_submit_label.lower() == "submit", (
                f"Expected Submit CTA label on d1, got {d1_submit_label!r}"
            )

            d1_r1_answer = d1_page.evaluate("TEAMMATES_DATA.teammates[0].name")
            query = (
                d1_r1_answer.split()[-1][:4]
                if len(d1_r1_answer.split()[-1]) >= 4
                else d1_r1_answer[:4]
            )
            d1_input = d1_page.locator("#guess-input")
            d1_input.click()
            d1_input.type(query, delay=30)

            d1_list = d1_page.locator("#autocomplete-list")
            d1_page.wait_for_function(
                "() => { const el = document.getElementById('autocomplete-list'); return el && !el.classList.contains('hidden') && el.children.length > 0; }",
                timeout=5000,
            )
            dropdown_text = d1_list.inner_text().strip()
            assert len(dropdown_text) > 0, (
                "Expected non-empty autocomplete dropdown on teammates_d1.html"
            )
            print(
                f"✓ teammates_d1.html autocomplete dropdown populated for '{query}' ({d1_list.locator('> *').count()} items)"
            )

            d1_input.fill(d1_r1_answer)
            d1_page.wait_for_timeout(150)
            d1_submit_btn.click()
            d1_page.wait_for_timeout(200)
            assert d1_page.locator("#current-score-num").inner_text().strip() == "1", (
                "d1 score should increment to 1"
            )
            assert d1_page.locator("#current-round-num").inner_text().strip() == "2", (
                "d1 round should advance to 2"
            )
            print(
                f"✓ teammates_d1.html submitted '{d1_r1_answer}' with Submit CTA and advanced to Round 2"
            )

            browser.close()
            print("\n🏆 ALL TEAMMATES E2E TESTS PASSING!")
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    main()

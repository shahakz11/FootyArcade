"""Playwright E2E tests for Entity Micro-Trivia widget on EN/ES club and award hubs."""

from __future__ import annotations

import json
import unittest

from tests._playwright_e2e_helpers import PlaywrightE2ETestCase

HUB_ROUTES: tuple[tuple[str, str], ...] = (
    ("en_club_barcelona", "/clubs/barcelona/index.html"),
    ("en_award_ballon_dor", "/awards/ballon-dor/index.html"),
    ("es_club_barcelona", "/es/clubes/barcelona/index.html"),
    ("es_award_ballon_dor", "/es/premios/balon-de-oro/index.html"),
)

HONOURS_ROUTES: tuple[tuple[str, str, str, str, str, str], ...] = (
    (
        "en_ucl_winners",
        "/awards/champions-league-winners/index.html",
        "ucl-winners",
        "**/awards/data/ucl-winners.json*",
        "Retry loading more",
        "Could not load more rows. Try again.",
    ),
    (
        "en_wc_winners",
        "/awards/world-cup-winners/index.html",
        "wc-winners",
        "**/awards/data/world-cup-winners.json*",
        "Retry loading more",
        "Could not load more rows. Try again.",
    ),
    (
        "es_ucl_winners",
        "/es/premios/ganadores-champions-league/index.html",
        "ucl-winners",
        "**/awards/data/ucl-winners.json*",
        "Reintentar cargar más",
        "No se pudieron cargar más filas. Inténtalo de nuevo.",
    ),
    (
        "es_wc_winners",
        "/es/premios/ganadores-mundial/index.html",
        "wc-winners",
        "**/awards/data/world-cup-winners.json*",
        "Reintentar cargar más",
        "No se pudieron cargar más filas. Inténtalo de nuevo.",
    ),
)

MOBILE_VIEWPORT = {"width": 390, "height": 844}
DESKTOP_VIEWPORT = {"width": 1280, "height": 800}


def _pick_query_from_payload(payload_json: str) -> str:
    payload = json.loads(payload_json)
    answers = payload.get("answers") or []
    assert answers, "Micro-trivia payload must contain verified answers"
    name = str(answers[0]["n"]).strip()
    # Use a 4-char prefix (or full last token) that reliably triggers autocomplete (>= 2 chars).
    tokens = [tok for tok in name.split() if len(tok) >= 3]
    if tokens:
        return tokens[-1]
    return name[: max(3, len(name))]


class TestEntityMicroTriviaE2E(PlaywrightE2ETestCase):
    """Verify Entity Micro-Trivia dropdown positioning and full interactive flows."""

    def _run_interactive_flow(self, page, *, ctx: str) -> None:
        input_el = page.locator("#fa-mt-input")
        list_el = page.locator("#fa-mt-list")
        submit_btn = page.locator("[data-mt-submit]")
        reveal_btn = page.locator("[data-mt-reveal]")
        reset_btn = page.locator("[data-mt-reset]")
        progress_label = page.locator("[data-mt-progress-label]")
        completion_el = page.locator("[data-mt-completion]")

        # Verify ARIA combobox/listbox contract before interaction.
        self.assertEqual(input_el.get_attribute("role"), "combobox", ctx)
        self.assertEqual(input_el.get_attribute("aria-controls"), "fa-mt-list", ctx)
        self.assertEqual(input_el.get_attribute("aria-expanded"), "false", ctx)
        self.assertEqual(list_el.get_attribute("role"), "listbox", ctx)
        self.assertIn("0 / 5", progress_label.inner_text(), ctx)

        payload_raw = page.locator("#fa-entity-micro-trivia-data").text_content() or "{}"
        query = _pick_query_from_payload(payload_raw)

        # Type a valid player query so autocomplete suggestions open.
        input_el.scroll_into_view_if_needed()
        input_el.click()
        input_el.fill(query)
        page.wait_for_function(
            """() => {
                const list = document.getElementById('fa-mt-list');
                return Boolean(
                    list && !list.classList.contains('hidden') && list.children.length > 0
                );
            }""",
            timeout=5000,
        )
        self.assertEqual(input_el.get_attribute("aria-expanded"), "true", ctx)

        # Verify zero bounding-box overlap and clean hit-testing on [data-mt-submit].
        submit_btn.scroll_into_view_if_needed()
        geom = page.evaluate(
            """() => {
                const list = document.getElementById('fa-mt-list');
                const submit = document.querySelector('[data-mt-submit]');
                const reveal = document.querySelector('[data-mt-reveal]');
                const lr = list.getBoundingClientRect();
                const sr = submit.getBoundingClientRect();
                const rr = reveal.getBoundingClientRect();
                const rectsOverlap = (a, b) =>
                    !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
                const cx = sr.left + sr.width / 2;
                const cy = sr.top + sr.height / 2;
                const hit = document.elementFromPoint(cx, cy);
                return {
                    overlapSubmit: rectsOverlap(lr, sr),
                    overlapReveal: rectsOverlap(lr, rr),
                    hitMatchesSubmit: Boolean(hit && (hit === submit || submit.contains(hit))),
                    hitInsideList: Boolean(hit && list.contains(hit)),
                    horizontalOverflow:
                        document.documentElement.scrollWidth > window.innerWidth,
                };
            }"""
        )
        self.assertFalse(
            geom["overlapSubmit"],
            f"{ctx}: #fa-mt-list overlaps [data-mt-submit]: {geom}",
        )
        self.assertFalse(
            geom["overlapReveal"],
            f"{ctx}: #fa-mt-list overlaps [data-mt-reveal]: {geom}",
        )
        self.assertTrue(
            geom["hitMatchesSubmit"],
            f"{ctx}: elementFromPoint at center of [data-mt-submit] did not hit submit: {geom}",
        )
        self.assertFalse(
            geom["hitInsideList"],
            f"{ctx}: elementFromPoint at center of [data-mt-submit] hit inside #fa-mt-list: {geom}",
        )
        self.assertFalse(
            geom["horizontalOverflow"],
            f"{ctx}: unexpected horizontal overflow while dropdown is open",
        )

        # Real Playwright click (no force=True) while suggestions are open.
        submit_btn.click(timeout=5000)
        page.wait_for_function(
            """() => {
                const el = document.querySelector('[data-mt-progress-label]');
                return Boolean(el && el.textContent && el.textContent.includes('1 / 5'));
            }""",
            timeout=5000,
        )
        self.assertIn("1 / 5", progress_label.inner_text(), ctx)

        # Reveal remaining answers and verify completion banner + CTAs + reset button.
        reveal_btn.click(timeout=5000)
        completion_el.wait_for(state="visible", timeout=5000)
        reset_btn.wait_for(state="visible", timeout=5000)
        self.assertTrue(reveal_btn.is_hidden(), ctx)
        self.assertGreaterEqual(
            completion_el.locator("a[href]").count(),
            2,
            f"{ctx}: completion banner must render primary and secondary CTAs",
        )

        # Reset mini-game and confirm 5 empty slots (#1-#5) are restored.
        reset_btn.click(timeout=5000)
        page.wait_for_function(
            """() => {
                const el = document.querySelector('[data-mt-progress-label]');
                return Boolean(el && el.textContent && el.textContent.includes('0 / 5'));
            }""",
            timeout=5000,
        )
        self.assertTrue(completion_el.is_hidden(), ctx)
        self.assertTrue(reset_btn.is_hidden(), ctx)
        self.assertTrue(reveal_btn.is_visible(), ctx)
        slot_texts = page.locator("[data-mt-slots] > div").all_inner_texts()
        self.assertEqual(slot_texts, ["#1", "#2", "#3", "#4", "#5"], ctx)

    def test_mobile_and_desktop_hubs_micro_trivia_dropdown_and_flow(self) -> None:
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)

        for route_name, rel_path in HUB_ROUTES:
            page.set_viewport_size(MOBILE_VIEWPORT)
            page.goto(self.url_for(rel_path), wait_until="domcontentloaded")
            page.locator("#fa-entity-micro-trivia").wait_for(state="visible", timeout=5000)

            with self.subTest(route=rel_path, viewport="mobile_390"):
                self._run_interactive_flow(page, ctx=f"mobile_390:{route_name}")

            page.set_viewport_size(DESKTOP_VIEWPORT)
            with self.subTest(route=rel_path, viewport="desktop_1280"):
                self._run_interactive_flow(page, ctx=f"desktop_1280:{route_name}")

            self.assert_no_page_errors(guard, context=route_name)

    def test_honours_pagination_keyboard_focus_and_http_500_retry(self) -> None:
        page, guard = self.open_isolated_page(viewport=DESKTOP_VIEWPORT)
        guard.allow_http_error(500, "/awards/data/")
        guard.allow_console_error("status of 500")

        for (
            route_name,
            rel_path,
            table_id,
            shard_glob,
            expected_retry_label,
            expected_error_text,
        ) in HONOURS_ROUTES:
            with self.subTest(route=rel_path, scenario="http_500_retry_and_complete"):
                should_fail = {"value": True}

                def _make_shard_handler(flag):
                    def _handle_shard(route):
                        if flag["value"]:
                            route.fulfill(status=500, body="Internal Server Error")
                        else:
                            route.continue_()

                    return _handle_shard

                shard_handler = _make_shard_handler(should_fail)
                page.route(shard_glob, shard_handler)
                try:
                    page.goto(self.url_for(rel_path), wait_until="domcontentloaded")
                    btn = page.locator(f'[data-honours-load-more="{table_id}"]')
                    btn.wait_for(state="visible", timeout=5000)

                    # 1. Trigger HTTP 500 via keyboard Enter: button stays visible & focused with retry label,
                    #    and live status region announces localized error without altering counts.
                    btn.scroll_into_view_if_needed()
                    btn.focus()
                    page.keyboard.press("Enter")
                    page.wait_for_function(
                        """([tid, label]) => {
                            const b = document.querySelector(`[data-honours-load-more="${tid}"]`);
                            const err = document.querySelector(`[data-honours-error="${tid}"]`);
                            return Boolean(
                                b &&
                                b.textContent === label &&
                                !b.hasAttribute('aria-busy') &&
                                err &&
                                err.textContent.trim().length > 0
                            );
                        }""",
                        arg=[table_id, expected_retry_label],
                        timeout=5000,
                    )

                    fail_state = page.evaluate(
                        """(tid) => {
                            const b = document.querySelector(`[data-honours-load-more="${tid}"]`);
                            const wrap = document.querySelector(`[data-honours-load-more-wrap="${tid}"]`);
                            const countEl = document.querySelector(`[data-honours-count="${tid}"]`);
                            const statusEl = countEl ? countEl.closest('[role="status"]') : null;
                            const errEl = statusEl ? statusEl.querySelector('[data-honours-error]') : null;
                            return {
                                btnVisible: Boolean(b && !b.classList.contains('hidden')),
                                wrapVisible: Boolean(wrap && !wrap.classList.contains('hidden')),
                                activeIsBtn: document.activeElement === b,
                                btnText: b ? b.textContent : '',
                                ariaBusy: b ? b.getAttribute('aria-busy') : null,
                                countText: countEl ? countEl.textContent : '',
                                errText: errEl ? errEl.textContent : '',
                                statusLive: statusEl ? statusEl.getAttribute('aria-live') : null,
                            };
                        }""",
                        table_id,
                    )
                    self.assertTrue(fail_state["btnVisible"], f"{route_name}: {fail_state}")
                    self.assertTrue(fail_state["wrapVisible"], f"{route_name}: {fail_state}")
                    self.assertTrue(fail_state["activeIsBtn"], f"{route_name}: {fail_state}")
                    self.assertEqual(fail_state["btnText"], expected_retry_label, route_name)
                    self.assertIsNone(fail_state["ariaBusy"], route_name)
                    self.assertEqual(fail_state["countText"], "50", route_name)
                    self.assertIn(expected_error_text, fail_state["errText"], route_name)
                    self.assertEqual(fail_state["statusLive"], "polite", route_name)

                    # 2. Unblock shard and press Enter to retry -> error clears and rows expand to 100.
                    should_fail["value"] = False
                    page.keyboard.press("Enter")
                    page.wait_for_function(
                        """(tid) => {
                            const rows = document.querySelectorAll(`[data-honours-tbody="${tid}"] tr`);
                            const err = document.querySelector(`[data-honours-error="${tid}"]`);
                            return rows.length === 100 && !err;
                        }""",
                        arg=table_id,
                        timeout=5000,
                    )

                    # 3. Continue pressing Enter until all batches finish -> focus relocates to first appended row.
                    for _ in range(15):
                        if btn.is_hidden():
                            break
                        prev_count = page.locator(f'[data-honours-tbody="{table_id}"] tr').count()
                        btn.focus()
                        page.keyboard.press("Enter")
                        page.wait_for_function(
                            """([tid, prev]) => {
                                const rows = document.querySelectorAll(`[data-honours-tbody="${tid}"] tr`);
                                const b = document.querySelector(`[data-honours-load-more="${tid}"]`);
                                return rows.length > prev || (b && b.classList.contains('hidden'));
                            }""",
                            arg=[table_id, prev_count],
                            timeout=5000,
                        )

                    done_state = page.evaluate(
                        """(tid) => {
                            const b = document.querySelector(`[data-honours-load-more="${tid}"]`);
                            const wrap = document.querySelector(`[data-honours-load-more-wrap="${tid}"]`);
                            const tbody = document.querySelector(`[data-honours-tbody="${tid}"]`);
                            const active = document.activeElement;
                            return {
                                btnHidden: Boolean(b && b.classList.contains('hidden')),
                                wrapHidden: Boolean(wrap && wrap.classList.contains('hidden')),
                                activeTag: active ? active.tagName : null,
                                activeTabIndex: active ? active.getAttribute('tabindex') : null,
                                activeInsideTbody: Boolean(tbody && active && tbody.contains(active)),
                            };
                        }""",
                        table_id,
                    )
                    self.assertTrue(done_state["btnHidden"], f"{route_name}: {done_state}")
                    self.assertTrue(done_state["wrapHidden"], f"{route_name}: {done_state}")
                    self.assertEqual(done_state["activeTag"], "TR", f"{route_name}: {done_state}")
                    self.assertEqual(
                        done_state["activeTabIndex"], "-1", f"{route_name}: {done_state}"
                    )
                    self.assertTrue(done_state["activeInsideTbody"], f"{route_name}: {done_state}")
                finally:
                    page.unroute(shard_glob, shard_handler)

            self.assert_no_page_errors(guard, context=route_name)


if __name__ == "__main__":
    unittest.main()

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


if __name__ == "__main__":
    unittest.main()

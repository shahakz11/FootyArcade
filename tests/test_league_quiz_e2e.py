"""Playwright E2E tests for the 15-question Competition League Quiz on EN/ES league hubs."""

from __future__ import annotations

import json
import unittest

from tests._playwright_e2e_helpers import PlaywrightE2ETestCase

HUB_ROUTES: tuple[tuple[str, str, str], ...] = (
    ("en_premier_league", "/leagues/premier-league/index.html", "en"),
    ("es_premier_league", "/es/ligas/premier-league/index.html", "es"),
    ("en_world_cup", "/leagues/world-cup/index.html", "en"),
    ("es_mundial", "/es/ligas/mundial/index.html", "es"),
)

MOBILE_VIEWPORT = {"width": 390, "height": 844}
DESKTOP_VIEWPORT = {"width": 1280, "height": 800}

LOCALE_LABELS: dict[str, dict[str, str]] = {
    "en": {
        "question_of": "Question",
        "of": "of",
        "score": "Score",
        "correct": "Correct!",
        "incorrect": "Not quite.",
        "option_correct": "Correct answer",
        "option_selected_correct": "Your selection, correct",
        "option_selected_incorrect": "Your selection, incorrect",
        "next": "Next Question",
        "finish": "See Final Score",
        "replay": "Play Again",
    },
    "es": {
        "question_of": "Pregunta",
        "of": "de",
        "score": "Puntuación",
        "correct": "¡Correcto!",
        "incorrect": "Incorrecto.",
        "option_correct": "Respuesta correcta",
        "option_selected_correct": "Tu selección, correcta",
        "option_selected_incorrect": "Tu selección, incorrecta",
        "next": "Siguiente Pregunta",
        "finish": "Ver Resultado Final",
        "replay": "Jugar de Nuevo",
    },
}


class TestLeagueQuizE2E(PlaywrightE2ETestCase):
    """Verify full 15-question Competition League Quiz lifecycle, badges, focus, and replay."""

    def _assert_no_horizontal_overflow(self, page, *, ctx: str) -> None:
        has_overflow = page.evaluate(
            "() => document.documentElement.scrollWidth > window.innerWidth"
        )
        self.assertFalse(has_overflow, f"{ctx}: unexpected horizontal overflow")

    def _run_quiz_lifecycle(self, page, *, lang: str, ctx: str) -> None:
        labels = LOCALE_LABELS[lang]
        root = page.locator("#fa-league-quiz")
        stage = root.locator("[data-quiz-stage]")
        summary = root.locator("[data-quiz-summary]")
        status_el = root.locator("[data-quiz-status]")
        score_el = root.locator("[data-quiz-score]")
        prompt_el = root.locator("[data-quiz-prompt]")
        options_el = root.locator("[data-quiz-options]")
        feedback_el = root.locator("[data-quiz-feedback]")
        next_btn = root.locator("[data-quiz-next]")
        final_score_el = root.locator("[data-quiz-final-score]")
        replay_btn = root.locator("[data-quiz-replay]")

        raw_payload = page.locator("#fa-league-quiz-data").text_content() or "{}"
        payload = json.loads(raw_payload)
        questions = payload.get("questions") or []
        total = len(questions)
        self.assertEqual(total, 15, f"{ctx}: expected 15 embedded quiz questions")
        self.assertEqual(payload.get("lang"), lang, f"{ctx}: payload lang mismatch")

        # Initial quiz state before answering.
        root.scroll_into_view_if_needed()
        self.assertTrue(stage.is_visible(), f"{ctx}: quiz stage should be visible initially")
        self.assertTrue(summary.is_hidden(), f"{ctx}: quiz summary should be hidden initially")
        self.assertEqual(
            status_el.inner_text().strip(),
            f"{labels['question_of']} 1 {labels['of']} {total}",
            ctx,
        )
        self.assertEqual(
            score_el.inner_text().strip(),
            f"{labels['score']}: 0/{total}",
            ctx,
        )
        self.assertEqual(feedback_el.get_attribute("id"), "fa-league-quiz-feedback", ctx)
        self.assertEqual(feedback_el.get_attribute("tabindex"), "-1", ctx)
        self.assertTrue(next_btn.is_hidden(), f"{ctx}: next button must be hidden before answering")
        self.assertIsNone(next_btn.get_attribute("aria-describedby"), ctx)
        self._assert_no_horizontal_overflow(page, ctx=f"{ctx}:initial")

        expected_score = 0
        # Deliberately answer Q1 incorrectly so both ✗ and ✓ outcome-badge branches execute,
        # then answer Q2..Q15 correctly to verify deterministic score accumulation.
        for q_idx, question in enumerate(questions):
            q_ctx = f"{ctx}:q{q_idx + 1}"
            options = question["options"]
            correct_idx = int(question["correctIndex"])
            self.assertGreaterEqual(len(options), 2, q_ctx)

            option_buttons = options_el.locator("button")
            initial_options = options_el.evaluate(
                """el => Array.from(el.querySelectorAll('button')).map(btn => ({
                    disabled: btn.disabled,
                    ariaPressed: btn.getAttribute('aria-pressed'),
                }))"""
            )
            self.assertEqual(len(initial_options), len(options), q_ctx)
            self.assertEqual(
                status_el.inner_text().strip(),
                f"{labels['question_of']} {q_idx + 1} {labels['of']} {total}",
                q_ctx,
            )
            self.assertEqual(prompt_el.inner_text().strip(), question["prompt"], q_ctx)

            for i, opt_state in enumerate(initial_options):
                self.assertFalse(opt_state["disabled"], f"{q_ctx}: option {i} should start enabled")
                self.assertEqual(opt_state["ariaPressed"], "false", q_ctx)

            if q_idx == 0:
                selected_idx = (correct_idx + 1) % len(options)
                is_correct = False
            else:
                selected_idx = correct_idx
                is_correct = True
                expected_score += 1

            option_buttons.nth(selected_idx).click(timeout=5000)

            # Verify updated score and disabled/aria-pressed/badge states across all options.
            self.assertEqual(
                score_el.inner_text().strip(),
                f"{labels['score']}: {expected_score}/{total}",
                q_ctx,
            )
            answered_options = options_el.evaluate(
                """el => Array.from(el.querySelectorAll('button')).map(btn => ({
                    disabled: btn.disabled,
                    ariaPressed: btn.getAttribute('aria-pressed'),
                    iconBadges: Array.from(btn.querySelectorAll('[aria-hidden="true"]')).map(
                        n => (n.textContent || '').trim()
                    ),
                    srBadges: Array.from(btn.querySelectorAll('.fa-sr-only')).map(
                        n => n.textContent || ''
                    ),
                }))"""
            )
            self.assertEqual(len(answered_options), len(options), q_ctx)
            for i, opt_state in enumerate(answered_options):
                self.assertTrue(opt_state["disabled"], f"{q_ctx}: option {i} must be disabled")
                self.assertEqual(
                    opt_state["ariaPressed"],
                    "true" if i == selected_idx else "false",
                    q_ctx,
                )
                if i == correct_idx:
                    self.assertEqual(opt_state["iconBadges"], ["✓"], q_ctx)
                    expected_sr = (
                        labels["option_selected_correct"]
                        if i == selected_idx
                        else labels["option_correct"]
                    )
                    self.assertEqual(opt_state["srBadges"], [expected_sr], q_ctx)
                elif i == selected_idx and not is_correct:
                    self.assertEqual(opt_state["iconBadges"], ["✗"], q_ctx)
                    self.assertEqual(
                        opt_state["srBadges"],
                        [labels["option_selected_incorrect"]],
                        q_ctx,
                    )
                else:
                    self.assertEqual(opt_state["iconBadges"], [], q_ctx)
                    self.assertEqual(opt_state["srBadges"], [], q_ctx)

            # Verify feedback visibility, localized prefix, focus transfer, and aria-describedby.
            feedback_text = feedback_el.inner_text().strip()
            expected_prefix = labels["correct"] if is_correct else labels["incorrect"]
            self.assertTrue(
                feedback_text.startswith(expected_prefix),
                f"{q_ctx}: expected feedback starting with {expected_prefix!r}, got {feedback_text!r}",
            )
            self.assertIn(question["explanation"], feedback_text, q_ctx)
            self.assertEqual(
                page.evaluate("() => document.activeElement && document.activeElement.id"),
                "fa-league-quiz-feedback",
                f"{q_ctx}: focus must transfer to #fa-league-quiz-feedback after answering",
            )

            next_btn.wait_for(state="visible", timeout=5000)
            self.assertEqual(
                next_btn.get_attribute("aria-describedby"),
                "fa-league-quiz-feedback",
                q_ctx,
            )
            expected_next_label = labels["finish"] if q_idx == total - 1 else labels["next"]
            self.assertEqual((next_btn.text_content() or "").strip(), expected_next_label, q_ctx)

            if q_idx in (0, 1, total - 1):
                self._assert_no_horizontal_overflow(page, ctx=f"{q_ctx}:answered")

            # Advance to next question or summary.
            next_btn.click(timeout=5000)
            if q_idx < total - 1:
                self.assertTrue(
                    page.evaluate(
                        "() => Boolean(document.activeElement && document.activeElement.hasAttribute('data-quiz-prompt'))"
                    ),
                    f"{q_ctx}: advancing must transfer focus to [data-quiz-prompt]",
                )
                self.assertIsNone(next_btn.get_attribute("aria-describedby"), q_ctx)
                self.assertTrue(next_btn.is_hidden(), q_ctx)

        # Verify summary view and final score.
        summary.wait_for(state="visible", timeout=5000)
        self.assertTrue(stage.is_hidden(), f"{ctx}: stage must be hidden on summary")
        self.assertEqual(
            final_score_el.inner_text().strip(),
            f"{expected_score} / {total}",
            f"{ctx}: final score mismatch",
        )
        self.assertTrue(
            page.evaluate(
                "() => Boolean(document.activeElement && document.activeElement.hasAttribute('data-quiz-summary-heading'))"
            ),
            f"{ctx}: summary view must focus [data-quiz-summary-heading]",
        )
        self.assertEqual((replay_btn.text_content() or "").strip(), labels["replay"], ctx)
        self._assert_no_horizontal_overflow(page, ctx=f"{ctx}:summary")

        # Replay quiz and confirm full state reset.
        replay_btn.click(timeout=5000)
        stage.wait_for(state="visible", timeout=5000)
        self.assertTrue(summary.is_hidden(), f"{ctx}: summary must be hidden after replay")
        self.assertEqual(
            status_el.inner_text().strip(),
            f"{labels['question_of']} 1 {labels['of']} {total}",
            f"{ctx}: status must reset to question 1 after replay",
        )
        self.assertEqual(
            score_el.inner_text().strip(),
            f"{labels['score']}: 0/{total}",
            f"{ctx}: score must reset to 0/{total} after replay",
        )
        self.assertTrue(next_btn.is_hidden(), f"{ctx}: next button must be hidden after replay")
        self.assertIsNone(next_btn.get_attribute("aria-describedby"), ctx)
        self.assertEqual((feedback_el.text_content() or "").strip(), "", ctx)
        self.assertTrue(
            page.evaluate(
                "() => Boolean(document.activeElement && document.activeElement.hasAttribute('data-quiz-prompt'))"
            ),
            f"{ctx}: replay must transfer focus to [data-quiz-prompt]",
        )
        replayed_buttons = options_el.locator("button")
        self.assertEqual(replayed_buttons.count(), len(questions[0]["options"]), ctx)
        for i in range(replayed_buttons.count()):
            btn = replayed_buttons.nth(i)
            self.assertFalse(btn.is_disabled(), f"{ctx}: option {i} must be enabled after replay")
            self.assertEqual(btn.get_attribute("aria-pressed"), "false", ctx)
        self._assert_no_horizontal_overflow(page, ctx=f"{ctx}:replayed")

    def test_mobile_and_desktop_hubs_league_quiz_lifecycle_and_replay(self) -> None:
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)

        for route_name, rel_path, lang in HUB_ROUTES:
            page.set_viewport_size(MOBILE_VIEWPORT)
            page.goto(self.url_for(rel_path), wait_until="domcontentloaded")
            page.locator("#fa-league-quiz").wait_for(state="visible", timeout=5000)

            with self.subTest(route=rel_path, viewport="mobile_390"):
                self._run_quiz_lifecycle(page, lang=lang, ctx=f"mobile_390:{route_name}")

            page.set_viewport_size(DESKTOP_VIEWPORT)
            with self.subTest(route=rel_path, viewport="desktop_1280"):
                self._run_quiz_lifecycle(page, lang=lang, ctx=f"desktop_1280:{route_name}")

            self.assert_no_page_errors(guard, context=route_name)


if __name__ == "__main__":
    unittest.main()

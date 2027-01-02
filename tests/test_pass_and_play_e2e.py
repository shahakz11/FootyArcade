"""Dedicated Playwright E2E suite for Pass & Play (2-player local mode).

Covers all 10 Pass & Play adapters in ``window.FootyPassAndPlay.SUPPORTED_GAMES``
across English (``/games/<mode>.html``) and Spanish (``/es/games/<mode>.html``)
routes, runtime adapter parity, first-visit solo onboarding suppression,
shot clock countdown/expiry and dialog-open pause/resume via Playwright virtual
clock, match-start focus placement, offline rematch cached fallback recovery,
shared league-pack cache deduplication, solo VAR state isolation/restoration,
narrow-viewport (<=430px) tile wrapping and Spanish ``Ver Resultados``
dismissal, deterministic lives and hints tie-breakers, multi-round series
tracking, cross-game switching with player name preservation, share flows
including real ``1080x1080`` PNG scorecard downloads, solo storage isolation,
and dialog accessibility (``role="dialog"``, ``aria-modal="true"``, and
``Escape`` dismissal).
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import unittest

from playwright.sync_api import Page, Route, expect

from tests._playwright_e2e_helpers import (
    PlaywrightE2ETestCase,
    create_isolated_page,
    trigger_and_verify_scorecard_png_download,
)

COOKIE_CONSENT_INIT_SCRIPT = """(() => {
    try {
        localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
            essential: true,
            analytics: false,
            timestamp: Date.now()
        }));
        localStorage.setItem('playmaker_cookie_consent', 'granted');
    } catch (_) {}
})();"""

PASS_AND_PLAY_MODES: tuple[str, ...] = (
    "this_and_that",
    "anyone_but",
    "passport_fc",
    "top_transfers",
    "top_scorers",
    "more_or_less",
    "linem_up",
    "teammates",
    "player_chain",
    "transfer_destination",
    "club_connect",
    "played_with",
    "footy_grid",
)


def _assert_setup_visible_and_onboarding_suppressed(page: Page) -> None:
    """Assert Pass & Play setup dialog is visible while solo onboarding stays hidden."""
    expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
    expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=5000)


def _advance_virtual_clock_seconds(page: Page, seconds: int) -> None:
    """Advance Playwright virtual clock 1s per step so recurring setInterval ticks fire."""
    for _ in range(seconds):
        page.clock.fast_forward(1000)


def _confirm_pnp_hud_action(page: Page, selector: str) -> None:
    """Click a Pass & Play HUD destructive action (#fa-pnp-end-btn / #fa-pnp-exit-btn) and confirm."""
    page.locator(selector).click()
    expect(page.locator("#fa-confirm-ok")).to_be_visible(timeout=5000)
    page.locator("#fa-confirm-ok").click()


class TestPassAndPlayE2E(PlaywrightE2ETestCase):
    """Real-browser Playwright E2E coverage for all Pass & Play modes and features."""

    def test_pass_and_play_supported_games_runtime_parity(self) -> None:
        """PASS_AND_PLAY_MODES matches window.FootyPassAndPlay.SUPPORTED_GAMES 1:1."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            runtime_ids = page.evaluate(
                "() => (window.FootyPassAndPlay?.SUPPORTED_GAMES || []).map((g) => g.id)"
            )
            self.assertEqual(
                len(runtime_ids),
                len(set(runtime_ids)),
                f"Duplicate adapter IDs in window.FootyPassAndPlay.SUPPORTED_GAMES: {runtime_ids}",
            )
            self.assertEqual(
                set(PASS_AND_PLAY_MODES),
                set(runtime_ids),
                "PASS_AND_PLAY_MODES in tests/test_pass_and_play_e2e.py drifted from "
                "window.FootyPassAndPlay.SUPPORTED_GAMES",
            )
            guard.assert_no_errors(context="pass_and_play SUPPORTED_GAMES runtime parity")
        finally:
            context.close()

    def test_pass_and_play_hint_limit_and_reveal_turn_pass(self) -> None:
        """Pass & Play enforces 1 hint per player per round and passes turn on reveal."""
        # Use reduced_motion="reduce" so dropdown.js ensureInputVisible() scrolls
        # synchronously on match-start #guess-input focus instead of running a smooth-scroll
        # animation that can shift #hint-btn between mousedown and mouseup on busy CI.
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)

            # 1. Top Transfers: per-player hint limit, reveal passes turn, rematch resets hints
            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-pack-select").select_option("champions-league")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            expect(page.locator("#fa-pnp-turn-0")).to_have_text("ALEX'S TURN", timeout=5000)
            expect(page.locator("#fa-pnp-hint-0")).to_have_attribute(
                "data-pnp-hints-remaining", "1", timeout=5000
            )
            expect(page.locator("#fa-pnp-hint-1")).to_have_attribute(
                "data-pnp-hints-remaining", "1", timeout=5000
            )

            # Alex takes 1st hint -> allowed
            page.locator("#hint-btn-0").click()
            expect(page.locator("#hint-btn-0")).to_be_disabled(timeout=5000)
            expect(page.locator("#fa-pnp-hint-0")).to_have_attribute(
                "data-pnp-hints-remaining", "0", timeout=5000
            )
            expect(page.locator("#fa-pnp-hint-1")).to_have_attribute(
                "data-pnp-hints-remaining", "1", timeout=5000
            )

            # Alex tries 2nd hint in same round -> blocked
            page.locator("#hint-btn-1").click()
            expect(page.locator("#hint-btn-1")).to_be_enabled(timeout=3000)

            # Alex reveals row 2 -> turn passes to Sam, score unchanged
            page.locator("#reveal-btn-2").click()
            expect(page.locator("#fa-confirm-ok")).to_be_visible(timeout=5000)
            page.locator("#fa-confirm-ok").click()
            expect(page.locator("#fa-pnp-turn-0")).to_have_text("WAITING", timeout=5000)
            expect(page.locator("#fa-pnp-turn-1")).to_have_text("SAM'S TURN", timeout=5000)
            expect(page.locator("#fa-pnp-score-0")).to_have_text("0", timeout=5000)

            # Sam takes their 1 hint -> allowed, then 2nd hint blocked
            page.locator("#hint-btn-1").click()
            expect(page.locator("#hint-btn-1")).to_be_disabled(timeout=5000)
            expect(page.locator("#fa-pnp-hint-1")).to_have_attribute(
                "data-pnp-hints-remaining", "0", timeout=5000
            )
            page.locator("#hint-btn-3").click()
            expect(page.locator("#hint-btn-3")).to_be_enabled(timeout=3000)

            # End match & Rematch -> hints reset to 1/1 for both players
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)
            expect(page.locator("#fa-pnp-hint-0")).to_have_attribute(
                "data-pnp-hints-remaining", "1", timeout=5000
            )
            expect(page.locator("#fa-pnp-hint-1")).to_have_attribute(
                "data-pnp-hints-remaining", "1", timeout=5000
            )
            # Active player in round 2 (Sam) can use their 1 hint
            page.locator("#hint-btn-0").click()
            expect(page.locator("#hint-btn-0")).to_be_disabled(timeout=5000)
            expect(page.locator("#fa-pnp-hint-1")).to_have_attribute(
                "data-pnp-hints-remaining", "0", timeout=5000
            )

            # 2. This & That: 1 hint per player + reveal passes turn
            page.goto(
                self.url_for("games/this_and_that.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            page.locator("#hint-btn-0").click()
            expect(page.locator("#hint-btn-0")).to_be_hidden(timeout=5000)
            expect(page.locator("#fa-pnp-hint-0")).to_have_attribute(
                "data-pnp-hints-remaining", "0", timeout=5000
            )
            # 2nd hint blocked for Alex
            page.locator("#hint-btn-1").click()
            expect(page.locator("#hint-btn-1")).to_be_visible(timeout=3000)

            # Reveal card 0 -> turn passes to Sam
            page.locator("#reveal-btn-0").click()
            expect(page.locator("#fa-confirm-ok")).to_be_visible(timeout=5000)
            page.locator("#fa-confirm-ok").click()
            expect(page.locator("#fa-pnp-turn-1")).to_have_text("SAM'S TURN", timeout=5000)

            # Sam can use their 1 hint on card 1
            page.locator("#hint-btn-1").click()
            expect(page.locator("#hint-btn-1")).to_be_hidden(timeout=5000)
            expect(page.locator("#fa-pnp-hint-1")).to_have_attribute(
                "data-pnp-hints-remaining", "0", timeout=5000
            )

            # 3. Passport FC: 1 hint per player + skip passes turn and keeps prompt consistent
            page.goto(
                self.url_for("games/passport_fc.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            page.locator("#hint-btn").click()
            expect(page.locator("#hint-display-box")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-hint-0")).to_have_attribute(
                "data-pnp-hints-remaining", "0", timeout=5000
            )

            # Skip step 1 -> turn passes to Sam and prompt shows SAM
            page.locator("#skip-step-btn").click()
            expect(page.locator("#fa-confirm-ok")).to_be_visible(timeout=5000)
            page.locator("#fa-confirm-ok").click()
            expect(page.locator("#fa-pnp-turn-1")).to_have_text("SAM'S TURN", timeout=5000)
            expect(page.locator("#active-step-label")).to_contain_text("SAM —", timeout=5000)

            # Sam takes their 1 hint on step 2 -> allowed
            page.locator("#hint-btn").click()
            expect(page.locator("#hint-display-box")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-hint-1")).to_have_attribute(
                "data-pnp-hints-remaining", "0", timeout=5000
            )

            guard.assert_no_errors(context="pass_and_play hint limit & reveal turn pass")
        finally:
            context.close()

    def test_pass_and_play_all_modes_daily_rematch_en_and_es(self) -> None:
        """All 10 Pass & Play modes suppress onboarding, rematch cleanly in EN & ES, and isolate solo storage."""
        locale_cases = (
            ("en", "games/", "ALEX'S TURN", "SAM'S TURN"),
            ("es", "es/games/", "TURNO DE ALEX", "TURNO DE SAM"),
        )

        for locale, prefix, p1_turn_text, p2_turn_text in locale_cases:
            # Use reduced_motion="reduce" so dropdown.js ensureInputVisible() scrolls
            # synchronously on match-start #guess-input focus instead of running a smooth-scroll
            # animation that can shift #fa-pnp-end-btn between mousedown and mouseup on busy CI.
            context, page, guard = create_isolated_page(
                self.browser,
                viewport={"width": 1280, "height": 800},
                reduced_motion="reduce",
            )
            try:
                context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)

                for mode in PASS_AND_PLAY_MODES:
                    with self.subTest(locale=locale, mode=mode):
                        page.goto(
                            self.url_for(f"{prefix}{mode}.html?mode=pass-and-play"),
                            wait_until="load",
                        )
                        _assert_setup_visible_and_onboarding_suppressed(page)
                        # Verify default Current Puzzle is selected (packSlug == "")
                        expect(page.locator("#fa-pnp-pack-select")).to_have_value("", timeout=5000)

                        # Snapshot solo localStorage before starting Pass & Play
                        ls_before = page.evaluate(
                            "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
                        )

                        page.locator("#fa-pnp-p1-input").fill("Alex")
                        page.locator("#fa-pnp-p2-input").fill("Sam")
                        page.locator("#fa-pnp-start-btn").click()
                        expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
                        expect(page.locator("#fa-pnp-turn-0")).to_have_text(
                            p1_turn_text, timeout=5000
                        )

                        # End round 1 and trigger default Current Puzzle rematch
                        _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
                        expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
                        page.locator("#fa-pnp-rematch-btn").click()
                        expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)

                        # Round 2 must advance to Champions League pack cleanly with turn on Sam
                        # (footy_grid has no league packs and replays cleanly on Current Puzzle)
                        expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
                        expect(page.locator("#fa-pnp-turn-1")).to_have_text(
                            p2_turn_text, timeout=5000
                        )
                        if mode != "footy_grid":
                            expect(page.locator("#fa-pnp-hud")).to_contain_text(
                                "Champions League", timeout=5000
                            )

                        # Exit to solo and verify zero localStorage mutations across full lifecycle
                        _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
                        expect(page.locator("#fa-pnp-hud")).to_be_hidden(timeout=5000)
                        ls_after = page.evaluate(
                            "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
                        )
                        self.assertEqual(
                            ls_after,
                            ls_before,
                            f"[{locale}/{mode}] Pass & Play mutated solo localStorage",
                        )

                        # Clear session prefs so each mode starts from a clean Current Puzzle default
                        page.evaluate("() => sessionStorage.removeItem('fa_pnp_session_prefs_v1')")

                guard.assert_no_errors(
                    context=f"pass_and_play all 10 modes daily rematch [{locale}]"
                )
            finally:
                context.close()

    def test_pass_and_play_league_deeplink_share_and_storage_isolation_en_and_es(self) -> None:
        """?mode=pass-and-play&league=champions-league deep links, share actions, rematch, and solo storage isolation work in EN and ES."""
        cases = (
            (
                "en",
                "games/top_transfers.html?mode=pass-and-play&league=champions-league",
                "top_transfers",
            ),
            (
                "es",
                "es/games/top_scorers.html?mode=pass-and-play&league=champions-league",
                "top_scorers",
            ),
        )

        for locale, rel_url, mode in cases:
            with self.subTest(locale=locale, mode=mode):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                )
                try:
                    context.add_init_script(
                        COOKIE_CONSENT_INIT_SCRIPT
                        + """
                        window.__faOpenedUrls = [];
                        window.__faCopiedTexts = [];
                        window.open = (url) => {
                            window.__faOpenedUrls.push(String(url || ''));
                            return null;
                        };
                        try {
                            Object.defineProperty(navigator, 'clipboard', {
                                configurable: true,
                                value: {
                                    writeText: async (text) => {
                                        window.__faCopiedTexts.push(String(text || ''));
                                    },
                                },
                            });
                        } catch (_) {}
                        """
                    )

                    page.goto(self.url_for(rel_url), wait_until="networkidle")
                    _assert_setup_visible_and_onboarding_suppressed(page)

                    # Snapshot localStorage before starting match
                    ls_before = page.evaluate(
                        "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
                    )

                    # Select/confirm champions-league pack if setup opened before async league bootstrap
                    pack_val = page.locator("#fa-pnp-pack-select").input_value()
                    if pack_val != "champions-league":
                        page.locator("#fa-pnp-pack-select").select_option("champions-league")

                    page.locator("#fa-pnp-p1-input").fill("Alex")
                    page.locator("#fa-pnp-p2-input").fill("Sam")
                    page.locator("#fa-pnp-start-btn").click()
                    expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-pnp-hud")).to_contain_text(
                        "Champions League", timeout=5000
                    )

                    # End match to open result modal and exercise all 3 share actions
                    _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
                    expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)

                    share_btn = page.locator("#fa-pnp-share-btn")
                    wa_btn = page.locator("#fa-pnp-whatsapp-btn")
                    save_img_btn = page.locator("#fa-pnp-save-image-btn")
                    expect(share_btn).to_be_visible(timeout=5000)
                    expect(wa_btn).to_be_visible(timeout=5000)
                    expect(save_img_btn).to_be_visible(timeout=5000)

                    share_btn.click()
                    page.wait_for_function("() => window.__faCopiedTexts.length > 0", timeout=5000)
                    copied = page.evaluate("() => window.__faCopiedTexts[0] || ''")
                    self.assertIn("mode=pass-and-play", copied)
                    self.assertIn("league=champions-league", copied)

                    wa_btn.click()
                    page.wait_for_function("() => window.__faOpenedUrls.length > 0", timeout=5000)
                    wa_url = page.evaluate("() => window.__faOpenedUrls[0] || ''")
                    self.assertIn("api.whatsapp.com/send", wa_url)
                    self.assertIn("mode%3Dpass-and-play", wa_url)
                    self.assertIn("league%3Dchampions-league", wa_url)

                    trigger_and_verify_scorecard_png_download(
                        page,
                        "#fa-pnp-save-image-btn",
                        context=f"pass_and_play scorecard PNG [{locale}/{mode}]",
                    )
                    expect(save_img_btn).to_be_enabled(timeout=5000)

                    # Rematch within champions-league pack
                    page.locator("#fa-pnp-rematch-btn").click()
                    expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)
                    expect(page.locator("#fa-pnp-hud")).to_contain_text(
                        "Champions League", timeout=5000
                    )

                    # Exit to solo and assert zero solo localStorage mutations
                    _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
                    expect(page.locator("#fa-pnp-hud")).to_be_hidden(timeout=5000)
                    ls_after = page.evaluate(
                        "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
                    )
                    self.assertEqual(
                        ls_after,
                        ls_before,
                        f"[{locale}/{mode}] Pass & Play league/share flow mutated solo localStorage",
                    )

                    guard.assert_no_errors(
                        context=f"pass_and_play league deeplink & share [{locale}/{mode}]"
                    )
                finally:
                    context.close()

    def test_pass_and_play_shot_clock_countdown_urgent_and_timeout_turn_pass(self) -> None:
        """Shot clock supports 15s/30s/45s options, urgent styling at <=5s, and cleans up input/dropdown/errors on timeout."""
        cases = (
            ("games/top_transfers.html?mode=pass-and-play", "desktop", 1280, 800, True),
            ("games/top_transfers.html?mode=pass-and-play", "mobile", 390, 844, False),
            ("games/played_with.html?mode=pass-and-play", "desktop", 1280, 800, False),
            ("games/played_with.html?mode=pass-and-play", "mobile", 390, 844, False),
        )
        for rel_url, vp_label, width, height, check_all_presets in cases:
            with self.subTest(route=rel_url, viewport=vp_label):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": width, "height": height},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(rel_url), wait_until="domcontentloaded")
                    _assert_setup_visible_and_onboarding_suppressed(page)

                    presets = ("45", "30", "15") if check_all_presets else ("15",)
                    for seconds in presets:
                        btn = page.locator(f'#fa-pnp-timer-group [data-shot-clock="{seconds}"]')
                        expect(btn).to_be_visible(timeout=5000)
                        btn.click()
                        expect(btn).to_have_attribute("aria-pressed", "true", timeout=5000)
                        expect(btn).to_have_class(re.compile(r"\bis-selected\b"), timeout=5000)

                    page.locator("#fa-pnp-p1-input").fill("Alex")
                    page.locator("#fa-pnp-p2-input").fill("Sam")

                    # Install and pause virtual clock before starting the match so setInterval ticks deterministically
                    page.clock.install()
                    page.clock.pause_at(page.evaluate("() => Date.now()"))
                    page.locator("#fa-pnp-start-btn").click()
                    expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                    timer_badge = page.locator("#fa-pnp-timer-badge")
                    expect(timer_badge).to_be_visible(timeout=5000)
                    expect(timer_badge).to_have_attribute("data-seconds", "15", timeout=5000)
                    expect(timer_badge).not_to_have_class(
                        re.compile(r"\bis-urgent\b"), timeout=5000
                    )
                    expect(page.locator("#fa-pnp-turn-0")).to_have_text("ALEX'S TURN", timeout=5000)

                    # Type into #guess-input to open #autocomplete-list and surface a stale #error-message
                    guess_input = page.locator("#guess-input")
                    autocomplete_list = page.locator("#autocomplete-list")
                    error_msg = page.locator("#error-message")
                    guess_input.click()
                    guess_input.fill("Neymar")
                    guess_input.dispatch_event("input")
                    page.clock.fast_forward(300)
                    expect(autocomplete_list).to_be_visible(timeout=5000)
                    page.evaluate(
                        "() => { const e = document.getElementById('error-message'); "
                        "if (e) { e.textContent = 'Invalid guess'; e.classList.remove('hidden'); } }"
                    )
                    expect(error_msg).to_be_visible(timeout=5000)

                    # Advance 10 virtual seconds -> 5s left, urgent class active
                    _advance_virtual_clock_seconds(page, 10)
                    expect(timer_badge).to_have_attribute("data-seconds", "5", timeout=5000)
                    expect(timer_badge).to_have_class(re.compile(r"\bis-urgent\b"), timeout=5000)

                    # Advance final 5 virtual seconds -> timeout deducts 1 life from Alex, resets input/dropdown/error, passes turn to Sam
                    _advance_virtual_clock_seconds(page, 5)
                    expect(page.locator("#fa-pnp-turn-0")).to_have_text("WAITING", timeout=5000)
                    expect(page.locator("#fa-pnp-turn-1")).to_have_text("SAM'S TURN", timeout=5000)
                    expect(guess_input).to_have_value("", timeout=5000)
                    expect(autocomplete_list).to_be_hidden(timeout=5000)
                    expect(error_msg).to_be_hidden(timeout=5000)
                    selected_after_timeout = page.evaluate(
                        "() => document.getElementById('guess-input')?._faDropdown?.getSelected?.() ?? null"
                    )
                    self.assertIsNone(selected_after_timeout)

                    p1_lives, p2_lives = page.evaluate(
                        "() => [window.FootyPassAndPlay.getState().players[0].lives, "
                        "window.FootyPassAndPlay.getState().players[1].lives]"
                    )
                    self.assertEqual(p1_lives, p2_lives - 1)

                    # Timer resets for Sam's turn without urgent class
                    expect(timer_badge).to_have_attribute("data-seconds", "15", timeout=5000)
                    expect(timer_badge).not_to_have_class(
                        re.compile(r"\bis-urgent\b"), timeout=5000
                    )

                    # Immediate post-timeout #submit-btn click is a no-op that preserves Sam's lives and turn
                    page.locator("#submit-btn").click()
                    page.clock.fast_forward(300)
                    state_after_submit = page.evaluate(
                        "() => ({ activeIndex: window.FootyPassAndPlay.getState().activeIndex, "
                        "p2Lives: window.FootyPassAndPlay.getState().players[1].lives })"
                    )
                    self.assertEqual(state_after_submit["activeIndex"], 1)
                    self.assertEqual(state_after_submit["p2Lives"], p2_lives)
                    expect(page.locator("#fa-pnp-turn-1")).to_have_text("SAM'S TURN", timeout=5000)

                    # Also verify selected-item state resets on Sam's turn timeout
                    guess_input.click()
                    guess_input.fill("Neymar")
                    guess_input.dispatch_event("input")
                    page.clock.fast_forward(300)
                    expect(autocomplete_list).to_be_visible(timeout=5000)
                    autocomplete_list.locator('[role="option"]').first.click()
                    selected_before_timeout = page.evaluate(
                        "() => document.getElementById('guess-input')?._faDropdown?.getSelected?.() ?? null"
                    )
                    self.assertIsNotNone(selected_before_timeout)

                    _advance_virtual_clock_seconds(page, 15)
                    expect(page.locator("#fa-pnp-turn-0")).to_have_text("ALEX'S TURN", timeout=5000)
                    expect(guess_input).to_have_value("", timeout=5000)
                    expect(autocomplete_list).to_be_hidden(timeout=5000)
                    selected_after_p2_timeout = page.evaluate(
                        "() => document.getElementById('guess-input')?._faDropdown?.getSelected?.() ?? null"
                    )
                    self.assertIsNone(selected_after_p2_timeout)

                    p1_lives_before_late_tap = page.evaluate(
                        "() => window.FootyPassAndPlay.getState().players[0].lives"
                    )
                    page.locator("#submit-btn").click()
                    page.clock.fast_forward(300)
                    state_after_p2_late_tap = page.evaluate(
                        "() => ({ activeIndex: window.FootyPassAndPlay.getState().activeIndex, "
                        "p1Lives: window.FootyPassAndPlay.getState().players[0].lives })"
                    )
                    self.assertEqual(state_after_p2_late_tap["activeIndex"], 0)
                    self.assertEqual(state_after_p2_late_tap["p1Lives"], p1_lives_before_late_tap)

                    guard.assert_no_errors(
                        context=f"pass_and_play shot clock virtual clock [{rel_url} {vp_label}]"
                    )
                finally:
                    context.close()

    def test_pass_and_play_tiebreaker_badges_en_and_es(self) -> None:
        """Deterministic tie-breaker badges render for fewer hints used and more lives left in EN and ES."""
        locale_cases = (
            (
                "en",
                "games/top_transfers.html?mode=pass-and-play",
                "SAM WINS!",
                "Tie-Breaker: Fewer Hints Used",
                "Tie-Breaker: More Lives Left",
            ),
            (
                "es",
                "es/games/top_transfers.html?mode=pass-and-play",
                "¡GANA SAM!",
                "Desempate: Menos Pistas Usadas",
                "Desempate: Más Vidas Restantes",
            ),
        )

        for (
            locale,
            rel_url,
            expected_winner_title,
            expected_hints_badge,
            expected_lives_badge,
        ) in locale_cases:
            with self.subTest(locale=locale, tiebreaker="hints"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(rel_url), wait_until="domcontentloaded")
                    _assert_setup_visible_and_onboarding_suppressed(page)

                    page.locator("#fa-pnp-p1-input").fill("Alex")
                    page.locator("#fa-pnp-p2-input").fill("Sam")
                    page.locator("#fa-pnp-start-btn").click()
                    expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                    # Alex uses 1 hint while scores and lives remain tied -> Sam wins on fewer hints
                    page.locator("#hint-btn-0").click()
                    expect(page.locator("#fa-pnp-hint-0")).to_have_attribute(
                        "data-pnp-hints-remaining", "0", timeout=5000
                    )
                    _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
                    expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-pnp-result-title")).to_have_text(
                        expected_winner_title, timeout=5000
                    )
                    expect(page.locator("#fa-pnp-tiebreaker-badge")).to_have_text(
                        expected_hints_badge, timeout=5000
                    )

                    guard.assert_no_errors(context=f"pass_and_play hints tiebreaker [{locale}]")
                finally:
                    context.close()

            with self.subTest(locale=locale, tiebreaker="lives"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(rel_url), wait_until="domcontentloaded")
                    _assert_setup_visible_and_onboarding_suppressed(page)

                    page.locator("#fa-pnp-p1-input").fill("Alex")
                    page.locator("#fa-pnp-p2-input").fill("Sam")
                    page.locator('#fa-pnp-timer-group [data-shot-clock="15"]').click()

                    page.clock.install()
                    page.clock.pause_at(page.evaluate("() => Date.now()"))
                    page.locator("#fa-pnp-start-btn").click()
                    expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                    # Expire Alex's shot clock once -> Alex loses 1 life while scores stay 0-0 -> Sam wins on lives
                    _advance_virtual_clock_seconds(page, 15)
                    _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
                    expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-pnp-result-title")).to_have_text(
                        expected_winner_title, timeout=5000
                    )
                    expect(page.locator("#fa-pnp-tiebreaker-badge")).to_have_text(
                        expected_lives_badge, timeout=5000
                    )

                    guard.assert_no_errors(context=f"pass_and_play lives tiebreaker [{locale}]")
                finally:
                    context.close()

    def test_pass_and_play_series_tracking_and_cross_game_switcher(self) -> None:
        """Series badges track wins/draws across rematches and cross-game switching preserves player names."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            # Round 1: end immediately -> Draw (0-0, 1D)
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-result-series")).to_have_text(
                "Series (Round 1): Alex 0 – 0 Sam · 1D", timeout=5000
            )
            expect(page.locator("#fa-pnp-series-badge")).to_have_text(
                "Series 0-0 (1D)", timeout=5000
            )

            # Rematch -> Round 2 starts with Sam active and series badge still showing 0-0 (1D)
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)
            expect(page.locator("#fa-pnp-series-badge")).to_have_text(
                "Series 0-0 (1D)", timeout=5000
            )
            expect(page.locator("#fa-pnp-turn-1")).to_have_text("SAM'S TURN", timeout=5000)

            # Round 2: Sam uses 1 hint -> Alex wins on fewer hints -> Series 1-0 (1D)
            page.locator("#hint-btn-0").click()
            expect(page.locator("#fa-pnp-hint-1")).to_have_attribute(
                "data-pnp-hints-remaining", "0", timeout=5000
            )
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-result-series")).to_have_text(
                "Series (Round 2): Alex 1 – 0 Sam · 1D", timeout=5000
            )
            expect(page.locator("#fa-pnp-series-badge")).to_have_text(
                "Series 1-0 (1D)", timeout=5000
            )

            # Switch game to linem_up via #fa-pnp-game-select + #fa-pnp-switch-game-btn
            page.locator("#fa-pnp-game-select").select_option("linem_up")
            page.locator("#fa-pnp-switch-game-btn").click()
            page.wait_for_url(
                re.compile(r"/games/linem_up\.html\?.*mode=pass-and-play"), timeout=10000
            )

            _assert_setup_visible_and_onboarding_suppressed(page)
            expect(page.locator("#fa-pnp-p1-input")).to_have_value("Alex", timeout=5000)
            expect(page.locator("#fa-pnp-p2-input")).to_have_value("Sam", timeout=5000)

            guard.assert_no_errors(context="pass_and_play series tracking & cross-game switcher")
        finally:
            context.close()

    def test_pass_and_play_dialog_accessibility_and_escape_dismissal(self) -> None:
        """Setup and result modals expose role='dialog', aria-modal='true', and dismiss on Escape."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            setup_modal = page.locator("#fa-pnp-setup-modal")
            expect(setup_modal).to_have_attribute("role", "dialog", timeout=5000)
            expect(setup_modal).to_have_attribute("aria-modal", "true", timeout=5000)

            # Pressing Escape dismisses the setup modal
            page.keyboard.press("Escape")
            expect(setup_modal).to_be_hidden(timeout=5000)

            # Re-open setup modal via trigger button, start match, and open result modal
            page.locator("#pnp-trigger-btn").click()
            expect(setup_modal).to_be_visible(timeout=5000)
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            result_modal = page.locator("#fa-pnp-result-modal")
            expect(result_modal).to_be_visible(timeout=5000)
            expect(result_modal).to_have_attribute("role", "dialog", timeout=5000)
            expect(result_modal).to_have_attribute("aria-modal", "true", timeout=5000)

            # Pressing Escape dismisses the result modal
            page.keyboard.press("Escape")
            expect(result_modal).to_be_hidden(timeout=5000)

            # Focus returns to #fa-pnp-end-btn, which now displays "View Results"
            end_btn = page.locator("#fa-pnp-end-btn")
            expect(end_btn).to_have_text("View Results", timeout=5000)
            expect(end_btn).to_have_attribute("data-pnp-action", "view-results", timeout=5000)
            expect(end_btn).to_be_focused(timeout=5000)
            expect(page.locator("#fa-pnp-series-badge")).to_have_text(
                "Series 0-0 (1D)", timeout=5000
            )

            # Activating #fa-pnp-end-btn via Enter reopens result modal with unchanged series
            page.keyboard.press("Enter")
            expect(result_modal).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-result-series")).to_have_text(
                "Series (Round 1): Alex 0 – 0 Sam · 1D", timeout=5000
            )

            # Starting a rematch reverts #fa-pnp-end-btn back to "End Match"
            page.locator("#fa-pnp-rematch-btn").click()
            expect(result_modal).to_be_hidden(timeout=10000)
            expect(end_btn).to_have_text("End Match", timeout=5000)
            expect(end_btn).to_have_attribute("data-pnp-action", "end-match", timeout=5000)

            guard.assert_no_errors(context="pass_and_play dialog aria-modal & Escape dismissal")
        finally:
            context.close()

    def test_pass_and_play_shot_clock_pauses_on_dialog_and_resumes(self) -> None:
        """Opening a modal dialog emits footy:dialog-change to pause the shot clock, and closing it resumes countdown."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            page.locator('#fa-pnp-timer-group [data-shot-clock="15"]').click()
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")

            page.clock.install()
            page.clock.pause_at(page.evaluate("() => Date.now()"))
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            timer_badge = page.locator("#fa-pnp-timer-badge")
            expect(timer_badge).to_be_visible(timeout=5000)
            expect(timer_badge).to_have_attribute("data-seconds", "15", timeout=5000)
            expect(timer_badge).to_have_attribute("data-paused", "false", timeout=5000)
            expect(timer_badge).not_to_have_class(re.compile(r"\bis-paused\b"), timeout=5000)

            # Advance 3 virtual seconds -> 12s remaining
            _advance_virtual_clock_seconds(page, 3)
            expect(timer_badge).to_have_attribute("data-seconds", "12", timeout=5000)

            # Open How to Play dialog -> shot clock pauses immediately via footy:dialog-change
            page.locator("#how-to-play-btn").click()
            expect(page.locator("#how-to-play-modal")).to_be_visible(timeout=5000)
            expect(timer_badge).to_have_attribute("data-paused", "true", timeout=5000)
            expect(timer_badge).to_have_class(re.compile(r"\bis-paused\b"), timeout=5000)
            expect(timer_badge).to_have_attribute("data-seconds", "12", timeout=5000)

            # Advance 6 virtual seconds while dialog is open -> remaining seconds stay frozen at 12
            _advance_virtual_clock_seconds(page, 6)
            expect(timer_badge).to_have_attribute("data-seconds", "12", timeout=5000)
            expect(timer_badge).to_have_attribute("data-paused", "true", timeout=5000)
            expect(timer_badge).to_have_class(re.compile(r"\bis-paused\b"), timeout=5000)

            # Close dialog -> shot clock resumes from preserved 12s
            page.locator("#close-how-to-play-btn").click()
            expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=5000)
            expect(timer_badge).to_have_attribute("data-paused", "false", timeout=5000)
            expect(timer_badge).not_to_have_class(re.compile(r"\bis-paused\b"), timeout=5000)
            expect(timer_badge).to_have_attribute("data-seconds", "12", timeout=5000)

            # Advance 2 virtual seconds -> countdown resumes cleanly to 10s
            _advance_virtual_clock_seconds(page, 2)
            expect(timer_badge).to_have_attribute("data-seconds", "10", timeout=5000)

            guard.assert_no_errors(context="pass_and_play shot clock dialog pause & resume")
        finally:
            context.close()

    def test_pass_and_play_start_focuses_primary_game_control(self) -> None:
        """Clicking #fa-pnp-start-btn moves focus to #guess-input or the primary game control, never document.body."""
        with self.subTest(mode="top_transfers"):
            context, page, guard = create_isolated_page(
                self.browser,
                viewport={"width": 1280, "height": 800},
            )
            try:
                context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                page.goto(
                    self.url_for("games/top_transfers.html?mode=pass-and-play"),
                    wait_until="domcontentloaded",
                )
                _assert_setup_visible_and_onboarding_suppressed(page)
                page.locator("#fa-pnp-p1-input").fill("Alex")
                page.locator("#fa-pnp-p2-input").fill("Sam")
                page.locator("#fa-pnp-start-btn").click()
                expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                expect(page.locator("#guess-input")).to_be_focused(timeout=5000)
                active_info = page.evaluate(
                    """() => ({
                        isBody: document.activeElement === document.body,
                        id: document.activeElement ? document.activeElement.id : '',
                    })"""
                )
                self.assertFalse(active_info["isBody"])
                self.assertEqual(active_info["id"], "guess-input")

                guard.assert_no_errors(context="pass_and_play start focus [top_transfers]")
            finally:
                context.close()

        with self.subTest(mode="more_or_less"):
            context, page, guard = create_isolated_page(
                self.browser,
                viewport={"width": 1280, "height": 800},
            )
            try:
                context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                page.goto(
                    self.url_for("games/more_or_less.html?mode=pass-and-play"),
                    wait_until="domcontentloaded",
                )
                _assert_setup_visible_and_onboarding_suppressed(page)
                page.locator("#fa-pnp-p1-input").fill("Alex")
                page.locator("#fa-pnp-p2-input").fill("Sam")
                page.locator("#fa-pnp-start-btn").click()
                expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                page.wait_for_function(
                    "() => document.activeElement && document.activeElement !== document.body",
                    timeout=5000,
                )
                active_info = page.evaluate(
                    """() => {
                        const el = document.activeElement;
                        const hud = document.getElementById('fa-pnp-hud');
                        const main = document.getElementById('arena-section') || document.querySelector('main');
                        return {
                            exists: Boolean(el),
                            isBody: el === document.body || el === document.documentElement,
                            tag: el ? el.tagName : '',
                            insideHud: Boolean(el && hud && hud.contains(el)),
                            insideMain: Boolean(el && main && main.contains(el)),
                            disabled: Boolean(el && el.disabled),
                        };
                    }"""
                )
                self.assertTrue(active_info["exists"])
                self.assertFalse(active_info["isBody"], f"Focus fell back to body: {active_info}")
                self.assertFalse(active_info["disabled"])
                self.assertFalse(active_info["insideHud"])
                self.assertTrue(active_info["insideMain"])
                self.assertIn(active_info["tag"], ("BUTTON", "INPUT"))

                guard.assert_no_errors(context="pass_and_play start focus [more_or_less]")
            finally:
                context.close()

    def test_pass_and_play_offline_rematch_recovery_falls_back_to_cache(self) -> None:
        """HTTP 500 on a rematch chunk shows the pack error toast, loads a cached fallback puzzle, and re-enables #fa-pnp-rematch-btn."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
            allowed_http_errors=[(500, "/league-packs/champions-league/top_transfers/c1.json")],
            allowed_console_errors=[re.compile(r"500|Failed to load resource", re.IGNORECASE)],
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)

            intercepted_c1: list[str] = []

            def _fail_c1(route: Route) -> None:
                intercepted_c1.append(route.request.url)
                route.fulfill(
                    status=500,
                    content_type="application/json",
                    body='{"error":"simulated offline chunk failure"}',
                )

            page.route("**/league-packs/champions-league/top_transfers/c1.json*", _fail_c1)

            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-pack-select").select_option("champions-league")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-hud")).to_contain_text("Champions League", timeout=5000)

            # Advance through cached chunk c0 (indices 0..9) until packIndex reaches 9
            for _ in range(9):
                _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
                expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
                page.locator("#fa-pnp-rematch-btn").click()
                expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)

            state_before_fail = page.evaluate(
                "() => ({ packIndex: window.FootyPassAndPlay.getState().packIndex, roundNumber: window.FootyPassAndPlay.getState().roundNumber })"
            )
            self.assertEqual(state_before_fail["packIndex"], 9)
            self.assertEqual(state_before_fail["roundNumber"], 10)
            self.assertEqual(len(intercepted_c1), 0)

            # End round 10 and capture #fa-pnp-rematch-btn reference before triggering c1.json HTTP 500
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            orig_rematch_label = page.evaluate(
                """() => {
                    const btn = document.getElementById('fa-pnp-rematch-btn');
                    window.__faSavedRematchBtn = btn;
                    return btn ? btn.textContent : '';
                }"""
            )
            self.assertTrue(orig_rematch_label)

            # Clicking rematch requests c1.json (index 10) -> HTTP 500 -> error toast + cached c0 fallback
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)
            self.assertGreaterEqual(
                len(intercepted_c1),
                1,
                "Expected rematch at packIndex 9 to request c1.json and hit the HTTP 500 route",
            )

            # Error toast must be displayed
            expect(page.locator("#fa-toast-container")).to_contain_text(
                "Could not load League Pack. Using current puzzle.", timeout=5000
            )

            # Match must have recovered onto round 11 using a cached c0.json puzzle (packIndex in 0..8)
            state_after_fail = page.evaluate(
                """() => {
                    const st = window.FootyPassAndPlay.getState();
                    const btn = window.__faSavedRematchBtn;
                    return {
                        roundNumber: st.roundNumber,
                        packSlug: st.packSlug,
                        packIndex: st.packIndex,
                        btnDisabled: btn ? btn.disabled : null,
                        btnText: btn ? btn.textContent : '',
                    };
                }"""
            )
            self.assertEqual(state_after_fail["roundNumber"], 11)
            self.assertEqual(state_after_fail["packSlug"], "champions-league")
            self.assertIn(state_after_fail["packIndex"], range(0, 9))
            self.assertFalse(state_after_fail["btnDisabled"])
            self.assertEqual(state_after_fail["btnText"], orig_rematch_label)
            expect(page.locator("#fa-pnp-hud")).to_contain_text("Champions League", timeout=5000)

            guard.assert_no_errors(context="pass_and_play offline rematch recovery")
        finally:
            context.close()

    def test_pass_and_play_league_pack_cache_deduplicates_fetches(self) -> None:
        """window.__faLeaguePackCache deduplicates manifest and chunk fetches across League Mode and Pass & Play."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)

            manifest_requests: list[str] = []
            chunk0_requests: list[str] = []

            def _record_request(req) -> None:
                url = req.url
                if "/league-packs/champions-league/top_transfers/index.json" in url:
                    manifest_requests.append(url)
                elif "/league-packs/champions-league/top_transfers/c0.json" in url:
                    chunk0_requests.append(url)

            page.on("request", _record_request)

            # 1. Load League Mode directly -> populates window.__faLeaguePackCache
            page.goto(
                self.url_for("games/top_transfers.html?league=champions-league"),
                wait_until="networkidle",
            )
            page.wait_for_function(
                """() => {
                    const entry = window.__faLeaguePackCache?.['champions-league:top_transfers'];
                    return Boolean(entry && entry.manifest && entry.chunks && entry.chunks[0]);
                }""",
                timeout=10000,
            )
            self.assertEqual(
                len(manifest_requests),
                1,
                f"Expected 1 manifest fetch from League Mode, got {manifest_requests}",
            )
            self.assertEqual(
                len(chunk0_requests),
                1,
                f"Expected 1 c0.json fetch from League Mode, got {chunk0_requests}",
            )

            # First-visit onboarding uses the non-blocking inline strip, keeping #how-to-play-modal hidden
            expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=5000)

            # 2. Launch Pass & Play in the same session, start match, and rematch -> zero additional fetches
            page.locator("#pnp-trigger-btn").click()
            expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-pack-select")).to_have_value(
                "champions-league", timeout=5000
            )
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-hud")).to_contain_text("Champions League", timeout=5000)

            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)
            expect(page.locator("#fa-pnp-hud")).to_contain_text("Champions League", timeout=5000)

            # 3. Direct Pass & Play loader call for another puzzle in chunk 0 also reuses cache
            loaded_idx = page.evaluate(
                """async () => {
                    const res = await window.FootyPassAndPlay.loadLeaguePackPuzzle(
                        'champions-league',
                        'top_transfers',
                        3
                    );
                    return res?.meta?.packIndex;
                }"""
            )
            self.assertEqual(loaded_idx, 3)

            self.assertEqual(
                len(manifest_requests),
                1,
                f"Expected window.__faLeaguePackCache to deduplicate manifest fetches, got {manifest_requests}",
            )
            self.assertEqual(
                len(chunk0_requests),
                1,
                f"Expected window.__faLeaguePackCache to deduplicate c0.json fetches, got {chunk0_requests}",
            )

            guard.assert_no_errors(context="pass_and_play shared league pack cache deduplication")
        finally:
            context.close()

    def test_pass_and_play_isolates_and_restores_solo_var_state(self) -> None:
        """Pass & Play resets solo VAR state during a match and restores the exact solo snapshot on exit."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/top_transfers.html"),
                wait_until="domcontentloaded",
            )
            page.wait_for_function(
                "() => Boolean(window.FootyUI && typeof window.FootyUI.getVarState === 'function' && typeof window.FootyUI.resetVarState === 'function')",
                timeout=10000,
            )

            # Seed solo VAR state before entering Pass & Play
            page.evaluate(
                """() => {
                    window.FootyUI.resetVarState({
                        checkedPlayers: ['lionel messi', 'cristiano ronaldo'],
                        tokens: 2,
                        successfulUses: 1,
                        maxSuccess: 3,
                    });
                }"""
            )

            # First-visit onboarding uses the non-blocking inline strip, keeping #how-to-play-modal hidden
            expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=5000)

            # Start Pass & Play match -> solo VAR state must be captured and reset to clean match defaults
            page.locator("#pnp-trigger-btn").click()
            expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=5000)
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            var_during_match = page.evaluate(
                """() => {
                    const vs = window.FootyUI.getVarState();
                    return {
                        checkedPlayers: Array.from(vs.checkedPlayers || []),
                        tokens: vs.tokens,
                        successfulUses: vs.successfulUses,
                        maxSuccess: vs.maxSuccess,
                    };
                }"""
            )
            self.assertEqual(var_during_match["checkedPlayers"], [])
            self.assertEqual(var_during_match["tokens"], 1)
            self.assertEqual(var_during_match["successfulUses"], 0)
            self.assertEqual(var_during_match["maxSuccess"], 3)

            # Mutate VAR state mid-match and rematch -> resetVarStateForMatch clears it again
            page.evaluate(
                """() => {
                    const vs = window.FootyUI.getVarState();
                    vs.checkedPlayers.add('kylian mbappe');
                    vs.tokens = 0;
                    vs.successfulUses = 2;
                }"""
            )
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)

            var_after_rematch = page.evaluate(
                """() => {
                    const vs = window.FootyUI.getVarState();
                    return {
                        checkedPlayers: Array.from(vs.checkedPlayers || []),
                        tokens: vs.tokens,
                        successfulUses: vs.successfulUses,
                        maxSuccess: vs.maxSuccess,
                    };
                }"""
            )
            self.assertEqual(var_after_rematch["checkedPlayers"], [])
            self.assertEqual(var_after_rematch["tokens"], 1)
            self.assertEqual(var_after_rematch["successfulUses"], 0)
            self.assertEqual(var_after_rematch["maxSuccess"], 3)

            # Exit Pass & Play -> restoreSoloVarState restores the original solo snapshot
            _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
            expect(page.locator("#fa-pnp-hud")).to_be_hidden(timeout=5000)

            var_after_exit = page.evaluate(
                """() => {
                    const vs = window.FootyUI.getVarState();
                    return {
                        checkedPlayers: Array.from(vs.checkedPlayers || []),
                        tokens: vs.tokens,
                        successfulUses: vs.successfulUses,
                        maxSuccess: vs.maxSuccess,
                    };
                }"""
            )
            self.assertEqual(
                var_after_exit["checkedPlayers"],
                ["lionel messi", "cristiano ronaldo"],
            )
            self.assertEqual(var_after_exit["tokens"], 2)
            self.assertEqual(var_after_exit["successfulUses"], 1)
            self.assertEqual(var_after_exit["maxSuccess"], 3)

            guard.assert_no_errors(context="pass_and_play VAR state isolation & restoration")
        finally:
            context.close()

    def test_pass_and_play_narrow_viewport_wrap_and_spanish_view_results(self) -> None:
        """At <=430px viewport, HUD stays compact (<=120px) with two-line side-by-side tiles and zero overflow, and ES dismissal sets 'Ver Resultados'."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 390, "height": 844},
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("es/games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            page.locator('#fa-pnp-timer-group [data-shot-clock="15"]').click()
            page.locator("#fa-pnp-p1-input").fill("Alejandro")
            page.locator("#fa-pnp-p2-input").fill("Santiago")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            layout = page.evaluate(
                """() => {
                    const hudRect = document.getElementById('fa-pnp-hud')?.getBoundingClientRect();
                    const tiles = [0, 1].map((idx) => {
                        const tile = document.getElementById(`fa-pnp-tile-${idx}`);
                        const top = tile?.querySelector('.fa-pnp-tile-top');
                        const bottom = tile?.querySelector('.fa-pnp-tile-bottom');
                        const name = document.getElementById(`fa-pnp-name-${idx}`);
                        const score = document.getElementById(`fa-pnp-score-${idx}`);
                        const tileRect = tile?.getBoundingClientRect();
                        const topRect = top?.getBoundingClientRect();
                        const bottomRect = bottom?.getBoundingClientRect();
                        const nameRect = name?.getBoundingClientRect();
                        const scoreRect = score?.getBoundingClientRect();
                        return {
                            flexWrap: top ? window.getComputedStyle(top).flexWrap : '',
                            tileRight: tileRect ? tileRect.right : 0,
                            topBottom: topRect ? topRect.bottom : 0,
                            bottomTop: bottomRect ? bottomRect.top : 0,
                            bottomRight: bottomRect ? bottomRect.right : 0,
                            nameRight: nameRect ? nameRect.right : 0,
                            scoreRight: scoreRect ? scoreRect.right : 0,
                        };
                    });
                    return {
                        hudHeight: hudRect ? hudRect.height : 0,
                        scrollWidth: document.documentElement.scrollWidth,
                        innerWidth: window.innerWidth,
                        tiles,
                    };
                }"""
            )
            self.assertLessEqual(
                layout["scrollWidth"],
                layout["innerWidth"],
                f"Unexpected horizontal overflow at 390px viewport: {layout}",
            )
            self.assertLessEqual(
                layout["hudHeight"],
                120,
                f"HUD must stay compact (<=120px) at 390x844 viewport: {layout}",
            )
            for idx, tile_metrics in enumerate(layout["tiles"]):
                self.assertEqual(
                    tile_metrics["flexWrap"],
                    "nowrap",
                    f"Tile {idx} .fa-pnp-tile-top must stay single-line at 390px: {tile_metrics}",
                )
                self.assertGreaterEqual(
                    tile_metrics["bottomTop"],
                    tile_metrics["topBottom"] - 1,
                    f"Tile {idx} .fa-pnp-tile-bottom must sit cleanly below .fa-pnp-tile-top: {tile_metrics}",
                )
                self.assertLessEqual(
                    tile_metrics["nameRight"],
                    tile_metrics["tileRight"] + 1,
                    f"Tile {idx} name overflows tile bounds: {tile_metrics}",
                )
                self.assertLessEqual(
                    tile_metrics["scoreRight"],
                    tile_metrics["tileRight"] + 1,
                    f"Tile {idx} score overflows tile bounds: {tile_metrics}",
                )
                self.assertLessEqual(
                    tile_metrics["bottomRight"],
                    tile_metrics["tileRight"] + 1,
                    f"Tile {idx} bottom row overflows tile bounds: {tile_metrics}",
                )

            # End match and dismiss result modal in Spanish -> #fa-pnp-end-btn becomes 'Ver Resultados'
            end_btn = page.locator("#fa-pnp-end-btn")
            expect(end_btn).to_have_text("Terminar", timeout=5000)
            expect(end_btn).to_have_attribute("data-pnp-action", "end-match", timeout=5000)

            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            result_modal = page.locator("#fa-pnp-result-modal")
            expect(result_modal).to_be_visible(timeout=5000)

            page.keyboard.press("Escape")
            expect(result_modal).to_be_hidden(timeout=5000)
            expect(end_btn).to_have_text("Ver Resultados", timeout=5000)
            expect(end_btn).to_have_attribute("data-pnp-action", "view-results", timeout=5000)
            expect(end_btn).to_have_class(re.compile(r"\bis-view-results\b"), timeout=5000)
            expect(end_btn).to_be_focused(timeout=5000)

            guard.assert_no_errors(
                context="pass_and_play narrow viewport wrap & Spanish Ver Resultados"
            )
        finally:
            context.close()

    def test_pass_and_play_rematch_current_puzzle_and_end_state_guards(self) -> None:
        """Rematching back to Current Puzzle clears packSlug, and 2P end-states lock boards & hide solo UI."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)

            # 1. Switch from Champions League pack back to Current Puzzle ("") in rematch modal
            page.goto(
                self.url_for("games/linem_up.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-pack-select").select_option("champions-league")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            self.assertEqual(
                page.evaluate("() => window.FootyPassAndPlay.getState().packSlug"),
                "champions-league",
            )

            # End match manually -> board locks, guess panel & give-up hidden, solo banner stays hidden
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-guess-panel")).to_be_hidden(timeout=5000)
            expect(page.locator("#give-up-btn")).to_be_hidden(timeout=5000)
            expect(page.locator("#game-over-banner")).to_be_hidden(timeout=5000)

            # Select Current Puzzle ("") in rematch modal and click Rematch
            page.locator("#fa-pnp-result-pack-select").select_option("")
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=5000)
            self.assertEqual(
                page.evaluate("() => window.FootyPassAndPlay.getState().packSlug"),
                "",
                "Selecting Current Puzzle on rematch must reset packSlug to empty string",
            )
            expect(page.locator("#fa-guess-panel")).to_be_visible(timeout=5000)

            # 2. Transfer Destination: supportsHints=false omits hint pills, and manual end hides #fa-guess-panel
            page.goto(
                self.url_for("games/transfer_destination.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-hud .fa-pnp-hint-pill")).to_have_count(0, timeout=5000)
            expect(page.locator("#fa-pnp-hud [data-pnp-hints-remaining]")).to_have_count(
                0, timeout=5000
            )
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-guess-panel")).to_be_hidden(timeout=5000)

            # 3. Teammates: manual end renders #inline-summary-card breakdown and hides solo action buttons
            page.goto(
                self.url_for("games/teammates.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            expect(page.locator("#inline-summary-card")).to_be_visible(timeout=5000)
            expect(page.locator("#inline-breakdown-list")).to_be_visible(timeout=5000)
            expect(page.locator("#inline-share-btn")).to_be_hidden(timeout=5000)
            expect(page.locator("#inline-modal-btn")).to_be_hidden(timeout=5000)

            # 4. More or Less: manual end renders #inline-summary-card breakdown and hides solo action buttons
            page.goto(
                self.url_for("games/more_or_less.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            expect(page.locator("#inline-summary-card")).to_be_visible(timeout=5000)
            expect(page.locator("#inline-breakdown-list")).to_be_visible(timeout=5000)
            expect(page.locator("#inline-share-btn")).to_be_hidden(timeout=5000)
            expect(page.locator("#inline-modal-btn")).to_be_hidden(timeout=5000)

            # 5. Passport FC: rematch removes .hidden from #give-up-btn and exit-to-solo shows it
            page.goto(
                self.url_for("games/passport_fc.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            expect(page.locator("#give-up-btn")).to_have_class(
                re.compile(r"\bhidden\b"), timeout=5000
            )
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=5000)
            expect(page.locator("#give-up-btn")).not_to_have_class(
                re.compile(r"\bhidden\b"), timeout=5000
            )
            _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
            expect(page.locator("#give-up-btn")).to_be_visible(timeout=5000)

            guard.assert_no_errors(
                context="pass_and_play rematch current puzzle & end-state guards"
            )
        finally:
            context.close()

    def test_pass_and_play_hud_anchor_and_solo_controls_layout(self) -> None:
        """HUD mounts above configured anchors on More or Less and Teammates and hides solo buttons."""
        cases = (
            ("games/more_or_less.html?mode=pass-and-play", 390, 844, "#arena-section", True),
            ("es/games/more_or_less.html?mode=pass-and-play", 390, 844, "#arena-section", True),
            ("games/more_or_less.html?mode=pass-and-play", 1280, 800, "#arena-section", True),
            ("es/games/more_or_less.html?mode=pass-and-play", 1280, 800, "#arena-section", True),
            ("games/teammates.html?mode=pass-and-play", 390, 844, "#active-round-card", False),
            ("es/games/teammates.html?mode=pass-and-play", 390, 844, "#active-round-card", False),
        )

        puzzle_html = (
            Path(__file__).resolve().parent.parent / "games" / "more_or_less.html"
        ).read_text(encoding="utf-8")
        puzzle_date_match = re.search(r'PUZZLE_DATE\s*=\s*"(\d{4}-\d{2}-\d{2})"', puzzle_html)
        embedded_clock_iso = (
            f"{puzzle_date_match.group(1)}T12:00:00Z" if puzzle_date_match else None
        )

        for route, width, height, anchor_sel, is_more_or_less in cases:
            context, page, guard = create_isolated_page(
                self.browser,
                viewport={"width": width, "height": height},
            )
            try:
                if embedded_clock_iso:
                    context.clock.install(time=embedded_clock_iso)
                context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                page.goto(self.url_for(route), wait_until="domcontentloaded")
                _assert_setup_visible_and_onboarding_suppressed(page)

                page.locator("#fa-pnp-start-btn").click()
                expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                # Dismiss the UTC midnight rollover banner if committed HTML has yesterday's PUZZLE_DATE
                rollover_dismiss = page.locator("#fa-rollover-dismiss-btn")
                if rollover_dismiss.is_visible():
                    rollover_dismiss.click()
                    expect(page.locator("#fa-daily-rollover-banner")).to_be_hidden(timeout=5000)

                # Solo Give Up and Pass & Play trigger buttons stay hidden during active match
                expect(page.locator("#give-up-btn")).to_be_hidden(timeout=5000)
                expect(page.locator("#pnp-trigger-btn")).to_be_hidden(timeout=5000)

                # Guess panel stays visible
                expect(page.locator("#fa-guess-panel")).to_be_visible(timeout=5000)

                # Dismiss the UTC rollover banner if the committed HTML's PUZZLE_DATE
                # is behind UTC today so it doesn't shift the mobile above-the-fold check.
                rollover_dismiss = page.locator("#fa-rollover-dismiss-btn")
                if rollover_dismiss.count() > 0 and rollover_dismiss.is_visible():
                    rollover_dismiss.click()
                    expect(page.locator("#fa-daily-rollover-banner")).to_have_count(0, timeout=5000)

                metrics = page.evaluate(
                    """(anchorSel) => {
                        const hud = document.getElementById('fa-pnp-hud');
                        const anchor = document.querySelector(anchorSel);
                        const main = document.querySelector('main');
                        const guessPanel = document.getElementById('fa-guess-panel');
                        const hudRect = hud ? hud.getBoundingClientRect() : null;
                        const anchorRect = anchor ? anchor.getBoundingClientRect() : null;
                        const guessRect = guessPanel ? guessPanel.getBoundingClientRect() : null;
                        const mainChildren = main ? Array.from(main.children) : [];
                        return {
                            hudParentTag: hud?.parentElement?.tagName || '',
                            hudIndex: mainChildren.indexOf(hud),
                            anchorIndex: mainChildren.indexOf(anchor),
                            hudBottom: hudRect ? hudRect.bottom : -1,
                            anchorTop: anchorRect ? anchorRect.top : -1,
                            guessTop: guessRect ? guessRect.top : -1,
                            guessBottom: guessRect ? guessRect.bottom : -1,
                            guessWidth: guessRect ? guessRect.width : 0,
                            guessHeight: guessRect ? guessRect.height : 0,
                            scrollWidth: document.documentElement.scrollWidth,
                            clientWidth: document.documentElement.clientWidth,
                            viewportHeight: window.innerHeight,
                        };
                    }""",
                    anchor_sel,
                )

                self.assertEqual(
                    metrics["hudParentTag"],
                    "MAIN",
                    f"{route} ({width}x{height}): #fa-pnp-hud must be a direct child of <main>",
                )
                self.assertGreaterEqual(metrics["hudIndex"], 0)
                self.assertEqual(
                    metrics["hudIndex"] + 1,
                    metrics["anchorIndex"],
                    f"{route} ({width}x{height}): #fa-pnp-hud must sit directly before {anchor_sel}",
                )
                self.assertLessEqual(
                    metrics["hudBottom"],
                    metrics["anchorTop"] + 1,
                    f"{route} ({width}x{height}): #fa-pnp-hud must render above {anchor_sel}",
                )
                self.assertLessEqual(
                    metrics["scrollWidth"],
                    metrics["clientWidth"],
                    f"{route} ({width}x{height}): horizontal overflow detected",
                )
                self.assertGreater(metrics["guessWidth"], 0)
                self.assertGreater(metrics["guessHeight"], 0)
                if width <= 430 and is_more_or_less:
                    self.assertLessEqual(
                        metrics["guessBottom"],
                        metrics["viewportHeight"] + 1,
                        f"{route} ({width}x{height}): #fa-guess-panel must stay within mobile viewport",
                    )
                elif width <= 430:
                    self.assertGreaterEqual(metrics["guessTop"], 0)
                    self.assertLess(
                        metrics["guessTop"],
                        metrics["viewportHeight"],
                        f"{route} ({width}x{height}): #fa-guess-panel must be visible within mobile viewport",
                    )

                if is_more_or_less:
                    expect(page.locator("#status-hud")).to_be_visible(timeout=5000)
                    mol_metrics = page.evaluate(
                        """() => {
                            const card = document.getElementById('challenger-card');
                            const name = document.getElementById('challenger-name');
                            const flag = document.getElementById('challenger-flag');
                            const cardRect = card?.getBoundingClientRect();
                            const nameRect = name?.getBoundingClientRect();
                            const flagRect = flag?.getBoundingClientRect();
                            return {
                                nameWidth: nameRect ? nameRect.width : 0,
                                flagLeft: flagRect ? flagRect.left : 0,
                                flagRight: flagRect ? flagRect.right : 0,
                                cardLeft: cardRect ? cardRect.left : 0,
                                cardRight: cardRect ? cardRect.right : 0,
                            };
                        }"""
                    )
                    self.assertGreater(
                        mol_metrics["nameWidth"],
                        0,
                        f"{route} ({width}x{height}): #challenger-name must retain non-zero width",
                    )
                    self.assertGreaterEqual(
                        mol_metrics["flagLeft"],
                        mol_metrics["cardLeft"] - 1,
                        f"{route} ({width}x{height}): #challenger-flag overflows left of #challenger-card",
                    )
                    self.assertLessEqual(
                        mol_metrics["flagRight"],
                        mol_metrics["cardRight"] + 1,
                        f"{route} ({width}x{height}): #challenger-flag overflows right of #challenger-card",
                    )
                else:
                    expect(page.locator("#hint-btn")).to_be_visible(timeout=5000)
                    expect(page.locator("#hint-nat-btn")).to_be_visible(timeout=5000)

                # Exit to Solo restores #give-up-btn and #pnp-trigger-btn and removes #fa-pnp-hud
                _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
                expect(page.locator("#fa-pnp-hud")).to_be_hidden(timeout=5000)
                if width < 640:
                    restored_styles = page.evaluate(
                        """() => ({
                            giveUp: document.getElementById('give-up-btn')?.style.display ?? null,
                            pnp: document.getElementById('pnp-trigger-btn')?.style.display ?? null,
                        })"""
                    )
                    self.assertEqual(
                        restored_styles,
                        {"giveUp": "", "pnp": ""},
                        f"{route} ({width}x{height}): exiting Pass & Play must clear inline display:none on solo buttons",
                    )
                    page.locator("#fa-header-more-btn").click()
                    expect(
                        page.locator('#fa-header-overflow-menu [data-source-id="give-up-btn"]')
                    ).to_be_visible(timeout=5000)
                    expect(
                        page.locator('#fa-header-overflow-menu [data-source-id="pnp-trigger-btn"]')
                    ).to_be_visible(timeout=5000)
                else:
                    expect(page.locator("#give-up-btn")).to_be_visible(timeout=5000)
                    expect(page.locator("#pnp-trigger-btn")).to_be_visible(timeout=5000)

                guard.assert_no_errors(
                    context=f"pass_and_play HUD anchor layout ({route} {width}x{height})"
                )
            finally:
                context.close()

    def test_pass_and_play_club_connect_and_played_with_turns_to_win_en_and_es(self) -> None:
        """Pass & Play club_connect and played_with execute wrong and correct turns through a win in EN/ES/PT, showing the revealed mystery player without mutating solo localStorage."""
        cases = (
            (
                "en",
                "games/club_connect.html?mode=pass-and-play",
                "club_connect",
                "ALEX'S TURN",
                "SAM'S TURN",
                "SAM WINS!",
            ),
            (
                "es",
                "es/games/club_connect.html?mode=pass-and-play",
                "club_connect",
                "TURNO DE ALEX",
                "TURNO DE SAM",
                "¡GANA SAM!",
            ),
            (
                "en",
                "games/played_with.html?mode=pass-and-play",
                "played_with",
                "ALEX'S TURN",
                "SAM'S TURN",
                "SAM WINS!",
            ),
            (
                "es",
                "es/games/played_with.html?mode=pass-and-play",
                "played_with",
                "TURNO DE ALEX",
                "TURNO DE SAM",
                "¡GANA SAM!",
            ),
            (
                "pt",
                "pt/games/played_with.html?mode=pass-and-play",
                "played_with",
                "VEZ DE ALEX",
                "VEZ DE SAM",
                "SAM VENCEU!",
            ),
        )
        expected_win_reveal_labels = {
            "en": "THE MYSTERY PLAYER",
            "es": "EL JUGADOR MISTERIOSO",
            "pt": "O JOGADOR MISTERIOSO",
        }

        for locale, rel_url, mode, p1_turn, p2_turn, expected_win_title in cases:
            with self.subTest(locale=locale, mode=mode):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(rel_url), wait_until="domcontentloaded")
                    _assert_setup_visible_and_onboarding_suppressed(page)

                    ls_before = page.evaluate(
                        "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
                    )

                    page.locator("#fa-pnp-p1-input").fill("Alex")
                    page.locator("#fa-pnp-p2-input").fill("Sam")
                    page.locator("#fa-pnp-start-btn").click()
                    expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-pnp-turn-0")).to_have_text(p1_turn, timeout=5000)

                    initial_p1_lives = page.evaluate(
                        "() => window.FootyPassAndPlay.getState().players[0].lives"
                    )

                    # Resolve the exact correct answer and a guaranteed wrong catalog answer
                    answers = page.evaluate(
                        """(modeId) => {
                            if (modeId === 'club_connect') {
                                const correct = (typeof DAILY_CLUBCONNECT_GAME !== 'undefined' && DAILY_CLUBCONNECT_GAME.club) || '';
                                const wrongCandidates = ['Arsenal', 'Ajax', 'Benfica', 'Porto', 'Celtic', 'Sevilla'];
                                const wrong = wrongCandidates.find(
                                    (c) => c.toLowerCase() !== String(correct).trim().toLowerCase()
                                );
                                return { correct, wrong };
                            }
                            const correct = (typeof DAILY_PLAYEDWITH_GAME !== 'undefined' && DAILY_PLAYEDWITH_GAME.mystery_player) || '';
                            const wrongCandidates = ['Lionel Messi', 'Cristiano Ronaldo', 'Luka Modric', 'Manuel Neuer', 'Gianluigi Buffon'];
                            const wrong = wrongCandidates.find(
                                (p) => p.toLowerCase() !== String(correct).trim().toLowerCase()
                            );
                            return { correct, wrong };
                        }""",
                        mode,
                    )
                    self.assertTrue(answers["correct"], f"[{locale}/{mode}] Missing live answer")
                    self.assertTrue(answers["wrong"], f"[{locale}/{mode}] Missing wrong candidate")

                    def _submit_pnp_guess(text: str) -> None:
                        guess_input = page.locator("#guess-input")
                        expect(guess_input).to_be_visible(timeout=5000)
                        guess_input.fill(text)
                        page.locator("#submit-btn").click()

                    # Turn 1 (Alex): wrong guess deducts 1 life, keeps score 0, passes turn to Sam
                    _submit_pnp_guess(answers["wrong"])
                    expect(page.locator("#fa-pnp-turn-1")).to_have_text(p2_turn, timeout=5000)
                    expect(page.locator("#fa-pnp-score-0")).to_have_text("0", timeout=5000)
                    p1_lives_after_wrong = page.evaluate(
                        "() => window.FootyPassAndPlay.getState().players[0].lives"
                    )
                    self.assertEqual(p1_lives_after_wrong, initial_p1_lives - 1)

                    # Turn 2 (Sam): correct guess scores points and finishes match with Sam winning
                    _submit_pnp_guess(answers["correct"])
                    expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-pnp-result-title")).to_have_text(
                        expected_win_title, timeout=5000
                    )
                    p2_score = int(page.locator("#fa-pnp-score-1").inner_text().strip())
                    self.assertGreater(
                        p2_score,
                        0,
                        f"[{locale}/{mode}] Expected Sam score > 0 after winning guess, got {p2_score}",
                    )
                    expect(page.locator("#fa-pnp-score-0")).to_have_text("0", timeout=5000)

                    if mode == "played_with":
                        result_answer = page.locator("#fa-pnp-result-modal .fa-pnp-result-answer")
                        expect(result_answer).to_be_visible(timeout=5000)
                        expect(result_answer.locator(".fa-pnp-result-answer-label")).to_have_text(
                            expected_win_reveal_labels[locale], timeout=5000
                        )
                        expect(result_answer.locator(".fa-pnp-result-answer-value")).to_have_text(
                            answers["correct"], timeout=5000
                        )

                    # Dismiss modal, exit to solo, and verify solo localStorage remained completely untouched
                    page.keyboard.press("Escape")
                    expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=5000)
                    _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
                    expect(page.locator("#fa-pnp-hud")).to_be_hidden(timeout=5000)

                    ls_after = page.evaluate(
                        "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
                    )
                    self.assertEqual(
                        ls_after,
                        ls_before,
                        f"[{locale}/{mode}] Pass & Play guess turns mutated solo localStorage",
                    )

                    guard.assert_no_errors(
                        context=f"pass_and_play {mode} guess turns to win [{locale}]"
                    )
                finally:
                    context.close()

    def test_var_provisional_loss_persists_across_reload_and_suppressed_in_pass_and_play(
        self,
    ) -> None:
        """Provisional VAR loss flushes on pagehide across real page.reload(), and Pass & Play suppresses VAR triggers."""
        # Part 1: Solo game provisional VAR loss flushes via pagehide on real page.reload()
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        try:
            context.add_init_script(
                COOKIE_CONSENT_INIT_SCRIPT
                + "\nlocalStorage.setItem('footy_v2_club_connect_htp_seen', '1');"
            )
            page.goto(self.url_for("games/club_connect.html"), wait_until="networkidle")

            puzzle_info = page.evaluate(
                """() => {
                    const meta = window.FootyUI?.getActiveGameMetadata?.() || {};
                    const data = typeof DAILY_CLUBCONNECT_GAME !== 'undefined' ? DAILY_CLUBCONNECT_GAME : {};
                    const excluded = new Set(
                        [data.club, ...(Array.isArray(data.accepted_clubs) ? data.accepted_clubs : [])]
                            .filter(Boolean)
                            .map((c) => String(c).trim().toLowerCase())
                    );
                    const candidates = [
                        'Arsenal',
                        'Ajax',
                        'Benfica',
                        'Porto',
                        'Celtic',
                        'Sevilla',
                        'Valencia',
                        'Napoli',
                    ];
                    const wrongClubs = candidates.filter((c) => !excluded.has(c.toLowerCase()));
                    return {
                        puzzleNum: meta.puzzleNum || 1,
                        wrongClubs: wrongClubs.slice(0, 3),
                    };
                }"""
            )
            puzzle_key = str(puzzle_info["puzzleNum"])
            wrong_clubs = puzzle_info["wrongClubs"]
            self.assertEqual(len(wrong_clubs), 3, f"Expected 3 wrong clubs, got {wrong_clubs!r}")

            def _submit_solo_guess(club: str) -> None:
                guess_input = page.locator("#guess-input")
                expect(guess_input).to_be_visible(timeout=5000)
                guess_input.fill(club)
                page.locator("#submit-btn").click()

            # Exhaust first 2 lives -> 1 life remains
            _submit_solo_guess(wrong_clubs[0])
            expect(page.locator("#lives-counter")).to_have_text("2", timeout=5000)
            _submit_solo_guess(wrong_clubs[1])
            expect(page.locator("#lives-counter")).to_have_text("1", timeout=5000)

            # Final-life wrong guess triggers provisional VAR deferral without ending the match yet
            _submit_solo_guess(wrong_clubs[2])
            expect(page.locator("#fa-feedback-var-btn")).to_be_visible(timeout=5000)
            expect(page.locator('.fa-feedback-backdrop[data-var-defer="true"]')).to_be_visible(
                timeout=5000
            )
            expect(page.locator("#result-modal")).to_be_hidden(timeout=5000)

            pre_reload_storage = page.evaluate(
                """({ pNum, pKey }) => {
                    const rawMain = localStorage.getItem('footy_v2_club_connect');
                    const parsedMain = rawMain ? JSON.parse(rawMain) : {};
                    const rawIp = localStorage.getItem('footy_v2_club_connect_inprogress');
                    const parsedIp = rawIp ? JSON.parse(rawIp) : null;
                    const storage = new window.FootyUI.FootyStorage('club_connect');
                    return {
                        pendingLossRaw: Boolean(parsedIp?.state?.pendingLoss),
                        pendingLossApi: Boolean(storage.hasPendingLoss(pNum, false)),
                        hasHistoryResult: Boolean(parsedMain.history?.[pKey]),
                    };
                }""",
                {"pNum": puzzle_info["puzzleNum"], "pKey": puzzle_key},
            )
            self.assertTrue(
                pre_reload_storage["pendingLossRaw"],
                f"Expected raw localStorage pendingLoss=true before reload, got {pre_reload_storage!r}",
            )
            self.assertTrue(
                pre_reload_storage["pendingLossApi"],
                f"Expected FootyStorage.hasPendingLoss()=true before reload, got {pre_reload_storage!r}",
            )
            self.assertFalse(
                pre_reload_storage["hasHistoryResult"],
                f"Expected loss not yet finalized before reload, got {pre_reload_storage!r}",
            )

            # Real Chromium reload fires pagehide/beforeunload -> flushPendingLoss() persists the loss
            page.reload(wait_until="networkidle")

            post_reload_storage = page.evaluate(
                """({ pNum, pKey }) => {
                    const rawMain = localStorage.getItem('footy_v2_club_connect');
                    const parsedMain = rawMain ? JSON.parse(rawMain) : {};
                    const rawIp = localStorage.getItem('footy_v2_club_connect_inprogress');
                    const storage = new window.FootyUI.FootyStorage('club_connect');
                    return {
                        historyEntry: parsedMain.history?.[pKey] || null,
                        inProgressRaw: rawIp,
                        pendingLossApi: Boolean(storage.hasPendingLoss(pNum, false)),
                    };
                }""",
                {"pNum": puzzle_info["puzzleNum"], "pKey": puzzle_key},
            )
            history_entry = post_reload_storage["historyEntry"]
            self.assertIsNotNone(
                history_entry,
                f"Expected flushed loss in localStorage history[{puzzle_key}] after reload",
            )
            self.assertFalse(history_entry.get("won"))
            self.assertEqual(history_entry.get("outcome"), "loss")
            self.assertIsNone(
                post_reload_storage["inProgressRaw"],
                "Expected footy_v2_club_connect_inprogress to be cleared after reload flush",
            )
            self.assertFalse(
                post_reload_storage["pendingLossApi"],
                "Expected FootyStorage.hasPendingLoss()=false after reload flush",
            )

            expect(page.locator("#lives-counter")).to_have_text("0", timeout=5000)
            expect(page.locator("#result-modal")).to_be_visible(timeout=5000)

            guard.assert_no_errors(context="VAR provisional loss pagehide reload persistence")
        finally:
            context.close()

        # Part 2: Pass & Play mode suppresses VAR triggers on wrong guesses
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/club_connect.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            ls_before = page.evaluate(
                "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
            )

            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-turn-0")).to_have_text("ALEX'S TURN", timeout=5000)

            wrong_club = page.evaluate(
                """() => {
                    const data = typeof DAILY_CLUBCONNECT_GAME !== 'undefined' ? DAILY_CLUBCONNECT_GAME : {};
                    const excluded = new Set(
                        [data.club, ...(Array.isArray(data.accepted_clubs) ? data.accepted_clubs : [])]
                            .filter(Boolean)
                            .map((c) => String(c).trim().toLowerCase())
                    );
                    return ['Arsenal', 'Ajax', 'Benfica', 'Porto', 'Celtic', 'Sevilla'].find(
                        (c) => !excluded.has(c.toLowerCase())
                    ) || '';
                }"""
            )
            self.assertTrue(wrong_club)

            page.locator("#guess-input").fill(wrong_club)
            page.locator("#submit-btn").click()

            expect(page.locator("#fa-pnp-turn-1")).to_have_text("SAM'S TURN", timeout=5000)
            self.assertEqual(
                page.locator("#fa-feedback-var-btn").count(),
                0,
                "Pass & Play must suppress #fa-feedback-var-btn on wrong guesses",
            )
            self.assertEqual(
                page.locator('.fa-feedback-backdrop[data-var-defer="true"]').count(),
                0,
                "Pass & Play must not open deferred VAR feedback cards",
            )
            self.assertEqual(
                page.locator(".fa-var-modal-backdrop").count(),
                0,
                "Pass & Play must not open VAR modal",
            )

            _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
            expect(page.locator("#fa-pnp-hud")).to_be_hidden(timeout=5000)
            ls_after = page.evaluate(
                "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
            )
            self.assertEqual(
                ls_after,
                ls_before,
                "Pass & Play wrong-guess turn must not mutate solo localStorage",
            )

            guard.assert_no_errors(context="VAR suppressed during Pass & Play turns")
        finally:
            context.close()

    def test_pass_and_play_revealed_answer_on_manual_end_played_with_and_player_chain(
        self,
    ) -> None:
        """Manually ending Played With or Player Chain reveals the localized mystery player banner in EN and PT."""
        cases = (
            (
                "en",
                "games/played_with.html?mode=pass-and-play",
                "played_with",
                "THE MYSTERY PLAYER WAS",
            ),
            (
                "pt",
                "pt/games/played_with.html?mode=pass-and-play",
                "played_with",
                "O JOGADOR MISTERIOSO ERA",
            ),
            (
                "en",
                "games/player_chain.html?mode=pass-and-play",
                "player_chain",
                "THE MYSTERY PLAYER WAS",
            ),
            (
                "pt",
                "pt/games/player_chain.html?mode=pass-and-play",
                "player_chain",
                "O JOGADOR MISTERIOSO ERA",
            ),
        )

        for locale, rel_url, mode, expected_label in cases:
            with self.subTest(locale=locale, mode=mode):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(rel_url), wait_until="domcontentloaded")
                    _assert_setup_visible_and_onboarding_suppressed(page)

                    page.locator("#fa-pnp-start-btn").click()
                    expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                    expected_player = page.evaluate(
                        """(modeId) => {
                            if (modeId === 'played_with') {
                                return (typeof DAILY_PLAYEDWITH_GAME !== 'undefined' && DAILY_PLAYEDWITH_GAME.mystery_player) || '';
                            }
                            return (typeof DAILY_CHAIN_GAME !== 'undefined' && DAILY_CHAIN_GAME.target_player) || '';
                        }""",
                        mode,
                    )
                    self.assertTrue(
                        expected_player,
                        f"[{locale}/{mode}] Missing live target player in page state",
                    )

                    _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
                    expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)

                    result_answer = page.locator("#fa-pnp-result-answer")
                    expect(result_answer).to_be_visible(timeout=5000)
                    expect(result_answer).to_have_class(
                        re.compile(r"\bfa-pnp-result-answer\b"), timeout=5000
                    )
                    expect(result_answer.locator(".fa-pnp-result-answer-label")).to_have_text(
                        expected_label, timeout=5000
                    )
                    expect(result_answer.locator(".fa-pnp-result-answer-value")).to_have_text(
                        expected_player, timeout=5000
                    )

                    guard.assert_no_errors(
                        context=f"pass_and_play {mode} manual-end revealed answer [{locale}]"
                    )
                finally:
                    context.close()

    def test_pass_and_play_league_hub_rematch_current_puzzle_restores_league_metadata(
        self,
    ) -> None:
        """Selecting Current Puzzle on rematch on a League Hub restores active league metadata."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("leagues/premier-league/top-scorers/?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            # Round 1: inherits Premier League Pack metadata
            page.locator("#fa-pnp-start-btn").click()
            hud = page.locator("#fa-pnp-hud")
            expect(hud).to_be_visible(timeout=5000)
            expect(hud).to_contain_text("Premier League Pack · Puzzle #1", timeout=5000)
            self.assertEqual(
                page.evaluate("() => window.FootyPassAndPlay.getState().packSlug"),
                "premier-league",
            )

            # End Round 1, choose Current Puzzle ("") and click Rematch
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            page.locator("#fa-pnp-result-pack-select").select_option("")
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=5000)

            # Round 2: HUD and matchState retain Premier League metadata (never Daily Puzzle)
            expect(hud).to_contain_text("Premier League Pack · Puzzle #1", timeout=5000)
            self.assertNotIn("Daily Puzzle", hud.inner_text())
            self.assertEqual(
                page.evaluate("() => window.FootyPassAndPlay.getState().packSlug"),
                "premier-league",
            )

            # End Round 2: result modal subtitle and rematch pack select preserve premier-league
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            expect(page.locator(".fa-pnp-result-sub")).to_have_text(
                "Premier League Pack · Puzzle #1", timeout=5000
            )
            self.assertEqual(
                page.locator("#fa-pnp-result-pack-select").input_value(),
                "premier-league",
            )

            # Switch to Champions League pack for Round 3, then back to Current Puzzle for Round 4
            page.locator("#fa-pnp-result-pack-select").select_option("champions-league")
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=5000)
            self.assertEqual(
                page.evaluate("() => window.FootyPassAndPlay.getState().packSlug"),
                "champions-league",
            )

            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
            page.locator("#fa-pnp-result-pack-select").select_option("")
            page.locator("#fa-pnp-rematch-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=5000)

            expect(hud).to_contain_text("Premier League Pack · Puzzle #1", timeout=5000)
            self.assertNotIn("Daily Puzzle", hud.inner_text())
            self.assertEqual(
                page.evaluate("() => window.FootyPassAndPlay.getState().packSlug"),
                "premier-league",
            )

            guard.assert_no_errors(context="pass_and_play league hub rematch current puzzle")
        finally:
            context.close()

    def test_pass_and_play_confirm_end_match_and_solo_exit(self) -> None:
        """HUD End Match and Solo Exit open FootyUI.confirm, pause shot clock, restore focus, and preserve post-match View Results."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="load",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator('#fa-pnp-timer-group [data-shot-clock="30"]').click()
            page.clock.install()
            page.clock.pause_at(page.evaluate("() => Date.now()"))
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            timer_badge = page.locator("#fa-pnp-timer-badge")
            expect(timer_badge).to_have_attribute("data-paused", "false", timeout=5000)
            _advance_virtual_clock_seconds(page, 3)
            expect(timer_badge).to_have_attribute("data-seconds", "27", timeout=5000)

            # End Match click opens confirm modal, focuses Cancel, and pauses shot clock
            end_btn = page.locator("#fa-pnp-end-btn")
            end_btn.click()
            expect(page.locator("#fa-confirm-title")).to_have_text("END MATCH?", timeout=5000)
            expect(page.locator("#fa-confirm-cancel")).to_be_focused(timeout=5000)
            expect(timer_badge).to_have_attribute("data-paused", "true", timeout=5000)
            _advance_virtual_clock_seconds(page, 4)
            expect(timer_badge).to_have_attribute("data-seconds", "27", timeout=5000)

            # Cancel keeps match active, resumes timer without losing seconds, and restores focus
            page.locator("#fa-confirm-cancel").click()
            expect(page.locator("#fa-confirm-title")).to_be_hidden(timeout=5000)
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=5000)
            expect(end_btn).to_be_focused(timeout=5000)
            expect(timer_badge).to_have_attribute("data-paused", "false", timeout=5000)
            _advance_virtual_clock_seconds(page, 2)
            expect(timer_badge).to_have_attribute("data-seconds", "25", timeout=5000)

            # Solo Exit click opens confirm modal, pauses timer, and Escape dismisses + restores focus
            exit_btn = page.locator("#fa-pnp-exit-btn")
            exit_btn.click()
            expect(page.locator("#fa-confirm-title")).to_have_text("EXIT TO SOLO?", timeout=5000)
            expect(timer_badge).to_have_attribute("data-paused", "true", timeout=5000)
            _advance_virtual_clock_seconds(page, 3)
            expect(timer_badge).to_have_attribute("data-seconds", "25", timeout=5000)
            page.keyboard.press("Escape")
            expect(page.locator("#fa-confirm-title")).to_be_hidden(timeout=5000)
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            expect(exit_btn).to_be_focused(timeout=5000)
            expect(timer_badge).to_have_attribute("data-paused", "false", timeout=5000)

            # Confirm End Match -> opens result modal; Escape returns focus to #fa-pnp-end-btn ("View Results")
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            result_modal = page.locator("#fa-pnp-result-modal")
            expect(result_modal).to_be_visible(timeout=5000)
            page.keyboard.press("Escape")
            expect(result_modal).to_be_hidden(timeout=5000)
            expect(end_btn).to_have_text("View Results", timeout=5000)
            expect(end_btn).to_be_focused(timeout=5000)

            # Post-match View Results reopens immediately without confirm modal
            end_btn.click()
            expect(result_modal).to_be_visible(timeout=5000)
            expect(page.locator("#fa-confirm-title")).to_be_hidden(timeout=5000)
            page.keyboard.press("Escape")
            expect(result_modal).to_be_hidden(timeout=5000)

            # Post-match Solo Exit with recorded series round still requires confirmation
            exit_btn.click()
            expect(page.locator("#fa-confirm-title")).to_have_text("EXIT TO SOLO?", timeout=5000)
            page.locator("#fa-confirm-ok").click()
            expect(page.locator("#fa-pnp-hud")).to_be_hidden(timeout=5000)

            guard.assert_no_errors(context="pass_and_play confirm end match and solo exit")
        finally:
            context.close()

    def test_pass_and_play_mobile_sticky_turn_strip(self) -> None:
        """Pinned mobile turn strip stays visible below header on scroll/keyboard focus and cleans up."""
        vv_mock = """(() => {
            const listeners = { resize: [], scroll: [] };
            const mockVv = {
                offsetTop: 0,
                offsetLeft: 0,
                pageTop: 0,
                pageLeft: 0,
                get width() { return window.innerWidth; },
                height: 460,
                scale: 1,
                addEventListener(evt, fn) {
                    if (!listeners[evt]) listeners[evt] = [];
                    listeners[evt].push(fn);
                },
                removeEventListener(evt, fn) {
                    if (!listeners[evt]) return;
                    listeners[evt] = listeners[evt].filter((h) => h !== fn);
                },
            };
            try {
                Object.defineProperty(window, 'visualViewport', {
                    configurable: true,
                    get: () => mockVv,
                });
            } catch (_) {}
        })();"""

        # 1. 390x844 teammates with 15s shot clock and 460px visual viewport
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 390, "height": 844},
            reduced_motion="reduce",
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            context.add_init_script(vv_mock)
            page.goto(
                self.url_for("games/teammates.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator('#fa-pnp-timer-group [data-shot-clock="15"]').click()
            page.clock.install()
            page.clock.pause_at(page.evaluate("() => Date.now()"))
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            inp = page.locator("#guess-input")
            inp.focus()
            inp.fill("me")

            strip = page.locator("#fa-pnp-sticky-strip")
            expect(strip).to_be_visible(timeout=5000)
            strip_timer = page.locator("#fa-pnp-sticky-timer")
            expect(strip_timer).to_be_visible(timeout=5000)

            # Shot clock ticks synchronize to both HUD badge and sticky strip timer
            _advance_virtual_clock_seconds(page, 10)
            expect(strip_timer).to_have_attribute("data-seconds", "5", timeout=5000)
            expect(strip_timer).to_have_class(re.compile(r"\bis-urgent\b"), timeout=5000)

            metrics = page.evaluate(
                """() => {
                    const s = document.getElementById('fa-pnp-sticky-strip').getBoundingClientRect();
                    const i = document.getElementById('guess-input').getBoundingClientRect();
                    const a = document.getElementById('autocomplete-list').getBoundingClientRect();
                    return {
                        stripTop: s.top,
                        stripBottom: s.bottom,
                        stripHeight: s.height,
                        inputTop: i.top,
                        acTop: a.top,
                        stickyOffset: document.documentElement.dataset.pnpStickyOffset || null,
                    };
                }"""
            )
            self.assertGreaterEqual(metrics["stripTop"], 55)
            self.assertLessEqual(metrics["stripBottom"], 104)
            self.assertGreaterEqual(metrics["stripHeight"], 44)
            self.assertGreaterEqual(metrics["inputTop"], metrics["stripBottom"])
            self.assertGreaterEqual(metrics["acTop"], metrics["stripBottom"])
            self.assertIsNotNone(metrics["stickyOffset"])

            # Tapping sticky strip scrolls back to #fa-pnp-hud and hides the strip
            strip.click()
            expect(strip).to_be_hidden(timeout=5000)

            # Ending match removes sticky strip and clears pnpStickyOffset
            _confirm_pnp_hud_action(page, "#fa-pnp-end-btn")
            expect(page.locator("#fa-pnp-sticky-strip")).to_have_count(0, timeout=5000)
            self.assertIsNone(
                page.evaluate("() => document.documentElement.dataset.pnpStickyOffset || null")
            )
            guard.assert_no_errors(context="pass_and_play mobile sticky strip 390x844")
        finally:
            context.close()

        # 2. 320x568 teammates: single row with zero horizontal overflow
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 320, "height": 568},
            reduced_motion="reduce",
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/teammates.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-p1-input").fill("Alexandrovich123")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator('#fa-pnp-timer-group [data-shot-clock="15"]').click()
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            page.evaluate("() => window.scrollTo(0, 500)")

            strip = page.locator("#fa-pnp-sticky-strip")
            expect(strip).to_be_visible(timeout=5000)
            narrow = page.evaluate(
                """() => {
                    const s = document.getElementById('fa-pnp-sticky-strip').getBoundingClientRect();
                    return {
                        height: s.height,
                        scrollWidth: document.documentElement.scrollWidth,
                    };
                }"""
            )
            self.assertGreaterEqual(narrow["height"], 44)
            self.assertLessEqual(narrow["scrollWidth"], 320)

            # Exiting to solo removes sticky strip and clears pnpStickyOffset
            strip.click()
            expect(strip).to_be_hidden(timeout=5000)
            _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
            expect(page.locator("#fa-pnp-sticky-strip")).to_have_count(0, timeout=5000)
            self.assertIsNone(
                page.evaluate("() => document.documentElement.dataset.pnpStickyOffset || null")
            )
            guard.assert_no_errors(context="pass_and_play mobile sticky strip 320x568")
        finally:
            context.close()

    def test_live_1v1_hud_in_place_patching_lobby_status_and_setup_tablist_a11y(self) -> None:
        """Live 1v1 HUD preserves focus/DOM across polls, syncs lobby status, and setup tablist is localized and keyboard navigable."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
            reduced_motion="reduce",
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)

            # 1. Setup modal tablist localization + tabpanel + ArrowLeft/ArrowRight/Home/End across EN, ES, PT
            for route_path, expected_aria in (
                ("games/top_transfers.html?mode=live-1v1", "2-Player Mode"),
                ("es/games/top_transfers.html?mode=live-1v1", "Modo 2 Jugadores"),
                ("pt/games/top_transfers.html?mode=live-1v1", "Modo 2 Jogadores"),
            ):
                page.goto(self.url_for(route_path), wait_until="domcontentloaded")
                _assert_setup_visible_and_onboarding_suppressed(page)

                tablist = page.locator('#fa-pnp-setup-modal [role="tablist"]')
                tab_local = page.locator("#fa-pnp-tab-local")
                tab_live = page.locator("#fa-pnp-tab-live")
                tabpanel = page.locator("#fa-pnp-setup-tabpanel")

                expect(tablist).to_have_attribute("aria-label", expected_aria, timeout=5000)
                expect(tab_live).to_have_attribute("aria-selected", "true", timeout=5000)
                expect(tab_live).to_have_attribute("tabindex", "0", timeout=5000)
                expect(tab_live).to_have_attribute(
                    "aria-controls", "fa-pnp-setup-tabpanel", timeout=5000
                )
                expect(tab_local).to_have_attribute("aria-selected", "false", timeout=5000)
                expect(tab_local).to_have_attribute("tabindex", "-1", timeout=5000)
                expect(tab_local).to_have_attribute(
                    "aria-controls", "fa-pnp-setup-tabpanel", timeout=5000
                )
                expect(tabpanel).to_have_attribute("role", "tabpanel", timeout=5000)
                expect(tabpanel).to_have_attribute(
                    "aria-labelledby", "fa-pnp-tab-live", timeout=5000
                )

                tab_live.focus()
                page.keyboard.press("ArrowLeft")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-pnp-tab-local"
                )
                expect(tab_local).to_have_attribute("aria-selected", "true", timeout=5000)
                expect(tab_local).to_have_attribute("tabindex", "0", timeout=5000)
                expect(tab_live).to_have_attribute("tabindex", "-1", timeout=5000)
                expect(tabpanel).to_have_attribute(
                    "aria-labelledby", "fa-pnp-tab-local", timeout=5000
                )

                page.keyboard.press("End")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-pnp-tab-live"
                )
                expect(tab_live).to_have_attribute("aria-selected", "true", timeout=5000)
                expect(tabpanel).to_have_attribute(
                    "aria-labelledby", "fa-pnp-tab-live", timeout=5000
                )

                page.keyboard.press("Home")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-pnp-tab-local"
                )
                expect(tab_local).to_have_attribute("aria-selected", "true", timeout=5000)

                page.keyboard.press("ArrowRight")
                self.assertEqual(
                    page.evaluate("() => document.activeElement?.id"), "fa-pnp-tab-live"
                )
                expect(tab_live).to_have_attribute("aria-selected", "true", timeout=5000)

            # 2. Live 1v1 lobby status sync on HTTP 429 + HUD in-place patching & focus retention
            poll_step = {"count": 0}

            def handle_live_gas(route: Route) -> None:
                req = route.request
                if req.method == "POST":
                    body = req.post_data or ""
                    if "create_live_room" not in body:
                        route.fulfill(
                            status=200,
                            content_type="application/json",
                            body=json.dumps({"status": "success"}),
                        )
                        return
                    route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps(
                            {
                                "status": "success",
                                "room": {
                                    "code": "K7M4PX",
                                    "gameId": "top_transfers",
                                    "status": "waiting",
                                    "livesPerPlayer": 5,
                                    "shotClockSeconds": 0,
                                    "turnVersion": 0,
                                    "activeIndex": 0,
                                    "startingIndex": 0,
                                    "roundNumber": 1,
                                    "seatIndex": 0,
                                    "puzzleNum": 1,
                                    "puzzleLabel": "Daily Puzzle #1",
                                    "players": [
                                        {
                                            "index": 0,
                                            "name": "Alex",
                                            "score": 0,
                                            "lives": 5,
                                            "maxLives": 5,
                                            "hintsUsed": 0,
                                            "maxHints": 1,
                                        }
                                    ],
                                    "slotOwners": {},
                                    "moves": [],
                                    "series": {"p1Wins": 0, "p2Wins": 0, "draws": 0},
                                },
                            }
                        ),
                    )
                    return

                if "get_live_room" not in req.url:
                    route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps({"status": "success"}),
                    )
                    return

                poll_step["count"] += 1
                if poll_step["count"] == 1:
                    route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps({"status": "error", "code": "rate_limited"}),
                    )
                    return
                is_turn_2 = poll_step["count"] >= 3
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps(
                        {
                            "status": "success",
                            "room": {
                                "code": "K7M4PX",
                                "gameId": "top_transfers",
                                "status": "active",
                                "livesPerPlayer": 5,
                                "shotClockSeconds": 0,
                                "turnVersion": 2 if is_turn_2 else 1,
                                "activeIndex": 1 if is_turn_2 else 0,
                                "startingIndex": 0,
                                "roundNumber": 1,
                                "seatIndex": 0,
                                "puzzleNum": 1,
                                "puzzleLabel": "Daily Puzzle #1",
                                "players": [
                                    {
                                        "index": 0,
                                        "name": "Alex",
                                        "score": 1 if is_turn_2 else 0,
                                        "lives": 5,
                                        "maxLives": 5,
                                        "hintsUsed": 0,
                                        "maxHints": 1,
                                    },
                                    {
                                        "index": 1,
                                        "name": "Sam",
                                        "score": 0,
                                        "lives": 5,
                                        "maxLives": 5,
                                        "hintsUsed": 0,
                                        "maxHints": 1,
                                    },
                                ],
                                "slotOwners": {},
                                "moves": [],
                                "series": {"p1Wins": 0, "p2Wins": 0, "draws": 0},
                            },
                        }
                    ),
                )

            page.route("**/macros/s/**", handle_live_gas)
            page.goto(
                self.url_for("games/top_transfers.html?mode=live-1v1"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-live-lobby-modal")).to_be_visible(timeout=5000)
            page.evaluate("() => window.FootyPassAndPlay.stopLivePolling()")

            # Poll 1: HTTP 429 while lobby is open -> #fa-pnp-live-lobby-status updates
            page.evaluate("() => window.FootyPassAndPlay.pollLiveRoomOnce()")
            expect(page.locator("#fa-pnp-live-lobby-status")).to_have_text(
                "Reconnecting · Retrying...", timeout=5000
            )
            page.evaluate("() => window.FootyPassAndPlay.stopLivePolling()")

            # Poll 2: Opponent joins -> Live HUD mounts with live-region semantics
            page.evaluate("() => window.FootyPassAndPlay.pollLiveRoomOnce()")
            expect(page.locator("#fa-pnp-live-hud-copy")).to_be_visible(timeout=5000)
            page.evaluate("() => window.FootyPassAndPlay.stopLivePolling()")

            sync_el = page.locator("#fa-pnp-live-hud-sync")
            expect(sync_el).to_have_attribute("role", "status", timeout=5000)
            expect(sync_el).to_have_attribute("aria-live", "polite", timeout=5000)

            # Focus #fa-pnp-live-hud-copy, trigger Copied! label, then poll turnVersion 2
            page.evaluate(
                """() => {
                    const copyBtn = document.getElementById('fa-pnp-live-hud-copy');
                    window.__liveCopyNode = copyBtn;
                    window.__liveBannerNode = document.getElementById('fa-pnp-live-turn-banner');
                    copyBtn.focus();
                    copyBtn.click();
                }"""
            )
            expect(page.locator("#fa-pnp-live-hud-copy")).to_have_text("Copied!", timeout=5000)

            page.evaluate("() => window.FootyPassAndPlay.pollLiveRoomOnce()")
            expect(page.locator("#fa-pnp-live-turn-banner")).to_have_text(
                "WAITING FOR Sam'S TURN...", timeout=5000
            )
            page.evaluate("() => window.FootyPassAndPlay.stopLivePolling()")

            preserved = page.evaluate(
                """() => ({
                    activeId: document.activeElement?.id || document.activeElement?.tagName,
                    copySameNode: window.__liveCopyNode === document.getElementById('fa-pnp-live-hud-copy'),
                    bannerSameNode: window.__liveBannerNode === document.getElementById('fa-pnp-live-turn-banner'),
                    copyText: document.getElementById('fa-pnp-live-hud-copy')?.textContent,
                })"""
            )
            self.assertEqual(preserved["activeId"], "fa-pnp-live-hud-copy")
            self.assertTrue(preserved["copySameNode"])
            self.assertTrue(preserved["bannerSameNode"])
            self.assertEqual(preserved["copyText"], "Copied!")

            # Leaving Live 1v1 and entering Local Pass & Play must clear #fa-pnp-live-hud-slot
            _confirm_pnp_hud_action(page, "#fa-pnp-exit-btn")
            expect(page.locator("#fa-pnp-hud")).to_have_count(0, timeout=5000)
            page.evaluate("() => window.FootyPassAndPlay.openSetup(null, { initialTab: 'local' })")
            _assert_setup_visible_and_onboarding_suppressed(page)
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
            expect(page.locator("#fa-pnp-live-hud-strip")).to_have_count(0, timeout=5000)
            self.assertEqual(
                page.evaluate(
                    "() => document.getElementById('fa-pnp-live-hud-slot')?.innerHTML || ''"
                ),
                "",
            )
            guard.assert_no_errors(context="live_1v1 hud patching & setup tablist a11y")
        finally:
            context.close()

    def test_pass_and_play_club_connect_win_reveal_keeps_cards_visible_no_reduced_motion(
        self,
    ) -> None:
        """Pass & Play Club Connect win animates #card-wrapper-* with reduced_motion='no-preference' and preserves rotateY(180deg) on #card-revealed-*."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 390, "height": 844},
            reduced_motion="no-preference",
        )
        try:
            context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
            page.goto(
                self.url_for("games/club_connect.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            _assert_setup_visible_and_onboarding_suppressed(page)

            page.locator("#fa-pnp-p1-input").fill("Alex")
            page.locator("#fa-pnp-p2-input").fill("Sam")
            page.locator("#fa-pnp-start-btn").click()
            expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

            correct_club = page.evaluate(
                "() => (typeof DAILY_CLUBCONNECT_GAME !== 'undefined' && DAILY_CLUBCONNECT_GAME.club) || ''"
            )
            self.assertTrue(correct_club, "DAILY_CLUBCONNECT_GAME.club must be populated")

            page.locator("#guess-input").fill(correct_club)
            page.locator("#submit-btn").click()
            expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)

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
            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=5000)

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
                    f"#card-wrapper-{idx} must carry .fa-reveal-hero on Pass & Play win",
                )
                self.assertAlmostEqual(
                    state["wrapperOpacity"],
                    1.0,
                    places=2,
                    msg=f"#card-wrapper-{idx} must settle at opacity 1",
                )
                self.assertFalse(
                    state["revealedHasHero"],
                    f"#card-revealed-{idx} must not carry .fa-reveal-hero",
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

            guard.assert_no_errors(context="pass_and_play club_connect win reveal no-preference")
        finally:
            context.close()

    def test_pass_and_play_this_and_that_mixed_reveal_and_guess_exhaustion_en_and_es(self) -> None:
        """Pass & Play This & That ends cleanly on board exhaustion after mixed reveal + guess in EN and ES."""
        cases = (
            ("en", "games/this_and_that.html?mode=pass-and-play"),
            ("es", "es/games/this_and_that.html?mode=pass-and-play"),
        )
        orders = ("reveal_then_guess", "guess_then_reveal")

        for locale, route in cases:
            for order in orders:
                with self.subTest(locale=locale, order=order):
                    context, page, guard = create_isolated_page(
                        self.browser,
                        viewport={"width": 1280, "height": 800},
                        reduced_motion="reduce",
                    )
                    try:
                        context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                        page.goto(self.url_for(route), wait_until="domcontentloaded")
                        _assert_setup_visible_and_onboarding_suppressed(page)

                        page.locator("#fa-pnp-p1-input").fill("Alex")
                        page.locator("#fa-pnp-p2-input").fill("Sam")
                        page.locator("#fa-pnp-start-btn").click()
                        expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                        # Spy on FootyEngineKit hooks and pass_and_play_complete analytics event
                        page.evaluate(
                            """() => {
                                window.__faKitCalls = [];
                                window.__faCompleteEvents = [];
                                for (const fnName of ['onGuessResult', 'onReveal', 'onMatchEnd']) {
                                    const orig = window.FootyEngineKit[fnName].bind(window.FootyEngineKit);
                                    window.FootyEngineKit[fnName] = (payload) => {
                                        window.__faKitCalls.push({
                                            fn: fnName,
                                            payload: payload ? { ...payload } : null,
                                        });
                                        return orig(payload);
                                    };
                                }
                                if (window.FootyUI && typeof window.FootyUI.trackEvent === 'function') {
                                    const origTrack = window.FootyUI.trackEvent.bind(window.FootyUI);
                                    window.FootyUI.trackEvent = (name, params) => {
                                        if (name === 'pass_and_play_complete') {
                                            window.__faCompleteEvents.push(params ? { ...params } : null);
                                        }
                                        return origTrack(name, params);
                                    };
                                }
                            }"""
                        )

                        answers: list[str] = page.evaluate(
                            "() => ((typeof DAILY_THISANDTHAT_GAME !== 'undefined' && DAILY_THISANDTHAT_GAME"
                            " && DAILY_THISANDTHAT_GAME.answer_names) || []).filter(Boolean)"
                        )
                        self.assertGreaterEqual(
                            len(answers),
                            2,
                            f"pass_and_play this_and_that [{locale}] expected >= 2 answers",
                        )
                        expected_total_score = len(answers) - 1

                        def _reveal_card_zero() -> None:
                            reveal_btn = page.locator("#reveal-btn-0")
                            expect(reveal_btn).to_be_visible(timeout=5000)
                            reveal_btn.click()
                            confirm_ok = page.locator("#fa-confirm-ok")
                            expect(confirm_ok).to_be_visible(timeout=5000)
                            confirm_ok.click()

                        def _submit_pnp_answer(answer: str) -> None:
                            guess_input = page.locator("#guess-input")
                            expect(guess_input).to_be_visible(timeout=5000)
                            guess_input.fill(answer)
                            page.locator("#submit-btn").click()
                            page.wait_for_function(
                                """() => {
                                    const modal = document.getElementById('fa-pnp-result-modal');
                                    if (modal && !modal.classList.contains('hidden') && modal.offsetParent !== null) {
                                        return true;
                                    }
                                    const input = document.getElementById('guess-input');
                                    return !input || input.value.trim() === '';
                                }""",
                                timeout=5000,
                            )

                        if order == "reveal_then_guess":
                            _reveal_card_zero()
                            for ans in answers[1:]:
                                _submit_pnp_answer(str(ans))
                        else:
                            for ans in answers[1:]:
                                _submit_pnp_answer(str(ans))
                            _reveal_card_zero()

                        expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)

                        kit_calls = page.evaluate("() => window.__faKitCalls || []")
                        reveal_calls = [c for c in kit_calls if c["fn"] == "onReveal"]
                        guess_calls = [c for c in kit_calls if c["fn"] == "onGuessResult"]
                        self.assertEqual(len(reveal_calls), 1)
                        self.assertEqual(len(guess_calls), expected_total_score)

                        if order == "reveal_then_guess":
                            self.assertIs(reveal_calls[0]["payload"].get("boardExhausted"), False)
                            self.assertTrue(
                                all(
                                    c["payload"].get("boardExhausted") is False
                                    for c in guess_calls[:-1]
                                )
                            )
                            self.assertIs(guess_calls[-1]["payload"].get("boardExhausted"), True)
                        else:
                            self.assertTrue(
                                all(
                                    c["payload"].get("boardExhausted") is False for c in guess_calls
                                )
                            )
                            self.assertIs(reveal_calls[0]["payload"].get("boardExhausted"), True)

                        complete_events = page.evaluate("() => window.__faCompleteEvents || []")
                        self.assertEqual(
                            len(complete_events),
                            1,
                            f"Expected 1 pass_and_play_complete event, got {complete_events}",
                        )
                        self.assertEqual(complete_events[0].get("game_id"), "this_and_that")
                        self.assertIn(
                            complete_events[0].get("reason"),
                            ("board_complete", "board_cleared"),
                            f"pass_and_play this_and_that [{locale}/{order}] reported wrong end reason: {complete_events}",
                        )

                        pnp_state = page.evaluate(
                            "() => ({ ended: Boolean(window.FootyPassAndPlay.getState()?.ended),"
                            " totalScore: (window.FootyPassAndPlay.getState()?.players || [])"
                            ".reduce((acc, p) => acc + (p.score || 0), 0) })"
                        )
                        self.assertTrue(pnp_state["ended"])
                        self.assertEqual(pnp_state["totalScore"], expected_total_score)

                        # Pass & Play must not mutate solo localStorage
                        solo_record = page.evaluate(
                            "() => localStorage.getItem('footy_v2_this_and_that')"
                        )
                        self.assertIsNone(
                            solo_record,
                            f"pass_and_play this_and_that [{locale}/{order}] mutated solo localStorage",
                        )

                        guard.assert_no_errors(
                            context=f"pass_and_play this_and_that mixed reveal/guess exhaustion [{locale}/{order}]"
                        )
                    finally:
                        context.close()

    def test_pass_and_play_footy_grid_tiki_taka_toe_win_and_full_board_en_es_pt(self) -> None:
        """Footy Grid Pass & Play verifies cell ownership, turn handover, 3-in-a-row win, and full-board completion across EN/ES/PT."""

        def _extract_distinct_fg_answers(page: Page) -> list[str]:
            return page.evaluate(
                """() => {
                    const g = typeof DAILY_FOOTYGRID_GAME !== 'undefined' ? DAILY_FOOTYGRID_GAME : null;
                    const used = new Set();
                    return ((g && g.cells) || []).map((c) => {
                        const raw = []
                            .concat(Array.isArray(c && c.top) ? c.top : [])
                            .concat(c && c.rarest ? [c.rarest] : [])
                            .map((s) => String(s || '').trim())
                            .filter(Boolean);
                        const multi = raw.find((n) => n.includes(' ') && !used.has(n.toLowerCase()));
                        const anyUnused = raw.find((n) => !used.has(n.toLowerCase()));
                        const chosen = multi || anyUnused || raw[0] || '';
                        if (chosen) used.add(chosen.toLowerCase());
                        return chosen;
                    });
                }"""
            )

        def _claim_fg_cell(page: Page, cell_idx: int, player_name: str) -> None:
            page.locator(f"#fg-cell-{cell_idx}").click()
            guess_input = page.locator("#guess-input")
            expect(guess_input).to_be_visible(timeout=5000)
            guess_input.fill("")
            guess_input.fill(player_name)

            options = page.locator('#autocomplete-list [role="option"]:not([aria-disabled="true"])')
            expect(options.first).to_be_visible(timeout=5000)
            target_norm = player_name.strip().lower()
            clicked = False
            for idx in range(options.count()):
                opt = options.nth(idx)
                first_span = opt.locator("span").first
                label = (
                    first_span.inner_text() if first_span.count() > 0 else opt.inner_text()
                ).strip()
                if label.lower() == target_norm:
                    opt.click()
                    clicked = True
                    break
            if not clicked:
                options.first.click()

            submit_btn = page.locator("#submit-btn")
            if (
                submit_btn.is_visible()
                and submit_btn.is_enabled()
                and guess_input.input_value().strip() != ""
                and not page.locator("#fa-pnp-result-modal").is_visible()
            ):
                submit_btn.click()

            page.wait_for_function(
                """(idx) => {
                    const modal = document.getElementById('fa-pnp-result-modal');
                    if (modal && !modal.classList.contains('hidden') && modal.offsetParent !== null) {
                        return true;
                    }
                    const cell = document.getElementById(`fg-cell-${idx}`);
                    return Boolean(cell && cell.classList.contains('fg-cell-solved'));
                }""",
                arg=cell_idx,
                timeout=5000,
            )

        locale_cases = (
            (
                "en",
                "games/footy_grid.html?mode=pass-and-play",
                "ALEX WINS!",
                "3-in-a-Row (Tiki-Taka-Toe)!",
            ),
            (
                "es",
                "es/games/footy_grid.html?mode=pass-and-play",
                "¡GANA ALEX!",
                "¡3 en Raya (Tiki-Taka-Toe)!",
            ),
            (
                "pt",
                "pt/games/footy_grid.html?mode=pass-and-play",
                "ALEX VENCEU!",
                "3 em Linha (Tiki-Taka-Toe)!",
            ),
        )

        for locale, rel_url, expected_winner_title, expected_line_badge in locale_cases:
            # 1. Cell ownership, turn handover, and 3-in-a-row win ([0, 1, 2])
            with self.subTest(locale=locale, scenario="three_in_a_row_win"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(rel_url), wait_until="domcontentloaded")
                    _assert_setup_visible_and_onboarding_suppressed(page)

                    ls_before = page.evaluate(
                        "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
                    )
                    page.locator("#fa-pnp-p1-input").fill("Alex")
                    page.locator("#fa-pnp-p2-input").fill("Sam")
                    page.locator("#fa-pnp-start-btn").click()
                    expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                    answers = _extract_distinct_fg_answers(page)
                    self.assertEqual(len(answers), 9)

                    # Turn 1: Alex (X) claims cell 0 -> hands turn to Sam (O)
                    _claim_fg_cell(page, 0, answers[0])
                    expect(page.locator("#fg-cell-0")).to_have_class(
                        re.compile(r"\bfg-cell-p1\b"), timeout=5000
                    )
                    expect(page.locator("#fg-cell-0 .fg-pnp-mark-x")).to_have_text(
                        "X", timeout=5000
                    )
                    expect(page.locator("#fa-pnp-turn-1")).to_contain_text("SAM", timeout=5000)

                    # Turn 2: Sam (O) claims cell 3 -> hands turn to Alex (X)
                    _claim_fg_cell(page, 3, answers[3])
                    expect(page.locator("#fg-cell-3")).to_have_class(
                        re.compile(r"\bfg-cell-p2\b"), timeout=5000
                    )
                    expect(page.locator("#fg-cell-3 .fg-pnp-mark-o")).to_have_text(
                        "O", timeout=5000
                    )
                    expect(page.locator("#fa-pnp-turn-0")).to_contain_text("ALEX", timeout=5000)

                    # Turn 3: Alex (X) claims cell 1; Turn 4: Sam (O) claims cell 4
                    _claim_fg_cell(page, 1, answers[1])
                    _claim_fg_cell(page, 4, answers[4])

                    # Turn 5: Alex (X) claims cell 2 -> completes top row [0, 1, 2]
                    _claim_fg_cell(page, 2, answers[2])

                    expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-pnp-result-title")).to_have_text(
                        expected_winner_title, timeout=5000
                    )
                    self.assertEqual(page.locator("#fg-grid-board .fg-cell-winline").count(), 3)
                    for win_idx in (0, 1, 2):
                        expect(page.locator(f"#fg-cell-{win_idx}")).to_have_class(
                            re.compile(r"\bfg-cell-winline\b"), timeout=5000
                        )
                    self.assertEqual(page.locator("#fg-grid-board .fg-cell-p1").count(), 3)
                    self.assertEqual(page.locator("#fg-grid-board .fg-cell-p2").count(), 2)

                    ls_after = page.evaluate(
                        "() => Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))"
                    )
                    self.assertEqual(ls_after, ls_before)
                    guard.assert_no_errors(context=f"footy_grid Tiki-Taka-Toe win [{locale}]")
                finally:
                    context.close()

            # 2. Full-board 9-cell completion with zero 3-in-a-row winning lines
            with self.subTest(locale=locale, scenario="full_board_no_line"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(rel_url), wait_until="domcontentloaded")
                    _assert_setup_visible_and_onboarding_suppressed(page)

                    page.locator("#fa-pnp-p1-input").fill("Alex")
                    page.locator("#fa-pnp-p2-input").fill("Sam")
                    page.locator("#fa-pnp-start-btn").click()
                    expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)

                    answers = _extract_distinct_fg_answers(page)
                    self.assertEqual(len(answers), 9)

                    # Move order yields X={0,2,3,7,8}, O={1,4,5,6} -> zero 3-in-a-row lines
                    draw_order = (0, 1, 2, 4, 3, 5, 7, 6, 8)
                    for move_num, cell_idx in enumerate(draw_order):
                        _claim_fg_cell(page, cell_idx, answers[cell_idx])
                        if move_num < len(draw_order) - 1:
                            expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=3000)

                    expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
                    self.assertEqual(page.locator("#fg-grid-board .fg-cell-winline").count(), 0)
                    self.assertEqual(page.locator("#fg-grid-board .fg-cell-p1").count(), 5)
                    self.assertEqual(page.locator("#fg-grid-board .fg-cell-p2").count(), 4)
                    badge = page.locator("#fa-pnp-tiebreaker-badge")
                    if badge.count() > 0 and badge.is_visible():
                        self.assertNotEqual(badge.inner_text().strip(), expected_line_badge)
                    guard.assert_no_errors(
                        context=f"footy_grid Tiki-Taka-Toe full-board [{locale}]"
                    )
                finally:
                    context.close()


if __name__ == "__main__":
    unittest.main()

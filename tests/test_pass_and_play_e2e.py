"""Dedicated Playwright E2E suite for Pass & Play (2-player local mode).

Covers all 10 Pass & Play adapters in ``window.FootyPassAndPlay.SUPPORTED_GAMES``
across English (``/games/<mode>.html``) and Spanish (``/es/games/<mode>.html``)
routes, runtime adapter parity, first-visit solo onboarding suppression,
shot clock countdown/expiry via Playwright virtual clock, deterministic lives
and hints tie-breakers, multi-round series tracking, cross-game switching with
player name preservation, share flows, solo storage isolation, and dialog
accessibility (``role="dialog"``, ``aria-modal="true"``, and ``Escape``
dismissal).
"""

from __future__ import annotations

import re
import unittest

from playwright.sync_api import Page, expect

from tests._playwright_e2e_helpers import (
    PlaywrightE2ETestCase,
    create_isolated_page,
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
)


def _assert_setup_visible_and_onboarding_suppressed(page: Page) -> None:
    """Assert Pass & Play setup dialog is visible while solo onboarding stays hidden."""
    expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
    expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=5000)


def _advance_virtual_clock_seconds(page: Page, seconds: int) -> None:
    """Advance Playwright virtual clock 1s per step so recurring setInterval ticks fire."""
    for _ in range(seconds):
        page.clock.fast_forward(1000)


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
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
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
            page.locator("#fa-pnp-end-btn").click()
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
            context, page, guard = create_isolated_page(
                self.browser,
                viewport={"width": 1280, "height": 800},
            )
            try:
                context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)

                for mode in PASS_AND_PLAY_MODES:
                    with self.subTest(locale=locale, mode=mode):
                        page.goto(
                            self.url_for(f"{prefix}{mode}.html?mode=pass-and-play"),
                            wait_until="domcontentloaded",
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
                        page.locator("#fa-pnp-end-btn").click()
                        expect(page.locator("#fa-pnp-result-modal")).to_be_visible(timeout=5000)
                        page.locator("#fa-pnp-rematch-btn").click()
                        expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)

                        # Round 2 must advance to Champions League pack cleanly with turn on Sam
                        expect(page.locator("#fa-pnp-hud")).to_be_visible(timeout=5000)
                        expect(page.locator("#fa-pnp-turn-1")).to_have_text(
                            p2_turn_text, timeout=5000
                        )
                        expect(page.locator("#fa-pnp-hud")).to_contain_text(
                            "Champions League", timeout=5000
                        )

                        # Exit to solo and verify zero localStorage mutations across full lifecycle
                        page.locator("#fa-pnp-exit-btn").click()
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
                        window.__faDownloadedFiles = [];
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
                        const _origClick = HTMLAnchorElement.prototype.click;
                        HTMLAnchorElement.prototype.click = function (...args) {
                            if (this.download) {
                                window.__faDownloadedFiles.push(this.download);
                                return;
                            }
                            return _origClick.apply(this, args);
                        };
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
                    page.locator("#fa-pnp-end-btn").click()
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

                    save_img_btn.click()
                    page.wait_for_function(
                        "() => window.__faDownloadedFiles.length > 0", timeout=10000
                    )
                    expect(save_img_btn).to_be_enabled(timeout=5000)

                    # Rematch within champions-league pack
                    page.locator("#fa-pnp-rematch-btn").click()
                    expect(page.locator("#fa-pnp-result-modal")).to_be_hidden(timeout=10000)
                    expect(page.locator("#fa-pnp-hud")).to_contain_text(
                        "Champions League", timeout=5000
                    )

                    # Exit to solo and assert zero solo localStorage mutations
                    page.locator("#fa-pnp-exit-btn").click()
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
        """Shot clock supports 15s/30s/45s options, urgent styling at <=5s, and passes turn on expiry via virtual clock."""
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

            # Verify 45s, 30s, and 15s shot clock buttons in #fa-pnp-timer-group
            for seconds in ("45", "30", "15"):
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
            expect(timer_badge).not_to_have_class(re.compile(r"\bis-urgent\b"), timeout=5000)
            expect(page.locator("#fa-pnp-turn-0")).to_have_text("ALEX'S TURN", timeout=5000)

            # Advance 10 virtual seconds -> 5s left, urgent class active
            _advance_virtual_clock_seconds(page, 10)
            expect(timer_badge).to_have_attribute("data-seconds", "5", timeout=5000)
            expect(timer_badge).to_have_class(re.compile(r"\bis-urgent\b"), timeout=5000)

            # Advance final 5 virtual seconds -> timeout deducts 1 life from Alex and passes turn to Sam
            _advance_virtual_clock_seconds(page, 5)
            expect(page.locator("#fa-pnp-turn-0")).to_have_text("WAITING", timeout=5000)
            expect(page.locator("#fa-pnp-turn-1")).to_have_text("SAM'S TURN", timeout=5000)
            p1_lives, p2_lives = page.evaluate(
                "() => [window.FootyPassAndPlay.getState().players[0].lives, "
                "window.FootyPassAndPlay.getState().players[1].lives]"
            )
            self.assertEqual(p1_lives, p2_lives - 1)

            # Timer resets for Sam's turn without urgent class
            expect(timer_badge).to_have_attribute("data-seconds", "15", timeout=5000)
            expect(timer_badge).not_to_have_class(re.compile(r"\bis-urgent\b"), timeout=5000)

            guard.assert_no_errors(context="pass_and_play shot clock virtual clock")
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
                    page.locator("#fa-pnp-end-btn").click()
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
                    page.locator("#fa-pnp-end-btn").click()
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
            page.locator("#fa-pnp-end-btn").click()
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
            page.locator("#fa-pnp-end-btn").click()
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

            page.locator("#fa-pnp-end-btn").click()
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


if __name__ == "__main__":
    unittest.main()

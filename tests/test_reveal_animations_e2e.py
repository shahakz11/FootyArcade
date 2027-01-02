"""Playwright mobile (390x844) regression tests for per-turn reveal animations.

Covers all four daily engines fixed to use shared ``.fa-reveal-*`` utilities:
- Transfer Destination: computed ``box-shadow`` progression across ``fa-reveal-glow``
  keyframes on both normal solves and VAR approvals.
- Player Chain: ``fa-reveal-slot fa-reveal-glow`` applied only to the newly solved
  step, leaving earlier solved nodes static and avoiding replay on reload.
- Lin'em Up: ``fa-reveal-slot`` applied only to the newly revealed hint slot (prior
  hints stay static on subsequent renders), and ``fa-reveal-slot fa-reveal-glow``
  applied to newly solved starters without replaying on reload.
- Teammates: ``fa-reveal-slot`` re-triggered on ``#active-round-card`` during active
  round transitions (guess and skip) while preserving progress bar reveals and
  avoiding replay on initial load or reload.
- Reduced motion: all four modes report ``animationName: "none"`` under
  ``prefers-reduced-motion: reduce``.
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from playwright.sync_api import Page, Route, expect

from tests._playwright_e2e_helpers import REPO_ROOT, PlaywrightE2ETestCase

MOBILE_VIEWPORT = {"width": 390, "height": 844}


def _resolve_player_chain_valid_names(page: Page, step_idx: int) -> list[str]:
    """Resolve valid non-target player names for a given Player Chain step."""
    info = page.evaluate(
        """(idx) => {
            const step = DAILY_CHAIN_GAME.steps[idx];
            const deltas = step.valid_id_deltas || [];
            let acc = 0;
            const ids = [];
            for (const d of deltas) {
                acc += d;
                ids.push(String(acc));
            }
            return {
                target: DAILY_CHAIN_GAME.target_player || '',
                valid_players: step.valid_players || [],
                ids,
            };
        }""",
        step_idx,
    )
    target_norm = (info["target"] or "").strip().lower()
    results: list[str] = []
    for entry in info["valid_players"]:
        name = entry if isinstance(entry, str) else (entry.get("name") or entry.get("Name") or "")
        if name and name.strip().lower() != target_norm:
            results.append(name)
            if len(results) >= 3:
                return results
    id_set = set(info["ids"])
    if id_set:
        players_path = Path(REPO_ROOT) / "all_players.json"
        with players_path.open(encoding="utf-8") as fh:
            for row in json.load(fh):
                pid = str(row.get("player_id", ""))
                name = row.get("Name") or ""
                if pid in id_set and name and name.strip().lower() != target_norm:
                    results.append(name)
                    if len(results) >= 3:
                        return results
    return results


def _sample_box_shadow_series(page: Page, selector: str) -> dict[str, object]:
    """Sample computed animationName and boxShadow across fa-reveal-glow keyframes."""
    return page.evaluate(
        """(sel) => new Promise((resolve) => {
            const el = document.querySelector(sel);
            if (!el) {
                resolve({ found: false, anims: [], shadows: [] });
                return;
            }
            const anims = [];
            const shadows = [];
            const capture = () => {
                const cs = getComputedStyle(el);
                anims.push(cs.animationName);
                shadows.push(cs.boxShadow);
            };
            capture();
            const times = [90, 220, 320, 680];
            times.forEach((ms, i) => {
                setTimeout(() => {
                    capture();
                    if (i === times.length - 1) {
                        resolve({ found: true, className: el.className, anims, shadows });
                    }
                }, ms);
            });
        })""",
        selector,
    )


class TestRevealAnimationsE2E(PlaywrightE2ETestCase):
    """Regression suite for per-turn reveal motion across four daily engines."""

    def _dismiss_modals_and_consent(self, page: Page) -> None:
        page.add_init_script(
            """
            try {
                localStorage.setItem('footy_htp_seen_transfer_destination', '1');
                localStorage.setItem('footy_htp_seen_player_chain', '1');
                localStorage.setItem('footy_htp_seen_linem_up', '1');
                localStorage.setItem('footy_htp_seen_teammates', '1');
                localStorage.setItem('footy_htp_seen_footy_grid', '1');
                localStorage.setItem('footy_htp_seen_career_flight', '1');
                localStorage.setItem(
                    'footy_consent_v1',
                    JSON.stringify({ essential: true, analytics: false, ads: false, ts: Date.now() })
                );
            } catch (e) {}
            """
        )

    def test_transfer_destination_box_shadow_progression_normal_and_var(self) -> None:
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        self._dismiss_modals_and_consent(page)

        def _approve_var(route: Route) -> None:
            route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"accepted": True, "reason": "Verified VAR approval"}),
            )

        page.route("**/macros/s/**", _approve_var)
        page.goto(self.url_for("games/transfer_destination.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#step-content-0")

        # 1. Normal solve on step 0
        club0 = page.evaluate("DAILY_DESTINATION_GAME.transfers[0].from_club_name")
        page.fill("#guess-input", club0)
        page.click("#submit-btn")

        normal_series = _sample_box_shadow_series(page, "#step-content-0")
        self.assertTrue(normal_series["found"])
        self.assertTrue(
            any("fa-reveal-glow" in a for a in normal_series["anims"]),
            f"Expected fa-reveal-glow in animationName series, got {normal_series['anims']}",
        )
        unique_shadows = set(normal_series["shadows"])
        self.assertGreater(
            len(unique_shadows),
            1,
            f"Expected box-shadow to progress across fa-reveal-glow keyframes, got {normal_series['shadows']}",
        )

        # 2. VAR approval on step 1
        club1 = page.evaluate("DAILY_DESTINATION_GAME.transfers[1].from_club_name")
        wrong_club = "Arsenal" if "arsenal" not in club1.lower() else "Chelsea"
        page.fill("#guess-input", wrong_club)
        page.click("#submit-btn")

        var_btn = page.locator("#fa-feedback-var-btn")
        expect(var_btn).to_be_visible(timeout=5000)
        var_btn.click()

        page.wait_for_function(
            """() => {
                const el = document.getElementById('step-content-1');
                return el && el.classList.contains('fa-reveal-glow');
            }""",
            timeout=5000,
        )
        var_series = _sample_box_shadow_series(page, "#step-content-1")
        self.assertTrue(var_series["found"])
        self.assertTrue(
            any("fa-reveal-glow" in a for a in var_series["anims"]),
            f"Expected fa-reveal-glow after VAR approval, got {var_series['anims']}",
        )
        self.assertGreater(
            len(set(var_series["shadows"])),
            1,
            f"Expected box-shadow progression on VAR approval, got {var_series['shadows']}",
        )
        guard.assert_no_errors()

    def test_player_chain_step_reveal_and_no_reload_replay(self) -> None:
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/player_chain.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#chain-node-0")

        step0_candidates = _resolve_player_chain_valid_names(page, 0)
        step1_candidates = _resolve_player_chain_valid_names(page, 1)
        self.assertTrue(step0_candidates, "Expected at least one valid player for step 0")
        self.assertTrue(step1_candidates, "Expected at least one valid player for step 1")

        p0 = step0_candidates[0]
        p1 = next((c for c in step1_candidates if c.lower() != p0.lower()), step1_candidates[0])

        # Solve step 0
        page.fill("#guess-input", p0)
        page.click("#submit-btn")
        page.wait_for_function(
            """() => {
                const n0 = document.getElementById('chain-node-0');
                return n0 && n0.classList.contains('fa-reveal-slot');
            }""",
            timeout=5000,
        )
        node0_state = page.evaluate(
            """() => {
                const el = document.getElementById('chain-node-0');
                const cs = getComputedStyle(el);
                return { cls: el.className, anim: cs.animationName };
            }"""
        )
        self.assertIn("fa-reveal-slot", node0_state["cls"])
        self.assertIn("fa-reveal-glow", node0_state["cls"])
        self.assertIn("fa-reveal", node0_state["anim"])
        self.assertIn("fa-reveal-glow", node0_state["anim"])

        # Solve step 1: node 1 animates, earlier node 0 stays static
        page.fill("#guess-input", p1)
        page.click("#submit-btn")
        page.wait_for_function(
            """() => {
                const n1 = document.getElementById('chain-node-1');
                return n1 && n1.classList.contains('fa-reveal-slot');
            }""",
            timeout=5000,
        )
        both_nodes = page.evaluate(
            """() => {
                const n0 = document.getElementById('chain-node-0');
                const n1 = document.getElementById('chain-node-1');
                return {
                    n0Cls: n0.className,
                    n0Anim: getComputedStyle(n0).animationName,
                    n1Cls: n1.className,
                    n1Anim: getComputedStyle(n1).animationName,
                };
            }"""
        )
        self.assertNotIn("fa-reveal-slot", both_nodes["n0Cls"])
        self.assertNotIn("fa-reveal-glow", both_nodes["n0Cls"])
        self.assertEqual(both_nodes["n0Anim"], "none")
        self.assertIn("fa-reveal-slot", both_nodes["n1Cls"])
        self.assertIn("fa-reveal-glow", both_nodes["n1Cls"])
        self.assertIn("fa-reveal-glow", both_nodes["n1Anim"])

        # Reload: restored progress must not replay reveal animations
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#chain-node-0")
        restored = page.evaluate(
            """() => [0, 1].map((i) => {
                const el = document.getElementById(`chain-node-${i}`);
                return { cls: el.className, anim: getComputedStyle(el).animationName };
            })"""
        )
        for idx, state in enumerate(restored):
            self.assertNotIn("fa-reveal-slot", state["cls"], f"Node {idx} replayed on reload")
            self.assertEqual(state["anim"], "none", f"Node {idx} animated on reload")
        guard.assert_no_errors()

    def test_linem_up_hint_non_refire_and_solved_starter_reveal(self) -> None:
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/linem_up.html"), wait_until="domcontentloaded")
        page.wait_for_selector(".slot-hint-btn")

        # 1. Click first hint button
        first_btn = page.locator(".slot-hint-btn").first
        first_pid = first_btn.locator("xpath=ancestor::*[@data-player-id][1]").get_attribute(
            "data-player-id"
        )
        self.assertTrue(first_pid)
        first_btn.click()

        first_hint = page.evaluate(
            """(pid) => {
                const card = document.querySelector(`[data-player-id="${pid}"]`);
                const revealEl = card.querySelector('.fa-reveal-slot');
                return {
                    hasLegacyFlip: !!card.querySelector('.animate-slot-flip'),
                    hasReveal: !!revealEl,
                    anim: revealEl ? getComputedStyle(revealEl).animationName : 'none',
                };
            }""",
            first_pid,
        )
        self.assertFalse(first_hint["hasLegacyFlip"])
        self.assertTrue(first_hint["hasReveal"])
        self.assertIn("fa-reveal", first_hint["anim"])

        # 2. Click second hint button -> first hint must NOT re-animate
        second_btn = page.locator(".slot-hint-btn").first
        second_pid = second_btn.locator("xpath=ancestor::*[@data-player-id][1]").get_attribute(
            "data-player-id"
        )
        self.assertTrue(second_pid)
        self.assertNotEqual(first_pid, second_pid)
        second_btn.click()

        second_hint = page.evaluate(
            """([pid1, pid2]) => {
                const c1 = document.querySelector(`[data-player-id="${pid1}"]`);
                const c2 = document.querySelector(`[data-player-id="${pid2}"]`);
                const r1 = c1.querySelector('.fa-reveal-slot, .animate-slot-flip');
                const r2 = c2.querySelector('.fa-reveal-slot');
                return {
                    firstReAnimated: !!r1,
                    secondAnimated: !!r2,
                    secondAnim: r2 ? getComputedStyle(r2).animationName : 'none',
                };
            }""",
            [first_pid, second_pid],
        )
        self.assertFalse(
            second_hint["firstReAnimated"],
            "Previously revealed Lin'em Up hint must stay static when unlocking another hint",
        )
        self.assertTrue(second_hint["secondAnimated"])
        self.assertIn("fa-reveal", second_hint["secondAnim"])

        # 3. Solve a missing starter -> card gets fa-reveal-slot fa-reveal-glow
        missing_starter = page.evaluate(
            """() => {
                const all = (DAILY_LINEMUP_GAME.home_lineup || []).concat(
                    DAILY_LINEMUP_GAME.away_lineup || []
                );
                const target = all.find((p) => p.is_hidden);
                return target ? { id: String(target.player_id), name: target.player_name } : null;
            }"""
        )
        self.assertIsNotNone(missing_starter)
        page.fill("#guess-input", missing_starter["name"])
        page.click("#submit-btn")

        solved_card = page.evaluate(
            """(pid) => {
                const card = document.querySelector(`[data-player-id="${pid}"]`);
                const cs = getComputedStyle(card);
                return { cls: card.className, anim: cs.animationName };
            }""",
            missing_starter["id"],
        )
        self.assertIn("fa-reveal-slot", solved_card["cls"])
        self.assertIn("fa-reveal-glow", solved_card["cls"])
        self.assertNotIn("animate-slot-flip", solved_card["cls"])
        self.assertIn("fa-reveal", solved_card["anim"])
        self.assertIn("fa-reveal-glow", solved_card["anim"])

        # 4. Reload: restored hints and solved starter must not replay
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector(f'[data-player-id="{missing_starter["id"]}"]')
        reloaded = page.evaluate(
            """() => ({
                anyReveal: document.querySelectorAll('.fa-reveal-slot, .fa-reveal-glow').length,
            })"""
        )
        self.assertEqual(reloaded["anyReveal"], 0)
        guard.assert_no_errors()

    def test_teammates_active_card_reveal_on_guess_and_skip(self) -> None:
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/teammates.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#active-round-card")

        # Initial load must not animate #active-round-card
        initial = page.evaluate(
            """() => {
                const el = document.getElementById('active-round-card');
                return { cls: el.className, anim: getComputedStyle(el).animationName };
            }"""
        )
        self.assertNotIn("fa-reveal-slot", initial["cls"])
        self.assertEqual(initial["anim"], "none")

        # Round 1 correct guess -> #active-round-card animates + progress bar segment 0 pulses
        r1_name = page.evaluate("TEAMMATES_DATA.teammates[0].name")
        page.fill("#guess-input", r1_name)
        page.click("#submit-btn")

        after_guess = page.evaluate(
            """() => {
                const card = document.getElementById('active-round-card');
                const seg0 = document.querySelector('#round-progress-bar > div');
                return {
                    cardCls: card.className,
                    cardAnim: getComputedStyle(card).animationName,
                    seg0Cls: seg0 ? seg0.className : '',
                    seg0Anim: seg0 ? getComputedStyle(seg0).animationName : 'none',
                };
            }"""
        )
        self.assertIn("fa-reveal-slot", after_guess["cardCls"])
        self.assertIn("fa-reveal", after_guess["cardAnim"])
        self.assertIn("fa-reveal-slot", after_guess["seg0Cls"])
        self.assertIn("fa-reveal-glow", after_guess["seg0Cls"])
        self.assertIn("fa-reveal-glow", after_guess["seg0Anim"])

        # Wait for cleanup, then skip round 2 -> #active-round-card re-triggers cleanly
        page.wait_for_function(
            "() => !document.getElementById('active-round-card').classList.contains('fa-reveal-slot')",
            timeout=2000,
        )
        page.click("#skip-btn")
        after_skip = page.evaluate(
            """() => {
                const card = document.getElementById('active-round-card');
                return { cls: card.className, anim: getComputedStyle(card).animationName };
            }"""
        )
        self.assertIn("fa-reveal-slot", after_skip["cls"])
        self.assertIn("fa-reveal", after_skip["anim"])

        # Reload: restored active round card must stay static
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#active-round-card")
        reloaded = page.evaluate(
            """() => {
                const card = document.getElementById('active-round-card');
                return { cls: card.className, anim: getComputedStyle(card).animationName };
            }"""
        )
        self.assertNotIn("fa-reveal-slot", reloaded["cls"])
        self.assertEqual(reloaded["anim"], "none")
        guard.assert_no_errors()

    def test_reduced_motion_suppresses_all_four_modes(self) -> None:
        # 1. Transfer Destination
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        page.emulate_media(reduced_motion="reduce")
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/transfer_destination.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#step-content-0")
        club0 = page.evaluate("DAILY_DESTINATION_GAME.transfers[0].from_club_name")
        page.fill("#guess-input", club0)
        page.click("#submit-btn")
        td_anim = page.evaluate(
            "getComputedStyle(document.getElementById('step-content-0')).animationName"
        )
        self.assertEqual(td_anim, "none")
        guard.assert_no_errors()

        # 2. Player Chain
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        page.emulate_media(reduced_motion="reduce")
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/player_chain.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#chain-node-0")
        p0 = _resolve_player_chain_valid_names(page, 0)[0]
        page.fill("#guess-input", p0)
        page.click("#submit-btn")
        pc_anim = page.evaluate(
            "getComputedStyle(document.getElementById('chain-node-0')).animationName"
        )
        self.assertEqual(pc_anim, "none")
        guard.assert_no_errors()

        # 3. Lin'em Up
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        page.emulate_media(reduced_motion="reduce")
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/linem_up.html"), wait_until="domcontentloaded")
        page.wait_for_selector(".slot-hint-btn")
        first_btn = page.locator(".slot-hint-btn").first
        first_pid = first_btn.locator("xpath=ancestor::*[@data-player-id][1]").get_attribute(
            "data-player-id"
        )
        first_btn.click()
        lu_anim = page.evaluate(
            """(pid) => {
                const el = document.querySelector(`[data-player-id="${pid}"] .fa-reveal-slot`);
                return el ? getComputedStyle(el).animationName : 'none';
            }""",
            first_pid,
        )
        self.assertEqual(lu_anim, "none")
        guard.assert_no_errors()

        # 4. Teammates
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        page.emulate_media(reduced_motion="reduce")
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/teammates.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#active-round-card")
        r1_name = page.evaluate("TEAMMATES_DATA.teammates[0].name")
        page.fill("#guess-input", r1_name)
        page.click("#submit-btn")
        tm_anim = page.evaluate(
            "getComputedStyle(document.getElementById('active-round-card')).animationName"
        )
        self.assertEqual(tm_anim, "none")
        guard.assert_no_errors()

    def test_footy_grid_reveal_reload_reduced_motion_and_320px_headers(self) -> None:
        # 1. Live solve applies fa-reveal-slot + fa-reveal-glow only to newly solved cell
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/footy_grid.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#fg-cell-0")

        p0 = page.evaluate("DAILY_FOOTYGRID_GAME.cells[0].top[0]")
        page.click("#fg-cell-0")
        page.fill("#guess-input", p0)
        page.wait_for_selector('#autocomplete-list [role="option"]:not([aria-disabled="true"])')
        page.locator('#autocomplete-list [role="option"]:not([aria-disabled="true"])').first.click()
        page.click("#submit-btn")

        cell0_cls = page.evaluate("document.getElementById('fg-cell-0').className")
        self.assertIn("fa-reveal-slot", cell0_cls)
        self.assertIn("fa-reveal-glow", cell0_cls)

        # Reload should NOT replay reveal classes
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#fg-cell-0")
        reloaded_cls = page.evaluate("document.getElementById('fg-cell-0').className")
        self.assertNotIn("fa-reveal-slot", reloaded_cls)
        self.assertNotIn("fa-reveal-glow", reloaded_cls)
        guard.assert_no_errors()

        # 2. Reduced motion reports animationName == 'none'
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        page.emulate_media(reduced_motion="reduce")
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/footy_grid.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#fg-cell-0")
        p0 = page.evaluate("DAILY_FOOTYGRID_GAME.cells[0].top[0]")
        page.click("#fg-cell-0")
        page.fill("#guess-input", p0)
        page.wait_for_selector('#autocomplete-list [role="option"]:not([aria-disabled="true"])')
        page.locator('#autocomplete-list [role="option"]:not([aria-disabled="true"])').first.click()
        page.click("#submit-btn")
        rm_anim = page.evaluate(
            "getComputedStyle(document.getElementById('fg-cell-0')).animationName"
        )
        self.assertEqual(rm_anim, "none")
        guard.assert_no_errors()

        # 3. 320x640 zero horizontal clipping across EN/ES/PT for 11-12 char labels
        for route in (
            "games/footy_grid.html",
            "es/games/footy_grid.html",
            "pt/games/footy_grid.html",
        ):
            page, guard = self.open_isolated_page(viewport={"width": 320, "height": 640})
            self._dismiss_modals_and_consent(page)
            page.goto(self.url_for(route), wait_until="domcontentloaded")
            page.wait_for_selector(".fg-axis-header")
            page.evaluate(
                """() => {
                    const labels = ['Tottenham', 'Libertadores', 'Netherlands', 'Switzerland', 'Galatasaray', 'Brasileirão'];
                    document.querySelectorAll('.fg-axis-header .fg-axis-label').forEach((el, i) => {
                        if (labels[i]) el.textContent = labels[i];
                    });
                }"""
            )
            clipped = page.evaluate(
                """() => Array.from(document.querySelectorAll('.fg-axis-header'))
                    .filter((h) => h.scrollWidth > h.clientWidth)
                    .map((h) => ({ text: h.textContent, scrollW: h.scrollWidth, clientW: h.clientWidth }))"""
            )
            self.assertEqual(
                clipped, [], f"Clipped .fg-axis-header at 320x640 on {route}: {clipped}"
            )
            guard.assert_no_errors()

    def test_career_flight_reveal_reload_and_reduced_motion(self) -> None:
        # 1. Miss unlocks leg with fa-reveal-slot; win reveals hero with fa-reveal-hero
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/career_flight.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#flight-legs-container [data-leg-index='0']")

        target = page.evaluate("DAILY_CAREER_FLIGHT_GAME.player_name")
        wrong_query = "Lionel Messi" if "messi" not in target.lower() else "Cristiano Ronaldo"
        page.fill("#guess-input", wrong_query)
        page.wait_for_selector("#autocomplete-list > *")
        page.click("#autocomplete-list > *:first-child")
        page.click("#submit-btn")

        leg1_cls = page.evaluate(
            "document.querySelector(\"#flight-legs-container [data-leg-index='1']\")?.className || ''"
        )
        self.assertIn("fa-reveal-slot", leg1_cls)

        # Reload in-progress should NOT replay fa-reveal-slot
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#flight-legs-container [data-leg-index='1']")
        reloaded_leg_cls = page.evaluate(
            "document.querySelector(\"#flight-legs-container [data-leg-index='1']\")?.className || ''"
        )
        self.assertNotIn("fa-reveal-slot", reloaded_leg_cls)

        # Win reveals #mystery-player-display with fa-reveal-hero
        page.fill("#guess-input", target)
        page.wait_for_selector("#autocomplete-list > *")
        page.click("#autocomplete-list > *:first-child")
        page.click("#submit-btn")
        hero_cls = page.evaluate(
            "document.getElementById('mystery-player-display')?.className || ''"
        )
        self.assertIn("fa-reveal-hero", hero_cls)

        # Reload completed should NOT replay fa-reveal-hero
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("#mystery-player-display")
        reloaded_hero_cls = page.evaluate(
            "document.getElementById('mystery-player-display')?.className || ''"
        )
        self.assertNotIn("fa-reveal-hero", reloaded_hero_cls)
        guard.assert_no_errors()

        # 2. Reduced motion reports animationName == 'none'
        page, guard = self.open_isolated_page(viewport=MOBILE_VIEWPORT)
        page.emulate_media(reduced_motion="reduce")
        self._dismiss_modals_and_consent(page)
        page.goto(self.url_for("games/career_flight.html"), wait_until="domcontentloaded")
        page.wait_for_selector("#flight-legs-container [data-leg-index='0']")
        page.fill("#guess-input", wrong_query)
        page.wait_for_selector("#autocomplete-list > *")
        page.click("#autocomplete-list > *:first-child")
        page.click("#submit-btn")
        rm_leg_anim = page.evaluate(
            "getComputedStyle(document.querySelector(\"#flight-legs-container [data-leg-index='1']\")).animationName"
        )
        self.assertEqual(rm_leg_anim, "none")
        guard.assert_no_errors()


if __name__ == "__main__":
    unittest.main()

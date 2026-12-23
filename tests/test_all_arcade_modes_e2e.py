"""Parameterized Playwright E2E behavioral matrix for all 10 uncovered Arcade modes.

Covers all 10 active Arcade modes outside ``test_played_with_e2e.py`` and
``test_teammates_e2e.py`` across both English (``/games/<mode>.html``) and
Spanish (``/es/games/<mode>.html``) routes using one shared local HTTP server
and one shared headless Chromium browser per test class.
"""

from __future__ import annotations

import json
import unittest
from dataclasses import dataclass
from typing import Literal

from playwright.sync_api import Page, expect

from tests._playwright_e2e_helpers import (
    REPO_ROOT,
    PlaywrightE2ETestCase,
    create_isolated_page,
)

GAMES_JSON_PATH = REPO_ROOT / "games.json"

EXISTING_E2E_MODES: dict[str, str] = {
    "played_with": "tests/test_played_with_e2e.py",
    "teammates": "tests/test_teammates_e2e.py",
}

PLAYER_CANDIDATE_QUERIES: tuple[str, ...] = (
    "Messi",
    "Modric",
    "Benzema",
    "Buffon",
    "Iniesta",
    "Casillas",
    "Pirlo",
    "Neuer",
)

CLUB_CANDIDATE_QUERIES: tuple[str, ...] = (
    "Arsenal",
    "Ajax",
    "Porto",
    "Benfica",
    "Celtic",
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


@dataclass(frozen=True)
class ModeMatrixSpec:
    """Behavioral E2E specification for one Arcade game mode."""

    mode_id: str
    board_selector: str
    min_board_items: int
    interaction: Literal["player_autocomplete", "club_autocomplete", "more_or_less"]
    avoid_answer_expr: str | None = None


MATRIX_MODE_SPECS: tuple[ModeMatrixSpec, ...] = (
    ModeMatrixSpec(
        mode_id="top_transfers",
        board_selector="#table-body tr",
        min_board_items=10,
        interaction="player_autocomplete",
    ),
    ModeMatrixSpec(
        mode_id="top_scorers",
        board_selector="#table-body tr",
        min_board_items=10,
        interaction="player_autocomplete",
    ),
    ModeMatrixSpec(
        mode_id="transfer_destination",
        board_selector="#timeline-container > *",
        min_board_items=1,
        interaction="club_autocomplete",
    ),
    ModeMatrixSpec(
        mode_id="club_connect",
        board_selector="#cards-grid > *",
        min_board_items=5,
        interaction="club_autocomplete",
        avoid_answer_expr=(
            "typeof DAILY_CLUBCONNECT_GAME !== 'undefined' && DAILY_CLUBCONNECT_GAME"
            " ? (DAILY_CLUBCONNECT_GAME.club || '') : ''"
        ),
    ),
    ModeMatrixSpec(
        mode_id="player_chain",
        board_selector="#chain-steps-container > *",
        min_board_items=1,
        interaction="player_autocomplete",
        avoid_answer_expr=(
            "typeof DAILY_CHAIN_GAME !== 'undefined' && DAILY_CHAIN_GAME"
            " ? (DAILY_CHAIN_GAME.mystery_player || '') : ''"
        ),
    ),
    ModeMatrixSpec(
        mode_id="passport_fc",
        board_selector="#ladder-steps-container > *",
        min_board_items=4,
        interaction="player_autocomplete",
    ),
    ModeMatrixSpec(
        mode_id="this_and_that",
        board_selector="#answers-grid > *",
        min_board_items=1,
        interaction="player_autocomplete",
    ),
    ModeMatrixSpec(
        mode_id="anyone_but",
        board_selector="#tables-container > *",
        min_board_items=3,
        interaction="player_autocomplete",
        avoid_answer_expr=(
            "typeof DAILY_ANYONEBUT_GAME !== 'undefined' && DAILY_ANYONEBUT_GAME"
            " ? (DAILY_ANYONEBUT_GAME.excluded_player || '') : ''"
        ),
    ),
    ModeMatrixSpec(
        mode_id="linem_up",
        board_selector="#home-pitch-board > *, #away-pitch-board > *",
        min_board_items=2,
        interaction="player_autocomplete",
    ),
    ModeMatrixSpec(
        mode_id="more_or_less",
        board_selector="#anchor-card, #challenger-card",
        min_board_items=2,
        interaction="more_or_less",
    ),
)


def _load_games_registry() -> list[dict]:
    return json.loads(GAMES_JSON_PATH.read_text(encoding="utf-8"))


def _pick_safe_query(page: Page, spec: ModeMatrixSpec) -> str:
    """Return a deterministic autocomplete query that avoids instant-win/excluded answers."""
    candidates = (
        CLUB_CANDIDATE_QUERIES
        if spec.interaction == "club_autocomplete"
        else PLAYER_CANDIDATE_QUERIES
    )
    avoid_lower = ""
    if spec.avoid_answer_expr:
        raw_avoid = page.evaluate(f"() => {spec.avoid_answer_expr}")
        if isinstance(raw_avoid, str):
            avoid_lower = raw_avoid.strip().lower()

    for query in candidates:
        if not avoid_lower or query.lower() not in avoid_lower:
            return query
    return candidates[-1]


def _read_mode_storage_snapshot(page: Page, storage_key: str) -> dict[str, str]:
    """Return all localStorage entries whose key belongs to the active mode."""
    return page.evaluate(
        """(prefix) => {
            const out = {};
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (!k) continue;
                if (k === prefix || k.startsWith(prefix + '_') || k.startsWith(prefix + ':')) {
                    if (k.endsWith('_htp_seen')) continue;
                    const v = localStorage.getItem(k);
                    if (v !== null && v !== '' && v !== '{}') {
                        out[k] = v;
                    }
                }
            }
            return out;
        }""",
        storage_key,
    )


def _submit_autocomplete_guess(page: Page, query: str) -> None:
    """Type *query* into #guess-input, select the first autocomplete option, and submit."""
    guess_input = page.locator("#guess-input")
    expect(guess_input).to_be_visible(timeout=5000)
    guess_input.fill("")
    guess_input.fill(query)

    dropdown_items = page.locator("#autocomplete-list > *")
    expect(dropdown_items.first).to_be_visible(timeout=5000)
    dropdown_items.first.click()

    submit_btn = page.locator("#submit-btn")
    if (
        submit_btn.count() > 0
        and submit_btn.is_visible()
        and submit_btn.is_enabled()
        and guess_input.input_value().strip() != ""
        and not page.locator("#result-modal").is_visible()
    ):
        submit_btn.click()


class TestAllArcadeModesE2E(PlaywrightE2ETestCase):
    """Parameterized Playwright E2E coverage for all 10 uncovered Arcade modes."""

    def test_games_json_e2e_mode_parity(self) -> None:
        """Every active mode in games.json must be covered by this matrix or existing suites."""
        registry = _load_games_registry()
        active_ids = {entry["id"] for entry in registry}
        matrix_ids = {spec.mode_id for spec in MATRIX_MODE_SPECS}
        existing_ids = set(EXISTING_E2E_MODES.keys())

        overlap = matrix_ids & existing_ids
        self.assertFalse(
            overlap,
            f"Modes duplicated between matrix and existing E2E suites: {sorted(overlap)}",
        )

        for mode_id, rel_suite_path in EXISTING_E2E_MODES.items():
            suite_path = REPO_ROOT / rel_suite_path
            self.assertTrue(
                suite_path.is_file(),
                f"Expected existing E2E suite {rel_suite_path} for mode {mode_id!r}",
            )

        covered_ids = matrix_ids | existing_ids
        uncovered = active_ids - covered_ids
        stale = covered_ids - active_ids
        self.assertFalse(
            uncovered,
            f"Active modes in games.json missing Playwright E2E coverage: {sorted(uncovered)}",
        )
        self.assertFalse(
            stale,
            f"E2E coverage references modes not present in games.json: {sorted(stale)}",
        )

    def test_all_ten_modes_en_and_es_lifecycle(self) -> None:
        """Run boot, HTP dismissal, interaction, reload restore, and Give Up on 10 modes x 2 locales."""
        registry_by_id = {entry["id"]: entry for entry in _load_games_registry()}

        for spec in MATRIX_MODE_SPECS:
            entry = registry_by_id[spec.mode_id]
            storage_key = entry["storageKey"]
            initial_lives = int(entry.get("initialLives", 0))
            locale_routes = (
                ("en", entry["link"]),
                ("es", entry["link_es"]),
            )

            for locale, route in locale_routes:
                with self.subTest(mode=spec.mode_id, locale=locale):
                    context, page, guard = create_isolated_page(
                        self.browser,
                        viewport={"width": 1280, "height": 800},
                    )
                    try:
                        context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                        self._run_mode_lifecycle(
                            page=page,
                            spec=spec,
                            locale=locale,
                            route=route,
                            storage_key=storage_key,
                            initial_lives=initial_lives,
                        )
                        guard.assert_no_errors(context=f"{spec.mode_id} [{locale}]")
                    finally:
                        context.close()

    def _run_mode_lifecycle(
        self,
        *,
        page: Page,
        spec: ModeMatrixSpec,
        locale: str,
        route: str,
        storage_key: str,
        initial_lives: int,
    ) -> None:
        # Stage 1: Clean boot with #puzzle-badge and visible board items
        page.goto(self.url_for(route), wait_until="domcontentloaded")
        puzzle_badge = page.locator("#puzzle-badge")
        expect(puzzle_badge).to_be_visible(timeout=10000)
        expect(puzzle_badge).to_contain_text("#", timeout=10000)

        page.wait_for_function(
            """([selector, minCount]) => document.querySelectorAll(selector).length >= minCount""",
            arg=[spec.board_selector, spec.min_board_items],
            timeout=10000,
        )
        board_count = page.locator(spec.board_selector).count()
        self.assertGreaterEqual(
            board_count,
            spec.min_board_items,
            f"{spec.mode_id} [{locale}] expected >= {spec.min_board_items} board items "
            f"for {spec.board_selector!r}, got {board_count}",
        )

        # Stage 2: #how-to-play-modal dismissal
        htp_modal = page.locator("#how-to-play-modal")
        expect(htp_modal).to_be_visible(timeout=5000)
        page.locator("#close-how-to-play-btn2").click()
        expect(htp_modal).to_be_hidden(timeout=3000)

        # Stage 3: Mode-specific interaction & localStorage persistence
        if spec.interaction == "more_or_less":
            btn_more = page.locator("#btn-more")
            expect(btn_more).to_be_visible(timeout=5000)
            btn_more.click()
        else:
            query = _pick_safe_query(page, spec)
            _submit_autocomplete_guess(page, query)

        # Wait for progress to be persisted into localStorage
        page.wait_for_function(
            """(prefix) => {
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (!k || k.endsWith('_htp_seen')) continue;
                    if (k === prefix || k.startsWith(prefix + '_') || k.startsWith(prefix + ':')) {
                        const v = localStorage.getItem(k);
                        if (v && v !== '{}' && v !== 'null') return true;
                    }
                }
                return false;
            }""",
            arg=storage_key,
            timeout=10000,
        )
        # For more_or_less, wait for the reveal animation to advance to round 2 before reload
        if spec.interaction == "more_or_less":
            page.wait_for_function(
                r"""() => {
                    const labelEl = document.getElementById('round-counter-label');
                    const labelText = labelEl ? labelEl.textContent.trim() : '';
                    const roundMatch = labelText.match(/(\d+)\s*\//);
                    return Boolean(roundMatch && parseInt(roundMatch[1], 10) > 1);
                }""",
                timeout=10000,
            )

        storage_before_reload = _read_mode_storage_snapshot(page, storage_key)
        self.assertTrue(
            storage_before_reload,
            f"{spec.mode_id} [{locale}] did not persist progress under {storage_key!r}",
        )
        lives_before_reload = page.locator("#lives-counter").inner_text().strip()
        round_before_reload = (
            (page.locator("#round-counter-label").text_content() or "").strip()
            if spec.interaction == "more_or_less"
            else None
        )

        # Stage 4: Reload restoration from localStorage
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)
        expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

        storage_after_reload = _read_mode_storage_snapshot(page, storage_key)
        self.assertTrue(
            storage_after_reload,
            f"{spec.mode_id} [{locale}] lost localStorage progress after reload",
        )
        if lives_before_reload.isdigit() and int(lives_before_reload) < initial_lives:
            expect(page.locator("#lives-counter")).to_have_text(
                lives_before_reload,
                timeout=5000,
            )
        if round_before_reload is not None:
            expect(page.locator("#round-counter-label")).to_have_text(
                round_before_reload,
                timeout=5000,
            )

        # Stage 5: Give Up confirmation showing end-game modal and share button
        give_up_btn = page.locator("#give-up-btn")
        expect(give_up_btn).to_be_visible(timeout=5000)
        give_up_btn.click()

        confirm_ok = page.locator("#fa-confirm-ok")
        expect(confirm_ok).to_be_visible(timeout=5000)
        confirm_ok.click()

        result_modal = page.locator("#result-modal")
        expect(result_modal).to_be_visible(timeout=5000)
        expect(page.locator("#modal-share-btn")).to_be_visible(timeout=5000)

        if spec.mode_id == "passport_fc":
            modal_title = page.locator("#modal-title").inner_text().strip()
            expected_title = "GAVE UP" if locale == "en" else "TE RENDISTE"
            forbidden_title = "OUT OF LIVES!" if locale == "en" else "¡SIN VIDAS!"
            self.assertEqual(
                modal_title,
                expected_title,
                f"passport_fc [{locale}] Give Up with remaining lives rendered {modal_title!r}",
            )
            self.assertNotEqual(modal_title, forbidden_title)

    def test_passport_fc_out_of_lives_shows_loss_title_in_en_and_es(self) -> None:
        """Exhausting all lives in passport_fc still displays OUT OF LIVES! / ¡SIN VIDAS!."""
        cases = (
            ("en", "games/passport_fc.html", "OUT OF LIVES!"),
            ("es", "es/games/passport_fc.html", "¡SIN VIDAS!"),
        )
        for locale, route, expected_title in cases:
            with self.subTest(locale=locale):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)
                    expect(page.locator("#how-to-play-modal")).to_be_visible(timeout=5000)
                    page.locator("#close-how-to-play-btn2").click()
                    expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

                    # Pick 5 players guaranteed not to be valid for step 0
                    wrong_players: list[str] = page.evaluate(
                        """() => {
                            const valid = new Set(
                                (DAILY_PASSPORT_GAME.steps[0].valid_players || [])
                                    .map((p) => String(p).trim().toLowerCase())
                            );
                            const candidates = [
                                'Lionel Messi',
                                'Cristiano Ronaldo',
                                'Luka Modric',
                                'Karim Benzema',
                                'Gianluigi Buffon',
                                'Manuel Neuer',
                                'Andrea Pirlo',
                                'Andres Iniesta',
                                'Iker Casillas',
                                'Zlatan Ibrahimovic',
                                'Robert Lewandowski',
                                'Mohamed Salah',
                            ];
                            return candidates
                                .filter((name) => !valid.has(name.toLowerCase()))
                                .slice(0, 5);
                        }"""
                    )
                    self.assertEqual(len(wrong_players), 5)

                    for idx, player_name in enumerate(wrong_players):
                        expected_lives = str(5 - (idx + 1))
                        _submit_autocomplete_guess(page, player_name)
                        expect(page.locator("#lives-counter")).to_have_text(
                            expected_lives,
                            timeout=5000,
                        )

                    # Final life with a VAR token opens an untimed FootyDialog prompt;
                    # activating End Match dismisses it and opens #result-modal.
                    var_prompt = page.locator('.fa-feedback-backdrop[data-var-defer="true"]')
                    expect(var_prompt).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-feedback-var-btn")).to_be_focused(timeout=5000)
                    page.locator("#fa-feedback-end-btn").click()
                    expect(var_prompt).to_be_hidden(timeout=5000)

                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#modal-title")).to_have_text(expected_title, timeout=5000)
                    expect(page.locator("#modal-share-btn")).to_be_visible(timeout=5000)
                    guard.assert_no_errors(context=f"passport_fc out-of-lives [{locale}]")
                finally:
                    context.close()

    def test_pass_and_play_hint_limit_and_reveal_turn_pass(self) -> None:
        """Pass & Play enforces 1 hint per player per round and passes turn on reveal."""
        context, page, guard = create_isolated_page(
            self.browser,
            viewport={"width": 1280, "height": 800},
        )
        try:
            context.add_init_script(
                COOKIE_CONSENT_INIT_SCRIPT
                + """
                try {
                    localStorage.setItem('footy_v2_top_transfers_htp_seen', '1');
                    localStorage.setItem('footy_v2_this_and_that_htp_seen', '1');
                    localStorage.setItem('footy_v2_passport_fc_htp_seen', '1');
                } catch (_) {}
                """
            )

            # 1. Top Transfers: per-player hint limit, reveal passes turn, rematch resets hints
            page.goto(
                self.url_for("games/top_transfers.html?mode=pass-and-play"),
                wait_until="domcontentloaded",
            )
            expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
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
            expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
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
            expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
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
        """All 6 Pass & Play modes rematch cleanly from default Current Puzzle in EN and ES with zero 404s or solo storage writes."""
        pnp_modes = (
            "this_and_that",
            "anyone_but",
            "passport_fc",
            "top_transfers",
            "top_scorers",
            "more_or_less",
        )
        htp_init = "".join(
            f"localStorage.setItem('footy_v2_{mode}_htp_seen', '1');\n" for mode in pnp_modes
        )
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
                context.add_init_script(
                    COOKIE_CONSENT_INIT_SCRIPT
                    + f"""
                    try {{
                        {htp_init}
                    }} catch (_) {{}}
                    """
                )

                for mode in pnp_modes:
                    with self.subTest(locale=locale, mode=mode):
                        page.goto(
                            self.url_for(f"{prefix}{mode}.html?mode=pass-and-play"),
                            wait_until="domcontentloaded",
                        )
                        expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)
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

                guard.assert_no_errors(
                    context=f"pass_and_play all 6 modes daily rematch [{locale}]"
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
                        + f"""
                        try {{
                            localStorage.setItem('footy_v2_{mode}_htp_seen', '1');
                        }} catch (_) {{}}
                        window.__faOpenedUrls = [];
                        window.__faCopiedTexts = [];
                        window.__faDownloadedFiles = [];
                        window.open = (url) => {{
                            window.__faOpenedUrls.push(String(url || ''));
                            return null;
                        }};
                        try {{
                            Object.defineProperty(navigator, 'clipboard', {{
                                configurable: true,
                                value: {{
                                    writeText: async (text) => {{
                                        window.__faCopiedTexts.push(String(text || ''));
                                    }},
                                }},
                            }});
                        }} catch (_) {{}}
                        const _origClick = HTMLAnchorElement.prototype.click;
                        HTMLAnchorElement.prototype.click = function (...args) {{
                            if (this.download) {{
                                window.__faDownloadedFiles.push(this.download);
                                return;
                            }}
                            return _origClick.apply(this, args);
                        }};
                        """
                    )

                    page.goto(self.url_for(rel_url), wait_until="networkidle")
                    expect(page.locator("#fa-pnp-setup-modal")).to_be_visible(timeout=10000)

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


if __name__ == "__main__":
    unittest.main()

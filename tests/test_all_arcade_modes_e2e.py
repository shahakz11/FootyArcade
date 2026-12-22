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


if __name__ == "__main__":
    unittest.main()

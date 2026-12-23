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
            " ? (DAILY_CHAIN_GAME.target_player || '') : ''"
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


DAILY_WIN_ENGINE_SPECS: tuple[tuple[str, str, str], ...] = (
    ("top_transfers", "MASTERMIND", "¡GENIO TOTAL!"),
    ("club_connect", "CONNECTED!", "¡CONECTADO!"),
    ("more_or_less", "MASTERMIND!", "¡GENIO TOTAL!"),
    ("transfer_destination", "CAREER SOLVED!", "¡TRAYECTORIA COMPLETADA!"),
    ("player_chain", "INSTANT WIN!", "¡VICTORIA DIRECTA!"),
    ("passport_fc", "LADDER CONQUERED!", "¡ESCALERA CONQUISTADA!"),
    ("linem_up", "LINEUPS COMPLETED!", "¡LÍNEAS COMPLETAS!"),
)

RESTORE_BOARD_CONTAINER: dict[str, str] = {
    "top_transfers": "#table-body",
    "top_scorers": "#table-body",
    "transfer_destination": "#timeline-container",
    "club_connect": "#cards-grid",
    "player_chain": "#chain-steps-container",
    "passport_fc": "#ladder-steps-container",
    "this_and_that": "#answers-grid",
    "anyone_but": "#tables-container",
    "linem_up": "#home-pitch-board",
    "more_or_less": "#anchor-card",
}


def _extract_live_puzzle_solution(page: Page, mode_id: str) -> dict:
    """Read deterministic solution data from the active mode's live runtime global."""
    return page.evaluate(
        """(modeId) => {
            if (modeId === 'top_transfers') {
                const g = typeof DAILY_TRANSFER_GAME !== 'undefined' ? DAILY_TRANSFER_GAME : null;
                return {
                    kind: 'guesses',
                    dedupe: true,
                    answers: ((g && g.transfers) || []).map((t) => t.player_name).filter(Boolean),
                };
            }
            if (modeId === 'top_scorers') {
                const g = typeof DAILY_SCORERS_GAME !== 'undefined' ? DAILY_SCORERS_GAME : null;
                return {
                    kind: 'guesses',
                    dedupe: true,
                    answers: ((g && g.scorers) || []).map((s) => s.player_name).filter(Boolean),
                };
            }
            if (modeId === 'club_connect') {
                const g = typeof DAILY_CLUBCONNECT_GAME !== 'undefined' ? DAILY_CLUBCONNECT_GAME : null;
                return {
                    kind: 'club_connect',
                    club: (g && g.club) || '',
                    players: ((g && g.players) || []).map((p) => p.player_name).filter(Boolean),
                };
            }
            if (modeId === 'more_or_less') {
                const g = typeof DAILY_MOREORLESS_GAME !== 'undefined' ? DAILY_MOREORLESS_GAME : null;
                const chain = ((g && g.chain) || []).map((item) => ({
                    name: item.name,
                    stat_value: item.stat_value,
                }));
                return {
                    kind: 'more_or_less',
                    total_rounds: (g && g.total_rounds) || Math.max(0, chain.length - 1),
                    chain,
                };
            }
            if (modeId === 'transfer_destination') {
                const g = typeof DAILY_DESTINATION_GAME !== 'undefined' ? DAILY_DESTINATION_GAME : null;
                return {
                    kind: 'guesses',
                    dedupe: false,
                    answers: ((g && g.transfers) || []).map((t) => t.from_club_name).filter(Boolean),
                };
            }
            if (modeId === 'player_chain') {
                const g = typeof DAILY_CHAIN_GAME !== 'undefined' ? DAILY_CHAIN_GAME : null;
                const step0 = (g && g.steps && g.steps[0]) || {};
                return {
                    kind: 'player_chain',
                    target_player: (g && g.target_player) || '',
                    step0_valid: (step0.valid_players || []).filter(Boolean),
                };
            }
            if (modeId === 'passport_fc') {
                const g = typeof DAILY_PASSPORT_GAME !== 'undefined' ? DAILY_PASSPORT_GAME : null;
                return {
                    kind: 'guesses',
                    dedupe: false,
                    answers: ((g && g.steps) || [])
                        .map((s) => (s.valid_players && s.valid_players[0]) || '')
                        .filter(Boolean),
                };
            }
            if (modeId === 'this_and_that') {
                const g = typeof DAILY_THISANDTHAT_GAME !== 'undefined' ? DAILY_THISANDTHAT_GAME : null;
                return {
                    kind: 'guesses',
                    dedupe: true,
                    answers: ((g && g.answer_names) || []).filter(Boolean),
                };
            }
            if (modeId === 'anyone_but') {
                const g = typeof DAILY_ANYONEBUT_GAME !== 'undefined' ? DAILY_ANYONEBUT_GAME : null;
                const answers = [];
                ((g && g.tables) || []).forEach((t) => {
                    (t.answers || []).forEach((a) => {
                        if (a) answers.push(a);
                    });
                });
                return { kind: 'guesses', dedupe: true, answers };
            }
            if (modeId === 'linem_up') {
                const g = typeof DAILY_LINEMUP_GAME !== 'undefined' ? DAILY_LINEMUP_GAME : null;
                const homeHidden = ((g && g.home_hidden_players) || []).filter(Boolean);
                const awayHidden = ((g && g.away_hidden_players) || []).filter(Boolean);
                return {
                    kind: 'guesses',
                    dedupe: true,
                    home_hidden: homeHidden,
                    away_hidden: awayHidden,
                    answers: homeHidden.concat(awayHidden),
                };
            }
            throw new Error(`Unsupported modeId for live puzzle extraction: ${modeId}`);
        }""",
        mode_id,
    )


def _submit_exact_answer(page: Page, answer: str) -> None:
    """Fill an exact answer into #guess-input and submit via #submit-btn."""
    guess_input = page.locator("#guess-input")
    expect(guess_input).to_be_visible(timeout=5000)
    guess_input.fill(answer)
    page.locator("#submit-btn").click()
    page.wait_for_function(
        """() => {
            const modal = document.getElementById('result-modal');
            if (modal && !modal.classList.contains('hidden') && modal.offsetParent !== null) {
                return true;
            }
            const input = document.getElementById('guess-input');
            return !input || input.value.trim() === '';
        }""",
        timeout=5000,
    )


def _solve_mode_to_win(page: Page, mode_id: str) -> dict:
    """Drive *mode_id* to a deterministic win using its live runtime global."""
    solution = _extract_live_puzzle_solution(page, mode_id)
    kind = solution["kind"]

    if kind == "club_connect":
        club = solution["club"]
        assert club, "DAILY_CLUBCONNECT_GAME.club must be populated"
        _submit_exact_answer(page, club)
    elif kind == "player_chain":
        target = solution["target_player"]
        assert target, "DAILY_CHAIN_GAME.target_player must be populated"
        _submit_exact_answer(page, target)
    elif kind == "more_or_less":
        chain = solution["chain"]
        total_rounds = int(solution["total_rounds"])
        assert len(chain) >= total_rounds + 1 and total_rounds > 0
        for round_idx in range(total_rounds):
            anchor_val = chain[round_idx]["stat_value"]
            challenger_val = chain[round_idx + 1]["stat_value"]
            btn_selector = "#btn-more" if challenger_val > anchor_val else "#btn-less"
            btn = page.locator(btn_selector)
            expect(btn).to_be_visible(timeout=5000)
            btn.click()
            if round_idx + 1 < total_rounds:
                expected_next_round = round_idx + 2
                page.wait_for_function(
                    r"""(targetRound) => {
                        const el = document.getElementById('round-counter-label');
                        const txt = el ? el.textContent.trim() : '';
                        const m = txt.match(/(\d+)\s*\//);
                        return Boolean(m && parseInt(m[1], 10) >= targetRound);
                    }""",
                    arg=expected_next_round,
                    timeout=5000,
                )
    elif kind == "guesses":
        answers = solution["answers"]
        assert answers, f"{mode_id} live global returned no answers"
        seen: set[str] = set()
        dedupe = bool(solution.get("dedupe"))
        for ans in answers:
            if page.locator("#result-modal").is_visible():
                break
            norm = str(ans).strip().lower()
            if dedupe and norm in seen:
                continue
            seen.add(norm)
            _submit_exact_answer(page, str(ans))
    else:
        raise ValueError(f"Unknown solution kind: {kind}")

    return solution


def _storage_has_won_true(storage_snapshot: dict[str, str]) -> bool:
    """Return True if any parsed mode localStorage entry records won=True."""
    for raw_val in storage_snapshot.values():
        try:
            parsed = json.loads(raw_val)
        except (TypeError, ValueError):
            continue
        if not isinstance(parsed, dict):
            continue
        if parsed.get("won") is True:
            return True
        history = parsed.get("history")
        if isinstance(history, dict):
            for entry in history.values():
                if isinstance(entry, dict) and entry.get("won") is True:
                    return True
    return False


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
        solution = _extract_live_puzzle_solution(page, spec.mode_id)
        restored_container_selector = RESTORE_BOARD_CONTAINER[spec.mode_id]
        expected_restored_text: str | None = None

        if spec.interaction == "more_or_less":
            chain = solution["chain"]
            btn_selector = (
                "#btn-more" if chain[1]["stat_value"] > chain[0]["stat_value"] else "#btn-less"
            )
            btn = page.locator(btn_selector)
            expect(btn).to_be_visible(timeout=5000)
            btn.click()
            expected_restored_text = chain[1]["name"]
        elif spec.mode_id == "club_connect":
            query = _pick_safe_query(page, spec)
            _submit_autocomplete_guess(page, query)
            if len(solution.get("players") or []) >= 2:
                expected_restored_text = solution["players"][1]
        elif spec.mode_id == "player_chain":
            target_lower = str(solution.get("target_player") or "").strip().lower()
            step0_non_target = next(
                (p for p in solution.get("step0_valid", []) if p.strip().lower() != target_lower),
                None,
            )
            if step0_non_target:
                _submit_exact_answer(page, step0_non_target)
                expected_restored_text = step0_non_target
            else:
                _submit_autocomplete_guess(page, _pick_safe_query(page, spec))
        elif spec.mode_id == "transfer_destination":
            answers = solution.get("answers") or []
            if len(answers) > 1:
                _submit_exact_answer(page, answers[0])
                expected_restored_text = answers[0]
            else:
                _submit_autocomplete_guess(page, _pick_safe_query(page, spec))
        elif spec.mode_id == "linem_up":
            home_hidden = solution.get("home_hidden") or []
            away_hidden = solution.get("away_hidden") or []
            if home_hidden:
                _submit_exact_answer(page, home_hidden[0])
                expected_restored_text = home_hidden[0]
                restored_container_selector = "#home-pitch-board"
            elif away_hidden:
                _submit_exact_answer(page, away_hidden[0])
                expected_restored_text = away_hidden[0]
                restored_container_selector = "#away-pitch-board"
            else:
                _submit_autocomplete_guess(page, _pick_safe_query(page, spec))
        else:
            answers = solution.get("answers") or []
            if len(answers) > 1:
                _submit_exact_answer(page, answers[0])
                expected_restored_text = answers[0]
            else:
                _submit_autocomplete_guess(page, _pick_safe_query(page, spec))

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

        if expected_restored_text:
            expect(page.locator(restored_container_selector)).to_contain_text(
                expected_restored_text,
                timeout=5000,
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

        # Stage 4: Reload restoration from localStorage (board DOM cells + counters)
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)
        expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

        storage_after_reload = _read_mode_storage_snapshot(page, storage_key)
        self.assertTrue(
            storage_after_reload,
            f"{spec.mode_id} [{locale}] lost localStorage progress after reload",
        )
        if expected_restored_text:
            expect(page.locator(restored_container_selector)).to_contain_text(
                expected_restored_text,
                timeout=5000,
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

    def test_daily_win_paths_en_and_es_across_engine_families(self) -> None:
        """Deterministic live-global win paths record won=True and localized win titles in EN and ES."""
        registry_by_id = {entry["id"]: entry for entry in _load_games_registry()}

        for mode_id, en_title, es_title in DAILY_WIN_ENGINE_SPECS:
            entry = registry_by_id[mode_id]
            storage_key = entry["storageKey"]
            for locale, route, expected_title in (
                ("en", entry["link"], en_title),
                ("es", entry["link_es"], es_title),
            ):
                with self.subTest(mode=mode_id, locale=locale):
                    context, page, guard = create_isolated_page(
                        self.browser,
                        viewport={"width": 1280, "height": 800},
                        reduced_motion="reduce",
                    )
                    try:
                        context.add_init_script(
                            COOKIE_CONSENT_INIT_SCRIPT
                            + f"""
                            try {{
                                localStorage.setItem('{storage_key}_htp_seen', '1');
                            }} catch (_) {{}}
                            """
                        )
                        page.goto(self.url_for(route), wait_until="domcontentloaded")
                        expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)
                        expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

                        _solve_mode_to_win(page, mode_id)

                        expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                        expect(page.locator("#modal-title")).to_have_text(
                            expected_title, timeout=5000
                        )
                        expect(page.locator("#modal-share-btn")).to_be_visible(timeout=5000)

                        storage_snapshot = _read_mode_storage_snapshot(page, storage_key)
                        self.assertTrue(
                            _storage_has_won_true(storage_snapshot),
                            f"{mode_id} [{locale}] win did not record won=True in {storage_key!r}: {storage_snapshot}",
                        )
                        guard.assert_no_errors(context=f"{mode_id} daily win [{locale}]")
                    finally:
                        context.close()

    def test_var_out_of_lives_gating_top_transfers_and_club_connect_en_and_es(self) -> None:
        """Exhausting all lives on top_transfers and club_connect gates loss behind the untimed VAR prompt."""
        var_cases = (
            ("top_transfers", 5, "en", "games/top_transfers.html", "GAME OVER"),
            ("top_transfers", 5, "es", "es/games/top_transfers.html", "FIN DE LA PARTIDA"),
            ("club_connect", 3, "en", "games/club_connect.html", "GAME OVER"),
            ("club_connect", 3, "es", "es/games/club_connect.html", "FIN DE LA PARTIDA"),
        )
        for mode_id, initial_lives, locale, route, expected_title in var_cases:
            with self.subTest(mode=mode_id, locale=locale):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)
                    expect(page.locator("#how-to-play-modal")).to_be_visible(timeout=5000)
                    page.locator("#close-how-to-play-btn2").click()
                    expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

                    if mode_id == "top_transfers":
                        wrong_guesses: list[str] = page.evaluate(
                            """() => {
                                const valid = new Set(
                                    ((DAILY_TRANSFER_GAME && DAILY_TRANSFER_GAME.transfers) || [])
                                        .map((t) => String(t.player_name || '').trim().toLowerCase())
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
                                    'Sergio Busquets',
                                    'Thomas Muller',
                                    'Francesco Totti',
                                ];
                                return candidates
                                    .filter((name) => !valid.has(name.toLowerCase()))
                                    .slice(0, 5);
                            }"""
                        )
                    else:
                        wrong_guesses = page.evaluate(
                            """() => {
                                const target = String(
                                    (DAILY_CLUBCONNECT_GAME && DAILY_CLUBCONNECT_GAME.club) || ''
                                ).trim().toLowerCase();
                                const candidates = [
                                    'Arsenal',
                                    'Ajax',
                                    'Porto',
                                    'Benfica',
                                    'Celtic',
                                    'Rangers',
                                    'Feyenoord',
                                ];
                                return candidates
                                    .filter((name) => name.toLowerCase() !== target && !target.includes(name.toLowerCase()))
                                    .slice(0, 3);
                            }"""
                        )

                    self.assertEqual(len(wrong_guesses), initial_lives)
                    for idx, guess in enumerate(wrong_guesses):
                        expected_lives = str(initial_lives - (idx + 1))
                        _submit_autocomplete_guess(page, guess)
                        expect(page.locator("#lives-counter")).to_have_text(
                            expected_lives,
                            timeout=5000,
                        )

                    var_prompt = page.locator('.fa-feedback-backdrop[data-var-defer="true"]')
                    expect(var_prompt).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-feedback-var-btn")).to_be_focused(timeout=5000)
                    page.locator("#fa-feedback-end-btn").click()
                    expect(var_prompt).to_be_hidden(timeout=5000)

                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#modal-title")).to_have_text(expected_title, timeout=5000)
                    expect(page.locator("#modal-share-btn")).to_be_visible(timeout=5000)
                    guard.assert_no_errors(context=f"{mode_id} VAR out-of-lives [{locale}]")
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

"""Parameterized Playwright E2E behavioral matrix for all 10 uncovered Arcade modes.

Covers all 10 active Arcade modes outside ``test_played_with_e2e.py`` and
``test_teammates_e2e.py`` across both English (``/games/<mode>.html``) and
Spanish (``/es/games/<mode>.html``) routes using one shared local HTTP server
and one shared headless Chromium browser per test class.
"""

from __future__ import annotations

import json
import re
import unittest
from dataclasses import dataclass
from datetime import date, timedelta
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
    ModeMatrixSpec(
        mode_id="footy_grid",
        board_selector="#fg-grid-board > *",
        min_board_items=9,
        interaction="player_autocomplete",
    ),
    ModeMatrixSpec(
        mode_id="career_flight",
        board_selector="#flight-legs-container > *",
        min_board_items=1,
        interaction="player_autocomplete",
        avoid_answer_expr=(
            "typeof DAILY_CAREER_FLIGHT_GAME !== 'undefined' && DAILY_CAREER_FLIGHT_GAME"
            " ? (DAILY_CAREER_FLIGHT_GAME.player_name || '') : ''"
        ),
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


def _submit_autocomplete_guess(
    page: Page,
    query: str,
    *,
    exact_name: str | None = None,
) -> None:
    """Type *query* into #guess-input, select the matching autocomplete option, and submit."""
    guess_input = page.locator("#guess-input")
    expect(guess_input).to_be_visible(timeout=5000)
    guess_input.fill("")
    guess_input.fill(query)

    expect(page.locator("#autocomplete-list > *").first).to_be_visible(timeout=5000)
    dropdown_items = page.locator('#autocomplete-list [role="option"]:not([aria-disabled="true"])')
    if dropdown_items.count() == 0:
        dropdown_items = page.locator("#autocomplete-list > *")
    expect(dropdown_items.first).to_be_visible(timeout=5000)

    clicked = False
    if exact_name:
        target_norm = exact_name.strip().lower()
        opt_count = dropdown_items.count()
        for idx in range(opt_count):
            opt = dropdown_items.nth(idx)
            first_span = opt.locator("span").first
            label_text = (
                first_span.inner_text() if first_span.count() > 0 else opt.inner_text()
            ).strip()
            if label_text.lower() == target_norm:
                opt.click()
                clicked = True
                break
    if not clicked:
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
    ("footy_grid", "GRID COMPLETE!", "¡CUADRÍCULA COMPLETA!"),
    ("career_flight", "TOUCHDOWN!", "¡ATERRIZAJE PERFECTO!"),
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
    "footy_grid": "#fg-grid-board",
    "career_flight": "#flight-legs-container",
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
            if (modeId === 'footy_grid') {
                const g = typeof DAILY_FOOTYGRID_GAME !== 'undefined' ? DAILY_FOOTYGRID_GAME : null;
                const used = new Set();
                const cellAnswers = [];
                ((g && g.cells) || []).forEach((c, idx) => {
                    const raw = []
                        .concat(Array.isArray(c && c.top) ? c.top : [])
                        .concat(c && c.rarest ? [c.rarest] : [])
                        .map((s) => String(s || '').trim())
                        .filter(Boolean);
                    const multiWordUnused = raw.find(
                        (name) => name.includes(' ') && !used.has(name.toLowerCase())
                    );
                    const anyUnused = raw.find((name) => !used.has(name.toLowerCase()));
                    const chosen = multiWordUnused || anyUnused || raw[0] || '';
                    if (chosen) used.add(chosen.toLowerCase());
                    cellAnswers.push({
                        cellIdx: idx,
                        name: chosen,
                        pids: Array.isArray(c && c.pids) ? c.pids.map(String) : [],
                    });
                });
                return {
                    kind: 'footy_grid',
                    cell_answers: cellAnswers,
                    answers: cellAnswers.map((item) => item.name).filter(Boolean),
                };
            }
            if (modeId === 'career_flight') {
                const g = typeof DAILY_CAREER_FLIGHT_GAME !== 'undefined' ? DAILY_CAREER_FLIGHT_GAME : null;
                return {
                    kind: 'career_flight',
                    player_name: (g && g.player_name) || '',
                    player_id: g && g.player_id != null ? g.player_id : null,
                    total_legs: Array.isArray(g && g.legs) ? g.legs.length : 0,
                    answers: g && g.player_name ? [g.player_name] : [],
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
    elif kind == "footy_grid":
        cell_answers = solution["cell_answers"]
        assert len(cell_answers) == 9, f"footy_grid expected 9 cells, got {len(cell_answers)}"
        for item in cell_answers:
            if page.locator("#result-modal").is_visible():
                break
            cell_idx = int(item["cellIdx"])
            player_name = str(item["name"])
            assert player_name, f"footy_grid cell {cell_idx} missing valid answer"
            cell_btn = page.locator(f"#fg-cell-{cell_idx}")
            expect(cell_btn).to_be_visible(timeout=5000)
            cell_btn.click()
            _submit_autocomplete_guess(page, player_name, exact_name=player_name)
            page.wait_for_function(
                """(idx) => {
                    const modal = document.getElementById('result-modal');
                    if (modal && !modal.classList.contains('hidden') && modal.offsetParent !== null) {
                        return true;
                    }
                    const cell = document.getElementById(`fg-cell-${idx}`);
                    return Boolean(cell && cell.classList.contains('fg-cell-solved'));
                }""",
                arg=cell_idx,
                timeout=5000,
            )
    elif kind == "career_flight":
        player_name = str(solution["player_name"])
        assert player_name, "DAILY_CAREER_FLIGHT_GAME.player_name must be populated"
        _submit_autocomplete_guess(page, player_name, exact_name=player_name)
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
                ("pt", entry["link_pt"]),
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

        # Stage 2: First-visit onboarding uses non-blocking inline strip (#how-to-play-modal stays hidden)
        expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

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
        elif spec.mode_id == "footy_grid":
            answers = solution.get("answers") or []
            if answers:
                _submit_autocomplete_guess(page, answers[0])
                expected_restored_text = answers[0]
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
            expected_title = {
                "en": "GAVE UP",
                "es": "TE RENDISTE",
                "pt": "DESISTIU",
            }[locale]
            forbidden_title = {
                "en": "OUT OF LIVES!",
                "es": "¡SIN VIDAS!",
                "pt": "SEM VIDAS!",
            }[locale]
            self.assertEqual(
                modal_title,
                expected_title,
                f"passport_fc [{locale}] Give Up with remaining lives rendered {modal_title!r}",
            )
            self.assertNotEqual(modal_title, forbidden_title)

    def test_passport_fc_out_of_lives_shows_loss_title_in_en_and_es(self) -> None:
        """Exhausting all lives in passport_fc still displays OUT OF LIVES! / ¡SIN VIDAS! / SEM VIDAS!."""
        cases = (
            ("en", "games/passport_fc.html", "OUT OF LIVES!"),
            ("es", "es/games/passport_fc.html", "¡SIN VIDAS!"),
            ("pt", "pt/games/passport_fc.html", "SEM VIDAS!"),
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

    def test_compiled_bundle_normalization_helpers_en_and_es(self) -> None:
        """Compiled FootyUI bundles expose working NATIONALITY_MAP aliases and club affix guards."""
        routes = (
            ("en", "games/passport_fc.html"),
            ("es", "es/games/passport_fc.html"),
        )
        positive_nationality_pairs = (
            ("Ivory Coast", "Côte d'Ivoire"),
            ("Ivory Coast", "Ivorian"),
            ("Czechia", "Czech Republic"),
            ("Holland", "Netherlands"),
            ("Dutch", "The Netherlands"),
            ("Türkiye", "Turkey"),
            ("Turkiye", "Turkish"),
            ("DR Congo", "Democratic Republic of the Congo"),
            ("Congo DR", "Zaire"),
            ("South Korea", "Korea Republic"),
            ("Republic of Korea", "South Korean"),
        )
        negative_nationality_pairs = (
            ("Congo", "DR Congo"),
            ("Republic of the Congo", "Democratic Republic of the Congo"),
            ("North Korea", "South Korea"),
            ("Ireland", "Northern Ireland"),
            ("Guinea", "Guinea-Bissau"),
        )
        ambiguous_club_non_matches = (
            ("Inter Miami", "Inter Milan"),
            ("Inter Miami CF", "Inter Milan"),
            ("Sporting Gijon", "Sporting CP"),
            ("Atletico Mineiro", "Atletico Madrid"),
            ("FC Inter", "Inter Milan"),
            ("Sporting FC", "Sporting CP"),
            ("Atletico FC", "Atletico Madrid"),
            ("Athletic FC", "Athletic Bilbao"),
        )
        valid_club_matches = (
            ("Inter", "Inter Milan"),
            ("FC Internazionale Milano", "Inter Milan"),
            ("Sporting Lisbon", "Sporting CP"),
            ("Sporting", "Sporting CP"),
            ("Atleti", "Atletico Madrid"),
            ("Atlético de Madrid", "Atletico Madrid"),
            ("PSG", "Paris Saint-Germain"),
            ("Bayern Munich", "FC Bayern München"),
            ("Man Utd", "Manchester United"),
            ("Spurs", "Tottenham Hotspur"),
        )

        for locale, route in routes:
            with self.subTest(locale=locale, route=route):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    resp = page.goto(self.url_for(route), wait_until="domcontentloaded")
                    self.assertIsNotNone(resp, f"{route}: navigation response was None")
                    self.assertEqual(
                        resp.status,
                        200,
                        f"{route}: expected HTTP 200, got {resp.status}",
                    )
                    page.wait_for_function(
                        """() => Boolean(
                            window.FootyUI
                            && typeof window.FootyUI.isNationalityMatch === 'function'
                            && typeof window.FootyUI.canonicalClub === 'function'
                            && typeof window.FootyUI.isClubMatch === 'function'
                        )""",
                        timeout=10000,
                    )

                    results = page.evaluate(
                        """([posNat, negNat, negClub, posClub]) => ({
                            posNat: posNat.map(([a, b]) => ({
                                a,
                                b,
                                ok: window.FootyUI.isNationalityMatch(a, b)
                                    && window.FootyUI.isNationalityMatch(b, a),
                            })),
                            negNat: negNat.map(([a, b]) => ({
                                a,
                                b,
                                matched: window.FootyUI.isNationalityMatch(a, b)
                                    || window.FootyUI.isNationalityMatch(b, a),
                            })),
                            negClub: negClub.map(([a, b]) => ({
                                a,
                                b,
                                canonA: window.FootyUI.canonicalClub(a),
                                canonB: window.FootyUI.canonicalClub(b),
                                matched: window.FootyUI.isClubMatch(a, b)
                                    || window.FootyUI.isClubMatch(b, a),
                            })),
                            posClub: posClub.map(([a, b]) => ({
                                a,
                                b,
                                canonA: window.FootyUI.canonicalClub(a),
                                canonB: window.FootyUI.canonicalClub(b),
                                ok: window.FootyUI.isClubMatch(a, b)
                                    && window.FootyUI.isClubMatch(b, a),
                            })),
                        })""",
                        [
                            list(positive_nationality_pairs),
                            list(negative_nationality_pairs),
                            list(ambiguous_club_non_matches),
                            list(valid_club_matches),
                        ],
                    )

                    for row in results["posNat"]:
                        self.assertTrue(
                            row["ok"],
                            f"{route}: expected nationality match for {row['a']!r} <-> {row['b']!r}",
                        )
                    for row in results["negNat"]:
                        self.assertFalse(
                            row["matched"],
                            f"{route}: expected nationality non-match for {row['a']!r} vs {row['b']!r}",
                        )
                    for row in results["negClub"]:
                        self.assertFalse(
                            row["matched"],
                            f"{route}: ambiguous club guard must reject {row['a']!r} vs {row['b']!r} "
                            f"(canon: {row['canonA']!r} vs {row['canonB']!r})",
                        )
                        self.assertNotEqual(
                            row["canonA"],
                            row["canonB"],
                            f"{route}: canonicalClub must keep {row['a']!r} distinct from {row['b']!r}",
                        )
                    for row in results["posClub"]:
                        self.assertTrue(
                            row["ok"],
                            f"{route}: expected valid club alias match for {row['a']!r} <-> {row['b']!r} "
                            f"(canon: {row['canonA']!r} vs {row['canonB']!r})",
                        )
                        self.assertEqual(
                            row["canonA"],
                            row["canonB"],
                            f"{route}: canonicalClub must unify {row['a']!r} and {row['b']!r}",
                        )

                    guard.assert_no_errors(context=f"compiled bundle normalization [{locale}]")
                finally:
                    context.close()

    def test_player_chain_reopen_modal_refreshes_daily_progress_and_archive_pills_en_and_es(
        self,
    ) -> None:
        """Clicking #reopen-modal-btn on player_chain rebuilds modal daily progress and archive pills from fresh storage."""
        html_text = (REPO_ROOT / "games/player_chain.html").read_text(encoding="utf-8")
        match = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", html_text)
        self.assertIsNotNone(match, "Could not find PUZZLE_NUMBER in games/player_chain.html")
        puzzle_num = int(match.group(1))
        pc_entry = next(g for g in _load_games_registry() if g["id"] == "player_chain")
        puzzle_date = (
            date.fromisoformat(pc_entry["launchDate"]) + timedelta(days=puzzle_num - 1)
        ).isoformat()

        cases = (
            (
                "en",
                "games/player_chain.html",
                "1 / 14 PLAYED TODAY",
                "2 / 14 PLAYED TODAY",
                "Solved",
            ),
            (
                "es",
                "es/games/player_chain.html",
                "1 / 14 JUGADOS HOY",
                "2 / 14 JUGADOS HOY",
                "Resuelto",
            ),
        )
        for locale, route, initial_progress, updated_progress, expected_bit_badge in cases:
            with self.subTest(locale=locale, route=route):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(
                        COOKIE_CONSENT_INIT_SCRIPT
                        + "localStorage.setItem('footy_v2_player_chain_htp_seen', '1');"
                    )
                    page.clock.install(time=f"{puzzle_date}T12:00:00Z")
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)

                    _solve_mode_to_win(page, "player_chain")
                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-modal-daily-progress")).to_contain_text(
                        initial_progress, timeout=5000
                    )

                    secondary_drawer = page.locator("#fa-modal-secondary-drawer")
                    if secondary_drawer.count() > 0 and not secondary_drawer.evaluate(
                        "el => el.open"
                    ):
                        page.locator("#fa-modal-secondary-summary").click()

                    d1_pill = page.locator('#back-in-time-container a[data-days-ago="1"]')
                    expect(d1_pill).to_be_visible(timeout=5000)
                    expect(d1_pill).to_have_attribute("data-bit-status", "unplayed", timeout=5000)

                    # Dismiss modal, then mutate localStorage for another daily game and yesterday's archive
                    page.keyboard.press("Escape")
                    expect(page.locator("#result-modal")).to_be_hidden(timeout=5000)

                    page.evaluate(
                        """() => {
                            const ttNum = window.FootyUI.getGamePuzzleNum('top_transfers');
                            new window.FootyUI.FootyStorage('top_transfers').recordResult(
                                ttNum, true, 10, 10, false, 'win'
                            );
                            const pcNum = typeof PUZZLE_NUMBER === 'number'
                                ? PUZZLE_NUMBER
                                : window.FootyUI.getGamePuzzleNum('player_chain');
                            new window.FootyUI.FootyStorage('player_chain').recordResult(
                                pcNum - 1, true, 5, 5, true, 'win'
                            );
                        }"""
                    )

                    reopen_btn = page.locator("#reopen-modal-btn")
                    expect(reopen_btn).to_be_visible(timeout=5000)
                    reopen_btn.click()

                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-modal-daily-progress")).to_contain_text(
                        updated_progress, timeout=5000
                    )
                    if secondary_drawer.count() > 0 and not secondary_drawer.evaluate(
                        "el => el.open"
                    ):
                        page.locator("#fa-modal-secondary-summary").click()
                    refreshed_d1_pill = page.locator('#back-in-time-container a[data-days-ago="1"]')
                    expect(refreshed_d1_pill).to_be_visible(timeout=5000)
                    expect(refreshed_d1_pill).to_have_attribute(
                        "data-bit-status", "won", timeout=5000
                    )
                    expect(refreshed_d1_pill.locator(".fa-bit-status--won")).to_have_text(
                        expected_bit_badge, timeout=5000
                    )

                    guard.assert_no_errors(context=f"player_chain reopen modal [{locale}]")
                finally:
                    context.close()

    def test_player_chain_cross_midnight_utc_restore_preserves_result_en_and_es(self) -> None:
        """Advancing Date across UTC midnight and reloading restores completed player_chain summary and modal."""
        html_text = (REPO_ROOT / "games/player_chain.html").read_text(encoding="utf-8")
        match = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", html_text)
        self.assertIsNotNone(match, "Could not find PUZZLE_NUMBER in games/player_chain.html")
        puzzle_num = int(match.group(1))

        pc_entry = next(g for g in _load_games_registry() if g["id"] == "player_chain")
        puzzle_date = (
            date.fromisoformat(pc_entry["launchDate"]) + timedelta(days=puzzle_num - 1)
        ).isoformat()
        next_utc_date = (date.fromisoformat(puzzle_date) + timedelta(days=1)).isoformat()

        cases = (
            ("en", "games/player_chain.html", "INSTANT WIN!"),
            ("es", "es/games/player_chain.html", "¡VICTORIA DIRECTA!"),
        )
        for locale, route, expected_title in cases:
            with self.subTest(locale=locale, route=route):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(
                        COOKIE_CONSENT_INIT_SCRIPT
                        + "localStorage.setItem('footy_v2_player_chain_htp_seen', '1');"
                    )
                    page.clock.install(time=f"{puzzle_date}T23:59:55Z")
                    page.clock.pause_at(f"{puzzle_date}T23:59:55Z")

                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    expect(page.locator("#puzzle-badge")).to_contain_text(
                        f"#{puzzle_num}", timeout=10000
                    )

                    _solve_mode_to_win(page, "player_chain")
                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#modal-title")).to_have_text(expected_title, timeout=5000)

                    # Cross UTC midnight and reload the same daily route
                    page.clock.fast_forward(10000)
                    page.reload(wait_until="domcontentloaded")

                    expect(page.locator("#result-modal")).to_be_visible(timeout=10000)
                    expect(page.locator("#modal-title")).to_have_text(expected_title, timeout=5000)

                    restored_state = page.evaluate(
                        """(pNum) => {
                            const raw = localStorage.getItem('footy_v2_player_chain');
                            const parsed = raw ? JSON.parse(raw) : null;
                            const panel = document.getElementById('fa-guess-panel');
                            const reopenBtn = document.getElementById('reopen-modal-btn');
                            return {
                                utcDate: new Date().toISOString().slice(0, 10),
                                historyEntry: parsed && parsed.history ? parsed.history[String(pNum)] : null,
                                guessPanelDisplay: panel ? panel.style.display : null,
                                hasReopenBtn: Boolean(reopenBtn),
                            };
                        }""",
                        puzzle_num,
                    )
                    self.assertEqual(restored_state["utcDate"], next_utc_date)
                    self.assertIsNotNone(
                        restored_state["historyEntry"],
                        f"{route}: cross-midnight reload discarded saved history[{puzzle_num}]",
                    )
                    self.assertTrue(restored_state["historyEntry"].get("won"))
                    self.assertEqual(restored_state["guessPanelDisplay"], "none")
                    self.assertTrue(restored_state["hasReopenBtn"])

                    guard.assert_no_errors(
                        context=f"player_chain cross-midnight restore [{locale}]"
                    )
                finally:
                    context.close()

    def test_homonym_resolver_and_anyone_but_index_keyed_slots_en_and_es(self) -> None:
        """FootyUI.resolveBoardAwarePlayer matches board homonym targets and anyone_but keys solvedAnswers/hints by slot index."""
        fixture_by_locale = {
            "en": {
                "excluded_player": "Lionel Messi",
                "excluded_player_id": 28003,
                "total_tables": 2,
                "rarity_buckets": [5, 10, 15, 25, 35, 50, 65, 75, 85, 95],
                "tables": [
                    {
                        "table_number": 1,
                        "label": "Homonym Test Club",
                        "answer_count": 2,
                        "answers": ["Rodri", "Rodri"],
                        "rarity_weights": "55",
                        "answer_player_ids": [357565, 1004017],
                    },
                    {
                        "table_number": 2,
                        "label": "Control Table",
                        "answer_count": 1,
                        "answers": ["Luka Modrić"],
                        "rarity_weights": "5",
                        "answer_player_ids": [27992],
                    },
                ],
            },
            "es": {
                "excluded_player": "Lionel Messi",
                "excluded_player_id": 28003,
                "total_tables": 2,
                "rarity_buckets": [5, 10, 15, 25, 35, 50, 65, 75, 85, 95],
                "tables": [
                    {
                        "table_number": 1,
                        "label": "Club Prueba Homónimos",
                        "answer_count": 2,
                        "answers": ["Rodri", "Rodri"],
                        "rarity_weights": "55",
                        "answer_player_ids": [357565, 1004017],
                    },
                    {
                        "table_number": 2,
                        "label": "Tabla de Control",
                        "answer_count": 1,
                        "answers": ["Luka Modrić"],
                        "rarity_weights": "5",
                        "answer_player_ids": [27992],
                    },
                ],
            },
        }

        for locale, route in (
            ("en", "games/anyone_but.html"),
            ("es", "es/games/anyone_but.html"),
        ):
            with self.subTest(locale=locale, route=route):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(
                        COOKIE_CONSENT_INIT_SCRIPT
                        + "localStorage.setItem('footy_v2_anyone_but_htp_seen', '1');"
                    )
                    fixture_json = json.dumps(fixture_by_locale[locale], ensure_ascii=False)

                    def _make_injector(payload_json: str):
                        def _inject(req_route) -> None:
                            resp = req_route.fetch()
                            patched_html, count = re.subn(
                                r"const\s+DAILY_ANYONEBUT_GAME\s*=\s*.*?;",
                                lambda _m: f"const DAILY_ANYONEBUT_GAME = {payload_json};",
                                resp.text(),
                                count=1,
                            )
                            if count != 1:
                                raise AssertionError(
                                    "Failed to inject DAILY_ANYONEBUT_GAME fixture"
                                )
                            req_route.fulfill(
                                status=200,
                                content_type="text/html; charset=utf-8",
                                body=patched_html,
                            )

                        return _inject

                    page.route(f"**/{route}*", _make_injector(fixture_json))
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    page.wait_for_function(
                        "() => document.querySelectorAll('#tables-container > *').length === 2",
                        timeout=10000,
                    )

                    # 1. Direct contract check on FootyUI.resolveBoardAwarePlayer with homonym pool
                    resolver_res = page.evaluate(
                        """async () => {
                            const pool = [
                                { Name: 'Rodri', player_id: 357565, Nationality: 'Spain', Position: 'Midfield' },
                                { Name: 'Rodri', player_id: 1004017, Nationality: 'Spain', Position: 'Defender' },
                            ];
                            const primary = await window.FootyUI.resolveBoardAwarePlayer({
                                rawGuess: 'Rodri',
                                selected: null,
                                targets: [{ Name: 'Rodri', player_id: 1004017 }],
                                secondaryTargets: [{ Name: 'Rodri', player_id: 357565 }],
                                pools: [pool],
                                fallback: async () => pool[0],
                            });
                            const secondary = await window.FootyUI.resolveBoardAwarePlayer({
                                rawGuess: 'Rodri',
                                selected: null,
                                targets: [{ Name: 'Luka Modrić', player_id: 27992 }],
                                secondaryTargets: [{ Name: 'Rodri', player_id: 1004017 }],
                                pools: [pool],
                                fallback: async () => pool[0],
                            });
                            const fallbackRes = await window.FootyUI.resolveBoardAwarePlayer({
                                rawGuess: 'Nonexistent Homonym',
                                selected: null,
                                targets: [{ Name: 'Rodri', player_id: 1004017 }],
                                pools: [pool],
                                fallback: async () => ({ Name: 'Fallback Player', player_id: 999999 }),
                            });
                            return {
                                primaryId: primary ? primary.player_id : null,
                                secondaryId: secondary ? secondary.player_id : null,
                                fallbackId: fallbackRes ? fallbackRes.player_id : null,
                            };
                        }"""
                    )
                    self.assertEqual(resolver_res["primaryId"], 1004017)
                    self.assertEqual(resolver_res["secondaryId"], 1004017)
                    self.assertEqual(resolver_res["fallbackId"], 999999)

                    # 2. Independent hinting on homonym slot 1 (leaving slot 0 masked)
                    table0_slots = page.locator("#table-slots-0 > div")
                    self.assertEqual(table0_slots.count(), 2)
                    table0_slots.nth(1).locator("button[data-pnp-hint-btn='true']").click()

                    self.assertIn("? ? ? ? ?", table0_slots.nth(0).inner_text())
                    self.assertNotIn("? ? ? ? ?", table0_slots.nth(1).inner_text())
                    self.assertIn("R...", table0_slots.nth(1).inner_text())

                    # 3. Solve first homonym slot via plain text submission -> only slot 0 solves
                    _submit_exact_answer(page, "Rodri")
                    expect(table0_slots.nth(0)).to_contain_text("Rodri", timeout=5000)
                    self.assertIn("R...", table0_slots.nth(1).inner_text())

                    inprogress_before = page.evaluate(
                        "() => JSON.parse(localStorage.getItem('footy_v2_anyone_but_inprogress') || 'null')"
                    )
                    self.assertIsNotNone(inprogress_before)
                    state_before = inprogress_before.get("state") or {}
                    self.assertEqual(state_before.get("solvedAnswers", {}).get("0"), [0])
                    self.assertEqual(state_before.get("hints"), ["0_1"])

                    # 4. Reload and verify index-keyed solvedAnswers and hints persist independently
                    page.reload(wait_until="domcontentloaded")
                    page.wait_for_function(
                        "() => document.querySelectorAll('#tables-container > *').length === 2",
                        timeout=10000,
                    )
                    reloaded_slots = page.locator("#table-slots-0 > div")
                    expect(reloaded_slots.nth(0)).to_contain_text("Rodri", timeout=5000)
                    self.assertIn("R...", reloaded_slots.nth(1).inner_text())

                    # 5. Submit "Rodri" again -> resolveBoardAwarePlayer resolves second homonym (1004017)
                    _submit_exact_answer(page, "Rodri")
                    expect(reloaded_slots.nth(1)).to_contain_text("Rodri", timeout=5000)

                    inprogress_after = page.evaluate(
                        "() => JSON.parse(localStorage.getItem('footy_v2_anyone_but_inprogress') || 'null')"
                    )
                    self.assertEqual(
                        (inprogress_after.get("state") or {}).get("solvedAnswers", {}).get("0"),
                        [0, 1],
                    )

                    guard.assert_no_errors(context=f"homonym resolver & anyone_but [{locale}]")
                finally:
                    context.close()

    def test_this_and_that_mixed_reveal_and_guess_exhaustion_en_and_es(self) -> None:
        """This & That ends cleanly with partial outcome and restores score after mixed reveal + guess exhaustion in EN and ES."""
        cases = (
            ("en", "games/this_and_that.html"),
            ("es", "es/games/this_and_that.html"),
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
                        expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)
                        expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=3000)

                        page.wait_for_function(
                            "() => document.querySelectorAll('#answers-grid > *').length >= 2",
                            timeout=10000,
                        )

                        answers: list[str] = page.evaluate(
                            "() => ((typeof DAILY_THISANDTHAT_GAME !== 'undefined' && DAILY_THISANDTHAT_GAME"
                            " && DAILY_THISANDTHAT_GAME.answer_names) || []).filter(Boolean)"
                        )
                        self.assertGreaterEqual(
                            len(answers),
                            2,
                            f"this_and_that [{locale}] expected >= 2 answers in DAILY_THISANDTHAT_GAME.answer_names",
                        )
                        total_answers = len(answers)
                        expected_score = total_answers - 1

                        def _reveal_card_zero() -> None:
                            reveal_btn = page.locator("#reveal-btn-0")
                            expect(reveal_btn).to_be_visible(timeout=5000)
                            reveal_btn.click()
                            confirm_ok = page.locator("#fa-confirm-ok")
                            expect(confirm_ok).to_be_visible(timeout=5000)
                            confirm_ok.click()

                        if order == "reveal_then_guess":
                            _reveal_card_zero()
                            for ans in answers[1:]:
                                _submit_exact_answer(page, str(ans))
                        else:
                            for ans in answers[1:]:
                                _submit_exact_answer(page, str(ans))
                            _reveal_card_zero()

                        result_modal = page.locator("#result-modal")
                        expect(result_modal).to_be_visible(timeout=5000)
                        expect(page.locator("#found-count")).to_have_text(
                            str(expected_score),
                            timeout=5000,
                        )

                        stored_record = page.evaluate(
                            "() => JSON.parse(localStorage.getItem('footy_v2_this_and_that') || 'null')"
                        )
                        self.assertIsInstance(
                            stored_record,
                            dict,
                            f"this_and_that [{locale}/{order}] did not persist footy_v2_this_and_that",
                        )
                        self.assertEqual(stored_record.get("played"), 1)
                        self.assertEqual(stored_record.get("won"), 0)
                        history = stored_record.get("history") or {}
                        self.assertTrue(
                            history,
                            f"this_and_that [{locale}/{order}] persisted empty history",
                        )
                        latest_entry = next(iter(history.values()))
                        self.assertIs(latest_entry.get("won"), False)
                        self.assertEqual(latest_entry.get("outcome"), "partial")
                        self.assertEqual(latest_entry.get("score"), expected_score)
                        self.assertEqual(latest_entry.get("maxScore"), total_answers)

                        # Reload and confirm completed state & final score restore cleanly
                        page.reload(wait_until="domcontentloaded")
                        expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)
                        expect(page.locator("#found-count")).to_have_text(
                            str(expected_score),
                            timeout=5000,
                        )
                        expect(page.locator("#board-status-text")).to_contain_text(
                            f"{expected_score} / {total_answers}",
                            timeout=5000,
                        )
                        expect(page.locator("#endgame-summary-section")).to_be_visible(timeout=5000)
                        expect(page.locator("#fa-guess-panel")).to_be_hidden(timeout=5000)

                        guard.assert_no_errors(
                            context=f"this_and_that mixed reveal/guess exhaustion [{locale}/{order}]"
                        )
                    finally:
                        context.close()

    def test_footy_grid_mechanics_duplicate_rarity_win_and_loss_en_es_pt(self) -> None:
        """Footy Grid verifies duplicate-player rejection, rarity score updates, 9/9 win persistence, and 9-guess loss across EN/ES/PT."""
        html_text = (REPO_ROOT / "games/footy_grid.html").read_text(encoding="utf-8")
        match = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", html_text)
        self.assertIsNotNone(match, "Could not find PUZZLE_NUMBER in games/footy_grid.html")
        puzzle_num = int(match.group(1))
        fg_entry = next(g for g in _load_games_registry() if g["id"] == "footy_grid")
        puzzle_date = (
            date.fromisoformat(fg_entry["launchDate"]) + timedelta(days=puzzle_num - 1)
        ).isoformat()

        locale_cases = (
            ("en", "games/footy_grid.html", "GRID COMPLETE!", "OUT OF GUESSES"),
            ("es", "es/games/footy_grid.html", "¡CUADRÍCULA COMPLETA!", "SIN INTENTOS"),
            ("pt", "pt/games/footy_grid.html", "GRADE COMPLETA!", "FIM DOS PALPITES"),
        )

        for locale, route, expected_win_title, expected_loss_title in locale_cases:
            # 1. Duplicate-player rejection, rarity score updates, and 9/9 win persistence
            with self.subTest(locale=locale, path="win_and_mechanics"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(
                        COOKIE_CONSENT_INIT_SCRIPT
                        + "localStorage.setItem('footy_v2_footy_grid_htp_seen', '1');"
                    )
                    page.clock.install(time=f"{puzzle_date}T12:00:00Z")
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    expect(page.locator("#puzzle-badge")).to_contain_text(
                        f"#{puzzle_num}", timeout=10000
                    )
                    expect(page.locator("#fg-solved-count")).to_have_text("0", timeout=5000)
                    expect(page.locator("#fg-rarity-score")).to_have_text("0", timeout=5000)
                    expect(page.locator("#lives-counter")).to_have_text("9", timeout=5000)

                    solution = _extract_live_puzzle_solution(page, "footy_grid")
                    cell_answers = solution["cell_answers"]
                    self.assertEqual(len(cell_answers), 9)

                    # Solve cell 0 and verify rarity score updates from 0 to cell 0's badge weight
                    first_player = str(cell_answers[0]["name"])
                    page.locator("#fg-cell-0").click()
                    _submit_autocomplete_guess(page, first_player, exact_name=first_player)
                    expect(page.locator("#fg-cell-0")).to_have_class(
                        re.compile(r"\bfg-cell-solved\b"), timeout=5000
                    )
                    expect(page.locator("#fg-solved-count")).to_have_text("1", timeout=5000)
                    expect(page.locator("#lives-counter")).to_have_text("8", timeout=5000)

                    rarity_after_one = int(page.locator("#fg-rarity-score").inner_text().strip())
                    badge_text = (
                        page.locator("#fg-cell-0 .fg-rarity-badge").inner_text().strip().rstrip("%")
                    )
                    self.assertTrue(badge_text.isdigit())
                    self.assertEqual(rarity_after_one, int(badge_text))
                    self.assertGreater(rarity_after_one, 0)

                    # Duplicate-player rejection: selecting cell 1 and trying first_player again
                    # marks the dropdown row disabled/used and never consumes a guess
                    page.locator("#fg-cell-1").click()
                    guess_input = page.locator("#guess-input")
                    guess_input.fill(first_player)
                    used_row = page.locator(
                        '#autocomplete-list .fa-dropdown-row-used[aria-disabled="true"]'
                    )
                    expect(used_row.first).to_be_visible(timeout=5000)
                    page.locator("#submit-btn").click()
                    expect(page.locator("#error-message")).to_be_visible(timeout=5000)
                    expect(page.locator("#lives-counter")).to_have_text("8", timeout=5000)
                    expect(page.locator("#fg-solved-count")).to_have_text("1", timeout=5000)

                    # Solve remaining 8 cells with distinct valid players -> 9/9 win
                    for item in cell_answers[1:]:
                        cell_idx = int(item["cellIdx"])
                        player_name = str(item["name"])
                        page.locator(f"#fg-cell-{cell_idx}").click()
                        _submit_autocomplete_guess(page, player_name, exact_name=player_name)
                        page.wait_for_function(
                            """(idx) => {
                                const modal = document.getElementById('result-modal');
                                if (modal && !modal.classList.contains('hidden') && modal.offsetParent !== null) {
                                    return true;
                                }
                                const cell = document.getElementById(`fg-cell-${idx}`);
                                return Boolean(cell && cell.classList.contains('fg-cell-solved'));
                            }""",
                            arg=cell_idx,
                            timeout=5000,
                        )

                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#modal-title")).to_have_text(
                        expected_win_title, timeout=5000
                    )
                    expect(page.locator("#fg-solved-count")).to_have_text("9", timeout=5000)
                    rarity_after_nine = int(page.locator("#fg-rarity-score").inner_text().strip())
                    self.assertGreaterEqual(rarity_after_nine, rarity_after_one)

                    storage_snap = _read_mode_storage_snapshot(page, "footy_v2_footy_grid")
                    self.assertTrue(
                        _storage_has_won_true(storage_snap),
                        f"footy_grid [{locale}] 9/9 win did not persist won=True: {storage_snap}",
                    )

                    # Reload and verify 9/9 completed state and win modal persist cleanly
                    page.reload(wait_until="domcontentloaded")
                    expect(page.locator("#result-modal")).to_be_visible(timeout=10000)
                    expect(page.locator("#modal-title")).to_have_text(
                        expected_win_title, timeout=5000
                    )
                    expect(page.locator("#fg-solved-count")).to_have_text("9", timeout=5000)
                    self.assertEqual(page.locator("#fg-grid-board .fg-cell-solved").count(), 9)
                    guard.assert_no_errors(context=f"footy_grid win & mechanics [{locale}]")
                finally:
                    context.close()

            # 2. 9-guess loss termination
            with self.subTest(locale=locale, path="loss"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(
                        COOKIE_CONSENT_INIT_SCRIPT
                        + "localStorage.setItem('footy_v2_footy_grid_htp_seen', '1');"
                    )
                    page.clock.install(time=f"{puzzle_date}T12:00:00Z")
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    expect(page.locator("#puzzle-badge")).to_contain_text(
                        f"#{puzzle_num}", timeout=10000
                    )

                    # Pick a guaranteed wrong player for cell 0 by excluding all cell 0 valid pids/names
                    wrong_player: str = page.evaluate(
                        """() => {
                            const c0 = (DAILY_FOOTYGRID_GAME && DAILY_FOOTYGRID_GAME.cells && DAILY_FOOTYGRID_GAME.cells[0]) || {};
                            const validPids = new Set((c0.pids || []).map(String));
                            const validNames = new Set(
                                [].concat(c0.top || [], c0.rarest ? [c0.rarest] : [])
                                    .map((s) => String(s || '').trim().toLowerCase())
                            );
                            const candidates = [
                                'Lionel Messi',
                                'Cristiano Ronaldo',
                                'Gianluigi Buffon',
                                'Manuel Neuer',
                                'Iker Casillas',
                                'Luka Modric',
                                'Andres Iniesta',
                                'Andrea Pirlo',
                                'Mohamed Salah',
                                'Robert Lewandowski',
                                'Erling Haaland',
                                'Kylian Mbappe',
                            ];
                            const allPlayers = typeof ALL_PLAYERS !== 'undefined' ? ALL_PLAYERS : [];
                            for (const cand of candidates) {
                                const lower = cand.toLowerCase();
                                if (validNames.has(lower)) continue;
                                const match = allPlayers.find(
                                    (p) => p && String(p.Name || '').trim().toLowerCase() === lower
                                );
                                if (match && validPids.has(String(match.player_id))) continue;
                                return cand;
                            }
                            return candidates[0];
                        }"""
                    )
                    page.locator("#fg-cell-0").click()
                    for idx in range(9):
                        expected_left = str(9 - (idx + 1))
                        _submit_autocomplete_guess(page, wrong_player)
                        expect(page.locator("#lives-counter")).to_have_text(
                            expected_left, timeout=5000
                        )

                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#modal-title")).to_have_text(
                        expected_loss_title, timeout=5000
                    )
                    expect(page.locator("#modal-share-btn")).to_be_visible(timeout=5000)
                    self.assertEqual(page.locator("#fg-grid-board .fg-cell-missed").count(), 9)
                    storage_snap = _read_mode_storage_snapshot(page, "footy_v2_footy_grid")
                    self.assertFalse(_storage_has_won_true(storage_snap))
                    guard.assert_no_errors(context=f"footy_grid 9-guess loss [{locale}]")
                finally:
                    context.close()

    def test_career_flight_mechanics_legs_svg_hints_win_and_loss_en_es_pt(self) -> None:
        """Career Flight verifies progressive leg reveals, SVG route updates, season/fee hints, win persistence, and out-of-lives loss across EN/ES/PT."""
        html_text = (REPO_ROOT / "games/career_flight.html").read_text(encoding="utf-8")
        match = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", html_text)
        self.assertIsNotNone(match, "Could not find PUZZLE_NUMBER in games/career_flight.html")
        puzzle_num = int(match.group(1))
        cf_entry = next(g for g in _load_games_registry() if g["id"] == "career_flight")
        puzzle_date = (
            date.fromisoformat(cf_entry["launchDate"]) + timedelta(days=puzzle_num - 1)
        ).isoformat()

        locale_cases = (
            (
                "en",
                "games/career_flight.html",
                "TOUCHDOWN!",
                "GAME OVER",
                "Seasons Shown",
                "Fees Shown",
                "legs",
                "Chronological Flight Log",
                "GIVE UP",
                "Leg 1",
                "Leg 2",
            ),
            (
                "es",
                "es/games/career_flight.html",
                "¡ATERRIZAJE PERFECTO!",
                "FIN DE LA PARTIDA",
                "Temporadas Visibles",
                "Costes Visibles",
                "tramos",
                "Registro Cronológico de Vuelos",
                "RENDIRSE",
                "Tramo 1",
                "Tramo 2",
            ),
            (
                "pt",
                "pt/games/career_flight.html",
                "POUSO PERFEITO!",
                "FIM DE JOGO",
                "Temporadas Visíveis",
                "Valores Visíveis",
                "trechos",
                "Diário Cronológico de Voos",
                "DESISTIR",
                "Trecho 1",
                "Trecho 2",
            ),
        )

        for (
            locale,
            route,
            expected_win_title,
            expected_loss_title,
            expected_season_active,
            expected_fee_active,
            expected_legs_unit,
            forbidden_heading,
            expected_give_up_ok,
            expected_htp_leg1,
            expected_htp_leg2,
        ) in locale_cases:
            # 1. Progressive leg reveal, inline SVG route update, hint toggles, HTP localization,
            #    win persistence, archive pills (<= 7), route summary, and reopen modal flow
            with self.subTest(locale=locale, path="mechanics_and_win"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    prev_pnum = max(1, puzzle_num - 1)
                    prev_date = (date.fromisoformat(puzzle_date) - timedelta(days=1)).isoformat()
                    context.add_init_script(
                        COOKIE_CONSENT_INIT_SCRIPT
                        + "localStorage.setItem('footy_v2_career_flight_htp_seen', '1');"
                        + "if (!localStorage.getItem('footy_v2_career_flight')) {"
                        + "localStorage.setItem('footy_v2_career_flight', JSON.stringify({"
                        + f"played: 1, won: 1, streak: 1, bestStreak: 1, lastPlayedDate: '{prev_date}', lastPuzzleNum: {prev_pnum},"
                        + f"history: {{ '{prev_pnum}': {{ won: true, outcome: 'win', score: 4, maxScore: 5, date: '{prev_date}' }} }}"
                        + "})); }"
                    )
                    page.clock.install(time=f"{puzzle_date}T12:00:00Z")
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)
                    expect(page.locator("#lives-counter")).to_have_text("5", timeout=5000)
                    expect(page.locator("#revealed-legs-counter")).to_have_text("1", timeout=5000)
                    self.assertEqual(page.locator("#map-routes path").count(), 1)
                    self.assertEqual(
                        page.locator("#flight-legs-container [data-leg-index]").count(), 1
                    )

                    # Verify localized How-To-Play chain nodes (no English leaks in ES/PT)
                    page.locator("#how-to-play-btn").click()
                    expect(page.locator("#how-to-play-modal")).to_be_visible(timeout=5000)
                    htp_text = page.locator("#how-to-play-modal").inner_text()
                    self.assertIn(expected_htp_leg1, htp_text)
                    self.assertIn(expected_htp_leg2, htp_text)
                    if locale != "en":
                        self.assertNotIn("Leg 1", htp_text)
                        self.assertNotIn("Leg 2", htp_text)
                    page.locator("#close-how-to-play-btn2").click()
                    expect(page.locator("#how-to-play-modal")).to_be_hidden(timeout=5000)

                    # Verify Give Up rescue dialog: localized confirm CTA, streak warning, hint CTA, switch CTA
                    page.locator("#give-up-btn").click()
                    confirm_card = page.locator(".fa-confirm-card")
                    expect(confirm_card).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-confirm-ok")).to_have_text(
                        expected_give_up_ok, timeout=5000
                    )
                    expect(page.locator("#fa-confirm-streak-note")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-confirm-rescue")).to_be_visible(timeout=5000)
                    expect(page.locator("#fa-confirm-switch")).to_be_visible(timeout=5000)
                    page.locator("#fa-confirm-cancel").click()
                    expect(confirm_card).to_be_hidden(timeout=5000)

                    solution = _extract_live_puzzle_solution(page, "career_flight")
                    target_name = str(solution["player_name"])
                    total_legs = int(solution["total_legs"])
                    self.assertTrue(target_name)
                    self.assertGreaterEqual(total_legs, 2)

                    # Toggle season and fee hints on, verify aria-pressed, labels, and leg card pills
                    season_btn = page.locator("#hint-season-btn")
                    fee_btn = page.locator("#hint-fee-btn")
                    expect(season_btn).to_have_attribute("aria-pressed", "false", timeout=5000)
                    expect(fee_btn).to_have_attribute("aria-pressed", "false", timeout=5000)

                    season_btn.click()
                    expect(season_btn).to_have_attribute("aria-pressed", "true", timeout=5000)
                    expect(page.locator("#hint-season-label")).to_have_text(
                        expected_season_active, timeout=5000
                    )
                    fee_btn.click()
                    expect(fee_btn).to_have_attribute("aria-pressed", "true", timeout=5000)
                    expect(page.locator("#hint-fee-label")).to_have_text(
                        expected_fee_active, timeout=5000
                    )

                    # Toggle fee hint off then back on to verify toggle round-trip
                    fee_btn.click()
                    expect(fee_btn).to_have_attribute("aria-pressed", "false", timeout=5000)
                    fee_btn.click()
                    expect(fee_btn).to_have_attribute("aria-pressed", "true", timeout=5000)

                    # Submit 1 wrong guess -> loses 1 life, unlocks leg 2 on log and SVG flight map
                    wrong_player = (
                        "Lionel Messi" if "messi" not in target_name.lower() else "Luka Modric"
                    )
                    _submit_autocomplete_guess(page, wrong_player)
                    expect(page.locator("#lives-counter")).to_have_text("4", timeout=5000)
                    expect(page.locator("#revealed-legs-counter")).to_have_text("2", timeout=5000)
                    self.assertEqual(page.locator("#map-routes path").count(), 2)
                    self.assertEqual(
                        page.locator("#flight-legs-container [data-leg-index]").count(), 2
                    )

                    # Solve with exact mystery player -> win modal & persistence across reload
                    _submit_autocomplete_guess(page, target_name, exact_name=target_name)
                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#modal-title")).to_have_text(
                        expected_win_title, timeout=5000
                    )
                    expect(page.locator("#mystery-player-display")).to_contain_text(
                        target_name, timeout=5000
                    )

                    # Verify clean localized #modal-route-summary and <= 7 archive links with played status
                    route_summary_txt = page.locator("#modal-route-summary").inner_text()
                    self.assertIn(expected_legs_unit, route_summary_txt)
                    self.assertNotIn(forbidden_heading, route_summary_txt)
                    bit_links = page.locator("#back-in-time-container a")
                    self.assertLessEqual(
                        bit_links.count(),
                        7,
                        f"[{locale}] Expected <= 7 archive links, got {bit_links.count()}",
                    )
                    if bit_links.count() > 0:
                        first_bit_classes = bit_links.first.get_attribute("class") or ""
                        self.assertIn(
                            "fa-bit-link--won",
                            first_bit_classes,
                            f"[{locale}] Expected yesterday archive pill to have class fa-bit-link--won, got {first_bit_classes!r}",
                        )

                    # Close result modal and verify #reopen-modal-btn reopens it reliably
                    page.locator("#modal-close-btn").click()
                    expect(page.locator("#result-modal")).to_be_hidden(timeout=5000)
                    expect(page.locator("#reopen-modal-btn")).to_be_visible(timeout=5000)
                    page.locator("#reopen-modal-btn").click()
                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#modal-title")).to_have_text(
                        expected_win_title, timeout=5000
                    )

                    storage_snap = _read_mode_storage_snapshot(page, "footy_v2_career_flight")
                    self.assertTrue(
                        _storage_has_won_true(storage_snap),
                        f"career_flight [{locale}] win did not persist won=True: {storage_snap}",
                    )

                    page.reload(wait_until="domcontentloaded")
                    expect(page.locator("#result-modal")).to_be_visible(timeout=10000)
                    expect(page.locator("#modal-title")).to_have_text(
                        expected_win_title, timeout=5000
                    )
                    expect(page.locator("#mystery-player-display")).to_contain_text(
                        target_name, timeout=5000
                    )
                    guard.assert_no_errors(context=f"career_flight mechanics & win [{locale}]")
                finally:
                    context.close()

            # 2. Out-of-lives loss termination (5 distinct wrong guesses)
            with self.subTest(locale=locale, path="loss"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(
                        COOKIE_CONSENT_INIT_SCRIPT
                        + "localStorage.setItem('footy_v2_career_flight_htp_seen', '1');"
                    )
                    page.clock.install(time=f"{puzzle_date}T12:00:00Z")
                    page.goto(self.url_for(route), wait_until="domcontentloaded")
                    expect(page.locator("#puzzle-badge")).to_contain_text("#", timeout=10000)

                    solution = _extract_live_puzzle_solution(page, "career_flight")
                    target_lower = str(solution["player_name"]).strip().lower()
                    total_legs = int(solution["total_legs"])
                    wrong_candidates = [
                        p
                        for p in (
                            "Lionel Messi",
                            "Cristiano Ronaldo",
                            "Gianluigi Buffon",
                            "Manuel Neuer",
                            "Iker Casillas",
                            "Luka Modric",
                            "Andrea Pirlo",
                        )
                        if p.lower() != target_lower and target_lower not in p.lower()
                    ][:5]
                    self.assertEqual(len(wrong_candidates), 5)

                    for idx, wrong_name in enumerate(wrong_candidates):
                        expected_lives = str(5 - (idx + 1))
                        _submit_autocomplete_guess(page, wrong_name)
                        expect(page.locator("#lives-counter")).to_have_text(
                            expected_lives, timeout=5000
                        )

                    expect(page.locator("#result-modal")).to_be_visible(timeout=5000)
                    expect(page.locator("#modal-title")).to_have_text(
                        expected_loss_title, timeout=5000
                    )
                    expect(page.locator("#modal-share-btn")).to_be_visible(timeout=5000)
                    self.assertEqual(page.locator("#map-routes path").count(), total_legs)
                    storage_snap = _read_mode_storage_snapshot(page, "footy_v2_career_flight")
                    self.assertFalse(_storage_has_won_true(storage_snap))
                    guard.assert_no_errors(context=f"career_flight out-of-lives loss [{locale}]")
                finally:
                    context.close()

        # 3. Lobby NEW badge verification for Career Flight within its 30-day launch window
        for lobby_route, expected_new_label in (
            ("index.html", "New"),
            ("es/index.html", "Nuevo"),
        ):
            with self.subTest(lobby_route=lobby_route, path="lobby_new_badge"):
                context, page, guard = create_isolated_page(
                    self.browser,
                    viewport={"width": 1280, "height": 800},
                    reduced_motion="reduce",
                )
                try:
                    context.add_init_script(COOKIE_CONSENT_INIT_SCRIPT)
                    page.clock.install(time=f"{puzzle_date}T12:00:00Z")
                    page.goto(self.url_for(lobby_route), wait_until="domcontentloaded")
                    cf_card = page.locator("[data-game-id='career_flight']").first
                    expect(cf_card).to_be_visible(timeout=10000)
                    expect(cf_card).to_contain_text(expected_new_label, timeout=5000)
                    guard.assert_no_errors(context=f"career_flight lobby NEW badge [{lobby_route}]")
                finally:
                    context.close()


if __name__ == "__main__":
    unittest.main()

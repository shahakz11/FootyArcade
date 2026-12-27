"""
tests/test_this_and_that_frontend.py — Verification of This & That Frontend Engine & UI
======================================================================================
Validates:
1. FootyLives supports both .lose() and .loseLife() alias.
2. FootyWrongGuesses supports .getGuesses() alias.
3. This & That template has the standardized #fa-lives-bar matching anyone_but.
4. This & That template contains both hint-btn and reveal-btn with window.revealPlayerCardManual.
5. In-progress persistence uses FootyStorage.saveInProgress and getInProgress.
6. Navigation arrows disable previous button when puzzleNum <= 1.
7. Partial win (50%+ answers without surrender) and streak recording in endGame.
8. GAMES_REGISTRY and isVarSupportedGame in footy-ui.js include this_and_that.
"""

import os
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestThisAndThatFrontend(unittest.TestCase):
    def setUp(self):
        self.template_path = os.path.join(PROJECT_ROOT, "templates", "this_and_that_template.html")
        self.engine_path = os.path.join(PROJECT_ROOT, "src", "engines", "this_and_that.js")
        self.footy_ui_path = os.path.join(PROJECT_ROOT, "games", "footy-ui.js")

        with open(self.template_path, encoding="utf-8") as f:
            import fetch_daily

            tpl_html = fetch_daily.expand_template_partials(f.read(), {"id": "this_and_that"})
        with open(self.engine_path, encoding="utf-8") as f:
            self.engine_js = f.read()
        self.template_html = tpl_html + "\n" + self.engine_js

        with open(self.footy_ui_path, encoding="utf-8") as f:
            self.footy_ui_js = f.read()

    def test_footy_lives_and_wrong_guesses_aliases(self):
        """Verify footy-ui.js defines loseLife alias on FootyLives and getGuesses on FootyWrongGuesses."""
        self.assertRegex(
            self.footy_ui_js,
            r"(?:this\.loseLife\s*=\s*this\.lose;|loseLife:\s*lose\b)",
            "FootyLives must alias loseLife to lose",
        )
        self.assertRegex(
            self.footy_ui_js,
            r"(?:this\.getGuesses\s*=\s*this\.getAll;|getGuesses:\s*getAll\b)",
            "FootyWrongGuesses must alias getGuesses to getAll",
        )

    def test_var_and_registry_registered(self):
        """Verify this_and_that is in isVarSupportedGame and GAMES_REGISTRY."""
        self.assertIn("'this_and_that'", self.footy_ui_js)
        self.assertIn("id: 'this_and_that'", self.footy_ui_js)

    def test_fa_lives_bar_structure(self):
        """Verify #fa-lives-bar structure matches standard Playmaker UI (lives counter, +1 life, give up, score)."""
        self.assertIn('id="fa-lives-bar"', self.template_html)
        self.assertIn('id="lives-counter"', self.template_html)
        self.assertIn('id="add-life-btn"', self.template_html)
        self.assertIn('id="give-up-btn"', self.template_html)
        self.assertIn('id="found-count"', self.template_html)
        self.assertIn('id="total-count"', self.template_html)

    def test_reveal_player_buttons_and_manual_reveal(self):
        """Verify reveal button with visibility icon and revealPlayerCardManual exist in template."""
        self.assertIn('id="reveal-btn-${i}"', self.template_html)
        self.assertIn("window.revealPlayerCardManual", self.template_html)
        self.assertIn("manuallyRevealed", self.template_html)
        self.assertIn("FootyUI.confirm", self.template_html)

    def test_local_storage_persistence(self):
        """Verify in-progress state uses FootyStorage saveInProgress and getInProgress via FootyEngineKit instead of sessionStorage."""
        self.assertIn("FootyEngineKit.createPersistenceLifecycle(", self.template_html)
        kit_path = os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "games",
            "footy-engine-kit.js",
        )
        with open(kit_path, encoding="utf-8") as f:
            kit_src = f.read()
        self.assertIn(".saveInProgress(", kit_src)
        self.assertIn(".getInProgress(", kit_src)
        self.assertNotIn("sessionStorage.setItem", self.template_html)

    def test_previous_day_navigation_disabled_on_day_1(self):
        """Verify navigation logic uses standard nav anchors and handles day 1 and archive offsets."""
        self.assertIn("FootyEngineKit.createStandardUI(", self.template_html)
        self.assertIn('<a id="nav-back-btn"', self.template_html)
        self.assertIn('<a id="nav-front-btn"', self.template_html)
        self.assertNotIn('id="prev-puzzle-btn"', self.template_html)
        self.assertNotIn('id="next-puzzle-btn"', self.template_html)
        self.assertNotIn("backBtnId: 'prev-puzzle-btn'", self.engine_js)
        self.assertNotIn("frontBtnId: 'next-puzzle-btn'", self.engine_js)
        kit_path = os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "games",
            "footy-engine-kit.js",
        )
        with open(kit_path, encoding="utf-8") as f:
            self.assertIn("FootyUI.initDayNavigation(", f.read())

        import subprocess

        node_script = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const permalinkJs = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-permalink.js'), 'utf8');

function makeAnchor() {
    const attrs = {};
    const classes = new Set();
    return {
        tagName: 'A',
        setAttribute(k, v) { attrs[k] = String(v); },
        removeAttribute(k) { delete attrs[k]; },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
        classList: {
            add: (...cls) => cls.forEach(c => classes.add(c)),
            remove: (...cls) => cls.forEach(c => classes.delete(c)),
            contains: (c) => classes.has(c),
        },
    };
}

function runNavCase(pathname, opts) {
    const prevBtn = makeAnchor();
    const nextBtn = makeAnchor();
    const ctx = {
        window: { location: { pathname } },
        document: {
            getElementById: (id) => (id === 'nav-back-btn' ? prevBtn : id === 'nav-front-btn' ? nextBtn : null),
        },
    };
    vm.createContext(ctx);
    vm.runInContext(permalinkJs, ctx);
    ctx.window.FootyUI.initDayNavigation({
        gameId: 'this_and_that',
        maxBackDays: 7,
        ...opts,
    });
    return { prevBtn, nextBtn };
}

function assertDisabled(btn) {
    assert.strictEqual(btn.getAttribute('href'), null);
    assert.strictEqual(btn.getAttribute('aria-disabled'), 'true');
    assert.strictEqual(btn.getAttribute('tabindex'), '-1');
    assert.strictEqual(btn.classList.contains('opacity-30'), true);
    assert.strictEqual(btn.classList.contains('pointer-events-none'), true);
}

function assertEnabled(btn, expectedHref) {
    assert.strictEqual(btn.getAttribute('href'), expectedHref);
    assert.strictEqual(btn.getAttribute('aria-disabled'), null);
    assert.strictEqual(btn.getAttribute('tabindex'), null);
    assert.strictEqual(btn.classList.contains('opacity-30'), false);
    assert.strictEqual(btn.classList.contains('pointer-events-none'), false);
}

// 1. Day 1: both back and front disabled
const day1 = runNavCase('/games/this_and_that.html', { puzzleNum: 1, dayOffset: 0, isBackInTime: false });
assertDisabled(day1.prevBtn);
assertDisabled(day1.nextBtn);

// 2. Daily page (puzzle > 1): back -> d1, front disabled
const daily = runNavCase('/games/this_and_that.html', { puzzleNum: 53, dayOffset: 0, isBackInTime: false });
assertEnabled(daily.prevBtn, 'this_and_that_d1.html');
assertDisabled(daily.nextBtn);

// 3. Archive offset d1: back -> d2, front -> today
const d1 = runNavCase('/games/this_and_that_d1.html', { puzzleNum: 52, dayOffset: 1, isBackInTime: true });
assertEnabled(d1.prevBtn, 'this_and_that_d2.html');
assertEnabled(d1.nextBtn, 'this_and_that.html');

// 4. Mid-archive offset d3: back -> d4, front -> d2
const d3 = runNavCase('/es/games/this_and_that_d3.html', { puzzleNum: 50, dayOffset: 3, isBackInTime: true });
assertEnabled(d3.prevBtn, 'this_and_that_d4.html');
assertEnabled(d3.nextBtn, 'this_and_that_d2.html');

// 5. Day-7 archive bridge: back -> _p45 when puzzleNum > 1, disabled at puzzleNum === 1
const d7 = runNavCase('/games/this_and_that_d7.html', { puzzleNum: 46, dayOffset: 7, isBackInTime: true });
assertEnabled(d7.prevBtn, 'this_and_that_p45.html');
assertEnabled(d7.nextBtn, 'this_and_that_d6.html');
const d7P1 = runNavCase('/games/this_and_that_d7.html', { puzzleNum: 1, dayOffset: 7, isBackInTime: true });
assertDisabled(d7P1.prevBtn);
assertEnabled(d7P1.nextBtn, 'this_and_that_d6.html');

console.log('DAY1_AND_OFFSETS_NAV_PASS');
"""
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=PROJECT_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("DAY1_AND_OFFSETS_NAV_PASS", proc.stdout)

    def test_partial_win_and_streak_recording(self):
        """Verify partial win (50%+ without surrender) and streak recording via storage.recordResult."""
        self.assertIn("score >= Math.ceil(totalAnswers / 2)", self.template_html)
        self.assertIn("!isFullWin && !isSurrender", self.template_html)
        compact = " ".join(self.engine_js.split())
        self.assertIn(
            "storage.recordResult( puzzleNum, isFullWin, score, totalAnswers, isBackInTime, outcome",
            compact,
        )

    def test_var_answer_addition_and_in_progress_restore(self):
        """Verify VAR acceptance appends rather than replaces, and in-progress restore is non-destructive."""
        # 1. VAR adds answers rather than overwriting
        self.assertIn("targetIndex = validAnswerNames.length;", self.template_html)
        self.assertIn("validAnswerNames.push(playerName);", self.template_html)
        self.assertIn("createAnswerCard(targetIndex)", self.template_html)

        # 2. revealCardHint has silent flag to prevent mid-restore localStorage wipe
        self.assertIn(
            "window.revealCardHint = function (index, silent = false)", self.template_html
        )
        self.assertIn("window.revealCardHint(idx, true);", self.template_html)

        # 3. Dynamic VAR expansion is restored on refresh
        self.assertIn("state.validAnswerNames.length > validAnswerNames.length", self.template_html)

    def test_back_in_time_wrapper_structure_for_modal(self):
        """Verify #bit-wrapper wraps #back-in-time-container so modal unhides without clearing container."""
        self.assertIn('id="bit-wrapper"', self.template_html)
        self.assertIn('id="back-in-time-container"', self.template_html)

    def test_modal_card_class_and_partial_styling(self):
        """Verify inner card of #result-modal has .fa-modal-card and supports .is-partial."""
        self.assertIn("fa-modal-card", self.template_html)
        self.assertIn(
            'class="fa-modal-card bg-surface border border-accent/20 rounded-3xl',
            self.template_html,
        )

    def test_restore_in_progress_state_score_and_wrong_guesses(self):
        """Verify restoreInProgressState restores score cleanly without duplicate increments and restores wrong guesses."""
        self.assertIn("wrongGuessesCtrl.restore(state.wrongGuesses)", self.template_html)
        self.assertIn(
            "typeof state.score === 'number' ? state.score : guessedPlayers.size",
            self.template_html,
        )

    def test_reopen_modal_preserves_outcome(self):
        """Verify reopen modal button preserves gameSurrendered, excludes surrendered boards from partial, and passes isRestore=true."""
        self.assertIn("let gameSurrendered = false;", self.template_html)
        self.assertIn("gameSurrendered = Boolean(isSurrender);", self.template_html)
        self.assertIn("const isFullWin = score >= totalAnswers;", self.template_html)
        self.assertIn(
            "const isPartial = !isFullWin && !gameSurrendered && score >= Math.ceil(totalAnswers / 2);",
            self.template_html,
        )
        self.assertIn(
            "showResultModal(isFullWin, outcome, isPartial, gameSurrendered, null, true);",
            self.template_html,
        )
        self.assertIn(
            "function showResultModal(won, outcome, isPartial, isSurrender, stats, isRestore = false)",
            self.template_html,
        )
        self.assertIn("isRestore: Boolean(isRestore),", self.template_html)

    def test_check_already_played_preserves_surrendered_loss(self):
        """Verify checkAlreadyPlayed restores surrender state and does not promote surrendered 50%+ boards to partial."""
        compact = " ".join(self.engine_js.split())
        self.assertIn(
            "saved ? saved.isSurrender : !isFullWin && result.outcome === 'loss' && score >= Math.ceil(totalAnswers / 2)",
            compact,
        )
        self.assertIn(
            "const isPartial = !isFullWin && !gameSurrendered && (result.outcome === 'partial' || (!result.outcome && score >= Math.ceil(totalAnswers / 2)));",
            compact,
        )
        self.assertIn("} else if (gameSurrendered) {", self.template_html)

    def test_submit_guess_catalog_validation_dedupe_and_aliases(self):
        """Verify submitGuess validates catalog membership, deduplicates wrong guesses, matches aliases, and clears dropdown selection."""
        self.assertIn("dropdown.getSelected()", self.template_html)
        self.assertIn("dropdown.getTopMatch(val)", self.template_html)
        self.assertIn("dropdown.clearSelection()", self.template_html)
        self.assertIn(
            "FootyUI.reportCatalogError(dropdown, { entity: 'players', errorEl: errEl })",
            self.template_html,
        )
        self.assertIn("wrongGuessesCtrl.has(matchedPlayer)", self.template_html)
        self.assertIn("FootyUI.isPlayerMatch(matchedPlayer, ansTarget)", self.template_html)
        self.assertIn("wrongGuessesCtrl.add(matchedPlayer)", self.template_html)
        self.assertIn("handleVarApproved(appealedPlayer, res)", self.template_html)

    def test_compiled_en_and_es_pages_have_guess_validation_and_localized_error(self):
        """Verify compiled EN and ES This & That pages load versioned external engine with localized error message."""
        en_path = os.path.join(PROJECT_ROOT, "games", "this_and_that.html")
        es_path = os.path.join(PROJECT_ROOT, "es", "games", "this_and_that.html")
        with open(en_path, encoding="utf-8") as f:
            en_html = f.read()
        with open(es_path, encoding="utf-8") as f:
            es_html = f.read()

        for label, html in [("EN", en_html), ("ES", es_html)]:
            self.assertIn(
                "engines/this_and_that.min.js?v=",
                html,
                f"{label} compiled page missing versioned engines/this_and_that.min.js",
            )

        self.assertIn("dropdown.getSelected()", self.engine_js)
        self.assertIn("wrongGuessesCtrl.has(matchedPlayer)", self.engine_js)
        self.assertIn("FootyUI.isPlayerMatch(matchedPlayer, ansTarget)", self.engine_js)
        self.assertIn("dropdown.clearSelection()", self.engine_js)
        self.assertIn("Please pick a footballer from the dropdown list.", en_html)
        self.assertIn("Por favor selecciona un futbolista de la lista desplegable.", es_html)


if __name__ == "__main__":
    unittest.main()

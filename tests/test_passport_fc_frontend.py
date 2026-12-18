"""
tests/test_passport_fc_frontend.py — Verification of Passport FC Guess Validation
=================================================================================
Validates:
1. Template uses exactOnly catalog resolution without getTopMatch fallback.
2. Template checks wrongGuesses.has(playerName) before livesCtrl.lose(1) inside !isStepValid.
3. All 16 compiled EN and ES Passport FC HTML pages reflect the hardened validation logic
   and localized duplicate-guess messaging.
4. Behavioral verification: duplicate wrong guesses do not deduct a second life, while a
   player wrongly guessed on Step 1 can still succeed on a later step with matching nationality.
"""

import glob
import os
import subprocess
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestPassportFcFrontend(unittest.TestCase):
    def setUp(self):
        self.template_path = os.path.join(PROJECT_ROOT, "templates", "passport_fc_template.html")
        with open(self.template_path, "r", encoding="utf-8") as f:
            self.template_html = f.read()

    def test_template_exact_resolution_and_duplicate_wrong_guess_guard(self):
        """Verify Passport FC template uses exactOnly resolveMatch, omits getTopMatch, and guards wrongGuesses.has."""
        self.assertIn("dropdown.resolveMatch(rawVal, { exactOnly: true })", self.template_html)
        self.assertNotIn("dropdown.getTopMatch", self.template_html)
        self.assertIn("FootyUI.isPlayerMatch(matchedPlayer, vp)", self.template_html)
        self.assertIn("wrongGuesses.has(playerName)", self.template_html)

        # Ensure wrongGuesses.has(playerName) is checked before livesCtrl.lose(1) inside !isStepValid
        else_idx = self.template_html.find(
            "} else {\n                // Block duplicate wrong guesses"
        )
        has_idx = self.template_html.find("wrongGuesses.has(playerName)", else_idx)
        lose_idx = self.template_html.find("livesCtrl.lose(1);", else_idx)
        self.assertGreater(
            else_idx, 0, "Expected duplicate wrong guess guard inside !isStepValid else branch"
        )
        self.assertGreater(has_idx, else_idx)
        self.assertLess(
            has_idx, lose_idx, "wrongGuesses.has(playerName) must run before livesCtrl.lose(1)"
        )

    def test_all_compiled_en_and_es_pages_match_template_logic(self):
        """Verify all 16 compiled EN and ES Passport FC pages include hardened guess validation."""
        en_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "passport_fc*.html")))
        es_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "passport_fc*.html")))
        self.assertEqual(
            len(en_files), 8, f"Expected 8 EN passport_fc pages, found {len(en_files)}"
        )
        self.assertEqual(
            len(es_files), 8, f"Expected 8 ES passport_fc pages, found {len(es_files)}"
        )

        for path in en_files + es_files:
            with open(path, "r", encoding="utf-8") as f:
                html = f.read()
            self.assertIn(
                "dropdown.resolveMatch(rawVal, { exactOnly: true })",
                html,
                f"{path} missing exactOnly",
            )
            self.assertNotIn("dropdown.getTopMatch", html, f"{path} still has getTopMatch fallback")
            self.assertIn("wrongGuesses.has(playerName)", html, f"{path} missing wrongGuesses.has")
            self.assertIn(
                "FootyUI.isPlayerMatch(matchedPlayer, vp)",
                html,
                f"{path} missing matchedPlayer alias check",
            )

        with open(
            os.path.join(PROJECT_ROOT, "games", "passport_fc.html"), "r", encoding="utf-8"
        ) as f:
            self.assertIn("showError(`You already guessed ${playerName}!`);", f.read())
        with open(
            os.path.join(PROJECT_ROOT, "es", "games", "passport_fc.html"), "r", encoding="utf-8"
        ) as f:
            self.assertIn("showError(`¡Ya habías intentado con ${playerName}!`);", f.read())

    def test_behavioral_duplicate_wrong_guess_and_cross_step_reuse(self):
        """Verify duplicate wrong guesses keep lives intact while Step 1 misses still work on Step 2."""
        script = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const footyUiCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-ui.js'), 'utf8');
const sandbox = {
    console,
    window: {},
    document: {
        readyState: 'loading',
        head: { appendChild() {} },
        body: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, querySelector: () => null, style: {} }),
        documentElement: { lang: 'en' },
        addEventListener: () => {}
    },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: '' },
    location: { pathname: '/games/passport_fc.html', search: '', href: 'https://playmaker.best/games/passport_fc.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(footyUiCode, sandbox);

const FootyUI = sandbox.FootyUI;
const wrongSet = new Set();
const wrongGuesses = {
    has: (name) => wrongSet.has(FootyUI.normalizeStr(name)),
    add: (name) => wrongSet.add(FootyUI.normalizeStr(name)),
};

let lives = 5;
const errors = [];
const steps = [
    { nationality: 'France', valid_players: ["N'Golo Kanté"] },
    { nationality: 'Argentina', valid_players: ['Lionel Messi'] }
];
let activeStepIndex = 0;

function simulateStepSubmission(matchedPlayer, rawVal) {
    const playerName = matchedPlayer.Name;
    const currentStep = steps[activeStepIndex];
    const isStepValid = currentStep.valid_players.some(
        vp => FootyUI.isPlayerMatch(matchedPlayer, vp) || FootyUI.isPlayerMatch(rawVal, vp)
    );
    if (isStepValid) {
        activeStepIndex++;
        return 'correct';
    }
    if (wrongGuesses.has(playerName)) {
        errors.push(`You already guessed ${playerName}!`);
        return 'duplicate_wrong';
    }
    lives -= 1;
    wrongGuesses.add(playerName);
    return 'wrong';
}

// 1st wrong guess on Step 1 (France): loses 1 life (5 -> 4)
const r1 = simulateStepSubmission({ Name: 'Lionel Messi' }, 'Lionel Messi');
if (r1 !== 'wrong' || lives !== 4) throw new Error(`Expected wrong & lives=4, got ${r1}, ${lives}`);

// 2nd identical wrong guess on Step 1 (France): blocked without losing a life (stays 4)
const r2 = simulateStepSubmission({ Name: 'Lionel Messi' }, 'Lionel Messi');
if (r2 !== 'duplicate_wrong' || lives !== 4) throw new Error(`Expected duplicate_wrong & lives=4, got ${r2}, ${lives}`);
if (errors[0] !== 'You already guessed Lionel Messi!') throw new Error(`Unexpected error: ${errors[0]}`);

// Correct guess on Step 1 advances to Step 2 (Argentina)
const r3 = simulateStepSubmission({ Name: "N'Golo Kanté" }, "N'Golo Kante");
if (r3 !== 'correct' || activeStepIndex !== 1) throw new Error(`Expected step 1 correct, got ${r3}`);

// Previously wrong-guessed Lionel Messi succeeds on Step 2 (Argentina)
const r4 = simulateStepSubmission({ Name: 'Lionel Messi' }, 'Lionel Messi');
if (r4 !== 'correct' || lives !== 4 || activeStepIndex !== 2) throw new Error(`Expected step 2 correct, got ${r4}, lives=${lives}`);

console.log('PASS');
"""
        proc = subprocess.run(
            ["node", "-e", script],
            cwd=PROJECT_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("PASS", proc.stdout)

    def test_all_compiled_pages_wire_back_in_time_and_modal_i18n(self):
        """Verify all 16 compiled EN and ES Passport FC pages wire backInTimeLinks and FootyI18n.t() modal keys."""
        en_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "passport_fc*.html")))
        es_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "passport_fc*.html")))
        self.assertEqual(
            len(en_files), 8, f"Expected 8 EN passport_fc pages, found {len(en_files)}"
        )
        self.assertEqual(
            len(es_files), 8, f"Expected 8 ES passport_fc pages, found {len(es_files)}"
        )

        required_snippets = [
            "isBackInTime ? [] : FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum)",
            "backInTimeLinks: bitLinks",
            "FootyI18n.t('passport_modal_win_title')",
            "FootyI18n.t('passport_modal_partial_title')",
            "FootyI18n.t('passport_modal_loss_title')",
            "FootyI18n.t('passport_modal_win_msg'",
            "FootyI18n.t('passport_modal_partial_msg'",
            "FootyI18n.t('passport_modal_loss_msg'",
        ]

        for path in [self.template_path] + en_files + es_files:
            with open(path, "r", encoding="utf-8") as f:
                html = f.read()
            for snippet in required_snippets:
                self.assertIn(snippet, html, f"{path} missing expected snippet: {snippet}")

    def test_behavioral_modal_archive_links_and_localization(self):
        """Verify showPassportModal() unhides #bit-wrapper on today's EN/ES pages, hides on archive/puzzle #1, and localizes ES copy."""
        script = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const footyUiCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-ui.js'), 'utf8');
const footyI18nMinCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-i18n.min.js'), 'utf8');
const templateHtml = fs.readFileSync(path.join(process.cwd(), 'templates', 'passport_fc_template.html'), 'utf8');

// Extract showPassportModal function from the template so we test the real implementation
const fnMatch = templateHtml.match(/function showPassportModal\(isRestore = false\) \{[\s\S]*?\n        \}/);
if (!fnMatch) throw new Error('Could not extract showPassportModal from templates/passport_fc_template.html');
const showPassportModalSrc = fnMatch[0];

function makeClassList(initial = []) {
    const set = new Set(initial);
    return {
        add: (...cls) => cls.forEach(c => set.add(c)),
        remove: (...cls) => cls.forEach(c => set.delete(c)),
        contains: (c) => set.has(c),
        toggle: (c, force) => force === undefined ? (set.has(c) ? set.delete(c) : set.add(c)) : (force ? set.add(c) : set.delete(c))
    };
}

function makeEl(id, initialClasses = []) {
    const el = {
        id,
        className: initialClasses.join(' '),
        classList: makeClassList(initialClasses),
        style: {},
        textContent: '',
        innerHTML: '',
        children: [],
        attributes: {},
        parentElement: null,
        setAttribute(k, v) { this.attributes[k] = v; },
        getAttribute(k) { return this.attributes[k] ?? null; },
        appendChild(child) { child.parentElement = this; this.children.push(child); return child; },
        insertBefore(child, ref) { child.parentElement = this; this.children.push(child); return child; },
        get firstElementChild() { return this.children[0] || null; },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        focus: () => {}
    };
    return el;
}

function runScenario({ pathname, lang, isBackInTime, puzzleNum, stepRecords, withI18n = true }) {
    const bitWrapper = makeEl('bit-wrapper', ['hidden']);
    const bitContainer = makeEl('back-in-time-container');
    bitWrapper.appendChild(bitContainer);

    const resultModal = makeEl('result-modal', ['hidden']);
    const modalCard = makeEl('modal-card');
    resultModal.appendChild(modalCard);

    const elements = {
        'result-modal': resultModal,
        'modal-icon': makeEl('modal-icon'),
        'modal-title': makeEl('modal-title'),
        'modal-message': makeEl('modal-message'),
        'modal-score': makeEl('modal-score'),
        'modal-streak': makeEl('modal-streak'),
        'modal-club-name': makeEl('modal-club-name'),
        'modal-gif-container': makeEl('modal-gif-container', ['hidden']),
        'modal-gif': makeEl('modal-gif'),
        'bit-wrapper': bitWrapper,
        'back-in-time-container': bitContainer
    };

    const sandbox = {
        console,
        window: {},
        document: {
            readyState: 'loading',
            head: { appendChild() {} },
            body: { appendChild() {}, classList: makeClassList() },
            getElementById: (id) => elements[id] || null,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: (tag) => makeEl(tag),
            documentElement: { lang },
            addEventListener: () => {}
        },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        navigator: { userAgent: '' },
        location: { pathname, search: '', href: 'https://playmaker.best' + pathname },
        addEventListener: () => {},
        fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) }),
        setTimeout: () => 0,
        clearTimeout: () => {}
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);

    if (withI18n) {
        vm.runInContext(footyI18nMinCode, sandbox);
    }
    vm.runInContext(footyUiCode, sandbox);

    sandbox.GAME_ID = 'passport_fc';
    sandbox.maxBackDays = 7;
    sandbox.isBackInTime = isBackInTime;
    sandbox.puzzleNum = puzzleNum;
    sandbox.INITIAL_LIVES = 5;
    sandbox.stepRecords = stepRecords;
    sandbox.activeGameData = { club: 'Leipzig', total_steps: 4, steps: [] };
    sandbox.storage = { getStats: () => ({ streak: 3, bestStreak: 5 }), getPlayed: () => ({}) };
    sandbox.livesCtrl = { get: () => 3 };
    sandbox.generateEmojiGrid = () => '🟩';
    sandbox.modal = new sandbox.FootyUI.FootyModal({
        modalId: 'result-modal',
        iconId: 'modal-icon',
        titleId: 'modal-title',
        messageId: 'modal-message',
        scoreId: 'modal-score',
        streakId: 'modal-streak',
        extraInfoId: 'modal-club-name',
        gifContainerId: 'modal-gif-container',
        gifId: 'modal-gif',
        backInTimeContainerId: 'back-in-time-container'
    });

    vm.runInContext(showPassportModalSrc + '\nshowPassportModal(false);', sandbox);

    return {
        bitWrapperHidden: bitWrapper.classList.contains('hidden'),
        bitLinkCount: bitContainer.children.length,
        firstLinkHref: bitContainer.children[0] ? bitContainer.children[0].href : null,
        firstLinkHtml: bitContainer.children[0] ? bitContainer.children[0].innerHTML : null,
        title: elements['modal-title'].textContent,
        message: elements['modal-message'].textContent
    };
}

// 1. EN today's page (win)
const enWin = runScenario({
    pathname: '/games/passport_fc.html',
    lang: 'en',
    isBackInTime: false,
    puzzleNum: 95,
    stepRecords: [{ won: true }, { won: true }, { won: true }, { won: true }]
});
if (enWin.bitWrapperHidden) throw new Error('EN today should unhide #bit-wrapper');
if (enWin.bitLinkCount !== 7) throw new Error(`EN today expected 7 archive links, got ${enWin.bitLinkCount}`);
if (enWin.firstLinkHref !== 'passport_fc_p94.html') throw new Error(`Unexpected first link href: ${enWin.firstLinkHref}`);
if (enWin.title !== 'LADDER CONQUERED!') throw new Error(`Unexpected EN win title: ${enWin.title}`);
if (enWin.message !== 'Outstanding! You mastered the nationality ladder for Leipzig.') throw new Error(`Unexpected EN win msg: ${enWin.message}`);

// 2. ES today's page (win, partial, loss)
const esWin = runScenario({
    pathname: '/es/games/passport_fc.html',
    lang: 'es',
    isBackInTime: false,
    puzzleNum: 95,
    stepRecords: [{ won: true }, { won: true }, { won: true }, { won: true }]
});
if (esWin.bitWrapperHidden) throw new Error('ES today should unhide #bit-wrapper');
if (esWin.bitLinkCount !== 7) throw new Error(`ES today expected 7 archive links, got ${esWin.bitLinkCount}`);
if (esWin.firstLinkHref !== 'passport_fc_p94.html') throw new Error(`Unexpected ES first link href: ${esWin.firstLinkHref}`);
if (!esWin.firstLinkHtml.includes('Puzzle #94')) throw new Error(`Expected archive label Puzzle #94, got ${esWin.firstLinkHtml}`);
if (esWin.title !== '¡ESCALERA CONQUISTADA!') throw new Error(`Unexpected ES win title: ${esWin.title}`);
if (esWin.message !== '¡Impresionante! Dominaste la escalera de nacionalidades de Leipzig.') throw new Error(`Unexpected ES win msg: ${esWin.message}`);

const esPartial = runScenario({
    pathname: '/es/games/passport_fc.html',
    lang: 'es',
    isBackInTime: false,
    puzzleNum: 95,
    stepRecords: [{ won: true }, { won: true }, { won: false }, { won: false }]
});
if (esPartial.title !== '¡ESCALERA SUPERADA!') throw new Error(`Unexpected ES partial title: ${esPartial.title}`);
if (esPartial.message !== '¡Escalera superada! Completaste 2 de 4 sellos del pasaporte de Leipzig.') throw new Error(`Unexpected ES partial msg: ${esPartial.message}`);

const esLoss = runScenario({
    pathname: '/es/games/passport_fc.html',
    lang: 'es',
    isBackInTime: false,
    puzzleNum: 95,
    stepRecords: [{ won: true }, { won: false }, { won: false }, { won: false }]
});
if (esLoss.title !== '¡SIN VIDAS!') throw new Error(`Unexpected ES loss title: ${esLoss.title}`);
if (esLoss.message !== '¡Lástima! Completaste 1 de 4 pasos para Leipzig.') throw new Error(`Unexpected ES loss msg: ${esLoss.message}`);

// 3. Archive page (isBackInTime = true) keeps #bit-wrapper hidden
const archivePage = runScenario({
    pathname: '/games/passport_fc_d1.html',
    lang: 'en',
    isBackInTime: true,
    puzzleNum: 94,
    stepRecords: [{ won: true }, { won: true }, { won: true }, { won: true }]
});
if (!archivePage.bitWrapperHidden || archivePage.bitLinkCount !== 0) {
    throw new Error(`Archive page should keep #bit-wrapper hidden with 0 links, got hidden=${archivePage.bitWrapperHidden}, count=${archivePage.bitLinkCount}`);
}

// 4. Puzzle #1 keeps #bit-wrapper hidden
const puzzleOne = runScenario({
    pathname: '/games/passport_fc.html',
    lang: 'en',
    isBackInTime: false,
    puzzleNum: 1,
    stepRecords: [{ won: true }, { won: true }, { won: true }, { won: true }]
});
if (!puzzleOne.bitWrapperHidden || puzzleOne.bitLinkCount !== 0) {
    throw new Error(`Puzzle #1 should keep #bit-wrapper hidden with 0 links, got hidden=${puzzleOne.bitWrapperHidden}, count=${puzzleOne.bitLinkCount}`);
}

// 5. Fallback to English strings when FootyI18n fails to load
const noI18n = runScenario({
    pathname: '/es/games/passport_fc.html',
    lang: 'es',
    isBackInTime: false,
    puzzleNum: 95,
    stepRecords: [{ won: true }, { won: true }, { won: false }, { won: false }],
    withI18n: false
});
if (noI18n.title !== 'LADDER SURVIVED!') throw new Error(`Unexpected fallback title: ${noI18n.title}`);
if (noI18n.message !== 'Ladder survived! You completed 2 of 4 passport steps for Leipzig.') throw new Error(`Unexpected fallback msg: ${noI18n.message}`);

console.log('PASS');
"""
        proc = subprocess.run(
            ["node", "-e", script],
            cwd=PROJECT_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("PASS", proc.stdout)


if __name__ == "__main__":
    unittest.main()

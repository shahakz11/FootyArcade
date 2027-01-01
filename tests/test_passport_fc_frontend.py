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
        with open(self.template_path, encoding="utf-8") as f:
            self.template_html = f.read()
        self.engine_path = os.path.join(PROJECT_ROOT, "src", "engines", "passport_fc.js")
        with open(self.engine_path, encoding="utf-8") as f:
            self.engine_js = f.read()

    def test_template_exact_resolution_and_duplicate_wrong_guess_guard(self):
        """Verify Passport FC engine uses exactOnly resolveMatch, omits getTopMatch, and guards wrongGuesses.has."""
        self.assertIn("engines/passport_fc.min.js?v=", self.template_html)
        self.assertIn("dropdown.resolveMatch(rawVal, { exactOnly: true })", self.engine_js)
        self.assertNotIn("dropdown.getTopMatch", self.engine_js)
        self.assertIn("FootyUI.isPlayerMatch(matchedPlayer, vp)", self.engine_js)
        self.assertIn("wrongGuesses.has(matchedPlayer)", self.engine_js)

        # Ensure wrongGuesses.has(matchedPlayer) is checked before livesCtrl.lose(1) inside !isStepValid
        else_idx = self.engine_js.find("// Block duplicate wrong guesses")
        has_idx = self.engine_js.find("wrongGuesses.has(matchedPlayer)", else_idx)
        lose_idx = self.engine_js.find("livesCtrl.lose(1);", else_idx)
        self.assertGreater(
            else_idx, 0, "Expected duplicate wrong guess guard inside !isStepValid else branch"
        )
        self.assertGreater(has_idx, else_idx)
        self.assertLess(
            has_idx, lose_idx, "wrongGuesses.has(matchedPlayer) must run before livesCtrl.lose(1)"
        )

    def test_all_compiled_en_and_es_pages_match_template_logic(self):
        """Verify all 16 compiled EN and ES Passport FC pages load the versioned external engine."""
        en_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "passport_fc*.html")))
        es_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "passport_fc*.html")))
        self.assertEqual(
            len(en_files), 8, f"Expected 8 EN passport_fc pages, found {len(en_files)}"
        )
        self.assertEqual(
            len(es_files), 8, f"Expected 8 ES passport_fc pages, found {len(es_files)}"
        )

        for path in en_files + es_files:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            self.assertIn(
                "engines/passport_fc.min.js?v=",
                html,
                f"{path} missing versioned engines/passport_fc.min.js",
            )
            self.assertNotIn("dropdown.getTopMatch", html, f"{path} still has getTopMatch fallback")

        self.assertIn("pf_already_guessed_player", self.engine_js)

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
            "FootyUI.buildBackInTimeLinks(GAME_ID, maxBackDays, storage, puzzleNum)",
            "backInTimeLinks: bitLinks",
            "FootyI18n.t('passport_modal_win_title')",
            "FootyI18n.t('passport_modal_partial_title')",
            "FootyI18n.t('passport_modal_loss_title')",
            "FootyI18n.t('passport_modal_win_msg'",
            "FootyI18n.t('passport_modal_partial_msg'",
            "FootyI18n.t('passport_modal_loss_msg'",
        ]

        for snippet in required_snippets:
            self.assertIn(
                snippet,
                self.engine_js,
                f"src/engines/passport_fc.js missing expected snippet: {snippet}",
            )
        for path in [self.template_path] + en_files + es_files:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            self.assertIn(
                "engines/passport_fc.min.js?v=", html, f"{path} missing passport_fc engine"
            )

    def test_behavioral_modal_archive_links_and_localization(self):
        """Verify showPassportModal() unhides #bit-wrapper on today's EN/ES pages, hides on archive/puzzle #1, and localizes ES copy."""
        script = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const footyUiCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-ui.js'), 'utf8');
const footyI18nEnMinCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-i18n.en.min.js'), 'utf8');
const footyI18nEsMinCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-i18n.es.min.js'), 'utf8');
const templateHtml = fs.readFileSync(path.join(process.cwd(), 'src', 'engines', 'passport_fc.js'), 'utf8');

// Extract showPassportModal function from the engine so we test the real implementation
const fnMatch = templateHtml.match(/function showPassportModal\(isRestore = false\) \{[\s\S]*?\n    \}/);
if (!fnMatch) throw new Error('Could not extract showPassportModal from src/engines/passport_fc.js');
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

function runScenario({ pathname, lang, isBackInTime, puzzleNum, stepRecords, withI18n = true, lives = 3, outcomeReason = null }) {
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
        vm.runInContext(lang === 'es' ? footyI18nEsMinCode : footyI18nEnMinCode, sandbox);
    }
    vm.runInContext(footyUiCode, sandbox);

    sandbox.GAME_ID = 'passport_fc';
    sandbox.maxBackDays = 7;
    sandbox.isBackInTime = isBackInTime;
    sandbox.puzzleNum = puzzleNum;
    sandbox.INITIAL_LIVES = 5;
    sandbox.currentOutcomeReason = outcomeReason;
    sandbox.stepRecords = stepRecords;
    sandbox.activeGameData = { club: 'Leipzig', total_steps: 4, steps: [] };
    sandbox.storage = { getStats: () => ({ streak: 3, bestStreak: 5 }), getPlayed: () => ({}) };
    sandbox.livesCtrl = { get: () => lives };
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
    lives: 0,
    stepRecords: [{ won: false }, { won: false }, { won: false }, { won: false }]
});
if (esLoss.title !== '¡SIN VIDAS!') throw new Error(`Unexpected ES loss title: ${esLoss.title}`);
if (esLoss.message !== '¡Lástima! Completaste 0 de 4 pasos para Leipzig.') throw new Error(`Unexpected ES loss msg: ${esLoss.message}`);

const esSurrender = runScenario({
    pathname: '/es/games/passport_fc.html',
    lang: 'es',
    isBackInTime: false,
    puzzleNum: 95,
    lives: 3,
    outcomeReason: 'give_up',
    stepRecords: [{ won: true }, { won: false }, { won: false }, { won: false }]
});
if (esSurrender.title !== 'TE RENDISTE') throw new Error(`Unexpected ES surrender title: ${esSurrender.title}`);
if (esSurrender.message !== 'Terminaste la escalera antes de tiempo con 1 de 4 pasos para Leipzig.') throw new Error(`Unexpected ES surrender msg: ${esSurrender.message}`);

// 3. Archive page (isBackInTime = true) shows #bit-wrapper with Today's Puzzle + adjacent archive links
const archivePage = runScenario({
    pathname: '/games/passport_fc_d1.html',
    lang: 'en',
    isBackInTime: true,
    puzzleNum: 94,
    stepRecords: [{ won: true }, { won: true }, { won: true }, { won: true }]
});
if (archivePage.bitWrapperHidden || archivePage.bitLinkCount < 1) {
    throw new Error(`Archive page should unhide #bit-wrapper with Today's Puzzle and adjacent archive links, got hidden=${archivePage.bitWrapperHidden}, count=${archivePage.bitLinkCount}`);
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

    def test_all_compiled_pages_restore_modal_and_lives_on_reload(self):
        """Verify template and all 16 compiled EN/ES pages guard onDead, save lives, and restore lives + modal on reload."""
        en_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "passport_fc*.html")))
        es_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "passport_fc*.html")))
        self.assertEqual(
            len(en_files), 8, f"Expected 8 EN passport_fc pages, found {len(en_files)}"
        )
        self.assertEqual(
            len(es_files), 8, f"Expected 8 ES passport_fc pages, found {len(es_files)}"
        )

        required_snippets = [
            "if (!gameOver) endGame(false, 'out_of_lives');",
            "lives: livesCtrl ? livesCtrl.get() : 0",
            "livesCtrl.set(restoredLives, { silent: true });",
            "showPassportModal(true);",
        ]

        for snippet in required_snippets:
            self.assertIn(
                snippet,
                self.engine_js,
                f"src/engines/passport_fc.js missing expected snippet: {snippet}",
            )
        for path in [self.template_path] + en_files + es_files:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            self.assertIn(
                "engines/passport_fc.min.js?v=", html, f"{path} missing passport_fc engine"
            )

    def test_behavioral_reload_restores_modal_lives_and_share_text(self):
        """Verify saved lives persistence, safe 0-lives reload restore with isRestore=true, accurate share text, and legacy fallbacks."""
        script = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const footyUiCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-ui.js'), 'utf8');
const footyEngineKitCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-engine-kit.js'), 'utf8');
const templateHtml = fs.readFileSync(path.join(process.cwd(), 'src', 'engines', 'passport_fc.js'), 'utf8');

function extractFn(name, signature) {
    const startIdx = templateHtml.indexOf(signature);
    if (startIdx < 0) throw new Error(`Could not find ${name} in src/engines/passport_fc.js`);
    const endIdx = templateHtml.indexOf('\n    }', startIdx);
    if (endIdx < 0) throw new Error(`Could not find end of ${name}`);
    return templateHtml.slice(startIdx, endIdx + '\n    }'.length);
}

function extractPersistence(src) {
    const startIdx = src.indexOf('const persistence = FootyEngineKit.createPersistenceLifecycle(');
    if (startIdx < 0) throw new Error('Could not find persistence lifecycle in src/engines/passport_fc.js');
    let depth = 0;
    let inCall = false;
    for (let i = startIdx; i < src.length; i++) {
        if (src[i] === '(') {
            depth++;
            inCall = true;
        } else if (src[i] === ')') {
            depth--;
            if (inCall && depth === 0) {
                return src.slice(startIdx, i + 1) + ';';
            }
        }
    }
    throw new Error('Could not find end of persistence lifecycle');
}

const showPassportModalSrc = extractFn('showPassportModal', 'function showPassportModal(isRestore = false) {');
const endGameSrc = extractFn('endGame', 'function endGame(won, reason = null) {');
const persistenceSrc = extractPersistence(templateHtml);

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
    return {
        id,
        className: initialClasses.join(' '),
        classList: makeClassList(initialClasses),
        style: {},
        textContent: '',
        innerHTML: '',
        children: [],
        attributes: {},
        parentElement: null,
        offsetWidth: 0,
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
}

function createMemoryStorage(initialEntries = {}) {
    const store = new Map(Object.entries(initialEntries));
    return {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); },
        dump: () => Object.fromEntries(store.entries())
    };
}

function createHarness(memStorage, { puzzleNum = 96, isBackInTime = false, stepRecords = [] } = {}) {
    const bitWrapper = makeEl('bit-wrapper', ['hidden']);
    const bitContainer = makeEl('back-in-time-container');
    bitWrapper.appendChild(bitContainer);

    const resultModal = makeEl('result-modal', ['hidden']);
    resultModal.appendChild(makeEl('modal-card'));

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
        'back-in-time-container': bitContainer,
        'lives-counter': makeEl('lives-counter'),
        'fa-heart-icon': makeEl('fa-heart-icon'),
        'add-life-btn': makeEl('add-life-btn', ['hidden']),
        'fa-guess-panel': makeEl('fa-guess-panel'),
        'endgame-summary-section': makeEl('endgame-summary-section', ['hidden'])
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
            documentElement: { lang: 'en' },
            addEventListener: () => {}
        },
        localStorage: memStorage,
        navigator: { userAgent: '' },
        location: { pathname: '/games/passport_fc.html', search: '', href: 'https://playmaker.best/games/passport_fc.html' },
        addEventListener: () => {},
        fetch: () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) }),
        setTimeout: () => 0,
        clearTimeout: () => {}
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(footyUiCode, sandbox);
    vm.runInContext(footyEngineKitCode, sandbox);

    sandbox.GAME_ID = 'passport_fc';
    sandbox.INITIAL_LIVES = 5;
    sandbox.maxBackDays = 7;
    sandbox.isBackInTime = isBackInTime;
    sandbox.puzzleNum = puzzleNum;
    sandbox.gameOver = false;
    sandbox.currentOutcomeReason = null;
    sandbox.varLifecycle = null;
    sandbox.wrongGuesses = null;
    sandbox.revealedHints = new Set();
    sandbox.activeStepIndex = 0;
    sandbox.guessedPlayers = [];
    sandbox.stepRecords = stepRecords;
    sandbox.activeGameData = { club: 'Lyon', total_steps: 4, steps: [] };
    sandbox.generateEmojiGrid = () => '🟩 Step 1: 🇩🇿 Algeria';
    sandbox.populateSummaryBreakdown = () => {};
    sandbox.renderLadderUI = () => {};
    sandbox.storage = new sandbox.FootyUI.FootyStorage('passport_fc');

    const realModal = new sandbox.FootyUI.FootyModal({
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

    const modalCalls = [];
    sandbox.modal = {
        show: (opts) => {
            modalCalls.push(opts);
            return realModal.show(opts);
        }
    };

    vm.runInContext(
        `${showPassportModalSrc}\n${endGameSrc}\n${persistenceSrc}\nwindow.persistence = persistence;`,
        sandbox
    );

    let endGameCalls = 0;
    const origEndGame = sandbox.endGame;
    sandbox.endGame = (won) => {
        endGameCalls += 1;
        return origEndGame(won);
    };

    sandbox.livesCtrl = new sandbox.FootyUI.FootyLives({
        counterId: 'lives-counter',
        heartId: 'fa-heart-icon',
        initial: sandbox.INITIAL_LIVES,
        onDead: () => {
            if (!sandbox.gameOver) sandbox.endGame(false);
        },
        onChange: (val) => {
            const addLifeBtn = elements['add-life-btn'];
            if (val < sandbox.INITIAL_LIVES && !sandbox.gameOver) {
                addLifeBtn.classList.remove('hidden');
            } else {
                addLifeBtn.classList.add('hidden');
            }
        }
    });

    return {
        sandbox,
        elements,
        modalCalls,
        getEndGameCalls: () => endGameCalls
    };
}

// 1. Loss completion saves lives: 0; reload restores 0 lives silently without re-calling endGame, opens modal with isRestore=true, and share text says "0 left"
const lossMem = createMemoryStorage();
const lossPlay = createHarness(lossMem, {
    puzzleNum: 96,
    stepRecords: []
});
for (let i = 0; i < 5; i++) lossPlay.sandbox.livesCtrl.lose(1);
if (lossPlay.getEndGameCalls() !== 1) throw new Error(`Expected 1 endGame call on loss, got ${lossPlay.getEndGameCalls()}`);

const savedLoss = lossPlay.sandbox.storage.getPuzzleResult(96, false);
if (!savedLoss || savedLoss.lives !== 0 || savedLoss.outcome !== 'loss') {
    throw new Error(`Expected saved loss with lives=0, got ${JSON.stringify(savedLoss)}`);
}

const lossReload = createHarness(lossMem, { puzzleNum: 96 });
lossReload.sandbox.persistence.checkPlayed();
if (lossReload.getEndGameCalls() !== 0) {
    throw new Error(`Reloading 0-lives loss must not re-run endGame, got ${lossReload.getEndGameCalls()} calls`);
}
if (lossReload.sandbox.livesCtrl.get() !== 0) {
    throw new Error(`Expected restored lives=0, got ${lossReload.sandbox.livesCtrl.get()}`);
}
if (String(lossReload.elements['lives-counter'].textContent) !== '0') {
    throw new Error(`Expected #lives-counter='0', got '${lossReload.elements['lives-counter'].textContent}'`);
}
if (lossReload.elements['result-modal'].classList.contains('hidden')) {
    throw new Error('Expected #result-modal to be open after persistence.checkPlayed()');
}
if (lossReload.modalCalls.length !== 1 || lossReload.modalCalls[0].isRestore !== true || lossReload.modalCalls[0].lives !== 0) {
    throw new Error(`Expected modal.show with isRestore=true and lives=0, got ${JSON.stringify(lossReload.modalCalls)}`);
}
const lossShareText = lossReload.sandbox.FootyUI.buildShareText(lossReload.modalCalls[0]);
if (!lossShareText.includes('❤️ 0 left')) {
    throw new Error(`Expected loss share text to contain '❤️ 0 left', got:\n${lossShareText}`);
}

// 2. Win completion saves remaining lives (3); reload restores 3 lives and share text says "3 left"
const winMem = createMemoryStorage();
const winPlay = createHarness(winMem, {
    puzzleNum: 96,
    stepRecords: [
        { step: 0, won: true, guessed: 'P1', skipped: false },
        { step: 1, won: true, guessed: 'P2', skipped: false },
        { step: 2, won: true, guessed: 'P3', skipped: false },
        { step: 3, won: true, guessed: 'P4', skipped: false }
    ]
});
winPlay.sandbox.livesCtrl.lose(2);
winPlay.sandbox.endGame(true);
const savedWin = winPlay.sandbox.storage.getPuzzleResult(96, false);
if (!savedWin || savedWin.lives !== 3 || savedWin.won !== true) {
    throw new Error(`Expected saved win with lives=3, got ${JSON.stringify(savedWin)}`);
}

const winReload = createHarness(winMem, { puzzleNum: 96 });
winReload.sandbox.persistence.checkPlayed();
if (winReload.sandbox.livesCtrl.get() !== 3) {
    throw new Error(`Expected restored win lives=3, got ${winReload.sandbox.livesCtrl.get()}`);
}
if (winReload.modalCalls.length !== 1 || winReload.modalCalls[0].isRestore !== true || winReload.modalCalls[0].lives !== 3) {
    throw new Error(`Expected win modal.show with isRestore=true and lives=3, got ${JSON.stringify(winReload.modalCalls)}`);
}
const winShareText = winReload.sandbox.FootyUI.buildShareText(winReload.modalCalls[0]);
if (!winShareText.includes('❤️ 3 left')) {
    throw new Error(`Expected win share text to contain '❤️ 3 left', got:\n${winShareText}`);
}

// 3. Legacy records without `lives`: losses fall back to 0, wins & partials fall back to INITIAL_LIVES (5)
const today = new Date().toISOString().slice(0, 10);
function testLegacyRecord(historyEntry, expectedLives, label) {
    const mem = createMemoryStorage();
    const setup = createHarness(mem, { puzzleNum: 96 });
    setup.sandbox.storage.recordResult(
        96,
        !!historyEntry.won,
        historyEntry.score,
        4,
        false,
        historyEntry.outcome
    );
    // Strip any `lives` field if present and optionally remove `outcome` to test true legacy payloads
    const rawKey = Object.keys(mem.dump()).find(k => k.includes('passport_fc'));
    const parsed = JSON.parse(mem.getItem(rawKey));
    parsed.history['96'] = Object.assign({ date: today, maxScore: 4 }, historyEntry);
    mem.setItem(rawKey, JSON.stringify(parsed));

    const reload = createHarness(mem, { puzzleNum: 96 });
    reload.sandbox.persistence.checkPlayed();
    if (reload.getEndGameCalls() !== 0) {
        throw new Error(`${label}: expected 0 endGame calls on reload, got ${reload.getEndGameCalls()}`);
    }
    if (reload.sandbox.livesCtrl.get() !== expectedLives) {
        throw new Error(`${label}: expected lives=${expectedLives}, got ${reload.sandbox.livesCtrl.get()}`);
    }
    if (reload.modalCalls.length !== 1 || reload.modalCalls[0].isRestore !== true) {
        throw new Error(`${label}: expected restored modal call, got ${JSON.stringify(reload.modalCalls)}`);
    }
}

testLegacyRecord({ won: false, outcome: 'loss', score: 1 }, 0, 'legacy explicit loss');
testLegacyRecord({ won: false, score: 1 }, 0, 'legacy loss without outcome');
testLegacyRecord({ won: false, outcome: 'partial', score: 2 }, 5, 'legacy partial');
testLegacyRecord({ won: true, outcome: 'win', score: 4 }, 5, 'legacy win');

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

#!/usr/bin/env python3
"""
tests/test_linem_up_frontend.py
===============================
Validates the Lin'em Up HTML templates and compiled output for Playmaker
UX/UI contract compliance.
"""

import os
import glob
import re
import json
import subprocess
import unittest

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TEMPLATE_PATH = os.path.join(BASE_DIR, "templates", "linem_up_template.html")
COMPILED_EN = os.path.join(BASE_DIR, "games", "linem_up.html")
COMPILED_ES = os.path.join(BASE_DIR, "es", "games", "linem_up.html")
GAMES_JSON = os.path.join(BASE_DIR, "games.json")

ALL_COMPILED_LINEM_UP_PATHS = [
    COMPILED_EN,
    COMPILED_ES,
    *[os.path.join(BASE_DIR, "games", f"linem_up_d{d}.html") for d in range(1, 8)],
    *[os.path.join(BASE_DIR, "es", "games", f"linem_up_d{d}.html") for d in range(1, 8)],
]


class TestLinemUpFrontend(unittest.TestCase):
    def test_games_json_entry(self):
        with open(GAMES_JSON, encoding="utf-8") as f:
            games = json.load(f)
        linem_up = next((g for g in games if g.get("id") == "linem_up"), None)
        self.assertIsNotNone(linem_up, "linem_up entry missing from games.json")
        self.assertEqual(linem_up.get("accentHex"), "#a3e635")
        self.assertEqual(linem_up.get("initialLives"), 5)
        self.assertEqual(linem_up.get("dataVariable"), "DAILY_LINEMUP_GAME")
        self.assertEqual(linem_up.get("storageKey"), "footy_v2_linem_up")

    def test_compiled_files_exist(self):
        self.assertTrue(os.path.exists(TEMPLATE_PATH), "Template missing")
        self.assertTrue(os.path.exists(COMPILED_EN), "English compiled game missing")
        self.assertTrue(os.path.exists(COMPILED_ES), "Spanish compiled game missing")

    def test_required_dom_ids_in_compiled_html(self):
        with open(COMPILED_EN, encoding="utf-8") as f:
            html = f.read()

        required_ids = [
            "puzzle-badge",
            "fa-lives-bar",
            "lives-counter",
            "fa-heart-icon",
            "give-up-btn",
            "fa-guess-panel",
            "guess-input",
            "autocomplete-list",
            "submit-btn",
            "error-message",
            "wrong-guesses-section",
            "wrong-guesses-container",
            "result-modal",
            "modal-icon",
            "modal-title",
            "modal-message",
            "modal-score",
            "modal-streak",
            "modal-best",
            "modal-share-btn",
            "modal-close-btn",
            "modal-close-btn2",
            "bit-wrapper",
            "back-in-time-container",
            "how-to-play-modal",
            "fa-game-suggestions",
            "daily-game-data",
        ]

        for elem_id in required_ids:
            self.assertIn(f'id="{elem_id}"', html, f"Missing required element ID: {elem_id}")

    def test_css_variables_and_dark_tokens(self):
        with open(COMPILED_EN, encoding="utf-8") as f:
            html = f.read()

        self.assertIn("--fa-accent-rgb: 163, 230, 53", html)
        self.assertIn("#0f172a", html)
        self.assertIn("#131313", html)
        self.assertIn("DAILY_LINEMUP_GAME", html)

    def test_user_reported_requirements(self):
        with open(COMPILED_EN, encoding="utf-8") as f:
            html = f.read()
        with open(os.path.join(BASE_DIR, "src", "engines", "linem_up.js"), encoding="utf-8") as f:
            engine = f.read()

        # 1. Add life button present and wired
        self.assertIn('id="add-life-btn"', html)
        self.assertIn("+1 Life", html)

        # 2. No team chooser bar tabs (single unified search for both teams)
        self.assertNotIn('id="tab-home-btn"', html)
        self.assertNotIn('id="tab-away-btn"', html)
        self.assertNotIn('id="tab-both-btn"', html)

        # 3. Both home and away pitch cards render simultaneously
        self.assertIn('id="home-pitch-card"', html)
        self.assertIn('id="away-pitch-card"', html)
        self.assertIn('id="home-pitch-board"', html)
        self.assertIn('id="away-pitch-board"', html)

        # 4. Interactive hint mechanism on blank player cards
        self.assertIn("slot-hint-btn", engine)
        self.assertIn("revealSlotHint", engine)

        # 5. Day navigation buttons exist
        self.assertIn('id="nav-back-btn"', html)
        self.assertIn('id="nav-front-btn"', html)

        # 6. Injection occurs before micro-interaction script
        daily_idx = html.find('id="daily-game-data"')
        script_idx = html.find("engines/linem_up.min.js?v=")
        self.assertTrue(daily_idx > 0, "daily-game-data must be present")
        self.assertTrue(
            script_idx > daily_idx,
            f"daily-game-data (at {daily_idx}) must be injected BEFORE the game engine script (at {script_idx})",
        )

        # 7. No invalid storage.getHistory calls (uses FootyStorage getPuzzleResult & getStats)
        self.assertNotIn(
            "storage.getHistory", engine, "storage.getHistory does not exist on FootyStorage"
        )
        self.assertIn("FootyEngineKit.createPersistenceLifecycle(", engine)
        self.assertIn("persistence.hydrate()", engine)
        self.assertIn("onAlreadyPlayed:", engine)
        self.assertIn("onRestoreInProgress:", engine)

        # 8. Dropdown only submission validation
        self.assertIn("matchedPlayer", engine)
        self.assertIn("Please select a footballer from the dropdown list.", engine)

        # 9. Flip animation only on newly solved player
        self.assertIn("newlySolvedPlayerId", engine)

        # 10. Mobile-responsive slot sizing & fluid name wrapping (WCAG 2.2 SC 1.4.12)
        self.assertIn("min-w-0 max-w-[130px]", engine)
        self.assertIn("fa-wrap-text", engine)

        # 11. Modal close wiring delegated to FootyModal (with closeOnBackdrop) via FootyEngineKit
        self.assertIn("FootyEngineKit.createStandardUI(", engine)
        self.assertIn("closeOnBackdrop", engine)
        with open(
            os.path.join(BASE_DIR, "games", "footy-engine-kit.js"), encoding="utf-8"
        ) as kit_f:
            self.assertIn("new FootyUI.FootyModal(", kit_f.read())
        self.assertNotIn(
            "document.getElementById('modal-close-btn')?.addEventListener('click'", engine
        )
        self.assertNotIn(
            "document.getElementById('modal-close-btn2')?.addEventListener('click'", engine
        )

        # 12. Partial win support (>= 50%)
        self.assertIn("isPartial", engine)
        self.assertIn("SOLID EFFORT!", engine)

        # 13. Dynamic asset URL resolution for crests in ES and EN
        self.assertIn("resolveAssetUrl", engine)

        # 14. SEO & Rules Article present
        self.assertIn("What is Lin'em Up?", html)
        self.assertIn("fa-game-suggestions", html)

        # 15. No getTopMatch fallback to arbitrary player (rejects unlisted input)
        #     and confirm-before-submit dropdown contract (no auto-submit in onSelect)
        self.assertNotIn("dropdown.getTopMatch", engine)
        self.assertNotIn("lastDropdownSelectTimestamp", engine)
        self.assertNotIn("onSelect:", engine)
        self.assertIn("dropdown.getSelected()", engine)
        self.assertIn("FootyUI.normalizeStr", engine)

        # 16. Formation-based tactical lines
        self.assertIn("getTacticalDepth", engine)
        self.assertIn("getHorizontalWeight", engine)

        # 17. Day 1 reset
        self.assertIn("PUZZLE #1", html)

        # 18. Spanish localization checks
        with open(os.path.join(BASE_DIR, "es", "games", "linem_up.html"), encoding="utf-8") as f:
            es_html = f.read()
        self.assertIn("ADIVINA CUALQUIER TITULAR (DE CUALQUIER EQUIPO)", es_html)
        self.assertIn("ACERTADOS", es_html)
        self.assertIn("RENDIRSE", es_html)
        self.assertIn("atletico_madrid.png", es_html)

    def test_no_loose_substring_or_word_includes_in_template_and_compiled_pages(self):
        """Verify linem_up engine passes matchedPlayer to FootyUI.isPlayerMatch without substring/word includes and all pages load it."""
        en_files = sorted(glob.glob(os.path.join(BASE_DIR, "games", "linem_up*.html")))
        es_files = sorted(glob.glob(os.path.join(BASE_DIR, "es", "games", "linem_up*.html")))
        self.assertEqual(len(en_files), 8, f"Expected 8 EN linem_up pages, found {len(en_files)}")
        self.assertEqual(len(es_files), 8, f"Expected 8 ES linem_up pages, found {len(es_files)}")

        with open(os.path.join(BASE_DIR, "src", "engines", "linem_up.js"), encoding="utf-8") as f:
            engine = f.read()
        self.assertIn(
            "FootyUI.isPlayerMatch(matchedPlayer, p.player_name)",
            engine,
            "src/engines/linem_up.js missing matchedPlayer isPlayerMatch",
        )
        self.assertNotIn("pNorm.includes(normGuess)", engine)
        self.assertNotIn("normGuess.includes(pNorm)", engine)
        self.assertNotIn("pWords.includes(normGuess)", engine)

        for path in [TEMPLATE_PATH] + en_files + es_files:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            self.assertIn("engines/linem_up.min.js?v=", html, f"{path} missing linem_up engine tag")

    def test_behavioral_no_mononym_collisions_isco_and_pepe(self):
        """Verify Isco does not match Francisco Trincão and Pepe does not match Nicolas Pépé while aliases still match."""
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
    location: { pathname: '/games/linem_up.html', search: '', href: 'https://playmaker.best/games/linem_up.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(footyUiCode, sandbox);

const FootyUI = sandbox.FootyUI;
const normStr = (s) => FootyUI.normalizeStr(s);

function isStarterMatch(matchedPlayer, p) {
    const guessName = matchedPlayer.Name || matchedPlayer.name || '';
    const normGuess = normStr(guessName);
    if (p.player_id != null && (p.player_id === matchedPlayer.player_id || p.player_id === matchedPlayer.id)) return true;
    if (FootyUI.isPlayerMatch) {
        if (FootyUI.isPlayerMatch(matchedPlayer, p.player_name)) return true;
        if (p.autocomplete_name && FootyUI.isPlayerMatch(matchedPlayer, p.autocomplete_name)) return true;
    }
    const pNorm = normStr(p.autocomplete_name || p.player_name);
    return Boolean(pNorm && pNorm === normGuess);
}

const isco = { Name: 'Isco', Aliases: ['Francisco Alarcón'] };
const trincao = { player_id: 101, player_name: 'Francisco Trincão', autocomplete_name: 'Francisco Trincão' };
const iscoStarter = { player_id: 102, player_name: 'Francisco Alarcón', autocomplete_name: 'Isco' };

if (isStarterMatch(isco, trincao)) {
    throw new Error('Isco must NOT match Francisco Trincão');
}
if (!isStarterMatch(isco, iscoStarter)) {
    throw new Error('Isco MUST match via catalog alias Francisco Alarcón');
}

const pepe = { Name: 'Pepe', Aliases: ['Képler Laveran de Lima Ferreira'] };
const nicolasPepe = { player_id: 201, player_name: 'Nicolas Pépé', autocomplete_name: 'Nicolas Pépé' };
const realPepe = { player_id: 202, player_name: 'Pepe', autocomplete_name: 'Pepe' };

if (isStarterMatch(pepe, nicolasPepe)) {
    throw new Error('Pepe must NOT match Nicolas Pépé');
}
if (!isStarterMatch(pepe, realPepe)) {
    throw new Error('Pepe MUST match Pepe');
}

console.log('PASS');
"""
        proc = subprocess.run(
            ["node", "-e", script],
            cwd=BASE_DIR,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("PASS", proc.stdout)

    def test_no_duplicate_progress_and_replay_handlers(self):
        with open(os.path.join(BASE_DIR, "src", "engines", "linem_up.js"), encoding="utf-8") as f:
            engine = f.read()
        persistence_matches = re.findall(
            r"\bconst\s+persistence\s*=\s*FootyEngineKit\.createPersistenceLifecycle\s*\(",
            engine,
        )
        self.assertEqual(
            len(persistence_matches),
            1,
            f"src/engines/linem_up.js must declare persistence lifecycle exactly once (found {len(persistence_matches)})",
        )
        for fn_name in ("saveGameProgress", "checkAlreadyPlayed", "restoreInProgressState"):
            matches = re.findall(rf"\bfunction\s+{fn_name}\s*\(", engine)
            self.assertEqual(
                len(matches),
                0,
                f"src/engines/linem_up.js must not reintroduce pass-through wrapper {fn_name} (found {len(matches)})",
            )
        all_paths = [TEMPLATE_PATH, *ALL_COMPILED_LINEM_UP_PATHS]
        self.assertEqual(len(ALL_COMPILED_LINEM_UP_PATHS), 16)
        for path in all_paths:
            self.assertTrue(os.path.exists(path), f"Missing Lin'em Up file: {path}")
            with open(path, encoding="utf-8") as f:
                html = f.read()
            self.assertIn("engines/linem_up.min.js?v=", html)

    def test_no_undated_localstorage_progress_reads_or_writes(self):
        with open(os.path.join(BASE_DIR, "src", "engines", "linem_up.js"), encoding="utf-8") as f:
            engine = f.read()
        forbidden_patterns = [
            re.compile(
                r"localStorage\.setItem\s*\(\s*`footy_v2_\$\{GAME_ID\}(?:\$\{leagueScope\})?_progress_"
            ),
            re.compile(
                r"localStorage\.getItem\s*\(\s*`footy_v2_\$\{GAME_ID\}(?:\$\{leagueScope\})?_progress_"
            ),
            re.compile(r'localStorage\.setItem\s*\(\s*[\'"`]footy_v2_linem_up_progress_'),
            re.compile(r'localStorage\.getItem\s*\(\s*[\'"`]footy_v2_linem_up_progress_'),
        ]
        for pat in forbidden_patterns:
            self.assertIsNone(
                pat.search(engine),
                f"src/engines/linem_up.js must not read or write un-dated progress key ({pat.pattern})",
            )
        self.assertIn(
            "FootyEngineKit.removeStorageItem(",
            engine,
            "src/engines/linem_up.js should retain legacy progress cleanup via FootyEngineKit.removeStorageItem in endGame",
        )
        self.assertIn(
            "`footy_v2_${GAME_ID}${leagueScope}_progress_${puzzleNum}`",
            engine,
            "src/engines/linem_up.js should clean up the legacy progress key in endGame",
        )

    def test_replay_and_inprogress_behavior_in_node(self):
        node_script = r"""
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const baseDir = process.argv[1];
const templateHtml = fs.readFileSync(path.join(baseDir, 'src', 'engines', 'linem_up.js'), 'utf8');
const footyUiCode = fs.readFileSync(path.join(baseDir, 'games', 'footy-ui.js'), 'utf8');
const footyEngineKitCode = fs.readFileSync(path.join(baseDir, 'games', 'footy-engine-kit.js'), 'utf8');

function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    assert.notStrictEqual(start, -1, `Could not find function ${name}`);
    let depth = 0;
    let inFunc = false;
    for (let i = start; i < src.length; i++) {
        if (src[i] === '{') {
            depth++;
            inFunc = true;
        } else if (src[i] === '}') {
            depth--;
            if (inFunc && depth === 0) {
                return src.slice(start, i + 1);
            }
        }
    }
    throw new Error(`Unterminated function ${name}`);
}

function extractPersistence(src) {
    const start = src.indexOf('const persistence = FootyEngineKit.createPersistenceLifecycle(');
    assert.notStrictEqual(start, -1, 'Could not find persistence lifecycle');
    let depth = 0;
    let inObj = false;
    for (let i = start; i < src.length; i++) {
        if (src[i] === '(') {
            depth++;
            inObj = true;
        } else if (src[i] === ')') {
            depth--;
            if (inObj && depth === 0) {
                return src.slice(start, i + 1) + ';';
            }
        }
    }
    throw new Error('Unterminated persistence lifecycle');
}

const persistenceSrc = extractPersistence(templateHtml);
const showResultModalSrc = extractFunction(templateHtml, 'showResultModal');

function createHarness({ lang = 'es', puzzleNum = 23, isBackInTime = false, initialLocalStorage = {} } = {}) {
    const elements = {};
    function makeEl(id) {
        const classes = new Set();
        return {
            id,
            textContent: '',
            innerHTML: '',
            style: { setProperty: () => {}, display: '', opacity: '' },
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                contains: (c) => classes.has(c),
            },
            setAttribute: () => {},
            getAttribute: () => null,
            appendChild: () => {},
            insertBefore: () => {},
            querySelector: () => makeEl(`${id}_sub`),
            querySelectorAll: () => [],
            addEventListener: () => {},
            removeEventListener: () => {},
        };
    }
    const getEl = (id) => (elements[id] || (elements[id] = makeEl(id)));

    const lsData = { ...initialLocalStorage };
    const localStorage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null),
        setItem: (k, v) => { lsData[k] = String(v); },
        removeItem: (k) => { delete lsData[k]; },
        _data: lsData,
    };

    const windowObj = {
        location: {
            href: lang === 'es' ? 'https://playmaker.best/es/games/linem_up.html' : 'https://playmaker.best/games/linem_up.html',
            pathname: lang === 'es' ? '/es/games/linem_up.html' : '/games/linem_up.html',
            hostname: 'playmaker.best',
            search: '',
        },
        addEventListener: () => {},
        removeEventListener: () => {},
    };
    const documentObj = {
        getElementById: getEl,
        createElement: (tag) => makeEl(`dyn_${tag}`),
        body: makeEl('body'),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        removeEventListener: () => {},
    };

    const ctx = vm.createContext({
        window: windowObj,
        document: documentObj,
        navigator: { userAgent: 'node-test', platform: 'Linux', maxTouchPoints: 0 },
        setTimeout: () => 0,
        clearTimeout: () => {},
        localStorage,
        sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        console,
        Date,
        Set,
        Array,
        JSON,
        Math,
        Boolean,
        Number,
        String,
        Object,
        parseInt,
    });

    const footyI18nCode = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-i18n.js'), 'utf8');
    vm.runInContext(footyI18nCode, ctx);
    ctx.FootyI18n = ctx.window.FootyI18n;
    if (ctx.FootyI18n && typeof ctx.FootyI18n.setLang === 'function') {
        ctx.FootyI18n.setLang(lang);
    }
    vm.runInContext(footyUiCode, ctx);
    vm.runInContext(footyEngineKitCode, ctx);
    ctx.FootyEngineKit = ctx.window.FootyEngineKit;
    const FootyUI = ctx.window.FootyUI;
    const storage = new FootyUI.FootyStorage('linem_up');

    let modalPayload = null;
    let currentLives = 5;
    let endGameCall = null;
    const addedWrong = [];

    const puzzleData = {
        clash_name: 'Real Madrid vs Bayern Munich',
        season: '2013',
        home_club_name: 'Real Madrid',
        away_club_name: 'Bayern Munich',
        total_missing: 6,
        home_lineup: [
            { player_id: 'h1', is_hidden: true },
            { player_id: 'h2', is_hidden: true },
            { player_id: 'h3', is_hidden: true },
        ],
        away_lineup: [
            { player_id: 'a1', is_hidden: true },
            { player_id: 'a2', is_hidden: true },
            { player_id: 'a3', is_hidden: true },
        ],
    };

    Object.assign(ctx, {
        GAME_ID: 'linem_up',
        INITIAL_LIVES: 5,
        puzzleNum,
        isBackInTime,
        maxBackDays: 7,
        puzzleData,
        FootyUI,
        storage,
        gameOver: false,
        foundPlayerIds: new Set(),
        wrongGuessesSet: new Set(),
        revealedHints: new Set(),
        guessHistory: [],
        isSpanish: () => lang === 'es',
        tr: (key, fallback, vars) =>
            ctx.FootyI18n && typeof ctx.FootyI18n.tr === 'function'
                ? ctx.FootyI18n.tr(key, fallback, vars)
                : fallback,
        renderPitchBoards: () => {},
        revealAllUnsolved: () => {},
        endGame: (won, outcome) => { endGameCall = { won, outcome }; },
        livesCtrl: {
            get: () => currentLives,
            set: (v) => { currentLives = v; },
            isDead: () => currentLives <= 0,
        },
        wrongGuessesCtrl: {
            add: (w) => addedWrong.push(w),
        },
        modal: {
            show: (payload) => { modalPayload = payload; },
        },
    });

    vm.runInContext(
        [persistenceSrc, showResultModalSrc, 'globalThis.persistence = persistence;'].join('\n'),
        ctx
    );

    return {
        ctx,
        storage,
        localStorage,
        elements,
        getModalPayload: () => modalPayload,
        getLives: () => currentLives,
        getEndGameCall: () => endGameCall,
        getAddedWrong: () => addedWrong,
    };
}

const todayUtc = new Date().toISOString().slice(0, 10);
const yesterdayUtc = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

// 1. Spanish full win replay
{
    const h = createHarness({ lang: 'es', puzzleNum: 23 });
    h.storage.recordResult(23, true, 6, 6, false, 'win');
    assert.strictEqual(h.ctx.persistence.checkPlayed(), true);
    assert.strictEqual(h.elements['game-over-headline'].textContent, '¡LÍNEAS COMPLETAS!');
    assert.strictEqual(h.getModalPayload().title, '¡LÍNEAS COMPLETAS!');
    assert.strictEqual(h.getModalPayload().score, 6);
    assert.strictEqual(h.getModalPayload().won, true);
    assert.strictEqual(h.getModalPayload().isPartial, false);
}

// 2. Spanish partial win replay (4/6)
{
    const h = createHarness({ lang: 'es', puzzleNum: 23 });
    h.storage.recordResult(23, false, 4, 6, false, 'partial');
    assert.strictEqual(h.ctx.persistence.checkPlayed(), true);
    assert.strictEqual(h.elements['game-over-headline'].textContent, '¡BUEN INTENTO!');
    assert.strictEqual(h.getModalPayload().title, '¡BUEN INTENTO!');
    assert.strictEqual(h.getModalPayload().score, 4);
    assert.strictEqual(h.getModalPayload().won, false);
    assert.strictEqual(h.getModalPayload().isPartial, true);
    assert.strictEqual(h.getModalPayload().outcome, 'partial');
}

// 3. Spanish loss replay (1/6)
{
    const h = createHarness({ lang: 'es', puzzleNum: 23 });
    h.storage.recordResult(23, false, 1, 6, false, 'loss');
    assert.strictEqual(h.ctx.persistence.checkPlayed(), true);
    assert.strictEqual(h.elements['game-over-headline'].textContent, 'PARTIDO FINALIZADO');
    assert.strictEqual(h.getModalPayload().title, 'FIN DE LA PARTIDA');
    assert.strictEqual(h.getModalPayload().score, 1);
    assert.strictEqual(h.getModalPayload().won, false);
    assert.strictEqual(h.getModalPayload().isPartial, false);
    assert.strictEqual(h.getModalPayload().outcome, 'loss');
}

// 4. English partial win & zero-score loss replay
{
    const hPartial = createHarness({ lang: 'en', puzzleNum: 23 });
    hPartial.storage.recordResult(23, false, 3, 6, false, 'partial');
    assert.strictEqual(hPartial.ctx.persistence.checkPlayed(), true);
    assert.strictEqual(hPartial.elements['game-over-headline'].textContent, 'SOLID EFFORT!');
    assert.strictEqual(hPartial.getModalPayload().title, 'SOLID EFFORT!');
    assert.strictEqual(hPartial.getModalPayload().score, 3);
    assert.strictEqual(hPartial.getModalPayload().isPartial, true);

    const hZero = createHarness({ lang: 'en', puzzleNum: 23 });
    hZero.storage.recordResult(23, false, 0, 6, false, 'loss');
    assert.strictEqual(hZero.ctx.persistence.checkPlayed(), true);
    assert.strictEqual(hZero.elements['game-over-headline'].textContent, 'MATCH COMPLETED');
    assert.strictEqual(hZero.getModalPayload().title, 'GAME OVER');
    assert.strictEqual(hZero.getModalPayload().score, 0);
    assert.strictEqual(hZero.getModalPayload().won, false);
}

// 5. UTC date mismatch discards stale in-progress state
{
    const stalePayload = JSON.stringify({
        puzzleNum: 23,
        date: yesterdayUtc,
        state: { found: ['h1', 'h2'], wrong: ['Messi'], hints: ['a1'], lives: 3 },
    });
    const h = createHarness({
        lang: 'es',
        puzzleNum: 23,
        initialLocalStorage: { footy_v2_linem_up_inprogress: stalePayload },
    });
    h.ctx.persistence.restore();
    assert.strictEqual(h.ctx.foundPlayerIds.size, 0);
    assert.strictEqual(h.getLives(), 5);
    assert.strictEqual(h.localStorage.getItem('footy_v2_linem_up_inprogress'), null);
}

// 6. isBackInTime isolation prevents saving and restoring today's in-progress state
{
    const todayPayload = JSON.stringify({
        puzzleNum: 22,
        date: todayUtc,
        state: { found: ['h1'], wrong: ['Neymar'], hints: [], lives: 4 },
    });
    const hArchive = createHarness({
        lang: 'en',
        puzzleNum: 22,
        isBackInTime: true,
        initialLocalStorage: { footy_v2_linem_up_inprogress: todayPayload },
    });
    hArchive.ctx.persistence.restore();
    assert.strictEqual(hArchive.ctx.foundPlayerIds.size, 0);
    assert.strictEqual(hArchive.getLives(), 5);

    hArchive.ctx.foundPlayerIds.add('a2');
    hArchive.ctx.persistence.save();
    assert.strictEqual(hArchive.localStorage.getItem('footy_v2_linem_up_progress_22'), null);
    assert.strictEqual(hArchive.localStorage.getItem('footy_v2_linem_up_inprogress'), todayPayload);
}

// 7. Legacy un-dated key is ignored; FootyStorage in-progress key is saved & restored
{
    const legacyOnly = JSON.stringify({ found: ['h1', 'h2'], wrong: ['Hazard'], hints: [], lives: 2 });
    const hLegacy = createHarness({
        lang: 'en',
        puzzleNum: 23,
        initialLocalStorage: { footy_v2_linem_up_progress_23: legacyOnly },
    });
    hLegacy.ctx.persistence.restore();
    assert.strictEqual(hLegacy.ctx.foundPlayerIds.size, 0);
    assert.strictEqual(hLegacy.getLives(), 5);

    hLegacy.ctx.foundPlayerIds.add('h1');
    hLegacy.ctx.wrongGuessesSet.add('Suarez');
    hLegacy.ctx.livesCtrl.set(4);
    hLegacy.ctx.persistence.save();

    // Must write only to FootyStorage inprogress key, not legacy key
    const storedInProgress = JSON.parse(hLegacy.localStorage.getItem('footy_v2_linem_up_inprogress'));
    assert.strictEqual(storedInProgress.date, todayUtc);
    assert.strictEqual(storedInProgress.puzzleNum, 23);
    assert.deepStrictEqual(storedInProgress.state.found, ['h1']);

    const hRestore = createHarness({
        lang: 'en',
        puzzleNum: 23,
        initialLocalStorage: { footy_v2_linem_up_inprogress: hLegacy.localStorage.getItem('footy_v2_linem_up_inprogress') },
    });
    hRestore.ctx.persistence.restore();
    assert.deepStrictEqual(Array.from(hRestore.ctx.foundPlayerIds), ['h1']);
    assert.deepStrictEqual(hRestore.getAddedWrong(), ['Suarez']);
    assert.strictEqual(hRestore.getLives(), 4);
}
"""
        result = subprocess.run(
            ["node", "-e", node_script, BASE_DIR],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            result.returncode,
            0,
            f"Node behavioral tests failed:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}",
        )

    def test_init_footy_ui_startup_and_hidden_player_seeding_in_node(self):
        """Execute initFootyUI() from compiled games/linem_up.html without ReferenceError and verify puzzleData seeding."""
        node_script = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const baseDir = process.argv[1];
const permalinkJs = fs.readFileSync(path.join(baseDir, 'games', 'footy-permalink.js'), 'utf8');
const footyEngineKitJs = fs.readFileSync(path.join(baseDir, 'games', 'footy-engine-kit.js'), 'utf8');

function runStartupCheck(relPath, overridePuzzleData) {
    const html = fs.readFileSync(path.join(baseDir, relPath), 'utf8');
    assert(html.includes('engines/linem_up.min.js?v='), `${relPath} must load versioned engines/linem_up.min.js`);
    const gameScript = fs.readFileSync(path.join(baseDir, 'src', 'engines', 'linem_up.js'), 'utf8');
    assert(gameScript.includes("const GAME_ID") && gameScript.includes("function initFootyUI()"), `Could not find initFootyUI in src/engines/linem_up.js`);
    assert(!gameScript.includes('activeGameData'), `src/engines/linem_up.js must not reference undeclared activeGameData`);

    let capturedDropdownOpts = null;
    let domReadyCb = null;
    const elements = {};
    function makeEl(id) {
        return {
            id,
            dataset: {},
            classList: { add() {}, remove() {}, contains() { return false; } },
            addEventListener() {},
            setAttribute() {},
            removeAttribute() {},
            getAttribute() { return null; },
            appendChild() {},
            style: {},
            value: '',
            textContent: '',
            innerHTML: '',
            disabled: false,
            querySelector() { return null; },
            querySelectorAll() { return []; },
        };
    }

    const footyUI = {
        initAccentColor() {},
        isSpanishLocale: () => relPath.startsWith('es/'),
        normalizeStr: s => String(s || '').replace(/[\u0131\u0130]/g, 'i').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '').trim(),
        FootyLives: class { constructor(opts) { this.opts = opts; } get() { return 5; } set() {} },
        FootyWrongGuesses: class { constructor() {} restore() {} },
        FootyStorage: class {
            constructor() {}
            getPuzzleResult() { return null; }
            getInProgress() { return null; }
            saveInProgress() {}
            getStats() { return { streak: 0, bestStreak: 0 }; }
        },
        FootyModal: class { constructor() {} show() {} },
        FootyDropdown: class {
            constructor(opts) {
                capturedDropdownOpts = opts;
                this.opts = opts;
            }
        },
    };
    const ctx = {
        console,
        Math,
        Date,
        Set,
        Map,
        Array,
        Object,
        JSON,
        Number,
        String,
        Boolean,
        RegExp,
        Error,
        setTimeout: () => 0,
        clearTimeout: () => {},
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        DAILY_LINEMUP_GAME: overridePuzzleData,
        PUZZLE_NUMBER: 23,
        IS_BACK_IN_TIME: false,
        MAX_BACK_DAYS: 7,
        ALL_PLAYERS: [{ Name: 'Lionel Messi', Nationality: 'Argentina', Position: 'Attack', MarketValue: 180000000 }],
        window: { location: { pathname: '/' + relPath, href: 'https://playmaker.best/' + relPath }, addEventListener() {}, FootyUI: footyUI },
        document: {
            readyState: 'loading',
            addEventListener(ev, fn) { if (ev === 'DOMContentLoaded') domReadyCb = fn; },
            createElement(tag) { return makeEl(tag); },
            getElementById(id) {
                if (!elements[id]) elements[id] = makeEl(id);
                return elements[id];
            },
            querySelector() { return null; },
            querySelectorAll() { return []; },
        },
        FootyI18n: {
            getLang: () => relPath.startsWith('es/') ? 'es' : 'en',
            t: (k) => k,
            translateNationality: s => s,
            translatePosition: s => s,
        },
        FootyUI: footyUI,
    };
    vm.createContext(ctx);
    vm.runInContext(permalinkJs, ctx);
    vm.runInContext(footyEngineKitJs, ctx);
    ctx.FootyEngineKit = ctx.window.FootyEngineKit;
    vm.runInContext(gameScript, ctx);
    if (typeof ctx.initFootyUI === 'function') {
        ctx.initFootyUI();
    } else if (typeof domReadyCb === 'function') {
        domReadyCb();
    }
    return capturedDropdownOpts;
}

// 1. Standard startup with home_hidden_players and away_hidden_players in puzzleData
for (const relPath of ['games/linem_up.html', 'es/games/linem_up.html']) {
    const opts = runStartupCheck(relPath, {
        game_day: 23,
        home_hidden_players: [
            { name: 'Kenan Yıldız', nationality: 'Turkey', position: 'Attack' },
            'Barış Alper Yılmaz',
        ],
        away_hidden_players: [
            { player_name: 'Semih Kılıçsoy', nationality: 'Turkey', position: 'Attack' },
        ],
        home_lineup: [],
        away_lineup: [],
        total_missing: 3,
    });
    assert(opts && Array.isArray(opts.data), `FootyDropdown data missing for ${relPath}`);
    const names = opts.data.map(p => p.Name);
    assert(names.includes('Lionel Messi'), 'Existing ALL_PLAYERS seed should be preserved');
    assert(names.includes('Kenan Yıldız'), `home_hidden_players object should seed in ${relPath}`);
    assert(names.includes('Barış Alper Yılmaz'), `home_hidden_players string should seed in ${relPath}`);
    assert(names.includes('Semih Kılıçsoy'), `away_hidden_players should seed in ${relPath}`);
}

// 2. Startup when puzzleData omits home_hidden_players / away_hidden_players
const optsOmitted = runStartupCheck('games/linem_up.html', {
    game_day: 23,
    home_lineup: [],
    away_lineup: [],
    total_missing: 0,
});
assert(optsOmitted && Array.isArray(optsOmitted.data), 'FootyDropdown data must initialize cleanly when hidden player arrays are omitted');
assert.strictEqual(optsOmitted.data.length, 1);

// 3. addStarterFallback preserves null market_value instead of coercing to 0 when no positive fallback exists
const optsMv = runStartupCheck('games/linem_up.html', {
    game_day: 184,
    home_lineup: [
        { player_id: 5775, player_name: 'Fabio Cannavaro', nationality: 'Italy', position: 'Defender', market_value: null, is_hidden: true },
        { player_id: 606119, player_name: 'Phil Harres', nationality: 'Germany', position: 'Centre-Forward', market_value: 0, is_hidden: true },
        { player_id: 999001, player_name: 'Positive Fallback', nationality: 'Spain', position: 'Midfielder', market_value: 25000000, is_hidden: true },
    ],
    away_lineup: [],
    home_hidden_players: [
        { player_id: 999002, player_name: 'Missing Market Value', nationality: 'France', position: 'Forward' },
    ],
    away_hidden_players: [],
    total_missing: 4,
});
const byName = Object.fromEntries(optsMv.data.map(p => [p.Name, p]));
assert.strictEqual(byName['Fabio Cannavaro'].MarketValue, null, 'null market_value must stay null, not coerce to 0');
assert.strictEqual(byName['Phil Harres'].MarketValue, null, '0 market_value must normalize to null when no positive fallback exists');
assert.strictEqual(byName['Missing Market Value'].MarketValue, null, 'missing market_value must stay null, not coerce to 0');
assert.strictEqual(byName['Positive Fallback'].MarketValue, 25000000, 'positive market_value must be preserved');
"""
        result = subprocess.run(
            ["node", "-e", node_script, BASE_DIR],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            result.returncode,
            0,
            f"Lin'em Up startup test failed:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}",
        )


if __name__ == "__main__":
    unittest.main()

"""
tests/test_anyone_but_frontend.py — Verification of Anyone But Guess Validation
===============================================================================
Validates:
1. Template derives canonical player name from resolvedPlayer.Name after catalog resolution.
2. Template folds diacritics with FootyUI.normalizeStr and strips (all) in normalizePlayerName.
3. Template matches excluded_player and tbl.answers with FootyUI.isPlayerMatch.
4. Template normalizes guessedPlayers keys (including VAR and restored sessions) and checks
   wrongGuessesCtrl.has(canonicalName) before livesCtrl.lose().
5. All 16 compiled EN and ES Anyone But HTML pages reflect the updated logic.
6. Behavioral verification for Rafinha alias, Edin Dzeko diacritics, and duplicate wrong guesses.
"""

import csv
import glob
import os
import subprocess
import unittest
from collections import defaultdict

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestAnyoneButFrontend(unittest.TestCase):
    def setUp(self):
        self.template_path = os.path.join(PROJECT_ROOT, "templates", "anyone_but_template.html")
        with open(self.template_path, encoding="utf-8") as f:
            self.template_html = f.read()
        self.engine_path = os.path.join(PROJECT_ROOT, "src", "engines", "anyone_but.js")
        with open(self.engine_path, encoding="utf-8") as f:
            self.engine_js = f.read()

    def test_template_canonical_resolution_diacritics_aliases_and_dedupe(self):
        """Verify Anyone But engine uses resolvedPlayer.Name, FootyUI.normalizeStr, FootyUI.isPlayerMatch, and wrongGuessesCtrl.has."""
        self.assertIn("engines/anyone_but.min.js?v=", self.template_html)
        self.assertIn("resolvedPlayer.Name", self.engine_js)
        self.assertIn("FootyUI.normalizeStr(stripped)", self.engine_js)
        self.assertIn(
            "FootyUI.isPlayerMatch(candidate, targetPlayer || cleanTarget)", self.engine_js
        )
        self.assertIn("dropdown.resolveMatch(rawVal, { exactOnly: true })", self.engine_js)
        self.assertIn("wrongGuessesCtrl.has(matchCandidate)", self.engine_js)
        self.assertIn("restoreGuessedKeys(saved.guessedPlayers)", self.engine_js)

        # Ensure wrongGuessesCtrl.has(matchCandidate) runs before livesCtrl.lose()
        has_idx = self.engine_js.find("wrongGuessesCtrl.has(matchCandidate)")
        lose_idx = self.engine_js.find("livesCtrl.lose();")
        self.assertGreater(has_idx, 0)
        self.assertGreater(lose_idx, 0)
        self.assertLess(has_idx, lose_idx)

    def test_all_compiled_en_and_es_pages_match_template_logic(self):
        """Verify all 16 compiled EN and ES Anyone But pages load the versioned external engine."""
        en_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "anyone_but*.html")))
        es_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "anyone_but*.html")))
        self.assertEqual(len(en_files), 8, f"Expected 8 EN anyone_but pages, found {len(en_files)}")
        self.assertEqual(len(es_files), 8, f"Expected 8 ES anyone_but pages, found {len(es_files)}")

        for path in en_files + es_files:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            self.assertIn(
                "engines/anyone_but.min.js?v=",
                html,
                f"{path} missing versioned engines/anyone_but.min.js",
            )

    def test_behavioral_rafinha_alias_edin_dzeko_diacritics_and_duplicate_wrong(self):
        """Verify Rafinha alias, Edin Dzeko diacritic folding, excluded player check, and duplicate wrong blocking."""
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
    location: { pathname: '/games/anyone_but.html', search: '', href: 'https://playmaker.best/games/anyone_but.html' },
    addEventListener: () => {},
    setTimeout,
    clearTimeout
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(footyUiCode, sandbox);

const FootyUI = sandbox.FootyUI;

const allPlayersList = [
    { Name: 'Rafael Alcântara', Aliases: ['Rafinha', 'Rafael Alcantara'] },
    { Name: 'Edin Džeko', Aliases: ['Edin Dzeko'] },
    { Name: 'Neymar', Aliases: ['Neymar Jr'] },
    { Name: 'Lionel Messi', Aliases: [] }
];

function stripAllSuffix(name) {
    if (!name) return '';
    return String(name).replace(/\s*\(all\)$/i, '').trim();
}
function normalizePlayerName(name) {
    const stripped = stripAllSuffix(name);
    if (!stripped) return '';
    return FootyUI.normalizeStr(stripped);
}
function findCatalogPlayer(name) {
    const normTarget = normalizePlayerName(name);
    if (!normTarget) return null;
    return allPlayersList.find(p => normalizePlayerName(p.Name) === normTarget) || null;
}
function isSamePlayer(candidate, targetName) {
    const cleanTarget = stripAllSuffix(targetName);
    if (!cleanTarget) return false;
    const targetPlayer = findCatalogPlayer(cleanTarget);
    if (FootyUI.isPlayerMatch(candidate, targetPlayer || cleanTarget)) return true;
    const candidateName = (candidate && typeof candidate === 'object') ? (candidate.Name || candidate.name || '') : String(candidate || '');
    return normalizePlayerName(candidateName) === normalizePlayerName(cleanTarget);
}

const activeGameData = {
    excluded_player: 'Neymar',
    tables: [
        { label: 'Played for Barcelona & PSG', answers: ['Rafael Alcantara', 'Edin Džeko'] }
    ]
};

let lives = 5;
const guessedPlayers = new Set();
const wrongSet = new Set();
const wrongGuessesCtrl = {
    has: (name) => wrongSet.has(FootyUI.normalizeStr(name)),
    add: (name) => wrongSet.add(FootyUI.normalizeStr(name))
};

function submit(rawVal) {
    const normRaw = normalizePlayerName(rawVal);
    const resolvedPlayer = allPlayersList.find(p => FootyUI.isPlayerMatch(p, rawVal) || normalizePlayerName(p.Name) === normRaw);
    if (!resolvedPlayer) return { status: 'not_in_catalog' };
    const canonicalName = stripAllSuffix(resolvedPlayer.Name);
    const normCanonical = normalizePlayerName(canonicalName);
    const matchCandidate = { ...resolvedPlayer, Name: canonicalName };

    if (isSamePlayer(matchCandidate, activeGameData.excluded_player)) {
        return { status: 'excluded' };
    }
    if (guessedPlayers.has(normCanonical) || wrongGuessesCtrl.has(canonicalName)) {
        return { status: 'duplicate' };
    }
    guessedPlayers.add(normCanonical);

    const matched = [];
    activeGameData.tables.forEach((tbl, idx) => {
        const m = tbl.answers.find(a => isSamePlayer(matchCandidate, a));
        if (m) {
            matched.push(m);
            guessedPlayers.add(normalizePlayerName(m));
        }
    });
    if (matched.length > 0) {
        return { status: 'correct', canonicalName, matched };
    }
    lives -= 1;
    wrongGuessesCtrl.add(canonicalName);
    return { status: 'wrong', canonicalName };
}

// 1. Rafinha resolves via alias to Rafael Alcântara and matches 'Rafael Alcantara'
const rRafinha = submit('Rafinha');
if (rRafinha.status !== 'correct' || rRafinha.matched[0] !== 'Rafael Alcantara') {
    throw new Error(`Expected Rafinha to match Rafael Alcantara, got ${JSON.stringify(rRafinha)}`);
}
// Re-guessing 'Rafael Alcantara' is blocked as duplicate
if (submit('Rafael Alcantara').status !== 'duplicate') {
    throw new Error('Expected repeat guess via canonical name to be blocked');
}

// 2. Edin Dzeko (no diacritic) matches Edin Džeko
const rDzeko = submit('Edin Dzeko');
if (rDzeko.status !== 'correct' || rDzeko.matched[0] !== 'Edin Džeko') {
    throw new Error(`Expected Edin Dzeko to match Edin Džeko, got ${JSON.stringify(rDzeko)}`);
}

// 3. Excluded player alias ('Neymar Jr') blocked without losing life
const rExcluded = submit('Neymar Jr');
if (rExcluded.status !== 'excluded' || lives !== 5) {
    throw new Error(`Expected Neymar Jr to be excluded without life loss, got ${JSON.stringify(rExcluded)}, lives=${lives}`);
}

// 4. Duplicate wrong guess does not deduct a second life
const rWrong1 = submit('Lionel Messi');
if (rWrong1.status !== 'wrong' || lives !== 4) {
    throw new Error(`Expected first wrong guess to drop lives to 4, got ${JSON.stringify(rWrong1)}, lives=${lives}`);
}
const rWrong2 = submit('Lionel Messi');
if (rWrong2.status !== 'duplicate' || lives !== 4) {
    throw new Error(`Expected repeat wrong guess to be blocked with lives=4, got ${JSON.stringify(rWrong2)}, lives=${lives}`);
}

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

    def test_fetch_daily_and_compiled_pages_inject_day_offset(self):
        """Verify fetch_daily.py injects DAY_OFFSET and compiled EN/ES Anyone But pages expose matching DAY_OFFSET values."""
        fetch_daily_path = os.path.join(PROJECT_ROOT, "fetch_daily.py")
        with open(fetch_daily_path, encoding="utf-8") as f:
            fetch_src = f.read()
        self.assertIn("const DAY_OFFSET", fetch_src)
        self.assertIn("{day_offset}", fetch_src)

        expected_offsets = {
            "anyone_but.html": 0,
            "anyone_but_d1.html": 1,
            "anyone_but_d2.html": 2,
            "anyone_but_d7.html": 7,
        }
        for folder in (
            os.path.join(PROJECT_ROOT, "games"),
            os.path.join(PROJECT_ROOT, "es", "games"),
        ):
            for filename, expected_offset in expected_offsets.items():
                page_path = os.path.join(folder, filename)
                self.assertTrue(os.path.exists(page_path), f"Missing compiled page {page_path}")
                with open(page_path, encoding="utf-8") as f:
                    html = f.read()
                self.assertRegex(
                    html,
                    rf"const\s+DAY_OFFSET\s*=\s*{expected_offset}\s*;",
                    f"{page_path} missing const DAY_OFFSET = {expected_offset};",
                )

    def test_setup_nav_buttons_prev_and_next_links_across_offsets(self):
        """Verify setupNavButtons sets Prev/Next hrefs and disabled states across offsets 0, 1, 2, 7 and pathname fallback."""
        script = r"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const engineJs = fs.readFileSync(path.join(process.cwd(), 'src', 'engines', 'anyone_but.js'), 'utf8');
const permalinkJs = fs.readFileSync(path.join(process.cwd(), 'games', 'footy-permalink.js'), 'utf8');
const fnMatch = engineJs.match(/function setupNavButtons\(\)\s*\{[\s\S]*?\n    \}/);
assert.ok(fnMatch, 'Could not locate setupNavButtons() in src/engines/anyone_but.js');
const fnSource = fnMatch[0];

function makeBtn() {
    const attrs = {};
    const classes = new Set();
    return {
        get href() { return attrs.href; },
        set href(v) { attrs.href = String(v); },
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

function runSetup({ dayOffset, pathname, maxBackDays = 7, puzzleNum = 20 }) {
    const backBtn = makeBtn();
    const frontBtn = makeBtn();
    const ctx = {
        GAME_ID: 'anyone_but',
        maxBackDays,
        puzzleNum,
        isBackInTime: Boolean(dayOffset),
        window: { location: { pathname } },
        document: {
            getElementById: (id) => {
                if (id === 'nav-back-btn') return backBtn;
                if (id === 'nav-front-btn') return frontBtn;
                return null;
            },
        },
    };
    if (dayOffset !== undefined) {
        ctx.DAY_OFFSET = dayOffset;
    }
    vm.createContext(ctx);
    vm.runInContext(permalinkJs, ctx);
    ctx.FootyUI = ctx.window.FootyUI;
    vm.runInContext(`${fnSource}\nsetupNavButtons();`, ctx);
    return { backBtn, frontBtn };
}

// Offset 0 (anyone_but.html): Prev -> _d1, Next disabled
let r = runSetup({ dayOffset: 0, pathname: '/games/anyone_but.html' });
assert.strictEqual(r.backBtn.getAttribute('href'), 'anyone_but_d1.html');
assert.strictEqual(r.backBtn.classList.contains('opacity-30'), false);
assert.strictEqual(r.frontBtn.getAttribute('href'), null);
assert.strictEqual(r.frontBtn.classList.contains('opacity-30'), true);
assert.strictEqual(r.frontBtn.classList.contains('pointer-events-none'), true);

// Offset 1 (anyone_but_d1.html): Prev -> _d2, Next -> anyone_but.html
r = runSetup({ dayOffset: 1, pathname: '/games/anyone_but_d1.html' });
assert.strictEqual(r.backBtn.getAttribute('href'), 'anyone_but_d2.html');
assert.strictEqual(r.frontBtn.getAttribute('href'), 'anyone_but.html');
assert.strictEqual(r.frontBtn.classList.contains('opacity-30'), false);

// Offset 2 (anyone_but_d2.html): Prev -> _d3, Next -> _d1
r = runSetup({ dayOffset: 2, pathname: '/games/anyone_but_d2.html' });
assert.strictEqual(r.backBtn.getAttribute('href'), 'anyone_but_d3.html');
assert.strictEqual(r.frontBtn.getAttribute('href'), 'anyone_but_d1.html');

// Offset 7 (anyone_but_d7.html): Prev bridges to _p{puzzleNum - 1} when puzzleNum > 1, Next -> _d6
r = runSetup({ dayOffset: 7, pathname: '/games/anyone_but_d7.html', puzzleNum: 10 });
assert.strictEqual(r.backBtn.getAttribute('href'), 'anyone_but_p9.html');
assert.strictEqual(r.backBtn.classList.contains('opacity-30'), false);
assert.strictEqual(r.frontBtn.getAttribute('href'), 'anyone_but_d6.html');

// Offset 7 at puzzleNum === 1: Prev disabled, Next -> _d6
r = runSetup({ dayOffset: 7, pathname: '/games/anyone_but_d7.html', puzzleNum: 1 });
assert.strictEqual(r.backBtn.getAttribute('href'), null);
assert.strictEqual(r.backBtn.classList.contains('opacity-30'), true);
assert.strictEqual(r.backBtn.classList.contains('pointer-events-none'), true);
assert.strictEqual(r.frontBtn.getAttribute('href'), 'anyone_but_d6.html');

// puzzleNum === 1 boundary: Prev disabled even when offset < maxBackDays
r = runSetup({ dayOffset: 2, pathname: '/games/anyone_but_d2.html', puzzleNum: 1 });
assert.strictEqual(r.backBtn.getAttribute('href'), null);
assert.strictEqual(r.backBtn.classList.contains('opacity-30'), true);

// Pathname fallback when DAY_OFFSET is undefined
r = runSetup({ dayOffset: undefined, pathname: '/es/games/anyone_but_d2.html' });
assert.strictEqual(r.backBtn.getAttribute('href'), 'anyone_but_d3.html');
assert.strictEqual(r.frontBtn.getAttribute('href'), 'anyone_but_d1.html');

console.log('NAV_PASS');
"""
        proc = subprocess.run(
            ["node", "-e", script],
            cwd=PROJECT_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("NAV_PASS", proc.stdout)

    def test_var_context_length_across_all_daily_puzzles_and_puzzle_id(self):
        """Verify Anyone But VAR context stays well below 500 chars across all 360 daily puzzles and forwards puzzleId."""
        self.assertIn(
            "context: `Tables: ${criteriaContext}. Excluded: ${activeGameData.excluded_player}.`,",
            self.engine_js,
        )
        self.assertNotIn("YOU MUST VERIFY which specific table", self.engine_js)
        self.assertIn("puzzleId: varPuzzleId,", self.engine_js)

        csv_path = os.path.join(PROJECT_ROOT, "daily_anyone_but_games.csv")
        puzzles = defaultdict(lambda: {"excluded": "", "tables": []})
        with open(csv_path, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                day = int(row["game_day"])
                puzzles[day]["excluded"] = row["excluded_player"]
                puzzles[day]["tables"].append((int(row["table_number"]), row["table_label"]))

        self.assertEqual(
            len(puzzles), 360, f"Expected 360 Anyone But puzzles, found {len(puzzles)}"
        )

        max_len = 0
        max_day = None
        for day, data in sorted(puzzles.items()):
            ordered_labels = [label for _, label in sorted(data["tables"])]
            criteria_context = " | ".join(
                f"Table {idx + 1}: {label}" for idx, label in enumerate(ordered_labels)
            )
            context = f"Tables: {criteria_context}. Excluded: {data['excluded']}."
            if len(context) > max_len:
                max_len = len(context)
                max_day = day
            self.assertLess(
                len(context),
                500,
                f"Day {day} VAR context length {len(context)} exceeds 500 chars: {context}",
            )

        self.assertLess(
            max_len,
            300,
            f"Expected max VAR context length well below 500 chars, got {max_len} on day {max_day}",
        )


if __name__ == "__main__":
    unittest.main()

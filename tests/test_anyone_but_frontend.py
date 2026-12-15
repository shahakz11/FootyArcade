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

import glob
import os
import subprocess
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestAnyoneButFrontend(unittest.TestCase):

    def setUp(self):
        self.template_path = os.path.join(PROJECT_ROOT, "templates", "anyone_but_template.html")
        with open(self.template_path, "r", encoding="utf-8") as f:
            self.template_html = f.read()

    def test_template_canonical_resolution_diacritics_aliases_and_dedupe(self):
        """Verify Anyone But template uses resolvedPlayer.Name, FootyUI.normalizeStr, FootyUI.isPlayerMatch, and wrongGuessesCtrl.has."""
        self.assertIn("resolvedPlayer.Name", self.template_html)
        self.assertIn("FootyUI.normalizeStr(stripped)", self.template_html)
        self.assertIn("FootyUI.isPlayerMatch(candidate, targetPlayer || cleanTarget)", self.template_html)
        self.assertIn("dropdown.resolveMatch(rawVal, { exactOnly: true })", self.template_html)
        self.assertIn("wrongGuessesCtrl.has(canonicalName)", self.template_html)
        self.assertIn("saved.guessedPlayers.map(normalizePlayerName)", self.template_html)

        # Ensure wrongGuessesCtrl.has(canonicalName) runs before livesCtrl.lose()
        has_idx = self.template_html.find("wrongGuessesCtrl.has(canonicalName)")
        lose_idx = self.template_html.find("livesCtrl.lose();")
        self.assertGreater(has_idx, 0)
        self.assertGreater(lose_idx, 0)
        self.assertLess(has_idx, lose_idx)

    def test_all_compiled_en_and_es_pages_match_template_logic(self):
        """Verify all 16 compiled EN and ES Anyone But pages include hardened guess validation."""
        en_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "anyone_but*.html")))
        es_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "anyone_but*.html")))
        self.assertEqual(len(en_files), 8, f"Expected 8 EN anyone_but pages, found {len(en_files)}")
        self.assertEqual(len(es_files), 8, f"Expected 8 ES anyone_but pages, found {len(es_files)}")

        for path in en_files + es_files:
            with open(path, "r", encoding="utf-8") as f:
                html = f.read()
            self.assertIn("resolvedPlayer.Name", html, f"{path} missing resolvedPlayer.Name")
            self.assertIn("FootyUI.normalizeStr(stripped)", html, f"{path} missing FootyUI.normalizeStr")
            self.assertIn("FootyUI.isPlayerMatch(candidate, targetPlayer || cleanTarget)", html, f"{path} missing FootyUI.isPlayerMatch")
            self.assertIn("wrongGuessesCtrl.has(canonicalName)", html, f"{path} missing wrongGuessesCtrl.has")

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


if __name__ == "__main__":
    unittest.main()

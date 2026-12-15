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
        else_idx = self.template_html.find("} else {\n                // Block duplicate wrong guesses")
        has_idx = self.template_html.find("wrongGuesses.has(playerName)", else_idx)
        lose_idx = self.template_html.find("livesCtrl.lose(1);", else_idx)
        self.assertGreater(else_idx, 0, "Expected duplicate wrong guess guard inside !isStepValid else branch")
        self.assertGreater(has_idx, else_idx)
        self.assertLess(has_idx, lose_idx, "wrongGuesses.has(playerName) must run before livesCtrl.lose(1)")

    def test_all_compiled_en_and_es_pages_match_template_logic(self):
        """Verify all 16 compiled EN and ES Passport FC pages include hardened guess validation."""
        en_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "games", "passport_fc*.html")))
        es_files = sorted(glob.glob(os.path.join(PROJECT_ROOT, "es", "games", "passport_fc*.html")))
        self.assertEqual(len(en_files), 8, f"Expected 8 EN passport_fc pages, found {len(en_files)}")
        self.assertEqual(len(es_files), 8, f"Expected 8 ES passport_fc pages, found {len(es_files)}")

        for path in en_files + es_files:
            with open(path, "r", encoding="utf-8") as f:
                html = f.read()
            self.assertIn("dropdown.resolveMatch(rawVal, { exactOnly: true })", html, f"{path} missing exactOnly")
            self.assertNotIn("dropdown.getTopMatch", html, f"{path} still has getTopMatch fallback")
            self.assertIn("wrongGuesses.has(playerName)", html, f"{path} missing wrongGuesses.has")
            self.assertIn("FootyUI.isPlayerMatch(matchedPlayer, vp)", html, f"{path} missing matchedPlayer alias check")

        with open(os.path.join(PROJECT_ROOT, "games", "passport_fc.html"), "r", encoding="utf-8") as f:
            self.assertIn("showError(`You already guessed ${playerName}!`);", f.read())
        with open(os.path.join(PROJECT_ROOT, "es", "games", "passport_fc.html"), "r", encoding="utf-8") as f:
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


if __name__ == "__main__":
    unittest.main()

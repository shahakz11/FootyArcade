"""
test_outcome_status_badges.py — Outcome Status Badge Helper & Integration Tests
===============================================================================
Validates WCAG 2.2 SC 1.4.1 (Use of Color) outcome status badges across:
1. Localized EN/ES keys in `games/footy-i18n.js` (`outcome_solved`, `outcome_missed`, `outcome_revealed`).
2. `FootyUI.renderOutcomeBadge` in `games/footy-ui.js` (icons, `aria-hidden="true"`,
   localized labels, compact modifier, safe fallback).
3. Shared pill, compact, and forced-colors CSS rules in `games/footy-ui.css`.
4. Integration in all four templates (`linem_up`, `top_transfers`, `top_scorers`,
   `transfer_destination`) and their compiled EN/ES HTML outputs, including VAR badge preservation.
"""

import json
import os
import subprocess
import unittest


ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

FOUR_GAMES = [
    "linem_up",
    "top_transfers",
    "top_scorers",
    "transfer_destination",
]


class TestOutcomeStatusBadges(unittest.TestCase):
    def test_i18n_defines_bilingual_outcome_keys(self):
        """Verify EN and ES translations define outcome_solved, outcome_missed, outcome_revealed."""
        node_script = """
        const fs = require('fs');
        eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));
        console.log(JSON.stringify({
            en: {
                solved: FootyI18n.t('outcome_solved', null, 'en'),
                missed: FootyI18n.t('outcome_missed', null, 'en'),
                revealed: FootyI18n.t('outcome_revealed', null, 'en'),
            },
            es: {
                solved: FootyI18n.t('outcome_solved', null, 'es'),
                missed: FootyI18n.t('outcome_missed', null, 'es'),
                revealed: FootyI18n.t('outcome_revealed', null, 'es'),
            },
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=ROOT_DIR, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        data = json.loads(res.stdout.strip())
        self.assertEqual(
            data["en"], {"solved": "Solved", "missed": "Missed", "revealed": "Revealed"}
        )
        self.assertEqual(
            data["es"], {"solved": "Resuelto", "missed": "Fallado", "revealed": "Revelado"}
        )

    def test_render_outcome_badge_markup_en_and_es(self):
        """Verify FootyUI.renderOutcomeBadge returns expected icon, aria-hidden, and localized text."""
        node_script = """
        const fs = require('fs');
        global.window = global;
        global.document = {
            readyState: 'loading',
            documentElement: { lang: 'en' },
            getElementById: () => null,
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener: () => {},
            body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {} } }
        };
        global.location = { pathname: '/games/top_transfers.html', href: 'https://playmaker.app/games/top_transfers.html', search: '' };
        global.navigator = { userAgent: 'node' };
        global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
        global.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

        eval(fs.readFileSync('games/footy-i18n.js', 'utf8'));
        eval(fs.readFileSync('games/footy-ui.js', 'utf8'));

        const enSolved = FootyUI.renderOutcomeBadge('solved');
        const enRevealed = FootyUI.renderOutcomeBadge('revealed');
        const enMissedCompact = FootyUI.renderOutcomeBadge('missed', { compact: true });
        const invalid = FootyUI.renderOutcomeBadge('unknown');

        FootyI18n.setLang('es');
        const esSolved = FootyUI.renderOutcomeBadge('solved', { compact: true });
        const esRevealed = FootyUI.renderOutcomeBadge('revealed');
        const esMissed = FootyUI.renderOutcomeBadge('missed');

        console.log(JSON.stringify({
            enSolved,
            enRevealed,
            enMissedCompact,
            invalid,
            esSolved,
            esRevealed,
            esMissed,
        }));
        """
        res = subprocess.run(
            ["node", "-e", node_script], cwd=ROOT_DIR, capture_output=True, text=True
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        out = json.loads(res.stdout.strip())

        self.assertIn("fa-outcome-badge--solved", out["enSolved"])
        self.assertIn('aria-hidden="true">check_circle</span>', out["enSolved"])
        self.assertIn(">Solved</span>", out["enSolved"])

        self.assertIn("fa-outcome-badge--revealed", out["enRevealed"])
        self.assertIn('aria-hidden="true">visibility</span>', out["enRevealed"])
        self.assertIn(">Revealed</span>", out["enRevealed"])

        self.assertIn("fa-outcome-badge--missed", out["enMissedCompact"])
        self.assertIn("fa-outcome-badge--compact", out["enMissedCompact"])
        self.assertIn('aria-hidden="true">cancel</span>', out["enMissedCompact"])
        self.assertIn(">Missed</span>", out["enMissedCompact"])

        self.assertEqual(out["invalid"], "")

        self.assertIn("fa-outcome-badge--compact", out["esSolved"])
        self.assertIn(">Resuelto</span>", out["esSolved"])
        self.assertIn(">Revelado</span>", out["esRevealed"])
        self.assertIn(">Fallado</span>", out["esMissed"])

    def test_css_defines_badge_and_forced_colors_rules(self):
        """Verify games/footy-gameplay-deferred.css defines pill, compact, semantic, and forced-colors styles."""
        css_path = os.path.join(ROOT_DIR, "games", "footy-gameplay-deferred.css")
        with open(css_path, encoding="utf-8") as fh:
            css = fh.read()

        for selector in [
            ".fa-outcome-badge",
            ".fa-outcome-badge--solved",
            ".fa-outcome-badge--revealed",
            ".fa-outcome-badge--missed",
            ".fa-outcome-badge--compact",
            "@media (forced-colors: active)",
        ]:
            self.assertIn(selector, css, f"Missing expected CSS rule: {selector}")

    def test_templates_and_compiled_pages_use_outcome_badge_and_bumped_assets(self):
        """Verify all 4 templates and compiled EN/ES pages call renderOutcomeBadge (or shared engine) and bump asset versions."""
        import re

        engine_path = os.path.join(ROOT_DIR, "games", "footy-top10-engine.js")
        with open(engine_path, encoding="utf-8") as fh:
            engine_js = fh.read()
        self.assertIn(
            "FootyUI.renderOutcomeBadge",
            engine_js,
            "games/footy-top10-engine.js missing FootyUI.renderOutcomeBadge",
        )
        self.assertIn(
            "var-approved-badge",
            engine_js,
            "games/footy-top10-engine.js must preserve VAR badge markup",
        )

        top10_modes = {"top_transfers", "top_scorers"}
        for gid in FOUR_GAMES:
            with open(
                os.path.join(ROOT_DIR, "src", "engines", f"{gid}.js"), encoding="utf-8"
            ) as fh:
                engine = fh.read()
            if gid in top10_modes:
                self.assertIn(
                    "FootyTop10.init(",
                    engine,
                    f"src/engines/{gid}.js missing FootyTop10.init call",
                )
            else:
                self.assertIn(
                    "FootyUI.renderOutcomeBadge",
                    engine,
                    f"src/engines/{gid}.js missing FootyUI.renderOutcomeBadge",
                )

            paths = [
                os.path.join(ROOT_DIR, "templates", f"{gid}_template.html"),
                os.path.join(ROOT_DIR, "games", f"{gid}.html"),
                os.path.join(ROOT_DIR, "es", "games", f"{gid}.html"),
            ]
            for fpath in paths:
                with open(fpath, encoding="utf-8") as fh:
                    html = fh.read()

                self.assertIn(
                    f"engines/{gid}.min.js?v=",
                    html,
                    f"{fpath} missing versioned engines/{gid}.min.js include",
                )
                if gid in top10_modes:
                    self.assertIn(
                        "footy-top10-engine.min.js",
                        html,
                        f"{fpath} missing footy-top10-engine.min.js include",
                    )
                css_m = re.search(r"footy-ui\.min\.css\?v=(\d+)", html)
                js_m = re.search(r"footy-ui\.min\.js\?v=(\d+)", html)
                is_es_path = os.path.relpath(fpath, ROOT_DIR).replace(os.sep, "/").startswith("es/")
                expected_i18n_file = (
                    "footy-i18n.es.min.js" if is_es_path else "footy-i18n.en.min.js"
                )
                i18n_m = re.search(rf"{re.escape(expected_i18n_file)}\?v=(\d+)", html)
                self.assertTrue(
                    css_m and int(css_m.group(1)) >= 10,
                    f"{fpath} missing bumped footy-ui.min.css?v>=10",
                )
                self.assertTrue(
                    js_m and int(js_m.group(1)) >= 9, f"{fpath} missing bumped footy-ui.min.js?v>=9"
                )
                self.assertTrue(
                    i18n_m and int(i18n_m.group(1)) >= 8,
                    f"{fpath} missing bumped {expected_i18n_file}?v>=8",
                )


if __name__ == "__main__":
    unittest.main()

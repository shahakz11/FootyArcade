"""
tests/test_var_retry_feedback_404.py — Unit tests for VAR retry, persistent wrong-guess
Check VAR chips, CORS-readable feedback with inline retry, 404 root-relative paths and
/es/ locale routing, this_and_that VAR rules, and 6-game syncPuzzleOverrides coverage.
"""

import os
import re
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestVarRetryFeedback404(unittest.TestCase):
    def _read(self, rel_path):
        with open(os.path.join(REPO_ROOT, rel_path), encoding="utf-8") as f:
            return f.read()

    def test_var_error_modal_renders_retry_and_reinvokes_start_var_review(self):
        content = self._read("games/footy-ui.js")
        self.assertIn("VAR UNAVAILABLE", content)
        self.assertIn("PAUSED • REPLAY", content)
        self.assertIn("SIGNAL INTERRUPTED", content)
        self.assertIn("TECHNICAL ERROR — TOKEN RESTORED", content)
        self.assertIn("1 VAR TOKEN PRESERVED FOR RETRY", content)
        self.assertIn('id="var-retry-btn"', content)
        self.assertIn("RETRY VAR", content)
        self.assertRegex(
            content,
            r"modalBackdrop\.remove\(\);\s+startVarReview\(opts\);",
        )

    def test_wrong_guesses_persists_var_appeal_and_renders_inline_button(self):
        content = self._read("games/footy-ui.js")
        self.assertIn("const varAppeals = new Map();", content)
        self.assertRegex(content, r"(?:this\.setVarAppeal\s*=|const setVarAppeal\s*=)")
        self.assertRegex(content, r"(?:this\.refreshVarButtons\s*=|refreshVarButtons:\s*)")
        self.assertIn("fa-wrong-var-btn", content)
        self.assertIn("registerWrongGuessVarAppeal", content)
        self.assertIn("refreshAllWrongGuessVarButtons()", content)

    def test_feedback_uses_cors_text_plain_and_handles_errors_inline(self):
        content = self._read("games/footy-ui.js")
        start = content.index("async function submitFeedbackPayload(")
        end = (
            content.index("// ── Module:", start)
            if "// ── Module:" in content[start:]
            else content.index("// Auto game start detection", start)
        )
        feedback_block = content[start:end]

        self.assertNotIn("mode: 'no-cors'", feedback_block)
        self.assertNotIn("'Content-Type': 'application/json'", feedback_block)
        self.assertIn("'Content-Type': 'text/plain;charset=utf-8'", feedback_block)
        self.assertIn("data.status !== 'success'", feedback_block)
        self.assertIn('id="fa-feedback-error"', feedback_block)
        self.assertIn('id="fa-feedback-retry"', feedback_block)
        self.assertIn("showFeedbackError(", feedback_block)
        # Ensure inputs are only cleared after submitFeedbackPayload succeeds
        submit_call_idx = feedback_block.index("await submitFeedbackPayload(")
        clear_msg_idx = feedback_block.index("if (messageEl) messageEl.value = ''")
        self.assertGreater(clear_msg_idx, submit_call_idx)

    def test_404_uses_root_relative_paths_and_es_locale_routing(self):
        content = self._read("404.html")
        # Root-relative assets and scripts (supports minified versioned runtime bundles)
        for expected in [
            'href="/favicon.ico"',
            'href="/assets/favicon-32.png"',
            'href="/assets/favicon-192.png"',
            'href="/assets/favicon.png"',
            'href="/assets/apple-touch-icon.png"',
            'href="/games/footy-ui.min.css',
            'src="/assets/playmaker_header_logo.png"',
            'href="/games/top_transfers.html"',
            'href="/games/passport_fc.html"',
            'href="/privacy.html"',
            'href="/terms.html"',
            "'/games/footy-i18n-shell.en.min.js?v=",
            "'/games/footy-i18n-shell.es.min.js?v=",
            "'/games/footy-i18n-shell.pt.min.js?v=",
            'src="/games/footy-shell.min.js',
        ]:
            self.assertIn(
                expected, content, f"Missing root-relative reference {expected} in 404.html"
            )
        self.assertNotIn("footy-i18n.min.js", content)
        self.assertLess(
            content.index("'/games/footy-i18n-shell.es.min.js?v="),
            content.index('src="/games/footy-shell.min.js'),
            "404.html must load locale i18n bundle before footy-shell.min.js",
        )
        self.assertLess(
            content.index("'/games/footy-i18n-shell.pt.min.js?v="),
            content.index('src="/games/footy-shell.min.js'),
            "404.html must load PT locale i18n bundle before footy-shell.min.js",
        )

        # No leftover relative asset/script/game links
        self.assertIsNone(
            re.search(
                r'(?:href|src)="(?:assets|games|favicon\.ico|privacy\.html|terms\.html|index\.html)',
                content,
            )
        )

        # Spanish /es/ and Portuguese /pt/ routing logic
        self.assertIn("pathname.indexOf('/es/') === 0", content)
        self.assertIn("pathname.indexOf('/pt/') === 0", content)
        self.assertIn("link.setAttribute('href', prefix + '/')", content)
        self.assertIn("link.setAttribute('href', prefix + basePath)", content)

    def test_apps_script_has_explicit_this_and_that_var_rules(self):
        content = self._read("google-apps-script.js")
        self.assertIn("- For 'this_and_that':", content)
        self.assertIn("Statement A AND Statement B", content)

    def test_all_six_var_templates_call_sync_puzzle_overrides(self):
        engine_content = self._read("games/footy-top10-engine.js")
        self.assertIn(
            "FootyUI.syncPuzzleOverrides(",
            engine_content,
            "Expected FootyUI.syncPuzzleOverrides call in games/footy-top10-engine.js",
        )
        top10_templates = {
            "templates/top_transfers_template.html",
            "templates/top_scorers_template.html",
        }
        var_templates = [
            "templates/top_transfers_template.html",
            "templates/top_scorers_template.html",
            "templates/player_chain_template.html",
            "templates/passport_fc_template.html",
            "templates/anyone_but_template.html",
            "templates/this_and_that_template.html",
        ]
        for tmpl in var_templates:
            content = self._read(tmpl)
            gid = os.path.basename(tmpl).replace("_template.html", "")
            engine = self._read(f"src/engines/{gid}.js")
            self.assertIn(
                f"engines/{gid}.min.js?v=",
                content,
                f"Expected versioned engines/{gid}.min.js include in {tmpl}",
            )
            if tmpl in top10_templates:
                self.assertIn(
                    "footy-top10-engine.min.js",
                    content,
                    f"Expected footy-top10-engine.min.js include in {tmpl}",
                )
                self.assertIn(
                    "FootyTop10.init(",
                    engine,
                    f"Expected FootyTop10.init call in src/engines/{gid}.js",
                )
            else:
                self.assertIn(
                    "FootyUI.syncPuzzleOverrides(",
                    engine,
                    f"Expected FootyUI.syncPuzzleOverrides call in src/engines/{gid}.js",
                )


if __name__ == "__main__":
    unittest.main()

import functools
import glob
from http.server import HTTPServer, SimpleHTTPRequestHandler
import os
import threading
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class _QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def _extract_function_body(content, func_signature_prefix):
    start = content.find(func_signature_prefix)
    if start == -1:
        return None
    brace_start = content.find("{", start + len(func_signature_prefix))
    if brace_start == -1:
        return None
    depth = 0
    for idx in range(brace_start, len(content)):
        ch = content[idx]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return content[start : idx + 1]
    return None


class TestPassportFcInitialLoad(unittest.TestCase):
    def test_passport_fc_template_no_static_barcelona_flash(self):
        """Verify templates/passport_fc_template.html has neutral placeholders and no hardcoded Barcelona in hero/step DOM."""
        template_path = os.path.join(REPO_ROOT, "templates", "passport_fc_template.html")
        with open(template_path, encoding="utf-8") as f:
            content = f.read()
        from scripts.i18n_locale import render_template_i18n

        content = render_template_i18n(content, "en")

        # 1. Anchor club hero card header should be neutral placeholder "..." (non-heading div)
        self.assertRegex(
            content,
            r'<div id="anchor-club-name"[^>]*>\s*\.\.\.\s*</div>',
            "Anchor club name header must not contain hardcoded club text like BARCELONA.",
        )

        # 2. Anchor club subtext should contain "..."
        self.assertRegex(
            content,
            r'<strong id="anchor-club-subtext"[^>]*>\.\.\.</strong>',
            "Anchor club subtext strong tag must not be hardcoded to Barcelona.",
        )

        # 3. Active step label should be neutral
        self.assertIn('id="active-step-label"', content)
        self.assertIn("STEP 1 — NAME A QUALIFYING FOOTBALLER:", content)
        self.assertNotIn("STEP 1 — NAME A FRENCH PLAYER FOR BARCELONA:", content)

        # 4. Guess input placeholder should be generic
        self.assertRegex(
            content,
            r'placeholder="Type player name\.\.\."',
            "Input placeholder must be neutral and not mention Barcelona/French.",
        )

        # 5. Modal club name should be neutral "..."
        self.assertRegex(
            content,
            r'<span id="modal-club-name"[^>]*>\.\.\.</span>',
            "Modal club name must be neutral placeholder.",
        )

        # 6. initUI() JS fallback should not default to BARCELONA
        with open(
            os.path.join(REPO_ROOT, "src", "engines", "passport_fc.js"), encoding="utf-8"
        ) as f:
            engine = f.read()
        self.assertIn("activeGameData.club || '...'", engine)
        self.assertNotIn("activeGameData.club || 'BARCELONA'", engine)

    def test_compiled_passport_games_no_static_barcelona_flash(self):
        """Verify compiled games in games/ and es/games/ don't contain hardcoded static Barcelona in hero/step DOM."""
        en_games = glob.glob(os.path.join(REPO_ROOT, "games", "passport_fc*.html"))
        es_games = glob.glob(os.path.join(REPO_ROOT, "es", "games", "passport_fc*.html"))

        self.assertTrue(
            len(en_games) > 0, "Expected at least 1 English compiled passport game file"
        )
        self.assertTrue(
            len(es_games) > 0, "Expected at least 1 Spanish compiled passport game file"
        )

        for game_file in en_games + es_games:
            with open(game_file, encoding="utf-8") as f:
                content = f.read()

            rel_path = os.path.relpath(game_file, REPO_ROOT)

            # Check anchor club header
            self.assertRegex(
                content,
                r'<div id="anchor-club-name"[^>]*>\s*\.\.\.\s*</div>',
                f"File {rel_path} has hardcoded anchor-club-name instead of clean placeholder.",
            )

            # Check subtext
            self.assertRegex(
                content,
                r'<strong id="anchor-club-subtext"[^>]*>\.\.\.</strong>',
                f"File {rel_path} has hardcoded anchor-club-subtext.",
            )

            # Check step label does not have legacy Barcelona string
            self.assertNotIn(
                "NAME A FRENCH PLAYER FOR BARCELONA",
                content,
                f"File {rel_path} contains legacy French player Barcelona text.",
            )
            self.assertNotIn(
                "NOMBRA A UN JUGADOR FRANCÉS DEL BARCELONA",
                content,
                f"File {rel_path} contains legacy Spanish French player Barcelona text.",
            )

            # Check input placeholder does not mention Barcelona
            self.assertNotIn(
                "French footballer who played for Barcelona",
                content,
                f"File {rel_path} contains hardcoded French footballer placeholder.",
            )
            self.assertNotIn(
                "futbolista francés que haya jugado en el Barcelona",
                content,
                f"File {rel_path} contains hardcoded Spanish placeholder.",
            )

    def _assert_gated_focus_contract(self, content, label):
        """Assert updateActiveStepPanel gates input.focus() behind focusInput and only user transitions opt in."""
        fn_body = _extract_function_body(
            content, "function updateActiveStepPanel({ focusInput = false } = {})"
        )
        self.assertIsNotNone(
            fn_body,
            f"{label} must define updateActiveStepPanel({{ focusInput = false }} = {{}}).",
        )
        self.assertNotRegex(
            fn_body,
            r"^\s*input\.focus\(\);\s*$",
            f"{label} must not unconditionally call input.focus() in updateActiveStepPanel().",
        )
        self.assertIn(
            "if (focusInput && input && typeof input.focus === 'function')",
            fn_body,
            f"{label} must gate input.focus() behind focusInput in updateActiveStepPanel().",
        )
        self.assertIn(
            "input.focus({ preventScroll: true });",
            fn_body,
            f"{label} must use preventScroll: true when focusing input in updateActiveStepPanel().",
        )

        # Startup, reload restore, and VAR approval callers must keep default focusInput: false
        for caller_sig in (
            "function initUI()",
            "function handleVarApproved(matched, res, expectedStep)",
            "onRestoreInProgress: (saved) =>",
        ):
            caller_body = _extract_function_body(content, caller_sig)
            self.assertIsNotNone(caller_body, f"{label} missing {caller_sig}")
            self.assertIn(
                "updateActiveStepPanel();",
                caller_body,
                f"{label} {caller_sig} must call updateActiveStepPanel() with default focusInput: false.",
            )
            self.assertNotIn(
                "updateActiveStepPanel({ focusInput: true })",
                caller_body,
                f"{label} {caller_sig} must not pass focusInput: true.",
            )

        # Interactive step transition callers must opt in with { focusInput: true }
        for caller_sig in (
            "function submitGuess()",
            "function skipCurrentStep()",
        ):
            caller_body = _extract_function_body(content, caller_sig)
            self.assertIsNotNone(caller_body, f"{label} missing {caller_sig}")
            self.assertIn(
                "updateActiveStepPanel({ focusInput: true });",
                caller_body,
                f"{label} {caller_sig} must pass {{ focusInput: true }} to updateActiveStepPanel().",
            )

    def test_template_and_compiled_pages_gate_input_focus(self):
        """Verify passport_fc engine gates input.focus() in updateActiveStepPanel() and all pages load it."""
        engine_path = os.path.join(REPO_ROOT, "src", "engines", "passport_fc.js")
        with open(engine_path, encoding="utf-8") as f:
            self._assert_gated_focus_contract(f.read(), "src/engines/passport_fc.js")

        template_path = os.path.join(REPO_ROOT, "templates", "passport_fc_template.html")
        en_games = sorted(glob.glob(os.path.join(REPO_ROOT, "games", "passport_fc*.html")))
        es_games = sorted(glob.glob(os.path.join(REPO_ROOT, "es", "games", "passport_fc*.html")))
        pt_games = sorted(glob.glob(os.path.join(REPO_ROOT, "pt", "games", "passport_fc*.html")))
        self.assertEqual(
            len(en_games), 1, f"Expected 1 EN Passport FC daily shell, found {len(en_games)}"
        )
        self.assertEqual(
            len(es_games), 1, f"Expected 1 ES Passport FC daily shell, found {len(es_games)}"
        )
        self.assertEqual(
            len(pt_games), 1, f"Expected 1 PT Passport FC daily shell, found {len(pt_games)}"
        )

        for game_file in [template_path] + en_games + es_games + pt_games:
            rel_path = os.path.relpath(game_file, REPO_ROOT)
            with open(game_file, encoding="utf-8") as f:
                self.assertIn(
                    "engines/passport_fc.min.js?v=",
                    f.read(),
                    f"{rel_path} missing versioned engines/passport_fc.min.js",
                )

    def test_playwright_mobile_initial_load_and_restore_stay_at_top(self):
        """Verify 390x844 mobile load and saved-state restore stay at scrollY=0 without focusing #guess-input."""
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("playwright not installed")

        handler = functools.partial(_QuietHandler, directory=REPO_ROOT)
        server = HTTPServer(("127.0.0.1", 0), handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base_url = f"http://127.0.0.1:{port}"

        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                try:
                    for route in ("/games/passport_fc.html", "/es/games/passport_fc.html"):
                        with self.subTest(route=route):
                            from tests._playwright_e2e_helpers import (
                                install_external_route_blocker,
                                open_guarded_page,
                            )

                            context = browser.new_context(viewport={"width": 390, "height": 844})
                            try:
                                install_external_route_blocker(context)
                                context.add_init_script("""() => {
                                    localStorage.setItem('fa_cookie_consent_v1', JSON.stringify({
                                        essential: true, analytics: false, timestamp: Date.now()
                                    }));
                                }""")
                                page, guard = open_guarded_page(context)

                                # 1. Fresh initial load
                                page.goto(f"{base_url}{route}", wait_until="networkidle")
                                page.wait_for_timeout(200)
                                fresh = page.evaluate("""() => {
                                    const h1 = document.querySelector('h1');
                                    const input = document.getElementById('guess-input');
                                    return {
                                        scrollY: window.scrollY,
                                        isInputFocused: document.activeElement === input,
                                        h1Top: h1 ? h1.getBoundingClientRect().top : -1,
                                        h1Bottom: h1 ? h1.getBoundingClientRect().bottom : -1,
                                        viewportHeight: window.innerHeight,
                                        puzzleNum: typeof puzzleNum !== 'undefined' ? puzzleNum : null,
                                    };
                                }""")
                                self.assertEqual(
                                    fresh["scrollY"],
                                    0,
                                    f"{route} fresh load scrolled to {fresh['scrollY']}",
                                )
                                self.assertFalse(
                                    fresh["isInputFocused"],
                                    f"{route} fresh load should not focus #guess-input",
                                )
                                self.assertGreaterEqual(
                                    fresh["h1Top"],
                                    0,
                                    f"{route} h1 top clipped above viewport: {fresh['h1Top']}",
                                )
                                self.assertLess(
                                    fresh["h1Bottom"],
                                    fresh["viewportHeight"],
                                    f"{route} h1 not visible in viewport",
                                )
                                guard.assert_no_errors(f"{route} fresh load")
                                guard.clear()

                                # 2. Reload with saved in-progress state in localStorage
                                page.evaluate("""() => {
                                    const st = new FootyUI.FootyStorage('passport_fc');
                                    const activePuzzleNum =
                                        typeof puzzleNum !== 'undefined' ? puzzleNum : PUZZLE_NUMBER;
                                    st.saveInProgress(activePuzzleNum, {
                                        activeStepIndex: 1,
                                        lives: 4,
                                        guessedPlayers: ['Saved Test Player'],
                                        stepRecords: [{ step: 0, won: true, guessed: 'Saved Test Player', skipped: false }],
                                        revealedHints: [],
                                        wrongGuesses: []
                                    }, false);
                                }""")
                                page.reload(wait_until="networkidle")
                                page.wait_for_timeout(200)
                                restored = page.evaluate("""() => {
                                    const h1 = document.querySelector('h1');
                                    const input = document.getElementById('guess-input');
                                    const progressStep = document.getElementById('progress-step');
                                    return {
                                        scrollY: window.scrollY,
                                        isInputFocused: document.activeElement === input,
                                        h1Top: h1 ? h1.getBoundingClientRect().top : -1,
                                        h1Bottom: h1 ? h1.getBoundingClientRect().bottom : -1,
                                        viewportHeight: window.innerHeight,
                                        progressStep: progressStep ? progressStep.textContent.trim() : null,
                                    };
                                }""")
                                self.assertEqual(
                                    restored["progressStep"],
                                    "2",
                                    f"{route} did not restore saved in-progress step",
                                )
                                self.assertEqual(
                                    restored["scrollY"],
                                    0,
                                    f"{route} saved-state restore scrolled to {restored['scrollY']}",
                                )
                                self.assertFalse(
                                    restored["isInputFocused"],
                                    f"{route} saved-state restore should not focus #guess-input",
                                )
                                self.assertGreaterEqual(
                                    restored["h1Top"],
                                    0,
                                    f"{route} h1 top clipped on restore: {restored['h1Top']}",
                                )
                                self.assertLess(
                                    restored["h1Bottom"],
                                    restored["viewportHeight"],
                                    f"{route} h1 not visible on restore",
                                )
                                guard.assert_no_errors(f"{route} saved-state restore")
                            finally:
                                context.close()
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()

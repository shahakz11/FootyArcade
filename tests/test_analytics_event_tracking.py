import os
import re
import json
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestAnalyticsEventTracking(unittest.TestCase):

    def test_google_apps_script_event_headers(self):
        """Verify google-apps-script.js includes all required Events headers and dynamic mapper logic."""
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, "r", encoding="utf-8") as f:
            gas_content = f.read()

        expected_headers = [
            "Timestamp",
            "Event Name",
            "Game ID",
            "Puzzle Number",
            "Puzzle ID",
            "Score",
            "Max Score",
            "Lives Left",
            "Won",
            "Is Correct",
            "Guess",
            "Step",
            "Target",
            "Extra Details",
            "URL",
            "Visitor ID",
            "Session ID",
            "URL Source",
        ]

        for header in expected_headers:
            self.assertTrue(
                f"'{header}'" in gas_content or f'"{header}"' in gas_content,
                f"Missing header '{header}' in google-apps-script.js",
            )

        self.assertIn("ensureEventsHeaders", gas_content)
        self.assertIn("buildEventsRow", gas_content)
        self.assertTrue("payload.puzzleId" in gas_content or "payload.puzzleNum" in gas_content)
        self.assertTrue("payload.isCorrect" in gas_content or "payload.correct" in gas_content)
        self.assertIn("payload.guess", gas_content)
        self.assertTrue("payload.step" in gas_content or "payload.slot" in gas_content)
        self.assertIn("payload.target", gas_content)

    def test_footy_ui_tracking_exports_and_helpers(self):
        """Verify games/footy-ui.js exports semantic event helper functions and handles event payloads."""
        footy_ui_path = os.path.join(REPO_ROOT, "games", "footy-ui.js")
        with open(footy_ui_path, "r", encoding="utf-8") as f:
            ui_content = f.read()

        self.assertIn("puzzleId", ui_content)
        self.assertIn("PUZZLE_ID", ui_content)

        required_helpers = [
            "trackEvent",
            "trackGuess",
            "trackHint",
            "trackSkip",
            "trackGiveUp",
            "trackExtraLife",
            "trackVarAppeal",
            "trackVarDecision",
            "trackGameEnd",
        ]

        for helper in required_helpers:
            self.assertIn(helper, ui_content, f"Missing '{helper}' in games/footy-ui.js")

        # Verify FootyModal handles isRestore and prevents duplicate game_end refires
        self.assertIn("isRestore", ui_content)
        self.assertIn("hasTrackedGameEnd", ui_content)
        # Verify FootyVAR triggers var_appeal and var_decision
        self.assertTrue("'var_appeal'" in ui_content or '"var_appeal"' in ui_content)
        self.assertTrue("'var_decision'" in ui_content or '"var_decision"' in ui_content)
        # Verify FootyLives triggers extra_life
        self.assertTrue("'extra_life'" in ui_content or '"extra_life"' in ui_content)

    def test_top_transfers_template_event_instrumentation(self):
        """Verify top_transfers_template.html tracks guess, hint, and give up."""
        path = os.path.join(REPO_ROOT, "templates", "top_transfers_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("FootyUI.trackGuess", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackGiveUp", content)

    def test_top_scorers_template_event_instrumentation(self):
        """Verify top_scorers_template.html tracks guess, hint, and give up."""
        path = os.path.join(REPO_ROOT, "templates", "top_scorers_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("FootyUI.trackGuess", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackGiveUp", content)

    def test_transfer_destination_template_event_instrumentation(self):
        """Verify transfer_destination_template.html tracks guess, hint, and give up."""
        path = os.path.join(REPO_ROOT, "templates", "transfer_destination_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("FootyUI.trackGuess", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackGiveUp", content)

    def test_club_connect_template_event_instrumentation(self):
        """Verify club_connect_template.html tracks guess, hint, and give up."""
        path = os.path.join(REPO_ROOT, "templates", "club_connect_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("FootyUI.trackGuess", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackGiveUp", content)

    def test_player_chain_template_event_instrumentation(self):
        """Verify player_chain_template.html tracks guess, hint, skip, and give up."""
        path = os.path.join(REPO_ROOT, "templates", "player_chain_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("FootyUI.trackGuess", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackSkip", content)
        self.assertIn("FootyUI.trackGiveUp", content)

    def test_passport_fc_template_event_instrumentation(self):
        """Verify passport_fc_template.html tracks guess, hint, skip, and give up, and triggers both success and failure feedback toasts."""
        path = os.path.join(REPO_ROOT, "templates", "passport_fc_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("FootyUI.trackGuess", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackSkip", content)
        self.assertIn("FootyUI.trackGiveUp", content)
        # Verify success feedback toast on right answer (Task #35)
        self.assertIn("STAMP COLLECTED!", content)
        # Verify incorrect guess feedback and VAR remain intact
        self.assertIn("INCORRECT GUESS", content)

    def test_anyone_but_template_event_instrumentation(self):
        """Verify anyone_but_template.html tracks correct, wrong, and duplicate guesses, hints, and give up."""
        path = os.path.join(REPO_ROOT, "templates", "anyone_but_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertGreaterEqual(content.count("FootyUI.trackGuess("), 3)
        self.assertIn("isDuplicate: true", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackGiveUp", content)
        self.assertIn('id="fa-guess-panel"', content)
        self.assertIn('id="puzzle-badge"', content)

    def test_this_and_that_template_event_instrumentation(self):
        """Verify this_and_that_template.html tracks guesses (including duplicates), hints, give up, and puzzle metadata."""
        path = os.path.join(REPO_ROOT, "templates", "this_and_that_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertGreaterEqual(content.count("FootyUI.trackGuess("), 3)
        self.assertIn("isDuplicate: true", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackGiveUp", content)
        self.assertIn('id="fa-guess-panel"', content)
        self.assertIn('id="puzzle-badge"', content)
        self.assertIn("window.PUZZLE_NUMBER", content)

    def test_teammates_template_event_instrumentation(self):
        """Verify teammates_template.html aligns shared instrumentation, #fa-guess-panel, trackGiveUp, and asset version."""
        path = os.path.join(REPO_ROOT, "templates", "teammates_template.html")
        with open(path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertGreaterEqual(content.count("FootyUI.trackGuess("), 3)
        self.assertIn("isDuplicate: true", content)
        self.assertIn("FootyUI.trackHint", content)
        self.assertIn("FootyUI.trackSkip", content)
        self.assertIn("FootyUI.trackGiveUp", content)
        self.assertIn('id="fa-guess-panel"', content)
        self.assertIn('id="puzzle-badge"', content)
        self.assertNotIn("footy-ui.js?v=9", content)
        self.assertIn("footy-ui.js?v=12", content)

    def test_all_22_compiled_daily_mode_pages_have_full_funnel_coverage(self):
        """Verify 100% core gameplay funnel coverage across all 22 EN and ES daily mode pages."""
        with open(os.path.join(REPO_ROOT, "games.json"), "r", encoding="utf-8") as f:
            games = json.load(f)

        self.assertEqual(len(games), 11, f"Expected 11 games in games.json, found {len(games)}")

        checked = 0
        for g in games:
            game_id = g["id"]
            for rel_path in (f"games/{game_id}.html", f"es/games/{game_id}.html"):
                full_path = os.path.join(REPO_ROOT, rel_path)
                self.assertTrue(os.path.exists(full_path), f"Missing compiled page {rel_path}")
                with open(full_path, "r", encoding="utf-8") as f:
                    content = f.read()

                self.assertIn("FootyUI.trackGuess", content, f"{rel_path} missing FootyUI.trackGuess")
                self.assertIn("FootyUI.trackGiveUp", content, f"{rel_path} missing FootyUI.trackGiveUp")
                self.assertIn('id="fa-guess-panel"', content, f"{rel_path} missing #fa-guess-panel")
                self.assertTrue(
                    'id="puzzle-badge"' in content or "window.PUZZLE_NUMBER" in content,
                    f"{rel_path} missing #puzzle-badge / window.PUZZLE_NUMBER metadata",
                )
                checked += 1

        self.assertEqual(checked, 22)

    def test_compiled_games_contain_event_tracking(self):
        """Verify compiled games in games/ and es/games/ include the updated tracking calls."""
        games_to_check = [
            "games/top_transfers.html",
            "games/top_scorers.html",
            "games/transfer_destination.html",
            "games/club_connect.html",
            "games/player_chain.html",
            "games/passport_fc.html",
            "es/games/top_transfers.html",
            "es/games/passport_fc.html",
        ]

        for rel_path in games_to_check:
            full_path = os.path.join(REPO_ROOT, rel_path)
            self.assertTrue(os.path.exists(full_path), f"File {rel_path} does not exist")
            with open(full_path, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertTrue(
                "FootyUI.trackGuess" in content or "FootyUI.trackGiveUp" in content,
                f"{rel_path} is missing compiled event tracking hooks",
            )

    def test_puzzle_id_injection_and_template_definitions(self):
        """Verify fetch_daily.py compiles PUZZLE_ID and all game templates define puzzleId."""
        fetch_daily_path = os.path.join(REPO_ROOT, "fetch_daily.py")
        with open(fetch_daily_path, "r", encoding="utf-8") as f:
            fetch_content = f.read()
        self.assertIn("const PUZZLE_ID", fetch_content)
        self.assertIn("PUZZLE_ID", fetch_content)

        templates_to_check = [
            "templates/top_transfers_template.html",
            "templates/top_scorers_template.html",
            "templates/transfer_destination_template.html",
            "templates/club_connect_template.html",
            "templates/player_chain_template.html",
            "templates/passport_fc_template.html",
        ]

        for tmpl_rel in templates_to_check:
            full_path = os.path.join(REPO_ROOT, tmpl_rel)
            with open(full_path, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertIn("puzzleId", content, f"Missing puzzleId definition in {tmpl_rel}")

    def test_restore_game_prevents_duplicate_game_end_event(self):
        """Verify templates and compiled games set isRestore flag to prevent refiring game_end on landing."""
        templates_to_check = [
            "templates/top_transfers_template.html",
            "templates/top_scorers_template.html",
            "templates/transfer_destination_template.html",
            "templates/club_connect_template.html",
            "templates/player_chain_template.html",
        ]

        for tmpl_rel in templates_to_check:
            full_path = os.path.join(REPO_ROOT, tmpl_rel)
            with open(full_path, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertIn("function checkAlreadyPlayed", content, f"Missing checkAlreadyPlayed in {tmpl_rel}")
            self.assertIn("isRestore", content, f"Missing isRestore in {tmpl_rel}")


    def test_traffic_source_collection_and_mapping(self):
        """Verify getUrlSource collects google, instagram, tiktok, youtube, etc. and GAS maps it to Events sheet."""
        footy_ui_path = os.path.join(REPO_ROOT, "games", "footy-ui.js")
        with open(footy_ui_path, "r", encoding="utf-8") as f:
            ui_content = f.read()

        # Check that getUrlSource checks utm_source, referrer, and key platforms
        self.assertIn("getUrlSource", ui_content)
        self.assertIn("utm_source", ui_content)
        self.assertIn("google", ui_content)
        self.assertIn("tiktok", ui_content)
        self.assertIn("youtube", ui_content)
        self.assertIn("instagram", ui_content)
        self.assertIn("twitter", ui_content)

        # Check GAS mapping
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, "r", encoding="utf-8") as f:
            gas_content = f.read()

        self.assertIn("URL Source", gas_content)
        self.assertIn("payload.urlSource", gas_content)

    def test_all_templates_use_object_payloads_for_footy_ui_tracking(self):
        """Reject non-object positional arguments in FootyUI.track* calls across all game templates."""
        templates_dir = os.path.join(REPO_ROOT, "templates")
        track_call_re = re.compile(
            r"FootyUI\.track(?:Guess|Hint|Skip|GiveUp|ExtraLife|VarAppeal|VarDecision|GameEnd)\s*\(\s*([^)]*?)\)"
        )

        for fname in sorted(os.listdir(templates_dir)):
            if not fname.endswith("_template.html"):
                continue
            full_path = os.path.join(templates_dir, fname)
            with open(full_path, "r", encoding="utf-8") as f:
                content = f.read()

            for match in track_call_re.finditer(content):
                arg_text = match.group(1).strip()
                self.assertTrue(
                    arg_text.startswith("{"),
                    f"{fname} has non-object tracking call: {match.group(0)}",
                )

    def test_no_duplicate_track_game_end_or_track_extra_life_in_templates(self):
        """Reject duplicate FootyUI.trackGameEnd (when modal.show tracks game_end) and FootyUI.trackExtraLife (when FootyLives.add tracks extra_life)."""
        templates_dir = os.path.join(REPO_ROOT, "templates")

        for fname in sorted(os.listdir(templates_dir)):
            if not fname.endswith("_template.html"):
                continue
            full_path = os.path.join(templates_dir, fname)
            with open(full_path, "r", encoding="utf-8") as f:
                content = f.read()

            if "modal.show(" in content:
                self.assertNotIn(
                    "FootyUI.trackGameEnd(",
                    content,
                    f"{fname} calls FootyUI.trackGameEnd() alongside modal.show(), causing duplicate game_end events",
                )

            if ".add(" in content and "FootyLives" in content:
                self.assertNotIn(
                    "FootyUI.trackExtraLife(",
                    content,
                    f"{fname} calls FootyUI.trackExtraLife() alongside FootyLives.add(), causing duplicate extra_life events",
                )

    def test_linem_up_and_played_with_compiled_en_es_tracking_regression(self):
        """Verify compiled EN/ES Lin'em Up and Played With pages (daily + archive) have schema-compliant tracking without duplicates."""
        track_call_re = re.compile(
            r"FootyUI\.track(?:Guess|Hint|Skip|GiveUp|ExtraLife|VarAppeal|VarDecision|GameEnd)\s*\(\s*([^)]*?)\)"
        )
        suffixes = [""] + [f"_d{d}" for d in range(1, 8)]

        for prefix in ("games", os.path.join("es", "games")):
            for suffix in suffixes:
                linem_rel = os.path.join(prefix, f"linem_up{suffix}.html")
                with open(os.path.join(REPO_ROOT, linem_rel), "r", encoding="utf-8") as f:
                    linem_html = f.read()

                self.assertNotIn("FootyUI.trackGameEnd(", linem_html, f"{linem_rel} must not call FootyUI.trackGameEnd()")
                self.assertNotIn("FootyUI.trackExtraLife(", linem_html, f"{linem_rel} must not call FootyUI.trackExtraLife()")
                self.assertIn("isRestore:", linem_html, f"{linem_rel} must pass isRestore to modal.show")
                for match in track_call_re.finditer(linem_html):
                    self.assertTrue(
                        match.group(1).strip().startswith("{"),
                        f"{linem_rel} has non-object tracking call: {match.group(0)}",
                    )
                self.assertIn("isCorrect: true", linem_html, f"{linem_rel} missing isCorrect: true in trackGuess")
                self.assertIn("isCorrect: false", linem_html, f"{linem_rel} missing isCorrect: false in trackGuess")

                pw_rel = os.path.join(prefix, f"played_with{suffix}.html")
                with open(os.path.join(REPO_ROOT, pw_rel), "r", encoding="utf-8") as f:
                    pw_html = f.read()

                self.assertNotIn("FootyUI.trackExtraLife(", pw_html, f"{pw_rel} must not call FootyUI.trackExtraLife()")
                for match in track_call_re.finditer(pw_html):
                    self.assertTrue(
                        match.group(1).strip().startswith("{"),
                        f"{pw_rel} has non-object tracking call: {match.group(0)}",
                    )


if __name__ == "__main__":
    unittest.main()

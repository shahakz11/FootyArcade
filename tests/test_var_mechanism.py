"""
tests/test_var_mechanism.py — Test Suite for VAR Review Mechanism & Anti-Hallucination Integrity
"""

import csv
import glob
import json
import os
import shutil
import tempfile
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestVarMechanism(unittest.TestCase):
    def test_no_hardcoded_club_fallbacks_in_top_transfers_template(self):
        """Ensure templates/top_transfers_template.html has no hardcoded Schalke or Huntelaar fallbacks."""
        template_path = os.path.join(REPO_ROOT, "templates", "top_transfers_template.html")
        with open(template_path, "r", encoding="utf-8") as f:
            content = f.read()

        # Check for hardcoded fallbacks
        self.assertNotIn(
            "|| 'Schalke'",
            content,
            "Found hardcoded 'Schalke' fallback in top_transfers_template.html",
        )
        self.assertNotIn(
            "playerName.toLowerCase().includes('huntelaar')",
            content,
            "Found hardcoded Huntelaar check in top_transfers_template.html",
        )
        self.assertNotIn(
            "you MUST set accepted=true",
            content,
            "Found forced acceptance prompt in top_transfers_template.html",
        )

    def test_no_hardcoded_club_fallbacks_in_compiled_top_transfers(self):
        """Ensure all compiled top_transfers HTML files (English & Spanish) are free of hardcoded fallbacks."""
        patterns = [
            os.path.join(REPO_ROOT, "games", "top_transfers*.html"),
            os.path.join(REPO_ROOT, "es", "games", "top_transfers*.html"),
        ]
        files = []
        for p in patterns:
            files.extend(glob.glob(p))

        self.assertGreater(len(files), 0, "No compiled top_transfers files found")

        for fpath in files:
            with open(fpath, "r", encoding="utf-8") as f:
                c = f.read()
            self.assertNotIn("|| 'Schalke'", c, f"Found hardcoded 'Schalke' fallback in {fpath}")
            self.assertNotIn(
                "playerName.toLowerCase().includes('huntelaar')",
                c,
                f"Found hardcoded Huntelaar check in {fpath}",
            )
            self.assertNotIn(
                "you MUST set accepted=true", c, f"Found forced acceptance prompt in {fpath}"
            )

    def test_google_apps_script_var_configuration(self):
        """Verify google-apps-script.js has strict anti-hallucination rules, search-grounded Gemini-only waterfall (no Groq), Pending staging, and to_club schema."""
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, "r", encoding="utf-8") as f:
            content = f.read()

        # Check API Key: Gemini only, zero Groq references
        self.assertIn("GEMINI_API_KEY", content, "Missing GEMINI_API_KEY in google-apps-script.js")
        self.assertNotIn(
            "GROQ_API_KEY", content, "GROQ_API_KEY must be removed from google-apps-script.js"
        )
        self.assertNotIn(
            "api.groq.com", content, "Groq API calls must be removed from google-apps-script.js"
        )

        # Check active Gemini 3.x/4.x models in priority order (grounded -> ungrounded fallback)
        expected_models = [
            "gemini-3.8-flash",
            "gemini-3.6-flash",
            "gemini-3.5-flash-lite",
            "gemini-3.1-flash-lite",
            "gemini-helium",
            "gemini-4-hydrogen",
            "gemini-3-flash-preview",
        ]
        last_idx = -1
        for model_id in expected_models:
            self.assertIn(model_id, content, f"Missing {model_id} in google-apps-script.js")
            idx = content.find(f"'{model_id}'")
            self.assertGreater(
                idx,
                last_idx,
                f"Expected {model_id} in waterfallModels priority order in google-apps-script.js",
            )
            last_idx = idx
        self.assertIn("googleSearch", content, "Missing googleSearch tool in google-apps-script.js")
        self.assertIn(
            "thinkingConfig",
            content,
            "Missing thinkingConfig latency guard in google-apps-script.js",
        )
        self.assertIn(
            "thinkingLevel: 'LOW'",
            content,
            "Missing thinkingLevel: 'LOW' in google-apps-script.js",
        )
        self.assertIn(
            "responseMimeType",
            content,
            "Missing ungrounded responseMimeType fallback in google-apps-script.js",
        )
        self.assertIn(
            "Ungrounded",
            content,
            "Missing Ungrounded label in google-apps-script.js",
        )

        # Ensure retired Gemini and ungrounded Groq models are not present
        self.assertNotIn(
            "gemini-2.5-flash-lite",
            content,
            "Retired gemini-2.5-flash-lite found in google-apps-script.js",
        )
        self.assertNotIn(
            "gemini-2.5-flash",
            content,
            "Retired gemini-2.5-flash found in google-apps-script.js",
        )
        self.assertNotIn(
            "gemini-2.0-flash", content, "Retired gemini-2.0-flash found in google-apps-script.js"
        )
        self.assertNotIn(
            "gemini-1.5-flash", content, "Retired gemini-1.5-flash found in google-apps-script.js"
        )
        self.assertNotIn(
            "llama-3.3-70b-versatile",
            content,
            "Ungrounded Groq model found in google-apps-script.js",
        )
        self.assertNotIn(
            "llama-3.1-8b-instant", content, "Ungrounded Groq model found in google-apps-script.js"
        )

        # Check human-approval staging & mark_review_applied endpoint
        self.assertIn("ensurePuzzleOverridesHeaders", content)
        self.assertIn("handleMarkReviewApplied", content)
        self.assertIn("mark_review_applied", content)
        self.assertIn("rowStatus !== 'Approved'", content)

        # Check JSON parser helper
        self.assertIn(
            "function parseVarJsonResponse",
            content,
            "Missing parseVarJsonResponse in google-apps-script.js",
        )

        # Check strict anti-hallucination prompt rules
        self.assertIn(
            "ZERO HALLUCINATION POLICY", content, "Missing ZERO HALLUCINATION POLICY in prompt"
        )
        self.assertIn("DEFAULT TO REJECT", content, "Missing DEFAULT TO REJECT rule in prompt")
        self.assertIn("to_club", content, "Missing to_club in schema/return output")
        self.assertIn("from_club", content, "Missing from_club in schema/return output")

    def test_top_scorers_clean_context(self):
        """Verify top_scorers template does not force acceptance in prompt context."""
        template_path = os.path.join(REPO_ROOT, "templates", "top_scorers_template.html")
        with open(template_path, "r", encoding="utf-8") as f:
            content = f.read()
        self.assertNotIn("you MUST set accepted=true", content)
        self.assertNotIn("approve the appeal and return", content)

    def test_google_apps_script_var_full_logging(self):
        """Verify google-apps-script.js includes dynamic header management and comprehensive logging columns."""
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("function ensureVarReviewsHeaders", content)
        self.assertIn("function buildVarReviewsRow", content)
        self.assertIn("Prompt Sent to AI", content)
        self.assertIn("Full AI Response (Raw JSON)", content)
        self.assertIn("Full Request Payload", content)
        self.assertIn("Error / Exception Details", content)
        self.assertIn("Model Used", content)

    def test_verify_daily_puzzles_ai_waterfall_config(self):
        """Verify scripts/verify_daily_puzzles.py and scripts/llm_verify_utils.py use search-grounded Gemini only (no Groq)."""
        script_path = os.path.join(REPO_ROOT, "scripts", "verify_daily_puzzles.py")
        utils_path = os.path.join(REPO_ROOT, "scripts", "llm_verify_utils.py")
        with open(script_path, "r", encoding="utf-8") as f:
            content = f.read()
        with open(utils_path, "r", encoding="utf-8") as f:
            utils_content = f.read()

        self.assertIn("PRIMARY_AI_MODELS", content)
        self.assertIn("CONSENSUS_AI_MODELS", content)
        self.assertIn("gemini-2.5-flash", content)
        self.assertIn("googleSearch", utils_content)
        self.assertIn("GEMINI_API_KEY", content)
        self.assertNotIn("GROQ_API_KEY", content)
        self.assertNotIn("api.groq.com", content)
        self.assertNotIn("GROQ_API_KEY", utils_content)
        self.assertNotIn("api.groq.com", utils_content)

    def test_top_transfers_club_mode_var_directionality_in_gas(self):
        """Verify google-apps-script.js enforces incoming record signings for Club Mode and rejects outgoing departures."""
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("RECORD SIGNINGS / INCOMING ARRIVALS", content)
        self.assertIn("Outgoing sales/departures FROM the club", content)
        self.assertIn("STRICTLY INVALID and MUST be rejected with accepted=false", content)
        self.assertNotIn("transfer TO or FROM that club", content)

    def test_top_transfers_template_directional_var_context(self):
        """Verify src/engines/top_transfers.js builds directional VAR context and sets buying club in Club Mode."""
        engine_path = os.path.join(REPO_ROOT, "src", "engines", "top_transfers.js")
        with open(engine_path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("Top record signings / incoming transfers TO", content)
        self.assertIn("Outgoing departures/sales FROM", content)

    def test_google_apps_script_fee_and_goals_cutoff_enforcement(self):
        """Verify google-apps-script.js has deterministic cutoff parsing and threshold rejection."""
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("function parseNumericFee", content)
        self.assertIn("function parseCutoffFeeFromContext", content)
        self.assertIn("function parseCutoffGoalsFromContext", content)
        self.assertIn("STRICT NUMERIC THRESHOLD ENFORCEMENT", content)
        self.assertIn("actualFee < cutoffFee", content)
        self.assertIn("actualGoals < cutoffGoals", content)

    def test_templates_enforce_cutoff_in_handle_var_approved(self):
        """Verify top_transfers and top_scorers engines reject missing or below-cutoff approvals in parseVarApproval."""
        transfers_path = os.path.join(REPO_ROOT, "src", "engines", "top_transfers.js")
        with open(transfers_path, "r", encoding="utf-8") as f:
            t_content = f.read()
        self.assertIn("!(feeNum > 0) || feeNum < minCutoff", t_content)
        self.assertNotIn("feeNum = minCutoff", t_content)

        scorers_path = os.path.join(REPO_ROOT, "src", "engines", "top_scorers.js")
        with open(scorers_path, "r", encoding="utf-8") as f:
            s_content = f.read()
        self.assertIn("!(goalsNum > 0) || goalsNum < minGoals", s_content)
        self.assertNotIn("goalsNum = minGoals", s_content)

    def test_top_transfers_dynamic_var_length_and_cutoff_label(self):
        """Verify top_transfers engine, template, compiled EN/ES pages, and shared engine use dynamic puzzle length for VAR state, trimming, and cutoff label."""
        engine_path = os.path.join(REPO_ROOT, "games", "footy-top10-engine.js")
        with open(engine_path, "r", encoding="utf-8") as f:
            engine_content = f.read()
        self.assertNotIn(
            "parsed.length === 10", engine_content, "Hardcoded parsed.length === 10 found in engine"
        )
        self.assertNotIn(
            "items.length > 10", engine_content, "Hardcoded > 10 trim check found in engine"
        )
        self.assertRegex(
            engine_content,
            r"initialListLength\s*>\s*0\s*&&\s*parsed\.length\s*===\s*initialListLength",
            "Missing dynamic VAR restore length check in footy-top10-engine.js",
        )
        self.assertIn(
            "items.length > maxListLength",
            engine_content,
            "Missing dynamic VAR trim check in footy-top10-engine.js",
        )

        tt_engine_path = os.path.join(REPO_ROOT, "src", "engines", "top_transfers.js")
        with open(tt_engine_path, "r", encoding="utf-8") as f:
            tt_engine_content = f.read()
        self.assertNotIn(
            "parsed.length === 10",
            tt_engine_content,
            "Hardcoded parsed.length === 10 found in top_transfers.js",
        )
        self.assertNotIn(
            "10th-place cutoff fee is",
            tt_engine_content,
            "Hardcoded 10th-place cutoff label found in top_transfers.js",
        )
        self.assertNotIn(
            "activeGameData.transfers.length > 10",
            tt_engine_content,
            "Hardcoded > 10 trim check found in top_transfers.js",
        )
        self.assertIn(
            "FootyTop10.init(",
            tt_engine_content,
            "Missing FootyTop10.init call in top_transfers.js",
        )
        self.assertIn(
            "${cutoffRankLabel}-place cutoff fee is ${formattedCutoff}",
            tt_engine_content,
            "Missing dynamic cutoff rank label in top_transfers.js",
        )

        paths = [os.path.join(REPO_ROOT, "templates", "top_transfers_template.html")]
        paths.extend(glob.glob(os.path.join(REPO_ROOT, "games", "top_transfers*.html")))
        paths.extend(glob.glob(os.path.join(REPO_ROOT, "es", "games", "top_transfers*.html")))
        self.assertGreater(len(paths), 1, "Expected compiled top_transfers EN/ES pages")

        for fpath in paths:
            with open(fpath, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertNotIn(
                "parsed.length === 10", content, f"Hardcoded parsed.length === 10 found in {fpath}"
            )
            self.assertNotIn(
                "10th-place cutoff fee is",
                content,
                f"Hardcoded 10th-place cutoff label found in {fpath}",
            )
            self.assertNotIn(
                "activeGameData.transfers.length > 10",
                content,
                f"Hardcoded > 10 trim check found in {fpath}",
            )
            self.assertIn(
                "footy-top10-engine.min.js",
                content,
                f"Missing footy-top10-engine.min.js include in {fpath}",
            )
            self.assertIn(
                "engines/top_transfers.min.js?v=",
                content,
                f"Missing versioned engines/top_transfers.min.js include in {fpath}",
            )

    def test_resolve_catalog_player_id_indexes_aliases(self):
        """Verify _resolve_catalog_player_id resolves player_id from Aliases in all_players.json."""
        from scripts import verify_daily_puzzles as vdp

        vdp._REVIEW_PLAYER_ID_MAP = None
        # Ronaldo has Name='Ronaldo', Aliases=['Ronaldo Nazário'], player_id=3140
        self.assertEqual(vdp._resolve_catalog_player_id("Ronaldo Nazário"), 3140)
        self.assertEqual(vdp._resolve_catalog_player_id("Ronaldo Nazario"), 3140)
        # Luis Figo has Name='Luis Figo', Aliases=['Luís Figo'], player_id=3446
        self.assertEqual(vdp._resolve_catalog_player_id("Luís Figo"), 3446)

    def test_apply_approved_override_populates_player_id_for_top_scorers_and_this_and_that(self):
        """Verify apply_approved_override_to_csv falls back to catalog player_id for top_scorers and populates player_id in this_and_that answer_details."""
        import csv
        import json
        import tempfile
        from unittest import mock

        from scripts import verify_daily_puzzles as vdp

        vdp._REVIEW_PLAYER_ID_MAP = None
        with tempfile.TemporaryDirectory() as tmpdir:
            # 1. top_scorers CSV with empty override player_id -> catalog fallback resolves alias
            scorers_csv = os.path.join(tmpdir, "daily_scorers_games.csv")
            with open(scorers_csv, "w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(
                    f,
                    fieldnames=[
                        "game_day",
                        "selected_target",
                        "player_name",
                        "club_name",
                        "goals",
                        "appearances",
                        "nationality",
                        "player_id",
                    ],
                )
                writer.writeheader()
                writer.writerow(
                    {
                        "game_day": "1",
                        "selected_target": "La Liga",
                        "player_name": "Luis Figo",
                        "club_name": "Real Madrid",
                        "goals": "10",
                        "appearances": "30",
                        "nationality": "Portugal",
                        "player_id": "3446",
                    }
                )

            # 2. this_and_that CSV -> answer_details and valid_player_ids include resolved player_id
            tat_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")
            with open(tat_csv, "w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(
                    f,
                    fieldnames=[
                        "game_day",
                        "statement_a",
                        "statement_b",
                        "statement_a_es",
                        "statement_b_es",
                        "answer_names",
                        "valid_player_ids",
                        "total_answers",
                        "answer_details",
                    ],
                )
                writer.writeheader()
                writer.writerow(
                    {
                        "game_day": "1",
                        "statement_a": "Played for Barcelona",
                        "statement_b": "Played for Real Madrid",
                        "statement_a_es": "Jugó en el Barcelona",
                        "statement_b_es": "Jugó en el Real Madrid",
                        "answer_names": json.dumps(["Luis Figo"]),
                        "valid_player_ids": json.dumps([3446]),
                        "total_answers": "1",
                        "answer_details": json.dumps(
                            [
                                {
                                    "name": "Luis Figo",
                                    "player_id": 3446,
                                    "nationality": "Portugal",
                                    "position": "Attack",
                                }
                            ]
                        ),
                    }
                )

            orig_scorers_resolver = vdp.GAME_CSV_SCHEMAS["top_scorers"]["csv_resolver"]
            orig_tat_resolver = vdp.GAME_CSV_SCHEMAS["this_and_that"]["csv_resolver"]
            try:
                vdp.GAME_CSV_SCHEMAS["top_scorers"]["csv_resolver"] = lambda _pnum: scorers_csv
                vdp.GAME_CSV_SCHEMAS["this_and_that"]["csv_resolver"] = lambda _pnum: tat_csv

                with mock.patch.object(
                    vdp.PuzzleVerifier, "run_deterministic_audit", return_value=(None, None, None)
                ):
                    ok_ts, msg_ts = vdp.apply_approved_override_to_csv(
                        {
                            "gameId": "top_scorers",
                            "puzzleId": "1",
                            "puzzleNum": 1,
                            "player_name": "Ronaldo Nazário",
                            "goals": 25,
                            "club": "Real Madrid",
                            "nationality": "Brazil",
                            "player_id": "",
                        },
                        recompile=False,
                    )
                    self.assertTrue(ok_ts, msg_ts)

                    with open(scorers_csv, "r", encoding="utf-8") as f:
                        ts_rows = list(csv.DictReader(f))
                    self.assertEqual(ts_rows[0]["player_name"], "Ronaldo Nazário")
                    self.assertEqual(ts_rows[0]["player_id"], "3140")

                    ok_tat, msg_tat = vdp.apply_approved_override_to_csv(
                        {
                            "gameId": "this_and_that",
                            "puzzleId": "1",
                            "puzzleNum": 1,
                            "player_name": "Ronaldo Nazário",
                            "nationality": "Brazil",
                            "player_id": "",
                        },
                        recompile=False,
                    )
                    self.assertTrue(ok_tat, msg_tat)

                    with open(tat_csv, "r", encoding="utf-8") as f:
                        tat_rows = list(csv.DictReader(f))
                    details = json.loads(tat_rows[0]["answer_details"])
                    valid_ids = json.loads(tat_rows[0]["valid_player_ids"])
                    self.assertEqual(valid_ids, [3446, 3140])
                    added_detail = [d for d in details if d.get("name") == "Ronaldo Nazário"][0]
                    self.assertEqual(added_detail.get("player_id"), 3140)
            finally:
                vdp.GAME_CSV_SCHEMAS["top_scorers"]["csv_resolver"] = orig_scorers_resolver
                vdp.GAME_CSV_SCHEMAS["this_and_that"]["csv_resolver"] = orig_tat_resolver

    def test_sync_overrides_only_deferred_manifest_and_post_merge_marking(self):
        """Verify sync_approved_overrides supports mark_applied=False + manifest output, and mark_overrides_applied_from_manifest stamps Applied Date later."""
        import json
        import tempfile
        from unittest import mock

        from scripts import verify_daily_puzzles as vdp

        class _FakeResp:
            def __init__(self, payload):
                self._raw = json.dumps(payload).encode("utf-8")

            def read(self):
                return self._raw

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        approved_payload = {
            "status": "success",
            "approved": [
                {
                    "rowIndex": 7,
                    "gameId": "this_and_that",
                    "puzzleId": "1",
                    "puzzleNum": 1,
                    "player_name": "Ronaldo Nazário",
                    "appliedDate": "",
                }
            ],
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            manifest_path = os.path.join(tmpdir, "applied.json")
            with (
                mock.patch.object(vdp, "get_admin_api_token", return_value="test-token"),
                mock.patch.object(
                    vdp.urllib.request, "urlopen", return_value=_FakeResp(approved_payload)
                ),
                mock.patch.object(
                    vdp,
                    "apply_approved_override_to_csv",
                    return_value=(True, "Applied override"),
                ),
                mock.patch.object(vdp, "mark_override_applied", return_value=True) as mock_mark,
            ):
                applied_count = vdp.sync_approved_overrides(
                    recompile=False, mark_applied=False, manifest_path=manifest_path
                )
                self.assertEqual(applied_count, 1)
                mock_mark.assert_not_called()

                with open(manifest_path, "r", encoding="utf-8") as mf:
                    manifest = json.load(mf)
                self.assertEqual(len(manifest), 1)
                self.assertEqual(manifest[0]["rowIndex"], 7)
                self.assertEqual(manifest[0]["gameId"], "this_and_that")

                marked, failed = vdp.mark_overrides_applied_from_manifest(manifest_path)
                self.assertEqual((marked, failed), (1, 0))
                mock_mark.assert_called_once_with(
                    7,
                    "this_and_that",
                    "1",
                    puzzle_num=1,
                    player_name="Ronaldo Nazário",
                )

    def test_sync_approved_overrides_workflow_structure(self):
        """Verify scheduled override sync workflow runs --sync-overrides-only, validates with verify_ci.py, and only stamps Applied Date after PR merge."""
        wf_path = os.path.join(REPO_ROOT, ".github", "workflows", "sync_approved_overrides.yml")
        self.assertTrue(os.path.exists(wf_path), "sync_approved_overrides.yml must exist")
        with open(wf_path, "r", encoding="utf-8") as f:
            content = f.read()

        self.assertIn("schedule:", content)
        self.assertIn("--sync-overrides-only", content)
        self.assertIn("--defer-mark-applied", content)
        self.assertIn("scripts/verify_ci.py", content)
        self.assertIn("gh pr create", content)
        self.assertIn("github.event.pull_request.merged == true", content)
        self.assertIn("--mark-applied-from-manifest", content)

        # Ensure deploy.yml and verify_ci.py stay read-only (--no-fix)
        with open(os.path.join(REPO_ROOT, "scripts", "verify_ci.py"), "r", encoding="utf-8") as f:
            self.assertIn('"--no-fix"', f.read())


class TestVarOverrideCsvApplierSync(unittest.TestCase):
    """Regression tests for ID-aware CSV override auto-apply and deterministic re-validation."""

    def _run_in_isolated_csv_workspace(self, csv_filename, fn):
        import fetch_daily

        orig_cwd = os.getcwd()
        with tempfile.TemporaryDirectory(prefix="test_var_csv_sync_") as tmpdir:
            for entry in os.listdir(REPO_ROOT):
                src = os.path.join(REPO_ROOT, entry)
                dst = os.path.join(tmpdir, entry)
                if entry == csv_filename:
                    shutil.copy2(src, dst)
                else:
                    os.symlink(src, dst)
            try:
                os.chdir(tmpdir)
                fetch_daily.clear_csv_loader_cache()
                return fn(os.path.join(tmpdir, csv_filename))
            finally:
                fetch_daily.clear_csv_loader_cache()
                os.chdir(orig_cwd)

    def test_top_transfers_club_mode_override_populates_player_id_and_rolls_back_unknown(self):
        from scripts.verify_daily_puzzles import apply_approved_override_to_csv

        # 1) Explicit player_id
        def _case_explicit(csv_path):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleId": "1",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "from_club": "Real Madrid",
                    "fee_amount": 50000000,
                    "year": "2022",
                },
                recompile=False,
            )
            self.assertTrue(ok, f"Expected explicit top_transfers override to pass: {msg}")
            with open(csv_path, "r", encoding="utf-8") as f:
                day1 = [r for r in csv.DictReader(f) if r.get("game_day") == "1"]
            matched = [r for r in day1 if r.get("player_name") == "Casemiro"]
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0].get("player_id"), "16306")

        self._run_in_isolated_csv_workspace("daily_transfer_games.csv", _case_explicit)

        # 2) Omitted player_id -> catalog fallback resolves 16306
        def _case_fallback(csv_path):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleId": "1",
                    "player_name": "Casemiro",
                    "from_club": "Real Madrid",
                    "fee_amount": 50000000,
                    "year": "2022",
                },
                recompile=False,
            )
            self.assertTrue(ok, f"Expected fallback top_transfers override to pass: {msg}")
            with open(csv_path, "r", encoding="utf-8") as f:
                day1 = [r for r in csv.DictReader(f) if r.get("game_day") == "1"]
            matched = [r for r in day1 if r.get("player_name") == "Casemiro"]
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0].get("player_id"), "16306")

        self._run_in_isolated_csv_workspace("daily_transfer_games.csv", _case_fallback)

        # 3) Non-catalog player without player_id -> fails deterministic audit & rolls back
        def _case_unknown_rollback(csv_path):
            with open(csv_path, "rb") as f:
                before_bytes = f.read()
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleId": "1",
                    "player_name": "Nonexistent Ghost Player 99999",
                    "from_club": "Real Madrid",
                    "fee_amount": 50000000,
                    "year": "2022",
                },
                recompile=False,
            )
            self.assertFalse(ok, "Non-catalog player override must fail deterministic audit")
            self.assertIn("rolled back", msg.lower())
            with open(csv_path, "rb") as f:
                self.assertEqual(f.read(), before_bytes, "CSV must be rolled back byte-for-byte")

        self._run_in_isolated_csv_workspace("daily_transfer_games.csv", _case_unknown_rollback)

    def test_top_transfers_nationality_mode_override_fallback_populates_player_id(self):
        from scripts.verify_daily_puzzles import apply_approved_override_to_csv

        def _case_nat_fallback(csv_path):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleId": "2",
                    "player_name": "Paolo Maldini",
                    "from_club": "Real Madrid",
                    "to_club": "Arsenal",
                    "fee_amount": 150000000,
                    "year": "2022",
                },
                recompile=False,
            )
            self.assertTrue(ok, f"Expected nationality top_transfers override to pass: {msg}")
            with open(csv_path, "r", encoding="utf-8") as f:
                day2 = [r for r in csv.DictReader(f) if r.get("game_day") == "2"]
            matched = [r for r in day2 if r.get("player_name") == "Paolo Maldini"]
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0].get("player_id"), "5803")

        self._run_in_isolated_csv_workspace(
            "daily_nationality_transfer_games.csv", _case_nat_fallback
        )

    def test_top_scorers_override_populates_player_id_and_rolls_back_unknown(self):
        from scripts.verify_daily_puzzles import apply_approved_override_to_csv

        # 1) Explicit player_id
        def _case_explicit(csv_path):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleId": "1",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "club": "Real Madrid",
                    "goals": 40,
                    "appearances": "35",
                    "nationality": "Brazil",
                },
                recompile=False,
            )
            self.assertTrue(ok, f"Expected explicit top_scorers override to pass: {msg}")
            with open(csv_path, "r", encoding="utf-8") as f:
                day1 = [r for r in csv.DictReader(f) if r.get("game_day") == "1"]
            matched = [r for r in day1 if r.get("player_name") == "Casemiro"]
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0].get("player_id"), "16306")

        self._run_in_isolated_csv_workspace("daily_scorers_games.csv", _case_explicit)

        # 2) Omitted player_id -> catalog fallback resolves 16306
        def _case_fallback(csv_path):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleId": "1",
                    "player_name": "Casemiro",
                    "club": "Real Madrid",
                    "goals": 40,
                    "appearances": "35",
                    "nationality": "Brazil",
                },
                recompile=False,
            )
            self.assertTrue(ok, f"Expected fallback top_scorers override to pass: {msg}")
            with open(csv_path, "r", encoding="utf-8") as f:
                day1 = [r for r in csv.DictReader(f) if r.get("game_day") == "1"]
            matched = [r for r in day1 if r.get("player_name") == "Casemiro"]
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0].get("player_id"), "16306")

        self._run_in_isolated_csv_workspace("daily_scorers_games.csv", _case_fallback)

        # 3) Non-catalog player without player_id -> rolls back
        def _case_unknown_rollback(csv_path):
            with open(csv_path, "rb") as f:
                before_bytes = f.read()
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleId": "1",
                    "player_name": "Nonexistent Ghost Player 99999",
                    "club": "Real Madrid",
                    "goals": 40,
                    "appearances": "35",
                    "nationality": "Brazil",
                },
                recompile=False,
            )
            self.assertFalse(ok, "Non-catalog player override must fail deterministic audit")
            self.assertIn("rolled back", msg.lower())
            with open(csv_path, "rb") as f:
                self.assertEqual(f.read(), before_bytes, "CSV must be rolled back byte-for-byte")

        self._run_in_isolated_csv_workspace("daily_scorers_games.csv", _case_unknown_rollback)

    def test_anyone_but_override_syncs_answer_player_ids_and_rolls_back_unknown(self):
        from scripts.verify_daily_puzzles import apply_approved_override_to_csv

        # 1) Explicit player_id
        def _case_explicit(csv_path):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "anyone_but",
                    "puzzleId": "1",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "table_number": 1,
                },
                recompile=False,
            )
            self.assertTrue(ok, f"Expected explicit anyone_but override to pass: {msg}")
            with open(csv_path, "r", encoding="utf-8") as f:
                rows = [
                    r
                    for r in csv.DictReader(f)
                    if r.get("game_day") == "1" and r.get("table_number") == "1"
                ]
            self.assertEqual(len(rows), 1)
            answers = json.loads(rows[0]["answers"])
            answer_ids = json.loads(rows[0]["answer_player_ids"])
            self.assertEqual(len(answers), len(answer_ids))
            idx = answers.index("Casemiro")
            self.assertEqual(str(answer_ids[idx]), "16306")

        self._run_in_isolated_csv_workspace("daily_anyone_but_games.csv", _case_explicit)

        # 2) Omitted player_id -> catalog fallback resolves 16306
        def _case_fallback(csv_path):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "anyone_but",
                    "puzzleId": "1",
                    "player_name": "Casemiro",
                    "table_number": 1,
                },
                recompile=False,
            )
            self.assertTrue(ok, f"Expected fallback anyone_but override to pass: {msg}")
            with open(csv_path, "r", encoding="utf-8") as f:
                rows = [
                    r
                    for r in csv.DictReader(f)
                    if r.get("game_day") == "1" and r.get("table_number") == "1"
                ]
            self.assertEqual(len(rows), 1)
            answers = json.loads(rows[0]["answers"])
            answer_ids = json.loads(rows[0]["answer_player_ids"])
            self.assertEqual(len(answers), len(answer_ids))
            idx = answers.index("Casemiro")
            self.assertEqual(str(answer_ids[idx]), "16306")

        self._run_in_isolated_csv_workspace("daily_anyone_but_games.csv", _case_fallback)

        # 3) Non-catalog player without player_id -> rolls back
        def _case_unknown_rollback(csv_path):
            with open(csv_path, "rb") as f:
                before_bytes = f.read()
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "anyone_but",
                    "puzzleId": "1",
                    "player_name": "Nonexistent Ghost Player 99999",
                    "table_number": 1,
                },
                recompile=False,
            )
            self.assertFalse(ok, "Non-catalog player override must fail deterministic audit")
            self.assertIn("rolled back", msg.lower())
            with open(csv_path, "rb") as f:
                self.assertEqual(f.read(), before_bytes, "CSV must be rolled back byte-for-byte")

        self._run_in_isolated_csv_workspace("daily_anyone_but_games.csv", _case_unknown_rollback)


if __name__ == "__main__":
    unittest.main()

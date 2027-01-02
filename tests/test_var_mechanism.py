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


class _SharedReadOnlyCatalogMixin:
    """Class-scoped read-only catalog cache warming shared per worker process.

    Warms stat-keyed read-only catalog views once per class/worker while keeping
    every CSV override test isolated inside its own temporary workspace.
    """

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        from scripts.player_catalog_cache import (
            load_json_cached,
            load_raw_all_players,
        )

        clubs_path = os.path.join(REPO_ROOT, "all_clubs.json")
        players_path = os.path.join(REPO_ROOT, "all_players.json")
        if os.path.exists(clubs_path):
            load_json_cached(clubs_path)
        if os.path.exists(players_path):
            load_raw_all_players(players_path)


class TestVarMechanism(_SharedReadOnlyCatalogMixin, unittest.TestCase):
    def test_no_hardcoded_club_fallbacks_in_top_transfers_template(self):
        """Ensure templates/top_transfers_template.html has no hardcoded Schalke or Huntelaar fallbacks."""
        template_path = os.path.join(REPO_ROOT, "templates", "top_transfers_template.html")
        with open(template_path, encoding="utf-8") as f:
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
            with open(fpath, encoding="utf-8") as f:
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
        with open(gas_path, encoding="utf-8") as f:
            content = f.read()

        # Check API Key: Gemini only, zero Groq references
        self.assertIn("GEMINI_API_KEY", content, "Missing GEMINI_API_KEY in google-apps-script.js")
        self.assertNotIn(
            "GROQ_API_KEY", content, "GROQ_API_KEY must be removed from google-apps-script.js"
        )
        self.assertNotIn(
            "api.groq.com", content, "Groq API calls must be removed from google-apps-script.js"
        )

        # Check active free-tier Gemini 3.x/4.x models in priority order (grounded -> ungrounded fallback)
        expected_models = [
            "gemini-3.5-flash-lite",
            "gemini-3.1-flash-lite",
            "gemini-3-flash-preview",
            "gemini-3.8-flash",
            "gemini-3.6-flash",
            "gemini-helium",
            "gemini-4-hydrogen",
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
        self.assertIn(
            "isUngroundedRuling",
            content,
            "Missing ungrounded ruling cache guard in google-apps-script.js",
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
        with open(template_path, encoding="utf-8") as f:
            content = f.read()
        self.assertNotIn("you MUST set accepted=true", content)
        self.assertNotIn("approve the appeal and return", content)

    def test_google_apps_script_var_full_logging(self):
        """Verify google-apps-script.js includes dynamic header management and comprehensive logging columns."""
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, encoding="utf-8") as f:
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
        with open(script_path, encoding="utf-8") as f:
            content = f.read()
        with open(utils_path, encoding="utf-8") as f:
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
        with open(gas_path, encoding="utf-8") as f:
            content = f.read()

        self.assertIn("RECORD SIGNINGS / INCOMING ARRIVALS", content)
        self.assertIn("Outgoing sales/departures FROM the club", content)
        self.assertIn("STRICTLY INVALID and MUST be rejected with accepted=false", content)
        self.assertNotIn("transfer TO or FROM that club", content)

    def test_top_transfers_template_directional_var_context(self):
        """Verify src/engines/top_transfers.js builds directional VAR context and sets buying club in Club Mode."""
        engine_path = os.path.join(REPO_ROOT, "src", "engines", "top_transfers.js")
        with open(engine_path, encoding="utf-8") as f:
            content = f.read()

        self.assertIn("Top record signings / incoming transfers TO", content)
        self.assertIn("Outgoing departures/sales FROM", content)

    def test_google_apps_script_fee_and_goals_cutoff_enforcement(self):
        """Verify google-apps-script.js has deterministic cutoff parsing and threshold rejection."""
        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, encoding="utf-8") as f:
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
        with open(transfers_path, encoding="utf-8") as f:
            t_content = f.read()
        self.assertIn("!(feeNum > 0) || feeNum < minCutoff", t_content)
        self.assertNotIn("feeNum = minCutoff", t_content)

        scorers_path = os.path.join(REPO_ROOT, "src", "engines", "top_scorers.js")
        with open(scorers_path, encoding="utf-8") as f:
            s_content = f.read()
        self.assertIn("!(goalsNum > 0) || goalsNum < minGoals", s_content)
        self.assertNotIn("goalsNum = minGoals", s_content)

    def test_top_transfers_dynamic_var_length_and_cutoff_label(self):
        """Verify top_transfers engine, template, compiled EN/ES pages, and shared engine use dynamic puzzle length for VAR state, trimming, and cutoff label."""
        engine_path = os.path.join(REPO_ROOT, "games", "footy-top10-engine.js")
        with open(engine_path, encoding="utf-8") as f:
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
        with open(tt_engine_path, encoding="utf-8") as f:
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
            with open(fpath, encoding="utf-8") as f:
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
                        "answer_names": json.dumps(
                            ["Luis Figo", "Michael Laudrup", "Luis Enrique", "Javier Saviola"]
                        ),
                        "valid_player_ids": json.dumps([3446, 8023, 7601, 7611]),
                        "total_answers": "4",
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

                    with open(scorers_csv, encoding="utf-8") as f:
                        ts_rows = list(csv.DictReader(f))
                    self.assertEqual(ts_rows[0]["player_name"], "Ronaldo")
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

                    with open(tat_csv, encoding="utf-8") as f:
                        tat_rows = list(csv.DictReader(f))
                    details = json.loads(tat_rows[0]["answer_details"])
                    valid_ids = json.loads(tat_rows[0]["valid_player_ids"])
                    self.assertEqual(valid_ids, [3446, 8023, 7601, 7611, 3140])
                    added_detail = [d for d in details if d.get("name") == "Ronaldo"][0]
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

                with open(manifest_path, encoding="utf-8") as mf:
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
        with open(wf_path, encoding="utf-8") as f:
            content = f.read()

        self.assertIn("schedule:", content)
        self.assertIn("--sync-overrides-only", content)
        self.assertIn("--defer-mark-applied", content)
        self.assertIn("scripts/verify_ci.py", content)
        self.assertIn("uses: ./.github/actions/sync-automation-pr", content)
        self.assertIn("branch: chore/sync-approved-overrides", content)
        self.assertIn("github.event.pull_request.merged == true", content)
        self.assertIn("--mark-applied-from-manifest", content)
        self.assertIn("--require-non-empty-manifest", content)
        self.assertIn("data/approved_override_ledger.json", content)
        self.assertIn("scripts/sync_override_manifests.py prepare-pr-body", content)
        self.assertIn("scripts/sync_override_manifests.py extract-merge-manifests", content)
        self.assertNotIn("<<'PY'", content)
        self.assertIn("fetch-depth: 2", content)

        sync_script_path = os.path.join(REPO_ROOT, "scripts", "sync_override_manifests.py")
        with open(sync_script_path, encoding="utf-8") as f:
            sync_script_content = f.read()
        self.assertIn("extract_applied_manifest_from_merge", sync_script_content)

        action_path = os.path.join(
            REPO_ROOT, ".github", "actions", "sync-automation-pr", "action.yml"
        )
        self.assertTrue(os.path.exists(action_path), "sync-automation-pr action.yml must exist")
        with open(action_path, encoding="utf-8") as f:
            action_content = f.read()
        self.assertIn("gh pr create", action_content)
        self.assertIn("git fetch", action_content)

        # Ensure deploy.yml and verify_ci.py stay read-only (--no-fix)
        with open(os.path.join(REPO_ROOT, "scripts", "verify_ci.py"), encoding="utf-8") as f:
            self.assertIn('"--no-fix"', f.read())

    def test_sync_override_manifests_prepare_and_extract(self):
        import io
        import pathlib
        from unittest import mock

        from scripts import sync_override_manifests as som

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = pathlib.Path(tmpdir)
            missing_ov = tmp / "missing_ov.json"
            missing_rev = tmp / "missing_rev.json"
            empty_ov = tmp / "empty_ov.json"
            empty_ov.write_text("  ", encoding="utf-8")
            invalid_ov = tmp / "invalid_ov.json"
            invalid_ov.write_text("{bad json", encoding="utf-8")
            pr_body_path = tmp / "pr_body.md"

            # Missing/empty manifests render fallback update section + empty JSON markers
            rc_empty = som.main(
                [
                    "prepare-pr-body",
                    "--override-manifest",
                    str(missing_ov),
                    "--review-manifest",
                    str(empty_ov),
                    "--output",
                    str(pr_body_path),
                ]
            )
            self.assertEqual(rc_empty, 0)
            empty_body = pr_body_path.read_text(encoding="utf-8")
            self.assertIn("### Applied Updates", empty_body)
            self.assertIn("OVERRIDE_SYNC_MANIFEST_START", empty_body)
            self.assertIn("REVIEW_SYNC_MANIFEST_START", empty_body)

            # Invalid JSON manifest fails closed with exit code 1
            stderr_buf = io.StringIO()
            with mock.patch("sys.stderr", stderr_buf):
                rc_invalid = som.main(
                    [
                        "prepare-pr-body",
                        "--override-manifest",
                        str(invalid_ov),
                        "--review-manifest",
                        str(missing_rev),
                        "--output",
                        str(pr_body_path),
                    ]
                )
            self.assertEqual(rc_invalid, 1)
            self.assertIn("Invalid JSON", stderr_buf.getvalue())

            # Populated override + review manifests render both sections and round-trip via extract
            overrides = [
                {
                    "gameId": "this_and_that",
                    "puzzleId": "42",
                    "rowIndex": 7,
                    "player_name": "Pedri",
                }
            ]
            reviews = [
                {
                    "gameId": "top_scorers",
                    "puzzleId": "league:premier-league:arsenal-2025-26",
                    "field": "answers",
                    "rowIndex": 9,
                    "correct": "Thierry Henry",
                },
                {
                    "gameId": "anyone_but",
                    "puzzleNum": 11,
                    "field": "answers",
                    "rowIndex": 10,
                    "correct": "Xavi",
                },
            ]
            valid_ov = tmp / "valid_ov.json"
            valid_rev = tmp / "valid_rev.json"
            valid_ov.write_text(json.dumps(overrides), encoding="utf-8")
            valid_rev.write_text(json.dumps(reviews), encoding="utf-8")

            rc_ok = som.main(
                [
                    "prepare-pr-body",
                    "--override-manifest",
                    str(valid_ov),
                    "--review-manifest",
                    str(valid_rev),
                    "--output",
                    str(pr_body_path),
                ]
            )
            self.assertEqual(rc_ok, 0)
            pr_body = pr_body_path.read_text(encoding="utf-8")
            self.assertIn("### Applied Overrides", pr_body)
            self.assertIn("**Pedri**", pr_body)
            self.assertIn("### Applied Reviews", pr_body)
            self.assertIn("`#league:premier-league:arsenal-2025-26`", pr_body)
            self.assertIn("`#11`", pr_body)

            # extract-merge-manifests writes both output files from PR body + ledger
            extracted_ov = tmp / "extracted_ov.json"
            extracted_rev = tmp / "extracted_rev.json"
            ledger_path = tmp / "ledger.json"
            ledger_path.write_text("[]", encoding="utf-8")
            fake_git = mock.Mock(returncode=1, stdout="")
            with (
                mock.patch.object(som.subprocess, "run", return_value=fake_git),
                mock.patch.dict(os.environ, {"PR_BODY": pr_body}, clear=False),
            ):
                rc_ext = som.main(
                    [
                        "extract-merge-manifests",
                        "--override-output",
                        str(extracted_ov),
                        "--review-output",
                        str(extracted_rev),
                        "--ledger-path",
                        str(ledger_path),
                    ]
                )
            self.assertEqual(rc_ext, 0)
            self.assertEqual(json.loads(extracted_ov.read_text(encoding="utf-8")), overrides)
            self.assertEqual(
                json.loads(extracted_rev.read_text(encoding="utf-8")),
                [
                    {
                        "rowIndex": 9,
                        "gameId": "top_scorers",
                        "puzzleId": "league:premier-league:arsenal-2025-26",
                        "puzzleNum": None,
                        "field": "answers",
                        "correct": "Thierry Henry",
                    },
                    {
                        "rowIndex": 10,
                        "gameId": "anyone_but",
                        "puzzleId": "11",
                        "puzzleNum": 11,
                        "field": "answers",
                        "correct": "Xavi",
                    },
                ],
            )

            # Empty PR body + empty ledger fails closed with exit code 1
            stderr_empty = io.StringIO()
            with (
                mock.patch.object(som.subprocess, "run", return_value=fake_git),
                mock.patch.dict(os.environ, {"PR_BODY": ""}, clear=False),
                mock.patch("sys.stderr", stderr_empty),
            ):
                rc_none = som.main(
                    [
                        "extract-merge-manifests",
                        "--override-output",
                        str(extracted_ov),
                        "--review-output",
                        str(extracted_rev),
                        "--ledger-path",
                        str(ledger_path),
                    ]
                )
            self.assertEqual(rc_none, 1)
            self.assertIn("No applied override or review manifest entries", stderr_empty.getvalue())

            # Corrupt JSON inside PR body fails closed with exit code 1
            corrupt_body = "<!-- OVERRIDE_SYNC_MANIFEST_START\n{bad\nOVERRIDE_SYNC_MANIFEST_END -->"
            stderr_bad = io.StringIO()
            with (
                mock.patch.object(som.subprocess, "run", return_value=fake_git),
                mock.patch.dict(os.environ, {"PR_BODY": corrupt_body}, clear=False),
                mock.patch("sys.stderr", stderr_bad),
            ):
                rc_bad = som.main(
                    [
                        "extract-merge-manifests",
                        "--override-output",
                        str(extracted_ov),
                        "--review-output",
                        str(extracted_rev),
                        "--ledger-path",
                        str(ledger_path),
                    ]
                )
            self.assertEqual(rc_bad, 1)
            self.assertIn("Invalid JSON", stderr_bad.getvalue())

    def test_player_chain_var_ignores_target_player_and_parses_step_clubs(self):
        """Regression test (VAR Reviews row 445): player_chain VAR criteria ignore Target Player and parse Step 1 clubs."""
        import re
        import subprocess

        gas_path = os.path.join(REPO_ROOT, "google-apps-script.js")
        with open(gas_path, encoding="utf-8") as f:
            gas_content = f.read()

        engine_path = os.path.join(REPO_ROOT, "src", "engines", "player_chain.js")
        with open(engine_path, encoding="utf-8") as f:
            engine_content = f.read()

        # 1. Verify player_chain.js keeps theme format and adds step-only framing before trailing Constraint
        self.assertIn(
            "theme: `Target Player: ${activeGameData.target_player}`",
            engine_content,
            "player_chain.js must keep Target Player theme format for logs and cache keys",
        )
        ctx_match = re.search(r"context:\s*`([^`]+)`", engine_content)
        self.assertIsNotNone(ctx_match, "Could not locate player_chain VAR context template")
        ctx_template = ctx_match.group(1)
        self.assertTrue(
            ctx_template.startswith("Player Chain Step ${currStep.step_number}."),
            f"player_chain context must preserve leading step prefix: {ctx_template}",
        )
        self.assertTrue(
            ctx_template.endswith("Constraint: Must have played for ${activeClubsStr}."),
            f"player_chain context must end with Constraint club list: {ctx_template}",
        )
        self.assertIn(
            "ignore Target Player",
            ctx_template,
            "player_chain context must include step-only note instructing referee to ignore Target Player",
        )

        # Render the exact Step 1 appeal context for Titus Bramble / Newcastle United / Target Player: Michael Owen
        step1_context = ctx_template.replace("${currStep.step_number}", "1").replace(
            "${activeClubsStr}", "Newcastle United"
        )
        step2_context = ctx_template.replace("${currStep.step_number}", "2").replace(
            "${activeClubsStr}", "Arsenal & France"
        )

        # 2. Verify GAS getVarGameCriteria_, buildVarPrompt, parsePlayerChainClubsFromContext_, and step regex via Node
        node_script = r"""
const fs = require('fs');
const vm = require('vm');
const gasCode = fs.readFileSync(process.argv[1], 'utf8');
const step1Context = process.argv[2];
const step2Context = process.argv[3];
const sandbox = { console, Math, Date, JSON, RegExp, Object, Array, String, Number, Boolean, parseInt, parseFloat, isNaN };
vm.runInNewContext(gasCode, sandbox, { filename: 'google-apps-script.js' });
const theme = 'Target Player: Michael Owen';
const guess = 'Titus Bramble';
const criteria = sandbox.getVarGameCriteria_('player_chain', theme, guess);
const prompt = sandbox.buildVarPrompt('player_chain', theme, guess, step1Context, { clubs: ['Newcastle United'] });
const step1Clubs = Array.from(sandbox.parsePlayerChainClubsFromContext_(step1Context));
const step2Clubs = Array.from(sandbox.parsePlayerChainClubsFromContext_(step2Context));
const stepMatch = String(step1Context || '').match(/step\s*(\d+)/i);
console.log(JSON.stringify({
  criteria,
  prompt,
  step1Clubs,
  step2Clubs,
  stepNumber: stepMatch ? parseInt(stepMatch[1], 10) : 0,
}));
"""
        proc = subprocess.run(
            ["node", "-e", node_script, gas_path, step1_context, step2_context],
            capture_output=True,
            text=True,
            check=True,
        )
        result = json.loads(proc.stdout)

        criteria = result["criteria"]
        self.assertIn("only the puzzle label", criteria.lower())
        self.assertIn("teammate", criteria.lower())
        self.assertIn(
            "only the clubs and/or national teams listed in the step constraint", criteria.lower()
        )
        self.assertIn("Titus Bramble", criteria)

        # Verify buildVarPrompt injects both theme and the clarified criteria for the Step 1 appeal
        self.assertIn("Target Player: Michael Owen", result["prompt"])
        self.assertIn("Titus Bramble", result["prompt"])
        self.assertIn("only the puzzle label", result["prompt"].lower())

        # Verify fallback regex parsers still extract Newcastle United and Step 1 cleanly
        self.assertEqual(result["step1Clubs"], ["Newcastle United"])
        self.assertEqual(result["step2Clubs"], ["Arsenal", "France"])
        self.assertEqual(result["stepNumber"], 1)

        # Also verify source-level check in google-apps-script.js
        self.assertIn("IGNORE 'Target Player' in the theme", gas_content)


class TestVarOverrideCsvApplierSync(_SharedReadOnlyCatalogMixin, unittest.TestCase):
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
                fetch_daily.clear_csv_loader_cache(include_catalog=False)
                return fn(os.path.join(tmpdir, csv_filename))
            finally:
                fetch_daily.clear_csv_loader_cache(include_catalog=False)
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
            with open(csv_path, encoding="utf-8") as f:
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
            with open(csv_path, encoding="utf-8") as f:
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
            with open(csv_path, encoding="utf-8") as f:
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
            with open(csv_path, encoding="utf-8") as f:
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
            with open(csv_path, encoding="utf-8") as f:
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
            with open(csv_path, encoding="utf-8") as f:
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
            with open(csv_path, encoding="utf-8") as f:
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

    def test_passport_fc_override_syncs_valid_player_ids_and_pool_size_without_rollback(self):
        from scripts.verify_daily_puzzles import (
            _POOL_FIELD_TO_ID_COL,
            PuzzleVerifier,
            apply_approved_override_to_csv,
        )

        self.assertEqual(
            _POOL_FIELD_TO_ID_COL.get(("passport_fc", "valid_players")),
            "valid_player_ids",
        )

        def _case_passport_fc(csv_path):
            with open(csv_path, encoding="utf-8") as f:
                before_rows = [
                    r
                    for r in csv.DictReader(f)
                    if r.get("game_day") == "1" and r.get("step_number") == "1"
                ]
            self.assertEqual(len(before_rows), 1)
            before_count = len(json.loads(before_rows[0]["valid_players"]))

            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "passport_fc",
                    "puzzleId": "1",
                    "step_number": 1,
                    "player_name": "Kylian Mbappé",
                    "player_id": "342229",
                    "rowIndex": 12,
                },
                recompile=False,
            )
            self.assertTrue(ok, f"Expected passport_fc override to pass without rollback: {msg}")

            with open(csv_path, encoding="utf-8") as f:
                after_rows = [
                    r
                    for r in csv.DictReader(f)
                    if r.get("game_day") == "1" and r.get("step_number") == "1"
                ]
            self.assertEqual(len(after_rows), 1)
            valid_players = json.loads(after_rows[0]["valid_players"])
            valid_ids = json.loads(after_rows[0]["valid_player_ids"])
            self.assertEqual(len(valid_players), before_count + 1)
            self.assertEqual(len(valid_ids), len(valid_players))
            self.assertEqual(after_rows[0]["pool_size"], str(len(valid_players)))
            idx = valid_players.index("Kylian Mbappé")
            self.assertEqual(str(valid_ids[idx]), "342229")

            # Deterministic audit_passport_fc must pass with zero ERRORs
            verifier = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                override_ledger_path=os.path.join(
                    os.path.dirname(csv_path), "approved_override_ledger.json"
                ),
            )
            verifier.audit_passport_fc(1)
            errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertEqual(errors, [], f"audit_passport_fc must pass: {errors}")

        self._run_in_isolated_csv_workspace("daily_passport_fc_games.csv", _case_passport_fc)

    def test_this_and_that_rejects_tenth_answer_and_ledger_exempts_valid_override_only(self):
        from scripts.verify_daily_puzzles import (
            PuzzleVerifier,
            apply_approved_override_to_csv,
        )

        # 1) Reject over-cap answer at apply time (select a puzzle already at its category cap)
        def _case_reject_10th(csv_path):
            from build_this_and_that_datasets import max_answers_for_category

            capped_row = None
            with open(csv_path, encoding="utf-8", newline="") as f:
                for row in csv.DictReader(f):
                    cap = max_answers_for_category(row.get("category", ""))
                    answers = json.loads(row.get("answer_names") or "[]")
                    if len(answers) == cap and "Casemiro" not in answers:
                        capped_row = (row["game_day"], cap)
                        break
            self.assertIsNotNone(
                capped_row,
                "Expected at least one daily_this_and_that_games.csv puzzle at its category cap",
            )
            capped_puzzle_id, category_cap = capped_row

            with open(csv_path, "rb") as f:
                before_bytes = f.read()
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "this_and_that",
                    "puzzleId": str(capped_puzzle_id),
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "rowIndex": 21,
                },
                recompile=False,
            )
            self.assertFalse(ok, "Over-cap answer must be rejected at apply time")
            self.assertIn(f"[4, {category_cap}]", msg)
            with open(csv_path, "rb") as f:
                self.assertEqual(f.read(), before_bytes, "CSV must remain untouched on fast fail")

        self._run_in_isolated_csv_workspace("daily_this_and_that_games.csv", _case_reject_10th)

        # 2) Valid ledger-backed override on puzzle #1 (6 -> 7 answers) passes full check_pool_parity=True,
        #    while an unapproved CSV edit (without ledger entry) still fails audit_this_and_that.
        def _case_ledger_parity(csv_path):
            ledger_path = os.path.join(os.path.dirname(csv_path), "approved_override_ledger.json")
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "this_and_that",
                    "puzzleId": "1",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "rowIndex": 22,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok, f"Expected valid this_and_that override to pass: {msg}")
            self.assertTrue(os.path.exists(ledger_path))

            # Full parity audit WITH ledger passes
            verifier_with_ledger = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=True,
                override_ledger_path=ledger_path,
            )
            verifier_with_ledger.audit_this_and_that(1)
            errors_with = [i for i in verifier_with_ledger.issues if i["severity"] == "ERROR"]
            self.assertEqual(
                errors_with,
                [],
                f"Ledger-backed this_and_that override must pass full parity audit: {errors_with}",
            )

            # Full parity audit WITHOUT ledger (simulating unapproved CSV edit) MUST fail
            empty_ledger = os.path.join(os.path.dirname(csv_path), "empty_ledger.json")
            with open(empty_ledger, "w", encoding="utf-8") as ef:
                json.dump({"version": 1, "entries": []}, ef)
            verifier_no_ledger = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=True,
                override_ledger_path=empty_ledger,
            )
            verifier_no_ledger.audit_this_and_that(1)
            errors_without = [i for i in verifier_no_ledger.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                len(errors_without) > 0,
                "Unapproved this_and_that CSV edit without ledger entry must still fail audit",
            )

        self._run_in_isolated_csv_workspace("daily_this_and_that_games.csv", _case_ledger_parity)

    def test_anyone_but_nat_goals_ledger_exemption_scoped_and_blocks_unapproved(self):
        from scripts.verify_daily_puzzles import (
            PuzzleVerifier,
            apply_approved_override_to_csv,
        )

        # Puzzle #1 table 3 is "Portuguese with 100+ career goals" (nat_goals)
        def _case_ab_nat_goals(csv_path):
            ledger_path = os.path.join(os.path.dirname(csv_path), "approved_override_ledger.json")
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "anyone_but",
                    "puzzleId": "1",
                    "table_number": 3,
                    "player_name": "Nuno Mendes",
                    "player_id": "616341",
                    "rowIndex": 31,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(
                ok, f"Expected ledger-backed anyone_but nat_goals override to pass: {msg}"
            )

            # Full audit WITH ledger passes
            verifier_with_ledger = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=True,
                override_ledger_path=ledger_path,
            )
            verifier_with_ledger.audit_anyone_but(1)
            errors_with = [i for i in verifier_with_ledger.issues if i["severity"] == "ERROR"]
            self.assertEqual(
                errors_with,
                [],
                f"Ledger-backed anyone_but nat_goals override must pass audit: {errors_with}",
            )

            # Full audit WITHOUT ledger MUST fail
            empty_ledger = os.path.join(os.path.dirname(csv_path), "empty_ledger.json")
            with open(empty_ledger, "w", encoding="utf-8") as ef:
                json.dump({"version": 1, "entries": []}, ef)
            verifier_no_ledger = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=True,
                override_ledger_path=empty_ledger,
            )
            verifier_no_ledger.audit_anyone_but(1)
            errors_without = [i for i in verifier_no_ledger.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                len(errors_without) > 0,
                "Unapproved anyone_but nat_goals CSV edit without ledger entry must still fail audit",
            )

        self._run_in_isolated_csv_workspace("daily_anyone_but_games.csv", _case_ab_nat_goals)

    def test_already_present_override_stamps_applied_date_directly(self):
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
                    "rowIndex": 42,
                    "gameId": "passport_fc",
                    "puzzleId": "1",
                    "puzzleNum": 1,
                    "step_number": 1,
                    "player_name": "Antoine Griezmann",
                    "appliedDate": "",
                }
            ],
        }

        def _case_already_present(csv_path):
            manifest_path = os.path.join(os.path.dirname(csv_path), "applied_manifest.json")
            with (
                mock.patch.object(vdp, "get_admin_api_token", return_value="test-token"),
                mock.patch.object(
                    vdp.urllib.request, "urlopen", return_value=_FakeResp(approved_payload)
                ),
                mock.patch.object(vdp, "mark_override_applied", return_value=True) as mock_mark,
            ):
                applied = vdp.sync_approved_overrides(
                    recompile=False,
                    mark_applied=False,
                    manifest_path=manifest_path,
                )
                self.assertEqual(applied, 1)
                mock_mark.assert_called_once_with(
                    42,
                    "passport_fc",
                    "1",
                    puzzle_num=1,
                    player_name="Antoine Griezmann",
                )
                with open(manifest_path, encoding="utf-8") as mf:
                    self.assertEqual(
                        json.load(mf),
                        [],
                        "Already-stamped no-op override should not remain pending in PR manifest",
                    )

        self._run_in_isolated_csv_workspace("daily_passport_fc_games.csv", _case_already_present)

    def test_extract_applied_manifest_from_merge_and_require_non_empty_failure(self):
        from scripts import verify_daily_puzzles as vdp

        with tempfile.TemporaryDirectory(prefix="test_merge_manifest_") as tmpdir:
            ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
            base_ledger_json = json.dumps(
                {
                    "version": 1,
                    "entries": [
                        {
                            "gameId": "passport_fc",
                            "puzzleNum": 1,
                            "puzzleId": "1",
                            "target_slot": "step:1",
                            "player_name": "Existing Player",
                            "normalized_player_name": "existing player",
                            "rowIndex": 2,
                        }
                    ],
                }
            )
            head_ledger = {
                "version": 1,
                "entries": [
                    {
                        "gameId": "passport_fc",
                        "puzzleNum": 1,
                        "puzzleId": "1",
                        "target_slot": "step:1",
                        "player_name": "Existing Player",
                        "normalized_player_name": "existing player",
                        "rowIndex": 2,
                    },
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 1,
                        "puzzleId": "1",
                        "target_slot": "answer_names",
                        "player_name": "Casemiro",
                        "normalized_player_name": "casemiro",
                        "rowIndex": 15,
                    },
                ],
            }
            with open(ledger_path, "w", encoding="utf-8") as lf:
                json.dump(head_ledger, lf)

            # 1) Extracts new entry from committed ledger delta even when PR body is empty
            entries = vdp.extract_applied_manifest_from_merge(
                ledger_path=ledger_path,
                base_ledger_json=base_ledger_json,
                pr_body="",
            )
            self.assertEqual(len(entries), 1)
            self.assertEqual(entries[0]["rowIndex"], 15)
            self.assertEqual(entries[0]["gameId"], "this_and_that")
            self.assertEqual(entries[0]["player_name"], "Casemiro")

            # 2) Raises ValueError when both ledger delta and PR body manifest are empty
            with self.assertRaises(ValueError):
                vdp.extract_applied_manifest_from_merge(
                    ledger_path=ledger_path,
                    base_ledger_json=json.dumps(head_ledger),
                    pr_body="No manifest comment here",
                )

            # 3) mark_overrides_applied_from_manifest fails loudly when require_non_empty=True
            missing_path = os.path.join(tmpdir, "does_not_exist.json")
            self.assertEqual(
                vdp.mark_overrides_applied_from_manifest(missing_path, require_non_empty=True),
                (0, 1),
            )
            empty_path = os.path.join(tmpdir, "empty.json")
            with open(empty_path, "w", encoding="utf-8") as ef:
                json.dump([], ef)
            self.assertEqual(
                vdp.mark_overrides_applied_from_manifest(empty_path, require_non_empty=True),
                (0, 1),
            )

    def test_bare_repo_fetch_before_force_with_lease_updates_existing_override_branch(self):
        import subprocess

        branch = "chore/sync-approved-overrides"
        with tempfile.TemporaryDirectory(prefix="test_bare_override_push_") as tmpdir:
            bare_dir = os.path.join(tmpdir, "origin.git")
            seed_dir = os.path.join(tmpdir, "seed")
            shallow_dir = os.path.join(tmpdir, "shallow")

            def _git(cmd, cwd):
                return subprocess.run(
                    ["git", *cmd],
                    cwd=cwd,
                    capture_output=True,
                    text=True,
                    check=False,
                )

            self.assertEqual(_git(["init", "--bare", bare_dir], tmpdir).returncode, 0)
            self.assertEqual(_git(["clone", bare_dir, seed_dir], tmpdir).returncode, 0)
            for cfg in (
                ["config", "user.name", "Test Bot"],
                ["config", "user.email", "bot@example.com"],
            ):
                self.assertEqual(_git(cfg, seed_dir).returncode, 0)

            with open(os.path.join(seed_dir, "data.txt"), "w", encoding="utf-8") as f:
                f.write("base\n")
            self.assertEqual(_git(["checkout", "-b", "main"], seed_dir).returncode, 0)
            self.assertEqual(_git(["add", "data.txt"], seed_dir).returncode, 0)
            self.assertEqual(_git(["commit", "-m", "init"], seed_dir).returncode, 0)
            self.assertEqual(_git(["push", "-u", "origin", "main"], seed_dir).returncode, 0)
            self.assertEqual(
                _git(["symbolic-ref", "HEAD", "refs/heads/main"], bare_dir).returncode, 0
            )

            # Create an existing remote chore/sync-approved-overrides branch
            self.assertEqual(_git(["checkout", "-b", branch], seed_dir).returncode, 0)
            with open(os.path.join(seed_dir, "data.txt"), "w", encoding="utf-8") as f:
                f.write("run 1\n")
            self.assertEqual(_git(["commit", "-am", "run 1"], seed_dir).returncode, 0)
            self.assertEqual(_git(["push", "-u", "origin", branch], seed_dir).returncode, 0)

            # Shallow single-branch clone of main (mirrors actions/checkout defaults)
            self.assertEqual(
                _git(
                    [
                        "clone",
                        "--depth=1",
                        "--single-branch",
                        "--branch",
                        "main",
                        f"file://{bare_dir}",
                        shallow_dir,
                    ],
                    tmpdir,
                ).returncode,
                0,
            )
            for cfg in (
                ["config", "user.name", "Test Bot"],
                ["config", "user.email", "bot@example.com"],
            ):
                self.assertEqual(_git(cfg, shallow_dir).returncode, 0)

            self.assertEqual(_git(["checkout", "-B", branch], shallow_dir).returncode, 0)
            with open(os.path.join(shallow_dir, "data.txt"), "w", encoding="utf-8") as f:
                f.write("run 2\n")
            self.assertEqual(_git(["commit", "-am", "run 2"], shallow_dir).returncode, 0)

            # Without fetching origin/<branch>, --force-with-lease fails with (stale info)
            stale_push = _git(["push", "--force-with-lease", "origin", branch], shallow_dir)
            self.assertNotEqual(stale_push.returncode, 0)
            self.assertIn("stale info", stale_push.stderr)

            # Adding refspec + fetching origin/<branch> populates refs/remotes/origin/<branch> so push succeeds
            ls_res = _git(["ls-remote", "--exit-code", "--heads", "origin", branch], shallow_dir)
            self.assertEqual(ls_res.returncode, 0)
            cfg_res = _git(
                [
                    "config",
                    "--add",
                    "remote.origin.fetch",
                    f"+refs/heads/{branch}:refs/remotes/origin/{branch}",
                ],
                shallow_dir,
            )
            self.assertEqual(cfg_res.returncode, 0, cfg_res.stderr)
            fetch_res = _git(["fetch", "--depth=1", "origin", branch], shallow_dir)
            self.assertEqual(fetch_res.returncode, 0, fetch_res.stderr)

            good_push = _git(["push", "--force-with-lease", "origin", branch], shallow_dir)
            self.assertEqual(good_push.returncode, 0, good_push.stderr)

    def test_diacritic_and_aliased_player_overrides_canonicalize_and_pass_audits(self):
        from scripts.verify_daily_puzzles import (
            PuzzleVerifier,
            apply_approved_override_to_csv,
            load_approved_override_index,
        )

        # 1. top_transfers: Kylian Mbappe (342229) -> Kylian Mbappé, Edin Džeko (28396) -> Edin Dzeko
        def _case_top_transfers(csv_path):
            ledger_path = os.path.join(os.path.dirname(csv_path), "approved_override_ledger.json")
            ok_km, msg_km = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleId": "1",
                    "puzzleNum": 1,
                    "player_name": "Kylian Mbappe",
                    "player_id": "342229",
                    "fee_amount": 250000000,
                    "from_club": "PSG",
                    "year": "2026-07-01",
                    "rowIndex": 101,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok_km, f"Kylian Mbappe top_transfers override failed: {msg_km}")

            ok_ed, msg_ed = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleId": "1",
                    "puzzleNum": 1,
                    "player_name": "Edin Džeko",
                    "player_id": "28396",
                    "fee_amount": 240000000,
                    "from_club": "Inter",
                    "year": "2026-07-02",
                    "rowIndex": 102,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok_ed, f"Edin Džeko top_transfers override failed: {msg_ed}")

            with open(csv_path, encoding="utf-8") as f:
                day1_rows = [r for r in csv.DictReader(f) if r.get("game_day") == "1"]
            names = [r["player_name"] for r in day1_rows]
            self.assertIn("Kylian Mbappé", names)
            self.assertIn("Edin Dzeko", names)
            self.assertNotIn("Kylian Mbappe", names)
            self.assertNotIn("Edin Džeko", names)

            with open(ledger_path, encoding="utf-8") as lf:
                ledger = json.load(lf)
            entries_by_raw = {e["player_name"]: e for e in ledger["entries"]}
            self.assertEqual(entries_by_raw["Kylian Mbappe"]["canonical_name"], "Kylian Mbappé")
            self.assertEqual(entries_by_raw["Edin Džeko"]["canonical_name"], "Edin Dzeko")

            verifier = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=False,
                override_ledger_path=ledger_path,
            )
            verifier.audit_top_transfers(1)
            errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertEqual(errors, [], f"audit_top_transfers must pass: {errors}")

        self._run_in_isolated_csv_workspace("daily_transfer_games.csv", _case_top_transfers)

        # 2. passport_fc: Kylian Mbappe (342229) -> Kylian Mbappé, Edin Džeko (28396) -> Edin Dzeko
        def _case_passport_fc(csv_path):
            ledger_path = os.path.join(os.path.dirname(csv_path), "approved_override_ledger.json")
            for raw_name, pid, row_idx in (
                ("Kylian Mbappe", "342229", 103),
                ("Edin Džeko", "28396", 104),
            ):
                ok, msg = apply_approved_override_to_csv(
                    {
                        "gameId": "passport_fc",
                        "puzzleId": "1",
                        "puzzleNum": 1,
                        "step_number": 1,
                        "player_name": raw_name,
                        "player_id": pid,
                        "rowIndex": row_idx,
                    },
                    recompile=False,
                    ledger_path=ledger_path,
                )
                self.assertTrue(ok, f"passport_fc override failed for {raw_name}: {msg}")

            with open(csv_path, encoding="utf-8") as f:
                step1 = next(
                    r
                    for r in csv.DictReader(f)
                    if r.get("game_day") == "1" and r.get("step_number") == "1"
                )
            valid_players = json.loads(step1["valid_players"])
            self.assertIn("Kylian Mbappé", valid_players)
            self.assertIn("Edin Dzeko", valid_players)
            self.assertNotIn("Kylian Mbappe", valid_players)
            self.assertNotIn("Edin Džeko", valid_players)

            verifier = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=False,
                override_ledger_path=ledger_path,
            )
            verifier.audit_passport_fc(1)
            errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertEqual(errors, [], f"audit_passport_fc must pass: {errors}")

        self._run_in_isolated_csv_workspace("daily_passport_fc_games.csv", _case_passport_fc)

        # 3. load_approved_override_index indexes both raw and canonical names and supports v1 entries
        with tempfile.TemporaryDirectory(prefix="test_dual_index_") as tmpdir:
            ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
            with open(ledger_path, "w", encoding="utf-8") as lf:
                json.dump(
                    {
                        "version": 1,
                        "entries": [
                            {
                                "gameId": "top_transfers",
                                "puzzleNum": 1,
                                "target_slot": "transfers",
                                "player_name": "Legacy V1 Player",
                                "normalized_player_name": "legacy v1 player",
                            },
                            {
                                "gameId": "club_connect",
                                "puzzleNum": 2,
                                "target_slot": "accepted_clubs",
                                "player_name": "FC Bayern Munich",
                                "normalized_player_name": "fc bayern munich",
                                "canonical_name": "Bayern Munich",
                                "normalized_canonical_name": "bayern munich",
                            },
                        ],
                    },
                    lf,
                )
            idx = load_approved_override_index(ledger_path=ledger_path)
            self.assertIn(("top_transfers", 1, "transfers", "legacy v1 player"), idx)
            self.assertIn(("club_connect", 2, "accepted_clubs", "fc bayern munich"), idx)
            self.assertIn(("club_connect", 2, "accepted_clubs", "bayern munich"), idx)

    def test_distinct_id_homonym_overrides_in_top_transfers_and_top_scorers(self):
        from scripts.verify_daily_puzzles import (
            PuzzleVerifier,
            apply_approved_override_to_csv,
        )

        # 1. top_transfers day 7: João Moutinho (461906) alongside existing João Moutinho (29364)
        def _case_tt_homonym(csv_path):
            ledger_path = os.path.join(os.path.dirname(csv_path), "approved_override_ledger.json")
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleId": "7",
                    "puzzleNum": 7,
                    "player_name": "João Moutinho",
                    "player_id": "461906",
                    "fee_amount": 35000000,
                    "from_club": "Sporting CP",
                    "year": "2020-07-01",
                    "rowIndex": 201,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok, f"Expected distinct-ID homonym insert to succeed: {msg}")
            self.assertNotIn("Already present", msg)

            with open(csv_path, encoding="utf-8") as f:
                day7_rows = [r for r in csv.DictReader(f) if r.get("game_day") == "7"]
            moutinho_ids = {
                str(r.get("player_id")).strip()
                for r in day7_rows
                if r.get("player_name") == "João Moutinho"
            }
            self.assertEqual(moutinho_ids, {"29364", "461906"})

            # Re-applying the exact same player_id must report Already present
            ok_dup, msg_dup = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleId": "7",
                    "puzzleNum": 7,
                    "player_name": "João Moutinho",
                    "player_id": "461906",
                    "fee_amount": 35000000,
                    "from_club": "Sporting CP",
                    "year": "2020-07-01",
                    "rowIndex": 202,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok_dup, msg_dup)
            self.assertIn("Already present", msg_dup)

            verifier = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=False,
                override_ledger_path=ledger_path,
            )
            verifier.audit_top_transfers(7)
            errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertEqual(errors, [], f"audit_top_transfers day 7 must pass: {errors}")

        self._run_in_isolated_csv_workspace("daily_transfer_games.csv", _case_tt_homonym)

        # 2. top_scorers day 8: Sergio Aguero (custom ID) alongside existing Sergio Agüero (26399)
        def _case_ts_homonym(csv_path):
            ledger_path = os.path.join(os.path.dirname(csv_path), "approved_override_ledger.json")
            custom_pid = "custom:player:sergio-aguero-malaysia-midfield"
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleId": "8",
                    "puzzleNum": 8,
                    "player_name": "Sergio Aguero",
                    "player_id": custom_pid,
                    "goals": 20,
                    "appearances": 30,
                    "club": "Arsenal",
                    "nationality": "Malaysia",
                    "rowIndex": 203,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok, f"Expected distinct-ID scorer homonym insert to succeed: {msg}")
            self.assertNotIn("Already present", msg)

            with open(csv_path, encoding="utf-8") as f:
                day8_rows = [r for r in csv.DictReader(f) if r.get("game_day") == "8"]
            aguero_ids = {
                str(r.get("player_id")).strip()
                for r in day8_rows
                if "aguero" in r.get("player_name", "").lower()
                or "agüero" in r.get("player_name", "").lower()
            }
            self.assertEqual(aguero_ids, {"26399", custom_pid})

            verifier = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=False,
                override_ledger_path=ledger_path,
            )
            verifier.audit_top_scorers(8)
            errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertEqual(errors, [], f"audit_top_scorers day 8 must pass: {errors}")

            # Duplicate normalized scorer name with missing player_id must still raise ERROR
            with open(csv_path, encoding="utf-8") as f:
                reader = csv.DictReader(f)
                fields = list(reader.fieldnames or [])
                all_rows = list(reader)
            for r in all_rows:
                if r.get("game_day") == "8" and r.get("player_id") == custom_pid:
                    r["player_id"] = ""
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=fields)
                writer.writeheader()
                writer.writerows(all_rows)

            verifier_bad = PuzzleVerifier(
                fix_mode=False,
                dry_run=True,
                check_pool_parity=False,
                override_ledger_path=ledger_path,
            )
            verifier_bad.audit_top_scorers(8)
            dup_name_errors = [
                i
                for i in verifier_bad.issues
                if i["severity"] == "ERROR" and "Duplicate scorer player_name" in i["message"]
            ]
            self.assertTrue(
                len(dup_name_errors) > 0,
                "Duplicate normalized scorer name without distinct valid player_id must fail audit",
            )

        self._run_in_isolated_csv_workspace("daily_scorers_games.csv", _case_ts_homonym)

    def test_aliased_club_overrides_dual_name_ledger_and_merge_manifest_dedupe(self):
        from scripts import verify_daily_puzzles as vdp

        with tempfile.TemporaryDirectory(prefix="test_aliased_clubs_") as tmpdir:
            cc_csv = os.path.join(tmpdir, "daily_transfer_games.csv")
            td_csv = os.path.join(tmpdir, "daily_destination_games.csv")
            ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
            shutil.copy2(os.path.join(REPO_ROOT, "daily_transfer_games.csv"), cc_csv)
            shutil.copy2(os.path.join(REPO_ROOT, "daily_destination_games.csv"), td_csv)

            patched_schemas = dict(vdp.GAME_CSV_SCHEMAS)
            patched_schemas["club_connect"] = dict(
                vdp.GAME_CSV_SCHEMAS["club_connect"], csv_resolver=lambda _p: cc_csv
            )
            patched_schemas["transfer_destination"] = dict(
                vdp.GAME_CSV_SCHEMAS["transfer_destination"], csv_resolver=lambda _p: td_csv
            )

            base_ledger_json = json.dumps({"version": 1, "entries": []})

            from unittest import mock

            with (
                mock.patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
                mock.patch.object(vdp.PuzzleVerifier, "run_deterministic_audit", return_value=None),
            ):
                ok_cc, msg_cc = vdp.apply_approved_override_to_csv(
                    {
                        "gameId": "club_connect",
                        "puzzleId": "1",
                        "puzzleNum": 1,
                        "player_name": "FC Bayern Munich",
                        "rowIndex": 51,
                    },
                    recompile=False,
                    ledger_path=ledger_path,
                )
                self.assertTrue(ok_cc, msg_cc)

                ok_td, msg_td = vdp.apply_approved_override_to_csv(
                    {
                        "gameId": "transfer_destination",
                        "puzzleId": "1",
                        "puzzleNum": 1,
                        "step_number": 1,
                        "player_name": "Brighton & Hove Albion",
                        "rowIndex": 52,
                    },
                    recompile=False,
                    ledger_path=ledger_path,
                )
                self.assertTrue(ok_td, msg_td)

            with open(cc_csv, encoding="utf-8") as f:
                cc_day1 = [r for r in csv.DictReader(f) if r.get("game_day") == "1"]
            self.assertIn("Bayern Munich", json.loads(cc_day1[0]["accepted_clubs"]))

            with open(td_csv, encoding="utf-8") as f:
                td_day1 = [r for r in csv.DictReader(f) if r.get("game_day") == "1"]
            self.assertIn("Brighton", json.loads(td_day1[-1]["accepted_clubs"]))

            with open(ledger_path, encoding="utf-8") as lf:
                ledger = json.load(lf)
            by_game = {e["gameId"]: e for e in ledger["entries"]}
            self.assertEqual(by_game["club_connect"]["player_name"], "FC Bayern Munich")
            self.assertEqual(by_game["club_connect"]["canonical_name"], "Bayern Munich")
            self.assertEqual(by_game["club_connect"]["normalized_canonical_name"], "bayern munich")
            self.assertEqual(
                by_game["transfer_destination"]["player_name"], "Brighton & Hove Albion"
            )
            self.assertEqual(by_game["transfer_destination"]["canonical_name"], "Brighton")
            self.assertEqual(
                by_game["transfer_destination"]["normalized_canonical_name"], "brighton"
            )

            # Both raw sheet names and canonical names must be indexed
            idx = vdp.load_approved_override_index(ledger_path=ledger_path)
            self.assertIn(("club_connect", 1, "accepted_clubs", "fc bayern munich"), idx)
            self.assertIn(("club_connect", 1, "accepted_clubs", "bayern munich"), idx)
            self.assertIn(("transfer_destination", 1, "step:1", "brighton and hove albion"), idx)
            self.assertIn(("transfer_destination", 1, "step:1", "brighton"), idx)

            # Merging ledger delta + PR body manifest must emit exactly 2 deduplicated items
            pr_manifest = [
                {
                    "rowIndex": 51,
                    "gameId": "club_connect",
                    "puzzleId": "1",
                    "puzzleNum": 1,
                    "player_name": "FC Bayern Munich",
                },
                {
                    "rowIndex": 52,
                    "gameId": "transfer_destination",
                    "puzzleId": "1",
                    "puzzleNum": 1,
                    "player_name": "Brighton & Hove Albion",
                },
            ]
            pr_body = (
                "<!-- OVERRIDE_SYNC_MANIFEST_START\n"
                + json.dumps(pr_manifest)
                + "\nOVERRIDE_SYNC_MANIFEST_END -->"
            )
            extracted = vdp.extract_applied_manifest_from_merge(
                ledger_path=ledger_path,
                base_ledger_json=base_ledger_json,
                pr_body=pr_body,
            )
            self.assertEqual(len(extracted), 2)
            by_row = {item["rowIndex"]: item for item in extracted}
            self.assertEqual(by_row[51]["player_name"], "FC Bayern Munich")
            self.assertEqual(by_row[51]["gameId"], "club_connect")
            self.assertEqual(by_row[52]["player_name"], "Brighton & Hove Albion")
            self.assertEqual(by_row[52]["gameId"], "transfer_destination")


class TestLeagueModeOverrideSync(_SharedReadOnlyCatalogMixin, unittest.TestCase):
    """Tests for baking League Mode (`league:<slug>:<raw_id>`) overrides into static packs."""

    def _copy_league_pack_subset(self, tmpdir, slug, game_ids):
        packs_root = os.path.join(tmpdir, "games", "league-packs")
        pools_root = os.path.join(tmpdir, "games", "pools")
        os.makedirs(packs_root, exist_ok=True)
        os.makedirs(pools_root, exist_ok=True)

        src_packs = os.path.join(REPO_ROOT, "games", "league-packs")
        src_pools = os.path.join(REPO_ROOT, "games", "pools")
        for gid in game_ids:
            shutil.copytree(
                os.path.join(src_packs, slug, gid),
                os.path.join(packs_root, slug, gid),
            )
            if gid == "player_chain":
                shutil.copytree(
                    os.path.join(src_packs, "_pools"),
                    os.path.join(packs_root, "_pools"),
                    dirs_exist_ok=True,
                )
                shutil.copytree(src_pools, pools_root, dirs_exist_ok=True)
        ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
        return packs_root, pools_root, ledger_path

    def test_all_eight_var_allowed_games_league_mode_override_apply_and_hash_update(self):
        from scripts import verify_daily_puzzles as vdp

        all_8 = sorted(vdp.VAR_OVERRIDE_ALLOWED_GAMES)
        self.assertEqual(len(all_8), 8)

        with tempfile.TemporaryDirectory(prefix="test_league_ov_8_") as tmpdir:
            packs_root, pools_root, ledger_path = self._copy_league_pack_subset(
                tmpdir, "premier-league", all_8
            )

            # Pick real puzzle IDs from each copied pack and a real catalog player/club not already present
            cases = [
                (
                    "top_transfers",
                    {
                        "rowIndex": 101,
                        "gameId": "top_transfers",
                        "puzzleId": "league:premier-league:liverpool",
                        "player_name": "Casemiro",
                        "player_id": "16306",
                        "from_club": "Real Madrid",
                        "to_club": "Liverpool",
                        "fee_amount": 99000000,
                        "year": "2024",
                    },
                ),
                (
                    "top_scorers",
                    {
                        "rowIndex": 102,
                        "gameId": "top_scorers",
                        "puzzleId": "league:premier-league:premier-league-2025-26",
                        "player_name": "Casemiro",
                        "player_id": "16306",
                        "club": "Manchester United",
                        "goals": 25,
                        "appearances": 30,
                        "nationality": "Brazil",
                    },
                ),
                (
                    "passport_fc",
                    {
                        "rowIndex": 103,
                        "gameId": "passport_fc",
                        "puzzleId": "league:premier-league:arsenal-1",
                        "player_name": "Casemiro",
                        "player_id": "16306",
                        "step_number": 1,
                    },
                ),
                (
                    "player_chain",
                    {
                        "rowIndex": 104,
                        "gameId": "player_chain",
                        "puzzleId": "league:premier-league:gylfi-sigurdsson-1",
                        "player_name": "Casemiro",
                        "player_id": "16306",
                        "step_number": 2,
                    },
                ),
                (
                    "this_and_that",
                    {
                        "rowIndex": 105,
                        "gameId": "this_and_that",
                        "puzzleId": "league:premier-league:premier-league-tat-1",
                        "player_name": "Casemiro",
                        "player_id": "16306",
                    },
                ),
                (
                    "anyone_but",
                    {
                        "rowIndex": 106,
                        "gameId": "anyone_but",
                        "puzzleId": "league:premier-league:3238",
                        "player_name": "Casemiro",
                        "player_id": "16306",
                        "table_numbers": [1],
                    },
                ),
                (
                    "club_connect",
                    {
                        "rowIndex": 107,
                        "gameId": "club_connect",
                        "puzzleId": "league:premier-league:liverpool",
                        "player_name": "Bayern Munich",
                    },
                ),
                (
                    "transfer_destination",
                    {
                        "rowIndex": 108,
                        "gameId": "transfer_destination",
                        "puzzleId": "league:premier-league:134425",
                        "player_name": "Bayern Munich",
                        "step_number": 1,
                    },
                ),
            ]

            for gid, item in cases:
                manifest_path = os.path.join(packs_root, "premier-league", gid, "index.json")
                c0_path = os.path.join(packs_root, "premier-league", gid, "c0.json")
                before_manifest = json.loads(open(manifest_path, encoding="utf-8").read())
                before_c0_bytes = open(c0_path, "rb").read()

                ok, msg = vdp.apply_approved_override_to_league_pack(
                    item,
                    ledger_path=ledger_path,
                    league_packs_root=packs_root,
                    name_pools_dir=pools_root,
                )
                self.assertTrue(ok, f"Expected {gid} League Mode override to succeed: {msg}")

                after_manifest = json.loads(open(manifest_path, encoding="utf-8").read())
                after_c0_bytes = open(c0_path, "rb").read()
                self.assertNotEqual(after_c0_bytes, before_c0_bytes, f"{gid} c0.json must change")
                self.assertEqual(
                    after_manifest["chunks"][0],
                    vdp._short_sha256_pack(after_c0_bytes),
                    f"{gid} manifest chunk hash must match c0.json",
                )
                self.assertNotEqual(
                    after_manifest["version"],
                    before_manifest["version"],
                    f"{gid} manifest version hash must change",
                )

                if gid == "player_chain":
                    c0_obj = json.loads(after_c0_bytes.decode("utf-8"))
                    p0 = c0_obj["puzzles"][0]["data"]
                    new_pool_ref = p0["steps"][0]["valid_players_pool"]
                    new_pool_path = os.path.join(packs_root, "_pools", f"{new_pool_ref['id']}.json")
                    self.assertTrue(os.path.isfile(new_pool_path))
                    pool_obj = json.loads(open(new_pool_path, encoding="utf-8").read())
                    name_pool_ref = pool_obj["valid_names_pool"]
                    name_pool_path = os.path.join(pools_root, f"{name_pool_ref['id']}.json")
                    self.assertTrue(os.path.isfile(name_pool_path))
                    self.assertIn(
                        "Casemiro", json.loads(open(name_pool_path, encoding="utf-8").read())
                    )
                    self.assertIn("Casemiro", p0["steps"][1]["valid_players"])
                    self.assertEqual(after_manifest["puzzle_pools"][0], new_pool_ref["id"])
                    self.assertEqual(after_manifest["pools"][new_pool_ref["id"]], new_pool_ref["v"])

                # Idempotent re-apply returns Already present
                ok_dup, msg_dup = vdp.apply_approved_override_to_league_pack(
                    item,
                    ledger_path=ledger_path,
                    league_packs_root=packs_root,
                    name_pools_dir=pools_root,
                )
                self.assertTrue(
                    ok_dup, f"Duplicate {gid} apply should succeed idempotently: {msg_dup}"
                )
                self.assertTrue(msg_dup.startswith("Already present"), msg_dup)

            # Verify ledger recorded entries with string puzzleId keys and coexists with daily numeric keys
            ledger = vdp.load_approved_override_ledger(ledger_path=ledger_path)
            self.assertGreaterEqual(
                len(ledger["entries"]), 9
            )  # player_chain writes step:1 + step:2
            keys = [vdp._override_ledger_entry_key(e) for e in ledger["entries"]]
            self.assertIn(
                ("top_transfers", "league:premier-league:liverpool", "transfers", "casemiro"), keys
            )
            self.assertIn(
                ("player_chain", "league:premier-league:gylfi-sigurdsson-1", "step:1", "casemiro"),
                keys,
            )
            self.assertIn(
                ("player_chain", "league:premier-league:gylfi-sigurdsson-1", "step:2", "casemiro"),
                keys,
            )

            # Verify extract_applied_manifest_from_merge picks up League Mode entries cleanly
            extracted = vdp.extract_applied_manifest_from_merge(
                ledger_path=ledger_path,
                base_ledger_json='{"version": 1, "entries": []}',
                pr_body="",
            )
            self.assertEqual(len(extracted), 8)
            by_row = {e["rowIndex"]: e for e in extracted}
            self.assertEqual(by_row[104]["puzzleId"], "league:premier-league:gylfi-sigurdsson-1")

    def test_league_mode_override_rejects_unknown_targets_and_rolls_back_atomically(self):
        from scripts import verify_daily_puzzles as vdp

        with tempfile.TemporaryDirectory(prefix="test_league_ov_rb_") as tmpdir:
            packs_root, pools_root, ledger_path = self._copy_league_pack_subset(
                tmpdir, "premier-league", ["anyone_but", "player_chain"]
            )

            # 1. Reject unknown league slug, unknown puzzle ID, non-allowlisted game without touching ledger
            for bad_item in (
                {
                    "gameId": "top_scorers",
                    "puzzleId": "league:unknown-slug:foo-1",
                    "player_name": "Casemiro",
                    "goals": 20,
                },
                {
                    "gameId": "anyone_but",
                    "puzzleId": "league:premier-league:does-not-exist-999",
                    "player_name": "Casemiro",
                    "table_numbers": [1],
                },
                {
                    "gameId": "linem_up",
                    "puzzleId": "league:premier-league:1",
                    "player_name": "Casemiro",
                },
            ):
                ok, _ = vdp.apply_approved_override_to_league_pack(
                    bad_item,
                    ledger_path=ledger_path,
                    league_packs_root=packs_root,
                    name_pools_dir=pools_root,
                )
                self.assertFalse(ok, f"Expected rejection for {bad_item}")
            self.assertFalse(os.path.exists(ledger_path))

            # 2. Ghost/non-catalog player on player_chain rolls back chunk, manifest, new pools, and ledger
            pc_manifest = os.path.join(packs_root, "premier-league", "player_chain", "index.json")
            pc_c0 = os.path.join(packs_root, "premier-league", "player_chain", "c0.json")
            before_manifest = open(pc_manifest, "rb").read()
            before_c0 = open(pc_c0, "rb").read()
            before_pools = set(os.listdir(os.path.join(packs_root, "_pools")))
            before_name_pools = set(os.listdir(pools_root))

            ok_ghost, msg_ghost = vdp.apply_approved_override_to_league_pack(
                {
                    "gameId": "player_chain",
                    "puzzleId": "league:premier-league:gylfi-sigurdsson-1",
                    "player_name": "Nonexistent Ghost Player 99999",
                    "step_number": 2,
                },
                ledger_path=ledger_path,
                league_packs_root=packs_root,
                name_pools_dir=pools_root,
            )
            self.assertFalse(ok_ghost)
            self.assertIn("rolled back", msg_ghost.lower())
            self.assertEqual(open(pc_manifest, "rb").read(), before_manifest)
            self.assertEqual(open(pc_c0, "rb").read(), before_c0)
            self.assertEqual(set(os.listdir(os.path.join(packs_root, "_pools"))), before_pools)
            self.assertEqual(set(os.listdir(pools_root)), before_name_pools)
            self.assertFalse(os.path.exists(ledger_path))

            # 3. Adding excluded_player to anyone_but fails deterministic validation and rolls back
            ab_manifest = os.path.join(packs_root, "premier-league", "anyone_but", "index.json")
            ab_c0 = os.path.join(packs_root, "premier-league", "anyone_but", "c0.json")
            before_ab_manifest = open(ab_manifest, "rb").read()
            before_ab_c0 = open(ab_c0, "rb").read()

            ok_excl, msg_excl = vdp.apply_approved_override_to_league_pack(
                {
                    "gameId": "anyone_but",
                    "puzzleId": "league:premier-league:3238",
                    "player_name": "Andy Cole",
                    "player_id": "3238",
                    "table_numbers": [1],
                },
                ledger_path=ledger_path,
                league_packs_root=packs_root,
                name_pools_dir=pools_root,
            )
            self.assertFalse(ok_excl)
            self.assertIn("rolled back", msg_excl.lower())
            self.assertEqual(open(ab_manifest, "rb").read(), before_ab_manifest)
            self.assertEqual(open(ab_c0, "rb").read(), before_ab_c0)
            self.assertFalse(os.path.exists(ledger_path))

    def test_sync_approved_overrides_routes_league_mode_with_deferred_mark_applied(self):
        """sync_approved_overrides(--defer-mark-applied) patches league pack, updates ledger, writes manifest, and does NOT stamp Applied Date before merge."""
        from unittest.mock import patch

        from scripts import verify_daily_puzzles as vdp

        with tempfile.TemporaryDirectory(prefix="test_league_sync_e2e_") as tmpdir:
            packs_root, pools_root, ledger_path = self._copy_league_pack_subset(
                tmpdir, "premier-league", ["club_connect"]
            )
            manifest_path = os.path.join(tmpdir, "applied_overrides.json")
            mock_resp = {
                "status": "success",
                "approved": [
                    {
                        "rowIndex": 301,
                        "gameId": "club_connect",
                        "puzzleId": "league:premier-league:liverpool",
                        "player_name": "Bayern Munich",
                    },
                    {
                        "rowIndex": 302,
                        "gameId": "top_scorers",
                        "puzzleId": "premier-league-2025-26",
                        "player_name": "Unscoped Legacy Player",
                        "goals": 30,
                    },
                ],
            }
            post_calls = []

            class _FakeResp:
                def __init__(self, payload):
                    self._body = json.dumps(payload).encode("utf-8")

                def read(self):
                    return self._body

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

            def _fake_urlopen(req, timeout=10):
                body = json.loads(req.data.decode("utf-8"))
                post_calls.append(body)
                return _FakeResp(mock_resp)

            orig_apply = vdp.apply_approved_override_to_league_pack

            def _scoped_apply(item, games_by_id=None, recompile=False):
                return orig_apply(
                    item,
                    games_by_id=games_by_id,
                    recompile=recompile,
                    ledger_path=ledger_path,
                    league_packs_root=packs_root,
                    name_pools_dir=pools_root,
                )

            with (
                patch.dict(os.environ, {"ADMIN_API_TOKEN": "test-admin-token"}),
                patch("urllib.request.urlopen", side_effect=_fake_urlopen),
                patch.object(
                    vdp, "apply_approved_override_to_league_pack", side_effect=_scoped_apply
                ),
            ):
                count = vdp.sync_approved_overrides(
                    recompile=False, mark_applied=False, manifest_path=manifest_path
                )

            self.assertEqual(count, 1)
            # Only get_approved_overrides was called — NO mark_override_applied before merge!
            self.assertEqual([c["type"] for c in post_calls], ["get_approved_overrides"])

            manifest_entries = json.loads(open(manifest_path, encoding="utf-8").read())
            self.assertEqual(len(manifest_entries), 1)
            self.assertEqual(manifest_entries[0]["rowIndex"], 301)
            self.assertEqual(manifest_entries[0]["puzzleId"], "league:premier-league:liverpool")

            c0_obj = json.loads(
                open(
                    os.path.join(packs_root, "premier-league", "club_connect", "c0.json"),
                    encoding="utf-8",
                ).read()
            )
            self.assertIn("Bayern Munich", c0_obj["puzzles"][0]["data"].get("accepted_clubs", []))

    def test_player_chain_override_preserves_shared_pool_across_leagues_and_same_league(self):
        """Patching a puzzle whose step-0 pool is still referenced by another puzzle or another league keeps old_pool_path on disk."""
        from scripts import verify_daily_puzzles as vdp

        with tempfile.TemporaryDirectory(prefix="test_league_shared_pool_") as tmpdir:
            packs_root, pools_root, ledger_path = self._copy_league_pack_subset(
                tmpdir, "premier-league", ["player_chain"]
            )
            shutil.copytree(
                os.path.join(REPO_ROOT, "games", "league-packs", "bundesliga", "player_chain"),
                os.path.join(packs_root, "bundesliga", "player_chain"),
            )

            # 1. Cross-league shared pool: pc_5c9223cb0333 is referenced only once in bundesliga
            #    (currently harry-kane-15), so bundesliga's manifest drops it, but premier-league
            #    still references it — the pool file must stay on disk.
            shared_pool_id = "pc_5c9223cb0333"
            shared_pool_path = os.path.join(packs_root, "_pools", f"{shared_pool_id}.json")
            self.assertTrue(os.path.isfile(shared_pool_path))

            bundesliga_index_before = json.loads(
                open(
                    os.path.join(packs_root, "bundesliga", "player_chain", "index.json"),
                    encoding="utf-8",
                ).read()
            )
            matching_indices = [
                idx
                for idx, pool_id in enumerate(bundesliga_index_before.get("puzzle_pools", []))
                if pool_id == shared_pool_id
            ]
            self.assertEqual(
                len(matching_indices),
                1,
                f"Expected exactly 1 bundesliga/player_chain puzzle referencing {shared_pool_id}",
            )
            chunk_size = bundesliga_index_before.get("chunk_size", 10)
            target_idx = matching_indices[0]
            target_chunk = json.loads(
                open(
                    os.path.join(
                        packs_root,
                        "bundesliga",
                        "player_chain",
                        f"c{target_idx // chunk_size}.json",
                    ),
                    encoding="utf-8",
                ).read()
            )
            bundesliga_puzzle_id = target_chunk["puzzles"][target_idx % chunk_size]["id"]

            ok_cross, msg_cross = vdp.apply_approved_override_to_league_pack(
                {
                    "rowIndex": 402,
                    "gameId": "player_chain",
                    "puzzleId": f"league:bundesliga:{bundesliga_puzzle_id}",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "step_number": 2,
                },
                ledger_path=ledger_path,
                league_packs_root=packs_root,
                name_pools_dir=pools_root,
            )
            self.assertTrue(ok_cross, f"Cross-league shared pool override failed: {msg_cross}")
            bundesliga_manifest = json.loads(
                open(
                    os.path.join(packs_root, "bundesliga", "player_chain", "index.json"),
                    encoding="utf-8",
                ).read()
            )
            self.assertNotIn(shared_pool_id, bundesliga_manifest.get("pools", {}))
            self.assertTrue(
                os.path.isfile(shared_pool_path),
                "Shared pool still referenced by premier-league must remain on disk",
            )

            # 2. Same-league multi-reference pool: premier-league:gylfi-sigurdsson-1 also shares
            #    pc_5c9223cb0333 with other premier-league puzzles — must still remain on disk.
            ok_same, msg_same = vdp.apply_approved_override_to_league_pack(
                {
                    "rowIndex": 403,
                    "gameId": "player_chain",
                    "puzzleId": "league:premier-league:gylfi-sigurdsson-1",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "step_number": 2,
                },
                ledger_path=ledger_path,
                league_packs_root=packs_root,
                name_pools_dir=pools_root,
            )
            self.assertTrue(ok_same, f"Same-league shared pool override failed: {msg_same}")
            self.assertTrue(
                os.path.isfile(shared_pool_path),
                "Shared pool still referenced by other premier-league puzzles must remain on disk",
            )

    def test_player_chain_single_ref_validation_failure_rolls_back_without_deleting_old_pool(self):
        """A validation failure on a single-reference player_chain pool rolls back cleanly without deleting old_pool_path."""
        from scripts import verify_daily_puzzles as vdp

        with tempfile.TemporaryDirectory(prefix="test_league_single_ref_rb_") as tmpdir:
            packs_root, pools_root, ledger_path = self._copy_league_pack_subset(
                tmpdir, "bundesliga", ["player_chain"]
            )
            old_pool_id = "pc_b6b8cc5b46d6"
            old_pool_path = os.path.join(packs_root, "_pools", f"{old_pool_id}.json")
            self.assertTrue(os.path.isfile(old_pool_path))
            before_old_pool_bytes = open(old_pool_path, "rb").read()
            before_pools = set(os.listdir(os.path.join(packs_root, "_pools")))

            ok, msg = vdp.apply_approved_override_to_league_pack(
                {
                    "rowIndex": 404,
                    "gameId": "player_chain",
                    "puzzleId": "league:bundesliga:gregor-kobel-1",
                    "player_name": "Nonexistent Ghost Player 99999",
                    "step_number": 2,
                },
                ledger_path=ledger_path,
                league_packs_root=packs_root,
                name_pools_dir=pools_root,
            )
            self.assertFalse(ok)
            self.assertIn("rolled back", msg.lower())
            self.assertTrue(
                os.path.isfile(old_pool_path),
                "Validation failure must never delete the existing single-reference pool file",
            )
            self.assertEqual(open(old_pool_path, "rb").read(), before_old_pool_bytes)
            self.assertEqual(set(os.listdir(os.path.join(packs_root, "_pools"))), before_pools)
            self.assertFalse(os.path.exists(ledger_path))

    def test_sync_approved_overrides_emits_github_actions_warning_for_unscoped_non_numeric(self):
        """_skip_unscoped_non_numeric logs rowIndex/gameId/puzzleId/expected format and emits ::warning:: when GITHUB_ACTIONS=true."""
        import io
        from contextlib import redirect_stdout
        from unittest.mock import patch

        from scripts import verify_daily_puzzles as vdp

        mock_resp = {
            "status": "success",
            "approved": [
                {
                    "rowIndex": 45,
                    "gameId": "passport_fc",
                    "puzzleId": "vfb-stuttgart-1",
                    "player_name": "Serhou Guirassy",
                },
            ],
        }

        class _FakeResp:
            def __init__(self, payload):
                self._body = json.dumps(payload).encode("utf-8")

            def read(self):
                return self._body

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def _fake_urlopen(req, timeout=10):
            return _FakeResp(mock_resp)

        buf_ci = io.StringIO()
        with (
            patch.dict(
                os.environ,
                {"ADMIN_API_TOKEN": "test-admin-token", "GITHUB_ACTIONS": "true"},
            ),
            patch("urllib.request.urlopen", side_effect=_fake_urlopen),
            redirect_stdout(buf_ci),
        ):
            count_ci = vdp.sync_approved_overrides(recompile=False, mark_applied=False)

        self.assertEqual(count_ci, 0)
        out_ci = buf_ci.getvalue()
        self.assertIn("rowIndex=45", out_ci)
        self.assertIn("gameId=passport_fc", out_ci)
        self.assertIn("puzzleId=vfb-stuttgart-1", out_ci)
        self.assertIn("league:<slug>:<raw_id>", out_ci)
        self.assertIn("::warning::", out_ci)

        buf_local = io.StringIO()
        with (
            patch.dict(
                os.environ,
                {"ADMIN_API_TOKEN": "test-admin-token", "GITHUB_ACTIONS": ""},
            ),
            patch("urllib.request.urlopen", side_effect=_fake_urlopen),
            redirect_stdout(buf_local),
        ):
            count_local = vdp.sync_approved_overrides(recompile=False, mark_applied=False)

        self.assertEqual(count_local, 0)
        out_local = buf_local.getvalue()
        self.assertIn("rowIndex=45", out_local)
        self.assertIn("league:<slug>:<raw_id>", out_local)
        self.assertNotIn("::warning::", out_local)


if __name__ == "__main__":
    unittest.main()

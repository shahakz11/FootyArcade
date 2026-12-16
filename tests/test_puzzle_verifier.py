import unittest
import os
import csv
import json
import tempfile
import shutil
import sys
from unittest.mock import patch, MagicMock

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.verify_daily_puzzles import (
    PuzzleVerifier,
    PRIMARY_AI_MODELS,
    CONSENSUS_AI_MODELS,
    GAME_CSV_SCHEMAS,
    load_master_entities,
    normalize_str,
    calculate_puzzle_num,
    parse_offsets_arg,
    call_ai_api,
    apply_approved_review_to_csv,
    sync_approved_reviews,
)


ALL_TEN_MODES = [
    "top_transfers",
    "transfer_destination",
    "top_scorers",
    "club_connect",
    "player_chain",
    "played_with",
    "passport_fc",
    "this_and_that",
    "anyone_but",
    "linem_up",
    "teammates",
]


class TestPuzzleVerifier(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._cached_master_entities = load_master_entities()

        def _cloned_master_entities():
            all_clubs, all_players, club_set, player_set = cls._cached_master_entities
            return list(all_clubs), list(all_players), set(club_set), set(player_set)

        patcher = patch(
            "scripts.verify_daily_puzzles.load_master_entities",
            side_effect=_cloned_master_entities,
        )
        patcher.start()
        cls.addClassCleanup(patcher.stop)

    def test_normalize_str(self):
        self.assertEqual(normalize_str("Lionel Messi"), "lionel messi")
        self.assertEqual(normalize_str("  Éder Militão "), "eder militao")
        self.assertEqual(normalize_str("Klaas-Jan Huntelaar"), "klaas-jan huntelaar")
        self.assertEqual(normalize_str("Łukasz Fabiański"), "lukasz fabianski")

    def test_calculate_puzzle_num(self):
        # Default 180 fallback when no game_id or cycle_days supplied
        p_today = calculate_puzzle_num(0)
        p_tomorrow = calculate_puzzle_num(1)
        self.assertTrue(1 <= p_today <= 180)
        self.assertTrue(1 <= p_tomorrow <= 180)
        self.assertEqual((p_today % 180) + 1, p_tomorrow)

        # Per-game cycleDays from games.json (360-day and 365-day modes)
        with open(os.path.join(PROJECT_ROOT, "games.json"), "r", encoding="utf-8") as f:
            games = json.load(f)
        for g in games:
            gid = g["id"]
            cycle = int(g["cycleDays"])
            self.assertGreaterEqual(cycle, 360, f"{gid} must have cycleDays >= 360")
            p0 = calculate_puzzle_num(0, g.get("launchDate", ""), cycle_days=cycle, game_id=gid)
            p1 = calculate_puzzle_num(1, g.get("launchDate", ""), cycle_days=cycle, game_id=gid)
            self.assertTrue(1 <= p0 <= cycle, f"{gid} p0={p0} out of 1..{cycle}")
            self.assertTrue(1 <= p1 <= cycle, f"{gid} p1={p1} out of 1..{cycle}")
            self.assertEqual((p0 % cycle) + 1, p1, f"{gid} wrap mismatch for cycle={cycle}")

        # Explicit 365-day wrap check for teammates
        teammates = next(g for g in games if g["id"] == "teammates")
        self.assertEqual(teammates["cycleDays"], 365)
        self.assertEqual(
            calculate_puzzle_num(0, teammates["launchDate"], cycle_days=365, game_id="teammates"),
            calculate_puzzle_num(365, teammates["launchDate"], cycle_days=365, game_id="teammates"),
        )

    def test_parse_offsets_arg(self):
        self.assertEqual(parse_offsets_arg("0-7", 1), [0, 1, 2, 3, 4, 5, 6, 7])
        self.assertEqual(parse_offsets_arg("0,2,5", 1), [0, 2, 5])
        self.assertEqual(parse_offsets_arg("", 1), [1])

    def test_all_ten_modes_covered_and_clean_on_offsets_0_to_7(self):
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        with open(os.path.join(PROJECT_ROOT, "games.json"), "r", encoding="utf-8") as f:
            games = json.load(f)
        registered_ids = [g["id"] for g in games]
        self.assertEqual(set(registered_ids), set(ALL_TEN_MODES))

        for g in games:
            gid = g["id"]
            pnums = []
            for offset in range(8):
                pnum = calculate_puzzle_num(offset, g.get("launchDate", ""), cycle_days=g.get("cycleDays"), game_id=gid)
                pnums.append(pnum)
                question, summary, _ = verifier.run_deterministic_audit(gid, pnum)
                self.assertIsNotNone(question, f"{gid} offset {offset} (puzzle #{pnum}) returned no question")
                self.assertTrue(summary, f"{gid} offset {offset} (puzzle #{pnum}) returned empty summary")
            self.assertEqual(len(set(pnums)), 8, f"Freshness failed for {gid}: {pnums}")

        errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertEqual(len(errors), 0, f"Expected 0 errors across all 10 modes on offsets 0..7, found: {errors}")

    def test_top_transfers_fewer_than_10_rows_logs_error(self):
        short_puzzle = {
            "mode": "club",
            "name": "Real Madrid",
            "transfers": [
                {
                    "player_name": "Jude Bellingham",
                    "from_club_name": "Borussia Dortmund",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": "103000000",
                    "transfer_date": "2023-07-01",
                }
            ] * 9,
        }
        with patch("scripts.verify_daily_puzzles.load_top_transfers", return_value=(short_puzzle, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_top_transfers(999)
            errors = [i for i in v.issues if i["severity"] == "ERROR" and "minimum 10" in i["message"]]
            self.assertEqual(len(errors), 1, f"Expected 1 ERROR for <10 transfers, got: {v.issues}")

    def test_played_with_auditor_enforces_5_ordered_steps(self):
        bad_pw = {
            "mystery_player": "Lionel Messi",
            "mystery_nationality": "Argentina",
            "mystery_position": "Attack",
            "mystery_peak_value": 180000000,
            "total_steps": 4,
            "steps": [
                {"step_number": 1, "teammate_name": "Neymar", "teammate_nationality": "Brazil", "shared_clubs": ["Barcelona"], "appearances_together": 100},
                {"step_number": 3, "teammate_name": "Luis Suárez", "teammate_nationality": "Uruguay", "shared_clubs": ["Barcelona"], "appearances_together": 50},
                {"step_number": 4, "teammate_name": "Xavi", "teammate_nationality": "Spain", "shared_clubs": ["Barcelona"], "appearances_together": 200},
                {"step_number": 5, "teammate_name": "Andrés Iniesta", "teammate_nationality": "Spain", "shared_clubs": ["Barcelona"], "appearances_together": 250},
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_played_with", return_value=(bad_pw, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_played_with(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("exactly 5 teammate steps" in m for m in messages), messages)
            self.assertTrue(any("not strictly ordered" in m for m in messages), messages)
            self.assertTrue(any("appearances_together decreased" in m for m in messages), messages)

    def test_this_and_that_auditor_rejects_empty_statements_and_answers(self):
        bad_tat = {
            "category": "club_club",
            "statement_a": "",
            "statement_b": "Played for Arsenal",
            "answer_names": [],
        }
        with patch("scripts.verify_daily_puzzles.load_this_and_that", return_value=(bad_tat, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_this_and_that(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("statement_a" in m for m in messages), messages)
            self.assertTrue(any("0 answers" in m for m in messages), messages)

    def test_linem_up_auditor_enforces_exact_hidden_counts_and_lineup_membership(self):
        valid_home = [{"player_name": f"Player {i}"} for i in range(11)]
        bad_lu = {
            "clash_name": "Test Derby",
            "home_club_name": "Real Madrid",
            "away_club_name": "Barcelona",
            "home_hidden_players": ["Lionel Messi", "Neymar"],  # only 2 (must be 3)
            "away_hidden_players": ["Lionel Messi", "Neymar", "Xavi"],
            "home_lineup": valid_home[:10],  # only 10 (must be 11)
            "away_lineup": [{"player_name": "Lionel Messi"}] * 11,
        }
        with patch("scripts.verify_daily_puzzles.load_linem_up", return_value=(bad_lu, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_linem_up(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("3 home hidden players" in m for m in messages), messages)
            self.assertTrue(any("6 total hidden players" in m for m in messages), messages)
            self.assertTrue(any("home lineup must have 11 players" in m for m in messages), messages)
            self.assertTrue(any("not found in away lineup" in m for m in messages), messages)

    def test_passport_fc_step2_onward_responses(self):
        from fetch_daily import load_passport_fc
        data, _ = load_passport_fc(1)
        self.assertIsNotNone(data)
        self.assertEqual(len(data["steps"]), 4)
        for st in data["steps"]:
            if st["step_number"] >= 2:
                self.assertGreaterEqual(len(st["valid_players"]), 1)
                self.assertEqual(len(st["valid_players"]), st["pool_size"])

    def test_anomaly_detection_and_auto_fix(self):
        test_verifier = PuzzleVerifier(fix_mode=True, dry_run=True)
        fake_player = "ZzzTestNonExistentFootballer999"
        test_verifier.ensure_player_exists(fake_player, "test_game", 99)
        issues = [i for i in test_verifier.issues if i["entity_val"] == fake_player]
        self.assertEqual(len(issues), 1)
        self.assertEqual(issues[0]["severity"], "ERROR")

    def test_no_groq_models_and_only_search_grounded_gemini(self):
        all_models = PRIMARY_AI_MODELS + CONSENSUS_AI_MODELS
        self.assertGreater(len(PRIMARY_AI_MODELS), 0)
        self.assertGreater(len(CONSENSUS_AI_MODELS), 0)
        for step in all_models:
            self.assertEqual(step.get("provider"), "gemini", f"Non-Gemini provider found: {step}")
            self.assertTrue(step.get("use_search") is True, f"Ungrounded model found: {step}")
            self.assertNotIn("groq", str(step).lower())

    def test_call_ai_api_skips_cleanly_without_gemini_key(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False), \
             patch("os.path.exists", return_value=False):
            res = call_ai_api(PRIMARY_AI_MODELS, "sys", "usr")
            self.assertEqual(res.get("status"), "skipped")
            self.assertIn("GEMINI_API_KEY", res.get("reason", ""))

    def test_sync_approved_reviews_rejects_invalid_schema(self):
        ok_bad_game, _ = apply_approved_review_to_csv(
            {"gameId": "nonexistent_mode", "puzzleNum": 1, "field": "club", "current": "A", "correct": "B"},
            recompile=False,
        )
        self.assertFalse(ok_bad_game)

        ok_bad_pnum, _ = apply_approved_review_to_csv(
            {"gameId": "this_and_that", "puzzleNum": -5, "field": "statement_a", "current": "A", "correct": "B"},
            recompile=False,
        )
        self.assertFalse(ok_bad_pnum)

        ok_bad_field, _ = apply_approved_review_to_csv(
            {"gameId": "this_and_that", "puzzleNum": 1, "field": "injected_col", "current": "A", "correct": "B"},
            recompile=False,
        )
        self.assertFalse(ok_bad_field)

    def test_sync_approved_reviews_atomic_writeback_and_mark_applied(self):
        tmpdir = tempfile.mkdtemp(prefix="test_sync_reviews_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        tmp_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")

        fieldnames = [
            "game_day", "category", "statement_a", "statement_b",
            "statement_a_es", "statement_b_es", "total_answers", "answer_names", "answer_details"
        ]
        initial_row = {
            "game_day": "1",
            "category": "club_club",
            "statement_a": "Played for Barcelona",
            "statement_b": "Played for Paris Saint-Germain",
            "statement_a_es": "Jugó en el Barcelona",
            "statement_b_es": "Jugó en el PSG",
            "total_answers": "2",
            "answer_names": json.dumps(["Lionel Messi", "Neymar"]),
            "answer_details": json.dumps([]),
        }
        with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(initial_row)

        def fake_load_tat(pnum):
            with open(tmp_csv, "r", encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    if int(r["game_day"]) == pnum:
                        names = json.loads(r["answer_names"])
                        return {
                            "category": r["category"],
                            "statement_a": r["statement_a"],
                            "statement_b": r["statement_b"],
                            "total_answers": len(names),
                            "answer_names": names,
                            "answer_details": [],
                        }, {}
            return None, None

        mock_approved_payload = {
            "status": "success",
            "approved": [
                {
                    "rowIndex": 4,
                    "gameId": "this_and_that",
                    "puzzleNum": 1,
                    "field": "answer_names",
                    "current": "",
                    "correct": "Ronaldinho",
                    "reason": "Human reviewer confirmed Ronaldinho played for both clubs",
                },
                {
                    "rowIndex": 5,
                    "gameId": "unknown_game",
                    "puzzleNum": 1,
                    "field": "bad_field",
                    "current": "X",
                    "correct": "Y",
                    "reason": "Should be rejected",
                },
            ],
        }

        post_requests = []

        class FakeResp:
            def __init__(self, body):
                self._body = body.encode("utf-8")
                self.status = 200

            def read(self):
                return self._body

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=10):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            self.assertNotIn("adminToken", url, "ADMIN_API_TOKEN must never be passed in URL query string")
            self.assertNotIn("action=get_approved_reviews", url, "get_approved_reviews must use POST body")
            body = json.loads(req.data.decode("utf-8"))
            post_requests.append(body)
            if body.get("type") == "get_approved_reviews":
                return FakeResp(json.dumps(mock_approved_payload))
            return FakeResp(json.dumps({"status": "success", "rowIndex": body.get("rowIndex")}))

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["this_and_that"] = dict(GAME_CSV_SCHEMAS["this_and_that"])
        patched_schemas["this_and_that"]["csv_resolver"] = lambda _pnum: tmp_csv

        with patch.dict(os.environ, {"ADMIN_API_TOKEN": "test-admin-secret"}), \
             patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas), \
             patch("scripts.verify_daily_puzzles.load_this_and_that", side_effect=fake_load_tat), \
             patch("scripts.verify_daily_puzzles.compile_game") as mock_compile, \
             patch("urllib.request.urlopen", side_effect=fake_urlopen):
            applied = sync_approved_reviews(recompile=True)

        self.assertEqual(applied, 1)
        self.assertEqual(mock_compile.call_count, 1)
        self.assertEqual(len(post_requests), 2)
        self.assertEqual(post_requests[0]["type"], "get_approved_reviews")
        self.assertEqual(post_requests[0]["adminToken"], "test-admin-secret")
        self.assertEqual(post_requests[1]["type"], "mark_review_applied")
        self.assertEqual(post_requests[1]["adminToken"], "test-admin-secret")
        self.assertEqual(post_requests[1]["rowIndex"], 4)
        self.assertEqual(post_requests[1]["gameId"], "this_and_that")
        self.assertEqual(post_requests[1]["puzzleNum"], 1)

        with open(tmp_csv, "r", encoding="utf-8") as f:
            updated_rows = list(csv.DictReader(f))
        self.assertEqual(updated_rows[0]["total_answers"], "3")
        self.assertIn("Ronaldinho", json.loads(updated_rows[0]["answer_names"]))

    def test_admin_webhook_helpers_require_admin_api_token(self):
        from scripts.verify_daily_puzzles import send_webhook_report, mark_review_applied

        with patch.dict(os.environ, {"ADMIN_API_TOKEN": ""}), \
             patch("urllib.request.urlopen") as mock_urlopen:
            self.assertEqual(sync_approved_reviews(recompile=False), 0)
            self.assertFalse(mark_review_applied(2, "top_transfers", 1))
            self.assertFalse(send_webhook_report("2026-12-16", 1, "PASS", "all", 0, 0, 1.2, "ok"))
            mock_urlopen.assert_not_called()

        captured = []

        class FakeResp:
            status = 200
            def read(self):
                return json.dumps({"status": "success"}).encode("utf-8")
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=10):
            self.assertNotIn("adminToken", req.full_url)
            captured.append(json.loads(req.data.decode("utf-8")))
            return FakeResp()

        with patch.dict(os.environ, {"ADMIN_API_TOKEN": "cron-secret-xyz"}), \
             patch("urllib.request.urlopen", side_effect=fake_urlopen):
            ok = send_webhook_report("2026-12-16", 1, "PASS", "all", 0, 0, 1.2, "ok")

        self.assertTrue(ok)
        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0]["type"], "puzzle_audit")
        self.assertEqual(captured[0]["adminToken"], "cron-secret-xyz")

    def test_sync_approved_reviews_rolls_back_on_failed_revalidation(self):
        tmpdir = tempfile.mkdtemp(prefix="test_sync_rollback_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        tmp_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")

        fieldnames = [
            "game_day", "category", "statement_a", "statement_b",
            "statement_a_es", "statement_b_es", "total_answers", "answer_names", "answer_details"
        ]
        initial_row = {
            "game_day": "1",
            "category": "club_club",
            "statement_a": "Played for Barcelona",
            "statement_b": "Played for Paris Saint-Germain",
            "statement_a_es": "Jugó en el Barcelona",
            "statement_b_es": "Jugó en el PSG",
            "total_answers": "2",
            "answer_names": json.dumps(["Lionel Messi", "Neymar"]),
            "answer_details": json.dumps([]),
        }
        with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(initial_row)

        def fake_load_tat(pnum):
            with open(tmp_csv, "r", encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    if int(r["game_day"]) == pnum:
                        names = json.loads(r["answer_names"])
                        return {
                            "category": r["category"],
                            "statement_a": r["statement_a"],
                            "statement_b": r["statement_b"],
                            "total_answers": len(names),
                            "answer_names": names,
                            "answer_details": [],
                        }, {}
            return None, None

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["this_and_that"] = dict(GAME_CSV_SCHEMAS["this_and_that"])
        patched_schemas["this_and_that"]["csv_resolver"] = lambda _pnum: tmp_csv

        with patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas), \
             patch("scripts.verify_daily_puzzles.load_this_and_that", side_effect=fake_load_tat):
            ok, msg = apply_approved_review_to_csv(
                {
                    "gameId": "this_and_that",
                    "puzzleNum": 1,
                    "field": "answer_names",
                    "current": "",
                    "correct": "ZzzCompletelyFakeNonExistentPlayer999",
                },
                recompile=False,
            )

        self.assertFalse(ok)
        self.assertIn("rolled back", msg.lower())
        with open(tmp_csv, "r", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(json.loads(rows[0]["answer_names"]), ["Lionel Messi", "Neymar"])

    def test_anyone_but_auditor_rejects_wrong_nationality_homonyms(self):
        """Tier 1 audit_anyone_but() fails deterministically on wrong-nationality homonyms in nat_goals and nat_club."""
        from fetch_daily import load_anyone_but

        day1, _ = load_anyone_but(1)
        bad_puzzle = {
            "excluded_player": day1["excluded_player"],
            "tables": [
                {
                    "table_number": 1,
                    "label": "Portuguese who played for Manchester City",
                    "answers": ["Rúben Dias", "João Cancelo", "Robinho"],  # Brazilian Robinho homonym
                },
                {
                    "table_number": 2,
                    "label": "Portuguese with 100+ career goals",
                    "answers": list(day1["tables"][2]["answers"]) + ["Robinho"],  # Brazilian Robinho homonym
                },
                {
                    "table_number": 3,
                    "label": "Brazilian with 150+ career goals",
                    "answers": ["Neymar", "Robinho", "Simão"],  # Portuguese Simão homonym
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(bad_puzzle, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_anyone_but(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("Robinho" in m and "nationality mismatch" in m for m in messages), messages)
            self.assertTrue(any("Robinho" in m and "wrong-nationality" in m for m in messages), messages)
            self.assertTrue(any("Simão" in m and "wrong-nationality" in m for m in messages), messages)

    def test_anyone_but_auditor_rejects_subset_inversion(self):
        """Tier 1 audit_anyone_but() fails deterministically when a higher nat_goals table has a player missing from a lower table."""
        from fetch_daily import load_anyone_but

        day73, _ = load_anyone_but(73)
        t2_without_modric = [a for a in day73["tables"][1]["answers"] if a != "Luka Modrić"]
        bad_day73 = {
            "excluded_player": day73["excluded_player"],
            "tables": [
                day73["tables"][0],
                {
                    "table_number": 2,
                    "label": day73["tables"][1]["label"],
                    "answers": t2_without_modric,
                },
                day73["tables"][2],  # Still contains Luka Modrić (75+)
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(bad_day73, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_anyone_but(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("Same-day subset inversion" in m and "luka modric" in m for m in messages), messages)
            self.assertTrue(any("truncated nat_goals pool" in m and "Luka Modrić" in m for m in messages), messages)

    def test_anyone_but_auditor_rejects_truncated_nat_goals_pool(self):
        """Tier 1 audit_anyone_but() fails deterministically when qualifying legends are omitted from nat_goals tables."""
        from fetch_daily import load_anyone_but

        day12, _ = load_anyone_but(12)
        truncated_t3 = [a for a in day12["tables"][2]["answers"] if a not in {"Alan Shearer", "Gary Lineker"}]
        bad_day12 = {
            "excluded_player": day12["excluded_player"],
            "tables": [
                day12["tables"][0],
                day12["tables"][1],
                {
                    "table_number": 3,
                    "label": day12["tables"][2]["label"],
                    "answers": truncated_t3,
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(bad_day12, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_anyone_but(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("truncated nat_goals pool" in m and "Alan Shearer" in m for m in messages), messages)

    def test_anyone_but_auditor_passes_all_cycle_days(self):
        """All Anyone But puzzles (1..cycleDays) pass deterministic Tier 1 audit_anyone_but() with 0 errors."""
        with open(os.path.join(PROJECT_ROOT, "games.json"), "r", encoding="utf-8") as f:
            games = {g["id"]: g for g in json.load(f)}
        cycle_days = int(games["anyone_but"]["cycleDays"])
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        for gday in range(1, cycle_days + 1):
            v.audit_anyone_but(gday)
        errors = [i for i in v.issues if i["severity"] == "ERROR"]
        self.assertEqual(len(errors), 0, f"Expected 0 Tier 1 errors across {cycle_days} Anyone But puzzles, found: {errors[:10]}")


if __name__ == "__main__":
    unittest.main()

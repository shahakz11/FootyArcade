import unittest
import inspect
import io
import os
import csv
import json
import time
import tempfile
import shutil
import sys
import urllib.error
from email.message import Message
from unittest.mock import patch, MagicMock

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.verify_daily_puzzles import (
    DEFAULT_PROVIDER_MIN_INTERVAL_SEC,
    PuzzleVerifier,
    PRIMARY_AI_MODELS,
    CONSENSUS_AI_MODELS,
    GAME_CSV_SCHEMAS,
    ModelHealthTracker,
    ProviderRateLimiter,
    load_master_entities,
    normalize_str,
    footy_canonical_club,
    calculate_puzzle_num,
    parse_offsets_arg,
    call_ai_api,
    build_tier2_tasks,
    cross_examine_pool_with_ai,
    execute_tier2_tasks,
    apply_approved_review_to_csv,
    sync_approved_reviews,
    verify_nationality_taxonomy,
    main as verifier_main,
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
    "more_or_less",
    "footy_grid",
    "career_flight",
]


class _SharedReadOnlyCatalogMixin:
    """Class-scoped read-only catalog & verifier fixtures shared per worker process.

    Keeps mutating tests, fix_mode=True tests, and os.chdir(tmpdir) tests isolated
    on fresh per-test PuzzleVerifier instances while letting strictly read-only
    tests reuse warmed read-only catalog views and a resettable verifier.
    """

    _shared_readonly_verifier = None

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        from scripts.player_catalog_cache import (
            load_json_cached,
            load_raw_all_players,
        )

        # Warm stat-keyed read-only catalog caches once per worker/class.
        # .player_career_db.pkl (23.58 MiB) remains lazily cached on first use via
        # load_career_db_cached so shards without career DB tests skip pickle load.
        clubs_path = os.path.join(PROJECT_ROOT, "all_clubs.json")
        players_path = os.path.join(PROJECT_ROOT, "all_players.json")
        if os.path.exists(clubs_path):
            load_json_cached(clubs_path)
        if os.path.exists(players_path):
            load_raw_all_players(players_path)

        real_load = load_master_entities

        def _cached_or_root_master_entities():
            if os.path.exists("all_clubs.json") or os.path.exists("all_players.json"):
                return real_load()
            orig_cwd = os.getcwd()
            os.chdir(PROJECT_ROOT)
            try:
                return real_load()
            finally:
                os.chdir(orig_cwd)

        patcher = patch(
            "scripts.verify_daily_puzzles.load_master_entities",
            side_effect=_cached_or_root_master_entities,
        )
        patcher.start()
        cls.addClassCleanup(patcher.stop)
        cls._shared_readonly_verifier = None

    @classmethod
    def tearDownClass(cls):
        cls._shared_readonly_verifier = None
        super().tearDownClass()

    @classmethod
    def _get_readonly_verifier(cls):
        """Return a class-scoped read-only PuzzleVerifier with per-test collector state reset."""
        v = cls._shared_readonly_verifier
        if v is None:
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            cls._shared_readonly_verifier = v
        v.issues = []
        v.fixes = []
        v.ai_checks = []
        v.skipped_league_checks = []
        v._override_ledger_path = None
        v._override_ledger_index = None
        v._seen_anyone_but_nat_goals = {}
        v._cross_csv_transfer_clubs_checked = False
        v._all_transfer_csv_days_checked = False
        return v


class TestPuzzleVerifier(_SharedReadOnlyCatalogMixin, unittest.TestCase):
    def test_normalize_str(self):
        self.assertEqual(normalize_str("Lionel Messi"), "lionel messi")
        self.assertEqual(normalize_str("  Éder Militão "), "eder militao")
        self.assertEqual(normalize_str("Klaas-Jan Huntelaar"), "klaas-jan huntelaar")
        self.assertEqual(normalize_str("Łukasz Fabiański"), "lukasz fabianski")

    def test_calculate_puzzle_num(self):
        # Default 180 fallback when no game_id or cycle_days supplied
        chrono_today, p_today = calculate_puzzle_num(0)
        chrono_tomorrow, p_tomorrow = calculate_puzzle_num(1)
        self.assertGreaterEqual(chrono_today, 1)
        self.assertEqual(chrono_tomorrow, chrono_today + 1)
        self.assertTrue(1 <= p_today <= 180)
        self.assertTrue(1 <= p_tomorrow <= 180)
        self.assertEqual((p_today % 180) + 1, p_tomorrow)

        # Pre-launch date must return (None, None)
        self.assertEqual(
            calculate_puzzle_num(
                0,
                "2026-07-27",
                cycle_days=360,
                game_id="top_scorers",
                base_date="2026-07-26",
                schedule_ledger={},
            ),
            (None, None),
        )

        # Per-game cycleDays from games.json (360-day and 365-day modes)
        from datetime import UTC, datetime, timedelta
        from fetch_daily import load_schedule_ledger
        from scripts.schedule_resolver import resolve_puzzle_ids

        ledger = load_schedule_ledger()
        today_d = datetime.now(UTC).date()
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        for g in games:
            gid = g["id"]
            cycle = int(g["cycleDays"])
            launch = g.get("launchDate", "")
            self.assertGreaterEqual(cycle, 360, f"{gid} must have cycleDays >= 360")
            c0, p0 = calculate_puzzle_num(0, launch, cycle_days=cycle, game_id=gid)
            c1, p1 = calculate_puzzle_num(1, launch, cycle_days=cycle, game_id=gid)
            self.assertGreaterEqual(c0, 1, f"{gid} c0={c0} must be >= 1")
            self.assertEqual(c1, c0 + 1, f"{gid} chrono_pnum must advance by 1")
            self.assertTrue(1 <= p0 <= cycle, f"{gid} p0={p0} out of 1..{cycle}")
            self.assertTrue(1 <= p1 <= cycle, f"{gid} p1={p1} out of 1..{cycle}")
            self.assertNotEqual(p0, p1, f"{gid} consecutive offsets must be distinct")

            # Verify resolved (chrono_pnum, content_id) pairs match the shared schedule resolver
            expected_pair0 = resolve_puzzle_ids(today_d, launch, gid, cycle, ledger)
            expected_pair1 = resolve_puzzle_ids(
                today_d + timedelta(days=1), launch, gid, cycle, ledger
            )
            self.assertEqual(
                (c0, p0), expected_pair0, f"{gid} offset 0 mismatch vs schedule_resolver"
            )
            self.assertEqual(
                (c1, p1), expected_pair1, f"{gid} offset 1 mismatch vs schedule_resolver"
            )

            # Linear wrap still holds when no ledger overrides are applied
            lin_c0, lin0 = calculate_puzzle_num(
                0, launch, cycle_days=cycle, game_id=gid, schedule_ledger={}
            )
            lin_c1, lin1 = calculate_puzzle_num(
                1, launch, cycle_days=cycle, game_id=gid, schedule_ledger={}
            )
            self.assertEqual(lin_c1, lin_c0 + 1)
            self.assertEqual(
                (lin0 % cycle) + 1, lin1, f"{gid} linear wrap mismatch for cycle={cycle}"
            )

        # Explicit 365-day wrap check for teammates (without schedule_ledger overrides)
        teammates = next(g for g in games if g["id"] == "teammates")
        self.assertEqual(teammates["cycleDays"], 365)
        tm_c0, tm_p0 = calculate_puzzle_num(
            0, teammates["launchDate"], cycle_days=365, game_id="teammates", schedule_ledger={}
        )
        tm_c365, tm_p365 = calculate_puzzle_num(
            365,
            teammates["launchDate"],
            cycle_days=365,
            game_id="teammates",
            schedule_ledger={},
        )
        self.assertEqual(tm_c365, tm_c0 + 365)
        self.assertEqual(tm_p0, tm_p365)

    def test_parse_offsets_arg(self):
        self.assertEqual(parse_offsets_arg("0-7", 1), [0, 1, 2, 3, 4, 5, 6, 7])
        self.assertEqual(parse_offsets_arg("0,2,5", 1), [0, 2, 5])
        self.assertEqual(parse_offsets_arg("", 1), [1])

    def test_all_ten_modes_covered_and_clean_on_offsets_0_to_7(self):
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        registered_ids = [g["id"] for g in games]
        self.assertEqual(set(registered_ids), set(ALL_TEN_MODES))

        for g in games:
            gid = g["id"]
            pnums = []
            for offset in range(8):
                _chrono, pnum = calculate_puzzle_num(
                    offset, g.get("launchDate", ""), cycle_days=g.get("cycleDays"), game_id=gid
                )
                pnums.append(pnum)
                question, summary, _ = verifier.run_deterministic_audit(gid, pnum)
                self.assertIsNotNone(
                    question, f"{gid} offset {offset} (puzzle #{pnum}) returned no question"
                )
                self.assertTrue(
                    summary, f"{gid} offset {offset} (puzzle #{pnum}) returned empty summary"
                )
            self.assertEqual(len(set(pnums)), 8, f"Freshness failed for {gid}: {pnums}")

        errors = [i for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertEqual(
            len(errors),
            0,
            f"Expected 0 errors across all 10 modes on offsets 0..7, found: {errors}",
        )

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
            ]
            * 9,
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_transfers", return_value=(short_puzzle, {})
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_top_transfers(999)
            errors = [
                i for i in v.issues if i["severity"] == "ERROR" and "minimum 10" in i["message"]
            ]
            self.assertEqual(len(errors), 1, f"Expected 1 ERROR for <10 transfers, got: {v.issues}")

    def test_played_with_auditor_enforces_5_ordered_steps(self):
        bad_pw = {
            "mystery_player": "Lionel Messi",
            "mystery_nationality": "Argentina",
            "mystery_position": "Attack",
            "mystery_peak_value": 180000000,
            "total_steps": 4,
            "steps": [
                {
                    "step_number": 1,
                    "teammate_name": "Neymar",
                    "teammate_nationality": "Brazil",
                    "shared_clubs": ["Barcelona"],
                    "appearances_together": 100,
                },
                {
                    "step_number": 3,
                    "teammate_name": "Luis Suárez",
                    "teammate_nationality": "Uruguay",
                    "shared_clubs": ["Barcelona"],
                    "appearances_together": 50,
                },
                {
                    "step_number": 4,
                    "teammate_name": "Xavi",
                    "teammate_nationality": "Spain",
                    "shared_clubs": ["Barcelona"],
                    "appearances_together": 200,
                },
                {
                    "step_number": 5,
                    "teammate_name": "Andrés Iniesta",
                    "teammate_nationality": "Spain",
                    "shared_clubs": ["Barcelona"],
                    "appearances_together": 250,
                },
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
            self.assertTrue(
                any("home lineup must have 11 players" in m for m in messages), messages
            )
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
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False),
            patch("os.path.exists", return_value=False),
        ):
            res = call_ai_api(PRIMARY_AI_MODELS, "sys", "usr")
            self.assertEqual(res.get("status"), "skipped")
            self.assertIn("GEMINI_API_KEY", res.get("reason", ""))

    def test_call_ai_api_sends_key_in_header_not_query_string(self):
        captured = []

        class FakeResp:
            status = 200

            def read(self):
                return json.dumps(
                    {"candidates": [{"content": {"parts": [{"text": '{"verified": true}'}]}}]}
                ).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=25):
            captured.append(req)
            return FakeResp()

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_GEMINI_KEY"}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            res = call_ai_api(PRIMARY_AI_MODELS, "sys", "usr")

        self.assertEqual(len(captured), 1)
        req = captured[0]
        self.assertTrue(
            req.full_url.startswith("https://generativelanguage.googleapis.com/v1beta/models/")
        )
        self.assertTrue(req.full_url.endswith(":generateContent"))
        self.assertNotIn("key=", req.full_url)
        headers = {k.lower(): v for k, v in req.header_items()}
        self.assertEqual(headers.get("x-goog-api-key"), "INERT_TEST_GEMINI_KEY")
        self.assertTrue(res.get("verified"))

    def test_sync_approved_reviews_rejects_invalid_schema(self):
        ok_bad_game, _ = apply_approved_review_to_csv(
            {
                "gameId": "nonexistent_mode",
                "puzzleNum": 1,
                "field": "club",
                "current": "A",
                "correct": "B",
            },
            recompile=False,
        )
        self.assertFalse(ok_bad_game)

        ok_bad_pnum, _ = apply_approved_review_to_csv(
            {
                "gameId": "this_and_that",
                "puzzleNum": -5,
                "field": "statement_a",
                "current": "A",
                "correct": "B",
            },
            recompile=False,
        )
        self.assertFalse(ok_bad_pnum)

        ok_bad_field, _ = apply_approved_review_to_csv(
            {
                "gameId": "this_and_that",
                "puzzleNum": 1,
                "field": "injected_col",
                "current": "A",
                "correct": "B",
            },
            recompile=False,
        )
        self.assertFalse(ok_bad_field)

    def test_sync_approved_reviews_atomic_writeback_and_mark_applied(self):
        tmpdir = tempfile.mkdtemp(prefix="test_sync_reviews_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        tmp_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")

        fieldnames = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "valid_player_ids",
            "answer_details",
        ]
        initial_row = {
            "game_day": "1",
            "category": "club_club",
            "statement_a": "Played for Barcelona",
            "statement_b": "Played for Paris Saint-Germain",
            "statement_a_es": "Jugó en el Barcelona",
            "statement_b_es": "Jugó en el PSG",
            "total_answers": "4",
            "answer_names": json.dumps(
                ["Lionel Messi", "Neymar", "Zlatan Ibrahimović", "Dani Alves"]
            ),
            "valid_player_ids": json.dumps([28003, 68290, 3455, 15951]),
            "answer_details": json.dumps(
                [
                    {
                        "name": "Lionel Messi",
                        "nationality": "Argentina",
                        "position": "Attack",
                        "market_value": 180000000,
                        "detail_a": "Played for Barcelona",
                        "detail_b": "Played for Paris Saint-Germain",
                        "player_id": 28003,
                    },
                    {
                        "name": "Neymar",
                        "nationality": "Brazil",
                        "position": "Midfield",
                        "market_value": 180000000,
                        "detail_a": "Played for Barcelona",
                        "detail_b": "Played for Paris Saint-Germain",
                        "player_id": 68290,
                    },
                    {
                        "name": "Zlatan Ibrahimović",
                        "nationality": "Sweden",
                        "position": "Attack",
                        "market_value": 80000000,
                        "detail_a": "Played for Barcelona",
                        "detail_b": "Played for Paris Saint-Germain",
                        "player_id": 3455,
                    },
                    {
                        "name": "Dani Alves",
                        "nationality": "Brazil",
                        "position": "Defender",
                        "market_value": 80000000,
                        "detail_a": "Played for Barcelona",
                        "detail_b": "Played for Paris Saint-Germain",
                        "player_id": 15951,
                    },
                ]
            ),
        }
        with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(initial_row)

        def fake_load_tat(pnum):
            with open(tmp_csv, encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    if int(r["game_day"]) == pnum:
                        names = json.loads(r["answer_names"])
                        pids = json.loads(r.get("valid_player_ids", "[]") or "[]")
                        return {
                            "category": r["category"],
                            "statement_a": r["statement_a"],
                            "statement_b": r["statement_b"],
                            "total_answers": len(names),
                            "answer_names": names,
                            "valid_player_ids": pids,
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
            self.assertNotIn(
                "adminToken", url, "ADMIN_API_TOKEN must never be passed in URL query string"
            )
            self.assertNotIn(
                "action=get_approved_reviews", url, "get_approved_reviews must use POST body"
            )
            body = json.loads(req.data.decode("utf-8"))
            post_requests.append(body)
            if body.get("type") == "get_approved_reviews":
                return FakeResp(json.dumps(mock_approved_payload))
            return FakeResp(json.dumps({"status": "success", "rowIndex": body.get("rowIndex")}))

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["this_and_that"] = dict(GAME_CSV_SCHEMAS["this_and_that"])
        patched_schemas["this_and_that"]["csv_resolver"] = lambda _pnum: tmp_csv

        with (
            patch.dict(os.environ, {"ADMIN_API_TOKEN": "test-admin-secret"}),
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_this_and_that", side_effect=fake_load_tat),
            patch(
                "scripts.verify_daily_puzzles.find_scheduled_day_offsets_for_content_id",
                return_value=[(0, 149)],
            ),
            patch("scripts.verify_daily_puzzles.compile_game") as mock_compile,
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            applied = sync_approved_reviews(recompile=True)

        self.assertEqual(applied, 1)
        self.assertEqual(mock_compile.call_count, 1)
        call_args, call_kwargs = mock_compile.call_args
        self.assertEqual(call_args[1], 149)
        self.assertEqual(call_kwargs.get("day_offset"), 0)
        self.assertEqual(call_kwargs.get("content_puzzle_id"), 1)
        self.assertEqual(len(post_requests), 2)
        self.assertEqual(post_requests[0]["type"], "get_approved_reviews")
        self.assertEqual(post_requests[0]["adminToken"], "test-admin-secret")
        self.assertEqual(post_requests[1]["type"], "mark_review_applied")
        self.assertEqual(post_requests[1]["adminToken"], "test-admin-secret")
        self.assertEqual(post_requests[1]["rowIndex"], 4)
        self.assertEqual(post_requests[1]["gameId"], "this_and_that")
        self.assertEqual(post_requests[1]["puzzleNum"], 1)

        with open(tmp_csv, encoding="utf-8") as f:
            updated_rows = list(csv.DictReader(f))
        self.assertEqual(updated_rows[0]["total_answers"], "5")
        self.assertIn("Ronaldinho", json.loads(updated_rows[0]["answer_names"]))
        self.assertEqual(len(json.loads(updated_rows[0]["valid_player_ids"])), 5)
        self.assertEqual(len(json.loads(updated_rows[0]["answer_details"])), 5)

    def test_admin_webhook_helpers_require_admin_api_token(self):
        from scripts.verify_daily_puzzles import send_webhook_report, mark_review_applied

        with (
            patch.dict(os.environ, {"ADMIN_API_TOKEN": ""}),
            patch("urllib.request.urlopen") as mock_urlopen,
        ):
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

        with (
            patch.dict(os.environ, {"ADMIN_API_TOKEN": "cron-secret-xyz"}),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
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
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "answer_details",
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
            with open(tmp_csv, encoding="utf-8") as f:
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

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_this_and_that", side_effect=fake_load_tat),
        ):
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
        with open(tmp_csv, encoding="utf-8") as f:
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
                    "answers": [
                        "Rúben Dias",
                        "João Cancelo",
                        "Robinho",
                    ],  # Brazilian Robinho homonym
                },
                {
                    "table_number": 2,
                    "label": "Portuguese with 100+ career goals",
                    "answers": list(day1["tables"][2]["answers"])
                    + ["Robinho"],  # Brazilian Robinho homonym
                },
                {
                    "table_number": 3,
                    "label": "Brazilian with 150+ career goals",
                    "answers": ["Neymar", "Robinho", "Simão"],  # Portuguese Simão homonym
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(bad_puzzle, {})):
            v = self._get_readonly_verifier()
            v.audit_anyone_but(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Robinho" in m and "nationality mismatch" in m for m in messages), messages
            )
            self.assertTrue(
                any("Robinho" in m and "wrong-nationality" in m for m in messages), messages
            )
            self.assertTrue(
                any("Simão" in m and "wrong-nationality" in m for m in messages), messages
            )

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
            v = self._get_readonly_verifier()
            v.audit_anyone_but(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Same-day subset inversion" in m and "luka modric" in m for m in messages),
                messages,
            )
            self.assertTrue(
                any("truncated nat_goals pool" in m and "Luka Modrić" in m for m in messages),
                messages,
            )

    def test_anyone_but_auditor_rejects_truncated_nat_goals_pool(self):
        """Tier 1 audit_anyone_but() fails deterministically when qualifying legends are omitted from nat_goals tables."""
        from fetch_daily import load_anyone_but

        day12, _ = load_anyone_but(12)
        truncated_t3 = [
            a for a in day12["tables"][2]["answers"] if a not in {"Alan Shearer", "Gary Lineker"}
        ]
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
            v = self._get_readonly_verifier()
            v.audit_anyone_but(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("truncated nat_goals pool" in m and "Alan Shearer" in m for m in messages),
                messages,
            )

    def test_anyone_but_auditor_passes_all_cycle_days(self):
        """All Anyone But puzzles (1..cycleDays) pass deterministic Tier 1 audit_anyone_but() with 0 errors."""
        with open(os.path.join(PROJECT_ROOT, "games.json"), encoding="utf-8") as f:
            games = {g["id"]: g for g in json.load(f)}
        cycle_days = int(games["anyone_but"]["cycleDays"])
        v = self._get_readonly_verifier()
        for gday in range(1, cycle_days + 1):
            v.audit_anyone_but(gday)
        errors = [i for i in v.issues if i["severity"] == "ERROR"]
        self.assertEqual(
            len(errors),
            0,
            f"Expected 0 Tier 1 errors across {cycle_days} Anyone But puzzles, found: {errors[:10]}",
        )

    def test_top_scorers_auditor_catches_duplicate_names_and_ids(self):
        dup_board = {
            "name": "Test League 2024/25",
            "scorers": [
                {
                    "player_name": "Lionel Messi",
                    "player_id": 28003,
                    "club_name": "Barcelona",
                    "goals": 30,
                    "appearances": 35,
                    "nationality": "Argentina",
                },
                {
                    "player_name": "Lionel  Messi",
                    "player_id": 999999,
                    "club_name": "Barcelona",
                    "goals": 25,
                    "appearances": 34,
                    "nationality": "Argentina",
                },
                {
                    "player_name": "Neymar",
                    "player_id": 28003,
                    "club_name": "Barcelona",
                    "goals": 20,
                    "appearances": 30,
                    "nationality": "Brazil",
                },
            ]
            + [
                {
                    "player_name": f"Player {i}",
                    "player_id": 1000 + i,
                    "club_name": "Barcelona",
                    "goals": 10,
                    "appearances": 25,
                    "nationality": "Spain",
                }
                for i in range(7)
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_top_scorers", return_value=(dup_board, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_top_scorers(999)
            err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("Duplicate scorer player_name" in m for m in err_msgs), err_msgs)
            self.assertTrue(
                any("Duplicate scorer player_id '28003'" in m for m in err_msgs), err_msgs
            )

        # Duplicate-name regression check (two distinct player_ids sharing 'Wanderson')
        wanderson_board = {
            "name": "Krasnodar (2012–2026)",
            "scorers": [
                {
                    "player_name": "Wanderson",
                    "player_id": 111001,
                    "club_name": "Krasnodar",
                    "goals": 50,
                    "appearances": 120,
                    "nationality": "Brazil",
                },
                {
                    "player_name": "Wanderson",
                    "player_id": 111002,
                    "club_name": "Krasnodar",
                    "goals": 35,
                    "appearances": 110,
                    "nationality": "Brazil",
                },
            ]
            + [
                {
                    "player_name": f"Krasnodar Player {i}",
                    "player_id": 112000 + i,
                    "club_name": "Krasnodar",
                    "goals": 25 - i,
                    "appearances": 80,
                    "nationality": "Russia",
                }
                for i in range(8)
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(wanderson_board, {})
        ):
            v_wanderson = PuzzleVerifier(fix_mode=False, dry_run=True)
            v_wanderson.audit_top_scorers(236)
            wanderson_errs = [i["message"] for i in v_wanderson.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    "Duplicate scorer player_name" in m and "Wanderson" in m for m in wanderson_errs
                ),
                wanderson_errs,
            )
            self.assertFalse(
                any("Duplicate scorer player_id" in m for m in wanderson_errs), wanderson_errs
            )

        # Real dataset check: Puzzle #236 (rebuilt in PR #100) has 10 unique player_ids and 0 errors
        v_real = PuzzleVerifier(fix_mode=False, dry_run=True)
        v_real.audit_top_scorers(236)
        real_errs = [i["message"] for i in v_real.issues if i["severity"] == "ERROR"]
        self.assertEqual(
            real_errs, [], f"Expected 0 errors on rebuilt Top Scorers #236, got: {real_errs}"
        )

    def test_top_scorers_auditor_validates_goals_and_appearances(self):
        bad_stats_board = {
            "name": "Test Stats Board",
            "scorers": [
                {
                    "player_name": "Lionel Messi",
                    "club_name": "Barcelona",
                    "goals": -2,
                    "appearances": 30,
                    "nationality": "Argentina",
                },
                {
                    "player_name": "Neymar",
                    "club_name": "Barcelona",
                    "goals": 15,
                    "appearances": -1,
                    "nationality": "Brazil",
                },
                {
                    "player_name": "Luis Suárez",
                    "club_name": "Barcelona",
                    "goals": 10,
                    "appearances": 0,
                    "nationality": "Uruguay",
                },
                {
                    "player_name": "Xavi",
                    "club_name": "Barcelona",
                    "goals": 45,
                    "appearances": 10,
                    "nationality": "Spain",
                },
                {
                    "player_name": "Andrés Iniesta",
                    "club_name": "Barcelona",
                    "goals": 15,
                    "appearances": 12,
                    "nationality": "Spain",
                },
            ]
            + [
                {
                    "player_name": f"Player {i}",
                    "club_name": "Barcelona",
                    "goals": 10,
                    "appearances": 25,
                    "nationality": "Spain",
                }
                for i in range(5)
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(bad_stats_board, {})
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_top_scorers(999)
            err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            warn_msgs = [i["message"] for i in v.issues if i["severity"] == "WARNING"]
            self.assertTrue(any("Negative goals (-2)" in m for m in err_msgs), err_msgs)
            self.assertTrue(any("Negative appearances (-1)" in m for m in err_msgs), err_msgs)
            self.assertTrue(any("10 goals with 0 appearances" in m for m in err_msgs), err_msgs)
            self.assertTrue(any("goals (45) > appearances (10)" in m for m in err_msgs), err_msgs)
            self.assertTrue(any("goals (15) > appearances (12)" in m for m in warn_msgs), warn_msgs)

    def test_transfer_destination_footy_ui_club_match_parity(self):
        # Helper parity checks against FootyUI.canonicalClub / FootyUI.isClubMatch
        self.assertEqual(footy_canonical_club("Man City"), "manchester city")
        self.assertEqual(footy_canonical_club("PSG"), "paris saint germain")
        self.assertEqual(footy_canonical_club("Athletic Bilbao"), "athletic bilbao")
        self.assertEqual(footy_canonical_club("Athletic Club"), "athletic bilbao")

        # Canonical primary catalog names pass; drifted aliases flag Non-canonical; unselectable names flag FootyUI.isClubMatch
        mixed_td = {
            "player_name": "Aymeric Laporte",
            "nationality": "Spain",
            "position": "Defender",
            "transfers": [
                {
                    "from_club_name": "Manchester City",
                    "to_club_name": "Paris Saint-Germain",
                    "transfer_date": "2024-07-01",
                    "transfer_fee": 20000000,
                },
                {
                    "from_club_name": "Unknown Ghost FC",
                    "to_club_name": "Man City",
                    "transfer_date": "2018-01-30",
                    "transfer_fee": 65000000,
                },
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_transfer_destination", return_value=(mixed_td, {})
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_transfer_destination(999)
            err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    "from_club_name 'Unknown Ghost FC'" in m and "FootyUI.isClubMatch" in m
                    for m in err_msgs
                ),
                err_msgs,
            )
            self.assertTrue(
                any("Non-canonical to_club_name 'Man City'" in m for m in err_msgs), err_msgs
            )
            self.assertFalse(
                any("from_club_name 'Manchester City'" in m for m in err_msgs), err_msgs
            )
            self.assertFalse(
                any("to_club_name 'Paris Saint-Germain'" in m for m in err_msgs), err_msgs
            )

        # Real dataset regression check: Transfer Destination Puzzle #87 (canonicalized to 'Athletic Club') passes cleanly
        v_real = PuzzleVerifier(fix_mode=False, dry_run=True)
        v_real.audit_transfer_destination(87)
        real_errs = [i["message"] for i in v_real.issues if i["severity"] == "ERROR"]
        self.assertEqual(real_errs, [], real_errs)

    def test_audit_master_entities_detects_catalog_corruption(self):
        corrupt_clubs = [
            {"club_id": 418, "name": "Real Madrid", "aliases": []},
            {"club_id": 418, "name": "Real Madrid Duplicate", "aliases": []},
            {"club_id": "custom:club:real-madrid", "name": "Real Madrid", "aliases": []},
            {"club_id": "custom:club:bad-uni", "name": "La Granja\u200e", "aliases": []},
            {"club_id": "", "name": "Broken ID FC", "aliases": []},
        ]
        corrupt_players = [
            {
                "player_id": 19726,
                "Name": "Nemanja Vidic\u200e",
                "Nationality": "Serbia",
                "Position": "Defender",
            },
            {"player_id": 68290, "Name": "Neymar", "Nationality": "Brazil", "Position": "Midfield"},
            {
                "player_id": 68290,
                "Name": "Neymar Dup",
                "Nationality": "Brazil",
                "Position": "Attack",
            },
            {
                "player_id": "custom:player:neymar-brazil-attack",
                "Name": "Neymar",
                "Nationality": "Brazil",
                "Position": "Attack",
            },
            {
                "player_id": None,
                "Name": "No ID Player",
                "Nationality": "Spain",
                "Position": "Midfield",
            },
            {
                "player_id": "custom:player:ghost-1",
                "Name": "Ghost Player",
                "Nationality": "France",
                "Position": "Attack",
            },
            {
                "player_id": "custom:player:ghost-2",
                "Name": "Ghost Player",
                "Nationality": "France",
                "Position": "Defender",
            },
        ]
        with patch(
            "scripts.verify_daily_puzzles.load_master_entities",
            return_value=(corrupt_clubs, corrupt_players, set(), set()),
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            count = v.audit_master_entities()
            self.assertGreaterEqual(count, 8)
            err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("invisible Unicode" in m and "Nemanja Vidic" in m for m in err_msgs), err_msgs
            )
            self.assertTrue(
                any("invisible Unicode" in m and "La Granja" in m for m in err_msgs), err_msgs
            )
            self.assertTrue(
                any("duplicate canonical player_id=68290" in m for m in err_msgs), err_msgs
            )
            self.assertTrue(any("duplicate canonical club_id=418" in m for m in err_msgs), err_msgs)
            self.assertTrue(
                any("broken or missing canonical player_id=None" in m for m in err_msgs), err_msgs
            )
            self.assertTrue(
                any("broken or missing canonical club_id=''" in m for m in err_msgs), err_msgs
            )
            self.assertTrue(
                any(
                    "custom player_id 'custom:player:neymar-brazil-attack' collides" in m
                    and "conflicting position" in m
                    for m in err_msgs
                ),
                err_msgs,
            )
            self.assertTrue(
                any("custom club_id 'custom:club:real-madrid' collides" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any("Ghost Player" in m and "conflicting positions" in m for m in err_msgs),
                err_msgs,
            )

    def test_audit_master_entities_detects_club_catalog_hygiene_violations(self):
        corrupt_clubs = [
            {
                "club_id": "custom:club:unknown",
                "name": 'Футбольный клуб "Локомотив" Москва',
                "market_value": 130950000,
            },
            {"club_id": "custom:club:unknown-2", "name": "Unknown", "market_value": 1000},
            {"club_id": "custom:club:unknown-3", "name": "---", "market_value": 0},
            {
                "club_id": "custom:club:a-ademia-ural",
                "name": "A\u0441ademia Ural",
                "market_value": 0,
            },
            {"club_id": 2863, "name": "América-MG", "market_value": 2005200},
            {"club_id": "custom:club:america-mg-2", "name": "América (MG)", "market_value": 0},
            # Distinct Latin-extended clubs that must NOT falsely collide
            {"club_id": "custom:club:dro", "name": "Dro", "market_value": 0},
            {"club_id": "custom:club:dross", "name": "Droß", "market_value": 0},
            {"club_id": "custom:club:ks", "name": "KS", "market_value": 0},
            {"club_id": "custom:club:lks", "name": "ŁKS", "market_value": 0},
        ]
        with patch(
            "scripts.verify_daily_puzzles.load_master_entities",
            return_value=(corrupt_clubs, [], set(), set()),
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_master_entities()
            err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("placeholder unknown club_id='custom:club:unknown'" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any("placeholder unknown club_id='custom:club:unknown-2'" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any("punctuation-only or placeholder club name '---'" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any("punctuation-only or placeholder club name 'Unknown'" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any(
                    "mixed Cyrillic/Latin homoglyph" in m and "A\u0441ademia Ural" in m
                    for m in err_msgs
                ),
                err_msgs,
            )
            self.assertTrue(
                any(
                    "duplicate normalized club name 'america mg'" in m and "América (MG)" in m
                    for m in err_msgs
                ),
                err_msgs,
            )
            self.assertFalse(
                any("Droß" in m or "'dro'" in m or "ŁKS" in m or "'ks'" in m for m in err_msgs),
                err_msgs,
            )

    def test_this_and_that_missing_appearances_emits_warning_and_strict_error(self):
        fake_engine = MagicMock()
        fake_engine.club_to_entities = {"Arsenal": {1, 2, 3}}
        fake_engine.pid_leagues = {}
        fake_engine.honours = []

        tat_puzzle = {
            "category": "club_league",
            "statement_a": "Played for Arsenal",
            "statement_b": "Played in the Premier League",
            "answer_names": ["Thierry Henry", "Dennis Bergkamp", "Patrick Vieira", "Bukayo Saka"],
        }

        with patch(
            "scripts.verify_daily_puzzles.load_this_and_that", return_value=(tat_puzzle, {})
        ):
            # Default mode: WARNING + recorded in skipped_league_checks
            v_warn = PuzzleVerifier(fix_mode=False, dry_run=True, strict_league_data=False)
            v_warn._tat_engine = fake_engine
            v_warn.audit_this_and_that(42)
            self.assertEqual(len(v_warn.skipped_league_checks), 1)
            warns = [
                i
                for i in v_warn.issues
                if i["severity"] == "WARNING" and "appearances.csv missing" in i["message"]
            ]
            self.assertEqual(len(warns), 1, v_warn.issues)

            # Strict mode: ERROR
            v_strict = PuzzleVerifier(fix_mode=False, dry_run=True, strict_league_data=True)
            v_strict._tat_engine = fake_engine
            v_strict.audit_this_and_that(42)
            self.assertEqual(len(v_strict.skipped_league_checks), 1)
            errs = [
                i
                for i in v_strict.issues
                if i["severity"] == "ERROR" and "appearances.csv missing" in i["message"]
            ]
            self.assertEqual(len(errs), 1, v_strict.issues)

    def test_cli_all_days_and_dry_run_no_write(self):
        tmpdir = tempfile.mkdtemp(prefix="test_verifier_dry_run_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        fake_games_path = os.path.join(tmpdir, "games.json")
        with open(fake_games_path, "w", encoding="utf-8") as f:
            json.dump(
                [
                    {
                        "id": "top_transfers",
                        "name": "Top Transfers",
                        "cycleDays": 3,
                        "launchDate": "2026-07-27",
                    },
                    {
                        "id": "top_scorers",
                        "name": "Top Scorers",
                        "cycleDays": 2,
                        "launchDate": "2026-07-27",
                    },
                ],
                f,
            )

        audited_calls = []

        def fake_run_audit(self_v, gid, pnum):
            audited_calls.append((gid, pnum))
            return "Q", "S", {"type": "standard"}

        orig_cwd = os.getcwd()
        os.chdir(tmpdir)
        self.addCleanup(lambda: os.chdir(orig_cwd))

        with (
            patch("scripts.verify_daily_puzzles.GAMES_JSON", fake_games_path),
            patch("scripts.verify_daily_puzzles.verify_nationality_taxonomy", return_value=[]),
            patch.object(PuzzleVerifier, "audit_master_entities", return_value=0) as mock_master,
            patch.object(
                PuzzleVerifier, "run_deterministic_audit", autospec=True, side_effect=fake_run_audit
            ),
            patch(
                "sys.argv",
                [
                    "verify_daily_puzzles.py",
                    "--all-days",
                    "--no-ai-guard",
                    "--no-fix",
                    "--no-report-sheet",
                    "--dry-run",
                ],
            ),
        ):
            verifier_main()

        self.assertEqual(mock_master.call_count, 1)
        self.assertEqual(
            audited_calls,
            [
                ("top_transfers", 1),
                ("top_transfers", 2),
                ("top_transfers", 3),
                ("top_scorers", 1),
                ("top_scorers", 2),
            ],
        )
        self.assertFalse(
            os.path.exists(os.path.join(tmpdir, "reports")),
            "--dry-run must never create reports/ or write audit_<date>.json",
        )

    def test_model_health_tracker_skips_404_model_after_first_failure(self):
        """A model returning HTTP 404 is probed only once across multiple call_ai_api invocations."""
        tracker = ModelHealthTracker()
        limiter = ProviderRateLimiter(min_interval_sec=0.0)
        call_counts = {}

        class FakeResp:
            status = 200

            def read(self):
                return json.dumps(
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [{"text": '{"all_factual": true, "notes": "ok"}'}]
                                }
                            }
                        ]
                    }
                ).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        first_model = PRIMARY_AI_MODELS[0]["model"]
        second_model = PRIMARY_AI_MODELS[1]["model"]

        def fake_urlopen(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            call_counts[model_name] = call_counts.get(model_name, 0) + 1
            if model_name == first_model:
                raise urllib.error.HTTPError(req.full_url, 404, "Not Found", Message(), None)
            return FakeResp()

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_GEMINI_KEY"}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            for _ in range(4):
                res = call_ai_api(
                    PRIMARY_AI_MODELS,
                    "sys",
                    "usr",
                    health_tracker=tracker,
                    rate_limiter=limiter,
                )
                self.assertTrue(res.get("all_factual"))
                self.assertIn(second_model, res.get("model_used", ""))

        self.assertEqual(call_counts.get(first_model), 1)
        self.assertEqual(call_counts.get(second_model), 4)
        self.assertTrue(tracker.is_unhealthy("gemini", first_model))

    def test_call_ai_api_honors_retry_after_header_on_429(self):
        """HTTP 429 honors Retry-After header instead of sleeping a fixed 2.0s."""
        tracker = ModelHealthTracker()
        limiter = ProviderRateLimiter(min_interval_sec=0.0)
        attempts = {"count": 0}
        sleeps = []

        class FakeResp:
            status = 200

            def read(self):
                return json.dumps(
                    {"candidates": [{"content": {"parts": [{"text": '{"verified": true}'}]}}]}
                ).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=25):
            attempts["count"] += 1
            if attempts["count"] == 1:
                hdrs = Message()
                hdrs["Retry-After"] = "0.25"
                raise urllib.error.HTTPError(req.full_url, 429, "Too Many Requests", hdrs, None)
            return FakeResp()

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_GEMINI_KEY"}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
            patch(
                "scripts.verify_daily_puzzles.time.sleep", side_effect=lambda s: sleeps.append(s)
            ),
        ):
            res = call_ai_api(
                PRIMARY_AI_MODELS,
                "sys",
                "usr",
                health_tracker=tracker,
                rate_limiter=limiter,
            )

        self.assertTrue(res.get("verified"))
        self.assertEqual(attempts["count"], 2)
        self.assertIn(0.25, sleeps)
        self.assertNotIn(2.0, sleeps)

    def test_free_tier_pacing_defaults_and_max_workers(self):
        """Free-tier pacing defaults keep Gemini verification within 15 RPM and 2 workers."""
        self.assertGreaterEqual(DEFAULT_PROVIDER_MIN_INTERVAL_SEC, 4.0)
        sig = inspect.signature(execute_tier2_tasks)
        self.assertEqual(sig.parameters["max_workers"].default, 2)

    def test_model_health_tracker_trips_immediately_on_daily_429_exhaustion(self):
        """Daily RPD exhaustion on HTTP 429 marks the model unhealthy immediately without retrying."""
        tracker = ModelHealthTracker()
        limiter = ProviderRateLimiter(min_interval_sec=0.0)
        call_counts = {}
        sleeps = []

        class FakeResp:
            status = 200

            def read(self):
                return json.dumps(
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [{"text": '{"all_factual": true, "notes": "ok"}'}]
                                }
                            }
                        ]
                    }
                ).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        daily_quota_payload = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests (GenerateRequestsPerDayPerProjectPerModel-FreeTier)",
                }
            }
        ).encode("utf-8")

        first_model = PRIMARY_AI_MODELS[0]["model"]
        second_model = PRIMARY_AI_MODELS[1]["model"]

        def fake_urlopen(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            call_counts[model_name] = call_counts.get(model_name, 0) + 1
            if model_name == first_model:
                raise urllib.error.HTTPError(
                    req.full_url,
                    429,
                    "Too Many Requests",
                    Message(),
                    io.BytesIO(daily_quota_payload),
                )
            return FakeResp()

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_GEMINI_KEY"}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
            patch(
                "scripts.verify_daily_puzzles.time.sleep", side_effect=lambda s: sleeps.append(s)
            ),
        ):
            for _ in range(3):
                res = call_ai_api(
                    PRIMARY_AI_MODELS,
                    "sys",
                    "usr",
                    health_tracker=tracker,
                    rate_limiter=limiter,
                )
                self.assertTrue(res.get("all_factual"))
                self.assertIn(second_model, res.get("model_used", ""))

        self.assertEqual(call_counts.get(first_model), 1)
        self.assertEqual(call_counts.get(second_model), 3)
        self.assertEqual(sleeps, [])
        self.assertTrue(tracker.is_unhealthy("gemini", first_model))
        self.assertEqual(tracker.get_unhealthy()[("gemini", first_model)]["code"], 429)

    def test_model_health_tracker_trips_on_repeated_transient_429_and_resets_on_success(self):
        """Transient 429s reset on retry success, while repeated 429s trip ModelHealthTracker."""
        tracker = ModelHealthTracker()
        limiter = ProviderRateLimiter(min_interval_sec=0.0)
        flash_calls = {"count": 0}

        class FakeResp:
            status = 200

            def read(self):
                return json.dumps(
                    {"candidates": [{"content": {"parts": [{"text": '{"verified": true}'}]}}]}
                ).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        first_model = PRIMARY_AI_MODELS[0]["model"]
        second_model = PRIMARY_AI_MODELS[1]["model"]

        # First call: 1 transient 429 then 200 OK -> streak resets, model stays healthy.
        def fake_transient_then_ok(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            if model_name == first_model:
                flash_calls["count"] += 1
                if flash_calls["count"] == 1:
                    raise urllib.error.HTTPError(
                        req.full_url, 429, "Too Many Requests", Message(), None
                    )
            return FakeResp()

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_GEMINI_KEY"}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_transient_then_ok),
            patch("scripts.verify_daily_puzzles.time.sleep", return_value=None),
        ):
            res_ok = call_ai_api(
                PRIMARY_AI_MODELS,
                "sys",
                "usr",
                health_tracker=tracker,
                rate_limiter=limiter,
            )
            self.assertTrue(res_ok.get("verified"))
            self.assertFalse(tracker.is_unhealthy("gemini", first_model))

        # Subsequent calls: first_model returns 429 repeatedly -> trips circuit breaker.
        repeated_counts = {}

        def fake_repeated_429(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            repeated_counts[model_name] = repeated_counts.get(model_name, 0) + 1
            if model_name == first_model:
                raise urllib.error.HTTPError(
                    req.full_url, 429, "Too Many Requests", Message(), None
                )
            return FakeResp()

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_GEMINI_KEY"}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_repeated_429),
            patch("scripts.verify_daily_puzzles.time.sleep", return_value=None),
        ):
            for _ in range(3):
                res = call_ai_api(
                    PRIMARY_AI_MODELS,
                    "sys",
                    "usr",
                    health_tracker=tracker,
                    rate_limiter=limiter,
                )
                self.assertTrue(res.get("verified"))
                self.assertIn(second_model, res.get("model_used", ""))

        # Probed twice on the first failing call (attempt 0 + retry attempt 1), then skipped on calls 2 & 3.
        self.assertEqual(repeated_counts.get(first_model), 2)
        self.assertEqual(repeated_counts.get(second_model), 3)
        self.assertTrue(tracker.is_unhealthy("gemini", first_model))

    def test_batched_player_chain_csv_rewrites_once_for_three_steps(self):
        """Updating 3 steps of daily_player_chain_games.csv triggers exactly 1 file write instead of 3."""
        tmpdir = tempfile.mkdtemp(prefix="test_batch_csv_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        csv_path = os.path.join(tmpdir, "daily_player_chain_games.csv")

        fieldnames = ["game_day", "step_number", "club", "active_clubs", "valid_players"]
        step1_players = ["Thierry Henry"] + [f"Arsenal Player {i}" for i in range(1, 10)]
        initial_rows = [
            {
                "game_day": "7",
                "step_number": "1",
                "club": "Arsenal",
                "active_clubs": '["Arsenal"]',
                "valid_players": json.dumps(step1_players),
            },
            {
                "game_day": "7",
                "step_number": "2",
                "club": "Barcelona",
                "active_clubs": '["Arsenal", "Barcelona"]',
                "valid_players": '["Thierry Henry"]',
            },
            {
                "game_day": "7",
                "step_number": "3",
                "club": "Chelsea",
                "active_clubs": '["Arsenal", "Barcelona", "Chelsea"]',
                "valid_players": '["Cesc Fabregas"]',
            },
            {
                "game_day": "7",
                "step_number": "4",
                "club": "AC Milan",
                "active_clubs": '["Arsenal", "Barcelona", "Chelsea", "AC Milan"]',
                "valid_players": '["Olivier Giroud"]',
            },
        ]
        with open(csv_path, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(initial_rows)

        game_meta = {
            "player_chain": (
                7,
                "Q",
                "S",
                {
                    "type": "player_chain",
                    "target": "Cesc Fabregas",
                    "steps": [
                        {
                            "step_number": 1,
                            "active_clubs": ["Arsenal"],
                            "valid_players": list(step1_players),
                        },
                        {
                            "step_number": 2,
                            "active_clubs": ["Arsenal", "Barcelona"],
                            "valid_players": ["Thierry Henry"],
                        },
                        {
                            "step_number": 3,
                            "active_clubs": ["Arsenal", "Barcelona", "Chelsea"],
                            "valid_players": ["Cesc Fabregas"],
                        },
                        {
                            "step_number": 4,
                            "active_clubs": ["Arsenal", "Barcelona", "Chelsea", "AC Milan"],
                            "valid_players": ["Olivier Giroud"],
                        },
                    ],
                },
            )
        }

        def fake_pool_ai(gid, p_num, s_num, c_desc, existing, **kwargs):
            return {
                "status": "success",
                "missing_added": [f"Verified Player Step {s_num}"],
                "primary_model": "gemini-2.5-flash (Search Grounded)",
                "notes": "ok",
            }

        orig_cwd = os.getcwd()
        os.chdir(tmpdir)
        self.addCleanup(lambda: os.chdir(orig_cwd))

        from scripts.verify_daily_puzzles import _atomic_write_csv as real_atomic_write

        v = PuzzleVerifier(fix_mode=True, dry_run=False)
        v.all_players.extend(
            [
                {
                    "Name": f"Verified Player Step {s}",
                    "player_id": 999000 + s,
                    "Nationality": "France",
                    "Position": "Midfield",
                    "MarketValue": 50_000_000,
                }
                for s in (2, 3, 4)
            ]
        )
        with (
            patch(
                "scripts.verify_daily_puzzles.cross_examine_pool_with_ai", side_effect=fake_pool_ai
            ),
            patch(
                "scripts.verify_daily_puzzles._atomic_write_csv", wraps=real_atomic_write
            ) as mock_write,
        ):
            execute_tier2_tasks(v, game_meta, max_workers=3, dry_run=False, fix_mode=True)

        self.assertEqual(
            mock_write.call_count,
            1,
            f"Expected exactly 1 batched CSV write, got {mock_write.call_count}",
        )
        with open(csv_path, encoding="utf-8") as f:
            rows_by_step = {
                int(r["step_number"]): json.loads(r["valid_players"]) for r in csv.DictReader(f)
            }
        self.assertEqual(
            rows_by_step[1],
            step1_players
            + [
                "Verified Player Step 2",
                "Verified Player Step 3",
                "Verified Player Step 4",
            ],
        )
        self.assertIn("Verified Player Step 2", rows_by_step[2])
        self.assertIn("Verified Player Step 3", rows_by_step[2])
        self.assertIn("Verified Player Step 4", rows_by_step[2])
        self.assertIn("Verified Player Step 3", rows_by_step[3])
        self.assertIn("Verified Player Step 4", rows_by_step[3])
        self.assertIn("Verified Player Step 4", rows_by_step[4])

    def test_tier2_deterministic_ordering_regardless_of_worker_completion_order(self):
        """verifier.ai_checks, verifier.issues, and verifier.fixes remain deterministically ordered."""
        game_meta = {
            "top_transfers": (10, "Q1", "S1", {"type": "standard"}),
            "transfer_destination": (10, "Q2", "S2", {"type": "transfer_destination"}),
            "player_chain": (
                10,
                "Q3",
                "S3",
                {
                    "type": "player_chain",
                    "target": "Test Target",
                    "steps": [
                        {"step_number": 2, "active_clubs": ["A", "B"], "valid_players": ["P1"]},
                        {
                            "step_number": 3,
                            "active_clubs": ["A", "B", "C"],
                            "valid_players": ["P1"],
                        },
                    ],
                },
            ),
            "anyone_but": (
                10,
                "Q4",
                "S4",
                {
                    "type": "anyone_but",
                    "excluded_player": "Star",
                    "tables": [
                        {"table_number": 1, "label": "T1", "answers": ["A1"]},
                        {"table_number": 2, "label": "T2", "answers": ["A2"]},
                    ],
                },
            ),
        }

        # Invert completion timing so the last tasks finish first
        delays = {
            ("top_transfers", None): 0.25,
            ("transfer_destination", None): 0.20,
            ("player_chain", 2): 0.15,
            ("player_chain", 3): 0.10,
            ("anyone_but", 1): 0.05,
            ("anyone_but", 2): 0.01,
        }

        def fake_fact(gid, p_num, q, s, **kwargs):
            time.sleep(delays[(gid, None)])
            return {
                "consensus": True,
                "all_factual": False,
                "confirmed_discrepancy": True,
                "primary_model": "m1",
                "secondary_model": "m2",
                "notes": f"issue-{gid}",
            }

        def fake_pool(gid, p_num, sub_num, c_desc, existing, **kwargs):
            time.sleep(delays[(gid, sub_num)])
            return {
                "status": "success",
                "missing_added": [f"New-{gid}-{sub_num}"],
                "primary_model": "m1",
                "notes": "ok",
            }

        v = PuzzleVerifier(fix_mode=True, dry_run=True)
        v.all_players.extend(
            [
                {"Name": "New-player_chain-2", "player_id": 999102, "MarketValue": 50_000_000},
                {"Name": "New-player_chain-3", "player_id": 999103, "MarketValue": 50_000_000},
                {"Name": "New-anyone_but-1", "player_id": 999201, "MarketValue": 50_000_000},
                {"Name": "New-anyone_but-2", "player_id": 999202, "MarketValue": 50_000_000},
            ]
        )
        with (
            patch("scripts.verify_daily_puzzles.cross_examine_fact_with_ai", side_effect=fake_fact),
            patch("scripts.verify_daily_puzzles.cross_examine_pool_with_ai", side_effect=fake_pool),
            patch("scripts.verify_daily_puzzles.update_player_chain_pools"),
            patch("scripts.verify_daily_puzzles.update_anyone_but_pools"),
        ):
            execute_tier2_tasks(v, game_meta, max_workers=4, dry_run=False, fix_mode=True)

        check_keys = [
            (c.get("game_id") or c.get("game"), c.get("step") or c.get("table"))
            for c in v.ai_checks
        ]
        self.assertEqual(
            check_keys,
            [
                ("top_transfers", None),
                ("transfer_destination", None),
                ("player_chain", 2),
                ("player_chain", 3),
                ("anyone_but", 1),
                ("anyone_but", 2),
            ],
        )

        ai_issue_games = [
            i["game_id"] for i in v.issues if "AI Consensus Discrepancy" in i["message"]
        ]
        self.assertEqual(ai_issue_games, ["top_transfers", "transfer_destination"])

        fix_details = [f["detail"] for f in v.fixes if f["action"] == "expand_pool"]
        self.assertEqual(
            fix_details,
            [
                "Added verified teammate 'New-player_chain-2' to Step 2",
                "Added verified teammate 'New-player_chain-3' to Step 3",
                "Added verified player 'New-anyone_but-1' to Table 1",
                "Added verified player 'New-anyone_but-2' to Table 2",
            ],
        )

    def test_tier2_parallel_benchmark_beats_sequential_baseline(self):
        """
        Mocked 7-game Tier 2 benchmark (13 primary calls + 6 consensus calls at 1.0s latency each)
        drops from ~25s sequential baseline to under 6s with max_workers=4.
        """
        game_meta = {
            "top_transfers": (1, "Q", "S", {"type": "standard"}),
            "transfer_destination": (1, "Q", "S", {"type": "transfer_destination"}),
            "top_scorers": (1, "Q", "S", {"type": "standard"}),
            "club_connect": (1, "Q", "S", {"type": "standard"}),
            "player_chain": (
                1,
                "Q",
                "S",
                {
                    "type": "player_chain",
                    "target": "Target",
                    "steps": [
                        {
                            "step_number": 2,
                            "active_clubs": ["C1", "C2"],
                            "valid_players": ["Existing"],
                        },
                        {
                            "step_number": 3,
                            "active_clubs": ["C1", "C2", "C3"],
                            "valid_players": ["Existing"],
                        },
                        {
                            "step_number": 4,
                            "active_clubs": ["C1", "C2", "C3", "C4"],
                            "valid_players": ["Existing"],
                        },
                    ],
                },
            ),
            "passport_fc": (
                1,
                "Q",
                "S",
                {
                    "type": "passport_fc",
                    "club": "Arsenal",
                    "steps": [
                        {"step_number": 2, "nationality": "France", "valid_players": ["Existing"]},
                        {"step_number": 3, "nationality": "Spain", "valid_players": ["Existing"]},
                        {"step_number": 4, "nationality": "Brazil", "valid_players": ["Existing"]},
                    ],
                },
            ),
            "anyone_but": (
                1,
                "Q",
                "S",
                {
                    "type": "anyone_but",
                    "excluded_player": "Star",
                    "tables": [
                        {"table_number": 1, "label": "T1", "answers": ["Existing"]},
                        {"table_number": 2, "label": "T2", "answers": ["Existing"]},
                        {"table_number": 3, "label": "T3", "answers": ["Existing"]},
                    ],
                },
            ),
        }

        call_counter = {"primary": 0, "consensus": 0}
        counter_lock = __import__("threading").Lock()

        class FakeResp:
            status = 200

            def __init__(self, payload_dict):
                self._raw = json.dumps(
                    {"candidates": [{"content": {"parts": [{"text": json.dumps(payload_dict)}]}}]}
                ).encode("utf-8")

            def read(self):
                return self._raw

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=25):
            body = json.loads(req.data.decode("utf-8"))
            sys_parts = (body.get("systemInstruction") or {}).get("parts") or []
            sys_text = "".join(p.get("text", "") for p in sys_parts if isinstance(p, dict))
            user_text = body["contents"][0]["parts"][0]["text"]
            prompt_text = f"{sys_text}\n{user_text}"
            time.sleep(1.0)
            if "strict football historian referee" in prompt_text:
                with counter_lock:
                    call_counter["consensus"] += 1
                return FakeResp({"verified": True, "reason": "Confirmed"})
            with counter_lock:
                call_counter["primary"] += 1
            if (
                "Criteria: Played for all of these clubs during their career: C1 & C2\n"
                in prompt_text
            ):
                return FakeResp({"qualifying_players": ["Cand1", "Cand2", "Cand3"]})
            if "Criteria: Played for Arsenal and is of France nationality\n" in prompt_text:
                return FakeResp({"qualifying_players": ["Cand4", "Cand5", "Cand6"]})
            if "qualifying_players" in prompt_text:
                return FakeResp({"qualifying_players": ["Existing"]})
            return FakeResp({"all_factual": True, "notes": "ok"})

        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        tracker = ModelHealthTracker()
        limiter = ProviderRateLimiter(min_interval_sec=0.02)

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_GEMINI_KEY"}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            t0 = time.monotonic()
            execute_tier2_tasks(
                v,
                game_meta,
                max_workers=4,
                dry_run=True,
                fix_mode=False,
                health_tracker=tracker,
                rate_limiter=limiter,
            )
            elapsed = time.monotonic() - t0

        self.assertEqual(call_counter["primary"], 13)
        self.assertEqual(call_counter["consensus"], 6)
        self.assertEqual(len(v.ai_checks), 13)
        self.assertLess(
            elapsed,
            6.0,
            f"Expected parallel 19-call benchmark with max_workers=4 to finish in < 6.0s, took {elapsed:.2f}s",
        )

    def test_audit_master_entities_flags_colliding_custom_player_id(self):
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        # Baseline master catalog must have 0 errors
        self.assertEqual(v.audit_master_entities(), 0, f"Unexpected baseline issues: {v.issues}")

        # Inject a colliding custom:player:* record matching an existing numeric Transfermarkt player
        v.all_players.append(
            {
                "player_id": "custom:player:lionel-messi-argentina-goalkeeper",
                "Name": "Lionel Messi",
                "Nationality": "Argentina",
                "Position": "Goalkeeper",
                "MarketValue": 0,
            }
        )
        v.issues.clear()
        found = v.audit_master_entities()
        self.assertGreaterEqual(found, 1)
        messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("collides with numeric Transfermarkt player_id" in m for m in messages),
            messages,
        )

    def test_audit_master_entities_flags_womens_club_and_cross_group_alias_conflicts(self):
        poisoned_alias_cfg = {
            "version": 1,
            "clubs": {
                "groups": [
                    {
                        "display_name": "Chelsea",
                        "aliases": ["Chelsea FC", "Chelsea Women"],
                        "hidden": False,
                    },
                    {
                        "display_name": "Alpha Synthetic FC",
                        "aliases": ["Shared Club Alias"],
                        "hidden": False,
                    },
                    {
                        "display_name": "Beta Synthetic FC",
                        "aliases": ["shared-club alias"],
                        "hidden": False,
                    },
                ],
                "hidden_standalone": [],
            },
            "players": {
                "groups": [
                    {
                        "display_name": "Orphaned Player (All)",
                        "aliases": ["Orphaned Player"],
                        "hidden": False,
                    },
                    {
                        "display_name": "Player One",
                        "aliases": ["Ángel Shared"],
                        "hidden": False,
                    },
                    {
                        "display_name": "Player Two",
                        "aliases": ["Angel Shared"],
                        "hidden": False,
                    },
                ],
                "hidden": [],
            },
        }
        with patch(
            "scripts.verify_daily_puzzles.load_aliases_config",
            return_value=poisoned_alias_cfg,
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_master_entities()
            errors = [i for i in v.issues if i.get("severity") == "ERROR"]
            self.assertTrue(
                any(
                    i.get("entity_type") == "club"
                    and i.get("entity_val") == "Chelsea"
                    and "Chelsea Women" in i.get("message", "")
                    for i in errors
                ),
                errors,
            )
            self.assertTrue(
                any(
                    i.get("entity_type") == "club" and "shared club alias" in i.get("message", "")
                    for i in errors
                ),
                errors,
            )
            self.assertTrue(
                any(
                    i.get("entity_type") == "player"
                    and i.get("entity_val") == "Orphaned Player (All)"
                    and "Orphaned '(All)'" in i.get("message", "")
                    for i in errors
                ),
                errors,
            )
            self.assertTrue(
                any(
                    i.get("entity_type") == "player" and "angel shared" in i.get("message", "")
                    for i in errors
                ),
                errors,
            )

    def test_audit_master_entities_flags_career_db_alias_collision_mangled_names_and_custom_id_drift(
        self,
    ):
        from scripts.alias_utils import is_mangled_club_name, validate_aliases_config

        # Sanity check is_mangled_club_name on valid vs mangled names
        self.assertTrue(is_mangled_club_name("de Foot Montréal"))
        self.assertTrue(is_mangled_club_name("du Havre"))
        self.assertTrue(is_mangled_club_name("Football de Nantes"))
        self.assertTrue(is_mangled_club_name("Football Groningen"))
        self.assertFalse(is_mangled_club_name("De Graafschap"))
        self.assertFalse(is_mangled_club_name("Club de Foot Montréal"))
        self.assertFalse(is_mangled_club_name("Football Club de Nantes"))
        self.assertFalse(is_mangled_club_name("Football School"))

        # Synthetic career DB collision (New York City vs New York with disjoint high-roster sets)
        synthetic_c2e = {
            "New York City": {f"nycfc_{i}" for i in range(135)},
            "New York": {f"nyrb_{i}" for i in range(208)} | {"nycfc_0", "nycfc_1"},
        }
        poisoned_cfg = {
            "version": 1,
            "clubs": {
                "groups": [
                    {
                        "display_name": "New York City",
                        "aliases": ["New York"],
                        "hidden": False,
                    },
                    {
                        "display_name": "de Foot Montréal",
                        "aliases": ["Football Groningen"],
                        "hidden": False,
                    },
                ],
                "hidden_standalone": [],
            },
            "players": {"groups": [], "hidden": []},
        }
        violations = validate_aliases_config(poisoned_cfg, club_to_entities=synthetic_c2e)
        codes = {v["code"] for v in violations}
        self.assertIn("club_career_db_collision", codes, violations)
        self.assertIn("mangled_club_name", codes, violations)

        # Synthetic all_clubs.json with mangled club names and makeCustomClubId() round-trip drift
        poisoned_clubs = [
            {"club_id": 40058, "name": "New York City", "market_value": 10000000},
            {
                "club_id": "custom:club:de-foot-montreal",
                "name": "de Foot Montréal",
                "market_value": 0,
            },
            {
                "club_id": "custom:club:football-de-nantes",
                "name": "Football de Nantes",
                "market_value": 0,
            },
            {"club_id": "custom:club:fc-pune-city", "name": "Pune City", "market_value": 10000},
            {
                "club_id": "custom:club:de-graafschap",
                "name": "De Graafschap",
                "market_value": 10000,
            },
        ]
        with (
            patch("scripts.verify_daily_puzzles.load_aliases_config", return_value=poisoned_cfg),
            patch.object(
                PuzzleVerifier,
                "_get_career_db_entities",
                return_value=(synthetic_c2e, {}, {}),
            ),
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.all_clubs = poisoned_clubs
            v.all_players = []
            v.audit_master_entities()
            errors = [i for i in v.issues if i.get("severity") == "ERROR"]
            messages = [i.get("message", "") for i in errors]
            self.assertTrue(
                any("merges distinct career rosters" in m and "New York" in m for m in messages),
                messages,
            )
            self.assertTrue(
                any("mangled/truncated club name 'de Foot Montréal'" in m for m in messages),
                messages,
            )
            self.assertTrue(
                any("mangled/truncated club name 'Football de Nantes'" in m for m in messages),
                messages,
            )
            self.assertTrue(
                any(
                    "fails makeCustomClubId() round-trip" in m and "fc-pune-city" in m
                    for m in messages
                ),
                messages,
            )
            self.assertFalse(
                any("De Graafschap" in m for m in messages),
                messages,
            )

    def test_player_chain_flags_non_monotonic_pool_and_missing_target(self):
        bad_pc = {
            "target_player": "Lionel Messi",
            "target_nationality": "Argentina",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Barcelona",
                    "active_clubs": ["Barcelona"],
                    "valid_players": ["Lionel Messi", "Neymar"],
                },
                {
                    "step_number": 2,
                    "club": "Paris Saint-Germain",
                    "active_clubs": ["Barcelona", "Paris Saint-Germain"],
                    # Grows from 2 -> 3 (non-monotonic) AND omits target_player Lionel Messi
                    "valid_players": ["Neymar", "Xavi", "Andrés Iniesta"],
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_player_chain", return_value=(bad_pc, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_player_chain(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("pool increased from 2 to 3" in m for m in messages),
                messages,
            )
            self.assertTrue(
                any("does not include target_player 'Lionel Messi'" in m for m in messages),
                messages,
            )

    def test_player_chain_flags_homonym_valid_player_id_monotonicity_drop(self):
        """Step 2 introducing a homonym player_id omitted from Step 1 must fail verification."""
        homonym_drop_pc = {
            "target_player": "Martin Ødegaard",
            "target_player_id": 316264,
            "target_nationality": "Norway",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Norway",
                    "active_clubs": ["Norway"],
                    "valid_players": ["Marcus Pedersen", "Martin Ødegaard"],
                    # Drops Marcus Pedersen (41609), keeping only homonym 583404
                    "valid_player_ids": [583404, 316264],
                },
                {
                    "step_number": 2,
                    "club": "Strømsgodset",
                    "active_clubs": ["Norway", "Strømsgodset"],
                    # Same display name "Marcus Pedersen", but different player_id 41609
                    "valid_players": ["Marcus Pedersen", "Martin Ødegaard"],
                    "valid_player_ids": [41609, 316264],
                },
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_player_chain",
            return_value=(homonym_drop_pc, {}),
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_player_chain(998)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("valid_player_ids subset monotonicity" in m and "41609" in m for m in messages),
                messages,
            )

    def test_player_chain_passes_when_homonym_valid_player_ids_are_retained(self):
        """Retaining both homonym player_ids in Step 1 satisfies valid_player_ids monotonicity."""
        homonym_ok_pc = {
            "target_player": "Martin Ødegaard",
            "target_player_id": 316264,
            "target_nationality": "Norway",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Norway",
                    "active_clubs": ["Norway"],
                    "valid_players": ["Marcus Pedersen", "Marcus Pedersen", "Martin Ødegaard"],
                    "valid_player_ids": [41609, 583404, 316264],
                },
                {
                    "step_number": 2,
                    "club": "Strømsgodset",
                    "active_clubs": ["Norway", "Strømsgodset"],
                    "valid_players": ["Marcus Pedersen", "Martin Ødegaard"],
                    "valid_player_ids": [41609, 316264],
                },
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_player_chain",
            return_value=(homonym_ok_pc, {}),
        ):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_player_chain(997)
            errors = [i for i in v.issues if i["severity"] == "ERROR"]
            self.assertEqual(errors, [], errors)

    def test_passport_fc_flags_wrong_player_nationality_against_catalog(self):
        bad_pfc = {
            "club": "Barcelona",
            "steps": [
                {
                    "step_number": 1,
                    "nationality": "Brazil",
                    # Lionel Messi is Argentina in all_players.json, not Brazil
                    "valid_players": ["Neymar", "Lionel Messi"],
                }
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_passport_fc", return_value=(bad_pfc, {})):
            v = PuzzleVerifier(fix_mode=False, dry_run=True)
            v.audit_passport_fc(999)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    "Lionel Messi" in m and "nationality mismatch vs all_players.json" in m
                    for m in messages
                ),
                messages,
            )

    def test_teammates_flags_self_duplicate_nonpositive_matches_and_cross_mode_mismatch(self):
        def _tm(pid, name, val, matches=10, clubs=None):
            return {
                "player_id": pid,
                "name": name,
                "nationality": "Spain",
                "peak_value_eur": val,
                "image_url": f"https://img.a.transfermarkt.technology/portrait/header/{pid}.jpg",
                "shared_clubs": clubs if clubs is not None else ["Barcelona"],
                "matches_together": matches,
            }

        bad_tm = {
            "main_player": {
                "player_id": 28003,
                "name": "Lionel Messi",
                "nationality": "Argentina",
                "peak_value_eur": 180_000_000,
            },
            "teammates": [
                # Round 1: self-teammate
                _tm(28003, "Lionel Messi", 180_000_000, matches=50),
                # Round 2: valid Neymar, but cross-mode club mismatch with fake played_with
                _tm(68290, "Neymar", 150_000_000, matches=100, clubs=["Real Madrid"]),
                # Round 3: duplicate Neymar
                _tm(68290, "Neymar", 140_000_000, matches=100, clubs=["Barcelona"]),
                # Round 4: matches_together <= 0
                _tm(44352, "Luis Suárez", 120_000_000, matches=0),
                _tm(7607, "Xavi", 90_000_000, matches=200),
                _tm(7600, "Andrés Iniesta", 85_000_000, matches=200),
                _tm(65230, "Sergio Busquets", 80_000_000, matches=200),
                _tm(18944, "Gerard Piqué", 75_000_000, matches=200),
                _tm(69751, "Jordi Alba", 70_000_000, matches=200),
                _tm(74857, "Marc-André ter Stegen", 65_000_000, matches=200),
            ],
        }
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        # Seed played_with cross-mode map for (lionel messi, neymar) -> Barcelona only
        v._played_with_pair_clubs = {
            tuple(sorted((normalize_str("Lionel Messi"), normalize_str("Neymar")))): {
                v._normalize_club_key("Barcelona")
            }
        }
        with patch("fetch_daily.load_teammates", return_value=(bad_tm, {})):
            v.audit_teammates(999)
        messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        self.assertTrue(any("as own teammate" in m for m in messages), messages)
        self.assertTrue(any("Duplicate teammate 'Neymar'" in m for m in messages), messages)
        self.assertTrue(any("non-positive matches_together" in m for m in messages), messages)
        self.assertTrue(any("Cross-mode shared_clubs mismatch" in m for m in messages), messages)

    def test_supporting_datasets_audit_flags_invalid_summary_and_historical_careers(self):
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        # Baseline repo supporting datasets must pass with 0 errors
        self.assertEqual(
            v.audit_supporting_datasets(root_dir=PROJECT_ROOT),
            0,
            f"Unexpected baseline dataset issues: {v.issues}",
        )

        # Inject regressions in a temporary workspace
        tmp_dir = tempfile.mkdtemp(prefix="fa_dataset_audit_")
        try:
            os.makedirs(os.path.join(tmp_dir, "data"), exist_ok=True)
            shutil.copy(
                os.path.join(PROJECT_ROOT, "data", "nationality_taxonomy.json"),
                os.path.join(tmp_dir, "data", "nationality_taxonomy.json"),
            )
            bad_pcs = {
                "version": 1,
                "count": 999,  # count mismatch
                "profiles": {
                    "999999999": {
                        "player_id": 999999999,  # missing from all_players.json
                        "name": "Ghost Player",
                        "nationality": "Narnia",  # unmapped nationality
                        "peak_market_value": -5,  # negative stat
                        "club": {"appearances": -1, "clubs": ["", 123]},
                        "international": {"caps": 0, "goals": -2},
                        "overall": {"total_goals": 0},
                    },
                    "28003": {
                        "player_id": 28003,
                        "name": "Zero Club Contradiction",
                        "nationality": "Argentina",
                        "peak_market_value": 10000000,
                        "club": {"appearances": 0, "goals": 0, "assists": 0, "clubs": []},
                        "international": {
                            "caps": 60,
                            "goals": 5,
                            "world_cup_goals": 4,
                            "euro_goals": 0,
                            "copa_america_goals": 0,
                            "qualifier_goals": 3,
                            "friendly_goals": 0,
                        },
                        "overall": {
                            "total_appearances": 99,
                            "total_goals": 99,
                            "total_assists": 0,
                            "total_ga": 100,
                        },
                    },
                    "8198": {
                        "player_id": 8198,
                        "name": "Unallowlisted Youth Leak",
                        "nationality": "Portugal",
                        "peak_market_value": 10000000,
                        "club": {"appearances": 100, "goals": 20, "assists": 10, "clubs": ["Club"]},
                        "international": {
                            "caps": 10,
                            "goals": 12,
                            "world_cup_goals": 0,
                            "euro_goals": 0,
                            "copa_america_goals": 0,
                            "qualifier_goals": 0,
                            "friendly_goals": 0,
                        },
                        "overall": {
                            "total_appearances": 110,
                            "total_goals": 32,
                            "total_assists": 10,
                            "total_ga": 42,
                        },
                    },
                    "418560": {
                        "player_id": 418560,
                        "name": "Erling Haaland",
                        "nationality": "Norway",
                        "peak_market_value": 200000000,
                        "club": {
                            "appearances": 332,
                            "goals": 250,
                            "assists": 50,
                            "clubs": ["Man City"],
                        },
                        "international": {
                            "caps": 45,
                            "goals": 48,
                            "world_cup_goals": 7,
                            "euro_goals": 0,
                            "copa_america_goals": 0,
                            "qualifier_goals": 27,
                            "friendly_goals": 0,
                        },
                        "overall": {
                            "total_appearances": 377,
                            "total_goals": 298,
                            "total_assists": 50,
                            "total_ga": 348,
                        },
                    },
                },
            }
            with open(
                os.path.join(tmp_dir, "data", "player_career_stats_summary.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(bad_pcs, f)

            bad_hc = {
                "Nonexistent Legend XYZ": {
                    "nationality": "Atlantis",
                    "position": "Attack",
                    "clubs": [],
                }
            }
            with open(os.path.join(tmp_dir, "historical_careers.json"), "w", encoding="utf-8") as f:
                json.dump(bad_hc, f)

            v.issues.clear()
            found = v.audit_supporting_datasets(root_dir=tmp_dir)
            self.assertGreaterEqual(found, 12)
            messages = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("does not match len(profiles)" in m for m in messages), messages)
            self.assertTrue(any("missing from all_players.json" in m for m in messages), messages)
            self.assertTrue(any("unmapped nationality 'Narnia'" in m for m in messages), messages)
            self.assertTrue(any("negative peak_market_value" in m for m in messages), messages)
            self.assertTrue(any("negative stat club.appearances" in m for m in messages), messages)
            self.assertTrue(any("club.clubs must be a list" in m for m in messages), messages)
            self.assertTrue(
                any("zero club appearances with 60 international caps" in m for m in messages),
                messages,
            )
            self.assertTrue(
                any(
                    "international tournament/qualifier sub-total (7) exceeds international.goals (5)"
                    in m
                    for m in messages
                ),
                messages,
            )
            self.assertTrue(
                any(
                    "overall.total_appearances (99) != club.appearances + international.caps (60)"
                    in m
                    for m in messages
                ),
                messages,
            )
            self.assertTrue(
                any(
                    "overall.total_goals (99) != club.goals + international.goals (5)" in m
                    for m in messages
                ),
                messages,
            )
            self.assertTrue(
                any(
                    "overall.total_ga (100) != overall.total_goals + overall.total_assists (99)"
                    in m
                    for m in messages
                ),
                messages,
            )
            self.assertTrue(
                any(
                    "unallowlisted international.goals (12) > international.caps (10)" in m
                    for m in messages
                ),
                messages,
            )
            # Verified senior allowlist (Erling Haaland 418560) must NOT be flagged
            self.assertFalse(
                any("418560" in m for m in messages),
                f"Allowlisted Erling Haaland (418560) should not be flagged: {messages}",
            )
            self.assertTrue(any("Nonexistent Legend XYZ" in m for m in messages), messages)
            self.assertTrue(any("unmapped nationality 'Atlantis'" in m for m in messages), messages)
            self.assertTrue(
                any("'clubs' must be a non-empty list" in m for m in messages), messages
            )
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_teammates_registered_in_schemas_and_taxonomy_flags_unmapped_nationalities(self):
        self.assertIn("teammates", GAME_CSV_SCHEMAS)
        self.assertEqual(
            GAME_CSV_SCHEMAS["teammates"]["csv_resolver"](1),
            "daily_teammates_games.csv",
        )
        self.assertIn("nationality", GAME_CSV_SCHEMAS["teammates"]["fields"])
        self.assertIn("teammates", GAME_CSV_SCHEMAS["teammates"]["fields"])

        tmp_dir = tempfile.mkdtemp(prefix="fa_tm_tax_")
        try:
            os.makedirs(os.path.join(tmp_dir, "data"), exist_ok=True)
            shutil.copy(
                os.path.join(PROJECT_ROOT, "data", "nationality_taxonomy.json"),
                os.path.join(tmp_dir, "data", "nationality_taxonomy.json"),
            )
            tm_csv = os.path.join(tmp_dir, "daily_teammates_games.csv")
            with open(tm_csv, "w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(
                    f,
                    fieldnames=[
                        "game_day",
                        "player_id",
                        "name",
                        "nationality",
                        "position",
                        "peak_value_eur",
                        "image_url",
                        "teammates",
                    ],
                )
                writer.writeheader()
                writer.writerow(
                    {
                        "game_day": 1,
                        "player_id": 1,
                        "name": "Main Star",
                        "nationality": "Wakanda",
                        "position": "Attack",
                        "peak_value_eur": 80000000,
                        "image_url": "https://example.com/1.jpg",
                        "teammates": json.dumps(
                            [
                                {
                                    "player_id": 2,
                                    "name": "Nested Star",
                                    "nationality": "Elbonia",
                                }
                            ]
                        ),
                    }
                )
            errors = verify_nationality_taxonomy(root_dir=tmp_dir)
            self.assertTrue(
                any(
                    "daily_teammates_games.csv[nationality]" in e and "Wakanda" in e for e in errors
                ),
                errors,
            )
            self.assertTrue(
                any(
                    "daily_teammates_games.csv[teammates[].nationality]" in e and "Elbonia" in e
                    for e in errors
                ),
                errors,
            )
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_this_and_that_strict_league_data_fails_on_non_roster_complete_and_allows_roster_complete(
        self,
    ):
        fake_engine = MagicMock()
        fake_engine.club_to_entities = {"Arsenal": {1}}
        fake_engine.pid_leagues = {}
        fake_engine.get_league_members.return_value = {"Thierry Henry": 50000000}

        # Non-roster-complete league (Premier League) with strict_league_data=True -> ERROR
        v_strict = PuzzleVerifier(fix_mode=False, dry_run=True, strict_league_data=True)
        v_strict._tat_engine = fake_engine
        res = v_strict._compute_expected_this_and_that_pool(
            "Played for Arsenal", "Played in the Premier League", puzzle_num=42
        )
        self.assertIsNone(res)
        self.assertEqual(len(v_strict.skipped_league_checks), 1)
        errors = [i for i in v_strict.issues if i["severity"] == "ERROR"]
        self.assertEqual(len(errors), 1, v_strict.issues)
        self.assertIn("Skipped league pool-parity check", errors[0]["message"])

        # Non-roster-complete league with strict_league_data=False -> WARNING only
        v_warn = PuzzleVerifier(fix_mode=False, dry_run=True, strict_league_data=False)
        v_warn._tat_engine = fake_engine
        res_warn = v_warn._compute_expected_this_and_that_pool(
            "Played for Arsenal", "Played in the Premier League", puzzle_num=42
        )
        self.assertIsNone(res_warn)
        self.assertEqual([i for i in v_warn.issues if i["severity"] == "ERROR"], [])
        self.assertEqual(len([i for i in v_warn.issues if i["severity"] == "WARNING"]), 1)

        # Roster-complete league (MLS) passes even when pid_leagues is empty and strict_league_data=True
        v_mls = PuzzleVerifier(fix_mode=False, dry_run=True, strict_league_data=True)
        v_mls._tat_engine = fake_engine
        res_mls = v_mls._compute_expected_this_and_that_pool(
            "Played for Arsenal", "Played in Major League Soccer (MLS)", puzzle_num=43
        )
        self.assertEqual(res_mls, {"Thierry Henry": 50000000})
        self.assertEqual(v_mls.issues, [])

    def test_verifier_rejects_hijacked_legend_non_p2446_honour_and_frankencareers(self):
        v = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)

        # 1. Injected hijacked legend ID (Ronaldo bound to modern GK 387925)
        v.verify_player_id_in_catalog(387925, "Ronaldo", "anyone_but", 991)
        msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("387925" in m and "zero senior club overlap" in m for m in msgs),
            f"Expected hijacked legend overlap error, got: {msgs}",
        )

        # 1b. Legitimate modern Transfermarkt homonyms in match/transfer games must not be falsely flagged
        v_modern = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        self.assertTrue(
            v_modern.verify_player_id_in_catalog(424784, "Luis Suárez", "top_scorers", 237)
        )
        self.assertTrue(
            v_modern.verify_player_id_in_catalog(424784, "Luis Suárez", "transfer_destination", 320)
        )
        self.assertTrue(
            v_modern.verify_player_id_in_catalog(424784, "Luis Suárez", "teammates", 306)
        )
        self.assertTrue(v_modern.verify_player_id_in_catalog(866670, "Ronaldo", "top_scorers", 319))
        self.assertEqual(
            [i for i in v_modern.issues if i["severity"] == "ERROR"],
            [],
        )

        # 2. Injected multi-entity Frankencareer in Player Chain (Jorginho Sport Recife + Italy)
        v2 = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        fake_pc = {
            "target_player": "Jorginho",
            "target_nationality": "Italy",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Sport Recife",
                    "active_clubs": ["Sport Recife"],
                    "valid_players": ["Jorginho"],
                },
                {
                    "step_number": 2,
                    "club": "Italy",
                    "active_clubs": ["Sport Recife", "Italy"],
                    "valid_players": ["Jorginho"],
                },
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_player_chain", return_value=(fake_pc, {})):
            v2.audit_player_chain(992)
        msgs2 = [i["message"] for i in v2.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Frankencareer" in m and "Jorginho" in m for m in msgs2),
            f"Expected Player Chain Frankencareer error, got: {msgs2}",
        )

        # 3. Injected multi-entity Frankencareer in This & That (UCL winner + Bayer Leverkusen -> Emerson)
        v3 = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        fake_tat = {
            "category": "trophy_club",
            "statement_a": "Won the UEFA Champions League",
            "statement_b": "Played for Bayer Leverkusen",
            "answer_names": ["Emerson", "Toni Kroos", "Daniel Carvajal", "Kai Havertz"],
            "answer_details": [
                {
                    "name": "Emerson",
                    "nationality": "Brazil",
                    "detail_a": "Won the UEFA Champions League",
                    "detail_b": "Played for Bayer Leverkusen",
                }
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_this_and_that", return_value=(fake_tat, {})):
            v3.audit_this_and_that(993)
        msgs3 = [i["message"] for i in v3.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Frankencareer" in m and "Emerson" in m for m in msgs3),
            f"Expected This & That Frankencareer error, got: {msgs3}",
        )

    def test_sync_approved_overrides_all_six_var_games_and_league_skip(self):
        from scripts.verify_daily_puzzles import (
            apply_approved_override_to_csv,
            sync_approved_overrides,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_sync_overrides_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))

        # 1. top_transfers (odd puzzle 1 -> daily_transfer_games.csv)
        tt_csv = os.path.join(tmpdir, "daily_transfer_games.csv")
        tt_cols = [
            "player_name",
            "from_club_name",
            "to_club_name",
            "transfer_fee",
            "transfer_date",
            "game_day",
            "selected_club",
        ]
        with open(tt_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=tt_cols)
            w.writeheader()
            for i in range(10):
                w.writerow(
                    {
                        "player_name": f"Player T{i}",
                        "from_club_name": "Club A",
                        "to_club_name": "Arsenal",
                        "transfer_fee": str(float((20 - i) * 1_000_000)),
                        "transfer_date": "2022-07-01",
                        "game_day": "1",
                        "selected_club": "Arsenal",
                    }
                )

        # 2. top_scorers
        ts_csv = os.path.join(tmpdir, "daily_scorers_games.csv")
        ts_cols = [
            "game_day",
            "selected_target",
            "player_name",
            "club_name",
            "goals",
            "appearances",
            "nationality",
            "player_id",
        ]
        with open(ts_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=ts_cols)
            w.writeheader()
            for i in range(10):
                w.writerow(
                    {
                        "game_day": "1",
                        "selected_target": "Premier League 2024/25",
                        "player_name": f"Scorer S{i}",
                        "club_name": "Chelsea",
                        "goals": str(25 - i),
                        "appearances": "30",
                        "nationality": "England",
                        "player_id": str(1000 + i),
                    }
                )

        # 3. passport_fc
        pf_csv = os.path.join(tmpdir, "daily_passport_fc_games.csv")
        pf_cols = [
            "game_day",
            "club",
            "step_number",
            "total_steps",
            "difficulty",
            "nationality",
            "pool_size",
            "sample_players",
            "valid_players",
        ]
        with open(pf_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=pf_cols)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "club": "Barcelona",
                    "step_number": "1",
                    "total_steps": "2",
                    "difficulty": "Easy",
                    "nationality": "France",
                    "pool_size": "1",
                    "sample_players": json.dumps(["Thierry Henry"]),
                    "valid_players": json.dumps(["Thierry Henry"]),
                }
            )
            w.writerow(
                {
                    "game_day": "1",
                    "club": "Barcelona",
                    "step_number": "2",
                    "total_steps": "2",
                    "difficulty": "Medium",
                    "nationality": "Argentina",
                    "pool_size": "1",
                    "sample_players": json.dumps(["Lionel Messi"]),
                    "valid_players": json.dumps(["Lionel Messi"]),
                }
            )

        # 4. player_chain
        pc_csv = os.path.join(tmpdir, "daily_player_chain_games.csv")
        pc_cols = [
            "game_day",
            "target_player",
            "target_nationality",
            "target_position",
            "total_steps",
            "step_number",
            "new_constraint",
            "club",
            "active_constraints",
            "active_clubs",
            "valid_players",
        ]
        with open(pc_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=pc_cols)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "target_player": "Ronaldo",
                    "target_nationality": "Brazil",
                    "target_position": "Attack",
                    "total_steps": "2",
                    "step_number": "1",
                    "new_constraint": "Played for Real Madrid",
                    "club": "Real Madrid",
                    "active_constraints": json.dumps(["Played for Real Madrid"]),
                    "active_clubs": json.dumps(["Real Madrid"]),
                    "valid_players": json.dumps(["Raul"]),
                }
            )
            w.writerow(
                {
                    "game_day": "1",
                    "target_player": "Ronaldo",
                    "target_nationality": "Brazil",
                    "target_position": "Attack",
                    "total_steps": "2",
                    "step_number": "2",
                    "new_constraint": "Played for Inter",
                    "club": "Inter",
                    "active_constraints": json.dumps(
                        ["Played for Real Madrid", "Played for Inter"]
                    ),
                    "active_clubs": json.dumps(["Real Madrid", "Inter"]),
                    "valid_players": json.dumps(["Wesley Sneijder"]),
                }
            )

        # 5. this_and_that
        tat_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")
        tat_cols = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "answer_details",
        ]
        with open(tat_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=tat_cols)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "category": "club_club",
                    "statement_a": "Played for Barcelona",
                    "statement_b": "Played for PSG",
                    "statement_a_es": "Jugó en el Barcelona",
                    "statement_b_es": "Jugó en el PSG",
                    "total_answers": "4",
                    "answer_names": json.dumps(
                        ["Lionel Messi", "Neymar", "Zlatan Ibrahimovic", "Dani Alves"]
                    ),
                    "answer_details": json.dumps(
                        [
                            {"name": "Lionel Messi", "nationality": "Argentina"},
                            {"name": "Neymar", "nationality": "Brazil"},
                            {"name": "Zlatan Ibrahimovic", "nationality": "Sweden"},
                            {"name": "Dani Alves", "nationality": "Brazil"},
                        ]
                    ),
                }
            )

        # 6. anyone_but
        ab_csv = os.path.join(tmpdir, "daily_anyone_but_games.csv")
        ab_cols = [
            "game_day",
            "excluded_player",
            "excluded_player_id",
            "table_number",
            "total_tables",
            "table_label",
            "answers",
            "answer_count",
        ]
        with open(ab_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=ab_cols)
            w.writeheader()
            for tnum in (1, 2):
                w.writerow(
                    {
                        "game_day": "1",
                        "excluded_player": "Bernardo Silva",
                        "excluded_player_id": "241641",
                        "table_number": str(tnum),
                        "total_tables": "2",
                        "table_label": f"Table {tnum}",
                        "answers": json.dumps([f"Initial Player {tnum}"]),
                        "answer_count": "1",
                    }
                )

        patched_schemas = {k: dict(v) for k, v in GAME_CSV_SCHEMAS.items()}
        patched_schemas["top_transfers"]["csv_resolver"] = lambda _pnum: tt_csv
        patched_schemas["top_scorers"]["csv_resolver"] = lambda _pnum: ts_csv
        patched_schemas["passport_fc"]["csv_resolver"] = lambda _pnum: pf_csv
        patched_schemas["player_chain"]["csv_resolver"] = lambda _pnum: pc_csv
        patched_schemas["this_and_that"]["csv_resolver"] = lambda _pnum: tat_csv
        patched_schemas["anyone_but"]["csv_resolver"] = lambda _pnum: ab_csv

        mock_approved_overrides = {
            "status": "success",
            "approved": [
                {
                    "rowIndex": 2,
                    "gameId": "top_transfers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Declan Rice",
                    "fee_amount": 116600000,
                    "year": "2023",
                    "from_club": "West Ham United",
                    "to_club": "Arsenal",
                },
                {
                    "rowIndex": 3,
                    "gameId": "top_scorers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Erling Haaland",
                    "goals": 28,
                    "club": "Manchester City",
                    "appearances": "31",
                    "nationality": "Norway",
                    "player_id": "418560",
                },
                {
                    "rowIndex": 4,
                    "gameId": "passport_fc",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Javier Saviola",
                    "step_number": 2,
                    "nationality": "Argentina",
                },
                {
                    "rowIndex": 5,
                    "gameId": "player_chain",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Esteban Cambiasso",
                    "step_number": 2,
                },
                {
                    "rowIndex": 6,
                    "gameId": "this_and_that",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Ronaldinho",
                    "nationality": "Brazil",
                },
                {
                    "rowIndex": 7,
                    "gameId": "anyone_but",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Ederson",
                    "table_numbers": [2],
                    "table_number": 2,
                },
                # Non-numeric League Mode puzzleId -> must be skipped, NOT marked applied
                {
                    "rowIndex": 8,
                    "gameId": "top_scorers",
                    "puzzleNum": 1,
                    "puzzleId": "premier-league-2025-26",
                    "player_name": "League Mode Player",
                    "goals": 30,
                },
                # Missing step_number for passport_fc -> must be rejected, NOT marked applied
                {
                    "rowIndex": 9,
                    "gameId": "passport_fc",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Unscoped Player",
                    "step_number": 0,
                },
                # Already has Applied Date -> must NOT replay
                {
                    "rowIndex": 10,
                    "gameId": "this_and_that",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Already Applied Player",
                    "appliedDate": "2026-12-18T00:00:00Z",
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
            self.assertNotIn("adminToken", url)
            body = json.loads(req.data.decode("utf-8"))
            post_requests.append(body)
            if body.get("type") == "get_approved_overrides":
                return FakeResp(json.dumps(mock_approved_overrides))
            return FakeResp(json.dumps({"status": "success", "rowIndex": body.get("rowIndex")}))

        with (
            patch.dict(os.environ, {"ADMIN_API_TOKEN": "test-override-admin"}),
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch.object(PuzzleVerifier, "run_deterministic_audit", return_value=None),
            patch(
                "scripts.verify_daily_puzzles.find_scheduled_day_offsets_for_content_id",
                return_value=[(0, 149)],
            ),
            patch("scripts.verify_daily_puzzles.compile_game") as mock_compile,
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            applied = sync_approved_overrides(recompile=True)

        self.assertEqual(applied, 6)
        self.assertEqual(mock_compile.call_count, 6)
        for call in mock_compile.call_args_list:
            self.assertEqual(call.args[1], 149)
            self.assertEqual(call.kwargs.get("day_offset"), 0)
            self.assertEqual(call.kwargs.get("content_puzzle_id"), 1)

        # 1 get_approved_overrides + 6 mark_override_applied calls (rows 2..7 only)
        self.assertEqual(len(post_requests), 7)
        self.assertEqual(post_requests[0]["type"], "get_approved_overrides")
        self.assertEqual(post_requests[0]["adminToken"], "test-override-admin")
        marked_rows = [r["rowIndex"] for r in post_requests[1:]]
        self.assertEqual(marked_rows, [2, 3, 4, 5, 6, 7])
        for req_body in post_requests[1:]:
            self.assertEqual(req_body["type"], "mark_override_applied")
            self.assertEqual(req_body["adminToken"], "test-override-admin")

        # Verify all 6 CSVs were updated accurately and scoped strictly
        with open(tt_csv, encoding="utf-8") as f:
            tt_rows = list(csv.DictReader(f))
        self.assertEqual(len(tt_rows), 10)
        self.assertEqual(tt_rows[0]["player_name"], "Declan Rice")

        with open(ts_csv, encoding="utf-8") as f:
            ts_rows = list(csv.DictReader(f))
        self.assertEqual(len(ts_rows), 10)
        self.assertEqual(ts_rows[0]["player_name"], "Erling Haaland")
        self.assertEqual(ts_rows[0]["club_name"], "Manchester City")
        self.assertEqual(ts_rows[0]["appearances"], "31")
        self.assertEqual(ts_rows[0]["nationality"], "Norway")
        self.assertEqual(ts_rows[0]["player_id"], "418560")
        self.assertFalse(any(r["player_name"] == "League Mode Player" for r in ts_rows))

        with open(pf_csv, encoding="utf-8") as f:
            pf_rows = list(csv.DictReader(f))
        self.assertNotIn("Javier Saviola", json.loads(pf_rows[0]["valid_players"]))
        self.assertIn("Javier Saviola", json.loads(pf_rows[1]["valid_players"]))
        self.assertEqual(pf_rows[1]["pool_size"], "2")
        self.assertNotIn("Unscoped Player", json.loads(pf_rows[0]["valid_players"]))
        self.assertNotIn("Unscoped Player", json.loads(pf_rows[1]["valid_players"]))

        with open(pc_csv, encoding="utf-8") as f:
            pc_rows = list(csv.DictReader(f))
        self.assertIn("Esteban Cambiasso", json.loads(pc_rows[0]["valid_players"]))
        self.assertIn("Esteban Cambiasso", json.loads(pc_rows[1]["valid_players"]))

        with open(tat_csv, encoding="utf-8") as f:
            tat_rows = list(csv.DictReader(f))
        self.assertEqual(tat_rows[0]["total_answers"], "5")
        self.assertIn("Ronaldinho", json.loads(tat_rows[0]["answer_names"]))
        self.assertNotIn("Already Applied Player", json.loads(tat_rows[0]["answer_names"]))

        with open(ab_csv, encoding="utf-8") as f:
            ab_rows = list(csv.DictReader(f))
        self.assertNotIn("Ederson", json.loads(ab_rows[0]["answers"]))
        self.assertIn("Ederson", json.loads(ab_rows[1]["answers"]))
        self.assertEqual(ab_rows[1]["answer_count"], "2")

        # Direct check: League Mode non-numeric puzzleId returns False cleanly
        ok_league, msg_league = apply_approved_override_to_csv(
            {
                "gameId": "top_scorers",
                "puzzleNum": 1,
                "puzzleId": "lazio-1",
                "player_name": "Ciro Immobile",
                "goals": 29,
            },
            recompile=False,
        )
        self.assertFalse(ok_league)
        self.assertIn("League Mode", msg_league)

    def test_apply_approved_override_club_connect_and_transfer_destination(self):
        """apply_approved_override_to_csv handles club_connect & transfer_destination with validation & rollback."""
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            PuzzleVerifier,
            VAR_OVERRIDE_ALLOWED_GAMES,
            apply_approved_override_to_csv,
        )

        self.assertIn("club_connect", VAR_OVERRIDE_ALLOWED_GAMES)
        self.assertIn("transfer_destination", VAR_OVERRIDE_ALLOWED_GAMES)

        tmp_dir = tempfile.mkdtemp(prefix="test_club_overrides_")
        self.addCleanup(lambda: shutil.rmtree(tmp_dir, ignore_errors=True))

        cc_csv = os.path.join(tmp_dir, "daily_transfer_games.csv")
        td_csv = os.path.join(tmp_dir, "daily_destination_games.csv")

        with open(cc_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(
                f,
                fieldnames=[
                    "player_name",
                    "player_id",
                    "from_club_name",
                    "to_club_name",
                    "transfer_fee",
                    "transfer_date",
                    "game_day",
                    "selected_club",
                ],
            )
            w.writeheader()
            for i in range(5):
                w.writerow(
                    {
                        "player_name": f"Player {i}",
                        "player_id": str(100 + i),
                        "from_club_name": "Inter",
                        "to_club_name": "Genoa",
                        "transfer_fee": str(10000000 + i * 1000000),
                        "transfer_date": "2022-07-01",
                        "game_day": "1",
                        "selected_club": "Genoa",
                    }
                )

        with open(td_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(
                f,
                fieldnames=[
                    "player_id",
                    "transfer_date",
                    "transfer_season",
                    "from_club_id",
                    "to_club_id",
                    "from_club_name",
                    "to_club_name",
                    "transfer_fee",
                    "market_value_in_eur",
                    "player_name",
                    "transfer_type",
                    "date_of_birth",
                    "country_of_citizenship",
                    "position",
                    "age_at_transfer",
                    "game_day",
                    "transfer_date_str",
                ],
            )
            w.writeheader()
            # Row 0 (older -> Step 2), Row 1 (newer -> Step 1)
            w.writerow(
                {
                    "player_id": "433984",
                    "transfer_date": "2023-07-03",
                    "transfer_season": "23/24",
                    "from_club_id": "1090",
                    "to_club_id": "1025",
                    "from_club_name": "AZ Alkmaar",
                    "to_club_name": "Bologna",
                    "transfer_fee": "10880000.0",
                    "market_value_in_eur": "4500000.0",
                    "player_name": "Sam Beukema",
                    "transfer_type": "Transfer",
                    "date_of_birth": "1998-11-17",
                    "country_of_citizenship": "Netherlands",
                    "position": "Defender",
                    "age_at_transfer": "24.6",
                    "game_day": "1",
                    "transfer_date_str": "2023-07-03",
                }
            )
            w.writerow(
                {
                    "player_id": "433984",
                    "transfer_date": "2025-07-20",
                    "transfer_season": "25/26",
                    "from_club_id": "1025",
                    "to_club_id": "6195",
                    "from_club_name": "Bologna",
                    "to_club_name": "Napoli",
                    "transfer_fee": "31000000.0",
                    "market_value_in_eur": "28000000.0",
                    "player_name": "Sam Beukema",
                    "transfer_type": "Transfer",
                    "date_of_birth": "1998-11-17",
                    "country_of_citizenship": "Netherlands",
                    "position": "Defender",
                    "age_at_transfer": "26.6",
                    "game_day": "1",
                    "transfer_date_str": "2025-07-20",
                }
            )

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["club_connect"] = dict(
            GAME_CSV_SCHEMAS["club_connect"], csv_resolver=lambda _p: cc_csv
        )
        patched_schemas["transfer_destination"] = dict(
            GAME_CSV_SCHEMAS["transfer_destination"], csv_resolver=lambda _p: td_csv
        )

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch.object(PuzzleVerifier, "run_deterministic_audit", return_value=None),
        ):
            # 1. Valid club_connect override succeeds
            ok_cc, msg_cc = apply_approved_override_to_csv(
                {
                    "gameId": "club_connect",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Chelsea",
                },
                recompile=False,
            )
            self.assertTrue(ok_cc, msg_cc)
            with open(cc_csv, encoding="utf-8") as f:
                cc_rows = list(csv.DictReader(f))
            self.assertEqual(json.loads(cc_rows[0]["accepted_clubs"]), ["Chelsea"])

            # 2. Unknown club rejected for club_connect
            ok_unk_cc, msg_unk_cc = apply_approved_override_to_csv(
                {
                    "gameId": "club_connect",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Totally Fake FC 9999",
                },
                recompile=False,
            )
            self.assertFalse(ok_unk_cc)
            self.assertIn("Unknown club", msg_unk_cc)

            # 3. Valid transfer_destination override writes only Step 1 (newest row = index 1)
            ok_td, msg_td = apply_approved_override_to_csv(
                {
                    "gameId": "transfer_destination",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "step_number": 1,
                    "player_name": "Arsenal",
                },
                recompile=False,
            )
            self.assertTrue(ok_td, msg_td)
            with open(td_csv, encoding="utf-8") as f:
                td_rows = list(csv.DictReader(f))
            self.assertEqual(td_rows[0]["accepted_clubs"], "")
            self.assertEqual(json.loads(td_rows[1]["accepted_clubs"]), ["Arsenal"])

            # 4. Invalid / out-of-range step_number rejected for transfer_destination
            ok_bad_step, msg_bad_step = apply_approved_override_to_csv(
                {
                    "gameId": "transfer_destination",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "step_number": 9,
                    "player_name": "Chelsea",
                },
                recompile=False,
            )
            self.assertFalse(ok_bad_step)
            self.assertIn("Invalid step_number", msg_bad_step)

            # 5. Unknown club rejected for transfer_destination
            ok_unk_td, msg_unk_td = apply_approved_override_to_csv(
                {
                    "gameId": "transfer_destination",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "step_number": 2,
                    "player_name": "Totally Fake FC 9999",
                },
                recompile=False,
            )
            self.assertFalse(ok_unk_td)
            self.assertIn("Unknown club", msg_unk_td)

        # 6. Rollback on deterministic audit error
        with open(cc_csv, "rb") as f:
            before_rollback_bytes = f.read()

        def failing_audit(verifier_self, gid, pnum):
            verifier_self.log_issue(gid, pnum, "ERROR", "Simulated deterministic audit failure")

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch.object(PuzzleVerifier, "run_deterministic_audit", failing_audit),
        ):
            ok_rb, msg_rb = apply_approved_override_to_csv(
                {
                    "gameId": "club_connect",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Liverpool",
                },
                recompile=False,
            )
            self.assertFalse(ok_rb)
            self.assertIn("rolled back", msg_rb)

        with open(cc_csv, "rb") as f:
            after_rollback_bytes = f.read()
        self.assertEqual(before_rollback_bytes, after_rollback_bytes)

    def test_build_tier2_tasks_this_and_that_and_step1_rules(self):
        """build_tier2_tasks emits this_and_that_pool and enforces Step 1 inclusion rules."""
        large_pool = [f"Player {i}" for i in range(12)]
        small_pool = [f"Player {i}" for i in range(5)]
        game_meta = {
            "this_and_that": (
                4,
                "Q",
                "S",
                {
                    "type": "this_and_that",
                    "statement_a": "Won the UEFA Champions League",
                    "statement_b": "Played for West Ham United",
                    "answers": ["Frank Lampard", "Rio Ferdinand"],
                },
            ),
            "player_chain": (
                4,
                "Q",
                "S",
                {
                    "type": "player_chain",
                    "target": "Cesc Fabregas",
                    "steps": [
                        {
                            "step_number": 1,
                            "active_clubs": ["Arsenal"],
                            "valid_players": large_pool,
                        },
                        {
                            "step_number": 2,
                            "active_clubs": ["Arsenal", "Barcelona"],
                            "valid_players": ["Thierry Henry"],
                        },
                    ],
                },
            ),
            "passport_fc": (
                4,
                "Q",
                "S",
                {
                    "type": "passport_fc",
                    "club": "Arsenal",
                    "steps": [
                        {"step_number": 1, "nationality": "Spain", "valid_players": small_pool},
                        {"step_number": 2, "nationality": "France", "valid_players": ["Henry"]},
                    ],
                },
            ),
        }

        # Default (include_step1=False): skips large Step 1 (>=10), auto-includes small Step 1 (<10)
        tasks_default = build_tier2_tasks(game_meta, include_step1=False)
        tat_tasks = [t for t in tasks_default if t["kind"] == "this_and_that_pool"]
        self.assertEqual(len(tat_tasks), 1)
        self.assertEqual(tat_tasks[0]["statement_a"], "Won the UEFA Champions League")
        self.assertEqual(tat_tasks[0]["statement_b"], "Played for West Ham United")
        self.assertEqual(tat_tasks[0]["existing_players"], ["Frank Lampard", "Rio Ferdinand"])

        pc_steps_default = [
            t["step_num"] for t in tasks_default if t["kind"] == "player_chain_step"
        ]
        pfc_steps_default = [
            t["step_num"] for t in tasks_default if t["kind"] == "passport_fc_step"
        ]
        self.assertEqual(pc_steps_default, [2])
        self.assertEqual(pfc_steps_default, [1, 2])

        # Explicit include_step1=True: includes Step 1 even when pool >= 10
        tasks_with_step1 = build_tier2_tasks(game_meta, include_step1=True)
        pc_steps_all = [t["step_num"] for t in tasks_with_step1 if t["kind"] == "player_chain_step"]
        pfc_steps_all = [t["step_num"] for t in tasks_with_step1 if t["kind"] == "passport_fc_step"]
        self.assertEqual(pc_steps_all, [1, 2])
        self.assertEqual(pfc_steps_all, [1, 2])

    def test_cross_examine_pool_with_ai_default_cap_custom_cap_and_overflow(self):
        """With 10 Model 1 candidates, default verifies 8 (overflow_count=2) and custom max_candidates is honored."""
        ten_candidates = [f"Candidate {i}" for i in range(1, 11)]

        def make_fake_call_ai(verified_calls):
            def _fake_call_ai(models, sys_p, usr_p, **kwargs):
                if models is PRIMARY_AI_MODELS:
                    return {
                        "qualifying_players": list(ten_candidates),
                        "model_used": "gemini-2.5-flash",
                    }
                verified_calls.append(usr_p)
                return {
                    "verified": True,
                    "reason": "Confirmed",
                    "model_used": "gemini-2.5-flash-lite",
                }

            return _fake_call_ai

        calls_default = []
        with patch(
            "scripts.verify_daily_puzzles.call_ai_api",
            side_effect=make_fake_call_ai(calls_default),
        ):
            res_default = cross_examine_pool_with_ai(
                "player_chain", 1, 2, "Played for A & B", ["Existing"], consensus_max_workers=2
            )

        self.assertEqual(res_default["status"], "success")
        self.assertEqual(len(calls_default), 8)
        self.assertEqual(len(res_default["missing_added"]), 8)
        self.assertEqual(res_default["overflow_count"], 2)

        calls_custom = []
        with patch(
            "scripts.verify_daily_puzzles.call_ai_api",
            side_effect=make_fake_call_ai(calls_custom),
        ):
            res_custom = cross_examine_pool_with_ai(
                "player_chain",
                1,
                2,
                "Played for A & B",
                ["Existing"],
                consensus_max_workers=2,
                max_candidates=5,
            )

        self.assertEqual(res_custom["status"], "success")
        self.assertEqual(len(calls_custom), 5)
        self.assertEqual(len(res_custom["missing_added"]), 5)
        self.assertEqual(res_custom["overflow_count"], 5)

    def test_execute_tier2_tasks_this_and_that_whitelist_cap9_atomic_and_overflow_warning(self):
        """execute_tier2_tasks handles this_and_that_pool with whitelist, cap=9, atomic CSV flush, and overflow WARNING."""
        tmpdir = tempfile.mkdtemp(prefix="test_tat_tier2_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        csv_path = os.path.join(tmpdir, "daily_this_and_that_games.csv")

        initial_answers = [f"Seed Player {i}" for i in range(1, 8)]  # 7 answers -> 2 slots left
        fieldnames = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "answer_details",
        ]
        with open(csv_path, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(
                {
                    "game_day": "3",
                    "category": "trophy_club",
                    "statement_a": "Won the UEFA Champions League",
                    "statement_b": "Played for West Ham United",
                    "statement_a_es": "Ganó la UCL",
                    "statement_b_es": "Jugó en West Ham",
                    "total_answers": "7",
                    "answer_names": json.dumps(initial_answers),
                    "answer_details": json.dumps([{"name": n} for n in initial_answers]),
                }
            )

        game_meta = {
            "this_and_that": (
                3,
                "Q",
                "S",
                {
                    "type": "this_and_that",
                    "statement_a": "Won the UEFA Champions League",
                    "statement_b": "Played for West Ham United",
                    "answers": list(initial_answers),
                },
            )
        }

        def fake_pool_ai(gid, p_num, sub_num, c_desc, existing, **kwargs):
            return {
                "status": "success",
                "missing_added": [
                    "Hallucinated Ghost",
                    "Fideo",
                    "Joe Cole",
                    "Michael Carrick",
                ],
                "overflow_count": 2,
                "primary_model": "gemini-2.5-flash",
                "notes": "ok",
            }

        orig_cwd = os.getcwd()
        os.chdir(tmpdir)
        self.addCleanup(lambda: os.chdir(orig_cwd))

        from scripts.verify_daily_puzzles import _atomic_write_csv as real_atomic_write

        v = PuzzleVerifier(fix_mode=True, dry_run=False)
        v.all_players = [
            {
                "Name": "Ángel Di María",
                "Aliases": ["Fideo"],
                "Nationality": "Argentina",
                "Position": "Attack",
                "MarketValue": 80_000_000,
            },
            {
                "Name": "Joe Cole",
                "Aliases": [],
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 35_000_000,
            },
            {
                "Name": "Michael Carrick",
                "Aliases": [],
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 30_000_000,
            },
        ]

        with (
            patch(
                "scripts.verify_daily_puzzles.cross_examine_pool_with_ai", side_effect=fake_pool_ai
            ),
            patch(
                "scripts.verify_daily_puzzles._atomic_write_csv", wraps=real_atomic_write
            ) as mock_write,
        ):
            execute_tier2_tasks(v, game_meta, max_workers=2, dry_run=False, fix_mode=True)

        self.assertEqual(mock_write.call_count, 1)
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        updated_names = json.loads(rows[0]["answer_names"])
        self.assertEqual(len(updated_names), 9)
        self.assertEqual(rows[0]["total_answers"], "9")
        self.assertIn("Ángel Di María", updated_names)
        self.assertIn("Joe Cole", updated_names)
        self.assertNotIn("Hallucinated Ghost", updated_names)
        self.assertNotIn("Michael Carrick", updated_names)

        overflow_warnings = [
            i for i in v.issues if i["severity"] == "WARNING" and "2 additional" in i["message"]
        ]
        self.assertEqual(len(overflow_warnings), 1)

    def test_cross_examine_fact_with_ai_excludes_model1_on_429_and_404(self):
        """When only 1 model is healthy, Step 2 excludes Model 1 and returns single_model_unconfirmed; when only 1 model fails with 429/404, consensus still succeeds."""
        import urllib.error
        from scripts.verify_daily_puzzles import (
            ModelHealthTracker,
            cross_examine_fact_with_ai,
        )

        class _FakeResp:
            def __init__(self, payload):
                self.status = 200
                self._data = json.dumps(
                    {"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]}
                ).encode("utf-8")

            def read(self):
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        sole_survivor = PRIMARY_AI_MODELS[1]["model"]
        first_model = PRIMARY_AI_MODELS[0]["model"]

        for fail_code in (429, 404):
            # Case A: Single model failure (429/404) must NOT degrade to single_model_unconfirmed
            with self.subTest(case="single_model_failure_keeps_consensus", fail_code=fail_code):
                tracker = ModelHealthTracker()
                limiter = ProviderRateLimiter(min_interval_sec=0.0)

                def _fake_single_fail(req, timeout=25):
                    url = req.full_url
                    if f"/{first_model}:" in url:
                        raise urllib.error.HTTPError(url, fail_code, f"HTTP {fail_code}", {}, None)
                    return _FakeResp(
                        {
                            "all_factual": False,
                            "confidence": 0.9,
                            "discrepancies": ["Test discrepancy"],
                            "suggested_corrections": [],
                            "notes": "Confirmed discrepancy",
                        }
                    )

                with (
                    patch(
                        "scripts.verify_daily_puzzles.get_gemini_api_key",
                        return_value="test-key",
                    ),
                    patch(
                        "scripts.llm_verify_utils.urllib.request.urlopen",
                        side_effect=_fake_single_fail,
                    ),
                    patch("scripts.verify_daily_puzzles.time.sleep", return_value=None),
                ):
                    res = cross_examine_fact_with_ai(
                        "top_transfers",
                        1,
                        "Real Madrid transfers",
                        "Summary",
                        health_tracker=tracker,
                        rate_limiter=limiter,
                    )

                self.assertNotEqual(res.get("status"), "single_model_unconfirmed")
                self.assertIs(res.get("consensus"), True)
                self.assertIs(res.get("confirmed_discrepancy"), True)
                self.assertNotEqual(res.get("primary_model"), res.get("secondary_model"))

            # Case B: All models except 1 fail -> Step 2 excludes Model 1 and returns single_model_unconfirmed
            with self.subTest(case="only_one_healthy_model", fail_code=fail_code):
                requested_urls = []
                tracker = ModelHealthTracker()
                limiter = ProviderRateLimiter(min_interval_sec=0.0)

                def _fake_urlopen(req, timeout=25):
                    url = req.full_url
                    requested_urls.append(url)
                    if f"/{sole_survivor}:" not in url:
                        raise urllib.error.HTTPError(url, fail_code, f"HTTP {fail_code}", {}, None)
                    return _FakeResp(
                        {
                            "all_factual": False,
                            "confidence": 0.9,
                            "discrepancies": ["Test discrepancy"],
                            "suggested_corrections": [],
                            "notes": "Flagged by sole survivor",
                        }
                    )

                with (
                    patch(
                        "scripts.verify_daily_puzzles.get_gemini_api_key",
                        return_value="test-key",
                    ),
                    patch(
                        "scripts.llm_verify_utils.urllib.request.urlopen",
                        side_effect=_fake_urlopen,
                    ),
                    patch("scripts.verify_daily_puzzles.time.sleep", return_value=None),
                ):
                    res = cross_examine_fact_with_ai(
                        "top_transfers",
                        1,
                        "Real Madrid transfers",
                        "Summary",
                        health_tracker=tracker,
                        rate_limiter=limiter,
                    )

                self.assertEqual(res.get("status"), "single_model_unconfirmed")
                self.assertIs(res.get("consensus"), False)
                self.assertIs(res.get("confirmed_discrepancy"), False)
                self.assertIn(sole_survivor, res.get("primary_model", ""))
                # Step 2 must NEVER query the sole survivor a second time
                survivor_calls = [u for u in requested_urls if f"/{sole_survivor}:" in u]
                self.assertEqual(len(survivor_calls), 1)

    def test_cross_examine_pool_with_ai_single_model_unconfirmed_adds_zero_players(self):
        """When only 1 model is healthy, cross_examine_pool_with_ai adds 0 players and reports single_model_unconfirmed."""
        import urllib.error
        from scripts.verify_daily_puzzles import ModelHealthTracker

        class _FakeResp:
            def __init__(self, payload):
                self.status = 200
                self._data = json.dumps(
                    {"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]}
                ).encode("utf-8")

            def read(self):
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        sole_survivor = PRIMARY_AI_MODELS[1]["model"]
        requested_urls = []
        tracker = ModelHealthTracker()
        limiter = ProviderRateLimiter(min_interval_sec=0.0)

        def _fake_urlopen(req, timeout=25):
            url = req.full_url
            requested_urls.append(url)
            if f"/{sole_survivor}:" not in url:
                raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
            return _FakeResp(
                {
                    "qualifying_players": ["Candidate Alpha", "Candidate Beta"],
                    "confidence": 0.9,
                    "notes": "Found by sole survivor",
                }
            )

        with (
            patch(
                "scripts.verify_daily_puzzles.get_gemini_api_key",
                return_value="test-key",
            ),
            patch(
                "scripts.llm_verify_utils.urllib.request.urlopen",
                side_effect=_fake_urlopen,
            ),
            patch("scripts.verify_daily_puzzles.time.sleep", return_value=None),
        ):
            res = cross_examine_pool_with_ai(
                "player_chain",
                1,
                2,
                "Played for Arsenal & Chelsea",
                ["Existing Player"],
                health_tracker=tracker,
                rate_limiter=limiter,
                consensus_max_workers=1,
            )

        self.assertEqual(res.get("status"), "single_model_unconfirmed")
        self.assertIs(res.get("consensus"), False)
        self.assertIs(res.get("confirmed_discrepancy"), False)
        self.assertEqual(res.get("missing_added"), [])
        survivor_calls = [u for u in requested_urls if f"/{sole_survivor}:" in u]
        self.assertEqual(len(survivor_calls), 1)

    def test_execute_tier2_tasks_logs_single_model_unconfirmed_as_warning(self):
        """execute_tier2_tasks logs single_model_unconfirmed as WARNING rather than ERROR."""
        v = PuzzleVerifier()
        game_meta = {
            "top_transfers": (10, "Real Madrid transfers", "Summary", {"type": "standard"}),
        }
        fake_res = {
            "status": "single_model_unconfirmed",
            "consensus": False,
            "confirmed_discrepancy": False,
            "all_factual": False,
            "primary_model": "gemini-2.5-flash-lite (Search Grounded)",
            "secondary_model": "Unavailable",
            "notes": "Model 1 flagged an issue, but distinct Model 2 was unavailable.",
        }
        with patch(
            "scripts.verify_daily_puzzles.cross_examine_fact_with_ai", return_value=fake_res
        ):
            execute_tier2_tasks(v, game_meta, max_workers=1, dry_run=True, fix_mode=False)

        errors = [i for i in v.issues if i["severity"] == "ERROR"]
        warnings = [i for i in v.issues if i["severity"] == "WARNING"]
        self.assertEqual(len(errors), 0)
        self.assertEqual(len(warnings), 1)
        self.assertIn("Single-model AI check unconfirmed", warnings[0]["message"])


class TestCanonicalPlayerParityGates(_SharedReadOnlyCatalogMixin, unittest.TestCase):
    """Synthetic drift tests verifying blocking Tier-1 player_id -> Name parity gates."""

    def test_audit_supporting_datasets_flags_historical_careers_key_name_mismatch(self):
        """historical_careers.json entry whose key disagrees with all_players.json Name for its player_id must fail with ERROR."""
        with tempfile.TemporaryDirectory() as tmpdir:
            repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)
            os.symlink(
                os.path.join(repo_root, "data", "nationality_taxonomy.json"),
                os.path.join(tmpdir, "data", "nationality_taxonomy.json"),
            )
            # 138927 is canonically "Daniel Carvajal" in all_players.json
            careers = {
                "Dani Carvajal": {
                    "player_id": 138927,
                    "nationality": "Spain",
                    "clubs": [{"club": "Real Madrid", "years": "2013-2025"}],
                }
            }
            with open(os.path.join(tmpdir, "historical_careers.json"), "w", encoding="utf-8") as f:
                json.dump(careers, f)

            verifier = PuzzleVerifier()
            verifier.audit_supporting_datasets(root_dir=tmpdir)

            errors = [
                i
                for i in verifier.issues
                if i["severity"] == "ERROR" and i["game_id"] == "historical_careers"
            ]
            self.assertTrue(
                any("138927" in i["message"] and "Daniel Carvajal" in i["message"] for i in errors),
                f"Expected historical_careers key mismatch ERROR for player_id=138927, got: {errors}",
            )

    def test_audit_linem_up_flags_autocomplete_name_mismatch_for_player_id(self):
        """linem_up lineup entry whose autocomplete_name disagrees with all_players.json Name for player_id must fail with ERROR."""
        sample_slot = {
            "player_id": 138927,
            "player_name": "Dani Carvajal",
            "autocomplete_name": "Dani Carvajal",  # Drifted: canonical is "Daniel Carvajal"
            "position": "RB",
            "nationality": "Spain",
            "x": 80,
            "y": 50,
            "hidden": True,
        }
        valid_slot = {
            "player_id": 28003,
            "player_name": "Lionel Messi",
            "autocomplete_name": "Lionel Messi",
            "position": "RW",
            "nationality": "Argentina",
            "x": 50,
            "y": 50,
            "hidden": False,
        }
        fake_game = {
            "home_club_name": "Real Madrid",
            "away_club_name": "Barcelona",
            "home_hidden_players": ["Dani Carvajal", "Lionel Messi", "Lionel Messi"],
            "away_hidden_players": ["Lionel Messi", "Lionel Messi", "Lionel Messi"],
            "home_lineup": [sample_slot] + [dict(valid_slot) for _ in range(10)],
            "away_lineup": [dict(valid_slot) for _ in range(11)],
        }
        verifier = PuzzleVerifier()
        with patch(
            "scripts.verify_daily_puzzles.load_linem_up", return_value=(fake_game, "synthetic")
        ):
            verifier.audit_linem_up(999)

        errors = [
            i for i in verifier.issues if i["severity"] == "ERROR" and i["game_id"] == "linem_up"
        ]
        self.assertTrue(
            any("138927" in i["message"] and "Daniel Carvajal" in i["message"] for i in errors),
            f"Expected linem_up autocomplete_name mismatch ERROR for player_id=138927, got: {errors}",
        )

    def test_audit_anyone_but_flags_excluded_player_leak_and_duplicate_slots(self):
        """audit_anyone_but must flag both excluded-player alias/ID leaks and duplicate canonical player slots."""
        # 50935 is canonically "Chicharito", alias "Javier Hernández"
        # 138927 is canonically "Daniel Carvajal", alias "Dani Carvajal"
        fake_game = {
            "excluded_player": "Chicharito",
            "excluded_player_id": 50935,
            "tables": [
                {
                    "table_number": 1,
                    "label": "Played for Real Madrid",
                    "answers": [
                        "Javier Hernández",  # Excluded player leak via alias/ID
                        "Daniel Carvajal",
                        "Dani Carvajal",  # Duplicate canonical slot for 138927
                    ],
                }
            ],
        }
        verifier = self._get_readonly_verifier()
        with patch(
            "scripts.verify_daily_puzzles.load_anyone_but", return_value=(fake_game, "synthetic")
        ):
            verifier.audit_anyone_but(999)

        errors = [
            i for i in verifier.issues if i["severity"] == "ERROR" and i["game_id"] == "anyone_but"
        ]
        self.assertTrue(
            any("contains excluded player" in i["message"] for i in errors),
            f"Expected excluded player leak ERROR, got: {errors}",
        )
        self.assertTrue(
            any("duplicate player slot" in i["message"] for i in errors),
            f"Expected duplicate player slot ERROR, got: {errors}",
        )

    def test_audit_league_packs_flags_player_id_name_mismatch(self):
        """audit_league_packs must emit an ERROR when any pack chunk JSON contains a drifted player_id -> Name pair."""
        with tempfile.TemporaryDirectory() as tmpdir:
            pack_dir = os.path.join(tmpdir, "games", "league-packs", "test_league", "teammates")
            os.makedirs(pack_dir, exist_ok=True)
            pack_payload = {
                "puzzles": [
                    {
                        "id": "138927",
                        "puzzle_num": 1,
                        "data": {
                            "main_player": {
                                "player_id": 138927,
                                "name": "Dani Carvajal",  # Drifted: canonical is "Daniel Carvajal"
                            },
                            "teammates": [],
                        },
                    }
                ],
            }
            with open(os.path.join(pack_dir, "c0.json"), "w", encoding="utf-8") as f:
                json.dump(pack_payload, f)

            verifier = self._get_readonly_verifier()
            verifier.audit_league_packs(root_dir=tmpdir)

            errors = [
                i
                for i in verifier.issues
                if i["severity"] == "ERROR" and i["game_id"] == "league_packs"
            ]
            self.assertTrue(
                any("138927" in i["message"] and "Daniel Carvajal" in i["message"] for i in errors),
                f"Expected league_packs player_id mismatch ERROR for 138927, got: {errors}",
            )

    def test_audit_teammates_summary_and_metadata_include_all_teammates(self):
        """audit_teammates must include all 10 teammate names, shared clubs, and matches_together in summary_str and metadata."""
        v = self._get_readonly_verifier()
        question, summary_str, meta = v.audit_teammates(1)
        self.assertIsNotNone(question)
        self.assertEqual(meta.get("type"), "teammates")
        teammates = meta.get("teammates")
        self.assertIsInstance(teammates, list)
        self.assertEqual(len(teammates), 10)
        for t in teammates:
            self.assertTrue(t["name"])
            self.assertTrue(t["shared_clubs"])
            self.assertGreater(t["matches_together"], 0)
            self.assertIn(t["name"], summary_str)
            for club in t["shared_clubs"]:
                self.assertIn(club, summary_str)
            self.assertIn(str(t["matches_together"]), summary_str)
        # Keep prompt payload concise for free-tier token budgets
        self.assertLess(len(summary_str), 2000)

    def test_audit_more_or_less_summary_and_metadata_include_chain_stats(self):
        """audit_more_or_less must include each chain node's player name, stat_key, and stat_value in summary_str and metadata."""
        v = self._get_readonly_verifier()
        question, summary_str, meta = v.audit_more_or_less(1)
        self.assertIsNotNone(question)
        self.assertEqual(meta.get("type"), "more_or_less")
        chain = meta.get("chain")
        self.assertIsInstance(chain, list)
        self.assertGreaterEqual(len(chain), 2)
        for node in chain:
            self.assertTrue(node["name"])
            self.assertTrue(node["stat_key"])
            self.assertIsNotNone(node["stat_value"])
            self.assertIn(node["name"], summary_str)
            self.assertIn(str(node["stat_key"]), summary_str)
            self.assertIn(str(node["stat_value"]), summary_str)
        self.assertLess(len(summary_str), 2000)

    def test_cross_examine_pool_with_ai_confirmed_discrepancy_and_suggested_corrections(self):
        """cross_examine_pool_with_ai sets confirmed_discrepancy=True and populates structured suggested_corrections when missing_added is non-empty."""

        def fake_call_ai_confirmed(models, sys_p, usr_p, **kwargs):
            if models is PRIMARY_AI_MODELS:
                return {
                    "qualifying_players": ["Existing Player", "Joe Cole"],
                    "model_used": "gemini-2.5-flash",
                }
            return {
                "verified": True,
                "reason": "Played senior matches for both clubs.",
                "model_used": "gemini-2.5-flash-lite",
            }

        with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=fake_call_ai_confirmed):
            res = cross_examine_pool_with_ai(
                "anyone_but",
                12,
                2,
                "Played for Chelsea (excluding Lampard)",
                ["Existing Player"],
                catalog_lookup={},
            )

        self.assertEqual(res["status"], "success")
        self.assertTrue(res["confirmed_discrepancy"])
        self.assertEqual(res["missing_added"], ["Joe Cole"])
        corrections = res.get("suggested_corrections") or []
        self.assertEqual(len(corrections), 1)
        self.assertIn("Table 2", corrections[0]["field"])
        self.assertEqual(corrections[0]["correct"], "Joe Cole")
        self.assertIn("Played senior matches", corrections[0]["reason"])

        # When Model 2 rejects all candidates, confirmed_discrepancy must be False
        def fake_call_ai_rejected(models, sys_p, usr_p, **kwargs):
            if models is PRIMARY_AI_MODELS:
                return {
                    "qualifying_players": ["Existing Player", "Wrong Candidate"],
                    "model_used": "gemini-2.5-flash",
                }
            return {
                "verified": False,
                "reason": "Never played senior match.",
                "model_used": "gemini-2.5-flash-lite",
            }

        with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=fake_call_ai_rejected):
            res_empty = cross_examine_pool_with_ai(
                "player_chain",
                12,
                3,
                "Played for Arsenal & Chelsea",
                ["Existing Player"],
                catalog_lookup={},
            )
        self.assertFalse(res_empty["confirmed_discrepancy"])
        self.assertEqual(res_empty["missing_added"], [])
        self.assertEqual(res_empty["suggested_corrections"], [])

    def test_cross_examine_pool_with_ai_alias_deduplication_before_model2(self):
        """Model 1 candidates matching an existing player's alias in all_players.json must be filtered out before Model 2 runs."""
        from scripts.verify_daily_puzzles import _build_player_catalog_lookup

        catalog_lookup = _build_player_catalog_lookup(
            [
                {
                    "Name": "Ángel Di María",
                    "Aliases": ["Fideo", "Angel Di Maria"],
                    "player_id": 45320,
                    "MarketValue": 65_000_000,
                },
                {
                    "Name": "Joe Cole",
                    "Aliases": [],
                    "player_id": 3876,
                    "MarketValue": 35_000_000,
                },
            ]
        )

        model2_prompts = []

        def fake_call_ai(models, sys_p, usr_p, **kwargs):
            if models is PRIMARY_AI_MODELS:
                return {
                    "qualifying_players": ["Fideo", "Joe Cole"],
                    "model_used": "gemini-2.5-flash",
                }
            model2_prompts.append(usr_p)
            return {
                "verified": True,
                "reason": "Confirmed",
                "model_used": "gemini-2.5-flash-lite",
            }

        with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=fake_call_ai):
            res = cross_examine_pool_with_ai(
                "player_chain",
                5,
                2,
                "Played for PSG & Benfica",
                ["Ángel Di María"],
                catalog_lookup=catalog_lookup,
            )

        # Model 2 must ONLY be called for Joe Cole, NEVER for Fideo (alias of existing Ángel Di María)
        self.assertEqual(len(model2_prompts), 1)
        self.assertIn("Joe Cole", model2_prompts[0])
        self.assertNotIn("Fideo", model2_prompts[0])
        self.assertEqual(res["missing_added"], ["Joe Cole"])
        self.assertTrue(res["confirmed_discrepancy"])

    def test_execute_tier2_tasks_whitelist_excluded_star_and_non_catalog_review(self):
        """
        execute_tier2_tasks must:
        - standardize game_id and puzzle_num on ai_checks for all 4 pool modes
        - filter out excluded_star (and its aliases) for anyone_but
        - route non-catalog candidates to Puzzle Review instead of appending ID-less players to all_players
        """
        game_meta = {
            "player_chain": (
                11,
                "Q1",
                "S1",
                {
                    "type": "player_chain",
                    "target": "Cesc Fabregas",
                    "steps": [
                        {
                            "step_number": 2,
                            "active_clubs": ["Arsenal", "Barcelona"],
                            "valid_players": ["Thierry Henry"],
                        }
                    ],
                },
            ),
            "passport_fc": (
                12,
                "Q2",
                "S2",
                {
                    "type": "passport_fc",
                    "club": "Benfica",
                    "steps": [
                        {
                            "step_number": 2,
                            "nationality": "Argentina",
                            "valid_players": ["Nicolás Otamendi"],
                        }
                    ],
                },
            ),
            "anyone_but": (
                13,
                "Q3",
                "S3",
                {
                    "type": "anyone_but",
                    "excluded_player": "Cristiano Ronaldo",
                    "tables": [
                        {
                            "table_number": 1,
                            "label": "Played for Real Madrid",
                            "answers": ["Karim Benzema"],
                        }
                    ],
                },
            ),
            "this_and_that": (
                14,
                "Q4",
                "S4",
                {
                    "type": "this_and_that",
                    "statement_a": "Won the UCL",
                    "statement_b": "Played for Chelsea",
                    "answers": ["Frank Lampard"],
                },
            ),
        }

        def fake_pool_ai(gid, p_num, sub_num, c_desc, existing, **kwargs):
            if gid == "anyone_but":
                cands = ["CR7", "Ghost Unindexed Player", "Fideo"]
            elif gid == "player_chain":
                cands = ["Unindexed Mystery Player"]
            else:
                cands = ["Joe Cole"]
            return {
                "status": "success",
                "consensus": True,
                "confirmed_discrepancy": True,
                "missing_added": cands,
                "suggested_corrections": [
                    {
                        "field": f"pool ({sub_num})",
                        "current": "Missing",
                        "correct": c,
                        "reason": "Confirmed by 2 models",
                    }
                    for c in cands
                ],
                "primary_model": "gemini-2.5-flash",
                "secondary_model": "gemini-2.5-flash-lite",
                "notes": "Found missing",
            }

        v = PuzzleVerifier(fix_mode=True, dry_run=True)
        v.all_players = [
            {
                "Name": "Cristiano Ronaldo",
                "Aliases": ["CR7"],
                "player_id": 8198,
                "MarketValue": 120_000_000,
            },
            {
                "Name": "Ángel Di María",
                "Aliases": ["Fideo"],
                "player_id": 45320,
                "MarketValue": 65_000_000,
            },
            {
                "Name": "Joe Cole",
                "Aliases": [],
                "player_id": 3876,
                "MarketValue": 35_000_000,
            },
        ]
        orig_players_len = len(v.all_players)

        with (
            patch(
                "scripts.verify_daily_puzzles.cross_examine_pool_with_ai", side_effect=fake_pool_ai
            ),
            patch("scripts.verify_daily_puzzles.update_player_chain_pools"),
            patch("scripts.verify_daily_puzzles.update_passport_fc_pools"),
            patch("scripts.verify_daily_puzzles.update_anyone_but_pools"),
            patch("scripts.verify_daily_puzzles.update_this_and_that_pools"),
        ):
            execute_tier2_tasks(v, game_meta, max_workers=2, dry_run=False, fix_mode=True)

        # Never append ID-less players to all_players
        self.assertEqual(len(v.all_players), orig_players_len)
        self.assertEqual(
            [(c.get("game_id"), c.get("puzzle_num")) for c in v.ai_checks],
            [("player_chain", 11), ("passport_fc", 12), ("anyone_but", 13), ("this_and_that", 14)],
        )

        # Non-catalog player in player_chain is routed to Puzzle Review, NOT logged as expand_pool fix
        pc_check = next(c for c in v.ai_checks if c["game_id"] == "player_chain")
        self.assertTrue(pc_check["result"]["confirmed_discrepancy"])
        self.assertTrue(
            any(
                corr["correct"] == "Unindexed Mystery Player"
                and "all_players.json" in corr["reason"]
                for corr in pc_check["result"]["suggested_corrections"]
            )
        )
        self.assertFalse(any("Unindexed Mystery Player" in f["detail"] for f in v.fixes))

        # Anyone But filters out CR7 (alias of excluded_star Cristiano Ronaldo) from both fixes and suggested_corrections
        ab_check = next(c for c in v.ai_checks if c["game_id"] == "anyone_but")
        ab_corr_names = [corr["correct"] for corr in ab_check["result"]["suggested_corrections"]]
        self.assertNotIn("CR7", ab_corr_names)
        self.assertIn("Ghost Unindexed Player", ab_corr_names)
        self.assertTrue(
            any(f["game_id"] == "anyone_but" and "Ángel Di María" in f["detail"] for f in v.fixes)
        )
        self.assertFalse(any("CR7" in f["detail"] for f in v.fixes))

    def test_main_populates_flagged_reviews_for_all_four_pool_modes(self):
        """main() with --no-fix --report-sheet populates flagged_reviews for all four pool modes with exact game_id and puzzle_num."""
        captured_webhook = {}

        def fake_send_webhook(**kwargs):
            captured_webhook.update(kwargs)
            return True

        def fake_execute_tier2(verifier, game_meta, **kwargs):
            for gid, pnum, field, player in [
                ("player_chain", 101, "valid_players (Step 2)", "Joe Cole"),
                ("passport_fc", 102, "valid_players (Step 2)", "Ángel Di María"),
                ("anyone_but", 103, "answers (Table 1)", "Claudio Bravo"),
                ("this_and_that", 104, "answer_names", "Michael Carrick"),
            ]:
                verifier.ai_checks.append(
                    {
                        "game": gid,
                        "game_id": gid,
                        "puzzle_num": pnum,
                        "result": {
                            "status": "success",
                            "consensus": True,
                            "confirmed_discrepancy": True,
                            "missing_added": [player],
                            "suggested_corrections": [
                                {
                                    "field": field,
                                    "current": "Missing from pool",
                                    "correct": player,
                                    "reason": f"Confirmed missing for {gid}",
                                }
                            ],
                            "notes": f"Found 1 missing player for {gid}",
                        },
                    }
                )
            return []

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_KEY"}, clear=False),
            patch.object(
                sys,
                "argv",
                [
                    "verify_daily_puzzles.py",
                    "--offset",
                    "1",
                    "--no-fix",
                    "--report-sheet",
                    "--dry-run",
                    "--exit-zero",
                ],
            ),
            patch(
                "scripts.verify_daily_puzzles.PuzzleVerifier.run_deterministic_audit",
                return_value=("Q", "S", {"type": "standard"}),
            ),
            patch("scripts.verify_daily_puzzles.PuzzleVerifier.audit_master_entities"),
            patch("scripts.verify_daily_puzzles.PuzzleVerifier.audit_league_packs"),
            patch(
                "scripts.verify_daily_puzzles.execute_tier2_tasks", side_effect=fake_execute_tier2
            ),
            patch(
                "scripts.verify_daily_puzzles.send_webhook_report", side_effect=fake_send_webhook
            ),
        ):
            verifier_main()

        flagged = captured_webhook.get("flagged_reviews") or []
        by_game = {r["game_id"]: r for r in flagged}
        self.assertEqual(
            set(by_game.keys()),
            {"player_chain", "passport_fc", "anyone_but", "this_and_that"},
        )
        self.assertEqual(by_game["player_chain"]["puzzle_num"], 101)
        self.assertEqual(by_game["player_chain"]["correct"], "Joe Cole")
        self.assertEqual(by_game["passport_fc"]["puzzle_num"], 102)
        self.assertEqual(by_game["passport_fc"]["correct"], "Ángel Di María")
        self.assertEqual(by_game["anyone_but"]["puzzle_num"], 103)
        self.assertEqual(by_game["anyone_but"]["correct"], "Claudio Bravo")
        self.assertEqual(by_game["this_and_that"]["puzzle_num"], 104)
        self.assertEqual(by_game["this_and_that"]["correct"], "Michael Carrick")

    def test_shared_pool_writers_integration_pass_deterministic_tier1_audits(self):
        """
        Integration test: run shared ID-synced pool writers on player_chain, anyone_but,
        and this_and_that CSV fixtures and verify deterministic Tier 1 audits pass with zero ID errors.
        """
        from scripts.verify_daily_puzzles import (
            _build_player_catalog_lookup,
            update_anyone_but_pools,
            update_player_chain_pools,
            update_this_and_that_pools,
        )
        from fetch_daily import load_anyone_but, load_player_chain, load_this_and_that

        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        catalog_lookup = _build_player_catalog_lookup(v.all_players)

        # Look up real canonical entries from all_players.json
        lampard = catalog_lookup[normalize_str("Frank Lampard")]
        ferdinand = catalog_lookup[normalize_str("Rio Ferdinand")]
        joe_cole = catalog_lookup[normalize_str("Joe Cole")]
        ederson = catalog_lookup[normalize_str("Ederson")]
        di_maria = catalog_lookup[normalize_str("Ángel Di María")]
        bernardo = catalog_lookup[normalize_str("Bernardo Silva")]

        tmpdir = tempfile.mkdtemp(prefix="test_shared_pool_writers_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))

        # 1. Player Chain fixture
        pc_csv = os.path.join(tmpdir, "daily_player_chain_games.csv")
        pc_fields = [
            "game_day",
            "target_player",
            "target_player_id",
            "target_nationality",
            "target_position",
            "total_steps",
            "step_number",
            "new_constraint",
            "club",
            "active_constraints",
            "active_clubs",
            "valid_players",
            "valid_player_ids",
        ]
        with open(pc_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=pc_fields)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "target_player": lampard["Name"],
                    "target_player_id": str(lampard["player_id"]),
                    "target_nationality": lampard["Nationality"],
                    "target_position": lampard["Position"],
                    "total_steps": "2",
                    "step_number": "1",
                    "new_constraint": "Played for West Ham United",
                    "club": "West Ham United",
                    "active_constraints": json.dumps(["Played for West Ham United"]),
                    "active_clubs": json.dumps(["West Ham United"]),
                    "valid_players": json.dumps(
                        [lampard["Name"], ferdinand["Name"], joe_cole["Name"]]
                    ),
                    "valid_player_ids": json.dumps(
                        [lampard["player_id"], ferdinand["player_id"], joe_cole["player_id"]]
                    ),
                }
            )
            w.writerow(
                {
                    "game_day": "1",
                    "target_player": lampard["Name"],
                    "target_player_id": str(lampard["player_id"]),
                    "target_nationality": lampard["Nationality"],
                    "target_position": lampard["Position"],
                    "total_steps": "2",
                    "step_number": "2",
                    "new_constraint": "Played for Chelsea",
                    "club": "Chelsea",
                    "active_constraints": json.dumps(
                        ["Played for West Ham United", "Played for Chelsea"]
                    ),
                    "active_clubs": json.dumps(["West Ham United", "Chelsea"]),
                    "valid_players": json.dumps([lampard["Name"]]),
                    "valid_player_ids": json.dumps([lampard["player_id"]]),
                }
            )

        self.assertTrue(
            update_player_chain_pools(
                [(1, 2, ["Joe Cole"])], csv_path=pc_csv, catalog=catalog_lookup
            )
        )
        with open(pc_csv, encoding="utf-8") as f:
            pc_rows = list(csv.DictReader(f))
        step2_names = json.loads(pc_rows[1]["valid_players"])
        step2_ids = json.loads(pc_rows[1]["valid_player_ids"])
        self.assertEqual(step2_names, [lampard["Name"], joe_cole["Name"]])
        self.assertEqual(step2_ids, [lampard["player_id"], joe_cole["player_id"]])

        # 2. Anyone But fixture
        ab_csv = os.path.join(tmpdir, "daily_anyone_but_games.csv")
        ab_fields = [
            "game_day",
            "excluded_player",
            "excluded_player_id",
            "table_number",
            "total_tables",
            "table_label",
            "answers",
            "answer_player_ids",
            "answer_count",
        ]
        with open(ab_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=ab_fields)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "excluded_player": bernardo["Name"],
                    "excluded_player_id": str(bernardo["player_id"]),
                    "table_number": "1",
                    "total_tables": "1",
                    "table_label": "Played for Benfica",
                    "answers": json.dumps([ederson["Name"]]),
                    "answer_player_ids": json.dumps([ederson["player_id"]]),
                    "answer_count": "1",
                }
            )

        self.assertTrue(
            update_anyone_but_pools(
                [(1, 1, ["Angel Di Maria"])], csv_path=ab_csv, catalog=catalog_lookup
            )
        )
        with open(ab_csv, encoding="utf-8") as f:
            ab_rows = list(csv.DictReader(f))
        ab_names = json.loads(ab_rows[0]["answers"])
        ab_ids = json.loads(ab_rows[0]["answer_player_ids"])
        self.assertEqual(ab_names, [ederson["Name"], di_maria["Name"]])
        self.assertEqual(ab_ids, [ederson["player_id"], di_maria["player_id"]])
        self.assertEqual(ab_rows[0]["answer_count"], "2")

        # 3. This & That fixture
        tat_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")
        tat_fields = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "valid_player_ids",
            "answer_details",
        ]
        with open(tat_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=tat_fields)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "category": "club_club",
                    "statement_a": "Played for Chelsea",
                    "statement_b": "Played for West Ham United",
                    "statement_a_es": "Jugó en el Chelsea",
                    "statement_b_es": "Jugó en el West Ham United",
                    "total_answers": "1",
                    "answer_names": json.dumps([lampard["Name"]]),
                    "valid_player_ids": json.dumps([lampard["player_id"]]),
                    "answer_details": json.dumps(
                        [
                            {
                                "name": lampard["Name"],
                                "nationality": lampard["Nationality"],
                                "position": lampard["Position"],
                                "market_value": lampard["MarketValue"],
                                "detail_a": "Played for Chelsea",
                                "detail_b": "Played for West Ham United",
                                "detail_a_es": "Jugó en el Chelsea",
                                "detail_b_es": "Jugó en el West Ham United",
                                "player_id": lampard["player_id"],
                            }
                        ]
                    ),
                }
            )

        self.assertTrue(
            update_this_and_that_pools(
                [(1, ["Joe Cole"])], csv_path=tat_csv, catalog_lookup=catalog_lookup
            )
        )
        with open(tat_csv, encoding="utf-8") as f:
            tat_rows = list(csv.DictReader(f))
        tat_names = json.loads(tat_rows[0]["answer_names"])
        tat_ids = json.loads(tat_rows[0]["valid_player_ids"])
        tat_details = json.loads(tat_rows[0]["answer_details"])
        self.assertEqual(tat_names, [lampard["Name"], joe_cole["Name"]])
        self.assertEqual(tat_ids, [lampard["player_id"], joe_cole["player_id"]])
        self.assertEqual(tat_details[1]["player_id"], joe_cole["player_id"])

        # Run deterministic Tier 1 audits against the updated CSVs and verify 0 ID mismatch ERRORs
        orig_cwd = os.getcwd()
        os.chdir(tmpdir)
        try:
            pc_data = load_player_chain(1)
            ab_data = load_anyone_but(1)
            tat_data = load_this_and_that(1)
        finally:
            os.chdir(orig_cwd)

        with (
            patch("scripts.verify_daily_puzzles.load_player_chain", return_value=pc_data),
            patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=ab_data),
            patch("scripts.verify_daily_puzzles.load_this_and_that", return_value=tat_data),
        ):
            v.audit_player_chain(1)
            v.audit_anyone_but(1)
            v.audit_this_and_that(1)

        id_errors = [
            i
            for i in v.issues
            if i["severity"] == "ERROR"
            and (
                "valid_player_ids" in i["message"]
                or "answer_player_ids" in i["message"]
                or "player_id" in i["message"]
            )
        ]
        self.assertEqual(id_errors, [], f"Expected zero ID mismatch ERRORs, got: {id_errors}")

    def test_verifier_shared_cache_reuses_indexes_resolver_and_shard_ids(self):
        """A second read-only PuzzleVerifier reuses cached club/player indexes, resolver, and shard IDs."""
        from scripts import verify_daily_puzzles as vdp

        # Warm the shared caches with a first instance
        v1 = PuzzleVerifier(fix_mode=False, dry_run=True)
        r1 = v1._get_player_resolver()
        s1 = v1._get_shard_player_ids()

        with (
            patch(
                "scripts.verify_daily_puzzles._build_primary_club_catalog_index",
                wraps=vdp._build_primary_club_catalog_index,
            ) as mock_club_idx,
            patch(
                "scripts.player_catalog_cache.json.load",
                wraps=json.load,
            ) as mock_json_load,
        ):
            v2 = PuzzleVerifier(fix_mode=False, dry_run=True)
            r2 = v2._get_player_resolver()
            s2 = v2._get_shard_player_ids()

        self.assertEqual(mock_club_idx.call_count, 0)
        self.assertEqual(mock_json_load.call_count, 0)
        self.assertIs(v1.primary_clubs_by_name, v2.primary_clubs_by_name)
        self.assertIs(v1.primary_clubs_by_canon, v2.primary_clubs_by_canon)
        self.assertIs(v1.club_primary_names, v2.club_primary_names)
        self.assertIs(v1._selectable_club_norms, v2._selectable_club_norms)
        self.assertIs(v1._selectable_club_canons, v2._selectable_club_canons)
        self.assertIs(v1.player_ids_in_all, v2.player_ids_in_all)
        self.assertIs(v1._player_ids, v2._player_ids)
        self.assertIs(v1.players_by_id, v2.players_by_id)
        self.assertIs(v1.nationality_set, v2.nationality_set)
        self.assertIs(v1._player_nationalities_by_norm, v2._player_nationalities_by_norm)
        self.assertIs(v1.player_exact_names, v2.player_exact_names)
        self.assertIs(v1.player_exact_nationalities, v2.player_exact_nationalities)
        self.assertIs(r1, r2)
        self.assertIs(s1, s2)

    def test_verifier_shared_cache_invalidates_on_disk_changes_and_clear(self):
        """Modifying temporary catalog/shard files or clearing the cache invalidates cached verifier views."""
        from scripts import player_catalog_cache
        from scripts import verify_daily_puzzles as vdp

        tmpdir = tempfile.mkdtemp()
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        orig_cwd = os.getcwd()
        os.chdir(tmpdir)
        self.addCleanup(lambda: os.chdir(orig_cwd))

        clubs_path = os.path.join(tmpdir, "all_clubs.json")
        players_path = os.path.join(tmpdir, "all_players.json")
        shard_dir = os.path.join(tmpdir, "games", "catalog", "players")
        os.makedirs(shard_dir, exist_ok=True)
        shard_path = os.path.join(shard_dir, "a.json")

        initial_clubs = [{"name": "Alpha FC", "club_id": 1001, "aliases": []}]
        initial_players = [
            {
                "Name": "Alpha Striker",
                "player_id": 5001,
                "Nationality": "Spain",
                "Position": "Attack",
                "MarketValue": 10000000,
                "Aliases": [],
            }
        ]
        initial_shard = [["Alpha Striker", "Spain", "Attack", 10000000, 5001]]

        with open(clubs_path, "w", encoding="utf-8") as f:
            json.dump(initial_clubs, f)
        with open(players_path, "w", encoding="utf-8") as f:
            json.dump(initial_players, f)
        with open(shard_path, "w", encoding="utf-8") as f:
            json.dump(initial_shard, f)

        with patch.object(vdp, "PROJECT_ROOT", tmpdir):
            v1 = PuzzleVerifier(fix_mode=False, dry_run=True)
            self.assertIn("Alpha FC", v1.club_primary_names)
            self.assertNotIn("Beta United", v1.club_primary_names)
            self.assertIn("5001", v1.player_ids_in_all)
            self.assertEqual(v1._get_player_resolver().canonical_name_for_id(5001), "Alpha Striker")
            self.assertEqual(v1._get_shard_player_ids(), frozenset({"5001"}))

            # Update disk files and bump mtime_ns to ensure distinct stat keys
            updated_clubs = initial_clubs + [
                {"name": "Beta United", "club_id": 1002, "aliases": []}
            ]
            updated_players = initial_players + [
                {
                    "Name": "Beta Midfielder",
                    "player_id": 5002,
                    "Nationality": "France",
                    "Position": "Midfield",
                    "MarketValue": 20000000,
                    "Aliases": [],
                }
            ]
            updated_shard = initial_shard + [
                ["Beta Midfielder", "France", "Midfield", 20000000, 5002]
            ]

            for path, payload in (
                (clubs_path, updated_clubs),
                (players_path, updated_players),
                (shard_path, updated_shard),
            ):
                with open(path, "w", encoding="utf-8") as f:
                    json.dump(payload, f)
                st = os.stat(path)
                os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000))

            v2 = PuzzleVerifier(fix_mode=False, dry_run=True)
            self.assertIn("Beta United", v2.club_primary_names)
            self.assertIn("5002", v2.player_ids_in_all)
            self.assertEqual(
                v2._get_player_resolver().canonical_name_for_id(5002), "Beta Midfielder"
            )
            self.assertEqual(v2._get_shard_player_ids(), frozenset({"5001", "5002"}))

            # Clearing the shared cache empties all new caches and forces clean rebuild
            player_catalog_cache.clear_player_catalog_cache()
            self.assertEqual(len(player_catalog_cache._PLAYER_RESOLVER_CACHE), 0)
            self.assertEqual(len(player_catalog_cache._SHARD_PLAYER_IDS_CACHE), 0)

            v3 = PuzzleVerifier(fix_mode=False, dry_run=True)
            self.assertIsNot(v2.players_by_id, v3.players_by_id)
            self.assertIn("5002", v3.player_ids_in_all)
            self.assertEqual(v3._get_shard_player_ids(), frozenset({"5001", "5002"}))

    def test_verifier_shared_cache_isolation_for_patches_mutations_and_fix_mode(self):
        """Patched entities, post-init mutations, and fix_mode writes never leak into shared caches."""
        from scripts import verify_daily_puzzles as vdp

        # 1. Baseline read-only verifier from canonical repo catalog
        v_base = PuzzleVerifier(fix_mode=False, dry_run=True)
        base_club_count = len(v_base.all_clubs)
        base_player_count = len(v_base.all_players)
        base_resolver = v_base._get_player_resolver()

        # 2. Patched load_master_entities with synthetic records must bypass shared cache
        synth_clubs = [{"name": "Synthetic FC", "club_id": 777001, "aliases": []}]
        synth_players = [
            {
                "Name": "Synthetic Star",
                "player_id": 888001,
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 1000000,
                "Aliases": [],
            }
        ]
        with patch(
            "scripts.verify_daily_puzzles.load_master_entities",
            return_value=(synth_clubs, synth_players, {"synthetic fc"}, {"synthetic star"}),
        ):
            v_synth = PuzzleVerifier(fix_mode=False, dry_run=True)
            self.assertEqual(v_synth.club_primary_names, frozenset({"Synthetic FC"}))
            self.assertEqual(v_synth.player_ids_in_all, frozenset({"888001"}))
            synth_resolver = v_synth._get_player_resolver()
            self.assertIsNot(synth_resolver, base_resolver)
            self.assertEqual(synth_resolver.canonical_name_for_id(888001), "Synthetic Star")

        # 3. Mutating v.all_players after __init__ must bypass shared resolver cache
        v_mut = PuzzleVerifier(fix_mode=True, dry_run=False)
        v_mut.all_players.append(
            {
                "Name": "Appended Test Player",
                "player_id": 999888777,
                "Nationality": "Italy",
                "Position": "Defender",
                "MarketValue": 500000,
                "Aliases": [],
            }
        )
        mut_resolver = v_mut._get_player_resolver()
        self.assertIsNot(mut_resolver, base_resolver)
        self.assertEqual(mut_resolver.canonical_name_for_id(999888777), "Appended Test Player")

        # 4. ensure_club_exists in fix_mode=True, dry_run=False must not leak to subsequent verifiers
        v_mut.ensure_club_exists("Isolated Fix Mode Club FC", "top_transfers", 1)
        self.assertIn("Isolated Fix Mode Club FC", v_mut.all_clubs)
        self.assertTrue(v_mut.is_selectable_club_match("Isolated Fix Mode Club FC"))

        v_after = PuzzleVerifier(fix_mode=False, dry_run=True)
        self.assertEqual(len(v_after.all_clubs), base_club_count)
        self.assertEqual(len(v_after.all_players), base_player_count)
        self.assertNotIn("Isolated Fix Mode Club FC", v_after.all_clubs)
        self.assertFalse(v_after.is_selectable_club_match("Isolated Fix Mode Club FC"))
        self.assertIs(v_after._get_player_resolver(), base_resolver)
        self.assertIsNone(v_after._get_player_resolver().canonical_name_for_id(999888777))

        # 5. save_fixes() in an isolated temp dir evicts stale cache so next verifier sees saved club
        tmpdir = tempfile.mkdtemp()
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        orig_cwd = os.getcwd()
        os.chdir(tmpdir)
        self.addCleanup(lambda: os.chdir(orig_cwd))
        with open(os.path.join(tmpdir, "all_clubs.json"), "w", encoding="utf-8") as f:
            json.dump([{"name": "Initial Temp FC", "club_id": 1, "aliases": []}], f)
        with open(os.path.join(tmpdir, "all_players.json"), "w", encoding="utf-8") as f:
            json.dump([], f)

        with patch.object(vdp, "PROJECT_ROOT", tmpdir):
            v_tmp_fix = PuzzleVerifier(fix_mode=True, dry_run=False)
            v_tmp_fix.ensure_club_exists("Saved Temp FC", "top_transfers", 1)
            self.assertEqual(v_tmp_fix.save_fixes(), 1)
            v_tmp_next = PuzzleVerifier(fix_mode=False, dry_run=True)
            self.assertIn("Saved Temp FC", v_tmp_next.all_clubs)
            self.assertTrue(v_tmp_next.is_selectable_club_match("Saved Temp FC"))

    def test_filter_distinct_consensus_models_preserves_at_least_five_fallbacks(self):
        from scripts.verify_daily_puzzles import _filter_distinct_consensus_models

        for entry in PRIMARY_AI_MODELS:
            model_name = entry["model"]
            remaining = _filter_distinct_consensus_models(f"{model_name} (Search Grounded)")
            remaining_names = [m["model"] for m in remaining]
            self.assertNotIn(model_name, remaining_names)
            self.assertGreaterEqual(
                len(remaining_names),
                5,
                f"Expected >= 5 fallback models after excluding {model_name}, got {remaining_names}",
            )

    def test_apply_approved_review_parses_scoped_pool_fields_and_rejects_more_or_less(self):
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_review_to_csv,
        )

        # 1. more_or_less rejects unknown schema fields (e.g. bare 'goals' instead of 'overall.total_goals')
        ok_mol, msg_mol = apply_approved_review_to_csv(
            {
                "gameId": "more_or_less",
                "puzzleNum": 1,
                "field": "goals",
                "current": "100",
                "correct": "105",
            },
            recompile=False,
        )
        self.assertFalse(ok_mol)
        self.assertIn("Unknown field", msg_mol)

        # 2. Scoped anyone_but 'answers (Table 2)' updates only Table 2 + answer_count + answer_player_ids
        tmpdir = tempfile.mkdtemp(prefix="test_scoped_review_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))

        ab_csv = os.path.join(tmpdir, "daily_anyone_but_games.csv")
        ab_fields = [
            "game_day",
            "excluded_player",
            "table_number",
            "table_label",
            "answers",
            "answer_player_ids",
            "answer_count",
        ]
        with open(ab_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=ab_fields)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "excluded_player": "Bernardo Silva",
                    "table_number": "1",
                    "table_label": "Played for Benfica",
                    "answers": json.dumps(["Ederson"]),
                    "answer_player_ids": json.dumps([238223]),
                    "answer_count": "1",
                }
            )
            w.writerow(
                {
                    "game_day": "1",
                    "excluded_player": "Bernardo Silva",
                    "table_number": "2",
                    "table_label": "Played for Manchester City",
                    "answers": json.dumps(["Rodri"]),
                    "answer_player_ids": json.dumps([357565]),
                    "answer_count": "1",
                }
            )

        pfc_csv = os.path.join(tmpdir, "daily_passport_fc_games.csv")
        pfc_fields = [
            "game_day",
            "club",
            "difficulty",
            "step_number",
            "nationality",
            "valid_players",
            "valid_player_ids",
            "pool_size",
        ]
        with open(pfc_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=pfc_fields)
            w.writeheader()
            for step_num, nat, players in [
                (1, "Brazil", ["Ederson"]),
                (2, "Spain", ["Rodri"]),
                (3, "Argentina", ["Sergio Agüero"]),
            ]:
                w.writerow(
                    {
                        "game_day": "1",
                        "club": "Manchester City",
                        "difficulty": "medium",
                        "step_number": str(step_num),
                        "nationality": nat,
                        "valid_players": json.dumps(players),
                        "valid_player_ids": json.dumps([1]),
                        "pool_size": str(len(players)),
                    }
                )

        orig_ab_resolver = GAME_CSV_SCHEMAS["anyone_but"]["csv_resolver"]
        orig_pfc_resolver = GAME_CSV_SCHEMAS["passport_fc"]["csv_resolver"]

        def _fake_audit(self_verifier, gid, pnum):
            return None, None, {}

        with (
            patch.dict(
                GAME_CSV_SCHEMAS["anyone_but"],
                {"csv_resolver": lambda _p: ab_csv},
            ),
            patch.dict(
                GAME_CSV_SCHEMAS["passport_fc"],
                {"csv_resolver": lambda _p: pfc_csv},
            ),
            patch.object(PuzzleVerifier, "run_deterministic_audit", _fake_audit),
        ):
            ok_ab, msg_ab = apply_approved_review_to_csv(
                {
                    "gameId": "anyone_but",
                    "puzzleNum": 1,
                    "field": "answers (Table 2)",
                    "current": "Missing from Table 2",
                    "correct": "Kevin De Bruyne",
                },
                recompile=False,
            )
            self.assertTrue(ok_ab, msg_ab)

            ok_pfc, msg_pfc = apply_approved_review_to_csv(
                {
                    "gameId": "passport_fc",
                    "puzzleNum": 1,
                    "field": "valid_players (Step 3)",
                    "current": "Missing from Step 3",
                    "correct": "Julián Álvarez",
                },
                recompile=False,
            )
            self.assertTrue(ok_pfc, msg_pfc)

        self.assertIs(GAME_CSV_SCHEMAS["anyone_but"]["csv_resolver"], orig_ab_resolver)
        self.assertIs(GAME_CSV_SCHEMAS["passport_fc"]["csv_resolver"], orig_pfc_resolver)

        with open(ab_csv, encoding="utf-8") as f:
            ab_rows = list(csv.DictReader(f))
        self.assertEqual(json.loads(ab_rows[0]["answers"]), ["Ederson"])
        self.assertEqual(ab_rows[0]["answer_count"], "1")
        self.assertEqual(json.loads(ab_rows[1]["answers"]), ["Rodri", "Kevin De Bruyne"])
        self.assertEqual(ab_rows[1]["answer_count"], "2")

        with open(pfc_csv, encoding="utf-8") as f:
            pfc_rows = list(csv.DictReader(f))
        self.assertEqual(json.loads(pfc_rows[0]["valid_players"]), ["Ederson"])
        self.assertEqual(json.loads(pfc_rows[1]["valid_players"]), ["Rodri"])
        self.assertEqual(
            json.loads(pfc_rows[2]["valid_players"]), ["Sergio Agüero", "Julián Álvarez"]
        )
        self.assertEqual(pfc_rows[2]["pool_size"], "2")

    def test_sync_approved_reviews_deferred_manifest_and_pr_body_extraction(self):
        from scripts.verify_daily_puzzles import (
            extract_applied_reviews_manifest_from_pr_body,
            mark_reviews_applied_from_manifest,
            sync_approved_reviews,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_review_manifest_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        manifest_path = os.path.join(tmpdir, "applied_reviews.json")

        fake_reviews = [
            {
                "rowIndex": 7,
                "gameId": "anyone_but",
                "puzzleNum": 1,
                "field": "answers (Table 2)",
                "current": "Missing from Table 2",
                "correct": "Kevin De Bruyne",
                "reason": "Confirmed by human reviewer",
            }
        ]

        class _FakeResp:
            def __init__(self, payload):
                self._bytes = json.dumps(payload).encode("utf-8")

            def read(self):
                return self._bytes

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        with (
            patch.dict(os.environ, {"ADMIN_API_TOKEN": "test-admin-token"}, clear=False),
            patch(
                "scripts.verify_daily_puzzles.urllib.request.urlopen",
                return_value=_FakeResp({"status": "success", "approved": fake_reviews}),
            ),
            patch(
                "scripts.verify_daily_puzzles.apply_approved_review_to_csv",
                return_value=(True, "Updated daily_anyone_but_games.csv [anyone_but #1] answers"),
            ),
            patch("scripts.verify_daily_puzzles.mark_review_applied") as mock_mark,
        ):
            applied = sync_approved_reviews(
                recompile=False, mark_applied=False, manifest_path=manifest_path
            )

        self.assertEqual(applied, 1)
        mock_mark.assert_not_called()
        with open(manifest_path, encoding="utf-8") as f:
            written = json.load(f)
        self.assertEqual(len(written), 1)
        self.assertEqual(written[0]["rowIndex"], 7)
        self.assertEqual(written[0]["field"], "answers (Table 2)")

        pr_body = (
            "Summary\n<!-- REVIEW_SYNC_MANIFEST_START\n"
            + json.dumps(written)
            + "\nREVIEW_SYNC_MANIFEST_END -->\n"
        )
        extracted = extract_applied_reviews_manifest_from_pr_body(pr_body)
        self.assertEqual(len(extracted), 1)
        self.assertEqual(extracted[0]["rowIndex"], 7)

        with patch("scripts.verify_daily_puzzles.mark_review_applied", return_value=True) as m_mark:
            marked, failed = mark_reviews_applied_from_manifest(
                manifest_path, require_non_empty=True
            )
        self.assertEqual((marked, failed), (1, 0))
        m_mark.assert_called_once_with(7, "anyone_but", 1)

    def test_cross_examine_fact_with_ai_selects_mode_specific_prompts_for_all_8_modes(self):
        from scripts.verify_daily_puzzles import cross_examine_fact_with_ai

        expected_mode_markers = {
            "top_transfers": ("Transfermarkt", "transfer direction"),
            "transfer_destination": ("Transfermarkt", "transfer direction"),
            "club_connect": ("Transfermarkt", "transfer direction"),
            "top_scorers": ("goal totals", "ranking order"),
            "more_or_less": ("player_career_stats_summary.json", "comparison direction"),
            "linem_up": ("starting XI", "stadium"),
            "played_with": ("shared club overlap", "co-appearance"),
            "teammates": ("shared club overlap", "co-appearance"),
        }

        for gid, (sys_marker, usr_marker) in expected_mode_markers.items():
            captured = {}

            def _fake_call_ai_api(models, sys_p, usr_p, **kwargs):
                captured["sys"] = sys_p
                captured["usr"] = usr_p
                return {
                    "all_factual": True,
                    "model_used": PRIMARY_AI_MODELS[0]["model"],
                    "notes": "ok",
                }

            with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=_fake_call_ai_api):
                res = cross_examine_fact_with_ai(gid, 5, f"{gid} question", "summary data")

            self.assertTrue(res.get("all_factual"))
            self.assertIn(sys_marker.lower(), captured["sys"].lower(), f"Mode {gid} system prompt")
            self.assertIn(usr_marker.lower(), captured["usr"].lower(), f"Mode {gid} user prompt")
            self.assertIn(gid, captured["sys"])

    def test_top_scorers_prompt_spec_documents_big5_and_uefa_club_span_scope(self):
        from scripts.verify_daily_puzzles import (
            _TOP_SCORERS_PROMPT_SPEC,
            cross_examine_fact_with_ai,
        )

        rules = _TOP_SCORERS_PROMPT_SPEC["rules"]
        user_inst = _TOP_SCORERS_PROMPT_SPEC["user_instruction"]

        for needle in (
            "Big-5 top-flight leagues",
            "UEFA Champions League",
            "UEFA Europa League",
            "Championship",
            "2. Bundesliga",
            "DFB-Pokal",
            "domestic cups",
        ):
            self.assertIn(needle, rules)

        self.assertIn("Big-5 top-flight leagues", user_inst)
        self.assertIn("UEFA Champions League", user_inst)
        self.assertIn("UEFA Europa League", user_inst)
        self.assertIn(
            "ignore excluded second-tier/lower-division and domestic-cup totals", user_inst
        )

        captured = {}

        def _fake_call_ai_api(models, sys_p, usr_p, **kwargs):
            captured["sys"] = sys_p
            captured["usr"] = usr_p
            return {
                "all_factual": True,
                "model_used": PRIMARY_AI_MODELS[0]["model"],
                "notes": "ok",
            }

        with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=_fake_call_ai_api):
            res = cross_examine_fact_with_ai(
                "top_scorers",
                145,
                "Top goalscorers for 1. FC Köln (2012–2026)",
                "Anthony Modeste (64 goals)",
            )

        self.assertTrue(res.get("all_factual"))
        self.assertIn("2. Bundesliga", captured["sys"])
        self.assertIn("DFB-Pokal", captured["sys"])
        self.assertIn("UEFA Europa League", captured["usr"])

    def test_multi_offset_1_to_3_populates_tier2_tasks_for_all_three_offsets(self):
        from scripts.verify_daily_puzzles import (
            build_tier2_tasks,
            parse_offsets_arg,
            record_game_meta_entry,
        )

        offsets = parse_offsets_arg("1-3", 1)
        self.assertEqual(offsets, [1, 2, 3])

        game_meta = {}
        for off in offsets:
            p_num = 100 + off
            record_game_meta_entry(
                game_meta,
                "top_scorers",
                p_num,
                f"Top scorers #{p_num}",
                f"Summary #{p_num}",
                {"type": "standard"},
            )
            record_game_meta_entry(
                game_meta,
                "anyone_but",
                p_num,
                f"Anyone But #{p_num}",
                f"AB summary #{p_num}",
                {
                    "type": "anyone_but",
                    "excluded_player": "Messi",
                    "tables": [
                        {"table_number": 1, "label": "Played for Barca", "answers": ["Xavi"]}
                    ],
                },
            )

        tasks = build_tier2_tasks(game_meta)
        ts_pnums = [t["puzzle_num"] for t in tasks if t["game_id"] == "top_scorers"]
        ab_pnums = [t["puzzle_num"] for t in tasks if t["game_id"] == "anyone_but"]
        self.assertEqual(ts_pnums, [101, 102, 103])
        self.assertEqual(ab_pnums, [101, 102, 103])

    def test_ci_workflows_wire_review_sync_and_3_day_lookahead(self):
        sync_wf = open(
            os.path.join(PROJECT_ROOT, ".github", "workflows", "sync_approved_overrides.yml"),
            encoding="utf-8",
        ).read()
        sync_manifest_script = open(
            os.path.join(PROJECT_ROOT, "scripts", "sync_override_manifests.py"),
            encoding="utf-8",
        ).read()
        self.assertIn("--sync-overrides-only", sync_wf)
        self.assertIn("--sync-reviews-only", sync_wf)
        self.assertIn("--mark-reviews-applied-from-manifest", sync_wf)
        self.assertIn("scripts/sync_override_manifests.py prepare-pr-body", sync_wf)
        self.assertIn("scripts/sync_override_manifests.py extract-merge-manifests", sync_wf)
        self.assertIn("REVIEW_SYNC_MANIFEST_START", sync_manifest_script)

        deploy_wf = open(
            os.path.join(PROJECT_ROOT, ".github", "workflows", "deploy.yml"),
            encoding="utf-8",
        ).read()
        self.assertNotIn("proactive_ai_fact_check", deploy_wf)

        audit_wf = open(
            os.path.join(PROJECT_ROOT, ".github", "workflows", "daily_puzzle_ai_audit.yml"),
            encoding="utf-8",
        ).read()
        self.assertIn(
            'verify_daily_puzzles.py --offsets "${OFFSETS}" --no-fix --report-sheet',
            audit_wf,
        )
        self.assertIn("default: '1-3'", audit_wf)

    def test_this_and_that_auditor_enforces_per_id_metadata_parity(self):
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        # Pick a real player from all_players.json so catalog/shard ID checks pass cleanly
        sample_pid = "161869"
        cat_rec = v.players_by_id[sample_pid]
        sample_name = cat_rec["Name"]
        cat_nat = cat_rec["Nationality"]
        cat_pos = cat_rec["Position"]
        cat_mv = int(cat_rec.get("MarketValue") or 0)

        wrong_nat = "Mali" if cat_nat != "Mali" else "Spain"
        wrong_pos = "Goalkeeper" if cat_pos != "Goalkeeper" else "Attack"
        wrong_mv = cat_mv + 5000000

        bad_tat = {
            "category": "club_club",
            "statement_a": "Played for AS Monaco",
            "statement_b": "Played for Everton",
            "answer_names": [sample_name],
            "valid_player_ids": [int(sample_pid)],
            "answer_details": [
                {
                    "name": sample_name,
                    "player_id": int(sample_pid),
                    "nationality": wrong_nat,
                    "position": wrong_pos,
                    "market_value": wrong_mv,
                }
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_this_and_that", return_value=(bad_tat, {})):
            v.issues = []
            v.audit_this_and_that(998)
            err_msgs = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
            self.assertTrue(any("Metadata nationality mismatch" in m for m in err_msgs), err_msgs)
            self.assertTrue(any("Metadata position mismatch" in m for m in err_msgs), err_msgs)
            self.assertTrue(any("Metadata market_value mismatch" in m for m in err_msgs), err_msgs)

        # Matching metadata produces zero metadata parity errors
        good_tat = dict(bad_tat)
        good_tat["answer_details"] = [
            {
                "name": sample_name,
                "player_id": int(sample_pid),
                "nationality": cat_nat,
                "position": cat_pos,
                "market_value": cat_mv,
            }
        ]
        with patch("scripts.verify_daily_puzzles.load_this_and_that", return_value=(good_tat, {})):
            v.issues = []
            v.audit_this_and_that(998)
            parity_errs = [
                i["message"]
                for i in v.issues
                if i["severity"] == "ERROR" and "Metadata " in i["message"]
            ]
            self.assertEqual(parity_errs, [], parity_errs)

    def test_approved_review_and_override_recompile_only_matching_scheduled_offsets(self):
        """apply_approved_review_to_csv and apply_approved_override_to_csv pass distinct
        (chrono_pnum, content_puzzle_id) only for matching live/archive offsets in 0..maxBackDays."""
        from datetime import UTC, datetime
        from scripts.verify_daily_puzzles import (
            apply_approved_override_to_csv,
            apply_approved_review_to_csv,
        )

        fixed_utc = datetime(2026, 12, 22, 12, 0, 0, tzinfo=UTC)

        class _FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed_utc.astimezone(tz) if tz is not None else fixed_utc

        # Launch 2026-07-27:
        # 2026-12-22 (day_offset=0) -> chrono 149, content 46
        # 2026-12-19 (day_offset=3) -> chrono 146, content 44
        # 2026-12-23 (future +1)    -> chrono 150, content 47 (must NOT recompile)
        # 2026-12-14 (day_offset=8) -> chrono 141, content 99 (outside maxBackDays=7, must NOT recompile)
        fake_ledger = {
            "2026-12-22": {"puzzles": {"top_scorers": 46}},
            "2026-12-19": {"puzzles": {"top_scorers": 44}},
            "2026-12-23": {"puzzles": {"top_scorers": 47}},
            "2026-12-14": {"puzzles": {"top_scorers": 99}},
        }
        games_by_id = {
            "top_scorers": {
                "id": "top_scorers",
                "launchDate": "2026-07-27",
                "cycleDays": 360,
                "maxBackDays": 7,
            }
        }

        tmp_dir = tempfile.mkdtemp(prefix="fa_recompile_offsets_")
        self.addCleanup(shutil.rmtree, tmp_dir, True)
        csv_path = os.path.join(tmp_dir, "daily_scorers_games.csv")
        ledger_path = os.path.join(tmp_dir, "approved_overrides.json")

        def _write_scorers_csv():
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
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
                for day_num in (44, 46, 47, 99):
                    writer.writerow(
                        {
                            "game_day": str(day_num),
                            "selected_target": "Premier League 2023/24",
                            "player_name": "Old Player",
                            "club_name": "Arsenal",
                            "goals": "20",
                            "appearances": "30",
                            "nationality": "England",
                            "player_id": "1001",
                        }
                    )

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["top_scorers"] = dict(GAME_CSV_SCHEMAS["top_scorers"])
        patched_schemas["top_scorers"]["csv_resolver"] = lambda _pnum: csv_path

        # 1) apply_approved_review_to_csv: live (46 -> chrono 149, d=0), archive (44 -> chrono 146, d=3),
        #    future (47 -> skipped), out-of-window (99 -> skipped)
        for pnum, expected in (
            (46, (149, 0, 46)),
            (44, (146, 3, 44)),
            (47, None),
            (99, None),
        ):
            _write_scorers_csv()
            with (
                patch("scripts.verify_daily_puzzles.datetime", _FrozenDatetime),
                patch(
                    "scripts.verify_daily_puzzles._load_schedule_ledger_cached",
                    return_value=fake_ledger,
                ),
                patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
                patch.object(PuzzleVerifier, "run_deterministic_audit", return_value=None),
                patch("scripts.verify_daily_puzzles.compile_game") as mock_compile,
            ):
                ok, msg = apply_approved_review_to_csv(
                    {
                        "gameId": "top_scorers",
                        "puzzleNum": pnum,
                        "field": "player_name",
                        "current": "Old Player",
                        "correct": "New Player",
                    },
                    games_by_id=games_by_id,
                    recompile=True,
                )
            self.assertTrue(ok, msg)
            if expected is None:
                mock_compile.assert_not_called()
            else:
                mock_compile.assert_called_once()
                call_args, call_kwargs = mock_compile.call_args
                self.assertEqual(
                    (
                        call_args[1],
                        call_kwargs.get("day_offset"),
                        call_kwargs.get("content_puzzle_id"),
                    ),
                    expected,
                )

        # 2) apply_approved_override_to_csv: same live/archive/out-of-window behavior
        for pnum, expected in (
            (46, (149, 0, 46)),
            (44, (146, 3, 44)),
            (47, None),
            (99, None),
        ):
            _write_scorers_csv()
            if os.path.exists(ledger_path):
                os.unlink(ledger_path)
            with (
                patch("scripts.verify_daily_puzzles.datetime", _FrozenDatetime),
                patch(
                    "scripts.verify_daily_puzzles._load_schedule_ledger_cached",
                    return_value=fake_ledger,
                ),
                patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
                patch.object(PuzzleVerifier, "run_deterministic_audit", return_value=None),
                patch("scripts.verify_daily_puzzles.compile_game") as mock_compile,
            ):
                ok, msg = apply_approved_override_to_csv(
                    {
                        "gameId": "top_scorers",
                        "puzzleNum": pnum,
                        "puzzleId": str(pnum),
                        "player_name": "Erling Haaland",
                        "goals": 28,
                        "club": "Manchester City",
                        "appearances": "31",
                        "nationality": "Norway",
                        "player_id": "418560",
                    },
                    games_by_id=games_by_id,
                    recompile=True,
                    ledger_path=ledger_path,
                )
            self.assertTrue(ok, msg)
            if expected is None:
                mock_compile.assert_not_called()
            else:
                mock_compile.assert_called_once()
                call_args, call_kwargs = mock_compile.call_args
                self.assertEqual(
                    (
                        call_args[1],
                        call_kwargs.get("day_offset"),
                        call_kwargs.get("content_puzzle_id"),
                    ),
                    expected,
                )

    def test_override_exception_rollback_restores_csv_and_ledger_byte_for_byte(self):
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_override_to_csv,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_override_exc_rollback_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))

        ts_csv = os.path.join(tmpdir, "daily_scorers_games.csv")
        ts_cols = [
            "game_day",
            "selected_target",
            "player_name",
            "club_name",
            "goals",
            "appearances",
            "nationality",
            "player_id",
        ]
        with open(ts_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=ts_cols)
            w.writeheader()
            for i in range(10):
                w.writerow(
                    {
                        "game_day": "1",
                        "selected_target": "Premier League 2024/25",
                        "player_name": f"Scorer S{i}",
                        "club_name": "Chelsea",
                        "goals": str(25 - i),
                        "appearances": "30",
                        "nationality": "England",
                        "player_id": str(1000 + i),
                    }
                )
        with open(ts_csv, "rb") as f:
            original_csv_bytes = f.read()

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["top_scorers"] = {"csv_resolver": lambda _p: ts_csv}

        # Case 1: Ledger did not exist beforehand -> newly created ledger must be unlinked
        new_ledger = os.path.join(tmpdir, "new_ledger.json")
        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch.object(
                PuzzleVerifier,
                "run_deterministic_audit",
                side_effect=RuntimeError("boom inside audit"),
            ),
        ):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Erling Haaland",
                    "goals": 28,
                    "club": "Manchester City",
                    "appearances": "31",
                    "nationality": "Norway",
                    "player_id": "418560",
                },
                recompile=False,
                ledger_path=new_ledger,
            )

        self.assertFalse(ok)
        self.assertIn("rolled back", msg.lower())
        self.assertIn("boom inside audit", msg)
        with open(ts_csv, "rb") as f:
            self.assertEqual(f.read(), original_csv_bytes)
        self.assertFalse(os.path.exists(new_ledger))

        # Case 2: Existing ledger -> restored byte-for-byte
        existing_ledger = os.path.join(tmpdir, "existing_ledger.json")
        original_ledger_bytes = json.dumps({"version": 1, "entries": []}, indent=2).encode("utf-8")
        with open(existing_ledger, "wb") as f:
            f.write(original_ledger_bytes)

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch.object(
                PuzzleVerifier,
                "run_deterministic_audit",
                side_effect=ValueError("bad cell"),
            ),
        ):
            ok2, msg2 = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Erling Haaland",
                    "goals": 28,
                    "club": "Manchester City",
                    "appearances": "31",
                    "nationality": "Norway",
                    "player_id": "418560",
                },
                recompile=False,
                ledger_path=existing_ledger,
            )

        self.assertFalse(ok2)
        self.assertIn("bad cell", msg2)
        with open(ts_csv, "rb") as f:
            self.assertEqual(f.read(), original_csv_bytes)
        with open(existing_ledger, "rb") as f:
            self.assertEqual(f.read(), original_ledger_bytes)

    def test_top_scorers_blank_appearances_defaults_zero_and_passes_audit(self):
        from fetch_daily import load_top_scorers
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_override_to_csv,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_top_scorers_blank_apps_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))

        # Copy puzzle #1 from live daily_scorers_games.csv into a temp CSV
        ts_csv = os.path.join(tmpdir, "daily_scorers_games.csv")
        with open("daily_scorers_games.csv", encoding="utf-8") as src:
            reader = csv.DictReader(src)
            fieldnames = list(reader.fieldnames or [])
            day1_rows = [r for r in reader if r.get("game_day") == "1"]
        self.assertGreaterEqual(len(day1_rows), 10)
        with open(ts_csv, "w", encoding="utf-8", newline="") as dst:
            w = csv.DictWriter(dst, fieldnames=fieldnames)
            w.writeheader()
            w.writerows(day1_rows)

        ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["top_scorers"] = {"csv_resolver": lambda _p: ts_csv}

        # Pick a real catalog player not already in day 1
        existing_names = {r["player_name"] for r in day1_rows}
        override_name = "Erling Haaland" if "Erling Haaland" not in existing_names else "Harry Kane"
        override_pid = "418560" if override_name == "Erling Haaland" else "132098"
        override_nat = "Norway" if override_name == "Erling Haaland" else "England"

        def _load_from_tmp(puzzle_num):
            with patch(
                "fetch_daily._get_csv_row_index",
                side_effect=lambda _p: {
                    "rows_by_day": {1: list(csv.DictReader(open(ts_csv, encoding="utf-8")))}
                },
            ):
                return load_top_scorers(puzzle_num)

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_top_scorers", side_effect=_load_from_tmp),
        ):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": override_name,
                    "goals": 999,
                    "club": "",
                    "appearances": "",
                    "nationality": override_nat,
                    "player_id": override_pid,
                },
                recompile=False,
                ledger_path=ledger_path,
            )

        self.assertTrue(ok, msg)
        with open(ts_csv, encoding="utf-8") as f:
            updated_rows = list(csv.DictReader(f))
        self.assertEqual(updated_rows[0]["player_name"], override_name)
        self.assertEqual(updated_rows[0]["appearances"], "0")
        self.assertEqual(updated_rows[0]["club_name"], "Unknown")

        # Also verify load_top_scorers handles a pre-existing blank cell without raising ValueError
        updated_rows[0]["appearances"] = ""
        with open(ts_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fieldnames)
            w.writeheader()
            w.writerows(updated_rows)
        gd, _ = _load_from_tmp(1)
        self.assertIsNotNone(gd)
        self.assertEqual(gd["scorers"][0]["appearances"], 0)

    def test_pool_overrides_preserve_distinct_id_homonyms_across_all_four_games(self):
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_override_to_csv,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_homonym_pool_overrides_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))

        # 1. passport_fc #7 step 1 (real club-verified pool with 2x Rui Costa + 2x Nuno Santos)
        pf_csv = os.path.join(tmpdir, "daily_passport_fc_games.csv")
        with open("daily_passport_fc_games.csv", encoding="utf-8") as src:
            reader = csv.DictReader(src)
            pf_fields = list(reader.fieldnames or [])
            pf_day7 = [r for r in reader if r.get("game_day") == "7"]
        self.assertTrue(pf_day7)
        step1_orig = next(r for r in pf_day7 if r.get("step_number") == "1")
        orig_players = json.loads(step1_orig["valid_players"])
        orig_ids = json.loads(step1_orig["valid_player_ids"])
        orig_count = len(orig_players)
        self.assertGreater(orig_count, 0)
        self.assertEqual(len(orig_ids), orig_count)
        self.assertEqual(orig_players.count("Rui Costa"), 2)
        self.assertEqual(orig_players.count("Nuno Santos"), 2)

        with open(pf_csv, "w", encoding="utf-8", newline="") as dst:
            w = csv.DictWriter(dst, fieldnames=pf_fields)
            w.writeheader()
            w.writerows(pf_day7)

        # 2. player_chain with existing distinct-ID homonyms
        pc_csv = os.path.join(tmpdir, "daily_player_chain_games.csv")
        pc_fields = [
            "game_day",
            "target_player",
            "target_player_id",
            "target_nationality",
            "target_position",
            "total_steps",
            "step_number",
            "new_constraint",
            "club",
            "active_constraints",
            "active_clubs",
            "valid_players",
            "valid_player_ids",
        ]
        with open(pc_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=pc_fields)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "target_player": "Rui Costa",
                    "target_player_id": "3624",
                    "target_nationality": "Portugal",
                    "target_position": "Midfield",
                    "total_steps": "1",
                    "step_number": "1",
                    "new_constraint": "Played for Benfica",
                    "club": "Benfica",
                    "active_constraints": json.dumps(["Played for Benfica"]),
                    "active_clubs": json.dumps(["Benfica"]),
                    "valid_players": json.dumps(["Rui Costa", "Rui Costa"]),
                    "valid_player_ids": json.dumps([451858, 3624]),
                }
            )

        # 3. this_and_that with existing distinct-ID homonyms
        tat_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")
        tat_fields = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "valid_player_ids",
            "answer_details",
        ]
        with open(tat_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=tat_fields)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "category": "club_club",
                    "statement_a": "Played for Benfica",
                    "statement_b": "From Portugal",
                    "statement_a_es": "Jugó en Benfica",
                    "statement_b_es": "De Portugal",
                    "total_answers": "4",
                    "answer_names": json.dumps(
                        ["Rui Costa", "Rui Costa", "Nuno Santos", "Nuno Santos"]
                    ),
                    "valid_player_ids": json.dumps([451858, 3624, 367468, 290391]),
                    "answer_details": json.dumps(
                        [
                            {"name": "Rui Costa", "player_id": 451858},
                            {"name": "Rui Costa", "player_id": 3624},
                            {"name": "Nuno Santos", "player_id": 367468},
                            {"name": "Nuno Santos", "player_id": 290391},
                        ]
                    ),
                }
            )

        # 4. anyone_but with existing distinct-ID homonyms
        ab_csv = os.path.join(tmpdir, "daily_anyone_but_games.csv")
        ab_fields = [
            "game_day",
            "excluded_player",
            "table_number",
            "answer_count",
            "answers",
            "answer_player_ids",
        ]
        with open(ab_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=ab_fields)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "excluded_player": "Cristiano Ronaldo",
                    "table_number": "1",
                    "answer_count": "2",
                    "answers": json.dumps(["Rui Costa", "Rui Costa"]),
                    "answer_player_ids": json.dumps([451858, 3624]),
                }
            )

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["passport_fc"] = {"csv_resolver": lambda _p: pf_csv}
        patched_schemas["player_chain"] = {"csv_resolver": lambda _p: pc_csv}
        patched_schemas["this_and_that"] = {"csv_resolver": lambda _p: tat_csv}
        patched_schemas["anyone_but"] = {"csv_resolver": lambda _p: ab_csv}
        ledger_path = os.path.join(tmpdir, "ledger.json")

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch.object(PuzzleVerifier, "run_deterministic_audit", return_value=None),
        ):
            # passport_fc #7 step 1: append distinct-ID Rui Costa (999001)
            ok_pf, msg_pf = apply_approved_override_to_csv(
                {
                    "gameId": "passport_fc",
                    "puzzleNum": 7,
                    "puzzleId": "7",
                    "player_name": "Rui Costa",
                    "player_id": "999001",
                    "step_number": 1,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok_pf, msg_pf)
            self.assertNotIn("Already present", msg_pf)

            # Re-applying the same ID (3624) should report Already present and not duplicate
            ok_pf_dup, msg_pf_dup = apply_approved_override_to_csv(
                {
                    "gameId": "passport_fc",
                    "puzzleNum": 7,
                    "puzzleId": "7",
                    "player_name": "Rui Costa",
                    "player_id": "3624",
                    "step_number": 1,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok_pf_dup, msg_pf_dup)
            self.assertIn("Already present", msg_pf_dup)

            # player_chain: append distinct-ID Rui Costa (999001)
            ok_pc, msg_pc = apply_approved_override_to_csv(
                {
                    "gameId": "player_chain",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Rui Costa",
                    "player_id": "999001",
                    "step_number": 1,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok_pc, msg_pc)

            # this_and_that: append distinct-ID Rui Costa (999001)
            ok_tat, msg_tat = apply_approved_override_to_csv(
                {
                    "gameId": "this_and_that",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Rui Costa",
                    "player_id": "999001",
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok_tat, msg_tat)

            # anyone_but: append distinct-ID Rui Costa (999001)
            ok_ab, msg_ab = apply_approved_override_to_csv(
                {
                    "gameId": "anyone_but",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Rui Costa",
                    "player_id": "999001",
                    "table_number": 1,
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok_ab, msg_ab)

        with open(pf_csv, encoding="utf-8") as f:
            pf_s1 = next(r for r in csv.DictReader(f) if r["step_number"] == "1")
        pf_players = json.loads(pf_s1["valid_players"])
        pf_ids = json.loads(pf_s1["valid_player_ids"])
        self.assertEqual(len(pf_players), orig_count + 1)
        self.assertEqual(len(pf_ids), orig_count + 1)
        self.assertEqual(pf_s1["pool_size"], str(orig_count + 1))
        self.assertEqual(pf_players.count("Rui Costa"), 3)
        self.assertEqual(pf_players.count("Nuno Santos"), 2)
        self.assertIn(999001, pf_ids)

        with open(pc_csv, encoding="utf-8") as f:
            pc_r = next(csv.DictReader(f))
        self.assertEqual(json.loads(pc_r["valid_players"]), ["Rui Costa", "Rui Costa", "Rui Costa"])
        self.assertEqual(json.loads(pc_r["valid_player_ids"]), [451858, 3624, 999001])

        with open(tat_csv, encoding="utf-8") as f:
            tat_r = next(csv.DictReader(f))
        self.assertEqual(len(json.loads(tat_r["answer_names"])), 5)
        self.assertEqual(
            json.loads(tat_r["valid_player_ids"]), [451858, 3624, 367468, 290391, 999001]
        )
        self.assertEqual(len(json.loads(tat_r["answer_details"])), 5)

        with open(ab_csv, encoding="utf-8") as f:
            ab_r = next(csv.DictReader(f))
        self.assertEqual(json.loads(ab_r["answers"]), ["Rui Costa", "Rui Costa", "Rui Costa"])
        self.assertEqual(json.loads(ab_r["answer_player_ids"]), [451858, 3624, 999001])

    def test_player_chain_step2_override_cascades_and_passes_monotonicity_audit(self):
        from fetch_daily import load_player_chain
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_override_to_csv,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_pc_cascade_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))

        pc_csv = os.path.join(tmpdir, "daily_player_chain_games.csv")
        with open("daily_player_chain_games.csv", encoding="utf-8") as src:
            reader = csv.DictReader(src)
            pc_fields = list(reader.fieldnames or [])
            day1_rows = [r for r in reader if r.get("game_day") == "1"]
        self.assertGreaterEqual(len(day1_rows), 2)
        with open(pc_csv, "w", encoding="utf-8", newline="") as dst:
            w = csv.DictWriter(dst, fieldnames=pc_fields)
            w.writeheader()
            w.writerows(day1_rows)

        ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["player_chain"] = {"csv_resolver": lambda _p: pc_csv}

        step1_ids = set(json.loads(day1_rows[0]["valid_player_ids"]))
        candidate = (
            ("Erling Haaland", "418560") if 418560 not in step1_ids else ("Harry Kane", "132098")
        )

        def _load_pc_tmp(puzzle_num, **kwargs):
            with patch(
                "fetch_daily._get_csv_row_index",
                side_effect=lambda _p: {
                    "rows_by_day": {1: list(csv.DictReader(open(pc_csv, encoding="utf-8")))}
                },
            ):
                return load_player_chain(puzzle_num, **kwargs)

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_player_chain", side_effect=_load_pc_tmp),
        ):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "player_chain",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": candidate[0],
                    "player_id": candidate[1],
                    "step_number": 2,
                },
                recompile=False,
                ledger_path=ledger_path,
            )

        self.assertTrue(ok, msg)
        with open(pc_csv, encoding="utf-8") as f:
            updated = list(csv.DictReader(f))
        by_step = {int(r["step_number"]): r for r in updated}
        self.assertIn(candidate[0], json.loads(by_step[1]["valid_players"]))
        self.assertIn(candidate[0], json.loads(by_step[2]["valid_players"]))
        if 3 in by_step:
            self.assertNotIn(candidate[0], json.loads(by_step[3]["valid_players"]))

        with open(ledger_path, encoding="utf-8") as f:
            ledger_data = json.load(f)
        slots = {e["target_slot"] for e in ledger_data.get("entries", [])}
        self.assertEqual(slots, {"step:1", "step:2"})

    def test_ledger_aware_audits_allow_approved_overrides_without_relaxing_regular_rows(self):
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_override_to_csv,
            record_approved_override_ledger_entries,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_ledger_aware_audits_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")

        # 1. top_transfers: canonicalize "PSG" -> "Paris Saint-Germain" and allow post-cutoff 2026 date
        tt_csv = os.path.join(tmpdir, "daily_transfer_games.csv")
        with open("daily_transfer_games.csv", encoding="utf-8") as src:
            reader = csv.DictReader(src)
            tt_fields = list(reader.fieldnames or [])
            tt_day1 = [r for r in reader if r.get("game_day") == "1"]
        with open(tt_csv, "w", encoding="utf-8", newline="") as dst:
            w = csv.DictWriter(dst, fieldnames=tt_fields)
            w.writeheader()
            w.writerows(tt_day1)

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["top_transfers"] = {"csv_resolver": lambda _p: tt_csv}

        def _load_tt_tmp(puzzle_num, **kwargs):
            from fetch_daily import load_top_transfers

            with patch(
                "fetch_daily._get_csv_row_index",
                side_effect=lambda _p: {
                    "rows_by_day": {1: list(csv.DictReader(open(tt_csv, encoding="utf-8")))}
                },
            ):
                return load_top_transfers(puzzle_num, **kwargs)

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_top_transfers", side_effect=_load_tt_tmp),
            patch.object(PuzzleVerifier, "audit_cross_csv_transfer_club_names", return_value=0),
        ):
            ok_tt, msg_tt = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Kylian Mbappé",
                    "player_id": "342229",
                    "fee_amount": 300000000,
                    "from_club": "PSG",
                    "year": "2026-08-15",
                },
                recompile=False,
                ledger_path=ledger_path,
            )
        self.assertTrue(ok_tt, msg_tt)
        with open(tt_csv, encoding="utf-8") as f:
            tt_updated = list(csv.DictReader(f))
        self.assertEqual(tt_updated[0]["from_club_name"], "Paris Saint-Germain")

        # Without ledger entry, the same 2026 post-cutoff transfer must FAIL audit_top_transfers
        empty_ledger = os.path.join(tmpdir, "empty_ledger.json")
        v_no_ledger = PuzzleVerifier(
            fix_mode=False, dry_run=True, check_pool_parity=False, override_ledger_path=empty_ledger
        )
        v_no_ledger._transfer_cutoff_date = "2026-02-28"
        with (
            patch("scripts.verify_daily_puzzles.load_top_transfers", side_effect=_load_tt_tmp),
            patch.object(PuzzleVerifier, "audit_cross_csv_transfer_club_names", return_value=0),
        ):
            v_no_ledger.audit_top_transfers(1)
        self.assertTrue(
            any("exceeds dataset cutoff" in i["message"] for i in v_no_ledger.issues),
            f"Expected cutoff error without ledger, got {v_no_ledger.issues}",
        )

        # 2. passport_fc: dual-nationality approved override passes with ledger, fails without ledger
        dual_nat_game_data = {
            "club": "Barcelona",
            "steps": [
                {
                    "step_number": 1,
                    "nationality": "Brazil",
                    "valid_players": ["Lionel Messi"],
                    "valid_player_ids": [28003],
                }
            ],
        }
        pf_ledger = os.path.join(tmpdir, "pf_ledger.json")
        record_approved_override_ledger_entries(
            [
                {
                    "gameId": "passport_fc",
                    "puzzleNum": 999,
                    "puzzleId": "999",
                    "target_slot": "step:1",
                    "player_name": "Lionel Messi",
                    "normalized_player_name": "lionel messi",
                    "player_id": "28003",
                }
            ],
            ledger_path=pf_ledger,
        )
        v_pf_ok = PuzzleVerifier(
            fix_mode=False, dry_run=True, check_pool_parity=False, override_ledger_path=pf_ledger
        )
        with patch(
            "scripts.verify_daily_puzzles.load_passport_fc", return_value=(dual_nat_game_data, {})
        ):
            v_pf_ok.audit_passport_fc(999)
        self.assertEqual([i for i in v_pf_ok.issues if i["severity"] == "ERROR"], [])

        v_pf_fail = PuzzleVerifier(
            fix_mode=False, dry_run=True, check_pool_parity=False, override_ledger_path=empty_ledger
        )
        with patch(
            "scripts.verify_daily_puzzles.load_passport_fc", return_value=(dual_nat_game_data, {})
        ):
            v_pf_fail.audit_passport_fc(999)
        self.assertTrue(
            any("nationality" in i["message"].lower() for i in v_pf_fail.issues),
            f"Expected nationality error without ledger, got {v_pf_fail.issues}",
        )

        # 3. player_chain: dual-nationality approved override on national-team step passes with ledger, fails without
        pc_game_data = {
            "target_player": "Neymar",
            "target_player_id": 68290,
            "target_nationality": "Brazil",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Brazil",
                    "active_clubs": ["Brazil"],
                    "valid_players": ["Neymar", "Lionel Messi"],
                    "valid_player_ids": [68290, 28003],
                }
            ],
        }
        pc_ledger = os.path.join(tmpdir, "pc_ledger.json")
        record_approved_override_ledger_entries(
            [
                {
                    "gameId": "player_chain",
                    "puzzleNum": 998,
                    "puzzleId": "998",
                    "target_slot": "step:1",
                    "player_name": "Lionel Messi",
                    "normalized_player_name": "lionel messi",
                    "player_id": "28003",
                }
            ],
            ledger_path=pc_ledger,
        )
        v_pc_ok = PuzzleVerifier(
            fix_mode=False, dry_run=True, check_pool_parity=False, override_ledger_path=pc_ledger
        )
        with patch(
            "scripts.verify_daily_puzzles.load_player_chain", return_value=(pc_game_data, {})
        ):
            v_pc_ok.audit_player_chain(998)
        self.assertEqual([i for i in v_pc_ok.issues if i["severity"] == "ERROR"], [])

        v_pc_fail = PuzzleVerifier(
            fix_mode=False, dry_run=True, check_pool_parity=False, override_ledger_path=empty_ledger
        )
        with patch(
            "scripts.verify_daily_puzzles.load_player_chain", return_value=(pc_game_data, {})
        ):
            v_pc_fail.audit_player_chain(998)
        self.assertTrue(
            any("wrong-country" in i["message"] for i in v_pc_fail.issues),
            f"Expected wrong-country error without ledger, got {v_pc_fail.issues}",
        )

    def test_execute_tier2_tasks_logs_warning_and_never_confirms_factual_on_error_or_skipped(self):
        import io
        from contextlib import redirect_stdout
        from scripts.verify_daily_puzzles import execute_tier2_tasks

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        game_meta = {
            "top_transfers": (1, "Q1", "Summary 1", {"type": "top_transfers"}),
            "linem_up": (2, "Q2", "Summary 2", {"type": "linem_up"}),
            "player_chain": (
                3,
                "Q3",
                "Summary 3",
                {
                    "type": "player_chain",
                    "steps": [
                        {
                            "step_number": 2,
                            "active_clubs": ["Arsenal", "Barcelona"],
                            "valid_players": ["Henry"],
                        }
                    ],
                },
            ),
            "passport_fc": (
                4,
                "Q4",
                "Summary 4",
                {
                    "type": "passport_fc",
                    "club": "Arsenal",
                    "steps": [
                        {
                            "step_number": 1,
                            "nationality": "France",
                            "valid_players": ["Henry"],
                        }
                    ],
                },
            ),
            "anyone_but": (
                5,
                "Q5",
                "Summary 5",
                {
                    "type": "anyone_but",
                    "excluded_player": "Bernardo Silva",
                    "tables": [
                        {"table_number": 1, "label": "Played for Benfica", "answers": ["Ederson"]}
                    ],
                },
            ),
            "this_and_that": (
                6,
                "Q6",
                "Summary 6",
                {
                    "type": "this_and_that",
                    "statement_a": "Played for Barcelona",
                    "statement_b": "Played for PSG",
                    "answers": ["Lionel Messi", "Neymar", "Zlatan Ibrahimović", "Dani Alves"],
                },
            ),
        }

        def fake_fact_check(gid, *_args, **_kwargs):
            if gid == "top_transfers":
                return {"status": "error", "reason": "HTTP 429 Too Many Requests"}
            return {"status": "skipped", "reason": "GEMINI_API_KEY is not configured"}

        def fake_pool_check(game_mode, *_args, **_kwargs):
            if game_mode in ("player_chain", "anyone_but"):
                return {"status": "error", "reason": f"HTTP 429 on {game_mode}"}
            return {"status": "skipped", "reason": f"Skipped {game_mode}"}

        buf = io.StringIO()
        with (
            patch(
                "scripts.verify_daily_puzzles.cross_examine_fact_with_ai",
                side_effect=fake_fact_check,
            ),
            patch(
                "scripts.verify_daily_puzzles.cross_examine_pool_with_ai",
                side_effect=fake_pool_check,
            ),
            redirect_stdout(buf),
        ):
            execute_tier2_tasks(verifier, game_meta, max_workers=1, dry_run=True, fix_mode=False)

        output = buf.getvalue()
        self.assertNotIn("Confirmed factual", output)
        self.assertNotIn("Verified by AI:", output)
        warnings = [i for i in verifier.issues if i["severity"] == "WARNING"]
        self.assertEqual(len(warnings), 6)
        warn_games = {w["game_id"] for w in warnings}
        self.assertEqual(
            warn_games,
            {
                "top_transfers",
                "linem_up",
                "player_chain",
                "passport_fc",
                "anyone_but",
                "this_and_that",
            },
        )
        self.assertEqual(len(verifier.ai_checks), 6)

    def test_main_reports_ai_error_and_skipped_counts_in_summary_and_json_report(self):
        import io
        from contextlib import redirect_stdout
        import scripts.verify_daily_puzzles as vdp

        tmpdir = tempfile.mkdtemp(prefix="test_main_ai_counts_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        orig_cwd = os.getcwd()

        def fake_execute_tier2(verifier, _game_meta, **_kwargs):
            verifier.ai_checks.append(
                {
                    "game_id": "top_transfers",
                    "puzzle_num": 1,
                    "result": {"status": "error", "reason": "429"},
                }
            )
            verifier.ai_checks.append(
                {
                    "game_id": "linem_up",
                    "puzzle_num": 1,
                    "result": {"status": "skipped", "reason": "no key"},
                }
            )
            verifier.ai_checks.append(
                {
                    "game_id": "top_scorers",
                    "puzzle_num": 1,
                    "result": {"status": "ok", "notes": "ok"},
                }
            )
            verifier.log_issue("top_transfers", 1, "WARNING", "AI verification error: 429")
            verifier.log_issue("linem_up", 1, "WARNING", "AI verification skipped: no key")
            return []

        buf = io.StringIO()
        try:
            os.chdir(tmpdir)
            with (
                patch.object(
                    sys,
                    "argv",
                    [
                        "verify_daily_puzzles.py",
                        "--game",
                        "top_transfers",
                        "--puzzle",
                        "1",
                        "--ai-guard",
                    ],
                ),
                patch.object(
                    vdp,
                    "GAMES_JSON",
                    os.path.join(orig_cwd, "games.json"),
                ),
                patch.object(vdp, "verify_nationality_taxonomy", return_value=[]),
                patch.object(PuzzleVerifier, "audit_supporting_datasets", return_value=0),
                patch.object(
                    PuzzleVerifier,
                    "run_deterministic_audit",
                    return_value=("Q", "Summary", {"type": "top_transfers"}),
                ),
                patch.object(vdp, "get_gemini_api_key", return_value="FAKE_KEY"),
                patch.object(vdp, "execute_tier2_tasks", side_effect=fake_execute_tier2),
                redirect_stdout(buf),
            ):
                vdp.main()
        finally:
            os.chdir(orig_cwd)

        stdout_text = buf.getvalue()
        self.assertIn("AI Fact-Checks Run:  3 (1 errors, 1 skipped)", stdout_text)
        report_files = [
            f for f in os.listdir(os.path.join(tmpdir, "reports")) if f.endswith(".json")
        ]
        self.assertEqual(len(report_files), 1)
        with open(os.path.join(tmpdir, "reports", report_files[0]), encoding="utf-8") as rf:
            report_json = json.load(rf)
        self.assertEqual(report_json.get("aiErrorCount"), 1)
        self.assertEqual(report_json.get("aiSkippedCount"), 1)

    def test_apply_approved_review_this_and_that_cap9_details_sync_and_range_validation(self):
        tmpdir = tempfile.mkdtemp(prefix="test_tat_review_cap9_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        tmp_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")

        base_players = [
            ("Lionel Messi", 28003, "Argentina", "Attack", 180000000),
            ("Neymar", 68290, "Brazil", "Midfield", 180000000),
            ("Zlatan Ibrahimović", 3455, "Sweden", "Attack", 80000000),
            ("Dani Alves", 15951, "Brazil", "Defender", 80000000),
            ("Ousmane Dembélé", 288230, "France", "Attack", 120000000),
            ("Maxwell", 4317, "Brazil", "Defender", 80000000),
            ("Thiago Motta", 7602, "Italy", "Midfield", 80000000),
            ("Ludovic Giuly", 5299, "France", "Attack", 80000000),
        ]

        fieldnames = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "valid_player_ids",
            "answer_details",
        ]

        def _make_row(day, plist, category="club_club"):
            return {
                "game_day": str(day),
                "category": category,
                "statement_a": "Played for Barcelona",
                "statement_b": "Played for Paris Saint-Germain",
                "statement_a_es": "Jugó en el Barcelona",
                "statement_b_es": "Jugó en el PSG",
                "total_answers": str(len(plist)),
                "answer_names": json.dumps([p[0] for p in plist]),
                "valid_player_ids": json.dumps([p[1] for p in plist]),
                "answer_details": json.dumps(
                    [
                        {
                            "name": p[0],
                            "nationality": p[2],
                            "position": p[3],
                            "market_value": p[4],
                            "detail_a": "Played for Barcelona",
                            "detail_b": "Played for Paris Saint-Germain",
                            "detail_a_es": "Jugó en el Barcelona",
                            "detail_b_es": "Jugó en el PSG",
                            "player_id": p[1],
                        }
                        for p in plist
                    ]
                ),
            }

        with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(
                _make_row(1, base_players, category="club_league")
            )  # 8 answers -> can add 9th, 10th rejected (club_league cap=9)
            writer.writerow(
                _make_row(2, base_players[:2], category="club_club")
            )  # 2 answers -> adding 3rd fails [4, 11]

        def fake_load_tat(pnum):
            with open(tmp_csv, encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    if int(r["game_day"]) == pnum:
                        names = json.loads(r["answer_names"])
                        pids = json.loads(r["valid_player_ids"])
                        details = json.loads(r["answer_details"])
                        return {
                            "category": r["category"],
                            "statement_a": r["statement_a"],
                            "statement_b": r["statement_b"],
                            "total_answers": len(names),
                            "answer_names": names,
                            "valid_player_ids": pids,
                            "answer_details": details,
                        }, {}
            return None, None

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["this_and_that"] = dict(GAME_CSV_SCHEMAS["this_and_that"])
        patched_schemas["this_and_that"]["csv_resolver"] = lambda _pnum: tmp_csv

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_this_and_that", side_effect=fake_load_tat),
        ):
            # 8 -> 9 succeeds and syncs valid_player_ids + answer_details
            ok9, msg9 = apply_approved_review_to_csv(
                {
                    "gameId": "this_and_that",
                    "puzzleNum": 1,
                    "field": "answer_names",
                    "current": "",
                    "correct": "Ronaldinho",
                },
                recompile=False,
            )
            self.assertTrue(ok9, msg9)

            with open(tmp_csv, encoding="utf-8") as f:
                rows_after_9 = list(csv.DictReader(f))
            names9 = json.loads(rows_after_9[0]["answer_names"])
            pids9 = json.loads(rows_after_9[0]["valid_player_ids"])
            details9 = json.loads(rows_after_9[0]["answer_details"])
            self.assertEqual(rows_after_9[0]["total_answers"], "9")
            self.assertEqual(len(names9), 9)
            self.assertEqual(len(pids9), 9)
            self.assertEqual(len(details9), 9)
            self.assertEqual(names9[-1], "Ronaldinho")
            self.assertEqual(pids9[-1], 3373)
            self.assertEqual(details9[-1]["player_id"], 3373)

            # 9 -> 10 is rejected (capped at 9)
            ok10, msg10 = apply_approved_review_to_csv(
                {
                    "gameId": "this_and_that",
                    "puzzleNum": 1,
                    "field": "answer_names",
                    "current": "",
                    "correct": "Rafinha",
                },
                recompile=False,
            )
            self.assertFalse(ok10)
            self.assertIn("maximum size (9)", msg10)

            with open(tmp_csv, encoding="utf-8") as f:
                rows_after_10 = list(csv.DictReader(f))
            self.assertEqual(len(json.loads(rows_after_10[0]["answer_names"])), 9)
            self.assertEqual(len(json.loads(rows_after_10[0]["answer_details"])), 9)

            # 2 -> 3 is rejected by deterministic [4, 9] re-validation and rolled back
            ok_low, msg_low = apply_approved_review_to_csv(
                {
                    "gameId": "this_and_that",
                    "puzzleNum": 2,
                    "field": "answer_names",
                    "current": "",
                    "correct": "Ronaldinho",
                },
                recompile=False,
            )
            self.assertFalse(ok_low)
            from build_this_and_that_datasets import max_answers_for_category

            expected_club_club_max = max_answers_for_category("club_club")
            self.assertIn(f"outside allowed [4, {expected_club_club_max}] range", msg_low)
            with open(tmp_csv, encoding="utf-8") as f:
                rows_after_low = list(csv.DictReader(f))
            self.assertEqual(len(json.loads(rows_after_low[1]["answer_names"])), 2)

            # more_or_less is registered in GAME_CSV_SCHEMAS as JSON-backed and rejects unmatched values
            self.assertIn("more_or_less", GAME_CSV_SCHEMAS)
            self.assertEqual(
                GAME_CSV_SCHEMAS["more_or_less"]["csv_resolver"](1),
                "data/player_career_stats_summary.json",
            )
            ok_mol, msg_mol = apply_approved_review_to_csv(
                {
                    "gameId": "more_or_less",
                    "puzzleNum": 1,
                    "field": "overall.total_goals",
                    "current": "999999",
                    "correct": "101",
                },
                recompile=False,
            )
            self.assertFalse(ok_mol)
            self.assertIn("data/player_career_stats_summary.json", msg_mol)

    def test_prompt_parity_schema_fields_linem_up_summary_and_transfer_rules(self):
        from scripts.verify_daily_puzzles import (
            _LINEM_UP_PROMPT_SPEC,
            _TRANSFER_MODE_PROMPT_SPEC,
            build_fact_check_prompts,
        )

        # 1. build_fact_check_prompts injects sorted GAME_CSV_SCHEMAS[gid]["fields"]
        for gid in ("top_transfers", "linem_up", "more_or_less", "top_scorers"):
            sys_prompt, _usr_prompt = build_fact_check_prompts(gid, 1, "Q", "Summary")
            expected_fields = ", ".join(sorted(GAME_CSV_SCHEMAS[gid]["fields"]))
            self.assertIn(expected_fields, sys_prompt)

        # 2. _TRANSFER_MODE_PROMPT_SPEC covers PR #527 paid-transfer scope, loan/free exclusions, and cutoff
        transfer_text = (
            _TRANSFER_MODE_PROMPT_SPEC["rules"]
            + " "
            + _TRANSFER_MODE_PROMPT_SPEC["user_instruction"]
        ).lower()
        self.assertIn("paid permanent", transfer_text)
        self.assertIn("loan", transfer_text)
        self.assertIn("free transfer", transfer_text)
        self.assertIn("freshness_config.json", transfer_text)

        # 3. _LINEM_UP_PROMPT_SPEC covers both club and national-team fixtures
        linem_text = (
            _LINEM_UP_PROMPT_SPEC["rules"] + " " + _LINEM_UP_PROMPT_SPEC["user_instruction"]
        ).lower()
        self.assertIn("national-team", linem_text)
        self.assertIn("club", linem_text)

        # 4. audit_linem_up includes stadium and both full starting XIs in summary_str
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        fake_linem = {
            "clash_name": "Argentina vs France",
            "competition_name": "FIFA World Cup",
            "date": "2022-12-18",
            "stadium": "Lusail Iconic Stadium",
            "home_club_name": "Argentina",
            "away_club_name": "France",
            "home_lineup": [{"player_name": f"Home Player {i}"} for i in range(1, 12)],
            "away_lineup": [{"player_name": f"Away Player {i}"} for i in range(1, 12)],
            "home_hidden_players": ["Home Player 1", "Home Player 2", "Home Player 3"],
            "away_hidden_players": ["Away Player 1", "Away Player 2", "Away Player 3"],
        }
        with patch("scripts.verify_daily_puzzles.load_linem_up", return_value=(fake_linem, {})):
            _q, summary_str, _meta = verifier.audit_linem_up(1)
        self.assertIn("Stadium: Lusail Iconic Stadium", summary_str)
        self.assertIn("Home (Argentina) Starting XI:", summary_str)
        self.assertIn("Away (France) Starting XI:", summary_str)
        self.assertIn("Home Player 11", summary_str)
        self.assertIn("Away Player 11", summary_str)

    def test_audit_guards_reject_unnormalized_clubs_and_resolvable_mystery_badges(self):
        # 1. audit_top_scorers flags Cyrillic board title and Fußballclub scorer club_name
        verifier_ts = PuzzleVerifier(fix_mode=False, dry_run=True)
        fake_scorers = {
            "name": 'Футбольный клуб "Локомотив" Москва (2012–2026)',
            "scorers": [
                {
                    "player_id": 418560,
                    "player_name": "Erling Haaland",
                    "club_name": "Fußballclub Red Bull Salzburg",
                    "goals": 10,
                    "appearances": 12,
                    "nationality": "Norway",
                }
            ]
            + [
                {
                    "player_id": 1000 + i,
                    "player_name": f"Player {i}",
                    "club_name": "Lokomotiv Moscow",
                    "goals": 5,
                    "appearances": 20,
                    "nationality": "Russia",
                }
                for i in range(9)
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(fake_scorers, {})
        ):
            verifier_ts.audit_top_scorers(344)
        ts_errors = [i["message"] for i in verifier_ts.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("non-Latin script" in msg for msg in ts_errors),
            f"Expected non-Latin error in audit_top_scorers, got: {ts_errors}",
        )
        self.assertTrue(
            any("Fußballclub" in msg for msg in ts_errors),
            f"Expected Fußballclub error in audit_top_scorers, got: {ts_errors}",
        )

        # 2. audit_teammates flags Fußballclub Red Bull Salzburg in shared_clubs
        verifier_tm = PuzzleVerifier(fix_mode=False, dry_run=True)
        fake_teammates = {
            "main_player": {
                "player_id": 200512,
                "name": "Sadio Mané",
                "nationality": "Senegal",
                "peak_value_eur": 150_000_000,
            },
            "teammates": [
                {
                    "player_id": 53418 + i,
                    "name": f"Teammate {i}",
                    "nationality": "Slovenia",
                    "peak_value_eur": 50_000_000 - i * 1_000_000,
                    "image_url": "https://img.example.com/p.jpg",
                    "matches_together": 10,
                    "shared_clubs": (
                        ["Fußballclub Red Bull Salzburg"] if i == 0 else ["Liverpool"]
                    ),
                }
                for i in range(10)
            ],
        }
        with patch("fetch_daily.load_teammates", return_value=(fake_teammates, {})):
            verifier_tm.audit_teammates(190)
        tm_errors = [i["message"] for i in verifier_tm.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Fußballclub" in msg for msg in tm_errors),
            f"Expected Fußballclub error in audit_teammates, got: {tm_errors}",
        )

        # 3. audit_linem_up flags mystery_origin.png when a matching badge exists on disk
        verifier_lu = PuzzleVerifier(fix_mode=False, dry_run=True)
        fake_linem = {
            "clash_name": "Bayern Munich vs Bayer 04 Leverkusen",
            "competition_name": "bundesliga",
            "date": "2024-09-28",
            "stadium": "Allianz Arena",
            "home_club_name": "Bayern Munich",
            "home_club_crest": "assets/badges/bayern_munich.png",
            "away_club_name": "Bayer 04 Leverkusen",
            "away_club_crest": "assets/badges/mystery_origin.png",
            "home_lineup": [{"player_name": f"Home Player {i}"} for i in range(1, 12)],
            "away_lineup": [{"player_name": f"Away Player {i}"} for i in range(1, 12)],
            "home_hidden_players": ["Home Player 1", "Home Player 2", "Home Player 3"],
            "away_hidden_players": ["Away Player 1", "Away Player 2", "Away Player 3"],
        }
        with patch("scripts.verify_daily_puzzles.load_linem_up", return_value=(fake_linem, {})):
            verifier_lu.audit_linem_up(50)
        lu_errors = [i["message"] for i in verifier_lu.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("mystery_origin.png" in msg and "bayer_leverkusen.png" in msg for msg in lu_errors),
            f"Expected resolvable mystery_origin.png error in audit_linem_up, got: {lu_errors}",
        )

    def test_tier1_cross_mode_canonical_name_and_full_catalog_homonym_gates(self):
        # 1. audit_supporting_datasets flags canonical name drift and cross-mode goal/appearance inversions
        with tempfile.TemporaryDirectory() as tmpdir:
            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)
            shutil.copy2(
                os.path.join(
                    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "data",
                    "nationality_taxonomy.json",
                ),
                os.path.join(data_dir, "nationality_taxonomy.json"),
            )
            with open(os.path.join(tmpdir, "all_players.json"), "w", encoding="utf-8") as f:
                json.dump(
                    [{"player_id": 435338, "Name": "Gabriel Magalhães", "Nationality": "Brazil"}],
                    f,
                )
            with open(
                os.path.join(data_dir, "player_career_stats_summary.json"), "w", encoding="utf-8"
            ) as f:
                json.dump(
                    {
                        "as_of_date": "2026-06-30",
                        "count": 1,
                        "profiles": {
                            "435338": {
                                "player_id": 435338,
                                "name": "Gabriel",
                                "nationality": "Brazil",
                                "image_url": "https://img.a.transfermarkt.technology/portrait/header/435338-1700000000.jpg?lm=1",
                                "club": {
                                    "goals": 10,
                                    "appearances": 100,
                                    "assists": 5,
                                    "primary_club": "Arsenal",
                                    "clubs": ["Arsenal"],
                                },
                                "international": {"caps": 10, "goals": 1, "world_cup_goals": 0},
                                "overall": {
                                    "total_goals": 11,
                                    "total_appearances": 110,
                                    "total_assists": 5,
                                    "total_ga": 16,
                                },
                            }
                        },
                    },
                    f,
                )
            with open(os.path.join(tmpdir, "daily_scorers_games.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "game_day,selected_target,player_id,player_name,club_name,goals,appearances,nationality\n"
                    "1,Arsenal (2012-2026),435338,Gabriel Magalhães,Arsenal,15,120,Brazil\n"
                )

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.audit_supporting_datasets(root_dir=tmpdir)

            errs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    "drifts from canonical all_players.json Name" in m and "435338" in m
                    for m in errs
                ),
                f"Expected canonical name drift error, got: {errs}",
            )
            self.assertTrue(
                any("Cross-mode goal inversion" in m and "435338" in m for m in errs),
                f"Expected cross-mode goal inversion error, got: {errs}",
            )
            self.assertTrue(
                any("Cross-mode appearance inversion" in m and "435338" in m for m in errs),
                f"Expected cross-mode appearance inversion error, got: {errs}",
            )

        # 2. audit_more_or_less flags an unlabeled full-catalog homonym (e.g. Otávio)
        verifier_mol = PuzzleVerifier(fix_mode=False, dry_run=True)
        fake_mol = {
            "game_day": 12,
            "total_rounds": 1,
            "chain": [
                {
                    "player_id": 231289,
                    "name": "Otávio",
                    "nationality": "Portugal",
                    "position": "Midfield",
                    "disambiguation": "",
                    "image_url": "https://img.a.transfermarkt.technology/portrait/header/231289-1700000000.jpg?lm=1",
                    "stat_key": "club.goals",
                    "stat_value": 50,
                },
                {
                    "player_id": 418560,
                    "name": "Erling Haaland",
                    "nationality": "Norway",
                    "position": "Attack",
                    "disambiguation": "",
                    "image_url": "https://img.a.transfermarkt.technology/portrait/header/418560-1700000000.jpg?lm=1",
                    "stat_key": "club.appearances",
                    "stat_value": 250,
                },
            ],
        }
        with patch("more_or_less_generator.generate_more_or_less_puzzle", return_value=fake_mol):
            verifier_mol.audit_more_or_less(12)
        mol_errs = [i["message"] for i in verifier_mol.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("missing a disambiguation hint" in m and "Otávio" in m for m in mol_errs),
            f"Expected missing disambiguation error for full-catalog homonym Otávio, got: {mol_errs}",
        )

    def test_audit_master_entities_rejects_unverified_ballon_dor_and_coverage_mismatch(self):
        """audit_master_entities rejects false Ballon d'Or entries (e.g. Harry Kane) and coverage window drift."""
        with tempfile.TemporaryDirectory() as tmpdir:
            hr_path = os.path.join(tmpdir, "honours_registry.json")
            synthetic_registry = {
                "schema_version": 1,
                "coverage_window": "1990–2026 (plus historic Ballon d'Or legends 1956–2025)",
                "honours": [
                    {
                        "id": "ballon_dor",
                        "coverage": "1956–2026 Ballon d'Or winners (historic legends through 2026)",
                        "coverage_es": "Ganadores del Balón de Oro 1956–2026 (leyendas históricas hasta 2026)",
                        "players": ["Lionel Messi", "Harry Kane"],
                        "entries": [
                            {
                                "canonical_name": "Lionel Messi",
                                "player_id": 28003,
                                "wikidata_qid": "Q615",
                                "match_method": "p2446_transfermarkt_id",
                            },
                            {
                                "canonical_name": "Harry Kane",
                                "player_id": 132098,
                                "wikidata_qid": "Q969725",
                                "match_method": "p2446_transfermarkt_id",
                            },
                        ],
                    }
                ],
            }
            with open(hr_path, "w", encoding="utf-8") as f:
                json.dump(synthetic_registry, f)

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.all_players = [
                {
                    "player_id": 28003,
                    "Name": "Lionel Messi",
                    "Nationality": "Argentina",
                    "Position": "Attack",
                    "MarketValue": 180000000,
                },
                {
                    "player_id": 132098,
                    "Name": "Harry Kane",
                    "Nationality": "England",
                    "Position": "Attack",
                    "MarketValue": 150000000,
                },
            ]
            verifier.all_clubs = []
            verifier._honours_registry_path = hr_path
            verifier.audit_master_entities()

            errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Harry Kane" in msg and "unverified Ballon d'Or" in msg for msg in errors),
                f"Expected unverified Ballon d'Or error for Harry Kane, got: {errors}",
            )
            self.assertTrue(
                any("coverage window mismatch" in msg for msg in errors),
                f"Expected coverage window mismatch error, got: {errors}",
            )

    def test_audit_master_entities_flags_missing_verified_ballon_dor_winners_on_full_catalog(self):
        """audit_master_entities logs a Tier 1 ERROR when any verified Ballon d'Or QID is missing on a full catalog."""
        from scripts.verify_daily_puzzles import VERIFIED_BALLON_DOR_WINNER_QIDS

        with tempfile.TemporaryDirectory() as tmpdir:
            hr_path = os.path.join(tmpdir, "honours_registry.json")
            with open(
                os.path.join(PROJECT_ROOT, "data", "honours_registry.json"), encoding="utf-8"
            ) as f:
                live_hr = json.load(f)

            # Drop one verified winner (Stanley Matthews, Q216140) from ballon_dor
            omitted_qid = "Q216140"
            for h_obj in live_hr.get("honours", []):
                if h_obj.get("id") == "ballon_dor":
                    h_obj["entries"] = [
                        e for e in h_obj.get("entries", []) if e.get("wikidata_qid") != omitted_qid
                    ]
                    h_obj["players"] = [
                        p for p in h_obj.get("players", []) if p != "Stanley Matthews"
                    ]
            with open(hr_path, "w", encoding="utf-8") as f:
                json.dump(live_hr, f)

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            # Populate >= 1000 players so the full-catalog completeness gate triggers
            verifier.all_players = [
                {
                    "player_id": 1000000 + i,
                    "Name": f"Synthetic Player {i}",
                    "Nationality": "England",
                    "Position": "Midfield",
                    "MarketValue": 1000000,
                }
                for i in range(1000)
            ]
            verifier.all_clubs = []
            verifier._honours_registry_path = hr_path
            verifier._career_db_entities_cache = ({}, {}, {})
            verifier.audit_master_entities()

            errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    f"missing 1 of {len(VERIFIED_BALLON_DOR_WINNER_QIDS)}" in msg
                    and omitted_qid in msg
                    for msg in errors
                ),
                f"Expected missing Ballon d'Or winner completeness error for {omitted_qid}, got: {errors}",
            )

    def test_audit_master_entities_flags_missing_verified_world_cup_winners_on_full_catalog(self):
        """audit_master_entities logs a Tier 1 ERROR when any verified 1990-2026 World Cup winner QID is missing on a full catalog."""
        from scripts.verify_daily_puzzles import VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS

        self.assertEqual(len(VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS), 231)

        with tempfile.TemporaryDirectory() as tmpdir:
            hr_path = os.path.join(tmpdir, "honours_registry.json")
            with open(
                os.path.join(PROJECT_ROOT, "data", "honours_registry.json"), encoding="utf-8"
            ) as f:
                live_hr = json.load(f)

            # Drop one verified 1990 winner (Rudi Völler, Q44464) from world_cup_winner
            omitted_qid = "Q44464"
            for h_obj in live_hr.get("honours", []):
                if h_obj.get("id") == "world_cup_winner":
                    h_obj["entries"] = [
                        e for e in h_obj.get("entries", []) if e.get("wikidata_qid") != omitted_qid
                    ]
                    h_obj["players"] = [p for p in h_obj.get("players", []) if p != "Rudi Völler"]
            with open(hr_path, "w", encoding="utf-8") as f:
                json.dump(live_hr, f)

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            # Populate >= 1000 players so the full-catalog completeness gate triggers
            verifier.all_players = [
                {
                    "player_id": 1000000 + i,
                    "Name": f"Synthetic Player {i}",
                    "Nationality": "England",
                    "Position": "Midfield",
                    "MarketValue": 1000000,
                }
                for i in range(1000)
            ]
            verifier.all_clubs = []
            verifier._honours_registry_path = hr_path
            verifier._career_db_entities_cache = ({}, {}, {})
            verifier.audit_master_entities()

            errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    f"missing 1 of {len(VERIFIED_WORLD_CUP_1990_2026_WINNER_QIDS)}" in msg
                    and omitted_qid in msg
                    for msg in errors
                ),
                f"Expected missing World Cup winner completeness error for {omitted_qid}, got: {errors}",
            )

    def test_audit_master_entities_fails_when_stats_summary_player_has_empty_senior_clubs(self):
        """audit_master_entities fails Tier 1 when a verified senior player in player_career_stats_summary.json has empty senior clubs."""
        with tempfile.TemporaryDirectory() as tmpdir:
            hr_path = os.path.join(tmpdir, "honours_registry.json")
            stats_path = os.path.join(tmpdir, "player_career_stats_summary.json")
            with open(hr_path, "w", encoding="utf-8") as f:
                json.dump({"schema_version": 1, "honours": []}, f)
            with open(stats_path, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "profiles": {
                            "5962": {
                                "player_id": 5962,
                                "name": "Antonio Cassano",
                                "club": {"clubs": ["Real Madrid", "AC Milan", "UC Sampdoria"]},
                            }
                        }
                    },
                    f,
                )

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.all_players = [
                {
                    "player_id": 5962,
                    "Name": "Antonio Cassano",
                    "Nationality": "Italy",
                    "Position": "Attack",
                    "MarketValue": 25000000,
                }
            ]
            verifier.all_clubs = []
            verifier._honours_registry_path = hr_path
            verifier._stats_summary_path = stats_path

            with patch.object(verifier, "_get_entity_senior_clubs_map", return_value={}):
                verifier.audit_master_entities()
            errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Antonio Cassano" in msg and "empty senior club set" in msg for msg in errors),
                f"Expected empty senior club set error for Antonio Cassano, got: {errors}",
            )

            # Passes once the shared loader provides senior clubs for the player
            verifier_ok = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier_ok.all_players = verifier.all_players
            verifier_ok.all_clubs = []
            verifier_ok._honours_registry_path = hr_path
            verifier_ok._stats_summary_path = stats_path
            with patch.object(
                verifier_ok,
                "_get_entity_senior_clubs_map",
                return_value={"5962": frozenset({"Real Madrid", "AC Milan", "Sampdoria"})},
            ):
                verifier_ok.audit_master_entities()
            ok_errors = [
                i["message"]
                for i in verifier_ok.issues
                if i["severity"] == "ERROR" and "empty senior club set" in i["message"]
            ]
            self.assertEqual(ok_errors, [])

    def test_audit_supporting_datasets_catches_historical_careers_nationality_contradiction(self):
        """audit_supporting_datasets fails when historical_careers.json and all_players.json disagree on nationality."""
        with tempfile.TemporaryDirectory() as tmpdir:
            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)
            os.symlink(
                os.path.join(PROJECT_ROOT, "data", "nationality_taxonomy.json"),
                os.path.join(tmpdir, "data", "nationality_taxonomy.json"),
            )
            hc_path = os.path.join(tmpdir, "historical_careers.json")
            with open(hc_path, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "Neven Subotic": {
                            "nationality": "Serbia",
                            "position": "Defender",
                            "clubs": ["Borussia Dortmund"],
                            "player_id": 40995,
                        }
                    },
                    f,
                )

            # 1. Contradiction: all_players.json says Germany while historical_careers.json says Serbia
            verifier_bad = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier_bad.all_players = [
                {
                    "player_id": 40995,
                    "Name": "Neven Subotic",
                    "Nationality": "Germany",
                    "Position": "Defender",
                    "MarketValue": 80000000,
                }
            ]
            verifier_bad.player_set = {"neven subotic"}
            verifier_bad.audit_supporting_datasets(root_dir=tmpdir)
            bad_errors = [
                i["message"]
                for i in verifier_bad.issues
                if i["severity"] == "ERROR" and i["game_id"] == "historical_careers"
            ]
            self.assertTrue(
                any(
                    "40995" in msg
                    and "Nationality contradiction" in msg
                    and "'Serbia'" in msg
                    and "'Germany'" in msg
                    for msg in bad_errors
                ),
                f"Expected nationality contradiction error for Neven Subotic (40995), got: {bad_errors}",
            )

            # 2. Parity: both files agree on Serbia -> 0 historical_careers errors
            verifier_ok = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier_ok.all_players = [
                {
                    "player_id": 40995,
                    "Name": "Neven Subotic",
                    "Nationality": "Serbia",
                    "Position": "Defender",
                    "MarketValue": 80000000,
                }
            ]
            verifier_ok.player_set = {"neven subotic"}
            verifier_ok.audit_supporting_datasets(root_dir=tmpdir)
            ok_errors = [
                i["message"]
                for i in verifier_ok.issues
                if i["severity"] == "ERROR" and i["game_id"] == "historical_careers"
            ]
            self.assertEqual(ok_errors, [])

    def test_apply_approved_review_roundtrip_all_five_modes(self):
        """
        Round-trip writeback + deterministic re-validation for all five affected modes:
        more_or_less, transfer_destination (accepted_clubs), club_connect (accepted_clubs),
        teammates, and linem_up (home_lineup & away_lineup).
        """
        from more_or_less_generator import generate_more_or_less_puzzle
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_review_to_csv,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_five_modes_writeback_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))

        # --- 1. more_or_less JSON dot-path writeback + atomic rollback on ERROR ---
        src_mol = os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json")
        tmp_mol = os.path.join(tmpdir, "player_career_stats_summary.json")
        shutil.copy2(src_mol, tmp_mol)

        puzzle1 = generate_more_or_less_puzzle(1, stats_path=tmp_mol)
        node0 = puzzle1["chain"][0]
        pid0 = str(node0["player_id"])
        with open(tmp_mol, encoding="utf-8") as f:
            mol_data = json.load(f)
        orig_club_apps = mol_data["profiles"][pid0]["club"]["appearances"]
        new_club_apps = orig_club_apps + 1

        with patch.dict(
            GAME_CSV_SCHEMAS["more_or_less"],
            {"csv_resolver": lambda _p: tmp_mol},
        ):
            ok_mol, msg_mol = apply_approved_review_to_csv(
                {
                    "gameId": "more_or_less",
                    "puzzleNum": 1,
                    "field": "club.appearances",
                    "current": f"{node0['name']}: {orig_club_apps}",
                    "correct": str(new_club_apps),
                },
                recompile=False,
            )
            self.assertTrue(ok_mol, msg_mol)
            with open(tmp_mol, encoding="utf-8") as f:
                updated_mol = json.load(f)
            self.assertEqual(updated_mol["profiles"][pid0]["club"]["appearances"], new_club_apps)

            # Invalid edit (nationality -> 'Unknown') must fail audit_more_or_less and roll back
            with open(tmp_mol, "rb") as f:
                before_bad_bytes = f.read()
            ok_bad, msg_bad = apply_approved_review_to_csv(
                {
                    "gameId": "more_or_less",
                    "puzzleNum": 1,
                    "playerId": pid0,
                    "field": "nationality",
                    "current": updated_mol["profiles"][pid0]["nationality"],
                    "correct": "Unknown",
                },
                recompile=False,
            )
            self.assertFalse(ok_bad)
            self.assertIn("rolled back", msg_bad)
            with open(tmp_mol, "rb") as f:
                self.assertEqual(f.read(), before_bad_bytes)

        # --- 2. transfer_destination (accepted_clubs lazy column + club validation) ---
        tmp_td = os.path.join(tmpdir, "daily_destination_games.csv")
        with open(
            os.path.join(PROJECT_ROOT, "daily_destination_games.csv"), encoding="utf-8"
        ) as src_f:
            reader = csv.DictReader(src_f)
            td_fields = [c for c in (reader.fieldnames or []) if c != "accepted_clubs"]
            td_day1 = [
                {k: r[k] for k in td_fields} for r in reader if str(r.get("game_day")) == "1"
            ]
        with open(tmp_td, "w", encoding="utf-8", newline="") as out_f:
            w = csv.DictWriter(out_f, fieldnames=td_fields)
            w.writeheader()
            w.writerows(td_day1)

        with (
            patch.dict(
                GAME_CSV_SCHEMAS["transfer_destination"],
                {"csv_resolver": lambda _p: tmp_td},
            ),
            patch.object(PuzzleVerifier, "run_deterministic_audit", return_value=(None, "", {})),
        ):
            # Unknown club rejected
            ok_bad_club, msg_bad_club = apply_approved_review_to_csv(
                {
                    "gameId": "transfer_destination",
                    "puzzleNum": 1,
                    "field": "accepted_clubs (Step 1)",
                    "current": "",
                    "correct": "Nonexistent Fake FC 9999",
                },
                recompile=False,
            )
            self.assertFalse(ok_bad_club)
            self.assertIn("all_clubs.json", msg_bad_club)

            # Valid club accepted and column lazily added
            ok_td, msg_td = apply_approved_review_to_csv(
                {
                    "gameId": "transfer_destination",
                    "puzzleNum": 1,
                    "field": "accepted_clubs (Step 1)",
                    "current": "",
                    "correct": "Real Madrid",
                },
                recompile=False,
            )
            self.assertTrue(ok_td, msg_td)

        with open(tmp_td, encoding="utf-8") as f:
            td_reader = csv.DictReader(f)
            self.assertIn("accepted_clubs", td_reader.fieldnames)
            td_rows_after = list(td_reader)
        # Step 1 targets the last chronological row
        self.assertEqual(json.loads(td_rows_after[-1]["accepted_clubs"]), ["Real Madrid"])

        # --- 3. club_connect (accepted_clubs lazy column + club validation) ---
        tmp_cc = os.path.join(tmpdir, "daily_transfer_games.csv")
        with open(
            os.path.join(PROJECT_ROOT, "daily_transfer_games.csv"), encoding="utf-8"
        ) as src_f:
            reader = csv.DictReader(src_f)
            cc_fields = [c for c in (reader.fieldnames or []) if c != "accepted_clubs"]
            cc_day1 = [
                {k: r[k] for k in cc_fields} for r in reader if str(r.get("game_day")) == "1"
            ]
        with open(tmp_cc, "w", encoding="utf-8", newline="") as out_f:
            w = csv.DictWriter(out_f, fieldnames=cc_fields)
            w.writeheader()
            w.writerows(cc_day1)

        with (
            patch.dict(
                GAME_CSV_SCHEMAS["club_connect"],
                {"csv_resolver": lambda _p: tmp_cc},
            ),
            patch.object(PuzzleVerifier, "run_deterministic_audit", return_value=(None, "", {})),
        ):
            ok_cc, msg_cc = apply_approved_review_to_csv(
                {
                    "gameId": "club_connect",
                    "puzzleNum": 1,
                    "field": "accepted_clubs",
                    "current": "",
                    "correct": json.dumps(["Real Madrid", "FC Barcelona"]),
                },
                recompile=False,
            )
            self.assertTrue(ok_cc, msg_cc)

        with open(tmp_cc, encoding="utf-8") as f:
            cc_reader = csv.DictReader(f)
            self.assertIn("accepted_clubs", cc_reader.fieldnames)
            cc_rows_after = list(cc_reader)
        self.assertTrue(len(cc_rows_after) >= 1)
        self.assertEqual(
            json.loads(cc_rows_after[0]["accepted_clubs"]), ["Real Madrid", "Barcelona"]
        )

        # --- 4. teammates structured JSON-object array patching + real audit_teammates ---
        tmp_tm = os.path.join(tmpdir, "daily_teammates_games.csv")
        with open(
            os.path.join(PROJECT_ROOT, "daily_teammates_games.csv"), encoding="utf-8"
        ) as src_f:
            reader = csv.DictReader(src_f)
            tm_fields = list(reader.fieldnames or [])
            tm_day1 = [r for r in reader if str(r.get("game_day")) == "1"]
        with open(tmp_tm, "w", encoding="utf-8", newline="") as out_f:
            w = csv.DictWriter(out_f, fieldnames=tm_fields)
            w.writeheader()
            w.writerows(tm_day1)

        orig_teammates = json.loads(tm_day1[0]["teammates"])
        first_tm = orig_teammates[0]
        patched_matches = int(first_tm.get("matches_together") or 1) + 1

        import fetch_daily

        real_get_csv_idx = fetch_daily._get_csv_row_index

        def _redirect_tm_csv_idx(path, *args, **kwargs):
            if path == "daily_teammates_games.csv":
                return real_get_csv_idx(tmp_tm, *args, **kwargs)
            return real_get_csv_idx(path, *args, **kwargs)

        with (
            patch.dict(
                GAME_CSV_SCHEMAS["teammates"],
                {"csv_resolver": lambda _p: tmp_tm},
            ),
            patch("fetch_daily._get_csv_row_index", side_effect=_redirect_tm_csv_idx),
        ):
            ok_tm, msg_tm = apply_approved_review_to_csv(
                {
                    "gameId": "teammates",
                    "puzzleNum": 1,
                    "field": "teammates",
                    "current": first_tm["name"],
                    "correct": json.dumps({"matches_together": patched_matches}),
                },
                recompile=False,
            )
            self.assertTrue(ok_tm, msg_tm)

        with open(tmp_tm, encoding="utf-8") as f:
            tm_after = json.loads(list(csv.DictReader(f))[0]["teammates"])
        self.assertEqual(tm_after[0]["matches_together"], patched_matches)
        self.assertEqual(tm_after[0]["name"], first_tm["name"])

        # --- 5. linem_up home_lineup & away_lineup structured patching + real audit_linem_up ---
        self.assertIn("home_lineup", GAME_CSV_SCHEMAS["linem_up"]["fields"])
        self.assertIn("away_lineup", GAME_CSV_SCHEMAS["linem_up"]["fields"])

        tmp_lu = os.path.join(tmpdir, "daily_linem_up_games.csv")
        with open(
            os.path.join(PROJECT_ROOT, "daily_linem_up_games.csv"), encoding="utf-8"
        ) as src_f:
            reader = csv.DictReader(src_f)
            lu_fields = list(reader.fieldnames or [])
            lu_day1 = [r for r in reader if str(r.get("game_day")) == "1"]
        with open(tmp_lu, "w", encoding="utf-8", newline="") as out_f:
            w = csv.DictWriter(out_f, fieldnames=lu_fields)
            w.writeheader()
            w.writerows(lu_day1)

        home_lu = json.loads(lu_day1[0]["home_lineup"])
        away_lu = json.loads(lu_day1[0]["away_lineup"])
        home_p0 = home_lu[0]
        away_p0 = away_lu[0]

        def _redirect_lu_csv_idx(path, *args, **kwargs):
            if path == "daily_linem_up_games.csv":
                return real_get_csv_idx(tmp_lu, *args, **kwargs)
            return real_get_csv_idx(path, *args, **kwargs)

        with (
            patch.dict(
                GAME_CSV_SCHEMAS["linem_up"],
                {"csv_resolver": lambda _p: tmp_lu},
            ),
            patch("fetch_daily._get_csv_row_index", side_effect=_redirect_lu_csv_idx),
        ):
            ok_hl, msg_hl = apply_approved_review_to_csv(
                {
                    "gameId": "linem_up",
                    "puzzleNum": 1,
                    "field": "home_lineup",
                    "current": home_p0["player_name"],
                    "correct": json.dumps({"number": 99}),
                },
                recompile=False,
            )
            self.assertTrue(ok_hl, msg_hl)

            ok_al, msg_al = apply_approved_review_to_csv(
                {
                    "gameId": "linem_up",
                    "puzzleNum": 1,
                    "field": "away_lineup",
                    "current": away_p0["player_name"],
                    "correct": json.dumps({"number": 88}),
                },
                recompile=False,
            )
            self.assertTrue(ok_al, msg_al)

        with open(tmp_lu, encoding="utf-8") as f:
            lu_row_after = list(csv.DictReader(f))[0]
        self.assertEqual(json.loads(lu_row_after["home_lineup"])[0]["number"], 99)
        self.assertEqual(json.loads(lu_row_after["away_lineup"])[0]["number"], 88)

    def test_tier2_this_and_that_cap9_skip_and_over_cap_pruning(self):
        """
        build_tier2_tasks schedules 0 tasks for 9-answer This & That puzzles, and
        _filter_pool_additions on an 8-answer puzzle with 2 candidates approves 1
        and prunes the over-cap candidate from suggested_corrections.
        """
        nine_answers = [f"Seed Player {i}" for i in range(1, 10)]
        tasks_capped = build_tier2_tasks(
            {
                "this_and_that": (
                    10,
                    "Q",
                    "S",
                    {
                        "type": "this_and_that",
                        "statement_a": "Won UCL",
                        "statement_b": "Played for Chelsea",
                        "answers": nine_answers,
                    },
                )
            }
        )
        self.assertEqual(tasks_capped, [])

        eight_answers = [f"Seed Player {i}" for i in range(1, 9)]
        game_meta = {
            "this_and_that": (
                11,
                "Q",
                "S",
                {
                    "type": "this_and_that",
                    "statement_a": "Won UCL",
                    "statement_b": "Played for Chelsea",
                    "answers": eight_answers,
                },
            )
        }

        def _fake_pool_ai(gid, p_num, sub_num, c_desc, existing, **kwargs):
            return {
                "status": "success",
                "confirmed_discrepancy": True,
                "missing_added": ["Joe Cole", "Michael Carrick"],
                "suggested_corrections": [
                    {"field": "answer_names", "current": "Missing", "correct": "Joe Cole"},
                    {"field": "answer_names", "current": "Missing", "correct": "Michael Carrick"},
                ],
                "overflow_count": 0,
                "primary_model": "gemini-2.5-flash",
                "notes": "ok",
            }

        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        v.all_players = [
            {"Name": "Joe Cole", "Aliases": [], "MarketValue": 35_000_000},
            {"Name": "Michael Carrick", "Aliases": [], "MarketValue": 30_000_000},
        ]

        with (
            patch(
                "scripts.verify_daily_puzzles.cross_examine_pool_with_ai", side_effect=_fake_pool_ai
            ),
            patch("scripts.verify_daily_puzzles.update_this_and_that_pools"),
        ):
            results = execute_tier2_tasks(v, game_meta, max_workers=1, dry_run=False, fix_mode=True)

        self.assertEqual(len(results), 1)
        res = results[0]
        self.assertTrue(res["confirmed_discrepancy"])
        corr_names = [c["correct"] for c in res["suggested_corrections"]]
        self.assertEqual(corr_names, ["Joe Cole"])
        self.assertNotIn("Michael Carrick", corr_names)
        self.assertEqual(len(v.fixes), 1)
        self.assertIn("Joe Cole", v.fixes[0]["detail"])

    def test_execute_tier2_tasks_anyone_but_numeric_cutoffs_and_missing_stats_review(self):
        """
        execute_tier2_tasks enforces peak market value (€80M rejects MarketValue=975000)
        and career goal cutoffs, and routes career-goal candidates absent from
        data/player_career_stats_summary.json to human review instead of auto-appending.
        """
        game_meta = {
            "anyone_but": (
                1,
                "Q",
                "S",
                {
                    "type": "anyone_but",
                    "excluded_player": "Bernardo Silva",
                    "tables": [
                        {
                            "table_number": 2,
                            "label": "Played for Benfica (peak market value ≥ €80M)",
                            "answers": ["Ángel Di María"],
                        },
                        {
                            "table_number": 3,
                            "label": "Argentinian with 150+ career goals",
                            "answers": ["Lionel Messi"],
                        },
                    ],
                },
            )
        }

        def _fake_pool_ai(gid, p_num, sub_num, c_desc, existing, **kwargs):
            if sub_num == 2:
                return {
                    "status": "success",
                    "confirmed_discrepancy": True,
                    "missing_added": ["Low Value Player"],
                    "suggested_corrections": [
                        {
                            "field": "answers (Table 2)",
                            "current": "Missing from Table 2",
                            "correct": "Low Value Player",
                        }
                    ],
                    "overflow_count": 0,
                    "primary_model": "gemini-2.5-flash",
                }
            return {
                "status": "success",
                "confirmed_discrepancy": True,
                "missing_added": [
                    "Low Goals Player",
                    "High Goals Player",
                    "Absent Stats Player",
                ],
                "suggested_corrections": [
                    {
                        "field": "answers (Table 3)",
                        "current": "Missing from Table 3",
                        "correct": "Low Goals Player",
                    },
                    {
                        "field": "answers (Table 3)",
                        "current": "Missing from Table 3",
                        "correct": "High Goals Player",
                    },
                    {
                        "field": "answers (Table 3)",
                        "current": "Missing from Table 3",
                        "correct": "Absent Stats Player",
                    },
                ],
                "overflow_count": 0,
                "primary_model": "gemini-2.5-flash",
            }

        fake_stats_lookup = {
            "by_id": {
                "501": {
                    "player_id": 501,
                    "name": "Low Goals Player",
                    "overall": {"total_goals": 90},
                },
                "502": {
                    "player_id": 502,
                    "name": "High Goals Player",
                    "overall": {"total_goals": 210},
                },
            },
            "by_name": {
                "low goals player": {
                    "player_id": 501,
                    "name": "Low Goals Player",
                    "overall": {"total_goals": 90},
                },
                "high goals player": {
                    "player_id": 502,
                    "name": "High Goals Player",
                    "overall": {"total_goals": 210},
                },
            },
        }

        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        v.all_players = [
            {
                "Name": "Low Value Player",
                "player_id": 500,
                "MarketValue": 975_000,
                "peak_market_value": 975_000,
            },
            {"Name": "Low Goals Player", "player_id": 501, "MarketValue": 50_000_000},
            {"Name": "High Goals Player", "player_id": 502, "MarketValue": 50_000_000},
            {"Name": "Absent Stats Player", "player_id": 503, "MarketValue": 50_000_000},
        ]

        with (
            patch(
                "scripts.verify_daily_puzzles.cross_examine_pool_with_ai",
                side_effect=_fake_pool_ai,
            ),
            patch(
                "scripts.verify_daily_puzzles.load_career_stats_profiles_lookup",
                return_value=fake_stats_lookup,
            ),
            patch("scripts.verify_daily_puzzles.update_anyone_but_pools"),
        ):
            results = execute_tier2_tasks(v, game_meta, max_workers=1, dry_run=False, fix_mode=True)

        # Table 2: MarketValue=975000 rejected, pruned from suggested_corrections, confirmed_discrepancy=False
        res_t2 = results[0]
        self.assertFalse(res_t2["confirmed_discrepancy"])
        self.assertEqual(res_t2["suggested_corrections"], [])

        # Table 3: Low Goals rejected, High Goals approved, Absent Stats routed to review (not auto-appended)
        res_t3 = results[1]
        self.assertTrue(res_t3["confirmed_discrepancy"])
        corr_map = {c["correct"]: c for c in res_t3["suggested_corrections"]}
        self.assertNotIn("Low Goals Player", corr_map)
        self.assertIn("High Goals Player", corr_map)
        self.assertIn("Absent Stats Player", corr_map)
        self.assertIn("player_career_stats_summary.json", corr_map["Absent Stats Player"]["reason"])

        # Only High Goals Player should be logged as an auto-fix append
        self.assertEqual(len(v.fixes), 1)
        self.assertIn("High Goals Player", v.fixes[0]["detail"])

    def test_cross_examine_pool_with_ai_model2_prompt_checks_all_criteria_constraints(self):
        """Model 2 consensus prompt verifies club appearances, nationality, peak market value, career goals, and trophies/awards."""
        captured_m2 = []

        def _fake_call_ai(models, sys_p, usr_p, **kwargs):
            if models is PRIMARY_AI_MODELS:
                return {
                    "qualifying_players": ["Test Candidate"],
                    "model_used": "gemini-3.8-flash",
                }
            captured_m2.append((sys_p, usr_p))
            return {
                "verified": True,
                "reason": "Satisfies all criteria",
                "model_used": "gemini-3.6-flash",
            }

        with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=_fake_call_ai):
            res = cross_examine_pool_with_ai(
                "anyone_but",
                1,
                2,
                "Played for Benfica (peak market value ≥ €80M) (excluding Bernardo Silva)",
                ["Ángel Di María"],
                consensus_max_workers=1,
            )

        self.assertEqual(res["status"], "success")
        self.assertEqual(len(captured_m2), 1)
        sys_p, usr_p = captured_m2[0]
        combined = f"{sys_p}\n{usr_p}".lower()
        self.assertIn("club appearances", combined)
        self.assertIn("nationality", combined)
        self.assertIn("peak market value", combined)
        self.assertIn("career goal", combined)
        self.assertIn("trophy or award", combined)

    def test_find_unnormalized_club_label_issue_blocks_all_nine_legal_patterns(self):
        from scripts.verify_daily_puzzles import _find_unnormalized_club_label_issue

        flagged_samples = [
            ("Società Sportiva Lazio S.p.A.", "Società Sportiva"),
            ("Lazio S.p.A.", "S.p.A."),
            ("Associazione Sportiva Roma", "Associazione Sportiva"),
            ("Olympiakos Syndesmos Filathlon Peiraios", "Syndesmos Filathlon"),
            ("AO Zenit Sankt-Peterburg", "AO"),
            ("A.G.S Asteras Tripolis", "A.G.S"),
            ("APS Atromitos Athinon", "APS"),
            ("PFK CSKA Moskva", "PFK"),
            ("RFK Akhmat Grozny", "RFK"),
        ]
        for label, expected_token in flagged_samples:
            issue = _find_unnormalized_club_label_issue(label)
            self.assertIsNotNone(issue, f"Expected legal club label to be flagged: {label!r}")
            self.assertIn(
                expected_token,
                issue,
                f"Expected diagnostic for {label!r} to mention {expected_token!r}, got {issue!r}",
            )

        # Clean names and lowercase/mid-string substrings must not trigger false positives
        clean_samples = [
            "Lazio",
            "Roma",
            "Olympiacos",
            "Zenit Saint Petersburg",
            "Asteras Tripolis",
            "Atromitos",
            "CSKA Moscow",
            "Akhmat Grozny",
            "Sao Paulo",
            "Cagliari AO",
            "FC Kaps",
            "ao something",
            "pfk lowercase",
        ]
        for label in clean_samples:
            self.assertIsNone(
                _find_unnormalized_club_label_issue(label),
                f"Clean club label should not be flagged: {label!r}",
            )

    def test_audit_played_with_rejects_unnormalized_legal_club_in_shared_clubs(self):
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        fake_pw = {
            "mystery_player": "Paulo Dybala",
            "mystery_id": 206050,
            "mystery_nationality": "Argentina",
            "mystery_position": "Attack",
            "mystery_peak_value": 110_000_000,
            "steps": [
                {
                    "step_number": i,
                    "teammate_name": f"Teammate {i}",
                    "teammate_nationality": "Italy",
                    "shared_clubs": (["Associazione Sportiva Roma"] if i == 1 else ["Juventus"]),
                    "appearances_together": 10 * i,
                }
                for i in range(1, 6)
            ],
        }
        with patch("scripts.verify_daily_puzzles.load_played_with", return_value=(fake_pw, {})):
            verifier.audit_played_with(1)
        pw_errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Associazione Sportiva" in msg for msg in pw_errors),
            f"Expected Associazione Sportiva error in audit_played_with, got: {pw_errors}",
        )

    def test_verify_player_id_in_catalog_memoizes_passing_checks_and_isolates_instances(self):
        """Passing verify_player_id_in_catalog checks skip repeated catalog work and stay isolated per instance."""
        from scripts.alias_utils import normalize_search_text as real_norm_search

        v1 = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        v1.player_ids_in_all = frozenset({"9001"})
        v1.players_by_id = {
            "9001": {"player_id": 9001, "Name": "Test Striker", "Aliases": ["T. Striker"]}
        }
        v1._shard_player_ids = frozenset({"9001"})

        with patch(
            "scripts.verify_daily_puzzles.normalize_search_text", wraps=real_norm_search
        ) as mock_norm:
            self.assertTrue(v1.verify_player_id_in_catalog(9001, "Test Striker", "player_chain", 1))
            first_calls = mock_norm.call_count
            self.assertGreater(first_calls, 0)

            # Repeated passing call on same instance hits memoization cache and skips normalize_search_text
            self.assertTrue(v1.verify_player_id_in_catalog(9001, "Test Striker", "player_chain", 2))
            self.assertEqual(mock_norm.call_count, first_calls)

            # Alias lookup for same pid reuses cached accepted_norms (1 call for csv name, none for catalog/aliases)
            self.assertTrue(v1.verify_player_id_in_catalog(9001, "T. Striker", "player_chain", 3))
            self.assertEqual(mock_norm.call_count, first_calls + 1)

        # Replacing catalog attributes on the same instance invalidates the cache
        v1.player_ids_in_all = frozenset()
        self.assertFalse(v1.verify_player_id_in_catalog(9001, "Test Striker", "player_chain", 4))
        self.assertEqual(len(v1.issues), 1)
        self.assertEqual(v1.issues[0]["puzzle_num"], 4)

        # Separate instance never shares cached passing results
        v2 = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        v2.player_ids_in_all = frozenset()
        v2.players_by_id = {}
        v2._shard_player_ids = frozenset()
        self.assertFalse(v2.verify_player_id_in_catalog(9001, "Test Striker", "player_chain", 5))
        self.assertEqual(len(v2.issues), 1)

    def test_failing_player_checks_never_suppressed_by_memoization(self):
        """Failing verify_player_id_in_catalog and ensure_player_exists checks log an issue for every puzzle and step."""
        v = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        v.player_ids_in_all = frozenset({"9002"})
        v.players_by_id = {"9002": {"player_id": 9002, "Name": "Real Name"}}
        v._shard_player_ids = frozenset({"9002"})
        v.player_set = frozenset({"real name"})

        # Missing player_id across two puzzles -> two issues
        self.assertFalse(v.verify_player_id_in_catalog(999999, "Ghost Player", "player_chain", 10))
        self.assertFalse(v.verify_player_id_in_catalog(999999, "Ghost Player", "player_chain", 11))
        # Mismatched catalog name across two puzzles -> two issues
        self.assertFalse(v.verify_player_id_in_catalog(9002, "Wrong Name", "player_chain", 12))
        self.assertFalse(v.verify_player_id_in_catalog(9002, "Wrong Name", "player_chain", 13))
        # Missing player in ensure_player_exists across two puzzles -> two issues
        v.ensure_player_exists("Unknown Star", "player_chain", 14)
        v.ensure_player_exists("Unknown Star", "player_chain", 15)

        puzzle_nums = [i["puzzle_num"] for i in v.issues]
        self.assertEqual(puzzle_nums, [10, 10, 11, 11, 12, 13, 14, 15])

    def test_ensure_player_exists_and_player_chain_normalize_once_and_reuse_nationalities(self):
        """audit_player_chain normalizes each player name once per instance and never calls get_canonical_nationalities in step loop."""
        from scripts.alias_utils import normalize_verifier_text as real_norm_str

        v = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        v.player_set = frozenset({"lionel messi", "sergio busquets"})
        v.player_ids_in_all = frozenset({"28003", "65230"})
        v.players_by_id = {
            "28003": {"player_id": 28003, "Name": "Lionel Messi"},
            "65230": {"player_id": 65230, "Name": "Sergio Busquets"},
        }
        v._shard_player_ids = frozenset({"28003", "65230"})
        v.club_set = frozenset({"fc barcelona", "inter miami cf"})

        fake_puzzle = {
            "target_player": "Lionel Messi",
            "target_player_id": 28003,
            "target_nationality": "Argentina",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Barcelona",
                    "active_clubs": ["Barcelona"],
                    "valid_players": ["Lionel Messi", "Sergio Busquets"],
                    "valid_player_ids": [28003, 65230],
                },
                {
                    "step_number": 2,
                    "club": "Inter Miami",
                    "active_clubs": ["Barcelona", "Inter Miami"],
                    "valid_players": ["Lionel Messi", "Sergio Busquets"],
                    "valid_player_ids": [28003, 65230],
                },
            ],
        }
        fake_ref_data = {
            "hist_clubs_by_pid": {
                "28003": {"Barcelona", "Inter Miami"},
                "65230": {"Barcelona", "Inter Miami"},
            },
            "stats_clubs_by_pid": {},
        }

        with (
            patch(
                "scripts.verify_daily_puzzles.load_player_chain",
                return_value=(fake_puzzle, None),
            ),
            patch(
                "scripts.verify_daily_puzzles._get_anyone_but_ref_data",
                return_value=fake_ref_data,
            ),
            patch(
                "scripts.verify_daily_puzzles.get_canonical_nationalities",
                side_effect=AssertionError(
                    "get_canonical_nationalities must not be called in loop"
                ),
            ),
            patch(
                "scripts.verify_daily_puzzles.normalize_str",
                wraps=real_norm_str,
            ) as mock_norm_str,
            patch.object(v, "ensure_club_exists"),
        ):
            v.audit_player_chain(1)
            v.audit_player_chain(2)

        self.assertEqual(v.issues, [])
        # Each unique player name ('Lionel Messi', 'Sergio Busquets') normalized at most once across 2 puzzles x 2 steps
        player_calls = [
            c.args[0]
            for c in mock_norm_str.call_args_list
            if c.args and c.args[0] in {"Lionel Messi", "Sergio Busquets"}
        ]
        self.assertEqual(sorted(player_calls), ["Lionel Messi", "Sergio Busquets"])

    def test_legend_crosswalk_pids_cached_once_per_instance(self):
        """_legend_crosswalk_pids is built once per instance across repeated anyone_but checks."""
        v = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        v.player_ids_in_all = frozenset({"101", "102", "201", "202"})
        v.players_by_id = {
            "101": {"player_id": 101, "Name": "Legend One"},
            "102": {"player_id": 102, "Name": "Legend Two"},
            "201": {"player_id": 201, "Name": "Modern One"},
            "202": {"player_id": 202, "Name": "Modern Two"},
        }
        v._shard_player_ids = frozenset({"101", "102", "201", "202"})
        v._legend_crosswalk_cache = {
            "Legend One": {"player_id": 101, "clubs": ["FC Barcelona"]},
            "Legend Two": {"player_id": 102, "clubs": ["Real Madrid"]},
        }

        self.assertIsNone(v._legend_crosswalk_pids)
        self.assertTrue(v.verify_player_id_in_catalog(101, "Legend One", "anyone_but", 1))
        first_pids_obj = v._legend_crosswalk_pids
        self.assertEqual(first_pids_obj, frozenset({"101", "102"}))

        # Distinct anyone_but checks reuse the exact same cached _legend_crosswalk_pids object
        self.assertTrue(v.verify_player_id_in_catalog(102, "Legend Two", "anyone_but", 2))
        self.assertTrue(v.verify_player_id_in_catalog(201, "Modern One", "anyone_but", 3))
        self.assertIs(v._legend_crosswalk_pids, first_pids_obj)

        # Replacing _legend_crosswalk_cache rebuilds _legend_crosswalk_pids cleanly
        v._legend_crosswalk_cache = {
            "Legend One": {"player_id": 101, "clubs": ["FC Barcelona"]},
            "Legend Three": {"player_id": 103, "clubs": ["AC Milan"]},
        }
        self.assertTrue(v.verify_player_id_in_catalog(202, "Modern Two", "anyone_but", 4))
        self.assertEqual(v._legend_crosswalk_pids, frozenset({"101", "103"}))
        self.assertIsNot(v._legend_crosswalk_pids, first_pids_obj)

    def test_verify_player_id_write_triggered_invalidation_all_five_attributes(self):
        """Reassigning any of the 5 catalog/legend attributes invalidates cached passing checks, while fast-path hits skip normalize_entity_id and fix_mode bypasses cache."""
        from scripts.alias_utils import normalize_entity_id as real_norm_eid

        v = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        v.player_ids_in_all = frozenset({"5001"})
        v.players_by_id = {"5001": {"player_id": 5001, "Name": "Legend Star"}}
        v._shard_player_ids = frozenset({"5001"})
        v._legend_crosswalk_cache = {}
        v.canonical_nationalities = {"Spain"}
        v._career_db_entities_cache = ({}, {}, {5001: {"Spain"}})

        # Fast-path cache hit skips normalize_entity_id on repeated passing call
        with patch(
            "scripts.verify_daily_puzzles.normalize_entity_id", wraps=real_norm_eid
        ) as mock_norm_eid:
            self.assertTrue(v.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 1))
            first_eid_calls = mock_norm_eid.call_count
            self.assertGreater(first_eid_calls, 0)
            self.assertTrue(v.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 2))
            self.assertEqual(mock_norm_eid.call_count, first_eid_calls)

        # 1. Reassigning player_ids_in_all invalidates cached passing check
        v.player_ids_in_all = frozenset()
        self.assertFalse(v.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 3))
        v.player_ids_in_all = frozenset({"5001"})
        self.assertTrue(v.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 4))

        # 2. Reassigning players_by_id invalidates cached passing check & accepted_norms
        v.players_by_id = {"5001": {"player_id": 5001, "Name": "Different Player"}}
        self.assertFalse(v.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 5))
        v.players_by_id = {"5001": {"player_id": 5001, "Name": "Legend Star"}}
        self.assertTrue(v.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 6))

        # 3. Reassigning _shard_player_ids invalidates cached passing check
        v._shard_player_ids = frozenset({"9999"})
        self.assertFalse(v.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 7))
        v._shard_player_ids = frozenset({"5001"})
        self.assertTrue(v.verify_player_id_in_catalog(5001, "Legend Star", "anyone_but", 8))

        # 4. Reassigning _legend_crosswalk_cache invalidates cached legend passing check
        v._legend_crosswalk_cache = {
            "Legend Star": {"player_id": 1234, "clubs": ["FC Barcelona"]},
        }
        self.assertFalse(v.verify_player_id_in_catalog(5001, "Legend Star", "anyone_but", 9))
        # Failing check stays uncached and logs again on next call
        issues_before = len(v.issues)
        self.assertFalse(v.verify_player_id_in_catalog(5001, "Legend Star", "anyone_but", 10))
        self.assertEqual(len(v.issues), issues_before + 1)

        # 5. Reassigning canonical_nationalities invalidates cached legend passing check
        v._career_db_entities_cache = ({}, {}, {5001: {"FC Barcelona"}})
        v.canonical_nationalities = {"Spain"}
        self.assertTrue(v.verify_player_id_in_catalog(5001, "Legend Star", "anyone_but", 11))
        # Treat "FC Barcelona" as a country token so senior club overlap drops to zero
        v.canonical_nationalities = {"Spain", "FC Barcelona"}
        self.assertFalse(v.verify_player_id_in_catalog(5001, "Legend Star", "anyone_but", 12))

        # fix_mode=True bypasses instance caches completely
        v_fix = PuzzleVerifier(fix_mode=True, dry_run=True, check_pool_parity=False)
        v_fix.player_ids_in_all = frozenset({"5001"})
        v_fix.players_by_id = {"5001": {"player_id": 5001, "Name": "Legend Star"}}
        v_fix._shard_player_ids = frozenset({"5001"})
        with patch(
            "scripts.verify_daily_puzzles.normalize_entity_id", wraps=real_norm_eid
        ) as mock_fix_eid:
            self.assertTrue(
                v_fix.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 13)
            )
            c1 = mock_fix_eid.call_count
            self.assertTrue(
                v_fix.verify_player_id_in_catalog(5001, "Legend Star", "player_chain", 14)
            )
            self.assertGreater(mock_fix_eid.call_count, c1)

    def test_memoized_clean_club_name_and_normalize_player_name_regression(self):
        """clean_club_name and normalize_player_name use bounded LRU caches and handle non-strings safely."""
        import build_player_chain_datasets as bpc
        from scripts import name_normalization as nn

        # clean_club_name bounded LRU cache + non-string safety
        bpc.clean_club_name.cache_clear()
        info_before = bpc.clean_club_name.cache_info()
        self.assertIsNotNone(info_before.maxsize)
        self.assertGreater(info_before.maxsize, 0)
        self.assertEqual(bpc.clean_club_name(None), "")
        self.assertEqual(bpc.clean_club_name(123), "")
        self.assertEqual(bpc.clean_club_name(["Arsenal"]), "")
        self.assertEqual(bpc.clean_club_name.cache_info().misses, 0)

        first = bpc.clean_club_name("FC Internazionale Milano")
        second = bpc.clean_club_name("FC Internazionale Milano")
        self.assertEqual(first, "Inter")
        self.assertEqual(second, "Inter")
        info_after = bpc.clean_club_name.cache_info()
        self.assertEqual(info_after.misses, 1)
        self.assertEqual(info_after.hits, 1)

        # normalize_player_name bounded LRU cache + falsy/non-string safety
        nn.normalize_player_name.cache_clear()
        ninfo_before = nn.normalize_player_name.cache_info()
        self.assertIsNotNone(ninfo_before.maxsize)
        self.assertGreater(ninfo_before.maxsize, 0)
        self.assertEqual(nn.normalize_player_name(None), "")
        self.assertEqual(nn.normalize_player_name(""), "")
        self.assertEqual(nn.normalize_player_name.cache_info().misses, 0)

        n1 = nn.normalize_player_name("Ángel Di María")
        n2 = nn.normalize_player_name("Ángel Di María")
        self.assertEqual(n1, "angel di maria")
        self.assertEqual(n2, "angel di maria")
        ninfo_after = nn.normalize_player_name.cache_info()
        self.assertEqual(ninfo_after.misses, 1)
        self.assertEqual(ninfo_after.hits, 1)

    def test_get_anyone_but_pid_clubs_reuses_career_club_index_per_ref_data(self):
        """_get_anyone_but_pid_clubs loads entity_clubs once per ref_data dict instead of re-statting on every call."""
        from scripts import verify_daily_puzzles as vdp

        fake_entity_clubs = {
            "101": frozenset({"FC Barcelona", "Paris Saint-Germain"}),
            "102": frozenset({"Real Madrid"}),
        }
        ref_data = {"hist_clubs_by_pid": {}, "stats_clubs_by_pid": {}}

        with patch.object(
            vdp, "_get_anyone_but_entity_clubs_map", return_value=fake_entity_clubs
        ) as mock_map:
            c1 = vdp._get_anyone_but_pid_clubs("101", ref_data)
            c2 = vdp._get_anyone_but_pid_clubs("102", ref_data)
            c3 = vdp._get_anyone_but_pid_clubs("101", ref_data)

        self.assertEqual(mock_map.call_count, 1)
        self.assertIn("FC Barcelona", c1)
        self.assertIn("Real Madrid", c2)
        self.assertEqual(c1, c3)

        # A fresh ref_data dict triggers a single fresh load
        fresh_ref_data = {"hist_clubs_by_pid": {}, "stats_clubs_by_pid": {}}
        with patch.object(
            vdp, "_get_anyone_but_entity_clubs_map", return_value=fake_entity_clubs
        ) as mock_map2:
            vdp._get_anyone_but_pid_clubs("101", fresh_ref_data)
            vdp._get_anyone_but_pid_clubs("102", fresh_ref_data)
        self.assertEqual(mock_map2.call_count, 1)

    def test_indexed_frankencareer_check_matches_linear_scan_valid_and_multi_entity(self):
        """Indexed norm_name -> frozenset[eid] Frankencareer check matches linear scan on valid and multi-entity targets."""
        c2e = {
            "Club A": {1, 2, 10},
            "Club B": {1, 3, 20},
            "Club C": {2, 3},
        }
        ename = {
            1: "Single Entity",
            2: "Franken Target",
            3: "Franken Target",
            10: "Other One",
            20: "Other Two",
        }

        # 1. Valid single-entity target (eid 1 is in both Club A and Club B)
        v_ok = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        v_ok.player_set = frozenset({"single entity"})
        v_ok._career_db_entities_cache = (c2e, ename, {})
        puzzle_ok = {
            "target_player": "Single Entity",
            "target_player_id": None,
            "steps": [
                {
                    "step_number": 1,
                    "club": "Club A",
                    "active_clubs": ["Club A", "Club B"],
                    "valid_players": ["Single Entity"],
                    "valid_player_ids": [1],
                }
            ],
        }
        with (
            patch("scripts.verify_daily_puzzles.load_player_chain", return_value=(puzzle_ok, None)),
            patch.object(v_ok, "ensure_club_exists"),
            patch.object(v_ok, "verify_player_id_in_catalog", return_value=True),
            patch("scripts.verify_daily_puzzles._get_anyone_but_ref_data", return_value=None),
        ):
            v_ok.audit_player_chain(1)
        franken_ok = [i for i in v_ok.issues if "Frankencareer" in i["message"]]
        self.assertEqual(franken_ok, [])
        self.assertIsNotNone(v_ok._career_db_norm_name_to_eids)

        # 2. Multi-entity Frankencareer target (eid 2 has Club A & C, eid 3 has Club B & C, neither has Club A & B)
        v_bad = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        v_bad.player_set = frozenset({"franken target"})
        v_bad._career_db_entities_cache = (c2e, ename, {})
        puzzle_bad = {
            "target_player": "Franken Target",
            "target_player_id": None,
            "steps": [
                {
                    "step_number": 1,
                    "club": "Club A",
                    "active_clubs": ["Club A", "Club B"],
                    "valid_players": ["Franken Target"],
                    "valid_player_ids": [2],
                }
            ],
        }
        with (
            patch(
                "scripts.verify_daily_puzzles.load_player_chain", return_value=(puzzle_bad, None)
            ),
            patch.object(v_bad, "ensure_club_exists"),
            patch.object(v_bad, "verify_player_id_in_catalog", return_value=True),
            patch("scripts.verify_daily_puzzles._get_anyone_but_ref_data", return_value=None),
        ):
            v_bad.audit_player_chain(2)
        franken_bad = [i for i in v_bad.issues if "Frankencareer" in i["message"]]
        self.assertEqual(len(franken_bad), 1)
        self.assertIn("Franken Target", franken_bad[0]["message"])

    def test_audit_supporting_datasets_catches_reserve_duplicates_count_and_shared_clubs(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)
            shutil.copy2(
                os.path.join(PROJECT_ROOT, "data", "nationality_taxonomy.json"),
                os.path.join(data_dir, "nationality_taxonomy.json"),
            )
            bad_pcs = {
                "version": 1,
                "as_of_date": "2026-06-30",
                "count": 1,
                "profiles": {
                    "74229": {
                        "player_id": 74229,
                        "name": "Koke",
                        "nationality": "Spain",
                        "position": "Midfield",
                        "peak_market_value": 70000000.0,
                        "club": {
                            "appearances": 700,
                            "goals": 50,
                            "assists": 100,
                            "minutes_played": 55000.0,
                            "distinct_clubs_count": 99,
                            "primary_club": "Atletico Madrid",
                            "clubs": [
                                "Atlético de Madrid",
                                "Atletico Madrid",
                                "Atlético Madrileño",
                            ],
                        },
                        "international": {"caps": 70, "goals": 0},
                        "overall": {
                            "total_appearances": 770,
                            "total_goals": 50,
                            "total_assists": 100,
                            "total_ga": 150,
                        },
                    }
                },
            }
            with open(
                os.path.join(data_dir, "player_career_stats_summary.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(bad_pcs, f)

            with open(
                os.path.join(tmpdir, "daily_teammates_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                writer = csv.DictWriter(f, fieldnames=["game_day", "name", "teammates"])
                writer.writeheader()
                writer.writerow(
                    {
                        "game_day": 1,
                        "name": "Test Main",
                        "teammates": json.dumps(
                            [
                                {
                                    "name": "Test Mate",
                                    "shared_clubs": ["Associazione Sportiva Roma", "Brugge KV"],
                                }
                            ]
                        ),
                    }
                )

            with open(
                os.path.join(tmpdir, "daily_played_with_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                writer = csv.DictWriter(
                    f, fieldnames=["game_day", "mystery_player", "teammate_name", "shared_clubs"]
                )
                writer.writeheader()
                writer.writerow(
                    {
                        "game_day": 1,
                        "mystery_player": "Test Mystery",
                        "teammate_name": "Test Mate",
                        "shared_clubs": json.dumps(["Società Sportiva Lazio S.p.A."]),
                    }
                )

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.audit_supporting_datasets(root_dir=tmpdir)
            err_msgs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("Atlético Madrileño" in m and "youth/reserve" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any("duplicate canonical club" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any("distinct_clubs_count=99" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any("daily_teammates_games.csv" in m and "Brugge KV" in m for m in err_msgs),
                err_msgs,
            )
            self.assertTrue(
                any(
                    "daily_played_with_games.csv" in m and "Società Sportiva Lazio S.p.A." in m
                    for m in err_msgs
                ),
                err_msgs,
            )

    def test_sync_approved_overrides_tracks_more_or_less_json_and_ledger_paths(self):
        """sync_approved_overrides.yml aligns on.pull_request.paths, env.SYNC_TRACKED_PATHS, git status, and add-paths with both ledger constants."""
        from scripts.verify_daily_puzzles import (
            DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH,
            DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH,
        )
        from tests.test_ci_parity import _validate_sync_approved_overrides_pathspecs

        wf_path = os.path.join(PROJECT_ROOT, ".github", "workflows", "sync_approved_overrides.yml")
        with open(wf_path, encoding="utf-8") as f:
            wf_text = f.read()

        required_ledgers = (
            os.path.relpath(DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH, PROJECT_ROOT).replace(
                os.sep, "/"
            ),
            os.path.relpath(DEFAULT_APPROVED_LEAGUE_REVIEW_LEDGER_PATH, PROJECT_ROOT).replace(
                os.sep, "/"
            ),
        )
        parsed = _validate_sync_approved_overrides_pathspecs(wf_text, required_ledgers)
        self.assertEqual(
            parsed["pull_request_paths"],
            [
                "daily_*_games.csv",
                "data/approved_override_ledger.json",
                "data/approved_league_review_ledger.json",
                "data/player_career_stats_summary.json",
                "games/league-packs/**",
                "games/pools/**",
            ],
        )
        self.assertEqual(
            parsed["env_sync_tracked_paths"],
            [
                "daily_*_games.csv",
                "data/approved_override_ledger.json",
                "data/approved_league_review_ledger.json",
                "data/player_career_stats_summary.json",
                "games/league-packs/",
                "games/pools/",
            ],
        )
        self.assertTrue(parsed["changes_uses_env"])
        self.assertTrue(parsed["add_paths_uses_env"])
        self.assertFalse(parsed["prep_has_adhoc_git_add"])
        self.assertTrue(parsed["fallback_has_dirty_ledger_guard"])

    def test_player_chain_step2_plus_addition_cascades_upward_without_rollback(self):
        """Adding a player to player_chain Step 2+ cascades upward to Steps 1..N-1 in both update_player_chain_pools and apply_approved_review_to_csv, while removals do not alter earlier steps."""
        from scripts.llm_verify_utils import build_player_catalog_lookup
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_review_to_csv,
            update_player_chain_pools,
        )

        with open(os.path.join(PROJECT_ROOT, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)
        by_name = {p["Name"]: p for p in all_players if p.get("Name") and p.get("player_id")}
        lampard = by_name["Frank Lampard"]
        joe_cole = by_name["Joe Cole"]
        scott_parker = by_name["Scott Parker"]
        catalog_lookup = build_player_catalog_lookup(all_players)

        pc_fields = [
            "game_day",
            "target_player",
            "target_player_id",
            "target_nationality",
            "target_position",
            "total_steps",
            "step_number",
            "new_constraint",
            "club",
            "active_constraints",
            "active_clubs",
            "valid_players",
            "valid_player_ids",
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            pc_csv = os.path.join(tmpdir, "daily_player_chain_games.csv")

            def _write_fixture():
                with open(pc_csv, "w", encoding="utf-8", newline="") as f:
                    w = csv.DictWriter(f, fieldnames=pc_fields)
                    w.writeheader()
                    w.writerow(
                        {
                            "game_day": "1",
                            "target_player": lampard["Name"],
                            "target_player_id": str(lampard["player_id"]),
                            "target_nationality": lampard["Nationality"],
                            "target_position": lampard["Position"],
                            "total_steps": "3",
                            "step_number": "1",
                            "new_constraint": "Played for West Ham United",
                            "club": "West Ham United",
                            "active_constraints": json.dumps(["Played for West Ham United"]),
                            "active_clubs": json.dumps(["West Ham United"]),
                            "valid_players": json.dumps([lampard["Name"], scott_parker["Name"]]),
                            "valid_player_ids": json.dumps(
                                [lampard["player_id"], scott_parker["player_id"]]
                            ),
                        }
                    )
                    w.writerow(
                        {
                            "game_day": "1",
                            "target_player": lampard["Name"],
                            "target_player_id": str(lampard["player_id"]),
                            "target_nationality": lampard["Nationality"],
                            "target_position": lampard["Position"],
                            "total_steps": "3",
                            "step_number": "2",
                            "new_constraint": "Played for Chelsea",
                            "club": "Chelsea",
                            "active_constraints": json.dumps(
                                ["Played for West Ham United", "Played for Chelsea"]
                            ),
                            "active_clubs": json.dumps(["West Ham United", "Chelsea"]),
                            "valid_players": json.dumps([lampard["Name"], scott_parker["Name"]]),
                            "valid_player_ids": json.dumps(
                                [lampard["player_id"], scott_parker["player_id"]]
                            ),
                        }
                    )
                    w.writerow(
                        {
                            "game_day": "1",
                            "target_player": lampard["Name"],
                            "target_player_id": str(lampard["player_id"]),
                            "target_nationality": lampard["Nationality"],
                            "target_position": lampard["Position"],
                            "total_steps": "3",
                            "step_number": "3",
                            "new_constraint": "Played for Manchester City",
                            "club": "Manchester City",
                            "active_constraints": json.dumps(
                                [
                                    "Played for West Ham United",
                                    "Played for Chelsea",
                                    "Played for Manchester City",
                                ]
                            ),
                            "active_clubs": json.dumps(
                                ["West Ham United", "Chelsea", "Manchester City"]
                            ),
                            "valid_players": json.dumps([lampard["Name"]]),
                            "valid_player_ids": json.dumps([lampard["player_id"]]),
                        }
                    )

            # 1) update_player_chain_pools on Step 3 cascades to Steps 1, 2, and 3
            _write_fixture()
            self.assertTrue(
                update_player_chain_pools(
                    [(1, 3, [joe_cole["Name"]])], csv_path=pc_csv, catalog=catalog_lookup
                )
            )
            with open(pc_csv, encoding="utf-8") as f:
                rows_after_pool = list(csv.DictReader(f))
            for step_idx in (0, 1, 2):
                self.assertIn(
                    joe_cole["Name"], json.loads(rows_after_pool[step_idx]["valid_players"])
                )
                self.assertIn(
                    joe_cole["player_id"], json.loads(rows_after_pool[step_idx]["valid_player_ids"])
                )

            # 2) apply_approved_review_to_csv on Step 2 cascades to Step 1 and passes audit_player_chain
            _write_fixture()

            def _fake_load_pc(pnum, **_kwargs):
                steps = []
                with open(pc_csv, encoding="utf-8") as f:
                    for r in csv.DictReader(f):
                        if int(r["game_day"]) == pnum:
                            steps.append(
                                {
                                    "step_number": int(r["step_number"]),
                                    "new_constraint": r["new_constraint"],
                                    "club": r["club"],
                                    "active_constraints": json.loads(r["active_constraints"]),
                                    "active_clubs": json.loads(r["active_clubs"]),
                                    "valid_players": json.loads(r["valid_players"]),
                                    "valid_player_ids": json.loads(r["valid_player_ids"]),
                                }
                            )
                if not steps:
                    return None, None
                return {
                    "target_player": lampard["Name"],
                    "target_player_id": lampard["player_id"],
                    "target_nationality": lampard["Nationality"],
                    "target_position": lampard["Position"],
                    "total_steps": len(steps),
                    "steps": steps,
                }, {}

            patched_schemas = dict(GAME_CSV_SCHEMAS)
            patched_schemas["player_chain"] = dict(GAME_CSV_SCHEMAS["player_chain"])
            patched_schemas["player_chain"]["csv_resolver"] = lambda _pnum: pc_csv

            with (
                patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
                patch("scripts.verify_daily_puzzles.load_player_chain", side_effect=_fake_load_pc),
            ):
                ok_add, msg_add = apply_approved_review_to_csv(
                    {
                        "gameId": "player_chain",
                        "puzzleNum": 1,
                        "field": "valid_players (Step 2)",
                        "current": "",
                        "correct": joe_cole["Name"],
                    },
                    recompile=False,
                )
                self.assertTrue(ok_add, msg_add)

                with open(pc_csv, encoding="utf-8") as f:
                    rows_after_add = list(csv.DictReader(f))
                self.assertIn(joe_cole["Name"], json.loads(rows_after_add[0]["valid_players"]))
                self.assertIn(
                    joe_cole["player_id"], json.loads(rows_after_add[0]["valid_player_ids"])
                )
                self.assertIn(joe_cole["Name"], json.loads(rows_after_add[1]["valid_players"]))
                self.assertIn(
                    joe_cole["player_id"], json.loads(rows_after_add[1]["valid_player_ids"])
                )
                self.assertNotIn(joe_cole["Name"], json.loads(rows_after_add[2]["valid_players"]))

                # 3) Full-list removal on Step 2 does NOT remove that player from Step 1
                ok_rm, msg_rm = apply_approved_review_to_csv(
                    {
                        "gameId": "player_chain",
                        "puzzleNum": 1,
                        "field": "valid_players (Step 2)",
                        "current": "",
                        "correct": json.dumps([lampard["Name"], joe_cole["Name"]]),
                    },
                    recompile=False,
                )
                self.assertTrue(ok_rm, msg_rm)
                with open(pc_csv, encoding="utf-8") as f:
                    rows_after_rm = list(csv.DictReader(f))
                self.assertIn(scott_parker["Name"], json.loads(rows_after_rm[0]["valid_players"]))
                self.assertNotIn(
                    scott_parker["Name"], json.loads(rows_after_rm[1]["valid_players"])
                )

    def test_this_and_that_replace_and_full_list_edits_sync_answer_details(self):
        """this_and_that replace and full-list edits via apply_approved_review_to_csv keep answer_details, answer_names, valid_player_ids, and total_answers aligned 1:1."""
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_review_to_csv,
        )

        with open(os.path.join(PROJECT_ROOT, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)
        by_name = {p["Name"]: p for p in all_players if p.get("Name") and p.get("player_id")}
        chosen = [
            by_name["Lionel Messi"],
            by_name["Neymar"],
            by_name["Kylian Mbappé"],
            by_name["Zlatan Ibrahimović"],
            by_name["Ronaldinho"],
            by_name["Thierry Henry"],
            by_name["Karim Benzema"],
            by_name["Luka Modrić"],
            by_name["Toni Kroos"],
            by_name["Robert Lewandowski"],
            by_name["Sergio Ramos"],
            by_name["Andrés Iniesta"],
        ]
        base_five = chosen[:5]
        replacement = chosen[5]
        new_full_list_player = chosen[6]

        fieldnames = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "statement_a_es",
            "statement_b_es",
            "total_answers",
            "answer_names",
            "valid_player_ids",
            "answer_details",
        ]

        def _make_detail(p, custom_a=None):
            return {
                "name": p["Name"],
                "player_id": p["player_id"],
                "nationality": p["Nationality"],
                "position": p["Position"],
                "market_value": p.get("MarketValue", 0),
                "detail_a": custom_a or "Played for FC Barcelona",
                "detail_b": "Played for Paris Saint-Germain",
                "detail_a_es": "Jugó en el FC Barcelona",
                "detail_b_es": "Jugó en el Paris Saint-Germain",
            }

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")
            with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, fieldnames=fieldnames)
                w.writeheader()
                w.writerow(
                    {
                        "game_day": "1",
                        "category": "club_club",
                        "statement_a": "Played for FC Barcelona",
                        "statement_b": "Played for Paris Saint-Germain",
                        "statement_a_es": "Jugó en el FC Barcelona",
                        "statement_b_es": "Jugó en el Paris Saint-Germain",
                        "total_answers": str(len(base_five)),
                        "answer_names": json.dumps([p["Name"] for p in base_five]),
                        "valid_player_ids": json.dumps([p["player_id"] for p in base_five]),
                        "answer_details": json.dumps(
                            [
                                _make_detail(
                                    p,
                                    custom_a="Custom kept detail" if idx == 0 else None,
                                )
                                for idx, p in enumerate(base_five)
                            ]
                        ),
                    }
                )

            def _fake_load_tat(pnum):
                with open(tmp_csv, encoding="utf-8") as f:
                    for r in csv.DictReader(f):
                        if int(r["game_day"]) == pnum:
                            names = json.loads(r["answer_names"])
                            return {
                                "category": r["category"],
                                "statement_a": r["statement_a"],
                                "statement_b": r["statement_b"],
                                "total_answers": len(names),
                                "answer_names": names,
                                "valid_player_ids": json.loads(r["valid_player_ids"]),
                                "answer_details": json.loads(r["answer_details"]),
                            }, {}
                return None, None

            patched_schemas = dict(GAME_CSV_SCHEMAS)
            patched_schemas["this_and_that"] = dict(GAME_CSV_SCHEMAS["this_and_that"])
            patched_schemas["this_and_that"]["csv_resolver"] = lambda _pnum: tmp_csv

            with (
                patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
                patch(
                    "scripts.verify_daily_puzzles.load_this_and_that", side_effect=_fake_load_tat
                ),
            ):
                # 1) Replace edit: drop base_five[4] (Ronaldinho), replace with Thierry Henry
                ok_rep, msg_rep = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 1,
                        "field": "answer_names",
                        "current": base_five[4]["Name"],
                        "correct": replacement["Name"],
                    },
                    recompile=False,
                )
                self.assertTrue(ok_rep, msg_rep)
                with open(tmp_csv, encoding="utf-8") as f:
                    row_rep = list(csv.DictReader(f))[0]
                names_rep = json.loads(row_rep["answer_names"])
                pids_rep = json.loads(row_rep["valid_player_ids"])
                details_rep = json.loads(row_rep["answer_details"])
                self.assertEqual(row_rep["total_answers"], "5")
                self.assertEqual(len(details_rep), 5)
                self.assertEqual([d["name"] for d in details_rep], names_rep)
                self.assertEqual([d["player_id"] for d in details_rep], pids_rep)
                self.assertNotIn(base_five[4]["Name"], [d["name"] for d in details_rep])
                self.assertEqual(details_rep[4]["name"], replacement["Name"])
                self.assertEqual(details_rep[4]["player_id"], replacement["player_id"])
                self.assertEqual(details_rep[0]["detail_a"], "Custom kept detail")

                # 2) Full-list edit: drop base_five[3], keep first 3 + replacement, add Karim Benzema -> 5 answers
                full_target = [
                    base_five[0]["Name"],
                    base_five[1]["Name"],
                    base_five[2]["Name"],
                    new_full_list_player["Name"],
                ]
                ok_full, msg_full = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 1,
                        "field": "answer_names",
                        "current": "",
                        "correct": json.dumps(full_target),
                    },
                    recompile=False,
                )
                self.assertTrue(ok_full, msg_full)
                with open(tmp_csv, encoding="utf-8") as f:
                    row_full = list(csv.DictReader(f))[0]
                names_full = json.loads(row_full["answer_names"])
                pids_full = json.loads(row_full["valid_player_ids"])
                details_full = json.loads(row_full["answer_details"])
                self.assertEqual(row_full["total_answers"], "4")
                self.assertEqual(names_full, full_target)
                self.assertEqual([d["name"] for d in details_full], names_full)
                self.assertEqual([d["player_id"] for d in details_full], pids_full)
                self.assertEqual(details_full[0]["detail_a"], "Custom kept detail")
                self.assertEqual(details_full[3]["player_id"], new_full_list_player["player_id"])

                # 3) Full-list edit exceeding club_club 11-answer cap (12 players) is rejected
                ok_cap, msg_cap = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 1,
                        "field": "answer_names",
                        "current": "",
                        "correct": json.dumps([p["Name"] for p in chosen]),
                    },
                    recompile=False,
                )
                self.assertFalse(ok_cap)
                self.assertIn("maximum size (11)", msg_cap)

    def test_execute_tier2_tasks_gates_expand_pool_fixes_under_no_fix_and_dry_run(self):
        """execute_tier2_tasks records zero expand_pool fixes when fix_mode=False or dry_run=True across all 4 pool modes."""
        game_meta = {
            "player_chain": (
                1,
                "PC",
                "PC summary",
                {
                    "type": "player_chain",
                    "steps": [
                        {
                            "step_number": 2,
                            "active_clubs": ["Chelsea", "West Ham United"],
                            "valid_players": ["Frank Lampard"],
                        }
                    ],
                },
            ),
            "passport_fc": (
                2,
                "PFC",
                "PFC summary",
                {
                    "type": "passport_fc",
                    "steps": [
                        {
                            "step_number": 2,
                            "nationality": "Argentina",
                            "club": "Benfica",
                            "valid_players": ["Nicolás Otamendi"],
                        }
                    ],
                },
            ),
            "anyone_but": (
                3,
                "AB",
                "AB summary",
                {
                    "type": "anyone_but",
                    "excluded_player": "Cristiano Ronaldo",
                    "tables": [
                        {
                            "table_number": 1,
                            "label": "Played for Real Madrid",
                            "answers": ["Karim Benzema"],
                        }
                    ],
                },
            ),
            "this_and_that": (
                4,
                "TAT",
                "TAT summary",
                {
                    "type": "this_and_that",
                    "category": "club_club",
                    "statement_a": "Played for FC Barcelona",
                    "statement_b": "Played for Paris Saint-Germain",
                    "answers": ["Lionel Messi", "Neymar", "Kylian Mbappé", "Ronaldinho"],
                },
            ),
        }

        called_games = []

        def _fake_pool_ai(game_id, puzzle_num, sub_num, criteria_desc, existing_players, **kwargs):
            called_games.append(game_id)
            return {
                "status": "success",
                "consensus": True,
                "confirmed_discrepancy": True,
                "missing_added": ["Joe Cole"],
                "suggested_corrections": [],
            }

        for dry_run_flag, fix_mode_flag in ((False, False), (True, True), (True, False)):
            called_games.clear()
            v = PuzzleVerifier(fix_mode=fix_mode_flag, dry_run=dry_run_flag)
            v.all_players = [
                {"Name": "Joe Cole", "player_id": 12345, "MarketValue": 20_000_000},
            ]
            with (
                patch(
                    "scripts.verify_daily_puzzles.cross_examine_pool_with_ai",
                    side_effect=_fake_pool_ai,
                ),
                patch("scripts.verify_daily_puzzles.update_player_chain_pools") as m_pc,
                patch("scripts.verify_daily_puzzles.update_passport_fc_pools") as m_pfc,
                patch("scripts.verify_daily_puzzles.update_anyone_but_pools") as m_ab,
                patch("scripts.verify_daily_puzzles.update_this_and_that_pools") as m_tat,
            ):
                execute_tier2_tasks(
                    v,
                    game_meta,
                    max_workers=2,
                    dry_run=dry_run_flag,
                    fix_mode=fix_mode_flag,
                )
            self.assertEqual(
                set(called_games),
                {"player_chain", "passport_fc", "anyone_but", "this_and_that"},
                f"Expected _fake_pool_ai invoked for all 4 pool games, got {called_games}",
            )
            error_checks = [
                c
                for c in v.ai_checks
                if isinstance(c, dict)
                and isinstance(c.get("result"), dict)
                and c["result"].get("status") == "error"
            ]
            self.assertEqual(
                error_checks,
                [],
                f"Expected zero error statuses in v.ai_checks, got {error_checks}",
            )
            expand_fixes = [f for f in v.fixes if f["action"] == "expand_pool"]
            self.assertEqual(
                expand_fixes,
                [],
                f"Expected zero expand_pool fixes for dry_run={dry_run_flag}, fix_mode={fix_mode_flag}, got {expand_fixes}",
            )
            m_pc.assert_not_called()
            m_pfc.assert_not_called()
            m_ab.assert_not_called()
            m_tat.assert_not_called()

    def test_this_and_that_category_caps_in_audit_tier2_and_reviews(self):
        """audit_this_and_that, build_tier2_tasks, execute_tier2_tasks, and apply_approved_review_to_csv enforce category-aware caps."""
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_review_to_csv,
            build_tier2_tasks,
            execute_tier2_tasks,
        )

        # 1) audit_this_and_that includes category in meta
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        sample_tat = {
            "category": "club_club",
            "statement_a": "Played for Barcelona",
            "statement_b": "Played for Paris Saint-Germain",
            "answer_names": ["Lionel Messi", "Neymar", "Kylian Mbappé", "Ronaldinho"],
            "valid_player_ids": [28003, 68290, 342229, 3373],
            "answer_details": [],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_this_and_that", return_value=(sample_tat, {})
        ):
            _q, _s, meta = v.audit_this_and_that(1)
        self.assertEqual(meta.get("category"), "club_club")

        # 2) build_tier2_tasks & execute_tier2_tasks respect category caps (11 for trophy_club/club_club, 10 for club_nation, 9 default)
        nine_players = [f"Existing {i}" for i in range(1, 10)]
        ten_players = [f"Existing {i}" for i in range(1, 11)]
        eleven_players = [f"Existing {i}" for i in range(1, 12)]

        # At 9 answers: club_league is skipped, trophy_club/club_nation/club_club are scheduled
        for cat, should_schedule, expected_cap in (
            ("club_league", False, 9),
            ("trophy_club", True, 11),
            ("club_nation", True, 10),
            ("club_club", True, 11),
        ):
            tasks = build_tier2_tasks(
                {
                    "this_and_that": (
                        1,
                        "Q",
                        "S",
                        {
                            "type": "this_and_that",
                            "category": cat,
                            "statement_a": "A",
                            "statement_b": "B",
                            "answers": list(nine_players),
                        },
                    )
                }
            )
            if should_schedule:
                self.assertEqual(len(tasks), 1, f"Expected task for {cat} at 9 answers")
                self.assertEqual(tasks[0]["max_pool_size"], expected_cap)
            else:
                self.assertEqual(tasks, [], f"Expected skip for {cat} at 9 answers")

        # At 10 answers: club_nation skipped, trophy_club & club_club still scheduled; at 11: trophy_club & club_club skipped
        self.assertEqual(
            build_tier2_tasks(
                {
                    "this_and_that": (
                        1,
                        "Q",
                        "S",
                        {
                            "type": "this_and_that",
                            "category": "club_nation",
                            "statement_a": "A",
                            "statement_b": "B",
                            "answers": list(ten_players),
                        },
                    )
                }
            ),
            [],
        )
        self.assertEqual(
            len(
                build_tier2_tasks(
                    {
                        "this_and_that": (
                            1,
                            "Q",
                            "S",
                            {
                                "type": "this_and_that",
                                "category": "trophy_club",
                                "statement_a": "A",
                                "statement_b": "B",
                                "answers": list(ten_players),
                            },
                        )
                    }
                )
            ),
            1,
        )
        self.assertEqual(
            build_tier2_tasks(
                {
                    "this_and_that": (
                        1,
                        "Q",
                        "S",
                        {
                            "type": "this_and_that",
                            "category": "trophy_club",
                            "statement_a": "A",
                            "statement_b": "B",
                            "answers": list(eleven_players),
                        },
                    )
                }
            ),
            [],
        )
        self.assertEqual(
            len(
                build_tier2_tasks(
                    {
                        "this_and_that": (
                            1,
                            "Q",
                            "S",
                            {
                                "type": "this_and_that",
                                "category": "club_club",
                                "statement_a": "A",
                                "statement_b": "B",
                                "answers": list(ten_players),
                            },
                        )
                    }
                )
            ),
            1,
        )
        self.assertEqual(
            build_tier2_tasks(
                {
                    "this_and_that": (
                        1,
                        "Q",
                        "S",
                        {
                            "type": "this_and_that",
                            "category": "club_club",
                            "statement_a": "A",
                            "statement_b": "B",
                            "answers": list(eleven_players),
                        },
                    )
                }
            ),
            [],
        )

        # execute_tier2_tasks allows 2 additions (9 -> 11) for club_club, truncating 3rd candidate
        v_exec = PuzzleVerifier(fix_mode=True, dry_run=False)
        v_exec.all_players = [
            {"Name": "Cand One", "player_id": 9001, "MarketValue": 10_000_000},
            {"Name": "Cand Two", "player_id": 9002, "MarketValue": 10_000_000},
            {"Name": "Cand Three", "player_id": 9003, "MarketValue": 10_000_000},
        ]
        captured_tat_updates = []
        with (
            patch(
                "scripts.verify_daily_puzzles.cross_examine_pool_with_ai",
                return_value={
                    "status": "success",
                    "consensus": True,
                    "confirmed_discrepancy": True,
                    "missing_added": ["Cand One", "Cand Two", "Cand Three"],
                    "suggested_corrections": [],
                },
            ),
            patch(
                "scripts.verify_daily_puzzles.update_this_and_that_pools",
                side_effect=lambda updates, **_kw: captured_tat_updates.extend(updates) or True,
            ),
        ):
            execute_tier2_tasks(
                v_exec,
                {
                    "this_and_that": (
                        7,
                        "Q",
                        "S",
                        {
                            "type": "this_and_that",
                            "category": "club_club",
                            "statement_a": "A",
                            "statement_b": "B",
                            "answers": list(nine_players),
                        },
                    )
                },
                max_workers=1,
                dry_run=False,
                fix_mode=True,
            )
        self.assertEqual(captured_tat_updates, [(7, ["Cand One", "Cand Two"])])

        # 3) apply_approved_review_to_csv allows 9 -> 10 for trophy_club/club_nation and 10 -> 11 for club_club, rejecting above cap
        with open(os.path.join(PROJECT_ROOT, "all_players.json"), encoding="utf-8") as f:
            all_players = json.load(f)
        by_name = {p["Name"]: p for p in all_players if p.get("Name") and p.get("player_id")}
        pool_12 = [
            by_name[n]
            for n in (
                "Lionel Messi",
                "Neymar",
                "Kylian Mbappé",
                "Zlatan Ibrahimović",
                "Ronaldinho",
                "Thierry Henry",
                "Karim Benzema",
                "Luka Modrić",
                "Toni Kroos",
                "Robert Lewandowski",
                "Sergio Ramos",
                "Andrés Iniesta",
            )
        ]

        def _make_detail(p):
            return {
                "name": p["Name"],
                "player_id": p["player_id"],
                "nationality": p["Nationality"],
                "position": p["Position"],
                "market_value": p.get("MarketValue", 0),
                "detail_a": "A",
                "detail_b": "B",
                "detail_a_es": "A_es",
                "detail_b_es": "B_es",
            }

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")
            fieldnames = [
                "game_day",
                "category",
                "statement_a",
                "statement_b",
                "statement_a_es",
                "statement_b_es",
                "total_answers",
                "answer_names",
                "valid_player_ids",
                "answer_details",
            ]
            with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
                w = csv.DictWriter(f, fieldnames=fieldnames)
                w.writeheader()
                for day, cat, count in (
                    (1, "trophy_club", 9),
                    (2, "club_nation", 9),
                    (3, "club_club", 10),
                ):
                    subset = pool_12[:count]
                    w.writerow(
                        {
                            "game_day": str(day),
                            "category": cat,
                            "statement_a": "A",
                            "statement_b": "B",
                            "statement_a_es": "A_es",
                            "statement_b_es": "B_es",
                            "total_answers": str(count),
                            "answer_names": json.dumps([p["Name"] for p in subset]),
                            "valid_player_ids": json.dumps([p["player_id"] for p in subset]),
                            "answer_details": json.dumps([_make_detail(p) for p in subset]),
                        }
                    )

            def _fake_load(pnum):
                with open(tmp_csv, encoding="utf-8") as f:
                    for r in csv.DictReader(f):
                        if int(r["game_day"]) == pnum:
                            names = json.loads(r["answer_names"])
                            return {
                                "category": r["category"],
                                "statement_a": r["statement_a"],
                                "statement_b": r["statement_b"],
                                "total_answers": len(names),
                                "answer_names": names,
                                "valid_player_ids": json.loads(r["valid_player_ids"]),
                                "answer_details": json.loads(r["answer_details"]),
                            }, {}
                return None, None

            patched_schemas = dict(GAME_CSV_SCHEMAS)
            patched_schemas["this_and_that"] = dict(GAME_CSV_SCHEMAS["this_and_that"])
            patched_schemas["this_and_that"]["csv_resolver"] = lambda _pnum: tmp_csv
            with (
                patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
                patch("scripts.verify_daily_puzzles.load_this_and_that", side_effect=_fake_load),
            ):
                # trophy_club: 9 -> 10 -> 11 succeeds, 11 -> 12 fails
                ok_tc10, msg_tc10 = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 1,
                        "field": "answer_names",
                        "current": "",
                        "correct": pool_12[9]["Name"],
                    },
                    recompile=False,
                )
                self.assertTrue(ok_tc10, msg_tc10)
                ok_tc11, msg_tc11 = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 1,
                        "field": "answer_names",
                        "current": "",
                        "correct": pool_12[10]["Name"],
                    },
                    recompile=False,
                )
                self.assertTrue(ok_tc11, msg_tc11)
                ok_tc12, msg_tc12 = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 1,
                        "field": "answer_names",
                        "current": "",
                        "correct": pool_12[11]["Name"],
                    },
                    recompile=False,
                )
                self.assertFalse(ok_tc12)
                self.assertIn("maximum size (11)", msg_tc12)

                # club_nation: 9 -> 10 succeeds, 10 -> 11 fails
                ok_cn10, msg_cn10 = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 2,
                        "field": "answer_names",
                        "current": "",
                        "correct": pool_12[9]["Name"],
                    },
                    recompile=False,
                )
                self.assertTrue(ok_cn10, msg_cn10)
                ok_cn11, msg_cn11 = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 2,
                        "field": "answer_names",
                        "current": "",
                        "correct": pool_12[10]["Name"],
                    },
                    recompile=False,
                )
                self.assertFalse(ok_cn11)
                self.assertIn("maximum size (10)", msg_cn11)

                # club_club: 10 -> 11 succeeds, 11 -> 12 fails
                ok_cc11, msg_cc11 = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 3,
                        "field": "answer_names",
                        "current": "",
                        "correct": pool_12[10]["Name"],
                    },
                    recompile=False,
                )
                self.assertTrue(ok_cc11, msg_cc11)
                ok_cc12, msg_cc12 = apply_approved_review_to_csv(
                    {
                        "gameId": "this_and_that",
                        "puzzleNum": 3,
                        "field": "answer_names",
                        "current": "",
                        "correct": pool_12[11]["Name"],
                    },
                    recompile=False,
                )
                self.assertFalse(ok_cc12)
                self.assertIn("maximum size (11)", msg_cc12)

    def test_main_emits_ai_outage_and_exits_nonzero_with_fail_on_ai_outage(self):
        """verify_daily_puzzles.main() handles AI_OUTAGE, AI_DEGRADED, thresholds, report fields, and webhook summary counts."""
        import io
        from contextlib import redirect_stderr, redirect_stdout
        import scripts.verify_daily_puzzles as vdp

        def _run_main(
            argv,
            gemini_key="",
            fake_ai_checks=None,
            deterministic_errors=0,
            work_dir=None,
        ):
            buf = io.StringIO()
            err_buf = io.StringIO()
            exited_code = None
            webhook_calls = []

            def _fake_deterministic(self_verifier, game_id, puzzle_num):
                for idx in range(deterministic_errors):
                    self_verifier.log_issue(
                        game_id, puzzle_num, "ERROR", f"Deterministic error #{idx + 1}"
                    )
                return ("Q", "S", {"type": "top_transfers"})

            def _fake_tier2(verifier, _game_meta, **_kwargs):
                for item in fake_ai_checks or []:
                    verifier.ai_checks.append(item)

            def _fake_webhook(**kwargs):
                webhook_calls.append(kwargs)
                return True

            orig_cwd = os.getcwd()
            try:
                if work_dir is not None:
                    os.chdir(work_dir)
                with (
                    patch.object(sys, "argv", ["verify_daily_puzzles.py"] + argv),
                    patch.object(vdp, "GAMES_JSON", os.path.join(orig_cwd, "games.json")),
                    patch.object(vdp, "verify_nationality_taxonomy", return_value=[]),
                    patch.object(vdp.PuzzleVerifier, "audit_supporting_datasets", return_value=0),
                    patch.object(vdp, "get_gemini_api_key", return_value=gemini_key),
                    patch.object(
                        vdp.PuzzleVerifier,
                        "run_deterministic_audit",
                        new=_fake_deterministic,
                    ),
                    patch.object(vdp.PuzzleVerifier, "save_fixes", return_value=0),
                    patch.object(vdp, "execute_tier2_tasks", side_effect=_fake_tier2),
                    patch.object(vdp, "send_webhook_report", side_effect=_fake_webhook),
                    redirect_stdout(buf),
                    redirect_stderr(err_buf),
                ):
                    try:
                        vdp.main()
                    except SystemExit as exc:
                        exited_code = exc.code
            finally:
                if work_dir is not None:
                    os.chdir(orig_cwd)
            return buf.getvalue(), err_buf.getvalue(), exited_code, webhook_calls

        # Case 1: Missing GEMINI_API_KEY + --fail-on-ai-outage -> AI_OUTAGE + exit 1
        out_missing, _err, code_missing, _wh = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--dry-run",
                "--no-report-sheet",
                "--fail-on-ai-outage",
            ],
            gemini_key="",
        )
        self.assertIn("VERIFICATION SUMMARY: AI_OUTAGE", out_missing)
        self.assertNotIn("VERIFICATION SUMMARY: PASS", out_missing)
        self.assertEqual(code_missing, 1)

        # Case 2: 100% of ai_checks return error/skipped (54/54) + --fail-on-ai-outage -> AI_OUTAGE + exit 1
        out_all_err, _err, code_all_err, _wh = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--dry-run",
                "--no-report-sheet",
                "--fail-on-ai-outage",
            ],
            gemini_key="DUMMY_KEY",
            fake_ai_checks=[
                {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "error"}}
                for _ in range(53)
            ]
            + [{"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "skipped"}}],
        )
        self.assertIn("VERIFICATION SUMMARY: AI_OUTAGE", out_all_err)
        self.assertNotIn("VERIFICATION SUMMARY: PASS", out_all_err)
        self.assertEqual(code_all_err, 1)

        # Case 3: Partial outage (53 errors + 1 success across 54 checks = 98.15%) ->
        # AI_DEGRADED, local report fields populated, webhook summary includes counts, exit 1
        tmpdir = tempfile.mkdtemp(prefix="test_ai_degraded_report_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        checks_53_of_54 = [
            {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "error"}}
            for _ in range(53)
        ] + [{"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "success"}}]
        out_degraded, _err, code_degraded, wh_degraded = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--report-sheet",
                "--fail-on-ai-outage",
            ],
            gemini_key="DUMMY_KEY",
            fake_ai_checks=checks_53_of_54,
            work_dir=tmpdir,
        )
        self.assertIn("VERIFICATION SUMMARY: AI_DEGRADED", out_degraded)
        self.assertNotIn("VERIFICATION SUMMARY: PASS", out_degraded)
        self.assertEqual(code_degraded, 1)

        report_files = [
            f for f in os.listdir(os.path.join(tmpdir, "reports")) if f.endswith(".json")
        ]
        self.assertEqual(len(report_files), 1)
        with open(os.path.join(tmpdir, "reports", report_files[0]), encoding="utf-8") as rf:
            report_json = json.load(rf)
        self.assertEqual(report_json.get("status"), "AI_DEGRADED")
        self.assertFalse(report_json.get("aiOutage"))
        self.assertTrue(report_json.get("aiDegraded"))
        self.assertEqual(report_json.get("aiFailureRate"), 0.9815)
        self.assertEqual(report_json.get("aiOutageThreshold"), 0.5)
        self.assertEqual(report_json.get("aiErrorCount"), 53)
        self.assertEqual(report_json.get("aiSkippedCount"), 0)

        self.assertEqual(len(wh_degraded), 1)
        self.assertEqual(wh_degraded[0]["status"], "AI_DEGRADED")
        self.assertIn("AI Checks: 54 (53 errors, 0 skipped)", wh_degraded[0]["summary"])

        # Case 4: Boundary partial outage (1 error + 1 success = 50% >= 0.5) -> AI_DEGRADED + exit 1
        out_boundary, _err, code_boundary, _wh = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--dry-run",
                "--no-report-sheet",
                "--fail-on-ai-outage",
            ],
            gemini_key="DUMMY_KEY",
            fake_ai_checks=[
                {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "error"}},
                {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "success"}},
            ],
        )
        self.assertIn("VERIFICATION SUMMARY: AI_DEGRADED", out_boundary)
        self.assertEqual(code_boundary, 1)

        # Case 5: Transient error below default 0.5 threshold (1 error + 3 successes = 25%) ->
        # PASS + exit None (0) + webhook summary includes error/skip counts
        checks_1_of_4 = [
            {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "error"}},
            {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "success"}},
            {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "success"}},
            {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "success"}},
        ]
        out_transient, _err, code_transient, wh_transient = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--dry-run",
                "--report-sheet",
                "--fail-on-ai-outage",
            ],
            gemini_key="DUMMY_KEY",
            fake_ai_checks=checks_1_of_4,
        )
        self.assertIn("VERIFICATION SUMMARY: PASS", out_transient)
        self.assertIsNone(code_transient)
        self.assertEqual(len(wh_transient), 1)
        self.assertEqual(wh_transient[0]["status"], "PASS")
        self.assertIn("AI Checks: 4 (1 errors, 0 skipped)", wh_transient[0]["summary"])

        # Case 6: Custom --ai-outage-threshold 0.25 makes 1/4 (25%) trigger AI_DEGRADED + exit 1
        out_strict, _err, code_strict, _wh = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--dry-run",
                "--no-report-sheet",
                "--fail-on-ai-outage",
                "--ai-outage-threshold",
                "0.25",
            ],
            gemini_key="DUMMY_KEY",
            fake_ai_checks=checks_1_of_4,
        )
        self.assertIn("VERIFICATION SUMMARY: AI_DEGRADED", out_strict)
        self.assertEqual(code_strict, 1)

        # Case 7: Custom --ai-outage-threshold 0.75 lets 1/2 (50%) stay PASS + exit 0
        out_relaxed, _err, code_relaxed, _wh = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--dry-run",
                "--no-report-sheet",
                "--fail-on-ai-outage",
                "--ai-outage-threshold",
                "0.75",
            ],
            gemini_key="DUMMY_KEY",
            fake_ai_checks=[
                {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "skipped"}},
                {"game_id": "top_transfers", "puzzle_num": 1, "result": {"status": "success"}},
            ],
        )
        self.assertIn("VERIFICATION SUMMARY: PASS", out_relaxed)
        self.assertIsNone(code_relaxed)

        # Case 8: --exit-zero suppresses non-zero exit even when AI_DEGRADED + --fail-on-ai-outage
        out_exit_zero, _err, code_exit_zero, _wh = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--dry-run",
                "--no-report-sheet",
                "--fail-on-ai-outage",
                "--exit-zero",
            ],
            gemini_key="DUMMY_KEY",
            fake_ai_checks=checks_53_of_54,
        )
        self.assertIn("VERIFICATION SUMMARY: AI_DEGRADED", out_exit_zero)
        self.assertIsNone(code_exit_zero)

        # Case 9: Deterministic error takes highest priority (FAIL) even during AI_DEGRADED
        out_det_err, _err, code_det_err, _wh = _run_main(
            [
                "--game",
                "top_transfers",
                "--puzzle",
                "1",
                "--no-fix",
                "--dry-run",
                "--no-report-sheet",
                "--fail-on-ai-outage",
            ],
            gemini_key="DUMMY_KEY",
            fake_ai_checks=checks_53_of_54,
            deterministic_errors=1,
        )
        self.assertIn("VERIFICATION SUMMARY: FAIL", out_det_err)
        self.assertEqual(code_det_err, 1)

        # Case 10: Invalid --ai-outage-threshold values fail cleanly via argparse (exit code 2)
        for bad_val in ("0", "0.0", "-0.1", "1.1", "nan", "inf", "abc"):
            _out_bad, err_bad, code_bad, _wh = _run_main(
                [
                    "--game",
                    "top_transfers",
                    "--puzzle",
                    "1",
                    "--no-fix",
                    "--dry-run",
                    "--no-report-sheet",
                    "--ai-outage-threshold",
                    bad_val,
                ],
                gemini_key="DUMMY_KEY",
            )
            self.assertEqual(code_bad, 2, f"Expected argparse exit 2 for {bad_val!r}")
            self.assertIn("--ai-outage-threshold", err_bad)

    def test_top_transfers_tied_cutoff_override_survives_and_protected_cutoff_rejects_cleanly(self):
        from fetch_daily import load_top_transfers
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_override_to_csv,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_tt_tied_cutoff_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
        tt_csv = os.path.join(tmpdir, "daily_transfer_games.csv")

        with open("daily_transfer_games.csv", encoding="utf-8") as src:
            reader = csv.DictReader(src)
            tt_fields = list(reader.fieldnames or [])
            tt_day1 = [r for r in reader if r.get("game_day") == "1"]
        self.assertEqual(len(tt_day1), 10)
        cutoff_fee = min(float(r["transfer_fee"]) for r in tt_day1)

        with open(tt_csv, "w", encoding="utf-8", newline="") as dst:
            w = csv.DictWriter(dst, fieldnames=tt_fields)
            w.writeheader()
            w.writerows(tt_day1)

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["top_transfers"] = {"csv_resolver": lambda _p: tt_csv}

        def _read_rows(path):
            with open(path, encoding="utf-8") as f:
                return list(csv.DictReader(f))

        def _read_bytes(path):
            with open(path, "rb") as f:
                return f.read()

        def _load_tt_tmp(puzzle_num, **kwargs):
            with patch(
                "fetch_daily._get_csv_row_index",
                side_effect=lambda _p: {"rows_by_day": {1: _read_rows(tt_csv)}},
            ):
                return load_top_transfers(puzzle_num, **kwargs)

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_top_transfers", side_effect=_load_tt_tmp),
            patch.object(PuzzleVerifier, "audit_cross_csv_transfer_club_names", return_value=0),
        ):
            # 1) Tied at 10th-place cutoff against a non-override row: must survive and commit
            ok1, msg1 = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Kylian Mbappé",
                    "player_id": "342229",
                    "fee_amount": cutoff_fee,
                    "from_club": "PSG",
                    "year": "2023",
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok1, msg1)
            updated_rows = _read_rows(tt_csv)
            self.assertEqual(len(updated_rows), 10)
            self.assertTrue(
                any(r["player_id"] == "342229" for r in updated_rows),
                f"Expected tied-at-cutoff override 342229 in trimmed rows: {updated_rows}",
            )
            with open(ledger_path, encoding="utf-8") as lf:
                ledger_after_1 = json.load(lf)
            self.assertEqual(len(ledger_after_1["entries"]), 1)

            # 2) Second tied-at-cutoff override when the tied 10th slot is already a protected override:
            #    must reject cleanly without mutating CSV or writing a bogus ledger entry
            csv_bytes_before = _read_bytes(tt_csv)
            ledger_bytes_before = _read_bytes(ledger_path)
            ok2, msg2 = apply_approved_override_to_csv(
                {
                    "gameId": "top_transfers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Erling Haaland",
                    "player_id": "418560",
                    "fee_amount": cutoff_fee,
                    "from_club": "Borussia Dortmund",
                    "year": "2023",
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertFalse(ok2, f"Expected rejection when tied cutoff slot is protected: {msg2}")
            self.assertIn("did not survive", msg2)
            self.assertEqual(_read_bytes(tt_csv), csv_bytes_before)
            self.assertEqual(_read_bytes(ledger_path), ledger_bytes_before)

    def test_top_scorers_tied_cutoff_override_survives_and_protected_cutoff_rejects_cleanly(self):
        from fetch_daily import load_top_scorers
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_override_to_csv,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_ts_tied_cutoff_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
        ts_csv = os.path.join(tmpdir, "daily_scorers_games.csv")

        with open("daily_scorers_games.csv", encoding="utf-8") as src:
            reader = csv.DictReader(src)
            ts_fields = list(reader.fieldnames or [])
            ts_day1 = [dict(r) for r in reader if r.get("game_day") == "1"]
        self.assertEqual(len(ts_day1), 10)
        # Ensure a single non-override row holds the 10th-place cutoff so the second tied
        # override tests rejection when all tied cutoff slots are already protected overrides.
        ts_day1.sort(key=lambda r: int(r["goals"]), reverse=True)
        cutoff_goals = int(ts_day1[-1]["goals"])
        for row in ts_day1[:-1]:
            if int(row["goals"]) <= cutoff_goals:
                row["goals"] = str(cutoff_goals + 1)

        with open(ts_csv, "w", encoding="utf-8", newline="") as dst:
            w = csv.DictWriter(dst, fieldnames=ts_fields)
            w.writeheader()
            w.writerows(ts_day1)

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["top_scorers"] = {"csv_resolver": lambda _p: ts_csv}

        def _read_rows(path):
            with open(path, encoding="utf-8") as f:
                return list(csv.DictReader(f))

        def _read_bytes(path):
            with open(path, "rb") as f:
                return f.read()

        def _load_ts_tmp(puzzle_num, **kwargs):
            with patch(
                "fetch_daily._get_csv_row_index",
                side_effect=lambda _p: {"rows_by_day": {1: _read_rows(ts_csv)}},
            ):
                return load_top_scorers(puzzle_num, **kwargs)

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_top_scorers", side_effect=_load_ts_tmp),
        ):
            # 1) Tied at 10th-place cutoff against a non-override row: must survive and commit
            ok1, msg1 = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Kylian Mbappé",
                    "player_id": "342229",
                    "goals": cutoff_goals,
                    "appearances": 25,
                    "club": "Paris Saint-Germain",
                    "nationality": "France",
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertTrue(ok1, msg1)
            updated_rows = _read_rows(ts_csv)
            self.assertEqual(len(updated_rows), 10)
            self.assertTrue(
                any(r["player_id"] == "342229" for r in updated_rows),
                f"Expected tied-at-cutoff scorer 342229 in trimmed rows: {updated_rows}",
            )
            with open(ledger_path, encoding="utf-8") as lf:
                ledger_after_1 = json.load(lf)
            self.assertEqual(len(ledger_after_1["entries"]), 1)

            # 2) Second tied-at-cutoff override when the tied 10th slot is already a protected override:
            #    must reject cleanly without mutating CSV or writing a bogus ledger entry
            csv_bytes_before = _read_bytes(ts_csv)
            ledger_bytes_before = _read_bytes(ledger_path)
            ok2, msg2 = apply_approved_override_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Erling Haaland",
                    "player_id": "418560",
                    "goals": cutoff_goals,
                    "appearances": 25,
                    "club": "Manchester City",
                    "nationality": "Norway",
                },
                recompile=False,
                ledger_path=ledger_path,
            )
            self.assertFalse(ok2, f"Expected rejection when tied cutoff slot is protected: {msg2}")
            self.assertIn("did not survive", msg2)
            self.assertEqual(_read_bytes(ts_csv), csv_bytes_before)
            self.assertEqual(_read_bytes(ledger_path), ledger_bytes_before)

    def test_this_and_that_distinct_id_homonym_override_passes_revalidation(self):
        from fetch_daily import load_this_and_that
        from scripts.verify_daily_puzzles import (
            GAME_CSV_SCHEMAS,
            apply_approved_override_to_csv,
        )

        tmpdir = tempfile.mkdtemp(prefix="test_tat_homonym_override_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        ledger_path = os.path.join(tmpdir, "approved_override_ledger.json")
        tat_csv = os.path.join(tmpdir, "daily_this_and_that_games.csv")

        with open("daily_this_and_that_games.csv", encoding="utf-8") as src:
            tat_fields = list(csv.DictReader(src).fieldnames or [])

        seed_players = [
            ("Danilo", 145707, "Brazil", "Defender", 80000000),
            ("Kylian Mbappé", 342229, "France", "Attack", 180000000),
            ("Erling Haaland", 418560, "Norway", "Attack", 200000000),
            ("Harry Kane", 132098, "England", "Attack", 100000000),
        ]
        # Align market values with all_players.json so metadata checks stay strictly accurate
        with open("all_players.json", encoding="utf-8") as pf:
            by_id = {str(p.get("player_id")): p for p in json.load(pf) if isinstance(p, dict)}
        from scripts.enrich_player_market_values import to_macro_pos as _to_macro_pos

        answer_names = []
        valid_player_ids = []
        answer_details = []
        for pname, pid, fallback_nat, fallback_pos, fallback_mv in seed_players:
            rec = by_id.get(str(pid), {})
            answer_names.append(rec.get("Name") or pname)
            valid_player_ids.append(pid)
            raw_pos = str(rec.get("Position") or fallback_pos).strip()
            macro_pos = _to_macro_pos(raw_pos)
            answer_details.append(
                {
                    "name": rec.get("Name") or pname,
                    "player_id": pid,
                    "nationality": rec.get("Nationality") or fallback_nat,
                    "position": macro_pos if macro_pos and macro_pos != "Player" else raw_pos,
                    "market_value": int(rec.get("MarketValue") or fallback_mv),
                    "detail_a": "Played in Europe",
                    "detail_b": "Scored in a domestic league",
                    "detail_a_es": "Jugó en Europa",
                    "detail_b_es": "Marcó en una liga nacional",
                }
            )

        with open(tat_csv, "w", encoding="utf-8", newline="") as dst:
            w = csv.DictWriter(dst, fieldnames=tat_fields)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "category": "club_club",
                    "statement_a": "Played in Europe",
                    "statement_b": "Scored in a domestic league",
                    "statement_a_es": "Jugó en Europa",
                    "statement_b_es": "Marcó en una liga nacional",
                    "total_answers": str(len(answer_names)),
                    "answer_names": json.dumps(answer_names, ensure_ascii=False),
                    "valid_player_ids": json.dumps(valid_player_ids, ensure_ascii=False),
                    "answer_details": json.dumps(answer_details, ensure_ascii=False),
                }
            )

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["this_and_that"] = {"csv_resolver": lambda _p: tat_csv}

        def _load_tat_tmp(puzzle_num, **kwargs):
            def _read_tat(_p):
                with open(tat_csv, encoding="utf-8") as f:
                    return {"rows_by_day": {1: list(csv.DictReader(f))}}

            with patch("fetch_daily._get_csv_row_index", side_effect=_read_tat):
                return load_this_and_that(puzzle_num, **kwargs)

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch("scripts.verify_daily_puzzles.load_this_and_that", side_effect=_load_tat_tmp),
        ):
            ok, msg = apply_approved_override_to_csv(
                {
                    "gameId": "this_and_that",
                    "puzzleNum": 1,
                    "puzzleId": "1",
                    "player_name": "Danilo",
                    "player_id": "808509",
                },
                recompile=False,
                ledger_path=ledger_path,
            )

        self.assertTrue(ok, f"Distinct-ID homonym override should pass re-validation: {msg}")
        with open(tat_csv, encoding="utf-8") as f:
            row = next(csv.DictReader(f))
        self.assertEqual(json.loads(row["answer_names"]).count("Danilo"), 2)
        self.assertEqual(
            json.loads(row["valid_player_ids"]), [145707, 342229, 418560, 132098, 808509]
        )
        with open(ledger_path, encoding="utf-8") as lf:
            ledger = json.load(lf)
        self.assertEqual(len(ledger["entries"]), 1)
        self.assertEqual(ledger["entries"][0]["player_id"], "808509")

    def test_audit_this_and_that_id_aware_duplicate_detection(self):
        base_data = {
            "category": "club_club",
            "statement_a": "Played in Europe",
            "statement_b": "Scored in a domestic league",
            "statement_a_es": "Jugó en Europa",
            "statement_b_es": "Marcó en una liga nacional",
            "answer_details": [],
        }

        def _audit(answers, valid_ids):
            payload = dict(base_data, answer_names=answers, valid_player_ids=valid_ids)
            v = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
            with patch(
                "scripts.verify_daily_puzzles.load_this_and_that",
                return_value=(payload, 1),
            ):
                v.audit_this_and_that(1)
            return [i["message"] for i in v.issues if i["severity"] == "ERROR"]

        # 1) Distinct valid catalog IDs sharing a normalized name -> allowed
        errs_ok = _audit(
            ["Danilo", "Danilo", "Kylian Mbappé", "Erling Haaland"],
            [145707, 808509, 342229, 418560],
        )
        self.assertFalse(
            any("Duplicate" in m for m in errs_ok),
            f"Distinct-ID homonyms should not trigger duplicate errors: {errs_ok}",
        )

        # 2) Identical player_id repeated (same name) -> ERROR
        errs_same_id = _audit(
            ["Danilo", "Danilo", "Kylian Mbappé", "Erling Haaland"],
            [145707, 145707, 342229, 418560],
        )
        self.assertTrue(
            any("Duplicate player_id '145707'" in m for m in errs_same_id),
            errs_same_id,
        )

        # 3) Identical player_id repeated (different display name) -> ERROR
        errs_same_id_diff_name = _audit(
            ["Danilo", "Danilo Luiz", "Kylian Mbappé", "Erling Haaland"],
            [145707, 145707, 342229, 418560],
        )
        self.assertTrue(
            any("Duplicate player_id '145707'" in m for m in errs_same_id_diff_name),
            errs_same_id_diff_name,
        )

        # 4) Duplicate normalized name with missing/None player_id -> ERROR
        errs_missing_id = _audit(
            ["Danilo", "Danilo", "Kylian Mbappé", "Erling Haaland"],
            [145707, None, 342229, 418560],
        )
        self.assertTrue(
            any("Duplicate answer 'Danilo'" in m for m in errs_missing_id),
            errs_missing_id,
        )

        # 5) Duplicate normalized name with unknown catalog player_id -> ERROR
        errs_unknown_id = _audit(
            ["Danilo", "Danilo", "Kylian Mbappé", "Erling Haaland"],
            [145707, 999999999, 342229, 418560],
        )
        self.assertTrue(
            any("Duplicate answer 'Danilo'" in m for m in errs_unknown_id),
            errs_unknown_id,
        )


class TestHistoricalClubsAndLinemUpMarketValueGates(unittest.TestCase):
    """Regression tests for historical_careers club mapping and Lin'em Up market_value Tier 1 gates."""

    def test_audit_supporting_datasets_flags_unmapped_historical_careers_club(self):
        """Unmapped club names in historical_careers.json must fail Tier 1 audit_supporting_datasets."""
        with tempfile.TemporaryDirectory() as tmpdir:
            repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)
            os.symlink(
                os.path.join(repo_root, "data", "nationality_taxonomy.json"),
                os.path.join(tmpdir, "data", "nationality_taxonomy.json"),
            )
            careers = {
                "Lionel Messi": {
                    "player_id": 28003,
                    "nationality": "Argentina",
                    "clubs": ["Barcelona", "Nonexistent Phantom FC 1899"],
                }
            }
            with open(os.path.join(tmpdir, "historical_careers.json"), "w", encoding="utf-8") as f:
                json.dump(careers, f)

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.audit_supporting_datasets(root_dir=tmpdir)

            errors = [
                i
                for i in verifier.issues
                if i["severity"] == "ERROR" and i["game_id"] == "historical_careers"
            ]
            self.assertTrue(
                any("Nonexistent Phantom FC 1899" in i["message"] for i in errors),
                f"Expected unmapped club ERROR in historical_careers, got: {errors}",
            )

    def test_audit_linem_up_rejects_zero_negative_non_numeric_and_null_with_verified_peak(self):
        """audit_linem_up must reject 0/negative/non-numeric market_value and null when a verified peak exists."""
        valid_slot = {
            "player_id": 28003,
            "player_name": "Lionel Messi",
            "autocomplete_name": "Lionel Messi",
            "position": "RW",
            "nationality": "Argentina",
            "market_value": 180000000.0,
            "is_hidden": False,
        }
        zero_slot = dict(
            valid_slot,
            player_id=606119,
            player_name="Phil Harres",
            autocomplete_name="Phil Harres",
            nationality="Germany",
            market_value=0.0,
        )
        negative_slot = dict(valid_slot, market_value=-5000000.0)
        non_numeric_slot = dict(valid_slot, market_value="50m")
        null_with_peak_slot = dict(valid_slot, market_value=None)
        null_unverified_slot = dict(
            valid_slot,
            player_id=606119,
            player_name="Phil Harres",
            autocomplete_name="Phil Harres",
            nationality="Germany",
            market_value=None,
        )

        fake_game = {
            "home_club_name": "Real Madrid",
            "away_club_name": "Barcelona",
            "home_hidden_players": ["Lionel Messi", "Lionel Messi", "Lionel Messi"],
            "away_hidden_players": ["Lionel Messi", "Lionel Messi", "Lionel Messi"],
            "home_lineup": [
                zero_slot,
                negative_slot,
                non_numeric_slot,
                null_with_peak_slot,
                null_unverified_slot,
            ]
            + [dict(valid_slot) for _ in range(6)],
            "away_lineup": [dict(valid_slot) for _ in range(11)],
        }

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        with (
            patch(
                "scripts.verify_daily_puzzles.load_linem_up", return_value=(fake_game, "synthetic")
            ),
            patch.object(verifier, "_load_peak_market_values", return_value={"28003": 180000000.0}),
        ):
            verifier.audit_linem_up(184)

        mv_errors = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "ERROR"
            and i["game_id"] == "linem_up"
            and "market_value" in i["message"]
        ]
        self.assertTrue(
            any("non-positive market_value=0.0" in m for m in mv_errors),
            f"Expected market_value=0.0 error, got: {mv_errors}",
        )
        self.assertTrue(
            any("non-positive market_value=-5000000.0" in m for m in mv_errors),
            f"Expected negative market_value error, got: {mv_errors}",
        )
        self.assertTrue(
            any("invalid non-numeric market_value='50m'" in m for m in mv_errors),
            f"Expected non-numeric market_value error, got: {mv_errors}",
        )
        self.assertTrue(
            any(
                "market_value is null despite verified peak_market_value=180000000.0" in m
                for m in mv_errors
            ),
            f"Expected null-with-verified-peak error, got: {mv_errors}",
        )
        # Unverified null (entry #5, Phil Harres without peak entry) must NOT trigger an error
        self.assertFalse(
            any("entry #5" in m for m in mv_errors),
            f"Unverified null market_value should be allowed, got: {mv_errors}",
        )

    def test_world_cup_linem_up_rejects_null_with_verified_peak_and_keeps_unverified_null_valid(
        self,
    ):
        """_audit_world_cup_linem_up_matches must reject null when peak_mv_map has a peak, while allowing unprofiled null."""
        matches = [
            {
                "clash_name": "Argentina vs France",
                "date": "2022-12-18",
                "home_club_crest": "assets/badges/argentina.png",
                "away_club_crest": "assets/badges/france.png",
                "home_lineup": [
                    {
                        "player_id": 28003,
                        "player_name": "Lionel Messi",
                        "autocomplete_name": "Lionel Messi",
                        "market_value": None,
                    }
                ],
                "away_lineup": [
                    {
                        "player_id": 5775,
                        "player_name": "Fabio Cannavaro",
                        "autocomplete_name": "Fabio Cannavaro",
                        "market_value": None,
                    },
                    {
                        "player_id": 5813,
                        "player_name": "Gennaro Gattuso",
                        "autocomplete_name": "Gennaro Gattuso",
                        "market_value": 80000000,
                    },
                ],
            }
        ]
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier._audit_world_cup_linem_up_matches(
            matches,
            peak_mv_map={"28003": 180000000.0},
        )
        mv_errors = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "ERROR"
            and i["game_id"] == "world_cup_linem_up"
            and "market_value" in i["message"]
        ]
        self.assertTrue(
            any(
                "28003" in m
                and "market_value is null despite verified peak_market_value=180000000.0" in m
                for m in mv_errors
            ),
            f"Expected null-with-verified-peak error for 28003, got: {mv_errors}",
        )
        self.assertFalse(
            any("5775" in m for m in mv_errors),
            f"Unprofiled legend 5775 with market_value=null should remain valid, got: {mv_errors}",
        )
        self.assertTrue(
            any("5813" in m and "unprofiled synthetic legend-tier" in m for m in mv_errors),
            f"Unprofiled synthetic threshold guard should remain active for 5813, got: {mv_errors}",
        )

    def test_audit_supporting_datasets_flags_martj42_silent_drop_nationality_and_rate(self):
        """Tier 1 audit_supporting_datasets flags 100%-dropped nationalities (>=5 scorers) and silent-drop rate regressions."""
        # 1. Committed dataset must pass with zero silent-drop errors
        real_verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        real_verifier.audit_supporting_datasets(root_dir=PROJECT_ROOT)
        real_drop_errors = [
            i["message"]
            for i in real_verifier.issues
            if i["severity"] == "ERROR"
            and i["game_id"] == "player_career_stats_summary"
            and (
                "100% all-zero international tournament breakdowns" in i["message"]
                or "silent-drop rate" in i["message"]
            )
        ]
        self.assertEqual(
            real_drop_errors,
            [],
            f"Committed summary failed silent-drop guard: {real_drop_errors}",
        )

        # 2. Synthetic fixture: 5 Irish scorers with all-zero tournament breakdowns must fail Tier 1
        with tempfile.TemporaryDirectory() as tmpdir:
            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)
            shutil.copy2(
                os.path.join(PROJECT_ROOT, "data", "nationality_taxonomy.json"),
                os.path.join(data_dir, "nationality_taxonomy.json"),
            )
            all_players = []
            profiles = {}
            for idx in range(1, 6):
                pid = 70000 + idx
                name = f"Irish Scorer {idx}"
                all_players.append({"player_id": pid, "Name": name, "Nationality": "Ireland"})
                profiles[str(pid)] = {
                    "player_id": pid,
                    "name": name,
                    "nationality": "Ireland",
                    "image_url": f"https://img.a.transfermarkt.technology/portrait/header/{pid}-1700000000.jpg?lm=1",
                    "club": {
                        "appearances": 150,
                        "goals": 40,
                        "assists": 15,
                        "distinct_clubs_count": 1,
                        "primary_club": "Arsenal",
                        "clubs": ["Arsenal"],
                    },
                    "international": {
                        "caps": 40,
                        "goals": 10,
                        "world_cup_goals": 0,
                        "euro_goals": 0,
                        "copa_america_goals": 0,
                        "qualifier_goals": 0,
                        "friendly_goals": 0,
                        "penalties_scored": 0,
                    },
                    "overall": {
                        "total_appearances": 190,
                        "total_goals": 50,
                        "total_assists": 15,
                        "total_ga": 65,
                    },
                }
            with open(os.path.join(tmpdir, "all_players.json"), "w", encoding="utf-8") as f:
                json.dump(all_players, f)
            with open(
                os.path.join(data_dir, "player_career_stats_summary.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(
                    {"as_of_date": "2026-06-30", "count": len(profiles), "profiles": profiles},
                    f,
                )

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.audit_supporting_datasets(root_dir=tmpdir)
            errs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    "nationality 'Ireland' has 100% all-zero international tournament breakdowns (5/5"
                    in m
                    for m in errs
                ),
                f"Expected 100%-dropped Ireland error, got: {errs}",
            )

        # 3. Synthetic fixture: 20 scorers (4 per nation) with 4/20 (20%) silent drops must fail rate ceiling
        with tempfile.TemporaryDirectory() as tmpdir:
            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)
            shutil.copy2(
                os.path.join(PROJECT_ROOT, "data", "nationality_taxonomy.json"),
                os.path.join(data_dir, "nationality_taxonomy.json"),
            )
            nations = ["Spain", "France", "Germany", "Italy", "Brazil"]
            all_players = []
            profiles = {}
            pid_seq = 80000
            for nat in nations:
                for idx in range(4):
                    pid_seq += 1
                    name = f"{nat} Scorer {idx}"
                    all_players.append({"player_id": pid_seq, "Name": name, "Nationality": nat})
                    is_dropped = idx == 0 and nat != "Brazil"  # 4/20 = 20% > 12.5%
                    profiles[str(pid_seq)] = {
                        "player_id": pid_seq,
                        "name": name,
                        "nationality": nat,
                        "image_url": f"https://img.a.transfermarkt.technology/portrait/header/{pid_seq}-1700000000.jpg?lm=1",
                        "club": {
                            "appearances": 150,
                            "goals": 40,
                            "assists": 15,
                            "distinct_clubs_count": 1,
                            "primary_club": "Arsenal",
                            "clubs": ["Arsenal"],
                        },
                        "international": {
                            "caps": 40,
                            "goals": 10,
                            "world_cup_goals": 0 if is_dropped else 2,
                            "euro_goals": 0,
                            "copa_america_goals": 0,
                            "qualifier_goals": 0 if is_dropped else 5,
                            "friendly_goals": 0,
                            "penalties_scored": 0,
                        },
                        "overall": {
                            "total_appearances": 190,
                            "total_goals": 50,
                            "total_assists": 15,
                            "total_ga": 65,
                        },
                    }
            with open(os.path.join(tmpdir, "all_players.json"), "w", encoding="utf-8") as f:
                json.dump(all_players, f)
            with open(
                os.path.join(data_dir, "player_career_stats_summary.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(
                    {"as_of_date": "2026-06-30", "count": len(profiles), "profiles": profiles},
                    f,
                )

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.audit_supporting_datasets(root_dir=tmpdir)
            errs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    "international tournament silent-drop rate 20.0% (4/20" in m
                    and "exceeds regression ceiling" in m
                    for m in errs
                ),
                f"Expected silent-drop rate ceiling error, got: {errs}",
            )

    def test_audit_master_entities_rejects_raw_id_disambiguator_and_hc_metadata_mismatch(self):
        """audit_master_entities must reject ^#\\d+$ Disambiguators and historical_careers position/nationality mismatches."""
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier.issues = []
        verifier.all_players = [
            {
                "player_id": 147094,
                "Name": "José Izquierdo",
                "Nationality": "Colombia",
                "Position": "Attack",
                "MarketValue": 14000000,
                "Disambiguator": "#147094",
            },
            {
                "player_id": 7725,
                "Name": "José Izquierdo",
                "Nationality": "Colombia",
                "Position": "Attack",
                "MarketValue": 0,
                "Disambiguator": "Osasuna",
            },
            {
                "player_id": "custom:player:felix-brazil-defender",
                "Name": "Felix",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 80000000,
            },
            {
                "player_id": "custom:player:nat-mismatch-test",
                "Name": "Test Legend",
                "Nationality": "Argentina",
                "Position": "Attack",
                "MarketValue": 80000000,
            },
        ] + [
            {
                "player_id": 900000 + i,
                "Name": f"Filler Player {i}",
                "Nationality": "Spain",
                "Position": "Midfield",
                "MarketValue": 0,
            }
            for i in range(1000)
        ]

        fake_hc = {
            "Felix": {
                "nationality": "Brazil",
                "position": "Goalkeeper",
                "clubs": ["Fluminense"],
                "player_id": "custom:player:felix-brazil-defender",
            },
            "Test Legend": {
                "nationality": "Brazil",
                "position": "Attack",
                "clubs": ["Santos"],
                "player_id": "custom:player:nat-mismatch-test",
            },
        }
        with patch.object(verifier, "_get_legend_crosswalk", return_value=fake_hc):
            verifier.audit_master_entities()

        err_msgs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("raw numeric Disambiguator '#147094'" in m for m in err_msgs),
            f"Expected raw numeric Disambiguator error, got: {err_msgs}",
        )
        self.assertTrue(
            any(
                "historical_careers.json ('Felix'): position 'Goalkeeper' disagrees" in m
                for m in err_msgs
            ),
            f"Expected Felix position mismatch error, got: {err_msgs}",
        )
        self.assertTrue(
            any(
                "historical_careers.json ('Test Legend'): nationality 'Brazil' disagrees" in m
                for m in err_msgs
            ),
            f"Expected Test Legend nationality mismatch error, got: {err_msgs}",
        )

    def test_audit_linem_up_rejects_hidden_null_without_peak_mv_map_and_allows_non_hidden_null(
        self,
    ):
        """audit_linem_up must reject any hidden slot with market_value=None regardless of peak_mv_map."""
        valid_slot = {
            "player_id": 28003,
            "player_name": "Lionel Messi",
            "autocomplete_name": "Lionel Messi",
            "position": "RW",
            "nationality": "Argentina",
            "market_value": 180000000.0,
            "is_hidden": False,
        }
        hidden_null_unprofiled = dict(
            valid_slot,
            player_id=606119,
            player_name="Phil Harres",
            autocomplete_name="Phil Harres",
            nationality="Germany",
            market_value=None,
            is_hidden=True,
        )
        visible_null_unprofiled = dict(
            valid_slot,
            player_id=5775,
            player_name="Fabio Cannavaro",
            autocomplete_name="Fabio Cannavaro",
            nationality="Italy",
            market_value=None,
            is_hidden=False,
        )
        fake_game = {
            "home_club_name": "Real Madrid",
            "away_club_name": "Barcelona",
            "home_hidden_players": ["Phil Harres", "Lionel Messi", "Lionel Messi"],
            "away_hidden_players": ["Lionel Messi", "Lionel Messi", "Lionel Messi"],
            "home_lineup": [
                hidden_null_unprofiled,
                visible_null_unprofiled,
            ]
            + [dict(valid_slot, is_hidden=True) for _ in range(2)]
            + [dict(valid_slot) for _ in range(7)],
            "away_lineup": [dict(valid_slot, is_hidden=True) for _ in range(3)]
            + [dict(valid_slot) for _ in range(8)],
        }

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        with (
            patch(
                "scripts.verify_daily_puzzles.load_linem_up", return_value=(fake_game, "synthetic")
            ),
            patch.object(verifier, "_load_peak_market_values", return_value={}),
        ):
            verifier.audit_linem_up(184)

        mv_errors = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "ERROR"
            and i["game_id"] == "linem_up"
            and "market_value" in i["message"]
        ]
        self.assertTrue(
            any("606119" in m and "hidden player has null market_value" in m for m in mv_errors),
            f"Expected hidden-null ERROR for unprofiled 606119, got: {mv_errors}",
        )
        self.assertFalse(
            any("5775" in m for m in mv_errors),
            f"Non-hidden unprofiled null 5775 should remain allowed, got: {mv_errors}",
        )

    def test_world_cup_linem_up_rejects_hidden_null_without_peak_mv_map(self):
        """_audit_world_cup_linem_up_matches must reject hidden null valuations even when peak_mv_map is empty."""
        matches = [
            {
                "clash_name": "Italy vs France",
                "date": "2006-07-09",
                "home_club_crest": "assets/badges/italy.png",
                "away_club_crest": "assets/badges/france.png",
                "home_lineup": [
                    {
                        "player_id": 5775,
                        "player_name": "Fabio Cannavaro",
                        "autocomplete_name": "Fabio Cannavaro",
                        "market_value": None,
                        "is_hidden": True,
                    },
                    {
                        "player_id": 5778,
                        "player_name": "Marco Materazzi",
                        "autocomplete_name": "Marco Materazzi",
                        "market_value": None,
                        "is_hidden": False,
                    },
                ],
                "away_lineup": [
                    {
                        "player_id": 3183,
                        "player_name": "Patrick Vieira",
                        "autocomplete_name": "Patrick Vieira",
                        "market_value": 35000000.0,
                        "is_hidden": True,
                    }
                ],
            }
        ]
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier._audit_world_cup_linem_up_matches(matches, peak_mv_map={})
        mv_errors = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "ERROR"
            and i["game_id"] == "world_cup_linem_up"
            and "market_value" in i["message"]
        ]
        self.assertTrue(
            any("5775" in m and "hidden player has null market_value" in m for m in mv_errors),
            f"Expected hidden-null ERROR for 5775 without peak_mv_map, got: {mv_errors}",
        )
        self.assertFalse(
            any("5778" in m for m in mv_errors),
            f"Non-hidden unprofiled null 5778 should remain valid, got: {mv_errors}",
        )

    def test_audit_supporting_datasets_rejects_zero_peak_market_value_in_career_stats(self):
        """player_career_stats_summary must fail Tier 1 audit if any profile stores peak_market_value == 0.0."""
        with tempfile.TemporaryDirectory() as tmpdir:
            repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)
            os.symlink(
                os.path.join(repo_root, "data", "nationality_taxonomy.json"),
                os.path.join(tmpdir, "data", "nationality_taxonomy.json"),
            )
            pcs = {
                "version": 1,
                "as_of_date": "2026-06-30",
                "count": 3,
                "profiles": {
                    "28003": {
                        "player_id": 28003,
                        "name": "Lionel Messi",
                        "nationality": "Argentina",
                        "peak_market_value": 180000000.0,
                    },
                    "51079": {
                        "player_id": 51079,
                        "name": "Pablo Barrera",
                        "nationality": "Mexico",
                        "peak_market_value": 0.0,
                    },
                    "72653": {
                        "player_id": 72653,
                        "name": "Nicolás Lodeiro",
                        "nationality": "Uruguay",
                        "peak_market_value": None,
                    },
                },
            }
            with open(
                os.path.join(tmpdir, "data", "player_career_stats_summary.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(pcs, f)

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier.audit_supporting_datasets(root_dir=tmpdir)

            pcs_errors = [
                i["message"]
                for i in verifier.issues
                if i["severity"] == "ERROR"
                and i["game_id"] == "player_career_stats_summary"
                and "peak_market_value" in i["message"]
            ]
            self.assertTrue(
                any("51079" in m and "non-positive peak_market_value=0.0" in m for m in pcs_errors),
                f"Expected non-positive peak_market_value ERROR for 51079, got: {pcs_errors}",
            )
            self.assertFalse(
                any("72653" in m for m in pcs_errors),
                f"Null peak_market_value should be allowed for unverified profile 72653, got: {pcs_errors}",
            )
            self.assertFalse(
                any("28003" in m for m in pcs_errors),
                f"Positive peak_market_value should be allowed for 28003, got: {pcs_errors}",
            )

    def test_world_cup_linem_up_guards_nationality_position_caps_and_high_id(self):
        """_audit_world_cup_linem_up_matches must reject foreign nationalities, incompatible positions, zero-cap starters, and unprofiled pre-2015 high IDs while allowing verified tactical shifts."""
        bad_matches = [
            {
                "game_id": 90201004,
                "clash_name": "Netherlands vs Brazil",
                "date": "2010-07-02",
                "home_club_name": "Netherlands",
                "away_club_name": "Brazil",
                "home_club_crest": "assets/badges/flag_netherlands.png",
                "away_club_crest": "assets/badges/flag_brazil.png",
                "home_lineup": [
                    {
                        "player_id": 28003,
                        "player_name": "Lionel Messi",
                        "autocomplete_name": "Lionel Messi",
                        "zone": "GK",
                        "nationality": "Argentina",
                        "market_value": 100000000.0,
                        "is_hidden": False,
                    },
                    {
                        "player_id": 146227,
                        "player_name": "Jasper Cillessen",
                        "autocomplete_name": "Jasper Cillessen",
                        "zone": "DEF",
                        "nationality": "Netherlands",
                        "market_value": 10000000.0,
                        "is_hidden": False,
                    },
                ],
                "away_lineup": [
                    {
                        "player_id": 662332,
                        "player_name": "Juan",
                        "autocomplete_name": "Juan",
                        "zone": "DEF",
                        "nationality": "Brazil",
                        "market_value": 12000000.0,
                        "is_hidden": False,
                    },
                    {
                        "player_id": 22382,
                        "player_name": "Moussa Sow",
                        "autocomplete_name": "Moussa Sow",
                        "zone": "DEF",
                        "nationality": "Brazil",
                        "market_value": 16000000.0,
                        "is_hidden": False,
                    },
                    {
                        "player_id": 3195,
                        "player_name": "Jermaine Pennant",
                        "autocomplete_name": "Jermaine Pennant",
                        "zone": "MID",
                        "nationality": "Brazil",
                        "market_value": 10500000.0,
                        "is_hidden": False,
                    },
                    {
                        "player_id": 401931,
                        "player_name": "Jô",
                        "autocomplete_name": "Jô",
                        "zone": "ATT",
                        "nationality": "Brazil",
                        "market_value": None,
                        "is_hidden": False,
                    },
                ],
            },
            {
                "game_id": 99999999,
                "clash_name": "Netherlands vs Brazil",
                "date": "2014-07-12",
                "home_club_name": "Netherlands",
                "away_club_name": "Brazil",
                "home_club_crest": "assets/badges/flag_netherlands.png",
                "away_club_crest": "assets/badges/flag_brazil.png",
                "home_lineup": [
                    {
                        "player_id": 4010,
                        "player_name": "Dirk Kuyt",
                        "autocomplete_name": "Dirk Kuyt",
                        "zone": "DEF",
                        "nationality": "Netherlands",
                        "market_value": 20000000.0,
                        "is_hidden": False,
                    }
                ],
                "away_lineup": [
                    {
                        "player_id": 1599,
                        "player_name": "Juan",
                        "autocomplete_name": "Juan",
                        "zone": "DEF",
                        "nationality": "Brazil",
                        "market_value": None,
                        "is_hidden": False,
                    }
                ],
            },
        ]
        fake_profiles = {
            "28003": {
                "peak_market_value": 180000000.0,
                "international": {"caps": 180, "goals": 106},
            },
            "146227": {"peak_market_value": 20000000.0, "international": {"caps": 65, "goals": 0}},
            "662332": {"peak_market_value": 12000000.0, "international": {"caps": 0, "goals": 0}},
            "22382": {"peak_market_value": 16000000.0, "international": {"caps": 50, "goals": 19}},
            "3195": {"peak_market_value": 10500000.0, "international": {"caps": 0, "goals": 0}},
            "4010": {"peak_market_value": 20000000.0, "international": {"caps": 104, "goals": 24}},
            "15951": {"peak_market_value": 36000000.0, "international": {"caps": 126, "goals": 8}},
        }
        fake_peaks = {k: v["peak_market_value"] for k, v in fake_profiles.items()}

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier._audit_world_cup_linem_up_matches(
            bad_matches,
            peak_mv_map=fake_peaks,
            career_profiles_map=fake_profiles,
        )
        errs = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "ERROR" and i["game_id"] == "world_cup_linem_up"
        ]
        self.assertTrue(
            any(
                "22382" in m and "catalog Nationality 'Senegal' != national team 'Brazil'" in m
                for m in errs
            ),
            f"Expected foreign nationality error for Moussa Sow (22382), got: {errs}",
        )
        self.assertTrue(
            any(
                "3195" in m and "catalog Nationality 'England' != national team 'Brazil'" in m
                for m in errs
            ),
            f"Expected foreign nationality error for Jermaine Pennant (3195), got: {errs}",
        )
        self.assertTrue(
            any("28003" in m and "incompatible goalkeeper position zone='GK'" in m for m in errs),
            f"Expected GK position error for Messi (28003), got: {errs}",
        )
        self.assertTrue(
            any("146227" in m and "incompatible goalkeeper position zone='DEF'" in m for m in errs),
            f"Expected non-GK goalkeeper error for Cillessen (146227), got: {errs}",
        )
        self.assertTrue(
            any("662332" in m and "incompatible outfield position zone='DEF'" in m for m in errs),
            f"Expected outfield inversion error for forward Juan (662332), got: {errs}",
        )
        self.assertTrue(
            any("662332" in m and "international.caps == 0" in m for m in errs),
            f"Expected zero-caps error for forward Juan (662332), got: {errs}",
        )
        self.assertTrue(
            any("3195" in m and "international.caps == 0" in m for m in errs),
            f"Expected zero-caps error for Jermaine Pennant (3195), got: {errs}",
        )
        self.assertTrue(
            any("401931" in m and "unprofiled high numeric player_id=401931" in m for m in errs),
            f"Expected unprofiled pre-2015 high-ID error for 401931, got: {errs}",
        )
        self.assertTrue(
            any("4010" in m and "incompatible outfield position zone='DEF'" in m for m in errs),
            f"Expected non-allowlisted match_id to reject Dirk Kuyt (4010) at DEF, got: {errs}",
        )

        # Verified tactical shifts (Dani Alves 2010 ATT, Dirk Kuyt 2014 DEF) must pass cleanly
        valid_tactical_matches = [
            {
                "game_id": 90201004,
                "clash_name": "Netherlands vs Brazil",
                "date": "2010-07-02",
                "home_club_name": "Netherlands",
                "away_club_name": "Brazil",
                "home_club_crest": "assets/badges/flag_netherlands.png",
                "away_club_crest": "assets/badges/flag_brazil.png",
                "home_lineup": [
                    {
                        "player_id": 146227,
                        "player_name": "Jasper Cillessen",
                        "autocomplete_name": "Jasper Cillessen",
                        "zone": "GK",
                        "nationality": "Netherlands",
                        "market_value": 10000000.0,
                        "is_hidden": False,
                    }
                ],
                "away_lineup": [
                    {
                        "player_id": 15951,
                        "player_name": "Dani Alves",
                        "autocomplete_name": "Dani Alves",
                        "zone": "ATT",
                        "nationality": "Brazil",
                        "market_value": 30000000.0,
                        "is_hidden": False,
                    }
                ],
            },
            {
                "game_id": 90201406,
                "clash_name": "Brazil vs Netherlands",
                "date": "2014-07-12",
                "home_club_name": "Brazil",
                "away_club_name": "Netherlands",
                "home_club_crest": "assets/badges/flag_brazil.png",
                "away_club_crest": "assets/badges/flag_netherlands.png",
                "home_lineup": [
                    {
                        "player_id": 34156,
                        "player_name": "Jô",
                        "autocomplete_name": "Jô",
                        "zone": "ATT",
                        "nationality": "Brazil",
                        "market_value": None,
                        "is_hidden": False,
                    }
                ],
                "away_lineup": [
                    {
                        "player_id": 4010,
                        "player_name": "Dirk Kuyt",
                        "autocomplete_name": "Dirk Kuyt",
                        "zone": "DEF",
                        "nationality": "Netherlands",
                        "market_value": 20000000.0,
                        "is_hidden": False,
                    }
                ],
            },
        ]
        valid_verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        valid_verifier._audit_world_cup_linem_up_matches(
            valid_tactical_matches,
            peak_mv_map=fake_peaks,
            career_profiles_map=fake_profiles,
        )
        valid_errs = [
            i["message"]
            for i in valid_verifier.issues
            if i["severity"] == "ERROR" and i["game_id"] == "world_cup_linem_up"
        ]
        self.assertEqual(
            valid_errs,
            [],
            f"Verified tactical shifts and repaired Jô (34156) should pass cleanly, got: {valid_errs}",
        )

    def test_world_cup_top_scorers_guards_nationality_caps_goals_and_high_id(self):
        """_audit_world_cup_top_scorers_entries must reject nationality mismatches, zero caps/goals, and unprofiled pre-2010 high numeric IDs."""
        tournaments = [
            {
                "selected_target": "FIFA World Cup 1990",
                "scorers": [
                    {
                        "player_id": "custom:player:jose-miguel-gonzalez-spain-midfield",
                        "player_name": "José Miguel González",
                        "club_name": "Real Madrid",
                        "goals": 6,
                        "nationality": "Spain",
                    },
                    {
                        "player_id": 22382,
                        "player_name": "Moussa Sow",
                        "club_name": "Lille",
                        "goals": 5,
                        "nationality": "Brazil",
                    },
                    {
                        "player_id": 3195,
                        "player_name": "Jermaine Pennant",
                        "club_name": "Liverpool",
                        "goals": 4,
                        "nationality": "England",
                    },
                    {
                        "player_id": 412926,
                        "player_name": "Míchel González",
                        "club_name": "Real Madrid",
                        "goals": 4,
                        "nationality": "Spain",
                    },
                ],
            }
        ]
        fake_profiles = {
            "22382": {"international": {"caps": 50, "goals": 19}},
            "3195": {"international": {"caps": 0, "goals": 0}},
        }
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier._audit_world_cup_top_scorers_entries(
            tournaments,
            career_profiles_map=fake_profiles,
        )
        errs = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "ERROR" and i["game_id"] == "world_cup_top_scorers"
        ]
        self.assertTrue(
            any(
                "22382" in m and "nationality 'Brazil' != catalog Nationality 'Senegal'" in m
                for m in errs
            ),
            f"Expected nationality mismatch error for 22382, got: {errs}",
        )
        self.assertTrue(
            any("3195" in m and "international.caps == 0" in m for m in errs),
            f"Expected zero-caps error for 3195, got: {errs}",
        )
        self.assertTrue(
            any("3195" in m and "international.goals == 0" in m for m in errs),
            f"Expected zero-goals error for 3195, got: {errs}",
        )
        self.assertTrue(
            any("412926" in m and "unprofiled high numeric player_id=412926" in m for m in errs),
            f"Expected unprofiled pre-2010 high-ID error for 412926, got: {errs}",
        )
        self.assertFalse(
            any("jose-miguel-gonzalez-spain-midfield" in m for m in errs),
            f"Canonical 1990 legend ID should pass cleanly, got: {errs}",
        )

    def test_committed_world_cup_datasets_pass_all_tier1_guards(self):
        """Committed World Cup Lin'em Up and Top Scorers datasets must pass all Tier 1 guards with repaired IDs."""
        with open(
            os.path.join(PROJECT_ROOT, "data", "world_cup_linem_up.json"), encoding="utf-8"
        ) as f:
            wcl = json.load(f)
        with open(
            os.path.join(PROJECT_ROOT, "data", "world_cup_top_scorers.json"), encoding="utf-8"
        ) as f:
            wct = json.load(f)

        bra_2010 = next(m for m in wcl if m.get("game_id") == 90201004)
        away_by_num = {s["number"]: s for s in bra_2010["away_lineup"]}
        self.assertEqual(away_by_num[4]["player_id"], 1599)
        self.assertEqual(away_by_num[6]["player_id"], 12142)
        self.assertEqual(away_by_num[6]["player_name"], "Michel Bastos")
        self.assertEqual(away_by_num[8]["player_id"], 3194)
        self.assertEqual(away_by_num[8]["player_name"], "Gilberto Silva")

        bra_2014 = next(m for m in wcl if m.get("game_id") == 90201406)
        home_by_num = {s["number"]: s for s in bra_2014["home_lineup"]}
        self.assertEqual(home_by_num[21]["player_id"], 34156)

        wc_1990 = next(t for t in wct if t.get("selected_target") == "FIFA World Cup 1990")
        wc_1990_ids = {s["player_id"] for s in wc_1990["scorers"]}
        self.assertNotIn(412926, wc_1990_ids)
        self.assertIn("custom:player:jose-miguel-gonzalez-spain-midfield", wc_1990_ids)

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier._audit_world_cup_linem_up_matches(wcl)
        verifier._audit_world_cup_top_scorers_entries(wct)
        wc_errs = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "ERROR"
            and i["game_id"] in ("world_cup_linem_up", "world_cup_top_scorers")
        ]
        self.assertEqual(
            wc_errs, [], f"Committed World Cup datasets failed Tier 1 guards: {wc_errs}"
        )

    def test_cross_examine_pool_with_ai_preserves_error_and_skipped_statuses(self):
        """cross_examine_pool_with_ai preserves status='error' on HTTP 429 and malformed payloads while keeping status='skipped' for missing keys."""
        with patch(
            "scripts.verify_daily_puzzles.call_ai_api",
            return_value={
                "status": "error",
                "reason": "All search-grounded Gemini model attempts failed (HTTP 429)",
            },
        ):
            res_429 = cross_examine_pool_with_ai(
                "player_chain",
                1,
                2,
                "Played for Arsenal & Chelsea",
                ["Ashley Cole"],
            )
        self.assertEqual(res_429.get("status"), "error")
        self.assertIn("429", res_429.get("reason", ""))

        with patch(
            "scripts.verify_daily_puzzles.call_ai_api",
            return_value={
                "qualifying_players": "not-a-list",
                "model_used": "gemini-3.8-flash (Search Grounded)",
            },
        ):
            res_bad = cross_examine_pool_with_ai(
                "player_chain",
                1,
                2,
                "Played for Arsenal & Chelsea",
                ["Ashley Cole"],
            )
        self.assertEqual(res_bad.get("status"), "error")
        self.assertEqual(res_bad.get("reason"), "Invalid response structure from Model 1")

        with patch(
            "scripts.verify_daily_puzzles.get_gemini_api_key",
            return_value="",
        ):
            res_skip = cross_examine_pool_with_ai(
                "player_chain",
                1,
                2,
                "Played for Arsenal & Chelsea",
                ["Ashley Cole"],
            )
        self.assertEqual(res_skip.get("status"), "skipped")
        self.assertIn("GEMINI_API_KEY", res_skip.get("reason", ""))

    def test_audit_teammates_flags_non_career_shared_club_and_missing_catalog_club(self):
        """audit_teammates must flag shared_clubs absent from all_clubs.json or either player's career clubs."""

        def _tm(pid, name, val, clubs):
            return {
                "player_id": pid,
                "name": name,
                "nationality": "France",
                "position": "Attack",
                "peak_value_eur": val,
                "image_url": f"https://img.a.com/{pid}.jpg",
                "shared_clubs": clubs,
                "matches_together": 1,
            }

        bad_tm = {
            "main_player": {
                "player_id": 532826,
                "name": "Mason Greenwood",
                "nationality": "England",
                "position": "Attack",
                "peak_value_eur": 50_000_000,
                "image_url": "https://img.a.com/532826.jpg",
            },
            "teammates": [
                # Corrupted opponent-as-teammate: Mason Greenwood never played for Paris Saint-Germain
                _tm(342229, "Kylian Mbappé", 180_000_000, ["Paris Saint-Germain"]),
                # Uncatalogued club missing from all_clubs.json
                _tm(240306, "Bruno Fernandes", 90_000_000, ["Totally Fake Catalog FC"]),
                _tm(258923, "Marcus Rashford", 85_000_000, ["Manchester United"]),
                _tm(314353, "Harry Maguire", 70_000_000, ["Manchester United"]),
                _tm(183288, "Luke Shaw", 42_000_000, ["Manchester United"]),
                _tm(177907, "Scott McTominay", 35_000_000, ["Manchester United"]),
                _tm(225083, "Aaron Wan-Bissaka", 32_000_000, ["Manchester United"]),
                _tm(184573, "Victor Lindelöf", 30_000_000, ["Manchester United"]),
                _tm(138110, "Fred", 25_000_000, ["Manchester United"]),
                _tm(191614, "Dean Henderson", 20_000_000, ["Manchester United"]),
            ],
        }
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        with patch("fetch_daily.load_teammates", return_value=(bad_tm, {})):
            v.audit_teammates(87)
        errors = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "Paris Saint-Germain" in m and "not in career clubs" in m and "Mason Greenwood" in m
                for m in errors
            ),
            f"Expected career-club mismatch error for Mason Greenwood at PSG, got: {errors}",
        )
        self.assertTrue(
            any(
                "Totally Fake Catalog FC" in m and "missing from all_clubs.json" in m
                for m in errors
            ),
            f"Expected missing all_clubs.json error in audit_teammates, got: {errors}",
        )

    def test_audit_played_with_flags_non_career_shared_club(self):
        """audit_played_with must log ERROR when a shared_clubs entry is absent from either player's career clubs."""
        bad_pw = {
            "mystery_player": "Emile Smith Rowe",
            "mystery_id": 392765,
            "mystery_nationality": "England",
            "mystery_position": "Midfield",
            "mystery_peak_value": 40_000_000,
            "steps": [
                {
                    "step_number": 1,
                    "teammate_name": "Eddie Nketiah",
                    "teammate_id": 340324,
                    "teammate_nationality": "England",
                    "shared_clubs": ["Arsenal", "Vorskla Poltava"],
                    "appearances_together": 54,
                },
                {
                    "step_number": 2,
                    "teammate_name": "Gabriel Magalhães",
                    "teammate_id": 435338,
                    "teammate_nationality": "Brazil",
                    "shared_clubs": ["Arsenal"],
                    "appearances_together": 60,
                },
                {
                    "step_number": 3,
                    "teammate_name": "Martin Ødegaard",
                    "teammate_id": 316264,
                    "teammate_nationality": "Norway",
                    "shared_clubs": ["Arsenal"],
                    "appearances_together": 70,
                },
                {
                    "step_number": 4,
                    "teammate_name": "Bukayo Saka",
                    "teammate_id": 433177,
                    "teammate_nationality": "England",
                    "shared_clubs": ["Arsenal", "Vorskla Poltava"],
                    "appearances_together": 93,
                },
                {
                    "step_number": 5,
                    "teammate_name": "Gabriel Martinelli",
                    "teammate_id": 655488,
                    "teammate_nationality": "Brazil",
                    "shared_clubs": ["Arsenal"],
                    "appearances_together": 100,
                },
            ],
        }
        v = PuzzleVerifier(fix_mode=False, dry_run=True)
        with patch("scripts.verify_daily_puzzles.load_played_with", return_value=(bad_pw, {})):
            v.audit_played_with(231)
        errors = [i["message"] for i in v.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "Vorskla Poltava" in m and "not in career clubs" in m and "Emile Smith Rowe" in m
                for m in errors
            ),
            f"Expected career-club mismatch error for Emile Smith Rowe at Vorskla Poltava, got: {errors}",
        )
        self.assertTrue(
            any(
                "Vorskla Poltava" in m and "not in career clubs" in m and "Bukayo Saka" in m
                for m in errors
            ),
            f"Expected career-club mismatch error for Bukayo Saka at Vorskla Poltava, got: {errors}",
        )

    def test_parse_scoped_review_field_supports_player_step_and_table_scopes(self):
        from scripts.verify_daily_puzzles import _parse_scoped_review_field

        self.assertEqual(
            _parse_scoped_review_field("goals (Player: Duván Zapata)"),
            ("goals", None, None, "Duván Zapata"),
        )
        self.assertEqual(
            _parse_scoped_review_field("  appearances (player:  Josip Iličić ) "),
            ("appearances", None, None, "Josip Iličić"),
        )
        self.assertEqual(
            _parse_scoped_review_field("overall.total_goals (Player: Miroslav Klose)"),
            ("overall.total_goals", None, None, "Miroslav Klose"),
        )
        self.assertEqual(
            _parse_scoped_review_field("valid_players (Step 3)"),
            ("valid_players", 3, None, None),
        )
        self.assertEqual(
            _parse_scoped_review_field("answers (Table 2)"),
            ("answers", None, 2, None),
        )
        self.assertEqual(
            _parse_scoped_review_field("answer_names"),
            ("answer_names", None, None, None),
        )
        # Empty player name must not parse as a valid player scope
        self.assertEqual(
            _parse_scoped_review_field("goals (Player:   )"),
            ("goals (Player:   )", None, None, None),
        )

    def test_apply_approved_review_player_scoped_single_row_targeting_and_ambiguity_guard(self):
        tmpdir = tempfile.mkdtemp(prefix="test_player_scoped_review_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        tmp_csv = os.path.join(tmpdir, "daily_scorers_games.csv")

        fieldnames = [
            "game_day",
            "selected_target",
            "player_name",
            "club_name",
            "goals",
            "appearances",
            "nationality",
            "player_id",
        ]
        initial_rows = [
            {
                "game_day": "144",
                "selected_target": "Atalanta (2015-2025)",
                "player_name": "Duván Zapata",
                "club_name": "Atalanta",
                "goals": "60",
                "appearances": "153",
                "nationality": "Colombia",
                "player_id": "73794",
            },
            {
                "game_day": "144",
                "selected_target": "Atalanta (2015-2025)",
                "player_name": "Josip Iličić",
                "club_name": "Atalanta",
                "goals": "60",
                "appearances": "149",
                "nationality": "Slovenia",
                "player_id": "80351",
            },
        ]
        with open(tmp_csv, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(initial_rows)

        patched_schemas = dict(GAME_CSV_SCHEMAS)
        patched_schemas["top_scorers"] = dict(GAME_CSV_SCHEMAS["top_scorers"])
        patched_schemas["top_scorers"]["csv_resolver"] = lambda _pnum: tmp_csv

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch.object(PuzzleVerifier, "run_deterministic_audit", return_value=None),
        ):
            # 1) Unscoped update when two players share identical goals value is rejected
            ok_ambig, msg_ambig = apply_approved_review_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 144,
                    "field": "goals",
                    "current": "60",
                    "correct": "82",
                },
                recompile=False,
            )
            self.assertFalse(ok_ambig)
            self.assertIn("Ambiguous", msg_ambig)

            # 2) Unscoped update with empty current on multi-row puzzle is rejected
            ok_empty, msg_empty = apply_approved_review_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 144,
                    "field": "goals",
                    "current": "",
                    "correct": "82",
                },
                recompile=False,
            )
            self.assertFalse(ok_empty)
            self.assertIn("Ambiguous", msg_empty)

            with open(tmp_csv, encoding="utf-8") as f:
                rows_after_reject = list(csv.DictReader(f))
            self.assertEqual([r["goals"] for r in rows_after_reject], ["60", "60"])

            # 3) Non-existent player scope is rejected cleanly
            ok_missing, msg_missing = apply_approved_review_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 144,
                    "field": "goals (Player: Nonexistent Striker)",
                    "current": "60",
                    "correct": "82",
                },
                recompile=False,
            )
            self.assertFalse(ok_missing)
            self.assertIn("Nonexistent Striker", msg_missing)

            # 4) Player-scoped update (accent-insensitive) updates ONLY Duván Zapata's row
            ok_scoped, msg_scoped = apply_approved_review_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 144,
                    "field": "goals (Player: Duvan Zapata)",
                    "current": "60",
                    "correct": "82",
                },
                recompile=False,
            )
            self.assertTrue(ok_scoped, msg_scoped)

        with open(tmp_csv, encoding="utf-8") as f:
            rows_after_update = list(csv.DictReader(f))
        by_player = {r["player_name"]: r for r in rows_after_update}
        self.assertEqual(by_player["Duván Zapata"]["goals"], "82")
        self.assertEqual(by_player["Josip Iličić"]["goals"], "60")

        # 5) Rollback parity: deterministic audit ERROR rolls back the player-scoped CSV edit
        def _failing_audit(self_verifier, _gid, _pnum):
            self_verifier.issues.append(
                {"severity": "ERROR", "message": "Simulated deterministic error"}
            )

        with (
            patch("scripts.verify_daily_puzzles.GAME_CSV_SCHEMAS", patched_schemas),
            patch.object(PuzzleVerifier, "run_deterministic_audit", _failing_audit),
        ):
            ok_rb, msg_rb = apply_approved_review_to_csv(
                {
                    "gameId": "top_scorers",
                    "puzzleNum": 144,
                    "field": "goals (Player: Josip Iličić)",
                    "current": "60",
                    "correct": "999",
                },
                recompile=False,
            )
            self.assertFalse(ok_rb)
            self.assertIn("rolled back", msg_rb.lower())

        with open(tmp_csv, encoding="utf-8") as f:
            rows_after_rb = list(csv.DictReader(f))
        by_player_rb = {r["player_name"]: r for r in rows_after_rb}
        self.assertEqual(by_player_rb["Josip Iličić"]["goals"], "60")

    def test_fact_check_prompts_include_atomic_column_and_player_scope_instructions(self):
        from scripts.verify_daily_puzzles import (
            _FACT_CHECK_JSON_SCHEMA,
            build_fact_check_prompts,
        )

        self.assertIn("atomic schema column", _FACT_CHECK_JSON_SCHEMA)
        self.assertIn("no-op", _FACT_CHECK_JSON_SCHEMA.lower())
        for gid in ("top_scorers", "top_transfers", "club_connect", "transfer_destination"):
            sys_prompt, _usr_prompt = build_fact_check_prompts(gid, 144, "Q", "Summary")
            self.assertIn("(Player:", sys_prompt)
            self.assertIn("atomic schema column", sys_prompt)
            expected_fields = ", ".join(sorted(GAME_CSV_SCHEMAS[gid]["fields"]))
            self.assertIn(expected_fields, sys_prompt)

    def test_flagged_reviews_producer_validates_drops_noops_and_logs_skipped_counts(self):
        from scripts.verify_daily_puzzles import build_validated_flagged_reviews

        ai_checks = [
            {
                "game_id": "top_scorers",
                "puzzle_num": 144,
                "result": {
                    "confirmed_discrepancy": True,
                    "notes": "Audit remarks",
                    "suggested_corrections": [
                        # Valid player-scoped correction
                        {
                            "field": "goals (Player: Duván Zapata)",
                            "current": "60",
                            "correct": "82",
                            "reason": "Official Serie A + UCL tally",
                        },
                        # No-op (identical normalized value)
                        {
                            "field": "goals (Player: Josip Iličić)",
                            "current": "60",
                            "correct": " 60 ",
                            "reason": "No change",
                        },
                        # No-op with diacritic difference only
                        {
                            "field": "player_name (Player: Duván Zapata)",
                            "current": "Duván Zapata",
                            "correct": "Duvan Zapata",
                            "reason": "Accent only",
                        },
                        # Empty replacement
                        {
                            "field": "appearances (Player: Duván Zapata)",
                            "current": "153",
                            "correct": "   ",
                            "reason": "Empty correct",
                        },
                        # Raw AI player name as field (invalid schema column)
                        {
                            "field": "Duván Zapata",
                            "current": "60 goals",
                            "correct": "82 goals",
                            "reason": "Unscoped player name",
                        },
                        # Missing field (must NOT fall back to "Transfer/Record")
                        {
                            "current": "Atalanta",
                            "correct": "Napoli",
                            "reason": "Missing field key",
                        },
                        # Explicit placeholder field
                        {
                            "field": "Transfer/Record",
                            "current": "Old",
                            "correct": "New",
                            "reason": "Legacy placeholder",
                        },
                    ],
                },
            },
            # Confirmed discrepancy with no structured corrections (must NOT emit Factual Verification / Review Needed)
            {
                "game_id": "club_connect",
                "puzzle_num": 77,
                "result": {
                    "confirmed_discrepancy": True,
                    "model1_discrepancies": ["Ambiguous discrepancy"],
                    "model2_discrepancies": ["Ambiguous discrepancy"],
                    "suggested_corrections": [],
                    "notes": "No structured edit",
                },
            },
        ]

        flagged, skipped = build_validated_flagged_reviews(ai_checks)
        self.assertEqual(len(flagged), 1)
        self.assertEqual(flagged[0]["game_id"], "top_scorers")
        self.assertEqual(flagged[0]["puzzle_num"], 144)
        self.assertEqual(flagged[0]["field"], "goals (Player: Duván Zapata)")
        self.assertEqual(flagged[0]["current"], "60")
        self.assertEqual(flagged[0]["correct"], "82")
        self.assertEqual(skipped.get("noop"), 2)
        self.assertEqual(skipped.get("empty_correct"), 1)
        self.assertEqual(skipped.get("invalid_field"), 2)
        self.assertEqual(skipped.get("missing_field"), 1)
        self.assertEqual(skipped.get("no_structured_correction"), 1)

        # Verify main() records skipped counts in Puzzle Audits summary and omits placeholders
        captured_webhook = {}

        def fake_send_webhook(**kwargs):
            captured_webhook.update(kwargs)
            return True

        def fake_execute_tier2(verifier, game_meta, **kwargs):
            verifier.ai_checks.extend(ai_checks)
            return []

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_KEY"}, clear=False),
            patch.object(
                sys,
                "argv",
                [
                    "verify_daily_puzzles.py",
                    "--offset",
                    "1",
                    "--no-fix",
                    "--report-sheet",
                    "--dry-run",
                    "--exit-zero",
                ],
            ),
            patch(
                "scripts.verify_daily_puzzles.PuzzleVerifier.run_deterministic_audit",
                return_value=("Q", "S", {"type": "standard"}),
            ),
            patch("scripts.verify_daily_puzzles.PuzzleVerifier.audit_master_entities"),
            patch("scripts.verify_daily_puzzles.PuzzleVerifier.audit_league_packs"),
            patch(
                "scripts.verify_daily_puzzles.execute_tier2_tasks", side_effect=fake_execute_tier2
            ),
            patch(
                "scripts.verify_daily_puzzles.send_webhook_report", side_effect=fake_send_webhook
            ),
        ):
            verifier_main()

        sent_flagged = captured_webhook.get("flagged_reviews") or []
        self.assertEqual(len(sent_flagged), 1)
        self.assertEqual(sent_flagged[0]["field"], "goals (Player: Duván Zapata)")
        self.assertFalse(
            any(
                r.get("field") in ("Transfer/Record", "Factual Verification")
                or r.get("correct") == "Review Needed"
                for r in sent_flagged
            )
        )
        summary = captured_webhook.get("summary") or ""
        self.assertIn("Review Queue: 1 queued, 7 skipped", summary)
        self.assertIn("noop=2", summary)
        self.assertIn("no_structured_correction=1", summary)

    def test_single_model_unconfirmed_preserves_review_rows_and_tracks_degradation(self):
        from scripts.verify_daily_puzzles import (
            build_validated_flagged_reviews,
            cross_examine_fact_with_ai,
        )

        # Standard fact check: Model 1 flags discrepancy, Model 2 fails -> preserves suggested_corrections
        def fake_fact_m2_down(models, sys_p, usr_p, **kwargs):
            if models is PRIMARY_AI_MODELS:
                return {
                    "all_factual": False,
                    "discrepancies": ["Wrong goals"],
                    "suggested_corrections": [
                        {
                            "field": "goals (Player: Duván Zapata)",
                            "current": "60",
                            "correct": "82",
                            "reason": "Official tally",
                        }
                    ],
                    "model_used": "gemini-2.5-flash-lite (Search Grounded)",
                    "notes": "M1 flagged",
                }
            return {"status": "error", "reason": "All Model 2 quota exhausted"}

        with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=fake_fact_m2_down):
            res = cross_examine_fact_with_ai("top_scorers", 144, "Q", "S")

        self.assertEqual(res["status"], "single_model_unconfirmed")
        self.assertIs(res["confirmed_discrepancy"], False)
        self.assertEqual(res["review_confidence"], "single_model_unconfirmed")
        self.assertEqual(len(res["suggested_corrections"]), 1)

        flagged, _ = build_validated_flagged_reviews(
            [{"game_id": "top_scorers", "puzzle_num": 144, "result": res}]
        )
        self.assertEqual(len(flagged), 1)
        self.assertTrue(flagged[0]["reason"].startswith("[UNCONFIRMED 1/2 MODELS] "))

        # verifier_main marks AI_DEGRADED when >=3 single-model checks exceed outage threshold
        single_checks = [
            {
                "game_id": "top_scorers",
                "puzzle_num": 140 + idx,
                "result": {
                    "status": "single_model_unconfirmed",
                    "confirmed_discrepancy": False,
                    "suggested_corrections": [],
                    "notes": "M2 down",
                },
            }
            for idx in range(3)
        ]

        captured_webhook = {}

        def fake_send_webhook(**kwargs):
            captured_webhook.update(kwargs)
            return True

        def fake_execute_tier2(verifier, game_meta, **kwargs):
            verifier.ai_checks.extend(single_checks)
            return []

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "INERT_TEST_KEY"}, clear=False),
            patch.object(
                sys,
                "argv",
                [
                    "verify_daily_puzzles.py",
                    "--offset",
                    "1",
                    "--no-fix",
                    "--report-sheet",
                    "--dry-run",
                    "--exit-zero",
                ],
            ),
            patch(
                "scripts.verify_daily_puzzles.PuzzleVerifier.run_deterministic_audit",
                return_value=("Q", "S", {"type": "standard"}),
            ),
            patch("scripts.verify_daily_puzzles.PuzzleVerifier.audit_master_entities"),
            patch("scripts.verify_daily_puzzles.PuzzleVerifier.audit_league_packs"),
            patch(
                "scripts.verify_daily_puzzles.execute_tier2_tasks", side_effect=fake_execute_tier2
            ),
            patch(
                "scripts.verify_daily_puzzles.send_webhook_report", side_effect=fake_send_webhook
            ),
        ):
            verifier_main()

        self.assertEqual(captured_webhook.get("status"), "AI_DEGRADED")

    def test_cross_examine_pool_with_ai_batch_consensus(self):
        calls = []

        def fake_batch_ai(models, sys_p, usr_p, **kwargs):
            calls.append(models)
            if models is PRIMARY_AI_MODELS:
                return {
                    "qualifying_players": ["Alpha One", "Beta Two", "Gamma Three"],
                    "model_used": "gemini-2.5-flash",
                }
            return {
                "results": [
                    {"player": "Alpha One", "verified": True, "reason": "Played senior matches"},
                    {"player": "Beta Two", "verified": False, "reason": "Youth only"},
                    {"player": "Gamma Three", "verified": True, "reason": "Confirmed"},
                ],
                "model_used": "gemini-2.5-flash-lite",
            }

        with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=fake_batch_ai):
            res = cross_examine_pool_with_ai(
                "player_chain",
                5,
                2,
                "Played for A & B",
                ["Existing"],
                catalog_lookup={},
                batch_consensus=True,
            )

        self.assertEqual(len(calls), 2, "Batch consensus must make 1 Model-1 call + 1 Model-2 call")
        self.assertEqual(res["status"], "success")
        self.assertTrue(res["confirmed_discrepancy"])
        self.assertEqual(res["missing_added"], ["Alpha One", "Gamma Three"])

        # When batch Model-2 fails, candidates remain unconfirmed review-only (0 missing_added)
        def fake_batch_fail(models, sys_p, usr_p, **kwargs):
            if models is PRIMARY_AI_MODELS:
                return {
                    "qualifying_players": ["Alpha One", "Beta Two"],
                    "model_used": "gemini-2.5-flash",
                }
            return {"status": "error", "reason": "Model 2 exhausted"}

        with patch("scripts.verify_daily_puzzles.call_ai_api", side_effect=fake_batch_fail):
            fail_res = cross_examine_pool_with_ai(
                "anyone_but",
                12,
                1,
                "Played for Chelsea",
                ["Existing"],
                catalog_lookup={},
                batch_consensus=True,
            )

        self.assertEqual(fail_res["status"], "single_model_unconfirmed")
        self.assertEqual(fail_res["missing_added"], [])
        self.assertEqual(len(fail_res["suggested_corrections"]), 2)
        self.assertTrue(
            all(
                c["reason"].startswith("[UNCONFIRMED 1/2 MODELS] ")
                for c in fail_res["suggested_corrections"]
            )
        )

    def test_audit_master_entities_detects_homonym_cache_swap_and_career_country_contradiction(
        self,
    ):
        """Tier 1 check 1b-4 must flag cache-confirmed homonym swaps and club_locations career-country contradictions while respecting allowlists and overrides."""
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier.issues = []
        verifier.all_players = [
            # Synthetic cache-confirmed homonym swap (should FAIL)
            {
                "player_id": 812625,
                "Name": "Agustín Álvarez",
                "Nationality": "Argentina",
                "Position": "Defender",
                "MarketValue": 1000000,
            },
            {
                "player_id": 812626,
                "Name": "Agustín Álvarez",
                "Nationality": "Uruguay",
                "Position": "Attack",
                "MarketValue": 500000,
            },
            # Synthetic career-country contradiction without cache entry (should FAIL)
            {
                "player_id": 93935,
                "Name": "Sergio Escudero",
                "Nationality": "Argentina",
                "Position": "Defender",
                "MarketValue": 1000000,
            },
            {
                "player_id": 54836,
                "Name": "Sergio Escudero",
                "Nationality": "Spain",
                "Position": "Defender",
                "MarketValue": 0,
            },
            # Allowlisted cache anomaly: 4151 Aldair (should PASS)
            {
                "player_id": 4151,
                "Name": "Aldair",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 80000000,
            },
            {
                "player_id": 194603,
                "Name": "Aldair",
                "Nationality": "Guinea-Bissau",
                "Position": "Attack",
                "MarketValue": 0,
            },
            # Explicitly overridden homonym (should PASS)
            {
                "player_id": 777001,
                "Name": "Override Star",
                "Nationality": "Spain",
                "Position": "Midfield",
                "MarketValue": 0,
            },
            {
                "player_id": 777002,
                "Name": "Override Star",
                "Nationality": "Portugal",
                "Position": "Midfield",
                "MarketValue": 0,
            },
        ]
        verifier._career_clubs_by_pid = {
            812625: {"Peñarol", "Sassuolo", "Sampdoria"},
            812626: {"Godoy Cruz"},
            93935: {"Sevilla", "Getafe", "Granada"},
            54836: {"Argentinos Jrs."},
            4151: {"Flamengo", "Benfica", "Roma", "Genoa"},
            777001: {"Porto", "Benfica"},
        }
        verifier._catalog_cache_records = [
            {
                "Name": "Agustín Álvarez",
                "Nationality": "Uruguay",
                "Position": "Centre-Forward",
                "Clubs": "Peñarol, Sassuolo, Sampdoria",
            },
            {
                "Name": "Aldair",
                "Nationality": "Guinea-Bissau",
                "Position": "Left Winger",
                "Clubs": "Flamengo, Benfica, Roma, Genoa",
            },
            {
                "Name": "Override Star",
                "Nationality": "Portugal",
                "Position": "Midfield",
                "Clubs": "Porto, Benfica",
            },
        ]
        verifier._club_locations = {
            "Sevilla": {"country": "Spain"},
            "Getafe": {"country": "Spain"},
            "Granada": {"country": "Spain"},
            "Porto": {"country": "Portugal"},
            "Benfica": {"country": "Portugal"},
        }
        verifier._metadata_overrides_by_id = {
            "777001": {"Nationality": "Spain", "Position": "Midfield"}
        }

        with patch.object(verifier, "_get_legend_crosswalk", return_value={}):
            verifier.audit_master_entities()

        err_msgs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("player_id=812625" in m and "homonym Nationality swap" in m for m in err_msgs),
            f"Expected cache homonym swap error for 812625, got: {err_msgs}",
        )
        self.assertTrue(
            any(
                "player_id=93935" in m and "homonym career-country contradiction" in m
                for m in err_msgs
            ),
            f"Expected career-country contradiction error for 93935, got: {err_msgs}",
        )
        self.assertFalse(
            any("player_id=4151" in m for m in err_msgs),
            f"Allowlisted Aldair (4151) must not fail Tier 1 check, got: {err_msgs}",
        )
        self.assertFalse(
            any("player_id=777001" in m for m in err_msgs),
            f"Explicitly overridden player 777001 must not fail Tier 1 check, got: {err_msgs}",
        )

    def test_club_career_completeness_tier1_guardrails(self):
        """Tier 1 verifier catches untagged/complete truncated profiles, empty club.clubs, and 50+ goal shortfalls."""
        from scripts.player_stats_aggregator import (
            CLUB_STATS_COMPLETENESS_COMPLETE,
            CLUB_STATS_COMPLETENESS_INCOMPLETE,
            CLUB_STATS_COMPLETENESS_PARTIAL_POST_2012,
            CLUB_STATS_SOURCE_DC_POST_2012,
            CLUB_STATS_SOURCE_NONE,
            CLUB_STATS_SOURCE_SALIMT,
            classify_club_stats_completeness,
        )

        # 1. Pure classifier unit checks
        self.assertEqual(
            classify_club_stats_completeness(
                100, 20, ["Arsenal"], CLUB_STATS_SOURCE_SALIMT, 40, 45
            ),
            CLUB_STATS_COMPLETENESS_COMPLETE,
        )
        self.assertEqual(
            classify_club_stats_completeness(200, 20, ["Arsenal"], CLUB_STATS_SOURCE_DC_POST_2012),
            CLUB_STATS_COMPLETENESS_PARTIAL_POST_2012,
        )
        self.assertEqual(
            classify_club_stats_completeness(0, 0, [], CLUB_STATS_SOURCE_NONE),
            CLUB_STATS_COMPLETENESS_INCOMPLETE,
        )
        self.assertEqual(
            classify_club_stats_completeness(30, 50, ["Sporting CP"], CLUB_STATS_SOURCE_SALIMT),
            CLUB_STATS_COMPLETENESS_INCOMPLETE,
        )
        self.assertEqual(
            classify_club_stats_completeness(10, 5, [], CLUB_STATS_SOURCE_SALIMT),
            CLUB_STATS_COMPLETENESS_INCOMPLETE,
        )
        self.assertEqual(
            classify_club_stats_completeness(
                287,
                76,
                ["Ajax"],
                CLUB_STATS_SOURCE_SALIMT,
                overall_total_goals=163,
                historical_career_goals=321,
            ),
            CLUB_STATS_COMPLETENESS_INCOMPLETE,
        )

        # 2. Verify live data/player_career_stats_summary.json has metadata on all profiles and flags >=60 truncated
        live_summary_path = os.path.join(PROJECT_ROOT, "data", "player_career_stats_summary.json")
        with open(live_summary_path, encoding="utf-8") as f:
            live_profiles = json.load(f).get("profiles", {})
        self.assertEqual(len(live_profiles), 3639)
        non_complete_count = 0
        for pid_k, prof in live_profiles.items():
            self.assertIn("club_stats_source", prof, f"Missing club_stats_source on {pid_k}")
            self.assertIn(
                "club_stats_completeness", prof, f"Missing club_stats_completeness on {pid_k}"
            )
            if prof["club_stats_completeness"] != "complete":
                non_complete_count += 1
        self.assertGreaterEqual(non_complete_count, 60)

        # 3. Synthetic fixture: audit_supporting_datasets catches all 3 truncation signals when marked 'complete'
        with tempfile.TemporaryDirectory() as tmpdir:
            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)
            shutil.copy2(
                os.path.join(PROJECT_ROOT, "data", "nationality_taxonomy.json"),
                os.path.join(data_dir, "nationality_taxonomy.json"),
            )
            all_players = [
                {"player_id": 91001, "Name": "Apps LT Caps", "Nationality": "Spain"},
                {"player_id": 91002, "Name": "Empty Clubs Pos Apps", "Nationality": "Spain"},
                {"player_id": 91003, "Name": "Goal Shortfall", "Nationality": "Spain"},
                {"player_id": 91004, "Name": "Properly Tagged Partial", "Nationality": "Spain"},
            ]
            with open(os.path.join(tmpdir, "all_players.json"), "w", encoding="utf-8") as f:
                json.dump(all_players, f)
            with open(
                os.path.join(data_dir, "historical_career_goals.json"), "w", encoding="utf-8"
            ) as f:
                json.dump(
                    {
                        "players": {
                            "91003": {"player_id": 91003, "career_goals": 250},
                            "91004": {"player_id": 91004, "career_goals": 250},
                        }
                    },
                    f,
                )
            profiles = {
                "91001": {
                    "player_id": 91001,
                    "name": "Apps LT Caps",
                    "nationality": "Spain",
                    "club_stats_source": "salimt_player_performances",
                    "club_stats_completeness": "complete",
                    "club": {
                        "appearances": 20,
                        "goals": 5,
                        "assists": 2,
                        "distinct_clubs_count": 1,
                        "primary_club": "Arsenal",
                        "clubs": ["Arsenal"],
                    },
                    "international": {"caps": 50, "goals": 4},
                    "overall": {
                        "total_appearances": 70,
                        "total_goals": 9,
                        "total_assists": 2,
                        "total_ga": 11,
                    },
                },
                "91002": {
                    "player_id": 91002,
                    "name": "Empty Clubs Pos Apps",
                    "nationality": "Spain",
                    "club_stats_source": "salimt_player_performances",
                    "club_stats_completeness": "complete",
                    "club": {
                        "appearances": 40,
                        "goals": 3,
                        "assists": 1,
                        "distinct_clubs_count": 0,
                        "primary_club": "",
                        "clubs": [],
                    },
                    "international": {"caps": 10, "goals": 0},
                    "overall": {
                        "total_appearances": 50,
                        "total_goals": 3,
                        "total_assists": 1,
                        "total_ga": 4,
                    },
                },
                "91003": {
                    "player_id": 91003,
                    "name": "Goal Shortfall",
                    "nationality": "Spain",
                    "club_stats_source": "salimt_player_performances",
                    "club_stats_completeness": "complete",
                    "club": {
                        "appearances": 150,
                        "goals": 100,
                        "assists": 20,
                        "distinct_clubs_count": 1,
                        "primary_club": "Arsenal",
                        "clubs": ["Arsenal"],
                    },
                    "international": {"caps": 30, "goals": 10},
                    "overall": {
                        "total_appearances": 180,
                        "total_goals": 110,
                        "total_assists": 20,
                        "total_ga": 130,
                    },
                },
                "91004": {
                    "player_id": 91004,
                    "name": "Properly Tagged Partial",
                    "nationality": "Spain",
                    "club_stats_source": "davidcariboo_appearances_post_2012",
                    "club_stats_completeness": "partial_post_2012",
                    "club": {
                        "appearances": 10,
                        "goals": 2,
                        "assists": 0,
                        "distinct_clubs_count": 0,
                        "primary_club": "",
                        "clubs": [],
                    },
                    "international": {"caps": 60, "goals": 15},
                    "overall": {
                        "total_appearances": 70,
                        "total_goals": 17,
                        "total_assists": 0,
                        "total_ga": 17,
                    },
                },
            }
            stats_path = os.path.join(data_dir, "player_career_stats_summary.json")
            with open(stats_path, "w", encoding="utf-8") as f:
                json.dump(
                    {"as_of_date": "2026-06-30", "count": len(profiles), "profiles": profiles}, f
                )

            verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier._player_ids = verifier._player_ids | {"91001", "91002", "91003", "91004"}
            verifier.audit_supporting_datasets(root_dir=tmpdir)
            errs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any(
                    "91001" in m and "club.appearances (20) < international.caps (50)" in m
                    for m in errs
                ),
                f"Expected club.appearances < international.caps error, got: {errs}",
            )
            self.assertTrue(
                any("91002" in m and "empty club.clubs" in m for m in errs),
                f"Expected empty club.clubs error, got: {errs}",
            )
            self.assertTrue(
                any("91003" in m and "trails historical_career_goals.json" in m for m in errs),
                f"Expected 50+ goal shortfall error, got: {errs}",
            )
            self.assertFalse(
                any("91004" in m for m in errs),
                f"Properly tagged partial_post_2012 profile should not error, got: {errs}",
            )

            # 4. audit_master_entities must catch positive club.appearances with empty club.clubs when complete
            verifier_me = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier_me.issues = []
            verifier_me.all_players = all_players
            verifier_me._stats_summary_path = stats_path
            with patch.object(verifier_me, "_get_legend_crosswalk", return_value={}):
                verifier_me.audit_master_entities()
            me_errs = [i["message"] for i in verifier_me.issues if i["severity"] == "ERROR"]
            self.assertTrue(
                any("91002" in m and "empty club.clubs" in m for m in me_errs),
                f"Expected audit_master_entities empty club.clubs error for 91002, got: {me_errs}",
            )
            self.assertFalse(
                any("91004" in m and "empty club.clubs" in m for m in me_errs),
                f"Tagged partial_post_2012 profile 91004 should not trigger master_entities error, got: {me_errs}",
            )


class TestTopScorersTiesAndScopeAudit(_SharedReadOnlyCatalogMixin, unittest.TestCase):
    def test_load_top_scorers_populates_ties_and_club_era_scope_for_all_360_days(self):
        import fetch_daily

        pl_day_data = None
        ucl_day_data = None
        club_era_count = 0
        for day in range(1, 361):
            data, _ = fetch_daily.load_top_scorers(day)
            self.assertIn("tied_valid_scorers", data)
            self.assertIsInstance(data["tied_valid_scorers"], list)
            self.assertIn("scope_type", data)
            self.assertIn("competition_scope", data)
            if data["scope_type"] == "club_era":
                club_era_count += 1
                self.assertTrue(
                    data["competition_scope"].strip(),
                    f"Day {day} ({data['name']}) club-era board must have non-empty competition_scope",
                )
            if data["name"] == "Premier League 2017/18":
                pl_day_data = data
            if data["name"] == "UEFA Champions League 2018/19":
                ucl_day_data = data

        self.assertGreater(club_era_count, 50)
        self.assertIsNotNone(pl_day_data, "Premier League 2017/18 must exist in 360-day schedule")
        pl_tied_names = {s["player_name"] for s in pl_day_data["tied_valid_scorers"]}
        self.assertIn("Riyad Mahrez", pl_tied_names)
        self.assertIn("Heung-min Son", pl_tied_names)
        self.assertIsNotNone(
            ucl_day_data, "UEFA Champions League 2018/19 must exist in 360-day schedule"
        )
        ucl_tied_names = {s["player_name"] for s in ucl_day_data["tied_valid_scorers"]}
        self.assertIn("Mohamed Salah", ucl_tied_names)

    def test_audit_top_scorers_flags_omitted_ties_missing_scope_and_low_cutoff(self):
        verifier = self._get_readonly_verifier()

        # 1. Omitted known tied-at-10th scorer must raise ERROR
        omitted_tie_board = {
            "name": "Premier League 2017/18",
            "scope_type": "season",
            "competition_scope": "",
            "tied_valid_scorers": [],
            "scorers": [
                {
                    "player_id": 148455,
                    "player_name": "Mohamed Salah",
                    "club_name": "Liverpool",
                    "goals": 32,
                    "appearances": 36,
                    "nationality": "Egypt",
                }
            ]
            + [
                {
                    "player_id": 50202 + i,
                    "player_name": f"PL Scorer {i}",
                    "club_name": "Chelsea",
                    "goals": 20 - i if i < 8 else 12,
                    "appearances": 34,
                    "nationality": "Belgium",
                }
                for i in range(9)
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(omitted_tie_board, {})
        ):
            verifier.audit_top_scorers(49)
        errs = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("Riyad Mahrez" in m and "Omitted tied-at-10th scorer" in m for m in errs),
            f"Expected omitted tied-at-10th scorer error, got: {errs}",
        )

        # 2. Club-era board missing competition_scope and low cutoff (<=10) on future day (>360) must ERROR
        verifier.issues = []
        low_club_era = {
            "name": "Brief FC (2012–2026)",
            "scope_type": "club_era",
            "competition_scope": "",
            "tied_valid_scorers": [],
            "scorers": [
                {
                    "player_id": 99100 + i,
                    "player_name": f"Brief Player {i}",
                    "club_name": "Brief FC",
                    "goals": 15 - i,
                    "appearances": 35,
                    "nationality": "France",
                }
                for i in range(10)
            ],
        }
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(low_club_era, {})
        ):
            verifier.audit_top_scorers(361)
        errs2 = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("missing top-flight/UEFA competition_scope label" in m for m in errs2),
            f"Expected missing competition_scope error, got: {errs2}",
        )
        self.assertTrue(
            any("cutoff <= 10 goals (6g)" in m for m in errs2),
            f"Expected low club-era cutoff error on future day 361, got: {errs2}",
        )

        # 3. Same low cutoff on legacy day (<=360) with scope present should only WARNING, not ERROR
        verifier.issues = []
        low_club_era["competition_scope"] = "Top-flight leagues & UEFA main tournaments only"
        with patch(
            "scripts.verify_daily_puzzles.load_top_scorers", return_value=(low_club_era, {})
        ):
            verifier.audit_top_scorers(160)
        cutoff_errs = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "ERROR" and "cutoff <= 10 goals" in i["message"]
        ]
        cutoff_warns = [
            i["message"]
            for i in verifier.issues
            if i["severity"] == "WARNING" and "cutoff <= 10 goals" in i["message"]
        ]
        self.assertEqual(cutoff_errs, [])
        self.assertTrue(cutoff_warns, "Expected WARNING for legacy low-cutoff club-era board")


if __name__ == "__main__":
    unittest.main()

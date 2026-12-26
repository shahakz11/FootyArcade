"""
tests/test_this_and_that_verifier.py — Unit tests for 'This & That' LLM Verifier
================================================================================
Fast, hermetic unittest suite (< 1s runtime) with mocked Gemini calls.
"""

import os
import sys
import csv
import json
import tempfile
import unittest
from unittest.mock import patch

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.verify_this_and_that_llm import (
    parse_json_response,
    verify_puzzle,
    update_puzzle_in_csv,
    get_gemini_api_key,
    _normalize_name,
)


class TestThisAndThatVerifier(unittest.TestCase):
    def setUp(self):
        self.mock_catalog = {
            _normalize_name("Frank Lampard"): {
                "Name": "Frank Lampard",
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 110000000,
            },
            _normalize_name("Rio Ferdinand"): {
                "Name": "Rio Ferdinand",
                "Nationality": "England",
                "Position": "Defender",
                "MarketValue": 80000000,
            },
            _normalize_name("Joe Cole"): {
                "Name": "Joe Cole",
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 35000000,
            },
            _normalize_name("Michael Carrick"): {
                "Name": "Michael Carrick",
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 30000000,
            },
            _normalize_name("Javier Mascherano"): {
                "Name": "Javier Mascherano",
                "Nationality": "Argentina",
                "Position": "Midfield",
                "MarketValue": 40000000,
            },
        }

    def _create_temp_csv(self, rows):
        fd, path = tempfile.mkstemp(suffix=".csv")
        os.close(fd)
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
        with open(path, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            for r in rows:
                writer.writerow(r)
        self.addCleanup(lambda: os.path.exists(path) and os.unlink(path))
        return path

    def test_parse_json_clean(self):
        """Test parsing valid clean JSON text."""
        raw = json.dumps(
            {
                "qualifying_players": ["Frank Lampard", "Carlos Tevez"],
                "confidence": 0.98,
                "notes": "Both won UCL and played for West Ham",
            }
        )
        parsed = parse_json_response(raw)
        self.assertIsNotNone(parsed)
        self.assertIn("qualifying_players", parsed)
        self.assertEqual(parsed["qualifying_players"], ["Frank Lampard", "Carlos Tevez"])
        self.assertEqual(parsed["confidence"], 0.98)

    def test_parse_json_markdown_fenced(self):
        """Test parsing markdown-fenced ```json ... ``` blocks."""
        fenced_1 = (
            "```json\n"
            "{\n"
            '  "qualifying_players": ["Frank Lampard", "Rio Ferdinand"],\n'
            '  "confidence": 0.95\n'
            "}\n"
            "```"
        )
        parsed_1 = parse_json_response(fenced_1)
        self.assertIsNotNone(parsed_1)
        self.assertEqual(parsed_1["qualifying_players"], ["Frank Lampard", "Rio Ferdinand"])

        fenced_2 = (
            "Here is the database check result:\n"
            "```\n"
            '{"qualifying_players": ["Joe Cole"]}\n'
            "```\n"
            "Hope this helps!"
        )
        parsed_2 = parse_json_response(fenced_2)
        self.assertIsNotNone(parsed_2)
        self.assertEqual(parsed_2["qualifying_players"], ["Joe Cole"])

        # Test embedded raw JSON
        embedded = 'Preamble: {"qualifying_players": ["Michael Carrick"]} Trailing thoughts.'
        parsed_3 = parse_json_response(embedded)
        self.assertIsNotNone(parsed_3)
        self.assertEqual(parsed_3["qualifying_players"], ["Michael Carrick"])

    @patch("scripts.verify_this_and_that_llm.call_gemini")
    def test_verify_puzzle_detects_missing(self, mock_gemini):
        """Test detecting qualifying players who are whitelisted but missing from existing answers."""
        mock_gemini.return_value = {
            "qualifying_players": ["Frank Lampard", "Rio Ferdinand", "Joe Cole"],
            "model_used": "gemini-2.5-flash",
        }

        csv_rows = [
            {
                "game_day": "1",
                "category": "trophy_club",
                "statement_a": "Won the UEFA Champions League",
                "statement_b": "Played for West Ham United",
                "statement_a_es": "Ganó la UEFA Champions League",
                "statement_b_es": "Jugó en el West Ham United",
                "total_answers": "2",
                "answer_names": json.dumps(["Frank Lampard", "Rio Ferdinand"]),
                "answer_details": json.dumps(
                    [
                        {
                            "name": "Frank Lampard",
                            "detail_a": "Won the UEFA Champions League",
                            "detail_b": "Played for West Ham United",
                        },
                        {
                            "name": "Rio Ferdinand",
                            "detail_a": "Won the UEFA Champions League",
                            "detail_b": "Played for West Ham United",
                        },
                    ]
                ),
            }
        ]
        csv_path = self._create_temp_csv(csv_rows)

        status, missing, model_used = verify_puzzle(1, csv_path=csv_path, catalog=self.mock_catalog)

        self.assertEqual(status, "ok")
        self.assertEqual(missing, ["Joe Cole"])
        self.assertEqual(model_used, "gemini-2.5-flash")

    @patch("scripts.verify_this_and_that_llm.call_gemini")
    def test_verify_puzzle_filters_unwhitelisted(self, mock_gemini):
        """Test that unwhitelisted hallucinated candidates are discarded."""
        mock_gemini.return_value = {
            "qualifying_players": ["Frank Lampard", "Fictional Footballer 123", "Imaginary Player"],
            "model_used": "gemini-2.5-flash",
        }

        csv_rows = [
            {
                "game_day": "1",
                "category": "trophy_club",
                "statement_a": "Won the UEFA Champions League",
                "statement_b": "Played for West Ham United",
                "statement_a_es": "Ganó la UEFA Champions League",
                "statement_b_es": "Jugó en el West Ham United",
                "total_answers": "1",
                "answer_names": json.dumps(["Frank Lampard"]),
                "answer_details": json.dumps(
                    [
                        {
                            "name": "Frank Lampard",
                            "detail_a": "Won the UEFA Champions League",
                            "detail_b": "Played for West Ham United",
                        },
                    ]
                ),
            }
        ]
        csv_path = self._create_temp_csv(csv_rows)
        queue_path = csv_path + ".review.jsonl"
        self.addCleanup(lambda: os.path.exists(queue_path) and os.unlink(queue_path))

        status, missing, model_used = verify_puzzle(
            1, csv_path=csv_path, catalog=self.mock_catalog, review_queue_path=queue_path
        )

        self.assertEqual(status, "ok")
        # "Fictional Footballer 123" and "Imaginary Player" must be discarded and routed to review sink
        self.assertEqual(missing, [])
        self.assertEqual(model_used, "gemini-2.5-flash")
        with open(queue_path, encoding="utf-8") as f:
            queued = [json.loads(line) for line in f if line.strip()]
        self.assertEqual(
            [q["correct"] for q in queued], ["Fictional Footballer 123", "Imaginary Player"]
        )

    @patch("scripts.verify_this_and_that_llm.call_gemini")
    def test_verify_puzzle_no_false_positives(self, mock_gemini):
        """Test that when all candidates returned are already in the puzzle, missing is empty."""
        mock_gemini.return_value = {
            "qualifying_players": ["Frank Lampard", "Rio Ferdinand"],
            "model_used": "gemini-2.5-flash-lite",
        }

        csv_rows = [
            {
                "game_day": "1",
                "category": "trophy_club",
                "statement_a": "Won the UEFA Champions League",
                "statement_b": "Played for West Ham United",
                "statement_a_es": "Ganó la UEFA Champions League",
                "statement_b_es": "Jugó en el West Ham United",
                "total_answers": "2",
                "answer_names": json.dumps(["Frank Lampard", "Rio Ferdinand"]),
                "answer_details": json.dumps(
                    [
                        {
                            "name": "Frank Lampard",
                            "detail_a": "Won the UEFA Champions League",
                            "detail_b": "Played for West Ham United",
                        },
                        {
                            "name": "Rio Ferdinand",
                            "detail_a": "Won the UEFA Champions League",
                            "detail_b": "Played for West Ham United",
                        },
                    ]
                ),
            }
        ]
        csv_path = self._create_temp_csv(csv_rows)

        status, missing, model_used = verify_puzzle(1, csv_path=csv_path, catalog=self.mock_catalog)

        self.assertEqual(status, "ok")
        self.assertEqual(missing, [])
        self.assertEqual(model_used, "gemini-2.5-flash-lite")

    def test_call_gemini_sends_key_in_header_not_query_string(self):
        from scripts.verify_this_and_that_llm import call_gemini

        captured = []

        class FakeResp:
            status = 200

            def read(self):
                return json.dumps(
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [{"text": '{"qualifying_players": ["Joe Cole"]}'}]
                                }
                            }
                        ]
                    }
                ).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=25):
            captured.append(req)
            return FakeResp()

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res = call_gemini("sys", "usr", use_search=True, api_key="INERT_TEST_GEMINI_KEY")

        self.assertEqual(len(captured), 1)
        req = captured[0]
        self.assertTrue(
            req.full_url.startswith("https://generativelanguage.googleapis.com/v1beta/models/")
        )
        self.assertTrue(req.full_url.endswith(":generateContent"))
        self.assertNotIn("key=", req.full_url)
        headers = {k.lower(): v for k, v in req.header_items()}
        self.assertEqual(headers.get("x-goog-api-key"), "INERT_TEST_GEMINI_KEY")
        self.assertEqual(res.get("qualifying_players"), ["Joe Cole"])

    def test_update_puzzle_in_csv_appends_under_9(self):
        """Test that --fix appends missing players up to the category cap (trophy_club=10, club_league=9)."""
        initial_answers = [f"Player {i}" for i in range(1, 9)]  # 8 players
        csv_rows = [
            {
                "game_day": "1",
                "category": "trophy_club",
                "statement_a": "Won the UEFA Champions League",
                "statement_b": "Played for West Ham United",
                "statement_a_es": "Ganó la UEFA Champions League",
                "statement_b_es": "Jugó en el West Ham United",
                "total_answers": str(len(initial_answers)),
                "answer_names": json.dumps(initial_answers),
                "answer_details": json.dumps([{"name": p} for p in initial_answers]),
            }
        ]
        csv_path = self._create_temp_csv(csv_rows)

        # 3 missing candidates, only 2 slots remaining for trophy_club (10 - 8 = 2)
        missing_candidates = ["Joe Cole", "Michael Carrick", "Javier Mascherano"]
        updated, added = update_puzzle_in_csv(
            1, missing_candidates, csv_path=csv_path, catalog=self.mock_catalog, dry_run=False
        )

        self.assertTrue(updated)
        self.assertEqual(added, ["Joe Cole", "Michael Carrick"])

        # Read back CSV
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(rows[0]["total_answers"], "10")
        final_names = json.loads(rows[0]["answer_names"])
        self.assertEqual(len(final_names), 10)
        self.assertIn("Joe Cole", final_names)
        self.assertIn("Michael Carrick", final_names)
        self.assertNotIn("Javier Mascherano", final_names)

        # Check detail structure
        details = json.loads(rows[0]["answer_details"])
        self.assertEqual(len(details), 10)
        jc_detail = next(d for d in details if d["name"] == "Joe Cole")
        self.assertEqual(jc_detail["nationality"], "England")
        self.assertEqual(jc_detail["position"], "Midfield")
        self.assertEqual(jc_detail["detail_a"], "Won the UEFA Champions League")
        self.assertEqual(jc_detail["detail_b"], "Played for West Ham United")

    def test_update_puzzle_in_csv_skips_when_pool_full(self):
        """Test that update_puzzle_in_csv does nothing when pool is at its category cap."""
        initial_10 = [f"Player {i}" for i in range(1, 11)]  # 10 players (trophy_club cap)
        initial_9 = [f"Player {i}" for i in range(1, 10)]  # 9 players (club_league cap)
        csv_rows = [
            {
                "game_day": "1",
                "category": "trophy_club",
                "statement_a": "A",
                "statement_b": "B",
                "statement_a_es": "A_es",
                "statement_b_es": "B_es",
                "total_answers": "10",
                "answer_names": json.dumps(initial_10),
                "answer_details": json.dumps([{"name": p} for p in initial_10]),
            },
            {
                "game_day": "2",
                "category": "club_league",
                "statement_a": "A",
                "statement_b": "B",
                "statement_a_es": "A_es",
                "statement_b_es": "B_es",
                "total_answers": "9",
                "answer_names": json.dumps(initial_9),
                "answer_details": json.dumps([{"name": p} for p in initial_9]),
            },
        ]
        csv_path = self._create_temp_csv(csv_rows)

        updated_tc, added_tc = update_puzzle_in_csv(
            1, ["Joe Cole"], csv_path=csv_path, catalog=self.mock_catalog
        )
        self.assertFalse(updated_tc)
        self.assertEqual(added_tc, [])

        updated_cl, added_cl = update_puzzle_in_csv(
            2, ["Joe Cole"], csv_path=csv_path, catalog=self.mock_catalog
        )
        self.assertFalse(updated_cl)
        self.assertEqual(added_cl, [])

    @patch("scripts.verify_this_and_that_llm.cross_examine_pool_with_ai")
    def test_verify_puzzle_fix_blocks_single_model_and_rolls_back_tier1_errors(
        self, mock_consensus
    ):
        csv_rows = [
            {
                "game_day": "1",
                "category": "club_club",
                "statement_a": "Played for West Ham United",
                "statement_b": "Played for Chelsea",
                "statement_a_es": "Jugó en el West Ham United",
                "statement_b_es": "Jugó en el Chelsea",
                "total_answers": "1",
                "answer_names": json.dumps(["Frank Lampard"]),
                "answer_details": json.dumps([{"name": "Frank Lampard"}]),
            }
        ]
        csv_path = self._create_temp_csv(csv_rows)
        queue_path = csv_path + ".review.jsonl"
        self.addCleanup(lambda: os.path.exists(queue_path) and os.unlink(queue_path))
        with open(csv_path, "rb") as f:
            original_bytes = f.read()

        # 1) Single-model unconfirmed response must refuse CSV write
        mock_consensus.return_value = {
            "status": "single_model_unconfirmed",
            "consensus": False,
            "missing_added": ["Joe Cole"],
            "primary_model": "gemini-3.8-flash",
            "secondary_model": "Unavailable",
        }
        status, missing, _ = verify_puzzle(
            1,
            csv_path=csv_path,
            catalog=self.mock_catalog,
            fix=True,
            dry_run=False,
            review_queue_path=queue_path,
            audit_fn=lambda *_args: [],
        )
        self.assertEqual(status, "unconfirmed")
        self.assertEqual(missing, [])
        with open(csv_path, "rb") as f:
            self.assertEqual(f.read(), original_bytes)

        # 2) Dry-run must not write CSV or review queue
        mock_consensus.return_value = {
            "status": "success",
            "consensus": True,
            "missing_added": ["Joe Cole", "Unindexed Ghost"],
            "primary_model": "gemini-3.8-flash",
            "secondary_model": "gemini-3.6-flash",
        }
        verify_puzzle(
            1,
            csv_path=csv_path,
            catalog=self.mock_catalog,
            fix=True,
            dry_run=True,
            report_sheet=True,
            review_queue_path=queue_path,
            audit_fn=lambda *_args: [],
        )
        with open(csv_path, "rb") as f:
            self.assertEqual(f.read(), original_bytes)
        self.assertFalse(os.path.exists(queue_path))

        # 3) 2-model consensus with Tier 1 failure rolls back exact bytes and routes unindexed candidate
        audit_calls = []

        def _fail_after_write(_gid, _pnum, _cp):
            audit_calls.append(1)
            return [] if len(audit_calls) == 1 else ["Tier 1 parity failure"]

        webhook_payloads = []
        with patch(
            "scripts.verify_daily_puzzles.send_webhook_report",
            side_effect=lambda **kw: webhook_payloads.append(kw) or True,
        ):
            status_rb, missing_rb, _ = verify_puzzle(
                1,
                csv_path=csv_path,
                catalog=self.mock_catalog,
                fix=True,
                dry_run=False,
                report_sheet=True,
                review_queue_path=queue_path,
                audit_fn=_fail_after_write,
            )
        self.assertEqual(status_rb, "ok")
        self.assertEqual(missing_rb, ["Joe Cole"])
        with open(csv_path, "rb") as f:
            self.assertEqual(f.read(), original_bytes)
        with open(queue_path, encoding="utf-8") as f:
            queued = [json.loads(line) for line in f if line.strip()]
        self.assertEqual([q["correct"] for q in queued], ["Unindexed Ghost"])
        self.assertEqual(len(webhook_payloads), 1)
        self.assertEqual(webhook_payloads[0]["flagged_reviews"][0]["correct"], "Unindexed Ghost")

    def test_update_puzzle_in_csv_dry_run(self):
        """Test that dry_run=True returns changes without modifying CSV."""
        initial_answers = ["Frank Lampard"]
        csv_rows = [
            {
                "game_day": "1",
                "category": "trophy_club",
                "statement_a": "A",
                "statement_b": "B",
                "statement_a_es": "A_es",
                "statement_b_es": "B_es",
                "total_answers": "1",
                "answer_names": json.dumps(initial_answers),
                "answer_details": json.dumps([{"name": "Frank Lampard"}]),
            }
        ]
        csv_path = self._create_temp_csv(csv_rows)

        updated, added = update_puzzle_in_csv(
            1, ["Joe Cole"], csv_path=csv_path, catalog=self.mock_catalog, dry_run=True
        )
        self.assertTrue(updated)
        self.assertEqual(added, ["Joe Cole"])

        # Ensure file content remains untouched
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(rows[0]["total_answers"], "1")
        self.assertEqual(json.loads(rows[0]["answer_names"]), ["Frank Lampard"])

    def test_get_gemini_api_key(self):
        """Test retrieval of GEMINI_API_KEY from environment."""
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test_env_key_12345"}):
            self.assertEqual(get_gemini_api_key(), "test_env_key_12345")

    def test_update_puzzle_in_csv_uses_atomic_write_and_preserves_file_on_error(self):
        """Test that update_puzzle_in_csv calls atomic_write_csv and leaves CSV intact on write error."""
        initial_answers = ["Frank Lampard"]
        csv_rows = [
            {
                "game_day": "1",
                "category": "trophy_club",
                "statement_a": "Won the UEFA Champions League",
                "statement_b": "Played for West Ham United",
                "statement_a_es": "Ganó la UEFA Champions League",
                "statement_b_es": "Jugó en el West Ham United",
                "total_answers": "1",
                "answer_names": json.dumps(initial_answers),
                "answer_details": json.dumps([{"name": "Frank Lampard"}]),
            }
        ]
        csv_path = self._create_temp_csv(csv_rows)
        with open(csv_path, encoding="utf-8") as f:
            original_contents = f.read()

        # Verify atomic_write_csv is invoked on successful update
        from scripts.llm_verify_utils import atomic_write_csv as real_atomic_write

        with patch(
            "scripts.verify_this_and_that_llm.atomic_write_csv", wraps=real_atomic_write
        ) as mock_atomic:
            updated, added = update_puzzle_in_csv(
                1, ["Joe Cole"], csv_path=csv_path, catalog=self.mock_catalog, dry_run=False
            )
        self.assertTrue(updated)
        self.assertEqual(added, ["Joe Cole"])
        self.assertEqual(mock_atomic.call_count, 1)

        # Reset file and simulate write error during atomic replace -> original CSV must stay intact
        with open(csv_path, "w", encoding="utf-8", newline="") as f:
            f.write(original_contents)

        with patch("os.replace", side_effect=OSError("Simulated disk failure")):
            with self.assertRaises(OSError):
                update_puzzle_in_csv(
                    1, ["Joe Cole"], csv_path=csv_path, catalog=self.mock_catalog, dry_run=False
                )

        with open(csv_path, encoding="utf-8") as f:
            after_error_contents = f.read()
        self.assertEqual(after_error_contents, original_contents)

    def test_update_puzzle_in_csv_syncs_valid_player_ids_and_detail_player_id(self):
        """update_puzzle_in_csv must update valid_player_ids and set player_id on new answer_details entries."""
        fd, path = tempfile.mkstemp(suffix=".csv")
        os.close(fd)
        self.addCleanup(lambda: os.path.exists(path) and os.unlink(path))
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
        with open(path, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fieldnames)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "category": "trophy_club",
                    "statement_a": "Won the UCL",
                    "statement_b": "Played for West Ham United",
                    "statement_a_es": "Ganó la UCL",
                    "statement_b_es": "Jugó en el West Ham",
                    "total_answers": "1",
                    "answer_names": json.dumps(["Frank Lampard"]),
                    "valid_player_ids": json.dumps([3163]),
                    "answer_details": json.dumps([{"name": "Frank Lampard", "player_id": 3163}]),
                }
            )

        catalog_with_ids = {
            _normalize_name("Frank Lampard"): {
                "Name": "Frank Lampard",
                "player_id": 3163,
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 110_000_000,
            },
            _normalize_name("Joe Cole"): {
                "Name": "Joe Cole",
                "player_id": 3876,
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 35_000_000,
            },
        }
        updated, added = update_puzzle_in_csv(
            1, ["Joe Cole"], csv_path=path, catalog=catalog_with_ids, dry_run=False
        )
        self.assertTrue(updated)
        self.assertEqual(added, ["Joe Cole"])

        with open(path, encoding="utf-8") as f:
            row = next(csv.DictReader(f))
        self.assertEqual(json.loads(row["answer_names"]), ["Frank Lampard", "Joe Cole"])
        self.assertEqual(json.loads(row["valid_player_ids"]), [3163, 3876])
        details = json.loads(row["answer_details"])
        self.assertEqual(details[1]["player_id"], 3876)

    def test_build_catalog_lookup_preserves_highest_ranked_homonym(self):
        from scripts.verify_this_and_that_llm import _build_catalog_lookup

        homonym_list = [
            {"Name": "Rodri", "player_id": 357565, "MarketValue": 130_000_000, "Aliases": []},
            {"Name": "Rodri", "player_id": 999999, "MarketValue": 1_500_000, "Aliases": []},
        ]
        lookup = _build_catalog_lookup(homonym_list)
        self.assertEqual(lookup["rodri"]["player_id"], 357565)
        self.assertEqual(lookup["rodri"]["MarketValue"], 130_000_000)

    def test_call_gemini_uses_rate_limiter(self):
        from scripts.verify_this_and_that_llm import call_gemini

        with patch(
            "scripts.verify_this_and_that_llm._call_gemini", return_value={"qualifying_players": []}
        ) as mock_call:
            call_gemini("sys", "usr", api_key="KEY")

        self.assertIsNotNone(mock_call.call_args.kwargs.get("rate_limiter"))

    @patch("scripts.verify_this_and_that_llm.call_gemini")
    def test_verify_puzzle_matches_nordic_polish_and_expands_catalog_aliases(self, mock_gemini):
        import shutil
        from scripts.verify_this_and_that_llm import verify_puzzle

        tmpdir = tempfile.mkdtemp(prefix="test_tat_nordic_alias_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        custom_csv = os.path.join(tmpdir, "custom_this_and_that.csv")
        fieldnames = [
            "game_day",
            "category",
            "statement_a",
            "statement_b",
            "total_answers",
            "answer_names",
            "valid_player_ids",
            "answer_details",
        ]
        with open(custom_csv, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(
                {
                    "game_day": "77",
                    "category": "club_club",
                    "statement_a": "Played in the Premier League",
                    "statement_b": "Played in Europe",
                    "total_answers": "4",
                    "answer_names": json.dumps(
                        [
                            "Martin Ødegaard",
                            "Łukasz Fabiański",
                            "Þórður Guðjónsson",
                            "Sergio Agüero",
                        ]
                    ),
                    "valid_player_ids": json.dumps([316264, 29692, 900001, 26399]),
                    "answer_details": json.dumps([]),
                }
            )

        mock_catalog = [
            {"Name": "Martin Ødegaard", "Aliases": [], "player_id": 316264},
            {"Name": "Łukasz Fabiański", "Aliases": [], "player_id": 29692},
            {"Name": "Þórður Guðjónsson", "Aliases": [], "player_id": 900001},
            {"Name": "Sergio Agüero", "Aliases": ["Kun Agüero"], "player_id": 26399},
            {"Name": "Bukayo Saka", "Aliases": [], "player_id": 433177},
        ]
        mock_gemini.return_value = {
            "qualifying_players": [
                "Martin Odegaard",
                "Lukasz Fabianski",
                "Thordur Gudjonsson",
                "Kun Aguero",
                "Bukayo Saka",
            ],
            "model_used": "gemini-2.5-flash",
        }

        status, missing, _ = verify_puzzle(77, csv_path=custom_csv, catalog=mock_catalog)
        self.assertEqual(status, "ok")
        self.assertEqual(missing, ["Bukayo Saka"])

    def test_call_gemini_wires_health_tracker_and_circuit_breaks_terminal_errors(self):
        import io
        import urllib.error
        from email.message import Message
        from scripts.llm_verify_utils import (
            NON_RETRYABLE_HTTP_CODES,
            ModelHealthTracker,
            ProviderRateLimiter,
        )
        from scripts.verify_this_and_that_llm import call_gemini

        with patch(
            "scripts.verify_this_and_that_llm._call_gemini",
            return_value={"qualifying_players": []},
        ) as mock_call:
            call_gemini("sys", "usr", api_key="KEY")
        self.assertIsInstance(mock_call.call_args.kwargs.get("health_tracker"), ModelHealthTracker)
        self.assertEqual(
            mock_call.call_args.kwargs.get("non_retryable_codes"), NON_RETRYABLE_HTTP_CODES
        )

        cases = [
            (404, "Not Found", b'{"error": {"status": "NOT_FOUND", "message": "model not found"}}'),
            (403, "Forbidden", b'{"error": {"status": "PERMISSION_DENIED", "message": "denied"}}'),
            (
                429,
                "Too Many Requests",
                b'{"error": {"status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded for requests_per_day"}}',
            ),
        ]
        for status_code, reason, body_bytes in cases:
            with self.subTest(status_code=status_code):
                tracker = ModelHealthTracker()
                limiter = ProviderRateLimiter(min_interval_sec=0.0)
                attempted_models = []

                class _OkResp:
                    status = 200

                    def read(self):
                        return json.dumps(
                            {
                                "candidates": [
                                    {
                                        "content": {
                                            "parts": [
                                                {
                                                    "text": '{"qualifying_players": ["Frank Lampard"]}'
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        ).encode("utf-8")

                    def __enter__(self):
                        return self

                    def __exit__(self, *args):
                        return False

                def fake_urlopen(req, timeout=25):
                    model_name = req.full_url.split("/models/")[1].split(":")[0]
                    attempted_models.append(model_name)
                    if model_name == "bad-model":
                        raise urllib.error.HTTPError(
                            req.full_url,
                            status_code,
                            reason,
                            Message(),
                            io.BytesIO(body_bytes),
                        )
                    return _OkResp()

                with patch("urllib.request.urlopen", side_effect=fake_urlopen):
                    res1 = call_gemini(
                        "sys",
                        "usr",
                        api_key="KEY",
                        rate_limiter=limiter,
                        health_tracker=tracker,
                        models=["bad-model", "good-model"],
                    )
                    res2 = call_gemini(
                        "sys",
                        "usr",
                        api_key="KEY",
                        rate_limiter=limiter,
                        health_tracker=tracker,
                        models=["bad-model", "good-model"],
                    )

                self.assertEqual(res1["model_used"], "good-model")
                self.assertEqual(res2["model_used"], "good-model")
                self.assertTrue(tracker.is_unhealthy("gemini", "bad-model"))
                self.assertEqual(attempted_models, ["bad-model", "good-model", "good-model"])

    def test_league_membership_index_excludes_homonym_false_players_and_retains_valid_stars(self):
        """ID-keyed league_membership_index.json excludes all non-SA1/MLS1 homonym players and retains valid stars."""
        index_path = os.path.join(PROJECT_ROOT, "data", "league_membership_index.json")
        self.assertTrue(os.path.exists(index_path))
        with open(index_path, encoding="utf-8") as f:
            comps = json.load(f)["competitions"]

        sa1_pids = set(comps["SA1"]["player_ids"])
        mls1_pids = set(comps["MLS1"]["player_ids"])

        # Confirmed non-Saudi homonym players must be absent from SA1
        false_sa1_pids = {
            5775: "Fabio Cannavaro (Al-Ahli UAE)",
            5438: "Olivier Kapo (Al-Ahli Doha)",
            4188: "Ricardo Quaresma (Al-Ahli UAE)",
            85148: "Julian Draxler (Al-Ahli Doha)",
            5571: "Kaba Diawara (Al-Ittihad Doha / Al-Gharafa)",
            13902: "Hussein Yasser (Al-Ahli Doha)",
            1396: "Ewerthon (Al-Ahli Doha)",
        }
        for pid, desc in false_sa1_pids.items():
            self.assertNotIn(pid, sa1_pids, f"{desc} (pid={pid}) must not be in SA1 player_ids")

        # Confirmed non-MLS homonym player must be absent from MLS1
        self.assertNotIn(
            5974,
            mls1_pids,
            "Matuzalém (Miami FC, pid=5974) must not be in MLS1 player_ids",
        )

        # Valid Saudi Pro League & MLS players must be present
        valid_sa1_pids = {
            340879: "Merih Demiral (Al-Ahli Saudi)",
            225083: "N'Golo Kanté (Al-Ittihad Jeddah)",
            442531: "Edouard Mendy (Al-Ahli Saudi)",
            141050: "Danilo Pereira (Al-Ittihad Jeddah)",
            395516: "Moussa Diaby (Al-Ittihad Jeddah)",
            68290: "Neymar (Al-Hilal)",
        }
        for pid, desc in valid_sa1_pids.items():
            self.assertIn(pid, sa1_pids, f"{desc} (pid={pid}) must remain in SA1 player_ids")

        valid_mls1_pids = {
            39153: "Gonzalo Higuaín (Inter Miami)",
            3182: "Ashley Cole (LA Galaxy)",
        }
        for pid, desc in valid_mls1_pids.items():
            self.assertIn(pid, mls1_pids, f"{desc} (pid={pid}) must remain in MLS1 player_ids")

    def test_audit_supporting_datasets_enforces_league_membership_index_parity(self):
        """PuzzleVerifier.audit_supporting_datasets passes on live index and rejects unmapped club_id/player_id."""
        import tempfile

        from scripts.verify_daily_puzzles import PuzzleVerifier

        verifier = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier.audit_supporting_datasets(root_dir=PROJECT_ROOT)
        lmi_errors = [
            i
            for i in verifier.issues
            if i["severity"] == "ERROR" and i["game_id"] == "league_membership_index"
        ]
        self.assertEqual(
            lmi_errors,
            [],
            f"Expected 0 league_membership_index errors on live files, got: {lmi_errors}",
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            import shutil

            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)
            shutil.copyfile(
                os.path.join(PROJECT_ROOT, "data", "nationality_taxonomy.json"),
                os.path.join(tmpdir, "data", "nationality_taxonomy.json"),
            )
            synthetic_index = {
                "version": 1,
                "sources": ["synthetic"],
                "competitions": {
                    "GB1": {
                        "league_name": "Premier League",
                        "club_ids": [11, 9999999],
                        "player_ids": [3207, 9999998],
                    }
                },
            }
            with open(
                os.path.join(tmpdir, "data", "league_membership_index.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(synthetic_index, f)

            verifier2 = PuzzleVerifier(fix_mode=False, dry_run=True)
            verifier2.audit_supporting_datasets(root_dir=tmpdir)
            errs = [
                i["message"]
                for i in verifier2.issues
                if i["severity"] == "ERROR" and i["game_id"] == "league_membership_index"
            ]
            self.assertTrue(
                any("club_id=9999999" in m and "missing from all_clubs.json" in m for m in errs),
                f"Expected unmapped club_id ERROR, got: {errs}",
            )
            self.assertTrue(
                any(
                    "player_id=9999998" in m and "missing from all_players.json" in m for m in errs
                ),
                f"Expected unmapped player_id ERROR, got: {errs}",
            )


if __name__ == "__main__":
    unittest.main()

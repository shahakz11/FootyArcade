import csv
import json
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch
from scripts.verify_anyone_but_llm import (
    load_all_players_catalog,
    parse_json_response,
    verify_puzzle,
    verify_puzzle_table,
)


class TestAnyoneButVerifier(unittest.TestCase):
    def test_parse_json_response_clean(self):
        txt = '{"qualifying_players": ["Ederson", "Ruben Dias"], "confidence": 0.95}'
        parsed = parse_json_response(txt)
        self.assertIsNotNone(parsed)
        self.assertEqual(len(parsed["qualifying_players"]), 2)

    def test_parse_json_response_markdown_fenced(self):
        txt = '```json\n{"qualifying_players": ["Ederson"], "confidence": 1.0}\n```'
        parsed = parse_json_response(txt)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["qualifying_players"], ["Ederson"])

    def test_parse_json_response_noisy(self):
        txt = 'Here is the result:\n{"qualifying_players": ["Javi Garcia"]}\nHope that helps!'
        parsed = parse_json_response(txt)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["qualifying_players"], ["Javi Garcia"])

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_detects_missing(self, mock_gemini):
        mock_gemini.return_value = {
            "qualifying_players": ["Ederson", "Ruben Dias", "Claudio Bravo"],
            "model_used": "gemini-2.5-flash",
        }
        existing = ["Ederson", "Ruben Dias"]
        status, missing, model = verify_puzzle_table(
            "Bernardo Silva", "Played for Manchester City", existing
        )
        self.assertEqual(status, "ok")
        self.assertIn("Claudio Bravo", missing)
        self.assertNotIn("Ederson", missing)
        self.assertNotIn("Bernardo Silva", missing)

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_excludes_excluded_star(self, mock_gemini):
        # Ensure that even if Gemini accidentally returns the excluded star, it is filtered out
        mock_gemini.return_value = {
            "qualifying_players": ["Bernardo Silva", "Ederson"],
            "model_used": "gemini-2.5-flash",
        }
        existing = ["Ederson"]
        status, missing, model = verify_puzzle_table(
            "Bernardo Silva", "Played for Benfica", existing
        )
        self.assertEqual(status, "ok")
        self.assertEqual(missing, [])

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_enforces_peak_value_cutoff(self, mock_gemini):
        # Test that candidates below verified peak_market_value (including synthetic MarketValue floors) are rejected
        mock_gemini.return_value = {
            "qualifying_players": ["Axel Witsel", "Angel Di Maria", "Ruben Dias"],
            "model_used": "gemini-2.5-flash",
        }
        existing = []
        mock_catalog = {
            "axel witsel": {
                "Name": "Axel Witsel",
                "MarketValue": 40_000_000,
                "peak_market_value": 40_000_000,
            },
            "angel di maria": {
                "Name": "Ángel Di María",
                "MarketValue": 80_000_000,
                "peak_market_value": 65_000_000,
            },
            "ruben dias": {
                "Name": "Rúben Dias",
                "MarketValue": 80_000_000,
                "peak_market_value": 80_000_000,
            },
        }
        status, missing, model = verify_puzzle_table(
            "Bernardo Silva",
            "Played for Benfica (peak market value ≥ €80M)",
            existing,
            catalog=mock_catalog,
            career_stats_lookup={"by_id": {}, "by_name": {}},
        )
        self.assertEqual(status, "ok")
        self.assertIn("Rúben Dias", missing)
        self.assertNotIn("Ángel Di María", missing)
        self.assertNotIn("Axel Witsel", missing)

    def test_load_all_players_catalog_includes_aliases(self):
        tmpdir = tempfile.mkdtemp(prefix="test_ab_catalog_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        cat_path = os.path.join(tmpdir, "all_players.json")
        with open(cat_path, "w", encoding="utf-8") as f:
            json.dump(
                [{"Name": "Ángel Di María", "Aliases": ["Fideo"], "MarketValue": 80_000_000}],
                f,
            )
        cat = load_all_players_catalog(catalog_path=cat_path)
        self.assertIn("angel di maria", cat)
        self.assertIn("fideo", cat)
        self.assertEqual(cat["fideo"]["Name"], "Ángel Di María")

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_resolves_aliases_dedupes_and_rejects_unindexed(self, mock_gemini):
        mock_catalog = {
            "cristiano ronaldo": {
                "Name": "Cristiano Ronaldo",
                "Aliases": ["CR7"],
                "MarketValue": 120_000_000,
            },
            "angel di maria": {
                "Name": "Ángel Di María",
                "Aliases": ["Fideo"],
                "MarketValue": 80_000_000,
            },
            "sergio aguero": {
                "Name": "Sergio Agüero",
                "Aliases": ["Kun Agüero"],
                "MarketValue": 80_000_000,
            },
        }
        mock_gemini.return_value = {
            "qualifying_players": [
                "CR7",  # alias of excluded_star -> must be excluded
                "Kun Aguero",  # alias of existing answer -> must be deduped
                "Fideo",  # alias of valid missing player -> must resolve to canonical Name
                "Ángel Di María",  # duplicate of Fideo -> must be deduped
                "Hallucinated Fake Player 999",  # unindexed -> must be rejected
            ],
            "model_used": "gemini-2.5-flash",
        }
        status, missing, _ = verify_puzzle_table(
            "Cristiano Ronaldo",
            "Played for Real Madrid",
            ["Sergio Agüero"],
            catalog=mock_catalog,
        )
        self.assertEqual(status, "ok")
        self.assertEqual(missing, ["Ángel Di María"])

    @patch("scripts.verify_anyone_but_llm.cross_examine_pool_with_ai")
    @patch("scripts.verify_anyone_but_llm.load_anyone_but")
    def test_verify_puzzle_fix_and_dry_run_prevent_unindexed_csv_writes(
        self, mock_load, mock_consensus
    ):
        tmpdir = tempfile.mkdtemp(prefix="test_ab_fix_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        csv_path = os.path.join(tmpdir, "daily_anyone_but_games.csv")
        queue_path = os.path.join(tmpdir, "review_queue.jsonl")
        fieldnames = ["game_day", "table_number", "table_label", "answers", "answer_count"]
        with open(csv_path, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(
                {
                    "game_day": "1",
                    "table_number": "1",
                    "table_label": "Played for Benfica",
                    "answers": json.dumps(["Ederson"]),
                    "answer_count": "1",
                }
            )

        mock_load.return_value = (
            {
                "excluded_player": "Bernardo Silva",
                "tables": [
                    {"table_number": 1, "label": "Played for Benfica", "answers": ["Ederson"]}
                ],
            },
            {},
        )
        mock_catalog = {
            "ederson": {"Name": "Ederson", "Aliases": [], "MarketValue": 70_000_000},
            "angel di maria": {
                "Name": "Ángel Di María",
                "Aliases": ["Fideo"],
                "MarketValue": 80_000_000,
            },
        }
        mock_consensus.return_value = {
            "status": "success",
            "consensus": True,
            "missing_added": ["Fideo", "Unindexed Ghost Player"],
            "primary_model": "gemini-3.8-flash",
            "secondary_model": "gemini-3.6-flash",
        }

        # Dry run must not modify CSV or create review queue
        verify_puzzle(
            1,
            fix=True,
            dry_run=True,
            catalog=mock_catalog,
            csv_path=csv_path,
            review_queue_path=queue_path,
            audit_fn=lambda *_args: [],
        )
        with open(csv_path, encoding="utf-8") as f:
            dry_rows = list(csv.DictReader(f))
        self.assertEqual(json.loads(dry_rows[0]["answers"]), ["Ederson"])
        self.assertFalse(os.path.exists(queue_path))

        # Real --fix writes canonical Name, rejects unindexed player from CSV, and routes unindexed to review sink
        verify_puzzle(
            1,
            fix=True,
            dry_run=False,
            catalog=mock_catalog,
            csv_path=csv_path,
            review_queue_path=queue_path,
            audit_fn=lambda *_args: [],
        )
        with open(csv_path, encoding="utf-8") as f:
            fixed_rows = list(csv.DictReader(f))
        answers = json.loads(fixed_rows[0]["answers"])
        self.assertIn("Ángel Di María", answers)
        self.assertNotIn("Unindexed Ghost Player", answers)
        self.assertEqual(fixed_rows[0]["answer_count"], "2")
        with open(queue_path, encoding="utf-8") as f:
            queued = [json.loads(line) for line in f if line.strip()]
        self.assertEqual(len(queued), 1)
        self.assertEqual(queued[0]["correct"], "Unindexed Ghost Player")
        self.assertEqual(queued[0]["category"], "unindexed_candidate")

    def test_call_gemini_sends_key_in_header_not_query_string(self):
        from scripts.verify_anyone_but_llm import call_gemini

        captured = []

        class FakeResp:
            status = 200

            def read(self):
                return json.dumps(
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [{"text": '{"qualifying_players": ["Ederson"]}'}]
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
        self.assertEqual(res.get("qualifying_players"), ["Ederson"])

    def test_build_catalog_lookup_preserves_highest_ranked_homonym(self):
        from scripts.verify_anyone_but_llm import _build_catalog_lookup

        homonym_list = [
            {"Name": "Rodri", "player_id": 357565, "MarketValue": 130_000_000, "Aliases": []},
            {"Name": "Rodri", "player_id": 999999, "MarketValue": 1_500_000, "Aliases": []},
        ]
        lookup = _build_catalog_lookup(homonym_list)
        self.assertEqual(lookup["rodri"]["player_id"], 357565)
        self.assertEqual(lookup["rodri"]["MarketValue"], 130_000_000)

    def test_call_gemini_uses_rate_limiter(self):
        from scripts.verify_anyone_but_llm import call_gemini

        acquired = []

        class _FakeLimiter:
            def acquire(self, provider):
                acquired.append(provider)

            def backoff(self, provider, delay):
                pass

        with patch(
            "scripts.verify_anyone_but_llm._call_gemini", return_value={"ok": True}
        ) as mock_call:
            res = call_gemini("sys", "usr", api_key="KEY", rate_limiter=_FakeLimiter())

        self.assertTrue(res["ok"])
        self.assertIsNotNone(mock_call.call_args.kwargs.get("rate_limiter"))

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_matches_nordic_polish_and_aliases(self, mock_gemini):
        mock_catalog = [
            {
                "Name": "Martin Ødegaard",
                "Aliases": ["Odegaard"],
                "player_id": 316264,
                "MarketValue": 110_000_000,
            },
            {
                "Name": "Łukasz Fabiański",
                "Aliases": ["Fabianski"],
                "player_id": 29692,
                "MarketValue": 8_000_000,
            },
            {
                "Name": "Þórður Guðjónsson",
                "Aliases": ["Thordur Gudjonsson"],
                "player_id": 900001,
                "MarketValue": 5_000_000,
            },
            {
                "Name": "Bukayo Saka",
                "Aliases": [],
                "player_id": 433177,
                "MarketValue": 140_000_000,
            },
        ]
        mock_gemini.return_value = {
            "qualifying_players": [
                "Martin Odegaard",
                "Lukasz Fabianski",
                "Thordur Gudjonsson",
                "Bukayo Saka",
            ],
            "model_used": "gemini-2.5-flash",
        }
        status, missing, _ = verify_puzzle_table(
            "Erling Haaland",
            "Played in the Premier League",
            ["Martin Ødegaard", "Łukasz Fabiański", "Þórður Guðjónsson"],
            catalog=mock_catalog,
        )
        self.assertEqual(status, "ok")
        self.assertEqual(missing, ["Bukayo Saka"])

    @patch("scripts.verify_anyone_but_llm.cross_examine_pool_with_ai")
    def test_verify_puzzle_loads_from_custom_csv_path(self, mock_consensus):
        tmpdir = tempfile.mkdtemp(prefix="test_ab_custom_csv_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        custom_csv = os.path.join(tmpdir, "custom_anyone_but.csv")
        queue_path = os.path.join(tmpdir, "review_queue.jsonl")
        fieldnames = [
            "game_day",
            "excluded_player",
            "excluded_player_id",
            "total_tables",
            "table_number",
            "table_label",
            "answers",
            "answer_player_ids",
            "answer_count",
        ]
        with open(custom_csv, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerow(
                {
                    "game_day": "999",
                    "excluded_player": "Erling Haaland",
                    "excluded_player_id": "418560",
                    "total_tables": "1",
                    "table_number": "1",
                    "table_label": "Played for Arsenal",
                    "answers": json.dumps(["Martin Ødegaard"]),
                    "answer_player_ids": json.dumps([316264]),
                    "answer_count": "1",
                }
            )
        mock_catalog = [
            {
                "Name": "Martin Ødegaard",
                "Aliases": [],
                "player_id": 316264,
                "MarketValue": 110_000_000,
            },
            {"Name": "Bukayo Saka", "Aliases": [], "player_id": 433177, "MarketValue": 140_000_000},
        ]
        mock_consensus.return_value = {
            "status": "success",
            "consensus": True,
            "missing_added": ["Martin Odegaard", "Bukayo Saka"],
            "primary_model": "gemini-3.8-flash",
            "secondary_model": "gemini-3.6-flash",
        }
        all_ok = verify_puzzle(
            999,
            fix=True,
            dry_run=False,
            catalog=mock_catalog,
            csv_path=custom_csv,
            review_queue_path=queue_path,
            audit_fn=lambda *_args: [],
        )
        self.assertFalse(all_ok)
        with open(custom_csv, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        self.assertEqual(json.loads(rows[0]["answers"]), ["Martin Ødegaard", "Bukayo Saka"])
        self.assertEqual(rows[0]["answer_count"], "2")

    def test_call_gemini_wires_health_tracker_and_circuit_breaks_terminal_errors(self):
        import io
        import urllib.error
        from email.message import Message
        from scripts.llm_verify_utils import (
            NON_RETRYABLE_HTTP_CODES,
            ModelHealthTracker,
            ProviderRateLimiter,
        )
        from scripts.verify_anyone_but_llm import call_gemini

        with patch(
            "scripts.verify_anyone_but_llm._call_gemini", return_value={"qualifying_players": []}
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
                                                {"text": '{"qualifying_players": ["Ederson"]}'}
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

    @patch("scripts.verify_anyone_but_llm.call_gemini")
    def test_verify_puzzle_table_enforces_career_goals_cutoff_and_routes_missing_stats(
        self, mock_gemini
    ):
        mock_catalog = {
            "low scorer": {
                "Name": "Low Scorer",
                "player_id": 1001,
                "MarketValue": 50_000_000,
            },
            "top scorer": {
                "Name": "Top Scorer",
                "player_id": 1002,
                "MarketValue": 50_000_000,
            },
            "untracked legend": {
                "Name": "Untracked Legend",
                "player_id": 1003,
                "MarketValue": 50_000_000,
            },
        }
        mock_career_stats = {
            "by_id": {
                "1001": {"player_id": 1001, "name": "Low Scorer", "overall": {"total_goals": 95}},
                "1002": {"player_id": 1002, "name": "Top Scorer", "overall": {"total_goals": 180}},
            },
            "by_name": {
                "low scorer": {
                    "player_id": 1001,
                    "name": "Low Scorer",
                    "overall": {"total_goals": 95},
                },
                "top scorer": {
                    "player_id": 1002,
                    "name": "Top Scorer",
                    "overall": {"total_goals": 180},
                },
            },
        }
        mock_gemini.return_value = {
            "qualifying_players": ["Low Scorer", "Top Scorer", "Untracked Legend"],
            "model_used": "gemini-2.5-flash",
        }
        status, missing, _ = verify_puzzle_table(
            "Lionel Messi",
            "Argentinian with 150+ career goals",
            [],
            catalog=mock_catalog,
            career_stats_lookup=mock_career_stats,
        )
        self.assertEqual(status, "ok")
        self.assertEqual(missing, ["Top Scorer"])

    def test_shared_numeric_cutoff_helper_direct(self):
        from scripts.llm_verify_utils import (
            evaluate_anyone_but_numeric_cutoffs,
            parse_anyone_but_numeric_cutoffs,
        )

        self.assertEqual(
            parse_anyone_but_numeric_cutoffs("Played for Benfica (peak market value ≥ €80M)"),
            {"min_market_value": 80_000_000, "min_career_goals": 0},
        )
        self.assertEqual(
            parse_anyone_but_numeric_cutoffs("Brazilian with 200+ career goals"),
            {"min_market_value": 0, "min_career_goals": 200},
        )

        empty_stats_lookup = {"by_id": {}, "by_name": {}}
        dec_mv, _ = evaluate_anyone_but_numeric_cutoffs(
            "Played for Benfica (peak market value ≥ €80M)",
            {"Name": "Low MV", "MarketValue": 975_000, "peak_market_value": 975_000},
            career_stats_lookup=empty_stats_lookup,
        )
        self.assertEqual(dec_mv, "reject")

        # Synthetic €80M MarketValue floor on a €12M player must be rejected
        dec_synthetic_low, _ = evaluate_anyone_but_numeric_cutoffs(
            "Played for Benfica (peak market value ≥ €80M)",
            {
                "Name": "Jonas",
                "player_id": 50143,
                "MarketValue": 80_000_000,
                "autocomplete_weight": 80_000_000,
                "peak_market_value": 12_000_000,
            },
            career_stats_lookup={
                "by_id": {
                    "50143": {"player_id": 50143, "name": "Jonas", "peak_market_value": 12_000_000}
                },
                "by_name": {},
            },
        )
        self.assertEqual(dec_synthetic_low, "reject")

        # Unprofiled pre-Transfermarkt legend with €180M MarketValue and peak_market_value=None must route to review
        dec_unprofiled, reason_unprofiled = evaluate_anyone_but_numeric_cutoffs(
            "Played for Santos (peak market value ≥ €80M)",
            {
                "Name": "Pelé",
                "player_id": "custom:player:pele-brazil-attack",
                "MarketValue": 180_000_000,
                "autocomplete_weight": 180_000_000,
                "peak_market_value": None,
            },
            career_stats_lookup=empty_stats_lookup,
        )
        self.assertEqual(dec_unprofiled, "review")
        self.assertIn("peak_market_value", reason_unprofiled)

        # Verified peak_market_value meeting cutoff passes
        dec_verified_pass, _ = evaluate_anyone_but_numeric_cutoffs(
            "Played for Benfica (peak market value ≥ €80M)",
            {
                "Name": "Rúben Dias",
                "player_id": 258004,
                "MarketValue": 80_000_000,
                "peak_market_value": 80_000_000,
            },
            career_stats_lookup={
                "by_id": {
                    "258004": {
                        "player_id": 258004,
                        "name": "Rúben Dias",
                        "peak_market_value": 80_000_000,
                    }
                },
                "by_name": {},
            },
        )
        self.assertEqual(dec_verified_pass, "pass")

        stats_lookup = {
            "by_id": {
                "42": {"player_id": 42, "name": "Goal Machine", "overall": {"total_goals": 210}}
            },
            "by_name": {},
        }
        dec_ok, _ = evaluate_anyone_but_numeric_cutoffs(
            "Brazilian with 200+ career goals",
            {"Name": "Goal Machine", "player_id": 42},
            career_stats_lookup=stats_lookup,
        )
        self.assertEqual(dec_ok, "pass")

        dec_review, reason_review = evaluate_anyone_but_numeric_cutoffs(
            "Brazilian with 200+ career goals",
            {"Name": "Missing Stats Player", "player_id": 999999},
            career_stats_lookup=stats_lookup,
        )
        self.assertEqual(dec_review, "review")
        self.assertIn("player_career_stats_summary.json", reason_review)

    @patch("scripts.verify_anyone_but_llm.cross_examine_pool_with_ai")
    def test_verify_puzzle_fix_blocks_single_model_and_rolls_back_tier1_errors(
        self, mock_consensus
    ):
        tmpdir = tempfile.mkdtemp(prefix="test_ab_consensus_rb_")
        self.addCleanup(lambda: shutil.rmtree(tmpdir, ignore_errors=True))
        csv_path = os.path.join(tmpdir, "daily_anyone_but_games.csv")
        queue_path = os.path.join(tmpdir, "review_queue.jsonl")
        fieldnames = [
            "game_day",
            "excluded_player",
            "excluded_player_id",
            "total_tables",
            "table_number",
            "table_label",
            "answers",
            "answer_player_ids",
            "answer_count",
        ]
        with open(csv_path, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fieldnames)
            w.writeheader()
            w.writerow(
                {
                    "game_day": "10",
                    "excluded_player": "Lionel Messi",
                    "excluded_player_id": "28003",
                    "total_tables": "1",
                    "table_number": "1",
                    "table_label": "Argentinian with 150+ career goals",
                    "answers": json.dumps(["Sergio Agüero"]),
                    "answer_player_ids": json.dumps([26399]),
                    "answer_count": "1",
                }
            )
        with open(csv_path, "rb") as f:
            original_bytes = f.read()

        mock_catalog = [
            {"Name": "Sergio Agüero", "player_id": 26399, "MarketValue": 80_000_000},
            {"Name": "Top Scorer", "player_id": 1002, "MarketValue": 50_000_000},
            {"Name": "Untracked Legend", "player_id": 1003, "MarketValue": 50_000_000},
        ]
        mock_stats = {
            "by_id": {
                "1002": {"player_id": 1002, "name": "Top Scorer", "overall": {"total_goals": 180}},
            },
            "by_name": {},
        }

        # 1) Single-model unconfirmed response must NOT mutate CSV
        mock_consensus.return_value = {
            "status": "single_model_unconfirmed",
            "consensus": False,
            "missing_added": ["Top Scorer"],
            "primary_model": "gemini-3.8-flash",
            "secondary_model": "Unavailable",
        }
        verify_puzzle(
            10,
            fix=True,
            dry_run=False,
            catalog=mock_catalog,
            csv_path=csv_path,
            career_stats_lookup=mock_stats,
            review_queue_path=queue_path,
            audit_fn=lambda *_args: [],
        )
        with open(csv_path, "rb") as f:
            self.assertEqual(f.read(), original_bytes)

        # 2) 2-model consensus with new Tier 1 error restores exact CSV bytes AND routes review candidates
        mock_consensus.return_value = {
            "status": "success",
            "consensus": True,
            "missing_added": ["Top Scorer", "Untracked Legend"],
            "primary_model": "gemini-3.8-flash",
            "secondary_model": "gemini-3.6-flash",
        }
        audit_calls = []

        def _fail_after_write(_gid, _pnum, _cp):
            audit_calls.append(1)
            return [] if len(audit_calls) == 1 else ["Tier 1 mismatch after write"]

        webhook_payloads = []
        with patch(
            "scripts.verify_daily_puzzles.send_webhook_report",
            side_effect=lambda **kw: webhook_payloads.append(kw) or True,
        ):
            verify_puzzle(
                10,
                fix=True,
                dry_run=False,
                catalog=mock_catalog,
                csv_path=csv_path,
                career_stats_lookup=mock_stats,
                report_sheet=True,
                review_queue_path=queue_path,
                audit_fn=_fail_after_write,
            )

        with open(csv_path, "rb") as f:
            self.assertEqual(f.read(), original_bytes)
        with open(queue_path, encoding="utf-8") as f:
            queued = [json.loads(line) for line in f if line.strip()]
        self.assertEqual(len(queued), 1)
        self.assertEqual(queued[0]["correct"], "Untracked Legend")
        self.assertEqual(queued[0]["category"], "cutoff_review")
        self.assertEqual(len(webhook_payloads), 1)
        self.assertEqual(webhook_payloads[0]["flagged_reviews"][0]["correct"], "Untracked Legend")

    @patch("scripts.verify_anyone_but_llm.load_anyone_but")
    def test_verify_puzzle_returns_false_on_ai_errors_and_shares_trackers(self, mock_load):
        from scripts.llm_verify_utils import ModelHealthTracker, ProviderRateLimiter

        mock_load.return_value = (
            {
                "excluded_player": "Bernardo Silva",
                "tables": [
                    {"table_number": 1, "label": "Played for Benfica", "answers": ["Ederson"]}
                ],
            },
            {},
        )
        mock_catalog = {"ederson": {"Name": "Ederson", "Aliases": [], "MarketValue": 70_000_000}}
        tracker = ModelHealthTracker()
        limiter = ProviderRateLimiter(min_interval_sec=0.0)

        with patch(
            "scripts.verify_anyone_but_llm.call_gemini",
            return_value={"status": "error", "reason": "HTTP 429 Too Many Requests"},
        ) as mock_gemini:
            ok_check = verify_puzzle(
                1,
                fix=False,
                catalog=mock_catalog,
                health_tracker=tracker,
                rate_limiter=limiter,
            )
        self.assertFalse(ok_check)
        self.assertIs(mock_gemini.call_args.kwargs.get("health_tracker"), tracker)
        self.assertIs(mock_gemini.call_args.kwargs.get("rate_limiter"), limiter)

        for status in ("error", "skipped"):
            with self.subTest(fix=True, status=status):
                with patch(
                    "scripts.verify_anyone_but_llm.cross_examine_pool_with_ai",
                    return_value={"status": status, "reason": f"Simulated {status}"},
                ) as mock_pool:
                    ok_fix = verify_puzzle(
                        1,
                        fix=True,
                        catalog=mock_catalog,
                        health_tracker=tracker,
                        rate_limiter=limiter,
                    )
                self.assertFalse(ok_fix)
                self.assertIs(mock_pool.call_args.kwargs.get("health_tracker"), tracker)
                self.assertIs(mock_pool.call_args.kwargs.get("rate_limiter"), limiter)

    def test_main_exits_nonzero_on_ai_outage_and_shares_run_trackers(self):
        from scripts.llm_verify_utils import ModelHealthTracker, ProviderRateLimiter
        from scripts.verify_anyone_but_llm import main

        seen_trackers = []
        seen_limiters = []

        def _fake_verify_puzzle(puzzle_num, **kwargs):
            seen_trackers.append(kwargs.get("health_tracker"))
            seen_limiters.append(kwargs.get("rate_limiter"))
            return False

        with (
            patch("sys.argv", ["verify_anyone_but_llm.py", "--limit", "2"]),
            patch("scripts.verify_anyone_but_llm.get_gemini_api_key", return_value="TEST_KEY"),
            patch("scripts.verify_anyone_but_llm.verify_puzzle", side_effect=_fake_verify_puzzle),
        ):
            with self.assertRaises(SystemExit) as ctx:
                main()

        self.assertEqual(ctx.exception.code, 1)
        self.assertEqual(len(seen_trackers), 2)
        self.assertIsInstance(seen_trackers[0], ModelHealthTracker)
        self.assertIs(seen_trackers[0], seen_trackers[1])
        self.assertIsInstance(seen_limiters[0], ProviderRateLimiter)
        self.assertIs(seen_limiters[0], seen_limiters[1])

    def test_tier1_non_circular_gate_catches_dropped_legend_even_if_load_career_goals_blind(self):
        """audit_anyone_but detects a missing qualifying legend independently of load_career_goals."""
        from scripts.verify_daily_puzzles import PuzzleVerifier, _get_anyone_but_ref_data

        real_ref = _get_anyone_but_ref_data(reload_cache=True)
        # Simulate a blind load_career_goals that omits Ferenc Puskás completely
        blind_ref = dict(real_ref)
        blind_ref["id_goals"] = {
            k: v
            for k, v in real_ref["id_goals"].items()
            if k != "custom:player:ferenc-puskas-hungary-attack"
        }
        blind_ref["goals_by_nat"] = {
            nat: [(n, g) for n, g in items if n != "Ferenc Puskás"]
            for nat, items in real_ref["goals_by_nat"].items()
        }

        fake_game = {
            "excluded_player": "Dominik Szoboszlai",
            "excluded_player_id": 451276,
            "tables": [
                {
                    "table_number": 1,
                    "label": "Hungarian with 30+ career goals",
                    "answers": ["Flórián Albert", "Willi Orbán", "Roland Sallai"],
                    "answer_player_ids": [
                        "custom:player:florian-albert-hungary-attack",
                        93740,
                        332798,
                    ],
                },
                {
                    "table_number": 2,
                    "label": "Played for BOTH Liverpool & RB Leipzig",
                    "answers": ["Naby Keïta", "Ibrahima Konaté", "Fábio Carvalho"],
                    "answer_player_ids": [302215, 357119, 559263],
                },
                {
                    "table_number": 3,
                    "label": "Played for RB Leipzig (peak market value ≥ €50M)",
                    "answers": ["Josko Gvardiol", "Christopher Nkunku", "Dani Olmo"],
                    "answer_player_ids": [475959, 344381, 293385],
                },
            ],
        }
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        with (
            patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(fake_game, {})),
            patch("scripts.verify_daily_puzzles._get_anyone_but_ref_data", return_value=blind_ref),
        ):
            verifier.audit_anyone_but(996)

        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("missing qualifying" in msg and "Ferenc Puskás" in msg for msg in errors),
            f"Expected non-circular missing legend error for Ferenc Puskás, got: {errors}",
        )

    def test_tier1_non_circular_gate_catches_unprofiled_legend_missing_from_registries(self):
        """audit_anyone_but fails with ERROR if a catalogued Attack/Midfield or Ballon d'Or legend lacks a career-goal record."""
        from scripts.verify_daily_puzzles import PuzzleVerifier, _get_anyone_but_ref_data

        real_ref = _get_anyone_but_ref_data(reload_cache=True)
        unprofiled_ref = dict(real_ref)
        unprofiled_ref["historical_career_goals_by_pid"] = {
            k: v for k, v in real_ref["historical_career_goals_by_pid"].items() if k != "3140"
        }
        unprofiled_ref["stats_goals_by_pid"] = {
            k: v for k, v in real_ref["stats_goals_by_pid"].items() if k != "3140"
        }

        fake_game = {
            "excluded_player": "Neymar",
            "excluded_player_id": 68290,
            "tables": [
                {
                    "table_number": 1,
                    "label": "Brazilian with 200+ career goals",
                    "answers": ["Pelé", "Romário", "Rivaldo"],
                    "answer_player_ids": ["custom:player:pele-brazil-attack", 7942, 3372],
                },
                {
                    "table_number": 2,
                    "label": "Played for BOTH Barcelona & Paris Saint-Germain",
                    "answers": ["Lionel Messi", "Ronaldinho", "Dani Alves"],
                    "answer_player_ids": [28003, 3373, 15951],
                },
                {
                    "table_number": 3,
                    "label": "Played for Barcelona (peak market value ≥ €100M)",
                    "answers": ["Lionel Messi", "Luis Suárez", "Pedri"],
                    "answer_player_ids": [28003, 44352, 683840],
                },
            ],
        }
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        with (
            patch("scripts.verify_daily_puzzles.load_anyone_but", return_value=(fake_game, {})),
            patch(
                "scripts.verify_daily_puzzles._get_anyone_but_ref_data",
                return_value=unprofiled_ref,
            ),
        ):
            verifier.audit_anyone_but(997)

        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("unprofiled" in msg and "Ronaldo" in msg and "3140" in msg for msg in errors),
            f"Expected unprofiled legend error for Ronaldo (3140), got: {errors}",
        )

    def test_downstream_loaders_include_historical_career_goals_parity(self):
        """llm_verify_utils and player_id_backfill both read data/historical_career_goals.json."""
        from scripts.llm_verify_utils import (
            evaluate_anyone_but_numeric_cutoffs,
            load_career_stats_profiles_lookup,
        )
        from scripts.player_id_backfill import PlayerIdResolver

        lookup = load_career_stats_profiles_lookup()
        self.assertIn("3140", lookup["by_id"])
        self.assertIn("custom:player:diego-maradona-argentina-attack", lookup["by_id"])
        decision, reason = evaluate_anyone_but_numeric_cutoffs(
            "Brazilian with 200+ career goals",
            {"player_id": 3140, "Name": "Ronaldo"},
            canonical_name="Ronaldo",
            career_stats_lookup=lookup,
        )
        self.assertEqual(decision, "pass", f"Expected Ronaldo to pass 200+ cutoff: {reason}")

        root_dir = os.path.dirname(os.path.dirname(__file__))
        backfiller = PlayerIdResolver(root_dir=root_dir)
        self.assertGreaterEqual(backfiller.career_goals_by_pid.get("3140", 0), 300)
        self.assertGreaterEqual(
            backfiller.career_goals_by_pid.get("custom:player:diego-maradona-argentina-attack", 0),
            300,
        )

    def test_audit_master_entities_allows_verified_80m_tracked_csv_and_rejects_synthetic(self):
        """Verified >= €80M tracked-CSV floors (Yan Diomande €90M) pass audit_master_entities while synthetic floors fail."""
        from scripts.verify_daily_puzzles import PuzzleVerifier

        cat_verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        cat_verifier.all_players = [
            {
                "player_id": 1390649,
                "Name": "Yan Diomande",
                "Nationality": "Ivory Coast",
                "Position": "Attack",
                "MarketValue": 90_000_000,
                "autocomplete_weight": 90_000_000,
                "peak_market_value": 90_000_000,
            },
            {
                "player_id": "custom:player:zinedine-zidane-france-midfield",
                "Name": "Zinedine Zidane",
                "Nationality": "France",
                "Position": "Midfield",
                "MarketValue": 170_000_000,
                "autocomplete_weight": 170_000_000,
                "peak_market_value": 77_500_000,
            },
            {
                "player_id": "custom:player:pele-brazil-attack",
                "Name": "Pelé",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 180_000_000,
                "autocomplete_weight": 180_000_000,
                "peak_market_value": None,
            },
        ]
        cat_verifier.all_clubs = []
        cat_verifier.audit_master_entities()
        clean_errors = [
            i["message"]
            for i in cat_verifier.issues
            if i["severity"] == "ERROR" and "all_players.json" in i["message"]
        ]
        self.assertEqual(clean_errors, [], f"Expected zero errors, got: {clean_errors}")

        # Inflated value above tracked-CSV floor or unprofiled synthetic legend floor must fail
        bad_verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        bad_verifier.all_players = [
            {
                "player_id": 1390649,
                "Name": "Yan Diomande",
                "Nationality": "Ivory Coast",
                "Position": "Attack",
                "MarketValue": 120_000_000,
                "autocomplete_weight": 120_000_000,
                "peak_market_value": 120_000_000,
            },
            {
                "player_id": "custom:player:pele-brazil-attack",
                "Name": "Pelé",
                "Nationality": "Brazil",
                "Position": "Attack",
                "MarketValue": 180_000_000,
                "autocomplete_weight": 180_000_000,
                "peak_market_value": 180_000_000,
            },
        ]
        bad_verifier.all_clubs = []
        bad_verifier.audit_master_entities()
        bad_errors = [i["message"] for i in bad_verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "Yan Diomande" in msg and "unprofiled synthetic legend-tier" in msg
                for msg in bad_errors
            ),
            f"Expected inflated Yan Diomande error, got: {bad_errors}",
        )
        self.assertTrue(
            any("Pelé" in msg and "unprofiled synthetic legend-tier" in msg for msg in bad_errors),
            f"Expected synthetic Pelé error, got: {bad_errors}",
        )

    def test_tier1_club_value_omission_detection(self):
        """Tier 1 audit_anyone_but fails with ERROR when a club_value table omits a qualifying tracked-CSV player."""
        from scripts.verify_daily_puzzles import PuzzleVerifier

        fake_game_missing = {
            "excluded_player": "Julián Álvarez",
            "excluded_player_id": 576024,
            "tables": [
                {
                    "table_number": 1,
                    "label": "Played for River Plate (peak market value ≥ €50M)",
                    "answers": ["Enzo Fernández", "Gonzalo Higuaín", "Hernán Crespo"],
                    "answer_player_ids": [648195, 39153, 3410],
                },
            ],
        }
        verifier = PuzzleVerifier(fix_mode=False, dry_run=True, check_pool_parity=False)
        with patch(
            "scripts.verify_daily_puzzles.load_anyone_but", return_value=(fake_game_missing, {})
        ):
            verifier.audit_anyone_but(998)
        errors = [i["message"] for i in verifier.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any(
                "omitted qualifying player" in msg
                and "Franco Mastantuono" in msg
                and "1057316" in msg
                for msg in errors
            ),
            f"Expected omission error for Franco Mastantuono (1057316), got: {errors}",
        )


if __name__ == "__main__":
    unittest.main()

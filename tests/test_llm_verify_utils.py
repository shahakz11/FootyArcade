"""
tests/test_llm_verify_utils.py — Unit tests for shared scripts/llm_verify_utils.py
"""

import csv
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
import urllib.error
from email.message import Message
from unittest.mock import patch

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.llm_verify_utils import (
    DEFAULT_GEMINI_MODELS,
    call_gemini,
    get_gemini_api_key,
    is_daily_quota_exhausted,
    load_all_players_catalog,
    normalize_name,
    parse_json_response,
    update_anyone_but_csv_pool,
    update_anyone_but_csv_pools,
)


class _FakeResponse:
    status = 200

    def __init__(self, text_payload, raw_bytes=None):
        if raw_bytes is not None:
            self._body = raw_bytes
        else:
            self._body = json.dumps(
                {"candidates": [{"content": {"parts": [{"text": text_payload}]}}]}
            ).encode("utf-8")

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class TestLlmVerifyUtils(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.mkdtemp(prefix="test_llm_verify_utils_")
        self.addCleanup(lambda: shutil.rmtree(self.tmpdir, ignore_errors=True))

    def test_get_gemini_api_key_prefers_env_then_config_paths(self):
        cfg_upper = os.path.join(self.tmpdir, "upper.json")
        cfg_lower = os.path.join(self.tmpdir, "lower.json")
        cfg_bad = os.path.join(self.tmpdir, "bad.json")

        with open(cfg_upper, "w", encoding="utf-8") as f:
            json.dump({"GEMINI_API_KEY": "upper-key"}, f)
        with open(cfg_lower, "w", encoding="utf-8") as f:
            json.dump({"gemini_api_key": "lower-key"}, f)
        with open(cfg_bad, "w", encoding="utf-8") as f:
            f.write("{not-valid-json")

        with patch.dict(os.environ, {"GEMINI_API_KEY": "env-key"}, clear=False):
            self.assertEqual(get_gemini_api_key(config_paths=[cfg_upper]), "env-key")

        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False):
            self.assertEqual(get_gemini_api_key(config_paths=[cfg_bad, cfg_upper]), "upper-key")
            self.assertEqual(get_gemini_api_key(config_paths=[cfg_bad, cfg_lower]), "lower-key")
            self.assertEqual(
                get_gemini_api_key(config_paths=[os.path.join(self.tmpdir, "missing.json")]),
                "",
            )

    def test_parse_json_response_variants(self):
        self.assertIsNone(parse_json_response(""))
        self.assertIsNone(parse_json_response(None))
        self.assertEqual(parse_json_response('{"a": 1}'), {"a": 1})
        self.assertEqual(
            parse_json_response('Preamble\n```json\n{"players": ["Messi"]}\n```\nDone.'),
            {"players": ["Messi"]},
        )
        self.assertEqual(
            parse_json_response('Result is {"ok": true} end.'),
            {"ok": True},
        )
        self.assertEqual(
            parse_json_response('List: ["Ederson", "Rodri"]!', allow_list=True),
            ["Ederson", "Rodri"],
        )
        self.assertIsNone(
            parse_json_response('List: ["Ederson", "Rodri"]!', allow_list=False),
        )

    def test_call_gemini_missing_key_and_request_shape(self):
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False),
            patch("os.path.exists", return_value=False),
        ):
            res = call_gemini("sys", "usr")
            self.assertEqual(res, {"status": "error", "reason": "GEMINI_API_KEY not configured"})

        captured = []

        def fake_urlopen(req, timeout=25):
            captured.append((req, timeout))
            return _FakeResponse('{"ok": true}')

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res_search = call_gemini("sys", "usr", use_search=True, api_key="KEY1")
            res_json = call_gemini("sys", "usr", use_search=False, api_key="KEY2")

        self.assertEqual(res_search, {"ok": True, "model_used": DEFAULT_GEMINI_MODELS[0]})
        self.assertEqual(res_json, {"ok": True, "model_used": DEFAULT_GEMINI_MODELS[0]})

        req_search, timeout_search = captured[0]
        self.assertEqual(timeout_search, 25)
        body_search = json.loads(req_search.data.decode("utf-8"))
        self.assertEqual(body_search["generationConfig"]["temperature"], 0.0)
        self.assertEqual(body_search["tools"], [{"googleSearch": {}}])
        self.assertNotIn("responseMimeType", body_search["generationConfig"])

        req_json, _ = captured[1]
        body_json = json.loads(req_json.data.decode("utf-8"))
        self.assertNotIn("tools", body_json)
        self.assertEqual(body_json["generationConfig"]["responseMimeType"], "application/json")

    def test_call_gemini_wraps_list_and_retries_429(self):
        sleeps = []
        calls = []

        def fake_urlopen(req, timeout=25):
            calls.append(req.full_url)
            if len(calls) == 1:
                raise urllib.error.HTTPError(
                    req.full_url, 429, "Too Many Requests", Message(), None
                )
            return _FakeResponse('["Frank Lampard", "Joe Cole"]')

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res = call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                wrap_list_key="qualifying_players",
                sleep_fn=sleeps.append,
            )

        self.assertEqual(res["qualifying_players"], ["Frank Lampard", "Joe Cole"])
        self.assertEqual(res["model_used"], DEFAULT_GEMINI_MODELS[1])
        self.assertEqual(sleeps, [1.5])
        self.assertEqual(len(calls), 2)

    def test_normalize_name_and_load_all_players_catalog(self):
        self.assertEqual(normalize_name("  Ángel Di María "), "angel di maria")
        self.assertEqual(normalize_name(None), "")

        json_path = os.path.join(self.tmpdir, "all_players.json")
        js_path = os.path.join(self.tmpdir, "footy-players.js")
        sample = [
            {"Name": "Ángel Di María", "Aliases": ["Fideo"], "MarketValue": 80_000_000},
        ]
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(sample, f)
        with open(js_path, "w", encoding="utf-8") as f:
            f.write("var ALL_PLAYERS = " + json.dumps(sample) + ";")

        cat_with_aliases = load_all_players_catalog(catalog_path=json_path, include_aliases=True)
        self.assertIn("angel di maria", cat_with_aliases)
        self.assertIn("fideo", cat_with_aliases)

        cat_no_aliases = load_all_players_catalog(catalog_path=json_path, include_aliases=False)
        self.assertIn("angel di maria", cat_no_aliases)
        self.assertNotIn("fideo", cat_no_aliases)

        cat_js = load_all_players_catalog(catalog_path=js_path, include_aliases=True)
        self.assertIn("angel di maria", cat_js)
        self.assertIn("fideo", cat_js)

    def test_update_anyone_but_csv_pool_and_pools(self):
        csv_path = os.path.join(self.tmpdir, "daily_anyone_but_games.csv")
        fieldnames = ["game_day", "table_number", "table_label", "answers", "answer_count"]
        rows = [
            {
                "game_day": "1",
                "table_number": "1",
                "table_label": "Played for Benfica",
                "answers": json.dumps(["Ederson"]),
                "answer_count": "1",
            },
            {
                "game_day": "1",
                "table_number": "2",
                "table_label": "Played for Man City",
                "answers": json.dumps(["Ruben Dias"]),
                "answer_count": "1",
            },
        ]
        with open(csv_path, "w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)

        self.assertFalse(update_anyone_but_csv_pool(1, 1, [], csv_path=csv_path))
        self.assertTrue(
            update_anyone_but_csv_pool(1, 1, ["Ederson", "Ángel Di María"], csv_path=csv_path)
        )
        self.assertTrue(
            update_anyone_but_csv_pools(
                [(1, 2, ["Claudio Bravo", "Ruben Dias"])],
                csv_path=csv_path,
            )
        )

        with open(csv_path, encoding="utf-8") as f:
            updated = list(csv.DictReader(f))

        t1 = json.loads(updated[0]["answers"])
        t2 = json.loads(updated[1]["answers"])
        self.assertEqual(len(t1), 2)
        self.assertEqual(updated[0]["answer_count"], "2")
        self.assertIn("Ángel Di María", t1)
        self.assertEqual(len(t2), 2)
        self.assertEqual(updated[1]["answer_count"], "2")
        self.assertIn("Claudio Bravo", t2)

    def test_shared_pool_writers_sync_player_ids_and_detail_player_id(self):
        from scripts.llm_verify_utils import (
            update_pool_csv_rows,
            update_this_and_that_csv_pools,
        )

        mock_catalog = [
            {
                "Name": "Ederson",
                "Aliases": [],
                "player_id": 238223,
                "Nationality": "Brazil",
                "Position": "Goalkeeper",
                "MarketValue": 70_000_000,
            },
            {
                "Name": "Ángel Di María",
                "Aliases": ["Fideo"],
                "player_id": 45320,
                "Nationality": "Argentina",
                "Position": "Attack",
                "MarketValue": 65_000_000,
            },
            {
                "Name": "Frank Lampard",
                "Aliases": [],
                "player_id": 3163,
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 110_000_000,
            },
            {
                "Name": "Joe Cole",
                "Aliases": [],
                "player_id": 3876,
                "Nationality": "England",
                "Position": "Midfield",
                "MarketValue": 35_000_000,
            },
        ]

        # Anyone But with answer_player_ids column
        ab_csv = os.path.join(self.tmpdir, "ab_ids.csv")
        with open(ab_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(
                f,
                fieldnames=[
                    "game_day",
                    "table_number",
                    "answers",
                    "answer_player_ids",
                    "answer_count",
                ],
            )
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "table_number": "1",
                    "answers": json.dumps(["Ederson"]),
                    "answer_player_ids": json.dumps([238223]),
                    "answer_count": "1",
                }
            )

        self.assertTrue(
            update_anyone_but_csv_pools(
                [(1, 1, ["Fideo", "Ederson"])], csv_path=ab_csv, catalog=mock_catalog
            )
        )
        with open(ab_csv, encoding="utf-8") as f:
            ab_row = next(csv.DictReader(f))
        self.assertEqual(json.loads(ab_row["answers"]), ["Ederson", "Ángel Di María"])
        self.assertEqual(json.loads(ab_row["answer_player_ids"]), [238223, 45320])
        self.assertEqual(ab_row["answer_count"], "2")

        # This & That with valid_player_ids + answer_details[].player_id
        tat_csv = os.path.join(self.tmpdir, "tat_ids.csv")
        with open(tat_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(
                f,
                fieldnames=[
                    "game_day",
                    "statement_a",
                    "statement_b",
                    "statement_a_es",
                    "statement_b_es",
                    "total_answers",
                    "answer_names",
                    "valid_player_ids",
                    "answer_details",
                ],
            )
            w.writeheader()
            w.writerow(
                {
                    "game_day": "1",
                    "statement_a": "A",
                    "statement_b": "B",
                    "statement_a_es": "A_es",
                    "statement_b_es": "B_es",
                    "total_answers": "1",
                    "answer_names": json.dumps(["Frank Lampard"]),
                    "valid_player_ids": json.dumps([3163]),
                    "answer_details": json.dumps([{"name": "Frank Lampard", "player_id": 3163}]),
                }
            )

        updated, added_by_day = update_this_and_that_csv_pools(
            [(1, ["Joe Cole"])], csv_path=tat_csv, catalog=mock_catalog
        )
        self.assertTrue(updated)
        self.assertEqual(added_by_day[1], ["Joe Cole"])
        with open(tat_csv, encoding="utf-8") as f:
            tat_row = next(csv.DictReader(f))
        self.assertEqual(json.loads(tat_row["answer_names"]), ["Frank Lampard", "Joe Cole"])
        self.assertEqual(json.loads(tat_row["valid_player_ids"]), [3163, 3876])
        details = json.loads(tat_row["answer_details"])
        self.assertEqual(details[1]["player_id"], 3876)

        # Player Chain via update_pool_csv_rows
        pc_csv = os.path.join(self.tmpdir, "pc_ids.csv")
        with open(pc_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(
                f,
                fieldnames=["game_day", "step_number", "valid_players", "valid_player_ids"],
            )
            w.writeheader()
            w.writerow(
                {
                    "game_day": "2",
                    "step_number": "2",
                    "valid_players": json.dumps(["Frank Lampard"]),
                    "valid_player_ids": json.dumps([3163]),
                }
            )
        pc_updated, _ = update_pool_csv_rows(
            pc_csv,
            [(2, 2, ["Fideo"])],
            pool_col="valid_players",
            key_col="step_number",
            id_col="valid_player_ids",
            catalog=mock_catalog,
        )
        self.assertTrue(pc_updated)
        with open(pc_csv, encoding="utf-8") as f:
            pc_row = next(csv.DictReader(f))
        self.assertEqual(json.loads(pc_row["valid_players"]), ["Frank Lampard", "Ángel Di María"])
        self.assertEqual(json.loads(pc_row["valid_player_ids"]), [3163, 45320])

    def test_call_gemini_empty_candidates_records_prompt_feedback_without_index_error(self):
        payload = json.dumps(
            {"candidates": [], "promptFeedback": {"blockReason": "SAFETY"}}
        ).encode("utf-8")

        with (
            patch(
                "urllib.request.urlopen",
                return_value=_FakeResponse(None, raw_bytes=payload),
            ),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING") as logs,
        ):
            res = call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                models=["gemini-2.5-flash"],
                exhausted_reason="All Gemini models exhausted",
            )

        self.assertEqual(res["status"], "error")
        self.assertIn("All Gemini models exhausted", res["reason"])
        self.assertIn("gemini-2.5-flash", res["reason"])
        self.assertIn("empty candidates", res["reason"])
        self.assertIn("SAFETY", res["reason"])
        self.assertTrue(any("empty candidates" in msg for msg in logs.output))

    def test_call_gemini_finish_reason_without_text_records_diagnostic(self):
        payload = json.dumps(
            {"candidates": [{"finishReason": "RECITATION", "content": {"parts": []}}]}
        ).encode("utf-8")

        with (
            patch(
                "urllib.request.urlopen",
                return_value=_FakeResponse(None, raw_bytes=payload),
            ),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            res = call_gemini("sys", "usr", api_key="KEY", models=["gemini-2.5-flash"])

        self.assertEqual(res["status"], "error")
        self.assertIn("gemini-2.5-flash", res["reason"])
        self.assertIn("finishReason=RECITATION", res["reason"])

    def test_call_gemini_logs_diagnostic_on_timeout_and_invalid_json(self):
        with (
            patch("urllib.request.urlopen", side_effect=TimeoutError("read timed out")),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING") as timeout_logs,
        ):
            res_timeout = call_gemini("sys", "usr", api_key="KEY", models=["gemini-2.5-flash"])

        self.assertEqual(res_timeout["status"], "error")
        self.assertIn("All Gemini models exhausted", res_timeout["reason"])
        self.assertIn("gemini-2.5-flash", res_timeout["reason"])
        self.assertIn("TimeoutError", res_timeout["reason"])
        self.assertIn("read timed out", res_timeout["reason"])
        self.assertTrue(any("TimeoutError" in msg for msg in timeout_logs.output))

        with (
            patch(
                "urllib.request.urlopen",
                return_value=_FakeResponse(None, raw_bytes=b"{not-valid-json"),
            ),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING") as json_logs,
        ):
            res_json = call_gemini("sys", "usr", api_key="KEY", models=["gemini-2.5-flash-lite"])

        self.assertEqual(res_json["status"], "error")
        self.assertIn("gemini-2.5-flash-lite", res_json["reason"])
        self.assertIn("JSONDecodeError", res_json["reason"])
        self.assertTrue(any("JSONDecodeError" in msg for msg in json_logs.output))

    def test_call_gemini_unreadable_and_non_json_http_error_body_preserves_status(self):
        class _BrokenFp:
            def read(self):
                raise OSError("stream closed")

            def close(self):
                pass

        err_broken = urllib.error.HTTPError(
            "https://example.test", 502, "Bad Gateway", Message(), _BrokenFp()
        )
        with (
            patch("urllib.request.urlopen", side_effect=err_broken),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            res_broken = call_gemini("sys", "usr", api_key="KEY", models=["gemini-2.5-flash"])

        self.assertEqual(res_broken["status"], "error")
        self.assertIn("HTTP 502", res_broken["reason"])
        self.assertIn("gemini-2.5-flash", res_broken["reason"])

        err_html = urllib.error.HTTPError(
            "https://example.test",
            503,
            "Service Unavailable",
            Message(),
            io.BytesIO(b"<html>upstream overloaded</html>"),
        )
        with (
            patch("urllib.request.urlopen", side_effect=err_html),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            res_html = call_gemini("sys", "usr", api_key="KEY", models=["gemini-2.5-flash"])

        self.assertEqual(res_html["status"], "error")
        self.assertIn("HTTP 503", res_html["reason"])
        self.assertIn("upstream overloaded", res_html["reason"])

    def test_call_gemini_acquires_rate_limiter_outside_concurrency_semaphore(self):
        events = []
        sem_held = {"value": False}

        class _TrackingSemaphore:
            def __enter__(self):
                sem_held["value"] = True
                events.append("sem_enter")
                return self

            def __exit__(self, *args):
                events.append("sem_exit")
                sem_held["value"] = False
                return False

        class _TrackingRateLimiter:
            def acquire(self, provider):
                events.append(("acquire", provider, sem_held["value"]))

            def backoff(self, provider, delay):
                events.append(("backoff", provider, delay))

        def fake_urlopen(req, timeout=25):
            events.append(("urlopen", sem_held["value"]))
            return _FakeResponse('{"ok": true}')

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res = call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                models=["gemini-2.5-flash"],
                rate_limiter=_TrackingRateLimiter(),
                concurrency_semaphore=_TrackingSemaphore(),
            )

        self.assertEqual(res, {"ok": True, "model_used": "gemini-2.5-flash"})
        self.assertEqual(
            events,
            [
                ("acquire", "gemini", False),
                "sem_enter",
                ("urlopen", True),
                "sem_exit",
            ],
        )

    def test_is_daily_quota_exhausted_distinguishes_rpd_from_rpm(self):
        err_429 = urllib.error.HTTPError(
            "https://example.test", 429, "Too Many Requests", Message(), None
        )
        err_500 = urllib.error.HTTPError(
            "https://example.test", 500, "Internal Server Error", Message(), None
        )

        daily_body = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                }
            }
        )
        rpm_body = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded for GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
                }
            }
        )

        self.assertTrue(is_daily_quota_exhausted(err_429, daily_body))
        self.assertTrue(is_daily_quota_exhausted(err_429, "Daily quota exceeded"))
        self.assertTrue(is_daily_quota_exhausted(err_429, "Exceeded RPD limit"))
        self.assertFalse(is_daily_quota_exhausted(err_429, rpm_body))
        self.assertFalse(is_daily_quota_exhausted(err_429, ""))
        self.assertFalse(is_daily_quota_exhausted(err_500, daily_body))

    def test_call_gemini_sets_thinking_config_for_gemini_3_4_helium_and_omits_for_2_5(self):
        from scripts.llm_verify_utils import supports_gemini_thinking_level

        captured_bodies = []

        def fake_urlopen(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            body = json.loads(req.data.decode("utf-8"))
            captured_bodies.append((model_name, body))
            return _FakeResponse('{"ok": true}')

        test_models = [
            ("gemini-3.8-flash", True),
            ("gemini-3.6-flash", True),
            ("gemini-3.5-flash-lite", True),
            ("gemini-3.1-flash-lite", True),
            ("gemini-helium", True),
            ("gemini-4-hydrogen", True),
            ("gemini-3-flash-preview", True),
            ("gemini-2.5-flash", False),
            ("gemini-2.5-flash-lite", False),
        ]

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            for model_name, expect_thinking in test_models:
                self.assertEqual(supports_gemini_thinking_level(model_name), expect_thinking)
                res = call_gemini("sys", "usr", api_key="KEY", models=[model_name])
                self.assertEqual(res.get("model_used"), model_name)

        self.assertEqual(len(captured_bodies), len(test_models))
        for (model_name, body), (_, expect_thinking) in zip(captured_bodies, test_models):
            gen_cfg = body.get("generationConfig", {})
            if expect_thinking:
                self.assertEqual(
                    gen_cfg.get("thinkingConfig"),
                    {"thinkingLevel": "LOW"},
                    f"Expected thinkingConfig LOW for {model_name}",
                )
            else:
                self.assertNotIn(
                    "thinkingConfig",
                    gen_cfg,
                    f"Expected no thinkingConfig for legacy model {model_name}",
                )

    def test_load_all_players_catalog_preserves_highest_ranked_homonym(self):
        json_path = os.path.join(self.tmpdir, "homonyms.json")
        sample = [
            {
                "Name": "Rodri",
                "Aliases": ["Rodrigo Hernandez"],
                "player_id": 357565,
                "MarketValue": 130_000_000,
            },
            {
                "Name": "Rodri",
                "Aliases": [],
                "player_id": 999999,
                "MarketValue": 2_000_000,
            },
        ]
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(sample, f)

        catalog = load_all_players_catalog(catalog_path=json_path, include_aliases=True)
        self.assertIn("rodri", catalog)
        self.assertEqual(catalog["rodri"]["player_id"], 357565)
        self.assertEqual(catalog["rodri"]["MarketValue"], 130_000_000)

    def test_provider_rate_limiter_paces_calls(self):
        from scripts.llm_verify_utils import ProviderRateLimiter

        limiter = ProviderRateLimiter(min_interval_sec=2.0)
        sleeps = []
        now = {"t": 100.0}

        def fake_monotonic():
            return now["t"]

        def fake_sleep(sec):
            sleeps.append(sec)
            now["t"] += sec

        with (
            patch("scripts.llm_verify_utils.time.monotonic", side_effect=fake_monotonic),
            patch("scripts.llm_verify_utils.time.sleep", side_effect=fake_sleep),
        ):
            limiter.acquire("gemini")
            limiter.acquire("gemini")
            limiter.backoff("gemini", 5.0)
            limiter.acquire("gemini")

        self.assertEqual(sleeps, [2.0, 5.0])

    def test_call_gemini_skips_thought_parts_with_braces_and_fenced_draft_json(self):
        # Case 1: thought part contains braces that would break JSON extraction if concatenated
        body_with_braces = json.dumps(
            {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "thought": True,
                                    "text": "Let me think about {this_field} and {draft} first.",
                                },
                                {
                                    "text": '{"all_factual": false, "notes": "Actual verdict"}',
                                },
                            ]
                        }
                    }
                ]
            }
        ).encode("utf-8")

        # Case 2: thought part contains fenced draft JSON with all_factual=true that would hijack verdict
        body_with_fenced_draft = json.dumps(
            {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "thought": True,
                                    "text": 'Draft:\n```json\n{"all_factual": true, "notes": "Draft pass"}\n```',
                                },
                                {
                                    "text": '```json\n{"all_factual": false, "notes": "Final discrepancy"}\n```',
                                },
                            ]
                        }
                    }
                ]
            }
        ).encode("utf-8")

        with patch(
            "urllib.request.urlopen",
            return_value=_FakeResponse("", raw_bytes=body_with_braces),
        ):
            res1 = call_gemini("sys", "usr", use_search=True, api_key="KEY")
        self.assertIs(res1.get("all_factual"), False)
        self.assertEqual(res1.get("notes"), "Actual verdict")

        with patch(
            "urllib.request.urlopen",
            return_value=_FakeResponse("", raw_bytes=body_with_fenced_draft),
        ):
            res2 = call_gemini("sys", "usr", use_search=True, api_key="KEY")
        self.assertIs(res2.get("all_factual"), False)
        self.assertEqual(res2.get("notes"), "Final discrepancy")

    def test_model_health_tracker_and_non_retryable_codes_shared_and_reexported(self):
        from scripts.llm_verify_utils import ModelHealthTracker, NON_RETRYABLE_HTTP_CODES
        from scripts.verify_daily_puzzles import (
            ModelHealthTracker as VdpModelHealthTracker,
            NON_RETRYABLE_HTTP_CODES as VdpNonRetryableCodes,
        )

        self.assertIs(ModelHealthTracker, VdpModelHealthTracker)
        self.assertIs(NON_RETRYABLE_HTTP_CODES, VdpNonRetryableCodes)
        self.assertIn(402, NON_RETRYABLE_HTTP_CODES)
        self.assertEqual(NON_RETRYABLE_HTTP_CODES, frozenset({400, 401, 402, 403, 404}))

        tracker = ModelHealthTracker(max_consecutive_429=2)
        self.assertFalse(tracker.is_provider_unhealthy("gemini"))
        self.assertFalse(tracker.is_unhealthy("gemini", "m1"))
        self.assertFalse(tracker.record_429("gemini", "m1", "transient"))
        self.assertFalse(tracker.is_unhealthy("gemini", "m1"))
        tracker.record_success("gemini", "m1")
        self.assertFalse(tracker.record_429("gemini", "m1", "transient again"))
        self.assertTrue(tracker.record_429("gemini", "m1", "repeated 429"))
        self.assertTrue(tracker.is_unhealthy("gemini", "m1"))

        tracker.mark_unhealthy("gemini", "m2", 404, "Not Found")
        self.assertTrue(tracker.is_unhealthy("gemini", "m2"))
        self.assertEqual(tracker.get_unhealthy()[("gemini", "m2")]["code"], 404)
        tracker.mark_provider_unhealthy("gemini", 402, "Prepayment credits depleted")
        self.assertTrue(tracker.is_provider_unhealthy("gemini"))
        self.assertTrue(tracker.is_unhealthy("gemini", "any-other-model"))
        tracker.reset()
        self.assertFalse(tracker.is_provider_unhealthy("gemini"))
        self.assertEqual(tracker.get_unhealthy(), {})

    def test_max_answers_for_category_and_this_and_that_row_caps(self):
        from scripts.llm_verify_utils import (
            max_answers_for_category,
            update_this_and_that_csv_pools,
        )
        from build_this_and_that_datasets import (
            max_answers_for_category as builder_max_answers_for_category,
        )
        from scripts.verify_daily_puzzles import (
            max_answers_for_category as vdp_max_answers_for_category,
        )
        from scripts.verify_this_and_that_llm import (
            max_answers_for_category as standalone_max_answers_for_category,
        )

        self.assertIs(max_answers_for_category, builder_max_answers_for_category)
        self.assertIs(max_answers_for_category, vdp_max_answers_for_category)
        self.assertIs(max_answers_for_category, standalone_max_answers_for_category)

        self.assertEqual(max_answers_for_category("trophy_club"), 11)
        self.assertEqual(max_answers_for_category("club_nation"), 10)
        self.assertEqual(max_answers_for_category("club_club"), 11)
        self.assertEqual(max_answers_for_category("club_league"), 9)
        self.assertEqual(max_answers_for_category(""), 9)

        tat_csv = os.path.join(self.tmpdir, "tat_caps.csv")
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
        base_8 = [f"Base {i}" for i in range(1, 9)]
        extras = ["Extra One", "Extra Two", "Extra Three", "Extra Four"]
        mock_catalog = {
            p.lower(): {"Name": p, "player_id": 1000 + idx, "MarketValue": 10_000_000}
            for idx, p in enumerate(base_8 + extras, start=1)
        }
        with open(tat_csv, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fieldnames)
            w.writeheader()
            for day, cat in (
                (1, "club_league"),
                (2, "trophy_club"),
                (3, "club_nation"),
                (4, "club_club"),
            ):
                w.writerow(
                    {
                        "game_day": str(day),
                        "category": cat,
                        "statement_a": "A",
                        "statement_b": "B",
                        "statement_a_es": "A_es",
                        "statement_b_es": "B_es",
                        "total_answers": "8",
                        "answer_names": json.dumps(base_8),
                        "valid_player_ids": json.dumps(list(range(1001, 1009))),
                        "answer_details": json.dumps([{"name": p} for p in base_8]),
                    }
                )

        updated, added_by_day = update_this_and_that_csv_pools(
            [(1, extras), (2, extras), (3, extras), (4, extras)],
            csv_path=tat_csv,
            catalog=mock_catalog,
        )
        self.assertTrue(updated)
        self.assertEqual(len(added_by_day[1]), 1)  # club_league: 8 -> 9
        self.assertEqual(len(added_by_day[2]), 3)  # trophy_club: 8 -> 11
        self.assertEqual(len(added_by_day[3]), 2)  # club_nation: 8 -> 10
        self.assertEqual(len(added_by_day[4]), 3)  # club_club: 8 -> 11

        with open(tat_csv, encoding="utf-8") as f:
            by_day = {int(r["game_day"]): r for r in csv.DictReader(f)}
        self.assertEqual(by_day[1]["total_answers"], "9")
        self.assertEqual(by_day[2]["total_answers"], "11")
        self.assertEqual(by_day[3]["total_answers"], "10")
        self.assertEqual(by_day[4]["total_answers"], "11")

    def test_emit_review_candidates_and_tier1_rollback_guard(self):
        from scripts.llm_verify_utils import (
            apply_csv_update_with_tier1_rollback,
            emit_review_candidates,
        )

        queue_path = os.path.join(self.tmpdir, "review_queue.jsonl")
        sample_rec = [
            {
                "source": "verify_anyone_but_llm",
                "game_id": "anyone_but",
                "puzzle_num": 5,
                "field": "answers (Table 1)",
                "current": "Missing from Table 1",
                "correct": "Untracked Legend",
                "reason": "Missing career stats",
                "category": "cutoff_review",
            }
        ]
        # Dry run must not create files or invoke webhook
        webhook_calls = []
        dry_res = emit_review_candidates(
            sample_rec,
            review_queue_path=queue_path,
            report_sheet=True,
            dry_run=True,
            webhook_fn=lambda **kw: webhook_calls.append(kw) or True,
        )
        self.assertEqual(dry_res, {"written": 0, "sheet_posted": False})
        self.assertFalse(os.path.exists(queue_path))
        self.assertEqual(webhook_calls, [])

        # Live run appends JSONL and posts webhook
        live_res = emit_review_candidates(
            sample_rec,
            review_queue_path=queue_path,
            report_sheet=True,
            dry_run=False,
            webhook_fn=lambda **kw: webhook_calls.append(kw) or True,
        )
        self.assertEqual(live_res, {"written": 1, "sheet_posted": True})
        with open(queue_path, encoding="utf-8") as f:
            lines = [json.loads(line) for line in f if line.strip()]
        self.assertEqual(len(lines), 1)
        self.assertEqual(lines[0]["correct"], "Untracked Legend")
        self.assertEqual(len(webhook_calls), 1)
        self.assertEqual(webhook_calls[0]["flagged_reviews"][0]["correct"], "Untracked Legend")

        # Tier 1 rollback restores exact pre-edit bytes when new error appears
        csv_path = os.path.join(self.tmpdir, "rollback_test.csv")
        original_content = b"game_day,val\r\n1,good\r\n"
        with open(csv_path, "wb") as f:
            f.write(original_content)

        audit_calls = []

        def _failing_audit(_gid, _pnum, _cp):
            audit_calls.append(1)
            return [] if len(audit_calls) == 1 else ["New Tier 1 ERROR introduced"]

        committed, _res, errs = apply_csv_update_with_tier1_rollback(
            csv_path,
            "this_and_that",
            1,
            lambda: open(csv_path, "wb").write(b"game_day,val\r\n1,corrupted\r\n"),
            dry_run=False,
            audit_fn=_failing_audit,
        )
        self.assertFalse(committed)
        self.assertEqual(errs, ["New Tier 1 ERROR introduced"])
        with open(csv_path, "rb") as f:
            self.assertEqual(f.read(), original_content)

    def test_default_gemini_models_prunes_retired_gemini_2_5_and_prioritizes_3_5_flash_lite(self):
        from scripts.llm_verify_utils import supports_gemini_thinking_level

        self.assertFalse(
            any(m.startswith("gemini-2.5-") for m in DEFAULT_GEMINI_MODELS),
            f"Retired gemini-2.5-* models must not appear in DEFAULT_GEMINI_MODELS: {DEFAULT_GEMINI_MODELS}",
        )
        self.assertEqual(DEFAULT_GEMINI_MODELS[0], "gemini-3.5-flash-lite")
        self.assertEqual(DEFAULT_GEMINI_MODELS[1], "gemini-3.1-flash-lite")
        self.assertTrue(supports_gemini_thinking_level("gemini-3.5-flash-lite"))
        self.assertTrue(supports_gemini_thinking_level("gemini-3.1-flash-lite"))
        self.assertFalse(supports_gemini_thinking_level("gemini-2.5-flash"))
        self.assertFalse(supports_gemini_thinking_level("gemini-2.5-flash-lite"))

    def test_gemini_audit_models_env_override_in_utils_and_verify_daily_puzzles(self):
        from scripts.llm_verify_utils import get_gemini_models
        from scripts.verify_daily_puzzles import (
            build_consensus_ai_models,
            build_primary_ai_models,
        )

        with patch.dict(os.environ, {"GEMINI_AUDIT_MODELS": ""}, clear=False):
            self.assertEqual(get_gemini_models(), DEFAULT_GEMINI_MODELS)

        with patch.dict(os.environ, {"GEMINI_AUDIT_MODELS": " , ,  "}, clear=False):
            self.assertEqual(get_gemini_models(), DEFAULT_GEMINI_MODELS)

        with patch.dict(
            os.environ,
            {
                "GEMINI_AUDIT_MODELS": " gemini-2.5-flash , gemini-2.5-flash-lite , gemini-2.5-flash "
            },
            clear=False,
        ):
            self.assertEqual(
                get_gemini_models(),
                ("gemini-2.5-flash", "gemini-2.5-flash-lite"),
            )
            primary = build_primary_ai_models()
            consensus = build_consensus_ai_models()
            self.assertEqual(
                primary,
                [
                    {"provider": "gemini", "model": "gemini-2.5-flash", "use_search": True},
                    {"provider": "gemini", "model": "gemini-2.5-flash-lite", "use_search": True},
                ],
            )
            self.assertEqual(
                consensus,
                [
                    {"provider": "gemini", "model": "gemini-2.5-flash-lite", "use_search": True},
                    {"provider": "gemini", "model": "gemini-2.5-flash", "use_search": True},
                ],
            )

            captured_urls = []

            def fake_urlopen(req, timeout=25):
                captured_urls.append(req.full_url)
                return _FakeResponse('{"ok": true}')

            with patch("urllib.request.urlopen", side_effect=fake_urlopen):
                res = call_gemini("sys", "usr", api_key="KEY")
            self.assertEqual(res, {"ok": True, "model_used": "gemini-2.5-flash"})
            self.assertEqual(len(captured_urls), 1)
            self.assertIn("/models/gemini-2.5-flash:generateContent", captured_urls[0])

        # Single-model override rotates cleanly without errors
        with patch.dict(os.environ, {"GEMINI_AUDIT_MODELS": "gemini-2.5-flash-lite"}, clear=False):
            self.assertEqual(
                build_consensus_ai_models(),
                [{"provider": "gemini", "model": "gemini-2.5-flash-lite", "use_search": True}],
            )

    def test_extract_http_error_detail_preserves_long_429_message_and_quota_violations(self):
        from scripts.llm_verify_utils import _extract_http_error_detail

        err_429 = urllib.error.HTTPError(
            "https://example.test", 429, "Too Many Requests", Message(), None
        )
        long_google_429 = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": (
                        "You exceeded your current quota, please check your plan and billing details. "
                        "For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. "
                        "To monitor your current usage, head to: https://ai.dev/usage?tab=rate-limit.\n"
                        "* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, "
                        "limit: 0, model: gemini-3.8-flash\n"
                        "* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, "
                        "limit: 0, model: gemini-3.8-flash"
                    ),
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [
                                {
                                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                                    "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                                    "quotaValue": "0",
                                },
                                {
                                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_input_token_count",
                                    "quotaId": "GenerateContentInputTokensPerModelPerMinute-FreeTier",
                                    "quotaValue": 0,
                                },
                            ],
                        },
                        {
                            "@type": "type.googleapis.com/google.rpc.Help",
                            "links": [{"url": "https://ai.google.dev/gemini-api/docs/rate-limits"}],
                        },
                    ],
                }
            }
        )

        detail = _extract_http_error_detail(err_429, long_google_429)
        self.assertIn("RESOURCE_EXHAUSTED", detail)
        self.assertIn("limit: 0", detail)
        self.assertIn(
            "quotaMetric=generativelanguage.googleapis.com/generate_content_free_tier_requests",
            detail,
        )
        self.assertIn("quotaId=GenerateRequestsPerDayPerProjectPerModel-FreeTier", detail)
        self.assertIn("quotaValue=0", detail)

    def test_is_daily_quota_exhausted_detects_multiline_limit_zero_and_json_quota_value(self):
        err_429 = urllib.error.HTTPError(
            "https://example.test", 429, "Too Many Requests", Message(), None
        )
        err_500 = urllib.error.HTTPError(
            "https://example.test", 500, "Internal Server Error", Message(), None
        )

        multiline_limit_zero = (
            "You exceeded your current quota, please check your plan and billing details.\n"
            "* Metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.8-flash"
        )
        json_multiline_limit_zero = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": multiline_limit_zero,
                }
            }
        )
        json_quota_value_str_zero = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Resource has been exhausted.",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [
                                {
                                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                                    "quotaValue": "0",
                                }
                            ],
                        }
                    ],
                }
            }
        )
        json_quota_value_int_zero = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Resource has been exhausted.",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [
                                {
                                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                                    "quotaValue": 0,
                                }
                            ],
                        }
                    ],
                }
            }
        )
        json_rpm_nonzero = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Quota exceeded for metric: requests, limit: 15",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [
                                {
                                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                                    "quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
                                    "quotaValue": "15",
                                }
                            ],
                        }
                    ],
                }
            }
        )

        self.assertTrue(is_daily_quota_exhausted(err_429, multiline_limit_zero))
        self.assertTrue(is_daily_quota_exhausted(err_429, json_multiline_limit_zero))
        self.assertTrue(is_daily_quota_exhausted(err_429, json_quota_value_str_zero))
        self.assertTrue(is_daily_quota_exhausted(err_429, json_quota_value_int_zero))
        self.assertFalse(is_daily_quota_exhausted(err_429, json_rpm_nonzero))
        self.assertFalse(is_daily_quota_exhausted(err_429, "Quota exceeded, limit: 0.5"))
        self.assertFalse(is_daily_quota_exhausted(err_500, json_quota_value_str_zero))

    def test_call_gemini_short_circuits_on_zero_quota_and_mid_loop_unhealthy_status(self):
        from scripts.llm_verify_utils import ModelHealthTracker

        # Case 1: Zero-quota structured 429 trips circuit breaker on first request and falls back to 2.5
        tracker_zero = ModelHealthTracker(max_consecutive_429=2)
        calls_zero = []
        sleeps_zero = []
        zero_quota_body = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "You exceeded your current quota.\n* Metric: free_tier_requests, limit: 0",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [
                                {
                                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                                    "quotaValue": "0",
                                }
                            ],
                        }
                    ],
                }
            }
        ).encode("utf-8")

        def fake_urlopen_zero(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            calls_zero.append(model_name)
            if model_name == "gemini-3.8-flash":
                raise urllib.error.HTTPError(
                    req.full_url,
                    429,
                    "Too Many Requests",
                    Message(),
                    io.BytesIO(zero_quota_body),
                )
            return _FakeResponse('{"ok": true}')

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen_zero),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            res_zero = call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                models=["gemini-3.8-flash", "gemini-2.5-flash"],
                max_attempts=3,
                health_tracker=tracker_zero,
                sleep_fn=sleeps_zero.append,
            )

        self.assertEqual(res_zero, {"ok": True, "model_used": "gemini-2.5-flash"})
        self.assertEqual(calls_zero, ["gemini-3.8-flash", "gemini-2.5-flash"])
        self.assertEqual(sleeps_zero, [])
        self.assertTrue(tracker_zero.is_unhealthy("gemini", "gemini-3.8-flash"))

        # Case 2: Another worker marks model unhealthy while current worker is sleeping before retry
        tracker_mid = ModelHealthTracker(max_consecutive_429=3)
        calls_mid = []

        def fake_urlopen_mid(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            calls_mid.append(model_name)
            if model_name == "gemini-3.8-flash":
                raise urllib.error.HTTPError(
                    req.full_url, 429, "Too Many Requests", Message(), None
                )
            return _FakeResponse('{"ok": true}')

        def fake_sleep_marks_unhealthy(_sec):
            tracker_mid.mark_unhealthy("gemini", "gemini-3.8-flash", 429, "marked by peer worker")

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen_mid),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            res_mid = call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                models=["gemini-3.8-flash", "gemini-2.5-flash"],
                max_attempts=3,
                health_tracker=tracker_mid,
                sleep_fn=fake_sleep_marks_unhealthy,
            )

        self.assertEqual(res_mid, {"ok": True, "model_used": "gemini-2.5-flash"})
        self.assertEqual(calls_mid, ["gemini-3.8-flash", "gemini-2.5-flash"])

        # Case 3: Another worker marks model unhealthy while current worker is waiting in rate_limiter.acquire
        tracker_rl = ModelHealthTracker(max_consecutive_429=2)
        calls_rl = []

        class _MarkingRateLimiter:
            def acquire(self, _provider):
                if not tracker_rl.is_unhealthy("gemini", "gemini-3.8-flash"):
                    tracker_rl.mark_unhealthy(
                        "gemini", "gemini-3.8-flash", 429, "marked while waiting for rate limiter"
                    )

            def backoff(self, _provider, _delay):
                pass

        def fake_urlopen_rl(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            calls_rl.append(model_name)
            return _FakeResponse('{"ok": true}')

        with patch("urllib.request.urlopen", side_effect=fake_urlopen_rl):
            res_rl = call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                models=["gemini-3.8-flash", "gemini-2.5-flash"],
                max_attempts=2,
                health_tracker=tracker_rl,
                rate_limiter=_MarkingRateLimiter(),
            )

        self.assertEqual(res_rl, {"ok": True, "model_used": "gemini-2.5-flash"})
        self.assertEqual(calls_rl, ["gemini-2.5-flash"])

        # Case 4: Two concurrent workers hitting transient 429s send at most max_consecutive_429 requests
        from concurrent.futures import ThreadPoolExecutor
        import threading
        from scripts.llm_verify_utils import ProviderRateLimiter

        tracker_concurrent = ModelHealthTracker(max_consecutive_429=2)
        limiter_concurrent = ProviderRateLimiter(min_interval_sec=0.02)
        concurrent_counts = {}
        count_lock = threading.Lock()

        def fake_urlopen_concurrent(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            with count_lock:
                concurrent_counts[model_name] = concurrent_counts.get(model_name, 0) + 1
            if model_name == "gemini-3.8-flash":
                raise urllib.error.HTTPError(
                    req.full_url, 429, "Too Many Requests", Message(), None
                )
            return _FakeResponse('{"ok": true}')

        def _worker(_idx):
            return call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                models=["gemini-3.8-flash", "gemini-2.5-flash"],
                max_attempts=2,
                retry_429_sleep=0.05,
                health_tracker=tracker_concurrent,
                rate_limiter=limiter_concurrent,
            )

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen_concurrent),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            results = list(pool.map(_worker, range(2)))

        for res in results:
            self.assertEqual(res, {"ok": True, "model_used": "gemini-2.5-flash"})
        self.assertLessEqual(concurrent_counts.get("gemini-3.8-flash", 0), 2)
        self.assertEqual(concurrent_counts.get("gemini-2.5-flash"), 2)
        self.assertTrue(tracker_concurrent.is_unhealthy("gemini", "gemini-3.8-flash"))

    def test_call_gemini_http_402_and_401_fast_fail_provider_outage(self):
        from scripts.llm_verify_utils import ModelHealthTracker, NON_RETRYABLE_HTTP_CODES

        # Case 1: HTTP 402 across two sequential calls sharing ModelHealthTracker executes 1 total request instead of 18
        tracker_402 = ModelHealthTracker()
        calls_402 = []
        body_402 = json.dumps(
            {
                "error": {
                    "code": 402,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Your prepayment credits are depleted.",
                }
            }
        ).encode("utf-8")

        def fake_urlopen_402(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            calls_402.append(model_name)
            raise urllib.error.HTTPError(
                req.full_url,
                402,
                "Payment Required",
                Message(),
                io.BytesIO(body_402),
            )

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen_402),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            res1 = call_gemini(
                "sys",
                "usr1",
                api_key="KEY",
                models=list(DEFAULT_GEMINI_MODELS),
                max_attempts=2,
                health_tracker=tracker_402,
                non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
            )
            res2 = call_gemini(
                "sys",
                "usr2",
                api_key="KEY",
                models=list(DEFAULT_GEMINI_MODELS),
                max_attempts=2,
                health_tracker=tracker_402,
                non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
            )

        self.assertEqual(len(calls_402), 1)
        self.assertTrue(tracker_402.is_provider_unhealthy("gemini"))
        self.assertEqual(res1["status"], "error")
        self.assertIn("HTTP 402", res1["reason"])
        self.assertIn("prepayment credits are depleted", res1["reason"])
        self.assertEqual(res2["status"], "error")
        self.assertIn("provider unhealthy", res2["reason"])
        self.assertIn("HTTP 402", res2["reason"])

        # Case 2: HTTP 401 also marks provider unhealthy and breaks immediately out of model loop
        tracker_401 = ModelHealthTracker()
        calls_401 = []

        def fake_urlopen_401(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            calls_401.append(model_name)
            raise urllib.error.HTTPError(
                req.full_url,
                401,
                "Unauthorized",
                Message(),
                io.BytesIO(b'{"error":{"code":401,"message":"API key not valid"}}'),
            )

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen_401),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            res_401_1 = call_gemini(
                "sys",
                "usr1",
                api_key="BAD_KEY",
                models=list(DEFAULT_GEMINI_MODELS),
                health_tracker=tracker_401,
                non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
            )
            res_401_2 = call_gemini(
                "sys",
                "usr2",
                api_key="BAD_KEY",
                models=list(DEFAULT_GEMINI_MODELS),
                health_tracker=tracker_401,
                non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
            )

        self.assertEqual(len(calls_401), 1)
        self.assertTrue(tracker_401.is_provider_unhealthy("gemini"))
        self.assertEqual(res_401_1["status"], "error")
        self.assertIn("HTTP 401", res_401_1["reason"])
        self.assertEqual(res_401_2["status"], "error")
        self.assertIn("provider unhealthy", res_401_2["reason"])

    def test_free_tier_model_order_rpm_pacing_and_plan_billing_429_handling(self):
        from scripts.llm_verify_utils import (
            DEFAULT_PROVIDER_MIN_INTERVAL_SEC,
            ModelHealthTracker,
            ProviderRateLimiter,
            extract_retry_delay_sec,
            is_rpm_rate_limit,
        )

        self.assertEqual(DEFAULT_GEMINI_MODELS[0], "gemini-3.5-flash-lite")
        self.assertGreaterEqual(DEFAULT_PROVIDER_MIN_INTERVAL_SEC, 6.5)

        with patch.dict(os.environ, {"GEMINI_MIN_INTERVAL_SEC": "8.2"}, clear=False):
            self.assertEqual(ProviderRateLimiter().min_interval_sec, 8.2)
        self.assertEqual(ProviderRateLimiter(min_interval_sec=0.0).min_interval_sec, 0.0)

        err_429 = urllib.error.HTTPError(
            "https://example.com", 429, "Too Many Requests", Message(), None
        )
        plan_billing_body = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "You exceeded your current quota, please check your plan and billing details.",
                }
            }
        )
        rpm_body = json.dumps(
            {
                "error": {
                    "code": 429,
                    "message": "You exceeded your current quota, please check your plan and billing details. Please retry in 7.39s.",
                    "details": [
                        {
                            "violations": [
                                {
                                    "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                                    "quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
                                    "quotaValue": "10",
                                }
                            ]
                        }
                    ],
                }
            }
        )
        self.assertTrue(is_daily_quota_exhausted(err_429, plan_billing_body))
        self.assertFalse(is_rpm_rate_limit(err_429, plan_billing_body))
        self.assertFalse(is_daily_quota_exhausted(err_429, rpm_body))
        self.assertTrue(is_rpm_rate_limit(err_429, rpm_body))
        self.assertAlmostEqual(extract_retry_delay_sec(rpm_body), 7.39, places=2)

        # RPM 429 must NOT blacklist the sole working model, even across consecutive calls
        tracker = ModelHealthTracker(max_consecutive_429=2)
        sleeps = []
        attempts = []

        def fake_rpm_then_ok(req, timeout=25):
            attempts.append(req.full_url)
            if len(attempts) <= 2:
                raise urllib.error.HTTPError(
                    req.full_url,
                    429,
                    "Too Many Requests",
                    Message(),
                    io.BytesIO(rpm_body.encode("utf-8")),
                )
            return _FakeResponse('{"ok": true}')

        with (
            patch("urllib.request.urlopen", side_effect=fake_rpm_then_ok),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            r1 = call_gemini(
                "sys",
                "usr1",
                api_key="KEY",
                models=["gemini-2.5-flash-lite"],
                max_attempts=2,
                health_tracker=tracker,
                sleep_fn=sleeps.append,
            )
            r2 = call_gemini(
                "sys",
                "usr2",
                api_key="KEY",
                models=["gemini-2.5-flash-lite"],
                max_attempts=2,
                health_tracker=tracker,
                sleep_fn=sleeps.append,
            )

        self.assertEqual(r1["status"], "error")
        self.assertFalse(tracker.is_unhealthy("gemini", "gemini-2.5-flash-lite"))
        self.assertEqual(r2["ok"], True)
        self.assertEqual(r2["model_used"], "gemini-2.5-flash-lite")
        self.assertIn(7.39, sleeps)

        # Request body uses native systemInstruction with raw-JSON reminder when grounded
        captured_bodies = []

        def capture_ok(req, timeout=25):
            captured_bodies.append(json.loads(req.data.decode("utf-8")))
            return _FakeResponse('{"ok": true}')

        with patch("urllib.request.urlopen", side_effect=capture_ok):
            call_gemini("my sys", "my usr", use_search=True, api_key="KEY")

        self.assertEqual(
            captured_bodies[0]["contents"], [{"role": "user", "parts": [{"text": "my usr"}]}]
        )
        self.assertIn("my sys", captured_bodies[0]["systemInstruction"]["parts"][0]["text"])
        self.assertIn(
            "Return ONLY raw valid JSON",
            captured_bodies[0]["systemInstruction"]["parts"][0]["text"],
        )

    def test_shared_verifier_scaffolding_helpers(self):
        from scripts.llm_verify_utils import (
            NON_RETRYABLE_HTTP_CODES,
            ModelHealthTracker,
            ProviderRateLimiter,
            apply_verified_csv_fix,
            build_catalog_lookup,
            build_verifier_arg_parser,
            call_gemini_with_defaults,
            run_verifier_cli,
        )

        # 1. call_gemini_with_defaults wires defaults and optional wrap_list_key
        captured = []

        def _fake_call(sys_p, usr_p, **kwargs):
            captured.append((sys_p, usr_p, kwargs))
            return {"ok": True}

        call_gemini_with_defaults("sys", "usr", api_key="KEY", call_fn=_fake_call)
        call_gemini_with_defaults(
            "sys", "usr", api_key="KEY", call_fn=_fake_call, wrap_list_key="qualifying_players"
        )
        self.assertNotIn("wrap_list_key", captured[0][2])
        self.assertIsInstance(captured[0][2]["rate_limiter"], ProviderRateLimiter)
        self.assertIsInstance(captured[0][2]["health_tracker"], ModelHealthTracker)
        self.assertEqual(captured[0][2]["non_retryable_codes"], NON_RETRYABLE_HTTP_CODES)
        self.assertEqual(captured[1][2]["wrap_list_key"], "qualifying_players")

        # 2. build_catalog_lookup uses caller load_catalog_fn only when catalog is None
        loader_calls = []
        sentinel = {"ederson": {"Name": "Ederson"}}
        res_none = build_catalog_lookup(
            None, load_catalog_fn=lambda: loader_calls.append(1) or sentinel
        )
        self.assertIs(res_none, sentinel)
        self.assertEqual(len(loader_calls), 1)
        res_list = build_catalog_lookup(
            [{"Name": "Bukayo Saka", "Aliases": []}],
            load_catalog_fn=lambda: loader_calls.append(2) or sentinel,
        )
        self.assertIn("bukayo saka", res_list)
        self.assertEqual(len(loader_calls), 1)

        # 3. build_verifier_arg_parser defines all six standard flags
        parser = build_verifier_arg_parser(
            "Test Verifier",
            "default.csv",
            csv_help="CSV path",
            fix_help="Fix mode",
        )
        parsed = parser.parse_args(
            [
                "--puzzle",
                "7",
                "--limit",
                "2",
                "--fix",
                "--dry-run",
                "--csv",
                "x.csv",
                "--report-sheet",
            ]
        )
        self.assertEqual(
            (
                parsed.puzzle,
                parsed.limit,
                parsed.fix,
                parsed.dry_run,
                parsed.csv,
                parsed.report_sheet,
            ),
            (7, 2, True, True, "x.csv", True),
        )

        # 4. run_verifier_cli: missing key exits 1
        with self.assertRaises(SystemExit) as missing_key_ctx:
            run_verifier_cli(
                description="Test",
                default_csv="default.csv",
                verify_fn=lambda *_a, **_kw: True,
                get_api_key_fn=lambda: "",
                argv=["--puzzle", "1"],
            )
        self.assertEqual(missing_key_ctx.exception.code, 1)

        # 5. run_verifier_cli: exit_on_false=True exits 1 on False, 0 on True, shares trackers
        seen = []

        def _ab_verify(pnum, **kw):
            seen.append((pnum, kw["health_tracker"], kw["rate_limiter"]))
            return pnum == 1

        with self.assertRaises(SystemExit) as ab_ctx:
            run_verifier_cli(
                description="Test AB",
                default_csv="ab.csv",
                verify_fn=_ab_verify,
                get_api_key_fn=lambda: "KEY",
                exit_on_false=True,
                argv=["--limit", "2"],
            )
        self.assertEqual(ab_ctx.exception.code, 1)
        self.assertIs(seen[0][1], seen[1][1])
        self.assertIs(seen[0][2], seen[1][2])

        # 6. run_verifier_cli: exit_on_false=False preloads catalog and exits 0 on unconfirmed
        tat_catalogs = []
        run_verifier_cli(
            description="Test TAT",
            default_csv="tat.csv",
            verify_fn=lambda _d, **kw: (
                tat_catalogs.append(kw.get("catalog")) or ("unconfirmed", [], "gemini")
            ),
            get_api_key_fn=lambda: "KEY",
            preload_catalog_fn=lambda: sentinel,
            exit_on_false=False,
            argv=["--puzzle", "3"],
        )
        self.assertEqual(tat_catalogs, [sentinel])

        # 7. apply_verified_csv_fix handles dry-run, rollback, and commit
        csv_path = os.path.join(self.tmpdir, "shared_fix_test.csv")
        orig_bytes = b"game_day,val\r\n1,orig\r\n"
        with open(csv_path, "wb") as f:
            f.write(orig_bytes)

        committed_dry, res_dry, errs_dry = apply_verified_csv_fix(
            csv_path,
            "this_and_that",
            1,
            lambda is_dry: (True, ["Bukayo Saka"]),
            dry_run=True,
        )
        self.assertFalse(committed_dry)
        self.assertEqual(res_dry, (True, ["Bukayo Saka"]))
        self.assertEqual(errs_dry, [])

        audit_calls = []

        def _fail_post_audit(_gid, _pnum, _cp):
            audit_calls.append(1)
            return [] if len(audit_calls) == 1 else ["Tier 1 error"]

        def _write_csv(content):
            with open(csv_path, "wb") as f:
                f.write(content)
            return True, ["Bukayo Saka"]

        committed_rb, _res_rb, errs_rb = apply_verified_csv_fix(
            csv_path,
            "this_and_that",
            1,
            lambda _dry: _write_csv(b"game_day,val\r\n1,bad\r\n"),
            dry_run=False,
            audit_fn=_fail_post_audit,
        )
        self.assertFalse(committed_rb)
        self.assertEqual(errs_rb, ["Tier 1 error"])
        with open(csv_path, "rb") as f:
            self.assertEqual(f.read(), orig_bytes)

        committed_ok, _res_ok, errs_ok = apply_verified_csv_fix(
            csv_path,
            "this_and_that",
            1,
            lambda _dry: _write_csv(b"game_day,val\r\n1,good\r\n"),
            dry_run=False,
            audit_fn=lambda *_a: [],
        )
        self.assertTrue(committed_ok)
        self.assertEqual(errs_ok, [])

    def test_evaluate_anyone_but_numeric_cutoffs_routes_incomplete_profiles_to_review(self):
        """Incomplete club profiles below min_goals return 'review'; complete profiles below min_goals still return 'reject'."""
        from scripts.llm_verify_utils import evaluate_anyone_but_numeric_cutoffs

        lookup = {
            "by_id": {
                "3730": {
                    "player_id": 3730,
                    "name": "Kim Källström",
                    "club_stats_source": "davidcariboo_appearances_post_2012",
                    "club_stats_completeness": "partial_post_2012",
                    "overall": {"total_goals": 21},
                },
                "999001": {
                    "player_id": 999001,
                    "name": "Incomplete Scorer",
                    "club_stats_source": "none",
                    "club_stats_completeness": "incomplete",
                    "overall": {"total_goals": 12},
                },
                "999002": {
                    "player_id": 999002,
                    "name": "Complete Low Scorer",
                    "club_stats_source": "salimt_player_performances",
                    "club_stats_completeness": "complete",
                    "overall": {"total_goals": 15},
                },
                "999003": {
                    "player_id": 999003,
                    "name": "Partial High Scorer",
                    "club_stats_source": "davidcariboo_appearances_post_2012",
                    "club_stats_completeness": "partial_post_2012",
                    "overall": {"total_goals": 120},
                },
            },
            "by_name": {},
        }

        dec_partial, reason_partial = evaluate_anyone_but_numeric_cutoffs(
            "Swedish players with 50+ career goals",
            {"player_id": 3730, "Name": "Kim Källström"},
            canonical_name="Kim Källström",
            career_stats_lookup=lookup,
        )
        self.assertEqual(dec_partial, "review")
        self.assertIn("partial_post_2012", reason_partial)

        dec_incomplete, reason_incomplete = evaluate_anyone_but_numeric_cutoffs(
            "Swedish players with 50+ career goals",
            {"player_id": 999001, "Name": "Incomplete Scorer"},
            canonical_name="Incomplete Scorer",
            career_stats_lookup=lookup,
        )
        self.assertEqual(dec_incomplete, "review")
        self.assertIn("incomplete", reason_incomplete)

        dec_complete, reason_complete = evaluate_anyone_but_numeric_cutoffs(
            "Swedish players with 50+ career goals",
            {"player_id": 999002, "Name": "Complete Low Scorer"},
            canonical_name="Complete Low Scorer",
            career_stats_lookup=lookup,
        )
        self.assertEqual(dec_complete, "reject")
        self.assertIn("below required 50+", reason_complete)

        dec_pass, _ = evaluate_anyone_but_numeric_cutoffs(
            "Swedish players with 50+ career goals",
            {"player_id": 999003, "Name": "Partial High Scorer"},
            canonical_name="Partial High Scorer",
            career_stats_lookup=lookup,
        )
        self.assertEqual(dec_pass, "pass")

    def test_call_gemini_fast_fails_without_sleep_and_marks_provider_unhealthy_on_full_outage(self):
        from scripts.llm_verify_utils import (
            DEFAULT_PROVIDER_MIN_INTERVAL_SEC,
            NON_RETRYABLE_HTTP_CODES,
            ModelHealthTracker,
            ProviderRateLimiter,
        )

        tracker = ModelHealthTracker()
        limiter = ProviderRateLimiter(min_interval_sec=DEFAULT_PROVIDER_MIN_INTERVAL_SEC)
        models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"]
        requested_models = []

        daily_429_body = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "You exceeded your current quota, please check your plan and billing details.",
                }
            }
        ).encode("utf-8")
        not_found_body = json.dumps(
            {
                "error": {
                    "code": 404,
                    "status": "NOT_FOUND",
                    "message": "models/gemini-3.5-flash-lite is not found for API version v1beta.",
                }
            }
        ).encode("utf-8")

        def fake_urlopen(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            requested_models.append(model_name)
            if model_name == models[0]:
                raise urllib.error.HTTPError(
                    req.full_url, 404, "Not Found", Message(), io.BytesIO(not_found_body)
                )
            raise urllib.error.HTTPError(
                req.full_url, 429, "Too Many Requests", Message(), io.BytesIO(daily_429_body)
            )

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
            patch("scripts.llm_verify_utils.time.sleep") as mock_sleep,
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            res1 = call_gemini(
                "sys",
                "usr1",
                api_key="KEY",
                models=models,
                max_attempts=2,
                health_tracker=tracker,
                rate_limiter=limiter,
                non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
            )
            res2 = call_gemini(
                "sys",
                "usr2",
                api_key="KEY",
                models=models,
                max_attempts=2,
                health_tracker=tracker,
                rate_limiter=limiter,
                non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
            )

        self.assertEqual(requested_models, models)
        self.assertEqual(mock_sleep.call_count, 0)
        self.assertTrue(tracker.is_provider_unhealthy("gemini"))
        self.assertEqual(res1["status"], "error")
        self.assertEqual(res2["status"], "error")
        self.assertIn("provider unhealthy", res2["reason"])

    def test_call_gemini_subset_exhaustion_preserves_provider_health_when_primary_succeeded(self):
        from scripts.llm_verify_utils import NON_RETRYABLE_HTTP_CODES, ModelHealthTracker

        tracker = ModelHealthTracker()
        daily_429_body = json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "You exceeded your current quota, please check your plan and billing details.",
                }
            }
        ).encode("utf-8")

        def fake_urlopen(req, timeout=25):
            model_name = req.full_url.split("/models/")[1].split(":")[0]
            if model_name == "gemini-3.5-flash-lite":
                return _FakeResponse('{"ok": true}')
            raise urllib.error.HTTPError(
                req.full_url, 429, "Too Many Requests", Message(), io.BytesIO(daily_429_body)
            )

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
            self.assertLogs("scripts.llm_verify_utils", level="WARNING"),
        ):
            primary_res = call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                models=["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
                health_tracker=tracker,
                non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
            )
            consensus_res = call_gemini(
                "sys",
                "usr",
                api_key="KEY",
                models=["gemini-3.1-flash-lite", "gemini-3-flash-preview"],
                health_tracker=tracker,
                non_retryable_codes=NON_RETRYABLE_HTTP_CODES,
            )

        self.assertEqual(primary_res, {"ok": True, "model_used": "gemini-3.5-flash-lite"})
        self.assertEqual(consensus_res["status"], "error")
        self.assertFalse(tracker.is_provider_unhealthy("gemini"))

    def test_summarize_audit_reports_writes_step_summary_and_warns_on_degraded_status(self):
        from scripts.llm_verify_utils import summarize_audit_reports

        with tempfile.TemporaryDirectory() as tmpdir:
            reports_dir = os.path.join(tmpdir, "reports")
            os.makedirs(reports_dir)
            summary_path = os.path.join(tmpdir, "step_summary.md")

            outage_path = os.path.join(reports_dir, "audit_2027-01-01.json")
            with open(outage_path, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "targetDate": "2027-01-01",
                        "status": "AI_OUTAGE",
                        "aiErrorCount": 20,
                        "aiSkippedCount": 0,
                        "issues": [],
                        "ai_checks": [{"result": {"status": "error"}}] * 20,
                        "execTimeSec": 8.4,
                    },
                    f,
                )

            degraded_path = os.path.join(reports_dir, "audit_league_packs_2027-01-01.json")
            with open(degraded_path, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "targetDate": "2027-01-01",
                        "status": "AI_DEGRADED",
                        "aiErrorCount": 4,
                        "aiSkippedCount": 0,
                        "issues": [{"severity": "WARNING", "message": "Advisory note"}],
                        "ai_checks": [{"result": {"status": "error"}}] * 4
                        + [{"result": {"status": "ok"}}] * 2,
                        "execTimeSec": 12.1,
                    },
                    f,
                )

            buf = io.StringIO()
            records = summarize_audit_reports(
                report_glob=os.path.join(reports_dir, "audit_*.json"),
                step_summary_path=summary_path,
                title="Daily Puzzle AI Audit",
                stream=buf,
            )

            self.assertEqual(len(records), 2)
            output = buf.getvalue()
            self.assertIn(
                "::warning::Daily Puzzle AI Audit completed in degraded advisory mode", output
            )
            self.assertIn("status=AI_OUTAGE", output)
            self.assertIn("status=AI_DEGRADED", output)

            with open(summary_path, encoding="utf-8") as f:
                summary_text = f.read()
            self.assertIn("### Daily Puzzle AI Audit", summary_text)
            self.assertIn("`AI_OUTAGE`", summary_text)
            self.assertIn("`AI_DEGRADED`", summary_text)

            # PASS report writes summary without ::warning:: annotation
            pass_dir = os.path.join(tmpdir, "pass_reports")
            os.makedirs(pass_dir)
            pass_path = os.path.join(pass_dir, "audit_2027-01-02.json")
            with open(pass_path, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "targetDate": "2027-01-02",
                        "status": "PASS",
                        "aiErrorCount": 0,
                        "aiSkippedCount": 0,
                        "issues": [],
                        "ai_checks": [{"result": {"status": "ok"}}],
                        "execTimeSec": 5.0,
                    },
                    f,
                )
            pass_buf = io.StringIO()
            summarize_audit_reports(
                report_glob=os.path.join(pass_dir, "audit_*.json"),
                step_summary_path=summary_path,
                title="Daily Puzzle AI Audit",
                stream=pass_buf,
            )
            self.assertNotIn("::warning::", pass_buf.getvalue())
            self.assertIn("status=PASS", pass_buf.getvalue())


if __name__ == "__main__":
    unittest.main()

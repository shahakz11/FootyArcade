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
        self.assertEqual(NON_RETRYABLE_HTTP_CODES, frozenset({400, 401, 403, 404}))

        tracker = ModelHealthTracker(max_consecutive_429=2)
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
        tracker.reset()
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

        self.assertEqual(max_answers_for_category("trophy_club"), 10)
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
        self.assertEqual(len(added_by_day[2]), 2)  # trophy_club: 8 -> 10
        self.assertEqual(len(added_by_day[3]), 2)  # club_nation: 8 -> 10
        self.assertEqual(len(added_by_day[4]), 3)  # club_club: 8 -> 11

        with open(tat_csv, encoding="utf-8") as f:
            by_day = {int(r["game_day"]): r for r in csv.DictReader(f)}
        self.assertEqual(by_day[1]["total_answers"], "9")
        self.assertEqual(by_day[2]["total_answers"], "10")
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


if __name__ == "__main__":
    unittest.main()

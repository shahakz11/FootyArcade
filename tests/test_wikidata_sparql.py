"""Unit tests for scripts/wikidata_sparql.py and its Wikidata sync script callers."""

from __future__ import annotations

import ast
import email.message
import io
import json
import os
import subprocess
import sys
import unittest
import urllib.error
import urllib.parse
from pathlib import Path
from unittest import mock

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts import (
    reconcile_wikidata_career_stats as career_stats,
    sync_entity_crosswalk as crosswalk,
    sync_free_delta_sources as free_delta,
    sync_honours_registry as honours,
    wikidata_sparql,
)


def _mock_response(payload: dict | bytes) -> mock.MagicMock:
    raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
    resp = mock.MagicMock()
    resp.read.return_value = raw
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


def _make_http_error(
    code: int,
    *,
    reason: str = "Error",
    retry_after: str | None = None,
    url: str = wikidata_sparql.WIKIDATA_SPARQL_ENDPOINT,
) -> urllib.error.HTTPError:
    headers = email.message.Message()
    if retry_after is not None:
        headers["Retry-After"] = retry_after
    return urllib.error.HTTPError(url, code, reason, headers, io.BytesIO(b""))


class TestWikidataSparqlHelper(unittest.TestCase):
    """Tests for the shared stdlib-only scripts/wikidata_sparql.py helper."""

    def test_module_is_stdlib_only_leaf(self) -> None:
        src_path = Path(PROJECT_ROOT) / "scripts" / "wikidata_sparql.py"
        tree = ast.parse(src_path.read_text(encoding="utf-8"))
        imported_roots: set[str] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imported_roots.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported_roots.add(node.module.split(".")[0])

        self.assertNotIn("scripts", imported_roots)
        non_stdlib = imported_roots - set(sys.stdlib_module_names) - {"__future__"}
        self.assertEqual(non_stdlib, set(), f"Unexpected non-stdlib imports: {non_stdlib}")

    def test_post_request_construction_and_headers(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req, timeout=None):
            captured["req"] = req
            captured["timeout"] = timeout
            return _mock_response({"results": {"bindings": [{"item": {"value": "Q1"}}]}})

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            rows = wikidata_sparql.run_sparql_query(
                "SELECT * WHERE {}",
                user_agent="TestAgent/1.0",
                method="POST",
                timeout=42,
            )

        self.assertEqual(rows, [{"item": {"value": "Q1"}}])
        self.assertEqual(captured["timeout"], 42)
        req = captured["req"]
        self.assertEqual(req.full_url, wikidata_sparql.WIKIDATA_SPARQL_ENDPOINT)
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(
            req.data,
            urllib.parse.urlencode({"query": "SELECT * WHERE {}", "format": "json"}).encode(
                "utf-8"
            ),
        )
        self.assertEqual(req.get_header("User-agent"), "TestAgent/1.0")
        self.assertEqual(req.get_header("Accept"), "application/sparql-results+json")
        self.assertEqual(
            req.get_header("Content-type"),
            "application/x-www-form-urlencoded; charset=UTF-8",
        )

    def test_get_request_construction_and_headers(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req, timeout=None):
            captured["req"] = req
            captured["timeout"] = timeout
            return _mock_response({"results": {"bindings": [{"x": {"value": "1"}}]}})

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            rows = wikidata_sparql.run_sparql_query(
                "SELECT ?x WHERE {}",
                user_agent="GetAgent/1.0",
                method="GET",
                timeout=33,
            )

        self.assertEqual(rows, [{"x": {"value": "1"}}])
        self.assertEqual(captured["timeout"], 33)
        req = captured["req"]
        expected_url = (
            wikidata_sparql.WIKIDATA_SPARQL_ENDPOINT
            + "?"
            + urllib.parse.urlencode({"query": "SELECT ?x WHERE {}", "format": "json"})
        )
        self.assertEqual(req.full_url, expected_url)
        self.assertEqual(req.get_method(), "GET")
        self.assertIsNone(req.data)
        self.assertEqual(req.get_header("User-agent"), "GetAgent/1.0")
        self.assertEqual(req.get_header("Accept"), "application/sparql-results+json")
        self.assertIsNone(req.get_header("Content-type"))

    def test_invalid_method_raises_value_error(self) -> None:
        with self.assertRaisesRegex(ValueError, "Unsupported HTTP method"):
            wikidata_sparql.run_sparql_query("SELECT 1", user_agent="Test/1.0", method="DELETE")

    def test_missing_results_key_returns_empty_list(self) -> None:
        with mock.patch("urllib.request.urlopen", return_value=_mock_response({})):
            rows = wikidata_sparql.run_sparql_query("SELECT 1", user_agent="Test/1.0")
        self.assertEqual(rows, [])

    def test_http_429_retry_after_parsing_and_clamping(self) -> None:
        cases = [
            ("12", 12.0),
            ("1", 5.0),
            ("0", 5.0),
            ("250", 90.0),
            (None, 30.0),
            ("not-a-number", 30.0),
        ]
        for header_val, expected_sleep in cases:
            with self.subTest(retry_after=header_val):
                err = _make_http_error(429, reason="Too Many Requests", retry_after=header_val)
                with (
                    mock.patch(
                        "urllib.request.urlopen",
                        side_effect=[err, _mock_response({"results": {"bindings": []}})],
                    ),
                    mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep,
                ):
                    wikidata_sparql.run_sparql_query(
                        "SELECT 1",
                        user_agent="Test/1.0",
                        retries=2,
                        handle_429_retry_after=True,
                        retry_after_min=5.0,
                        retry_after_default=30.0,
                        retry_after_max=90.0,
                    )
                mock_sleep.assert_called_once_with(expected_sleep)

    def test_http_429_disabled_uses_linear_backoff(self) -> None:
        err = _make_http_error(429, reason="Too Many Requests", retry_after="60")
        with (
            mock.patch(
                "urllib.request.urlopen",
                side_effect=[err, _mock_response({"results": {"bindings": []}})],
            ),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep,
        ):
            wikidata_sparql.run_sparql_query(
                "SELECT 1",
                user_agent="Test/1.0",
                retries=2,
                backoff_base=2.0,
                handle_429_retry_after=False,
                retry_exceptions=(urllib.error.URLError,),
            )
        mock_sleep.assert_called_once_with(2.0)

    def test_non_429_http_error_linear_backoff_and_final_attempt_sleep_modes(self) -> None:
        err = _make_http_error(503, reason="Service Unavailable")

        with (
            mock.patch("urllib.request.urlopen", side_effect=[err, err, err]),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep,
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                r"^Custom prefix failed after 3 attempts: HTTP Error 503: Service Unavailable$",
            ):
                wikidata_sparql.run_sparql_query(
                    "SELECT 1",
                    user_agent="Test/1.0",
                    retries=3,
                    backoff_base=2.5,
                    sleep_on_final_attempt=False,
                    error_prefix="Custom prefix",
                )
        self.assertEqual(mock_sleep.call_args_list, [mock.call(2.5), mock.call(5.0)])

        with (
            mock.patch("urllib.request.urlopen", side_effect=[err, err, err]),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep_final,
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                r"^Batch query failed after 3 attempts: HTTP Error 503: Service Unavailable$",
            ):
                wikidata_sparql.run_sparql_query(
                    "SELECT 1",
                    user_agent="Test/1.0",
                    retries=3,
                    backoff_base=2.0,
                    handle_429_retry_after=False,
                    retry_exceptions=(urllib.error.URLError,),
                    sleep_on_final_attempt=True,
                    error_prefix="Batch query",
                )
        self.assertEqual(
            mock_sleep_final.call_args_list,
            [mock.call(2.0), mock.call(4.0), mock.call(6.0)],
        )

    def test_exception_filtering_propagates_unlisted_exceptions(self) -> None:
        with (
            mock.patch("urllib.request.urlopen", side_effect=ValueError("bad value")),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep,
        ):
            with self.assertRaisesRegex(ValueError, "bad value"):
                wikidata_sparql.run_sparql_query(
                    "SELECT 1",
                    user_agent="Test/1.0",
                    retries=3,
                    retry_exceptions=(urllib.error.URLError, TimeoutError),
                )
        mock_sleep.assert_not_called()

    def test_http_error_propagates_when_429_disabled_and_not_in_retry_exceptions(self) -> None:
        err = _make_http_error(500, reason="Server Error")
        with (
            mock.patch("urllib.request.urlopen", side_effect=err),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep,
        ):
            with self.assertRaises(urllib.error.HTTPError):
                wikidata_sparql.run_sparql_query(
                    "SELECT 1",
                    user_agent="Test/1.0",
                    retries=3,
                    handle_429_retry_after=False,
                    retry_exceptions=(TimeoutError,),
                )
        mock_sleep.assert_not_called()


class TestCallerWrappers(unittest.TestCase):
    """Verify all three Wikidata sync scripts preserve their exact transport/retry contracts."""

    def test_exported_endpoint_constants_preserved(self) -> None:
        expected = "https://query.wikidata.org/sparql"
        self.assertEqual(wikidata_sparql.WIKIDATA_SPARQL_ENDPOINT, expected)
        self.assertEqual(crosswalk.WIKIDATA_SPARQL_ENDPOINT, expected)
        self.assertEqual(honours.WIKIDATA_SPARQL_ENDPOINT, expected)
        self.assertEqual(career_stats.WIKIDATA_SPARQL_ENDPOINT, expected)

    def test_sync_entity_crosswalk_wrapper_semantics(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req, timeout=None):
            captured["req"] = req
            captured["timeout"] = timeout
            return _mock_response({"results": {"bindings": [{"club": {"value": "Q8682"}}]}})

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            rows = crosswalk.run_sparql_query("SELECT ?club WHERE {}")

        self.assertEqual(rows, [{"club": {"value": "Q8682"}}])
        self.assertEqual(captured["timeout"], 55)
        req = captured["req"]
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.get_header("User-agent"), crosswalk.USER_AGENT)
        self.assertEqual(req.get_header("Accept"), "application/sparql-results+json")
        self.assertEqual(
            req.get_header("Content-type"),
            "application/x-www-form-urlencoded; charset=UTF-8",
        )

        # Verify 429 cap (90s), default (30s), floor (5s), 2.5s backoff, and broad Exception retry
        err_429_high = _make_http_error(429, retry_after="200")
        err_429_none = _make_http_error(429, retry_after=None)
        with (
            mock.patch(
                "urllib.request.urlopen",
                side_effect=[err_429_high, err_429_none, ValueError("boom")],
            ),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep,
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                r"^Wikidata SPARQL query failed after 3 attempts: boom$",
            ):
                crosswalk.run_sparql_query("SELECT 1", retries=3)
        self.assertEqual(mock_sleep.call_args_list, [mock.call(90.0), mock.call(30.0)])

        with (
            mock.patch(
                "urllib.request.urlopen",
                side_effect=[RuntimeError("net"), RuntimeError("net")],
            ),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep_exc,
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                r"^Wikidata SPARQL query failed after 2 attempts: net$",
            ):
                crosswalk.run_sparql_query("SELECT 1", retries=2)
        self.assertEqual(mock_sleep_exc.call_args_list, [mock.call(2.5)])

    def test_sync_free_delta_sources_compatibility(self) -> None:
        self.assertIs(free_delta.run_sparql_query, crosswalk.run_sparql_query)
        captured: list[tuple[object, object]] = []

        def fake_urlopen(req, timeout=None):
            captured.append((req, timeout))
            return _mock_response({"results": {"bindings": []}})

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            stints = free_delta.fetch_wikidata_post_cutoff_stints(
                {"Q615": "28003"},
                {},
                sleep_seconds=0,
            )
            portraits = free_delta.fetch_wikidata_p18_portraits(
                {"Q615": "28003"},
                sleep_seconds=0,
            )

        self.assertEqual(stints, [])
        self.assertEqual(portraits, {})
        self.assertEqual(len(captured), 2)
        for req, timeout in captured:
            self.assertEqual(timeout, 55)
            self.assertEqual(req.get_method(), "POST")
            self.assertEqual(req.get_header("User-agent"), free_delta.USER_AGENT)

    def test_sync_honours_registry_wrapper_semantics(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req, timeout=None):
            captured["req"] = req
            captured["timeout"] = timeout
            return _mock_response({"results": {"bindings": [{"item": {"value": "Q615"}}]}})

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            rows = honours.run_sparql_query("SELECT ?item WHERE {}")

        self.assertEqual(rows, [{"item": {"value": "Q615"}}])
        self.assertEqual(captured["timeout"], 60)
        req = captured["req"]
        self.assertEqual(req.get_method(), "GET")
        self.assertEqual(req.get_header("User-agent"), honours.USER_AGENT)
        self.assertEqual(req.get_header("Accept"), "application/sparql-results+json")
        self.assertIsNone(req.get_header("Content-type"))

        # Verify 429 cap (120s), default (65s), and 2.0s backoff on URLError/TimeoutError
        err_429_high = _make_http_error(429, retry_after="300")
        err_429_none = _make_http_error(429, retry_after=None)
        with (
            mock.patch(
                "urllib.request.urlopen",
                side_effect=[err_429_high, err_429_none, TimeoutError("timed out")],
            ),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep,
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                r"^Wikidata SPARQL query failed after 3 attempts: timed out$",
            ):
                honours.run_sparql_query("SELECT 1", retries=3)
        self.assertEqual(mock_sleep.call_args_list, [mock.call(120.0), mock.call(65.0)])

        # Verify JSONDecodeError is NOT retried by sync_honours_registry
        with (
            mock.patch("urllib.request.urlopen", return_value=_mock_response(b"{not-json")),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep_json,
        ):
            with self.assertRaises(json.JSONDecodeError):
                honours.run_sparql_query("SELECT 1", retries=3)
        mock_sleep_json.assert_not_called()

    def test_reconcile_wikidata_career_stats_batch_semantics(self) -> None:
        captured: dict[str, object] = {}

        def fake_urlopen(req, timeout=None):
            captured["req"] = req
            captured["timeout"] = timeout
            return _mock_response({"results": {"bindings": [{"tmId": {"value": "28003"}}]}})

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            rows = career_stats._query_wikidata_batch([28003])

        self.assertEqual(rows, [{"tmId": {"value": "28003"}}])
        self.assertEqual(captured["timeout"], 45)
        req = captured["req"]
        self.assertEqual(req.get_method(), "GET")
        self.assertEqual(req.get_header("User-agent"), career_stats.USER_AGENT)
        self.assertEqual(req.get_header("Accept"), "application/sparql-results+json")
        self.assertIsNone(req.get_header("Content-type"))
        self.assertIn("28003", urllib.parse.unquote(req.full_url))

        # Verify 429 ignores Retry-After, retries JSONDecodeError, sleeps on final attempt,
        # and uses "Wikidata SPARQL batch query" error prefix.
        err_429 = _make_http_error(429, reason="Too Many Requests", retry_after="90")
        with (
            mock.patch(
                "urllib.request.urlopen",
                side_effect=[
                    err_429,
                    _mock_response(b"{invalid"),
                    TimeoutError("slow"),
                ],
            ),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep,
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                r"^Wikidata SPARQL batch query failed after 3 attempts: slow$",
            ):
                career_stats._query_wikidata_batch([28003], retries=3)
        self.assertEqual(
            mock_sleep.call_args_list,
            [mock.call(2.0), mock.call(4.0), mock.call(6.0)],
        )

        # Verify unrelated ValueError is not retried
        with (
            mock.patch("urllib.request.urlopen", side_effect=KeyError("unexpected")),
            mock.patch("scripts.wikidata_sparql.time.sleep") as mock_sleep_unlisted,
        ):
            with self.assertRaises(KeyError):
                career_stats._query_wikidata_batch([28003], retries=3)
        mock_sleep_unlisted.assert_not_called()

    def test_reconcile_wikidata_career_stats_direct_script_import(self) -> None:
        proc = subprocess.run(
            [
                sys.executable,
                "-c",
                (
                    "import reconcile_wikidata_career_stats as mod; "
                    "assert mod.WIKIDATA_SPARQL_ENDPOINT == 'https://query.wikidata.org/sparql'"
                ),
            ],
            cwd=os.path.join(PROJECT_ROOT, "scripts"),
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, msg=f"Direct import failed: {proc.stderr}")


if __name__ == "__main__":
    unittest.main()

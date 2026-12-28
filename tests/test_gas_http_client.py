#!/usr/bin/env python3
"""Unit tests for scripts/gas_http_client.py and migrated Python GAS callers."""

from __future__ import annotations

import io
import json
import os
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = REPO_ROOT / "scripts"
for _p in (str(REPO_ROOT), str(SCRIPTS_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from scripts import fetch_analytics, gas_http_client, outreach_prospector, verify_daily_puzzles  # noqa: E402


class FakeResponse:
    def __init__(self, body: str | dict, status: int = 200) -> None:
        self.status = status
        if isinstance(body, dict):
            self._raw = json.dumps(body).encode("utf-8")
        else:
            self._raw = body.encode("utf-8")

    def read(self) -> bytes:
        return self._raw

    def __enter__(self) -> FakeResponse:
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        return False


def _make_http_error(code: int, reason: str = "Error") -> urllib.error.HTTPError:
    return urllib.error.HTTPError(
        url="https://script.google.com/macros/s/test/exec",
        code=code,
        msg=reason,
        hdrs={},
        fp=io.BytesIO(b"error"),
    )


class TestGasHttpClient(unittest.TestCase):
    def test_rejects_http_200_html_page_and_retries(self) -> None:
        html_page = "<!DOCTYPE html><html><body>Google Accounts Sign In</body></html>"
        responses = [
            FakeResponse(html_page, status=200),
            FakeResponse(html_page, status=200),
            FakeResponse({"status": "success", "ok": True}, status=200),
        ]
        with (
            mock.patch("urllib.request.urlopen", side_effect=responses) as mock_open,
            mock.patch("time.sleep") as mock_sleep,
        ):
            res = gas_http_client.post_gas_json(
                "https://script.google.com/macros/s/test/exec",
                {"type": "ping", "adminToken": "secret-tok-1"},
                expected_statuses=("success",),
                max_retries=3,
                initial_backoff_seconds=1.0,
            )

        self.assertEqual(res["status"], "success")
        self.assertEqual(mock_open.call_count, 3)
        self.assertEqual([c.args[0] for c in mock_sleep.call_args_list], [1.0, 2.0])

    def test_fails_when_html_persists_across_retries(self) -> None:
        html_page = "<html><body>Temporary Google Error for secret-tok-2</body></html>"
        with (
            mock.patch(
                "urllib.request.urlopen",
                side_effect=lambda *_a, **_kw: FakeResponse(html_page, status=200),
            ) as mock_open,
            mock.patch("time.sleep") as mock_sleep,
        ):
            with self.assertRaises(gas_http_client.GasHttpError) as ctx:
                gas_http_client.post_gas_json(
                    "https://script.google.com/macros/s/test/exec",
                    {"type": "ping", "adminToken": "secret-tok-2"},
                    max_retries=2,
                    initial_backoff_seconds=1.0,
                )

        self.assertEqual(ctx.exception.code, "html_response")
        self.assertEqual(mock_open.call_count, 3)
        self.assertEqual([c.args[0] for c in mock_sleep.call_args_list], [1.0, 2.0])
        self.assertNotIn("secret-tok-2", str(ctx.exception))

    def test_retries_urlerror_http_502_503_json_decode_and_lock_timeout(self) -> None:
        sequence = [
            urllib.error.URLError("DNS lookup failed"),
            _make_http_error(502, "Bad Gateway"),
            _make_http_error(503, "Service Unavailable"),
            FakeResponse("not valid json {", status=200),
            FakeResponse(
                {
                    "status": "error",
                    "code": "lock_timeout",
                    "retryable": True,
                    "message": "Server busy, please retry",
                },
                status=200,
            ),
            FakeResponse({"status": "success", "approved": []}, status=200),
        ]
        with (
            mock.patch("urllib.request.urlopen", side_effect=sequence) as mock_open,
            mock.patch("time.sleep") as mock_sleep,
        ):
            res = gas_http_client.post_gas_json(
                "https://script.google.com/macros/s/test/exec",
                {"type": "get_approved_overrides", "adminToken": "tok"},
                max_retries=5,
                initial_backoff_seconds=0.5,
                max_backoff_seconds=4.0,
                max_total_backoff_seconds=20.0,
            )

        self.assertEqual(res["status"], "success")
        self.assertEqual(mock_open.call_count, 6)
        self.assertEqual([c.args[0] for c in mock_sleep.call_args_list], [0.5, 1.0, 2.0, 4.0, 4.0])

    def test_does_not_retry_permanent_unauthorized_or_http_400(self) -> None:
        permanent_cases = [
            FakeResponse({"status": "unauthorized", "message": "Invalid token"}, status=200),
            FakeResponse(
                {"status": "error", "code": "unauthorized", "message": "Unauthorized"},
                status=200,
            ),
            FakeResponse(
                {
                    "status": "error",
                    "code": "invalid_payload",
                    "retryable": False,
                    "message": "Bad",
                },
                status=200,
            ),
            _make_http_error(400, "Bad Request"),
        ]
        for case in permanent_cases:
            with self.subTest(case=case):
                side_effect = [case] if isinstance(case, Exception) else [case]
                with (
                    mock.patch("urllib.request.urlopen", side_effect=side_effect) as mock_open,
                    mock.patch("time.sleep") as mock_sleep,
                ):
                    with self.assertRaises(gas_http_client.GasHttpError):
                        gas_http_client.post_gas_json(
                            "https://script.google.com/macros/s/test/exec",
                            {"type": "test", "adminToken": "tok"},
                            max_retries=3,
                        )
                self.assertEqual(mock_open.call_count, 1)
                mock_sleep.assert_not_called()

    def test_get_gas_health_retries_429_5xx_network_and_html_and_succeeds(self) -> None:
        sequence = [
            _make_http_error(429, "Too Many Requests"),
            _make_http_error(503, "Service Unavailable"),
            urllib.error.URLError("connection reset"),
            FakeResponse("<!DOCTYPE html><html><body>Google Sign In</body></html>", status=200),
            FakeResponse("<h3>FootyArcade Analytics & VAR Webhook is active!</h3>", status=200),
        ]
        with (
            mock.patch("urllib.request.urlopen", side_effect=sequence) as mock_open,
            mock.patch("time.sleep") as mock_sleep,
        ):
            status, body = gas_http_client.get_gas_health(
                "https://script.google.com/macros/s/test/exec",
                expected_markers=("FootyArcade", "functionNames"),
                max_retries=4,
                initial_backoff_seconds=0.5,
                max_backoff_seconds=4.0,
                max_total_backoff_seconds=15.0,
            )

        self.assertEqual(status, 200)
        self.assertIn("FootyArcade", body)
        self.assertEqual(mock_open.call_count, 5)
        self.assertEqual([c.args[0] for c in mock_sleep.call_args_list], [0.5, 1.0, 2.0, 4.0])

    def test_get_gas_health_fails_fast_on_non_retryable_4xx_and_unauthorized_json(self) -> None:
        permanent_cases = [
            _make_http_error(400, "Bad Request"),
            _make_http_error(401, "Unauthorized"),
            _make_http_error(403, "Forbidden"),
            FakeResponse({"status": "unauthorized", "message": "Invalid token"}, status=200),
            FakeResponse(
                {"status": "error", "code": "unauthorized", "message": "Denied"},
                status=200,
            ),
        ]
        for case in permanent_cases:
            with self.subTest(case=case):
                with (
                    mock.patch("urllib.request.urlopen", side_effect=[case]) as mock_open,
                    mock.patch("time.sleep") as mock_sleep,
                ):
                    with self.assertRaises(gas_http_client.GasHttpError) as ctx:
                        gas_http_client.get_gas_health(
                            "https://script.google.com/macros/s/test/exec",
                            expected_markers=("FootyArcade",),
                            max_retries=3,
                        )
                self.assertFalse(ctx.exception.retryable)
                self.assertEqual(mock_open.call_count, 1)
                mock_sleep.assert_not_called()

    def test_get_gas_health_respects_bounded_total_backoff_and_redacts_secrets(self) -> None:
        html_with_secret = (
            "<html><body>Error for https://script.google.com/exec?token=super-secret-query "
            "and explicit-secret-val</body></html>"
        )
        with (
            mock.patch(
                "urllib.request.urlopen",
                side_effect=lambda *_a, **_kw: FakeResponse(html_with_secret, status=200),
            ) as mock_open,
            mock.patch("time.sleep") as mock_sleep,
        ):
            with self.assertRaises(gas_http_client.GasHttpError) as ctx:
                gas_http_client.get_gas_health(
                    "https://script.google.com/macros/s/test/exec?token=super-secret-query",
                    expected_markers=("FootyArcade",),
                    max_retries=5,
                    initial_backoff_seconds=2.0,
                    max_backoff_seconds=8.0,
                    max_total_backoff_seconds=5.0,
                    secrets=["explicit-secret-val"],
                )

        self.assertEqual(ctx.exception.code, "html_response")
        self.assertEqual([c.args[0] for c in mock_sleep.call_args_list], [2.0, 3.0])
        self.assertEqual(sum(c.args[0] for c in mock_sleep.call_args_list), 5.0)
        self.assertEqual(mock_open.call_count, 3)
        self.assertNotIn("super-secret-query", str(ctx.exception))
        self.assertNotIn("explicit-secret-val", str(ctx.exception))
        self.assertIn("[REDACTED]", str(ctx.exception))


class TestVerifyDailyPuzzlesGasIntegration(unittest.TestCase):
    def test_mark_applied_and_webhook_report_reject_http_200_html(self) -> None:
        html = "<!DOCTYPE html><html><body>Apps Script Error</body></html>"
        with (
            mock.patch.dict(os.environ, {"ADMIN_API_TOKEN": "admin-secret-123"}),
            mock.patch(
                "urllib.request.urlopen",
                side_effect=lambda *_a, **_kw: FakeResponse(html, status=200),
            ),
            mock.patch("time.sleep"),
        ):
            self.assertFalse(verify_daily_puzzles.mark_review_applied(2, "top_transfers", 1))
            self.assertFalse(
                verify_daily_puzzles.send_webhook_report(
                    "2026-12-26", 1, "PASS", "top_transfers", 0, 0, 1.0, "ok"
                )
            )

    def test_main_exits_nonzero_on_sync_overrides_only_failure(self) -> None:
        with (
            mock.patch.dict(os.environ, {"ADMIN_API_TOKEN": "admin-secret-123"}),
            mock.patch.object(
                sys,
                "argv",
                ["verify_daily_puzzles.py", "--sync-overrides-only", "--dry-run"],
            ),
            mock.patch(
                "urllib.request.urlopen",
                side_effect=urllib.error.URLError("GAS unreachable"),
            ),
            mock.patch("time.sleep"),
        ):
            with self.assertRaises(SystemExit) as ctx:
                verify_daily_puzzles.main()
        self.assertEqual(ctx.exception.code, 1)

    def test_main_exits_nonzero_on_sync_reviews_only_failure(self) -> None:
        with (
            mock.patch.dict(os.environ, {"ADMIN_API_TOKEN": "admin-secret-123"}),
            mock.patch.object(
                sys,
                "argv",
                ["verify_daily_puzzles.py", "--sync-reviews-only", "--dry-run"],
            ),
            mock.patch(
                "urllib.request.urlopen",
                side_effect=lambda *_a, **_kw: FakeResponse(
                    {
                        "status": "error",
                        "code": "lock_timeout",
                        "retryable": True,
                        "message": "Busy",
                    }
                ),
            ),
            mock.patch("time.sleep"),
        ):
            with self.assertRaises(SystemExit) as ctx:
                verify_daily_puzzles.main()
        self.assertEqual(ctx.exception.code, 1)

    def test_main_sync_overrides_only_honors_exit_zero_flag(self) -> None:
        with (
            mock.patch.dict(os.environ, {"ADMIN_API_TOKEN": "admin-secret-123"}),
            mock.patch.object(
                sys,
                "argv",
                ["verify_daily_puzzles.py", "--sync-overrides-only", "--dry-run", "--exit-zero"],
            ),
            mock.patch(
                "urllib.request.urlopen",
                side_effect=urllib.error.URLError("GAS unreachable"),
            ),
            mock.patch("time.sleep"),
        ):
            verify_daily_puzzles.main()

    def test_main_exits_nonzero_when_send_webhook_report_returns_false(self) -> None:
        with (
            mock.patch.object(
                sys,
                "argv",
                [
                    "verify_daily_puzzles.py",
                    "--game",
                    "top_transfers",
                    "--puzzle",
                    "1",
                    "--dry-run",
                    "--no-ai-guard",
                    "--report-sheet",
                ],
            ),
            mock.patch(
                "scripts.verify_daily_puzzles.verify_nationality_taxonomy",
                return_value=[],
            ),
            mock.patch(
                "scripts.verify_daily_puzzles.PuzzleVerifier.audit_supporting_datasets",
                return_value=0,
            ),
            mock.patch(
                "scripts.verify_daily_puzzles.PuzzleVerifier.run_deterministic_audit",
                return_value=("Q", "S", {"type": "standard"}),
            ),
            mock.patch(
                "scripts.verify_daily_puzzles.send_webhook_report",
                return_value=False,
            ),
        ):
            with self.assertRaises(SystemExit) as ctx:
                verify_daily_puzzles.main()
        self.assertEqual(ctx.exception.code, 1)


class TestOutreachAndAnalyticsGasMigration(unittest.TestCase):
    def test_push_to_google_sheet_retries_transport_and_html_errors(self) -> None:
        sequence = [
            urllib.error.URLError("Connection reset"),
            FakeResponse("<html><body>502 Bad Gateway</body></html>", status=200),
            FakeResponse({"status": "ok"}, status=200),
        ]
        with (
            mock.patch.dict(
                os.environ,
                {
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test/exec",
                    "OUTREACH_API_TOKEN": "outreach-secret",
                },
                clear=True,
            ),
            mock.patch("urllib.request.urlopen", side_effect=sequence) as mock_open,
            mock.patch("time.sleep") as mock_sleep,
        ):
            ok = outreach_prospector.push_to_google_sheet("example.com", is_spanish=False)

        self.assertTrue(ok)
        self.assertEqual(mock_open.call_count, 3)
        self.assertEqual(mock_sleep.call_count, 2)

    def test_fetch_existing_sheet_domains_retries_transport_and_html_errors(self) -> None:
        sequence = [
            _make_http_error(503, "Service Unavailable"),
            FakeResponse("<!DOCTYPE html><html><body>Oops</body></html>", status=200),
            FakeResponse(
                {"status": "ok", "domains": ["Example.com"], "emails": ["hi@example.com"]},
                status=200,
            ),
        ]
        with (
            mock.patch.dict(
                os.environ,
                {
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test/exec",
                    "OUTREACH_API_TOKEN": "outreach-secret",
                },
                clear=True,
            ),
            mock.patch("urllib.request.urlopen", side_effect=sequence) as mock_open,
            mock.patch("time.sleep") as mock_sleep,
        ):
            domains, emails = outreach_prospector.fetch_existing_sheet_domains()

        self.assertEqual(domains, {"example.com"})
        self.assertEqual(emails, {"hi@example.com"})
        self.assertEqual(mock_open.call_count, 3)
        self.assertEqual(mock_sleep.call_count, 2)

    def test_push_verified_prospects_batch_retries_transport_and_html_errors(self) -> None:
        sample = [
            {
                "domain": "footyquiz.example",
                "company": "Footy Quiz",
                "email": "partners@footyquiz.example",
                "mxVerified": True,
                "parked": False,
                "relevanceScore": 5,
                "isSpanish": False,
            }
        ]
        sequence = [
            urllib.error.URLError("Temporary timeout"),
            FakeResponse("<html><body>Google Docs Error</body></html>", status=200),
            FakeResponse({"status": "ok", "result": {"insertedReady": 1}}, status=200),
        ]
        with (
            mock.patch.dict(
                os.environ,
                {
                    "OUTREACH_WEBAPP_URL": "https://script.google.com/macros/s/test/exec",
                    "OUTREACH_API_TOKEN": "outreach-secret",
                },
                clear=True,
            ),
            mock.patch("urllib.request.urlopen", side_effect=sequence) as mock_open,
            mock.patch("time.sleep") as mock_sleep,
        ):
            res = outreach_prospector.push_verified_prospects_batch(sample)

        self.assertIsNotNone(res)
        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["result"]["insertedReady"], 1)
        self.assertEqual(mock_open.call_count, 3)
        self.assertEqual(mock_sleep.call_count, 2)

    def test_fetch_analytics_delegates_to_gas_http_client(self) -> None:
        fake_payload = {
            "status": "success",
            "generatedAt": "2026-12-26T00:00:00Z",
            "totals": {
                "cookieless_landings": 5,
                "consented_visits": 2,
                "game_starts": 1,
                "press_kit_downloads": 0,
                "active_partners": 1,
                "active_campaigns": 1,
                "last_referral_at": "2026-12-26T00:00:00Z",
            },
            "partners": [],
            "bySegment": [],
        }
        with mock.patch.object(
            fetch_analytics, "post_gas_json", return_value=fake_payload
        ) as mock_post:
            res = fetch_analytics.fetch_outreach_attribution(
                webhook_url="https://script.google.com/macros/s/test/exec",
                admin_token="secret-admin",
            )

        self.assertTrue(res["available"])
        self.assertEqual(res["totals"]["cookieless_landings"], 5)
        mock_post.assert_called_once()
        call_args = mock_post.call_args
        self.assertEqual(call_args.args[0], "https://script.google.com/macros/s/test/exec")
        self.assertEqual(
            call_args.args[1],
            {"type": "get_outreach_attribution", "adminToken": "secret-admin"},
        )


if __name__ == "__main__":
    unittest.main()

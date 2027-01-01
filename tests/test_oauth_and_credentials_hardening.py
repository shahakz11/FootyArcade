#!/usr/bin/env python3
"""
tests/test_oauth_and_credentials_hardening.py
=============================================
Hermetic unit tests verifying OAuth state validation, header-based Meta Graph API
authentication, 0o600 credential file permissions, secret CLI flag removal, and
cron-job.org saveResponses hardening across Python scripts.
"""

import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlparse

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

import scripts.auto_reply_comments as ar
import scripts.exchange_instagram_token as ig
import scripts.exchange_tiktok_token as tt
import scripts.fetch_analytics as fa
import scripts.instagram_uploader as iu
import scripts.setup_cronjob_org as cron


def _make_json_response(payload):
    resp = MagicMock()
    resp.status = 200
    resp.read.return_value = json.dumps(payload).encode("utf-8")
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


class TestTikTokOAuthAndPermissions(unittest.TestCase):
    def test_generate_auth_url_creates_unique_random_state(self):
        url1 = tt.generate_auth_url("TEST_MARKER_KEY", "https://playmaker.best/")
        url2 = tt.generate_auth_url("TEST_MARKER_KEY", "https://playmaker.best/")

        qs1 = parse_qs(urlparse(url1).query)
        qs2 = parse_qs(urlparse(url2).query)

        self.assertIn("state", qs1)
        self.assertIn("state", qs2)
        self.assertNotEqual(qs1["state"], qs2["state"])
        self.assertGreaterEqual(len(qs1["state"][0]), 32)
        self.assertNotEqual(qs1["state"][0], "playmaker_oauth_state")

    def test_verify_oauth_state_constant_time(self):
        self.assertTrue(tt.verify_oauth_state("abc123", "abc123"))
        self.assertFalse(tt.verify_oauth_state("abc123", "abc124"))
        self.assertFalse(tt.verify_oauth_state("abc123", ""))
        self.assertFalse(tt.verify_oauth_state("", "abc123"))
        self.assertFalse(tt.verify_oauth_state(None, "abc123"))

    def test_main_aborts_on_mismatched_state_interactive(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cfg_path = os.path.join(tmpdir, "tiktok_config.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({"client_key": "k", "client_secret": "s"}, f)

            with (
                patch.object(tt, "CONFIG_FILE", cfg_path),
                patch.object(sys, "argv", ["exchange_tiktok_token.py"]),
                patch("builtins.input", side_effect=["auth_code_123", "wrong_state_value"]),
                patch.object(tt, "exchange_code_for_tokens") as mock_exchange,
            ):
                with self.assertRaises(SystemExit) as ctx:
                    tt.main()
                self.assertEqual(ctx.exception.code, 1)
                mock_exchange.assert_not_called()

    def test_main_aborts_on_mismatched_state_cli_code(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cfg_path = os.path.join(tmpdir, "tiktok_config.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({"client_key": "k", "client_secret": "s"}, f)

            with (
                patch.object(tt, "CONFIG_FILE", cfg_path),
                patch.object(
                    sys,
                    "argv",
                    [
                        "exchange_tiktok_token.py",
                        "--code",
                        "auth_code_123",
                        "--state",
                        "returned_wrong",
                        "--expected-state",
                        "expected_right",
                    ],
                ),
                patch.object(tt, "exchange_code_for_tokens") as mock_exchange,
            ):
                with self.assertRaises(SystemExit) as ctx:
                    tt.main()
                self.assertEqual(ctx.exception.code, 1)
                mock_exchange.assert_not_called()

    def test_cli_rejects_client_secret_flag(self):
        proc = subprocess.run(
            [
                sys.executable,
                os.path.join(BASE_DIR, "scripts", "exchange_tiktok_token.py"),
                "--client-secret",
                "SECRET",
            ],
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("unrecognized arguments", proc.stderr)

    def test_save_config_sets_0600_under_umask_022(self):
        old_umask = os.umask(0o022)
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                tt_cfg = os.path.join(tmpdir, "tiktok_config.json")
                with (
                    patch.object(tt, "CONFIG_FILE", tt_cfg),
                    patch.object(tt, "PRIVATE_DIR", tmpdir),
                ):
                    tt.save_config({"access_token": "secret"})
                mode = stat.S_IMODE(os.stat(tt_cfg).st_mode)
                self.assertEqual(mode & 0o077, 0)
                self.assertEqual(mode, 0o600)
        finally:
            os.umask(old_umask)

    def test_exchange_code_for_tokens_nested_response_strips_code(self):
        captured = {}

        def fake_urlopen(req, timeout=None):
            captured["req"] = req
            captured["timeout"] = timeout
            return _make_json_response(
                {
                    "data": {
                        "access_token": "act.exchange_123",
                        "refresh_token": "rft.exchange_456",
                        "open_id": "open_exchange_789",
                        "expires_in": 3600,
                        "refresh_expires_in": 864000,
                    }
                }
            )

        with (
            patch("scripts.tiktok_uploader.time.time", return_value=1700000000),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            result = tt.exchange_code_for_tokens(
                "client_key_1",
                "client_secret_1",
                "  auth_code_xyz \n",
                "https://playmaker.best/",
            )

        self.assertEqual(
            result,
            {
                "client_key": "client_key_1",
                "client_secret": "client_secret_1",
                "redirect_uri": "https://playmaker.best/",
                "access_token": "act.exchange_123",
                "refresh_token": "rft.exchange_456",
                "open_id": "open_exchange_789",
                "expires_at": 1700003600,
                "refresh_expires_at": 1700864000,
            },
        )
        req = captured["req"]
        self.assertEqual(req.full_url, "https://open.tiktokapis.com/v2/oauth/token/")
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(captured["timeout"], 20)
        body_qs = parse_qs(req.data.decode("utf-8"))
        self.assertEqual(body_qs["code"], ["auth_code_xyz"])
        self.assertEqual(body_qs["grant_type"], ["authorization_code"])
        self.assertEqual(body_qs["redirect_uri"], ["https://playmaker.best/"])

    def test_exchange_code_for_tokens_flat_response_defaults_missing_fields(self):
        with (
            patch("scripts.tiktok_uploader.time.time", return_value=1700000000),
            patch(
                "urllib.request.urlopen",
                return_value=_make_json_response({"access_token": "act.flat_exchange"}),
            ),
        ):
            result = tt.exchange_code_for_tokens(
                "client_key_1",
                "client_secret_1",
                "code_123",
                "https://playmaker.best/",
            )

        self.assertEqual(result["access_token"], "act.flat_exchange")
        self.assertEqual(result["refresh_token"], "")
        self.assertEqual(result["open_id"], "")
        self.assertEqual(result["expires_at"], 1700086400)
        self.assertEqual(result["refresh_expires_at"], 1731536000)

    def test_exchange_code_for_tokens_error_messages(self):
        import io
        import urllib.error

        http_err = urllib.error.HTTPError(
            url="https://open.tiktokapis.com/v2/oauth/token/",
            code=400,
            msg="Bad Request",
            hdrs={},
            fp=io.BytesIO(b'{"error":"invalid_code"}'),
        )
        with patch("urllib.request.urlopen", side_effect=http_err):
            with self.assertRaises(RuntimeError) as ctx:
                tt.exchange_code_for_tokens("k", "s", "bad", "https://playmaker.best/")
        self.assertEqual(
            str(ctx.exception),
            'TikTok token exchange HTTP error (400): {"error":"invalid_code"}',
        )

        with patch("urllib.request.urlopen", side_effect=urllib.error.URLError("connection reset")):
            with self.assertRaises(RuntimeError) as ctx:
                tt.exchange_code_for_tokens("k", "s", "code", "https://playmaker.best/")
        self.assertIn("TikTok token exchange request failed:", str(ctx.exception))
        self.assertIn("connection reset", str(ctx.exception))

        with patch(
            "urllib.request.urlopen",
            return_value=_make_json_response({"error_description": "invalid authorization code"}),
        ):
            with self.assertRaises(RuntimeError) as ctx:
                tt.exchange_code_for_tokens("k", "s", "code", "https://playmaker.best/")
        self.assertEqual(
            str(ctx.exception),
            "Failed to receive access token: invalid authorization code",
        )


class TestInstagramTokenExchangeHardening(unittest.TestCase):
    def test_exchange_and_save_token_uses_post_and_bearer_header_and_0600(self):
        old_umask = os.umask(0o022)
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                ig_cfg = os.path.join(tmpdir, "instagram_config.json")
                with open(ig_cfg, "w", encoding="utf-8") as f:
                    json.dump(
                        {
                            "app_id": "TEST_APP_ID",
                            "app_secret": "TEST_APP_SECRET",
                            "page_id": "123456789",
                            "ig_user_id": "987654321",
                        },
                        f,
                    )
                os.chmod(ig_cfg, 0o644)

                captured_requests = []

                def fake_urlopen(req, timeout=15):
                    captured_requests.append(req)
                    if "/oauth/access_token" in req.full_url:
                        return _make_json_response(
                            {"access_token": "LONG_LIVED_USER_TOKEN", "expires_in": 5184000}
                        )
                    return _make_json_response(
                        {
                            "access_token": "PERMANENT_PAGE_TOKEN",
                            "name": "Playmaker",
                            "instagram_business_account": {
                                "id": "987654321",
                                "username": "playmaker.best1",
                            },
                        }
                    )

                with (
                    patch.object(ig, "CONFIG_FILE", ig_cfg),
                    patch.object(ig, "PRIVATE_DIR", tmpdir),
                    patch("urllib.request.urlopen", side_effect=fake_urlopen),
                    patch("scripts.sync_secrets_to_github.sync_secrets", return_value=None),
                ):
                    ok = ig.exchange_and_save_token("TEST_MARKER_TOKEN&injected=1")

                self.assertTrue(ok)
                self.assertEqual(len(captured_requests), 2)

                # Step 1: POST /oauth/access_token with URL-encoded body
                req1 = captured_requests[0]
                self.assertEqual(req1.get_method(), "POST")
                self.assertEqual(urlparse(req1.full_url).query, "")
                body_qs = parse_qs(req1.data.decode("utf-8"))
                self.assertEqual(body_qs["fb_exchange_token"], ["TEST_MARKER_TOKEN&injected=1"])
                self.assertEqual(body_qs["client_secret"], ["TEST_APP_SECRET"])
                self.assertNotIn("injected", body_qs)

                # Step 2: GET /{page_id} with Authorization: Bearer header and no secret in query
                req2 = captured_requests[1]
                self.assertEqual(req2.get_method(), "GET")
                req2_qs = parse_qs(urlparse(req2.full_url).query)
                self.assertNotIn("access_token", req2_qs)
                self.assertNotIn("client_secret", req2_qs)
                self.assertNotIn("injected", req2_qs)
                self.assertEqual(req2.get_header("Authorization"), "Bearer LONG_LIVED_USER_TOKEN")

                # Permissions locked to 0o600 even when pre-existing file was 0o644
                mode = stat.S_IMODE(os.stat(ig_cfg).st_mode)
                self.assertEqual(mode, 0o600)
        finally:
            os.umask(old_umask)

    def test_cli_rejects_positional_token(self):
        proc = subprocess.run(
            [
                sys.executable,
                os.path.join(BASE_DIR, "scripts", "exchange_instagram_token.py"),
                "SECRET_TOKEN_ARG",
            ],
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 2)


class TestMetaGraphApiBearerHeaders(unittest.TestCase):
    def test_auto_reply_instagram_uses_bearer_header_only(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "instagram_config.json")
            ig_ledger = os.path.join(tmpdir, "ig_ledger.json")
            with open(ig_cfg, "w", encoding="utf-8") as f:
                json.dump({"access_token": "TEST_IG_TOKEN", "ig_user_id": "111222"}, f)

            captured_requests = []

            def fake_urlopen(req, timeout=10):
                captured_requests.append(req)
                if "/media?" in req.full_url:
                    return _make_json_response(
                        {
                            "data": [
                                {
                                    "id": "media_1",
                                    "caption": "Name ONE France player to play for Chelsea",
                                    "comments_count": 1,
                                }
                            ]
                        }
                    )
                return _make_json_response(
                    {
                        "data": [
                            {
                                "id": "comment_1",
                                "text": "Malo Gusto",
                                "username": "fan1",
                                "replies": {"data": []},
                            }
                        ]
                    }
                )

            with (
                patch.object(ar, "IG_CONFIG_FILE", ig_cfg),
                patch.object(ar, "IG_LEDGER_FILE", ig_ledger),
                patch.object(ar, "get_all_active_daily_answer_pools", return_value=[]),
                patch("urllib.request.urlopen", side_effect=fake_urlopen),
            ):
                ar.run_instagram_auto_replies(dry_run=True, limit=1)

            self.assertGreaterEqual(len(captured_requests), 2)
            for req in captured_requests:
                self.assertNotIn("access_token", req.full_url)
                self.assertEqual(req.get_header("Authorization"), "Bearer TEST_IG_TOKEN")

    def test_instagram_uploader_uses_bearer_header_only(self):
        captured_requests = []

        def fake_urlopen(req, timeout=15):
            captured_requests.append(req)
            if "/ig_audio" in req.full_url:
                return _make_json_response({"audio": [{"title": "Track", "audio_id": "1"}]})
            if "/media?" in req.full_url:
                return _make_json_response({"data": []})
            if "status_code" in req.full_url:
                return _make_json_response({"status_code": "FINISHED"})
            if "permalink" in req.full_url:
                return _make_json_response({"permalink": "https://www.instagram.com/p/abc/"})
            return _make_json_response(
                {
                    "id": "page_1",
                    "name": "Playmaker",
                    "instagram_business_account": {"id": "ig_1", "username": "playmaker.best1"},
                }
            )

        mock_cfg = {
            "access_token": "TEST_UPLOADER_TOKEN",
            "page_id": "page_1",
            "ig_user_id": "ig_1",
        }
        with (
            patch.object(iu, "load_config", return_value=mock_cfg),
            patch.object(iu, "_load_ledger", return_value={}),
            patch("time.sleep", return_value=None),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            iu.check_connection(silent=True)
            iu.is_already_posted("top_transfers", "2026-10-01")
            iu.fetch_trending_audio()
            iu.wait_for_container("cont_1", "TEST_UPLOADER_TOKEN", max_attempts=1, delay=0)
            iu.fetch_permalink("media_1", "TEST_UPLOADER_TOKEN")
            iu.upload_carousel_item_container(
                "https://example.com/img.png", "TEST_UPLOADER_TOKEN", "ig_1"
            )

        self.assertEqual(len(captured_requests), 6)
        for req in captured_requests:
            self.assertNotIn("access_token", req.full_url)
            if req.data:
                self.assertNotIn(b"access_token", req.data)
            self.assertEqual(req.get_header("Authorization"), "Bearer TEST_UPLOADER_TOKEN")

    def test_fetch_analytics_uses_bearer_header_only(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "instagram_config.json")
            with open(ig_cfg, "w", encoding="utf-8") as f:
                json.dump({"access_token": "TEST_ANALYTICS_TOKEN", "ig_user_id": "ig_99"}, f)

            captured_requests = []

            def fake_urlopen(req, timeout=15):
                captured_requests.append(req)
                if "/insights?" in req.full_url:
                    return _make_json_response(
                        {"data": [{"name": "reach", "values": [{"value": 42}]}]}
                    )
                if "/media?" in req.full_url:
                    return _make_json_response(
                        {
                            "data": [
                                {
                                    "id": "m_1",
                                    "caption": "Test",
                                    "media_product_type": "REELS",
                                    "like_count": 5,
                                    "comments_count": 1,
                                    "timestamp": "2026-10-01T10:00:00+0000",
                                }
                            ]
                        }
                    )
                return _make_json_response(
                    {
                        "username": "playmaker.best1",
                        "name": "Playmaker",
                        "followers_count": 100,
                        "follows_count": 10,
                        "media_count": 5,
                    }
                )

            with (
                patch.object(fa, "IG_CONFIG_FILE", ig_cfg),
                patch("urllib.request.urlopen", side_effect=fake_urlopen),
            ):
                fa.analyze_instagram()

            self.assertGreaterEqual(len(captured_requests), 3)
            for req in captured_requests:
                self.assertNotIn("access_token", req.full_url)
                self.assertEqual(req.get_header("Authorization"), "Bearer TEST_ANALYTICS_TOKEN")


class TestCronjobOrgHardening(unittest.TestCase):
    def test_deploy_via_cronjob_api_sets_save_responses_false(self):
        put_payloads = []

        def fake_urlopen(req, timeout=None):
            self.assertIsNotNone(timeout)
            self.assertGreater(timeout, 0)
            if req.get_method() == "GET":
                return _make_json_response({"jobs": []})
            if req.get_method() == "PUT":
                put_payloads.append(json.loads(req.data.decode("utf-8")))
                return _make_json_response({"jobId": 123})
            return _make_json_response({})

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
            patch("time.sleep", return_value=None),
        ):
            cron.deploy_via_cronjob_api("TEST_MARKER_CRON_KEY", "TEST_MARKER_GH_TOKEN")

        self.assertEqual(len(put_payloads), len(cron.JOB_SPECS))
        for payload in put_payloads:
            self.assertIs(payload["job"]["saveResponses"], False)

    def test_cli_rejects_api_key_and_github_token_flags(self):
        script_path = os.path.join(BASE_DIR, "scripts", "setup_cronjob_org.py")
        for flag in ("--api-key", "--github-token"):
            proc = subprocess.run(
                [sys.executable, script_path, flag, "SECRET_VALUE"],
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("unrecognized arguments", proc.stderr)


if __name__ == "__main__":
    unittest.main()

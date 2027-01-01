#!/usr/bin/env python3
"""
tests/test_tiktok_uploader.py
==============================
Hermetic unit tests for the Playmaker TikTok uploader module (scripts/tiktok_uploader.py).
Tests:
- Configuration loading and saving
- OAuth 2.0 access token refresh (auto-refresh and forced)
- Connection verification and user info fetching
- Chunk calculation and resumable Content-Range PUT uploads
- Status polling with SUCCESS, FAILED, and transient states
- High-level upload_tiktok_now integration
- Deduplication checks & ledger persistence (is_already_posted / mark_as_posted)
- CLI argument handling and dry-run execution
"""

import os
import sys
import json
import time
import tempfile
import unittest
from unittest.mock import patch, MagicMock, mock_open

# Ensure project root is in sys.path
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from scripts.tiktok_uploader import (
    DEFAULT_TIKTOK_INBOX_DRAFT_CAP_24H,
    TIKTOK_AUDIT_REQUIRED_EXIT_CODE,
    TIKTOK_DRAFT_CAP_ERROR_CODE,
    TIKTOK_INBOX_DRAFT_CAP_ENV_VAR,
    TIKTOK_INBOX_FULL_ERROR_CODE,
    TIKTOK_OAUTH_TOKEN_URL,
    TIKTOK_UNAUDITED_ERROR_CODE,
    TikTokAuditRequiredError,
    TikTokDraftCapExceededError,
    TikTokInboxFullError,
    count_recent_inbox_drafts,
    format_tiktok_reach_summary_markdown,
    get_inbox_draft_cap,
    get_tiktok_reach_summary,
    load_config,
    post_tiktok_oauth_token,
    refresh_access_token,
    get_valid_access_token,
    check_connection,
    init_video_publish,
    upload_video_chunks,
    poll_publish_status,
    upload_tiktok_now,
    is_already_posted,
    mark_as_posted,
    build_tiktok_caption,
    write_tiktok_reach_summary,
    main as tiktok_cli_main,
)


class TestTikTokUploader(unittest.TestCase):
    def setUp(self):
        self.mock_config = {
            "client_key": "test_client_key",
            "client_secret": "test_client_secret",
            "access_token": "act.initial_valid_token",
            "refresh_token": "rft.initial_refresh_token",
            "open_id": "test_open_id_12345",
            "expires_at": int(time.time()) + 3600,
            "refresh_expires_at": int(time.time()) + 86400 * 30,
        }

    # ── Config Management & Token Refresh ────────────────────────────────────

    @patch("os.path.exists", return_value=True)
    @patch("builtins.open", new_callable=mock_open)
    def test_load_config_success(self, mock_file, mock_exists):
        mock_file.return_value.read.return_value = json.dumps(self.mock_config)
        cfg = load_config()
        self.assertEqual(cfg["client_key"], "test_client_key")
        self.assertEqual(cfg["access_token"], "act.initial_valid_token")

    @patch("os.path.exists", return_value=False)
    def test_load_config_not_found(self, mock_exists):
        with self.assertRaises(FileNotFoundError):
            load_config()

    @patch("scripts.tiktok_uploader.save_config")
    @patch("urllib.request.urlopen")
    def test_refresh_access_token_success(self, mock_urlopen, mock_save_config):
        mock_resp_data = {
            "data": {
                "access_token": "act.new_refreshed_token_999",
                "refresh_token": "rft.new_refresh_token_999",
                "open_id": "test_open_id_12345",
                "expires_in": 7200,
                "refresh_expires_in": 2592000,
            }
        }
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_resp_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        updated_config = refresh_access_token(self.mock_config.copy())
        self.assertEqual(updated_config["access_token"], "act.new_refreshed_token_999")
        self.assertEqual(updated_config["refresh_token"], "rft.new_refresh_token_999")
        self.assertTrue(updated_config["expires_at"] > int(time.time()))
        mock_save_config.assert_called_once()

    @patch("scripts.tiktok_uploader.time.time", return_value=1700000000)
    @patch("urllib.request.urlopen")
    def test_post_tiktok_oauth_token_nested_data_response(self, mock_urlopen, _mock_time):
        from urllib.parse import parse_qs

        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(
            {
                "data": {
                    "access_token": "act.nested_123",
                    "refresh_token": "rft.nested_456",
                    "open_id": "open_nested_789",
                    "expires_in": 7200,
                    "refresh_expires_in": 2592000,
                }
            }
        ).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        result = post_tiktok_oauth_token(
            {
                "client_key": "ck_1",
                "client_secret": "cs_1",
                "grant_type": "refresh_token",
                "refresh_token": "rft.old",
            }
        )

        self.assertEqual(
            result,
            {
                "access_token": "act.nested_123",
                "refresh_token": "rft.nested_456",
                "open_id": "open_nested_789",
                "expires_in": 7200,
                "expires_at": 1700007200,
                "refresh_expires_at": 1702592000,
            },
        )
        req, kwargs = mock_urlopen.call_args[0][0], mock_urlopen.call_args[1]
        self.assertEqual(req.full_url, TIKTOK_OAUTH_TOKEN_URL)
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.get_header("Content-type"), "application/x-www-form-urlencoded")
        self.assertEqual(kwargs.get("timeout"), 20)
        body = parse_qs(req.data.decode("utf-8"))
        self.assertEqual(body["grant_type"], ["refresh_token"])
        self.assertEqual(body["client_key"], ["ck_1"])

    @patch("scripts.tiktok_uploader.time.time", return_value=1700000000)
    @patch("urllib.request.urlopen")
    def test_post_tiktok_oauth_token_flat_response_and_default_expiries(
        self, mock_urlopen, _mock_time
    ):
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps({"access_token": "act.flat_only"}).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        result = post_tiktok_oauth_token({"grant_type": "refresh_token"})
        self.assertEqual(result["access_token"], "act.flat_only")
        self.assertEqual(result["refresh_token"], "")
        self.assertEqual(result["open_id"], "")
        self.assertEqual(result["expires_in"], 86400)
        self.assertEqual(result["expires_at"], 1700086400)
        self.assertEqual(result["refresh_expires_at"], 1731536000)

    @patch("urllib.request.urlopen")
    def test_post_tiktok_oauth_token_http_error(self, mock_urlopen):
        import io
        import urllib.error

        mock_urlopen.side_effect = urllib.error.HTTPError(
            url=TIKTOK_OAUTH_TOKEN_URL,
            code=401,
            msg="Unauthorized",
            hdrs={},
            fp=io.BytesIO(b'{"error":"invalid_grant"}'),
        )

        with self.assertRaises(RuntimeError) as ctx:
            post_tiktok_oauth_token(
                {"grant_type": "refresh_token"},
                http_error_prefix="TikTok token refresh HTTP error",
            )
        self.assertEqual(
            str(ctx.exception),
            'TikTok token refresh HTTP error (401): {"error":"invalid_grant"}',
        )

    @patch("urllib.request.urlopen")
    def test_post_tiktok_oauth_token_network_failure(self, mock_urlopen):
        import urllib.error

        mock_urlopen.side_effect = urllib.error.URLError("DNS lookup failed")

        with self.assertRaises(RuntimeError) as ctx:
            post_tiktok_oauth_token(
                {"grant_type": "refresh_token"},
                request_error_prefix="TikTok token refresh failed",
            )
        self.assertIn("TikTok token refresh failed:", str(ctx.exception))
        self.assertIn("DNS lookup failed", str(ctx.exception))

    @patch("urllib.request.urlopen")
    def test_post_tiktok_oauth_token_missing_access_token_fallbacks(self, mock_urlopen):
        cases = [
            ({"error_description": "expired refresh token"}, "expired refresh token"),
            ({"message": "bad request payload"}, "bad request payload"),
            ({"error": "unknown_failure"}, '{"error": "unknown_failure"}'),
        ]
        for payload, expected_detail in cases:
            with self.subTest(payload=payload):
                mock_resp = MagicMock()
                mock_resp.read.return_value = json.dumps(payload).encode("utf-8")
                mock_urlopen.return_value.__enter__.return_value = mock_resp

                with self.assertRaises(RuntimeError) as ctx:
                    post_tiktok_oauth_token(
                        {"grant_type": "refresh_token"},
                        missing_token_prefix="TikTok token refresh returned no access_token",
                    )
                self.assertEqual(
                    str(ctx.exception),
                    f"TikTok token refresh returned no access_token: {expected_detail}",
                )

    @patch("scripts.tiktok_uploader.save_config")
    @patch("urllib.request.urlopen")
    def test_refresh_access_token_preserves_existing_refresh_token_and_open_id_when_omitted(
        self, mock_urlopen, mock_save_config
    ):
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(
            {"access_token": "act.refreshed_without_rotation"}
        ).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        updated_config = refresh_access_token(self.mock_config.copy())
        self.assertEqual(updated_config["access_token"], "act.refreshed_without_rotation")
        self.assertEqual(updated_config["refresh_token"], self.mock_config["refresh_token"])
        self.assertEqual(updated_config["open_id"], self.mock_config["open_id"])
        mock_save_config.assert_called_once()

    @patch("scripts.tiktok_uploader.refresh_access_token")
    @patch("scripts.tiktok_uploader.load_config")
    def test_get_valid_access_token_auto_refresh_when_expired(self, mock_load, mock_refresh):
        expired_config = self.mock_config.copy()
        expired_config["expires_at"] = int(time.time()) - 100  # already expired
        mock_load.return_value = expired_config

        refreshed_config = expired_config.copy()
        refreshed_config["access_token"] = "act.auto_refreshed"
        refreshed_config["expires_at"] = int(time.time()) + 3600
        mock_refresh.return_value = refreshed_config

        token = get_valid_access_token()
        self.assertEqual(token, "act.auto_refreshed")
        mock_refresh.assert_called_once()

    # ── Connection Verification ──────────────────────────────────────────────

    @patch("scripts.tiktok_uploader.load_config", return_value={"access_token": "act.valid_token"})
    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_check_connection_success(self, mock_urlopen, mock_token, mock_config):
        mock_api_data = {
            "data": {
                "user": {
                    "username": "playmaker_fc",
                    "display_name": "Playmaker FC",
                    "avatar_url": "https://p16.tiktokcdn.com/avatar.jpg",
                    "open_id": "user_id_456",
                }
            },
            "error": {"code": "ok", "message": ""},
        }
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        info = check_connection(silent=True)
        self.assertEqual(info["username"], "playmaker_fc")
        self.assertEqual(info["display_name"], "Playmaker FC")
        self.assertEqual(info["open_id"], "user_id_456")
        self.assertFalse(info["direct_post_available"])

    @patch("scripts.tiktok_uploader.load_config", return_value={"access_token": "act.valid_token"})
    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_check_connection_require_direct_post_succeeds_with_public_option(
        self, mock_urlopen, _mock_token, _mock_config
    ):
        mock_api_data = {
            "data": {
                "creator_username": "playmaker_fc",
                "creator_nickname": "Playmaker FC",
                "privacy_level_options": ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
                "max_video_post_duration_sec": 600,
            },
            "error": {"code": "ok", "message": ""},
        }
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        info = check_connection(silent=True, require_direct_post=True)
        self.assertEqual(info["username"], "playmaker_fc")
        self.assertTrue(info["direct_post_available"])
        self.assertIn("PUBLIC_TO_EVERYONE", info["privacy_levels"])

    @patch("scripts.tiktok_uploader.load_config", return_value={"access_token": "act.valid_token"})
    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_check_connection_require_direct_post_raises_when_public_missing(
        self, mock_urlopen, _mock_token, _mock_config
    ):
        mock_api_data = {
            "data": {
                "creator_username": "playmaker_fc",
                "creator_nickname": "Playmaker FC",
                "privacy_level_options": ["SELF_ONLY"],
            },
            "error": {"code": "ok", "message": ""},
        }
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_api_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        with self.assertRaises(TikTokAuditRequiredError) as ctx:
            check_connection(silent=True, require_direct_post=True)
        self.assertIn("PUBLIC_TO_EVERYONE", str(ctx.exception))

    @patch("scripts.tiktok_uploader.check_connection")
    def test_cli_verify_require_direct_post_exits_with_audit_code(self, mock_check):
        import io
        from contextlib import redirect_stdout

        mock_check.side_effect = TikTokAuditRequiredError(
            "TikTok Direct Post audit required: PUBLIC_TO_EVERYONE is missing"
        )
        buf = io.StringIO()
        with (
            patch("sys.argv", ["tiktok_uploader.py", "--verify", "--require-direct-post"]),
            redirect_stdout(buf),
        ):
            with self.assertRaises(SystemExit) as ctx:
                tiktok_cli_main()
        self.assertEqual(ctx.exception.code, TIKTOK_AUDIT_REQUIRED_EXIT_CODE)
        self.assertIn("PUBLIC_TO_EVERYONE", buf.getvalue())
        mock_check.assert_called_once_with(silent=False, require_direct_post=True)

    # ── Resumable Video Publish Init & Chunk Uploads ─────────────────────────

    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_init_video_publish_success(self, mock_urlopen, mock_token):
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"0" * (12 * 1024 * 1024))  # 12 MB temp file
            temp_path = f.name

        try:
            mock_init_resp = {
                "data": {
                    "publish_id": "v_pub_file_789456",
                    "upload_url": "https://open-upload.tiktokapis.com/video/?upload_id=123",
                },
                "error": {"code": "ok", "message": ""},
            }
            mock_resp = MagicMock()
            mock_resp.read.return_value = json.dumps(mock_init_resp).encode("utf-8")
            mock_urlopen.return_value.__enter__.return_value = mock_resp

            pub_id, up_url, total_chunks, chunk_sz, tot_size = init_video_publish(
                video_path=temp_path, caption="Test caption #football", chunk_size=10 * 1024 * 1024
            )

            self.assertEqual(pub_id, "v_pub_file_789456")
            self.assertTrue(up_url.startswith("https://open-upload.tiktokapis.com/"))
            # For files <= 64MB, single-chunk upload is used per TikTok guidelines
            self.assertEqual(total_chunks, 1)
            self.assertEqual(tot_size, 12 * 1024 * 1024)
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_init_video_publish_auto_falls_back_to_inbox_by_default(
        self, mock_urlopen, _mock_token
    ):
        import io
        import urllib.error

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"0" * 4096)
            temp_path = f.name

        unaudited_body = json.dumps(
            {
                "error": {
                    "code": "unaudited_client_can_only_post_to_private_accounts",
                    "message": "unaudited_client",
                    "log_id": "log_direct_audit_1",
                }
            }
        ).encode("utf-8")
        inbox_ok_body = json.dumps(
            {
                "data": {
                    "publish_id": "v_inbox_file~v2.123456",
                    "upload_url": "https://open-upload.tiktokapis.com/inbox/?upload_id=999",
                },
                "error": {"code": "ok", "message": ""},
            }
        ).encode("utf-8")

        mock_inbox_resp = MagicMock()
        mock_inbox_resp.read.return_value = inbox_ok_body
        mock_inbox_ctx = MagicMock()
        mock_inbox_ctx.__enter__.return_value = mock_inbox_resp

        mock_urlopen.side_effect = [
            urllib.error.HTTPError(
                url="https://open.tiktokapis.com/v2/post/publish/video/init/",
                code=403,
                msg="Forbidden",
                hdrs={},
                fp=io.BytesIO(unaudited_body),
            ),
            mock_inbox_ctx,
        ]

        try:
            pub_id, up_url, total_chunks, _chunk_sz, tot_size = init_video_publish(
                video_path=temp_path, caption="Test #football"
            )
            self.assertEqual(pub_id, "v_inbox_file~v2.123456")
            self.assertEqual(up_url, "https://open-upload.tiktokapis.com/inbox/?upload_id=999")
            self.assertEqual(total_chunks, 1)
            self.assertEqual(tot_size, 4096)
            self.assertEqual(mock_urlopen.call_count, 2)
            self.assertEqual(
                mock_urlopen.call_args_list[0][0][0].full_url,
                "https://open.tiktokapis.com/v2/post/publish/video/init/",
            )
            self.assertEqual(
                mock_urlopen.call_args_list[1][0][0].full_url,
                "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/",
            )
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_init_video_publish_raises_audit_required_when_inbox_fallback_disabled(
        self, mock_urlopen, _mock_token
    ):
        import io
        import urllib.error

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"0" * 4096)
            temp_path = f.name

        unaudited_body = json.dumps(
            {
                "error": {
                    "code": "unaudited_client_can_only_post_to_private_accounts",
                    "message": "unaudited_client",
                    "log_id": "log_direct_audit_1",
                }
            }
        ).encode("utf-8")

        mock_urlopen.side_effect = [
            urllib.error.HTTPError(
                url="https://open.tiktokapis.com/v2/post/publish/video/init/",
                code=403,
                msg="Forbidden",
                hdrs={},
                fp=io.BytesIO(unaudited_body),
            )
        ]

        try:
            with self.assertRaises(TikTokAuditRequiredError) as ctx:
                init_video_publish(
                    video_path=temp_path,
                    caption="Test #football",
                    allow_inbox_draft=False,
                )
            err = ctx.exception
            self.assertIn(TIKTOK_UNAUDITED_ERROR_CODE, err.error_code)
            self.assertEqual(err.http_status, 403)
            self.assertEqual(err.log_id, "log_direct_audit_1")
            # Must NOT fall back to /v2/post/publish/inbox/video/init/
            self.assertEqual(mock_urlopen.call_count, 1)
            called_req = mock_urlopen.call_args_list[0][0][0]
            self.assertEqual(
                called_req.full_url, "https://open.tiktokapis.com/v2/post/publish/video/init/"
            )
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_init_video_publish_raises_inbox_full_error_on_pending_share_limit(
        self, mock_urlopen, _mock_token
    ):
        import io
        import urllib.error

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"0" * 4096)
            temp_path = f.name

        unaudited_body = json.dumps(
            {
                "error": {
                    "code": "unaudited_client_can_only_post_to_private_accounts",
                    "message": "unaudited_client",
                    "log_id": "log_direct_1",
                }
            }
        ).encode("utf-8")
        inbox_full_body = json.dumps(
            {
                "error": {
                    "code": "spam_risk_too_many_pending_share",
                    "message": "spam_risk_too_many_pending_share",
                    "log_id": "log_inbox_42",
                }
            }
        ).encode("utf-8")

        mock_urlopen.side_effect = [
            urllib.error.HTTPError(
                url="https://open.tiktokapis.com/v2/post/publish/video/init/",
                code=403,
                msg="Forbidden",
                hdrs={},
                fp=io.BytesIO(unaudited_body),
            ),
            urllib.error.HTTPError(
                url="https://open.tiktokapis.com/v2/post/publish/inbox/video/init/",
                code=400,
                msg="Bad Request",
                hdrs={},
                fp=io.BytesIO(inbox_full_body),
            ),
        ]

        try:
            with self.assertRaises(TikTokInboxFullError) as ctx:
                init_video_publish(
                    video_path=temp_path,
                    caption="Test #football",
                )
            err = ctx.exception
            self.assertEqual(err.error_code, TIKTOK_INBOX_FULL_ERROR_CODE)
            self.assertEqual(err.http_status, 400)
            self.assertEqual(err.log_id, "log_inbox_42")
            self.assertIn("spam_risk_too_many_pending_share", str(err))
            self.assertIn("Creator Inbox", str(err))
            self.assertEqual(mock_urlopen.call_count, 2)
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_init_video_publish_raises_inbox_full_error_on_200_json_error_code(
        self, mock_urlopen, _mock_token
    ):
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"0" * 4096)
            temp_path = f.name

        try:
            mock_resp = MagicMock()
            mock_resp.read.return_value = json.dumps(
                {
                    "error": {
                        "code": "spam_risk_too_many_pending_share",
                        "message": "spam_risk_too_many_pending_share",
                        "log_id": "log_json_99",
                    }
                }
            ).encode("utf-8")
            mock_urlopen.return_value.__enter__.return_value = mock_resp

            with self.assertRaises(TikTokInboxFullError) as ctx:
                init_video_publish(video_path=temp_path, caption="Test #football")
            self.assertEqual(ctx.exception.log_id, "log_json_99")
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_init_video_publish_genuine_inbox_error_remains_runtime_error(
        self, mock_urlopen, _mock_token
    ):
        import io
        import urllib.error

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"0" * 4096)
            temp_path = f.name

        unaudited_body = json.dumps(
            {"error": {"code": "unaudited_client", "message": "unaudited_client"}}
        ).encode("utf-8")
        server_err_body = json.dumps(
            {"error": {"code": "internal_error", "message": "upstream 500"}}
        ).encode("utf-8")

        mock_urlopen.side_effect = [
            urllib.error.HTTPError(
                url="https://open.tiktokapis.com/v2/post/publish/video/init/",
                code=403,
                msg="Forbidden",
                hdrs={},
                fp=io.BytesIO(unaudited_body),
            ),
            urllib.error.HTTPError(
                url="https://open.tiktokapis.com/v2/post/publish/inbox/video/init/",
                code=500,
                msg="Internal Server Error",
                hdrs={},
                fp=io.BytesIO(server_err_body),
            ),
        ]

        try:
            with self.assertRaises(RuntimeError) as ctx:
                init_video_publish(
                    video_path=temp_path,
                    caption="Test #football",
                    allow_inbox_draft=True,
                )
            self.assertNotIsInstance(ctx.exception, TikTokInboxFullError)
            self.assertNotIsInstance(ctx.exception, TikTokAuditRequiredError)
            self.assertIn("HTTP 500", str(ctx.exception))
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    @patch("urllib.request.urlopen")
    def test_upload_video_chunks_streaming(self, mock_urlopen):
        # Create a mock video file of 25 KB
        total_size = 25 * 1024
        chunk_size = 10 * 1024

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"A" * total_size)
            temp_path = f.name

        try:
            mock_resp = MagicMock()
            mock_resp.status = 200
            mock_urlopen.return_value.__enter__.return_value = mock_resp

            upload_video_chunks(
                temp_path, "https://upload.tiktok.com/stream", chunk_size, total_size
            )
            # 25KB in 10KB chunks = 3 chunks (10KB, 10KB, 5KB)
            self.assertEqual(mock_urlopen.call_count, 3)

            # Verify the Content-Range headers of each call
            call_args_list = mock_urlopen.call_args_list
            req_0 = call_args_list[0][0][0]
            req_1 = call_args_list[1][0][0]
            req_2 = call_args_list[2][0][0]

            self.assertEqual(req_0.headers["Content-range"], f"bytes 0-10239/{total_size}")
            self.assertEqual(req_1.headers["Content-range"], f"bytes 10240-20479/{total_size}")
            self.assertEqual(req_2.headers["Content-range"], f"bytes 20480-25599/{total_size}")
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    # ── Status Polling ────────────────────────────────────────────────────────

    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_poll_publish_status_success(self, mock_urlopen, mock_token):
        mock_data = {"data": {"status": "SUCCESS", "post_id": "7123456789012345678"}}
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        result = poll_publish_status("v_pub_123", max_attempts=2, interval_seconds=0.01)
        self.assertEqual(result["status"], "SUCCESS")
        self.assertEqual(result["post_id"], "7123456789012345678")

    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_poll_publish_status_failure(self, mock_urlopen, mock_token):
        mock_data = {
            "data": {
                "status": "FAILED",
                "fail_reason": "picture resolution does not meet requirement",
            }
        }
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        with self.assertRaises(RuntimeError) as ctx:
            poll_publish_status("v_pub_123", max_attempts=2, interval_seconds=0.01)
        self.assertIn("picture resolution does not meet requirement", str(ctx.exception))

    @patch("scripts.tiktok_uploader.time.sleep")
    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_poll_publish_status_publish_complete(self, mock_urlopen, mock_token, mock_sleep):
        mock_data = {"data": {"status": "PUBLISH_COMPLETE", "publicaly_available_post_id": [12345]}}
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        result = poll_publish_status("v_pub_complete", max_attempts=5, interval_seconds=1)
        self.assertEqual(result["status"], "PUBLISH_COMPLETE")
        self.assertEqual(mock_urlopen.call_count, 1)
        mock_sleep.assert_not_called()

    @patch("scripts.tiktok_uploader.time.sleep")
    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_poll_publish_status_inbox_returns_non_public_draft(
        self, mock_urlopen, _mock_token, mock_sleep
    ):
        mock_data = {"data": {"status": "SEND_TO_USER_INBOX"}}
        mock_resp = MagicMock()
        mock_resp.read.return_value = json.dumps(mock_data).encode("utf-8")
        mock_urlopen.return_value.__enter__.return_value = mock_resp

        with patch("scripts.tiktok_uploader.log_message") as mock_log:
            result = poll_publish_status("v_inbox_file~v2.123", max_attempts=3, interval_seconds=1)
        self.assertEqual(result["status"], "SEND_TO_USER_INBOX")
        self.assertIs(result["is_public"], False)
        self.assertIs(result["is_draft"], True)
        mock_sleep.assert_not_called()
        logged = " ".join(str(call.args[0]) for call in mock_log.call_args_list)
        self.assertIn("Creator Inbox", logged)
        self.assertIn("SEND_TO_USER_INBOX", logged)

    @patch("scripts.tiktok_uploader.time.sleep")
    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_poll_publish_status_all_502_no_unbound_local_error(
        self, mock_urlopen, mock_token, mock_sleep
    ):
        import io
        import urllib.error

        def _raise_502(*_args, **_kwargs):
            raise urllib.error.HTTPError(
                url="https://open.tiktokapis.com/v2/post/publish/status/fetch/",
                code=502,
                msg="Bad Gateway",
                hdrs={},
                fp=io.BytesIO(b"Bad Gateway"),
            )

        mock_urlopen.side_effect = _raise_502

        result = poll_publish_status("v_pub_502", max_attempts=3, interval_seconds=0.01)
        self.assertEqual(result, {})
        self.assertEqual(mock_urlopen.call_count, 3)
        self.assertEqual(mock_sleep.call_count, 3)

    # ── High Level Upload Now ─────────────────────────────────────────────────

    @patch("scripts.tiktok_uploader.poll_publish_status")
    @patch("scripts.tiktok_uploader.upload_video_chunks")
    @patch("scripts.tiktok_uploader.init_video_publish")
    def test_upload_tiktok_now_workflow(self, mock_init, mock_upload, mock_poll):
        mock_init.return_value = ("pub_id_111", "https://upload.url", 1, 1024, 1024)
        mock_poll.return_value = {"status": "SUCCESS", "post_id": "post_999"}

        pub_id, res = upload_tiktok_now(
            video_path="/mock/path/video.mp4",
            caption="Test Caption #playmaker",
            privacy_level="PUBLIC_TO_EVERYONE",
            poll_status=True,
        )

        self.assertEqual(pub_id, "pub_id_111")
        self.assertEqual(res["status"], "SUCCESS")
        mock_init.assert_called_once()
        mock_upload.assert_called_once()
        mock_poll.assert_called_once_with("pub_id_111")

    # ── Deduplication & Ledger ───────────────────────────────────────────────

    @patch("scripts.tiktok_uploader._load_ledger")
    def test_is_already_posted(self, mock_load):
        mock_load.return_value = {
            "2026-10-13_player_chain": {
                "game_id": "player_chain",
                "date": "2026-10-13",
                "publish_id": "pub_chain_123",
                "target_name": "Chelsea & France",
            }
        }

        # Exact date & game_id match
        posted, pub_id = is_already_posted("player_chain", "2026-10-13")
        self.assertTrue(posted)
        self.assertEqual(pub_id, "pub_chain_123")

        # Different game on same date
        posted_pfc, _ = is_already_posted("passport_fc", "2026-10-13")
        self.assertFalse(posted_pfc)

        # Different date
        posted_diff_date, _ = is_already_posted("player_chain", "2026-10-14")
        self.assertFalse(posted_diff_date)

    @patch("scripts.tiktok_uploader._load_ledger")
    def test_is_already_posted_deduplicates_inbox_draft_entries(self, mock_load):
        mock_load.return_value = {
            "2026-12-25_career_flight": {
                "game_id": "career_flight",
                "date": "2026-12-25",
                "lang": "en",
                "publish_id": "v_inbox_file~v2.758000000000",
                "target_name": "Lionel Messi",
                "post_data": {"status": "SEND_TO_USER_INBOX"},
            },
            "2026-12-25_passport_fc": {
                "game_id": "passport_fc",
                "date": "2026-12-25",
                "lang": "en",
                "publish_id": "v_inbox_file~v2.758000000001",
                "target_name": "Chelsea & Spain",
                "post_data": {},
            },
        }

        posted_cf, pub_cf = is_already_posted(
            "career_flight", "2026-12-25", target_name="Lionel Messi", lang="en"
        )
        self.assertTrue(posted_cf)
        self.assertEqual(pub_cf, "v_inbox_file~v2.758000000000")

        posted_pfc, pub_pfc = is_already_posted(
            "passport_fc", "2026-12-25", target_name="Chelsea & Spain", lang="en"
        )
        self.assertTrue(posted_pfc)
        self.assertEqual(pub_pfc, "v_inbox_file~v2.758000000001")

    @patch("scripts.tiktok_uploader._save_ledger")
    @patch("scripts.tiktok_uploader._load_ledger")
    def test_mark_as_posted_records_inbox_drafts(self, mock_load, mock_save):
        mock_load.return_value = {}
        mark_as_posted(
            "career_flight",
            "2026-12-26",
            "v_inbox_file~v2.999",
            target_name="Messi",
            post_data={"status": "SEND_TO_USER_INBOX", "is_public": False, "is_draft": True},
        )
        mock_save.assert_called_once()
        saved_ledger = mock_save.call_args[0][0]
        self.assertIn("2026-12-26_career_flight", saved_ledger)
        self.assertEqual(
            saved_ledger["2026-12-26_career_flight"]["publish_id"], "v_inbox_file~v2.999"
        )
        self.assertEqual(
            saved_ledger["2026-12-26_career_flight"]["post_data"]["status"], "SEND_TO_USER_INBOX"
        )

    @patch("scripts.tiktok_uploader.mark_as_posted")
    @patch("scripts.tiktok_uploader.upload_tiktok_now")
    def test_cli_upload_auto_inbox_draft_records_ledger(self, mock_upload, mock_mark):
        import io
        from contextlib import redirect_stdout

        mock_upload.return_value = (
            "v_inbox_file~v2.42",
            {"status": "SEND_TO_USER_INBOX", "is_public": False, "is_draft": True},
        )
        with tempfile.NamedTemporaryFile(suffix=".mp4") as tmp_vid:
            buf = io.StringIO()
            with (
                patch(
                    "sys.argv",
                    [
                        "tiktok_uploader.py",
                        "--upload",
                        tmp_vid.name,
                        "--game",
                        "career_flight",
                    ],
                ),
                redirect_stdout(buf),
            ):
                tiktok_cli_main()
        mock_upload.assert_called_once()
        self.assertTrue(mock_upload.call_args.kwargs["allow_inbox_draft"])
        mock_mark.assert_called_once()
        self.assertIn("Creator Inbox", buf.getvalue())

    @patch("scripts.tiktok_uploader._save_ledger")
    @patch("scripts.tiktok_uploader._load_ledger")
    def test_mark_as_posted(self, mock_load, mock_save):
        mock_load.return_value = {}
        mark_as_posted("career_flight", "2026-10-13", "pub_flight_555", target_name="Messi")

        mock_save.assert_called_once()
        saved_ledger = mock_save.call_args[0][0]
        self.assertIn("2026-10-13_career_flight", saved_ledger)
        entry = saved_ledger["2026-10-13_career_flight"]
        self.assertEqual(entry["publish_id"], "pub_flight_555")
        self.assertEqual(entry["target_name"], "Messi")
        self.assertNotIn("account_handle", entry)
        self.assertNotIn("account_id", entry)

    @patch("scripts.tiktok_uploader._save_ledger")
    @patch("scripts.tiktok_uploader._load_ledger")
    def test_mark_as_posted_records_account_attribution(self, mock_load, mock_save):
        mock_load.return_value = {}
        mark_as_posted(
            "passport_fc",
            "2026-12-25",
            "pub_es_999",
            target_name="Fenerbahçe & Serbia",
            lang="es",
            account_handle="playmaker_es",
            account_id="open_id_es_123",
        )

        mock_save.assert_called_once()
        saved_ledger = mock_save.call_args[0][0]
        self.assertIn("2026-12-25_passport_fc_es", saved_ledger)
        entry = saved_ledger["2026-12-25_passport_fc_es"]
        self.assertEqual(entry["publish_id"], "pub_es_999")
        self.assertEqual(entry["account_handle"], "playmaker_es")
        self.assertEqual(entry["account_id"], "open_id_es_123")

    # ── Caption Helper ────────────────────────────────────────────────────────

    def test_build_tiktok_caption(self):
        cap = build_tiktok_caption(game_id="top_transfers", target_name="Real Madrid")
        self.assertIn("Real Madrid", cap)
        self.assertIn("#fyp", cap)
        self.assertIn("#football", cap)
        self.assertNotIn("#reels", cap.lower())
        self.assertNotIn("link in bio", cap.lower())

    def test_clean_tiktok_caption_strips_forbidden_elements(self):
        from scripts.tiktok_uploader import clean_tiktok_caption

        raw = "Play today at playmaker.best (link in bio!) #reels #football #soccer #linkinbio"
        cleaned = clean_tiktok_caption(raw)
        self.assertNotIn("#reels", cleaned.lower())
        self.assertNotIn("#linkinbio", cleaned.lower())
        self.assertNotIn("link in bio", cleaned.lower())
        self.assertIn("#fyp", cleaned)
        self.assertIn("playmaker.best", cleaned)

        raw_es = "Juega hoy en playmaker.best/es/ (enlace en la bio) #reels #futbol #enlaceenlabio"
        cleaned_es = clean_tiktok_caption(raw_es, lang="es")
        self.assertNotIn("enlace en la bio", cleaned_es.lower())
        self.assertNotIn("#enlaceenlabio", cleaned_es.lower())
        self.assertIn("playmaker.best/es/", cleaned_es)
        self.assertIn("#fyp", cleaned_es.lower())
        self.assertIn("#futboltiktok", cleaned_es.lower())
        self.assertIn("#parati", cleaned_es.lower())
        self.assertNotIn("#footballtiktok", cleaned_es.lower())
        self.assertNotIn("#foryou", cleaned_es.lower())

        # Default English behavior remains unchanged
        self.assertIn("#footballtiktok", cleaned.lower())
        self.assertIn("#foryou", cleaned.lower())
        self.assertNotIn("#futboltiktok", cleaned.lower())
        self.assertNotIn("#parati", cleaned.lower())

        built_es = build_tiktok_caption(
            game_id="top_transfers", target_name="Real Madrid", lang="es"
        )
        self.assertIn("#fyp", built_es.lower())
        self.assertIn("#futboltiktok", built_es.lower())
        self.assertIn("#parati", built_es.lower())
        self.assertNotIn("#footballtiktok", built_es.lower())
        self.assertNotIn("#foryou", built_es.lower())

    @patch("scripts.tiktok_uploader._save_ledger")
    @patch("scripts.tiktok_uploader._load_ledger")
    def test_bilingual_ledger_isolation_en_and_es(self, mock_load, mock_save):
        ledger = {}
        mock_load.side_effect = lambda: dict(ledger)
        mock_save.side_effect = lambda d: ledger.update(d)

        mark_as_posted("played_with", "2026-10-13", "pub_en", target_name="WHO AM I? #1", lang="en")
        self.assertIn("2026-10-13_played_with", ledger)

        # EN is posted, ES on the same day is NOT blocked
        self.assertTrue(is_already_posted("played_with", "2026-10-13", lang="en")[0])
        self.assertFalse(is_already_posted("played_with", "2026-10-13", lang="es")[0])

        # Mark ES as posted -> uses _es suffix and blocks duplicate ES
        mark_as_posted(
            "played_with", "2026-10-13", "pub_es", target_name="¿QUIÉN SOY? #1", lang="es"
        )
        self.assertIn("2026-10-13_played_with_es", ledger)
        posted_es, pub_es = is_already_posted("played_with", "2026-10-13", lang="es")
        self.assertTrue(posted_es)
        self.assertEqual(pub_es, "pub_es")

    # ── Rolling 24h Draft Cap & Daily Reach Summary ──────────────────────────

    def test_count_recent_inbox_drafts_filters_by_rolling_24h_window_and_public_posts(self):
        import datetime

        now = datetime.datetime(2027, 1, 1, 18, 0, 0, tzinfo=datetime.UTC)
        ledger = {
            "recent_draft_1": {
                "posted_at": (now - datetime.timedelta(hours=1)).isoformat(),
                "publish_id": "v_inbox_file~v2.1",
                "post_data": {"status": "SEND_TO_USER_INBOX", "is_draft": True, "is_public": False},
            },
            "recent_draft_2": {
                "posted_at": (now - datetime.timedelta(hours=12)).isoformat(),
                "publish_id": "v_inbox_file~v2.2",
                "post_data": {"status": "SEND_TO_USER_INBOX"},
            },
            "recent_draft_3": {
                "posted_at": (now - datetime.timedelta(hours=23, minutes=50)).isoformat(),
                "publish_id": "v_inbox_file~v2.3",
                "post_data": {"status": "SEND_TO_USER_INBOX"},
            },
            "old_draft_outside_window": {
                "posted_at": (now - datetime.timedelta(hours=24, minutes=5)).isoformat(),
                "publish_id": "v_inbox_file~v2.old",
                "post_data": {"status": "SEND_TO_USER_INBOX"},
            },
            "recent_public_post": {
                "posted_at": (now - datetime.timedelta(hours=2)).isoformat(),
                "publish_id": "v_pub_file~v2.999",
                "post_data": {"status": "PUBLISH_COMPLETE", "is_public": True},
            },
        }

        self.assertEqual(count_recent_inbox_drafts(ledger=ledger, now=now), 3)
        summary = get_tiktok_reach_summary(ledger=ledger, now=now, draft_cap=4)
        self.assertEqual(summary["public_posts_24h"], 1)
        self.assertEqual(summary["inbox_drafts_24h"], 3)
        self.assertEqual(summary["draft_cap_24h"], 4)
        self.assertEqual(summary["remaining_draft_budget_24h"], 1)
        self.assertEqual(summary["total_public_posts"], 1)
        self.assertEqual(summary["total_inbox_drafts"], 4)

    def test_get_inbox_draft_cap_uses_default_and_env_override(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop(TIKTOK_INBOX_DRAFT_CAP_ENV_VAR, None)
            self.assertEqual(get_inbox_draft_cap(), DEFAULT_TIKTOK_INBOX_DRAFT_CAP_24H)
            self.assertEqual(get_inbox_draft_cap(2), 2)

        with patch.dict(os.environ, {TIKTOK_INBOX_DRAFT_CAP_ENV_VAR: "3"}, clear=False):
            self.assertEqual(get_inbox_draft_cap(), 3)

        with patch.dict(os.environ, {TIKTOK_INBOX_DRAFT_CAP_ENV_VAR: "not-a-number"}, clear=False):
            self.assertEqual(get_inbox_draft_cap(), DEFAULT_TIKTOK_INBOX_DRAFT_CAP_24H)

    @patch("scripts.tiktok_uploader._load_ledger")
    @patch("scripts.tiktok_uploader.get_valid_access_token", return_value="act.valid_token")
    @patch("urllib.request.urlopen")
    def test_init_video_publish_skips_inbox_api_call_when_24h_draft_cap_reached(
        self, mock_urlopen, _mock_token, mock_load_ledger
    ):
        import datetime
        import io
        import urllib.error

        now = datetime.datetime.now(datetime.UTC)
        mock_load_ledger.return_value = {
            f"2027-01-01_game_{i}": {
                "posted_at": (now - datetime.timedelta(hours=i + 1)).isoformat(),
                "publish_id": f"v_inbox_file~v2.{i}",
                "post_data": {"status": "SEND_TO_USER_INBOX", "is_draft": True, "is_public": False},
            }
            for i in range(4)
        }

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as f:
            f.write(b"0" * 4096)
            temp_path = f.name

        unaudited_body = json.dumps(
            {
                "error": {
                    "code": "unaudited_client_can_only_post_to_private_accounts",
                    "message": "unaudited_client",
                    "log_id": "log_direct_cap_1",
                }
            }
        ).encode("utf-8")

        mock_urlopen.side_effect = [
            urllib.error.HTTPError(
                url="https://open.tiktokapis.com/v2/post/publish/video/init/",
                code=403,
                msg="Forbidden",
                hdrs={},
                fp=io.BytesIO(unaudited_body),
            )
        ]

        try:
            with self.assertRaises(TikTokDraftCapExceededError) as ctx:
                init_video_publish(
                    video_path=temp_path,
                    caption="Test #football",
                    allow_inbox_draft=True,
                )
            err = ctx.exception
            self.assertIsInstance(err, TikTokInboxFullError)
            self.assertEqual(err.error_code, TIKTOK_DRAFT_CAP_ERROR_CODE)
            self.assertEqual(err.recent_drafts, 4)
            self.assertEqual(err.draft_cap, 4)
            # Only the Direct Post init call happened; inbox init endpoint was NEVER called!
            self.assertEqual(mock_urlopen.call_count, 1)
            self.assertEqual(
                mock_urlopen.call_args_list[0][0][0].full_url,
                "https://open.tiktokapis.com/v2/post/publish/video/init/",
            )
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    @patch("scripts.tiktok_uploader._load_ledger")
    def test_cli_reach_summary_writes_markdown_to_step_summary(self, mock_load_ledger):
        import datetime
        import io
        from contextlib import redirect_stdout

        now = datetime.datetime.now(datetime.UTC)
        mock_load_ledger.return_value = {
            "2027-01-01_career_flight": {
                "posted_at": (now - datetime.timedelta(hours=2)).isoformat(),
                "publish_id": "v_inbox_file~v2.10",
                "post_data": {"status": "SEND_TO_USER_INBOX", "is_draft": True, "is_public": False},
            },
            "2027-01-01_this_and_that": {
                "posted_at": (now - datetime.timedelta(hours=1)).isoformat(),
                "publish_id": "v_pub_file~v2.20",
                "post_data": {"status": "PUBLISH_COMPLETE", "is_public": True},
            },
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            summary_path = os.path.join(tmpdir, "step_summary.md")
            buf = io.StringIO()
            with (
                patch(
                    "sys.argv",
                    [
                        "tiktok_uploader.py",
                        "--reach-summary",
                        "--step-summary",
                        summary_path,
                        "--draft-cap",
                        "4",
                    ],
                ),
                redirect_stdout(buf),
            ):
                tiktok_cli_main()

            with open(summary_path, encoding="utf-8") as f:
                summary_text = f.read()

            self.assertIn("## Daily TikTok Reach Summary", summary_text)
            self.assertIn("| Public Direct Posts (24h) | `1` |", summary_text)
            self.assertIn("| Private Inbox Drafts (24h) | `1` / `4` |", summary_text)
            self.assertIn("| Remaining 24h Draft Budget | `3` |", summary_text)
            self.assertEqual(
                format_tiktok_reach_summary_markdown(
                    ledger=mock_load_ledger.return_value, draft_cap=4
                ).strip(),
                summary_text.strip(),
            )
            self.assertFalse(write_tiktok_reach_summary(summary_path=""))


if __name__ == "__main__":
    unittest.main()

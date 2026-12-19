#!/usr/bin/env python3
"""
tests/test_social_uploader_utils.py
===================================
Unit tests for scripts/social_uploader_utils.py and preserved thin-wrapper bindings
on scripts/instagram_uploader.py and scripts/tiktok_uploader.py.
"""

import datetime
import io
import json
import os
import re
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch
from zoneinfo import ZoneInfo

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from scripts import instagram_uploader, social_uploader_utils, tiktok_uploader
from scripts.social_uploader_utils import (
    PLAYMAKER_TZ,
    load_json_config,
    load_json_file,
    load_matchday_context_for_date,
    log_uploader_message,
    save_json_file,
    to_playmaker_date_str,
)


class TestSocialUploaderUtils(unittest.TestCase):
    def test_playmaker_tz_is_asia_jerusalem(self):
        self.assertEqual(PLAYMAKER_TZ, ZoneInfo("Asia/Jerusalem"))
        self.assertIs(instagram_uploader.PLAYMAKER_TZ, PLAYMAKER_TZ)

    def test_to_playmaker_date_str_conversions_and_fallbacks(self):
        self.assertEqual(to_playmaker_date_str(""), "")
        self.assertEqual(to_playmaker_date_str(None), "")

        # Summer DST (UTC+3): 22:15 UTC on 2026-09-20 -> 01:15 on 2026-09-21 in Asia/Jerusalem
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00Z"), "2026-09-21")
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00+0000"), "2026-09-21")
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00+00:00"), "2026-09-21")
        # Naive timestamp treated as UTC
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00"), "2026-09-21")

        # Winter standard time (UTC+2): 21:30 UTC stays same day, 22:30 UTC rolls over
        self.assertEqual(to_playmaker_date_str("2026-01-15T21:30:00Z"), "2026-01-15")
        self.assertEqual(to_playmaker_date_str("2026-01-15T22:30:00Z"), "2026-01-16")

        # Malformed timestamp falls back to first 10 characters
        self.assertEqual(to_playmaker_date_str("2026-11-03 not-a-timestamp"), "2026-11-03")
        self.assertEqual(to_playmaker_date_str("  invalid-value  "), "invalid-va")

    def test_load_matchday_context_for_date(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)
            ledger_path = os.path.join(data_dir, "puzzle_schedule_ledger.json")
            expected_context = {
                "hook": "⚔️ EL CLASICO SPECIAL!",
                "hashtags": ["#ElClasico", "#LaLiga"],
            }
            with open(ledger_path, "w", encoding="utf-8") as f:
                json.dump({"2026-10-25": {"matchday_context": expected_context}}, f)

            self.assertEqual(
                load_matchday_context_for_date("2026-10-25", base_dir=tmpdir),
                expected_context,
            )
            self.assertIsNone(load_matchday_context_for_date("2026-10-26", base_dir=tmpdir))

            # Default date_str=None uses today's date
            today_str = datetime.date.today().strftime("%Y-%m-%d")
            with open(ledger_path, "w", encoding="utf-8") as f:
                json.dump({today_str: {"matchday_context": expected_context}}, f)
            self.assertEqual(
                load_matchday_context_for_date(base_dir=tmpdir),
                expected_context,
            )

            # Malformed JSON returns None
            with open(ledger_path, "w", encoding="utf-8") as f:
                f.write("{not valid json")
            self.assertIsNone(load_matchday_context_for_date("2026-10-25", base_dir=tmpdir))

            # Missing ledger file returns None
            os.remove(ledger_path)
            self.assertIsNone(load_matchday_context_for_date("2026-10-25", base_dir=tmpdir))

    def test_load_json_file_valid_missing_and_malformed(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            valid_path = os.path.join(tmpdir, "valid.json")
            with open(valid_path, "w", encoding="utf-8") as f:
                json.dump({"a": 1}, f)
            self.assertEqual(load_json_file(valid_path), {"a": 1})

            missing_path = os.path.join(tmpdir, "missing.json")
            first_default = load_json_file(missing_path)
            second_default = load_json_file(missing_path)
            self.assertEqual(first_default, {})
            self.assertIsNot(first_default, second_default)
            self.assertEqual(load_json_file(missing_path, default=[]), [])

            malformed_path = os.path.join(tmpdir, "malformed.json")
            with open(malformed_path, "w", encoding="utf-8") as f:
                f.write("{broken")
            self.assertEqual(load_json_file(malformed_path), {})
            self.assertEqual(load_json_file(malformed_path, default=[]), [])

    def test_save_json_file_creates_parent_directories_and_formats(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            nested_path = os.path.join(tmpdir, "nested", "dir", "state.json")
            payload = {"key": "value", "items": [1, 2]}
            save_json_file(nested_path, payload)

            self.assertTrue(os.path.isfile(nested_path))
            with open(nested_path, "r", encoding="utf-8") as f:
                raw = f.read()
            self.assertEqual(raw, json.dumps(payload, indent=2))

            explicit_dir = os.path.join(tmpdir, "explicit_parent")
            explicit_path = os.path.join(explicit_dir, "cfg.json")
            save_json_file(explicit_path, {"ok": True}, parent_dir=explicit_dir)
            self.assertEqual(load_json_file(explicit_path), {"ok": True})

    def test_load_json_config_success_and_missing_message(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cfg_path = os.path.join(tmpdir, "config.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({"token": "abc"}, f)
            self.assertEqual(load_json_config(cfg_path, "custom missing"), {"token": "abc"})

            missing_path = os.path.join(tmpdir, "absent.json")
            with self.assertRaises(FileNotFoundError) as ctx:
                load_json_config(missing_path, "Exact missing error text")
            self.assertEqual(str(ctx.exception), "Exact missing error text")

    def test_log_uploader_message_formats_stdout_and_appends_file(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            log_dir = os.path.join(tmpdir, "logs")
            log_file = os.path.join(log_dir, "uploader.log")

            buf = io.StringIO()
            with redirect_stdout(buf):
                log_uploader_message("Hello uploader", log_file, log_dir=log_dir)

            stdout_line = buf.getvalue().strip()
            self.assertRegex(
                stdout_line,
                r"^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] Hello uploader$",
            )
            with open(log_file, "r", encoding="utf-8") as f:
                file_lines = f.read().splitlines()
            self.assertEqual(file_lines, [stdout_line])

            # File write errors are swallowed without breaking stdout logging
            buf2 = io.StringIO()
            with (
                patch.object(social_uploader_utils, "open", side_effect=OSError("disk full")),
                redirect_stdout(buf2),
            ):
                log_uploader_message("Still printed", log_file, log_dir=log_dir)
            self.assertTrue(
                re.match(
                    r"^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] Still printed$",
                    buf2.getvalue().strip(),
                )
            )

    def test_uploader_wrappers_respect_module_globals_and_error_messages(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "ig_cfg.json")
            ig_ledger = os.path.join(tmpdir, "ig_ledger.json")
            ig_queue = os.path.join(tmpdir, "ig_queue.json")
            ig_log = os.path.join(tmpdir, "ig.log")

            with (
                patch.object(instagram_uploader, "PRIVATE_DIR", tmpdir),
                patch.object(instagram_uploader, "CONFIG_FILE", ig_cfg),
                patch.object(instagram_uploader, "LEDGER_FILE", ig_ledger),
                patch.object(instagram_uploader, "QUEUE_FILE", ig_queue),
                patch.object(instagram_uploader, "LOG_FILE", ig_log),
            ):
                with self.assertRaises(FileNotFoundError) as ig_ctx:
                    instagram_uploader.load_config()
                self.assertEqual(
                    str(ig_ctx.exception),
                    f"❌ Instagram configuration not found at {ig_cfg}!\n"
                    "Please ensure private/instagram_config.json exists with your Meta tokens.",
                )

                self.assertEqual(instagram_uploader._load_ledger(), {})
                instagram_uploader._save_ledger({"2026-10-01_top_transfers": {"id": "1"}})
                self.assertEqual(
                    instagram_uploader._load_ledger(),
                    {"2026-10-01_top_transfers": {"id": "1"}},
                )

                self.assertEqual(instagram_uploader._load_queue(), [])
                instagram_uploader._save_queue([{"game_id": "top_transfers"}])
                self.assertEqual(instagram_uploader._load_queue(), [{"game_id": "top_transfers"}])

                with redirect_stdout(io.StringIO()):
                    instagram_uploader.log_message("IG test line")
                self.assertTrue(os.path.isfile(ig_log))

            tt_cfg = os.path.join(tmpdir, "tt_cfg.json")
            tt_ledger = os.path.join(tmpdir, "tt_ledger.json")
            tt_log = os.path.join(tmpdir, "tt.log")

            with (
                patch.object(tiktok_uploader, "PRIVATE_DIR", tmpdir),
                patch.object(tiktok_uploader, "CONFIG_FILE", tt_cfg),
                patch.object(tiktok_uploader, "LEDGER_FILE", tt_ledger),
                patch.object(tiktok_uploader, "LOG_FILE", tt_log),
            ):
                with self.assertRaises(FileNotFoundError) as tt_ctx:
                    tiktok_uploader.load_config()
                self.assertEqual(
                    str(tt_ctx.exception),
                    f"❌ TikTok configuration not found at {tt_cfg}!\n"
                    "Please run scripts/exchange_tiktok_token.py or configure private/tiktok_config.json.",
                )

                tiktok_uploader.save_config({"access_token": "tok"})
                self.assertEqual(tiktok_uploader.load_config(), {"access_token": "tok"})

                self.assertEqual(tiktok_uploader._load_ledger(), {})
                tiktok_uploader._save_ledger({"2026-10-01_player_chain": {"publish_id": "p1"}})
                self.assertEqual(
                    tiktok_uploader._load_ledger(),
                    {"2026-10-01_player_chain": {"publish_id": "p1"}},
                )

                with redirect_stdout(io.StringIO()):
                    tiktok_uploader.log_message("TT test line")
                self.assertTrue(os.path.isfile(tt_log))


if __name__ == "__main__":
    unittest.main()

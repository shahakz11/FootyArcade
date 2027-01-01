#!/usr/bin/env python3
"""
tests/test_shorts_pipeline_reliability.py

Regression test suite covering shorts pipeline reliability fixes:
1. Top-level datetime import in record_real_ui_short.py (no UnboundLocalError).
2. Fractional slot hours, minute rollover, and range validation in compute_scheduled_slots.
3. Non-zero exit code on render/upload/queue failures in scripts/upload_daily_shorts.py:main().
4. Modulo game_day wrapping and countdown SFX cues in render_this_and_that_final_video.py.
5. Workflow guards in .github/workflows/daily_shorts_reels.yml (TikTok verify + dry-run auto-reply).
"""

import ast
import datetime
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import AsyncMock, patch

import numpy as np
import pandas as pd
from scipy.io import wavfile

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from audio_sfx import build_audio_track
from render_this_and_that_final_video import DEFAULT_SOUND_EVENTS, select_puzzle_row
from scripts.upload_daily_shorts import (
    DEFAULT_PEAK_SLOTS,
    TIKTOK_AUDIT_REQUIRED_STATUS,
    TIKTOK_INBOX_DRAFT_STATUS,
    TIKTOK_INBOX_FULL_STATUS,
    classify_failure_status,
    classify_warning_status,
    compute_scheduled_slots,
    has_pipeline_failures,
    has_pipeline_warnings,
    main as upload_main,
    write_step_summary,
)


class TestRecordRealUiShortDatetimeBinding(unittest.TestCase):
    """Ensures record_real_ui_short.py imports datetime at module top level, not locally."""

    def test_datetime_imported_at_top_level_and_not_nested_in_record_short_video(self):
        source_path = os.path.join(BASE_DIR, "record_real_ui_short.py")
        with open(source_path, encoding="utf-8") as f:
            tree = ast.parse(f.read(), filename=source_path)

        top_level_imports = {
            alias.name for node in tree.body if isinstance(node, ast.Import) for alias in node.names
        }
        self.assertIn("datetime", top_level_imports)

        record_fn = next(
            (
                node
                for node in tree.body
                if isinstance(node, ast.AsyncFunctionDef) and node.name == "record_short_video"
            ),
            None,
        )
        self.assertIsNotNone(record_fn, "record_short_video function must exist")

        nested_datetime_imports = [
            node
            for node in ast.walk(record_fn)
            if isinstance(node, ast.Import)
            and any(alias.name == "datetime" for alias in node.names)
        ]
        self.assertEqual(
            nested_datetime_imports,
            [],
            "Nested 'import datetime' inside record_short_video causes UnboundLocalError for other games",
        )


class TestFractionalScheduledSlots(unittest.TestCase):
    """Verifies fractional hour parsing, minute rounding rollover, and range checks."""

    def test_default_peak_slots_with_10_point_5(self):
        start = datetime.datetime(2026, 9, 16, 6, 0, 0, tzinfo=datetime.UTC)
        slots = compute_scheduled_slots(
            3, start_dt=start, slot_hours=DEFAULT_PEAK_SLOTS, immediate_first=False
        )
        self.assertEqual(len(slots), 3)
        self.assertEqual(slots[0]["iso"], "2026-09-16T07:00:00Z")
        self.assertEqual(slots[1]["iso"], "2026-09-16T10:30:00Z")
        self.assertEqual(slots[2]["iso"], "2026-09-16T17:00:00Z")

    def test_minute_rounding_rollover(self):
        start = datetime.datetime(2026, 9, 16, 8, 0, 0, tzinfo=datetime.UTC)
        slots = compute_scheduled_slots(
            2, start_dt=start, slot_hours=[10.999, 23.999], immediate_first=False
        )
        self.assertEqual(len(slots), 2)
        self.assertEqual(slots[0]["iso"], "2026-09-16T11:00:00Z")
        self.assertEqual(slots[1]["iso"], "2026-09-17T00:00:00Z")

    def test_out_of_range_and_invalid_slot_hours_rejected(self):
        start = datetime.datetime(2026, 9, 16, 8, 0, 0, tzinfo=datetime.UTC)
        for bad_hour in (-1, -0.1, 24, 24.5, 25, float("nan"), float("inf"), True):
            with self.subTest(bad_hour=bad_hour):
                with self.assertRaises(ValueError):
                    compute_scheduled_slots(
                        1, start_dt=start, slot_hours=[bad_hour], immediate_first=False
                    )


class TestUploadDailyShortsExitCodes(unittest.TestCase):
    """Verifies main() exits non-zero on failures and 0 on healthy/dry-run/skipped states."""

    def test_has_pipeline_failures_detects_error_statuses(self):
        for field in ("yt_status", "ig_status", "tt_status"):
            for status in (
                "Render Failed",
                "Upload Error",
                "Queue Error",
                TIKTOK_AUDIT_REQUIRED_STATUS,
            ):
                with self.subTest(field=field, status=status):
                    self.assertTrue(has_pipeline_failures([{"game": "Test", field: status}]))

    def test_has_pipeline_failures_ignores_non_error_statuses(self):
        healthy = [
            {
                "game": "Player Chain",
                "yt_status": "Live Now",
                "ig_status": "Already Uploaded",
                "tt_status": TIKTOK_INBOX_DRAFT_STATUS,
            },
            {
                "game": "Passport FC",
                "yt_status": "Rendered (Dry Run)",
                "ig_status": "Preview Generated",
                "tt_status": "Skipped",
            },
            {
                "game": "H2H: A vs B",
                "yt_status": "—",
                "ig_status": "Dry Run",
            },
        ]
        self.assertFalse(has_pipeline_failures(healthy))
        self.assertFalse(has_pipeline_failures([]))
        self.assertFalse(has_pipeline_failures(None))

    def test_main_exits_1_on_failure_after_summary_output(self):
        async def fake_process_all_games(**_kwargs):
            print("BATCH SUMMARY REPORT")
            return [
                {
                    "game": "Career Flight",
                    "yt_status": "Upload Error",
                    "yt_url": "quota exceeded",
                    "ig_status": "Live Now",
                    "ig_url": "https://instagram.com/p/123",
                    "tt_status": "Skipped",
                    "tt_url": "—",
                }
            ]

        buf = io.StringIO()
        with (
            patch("sys.argv", ["upload_daily_shorts.py", "--mode", "career_flight"]),
            patch(
                "scripts.upload_daily_shorts.process_all_games", side_effect=fake_process_all_games
            ),
            redirect_stdout(buf),
        ):
            with self.assertRaises(SystemExit) as ctx:
                upload_main()
        self.assertEqual(ctx.exception.code, 1)
        self.assertIn("BATCH SUMMARY REPORT", buf.getvalue())

    def test_main_exits_0_on_dry_run_and_healthy_results(self):
        healthy_results = [
            {
                "game": "Career Flight",
                "yt_status": "Rendered (Dry Run)",
                "yt_url": "/tmp/out.mp4",
                "ig_status": "Rendered (Dry Run)",
                "ig_url": "/tmp/out.mp4",
                "tt_status": "Rendered (Dry Run)",
                "tt_url": "/tmp/out.mp4",
            }
        ]
        with (
            patch("sys.argv", ["upload_daily_shorts.py", "--mode", "career_flight", "--dry-run"]),
            patch(
                "scripts.upload_daily_shorts.process_all_games",
                new=AsyncMock(return_value=healthy_results),
            ),
        ):
            result = upload_main()
        self.assertEqual(result, healthy_results)

    def test_classify_failure_status_and_step_summary_on_linem_up_failure(self):
        self.assertEqual(classify_failure_status("Auth Error"), "credential_error")
        self.assertEqual(classify_failure_status("Render Failed"), "render_failure")
        self.assertEqual(classify_failure_status("Render Timeout"), "render_timeout")
        self.assertEqual(classify_failure_status("Upload Error"), "platform_upload_error")
        self.assertEqual(classify_failure_status("Queue Error"), "platform_upload_error")
        self.assertEqual(classify_failure_status("Live Now"), "")

        failing_results = [
            {
                "game": "Lin'em Up",
                "yt_status": "Render Timeout",
                "yt_url": "Remotion render timed out after 900s (last progress: Rendered 412/1014)",
                "ig_status": "Auth Error",
                "ig_url": "Bearer SECRET_TOKEN_123456 failed",
                "tt_status": "Upload Error",
                "tt_url": "HTTP 500 ghp_abcdef1234567890",
            }
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            summary_file = os.path.join(tmpdir, "step_summary.md")
            with (
                patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": summary_file}, clear=False),
                patch("sys.argv", ["upload_daily_shorts.py", "--mode", "linem_up"]),
                patch(
                    "scripts.upload_daily_shorts.process_all_games",
                    new=AsyncMock(return_value=failing_results),
                ),
            ):
                with self.assertRaises(SystemExit) as ctx:
                    upload_main()
            self.assertEqual(ctx.exception.code, 1)
            with open(summary_file, encoding="utf-8") as f:
                summary_text = f.read()
            self.assertIn("Daily Publisher Failure Diagnostics", summary_text)
            self.assertIn("`linem_up`", summary_text)
            self.assertIn("`render_timeout`", summary_text)
            self.assertIn("Rendered 412/1014", summary_text)
            self.assertIn("`credential_error`", summary_text)
            self.assertIn("`platform_upload_error`", summary_text)
            self.assertIn("[REDACTED]", summary_text)
            self.assertNotIn("SECRET_TOKEN_123456", summary_text)
            self.assertNotIn("ghp_abcdef1234567890", summary_text)

            # Healthy runs should not write failure diagnostics
            healthy_file = os.path.join(tmpdir, "healthy_summary.md")
            wrote = write_step_summary(
                results=[
                    {
                        "game": "Lin'em Up",
                        "yt_status": "Live Now",
                        "ig_status": "Live Now",
                        "tt_status": "Live Now",
                    }
                ],
                mode="linem_up",
                summary_path=healthy_file,
            )
            self.assertFalse(wrote)
            self.assertFalse(os.path.exists(healthy_file))

    def test_main_writes_sanitized_outcome_json_before_exiting_1_on_partial_failure(self):
        partial_results = [
            {
                "game": "Career Flight",
                "yt_status": "Live Now",
                "yt_url": "https://youtube.com/shorts/0B1Cn6-XnvU?token=SECRET_YT_999",
                "ig_status": "Live Now",
                "ig_url": "https://instagram.com/reel/DhYql05u1en",
                "tt_status": "Upload Error",
                "tt_url": "HTTP 400 spam_risk_too_many_pending_share Bearer SECRET_TT_123",
            }
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            outcome_path = os.path.join(tmpdir, "diag", "publisher_outcome.json")
            with (
                patch(
                    "sys.argv",
                    [
                        "upload_daily_shorts.py",
                        "--mode",
                        "career_flight",
                        "--outcome-json",
                        outcome_path,
                    ],
                ),
                patch(
                    "scripts.upload_daily_shorts.process_all_games",
                    new=AsyncMock(return_value=partial_results),
                ),
            ):
                with self.assertRaises(SystemExit) as ctx:
                    upload_main()
            self.assertEqual(ctx.exception.code, 1)
            self.assertTrue(os.path.isfile(outcome_path))
            with open(outcome_path, encoding="utf-8") as f:
                raw_text = f.read()
            self.assertNotIn("SECRET_YT_999", raw_text)
            self.assertNotIn("SECRET_TT_123", raw_text)
            self.assertNotIn("Bearer", raw_text)

            payload = json.loads(raw_text)
            self.assertTrue(payload["has_failures"])
            self.assertEqual(payload["mode"], "career_flight")
            self.assertEqual(payload["lang"], "en")
            self.assertEqual(payload["platforms"]["youtube"]["status"], "completed")
            self.assertEqual(payload["platforms"]["instagram"]["status"], "completed")
            self.assertEqual(payload["platforms"]["tiktok"]["status"], "failed")
            self.assertEqual(
                payload["platforms"]["tiktok"]["classification"], "platform_upload_error"
            )

    def test_main_writes_outcome_json_on_healthy_retry_run(self):
        retry_results = [
            {
                "game": "Career Flight",
                "yt_status": "Skipped",
                "yt_url": "—",
                "ig_status": "Skipped",
                "ig_url": "—",
                "tt_status": TIKTOK_INBOX_DRAFT_STATUS,
                "tt_url": "PublishID: v_inbox_file_123",
            }
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            outcome_path = os.path.join(tmpdir, "publisher_outcome.json")
            with (
                patch(
                    "sys.argv",
                    [
                        "upload_daily_shorts.py",
                        "--mode",
                        "career_flight",
                        "--no-youtube",
                        "--no-instagram",
                        "--outcome-json",
                        outcome_path,
                    ],
                ),
                patch(
                    "scripts.upload_daily_shorts.process_all_games",
                    new=AsyncMock(return_value=retry_results),
                ),
            ):
                result = upload_main()
            self.assertEqual(result, retry_results)
            with open(outcome_path, encoding="utf-8") as f:
                payload = json.load(f)
            self.assertFalse(payload["has_failures"])
            self.assertTrue(payload["has_warnings"])
            self.assertEqual(payload["platforms"]["youtube"]["status"], "skipped")
            self.assertEqual(payload["platforms"]["instagram"]["status"], "skipped")
            self.assertEqual(payload["platforms"]["tiktok"]["status"], "draft_only")
            self.assertEqual(payload["platforms"]["tiktok"]["classification"], "draft_only")

    def test_main_exits_0_and_writes_degraded_summary_and_outcome_on_tiktok_inbox_full(self):
        degraded_results = [
            {
                "game": "Career Flight",
                "yt_status": "Live Now",
                "yt_url": "https://youtube.com/shorts/abc123",
                "ig_status": "Live Now",
                "ig_url": "https://instagram.com/reel/xyz789",
                "tt_status": TIKTOK_INBOX_FULL_STATUS,
                "tt_url": "TikTok Creator Inbox is full (spam_risk_too_many_pending_share)",
            }
        ]
        self.assertFalse(has_pipeline_failures(degraded_results))
        self.assertTrue(has_pipeline_warnings(degraded_results))
        self.assertEqual(classify_failure_status(TIKTOK_INBOX_FULL_STATUS), "")
        self.assertEqual(classify_warning_status(TIKTOK_INBOX_FULL_STATUS), "tiktok_inbox_full")

        with tempfile.TemporaryDirectory() as tmpdir:
            outcome_path = os.path.join(tmpdir, "publisher_outcome.json")
            summary_path = os.path.join(tmpdir, "step_summary.md")
            with (
                patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": summary_path}, clear=False),
                patch(
                    "sys.argv",
                    [
                        "upload_daily_shorts.py",
                        "--mode",
                        "career_flight",
                        "--outcome-json",
                        outcome_path,
                    ],
                ),
                patch(
                    "scripts.upload_daily_shorts.process_all_games",
                    new=AsyncMock(return_value=degraded_results),
                ),
            ):
                result = upload_main()

            self.assertEqual(result, degraded_results)
            with open(outcome_path, encoding="utf-8") as f:
                payload = json.load(f)
            self.assertFalse(payload["has_failures"])
            self.assertTrue(payload["has_warnings"])
            self.assertEqual(payload["platforms"]["youtube"]["status"], "completed")
            self.assertEqual(payload["platforms"]["instagram"]["status"], "completed")
            self.assertEqual(payload["platforms"]["tiktok"]["status"], "skipped")
            self.assertEqual(payload["platforms"]["tiktok"]["raw_status"], TIKTOK_INBOX_FULL_STATUS)
            self.assertEqual(payload["platforms"]["tiktok"]["reason"], "tiktok_inbox_full")

            with open(summary_path, encoding="utf-8") as f:
                summary_text = f.read()
            self.assertIn("Daily Publisher Warnings (Degraded Run)", summary_text)
            self.assertIn("`tiktok_inbox_full`", summary_text)
            self.assertIn(TIKTOK_INBOX_FULL_STATUS, summary_text)

    def test_main_exits_1_and_writes_diagnostics_on_tiktok_audit_required(self):
        failing_results = [
            {
                "game": "Career Flight",
                "yt_status": "Live Now",
                "yt_url": "https://youtube.com/shorts/abc123",
                "ig_status": "Live Now",
                "ig_url": "https://instagram.com/reel/xyz789",
                "tt_status": TIKTOK_AUDIT_REQUIRED_STATUS,
                "tt_url": "TikTok failure: audit_required",
            }
        ]
        self.assertTrue(has_pipeline_failures(failing_results))
        self.assertEqual(classify_failure_status(TIKTOK_AUDIT_REQUIRED_STATUS), "audit_required")

        with tempfile.TemporaryDirectory() as tmpdir:
            outcome_path = os.path.join(tmpdir, "publisher_outcome.json")
            summary_path = os.path.join(tmpdir, "step_summary.md")
            with (
                patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": summary_path}, clear=False),
                patch(
                    "sys.argv",
                    [
                        "upload_daily_shorts.py",
                        "--mode",
                        "career_flight",
                        "--outcome-json",
                        outcome_path,
                    ],
                ),
                patch(
                    "scripts.upload_daily_shorts.process_all_games",
                    new=AsyncMock(return_value=failing_results),
                ),
            ):
                with self.assertRaises(SystemExit) as ctx:
                    upload_main()
            self.assertEqual(ctx.exception.code, 1)

            with open(outcome_path, encoding="utf-8") as f:
                payload = json.load(f)
            self.assertTrue(payload["has_failures"])
            self.assertEqual(payload["platforms"]["youtube"]["status"], "completed")
            self.assertEqual(payload["platforms"]["instagram"]["status"], "completed")
            self.assertEqual(payload["platforms"]["tiktok"]["status"], "failed")
            self.assertEqual(
                payload["platforms"]["tiktok"]["raw_status"], TIKTOK_AUDIT_REQUIRED_STATUS
            )
            self.assertEqual(payload["platforms"]["tiktok"]["classification"], "audit_required")

            with open(summary_path, encoding="utf-8") as f:
                summary_text = f.read()
            self.assertIn("Daily Publisher Failure Diagnostics", summary_text)
            self.assertIn("`audit_required`", summary_text)
            self.assertIn(TIKTOK_AUDIT_REQUIRED_STATUS, summary_text)


class TestThisAndThatWrappingAndAudio(unittest.TestCase):
    """Verifies day-361 modulo wrapping, invalid day guards, and countdown SFX cues."""

    @classmethod
    def setUpClass(cls):
        cls.df = pd.read_csv(os.path.join(BASE_DIR, "daily_this_and_that_games.csv"))

    def test_day_361_wraps_to_day_1(self):
        total = len(self.df)
        self.assertGreaterEqual(total, 360)

        row_1 = select_puzzle_row(self.df, 1)
        row_last = select_puzzle_row(self.df, total)
        row_wrapped = select_puzzle_row(self.df, total + 1)
        row_double = select_puzzle_row(self.df, total * 2)

        self.assertEqual(int(row_1["game_day"]), 1)
        self.assertEqual(int(row_last["game_day"]), total)
        self.assertEqual(int(row_wrapped["game_day"]), 1)
        self.assertEqual(row_wrapped["statement_a"], row_1["statement_a"])
        self.assertEqual(int(row_double["game_day"]), total)

    def test_invalid_game_day_and_empty_dataframe_rejected(self):
        for bad_day in (0, -1, -360, True):
            with self.subTest(bad_day=bad_day):
                with self.assertRaises(ValueError):
                    select_puzzle_row(self.df, bad_day)

        empty_df = self.df.iloc[0:0]
        with self.assertRaises(ValueError):
            select_puzzle_row(empty_df, 1)

    def test_countdown_sound_events_match_audio_sfx_and_produce_ticks(self):
        event_names = [name for name, _ in DEFAULT_SOUND_EVENTS]
        self.assertNotIn("tick", event_names)
        self.assertEqual(
            [name for name in event_names if name.startswith("tick_")],
            ["tick_3", "tick_2", "tick_1", "tick_go"],
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            with_ticks = os.path.join(tmpdir, "with_ticks.wav")
            without_ticks = os.path.join(tmpdir, "without_ticks.wav")
            build_audio_track(DEFAULT_SOUND_EVENTS, 9.5, with_ticks)
            build_audio_track(
                [(name, t) for name, t in DEFAULT_SOUND_EVENTS if not name.startswith("tick_")],
                9.5,
                without_ticks,
            )

            sr_a, data_a = wavfile.read(with_ticks)
            sr_b, data_b = wavfile.read(without_ticks)
            self.assertEqual(sr_a, sr_b)
            # Compare waveform in the 2.5s - 6.0s countdown window: ticks must alter the signal
            start_idx = int(2.5 * sr_a)
            end_idx = int(6.0 * sr_a)
            diff_energy = float(
                np.abs(
                    data_a[start_idx:end_idx].astype(np.float64)
                    - data_b[start_idx:end_idx].astype(np.float64)
                ).sum()
            )
            self.assertGreater(
                diff_energy,
                0.0,
                "Countdown tick cues must be synthesized into the audio track",
            )


class TestDailyShortsWorkflowGuards(unittest.TestCase):
    """Verifies CI workflow guards in .github/workflows/daily_shorts_reels.yml."""

    @classmethod
    def setUpClass(cls):
        wf_path = os.path.join(BASE_DIR, ".github", "workflows", "daily_shorts_reels.yml")
        with open(wf_path, encoding="utf-8") as f:
            cls.workflow_text = f.read()

    def test_tiktok_verify_does_not_swallow_errors(self):
        self.assertIn(
            "python3 scripts/tiktok_uploader.py --verify --require-direct-post", self.workflow_text
        )
        self.assertNotIn("tiktok_uploader.py --verify || true", self.workflow_text)
        self.assertIn('TT_HEALTH="DEGRADED (Audit Required)"', self.workflow_text)
        self.assertIn('TT_CLASS="audit_required"', self.workflow_text)
        self.assertIn("::warning title=TikTok Direct Post Audit Required::", self.workflow_text)
        self.assertNotIn("PASS (Inbox Fallback)", self.workflow_text)
        self.assertIn(
            'python3 scripts/tiktok_uploader.py --reach-summary --step-summary "$GITHUB_STEP_SUMMARY"',
            self.workflow_text,
        )

    def test_auto_reply_step_is_gated_on_dry_run(self):
        marker = "- name: Auto-Reply to Correct Answers on Recent Reels"
        idx = self.workflow_text.find(marker)
        self.assertNotEqual(idx, -1, "Auto-Reply step must exist in daily_shorts_reels.yml")
        next_step_idx = self.workflow_text.find("\n      - name:", idx + len(marker))
        step_block = (
            self.workflow_text[idx:next_step_idx]
            if next_step_idx != -1
            else self.workflow_text[idx:]
        )
        self.assertIn("steps.resolve-slot.outputs.dry_run != 'true'", step_block)
        self.assertIn("steps.slot-guard.outputs.skip != 'true'", step_block)
        self.assertIn("steps.window-guard.outputs.skip != 'true'", step_block)
        self.assertIn("steps.record-slot.outputs.instagram_succeeded == 'true'", step_block)
        self.assertIn("scripts/auto_reply_comments.py", step_block)

    def test_publisher_step_exports_ci_diagnostics_dir_and_timeout_headroom(self):
        self.assertIn("timeout-minutes: 25", self.workflow_text)
        self.assertIn('CI_DIAGNOSTICS_DIR: "${{ runner.temp }}/ci_diagnostics"', self.workflow_text)

    def test_early_slot_gate_and_always_guards_in_daily_shorts_workflow(self):
        window_guard_idx = self.workflow_text.index("- name: Check Publish Window")
        slot_guard_idx = self.workflow_text.index("- name: Check Publishing Slot Ledger")
        self.assertLess(
            window_guard_idx,
            slot_guard_idx,
            "Check Publish Window must run before Check Publishing Slot Ledger",
        )
        for heavy_step in (
            "- name: Set up FFmpeg",
            "- name: Install Python dependencies",
            "- name: Set up Playwright Chromium",
            "- name: Set up Node.js for Remotion Video Engine",
            "- name: Install Video Engine Dependencies",
        ):
            self.assertLess(
                slot_guard_idx,
                self.workflow_text.index(heavy_step),
                f"{heavy_step} must run after Check Publishing Slot Ledger",
            )
        self.assertIn(
            "if: always() && steps.window-guard.outputs.skip != 'true' && "
            "steps.slot-guard.outputs.skip != 'true' && "
            "steps.resolve-slot.outputs.dry_run != 'true' && "
            "steps.publish-shorts.outcome != 'skipped'",
            self.workflow_text,
        )
        self.assertGreaterEqual(
            self.workflow_text.count(
                "if: always() && steps.window-guard.outputs.skip != 'true' && "
                "steps.slot-guard.outputs.skip != 'true'"
            ),
            2,
        )


if __name__ == "__main__":
    unittest.main()

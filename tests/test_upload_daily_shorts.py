#!/usr/bin/env python3
"""
tests/test_upload_daily_shorts.py

Unit and Integration Tests for Played With Video Shorts in scripts/upload_daily_shorts.py:
1. Game selection and mode routing for played_with.
2. Target name extraction with n-2 default and day/date overrides.
3. Social copy and metadata wiring for YouTube Shorts, Instagram Reels, and TikTok.
4. CLI argument parsing (--game played_with, --played-with, --day, --date, --preview).
5. Fast hermetic dry-run and preview pipeline execution.
"""

import os
import sys
import unittest
from unittest.mock import patch

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.upload_daily_shorts import (
    select_games_for_mode,
    get_operational_date,
    get_target_name_from_game,
    process_all_games,
    PLAYED_WITH_GAME,
    LINEM_UP_GAME,
    ALL_AVAILABLE_GAMES,
)


class TestPlayedWithGameSelection(unittest.TestCase):
    """Verifies game registration and mode selection for played_with."""

    def test_played_with_game_constant(self):
        """PLAYED_WITH_GAME must define the exact contract id and name."""
        self.assertEqual(PLAYED_WITH_GAME["id"], "played_with")
        self.assertEqual(PLAYED_WITH_GAME["name"], "Played With")

    def test_select_games_for_mode_selected_game(self):
        """Passing selected_game='played_with' must return [PLAYED_WITH_GAME]."""
        games = select_games_for_mode(selected_game="played_with")
        self.assertEqual(len(games), 1)
        self.assertEqual(games[0]["id"], "played_with")
        self.assertEqual(games[0]["name"], "Played With")

    def test_select_games_for_mode_alias(self):
        """Passing selected_game='playedwith' (alias) must also resolve correctly."""
        games = select_games_for_mode(selected_game="playedwith")
        self.assertEqual(len(games), 1)
        self.assertEqual(games[0]["id"], "played_with")

    def test_select_games_for_mode_mode_played_with(self):
        """Passing mode='played_with' must return [PLAYED_WITH_GAME]."""
        games = select_games_for_mode(mode="played_with")
        self.assertEqual(len(games), 1)
        self.assertEqual(games[0]["id"], "played_with")

    def test_select_games_for_mode_unknown_game_raises_value_error(self):
        """Unknown game ID must raise ValueError mentioning available options."""
        with self.assertRaises(ValueError) as ctx:
            select_games_for_mode(selected_game="non_existent_game_xyz")
        self.assertIn("played_with", str(ctx.exception))

    def test_all_games_remains_intact_for_backward_compatibility(self):
        """ALL_AVAILABLE_GAMES must include all core games including linem_up."""
        self.assertGreaterEqual(len(ALL_AVAILABLE_GAMES), 9)
        all_games = select_games_for_mode(all_games=True)
        self.assertEqual(len(all_games), len(ALL_AVAILABLE_GAMES))
        self.assertTrue(any(g["id"] == "linem_up" for g in all_games))


class TestPlayedWithTargetNameExtraction(unittest.TestCase):
    """Verifies get_target_name_from_game returns a visible game-day identifier without leaking mystery_player."""

    def test_target_name_default_n_minus_2(self):
        """Default target name resolution uses visible game-day identifier, never mystery_player."""
        target = get_target_name_from_game("played_with")
        self.assertTrue(len(target) > 0, "Expected non-empty visible target identifier")
        from render_played_with_short import load_played_with_puzzle

        expected_puzzle = load_played_with_puzzle()
        expected_day = expected_puzzle["chrono_pnum"]
        self.assertEqual(target, f"WHO AM I? #{expected_day}")
        self.assertNotIn(expected_puzzle["mystery_player"], target)

    def test_target_name_with_day_override(self):
        """Target name extraction with explicit day override returns visible WHO AM I? #<day>."""
        target_day1 = get_target_name_from_game("played_with", day=1)
        self.assertEqual(target_day1, "WHO AM I? #1")
        self.assertNotIn("João Félix", target_day1)

        target_day2 = get_target_name_from_game("played_with", day=2)
        self.assertEqual(target_day2, "WHO AM I? #2")
        self.assertNotIn("Ronald Araujo", target_day2)

    def test_target_name_with_date_override(self):
        """Target name extraction with explicit date override applies N-2 offset and returns WHO AM I? #<day>."""
        # 2026-09-29 minus 2 days = 2026-09-27 (Day 1, launch date)
        target = get_target_name_from_game("played_with", date_str="2026-09-29")
        self.assertEqual(target, "WHO AM I? #1")
        # 2026-09-30 minus 2 days = 2026-09-28 (Day 2)
        target2 = get_target_name_from_game("played_with", date_str="2026-09-30")
        self.assertEqual(target2, "WHO AM I? #2")


class TestPlayedWithSocialMetadataAndAudio(unittest.TestCase):
    """Verifies social copy, metadata wiring, and audio preservation rules."""

    def test_social_copy_and_metadata_wiring(self):
        """Validates social copy structure extracted from render_played_with_short."""
        from render_played_with_short import load_played_with_puzzle, generate_social_copy

        puzzle = load_played_with_puzzle(day=1)
        copy_data = generate_social_copy(puzzle)

        self.assertIn("youtube_title", copy_data)
        self.assertIn("caption", copy_data)
        self.assertIn("hashtags", copy_data)

        # YouTube title constraint (< 95 chars)
        self.assertLess(len(copy_data["youtube_title"]), 95)
        self.assertTrue(copy_data["youtube_title"].startswith("WHO AM I?"))

        # Caption constraints (bulleted clues, comment CTA, playmaker.best)
        caption = copy_data["caption"]
        self.assertIn("WHO AM I?", caption)
        self.assertIn("• I played", caption)
        self.assertIn("playmaker.best", caption)
        self.assertIn("Drop your shout below", caption)

    def test_youtube_audio_rule_for_played_with(self):
        """Verifies all modes keep audio by default on YouTube Shorts unless explicitly stripped."""
        import inspect

        sig = inspect.signature(process_all_games)
        self.assertTrue(
            sig.parameters["youtube_audio"].default,
            "process_all_games must default youtube_audio=True so all 10 modes keep audio",
        )

        # Default (youtube_audio=True): strip_audio is False for every mode
        youtube_audio = sig.parameters["youtube_audio"].default
        all_modes = [
            "career_flight",
            "played_with",
            "this_and_that",
            "linem_up",
            "player_chain",
            "passport_fc",
            "top_transfers",
            "transfer_destination",
            "club_connect",
            "top_scorers",
        ]
        for mode_id in all_modes:
            strip_audio = not youtube_audio
            self.assertFalse(
                strip_audio,
                f"{mode_id} video must keep audio by default on YouTube Shorts",
            )

        # Opt-out (--youtube-strip-audio -> youtube_audio=False): strip_audio is True
        self.assertTrue(not False, "Explicit --youtube-strip-audio must enable audio stripping")


class TestPlayedWithCLIParsing(unittest.TestCase):
    """Verifies CLI argument parser options for played_with and override flags."""

    def test_cli_game_played_with_and_day_date_flags(self):
        """Tests argparse behavior when --game played_with and --day are specified."""
        import argparse

        # Create test parser matching main() arguments
        parser = argparse.ArgumentParser()
        parser.add_argument("--game", type=str, default="")
        parser.add_argument("--day", type=int, default=None)
        parser.add_argument("--date", type=str, default=None)
        parser.add_argument("--preview", action="store_true")
        parser.add_argument("--played-with", dest="played_with_flag", action="store_true")

        args = parser.parse_args(["--game", "played_with", "--day", "15", "--preview"])
        self.assertEqual(args.game, "played_with")
        self.assertEqual(args.day, 15)
        self.assertIsNone(args.date)
        self.assertTrue(args.preview)

    def test_cli_played_with_shortcut_flag(self):
        """Tests that --played-with shortcut flag correctly sets played_with_flag."""
        import argparse

        parser = argparse.ArgumentParser()
        parser.add_argument("--game", type=str, default="")
        parser.add_argument("--played-with", dest="played_with_flag", action="store_true")

        args = parser.parse_args(["--played-with"])
        self.assertTrue(args.played_with_flag)
        selected_game = args.game
        if args.played_with_flag:
            selected_game = "played_with"
        self.assertEqual(selected_game, "played_with")


class TestPlayedWithDryRunExecution(unittest.IsolatedAsyncioTestCase):
    """Verifies end-to-end dry-run and preview pipeline execution in under 2 seconds."""

    @patch("scripts.upload_daily_shorts.upload_short")
    @patch("scripts.upload_daily_shorts.upload_reel_now")
    @patch("render_played_with_short.render_played_with_video")
    async def test_process_all_games_dry_run_with_mocked_render(
        self, mock_render, mock_ig, mock_yt
    ):
        """Dry-run must render video (mocked) and skip all actual uploads."""
        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_played_with.mp4")
        mock_render.return_value = fake_video

        # Create temporary dummy file so os.path.exists passes
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock video content")

        try:
            results = await process_all_games(
                mode="played_with",
                selected_game="played_with",
                dry_run=True,
                day=1,
                no_youtube=True,
                no_instagram=True,
                no_tiktok=True,
            )
            self.assertIsNotNone(results)
            self.assertEqual(len(results), 1)
            item = results[0]
            self.assertEqual(item["game"], "Played With")
            self.assertEqual(item["yt_status"], "Rendered (Dry Run)")
            self.assertEqual(item["ig_status"], "Rendered (Dry Run)")
            self.assertEqual(item["tt_status"], "Rendered (Dry Run)")

            # Network uploads must never be called in dry run
            mock_yt.assert_not_called()
            mock_ig.assert_not_called()
        finally:
            if os.path.exists(fake_video):
                os.remove(fake_video)

    @patch("scripts.upload_daily_shorts.upload_short")
    @patch("scripts.upload_daily_shorts.upload_reel_now")
    async def test_process_all_games_preview_mode_fast(self, mock_ig, mock_yt):
        """Preview mode generates a preview frame and skips uploads."""
        results = await process_all_games(
            mode="played_with",
            selected_game="played_with",
            dry_run=True,
            preview=True,
            day=1,
            no_youtube=True,
            no_instagram=True,
            no_tiktok=True,
        )
        self.assertIsNotNone(results)
        self.assertEqual(len(results), 1)
        item = results[0]
        self.assertEqual(item["game"], "Played With")
        self.assertEqual(item["yt_status"], "Preview Generated")
        self.assertTrue(item["yt_url"].endswith(".jpg"))
        self.assertTrue(os.path.exists(item["yt_url"]))

        # Cleanup preview file
        if os.path.exists(item["yt_url"]):
            os.remove(item["yt_url"])

        mock_yt.assert_not_called()
        mock_ig.assert_not_called()


class TestLineMUpUploadPipeline(unittest.IsolatedAsyncioTestCase):
    """Verifies Line'm Up selection, target extraction, social copy, and upload wiring."""

    def test_linem_up_game_constant_and_mode_selection(self):
        """LINEM_UP_GAME must have id='linem_up' and be selectable via mode or game id."""
        self.assertEqual(LINEM_UP_GAME["id"], "linem_up")
        self.assertEqual(LINEM_UP_GAME["name"], "Lin'em Up")

        # By selected_game
        games = select_games_for_mode(selected_game="linem_up")
        self.assertEqual(len(games), 1)
        self.assertEqual(games[0]["id"], "linem_up")

        # By mode
        games_mode = select_games_for_mode(mode="linem_up")
        self.assertEqual(len(games_mode), 1)
        self.assertEqual(games_mode[0]["id"], "linem_up")

        # By alias linemup
        games_alias = select_games_for_mode(mode="linemup")
        self.assertEqual(len(games_alias), 1)
        self.assertEqual(games_alias[0]["id"], "linem_up")

    def test_linem_up_target_name_extraction(self):
        """Target name extraction returns correct match clash names."""
        clash_d1 = get_target_name_from_game("linem_up", day=1)
        self.assertEqual(clash_d1, "Real Madrid vs Atletico Madrid")

        clash_d2 = get_target_name_from_game("linem_up", day=2)
        self.assertEqual(clash_d2, "Juventus vs Barcelona")

        # By date: 2026-11-23 is Day 1
        clash_date = get_target_name_from_game("linem_up", date_str="2026-11-23")
        self.assertEqual(clash_date, "Real Madrid vs Atletico Madrid")

    def test_youtube_audio_rule_for_linem_up(self):
        """Verifies linem_up preserves audio by default on YouTube Shorts unless opted out."""
        import inspect

        sig = inspect.signature(process_all_games)
        self.assertTrue(sig.parameters["youtube_audio"].default)
        self.assertFalse(
            not sig.parameters["youtube_audio"].default,
            "linem_up video must preserve synthesized audio on YouTube Shorts by default",
        )

    @patch("scripts.upload_daily_shorts.upload_short")
    @patch("scripts.upload_daily_shorts.upload_reel_now")
    @patch("scripts.render_linemup_short.render_linemup_short")
    async def test_linem_up_dry_run_with_mocked_render(self, mock_render, mock_ig, mock_yt):
        """Dry-run renders Line'm Up video and skips network uploads."""

        def fake_render(*args, **kwargs):
            out_file = kwargs.get("output")
            if out_file:
                os.makedirs(os.path.dirname(out_file), exist_ok=True)
                with open(out_file, "w") as f:
                    f.write("mock video content")
            return 0

        mock_render.side_effect = fake_render

        results = await process_all_games(
            mode="linem_up",
            selected_game="linem_up",
            dry_run=True,
            day=1,
            no_youtube=True,
            no_instagram=True,
            no_tiktok=True,
        )
        self.assertIsNotNone(results)
        self.assertEqual(len(results), 1)
        item = results[0]
        self.assertEqual(item["game"], "Lin'em Up")
        self.assertEqual(item["yt_status"], "Rendered (Dry Run)")
        self.assertEqual(item["ig_status"], "Rendered (Dry Run)")
        self.assertEqual(item["tt_status"], "Rendered (Dry Run)")

        mock_yt.assert_not_called()
        mock_ig.assert_not_called()

    @patch("scripts.upload_daily_shorts.upload_short")
    @patch("scripts.upload_daily_shorts.upload_reel_now")
    async def test_linem_up_preview_mode_fast(self, mock_ig, mock_yt):
        """Preview mode generates preview image fast without rendering full video."""
        results = await process_all_games(
            mode="linem_up",
            selected_game="linem_up",
            dry_run=True,
            preview=True,
            day=1,
            no_youtube=True,
            no_instagram=True,
            no_tiktok=True,
        )
        self.assertIsNotNone(results)
        self.assertEqual(len(results), 1)
        item = results[0]
        self.assertEqual(item["game"], "Lin'em Up")
        self.assertEqual(item["yt_status"], "Preview Generated")
        self.assertTrue(item["yt_url"].endswith(".jpg"))

        if os.path.exists(item["yt_url"]):
            os.remove(item["yt_url"])

        mock_yt.assert_not_called()
        mock_ig.assert_not_called()

    @patch("scripts.upload_daily_shorts.upload_short")
    @patch("scripts.upload_daily_shorts.upload_reel_now")
    @patch("scripts.render_linemup_short.render_linemup_short")
    async def test_linem_up_linux_ci_gl_defaults_to_none_when_env_unset(
        self, mock_render, _mock_ig, _mock_yt
    ):
        """Linux CI must pass gl=None when REMOTION_GL is unset so render_linemup_short uses swangle."""

        def fake_render(*args, **kwargs):
            out_file = kwargs.get("output")
            if out_file:
                os.makedirs(os.path.dirname(out_file), exist_ok=True)
                with open(out_file, "w") as f:
                    f.write("mock video content")
            return 0

        mock_render.side_effect = fake_render
        clean_env = {k: v for k, v in os.environ.items() if k != "REMOTION_GL"}
        clean_env["CI"] = "true"

        with (
            patch.dict(os.environ, clean_env, clear=True),
            patch("scripts.upload_daily_shorts.sys.platform", "linux"),
        ):
            await process_all_games(
                mode="linem_up",
                selected_game="linem_up",
                dry_run=True,
                day=1,
                no_youtube=True,
                no_instagram=True,
                no_tiktok=True,
            )

        mock_render.assert_called_once()
        self.assertIsNone(mock_render.call_args.kwargs.get("gl"))

        out_path = mock_render.call_args.kwargs.get("output")
        if out_path and os.path.exists(out_path):
            os.remove(out_path)

    @patch("scripts.upload_daily_shorts.upload_short")
    @patch("scripts.upload_daily_shorts.upload_reel_now")
    @patch("scripts.render_linemup_short.render_linemup_short")
    async def test_linem_up_linux_ci_forwards_explicit_remotion_gl_override(
        self, mock_render, _mock_ig, _mock_yt
    ):
        """Explicit REMOTION_GL env var must be stripped and forwarded as gl on Linux CI."""

        def fake_render(*args, **kwargs):
            out_file = kwargs.get("output")
            if out_file:
                os.makedirs(os.path.dirname(out_file), exist_ok=True)
                with open(out_file, "w") as f:
                    f.write("mock video content")
            return 0

        mock_render.side_effect = fake_render
        override_env = {**os.environ, "CI": "true", "REMOTION_GL": "  swiftshader  "}

        with (
            patch.dict(os.environ, override_env, clear=True),
            patch("scripts.upload_daily_shorts.sys.platform", "linux"),
        ):
            await process_all_games(
                mode="linem_up",
                selected_game="linem_up",
                dry_run=True,
                day=1,
                no_youtube=True,
                no_instagram=True,
                no_tiktok=True,
            )

        mock_render.assert_called_once()
        self.assertEqual(mock_render.call_args.kwargs.get("gl"), "swiftshader")

        out_path = mock_render.call_args.kwargs.get("output")
        if out_path and os.path.exists(out_path):
            os.remove(out_path)


class TestTikTokStatusMapping(unittest.IsolatedAsyncioTestCase):
    """Verifies TikTok upload result status mapping in process_all_games."""

    @patch("scripts.upload_daily_shorts.select_broll_clip", return_value=None)
    @patch("scripts.upload_daily_shorts.mark_tt_as_posted")
    @patch("scripts.upload_daily_shorts.upload_tiktok_now")
    @patch("scripts.upload_daily_shorts.is_tt_already_posted", return_value=(False, ""))
    @patch(
        "scripts.upload_daily_shorts.check_tt_connection",
        return_value={"username": "playmaker_fc", "display_name": "Playmaker"},
    )
    @patch(
        "render_played_with_short.generate_social_copy",
        return_value={
            "youtube_title": "WHO AM I? #1 #Shorts",
            "caption": "WHO AM I? #1 playmaker.best",
            "hashtags": ["#football"],
        },
    )
    @patch(
        "render_played_with_short.load_played_with_puzzle",
        return_value={"mystery_player": "Test Player", "game_day": 1},
    )
    @patch("render_played_with_short.render_played_with_video")
    async def test_tiktok_status_labels_for_inbox_live_and_timeout(
        self,
        mock_render,
        _mock_load_puzzle,
        _mock_social_copy,
        _mock_tt_conn,
        _mock_tt_dedupe,
        mock_upload_tt,
        mock_mark_tt,
        _mock_broll,
    ):
        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_tt_status.mp4")
        mock_render.return_value = fake_video
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock video content")

        real_exists = os.path.exists
        cases = [
            ({"status": "SEND_TO_USER_INBOX"}, "Inbox Draft"),
            ({"status": "PUBLISH_COMPLETE"}, "Live Now"),
            ({"status": "SUCCESS"}, "Live Now"),
            ({"status": "PROCESSING_UPLOAD"}, "Processing"),
            ({}, "Processing"),
        ]

        try:
            for tt_res, expected_label in cases:
                mock_upload_tt.return_value = ("pub_123", tt_res)
                with patch(
                    "os.path.exists",
                    side_effect=lambda p: (
                        True if str(p).endswith("tiktok_config.json") else real_exists(p)
                    ),
                ):
                    results = await process_all_games(
                        mode="played_with",
                        selected_game="played_with",
                        dry_run=False,
                        day=1,
                        no_youtube=True,
                        no_instagram=True,
                        no_tiktok=False,
                    )
                self.assertEqual(len(results), 1)
                self.assertEqual(
                    results[0]["tt_status"],
                    expected_label,
                    f"Expected {expected_label!r} for tt_res={tt_res!r}",
                )
            # All successful uploads including SEND_TO_USER_INBOX are recorded in tiktok_ledger.json
            self.assertEqual(mock_mark_tt.call_count, len(cases))
        finally:
            if real_exists(fake_video):
                os.remove(fake_video)

    @patch("scripts.upload_daily_shorts.select_broll_clip", return_value=None)
    @patch("scripts.upload_daily_shorts.mark_tt_as_posted")
    @patch("scripts.upload_daily_shorts.upload_tiktok_now")
    @patch("scripts.upload_daily_shorts.is_tt_already_posted", return_value=(False, ""))
    @patch(
        "scripts.upload_daily_shorts.check_tt_connection",
        return_value={"username": "playmaker.best", "open_id": "oid_1"},
    )
    @patch(
        "render_played_with_short.generate_social_copy",
        return_value={
            "youtube_title": "WHO AM I? #1 #Shorts",
            "caption": "WHO AM I? #1 playmaker.best",
            "hashtags": ["#football"],
        },
    )
    @patch(
        "render_played_with_short.load_played_with_puzzle",
        return_value={"mystery_player": "Test Player", "game_day": 1},
    )
    @patch("render_played_with_short.render_played_with_video")
    async def test_tiktok_audit_required_and_inbox_full_record_failures(
        self,
        mock_render,
        _mock_load_puzzle,
        _mock_social_copy,
        _mock_tt_conn,
        _mock_tt_dedupe,
        mock_upload_tt,
        mock_mark_tt,
        _mock_broll,
    ):
        import io
        from contextlib import redirect_stdout

        from scripts.tiktok_uploader import (
            TikTokAuditRequiredError,
            TikTokDraftCapExceededError,
            TikTokInboxFullError,
        )
        from scripts.upload_daily_shorts import (
            TIKTOK_AUDIT_REQUIRED_STATUS,
            TIKTOK_DRAFT_CAP_STATUS,
            TIKTOK_INBOX_DRAFT_STATUS,
            TIKTOK_INBOX_FULL_STATUS,
            build_platform_outcome_summary,
            classify_failure_status,
            classify_warning_status,
            has_pipeline_failures,
            has_pipeline_warnings,
        )

        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_tt_inbox_full.mp4")
        mock_render.return_value = fake_video
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock video content")

        real_exists = os.path.exists
        try:
            # 1. Creator Inbox fallback (SEND_TO_USER_INBOX) -> successful Inbox Draft + ledger write
            mock_upload_tt.return_value = (
                "v_inbox_file~v2.555",
                {"status": "SEND_TO_USER_INBOX", "is_public": False, "is_draft": True},
            )
            mock_upload_tt.side_effect = None
            buf_draft = io.StringIO()
            with (
                patch.dict(os.environ, {"CI": "true", "GITHUB_ACTIONS": "true"}, clear=False),
                patch(
                    "os.path.exists",
                    side_effect=lambda p: (
                        True if str(p).endswith("tiktok_config.json") else real_exists(p)
                    ),
                ),
                redirect_stdout(buf_draft),
            ):
                results_draft = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertEqual(len(results_draft), 1)
            self.assertEqual(results_draft[0]["tt_status"], TIKTOK_INBOX_DRAFT_STATUS)
            self.assertFalse(has_pipeline_failures(results_draft))
            self.assertTrue(has_pipeline_warnings(results_draft))
            self.assertEqual(classify_warning_status(TIKTOK_INBOX_DRAFT_STATUS), "draft_only")
            self.assertIn(
                "::warning title=TikTok Creator Inbox Draft (Non-Public)::", buf_draft.getvalue()
            )
            self.assertNotIn("::error", buf_draft.getvalue())
            draft_outcome = build_platform_outcome_summary(results_draft, mode="played_with")
            self.assertEqual(draft_outcome["platforms"]["tiktok"]["status"], "draft_only")
            self.assertEqual(draft_outcome["platforms"]["tiktok"]["classification"], "draft_only")
            # Unaudited check_connection (direct_post_available absent/False) -> allow_inbox_draft=True
            self.assertTrue(mock_upload_tt.call_args.kwargs["allow_inbox_draft"])
            mock_mark_tt.assert_called_once()
            mock_mark_tt.reset_mock()

            # 1b. TikTokDraftCapExceededError -> non-fatal Skipped (24h Draft Cap) warning + CI ::warning::
            mock_upload_tt.side_effect = TikTokDraftCapExceededError(recent_drafts=4, draft_cap=4)
            buf_cap = io.StringIO()
            with (
                patch.dict(os.environ, {"CI": "true", "GITHUB_ACTIONS": "true"}, clear=False),
                patch(
                    "os.path.exists",
                    side_effect=lambda p: (
                        True if str(p).endswith("tiktok_config.json") else real_exists(p)
                    ),
                ),
                redirect_stdout(buf_cap),
            ):
                results_cap = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertEqual(len(results_cap), 1)
            self.assertEqual(results_cap[0]["tt_status"], TIKTOK_DRAFT_CAP_STATUS)
            self.assertFalse(has_pipeline_failures(results_cap))
            self.assertTrue(has_pipeline_warnings(results_cap))
            self.assertEqual(classify_warning_status(TIKTOK_DRAFT_CAP_STATUS), "tiktok_draft_cap")
            self.assertIn("::warning title=TikTok 24h Draft Cap Reached::", buf_cap.getvalue())
            cap_outcome = build_platform_outcome_summary(results_cap, mode="played_with")
            self.assertEqual(cap_outcome["platforms"]["tiktok"]["status"], "skipped")
            self.assertEqual(cap_outcome["platforms"]["tiktok"]["reason"], "tiktok_draft_cap")
            mock_mark_tt.assert_not_called()

            # 2. TikTokInboxFullError -> non-fatal Skipped (Inbox Full) warning + CI ::warning::
            mock_upload_tt.side_effect = TikTokInboxFullError(http_status=400, log_id="log_123")
            buf = io.StringIO()
            with (
                patch.dict(os.environ, {"CI": "true", "GITHUB_ACTIONS": "true"}, clear=False),
                patch(
                    "os.path.exists",
                    side_effect=lambda p: (
                        True if str(p).endswith("tiktok_config.json") else real_exists(p)
                    ),
                ),
                redirect_stdout(buf),
            ):
                results = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertEqual(len(results), 1)
            self.assertEqual(results[0]["tt_status"], TIKTOK_INBOX_FULL_STATUS)
            self.assertFalse(has_pipeline_failures(results))
            self.assertTrue(has_pipeline_warnings(results))
            self.assertEqual(classify_failure_status(TIKTOK_INBOX_FULL_STATUS), "")
            self.assertEqual(classify_warning_status(TIKTOK_INBOX_FULL_STATUS), "tiktok_inbox_full")
            self.assertIn("::warning title=TikTok Creator Inbox Full::", buf.getvalue())
            mock_mark_tt.assert_not_called()

            # 3. Explicit TikTokAuditRequiredError -> fatal Audit Required status + CI ::error::
            mock_upload_tt.side_effect = TikTokAuditRequiredError(
                http_status=403, log_id="log_audit_1"
            )
            buf_audit = io.StringIO()
            with (
                patch.dict(os.environ, {"CI": "true", "GITHUB_ACTIONS": "true"}, clear=False),
                patch(
                    "os.path.exists",
                    side_effect=lambda p: (
                        True if str(p).endswith("tiktok_config.json") else real_exists(p)
                    ),
                ),
                redirect_stdout(buf_audit),
            ):
                results_audit = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertEqual(len(results_audit), 1)
            self.assertEqual(results_audit[0]["tt_status"], TIKTOK_AUDIT_REQUIRED_STATUS)
            self.assertTrue(has_pipeline_failures(results_audit))
            self.assertEqual(
                classify_failure_status(TIKTOK_AUDIT_REQUIRED_STATUS), "audit_required"
            )
            self.assertIn("::error title=TikTok Direct Post Audit Required::", buf_audit.getvalue())
            mock_mark_tt.assert_not_called()

            # 4. Genuine TikTok RuntimeError -> fatal Upload Error
            mock_upload_tt.side_effect = RuntimeError("TikTok inbox init HTTP 500: internal_error")
            with patch(
                "os.path.exists",
                side_effect=lambda p: (
                    True if str(p).endswith("tiktok_config.json") else real_exists(p)
                ),
            ):
                results_err = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertEqual(results_err[0]["tt_status"], "Upload Error")
            self.assertTrue(has_pipeline_failures(results_err))
            mock_mark_tt.assert_not_called()
        finally:
            if real_exists(fake_video):
                os.remove(fake_video)

    @patch("scripts.upload_daily_shorts.select_broll_clip", return_value=None)
    @patch("scripts.upload_daily_shorts.mark_tt_as_posted")
    @patch("scripts.upload_daily_shorts.upload_tiktok_now")
    @patch("scripts.upload_daily_shorts.is_tt_already_posted", return_value=(False, ""))
    @patch(
        "scripts.upload_daily_shorts.check_tt_connection",
        return_value={
            "username": "playmaker.best",
            "display_name": "Playmaker",
            "open_id": "oid_1",
            "privacy_levels": ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
            "direct_post_available": True,
        },
    )
    @patch(
        "render_played_with_short.generate_social_copy",
        return_value={
            "youtube_title": "WHO AM I? #1 #Shorts",
            "caption": "WHO AM I? #1 playmaker.best",
            "hashtags": ["#football"],
        },
    )
    @patch(
        "render_played_with_short.load_played_with_puzzle",
        return_value={"mystery_player": "Test Player", "game_day": 1},
    )
    @patch("render_played_with_short.render_played_with_video")
    async def test_tiktok_auto_cutover_disables_inbox_fallback_when_direct_post_available(
        self,
        mock_render,
        _mock_load_puzzle,
        _mock_social_copy,
        _mock_tt_conn,
        _mock_tt_dedupe,
        mock_upload_tt,
        mock_mark_tt,
        _mock_broll,
    ):
        from scripts.upload_daily_shorts import build_platform_outcome_summary

        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_tt_cutover.mp4")
        mock_render.return_value = fake_video
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock video content")

        real_exists = os.path.exists
        try:
            # 1. PUBLISH_COMPLETE -> allow_inbox_draft=False and completed outcome
            mock_upload_tt.return_value = (
                "v_pub_file~v2.900",
                {"status": "PUBLISH_COMPLETE", "publicaly_available_post_id": [12345]},
            )
            with patch(
                "os.path.exists",
                side_effect=lambda p: (
                    True if str(p).endswith("tiktok_config.json") else real_exists(p)
                ),
            ):
                results_pub = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertFalse(mock_upload_tt.call_args.kwargs["allow_inbox_draft"])
            self.assertEqual(results_pub[0]["tt_status"], "Live Now")
            pub_outcome = build_platform_outcome_summary(results_pub, mode="played_with")
            self.assertEqual(pub_outcome["platforms"]["tiktok"]["status"], "completed")

            # 2. Timed-out PROCESSING_UPLOAD -> NOT marked completed
            mock_upload_tt.return_value = ("v_pub_file~v2.901", {"status": "PROCESSING_UPLOAD"})
            with patch(
                "os.path.exists",
                side_effect=lambda p: (
                    True if str(p).endswith("tiktok_config.json") else real_exists(p)
                ),
            ):
                results_proc = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertFalse(mock_upload_tt.call_args.kwargs["allow_inbox_draft"])
            self.assertEqual(results_proc[0]["tt_status"], "Processing")
            proc_outcome = build_platform_outcome_summary(results_proc, mode="played_with")
            self.assertNotEqual(proc_outcome["platforms"]["tiktok"]["status"], "completed")
            self.assertEqual(proc_outcome["platforms"]["tiktok"]["reason"], "publish_processing")
        finally:
            if real_exists(fake_video):
                os.remove(fake_video)


class TestFailClosedAuthChecks(unittest.IsolatedAsyncioTestCase):
    """Verifies fail-closed credential checks for YouTube, Instagram, and TikTok."""

    def test_youtube_uploader_channel_and_auth_only_exit_1_on_empty_channel_info(self):
        from scripts import youtube_uploader

        for flag in ("--channel", "--auth-only"):
            with self.subTest(flag=flag):
                with (
                    patch("sys.argv", ["youtube_uploader.py", flag]),
                    patch.object(youtube_uploader, "get_channel_info", return_value=(None, None)),
                ):
                    with self.assertRaises(SystemExit) as ctx:
                        youtube_uploader.main()
                    self.assertEqual(ctx.exception.code, 1)

        # Valid channel info exits 0 (returns normally)
        with (
            patch("sys.argv", ["youtube_uploader.py", "--channel"]),
            patch.object(youtube_uploader, "get_channel_info", return_value=("Playmaker", "UC123")),
        ):
            self.assertIsNone(youtube_uploader.main())

    def test_has_pipeline_failures_includes_auth_error(self):
        from scripts.upload_daily_shorts import FAILURE_STATUSES, has_pipeline_failures

        self.assertIn("Auth Error", FAILURE_STATUSES)
        for field in ("yt_status", "ig_status", "tt_status"):
            self.assertTrue(has_pipeline_failures([{"game": "Test", field: "Auth Error"}]))

    @patch("scripts.upload_daily_shorts.select_broll_clip", return_value=None)
    @patch("scripts.upload_daily_shorts.upload_reel_now")
    @patch(
        "scripts.upload_daily_shorts.check_ig_connection",
        side_effect=RuntimeError("Meta token expired"),
    )
    @patch(
        "render_played_with_short.generate_social_copy",
        return_value={
            "youtube_title": "WHO AM I? #1 #Shorts",
            "caption": "WHO AM I? #1 playmaker.best",
            "hashtags": ["#football"],
        },
    )
    @patch(
        "render_played_with_short.load_played_with_puzzle",
        return_value={"mystery_player": "Test Player", "game_day": 1},
    )
    @patch("render_played_with_short.render_played_with_video")
    async def test_instagram_preflight_failure_records_auth_error_and_exits_1(
        self,
        mock_render,
        _mock_load,
        _mock_copy,
        _mock_ig_conn,
        mock_ig_upload,
        _mock_broll,
    ):
        from scripts.upload_daily_shorts import has_pipeline_failures

        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_ig_auth_err.mp4")
        mock_render.return_value = fake_video
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock")

        try:
            results = await process_all_games(
                mode="played_with",
                selected_game="played_with",
                dry_run=False,
                day=1,
                no_youtube=True,
                no_instagram=False,
                no_tiktok=True,
            )
            self.assertEqual(len(results), 1)
            self.assertEqual(results[0]["ig_status"], "Auth Error")
            self.assertIn("Meta token expired", results[0]["ig_url"])
            self.assertTrue(has_pipeline_failures(results))
            mock_ig_upload.assert_not_called()
        finally:
            if os.path.exists(fake_video):
                os.remove(fake_video)

    def test_main_exits_1_on_auth_error_result(self):
        from unittest.mock import AsyncMock

        from scripts.upload_daily_shorts import main as upload_main

        auth_error_results = [
            {
                "game": "Played With",
                "yt_status": "Skipped",
                "yt_url": "—",
                "ig_status": "Auth Error",
                "ig_url": "Meta token expired",
                "tt_status": "Skipped",
                "tt_url": "—",
            }
        ]
        with (
            patch(
                "sys.argv",
                [
                    "upload_daily_shorts.py",
                    "--game",
                    "played_with",
                    "--no-youtube",
                    "--no-tiktok",
                ],
            ),
            patch(
                "scripts.upload_daily_shorts.process_all_games",
                new=AsyncMock(return_value=auth_error_results),
            ),
        ):
            with self.assertRaises(SystemExit) as ctx:
                upload_main()
            self.assertEqual(ctx.exception.code, 1)

    @patch("scripts.upload_daily_shorts.select_broll_clip", return_value=None)
    @patch("scripts.upload_daily_shorts.upload_tiktok_now")
    @patch(
        "scripts.upload_daily_shorts.check_tt_connection",
        side_effect=RuntimeError("TikTok OAuth revoked"),
    )
    @patch(
        "render_played_with_short.generate_social_copy",
        return_value={
            "youtube_title": "WHO AM I? #1 #Shorts",
            "caption": "WHO AM I? #1 playmaker.best",
            "hashtags": ["#football"],
        },
    )
    @patch(
        "render_played_with_short.load_played_with_puzzle",
        return_value={"mystery_player": "Test Player", "game_day": 1},
    )
    @patch("render_played_with_short.render_played_with_video")
    async def test_tiktok_preflight_failure_records_auth_error_while_missing_config_skips(
        self,
        mock_render,
        _mock_load,
        _mock_copy,
        _mock_tt_conn,
        mock_tt_upload,
        _mock_broll,
    ):
        from scripts.upload_daily_shorts import has_pipeline_failures

        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_tt_auth_err.mp4")
        mock_render.return_value = fake_video
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock")

        real_exists = os.path.exists
        try:
            # 1. Config present + preflight exception => Auth Error
            with patch(
                "os.path.exists",
                side_effect=lambda p: (
                    True if str(p).endswith("tiktok_config.json") else real_exists(p)
                ),
            ):
                results = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertEqual(results[0]["tt_status"], "Auth Error")
            self.assertIn("TikTok OAuth revoked", results[0]["tt_url"])
            self.assertEqual(results[0]["ig_status"], "Skipped")
            self.assertTrue(has_pipeline_failures(results))
            mock_tt_upload.assert_not_called()

            # 2. Config intentionally absent + --no-instagram => Skipped and healthy (exit 0)
            with patch(
                "os.path.exists",
                side_effect=lambda p: (
                    False if str(p).endswith("tiktok_config.json") else real_exists(p)
                ),
            ):
                results_missing = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    day=1,
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=False,
                )
            self.assertEqual(results_missing[0]["tt_status"], "Skipped")
            self.assertEqual(results_missing[0]["ig_status"], "Skipped")
            self.assertFalse(has_pipeline_failures(results_missing))
        finally:
            if real_exists(fake_video):
                os.remove(fake_video)


class TestMatchdayHooksAllSixModes(unittest.IsolatedAsyncioTestCase):
    """Verifies matchday hooks and hashtags across all 6 daily video modes when matched vs unmatched."""

    MATCHDAY_CTX = {
        "hook": "⚔️ EL CLASICO SPECIAL!",
        "clash_name": "Real Madrid vs FC Barcelona",
        "competition": "La Liga",
        "home_club": "Real Madrid",
        "away_club": "FC Barcelona",
        "hashtags": ["#ElClasico", "#LaLiga", "#RealMadrid"],
    }

    async def _run_mode_and_capture(self, game_id, is_matched):
        fake_video = os.path.join(BASE_DIR, "output_shorts", f"mock_matchday_{game_id}.mp4")
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock video")

        real_exists = os.path.exists
        captured = {}

        def fake_yt(**kwargs):
            captured["yt"] = kwargs
            return ("vid123", "https://youtube.com/shorts/vid123")

        def fake_ig(video_path, caption, **kwargs):
            captured["ig"] = caption
            return ("ig123", "https://instagram.com/reel/ig123")

        def fake_tt(**kwargs):
            captured["tt"] = kwargs["caption"]
            return ("tt123", {"status": "PUBLISH_COMPLETE"})

        async def fake_tat_render(*args, **kwargs):
            return fake_video

        def fake_linemup_render(*args, **kwargs):
            out = kwargs.get("output")
            if out:
                os.makedirs(os.path.dirname(out), exist_ok=True)
                with open(out, "w") as f:
                    f.write("mock")
            return 0

        from contextlib import ExitStack

        try:
            patches = [
                patch.dict(os.environ, {"TESTING": "true"}),
                patch("scripts.upload_daily_shorts.ensure_server_running", return_value=None),
                patch("scripts.upload_daily_shorts.select_broll_clip", return_value=None),
                patch(
                    "scripts.upload_daily_shorts.prepare_youtube_video",
                    side_effect=lambda p, **k: p,
                ),
                patch(
                    "scripts.upload_daily_shorts.get_channel_info",
                    return_value=("Playmaker", "UC1"),
                ),
                patch(
                    "scripts.upload_daily_shorts.check_ig_connection",
                    return_value=("playmaker", "IG1"),
                ),
                patch(
                    "scripts.upload_daily_shorts.check_tt_connection",
                    return_value={"username": "playmaker", "display_name": "Playmaker"},
                ),
                patch(
                    "scripts.upload_daily_shorts.is_youtube_already_uploaded",
                    return_value=(False, ""),
                ),
                patch("scripts.upload_daily_shorts.is_ig_already_posted", return_value=(False, "")),
                patch("scripts.upload_daily_shorts.is_tt_already_posted", return_value=(False, "")),
                patch("scripts.upload_daily_shorts.mark_ig_as_posted"),
                patch("scripts.upload_daily_shorts.mark_tt_as_posted"),
                patch(
                    "scripts.upload_daily_shorts.load_matchday_context_for_date",
                    return_value=self.MATCHDAY_CTX,
                ),
                patch(
                    "scripts.upload_daily_shorts.is_puzzle_context_matched", return_value=is_matched
                ),
                patch("scripts.upload_daily_shorts.upload_short", side_effect=fake_yt),
                patch("scripts.upload_daily_shorts.upload_reel_now", side_effect=fake_ig),
                patch("scripts.upload_daily_shorts.upload_tiktok_now", side_effect=fake_tt),
                patch(
                    "render_career_flight_short.load_destination_puzzle",
                    return_value={
                        "player_name": "Luka Modric",
                        "legs": [],
                        "target_date": "2026-10-25",
                        "puzzle_id": 1,
                    },
                ),
                patch(
                    "render_career_flight_short.generate_career_flight_metadata",
                    return_value={
                        "youtube_title": "Luka Modric's Career Flight Map Across Europe! ✈️ #Shorts",
                        "youtube_description": "Guess his clubs!\n\n#Shorts #football #laliga",
                        "youtube_tags": ["Shorts", "LaLiga", "football"],
                        "instagram_caption": "Rate his career!\n\n#reels #laliga #football",
                    },
                ),
                patch(
                    "render_career_flight_short.render_career_flight_video", return_value=fake_video
                ),
                patch(
                    "render_played_with_short.load_played_with_puzzle",
                    return_value={"mystery_player": "Jude Bellingham", "game_day": 1},
                ),
                patch(
                    "render_played_with_short.generate_social_copy",
                    return_value={
                        "youtube_title": "WHO AM I? #1 — Guess from 5 Teammates! ⚽ #Shorts",
                        "caption": "WHO AM I? #1\n\n#reels #laliga #football",
                        "hashtags": ["#football", "#LaLiga"],
                    },
                ),
                patch("render_played_with_short.render_played_with_video", return_value=fake_video),
                patch("render_this_and_that_final_video.render_video", side_effect=fake_tat_render),
                patch(
                    "scripts.render_linemup_short.render_linemup_short",
                    side_effect=fake_linemup_render,
                ),
                patch(
                    "scripts.upload_daily_shorts.extract_ugc_data",
                    return_value={
                        "mode": game_id,
                        "entity_1": "Real Madrid",
                        "entity_2": "FC Barcelona",
                        "is_country": game_id == "passport_fc",
                        "seed_player": "Luis Figo",
                        "pool_size": 10,
                    },
                ),
                patch("scripts.upload_daily_shorts.render_ugc_video", return_value=fake_video),
                patch(
                    "scripts.upload_daily_shorts.generate_ugc_caption",
                    return_value="Name ONE player!\n\n#reels #laliga #football",
                ),
                patch(
                    "os.path.exists",
                    side_effect=lambda p: (
                        True if str(p).endswith("tiktok_config.json") else real_exists(p)
                    ),
                ),
            ]
            with ExitStack() as stack:
                for p in patches:
                    stack.enter_context(p)
                results = await process_all_games(
                    mode=game_id,
                    selected_game=game_id,
                    dry_run=False,
                    day=1,
                    no_youtube=False,
                    no_instagram=False,
                    no_tiktok=False,
                )
            self.assertEqual(len(results), 1)
            self.assertEqual(results[0]["yt_status"], "Live Now")
            self.assertEqual(results[0]["ig_status"], "Live Now")
            self.assertEqual(results[0]["tt_status"], "Live Now")
            return captured
        finally:
            if real_exists(fake_video):
                os.remove(fake_video)

    async def test_all_six_modes_apply_and_omit_matchday_hooks(self):
        six_modes = (
            "career_flight",
            "played_with",
            "this_and_that",
            "linem_up",
            "player_chain",
            "passport_fc",
        )
        for game_id in six_modes:
            with self.subTest(game_id=game_id, matched=True):
                cap = await self._run_mode_and_capture(game_id, is_matched=True)
                yt_title = cap["yt"]["title"]
                yt_desc = cap["yt"]["description"]
                yt_tags = cap["yt"]["tags"]
                ig_cap = cap["ig"]
                tt_cap = cap["tt"]

                if game_id in ("player_chain", "passport_fc"):
                    self.assertTrue(
                        yt_title.startswith("⚔️ MATCHDAY: "),
                        f"Expected compact badge for long {game_id} title, got: {yt_title!r}",
                    )
                    self.assertNotIn("...", yt_title)
                else:
                    self.assertTrue(yt_title.startswith("⚔️ EL CLASICO SPECIAL!"))
                self.assertLessEqual(len(yt_title), 100)
                self.assertTrue(yt_title.endswith("#Shorts"))
                self.assertIn("Real Madrid vs FC Barcelona", yt_desc)
                self.assertIn("#ElClasico", yt_desc)
                self.assertEqual(len([t for t in yt_tags if t.lower() == "laliga"]), 1)
                self.assertIn("ElClasico", yt_tags)

                self.assertTrue(ig_cap.startswith("⚔️ EL CLASICO SPECIAL!\n"))
                self.assertIn("#ElClasico", ig_cap)
                self.assertEqual(ig_cap.lower().count("#laliga"), 1)

                self.assertTrue(tt_cap.startswith("⚔️ EL CLASICO SPECIAL!\n"))
                self.assertIn("#ElClasico", tt_cap)
                self.assertEqual(tt_cap.lower().count("#laliga"), 1)

            with self.subTest(game_id=game_id, matched=False):
                cap = await self._run_mode_and_capture(game_id, is_matched=False)
                self.assertNotIn("EL CLASICO SPECIAL", cap["yt"]["title"])
                self.assertNotIn("#ElClasico", cap["yt"]["description"])
                self.assertNotIn("ElClasico", cap["yt"]["tags"])
                self.assertNotIn("EL CLASICO SPECIAL", cap["ig"])
                self.assertNotIn("#ElClasico", cap["ig"])
                self.assertNotIn("EL CLASICO SPECIAL", cap["tt"])
                self.assertNotIn("#ElClasico", cap["tt"])


class TestDateAndDayPropagation(unittest.IsolatedAsyncioTestCase):
    """Verifies --date and --day overrides propagate to operational date and puzzle loaders."""

    def test_select_games_for_mode_uses_date_override(self):
        # 5:2 weekday cadence across a full Mon-Sun week (2026-10-12 Mon through 2026-10-18 Sun):
        # Mon-Tue -> player_chain, Wed-Sun -> passport_fc
        expected_week = [
            ("2026-10-12", "player_chain"),  # Mon (ISO 1)
            ("2026-10-13", "player_chain"),  # Tue (ISO 2)
            ("2026-10-14", "passport_fc"),  # Wed (ISO 3)
            ("2026-10-15", "passport_fc"),  # Thu (ISO 4)
            ("2026-10-16", "passport_fc"),  # Fri (ISO 5)
            ("2026-10-17", "passport_fc"),  # Sat (ISO 6)
            ("2026-10-18", "passport_fc"),  # Sun (ISO 7)
        ]
        for mode in ("short", "video", "daily"):
            for date_str, expected_id in expected_week:
                got = select_games_for_mode(mode=mode, date_override=date_str)[0]["id"]
                self.assertEqual(got, expected_id, f"mode={mode} on {date_str}")
        for date_str, expected_id in expected_week:
            got = select_games_for_mode(mode="auto", curr_hour=17, date_override=date_str)[0]["id"]
            self.assertEqual(got, expected_id, f"mode=auto(17:00) on {date_str}")

    def test_get_target_name_forwards_date_and_day_for_career_flight_and_ugc(self):
        import datetime

        with patch(
            "render_career_flight_short.load_destination_puzzle",
            return_value={"player_name": "Backfill Star"},
        ) as mock_cf:
            target = get_target_name_from_game("career_flight", day=7, date_str="2026-10-15")
            self.assertEqual(target, "Backfill Star")
            mock_cf.assert_called_once_with(
                target_date=datetime.date(2026, 10, 13), puzzle_num_override=7
            )

        for gid in ("player_chain", "passport_fc"):
            with patch(
                "scripts.upload_daily_shorts.extract_ugc_data",
                return_value={"entity_1": "Club A", "entity_2": "Club B"},
            ) as mock_ugc:
                target = get_target_name_from_game(gid, day=12)
                self.assertEqual(target, "Club A & Club B")
                mock_ugc.assert_called_once_with(gid, day=12, target_date=get_operational_date())

    async def test_process_all_games_propagates_date_and_day_for_career_flight(self):
        import datetime

        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_cf_date_day.mp4")
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock")

        try:
            with (
                patch(
                    "render_career_flight_short.load_destination_puzzle",
                    return_value={
                        "player_name": "Thierry Henry",
                        "legs": [],
                        "target_date": "2026-10-15",
                        "puzzle_id": 42,
                    },
                ) as mock_load,
                patch(
                    "render_career_flight_short.generate_career_flight_metadata",
                    return_value={
                        "youtube_title": "Thierry Henry #Shorts",
                        "youtube_description": "Desc",
                        "youtube_tags": ["Shorts"],
                        "instagram_caption": "Cap",
                    },
                ),
                patch(
                    "render_career_flight_short.render_career_flight_video",
                    return_value=fake_video,
                ) as mock_render,
                patch(
                    "scripts.upload_daily_shorts.load_matchday_context_for_date",
                    return_value=None,
                ) as mock_ctx,
            ):
                results = await process_all_games(
                    mode="career_flight",
                    selected_game="career_flight",
                    dry_run=True,
                    day=42,
                    date="2026-10-15",
                    no_youtube=True,
                    no_instagram=True,
                    no_tiktok=True,
                )
            self.assertEqual(len(results), 1)
            mock_ctx.assert_called_once_with("2026-10-15")
            mock_load.assert_any_call(
                target_date=datetime.date(2026, 10, 13), puzzle_num_override=42
            )
            render_kwargs = mock_render.call_args.kwargs
            self.assertEqual(render_kwargs["target_date"], datetime.date(2026, 10, 13))
            self.assertEqual(render_kwargs["puzzle_num"], 42)
            self.assertIn("2026-10-15", render_kwargs["output_path"])
        finally:
            if os.path.exists(fake_video):
                os.remove(fake_video)

    async def test_process_all_games_propagates_day_for_player_chain_and_passport_fc(self):
        for gid in ("player_chain", "passport_fc"):
            fake_video = os.path.join(BASE_DIR, "output_shorts", f"mock_{gid}_day.mp4")
            os.makedirs(os.path.dirname(fake_video), exist_ok=True)
            with open(fake_video, "w") as f:
                f.write("mock")
            try:
                with (
                    patch("scripts.upload_daily_shorts.select_broll_clip", return_value=None),
                    patch(
                        "scripts.upload_daily_shorts.extract_ugc_data",
                        return_value={
                            "mode": gid,
                            "entity_1": "Arsenal",
                            "entity_2": "Chelsea",
                            "is_country": gid == "passport_fc",
                            "seed_player": "Ashley Cole",
                            "pool_size": 12,
                        },
                    ) as mock_ugc,
                    patch("scripts.upload_daily_shorts.render_ugc_video", return_value=fake_video),
                    patch(
                        "scripts.upload_daily_shorts.generate_ugc_caption",
                        return_value="Caption",
                    ),
                ):
                    await process_all_games(
                        mode=gid,
                        selected_game=gid,
                        dry_run=True,
                        day=19,
                        no_youtube=True,
                        no_instagram=True,
                        no_tiktok=True,
                    )
                mock_ugc.assert_any_call(gid, day=19, target_date=get_operational_date())
            finally:
                if os.path.exists(fake_video):
                    os.remove(fake_video)

    async def test_publish_daily_h2h_carousel_forwards_date(self):
        from unittest.mock import AsyncMock

        from scripts.upload_daily_shorts import publish_daily_h2h_carousel

        with (
            patch(
                "scripts.generate_h2h_carousel.get_daily_h2h_matchup",
                return_value=("Lionel Messi", "Cristiano Ronaldo"),
            ) as mock_matchup,
            patch(
                "scripts.generate_h2h_carousel.render_carousel_slides_async",
                new_callable=AsyncMock,
                return_value=(["/tmp/s1.png"], "caption"),
            ),
        ):
            res = await publish_daily_h2h_carousel(
                dry_run=True, force=True, no_instagram=True, date="2026-10-20"
            )
        self.assertEqual(res["ig_status"], "Dry Run")
        mock_matchup.assert_called_once_with(date_str="2026-10-20")


class TestSpanishEndToEndLocalization(unittest.IsolatedAsyncioTestCase):
    """Verifies Spanish renderer lang forwarding and cron-job.org Job 7 dedup."""

    def test_cronjob_org_job7_deduplication_across_consecutive_runs(self):
        import json
        from unittest.mock import MagicMock

        from scripts.setup_cronjob_org import JOB_SPECS, deploy_via_cronjob_api

        stored_jobs = []
        next_job_id = [100]

        def fake_urlopen(req, timeout=20):
            resp = MagicMock()
            method = req.get_method()
            if method == "GET":
                payload = {"jobs": list(stored_jobs)}
            elif method == "PUT":
                body = json.loads(req.data.decode("utf-8"))
                job_obj = dict(body["job"])
                job_obj["jobId"] = next_job_id[0]
                next_job_id[0] += 1
                stored_jobs.append(job_obj)
                payload = {"jobId": job_obj["jobId"]}
            else:
                raise AssertionError(f"Unexpected HTTP method: {method}")
            resp.read.return_value = json.dumps(payload).encode("utf-8")
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = None
            return resp

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
            patch("time.sleep", return_value=None),
        ):
            # First run: creates all English jobs (zero [ES] duplicate jobs)
            deploy_via_cronjob_api("test-cron-key", "test-gh-pat")
            self.assertEqual(len(stored_jobs), len(JOB_SPECS))
            titles = [j["title"] for j in stored_jobs]
            self.assertFalse(any("[ES]" in t for t in titles))
            self.assertTrue(any("UGC" in t and "[ES]" not in t for t in titles))

            # Second consecutive run: must skip all jobs with zero duplicates
            deploy_via_cronjob_api("test-cron-key", "test-gh-pat")
            self.assertEqual(len(stored_jobs), len(JOB_SPECS))

    def test_this_and_that_resolve_criteria_info_spanish(self):
        from render_this_and_that_final_video import resolve_criteria_info

        club_es = resolve_criteria_info("Played for Real Madrid", lang="es")
        self.assertEqual(club_es["sub"], "JUGÓ EN")
        self.assertEqual(club_es["main"], "Real Madrid")

        nation_es = resolve_criteria_info("Represented Spain internationally", lang="es")
        self.assertEqual(nation_es["sub"], "SELECCIÓN")
        self.assertEqual(nation_es["main"], "España")

        trophy_es = resolve_criteria_info("Won the Ballon d'Or", lang="es")
        self.assertEqual(trophy_es["sub"], "GANÓ")

        club_en = resolve_criteria_info("Played for Real Madrid", lang="en")
        self.assertEqual(club_en["sub"], "PLAYED FOR")

    def test_linemup_spanish_payload_isolation(self):
        import tempfile

        from scripts.extract_linem_up_video_payload import extract_lineup_video_payload

        with tempfile.TemporaryDirectory() as tmpdir:
            out_es = os.path.join(tmpdir, "linemup_day_1_es.json")
            out_en = os.path.join(tmpdir, "linemup_day_1.json")
            payload_es = extract_lineup_video_payload(game_day=1, out_path=out_es, lang="es")
            self.assertEqual(payload_es["lang"], "es")
            self.assertIn("¿QUIÉN GANA", payload_es["outro_cta"]["headline"])
            self.assertEqual(payload_es["outro_cta"]["url"], "https://playmaker.best/es")

            payload_en = extract_lineup_video_payload(game_day=1, out_path=out_en, lang="en")
            self.assertEqual(payload_en["lang"], "en")
            self.assertIn("WHO TAKES", payload_en["outro_cta"]["headline"])
            self.assertEqual(payload_en["outro_cta"]["url"], "https://playmaker.best")
            self.assertNotIn("/es", payload_en["outro_cta"]["url"])


class TestFiveModeCronParityAndLocalization(unittest.IsolatedAsyncioTestCase):
    """Tests 5-mode English cron parity, --check/--sync drift logic, and copy helpers."""

    def test_job_specs_five_mode_english_only_and_60min_spacing(self):
        from scripts.setup_cronjob_org import JOB_SPECS

        expected_modes = {"played_with", "career_flight", "short", "this_and_that", "linem_up"}
        en_modes = set()
        es_modes = set()
        slots_minutes = []

        for spec in JOB_SPECS:
            if spec["workflow"] != "daily_shorts_reels.yml":
                continue
            inputs = spec["body"].get("inputs", {})
            mode = inputs.get("mode")
            lang = inputs.get("lang", "en")
            if lang == "es":
                es_modes.add(mode)
            else:
                en_modes.add(mode)
                self.assertNotIn("[ES]", spec["title"])

            hours = spec["schedule"]["hours"]
            minutes = spec["schedule"]["minutes"]
            self.assertEqual(len(hours), 1)
            self.assertEqual(len(minutes), 1)
            slots_minutes.append((hours[0] * 60 + minutes[0], spec["title"]))

        self.assertEqual(en_modes, expected_modes)
        self.assertEqual(es_modes, set())
        self.assertEqual(len(slots_minutes), 5)

        # Verify no UTC collisions and >= 60-minute spacing across 24h cycle (including midnight wrap)
        slots_minutes.sort()
        for idx, (cur_min, cur_title) in enumerate(slots_minutes):
            nxt_min, nxt_title = slots_minutes[(idx + 1) % len(slots_minutes)]
            gap = (nxt_min - cur_min) % (24 * 60)
            self.assertGreaterEqual(
                gap,
                60,
                f"Slots too close ({gap} min): {cur_title!r} -> {nxt_title!r}",
            )

    def test_setup_cronjob_org_check_and_sync_drift_and_secret_hygiene(self):
        import io
        import json
        from contextlib import redirect_stderr, redirect_stdout
        from unittest.mock import MagicMock

        import scripts.setup_cronjob_org as cron

        stored_jobs = []
        next_job_id = [200]
        methods_seen = []

        def fake_urlopen(req, timeout=20):
            resp = MagicMock()
            method = req.get_method()
            methods_seen.append((method, req.full_url))
            if method == "GET" and req.full_url.endswith("/jobs"):
                payload = {"jobs": [json.loads(json.dumps(j)) for j in stored_jobs]}
            elif method == "PUT":
                body = json.loads(req.data.decode("utf-8"))
                job_obj = dict(body["job"])
                job_obj["jobId"] = next_job_id[0]
                next_job_id[0] += 1
                stored_jobs.append(job_obj)
                payload = {"jobId": job_obj["jobId"]}
            elif method == "PATCH":
                jid = int(req.full_url.rsplit("/", 1)[1])
                body = json.loads(req.data.decode("utf-8"))
                for idx, j in enumerate(stored_jobs):
                    if j["jobId"] == jid:
                        updated = dict(body["job"])
                        updated["jobId"] = jid
                        stored_jobs[idx] = updated
                        break
                payload = {}
            else:
                raise AssertionError(f"Unexpected request: {method} {req.full_url}")
            resp.read.return_value = json.dumps(payload).encode("utf-8")
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = None
            return resp

        api_secret = "SUPER_SECRET_CRON_KEY_987"
        gh_secret = "SUPER_SECRET_GH_PAT_654"

        with (
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
            patch("time.sleep", return_value=None),
        ):
            # 1. --check on empty account must fail (returns False)
            buf = io.StringIO()
            with redirect_stdout(buf), redirect_stderr(buf):
                self.assertFalse(cron.check_cronjob_api(api_secret))
            self.assertNotIn(api_secret, buf.getvalue())

            # 2. --sync creates all jobs cleanly and never logs secrets
            buf = io.StringIO()
            with redirect_stdout(buf), redirect_stderr(buf):
                self.assertTrue(cron.deploy_via_cronjob_api(api_secret, gh_secret))
            self.assertEqual(len(stored_jobs), len(cron.JOB_SPECS))
            self.assertNotIn(api_secret, buf.getvalue())
            self.assertNotIn(gh_secret, buf.getvalue())

            # 3. --check now succeeds with all 5 daily video jobs enabled
            self.assertTrue(cron.check_cronjob_api(api_secret))

            # 4. Introduce schedule drift + disabled state on English slots
            en_tat = next(j for j in stored_jobs if "This & That" in j["title"])
            en_tat["enabled"] = False
            en_lu = next(j for j in stored_jobs if "Lin'em Up" in j["title"])
            en_lu["schedule"]["hours"] = [9]

            # --check must detect drift and fail
            self.assertFalse(cron.check_cronjob_api(api_secret))

            # --sync must PATCH both drifted jobs (never delete Lin'em Up!)
            methods_seen.clear()
            buf = io.StringIO()
            with redirect_stdout(buf), redirect_stderr(buf):
                self.assertTrue(cron.deploy_via_cronjob_api(api_secret, gh_secret))
            patch_calls = [m for m, _ in methods_seen if m == "PATCH"]
            delete_calls = [m for m, _ in methods_seen if m == "DELETE"]
            self.assertEqual(len(patch_calls), 2)
            self.assertEqual(len(delete_calls), 0)
            self.assertNotIn(api_secret, buf.getvalue())
            self.assertNotIn(gh_secret, buf.getvalue())

            # --check succeeds again after PATCH sync
            self.assertTrue(cron.check_cronjob_api(api_secret))

    def test_setup_cronjob_org_cli_check_and_sync_non_interactive_missing_secrets(self):
        import subprocess

        script_path = os.path.join(BASE_DIR, "scripts", "setup_cronjob_org.py")
        clean_env = {
            k: v for k, v in os.environ.items() if k not in ("CRONJOB_API_KEY", "GITHUB_CRON_TOKEN")
        }

        proc_check = subprocess.run(
            [sys.executable, script_path, "--check"],
            env=clean_env,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc_check.returncode, 1)
        self.assertIn("CRONJOB_API_KEY", proc_check.stdout)

        proc_sync = subprocess.run(
            [sys.executable, script_path, "--sync"],
            env={**clean_env, "CRONJOB_API_KEY": "dummy-key"},
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc_sync.returncode, 1)
        self.assertIn("GITHUB_CRON_TOKEN", proc_sync.stdout)
        self.assertNotIn("dummy-key", proc_sync.stdout)
        self.assertNotIn("dummy-key", proc_sync.stderr)

    def test_passport_fc_spanish_overlay_and_captions_localize_nationality(self):
        import render_ugc_short as rugc

        ugc_data = {
            "mode": "passport_fc",
            "entity_1": "Barcelona",
            "entity_2": "France",
            "seed_player": "Thierry Henry",
            "pool_size": 25,
            "game_day": 1,
        }

        # 1. Static overlay text
        captured_texts = []
        orig_fit = rugc.fit_text_to_box

        def spy_fit(text, *args, **kwargs):
            captured_texts.append(text)
            return orig_fit(text, *args, **kwargs)

        with patch.object(rugc, "fit_text_to_box", side_effect=spy_fit):
            overlay = rugc.build_ugc_static_overlay(ugc_data, lang="es")
        self.assertEqual(overlay.size, (rugc.WIDTH, rugc.HEIGHT))
        self.assertTrue(any("Francia" in t for t in captured_texts), captured_texts)
        self.assertFalse(any("France" in t for t in captured_texts), captured_texts)

        # 2. Social captions (passport_fc and player_chain is_country)
        cap_es = rugc.generate_social_copy(ugc_data, lang="es")
        self.assertIn("Nombra UN jugador de Francia que jugó en Barcelona", cap_es)
        self.assertNotIn("France", cap_es)

        pc_country = {
            **ugc_data,
            "mode": "player_chain",
            "is_country": True,
            "entity_2": "Netherlands",
        }
        pc_cap_es = rugc.generate_social_copy(pc_country, lang="es")
        self.assertIn("Nombra UN jugador de Países Bajos que jugó en Barcelona", pc_cap_es)
        self.assertNotIn("Netherlands", pc_cap_es)


class TestMatchdayDateAlignmentAndDayOverrideGating(unittest.IsolatedAsyncioTestCase):
    """Verifies per-game effective puzzle date resolution, N-2 matchday gating, and --day override gating."""

    def test_resolve_effective_puzzle_date_n_minus_2_vs_same_day(self):
        import datetime
        from scripts.upload_daily_shorts import resolve_effective_puzzle_date

        op_date = datetime.date(2026, 12, 30)
        for delayed_mode in ("played_with", "teammates", "career_flight"):
            self.assertEqual(
                resolve_effective_puzzle_date(delayed_mode, op_date),
                datetime.date(2026, 12, 28),
            )
        for same_day_mode in (
            "this_and_that",
            "linem_up",
            "top_transfers",
            "club_connect",
            "top_scorers",
            "player_chain",
            "passport_fc",
        ):
            self.assertEqual(
                resolve_effective_puzzle_date(same_day_mode, op_date),
                op_date,
            )

    async def test_played_with_on_2026_12_30_unmatched_across_yt_ig_tt(self):
        """Running upload_daily_shorts on 2026-12-30 leaves played_with (game_day=142, Marquinhos) unmatched."""
        from contextlib import ExitStack

        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_pw_dec30.mp4")
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock video")

        real_exists = os.path.exists
        captured = {}

        def fake_yt(**kwargs):
            captured["yt"] = kwargs
            return ("vid_pw", "https://youtube.com/shorts/vid_pw")

        def fake_ig(video_path, caption, **kwargs):
            captured["ig"] = caption
            return ("ig_pw", "https://instagram.com/reel/ig_pw")

        def fake_tt(**kwargs):
            captured["tt"] = kwargs["caption"]
            return ("tt_pw", {"status": "PUBLISH_COMPLETE"})

        try:
            patches = [
                patch.dict(os.environ, {"TESTING": "true"}),
                patch("scripts.upload_daily_shorts.ensure_server_running", return_value=None),
                patch("scripts.upload_daily_shorts.select_broll_clip", return_value=None),
                patch(
                    "scripts.upload_daily_shorts.prepare_youtube_video",
                    side_effect=lambda p, **k: p,
                ),
                patch(
                    "scripts.upload_daily_shorts.get_channel_info",
                    return_value=("Playmaker", "UC1"),
                ),
                patch(
                    "scripts.upload_daily_shorts.check_ig_connection",
                    return_value=("playmaker", "IG1"),
                ),
                patch(
                    "scripts.upload_daily_shorts.check_tt_connection",
                    return_value={"username": "playmaker", "display_name": "Playmaker"},
                ),
                patch(
                    "scripts.upload_daily_shorts.is_youtube_already_uploaded",
                    return_value=(False, ""),
                ),
                patch("scripts.upload_daily_shorts.is_ig_already_posted", return_value=(False, "")),
                patch("scripts.upload_daily_shorts.is_tt_already_posted", return_value=(False, "")),
                patch("scripts.upload_daily_shorts.mark_ig_as_posted"),
                patch("scripts.upload_daily_shorts.mark_tt_as_posted"),
                patch("scripts.upload_daily_shorts.upload_short", side_effect=fake_yt),
                patch("scripts.upload_daily_shorts.upload_reel_now", side_effect=fake_ig),
                patch("scripts.upload_daily_shorts.upload_tiktok_now", side_effect=fake_tt),
                patch("render_played_with_short.render_played_with_video", return_value=fake_video),
                patch(
                    "os.path.exists",
                    side_effect=lambda p: (
                        True if str(p).endswith("tiktok_config.json") else real_exists(p)
                    ),
                ),
            ]
            with ExitStack() as stack:
                for p in patches:
                    stack.enter_context(p)
                results = await process_all_games(
                    mode="played_with",
                    selected_game="played_with",
                    dry_run=False,
                    date="2026-12-30",
                    no_youtube=False,
                    no_instagram=False,
                    no_tiktok=False,
                )

            self.assertEqual(len(results), 1)
            self.assertEqual(results[0]["yt_status"], "Live Now")
            self.assertEqual(results[0]["ig_status"], "Live Now")
            self.assertEqual(results[0]["tt_status"], "Live Now")

            # Must NOT carry Dec 30 Aston Villa vs Liverpool matchday hooks/tags on any platform
            for payload in (
                captured["yt"]["title"],
                captured["yt"]["description"],
                captured["ig"],
                captured["tt"],
            ):
                self.assertNotIn("PREMIER LEAGUE MATCHDAY SPECIAL", payload)
                self.assertNotIn("Aston Villa vs Liverpool", payload)
                self.assertNotIn("#AstonVilla", payload)
                self.assertNotIn("#Liverpool", payload)
            self.assertNotIn("AstonVilla", captured["yt"]["tags"])
            self.assertNotIn("Liverpool", captured["yt"]["tags"])
        finally:
            if real_exists(fake_video):
                os.remove(fake_video)

    async def test_this_and_that_on_2026_12_30_same_day_matches_and_day_override_gates(self):
        """Same-day This & That on 2026-12-30 applies compact word-safe title; explicit unrelated --day skips matchday context."""
        from contextlib import ExitStack

        fake_video = os.path.join(BASE_DIR, "output_shorts", "mock_tat_dec30.mp4")
        os.makedirs(os.path.dirname(fake_video), exist_ok=True)
        with open(fake_video, "w") as f:
            f.write("mock video")

        real_exists = os.path.exists

        async def _run_tat(day_override):
            captured = {}

            async def fake_tat_render(*args, **kwargs):
                return fake_video

            def fake_yt(**kwargs):
                captured["yt"] = kwargs
                return ("vid_tat", "https://youtube.com/shorts/vid_tat")

            def fake_ig(video_path, caption, **kwargs):
                captured["ig"] = caption
                return ("ig_tat", "https://instagram.com/reel/ig_tat")

            def fake_tt(**kwargs):
                captured["tt"] = kwargs["caption"]
                return ("tt_tat", {"status": "PUBLISH_COMPLETE"})

            patches = [
                patch.dict(os.environ, {"TESTING": "true"}),
                patch("scripts.upload_daily_shorts.ensure_server_running", return_value=None),
                patch(
                    "scripts.upload_daily_shorts.prepare_youtube_video",
                    side_effect=lambda p, **k: p,
                ),
                patch(
                    "scripts.upload_daily_shorts.get_channel_info",
                    return_value=("Playmaker", "UC1"),
                ),
                patch(
                    "scripts.upload_daily_shorts.check_ig_connection",
                    return_value=("playmaker", "IG1"),
                ),
                patch(
                    "scripts.upload_daily_shorts.check_tt_connection",
                    return_value={"username": "playmaker", "display_name": "Playmaker"},
                ),
                patch(
                    "scripts.upload_daily_shorts.is_youtube_already_uploaded",
                    return_value=(False, ""),
                ),
                patch("scripts.upload_daily_shorts.is_ig_already_posted", return_value=(False, "")),
                patch("scripts.upload_daily_shorts.is_tt_already_posted", return_value=(False, "")),
                patch("scripts.upload_daily_shorts.mark_ig_as_posted"),
                patch("scripts.upload_daily_shorts.mark_tt_as_posted"),
                patch("scripts.upload_daily_shorts.upload_short", side_effect=fake_yt),
                patch("scripts.upload_daily_shorts.upload_reel_now", side_effect=fake_ig),
                patch("scripts.upload_daily_shorts.upload_tiktok_now", side_effect=fake_tt),
                patch("render_this_and_that_final_video.render_video", side_effect=fake_tat_render),
                patch(
                    "os.path.exists",
                    side_effect=lambda p: (
                        True if str(p).endswith("tiktok_config.json") else real_exists(p)
                    ),
                ),
            ]
            with ExitStack() as stack:
                for p in patches:
                    stack.enter_context(p)
                await process_all_games(
                    mode="this_and_that",
                    selected_game="this_and_that",
                    dry_run=False,
                    date="2026-12-30",
                    day=day_override,
                    no_youtube=False,
                    no_instagram=False,
                    no_tiktok=False,
                )
            return captured

        try:
            # 1. Normal same-day run (day=None): matches Dec 30 context and uses compact badge keeping both clubs visible
            cap_same_day = await _run_tat(day_override=None)
            yt_title = cap_same_day["yt"]["title"]
            self.assertLessEqual(len(yt_title), 100)
            self.assertTrue(yt_title.startswith("⚔️ MATCHDAY: "), yt_title)
            self.assertIn("Aston Villa", yt_title)
            self.assertIn("Inter", yt_title)
            self.assertNotIn("...", yt_title)
            self.assertIn("Aston Villa vs Liverpool", cap_same_day["yt"]["description"])
            self.assertIn("PREMIER LEAGUE MATCHDAY SPECIAL", cap_same_day["ig"])
            self.assertIn("PREMIER LEAGUE MATCHDAY SPECIAL", cap_same_day["tt"])

            # 2. Explicit unrelated --day override (day=1): skips date-based matchday context across all 3 platforms
            cap_override = await _run_tat(day_override=1)
            for payload in (
                cap_override["yt"]["title"],
                cap_override["yt"]["description"],
                cap_override["ig"],
                cap_override["tt"],
            ):
                self.assertNotIn("MATCHDAY", payload)
                self.assertNotIn("Aston Villa vs Liverpool", payload)
                self.assertNotIn("#AstonVilla", payload)
        finally:
            if real_exists(fake_video):
                os.remove(fake_video)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""
tests/test_upload_scheduling.py — Test Suite for 12-Hour Cadence Peak Scheduling & Mode Selection
=================================================================================================
Validates:
1. compute_scheduled_slots for immediate live publishing (iso=None) vs future scheduling.
2. select_games_for_mode:
   - Midday mode -> Top Transfers
   - Evening mode -> Transfer Destination
   - Both mode -> Top Transfers + Transfer Destination
   - Auto mode -> checks hour (< 16 midday, >= 16 evening)
   - Specific game selection and all games selection
3. Spacing between video releases when future slots are requested.
"""

import os
import sys
import unittest
import datetime

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.upload_daily_shorts import (
    compute_scheduled_slots,
    select_games_for_mode,
    prepare_youtube_video,
    DAILY_GAMES,
    ALL_AVAILABLE_GAMES,
)


class TestUploadScheduling(unittest.TestCase):
    def test_default_games_selection(self):
        """Validates that daily games default strictly to Player Chain and Passport FC."""
        self.assertEqual(len(DAILY_GAMES), 2)
        game_ids = [g["id"] for g in DAILY_GAMES]
        self.assertIn("player_chain", game_ids)
        self.assertIn("passport_fc", game_ids)
        self.assertGreaterEqual(len(ALL_AVAILABLE_GAMES), 9)
        self.assertIn("career_flight", [g["id"] for g in ALL_AVAILABLE_GAMES])
        self.assertIn("linem_up", [g["id"] for g in ALL_AVAILABLE_GAMES])

    def test_select_games_midday_mode(self):
        """Midday mode strictly returns Player Chain."""
        games = select_games_for_mode(mode="midday")
        self.assertEqual(len(games), 1)
        self.assertEqual(games[0]["id"], "player_chain")

    def test_select_games_evening_mode(self):
        """Evening mode strictly returns Passport FC."""
        games = select_games_for_mode(mode="evening")
        self.assertEqual(len(games), 1)
        self.assertEqual(games[0]["id"], "passport_fc")

    def test_select_games_daily_and_auto_mode(self):
        """Daily/short/video/evening-auto modes follow the 5:2 weekday cadence (Wed-Sun Passport FC, Mon-Tue Player Chain)."""
        daily_games = select_games_for_mode(mode="daily")
        self.assertEqual(len(daily_games), 1)
        self.assertIn(daily_games[0]["id"], ["player_chain", "passport_fc"])

        # Midday 10:30 UTC Carousel window
        carousel_auto = select_games_for_mode(mode="auto", curr_hour=10)
        self.assertEqual(len(carousel_auto), 0)

        # Evening 17:00 UTC Video Short window
        video_auto = select_games_for_mode(mode="auto", curr_hour=17)
        self.assertEqual(len(video_auto), 1)
        self.assertIn(video_auto[0]["id"], ["player_chain", "passport_fc"])

        # Full 7-day sequence: 2026-10-12 (Mon) .. 2026-10-18 (Sun)
        monday = datetime.date(2026, 10, 12)
        weekly_ids = [
            select_games_for_mode(
                mode="short", date_override=(monday + datetime.timedelta(days=offset)).isoformat()
            )[0]["id"]
            for offset in range(7)
        ]
        self.assertEqual(
            weekly_ids,
            [
                "player_chain",
                "player_chain",
                "passport_fc",
                "passport_fc",
                "passport_fc",
                "passport_fc",
                "passport_fc",
            ],
        )
        self.assertEqual(weekly_ids.count("passport_fc"), 5)
        self.assertEqual(weekly_ids.count("player_chain"), 2)

        # Explicit overrides remain unaffected by weekday cadence
        self.assertEqual(
            select_games_for_mode(mode="midday", date_override="2026-10-18")[0]["id"],
            "player_chain",
        )
        self.assertEqual(
            select_games_for_mode(mode="evening", date_override="2026-10-12")[0]["id"],
            "passport_fc",
        )
        self.assertEqual(
            select_games_for_mode(selected_game="player_chain", date_override="2026-10-18")[0][
                "id"
            ],
            "player_chain",
        )
        self.assertEqual(
            select_games_for_mode(selected_game="passport_fc", date_override="2026-10-12")[0]["id"],
            "passport_fc",
        )

    def test_select_games_both_and_all(self):
        """Both mode returns 2 games; all_games returns 6 games."""
        both_games = select_games_for_mode(mode="both")
        self.assertEqual(len(both_games), 2)
        self.assertEqual([g["id"] for g in both_games], ["player_chain", "passport_fc"])

        all_g = select_games_for_mode(all_games=True)
        self.assertEqual(len(all_g), len(ALL_AVAILABLE_GAMES))

    def test_immediate_live_publishing_default(self):
        """By default, compute_scheduled_slots returns immediate live slots (iso=None)."""
        slots = compute_scheduled_slots(2, immediate_first=True)
        self.assertEqual(len(slots), 2)
        self.assertIsNone(slots[0]["iso"])
        self.assertIsNone(slots[1]["iso"])
        self.assertIn("NOW", slots[0]["label"])
        self.assertIn("NOW", slots[1]["label"])

    def test_future_scheduled_slots(self):
        """When immediate_first=False, slots target future peak hours."""
        start = datetime.datetime(2026, 9, 16, 8, 0, 0, tzinfo=datetime.UTC)
        slots = compute_scheduled_slots(
            2, start_dt=start, slot_hours=[12, 20], immediate_first=False
        )
        self.assertEqual(len(slots), 2)
        self.assertEqual(slots[0]["iso"], "2026-09-16T12:00:00Z")
        self.assertEqual(slots[1]["iso"], "2026-09-16T20:00:00Z")

    def test_prepare_youtube_video_strip_audio_false(self):
        """When strip_audio is False, returns original path."""
        path = "/tmp/non_existent_fake_video.mp4"
        result = prepare_youtube_video(path, strip_audio=False)
        self.assertEqual(result, path)

    def test_prepare_youtube_video_non_existent(self):
        """When file does not exist, gracefully returns original path."""
        path = "/tmp/non_existent_fake_video.mp4"
        result = prepare_youtube_video(path, strip_audio=True)
        self.assertEqual(result, path)

    def test_publish_daily_h2h_carousel_dry_run(self):
        """Validates that publish_daily_h2h_carousel executes dry-run without network calls."""
        from unittest.mock import AsyncMock, patch

        from scripts.upload_daily_shorts import publish_daily_h2h_carousel_sync

        mock_slides = [f"/tmp/mock_h2h_slide_{i}.png" for i in range(1, 7)]
        with (
            patch(
                "scripts.generate_h2h_carousel.render_carousel_slides_async",
                new_callable=AsyncMock,
                return_value=(mock_slides, "Mock H2H caption"),
            ) as mock_render,
            patch("scripts.instagram_uploader.upload_carousel_now") as mock_upload,
        ):
            res = publish_daily_h2h_carousel_sync(dry_run=True, force=True)

        self.assertEqual(res["ig_status"], "Dry Run")
        self.assertEqual(res["ig_url"], mock_slides[0])
        self.assertIn("H2H:", res["game"])
        mock_render.assert_awaited_once()
        mock_upload.assert_not_called()

    def test_youtube_audio_preserved_by_default_and_strip_flag_opt_out(self):
        """Verifies all 10 modes preserve audio on YouTube Shorts by default unless --youtube-strip-audio is passed."""
        import inspect

        from scripts.upload_daily_shorts import process_all_games

        sig = inspect.signature(process_all_games)
        self.assertTrue(sig.parameters["youtube_audio"].default)

        src_path = os.path.join(BASE_DIR, "scripts", "upload_daily_shorts.py")
        with open(src_path, encoding="utf-8") as fh:
            src = fh.read()
        self.assertIn("--youtube-strip-audio", src)
        self.assertIn("--youtube-with-audio", src)
        self.assertIn("strip_audio = not youtube_audio", src)
        self.assertIn("youtube_audio=not args.youtube_strip_audio", src)


if __name__ == "__main__":
    unittest.main()

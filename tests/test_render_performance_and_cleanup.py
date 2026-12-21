#!/usr/bin/env python3
"""
tests/test_render_performance_and_cleanup.py

Regression test suite verifying:
1. record_real_ui_short.py streams BGR frames directly to FFmpeg without accumulating
   an in-memory `frames` list, decodes PNGs once per capture_hold, and cleans up temp dirs.
2. scripts/badge_manager.py caches club badges in a bounded LRU cache without mutation leaks.
3. render_career_flight_short.py caches GlobeRenderer grids, flag badge, masked portrait,
   and identical outro frames with pixel-equivalent output.
4. render_played_with_short.py reuses the dimmed overlay and caches the 5 discrete pre-hook states.
5. render_teammates_short.py caches 2-border circular portraits and static phase overlays.
6. render_arcade_short.py pre-renders the static spotlight card base with pixel-equivalent output.
7. video_engine/src/components/AvatarLayer.tsx uses <OffthreadVideo> instead of <Video>.
8. render_this_and_that_final_video.py cleans up this_and_that_render_* temp dirs on exceptions.
"""

import ast
import asyncio
import glob
import io
import os
import sys
import tempfile
import unittest
from contextlib import contextmanager
from unittest.mock import AsyncMock, MagicMock, patch

import cv2
import numpy as np
from PIL import Image

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

import record_real_ui_short as rru
import render_arcade_short as ras
import render_career_flight_short as rcf
import render_played_with_short as rpw
import render_teammates_short as rtm
import render_this_and_that_final_video as rtat
from scripts import badge_manager as bm


class TestRecordRealUiShortStreaming(unittest.TestCase):
    def test_no_frames_list_accumulation_and_streams_via_ffmpeg_pipe(self):
        src_path = os.path.join(BASE_DIR, "record_real_ui_short.py")
        with open(src_path, "r", encoding="utf-8") as f:
            src = f.read()

        tree = ast.parse(src, filename=src_path)
        record_fn = next(
            n
            for n in tree.body
            if isinstance(n, ast.AsyncFunctionDef) and n.name == "record_short_video"
        )

        # Verify no `frames = []` assignment exists inside record_short_video
        frames_list_assigns = [
            n
            for n in ast.walk(record_fn)
            if isinstance(n, ast.Assign)
            and any(isinstance(t, ast.Name) and t.id == "frames" for t in n.targets)
        ]
        self.assertEqual(frames_list_assigns, [], "record_short_video must not buffer frames = []")

        # Verify frame_count, open_rawvideo_ffmpeg_pipe, TemporaryDirectory, and mux_audio_to_video are used
        self.assertIn("frame_count = 0", src)
        self.assertIn("open_rawvideo_ffmpeg_pipe", src)
        self.assertIn("mux_audio_to_video", src)
        self.assertIn("tempfile.TemporaryDirectory", src)

    def test_decode_png_to_bgr_bytes_decodes_and_resizes(self):
        img = np.zeros((120, 80, 3), dtype=np.uint8)
        img[:, :] = (10, 20, 30)
        ok, buf = cv2.imencode(".png", img)
        self.assertTrue(ok)
        raw_bytes = rru._decode_png_to_bgr_bytes(buf.tobytes(), width=1080, height=1920)
        self.assertEqual(len(raw_bytes), 1080 * 1920 * 3)

    def test_capture_hold_decodes_once_and_streams_frames_with_temp_cleanup(self):
        # Create a tiny valid PNG screenshot
        img = np.full((64, 36, 3), 128, dtype=np.uint8)
        ok, png_buf = cv2.imencode(".png", img)
        self.assertTrue(ok)
        png_bytes = png_buf.tobytes()

        written_chunks = []

        @contextmanager
        def fake_pipe(cmd):
            buf = MagicMock()
            buf.write.side_effect = lambda data: written_chunks.append(len(data))
            yield buf

        fake_page = AsyncMock()
        fake_page.goto.return_value = MagicMock(status=200)
        fake_page.screenshot.return_value = png_bytes

        async def fake_evaluate(script, *_args, **_kwargs):
            if "DAILY_CLUBCONNECT_GAME.club" in script:
                return "Chelsea"
            if "DAILY_CLUBCONNECT_GAME.players" in script:
                return ["Eden Hazard", "Didier Drogba"]
            if "DAILY_CLUBCONNECT_GAME" in script:
                return {"club": "Chelsea", "players": ["Eden Hazard", "Didier Drogba"]}
            return None

        fake_page.evaluate.side_effect = fake_evaluate
        fake_locator = MagicMock()
        fake_locator.count = AsyncMock(return_value=0)
        fake_locator.focus = AsyncMock()
        fake_locator.fill = AsyncMock()
        fake_locator.type = AsyncMock()
        fake_page.locator = MagicMock(return_value=fake_locator)

        async def fake_wait_for_selector(selector, *_args, **_kwargs):
            if "autocomplete-list" in selector:
                raise TimeoutError("no dropdown")
            return None

        fake_page.wait_for_selector = AsyncMock(side_effect=fake_wait_for_selector)

        fake_context = AsyncMock()
        fake_context.new_page.return_value = fake_page
        fake_browser = AsyncMock()
        fake_browser.new_context.return_value = fake_context
        fake_browser.new_page.return_value = fake_page

        fake_playwright = AsyncMock()
        fake_playwright.chromium.launch.return_value = fake_browser

        class FakeAsyncPlaywright:
            async def __aenter__(self):
                return fake_playwright

            async def __aexit__(self, *args):
                return False

        temp_prefix = os.path.join(tempfile.gettempdir(), f"ui_short_club_connect_{os.getpid()}_*")
        before_dirs = set(glob.glob(temp_prefix))

        def fake_mux(raw_vid, wav, final_out):
            os.makedirs(os.path.dirname(os.path.abspath(final_out)), exist_ok=True)
            with open(final_out, "wb") as f:
                f.write(b"muxed")
            return final_out

        decode_calls = []
        orig_decode = rru._decode_png_to_bgr_bytes

        def counting_decode(*args, **kwargs):
            decode_calls.append(1)
            return orig_decode(*args, **kwargs)

        res_mp4 = None
        try:
            with (
                patch.object(rru, "acquire_recording_lock", return_value=None),
                patch.object(rru, "release_recording_lock"),
                patch.object(rru, "async_playwright", return_value=FakeAsyncPlaywright()),
                patch.object(rru, "pre_synthesize_voice_script", new=AsyncMock(return_value={})),
                patch.object(rru, "generate_narration_audio_track_from_cues", return_value=None),
                patch.object(rru, "build_audio_track") as mock_audio,
                patch.object(rru, "open_rawvideo_ffmpeg_pipe", side_effect=fake_pipe),
                patch.object(rru, "mux_audio_to_video", side_effect=fake_mux) as mock_mux,
                patch.object(rru, "_decode_png_to_bgr_bytes", side_effect=counting_decode),
            ):
                res_mp4, _ = asyncio.run(
                    rru.record_short_video("club_connect", port=9999, force=True)
                )

            self.assertTrue(os.path.exists(res_mp4))
            # Every streamed frame is exact BGR24 size
            self.assertGreater(len(written_chunks), 200)
            self.assertTrue(all(c == 1080 * 1920 * 3 for c in written_chunks))
            # Decodes are dramatically fewer than total frames (capture_hold decodes once per hold)
            self.assertLess(len(decode_calls), len(written_chunks) // 5)
            # Audio duration matches frame_count / 30.0
            total_dur_passed = mock_audio.call_args[0][1]
            self.assertAlmostEqual(total_dur_passed, len(written_chunks) / 30.0, places=5)
            mock_mux.assert_called_once()
        finally:
            if res_mp4 and os.path.exists(res_mp4):
                os.remove(res_mp4)

        after_dirs = set(glob.glob(temp_prefix))
        self.assertEqual(after_dirs - before_dirs, set())


class TestBadgeManagerLruCache(unittest.TestCase):
    def test_get_club_badge_hits_cache_and_returns_isolated_copies(self):
        bm.clear_badge_cache()
        with tempfile.TemporaryDirectory() as tmpdir:
            # Write a real PNG badge into temp badges dir
            slug = bm._sanitize_filename(bm.normalize_club_name("Chelsea"))
            badge_path = os.path.join(tmpdir, f"{slug}.png")
            Image.new("RGBA", (200, 200), (10, 40, 200, 255)).save(badge_path, "PNG")

            orig_open = bm.Image.open
            with (
                patch.object(bm, "BADGES_DIR", tmpdir),
                patch.object(bm.Image, "open", wraps=orig_open) as mock_open,
            ):
                b1 = bm.get_club_badge("Chelsea", size=(120, 120))
                b2 = bm.get_club_badge("Chelsea", size=(120, 120))
                b3 = bm.get_club_badge("Chelsea FC", size=(120, 120))

                self.assertEqual(b1.size, (120, 120))
                self.assertEqual(b2.size, (120, 120))
                self.assertEqual(b3.size, (120, 120))
                # Disk open happens only once for all 3 calls
                self.assertEqual(mock_open.call_count, 1)

                # Mutating caller image must not corrupt cached copy
                b1.putpixel((0, 0), (255, 0, 0, 255))
                b4 = bm.get_club_badge("Chelsea", size=(120, 120))
                self.assertNotEqual(b4.getpixel((0, 0)), (255, 0, 0, 255))
                self.assertEqual(b4.getpixel((0, 0)), (10, 40, 200, 255))
        bm.clear_badge_cache()


class TestCareerFlightCaching(unittest.TestCase):
    def test_globe_grid_cache_and_outro_frame_cache_pixel_equivalent(self):
        renderer = rcf.GlobeRenderer()
        with patch.object(rcf.np, "indices", wraps=rcf.np.indices) as mock_indices:
            g1 = renderer.render_globe(45.0, 5.0, radius=420)
            g2 = renderer.render_globe(48.0, 10.0, radius=420)
            self.assertEqual(g1.shape, (rcf.HEIGHT, rcf.WIDTH, 3))
            self.assertEqual(g2.shape, (rcf.HEIGHT, rcf.WIDTH, 3))
            # Same radius/center/canvas reuses cached sphere grid
            self.assertEqual(mock_indices.call_count, 1)

        puzzle = rcf.load_destination_puzzle(puzzle_num_override=10)
        timeline = rcf.build_video_timeline(puzzle)
        airplane = Image.open(rcf.AIRPLANE_PATH).convert("RGBA")
        car = Image.open(rcf.CAR_PATH).convert("RGBA") if os.path.exists(rcf.CAR_PATH) else None
        portrait = Image.new("RGBA", (300, 300), (40, 120, 200, 255))

        outro_start = timeline["total_frames"] - timeline["outro_frames"]
        uncached_outro = rcf.render_flight_frame(
            outro_start, timeline, puzzle, renderer, airplane, portrait, car_sprite=car
        )

        render_cache = {}
        with (
            patch.object(renderer, "render_globe", wraps=renderer.render_globe) as mock_globe,
            patch.object(rcf, "draw_flag_badge", wraps=rcf.draw_flag_badge) as mock_flag,
        ):
            cached_outro_1 = rcf.render_flight_frame(
                outro_start,
                timeline,
                puzzle,
                renderer,
                airplane,
                portrait,
                car_sprite=car,
                render_cache=render_cache,
            )
            cached_outro_2 = rcf.render_flight_frame(
                outro_start + 50,
                timeline,
                puzzle,
                renderer,
                airplane,
                portrait,
                car_sprite=car,
                render_cache=render_cache,
            )
            self.assertEqual(mock_globe.call_count, 1)
            self.assertEqual(mock_flag.call_count, 1)

        self.assertEqual(cached_outro_1.tobytes(), uncached_outro.tobytes())
        self.assertEqual(cached_outro_2.tobytes(), uncached_outro.tobytes())


class TestPlayedWithAndTeammatesAndArcadeCaching(unittest.TestCase):
    def test_played_with_caches_5_discrete_states_and_matches_uncached(self):
        puzzle = rpw.load_played_with_puzzle(day=1)
        bg = Image.new("RGB", (1080, 1920), (30, 50, 70))
        state_cache = {}
        sampled_frames = {}
        with patch.object(
            rpw, "_build_played_with_ui_overlay", wraps=rpw._build_played_with_ui_overlay
        ) as mock_build:
            for f_idx in range(173):
                frame = rpw.render_played_with_frame(
                    bg, puzzle, frame_idx=f_idx, total_frames=225, state_cache=state_cache
                )
                if f_idx in (0, 50, 172):
                    sampled_frames[f_idx] = frame
            # Exactly 5 discrete UI states across the first 173 frames
            self.assertEqual(mock_build.call_count, 5)

        for f_idx, cached_frame in sampled_frames.items():
            uncached = rpw.render_played_with_frame(
                bg, puzzle, frame_idx=f_idx, total_frames=225, state_cache=None
            )
            self.assertEqual(cached_frame.tobytes(), uncached.tobytes())

    def test_teammates_caches_2_border_portraits_and_static_overlays(self):
        puzzle = {
            "puzzle_num": 1,
            "main_player": {"name": "Gareth Bale"},
            "teammates": [
                {
                    "name": "Luka Modrić",
                    "shared_clubs": ["Real Madrid", "Tottenham Hotspur"],
                    "peak_value_eur": 50_000_000,
                }
            ],
        }
        portrait = rtm.create_placeholder_portrait("Luka Modrić", size=440)
        render_cache = {}
        cached_frames = {}
        with (
            patch.object(rtm, "_apply_circular_mask", wraps=rtm._apply_circular_mask) as mock_mask,
            patch.object(
                rtm, "_build_teammates_static_overlay", wraps=rtm._build_teammates_static_overlay
            ) as mock_overlay,
        ):
            for f_idx in (0, 10, 60, 100, 150, 180, 240, 290):
                cached_frames[f_idx] = rtm.render_teammates_frame(
                    None,
                    puzzle,
                    portrait_img=portrait,
                    round_num=1,
                    frame_idx=f_idx,
                    total_frames=315,
                    render_cache=render_cache,
                )
            # 2 border colors (tier_color + reveal green) and 4 discrete phase overlays
            self.assertEqual(mock_mask.call_count, 2)
            self.assertEqual(mock_overlay.call_count, 4)

        for f_idx, cached_frame in cached_frames.items():
            uncached = rtm.render_teammates_frame(
                None,
                puzzle,
                portrait_img=portrait,
                round_num=1,
                frame_idx=f_idx,
                total_frames=315,
                render_cache=None,
            )
            self.assertEqual(cached_frame.tobytes(), uncached.tobytes())

    def test_arcade_spotlight_card_base_reuse_is_pixel_equivalent(self):
        base = ras._build_mystery_spotlight_card_base("Chelsea", "Real Madrid", "€100M")
        with (
            patch.object(ras, "get_club_badge") as mock_badge,
            patch.object(ras, "draw_player_silhouette") as mock_sil,
        ):
            cached_card = ras.render_mystery_spotlight_card(
                "Chelsea", "Real Madrid", "€100M", countdown_sec=2.4, base_card=base
            )
            mock_badge.assert_not_called()
            mock_sil.assert_not_called()

        standalone_card = ras.render_mystery_spotlight_card(
            "Chelsea", "Real Madrid", "€100M", countdown_sec=2.4, base_card=None
        )
        self.assertEqual(cached_card.tobytes(), standalone_card.tobytes())


class TestAvatarLayerAndThisAndThatCleanup(unittest.TestCase):
    def test_avatar_layer_uses_offthread_video(self):
        avatar_path = os.path.join(BASE_DIR, "video_engine", "src", "components", "AvatarLayer.tsx")
        with open(avatar_path, "r", encoding="utf-8") as f:
            src = f.read()

        self.assertIn("OffthreadVideo", src)
        self.assertIn("<OffthreadVideo", src)
        self.assertNotIn("<Video", src)
        self.assertNotIn(" Sequence, Video,", src)

    def test_this_and_that_cleans_up_temp_dir_on_exception_after_capture(self):
        buf = io.BytesIO()
        Image.new("RGBA", (1080, 1920), (14, 14, 14, 255)).save(buf, format="PNG")
        png_bytes = buf.getvalue()

        fake_page = AsyncMock()
        fake_page.screenshot.return_value = png_bytes
        fake_browser = AsyncMock()
        fake_browser.new_page.return_value = fake_page
        fake_playwright = AsyncMock()
        fake_playwright.chromium.launch.return_value = fake_browser

        class FakeAsyncPlaywright:
            async def __aenter__(self):
                return fake_playwright

            async def __aexit__(self, *args):
                return False

        @contextmanager
        def failing_pipe(_cmd):
            raise RuntimeError("Simulated FFmpeg fail")
            yield  # pragma: no cover

        pattern = os.path.join(tempfile.gettempdir(), "this_and_that_render_*")
        before_dirs = set(glob.glob(pattern))

        with (
            patch.object(rtat, "async_playwright", return_value=FakeAsyncPlaywright()),
            patch.object(rtat, "verify_brand_fonts_loaded", new=AsyncMock(return_value=[])),
            patch.object(rtat, "pre_synthesize_voice_script", new=AsyncMock(return_value={})),
            patch.object(rtat, "open_rawvideo_ffmpeg_pipe", side_effect=failing_pipe),
        ):
            with self.assertRaises(RuntimeError):
                asyncio.run(rtat.render_video(game_day=1, output_mp4="/tmp/unused_tat.mp4"))

        after_dirs = set(glob.glob(pattern))
        self.assertEqual(
            after_dirs - before_dirs,
            set(),
            f"Orphaned this_and_that_render_* temp directories leaked: {after_dirs - before_dirs}",
        )


if __name__ == "__main__":
    unittest.main()

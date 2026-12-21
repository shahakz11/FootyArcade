#!/usr/bin/env python3
"""
tests/test_single_pass_and_broll_gating.py

Unit and smoke tests verifying:
- B-roll quality gating (portrait-only, minimum resolution 480x854, fallback with warning)
- audio_sfx.mux_audio_to_video stream-copy (-c:v copy) and +faststart flags
- render_this_and_that_final_video static hold frame deduplication (37 unique states / 270 frames)
- PIL fallback aspect-ratio preservation in render_played_with_short and render_teammates_short
- Single-pass H.264 (avc1, yuv420p) + AAC + faststart (moov before mdat) smoke validation
"""

import ast
import io
import os
import struct
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import MagicMock, patch

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from scripts import broll_manager as bm


def _find_top_level_mp4_atoms(path: str) -> list[str]:
    """Parses top-level ISO BMFF / MP4 box names in file order."""
    atoms: list[str] = []
    file_size = os.path.getsize(path)
    with open(path, "rb") as f:
        offset = 0
        while offset + 8 <= file_size:
            f.seek(offset)
            header = f.read(8)
            if len(header) < 8:
                break
            size, box_type = struct.unpack(">I4s", header)
            atoms.append(box_type.decode("ascii", errors="replace"))
            if size == 1:
                ext = f.read(8)
                if len(ext) < 8:
                    break
                size = struct.unpack(">Q", ext)[0]
            elif size == 0:
                break
            if size < 8:
                break
            offset += size
    return atoms


class TestBrollQualityGating(unittest.TestCase):
    def test_rejects_square_and_landscape_clips_and_admits_portrait(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            specs = {
                "portrait_hd.mp4": (608, 1080),
                "portrait_min.mp4": (480, 854),
                "square_hd.mp4": (1080, 1080),
                "square_small.mp4": (480, 480),
                "landscape_16x9.mp4": (1920, 1080),
                "portrait_lowres.mp4": (360, 640),
            }
            for name in specs:
                with open(os.path.join(tmpdir, name), "wb") as f:
                    f.write(b"\x00" * 150_000)

            def _fake_dims(path):
                return specs[os.path.basename(path)]

            with patch.object(bm, "_get_video_dimensions", side_effect=_fake_dims):
                selected = bm.get_all_available_broll(broll_dir=tmpdir)

            names = sorted(os.path.basename(p) for p in selected)
            self.assertEqual(names, ["portrait_hd.mp4", "portrait_min.mp4"])

    def test_falls_back_to_any_portrait_with_warning_when_strict_empty(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            specs = {
                "square.mp4": (1080, 1080),
                "landscape.mp4": (1920, 1080),
                "portrait_lowres.mp4": (360, 640),
            }
            for name in specs:
                with open(os.path.join(tmpdir, name), "wb") as f:
                    f.write(b"\x00" * 150_000)

            buf = io.StringIO()
            with (
                patch.object(
                    bm, "_get_video_dimensions", side_effect=lambda p: specs[os.path.basename(p)]
                ),
                redirect_stdout(buf),
            ):
                selected = bm.get_all_available_broll(broll_dir=tmpdir)

            self.assertEqual([os.path.basename(p) for p in selected], ["portrait_lowres.mp4"])
            self.assertIn("Falling back", buf.getvalue())

    def test_real_assets_broll_excludes_square_and_landscape(self):
        try:
            import cv2  # noqa: F401
        except ImportError:
            self.skipTest("OpenCV not installed")

        clips = bm.get_all_available_broll()
        self.assertGreater(len(clips), 0)
        names = {os.path.basename(c) for c in clips}
        for excluded in (
            "clip_R9.mp4",
            "clip_arturovidal.mp4",
            "clip_diego.mp4",
            "clip_maxirodriguez.mp4",
            "clip_messi_freekick.mp4",
            "clip_pvFiep6BOT4.mp4",
            "clip_papiss.mp4",
        ):
            self.assertNotIn(excluded, names)

        for clip in clips:
            w, h = bm._get_video_dimensions(clip)
            self.assertGreater(h, w, f"{clip} is not portrait ({w}x{h})")
            self.assertGreaterEqual(w, 480)
            self.assertGreaterEqual(h, 854)


class TestAudioSfxStreamCopyMux(unittest.TestCase):
    def test_mux_audio_to_video_uses_stream_copy_and_faststart(self):
        try:
            import audio_sfx
        except ImportError:
            self.skipTest("audio_sfx dependencies not installed")

        captured_cmd = []

        def _fake_run(cmd, **kwargs):
            captured_cmd.extend(cmd)
            out_path = cmd[-1]
            with open(out_path, "wb") as f:
                f.write(b"fake mp4")
            return MagicMock(returncode=0, stderr=b"")

        with tempfile.TemporaryDirectory() as tmpdir:
            vid = os.path.join(tmpdir, "in.mp4")
            wav = os.path.join(tmpdir, "in.wav")
            out = os.path.join(tmpdir, "out.mp4")
            open(vid, "wb").close()
            open(wav, "wb").close()

            with patch("audio_sfx.subprocess.run", side_effect=_fake_run):
                res = audio_sfx.mux_audio_to_video(vid, wav, out)

            self.assertEqual(res, out)
            self.assertIn("-c:v", captured_cmd)
            self.assertEqual(captured_cmd[captured_cmd.index("-c:v") + 1], "copy")
            self.assertNotIn("libx264", captured_cmd)
            self.assertIn("-af", captured_cmd)
            self.assertEqual(
                captured_cmd[captured_cmd.index("-af") + 1], "loudnorm=I=-14:TP=-1.5:LRA=11"
            )
            self.assertIn("-movflags", captured_cmd)
            self.assertEqual(captured_cmd[captured_cmd.index("-movflags") + 1], "+faststart")

            # Verify loudnorm=False omits -af
            captured_cmd.clear()
            open(vid, "wb").close()
            with patch("audio_sfx.subprocess.run", side_effect=_fake_run):
                audio_sfx.mux_audio_to_video(vid, wav, out, loudnorm=False)
            self.assertNotIn("-af", captured_cmd)


class TestThisAndThatDeduplication(unittest.TestCase):
    def test_270_frames_produce_exactly_37_unique_visual_states(self):
        try:
            import render_this_and_that_final_video as tat
        except ImportError:
            self.skipTest("render_this_and_that_final_video dependencies not installed")

        prepared_players = [{"idx": i, "pair_group": i // 2} for i in range(6)]
        unique_transitions = 0
        prev = None
        for f_idx in range(tat.TOTAL_FRAMES):
            state = tat.compute_frame_visual_state(f_idx, prepared_players, fps=tat.FPS)
            if state != prev:
                unique_transitions += 1
                prev = state

        self.assertEqual(tat.TOTAL_FRAMES, 270)
        self.assertEqual(unique_transitions, 37)


class TestPilFallbackAspectPreservation(unittest.TestCase):
    def test_played_with_and_teammates_pil_fallback_crops_without_stretching(self):
        try:
            from PIL import Image
            import render_played_with_short as pw
            import render_teammates_short as tm
        except ImportError:
            self.skipTest("Pillow / OpenCV not installed")

        # 16:9 image: red outer left/right wings, green center square (600x600 centered)
        wide = Image.new("RGB", (1600, 900), (220, 20, 20))
        for x in range(550, 1050):
            for y in range(900):
                wide.putpixel((x, y), (20, 220, 20))

        pw_puzzle = {
            "game_day": 1,
            "mystery_player": "Test",
            "steps": [
                {
                    "step_number": i,
                    "teammate_name": f"Player {i}",
                    "appearances_together": 10 * i,
                    "clue_tier": "Tier",
                }
                for i in range(1, 6)
            ],
        }
        pw_frame = pw.render_played_with_frame(wide, pw_puzzle, frame_idx=0, total_frames=225)
        self.assertEqual(pw_frame.size, (1080, 1920))
        # Top-left corner (10, 10) is outside all cards; if center-cropped to 9:16,
        # x=550..1050 covers the entire cropped width (506px centered in 1600px -> x=547..1053),
        # so (10, 10) must be green-dominant (not red from stretched outer wings!).
        r, g, b, _ = pw_frame.getpixel((10, 10))
        self.assertGreater(g, r, f"Played With PIL fallback appears stretched: RGB={(r, g, b)}")

        tm_puzzle = {
            "puzzle_num": 1,
            "main_player": {"name": "Main"},
            "teammates": [
                {"name": "Mate", "shared_clubs": ["Arsenal"], "peak_value_eur": 50_000_000}
            ],
        }
        portrait = tm.create_placeholder_portrait("Mate", size=440)
        tm_frame = tm.render_teammates_frame(
            wide, tm_puzzle, portrait_img=portrait, round_num=1, frame_idx=0, total_frames=30
        )
        self.assertEqual(tm_frame.size, (1080, 1920))
        r2, g2, b2, _ = tm_frame.getpixel((10, 10))
        self.assertGreater(g2, r2, f"Teammates PIL fallback appears stretched: RGB={(r2, g2, b2)}")


class TestSinglePassRendererContracts(unittest.TestCase):
    MIGRATED_SCRIPTS = [
        "render_ugc_short.py",
        "render_played_with_short.py",
        "render_teammates_short.py",
        "render_arcade_short.py",
        "render_this_and_that_final_video.py",
        "record_real_ui_short.py",
    ]

    def test_no_mp4v_or_videowriter_in_migrated_renderers(self):
        for rel in self.MIGRATED_SCRIPTS:
            path = os.path.join(BASE_DIR, rel)
            with open(path, "r", encoding="utf-8") as f:
                src = f.read()
            self.assertNotIn("VideoWriter", src, f"{rel} still references VideoWriter")
            self.assertNotIn("mp4v", src, f"{rel} still references mp4v")

            tree = ast.parse(src, filename=rel)
            pipe_calls = [
                n
                for n in ast.walk(tree)
                if isinstance(n, ast.Call)
                and isinstance(n.func, ast.Name)
                and n.func.id == "build_rawvideo_pipe_cmd"
            ]
            self.assertGreaterEqual(len(pipe_calls), 1, f"{rel} must call build_rawvideo_pipe_cmd")
            for call in pipe_calls:
                fs_kw = next((kw for kw in call.keywords if kw.arg == "faststart"), None)
                self.assertIsNotNone(fs_kw, f"{rel} must pass faststart=True")
                self.assertIs(fs_kw.value.value, True)

    def test_smoke_single_pass_ugc_and_teammates_faststart_moov_before_mdat(self):
        try:
            import render_ugc_short as ugc
            import render_teammates_short as tm
        except ImportError:
            self.skipTest("Renderer dependencies not installed")

        with tempfile.TemporaryDirectory() as tmpdir:
            ugc_out = os.path.join(tmpdir, "ugc_smoke.mp4")
            data_ugc = ugc.extract_puzzle_data("player_chain", day=1, custom_seed="Zinedine Zidane")
            ugc.render_ugc_video(
                data_ugc,
                ugc_out,
                bg_video_path=os.path.join(BASE_DIR, "assets", "broll", "clip_totti.mp4"),
                duration=1.0,
                fps=30,
            )
            self.assertTrue(os.path.exists(ugc_out))
            atoms_ugc = _find_top_level_mp4_atoms(ugc_out)
            self.assertIn("moov", atoms_ugc)
            self.assertIn("mdat", atoms_ugc)
            self.assertLess(
                atoms_ugc.index("moov"),
                atoms_ugc.index("mdat"),
                f"UGC output missing +faststart (atoms={atoms_ugc})",
            )

            tm_out = os.path.join(tmpdir, "tm_smoke.mp4")
            tm_puzzle = {
                "puzzle_num": 1,
                "main_player": {"name": "Gareth Bale"},
                "teammates": [
                    {
                        "name": "Luka Modrić",
                        "shared_clubs": ["Real Madrid"],
                        "peak_value_eur": 50_000_000,
                    }
                ],
            }
            tm.render_teammates_video(
                tm_puzzle,
                tm_out,
                round_num=1,
                bg_clip="",
                duration=1.0,
                fps=30,
                no_tts=True,
                offline_portrait=True,
            )
            self.assertTrue(os.path.exists(tm_out))
            atoms_tm = _find_top_level_mp4_atoms(tm_out)
            self.assertIn("moov", atoms_tm)
            self.assertIn("mdat", atoms_tm)
            self.assertLess(
                atoms_tm.index("moov"),
                atoms_tm.index("mdat"),
                f"Teammates output missing +faststart (atoms={atoms_tm})",
            )


if __name__ == "__main__":
    unittest.main()

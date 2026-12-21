#!/usr/bin/env python3
"""
tests/test_single_pass_and_broll_gating.py

Unit and smoke tests verifying:
- B-roll quality gating (portrait 9:16 +/- 0.05, minimum 576x1024, preferred 720x1280,
  stdlib ISO BMFF header parsing without OpenCV, real assets/broll/ pool guardrail)
- fetch_broll ingest validation (yt-dlp 9:16 HD filters, pre-write OpenCV dimension gating,
  temp-file cleanup on rejection)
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
from scripts import fetch_broll as fb


def _make_mp4_box(box_type: bytes, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), box_type) + payload


def _make_synthetic_mp4_with_tkhd(
    width: int,
    height: int,
    *,
    version: int = 0,
    handler: bytes = b"vide",
    rotated_90: bool = False,
    min_size: int = 120_000,
) -> bytes:
    """Builds a minimal valid ISO BMFF buffer with moov/trak/{tkhd,mdia/hdlr}."""
    if rotated_90:
        matrix = (0, 1 << 16, 0, (-1) << 16, 0, 0, 0, 0, 1 << 30)
    else:
        matrix = (1 << 16, 0, 0, 0, 1 << 16, 0, 0, 0, 1 << 30)
    matrix_bytes = struct.pack(">9i", *matrix)
    dims_bytes = struct.pack(">II", width << 16, height << 16)
    if version == 0:
        tkhd_payload = bytes([0]) + (b"\x00" * 39) + matrix_bytes + dims_bytes
    else:
        tkhd_payload = bytes([1]) + (b"\x00" * 51) + matrix_bytes + dims_bytes

    tkhd = _make_mp4_box(b"tkhd", tkhd_payload)
    hdlr = _make_mp4_box(b"hdlr", (b"\x00" * 8) + handler + (b"\x00" * 12))
    mdia = _make_mp4_box(b"mdia", hdlr)
    trak = _make_mp4_box(b"trak", tkhd + mdia)
    moov = _make_mp4_box(b"moov", trak)
    ftyp = _make_mp4_box(b"ftyp", b"isom\x00\x00\x02\x00isom")
    pad_len = max(0, min_size - len(ftyp) - len(moov) - 8)
    mdat = _make_mp4_box(b"mdat", b"\x00" * pad_len)
    return ftyp + moov + mdat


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
    REMOVED_CLIPS = (
        "clip_messi_freekick.mp4",
        "clip_pvFiep6BOT4.mp4",
        "clip_R9.mp4",
        "clip_diego.mp4",
        "clip_maxirodriguez.mp4",
        "clip_arturovidal.mp4",
        "clip_papiss.mp4",
        "clip_Belleti.mp4",
        "clip_Rivaldo.mp4",
        "clip_falcao2.mp4",
        "clip_nilmar.mp4",
    )

    def test_rejects_landscape_square_wide_portrait_and_sd_with_and_without_cv2(self):
        specs = {
            "portrait_hd_720.mp4": (720, 1280),
            "portrait_hd_608.mp4": (608, 1080),
            "portrait_hd_606.mp4": (606, 1080),
            "portrait_hd_576.mp4": (576, 1024),
            "portrait_sd_480.mp4": (480, 854),
            "portrait_wide_4x5.mp4": (720, 878),
            "portrait_wide_3x4.mp4": (720, 960),
            "portrait_low_height.mp4": (576, 720),
            "square_hd.mp4": (1080, 1080),
            "square_small.mp4": (480, 480),
            "landscape_16x9.mp4": (1920, 1080),
        }
        expected = [
            "portrait_hd_576.mp4",
            "portrait_hd_606.mp4",
            "portrait_hd_608.mp4",
            "portrait_hd_720.mp4",
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            for name, (w, h) in specs.items():
                with open(os.path.join(tmpdir, name), "wb") as f:
                    f.write(_make_synthetic_mp4_with_tkhd(w, h))

            # 1) With cv2 mocked as unavailable (stdlib ISO BMFF parser path)
            with patch.dict(sys.modules, {"cv2": None}):
                selected_stdlib = bm.get_all_available_broll(broll_dir=tmpdir)
            self.assertEqual(sorted(os.path.basename(p) for p in selected_stdlib), expected)
            # Preferred 720x1280 clip is ordered first
            self.assertEqual(os.path.basename(selected_stdlib[0]), "portrait_hd_720.mp4")

            # 2) With prefer_hd=True, only 720x1280+ clips are returned when available
            with patch.dict(sys.modules, {"cv2": None}):
                selected_pref = bm.get_all_available_broll(broll_dir=tmpdir, prefer_hd=True)
            self.assertEqual([os.path.basename(p) for p in selected_pref], ["portrait_hd_720.mp4"])

            # 3) With mocked cv2 returning the exact same dimensions
            fake_cv2 = MagicMock()
            fake_cv2.CAP_PROP_FRAME_WIDTH = 3
            fake_cv2.CAP_PROP_FRAME_HEIGHT = 4

            def _fake_capture(path):
                w, h = specs[os.path.basename(path)]
                cap = MagicMock()
                cap.isOpened.return_value = True
                cap.get.side_effect = lambda prop: w if prop == 3 else h
                return cap

            fake_cv2.VideoCapture.side_effect = _fake_capture
            with patch.dict(sys.modules, {"cv2": fake_cv2}):
                selected_cv2 = bm.get_all_available_broll(broll_dir=tmpdir)
            self.assertEqual(sorted(os.path.basename(p) for p in selected_cv2), expected)

    def test_never_falls_back_to_degraded_readable_clips_and_keeps_synthetic_fallback(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            # Readable degraded MP4s must return [] (never fall back to SD or wide-portrait clips)
            for name, (w, h) in (
                ("square.mp4", (1080, 1080)),
                ("landscape.mp4", (1920, 1080)),
                ("sd_480.mp4", (480, 854)),
                ("wide_portrait.mp4", (720, 878)),
            ):
                with open(os.path.join(tmpdir, name), "wb") as f:
                    f.write(_make_synthetic_mp4_with_tkhd(w, h))

            buf = io.StringIO()
            with patch.dict(sys.modules, {"cv2": None}), redirect_stdout(buf):
                selected = bm.get_all_available_broll(broll_dir=tmpdir)
            self.assertEqual(selected, [])
            self.assertIn("No B-roll clips meet 9:16 portrait HD requirements", buf.getvalue())

        with tempfile.TemporaryDirectory() as tmpdir:
            # Zero-byte synthetic MP4s with no readable ISO BMFF header trigger fallback
            for name in ("clip_a.mp4", "clip_b.mp4"):
                with open(os.path.join(tmpdir, name), "wb") as f:
                    f.write(b"\x00" * 120_000)

            buf = io.StringIO()
            with patch.dict(sys.modules, {"cv2": None}), redirect_stdout(buf):
                selected = bm.get_all_available_broll(broll_dir=tmpdir)
            self.assertEqual(
                sorted(os.path.basename(p) for p in selected),
                ["clip_a.mp4", "clip_b.mp4"],
            )
            self.assertIn("Falling back", buf.getvalue())

    def test_stdlib_iso_bmff_parser_handles_v0_v1_rotation_audio_and_invalid(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            v0_path = os.path.join(tmpdir, "v0.mp4")
            with open(v0_path, "wb") as f:
                f.write(_make_synthetic_mp4_with_tkhd(608, 1080, version=0))
            self.assertEqual(bm._get_mp4_dimensions_stdlib(v0_path), (608, 1080))

            v1_path = os.path.join(tmpdir, "v1.mp4")
            with open(v1_path, "wb") as f:
                f.write(_make_synthetic_mp4_with_tkhd(720, 1280, version=1))
            self.assertEqual(bm._get_mp4_dimensions_stdlib(v1_path), (720, 1280))

            rot_path = os.path.join(tmpdir, "rot90.mp4")
            with open(rot_path, "wb") as f:
                f.write(_make_synthetic_mp4_with_tkhd(1280, 720, rotated_90=True))
            self.assertEqual(bm._get_mp4_dimensions_stdlib(rot_path), (720, 1280))

            audio_path = os.path.join(tmpdir, "audio_only.mp4")
            with open(audio_path, "wb") as f:
                f.write(_make_synthetic_mp4_with_tkhd(608, 1080, handler=b"soun"))
            self.assertIsNone(bm._get_mp4_dimensions_stdlib(audio_path))

            zero_path = os.path.join(tmpdir, "zeros.mp4")
            with open(zero_path, "wb") as f:
                f.write(b"\x00" * 120_000)
            self.assertIsNone(bm._get_mp4_dimensions_stdlib(zero_path))

    def test_real_assets_broll_pool_is_strictly_9x16_hd_with_and_without_cv2(self):
        committed = sorted(
            f
            for f in os.listdir(bm.BROLL_DIR)
            if f.endswith((".mp4", ".mov")) and not f.startswith("temp_")
        )
        self.assertGreaterEqual(
            len(committed),
            15,
            f"Expected at least 15 valid B-roll clips in assets/broll/, found {len(committed)}",
        )
        for removed in self.REMOVED_CLIPS:
            self.assertNotIn(
                removed,
                committed,
                f"Degraded clip {removed} must not be committed in assets/broll/",
            )

        with patch.dict(sys.modules, {"cv2": None}):
            stdlib_clips = bm.get_all_available_broll()
            for fname in committed:
                fpath = os.path.join(bm.BROLL_DIR, fname)
                dims = bm._get_video_dimensions(fpath)
                self.assertIsNotNone(dims, f"Could not parse MP4 dimensions for {fname}")
                w, h = dims
                is_valid, reason = bm.validate_broll_dimensions(w, h)
                self.assertTrue(is_valid, f"{fname} failed 9:16 HD guardrail: {reason}")
                self.assertGreaterEqual(w, bm.MIN_BROLL_WIDTH)
                self.assertGreaterEqual(h, bm.MIN_BROLL_HEIGHT)
                ratio = w / h
                self.assertGreaterEqual(ratio, bm.MIN_ASPECT_RATIO)
                self.assertLessEqual(ratio, bm.MAX_ASPECT_RATIO)

        self.assertEqual(sorted(os.path.basename(c) for c in stdlib_clips), committed)

        # Verify parity when cv2 is available (no skip if cv2 is absent in stdlib CI)
        default_clips = bm.get_all_available_broll()
        self.assertEqual(
            sorted(os.path.basename(c) for c in default_clips),
            sorted(os.path.basename(c) for c in stdlib_clips),
        )


class TestFetchBrollIngestValidation(unittest.TestCase):
    def _build_fake_cv2(self, width: int, height: int, total_frames: int = 30):
        fake_cv2 = MagicMock()
        fake_cv2.CAP_PROP_FPS = 5
        fake_cv2.CAP_PROP_FRAME_WIDTH = 3
        fake_cv2.CAP_PROP_FRAME_HEIGHT = 4
        fake_cv2.CAP_PROP_FRAME_COUNT = 7
        fake_cv2.VideoWriter_fourcc.return_value = 1234

        cap = MagicMock()
        cap.isOpened.return_value = True
        prop_map = {5: 30.0, 3: width, 4: height, 7: total_frames}
        cap.get.side_effect = lambda prop: prop_map.get(prop, 0)
        cap.read.return_value = (True, b"frame")
        fake_cv2.VideoCapture.return_value = cap

        writer = MagicMock()
        fake_cv2.VideoWriter.return_value = writer
        return fake_cv2, cap, writer

    def test_trim_video_opencv_rejects_non_9x16_and_sd_without_writing_output(self):
        rejected_cases = [
            (1920, 1080),
            (1080, 1080),
            (480, 480),
            (720, 878),
            (720, 960),
            (480, 854),
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            for w, h in rejected_cases:
                in_path = os.path.join(tmpdir, f"in_{w}x{h}.mp4")
                out_path = os.path.join(tmpdir, f"out_{w}x{h}.mp4")
                open(in_path, "wb").close()
                fake_cv2, cap, writer = self._build_fake_cv2(w, h)
                buf = io.StringIO()
                with patch.object(fb, "cv2", fake_cv2), redirect_stdout(buf):
                    ok = fb.trim_video_opencv(in_path, out_path, max_duration_sec=5)
                self.assertFalse(ok, f"Expected {w}x{h} to be rejected")
                fake_cv2.VideoWriter.assert_not_called()
                writer.write.assert_not_called()
                cap.release.assert_called_once()
                self.assertFalse(os.path.exists(out_path))
                self.assertIn("Rejected B-roll", buf.getvalue())

    def test_trim_video_opencv_accepts_valid_9x16_hd_clips(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            for w, h in ((576, 1024), (720, 1280)):
                in_path = os.path.join(tmpdir, f"in_{w}x{h}.mp4")
                out_path = os.path.join(tmpdir, f"out_{w}x{h}.mp4")
                open(in_path, "wb").close()
                fake_cv2, cap, writer = self._build_fake_cv2(w, h, total_frames=10)
                with patch.object(fb, "cv2", fake_cv2):
                    ok = fb.trim_video_opencv(in_path, out_path, max_duration_sec=5)
                self.assertTrue(ok, f"Expected {w}x{h} to be accepted")
                fake_cv2.VideoWriter.assert_called_once()
                self.assertEqual(writer.write.call_count, 10)
                writer.release.assert_called_once()
                cap.release.assert_called_once()

    def test_download_and_search_enforce_filters_and_delete_rejected_temp_files(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            captured_cmds = []

            def _fake_run_url(cmd, **kwargs):
                captured_cmds.append(cmd)
                temp_path = os.path.join(tmpdir, "temp_download_bad123.mp4")
                with open(temp_path, "wb") as f:
                    f.write(b"temp")
                return MagicMock(returncode=0)

            fake_cv2, _, _ = self._build_fake_cv2(1920, 1080)
            buf = io.StringIO()
            with (
                patch.object(fb, "BROLL_DIR", tmpdir),
                patch.object(fb, "cv2", fake_cv2),
                patch.object(fb.subprocess, "run", side_effect=_fake_run_url),
                redirect_stdout(buf),
            ):
                ok = fb.download_and_process_url(
                    "https://youtube.com/shorts/bad123", output_name="bad123"
                )

            self.assertFalse(ok)
            self.assertEqual(os.listdir(tmpdir), [])
            self.assertIn("Discarded temp download", buf.getvalue())
            url_cmd = captured_cmds[0]
            self.assertIn(fb.YTDLP_FORMAT_SELECTOR, url_cmd)
            self.assertIn(fb.YTDLP_URL_MATCH_FILTER, url_cmd)
            self.assertIn("width>=720", fb.YTDLP_FORMAT_SELECTOR)
            self.assertIn("height>=1280", fb.YTDLP_FORMAT_SELECTOR)
            self.assertIn("width>=576", fb.YTDLP_URL_MATCH_FILTER)
            self.assertIn("height>=1024", fb.YTDLP_URL_MATCH_FILTER)

            captured_cmds.clear()

            def _fake_run_search(cmd, **kwargs):
                captured_cmds.append(cmd)
                temp_path = os.path.join(tmpdir, "temp_search_sd480.mp4")
                with open(temp_path, "wb") as f:
                    f.write(b"temp")
                return MagicMock(returncode=0)

            fake_cv2_sd, _, _ = self._build_fake_cv2(480, 854)
            buf2 = io.StringIO()
            with (
                patch.object(fb, "BROLL_DIR", tmpdir),
                patch.object(fb, "cv2", fake_cv2_sd),
                patch.object(fb.subprocess, "run", side_effect=_fake_run_search),
                redirect_stdout(buf2),
            ):
                saved_count = fb.search_and_download_broll("football skills", limit=1)

            self.assertEqual(saved_count, 0)
            self.assertEqual(os.listdir(tmpdir), [])
            self.assertIn("Discarded temp download", buf2.getvalue())
            search_cmd = captured_cmds[0]
            self.assertIn(fb.YTDLP_FORMAT_SELECTOR, search_cmd)
            self.assertIn(fb.YTDLP_SEARCH_MATCH_FILTER, search_cmd)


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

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
        "clip_hd_beach_dribble.mp4",
        "clip_hd_beach_kick.mp4",
        "clip_hd_beach_match1.mp4",
        "clip_hd_beach_match2.mp4",
        "clip_hd_beach_pass.mp4",
        "clip_hd_beach_skills.mp4",
        "clip_hd_beach_volley.mp4",
        "clip_hd_foosball.mp4",
    )

    def test_rejects_landscape_square_wide_portrait_and_sd_with_and_without_cv2(self):
        specs = {
            "vertical_hd_720.mp4": (720, 1280),
            "vertical_hd_608.mp4": (608, 1080),
            "vertical_hd_606.mp4": (606, 1080),
            "vertical_hd_576.mp4": (576, 1024),
            "vertical_sd_480.mp4": (480, 854),
            "vertical_wide_4x5.mp4": (720, 878),
            "vertical_wide_3x4.mp4": (720, 960),
            "vertical_low_height.mp4": (576, 720),
            "square_hd.mp4": (1080, 1080),
            "square_small.mp4": (480, 480),
            "landscape_16x9.mp4": (1920, 1080),
        }
        expected = [
            "vertical_hd_576.mp4",
            "vertical_hd_606.mp4",
            "vertical_hd_608.mp4",
            "vertical_hd_720.mp4",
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
            self.assertEqual(os.path.basename(selected_stdlib[0]), "vertical_hd_720.mp4")

            # 2) With prefer_hd=True, only 720x1280+ clips are returned when available
            with patch.dict(sys.modules, {"cv2": None}):
                selected_pref = bm.get_all_available_broll(broll_dir=tmpdir, prefer_hd=True)
            self.assertEqual([os.path.basename(p) for p in selected_pref], ["vertical_hd_720.mp4"])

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
                ("wide_vertical.mp4", (720, 878)),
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
            9,
            f"Expected at least 9 valid on-brand B-roll clips in assets/broll/, found {len(committed)}",
        )
        for removed in self.REMOVED_CLIPS:
            self.assertNotIn(
                removed,
                committed,
                f"Degraded clip {removed} must not be committed in assets/broll/",
            )

        preferred_hd_names = []
        with patch.dict(sys.modules, {"cv2": None}):
            stdlib_clips = bm.get_all_available_broll()
            stdlib_preferred = bm.get_all_available_broll(prefer_hd=True)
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
                if bm._is_preferred_hd_clip(dims):
                    preferred_hd_names.append(fname)

        self.assertEqual(sorted(os.path.basename(c) for c in stdlib_clips), committed)
        self.assertEqual(sorted(os.path.basename(c) for c in stdlib_preferred), preferred_hd_names)

        # Enforce minimum preferred HD (720x1280+) count (8 real HD + 9 procedural HD baseline
        # while archived legacy Wikimedia pans replenish) and >=50% HD pool coverage
        min_preferred_hd_count = 17
        min_preferred_hd_ratio = 0.50
        hd_ratio = len(preferred_hd_names) / len(committed)
        self.assertGreaterEqual(
            len(preferred_hd_names),
            min_preferred_hd_count,
            f"Expected at least {min_preferred_hd_count} preferred 720x1280+ HD clips in "
            f"assets/broll/, found {len(preferred_hd_names)}",
        )
        self.assertGreaterEqual(
            hd_ratio,
            min_preferred_hd_ratio,
            f"Expected at least {min_preferred_hd_ratio:.0%} preferred 720x1280+ HD coverage in "
            f"assets/broll/, found {len(preferred_hd_names)}/{len(committed)} ({hd_ratio:.1%})",
        )

        # Verify parity when cv2 is available (no skip if cv2 is absent in stdlib CI)
        default_clips = bm.get_all_available_broll()
        self.assertEqual(
            sorted(os.path.basename(c) for c in default_clips),
            sorted(os.path.basename(c) for c in stdlib_clips),
        )


class TestFetchBrollIngestValidation(unittest.TestCase):
    def _make_h264_mp4(self, width: int, height: int) -> bytes:
        """Builds a synthetic MP4 with avc1 in moov so _is_h264_mp4 detects H.264."""
        raw = _make_synthetic_mp4_with_tkhd(width, height)
        # Inject an avc1 box inside moov by rebuilding with an extra udta box containing avc1
        matrix = (1 << 16, 0, 0, 0, 1 << 16, 0, 0, 0, 1 << 30)
        tkhd = _make_mp4_box(
            b"tkhd",
            bytes([0])
            + (b"\x00" * 39)
            + struct.pack(">9i", *matrix)
            + struct.pack(">II", width << 16, height << 16),
        )
        hdlr = _make_mp4_box(b"hdlr", (b"\x00" * 8) + b"vide" + (b"\x00" * 12))
        stsd = _make_mp4_box(
            b"stsd", b"\x00\x00\x00\x00\x00\x00\x00\x01" + _make_mp4_box(b"avc1", b"\x00" * 16)
        )
        mdia = _make_mp4_box(b"mdia", hdlr + stsd)
        trak = _make_mp4_box(b"trak", tkhd + mdia)
        moov = _make_mp4_box(b"moov", trak)
        ftyp = _make_mp4_box(b"ftyp", b"isom\x00\x00\x02\x00isom")
        pad_len = max(0, len(raw) - len(ftyp) - len(moov) - 8)
        mdat = _make_mp4_box(b"mdat", b"\x00" * pad_len)
        return ftyp + moov + mdat

    def test_no_mp4v_or_videowriter_in_fetch_broll(self):
        path = os.path.join(BASE_DIR, "scripts", "fetch_broll.py")
        with open(path, encoding="utf-8") as f:
            src = f.read()
        self.assertNotIn("mp4v", src, "scripts/fetch_broll.py must not reference legacy mp4v")
        self.assertNotIn("VideoWriter", src, "scripts/fetch_broll.py must not use cv2.VideoWriter")

    def test_trim_video_ffmpeg_rejects_sub_720p_and_non_9x16_without_writing_output(self):
        rejected_cases = [
            (1920, 1080),
            (1080, 1080),
            (480, 480),
            (720, 878),
            (720, 960),
            (480, 854),
            (576, 1024),
            (608, 1080),
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            for w, h in rejected_cases:
                in_path = os.path.join(tmpdir, f"in_{w}x{h}.mp4")
                out_path = os.path.join(tmpdir, f"out_{w}x{h}.mp4")
                with open(in_path, "wb") as f:
                    f.write(self._make_h264_mp4(w, h))

                buf = io.StringIO()
                with (
                    patch.dict(sys.modules, {"cv2": None}),
                    patch.object(fb.subprocess, "run") as mock_run,
                    redirect_stdout(buf),
                ):
                    ok = fb.trim_video_ffmpeg(in_path, out_path, max_duration_sec=8)
                self.assertFalse(ok, f"Expected {w}x{h} to be rejected")
                mock_run.assert_not_called()
                self.assertFalse(os.path.exists(out_path))
                self.assertIn("Rejected B-roll", buf.getvalue())

    def test_trim_video_ffmpeg_stream_copies_h264_mp4_and_validates_output(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            for w, h in ((720, 1280), (1080, 1920)):
                in_path = os.path.join(tmpdir, f"in_{w}x{h}.mp4")
                out_path = os.path.join(tmpdir, f"out_{w}x{h}.mp4")
                h264_bytes = self._make_h264_mp4(w, h)
                with open(in_path, "wb") as f:
                    f.write(h264_bytes)

                captured_cmds = []

                def _fake_ffmpeg(cmd, **kwargs):
                    captured_cmds.append(cmd)
                    with open(cmd[-1], "wb") as f:
                        f.write(h264_bytes)
                    return MagicMock(returncode=0, stdout="", stderr="")

                with (
                    patch.dict(sys.modules, {"cv2": None}),
                    patch.object(fb.shutil, "which", return_value=None),
                    patch.object(fb, "get_ffmpeg_exe", return_value="/usr/bin/ffmpeg"),
                    patch.object(fb.subprocess, "run", side_effect=_fake_ffmpeg),
                ):
                    ok = fb.trim_video_ffmpeg(in_path, out_path, max_duration_sec=9)

                self.assertTrue(ok, f"Expected {w}x{h} H.264 MP4 to be accepted")
                self.assertTrue(os.path.exists(out_path))
                self.assertEqual(len(captured_cmds), 1)
                cmd = captured_cmds[0]
                self.assertEqual(cmd[0], "/usr/bin/ffmpeg")
                self.assertEqual(cmd[cmd.index("-c:v") + 1], "copy")
                self.assertIn("-an", cmd)
                self.assertEqual(cmd[cmd.index("-movflags") + 1], "+faststart")
                self.assertNotIn("libx264", cmd)

    def test_trim_video_ffmpeg_falls_back_to_libx264_for_non_h264_and_copy_failure(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            # 1) Non-H.264 MP4 (no avc1 in moov) goes directly to libx264 yuv420p crf 20
            non_h264_in = os.path.join(tmpdir, "in_vp9.mp4")
            non_h264_out = os.path.join(tmpdir, "out_vp9.mp4")
            with open(non_h264_in, "wb") as f:
                f.write(_make_synthetic_mp4_with_tkhd(720, 1280))

            valid_out_bytes = self._make_h264_mp4(720, 1280)
            captured_cmds = []

            def _fake_reencode(cmd, **kwargs):
                captured_cmds.append(cmd)
                with open(cmd[-1], "wb") as f:
                    f.write(valid_out_bytes)
                return MagicMock(returncode=0, stdout="", stderr="")

            with (
                patch.dict(sys.modules, {"cv2": None}),
                patch.object(fb.shutil, "which", return_value=None),
                patch.object(fb, "get_ffmpeg_exe", return_value="/usr/bin/ffmpeg"),
                patch.object(fb.subprocess, "run", side_effect=_fake_reencode),
            ):
                ok = fb.trim_video_ffmpeg(non_h264_in, non_h264_out, max_duration_sec=8)

            self.assertTrue(ok)
            self.assertTrue(os.path.exists(non_h264_out))
            self.assertEqual(len(captured_cmds), 1)
            re_cmd = captured_cmds[0]
            self.assertEqual(re_cmd[re_cmd.index("-c:v") + 1], "libx264")
            self.assertEqual(re_cmd[re_cmd.index("-pix_fmt") + 1], "yuv420p")
            self.assertEqual(re_cmd[re_cmd.index("-crf") + 1], "20")
            self.assertIn("-an", re_cmd)
            self.assertEqual(re_cmd[re_cmd.index("-movflags") + 1], "+faststart")

            # 2) H.264 MP4 where stream copy fails falls back cleanly to libx264
            h264_in = os.path.join(tmpdir, "in_h264_copy_fail.mp4")
            h264_out = os.path.join(tmpdir, "out_h264_copy_fail.mp4")
            with open(h264_in, "wb") as f:
                f.write(valid_out_bytes)

            captured_cmds.clear()

            def _fake_copy_fail_then_reencode(cmd, **kwargs):
                captured_cmds.append(cmd)
                if "copy" in cmd:
                    return MagicMock(returncode=1, stdout="", stderr="non-keyframe cut")
                with open(cmd[-1], "wb") as f:
                    f.write(valid_out_bytes)
                return MagicMock(returncode=0, stdout="", stderr="")

            with (
                patch.dict(sys.modules, {"cv2": None}),
                patch.object(fb.shutil, "which", return_value=None),
                patch.object(fb, "get_ffmpeg_exe", return_value="/usr/bin/ffmpeg"),
                patch.object(fb.subprocess, "run", side_effect=_fake_copy_fail_then_reencode),
            ):
                ok2 = fb.trim_video_ffmpeg(h264_in, h264_out, max_duration_sec=8)

            self.assertTrue(ok2)
            self.assertTrue(os.path.exists(h264_out))
            self.assertEqual(len(captured_cmds), 2)
            self.assertEqual(captured_cmds[0][captured_cmds[0].index("-c:v") + 1], "copy")
            self.assertEqual(captured_cmds[1][captured_cmds[1].index("-c:v") + 1], "libx264")
            self.assertFalse(os.path.exists(f"{h264_out}.tmp.mp4"))

    def test_download_and_search_enforce_720p_filters_and_delete_rejected_temp_files(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            captured_cmds = []

            def _fake_run_url(cmd, **kwargs):
                captured_cmds.append(cmd)
                temp_path = os.path.join(tmpdir, "temp_download_bad123.mp4")
                with open(temp_path, "wb") as f:
                    f.write(_make_synthetic_mp4_with_tkhd(1920, 1080))
                return MagicMock(returncode=0)

            buf = io.StringIO()
            with (
                patch.dict(sys.modules, {"cv2": None}),
                patch.object(fb, "BROLL_DIR", tmpdir),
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
            self.assertNotIn("width>=576", fb.YTDLP_FORMAT_SELECTOR)
            self.assertNotIn("height>=1024", fb.YTDLP_FORMAT_SELECTOR)
            self.assertIn("width>=720", fb.YTDLP_URL_MATCH_FILTER)
            self.assertIn("height>=1280", fb.YTDLP_URL_MATCH_FILTER)
            self.assertNotIn("width>=576", fb.YTDLP_URL_MATCH_FILTER)

            captured_cmds.clear()

            def _fake_run_search(cmd, **kwargs):
                captured_cmds.append(cmd)
                temp_path = os.path.join(tmpdir, "temp_search_legacy608.mp4")
                with open(temp_path, "wb") as f:
                    f.write(_make_synthetic_mp4_with_tkhd(608, 1080))
                return MagicMock(returncode=0)

            buf2 = io.StringIO()
            with (
                patch.dict(sys.modules, {"cv2": None}),
                patch.object(fb, "BROLL_DIR", tmpdir),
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

    def test_pexels_and_pixabay_stream_filtering_and_missing_api_key_handling(self):
        pexels_files = [
            {
                "width": 1920,
                "height": 1080,
                "file_type": "video/mp4",
                "link": "https://ex/land.mp4",
            },
            {"width": 540, "height": 960, "file_type": "video/mp4", "link": "https://ex/sd.mp4"},
            {"width": 608, "height": 1080, "file_type": "video/mp4", "link": "https://ex/608.mp4"},
            {"width": 720, "height": 1280, "file_type": "video/mp4", "link": "https://ex/720.mp4"},
            {
                "width": 1080,
                "height": 1920,
                "file_type": "video/mp4",
                "link": "https://ex/1080.mp4",
            },
            {"width": 2160, "height": 3840, "file_type": "video/mp4", "link": "https://ex/4k.mp4"},
        ]
        chosen_pexels = fb.select_pexels_video_file(pexels_files)
        self.assertIsNotNone(chosen_pexels)
        self.assertEqual(chosen_pexels["link"], "https://ex/1080.mp4")

        # Rejects when only sub-720p or landscape streams exist
        self.assertIsNone(fb.select_pexels_video_file(pexels_files[:3]))

        pixabay_videos = {
            "tiny": {"width": 360, "height": 640, "url": "https://ex/tiny.mp4"},
            "small": {"width": 608, "height": 1080, "url": "https://ex/small.mp4"},
            "medium": {"width": 720, "height": 1280, "url": "https://ex/med.mp4"},
            "large": {"width": 1080, "height": 1920, "url": "https://ex/large.mp4"},
        }
        chosen_pixabay = fb.select_pixabay_video_stream(pixabay_videos)
        self.assertIsNotNone(chosen_pixabay)
        self.assertEqual(chosen_pixabay["url"], "https://ex/large.mp4")
        self.assertIsNone(
            fb.select_pixabay_video_stream(
                {"small": pixabay_videos["small"], "tiny": pixabay_videos["tiny"]}
            )
        )

        # Missing API keys exit cleanly with a clear message and return 0
        buf = io.StringIO()
        with patch.dict(os.environ, {}, clear=False), redirect_stdout(buf):
            os.environ.pop("PEXELS_API_KEY", None)
            os.environ.pop("PIXABAY_API_KEY", None)
            self.assertEqual(fb.fetch_pexels_broll("football"), 0)
            self.assertEqual(fb.fetch_pixabay_broll("football"), 0)
        out = buf.getvalue()
        self.assertIn("PEXELS_API_KEY is not set", out)
        self.assertIn("PIXABAY_API_KEY is not set", out)

    def test_fetch_broll_reuses_shared_cleanup_temp_file_helper(self):
        from scripts import broll_ffmpeg as bf

        self.assertIs(fb._cleanup_temp_file, bf._cleanup_temp_file)

    def test_stock_fetchers_reject_off_brand_queries_without_api_calls(self):
        cases = [
            ("Pexels", fb.fetch_pexels_broll),
            ("Pixabay", fb.fetch_pixabay_broll),
        ]
        for provider_name, fetcher in cases:
            with self.subTest(provider=provider_name):
                buf = io.StringIO()
                with (
                    patch.object(fb, "_fetch_json") as mock_fetch_json,
                    redirect_stdout(buf),
                ):
                    saved = fetcher("beach soccer sunset", limit=2, api_key="test-key")
                self.assertEqual(saved, 0)
                mock_fetch_json.assert_not_called()
                self.assertIn(f"Rejected off-brand {provider_name} query", buf.getvalue())

    def test_stock_fetchers_skip_off_brand_metadata_download_trim_and_cleanup_temp_files(self):
        pexels_payload = {
            "videos": [
                {
                    "id": 101,
                    "url": "https://www.pexels.com/video/beach-soccer-match-101/",
                    "video_files": [
                        {
                            "width": 1080,
                            "height": 1920,
                            "file_type": "video/mp4",
                            "link": "https://ex/pexels_offbrand.mp4",
                        }
                    ],
                },
                {
                    "id": 202,
                    "url": "https://www.pexels.com/video/football-pitch-training-202/",
                    "video_files": [
                        {
                            "width": 1080,
                            "height": 1920,
                            "file_type": "video/mp4",
                            "link": "https://ex/pexels_good.mp4",
                        }
                    ],
                },
            ]
        }
        pixabay_payload = {
            "hits": [
                {
                    "id": 303,
                    "tags": "beach, foosball, summer",
                    "videos": {
                        "large": {
                            "width": 1080,
                            "height": 1920,
                            "url": "https://ex/pixabay_offbrand.mp4",
                        }
                    },
                },
                {
                    "id": 404,
                    "tags": "football, stadium, training",
                    "videos": {
                        "large": {
                            "width": 1080,
                            "height": 1920,
                            "url": "https://ex/pixabay_good.mp4",
                        }
                    },
                },
            ]
        }

        cases = [
            (
                "Pexels",
                "pexels",
                fb.fetch_pexels_broll,
                pexels_payload,
                101,
                202,
                "https://ex/pexels_good.mp4",
                {"Authorization": "secret-key"},
            ),
            (
                "Pixabay",
                "pixabay",
                fb.fetch_pixabay_broll,
                pixabay_payload,
                303,
                404,
                "https://ex/pixabay_good.mp4",
                None,
            ),
        ]

        for (
            provider_name,
            prefix,
            fetcher,
            payload,
            off_brand_id,
            good_id,
            expected_stream_url,
            expected_headers,
        ) in cases:
            with self.subTest(provider=provider_name), tempfile.TemporaryDirectory() as tmpdir:
                downloaded = []
                trimmed = []

                def _fake_download(url, dest_path, headers=None, timeout=60):
                    downloaded.append((url, dest_path))
                    with open(dest_path, "wb") as f:
                        f.write(b"raw-video")

                def _fake_trim(in_path, out_path, max_duration_sec=10):
                    trimmed.append((in_path, out_path, max_duration_sec))
                    self.assertTrue(os.path.exists(in_path))
                    with open(out_path, "wb") as f:
                        f.write(b"trimmed-video")
                    return True

                buf = io.StringIO()
                with (
                    patch.object(fb, "BROLL_DIR", tmpdir),
                    patch.object(fb, "_fetch_json", return_value=payload) as mock_fetch_json,
                    patch.object(fb, "_download_http_stream", side_effect=_fake_download),
                    patch.object(fb, "trim_video_ffmpeg", side_effect=_fake_trim),
                    redirect_stdout(buf),
                ):
                    saved = fetcher(
                        "football training", limit=1, max_duration_sec=8, api_key="secret-key"
                    )

                self.assertEqual(saved, 1)
                mock_fetch_json.assert_called_once()
                if expected_headers is not None:
                    self.assertEqual(mock_fetch_json.call_args.kwargs["headers"], expected_headers)
                else:
                    self.assertNotIn("headers", mock_fetch_json.call_args.kwargs)

                expected_temp = os.path.join(tmpdir, f"temp_{prefix}_{good_id}.mp4")
                expected_final = os.path.join(tmpdir, f"clip_{prefix}_{good_id}.mp4")
                self.assertEqual(downloaded, [(expected_stream_url, expected_temp)])
                self.assertEqual(trimmed, [(expected_temp, expected_final, 8)])
                self.assertFalse(os.path.exists(expected_temp))
                self.assertTrue(os.path.exists(expected_final))
                self.assertEqual(os.listdir(tmpdir), [f"clip_{prefix}_{good_id}.mp4"])

                out = buf.getvalue()
                self.assertIn(f"Skipping off-brand {provider_name} clip {off_brand_id}", out)
                self.assertIn(f"Downloading {provider_name} clip {good_id} (1080x1920)", out)
                self.assertIn(f"Saved B-Roll clip: clip_{prefix}_{good_id}.mp4", out)

    def test_stock_fetchers_clean_up_temp_files_on_trim_failure_and_download_error(self):
        cases = [
            (
                "Pexels",
                "pexels",
                fb.fetch_pexels_broll,
                {
                    "videos": [
                        {
                            "id": 505,
                            "video_files": [
                                {
                                    "width": 1080,
                                    "height": 1920,
                                    "file_type": "video/mp4",
                                    "link": "https://ex/pexels_fail.mp4",
                                }
                            ],
                        }
                    ]
                },
            ),
            (
                "Pixabay",
                "pixabay",
                fb.fetch_pixabay_broll,
                {
                    "hits": [
                        {
                            "id": 606,
                            "videos": {
                                "large": {
                                    "width": 1080,
                                    "height": 1920,
                                    "url": "https://ex/pixabay_fail.mp4",
                                }
                            },
                        }
                    ]
                },
            ),
        ]

        for provider_name, prefix, fetcher, payload in cases:
            with self.subTest(provider=provider_name, mode="trim_fail"):
                with tempfile.TemporaryDirectory() as tmpdir:

                    def _fake_download(url, dest_path, headers=None, timeout=60):
                        with open(dest_path, "wb") as f:
                            f.write(b"raw-video")

                    buf = io.StringIO()
                    with (
                        patch.object(fb, "BROLL_DIR", tmpdir),
                        patch.object(fb, "_fetch_json", return_value=payload),
                        patch.object(fb, "_download_http_stream", side_effect=_fake_download),
                        patch.object(fb, "trim_video_ffmpeg", return_value=False),
                        redirect_stdout(buf),
                    ):
                        saved = fetcher("football training", limit=1, api_key="secret-key")

                    self.assertEqual(saved, 0)
                    self.assertEqual(os.listdir(tmpdir), [])
                    self.assertIn(f"Discarded temp download 'temp_{prefix}_", buf.getvalue())

            with self.subTest(provider=provider_name, mode="download_error"):
                with tempfile.TemporaryDirectory() as tmpdir:

                    def _fake_failing_download(url, dest_path, headers=None, timeout=60):
                        with open(dest_path, "wb") as f:
                            f.write(b"partial-video")
                        raise OSError("network interrupted")

                    buf = io.StringIO()
                    with (
                        patch.object(fb, "BROLL_DIR", tmpdir),
                        patch.object(fb, "_fetch_json", return_value=payload),
                        patch.object(
                            fb, "_download_http_stream", side_effect=_fake_failing_download
                        ),
                        redirect_stdout(buf),
                    ):
                        saved = fetcher("football training", limit=1, api_key="secret-key")

                    self.assertEqual(saved, 0)
                    self.assertEqual(os.listdir(tmpdir), [])
                    self.assertIn(f"Failed to download {provider_name} clip", buf.getvalue())

    def test_list_available_broll_audit_reports_dimensions_and_hd_coverage(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, "clip_hd.mp4"), "wb") as f:
                f.write(self._make_h264_mp4(1080, 1920))
            with open(os.path.join(tmpdir, "clip_legacy.mp4"), "wb") as f:
                f.write(_make_synthetic_mp4_with_tkhd(608, 1080))

            buf = io.StringIO()
            with (
                patch.dict(sys.modules, {"cv2": None}),
                patch.object(fb, "BROLL_DIR", tmpdir),
                redirect_stdout(buf),
            ):
                listed = fb.list_available_broll(audit=True)

            self.assertEqual(listed, ["clip_hd.mp4", "clip_legacy.mp4"])
            out = buf.getvalue()
            self.assertIn("1080x1920", out)
            self.assertIn("PREFERRED HD (720p+)", out)
            self.assertIn("608x1080", out)
            self.assertIn("LEGACY (<720p)", out)
            self.assertIn("1/2 preferred HD (>=720x1280, 50.0%)", out)
            self.assertIn("0 off-brand (100.0% on-brand)", out)

    def test_list_available_broll_audit_flags_off_brand_clips(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, "clip_hd_pitch_aerial.mp4"), "wb") as f:
                f.write(self._make_h264_mp4(1080, 1920))
            with open(os.path.join(tmpdir, "clip_hd_beach_dribble.mp4"), "wb") as f:
                f.write(self._make_h264_mp4(1080, 1920))
            with open(os.path.join(tmpdir, "clip_hd_foosball.mp4"), "wb") as f:
                f.write(self._make_h264_mp4(1080, 1920))

            buf = io.StringIO()
            with (
                patch.dict(sys.modules, {"cv2": None}),
                patch.object(fb, "BROLL_DIR", tmpdir),
                redirect_stdout(buf),
            ):
                fb.list_available_broll(audit=True)

            out = buf.getvalue()
            self.assertIn("OFF-BRAND", out)
            self.assertIn("1/3 preferred HD", out)
            self.assertIn("2 off-brand", out)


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
    def test_270_frames_deduplicate_deterministically_across_all_phases(self):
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
        # Active drop + 3-2-1 countdown + 2 reveal flips + pulsing mystery slots stay
        # deterministic and deduplicated well below 270 raw frames.
        self.assertGreater(unique_transitions, 80)
        self.assertLess(unique_transitions, tat.TOTAL_FRAMES)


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
            with open(path, encoding="utf-8") as f:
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
            pipeline_calls = [
                n
                for n in ast.walk(tree)
                if isinstance(n, ast.Call)
                and isinstance(n.func, ast.Name)
                and n.func.id == "run_rawvideo_audio_render_pipeline"
            ]
            self.assertGreaterEqual(
                len(pipe_calls) + len(pipeline_calls),
                1,
                f"{rel} must call build_rawvideo_pipe_cmd or run_rawvideo_audio_render_pipeline",
            )
            for call in pipe_calls:
                fs_kw = next((kw for kw in call.keywords if kw.arg == "faststart"), None)
                self.assertIsNotNone(fs_kw, f"{rel} must pass faststart=True")
                self.assertIs(fs_kw.value.value, True)

        helpers_path = os.path.join(BASE_DIR, "scripts", "render_helpers.py")
        with open(helpers_path, encoding="utf-8") as f:
            helpers_src = f.read()
        helpers_tree = ast.parse(helpers_src, filename="scripts/render_helpers.py")
        pipeline_fn = next(
            (
                n
                for n in ast.walk(helpers_tree)
                if isinstance(n, ast.FunctionDef) and n.name == "run_rawvideo_audio_render_pipeline"
            ),
            None,
        )
        self.assertIsNotNone(
            pipeline_fn, "scripts/render_helpers.py must define run_rawvideo_audio_render_pipeline"
        )
        helper_pipe_calls = [
            n
            for n in ast.walk(pipeline_fn)
            if isinstance(n, ast.Call) and any(kw.arg == "audio_input" for kw in n.keywords)
        ]
        self.assertGreaterEqual(
            len(helper_pipe_calls),
            1,
            "run_rawvideo_audio_render_pipeline must invoke the rawvideo pipe command builder",
        )
        for call in helper_pipe_calls:
            fs_kw = next((kw for kw in call.keywords if kw.arg == "faststart"), None)
            self.assertIsNotNone(
                fs_kw, "run_rawvideo_audio_render_pipeline must pass faststart=True"
            )
            self.assertIs(fs_kw.value.value, True)
            loop_kw = next((kw for kw in call.keywords if kw.arg == "loop_audio"), None)
            self.assertIsNotNone(
                loop_kw, "run_rawvideo_audio_render_pipeline must pass loop_audio=False"
            )
            self.assertIs(loop_kw.value.value, False)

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
                bg_video_path=os.path.join(BASE_DIR, "assets", "broll", "clip_hd_pitch_aerial.mp4"),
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

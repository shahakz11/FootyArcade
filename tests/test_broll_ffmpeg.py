#!/usr/bin/env python3
"""
tests/test_broll_ffmpeg.py

Unit tests for scripts/broll_ffmpeg.py covering ffprobe JSON parsing,
ISO BMFF codec fallback, H.264 MP4 detection, FFmpeg trim command generation,
stream-copy to libx264 fallback, output validator rejection, timeout handling,
and temporary file cleanup.
"""

from __future__ import annotations

import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts import broll_ffmpeg as bf  # noqa: E402


def _make_mp4_box(box_type: bytes, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), box_type) + payload


def _make_synthetic_mp4(
    width: int,
    height: int,
    *,
    sample_entry: bytes | None = b"avc1",
) -> bytes:
    """Builds a minimal ISO BMFF MP4 with a video tkhd box and optional sample entry tag."""
    # tkhd version 0: 40 bytes before matrix, 36-byte identity matrix, 8-byte width/height
    identity_matrix = struct.pack(">9i", 0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000)
    dims = struct.pack(">II", width << 16, height << 16)
    tkhd_payload = b"\x00" * 40 + identity_matrix + dims
    tkhd = _make_mp4_box(b"tkhd", tkhd_payload)
    hdlr = _make_mp4_box(b"hdlr", b"\x00" * 8 + b"vide" + b"\x00" * 12)
    children = hdlr
    if sample_entry:
        children += _make_mp4_box(b"stsd", b"\x00" * 8 + sample_entry + b"\x00" * 8)
    mdia = _make_mp4_box(b"mdia", children)
    trak = _make_mp4_box(b"trak", tkhd + mdia)
    moov = _make_mp4_box(b"moov", trak)
    ftyp = _make_mp4_box(b"ftyp", b"isom\x00\x00\x02\x00isom")
    mdat = _make_mp4_box(b"mdat", b"\x00" * 32)
    return ftyp + moov + mdat


class TestProbeVideoStream(unittest.TestCase):
    def test_parses_ffprobe_json_metadata(self):
        payload = {
            "streams": [
                {
                    "width": 1080,
                    "height": 1920,
                    "codec_name": "H264",
                    "duration": "12.34",
                }
            ]
        }
        fake_res = mock.Mock(returncode=0, stdout=json.dumps(payload), stderr="")

        with (
            mock.patch.object(bf.shutil, "which", return_value="/usr/bin/ffprobe"),
            mock.patch.object(bf.subprocess, "run", return_value=fake_res) as mock_run,
        ):
            info = bf.probe_video_stream("/tmp/sample.mp4", timeout=7.5)

        self.assertEqual(info["width"], 1080)
        self.assertEqual(info["height"], 1920)
        self.assertEqual(info["codec_name"], "h264")
        self.assertAlmostEqual(info["duration"], 12.34)
        self.assertEqual(mock_run.call_args.kwargs["timeout"], 7.5)

    def test_falls_back_to_iso_bmff_avc1_avc3_and_dimensions_without_ffprobe(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            for tag in (b"avc1", b"avc3"):
                clip_path = os.path.join(tmpdir, f"clip_{tag.decode()}.mp4")
                with open(clip_path, "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280, sample_entry=tag))

                with (
                    mock.patch.dict(sys.modules, {"cv2": None}),
                    mock.patch.object(bf.shutil, "which", return_value=None),
                ):
                    info = bf.probe_video_stream(clip_path)

                self.assertEqual(info["width"], 720)
                self.assertEqual(info["height"], 1280)
                self.assertEqual(info["codec_name"], "h264")
                self.assertIsNone(info["duration"])

    def test_non_avc_mp4_without_ffprobe_leaves_codec_empty(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            clip_path = os.path.join(tmpdir, "clip_vp9.mp4")
            with open(clip_path, "wb") as fh:
                fh.write(_make_synthetic_mp4(1080, 1920, sample_entry=b"vp09"))

            with (
                mock.patch.dict(sys.modules, {"cv2": None}),
                mock.patch.object(bf.shutil, "which", return_value=None),
            ):
                info = bf.probe_video_stream(clip_path)

            self.assertEqual(info["width"], 1080)
            self.assertEqual(info["height"], 1920)
            self.assertEqual(info["codec_name"], "")


class TestIsH264Mp4(unittest.TestCase):
    def test_explicit_codec_name_and_extension_checks(self):
        self.assertTrue(bf.is_h264_mp4("/tmp/clip.mp4", "h264"))
        self.assertTrue(bf.is_h264_mp4("/tmp/clip.MP4", "AVC1"))
        self.assertTrue(bf.is_h264_mp4("/tmp/clip.mp4", "avc3"))
        self.assertTrue(bf.is_h264_mp4("/tmp/clip.mp4", "avc"))
        self.assertFalse(bf.is_h264_mp4("/tmp/clip.mp4", "vp9"))
        self.assertFalse(bf.is_h264_mp4("/tmp/clip.mp4", ""))
        self.assertFalse(bf.is_h264_mp4("/tmp/clip.webm", "h264"))
        self.assertFalse(bf.is_h264_mp4("", "h264"))

    def test_probes_file_when_codec_name_omitted(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            h264_path = os.path.join(tmpdir, "ok.mp4")
            non_h264_path = os.path.join(tmpdir, "vp9.mp4")
            missing_path = os.path.join(tmpdir, "missing.mp4")
            with open(h264_path, "wb") as fh:
                fh.write(_make_synthetic_mp4(720, 1280, sample_entry=b"avc1"))
            with open(non_h264_path, "wb") as fh:
                fh.write(_make_synthetic_mp4(720, 1280, sample_entry=b"vp09"))

            with (
                mock.patch.dict(sys.modules, {"cv2": None}),
                mock.patch.object(bf.shutil, "which", return_value=None),
            ):
                self.assertTrue(bf.is_h264_mp4(h264_path))
                self.assertFalse(bf.is_h264_mp4(non_h264_path))
                self.assertFalse(bf.is_h264_mp4(missing_path))


class TestBuildTrimFfmpegCmd(unittest.TestCase):
    def test_no_legacy_mp4v_or_videowriter_in_broll_ffmpeg(self):
        path = os.path.join(BASE_DIR, "scripts", "broll_ffmpeg.py")
        with open(path, encoding="utf-8") as fh:
            src = fh.read()
        self.assertNotIn("mp4v", src)
        self.assertNotIn("VideoWriter", src)

    def test_stream_copy_and_libx264_with_optional_preset_and_duration_formatting(self):
        copy_cmd = bf.build_trim_ffmpeg_cmd(
            "/tmp/in.mp4",
            "/tmp/out.mp4",
            max_duration_sec=9.0,
            stream_copy=True,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(copy_cmd[0], "/usr/bin/ffmpeg")
        self.assertEqual(copy_cmd[copy_cmd.index("-t") + 1], "9")
        self.assertEqual(copy_cmd[copy_cmd.index("-c:v") + 1], "copy")
        self.assertIn("-an", copy_cmd)
        self.assertEqual(copy_cmd[copy_cmd.index("-movflags") + 1], "+faststart")
        self.assertEqual(copy_cmd[-1], "/tmp/out.mp4")
        self.assertNotIn("libx264", copy_cmd)

        encode_with_preset = bf.build_trim_ffmpeg_cmd(
            "/tmp/in.webm",
            "/tmp/out.mp4",
            max_duration_sec=8.5,
            stream_copy=False,
            ffmpeg_exe="/usr/bin/ffmpeg",
            crf=20,
            preset="fast",
        )
        self.assertEqual(encode_with_preset[encode_with_preset.index("-t") + 1], "8.5")
        self.assertEqual(encode_with_preset[encode_with_preset.index("-c:v") + 1], "libx264")
        self.assertEqual(encode_with_preset[encode_with_preset.index("-preset") + 1], "fast")
        self.assertEqual(encode_with_preset[encode_with_preset.index("-crf") + 1], "20")
        self.assertEqual(encode_with_preset[encode_with_preset.index("-pix_fmt") + 1], "yuv420p")
        self.assertIn("-an", encode_with_preset)
        self.assertEqual(
            encode_with_preset[encode_with_preset.index("-movflags") + 1], "+faststart"
        )

        encode_no_preset = bf.build_trim_ffmpeg_cmd(
            "/tmp/in.webm",
            "/tmp/out.mp4",
            max_duration_sec=10,
            stream_copy=False,
            ffmpeg_exe="/usr/bin/ffmpeg",
            crf=20,
            preset=None,
        )
        self.assertEqual(encode_no_preset[encode_no_preset.index("-t") + 1], "10")
        self.assertNotIn("-preset", encode_no_preset)
        self.assertEqual(encode_no_preset[encode_no_preset.index("-c:v") + 1], "libx264")


class TestTrimAndEncodeAtomic(unittest.TestCase):
    def _remaining_temp_mp4s(self, directory: str, expected_output: str | None = None) -> list[str]:
        expected_name = os.path.basename(expected_output) if expected_output else None
        return [
            name
            for name in os.listdir(directory)
            if name.endswith(".mp4") and name != expected_name and name != "input.mp4"
        ]

    def test_copy_to_libx264_fallback_and_temp_cleanup(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            in_path = os.path.join(tmpdir, "input.mp4")
            out_path = os.path.join(tmpdir, "output.mp4")
            with open(in_path, "wb") as fh:
                fh.write(_make_synthetic_mp4(720, 1280, sample_entry=b"avc1"))

            calls: list[list[str]] = []

            def fake_run(cmd, **_kwargs):
                calls.append(cmd)
                if "copy" in cmd:
                    return mock.Mock(returncode=1, stderr="copy failed on non-keyframe")
                with open(cmd[-1], "wb") as out_fh:
                    out_fh.write(b"\x00" * 2048)
                return mock.Mock(returncode=0, stderr="")

            with mock.patch.object(bf.subprocess, "run", side_effect=fake_run):
                ok, mode, reason = bf.trim_and_encode_atomic(
                    in_path,
                    out_path,
                    max_duration_sec=9.0,
                    codec_name="h264",
                    ffmpeg_exe="/usr/bin/ffmpeg",
                )

            self.assertTrue(ok, reason)
            self.assertEqual(mode, "libx264")
            self.assertEqual(reason, "ok")
            self.assertEqual(len(calls), 2)
            self.assertIn("copy", calls[0])
            self.assertIn("libx264", calls[1])
            self.assertTrue(os.path.exists(out_path))
            self.assertEqual(self._remaining_temp_mp4s(tmpdir, out_path), [])

    def test_validator_rejection_prevents_output_and_cleans_temp_files(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            in_path = os.path.join(tmpdir, "input.mp4")
            out_path = os.path.join(tmpdir, "output.mp4")
            with open(in_path, "wb") as fh:
                fh.write(_make_synthetic_mp4(720, 1280, sample_entry=b"avc1"))

            def fake_run(cmd, **_kwargs):
                with open(cmd[-1], "wb") as out_fh:
                    out_fh.write(b"tiny")
                return mock.Mock(returncode=0, stderr="")

            with mock.patch.object(bf.subprocess, "run", side_effect=fake_run):
                ok, mode, reason = bf.trim_and_encode_atomic(
                    in_path,
                    out_path,
                    codec_name="h264",
                    ffmpeg_exe="/usr/bin/ffmpeg",
                    output_validator=lambda _p: (False, "output too small"),
                )

            self.assertFalse(ok)
            self.assertEqual(mode, "")
            self.assertEqual(reason, "output too small")
            self.assertFalse(os.path.exists(out_path))
            self.assertEqual(self._remaining_temp_mp4s(tmpdir), [])

    def test_timeout_handling_and_temp_file_cleanup(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            in_path = os.path.join(tmpdir, "input.mp4")
            out_path = os.path.join(tmpdir, "output.mp4")
            with open(in_path, "wb") as fh:
                fh.write(_make_synthetic_mp4(720, 1280, sample_entry=b"avc1"))

            recorded_timeouts: list[float] = []

            def fake_timeout(cmd, **kwargs):
                recorded_timeouts.append(kwargs["timeout"])
                # Simulate partial file written before timeout
                with open(cmd[-1], "wb") as out_fh:
                    out_fh.write(b"partial")
                raise subprocess.TimeoutExpired(cmd=cmd, timeout=kwargs["timeout"])

            with mock.patch.object(bf.subprocess, "run", side_effect=fake_timeout):
                ok, mode, reason = bf.trim_and_encode_atomic(
                    in_path,
                    out_path,
                    codec_name="h264",
                    ffmpeg_exe="/usr/bin/ffmpeg",
                    timeout=15.0,
                )

            self.assertFalse(ok)
            self.assertEqual(mode, "")
            self.assertIn("ffmpeg execution error (libx264)", reason)
            self.assertEqual(recorded_timeouts, [15.0, 15.0])
            self.assertFalse(os.path.exists(out_path))
            self.assertEqual(self._remaining_temp_mp4s(tmpdir), [])


if __name__ == "__main__":
    unittest.main()

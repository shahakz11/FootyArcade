#!/usr/bin/env python3
"""
Shared FFmpeg probing, trim command building, and atomic trim-and-encode helpers
for Playmaker B-roll ingestion pipelines.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from typing import Any

from scripts.broll_manager import _get_video_dimensions, _iter_iso_bmff_boxes
from scripts.render_helpers import get_ffmpeg_exe

DEFAULT_MAX_DURATION_SEC = 9.0
DEFAULT_CRF = 20
DEFAULT_PRESET = "fast"
DEFAULT_PROBE_TIMEOUT_SEC = 10.0
DEFAULT_TRIM_TIMEOUT_SEC = 120.0
H264_CODEC_NAMES: frozenset[str] = frozenset({"h264", "avc1", "avc3", "avc"})
_MAX_MOOV_READ_BYTES = 8 * 1024 * 1024


def _cleanup_temp_file(temp_path: str | None) -> None:
    """Deletes a temporary file safely, ignoring OS errors."""
    try:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)
    except OSError:
        pass


def _probe_mp4_is_avc(video_path: str) -> bool:
    """
    Pure-Python ISO BMFF moov atom inspection fallback.
    Returns True if `video_path` is an MP4 containing an `avc1` or `avc3` sample entry.
    """
    if not video_path or not video_path.lower().endswith(".mp4") or not os.path.exists(video_path):
        return False
    try:
        file_size = os.path.getsize(video_path)
        if file_size < 16:
            return False
        with open(video_path, "rb") as f:
            for box_type, moov_start, moov_end in _iter_iso_bmff_boxes(f, 0, file_size):
                if box_type != b"moov":
                    continue
                moov_len = moov_end - moov_start
                # Cap read to 8 MiB to guard against malformed huge atoms
                if moov_len <= 0 or moov_len > _MAX_MOOV_READ_BYTES:
                    continue
                f.seek(moov_start)
                moov_bytes = f.read(moov_len)
                return (b"avc1" in moov_bytes) or (b"avc3" in moov_bytes)
    except OSError:
        return False
    return False


def probe_video_stream(
    video_path: str,
    *,
    timeout: float = DEFAULT_PROBE_TIMEOUT_SEC,
) -> dict[str, Any]:
    """
    Probes video stream metadata (`width`, `height`, `codec_name`, `duration`) via
    `ffprobe`, falling back to `scripts.broll_manager._get_video_dimensions` for
    dimensions and `scripts.broll_manager._iter_iso_bmff_boxes` for `avc1`/`avc3`
    codec detection when `ffprobe` is unavailable.
    """
    info: dict[str, Any] = {
        "width": None,
        "height": None,
        "codec_name": "",
        "duration": None,
    }
    ffprobe_exe = shutil.which("ffprobe")
    if ffprobe_exe:
        try:
            res = subprocess.run(
                [
                    ffprobe_exe,
                    "-v",
                    "error",
                    "-select_streams",
                    "v:0",
                    "-show_entries",
                    "stream=width,height,codec_name,duration",
                    "-of",
                    "json",
                    video_path,
                ],
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
            if res.returncode == 0 and res.stdout.strip():
                payload = json.loads(res.stdout)
                streams = payload.get("streams") or []
                if streams and isinstance(streams[0], dict):
                    s0 = streams[0]
                    if s0.get("width") and s0.get("height"):
                        info["width"] = int(s0["width"])
                        info["height"] = int(s0["height"])
                    info["codec_name"] = str(s0.get("codec_name") or "").strip().lower()
                    if s0.get("duration") is not None:
                        try:
                            info["duration"] = float(s0["duration"])
                        except (TypeError, ValueError):
                            pass
        except (OSError, ValueError, json.JSONDecodeError, subprocess.SubprocessError):
            pass

    if not info["codec_name"] and _probe_mp4_is_avc(video_path):
        info["codec_name"] = "h264"

    if info["width"] is None or info["height"] is None:
        dims = _get_video_dimensions(video_path)
        if dims is not None:
            info["width"], info["height"] = dims

    return info


def is_h264_mp4(video_path: str, codec_name: str | None = None) -> bool:
    """
    Returns True when `video_path` is an `.mp4` container with an H.264/AVC video stream.
    When `codec_name` is omitted (`None`), probes the file via `probe_video_stream`.
    """
    if not video_path or os.path.splitext(video_path)[1].lower() != ".mp4":
        return False

    resolved_codec = codec_name
    if resolved_codec is None:
        if not os.path.exists(video_path):
            return False
        resolved_codec = str(probe_video_stream(video_path).get("codec_name") or "")

    return resolved_codec.strip().lower() in H264_CODEC_NAMES


def _format_duration_sec(max_duration_sec: float) -> str:
    """Formats `max_duration_sec` cleanly for both integer and fractional durations."""
    return f"{float(max_duration_sec):.2f}".rstrip("0").rstrip(".") or "0"


def build_trim_ffmpeg_cmd(
    input_path: str,
    output_path: str,
    max_duration_sec: float = DEFAULT_MAX_DURATION_SEC,
    *,
    stream_copy: bool = False,
    ffmpeg_exe: str | None = None,
    crf: int = DEFAULT_CRF,
    preset: str | None = DEFAULT_PRESET,
) -> list[str]:
    """
    Builds an FFmpeg command that strips audio (`-an`), trims cleanly to
    `max_duration_sec`, and writes a `+faststart` H.264 MP4.
    Prefers lossless `-c:v copy` when `stream_copy=True`, otherwise encodes with
    `libx264` + `yuv420p`.
    """
    exe = ffmpeg_exe or get_ffmpeg_exe()
    dur_str = _format_duration_sec(max_duration_sec)
    cmd: list[str] = [
        exe,
        "-y",
        "-i",
        input_path,
        "-t",
        dur_str,
        "-an",
    ]
    if stream_copy:
        cmd.extend(["-c:v", "copy"])
    else:
        cmd.extend(["-c:v", "libx264"])
        if preset:
            cmd.extend(["-preset", preset])
        cmd.extend(
            [
                "-crf",
                str(crf),
                "-pix_fmt",
                "yuv420p",
            ]
        )
    cmd.extend(["-movflags", "+faststart", output_path])
    return cmd


def trim_and_encode_atomic(
    input_path: str,
    output_path: str,
    *,
    max_duration_sec: float = DEFAULT_MAX_DURATION_SEC,
    codec_name: str | None = None,
    ffmpeg_exe: str | None = None,
    crf: int = DEFAULT_CRF,
    preset: str | None = DEFAULT_PRESET,
    timeout: float = DEFAULT_TRIM_TIMEOUT_SEC,
    output_validator: Callable[[str], tuple[bool, str]] | None = None,
    temp_prefix: str = ".trim_broll_",
) -> tuple[bool, str, str]:
    """
    Trims and encodes `input_path` to `output_path` atomically.
    Tries lossless `-c:v copy` first for H.264 MP4 inputs and falls back to
    `libx264` (`yuv420p`) if stream-copy fails, times out, or fails validation.
    Validates output via `output_validator` (when supplied), swaps the temp file
    atomically with `os.replace`, and removes temporary files in a `finally` block.
    Returns `(success, codec_mode, reason)`.
    """
    target_dir = os.path.dirname(os.path.abspath(output_path)) or "."
    os.makedirs(target_dir, exist_ok=True)
    fd, tmp_out = tempfile.mkstemp(prefix=temp_prefix, suffix=".mp4", dir=target_dir)
    os.close(fd)

    attempts: list[tuple[bool, str]] = []
    if is_h264_mp4(input_path, codec_name):
        attempts.append((True, "copy"))
    attempts.append((False, "libx264"))

    last_err = "ffmpeg failed"
    try:
        for use_copy, mode_label in attempts:
            cmd = build_trim_ffmpeg_cmd(
                input_path,
                tmp_out,
                max_duration_sec=max_duration_sec,
                stream_copy=use_copy,
                ffmpeg_exe=ffmpeg_exe,
                crf=crf,
                preset=preset,
            )
            try:
                res = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    timeout=timeout,
                    check=False,
                )
            except (OSError, subprocess.SubprocessError) as exc:
                last_err = f"ffmpeg execution error ({mode_label}): {exc}"
                _cleanup_temp_file(tmp_out)
                continue

            if res.returncode == 0 and os.path.exists(tmp_out):
                if output_validator is not None:
                    out_ok, out_reason = output_validator(tmp_out)
                elif os.path.getsize(tmp_out) > 0:
                    out_ok, out_reason = (True, "ok")
                else:
                    out_ok, out_reason = (False, "empty or missing output file")

                if out_ok:
                    try:
                        os.replace(tmp_out, output_path)
                    except OSError as exc:
                        last_err = f"failed to finalize output ({mode_label}): {exc}"
                        _cleanup_temp_file(tmp_out)
                        return (False, "", last_err)
                    return (True, mode_label, "ok")

                last_err = out_reason or "output validation failed"
                _cleanup_temp_file(tmp_out)
            else:
                stderr_tail = (res.stderr or "").strip().splitlines()[-1:] or ["unknown error"]
                last_err = f"ffmpeg {mode_label} failed (rc={res.returncode}): {stderr_tail[0]}"
                _cleanup_temp_file(tmp_out)

        return (False, "", last_err)
    finally:
        _cleanup_temp_file(tmp_out)

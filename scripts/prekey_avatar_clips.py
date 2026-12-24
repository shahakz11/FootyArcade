#!/usr/bin/env python3
"""
scripts/prekey_avatar_clips.py
==============================
Offline chroma-key pre-processing utility for Line'm Up avatar clips.

Applies the exact sRGB chroma-key formula previously run per-frame in
video_engine/src/components/AvatarLayer.tsx:
    mask  = 0.7 * R - 1.6 * G + 0.7 * B + 0.8
    alpha = clip(5.0 * mask - 2.0, 0.0, 1.0)

Encodes each static 1080x1920 30 fps MP4 clip in assets/avatar_clips/ to a
transparent VP9 WebM (yuva420p, audio stripped) while preserving the original
MP4 sources intact.

Usage:
    python3 scripts/prekey_avatar_clips.py
    python3 scripts/prekey_avatar_clips.py --overwrite --crf 30 --cpu-used 4
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ASSETS_DIR = WORKSPACE_ROOT / "assets" / "avatar_clips"

ALL_AVATAR_CLIPS: tuple[str, ...] = (
    "avatar_point_up_idle.mp4",
    "avatar_point_left.mp4",
    "avatar_point_right.mp4",
    "avatar_neutral_idle.mp4",
    "avatar_walk_off_left.mp4",
    "avatar_walk_off_right.mp4",
)

TARGET_WIDTH = 1080
TARGET_HEIGHT = 1920
TARGET_FPS = 30

# Exact sRGB chroma-key coefficients from AvatarLayer.tsx (#avatar-chroma-key)
CHROMA_KEY_R_COEFF = 0.7
CHROMA_KEY_G_COEFF = -1.6
CHROMA_KEY_B_COEFF = 0.7
CHROMA_KEY_OFFSET = 0.8
ALPHA_SLOPE = 5.0
ALPHA_INTERCEPT = -2.0


def resolve_media_binary(name: str, workspace_root: Path = WORKSPACE_ROOT) -> str:
    """Resolves ffmpeg or ffprobe from PATH, imageio_ffmpeg, or Remotion's compositor."""
    found = shutil.which(name)
    if found:
        return found

    if name == "ffmpeg":
        try:
            import imageio_ffmpeg

            exe = imageio_ffmpeg.get_ffmpeg_exe()
            if exe and Path(exe).is_file():
                return exe
        except Exception:
            pass

    remotion_root = workspace_root / "video_engine" / "node_modules" / "@remotion"
    if remotion_root.is_dir():
        for candidate in sorted(remotion_root.glob(f"compositor-*/{name}")):
            if candidate.is_file():
                return str(candidate)

    return name


def compute_chroma_key_rgba(rgb_frame: np.ndarray) -> np.ndarray:
    """
    Applies the exact sRGB chroma-key formula to a (H, W, 3) uint8 RGB frame
    and returns a (H, W, 4) uint8 RGBA frame.

    Fully transparent pixels (alpha == 0) have RGB zeroed to prevent 4:2:0 UV
    chroma subsampling from bleeding green screen color into foreground edges.
    """
    if rgb_frame.ndim != 3 or rgb_frame.shape[2] != 3:
        raise ValueError(f"Expected (H, W, 3) RGB frame, got shape {rgb_frame.shape}")

    rgb_f = rgb_frame.astype(np.float32) * (1.0 / 255.0)
    mask = (
        CHROMA_KEY_R_COEFF * rgb_f[:, :, 0]
        + CHROMA_KEY_G_COEFF * rgb_f[:, :, 1]
        + CHROMA_KEY_B_COEFF * rgb_f[:, :, 2]
        + CHROMA_KEY_OFFSET
    )
    alpha = np.clip(ALPHA_SLOPE * mask + ALPHA_INTERCEPT, 0.0, 1.0)
    alpha_u8 = np.rint(alpha * 255.0).astype(np.uint8)

    rgba = np.empty((rgb_frame.shape[0], rgb_frame.shape[1], 4), dtype=np.uint8)
    rgba[:, :, :3] = rgb_frame
    rgba[alpha_u8 == 0, :3] = 0
    rgba[:, :, 3] = alpha_u8
    return rgba


def prekey_clip(
    input_mp4: Path,
    output_webm: Path,
    *,
    width: int = TARGET_WIDTH,
    height: int = TARGET_HEIGHT,
    fps: int = TARGET_FPS,
    crf: int = 30,
    cpu_used: int = 4,
    overwrite: bool = False,
    ffmpeg_exe: str | None = None,
) -> dict[str, Any]:
    """
    Decodes `input_mp4`, applies the exact chroma-key alpha mask to every frame,
    and encodes a 1080x1920 30 fps VP9 WebM (`yuva420p`) atomically to `output_webm`.
    """
    input_mp4 = Path(input_mp4).resolve()
    output_webm = Path(output_webm).resolve()

    if not input_mp4.is_file():
        raise FileNotFoundError(f"Source MP4 clip not found: {input_mp4}")

    if output_webm.exists() and not overwrite:
        return {
            "input": str(input_mp4),
            "output": str(output_webm),
            "skipped": True,
            "size_bytes": output_webm.stat().st_size,
        }

    ffmpeg = ffmpeg_exe or resolve_media_binary("ffmpeg")
    output_webm.parent.mkdir(parents=True, exist_ok=True)
    staged_output = output_webm.parent / f".{output_webm.stem}.tmp_{os.getpid()}.webm"

    decode_cmd = [
        ffmpeg,
        "-v",
        "error",
        "-i",
        str(input_mp4),
        "-r",
        str(fps),
        "-vf",
        f"scale={width}:{height}",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
    ]
    encode_cmd = [
        ffmpeg,
        "-y",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        f"{width}x{height}",
        "-r",
        str(fps),
        "-i",
        "-",
        "-an",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-auto-alt-ref",
        "0",
        "-crf",
        str(crf),
        "-b:v",
        "0",
        "-cpu-used",
        str(cpu_used),
        "-row-mt",
        "1",
        "-deadline",
        "good",
        str(staged_output),
    ]

    frame_bytes = width * height * 3
    frames_processed = 0

    decoder = subprocess.Popen(
        decode_cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    encoder = subprocess.Popen(
        encode_cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )

    try:
        assert decoder.stdout is not None
        assert encoder.stdin is not None
        while True:
            raw = decoder.stdout.read(frame_bytes)
            if not raw:
                break
            if len(raw) < frame_bytes:
                break
            rgb = np.frombuffer(raw, dtype=np.uint8).reshape((height, width, 3))
            rgba = compute_chroma_key_rgba(rgb)
            encoder.stdin.write(rgba.tobytes())
            frames_processed += 1

        encoder.stdin.close()
        dec_err = decoder.stderr.read().decode("utf-8", errors="replace") if decoder.stderr else ""
        enc_err = encoder.stderr.read().decode("utf-8", errors="replace") if encoder.stderr else ""
        dec_rc = decoder.wait()
        enc_rc = encoder.wait()

        if dec_rc != 0:
            raise RuntimeError(
                f"FFmpeg decode failed for {input_mp4.name} (rc={dec_rc}): {dec_err}"
            )
        if enc_rc != 0:
            raise RuntimeError(
                f"FFmpeg VP9 encode failed for {output_webm.name} (rc={enc_rc}): {enc_err}"
            )
        if (
            frames_processed == 0
            or not staged_output.is_file()
            or staged_output.stat().st_size == 0
        ):
            raise RuntimeError(f"No frames encoded for {output_webm.name}")

        os.replace(staged_output, output_webm)
        return {
            "input": str(input_mp4),
            "output": str(output_webm),
            "skipped": False,
            "frames": frames_processed,
            "size_bytes": output_webm.stat().st_size,
        }
    finally:
        for proc in (decoder, encoder):
            if proc.poll() is None:
                proc.kill()
                proc.wait()
        if staged_output.exists():
            try:
                staged_output.unlink()
            except OSError:
                pass


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Pre-key static avatar MP4 clips to transparent VP9 WebM (yuva420p)."
    )
    parser.add_argument(
        "--assets-dir",
        type=Path,
        default=DEFAULT_ASSETS_DIR,
        help="Directory containing source avatar MP4 clips (default: assets/avatar_clips)",
    )
    parser.add_argument(
        "--clips",
        nargs="+",
        default=list(ALL_AVATAR_CLIPS),
        help="Specific MP4 clip filenames to pre-key",
    )
    parser.add_argument(
        "--crf",
        type=int,
        default=30,
        help="VP9 CRF quality value (lower = higher quality, default: 30)",
    )
    parser.add_argument(
        "--cpu-used",
        type=int,
        default=4,
        help="VP9 encoder speed preset 0-5 (default: 4)",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="Re-encode even if the destination .webm file already exists",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print planned conversions without encoding",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    assets_dir: Path = args.assets_dir.resolve()
    ffmpeg_exe = resolve_media_binary("ffmpeg")

    print(f"Pre-keying {len(args.clips)} avatar clip(s) in {assets_dir} using {ffmpeg_exe}")
    for clip_name in args.clips:
        src = assets_dir / clip_name
        dst = assets_dir / f"{Path(clip_name).stem}.webm"
        if args.dry_run:
            print(f"  [dry-run] {src.name} -> {dst.name}")
            continue
        info = prekey_clip(
            src,
            dst,
            crf=args.crf,
            cpu_used=args.cpu_used,
            overwrite=args.overwrite,
            ffmpeg_exe=ffmpeg_exe,
        )
        size_mb = info["size_bytes"] / (1024 * 1024)
        if info["skipped"]:
            print(f"  [skip] {dst.name} already exists ({size_mb:.2f} MB)")
        else:
            print(f"  [ok]   {src.name} -> {dst.name} ({info['frames']} frames, {size_mb:.2f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

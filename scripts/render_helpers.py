"""
scripts/render_helpers.py

Shared rendering utilities for FootyArcade / Playmaker vertical short video scripts:
- FFmpeg executable discovery (imageio_ffmpeg with system "ffmpeg" fallback)
- Unified sans-serif font loader across assets/fonts/, Linux, and macOS paths
- Outlined + drop-shadow text rendering helper
- Aspect-preserving center-crop and resize helper (lazy OpenCV import)
- Strict n-2 date resolution helper
- Shared H.264 / AAC FFmpeg muxing and rawvideo pipe command builders
"""

from __future__ import annotations

from contextlib import contextmanager
import datetime
from functools import lru_cache
import os
import subprocess
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from collections.abc import Iterator
    from typing import IO

    from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def get_ffmpeg_exe() -> str:
    """Returns the bundled imageio_ffmpeg executable path, falling back to 'ffmpeg'."""
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe:
            return exe
    except Exception:
        pass
    return "ffmpeg"


FFMPEG_EXE: str = get_ffmpeg_exe()


@lru_cache(maxsize=64)
def get_font(
    size: int,
    bold: bool = False,
    base_dir: str | None = None,
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """Loads clean sans-serif typography with a unified search order across assets, Linux, and macOS."""
    from PIL import ImageFont

    root = base_dir if base_dir is not None else REPO_ROOT
    font_paths = [
        os.path.join(root, "assets", "fonts", "Arial-Bold.ttf" if bold else "Arial.ttf"),
        (
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
            if bold
            else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
        ),
        (
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
            if bold
            else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
        ),
        (
            "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf"
            if bold
            else "/usr/share/fonts/truetype/freefont/FreeSans.ttf"
        ),
        "/Library/Fonts/Arial Bold.ttf" if bold else "/Library/Fonts/Arial.ttf",
        (
            "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
            if bold
            else "/System/Library/Fonts/Supplemental/Arial.ttf"
        ),
        "/System/Library/Fonts/Helvetica.ttc",
        "/System/Library/Fonts/SFNS.ttf",
        "/System/Library/Fonts/Avenir.ttc",
    ]
    for path in font_paths:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                continue
    try:
        return ImageFont.truetype("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf", size)
    except Exception:
        pass
    return ImageFont.load_default()


def draw_text_with_outline_and_shadow(
    draw: ImageDraw.ImageDraw,
    position: tuple[float, float],
    text: str,
    font: ImageFont.ImageFont,
    fill_color: tuple[int, ...] = (255, 255, 255, 255),
    stroke_color: tuple[int, ...] = (0, 0, 0, 240),
    stroke_width: int = 5,
    anchor: str = "mm",
    shadow_offset: int | None = None,
    shadow_color: tuple[int, ...] = (0, 0, 0, 160),
) -> None:
    """Draws text with a drop shadow and stroke outline for legibility over video."""
    x, y = position
    if shadow_offset is None:
        shadow_offset = stroke_width + 4
    draw.text(
        (x + shadow_offset, y + shadow_offset),
        text,
        font=font,
        fill=shadow_color,
        anchor=anchor,
    )
    draw.text(
        (x, y),
        text,
        font=font,
        fill=fill_color,
        stroke_width=stroke_width,
        stroke_fill=stroke_color,
        anchor=anchor,
    )


def center_crop_and_fill(
    frame: Any,
    target_w: int = 1080,
    target_h: int = 1920,
) -> Any:
    """Center-crops a video frame to the target aspect ratio before resizing to target_w x target_h."""
    import cv2

    fh, fw = frame.shape[:2]
    target_aspect = target_w / target_h
    src_aspect = fw / fh

    if src_aspect > target_aspect:
        crop_w = max(1, min(fw, int(round(fh * target_aspect))))
        x1 = (fw - crop_w) // 2
        cropped = frame[:, x1 : x1 + crop_w]
    elif src_aspect < target_aspect:
        crop_h = max(1, min(fh, int(round(fw / target_aspect))))
        y1 = (fh - crop_h) // 2
        cropped = frame[y1 : y1 + crop_h, :]
    else:
        cropped = frame

    if cropped.shape[1] == target_w and cropped.shape[0] == target_h:
        return cropped
    return cv2.resize(cropped, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)


def center_crop_and_fill_pil(
    img: Image.Image,
    target_w: int = 1080,
    target_h: int = 1920,
) -> Image.Image:
    """Center-crops and resizes a PIL Image to target_w x target_h without aspect stretching."""
    from PIL import Image, ImageOps

    if img.size == (target_w, target_h):
        return img
    return ImageOps.fit(img, (target_w, target_h), method=Image.Resampling.LANCZOS)


def get_n_minus_2_date(reference_date: datetime.date | None = None) -> datetime.date:
    """Computes the target date two days prior to reference_date (defaults to today - 2 days)."""
    ref = reference_date if reference_date is not None else datetime.date.today()
    return ref - datetime.timedelta(days=2)


def _append_h264_output_args(
    cmd: list[str],
    output_path: str,
    *,
    has_audio: bool,
    faststart: bool,
    preset: str,
    crf: int,
    audio_bitrate: str,
) -> list[str]:
    """Appends shared libx264 / yuv420p / AAC output flags and destination path."""
    cmd.extend(
        [
            "-c:v",
            "libx264",
            "-preset",
            preset,
            "-crf",
            str(crf),
            "-pix_fmt",
            "yuv420p",
        ]
    )
    if has_audio:
        cmd.extend(["-c:a", "aac", "-b:a", audio_bitrate])
    if faststart:
        cmd.extend(["-movflags", "+faststart"])
    if has_audio:
        cmd.append("-shortest")
    cmd.append(output_path)
    return cmd


def build_h264_mux_cmd(
    video_input: str,
    output_path: str,
    audio_input: str | None = None,
    *,
    loop_audio: bool = False,
    faststart: bool = True,
    preset: str = "fast",
    crf: int = 18,
    audio_bitrate: str = "192k",
    ffmpeg_exe: str | None = None,
) -> list[str]:
    """Builds an FFmpeg command to encode/mux a video file with an optional audio track."""
    cmd: list[str] = [
        ffmpeg_exe or FFMPEG_EXE,
        "-y",
        "-i",
        video_input,
    ]
    has_audio = bool(audio_input)
    if has_audio:
        if loop_audio:
            cmd.extend(["-stream_loop", "-1"])
        cmd.extend(["-i", audio_input])
    return _append_h264_output_args(
        cmd,
        output_path,
        has_audio=has_audio,
        faststart=faststart,
        preset=preset,
        crf=crf,
        audio_bitrate=audio_bitrate,
    )


def build_rawvideo_pipe_cmd(
    output_path: str,
    width: int = 1080,
    height: int = 1920,
    fps: int = 30,
    audio_input: str | None = None,
    *,
    input_pix_fmt: str = "rgb24",
    loop_audio: bool = False,
    faststart: bool = True,
    preset: str = "fast",
    crf: int = 18,
    audio_bitrate: str = "192k",
    ffmpeg_exe: str | None = None,
) -> list[str]:
    """Builds an FFmpeg command to encode rawvideo frames piped over stdin with optional audio."""
    cmd: list[str] = [
        ffmpeg_exe or FFMPEG_EXE,
        "-y",
        "-f",
        "rawvideo",
        "-vcodec",
        "rawvideo",
        "-s",
        f"{width}x{height}",
        "-pix_fmt",
        input_pix_fmt,
        "-r",
        str(fps),
        "-i",
        "-",
    ]
    has_audio = bool(audio_input)
    if has_audio:
        if loop_audio:
            cmd.extend(["-stream_loop", "-1"])
        cmd.extend(["-i", audio_input])
    return _append_h264_output_args(
        cmd,
        output_path,
        has_audio=has_audio,
        faststart=faststart,
        preset=preset,
        crf=crf,
        audio_bitrate=audio_bitrate,
    )


@contextmanager
def open_rawvideo_ffmpeg_pipe(cmd: list[str]) -> Iterator[IO[bytes] | None]:
    """Spawns an FFmpeg rawvideo stdin pipe and guarantees clean teardown and exit checking."""
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    stderr_output = b""
    try:
        try:
            yield proc.stdin
        except BrokenPipeError:
            pass
    finally:
        if proc.stdin and not proc.stdin.closed:
            proc.stdin.close()
        if proc.stderr:
            stderr_output = proc.stderr.read()
            proc.stderr.close()
        proc.wait()

    if proc.returncode != 0:
        err_msg = stderr_output.decode("utf-8", errors="ignore")
        raise RuntimeError(f"FFmpeg encoding failed: {err_msg}")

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

import datetime
import os
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from PIL import ImageDraw, ImageFont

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
    """Scales and center-crops a video frame to fill target_w x target_h without stretching."""
    import cv2

    fh, fw = frame.shape[:2]
    scale = max(target_w / fw, target_h / fh)
    nw, nh = int(round(fw * scale)), int(round(fh * scale))
    resized = cv2.resize(frame, (nw, nh), interpolation=cv2.INTER_LANCZOS4)
    x1 = (nw - target_w) // 2
    y1 = (nh - target_h) // 2
    return resized[y1 : y1 + target_h, x1 : x1 + target_w]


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
    faststart: bool = False,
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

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

import asyncio
import concurrent.futures
from contextlib import contextmanager
import datetime
from functools import lru_cache
import inspect
import os
import re
import subprocess
import tempfile
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence
    from typing import IO

    from PIL import Image, ImageDraw, ImageFont

from scripts.brand_tokens import (
    DEEP_CHARCOAL_RGB,
    FONT_DATA_BOLD,
    FONT_DATA_REGULAR,
    FONT_HEADLINE,
    FONT_UI_BOLD,
    FONT_UI_REGULAR,
    FONT_UI_SEMIBOLD,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    TEXT_CRISP_RGBA,
    is_rect_in_safe_zone,
    rgba,
)
from scripts.social_uploader_utils import get_operational_date

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_LOUDNORM_FILTER = "loudnorm=I=-14:TP=-1.5:LRA=11"
DEFAULT_CAPTION_SAFE_X: tuple[int, int] = (SAFE_LEFT + 12, SAFE_RIGHT - 10)
DEFAULT_CAPTION_SAFE_Y: tuple[int, int] = (SAFE_BOTTOM - 140, SAFE_BOTTOM - 10)
DEFAULT_NARRATION_TAIL_PAD_SEC: float = 0.4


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


def _brand_font_candidates(role: str | None, bold: bool) -> list[str]:
    """Maps a typography role or family name to ordered bundled TTF filenames."""
    key = (role or "ui").strip().lower().replace("-", "_").replace(" ", "_")
    if key in ("headline", "anton", "display"):
        return [FONT_HEADLINE, FONT_UI_BOLD]
    if key in ("data", "body", "archivo_narrow", "archivo"):
        return [FONT_DATA_BOLD, FONT_DATA_REGULAR] if bold else [FONT_DATA_REGULAR, FONT_DATA_BOLD]
    # Default "ui" / "title" / "space_grotesk"
    return (
        [FONT_UI_BOLD, FONT_UI_SEMIBOLD, FONT_UI_REGULAR]
        if bold
        else [FONT_UI_REGULAR, FONT_UI_SEMIBOLD, FONT_UI_BOLD]
    )


@lru_cache(maxsize=128)
def get_font(
    size: int,
    bold: bool = False,
    base_dir: str | None = None,
    role: str | None = None,
    family: str | None = None,
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """
    Loads bundled Playmaker OFL brand typography (Anton, Space Grotesk, Archivo Narrow)
    by role ("headline", "ui", "data") or family name, falling back cleanly to bundled
    Arial and system sans-serif fonts.
    """
    from PIL import ImageFont

    root = base_dir if base_dir is not None else REPO_ROOT
    fonts_dir = os.path.join(root, "assets", "fonts")
    effective_role = role if role is not None else family
    brand_paths = [
        os.path.join(fonts_dir, fname) for fname in _brand_font_candidates(effective_role, bold)
    ]
    font_paths = [
        *brand_paths,
        os.path.join(fonts_dir, "Arial-Bold.ttf" if bold else "Arial.ttf"),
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


def _measure_text_bbox(
    font: ImageFont.ImageFont,
    text: str,
    stroke_width: int = 0,
) -> tuple[int, int]:
    """Measures rendered (width, height) of a single line of text."""
    try:
        bbox = font.getbbox(text, stroke_width=stroke_width)
        return max(0, int(bbox[2] - bbox[0])), max(1, int(bbox[3] - bbox[1]))
    except Exception:
        bbox = font.getbbox(text)
        return (
            max(0, int(bbox[2] - bbox[0]) + stroke_width * 2),
            max(1, int(bbox[3] - bbox[1]) + stroke_width * 2),
        )


def wrap_caption_text(
    text: str,
    font: ImageFont.ImageFont,
    max_width: int,
    *,
    max_lines: int = 3,
    stroke_width: int = 4,
) -> list[str]:
    """Word-wraps caption text cleanly to fit within max_width pixels."""
    clean = " ".join(str(text or "").split())
    if not clean:
        return []
    max_w = max(40, int(max_width))
    words = clean.split(" ")
    lines: list[str] = []
    current = ""

    for word in words:
        candidate = f"{current} {word}".strip() if current else word
        cand_w, _ = _measure_text_bbox(font, candidate, stroke_width=stroke_width)
        if cand_w <= max_w:
            current = candidate
            continue

        if current:
            lines.append(current)
            current = word
        else:
            # Single token wider than max_w: split by character
            chunk = ""
            for ch in word:
                test_chunk = chunk + ch
                ch_w, _ = _measure_text_bbox(font, test_chunk, stroke_width=stroke_width)
                if ch_w <= max_w or not chunk:
                    chunk = test_chunk
                else:
                    lines.append(chunk)
                    chunk = ch
            current = chunk

    if current:
        lines.append(current)

    if max_lines > 0 and len(lines) > max_lines:
        kept = lines[:max_lines]
        last = kept[-1]
        while last:
            cand = last.rstrip(" .,!?;:") + "…"
            w, _ = _measure_text_bbox(font, cand, stroke_width=stroke_width)
            if w <= max_w or len(last) <= 1:
                kept[-1] = cand
                break
            last = last[:-1]
        return kept

    return lines


def fit_text_to_box(
    text: str,
    max_width: int,
    *,
    max_size: int = 62,
    min_size: int = 24,
    step: int = 2,
    max_lines: int = 2,
    max_height: int | None = None,
    line_spacing: int = 8,
    bold: bool = True,
    role: str | None = None,
    family: str | None = None,
    base_dir: str | None = None,
    stroke_width: int = 0,
    shadow_offset: int = 0,
    center_x: float | None = None,
    center_y: float | None = None,
    enforce_right_rail: bool = True,
) -> dict[str, Any]:
    """
    Wraps text up to `max_lines` and steps down font size from `max_size` to `min_size`
    until the measured bounding box fits within `max_width` (optional `max_height`) and,
    when `center_x`/`center_y` are provided, `is_rect_in_safe_zone(...)`.

    Avoids ellipsis truncation unless the text still exceeds `max_lines` at `min_size`.
    """
    clean = " ".join(str(text or "").split())
    start_size = max(1, int(max_size))
    end_size = max(1, min(start_size, int(min_size)))
    step_size = max(1, int(step))
    extra_shadow = max(0, int(shadow_offset) - int(stroke_width)) if shadow_offset > 0 else 0
    effective_max_w = max(40, int(max_width) - extra_shadow)

    if not clean:
        font = get_font(start_size, bold=bold, base_dir=base_dir, role=role, family=family)
        return {
            "lines": [],
            "font": font,
            "font_size": start_size,
            "width": 0,
            "height": 0,
            "line_heights": [],
            "line_spacing": line_spacing,
            "bbox": None,
            "in_safe_zone": True,
        }

    sizes = list(range(start_size, end_size - 1, -step_size))
    if not sizes or sizes[-1] != end_size:
        sizes.append(end_size)

    def _evaluate(
        fs: int,
        lines: list[str],
        font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    ) -> dict[str, Any]:
        metrics = [_measure_text_bbox(font, ln, stroke_width=stroke_width) for ln in lines]
        text_w = max((m[0] for m in metrics), default=0)
        line_hs = [m[1] for m in metrics]
        total_h = sum(line_hs) + line_spacing * max(0, len(lines) - 1)
        bbox: tuple[float, float, float, float] | None = None
        in_safe = text_w <= effective_max_w
        if center_x is not None and center_y is not None:
            x0 = center_x - text_w / 2.0
            x1 = center_x + text_w / 2.0 + extra_shadow
            y0 = center_y - total_h / 2.0
            y1 = center_y + total_h / 2.0 + extra_shadow
            bbox = (x0, y0, x1, y1)
            in_safe = is_rect_in_safe_zone(x0, y0, x1, y1, enforce_right_rail=enforce_right_rail)
        return {
            "lines": lines,
            "font": font,
            "font_size": fs,
            "width": text_w,
            "height": total_h,
            "line_heights": line_hs,
            "line_spacing": line_spacing,
            "bbox": bbox,
            "in_safe_zone": in_safe,
        }

    for fs in sizes:
        font = get_font(fs, bold=bold, base_dir=base_dir, role=role, family=family)
        # Wrap without truncation first so we step down font size instead of truncating early
        lines = wrap_caption_text(
            clean, font, effective_max_w, max_lines=0, stroke_width=stroke_width
        )
        if max_lines > 0 and len(lines) > max_lines:
            continue
        result = _evaluate(fs, lines, font)
        fits_w = result["width"] <= effective_max_w
        fits_h = max_height is None or (result["height"] + extra_shadow) <= max_height
        if fits_w and fits_h and result["in_safe_zone"]:
            return result

    # Fallback at min_size: allow wrap_caption_text to truncate with ellipsis if > max_lines
    min_font = get_font(end_size, bold=bold, base_dir=base_dir, role=role, family=family)
    fallback_lines = wrap_caption_text(
        clean, min_font, effective_max_w, max_lines=max_lines, stroke_width=stroke_width
    )
    return _evaluate(end_size, fallback_lines, min_font)


def draw_fitted_text(
    draw: ImageDraw.ImageDraw,
    fitted: dict[str, Any],
    position: tuple[float, float],
    *,
    fill_color: tuple[int, ...] = (255, 255, 255, 255),
    stroke_color: tuple[int, ...] = (0, 0, 0, 240),
    stroke_width: int = 0,
    shadow_offset: int | None = None,
    shadow_color: tuple[int, ...] = (0, 0, 0, 160),
    with_outline_and_shadow: bool = True,
) -> tuple[float, float, float, float]:
    """
    Draws a multi-line text block produced by `fit_text_to_box` centered on `position`.
    Returns the rendered (x0, y0, x1, y1) bounding box.
    """
    cx, cy = position
    lines: list[str] = fitted.get("lines") or []
    if not lines:
        return (cx, cy, cx, cy)

    font = fitted["font"]
    line_heights: list[int] = fitted["line_heights"]
    line_spacing: int = fitted.get("line_spacing", 8)
    total_h: int = fitted["height"]
    text_w: int = fitted["width"]

    cur_y = cy - total_h / 2.0
    for ln, lh in zip(lines, line_heights):
        line_cy = cur_y + lh / 2.0
        if with_outline_and_shadow:
            draw_text_with_outline_and_shadow(
                draw,
                (cx, line_cy),
                ln,
                font=font,
                fill_color=fill_color,
                stroke_color=stroke_color,
                stroke_width=stroke_width,
                anchor="mm",
                shadow_offset=shadow_offset,
                shadow_color=shadow_color,
            )
        else:
            draw.text(
                (cx, line_cy),
                ln,
                fill=fill_color,
                font=font,
                anchor="mm",
            )
        cur_y += lh + line_spacing

    eff_shadow = (
        (stroke_width + 4 if shadow_offset is None else shadow_offset)
        if with_outline_and_shadow
        else 0
    )
    extra_shadow = max(0, eff_shadow - stroke_width)
    return (
        cx - text_w / 2.0,
        cy - total_h / 2.0,
        cx + text_w / 2.0 + extra_shadow,
        cy + total_h / 2.0 + extra_shadow,
    )


def get_active_caption_text(
    schedule: Sequence[dict[str, Any]] | None,
    t_sec: float,
) -> str | None:
    """Returns the active caption text at timestamp t_sec from a resolved cue schedule."""
    if not schedule:
        return None
    for entry in schedule:
        try:
            start = float(entry.get("start", -1.0))
            end = float(entry.get("end", -1.0))
        except (TypeError, ValueError):
            continue
        if start <= t_sec < end:
            txt = str(entry.get("text") or "").strip()
            if txt:
                return txt
    return None


def render_caption_overlay(
    text: str,
    width: int = 1080,
    height: int = 1920,
    *,
    safe_x: tuple[int, int] = DEFAULT_CAPTION_SAFE_X,
    safe_y: tuple[int, int] = DEFAULT_CAPTION_SAFE_Y,
    font_size: int = 40,
    min_font_size: int = 22,
    max_lines: int = 3,
    padding_x: int = 28,
    padding_y: int = 14,
    line_spacing: int = 8,
    pill_radius: int = 24,
    pill_fill: tuple[int, int, int, int] = rgba(DEEP_CHARCOAL_RGB, 220),
    pill_outline: tuple[int, int, int, int] = (229, 226, 225, 95),
    pill_outline_width: int = 2,
    fill_color: tuple[int, int, int, int] = TEXT_CRISP_RGBA,
    stroke_color: tuple[int, int, int, int] = (0, 0, 0, 240),
    stroke_width: int = 4,
    base_dir: str | None = None,
) -> Image.Image:
    """
    Renders a semi-transparent caption pill with wrapped, outlined text positioned
    strictly inside the configured (safe_x, safe_y) vertical safe zone.
    """
    from PIL import Image, ImageDraw

    overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    clean = " ".join(str(text or "").split())
    if not clean:
        return overlay

    x_min = max(0, min(width, int(safe_x[0])))
    x_max = max(x_min + 40, min(width, int(safe_x[1])))
    y_min = max(0, min(height, int(safe_y[0])))
    y_max = max(y_min + 24, min(height, int(safe_y[1])))

    max_pill_w = x_max - x_min
    max_pill_h = y_max - y_min
    max_text_w = max(40, max_pill_w - 2 * padding_x)

    chosen_font = get_font(font_size, bold=True, base_dir=base_dir)
    chosen_lines: list[str] = []
    chosen_line_heights: list[int] = []
    chosen_text_w = 0
    chosen_text_h = 0

    for fs in range(int(font_size), int(min_font_size) - 1, -2):
        font = get_font(fs, bold=True, base_dir=base_dir)
        lines = wrap_caption_text(
            clean, font, max_text_w, max_lines=max_lines, stroke_width=stroke_width
        )
        if not lines:
            return overlay
        metrics = [_measure_text_bbox(font, ln, stroke_width=stroke_width) for ln in lines]
        text_w = max(m[0] for m in metrics)
        line_hs = [m[1] for m in metrics]
        text_h = sum(line_hs) + line_spacing * max(0, len(lines) - 1)
        pill_h = text_h + 2 * padding_y

        chosen_font = font
        chosen_lines = lines
        chosen_line_heights = line_hs
        chosen_text_w = text_w
        chosen_text_h = text_h
        if pill_h <= max_pill_h and text_w <= max_text_w:
            break

    pill_w = min(max_pill_w, chosen_text_w + 2 * padding_x)
    pill_h = min(max_pill_h, chosen_text_h + 2 * padding_y)

    cx = (x_min + x_max) // 2
    cy = (y_min + y_max) // 2
    px0 = max(x_min, cx - pill_w // 2)
    px1 = min(x_max, px0 + pill_w)
    py0 = max(y_min, cy - pill_h // 2)
    py1 = min(y_max, py0 + pill_h)

    draw = ImageDraw.Draw(overlay)
    draw.rounded_rectangle(
        (px0, py0, px1, py1),
        radius=min(pill_radius, max(4, (py1 - py0) // 2)),
        fill=pill_fill,
        outline=pill_outline,
        width=pill_outline_width,
    )

    text_cx = (px0 + px1) / 2.0
    total_lines_h = sum(chosen_line_heights) + line_spacing * max(0, len(chosen_lines) - 1)
    cur_y = (py0 + py1 - total_lines_h) / 2.0
    for ln, lh in zip(chosen_lines, chosen_line_heights):
        draw_text_with_outline_and_shadow(
            draw,
            (text_cx, cur_y + lh / 2.0),
            ln,
            font=chosen_font,
            fill_color=fill_color,
            stroke_color=stroke_color,
            stroke_width=stroke_width,
            anchor="mm",
            shadow_offset=max(2, stroke_width),
        )
        cur_y += lh + line_spacing

    return overlay


def draw_caption_overlay(
    frame: Image.Image,
    text: str | None,
    *,
    cache: dict[Any, Image.Image] | None = None,
    safe_x: tuple[int, int] = DEFAULT_CAPTION_SAFE_X,
    safe_y: tuple[int, int] = DEFAULT_CAPTION_SAFE_Y,
    font_size: int = 40,
    min_font_size: int = 22,
    max_lines: int = 3,
    padding_x: int = 28,
    padding_y: int = 14,
    line_spacing: int = 8,
    pill_radius: int = 24,
    pill_fill: tuple[int, int, int, int] = rgba(DEEP_CHARCOAL_RGB, 220),
    pill_outline: tuple[int, int, int, int] = (229, 226, 225, 95),
    pill_outline_width: int = 2,
    fill_color: tuple[int, int, int, int] = TEXT_CRISP_RGBA,
    stroke_color: tuple[int, int, int, int] = (0, 0, 0, 240),
    stroke_width: int = 4,
    base_dir: str | None = None,
) -> Image.Image:
    """Composites a cached Pillow caption overlay onto an RGBA PIL frame."""
    clean = " ".join(str(text or "").split())
    if not clean:
        return frame

    w, h = frame.size
    cache_key = (
        clean,
        w,
        h,
        safe_x,
        safe_y,
        font_size,
        min_font_size,
        max_lines,
        padding_x,
        padding_y,
        line_spacing,
        pill_radius,
        pill_fill,
        pill_outline,
        pill_outline_width,
        fill_color,
        stroke_color,
        stroke_width,
        base_dir,
    )
    overlay = cache.get(cache_key) if cache is not None else None
    if overlay is None:
        overlay = render_caption_overlay(
            clean,
            width=w,
            height=h,
            safe_x=safe_x,
            safe_y=safe_y,
            font_size=font_size,
            min_font_size=min_font_size,
            max_lines=max_lines,
            padding_x=padding_x,
            padding_y=padding_y,
            line_spacing=line_spacing,
            pill_radius=pill_radius,
            pill_fill=pill_fill,
            pill_outline=pill_outline,
            pill_outline_width=pill_outline_width,
            fill_color=fill_color,
            stroke_color=stroke_color,
            stroke_width=stroke_width,
            base_dir=base_dir,
        )
        if cache is not None:
            cache[cache_key] = overlay

    if frame.mode != "RGBA":
        frame = frame.convert("RGBA")
    frame.alpha_composite(overlay)
    return frame


def composite_caption_on_bgr_frame(
    frame_bgr: Any,
    overlay_rgba: Image.Image | None,
) -> Any:
    """Alpha-composites a pre-rendered PIL RGBA caption overlay onto an OpenCV BGR ndarray."""
    if overlay_rgba is None:
        return frame_bgr
    import numpy as np

    bbox = overlay_rgba.getbbox()
    if bbox is None:
        return frame_bgr

    x0, y0, x1, y1 = bbox
    fh, fw = frame_bgr.shape[:2]
    x0 = max(0, min(fw, x0))
    y0 = max(0, min(fh, y0))
    x1 = max(x0, min(fw, x1))
    y1 = max(y0, min(fh, y1))
    if x1 <= x0 or y1 <= y0:
        return frame_bgr

    crop = np.asarray(overlay_rgba.crop((x0, y0, x1, y1)), dtype=np.float32)
    alpha = crop[:, :, 3:4] / 255.0
    fg_bgr = crop[:, :, 2::-1]

    out = frame_bgr.copy()
    bg_roi = out[y0:y1, x0:x1].astype(np.float32)
    blended = fg_bgr * alpha + bg_roi * (1.0 - alpha)
    out[y0:y1, x0:x1] = np.clip(blended, 0, 255).astype(np.uint8)
    return out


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
    """Computes the target date two days prior to reference_date (defaults to operational today - 2 days)."""
    ref = reference_date if reference_date is not None else get_operational_date()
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
    loudnorm: bool = True,
) -> list[str]:
    """Appends shared libx264 / yuv420p / AAC (with optional EBU R128 loudnorm) output flags."""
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
        if loudnorm:
            cmd.extend(["-af", DEFAULT_LOUDNORM_FILTER])
        cmd.extend(["-c:a", "aac", "-b:a", audio_bitrate])
    if faststart:
        cmd.extend(["-movflags", "+faststart"])
    if has_audio:
        cmd.append("-shortest")
    cmd.append(output_path)
    return cmd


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
    loudnorm: bool = True,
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
        loudnorm=loudnorm,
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


def _run_async_safely(coro_or_res: Any) -> Any:
    """Runs an awaitable safely whether or not an asyncio event loop is already active."""
    if not inspect.isawaitable(coro_or_res):
        return coro_or_res
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro_or_res)
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro_or_res).result()


def build_speech_ducking_filter_complex(
    *,
    voice_input: str = "0:a",
    bed_input: str = "1:a",
    voice_volume: float = 1.0,
    bed_volume: float = 0.22,
    duration_mode: str = "longest",
    bed_first: bool = False,
    threshold: float = 0.02,
    ratio: float = 6.0,
    attack_ms: float = 25.0,
    release_ms: float = 180.0,
    knee: float = 2.82843,
    limiter_limit: float = 0.95,
    post_filter: str | None = None,
    output_label: str = "a",
) -> str:
    """
    Builds a shared FFmpeg filter_complex graph that:
    1. Splits the narration stream (`asplit=2`) so one copy acts as the sidechain key.
    2. Ducks the background bed with `sidechaincompress` (fast 25 ms attack, smooth 180 ms
       release, RMS detection) to match `audio_sfx.apply_dynamic_ducking`.
    3. Mixes voice and ducked bed with `amix=inputs=2:duration=...:dropout_transition=0:normalize=0`
       so narration gain is never halved and never jumps when either stream ends.
    4. Caps summed peaks cleanly with `alimiter` (`level=disabled`) before any downstream
       `loudnorm` or AAC encoding.
    """
    v_vol = max(0.0, float(voice_volume))
    b_vol = max(0.0, float(bed_volume))
    sc_threshold = max(0.001, min(1.0, float(threshold)))
    sc_ratio = max(1.0, min(20.0, float(ratio)))
    sc_attack = max(0.01, min(2000.0, float(attack_ms)))
    sc_release = max(0.01, min(9000.0, float(release_ms)))
    sc_knee = max(1.0, min(8.0, float(knee)))
    lim = max(0.0625, min(1.0, float(limiter_limit)))

    mix_inputs = "[bed_ducked][v_mix]" if bed_first else "[v_mix][bed_ducked]"
    tail_filters = (
        f"amix=inputs=2:duration={duration_mode}:dropout_transition=0:normalize=0,"
        f"alimiter=limit={lim:g}:attack=5:release=50:level=disabled"
    )
    if post_filter:
        tail_filters = f"{tail_filters},{post_filter}"

    return (
        f"[{voice_input}]volume={v_vol:.2f},asplit=2[v_mix][v_sc];"
        f"[{bed_input}]volume={b_vol:.2f}[bed_in];"
        f"[bed_in][v_sc]sidechaincompress="
        f"threshold={sc_threshold:g}:ratio={sc_ratio:g}:"
        f"attack={sc_attack:g}:release={sc_release:g}:"
        f"knee={sc_knee:g}:detection=rms:makeup=1[bed_ducked];"
        f"{mix_inputs}{tail_filters}[{output_label}]"
    )


def mix_narration_over_bed(
    narration_wav: str,
    bed_audio_path: str | None,
    output_wav_path: str,
    duration: float,
    *,
    bed_volume: float = 0.22,
    voice_volume: float = 1.0,
    loop_bed: bool = True,
    ffmpeg_exe: str | None = None,
) -> str:
    """
    Mixes a narration WAV track over a sidechain-ducked background music or procedural SFX bed
    using FFmpeg (`asplit=2`, `sidechaincompress`, `amix` with `normalize=0`, and `alimiter`).
    Falls back to `narration_wav` if no bed exists or mixing fails.
    """
    if not bed_audio_path or not os.path.exists(bed_audio_path):
        return narration_wav

    dur = max(0.5, float(duration))
    filter_complex = build_speech_ducking_filter_complex(
        voice_input="0:a",
        bed_input="1:a",
        voice_volume=voice_volume,
        bed_volume=bed_volume,
        duration_mode="longest",
        bed_first=False,
        post_filter=f"atrim=0:{dur:.2f}",
        output_label="a",
    )
    cmd: list[str] = [ffmpeg_exe or FFMPEG_EXE, "-y", "-i", narration_wav]
    if loop_bed:
        cmd.extend(["-stream_loop", "-1"])
    cmd.extend(
        [
            "-i",
            bed_audio_path,
            "-filter_complex",
            filter_complex,
            "-map",
            "[a]",
            "-t",
            f"{dur:.2f}",
            "-ar",
            "44100",
            "-ac",
            "2",
            output_wav_path,
        ]
    )
    try:
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if os.path.exists(output_wav_path) and os.path.getsize(output_wav_path) > 0:
            return output_wav_path
    except Exception as e:
        print(f"⚠️ Could not mix narration with bed audio ({e}), using narration WAV directly.")
    return narration_wav


def _resolve_caption_schedule_from_timeline(
    resolved_timeline: Sequence[dict[str, Any]] | None,
    valid_cues: Sequence[tuple[str, float]],
) -> list[dict[str, Any]]:
    """Maps narration_tts timeline entries back to [{'start', 'end', 'text'}] caption cues."""
    if not resolved_timeline:
        return []
    schedule: list[dict[str, Any]] = []
    for pos, entry in enumerate(resolved_timeline):
        try:
            start = float(entry["start"])
            end = float(entry["end"])
        except (KeyError, TypeError, ValueError):
            continue
        text = str(entry.get("text") or "").strip()
        if not text:
            wav_name = os.path.basename(str(entry.get("wav_path") or ""))
            match = re.match(r"clip_(\d+)\.wav$", wav_name)
            if match:
                idx = int(match.group(1))
                if 0 <= idx < len(valid_cues):
                    text = valid_cues[idx][0]
            elif 0 <= pos < len(valid_cues):
                text = valid_cues[pos][0]
        if text and end > start:
            schedule.append({"start": start, "end": end, "text": text})
    return schedule


def compute_effective_duration(
    base_duration: float,
    timeline: Sequence[dict[str, Any]] | None,
    *,
    tail_pad_sec: float = DEFAULT_NARRATION_TAIL_PAD_SEC,
    max_duration: float | None = None,
) -> float:
    """
    Computes the effective render duration from a synthesized narration timeline or caption schedule.
    Extends `base_duration` to `max(base_duration, final_cue_end + tail_pad_sec)` capped at
    `max_duration` when provided, or returns `base_duration` unchanged when the timeline is empty.
    """
    base = float(base_duration)
    if not timeline:
        return base

    final_end = 0.0
    for entry in timeline:
        try:
            end_val = float(entry["end"])
        except (KeyError, TypeError, ValueError):
            continue
        if end_val > final_end:
            final_end = end_val

    if final_end <= 0.0:
        return base

    extended = max(base, final_end + max(0.0, float(tail_pad_sec)))
    if max_duration is not None:
        ceiling = max(base, float(max_duration))
        extended = min(extended, ceiling)
    return extended


@contextmanager
def prepare_narrated_audio_and_captions(
    cues: Sequence[tuple[str, float]],
    duration: float,
    *,
    bed_audio_path: str | None = None,
    lang: str = "en",
    rate: str | None = None,
    bed_volume: float = 0.22,
    voice_volume: float = 1.0,
    loop_bed: bool = True,
    min_gap_sec: float = 0.15,
    tail_pad_sec: float = DEFAULT_NARRATION_TAIL_PAD_SEC,
    max_duration: float | None = None,
    ffmpeg_exe: str | None = None,
) -> Iterator[tuple[str | None, list[dict[str, Any]]]]:
    """
    Synthesizes bilingual Edge-TTS narration cues via narration_tts.generate_narration_audio_track,
    ducks `bed_audio_path` under speech with FFmpeg `amix`, and guarantees cleanup of all temporary
    WAV files inside a `tempfile.TemporaryDirectory`.

    When `resolved_timeline` extends beyond `duration`, automatically extends the mixed-audio
    duration to `max(duration, final_cue_end + tail_pad_sec)` (capped at `max_duration` if given)
    before calling `mix_narration_over_bed`.

    Yields `(resolved_audio_path, caption_schedule)` where `caption_schedule` is a list of
    `{"start": float, "end": float, "text": str}` entries. Degrades gracefully to
    `(bed_audio_path, [])` when `edge-tts` fails or is offline.
    """
    norm_lang = "es" if (lang or "en").strip().lower() == "es" else "en"
    resolved_bed = bed_audio_path if (bed_audio_path and os.path.exists(bed_audio_path)) else None
    valid_cues = [
        (" ".join(str(text).split()), float(ts))
        for text, ts in (cues or [])
        if str(text or "").strip() and float(ts) >= 0.0
    ]

    with tempfile.TemporaryDirectory(prefix="playmaker_narration_") as temp_dir:
        if not valid_cues:
            yield resolved_bed, []
            return

        narration_wav = os.path.join(temp_dir, f"narration_{norm_lang}.wav")
        mixed_wav = os.path.join(temp_dir, f"mixed_{norm_lang}.wav")
        generated_wav: str | None = None
        resolved_timeline: list[dict[str, Any]] = []

        try:
            import narration_tts

            track_kwargs: dict[str, Any] = {
                "min_gap_sec": min_gap_sec,
                "return_timeline": True,
                "lang": norm_lang,
            }
            if rate is not None:
                track_kwargs["rate"] = rate
            res = _run_async_safely(
                narration_tts.generate_narration_audio_track(
                    valid_cues,
                    duration,
                    narration_wav,
                    **track_kwargs,
                )
            )
            if isinstance(res, tuple) and len(res) == 2:
                generated_wav, resolved_timeline = res[0], list(res[1] or [])
            else:
                generated_wav = res
        except Exception as e:
            print(f"⚠️ Narration synthesis unavailable ({norm_lang}), keeping bed audio only: {e}")
            generated_wav = None
            resolved_timeline = []

        if generated_wav and os.path.exists(generated_wav) and os.path.getsize(generated_wav) > 0:
            caption_schedule = _resolve_caption_schedule_from_timeline(
                resolved_timeline, valid_cues
            )
            effective_duration = compute_effective_duration(
                duration,
                caption_schedule or resolved_timeline,
                tail_pad_sec=tail_pad_sec,
                max_duration=max_duration,
            )
            final_audio = mix_narration_over_bed(
                generated_wav,
                resolved_bed,
                mixed_wav,
                effective_duration,
                bed_volume=bed_volume,
                voice_volume=voice_volume,
                loop_bed=loop_bed,
                ffmpeg_exe=ffmpeg_exe,
            )
            yield final_audio, caption_schedule
        else:
            yield resolved_bed, []


def _format_ass_timestamp(seconds: float) -> str:
    """Formats seconds into ASS timestamp H:MM:SS.cs."""
    clamped = max(0.0, float(seconds))
    total_cs = int(round(clamped * 100))
    cs = total_cs % 100
    total_sec = total_cs // 100
    sec = total_sec % 60
    total_min = total_sec // 60
    mins = total_min % 60
    hours = total_min // 60
    return f"{hours}:{mins:02d}:{sec:02d}.{cs:02d}"


def _escape_ass_text(text: str) -> str:
    """Escapes special ASS override characters while normalizing whitespace."""
    clean = " ".join(str(text or "").split())
    return clean.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")


def build_ass_subtitles_from_schedule(
    caption_schedule: Sequence[dict[str, Any]],
    ass_path: str,
    *,
    width: int = 1080,
    height: int = 1920,
    safe_x: tuple[int, int] = DEFAULT_CAPTION_SAFE_X,
    safe_y: tuple[int, int] = DEFAULT_CAPTION_SAFE_Y,
    font_name: str = "Space Grotesk",
    font_size: int = 40,
) -> str:
    """
    Generates an ASS v4+ subtitle file matching Playmaker typography and strictly
    bounded within `(safe_x, safe_y)` for FFmpeg `ass=` post-pass caption burn-in.
    """
    margin_l = max(0, int(safe_x[0]))
    margin_r = max(0, int(width) - int(safe_x[1]))
    # Alignment=2 anchors bottom-center at y = height - MarginV; keep inside safe_y
    margin_v = max(0, int(height) - int(safe_y[1]))

    header = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {int(width)}\n"
        f"PlayResY: {int(height)}\n"
        "WrapStyle: 1\n"
        "ScaledBorderAndShadow: yes\n"
        "\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: PlaymakerCaption,{font_name},{int(font_size)},&H00E1E2E5,&H0014FF39,"
        f"&H24131313,&H3C131313,1,0,0,0,100,100,0,0,3,14,0,2,{margin_l},{margin_r},{margin_v},1\n"
        "\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )

    lines = [header]
    for entry in caption_schedule or []:
        txt = _escape_ass_text(entry.get("text", ""))
        if not txt:
            continue
        try:
            start = float(entry["start"])
            end = float(entry["end"])
        except (KeyError, TypeError, ValueError):
            continue
        if end <= start:
            continue
        lines.append(
            f"Dialogue: 0,{_format_ass_timestamp(start)},{_format_ass_timestamp(end)},"
            f"PlaymakerCaption,,0,0,0,,{txt}\n"
        )

    with open(ass_path, "w", encoding="utf-8") as fh:
        fh.writelines(lines)
    return ass_path

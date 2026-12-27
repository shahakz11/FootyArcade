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
import sys
import tempfile
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator
    from typing import IO

    from PIL import Image, ImageDraw, ImageFont

from scripts.brand_tokens import (
    FONT_DATA_BOLD,
    FONT_DATA_REGULAR,
    FONT_HEADLINE,
    FONT_HEADLINE_BOLD,
    FONT_HEADLINE_EXTRABOLD_ITALIC,
    FONT_HEADLINE_ITALIC,
    FONT_UI_BOLD,
    FONT_UI_REGULAR,
    FONT_UI_SEMIBOLD,
    is_rect_in_safe_zone,
)
from scripts.social_uploader_utils import get_operational_date

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_LOUDNORM_FILTER = "loudnorm=I=-14:TP=-1.5:LRA=11"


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
    if key in ("headline_italic", "display_italic", "barlow_condensed_italic"):
        return [FONT_HEADLINE_EXTRABOLD_ITALIC, FONT_HEADLINE_ITALIC, FONT_HEADLINE]
    if key in ("headline", "display", "barlow_condensed", "barlow"):
        return (
            [FONT_HEADLINE, FONT_HEADLINE_BOLD, FONT_UI_BOLD]
            if bold
            else [FONT_HEADLINE_BOLD, FONT_HEADLINE, FONT_UI_BOLD]
        )
    if key in ("data", "body"):
        return [FONT_DATA_BOLD, FONT_DATA_REGULAR] if bold else [FONT_DATA_REGULAR, FONT_DATA_BOLD]
    # Default "ui" / "title" / "plus_jakarta_sans" / "jakarta"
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
    Loads bundled Playmaker Editorial Emerald OFL typography (Barlow Condensed,
    Plus Jakarta Sans) by role ("headline", "ui", "data") or family name, falling
    back cleanly to bundled Arial and system sans-serif fonts.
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


def build_audio_filter_chain(
    *,
    loudnorm: bool = True,
    fade_out_sec: float | None = None,
    audio_duration_sec: float | None = None,
) -> str | None:
    """Builds an FFmpeg -af filter chain with optional trailing afade before loudnorm."""
    filters: list[str] = []
    if (
        fade_out_sec is not None
        and audio_duration_sec is not None
        and fade_out_sec > 0
        and audio_duration_sec > 0
    ):
        clamped_fade = min(float(fade_out_sec), float(audio_duration_sec))
        fade_start = max(0.0, float(audio_duration_sec) - clamped_fade)
        filters.append(f"afade=t=out:st={fade_start:.3f}:d={clamped_fade:.3f}")
    if loudnorm:
        filters.append(DEFAULT_LOUDNORM_FILTER)
    return ",".join(filters) if filters else None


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
    fade_out_sec: float | None = None,
    audio_duration_sec: float | None = None,
) -> list[str]:
    """Appends shared libx264 / yuv420p / AAC (with optional afade and EBU R128 loudnorm) output flags."""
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
        af_chain = build_audio_filter_chain(
            loudnorm=loudnorm,
            fade_out_sec=fade_out_sec,
            audio_duration_sec=audio_duration_sec,
        )
        if af_chain:
            cmd.extend(["-af", af_chain])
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
    fade_out_sec: float | None = None,
    audio_duration_sec: float | None = None,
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
        fade_out_sec=fade_out_sec,
        audio_duration_sec=audio_duration_sec,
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


@lru_cache(maxsize=16)
def get_dim_overlay(
    width: int,
    height: int,
    rgba_color: tuple[int, int, int, int],
) -> Image.Image:
    """Returns a cached solid RGBA dim overlay image for the given dimensions and color."""
    from PIL import Image

    return Image.new("RGBA", (width, height), rgba_color)


def resolve_short_puzzle_ids(
    game_id: str,
    target_date: Any = None,
    *,
    default_cycle_days: int | None = None,
) -> tuple[int, int]:
    """Resolves `(chrono_pnum, content_id)` via `resolve_game_puzzle_ids`, falling back to `(1, 1)`."""
    from scripts.schedule_resolver import resolve_game_puzzle_ids

    effective_date = target_date if target_date is not None else get_operational_date()
    kwargs: dict[str, Any] = {"target_date": effective_date}
    if default_cycle_days is not None:
        kwargs["default_cycle_days"] = max(1, int(default_cycle_days))
    chrono_pnum, content_id = resolve_game_puzzle_ids(game_id, **kwargs)
    if content_id is None:
        return 1, 1
    return (chrono_pnum if chrono_pnum is not None else content_id), content_id


def run_rawvideo_audio_render_pipeline(
    output_path: str,
    *,
    width: int = 1080,
    height: int = 1920,
    fps: int = 30,
    total_frames: int,
    duration: float,
    sfx_events: list[tuple[str, float]],
    render_frame: Callable[[Any, int], Image.Image],
    cap: Any = None,
    fallback_frame: Any = None,
    require_capture: bool = False,
    capture_error_message: str | Callable[[int], str] | None = None,
    music_bed_path: str | None = None,
    progress_callback: Callable[[int, int], None] | None = None,
    progress_interval: int | None = None,
    ffmpeg_exe: str | None = None,
    audio_builder: Callable[..., Any] | None = None,
    pipe_cmd_builder: Callable[..., list[str]] | None = None,
    pipe_opener: Callable[[list[str]], Any] | None = None,
) -> None:
    """
    Runs the shared single-pass rawvideo + synthesized audio FFmpeg render pipeline:
    - Ensures parent output directory exists
    - Creates a temporary directory and builds `master_audio.wav` via `audio_builder`
    - Builds the FFmpeg rawvideo command with `loop_audio=False` and `faststart=True`
    - Streams `total_frames` frames from an optional looping `cv2.VideoCapture` (or `fallback_frame`)
      through `render_frame(bg_frame, frame_idx)` into `pipe_opener`
    - Invokes optional `progress_callback(frame_idx, total_frames)` or interval progress logging
    - Always releases `cap` in a `finally` block
    """
    out_dir = os.path.dirname(os.path.abspath(output_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    if audio_builder is None:
        from audio_sfx import build_audio_track

        resolved_audio_builder = build_audio_track
    else:
        resolved_audio_builder = audio_builder

    resolved_pipe_cmd_builder = (
        pipe_cmd_builder if pipe_cmd_builder is not None else build_rawvideo_pipe_cmd
    )
    resolved_pipe_opener = pipe_opener if pipe_opener is not None else open_rawvideo_ffmpeg_pipe

    pos_frames_prop = 1  # cv2.CAP_PROP_POS_FRAMES == 1
    if cap is not None:
        try:
            import cv2

            pos_frames_prop = cv2.CAP_PROP_POS_FRAMES
        except ImportError:
            pos_frames_prop = 1

    def _capture_err(frame_idx: int) -> str:
        if callable(capture_error_message):
            return capture_error_message(frame_idx)
        if capture_error_message:
            return capture_error_message
        return f"Failed to read frame {frame_idx} from background video"

    try:
        with tempfile.TemporaryDirectory() as temp_dir:
            master_wav = os.path.join(temp_dir, "master_audio.wav")
            resolved_audio_builder(
                sfx_events,
                duration,
                master_wav,
                music_bed_path=music_bed_path,
            )
            cmd = resolved_pipe_cmd_builder(
                output_path,
                width=width,
                height=height,
                fps=fps,
                audio_input=master_wav,
                loop_audio=False,
                faststart=True,
                ffmpeg_exe=ffmpeg_exe if ffmpeg_exe is not None else FFMPEG_EXE,
            )
            with resolved_pipe_opener(cmd) as pipe_stdin:
                for frame_idx in range(total_frames):
                    if cap is not None:
                        ret, frame = cap.read()
                        if not ret:
                            cap.set(pos_frames_prop, 0)
                            ret, frame = cap.read()
                        if require_capture:
                            if not ret:
                                raise OSError(_capture_err(frame_idx))
                            bg_frame = frame
                        else:
                            bg_frame = frame if (ret and frame is not None) else fallback_frame
                    else:
                        if require_capture:
                            raise OSError(_capture_err(frame_idx))
                        bg_frame = fallback_frame

                    pil_frame = render_frame(bg_frame, frame_idx)
                    rgb_frame = pil_frame if pil_frame.mode == "RGB" else pil_frame.convert("RGB")
                    pipe_stdin.write(rgb_frame.tobytes())

                    if progress_callback is not None:
                        progress_callback(frame_idx, total_frames)
                    elif progress_interval and (
                        (frame_idx + 1) % progress_interval == 0 or frame_idx == total_frames - 1
                    ):
                        pct = ((frame_idx + 1) / float(total_frames)) * 100.0
                        print(f"   Progress: {frame_idx + 1}/{total_frames} ({pct:.1f}%)")
    finally:
        if cap is not None:
            cap.release()


def dispatch_short_uploads(
    output_path: str,
    *,
    youtube_title: str,
    caption: str,
    lang: str = "en",
    privacy: str = "public",
    base_dir: str | None = None,
    python_exe: str | None = None,
) -> tuple[bool, bool]:
    """Dispatches YouTube Shorts and Instagram Reels CLI uploaders with independent error handling."""
    root = base_dir if base_dir is not None else REPO_ROOT
    exe = python_exe if python_exe is not None else sys.executable
    print("🚀 Auto-upload enabled: Publishing to YouTube Shorts & Instagram Reels...")

    yt_ok = False
    cmd_yt = [
        exe,
        os.path.join(root, "scripts", "youtube_uploader.py"),
        "--file",
        output_path,
        "--title",
        youtube_title,
        "--privacy",
        privacy,
        "--lang",
        lang,
    ]
    try:
        subprocess.run(cmd_yt, check=True)
        yt_ok = True
    except Exception as e:
        print(f"⚠️ YouTube upload error: {e}")

    ig_ok = False
    cmd_ig = [
        exe,
        os.path.join(root, "scripts", "instagram_uploader.py"),
        "--file",
        output_path,
        "--caption",
        caption,
    ]
    try:
        subprocess.run(cmd_ig, check=True)
        ig_ok = True
    except Exception as e:
        print(f"⚠️ Instagram upload error: {e}")

    return yt_ok, ig_ok

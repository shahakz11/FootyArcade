#!/usr/bin/env python3
"""
Deterministic Procedural Pitch & Stadium Floodlight Motion B-Roll Generator
and Portrait Still Ken Burns Adapter.

Matches the visual language of `video_engine/src/components/BackgroundLayer.tsx`:
- Deep charcoal / pitch-black atmospheric stadium sky
- Swaying left and right stadium floodlight cones
- Pulsing central floodlight aura
- Perspective football pitch mowing stripes at the lower horizon
- Soft vignette and full-frame motion (passing frame-level quality inspection)

All outputs are strictly 9:16 portrait HD (>=720x1280), H.264 (`libx264`),
`yuv420p`, audio-stripped (`-an`), and `+faststart` optimized.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from typing import Any

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.broll_ffmpeg import DEFAULT_CRF, DEFAULT_PRESET  # noqa: E402
from scripts.broll_manager import (  # noqa: E402
    ASPECT_RATIO_TOLERANCE,
    PREFERRED_BROLL_HEIGHT,
    PREFERRED_BROLL_WIDTH,
    _get_video_dimensions,
    validate_broll_dimensions,
)
from scripts.render_helpers import get_ffmpeg_exe  # noqa: E402

DEFAULT_PROCEDURAL_WIDTH = PREFERRED_BROLL_WIDTH  # 720
DEFAULT_PROCEDURAL_HEIGHT = PREFERRED_BROLL_HEIGHT  # 1280
DEFAULT_PROCEDURAL_FPS = 24
DEFAULT_PROCEDURAL_DURATION_SEC = 6.0
DEFAULT_PROCEDURAL_MIN_BYTES = 100_000


@dataclass(frozen=True)
class ProceduralPreset:
    slug: str
    label: str
    # Primary floodlight RGB accents (0-255 scale)
    beam_r: float
    beam_g: float
    beam_b: float
    # Pitch turf RGB accents
    turf_r: float
    turf_g: float
    turf_b: float
    # Motion frequencies & phase offsets (deterministic per preset)
    sweep_freq_left: float
    sweep_freq_right: float
    pulse_freq: float
    turf_scroll: float
    phase_offset: float


PROCEDURAL_PRESETS: tuple[ProceduralPreset, ...] = (
    ProceduralPreset(
        slug="stadium_floodlights",
        label="Stadium Floodlights Classic",
        beam_r=57.0,
        beam_g=255.0,
        beam_b=20.0,
        turf_r=27.0,
        turf_g=108.0,
        turf_b=38.0,
        sweep_freq_left=1.15,
        sweep_freq_right=0.92,
        pulse_freq=1.6,
        turf_scroll=0.55,
        phase_offset=0.0,
    ),
    ProceduralPreset(
        slug="pitch_stripes_sweep",
        label="Pitch Stripes Sweep",
        beam_r=38.0,
        beam_g=235.0,
        beam_b=98.0,
        turf_r=34.0,
        turf_g=132.0,
        turf_b=52.0,
        sweep_freq_left=1.45,
        sweep_freq_right=1.10,
        pulse_freq=1.9,
        turf_scroll=0.85,
        phase_offset=0.7,
    ),
    ProceduralPreset(
        slug="night_arena_pulse",
        label="Night Arena Pulse",
        beam_r=16.0,
        beam_g=215.0,
        beam_b=145.0,
        turf_r=22.0,
        turf_g=118.0,
        turf_b=58.0,
        sweep_freq_left=0.95,
        sweep_freq_right=1.35,
        pulse_freq=2.2,
        turf_scroll=0.65,
        phase_offset=1.4,
    ),
    ProceduralPreset(
        slug="derby_lights_pan",
        label="Derby Lights Pan",
        beam_r=110.0,
        beam_g=245.0,
        beam_b=55.0,
        turf_r=30.0,
        turf_g=124.0,
        turf_b=44.0,
        sweep_freq_left=1.65,
        sweep_freq_right=1.25,
        pulse_freq=1.45,
        turf_scroll=0.95,
        phase_offset=2.1,
    ),
    ProceduralPreset(
        slug="center_circle_aura",
        label="Center Circle Aura",
        beam_r=45.0,
        beam_g=240.0,
        beam_b=120.0,
        turf_r=36.0,
        turf_g=138.0,
        turf_b=54.0,
        sweep_freq_left=1.05,
        sweep_freq_right=1.45,
        pulse_freq=2.0,
        turf_scroll=0.70,
        phase_offset=2.8,
    ),
    ProceduralPreset(
        slug="tactical_turf_drift",
        label="Tactical Turf Drift",
        beam_r=24.0,
        beam_g=205.0,
        beam_b=175.0,
        turf_r=25.0,
        turf_g=122.0,
        turf_b=64.0,
        sweep_freq_left=1.30,
        sweep_freq_right=0.88,
        pulse_freq=1.75,
        turf_scroll=1.05,
        phase_offset=3.5,
    ),
    ProceduralPreset(
        slug="matchday_spotlight",
        label="Matchday Spotlight",
        beam_r=145.0,
        beam_g=250.0,
        beam_b=70.0,
        turf_r=32.0,
        turf_g=126.0,
        turf_b=40.0,
        sweep_freq_left=1.55,
        sweep_freq_right=1.18,
        pulse_freq=2.35,
        turf_scroll=0.78,
        phase_offset=4.2,
    ),
    ProceduralPreset(
        slug="corner_beam_sweep",
        label="Corner Beam Sweep",
        beam_r=70.0,
        beam_g=248.0,
        beam_b=110.0,
        turf_r=28.0,
        turf_g=116.0,
        turf_b=46.0,
        sweep_freq_left=1.75,
        sweep_freq_right=1.02,
        pulse_freq=1.55,
        turf_scroll=0.88,
        phase_offset=4.9,
    ),
    ProceduralPreset(
        slug="tunnel_glow_rise",
        label="Tunnel Glow Rise",
        beam_r=52.0,
        beam_g=228.0,
        beam_b=168.0,
        turf_r=26.0,
        turf_g=112.0,
        turf_b=52.0,
        sweep_freq_left=1.12,
        sweep_freq_right=1.52,
        pulse_freq=2.10,
        turf_scroll=0.62,
        phase_offset=5.6,
    ),
    ProceduralPreset(
        slug="warmup_pitch_wave",
        label="Warmup Pitch Wave",
        beam_r=88.0,
        beam_g=242.0,
        beam_b=42.0,
        turf_r=40.0,
        turf_g=142.0,
        turf_b=48.0,
        sweep_freq_left=1.38,
        sweep_freq_right=1.22,
        pulse_freq=1.85,
        turf_scroll=0.92,
        phase_offset=0.35,
    ),
    ProceduralPreset(
        slug="champions_beam_cross",
        label="Champions Beam Cross",
        beam_r=64.0,
        beam_g=218.0,
        beam_b=235.0,
        turf_r=24.0,
        turf_g=118.0,
        turf_b=66.0,
        sweep_freq_left=1.60,
        sweep_freq_right=1.40,
        pulse_freq=2.05,
        turf_scroll=0.75,
        phase_offset=1.05,
    ),
    ProceduralPreset(
        slug="penalty_box_aura",
        label="Penalty Box Aura",
        beam_r=120.0,
        beam_g=238.0,
        beam_b=96.0,
        turf_r=34.0,
        turf_g=134.0,
        turf_b=46.0,
        sweep_freq_left=1.24,
        sweep_freq_right=1.58,
        pulse_freq=1.95,
        turf_scroll=0.82,
        phase_offset=1.75,
    ),
)


def get_procedural_preset(preset_slug: str | None = None, index: int = 0) -> ProceduralPreset:
    """Returns a deterministic ProceduralPreset by slug or cyclic index."""
    if preset_slug:
        normalized = preset_slug.strip().lower()
        for preset in PROCEDURAL_PRESETS:
            if preset.slug == normalized:
                return preset
    return PROCEDURAL_PRESETS[index % len(PROCEDURAL_PRESETS)]


def build_procedural_stadium_ffmpeg_cmd(
    output_path: str,
    *,
    preset: ProceduralPreset,
    width: int = DEFAULT_PROCEDURAL_WIDTH,
    height: int = DEFAULT_PROCEDURAL_HEIGHT,
    duration_sec: float = DEFAULT_PROCEDURAL_DURATION_SEC,
    fps: int = DEFAULT_PROCEDURAL_FPS,
    ffmpeg_exe: str | None = None,
    crf: int = DEFAULT_CRF,
    preset_speed: str = DEFAULT_PRESET,
) -> list[str]:
    """
    Builds a deterministic FFmpeg command that synthesizes an animated 9:16
    stadium floodlight and pitch motion clip matching BackgroundLayer.tsx.

    Renders the procedural shader at 1/4 linear scale (180x320) for speed and
    smooth atmospheric bokeh, then upscales with Lanczos to target 9:16 HD
    (720x1280) with subtle temporal grain to avoid banding and static corners.
    """
    exe = ffmpeg_exe or get_ffmpeg_exe()
    render_w = max(90, width // 8)
    render_h = max(160, height // 8)
    dur_str = f"{float(duration_sec):.2f}".rstrip("0").rstrip(".") or "6"

    ph = preset.phase_offset
    fl = preset.sweep_freq_left
    fr = preset.sweep_freq_right
    fp = preset.pulse_freq
    ts = preset.turf_scroll

    # Normalized coordinates: nx = X/W in [0,1], ny = Y/H in [0,1]
    # Left & right swaying floodlight cones from top corners + pulsing upper-center aura
    # + perspective pitch mowing stripes in the lower third + smooth vignette.
    left_beam = (
        f"exp(-18*pow((X/W)-(0.15+0.42*(Y/H)+0.18*sin(T*{fl:.3f}+{ph:.3f})*(Y/H)),2))"
        f"*(1-0.45*(Y/H))"
    )
    right_beam = (
        f"exp(-18*pow((X/W)-(0.85-0.42*(Y/H)+0.18*cos(T*{fr:.3f}+{ph:.3f})*(Y/H)),2))"
        f"*(1-0.45*(Y/H))"
    )
    aura = (
        f"(0.55+0.45*sin(T*{fp:.3f}+{ph:.3f}))"
        f"*exp(-8*(pow((X/W)-0.5-0.12*sin(T*0.7+{ph:.3f}),2)+pow((Y/H)-0.24,2)))"
    )
    # Moving atmospheric wave ensures full-frame motion across all corners too
    atmos_wave = f"(0.5+0.5*sin(6.283*((X/W)*1.2+(Y/H)*0.8-T*0.42)+{ph:.3f}))"
    # Pitch horizon & mowing stripes in lower half (ny > 0.52)
    pitch_mask = "clip(((Y/H)-0.50)/0.28,0,1)"
    stripes = f"(0.55+0.45*sin(18*((X/W)-0.5)/(0.35+(Y/H))+T*{ts * 4.0:.3f}+{ph:.3f}))"
    center_spot = (
        f"exp(-24*(pow((X/W)-0.5,2)+pow(((Y/H)-0.82)*2.2,2)))"
        f"*(0.65+0.35*cos(T*{fp * 0.9:.3f}+{ph:.3f}))"
    )

    beam_sum = f"({left_beam}*0.55+{right_beam}*0.50+{aura}*0.62+{center_spot}*0.55)"
    # Base charcoal sky (24..44) + subtle atmospheric motion + beams + turf
    r_expr = (
        f"clip(22+12*{atmos_wave}+{preset.beam_r:.1f}*0.58*{beam_sum}"
        f"+{preset.turf_r:.1f}*{pitch_mask}*{stripes},18,245)"
    )
    g_expr = (
        f"clip(28+14*{atmos_wave}+{preset.beam_g:.1f}*0.58*{beam_sum}"
        f"+{preset.turf_g:.1f}*{pitch_mask}*{stripes},22,250)"
    )
    b_expr = (
        f"clip(24+12*{atmos_wave}+{preset.beam_b:.1f}*0.58*{beam_sum}"
        f"+{preset.turf_b:.1f}*{pitch_mask}*{stripes},18,245)"
    )

    vf = (
        f"format=rgb24,"
        f"geq=r='{r_expr}':g='{g_expr}':b='{b_expr}',"
        f"scale={width}:{height}:flags=lanczos,"
        f"noise=alls=4:allf=t,"
        f"format=yuv420p"
    )

    return [
        exe,
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"color=c=#0e0e0e:s={render_w}x{render_h}:r={fps}:d={dur_str}",
        "-vf",
        vf,
        "-t",
        dur_str,
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        preset_speed,
        "-crf",
        str(crf),
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        output_path,
    ]


def generate_procedural_broll_clip(
    output_path: str,
    *,
    preset_slug: str | None = None,
    preset_index: int = 0,
    width: int = DEFAULT_PROCEDURAL_WIDTH,
    height: int = DEFAULT_PROCEDURAL_HEIGHT,
    duration_sec: float = DEFAULT_PROCEDURAL_DURATION_SEC,
    fps: int = DEFAULT_PROCEDURAL_FPS,
    ffmpeg_exe: str | None = None,
    min_output_bytes: int = DEFAULT_PROCEDURAL_MIN_BYTES,
    timeout: float = 90.0,
) -> tuple[bool, dict[str, Any], str]:
    """
    Renders a deterministic 9:16 HD procedural stadium/pitch motion clip atomically
    into `output_path`. Returns `(success, metadata, reason)`.
    """
    ok_dims, dim_reason = validate_broll_dimensions(
        width,
        height,
        min_width=PREFERRED_BROLL_WIDTH,
        min_height=PREFERRED_BROLL_HEIGHT,
        aspect_tolerance=ASPECT_RATIO_TOLERANCE,
    )
    if not ok_dims:
        return (False, {}, f"invalid procedural target dimensions: {dim_reason}")

    preset = get_procedural_preset(preset_slug=preset_slug, index=preset_index)
    target_dir = os.path.dirname(os.path.abspath(output_path)) or "."
    os.makedirs(target_dir, exist_ok=True)
    fd, tmp_out = tempfile.mkstemp(prefix=".proc_broll_", suffix=".mp4", dir=target_dir)
    os.close(fd)

    try:
        cmd = build_procedural_stadium_ffmpeg_cmd(
            tmp_out,
            preset=preset,
            width=width,
            height=height,
            duration_sec=duration_sec,
            fps=fps,
            ffmpeg_exe=ffmpeg_exe,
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
            return (False, {}, f"procedural ffmpeg execution error: {exc}")

        if res.returncode != 0 or not os.path.exists(tmp_out):
            tail = (res.stderr or "").strip().splitlines()[-1:] or ["unknown ffmpeg error"]
            return (False, {}, f"procedural ffmpeg failed (rc={res.returncode}): {tail[0]}")

        size_bytes = os.path.getsize(tmp_out)
        if size_bytes < min_output_bytes:
            return (
                False,
                {},
                f"procedural clip too small ({size_bytes} bytes < {min_output_bytes})",
            )

        actual_dims = _get_video_dimensions(tmp_out)
        if actual_dims is not None:
            ok_actual, actual_reason = validate_broll_dimensions(
                actual_dims[0],
                actual_dims[1],
                min_width=PREFERRED_BROLL_WIDTH,
                min_height=PREFERRED_BROLL_HEIGHT,
                aspect_tolerance=ASPECT_RATIO_TOLERANCE,
            )
            if not ok_actual:
                return (False, {}, f"procedural dimension check failed: {actual_reason}")

        os.chmod(tmp_out, 0o644)
        os.replace(tmp_out, output_path)
        meta = {
            "source": "procedural",
            "preset": preset.slug,
            "label": preset.label,
            "width": actual_dims[0] if actual_dims else width,
            "height": actual_dims[1] if actual_dims else height,
            "duration_sec": duration_sec,
            "codec_mode": "libx264",
            "license": "CC0-1.0",
            "attribution": "Playmaker Procedural Stadium Motion",
        }
        return (True, meta, "ok")
    finally:
        if os.path.exists(tmp_out):
            try:
                os.remove(tmp_out)
            except OSError:
                pass


def build_ken_burns_ffmpeg_cmd(
    image_path: str,
    output_path: str,
    *,
    width: int = DEFAULT_PROCEDURAL_WIDTH,
    height: int = DEFAULT_PROCEDURAL_HEIGHT,
    duration_sec: float = DEFAULT_PROCEDURAL_DURATION_SEC,
    fps: int = DEFAULT_PROCEDURAL_FPS,
    ffmpeg_exe: str | None = None,
    crf: int = DEFAULT_CRF,
    preset_speed: str = DEFAULT_PRESET,
) -> list[str]:
    """
    Builds an FFmpeg command that converts a high-resolution portrait still image
    into a smooth 9:16 HD H.264 Ken Burns pan-and-zoom motion clip.
    """
    exe = ffmpeg_exe or get_ffmpeg_exe()
    total_frames = max(24, int(round(duration_sec * fps)))
    dur_str = f"{float(duration_sec):.2f}".rstrip("0").rstrip(".") or "6"
    # Scale up slightly beyond target 9:16 frame, center-crop, then apply smooth Ken Burns zoompan
    pre_w = int(round(width * 1.35))
    pre_h = int(round(height * 1.35))
    vf = (
        f"scale={pre_w}:{pre_h}:force_original_aspect_ratio=increase,"
        f"crop={pre_w}:{pre_h},"
        f"zoompan=z='min(1.0+0.0014*on,1.18)':"
        f"x='iw/2-(iw/zoom/2)+on*0.6':"
        f"y='ih/2-(ih/zoom/2)-on*0.4':"
        f"d={total_frames}:s={width}x{height}:fps={fps},"
        f"setsar=1,format=yuv420p"
    )
    return [
        exe,
        "-y",
        "-i",
        image_path,
        "-vf",
        vf,
        "-t",
        dur_str,
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        preset_speed,
        "-crf",
        str(crf),
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        output_path,
    ]


def render_ken_burns_portrait_clip(
    image_path: str,
    output_path: str,
    *,
    width: int = DEFAULT_PROCEDURAL_WIDTH,
    height: int = DEFAULT_PROCEDURAL_HEIGHT,
    duration_sec: float = DEFAULT_PROCEDURAL_DURATION_SEC,
    fps: int = DEFAULT_PROCEDURAL_FPS,
    ffmpeg_exe: str | None = None,
    min_output_bytes: int = DEFAULT_PROCEDURAL_MIN_BYTES,
    timeout: float = 90.0,
) -> tuple[bool, str, str]:
    """
    Renders a smooth 9:16 HD Ken Burns H.264 clip atomically from a portrait still image.
    Returns `(success, codec_mode, reason)`.
    """
    if not image_path or not os.path.exists(image_path):
        return (False, "", "source image does not exist")

    target_dir = os.path.dirname(os.path.abspath(output_path)) or "."
    os.makedirs(target_dir, exist_ok=True)
    fd, tmp_out = tempfile.mkstemp(prefix=".kb_broll_", suffix=".mp4", dir=target_dir)
    os.close(fd)

    try:
        cmd = build_ken_burns_ffmpeg_cmd(
            image_path,
            tmp_out,
            width=width,
            height=height,
            duration_sec=duration_sec,
            fps=fps,
            ffmpeg_exe=ffmpeg_exe,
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
            return (False, "", f"ken burns ffmpeg error: {exc}")

        if res.returncode != 0 or not os.path.exists(tmp_out):
            tail = (res.stderr or "").strip().splitlines()[-1:] or ["unknown ffmpeg error"]
            return (False, "", f"ken burns ffmpeg failed (rc={res.returncode}): {tail[0]}")

        size_bytes = os.path.getsize(tmp_out)
        if size_bytes < min_output_bytes:
            return (
                False,
                "",
                f"ken burns output too small ({size_bytes} bytes < {min_output_bytes})",
            )

        os.chmod(tmp_out, 0o644)
        os.replace(tmp_out, output_path)
        return (True, "libx264", "ok")
    finally:
        if os.path.exists(tmp_out):
            try:
                os.remove(tmp_out)
            except OSError:
                pass

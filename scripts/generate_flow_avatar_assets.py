#!/usr/bin/env python3
"""
Generate and Manage Master Avatar Video Suite via Google Flow MCP.

This script documents and automates the one-time generation, ingestion,
standardization, and verification of the 3 modular motion primitives
and anchor still for the Line'm Up / Playmaker video pipeline.

Assets Generated:
1. marco_casual_still_anchor.png:
   - Model: Nano Banana 2.1 (0 credits)
   - Prompt: Waist-up portrait of charismatic 28yo presenter in modern minimalist streetwear hoodie.
   - Visual: Chroma-key green screen, studio rim lighting, neutral relaxed pose.
2. avatar_point_up_idle.mp4:
   - Model: Omni 1.2 Flash (12 credits)
   - Duration: 4.0s @ 30fps, 1080x1920 vertical (9:16)
   - Motion: Gestures and points upward toward match title/cards, returns to neutral loop.
3. avatar_walk_off_left.mp4:
   - Model: Omni 1.2 Flash (12 credits)
   - Duration: 4.0s @ 30fps, 1080x1920 vertical (9:16)
   - Motion: Decisively turns 90° left and physically walks completely off-camera.
4. avatar_walk_off_right.mp4:
   - Model: Omni 1.2 Flash (12 credits)
   - Duration: 4.0s @ 30fps, 1080x1920 vertical (9:16)
   - Motion: Decisively turns 90° right and physically walks completely off-camera.

Total Cost: 36 Google Flow credits (one-time permanent investment).
Subsequent video renders incur 0 ongoing Flow credits forever.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ASSETS_DIR = WORKSPACE_ROOT / "assets" / "avatar_clips"
DEFAULT_FLOW_ROOT = Path.home() / "flow-mcp-out"

SCENE_SPECS = [
    {
        "id": "anchor_still",
        "filename": "marco_casual_still_anchor.png",
        "type": "image",
        "model": "Nano Banana 2.1",
        "credits": 0,
        "aspect_ratio": "9:16",
        "prompt": (
            "Medium shot waist-up portrait of a charismatic 28-year-old male football presenter "
            "with neat short dark hair and a light stubble, wearing a stylish minimalist matte black "
            "casual streetwear hoodie over a plain dark t-shirt, standing relaxed with arms resting naturally "
            "at his sides facing directly into the camera with a confident friendly smile. Centered in lower half "
            "of 9:16 vertical frame with generous clear space above. Shot against a solid pure flat chroma-key bright "
            "green screen studio background. Crisp bright studio rim lighting tracing shoulders and hair, soft key light "
            "on face, ultra sharp silhouette edges with no motion blur."
        ),
    },
    {
        "id": "point_up_idle",
        "filename": "avatar_point_up_idle.mp4",
        "type": "video",
        "model": "Omni 1.2 Flash",
        "credits": 12,
        "duration": 4.0,
        "aspect_ratio": "9:16",
        "resolution": "720p",
        "download_quality": "upscaled",
        "technique": "seamless-loop",
        "prompt": (
            "Medium shot waist-up of the charismatic football presenter wearing the dark streetwear hoodie "
            "against the solid green screen background. He looks into camera with an engaging smile, raises his right arm "
            "and points his index finger upwards towards the top of the frame for one second, then lowers his arm smoothly "
            "back down to his side, returning to the neutral forward-facing stance. Locked-off static camera, flat chroma-key "
            "green screen, studio rim lighting."
        ),
    },
    {
        "id": "point_left",
        "filename": "avatar_point_left.mp4",
        "type": "video",
        "model": "Omni 1.2 Flash",
        "credits": 12,
        "duration": 4.0,
        "aspect_ratio": "9:16",
        "resolution": "720p",
        "download_quality": "upscaled",
        "technique": "seamless-loop",
        "prompt": "Medium shot waist-up pointing left and lowering hand.",
    },
    {
        "id": "point_right",
        "filename": "avatar_point_right.mp4",
        "type": "video",
        "model": "Omni 1.2 Flash",
        "credits": 12,
        "duration": 4.0,
        "aspect_ratio": "9:16",
        "resolution": "720p",
        "download_quality": "upscaled",
        "technique": "seamless-loop",
        "prompt": "Medium shot waist-up pointing right and lowering hand.",
    },
    {
        "id": "neutral_idle",
        "filename": "avatar_neutral_idle.mp4",
        "type": "video",
        "model": "Omni 1.2 Flash",
        "credits": 12,
        "duration": 4.0,
        "aspect_ratio": "9:16",
        "resolution": "720p",
        "download_quality": "upscaled",
        "technique": "seamless-loop",
        "prompt": "Medium shot waist-up standing relaxed in neutral pose.",
    },
]


def probe_media_file(file_path: Path) -> Dict[str, Any]:
    """Inspect video or image stream parameters using ffprobe."""
    if not file_path.exists():
        raise FileNotFoundError(f"Media file not found: {file_path}")

    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration,size,bit_rate:stream=codec_name,codec_type,width,height,r_frame_rate,nb_frames",
        "-of",
        "json",
        str(file_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return json.loads(res.stdout)


def verify_avatar_suite(assets_dir: Path) -> Dict[str, Any]:
    """Verify all avatar suite assets exist and conform to video/image specifications."""
    report: Dict[str, Any] = {
        "assets_dir": str(assets_dir),
        "status": "PASS",
        "items": {},
    }

    if not assets_dir.is_dir():
        report["status"] = "FAIL"
        report["error"] = f"Directory {assets_dir} does not exist"
        return report

    # 1. Anchor still verification
    anchor_file = assets_dir / "marco_casual_still_anchor.png"
    if not anchor_file.exists() or anchor_file.stat().st_size == 0:
        report["status"] = "FAIL"
        report["items"]["marco_casual_still_anchor.png"] = {
            "status": "FAIL",
            "error": "File missing or zero bytes",
        }
    else:
        size_kb = anchor_file.stat().st_size / 1024.0
        probe = probe_media_file(anchor_file)
        v_stream = next(
            (s for s in probe.get("streams", []) if s.get("codec_type") == "video"),
            None,
        )
        report["items"]["marco_casual_still_anchor.png"] = {
            "status": "PASS",
            "size_kb": round(size_kb, 1),
            "width": v_stream.get("width") if v_stream else None,
            "height": v_stream.get("height") if v_stream else None,
            "codec": v_stream.get("codec_name") if v_stream else None,
        }

    # 2. Video clips verification
    required_clips = [
        "avatar_point_up_idle.mp4",
        "avatar_point_left.mp4",
        "avatar_point_right.mp4",
        "avatar_neutral_idle.mp4",
    ]

    for clip_name in required_clips:
        clip_path = assets_dir / clip_name
        if not clip_path.exists() or clip_path.stat().st_size == 0:
            report["status"] = "FAIL"
            report["items"][clip_name] = {
                "status": "FAIL",
                "error": "File missing or zero bytes",
            }
            continue

        probe = probe_media_file(clip_path)
        v_stream = next(
            (s for s in probe.get("streams", []) if s.get("codec_type") == "video"),
            None,
        )
        if not v_stream:
            report["status"] = "FAIL"
            report["items"][clip_name] = {
                "status": "FAIL",
                "error": "No video stream found",
            }
            continue

        width = v_stream.get("width")
        height = v_stream.get("height")
        codec = v_stream.get("codec_name")
        r_fps = v_stream.get("r_frame_rate", "0/0")
        fmt = probe.get("format", {})
        duration = float(fmt.get("duration", 0.0))

        # Check compliance: 1080x1920, duration >= 3.0s, h264
        is_valid = (
            width == 1080
            and height == 1920
            and codec in ("h264", "avc1")
            and duration >= 3.0
        )

        item_status = "PASS" if is_valid else "FAIL"
        if item_status == "FAIL":
            report["status"] = "FAIL"

        report["items"][clip_name] = {
            "status": item_status,
            "size_kb": round(clip_path.stat().st_size / 1024.0, 1),
            "width": width,
            "height": height,
            "codec": codec,
            "frame_rate": r_fps,
            "duration_sec": round(duration, 2),
        }

    return report


def sync_from_flow_outputs(flow_root: Path, target_dir: Path) -> None:
    """Sync and standardize files generated by Flow MCP into target assets folder."""
    target_dir.mkdir(parents=True, exist_ok=True)

    # 1. Anchor still
    img_src = flow_root / "FootballAvatar" / "scene-01.jpeg"
    img_dest = target_dir / "marco_casual_still_anchor.png"
    if img_src.exists():
        shutil.copy2(img_src, img_dest)
        print(f"[SYNC] Copied anchor still: {img_src} -> {img_dest}")

    # 2. Video clips
    clip_map = {
        "scene-01.mp4": "avatar_point_up_idle.mp4",
        "scene-02.mp4": "avatar_walk_off_left.mp4",
        "scene-03.mp4": "avatar_walk_off_right.mp4",
    }
    clips_dir = flow_root / "FootballAvatarClips"
    remediated_left = flow_root / "FootballAvatarClipsRemediated" / "scene-01.mp4"
    for src_name, dest_name in clip_map.items():
        src_path = clips_dir / src_name
        if dest_name == "avatar_walk_off_left.mp4" and remediated_left.exists():
            src_path = remediated_left
        dest_path = target_dir / dest_name
        if src_path.exists():
            # Standardize to 30fps high quality via ffmpeg
            cmd = [
                "ffmpeg",
                "-y",
                "-i",
                str(src_path),
                "-filter:v",
                "fps=30",
                "-c:v",
                "libx264",
                "-crf",
                "18",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                str(dest_path),
            ]
            subprocess.run(cmd, capture_output=True, check=True)
            print(f"[SYNC] Encoded & standardized: {src_path} -> {dest_path}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Master Avatar Video Suite Manager (Google Flow MCP)"
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Run ffprobe verification on avatar assets in target directory",
    )
    parser.add_argument(
        "--sync",
        action="store_true",
        help="Sync and normalize clips from Flow MCP output folder",
    )
    parser.add_argument(
        "--target-dir",
        type=Path,
        default=DEFAULT_ASSETS_DIR,
        help=f"Target directory for avatar assets (default: {DEFAULT_ASSETS_DIR})",
    )
    parser.add_argument(
        "--flow-dir",
        type=Path,
        default=DEFAULT_FLOW_ROOT,
        help=f"Flow MCP output root directory (default: {DEFAULT_FLOW_ROOT})",
    )
    parser.add_argument(
        "--json-spec",
        action="store_true",
        help="Output the JSON specifications for the Flow generation scenes",
    )

    args = parser.parse_args()

    if args.json_spec:
        print(json.dumps(SCENE_SPECS, indent=2))
        return

    if args.sync:
        print(f"Syncing Flow outputs from {args.flow_dir} to {args.target_dir}...")
        sync_from_flow_outputs(args.flow_dir, args.target_dir)

    # By default or if --verify is passed, run verification
    report = verify_avatar_suite(args.target_dir)
    print("\n================ AVATAR ASSET SUITE VERIFICATION REPORT ================")
    print(f"Overall Status: {report['status']}")
    print(f"Directory:      {report['assets_dir']}")
    print("-----------------------------------------------------------------------")
    for item_name, details in report.get("items", {}).items():
        status = details.get("status")
        if status == "PASS":
            dims = f"{details.get('width')}x{details.get('height')}"
            codec = details.get("codec")
            fps = details.get("frame_rate", "N/A")
            dur = f"{details.get('duration_sec', 0.0)}s" if "duration_sec" in details else "image"
            size = f"{details.get('size_kb')} KB"
            print(f"  [{status}] {item_name:30} | {dims:9} | {codec:5} | {fps:5} | {dur:7} | {size}")
        else:
            print(f"  [{status}] {item_name:30} | Error: {details.get('error')}")
    print("=======================================================================\n")

    if report["status"] != "PASS":
        sys.exit(1)


if __name__ == "__main__":
    main()

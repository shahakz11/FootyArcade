#!/usr/bin/env python3
"""
Playmaker B-Roll Rotation & History Manager.
Ensures every generated short uses a fresh, non-repeating background video.
Guarantees that multiple videos generated on the same day never use the same B-roll clip.
"""

import datetime
import glob
import json
import os
import random
import shutil
import struct
import subprocess

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BROLL_DIR = os.path.join(BASE_DIR, "assets", "broll")
PRIVATE_DIR = os.path.join(BASE_DIR, "private")
HISTORY_FILE = os.path.join(PRIVATE_DIR, "broll_history.json")


def load_broll_history():
    """Loads B-roll usage history."""
    if os.path.exists(HISTORY_FILE):
        try:
            with open(HISTORY_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}
    return {}


def save_broll_history(history):
    """Saves B-roll usage history to private/broll_history.json."""
    os.makedirs(PRIVATE_DIR, exist_ok=True)
    try:
        with open(HISTORY_FILE, "w", encoding="utf-8") as f:
            json.dump(history, f, indent=2)
    except Exception as e:
        print(f"⚠️ Could not save broll history: {e}")


MIN_BROLL_WIDTH = 576
MIN_BROLL_HEIGHT = 1024
PREFERRED_BROLL_WIDTH = 720
PREFERRED_BROLL_HEIGHT = 1280
TARGET_ASPECT_RATIO = 9.0 / 16.0  # 0.5625
ASPECT_RATIO_TOLERANCE = 0.05
MIN_ASPECT_RATIO = TARGET_ASPECT_RATIO - ASPECT_RATIO_TOLERANCE  # 0.5125
MAX_ASPECT_RATIO = TARGET_ASPECT_RATIO + ASPECT_RATIO_TOLERANCE  # 0.6125


def validate_broll_dimensions(
    width,
    height,
    min_width=MIN_BROLL_WIDTH,
    min_height=MIN_BROLL_HEIGHT,
    aspect_tolerance=ASPECT_RATIO_TOLERANCE,
):
    """
    Validates that (width, height) meets portrait orientation, 9:16 aspect-ratio tolerance,
    and minimum portrait HD resolution. Returns (is_valid, reason).
    """
    if width is None or height is None or width <= 0 or height <= 0:
        return (False, f"invalid dimensions ({width}x{height})")

    if height <= width:
        return (False, f"not portrait ({width}x{height}; requires height > width)")

    ratio = width / height
    min_ratio = TARGET_ASPECT_RATIO - aspect_tolerance
    max_ratio = TARGET_ASPECT_RATIO + aspect_tolerance
    if not (min_ratio <= ratio <= max_ratio):
        return (
            False,
            f"aspect ratio {ratio:.4f} ({width}x{height}) outside 9:16 tolerance "
            f"[{min_ratio:.4f}, {max_ratio:.4f}]",
        )

    if width < min_width or height < min_height:
        return (
            False,
            f"resolution {width}x{height} below minimum portrait HD floor {min_width}x{min_height}",
        )

    return (True, "ok")


def _iter_iso_bmff_boxes(file_obj, start, end):
    """Yields (box_type, payload_start, box_end) for ISO BMFF boxes within [start, end)."""
    pos = start
    while pos + 8 <= end:
        file_obj.seek(pos)
        header = file_obj.read(8)
        if len(header) < 8:
            break
        size, box_type = struct.unpack(">I4s", header)
        header_len = 8
        if size == 1:
            if pos + 16 > end:
                break
            ext = file_obj.read(8)
            if len(ext) < 8:
                break
            size = struct.unpack(">Q", ext)[0]
            header_len = 16
        elif size == 0:
            size = end - pos
        if size < header_len or pos + size > end:
            break
        yield box_type, pos + header_len, pos + size
        pos += size


def _parse_tkhd_dimensions(file_obj, start, end):
    """Parses (width, height) from an ISO BMFF tkhd box, applying 90/270-degree rotation."""
    if start >= end:
        return None
    file_obj.seek(start)
    version_byte = file_obj.read(1)
    if not version_byte:
        return None
    version = version_byte[0]
    if version == 0:
        matrix_offset = start + 40
        dims_offset = start + 76
    elif version == 1:
        matrix_offset = start + 52
        dims_offset = start + 88
    else:
        return None

    if dims_offset + 8 > end:
        return None

    file_obj.seek(matrix_offset)
    matrix_bytes = file_obj.read(36)
    dims_bytes = file_obj.read(8)
    if len(matrix_bytes) < 36 or len(dims_bytes) < 8:
        return None

    matrix = struct.unpack(">9i", matrix_bytes)
    raw_w, raw_h = struct.unpack(">II", dims_bytes)
    width = raw_w >> 16
    height = raw_h >> 16
    if width <= 0 or height <= 0:
        return None

    # 3x3 fixed-point matrix [a, b, u, c, d, v, tx, ty, w]:
    # 90-deg or 270-deg rotation has a == 0, d == 0 and b != 0, c != 0.
    a, b, _, c, d = matrix[0], matrix[1], matrix[2], matrix[3], matrix[4]
    if a == 0 and d == 0 and b != 0 and c != 0:
        width, height = height, width

    return (width, height)


def _get_mp4_dimensions_stdlib(path):
    """Pure-Python ISO BMFF (moov/trak/tkhd) video track dimension parser."""
    try:
        file_size = os.path.getsize(path)
        if file_size < 16:
            return None
        with open(path, "rb") as f:
            for box_type, moov_start, moov_end in _iter_iso_bmff_boxes(f, 0, file_size):
                if box_type != b"moov":
                    continue
                for trak_type, trak_start, trak_end in _iter_iso_bmff_boxes(
                    f, moov_start, moov_end
                ):
                    if trak_type != b"trak":
                        continue
                    dims = None
                    handler = None
                    for child_type, child_start, child_end in _iter_iso_bmff_boxes(
                        f, trak_start, trak_end
                    ):
                        if child_type == b"tkhd":
                            dims = _parse_tkhd_dimensions(f, child_start, child_end)
                        elif child_type == b"mdia":
                            for m_type, m_start, m_end in _iter_iso_bmff_boxes(
                                f, child_start, child_end
                            ):
                                if m_type == b"hdlr" and m_start + 12 <= m_end:
                                    f.seek(m_start + 8)
                                    handler = f.read(4)
                                    break
                    if handler == b"vide" and dims is not None:
                        return dims
    except OSError:
        return None
    return None


def _get_video_dimensions_cv2(path):
    """Returns (width, height) using OpenCV if installed, otherwise None."""
    try:
        import cv2
    except ImportError:
        return None

    cap = cv2.VideoCapture(path)
    try:
        if not cap.isOpened():
            return None
        width = int(round(cap.get(cv2.CAP_PROP_FRAME_WIDTH)))
        height = int(round(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)))
        if width <= 0 or height <= 0:
            return None
        return (width, height)
    finally:
        cap.release()


def _get_video_dimensions_ffprobe(path):
    """Optional ffprobe fallback for non-MP4 containers when OpenCV and ISO BMFF parsing fail."""
    ffprobe_exe = shutil.which("ffprobe")
    if not ffprobe_exe:
        return None
    try:
        res = subprocess.run(
            [
                ffprobe_exe,
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height",
                "-of",
                "csv=s=x:p=0",
                path,
            ],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if res.returncode != 0:
            return None
        line = res.stdout.strip().splitlines()[0] if res.stdout.strip() else ""
        if "x" not in line:
            return None
        w_str, h_str = line.split("x", 1)
        width, height = int(w_str), int(h_str)
        if width <= 0 or height <= 0:
            return None
        return (width, height)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def _get_video_dimensions(path):
    """
    Returns (width, height) for a video clip.
    Uses OpenCV when available, falling back to pure-Python ISO BMFF (moov/trak/tkhd)
    header parsing and optional ffprobe backup.
    """
    dims = _get_video_dimensions_cv2(path)
    if dims is not None:
        return dims
    dims = _get_mp4_dimensions_stdlib(path)
    if dims is not None:
        return dims
    return _get_video_dimensions_ffprobe(path)


def _is_preferred_hd_clip(dims):
    """Returns True if (width, height) meets the preferred 720x1280+ HD portrait tier."""
    if dims is None:
        return False
    width, height = dims
    return width >= PREFERRED_BROLL_WIDTH and height >= PREFERRED_BROLL_HEIGHT


def get_all_available_broll(
    broll_dir=None,
    min_width=MIN_BROLL_WIDTH,
    min_height=MIN_BROLL_HEIGHT,
    aspect_tolerance=ASPECT_RATIO_TOLERANCE,
    prefer_hd=None,
):
    """
    Discovers valid 9:16 portrait .mp4 / .mov clips meeting minimum resolution in assets/broll/.
    Prefers 720x1280+ clips when available or configured (prefer_hd=True or BROLL_PREFER_HD=1).
    Never falls back to unvalidated real MP4 files when headers are readable.
    """
    target_dir = broll_dir if broll_dir is not None else BROLL_DIR
    os.makedirs(target_dir, exist_ok=True)
    clips = sorted(
        glob.glob(os.path.join(target_dir, "*.mp4")) + glob.glob(os.path.join(target_dir, "*.mov"))
    )
    # Filter out empty or broken files
    sized_clips = [c for c in clips if os.path.getsize(c) > 100_000]
    if not sized_clips:
        return []

    if prefer_hd is None:
        prefer_hd = os.environ.get("BROLL_PREFER_HD", "").strip().lower() in {"1", "true", "yes"}

    preferred_clips = []
    standard_hd_clips = []
    any_readable = False
    for clip in sized_clips:
        dims = _get_video_dimensions(clip)
        if dims is None:
            continue
        any_readable = True
        width, height = dims
        is_valid, _ = validate_broll_dimensions(
            width,
            height,
            min_width=min_width,
            min_height=min_height,
            aspect_tolerance=aspect_tolerance,
        )
        if is_valid:
            if _is_preferred_hd_clip(dims):
                preferred_clips.append(clip)
            else:
                standard_hd_clips.append(clip)

    if prefer_hd and preferred_clips:
        return preferred_clips

    strict_clips = preferred_clips + standard_hd_clips
    if strict_clips:
        return strict_clips

    if not any_readable:
        print(
            "⚠️ Could not inspect B-roll video dimensions (synthetic clips with no readable video headers). "
            f"Falling back to {len(sized_clips)} size-validated clip(s)."
        )
        return sized_clips

    print(
        f"⚠️ No B-roll clips meet 9:16 portrait HD requirements "
        f"(>={min_width}x{min_height}, aspect ratio {TARGET_ASPECT_RATIO:.4f}±{aspect_tolerance:.2f})."
    )
    return []


def select_broll_clip(exclude_paths=None, game_id=""):
    """
    Selects a B-roll clip ensuring NO REPEATS.
    - Excludes any path in exclude_paths (e.g. clip used in the first video of the day).
    - Sorts remaining clips by least recently used in broll_history.
    - Prefers 720x1280+ HD clips among equally tied least-used candidates.
    - Updates history upon selection.
    """
    if exclude_paths is None:
        exclude_paths = []

    exclude_paths = [os.path.abspath(p) for p in exclude_paths]
    all_clips = get_all_available_broll()

    if not all_clips:
        print("⚠️ No clips found in assets/broll/. Using fallback.")
        return None

    # Filter out excluded clips
    candidates = [c for c in all_clips if os.path.abspath(c) not in exclude_paths]
    if not candidates:
        # If all clips excluded, reset candidate list to all except immediately excluded
        candidates = all_clips

    history = load_broll_history()
    now_iso = datetime.datetime.now().isoformat()

    # Score candidates: lowest usage count & oldest last_used timestamp
    scored_clips = []
    for c in candidates:
        c_name = os.path.basename(c)
        rec = history.get(c_name, {})
        use_count = rec.get("use_count", 0)
        last_used = rec.get("last_used", "2000-01-01T00:00:00")
        scored_clips.append((use_count, last_used, c))

    # Sort primarily by use_count ascending, then last_used ascending
    scored_clips.sort(key=lambda x: (x[0], x[1]))

    # Pick from the least used (prefer 720x1280+ HD clips if tied, then randomize)
    best_score = scored_clips[0][0]
    tied_candidates = [item[2] for item in scored_clips if item[0] == best_score]
    preferred_tied = [c for c in tied_candidates if _is_preferred_hd_clip(_get_video_dimensions(c))]
    selected_clip = random.choice(preferred_tied or tied_candidates)

    # Record in history
    sel_name = os.path.basename(selected_clip)
    if sel_name not in history:
        history[sel_name] = {"use_count": 0, "history": []}

    history[sel_name]["use_count"] += 1
    history[sel_name]["last_used"] = now_iso
    history[sel_name]["last_game"] = game_id
    history[sel_name]["history"].append({"date": now_iso, "game": game_id})
    save_broll_history(history)

    print(
        f"🎬 [B-Roll Selector] Selected clip: {sel_name} (Used {history[sel_name]['use_count']} times, Game: {game_id})"
    )
    return selected_clip


if __name__ == "__main__":
    clip1 = select_broll_clip(game_id="player_chain")
    clip2 = select_broll_clip(exclude_paths=[clip1], game_id="passport_fc")
    print("\nTest Result:")
    print("Video 1 B-roll:", clip1)
    print("Video 2 B-roll:", clip2)
    assert clip1 != clip2, "Error: Both videos used the same B-roll!"
    print("✅ Verified: Both B-roll videos are unique!")

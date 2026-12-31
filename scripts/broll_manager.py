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
import re
import shutil
import struct
import subprocess
import tempfile

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BROLL_DIR = os.path.join(BASE_DIR, "assets", "broll")
PRIVATE_DIR = os.path.join(BASE_DIR, "private")
HISTORY_FILE = os.path.join(PRIVATE_DIR, "broll_history.json")
CYCLE_META_KEY = "_cycle"


def load_broll_history():
    """Loads B-roll usage history, returning {} on missing, invalid, or non-dict JSON."""
    if os.path.exists(HISTORY_FILE):
        try:
            with open(HISTORY_FILE, encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}
    return {}


def save_broll_history(history):
    """Atomically saves B-roll usage history to private/broll_history.json."""
    os.makedirs(PRIVATE_DIR, exist_ok=True)
    tmp_path = None
    try:
        target_dir = os.path.dirname(os.path.abspath(HISTORY_FILE)) or PRIVATE_DIR
        os.makedirs(target_dir, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(prefix=".broll_history_", suffix=".tmp", dir=target_dir)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(history, f, indent=2)
        os.replace(tmp_path, HISTORY_FILE)
        tmp_path = None
    except Exception as e:
        print(f"⚠️ Could not save broll history: {e}")
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


MIN_BROLL_WIDTH = 576
MIN_BROLL_HEIGHT = 1024
PREFERRED_BROLL_WIDTH = 720
PREFERRED_BROLL_HEIGHT = 1280
TARGET_ASPECT_RATIO = 9.0 / 16.0  # 0.5625
ASPECT_RATIO_TOLERANCE = 0.05
MIN_ASPECT_RATIO = TARGET_ASPECT_RATIO - ASPECT_RATIO_TOLERANCE  # 0.5125
MAX_ASPECT_RATIO = TARGET_ASPECT_RATIO + ASPECT_RATIO_TOLERANCE  # 0.6125

BROLL_CATEGORY_FOOTBALLER = "footballer"
BROLL_CATEGORY_GENERIC_PITCH = "generic_pitch"
BROLL_CATEGORY_NON_ACTION = "non_action"
MIN_HEALTHY_HD_BROLL_POOL = 20
DEFAULT_PROCEDURAL_SOURCE_QUOTA = 0.25

# Denylist for off-brand sports/venues (beach soccer, sand, table foosball).
# Uses non-letter boundaries so player names like "Sandro" or "Alessandro" are never matched.
OFF_BRAND_BROLL_PATTERNS = (
    ("beach_soccer", re.compile(r"(?<![a-z])beach[\s_-]*soccer(?![a-z])", re.IGNORECASE)),
    ("beach", re.compile(r"(?<![a-z])beach(?![a-z])", re.IGNORECASE)),
    ("sand", re.compile(r"(?<![a-z])(?:sand|sandy)(?![a-z])", re.IGNORECASE)),
    (
        "foosball",
        re.compile(
            r"(?<![a-z])(?:foosball|table[\s_-]*football|table[\s_-]*soccer)(?![a-z])",
            re.IGNORECASE,
        ),
    ),
)

# Denylist for non-action subjects (trophies, statues, portraits, logos, slideshows, etc.),
# mirroring STOCK_NON_ACTION_PATTERNS in scripts/fetch_footballer_broll.py.
# Uses non-letter boundaries so underscore-delimited filenames match without catching unrelated words.
NON_ACTION_BROLL_PATTERNS = (
    (
        "non_action_subject",
        re.compile(
            r"(?<![a-z])(?:trophy|statue|portrait|headshot|press[\s_-]+conference|interview|"
            r"podcast|studio|logo|crest|emblem|flag|poster|wallpaper|slideshow|cartoon|"
            r"animation|illustration|drawing|infographic)(?![a-z])",
            re.IGNORECASE,
        ),
    ),
)

GENERIC_PITCH_BROLL_TOKENS = frozenset(
    {
        "aerial",
        "ball",
        "bench",
        "cheering",
        "crowd",
        "drill",
        "drills",
        "fan",
        "fans",
        "field",
        "freestyle",
        "generic",
        "goal",
        "goalkeeper",
        "grass",
        "juggling",
        "match",
        "net",
        "passing",
        "pexels",
        "pitch",
        "pixabay",
        "practice",
        "scored",
        "skills",
        "stadium",
        "stock",
        "training",
        "tunnel",
        "turf",
        "view",
        "warmup",
    }
)


def is_off_brand_broll_text(text):
    """
    Returns (is_off_brand, reason) if text/filename/metadata matches the off-brand denylist
    (beach soccer, sand, foosball).
    """
    if not text:
        return (False, "ok")
    text_str = str(text)
    for label, pattern in OFF_BRAND_BROLL_PATTERNS:
        if pattern.search(text_str):
            return (True, f"off-brand denylist match ({label})")
    return (False, "ok")


def is_off_brand_broll_clip(path_or_name, metadata=None):
    """
    Checks a B-roll clip filename and optional metadata (str, dict, or sequence)
    against the off-brand denylist. Returns (is_off_brand, reason).
    """
    parts = []
    if path_or_name:
        stem = os.path.splitext(os.path.basename(os.fspath(path_or_name)))[0]
        parts.append(stem)

    if isinstance(metadata, dict):
        for key in ("title", "description", "tags", "url", "pageURL", "webpage_url", "query"):
            val = metadata.get(key)
            if isinstance(val, (list, tuple)):
                parts.append(" ".join(str(item) for item in val))
            elif val:
                parts.append(str(val))
    elif isinstance(metadata, (list, tuple)):
        parts.extend(str(item) for item in metadata if item)
    elif metadata:
        parts.append(str(metadata))

    return is_off_brand_broll_text(" ".join(parts))


def is_non_action_broll_text(text):
    """
    Returns (is_non_action, reason) if text/filename/metadata matches the non-action
    subject denylist (trophy, statue, portrait, headshot, logo, poster, slideshow, etc.).
    """
    if not text:
        return (False, "ok")
    text_str = str(text)
    for label, pattern in NON_ACTION_BROLL_PATTERNS:
        match = pattern.search(text_str)
        if match:
            return (True, f"non-action subject match ({label}: {match.group(0).lower()})")
    return (False, "ok")


def is_non_action_broll_clip(path_or_name, metadata=None):
    """
    Checks a B-roll clip filename and optional metadata (str, dict, or sequence)
    against the non-action subject denylist. Returns (is_non_action, reason).
    """
    parts = []
    if path_or_name:
        stem = os.path.splitext(os.path.basename(os.fspath(path_or_name)))[0]
        parts.append(stem)

    if isinstance(metadata, dict):
        for key in ("title", "description", "tags", "url", "pageURL", "webpage_url", "query"):
            val = metadata.get(key)
            if isinstance(val, (list, tuple)):
                parts.append(" ".join(str(item) for item in val))
            elif val:
                parts.append(str(val))
    elif isinstance(metadata, (list, tuple)):
        parts.extend(str(item) for item in metadata if item)
    elif metadata:
        parts.append(str(metadata))

    return is_non_action_broll_text(" ".join(parts))


def classify_broll_clip(path_or_name):
    """
    Classifies an on-brand B-roll clip as 'footballer', 'generic_pitch', or 'non_action'
    based on filename conventions. Non-action clips are never classified as 'footballer'.
    """
    if is_non_action_broll_clip(path_or_name)[0]:
        return BROLL_CATEGORY_NON_ACTION
    stem = os.path.splitext(os.path.basename(os.fspath(path_or_name)))[0].lower()
    if stem.startswith("clip_"):
        stem = stem[5:]
    if stem.startswith(("pexels_", "pixabay_", "procedural_")):
        return BROLL_CATEGORY_GENERIC_PITCH
    tokens = [tok for tok in re.split(r"[^a-z0-9]+", stem) if tok]
    if any(tok in GENERIC_PITCH_BROLL_TOKENS for tok in tokens):
        return BROLL_CATEGORY_GENERIC_PITCH
    return BROLL_CATEGORY_FOOTBALLER


def classify_broll_source(path_or_name):
    """Classifies a B-roll clip's ingestion source from its filename."""
    stem = os.path.splitext(os.path.basename(os.fspath(path_or_name)))[0].lower()
    if stem.startswith("clip_"):
        stem = stem[5:]
    if stem.startswith("pexels_"):
        return "pexels"
    if stem.startswith("pixabay_"):
        return "pixabay"
    if stem.startswith("wikimedia_"):
        return "wikimedia"
    if stem.startswith("procedural_"):
        return "procedural"
    if classify_broll_clip(path_or_name) == BROLL_CATEGORY_FOOTBALLER:
        return "footballer"
    return "generic_stock"


def is_procedural_broll(path_or_name):
    """Returns True if the B-roll clip is a synthetic procedural fallback clip."""
    return classify_broll_source(path_or_name) == "procedural"


def get_broll_pool_health(broll_dir=None, min_hd_clips=MIN_HEALTHY_HD_BROLL_POOL):
    """
    Audits the active B-roll pool, returning counts by resolution tier and source
    with an explicit real-vs-procedural breakdown.
    Computes `healthy` strictly from real preferred HD (>=720x1280) clips and logs
    a clear warning whenever real preferred HD clips drop below `min_hd_clips`.
    """
    clips = get_all_available_broll(broll_dir=broll_dir)
    preferred_hd_count = 0
    real_total_count = 0
    procedural_total_count = 0
    real_preferred_hd_count = 0
    procedural_preferred_hd_count = 0
    by_source = {}
    for clip in clips:
        src = classify_broll_source(clip)
        is_proc = src == "procedural"
        if is_proc:
            procedural_total_count += 1
        else:
            real_total_count += 1

        dims = _get_video_dimensions(clip)
        if _is_preferred_hd_clip(dims):
            preferred_hd_count += 1
            if is_proc:
                procedural_preferred_hd_count += 1
            else:
                real_preferred_hd_count += 1

        by_source[src] = by_source.get(src, 0) + 1

    healthy = real_preferred_hd_count >= min_hd_clips
    if not healthy:
        print(
            f"⚠️ [B-Roll Pool Health] Only {real_preferred_hd_count} real preferred HD "
            f"(>={PREFERRED_BROLL_WIDTH}x{PREFERRED_BROLL_HEIGHT}) clips available "
            f"(procedural HD: {procedural_preferred_hd_count}, total HD: {preferred_hd_count}, "
            f"recommended real >= {min_hd_clips}). Sources: {by_source}"
        )
    return {
        "total_valid": len(clips),
        "preferred_hd_count": preferred_hd_count,
        "real_total_count": real_total_count,
        "procedural_total_count": procedural_total_count,
        "real_preferred_hd_count": real_preferred_hd_count,
        "procedural_preferred_hd_count": procedural_preferred_hd_count,
        "min_hd_clips": min_hd_clips,
        "healthy": healthy,
        "by_source": by_source,
    }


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
    # Filter out empty/broken files, off-brand clips (beach soccer, sand, foosball),
    # and non-action subject clips (trophy, statue, portrait, logo, slideshow, etc.)
    sized_clips = [
        c
        for c in clips
        if os.path.getsize(c) > 100_000
        and not is_off_brand_broll_clip(c)[0]
        and not is_non_action_broll_clip(c)[0]
    ]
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


def _sanitize_use_count(value):
    """Coerces a stored usage count to a non-negative integer."""
    if isinstance(value, bool):
        return 0
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return 0
    return max(0, parsed)


def _get_clip_record(history, clip_name):
    """Returns sanitized (use_count, last_used, history_entries) for a clip."""
    rec = history.get(clip_name)
    if not isinstance(rec, dict):
        return (0, "2000-01-01T00:00:00+00:00", [])
    use_count = _sanitize_use_count(rec.get("use_count", 0))
    last_used = rec.get("last_used")
    if not isinstance(last_used, str) or not last_used.strip():
        last_used = "2000-01-01T00:00:00+00:00"
    entries = rec.get("history")
    if not isinstance(entries, list):
        entries = []
    return (use_count, last_used, entries)


def _infer_last_selected(history, available_names):
    """Infers the most recently used available clip from per-clip history records."""
    latest_name = ""
    latest_ts = ""
    for name in available_names:
        use_count, last_used, _ = _get_clip_record(history, name)
        if use_count > 0 and last_used > latest_ts:
            latest_ts = last_used
            latest_name = name
    return (latest_name, latest_ts)


def _resolve_cycle_state(history, available_names):
    """
    Resolves (cycle_number, used_in_cycle, last_selected, last_selected_at) for the
    currently available clips. Migrates legacy broll_history.json files that lack `_cycle`
    metadata and automatically ignores clips removed from assets/broll/.
    """
    available_set = set(available_names)
    meta = history.get(CYCLE_META_KEY)

    if isinstance(meta, dict):
        cycle_number = max(1, _sanitize_use_count(meta.get("cycle_number", 1)) or 1)
        raw_used = meta.get("used")
        if isinstance(raw_used, list):
            used = [
                name
                for name in dict.fromkeys(raw_used)
                if isinstance(name, str) and name in available_set
            ]
        else:
            used = []
        last_selected = meta.get("last_selected")
        last_selected = last_selected if isinstance(last_selected, str) else ""
        last_selected_at = meta.get("last_selected_at")
        last_selected_at = last_selected_at if isinstance(last_selected_at, str) else ""
        if not last_selected:
            last_selected, inferred_at = _infer_last_selected(history, available_names)
            if not last_selected_at:
                last_selected_at = inferred_at
        return (cycle_number, used, last_selected, last_selected_at)

    # Legacy migration: reconstruct current cycle progress from per-clip use_count values
    counts = {name: _get_clip_record(history, name)[0] for name in available_names}
    min_count = min(counts.values()) if counts else 0
    max_count = max(counts.values()) if counts else 0

    if min_count == max_count:
        cycle_number = min_count + 1
        used = []
    else:
        cycle_number = max(1, max_count)
        used = [name for name in available_names if counts[name] > min_count]

    last_selected, last_selected_at = _infer_last_selected(history, available_names)
    return (cycle_number, used, last_selected, last_selected_at)


def _resolve_procedural_cycle_state(history, proc_names):
    """
    Resolves (proc_cycle_number, proc_used) independently from the real clip cycle.
    Migrates legacy `_cycle.used` entries that mixed real and procedural clips.
    """
    proc_set = set(proc_names)
    if not proc_set:
        return (1, [])

    meta = history.get(CYCLE_META_KEY)
    if isinstance(meta, dict):
        proc_cycle_number = max(1, _sanitize_use_count(meta.get("procedural_cycle_number", 1)) or 1)
        raw_proc_used = meta.get("procedural_used")
        if isinstance(raw_proc_used, list):
            proc_used = [
                name
                for name in dict.fromkeys(raw_proc_used)
                if isinstance(name, str) and name in proc_set
            ]
        else:
            raw_used = meta.get("used")
            if isinstance(raw_used, list):
                proc_used = [
                    name
                    for name in dict.fromkeys(raw_used)
                    if isinstance(name, str) and name in proc_set
                ]
            else:
                proc_used = []
        return (proc_cycle_number, proc_used)

    counts = {name: _get_clip_record(history, name)[0] for name in proc_names}
    min_count = min(counts.values()) if counts else 0
    max_count = max(counts.values()) if counts else 0
    if min_count == max_count:
        return (min_count + 1, [])
    return (max(1, max_count), [name for name in proc_names if counts[name] > min_count])


def _get_pick_counts_on_date(history, available_names, date_prefix):
    """Returns (total_picks, procedural_picks) recorded on `date_prefix` (YYYY-MM-DD)."""
    total_picks = 0
    proc_picks = 0
    for name in available_names:
        use_count, last_used, entries = _get_clip_record(history, name)
        if use_count <= 0:
            continue
        day_hits = 0
        for entry in entries:
            if isinstance(entry, dict) and str(entry.get("date", "")).startswith(date_prefix):
                day_hits += 1
        if day_hits == 0 and isinstance(last_used, str) and last_used.startswith(date_prefix):
            day_hits = 1
        if day_hits > 0:
            total_picks += day_hits
            if is_procedural_broll(name):
                proc_picks += day_hits
    return (total_picks, proc_picks)


def _get_clips_used_on_date(history, available_names, date_prefix):
    """Returns set of clip basenames already used on `date_prefix` (YYYY-MM-DD)."""
    used_today = set()
    for name in available_names:
        use_count, last_used, entries = _get_clip_record(history, name)
        if use_count <= 0:
            continue
        if isinstance(last_used, str) and last_used.startswith(date_prefix):
            used_today.add(name)
            continue
        for entry in entries:
            if isinstance(entry, dict) and str(entry.get("date", "")).startswith(date_prefix):
                used_today.add(name)
                break
    return used_today


def _ensure_procedural_fallback_clip(broll_dir=None):
    """Generates a deterministic procedural 9:16 HD pitch clip when the B-roll pool is empty."""
    target_dir = broll_dir if broll_dir is not None else BROLL_DIR
    os.makedirs(target_dir, exist_ok=True)
    fallback_path = os.path.join(target_dir, "clip_procedural_stadium_floodlights.mp4")
    if os.path.exists(fallback_path) and os.path.getsize(fallback_path) > 100_000:
        return fallback_path
    try:
        from scripts.procedural_broll import generate_procedural_broll_clip

        ok, _meta, _reason = generate_procedural_broll_clip(
            fallback_path, preset_slug="stadium_floodlights"
        )
        if ok:
            return fallback_path
    except Exception as exc:
        print(f"⚠️ Procedural B-roll fallback generation failed: {exc}")
    return None


def select_broll_clip(
    exclude_paths=None,
    game_id="",
    record_usage=True,
    allow_procedural_fallback=False,
    max_procedural_quota=DEFAULT_PROCEDURAL_SOURCE_QUOTA,
):
    """
    Selects a B-roll clip using a full-cycle bag rotation so every available clip is used
    once before any clip repeats within a cycle:
    - Excludes any path/filename in exclude_paths (e.g. clip already used in the same session).
    - Tracks cycle membership in broll_history.json (`_cycle`), resetting only after every
      available clip has been used once in the cycle.
    - Prevents same-day repeats across all 10 daily slots whenever unused-today clips exist.
    - Avoids back-to-back repeats across cycle boundaries when multiple clips are available.
    - Balances per-source quotas (avoiding back-to-back same-source picks and capping procedural
      share when real footage is available in the same tier).
    - Logs a pool health warning if preferred HD clips drop below 20.
    - Updates history atomically upon selection unless record_usage=False (e.g. preview/dry-run).
    """
    excluded_abs = set()
    excluded_names = set()
    for p in exclude_paths or []:
        if not p:
            continue
        p_str = os.fspath(p)
        excluded_abs.add(os.path.abspath(p_str))
        excluded_names.add(os.path.basename(p_str))

    all_clips = get_all_available_broll()

    if not all_clips:
        if allow_procedural_fallback:
            fallback = _ensure_procedural_fallback_clip()
            if fallback:
                all_clips = [fallback]
        if not all_clips:
            print("⚠️ No clips found in assets/broll/. Using fallback.")
            return None

    # Emit pool health warning when active real preferred HD clips drop below threshold
    real_hd_total = sum(
        1
        for c in all_clips
        if not is_procedural_broll(c) and _is_preferred_hd_clip(_get_video_dimensions(c))
    )
    proc_hd_total = sum(
        1
        for c in all_clips
        if is_procedural_broll(c) and _is_preferred_hd_clip(_get_video_dimensions(c))
    )
    if real_hd_total < MIN_HEALTHY_HD_BROLL_POOL:
        print(
            f"⚠️ [B-Roll Pool Health] Active real preferred HD clips ({real_hd_total}) below "
            f"recommended threshold ({MIN_HEALTHY_HD_BROLL_POOL}; procedural HD: {proc_hd_total})."
        )

    # Filter out excluded clips
    candidates = [
        c
        for c in all_clips
        if os.path.abspath(c) not in excluded_abs and os.path.basename(c) not in excluded_names
    ]
    if not candidates:
        candidates = list(all_clips)

    history = load_broll_history()
    now_iso = datetime.datetime.now(datetime.UTC).isoformat()
    today_utc = now_iso[:10]
    available_names = [os.path.basename(c) for c in all_clips]
    real_all_names = [name for name in available_names if not is_procedural_broll(name)]
    proc_all_names = [name for name in available_names if is_procedural_broll(name)]

    # Track real clip cycle progress independently from procedural fallback clips
    primary_cycle_names = real_all_names if real_all_names else available_names
    cycle_number, cycle_used, last_selected, last_selected_at = _resolve_cycle_state(
        history, primary_cycle_names
    )
    if not last_selected:
        last_selected, last_selected_at = _infer_last_selected(history, available_names)

    used_set = set(cycle_used)
    if primary_cycle_names and all(name in used_set for name in primary_cycle_names):
        cycle_number += 1
        cycle_used = []
        used_set = set()

    proc_cycle_number, proc_cycle_used = _resolve_procedural_cycle_state(history, proc_all_names)
    proc_used_set = set(proc_cycle_used)
    if proc_all_names and all(name in proc_used_set for name in proc_all_names):
        proc_cycle_number += 1
        proc_cycle_used = []
        proc_used_set = set()

    # Partition candidates into real and procedural pools and enforce procedural quota
    # + anti-streak guardrails BEFORE cycle-unused filtering.
    real_candidates = [c for c in candidates if not is_procedural_broll(c)]
    proc_candidates = [c for c in candidates if is_procedural_broll(c)]
    used_today = _get_clips_used_on_date(history, available_names, today_utc)
    total_picks_today, proc_picks_today = _get_pick_counts_on_date(
        history, available_names, today_utc
    )

    procedural_allowed = False
    if proc_candidates:
        if not real_candidates:
            procedural_allowed = True
        else:
            last_was_procedural = bool(last_selected and is_procedural_broll(last_selected))
            projected_proc_share = (proc_picks_today + 1) / (total_picks_today + 1)
            if not last_was_procedural and projected_proc_share <= max_procedural_quota:
                procedural_allowed = True

    def _apply_cycle_and_day_filters(pool_candidates, cycle_used_names):
        if not pool_candidates:
            return []
        unused = [c for c in pool_candidates if os.path.basename(c) not in cycle_used_names]
        filtered = unused if unused else list(pool_candidates)
        if used_today:
            not_used_today = [c for c in filtered if os.path.basename(c) not in used_today]
            if not_used_today:
                filtered = not_used_today
        return filtered

    real_pool = _apply_cycle_and_day_filters(real_candidates, used_set)
    proc_pool = (
        _apply_cycle_and_day_filters(proc_candidates, proc_used_set) if procedural_allowed else []
    )

    if real_pool and proc_pool:
        pool = real_pool + proc_pool
    elif real_pool:
        pool = real_pool
    elif proc_pool:
        pool = proc_pool
    else:
        pool = list(candidates)

    # Avoid immediate back-to-back repeat across cycle boundaries when alternatives exist
    if last_selected and len(pool) > 1:
        non_repeat_pool = [c for c in pool if os.path.basename(c) != last_selected]
        if non_repeat_pool:
            pool = non_repeat_pool

    # Prioritize unused preferred HD (>=720x1280) footballer clips ahead of generic pitch stock,
    # and preferred HD ahead of legacy clips, while preserving full-cycle non-repeat rotation.
    hd_footballer_pool = []
    hd_generic_pool = []
    for c in pool:
        if _is_preferred_hd_clip(_get_video_dimensions(c)):
            if classify_broll_clip(c) == BROLL_CATEGORY_FOOTBALLER:
                hd_footballer_pool.append(c)
            else:
                hd_generic_pool.append(c)

    if hd_footballer_pool:
        candidate_pool = hd_footballer_pool
    elif hd_generic_pool:
        candidate_pool = hd_generic_pool
    else:
        candidate_pool = pool

    # Prefer a different source than the immediately preceding clip when available
    if last_selected and len(candidate_pool) > 1:
        last_source = classify_broll_source(last_selected)
        diff_source = [c for c in candidate_pool if classify_broll_source(c) != last_source]
        if diff_source:
            candidate_pool = diff_source

    # Score eligible clips: lowest usage count & oldest last_used timestamp
    scored_clips = []
    for c in candidate_pool:
        c_name = os.path.basename(c)
        use_count, last_used, _ = _get_clip_record(history, c_name)
        scored_clips.append((use_count, last_used, c))

    scored_clips.sort(key=lambda x: (x[0], x[1]))

    # Pick from the least used in the prioritized tier, then randomize ties
    best_score = scored_clips[0][0]
    tied_candidates = [item[2] for item in scored_clips if item[0] == best_score]
    selected_clip = random.choice(tied_candidates)

    sel_name = os.path.basename(selected_clip)
    if record_usage:
        prev_count, _, prev_entries = _get_clip_record(history, sel_name)
        updated_entries = list(prev_entries)
        updated_entries.append({"date": now_iso, "game": game_id})
        history[sel_name] = {
            "use_count": prev_count + 1,
            "last_used": now_iso,
            "last_game": game_id,
            "history": updated_entries,
        }

        if is_procedural_broll(sel_name) and real_all_names:
            if sel_name not in proc_used_set:
                proc_cycle_used.append(sel_name)
        elif sel_name not in used_set:
            cycle_used.append(sel_name)
        if is_procedural_broll(sel_name) and not real_all_names and sel_name not in proc_used_set:
            proc_cycle_used.append(sel_name)

        cycle_meta = {
            "cycle_number": cycle_number,
            "used": cycle_used,
            "last_selected": sel_name,
            "last_selected_at": now_iso,
        }
        if proc_all_names or proc_cycle_used:
            cycle_meta["procedural_cycle_number"] = proc_cycle_number
            cycle_meta["procedural_used"] = proc_cycle_used
        history[CYCLE_META_KEY] = cycle_meta
        save_broll_history(history)
        use_count_display = history[sel_name]["use_count"]
    else:
        use_count_display = _get_clip_record(history, sel_name)[0]

    print(
        f"🎬 [B-Roll Selector] Selected clip: {sel_name} "
        f"(Cycle #{cycle_number}, Used {use_count_display} times, Game: {game_id})"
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

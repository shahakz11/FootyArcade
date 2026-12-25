#!/usr/bin/env python3
"""
Playmaker Background Audio & Music Rotation Manager.
Manages royalty-free background music tracks for Shorts & Reels video generation.
Ensures tracks rotate smoothly without repetitive overuse.
"""

import os
import re
import glob
import json
import wave
import random
import shutil
import datetime
import subprocess

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO_DIR = os.path.join(BASE_DIR, "assets", "audio")
PRIVATE_DIR = os.path.join(BASE_DIR, "private")
HISTORY_FILE = os.path.join(PRIVATE_DIR, "audio_history.json")

MIN_TRACK_SIZE_BYTES = 10_000
MAX_TRACK_SIZE_BYTES = 2 * 1024 * 1024  # 2 MB cap per compressed track
MIN_TRACK_DURATION_SEC = 5.0
MIN_HEALTHY_AUDIO_POOL = 12
DEFAULT_PROCEDURAL_AUDIO_QUOTA = 0.65
SFX_FILENAME_TOKENS = frozenset({"whoosh", "chime", "impact", "tick", "sfx"})


def classify_audio_source(path_or_name):
    """Classifies an audio track's source from its filename."""
    stem = os.path.splitext(os.path.basename(os.fspath(path_or_name)))[0].lower()
    if stem.startswith("pixabay_"):
        return "pixabay"
    if stem.startswith("wikimedia_"):
        return "wikimedia"
    if stem.startswith("procedural_"):
        return "procedural"
    return "curated"


def get_audio_pool_health(min_tracks=MIN_HEALTHY_AUDIO_POOL):
    """
    Audits the active music pool, returning track count and per-source breakdown.
    Logs a warning when valid music tracks drop below `min_tracks`.
    """
    tracks = get_all_available_audio()
    by_source = {}
    for t in tracks:
        src = classify_audio_source(t)
        by_source[src] = by_source.get(src, 0) + 1
    healthy = len(tracks) >= min_tracks
    if not healthy:
        print(
            f"⚠️ [Audio Pool Health] Only {len(tracks)} valid music tracks available "
            f"(recommended >= {min_tracks}). Sources: {by_source}"
        )
    return {
        "total_valid": len(tracks),
        "min_tracks": min_tracks,
        "healthy": healthy,
        "by_source": by_source,
    }


def _is_sfx_filename(path):
    """Returns True when the filename clearly indicates a sound effect rather than music."""
    stem = os.path.splitext(os.path.basename(path))[0].lower()
    if stem.endswith(("_sound", "-sound")):
        return True
    tokens = set(re.split(r"[^a-z0-9]+", stem))
    return bool(tokens & SFX_FILENAME_TOKENS)


def _get_audio_duration(path):
    """
    Measures audio track duration in seconds.
    - Uses Python's stdlib ``wave`` module for ``.wav`` files (returns ``0.0`` if corrupt).
    - Uses ``ffprobe`` when available for compressed formats, returning ``None`` if
      ``ffprobe`` is unavailable or headers cannot be parsed.
    """
    ext = os.path.splitext(path)[1].lower()
    if ext == ".wav":
        try:
            with wave.open(path, "rb") as wav_file:
                frame_rate = wav_file.getframerate()
                if frame_rate <= 0:
                    return 0.0
                return wav_file.getnframes() / float(frame_rate)
        except (wave.Error, EOFError, OSError):
            return 0.0

    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return None

    try:
        result = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                path,
            ],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if result.returncode == 0:
            raw = result.stdout.strip()
            if raw:
                return float(raw)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None

    return None


def load_audio_history():
    """Loads audio track usage history."""
    if os.path.exists(HISTORY_FILE):
        try:
            with open(HISTORY_FILE, encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}
    return {}


def save_audio_history(history):
    """Saves audio usage history to private/audio_history.json."""
    os.makedirs(PRIVATE_DIR, exist_ok=True)
    try:
        with open(HISTORY_FILE, "w", encoding="utf-8") as f:
            json.dump(history, f, indent=2)
    except Exception as e:
        print(f"⚠️ Could not save audio history: {e}")


def get_all_available_audio():
    """Discovers all valid full-length background music tracks in assets/audio/."""
    os.makedirs(AUDIO_DIR, exist_ok=True)
    extensions = ["*.wav", "*.mp3", "*.m4a", "*.aac", "*.ogg"]
    tracks = []
    for ext in extensions:
        tracks.extend(glob.glob(os.path.join(AUDIO_DIR, ext)))

    valid_tracks = []
    for track_path in tracks:
        try:
            if os.path.getsize(track_path) <= MIN_TRACK_SIZE_BYTES:
                continue
        except OSError:
            continue

        if _is_sfx_filename(track_path):
            continue

        duration = _get_audio_duration(track_path)
        if duration is not None and duration < MIN_TRACK_DURATION_SEC:
            continue

        valid_tracks.append(track_path)

    return valid_tracks


def select_audio_track(
    exclude_paths=None,
    game_id="",
    record_usage=True,
    max_procedural_quota=DEFAULT_PROCEDURAL_AUDIO_QUOTA,
):
    """
    Selects a background audio track ensuring rotation:
    - Prevents same-day repeats across all 10 daily slots when unused-today tracks exist.
    - Avoids immediate back-to-back repeats across cycles when alternatives exist.
    - Balances per-source quotas when multiple audio sources are present.
    - Logs a pool health warning when valid music tracks drop below 12.
    - Sorts remaining tracks by least recently used in audio_history.
    - Updates history upon selection unless record_usage=False.
    """
    if exclude_paths is None:
        exclude_paths = []

    exclude_paths = [os.path.abspath(p) for p in exclude_paths if p]
    all_tracks = get_all_available_audio()

    if not all_tracks:
        return None

    if len(all_tracks) < MIN_HEALTHY_AUDIO_POOL:
        print(
            f"⚠️ [Audio Pool Health] Active valid music tracks ({len(all_tracks)}) below "
            f"recommended threshold ({MIN_HEALTHY_AUDIO_POOL})."
        )

    history = load_audio_history()

    # Filter out excluded tracks
    available = [t for t in all_tracks if os.path.abspath(t) not in exclude_paths]
    if not available:
        available = all_tracks

    now_iso = datetime.datetime.now(datetime.UTC).isoformat()
    today_utc = now_iso[:10]

    # Identify tracks already used today and the most recently selected track
    used_today = set()
    last_selected_tracks = []
    last_selected_ts = ""
    for track_path in all_tracks:
        fname = os.path.basename(track_path)
        info = history.get(fname, {})
        if not isinstance(info, dict):
            continue
        cnt = info.get("count", 0)
        ts = str(info.get("last_used") or "")
        if cnt > 0 and ts.startswith(today_utc):
            used_today.add(fname)
        if cnt > 0 and ts:
            if ts > last_selected_ts:
                last_selected_ts = ts
                last_selected_tracks = [fname]
            elif ts == last_selected_ts:
                last_selected_tracks.append(fname)
    last_selected = last_selected_tracks[0] if len(last_selected_tracks) == 1 else ""

    pool = list(available)
    if used_today:
        not_used_today = [t for t in pool if os.path.basename(t) not in used_today]
        if not_used_today:
            pool = not_used_today

    if last_selected and len(pool) > 1:
        non_repeat = [t for t in pool if os.path.basename(t) != last_selected]
        if non_repeat:
            pool = non_repeat

    # Score tracks based on usage count and last used date
    scored = []
    for track_path in pool:
        filename = os.path.basename(track_path)
        track_info = history.get(filename, {})
        if not isinstance(track_info, dict):
            track_info = {}
        use_count = track_info.get("count", 0)
        last_used = track_info.get("last_used", "2000-01-01T00:00:00Z")
        scored.append((use_count, last_used, track_path))

    # Sort by lowest use count, then oldest last_used timestamp
    scored.sort(key=lambda x: (x[0], x[1]))

    min_count = scored[0][0]
    least_used_candidates = [s[2] for s in scored if s[0] == min_count]

    # Per-source quota & diversity balancing among tied least-used candidates
    if len(least_used_candidates) > 1:
        non_proc = [t for t in least_used_candidates if classify_audio_source(t) != "procedural"]
        if non_proc and used_today:
            proc_used = sum(1 for n in used_today if classify_audio_source(n) == "procedural")
            if (proc_used / max(1, len(used_today))) >= max_procedural_quota:
                least_used_candidates = non_proc
        if last_selected and len(least_used_candidates) > 1:
            last_src = classify_audio_source(last_selected)
            diff_src = [t for t in least_used_candidates if classify_audio_source(t) != last_src]
            if diff_src:
                least_used_candidates = diff_src

    selected = random.choice(least_used_candidates)

    # Update history
    sel_filename = os.path.basename(selected)
    if record_usage:
        curr_info = history.get(sel_filename, {"count": 0, "last_used": ""})
        if not isinstance(curr_info, dict):
            curr_info = {"count": 0, "last_used": ""}
        history[sel_filename] = {
            "count": curr_info.get("count", 0) + 1,
            "last_used": now_iso,
            "last_game": game_id,
        }
        save_audio_history(history)

    display_title = os.path.splitext(sel_filename)[0].replace("_", " ").title()
    print(f"🎵 [Audio Selector] Selected track: {sel_filename} ({display_title})")
    return selected


def get_track_display_name(audio_path):
    """Formats an audio file path into a clean display title for Instagram/TikTok."""
    if not audio_path:
        return "Trending Football Beat"
    base = os.path.splitext(os.path.basename(audio_path))[0]
    return base.replace("_", " ").replace("-", " ").title()


if __name__ == "__main__":
    tracks = get_all_available_audio()
    print(f"Available audio tracks ({len(tracks)}):")
    for t in tracks:
        print(f"  • {os.path.basename(t)} ({os.path.getsize(t) / 1024:.1f} KB)")
    sel = select_audio_track()
    print(f"Selected: {sel}")

#!/usr/bin/env python3
"""
Playmaker B-Roll Asset Curator.
Automatically searches, fetches, trims, and indexes clean 9:16 vertical football & lifestyle
B-roll clips into assets/broll/ for automatic video generation.
"""

import argparse
import glob
import os
import subprocess
import sys

try:
    import cv2
except ImportError:
    cv2 = None

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.broll_manager import (  # noqa: E402
    ASPECT_RATIO_TOLERANCE,
    MAX_ASPECT_RATIO,
    MIN_ASPECT_RATIO,
    MIN_BROLL_HEIGHT,
    MIN_BROLL_WIDTH,
    PREFERRED_BROLL_HEIGHT,
    PREFERRED_BROLL_WIDTH,
    validate_broll_dimensions,
)

BROLL_DIR = os.path.join(BASE_DIR, "assets", "broll")

YTDLP_FORMAT_SELECTOR = (
    f"bestvideo[width>={PREFERRED_BROLL_WIDTH}][height>={PREFERRED_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}][ext=mp4]/"
    f"bestvideo[width>={MIN_BROLL_WIDTH}][height>={MIN_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}][ext=mp4]/"
    f"best[width>={MIN_BROLL_WIDTH}][height>={MIN_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}][ext=mp4]"
)
YTDLP_QUALITY_MATCH_FILTER = (
    f"width>={MIN_BROLL_WIDTH} & height>={MIN_BROLL_HEIGHT} & "
    f"aspect_ratio>={MIN_ASPECT_RATIO:.4f} & aspect_ratio<={MAX_ASPECT_RATIO:.4f}"
)
YTDLP_URL_MATCH_FILTER = f"duration < 360 & {YTDLP_QUALITY_MATCH_FILTER}"
YTDLP_SEARCH_MATCH_FILTER = f"duration < 300 & {YTDLP_QUALITY_MATCH_FILTER}"

CURATED_SEARCH_QUERIES = [
    "football freestyle juggling vertical 4k no watermark",
    "street football skills vertical no text",
    "football pitch training drills vertical raw",
    "football free kick practice vertical clean",
]


def trim_video_opencv(
    input_path,
    output_path,
    max_duration_sec=10,
    min_width=MIN_BROLL_WIDTH,
    min_height=MIN_BROLL_HEIGHT,
    aspect_tolerance=ASPECT_RATIO_TOLERANCE,
):
    """
    Validates 9:16 portrait HD dimensions and trims the first max_duration_sec from
    input_path to output_path using OpenCV. Never writes output_path if validation fails.
    """
    if cv2 is None:
        print("❌ OpenCV (cv2) is required to validate and trim downloaded B-roll clips.")
        return False

    cap = cv2.VideoCapture(input_path)
    if not cap.isOpened():
        print(f"❌ Failed to open video: {input_path}")
        return False

    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        width = int(round(cap.get(cv2.CAP_PROP_FRAME_WIDTH)))
        height = int(round(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)))

        is_valid, reason = validate_broll_dimensions(
            width,
            height,
            min_width=min_width,
            min_height=min_height,
            aspect_tolerance=aspect_tolerance,
        )
        if not is_valid:
            print(f"❌ Rejected B-roll '{os.path.basename(input_path)}': {reason}")
            return False

        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        target_frames = min(int(fps * max_duration_sec), total_frames)
        if target_frames <= 0:
            print(f"❌ Rejected B-roll '{os.path.basename(input_path)}': no decodable frames")
            return False

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        out = cv2.VideoWriter(output_path, fourcc, fps, (width, height))
        frames_written = 0
        try:
            while frames_written < target_frames:
                ret, frame = cap.read()
                if not ret:
                    break
                out.write(frame)
                frames_written += 1
        finally:
            out.release()

        if frames_written <= 0:
            try:
                if os.path.exists(output_path):
                    os.remove(output_path)
            except OSError:
                pass
            print(f"❌ Rejected B-roll '{os.path.basename(input_path)}': failed to write frames")
            return False

        return True
    finally:
        cap.release()


def _cleanup_temp_file(temp_path):
    """Deletes a temporary downloaded file safely."""
    try:
        if os.path.exists(temp_path):
            os.remove(temp_path)
    except OSError:
        pass


def download_and_process_url(url, output_name=None, max_duration_sec=10):
    """Downloads a 9:16 portrait HD video by URL and trims to max_duration_sec."""
    os.makedirs(BROLL_DIR, exist_ok=True)
    temp_template = os.path.join(BROLL_DIR, "temp_download_%(id)s.%(ext)s")

    cmd = [
        "yt-dlp",
        url,
        "-o",
        temp_template,
        "-f",
        YTDLP_FORMAT_SELECTOR,
        "--no-playlist",
        "--match-filter",
        YTDLP_URL_MATCH_FILTER,
        "--no-warnings",
    ]

    print(f"⬇️ Downloading video from URL: {url}...")
    res = subprocess.run(cmd)
    if res.returncode != 0:
        print(f"⚠️ Failed to download from URL: {url}")
        return False

    # Find downloaded temp file
    temp_files = glob.glob(os.path.join(BROLL_DIR, "temp_download_*"))
    if not temp_files:
        print(
            "⚠️ No file downloaded (possibly failed 9:16 portrait HD / duration < 360s match filter)."
        )
        return False

    saved = False
    for temp_f in temp_files:
        base_id = os.path.splitext(os.path.basename(temp_f))[0].replace("temp_download_", "")
        final_name = f"clip_{output_name or base_id}.mp4"
        final_path = os.path.join(BROLL_DIR, final_name)

        print(f"✂️ Validating and trimming {max_duration_sec}s slice -> {final_path}...")
        success = False
        try:
            success = trim_video_opencv(temp_f, final_path, max_duration_sec=max_duration_sec)
        finally:
            _cleanup_temp_file(temp_f)

        if success:
            print(f"✅ Saved B-Roll clip: {final_name}")
            saved = True
        else:
            print(
                f"🗑️ Discarded temp download '{os.path.basename(temp_f)}' "
                f"(did not pass 9:16 portrait HD validation)."
            )

    return saved


def search_and_download_broll(query, limit=2, max_duration_sec=10):
    """Searches YouTube and downloads clean 9:16 portrait HD clips."""
    os.makedirs(BROLL_DIR, exist_ok=True)
    print(f"\n🔍 Searching for: '{query}' (limit {limit})...")

    # Target shorts or concise clips
    search_term = query if "shorts" in query.lower() else f"{query} shorts"
    temp_template = os.path.join(BROLL_DIR, "temp_search_%(id)s.%(ext)s")

    cmd = [
        "yt-dlp",
        f"ytsearch{limit}:{search_term}",
        "-o",
        temp_template,
        "-f",
        YTDLP_FORMAT_SELECTOR,
        "--max-downloads",
        str(limit),
        "--no-playlist",
        "--match-filter",
        YTDLP_SEARCH_MATCH_FILTER,
        "--no-warnings",
    ]

    try:
        subprocess.run(cmd, check=False)
    except Exception as e:
        print(f"⚠️ Search execution error: {e}")

    # Process all temp files
    temp_files = glob.glob(os.path.join(BROLL_DIR, "temp_search_*"))
    if not temp_files:
        print(f"ℹ️ No matching clips found for '{query}'. Trying direct query without 'shorts'...")
        cmd[1] = f"ytsearch{limit}:{query}"
        try:
            subprocess.run(cmd, check=False)
        except Exception as e:
            print(f"⚠️ Direct search error: {e}")
        temp_files = glob.glob(os.path.join(BROLL_DIR, "temp_search_*"))

    saved_count = 0
    for temp_f in temp_files:
        base_id = os.path.splitext(os.path.basename(temp_f))[0].replace("temp_search_", "")
        final_name = f"clip_{base_id}.mp4"
        final_path = os.path.join(BROLL_DIR, final_name)

        print(f"✂️ Validating and processing clip -> {final_name}...")
        success = False
        try:
            success = trim_video_opencv(temp_f, final_path, max_duration_sec=max_duration_sec)
        except Exception as e:
            print(f"⚠️ Trim error: {e}")
        finally:
            _cleanup_temp_file(temp_f)

        if success:
            print(f"✅ Saved B-Roll clip: {final_name}")
            saved_count += 1
        else:
            print(
                f"🗑️ Discarded temp download '{os.path.basename(temp_f)}' "
                f"(did not pass 9:16 portrait HD validation)."
            )

    return saved_count


def list_available_broll():
    """Lists all available B-roll clips in assets/broll/."""
    os.makedirs(BROLL_DIR, exist_ok=True)
    files = [
        f
        for f in os.listdir(BROLL_DIR)
        if f.endswith((".mp4", ".mov", ".webm")) and not f.startswith("temp_")
    ]
    print(f"\n📂 Available B-roll Library ({len(files)} clips in assets/broll/):")
    for idx, f in enumerate(files, 1):
        fpath = os.path.join(BROLL_DIR, f)
        size_mb = os.path.getsize(fpath) / (1024 * 1024)
        print(f"  [{idx}] {f} ({size_mb:.1f} MB)")
    print()
    return files


def main():
    parser = argparse.ArgumentParser(description="Fetch and Manage Clean B-Roll Clips")
    parser.add_argument("--url", type=str, default=None, help="Direct video URL (YouTube / Shorts)")
    parser.add_argument("--search", type=str, default=None, help="Custom search query")
    parser.add_argument(
        "--name", type=str, default=None, help="Custom name for clip when using --url"
    )
    parser.add_argument(
        "--duration", type=int, default=10, help="Clip duration in seconds (default: 10)"
    )
    parser.add_argument(
        "--auto-curate", action="store_true", help="Download from curated query list"
    )
    parser.add_argument("--list", action="store_true", help="List all available B-roll clips")
    parser.add_argument("--limit", type=int, default=1, help="Number of clips to download")
    args = parser.parse_args()

    if args.url:
        download_and_process_url(args.url, output_name=args.name, max_duration_sec=args.duration)
        list_available_broll()
    elif args.search:
        search_and_download_broll(args.search, limit=args.limit, max_duration_sec=args.duration)
        list_available_broll()
    elif args.auto_curate:
        for q in CURATED_SEARCH_QUERIES[:2]:
            search_and_download_broll(q, limit=args.limit, max_duration_sec=args.duration)
        list_available_broll()
    else:
        list_available_broll()


if __name__ == "__main__":
    main()

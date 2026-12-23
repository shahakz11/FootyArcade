#!/usr/bin/env python3
"""
Playmaker B-Roll Asset Curator.
Automatically searches, fetches, trims, and indexes clean 9:16 vertical football & lifestyle
B-roll clips (>=720x1280 H.264) into assets/broll/ for automatic video generation.
"""

import argparse
import glob
import json
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.broll_manager import (  # noqa: E402
    ASPECT_RATIO_TOLERANCE,
    MAX_ASPECT_RATIO,
    MIN_ASPECT_RATIO,
    PREFERRED_BROLL_HEIGHT,
    PREFERRED_BROLL_WIDTH,
    _get_video_dimensions,
    _is_preferred_hd_clip,
    _iter_iso_bmff_boxes,
    is_off_brand_broll_clip,
    is_off_brand_broll_text,
    validate_broll_dimensions,
)
from scripts.render_helpers import get_ffmpeg_exe  # noqa: E402

BROLL_DIR = os.path.join(BASE_DIR, "assets", "broll")

YTDLP_FORMAT_SELECTOR = (
    f"bestvideo[width>={PREFERRED_BROLL_WIDTH}][height>={PREFERRED_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}]"
    f"[vcodec^=avc1][ext=mp4]/"
    f"bestvideo[width>={PREFERRED_BROLL_WIDTH}][height>={PREFERRED_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}][ext=mp4]/"
    f"best[width>={PREFERRED_BROLL_WIDTH}][height>={PREFERRED_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}][ext=mp4]"
)
YTDLP_QUALITY_MATCH_FILTER = f"width>={PREFERRED_BROLL_WIDTH} & height>={PREFERRED_BROLL_HEIGHT}"
YTDLP_URL_MATCH_FILTER = f"duration < 360 & {YTDLP_QUALITY_MATCH_FILTER}"
YTDLP_SEARCH_MATCH_FILTER = f"duration < 300 & {YTDLP_QUALITY_MATCH_FILTER}"

PEXELS_VIDEO_SEARCH_URL = "https://api.pexels.com/videos/search"
PIXABAY_VIDEO_SEARCH_URL = "https://pixabay.com/api/videos/"
DEFAULT_HTTP_USER_AGENT = "PlaymakerBrollCurator/1.0"

CURATED_SEARCH_QUERIES = [
    "football freestyle juggling vertical 4k no watermark",
    "street football skills vertical no text",
    "football pitch training drills vertical raw",
    "football free kick practice vertical clean",
]


def _cleanup_temp_file(temp_path):
    """Deletes a temporary downloaded or intermediate file safely."""
    try:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)
    except OSError:
        pass


def _is_h264_mp4(path):
    """
    Returns True if path is an MP4 container whose primary video stream is H.264 (AVC).
    Uses ffprobe when available, falling back to pure-Python ISO BMFF moov atom inspection.
    """
    if not path or not path.lower().endswith(".mp4") or not os.path.exists(path):
        return False

    ffprobe_exe = shutil.which("ffprobe")
    if ffprobe_exe:
        try:
            res = subprocess.run(
                [
                    ffprobe_exe,
                    "-v",
                    "error",
                    "-select_streams",
                    "v:0",
                    "-show_entries",
                    "stream=codec_name",
                    "-of",
                    "default=nw=1:nk=1",
                    path,
                ],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if res.returncode == 0 and res.stdout.strip():
                return res.stdout.strip().splitlines()[0].strip().lower() == "h264"
        except (OSError, subprocess.SubprocessError):
            pass

    try:
        file_size = os.path.getsize(path)
        if file_size < 16:
            return False
        with open(path, "rb") as f:
            for box_type, moov_start, moov_end in _iter_iso_bmff_boxes(f, 0, file_size):
                if box_type != b"moov":
                    continue
                moov_len = moov_end - moov_start
                # Cap read to 8 MiB to guard against malformed huge atoms
                if moov_len <= 0 or moov_len > 8 * 1024 * 1024:
                    continue
                f.seek(moov_start)
                moov_bytes = f.read(moov_len)
                return (b"avc1" in moov_bytes) or (b"avc3" in moov_bytes)
    except OSError:
        return False
    return False


def _build_ffmpeg_stream_copy_cmd(ffmpeg_exe, input_path, output_path, max_duration_sec):
    """Builds an FFmpeg stream-copy trim command for H.264 MP4 inputs."""
    return [
        ffmpeg_exe,
        "-y",
        "-i",
        input_path,
        "-t",
        str(max_duration_sec),
        "-c:v",
        "copy",
        "-an",
        "-movflags",
        "+faststart",
        output_path,
    ]


def _build_ffmpeg_h264_reencode_cmd(ffmpeg_exe, input_path, output_path, max_duration_sec):
    """Builds an FFmpeg H.264 (libx264, yuv420p) trim command when re-encoding is required."""
    return [
        ffmpeg_exe,
        "-y",
        "-i",
        input_path,
        "-t",
        str(max_duration_sec),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "20",
        "-an",
        "-movflags",
        "+faststart",
        output_path,
    ]


def _validate_trimmed_output(
    path,
    *,
    min_width=PREFERRED_BROLL_WIDTH,
    min_height=PREFERRED_BROLL_HEIGHT,
    aspect_tolerance=ASPECT_RATIO_TOLERANCE,
):
    """Validates that a trimmed output clip exists, is non-empty, and meets 9:16 HD dimensions."""
    if not os.path.exists(path) or os.path.getsize(path) <= 0:
        return (False, "empty or missing output file")
    dims = _get_video_dimensions(path)
    if dims is None:
        return (False, "unreadable output video dimensions")
    width, height = dims
    return validate_broll_dimensions(
        width,
        height,
        min_width=min_width,
        min_height=min_height,
        aspect_tolerance=aspect_tolerance,
    )


def trim_video_ffmpeg(
    input_path,
    output_path,
    max_duration_sec=10,
    min_width=PREFERRED_BROLL_WIDTH,
    min_height=PREFERRED_BROLL_HEIGHT,
    aspect_tolerance=ASPECT_RATIO_TOLERANCE,
):
    """
    Validates 9:16 portrait HD (>=720x1280) dimensions and trims the first max_duration_sec from
    input_path to output_path using FFmpeg. Prefers lossless stream copy (-c:v copy) for H.264
    MP4 inputs and falls back cleanly to libx264 (yuv420p, crf 20, +faststart) when needed.
    Never writes output_path if input or output validation fails.
    """
    if not os.path.exists(input_path):
        print(f"❌ Failed to open video: {input_path}")
        return False

    dims = _get_video_dimensions(input_path)
    if dims is None:
        print(f"❌ Rejected B-roll '{os.path.basename(input_path)}': unreadable dimensions")
        return False

    width, height = dims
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

    ffmpeg_exe = get_ffmpeg_exe()
    out_dir = os.path.dirname(os.path.abspath(output_path)) or "."
    os.makedirs(out_dir, exist_ok=True)
    tmp_output = f"{output_path}.tmp.mp4"
    _cleanup_temp_file(tmp_output)

    try:
        copied_ok = False
        if _is_h264_mp4(input_path):
            copy_cmd = _build_ffmpeg_stream_copy_cmd(
                ffmpeg_exe, input_path, tmp_output, max_duration_sec
            )
            res = subprocess.run(copy_cmd, capture_output=True, text=True, check=False)
            if res.returncode == 0:
                out_ok, _ = _validate_trimmed_output(
                    tmp_output,
                    min_width=min_width,
                    min_height=min_height,
                    aspect_tolerance=aspect_tolerance,
                )
                if out_ok:
                    copied_ok = True
                else:
                    _cleanup_temp_file(tmp_output)
            else:
                _cleanup_temp_file(tmp_output)

        if not copied_ok:
            reencode_cmd = _build_ffmpeg_h264_reencode_cmd(
                ffmpeg_exe, input_path, tmp_output, max_duration_sec
            )
            res = subprocess.run(reencode_cmd, capture_output=True, text=True, check=False)
            if res.returncode != 0:
                print(
                    f"❌ FFmpeg failed to trim '{os.path.basename(input_path)}' "
                    f"(exit code {res.returncode})"
                )
                return False

            out_ok, out_reason = _validate_trimmed_output(
                tmp_output,
                min_width=min_width,
                min_height=min_height,
                aspect_tolerance=aspect_tolerance,
            )
            if not out_ok:
                print(f"❌ Rejected trimmed B-roll '{os.path.basename(input_path)}': {out_reason}")
                return False

        os.replace(tmp_output, output_path)
        return True
    except (OSError, subprocess.SubprocessError) as e:
        print(f"❌ FFmpeg execution error for '{os.path.basename(input_path)}': {e}")
        return False
    finally:
        _cleanup_temp_file(tmp_output)


def select_pexels_video_file(
    video_files,
    *,
    min_width=PREFERRED_BROLL_WIDTH,
    min_height=PREFERRED_BROLL_HEIGHT,
    aspect_tolerance=ASPECT_RATIO_TOLERANCE,
):
    """
    Selects the best 9:16 portrait >=720x1280 MP4 stream from a Pexels video's `video_files` list.
    Prefers 1080x1920 (or closest HD portrait stream without excessive 4K bloat).
    """
    candidates = []
    for item in video_files or []:
        if not isinstance(item, dict):
            continue
        link = item.get("link")
        file_type = str(item.get("file_type") or "").lower()
        if not link or (file_type and "mp4" not in file_type):
            continue
        width = item.get("width")
        height = item.get("height")
        try:
            w = int(width)
            h = int(height)
        except (TypeError, ValueError):
            continue
        is_valid, _ = validate_broll_dimensions(
            w,
            h,
            min_width=min_width,
            min_height=min_height,
            aspect_tolerance=aspect_tolerance,
        )
        if not is_valid:
            continue
        # Prefer streams close to 1080x1920 (avoid unnecessary 4K downloads when 1080p exists)
        distance_to_1080p = abs(w - 1080) + abs(h - 1920)
        candidates.append((distance_to_1080p, -w * h, item))

    if not candidates:
        return None
    candidates.sort(key=lambda entry: (entry[0], entry[1]))
    return candidates[0][2]


def select_pixabay_video_stream(
    videos_dict,
    *,
    min_width=PREFERRED_BROLL_WIDTH,
    min_height=PREFERRED_BROLL_HEIGHT,
    aspect_tolerance=ASPECT_RATIO_TOLERANCE,
):
    """
    Selects the best 9:16 portrait >=720x1280 stream from a Pixabay hit's `videos` dict
    (keys such as 'large', 'medium', 'small', 'tiny').
    """
    if not isinstance(videos_dict, dict):
        return None

    candidates = []
    for variant_name, meta in videos_dict.items():
        if not isinstance(meta, dict):
            continue
        url = meta.get("url")
        if not url:
            continue
        try:
            w = int(meta.get("width"))
            h = int(meta.get("height"))
        except (TypeError, ValueError):
            continue
        is_valid, _ = validate_broll_dimensions(
            w,
            h,
            min_width=min_width,
            min_height=min_height,
            aspect_tolerance=aspect_tolerance,
        )
        if not is_valid:
            continue
        distance_to_1080p = abs(w - 1080) + abs(h - 1920)
        candidates.append((distance_to_1080p, -w * h, {"variant": variant_name, **meta}))

    if not candidates:
        return None
    candidates.sort(key=lambda entry: (entry[0], entry[1]))
    return candidates[0][2]


def _download_http_stream(url, dest_path, headers=None, timeout=60):
    """Downloads a direct video URL to dest_path using stdlib urllib."""
    req_headers = {"User-Agent": DEFAULT_HTTP_USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(dest_path, "wb") as out_f:
        shutil.copyfileobj(resp, out_f)


def _fetch_json(url, headers=None, timeout=20):
    """Fetches and parses a JSON payload from url using stdlib urllib."""
    req_headers = {"User-Agent": DEFAULT_HTTP_USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_pexels_broll(query, limit=2, max_duration_sec=10, api_key=None):
    """
    Searches the Pexels Video API for 9:16 portrait >=720x1280 football B-roll clips,
    downloads matching streams, trims with FFmpeg, and saves validated clips to assets/broll/.
    """
    is_off_brand_query, off_brand_reason = is_off_brand_broll_text(query)
    if is_off_brand_query:
        print(f"🚫 Rejected off-brand Pexels query '{query}': {off_brand_reason}")
        return 0

    resolved_key = (api_key or os.environ.get("PEXELS_API_KEY") or "").strip()
    if not resolved_key:
        print(
            "⚠️ PEXELS_API_KEY is not set. Set PEXELS_API_KEY in your environment "
            "or use --url / --search instead."
        )
        return 0

    os.makedirs(BROLL_DIR, exist_ok=True)
    params = urllib.parse.urlencode(
        {
            "query": query,
            "orientation": "portrait",
            "per_page": max(limit * 4, 10),
        }
    )
    url = f"{PEXELS_VIDEO_SEARCH_URL}?{params}"

    try:
        payload = _fetch_json(url, headers={"Authorization": resolved_key})
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as e:
        print(f"⚠️ Pexels API request failed: {e}")
        return 0

    videos = payload.get("videos") if isinstance(payload, dict) else []
    saved_count = 0
    for video in videos or []:
        if saved_count >= limit:
            break
        if not isinstance(video, dict):
            continue
        is_off_brand_meta, off_brand_meta_reason = is_off_brand_broll_clip("", metadata=video)
        if is_off_brand_meta:
            print(
                f"🚫 Skipping off-brand Pexels clip {video.get('id', 'unknown')}: "
                f"{off_brand_meta_reason}"
            )
            continue
        selected = select_pexels_video_file(video.get("video_files"))
        if not selected:
            continue

        video_id = video.get("id", f"pexels_{saved_count + 1}")
        temp_path = os.path.join(BROLL_DIR, f"temp_pexels_{video_id}.mp4")
        final_name = f"clip_pexels_{video_id}.mp4"
        final_path = os.path.join(BROLL_DIR, final_name)

        try:
            print(
                f"⬇️ Downloading Pexels clip {video_id} "
                f"({selected['width']}x{selected['height']})..."
            )
            _download_http_stream(selected["link"], temp_path)
            if trim_video_ffmpeg(temp_path, final_path, max_duration_sec=max_duration_sec):
                print(f"✅ Saved B-Roll clip: {final_name}")
                saved_count += 1
            else:
                print(
                    f"🗑️ Discarded temp download '{os.path.basename(temp_path)}' "
                    f"(did not pass 9:16 720p+ HD validation)."
                )
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            print(f"⚠️ Failed to download Pexels clip {video_id}: {e}")
        finally:
            _cleanup_temp_file(temp_path)

    return saved_count


def fetch_pixabay_broll(query, limit=2, max_duration_sec=10, api_key=None):
    """
    Searches the Pixabay Video API for 9:16 portrait >=720x1280 football B-roll clips,
    downloads matching streams, trims with FFmpeg, and saves validated clips to assets/broll/.
    """
    is_off_brand_query, off_brand_reason = is_off_brand_broll_text(query)
    if is_off_brand_query:
        print(f"🚫 Rejected off-brand Pixabay query '{query}': {off_brand_reason}")
        return 0

    resolved_key = (api_key or os.environ.get("PIXABAY_API_KEY") or "").strip()
    if not resolved_key:
        print(
            "⚠️ PIXABAY_API_KEY is not set. Set PIXABAY_API_KEY in your environment "
            "or use --url / --search instead."
        )
        return 0

    os.makedirs(BROLL_DIR, exist_ok=True)
    params = urllib.parse.urlencode(
        {
            "key": resolved_key,
            "q": query,
            "per_page": max(limit * 4, 10),
            "safesearch": "true",
        }
    )
    url = f"{PIXABAY_VIDEO_SEARCH_URL}?{params}"

    try:
        payload = _fetch_json(url)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as e:
        print(f"⚠️ Pixabay API request failed: {e}")
        return 0

    hits = payload.get("hits") if isinstance(payload, dict) else []
    saved_count = 0
    for hit in hits or []:
        if saved_count >= limit:
            break
        if not isinstance(hit, dict):
            continue
        is_off_brand_meta, off_brand_meta_reason = is_off_brand_broll_clip("", metadata=hit)
        if is_off_brand_meta:
            print(
                f"🚫 Skipping off-brand Pixabay clip {hit.get('id', 'unknown')}: "
                f"{off_brand_meta_reason}"
            )
            continue
        selected = select_pixabay_video_stream(hit.get("videos"))
        if not selected:
            continue

        video_id = hit.get("id", f"pixabay_{saved_count + 1}")
        temp_path = os.path.join(BROLL_DIR, f"temp_pixabay_{video_id}.mp4")
        final_name = f"clip_pixabay_{video_id}.mp4"
        final_path = os.path.join(BROLL_DIR, final_name)

        try:
            print(
                f"⬇️ Downloading Pixabay clip {video_id} "
                f"({selected['width']}x{selected['height']})..."
            )
            _download_http_stream(selected["url"], temp_path)
            if trim_video_ffmpeg(temp_path, final_path, max_duration_sec=max_duration_sec):
                print(f"✅ Saved B-Roll clip: {final_name}")
                saved_count += 1
            else:
                print(
                    f"🗑️ Discarded temp download '{os.path.basename(temp_path)}' "
                    f"(did not pass 9:16 720p+ HD validation)."
                )
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            print(f"⚠️ Failed to download Pixabay clip {video_id}: {e}")
        finally:
            _cleanup_temp_file(temp_path)

    return saved_count


def download_and_process_url(url, output_name=None, max_duration_sec=10):
    """Downloads a 9:16 portrait 720p+ HD video by URL and trims to max_duration_sec."""
    is_off_brand, off_brand_reason = is_off_brand_broll_clip(output_name or "", metadata=url)
    if is_off_brand:
        print(f"🚫 Rejected off-brand B-roll URL/name: {off_brand_reason}")
        return False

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
            "⚠️ No file downloaded (possibly failed 9:16 portrait 720p+ HD / duration < 360s match filter)."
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
            success = trim_video_ffmpeg(temp_f, final_path, max_duration_sec=max_duration_sec)
        finally:
            _cleanup_temp_file(temp_f)

        if success:
            print(f"✅ Saved B-Roll clip: {final_name}")
            saved = True
        else:
            print(
                f"🗑️ Discarded temp download '{os.path.basename(temp_f)}' "
                f"(did not pass 9:16 720p+ HD validation)."
            )

    return saved


def search_and_download_broll(query, limit=2, max_duration_sec=10):
    """Searches YouTube and downloads clean 9:16 portrait 720p+ HD clips."""
    is_off_brand, off_brand_reason = is_off_brand_broll_text(query)
    if is_off_brand:
        print(f"🚫 Rejected off-brand search query '{query}': {off_brand_reason}")
        return 0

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
            success = trim_video_ffmpeg(temp_f, final_path, max_duration_sec=max_duration_sec)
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
                f"(did not pass 9:16 720p+ HD validation)."
            )

    return saved_count


def list_available_broll(audit=False):
    """Lists all available B-roll clips in assets/broll/, optionally with HD tier audit."""
    os.makedirs(BROLL_DIR, exist_ok=True)
    files = sorted(
        f
        for f in os.listdir(BROLL_DIR)
        if f.endswith((".mp4", ".mov", ".webm")) and not f.startswith("temp_")
    )
    print(f"\n📂 Available B-roll Library ({len(files)} clips in assets/broll/):")
    preferred_hd_count = 0
    valid_pool_count = 0
    off_brand_count = 0
    for idx, f in enumerate(files, 1):
        fpath = os.path.join(BROLL_DIR, f)
        size_mb = os.path.getsize(fpath) / (1024 * 1024)
        if audit:
            dims = _get_video_dimensions(fpath)
            dim_str = "unknown" if dims is None else f"{dims[0]}x{dims[1]}"
            is_off_brand, off_brand_reason = is_off_brand_broll_clip(f)
            if is_off_brand:
                tier = f"OFF-BRAND ({off_brand_reason})"
                off_brand_count += 1
            elif dims is None:
                tier = "UNREADABLE"
            else:
                w, h = dims
                is_valid, reason = validate_broll_dimensions(w, h)
                if not is_valid:
                    tier = f"INVALID ({reason})"
                elif _is_preferred_hd_clip(dims):
                    tier = "PREFERRED HD (720p+)"
                    preferred_hd_count += 1
                    valid_pool_count += 1
                else:
                    tier = "LEGACY (<720p)"
                    valid_pool_count += 1
            print(f"  [{idx}] {f} ({size_mb:.1f} MB) | {dim_str} | {tier}")
        else:
            print(f"  [{idx}] {f} ({size_mb:.1f} MB)")

    if audit:
        total = len(files)
        hd_pct = (100.0 * preferred_hd_count / total) if total else 0.0
        on_brand_count = total - off_brand_count
        on_brand_pct = (100.0 * on_brand_count / total) if total else 100.0
        print(
            f"\n📊 HD Audit Summary: {preferred_hd_count}/{total} preferred HD "
            f"(>={PREFERRED_BROLL_WIDTH}x{PREFERRED_BROLL_HEIGHT}, {hd_pct:.1f}%), "
            f"{valid_pool_count}/{total} valid 9:16 clips, "
            f"{off_brand_count} off-brand ({on_brand_pct:.1f}% on-brand)."
        )
    print()
    return files


def main():
    parser = argparse.ArgumentParser(description="Fetch and Manage Clean 720p+ H.264 B-Roll Clips")
    parser.add_argument("--url", type=str, default=None, help="Direct video URL (YouTube / Shorts)")
    parser.add_argument("--search", type=str, default=None, help="Custom yt-dlp search query")
    parser.add_argument(
        "--pexels", type=str, default=None, help="Search Pexels Video API (requires PEXELS_API_KEY)"
    )
    parser.add_argument(
        "--pixabay",
        type=str,
        default=None,
        help="Search Pixabay Video API (requires PIXABAY_API_KEY)",
    )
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
    parser.add_argument(
        "--audit",
        action="store_true",
        help="Include resolution, HD tier status, and preferred HD count summary",
    )
    parser.add_argument("--limit", type=int, default=1, help="Number of clips to download")
    args = parser.parse_args()

    if args.url:
        download_and_process_url(args.url, output_name=args.name, max_duration_sec=args.duration)
        list_available_broll(audit=args.audit)
    elif args.search:
        search_and_download_broll(args.search, limit=args.limit, max_duration_sec=args.duration)
        list_available_broll(audit=args.audit)
    elif args.pexels:
        fetch_pexels_broll(args.pexels, limit=args.limit, max_duration_sec=args.duration)
        list_available_broll(audit=args.audit)
    elif args.pixabay:
        fetch_pixabay_broll(args.pixabay, limit=args.limit, max_duration_sec=args.duration)
        list_available_broll(audit=args.audit)
    elif args.auto_curate:
        for q in CURATED_SEARCH_QUERIES[:2]:
            search_and_download_broll(q, limit=args.limit, max_duration_sec=args.duration)
        list_available_broll(audit=args.audit)
    else:
        list_available_broll(audit=args.audit)


if __name__ == "__main__":
    main()

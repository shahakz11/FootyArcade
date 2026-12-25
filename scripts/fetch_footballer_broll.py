#!/usr/bin/env python3
"""
Playmaker Automated Footballer B-Roll Pipeline.

Fetches watermark-free, portrait (9:16), HD (>=720x1280) b-roll clips based on
footballer names sourced either via CLI (`--players` / `--players-file`) or
automatically discovered from the repository's daily puzzle datasets and
contextual schedule ledger.

Pipeline stages:
  1. Source & deduplicate footballer names against existing `assets/broll/` clips
     and optional manifest metadata.
  2. Build clean vertical 9:16 search queries per footballer.
  3. Pre-download metadata/source filtering (reject watermarked domains, reposts,
     CapCut templates, text/caption edits, non-9:16 or sub-720x1280 candidates).
  4. Download into an isolated temporary directory via `yt-dlp`.
  5. Post-download strict 9:16 HD validation (>=720x1280) and frame-level
     inspection (corrupt/blank/frozen streams, letterboxing/pillarboxing black
     bars, static corner watermark/logo overlays).
  6. Clean FFmpeg trim (`-an`, `-movflags +faststart`, preferring lossless
     `-c:v copy` for H.264 MP4 inputs and falling back to `libx264` `yuv420p`,
     never `mp4v`) and atomic install into `assets/broll/clip_<player_slug>.mp4`.
"""

from __future__ import annotations

import argparse
import csv
import datetime
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from typing import Any
from urllib.parse import urlparse

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.broll_ffmpeg import (  # noqa: E402
    build_trim_ffmpeg_cmd as _build_trim_ffmpeg_cmd,
    is_h264_mp4 as _is_h264_mp4,
    probe_video_stream as _probe_video_stream,
    trim_and_encode_atomic as _trim_and_encode_atomic,
)
from scripts.broll_manager import (  # noqa: E402
    ASPECT_RATIO_TOLERANCE,
    BROLL_DIR,
    MAX_ASPECT_RATIO,
    MIN_ASPECT_RATIO,
    PREFERRED_BROLL_HEIGHT,
    PREFERRED_BROLL_WIDTH,
    is_off_brand_broll_clip,
    is_off_brand_broll_text,
    validate_broll_dimensions,
)
from scripts.fetch_broll import (  # noqa: E402
    PEXELS_VIDEO_SEARCH_URL,
    PIXABAY_VIDEO_SEARCH_URL,
    _download_http_stream,
    _fetch_json,
    select_pexels_video_file,
    select_pixabay_video_stream,
)
from scripts.name_normalization import (  # noqa: E402
    dedupe_canonical_names,
    normalize_player_name,
    strip_invisible_chars,
)
from scripts.procedural_broll import (  # noqa: E402
    PROCEDURAL_PRESETS,
    generate_procedural_broll_clip,
    render_ken_burns_portrait_clip,
)
from scripts.render_helpers import get_ffmpeg_exe  # noqa: E402
from scripts.schedule_resolver import (  # noqa: E402
    DEFAULT_GAMES_JSON_PATH,
    DEFAULT_SCHEDULE_LEDGER_PATH,
    load_schedule_ledger,
    resolve_game_puzzle_ids,
)

DEFAULT_MANIFEST_PATH = os.path.join(BASE_DIR, "private", "footballer_broll_manifest.json")
DEFAULT_MAX_DURATION_SEC = 9.0
MIN_CLIP_DURATION_SEC = 3.0
MAX_SOURCE_DURATION_SEC = 360.0
MIN_OUTPUT_BYTES = 100_000
YTDLP_COOKIES_ENV_VAR = "YTDLP_COOKIES_FILE"
DEFAULT_MAX_CONSECUTIVE_BLOCKING_FAILURES = 3
WIKIMEDIA_COMMONS_API_URL = "https://commons.wikimedia.org/w/api.php"
MULTI_SOURCE_DEFAULT_ORDER: tuple[str, ...] = (
    "pexels",
    "pixabay",
    "wikimedia",
    "ytdlp",
    "procedural",
)
DEFAULT_STOCK_FOOTBALL_QUERIES: tuple[str, ...] = (
    "football stadium pitch",
    "soccer player training",
    "football match goalkeeper",
    "soccer ball grass field",
)
WIKIMEDIA_VIDEO_MIMES: tuple[str, ...] = ("video/mp4", "video/webm", "application/ogg")
WIKIMEDIA_IMAGE_MIMES: tuple[str, ...] = ("image/jpeg", "image/png", "image/webp")

YTDLP_BLOCKING_ERROR_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"sign in to confirm you['’]?re not a bot", re.IGNORECASE),
    re.compile(r"confirm you['’]?re not a bot", re.IGNORECASE),
    re.compile(r"\bbot[\s_-]*check\b|\bcaptcha\b", re.IGNORECASE),
    re.compile(
        r"cookies? (?:are|is) no longer valid|login required|authentication required", re.IGNORECASE
    ),
    re.compile(r"http error\s*(?:403|429)\b", re.IGNORECASE),
    re.compile(r"(?:status(?:\s+code)?|error)\s*(?:403|429)\b", re.IGNORECASE),
    re.compile(
        r"\b403\b.*forbidden|\b429\b.*too many requests|too many requests|rate[\s_-]*limit",
        re.IGNORECASE,
    ),
)

_COOKIES_CLI_ARG_RE = re.compile(r"(--cookies(?:=|\s+))(['\"]?)([^'\"\s]+)\2")
_COOKIE_PATH_RE = re.compile(
    r"(?:/[^\s'\",;:]*cookie[^\s'\",;:]*|[A-Za-z]:\\[^\s'\",;:]*cookie[^\s'\",;:]*)", re.IGNORECASE
)
_SENSITIVE_HEADER_RE = re.compile(
    r"((?:set-)?cookie|authorization|x-goog-authuser|x-api-key)\s*[:=]\s*[^\r\n]+",
    re.IGNORECASE,
)
_SENSITIVE_KEY_PARAM_RE = re.compile(r"([?&](?:key|api_key|token)=)[^&\s]+", re.IGNORECASE)

YTDLP_PORTRAIT_HD_FORMAT = (
    f"bestvideo[vcodec^=avc1][width>={PREFERRED_BROLL_WIDTH}][height>={PREFERRED_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}][ext=mp4]/"
    f"bestvideo[width>={PREFERRED_BROLL_WIDTH}][height>={PREFERRED_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}][ext=mp4]/"
    f"best[width>={PREFERRED_BROLL_WIDTH}][height>={PREFERRED_BROLL_HEIGHT}]"
    f"[aspect_ratio>={MIN_ASPECT_RATIO:.4f}][aspect_ratio<={MAX_ASPECT_RATIO:.4f}][ext=mp4]"
)

# Domains / extractors that reliably carry platform or stock watermarks.
BLOCKED_DOMAINS: tuple[str, ...] = (
    "tiktok.com",
    "vm.tiktok.com",
    "shutterstock.com",
    "gettyimages.com",
    "istockphoto.com",
    "alamy.com",
    "pond5.com",
    "vecteezy.com",
    "dreamstime.com",
    "123rf.com",
    "storyblocks.com",
    "depositphotos.com",
    "capcut.com",
    "stock.adobe.com",
    "bigstockphoto.com",
    "canstockphoto.com",
)

BLOCKED_EXTRACTORS: tuple[str, ...] = (
    "tiktok",
    "capcut",
)

# Metadata phrases strongly correlated with watermarks, repost overlays, or non-raw edits.
WATERMARK_METADATA_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("tiktok_repost", re.compile(r"\btik\s*tok\b|#tiktok\b", re.IGNORECASE)),
    ("capcut_template", re.compile(r"\bcapcut\b|\btemplate\b", re.IGNORECASE)),
    (
        "watermark_notice",
        re.compile(r"\bwatermark(?:ed)?\b|\bstock\s+preview\b|\bpreview\s+only\b", re.IGNORECASE),
    ),
    (
        "stock_agency",
        re.compile(
            r"\b(shutterstock|getty\s*images|istock(?:photo)?|alamy|pond5|vecteezy|dreamstime|123rf|depositphotos|storyblocks)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "editor_brand",
        re.compile(
            r"\b(kinemaster|inshot|filmora|alight\s*motion|vn\s*editor|powerdirector|wondershare)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "text_or_lyrics_overlay",
        re.compile(
            r"\b(lyrics?|subtitles?|captions?|with\s+text|quotes?|velocity\s+edit|twixtor|amv|flash\s+warning)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "social_repost_promo",
        re.compile(
            r"\b(follow\s+@|credit\s*:|via\s+@|repost|ig\s*:|insta\s*:|subscribe\s+for\s+more)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "non_match_gameplay",
        re.compile(
            r"\b(fifa\s*2[0-9]|ea\s*fc\s*2[0-9]|efootball|pes\s*20[0-9]{2}|gameplay|reaction|podcast|press\s+conference)\b",
            re.IGNORECASE,
        ),
    ),
)

# Daily CSV puzzle sources ordered by player prominence (single-player spotlight games first).
DAILY_PLAYER_CSV_SPECS: tuple[dict[str, Any], ...] = (
    {
        "game_id": "played_with",
        "csv_file": "daily_played_with_games.csv",
        "day_col": "game_day",
        "player_col": "mystery_player",
        "first_row_only": True,
    },
    {
        "game_id": "teammates",
        "csv_file": "daily_teammates_games.csv",
        "day_col": "game_day",
        "player_col": "name",
        "first_row_only": True,
    },
    {
        "game_id": "player_chain",
        "csv_file": "daily_player_chain_games.csv",
        "day_col": "game_day",
        "player_col": "target_player",
        "first_row_only": True,
    },
    {
        "game_id": "anyone_but",
        "csv_file": "daily_anyone_but_games.csv",
        "day_col": "game_day",
        "player_col": "excluded_player",
        "first_row_only": True,
    },
    {
        "game_id": "transfer_destination",
        "csv_file": "daily_destination_games.csv",
        "day_col": "game_day",
        "player_col": "player_name",
        "first_row_only": True,
    },
    {
        "game_id": "top_scorers",
        "csv_file": "daily_scorers_games.csv",
        "day_col": "game_day",
        "player_col": "player_name",
        "first_row_only": True,
    },
    {
        "game_id": "top_transfers",
        "csv_file": "daily_transfer_games.csv",
        "day_col": "game_day",
        "player_col": "player_name",
        "first_row_only": True,
    },
)

_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_TRAILING_DIGITS_RE = re.compile(r"(?:_?\d+)$")


@dataclass
class ClipAuditEntry:
    player: str
    slug: str
    status: str  # "accepted" | "rejected" | "skipped" | "dry_run"
    reason: str
    source: str = "ytdlp"
    source_url: str = ""
    output_path: str = ""
    width: int | None = None
    height: int | None = None
    codec_mode: str = ""
    license: str = ""
    attribution: str = ""


@dataclass
class PipelineReport:
    dry_run: bool = False
    requested_players: list[str] = field(default_factory=list)
    skipped_existing: list[dict[str, Any]] = field(default_factory=list)
    accepted: list[dict[str, Any]] = field(default_factory=list)
    rejected: list[dict[str, Any]] = field(default_factory=list)
    planned_queries: list[dict[str, Any]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    source_counts: dict[str, dict[str, int]] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _bump_source_count(report: PipelineReport, source: str, field_name: str) -> None:
    bucket = report.source_counts.setdefault(
        source, {"attempted": 0, "accepted": 0, "rejected": 0, "skipped": 0, "errors": 0}
    )
    bucket[field_name] = bucket.get(field_name, 0) + 1


def player_name_to_slug(name: str) -> str:
    """Normalizes a footballer name into a deterministic ASCII snake_case slug."""
    norm = normalize_player_name(name)
    if not norm:
        return ""
    slug = _NON_ALNUM_RE.sub("_", norm).strip("_")
    return re.sub(r"_+", "_", slug)


def clip_filename_for_slug(slug: str, index: int = 1) -> str:
    """Returns deterministic clip filename (`clip_<slug>.mp4` or `clip_<slug>_2.mp4`)."""
    clean_slug = player_name_to_slug(slug)
    if not clean_slug:
        raise ValueError(f"Cannot build clip filename from empty slug: {slug!r}")
    if index <= 1:
        return f"clip_{clean_slug}.mp4"
    return f"clip_{clean_slug}_{index}.mp4"


def parse_players_arg(raw_players: str | None) -> list[str]:
    """Parses comma/newline-separated footballer names and deduplicates canonically."""
    if not raw_players:
        return []
    tokens = [part.strip() for part in re.split(r"[,\n;]+", raw_players) if part.strip()]
    return dedupe_canonical_names(tokens)


def load_players_file(path: str) -> list[str]:
    """Loads footballer names from a text file (ignoring blank lines and `#` comments)."""
    names: list[str] = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            stripped = line.split("#", 1)[0].strip()
            if not stripped:
                continue
            for part in re.split(r"[,;]+", stripped):
                clean = strip_invisible_chars(part)
                if clean:
                    names.append(clean)
    return dedupe_canonical_names(names)


def load_manifest(manifest_path: str | None) -> dict[str, Any]:
    """Loads optional JSON manifest tracking fetched footballer b-roll clips."""
    if not manifest_path or not os.path.exists(manifest_path):
        return {"clips": {}}
    try:
        with open(manifest_path, encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict) and isinstance(data.get("clips"), dict):
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return {"clips": {}}


def save_manifest(manifest_path: str | None, manifest: dict[str, Any]) -> None:
    """Atomically writes the optional footballer b-roll manifest JSON."""
    if not manifest_path:
        return
    target_dir = os.path.dirname(os.path.abspath(manifest_path))
    os.makedirs(target_dir, exist_ok=True)
    tmp_path = None
    try:
        fd, tmp_path = tempfile.mkstemp(prefix=".broll_manifest_", suffix=".tmp", dir=target_dir)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(manifest, fh, indent=2, sort_keys=True)
            fh.write("\n")
        os.replace(tmp_path, manifest_path)
        tmp_path = None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def discover_existing_broll_slugs(
    broll_dir: str = BROLL_DIR,
    manifest_path: str | None = None,
) -> set[str]:
    """
    Scans `broll_dir` and optional manifest for existing clips and returns normalized
    slug keys (both snake_case and compact without underscores) for deduplication.
    """
    slugs: set[str] = set()
    if broll_dir and os.path.isdir(broll_dir):
        for fname in os.listdir(broll_dir):
            if fname.startswith("temp_") or not fname.lower().endswith((".mp4", ".mov", ".webm")):
                continue
            stem = os.path.splitext(fname)[0]
            if stem.lower().startswith("clip_"):
                stem = stem[5:]
            raw_slug = player_name_to_slug(stem)
            if not raw_slug:
                continue
            slugs.add(raw_slug)
            slugs.add(raw_slug.replace("_", ""))
            base_no_num = _TRAILING_DIGITS_RE.sub("", raw_slug).strip("_")
            if base_no_num:
                slugs.add(base_no_num)
                slugs.add(base_no_num.replace("_", ""))

    manifest = load_manifest(manifest_path)
    for clip_meta in manifest.get("clips", {}).values():
        if not isinstance(clip_meta, dict):
            continue
        for key in ("slug", "player"):
            val = clip_meta.get(key)
            if isinstance(val, str) and val.strip():
                s = player_name_to_slug(val)
                if s:
                    slugs.add(s)
                    slugs.add(s.replace("_", ""))

    return slugs


def has_existing_clip(player_name: str, existing_slugs: set[str]) -> bool:
    """Returns True if `player_name` already matches a clip slug in `existing_slugs`."""
    slug = player_name_to_slug(player_name)
    if not slug:
        return False
    compact = slug.replace("_", "")
    return slug in existing_slugs or compact in existing_slugs


def _load_csv_players_by_day(
    csv_path: str,
    day_col: str,
    player_col: str,
    *,
    first_row_only: bool = True,
) -> dict[int, list[str]]:
    """Indexes player names by integer `game_day` from a daily puzzle CSV."""
    if not os.path.exists(csv_path):
        return {}
    min_limit = min(sys.maxsize, 10 * 1024 * 1024)
    if csv.field_size_limit() < min_limit:
        csv.field_size_limit(min_limit)
    by_day: dict[int, list[str]] = {}
    with open(csv_path, newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            raw_day = row.get(day_col)
            raw_player = row.get(player_col)
            if not raw_day or not raw_player:
                continue
            try:
                day_num = int(str(raw_day).strip())
            except ValueError:
                continue
            if first_row_only and day_num in by_day:
                continue
            clean_name = strip_invisible_chars(raw_player)
            if clean_name:
                by_day.setdefault(day_num, []).append(clean_name)
    return by_day


def discover_scheduled_footballers(
    *,
    base_dir: str = BASE_DIR,
    broll_dir: str = BROLL_DIR,
    manifest_path: str | None = None,
    reference_date: datetime.date | None = None,
    days_back: int = 2,
    days_ahead: int = 14,
    include_existing: bool = False,
    games_json_path: str | None = None,
    ledger_path: str | None = None,
) -> list[str]:
    """
    Discovers upcoming and recent featured footballers from the repository's daily
    puzzle CSVs and contextual schedule ledger, prioritizing today/upcoming dates
    first and excluding players who already have clips in `broll_dir`.
    """
    ref_date = reference_date or datetime.datetime.now(datetime.UTC).date()
    effective_games_json = games_json_path or os.path.join(base_dir, "games.json")
    if not os.path.exists(effective_games_json):
        effective_games_json = DEFAULT_GAMES_JSON_PATH
    effective_ledger_path = ledger_path or os.path.join(
        base_dir, "data", "puzzle_schedule_ledger.json"
    )
    if not os.path.exists(effective_ledger_path):
        effective_ledger_path = DEFAULT_SCHEDULE_LEDGER_PATH

    schedule_ledger = load_schedule_ledger(effective_ledger_path)

    # Order offsets: today (0), upcoming (+1..+days_ahead), then recent (-1..-days_back)
    offsets = [0, *range(1, max(0, days_ahead) + 1), *range(-1, -max(0, days_back) - 1, -1)]

    # Preload CSV day maps once
    loaded_specs: list[tuple[dict[str, Any], dict[int, list[str]]]] = []
    for spec in DAILY_PLAYER_CSV_SPECS:
        csv_path = os.path.join(base_dir, spec["csv_file"])
        day_map = _load_csv_players_by_day(
            csv_path,
            spec["day_col"],
            spec["player_col"],
            first_row_only=bool(spec.get("first_row_only", True)),
        )
        if day_map:
            loaded_specs.append((spec, day_map))

    discovered: list[str] = []
    for offset in offsets:
        target_date = ref_date + datetime.timedelta(days=offset)
        for spec, day_map in loaded_specs:
            _, content_id = resolve_game_puzzle_ids(
                spec["game_id"],
                target_date=target_date,
                games_json_path=effective_games_json,
                schedule_ledger=schedule_ledger,
            )
            if content_id is None:
                continue
            players_for_day = day_map.get(content_id)
            if players_for_day:
                discovered.extend(players_for_day)

    deduped = dedupe_canonical_names(discovered)
    if include_existing:
        return deduped

    existing_slugs = discover_existing_broll_slugs(broll_dir=broll_dir, manifest_path=manifest_path)
    return [name for name in deduped if not has_existing_clip(name, existing_slugs)]


def build_footballer_search_queries(player_name: str) -> list[str]:
    """Constructs clean 9:16 portrait search queries targeting raw, watermark-free footage."""
    clean = strip_invisible_chars(player_name)
    if not clean:
        return []
    return [
        f"{clean} football skills vertical 9:16 no watermark clean",
        f"{clean} football training highlights vertical raw no text",
        f"{clean} matchday warm up pitch vertical HD",
    ]


def _extract_host(url: str) -> str:
    if not url:
        return ""
    try:
        return (urlparse(url).hostname or "").lower().removeprefix("www.")
    except ValueError:
        return ""


def evaluate_candidate_metadata(entry: dict[str, Any]) -> tuple[bool, str]:
    """
    Pre-download metadata/source filter that rejects watermarked domains, reposts,
    CapCut templates, text/caption edits, invalid durations, and non-9:16 or
    sub-720x1280 candidates. Returns `(is_accepted, reason)`.
    """
    if not isinstance(entry, dict):
        return (False, "invalid candidate metadata")

    url = str(entry.get("webpage_url") or entry.get("url") or "").strip()
    host = _extract_host(url)
    for blocked in BLOCKED_DOMAINS:
        if host == blocked or host.endswith(f".{blocked}"):
            return (False, f"blocked watermarked domain ({host})")

    extractor = str(entry.get("extractor") or entry.get("extractor_key") or "").strip().lower()
    for blocked_ext in BLOCKED_EXTRACTORS:
        if blocked_ext in extractor:
            return (False, f"blocked watermarked extractor ({extractor})")

    title = str(entry.get("title") or "")
    description = str(entry.get("description") or "")
    uploader = str(entry.get("uploader") or entry.get("channel") or "")
    raw_tags = entry.get("tags") or []
    tags_str = " ".join(str(t) for t in raw_tags) if isinstance(raw_tags, list) else str(raw_tags)

    combined_text = "\n".join((title, description, uploader, tags_str, url))
    for label, pattern in WATERMARK_METADATA_PATTERNS:
        if pattern.search(combined_text):
            return (False, f"watermark/overlay metadata match ({label})")

    is_off_brand, off_brand_reason = is_off_brand_broll_text(combined_text)
    if is_off_brand:
        return (False, off_brand_reason)

    duration = entry.get("duration")
    if duration is not None:
        try:
            dur_val = float(duration)
        except (TypeError, ValueError):
            dur_val = -1.0
        if dur_val < MIN_CLIP_DURATION_SEC:
            return (False, f"duration {dur_val:.1f}s below minimum {MIN_CLIP_DURATION_SEC:.0f}s")
        if dur_val > MAX_SOURCE_DURATION_SEC:
            return (
                False,
                f"duration {dur_val:.1f}s exceeds maximum {MAX_SOURCE_DURATION_SEC:.0f}s",
            )

    width = entry.get("width")
    height = entry.get("height")
    if width is not None and height is not None:
        try:
            w_int, h_int = int(width), int(height)
        except (TypeError, ValueError):
            return (False, f"invalid metadata dimensions ({width}x{height})")
        ok_dims, reason = validate_broll_dimensions(
            w_int,
            h_int,
            min_width=PREFERRED_BROLL_WIDTH,
            min_height=PREFERRED_BROLL_HEIGHT,
            aspect_tolerance=ASPECT_RATIO_TOLERANCE,
        )
        if not ok_dims:
            return (False, f"metadata dimension check failed: {reason}")

    return (True, "ok")


def _to_luma_grid(frame: Any) -> list[list[float]]:
    """
    Converts a 2D grayscale or 3D RGB/BGR frame (NumPy ndarray or nested Python list)
    into a 2D list of float luminance values in [0.0, 255.0].
    """
    if hasattr(frame, "tolist"):
        frame = frame.tolist()
    if not isinstance(frame, (list, tuple)) or not frame:
        return []
    first_row = frame[0]
    if not isinstance(first_row, (list, tuple)) or not first_row:
        return []
    first_pixel = first_row[0]

    grid: list[list[float]] = []
    if isinstance(first_pixel, (list, tuple)):
        # 3-channel (RGB or BGR): average/luma approximation
        for row in frame:
            luma_row: list[float] = []
            for px in row:
                if len(px) >= 3:
                    luma_row.append((float(px[0]) + float(px[1]) + float(px[2])) / 3.0)
                else:
                    luma_row.append(float(px[0]))
            grid.append(luma_row)
    else:
        for row in frame:
            grid.append([float(px) for px in row])
    return grid


def _region_stats(
    grid: list[list[float]], y0: int, y1: int, x0: int, x1: int
) -> tuple[float, float, float]:
    """Returns (mean, std, p95_approx_max) for the rectangular slice [y0:y1, x0:x1]."""
    vals: list[float] = []
    for y in range(max(0, y0), min(len(grid), y1)):
        row = grid[y]
        vals.extend(row[max(0, x0) : min(len(row), x1)])
    if not vals:
        return (0.0, 0.0, 0.0)
    n = len(vals)
    mean = sum(vals) / n
    var = sum((v - mean) ** 2 for v in vals) / n
    vals_sorted = sorted(vals)
    p95 = vals_sorted[min(n - 1, int(0.95 * (n - 1)))]
    return (mean, math.sqrt(var), p95)


def detect_letterbox_or_pillarbox(luma_grid: list[list[float]]) -> tuple[bool, str]:
    """
    Detects top/bottom letterboxing or left/right pillarboxing black bars in a
    single grayscale luma frame. Returns `(has_bars, reason)`.
    """
    h = len(luma_grid)
    w = len(luma_grid[0]) if h else 0
    if h < 16 or w < 16:
        return (False, "ok")

    band_h = max(2, int(round(h * 0.08)))
    band_w = max(2, int(round(w * 0.08)))

    center_mean, _, _ = _region_stats(
        luma_grid, int(h * 0.2), int(h * 0.8), int(w * 0.2), int(w * 0.8)
    )
    if center_mean < 25.0:
        return (False, "ok")

    top_mean, top_std, top_p95 = _region_stats(luma_grid, 0, band_h, 0, w)
    bot_mean, bot_std, bot_p95 = _region_stats(luma_grid, h - band_h, h, 0, w)
    if (
        top_mean < 16.0
        and bot_mean < 16.0
        and top_p95 < 28.0
        and bot_p95 < 28.0
        and top_std < 10.0
        and bot_std < 10.0
    ):
        return (True, "letterboxing black bars detected")

    left_mean, left_std, left_p95 = _region_stats(luma_grid, 0, h, 0, band_w)
    right_mean, right_std, right_p95 = _region_stats(luma_grid, 0, h, w - band_w, w)
    if (
        left_mean < 16.0
        and right_mean < 16.0
        and left_p95 < 28.0
        and right_p95 < 28.0
        and left_std < 10.0
        and right_std < 10.0
    ):
        return (True, "pillarboxing black bars detected")

    return (False, "ok")


def _region_temporal_diff(
    grids: Sequence[list[list[float]]], y0: int, y1: int, x0: int, x1: int
) -> float:
    """Computes average absolute frame-to-frame luminance difference in a region."""
    if len(grids) < 2:
        return 0.0
    total_diff = 0.0
    pairs = 0
    for idx in range(len(grids) - 1):
        g1 = grids[idx]
        g2 = grids[idx + 1]
        acc = 0.0
        count = 0
        for y in range(y0, y1):
            r1 = g1[y]
            r2 = g2[y]
            for x in range(x0, x1):
                acc += abs(r1[x] - r2[x])
                count += 1
        if count > 0:
            total_diff += acc / count
            pairs += 1
    return total_diff / pairs if pairs else 0.0


def detect_static_corner_watermark(grids: Sequence[list[list[float]]]) -> tuple[bool, str]:
    """
    Detects a static high-contrast watermark/logo overlay pinned in any of the 4
    corners while the central video content is moving. Returns `(has_watermark, reason)`.
    """
    if len(grids) < 2:
        return (False, "ok")

    h = len(grids[0])
    w = len(grids[0][0]) if h else 0
    if h < 20 or w < 20:
        return (False, "ok")

    cy0, cy1 = int(h * 0.25), int(h * 0.75)
    cx0, cx1 = int(w * 0.25), int(w * 0.75)
    center_motion = _region_temporal_diff(grids, cy0, cy1, cx0, cx1)
    if center_motion < 8.0:
        # Center isn't moving enough to distinguish a static logo from a static background
        return (False, "ok")

    roi_h = max(4, int(round(h * 0.14)))
    roi_w = max(4, int(round(w * 0.22)))
    corners = (
        ("top-left", 0, roi_h, 0, roi_w),
        ("top-right", 0, roi_h, w - roi_w, w),
        ("bottom-left", h - roi_h, h, 0, roi_w),
        ("bottom-right", h - roi_h, h, w - roi_w, w),
    )

    for corner_name, y0, y1, x0, x1 in corners:
        # Check average spatial contrast in this corner
        stds = [_region_stats(g, y0, y1, x0, x1)[1] for g in grids]
        mean_std = sum(stds) / len(stds)
        if mean_std < 22.0:
            continue

        # Check temporal stability of pixels in this corner
        corner_motion = _region_temporal_diff(grids, y0, y1, x0, x1)
        if corner_motion <= 4.0 and corner_motion <= center_motion * 0.35:
            return (
                True,
                f"static corner watermark/logo overlay detected ({corner_name})",
            )

        # Also check if a subset of bright/high-contrast pixels stays locked across all frames
        # (catches semi-transparent or small text watermarks over a moving corner background).
        high_contrast_pixels = 0
        stable_high_contrast = 0
        for y in range(y0, y1):
            for x in range(x0, x1):
                series = [g[y][x] for g in grids]
                p_min, p_max = min(series), max(series)
                p_mean = sum(series) / len(series)
                if p_mean >= 200.0 or p_mean <= 25.0:
                    high_contrast_pixels += 1
                    if (p_max - p_min) <= 10.0:
                        stable_high_contrast += 1

        roi_area = max(1, (y1 - y0) * (x1 - x0))
        if (
            high_contrast_pixels >= max(4, int(roi_area * 0.08))
            and (stable_high_contrast / high_contrast_pixels) >= 0.85
            and corner_motion <= center_motion * 0.65
        ):
            return (
                True,
                f"static corner watermark/logo overlay detected ({corner_name})",
            )

    return (False, "ok")


def analyze_sampled_frames(frames: Sequence[Any]) -> tuple[bool, str]:
    """
    Validates a sequence of sampled frames for stream health, letterboxing/pillarboxing,
    blank/frozen content, and static corner watermark overlays.
    Returns `(is_clean, reason)`.
    """
    if not frames or len(frames) < 2:
        return (False, "corrupt or unreadable video stream (fewer than 2 decodable frames)")

    grids: list[list[list[float]]] = []
    expected_shape: tuple[int, int] | None = None
    for frame in frames:
        grid = _to_luma_grid(frame)
        if not grid or not grid[0]:
            return (False, "corrupt or empty video frame")
        shape = (len(grid), len(grid[0]))
        if expected_shape is None:
            expected_shape = shape
        elif shape != expected_shape:
            return (False, "inconsistent frame dimensions across stream")
        grids.append(grid)

    assert expected_shape is not None
    h, w = expected_shape

    # Check for blank/all-black stream
    frame_means = [_region_stats(g, 0, h, 0, w)[0] for g in grids]
    if max(frame_means) < 10.0:
        return (False, "blank or black video frames")

    # Check for completely frozen / still-image stream
    full_motion = _region_temporal_diff(grids, 0, h, 0, w)
    if full_motion < 0.8:
        return (False, "static or frozen video stream")

    # Check letterboxing / pillarboxing (reject if majority of sampled frames show black bars)
    bar_reasons: list[str] = []
    for g in grids:
        has_bars, reason = detect_letterbox_or_pillarbox(g)
        if has_bars:
            bar_reasons.append(reason)
    if len(bar_reasons) >= max(1, (len(grids) + 1) // 2):
        return (False, bar_reasons[0])

    # Check for static corner watermark / logo overlays
    has_watermark, wm_reason = detect_static_corner_watermark(grids)
    if has_watermark:
        return (False, wm_reason)

    return (True, "ok")


def sample_video_frames_cv2(
    video_path: str,
    num_samples: int = 5,
    analysis_width: int = 180,
    analysis_height: int = 320,
) -> list[Any] | None:
    """Samples evenly spaced resized frames via OpenCV if installed, else returns None."""
    try:
        import cv2
    except ImportError:
        return None

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return []
    try:
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if total_frames <= 0:
            frames: list[Any] = []
            while len(frames) < num_samples:
                ok, frame = cap.read()
                if not ok or frame is None:
                    break
                small = cv2.resize(frame, (analysis_width, analysis_height))
                gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
                frames.append(gray)
            return frames

        indices = [
            min(total_frames - 1, max(0, int(round(total_frames * frac))))
            for frac in (0.12, 0.30, 0.50, 0.70, 0.88)[:num_samples]
        ]
        frames = []
        for idx in indices:
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, frame = cap.read()
            if not ok or frame is None:
                continue
            small = cv2.resize(frame, (analysis_width, analysis_height))
            gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
            frames.append(gray)
        return frames
    finally:
        cap.release()


def sample_video_frames_ffmpeg(
    video_path: str,
    *,
    num_samples: int = 5,
    analysis_width: int = 180,
    analysis_height: int = 320,
    ffmpeg_exe: str | None = None,
) -> list[list[list[float]]]:
    """Samples grayscale frames via FFmpeg rawvideo pipe (no OpenCV/Pillow required)."""
    exe = ffmpeg_exe or get_ffmpeg_exe()
    cmd = [
        exe,
        "-v",
        "error",
        "-i",
        video_path,
        "-vf",
        f"fps=1,scale={analysis_width}:{analysis_height}",
        "-frames:v",
        str(num_samples),
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "-",
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, timeout=20, check=False)
    except (OSError, subprocess.SubprocessError):
        return []
    if res.returncode != 0 or not res.stdout:
        return []

    frame_bytes = analysis_width * analysis_height
    raw = res.stdout
    count = len(raw) // frame_bytes
    grids: list[list[list[float]]] = []
    for i in range(count):
        chunk = raw[i * frame_bytes : (i + 1) * frame_bytes]
        grid = [
            [float(b) for b in chunk[y * analysis_width : (y + 1) * analysis_width]]
            for y in range(analysis_height)
        ]
        grids.append(grid)
    return grids


def inspect_video_frames(
    video_path: str,
    *,
    num_samples: int = 5,
    ffmpeg_exe: str | None = None,
) -> tuple[bool, str]:
    """Samples frames from `video_path` (OpenCV or FFmpeg fallback) and runs quality analysis."""
    frames = sample_video_frames_cv2(video_path, num_samples=num_samples)
    if frames is None:
        frames = sample_video_frames_ffmpeg(
            video_path, num_samples=num_samples, ffmpeg_exe=ffmpeg_exe
        )
    return analyze_sampled_frames(frames)


def probe_video_stream(video_path: str) -> dict[str, Any]:
    """
    Probes video stream metadata (`width`, `height`, `codec_name`, `duration`) via
    `scripts.broll_ffmpeg.probe_video_stream`.
    """
    return _probe_video_stream(video_path)


def is_h264_mp4(video_path: str, codec_name: str | None = None) -> bool:
    """Returns True when the input is an MP4 container with an H.264/AVC video stream."""
    return _is_h264_mp4(video_path, codec_name)


def build_trim_ffmpeg_cmd(
    input_path: str,
    output_path: str,
    max_duration_sec: float = DEFAULT_MAX_DURATION_SEC,
    *,
    stream_copy: bool = False,
    ffmpeg_exe: str | None = None,
    crf: int = 20,
    preset: str = "fast",
) -> list[str]:
    """
    Builds an FFmpeg command that strips audio, trims cleanly to `max_duration_sec`,
    and writes a `+faststart` H.264 MP4 via `scripts.broll_ffmpeg.build_trim_ffmpeg_cmd`.
    """
    exe = ffmpeg_exe or get_ffmpeg_exe()
    return _build_trim_ffmpeg_cmd(
        input_path,
        output_path,
        max_duration_sec=max_duration_sec,
        stream_copy=stream_copy,
        ffmpeg_exe=exe,
        crf=crf,
        preset=preset,
    )


def trim_and_encode_clip(
    input_path: str,
    output_path: str,
    *,
    max_duration_sec: float = DEFAULT_MAX_DURATION_SEC,
    codec_name: str = "",
    ffmpeg_exe: str | None = None,
    min_output_bytes: int = MIN_OUTPUT_BYTES,
) -> tuple[bool, str, str]:
    """
    Trims and encodes `input_path` to `output_path` atomically via
    `scripts.broll_ffmpeg.trim_and_encode_atomic`, enforcing `min_output_bytes`.
    Returns `(success, codec_mode, reason)`.
    """

    def _validate_min_output_bytes(path: str) -> tuple[bool, str]:
        size = os.path.getsize(path) if os.path.exists(path) else 0
        if size >= min_output_bytes:
            return (True, "ok")
        return (False, f"output too small ({size} bytes < {min_output_bytes})")

    exe = ffmpeg_exe or get_ffmpeg_exe()
    return _trim_and_encode_atomic(
        input_path,
        output_path,
        max_duration_sec=max_duration_sec,
        codec_name=codec_name,
        ffmpeg_exe=exe,
        output_validator=_validate_min_output_bytes,
    )


def resolve_cookies_file(cookies_file: str | None = None) -> str | None:
    """Resolves an optional yt-dlp cookies file path from explicit arg or YTDLP_COOKIES_FILE."""
    candidate = cookies_file if cookies_file is not None else os.environ.get(YTDLP_COOKIES_ENV_VAR)
    if not candidate:
        return None
    cleaned = str(candidate).strip()
    return cleaned or None


def redact_sensitive_text(
    text: str, *, cookies_file: str | None = None, secrets: Sequence[str] = ()
) -> str:
    """Redacts cookie file paths, API keys, and credential headers from logs and audit artifacts."""
    if not text:
        return ""
    sanitized = str(text)
    if cookies_file:
        candidates = {cookies_file, os.path.abspath(cookies_file)}
        basename = os.path.basename(cookies_file)
        if basename and len(basename) >= 4:
            candidates.add(basename)
        for secret_ref in sorted(candidates, key=len, reverse=True):
            if secret_ref:
                sanitized = sanitized.replace(secret_ref, "[REDACTED_COOKIES_PATH]")
    env_secrets = [
        os.environ.get("PEXELS_API_KEY", "").strip(),
        os.environ.get("PIXABAY_API_KEY", "").strip(),
        *[str(s).strip() for s in secrets if s],
    ]
    for secret_val in sorted({s for s in env_secrets if len(s) >= 4}, key=len, reverse=True):
        sanitized = sanitized.replace(secret_val, "[REDACTED_KEY]")
    sanitized = _COOKIES_CLI_ARG_RE.sub(r"\1[REDACTED_COOKIES_PATH]", sanitized)
    sanitized = _COOKIE_PATH_RE.sub("[REDACTED_COOKIES_PATH]", sanitized)
    sanitized = _SENSITIVE_KEY_PARAM_RE.sub(r"\1[REDACTED_KEY]", sanitized)
    sanitized = _SENSITIVE_HEADER_RE.sub(r"\1: [REDACTED]", sanitized)
    collapsed = " | ".join(line.strip() for line in sanitized.splitlines() if line.strip())
    if len(collapsed) > 400:
        return collapsed[:397] + "..."
    return collapsed


def is_ytdlp_blocking_error(message: str) -> bool:
    """Returns True if an error message indicates YouTube bot-check or HTTP 403/429 blocking."""
    if not message:
        return False
    return any(pattern.search(message) for pattern in YTDLP_BLOCKING_ERROR_PATTERNS)


def _summarize_ytdlp_stderr(stderr: str | None, *, cookies_file: str | None = None) -> str:
    """Extracts and redacts the most informative lines from yt-dlp stderr."""
    raw = (stderr or "").strip()
    if not raw:
        return "no stderr output"
    lines = [line.strip() for line in raw.splitlines() if line.strip()]
    error_lines = [
        line for line in lines if "error" in line.lower() or is_ytdlp_blocking_error(line)
    ]
    selected = error_lines[-3:] if error_lines else lines[-3:]
    return redact_sensitive_text("\n".join(selected), cookies_file=cookies_file)


def search_ytdlp_candidates(
    query: str,
    *,
    max_results: int = 6,
    ytdlp_exe: str = "yt-dlp",
    cookies_file: str | None = None,
    errors: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Queries `yt-dlp` in metadata-only (`--dump-json`) mode for a search query."""
    effective_cookies = resolve_cookies_file(cookies_file)
    cmd = [
        ytdlp_exe,
        f"ytsearch{max_results}:{query}",
        "--dump-json",
        "--skip-download",
        "--no-playlist",
        "--no-warnings",
        "--ignore-errors",
    ]
    if effective_cookies:
        cmd.extend(["--cookies", effective_cookies])

    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60, check=False)
    candidates: list[dict[str, Any]] = []
    for line in (res.stdout or "").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
            if isinstance(obj, dict):
                candidates.append(obj)
        except json.JSONDecodeError:
            continue

    stderr_text = (res.stderr or "").strip()
    has_blocking_stderr = bool(stderr_text and is_ytdlp_blocking_error(stderr_text))
    if res.returncode != 0 or (not candidates and has_blocking_stderr):
        detail = _summarize_ytdlp_stderr(stderr_text, cookies_file=effective_cookies)
        if errors is not None:
            errors.append(f"yt-dlp search failed (rc={res.returncode}) for {query!r}: {detail}")
    return candidates


def download_candidate_video(
    url: str,
    temp_dir: str,
    *,
    ytdlp_exe: str = "yt-dlp",
    cookies_file: str | None = None,
    errors: list[str] | None = None,
) -> str | None:
    """Downloads a single candidate video into `temp_dir` using portrait HD format selection."""
    effective_cookies = resolve_cookies_file(cookies_file)
    out_template = os.path.join(temp_dir, "candidate_%(id)s.%(ext)s")
    cmd = [
        ytdlp_exe,
        url,
        "-o",
        out_template,
        "-f",
        YTDLP_PORTRAIT_HD_FORMAT,
        "--no-playlist",
        "--no-warnings",
    ]
    if effective_cookies:
        cmd.extend(["--cookies", effective_cookies])

    res = subprocess.run(cmd, capture_output=True, text=True, timeout=180, check=False)
    if res.returncode != 0:
        detail = _summarize_ytdlp_stderr(res.stderr, cookies_file=effective_cookies)
        if errors is not None:
            errors.append(f"yt-dlp download failed (rc={res.returncode}) for {url}: {detail}")
        return None
    for fname in sorted(os.listdir(temp_dir)):
        if fname.startswith("candidate_") and fname.lower().endswith(
            (".mp4", ".mov", ".webm", ".mkv")
        ):
            return os.path.join(temp_dir, fname)
    return None


def _next_available_clip_path(broll_dir: str, slug: str) -> str:
    """Finds the next non-colliding `clip_<slug>.mp4` (or `_2.mp4`, ...) path."""
    idx = 1
    while True:
        candidate = os.path.join(broll_dir, clip_filename_for_slug(slug, index=idx))
        if not os.path.exists(candidate):
            return candidate
        idx += 1


def _strip_html_tags(raw: str) -> str:
    return re.sub(r"<[^>]+>", "", str(raw or "")).strip()


def is_allowed_wikimedia_license(license_short: str, license_url: str = "") -> tuple[bool, str]:
    """
    Validates that a Wikimedia Commons asset carries a CC0 / Public Domain or
    commercial-safe CC-BY license (rejecting NC, ND, or unknown licenses).
    """
    combined = f"{license_short} {license_url}".strip().lower()
    if not combined:
        return (False, "missing license metadata")
    if any(
        bad in combined for bad in ("-nc", "nc-", "noncommercial", "non-commercial", "-nd", "nd-")
    ):
        return (False, f"non-commercial or no-derivatives license ({license_short})")
    if any(ok in combined for ok in ("cc0", "public domain", "pd-", "cc-zero", "pdm")):
        return (True, "CC0/Public Domain")
    if re.search(r"\bcc[\s_-]*by\b", combined):
        return (True, license_short or "CC-BY")
    return (False, f"unsupported license ({license_short})")


def search_pexels_candidates(
    query: str,
    *,
    api_key: str | None = None,
    per_page: int = 12,
    errors: list[str] | None = None,
) -> list[dict[str, Any]]:
    """
    Queries Pexels Video API (reusing `scripts.fetch_broll.select_pexels_video_file`)
    for vertical 9:16 >=720x1280 football clips. Gracefully returns `[]` when key is unset.
    """
    is_off_brand_q, _ = is_off_brand_broll_text(query)
    if is_off_brand_q:
        return []
    resolved_key = (api_key or os.environ.get("PEXELS_API_KEY") or "").strip()
    if not resolved_key:
        return []

    params = urllib.parse.urlencode(
        {"query": query, "orientation": "portrait", "per_page": max(4, per_page)}
    )
    url = f"{PEXELS_VIDEO_SEARCH_URL}?{params}"
    try:
        payload = _fetch_json(url, headers={"Authorization": resolved_key})
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        if errors is not None:
            errors.append(
                f"pexels search failed for {query!r}: "
                f"{redact_sensitive_text(str(exc), secrets=[resolved_key])}"
            )
        return []

    videos = payload.get("videos") if isinstance(payload, dict) else []
    candidates: list[dict[str, Any]] = []
    for video in videos or []:
        if not isinstance(video, dict):
            continue
        is_off_brand_meta, _ = is_off_brand_broll_clip("", metadata=video)
        if is_off_brand_meta:
            continue
        selected = select_pexels_video_file(video.get("video_files"))
        if not selected:
            continue
        vid_id = str(video.get("id") or "")
        if not vid_id:
            continue
        author = ""
        if isinstance(video.get("user"), dict):
            author = str(video["user"].get("name") or "")
        candidates.append(
            {
                "source": "pexels",
                "media_type": "video",
                "slug": f"pexels_{player_name_to_slug(vid_id)}",
                "label": f"Pexels {vid_id}",
                "download_url": str(selected["link"]),
                "source_url": str(video.get("url") or selected["link"]),
                "width": int(selected["width"]),
                "height": int(selected["height"]),
                "license": "Pexels License (Free Commercial)",
                "attribution": author or "Pexels Creator",
                "metadata": video,
            }
        )
    return candidates


def search_pixabay_candidates(
    query: str,
    *,
    api_key: str | None = None,
    per_page: int = 12,
    errors: list[str] | None = None,
) -> list[dict[str, Any]]:
    """
    Queries Pixabay Video API (reusing `scripts.fetch_broll.select_pixabay_video_stream`)
    for vertical 9:16 >=720x1280 football clips. Gracefully returns `[]` when key is unset.
    """
    is_off_brand_q, _ = is_off_brand_broll_text(query)
    if is_off_brand_q:
        return []
    resolved_key = (api_key or os.environ.get("PIXABAY_API_KEY") or "").strip()
    if not resolved_key:
        return []

    params = urllib.parse.urlencode(
        {
            "key": resolved_key,
            "q": query,
            "per_page": max(4, per_page),
            "safesearch": "true",
        }
    )
    url = f"{PIXABAY_VIDEO_SEARCH_URL}?{params}"
    try:
        payload = _fetch_json(url)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        if errors is not None:
            errors.append(
                f"pixabay search failed for {query!r}: "
                f"{redact_sensitive_text(str(exc), secrets=[resolved_key])}"
            )
        return []

    hits = payload.get("hits") if isinstance(payload, dict) else []
    candidates: list[dict[str, Any]] = []
    for hit in hits or []:
        if not isinstance(hit, dict):
            continue
        is_off_brand_meta, _ = is_off_brand_broll_clip("", metadata=hit)
        if is_off_brand_meta:
            continue
        selected = select_pixabay_video_stream(hit.get("videos"))
        if not selected:
            continue
        vid_id = str(hit.get("id") or "")
        if not vid_id:
            continue
        candidates.append(
            {
                "source": "pixabay",
                "media_type": "video",
                "slug": f"pixabay_{player_name_to_slug(vid_id)}",
                "label": f"Pixabay {vid_id}",
                "download_url": str(selected["url"]),
                "source_url": str(hit.get("pageURL") or selected["url"]),
                "width": int(selected["width"]),
                "height": int(selected["height"]),
                "license": "Pixabay Content License (Royalty-Free)",
                "attribution": str(hit.get("user") or "Pixabay Creator"),
                "metadata": hit,
            }
        )
    return candidates


def search_wikimedia_candidates(
    query: str,
    *,
    limit: int = 8,
    errors: list[str] | None = None,
) -> list[dict[str, Any]]:
    """
    Searches Wikimedia Commons for CC0/CC-BY vertical 9:16 HD football videos and
    high-resolution portrait stills (for smooth Ken Burns 9:16 motion conversion).
    """
    is_off_brand_q, _ = is_off_brand_broll_text(query)
    if is_off_brand_q:
        return []

    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrlimit": str(max(limit * 3, 12)),
            "gsrsearch": query,
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
        }
    )
    url = f"{WIKIMEDIA_COMMONS_API_URL}?{params}"
    try:
        payload = _fetch_json(url)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        if errors is not None:
            errors.append(
                f"wikimedia search failed for {query!r}: {redact_sensitive_text(str(exc))}"
            )
        return []

    pages = (payload.get("query") or {}).get("pages") if isinstance(payload, dict) else {}
    if not isinstance(pages, dict):
        return []

    candidates: list[dict[str, Any]] = []
    for page in pages.values():
        if not isinstance(page, dict):
            continue
        title = str(page.get("title") or "")
        ii_list = page.get("imageinfo") or []
        if not ii_list or not isinstance(ii_list[0], dict):
            continue
        info = ii_list[0]
        mime = str(info.get("mime") or "").lower()
        download_url = str(info.get("url") or "").strip()
        if not download_url:
            continue

        extmeta = info.get("extmetadata") or {}
        lic_short = _strip_html_tags((extmeta.get("LicenseShortName") or {}).get("value", ""))
        lic_url = _strip_html_tags((extmeta.get("LicenseUrl") or {}).get("value", ""))
        ok_lic, _ = is_allowed_wikimedia_license(lic_short, lic_url)
        if not ok_lic:
            continue

        desc = _strip_html_tags((extmeta.get("ImageDescription") or {}).get("value", ""))
        artist = _strip_html_tags((extmeta.get("Artist") or {}).get("value", ""))
        credit = _strip_html_tags((extmeta.get("Credit") or {}).get("value", ""))
        attribution = artist or credit or "Wikimedia Commons"

        is_off_brand_meta, _ = is_off_brand_broll_clip(
            title, metadata={"title": title, "description": desc, "url": download_url}
        )
        if is_off_brand_meta:
            continue

        try:
            w = int(info.get("width") or 0)
            h = int(info.get("height") or 0)
        except (TypeError, ValueError):
            continue

        clean_title = re.sub(r"^File:", "", title, flags=re.IGNORECASE)
        stem = player_name_to_slug(os.path.splitext(clean_title)[0])[:48]
        if not stem:
            continue

        if any(mime.startswith(m) for m in WIKIMEDIA_VIDEO_MIMES):
            ok_dims, _ = validate_broll_dimensions(
                w,
                h,
                min_width=PREFERRED_BROLL_WIDTH,
                min_height=PREFERRED_BROLL_HEIGHT,
                aspect_tolerance=ASPECT_RATIO_TOLERANCE,
            )
            if not ok_dims:
                continue
            media_type = "video"
        elif any(mime.startswith(m) for m in WIKIMEDIA_IMAGE_MIMES):
            # Require high-resolution portrait still suitable for 9:16 HD Ken Burns crop
            if h <= w or w < PREFERRED_BROLL_WIDTH or h < 1000:
                continue
            media_type = "image"
        else:
            continue

        candidates.append(
            {
                "source": "wikimedia",
                "media_type": media_type,
                "slug": f"wikimedia_{stem}",
                "label": clean_title,
                "download_url": download_url,
                "source_url": str(info.get("descriptionurl") or download_url),
                "width": w,
                "height": h,
                "license": lic_short or "CC-BY",
                "license_url": lic_url,
                "attribution": attribution,
                "metadata": {"title": clean_title, "description": desc},
            }
        )

    # Prefer native vertical videos ahead of portrait Ken Burns stills
    candidates.sort(
        key=lambda c: (0 if c["media_type"] == "video" else 1, -(c["width"] * c["height"]))
    )
    return candidates


def _ingest_multi_source_candidate(
    cand: dict[str, Any],
    *,
    broll_dir: str,
    existing_slugs: set[str],
    manifest: dict[str, Any],
    report: PipelineReport,
    max_duration_sec: float,
    ffmpeg_exe: str | None = None,
) -> bool:
    """
    Downloads (or Ken Burns renders) a Pexels/Pixabay/Wikimedia candidate, applies
    strict 9:16 HD + off-brand + frame-level inspection, trims to H.264 yuv420p,
    and records audit & attribution metadata.
    """
    src = cand["source"]
    slug = cand["slug"]
    label = cand.get("label", slug)
    source_url = cand.get("source_url", "")

    if slug in existing_slugs or slug.replace("_", "") in existing_slugs:
        _bump_source_count(report, src, "skipped")
        return False

    is_off_brand, ob_reason = is_off_brand_broll_clip(slug, metadata=cand.get("metadata"))
    if is_off_brand:
        _bump_source_count(report, src, "rejected")
        report.rejected.append(
            asdict(
                ClipAuditEntry(
                    player=label,
                    slug=slug,
                    status="rejected",
                    reason=ob_reason,
                    source=src,
                    source_url=source_url,
                )
            )
        )
        return False

    _bump_source_count(report, src, "attempted")
    tmp_dir = tempfile.mkdtemp(prefix=f"footy_{src}_{slug[:24]}_")
    try:
        ext = ".jpg" if cand.get("media_type") == "image" else ".mp4"
        raw_path = os.path.join(tmp_dir, f"raw_{slug[:24]}{ext}")
        try:
            _download_http_stream(cand["download_url"], raw_path)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            _bump_source_count(report, src, "errors")
            report.errors.append(
                f"{src} download failed for {label}: {redact_sensitive_text(str(exc))}"
            )
            return False

        if cand.get("media_type") == "image":
            rendered_path = os.path.join(tmp_dir, f"kb_{slug[:24]}.mp4")
            ok_kb, _kb_mode, kb_reason = render_ken_burns_portrait_clip(
                raw_path,
                rendered_path,
                duration_sec=min(max_duration_sec, 6.0),
                ffmpeg_exe=ffmpeg_exe,
            )
            if not ok_kb:
                _bump_source_count(report, src, "rejected")
                report.rejected.append(
                    asdict(
                        ClipAuditEntry(
                            player=label,
                            slug=slug,
                            status="rejected",
                            reason=f"ken burns conversion failed: {kb_reason}",
                            source=src,
                            source_url=source_url,
                        )
                    )
                )
                return False
            video_input = rendered_path
        else:
            video_input = raw_path

        stream_info = probe_video_stream(video_input)
        w, h = stream_info.get("width"), stream_info.get("height")
        ok_dims, dims_reason = validate_broll_dimensions(
            w,
            h,
            min_width=PREFERRED_BROLL_WIDTH,
            min_height=PREFERRED_BROLL_HEIGHT,
            aspect_tolerance=ASPECT_RATIO_TOLERANCE,
        )
        if not ok_dims:
            _bump_source_count(report, src, "rejected")
            report.rejected.append(
                asdict(
                    ClipAuditEntry(
                        player=label,
                        slug=slug,
                        status="rejected",
                        reason=f"post-download dimension check failed: {dims_reason}",
                        source=src,
                        source_url=source_url,
                        width=w,
                        height=h,
                    )
                )
            )
            return False

        ok_frames, frame_reason = inspect_video_frames(video_input, ffmpeg_exe=ffmpeg_exe)
        if not ok_frames:
            _bump_source_count(report, src, "rejected")
            report.rejected.append(
                asdict(
                    ClipAuditEntry(
                        player=label,
                        slug=slug,
                        status="rejected",
                        reason=f"frame inspection failed: {frame_reason}",
                        source=src,
                        source_url=source_url,
                        width=w,
                        height=h,
                    )
                )
            )
            return False

        final_path = _next_available_clip_path(broll_dir, slug)
        ok_trim, codec_mode, trim_reason = trim_and_encode_clip(
            video_input,
            final_path,
            max_duration_sec=max_duration_sec,
            codec_name=str(stream_info.get("codec_name") or ""),
            ffmpeg_exe=ffmpeg_exe,
        )
        if not ok_trim:
            _bump_source_count(report, src, "rejected")
            report.rejected.append(
                asdict(
                    ClipAuditEntry(
                        player=label,
                        slug=slug,
                        status="rejected",
                        reason=f"trim/encode failed: {trim_reason}",
                        source=src,
                        source_url=source_url,
                        width=w,
                        height=h,
                    )
                )
            )
            return False

        existing_slugs.add(slug)
        existing_slugs.add(slug.replace("_", ""))
        _bump_source_count(report, src, "accepted")
        rel_out = os.path.relpath(final_path, BASE_DIR)
        report.accepted.append(
            asdict(
                ClipAuditEntry(
                    player=label,
                    slug=slug,
                    status="accepted",
                    reason="ok",
                    source=src,
                    source_url=source_url,
                    output_path=rel_out,
                    width=w,
                    height=h,
                    codec_mode=codec_mode,
                    license=cand.get("license", ""),
                    attribution=cand.get("attribution", ""),
                )
            )
        )
        manifest.setdefault("clips", {})[os.path.basename(final_path)] = {
            "player": label,
            "slug": slug,
            "source": src,
            "media_type": cand.get("media_type", "video"),
            "source_url": source_url,
            "license": cand.get("license", ""),
            "license_url": cand.get("license_url", ""),
            "attribution": cand.get("attribution", ""),
            "width": w,
            "height": h,
            "codec_mode": codec_mode,
            "fetched_at": datetime.datetime.now(datetime.UTC).isoformat(),
        }
        return True
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def run_pipeline(
    players: Sequence[str],
    *,
    broll_dir: str = BROLL_DIR,
    manifest_path: str | None = DEFAULT_MANIFEST_PATH,
    limit: int = 5,
    max_per_player: int = 1,
    max_duration_sec: float = DEFAULT_MAX_DURATION_SEC,
    search_results: int = 6,
    include_existing: bool = False,
    dry_run: bool = False,
    ytdlp_exe: str = "yt-dlp",
    ffmpeg_exe: str | None = None,
    cookies_file: str | None = None,
    max_consecutive_blocking_failures: int = DEFAULT_MAX_CONSECUTIVE_BLOCKING_FAILURES,
    sources: Sequence[str] | None = None,
    pexels_api_key: str | None = None,
    pixabay_api_key: str | None = None,
    require_cookies_for_ytdlp: bool = False,
) -> PipelineReport:
    """Executes the multi-source footballer & pitch b-roll fetching, filtering, and trimming pipeline."""
    report = PipelineReport(dry_run=dry_run, requested_players=list(players))
    os.makedirs(broll_dir, exist_ok=True)
    existing_slugs = discover_existing_broll_slugs(broll_dir=broll_dir, manifest_path=manifest_path)
    manifest = load_manifest(manifest_path)
    effective_cookies = resolve_cookies_file(cookies_file)
    blocking_threshold = max(1, int(max_consecutive_blocking_failures))
    active_sources = tuple(
        s.strip().lower() for s in (sources if sources is not None else ("ytdlp",)) if s.strip()
    )

    total_saved = 0
    seen_urls: set[str] = set()

    for source_name in active_sources:
        if total_saved >= limit:
            break

        if source_name == "pexels":
            key = (pexels_api_key or os.environ.get("PEXELS_API_KEY") or "").strip()
            if not key:
                _bump_source_count(report, "pexels", "skipped")
                continue
            if dry_run:
                _bump_source_count(report, "pexels", "skipped")
                continue
            for query in DEFAULT_STOCK_FOOTBALL_QUERIES:
                if total_saved >= limit:
                    break
                s_errs: list[str] = []
                cands = search_pexels_candidates(
                    query, api_key=key, per_page=max(limit * 2, 8), errors=s_errs
                )
                if s_errs:
                    report.errors.extend(s_errs)
                    _bump_source_count(report, "pexels", "errors")
                for cand in cands:
                    if total_saved >= limit:
                        break
                    if cand["source_url"] in seen_urls:
                        continue
                    seen_urls.add(cand["source_url"])
                    if _ingest_multi_source_candidate(
                        cand,
                        broll_dir=broll_dir,
                        existing_slugs=existing_slugs,
                        manifest=manifest,
                        report=report,
                        max_duration_sec=max_duration_sec,
                        ffmpeg_exe=ffmpeg_exe,
                    ):
                        total_saved += 1

        elif source_name == "pixabay":
            key = (pixabay_api_key or os.environ.get("PIXABAY_API_KEY") or "").strip()
            if not key:
                _bump_source_count(report, "pixabay", "skipped")
                continue
            if dry_run:
                _bump_source_count(report, "pixabay", "skipped")
                continue
            for query in DEFAULT_STOCK_FOOTBALL_QUERIES:
                if total_saved >= limit:
                    break
                s_errs = []
                cands = search_pixabay_candidates(
                    query, api_key=key, per_page=max(limit * 2, 8), errors=s_errs
                )
                if s_errs:
                    report.errors.extend(s_errs)
                    _bump_source_count(report, "pixabay", "errors")
                for cand in cands:
                    if total_saved >= limit:
                        break
                    if cand["source_url"] in seen_urls:
                        continue
                    seen_urls.add(cand["source_url"])
                    if _ingest_multi_source_candidate(
                        cand,
                        broll_dir=broll_dir,
                        existing_slugs=existing_slugs,
                        manifest=manifest,
                        report=report,
                        max_duration_sec=max_duration_sec,
                        ffmpeg_exe=ffmpeg_exe,
                    ):
                        total_saved += 1

        elif source_name == "wikimedia":
            if dry_run:
                _bump_source_count(report, "wikimedia", "skipped")
                continue
            wiki_queries = list(DEFAULT_STOCK_FOOTBALL_QUERIES[:2])
            for p in list(players)[:3]:
                if p and not has_existing_clip(p, existing_slugs):
                    wiki_queries.insert(0, f"{p} football")
            for query in wiki_queries:
                if total_saved >= limit:
                    break
                s_errs = []
                cands = search_wikimedia_candidates(query, limit=limit - total_saved, errors=s_errs)
                if s_errs:
                    report.errors.extend(s_errs)
                    _bump_source_count(report, "wikimedia", "errors")
                for cand in cands:
                    if total_saved >= limit:
                        break
                    if cand["source_url"] in seen_urls:
                        continue
                    seen_urls.add(cand["source_url"])
                    if _ingest_multi_source_candidate(
                        cand,
                        broll_dir=broll_dir,
                        existing_slugs=existing_slugs,
                        manifest=manifest,
                        report=report,
                        max_duration_sec=max_duration_sec,
                        ffmpeg_exe=ffmpeg_exe,
                    ):
                        total_saved += 1

        elif source_name == "ytdlp":
            if require_cookies_for_ytdlp and not effective_cookies and not dry_run:
                _bump_source_count(report, "ytdlp", "skipped")
                continue

            consecutive_blocking_failures = 0
            for player in players:
                if total_saved >= limit:
                    break
                slug = player_name_to_slug(player)
                if not slug:
                    continue

                if not include_existing and has_existing_clip(player, existing_slugs):
                    report.skipped_existing.append(
                        asdict(
                            ClipAuditEntry(
                                player=player,
                                slug=slug,
                                status="skipped",
                                reason="clip already exists in assets/broll/",
                                source="ytdlp",
                            )
                        )
                    )
                    _bump_source_count(report, "ytdlp", "skipped")
                    continue

                queries = build_footballer_search_queries(player)
                if dry_run:
                    report.planned_queries.append(
                        {
                            "player": player,
                            "slug": slug,
                            "target_filename": clip_filename_for_slug(slug, index=1),
                            "queries": queries,
                        }
                    )
                    total_saved += 1
                    continue

                saved_for_player = 0
                player_had_blocking_error = False
                player_had_non_blocking_success = False

                for query in queries:
                    if saved_for_player >= max_per_player or total_saved >= limit:
                        break
                    search_errors: list[str] = []
                    try:
                        candidates = search_ytdlp_candidates(
                            query,
                            max_results=search_results,
                            ytdlp_exe=ytdlp_exe,
                            cookies_file=effective_cookies,
                            errors=search_errors,
                        )
                    except (OSError, subprocess.SubprocessError) as exc:
                        safe_exc = redact_sensitive_text(str(exc), cookies_file=effective_cookies)
                        err_msg = f"search failed for '{player}' ({query}): {safe_exc}"
                        search_errors.append(err_msg)
                        candidates = []

                    if search_errors:
                        report.errors.extend(search_errors)
                        _bump_source_count(report, "ytdlp", "errors")
                        if any(is_ytdlp_blocking_error(err) for err in search_errors):
                            player_had_blocking_error = True
                            if not candidates:
                                break

                    if candidates:
                        player_had_non_blocking_success = True

                    for entry in candidates:
                        if saved_for_player >= max_per_player or total_saved >= limit:
                            break
                        source_url = str(entry.get("webpage_url") or entry.get("url") or "").strip()
                        if not source_url or source_url in seen_urls:
                            continue
                        seen_urls.add(source_url)
                        _bump_source_count(report, "ytdlp", "attempted")

                        ok_meta, meta_reason = evaluate_candidate_metadata(entry)
                        if not ok_meta:
                            _bump_source_count(report, "ytdlp", "rejected")
                            report.rejected.append(
                                asdict(
                                    ClipAuditEntry(
                                        player=player,
                                        slug=slug,
                                        status="rejected",
                                        reason=meta_reason,
                                        source="ytdlp",
                                        source_url=source_url,
                                    )
                                )
                            )
                            continue

                        tmp_dir = tempfile.mkdtemp(prefix=f"footy_broll_{slug}_")
                        download_errors: list[str] = []
                        try:
                            try:
                                downloaded_path = download_candidate_video(
                                    source_url,
                                    tmp_dir,
                                    ytdlp_exe=ytdlp_exe,
                                    cookies_file=effective_cookies,
                                    errors=download_errors,
                                )
                            except (OSError, subprocess.SubprocessError) as exc:
                                safe_exc = redact_sensitive_text(
                                    str(exc), cookies_file=effective_cookies
                                )
                                download_errors.append(
                                    f"download failed for '{player}' ({source_url}): {safe_exc}"
                                )
                                downloaded_path = None

                            if download_errors:
                                report.errors.extend(download_errors)
                                _bump_source_count(report, "ytdlp", "errors")
                                if any(is_ytdlp_blocking_error(err) for err in download_errors):
                                    player_had_blocking_error = True

                            if not downloaded_path:
                                _bump_source_count(report, "ytdlp", "rejected")
                                report.rejected.append(
                                    asdict(
                                        ClipAuditEntry(
                                            player=player,
                                            slug=slug,
                                            status="rejected",
                                            reason="download failed or no 9:16 portrait HD MP4 stream available",
                                            source="ytdlp",
                                            source_url=source_url,
                                        )
                                    )
                                )
                                if player_had_blocking_error:
                                    break
                                continue

                            player_had_non_blocking_success = True
                            stream_info = probe_video_stream(downloaded_path)
                            w, h = stream_info.get("width"), stream_info.get("height")
                            ok_dims, dims_reason = validate_broll_dimensions(
                                w,
                                h,
                                min_width=PREFERRED_BROLL_WIDTH,
                                min_height=PREFERRED_BROLL_HEIGHT,
                                aspect_tolerance=ASPECT_RATIO_TOLERANCE,
                            )
                            if not ok_dims:
                                _bump_source_count(report, "ytdlp", "rejected")
                                report.rejected.append(
                                    asdict(
                                        ClipAuditEntry(
                                            player=player,
                                            slug=slug,
                                            status="rejected",
                                            reason=f"post-download dimension check failed: {dims_reason}",
                                            source="ytdlp",
                                            source_url=source_url,
                                            width=w,
                                            height=h,
                                        )
                                    )
                                )
                                continue

                            ok_frames, frame_reason = inspect_video_frames(
                                downloaded_path, ffmpeg_exe=ffmpeg_exe
                            )
                            if not ok_frames:
                                _bump_source_count(report, "ytdlp", "rejected")
                                report.rejected.append(
                                    asdict(
                                        ClipAuditEntry(
                                            player=player,
                                            slug=slug,
                                            status="rejected",
                                            reason=f"frame inspection failed: {frame_reason}",
                                            source="ytdlp",
                                            source_url=source_url,
                                            width=w,
                                            height=h,
                                        )
                                    )
                                )
                                continue

                            final_path = _next_available_clip_path(broll_dir, slug)
                            ok_trim, codec_mode, trim_reason = trim_and_encode_clip(
                                downloaded_path,
                                final_path,
                                max_duration_sec=max_duration_sec,
                                codec_name=str(stream_info.get("codec_name") or ""),
                                ffmpeg_exe=ffmpeg_exe,
                            )
                            if not ok_trim:
                                _bump_source_count(report, "ytdlp", "rejected")
                                report.rejected.append(
                                    asdict(
                                        ClipAuditEntry(
                                            player=player,
                                            slug=slug,
                                            status="rejected",
                                            reason=f"trim/encode failed: {trim_reason}",
                                            source="ytdlp",
                                            source_url=source_url,
                                            width=w,
                                            height=h,
                                        )
                                    )
                                )
                                continue

                            saved_for_player += 1
                            total_saved += 1
                            existing_slugs.add(slug)
                            existing_slugs.add(slug.replace("_", ""))
                            _bump_source_count(report, "ytdlp", "accepted")

                            rel_out = os.path.relpath(final_path, BASE_DIR)
                            report.accepted.append(
                                asdict(
                                    ClipAuditEntry(
                                        player=player,
                                        slug=slug,
                                        status="accepted",
                                        reason="ok",
                                        source="ytdlp",
                                        source_url=source_url,
                                        output_path=rel_out,
                                        width=w,
                                        height=h,
                                        codec_mode=codec_mode,
                                    )
                                )
                            )
                            manifest.setdefault("clips", {})[os.path.basename(final_path)] = {
                                "player": player,
                                "slug": slug,
                                "source": "ytdlp",
                                "source_url": source_url,
                                "width": w,
                                "height": h,
                                "codec_mode": codec_mode,
                                "fetched_at": datetime.datetime.now(datetime.UTC).isoformat(),
                            }
                        finally:
                            shutil.rmtree(tmp_dir, ignore_errors=True)

                    if player_had_blocking_error:
                        break

                if player_had_blocking_error and saved_for_player == 0:
                    consecutive_blocking_failures += 1
                    if consecutive_blocking_failures >= blocking_threshold:
                        report.errors.append(
                            f"circuit breaker tripped after {consecutive_blocking_failures} consecutive "
                            "yt-dlp bot-check/HTTP 403/429 failures across players; aborting remaining "
                            "schedule"
                        )
                        break
                elif player_had_non_blocking_success or saved_for_player > 0:
                    consecutive_blocking_failures = 0

        elif source_name == "procedural":
            if dry_run:
                _bump_source_count(report, "procedural", "skipped")
                continue
            for preset in PROCEDURAL_PRESETS:
                if total_saved >= limit:
                    break
                proc_slug = f"procedural_{preset.slug}"
                if proc_slug in existing_slugs or proc_slug.replace("_", "") in existing_slugs:
                    _bump_source_count(report, "procedural", "skipped")
                    continue
                _bump_source_count(report, "procedural", "attempted")
                final_path = _next_available_clip_path(broll_dir, proc_slug)
                ok_proc, proc_meta, proc_reason = generate_procedural_broll_clip(
                    final_path,
                    preset_slug=preset.slug,
                    duration_sec=min(max_duration_sec, 6.0),
                    ffmpeg_exe=ffmpeg_exe,
                )
                if not ok_proc:
                    _bump_source_count(report, "procedural", "rejected")
                    report.rejected.append(
                        asdict(
                            ClipAuditEntry(
                                player=preset.label,
                                slug=proc_slug,
                                status="rejected",
                                reason=proc_reason,
                                source="procedural",
                            )
                        )
                    )
                    continue

                ok_frames, frame_reason = inspect_video_frames(final_path, ffmpeg_exe=ffmpeg_exe)
                if not ok_frames:
                    try:
                        os.remove(final_path)
                    except OSError:
                        pass
                    _bump_source_count(report, "procedural", "rejected")
                    report.rejected.append(
                        asdict(
                            ClipAuditEntry(
                                player=preset.label,
                                slug=proc_slug,
                                status="rejected",
                                reason=f"frame inspection failed: {frame_reason}",
                                source="procedural",
                            )
                        )
                    )
                    continue

                total_saved += 1
                existing_slugs.add(proc_slug)
                existing_slugs.add(proc_slug.replace("_", ""))
                _bump_source_count(report, "procedural", "accepted")
                rel_out = os.path.relpath(final_path, BASE_DIR)
                w = proc_meta.get("width", PREFERRED_BROLL_WIDTH)
                h = proc_meta.get("height", PREFERRED_BROLL_HEIGHT)
                report.accepted.append(
                    asdict(
                        ClipAuditEntry(
                            player=preset.label,
                            slug=proc_slug,
                            status="accepted",
                            reason="ok",
                            source="procedural",
                            output_path=rel_out,
                            width=w,
                            height=h,
                            codec_mode=str(proc_meta.get("codec_mode", "libx264")),
                            license=str(proc_meta.get("license", "CC0-1.0")),
                            attribution=str(proc_meta.get("attribution", "")),
                        )
                    )
                )
                manifest.setdefault("clips", {})[os.path.basename(final_path)] = {
                    "player": preset.label,
                    "slug": proc_slug,
                    "source": "procedural",
                    "preset": preset.slug,
                    "license": proc_meta.get("license", "CC0-1.0"),
                    "attribution": proc_meta.get("attribution", ""),
                    "width": w,
                    "height": h,
                    "codec_mode": proc_meta.get("codec_mode", "libx264"),
                    "fetched_at": datetime.datetime.now(datetime.UTC).isoformat(),
                }

    if not dry_run and report.accepted and manifest_path:
        save_manifest(manifest_path, manifest)

    return report


def print_audit_summary(report: PipelineReport) -> None:
    """Prints a clear human-readable audit summary of accepted vs. rejected clips."""
    mode = "DRY-RUN" if report.dry_run else "LIVE"
    print(f"\n=== Footballer B-Roll Pipeline Audit ({mode}) ===")
    print(f"Target players evaluated: {len(report.requested_players)}")
    print(f"Skipped (already in assets/broll/): {len(report.skipped_existing)}")
    if report.dry_run:
        print(f"Planned queries: {len(report.planned_queries)}")
        for item in report.planned_queries:
            print(
                f"  [DRY-RUN] {item['player']} -> {item['target_filename']} "
                f"(query: {item['queries'][0]!r})"
            )
    else:
        print(f"Accepted clips: {len(report.accepted)}")
        for item in report.accepted:
            print(
                f"  [ACCEPTED] ({item.get('source', 'ytdlp')}) {item['player']} -> {item['output_path']} "
                f"({item['width']}x{item['height']}, codec={item['codec_mode']})"
            )
        if report.source_counts:
            print(f"Per-source counts: {report.source_counts}")
        print(f"Rejected candidates: {len(report.rejected)}")
        for item in report.rejected:
            print(f"  [REJECTED] {item['player']} ({item['source_url']}): {item['reason']}")
    if report.errors:
        print(f"Errors: {len(report.errors)}")
        for err in report.errors:
            print(f"  [ERROR] {err}")


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Fetch watermark-free 9:16 portrait HD (>=720x1280) b-roll clips by footballer name."
        )
    )
    parser.add_argument(
        "--players",
        type=str,
        default=None,
        help="Comma-separated list of footballer names (e.g. 'Kylian Mbappé, Lamine Yamal')",
    )
    parser.add_argument(
        "--players-file",
        type=str,
        default=None,
        help="Path to text file with footballer names (one per line or comma-separated)",
    )
    parser.add_argument(
        "--auto-discover",
        action="store_true",
        help="Auto-discover upcoming/recent featured footballers from daily puzzle datasets",
    )
    parser.add_argument(
        "--days-back",
        type=int,
        default=2,
        help="Past days to include during auto-discovery (default: 2)",
    )
    parser.add_argument(
        "--days-ahead",
        type=int,
        default=14,
        help="Upcoming days to include during auto-discovery (default: 14)",
    )
    parser.add_argument(
        "--reference-date",
        type=str,
        default=None,
        help="Reference date YYYY-MM-DD for schedule auto-discovery (default: today UTC)",
    )
    parser.add_argument(
        "--broll-dir",
        type=str,
        default=BROLL_DIR,
        help="Destination directory for b-roll clips (default: assets/broll)",
    )
    parser.add_argument(
        "--manifest",
        type=str,
        default=DEFAULT_MANIFEST_PATH,
        help="Optional JSON manifest path for fetched clip metadata",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=5,
        help="Maximum total clips to fetch in this run (default: 5)",
    )
    parser.add_argument(
        "--max-per-player",
        type=int,
        default=1,
        help="Maximum clips to fetch per footballer (default: 1)",
    )
    parser.add_argument(
        "--max-duration",
        type=float,
        default=DEFAULT_MAX_DURATION_SEC,
        help="Maximum clip duration in seconds (default: 9.0)",
    )
    parser.add_argument(
        "--search-results",
        type=int,
        default=6,
        help="Number of search candidates to inspect per query (default: 6)",
    )
    parser.add_argument(
        "--include-existing",
        action="store_true",
        help="Do not skip footballers who already have a clip in assets/broll/",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Resolve target footballers and queries without downloading or writing files",
    )
    parser.add_argument(
        "--cookies",
        type=str,
        default=None,
        help=(
            "Optional path to a Netscape-format cookies file for yt-dlp "
            f"(falls back to {YTDLP_COOKIES_ENV_VAR} environment variable)"
        ),
    )
    parser.add_argument(
        "--sources",
        type=str,
        default=None,
        help=(
            "Comma-separated source priority list "
            "(e.g. 'pexels,pixabay,wikimedia,ytdlp,procedural'). "
            "Defaults to multi-source for --auto-discover and 'ytdlp' for explicit --players."
        ),
    )
    parser.add_argument(
        "--json-summary",
        type=str,
        default=None,
        help="Optional path to write machine-readable JSON audit summary",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.limit < 1:
        parser.error("--limit must be >= 1")
    if args.max_per_player < 1:
        parser.error("--max-per-player must be >= 1")
    if args.max_duration <= 0:
        parser.error("--max-duration must be > 0")

    ref_date: datetime.date | None = None
    if args.reference_date:
        try:
            ref_date = datetime.date.fromisoformat(args.reference_date.strip())
        except ValueError as exc:
            parser.error(f"Invalid --reference-date {args.reference_date!r}: {exc}")

    players: list[str] = []
    if args.players:
        players.extend(parse_players_arg(args.players))
    if args.players_file:
        players.extend(load_players_file(args.players_file))

    should_auto = args.auto_discover or (not args.players and not args.players_file)
    if should_auto:
        players.extend(
            discover_scheduled_footballers(
                broll_dir=args.broll_dir,
                manifest_path=args.manifest,
                reference_date=ref_date,
                days_back=args.days_back,
                days_ahead=args.days_ahead,
                include_existing=args.include_existing,
            )
        )

    players = dedupe_canonical_names(players)
    if args.sources:
        active_sources = tuple(s.strip().lower() for s in args.sources.split(",") if s.strip())
        multi_source_mode = any(s != "ytdlp" for s in active_sources)
    elif should_auto:
        active_sources = MULTI_SOURCE_DEFAULT_ORDER
        multi_source_mode = True
    else:
        active_sources = ("ytdlp",)
        multi_source_mode = False

    report = run_pipeline(
        players,
        broll_dir=args.broll_dir,
        manifest_path=args.manifest,
        limit=args.limit,
        max_per_player=args.max_per_player,
        max_duration_sec=args.max_duration,
        search_results=args.search_results,
        include_existing=args.include_existing,
        dry_run=args.dry_run,
        cookies_file=args.cookies,
        sources=active_sources,
        require_cookies_for_ytdlp=multi_source_mode,
    )

    eligible_players = max(
        0,
        sum(1 for p in report.requested_players if player_name_to_slug(p))
        - len(report.skipped_existing),
    )
    if not args.dry_run and eligible_players > 0 and not report.accepted and not report.errors:
        report.errors.append(
            f"zero footballer b-roll clips accepted across {eligible_players} eligible player(s)"
        )

    print_audit_summary(report)

    if args.json_summary:
        summary_dir = os.path.dirname(os.path.abspath(args.json_summary))
        if summary_dir:
            os.makedirs(summary_dir, exist_ok=True)
        with open(args.json_summary, "w", encoding="utf-8") as fh:
            json.dump(report.to_dict(), fh, indent=2)
            fh.write("\n")

    if not args.dry_run:
        if multi_source_mode:
            if not report.accepted:
                return 1
        elif report.errors or (eligible_players > 0 and not report.accepted):
            return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

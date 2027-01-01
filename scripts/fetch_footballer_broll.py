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
import time
import urllib.error
import urllib.parse
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass, field
from typing import Any
from urllib.parse import urlparse

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.broll_ffmpeg import (
    build_trim_ffmpeg_cmd as _build_trim_ffmpeg_cmd,
    is_h264_mp4 as _is_h264_mp4,
    probe_video_stream as _probe_video_stream,
    trim_and_encode_atomic as _trim_and_encode_atomic,
)
from scripts.broll_manager import (
    ASPECT_RATIO_TOLERANCE,
    BROLL_DIR,
    MAX_ASPECT_RATIO,
    MIN_ASPECT_RATIO,
    MIN_HEALTHY_HD_BROLL_POOL,
    PREFERRED_BROLL_HEIGHT,
    PREFERRED_BROLL_WIDTH,
    get_broll_pool_health,
    is_off_brand_broll_clip,
    is_off_brand_broll_text,
    validate_broll_dimensions,
)
from scripts.fetch_broll import (
    PEXELS_VIDEO_SEARCH_URL,
    PIXABAY_VIDEO_SEARCH_URL,
    _download_http_stream,
    _fetch_json,
    select_pexels_video_file,
    select_pixabay_video_stream,
)
from scripts.media_ingest_utils import (
    DEFAULT_RATE_LIMIT_CIRCUIT_BREAKER_THRESHOLD,
    DEFAULT_WIKIMEDIA_REQUEST_DELAY_SEC,
    WIKIMEDIA_COMMONS_API_URL as WIKIMEDIA_COMMONS_API_URL,
    RateLimitCircuitBreaker,
    is_allowed_wikimedia_license as is_allowed_wikimedia_license,
    redact_common_secrets,
    search_wikimedia_commons_items,
)
from scripts.name_normalization import (
    dedupe_canonical_names,
    normalize_player_name,
    strip_invisible_chars,
)
from scripts.procedural_broll import (
    PROCEDURAL_PRESETS,
    generate_procedural_broll_clip,
)
from scripts.render_helpers import get_ffmpeg_exe
from scripts.schedule_resolver import (
    DEFAULT_GAMES_JSON_PATH,
    DEFAULT_SCHEDULE_LEDGER_PATH,
    load_schedule_ledger,
    resolve_game_puzzle_ids,
)

DEFAULT_MANIFEST_PATH = os.path.join(BASE_DIR, "private", "footballer_broll_manifest.json")
DEFAULT_PLAYERS_CATALOG_PATH = os.path.join(BASE_DIR, "all_players.json")
MIN_PEAK_MARKET_VALUE_EUR = 50_000_000
MAX_CLIPS_PER_PLAYER = 1
DEFAULT_MAX_DURATION_SEC = 9.0
MIN_CLIP_DURATION_SEC = 3.0
MAX_SOURCE_DURATION_SEC = 360.0
MIN_OUTPUT_BYTES = 100_000
YTDLP_COOKIES_ENV_VAR = "YTDLP_COOKIES_FILE"
DEFAULT_MAX_CONSECUTIVE_BLOCKING_FAILURES = 3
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
    "football stadium night floodlights",
    "soccer stadium crowd",
    "football player dribbling",
    "soccer match action",
    "football pitch aerial",
    "soccer penalty kick",
)
DEFAULT_WIKIMEDIA_FOOTBALL_QUERIES: tuple[str, ...] = (
    "association football match",
    "footballer stadium",
    "UEFA Champions League football",
    "Premier League football",
    "FIFA World Cup football",
    "Bundesliga football",
    "football goalkeeper",
    "football stadium floodlights",
    "La Liga football",
    "Serie A football",
)
DEFAULT_MAX_REPLENISH_LIMIT = 20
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
            r"\b(fifa\s*(?:2[0-9]|mobile|ultimate\s+team)|ea\s*(?:sports\s*)?fc\s*(?:2[0-9])?|"
            r"efootball|pes\s*20[0-9]{2}|football\s+manager|fm\s*2[0-9]|dream\s+league\s+soccer|"
            r"dls\s*2[0-9]|roblox|minecraft|fortnite|pack\s+opening|fut\s+draft|career\s+mode|"
            r"gaming|gameplay|esports|e-sports|ps5|xbox|reaction|podcast|podcasts|"
            r"press\s+conference|presser)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "static_slideshow_or_photo",
        re.compile(
            r"\b(slideshow|slide\s+show|photo\s+dump|photo\s+gallery|still\s+images?|"
            r"pictures?\s+only|wallpapers?|posters?|fan\s+art|drawing|sketch|caricature|"
            r"cartoon|animation|animated|ai\s+generated|midjourney|sora\s+ai|collage|"
            r"portrait\s+photo|ken\s+burns)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "talking_head_or_interview",
        re.compile(
            r"\b(interviews?|post[\s-]?match\s+(?:interview|reaction|comments|thoughts)|"
            r"pre[\s-]?match\s+(?:interview|press|conference)|"
            r"studio\s+(?:talk|show|debate|analysis)|talk\s+show|pundits?|commentary\s+only|"
            r"q\s*&\s*a|asked\s+about|speaks?\s+(?:on|about)|talks?\s+about|reacts?\s+to|"
            r"talking\s+head|debate|panel|livestream|live\s+stream|watchalong|watch\s+along|"
            r"transfer\s+news|here\s+we\s+go|rumours?|rumors?|breaking\s+news|"
            r"confirmed\s+transfer)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "non_action_graphic_or_lifestyle",
        re.compile(
            r"\b(rating\s+reveal|ratings?\s+comparison|tier\s+list|ranking\s+every|"
            r"stat\s+comparison|stats\s+vs|infographic|quiz|trivia|guess\s+the\s+player|"
            r"who\s+is\s+better|net\s+worth|car\s+collection|house\s+tour|lifestyle|"
            r"unboxing|jersey\s+review|boot\s+review|red\s+carpet|award\s+ceremony|"
            r"trophy\s+display|wax\s+figure|statue)\b",
            re.IGNORECASE,
        ),
    ),
)

# Positive football action/moment keywords required in candidate metadata to reject unrelated clips.
FOOTBALL_ACTION_KEYWORDS_RE = re.compile(
    r"\b(football|footballer|soccer|futbol|f[úu]tbol|goal|goals|gol|golazo|skill|skills|"
    r"dribble|dribbling|dribbles|assist|assists|celebration|celebrating|match|matchday|"
    r"pitch|stadium|training|drill|drills|warm[\s-]?up|free[\s-]?kick|penalty|volley|"
    r"bicycle|nutmeg|tackle|save|goalkeeper|keeper|highlights?|shot|strike|finish|header|"
    r"sprint|counterattack|champions\s+league|ucl|premier\s+league|la\s+liga|serie\s+a|"
    r"bundesliga|ligue\s+1|world\s+cup|euro\s*20[0-9]{2}|copa\s+am[eé]rica|derby|"
    r"cl[aá]sico|kick|ball|turf|field|net|pass|passing|cross|curler|chip|lob|"
    r"first\s+touch|juggling|freestyle)\b",
    re.IGNORECASE,
)

# High-signal genuine on-pitch football action moments used to rank candidates.
FOOTBALL_ACTION_HIGH_SIGNAL_RE = re.compile(
    r"\b(goal|goals|golazo|skill|skills|dribble|dribbling|assist|celebration|match|"
    r"highlights?|free[\s-]?kick|penalty|volley|bicycle|nutmeg|curler|strike|finish|"
    r"header|tackle|save)\b",
    re.IGNORECASE,
)

# Extra non-action metadata patterns for stock/Wikimedia candidates (e.g. trophy/portrait/statue).
STOCK_NON_ACTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "non_action_subject",
        re.compile(
            r"\b(trophy|statue|portrait|headshot|press\s+conference|interview|podcast|"
            r"studio|logo|crest|emblem|flag|poster|wallpaper|slideshow|cartoon|animation|"
            r"illustration|drawing|infographic)\b",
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
    skipped_market_value: list[dict[str, Any]] = field(default_factory=list)
    accepted: list[dict[str, Any]] = field(default_factory=list)
    rejected: list[dict[str, Any]] = field(default_factory=list)
    planned_queries: list[dict[str, Any]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    source_counts: dict[str, dict[str, int]] = field(default_factory=dict)
    setup_diagnostics: list[str] = field(default_factory=list)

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


_PEAK_MV_CACHE: dict[tuple[str, float, int], dict[str, float]] = {}


def load_player_peak_market_values(
    players_catalog_path: str | None = None,
) -> dict[str, float]:
    """
    Loads peak market values (in EUR) from `all_players.json`, indexed by normalized
    player name (and ASCII slug fallback). Takes the maximum across homonyms.
    """
    path = players_catalog_path or DEFAULT_PLAYERS_CATALOG_PATH
    if not path or not os.path.exists(path):
        return {}
    try:
        st = os.stat(path)
        cache_key = (os.path.abspath(path), st.st_mtime, st.st_size)
    except OSError:
        return {}

    cached = _PEAK_MV_CACHE.get(cache_key)
    if cached is not None:
        return cached

    try:
        with open(path, encoding="utf-8") as fh:
            records = json.load(fh)
    except (OSError, json.JSONDecodeError):
        return {}

    if not isinstance(records, list):
        return {}

    peak_values: dict[str, float] = {}
    for rec in records:
        if not isinstance(rec, dict):
            continue
        raw_name = rec.get("Name") or rec.get("name")
        if not raw_name:
            continue
        raw_mv = None
        for mv_key in (
            "MarketValue",
            "peak_market_value",
            "highest_market_value_in_eur",
            "market_value",
        ):
            if rec.get(mv_key) is not None:
                raw_mv = rec.get(mv_key)
                break
        if raw_mv is None or isinstance(raw_mv, bool):
            continue
        try:
            mv_val = float(raw_mv)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(mv_val) or mv_val <= 0:
            continue
        norm = normalize_player_name(str(raw_name))
        if norm:
            prev = peak_values.get(norm, 0.0)
            if mv_val > prev:
                peak_values[norm] = mv_val
        slug = player_name_to_slug(str(raw_name))
        if slug:
            slug_key = f"slug:{slug}"
            prev_slug = peak_values.get(slug_key, 0.0)
            if mv_val > prev_slug:
                peak_values[slug_key] = mv_val

    _PEAK_MV_CACHE[cache_key] = peak_values
    return peak_values


def get_player_peak_market_value(
    player_name: str,
    peak_values: dict[str, float],
) -> float | None:
    """Looks up a player's peak market value in EUR by normalized name or slug."""
    if not player_name or not peak_values:
        return None
    norm = normalize_player_name(player_name)
    if norm and norm in peak_values:
        return peak_values[norm]
    slug = player_name_to_slug(player_name)
    if slug:
        slug_key = f"slug:{slug}"
        if slug_key in peak_values:
            return peak_values[slug_key]
    return None


def filter_players_by_peak_market_value(
    players: Sequence[str],
    *,
    min_peak_market_value: float | None = MIN_PEAK_MARKET_VALUE_EUR,
    peak_values: dict[str, float] | None = None,
    players_catalog_path: str | None = None,
) -> tuple[list[str], list[dict[str, Any]]]:
    """
    Filters `players` to those whose peak market value is strictly greater than
    `min_peak_market_value` (default: > 50,000,000 EUR). Players with missing,
    zero, or <= threshold values are excluded.
    Returns `(eligible_players, excluded_records)`.
    """
    if min_peak_market_value is None or min_peak_market_value <= 0:
        return (list(players), [])

    values_map = (
        peak_values
        if peak_values is not None
        else load_player_peak_market_values(players_catalog_path)
    )
    threshold_m = min_peak_market_value / 1_000_000.0
    eligible: list[str] = []
    excluded: list[dict[str, Any]] = []
    for name in players:
        val = get_player_peak_market_value(name, values_map)
        if val is not None and val > min_peak_market_value:
            eligible.append(name)
        else:
            slug = player_name_to_slug(name)
            if val is None:
                reason = f"missing peak market value (requires > {threshold_m:g}M EUR)"
            else:
                reason = (
                    f"peak market value {val / 1_000_000.0:g}M EUR "
                    f"does not exceed > {threshold_m:g}M EUR"
                )
            excluded.append(
                {
                    "player": name,
                    "slug": slug,
                    "status": "skipped",
                    "peak_market_value": val,
                    "reason": reason,
                }
            )
    return (eligible, excluded)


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
    min_peak_market_value: float | None = MIN_PEAK_MARKET_VALUE_EUR,
    players_catalog_path: str | None = None,
) -> list[str]:
    """
    Discovers upcoming and recent featured footballers from the repository's daily
    puzzle CSVs and contextual schedule ledger, prioritizing today/upcoming dates
    first, filtering to players with peak market value strictly > `min_peak_market_value`
    (default > 50M EUR), and excluding players who already have clips in `broll_dir`.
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
    effective_catalog_path = players_catalog_path or os.path.join(base_dir, "all_players.json")
    if not os.path.exists(effective_catalog_path):
        effective_catalog_path = DEFAULT_PLAYERS_CATALOG_PATH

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
    if min_peak_market_value is not None and min_peak_market_value > 0:
        deduped, _ = filter_players_by_peak_market_value(
            deduped,
            min_peak_market_value=min_peak_market_value,
            players_catalog_path=effective_catalog_path,
        )
    if include_existing:
        return deduped

    existing_slugs = discover_existing_broll_slugs(broll_dir=broll_dir, manifest_path=manifest_path)
    return [name for name in deduped if not has_existing_clip(name, existing_slugs)]


def build_footballer_search_queries(player_name: str) -> list[str]:
    """Constructs clean 9:16 portrait search queries targeting real on-pitch football action moments."""
    clean = strip_invisible_chars(player_name)
    if not clean:
        return []
    return [
        f"{clean} goal skills dribble football match vertical 9:16 no watermark",
        f"{clean} football highlights match footage pitch action vertical HD",
        f"{clean} goal celebration dribble football skills vertical raw",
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

    content_text = "\n".join((title, description, tags_str)).strip()
    if content_text and not FOOTBALL_ACTION_KEYWORDS_RE.search(content_text):
        return (False, "unrelated non-football content (no football action keywords in metadata)")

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


def score_football_action_candidate(entry: dict[str, Any]) -> int:
    """
    Scores a candidate's metadata for genuine on-pitch football action relevance
    (higher = stronger match-action signals like goals, skills, dribbles, celebrations).
    """
    if not isinstance(entry, dict):
        return 0
    title = str(entry.get("title") or "")
    description = str(entry.get("description") or "")
    raw_tags = entry.get("tags") or []
    tags_str = " ".join(str(t) for t in raw_tags) if isinstance(raw_tags, list) else str(raw_tags)
    title_hits = len(FOOTBALL_ACTION_HIGH_SIGNAL_RE.findall(title))
    body_hits = len(FOOTBALL_ACTION_HIGH_SIGNAL_RE.findall(f"{description} {tags_str}"))
    score = title_hits * 3 + min(body_hits, 4)
    duration = entry.get("duration")
    try:
        dur_val = float(duration) if duration is not None else 0.0
    except (TypeError, ValueError):
        dur_val = 0.0
    if 5.0 <= dur_val <= 45.0:
        score += 2
    return score


def _is_non_action_stock_metadata(text: str) -> tuple[bool, str]:
    """Checks stock/Wikimedia metadata against non-action/static/talking-head patterns."""
    if not text:
        return (False, "ok")
    for label, pattern in WATERMARK_METADATA_PATTERNS:
        if pattern.search(text):
            return (True, f"non-action/overlay metadata match ({label})")
    for label, pattern in STOCK_NON_ACTION_PATTERNS:
        if pattern.search(text):
            return (True, f"non-action stock metadata match ({label})")
    return (False, "ok")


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


def _downsample_grid(
    grid: list[list[float]], max_height: int = 48, max_width: int = 27
) -> list[list[float]]:
    """Downsamples a 2D luma grid to at most (max_height x max_width) using stride subsampling."""
    h = len(grid)
    w = len(grid[0]) if h else 0
    if h <= max_height and w <= max_width:
        return grid
    step_y = max(1, h // max_height)
    step_x = max(1, w // max_width)
    return [grid[y][::step_x] for y in range(0, h, step_y)]


def _bilinear_sample(grid: list[list[float]], y: float, x: float) -> float:
    """Bilinearly samples `grid` at floating-point coordinates `(y, x)` (clamped to bounds)."""
    h = len(grid)
    w = len(grid[0])
    if y < 0.0:
        y = 0.0
    elif y > h - 1.0:
        y = h - 1.0
    if x < 0.0:
        x = 0.0
    elif x > w - 1.0:
        x = w - 1.0

    y0 = int(y)
    x0 = int(x)
    y1 = min(y0 + 1, h - 1)
    x1 = min(x0 + 1, w - 1)
    fy = y - y0
    fx = x - x0

    r0 = grid[y0]
    r1 = grid[y1]
    top = r0[x0] * (1.0 - fx) + r0[x1] * fx
    bot = r1[x0] * (1.0 - fx) + r1[x1] * fx
    return top * (1.0 - fy) + bot * fy


def _pair_global_similarity_residual(
    g1: list[list[float]],
    g2: list[list[float]],
) -> tuple[float, float]:
    """
    Computes `(raw_mae, best_aligned_mae)` between consecutive luma grids `g1` and `g2`
    over an interior ROI by searching global zoom + slow-pan similarity transforms
    (characteristic of Ken Burns still-image zoom/pan videos).
    """
    h = len(g1)
    w = len(g1[0]) if h else 0
    margin_y = max(2, int(round(h * 0.15)))
    margin_x = max(2, int(round(w * 0.15)))
    y0, y1 = margin_y, h - margin_y
    x0, x1 = margin_x, w - margin_x
    if y1 <= y0 + 2 or x1 <= x0 + 2:
        return (0.0, 0.0)

    cy = (h - 1) * 0.5
    cx = (w - 1) * 0.5

    # Build interior sample coordinates (coarse stride for fast search, full interior for refinement)
    full_pts = [(y, x, g2[y][x]) for y in range(y0, y1) for x in range(x0, x1)]
    raw_mae = sum(abs(v2 - g1[y][x]) for y, x, v2 in full_pts) / len(full_pts)
    if raw_mae < 1.2:
        return (raw_mae, raw_mae)

    coarse_step = 2 if len(full_pts) > 220 else 1
    coarse_pts = [
        (y, x, g2[y][x]) for y in range(y0, y1, coarse_step) for x in range(x0, x1, coarse_step)
    ]

    def _eval_transform(
        pts: list[tuple[int, int, float]], scale: float, dx: float, dy: float
    ) -> float:
        inv_s = 1.0 / scale
        acc = 0.0
        for y, x, v2 in pts:
            sy = cy + (y - cy - dy) * inv_s
            sx = cx + (x - cx - dx) * inv_s
            acc += abs(v2 - _bilinear_sample(g1, sy, sx))
        return acc / len(pts)

    # Coarse search: zoom s in [0.92, 1.08], normalized pan |dx|/w + |dy|/h <= 0.08
    coarse_scales = (0.92, 0.96, 1.0, 1.04, 1.08)
    coarse_fracs = (-0.06, -0.03, 0.0, 0.03, 0.06)
    best_mae = raw_mae
    best_params = (1.0, 0.0, 0.0)

    for s in coarse_scales:
        for fx in coarse_fracs:
            for fy in coarse_fracs:
                if abs(fx) + abs(fy) > 0.0801:
                    continue
                if s == 1.0 and fx == 0.0 and fy == 0.0:
                    continue
                mae = _eval_transform(coarse_pts, s, fx * w, fy * h)
                if mae < best_mae:
                    best_mae = mae
                    best_params = (s, fx, fy)

    # Fine refinement around best coarse transform
    bs, bfx, bfy = best_params
    fine_mae = raw_mae
    for ds in (-0.02, -0.01, 0.0, 0.01, 0.02):
        s = bs + ds
        if s < 0.88 or s > 1.14:
            continue
        for dfx in (-0.015, -0.0075, 0.0, 0.0075, 0.015):
            fx = bfx + dfx
            for dfy in (-0.015, -0.0075, 0.0, 0.0075, 0.015):
                fy = bfy + dfy
                if abs(fx) + abs(fy) > 0.0801:
                    continue
                mae = _eval_transform(full_pts, s, fx * w, fy * h)
                if mae < fine_mae:
                    fine_mae = mae

    return (raw_mae, fine_mae)


def detect_ken_burns_or_static_motion(
    grids: Sequence[list[list[float]]],
) -> tuple[bool, str]:
    """
    Detects static-image slideshows and Ken Burns (pure global zoom/pan-only) videos
    by checking whether consecutive sampled frames can be explained almost entirely by
    a global 2D similarity transform (zoom + slow pan) with negligible non-rigid residual
    motion. Genuine football action footage has independent subject/ball/limb movement
    and parallax that cannot be cancelled by a single global zoom/pan.
    Returns `(is_static_or_ken_burns, reason)`.
    """
    if len(grids) < 2:
        return (False, "ok")

    small_grids = [_downsample_grid(g) for g in grids]
    h = len(small_grids[0])
    w = len(small_grids[0][0]) if h else 0
    if h < 12 or w < 12:
        return (False, "ok")

    num_pairs = len(small_grids) - 1
    static_or_kb_pairs = 0
    kb_only_pairs = 0

    for idx in range(num_pairs):
        raw_mae, aligned_mae = _pair_global_similarity_residual(
            small_grids[idx], small_grids[idx + 1]
        )
        if raw_mae < 1.2:
            static_or_kb_pairs += 1
        elif aligned_mae < 4.5 and aligned_mae <= raw_mae * 0.42:
            static_or_kb_pairs += 1
            kb_only_pairs += 1

    threshold = 1 if num_pairs == 1 else max(2, math.ceil(num_pairs * 0.6))
    if static_or_kb_pairs >= threshold:
        if kb_only_pairs > 0:
            return (True, "static or Ken Burns zoom/pan-only video detected")
        return (True, "static or slideshow video detected (insufficient dynamic motion)")

    return (False, "ok")


def analyze_sampled_frames(frames: Sequence[Any]) -> tuple[bool, str]:
    """
    Validates a sequence of sampled frames for stream health, letterboxing/pillarboxing,
    blank/frozen content, static corner watermark overlays, and static/Ken Burns
    zoom/pan-only motion. Returns `(is_clean, reason)`.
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

    # Check for static slideshow or Ken Burns (global zoom/pan-only) still-image motion
    is_kb, kb_reason = detect_ken_burns_or_static_motion(grids)
    if is_kb:
        return (False, kb_reason)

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
    sanitized = _COOKIES_CLI_ARG_RE.sub(r"\1[REDACTED_COOKIES_PATH]", sanitized)
    sanitized = _COOKIE_PATH_RE.sub("[REDACTED_COOKIES_PATH]", sanitized)
    sanitized = redact_common_secrets(sanitized, secrets=env_secrets)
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
        meta_blob = " ".join(
            str(video.get(k) or "") for k in ("url", "title", "description", "tags")
        )
        if _is_non_action_stock_metadata(meta_blob)[0]:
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
        meta_blob = " ".join(str(hit.get(k) or "") for k in ("tags", "pageURL", "type"))
        if _is_non_action_stock_metadata(meta_blob)[0]:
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
    circuit_breaker: RateLimitCircuitBreaker | None = None,
    request_delay_sec: float = 0.0,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> list[dict[str, Any]]:
    """
    Searches Wikimedia Commons for CC0/CC-BY vertical 9:16 HD football videos only.
    Still images (Ken Burns candidates) and non-action subjects are rejected.
    """
    is_off_brand_q, _ = is_off_brand_broll_text(query)
    if is_off_brand_q:
        return []

    gsrsearch = query if "filetype:" in query.lower() else f"{query} filetype:video"
    items = search_wikimedia_commons_items(
        gsrsearch,
        limit=limit,
        fetch_json_fn=_fetch_json,
        error_prefix=f"wikimedia search failed for {query!r}",
        redact_fn=redact_sensitive_text,
        errors=errors,
        request_delay_sec=request_delay_sec,
        sleep_fn=sleep_fn,
        circuit_breaker=circuit_breaker,
    )

    candidates: list[dict[str, Any]] = []
    for item in items:
        title = item["title"]
        mime = item["mime"]
        download_url = item["download_url"]
        desc = item["description"]
        attribution = item["artist"] or item["credit"] or "Wikimedia Commons"

        is_off_brand_meta, _ = is_off_brand_broll_clip(
            title, metadata={"title": title, "description": desc, "url": download_url}
        )
        if is_off_brand_meta:
            continue

        if _is_non_action_stock_metadata(f"{title} {desc}")[0]:
            continue

        try:
            w = int(item["width"] or 0)
            h = int(item["height"] or 0)
        except (TypeError, ValueError):
            continue

        clean_title = item["clean_title"]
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
        else:
            # Reject still images (WIKIMEDIA_IMAGE_MIMES) to prevent Ken Burns photo clips.
            continue

        candidates.append(
            {
                "source": "wikimedia",
                "media_type": media_type,
                "slug": f"wikimedia_{stem}",
                "label": clean_title,
                "download_url": download_url,
                "source_url": item["description_url"],
                "width": w,
                "height": h,
                "license": item["license_short"] or "CC-BY",
                "license_url": item["license_url"],
                "attribution": attribution,
                "metadata": {"title": clean_title, "description": desc},
            }
        )

    candidates.sort(key=lambda c: -(c["width"] * c["height"]))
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
    target_player: str | None = None,
) -> bool:
    """
    Downloads a Pexels/Pixabay/Wikimedia real video candidate, applies strict 9:16 HD +
    off-brand + frame-level inspection (including static/Ken Burns rejection), trims to
    H.264 yuv420p, and records audit & attribution metadata.
    """
    src = cand["source"]
    slug = cand["slug"]
    label = target_player or cand.get("label", slug)
    source_url = cand.get("source_url", "")
    player_slug = player_name_to_slug(target_player) if target_player else ""

    if slug in existing_slugs or slug.replace("_", "") in existing_slugs:
        _bump_source_count(report, src, "skipped")
        return False
    if player_slug and (
        player_slug in existing_slugs or player_slug.replace("_", "") in existing_slugs
    ):
        _bump_source_count(report, src, "skipped")
        return False

    if cand.get("media_type") == "image":
        _bump_source_count(report, src, "rejected")
        report.rejected.append(
            asdict(
                ClipAuditEntry(
                    player=label,
                    slug=slug,
                    status="rejected",
                    reason="static image / Ken Burns conversion disabled (real video action clips only)",
                    source=src,
                    source_url=source_url,
                )
            )
        )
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
        raw_path = os.path.join(tmp_dir, f"raw_{slug[:24]}.mp4")
        try:
            _download_http_stream(cand["download_url"], raw_path)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            _bump_source_count(report, src, "errors")
            report.errors.append(
                f"{src} download failed for {label}: {redact_sensitive_text(str(exc))}"
            )
            return False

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
        if player_slug:
            existing_slugs.add(player_slug)
            existing_slugs.add(player_slug.replace("_", ""))
        _bump_source_count(report, src, "accepted")
        rel_out = os.path.relpath(final_path, BASE_DIR)
        report.accepted.append(
            asdict(
                ClipAuditEntry(
                    player=label,
                    slug=player_slug or slug,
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
            "slug": player_slug or slug,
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


def resolve_replenishment_limit(
    requested_limit: int,
    *,
    broll_dir: str = BROLL_DIR,
    min_real_hd_clips: int = MIN_HEALTHY_HD_BROLL_POOL,
    max_replenish_limit: int = DEFAULT_MAX_REPLENISH_LIMIT,
) -> int:
    """
    Computes the effective per-run fetch limit in replenishment mode.
    When active real preferred HD clips are below `min_real_hd_clips`, raises the limit
    to cover the deficit (capped at `max_replenish_limit`).
    """
    health = get_broll_pool_health(broll_dir=broll_dir, min_hd_clips=min_real_hd_clips)
    real_hd = int(health.get("real_preferred_hd_count", 0))
    if real_hd >= min_real_hd_clips:
        return requested_limit
    deficit = min_real_hd_clips - real_hd
    return min(max_replenish_limit, max(requested_limit, deficit))


def run_pipeline(
    players: Sequence[str],
    *,
    broll_dir: str = BROLL_DIR,
    manifest_path: str | None = DEFAULT_MANIFEST_PATH,
    limit: int = 5,
    max_per_player: int = MAX_CLIPS_PER_PLAYER,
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
    replenish: bool = False,
    min_peak_market_value: float | None = MIN_PEAK_MARKET_VALUE_EUR,
    players_catalog_path: str | None = None,
    wikimedia_request_delay_sec: float = DEFAULT_WIKIMEDIA_REQUEST_DELAY_SEC,
    wikimedia_max_rate_limit_failures: int = DEFAULT_RATE_LIMIT_CIRCUIT_BREAKER_THRESHOLD,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> PipelineReport:
    """Executes the multi-source footballer & pitch b-roll fetching, filtering, and trimming pipeline."""
    report = PipelineReport(dry_run=dry_run, requested_players=list(players))
    os.makedirs(broll_dir, exist_ok=True)
    effective_limit = (
        resolve_replenishment_limit(limit, broll_dir=broll_dir) if replenish else limit
    )
    limit = effective_limit
    # Strictly cap at 1 b-roll clip per player.
    effective_max_per_player = min(max(1, int(max_per_player)), MAX_CLIPS_PER_PLAYER)
    eligible_players, excluded_mv = filter_players_by_peak_market_value(
        players,
        min_peak_market_value=min_peak_market_value,
        players_catalog_path=players_catalog_path,
    )
    if excluded_mv:
        report.skipped_market_value.extend(excluded_mv)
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
                report.setup_diagnostics.append(
                    "PEXELS_API_KEY is not configured; skipped Pexels stock B-roll source. "
                    "Add GitHub secret PEXELS_API_KEY to enable."
                )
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
                report.setup_diagnostics.append(
                    "PIXABAY_API_KEY is not configured; skipped Pixabay stock B-roll source. "
                    "Add GitHub secret PIXABAY_API_KEY to enable."
                )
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
            wiki_circuit_breaker = RateLimitCircuitBreaker(
                threshold=wikimedia_max_rate_limit_failures
            )
            wiki_query_specs: list[tuple[str, str | None]] = [
                (q, None) for q in DEFAULT_WIKIMEDIA_FOOTBALL_QUERIES
            ]
            for p in list(eligible_players)[:6]:
                if p and (include_existing or not has_existing_clip(p, existing_slugs)):
                    wiki_query_specs.insert(0, (f"{p} football", p))
            wiki_requests_sent = 0
            for query, target_player in wiki_query_specs:
                if total_saved >= limit or wiki_circuit_breaker.tripped:
                    break
                if (
                    target_player
                    and not include_existing
                    and has_existing_clip(target_player, existing_slugs)
                ):
                    continue
                s_errs = []
                delay_sec = wikimedia_request_delay_sec if wiki_requests_sent > 0 else 0.0
                wiki_requests_sent += 1
                cands = search_wikimedia_candidates(
                    query,
                    limit=max(limit - total_saved, 6),
                    errors=s_errs,
                    circuit_breaker=wiki_circuit_breaker,
                    request_delay_sec=delay_sec,
                    sleep_fn=sleep_fn,
                )
                if s_errs:
                    report.errors.extend(s_errs)
                    _bump_source_count(report, "wikimedia", "errors")
                if wiki_circuit_breaker.tripped:
                    break
                saved_for_query_player = 0
                for cand in cands:
                    if total_saved >= limit:
                        break
                    if target_player and saved_for_query_player >= effective_max_per_player:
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
                        target_player=target_player,
                    ):
                        total_saved += 1
                        if target_player:
                            saved_for_query_player += 1

        elif source_name == "ytdlp":
            if not effective_cookies:
                if require_cookies_for_ytdlp and not dry_run:
                    report.setup_diagnostics.append(
                        "YTDLP_COOKIES_B64 is not configured; skipped yt-dlp because "
                        "--require-cookies-for-ytdlp is enabled. Add GitHub secret "
                        "YTDLP_COOKIES_B64 to enable authenticated yt-dlp downloads."
                    )
                    _bump_source_count(report, "ytdlp", "skipped")
                    continue
                report.setup_diagnostics.append(
                    "YTDLP_COOKIES_B64 is not configured; running yt-dlp unauthenticated "
                    f"with a {blocking_threshold}-failure blocking circuit breaker. Add "
                    "GitHub secret YTDLP_COOKIES_B64 to improve YouTube reliability."
                )

            consecutive_blocking_failures = 0
            for player in eligible_players:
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
                    if saved_for_player >= effective_max_per_player or total_saved >= limit:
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
                        candidates = sorted(
                            candidates,
                            key=score_football_action_candidate,
                            reverse=True,
                        )

                    for entry in candidates:
                        if saved_for_player >= effective_max_per_player or total_saved >= limit:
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
    if report.skipped_market_value:
        print(f"Skipped (peak market value filter): {len(report.skipped_market_value)}")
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
    if report.setup_diagnostics:
        print(f"Setup diagnostics: {len(report.setup_diagnostics)}")
        for note in report.setup_diagnostics:
            print(f"  [SETUP] {note}")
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
        default=MAX_CLIPS_PER_PLAYER,
        help="Maximum clips to fetch per footballer (strictly 1)",
    )
    parser.add_argument(
        "--min-peak-market-value",
        type=float,
        default=float(MIN_PEAK_MARKET_VALUE_EUR),
        help=(
            "Minimum player peak market value in EUR (strictly greater than; "
            f"default: {MIN_PEAK_MARKET_VALUE_EUR} for > 50M EUR). Set to 0 to disable."
        ),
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
        "--require-cookies-for-ytdlp",
        action="store_true",
        help=(
            "Skip yt-dlp when no cookies file is configured (disabled by default; "
            "unauthenticated yt-dlp relies on the consecutive blocking-failure circuit breaker)"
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
        "--replenish",
        action="store_true",
        help=(
            "Replenishment mode: automatically raise --limit when real preferred HD clips "
            f"are below MIN_HEALTHY_HD_BROLL_POOL ({MIN_HEALTHY_HD_BROLL_POOL})"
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
    if args.max_per_player != MAX_CLIPS_PER_PLAYER:
        parser.error(
            f"--max-per-player must be {MAX_CLIPS_PER_PLAYER} "
            "(at most 1 b-roll clip per player is allowed)"
        )
    if args.min_peak_market_value < 0:
        parser.error("--min-peak-market-value must be >= 0")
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
                min_peak_market_value=args.min_peak_market_value,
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
        require_cookies_for_ytdlp=args.require_cookies_for_ytdlp,
        replenish=args.replenish,
        min_peak_market_value=args.min_peak_market_value,
    )

    eligible_players = max(
        0,
        sum(1 for p in report.requested_players if player_name_to_slug(p))
        - len(report.skipped_existing)
        - len(report.skipped_market_value),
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

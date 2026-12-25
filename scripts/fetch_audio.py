#!/usr/bin/env python3
"""
Playmaker Multi-Source Royalty-Free Music Ingestion & Normalization Pipeline.

Ingests CC0 / royalty-free background music tracks into `assets/audio/` (which
automatically syncs to `video_engine/public/assets/audio/` via symlink):
  1. Pixabay Audio / Music API (when PIXABAY_API_KEY is set; optional)
  2. Wikimedia Commons CC0 / CC-BY audio search
  3. Deterministic procedural CC0 stadium-beat synthesizer fallback

Every ingested track is:
- Verified commercial-safe (CC0 or CC-BY without NC/ND restrictions)
- Filtered to exclude SFX filename tokens (`whoosh`, `chime`, `impact`, `tick`, `sfx`)
- Normalized to `-14 LUFS` via FFmpeg `loudnorm`
- Validated for duration >= 5.0s and compressed size <= 2 MB
- Recorded with source & attribution metadata in `private/audio_manifest.json`
"""

from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import wave
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from typing import Any

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.audio_manager import (  # noqa: E402
    AUDIO_DIR,
    MIN_TRACK_DURATION_SEC,
    MIN_TRACK_SIZE_BYTES,
    _get_audio_duration,
    _is_sfx_filename,
)
from scripts.render_helpers import get_ffmpeg_exe  # noqa: E402

DEFAULT_AUDIO_MANIFEST_PATH = os.path.join(BASE_DIR, "private", "audio_manifest.json")
MAX_TRACK_SIZE_BYTES = 2 * 1024 * 1024  # 2 MB cap per compressed track
TARGET_LUFS = -14.0
DEFAULT_TRACK_DURATION_SEC = 12.0
DEFAULT_HTTP_USER_AGENT = "PlaymakerAudioCurator/1.0 (https://footyarcade.com)"

PIXABAY_AUDIO_SEARCH_URL = "https://pixabay.com/api/"
WIKIMEDIA_API_URL = "https://commons.wikimedia.org/w/api.php"

ALLOWED_AUDIO_MIME_PREFIXES = (
    "audio/mpeg",
    "audio/mp3",
    "audio/ogg",
    "audio/wav",
    "audio/x-wav",
    "audio/flac",
    "application/ogg",
)

DEFAULT_AUDIO_QUERIES: tuple[str, ...] = (
    "upbeat electronic sport instrumental",
    "energetic hip hop beat loop",
    "stadium synthwave pulse",
    "drum percussion workout groove",
)

_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_SENSITIVE_KEY_PARAM_RE = re.compile(r"([?&](?:key|api_key|token)=)[^&\s]+", re.IGNORECASE)
_SENSITIVE_HEADER_RE = re.compile(
    r"((?:set-)?cookie|authorization|x-api-key)\s*[:=]\s*[^\r\n]+",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class ProceduralTrackSpec:
    slug: str
    title: str
    bpm: float
    root_hz: float
    scale_ratios: tuple[float, ...]
    style: str  # "phonk" | "trap" | "synthwave" | "house" | "anthem" | "percussion"
    duration_sec: float = DEFAULT_TRACK_DURATION_SEC


PROCEDURAL_AUDIO_PRESETS: tuple[ProceduralTrackSpec, ...] = (
    ProceduralTrackSpec(
        slug="matchday_pulse_drive",
        title="Matchday Pulse Drive",
        bpm=128.0,
        root_hz=55.0,
        scale_ratios=(1.0, 1.189, 1.335, 1.498, 1.782),
        style="phonk",
    ),
    ProceduralTrackSpec(
        slug="stadium_floodlight_groove",
        title="Stadium Floodlight Groove",
        bpm=124.0,
        root_hz=65.41,
        scale_ratios=(1.0, 1.122, 1.335, 1.498, 1.682),
        style="house",
    ),
    ProceduralTrackSpec(
        slug="derby_night_trap",
        title="Derby Night Trap",
        bpm=136.0,
        root_hz=49.0,
        scale_ratios=(1.0, 1.059, 1.335, 1.498, 1.587),
        style="trap",
    ),
    ProceduralTrackSpec(
        slug="emerald_pitch_synthwave",
        title="Emerald Pitch Synthwave",
        bpm=118.0,
        root_hz=73.42,
        scale_ratios=(1.0, 1.189, 1.335, 1.498, 1.782),
        style="synthwave",
    ),
    ProceduralTrackSpec(
        slug="champions_tunnel_anthem",
        title="Champions Tunnel Anthem",
        bpm=126.0,
        root_hz=58.27,
        scale_ratios=(1.0, 1.122, 1.260, 1.498, 1.682),
        style="anthem",
    ),
    ProceduralTrackSpec(
        slug="overtime_percussion_rush",
        title="Overtime Percussion Rush",
        bpm=132.0,
        root_hz=61.74,
        scale_ratios=(1.0, 1.189, 1.335, 1.498, 1.782),
        style="percussion",
    ),
    ProceduralTrackSpec(
        slug="kickoff_electro_bounce",
        title="Kickoff Electro Bounce",
        bpm=122.0,
        root_hz=51.91,
        scale_ratios=(1.0, 1.189, 1.335, 1.498, 1.682),
        style="house",
    ),
    ProceduralTrackSpec(
        slug="penalty_box_phonk",
        title="Penalty Box Phonk",
        bpm=130.0,
        root_hz=46.25,
        scale_ratios=(1.0, 1.059, 1.335, 1.498, 1.782),
        style="phonk",
    ),
    ProceduralTrackSpec(
        slug="tactical_tempo_wave",
        title="Tactical Tempo Wave",
        bpm=120.0,
        root_hz=69.30,
        scale_ratios=(1.0, 1.122, 1.335, 1.498, 1.682),
        style="synthwave",
    ),
    ProceduralTrackSpec(
        slug="final_whistle_hype",
        title="Final Whistle Hype",
        bpm=134.0,
        root_hz=55.0,
        scale_ratios=(1.0, 1.189, 1.335, 1.498, 1.782),
        style="anthem",
    ),
    ProceduralTrackSpec(
        slug="warmup_drill_rhythm",
        title="Warmup Drill Rhythm",
        bpm=125.0,
        root_hz=65.41,
        scale_ratios=(1.0, 1.189, 1.335, 1.498, 1.782),
        style="percussion",
    ),
    ProceduralTrackSpec(
        slug="midnight_arena_bass",
        title="Midnight Arena Bass",
        bpm=129.0,
        root_hz=49.0,
        scale_ratios=(1.0, 1.122, 1.335, 1.498, 1.782),
        style="trap",
    ),
)


@dataclass
class AudioAuditEntry:
    slug: str
    source: str
    status: str  # "accepted" | "rejected" | "skipped"
    reason: str
    output_path: str = ""
    source_url: str = ""
    duration_sec: float | None = None
    size_bytes: int = 0
    license: str = ""
    attribution: str = ""


@dataclass
class AudioPipelineReport:
    dry_run: bool = False
    accepted: list[dict[str, Any]] = field(default_factory=list)
    rejected: list[dict[str, Any]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    source_counts: dict[str, dict[str, int]] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def redact_audio_secrets(text: str, *, secrets: Sequence[str] = ()) -> str:
    """Redacts API keys and auth headers from logs and audit summaries."""
    if not text:
        return ""
    sanitized = str(text)
    for secret in secrets:
        if secret and len(secret) >= 4:
            sanitized = sanitized.replace(secret, "[REDACTED_KEY]")
    sanitized = _SENSITIVE_KEY_PARAM_RE.sub(r"\1[REDACTED_KEY]", sanitized)
    sanitized = _SENSITIVE_HEADER_RE.sub(r"\1: [REDACTED]", sanitized)
    return sanitized[:400]


def slugify_audio_name(name: str) -> str:
    """Normalizes a track title into a safe ASCII snake_case slug."""
    cleaned = _NON_ALNUM_RE.sub("_", str(name or "").lower()).strip("_")
    cleaned = re.sub(r"_+", "_", cleaned)
    return cleaned[:64]


def is_allowed_audio_license(license_short: str, license_url: str = "") -> tuple[bool, str]:
    """
    Accepts CC0 / Public Domain and commercial-safe CC-BY licenses.
    Rejects NC (Non-Commercial), ND (No-Derivatives), or unknown licenses.
    """
    combined = f"{license_short} {license_url}".strip().lower()
    if not combined:
        return (False, "missing license metadata")
    if any(bad in combined for bad in ("-nc", "nc-", "noncommercial", "non-commercial", "-nd", "nd-")):
        return (False, f"non-commercial or no-derivatives license ({license_short})")
    if any(ok in combined for ok in ("cc0", "public domain", "pd-", "cc-zero", "pdm")):
        return (True, "CC0/Public Domain")
    if re.search(r"\bcc[\s_-]*by\b", combined):
        return (True, license_short or "CC-BY")
    return (False, f"unsupported license ({license_short})")


def _strip_html(raw: str) -> str:
    return re.sub(r"<[^>]+>", "", str(raw or "")).strip()


def _fetch_json(url: str, headers: dict[str, str] | None = None, timeout: float = 20.0) -> Any:
    req_headers = {"User-Agent": DEFAULT_HTTP_USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _download_http_stream(
    url: str,
    dest_path: str,
    headers: dict[str, str] | None = None,
    timeout: float = 45.0,
) -> None:
    req_headers = {"User-Agent": DEFAULT_HTTP_USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp, open(dest_path, "wb") as out_fh:
        shutil.copyfileobj(resp, out_fh)


def load_audio_manifest(manifest_path: str | None) -> dict[str, Any]:
    if not manifest_path or not os.path.exists(manifest_path):
        return {"tracks": {}}
    try:
        with open(manifest_path, encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict) and isinstance(data.get("tracks"), dict):
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return {"tracks": {}}


def save_audio_manifest(manifest_path: str | None, manifest: dict[str, Any]) -> None:
    if not manifest_path:
        return
    target_dir = os.path.dirname(os.path.abspath(manifest_path))
    os.makedirs(target_dir, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".audio_manifest_", suffix=".tmp", dir=target_dir)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(manifest, fh, indent=2, sort_keys=True)
            fh.write("\n")
        os.replace(tmp_path, manifest_path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def build_normalize_audio_cmd(
    input_path: str,
    output_path: str,
    *,
    target_lufs: float = TARGET_LUFS,
    max_duration_sec: float = 20.0,
    bitrate: str = "128k",
    ffmpeg_exe: str | None = None,
) -> list[str]:
    """
    Builds an FFmpeg command that normalizes audio to `-14 LUFS` (EBU R128 loudnorm)
    and outputs a compact MP3 or WAV track.
    """
    exe = ffmpeg_exe or get_ffmpeg_exe()
    dur_str = f"{float(max_duration_sec):.2f}".rstrip("0").rstrip(".") or "20"
    ext = os.path.splitext(output_path)[1].lower()
    cmd = [
        exe,
        "-y",
        "-i",
        input_path,
        "-t",
        dur_str,
        "-vn",
        "-af",
        f"loudnorm=I={target_lufs:.1f}:TP=-1.5:LRA=11",
        "-ar",
        "44100",
        "-ac",
        "2",
    ]
    if ext == ".wav":
        cmd.extend(["-c:a", "pcm_s16le", output_path])
    else:
        cmd.extend(["-c:a", "libmp3lame", "-b:a", bitrate, output_path])
    return cmd


def normalize_audio_track(
    input_path: str,
    output_path: str,
    *,
    target_lufs: float = TARGET_LUFS,
    max_duration_sec: float = 20.0,
    ffmpeg_exe: str | None = None,
    min_duration_sec: float = MIN_TRACK_DURATION_SEC,
    max_size_bytes: int = MAX_TRACK_SIZE_BYTES,
    timeout: float = 60.0,
) -> tuple[bool, float | None, int, str]:
    """
    Normalizes `input_path` to `-14 LUFS` atomically into `output_path` and validates
    duration (`>= 5s`) and size (`> 10 KB` and `<= 2 MB`).
    Returns `(success, duration_sec, size_bytes, reason)`.
    """
    if _is_sfx_filename(output_path):
        return (False, None, 0, "rejected SFX filename token")

    target_dir = os.path.dirname(os.path.abspath(output_path)) or "."
    os.makedirs(target_dir, exist_ok=True)
    ext = os.path.splitext(output_path)[1].lower() or ".mp3"
    fd, tmp_out = tempfile.mkstemp(prefix=".norm_audio_", suffix=ext, dir=target_dir)
    os.close(fd)

    try:
        cmd = build_normalize_audio_cmd(
            input_path,
            tmp_out,
            target_lufs=target_lufs,
            max_duration_sec=max_duration_sec,
            ffmpeg_exe=ffmpeg_exe,
        )
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
        except (OSError, subprocess.SubprocessError) as exc:
            return (False, None, 0, f"ffmpeg normalization error: {exc}")

        if res.returncode != 0 or not os.path.exists(tmp_out):
            tail = (res.stderr or "").strip().splitlines()[-1:] or ["unknown ffmpeg error"]
            return (False, None, 0, f"ffmpeg loudnorm failed (rc={res.returncode}): {tail[0]}")

        size_bytes = os.path.getsize(tmp_out)
        if size_bytes <= MIN_TRACK_SIZE_BYTES:
            return (False, None, size_bytes, f"track too small ({size_bytes} bytes)")
        if size_bytes > max_size_bytes:
            return (
                False,
                None,
                size_bytes,
                f"track exceeds size cap ({size_bytes} bytes > {max_size_bytes})",
            )

        duration = _get_audio_duration(tmp_out)
        if duration is not None and duration < min_duration_sec:
            return (
                False,
                duration,
                size_bytes,
                f"track duration {duration:.2f}s below minimum {min_duration_sec:.1f}s",
            )

        os.chmod(tmp_out, 0o644)
        os.replace(tmp_out, output_path)
        return (True, duration, size_bytes, "ok")
    finally:
        if os.path.exists(tmp_out):
            try:
                os.remove(tmp_out)
            except OSError:
                pass


def synthesize_procedural_wav(
    wav_path: str,
    spec: ProceduralTrackSpec,
    *,
    sample_rate: int = 22050,
) -> float:
    """
    Synthesizes a deterministic, rhythmic CC0 football-hype instrumental loop
    into a 16-bit mono PCM WAV file using pure Python stdlib (`math`, `struct`, `wave`).
    """
    total_samples = int(round(spec.duration_sec * sample_rate))
    beat_sec = 60.0 / spec.bpm
    step_sec = beat_sec / 4.0  # 16th-note grid

    # Deterministic pseudo-random noise sequence for hi-hat / snare transients
    frames = bytearray(total_samples * 2)
    rng_state = sum(ord(ch) * (i + 1) for i, ch in enumerate(spec.slug)) & 0xFFFFFFFF

    for idx in range(total_samples):
        t = idx / float(sample_rate)
        step_idx = int(t / step_sec)
        step_phase = (t % step_sec) / step_sec
        bar_step = step_idx % 16

        # Linear congruential noise for percussion
        rng_state = (1664525 * rng_state + 1013904223) & 0xFFFFFFFF
        noise = ((rng_state / 2147483648.0) - 1.0)

        sample = 0.0

        # 1. Kick drum on strong beats
        kick_steps = (0, 4, 8, 12) if spec.style in {"house", "anthem"} else (0, 6, 8, 14)
        if bar_step in kick_steps:
            kick_env = math.exp(-step_phase * 9.0)
            kick_freq = 44.0 + 95.0 * math.exp(-step_phase * 14.0)
            sample += 0.42 * kick_env * math.sin(2.0 * math.pi * kick_freq * step_phase * step_sec)

        # 2. Snare / clap on beats 2 and 4
        if bar_step in (4, 12):
            snare_env = math.exp(-step_phase * 11.0)
            sample += 0.22 * snare_env * (
                0.7 * noise + 0.3 * math.sin(2.0 * math.pi * 190.0 * t)
            )

        # 3. Crisp 16th/8th hi-hats
        if bar_step % 2 == 0 or (spec.style in {"trap", "phonk"} and bar_step in (3, 11, 15)):
            hat_env = math.exp(-step_phase * 22.0)
            sample += 0.08 * hat_env * noise

        # 4. Driving bassline following scale ratios
        bass_degree = (step_idx // 4 + (bar_step // 8)) % len(spec.scale_ratios)
        bass_freq = spec.root_hz * spec.scale_ratios[bass_degree]
        bass_env = 0.65 + 0.35 * math.exp(-step_phase * 4.5)
        bass_wave = math.sin(2.0 * math.pi * bass_freq * t) + 0.35 * math.sin(
            4.0 * math.pi * bass_freq * t
        )
        sample += 0.30 * bass_env * bass_wave

        # 5. Melodic lead / stadium synth arp
        arp_degree = (step_idx + (step_idx // 8)) % len(spec.scale_ratios)
        lead_freq = spec.root_hz * 4.0 * spec.scale_ratios[arp_degree]
        lead_env = math.exp(-step_phase * 3.8)
        if spec.style == "phonk":
            # Cowbell-inspired metallic harmonic
            lead_wave = math.sin(2.0 * math.pi * lead_freq * t) + 0.5 * math.sin(
                2.0 * math.pi * lead_freq * 1.498 * t
            )
        else:
            lead_wave = math.sin(2.0 * math.pi * lead_freq * t) + 0.25 * math.sin(
                6.0 * math.pi * lead_freq * t
            )
        sample += 0.16 * lead_env * lead_wave

        # Gentle fade-in / fade-out (0.2s) for seamless looping
        fade = 1.0
        if t < 0.2:
            fade = t / 0.2
        elif t > spec.duration_sec - 0.2:
            fade = max(0.0, (spec.duration_sec - t) / 0.2)

        clamped = max(-0.95, min(0.95, sample * fade))
        struct.pack_into("<h", frames, idx * 2, int(clamped * 32767))

    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))

    return spec.duration_sec


def search_pixabay_audio_candidates(
    query: str,
    *,
    api_key: str | None = None,
    limit: int = 5,
    errors: list[str] | None = None,
) -> list[dict[str, Any]]:
    """
    Searches Pixabay API for royalty-free music tracks when `PIXABAY_API_KEY` is configured.
    Gracefully returns `[]` without error when the API key is unset.
    """
    resolved_key = (api_key or os.environ.get("PIXABAY_API_KEY") or "").strip()
    if not resolved_key:
        return []

    params = urllib.parse.urlencode(
        {
            "key": resolved_key,
            "q": query,
            "media_type": "music",
            "per_page": max(limit * 3, 10),
            "safesearch": "true",
        }
    )
    url = f"{PIXABAY_AUDIO_SEARCH_URL}?{params}"
    try:
        payload = _fetch_json(url)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        if errors is not None:
            errors.append(
                f"pixabay audio search failed for {query!r}: "
                f"{redact_audio_secrets(str(exc), secrets=[resolved_key])}"
            )
        return []

    hits = payload.get("hits") if isinstance(payload, dict) else []
    candidates: list[dict[str, Any]] = []
    for hit in hits or []:
        if not isinstance(hit, dict):
            continue
        audio_url = str(hit.get("audio") or hit.get("previewURL") or hit.get("url") or "").strip()
        if not audio_url or not audio_url.startswith("http"):
            continue
        duration = hit.get("duration")
        try:
            dur_val = float(duration) if duration is not None else None
        except (TypeError, ValueError):
            dur_val = None
        if dur_val is not None and dur_val < MIN_TRACK_DURATION_SEC:
            continue
        title = str(hit.get("title") or hit.get("tags") or f"pixabay_{hit.get('id', 'track')}")
        slug = slugify_audio_name(f"pixabay_{hit.get('id', '')}_{title}")
        if not slug or _is_sfx_filename(f"{slug}.mp3"):
            continue
        candidates.append(
            {
                "source": "pixabay",
                "slug": slug,
                "title": title,
                "download_url": audio_url,
                "source_url": str(hit.get("pageURL") or audio_url),
                "duration": dur_val,
                "license": "Pixabay Content License (Royalty-Free)",
                "attribution": str(hit.get("user") or "Pixabay Artist"),
            }
        )
    return candidates


def search_wikimedia_audio_candidates(
    query: str,
    *,
    limit: int = 8,
    errors: list[str] | None = None,
) -> list[dict[str, Any]]:
    """
    Searches Wikimedia Commons for CC0 / CC-BY instrumental music audio files.
    """
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrlimit": str(max(limit * 3, 12)),
            "gsrsearch": f"{query} filetype:audio",
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
        }
    )
    url = f"{WIKIMEDIA_API_URL}?{params}"
    try:
        payload = _fetch_json(url)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
        if errors is not None:
            errors.append(
                f"wikimedia audio search failed for {query!r}: {redact_audio_secrets(str(exc))}"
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
        if not any(mime.startswith(prefix) for prefix in ALLOWED_AUDIO_MIME_PREFIXES):
            continue
        download_url = str(info.get("url") or "").strip()
        if not download_url:
            continue
        extmeta = info.get("extmetadata") or {}
        lic_short = _strip_html((extmeta.get("LicenseShortName") or {}).get("value", ""))
        lic_url = _strip_html((extmeta.get("LicenseUrl") or {}).get("value", ""))
        ok_lic, _ = is_allowed_audio_license(lic_short, lic_url)
        if not ok_lic:
            continue
        artist = _strip_html((extmeta.get("Artist") or {}).get("value", "")) or "Wikimedia Commons"
        clean_title = re.sub(r"^File:", "", title, flags=re.IGNORECASE)
        stem = os.path.splitext(clean_title)[0]
        slug = slugify_audio_name(f"wikimedia_{stem}")
        if not slug or _is_sfx_filename(f"{slug}.mp3"):
            continue
        candidates.append(
            {
                "source": "wikimedia",
                "slug": slug,
                "title": stem,
                "download_url": download_url,
                "source_url": str(info.get("descriptionurl") or download_url),
                "license": lic_short or "CC-BY",
                "license_url": lic_url,
                "attribution": artist,
            }
        )
    return candidates


def _bump_source_count(report: AudioPipelineReport, source: str, field_name: str) -> None:
    bucket = report.source_counts.setdefault(
        source, {"attempted": 0, "accepted": 0, "rejected": 0, "skipped": 0, "errors": 0}
    )
    bucket[field_name] = bucket.get(field_name, 0) + 1


def run_audio_pipeline(
    *,
    audio_dir: str = AUDIO_DIR,
    manifest_path: str | None = DEFAULT_AUDIO_MANIFEST_PATH,
    limit: int = 8,
    sources: Sequence[str] = ("pixabay", "wikimedia", "procedural"),
    queries: Sequence[str] = DEFAULT_AUDIO_QUERIES,
    target_lufs: float = TARGET_LUFS,
    max_duration_sec: float = 16.0,
    dry_run: bool = False,
    ffmpeg_exe: str | None = None,
    pixabay_api_key: str | None = None,
) -> AudioPipelineReport:
    """
    Executes the multi-source royalty-free music ingestion & normalization pipeline.
    """
    report = AudioPipelineReport(dry_run=dry_run)
    os.makedirs(audio_dir, exist_ok=True)
    manifest = load_audio_manifest(manifest_path)

    existing_stems = {
        os.path.splitext(f)[0].lower()
        for f in os.listdir(audio_dir)
        if not f.startswith(".")
    }
    saved = 0

    def _try_ingest_remote_candidate(cand: dict[str, Any]) -> bool:
        nonlocal saved
        src = cand["source"]
        slug = cand["slug"]
        if slug in existing_stems:
            _bump_source_count(report, src, "skipped")
            return False

        _bump_source_count(report, src, "attempted")
        if dry_run:
            saved += 1
            return True

        out_path = os.path.join(audio_dir, f"{slug}.mp3")
        tmp_dir = tempfile.mkdtemp(prefix=f"footy_audio_{slug}_")
        try:
            raw_path = os.path.join(tmp_dir, "raw_input")
            try:
                _download_http_stream(cand["download_url"], raw_path)
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                _bump_source_count(report, src, "errors")
                report.errors.append(
                    f"{src} audio download failed for {slug}: {redact_audio_secrets(str(exc))}"
                )
                return False

            ok, dur, size_bytes, reason = normalize_audio_track(
                raw_path,
                out_path,
                target_lufs=target_lufs,
                max_duration_sec=max_duration_sec,
                ffmpeg_exe=ffmpeg_exe,
            )
            if not ok:
                _bump_source_count(report, src, "rejected")
                report.rejected.append(
                    asdict(
                        AudioAuditEntry(
                            slug=slug,
                            source=src,
                            status="rejected",
                            reason=reason,
                            source_url=cand.get("source_url", ""),
                            duration_sec=dur,
                            size_bytes=size_bytes,
                            license=cand.get("license", ""),
                            attribution=cand.get("attribution", ""),
                        )
                    )
                )
                return False

            existing_stems.add(slug)
            saved += 1
            _bump_source_count(report, src, "accepted")
            rel_out = os.path.relpath(out_path, BASE_DIR)
            entry = AudioAuditEntry(
                slug=slug,
                source=src,
                status="accepted",
                reason="ok",
                output_path=rel_out,
                source_url=cand.get("source_url", ""),
                duration_sec=dur,
                size_bytes=size_bytes,
                license=cand.get("license", ""),
                attribution=cand.get("attribution", ""),
            )
            report.accepted.append(asdict(entry))
            manifest.setdefault("tracks", {})[os.path.basename(out_path)] = {
                "slug": slug,
                "source": src,
                "title": cand.get("title", slug),
                "source_url": cand.get("source_url", ""),
                "license": cand.get("license", ""),
                "attribution": cand.get("attribution", ""),
                "duration_sec": dur,
                "size_bytes": size_bytes,
                "target_lufs": target_lufs,
                "fetched_at": datetime.datetime.now(datetime.UTC).isoformat(),
            }
            return True
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    for source in sources:
        if saved >= limit:
            break
        src_name = source.strip().lower()
        if src_name == "pixabay":
            key = (pixabay_api_key or os.environ.get("PIXABAY_API_KEY") or "").strip()
            if not key:
                _bump_source_count(report, "pixabay", "skipped")
                continue
            for q in queries:
                if saved >= limit:
                    break
                search_errs: list[str] = []
                cands = search_pixabay_audio_candidates(
                    q, api_key=key, limit=limit - saved, errors=search_errs
                )
                if search_errs:
                    report.errors.extend(search_errs)
                    _bump_source_count(report, "pixabay", "errors")
                for cand in cands:
                    if saved >= limit:
                        break
                    _try_ingest_remote_candidate(cand)

        elif src_name == "wikimedia":
            for q in queries:
                if saved >= limit:
                    break
                search_errs = []
                cands = search_wikimedia_audio_candidates(
                    q, limit=limit - saved, errors=search_errs
                )
                if search_errs:
                    report.errors.extend(search_errs)
                    _bump_source_count(report, "wikimedia", "errors")
                for cand in cands:
                    if saved >= limit:
                        break
                    _try_ingest_remote_candidate(cand)

        elif src_name == "procedural":
            for spec in PROCEDURAL_AUDIO_PRESETS:
                if saved >= limit:
                    break
                slug = f"procedural_{spec.slug}"
                if slug in existing_stems:
                    _bump_source_count(report, "procedural", "skipped")
                    continue
                _bump_source_count(report, "procedural", "attempted")
                if dry_run:
                    saved += 1
                    continue

                out_path = os.path.join(audio_dir, f"{slug}.mp3")
                tmp_dir = tempfile.mkdtemp(prefix=f"footy_proc_audio_{slug}_")
                try:
                    raw_wav = os.path.join(tmp_dir, f"{slug}.wav")
                    synthesize_procedural_wav(raw_wav, spec)
                    ok, dur, size_bytes, reason = normalize_audio_track(
                        raw_wav,
                        out_path,
                        target_lufs=target_lufs,
                        max_duration_sec=max_duration_sec,
                        ffmpeg_exe=ffmpeg_exe,
                    )
                    if not ok:
                        _bump_source_count(report, "procedural", "rejected")
                        report.rejected.append(
                            asdict(
                                AudioAuditEntry(
                                    slug=slug,
                                    source="procedural",
                                    status="rejected",
                                    reason=reason,
                                    duration_sec=dur,
                                    size_bytes=size_bytes,
                                    license="CC0-1.0",
                                    attribution="Playmaker Procedural Stadium Audio",
                                )
                            )
                        )
                        continue

                    existing_stems.add(slug)
                    saved += 1
                    _bump_source_count(report, "procedural", "accepted")
                    rel_out = os.path.relpath(out_path, BASE_DIR)
                    report.accepted.append(
                        asdict(
                            AudioAuditEntry(
                                slug=slug,
                                source="procedural",
                                status="accepted",
                                reason="ok",
                                output_path=rel_out,
                                duration_sec=dur or spec.duration_sec,
                                size_bytes=size_bytes,
                                license="CC0-1.0",
                                attribution="Playmaker Procedural Stadium Audio",
                            )
                        )
                    )
                    manifest.setdefault("tracks", {})[os.path.basename(out_path)] = {
                        "slug": slug,
                        "source": "procedural",
                        "title": spec.title,
                        "license": "CC0-1.0",
                        "attribution": "Playmaker Procedural Stadium Audio",
                        "duration_sec": dur or spec.duration_sec,
                        "size_bytes": size_bytes,
                        "target_lufs": target_lufs,
                        "fetched_at": datetime.datetime.now(datetime.UTC).isoformat(),
                    }
                finally:
                    shutil.rmtree(tmp_dir, ignore_errors=True)

    if not dry_run and report.accepted and manifest_path:
        save_audio_manifest(manifest_path, manifest)

    return report


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Ingest and normalize (-14 LUFS) royalty-free background music tracks."
    )
    parser.add_argument("--audio-dir", type=str, default=AUDIO_DIR)
    parser.add_argument("--manifest", type=str, default=DEFAULT_AUDIO_MANIFEST_PATH)
    parser.add_argument("--limit", type=int, default=4, help="Maximum new tracks to add (default: 4)")
    parser.add_argument(
        "--sources",
        type=str,
        default="pixabay,wikimedia,procedural",
        help="Comma-separated source priority list (default: pixabay,wikimedia,procedural)",
    )
    parser.add_argument("--target-lufs", type=float, default=TARGET_LUFS)
    parser.add_argument("--max-duration", type=float, default=16.0)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--json-summary", type=str, default=None)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    if args.limit < 1:
        parser.error("--limit must be >= 1")

    sources = [s.strip().lower() for s in args.sources.split(",") if s.strip()]
    report = run_audio_pipeline(
        audio_dir=args.audio_dir,
        manifest_path=args.manifest,
        limit=args.limit,
        sources=sources,
        target_lufs=args.target_lufs,
        max_duration_sec=args.max_duration,
        dry_run=args.dry_run,
    )

    if args.json_summary:
        summary_dir = os.path.dirname(os.path.abspath(args.json_summary))
        if summary_dir:
            os.makedirs(summary_dir, exist_ok=True)
        with open(args.json_summary, "w", encoding="utf-8") as fh:
            json.dump(report.to_dict(), fh, indent=2)
            fh.write("\n")

    print(
        f"🎵 Audio Refresh Summary: accepted={len(report.accepted)}, "
        f"rejected={len(report.rejected)}, errors={len(report.errors)}, "
        f"sources={report.source_counts}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

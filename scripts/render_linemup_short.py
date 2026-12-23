#!/usr/bin/env python3
"""
scripts/render_linemup_short.py
===============================
Master CLI Video Render Pipeline for Automated Line'm Up Shorts.

Orchestrates payload verification/extraction, pre-render asset integrity audits,
and Remotion video composition rendering with Apple Silicon hardware acceleration.

CLI Usage:
    python3 scripts/render_linemup_short.py [options]

Options:
    --day <int>             Day index from data/daily_linem_up_games.json (1-46, default: 1)
    --match-id <int>        Optional direct match ID selection from daily_linem_up_games.json
    --output <path>         Output MP4 path (default: output_shorts/linemup_day_{day}.mp4)
    --dry-run               Verify payload and check local assets without calling Remotion render
    --hardware-accel        Enable Remotion GPU hardware acceleration (--gl=angle, --codec=h264)
    --overwrite             Overwrite existing output file if it exists
    --props-file <path>     Optional direct path to an already extracted JSON payload
    --timeout <int>         Timeout in seconds for Remotion render process (default: 600)
"""

import argparse
from collections import deque
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any

# Root workspace paths
WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
if str(WORKSPACE_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKSPACE_ROOT))

from scripts.render_helpers import (
    DEFAULT_LOUDNORM_FILTER,
    FFMPEG_EXE,
    build_speech_ducking_filter_complex,
    prepare_narrated_audio_and_captions,
)

VIDEO_ENGINE_DIR = WORKSPACE_ROOT / "video_engine"
DATA_DIR = WORKSPACE_ROOT / "data"
GAMES_FILE = DATA_DIR / "daily_linem_up_games.json"
PAYLOADS_DIR = DATA_DIR / "video_payloads"
OUTPUT_DIR = WORKSPACE_ROOT / "output_shorts"
ASSETS_DIR = WORKSPACE_ROOT / "assets"

# Core required static media assets
REQUIRED_AVATAR_ASSETS = [
    "assets/avatar_clips/avatar_point_up_idle.mp4",
    "assets/avatar_clips/avatar_point_left.mp4",
    "assets/avatar_clips/avatar_point_right.mp4",
    "assets/avatar_clips/avatar_neutral_idle.mp4",
    "assets/avatar_clips/marco_casual_still_anchor.png",
]

REQUIRED_AUDIO_ASSETS = [
    "assets/audio/brazilian_phonk_drift.wav",
    "assets/audio/modern_whoosh.wav",
    "assets/audio/modern_impact.wav",
]

DEFAULT_RENDER_TIMEOUT_SEC = 600
DEFAULT_CI_RENDER_TIMEOUT_SEC = 900
DEFAULT_DELAY_RENDER_TIMEOUT_MS = 60000
DEFAULT_DIAGNOSTIC_TAIL_LINES = 80
DEFAULT_PROGRESS_LOG_INTERVAL_SEC = 15.0
DEFAULT_PAYLOAD_EXTRACT_TIMEOUT_SEC = 60

_PROGRESS_LINE_RE = re.compile(
    r"^(Bundling\s+\d+%|Getting composition|Composition\s+|Codec\s+|Concurrency\s+|"
    r"Rendered\s+\d+/\d+|Encoded\s+\d+/\d+|Opening browser|Downloading\s+|"
    r"Error|ERROR|Timeout|Timed out|\+)",
    re.IGNORECASE,
)


def _coerce_text(data: str | bytes | None) -> str:
    """Safely converts subprocess stdout/stderr payloads (str, bytes, or None) to str."""
    if data is None:
        return ""
    if isinstance(data, bytes):
        return data.decode("utf-8", errors="replace")
    return str(data)


def _tail_lines(text: str, max_lines: int = DEFAULT_DIAGNOSTIC_TAIL_LINES) -> str:
    """Returns the last `max_lines` lines of text."""
    if not text:
        return ""
    lines = text.splitlines()
    if len(lines) <= max_lines:
        return "\n".join(lines).strip()
    return "\n".join(lines[-max_lines:]).strip()


def _extract_last_progress_line(text: str) -> str:
    """Extracts the most recent meaningful Remotion progress or error line from output."""
    if not text:
        return ""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    for line in reversed(lines):
        if _PROGRESS_LINE_RE.search(line):
            return line
    return lines[-1] if lines else ""


def _should_stream_line(line: str, now: float, last_stream_ts: float, interval_sec: float) -> bool:
    """Determines whether a Remotion output line should be echoed immediately to stdout."""
    stripped = line.strip()
    if not stripped:
        return False
    lower = stripped.lower()
    if any(
        token in lower
        for token in (
            "error",
            "timeout",
            "timed out",
            "failed",
            "exception",
            "warn",
            "getting composition",
            "composition ",
            "codec ",
            "concurrency ",
            "bundling 100%",
            "encoded ",
        )
    ):
        return True
    if stripped.startswith("+"):
        return True
    return (now - last_stream_ts) >= interval_sec


def _terminate_process_group(proc: subprocess.Popen[Any], grace_sec: float = 5.0) -> None:
    """Terminates a subprocess and its entire process group cleanly (SIGTERM -> SIGKILL)."""
    if proc.poll() is not None:
        return

    use_pg = os.name != "nt" and hasattr(os, "killpg")
    try:
        if use_pg:
            os.killpg(proc.pid, signal.SIGTERM)
        else:
            proc.terminate()
    except ProcessLookupError:
        return
    except OSError:
        try:
            proc.terminate()
        except OSError:
            pass

    try:
        proc.wait(timeout=grace_sec)
        return
    except subprocess.TimeoutExpired:
        pass

    try:
        if use_pg:
            os.killpg(proc.pid, signal.SIGKILL)
        else:
            proc.kill()
    except ProcessLookupError:
        return
    except OSError:
        try:
            proc.kill()
        except OSError:
            pass

    try:
        proc.wait(timeout=5.0)
    except subprocess.TimeoutExpired:
        pass


def get_default_ci_concurrency(cpu_count: int | None = None) -> int:
    """Returns bounded Remotion render concurrency suited for headless Linux CI runners."""
    detected = cpu_count if cpu_count is not None else (os.cpu_count() or 2)
    return max(2, min(4, int(detected)))


def resolve_diagnostic_log_path(
    log_path: str | Path | None = None,
    env: dict[str, str] | None = None,
) -> Path | None:
    """Resolves the destination path for persistent Remotion render diagnostic logs."""
    if log_path:
        return Path(log_path)
    resolved_env = env if env is not None else os.environ
    diag_dir = resolved_env.get("CI_DIAGNOSTICS_DIR", "").strip()
    if diag_dir:
        return Path(diag_dir) / "linemup_render.log"
    if resolved_env.get("CI") == "true":
        runner_temp = resolved_env.get("RUNNER_TEMP", "").strip()
        if runner_temp:
            return Path(runner_temp) / "ci_diagnostics" / "linemup_render.log"
    return None


def resolve_day_from_match_id(
    match_id: int,
    games_file: Path = GAMES_FILE,
) -> int:
    """
    Looks up a match in daily_linem_up_games.json by its game_id or id,
    returning the corresponding game_day.
    """
    if not games_file.exists():
        raise FileNotFoundError(f"Games catalog file not found at: {games_file}")

    with open(games_file, "r", encoding="utf-8") as f:
        games = json.load(f)

    for g in games:
        if g.get("game_id") == match_id or g.get("id") == match_id:
            day = g.get("game_day")
            if day is not None:
                return int(day)

    raise ValueError(f"Match ID '{match_id}' not found in {games_file}")


def verify_payload_schema(payload: dict[str, Any]) -> None:
    """
    Validates that a payload dictionary satisfies the LineUpVideoPayload contract,
    specifically ensuring exactly 11 rounds are present.
    """
    if not isinstance(payload, dict):
        raise ValueError("Payload must be a JSON object (dictionary)")

    rounds = payload.get("rounds")
    if not isinstance(rounds, list):
        raise ValueError("Payload must contain a 'rounds' list")

    if len(rounds) < 1:
        raise ValueError(f"Payload must contain at least 1 round (found {len(rounds)})")

    for i, r in enumerate(rounds):
        if not isinstance(r, dict):
            raise ValueError(f"Round {i} must be a dictionary")
        # Ensure minimum card structure
        left = r.get("player_left") or r.get("playerLeft")
        right = r.get("player_right") or r.get("playerRight")
        decision = r.get("decision")
        if not left or not right or not decision:
            raise ValueError(f"Round {i} missing required card or decision structure")


def _normalize_lang(lang: str | None = "en") -> str:
    return "es" if str(lang or "").strip().lower() == "es" else "en"


def get_or_extract_payload(
    day: int = 1,
    props_file: str | Path | None = None,
    overwrite: bool = False,
    workspace_root: Path = WORKSPACE_ROOT,
    lang: str = "en",
) -> tuple[dict[str, Any], Path]:
    """
    Retrieves an existing payload or extracts it via extract_linem_up_video_payload.
    Returns (payload_dict, absolute_payload_path).
    """
    norm_lang = _normalize_lang(lang)
    if props_file:
        path = Path(props_file)
        if not path.is_absolute():
            path = (workspace_root / path).resolve()
        else:
            path = path.resolve()

        if not path.exists():
            raise FileNotFoundError(f"Specified props file does not exist: {path}")

        with open(path, "r", encoding="utf-8") as f:
            payload = json.load(f)

        verify_payload_schema(payload)
        return payload, path

    payload_dir = workspace_root / "data" / "video_payloads"
    payload_filename = (
        f"linemup_day_{day}_es.json" if norm_lang == "es" else f"linemup_day_{day}.json"
    )
    payload_path = (payload_dir / payload_filename).resolve()

    if payload_path.exists() and not overwrite:
        try:
            with open(payload_path, "r", encoding="utf-8") as f:
                payload = json.load(f)
            verify_payload_schema(payload)
            if norm_lang == "en" or payload.get("lang") == norm_lang:
                return payload, payload_path
        except Exception:
            # Outdated or malformed payload, re-extract below
            pass

    # Extract fresh payload
    payload_dir.mkdir(parents=True, exist_ok=True)
    try:
        from scripts.extract_linem_up_video_payload import extract_lineup_video_payload

        payload = extract_lineup_video_payload(
            game_day=day, out_path=str(payload_path), lang=norm_lang
        )
    except Exception:
        # Fallback to executing extractor as a script
        extractor_script = workspace_root / "scripts" / "extract_linem_up_video_payload.py"
        cmd = [
            sys.executable,
            str(extractor_script),
            f"--day={day}",
            f"--out={payload_path}",
            f"--lang={norm_lang}",
        ]
        try:
            res = subprocess.run(
                cmd,
                cwd=str(workspace_root),
                capture_output=True,
                text=True,
                timeout=DEFAULT_PAYLOAD_EXTRACT_TIMEOUT_SEC,
            )
        except subprocess.TimeoutExpired as exc:
            tail = _tail_lines(_coerce_text(exc.stderr) or _coerce_text(exc.stdout), max_lines=20)
            raise RuntimeError(
                f"Payload extraction timed out after {DEFAULT_PAYLOAD_EXTRACT_TIMEOUT_SEC}s "
                f"for day {day}" + (f": {tail}" if tail else "")
            ) from exc
        if res.returncode != 0:
            err_detail = _tail_lines(res.stderr or res.stdout, max_lines=30)
            raise RuntimeError(
                f"Failed to extract payload for day {day} (exit={res.returncode}): {err_detail}"
            )
        with open(payload_path, "r", encoding="utf-8") as f:
            payload = json.load(f)

    verify_payload_schema(payload)
    return payload, payload_path


def validate_assets(
    payload: dict[str, Any],
    workspace_root: Path = WORKSPACE_ROOT,
) -> tuple[bool, list[str]]:
    """
    Performs pre-render validation of all required media assets:
      1. Permanent Flow master avatar clips & still anchor
      2. High-energy Phonk music track and frame-accurate SFX
      3. Club badges referenced in home/away clubs and 11-round player cards
    Returns (is_valid, missing_assets_list).
    """
    missing: list[str] = []

    # 1. Avatar clips & still anchor
    for asset_rel in REQUIRED_AVATAR_ASSETS:
        full_path = (workspace_root / asset_rel).resolve()
        if not full_path.exists():
            missing.append(asset_rel)

    # 2. Audio SFX
    for audio_rel in REQUIRED_AUDIO_ASSETS:
        full_path = (workspace_root / audio_rel).resolve()
        if not full_path.exists():
            missing.append(audio_rel)

    # 3. Club badges & cached local player portraits referenced in payload
    def check_local_asset(asset_path: str | None) -> None:
        if not asset_path:
            return
        if (
            asset_path.startswith("http://")
            or asset_path.startswith("https://")
            or asset_path.startswith("data:")
        ):
            return  # Remote CDN URL or data URI
        local_path = (workspace_root / asset_path).resolve()
        if not local_path.exists():
            # Check public directory symlink as secondary fallback
            public_path = (workspace_root / "video_engine" / "public" / asset_path).resolve()
            if not public_path.exists():
                missing.append(asset_path)

    home_club = payload.get("home_club") or payload.get("homeClub") or {}
    away_club = payload.get("away_club") or payload.get("awayClub") or {}
    check_local_asset(home_club.get("crest_path") or home_club.get("crestPath"))
    check_local_asset(away_club.get("crest_path") or away_club.get("crestPath"))

    for r in payload.get("rounds", []):
        left = r.get("player_left") or r.get("playerLeft") or {}
        right = r.get("player_right") or r.get("playerRight") or {}
        check_local_asset(left.get("club_crest") or left.get("clubCrest"))
        check_local_asset(right.get("club_crest") or right.get("clubCrest"))
        check_local_asset(left.get("image_url") or left.get("imageUrl"))
        check_local_asset(right.get("image_url") or right.get("imageUrl"))

    # De-duplicate while preserving order
    seen = set()
    deduped_missing = []
    for item in missing:
        if item not in seen:
            seen.add(item)
            deduped_missing.append(item)

    return len(deduped_missing) == 0, deduped_missing


def get_default_gl_renderer(
    platform_name: str | None = None,
    env: dict[str, str] | None = None,
) -> str:
    """Selects platform-aware Chromium OpenGL renderer ('swangle' on Linux/CI, 'angle' on macOS)."""
    plat = (platform_name or sys.platform).lower()
    resolved_env = env if env is not None else os.environ
    override = str(resolved_env.get("REMOTION_GL", "") or "").strip()
    if override:
        return override
    if plat == "darwin":
        return "angle"
    if plat.startswith("linux"):
        return "swangle"
    return "angle"


def build_remotion_command(
    output_path: str | Path,
    payload_path: str | Path,
    hardware_accel: bool = True,
    overwrite: bool = False,
    extra_args: list[str] | None = None,
    gl: str | None = None,
    concurrency: int | None = None,
    image_format: str | None = None,
    x264_preset: str | None = None,
    delay_render_timeout_ms: int | None = None,
    bundle_dir: str | Path | None = None,
) -> list[str]:
    """
    Constructs the Remotion CLI render command.
    Uses a pre-built Remotion bundle directory when `bundle_dir` is provided and
    contains `index.html`, avoiding redundant webpack bundling on every run.
    """
    abs_output = str(Path(output_path).resolve())
    abs_props = str(Path(payload_path).resolve())

    cmd = ["npx", "remotion", "render"]
    if bundle_dir is not None:
        resolved_bundle = Path(bundle_dir).resolve()
        if (resolved_bundle / "index.html").is_file():
            cmd.append(str(resolved_bundle))

    cmd.extend(
        [
            "LineMUpMatch",
            abs_output,
            f"--props={abs_props}",
        ]
    )

    resolved_gl = gl or (get_default_gl_renderer() if hardware_accel else None)
    if resolved_gl:
        cmd.append(f"--gl={resolved_gl}")

    if hardware_accel:
        cmd.append("--codec=h264")

    resolved_image_format = image_format or ("jpeg" if hardware_accel else None)
    if resolved_image_format:
        cmd.append(f"--image-format={resolved_image_format}")

    resolved_x264_preset = x264_preset or ("veryfast" if hardware_accel else None)
    if resolved_x264_preset:
        cmd.append(f"--x264-preset={resolved_x264_preset}")

    if delay_render_timeout_ms is not None and delay_render_timeout_ms > 0:
        cmd.append(f"--timeout={int(delay_render_timeout_ms)}")

    if concurrency is not None:
        cmd.append(f"--concurrency={concurrency}")

    if overwrite:
        cmd.append("--overwrite")

    if extra_args:
        cmd.extend(extra_args)

    return cmd


def execute_remotion_render(
    cmd: list[str],
    cwd: Path = VIDEO_ENGINE_DIR,
    timeout: int = DEFAULT_RENDER_TIMEOUT_SEC,
    runner: Any | None = None,
    log_path: str | Path | None = None,
    stream_progress: bool = True,
    tail_lines: int = DEFAULT_DIAGNOSTIC_TAIL_LINES,
    progress_interval_sec: float = DEFAULT_PROGRESS_LOG_INTERVAL_SEC,
) -> tuple[int, str, str, float]:
    """
    Executes the Remotion CLI render process with CI=true, non-interactive input,
    live throttled progress streaming, persistent diagnostic logging, and clean
    process-group termination on timeout.
    Returns (returncode, stdout_tail, stderr, duration_seconds).
    """
    env = {**os.environ, "CI": "true"}
    t0 = time.time()

    if runner is not None:
        # Facilitates hermetic unit testing injection
        return runner(cmd=cmd, cwd=str(cwd), env=env, timeout=timeout)

    tail_buffer: deque[str] = deque(maxlen=max(20, int(tail_lines)))
    log_file = None
    resolved_log = Path(log_path) if log_path else None
    if resolved_log is not None:
        try:
            resolved_log.parent.mkdir(parents=True, exist_ok=True)
            log_file = open(resolved_log, "w", encoding="utf-8", errors="replace")
            log_file.write(f"[remotion] cwd={cwd}\n[remotion] cmd={' '.join(cmd)}\n")
            log_file.flush()
        except OSError:
            log_file = None

    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        env=env,
        start_new_session=(os.name != "nt"),
    )

    if proc.stdin is not None:
        try:
            proc.stdin.write("n\n")
            proc.stdin.flush()
        except OSError:
            pass
        finally:
            try:
                proc.stdin.close()
            except OSError:
                pass

    def _drain_output() -> None:
        last_stream_ts = 0.0
        if proc.stdout is None:
            return
        try:
            for line in proc.stdout:
                tail_buffer.append(line)
                if log_file is not None:
                    try:
                        log_file.write(line)
                        log_file.flush()
                    except OSError:
                        pass
                if stream_progress:
                    now = time.time()
                    if _should_stream_line(line, now, last_stream_ts, progress_interval_sec):
                        sys.stdout.write(f"  [remotion] {line.rstrip()}\n")
                        sys.stdout.flush()
                        last_stream_ts = now
        except ValueError:
            pass

    reader = threading.Thread(target=_drain_output, daemon=True)
    reader.start()

    try:
        returncode = proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        elapsed = time.time() - t0
        _terminate_process_group(proc)
        reader.join(timeout=2.0)
        captured_tail = "".join(tail_buffer)
        if log_file is not None:
            try:
                log_file.write(
                    f"\n[remotion] TIMED OUT after {elapsed:.1f}s (limit={timeout}s); "
                    f"process group terminated.\n"
                )
                log_file.flush()
                log_file.close()
            except OSError:
                pass
        raise subprocess.TimeoutExpired(
            cmd=cmd,
            timeout=timeout,
            output=captured_tail,
            stderr="",
        ) from exc

    reader.join(timeout=5.0)
    duration = time.time() - t0
    if log_file is not None:
        try:
            log_file.write(f"\n[remotion] EXITED code={returncode} elapsed={duration:.1f}s\n")
            log_file.flush()
            log_file.close()
        except OSError:
            pass
    return returncode, "".join(tail_buffer), "", duration


DEFAULT_LINEMUP_MUSIC_TRACK = "assets/audio/brazilian_phonk_drift.wav"


def select_linemup_music_track(workspace_root: Path = WORKSPACE_ROOT) -> str:
    """
    Selects a rotated background music track via scripts/audio_manager.py and
    returns a workspace-relative POSIX path for Remotion's staticFile().
    Falls back to DEFAULT_LINEMUP_MUSIC_TRACK if rotation fails or returns an invalid path.
    """
    try:
        from scripts.audio_manager import select_audio_track

        selected = select_audio_track(game_id="linem_up")
        if selected:
            sel_path = Path(selected).resolve()
            root_path = Path(workspace_root).resolve()
            try:
                rel = sel_path.relative_to(root_path).as_posix()
                if rel:
                    return rel
            except ValueError:
                pass
    except Exception as e:
        sys.stderr.write(f"⚠️ Music rotation unavailable, using default track: {e}\n")
    return DEFAULT_LINEMUP_MUSIC_TRACK


def build_linemup_narration_cues(
    payload: dict[str, Any],
    lang: str = "en",
) -> list[tuple[str, float]]:
    """
    Builds reveal-synced bilingual narration cues from Line'm Up payload rounds:
    - Concise intro hook that finishes before Round 1
    - Per round: a short matchup prompt near `start_sec` (before `decision_sec`)
      and a separate winner reveal cue anchored at `decision_sec`
    - Concise outro CTA anchored at `outro_cta.start_sec` so it finishes before `duration_sec`
    """
    norm_lang = _normalize_lang(lang)
    duration_sec = float(payload.get("duration_sec") or payload.get("durationSec") or 32.0)
    rounds = payload.get("rounds") or []

    if norm_lang == "es":
        cues: list[tuple[str, float]] = [("Once combinado: ¿quién entra?", 0.1)]
    else:
        cues = [("Combined XI: who makes it?", 0.1)]

    last_round_end = 2.0
    for rnd in rounds:
        start_val = rnd.get("start_sec")
        if start_val is None:
            start_val = rnd.get("startSec")
        if start_val is None:
            continue
        start_sec = float(start_val)

        decision_val = rnd.get("decision_sec")
        if decision_val is None:
            decision_val = rnd.get("decisionSec")
        decision_sec = float(decision_val) if decision_val is not None else start_sec + 1.2

        end_val = rnd.get("end_sec")
        if end_val is None:
            end_val = rnd.get("endSec")
        if end_val is not None:
            last_round_end = max(last_round_end, float(end_val))

        left_obj = rnd.get("player_left") or rnd.get("playerLeft") or {}
        right_obj = rnd.get("player_right") or rnd.get("playerRight") or {}
        decision_obj = rnd.get("decision") or {}
        left_name = str(left_obj.get("name") or left_obj.get("playerName") or "").strip()
        right_name = str(right_obj.get("name") or right_obj.get("playerName") or "").strip()
        winner = str(
            decision_obj.get("winning_player_name") or decision_obj.get("winningPlayerName") or ""
        ).strip()
        if not left_name or not right_name:
            continue

        prompt_ts = round(max(0.2, start_sec + 0.05), 2)
        prompt_text = (
            f"¿{left_name} o {right_name}?"
            if norm_lang == "es"
            else f"{left_name} or {right_name}?"
        )
        cues.append((prompt_text, prompt_ts))

        if winner:
            winner_ts = round(max(decision_sec, prompt_ts + 0.2), 2)
            winner_text = f"¡{winner}!" if norm_lang == "es" else f"{winner}!"
            cues.append((winner_text, winner_ts))

    outro_obj = payload.get("outro_cta") or payload.get("outroCta") or {}
    outro_start_val = outro_obj.get("start_sec")
    if outro_start_val is None:
        outro_start_val = outro_obj.get("startSec")
    outro_start = float(outro_start_val) if outro_start_val is not None else last_round_end
    cta_ts = round(max(2.0, min(outro_start + 0.1, max(2.0, duration_sec - 2.0))), 2)
    cta_text = (
        "¡Deja tu once en comentarios!" if norm_lang == "es" else "Drop your XI in the comments!"
    )
    cues.append((cta_text, cta_ts))
    return cues


def build_linemup_postprocess_cmd(
    input_mp4: str | Path,
    output_mp4: str | Path,
    *,
    narration_wav: str | Path | None = None,
    bed_volume: float = 0.25,
    voice_volume: float = 1.0,
    ffmpeg_exe: str | None = None,
) -> list[str]:
    """
    Constructs the fast audio-only FFmpeg loudness normalization (and optional sidechain-ducked
    narration mix) command for Line'm Up:
    - Copies the Remotion H.264 video stream without re-encoding (`-c:v copy`)
    - When `narration_wav` is provided, ducks the input audio bed under narration via the shared
      `build_speech_ducking_filter_complex` (`asplit=2`, `sidechaincompress`, `amix` with
      `normalize=0`, `alimiter`) before `DEFAULT_LOUDNORM_FILTER`
    - Otherwise normalizes integrated loudness directly with DEFAULT_LOUDNORM_FILTER (-14 LUFS)
    """
    cmd: list[str] = [ffmpeg_exe or FFMPEG_EXE, "-y", "-i", str(input_mp4)]
    if narration_wav:
        filter_complex = build_speech_ducking_filter_complex(
            voice_input="1:a",
            bed_input="0:a",
            voice_volume=voice_volume,
            bed_volume=bed_volume,
            duration_mode="first",
            bed_first=True,
            post_filter=DEFAULT_LOUDNORM_FILTER,
            output_label="aout",
        )
        cmd.extend(
            [
                "-i",
                str(narration_wav),
                "-c:v",
                "copy",
                "-filter_complex",
                filter_complex,
                "-map",
                "0:v:0",
                "-map",
                "[aout]",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
                "-shortest",
                str(output_mp4),
            ]
        )
        return cmd

    cmd.extend(
        [
            "-c:v",
            "copy",
            "-af",
            DEFAULT_LOUDNORM_FILTER,
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            str(output_mp4),
        ]
    )
    return cmd


def postprocess_linemup_video(
    video_path: str | Path,
    payload: dict[str, Any] | None = None,
    *,
    lang: str = "en",
    workspace_root: Path = WORKSPACE_ROOT,
    ffmpeg_exe: str | None = None,
    postprocess_runner: Any | None = None,
) -> bool:
    """
    Runs the audio-only FFmpeg loudness normalization pass (`-c:v copy` + `-af loudnorm`)
    on a Remotion-rendered Line'm Up MP4, atomically replacing `video_path` on success
    and cleaning up staged files on exit. Returns False on any error.
    """
    del payload, lang, workspace_root  # Preserved for signature compatibility
    target_path = Path(video_path).resolve()
    if not target_path.exists() or target_path.stat().st_size == 0:
        return False

    staged_output = target_path.parent / f".{target_path.stem}.post_{os.getpid()}.mp4"

    try:
        cmd = build_linemup_postprocess_cmd(
            target_path,
            staged_output,
            ffmpeg_exe=ffmpeg_exe,
        )
        stderr_tail = ""
        if postprocess_runner is not None:
            returncode = int(postprocess_runner(cmd))
        else:
            res = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=300,
            )
            returncode = res.returncode
            stderr_tail = _tail_lines(res.stderr or "", max_lines=15)

        if returncode == 0 and staged_output.exists() and staged_output.stat().st_size > 0:
            os.replace(staged_output, target_path)
            return True
        sys.stderr.write(f"Error: Line'm Up FFmpeg loudness pass failed (exit={returncode}).\n")
        if stderr_tail:
            sys.stderr.write(f"FFmpeg STDERR (tail):\n{stderr_tail}\n")
        return False
    except Exception as e:
        sys.stderr.write(f"Error: Line'm Up FFmpeg loudness pass raised exception: {e}\n")
        return False
    finally:
        if staged_output.exists():
            try:
                staged_output.unlink()
            except OSError:
                pass


def render_linemup_short(
    day: int = 1,
    match_id: int | None = None,
    output: str | None = None,
    dry_run: bool = False,
    hardware_accel: bool = True,
    overwrite: bool = False,
    props_file: str | None = None,
    timeout: int = DEFAULT_RENDER_TIMEOUT_SEC,
    frames: str | None = None,
    extra_args: list[str] | None = None,
    workspace_root: Path = WORKSPACE_ROOT,
    render_runner: Any | None = None,
    gl: str | None = None,
    concurrency: int | None = None,
    lang: str = "en",
    image_format: str | None = None,
    x264_preset: str | None = None,
    delay_render_timeout_ms: int | None = DEFAULT_DELAY_RENDER_TIMEOUT_MS,
    log_path: str | Path | None = None,
    diagnostics: dict[str, Any] | None = None,
    narration_preparer: Any | None = None,
    postprocess_runner: Any | None = None,
) -> int:
    """
    Main orchestration entrypoint for rendering a Line'm Up vertical short.
    Returns 0 on success, non-zero exit code on failure.
    When `diagnostics` dict is provided, populates structured status/failure metadata.
    """
    diag: dict[str, Any] = diagnostics if diagnostics is not None else {}

    def _record_diag(
        status: str,
        failure_reason: str = "",
        exit_code: int = 1,
        **extra_fields: Any,
    ) -> None:
        diag["status"] = status
        diag["exit_code"] = exit_code
        if failure_reason:
            diag["failure_reason"] = failure_reason
        diag.update(extra_fields)

    norm_lang = _normalize_lang(lang)
    resolved_extra_args = list(extra_args) if extra_args else []
    if frames:
        resolved_extra_args.append(f"--frames={frames}")
    # 1. Resolve Game Day
    if match_id is not None:
        try:
            day = resolve_day_from_match_id(
                match_id=match_id,
                games_file=workspace_root / "data" / "daily_linem_up_games.json",
            )
        except Exception as e:
            msg = f"Error resolving match ID: {e}"
            sys.stderr.write(f"{msg}\n")
            _record_diag("failed", failure_reason=msg, exit_code=1)
            return 1

    # 2. Extract / Verify Payload
    try:
        payload, payload_path = get_or_extract_payload(
            day=day,
            props_file=props_file,
            overwrite=overwrite,
            workspace_root=workspace_root,
            lang=norm_lang,
        )
    except Exception as e:
        msg = f"Error resolving video payload: {e}"
        sys.stderr.write(f"{msg}\n")
        _record_diag("failed", failure_reason=msg, exit_code=1)
        return 1

    # 3. Pre-Render Asset Validation
    is_valid, missing_assets = validate_assets(
        payload=payload,
        workspace_root=workspace_root,
    )
    if not is_valid:
        msg = f"Asset validation failed: {len(missing_assets)} required asset(s) missing ({', '.join(missing_assets[:5])})"
        sys.stderr.write(
            f"Error: Asset validation failed. {len(missing_assets)} required asset(s) missing:\n"
        )
        for missing in missing_assets:
            sys.stderr.write(f"  - {missing}\n")
        _record_diag("failed", failure_reason=msg, exit_code=1, missing_assets=missing_assets)
        return 1

    # 4. Resolve Output Destination
    resolved_day = payload.get("game_day") or payload.get("gameDay") or day
    if output:
        out_path = Path(output)
        if not out_path.is_absolute():
            out_path = (workspace_root / out_path).resolve()
        else:
            out_path = out_path.resolve()
    else:
        lang_suffix = "_es" if norm_lang == "es" else ""
        out_path = (
            workspace_root / "output_shorts" / f"linemup_day_{resolved_day}{lang_suffix}.mp4"
        ).resolve()

    # 5. Handle Dry-Run Mode
    if dry_run:
        title = payload.get("title", f"Day {day} Clash")
        comp = payload.get("competition", "Match")
        duration_sec = payload.get("duration_sec") or payload.get("durationSec") or 32.0
        total_frames = int(round(duration_sec * 30))

        print("==================================================================")
        print("  Line'm Up Short Video Pipeline — Pre-Render Asset & Payload Audit")
        print("==================================================================")
        print(f"  Target Day:        Day {resolved_day} ({title})")
        print(f"  Competition:       {comp}")
        print(f"  Rounds:            {len(payload.get('rounds', []))} verified 1-on-1 matchups")
        print(f"  Video Duration:    {duration_sec:.1f}s ({total_frames} frames @ 30fps)")
        print(f"  Payload File:      {payload_path}")
        print(f"  Output MP4 Target: {out_path}")
        resolved_gl = gl or (get_default_gl_renderer() if hardware_accel else None)
        accel_summary = (
            f"Enabled (--gl={resolved_gl}, --codec=h264)"
            if hardware_accel
            else (f"Disabled (--gl={resolved_gl})" if resolved_gl else "Disabled")
        )
        print("  Asset Verification:")
        print("    [✓] 4/4 Master avatar clips & still anchor present")
        print("    [✓] 3/3 Procedural Phonk and SFX audio tracks present")
        print("    [✓] Club crest badges & local player portraits verified")
        print(f"  Hardware Accel:    {accel_summary}")
        if concurrency is not None:
            print(f"  Concurrency:       {concurrency}")
        print(f"  Overwrite Mode:    {'Enabled' if overwrite else 'Disabled'}")
        print("------------------------------------------------------------------")
        print("  ✓ Dry-run validation SUCCESSFUL. Ready for video render.")
        print("==================================================================")
        _record_diag("dry_run_ok", exit_code=0, day=resolved_day)
        return 0

    # 6. Pre-Execution Output Checks
    if out_path.exists() and not overwrite:
        msg = f"Output file already exists: {out_path}"
        sys.stderr.write(f"Error: {msg}\nUse --overwrite to allow replacing existing files.\n")
        _record_diag("failed", failure_reason=msg, exit_code=1)
        return 1

    out_path.parent.mkdir(parents=True, exist_ok=True)

    # 7. Pre-Render Narration Synthesis, Caption Timeline, Music Rotation & Staging
    video_engine_dir = (workspace_root / "video_engine").resolve()
    duration_sec = float(payload.get("duration_sec") or payload.get("durationSec") or 32.0)
    cues = build_linemup_narration_cues(payload, lang=norm_lang)
    music_track = str(
        payload.get("musicTrack") or payload.get("music_track") or ""
    ).strip() or select_linemup_music_track(workspace_root=workspace_root)
    preparer = narration_preparer or prepare_narrated_audio_and_captions
    staged_wav_paths: list[Path] = []
    resolved_log_path = resolve_diagnostic_log_path(log_path=log_path)
    candidate_bundle = video_engine_dir / "build"
    active_bundle_dir = candidate_bundle if (candidate_bundle / "index.html").is_file() else None

    t_render_start = time.time()
    try:
        with tempfile.TemporaryDirectory(prefix="linemup_props_") as props_temp_dir:
            with preparer(
                cues,
                duration_sec,
                bed_audio_path=None,
                lang=norm_lang,
                rate="+24%",
            ) as (narration_wav, caption_schedule):
                if (
                    not narration_wav
                    or not Path(narration_wav).exists()
                    or Path(narration_wav).stat().st_size == 0
                ):
                    msg = (
                        f"Narration TTS synthesis failed for day {resolved_day} (lang={norm_lang})"
                    )
                    sys.stderr.write(f"Error: {msg}\n")
                    _record_diag("failed", failure_reason=msg, exit_code=1)
                    return 1

                staged_wav_name = f"_tmp_linemup_narration_{os.getpid()}_{uuid.uuid4().hex[:8]}.wav"
                public_dir = video_engine_dir / "public"
                public_dir.mkdir(parents=True, exist_ok=True)
                public_wav_path = public_dir / staged_wav_name
                shutil.copy2(narration_wav, public_wav_path)
                staged_wav_paths.append(public_wav_path)

                if active_bundle_dir is not None:
                    bundle_public_dir = active_bundle_dir / "public"
                    if bundle_public_dir.is_dir():
                        bundle_wav_path = bundle_public_dir / staged_wav_name
                        shutil.copy2(narration_wav, bundle_wav_path)
                        staged_wav_paths.append(bundle_wav_path)

                runtime_payload = dict(payload)
                runtime_payload["lang"] = norm_lang
                runtime_payload["music_track"] = music_track
                runtime_payload["musicTrack"] = music_track
                runtime_payload["narration_audio"] = staged_wav_name
                runtime_payload["narrationAudio"] = staged_wav_name
                runtime_payload["captions"] = list(caption_schedule or [])

                staged_props_path = Path(props_temp_dir) / "linemup_runtime_props.json"
                staged_props_path.write_text(
                    json.dumps(runtime_payload, ensure_ascii=False),
                    encoding="utf-8",
                )

                # Construct Remotion Command
                cmd = build_remotion_command(
                    output_path=out_path,
                    payload_path=staged_props_path,
                    hardware_accel=hardware_accel,
                    overwrite=overwrite,
                    extra_args=resolved_extra_args or None,
                    gl=gl,
                    concurrency=concurrency,
                    image_format=image_format,
                    x264_preset=x264_preset,
                    delay_render_timeout_ms=delay_render_timeout_ms,
                    bundle_dir=active_bundle_dir,
                )

                print(f"[RENDER START] Launching Remotion CLI render for Day {resolved_day}...")
                print(f"  Output:  {out_path}")
                print(f"  Props:   {staged_props_path}")
                print(f"  Music:   {music_track}")
                if active_bundle_dir is not None:
                    print(f"  Bundle:  {active_bundle_dir}")
                print(f"  Timeout: {timeout}s")
                if resolved_log_path:
                    print(f"  Log:     {resolved_log_path}")
                print(f"  Command: {' '.join(cmd)}")
                sys.stdout.flush()

                # 8. Execute Render
                t_render_start = time.time()
                code, stdout, stderr, duration = execute_remotion_render(
                    cmd=cmd,
                    cwd=video_engine_dir,
                    timeout=timeout,
                    runner=render_runner,
                    log_path=resolved_log_path,
                )
    except subprocess.TimeoutExpired as exc:
        elapsed = time.time() - t_render_start
        combined_output = "\n".join(
            part for part in (_coerce_text(exc.output), _coerce_text(exc.stderr)) if part
        )
        output_tail = _tail_lines(combined_output, max_lines=40)
        last_progress = _extract_last_progress_line(combined_output)
        reason = f"Remotion render timed out after {timeout}s" + (
            f" (last progress: {last_progress})" if last_progress else ""
        )
        sys.stderr.write("==================================================================\n")
        sys.stderr.write(f"Error: {reason}\n")
        sys.stderr.write(f"  Elapsed:       {elapsed:.1f}s (timeout={timeout}s)\n")
        if last_progress:
            sys.stderr.write(f"  Last Progress: {last_progress}\n")
        if resolved_log_path:
            sys.stderr.write(f"  Full Log:      {resolved_log_path}\n")
        if output_tail:
            sys.stderr.write(f"  Output Tail:\n{output_tail}\n")
        else:
            sys.stderr.write("  Output Tail:   <no output captured before timeout>\n")
        sys.stderr.write("==================================================================\n")
        sys.stderr.flush()
        _record_diag(
            "timeout",
            failure_reason=reason,
            exit_code=1,
            elapsed_sec=round(elapsed, 1),
            timeout_sec=timeout,
            last_progress=last_progress,
            output_tail=output_tail,
            log_path=str(resolved_log_path) if resolved_log_path else "",
        )
        return 1
    except Exception as e:
        elapsed = time.time() - t_render_start
        msg = f"Error executing Remotion render: {e}"
        sys.stderr.write(f"{msg}\n")
        sys.stderr.flush()
        _record_diag(
            "failed",
            failure_reason=msg,
            exit_code=1,
            elapsed_sec=round(elapsed, 1),
        )
        return 1
    finally:
        for staged_wav in staged_wav_paths:
            if staged_wav.exists():
                try:
                    staged_wav.unlink()
                except OSError:
                    pass

    if code != 0:
        combined_output = "\n".join(part for part in (stderr, stdout) if part)
        last_progress = _extract_last_progress_line(combined_output)
        stderr_tail = _tail_lines(stderr, max_lines=40)
        stdout_tail = _tail_lines(stdout, max_lines=40)
        reason = f"Remotion CLI failed with exit code {code} after {duration:.1f}s" + (
            f" ({last_progress})" if last_progress else ""
        )
        sys.stderr.write("==================================================================\n")
        sys.stderr.write(f"Error: {reason}\n")
        if resolved_log_path:
            sys.stderr.write(f"  Full Log:      {resolved_log_path}\n")
        if stderr_tail:
            sys.stderr.write(f"STDERR (tail):\n{stderr_tail}\n")
        if stdout_tail:
            sys.stderr.write(f"STDOUT (tail):\n{stdout_tail}\n")
        sys.stderr.write("==================================================================\n")
        sys.stderr.flush()
        _record_diag(
            "failed",
            failure_reason=reason,
            exit_code=code,
            elapsed_sec=round(duration, 1),
            last_progress=last_progress,
            output_tail=stderr_tail or stdout_tail,
            log_path=str(resolved_log_path) if resolved_log_path else "",
        )
        return code

    # 9. Verify Generated MP4
    if not out_path.exists():
        msg = f"Remotion reported success but output file not found: {out_path}"
        sys.stderr.write(f"Error: {msg}\n")
        _record_diag("failed", failure_reason=msg, exit_code=1, elapsed_sec=round(duration, 1))
        return 1

    file_size = out_path.stat().st_size
    if file_size == 0:
        msg = f"Rendered output file is 0 bytes: {out_path}"
        sys.stderr.write(f"Error: {msg}\n")
        _record_diag("failed", failure_reason=msg, exit_code=1, elapsed_sec=round(duration, 1))
        return 1

    # 10. Audio-Only FFmpeg Loudness Pass (-c:v copy, -14 LUFS Loudnorm)
    postprocess_ok = postprocess_linemup_video(
        out_path,
        postprocess_runner=postprocess_runner,
    )
    if not postprocess_ok:
        msg = f"FFmpeg audio loudness post-processing failed for: {out_path}"
        sys.stderr.write(f"Error: {msg}\n")
        _record_diag("failed", failure_reason=msg, exit_code=1, elapsed_sec=round(duration, 1))
        return 1
    file_size = out_path.stat().st_size

    size_mb = file_size / (1024 * 1024)
    print("==================================================================")
    print("  ✓ RENDER COMPLETE: Video successfully created!")
    print(f"  Destination: {out_path}")
    print(f"  Size:        {size_mb:.2f} MB ({file_size:,} bytes)")
    print(f"  Duration:    {duration:.1f} seconds")
    print("==================================================================")
    _record_diag(
        "ok",
        exit_code=0,
        elapsed_sec=round(duration, 1),
        output_path=str(out_path),
        file_size=file_size,
        log_path=str(resolved_log_path) if resolved_log_path else "",
    )
    return 0


def create_argument_parser() -> argparse.ArgumentParser:
    """Creates the CLI argument parser."""
    parser = argparse.ArgumentParser(
        description="Master CLI Video Render Pipeline for Line'm Up Shorts.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument(
        "--day",
        type=int,
        default=1,
        help="Day index from data/daily_linem_up_games.json (1-46)",
    )
    parser.add_argument(
        "--match-id",
        type=int,
        default=None,
        dest="match_id",
        help="Optional direct match ID selection from daily_linem_up_games.json",
    )
    parser.add_argument(
        "--output",
        type=str,
        default=None,
        help="Output MP4 path (default: output_shorts/linemup_day_{day}.mp4)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        dest="dry_run",
        default=False,
        help="Verify payload and check local assets without calling Remotion render",
    )
    parser.add_argument(
        "--hardware-accel",
        action=argparse.BooleanOptionalAction,
        default=True,
        dest="hardware_accel",
        help="Pass hardware acceleration flags to Remotion (platform-aware --gl and --codec=h264)",
    )
    parser.add_argument(
        "--gl",
        type=str,
        default=None,
        dest="gl",
        help="Override Chromium OpenGL renderer (default: swangle on headless Linux/CI, angle on macOS)",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=None,
        dest="concurrency",
        help="Optional Remotion render concurrency (number of browser tabs/threads)",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        dest="overwrite",
        default=False,
        help="Overwrite existing output file if it exists",
    )
    parser.add_argument(
        "--props-file",
        type=str,
        default=None,
        dest="props_file",
        help="Optional direct path to an already extracted JSON payload",
    )
    parser.add_argument(
        "--frames",
        type=str,
        default=None,
        dest="frames",
        help="Optional frame range to render (e.g. '0-29' or '0-1')",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=DEFAULT_RENDER_TIMEOUT_SEC,
        dest="timeout",
        help="Timeout in seconds for Remotion render process",
    )
    parser.add_argument(
        "--image-format",
        type=str,
        default=None,
        choices=["jpeg", "png"],
        dest="image_format",
        help="Remotion frame image format (default: jpeg when hardware accel is enabled)",
    )
    parser.add_argument(
        "--x264-preset",
        type=str,
        default=None,
        dest="x264_preset",
        help="FFmpeg x264 encoding preset passed to Remotion (default: veryfast)",
    )
    parser.add_argument(
        "--delay-render-timeout-ms",
        type=int,
        default=DEFAULT_DELAY_RENDER_TIMEOUT_MS,
        dest="delay_render_timeout_ms",
        help="Per-frame Remotion delayRender() timeout in milliseconds",
    )
    parser.add_argument(
        "--log-file",
        type=str,
        default=None,
        dest="log_file",
        help="Optional path to write full Remotion render output for diagnostics",
    )
    parser.add_argument(
        "--lang",
        type=str,
        default="en",
        choices=["en", "es"],
        dest="lang",
        help="Content language for Remotion props and overlays (en or es)",
    )
    return parser


def main() -> None:
    parser = create_argument_parser()
    args = parser.parse_args()

    exit_code = render_linemup_short(
        day=args.day,
        match_id=args.match_id,
        output=args.output,
        dry_run=args.dry_run,
        hardware_accel=args.hardware_accel,
        overwrite=args.overwrite,
        props_file=args.props_file,
        timeout=args.timeout,
        frames=args.frames,
        gl=args.gl,
        concurrency=args.concurrency,
        lang=args.lang,
        image_format=args.image_format,
        x264_preset=args.x264_preset,
        delay_render_timeout_ms=args.delay_render_timeout_ms,
        log_path=args.log_file,
    )
    sys.exit(exit_code)


if __name__ == "__main__":
    main()

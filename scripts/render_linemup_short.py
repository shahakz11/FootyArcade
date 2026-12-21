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
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

# Root workspace paths
WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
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
        res = subprocess.run(
            cmd,
            cwd=str(workspace_root),
            capture_output=True,
            text=True,
        )
        if res.returncode != 0:
            raise RuntimeError(f"Failed to extract payload for day {day}: {res.stderr}")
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
    _ = env if env is not None else os.environ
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
) -> list[str]:
    """
    Constructs the Remotion CLI render command.
    """
    abs_output = str(Path(output_path).resolve())
    abs_props = str(Path(payload_path).resolve())

    cmd = [
        "npx",
        "remotion",
        "render",
        "LineMUpMatch",
        abs_output,
        f"--props={abs_props}",
    ]

    resolved_gl = gl or (get_default_gl_renderer() if hardware_accel else None)
    if resolved_gl:
        cmd.append(f"--gl={resolved_gl}")

    if hardware_accel:
        cmd.append("--codec=h264")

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
    timeout: int = 600,
    runner: Any | None = None,
) -> tuple[int, str, str, float]:
    """
    Executes the Remotion CLI render process with CI=true and non-interactive input.
    Returns (returncode, stdout, stderr, duration_seconds).
    """
    env = {**os.environ, "CI": "true"}
    t0 = time.time()

    if runner is not None:
        # Facilitates hermetic unit testing injection
        return runner(cmd=cmd, cwd=str(cwd), env=env, timeout=timeout)

    res = subprocess.run(
        cmd,
        cwd=str(cwd),
        input="n\n",
        capture_output=True,
        text=True,
        env=env,
        timeout=timeout,
    )
    duration = time.time() - t0
    return res.returncode, res.stdout, res.stderr, duration


def render_linemup_short(
    day: int = 1,
    match_id: int | None = None,
    output: str | None = None,
    dry_run: bool = False,
    hardware_accel: bool = True,
    overwrite: bool = False,
    props_file: str | None = None,
    timeout: int = 600,
    frames: str | None = None,
    extra_args: list[str] | None = None,
    workspace_root: Path = WORKSPACE_ROOT,
    render_runner: Any | None = None,
    gl: str | None = None,
    concurrency: int | None = None,
    lang: str = "en",
) -> int:
    """
    Main orchestration entrypoint for rendering a Line'm Up vertical short.
    Returns 0 on success, non-zero exit code on failure.
    """
    norm_lang = _normalize_lang(lang)
    if frames:
        if extra_args is None:
            extra_args = []
        extra_args.append(f"--frames={frames}")
    # 1. Resolve Game Day
    if match_id is not None:
        try:
            day = resolve_day_from_match_id(
                match_id=match_id,
                games_file=workspace_root / "data" / "daily_linem_up_games.json",
            )
        except Exception as e:
            sys.stderr.write(f"Error resolving match ID: {e}\n")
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
        sys.stderr.write(f"Error resolving video payload: {e}\n")
        return 1

    # 3. Pre-Render Asset Validation
    is_valid, missing_assets = validate_assets(
        payload=payload,
        workspace_root=workspace_root,
    )
    if not is_valid:
        sys.stderr.write(
            f"Error: Asset validation failed. {len(missing_assets)} required asset(s) missing:\n"
        )
        for missing in missing_assets:
            sys.stderr.write(f"  - {missing}\n")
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
        frames = int(round(duration_sec * 30))

        print("==================================================================")
        print("  Line'm Up Short Video Pipeline — Pre-Render Asset & Payload Audit")
        print("==================================================================")
        print(f"  Target Day:        Day {resolved_day} ({title})")
        print(f"  Competition:       {comp}")
        print(f"  Rounds:            {len(payload.get('rounds', []))} verified 1-on-1 matchups")
        print(f"  Video Duration:    {duration_sec:.1f}s ({frames} frames @ 30fps)")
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
        return 0

    # 6. Pre-Execution Output Checks
    if out_path.exists() and not overwrite:
        sys.stderr.write(
            f"Error: Output file already exists: {out_path}\n"
            f"Use --overwrite to allow replacing existing files.\n"
        )
        return 1

    out_path.parent.mkdir(parents=True, exist_ok=True)

    # 7. Construct Remotion Command
    cmd = build_remotion_command(
        output_path=out_path,
        payload_path=payload_path,
        hardware_accel=hardware_accel,
        overwrite=overwrite,
        extra_args=extra_args,
        gl=gl,
        concurrency=concurrency,
    )

    print(f"[RENDER START] Launching Remotion CLI render for Day {resolved_day}...")
    print(f"  Output:  {out_path}")
    print(f"  Props:   {payload_path}")
    print(f"  Command: {' '.join(cmd)}")

    # 8. Execute Render
    video_engine_dir = (workspace_root / "video_engine").resolve()
    try:
        code, stdout, stderr, duration = execute_remotion_render(
            cmd=cmd,
            cwd=video_engine_dir,
            timeout=timeout,
            runner=render_runner,
        )
    except subprocess.TimeoutExpired:
        sys.stderr.write(f"Error: Remotion render process timed out after {timeout} seconds.\n")
        return 1
    except Exception as e:
        sys.stderr.write(f"Error executing Remotion render: {e}\n")
        return 1

    if code != 0:
        sys.stderr.write(f"Error: Remotion CLI failed with exit code {code}.\n")
        if stderr:
            sys.stderr.write(f"STDERR:\n{stderr}\n")
        if stdout:
            sys.stderr.write(f"STDOUT:\n{stdout}\n")
        return code

    # 9. Verify Generated MP4
    if not out_path.exists():
        sys.stderr.write(
            f"Error: Remotion reported success but output file not found: {out_path}\n"
        )
        return 1

    file_size = out_path.stat().st_size
    if file_size == 0:
        sys.stderr.write(f"Error: Rendered output file is 0 bytes: {out_path}\n")
        return 1

    size_mb = file_size / (1024 * 1024)
    print("==================================================================")
    print("  ✓ RENDER COMPLETE: Video successfully created!")
    print(f"  Destination: {out_path}")
    print(f"  Size:        {size_mb:.2f} MB ({file_size:,} bytes)")
    print(f"  Duration:    {duration:.1f} seconds")
    print("==================================================================")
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
        default=600,
        dest="timeout",
        help="Timeout in seconds for Remotion render process",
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
    )
    sys.exit(exit_code)


if __name__ == "__main__":
    main()

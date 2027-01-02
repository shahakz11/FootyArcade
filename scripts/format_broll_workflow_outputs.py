#!/usr/bin/env python3
"""Format GitHub Actions step summaries and PR bodies for footballer B-roll and audio refreshes."""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.audio_manager import get_audio_pool_health
from scripts.broll_manager import get_broll_pool_health

DEFAULT_BROLL_SUMMARY_PATH = "/tmp/footballer_broll_summary.json"
DEFAULT_AUDIO_SUMMARY_PATH = "/tmp/audio_refresh_summary.json"
DEFAULT_PR_BODY_PATH = "/tmp/footballer_broll_pr_body.md"


def _load_json_object(path: pathlib.Path, label: str) -> tuple[dict | None, str | None]:
    if not path.is_file():
        return None, f"_No {label} generated at `{path}`._"
    raw_text = path.read_text(encoding="utf-8").strip()
    if not raw_text:
        return None, f"_{label.capitalize()} at `{path}` is empty._"
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        return None, f"_{label.capitalize()} at `{path}` is invalid JSON: {exc}._"
    if not isinstance(parsed, dict):
        return None, f"_{label.capitalize()} at `{path}` is not a JSON object._"
    return parsed, None


def render_step_summary(
    *,
    broll_summary_path: pathlib.Path = pathlib.Path(DEFAULT_BROLL_SUMMARY_PATH),
    audio_summary_path: pathlib.Path = pathlib.Path(DEFAULT_AUDIO_SUMMARY_PATH),
    env: dict[str, str] | None = None,
) -> str:
    env_map = os.environ if env is None else env
    broll_health = get_broll_pool_health()
    audio_health = get_audio_pool_health()
    lines = [
        "## Footballer B-Roll Fetch Summary",
        "",
        f"- B-roll fetch step outcome: `{env_map.get('BROLL_FETCH_OUTCOME', 'unknown')}`",
        f"- Audio refresh step outcome: `{env_map.get('AUDIO_REFRESH_OUTCOME', 'unknown')}`",
        "",
        "### Media Pool Health (Real vs Procedural)",
        "",
        "| Pool | Real Assets | Procedural Assets | Total Valid | Min Real Target | Healthy | Sources |",
        "| --- | --- | --- | --- | --- | --- | --- |",
        (
            f"| B-Roll (Preferred HD) | {broll_health.get('real_preferred_hd_count', 0)} "
            f"| {broll_health.get('procedural_preferred_hd_count', 0)} "
            f"| {broll_health.get('total_valid', 0)} "
            f"| {broll_health.get('min_hd_clips', 20)} "
            f"| {bool(broll_health.get('healthy', False))} "
            f"| `{broll_health.get('by_source', {})}` |"
        ),
        (
            f"| Audio (Music Tracks) | {audio_health.get('real_count', 0)} "
            f"| {audio_health.get('procedural_count', 0)} "
            f"| {audio_health.get('total_valid', 0)} "
            f"| {audio_health.get('min_tracks', 12)} "
            f"| {bool(audio_health.get('healthy', False))} "
            f"| `{audio_health.get('by_source', {})}` |"
        ),
        "",
    ]

    data, data_notice = _load_json_object(broll_summary_path, "summary JSON")
    if data is None:
        assert data_notice is not None
        lines.append(data_notice)
    else:
        lines.extend(
            [
                "| Metric | Value |",
                "| --- | --- |",
                f"| Dry run | {bool(data.get('dry_run', False))} |",
                f"| Target players evaluated | {len(data.get('requested_players') or [])} |",
                f"| Skipped (existing) | {len(data.get('skipped_existing') or [])} |",
                f"| Skipped (<=50M peak market value) | {len(data.get('skipped_market_value') or [])} |",
                f"| Accepted clips | {len(data.get('accepted') or [])} |",
                f"| Rejected candidates | {len(data.get('rejected') or [])} |",
                f"| Errors | {len(data.get('errors') or [])} |",
            ]
        )
        source_counts = data.get("source_counts") or {}
        if source_counts:
            lines.extend(
                [
                    "",
                    "### Per-Source B-Roll Breakdown",
                    "",
                    "| Source | Attempted | Accepted | Rejected | Skipped | Errors |",
                    "| --- | --- | --- | --- | --- | --- |",
                ]
            )
            for src_name, counts in source_counts.items():
                lines.append(
                    f"| `{src_name}` | {counts.get('attempted', 0)} | {counts.get('accepted', 0)} "
                    f"| {counts.get('rejected', 0)} | {counts.get('skipped', 0)} "
                    f"| {counts.get('errors', 0)} |"
                )
        accepted = data.get("accepted") or []
        if accepted:
            lines.extend(["", "### Accepted Clips", ""])
            for item in accepted:
                lines.append(
                    f"- `{item.get('output_path')}` ({item.get('source', 'ytdlp')}, "
                    f"{item.get('player')}, {item.get('width')}x{item.get('height')}, "
                    f"codec=`{item.get('codec_mode')}`)"
                )
        if audio_summary_path.is_file():
            audio_data, audio_notice = _load_json_object(audio_summary_path, "audio summary JSON")
            if audio_data is not None:
                lines.extend(
                    [
                        "",
                        "### Audio Refresh Summary",
                        f"- Accepted tracks: **{len(audio_data.get('accepted') or [])}**",
                        f"- Rejected candidates: **{len(audio_data.get('rejected') or [])}**",
                        f"- Source counts: `{audio_data.get('source_counts') or {}}`",
                    ]
                )
            elif audio_notice:
                lines.extend(["", "### Audio Refresh Summary", audio_notice])
        rejected = data.get("rejected") or []
        if rejected:
            lines.extend(["", "### Rejected Candidates (first 25)", ""])
            for item in rejected[:25]:
                lines.append(f"- {item.get('player')}: {item.get('reason')}")
        errors = data.get("errors") or []
        if errors:
            lines.extend(["", "### Errors (first 25)", ""])
            for err in errors[:25]:
                lines.append(f"- {err}")

    missing_secrets = []
    if env_map.get("PEXELS_CONFIGURED") != "true":
        missing_secrets.append("`PEXELS_API_KEY` (Pexels stock B-roll skipped)")
    if env_map.get("PIXABAY_CONFIGURED") != "true":
        missing_secrets.append("`PIXABAY_API_KEY` (Pixabay stock B-roll & audio skipped)")
    if env_map.get("INPUT_DRY_RUN") != "true" and env_map.get("YTDLP_COOKIES_CONFIGURED") != "true":
        missing_secrets.append(
            "`YTDLP_COOKIES_B64` (yt-dlp running unauthenticated with circuit breaker)"
        )
    setup_diagnostics = (data.get("setup_diagnostics") or []) if isinstance(data, dict) else []
    if missing_secrets or setup_diagnostics:
        lines.extend(["", "### Optional Secret Setup Diagnostics", ""])
        for item in missing_secrets:
            lines.append(f"- Missing optional secret: {item}")
        for note in setup_diagnostics:
            lines.append(f"- {note}")

    return "\n".join(lines) + "\n"


def render_pr_body(
    *,
    broll_summary_path: pathlib.Path = pathlib.Path(DEFAULT_BROLL_SUMMARY_PATH),
    audio_summary_path: pathlib.Path = pathlib.Path(DEFAULT_AUDIO_SUMMARY_PATH),
) -> str:
    lines = [
        "Automated watermark-free 9:16 portrait HD (`>=720x1280`) footballer b-roll refresh.",
        "",
        "### Quality & Filtering Guarantees",
        "- Player peak market value filter strictly `> 50M EUR` (at most 1 b-roll clip per player)",
        "- Pre-download watermark/repost/CapCut/overlay/slideshow/interview/gaming/non-football metadata rejection",
        "- Post-download frame-level letterbox/pillarbox, static corner watermark, and static/Ken Burns zoom-pan rejection",
        "- Strict 9:16 portrait HD (`>=720x1280`) validation",
        "- Trimmed H.264 `yuv420p` MP4 with `-an` and `-movflags +faststart`",
        "",
    ]
    data, _ = _load_json_object(broll_summary_path, "summary JSON")
    if data is not None:
        accepted = data.get("accepted") or []
        if accepted:
            lines.append("### Newly Added Clips")
            for item in accepted:
                lines.append(
                    f"- `{item.get('output_path')}` — {item.get('player')} "
                    f"({item.get('width')}x{item.get('height')}, codec=`{item.get('codec_mode')}`)"
                )
            lines.append("")
        rejected = data.get("rejected") or []
        lines.append(f"Rejected candidates during filtering: **{len(rejected)}**")

    audio_data, _ = _load_json_object(audio_summary_path, "audio summary JSON")
    if audio_data is not None:
        audio_accepted = audio_data.get("accepted") or []
        if audio_accepted:
            lines.extend(["", "### Newly Added Background Audio Tracks"])
            for item in audio_accepted:
                lines.append(
                    f"- `{item.get('output_path')}` — {item.get('title') or item.get('slug')} "
                    f"({item.get('source', 'wikimedia')})"
                )

    return "\n".join(lines) + "\n"


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Format GitHub Actions step summary and PR body for footballer B-roll refresh."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    summary_parser = subparsers.add_parser(
        "step-summary",
        help="Append B-roll and audio refresh audit summary to GITHUB_STEP_SUMMARY.",
    )
    summary_parser.add_argument(
        "--broll-summary",
        default=DEFAULT_BROLL_SUMMARY_PATH,
        help="Path to the footballer B-roll JSON summary file.",
    )
    summary_parser.add_argument(
        "--audio-summary",
        default=DEFAULT_AUDIO_SUMMARY_PATH,
        help="Path to the audio refresh JSON summary file.",
    )
    summary_parser.add_argument(
        "--step-summary",
        default="",
        help="Optional explicit step summary markdown path (defaults to GITHUB_STEP_SUMMARY).",
    )

    pr_parser = subparsers.add_parser(
        "pr-body",
        help="Generate the pull request body markdown for newly fetched B-roll/audio assets.",
    )
    pr_parser.add_argument(
        "--broll-summary",
        default=DEFAULT_BROLL_SUMMARY_PATH,
        help="Path to the footballer B-roll JSON summary file.",
    )
    pr_parser.add_argument(
        "--audio-summary",
        default=DEFAULT_AUDIO_SUMMARY_PATH,
        help="Path to the audio refresh JSON summary file.",
    )
    pr_parser.add_argument(
        "--output",
        default="",
        help="Optional output markdown file path (writes to stdout if omitted).",
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.command == "step-summary":
        step_summary_path = (args.step_summary or os.environ.get("GITHUB_STEP_SUMMARY", "")).strip()
        if not step_summary_path:
            return 0
        content = render_step_summary(
            broll_summary_path=pathlib.Path(args.broll_summary),
            audio_summary_path=pathlib.Path(args.audio_summary),
        )
        with open(step_summary_path, "a", encoding="utf-8") as fh:
            fh.write(content)
        return 0

    if args.command == "pr-body":
        content = render_pr_body(
            broll_summary_path=pathlib.Path(args.broll_summary),
            audio_summary_path=pathlib.Path(args.audio_summary),
        )
        if args.output:
            pathlib.Path(args.output).write_text(content, encoding="utf-8")
        else:
            sys.stdout.write(content)
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())

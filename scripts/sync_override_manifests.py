#!/usr/bin/env python3
"""Prepare override sync PR bodies and extract post-merge override/review manifests."""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import subprocess
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.verify_daily_puzzles import (
    DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH,
    extract_applied_manifest_from_merge,
    extract_applied_reviews_manifest_from_pr_body,
)

DEFAULT_OVERRIDE_MANIFEST_PATH = "/tmp/applied_overrides.json"
DEFAULT_REVIEW_MANIFEST_PATH = "/tmp/applied_reviews.json"
DEFAULT_PR_BODY_PATH = "/tmp/override_pr_body.md"
DEFAULT_BASE_LEDGER_REF = "HEAD~1:data/approved_override_ledger.json"


def _load_manifest_entries(path: pathlib.Path) -> list[dict]:
    if not path.exists():
        return []
    raw_text = path.read_text(encoding="utf-8").strip()
    if not raw_text:
        return []
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Invalid JSON in manifest {path}: {exc}") from exc
    if not isinstance(parsed, list):
        raise ValueError(f"Manifest {path} must contain a JSON array.")
    return parsed


def render_override_pr_body(
    override_entries: list[dict],
    review_entries: list[dict],
) -> str:
    lines = [
        "Automated sync of human-approved `Puzzle Overrides` and `Puzzle Review` rows into `daily_*_games.csv`.",
        "",
    ]
    if override_entries:
        lines.append("### Applied Overrides")
        for entry in override_entries:
            lines.append(
                f"- `{entry.get('gameId')}` puzzle `#{entry.get('puzzleId')}` "
                f"(Sheet row `{entry.get('rowIndex')}`): **{entry.get('player_name')}**"
            )
        lines.append("")
    if review_entries:
        lines.append("### Applied Reviews")
        for entry in review_entries:
            review_puzzle_id = entry.get("puzzleId") or entry.get("puzzleNum")
            lines.append(
                f"- `{entry.get('gameId')}` puzzle `#{review_puzzle_id}` "
                f"`{entry.get('field')}` (Sheet row `{entry.get('rowIndex')}`): "
                f"**{entry.get('correct')}**"
            )
        lines.append("")
    if not override_entries and not review_entries:
        lines.extend(["### Applied Updates", "- Updated daily puzzle CSV files.", ""])
    lines.extend(
        [
            "### Verification",
            "- `python3 scripts/verify_daily_puzzles.py --sync-overrides-only --defer-mark-applied`",
            "- `python3 scripts/verify_daily_puzzles.py --sync-reviews-only --defer-mark-applied`",
            "- `python3 scripts/verify_ci.py` (read-only `--no-fix` validation passed)",
            "",
            "> `Applied Date` in Google Sheets will be stamped automatically after this PR merges to `main`.",
            "",
            "<!-- OVERRIDE_SYNC_MANIFEST_START",
            json.dumps(override_entries, indent=2, ensure_ascii=False),
            "OVERRIDE_SYNC_MANIFEST_END -->",
            "",
            "<!-- REVIEW_SYNC_MANIFEST_START",
            json.dumps(review_entries, indent=2, ensure_ascii=False),
            "REVIEW_SYNC_MANIFEST_END -->",
        ]
    )
    return "\n".join(lines) + "\n"


def prepare_pr_body(
    *,
    override_manifest_path: pathlib.Path = pathlib.Path(DEFAULT_OVERRIDE_MANIFEST_PATH),
    review_manifest_path: pathlib.Path = pathlib.Path(DEFAULT_REVIEW_MANIFEST_PATH),
    output_path: pathlib.Path = pathlib.Path(DEFAULT_PR_BODY_PATH),
) -> int:
    try:
        override_entries = _load_manifest_entries(override_manifest_path)
        review_entries = _load_manifest_entries(review_manifest_path)
    except ValueError as err:
        print(f"❌ {err}", file=sys.stderr)
        return 1

    output_path.write_text(
        render_override_pr_body(override_entries, review_entries),
        encoding="utf-8",
    )
    return 0


def extract_merge_manifests(
    *,
    override_output_path: pathlib.Path = pathlib.Path(DEFAULT_OVERRIDE_MANIFEST_PATH),
    review_output_path: pathlib.Path = pathlib.Path(DEFAULT_REVIEW_MANIFEST_PATH),
    ledger_path: str | pathlib.Path = DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH,
    base_ledger_ref: str = DEFAULT_BASE_LEDGER_REF,
    pr_body: str | None = None,
) -> int:
    base_ledger_json = None
    try:
        res = subprocess.run(
            ["git", "show", base_ledger_ref],
            capture_output=True,
            text=True,
            check=False,
        )
        if res.returncode == 0 and res.stdout.strip():
            base_ledger_json = res.stdout
    except Exception as err:
        print(f"Warning: could not read base ledger from HEAD~1: {err}", file=sys.stderr)

    resolved_pr_body = os.environ.get("PR_BODY", "") if pr_body is None else pr_body
    override_entries = []
    try:
        override_entries = extract_applied_manifest_from_merge(
            ledger_path=str(ledger_path),
            base_ledger_json=base_ledger_json,
            pr_body=resolved_pr_body,
        )
    except ValueError as err:
        if "Invalid JSON" in str(err):
            print(f"❌ {err}", file=sys.stderr)
            return 1

    try:
        review_entries = extract_applied_reviews_manifest_from_pr_body(pr_body=resolved_pr_body)
    except ValueError as err:
        print(f"❌ {err}", file=sys.stderr)
        return 1

    if not override_entries and not review_entries:
        print(
            "❌ No applied override or review manifest entries found in committed ledger "
            "delta or PR body.",
            file=sys.stderr,
        )
        return 1

    override_output_path.write_text(
        json.dumps(override_entries, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    review_output_path.write_text(
        json.dumps(review_entries, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(
        f"Extracted {len(override_entries)} override and {len(review_entries)} "
        "review manifest entry(ies)."
    )
    return 0


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Prepare override sync PR bodies and extract post-merge manifests."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    pr_parser = subparsers.add_parser(
        "prepare-pr-body",
        help="Render the sync-approved-overrides pull request body markdown.",
    )
    pr_parser.add_argument(
        "--override-manifest",
        default=DEFAULT_OVERRIDE_MANIFEST_PATH,
        help="Path to the applied overrides JSON manifest.",
    )
    pr_parser.add_argument(
        "--review-manifest",
        default=DEFAULT_REVIEW_MANIFEST_PATH,
        help="Path to the applied reviews JSON manifest.",
    )
    pr_parser.add_argument(
        "--output",
        default=DEFAULT_PR_BODY_PATH,
        help="Output path for the generated PR body markdown.",
    )

    extract_parser = subparsers.add_parser(
        "extract-merge-manifests",
        help="Extract applied override and review manifests from merged ledger delta and PR body.",
    )
    extract_parser.add_argument(
        "--override-output",
        default=DEFAULT_OVERRIDE_MANIFEST_PATH,
        help="Output path for the extracted override manifest JSON.",
    )
    extract_parser.add_argument(
        "--review-output",
        default=DEFAULT_REVIEW_MANIFEST_PATH,
        help="Output path for the extracted review manifest JSON.",
    )
    extract_parser.add_argument(
        "--ledger-path",
        default=DEFAULT_APPROVED_OVERRIDE_LEDGER_PATH,
        help="Path to the committed approved override ledger JSON.",
    )
    extract_parser.add_argument(
        "--base-ledger-ref",
        default=DEFAULT_BASE_LEDGER_REF,
        help="Git revision:path spec for the pre-merge override ledger.",
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.command == "prepare-pr-body":
        return prepare_pr_body(
            override_manifest_path=pathlib.Path(args.override_manifest),
            review_manifest_path=pathlib.Path(args.review_manifest),
            output_path=pathlib.Path(args.output),
        )

    if args.command == "extract-merge-manifests":
        return extract_merge_manifests(
            override_output_path=pathlib.Path(args.override_output),
            review_output_path=pathlib.Path(args.review_output),
            ledger_path=args.ledger_path,
            base_ledger_ref=args.base_ledger_ref,
        )

    return 1


if __name__ == "__main__":
    raise SystemExit(main())

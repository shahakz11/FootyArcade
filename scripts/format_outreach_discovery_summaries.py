#!/usr/bin/env python3
"""Format GitHub Actions step summaries for weekly outreach prospect discovery and live verification."""

from __future__ import annotations

import argparse
import json
import os
import pathlib

DEFAULT_DISCOVERY_SUMMARY_PATH = "/tmp/outreach_discovery_summary.json"
DEFAULT_LIVE_REPORT_PATH = "/tmp/outreach_leads_live_report.json"


def _load_json_object(
    path: pathlib.Path,
    *,
    missing_message: str,
    empty_message: str,
    invalid_prefix: str,
    not_object_message: str,
) -> tuple[dict | None, str | None]:
    if not path.is_file():
        return None, missing_message
    raw_text = path.read_text(encoding="utf-8").strip()
    if not raw_text:
        return None, empty_message
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        return None, f"{invalid_prefix}: {exc}._"
    if not isinstance(parsed, dict):
        return None, not_object_message
    return parsed, None


def render_discovery_summary(
    summary_path: pathlib.Path = pathlib.Path(DEFAULT_DISCOVERY_SUMMARY_PATH),
) -> str:
    lines = ["## Weekly Outreach Prospect Discovery Summary", ""]
    data, notice = _load_json_object(
        summary_path,
        missing_message=f"_No summary JSON was generated at `{summary_path}`._",
        empty_message=f"_Summary JSON at `{summary_path}` is empty._",
        invalid_prefix=f"_Summary JSON at `{summary_path}` is invalid JSON",
        not_object_message=f"_Summary JSON at `{summary_path}` is not a JSON object._",
    )
    if notice is not None:
        lines.append(notice)
    elif data is not None:
        langs = ", ".join(str(x).upper() for x in (data.get("languages") or [])) or "none"
        lines.extend(
            [
                "| Metric | Value |",
                "| --- | --- |",
                f"| Status | {'OK' if data.get('ok', True) else 'FAILED'} |",
                f"| Languages | {langs} |",
                f"| Dry run | {bool(data.get('dry_run', False))} |",
                f"| Scanned | {int(data.get('scanned', 0))} |",
                f"| Accepted | {int(data.get('accepted', 0))} |",
                f"| Skipped duplicates | {int(data.get('skipped_duplicates', 0))} |",
                f"| Rejected unreachable | {int(data.get('rejected_unreachable', 0))} |",
                f"| Rejected parked | {int(data.get('rejected_parked', 0))} |",
                f"| Rejected low relevance | {int(data.get('rejected_low_relevance', 0))} |",
            ]
        )
        push_resp = data.get("push_response")
        if isinstance(push_resp, dict) and isinstance(push_resp.get("result"), dict):
            res = push_resp["result"]
            lines.extend(
                [
                    "",
                    "### Sheet Ingestion Counts",
                    "",
                    "| Metric | Value |",
                    "| --- | --- |",
                    f"| Inserted READY | {int(res.get('insertedReady', 0))} |",
                    f"| Inserted PENDING_REVIEW | {int(res.get('insertedPendingReview', 0))} |",
                    f"| Inserted NEEDS_FALLBACK | {int(res.get('insertedNeedsFallback', 0))} |",
                    f"| Skipped duplicate (sheet) | {int(res.get('skippedDuplicate', 0))} |",
                    f"| Skipped suppressed | {int(res.get('skippedSuppressed', 0))} |",
                    f"| Rejected invalid | {int(res.get('rejectedInvalid', 0))} |",
                    f"| Truncated | {int(res.get('truncatedCount', 0))} |",
                ]
            )
        errors = data.get("errors") or []
        if errors:
            lines.extend(["", "### Errors", ""])
            for err in errors:
                lines.append(f"- {err}")

    return "\n".join(lines) + "\n"


def render_live_verify_summary(
    report_path: pathlib.Path = pathlib.Path(DEFAULT_LIVE_REPORT_PATH),
) -> str:
    lines = ["## Weekly Live Outreach Leads Verification Summary", ""]
    data, notice = _load_json_object(
        report_path,
        missing_message=f"_No live verification JSON report was generated at `{report_path}`._",
        empty_message=f"_Live verification JSON report at `{report_path}` is empty._",
        invalid_prefix=f"_Live verification JSON report at `{report_path}` is invalid JSON",
        not_object_message=f"_Live verification JSON report at `{report_path}` is not a JSON object._",
    )
    if notice is not None:
        lines.append(notice)
    elif data is not None:
        errors = data.get("errors") or []
        warnings = data.get("warnings") or []
        lines.extend(
            [
                "| Metric | Value |",
                "| --- | --- |",
                f"| Status | {'OK' if data.get('ok', False) else 'FAILED'} |",
                f"| English READY leads | {int(data.get('en_count', 0))} |",
                f"| Spanish READY leads | {int(data.get('es_count', 0))} |",
                f"| Portuguese READY leads | {int(data.get('pt_count', 0))} |",
                f"| Domains MX/HTTP checked | {int(data.get('mx_checked', 0))} |",
                f"| Fallback URLs checked | {int(data.get('fallback_urls_checked', 0))} |",
                f"| playmaker.best URLs checked | {int(data.get('playmaker_urls_checked', 0))} |",
                f"| Errors | {len(errors)} |",
                f"| Warnings | {len(warnings)} |",
            ]
        )
        if errors:
            lines.extend(["", "### Errors", ""])
            for err in errors:
                lines.append(f"- {err}")
        if warnings:
            lines.extend(["", "### Warnings (first 50)", ""])
            for warn in warnings[:50]:
                lines.append(f"- {warn}")
            if len(warnings) > 50:
                lines.append(f"- _...and {len(warnings) - 50} more warnings (see JSON artifact)._")

    return "\n".join(lines) + "\n"


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Format weekly outreach discovery and live lead verification step summaries."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    discovery_parser = subparsers.add_parser(
        "discovery",
        help="Append weekly outreach discovery summary to GITHUB_STEP_SUMMARY.",
    )
    discovery_parser.add_argument(
        "--summary",
        default=DEFAULT_DISCOVERY_SUMMARY_PATH,
        help="Path to the outreach discovery JSON summary file.",
    )
    discovery_parser.add_argument(
        "--step-summary",
        default="",
        help="Optional explicit step summary markdown path (defaults to GITHUB_STEP_SUMMARY).",
    )

    live_parser = subparsers.add_parser(
        "live-verify",
        help="Append live outreach lead verification summary to GITHUB_STEP_SUMMARY.",
    )
    live_parser.add_argument(
        "--report",
        default=DEFAULT_LIVE_REPORT_PATH,
        help="Path to the live outreach lead verification JSON report file.",
    )
    live_parser.add_argument(
        "--step-summary",
        default="",
        help="Optional explicit step summary markdown path (defaults to GITHUB_STEP_SUMMARY).",
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    step_summary_path = (args.step_summary or os.environ.get("GITHUB_STEP_SUMMARY", "")).strip()
    if not step_summary_path:
        return 0

    if args.command == "discovery":
        content = render_discovery_summary(pathlib.Path(args.summary))
    elif args.command == "live-verify":
        content = render_live_verify_summary(pathlib.Path(args.report))
    else:
        return 1

    with open(step_summary_path, "a", encoding="utf-8") as fh:
        fh.write(content)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

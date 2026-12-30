#!/usr/bin/env python3
"""
Dry-runnable maintenance CLI for auditing and remediating dirty outreach rows.

Supports two modes:
  1. Local CSV audit/cleanup (--csv <path> [--tab "Outreach - English"])
  2. Remote Apps Script Web App action (--remote [--apply])

Defaults to --dry-run (read-only) and NEVER touches protected sent history
(SENT, REPLIED, BOUNCED, UNSUBSCRIBED, FALLBACK_SENT, SKIP).
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import pathlib
import re
import sys
from typing import Any

_SCRIPTS_DIR = str(pathlib.Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from gas_http_client import GasHttpError, post_gas_json  # noqa: E402
from outreach_discovery import (  # noqa: E402
    COMPETITOR_AND_INSTITUTIONAL_DOMAINS,
    is_excluded_discovery_domain,
)
from outreach_prospector import (  # noqa: E402
    API_TOKEN_ENV,
    MAX_COMPANY_NAME_LENGTH,
    WEBAPP_URL_ENV,
    _is_dedicated_contact_form_url,
    sanitize_company_name,
)

PROTECTED_STATUSES = frozenset(
    {"SENT", "REPLIED", "BOUNCED", "UNSUBSCRIBED", "FALLBACK_SENT", "SENDING", "SKIP"}
)
OFF_TOPIC_CLEANUP_DOMAINS = frozenset({"elordenmundial.com", "lanternpodcasts.com"})
_SOCIAL_TAG_RE = re.compile(
    r"\((?:Twitter|LinkedIn|Instagram|YouTube|TikTok|Facebook)\s*:", re.IGNORECASE
)
_SOCIAL_CHANNEL_RE = re.compile(r"\b(?:Twitter|LinkedIn|Instagram|YouTube|TikTok)\b", re.IGNORECASE)


def _extract_row_domain(email: str, fallback_url: str) -> str:
    em = str(email or "").strip().lower()
    if "@" in em:
        return em.rsplit("@", 1)[1].strip().rstrip(".")
    raw = str(fallback_url or "").strip()
    if not raw:
        return ""
    stripped = re.sub(r"^https?://", "", raw, flags=re.IGNORECASE)
    stripped = re.sub(r"^www\.", "", stripped, flags=re.IGNORECASE)
    host = re.split(r"[\s/?#(]", stripped, maxsplit=1)[0].strip().lower().rstrip(".")
    return host


def _is_off_topic_domain(domain: str) -> bool:
    dom = str(domain or "").strip().lower().rstrip(".")
    if not dom:
        return False
    return any(dom == d or dom.endswith(f".{d}") for d in OFF_TOPIC_CLEANUP_DOMAINS)


def _has_dedicated_contact_or_social(fallback_url: str, fallback_channel: str) -> bool:
    if _SOCIAL_TAG_RE.search(str(fallback_url or "")):
        return True
    if _SOCIAL_CHANNEL_RE.search(str(fallback_channel or "")):
        return True
    primary_url = str(fallback_url or "").split(" (", 1)[0].strip()
    return _is_dedicated_contact_form_url(primary_url)


def _needs_brand_repair(company: str, domain: str, subject: str) -> bool:
    raw_company = str(company or "")
    raw_subject = str(subject or "")
    if any(ch in raw_company for ch in ("\r", "\n", "\t")) or any(
        ch in raw_subject for ch in ("\r", "\n", "\t")
    ):
        return True
    if len(raw_company) > MAX_COMPANY_NAME_LENGTH:
        return True
    if any(ch in raw_company for ch in ("—", "–", "|", "•")):
        return True
    return sanitize_company_name(raw_company, domain) != raw_company.strip()


_PT_TAB_TOKEN_RE = re.compile(r"(?:^|[\s\-_/])pt(?:[-_]br)?(?:$|[\s\-_/])", re.IGNORECASE)
_ES_TAB_TOKEN_RE = re.compile(r"(?:^|[\s\-_/])es(?:$|[\s\-_/])", re.IGNORECASE)


def _infer_tab_language(tab_name: str) -> str:
    """Infers outreach language ('pt', 'es', or 'en') from a sheet tab name."""
    norm = str(tab_name or "").strip().lower()
    if (
        "portuguese" in norm
        or "português" in norm
        or "portugues" in norm
        or _PT_TAB_TOKEN_RE.search(norm)
    ):
        return "pt"
    if "spanish" in norm or "español" in norm or "espanol" in norm or _ES_TAB_TOKEN_RE.search(norm):
        return "es"
    return "en"


def evaluate_rows_for_cleanup(
    rows: list[dict[str, str]],
    *,
    tab_name: str = "Outreach - English",
) -> dict[str, Any]:
    """Evaluates outreach sheet rows and returns a dry-run remediation plan."""
    tab_language = _infer_tab_language(tab_name)
    report: dict[str, Any] = {
        "dryRun": True,
        "tab": tab_name,
        "scannedRows": 0,
        "protectedSkipped": 0,
        "unchanged": 0,
        "repaired": [],
        "reclassified": [],
        "removed": [],
    }

    for idx, row in enumerate(rows, start=2):
        status = str(row.get("Status") or "").strip().upper()
        company = str(row.get("Company / Entity") or row.get("Target Company") or "")
        email = str(row.get("Recipient Email") or "").strip()
        fallback_channel = str(row.get("Fallback Channel") or "").strip()
        fallback_url = str(row.get("Fallback URL / Handle") or "").strip()
        subject = str(row.get("Subject") or "")

        if not status and not company and not email and not fallback_url:
            continue
        report["scannedRows"] += 1

        if status in PROTECTED_STATUSES:
            report["protectedSkipped"] += 1
            continue

        domain = _extract_row_domain(email, fallback_url)
        if domain and (
            is_excluded_discovery_domain(domain, language=tab_language)
            or any(
                domain == blocked or domain.endswith(f".{blocked}")
                for blocked in COMPETITOR_AND_INSTITUTIONAL_DOMAINS
            )
            or _is_off_topic_domain(domain)
        ):
            reason = (
                "off_topic_domain"
                if _is_off_topic_domain(domain)
                else "blocked_competitor_or_institution"
            )
            report["removed"].append(
                {
                    "tab": tab_name,
                    "rowIndex": int(row.get("_row_index") or idx),
                    "status": status,
                    "domain": domain,
                    "company": " ".join(company.split()),
                    "reason": reason,
                }
            )
            continue

        if not email and status == "NEEDS_FALLBACK":
            if not _has_dedicated_contact_or_social(fallback_url, fallback_channel):
                report["removed"].append(
                    {
                        "tab": tab_name,
                        "rowIndex": int(row.get("_row_index") or idx),
                        "status": status,
                        "domain": domain,
                        "company": " ".join(company.split()),
                        "reason": "no_email_bare_homepage",
                    }
                )
                continue

            clean_company = sanitize_company_name(company, domain)
            report["reclassified"].append(
                {
                    "tab": tab_name,
                    "rowIndex": int(row.get("_row_index") or idx),
                    "domain": domain,
                    "oldStatus": status,
                    "newStatus": "PENDING_REVIEW",
                    "oldCompany": company,
                    "newCompany": clean_company,
                }
            )
            continue

        if _needs_brand_repair(company, domain, subject):
            clean_company = sanitize_company_name(company, domain)
            report["repaired"].append(
                {
                    "tab": tab_name,
                    "rowIndex": int(row.get("_row_index") or idx),
                    "status": status,
                    "domain": domain,
                    "oldCompany": company,
                    "newCompany": clean_company,
                }
            )
            continue

        report["unchanged"] += 1

    return report


def run_remote_cleanup(
    *,
    dry_run: bool = True,
    tab_names: list[str] | None = None,
    webapp_url: str | None = None,
    api_token: str | None = None,
) -> dict[str, Any]:
    """Calls the Apps Script Web App cleanup_dirty_prospects action."""
    target_url = (
        webapp_url if webapp_url is not None else os.environ.get(WEBAPP_URL_ENV, "")
    ).strip()
    token = (api_token if api_token is not None else os.environ.get(API_TOKEN_ENV, "")).strip()
    if not target_url or not token:
        missing = WEBAPP_URL_ENV if not target_url else API_TOKEN_ENV
        raise RuntimeError(f"Missing required environment variable: {missing}")

    payload: dict[str, Any] = {
        "action": "cleanup_dirty_prospects",
        "token": token,
        "dryRun": bool(dry_run),
    }
    if tab_names:
        payload["tabNames"] = list(tab_names)

    return post_gas_json(
        target_url,
        payload,
        expected_statuses=("ok",),
        timeout=30,
        max_retries=3,
        context_label="cleanup_dirty_prospects",
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Audit and clean dirty outreach rows (defaults to dry-run)."
    )
    parser.add_argument("--csv", dest="csv_path", help="Path to exported outreach CSV to audit.")
    parser.add_argument("--tab", default="Outreach - English", help="Tab label for CSV audit.")
    parser.add_argument(
        "--remote",
        action="store_true",
        help="Invoke the deployed Apps Script cleanup_dirty_prospects Web App action.",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Apply mutations remotely (without --apply, runs strictly in --dry-run mode).",
    )
    parser.add_argument("--json-out", help="Optional path to write JSON remediation report.")
    args = parser.parse_args(argv)

    if args.remote:
        try:
            report = run_remote_cleanup(dry_run=not args.apply)
        except (RuntimeError, GasHttpError) as exc:
            print(f"❌ Remote cleanup failed: {exc}", file=sys.stderr)
            return 1
    elif args.csv_path:
        with open(args.csv_path, encoding="utf-8-sig", newline="") as fh:
            rows = list(csv.DictReader(fh))
        report = evaluate_rows_for_cleanup(rows, tab_name=args.tab)
    else:
        parser.error("Specify either --csv <path> or --remote.")
        return 2

    if args.json_out:
        pathlib.Path(args.json_out).write_text(
            json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )

    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

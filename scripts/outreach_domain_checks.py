#!/usr/bin/env python3
"""
Shared Outreach Domain Validation Helpers
-----------------------------------------
Standard-library-only DNS MX resolution (DoH + dig fallback), suspect-MX pattern
matching, and domain-parking HTML signature detection shared across:
  - scripts/verify_outreach_leads.py
  - scripts/outreach_prospector.py
  - scripts/outreach_discovery.py
"""

from __future__ import annotations

import json
import re
import subprocess
import urllib.parse
import urllib.request

_DIG_STATUS_RE = re.compile(r"\bstatus:\s*([A-Z0-9_-]+)", re.IGNORECASE)

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)
DOH_RESOLVE_URL = "https://dns.google/resolve"

SUSPECT_MX_PATTERNS = (
    "buzondecorreo.com",
    "registrar-servers.com",
    "sedoparking.com",
    "parkingcrew.net",
    "bodis.com",
    "afternic.com",
    "park-mx.",
    "above.com",
    "hugedomains.com",
    "hosts.co.uk",
)

PARKING_HTML_SIGNATURES = (
    "parking2.css",
    "sedoparking",
    "domain is for sale",
    "buy this domain",
    "this domain is parked",
    "parked free, courtesy of",
    "dan.com/buy-domain",
    "afternic.com",
    "bodis.com",
    "hugedomains.com",
)


def query_doh_mx_records(domain: str, timeout: int = 8) -> tuple[str, list[str]]:
    """Queries Google DNS-over-HTTPS for MX records.

    Returns (status_code, mx_exchanges):
      - ('ok', ['aspmx.l.google.com', ...])
      - ('nxdomain', [])
      - ('null_mx', [])
      - ('no_mx', [])
      - ('error', [])
    """
    query = urllib.parse.urlencode({"name": domain, "type": "MX"})
    req = urllib.request.Request(
        f"{DOH_RESOLVE_URL}?{query}",
        headers={"Accept": "application/dns-json", "User-Agent": USER_AGENT},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except Exception:
        return "error", []

    if not isinstance(payload, dict):
        return "error", []

    rcode = payload.get("Status")
    if rcode == 3:
        return "nxdomain", []
    if rcode != 0:
        return "error", []

    answers = payload.get("Answer") or []
    if not isinstance(answers, list):
        return "no_mx", []

    exchanges: list[str] = []
    saw_null_mx = False
    for ans in answers:
        if not isinstance(ans, dict) or ans.get("type") != 15:
            continue
        parts = str(ans.get("data", "")).strip().split()
        if len(parts) < 2:
            continue
        exchange = parts[1].strip().lower()
        if exchange == ".":
            saw_null_mx = True
        else:
            exchanges.append(exchange.rstrip("."))

    if exchanges:
        return "ok", exchanges
    if saw_null_mx:
        return "null_mx", []
    return "no_mx", []


def query_dig_mx_records(domain: str, timeout: int = 8) -> tuple[str, list[str]]:
    """Fallback MX lookup using `dig +noall +comments +answer MX <domain>`.

    Returns the same (status_code, mx_exchanges) tuple contract as query_doh_mx_records.
    """
    try:
        proc = subprocess.run(
            ["dig", "+noall", "+comments", "+answer", "MX", domain],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except Exception:
        return "error", []

    if proc.returncode != 0:
        return "error", []

    lines = [line.strip() for line in (proc.stdout or "").splitlines() if line.strip()]
    dns_status: str | None = None
    for line in lines:
        if line.startswith(";;"):
            match = _DIG_STATUS_RE.search(line)
            if match:
                dns_status = match.group(1).upper()
                break

    if dns_status == "NXDOMAIN":
        return "nxdomain", []
    if dns_status != "NOERROR":
        return "error", []

    exchanges: list[str] = []
    saw_null_mx = False
    for line in lines:
        if line.startswith(";"):
            continue
        parts = line.split()
        if len(parts) < 6 or parts[3].upper() != "MX":
            continue
        exchange = parts[5].strip().lower()
        if exchange == ".":
            saw_null_mx = True
        else:
            exchanges.append(exchange.rstrip("."))

    if exchanges:
        return "ok", exchanges
    if saw_null_mx:
        return "null_mx", []
    return "no_mx", []


def resolve_mx_records(domain: str, timeout: int = 8) -> tuple[str, list[str]]:
    """Resolves MX records via DoH, falling back to `dig` only on transient errors."""
    status, exchanges = query_doh_mx_records(domain, timeout=timeout)
    if status != "error":
        return status, exchanges
    return query_dig_mx_records(domain, timeout=timeout)


def is_suspect_mx_host(mx_host: str) -> bool:
    """Returns True if an MX exchange hostname matches known parking/registrar patterns."""
    cleaned = str(mx_host or "").strip().lower().rstrip(".")
    if not cleaned or cleaned == ".":
        return True
    return any(pattern in cleaned for pattern in SUSPECT_MX_PATTERNS)


def has_suspect_mx(exchanges: list[str]) -> str | None:
    """Returns the first MX exchange matching SUSPECT_MX_PATTERNS, or None."""
    for exch in exchanges:
        lower = exch.lower()
        for pat in SUSPECT_MX_PATTERNS:
            if pat in lower:
                return exch
    return None


def find_parked_html_signature(html: str) -> str | None:
    """Returns the first matched domain-parking signature in HTML, or None."""
    lower = (html or "").lower()
    for sig in PARKING_HTML_SIGNATURES:
        if sig in lower:
            return sig
    return None

#!/usr/bin/env python3
r"""
Shared Outreach Domain Validation & HTML Email Extraction Helpers
-----------------------------------------------------------------
Standard-library-only DNS MX resolution (DoH + dig fallback), suspect-MX pattern
matching, domain-parking HTML signature detection, and HTML email extraction
(including Cloudflare data-cfemail, JSON-LD, Next.js __NEXT_DATA__, and \uXXXX
unicode escapes) shared across:
  - scripts/verify_outreach_leads.py
  - scripts/outreach_prospector.py
  - scripts/outreach_discovery.py
"""

from __future__ import annotations

import html as html_module
import json
import re
import subprocess
import urllib.parse
import urllib.request
from typing import Any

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

EMAIL_REGEX = re.compile(
    r"^[a-zA-Z0-9_.+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$"
)
HTML_EMAIL_LOCAL_REGEX = re.compile(r"[a-zA-Z0-9_.+-]+$")
HTML_EMAIL_DOMAIN_REGEX = re.compile(r"[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+")
MAILTO_REGEX = re.compile(r"mailto:([^\"'?\s<>]+)", re.IGNORECASE)
SCRIPT_STYLE_BLOCK_REGEX = re.compile(
    r"<(script|style)\b[^>]*>.*?</\1\s*>", re.IGNORECASE | re.DOTALL
)
_STRUCTURED_SCRIPT_REGEX = re.compile(
    r"<script\b([^>]*)>(.*?)</script\s*>", re.IGNORECASE | re.DOTALL
)
_JSON_LD_ATTR_REGEX = re.compile(r"""\btype\s*=\s*["']application/ld\+json["']""", re.IGNORECASE)
_JSON_SCRIPT_ATTR_REGEX = re.compile(r"""\btype\s*=\s*["']application/json["']""", re.IGNORECASE)
_NEXT_DATA_ATTR_REGEX = re.compile(r"""\bid\s*=\s*["']__NEXT_DATA__["']""", re.IGNORECASE)
_CFEMAIL_REGEX = re.compile(r"""data-cfemail\s*=\s*["']?([0-9a-fA-F]+)["']?""", re.IGNORECASE)
_CFEMAIL_HREF_REGEX = re.compile(r"/cdn-cgi/l/email-protection#([0-9a-fA-F]+)", re.IGNORECASE)
JSON_UNICODE_ESCAPE_REGEX = re.compile(r"\\u([0-9a-fA-F]{4})")

BLOCKED_EMAIL_DOMAIN_SUFFIXES = (
    "sentry.io",
    "wixpress.com",
    "example.com",
    "example.org",
    "example.net",
    "email.com",
    "invalid",
)

NON_EMAIL_ASSET_EXTENSIONS = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".svg",
        ".webp",
        ".ico",
        ".css",
        ".js",
        ".woff",
        ".woff2",
        ".ttf",
        ".eot",
        ".mp4",
        ".webm",
        ".avif",
        ".pdf",
        ".json",
    }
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


def is_blocked_email_domain(domain: str) -> bool:
    """Returns True if an email domain matches a blocked placeholder/telemetry suffix."""
    clean = (domain or "").strip().lower().rstrip(".")
    return any(
        clean == suffix or clean.endswith("." + suffix) for suffix in BLOCKED_EMAIL_DOMAIN_SUFFIXES
    )


def _decode_cfemail(hex_str: str) -> str | None:
    """Decodes a Cloudflare data-cfemail XOR-obfuscated hex string."""
    if not hex_str or len(hex_str) < 4 or len(hex_str) % 2 != 0:
        return None
    try:
        key = int(hex_str[:2], 16)
        decoded_bytes = bytes(int(hex_str[i : i + 2], 16) ^ key for i in range(2, len(hex_str), 2))
        return decoded_bytes.decode("utf-8", errors="ignore").strip()
    except (ValueError, OverflowError):
        return None


def _collect_emails_from_text(text: str, candidates: set[str]) -> None:
    """Collects raw email candidates from plain/decoded text into candidates."""
    if "@" not in text:
        return
    for raw in MAILTO_REGEX.findall(text):
        decoded = urllib.parse.unquote(raw).strip()
        for part in decoded.split(","):
            candidates.add(part.strip().rstrip(".,;:!?)").lower())

    # Scan bounded windows centered on each '@' to guarantee O(n) performance without slicing neighbors.
    idx = 0
    text_len = len(text)
    while True:
        at_pos = text.find("@", idx)
        if at_pos == -1:
            break
        left_start = max(0, at_pos - 64)
        local_match = HTML_EMAIL_LOCAL_REGEX.search(text[left_start:at_pos])
        domain_match = HTML_EMAIL_DOMAIN_REGEX.match(text[at_pos + 1 : min(text_len, at_pos + 255)])
        if local_match and domain_match:
            raw_email = f"{local_match.group(0)}@{domain_match.group(0)}"
            candidates.add(raw_email.strip().rstrip(".,;:!?)").lower())
        idx = at_pos + 1


def _extract_structured_script_emails(html: str, candidates: set[str]) -> None:
    """Extracts email candidates from JSON-LD, application/json, and Next.js __NEXT_DATA__ script blocks."""
    for attrs, content in _STRUCTURED_SCRIPT_REGEX.findall(html):
        if not (
            _JSON_LD_ATTR_REGEX.search(attrs)
            or _JSON_SCRIPT_ATTR_REGEX.search(attrs)
            or _NEXT_DATA_ATTR_REGEX.search(attrs)
        ):
            continue
        raw_json = (content or "").strip()
        if not raw_json:
            continue
        try:
            payload = json.loads(raw_json)
        except (json.JSONDecodeError, ValueError, TypeError):
            continue
        stack: list[Any] = [payload]
        while stack:
            item = stack.pop()
            if isinstance(item, str):
                if "@" in item or "mailto:" in item.lower() or "\\u" in item:
                    normalized = JSON_UNICODE_ESCAPE_REGEX.sub(
                        lambda m: chr(int(m.group(1), 16)), item
                    )
                    normalized = html_module.unescape(normalized)
                    normalized = MAILTO_REGEX.sub(
                        lambda m: f"mailto:{urllib.parse.unquote(m.group(1))}", normalized
                    )
                    _collect_emails_from_text(normalized, candidates)
            elif isinstance(item, dict):
                stack.extend(item.values())
            elif isinstance(item, list):
                stack.extend(item)


def extract_emails_from_html(html: str) -> set[str]:
    """Extracts published mailto:, Cloudflare-obfuscated, structured JSON, and visible emails."""
    if not html:
        return set()

    candidates: set[str] = set()

    # Decode Cloudflare data-cfemail XOR attributes and /cdn-cgi/l/email-protection# hrefs before stripping tags.
    for encoded in (*_CFEMAIL_REGEX.findall(html), *_CFEMAIL_HREF_REGEX.findall(html)):
        decoded = _decode_cfemail(encoded)
        if decoded:
            _collect_emails_from_text(decoded, candidates)

    # Extract emails from JSON-LD and Next.js __NEXT_DATA__ blocks before stripping other scripts.
    _extract_structured_script_emails(html, candidates)

    # Strip <script>/<style> blocks, decode JSON \uXXXX escapes, unescape HTML entities,
    # and decode URL-encoded mailto: links before checking for '@'.
    cleaned_html = SCRIPT_STYLE_BLOCK_REGEX.sub(" ", html)
    cleaned_html = JSON_UNICODE_ESCAPE_REGEX.sub(lambda m: chr(int(m.group(1), 16)), cleaned_html)
    cleaned_html = html_module.unescape(cleaned_html)
    cleaned_html = MAILTO_REGEX.sub(
        lambda m: f"mailto:{urllib.parse.unquote(m.group(1))}", cleaned_html
    )
    _collect_emails_from_text(cleaned_html, candidates)

    valid: set[str] = set()
    for email in candidates:
        if len(email) > 254 or not EMAIL_REGEX.match(email):
            continue
        if any(email.endswith(ext) for ext in NON_EMAIL_ASSET_EXTENSIONS):
            continue
        domain = email.rsplit("@", 1)[1]
        if is_blocked_email_domain(domain):
            continue
        valid.add(email)
    return valid

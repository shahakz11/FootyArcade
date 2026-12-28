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
import ipaddress
import json
import re
import socket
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
REDIRECT_STATUS_CODES = frozenset({301, 302, 303, 307, 308})

# Strict public-FQDN domain validation (mirrors gas_outreach/Code.js)
PUBLIC_FQDN_REGEX = re.compile(r"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
IPV4_LITERAL_REGEX = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")
INVALID_DOMAIN_CHARS_REGEX = re.compile(r"[@:?#\s\\/[\]]")
BLOCKED_DOMAIN_SUFFIXES = (
    ".local",
    ".internal",
    ".localhost",
    ".localdomain",
    ".lan",
    ".home.arpa",
    ".intranet",
    ".corp",
)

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


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Prevents urllib from following HTTP redirects automatically."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def validate_and_normalize_domain(raw_domain: str) -> str:
    """Validates and normalizes a raw domain input against a strict public FQDN allowlist.

    Mirrors validateAndNormalizeDomain() in gas_outreach/Code.js: strips scheme
    (and matching scheme-default port :80/:443 when a scheme is present), trailing
    slashes, and leading www., then rejects empty values, lengths over 253,
    credentials, non-default or schemeless ports, query/fragment delimiters,
    whitespace, IPv4/IPv6 literals, localhost, and private suffixes.
    """
    if not isinstance(raw_domain, str):
        raise ValueError(f"Invalid domain: {raw_domain!r}")

    trimmed = raw_domain.strip()
    if not trimmed:
        raise ValueError("Invalid domain: empty value")

    scheme_match = re.match(r"^(https?)://", trimmed, flags=re.IGNORECASE)
    scheme = scheme_match.group(1).lower() if scheme_match else ""
    domain = re.sub(r"^https?://", "", trimmed, flags=re.IGNORECASE)
    domain = re.sub(r"/+$", "", domain).lower()

    if scheme and "@" not in domain and "[" not in domain and "]" not in domain and ":" in domain:
        host, _sep, port = domain.partition(":")
        default_port = "443" if scheme == "https" else "80"
        if host and port == default_port:
            domain = host

    domain = re.sub(r"^www\.", "", domain, flags=re.IGNORECASE)

    if (
        not domain
        or len(domain) > 253
        or INVALID_DOMAIN_CHARS_REGEX.search(domain)
        or IPV4_LITERAL_REGEX.match(domain)
        or not PUBLIC_FQDN_REGEX.match(domain)
        or domain == "localhost"
        or any(domain.endswith(suffix) for suffix in BLOCKED_DOMAIN_SUFFIXES)
    ):
        raise ValueError(f"Invalid domain: {raw_domain!r}")

    return domain


def _is_public_ip(ip_str: str) -> bool:
    """Returns True only for globally routable public IPv4/IPv6 addresses."""
    cleaned = str(ip_str or "").split("%", 1)[0].strip()
    try:
        ip = ipaddress.ip_address(cleaned)
    except ValueError:
        return False

    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped

    return (
        not (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        )
        and ip.is_global
    )


def classify_host_dns(host: str) -> str:
    """Resolves host via DNS and classifies it as 'public', 'dns_error', or 'non_public'.

    Returns:
      - 'public': DNS returned one or more addresses and every address is globally routable.
      - 'dns_error': DNS lookup failed (e.g. socket.gaierror / OSError) or returned no A/AAAA records.
      - 'non_public': DNS returned at least one private, loopback, link-local, or otherwise non-public IP.
    """
    try:
        addr_infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        return "dns_error"

    if not addr_infos:
        return "dns_error"

    for info in addr_infos:
        sockaddr = info[4]
        if not sockaddr or not _is_public_ip(sockaddr[0]):
            return "non_public"
    return "public"


def _resolves_to_public_ips(host: str) -> bool:
    """Resolves host via DNS and fails closed unless every returned IP is public."""
    return classify_host_dns(host) == "public"


def parse_public_http_url(
    url: str, expected_apex_domain: str | None = None
) -> tuple[str, str, str] | None:
    """Validates an http(s) URL against public FQDN and optional same-site rules.

    Accepts and strips explicit scheme-default ports (:443 for https, :80 for http).
    Rejects non-http(s) schemes, control characters, embedded credentials,
    non-standard/mismatched/empty ports, IP literals, localhost, and private suffixes.
    Returns (normalized_url_without_fragment, canonical_base_url, host) or None.
    """
    if not isinstance(url, str):
        return None
    stripped = url.strip()
    if not stripped or any(ch in stripped for ch in ("\r", "\n", "\x00")):
        return None

    parsed = urllib.parse.urlsplit(stripped)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        return None

    netloc = parsed.netloc.strip().lower()
    if (
        not netloc
        or parsed.username is not None
        or parsed.password is not None
        or "@" in netloc
        or "[" in netloc
        or "]" in netloc
    ):
        return None

    if ":" in netloc:
        host, _sep, port = netloc.partition(":")
        default_port = "443" if scheme == "https" else "80"
        if not host or port != default_port:
            return None
        netloc = host

    try:
        normalized_apex = validate_and_normalize_domain(netloc)
    except ValueError:
        return None

    if expected_apex_domain is not None:
        if normalized_apex != expected_apex_domain:
            return None
        if netloc not in (expected_apex_domain, f"www.{expected_apex_domain}"):
            return None

    canonical_base_url = f"{scheme}://{netloc}"
    normalized_url = urllib.parse.urlunsplit(
        (scheme, netloc, parsed.path or "", parsed.query or "", "")
    )
    return normalized_url, canonical_base_url, netloc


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

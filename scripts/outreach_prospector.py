#!/usr/bin/env python3
"""
Playmaker Outreach Prospector & Verifier
----------------------------------------
Automates finding and evaluating football prospects (apps, blogs, fantasy, creators) in English and Spanish,
extracts contact channels (emails, contact forms, social media), and can push them directly
into the Google Sheet outreach tabs.
"""

import argparse
import csv
import html as html_module
import ipaddress
import json
import os
import re
import socket
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

try:
    import dns.resolver

    DNS_AVAILABLE = True
except ImportError:
    DNS_AVAILABLE = False


USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
WEBAPP_URL_ENV = "OUTREACH_WEBAPP_URL"
API_TOKEN_ENV = "OUTREACH_API_TOKEN"
DOH_RESOLVE_URL = "https://dns.google/resolve"
MAX_REDIRECT_HOPS = 3
MAX_RESPONSE_BYTES = 2 * 1024 * 1024  # 2 MiB
REDIRECT_STATUS_CODES = frozenset({301, 302, 303, 307, 308})
CSV_FIELDNAMES = (
    "domain",
    "company",
    "verified_emails",
    "unverified_emails",
    "contact_forms",
    "twitter",
    "linkedin",
    "instagram",
    "youtube",
)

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

# Common email extraction regex (requires alphabetic TLD of 2-63 letters)
EMAIL_REGEX = re.compile(
    r"(?<![a-zA-Z0-9_.+-])[a-zA-Z0-9_.+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}(?![a-zA-Z0-9-])"
)
SCRIPT_STYLE_BLOCK_REGEX = re.compile(
    r"<(script|style)\b[^>]*>.*?</\1\s*>", re.IGNORECASE | re.DOTALL
)
BLOCKED_EMAIL_DOMAIN_SUFFIXES = (
    "sentry.io",
    "wixpress.com",
    "example.com",
    "example.org",
    "example.net",
    "invalid",
)
IGNORED_EMAIL_ASSET_EXTENSIONS = (
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".svg",
    ".gif",
    ".css",
    ".js",
)

# Social media pattern matchers and non-profile route exclusions
EXCLUDED_SOCIAL_ROUTES = frozenset(
    {
        "share",
        "sharer",
        "intent",
        "home",
        "search",
        "watch",
        "p",
        "reel",
        "reels",
        "explore",
        "hashtag",
    }
)
SOCIAL_PATTERNS = {
    "twitter": re.compile(
        r"^https?://(?:www\.|mobile\.|m\.)?(?:twitter\.com|x\.com)/([a-zA-Z0-9_]{1,30})(?:[/?#]|$)",
        re.IGNORECASE,
    ),
    "linkedin": re.compile(
        r"^https?://(?:www\.)?linkedin\.com/(?:company|in)/([a-zA-Z0-9_-]+)(?:[/?#]|$)",
        re.IGNORECASE,
    ),
    "instagram": re.compile(
        r"^https?://(?:www\.)?instagram\.com/([a-zA-Z0-9_.-]{1,30})(?:[/?#]|$)",
        re.IGNORECASE,
    ),
    "youtube": re.compile(
        r"^https?://(?:www\.|m\.)?youtube\.com/(?:@|channel/|c/|user/)?([a-zA-Z0-9_.-]+)(?:[/?#]|$)",
        re.IGNORECASE,
    ),
}


def validate_and_normalize_domain(raw_domain: str) -> str:
    """Validates and normalizes a raw domain input against a strict public FQDN allowlist.

    Mirrors validateAndNormalizeDomain() in gas_outreach/Code.js: strips scheme,
    trailing slashes, and leading www., then rejects empty values, lengths over 253,
    credentials, ports, query/fragment delimiters, whitespace, IPv4/IPv6 literals,
    localhost, and private suffixes.
    """
    if not isinstance(raw_domain, str):
        raise ValueError(f"Invalid domain: {raw_domain!r}")

    trimmed = raw_domain.strip()
    if not trimmed:
        raise ValueError("Invalid domain: empty value")

    domain = re.sub(r"^https?://", "", trimmed, flags=re.IGNORECASE)
    domain = re.sub(r"/+$", "", domain)
    domain = re.sub(r"^www\.", "", domain, flags=re.IGNORECASE).lower()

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


class LinkExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links: set[str] = set()

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            for name, val in attrs:
                if name == "href" and val:
                    self.links.add(val.strip())


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Prevents urllib from following HTTP redirects automatically."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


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


def _resolves_to_public_ips(host: str) -> bool:
    """Resolves host via DNS and fails closed unless every returned IP is public."""
    try:
        addr_infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        return False

    if not addr_infos:
        return False

    for info in addr_infos:
        sockaddr = info[4]
        if not sockaddr or not _is_public_ip(sockaddr[0]):
            return False
    return True


def _parse_same_site_http_url(
    url: str, expected_apex_domain: str | None = None
) -> tuple[str, str, str] | None:
    """Validates an http(s) URL against public FQDN and same-site rules.

    Returns (normalized_url_without_fragment, canonical_base_url, host) or None.
    """
    if not isinstance(url, str) or not url.strip():
        return None

    parsed = urllib.parse.urlsplit(url.strip())
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        return None

    netloc = parsed.netloc.strip().lower()
    if not netloc or parsed.username is not None or parsed.password is not None or ":" in netloc:
        return None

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


def _read_bounded_bytes(response, max_bytes: int) -> bytes:
    """Reads up to max_bytes from an HTTP response stream."""
    chunks: list[bytes] = []
    remaining = max(0, int(max_bytes))
    while remaining > 0:
        chunk = response.read(remaining)
        if not chunk:
            break
        chunks.append(chunk[:remaining])
        remaining -= len(chunk[:remaining])
    return b"".join(chunks)


def fetch_url(
    url: str,
    timeout: int = 8,
    max_hops: int = MAX_REDIRECT_HOPS,
    max_bytes: int = MAX_RESPONSE_BYTES,
) -> tuple[str | None, str]:
    """Fetches an http(s) URL with bounded same-site redirects, public IP checks, and a size cap.

    Returns (decoded_html_or_none, canonical_base_url).
    """
    initial = _parse_same_site_http_url(url)
    if initial is None:
        return None, ""

    current_url, canonical_base_url, current_host = initial
    expected_apex_domain = validate_and_normalize_domain(current_host)
    opener = urllib.request.build_opener(_NoRedirectHandler())
    hop_limit = max(0, int(max_hops))

    for hop in range(hop_limit + 1):
        if not _resolves_to_public_ips(current_host):
            return None, canonical_base_url

        req = urllib.request.Request(current_url, headers={"User-Agent": USER_AGENT})
        redirect_location: str | None = None

        try:
            with opener.open(req, timeout=timeout) as response:
                status = getattr(response, "status", None)
                if status is None and hasattr(response, "getcode"):
                    status = response.getcode()

                headers = getattr(response, "headers", None)
                if status in REDIRECT_STATUS_CODES:
                    redirect_location = headers.get("Location", "") if headers else ""
                else:
                    content_type = (headers.get("Content-Type", "") if headers else "").lower()
                    if "text/html" in content_type or "text/plain" in content_type:
                        raw_bytes = _read_bounded_bytes(response, max_bytes)
                        return raw_bytes.decode("utf-8", errors="ignore"), canonical_base_url
                    return None, canonical_base_url
        except urllib.error.HTTPError as err:
            code = err.code
            location = err.headers.get("Location", "") if err.headers else ""
            err.close()
            if code in REDIRECT_STATUS_CODES:
                redirect_location = location
            else:
                return None, canonical_base_url
        except Exception:
            return None, canonical_base_url

        if redirect_location is not None:
            if hop >= hop_limit or not redirect_location.strip():
                return None, canonical_base_url
            next_candidate = urllib.parse.urljoin(current_url, redirect_location.strip())
            parsed_next = _parse_same_site_http_url(next_candidate, expected_apex_domain)
            if parsed_next is None:
                return None, canonical_base_url
            current_url, canonical_base_url, current_host = parsed_next
            continue

    return None, canonical_base_url


def _is_valid_mx_record_data(data: str) -> bool:
    """Returns True for non-null MX record data like '10 mail.example.com.'."""
    parts = str(data).strip().split()
    if len(parts) < 2:
        return False
    exchange = parts[1].strip()
    return bool(exchange and exchange != ".")


def _query_doh_mx(domain: str, timeout: int = 5) -> bool | None:
    """Queries Google DNS-over-HTTPS for MX records.

    Returns True if at least one valid MX (type 15) record exists, False on NXDOMAIN
    or empty MX answers, and None on network/HTTP/JSON/SERVFAIL lookup errors.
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
        return None

    if not isinstance(payload, dict):
        return None

    status = payload.get("Status")
    if status == 3:  # NXDOMAIN
        return False
    if status != 0:  # SERVFAIL or unexpected RCODE -> transient error
        return None

    answers = payload.get("Answer") or []
    if not isinstance(answers, list):
        return False

    for ans in answers:
        if (
            isinstance(ans, dict)
            and ans.get("type") == 15
            and _is_valid_mx_record_data(ans.get("data", ""))
        ):
            return True
    return False


def _query_dig_mx(domain: str, timeout: int = 5) -> bool | None:
    """Fallback MX lookup using `dig +short MX <domain>`.

    Returns True if at least one valid MX record is returned, False if dig succeeds
    with no MX answers, and None if dig is missing, times out, or errors.
    """
    try:
        proc = subprocess.run(
            ["dig", "+short", "MX", domain],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except Exception:
        return None

    if proc.returncode != 0:
        return None

    lines = [line.strip() for line in (proc.stdout or "").splitlines() if line.strip()]
    if any(line.startswith(";;") for line in lines):
        return None

    return any(_is_valid_mx_record_data(line) for line in lines)


def _check_email_domain_mx(email: str) -> bool | None:
    """Checks MX records for an email's domain.

    Returns True if MX is confirmed, False if domain is invalid / NXDOMAIN / has no MX,
    and None if all DNS lookup methods failed due to transient errors.
    """
    if not isinstance(email, str) or "@" not in email:
        return False

    domain = email.rsplit("@", 1)[1].strip().lower().rstrip(".")
    if not domain or len(domain) > 253 or not PUBLIC_FQDN_REGEX.match(domain):
        return False

    if DNS_AVAILABLE:
        try:
            records = dns.resolver.resolve(domain, "MX")
            return any(str(getattr(r, "exchange", r)).strip() not in ("", ".") for r in records)
        except Exception as exc:
            if type(exc).__name__ in ("NXDOMAIN", "NoAnswer", "YXDOMAIN"):
                return False
            return None

    doh_result = _query_doh_mx(domain)
    if doh_result is not None:
        return doh_result

    return _query_dig_mx(domain)


def verify_email_domain(email: str) -> bool:
    """Checks if the email domain has active DNS MX records (fails closed)."""
    return _check_email_domain_mx(email) is True


def _is_blocked_email_domain(domain: str) -> bool:
    normalized = domain.strip().lower().rstrip(".")
    return any(
        normalized == suffix or normalized.endswith(f".{suffix}")
        for suffix in BLOCKED_EMAIL_DOMAIN_SUFFIXES
    )


def _is_accepted_email(raw_email: str) -> str | None:
    clean = raw_email.strip().lower()
    if "@" not in clean:
        return None
    if clean.endswith(IGNORED_EMAIL_ASSET_EXTENSIONS):
        return None
    domain = clean.rsplit("@", 1)[1].strip()
    if _is_blocked_email_domain(domain):
        return None
    return clean


def extract_contacts_from_html(html: str, base_url: str) -> dict[str, any]:
    """Scrapes emails, contact forms, and social media handles from page HTML."""
    contacts = {"emails": set(), "contact_forms": set(), "socials": {}}

    # Strip <script> and <style> blocks and unescape HTML entities before scanning for emails
    visible_html = html_module.unescape(SCRIPT_STYLE_BLOCK_REGEX.sub(" ", html))

    # Extract emails from visible HTML
    for em in EMAIL_REGEX.findall(visible_html):
        accepted = _is_accepted_email(em)
        if accepted:
            contacts["emails"].add(accepted)

    # Extract links
    parser = LinkExtractor()
    try:
        parser.feed(html)
    except Exception:
        pass

    for link in parser.links:
        raw_link = link.strip()
        lower_raw = raw_link.lower()
        if (
            not raw_link
            or raw_link.startswith("#")
            or lower_raw.startswith(("javascript:", "tel:"))
        ):
            continue

        if lower_raw.startswith("mailto:"):
            raw_target = urllib.parse.unquote(raw_link[7:].split("?", 1)[0])
            for em in EMAIL_REGEX.findall(raw_target):
                accepted = _is_accepted_email(em)
                if accepted:
                    contacts["emails"].add(accepted)
            continue

        full_url = urllib.parse.urljoin(base_url, raw_link)
        parsed_link = urllib.parse.urlsplit(full_url)
        if parsed_link.scheme.lower() not in ("http", "https"):
            continue

        lower_link = full_url.lower()

        if any(
            kw in lower_link
            for kw in [
                "contact",
                "contacto",
                "support",
                "help",
                "soporte",
                "advertise",
                "publicidad",
            ]
        ):
            contacts["contact_forms"].add(full_url)

        for platform, pattern in SOCIAL_PATTERNS.items():
            if platform in contacts["socials"]:
                continue
            match = pattern.match(full_url)
            if not match:
                continue
            handle = match.group(1).strip("/").lower()
            if not handle or handle in EXCLUDED_SOCIAL_ROUTES:
                continue
            contacts["socials"][platform] = full_url

    contacts["emails"] = list(contacts["emails"])
    contacts["contact_forms"] = list(contacts["contact_forms"])[:3]
    return contacts


def scan_prospect_domain(domain: str) -> dict[str, any]:
    """Scrapes root and potential contact pages of a candidate domain."""
    clean_domain = validate_and_normalize_domain(domain)
    base_url = f"https://{clean_domain}"

    root_html, canonical_base_url = fetch_url(base_url)
    effective_base_url = canonical_base_url or base_url
    all_emails = set()
    all_forms = set()
    all_socials = {}
    title = clean_domain

    if root_html:
        title_match = re.search(r"<title[^>]*>([^<]+)</title>", root_html, re.I)
        if title_match:
            unescaped_title = html_module.unescape(title_match.group(1))
            title = re.split(r"[-–|:•]", unescaped_title)[0].strip()

        extracted = extract_contacts_from_html(root_html, effective_base_url)
        all_emails.update(extracted["emails"])
        all_forms.update(extracted["contact_forms"])
        all_socials.update(extracted["socials"])

    # Try discovered same-site form links first, then common contact subpaths if no emails found
    if not all_emails:
        candidate_urls: list[str] = []
        seen_urls: set[str] = set()

        def _add_candidate(candidate: str) -> None:
            parsed_cand = _parse_same_site_http_url(candidate, clean_domain)
            if parsed_cand is None:
                return
            norm_url = parsed_cand[0]
            path = urllib.parse.urlsplit(norm_url).path
            if path in ("", "/") and not urllib.parse.urlsplit(norm_url).query:
                return
            if norm_url not in seen_urls:
                seen_urls.add(norm_url)
                candidate_urls.append(norm_url)

        for form_url in sorted(all_forms):
            _add_candidate(form_url)

        for sub in [
            "contact",
            "contacto",
            "contact-us",
            "about",
            "acerca",
            "advertise",
            "publicidad",
        ]:
            _add_candidate(urllib.parse.urljoin(effective_base_url, f"/{sub}"))

        for sub_url in candidate_urls:
            sub_html, sub_base_url = fetch_url(sub_url)
            if sub_html:
                sub_extracted = extract_contacts_from_html(sub_html, sub_base_url or sub_url)
                all_emails.update(sub_extracted["emails"])
                all_forms.update(sub_extracted["contact_forms"])
                for k, v in sub_extracted["socials"].items():
                    if k not in all_socials:
                        all_socials[k] = v
                if all_emails:
                    break

    # Validate emails via DNS MX
    verified_emails = []
    unverified_emails = []
    for em in sorted(all_emails):
        mx_status = _check_email_domain_mx(em)
        if mx_status is True:
            verified_emails.append(em)
        elif mx_status is None:
            unverified_emails.append(em)

    return {
        "domain": clean_domain,
        "company": title or clean_domain,
        "verified_emails": verified_emails,
        "unverified_emails": unverified_emails,
        "contact_forms": list(all_forms),
        "socials": all_socials,
    }


def push_to_google_sheet(
    domain: str,
    is_spanish: bool = True,
    webapp_url: str | None = None,
    api_token: str | None = None,
) -> bool:
    """Sends a prospect domain directly into the bound Google Sheet via deployed Web App."""
    target_url = (
        webapp_url if webapp_url is not None else os.environ.get(WEBAPP_URL_ENV, "")
    ).strip()
    token = (api_token if api_token is not None else os.environ.get(API_TOKEN_ENV, "")).strip()

    if not target_url:
        print(f"Error pushing {domain}: {WEBAPP_URL_ENV} environment variable is not set.")
        return False
    if not token:
        print(f"Error pushing {domain}: {API_TOKEN_ENV} environment variable is not set.")
        return False

    payload = {
        "action": "prospect_domain",
        "domain": domain,
        "isSpanish": is_spanish,
        "token": token,
    }
    try:
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            target_url, data=data, headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            res_json = json.loads(resp.read().decode("utf-8"))
            return res_json.get("status") == "ok"
    except Exception as e:
        print(f"Error pushing {domain} to Google Sheet Web App: {e}")
        return False


def _load_domains_from_file(path: str) -> list[str]:
    """Loads candidate domains from a text file (one per line or comma/semicolon-separated)."""
    domains: list[str] = []
    with open(path, encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.split("#", 1)[0].strip()
            if not line:
                continue
            for token in re.split(r"[,;\s]+", line):
                token = token.strip()
                if token:
                    domains.append(token)
    return domains


def _extract_domains_from_text(text: str) -> set[str]:
    """Extracts normalized public domains from emails, URLs, or bare domain cells."""
    found: set[str] = set()
    if not text:
        return found

    stripped = text.strip()
    try:
        found.add(validate_and_normalize_domain(stripped))
    except ValueError:
        pass

    for em in EMAIL_REGEX.findall(text):
        email_domain = em.rsplit("@", 1)[1]
        try:
            found.add(validate_and_normalize_domain(email_domain))
        except ValueError:
            pass

    for url_match in re.findall(r"https?://([^\s/\"'<>?#]+)", text, re.IGNORECASE):
        try:
            found.add(validate_and_normalize_domain(url_match))
        except ValueError:
            pass

    return found


def _load_dedupe_domains_from_csv(paths: list[str]) -> set[str]:
    """Extracts normalized domains from one or more existing outreach CSV files."""
    existing: set[str] = set()
    for csv_path in paths:
        with open(csv_path, encoding="utf-8", newline="") as fh:
            reader = csv.reader(fh)
            for row_idx, row in enumerate(reader):
                if row_idx == 0:
                    continue
                for cell in row:
                    existing.update(_extract_domains_from_text(cell))
    return existing


def _write_results_csv(path: str, results: list[dict[str, any]]) -> None:
    """Writes scan results to a CSV file."""
    with open(path, "w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=CSV_FIELDNAMES)
        writer.writeheader()
        for res in results:
            socials = res.get("socials") or {}
            writer.writerow(
                {
                    "domain": res.get("domain", ""),
                    "company": res.get("company", ""),
                    "verified_emails": "; ".join(res.get("verified_emails") or []),
                    "unverified_emails": "; ".join(res.get("unverified_emails") or []),
                    "contact_forms": "; ".join(res.get("contact_forms") or []),
                    "twitter": socials.get("twitter", ""),
                    "linkedin": socials.get("linkedin", ""),
                    "instagram": socials.get("instagram", ""),
                    "youtube": socials.get("youtube", ""),
                }
            )


def build_arg_parser() -> argparse.ArgumentParser:
    """Builds the CLI argument parser for the outreach prospector."""
    parser = argparse.ArgumentParser(
        description="Playmaker Outreach Prospector & Verifier",
    )
    parser.add_argument(
        "domains",
        nargs="*",
        help="Candidate domains to scan (defaults to sample domains when neither domains nor --input-file is provided).",
    )
    parser.add_argument(
        "--en",
        action="store_false",
        dest="is_spanish",
        help="Use English outreach tab/language.",
    )
    parser.add_argument(
        "--es",
        action="store_true",
        dest="is_spanish",
        help="Use Spanish outreach tab/language (default).",
    )
    parser.set_defaults(is_spanish=True)
    parser.add_argument(
        "--push",
        action="store_true",
        help="Push scanned domains to the Google Sheet Web App.",
    )
    parser.add_argument(
        "--input-file",
        help="Path to a file containing candidate domains (newline, comma, or semicolon separated).",
    )
    parser.add_argument(
        "--csv-out",
        help="Path to write scan results as a CSV file.",
    )
    parser.add_argument(
        "--dedupe-csv",
        action="append",
        default=[],
        help="Existing outreach CSV file to deduplicate against (may be passed multiple times).",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=0.0,
        help="Delay in seconds between consecutive domain scans (default: 0).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for scanning prospect domains."""
    parser = build_arg_parser()
    parsed = parser.parse_args(argv)

    raw_domains: list[str] = list(parsed.domains)
    if parsed.input_file:
        raw_domains.extend(_load_domains_from_file(parsed.input_file))

    if not raw_domains and not parsed.input_file:
        raw_domains = ["fotmob.com", "biwenger.com", "whoareya.com"]

    dedupe_domains = (
        _load_dedupe_domains_from_csv(parsed.dedupe_csv) if parsed.dedupe_csv else set()
    )
    delay = max(0.0, float(parsed.delay))

    print(
        f"🚀 Scanning {len(raw_domains)} domains (Language: {'ES' if parsed.is_spanish else 'EN'})..."
    )
    results: list[dict[str, any]] = []
    seen_run_domains: set[str] = set()
    scanned_count = 0

    for d in raw_domains:
        try:
            normalized = validate_and_normalize_domain(d)
        except ValueError as exc:
            print("\n" + "=" * 50)
            print(f"Skipping invalid domain {d!r}: {exc}")
            continue

        if normalized in dedupe_domains or normalized in seen_run_domains:
            print("\n" + "=" * 50)
            print(f"Skipping duplicate domain: {normalized}")
            continue
        seen_run_domains.add(normalized)

        if delay > 0 and scanned_count > 0:
            time.sleep(delay)

        result = scan_prospect_domain(normalized)
        scanned_count += 1
        results.append(result)

        print("\n" + "=" * 50)
        print(f"Domain: {result['domain']} ({result['company']})")
        print(f"Emails: {result['verified_emails']}")
        if result["unverified_emails"]:
            print(f"Unverified Emails (DNS lookup error): {result['unverified_emails']}")
        print(f"Contact Forms: {result['contact_forms']}")
        print(f"Social Links: {result['socials']}")

        if parsed.push:
            print(f"Pushing {result['domain']} to Google Sheet...")
            ok = push_to_google_sheet(result["domain"], is_spanish=parsed.is_spanish)
            print(f"-> Result: {'SUCCESS' if ok else 'FAILED'}")

    if parsed.csv_out:
        _write_results_csv(parsed.csv_out, results)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

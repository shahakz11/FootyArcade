#!/usr/bin/env python3
"""
Playmaker Outreach Prospector & Verifier
----------------------------------------
Automates finding and evaluating football prospects (apps, blogs, fantasy, creators) in English and Spanish,
extracts contact channels (emails, contact forms, social media), and can push them directly
into the Google Sheet outreach tabs.
"""

import os
import sys
import re
import json
import subprocess
import urllib.request
import urllib.parse
from html.parser import HTMLParser
from typing import Optional

try:
    import dns.resolver

    DNS_AVAILABLE = True
except ImportError:
    DNS_AVAILABLE = False


USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
WEBAPP_URL_ENV = "OUTREACH_WEBAPP_URL"
API_TOKEN_ENV = "OUTREACH_API_TOKEN"
DOH_RESOLVE_URL = "https://dns.google/resolve"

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


def fetch_url(url: str, timeout: int = 8) -> Optional[str]:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as response:
            content_type = response.headers.get("Content-Type", "")
            if "text/html" in content_type or "text/plain" in content_type:
                return response.read().decode("utf-8", errors="ignore")
    except Exception:
        pass
    return None


def _is_valid_mx_record_data(data: str) -> bool:
    """Returns True for non-null MX record data like '10 mail.example.com.'."""
    parts = str(data).strip().split()
    if len(parts) < 2:
        return False
    exchange = parts[1].strip()
    return bool(exchange and exchange != ".")


def _query_doh_mx(domain: str, timeout: int = 5) -> Optional[bool]:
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


def _query_dig_mx(domain: str, timeout: int = 5) -> Optional[bool]:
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


def _check_email_domain_mx(email: str) -> Optional[bool]:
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


def _is_accepted_email(raw_email: str) -> Optional[str]:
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

    # Strip <script> and <style> blocks before scanning for emails
    visible_html = SCRIPT_STYLE_BLOCK_REGEX.sub(" ", html)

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
        if link.lower().startswith("mailto:"):
            raw_target = urllib.parse.unquote(link[7:].split("?", 1)[0])
            for em in EMAIL_REGEX.findall(raw_target):
                accepted = _is_accepted_email(em)
                if accepted:
                    contacts["emails"].add(accepted)
            continue

        full_url = urllib.parse.urljoin(base_url, link)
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
            if "mailto:" not in lower_link:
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

    root_html = fetch_url(base_url)
    all_emails = set()
    all_forms = set()
    all_socials = {}
    title = clean_domain

    if root_html:
        title_match = re.search(r"<title[^>]*>([^<]+)</title>", root_html, re.I)
        if title_match:
            title = re.split(r"[-–|:•]", title_match.group(1))[0].strip()

        extracted = extract_contacts_from_html(root_html, base_url)
        all_emails.update(extracted["emails"])
        all_forms.update(extracted["contact_forms"])
        all_socials.update(extracted["socials"])

    # Try common contact subpaths if no emails found
    if not all_emails:
        for sub in [
            "contact",
            "contacto",
            "contact-us",
            "about",
            "acerca",
            "advertise",
            "publicidad",
        ]:
            sub_url = urllib.parse.urljoin(base_url, f"/{sub}")
            sub_html = fetch_url(sub_url)
            if sub_html:
                sub_extracted = extract_contacts_from_html(sub_html, sub_url)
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
    webapp_url: Optional[str] = None,
    api_token: Optional[str] = None,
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


if __name__ == "__main__":
    args = sys.argv[1:]
    is_spanish = True
    push = False

    if "--en" in args:
        is_spanish = False
        args.remove("--en")
    if "--es" in args:
        is_spanish = True
        args.remove("--es")
    if "--push" in args:
        push = True
        args.remove("--push")

    test_domains = args if args else ["fotmob.com", "biwenger.com", "whoareya.com"]

    print(f"🚀 Scanning {len(test_domains)} domains (Language: {'ES' if is_spanish else 'EN'})...")
    for d in test_domains:
        try:
            result = scan_prospect_domain(d)
        except ValueError as exc:
            print("\n" + "=" * 50)
            print(f"Skipping invalid domain {d!r}: {exc}")
            continue
        print("\n" + "=" * 50)
        print(f"Domain: {result['domain']} ({result['company']})")
        print(f"Emails: {result['verified_emails']}")
        if result["unverified_emails"]:
            print(f"Unverified Emails (DNS lookup error): {result['unverified_emails']}")
        print(f"Contact Forms: {result['contact_forms']}")
        print(f"Social Links: {result['socials']}")

        if push:
            print(f"Pushing {result['domain']} to Google Sheet...")
            ok = push_to_google_sheet(result["domain"], is_spanish=is_spanish)
            print(f"-> Result: {'SUCCESS' if ok else 'FAILED'}")

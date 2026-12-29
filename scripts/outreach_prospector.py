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
import json
import os
import pathlib
import re
import signal
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

_SCRIPTS_DIR = str(pathlib.Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from gas_http_client import (  # noqa: E402
    GasHttpError,
    is_retryable_gas_payload,
    post_gas_json,
)
from outreach_discovery import (  # noqa: E402
    _normalize_discovery_language,
    discover_candidate_domains,
    is_blocked_email_prefix,
    is_excluded_discovery_domain,
    is_parked_html,
    score_football_relevance,
    select_primary_email,
)
from outreach_domain_checks import (  # noqa: E402
    BLOCKED_DOMAIN_SUFFIXES as BLOCKED_DOMAIN_SUFFIXES,
    BLOCKED_EMAIL_DOMAIN_SUFFIXES as BLOCKED_EMAIL_DOMAIN_SUFFIXES,
    INVALID_DOMAIN_CHARS_REGEX as INVALID_DOMAIN_CHARS_REGEX,
    IPV4_LITERAL_REGEX as IPV4_LITERAL_REGEX,
    NON_EMAIL_ASSET_EXTENSIONS as NON_EMAIL_ASSET_EXTENSIONS,
    PUBLIC_FQDN_REGEX as PUBLIC_FQDN_REGEX,
    REDIRECT_STATUS_CODES as REDIRECT_STATUS_CODES,
    SCRIPT_STYLE_BLOCK_REGEX as SCRIPT_STYLE_BLOCK_REGEX,
    USER_AGENT,
    _is_public_ip as _is_public_ip,
    _NoRedirectHandler as _NoRedirectHandler,
    _resolves_to_public_ips as _resolves_to_public_ips,
    extract_emails_from_html,
    is_blocked_email_domain,
    is_suspect_mx_host,
    parse_public_http_url as _parse_same_site_http_url,
    resolve_mx_records,
    validate_and_normalize_domain as validate_and_normalize_domain,
)
from verify_outreach_leads import (  # noqa: E402
    DEFAULT_EN_CSV,
    DEFAULT_ES_CSV,
    DEFAULT_PT_CSV,
    KNOWN_HARD_BOUNCED_EMAILS,
    KNOWN_PARKED_OR_MISMATCHED_DOMAINS,
)

try:
    import dns.resolver

    DNS_AVAILABLE = True
except ImportError:
    DNS_AVAILABLE = False


WEBAPP_URL_ENV = "OUTREACH_WEBAPP_URL"
API_TOKEN_ENV = "OUTREACH_API_TOKEN"
INGEST_BATCH_CHUNK_SIZE = 50
INGEST_BATCH_TIMEOUT_SECONDS = 60
INGEST_LOCK_MAX_RETRIES = 4
INGEST_LOCK_INITIAL_BACKOFF_SECONDS = 2.0
INGEST_LOCK_MAX_BACKOFF_SECONDS = 30.0
INGEST_LOCK_MAX_TOTAL_BACKOFF_SECONDS = 60.0
LOCK_CONTENTION_MESSAGE_REGEX = re.compile(
    r"\b(?:script\s+lock|lock\s+(?:contention|timeout|unavailable|busy)|lock(?:ed)?)\b",
    re.IGNORECASE,
)
MAX_REDIRECT_HOPS = 3
MAX_RESPONSE_BYTES = 2 * 1024 * 1024  # 2 MiB
DEFAULT_FETCH_TIMEOUT_SECONDS = 8
DISCOVERY_PHASE_BUDGET_SHARE = 0.4
MAX_COMPANY_NAME_LENGTH = 40
DEFAULT_MAX_NO_EMAIL_PROSPECTS_PER_RUN = 3
DEFAULT_ALLOWED_CONTENT_TYPES = ("text/html", "text/plain")

OG_SITE_NAME_RE = re.compile(
    r"""<meta\b[^>]*?(?:property|name)\s*=\s*["']og:site_name["'][^>]*?content\s*=\s*(?:"([^"]*)"|'([^']*)')""",
    re.IGNORECASE,
)
OG_SITE_NAME_RE_REV = re.compile(
    r"""<meta\b[^>]*?content\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*?(?:property|name)\s*=\s*["']og:site_name["']""",
    re.IGNORECASE,
)
TITLE_TAG_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_COMPANY_PRIMARY_SEP_RE = re.compile(r"\s*(?:[—–|•:]|\s+-\s+|\s+-\s*$)")
_COMPANY_TAGLINE_COMMA_RE = re.compile(
    r",\s+(?:the|a|an|your|home\s+of|official|breaking|latest|live|daily|football|soccer|sports|"
    r"news|podcast|podcasts|fantasy|scores|results|fixtures|transfers|opinion|fútbol|futbol|"
    r"noticias|el|la|los|las|tu|su|en\s+vivo|resultados)\b",
    re.IGNORECASE,
)
_GENERIC_OR_TAGLINE_PREFIX_RE = re.compile(
    r"^(?:home\s+of|the\s+home\s+of|welcome\s+to|official\s+(?:site|website|home|page|fantasy)|"
    r"the\s+official|latest\s+(?:football|soccer|sports|news)|breaking\s+(?:football|soccer|sports|news)|"
    r"watch\s+live\s+|listen\s+to\s+|play\s+(?:free|daily|online)\s+|free\s+(?:daily|online)\s+|"
    r"(?:the\s+)?#1\s+|all\s+the\s+latest|noticias\s+de|bienvenidos\s+a|"
    r"el\s+sitio\s+oficial|la\s+casa\s+de)\b",
    re.IGNORECASE,
)
_GENERIC_EXACT_TITLES = frozenset(
    {
        "home",
        "homepage",
        "inicio",
        "index",
        "welcome",
        "untitled",
        "404",
        "error",
        "page not found",
        "not found",
        "access denied",
        "just a moment",
    }
)
_TAGLINE_BUZZWORD_RE = re.compile(
    r"\b(?:news|scores|results|fixtures|transfers|live|breaking|official|opinion|betting|odds|"
    r"watch|stream|streaming|noticias|resultados|directo|fichajes|en\s+vivo|apuestas)\b",
    re.IGNORECASE,
)
_MULTI_PART_TLDS = (
    ".co.uk",
    ".org.uk",
    ".com.ar",
    ".com.mx",
    ".com.co",
    ".com.pe",
    ".com.br",
    ".com.au",
    ".com.es",
    ".net.au",
)


def format_domain_as_company_name(domain: str, *, max_length: int = MAX_COMPANY_NAME_LENGTH) -> str:
    """Formats a domain name into a clean, human-readable brand label <= max_length."""
    clean = str(domain or "").strip().lower().rstrip(".")
    if clean.startswith("www."):
        clean = clean[4:]
    base = clean
    for suffix in _MULTI_PART_TLDS:
        if base.endswith(suffix) and len(base) > len(suffix):
            base = base[: -len(suffix)]
            break
    else:
        if "." in base:
            base = base.rsplit(".", 1)[0]
    parts = [p for p in re.split(r"[._-]+", base) if p]
    if not parts:
        label = clean or "Partner"
    else:
        label = " ".join(
            p.upper() if len(p) <= 2 and p.isalpha() else p.capitalize() for p in parts
        )
    label = re.sub(r"\s+", " ", label).strip()
    if len(label) > max_length:
        label = label[:max_length].rstrip(" -_.")
    return label or "Partner"


def _looks_like_marketing_tagline(text: str) -> bool:
    """Returns True if a candidate company name reads like a generic page title or SEO tagline."""
    cleaned = re.sub(r"\s+", " ", str(text or "")).strip()
    if not cleaned:
        return True
    lowered = cleaned.lower()
    if lowered in _GENERIC_EXACT_TITLES:
        return True
    if _GENERIC_OR_TAGLINE_PREFIX_RE.search(cleaned):
        return True
    words = cleaned.split()
    if len(words) >= 5 and len(_TAGLINE_BUZZWORD_RE.findall(cleaned)) >= 2:
        return True
    return False


def _clean_brand_candidate(raw_name: str, *, max_length: int = MAX_COMPANY_NAME_LENGTH) -> str:
    """Normalizes whitespace, strips tagline separators, and returns empty string if unusable."""
    if not raw_name:
        return ""
    text = html_module.unescape(str(raw_name))
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""

    # Split on em-dashes, en-dashes, pipes, bullets, colons, and spaced hyphens
    candidate = _COMPANY_PRIMARY_SEP_RE.split(text, maxsplit=1)[0].strip()

    # Split on tagline commas (e.g. "Fantasy Premier League, Official Fantasy Football Game...")
    comma_parts = _COMPANY_TAGLINE_COMMA_RE.split(candidate, maxsplit=1)
    if len(comma_parts) > 1 and comma_parts[0].strip():
        candidate = comma_parts[0].strip()
    elif len(candidate) > max_length and ", " in candidate:
        left_comma = candidate.split(", ", 1)[0].strip()
        if left_comma:
            candidate = left_comma

    # Fallback split on unspaced hyphen only if still over length or looks like a tagline
    if (
        len(candidate) > max_length or _looks_like_marketing_tagline(candidate)
    ) and "-" in candidate:
        left_hyphen = candidate.split("-", 1)[0].strip()
        if left_hyphen:
            candidate = left_hyphen

    candidate = candidate.strip(" -–—|:•,")
    candidate = re.sub(r"\s+", " ", candidate).strip()
    if not candidate or len(candidate) > max_length or _looks_like_marketing_tagline(candidate):
        return ""
    return candidate


def sanitize_company_name(
    raw_name: str,
    domain: str,
    *,
    max_length: int = MAX_COMPANY_NAME_LENGTH,
) -> str:
    """Sanitizes a company/brand name to a clean single-line label <= max_length chars."""
    cleaned = _clean_brand_candidate(raw_name, max_length=max_length)
    if cleaned:
        return cleaned
    return format_domain_as_company_name(domain, max_length=max_length)


def extract_brand_name_from_html(
    root_html: str,
    domain: str,
    *,
    max_length: int = MAX_COMPANY_NAME_LENGTH,
) -> str:
    """Extracts a clean brand name preferring og:site_name over <title>, falling back to domain."""
    html_str = str(root_html or "")
    for meta_re in (OG_SITE_NAME_RE, OG_SITE_NAME_RE_REV):
        og_match = meta_re.search(html_str)
        if og_match:
            raw_og = og_match.group(1) or og_match.group(2) or ""
            cleaned_og = _clean_brand_candidate(raw_og, max_length=max_length)
            if cleaned_og:
                return cleaned_og

    title_match = TITLE_TAG_RE.search(html_str)
    if title_match:
        cleaned_title = _clean_brand_candidate(title_match.group(1), max_length=max_length)
        if cleaned_title:
            return cleaned_title

    return format_domain_as_company_name(domain, max_length=max_length)


def _is_dedicated_contact_form_url(url: str) -> bool:
    """Returns True iff url is an http(s) URL with a non-root path or query string."""
    raw = str(url or "").strip()
    if not raw:
        return False
    parsed = urllib.parse.urlsplit(raw)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return False
    return bool((parsed.path and parsed.path not in ("", "/")) or parsed.query)


def _has_actionable_social_handle(socials: dict[str, any] | None) -> bool:
    """Returns True iff socials contains at least one non-empty handle or profile URL."""
    if not isinstance(socials, dict):
        return False
    return any(bool(str(v or "").strip()) for v in socials.values())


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

# Common email extraction regex (requires alphabetic TLD of 2-63 letters)
EMAIL_REGEX = re.compile(
    r"(?<![a-zA-Z0-9_.+-])[a-zA-Z0-9_.+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}(?![a-zA-Z0-9-])"
)
IGNORED_EMAIL_ASSET_EXTENSIONS = tuple(sorted(NON_EMAIL_ASSET_EXTENSIONS))

# Social media pattern matchers and non-profile route exclusions
EXCLUDED_SOCIAL_ROUTES = frozenset(
    {
        "share",
        "sharer",
        "intent",
        "home",
        "search",
        "watch",
        "shorts",
        "embed",
        "playlist",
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
        r"^https?://(?:www\.|m\.)?youtube\.com/(?:@|channel/|c/|user/)([a-zA-Z0-9_.-]+)(?:[/?#]|$)",
        re.IGNORECASE,
    ),
}

_RUN_MX_CACHE: dict[str, bool | None] | None = None


class LinkExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links: set[str] = set()

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            for name, val in attrs:
                if name == "href" and val:
                    self.links.add(val.strip())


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
    timeout: float = DEFAULT_FETCH_TIMEOUT_SECONDS,
    max_hops: int = MAX_REDIRECT_HOPS,
    max_bytes: int = MAX_RESPONSE_BYTES,
    allowed_content_types: tuple[str, ...] | list[str] | set[str] | frozenset[str] | None = (
        DEFAULT_ALLOWED_CONTENT_TYPES
    ),
    allow_cross_host_redirects: bool = False,
) -> tuple[str | None, str]:
    """Fetches an http(s) URL with bounded redirects, public IP checks, and a size cap.

    By default (`allow_cross_host_redirects=False`), redirects are strictly restricted to
    the initial apex domain (and its `www.` host). Callers that need to follow cross-host
    redirects (such as podcast RSS feeds) may opt in with `allow_cross_host_redirects=True`,
    which still validates every hop's scheme, public FQDN, credentials/port absence, and
    public IP resolution before opening a connection.

    Returns (decoded_body_or_none, canonical_base_url).
    """
    initial = _parse_same_site_http_url(url)
    if initial is None:
        return None, ""

    current_url, canonical_base_url, current_host = initial
    expected_apex_domain = validate_and_normalize_domain(current_host)
    opener = urllib.request.build_opener(_NoRedirectHandler())
    hop_limit = max(0, int(max_hops))
    effective_allowed_types = (
        DEFAULT_ALLOWED_CONTENT_TYPES if allowed_content_types is None else allowed_content_types
    )
    normalized_allowed_types = tuple(
        str(ct).strip().lower() for ct in effective_allowed_types if str(ct).strip()
    )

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
                    if any(allowed in content_type for allowed in normalized_allowed_types):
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
            next_expected_apex = None if allow_cross_host_redirects else expected_apex_domain
            parsed_next = _parse_same_site_http_url(next_candidate, next_expected_apex)
            if parsed_next is None:
                return None, canonical_base_url
            current_url, canonical_base_url, current_host = parsed_next
            continue

    return None, canonical_base_url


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
            return any(
                (ex := str(getattr(r, "exchange", r)).strip())
                and ex != "."
                and not is_suspect_mx_host(ex)
                for r in records
            )
        except Exception as exc:
            if type(exc).__name__ in ("NXDOMAIN", "NoAnswer", "YXDOMAIN"):
                return False
            return None

    status, exchanges = resolve_mx_records(domain, timeout=5)
    if status == "error":
        return None
    if status in ("nxdomain", "null_mx", "no_mx"):
        return False
    return any(not is_suspect_mx_host(ex) for ex in exchanges)


def verify_email_domain(email: str) -> bool:
    """Checks if the email domain has active DNS MX records (fails closed)."""
    return _check_email_domain_mx(email) is True


_is_blocked_email_domain = is_blocked_email_domain


PRIMARY_CONTACT_PATH_TOKENS = frozenset(
    {"contact", "contacto", "contato", "advertise", "publicidad", "anuncie"}
)
SUPPORT_CONTACT_PATH_TOKENS = frozenset({"support", "help", "soporte", "ajuda"})
ALL_CONTACT_PATH_TOKENS = PRIMARY_CONTACT_PATH_TOKENS | SUPPORT_CONTACT_PATH_TOKENS
_DATED_PATH_SEGMENT_RE = re.compile(r"^(?:19|20)\d{2}(?:[-_](?:0[1-9]|1[0-2])(?:[-_]\d{2})?)?$")
_PATH_TOKEN_RE = re.compile(r"[a-z0-9]+")


def _is_viable_email_candidate(email: str) -> bool:
    """Returns True if email is not blocked by prefix, parked domain, or hard-bounce suppression."""
    clean = str(email or "").strip().lower()
    if "@" not in clean or is_blocked_email_prefix(clean) or clean in KNOWN_HARD_BOUNCED_EMAILS:
        return False
    em_domain = clean.rsplit("@", 1)[1].strip().lower()
    return em_domain not in KNOWN_PARKED_OR_MISMATCHED_DOMAINS


def _contact_form_rank_key(url: str) -> tuple[int, int, int, str] | None:
    """Scores a contact/advertise/support URL by path segments; returns None if not a contact path."""
    path = urllib.parse.urlsplit(url).path.lower()
    segments = [seg for seg in path.split("/") if seg]
    if not segments:
        return None

    is_dated = any(_DATED_PATH_SEGMENT_RE.match(seg) for seg in segments)
    best_match: tuple[int, int] | None = None  # (is_support_only, extra_tokens)

    for seg in segments:
        tokens = _PATH_TOKEN_RE.findall(seg)
        if not tokens:
            continue
        token_set = set(tokens)
        if not (token_set & ALL_CONTACT_PATH_TOKENS):
            continue
        is_support_only = 0 if (token_set & PRIMARY_CONTACT_PATH_TOKENS) else 1
        extra_tokens = max(0, len(tokens) - 2)
        candidate = (is_support_only, extra_tokens)
        if best_match is None or candidate < best_match:
            best_match = candidate

    if best_match is None:
        return None

    is_support_only, extra_tokens = best_match
    depth = len(segments)
    if is_dated:
        tier = 5 if is_support_only == 0 else 6
    elif is_support_only == 0:
        if depth == 1 and extra_tokens == 0:
            tier = 0
        elif depth <= 2 and extra_tokens <= 1:
            tier = 1
        else:
            tier = 3
    else:
        if depth <= 2 and extra_tokens <= 1:
            tier = 2
        else:
            tier = 4

    return (tier, depth, extra_tokens, url)


def _rank_contact_form_urls(urls: set[str] | list[str]) -> list[str]:
    """Ranks same-site contact URLs so direct contact/advertise pages outrank support and blog slugs."""
    scored: list[tuple[tuple[int, int, int, str], str]] = []
    for url in set(urls):
        key = _contact_form_rank_key(url)
        if key is not None:
            scored.append((key, url))
        else:
            scored.append(((7, 99, 99, url), url))
    scored.sort(key=lambda item: item[0])
    ranked: list[str] = []
    seen_paths: set[tuple[str, str]] = set()
    for _, url in scored:
        parsed = urllib.parse.urlsplit(url)
        dedupe_key = (parsed.path.rstrip("/").lower() or "/", parsed.query)
        if dedupe_key in seen_paths:
            continue
        seen_paths.add(dedupe_key)
        ranked.append(url)
    return ranked


def _is_accepted_email(raw_email: str) -> str | None:
    clean = raw_email.strip().lower()
    if "@" not in clean or len(clean) > 254:
        return None
    if any(clean.endswith(ext) for ext in NON_EMAIL_ASSET_EXTENSIONS):
        return None
    domain = clean.rsplit("@", 1)[1].strip()
    if is_blocked_email_domain(domain):
        return None
    return clean


def extract_contacts_from_html(html: str, base_url: str) -> dict[str, any]:
    """Scrapes emails, contact forms, and social media handles from page HTML."""
    contacts = {"emails": set(), "contact_forms": set(), "socials": {}}
    parsed_base = _parse_same_site_http_url(base_url)
    expected_apex_domain = (
        validate_and_normalize_domain(parsed_base[2]) if parsed_base is not None else None
    )

    # Extract mailto:, Cloudflare data-cfemail, JSON-LD, __NEXT_DATA__, unicode-escaped,
    # and visible emails using the shared extractor.
    contacts["emails"].update(extract_emails_from_html(html))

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

        if expected_apex_domain is not None:
            parsed_form = _parse_same_site_http_url(full_url, expected_apex_domain)
            if parsed_form is not None and _contact_form_rank_key(parsed_form[0]) is not None:
                contacts["contact_forms"].add(parsed_form[0])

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

    contacts["emails"] = sorted(contacts["emails"])
    contacts["contact_forms"] = _rank_contact_form_urls(contacts["contact_forms"])[:3]
    return contacts


_HTML_OPEN_TAG_RE = re.compile(r"<html\b([^>]*)>", re.IGNORECASE | re.DOTALL)
_META_TAG_RE = re.compile(r"<meta\b([^>]*)>", re.IGNORECASE | re.DOTALL)
_HTML_ATTR_RE = re.compile(
    r"""(?<![a-zA-Z0-9_-])([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))"""
)
_LANG_PRIMARY_RE = re.compile(r"^[a-z]{2,3}$")
_HTML_TAG_STRIP_RE = re.compile(r"<[^>]+>")

VALID_PROSPECT_CATEGORY_KEYS = frozenset({"creator", "fantasy", "enterprise_scores", "editorial"})
CLASSIFICATION_BODY_MAX_CHARS = 6000
_TITLE_BLOCK_RE = re.compile(r"<title\b[^>]*>([\s\S]*?)</title\s*>", re.IGNORECASE)
_H1_BLOCK_RE = re.compile(r"<h1\b[^>]*>([\s\S]*?)</h1\s*>", re.IGNORECASE)
_CLASSIFICATION_CHROME_BLOCK_RES = (
    re.compile(r"<head\b[^>]*>[\s\S]*?</head\s*>", re.IGNORECASE),
    re.compile(r"<script\b[^>]*>[\s\S]*?</script\s*>", re.IGNORECASE),
    re.compile(r"<style\b[^>]*>[\s\S]*?</style\s*>", re.IGNORECASE),
    re.compile(r"<header\b[^>]*>[\s\S]*?</header\s*>", re.IGNORECASE),
    re.compile(r"<nav\b[^>]*>[\s\S]*?</nav\s*>", re.IGNORECASE),
    re.compile(r"<footer\b[^>]*>[\s\S]*?</footer\s*>", re.IGNORECASE),
    re.compile(r"<aside\b[^>]*>[\s\S]*?</aside\s*>", re.IGNORECASE),
)
_META_DESCRIPTION_NAMES = frozenset({"description", "og:description", "twitter:description"})
_CREATOR_HOST_DOMAIN_RE = re.compile(
    r"(?:^|\.)(?:substack\.com|patreon\.com|youtube\.com|beehiiv\.com|linktr\.ee)$",
    re.IGNORECASE,
)
_CREATOR_TIER1_CATEGORY_RE = re.compile(
    r"\b(youtube|podcast|newsletter|substack|patreon|twitch|tiktok|creator|creador|criador)\b",
    re.IGNORECASE,
)
_CREATOR_TIER2_CATEGORY_RE = re.compile(
    r"\b(podcast|substack|patreon|creator|creador|criador)\b",
    re.IGNORECASE,
)
_FANTASY_CATEGORY_RE = re.compile(
    r"\b(fantasy|fpl|biwenger|comunio|alineaciones|draft|mister|cartola)\b",
    re.IGNORECASE,
)
_SCORES_CATEGORY_RE = re.compile(
    r"\b(livescore|scores|resultados|standings|tablas|fixtures|marcadores|ratings|estad[ií]sticas|estat[ií]sticas|stats|placar|classifica[cç][aã]o)\b",
    re.IGNORECASE,
)


def _normalize_primary_lang_code(raw: str) -> str:
    """Extracts a normalized primary ISO language code (e.g. 'en-GB' -> 'en') or ''."""
    first = str(raw or "").split(",", 1)[0].strip().lower()
    if not first:
        return ""
    primary = re.split(r"[-_]", first, maxsplit=1)[0].strip()
    return primary if _LANG_PRIMARY_RE.match(primary) else ""


def _parse_tag_attrs(attr_text: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for match in _HTML_ATTR_RE.finditer(attr_text or ""):
        key = match.group(1).strip().lower()
        val = (
            match.group(2)
            if match.group(2) is not None
            else (match.group(3) if match.group(3) is not None else (match.group(4) or ""))
        )
        if key not in attrs:
            attrs[key] = html_module.unescape(val).strip()
    return attrs


def extract_html_language(html: str) -> str:
    """Parses primary language code from <html lang>, og:locale, or Content-Language meta tags."""
    if not html:
        return ""
    head_slice = str(html)[:32768]

    html_match = _HTML_OPEN_TAG_RE.search(head_slice)
    if html_match:
        attrs = _parse_tag_attrs(html_match.group(1))
        for key in ("lang", "xml:lang"):
            code = _normalize_primary_lang_code(attrs.get(key, ""))
            if code:
                return code

    og_locale = ""
    content_language = ""
    for meta_match in _META_TAG_RE.finditer(head_slice):
        attrs = _parse_tag_attrs(meta_match.group(1))
        content = attrs.get("content", "")
        if not content:
            continue
        prop_or_name = (attrs.get("property") or attrs.get("name") or "").strip().lower()
        if prop_or_name == "og:locale" and not og_locale:
            og_locale = _normalize_primary_lang_code(content)
        http_equiv = attrs.get("http-equiv", "").strip().lower()
        if http_equiv == "content-language" and not content_language:
            content_language = _normalize_primary_lang_code(content)

    return og_locale or content_language


def is_html_language_compatible(detected_language: str, target_language: str) -> bool:
    """Returns True when declared page language is missing (neutral) or matches target_language."""
    detected = _normalize_primary_lang_code(detected_language)
    target = _normalize_primary_lang_code(target_language)
    if not detected or not target:
        return True
    return detected == target


def _is_dedicated_creator_host(domain: str) -> bool:
    """Returns True when domain is a dedicated creator hosting platform (exact or subdomain)."""
    host = str(domain or "").strip().lower()
    if not host:
        return False
    host = re.sub(r"^https?://", "", host)
    host = re.split(r"[/?#]", host, maxsplit=1)[0]
    host = host.split(":", 1)[0].rstrip(".")
    return bool(host and _CREATOR_HOST_DOMAIN_RE.search(host))


def _clean_html_fragment_text(fragment: str) -> str:
    """Strips HTML tags, unescapes entities, and normalizes whitespace."""
    if not fragment:
        return ""
    return " ".join(html_module.unescape(_HTML_TAG_STRIP_RE.sub(" ", str(fragment))).split())


def extract_classification_tiers(html: str) -> tuple[str, str]:
    """Splits HTML into Tier 1 identity metadata (<title>, meta descriptions, <h1>) and
    Tier 2 main body text with <head>, <script>, <style>, <header>, <nav>, <footer>,
    and <aside> blocks stripped.
    """
    raw = str(html or "")
    if not raw:
        return "", ""

    title_match = _TITLE_BLOCK_RE.search(raw)
    title_text = _clean_html_fragment_text(title_match.group(1)) if title_match else ""

    meta_descriptions: list[str] = []
    for meta_match in _META_TAG_RE.finditer(raw):
        attrs = _parse_tag_attrs(meta_match.group(1))
        prop_or_name = (attrs.get("property") or attrs.get("name") or "").strip().lower()
        if prop_or_name in _META_DESCRIPTION_NAMES:
            content = attrs.get("content", "")
            if content:
                meta_descriptions.append(" ".join(content.split()))

    no_script_style = SCRIPT_STYLE_BLOCK_REGEX.sub(" ", raw)
    h1_texts = [
        cleaned
        for match in _H1_BLOCK_RE.finditer(no_script_style)
        if (cleaned := _clean_html_fragment_text(match.group(1)))
    ]

    tier1_parts = [
        part for part in (title_text, " ".join(meta_descriptions), " ".join(h1_texts)) if part
    ]
    identity_text = " ".join(" ".join(tier1_parts).split())

    stripped_body = raw
    for block_re in _CLASSIFICATION_CHROME_BLOCK_RES:
        stripped_body = block_re.sub(" ", stripped_body)
    body_text = _clean_html_fragment_text(stripped_body)[:CLASSIFICATION_BODY_MAX_CHARS]

    return identity_text, body_text


def derive_prospect_category_key(
    *,
    source: str = "",
    category_bucket: str = "",
    domain: str = "",
    company: str = "",
    html: str = "",
) -> str:
    """Derives canonical Apps Script categoryKey using tiered metadata-first classification."""
    source_lower = str(source or "").strip().lower()
    bucket_lower = str(category_bucket or "").strip().lower()
    if "itunes_podcasts" in source_lower or "podcast" in source_lower or "podcast" in bucket_lower:
        return "creator"

    if _is_dedicated_creator_host(domain):
        return "creator"

    identity_text, body_text = extract_classification_tiers(html)

    tier1_haystack = f"{domain or ''} {company or ''} {identity_text}"
    if _FANTASY_CATEGORY_RE.search(tier1_haystack):
        return "fantasy"
    if _SCORES_CATEGORY_RE.search(tier1_haystack):
        return "enterprise_scores"
    if _CREATOR_TIER1_CATEGORY_RE.search(tier1_haystack):
        return "creator"

    if _FANTASY_CATEGORY_RE.search(body_text):
        return "fantasy"
    if _SCORES_CATEGORY_RE.search(body_text):
        return "enterprise_scores"
    if _CREATOR_TIER2_CATEGORY_RE.search(body_text):
        return "creator"

    return "editorial"


def scan_prospect_domain(
    domain: str,
    *,
    language: str = "es",
    source: str = "manual",
    category_bucket: str = "",
    deadline: float | None = None,
) -> dict[str, any]:
    """Scrapes root and potential contact pages of a candidate domain and applies hygiene checks."""
    clean_domain = validate_and_normalize_domain(domain)
    base_url = f"https://{clean_domain}"

    def _fetch_within_deadline(target_url: str) -> tuple[str | None, str]:
        if deadline is None:
            return fetch_url(target_url)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return None, ""
        return fetch_url(
            target_url,
            timeout=min(float(DEFAULT_FETCH_TIMEOUT_SECONDS), remaining),
        )

    root_html, canonical_base_url = _fetch_within_deadline(base_url)
    reachable = bool(root_html and str(root_html).strip())
    effective_base_url = canonical_base_url or base_url
    all_emails = set()
    all_forms = set()
    all_socials = {}
    title = clean_domain
    parked = clean_domain in KNOWN_PARKED_OR_MISMATCHED_DOMAINS
    detected_language = ""
    language_mismatch = False

    if reachable:
        if is_parked_html(root_html):
            parked = True
        detected_language = extract_html_language(root_html)
        language_mismatch = not is_html_language_compatible(detected_language, language)
        title = extract_brand_name_from_html(root_html, clean_domain)

        extracted = extract_contacts_from_html(root_html, effective_base_url)
        all_emails.update(extracted["emails"])
        all_forms.update(extracted["contact_forms"])
        all_socials.update(extracted["socials"])

    mx_cache = _RUN_MX_CACHE if _RUN_MX_CACHE is not None else {}

    def _get_email_mx_status(em: str) -> bool | None:
        if "@" not in em:
            return False
        em_dom = em.rsplit("@", 1)[1].strip().lower().rstrip(".")
        if em_dom in mx_cache:
            return mx_cache[em_dom]
        status = _check_email_domain_mx(em)
        mx_cache[em_dom] = status
        return status

    def _is_same_domain_email(em: str) -> bool:
        if "@" not in em:
            return False
        em_dom = em.rsplit("@", 1)[1].strip().lower().rstrip(".")
        return em_dom == clean_domain or em_dom.endswith(f".{clean_domain}")

    def _has_verified_viable_email(emails: set[str]) -> bool:
        for em in sorted(emails):
            if (
                _is_viable_email_candidate(em)
                and _is_same_domain_email(em)
                and _get_email_mx_status(em) is True
            ):
                return True
        return False

    # Try discovered same-site form links first, then common contact subpaths if no MX-verified email found
    if (
        reachable
        and not _has_verified_viable_email(all_emails)
        and not parked
        and not language_mismatch
    ):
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

        for form_url in _rank_contact_form_urls(all_forms):
            _add_candidate(form_url)

        for sub in [
            "contact",
            "contacto",
            "contato",
            "contact-us",
            "about",
            "acerca",
            "sobre",
            "advertise",
            "publicidad",
            "anuncie",
        ]:
            _add_candidate(urllib.parse.urljoin(effective_base_url, f"/{sub}"))

        for sub_url in candidate_urls:
            if deadline is not None and time.monotonic() >= deadline:
                break
            sub_html, sub_base_url = _fetch_within_deadline(sub_url)
            if sub_html:
                if is_parked_html(sub_html):
                    parked = True
                    break
                sub_extracted = extract_contacts_from_html(sub_html, sub_base_url or sub_url)
                all_emails.update(sub_extracted["emails"])
                all_forms.update(sub_extracted["contact_forms"])
                for k, v in sub_extracted["socials"].items():
                    if k not in all_socials:
                        all_socials[k] = v
                if _has_verified_viable_email(all_emails):
                    break

    # Validate emails via DNS MX and apply hygiene rules (blocked prefixes, parked domains)
    verified_emails = []
    unverified_emails = []
    rejected_emails = []
    for em in sorted(all_emails):
        if parked or is_blocked_email_prefix(em) or em.strip().lower() in KNOWN_HARD_BOUNCED_EMAILS:
            rejected_emails.append(em)
            continue
        em_domain = em.rsplit("@", 1)[1].strip().lower()
        if em_domain in KNOWN_PARKED_OR_MISMATCHED_DOMAINS:
            rejected_emails.append(em)
            continue
        mx_status = _get_email_mx_status(em)
        if mx_status is True:
            verified_emails.append(em)
        elif mx_status is None:
            unverified_emails.append(em)
        else:
            rejected_emails.append(em)

    primary_email, extra_rejected = select_primary_email(
        verified_emails, prospect_domain=clean_domain
    )
    if extra_rejected:
        rejected_emails.extend(e for e in extra_rejected if e not in rejected_emails)

    relevance = score_football_relevance(
        clean_domain, title or clean_domain, root_html or "", language
    )
    category_key = derive_prospect_category_key(
        source=source,
        category_bucket=category_bucket,
        domain=clean_domain,
        company=title or clean_domain,
        html=root_html or "",
    )

    same_site_forms = _rank_contact_form_urls(
        {
            parsed_form[0]
            for form_url in all_forms
            if (parsed_form := _parse_same_site_http_url(form_url, clean_domain)) is not None
        }
    )

    return {
        "domain": clean_domain,
        "company": title or clean_domain,
        "verified_emails": verified_emails,
        "unverified_emails": unverified_emails,
        "rejected_emails": rejected_emails,
        "primary_email": primary_email,
        "mx_verified": bool(reachable and primary_email and not parked and not language_mismatch),
        "reachable": reachable,
        "parked": parked,
        "detected_language": detected_language,
        "language_mismatch": language_mismatch,
        "relevance_score": relevance["score"],
        "is_relevant": bool(reachable and relevance["is_relevant"] and not language_mismatch),
        "language": language,
        "source": source,
        "category_bucket": category_bucket,
        "category_key": category_key,
        "contact_forms": same_site_forms,
        "socials": all_socials,
    }


def push_to_google_sheet(
    domain: str,
    is_spanish: bool = True,
    webapp_url: str | None = None,
    api_token: str | None = None,
    *,
    language: str | None = None,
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
        "isSpanish": is_spanish
        if language is None
        else (_normalize_discovery_language(language) == "es"),
        "token": token,
    }
    if language is not None:
        payload["language"] = _normalize_discovery_language(language)
    try:
        post_gas_json(
            target_url,
            payload,
            expected_statuses=("ok",),
            timeout=15,
            max_retries=3,
            initial_backoff_seconds=1.0,
            max_backoff_seconds=8.0,
            max_total_backoff_seconds=15.0,
            context_label=f"prospect_domain ({domain})",
        )
        return True
    except GasHttpError as e:
        print(f"Error pushing {domain} to Google Sheet Web App: {e}")
        return False
    except Exception as e:
        print(f"Error pushing {domain} to Google Sheet Web App: {e}")
        return False


def fetch_existing_sheet_domains(
    webapp_url: str | None = None,
    api_token: str | None = None,
    *,
    raise_on_error: bool = False,
) -> tuple[set[str], set[str]]:
    """Queries the authenticated Apps Script Web App for domains and emails already in both tabs."""
    target_url = (
        webapp_url if webapp_url is not None else os.environ.get(WEBAPP_URL_ENV, "")
    ).strip()
    token = (api_token if api_token is not None else os.environ.get(API_TOKEN_ENV, "")).strip()

    if not target_url or not token:
        if raise_on_error:
            missing = WEBAPP_URL_ENV if not target_url else API_TOKEN_ENV
            raise RuntimeError(
                f"Cannot fetch existing sheet domains: {missing} environment variable is not set."
            )
        return set(), set()

    payload = {
        "action": "list_existing_domains",
        "token": token,
    }
    try:
        res_json = post_gas_json(
            target_url,
            payload,
            expected_statuses=("ok",),
            timeout=15,
            max_retries=3,
            initial_backoff_seconds=1.0,
            max_backoff_seconds=8.0,
            max_total_backoff_seconds=15.0,
            context_label="list_existing_domains",
        )
        domains = {
            str(d).strip().lower() for d in (res_json.get("domains") or []) if str(d).strip()
        }
        emails = {str(e).strip().lower() for e in (res_json.get("emails") or []) if str(e).strip()}
        return domains, emails
    except Exception as e:
        if raise_on_error:
            raise RuntimeError(f"Could not fetch existing sheet domains: {e}") from e
        print(f"Warning: could not fetch existing sheet domains: {e}")
        return set(), set()


def build_verified_prospect_payload(
    result: dict[str, any], *, category_bucket: str = ""
) -> dict[str, any]:
    """Converts a scan_prospect_domain() result into an ingest_verified_prospects item."""
    socials = result.get("socials") or {}
    contact_forms = result.get("contact_forms") or []
    source = str(result.get("source") or "discovery")
    effective_bucket = str(category_bucket or result.get("category_bucket") or "")
    explicit_key = (
        str(result.get("category_key") or result.get("categoryKey") or "").strip().lower()
    )
    if (
        "itunes_podcasts" in source.lower()
        or "podcast" in source.lower()
        or "podcast" in effective_bucket.lower()
    ):
        category_key = "creator"
    elif explicit_key in VALID_PROSPECT_CATEGORY_KEYS:
        category_key = explicit_key
    else:
        category_key = derive_prospect_category_key(
            source=source,
            category_bucket=effective_bucket,
            domain=str(result.get("domain") or ""),
            company=str(result.get("company") or ""),
        )
    lang_code = _normalize_discovery_language(result.get("language", "es"))
    return {
        "domain": result.get("domain", ""),
        "company": sanitize_company_name(
            str(result.get("company") or ""), str(result.get("domain") or "")
        ),
        "email": result.get("primary_email", ""),
        "mxVerified": bool(result.get("mx_verified", False)),
        "parked": bool(result.get("parked", False)),
        "relevanceScore": int(result.get("relevance_score", 0)),
        "isSpanish": lang_code == "es",
        "language": lang_code,
        "contactForm": contact_forms[0] if contact_forms else "",
        "socials": socials,
        "source": source,
        "categoryKey": category_key,
    }


def _is_retryable_lock_response(res_json: any) -> bool:
    """Returns True only when a Web App JSON response indicates transient lock contention."""
    return is_retryable_gas_payload(res_json)


def push_verified_prospects_batch(
    prospects: list[dict[str, any]],
    webapp_url: str | None = None,
    api_token: str | None = None,
    *,
    chunk_size: int = INGEST_BATCH_CHUNK_SIZE,
    max_retries: int = INGEST_LOCK_MAX_RETRIES,
    initial_backoff_seconds: float = INGEST_LOCK_INITIAL_BACKOFF_SECONDS,
    max_backoff_seconds: float = INGEST_LOCK_MAX_BACKOFF_SECONDS,
    max_total_backoff_seconds: float = INGEST_LOCK_MAX_TOTAL_BACKOFF_SECONDS,
) -> dict[str, any] | None:
    """Pushes a verified batch of prospects in bounded chunks to ingest_verified_prospects."""
    target_url = (
        webapp_url if webapp_url is not None else os.environ.get(WEBAPP_URL_ENV, "")
    ).strip()
    token = (api_token if api_token is not None else os.environ.get(API_TOKEN_ENV, "")).strip()

    if not target_url:
        print(f"Error pushing batch: {WEBAPP_URL_ENV} environment variable is not set.")
        return None
    if not token:
        print(f"Error pushing batch: {API_TOKEN_ENV} environment variable is not set.")
        return None
    if not prospects:
        return {
            "status": "ok",
            "result": {
                "insertedReady": 0,
                "insertedPendingReview": 0,
                "insertedNeedsFallback": 0,
                "skippedDuplicate": 0,
                "skippedSuppressed": 0,
                "rejectedInvalid": 0,
                "truncatedCount": 0,
                "truncated": False,
                "details": [],
            },
        }

    effective_chunk_size = max(1, int(chunk_size))
    effective_max_retries = max(0, int(max_retries))
    effective_initial_backoff = max(0.0, float(initial_backoff_seconds))
    effective_max_backoff = max(0.0, float(max_backoff_seconds))
    effective_max_total_backoff = max(0.0, float(max_total_backoff_seconds))
    backoff_budget = {"spent": 0.0}

    chunks = [
        prospects[i : i + effective_chunk_size]
        for i in range(0, len(prospects), effective_chunk_size)
    ]

    aggregated_result: dict[str, any] = {
        "insertedReady": 0,
        "insertedPendingReview": 0,
        "insertedNeedsFallback": 0,
        "skippedDuplicate": 0,
        "skippedSuppressed": 0,
        "rejectedInvalid": 0,
        "truncatedCount": 0,
        "truncated": False,
        "details": [],
    }

    for idx, chunk in enumerate(chunks, start=1):
        payload = {
            "action": "ingest_verified_prospects",
            "token": token,
            "prospects": chunk,
        }
        try:
            res_json = post_gas_json(
                target_url,
                payload,
                expected_statuses=("ok",),
                timeout=INGEST_BATCH_TIMEOUT_SECONDS,
                max_retries=effective_max_retries,
                initial_backoff_seconds=effective_initial_backoff,
                max_backoff_seconds=effective_max_backoff,
                max_total_backoff_seconds=effective_max_total_backoff,
                backoff_budget=backoff_budget,
                context_label=f"ingest_verified_prospects chunk {idx}/{len(chunks)}",
            )
        except Exception as e:
            print(
                f"Error pushing verified batch chunk {idx}/{len(chunks)} "
                f"to Google Sheet Web App: {e}"
            )
            return None

        chunk_result = res_json.get("result")
        if isinstance(chunk_result, dict):
            for key in (
                "insertedReady",
                "insertedPendingReview",
                "insertedNeedsFallback",
                "skippedDuplicate",
                "skippedSuppressed",
                "rejectedInvalid",
                "truncatedCount",
            ):
                aggregated_result[key] += int(chunk_result.get(key, 0) or 0)
            if chunk_result.get("truncated"):
                aggregated_result["truncated"] = True
            chunk_details = chunk_result.get("details")
            if isinstance(chunk_details, list):
                aggregated_result["details"].extend(chunk_details)

    return {
        "status": "ok",
        "action": "ingest_verified_prospects",
        "chunks": len(chunks),
        "result": aggregated_result,
    }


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
    parser.add_argument(
        "--pt",
        action="store_true",
        dest="is_portuguese",
        default=False,
        help="Use Brazilian Portuguese outreach tab/language.",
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
    parser.add_argument(
        "--discover",
        action="store_true",
        help="Discover candidate football domains automatically from free public sources.",
    )
    parser.add_argument(
        "--lang",
        choices=("en", "es", "pt", "both", "all"),
        default=None,
        help="Language(s) to target in --discover mode: en, es, pt, both (en+es), or all (en+es+pt).",
    )
    parser.add_argument(
        "--max-prospects",
        type=int,
        default=15,
        help="Maximum verified prospects per language in --discover mode (default: 15).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Run discovery and verification without pushing leads to Google Sheets.",
    )
    parser.add_argument(
        "--push-verified",
        action="store_true",
        help="Push verified discovered leads in a batch via ingest_verified_prospects.",
    )
    parser.add_argument(
        "--json-out",
        help="Optional path to write structured discovery/scan summary JSON.",
    )
    parser.add_argument(
        "--time-budget-seconds",
        type=float,
        default=None,
        help="Optional maximum wall-clock seconds for --discover mode before flushing verified leads and exiting cleanly.",
    )
    return parser


def run_discovery_pipeline(
    *,
    languages: tuple[str, ...],
    max_prospects: int = 15,
    dedupe_csv_paths: list[str] | None = None,
    delay: float = 0.0,
    dry_run: bool = False,
    push_verified: bool = False,
    csv_out: str | None = None,
    json_out: str | None = None,
    rotation_week: int | None = None,
    time_budget_seconds: float | None = None,
    max_no_email_prospects: int = DEFAULT_MAX_NO_EMAIL_PROSPECTS_PER_RUN,
) -> dict[str, any]:
    """Runs free-source discovery, hygiene/MX filtering, CSV+Sheet dedup, and optional batch push."""
    csv_paths: list[str] = list(dedupe_csv_paths or [])
    for default_csv in (DEFAULT_EN_CSV, DEFAULT_ES_CSV, DEFAULT_PT_CSV):
        if default_csv.exists() and str(default_csv) not in csv_paths:
            csv_paths.append(str(default_csv))

    dedupe_domains = _load_dedupe_domains_from_csv(csv_paths) if csv_paths else set()
    seeds_by_lang: dict[str, set[str]] = {
        "en": _load_dedupe_domains_from_csv([str(DEFAULT_EN_CSV)])
        if DEFAULT_EN_CSV.exists()
        else set(),
        "es": _load_dedupe_domains_from_csv([str(DEFAULT_ES_CSV)])
        if DEFAULT_ES_CSV.exists()
        else set(),
        "pt": _load_dedupe_domains_from_csv([str(DEFAULT_PT_CSV)])
        if DEFAULT_PT_CSV.exists()
        else set(),
    }
    default_resolved_paths = {
        DEFAULT_EN_CSV.resolve(),
        DEFAULT_ES_CSV.resolve(),
        DEFAULT_PT_CSV.resolve(),
    }
    for extra_csv in dedupe_csv_paths or []:
        extra_resolved = pathlib.Path(extra_csv).resolve()
        if extra_resolved in default_resolved_paths:
            continue
        extra_name = extra_resolved.name.lower()
        extra_domains = _load_dedupe_domains_from_csv([extra_csv])
        if "portuguese" in extra_name or "_pt" in extra_name or "-pt" in extra_name:
            seeds_by_lang["pt"].update(extra_domains)
        elif "spanish" in extra_name or "_es" in extra_name or "-es" in extra_name:
            seeds_by_lang["es"].update(extra_domains)
        elif "english" in extra_name or "_en" in extra_name or "-en" in extra_name:
            seeds_by_lang["en"].update(extra_domains)

    existing_emails: set[str] = set()
    errors: list[str] = []
    domain_fetch_ok = True
    push_ok = True
    interrupted_or_failed = False

    all_results: list[dict[str, any]] = []
    accepted_payloads: list[dict[str, any]] = []
    pending_push_payloads: list[dict[str, any]] = []
    seen_run_domains: set[str] = set()
    quota_allocations: dict[str, dict[str, any]] = {}
    skipped_duplicates = 0
    rejected_unreachable = 0
    rejected_parked = 0
    rejected_wrong_language = 0
    rejected_low_relevance = 0
    rejected_no_contact = 0
    no_email_accepted = 0
    scanned_count = 0
    push_response = None
    budget_exceeded = False
    overall_deadline = (
        time.monotonic() + max(0.0, float(time_budget_seconds))
        if time_budget_seconds is not None
        else None
    )

    def _is_overall_budget_exceeded() -> bool:
        return overall_deadline is not None and time.monotonic() >= overall_deadline

    def _flush_pending_prospects(label: str) -> None:
        nonlocal push_response, push_ok
        if not (push_verified and not dry_run and pending_push_payloads):
            return
        batch = list(pending_push_payloads)
        pending_push_payloads.clear()
        print(f"📤 Pushing {len(batch)} verified prospects ({label}) to Google Sheet...")
        resp = push_verified_prospects_batch(batch)
        print(f"-> Batch push result ({label}): {'SUCCESS' if resp else 'FAILED'}")
        if resp is None:
            push_ok = False
            errors.append(f"push_verified_prospects_batch failed ({label})")
            return
        if push_response is None:
            push_response = {
                "status": resp.get("status", "ok"),
                "action": resp.get("action", "ingest_verified_prospects"),
                "chunks": int(resp.get("chunks", 1) or 0),
                "result": {
                    "insertedReady": 0,
                    "insertedPendingReview": 0,
                    "insertedNeedsFallback": 0,
                    "skippedDuplicate": 0,
                    "skippedSuppressed": 0,
                    "rejectedInvalid": 0,
                    "truncatedCount": 0,
                    "truncated": False,
                    "details": [],
                },
            }
        else:
            push_response["chunks"] = int(push_response.get("chunks", 0) or 0) + int(
                resp.get("chunks", 1) or 0
            )
        chunk_result = resp.get("result")
        if isinstance(chunk_result, dict):
            agg_result = push_response["result"]
            for key in (
                "insertedReady",
                "insertedPendingReview",
                "insertedNeedsFallback",
                "skippedDuplicate",
                "skippedSuppressed",
                "rejectedInvalid",
                "truncatedCount",
            ):
                agg_result[key] += int(chunk_result.get(key, 0) or 0)
            if chunk_result.get("truncated"):
                agg_result["truncated"] = True
            chunk_details = chunk_result.get("details")
            if isinstance(chunk_details, list):
                agg_result["details"].extend(chunk_details)

    def _build_summary() -> dict[str, any]:
        return {
            "ok": domain_fetch_ok and push_ok and not interrupted_or_failed,
            "domain_fetch_ok": domain_fetch_ok,
            "push_ok": push_ok,
            "errors": errors,
            "languages": list(languages),
            "dry_run": dry_run,
            "scanned": scanned_count,
            "accepted": len(accepted_payloads),
            "skipped_duplicates": skipped_duplicates,
            "rejected_unreachable": rejected_unreachable,
            "rejected_parked": rejected_parked,
            "rejected_wrong_language": rejected_wrong_language,
            "rejected_low_relevance": rejected_low_relevance,
            "rejected_no_contact": rejected_no_contact,
            "time_budget_exceeded": budget_exceeded,
            "quota_allocations": quota_allocations,
            "prospects": accepted_payloads,
            "push_response": push_response,
        }

    prev_sigterm_handler = None
    sigterm_registered = False
    if hasattr(signal, "SIGTERM"):

        def _handle_sigterm(signum, _frame):
            raise SystemExit(128 + signum)

        try:
            prev_sigterm_handler = signal.signal(signal.SIGTERM, _handle_sigterm)
            sigterm_registered = True
        except ValueError:
            sigterm_registered = False

    global _RUN_MX_CACHE
    prev_mx_cache = _RUN_MX_CACHE
    _RUN_MX_CACHE = {}

    try:
        if not dry_run:
            try:
                sheet_domains, sheet_emails = fetch_existing_sheet_domains(
                    raise_on_error=push_verified
                )
                dedupe_domains.update(sheet_domains)
                existing_emails.update(sheet_emails)
            except Exception as exc:
                domain_fetch_ok = False
                push_ok = False
                errors.append(str(exc))
                print(f"❌ Error fetching existing sheet domains: {exc}")
                return _build_summary()

        for lang_idx, lang in enumerate(languages):
            if _is_overall_budget_exceeded():
                budget_exceeded = True
                print(
                    f"⏱️ Time budget ({time_budget_seconds}s) reached before {lang.upper()} discovery; "
                    "stopping cleanly."
                )
                break
            lang_deadline: float | None = None
            discovery_deadline: float | None = None
            if overall_deadline is not None:
                remaining_languages = len(languages) - lang_idx
                now = time.monotonic()
                overall_remaining = max(0.0, overall_deadline - now)
                lang_budget_seconds = overall_remaining / remaining_languages
                lang_deadline = min(overall_deadline, now + lang_budget_seconds)
                discovery_budget_seconds = lang_budget_seconds * DISCOVERY_PHASE_BUDGET_SHARE
                discovery_deadline = min(lang_deadline, now + discovery_budget_seconds)

            def _is_lang_budget_exceeded(_deadline: float | None = lang_deadline) -> bool:
                return _deadline is not None and time.monotonic() >= _deadline

            lang_key = _normalize_discovery_language(lang)
            lang_seed_pool = seeds_by_lang.get(lang_key) or dedupe_domains
            verified_seed_list = sorted(
                dom
                for dom in lang_seed_pool
                if not is_excluded_discovery_domain(dom, language=lang_key)
            )
            lang_quota_summary: dict[str, any] = {}
            discover_kwargs: dict[str, any] = {
                "max_candidates": max(max_prospects * 3, 20),
                "verified_seed_domains": verified_seed_list,
                "dedupe_domains": dedupe_domains | seen_run_domains,
                "quota_summary_out": lang_quota_summary,
                "rotation_week": rotation_week,
            }
            if discovery_deadline is not None:
                discover_kwargs["deadline"] = discovery_deadline
            candidates = discover_candidate_domains(
                lang,
                validate_and_normalize_domain,
                fetch_url,
                **discover_kwargs,
            )
            discovered_by_region: dict[str, int] = dict(lang_quota_summary.get("by_region") or {})
            discovered_by_bucket: dict[str, int] = dict(
                lang_quota_summary.get("by_category_bucket") or {}
            )
            if not discovered_by_region and not discovered_by_bucket:
                for cand in candidates:
                    reg = str(cand.get("region") or "GLOBAL")
                    bkt = str(cand.get("category_bucket") or "football_media")
                    discovered_by_region[reg] = discovered_by_region.get(reg, 0) + 1
                    discovered_by_bucket[bkt] = discovered_by_bucket.get(bkt, 0) + 1

            accepted_by_region: dict[str, int] = {}
            accepted_by_bucket: dict[str, int] = {}
            lang_accepted = 0
            print(
                f"🔎 Discovered {len(candidates)} raw candidates for language={lang.upper()} "
                f"(deduping against {len(dedupe_domains)} known domains; "
                f"regions={discovered_by_region}, buckets={discovered_by_bucket})..."
            )

            for cand in candidates:
                if lang_accepted >= max_prospects:
                    break
                if _is_lang_budget_exceeded():
                    budget_exceeded = True
                    print(
                        f"⏱️ Time budget ({time_budget_seconds}s) reached during {lang.upper()} scan; "
                        "flushing accepted prospects..."
                    )
                    break
                domain = cand["domain"]
                cand_region = str(cand.get("region") or "GLOBAL")
                cand_bucket = str(cand.get("category_bucket") or "football_media")
                if is_excluded_discovery_domain(domain, language=lang_key):
                    continue
                if domain in dedupe_domains or domain in seen_run_domains:
                    skipped_duplicates += 1
                    continue
                seen_run_domains.add(domain)

                if delay > 0 and scanned_count > 0:
                    time.sleep(delay)

                scan_kwargs: dict[str, any] = {
                    "language": lang,
                    "source": cand.get("source", "discovery"),
                    "category_bucket": cand_bucket,
                }
                if lang_deadline is not None:
                    scan_kwargs["deadline"] = lang_deadline
                result = scan_prospect_domain(domain, **scan_kwargs)
                scanned_count += 1
                all_results.append(result)

                if not result.get("reachable", True):
                    rejected_unreachable += 1
                    print(f"  ✗ Rejected unreachable domain: {domain}")
                    continue

                if result["parked"]:
                    rejected_parked += 1
                    print(f"  ✗ Rejected parked domain: {domain}")
                    continue

                if result.get("language_mismatch"):
                    rejected_wrong_language += 1
                    print(
                        f"  ✗ Rejected wrong language ({result.get('detected_language') or 'unknown'} != {lang}): {domain}"
                    )
                    continue

                if not result["is_relevant"]:
                    rejected_low_relevance += 1
                    print(
                        f"  ✗ Rejected low football relevance ({result['relevance_score']}): {domain}"
                    )
                    continue

                primary_email = result.get("primary_email", "")
                if primary_email and primary_email.lower() in existing_emails:
                    skipped_duplicates += 1
                    continue
                if not primary_email:
                    has_contact_form = any(
                        _is_dedicated_contact_form_url(u)
                        for u in (result.get("contact_forms") or [])
                    )
                    has_social = _has_actionable_social_handle(result.get("socials"))
                    if not has_contact_form and not has_social:
                        rejected_no_contact += 1
                        print(
                            f"  ✗ Rejected bare-homepage lead with no email/form/social: {domain}"
                        )
                        continue
                    if no_email_accepted >= max(0, int(max_no_email_prospects)):
                        rejected_no_contact += 1
                        print(
                            f"  ✗ Rejected no-email lead (per-run cap {max_no_email_prospects} reached): {domain}"
                        )
                        continue
                    no_email_accepted += 1
                else:
                    existing_emails.add(primary_email.lower())

                payload_item = build_verified_prospect_payload(result, category_bucket=cand_bucket)
                accepted_payloads.append(payload_item)
                pending_push_payloads.append(payload_item)
                lang_accepted += 1
                accepted_by_region[cand_region] = accepted_by_region.get(cand_region, 0) + 1
                accepted_by_bucket[cand_bucket] = accepted_by_bucket.get(cand_bucket, 0) + 1
                status_hint = "READY" if payload_item["mxVerified"] else "PENDING_REVIEW"
                print(
                    f"  ✓ [{lang.upper()}/{cand_region}/{cand_bucket}] {domain} ({payload_item['company']}) -> "
                    f"{primary_email or 'no-email'} [score={result['relevance_score']}, {status_hint}]"
                )

            if _is_lang_budget_exceeded():
                budget_exceeded = True

            quota_allocations[lang] = {
                "category_targets": dict(lang_quota_summary.get("category_targets") or {}),
                "region_targets": dict(lang_quota_summary.get("region_targets") or {}),
                "discovered_by_region": dict(sorted(discovered_by_region.items())),
                "discovered_by_category_bucket": dict(sorted(discovered_by_bucket.items())),
                "accepted_by_region": dict(sorted(accepted_by_region.items())),
                "accepted_by_category_bucket": dict(sorted(accepted_by_bucket.items())),
            }

            _flush_pending_prospects(lang.upper())
            if _is_overall_budget_exceeded():
                budget_exceeded = True
                break

        _flush_pending_prospects("final")

        if csv_out:
            _write_results_csv(csv_out, all_results)

        return _build_summary()
    except BaseException as exc:
        interrupted_or_failed = True
        if isinstance(exc, SystemExit):
            errors.append(f"Discovery pipeline terminated early (exit={exc.code})")
        else:
            errors.append(f"Discovery pipeline aborted: {type(exc).__name__}: {exc}")
        raise
    finally:
        _RUN_MX_CACHE = prev_mx_cache
        if sigterm_registered:
            signal.signal(signal.SIGTERM, prev_sigterm_handler)
        if json_out:
            summary = _build_summary()
            with open(json_out, "w", encoding="utf-8") as fh:
                json.dump(summary, fh, indent=2, ensure_ascii=False)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for scanning or discovering prospect domains."""
    parser = build_arg_parser()
    parsed = parser.parse_args(argv)

    delay = max(0.0, float(parsed.delay))

    if parsed.discover:
        if parsed.lang == "all":
            languages: tuple[str, ...] = ("en", "es", "pt")
        elif parsed.lang == "both":
            languages = ("en", "es")
        elif parsed.lang in ("en", "es", "pt"):
            languages = (parsed.lang,)
        elif parsed.is_portuguese:
            languages = ("pt",)
        else:
            languages = ("es",) if parsed.is_spanish else ("en",)

        push_verified_active = bool(parsed.push_verified or parsed.push)
        summary = run_discovery_pipeline(
            languages=languages,
            max_prospects=max(1, int(parsed.max_prospects)),
            dedupe_csv_paths=parsed.dedupe_csv,
            delay=delay,
            dry_run=bool(parsed.dry_run),
            push_verified=push_verified_active,
            csv_out=parsed.csv_out,
            json_out=parsed.json_out,
            time_budget_seconds=parsed.time_budget_seconds,
        )
        print(
            f"\n✅ Discovery complete: scanned={summary['scanned']}, "
            f"accepted={summary['accepted']}, skipped_duplicates={summary['skipped_duplicates']}, "
            f"rejected_unreachable={summary['rejected_unreachable']}, "
            f"rejected_parked={summary['rejected_parked']}, "
            f"rejected_wrong_language={summary['rejected_wrong_language']}, "
            f"rejected_low_relevance={summary['rejected_low_relevance']}."
        )
        if push_verified_active and not parsed.dry_run and not summary.get("ok", True):
            err_msg = "; ".join(summary.get("errors") or ["unknown error"])
            print(f"❌ Outreach push failed: {err_msg}")
            return 1
        return 0

    raw_domains: list[str] = list(parsed.domains)
    if parsed.input_file:
        raw_domains.extend(_load_domains_from_file(parsed.input_file))

    if not raw_domains and not parsed.input_file:
        raw_domains = ["fotmob.com", "biwenger.com", "worldsoccertalk.com"]

    dedupe_domains = (
        _load_dedupe_domains_from_csv(parsed.dedupe_csv) if parsed.dedupe_csv else set()
    )

    manual_language = "pt" if parsed.is_portuguese else ("es" if parsed.is_spanish else "en")
    print(f"🚀 Scanning {len(raw_domains)} domains (Language: {manual_language.upper()})...")
    results: list[dict[str, any]] = []
    seen_run_domains: set[str] = set()
    scanned_count = 0
    push_failures = 0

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

        result = scan_prospect_domain(normalized, language=manual_language)
        scanned_count += 1
        results.append(result)

        print("\n" + "=" * 50)
        print(f"Domain: {result['domain']} ({result['company']})")
        print(f"Emails: {result['verified_emails']}")
        if result["unverified_emails"]:
            print(f"Unverified Emails (DNS lookup error): {result['unverified_emails']}")
        print(f"Contact Forms: {result['contact_forms']}")
        print(f"Social Links: {result['socials']}")

        if parsed.push and not parsed.dry_run:
            print(f"Pushing {result['domain']} to Google Sheet...")
            if manual_language == "pt":
                ok = push_to_google_sheet(
                    result["domain"],
                    is_spanish=False,
                    language="pt",
                )
            else:
                ok = push_to_google_sheet(result["domain"], is_spanish=parsed.is_spanish)
            print(f"-> Result: {'SUCCESS' if ok else 'FAILED'}")
            if not ok:
                push_failures += 1

    if parsed.csv_out:
        _write_results_csv(parsed.csv_out, results)

    if push_failures:
        print(f"❌ Failed to push {push_failures} domain(s) to Google Sheet.")
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""
Playmaker Outreach Leads Hygiene Verifier
-----------------------------------------
Validates outreach_english_leads.csv and outreach_spanish_leads.csv in two modes:
  - Offline mode (default, safe for deterministic CI with zero network calls):
      * Required CSV columns, READY status, and minimum lead counts (>= 50 EN, >= 50 ES)
      * Strict email syntax, duplicate email & duplicate target company detection
      * Blocked primary inbox prefixes (17 compliance/support/misrouted prefixes)
      * Known parked or mismatched domains (e.g. mundomaldini.com, rubenmartin.es, marcadorint.com)
      * At least one valid http:// or https:// URL in Fallback URL / Handle and bare-homepage warnings
      * playmaker.best UTM parameter compliance & localized opt-out footers
  - Live mode (--live, explicit network verification):
      * DNS MX resolution (DoH + dig fallback), flagging NXDOMAIN, null MX, and
        registrar parking/forwarding MX patterns
      * Email domain HTTP/TLS/DNS/redirect health, WAF 403 classification, and
        parking-page signature detection
      * Fallback URL HTTP status (rejecting 4xx/5xx/connection errors, warning on WAF 403),
        /contact -> bare homepage redirect detection, and published email extraction
      * 100% HTTP 200 verification on all playmaker.best links in email bodies
"""

from __future__ import annotations

import argparse
import csv
import html as html_module
import json
import pathlib
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

_SCRIPTS_DIR = str(pathlib.Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from outreach_domain_checks import (  # noqa: E402
    DOH_RESOLVE_URL as DOH_RESOLVE_URL,
    PARKING_HTML_SIGNATURES as PARKING_HTML_SIGNATURES,
    SUSPECT_MX_PATTERNS as SUSPECT_MX_PATTERNS,
    USER_AGENT as USER_AGENT,
    find_parked_html_signature as is_parked_html,
    has_suspect_mx as has_suspect_mx,
    query_dig_mx_records as query_dig_mx_records,
    query_doh_mx_records as query_doh_mx_records,
    resolve_mx_records as resolve_mx_records,
)

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_EN_CSV = REPO_ROOT / "outreach_english_leads.csv"
DEFAULT_ES_CSV = REPO_ROOT / "outreach_spanish_leads.csv"

MIN_EN_LEADS = 50
MIN_ES_LEADS = 50
MIN_FOOTBALL_TRIVIA_DIRECTORIES = 2
MIN_EN_US_NA_LEADS = 10
MIN_ES_LATAM_LEADS = 24
MIN_ES_LATAM_PODCASTS = 4
REQUIRED_ES_LATAM_COUNTRIES = ("argentina", "mexico", "colombia", "peru", "chile")
MIN_ES_LEADS_PER_LATAM_COUNTRY = 2

REQUIRED_COLUMNS = (
    "Status",
    "Target Company",
    "Category",
    "Recipient Email",
    "Fallback Channel",
    "Fallback URL / Handle",
    "Subject",
    "Email Body",
)

EMAIL_REGEX = re.compile(
    r"^[a-zA-Z0-9_.+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$"
)
HTTP_URL_REGEX = re.compile(r"https?://[^\s)\"'<>]+", re.IGNORECASE)
PLAYMAKER_URL_REGEX = re.compile(r"https?://playmaker\.best[^\s)\"'<>]*", re.IGNORECASE)
LOWERCASE_UTM_TOKEN_REGEX = re.compile(r"^[a-z0-9_]+$")

OUTREACH_OPTOUT_EN = (
    "If you prefer not to receive future emails from us, simply reply with "
    '"unsubscribe" and we will remove you immediately.'
)
OUTREACH_OPTOUT_ES = (
    "Si prefieres no recibir más correos nuestros, simplemente responde con "
    '"baja" y te eliminaremos de inmediato.'
)

BLOCKED_PRIMARY_PREFIXES = frozenset(
    {
        "support",
        "soporte",
        "api",
        "noreply",
        "no-reply",
        "donotreply",
        "do-not-reply",
        "abuse",
        "privacy",
        "legal",
        "billing",
        "dpo",
        "gdpr",
        "help",
        "webmaster",
        "admin",
        "careers",
    }
)

KNOWN_PARKED_OR_MISMATCHED_DOMAINS = frozenset(
    {
        "mundomaldini.com",
        "rubenmartin.es",
        "marcadorint.com",
    }
)

PUBLIC_WEBMAIL_DOMAINS = frozenset(
    {
        "gmail.com",
        "googlemail.com",
        "hotmail.com",
        "outlook.com",
        "live.com",
        "yahoo.com",
        "icloud.com",
        "proton.me",
        "protonmail.com",
    }
)

CONTACT_PATH_SEGMENTS = frozenset(
    {
        "contact",
        "contacto",
        "contact-us",
        "contactus",
        "contactanos",
        "contactenos",
        "about",
        "about-us",
        "aboutus",
        "acerca",
        "acerca-de",
        "quienes-somos",
        "nosotros",
        "sobre-nosotros",
        "equipo",
        "redaccion",
        "editorial",
        "team",
        "staff",
        "press",
        "prensa",
        "advertise",
        "publicidad",
    }
)
_LOCALE_ROOT_REGEX = re.compile(r"^[a-z]{2}(?:-[a-z0-9]{2,4})?$")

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
_NEXT_DATA_ATTR_REGEX = re.compile(r"""\bid\s*=\s*["']__NEXT_DATA__["']""", re.IGNORECASE)
_CFEMAIL_REGEX = re.compile(r"""data-cfemail\s*=\s*["']?([0-9a-fA-F]+)["']?""", re.IGNORECASE)
_TITLE_OR_H1_REGEX = re.compile(r"<(title|h1)\b[^>]*>(.*?)</\1\s*>", re.IGNORECASE | re.DOTALL)
_HTML_TAG_REGEX = re.compile(r"<[^>]+>")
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
SOCIAL_PLATFORM_DOMAINS = (
    "x.com",
    "twitter.com",
    "youtube.com",
    "spotify.com",
    "soundcloud.com",
    "substack.com",
    "podcasts.apple.com",
    "tiktok.com",
)
WAF_CHALLENGE_MARKERS = (
    "cloudflare",
    "cf-ray",
    "akamai",
    "client challenge",
)
WAF_HEADER_NAMES = frozenset(
    {
        "cf-ray",
        "cf-mitigated",
        "x-varnish",
        "x-sucuri-id",
    }
)
WAF_SERVER_HEADER_MARKERS = (
    "cloudflare",
    "akamai",
    "varnish",
    "sucuri",
    "imperva",
    "incapsula",
    "ddos-guard",
)
GENERIC_SOFT_404_HEADING_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("error 404", re.compile(r"\berror\s+404\b")),
    ("page not found", re.compile(r"\bpage\s+not\s+found\b")),
    ("pagina no encontrada", re.compile(r"\bpagina\s+no\s+encontrada\b")),
    ("404", re.compile(r"\b404\b")),
)
SPOTIFY_DOMAINS = ("spotify.com",)
X_TWITTER_DOMAINS = ("x.com", "twitter.com")
SPOTIFY_SOFT_404_MARKERS = (
    "page not found",
    "couldn't find that page",
    "we can't seem to find the page",
    "this page doesn't exist",
    "sorry, we couldn't find that",
    "episode not found",
    "show not found",
)
X_TWITTER_SOFT_404_MARKERS = (
    "this account doesn't exist",
    "account suspended",
    "this page doesn't exist",
    "page doesn't exist",
    "user not found",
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
    }
)


@dataclass
class VerificationReport:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    en_count: int = 0
    es_count: int = 0
    coverage: dict[str, Any] = field(default_factory=dict)
    live_checked: bool = False
    mx_checked: int = 0
    fallback_urls_checked: int = 0
    playmaker_urls_checked: int = 0

    @property
    def ok(self) -> bool:
        return len(self.errors) == 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "en_count": self.en_count,
            "es_count": self.es_count,
            "total_count": self.en_count + self.es_count,
            "coverage": self.coverage,
            "live_checked": self.live_checked,
            "mx_checked": self.mx_checked,
            "fallback_urls_checked": self.fallback_urls_checked,
            "playmaker_urls_checked": self.playmaker_urls_checked,
            "errors": self.errors,
            "warnings": self.warnings,
        }


def _ascii_lower(text: str) -> str:
    nfd = unicodedata.normalize("NFD", str(text or ""))
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn").lower()


_FOOTBALL_TERM_RE = re.compile(r"\b(football|soccer|futbol|footy)\b")
_TRIVIA_TERM_RE = re.compile(
    r"\b(trivia|quiz|grid|daily\s+football\s+game|juegos\s+diarios\s+de\s+futbol|juegos\s+de\s+futbol)\b"
)
_TRIVIA_DOMAIN_SIGNAL_RE = re.compile(
    r"(football|soccer|futbol|footy|trivia|quiz|kwizz|grid|game|juego|play)"
)
_LIVE_TRIVIA_GAME_TERM_RE = re.compile(
    r"\b(trivia|quiz|quizzes|grid|game|games|juego|juegos|puzzle|puzzles)\b"
)
_EN_US_NA_SIGNAL_RE = re.compile(
    r"(\(\s*us\b|\(\s*usa\b|\(\s*canada\b|\bnorth\s+america\b|\bmls\b|\busmnt\b|\bnwsl\b|"
    r"\busl\b|\bamerican\s+soccer\b|\bus\s+soccer\b|\bcanadian\s+soccer\b|\bworld\s+cup\s+2026\b|"
    r"\bmen\s+in\s+blazers\b|\bsoccer\s+america\b|\bfront\s+office\s+sports\b)"
)
_ES_LATAM_COUNTRY_PATTERNS: dict[str, re.Pattern[str]] = {
    "argentina": re.compile(r"(\bargentin[ao]?\b|\.com\.ar\b|\.ar/)"),
    "mexico": re.compile(r"(\bmexic[ao]n?[ao]?\b|\bliga\s+mx\b|\.com\.mx\b|\.mx/)"),
    "colombia": re.compile(r"(\bcolombi[ao]n?[ao]?\b|\.com\.co\b)"),
    "peru": re.compile(r"(\bperu\b|\bperuan[ao]\b|\.com\.pe\b|\.pe\b)"),
    "chile": re.compile(r"(\bchile\b|\bchilen[ao]\b|\.cl\b)"),
}
_ES_OTHER_LATAM_RE = re.compile(
    r"(\buruguay\b|\becuador\b|\bparaguay\b|\bbolivia\b|\bvenezuela\b|\blatam\b|\blatinoamerica\b|\.com\.uy\b|\.uy\b)"
)
_ES_SPAIN_RE = re.compile(r"(\bespana\b|\bespanol[a]?\b)")


SPOTIFY_CREATORS_HOSTS = frozenset(
    {
        "creators.spotify.com",
        "podcasters.spotify.com",
    }
)
SPOTIFY_CREATORS_SOFT_404_SIGNATURES = (
    "spotify for creators - the easiest way to make a podcast",
    "<title>spotify for creators</title>",
)


def is_football_trivia_directory(row: dict[str, str]) -> bool:
    """Returns True if row represents a dedicated football trivia or daily football game directory/hub."""
    company_and_cat = _ascii_lower(f"{row.get('Target Company', '')} {row.get('Category', '')}")
    if "podcast" in company_and_cat:
        return False
    if not (_FOOTBALL_TERM_RE.search(company_and_cat) and _TRIVIA_TERM_RE.search(company_and_cat)):
        return False

    raw_email = (row.get("Recipient Email") or "").strip()
    raw_fallback = (row.get("Fallback URL / Handle") or "").strip()

    # When neither email nor fallback URL is provided (e.g. minimal unit-test dict),
    # require Target Company itself to look like a relevant domain name.
    if not raw_email and not raw_fallback:
        company_norm = _ascii_lower(row.get("Target Company") or "").strip()
        return "." in company_norm and bool(_TRIVIA_DOMAIN_SIGNAL_RE.search(company_norm))

    candidates: list[str] = []
    if "@" in raw_email:
        email_domain = _normalize_host(raw_email.rsplit("@", 1)[1])
        if (
            email_domain
            and email_domain not in PUBLIC_WEBMAIL_DOMAINS
            and not _host_matches_domains(email_domain, SOCIAL_PLATFORM_DOMAINS)
        ):
            candidates.append(email_domain)

    for fb_url in extract_http_urls(raw_fallback):
        parsed = urllib.parse.urlparse(fb_url)
        fb_host = _normalize_host(parsed.hostname or "")
        if fb_host and not _host_matches_domains(fb_host, SOCIAL_PLATFORM_DOMAINS):
            candidates.append(f"{fb_host}{parsed.path}")

    if not candidates:
        return False
    return any(_TRIVIA_DOMAIN_SIGNAL_RE.search(_ascii_lower(cand)) for cand in candidates)


def has_football_trivia_page_signals(html: str) -> bool:
    """Returns True when fetched HTML contains both football and trivia/game terms."""
    if not html:
        return False
    cleaned = SCRIPT_STYLE_BLOCK_REGEX.sub(" ", html)
    cleaned = _HTML_TAG_REGEX.sub(" ", cleaned)
    text = _ascii_lower(html_module.unescape(cleaned))
    return bool(_FOOTBALL_TERM_RE.search(text) and _LIVE_TRIVIA_GAME_TERM_RE.search(text))


def is_en_us_na_lead(row: dict[str, str]) -> bool:
    """Returns True if an English lead targets US or North America football/soccer audiences."""
    meta = _ascii_lower(
        f"{row.get('Target Company', '')} {row.get('Category', '')} "
        f"{row.get('Recipient Email', '')} {row.get('Fallback URL / Handle', '')}"
    )
    if _EN_US_NA_SIGNAL_RE.search(meta):
        return True
    email = (row.get("Recipient Email") or "").strip().lower()
    if "@" in email:
        dom = email.rsplit("@", 1)[1]
        if dom.endswith(".ca") or dom.endswith(".us"):
            return True
    return False


def detect_es_latam_countries(row: dict[str, str]) -> set[str]:
    """Detects target LatAm countries (Argentina, Mexico, Colombia, Peru, Chile) for an ES lead."""
    meta = _ascii_lower(
        f"{row.get('Target Company', '')} {row.get('Category', '')} "
        f"{row.get('Recipient Email', '')} {row.get('Fallback URL / Handle', '')}"
    )
    found: set[str] = set()
    for country, pat in _ES_LATAM_COUNTRY_PATTERNS.items():
        if pat.search(meta):
            found.add(country)
    return found


def is_es_latam_lead(row: dict[str, str]) -> bool:
    """Returns True if a Spanish lead targets non-Spain LatAm markets."""
    countries = detect_es_latam_countries(row)
    if countries:
        return True
    company_and_cat = _ascii_lower(f"{row.get('Target Company', '')} {row.get('Category', '')}")
    # Exclude Spain-headquartered entries that merely mention Spain / LatAm without a LatAm country.
    if _ES_SPAIN_RE.search(company_and_cat):
        return False
    meta = _ascii_lower(
        f"{company_and_cat} {row.get('Recipient Email', '')} {row.get('Fallback URL / Handle', '')}"
    )
    return bool(_ES_OTHER_LATAM_RE.search(meta))


def is_es_podcast_lead(row: dict[str, str]) -> bool:
    """Returns True if a Spanish lead is a football podcast or podcast network."""
    company_and_cat = _ascii_lower(f"{row.get('Target Company', '')} {row.get('Category', '')}")
    return "podcast" in company_and_cat


def compute_portfolio_coverage(
    en_rows: list[dict[str, str]],
    es_rows: list[dict[str, str]],
) -> dict[str, Any]:
    """Computes deterministic offline category and regional portfolio coverage metrics."""
    trivia_count = sum(1 for row in en_rows if is_football_trivia_directory(row)) + sum(
        1 for row in es_rows if is_football_trivia_directory(row)
    )
    en_us_na_count = sum(1 for row in en_rows if is_en_us_na_lead(row))
    es_latam_count = 0
    es_latam_podcasts = 0
    country_counts: dict[str, int] = {c: 0 for c in REQUIRED_ES_LATAM_COUNTRIES}

    for row in es_rows:
        if is_es_latam_lead(row):
            es_latam_count += 1
            if is_es_podcast_lead(row):
                es_latam_podcasts += 1
        for country in detect_es_latam_countries(row):
            if country in country_counts:
                country_counts[country] += 1

    return {
        "football_trivia_directories": trivia_count,
        "en_us_na_leads": en_us_na_count,
        "es_latam_leads": es_latam_count,
        "es_latam_podcasts": es_latam_podcasts,
        "es_latam_countries": country_counts,
    }


def normalize_prospect_slug(raw_name: str) -> str:
    nfd = unicodedata.normalize("NFD", str(raw_name or ""))
    ascii_only = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", "_", ascii_only.lower()).strip("_") or "partner"


def extract_http_urls(text: str) -> list[str]:
    urls: list[str] = []
    for raw in HTTP_URL_REGEX.findall(str(text or "")):
        clean = raw.rstrip(".,;:!?)")
        parsed = urllib.parse.urlparse(clean)
        if parsed.scheme in ("http", "https") and parsed.netloc:
            urls.append(clean)
    return urls


def load_csv_rows(csv_path: pathlib.Path) -> tuple[list[str], list[dict[str, str]]]:
    with csv_path.open(encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = list(reader.fieldnames or [])
        rows = list(reader)
    return fieldnames, rows


def validate_offline_rows(
    en_rows: list[dict[str, str]],
    es_rows: list[dict[str, str]],
    *,
    en_fieldnames: list[str] | None = None,
    es_fieldnames: list[str] | None = None,
    min_en: int = MIN_EN_LEADS,
    min_es: int = MIN_ES_LEADS,
    enforce_coverage_quotas: bool | None = None,
    min_trivia_directories: int = MIN_FOOTBALL_TRIVIA_DIRECTORIES,
    min_en_us_na: int = MIN_EN_US_NA_LEADS,
    min_es_latam: int = MIN_ES_LATAM_LEADS,
    min_es_latam_podcasts: int = MIN_ES_LATAM_PODCASTS,
    required_es_latam_countries: tuple[str, ...] = REQUIRED_ES_LATAM_COUNTRIES,
    min_per_latam_country: int = MIN_ES_LEADS_PER_LATAM_COUNTRY,
) -> VerificationReport:
    report = VerificationReport(
        en_count=len(en_rows),
        es_count=len(es_rows),
        coverage=compute_portfolio_coverage(en_rows, es_rows),
    )

    for label, fnames in (("EN CSV", en_fieldnames), ("ES CSV", es_fieldnames)):
        if fnames is not None:
            missing = [col for col in REQUIRED_COLUMNS if col not in fnames]
            if missing:
                report.errors.append(f"{label}: missing required columns: {', '.join(missing)}")

    if len(en_rows) < min_en:
        report.errors.append(f"EN CSV: expected at least {min_en} leads, found {len(en_rows)}")
    if len(es_rows) < min_es:
        report.errors.append(f"ES CSV: expected at least {min_es} leads, found {len(es_rows)}")

    seen_emails: dict[str, str] = {}
    seen_companies: dict[str, str] = {}

    datasets = (
        ("EN", en_rows, "partner_outreach_en", OUTREACH_OPTOUT_EN),
        ("ES", es_rows, "partner_outreach_es", OUTREACH_OPTOUT_ES),
    )

    for lang, rows, expected_campaign, expected_optout in datasets:
        for idx, row in enumerate(rows, start=1):
            company = (row.get("Target Company") or "").strip()
            row_label = f"{lang} row {idx} ({company or 'unnamed'})"

            status = (row.get("Status") or "").strip()
            if status not in ("READY", "NEEDS_FALLBACK"):
                report.errors.append(
                    f"{row_label}: Status must be READY or NEEDS_FALLBACK, got {status!r}"
                )

            for col in REQUIRED_COLUMNS:
                if col == "Recipient Email" and status == "NEEDS_FALLBACK":
                    continue
                if not (row.get(col) or "").strip():
                    report.errors.append(f"{row_label}: empty required field {col!r}")

            if company:
                comp_key = normalize_prospect_slug(company)
                if comp_key in seen_companies:
                    report.errors.append(
                        f"{row_label}: duplicate Target Company (conflicts with {seen_companies[comp_key]})"
                    )
                else:
                    seen_companies[comp_key] = row_label

            email = (row.get("Recipient Email") or "").strip()
            if email:
                if not EMAIL_REGEX.match(email):
                    report.errors.append(f"{row_label}: invalid Recipient Email syntax {email!r}")
                else:
                    email_lower = email.lower()
                    if email_lower in seen_emails:
                        report.errors.append(
                            f"{row_label}: duplicate Recipient Email {email!r} "
                            f"(already used in {seen_emails[email_lower]})"
                        )
                    else:
                        seen_emails[email_lower] = row_label

                    local_part, domain = email_lower.rsplit("@", 1)
                    if local_part in BLOCKED_PRIMARY_PREFIXES:
                        report.errors.append(
                            f"{row_label}: blocked primary inbox prefix {local_part + '@'!r} ({email})"
                        )
                    if domain in KNOWN_PARKED_OR_MISMATCHED_DOMAINS:
                        report.errors.append(
                            f"{row_label}: known parked or mismatched domain {domain!r} ({email})"
                        )

            fallback_val = (row.get("Fallback URL / Handle") or "").strip()
            fallback_urls = extract_http_urls(fallback_val)
            if not fallback_urls:
                report.errors.append(
                    f"{row_label}: Fallback URL / Handle must include at least one http:// or https:// URL"
                )
            else:
                for fb_url in fallback_urls:
                    if is_bare_homepage_url(fb_url):
                        report.warnings.append(
                            f"{row_label}: Fallback URL is a bare homepage (empty or root path): {fb_url}"
                        )

            body = row.get("Email Body") or ""
            if company and body:
                expected_slug = normalize_prospect_slug(company)
                pm_matches = PLAYMAKER_URL_REGEX.findall(body)
                if not pm_matches:
                    report.errors.append(
                        f"{row_label}: Email Body must include at least one playmaker.best URL"
                    )
                for raw_url in pm_matches:
                    clean_url = raw_url.rstrip(".,;:!?")
                    parsed = urllib.parse.urlparse(clean_url)
                    params = urllib.parse.parse_qs(parsed.query)
                    utm_source = (params.get("utm_source") or [""])[0]
                    utm_medium = (params.get("utm_medium") or [""])[0]
                    utm_campaign = (params.get("utm_campaign") or [""])[0]

                    if utm_source != expected_slug:
                        report.errors.append(
                            f"{row_label}: URL {clean_url} has utm_source={utm_source!r}, "
                            f"expected {expected_slug!r}"
                        )
                    if utm_medium != "outreach_email":
                        report.errors.append(
                            f"{row_label}: URL {clean_url} has utm_medium={utm_medium!r}, "
                            "expected 'outreach_email'"
                        )
                    if utm_campaign != expected_campaign:
                        report.errors.append(
                            f"{row_label}: URL {clean_url} has utm_campaign={utm_campaign!r}, "
                            f"expected {expected_campaign!r}"
                        )
                    for pname, pval in (
                        ("utm_source", utm_source),
                        ("utm_medium", utm_medium),
                        ("utm_campaign", utm_campaign),
                    ):
                        if pval and not LOWERCASE_UTM_TOKEN_REGEX.match(pval):
                            report.errors.append(
                                f"{row_label}: {pname}={pval!r} must match /^[a-z0-9_]+$/"
                            )

                if not body.rstrip().endswith(expected_optout):
                    report.errors.append(
                        f"{row_label}: Email Body must end with exact localized opt-out footer"
                    )

    should_enforce_quotas = (
        enforce_coverage_quotas
        if enforce_coverage_quotas is not None
        else (min_en >= MIN_EN_LEADS and min_es >= MIN_ES_LEADS)
    )
    if should_enforce_quotas:
        cov = report.coverage
        if cov["football_trivia_directories"] < min_trivia_directories:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{min_trivia_directories} dedicated football trivia or daily football game "
                f"directories/hubs, found {cov['football_trivia_directories']}"
            )
        if cov["en_us_na_leads"] < min_en_us_na:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{min_en_us_na} US or North America English leads, found {cov['en_us_na_leads']}"
            )
        if cov["es_latam_leads"] < min_es_latam:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{min_es_latam} non-Spain LatAm Spanish leads, found {cov['es_latam_leads']}"
            )
        if cov["es_latam_podcasts"] < min_es_latam_podcasts:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{min_es_latam_podcasts} LatAm Spanish football podcasts, "
                f"found {cov['es_latam_podcasts']}"
            )
        country_counts = cov.get("es_latam_countries") or {}
        for country in required_es_latam_countries:
            actual = country_counts.get(country, 0)
            if actual < min_per_latam_country:
                report.errors.append(
                    "Portfolio coverage quota unmet: expected at least "
                    f"{min_per_latam_country} Spanish lead(s) in {country.title()}, found {actual}"
                )

    return report


def _is_blocked_email_domain(domain: str) -> bool:
    clean = (domain or "").strip().lower().rstrip(".")
    return any(
        clean == suffix or clean.endswith("." + suffix) for suffix in BLOCKED_EMAIL_DOMAIN_SUFFIXES
    )


def _extract_lower_headers(obj: Any) -> dict[str, str]:
    raw_headers = getattr(obj, "headers", None)
    if raw_headers is None or not hasattr(raw_headers, "items"):
        return {}
    result: dict[str, str] = {}
    try:
        items = raw_headers.items()
    except Exception:
        return {}
    for key, val in items:
        k = str(key).strip().lower()
        v = str(val).strip()
        if not k:
            continue
        if k in result and v:
            result[k] = f"{result[k]}, {v}"
        else:
            result[k] = v
    return result


def fetch_http_status(
    url: str,
    timeout: int = 10,
    max_bytes: int = 32768,
    *,
    retries: int = 2,
    backoff_seconds: float = 0.5,
) -> tuple[int | None, str, str, str | None, dict[str, str]]:
    """Returns (status_code, final_url, body_snippet, error_message, lowercased_headers)."""
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
    )
    max_attempts = max(1, retries + 1)
    for attempt in range(max_attempts):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                status = getattr(resp, "status", None) or resp.getcode()
                final_url = resp.geturl()
                headers = _extract_lower_headers(resp)
                body = resp.read(max_bytes).decode("utf-8", errors="ignore")
                return status, final_url, body, None, headers
        except urllib.error.HTTPError as exc:
            final_url = getattr(exc, "url", url) or url
            headers = _extract_lower_headers(exc)
            should_retry = 500 <= exc.code < 600 and attempt < max_attempts - 1
            body = ""
            try:
                if not should_retry and getattr(exc, "fp", None) is not None:
                    try:
                        raw = exc.read(max_bytes)
                        if isinstance(raw, bytes):
                            body = raw.decode("utf-8", errors="ignore")
                        elif isinstance(raw, str):
                            body = raw[:max_bytes]
                    except Exception:
                        body = ""
            finally:
                try:
                    exc.close()
                except Exception:
                    pass
            if should_retry:
                time.sleep(backoff_seconds * (2**attempt))
                continue
            return exc.code, final_url, body, f"HTTP {exc.code}", headers
        except Exception as exc:
            is_timeout = (
                isinstance(exc, TimeoutError)
                or isinstance(getattr(exc, "reason", None), TimeoutError)
                or "timed out" in str(exc).lower()
            )
            if is_timeout and attempt < max_attempts - 1:
                time.sleep(backoff_seconds * (2**attempt))
                continue
            return None, url, "", f"{type(exc).__name__}: {exc}", {}
    return None, url, "", "HTTP request failed", {}


def is_contact_redirect_to_homepage(original_url: str, final_url: str) -> bool:
    orig_path = _ascii_lower(urllib.parse.unquote(urllib.parse.urlparse(original_url).path)).strip(
        "/"
    )
    final_path = _ascii_lower(urllib.parse.unquote(urllib.parse.urlparse(final_url).path)).strip(
        "/"
    )
    orig_segments = [seg for seg in orig_path.split("/") if seg]
    if not orig_segments or orig_segments[-1] not in CONTACT_PATH_SEGMENTS:
        return False
    return final_path == "" or bool(_LOCALE_ROOT_REGEX.match(final_path))


def is_spotify_creators_soft_404(original_url: str, final_url: str, body: str) -> bool:
    """Detects broken Spotify for Creators podcast URLs that return HTTP 200 marketing pages."""
    orig_host = _normalize_host(urllib.parse.urlparse(original_url or "").hostname or "")
    final_host = _normalize_host(urllib.parse.urlparse(final_url or "").hostname or "")
    if orig_host not in SPOTIFY_CREATORS_HOSTS and final_host not in SPOTIFY_CREATORS_HOSTS:
        return False
    # Working podcasters/creators URLs redirect to open.spotify.com/show/...;
    # broken ones remain on creators/podcasters.spotify.com and render the generic marketing page.
    if final_host not in SPOTIFY_CREATORS_HOSTS:
        return False
    lower_body = (body or "").lower()
    return any(sig in lower_body for sig in SPOTIFY_CREATORS_SOFT_404_SIGNATURES)


def is_bare_homepage_url(url: str) -> bool:
    """Returns True when a URL has an empty or root ('/') path."""
    parsed = urllib.parse.urlparse(str(url or "").strip())
    return bool(parsed.scheme in ("http", "https") and parsed.netloc) and (
        parsed.path.strip("/") == ""
    )


def _normalize_host(host: str) -> str:
    norm = (host or "").strip().lower().rstrip(".")
    if norm.startswith("www."):
        norm = norm[4:]
    return norm


def is_cross_domain_redirect(domain: str, final_url: str) -> bool:
    """Returns True when final_url resolves to a different domain than the email domain."""
    norm_domain = _normalize_host(domain)
    final_host = _normalize_host(urllib.parse.urlparse(final_url or "").hostname or "")
    if not norm_domain or not final_host:
        return False
    return (
        final_host != norm_domain
        and not final_host.endswith("." + norm_domain)
        and not norm_domain.endswith("." + final_host)
    )


def _host_matches_domains(host: str, domains: tuple[str, ...]) -> bool:
    norm = _normalize_host(host)
    if not norm:
        return False
    return any(norm == dom or norm.endswith("." + dom) for dom in domains)


def is_social_or_platform_url(url: str) -> bool:
    """Returns True when a URL points to a social or content platform host (or subdomain)."""
    host = urllib.parse.urlparse(str(url or "").strip()).hostname or ""
    return _host_matches_domains(host, SOCIAL_PLATFORM_DOMAINS)


def detect_soft_404(url: str, body: str, *, final_url: str = "") -> str | None:
    """Detects HTTP 200 soft-404 pages on Spotify, X/Twitter, and generic HTML headings."""
    if not body:
        return None
    hosts = [
        urllib.parse.urlparse(str(candidate or "").strip()).hostname or ""
        for candidate in (url, final_url)
    ]
    normalized_body = body.lower().replace("\u2019", "'")
    if any(_host_matches_domains(h, SPOTIFY_DOMAINS) for h in hosts):
        for marker in SPOTIFY_SOFT_404_MARKERS:
            if marker in normalized_body:
                return marker
    if any(_host_matches_domains(h, X_TWITTER_DOMAINS) for h in hosts):
        for marker in X_TWITTER_SOFT_404_MARKERS:
            if marker in normalized_body:
                return marker
    for _tag, raw_heading in _TITLE_OR_H1_REGEX.findall(body):
        heading_text = _ascii_lower(html_module.unescape(_HTML_TAG_REGEX.sub(" ", raw_heading)))
        heading_text = " ".join(heading_text.split())
        if not heading_text:
            continue
        for label, pattern in GENERIC_SOFT_404_HEADING_PATTERNS:
            if pattern.search(heading_text):
                return label
    return None


def is_waf_challenge(
    status_code: int | None,
    body: str = "",
    headers: dict[str, str] | None = None,
) -> bool:
    """Distinguishes known WAF/bot-protection challenges (HTTP 403/406/429/503)."""
    if status_code not in (403, 406, 429, 503):
        return False
    lower_body = (body or "").lower()
    if any(marker in lower_body for marker in WAF_CHALLENGE_MARKERS):
        return True
    if headers:
        lower_headers = {str(k).strip().lower(): str(v).strip().lower() for k, v in headers.items()}
        if any(name in lower_headers for name in WAF_HEADER_NAMES):
            return True
        if any(k == "x-akamai" or k.startswith("x-akamai-") for k in lower_headers):
            return True
        server_val = lower_headers.get("server", "")
        if server_val and any(marker in server_val for marker in WAF_SERVER_HEADER_MARKERS):
            return True
    return False


def _decode_cfemail(hex_str: str) -> str | None:
    if not hex_str or len(hex_str) < 4 or len(hex_str) % 2 != 0:
        return None
    try:
        key = int(hex_str[:2], 16)
        decoded_bytes = bytes(int(hex_str[i : i + 2], 16) ^ key for i in range(2, len(hex_str), 2))
        return decoded_bytes.decode("utf-8", errors="ignore").strip()
    except (ValueError, OverflowError):
        return None


def _collect_emails_from_text(text: str, candidates: set[str]) -> None:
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
    for attrs, content in _STRUCTURED_SCRIPT_REGEX.findall(html):
        if not (_JSON_LD_ATTR_REGEX.search(attrs) or _NEXT_DATA_ATTR_REGEX.search(attrs)):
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
                if "@" in item or "mailto:" in item.lower():
                    normalized = html_module.unescape(item)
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

    # Decode Cloudflare data-cfemail XOR attributes before stripping tags.
    for encoded in _CFEMAIL_REGEX.findall(html):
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
        if _is_blocked_email_domain(domain):
            continue
        valid.add(email)
    return valid


def run_live_checks(
    en_rows: list[dict[str, str]],
    es_rows: list[dict[str, str]],
    report: VerificationReport,
    *,
    timeout: int = 10,
    max_workers: int = 12,
) -> VerificationReport:
    report.live_checked = True
    all_rows = [
        (f"EN row {i} ({r.get('Target Company', '')})", r) for i, r in enumerate(en_rows, 1)
    ]
    all_rows += [
        (f"ES row {i} ({r.get('Target Company', '')})", r) for i, r in enumerate(es_rows, 1)
    ]

    # 1. Collect unique email domains, fallback URLs, playmaker.best URLs, and trivia-directory leads
    domain_to_rows: dict[str, list[str]] = {}
    fallback_to_entries: dict[str, list[tuple[str, str]]] = {}
    playmaker_urls: dict[str, list[str]] = {}
    trivia_directory_targets: list[tuple[str, str | None, list[str]]] = []

    for label, row in all_rows:
        email = (row.get("Recipient Email") or "").strip().lower()
        email_domain: str | None = None
        if "@" in email:
            email_domain = email.rsplit("@", 1)[1]
            domain_to_rows.setdefault(email_domain, []).append(label)

        row_fb_urls = extract_http_urls(row.get("Fallback URL / Handle") or "")
        for fb_url in row_fb_urls:
            fallback_to_entries.setdefault(fb_url, []).append((label, email))

        if is_football_trivia_directory(row):
            non_webmail_domain = (
                email_domain
                if email_domain and email_domain not in PUBLIC_WEBMAIL_DOMAINS
                else None
            )
            non_social_fbs = [u for u in row_fb_urls if not is_social_or_platform_url(u)]
            trivia_directory_targets.append((label, non_webmail_domain, non_social_fbs))

        for raw_pm in PLAYMAKER_URL_REGEX.findall(row.get("Email Body") or ""):
            clean_pm = raw_pm.rstrip(".,;:!?")
            base_pm = clean_pm.split("?", 1)[0]
            playmaker_urls.setdefault(base_pm, []).append(label)

    # 2. Check MX records + email domain HTTP/TLS/redirect health & parking signatures
    def _check_domain(domain: str) -> tuple[str, list[str], list[str], str]:
        errs: list[str] = []
        warns: list[str] = []
        ok_body = ""
        status, exchanges = resolve_mx_records(domain, timeout=timeout)
        if status == "nxdomain":
            errs.append(f"MX NXDOMAIN for {domain}")
        elif status == "null_mx":
            errs.append(f"Null MX (0 .) for {domain}")
        elif status == "no_mx":
            errs.append(f"No MX records for {domain}")
        elif status == "error":
            errs.append(f"DNS MX lookup failed for {domain}")
        else:
            suspect = has_suspect_mx(exchanges)
            if suspect:
                errs.append(f"Suspect registrar/parking/forwarding MX {suspect!r} for {domain}")

        if domain not in PUBLIC_WEBMAIL_DOMAINS:
            https_status, https_final, body, https_err, headers = fetch_http_status(
                f"https://{domain}", timeout=timeout
            )
            http_status, final_url, fetch_err = https_status, https_final, https_err
            if https_status is None:
                http_status, final_url, body, http_err, headers = fetch_http_status(
                    f"http://{domain}", timeout=timeout
                )
                if http_status is None:
                    warns.append(
                        f"[LIVE DOMAIN HTTP] Email domain web fetch failed for {domain} "
                        f"(HTTPS: {https_err}; HTTP: {http_err})"
                    )
                else:
                    fetch_err = http_err

            if http_status is not None:
                if is_waf_challenge(http_status, body, headers):
                    warns.append(
                        f"[LIVE DOMAIN WAF] Email domain {domain} returned WAF/bot-protection HTTP {http_status}"
                    )
                elif http_status >= 400:
                    detail = fetch_err or f"HTTP {http_status}"
                    warns.append(f"[LIVE DOMAIN HTTP] Email domain {domain} returned {detail}")
                if final_url and is_cross_domain_redirect(domain, final_url):
                    warns.append(
                        f"[LIVE DOMAIN REDIRECT] Email domain {domain} redirected cross-domain to {final_url}"
                    )

            parked_sig = is_parked_html(body) if body else None
            if parked_sig:
                errs.append(f"Parked page signature {parked_sig!r} on domain {domain}")
            elif http_status == 200 and body:
                ok_body = body
        return domain, errs, warns, ok_body

    domain_ok_bodies: dict[str, str] = {}
    report.mx_checked = len(domain_to_rows)
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for domain, errs, warns, ok_body in pool.map(_check_domain, sorted(domain_to_rows)):
            if ok_body:
                domain_ok_bodies[domain] = ok_body
            rows_str = ", ".join(domain_to_rows[domain][:3])
            for err in errs:
                report.errors.append(f"[LIVE MX/WEB] {err} (used by {rows_str})")
            for warn in warns:
                report.warnings.append(f"{warn} (used by {rows_str})")

    # 3. Check fallback URLs + extract published contact-page emails
    def _check_fallback(url: str) -> tuple[str, list[str], list[str], str]:
        errs: list[str] = []
        warns: list[str] = []
        ok_body = ""
        status, final_url, body, err_msg, headers = fetch_http_status(
            url, timeout=timeout, max_bytes=524288
        )
        if status is None:
            errs.append(f"Fallback URL unreachable ({err_msg}): {url}")
        elif is_waf_challenge(status, body, headers):
            warns.append(
                f"[LIVE FALLBACK WAF] Fallback URL returned WAF/bot-protection HTTP {status}: {url}"
            )
        elif status >= 400:
            errs.append(f"Fallback URL returned HTTP {status}: {url}")
        elif is_contact_redirect_to_homepage(url, final_url):
            errs.append(f"Fallback /contact URL redirects to bare homepage: {url} -> {final_url}")
        elif is_spotify_creators_soft_404(url, final_url, body):
            errs.append(
                f"Fallback URL is a broken Spotify for Creators soft-404 marketing page: {url} -> {final_url}"
            )
        else:
            parked_sig = is_parked_html(body) if body else None
            soft_404_marker = (
                detect_soft_404(url, body, final_url=final_url) if status == 200 else None
            )
            if parked_sig:
                errs.append(f"Fallback URL shows parked page signature {parked_sig!r}: {url}")
            elif soft_404_marker:
                errs.append(f"Fallback URL returned HTTP 200 soft-404 ({soft_404_marker!r}): {url}")
            else:
                if status == 200 and body:
                    ok_body = body
                if (
                    not is_bare_homepage_url(url)
                    and not is_social_or_platform_url(url)
                    and not is_social_or_platform_url(final_url)
                ):
                    published_emails = extract_emails_from_html(body)
                    for label, expected_email in fallback_to_entries[url]:
                        if expected_email and expected_email not in published_emails:
                            if published_emails:
                                sample = ", ".join(sorted(published_emails)[:5])
                                warns.append(
                                    f"[LIVE FALLBACK EMAIL] {label}: Recipient Email {expected_email!r} "
                                    f"not found on contact page {url} (published: {sample})"
                                )
                            else:
                                warns.append(
                                    f"[LIVE FALLBACK EMAIL] {label}: Recipient Email {expected_email!r} "
                                    f"not found on contact page {url} (no emails extracted; may be JS-rendered)"
                                )
        return url, errs, warns, ok_body

    fallback_ok_bodies: dict[str, str] = {}
    report.fallback_urls_checked = len(fallback_to_entries)
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for url, errs, warns, ok_body in pool.map(_check_fallback, sorted(fallback_to_entries)):
            if ok_body:
                fallback_ok_bodies[url] = ok_body
            rows_str = ", ".join(label for label, _ in fallback_to_entries[url][:3])
            for err in errs:
                report.errors.append(f"[LIVE FALLBACK] {err} (used by {rows_str})")
            for warn in warns:
                if warn.startswith("[LIVE FALLBACK EMAIL]"):
                    report.warnings.append(warn)
                else:
                    report.warnings.append(f"{warn} (used by {rows_str})")

    for label, email_domain, non_social_fbs in trivia_directory_targets:
        fetched_bodies: list[str] = []
        for fb_url in non_social_fbs:
            if fb_url in fallback_ok_bodies:
                fetched_bodies.append(fallback_ok_bodies[fb_url])
        if email_domain and email_domain in domain_ok_bodies:
            fetched_bodies.append(domain_ok_bodies[email_domain])
        if fetched_bodies and not any(has_football_trivia_page_signals(b) for b in fetched_bodies):
            report.warnings.append(
                f"[LIVE TRIVIA RELEVANCE] {label}: fetched page content lacks football and trivia/game terms"
            )

    # 4. Check playmaker.best URLs return HTTP 200
    def _check_playmaker(url: str) -> tuple[str, list[str]]:
        errs: list[str] = []
        status, _final, _body, err_msg, _headers = fetch_http_status(url, timeout=timeout)
        if status != 200:
            detail = err_msg or f"HTTP {status}"
            errs.append(f"playmaker.best URL did not return HTTP 200 ({detail}): {url}")
        return url, errs

    report.playmaker_urls_checked = len(playmaker_urls)
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for url, errs in pool.map(_check_playmaker, sorted(playmaker_urls)):
            for err in errs:
                report.errors.append(f"[LIVE PLAYMAKER] {err}")

    return report


def verify_files(
    en_csv: pathlib.Path = DEFAULT_EN_CSV,
    es_csv: pathlib.Path = DEFAULT_ES_CSV,
    *,
    live: bool = False,
    min_en: int = MIN_EN_LEADS,
    min_es: int = MIN_ES_LEADS,
    min_trivia_directories: int = MIN_FOOTBALL_TRIVIA_DIRECTORIES,
    min_en_us_na: int = MIN_EN_US_NA_LEADS,
    min_es_latam: int = MIN_ES_LATAM_LEADS,
    min_es_latam_podcasts: int = MIN_ES_LATAM_PODCASTS,
    min_per_latam_country: int = MIN_ES_LEADS_PER_LATAM_COUNTRY,
    timeout: int = 10,
) -> VerificationReport:
    en_fields, en_rows = load_csv_rows(en_csv)
    es_fields, es_rows = load_csv_rows(es_csv)
    report = validate_offline_rows(
        en_rows,
        es_rows,
        en_fieldnames=en_fields,
        es_fieldnames=es_fields,
        min_en=min_en,
        min_es=min_es,
        min_trivia_directories=min_trivia_directories,
        min_en_us_na=min_en_us_na,
        min_es_latam=min_es_latam,
        min_es_latam_podcasts=min_es_latam_podcasts,
        min_per_latam_country=min_per_latam_country,
    )
    if live:
        run_live_checks(en_rows, es_rows, report, timeout=timeout)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify bilingual Playmaker outreach lead CSV hygiene (offline CI or --live)."
    )
    parser.add_argument("--en-csv", type=pathlib.Path, default=DEFAULT_EN_CSV)
    parser.add_argument("--es-csv", type=pathlib.Path, default=DEFAULT_ES_CSV)
    parser.add_argument("--min-en", type=int, default=MIN_EN_LEADS)
    parser.add_argument("--min-es", type=int, default=MIN_ES_LEADS)
    parser.add_argument("--min-trivia", type=int, default=MIN_FOOTBALL_TRIVIA_DIRECTORIES)
    parser.add_argument("--min-en-us-na", type=int, default=MIN_EN_US_NA_LEADS)
    parser.add_argument("--min-es-latam", type=int, default=MIN_ES_LATAM_LEADS)
    parser.add_argument("--min-es-latam-podcasts", type=int, default=MIN_ES_LATAM_PODCASTS)
    parser.add_argument("--min-per-latam-country", type=int, default=MIN_ES_LEADS_PER_LATAM_COUNTRY)
    parser.add_argument(
        "--live",
        action="store_true",
        help="Perform live DNS MX, domain parking, fallback URL, and playmaker.best HTTP checks.",
    )
    parser.add_argument("--timeout", type=int, default=10)
    parser.add_argument("--json", action="store_true", help="Emit JSON summary to stdout.")
    args = parser.parse_args(argv)

    report = verify_files(
        args.en_csv,
        args.es_csv,
        live=args.live,
        min_en=args.min_en,
        min_es=args.min_es,
        min_trivia_directories=args.min_trivia,
        min_en_us_na=args.min_en_us_na,
        min_es_latam=args.min_es_latam,
        min_es_latam_podcasts=args.min_es_latam_podcasts,
        min_per_latam_country=args.min_per_latam_country,
        timeout=args.timeout,
    )

    if args.json:
        print(json.dumps(report.to_dict(), indent=2, ensure_ascii=False))
    else:
        mode = "LIVE + OFFLINE" if args.live else "OFFLINE"
        cov = report.coverage
        latam_str = ", ".join(
            f"{c.title()}={cnt}" for c, cnt in (cov.get("es_latam_countries") or {}).items()
        )
        print(
            f"=== Outreach Leads Hygiene Check ({mode}) ===\n"
            f"  English leads: {report.en_count} (min {args.min_en})\n"
            f"  Spanish leads: {report.es_count} (min {args.min_es})\n"
            f"  Total leads:   {report.en_count + report.es_count}\n"
            f"  Coverage:      trivia_dirs={cov.get('football_trivia_directories', 0)} (min {args.min_trivia}), "
            f"en_us_na={cov.get('en_us_na_leads', 0)} (min {args.min_en_us_na}), "
            f"es_latam={cov.get('es_latam_leads', 0)} (min {args.min_es_latam}), "
            f"es_latam_podcasts={cov.get('es_latam_podcasts', 0)} (min {args.min_es_latam_podcasts})\n"
            f"  LatAm markets: {latam_str} (min {args.min_per_latam_country}/country)"
        )
        if args.live:
            print(
                f"  Live checks:   {report.mx_checked} email domains, "
                f"{report.fallback_urls_checked} fallback URLs, "
                f"{report.playmaker_urls_checked} playmaker.best paths"
            )
        if report.warnings:
            print(f"\n⚠️  Found {len(report.warnings)} warning(s):")
            for warn in report.warnings:
                print(f"  - {warn}")
        if report.errors:
            print(f"\n❌ Found {len(report.errors)} error(s):")
            for err in report.errors:
                print(f"  - {err}")
        else:
            print("\n✅ All outreach lead hygiene checks passed!")

    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

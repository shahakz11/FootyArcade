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
import datetime
import email.utils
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
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

_SCRIPTS_DIR = str(pathlib.Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from outreach_domain_checks import (
    BLOCKED_EMAIL_DOMAIN_SUFFIXES as BLOCKED_EMAIL_DOMAIN_SUFFIXES,
    DOH_RESOLVE_URL as DOH_RESOLVE_URL,
    EMAIL_REGEX as EMAIL_REGEX,
    HTML_EMAIL_DOMAIN_REGEX as HTML_EMAIL_DOMAIN_REGEX,
    HTML_EMAIL_LOCAL_REGEX as HTML_EMAIL_LOCAL_REGEX,
    JSON_UNICODE_ESCAPE_REGEX as JSON_UNICODE_ESCAPE_REGEX,
    MAILTO_REGEX as MAILTO_REGEX,
    NON_EMAIL_ASSET_EXTENSIONS as NON_EMAIL_ASSET_EXTENSIONS,
    PARKING_HTML_SIGNATURES as PARKING_HTML_SIGNATURES,
    REDIRECT_STATUS_CODES as REDIRECT_STATUS_CODES,
    SCRIPT_STYLE_BLOCK_REGEX as SCRIPT_STYLE_BLOCK_REGEX,
    SUSPECT_MX_PATTERNS as SUSPECT_MX_PATTERNS,
    USER_AGENT as USER_AGENT,
    _CFEMAIL_REGEX as _CFEMAIL_REGEX,
    _JSON_LD_ATTR_REGEX as _JSON_LD_ATTR_REGEX,
    _NEXT_DATA_ATTR_REGEX as _NEXT_DATA_ATTR_REGEX,
    _STRUCTURED_SCRIPT_REGEX as _STRUCTURED_SCRIPT_REGEX,
    _collect_emails_from_text as _collect_emails_from_text,
    _decode_cfemail as _decode_cfemail,
    _extract_structured_script_emails as _extract_structured_script_emails,
    _is_public_ip as _is_public_ip,
    _NoRedirectHandler as _NoRedirectHandler,
    _resolves_to_public_ips as _default_resolves_to_public_ips,
    _resolves_to_public_ips as _resolves_to_public_ips,
    classify_host_dns as classify_host_dns,
    extract_emails_from_html as extract_emails_from_html,
    find_parked_html_signature as is_parked_html,
    has_suspect_mx as has_suspect_mx,
    is_blocked_email_domain as is_blocked_email_domain,
    parse_public_http_url as parse_public_http_url,
    query_dig_mx_records as query_dig_mx_records,
    query_doh_mx_records as query_doh_mx_records,
    resolve_mx_records as resolve_mx_records,
    validate_and_normalize_domain as validate_and_normalize_domain,
)

MAX_REDIRECT_HOPS = 5

_is_blocked_email_domain = is_blocked_email_domain

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_EN_CSV = REPO_ROOT / "outreach_english_leads.csv"
DEFAULT_ES_CSV = REPO_ROOT / "outreach_spanish_leads.csv"
DEFAULT_PT_CSV = REPO_ROOT / "outreach_portuguese_leads.csv"

MIN_EN_LEADS = 50
MIN_ES_LEADS = 50
MIN_PT_LEADS = 25
MIN_FOOTBALL_TRIVIA_DIRECTORIES = 2
MIN_EN_FOOTBALL_TRIVIA_DIRECTORIES = 2
MIN_ES_FOOTBALL_TRIVIA_DIRECTORIES = 2
MIN_PT_FOOTBALL_TRIVIA_DIRECTORIES = 2
MIN_EN_US_NA_LEADS = 10
MIN_ES_LATAM_LEADS = 24
MIN_ES_LATAM_PODCASTS = 4
MIN_ES_LATAM_FANTASY_LEADS = 3
MIN_PT_PORTUGAL_LEADS = 4
MIN_PT_PODCAST_OR_CREATOR_LEADS = 4
MIN_PT_FANTASY_LEADS = 3
MIN_PT_HUB_LINKS = 3
MIN_EN_CLUB_HUB_LINKS = 1
MIN_ES_CLUB_HUB_LINKS = 1
MIN_EN_NATION_HUB_LINKS = 1
MIN_ES_NATION_HUB_LINKS = 1
MIN_EN_EUROPA_LEAGUE_HUB_LINKS = 1
MIN_ES_EUROPA_LEAGUE_HUB_LINKS = 1
MIN_ES_COPA_LIBERTADORES_HUB_LINKS = 1
MIN_EN_AWARDS_HUB_LINKS = 1
MIN_ES_AWARDS_HUB_LINKS = 1
MAX_EN_GENERIC_GAMING_BLOGS = 8
REQUIRED_ES_LATAM_COUNTRIES = ("argentina", "mexico", "colombia", "peru", "chile")
MIN_ES_LEADS_PER_LATAM_COUNTRY = 2
DEFAULT_FEED_STALENESS_DAYS = 180
ITUNES_LOOKUP_URL = "https://itunes.apple.com/lookup"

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
OUTREACH_OPTOUT_PT = (
    "Se preferir não receber mais e-mails nossos, basta responder com "
    '"cancelar" ou "descadastrar" e removeremos seu endereço imediatamente.'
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
        "cartolafcdicas.com",
    }
)

KNOWN_HARD_BOUNCED_EMAILS = frozenset(
    {
        "show@stak.london",
        "arseblog@arseblog.com",
        "football.weekly@theguardian.com",
        "info@meninblazers.com",
        "editorial@fourfourtwo.com",
        "playfutbol@prisa.com",
        "radioestadio@ondacero.es",
        "radiomarca@marca.com",
        "redaccion@ole.com.ar",
        "contacto@movistarplus.es",
        "contacto@ecosdelbalon.com",
        "contacto@comuniazo.com",
        "contacto@mediotiempo.com",
        "contacto@vandal.net",
        "cartas.hobbyconsolas@henneomagazines.com",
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

ROLE_OR_EDITORIAL_EMAIL_PREFIXES = frozenset(
    {
        "partners",
        "partner",
        "partnerships",
        "parcerias",
        "editorial",
        "editor",
        "editors",
        "redaccion",
        "redacao",
        "contact",
        "contacto",
        "contato",
        "press",
        "prensa",
        "imprensa",
        "media",
        "collab",
        "colaboraciones",
        "publicidad",
        "publicidade",
        "advertise",
        "advertising",
        "sales",
        "commercial",
        "comercial",
        "business",
        "hello",
        "hola",
        "ola",
        "info",
        "team",
        "equipo",
        "equipe",
        "news",
        "newsroom",
        "newsdesk",
        "noticias",
        "sport",
        "sports",
        "deportes",
        "esportes",
        "football",
        "futbol",
        "futebol",
        "soccer",
        "podcast",
        "podcasts",
        "show",
        "radio",
        "video",
        "studio",
        "digital",
        "content",
        "contenido",
        "marketing",
        "growth",
        "community",
        "comunidad",
        "comunidade",
        "letters",
        "cartas",
        "tips",
        "pitches",
        "submissions",
        "mail",
        "office",
        "desk",
        "general",
        "enquiries",
        "inquiries",
        "consultas",
        "feedback",
        "pr",
        "ads",
        "sponsorship",
        "sponsorships",
        "patrocinios",
        "web",
        "online",
        "social",
        "newsletter",
        "newsletters",
        "trivia",
        "games",
        "juegos",
        "jogos",
    }
)

PERSONAL_STAFF_LOCAL_PART_REGEX = re.compile(r"^[a-z]+[._][a-z]{2,}(?:[._][a-z]{2,})?$")


def is_likely_personal_staff_email(email: str) -> bool:
    """Return True when an email looks like a personal staff address on a non-webmail domain.

    Flags ``first.last@domain`` or ``first_last@domain`` local parts whose segments do not
    match known role, editorial, or department prefixes.
    """
    normalized = (email or "").strip().lower()
    if "@" not in normalized:
        return False
    local_part, domain = normalized.rsplit("@", 1)
    if domain in PUBLIC_WEBMAIL_DOMAINS:
        return False
    if not PERSONAL_STAFF_LOCAL_PART_REGEX.match(local_part):
        return False
    parts = re.split(r"[._]+", local_part)
    return not any(part in ROLE_OR_EDITORIAL_EMAIL_PREFIXES for part in parts)


CONTACT_PATH_SEGMENTS = frozenset(
    {
        "contact",
        "contacto",
        "contactos",
        "contato",
        "contact-us",
        "contactus",
        "contactanos",
        "contactenos",
        "fale-conosco",
        "about",
        "about-us",
        "aboutus",
        "acerca",
        "acerca-de",
        "quienes-somos",
        "nosotros",
        "sobre",
        "sobre-nosotros",
        "equipo",
        "redaccion",
        "redacao",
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

_TITLE_OR_H1_REGEX = re.compile(r"<(title|h1)\b[^>]*>(.*?)</\1\s*>", re.IGNORECASE | re.DOTALL)
_HTML_TAG_REGEX = re.compile(r"<[^>]+>")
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
        "x-amzn-waf-action",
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
    ("pagina nao encontrada", re.compile(r"\bpagina\s+nao\s+encontrada\b")),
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


@dataclass
class VerificationReport:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    en_count: int = 0
    es_count: int = 0
    pt_count: int = 0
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
            "pt_count": self.pt_count,
            "total_count": self.en_count + self.es_count + self.pt_count,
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


_FOOTBALL_TERM_RE = re.compile(r"\b(football|soccer|futbol|futebol|footy)\b")
_TRIVIA_TERM_RE = re.compile(
    r"\b(trivia|quiz|grid|daily\s+football\s+game|juegos\s+diarios\s+de\s+futbol|juegos\s+de\s+futbol|jogos\s+diarios\s+de\s+futebol|jogos\s+de\s+futebol)\b"
)
_TRIVIA_DOMAIN_SIGNAL_RE = re.compile(
    r"(football|soccer|futbol|futebol|footy|trivia|quiz|kwizz|grid|game|juego|jogo|play)"
)
_LIVE_TRIVIA_GAME_TERM_RE = re.compile(
    r"\b(trivia|quiz|quizzes|grid|game|games|juego|juegos|jogo|jogos|puzzle|puzzles)\b"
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
_ES_FANTASY_TERM_RE = re.compile(r"\b(fantasy|prode|gran\s+dt)\b")
_PT_PORTUGAL_RE = re.compile(
    r"(\bportugal\b|\bportugues[a]?\b|\bprimeira\s+liga\b|\bliga\s+portugal\b|\.pt(?:/|\b))"
)
_PT_PODCAST_OR_CREATOR_RE = re.compile(
    r"(\bpodcast\b|\byoutube\b|\byoutuber\b|\bcriador(?:es)?\b|\bcanal\b)"
)
_PT_FANTASY_TERM_RE = re.compile(r"\b(cartola|fantasy|bolao)\b")
_EN_FOOTBALL_SIGNAL_RE = re.compile(
    r"\b(football|soccer|futbol|footy|fpl|mls|usmnt|nwsl|usl|premier\s+league)\b"
)
_EN_GENERIC_GAMING_BLOG_RE = re.compile(
    r"\b(wordle|daily\s+trivia|daily\s+game|daily\s+games|puzzle|browser\s+directory|indie\s+media|quiz\s+platform)\b"
)
STALE_PRE_WC2026_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("ahead of World Cup 2026", re.compile(r"\bahead\s+of\s+(?:the\s+)?world\s+cup\s+2026\b")),
    ("road to World Cup 2026", re.compile(r"\broad\s+to\s+(?:the\s+)?world\s+cup\s+2026\b")),
    (
        "buildup to World Cup 2026",
        re.compile(r"\bbuild-?up\s+to\s+(?:the\s+)?world\s+cup\s+2026\b"),
    ),
    (
        "countdown to World Cup 2026",
        re.compile(r"\bcountdown\s+to\s+(?:the\s+)?world\s+cup\s+2026\b"),
    ),
    ("before World Cup 2026", re.compile(r"\bbefore\s+(?:the\s+)?world\s+cup\s+2026\b")),
    ("World Cup 2026", re.compile(r"\b(?:world\s+cup\s+2026|2026\s+world\s+cup)\b")),
    ("rumbo al Mundial 2026", re.compile(r"\brumbo\s+al\s+mundial\s+(?:de\s+)?2026\b")),
    ("camino al Mundial 2026", re.compile(r"\bcamino\s+al\s+mundial\s+(?:de\s+)?2026\b")),
    ("hacia el Mundial 2026", re.compile(r"\bhacia\s+el\s+mundial\s+(?:de\s+)?2026\b")),
    ("de cara al Mundial 2026", re.compile(r"\bde\s+cara\s+al\s+mundial\s+(?:de\s+)?2026\b")),
    ("antes del Mundial 2026", re.compile(r"\bantes\s+del\s+mundial\s+(?:de\s+)?2026\b")),
    ("Mundial 2026", re.compile(r"\bmundial\s+(?:de\s+)?2026\b")),
    (
        "rumo a Copa do Mundo 2026",
        re.compile(r"\brumo\s+a\s+copa\s+do\s+mundo\s+(?:de\s+)?2026\b"),
    ),
    (
        "caminho para a Copa do Mundo 2026",
        re.compile(r"\bcaminho\s+(?:para\s+a|da)\s+copa\s+do\s+mundo\s+(?:de\s+)?2026\b"),
    ),
    (
        "antes da Copa do Mundo 2026",
        re.compile(r"\bantes\s+da\s+copa\s+do\s+mundo\s+(?:de\s+)?2026\b"),
    ),
    ("Copa do Mundo 2026", re.compile(r"\bcopa\s+do\s+mundo\s+(?:de\s+)?2026\b")),
)
_APPLE_PODCAST_ID_RE = re.compile(r"/id(\d+)(?:[/?#]|$)", re.IGNORECASE)
_RSS_LINK_TAG_RE = re.compile(
    r"""<link\b[^>]*\brel\s*=\s*["'][^"']*\balternate\b[^"']*["'][^>]*>""",
    re.IGNORECASE,
)
_RSS_TYPE_ATTR_RE = re.compile(
    r"""\btype\s*=\s*["']application/(?:rss|atom)\+xml["']""",
    re.IGNORECASE,
)
_HREF_ATTR_RE = re.compile(r"""\bhref\s*=\s*["']([^"']+)["']""", re.IGNORECASE)
_ITUNES_EMAIL_RE = re.compile(
    r"<itunes:email\b[^>]*>(.*?)</itunes:email>", re.IGNORECASE | re.DOTALL
)
_CDATA_RE = re.compile(r"<!\[CDATA\[(.*?)\]\]>", re.DOTALL)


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


def is_es_latam_fantasy_lead(row: dict[str, str]) -> bool:
    """Returns True if a Spanish lead is a LatAm fantasy football or prode platform/community."""
    if not is_es_latam_lead(row):
        return False
    company_and_cat = _ascii_lower(f"{row.get('Target Company', '')} {row.get('Category', '')}")
    return bool(_ES_FANTASY_TERM_RE.search(company_and_cat))


def is_pt_portugal_lead(row: dict[str, str]) -> bool:
    """Returns True if a Portuguese lead targets Portugal football audiences."""
    meta = _ascii_lower(
        f"{row.get('Target Company', '')} {row.get('Category', '')} "
        f"{row.get('Recipient Email', '')} {row.get('Fallback URL / Handle', '')}"
    )
    return bool(_PT_PORTUGAL_RE.search(meta))


def is_pt_podcast_or_creator_lead(row: dict[str, str]) -> bool:
    """Returns True if a Portuguese lead is a football podcast or YouTube/video creator."""
    company_and_cat = _ascii_lower(f"{row.get('Target Company', '')} {row.get('Category', '')}")
    return bool(_PT_PODCAST_OR_CREATOR_RE.search(company_and_cat))


def is_pt_fantasy_lead(row: dict[str, str]) -> bool:
    """Returns True if a Portuguese lead is a Cartola FC or fantasy football platform/community."""
    company_and_cat = _ascii_lower(f"{row.get('Target Company', '')} {row.get('Category', '')}")
    return bool(_PT_FANTASY_TERM_RE.search(company_and_cat))


def is_en_generic_gaming_blog(row: dict[str, str]) -> bool:
    """Returns True if an English lead is a generic Wordle/puzzle/gaming blog (not football-specific)."""
    if is_football_trivia_directory(row):
        return False
    company_and_cat = _ascii_lower(f"{row.get('Target Company', '')} {row.get('Category', '')}")
    if _EN_FOOTBALL_SIGNAL_RE.search(company_and_cat):
        return False
    cat = _ascii_lower(row.get("Category", ""))
    return bool(_EN_GENERIC_GAMING_BLOG_RE.search(cat))


def find_stale_pre_wc2026_phrase(row: dict[str, str]) -> str | None:
    """Returns the first stale pre-World Cup 2026 phrase found in a lead's Subject, Category, or Email Body."""
    combined = _ascii_lower(
        f"{row.get('Subject', '')}\n{row.get('Category', '')}\n{row.get('Email Body', '')}"
    )
    for label, pattern in STALE_PRE_WC2026_PATTERNS:
        if pattern.search(combined):
            return label
    return None


def _has_playmaker_path_prefix(row: dict[str, str], prefixes: tuple[str, ...]) -> bool:
    """Returns True if Email Body contains a playmaker.best URL whose path starts with any prefix."""
    body = row.get("Email Body") or ""
    for raw_url in PLAYMAKER_URL_REGEX.findall(body):
        clean_url = raw_url.rstrip(".,;:!?")
        path = (urllib.parse.urlparse(clean_url).path or "").lower()
        if any(path.startswith(prefix) for prefix in prefixes):
            return True
    return False


def compute_portfolio_coverage(
    en_rows: list[dict[str, str]],
    es_rows: list[dict[str, str]],
    pt_rows: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Computes deterministic offline category and regional portfolio coverage metrics."""
    pt_list = pt_rows or []
    en_trivia_count = sum(1 for row in en_rows if is_football_trivia_directory(row))
    es_trivia_count = sum(1 for row in es_rows if is_football_trivia_directory(row))
    pt_trivia_count = sum(1 for row in pt_list if is_football_trivia_directory(row))
    trivia_count = en_trivia_count + es_trivia_count + pt_trivia_count
    en_us_na_count = sum(1 for row in en_rows if is_en_us_na_lead(row))
    en_generic_gaming_count = sum(1 for row in en_rows if is_en_generic_gaming_blog(row))
    en_club_hub_links = sum(1 for row in en_rows if _has_playmaker_path_prefix(row, ("/clubs/",)))
    es_club_hub_links = sum(
        1 for row in es_rows if _has_playmaker_path_prefix(row, ("/es/clubes/",))
    )
    en_nation_hub_links = sum(
        1 for row in en_rows if _has_playmaker_path_prefix(row, ("/nations/",))
    )
    es_nation_hub_links = sum(
        1 for row in es_rows if _has_playmaker_path_prefix(row, ("/es/selecciones/",))
    )
    en_europa_league_hub_links = sum(
        1 for row in en_rows if _has_playmaker_path_prefix(row, ("/leagues/europa-league/",))
    )
    es_europa_league_hub_links = sum(
        1 for row in es_rows if _has_playmaker_path_prefix(row, ("/es/ligas/europa-league/",))
    )
    es_copa_libertadores_hub_links = sum(
        1 for row in es_rows if _has_playmaker_path_prefix(row, ("/es/ligas/copa-libertadores/",))
    )
    en_awards_hub_links = sum(
        1 for row in en_rows if _has_playmaker_path_prefix(row, ("/awards/",))
    )
    es_awards_hub_links = sum(
        1 for row in es_rows if _has_playmaker_path_prefix(row, ("/es/premios/",))
    )
    pt_hub_links = sum(
        1
        for row in pt_list
        if _has_playmaker_path_prefix(row, ("/pt/ligas/", "/pt/clubes/", "/pt/selecoes/"))
    )
    pt_portugal_count = sum(1 for row in pt_list if is_pt_portugal_lead(row))
    pt_podcast_or_creator_count = sum(1 for row in pt_list if is_pt_podcast_or_creator_lead(row))
    pt_fantasy_count = sum(1 for row in pt_list if is_pt_fantasy_lead(row))
    es_latam_count = 0
    es_latam_podcasts = 0
    es_latam_fantasy = 0
    country_counts: dict[str, int] = {c: 0 for c in REQUIRED_ES_LATAM_COUNTRIES}

    for row in es_rows:
        if is_es_latam_lead(row):
            es_latam_count += 1
            if is_es_podcast_lead(row):
                es_latam_podcasts += 1
            if is_es_latam_fantasy_lead(row):
                es_latam_fantasy += 1
        for country in detect_es_latam_countries(row):
            if country in country_counts:
                country_counts[country] += 1

    return {
        "football_trivia_directories": trivia_count,
        "en_football_trivia_directories": en_trivia_count,
        "es_football_trivia_directories": es_trivia_count,
        "pt_football_trivia_directories": pt_trivia_count,
        "en_us_na_leads": en_us_na_count,
        "en_generic_gaming_blogs": en_generic_gaming_count,
        "en_club_hub_links": en_club_hub_links,
        "es_club_hub_links": es_club_hub_links,
        "en_nation_hub_links": en_nation_hub_links,
        "es_nation_hub_links": es_nation_hub_links,
        "en_europa_league_hub_links": en_europa_league_hub_links,
        "es_europa_league_hub_links": es_europa_league_hub_links,
        "es_copa_libertadores_hub_links": es_copa_libertadores_hub_links,
        "en_awards_hub_links": en_awards_hub_links,
        "es_awards_hub_links": es_awards_hub_links,
        "pt_hub_links": pt_hub_links,
        "pt_portugal_leads": pt_portugal_count,
        "pt_podcast_or_creator_leads": pt_podcast_or_creator_count,
        "pt_fantasy_leads": pt_fantasy_count,
        "es_latam_leads": es_latam_count,
        "es_latam_podcasts": es_latam_podcasts,
        "es_latam_fantasy_leads": es_latam_fantasy,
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
    pt_rows: list[dict[str, str]] | None = None,
    en_fieldnames: list[str] | None = None,
    es_fieldnames: list[str] | None = None,
    pt_fieldnames: list[str] | None = None,
    min_en: int = MIN_EN_LEADS,
    min_es: int = MIN_ES_LEADS,
    min_pt: int = 0,
    enforce_coverage_quotas: bool | None = None,
    min_trivia_directories: int = MIN_FOOTBALL_TRIVIA_DIRECTORIES,
    min_en_trivia_directories: int | None = None,
    min_es_trivia_directories: int | None = None,
    min_pt_trivia_directories: int | None = None,
    min_en_us_na: int = MIN_EN_US_NA_LEADS,
    min_es_latam: int = MIN_ES_LATAM_LEADS,
    min_es_latam_podcasts: int = MIN_ES_LATAM_PODCASTS,
    min_es_latam_fantasy: int | None = None,
    min_pt_portugal: int | None = None,
    min_pt_podcasts_or_creators: int | None = None,
    min_pt_fantasy: int | None = None,
    min_pt_hubs: int | None = None,
    min_en_club_hubs: int | None = None,
    min_es_club_hubs: int | None = None,
    min_en_nation_hubs: int | None = None,
    min_es_nation_hubs: int | None = None,
    min_en_europa_league_hubs: int | None = None,
    min_es_europa_league_hubs: int | None = None,
    min_es_copa_libertadores_hubs: int | None = None,
    min_en_awards_hubs: int | None = None,
    min_es_awards_hubs: int | None = None,
    max_en_generic_gaming_blogs: int | None = None,
    required_es_latam_countries: tuple[str, ...] = REQUIRED_ES_LATAM_COUNTRIES,
    min_per_latam_country: int = MIN_ES_LEADS_PER_LATAM_COUNTRY,
) -> VerificationReport:
    pt_list = pt_rows if pt_rows is not None else []
    report = VerificationReport(
        en_count=len(en_rows),
        es_count=len(es_rows),
        pt_count=len(pt_list),
        coverage=compute_portfolio_coverage(en_rows, es_rows, pt_list),
    )

    for label, fnames in (
        ("EN CSV", en_fieldnames),
        ("ES CSV", es_fieldnames),
        ("PT CSV", pt_fieldnames),
    ):
        if fnames is not None:
            missing = [col for col in REQUIRED_COLUMNS if col not in fnames]
            if missing:
                report.errors.append(f"{label}: missing required columns: {', '.join(missing)}")

    if len(en_rows) < min_en:
        report.errors.append(f"EN CSV: expected at least {min_en} leads, found {len(en_rows)}")
    if len(es_rows) < min_es:
        report.errors.append(f"ES CSV: expected at least {min_es} leads, found {len(es_rows)}")
    if pt_rows is not None and len(pt_list) < min_pt:
        report.errors.append(f"PT CSV: expected at least {min_pt} leads, found {len(pt_list)}")

    seen_emails: dict[str, str] = {}
    seen_companies: dict[str, str] = {}

    datasets: list[tuple[str, list[dict[str, str]], str, str]] = [
        ("EN", en_rows, "partner_outreach_en", OUTREACH_OPTOUT_EN),
        ("ES", es_rows, "partner_outreach_es", OUTREACH_OPTOUT_ES),
    ]
    if pt_rows is not None:
        datasets.append(("PT", pt_list, "partner_outreach_pt", OUTREACH_OPTOUT_PT))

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
                    if status == "READY" and email_lower in KNOWN_HARD_BOUNCED_EMAILS:
                        report.errors.append(
                            f"{row_label}: known hard-bounced email {email!r} cannot be READY "
                            "(demote to NEEDS_FALLBACK or replace email)"
                        )
                    if status == "READY" and is_likely_personal_staff_email(email_lower):
                        report.warnings.append(
                            f"{row_label}: Recipient Email {email!r} looks like a personal staff "
                            f"address on non-webmail domain {domain!r}; prefer a public "
                            "role/editorial inbox"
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
                    if utm_medium != "email":
                        report.errors.append(
                            f"{row_label}: URL {clean_url} has utm_medium={utm_medium!r}, "
                            "expected 'email'"
                        )
                    if utm_campaign != expected_campaign:
                        report.errors.append(
                            f"{row_label}: URL {clean_url} has utm_campaign={utm_campaign!r}, "
                            f"expected {expected_campaign!r}"
                        )
                    if lang == "PT" and not (parsed.path or "").startswith("/pt/"):
                        report.errors.append(
                            f"{row_label}: PT URL {clean_url} must target a /pt/ route"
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

            if status == "READY":
                stale_wc_phrase = find_stale_pre_wc2026_phrase(row)
                if stale_wc_phrase:
                    report.errors.append(
                        f"{row_label}: stale pre-World Cup 2026 phrasing detected "
                        f"({stale_wc_phrase!r}); rewrite to evergreen or post-tournament copy"
                    )

    should_enforce_quotas = (
        enforce_coverage_quotas
        if enforce_coverage_quotas is not None
        else (min_en >= MIN_EN_LEADS and min_es >= MIN_ES_LEADS)
    )
    if should_enforce_quotas:
        cov = report.coverage
        eff_min_en_trivia = (
            min_en_trivia_directories
            if min_en_trivia_directories is not None
            else (MIN_EN_FOOTBALL_TRIVIA_DIRECTORIES if min_en >= MIN_EN_LEADS else 0)
        )
        eff_min_es_trivia = (
            min_es_trivia_directories
            if min_es_trivia_directories is not None
            else (MIN_ES_FOOTBALL_TRIVIA_DIRECTORIES if min_es >= MIN_ES_LEADS else 0)
        )
        eff_min_es_latam_fantasy = (
            min_es_latam_fantasy
            if min_es_latam_fantasy is not None
            else (MIN_ES_LATAM_FANTASY_LEADS if min_es >= MIN_ES_LEADS else 0)
        )
        eff_max_en_generic_gaming = (
            max_en_generic_gaming_blogs
            if max_en_generic_gaming_blogs is not None
            else MAX_EN_GENERIC_GAMING_BLOGS
        )
        eff_min_en_club_hubs = (
            min_en_club_hubs
            if min_en_club_hubs is not None
            else (MIN_EN_CLUB_HUB_LINKS if min_en >= MIN_EN_LEADS else 0)
        )
        eff_min_es_club_hubs = (
            min_es_club_hubs
            if min_es_club_hubs is not None
            else (MIN_ES_CLUB_HUB_LINKS if min_es >= MIN_ES_LEADS else 0)
        )
        eff_min_en_nation_hubs = (
            min_en_nation_hubs
            if min_en_nation_hubs is not None
            else (MIN_EN_NATION_HUB_LINKS if min_en >= MIN_EN_LEADS else 0)
        )
        eff_min_es_nation_hubs = (
            min_es_nation_hubs
            if min_es_nation_hubs is not None
            else (MIN_ES_NATION_HUB_LINKS if min_es >= MIN_ES_LEADS else 0)
        )
        eff_min_en_europa_hubs = (
            min_en_europa_league_hubs
            if min_en_europa_league_hubs is not None
            else (MIN_EN_EUROPA_LEAGUE_HUB_LINKS if min_en >= MIN_EN_LEADS else 0)
        )
        eff_min_es_europa_hubs = (
            min_es_europa_league_hubs
            if min_es_europa_league_hubs is not None
            else (MIN_ES_EUROPA_LEAGUE_HUB_LINKS if min_es >= MIN_ES_LEADS else 0)
        )
        eff_min_es_libertadores_hubs = (
            min_es_copa_libertadores_hubs
            if min_es_copa_libertadores_hubs is not None
            else (MIN_ES_COPA_LIBERTADORES_HUB_LINKS if min_es >= MIN_ES_LEADS else 0)
        )
        eff_min_en_awards_hubs = (
            min_en_awards_hubs
            if min_en_awards_hubs is not None
            else (MIN_EN_AWARDS_HUB_LINKS if min_en >= MIN_EN_LEADS else 0)
        )
        eff_min_es_awards_hubs = (
            min_es_awards_hubs
            if min_es_awards_hubs is not None
            else (MIN_ES_AWARDS_HUB_LINKS if min_es >= MIN_ES_LEADS else 0)
        )
        pt_quota_active = pt_rows is not None and min_pt >= MIN_PT_LEADS
        eff_min_pt_trivia = (
            min_pt_trivia_directories
            if min_pt_trivia_directories is not None
            else (MIN_PT_FOOTBALL_TRIVIA_DIRECTORIES if pt_quota_active else 0)
        )
        eff_min_pt_portugal = (
            min_pt_portugal
            if min_pt_portugal is not None
            else (MIN_PT_PORTUGAL_LEADS if pt_quota_active else 0)
        )
        eff_min_pt_podcasts_or_creators = (
            min_pt_podcasts_or_creators
            if min_pt_podcasts_or_creators is not None
            else (MIN_PT_PODCAST_OR_CREATOR_LEADS if pt_quota_active else 0)
        )
        eff_min_pt_fantasy = (
            min_pt_fantasy
            if min_pt_fantasy is not None
            else (MIN_PT_FANTASY_LEADS if pt_quota_active else 0)
        )
        eff_min_pt_hubs = (
            min_pt_hubs if min_pt_hubs is not None else (MIN_PT_HUB_LINKS if pt_quota_active else 0)
        )

        if cov["football_trivia_directories"] < min_trivia_directories:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{min_trivia_directories} dedicated football trivia or daily football game "
                f"directories/hubs, found {cov['football_trivia_directories']}"
            )
        if cov["en_football_trivia_directories"] < eff_min_en_trivia:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{eff_min_en_trivia} English football trivia or daily football game "
                f"directories/hubs, found {cov['en_football_trivia_directories']}"
            )
        if cov["es_football_trivia_directories"] < eff_min_es_trivia:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{eff_min_es_trivia} Spanish football trivia or daily football game "
                f"directories/hubs, found {cov['es_football_trivia_directories']}"
            )
        if cov["pt_football_trivia_directories"] < eff_min_pt_trivia:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{eff_min_pt_trivia} Portuguese football trivia or daily football game "
                f"directories/hubs, found {cov['pt_football_trivia_directories']}"
            )
        if cov["pt_portugal_leads"] < eff_min_pt_portugal:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{eff_min_pt_portugal} Portugal Portuguese leads, found {cov['pt_portugal_leads']}"
            )
        if cov["pt_podcast_or_creator_leads"] < eff_min_pt_podcasts_or_creators:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{eff_min_pt_podcasts_or_creators} Portuguese football podcasts or creators, "
                f"found {cov['pt_podcast_or_creator_leads']}"
            )
        if cov["pt_fantasy_leads"] < eff_min_pt_fantasy:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{eff_min_pt_fantasy} Portuguese Cartola or fantasy football leads, "
                f"found {cov['pt_fantasy_leads']}"
            )
        if cov["en_us_na_leads"] < min_en_us_na:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{min_en_us_na} US or North America English leads, found {cov['en_us_na_leads']}"
            )
        if cov["en_generic_gaming_blogs"] > eff_max_en_generic_gaming:
            report.errors.append(
                "Portfolio coverage quota exceeded: expected at most "
                f"{eff_max_en_generic_gaming} English generic Wordle or gaming blogs, "
                f"found {cov['en_generic_gaming_blogs']}"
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
        if cov["es_latam_fantasy_leads"] < eff_min_es_latam_fantasy:
            report.errors.append(
                "Portfolio coverage quota unmet: expected at least "
                f"{eff_min_es_latam_fantasy} LatAm Spanish fantasy football targets, "
                f"found {cov['es_latam_fantasy_leads']}"
            )
        country_counts = cov.get("es_latam_countries") or {}
        for country in required_es_latam_countries:
            actual = country_counts.get(country, 0)
            if actual < min_per_latam_country:
                report.errors.append(
                    "Portfolio coverage quota unmet: expected at least "
                    f"{min_per_latam_country} Spanish lead(s) in {country.title()}, found {actual}"
                )
        for hub_key, min_req, hub_desc in (
            ("en_club_hub_links", eff_min_en_club_hubs, "English Club Hub links (/clubs/)"),
            ("es_club_hub_links", eff_min_es_club_hubs, "Spanish Club Hub links (/es/clubes/)"),
            ("en_nation_hub_links", eff_min_en_nation_hubs, "English Nation Hub links (/nations/)"),
            (
                "es_nation_hub_links",
                eff_min_es_nation_hubs,
                "Spanish Nation Hub links (/es/selecciones/)",
            ),
            (
                "en_europa_league_hub_links",
                eff_min_en_europa_hubs,
                "English UEFA Europa League hub links (/leagues/europa-league/)",
            ),
            (
                "es_europa_league_hub_links",
                eff_min_es_europa_hubs,
                "Spanish UEFA Europa League hub links (/es/ligas/europa-league/)",
            ),
            (
                "es_copa_libertadores_hub_links",
                eff_min_es_libertadores_hubs,
                "Spanish Copa Libertadores hub links (/es/ligas/copa-libertadores/)",
            ),
            (
                "en_awards_hub_links",
                eff_min_en_awards_hubs,
                "English Awards hub links (/awards/)",
            ),
            (
                "es_awards_hub_links",
                eff_min_es_awards_hubs,
                "Spanish Awards hub links (/es/premios/)",
            ),
            (
                "pt_hub_links",
                eff_min_pt_hubs,
                "Portuguese hub links (/pt/ligas/, /pt/clubes/, /pt/selecoes/)",
            ),
        ):
            if cov.get(hub_key, 0) < min_req:
                report.errors.append(
                    "Portfolio coverage quota unmet: expected at least "
                    f"{min_req} {hub_desc}, found {cov.get(hub_key, 0)}"
                )

    return report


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


def _extract_location_header(obj: Any, lower_headers: dict[str, str]) -> str:
    raw_headers = getattr(obj, "headers", None)
    if raw_headers is not None and hasattr(raw_headers, "get_all"):
        loc = raw_headers.get("Location")
        if loc:
            return str(loc).strip()
    return lower_headers.get("location", "").strip()


def fetch_http_status(
    url: str,
    timeout: int = 10,
    max_bytes: int = 32768,
    *,
    retries: int = 2,
    backoff_seconds: float = 0.5,
    max_hops: int = MAX_REDIRECT_HOPS,
) -> tuple[int | None, str, str, str | None, dict[str, str]]:
    """Returns (status_code, final_url, body_snippet, error_message, lowercased_headers).

    Enforces SSRF protections: only public http(s) FQDNs without credentials or
    non-standard ports resolving exclusively to globally routable IPs are fetched,
    and every redirect hop is validated manually up to `max_hops`.
    """
    parsed_initial = parse_public_http_url(url)
    if parsed_initial is None:
        return (
            None,
            str(url or ""),
            "",
            "Blocked unsafe URL (must be a public http/https FQDN without credentials or non-standard port)",
            {},
        )

    current_url, _base_url, current_host = parsed_initial
    opener = urllib.request.build_opener(_NoRedirectHandler())
    hop_limit = max(0, int(max_hops))
    max_attempts = max(1, retries + 1)

    for hop in range(hop_limit + 1):
        if _resolves_to_public_ips is _default_resolves_to_public_ips:
            dns_status = classify_host_dns(current_host)
        else:
            dns_status = "public" if _resolves_to_public_ips(current_host) else "non_public"

        if dns_status == "dns_error":
            return (
                None,
                current_url,
                "",
                f"DNS lookup failed (no A/AAAA records): {current_host}",
                {},
            )
        if dns_status != "public":
            return (
                None,
                current_url,
                "",
                f"Blocked non-public or unresolvable host: {current_host}",
                {},
            )

        req = urllib.request.Request(
            current_url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            },
        )
        redirect_location: str | None = None

        for attempt in range(max_attempts):
            try:
                with opener.open(req, timeout=timeout) as resp:
                    status = getattr(resp, "status", None) or resp.getcode()
                    final_url = resp.geturl() or current_url
                    headers = _extract_lower_headers(resp)
                    if status in REDIRECT_STATUS_CODES:
                        redirect_location = _extract_location_header(resp, headers)
                        break
                    body = resp.read(max_bytes).decode("utf-8", errors="ignore")
                    return status, final_url, body, None, headers
            except urllib.error.HTTPError as exc:
                final_url = getattr(exc, "url", current_url) or current_url
                headers = _extract_lower_headers(exc)
                if exc.code in REDIRECT_STATUS_CODES:
                    redirect_location = _extract_location_header(exc, headers)
                    try:
                        exc.close()
                    except Exception:
                        pass
                    break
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
                return None, current_url, "", f"{type(exc).__name__}: {exc}", {}
        else:
            return None, current_url, "", "HTTP request failed", {}

        if redirect_location is not None:
            if hop >= hop_limit:
                return (
                    None,
                    current_url,
                    "",
                    f"Blocked redirect: exceeded max hops ({hop_limit})",
                    {},
                )
            if not redirect_location:
                return None, current_url, "", "Blocked redirect: missing Location header", {}
            next_candidate = urllib.parse.urljoin(current_url, redirect_location)
            parsed_next = parse_public_http_url(next_candidate)
            if parsed_next is None:
                return None, current_url, "", "Blocked unsafe redirect target", {}
            current_url, _base_url, current_host = parsed_next
            continue

    return None, current_url, "", "HTTP request failed", {}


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
    """Distinguishes known WAF/bot-protection challenges (HTTP 403/405/406/429/503).

    HTTP 405 is treated as a WAF challenge only when an explicit non-empty
    ``x-amzn-waf-action`` header (e.g. ``captcha`` or ``challenge``) is present,
    so genuine HTTP 405 Method Not Allowed responses behind generic CDNs still fail.
    """
    if status_code == 405:
        if not headers:
            return False
        lower_headers = {str(k).strip().lower(): str(v).strip().lower() for k, v in headers.items()}
        return bool(lower_headers.get("x-amzn-waf-action"))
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


def extract_apple_podcast_id(url: str) -> str | None:
    """Extracts the numeric Apple Podcasts collection ID from a podcasts.apple.com URL."""
    parsed = urllib.parse.urlparse(str(url or "").strip())
    host = _normalize_host(parsed.hostname or "")
    if host != "podcasts.apple.com":
        return None
    match = _APPLE_PODCAST_ID_RE.search(parsed.path or "")
    return match.group(1) if match else None


def extract_itunes_emails_from_rss(xml_text: str) -> set[str]:
    """Extracts normalized email addresses from <itunes:email> tags in a podcast RSS feed."""
    if not xml_text:
        return set()
    found: set[str] = set()
    for raw in _ITUNES_EMAIL_RE.findall(xml_text):
        cleaned = _CDATA_RE.sub(r"\1", raw).strip()
        cleaned = html_module.unescape(cleaned).strip().lower()
        if cleaned and EMAIL_REGEX.match(cleaned):
            found.add(cleaned)
    return found


def _parse_feed_datetime(raw: str) -> datetime.datetime | None:
    text = (raw or "").strip()
    if not text:
        return None
    try:
        dt = email.utils.parsedate_to_datetime(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.UTC)
        return dt.astimezone(datetime.UTC)
    except (TypeError, ValueError, OverflowError):
        pass
    iso_candidate = text[:-1] + "+00:00" if text.endswith(("Z", "z")) else text
    try:
        dt = datetime.datetime.fromisoformat(iso_candidate)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.UTC)
        return dt.astimezone(datetime.UTC)
    except ValueError:
        return None


def parse_latest_feed_date(xml_text: str) -> datetime.datetime | None:
    """Parses the most recent post/episode timestamp from an RSS or Atom XML feed."""
    if not xml_text:
        return None
    latest: datetime.datetime | None = None
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        # Fallback regex scan when feed XML is truncated at max_bytes.
        for raw in re.findall(
            r"<(?:pubDate|updated|published|dc:date)\b[^>]*>(.*?)</(?:pubDate|updated|published|dc:date)>",
            xml_text,
            re.IGNORECASE | re.DOTALL,
        ):
            dt = _parse_feed_datetime(_CDATA_RE.sub(r"\1", raw))
            if dt and (latest is None or dt > latest):
                latest = dt
        return latest

    date_tags = {"pubdate", "updated", "published", "date"}
    # Prefer item/entry timestamps so channel-level lastBuildDate does not mask dormant feeds.
    entry_dates: list[datetime.datetime] = []
    all_dates: list[datetime.datetime] = []
    for elem in root.iter():
        local_tag = elem.tag.rsplit("}", 1)[-1].lower()
        if local_tag in ("item", "entry"):
            for child in elem:
                child_tag = child.tag.rsplit("}", 1)[-1].lower()
                if child_tag in date_tags and child.text:
                    dt = _parse_feed_datetime(child.text)
                    if dt:
                        entry_dates.append(dt)
        elif local_tag in date_tags and elem.text:
            dt = _parse_feed_datetime(elem.text)
            if dt:
                all_dates.append(dt)

    pool = entry_dates or all_dates
    return max(pool) if pool else None


def extract_feed_urls_from_html(base_url: str, html: str) -> list[str]:
    """Extracts RSS/Atom alternate feed URLs from HTML <link rel="alternate"> tags."""
    if not html:
        return []
    urls: list[str] = []
    seen: set[str] = set()
    for tag in _RSS_LINK_TAG_RE.findall(html):
        if not _RSS_TYPE_ATTR_RE.search(tag):
            continue
        if "comments" in tag.lower():
            continue
        href_match = _HREF_ATTR_RE.search(tag)
        if not href_match:
            continue
        resolved = urllib.parse.urljoin(base_url, html_module.unescape(href_match.group(1)).strip())
        validated = parse_public_http_url(resolved)
        if validated is None:
            continue
        normalized_url = validated[0]
        parsed = urllib.parse.urlsplit(normalized_url)
        if "/comments/" in (parsed.path or "").lower():
            continue
        if normalized_url not in seen:
            seen.add(normalized_url)
            urls.append(normalized_url)
    return urls


def fetch_apple_podcast_feed_info(
    podcast_id: str,
    timeout: int = 10,
) -> tuple[set[str], datetime.datetime | None, str | None]:
    """Queries iTunes Lookup API and fetches the podcast RSS feed for itunes:email & latest pubDate."""
    lookup_url = f"{ITUNES_LOOKUP_URL}?id={urllib.parse.quote(str(podcast_id))}"
    status, _final, body, _err, _headers = fetch_http_status(
        lookup_url, timeout=timeout, max_bytes=131072
    )
    if status != 200 or not body:
        return set(), None, None
    try:
        payload = json.loads(body)
    except (json.JSONDecodeError, ValueError, TypeError):
        return set(), None, None
    results = payload.get("results") or []
    feed_url = None
    if isinstance(results, list) and results and isinstance(results[0], dict):
        feed_url = str(results[0].get("feedUrl") or "").strip() or None
    if not feed_url:
        return set(), None, None

    validated_feed = parse_public_http_url(feed_url)
    if validated_feed is None:
        return set(), None, None
    safe_feed_url = validated_feed[0]

    rss_status, _rss_final, rss_body, _rss_err, _rss_headers = fetch_http_status(
        safe_feed_url, timeout=timeout, max_bytes=131072
    )
    if rss_status != 200 or not rss_body:
        return set(), None, safe_feed_url
    return extract_itunes_emails_from_rss(rss_body), parse_latest_feed_date(rss_body), safe_feed_url


def run_live_checks(
    en_rows: list[dict[str, str]],
    es_rows: list[dict[str, str]],
    report: VerificationReport,
    *,
    pt_rows: list[dict[str, str]] | None = None,
    timeout: int = 10,
    max_workers: int = 12,
    max_stale_days: int | None = DEFAULT_FEED_STALENESS_DAYS,
    now: datetime.datetime | None = None,
) -> VerificationReport:
    report.live_checked = True
    ref_now = (now or datetime.datetime.now(datetime.UTC)).astimezone(datetime.UTC)
    all_rows = [
        (f"EN row {i} ({r.get('Target Company', '')})", r) for i, r in enumerate(en_rows, 1)
    ]
    all_rows += [
        (f"ES row {i} ({r.get('Target Company', '')})", r) for i, r in enumerate(es_rows, 1)
    ]
    if pt_rows:
        all_rows += [
            (f"PT row {i} ({r.get('Target Company', '')})", r) for i, r in enumerate(pt_rows, 1)
        ]

    # 1. Collect unique email domains, fallback URLs, playmaker.best URLs, and trivia-directory leads
    domain_to_rows: dict[str, list[str]] = {}
    fallback_to_entries: dict[str, list[tuple[str, str]]] = {}
    apple_podcast_ids: dict[str, list[tuple[str, str, str]]] = {}
    playmaker_urls: dict[str, list[str]] = {}
    trivia_directory_targets: list[tuple[str, str | None, list[str]]] = []
    row_to_non_social_fbs: dict[str, list[str]] = {}
    row_to_domain: dict[str, str] = {}

    for label, row in all_rows:
        email = (row.get("Recipient Email") or "").strip().lower()
        email_domain: str | None = None
        if "@" in email:
            email_domain = email.rsplit("@", 1)[1]
            domain_to_rows.setdefault(email_domain, []).append(label)
            if email_domain not in PUBLIC_WEBMAIL_DOMAINS:
                row_to_domain[label] = email_domain

        row_fb_urls = extract_http_urls(row.get("Fallback URL / Handle") or "")
        for fb_url in row_fb_urls:
            fallback_to_entries.setdefault(fb_url, []).append((label, email))
            pod_id = extract_apple_podcast_id(fb_url)
            if pod_id:
                apple_podcast_ids.setdefault(pod_id, []).append((label, email, fb_url))

        non_social_fbs = [u for u in row_fb_urls if not is_social_or_platform_url(u)]
        if non_social_fbs:
            row_to_non_social_fbs[label] = non_social_fbs

        if is_football_trivia_directory(row):
            non_webmail_domain = (
                email_domain
                if email_domain and email_domain not in PUBLIC_WEBMAIL_DOMAINS
                else None
            )
            trivia_directory_targets.append((label, non_webmail_domain, non_social_fbs))

        for raw_pm in PLAYMAKER_URL_REGEX.findall(row.get("Email Body") or ""):
            clean_pm = raw_pm.rstrip(".,;:!?")
            base_pm = clean_pm.split("?", 1)[0]
            playmaker_urls.setdefault(base_pm, []).append(label)

    # 2. Check MX records + email domain HTTP/TLS/redirect health & parking signatures
    def _check_domain(domain: str) -> tuple[str, list[str], list[str], str, bool]:
        errs: list[str] = []
        warns: list[str] = []
        ok_body = ""
        dns_only_failure = False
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
                    dns_only_failure = (https_err or "").startswith("DNS lookup failed") and (
                        http_err or ""
                    ).startswith("DNS lookup failed")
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
        return domain, errs, warns, ok_body, dns_only_failure

    domain_results: dict[str, tuple[list[str], list[str], str, bool]] = {}
    domain_ok_bodies: dict[str, str] = {}
    report.mx_checked = len(domain_to_rows)
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for domain, errs, warns, ok_body, dns_only_failure in pool.map(
            _check_domain, sorted(domain_to_rows)
        ):
            domain_results[domain] = (errs, warns, ok_body, dns_only_failure)
            if ok_body:
                domain_ok_bodies[domain] = ok_body

    # 3. Check fallback URLs + extract published contact-page emails
    confirmed_contact_rows: set[str] = set()
    live_fallback_rows: set[str] = set()

    def _check_fallback(url: str) -> tuple[str, list[str], list[str], str, set[str]]:
        errs: list[str] = []
        warns: list[str] = []
        ok_body = ""
        confirmed_here: set[str] = set()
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
                        if expected_email and expected_email in published_emails:
                            exp_domain = (
                                expected_email.rsplit("@", 1)[1] if "@" in expected_email else ""
                            )
                            if exp_domain and is_cross_domain_redirect(
                                exp_domain, final_url or url
                            ):
                                confirmed_here.add(label)
                        elif expected_email and expected_email not in published_emails:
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
        return url, errs, warns, ok_body, confirmed_here

    fallback_ok_bodies: dict[str, str] = {}
    fallback_results: list[tuple[str, list[str], list[str]]] = []
    report.fallback_urls_checked = len(fallback_to_entries)
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for url, errs, warns, ok_body, confirmed_here in pool.map(
            _check_fallback, sorted(fallback_to_entries)
        ):
            fallback_results.append((url, errs, warns))
            confirmed_contact_rows.update(confirmed_here)
            if not errs:
                live_fallback_rows.update(label for label, _ in fallback_to_entries[url])
            if ok_body:
                fallback_ok_bodies[url] = ok_body

    # 3b. Check Apple Podcasts RSS feeds for itunes:email confirmation and episode freshness
    freshness_checked_rows: set[str] = set()
    stale_feed_warnings: list[str] = []
    if apple_podcast_ids:

        def _check_podcast(
            pod_id: str,
        ) -> tuple[str, set[str], datetime.datetime | None, str | None]:
            emails, latest_dt, feed_url = fetch_apple_podcast_feed_info(pod_id, timeout=timeout)
            return pod_id, emails, latest_dt, feed_url

        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            for pod_id, pod_emails, latest_dt, feed_url in pool.map(
                _check_podcast, sorted(apple_podcast_ids)
            ):
                for label, expected_email, _fb_url in apple_podcast_ids[pod_id]:
                    if expected_email and expected_email in pod_emails:
                        confirmed_contact_rows.add(label)
                    if latest_dt is not None:
                        freshness_checked_rows.add(label)
                        if (
                            max_stale_days is not None
                            and max_stale_days > 0
                            and (ref_now - latest_dt).days > max_stale_days
                        ):
                            stale_feed_warnings.append(
                                f"[LIVE FEED STALE] {label}: podcast RSS feed {feed_url or pod_id} "
                                f"last published {latest_dt.date().isoformat()} "
                                f"(>{max_stale_days} days ago)"
                            )

    # Emit domain errors & warnings (suppressing bare-domain HTTP warnings when MX is valid
    # and either every lead on that domain has a verified contact-page/podcast RSS confirmation,
    # or the domain is mail-only with no A/AAAA records and every lead has a live fallback URL).
    for domain in sorted(domain_to_rows):
        errs, warns, _ok_body, dns_only_failure = domain_results[domain]
        rows_for_domain = domain_to_rows[domain]
        rows_str = ", ".join(rows_for_domain[:3])
        all_rows_confirmed = (
            not errs
            and bool(rows_for_domain)
            and all(row_lbl in confirmed_contact_rows for row_lbl in rows_for_domain)
        )
        mail_only_with_live_fallback = (
            not errs
            and dns_only_failure
            and bool(rows_for_domain)
            and all(row_lbl in live_fallback_rows for row_lbl in rows_for_domain)
        )
        for err in errs:
            report.errors.append(f"[LIVE MX/WEB] {err} (used by {rows_str})")
        for warn in warns:
            if (all_rows_confirmed or mail_only_with_live_fallback) and warn.startswith(
                "[LIVE DOMAIN HTTP]"
            ):
                continue
            report.warnings.append(f"{warn} (used by {rows_str})")

    for url, errs, warns in fallback_results:
        rows_str = ", ".join(label for label, _ in fallback_to_entries[url][:3])
        for err in errs:
            report.errors.append(f"[LIVE FALLBACK] {err} (used by {rows_str})")
        for warn in warns:
            if warn.startswith("[LIVE FALLBACK EMAIL]"):
                report.warnings.append(warn)
            else:
                report.warnings.append(f"{warn} (used by {rows_str})")

    # 3c. Optional live RSS/Atom freshness check for leads with alternate feed links in fetched HTML
    if max_stale_days is not None and max_stale_days > 0:
        row_to_candidate_feeds: dict[str, list[str]] = {}
        unique_feed_urls: set[str] = set()
        for label, _row in all_rows:
            if label in freshness_checked_rows:
                continue
            candidate_feeds: list[str] = []
            seen_feeds: set[str] = set()
            for fb_url in row_to_non_social_fbs.get(label, ()):
                html_body = fallback_ok_bodies.get(fb_url)
                if html_body:
                    for feed_url in extract_feed_urls_from_html(fb_url, html_body):
                        if feed_url not in seen_feeds:
                            seen_feeds.add(feed_url)
                            candidate_feeds.append(feed_url)
            if label in row_to_domain:
                dom = row_to_domain[label]
                html_body = domain_ok_bodies.get(dom)
                if html_body:
                    for feed_url in extract_feed_urls_from_html(f"https://{dom}/", html_body):
                        if feed_url not in seen_feeds:
                            seen_feeds.add(feed_url)
                            candidate_feeds.append(feed_url)
            if candidate_feeds:
                row_to_candidate_feeds[label] = candidate_feeds
                unique_feed_urls.update(candidate_feeds)

        if unique_feed_urls:

            def _check_feed(feed_url: str) -> tuple[str, datetime.datetime | None]:
                st, _fin, body, _err, _hdrs = fetch_http_status(
                    feed_url, timeout=timeout, max_bytes=131072
                )
                if st != 200 or not body:
                    return feed_url, None
                return feed_url, parse_latest_feed_date(body)

            feed_latest_dates: dict[str, datetime.datetime | None] = {}
            with ThreadPoolExecutor(max_workers=max_workers) as pool:
                for feed_url, latest_dt in pool.map(_check_feed, sorted(unique_feed_urls)):
                    feed_latest_dates[feed_url] = latest_dt

            for label, candidate_feeds in row_to_candidate_feeds.items():
                dated_feeds: list[tuple[str, datetime.datetime]] = [
                    (feed_url, latest_dt)
                    for feed_url in candidate_feeds
                    if (latest_dt := feed_latest_dates.get(feed_url)) is not None
                ]
                if not dated_feeds:
                    continue
                if any(
                    (ref_now - latest_dt).days <= max_stale_days for _u, latest_dt in dated_feeds
                ):
                    continue
                best_feed_url, best_dt = max(dated_feeds, key=lambda item: item[1])
                stale_feed_warnings.append(
                    f"[LIVE FEED STALE] {label}: feed {best_feed_url} "
                    f"last published {best_dt.date().isoformat()} "
                    f"(>{max_stale_days} days ago)"
                )

    report.warnings.extend(stale_feed_warnings)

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
    pt_csv: pathlib.Path | None = DEFAULT_PT_CSV,
    live: bool = False,
    min_en: int = MIN_EN_LEADS,
    min_es: int = MIN_ES_LEADS,
    min_pt: int = MIN_PT_LEADS,
    min_trivia_directories: int = MIN_FOOTBALL_TRIVIA_DIRECTORIES,
    min_en_trivia_directories: int = MIN_EN_FOOTBALL_TRIVIA_DIRECTORIES,
    min_es_trivia_directories: int = MIN_ES_FOOTBALL_TRIVIA_DIRECTORIES,
    min_pt_trivia_directories: int | None = None,
    min_en_us_na: int = MIN_EN_US_NA_LEADS,
    min_es_latam: int = MIN_ES_LATAM_LEADS,
    min_es_latam_podcasts: int = MIN_ES_LATAM_PODCASTS,
    min_es_latam_fantasy: int = MIN_ES_LATAM_FANTASY_LEADS,
    min_pt_portugal: int | None = None,
    min_pt_podcasts_or_creators: int | None = None,
    min_pt_fantasy: int | None = None,
    min_pt_hubs: int | None = None,
    max_en_generic_gaming_blogs: int = MAX_EN_GENERIC_GAMING_BLOGS,
    min_per_latam_country: int = MIN_ES_LEADS_PER_LATAM_COUNTRY,
    max_stale_days: int | None = DEFAULT_FEED_STALENESS_DAYS,
    timeout: int = 10,
) -> VerificationReport:
    en_fields, en_rows = load_csv_rows(en_csv)
    es_fields, es_rows = load_csv_rows(es_csv)
    pt_fields: list[str] | None = None
    pt_rows: list[dict[str, str]] | None = None
    if pt_csv is not None and (pt_csv.exists() or pt_csv != DEFAULT_PT_CSV):
        pt_fields, pt_rows = load_csv_rows(pt_csv)
    report = validate_offline_rows(
        en_rows,
        es_rows,
        pt_rows=pt_rows,
        en_fieldnames=en_fields,
        es_fieldnames=es_fields,
        pt_fieldnames=pt_fields,
        min_en=min_en,
        min_es=min_es,
        min_pt=min_pt if pt_rows is not None else 0,
        min_trivia_directories=min_trivia_directories,
        min_en_trivia_directories=min_en_trivia_directories,
        min_es_trivia_directories=min_es_trivia_directories,
        min_pt_trivia_directories=min_pt_trivia_directories,
        min_en_us_na=min_en_us_na,
        min_es_latam=min_es_latam,
        min_es_latam_podcasts=min_es_latam_podcasts,
        min_es_latam_fantasy=min_es_latam_fantasy,
        min_pt_portugal=min_pt_portugal,
        min_pt_podcasts_or_creators=min_pt_podcasts_or_creators,
        min_pt_fantasy=min_pt_fantasy,
        min_pt_hubs=min_pt_hubs,
        max_en_generic_gaming_blogs=max_en_generic_gaming_blogs,
        min_per_latam_country=min_per_latam_country,
    )
    if live:
        run_live_checks(
            en_rows,
            es_rows,
            report,
            pt_rows=pt_rows,
            timeout=timeout,
            max_stale_days=max_stale_days,
        )
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify multilingual Playmaker outreach lead CSV hygiene (offline CI or --live)."
    )
    parser.add_argument("--en-csv", type=pathlib.Path, default=DEFAULT_EN_CSV)
    parser.add_argument("--es-csv", type=pathlib.Path, default=DEFAULT_ES_CSV)
    parser.add_argument("--pt-csv", type=pathlib.Path, default=DEFAULT_PT_CSV)
    parser.add_argument("--min-en", type=int, default=MIN_EN_LEADS)
    parser.add_argument("--min-es", type=int, default=MIN_ES_LEADS)
    parser.add_argument("--min-pt", type=int, default=MIN_PT_LEADS)
    parser.add_argument("--min-trivia", type=int, default=MIN_FOOTBALL_TRIVIA_DIRECTORIES)
    parser.add_argument("--min-en-trivia", type=int, default=MIN_EN_FOOTBALL_TRIVIA_DIRECTORIES)
    parser.add_argument("--min-es-trivia", type=int, default=MIN_ES_FOOTBALL_TRIVIA_DIRECTORIES)
    parser.add_argument("--min-pt-trivia", type=int, default=MIN_PT_FOOTBALL_TRIVIA_DIRECTORIES)
    parser.add_argument("--min-en-us-na", type=int, default=MIN_EN_US_NA_LEADS)
    parser.add_argument("--min-es-latam", type=int, default=MIN_ES_LATAM_LEADS)
    parser.add_argument("--min-es-latam-podcasts", type=int, default=MIN_ES_LATAM_PODCASTS)
    parser.add_argument("--min-es-latam-fantasy", type=int, default=MIN_ES_LATAM_FANTASY_LEADS)
    parser.add_argument("--min-pt-portugal", type=int, default=MIN_PT_PORTUGAL_LEADS)
    parser.add_argument(
        "--min-pt-podcasts-or-creators", type=int, default=MIN_PT_PODCAST_OR_CREATOR_LEADS
    )
    parser.add_argument("--min-pt-fantasy", type=int, default=MIN_PT_FANTASY_LEADS)
    parser.add_argument("--min-pt-hubs", type=int, default=MIN_PT_HUB_LINKS)
    parser.add_argument(
        "--max-en-generic-gaming-blogs", type=int, default=MAX_EN_GENERIC_GAMING_BLOGS
    )
    parser.add_argument("--min-per-latam-country", type=int, default=MIN_ES_LEADS_PER_LATAM_COUNTRY)
    parser.add_argument(
        "--max-stale-days",
        type=int,
        default=DEFAULT_FEED_STALENESS_DAYS,
        help="Warn in --live mode when an RSS/Atom feed has no post within N days (0 disables).",
    )
    parser.add_argument(
        "--live",
        action="store_true",
        help="Perform live DNS MX, domain parking, fallback URL, feed freshness, and playmaker.best HTTP checks.",
    )
    parser.add_argument("--timeout", type=int, default=10)
    parser.add_argument("--json", action="store_true", help="Emit JSON summary to stdout.")
    args = parser.parse_args(argv)

    report = verify_files(
        args.en_csv,
        args.es_csv,
        pt_csv=args.pt_csv,
        live=args.live,
        min_en=args.min_en,
        min_es=args.min_es,
        min_pt=args.min_pt,
        min_trivia_directories=args.min_trivia,
        min_en_trivia_directories=args.min_en_trivia,
        min_es_trivia_directories=args.min_es_trivia,
        min_pt_trivia_directories=args.min_pt_trivia,
        min_en_us_na=args.min_en_us_na,
        min_es_latam=args.min_es_latam,
        min_es_latam_podcasts=args.min_es_latam_podcasts,
        min_es_latam_fantasy=args.min_es_latam_fantasy,
        min_pt_portugal=args.min_pt_portugal,
        min_pt_podcasts_or_creators=args.min_pt_podcasts_or_creators,
        min_pt_fantasy=args.min_pt_fantasy,
        min_pt_hubs=args.min_pt_hubs,
        max_en_generic_gaming_blogs=args.max_en_generic_gaming_blogs,
        min_per_latam_country=args.min_per_latam_country,
        max_stale_days=args.max_stale_days if args.max_stale_days > 0 else None,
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
            f"  English leads:    {report.en_count} (min {args.min_en})\n"
            f"  Spanish leads:    {report.es_count} (min {args.min_es})\n"
            f"  Portuguese leads: {report.pt_count} (min {args.min_pt})\n"
            f"  Total leads:      {report.en_count + report.es_count + report.pt_count}\n"
            f"  Coverage:      trivia_dirs={cov.get('football_trivia_directories', 0)} "
            f"(en={cov.get('en_football_trivia_directories', 0)}/min {args.min_en_trivia}, "
            f"es={cov.get('es_football_trivia_directories', 0)}/min {args.min_es_trivia}, "
            f"pt={cov.get('pt_football_trivia_directories', 0)}/min {args.min_pt_trivia}), "
            f"en_us_na={cov.get('en_us_na_leads', 0)} (min {args.min_en_us_na}), "
            f"en_generic_gaming={cov.get('en_generic_gaming_blogs', 0)} (max {args.max_en_generic_gaming_blogs}), "
            f"es_latam={cov.get('es_latam_leads', 0)} (min {args.min_es_latam}), "
            f"es_latam_podcasts={cov.get('es_latam_podcasts', 0)} (min {args.min_es_latam_podcasts}), "
            f"es_latam_fantasy={cov.get('es_latam_fantasy_leads', 0)} (min {args.min_es_latam_fantasy}), "
            f"pt_portugal={cov.get('pt_portugal_leads', 0)} (min {args.min_pt_portugal}), "
            f"pt_podcasts_creators={cov.get('pt_podcast_or_creator_leads', 0)} (min {args.min_pt_podcasts_or_creators}), "
            f"pt_fantasy={cov.get('pt_fantasy_leads', 0)} (min {args.min_pt_fantasy})\n"
            f"  LatAm markets: {latam_str} (min {args.min_per_latam_country}/country)\n"
            f"  Hub links:     club_hubs(en={cov.get('en_club_hub_links', 0)}, es={cov.get('es_club_hub_links', 0)}), "
            f"nation_hubs(en={cov.get('en_nation_hub_links', 0)}, es={cov.get('es_nation_hub_links', 0)}), "
            f"europa_league(en={cov.get('en_europa_league_hub_links', 0)}, es={cov.get('es_europa_league_hub_links', 0)}), "
            f"libertadores(es={cov.get('es_copa_libertadores_hub_links', 0)}), "
            f"awards(en={cov.get('en_awards_hub_links', 0)}, es={cov.get('es_awards_hub_links', 0)}), "
            f"pt_hubs={cov.get('pt_hub_links', 0)}"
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

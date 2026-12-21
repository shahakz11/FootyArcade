#!/usr/bin/env python3
"""
Playmaker Free-Source Football Outreach Discovery & Relevance Scoring
---------------------------------------------------------------------
Discovers English and Spanish football prospects (blogs, podcasts, fantasy sites,
trivia directories, and creator hubs) from zero-cost public sources:
  1. Apple iTunes Podcast Search API (free public JSON endpoint + optional RSS links)
  2. Wikidata SPARQL football media / publication queries (official websites via wdt:P856)
  3. Curated bilingual trivia, fantasy, and football directory seeds
  4. Bounded outbound links extracted from verified leads / directory pages

All candidate domains are normalized via validate_and_normalize_domain() and scored
for football relevance and hygiene rules imported from scripts/verify_outreach_leads.py.
"""

from __future__ import annotations

import html as html_module
import json
import re
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections.abc import Callable
from typing import Any

from verify_outreach_leads import (
    BLOCKED_PRIMARY_PREFIXES,
    KNOWN_PARKED_OR_MISMATCHED_DOMAINS,
    PARKING_HTML_SIGNATURES,
    SUSPECT_MX_PATTERNS,
)

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)

ITUNES_SEARCH_URL = "https://itunes.apple.com/search"
WIKIDATA_SPARQL_URL = "https://query.wikidata.org/sparql"

MIN_FOOTBALL_RELEVANCE_SCORE = 2

# Generic hosting / social / CDN / big-tech domains that should never be treated as
# standalone prospect websites when discovered from podcast feeds, Wikidata, or outbound links.
EXCLUDED_DISCOVERY_DOMAINS = frozenset(
    {
        "apple.com",
        "podcasts.apple.com",
        "spotify.com",
        "open.spotify.com",
        "youtube.com",
        "youtu.be",
        "twitter.com",
        "x.com",
        "facebook.com",
        "instagram.com",
        "tiktok.com",
        "linkedin.com",
        "reddit.com",
        "pinterest.com",
        "twitch.tv",
        "discord.gg",
        "discord.com",
        "t.me",
        "telegram.me",
        "whatsapp.com",
        "google.com",
        "play.google.com",
        "wikipedia.org",
        "wikidata.org",
        "wikimedia.org",
        "github.com",
        "wordpress.org",
        "w3.org",
        "cloudflare.com",
        "amazonaws.com",
        "cloudfront.net",
        "doubleclick.net",
        "googlesyndication.com",
        "googletagmanager.com",
        "gravatar.com",
        "anchor.fm",
        "buzzsprout.com",
        "libsyn.com",
        "megaphone.fm",
        "omny.fm",
        "podbean.com",
        "simplecast.com",
        "spreaker.com",
        "soundcloud.com",
        "acast.com",
        "transistor.fm",
        "captivate.fm",
        "audioboom.com",
        "ivoox.com",
        "podomatic.com",
        "blubrry.com",
        "redcircle.com",
        "rss.com",
        "feedburner.com",
        "feeds.feedburner.com",
        "patreon.com",
        "ko-fi.com",
        "linktr.ee",
        "bit.ly",
        "tinyurl.com",
        "playmaker.best",
    }
)

ITUNES_SEARCH_TERMS: dict[str, tuple[str, ...]] = {
    "en": (
        "football trivia",
        "premier league podcast",
        "fantasy premier league",
        "soccer analytics",
        "champions league podcast",
    ),
    "es": (
        "futbol liga espanola",
        "podcast futbol",
        "fantasy futbol",
        "champions league futbol",
        "historia del futbol",
    ),
}

# Curated free public directory & community seeds (English & Spanish football trivia,
# fantasy, analytics, blogs, and podcasts).
CURATED_DIRECTORY_SEEDS: dict[str, tuple[str, ...]] = {
    "en": (
        "worldfootball.net",
        "fbref.com",
        "understat.com",
        "footystats.org",
        "whoscored.com",
        "squawka.com",
        "thesefootballtimes.co",
        "breakingthelines.com",
        "totalfootballanalysis.com",
        "fantasyfootballhub.co.uk",
        "fantasyfootballscout.co.uk",
        "allaboutfpl.com",
        "fplreview.com",
        "footballcritic.com",
        "playfootballgames.com",
        "missing11.com",
        "footygrid.com",
        "football-trivia.com",
        "thefootballfaithful.com",
        "football365.com",
    ),
    "es": (
        "panenka.org",
        "spherasports.com",
        "eldesmarque.com",
        "futbolfantasy.com",
        "jornadaperfecta.com",
        "comuniate.com",
        "analiticafantasy.com",
        "migquintana.com",
        "ecosdelbalon.com",
        "marcadorint.com",
        "diariouf.com",
        "futbolred.com",
        "mediotiempo.com",
        "bolavip.com",
        "soyfutbol.com",
        "fichajes.net",
        "todofichajes.com",
        "grada3.com",
        "vavel.com",
        "resultados-futbol.com",
    ),
}

FOOTBALL_KEYWORDS_EN = (
    "football",
    "soccer",
    "premier league",
    "champions league",
    "la liga",
    "serie a",
    "bundesliga",
    "ligue 1",
    "world cup",
    "fantasy football",
    "fpl",
    "transfers",
    "transfermarkt",
    "lineup",
    "starting xi",
    "striker",
    "midfielder",
    "goalkeeper",
    "matchday",
    "fixtures",
    "standings",
    "footy",
    "trivia",
    "quiz",
    "football quiz",
    "soccer trivia",
    "club",
    "fc",
    "uefa",
    "fifa",
)

FOOTBALL_KEYWORDS_ES = (
    "futbol",
    "fútbol",
    "laliga",
    "la liga",
    "champions",
    "liga espanola",
    "liga española",
    "mundial",
    "fichajes",
    "alineaciones",
    "alineacion",
    "alineación",
    "goleadores",
    "goles",
    "delantero",
    "portero",
    "centrocampista",
    "jornada",
    "clasificacion",
    "clasificación",
    "biwenger",
    "comunio",
    "fantasy",
    "balon",
    "balón",
    "estadio",
    "seleccion",
    "selección",
    "libertadores",
    "primera division",
    "primera división",
    "trivia",
    "quiz",
)

PREFERRED_EMAIL_LOCAL_PREFIXES = (
    "partners",
    "partner",
    "partnerships",
    "editorial",
    "redaccion",
    "redacción",
    "contact",
    "contacto",
    "press",
    "prensa",
    "media",
    "collab",
    "colaboraciones",
    "publicidad",
    "advertise",
    "sales",
    "commercial",
    "business",
    "hello",
    "hola",
    "info",
    "team",
    "equipo",
)

SCRIPT_STYLE_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1\s*>", re.IGNORECASE | re.DOTALL)
TAG_RE = re.compile(r"<[^>]+>")
HREF_RE = re.compile(r"""href\s*=\s*(?:"([^"]+)"|'([^']+)')""", re.IGNORECASE)
META_DESC_RE = re.compile(
    r"""<meta\b[^>]*?(?:name|property)\s*=\s*["'](?:description|og:description|twitter:description)["'][^>]*?content\s*=\s*(?:"([^"]*)"|'([^']*)')""",
    re.IGNORECASE,
)


def is_excluded_discovery_domain(domain: str) -> bool:
    """Returns True if domain is a generic hosting, social, CDN, or known parked domain."""
    normalized = str(domain or "").strip().lower().rstrip(".")
    if not normalized:
        return True
    if normalized in KNOWN_PARKED_OR_MISMATCHED_DOMAINS:
        return True
    for excluded in EXCLUDED_DISCOVERY_DOMAINS:
        if normalized == excluded or normalized.endswith(f".{excluded}"):
            return True
    return False


def is_blocked_email_prefix(email: str) -> bool:
    """Returns True if the email local-part matches a blocked inbox prefix."""
    clean = str(email or "").strip().lower()
    if "@" not in clean:
        return True
    local_part = clean.rsplit("@", 1)[0].strip()
    return local_part in BLOCKED_PRIMARY_PREFIXES


def is_suspect_mx_host(mx_host: str) -> bool:
    """Returns True if an MX exchange hostname matches known parking/registrar patterns."""
    cleaned = str(mx_host or "").strip().lower().rstrip(".")
    if not cleaned or cleaned == ".":
        return True
    return any(pattern in cleaned for pattern in SUSPECT_MX_PATTERNS)


def is_parked_html(html: str) -> bool:
    """Returns True if the fetched HTML contains domain-parking signatures."""
    if not html:
        return False
    lower_html = html.lower()
    return any(sig in lower_html for sig in PARKING_HTML_SIGNATURES)


def select_primary_email(emails: list[str] | set[str]) -> tuple[str, list[str]]:
    """Filters out blocked prefixes / parked domains and selects the best outreach inbox.

    Returns (primary_email_or_empty, rejected_emails).
    """
    accepted: list[str] = []
    rejected: list[str] = []

    for raw in sorted(set(str(e or "").strip().lower() for e in emails if e)):
        if "@" not in raw:
            continue
        domain = raw.rsplit("@", 1)[1].strip()
        if is_blocked_email_prefix(raw) or domain in KNOWN_PARKED_OR_MISMATCHED_DOMAINS:
            rejected.append(raw)
        else:
            accepted.append(raw)

    if not accepted:
        return "", rejected

    for prefix in PREFERRED_EMAIL_LOCAL_PREFIXES:
        for em in accepted:
            local = em.rsplit("@", 1)[0]
            if local == prefix or local.startswith(f"{prefix}.") or local.startswith(f"{prefix}_"):
                return em, rejected

    return accepted[0], rejected


def score_football_relevance(
    domain: str,
    title: str,
    html: str,
    language: str = "en",
) -> dict[str, Any]:
    """Scores a site's football relevance using domain, title, meta description, and body text."""
    visible_html = SCRIPT_STYLE_RE.sub(" ", str(html or ""))
    meta_matches = META_DESC_RE.findall(visible_html)
    meta_text = " ".join(m[0] or m[1] for m in meta_matches)
    body_text = html_module.unescape(TAG_RE.sub(" ", visible_html))[:8000]

    domain_lower = str(domain or "").lower()
    title_lower = str(title or "").lower()
    content_lower = f"{meta_text} {body_text}".lower()

    keywords = (
        tuple(dict.fromkeys(FOOTBALL_KEYWORDS_ES + FOOTBALL_KEYWORDS_EN))
        if language == "es"
        else tuple(dict.fromkeys(FOOTBALL_KEYWORDS_EN + FOOTBALL_KEYWORDS_ES))
    )

    score = 0
    matched: list[str] = []

    for kw in keywords:
        hit = False
        if kw in domain_lower:
            score += 3
            hit = True
        elif kw in title_lower:
            score += 2
            hit = True
        elif re.search(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])", content_lower):
            score += 1
            hit = True

        if hit:
            matched.append(kw)
            if len(matched) >= 12:
                break

    return {
        "score": score,
        "matched_terms": matched,
        "is_relevant": score >= MIN_FOOTBALL_RELEVANCE_SCORE,
    }


def _extract_domain_from_url(
    url: str,
    normalize_domain: Callable[[str], str],
) -> str | None:
    """Extracts and validates a public apex/subdomain from an http(s) URL."""
    if not isinstance(url, str) or not url.strip():
        return None
    parsed = urllib.parse.urlsplit(url.strip())
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return None
    host = parsed.netloc.split("@")[-1].split(":")[0].strip()
    try:
        domain = normalize_domain(host)
    except ValueError:
        return None
    if is_excluded_discovery_domain(domain):
        return None
    return domain


def _http_get_text(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: int = 10,
    max_bytes: int = 512 * 1024,
) -> str | None:
    req_headers = {"User-Agent": USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read(max_bytes)
            return raw.decode("utf-8", errors="ignore")
    except Exception:
        return None


def parse_itunes_podcast_payload(
    payload: dict[str, Any],
    normalize_domain: Callable[[str], str],
    rss_fetcher: Callable[[str], str | None] | None = None,
    max_rss_fetches: int = 8,
) -> list[dict[str, str]]:
    """Extracts candidate football domains from an Apple iTunes Search API JSON response."""
    results = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(results, list):
        return []

    candidates: list[dict[str, str]] = []
    seen: set[str] = set()
    rss_fetches_done = 0

    for item in results:
        if not isinstance(item, dict):
            continue
        title = str(item.get("collectionName") or item.get("trackName") or "").strip()
        feed_url = str(item.get("feedUrl") or "").strip()
        website_candidates = [
            str(item.get("collectionViewUrl") or "").strip(),
            str(item.get("artistViewUrl") or "").strip(),
            feed_url,
        ]

        domain: str | None = None
        for url in website_candidates:
            domain = _extract_domain_from_url(url, normalize_domain)
            if domain:
                break

        # If the feed is on a generic podcast host, optionally inspect RSS <link> for custom site
        if not domain and feed_url and rss_fetcher and rss_fetches_done < max_rss_fetches:
            rss_fetches_done += 1
            rss_xml = rss_fetcher(feed_url)
            if rss_xml:
                domain = extract_website_domain_from_rss(rss_xml, normalize_domain)

        if domain and domain not in seen:
            seen.add(domain)
            candidates.append(
                {
                    "domain": domain,
                    "source": "itunes_podcasts",
                    "seed_title": title,
                }
            )

    return candidates


def extract_website_domain_from_rss(
    rss_xml: str,
    normalize_domain: Callable[[str], str],
) -> str | None:
    """Parses a podcast RSS feed XML and returns the channel <link> domain if non-excluded."""
    try:
        root = ET.fromstring(rss_xml)
    except ET.ParseError:
        return None

    channel = root.find("channel")
    if channel is None:
        return None
    link_el = channel.find("link")
    if link_el is None or not link_el.text:
        return None
    return _extract_domain_from_url(link_el.text.strip(), normalize_domain)


def discover_itunes_podcast_domains(
    language: str,
    normalize_domain: Callable[[str], str],
    *,
    limit: int = 20,
    timeout: int = 10,
    http_get: Callable[..., str | None] = _http_get_text,
) -> list[dict[str, str]]:
    """Queries the free Apple iTunes Podcast Search API for EN or ES football podcasts."""
    lang_key = "es" if language == "es" else "en"
    country = "ES" if lang_key == "es" else "GB"
    terms = ITUNES_SEARCH_TERMS[lang_key]

    discovered: list[dict[str, str]] = []
    seen: set[str] = set()

    for term in terms:
        if len(discovered) >= limit:
            break
        query = urllib.parse.urlencode(
            {
                "term": term,
                "media": "podcast",
                "entity": "podcast",
                "country": country,
                "limit": min(25, max(10, limit)),
            }
        )
        raw = http_get(f"{ITUNES_SEARCH_URL}?{query}", timeout=timeout)
        if not raw:
            continue
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            continue

        parsed = parse_itunes_podcast_payload(
            payload,
            normalize_domain,
            rss_fetcher=lambda feed_u: http_get(feed_u, timeout=min(timeout, 6), max_bytes=131072),
            max_rss_fetches=5,
        )
        for item in parsed:
            if item["domain"] not in seen:
                seen.add(item["domain"])
                item["language"] = lang_key
                discovered.append(item)
                if len(discovered) >= limit:
                    break

    return discovered


def parse_wikidata_sparql_payload(
    payload: dict[str, Any],
    normalize_domain: Callable[[str], str],
) -> list[dict[str, str]]:
    """Extracts candidate football domains from a Wikidata SPARQL JSON result."""
    bindings = (
        payload.get("results", {}).get("bindings", [])
        if isinstance(payload, dict) and isinstance(payload.get("results"), dict)
        else []
    )
    if not isinstance(bindings, list):
        return []

    candidates: list[dict[str, str]] = []
    seen: set[str] = set()
    for row in bindings:
        if not isinstance(row, dict):
            continue
        website_val = (row.get("website") or {}).get("value", "")
        label_val = (row.get("itemLabel") or {}).get("value", "")
        domain = _extract_domain_from_url(website_val, normalize_domain)
        if domain and domain not in seen:
            seen.add(domain)
            candidates.append(
                {
                    "domain": domain,
                    "source": "wikidata_sparql",
                    "seed_title": str(label_val or "").strip(),
                }
            )
    return candidates


def discover_wikidata_football_domains(
    language: str,
    normalize_domain: Callable[[str], str],
    *,
    limit: int = 20,
    timeout: int = 12,
    http_get: Callable[..., str | None] = _http_get_text,
) -> list[dict[str, str]]:
    """Queries Wikidata SPARQL for association football websites/publications in EN or ES."""
    lang_key = "es" if language == "es" else "en"
    lang_qid = "Q1321" if lang_key == "es" else "Q1860"  # Spanish vs English
    sparql = (
        "SELECT DISTINCT ?itemLabel ?website WHERE { "
        "  ?item wdt:P921 wd:Q2736 ; "
        "        wdt:P856 ?website . "
        f"  OPTIONAL {{ ?item wdt:P407 wd:{lang_qid} . }} "
        f'  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "{lang_key},en". }} '
        f"}} LIMIT {max(1, min(100, int(limit) * 2))}"
    )
    query = urllib.parse.urlencode({"query": sparql, "format": "json"})
    raw = http_get(
        f"{WIKIDATA_SPARQL_URL}?{query}",
        headers={
            "Accept": "application/sparql-results+json",
            "User-Agent": "PlaymakerOutreachDiscovery/1.0 (https://playmaker.best)",
        },
        timeout=timeout,
    )
    if not raw:
        return []
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return []

    parsed = parse_wikidata_sparql_payload(payload, normalize_domain)
    out: list[dict[str, str]] = []
    for item in parsed[:limit]:
        item["language"] = lang_key
        out.append(item)
    return out


def get_curated_directory_seeds(
    language: str,
    normalize_domain: Callable[[str], str],
) -> list[dict[str, str]]:
    """Returns curated football trivia/fantasy/media seed domains for EN or ES."""
    lang_key = "es" if language == "es" else "en"
    seeds: list[dict[str, str]] = []
    seen: set[str] = set()
    for raw_domain in CURATED_DIRECTORY_SEEDS[lang_key]:
        try:
            domain = normalize_domain(raw_domain)
        except ValueError:
            continue
        if is_excluded_discovery_domain(domain) or domain in seen:
            continue
        seen.add(domain)
        seeds.append(
            {
                "domain": domain,
                "language": lang_key,
                "source": "curated_directory",
                "seed_title": "",
            }
        )
    return seeds


def extract_outbound_domains_from_html(
    html: str,
    source_domain: str,
    normalize_domain: Callable[[str], str],
    *,
    max_links: int = 8,
) -> list[str]:
    """Extracts bounded outbound public domains from HTML href attributes."""
    if not html:
        return []
    found: list[str] = []
    seen: set[str] = {source_domain}
    for m in HREF_RE.findall(html):
        href = (m[0] or m[1] or "").strip()
        if not href or not href.lower().startswith(("http://", "https://")):
            continue
        domain = _extract_domain_from_url(href, normalize_domain)
        if not domain or domain in seen:
            continue
        seen.add(domain)
        found.append(domain)
        if len(found) >= max_links:
            break
    return found


def discover_outbound_links(
    seed_domains: list[str],
    language: str,
    normalize_domain: Callable[[str], str],
    fetch_url_fn: Callable[[str], tuple[str | None, str]],
    *,
    limit: int = 15,
    max_seeds: int = 4,
    max_per_seed: int = 5,
) -> list[dict[str, str]]:
    """Crawls bounded outbound links from verified lead homepages using SSRF-safe fetch_url."""
    lang_key = "es" if language == "es" else "en"
    discovered: list[dict[str, str]] = []
    seen: set[str] = set()

    for raw_seed in seed_domains[:max_seeds]:
        if len(discovered) >= limit:
            break
        try:
            seed = normalize_domain(raw_seed)
        except ValueError:
            continue
        html, _ = fetch_url_fn(f"https://{seed}")
        if not html:
            continue
        outbound = extract_outbound_domains_from_html(
            html, seed, normalize_domain, max_links=max_per_seed
        )
        for dom in outbound:
            if dom not in seen:
                seen.add(dom)
                discovered.append(
                    {
                        "domain": dom,
                        "language": lang_key,
                        "source": f"outbound:{seed}",
                        "seed_title": "",
                    }
                )
                if len(discovered) >= limit:
                    break

    return discovered


def discover_candidate_domains(
    language: str,
    normalize_domain: Callable[[str], str],
    fetch_url_fn: Callable[[str], tuple[str | None, str]],
    *,
    max_candidates: int = 40,
    verified_seed_domains: list[str] | None = None,
    sources: tuple[str, ...] = ("curated", "itunes", "wikidata", "outbound"),
    http_get: Callable[..., str | None] = _http_get_text,
) -> list[dict[str, str]]:
    """Aggregates and deduplicates candidate football domains from free public sources."""
    lang_key = "es" if language == "es" else "en"
    combined: list[dict[str, str]] = []
    seen: set[str] = set()

    def _extend(items: list[dict[str, str]]) -> None:
        for item in items:
            dom = item.get("domain", "")
            if not dom or dom in seen or is_excluded_discovery_domain(dom):
                continue
            seen.add(dom)
            combined.append(item)
            if len(combined) >= max_candidates:
                return

    if "curated" in sources and len(combined) < max_candidates:
        _extend(get_curated_directory_seeds(lang_key, normalize_domain))

    if "itunes" in sources and len(combined) < max_candidates:
        _extend(
            discover_itunes_podcast_domains(
                lang_key,
                normalize_domain,
                limit=max(10, max_candidates // 2),
                http_get=http_get,
            )
        )

    if "wikidata" in sources and len(combined) < max_candidates:
        _extend(
            discover_wikidata_football_domains(
                lang_key,
                normalize_domain,
                limit=max(10, max_candidates // 2),
                http_get=http_get,
            )
        )

    if "outbound" in sources and verified_seed_domains and len(combined) < max_candidates:
        _extend(
            discover_outbound_links(
                verified_seed_domains,
                lang_key,
                normalize_domain,
                fetch_url_fn,
                limit=max(5, max_candidates - len(combined)),
            )
        )

    return combined[:max_candidates]

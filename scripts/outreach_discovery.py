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

import datetime
import html as html_module
import inspect
import json
import math
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections.abc import Callable, Iterable
from html.parser import HTMLParser
from typing import Any

_SCRIPTS_DIR = str(pathlib.Path(__file__).resolve().parent)
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from outreach_domain_checks import (
    PARKING_HTML_SIGNATURES as PARKING_HTML_SIGNATURES,
    SUSPECT_MX_PATTERNS as SUSPECT_MX_PATTERNS,
    USER_AGENT as USER_AGENT,
    find_parked_html_signature,
    is_suspect_mx_host as is_suspect_mx_host,
)
from verify_outreach_leads import (
    BLOCKED_PRIMARY_PREFIXES,
    KNOWN_PARKED_OR_MISMATCHED_DOMAINS,
    PUBLIC_WEBMAIL_DOMAINS,
)

ITUNES_SEARCH_URL = "https://itunes.apple.com/search"
WIKIDATA_SPARQL_URL = "https://query.wikidata.org/sparql"
ALLOWED_PUBLIC_API_URLS = frozenset({ITUNES_SEARCH_URL, WIKIDATA_SPARQL_URL})
RSS_ALLOWED_CONTENT_TYPES = (
    "application/rss+xml",
    "application/atom+xml",
    "application/xml",
    "text/xml",
    "text/plain",
)
RSS_HEADER_MAX_BYTES = 65536
DEFAULT_ITUNES_TIME_BUDGET_SECONDS = 45.0
DEFAULT_WIKIDATA_TIME_BUDGET_SECONDS = 35.0
DEFAULT_OUTBOUND_TIME_BUDGET_SECONDS = 35.0
DEFAULT_ITUNES_REQUEST_DELAY_SECONDS = 0.2
WIKIDATA_MAX_ROTATION_PAGES = 10

_RSS_ITEM_TAG_RE = re.compile(r"<(?:item|entry)(?:\s|>|/>)", re.IGNORECASE)
_RSS_CHANNEL_OPEN_RE = re.compile(r"<channel(?:\s|>)", re.IGNORECASE)
_ATOM_FEED_OPEN_RE = re.compile(r"<feed(?:\s|>)", re.IGNORECASE)
_RSS_IMAGE_BLOCK_RE = re.compile(r"<image\b[^>]*>.*?(?:</image\s*>|$)", re.IGNORECASE | re.DOTALL)
_RSS_LINK_TAG_RE = re.compile(r"<link\b[^>]*>(.*?)</link\s*>", re.IGNORECASE | re.DOTALL)
_ATOM_LINK_TAG_RE = re.compile(r"<link\b([^>]*?)/?>", re.IGNORECASE | re.DOTALL)
_XML_ATTR_RE = re.compile(r"""\b([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')""")
_CDATA_WRAPPER_RE = re.compile(r"^\s*<!\[CDATA\[(.*?)\]\]>\s*$", re.DOTALL)

MIN_FOOTBALL_RELEVANCE_SCORE = 2

# Direct football trivia / daily football game competitors and governing bodies / players unions
# that should never be pitched as outreach partners.
COMPETITOR_AND_INSTITUTIONAL_DOMAINS = frozenset(
    {
        # Direct football trivia & daily game competitors
        "whoareya.com",
        "whoareya.io",
        "footygrid.com",
        "footygrids.com",
        "missing11.com",
        "futgrid.com",
        "futbol-11.com",
        "futbol11.com",
        "tiki-taka-toe.com",
        "footytictactoe.com",
        "box2box.game",
        "immaculatefooty.com",
        "footywordle.com",
        "wordlefootball.com",
        "footballwordle.com",
        "guezz.com",
        "careerpathgame.com",
        "footyquiz.com",
        "football501.com",
        "footy501.com",
        # Players unions, federations & governing institutions
        "fifpro.org",
        "fifa.com",
        "uefa.com",
        "conmebol.com",
        "concacaf.com",
        "thefa.com",
        "rfef.es",
        "afa.com.ar",
        "fmf.mx",
        "cafonline.com",
        "the-afc.com",
        "oceaniafootball.com",
    }
)

# Generic hosting / social / CDN / big-tech domains that should never be treated as
# standalone prospect websites when discovered from podcast feeds, Wikidata, or outbound links.
EXCLUDED_DISCOVERY_DOMAINS = (
    frozenset(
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
            "megaphone.link",
            "omny.fm",
            "omnycontent.com",
            "podbean.com",
            "simplecast.com",
            "simplecast.fm",
            "spreaker.com",
            "soundcloud.com",
            "acast.com",
            "acast.io",
            "pippa.io",
            "transistor.fm",
            "captivate.fm",
            "audioboom.com",
            "audioboom.fm",
            "ivoox.com",
            "ivoox.es",
            "podomatic.com",
            "blubrry.com",
            "redcircle.com",
            "rss.com",
            "feedburner.com",
            "feeds.feedburner.com",
            "art19.com",
            "podcache.net",
            "podigee.io",
            "pinecast.com",
            "pinecast.co",
            "castos.com",
            "fireside.fm",
            "sounder.fm",
            "podtrac.com",
            "chtbl.com",
            "chartable.com",
            "pdst.fm",
            "podscribe.com",
            "streamguys1.com",
            "pod.co",
            "pod.link",
            "pca.st",
            "pocketcasts.com",
            "castbox.fm",
            "overcast.fm",
            "stitcher.com",
            "tunein.com",
            "podimo.com",
            "audible.com",
            "zeno.fm",
            "podserve.fm",
            "zencast.fm",
            "whooshkaa.com",
            "podspace.com",
            "subsplash.com",
            "podiant.co",
            "podpage.com",
            "podfollow.com",
            "podlink.to",
            "prxu.org",
            "feedpress.me",
            "feedblitz.com",
            "feedly.com",
            "spotifycdn.com",
            "scdn.co",
            "substackcdn.com",
            "googleapis.com",
            "fonts.googleapis.com",
            "fonts.gstatic.com",
            "s.w.org",
            "cdn.jsdelivr.net",
            "cdnjs.cloudflare.com",
            "unpkg.com",
            "use.typekit.net",
            "i0.wp.com",
            "fastly.net",
            "akamaized.net",
            "akamaihd.net",
            "b-cdn.net",
            "patreon.com",
            "ko-fi.com",
            "linktr.ee",
            "bit.ly",
            "tinyurl.com",
            "playmaker.best",
        }
    )
    | PUBLIC_WEBMAIL_DOMAINS
    | COMPETITOR_AND_INSTITUTIONAL_DOMAINS
)

ITUNES_COUNTRY_STOREFRONTS: dict[str, tuple[str, ...]] = {
    "en": ("US", "CA", "GB"),
    "es": ("AR", "MX", "CO", "PE", "CL", "ES"),
    "pt": ("BR", "PT"),
}

ITUNES_SEARCH_TERMS: dict[str, tuple[str, ...]] = {
    "en": (
        "football trivia",
        "soccer trivia",
        "mls podcast",
        "usmnt podcast",
        "north american soccer podcast",
        "canadian soccer podcast",
        "premier league podcast",
        "fantasy premier league",
        "soccer analytics",
        "champions league podcast",
    ),
    "es": (
        "trivia futbol",
        "futbol argentino",
        "liga mx podcast",
        "futbol colombiano",
        "futbol peruano",
        "futbol chileno",
        "copa libertadores podcast",
        "podcast futbol",
        "fantasy futbol",
        "historia del futbol",
        "futbol liga espanola",
    ),
    "pt": (
        "futebol brasileiro podcast",
        "brasileirao podcast",
        "copa libertadores podcast",
        "cartola fc podcast",
        "trivia futebol",
        "quiz futebol",
        "jogos de futebol",
        "historia do futebol",
        "flamengo podcast",
        "palmeiras podcast",
        "futebol internacional podcast",
        "futebol portugues podcast",
        "primeira liga portugal podcast",
        "benfica porto sporting podcast",
        "fantasy futebol portugal",
    ),
}

# Curated free public directory & community seeds (English & Spanish football trivia,
# daily football game directories, US/North America soccer media, LatAm portals & podcasts,
# fantasy, analytics, and blogs).
CURATED_DIRECTORY_SEEDS: dict[str, tuple[str, ...]] = {
    "en": (
        # Dedicated football trivia & daily football game directories
        "playfootball.games",
        "footballtrivia.co.uk",
        "playfootballgames.com",
        "football-trivia.com",
        # US & North America soccer newsletters, podcasts & media (World Cup 2026 / MLS / USMNT / Canada)
        "worldsoccertalk.com",
        "americansocceranalysis.com",
        "backheeled.com",
        "ussoccerplayers.com",
        "totalsoccershow.com",
        "onesoccer.ca",
        "sounderatheart.com",
        "urbanpitch.com",
        "mlssoccer.com",
        # Global / UK / European football media, analytics & fantasy
        "worldfootball.net",
        "fbref.com",
        "understat.com",
        "footystats.org",
        "whoscored.com",
        "squawka.com",
        "thesefootballtimes.co",
        "totalfootballanalysis.com",
        "fantasyfootballhub.co.uk",
        "fantasyfootballscout.co.uk",
        "allaboutfpl.com",
        "fplreview.com",
        "footballcritic.com",
        "thefootballfaithful.com",
        "football365.com",
        # English football podcasts, periodicals & newsletters
        "secondcaptains.com",
        "footballcliches.com",
        "wsc.co.uk",
        "priceoffootball.com",
        "theblizzard.co.uk",
        "nutmegmagazine.co.uk",
        "football-italia.net",
        "football-espana.net",
    ),
    "es": (
        # Dedicated Spanish football trivia & daily game directories
        "cerebriti.com",
        # LatAm football portals & podcasts across AR, MX, CO, PE, CL
        "elgrafico.com.ar",
        "tycsports.com",
        "lanumero12.com.ar",
        "eldestapeweb.com",
        "mediotiempo.com",
        "soyfutbol.com",
        "record.com.mx",
        "futboltotal.com.mx",
        "futbolred.com",
        "bluradio.com",
        "depor.com",
        "libero.pe",
        "rpp.pe",
        "redgol.cl",
        "encancha.cl",
        "emisorpodcasting.cl",
        "bolavip.com",
        # Spain / pan-Hispanic football media & fantasy
        "panenka.org",
        "spherasports.com",
        "eldesmarque.com",
        "futbolfantasy.com",
        "jornadaperfecta.com",
        "comuniate.com",
        "analiticafantasy.com",
        "migquintana.com",
        "ecosdelbalon.com",
        "diariouf.com",
        "fichajes.net",
        "todofichajes.com",
        "grada3.com",
        "vavel.com",
        "resultados-futbol.com",
        # Spanish football podcasts, magazines & newsletters
        "kodromagazine.com",
        "futbolretro.es",
        "revistalibero.com",
        "cope.es",
        "cadenaser.com",
        "futvox.com",
        "apuntesderabona.com",
    ),
    "pt": (
        # Brazilian football journalism, clubs & stats
        "trivela.com.br",
        "lance.com.br",
        "gazetaesportiva.com",
        "colunadofla.com",
        "nossopalestra.com.br",
        "ogol.com.br",
        "placar.com.br",
        "uol.com.br",
        "meutimao.com.br",
        "netflu.com.br",
        "fogao.net",
        "diariodopeixe.com.br",
        "esportenewsmundo.com.br",
        "bolavip.com",
        "futebolinterior.com.br",
        # Portugal sports media & portals
        "abola.pt",
        "record.pt",
        "ojogo.pt",
        "zerozero.pt",
        "bolanarede.pt",
        "noticiasaominuto.com",
        "rr.pt",
        # Cartola FC & Portuguese fantasy football
        "cartolafcmix.com",
        "cartolafcbrasil.com.br",
        "dicascartola.com.br",
        "realfevr.com",
        # Brazilian & Portuguese football podcasts
        "footure.com.br",
        "central3.com.br",
        "b9.com.br",
        "charlapodcast.com.br",
        "flowsportclub.com.br",
        "oficinadopodcast.com",
        # Portuguese football trivia & daily game directories
        "quizur.com",
        "jogos360.com.br",
        "clickjogos.com.br",
        "rachacuca.com.br",
    ),
}

# Region & category bucket metadata for curated directory seeds.
CURATED_DIRECTORY_SEED_META: dict[str, tuple[str, str]] = {
    # EN trivia directories
    "playfootball.games": ("GLOBAL", "football_trivia"),
    "footballtrivia.co.uk": ("GB", "football_trivia"),
    "playfootballgames.com": ("GLOBAL", "football_trivia"),
    "football-trivia.com": ("GLOBAL", "football_trivia"),
    # EN US / North America
    "worldsoccertalk.com": ("US", "us_na_media"),
    "americansocceranalysis.com": ("US", "us_na_media"),
    "backheeled.com": ("US", "us_na_media"),
    "ussoccerplayers.com": ("US", "us_na_media"),
    "totalsoccershow.com": ("US", "us_na_media"),
    "onesoccer.ca": ("CA", "us_na_media"),
    "sounderatheart.com": ("US", "us_na_media"),
    "urbanpitch.com": ("US", "us_na_media"),
    "mlssoccer.com": ("US", "us_na_media"),
    # EN UK / Global
    "fantasyfootballhub.co.uk": ("GB", "football_media"),
    "fantasyfootballscout.co.uk": ("GB", "football_media"),
    "thesefootballtimes.co": ("GB", "football_media"),
    "football365.com": ("GB", "football_media"),
    "thefootballfaithful.com": ("GB", "football_media"),
    # EN podcasts, periodicals & newsletters
    "secondcaptains.com": ("IE", "football_media"),
    "footballcliches.com": ("GB", "football_media"),
    "wsc.co.uk": ("GB", "football_media"),
    "priceoffootball.com": ("GB", "football_media"),
    "theblizzard.co.uk": ("GB", "football_media"),
    "nutmegmagazine.co.uk": ("GB", "football_media"),
    "football-italia.net": ("GLOBAL", "football_media"),
    "football-espana.net": ("GLOBAL", "football_media"),
    # ES trivia directories
    "cerebriti.com": ("ES", "football_trivia"),
    # ES Argentina
    "elgrafico.com.ar": ("AR", "latam_media"),
    "tycsports.com": ("AR", "latam_media"),
    "lanumero12.com.ar": ("AR", "latam_media"),
    "eldestapeweb.com": ("AR", "latam_media"),
    # ES Mexico
    "mediotiempo.com": ("MX", "latam_media"),
    "soyfutbol.com": ("MX", "latam_media"),
    "record.com.mx": ("MX", "latam_media"),
    "futboltotal.com.mx": ("MX", "latam_media"),
    # ES Colombia
    "futbolred.com": ("CO", "latam_media"),
    "bluradio.com": ("CO", "latam_media"),
    # ES Peru
    "depor.com": ("PE", "latam_media"),
    "libero.pe": ("PE", "latam_media"),
    "rpp.pe": ("PE", "latam_media"),
    # ES Chile
    "redgol.cl": ("CL", "latam_media"),
    "encancha.cl": ("CL", "latam_media"),
    "emisorpodcasting.cl": ("CL", "latam_podcast"),
    # ES LatAm pan-regional
    "bolavip.com": ("LATAM", "latam_media"),
    # ES Spain
    "panenka.org": ("ES", "football_media"),
    "spherasports.com": ("ES", "football_media"),
    "eldesmarque.com": ("ES", "football_media"),
    "futbolfantasy.com": ("ES", "football_media"),
    "jornadaperfecta.com": ("ES", "football_media"),
    "comuniate.com": ("ES", "football_media"),
    "analiticafantasy.com": ("ES", "football_media"),
    "migquintana.com": ("ES", "football_media"),
    "ecosdelbalon.com": ("ES", "football_media"),
    "diariouf.com": ("ES", "football_media"),
    "fichajes.net": ("ES", "football_media"),
    "todofichajes.com": ("ES", "football_media"),
    "grada3.com": ("ES", "football_media"),
    "vavel.com": ("ES", "football_media"),
    "resultados-futbol.com": ("ES", "football_media"),
    # ES podcasts, magazines & newsletters
    "kodromagazine.com": ("ES", "football_media"),
    "futbolretro.es": ("ES", "football_media"),
    "revistalibero.com": ("ES", "football_media"),
    "cope.es": ("ES", "football_media"),
    "cadenaser.com": ("ES", "football_media"),
    "futvox.com": ("MX", "latam_podcast"),
    "apuntesderabona.com": ("MX", "latam_media"),
    # PT-BR Brazil media, club portals, stats & fantasy
    "trivela.com.br": ("BR", "br_media"),
    "lance.com.br": ("BR", "br_media"),
    "gazetaesportiva.com": ("BR", "br_media"),
    "colunadofla.com": ("BR", "br_media"),
    "nossopalestra.com.br": ("BR", "br_media"),
    "ogol.com.br": ("BR", "br_media"),
    "placar.com.br": ("BR", "br_media"),
    "uol.com.br": ("BR", "br_media"),
    "meutimao.com.br": ("BR", "br_media"),
    "netflu.com.br": ("BR", "br_media"),
    "fogao.net": ("BR", "br_media"),
    "diariodopeixe.com.br": ("BR", "br_media"),
    "esportenewsmundo.com.br": ("BR", "br_media"),
    "futebolinterior.com.br": ("BR", "br_media"),
    # PT Portugal sports media & portals
    "abola.pt": ("PT", "br_media"),
    "record.pt": ("PT", "br_media"),
    "ojogo.pt": ("PT", "br_media"),
    "zerozero.pt": ("PT", "br_media"),
    "bolanarede.pt": ("PT", "br_media"),
    "noticiasaominuto.com": ("PT", "br_media"),
    "rr.pt": ("PT", "br_media"),
    # PT Cartola FC & fantasy football
    "cartolafcmix.com": ("BR", "br_media"),
    "cartolafcbrasil.com.br": ("BR", "br_media"),
    "dicascartola.com.br": ("BR", "br_media"),
    "realfevr.com": ("PT", "br_media"),
    # PT Brazil & Portugal football podcasts
    "footure.com.br": ("BR", "br_podcast"),
    "central3.com.br": ("BR", "br_podcast"),
    "b9.com.br": ("BR", "br_podcast"),
    "charlapodcast.com.br": ("BR", "br_podcast"),
    "flowsportclub.com.br": ("BR", "br_podcast"),
    "oficinadopodcast.com": ("PT", "br_podcast"),
    # PT football trivia & game directories
    "quizur.com": ("BR", "football_trivia"),
    "jogos360.com.br": ("BR", "football_trivia"),
    "clickjogos.com.br": ("BR", "football_trivia"),
    "rachacuca.com.br": ("BR", "football_trivia"),
}

# Language-specific overrides for shared multi-region domains present in multiple seed lists.
CURATED_DIRECTORY_SEED_META_BY_LANG: dict[tuple[str, str], tuple[str, str]] = {
    ("pt", "bolavip.com"): ("BR", "br_media"),
}

LATAM_REGIONS = frozenset({"AR", "MX", "CO", "PE", "CL", "UY", "EC", "LATAM"})
US_NA_REGIONS = frozenset({"US", "CA"})
BR_PT_REGIONS = frozenset({"BR", "PT"})


def _normalize_discovery_language(language: str | None) -> str:
    """Normalizes a discovery language token into 'en', 'es', or 'pt'."""
    norm = str(language or "").strip().lower()
    if norm in ("pt", "pt-br", "pt_br", "portuguese"):
        return "pt"
    if norm in ("es", "spanish"):
        return "es"
    return "en"


# Default discovery quota proportions per language so no single country consumes the budget.
DEFAULT_DISCOVERY_QUOTAS: dict[str, dict[str, Any]] = {
    "en": {
        "category_shares": {
            "football_trivia": 0.25,
            "us_na_media": 0.35,
        },
        "region_shares": {
            "US": 0.25,
            "CA": 0.10,
        },
        "max_region_share": 0.50,
    },
    "es": {
        "category_shares": {
            "football_trivia": 0.15,
            "latam_podcast": 0.20,
            "latam_media": 0.40,
        },
        "region_shares": {
            "AR": 0.15,
            "MX": 0.15,
            "CO": 0.10,
            "PE": 0.10,
            "CL": 0.10,
        },
        "max_region_share": 0.35,
    },
    "pt": {
        "category_shares": {
            "football_trivia": 0.15,
            "br_podcast": 0.25,
            "br_media": 0.45,
        },
        "region_shares": {
            "BR": 0.60,
            "PT": 0.25,
        },
        "max_region_share": 0.75,
    },
}

_TRIVIA_SIGNAL_RE = re.compile(
    r"(trivia|quiz|grid|wordle|missing11|whoareya|futgrid|futbol-11|juegos|jogos|cerebriti)",
    re.IGNORECASE,
)
_US_NA_SIGNAL_RE = re.compile(
    r"(mls|usmnt|nwsl|usl|world\s*cup\s*2026|canadian\s*soccer|canada\s*soccer|american\s*soccer|us\s*soccer)",
    re.IGNORECASE,
)
_TLD_REGION_MAP: dict[str, str] = {
    ".uk": "GB",
    ".co.uk": "GB",
    ".us": "US",
    ".ca": "CA",
    ".ar": "AR",
    ".com.ar": "AR",
    ".mx": "MX",
    ".com.mx": "MX",
    ".co": "CO",
    ".com.co": "CO",
    ".pe": "PE",
    ".com.pe": "PE",
    ".cl": "CL",
    ".uy": "UY",
    ".com.uy": "UY",
    ".ec": "EC",
    ".es": "ES",
    ".de": "DE",
    ".fr": "FR",
    ".it": "IT",
    ".nl": "NL",
    ".br": "BR",
    ".com.br": "BR",
    ".pt": "PT",
    ".pl": "PL",
    ".ru": "RU",
    ".jp": "JP",
    ".co.jp": "JP",
    ".kr": "KR",
    ".se": "SE",
    ".no": "NO",
    ".dk": "DK",
    ".fi": "FI",
    ".tr": "TR",
    ".com.tr": "TR",
}

EXCLUDED_NON_TARGET_CCTLDS = frozenset(
    {
        ".de",
        ".fr",
        ".it",
        ".nl",
        ".br",
        ".pt",
        ".pl",
        ".ru",
        ".jp",
        ".kr",
        ".se",
        ".no",
        ".dk",
        ".fi",
        ".tr",
    }
)


def classify_candidate_region_and_bucket(
    domain: str,
    language: str,
    *,
    seed_title: str = "",
    source: str = "",
    country_hint: str = "",
) -> tuple[str, str]:
    """Classifies a discovered candidate domain into (region, category_bucket)."""
    dom = str(domain or "").strip().lower()
    lang_key = _normalize_discovery_language(language)
    if (lang_key, dom) in CURATED_DIRECTORY_SEED_META_BY_LANG:
        return CURATED_DIRECTORY_SEED_META_BY_LANG[(lang_key, dom)]
    if dom in CURATED_DIRECTORY_SEED_META:
        meta_region, meta_bucket = CURATED_DIRECTORY_SEED_META[dom]
        if lang_key == "pt" and meta_region in LATAM_REGIONS:
            return ("BR", "br_podcast" if "podcast" in meta_bucket else "br_media")
        return meta_region, meta_bucket

    region = ""
    for suffix, reg in sorted(_TLD_REGION_MAP.items(), key=lambda kv: len(kv[0]), reverse=True):
        if dom.endswith(suffix):
            region = reg
            break
    if not region:
        region = str(country_hint or "").strip().upper()
    if not region:
        region = "GLOBAL"

    combined = f"{dom} {seed_title}".lower()
    if _TRIVIA_SIGNAL_RE.search(combined):
        return region, "football_trivia"

    if lang_key == "en":
        if region in US_NA_REGIONS or _US_NA_SIGNAL_RE.search(combined):
            return (region if region in US_NA_REGIONS else "US"), "us_na_media"
        return region, "football_media"

    is_podcast = "itunes_podcasts" in str(source or "").lower() or "podcast" in combined
    if lang_key == "pt":
        if region in BR_PT_REGIONS:
            return region, ("br_podcast" if is_podcast else "br_media")
        return region, ("football_podcast" if is_podcast else "football_media")

    # Spanish language classification
    if region in LATAM_REGIONS:
        return region, ("latam_podcast" if is_podcast else "latam_media")
    return region, ("football_podcast" if is_podcast else "football_media")


FOOTBALL_CORE_KEYWORDS_EN = (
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
    "transfermarkt",
    "starting xi",
    "striker",
    "midfielder",
    "goalkeeper",
    "matchday",
    "footy",
    "football quiz",
    "soccer trivia",
    "uefa",
    "fifa",
)

FOOTBALL_AMBIGUOUS_KEYWORDS_EN = (
    "trivia",
    "quiz",
    "club",
    "fc",
    "lineup",
    "transfers",
    "fixtures",
    "standings",
)

FOOTBALL_CORE_KEYWORDS_ES = (
    "futbol",
    "fútbol",
    "laliga",
    "la liga",
    "liga espanola",
    "liga española",
    "copa mundial",
    "mundial de futbol",
    "mundial de fútbol",
    "mundial 2026",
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
    "balon",
    "balón",
    "estadio",
    "seleccion",
    "selección",
    "libertadores",
    "primera division",
    "primera división",
)

FOOTBALL_AMBIGUOUS_KEYWORDS_ES = (
    "mundial",
    "fantasy",
    "trivia",
    "quiz",
    "champions",
)

FOOTBALL_CORE_KEYWORDS_PT = (
    "futebol",
    "brasileirao",
    "brasileirão",
    "campeonato brasileiro",
    "copa libertadores",
    "libertadores",
    "copa do brasil",
    "cartola",
    "cartola fc",
    "selecao brasileira",
    "seleção brasileira",
    "artilheiros",
    "artilheiro",
    "escalacao",
    "escalação",
    "escalacoes",
    "escalações",
    "transferencias",
    "transferências",
    "mercado da bola",
    "goleiro",
    "atacante",
    "meio-campista",
    "zagueiro",
    "rodada",
    "classificacao",
    "classificação",
    "estadio",
    "estádio",
    "flamengo",
    "palmeiras",
    "corinthians",
    "sao paulo",
    "são paulo",
)

FOOTBALL_AMBIGUOUS_KEYWORDS_PT = (
    "fantasy",
    "trivia",
    "quiz",
    "champions",
    "clube",
)

AMBIGUOUS_FOOTBALL_TERMS = frozenset(
    FOOTBALL_AMBIGUOUS_KEYWORDS_EN + FOOTBALL_AMBIGUOUS_KEYWORDS_ES + FOOTBALL_AMBIGUOUS_KEYWORDS_PT
)

PREFERRED_EMAIL_LOCAL_PREFIXES = (
    "partners",
    "partner",
    "partnerships",
    "parcerias",
    "editorial",
    "redaccion",
    "redacción",
    "redacao",
    "redação",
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
)

SCRIPT_STYLE_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1\s*>", re.IGNORECASE | re.DOTALL)
TAG_RE = re.compile(r"<[^>]+>")
META_DESC_RE = re.compile(
    r"""<meta\b[^>]*?(?:name|property)\s*=\s*["'](?:description|og:description|twitter:description)["'][^>]*?content\s*=\s*(?:"([^"]*)"|'([^']*)')""",
    re.IGNORECASE,
)
META_DESC_RE_REV = re.compile(
    r"""<meta\b[^>]*?content\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*?(?:name|property)\s*=\s*["'](?:description|og:description|twitter:description)["']""",
    re.IGNORECASE,
)
H1_TAG_RE = re.compile(r"<h1\b[^>]*>(.*?)</h1>", re.IGNORECASE | re.DOTALL)

# Negative topic exclusions: institutional unions / governing bodies are always rejected;
# geopolitics and non-football news/podcast networks are rejected when matched in prominent fields.
NEGATIVE_TOPIC_PATTERNS_INSTITUTIONAL = (
    re.compile(r"\bfifpro\b", re.IGNORECASE),
    re.compile(r"\bplayers['’]?\s+union\b", re.IGNORECASE),
    re.compile(r"\bworld\s+players\s+union\b", re.IGNORECASE),
    re.compile(r"\bsindicato\s+de\s+futbolistas\b", re.IGNORECASE),
    re.compile(r"\bcollective\s+bargaining\b", re.IGNORECASE),
    re.compile(r"\bgoverning\s+body\s+of\s+(?:world\s+)?(?:football|soccer)\b", re.IGNORECASE),
)

NEGATIVE_TOPIC_PATTERNS_OFFTOPIC = (
    re.compile(r"\bgeopol[ií]tic[as]?\b", re.IGNORECASE),
    re.compile(r"\borden\s+mundial\b", re.IGNORECASE),
    re.compile(r"\binternational\s+relations\b", re.IGNORECASE),
    re.compile(r"\brelaciones\s+internacionales\b", re.IGNORECASE),
    re.compile(r"\bforeign\s+policy\b", re.IGNORECASE),
    re.compile(r"\bpol[ií]tica\s+exterior\b", re.IGNORECASE),
    re.compile(r"\bpodcast\s+network\b", re.IGNORECASE),
    re.compile(r"\bred\s+de\s+podcasts?\b", re.IGNORECASE),
    re.compile(r"\baudio\s+network\b", re.IGNORECASE),
    re.compile(r"\bgeneral\s+news\s+network\b", re.IGNORECASE),
    re.compile(r"\bworld\s+news\s+(?:network|portal)\b", re.IGNORECASE),
    re.compile(r"\bnoticias\s+generales\b", re.IGNORECASE),
)


PT_ALLOWED_CCTLDS = frozenset({".br", ".pt"})


def is_excluded_discovery_domain(domain: str, language: str | None = None) -> bool:
    """Returns True if domain is a generic hosting, social, CDN, webmail, competitor, institutional, non-target ccTLD, or known parked domain."""
    normalized = str(domain or "").strip().lower().rstrip(".")
    if not normalized:
        return True
    if normalized in KNOWN_PARKED_OR_MISMATCHED_DOMAINS:
        return True
    lang_norm = str(language or "").strip().lower()
    allow_pt_cctlds = lang_norm in ("pt", "pt-br", "pt_br", "portuguese")
    for cctld in EXCLUDED_NON_TARGET_CCTLDS:
        if allow_pt_cctlds and cctld in PT_ALLOWED_CCTLDS:
            continue
        if normalized.endswith(cctld):
            return True
    for blocked in COMPETITOR_AND_INSTITUTIONAL_DOMAINS:
        if normalized == blocked or normalized.endswith(f".{blocked}"):
            return True
    for excluded in EXCLUDED_DISCOVERY_DOMAINS:
        if normalized == excluded or normalized.endswith(f".{excluded}"):
            return True
    for webmail in PUBLIC_WEBMAIL_DOMAINS:
        if normalized == webmail or normalized.endswith(f".{webmail}"):
            return True
    return False


def is_blocked_email_prefix(email: str) -> bool:
    """Returns True if the email local-part matches a blocked inbox prefix."""
    clean = str(email or "").strip().lower()
    if "@" not in clean:
        return True
    local_part = clean.rsplit("@", 1)[0].strip()
    return local_part in BLOCKED_PRIMARY_PREFIXES


def is_parked_html(html: str) -> bool:
    """Returns True if the fetched HTML contains domain-parking signatures."""
    return find_parked_html_signature(html) is not None


def select_primary_email(
    emails: list[str] | set[str],
    prospect_domain: str | None = None,
) -> tuple[str, list[str]]:
    """Filters out blocked prefixes / parked domains and selects the best outreach inbox.

    When prospect_domain is provided, accepted emails are prioritized by domain affinity:
      1. Same domain or subdomain of prospect_domain
      2. Public webmail domains (PUBLIC_WEBMAIL_DOMAINS)
      3. Unrelated third-party domains

    Within the highest available tier, PREFERRED_EMAIL_LOCAL_PREFIXES ordering and
    alphabetical tie-breaking are preserved.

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

    clean_prospect = str(prospect_domain or "").strip().lower().rstrip(".")
    if clean_prospect.startswith("www."):
        clean_prospect = clean_prospect[4:]

    if clean_prospect:
        same_domain_tier: list[str] = []
        webmail_tier: list[str] = []
        third_party_tier: list[str] = []

        for em in accepted:
            em_domain = em.rsplit("@", 1)[1].strip().rstrip(".")
            if em_domain == clean_prospect or em_domain.endswith(f".{clean_prospect}"):
                same_domain_tier.append(em)
            elif any(
                em_domain == wm or em_domain.endswith(f".{wm}") for wm in PUBLIC_WEBMAIL_DOMAINS
            ):
                webmail_tier.append(em)
            else:
                third_party_tier.append(em)

        pool = same_domain_tier or webmail_tier or third_party_tier
    else:
        pool = accepted

    for prefix in PREFERRED_EMAIL_LOCAL_PREFIXES:
        for em in pool:
            local = em.rsplit("@", 1)[0]
            if local == prefix or local.startswith(f"{prefix}.") or local.startswith(f"{prefix}_"):
                return em, rejected

    return pool[0], rejected


def score_football_relevance(
    domain: str,
    title: str,
    html: str,
    language: str = "en",
) -> dict[str, Any]:
    """Scores a site's football relevance using domain, title, meta description, H1 headings, and body text.

    Requires at least one core football keyword match in prominent signals (domain, <title>,
    meta description, or <h1> heading) and rejects institutional unions, geopolitics, and
    non-football news/podcast networks.
    """
    if not str(html or "").strip():
        return {
            "score": 0,
            "matched_terms": [],
            "is_relevant": False,
        }

    visible_html = SCRIPT_STYLE_RE.sub(" ", str(html or ""))
    meta_matches = META_DESC_RE.findall(visible_html) + META_DESC_RE_REV.findall(visible_html)
    meta_text = " ".join(html_module.unescape(m[0] or m[1]) for m in meta_matches)
    h1_matches = H1_TAG_RE.findall(visible_html)
    h1_text = " ".join(
        " ".join(html_module.unescape(TAG_RE.sub(" ", h)).split()) for h in h1_matches
    )
    body_text = " ".join(html_module.unescape(TAG_RE.sub(" ", visible_html)).split())[:8000]

    domain_lower = str(domain or "").lower()
    title_lower = str(title or "").lower()
    meta_lower = meta_text.lower()
    h1_lower = h1_text.lower()
    prominent_text = f"{domain_lower} {title_lower} {meta_lower} {h1_lower}"
    institutional_text = f"{prominent_text} {body_text[:2000].lower()}"
    content_lower = f"{meta_lower} {h1_lower} {body_text.lower()}"

    for neg_re in NEGATIVE_TOPIC_PATTERNS_INSTITUTIONAL:
        if neg_re.search(institutional_text):
            return {
                "score": 0,
                "matched_terms": [],
                "is_relevant": False,
                "rejected_reason": "institutional_or_union",
            }

    for neg_re in NEGATIVE_TOPIC_PATTERNS_OFFTOPIC:
        if neg_re.search(prominent_text):
            return {
                "score": 0,
                "matched_terms": [],
                "is_relevant": False,
                "rejected_reason": "off_topic_negative_signal",
            }

    lang_key = _normalize_discovery_language(language)
    if lang_key == "pt":
        core_keywords = tuple(
            dict.fromkeys(
                FOOTBALL_CORE_KEYWORDS_PT + FOOTBALL_CORE_KEYWORDS_EN + FOOTBALL_CORE_KEYWORDS_ES
            )
        )
        ambiguous_keywords = tuple(
            dict.fromkeys(
                FOOTBALL_AMBIGUOUS_KEYWORDS_PT
                + FOOTBALL_AMBIGUOUS_KEYWORDS_EN
                + FOOTBALL_AMBIGUOUS_KEYWORDS_ES
            )
        )
    elif lang_key == "es":
        core_keywords = tuple(dict.fromkeys(FOOTBALL_CORE_KEYWORDS_ES + FOOTBALL_CORE_KEYWORDS_EN))
        ambiguous_keywords = tuple(
            dict.fromkeys(FOOTBALL_AMBIGUOUS_KEYWORDS_ES + FOOTBALL_AMBIGUOUS_KEYWORDS_EN)
        )
    else:
        core_keywords = tuple(dict.fromkeys(FOOTBALL_CORE_KEYWORDS_EN + FOOTBALL_CORE_KEYWORDS_ES))
        ambiguous_keywords = tuple(
            dict.fromkeys(FOOTBALL_AMBIGUOUS_KEYWORDS_EN + FOOTBALL_AMBIGUOUS_KEYWORDS_ES)
        )
    keywords = tuple(dict.fromkeys(core_keywords + ambiguous_keywords))

    score = 0
    matched: list[str] = []
    has_prominent_core_match = False

    for kw in keywords:
        hit = False
        prominent_hit = False
        is_ambiguous = kw in AMBIGUOUS_FOOTBALL_TERMS
        boundary_pattern = rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])"
        if is_ambiguous:
            if re.search(boundary_pattern, domain_lower):
                score += 3
                hit = True
                prominent_hit = True
            elif re.search(boundary_pattern, title_lower):
                score += 2
                hit = True
                prominent_hit = True
            elif re.search(boundary_pattern, meta_lower) or re.search(boundary_pattern, h1_lower):
                score += 2
                hit = True
                prominent_hit = True
            elif re.search(boundary_pattern, content_lower):
                score += 1
                hit = True
        else:
            if kw in domain_lower:
                score += 3
                hit = True
                prominent_hit = True
            elif re.search(boundary_pattern, title_lower):
                score += 2
                hit = True
                prominent_hit = True
            elif re.search(boundary_pattern, meta_lower) or re.search(boundary_pattern, h1_lower):
                score += 2
                hit = True
                prominent_hit = True
            elif re.search(boundary_pattern, content_lower):
                score += 1
                hit = True

        if hit:
            matched.append(kw)
            if not is_ambiguous and prominent_hit:
                has_prominent_core_match = True
            if len(matched) >= 12:
                break

    return {
        "score": score,
        "matched_terms": matched,
        "is_relevant": bool(has_prominent_core_match and score >= MIN_FOOTBALL_RELEVANCE_SCORE),
    }


def _extract_domain_from_url(
    url: str,
    normalize_domain: Callable[[str], str],
    *,
    language: str | None = None,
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
    if is_excluded_discovery_domain(domain, language=language):
        return None
    return domain


def _normalize_dedupe_domains(
    dedupe_domains: Iterable[str] | None,
    normalize_domain: Callable[[str], str],
) -> set[str]:
    """Normalizes an optional iterable of known domains for dedupe-aware crawling."""
    known: set[str] = set()
    for raw_dom in dedupe_domains or ():
        try:
            known.add(normalize_domain(str(raw_dom)))
        except ValueError:
            cleaned = str(raw_dom or "").strip().lower().rstrip(".")
            if cleaned:
                known.add(cleaned)
    return known


def _parse_retry_after_seconds(value: str | None) -> float | None:
    """Parses a numeric Retry-After header value into non-negative seconds."""
    if not value:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    try:
        seconds = float(raw)
    except ValueError:
        return None
    return max(0.0, seconds) if math.isfinite(seconds) else None


def _http_get_text_with_status(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: int = 10,
    max_bytes: int = 512 * 1024,
) -> tuple[str | None, int | None, float | None]:
    """Fetches text from allowlisted public API endpoints, returning (body, status_code, retry_after)."""
    parsed = urllib.parse.urlsplit(str(url or "").strip())
    if (
        parsed.scheme.lower() != "https"
        or parsed.username is not None
        or parsed.password is not None
        or f"https://{parsed.netloc.lower()}{parsed.path}" not in ALLOWED_PUBLIC_API_URLS
    ):
        return None, None, None

    req_headers = {"User-Agent": USER_AGENT}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read(max_bytes)
            status = getattr(resp, "status", 200)
            return raw.decode("utf-8", errors="ignore"), status, None
    except urllib.error.HTTPError as exc:
        retry_after = _parse_retry_after_seconds(
            exc.headers.get("Retry-After") if exc.headers else None
        )
        return None, exc.code, retry_after
    except Exception:
        return None, None, None


def _http_get_text(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: int = 10,
    max_bytes: int = 512 * 1024,
) -> str | None:
    """Fetches text from fixed allowlisted public API endpoints only (iTunes Search, Wikidata)."""
    body, _status, _retry_after = _http_get_text_with_status(
        url,
        headers=headers,
        timeout=timeout,
        max_bytes=max_bytes,
    )
    return body


def parse_itunes_podcast_payload(
    payload: dict[str, Any],
    normalize_domain: Callable[[str], str],
    rss_fetcher: Callable[[str], str | None] | None = None,
    max_rss_fetches: int = 8,
    dedupe_domains: Iterable[str] | None = None,
    fetched_feed_urls: dict[str, str | None] | set[str] | None = None,
    language: str | None = None,
) -> list[dict[str, str]]:
    """Extracts candidate football domains from an Apple iTunes Search API JSON response."""
    results = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(results, list):
        return []

    known = _normalize_dedupe_domains(dedupe_domains, normalize_domain)
    feed_cache: dict[str, str | None] | set[str] = (
        fetched_feed_urls if fetched_feed_urls is not None else {}
    )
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
        ]

        domain: str | None = None
        for url in website_candidates:
            domain = _extract_domain_from_url(url, normalize_domain, language=language)
            if domain:
                break

        if domain and domain in known:
            continue

        # Never treat feedUrl hosts as prospect websites; resolve publisher website from RSS <link>
        if not domain and feed_url and rss_fetcher:
            if feed_url in feed_cache:
                if isinstance(feed_cache, dict):
                    domain = feed_cache[feed_url]
            elif rss_fetches_done < max_rss_fetches:
                rss_fetches_done += 1
                rss_xml = rss_fetcher(feed_url)
                if rss_xml:
                    domain = extract_website_domain_from_rss(
                        rss_xml, normalize_domain, language=language
                    )
                if isinstance(feed_cache, dict):
                    feed_cache[feed_url] = domain
                else:
                    feed_cache.add(feed_url)

        if domain and domain not in seen and domain not in known:
            seen.add(domain)
            candidates.append(
                {
                    "domain": domain,
                    "source": "itunes_podcasts",
                    "seed_title": title,
                }
            )

    return candidates


def _current_rotation_week() -> int:
    """Returns a deterministic monotonic UTC ISO week index for weekly rotation."""
    iso = datetime.datetime.now(datetime.UTC).isocalendar()
    return iso.year * 53 + iso.week


def _rotate_sequence(items: tuple[str, ...] | list[str], offset: int) -> list[str]:
    """Rotates a sequence deterministically by offset positions."""
    seq = list(items)
    if not seq:
        return seq
    shift = int(offset) % len(seq)
    if shift == 0:
        return seq
    return seq[shift:] + seq[:shift]


def select_rotated_seeds(
    seed_domains: Iterable[str],
    normalize_domain: Callable[[str], str],
    *,
    max_seeds: int | None = None,
    step: int = 4,
    rotation_week: int | None = None,
    language: str | None = None,
) -> list[str]:
    """Normalizes, deduplicates, filters excluded seeds, and rotates selection by week."""
    eligible: list[str] = []
    seen: set[str] = set()
    for raw_seed in seed_domains:
        try:
            seed = normalize_domain(str(raw_seed))
        except ValueError:
            continue
        if not seed or seed in seen or is_excluded_discovery_domain(seed, language=language):
            continue
        seen.add(seed)
        eligible.append(seed)

    if not eligible:
        return []

    week = _current_rotation_week() if rotation_week is None else int(rotation_week)
    stride = max(1, int(step))
    rotated = _rotate_sequence(eligible, week * stride)
    if max_seeds is not None:
        return rotated[: max(0, int(max_seeds))]
    return rotated


def extract_website_domain_from_rss(
    rss_xml: str,
    normalize_domain: Callable[[str], str],
    *,
    language: str | None = None,
) -> str | None:
    """Extracts the publisher domain from an RSS <channel><link> or Atom <feed><link> header."""
    if not rss_xml:
        return None

    item_match = _RSS_ITEM_TAG_RE.search(rss_xml)
    header_xml = rss_xml[: item_match.start()] if item_match else rss_xml

    # 1. Incremental XML parsing of the channel/feed header fragment before <item>/<entry>
    parser = ET.XMLPullParser(["start", "end"])
    try:
        parser.feed(header_xml)
    except ET.ParseError:
        pass

    stack: list[str] = []
    atom_alternate_domain: str | None = None
    atom_default_domain: str | None = None
    atom_other_domain: str | None = None
    try:
        for event, elem in parser.read_events():
            tag = elem.tag.rsplit("}", 1)[-1].lower() if isinstance(elem.tag, str) else ""
            if event == "start":
                stack.append(tag)
            elif event == "end":
                if len(stack) >= 2 and stack[-1] == "link":
                    parent = stack[-2]
                    if parent == "channel" and elem.text and elem.text.strip():
                        domain = _extract_domain_from_url(
                            elem.text.strip(), normalize_domain, language=language
                        )
                        if domain:
                            return domain
                    elif parent == "feed":
                        href = (elem.attrib.get("href") or "").strip()
                        rel = (elem.attrib.get("rel") or "").strip().lower()
                        if href and rel != "self":
                            domain = _extract_domain_from_url(
                                href, normalize_domain, language=language
                            )
                            if domain:
                                if rel == "alternate" and atom_alternate_domain is None:
                                    atom_alternate_domain = domain
                                elif not rel and atom_default_domain is None:
                                    atom_default_domain = domain
                                elif atom_other_domain is None:
                                    atom_other_domain = domain
                if stack:
                    stack.pop()
    except ET.ParseError:
        pass

    if atom_alternate_domain or atom_default_domain or atom_other_domain:
        return atom_alternate_domain or atom_default_domain or atom_other_domain

    # 2. Regex fallback when truncation cuts mid-tag or header XML is malformed before <link>
    channel_match = _RSS_CHANNEL_OPEN_RE.search(header_xml)
    if channel_match:
        channel_header = _RSS_IMAGE_BLOCK_RE.sub("", header_xml[channel_match.start() :])
        for raw_link in _RSS_LINK_TAG_RE.findall(channel_header):
            cdata_match = _CDATA_WRAPPER_RE.match(raw_link)
            cleaned = cdata_match.group(1) if cdata_match else html_module.unescape(raw_link)
            cleaned = cleaned.strip()
            if cleaned:
                domain = _extract_domain_from_url(cleaned, normalize_domain, language=language)
                if domain:
                    return domain

    feed_match = _ATOM_FEED_OPEN_RE.search(header_xml)
    if feed_match:
        feed_header = header_xml[feed_match.start() :]
        fallback_alt: str | None = None
        fallback_default: str | None = None
        fallback_other: str | None = None
        for attr_str in _ATOM_LINK_TAG_RE.findall(feed_header):
            attrs = {
                name.lower(): html_module.unescape(v1 or v2).strip()
                for name, v1, v2 in _XML_ATTR_RE.findall(attr_str)
            }
            href = attrs.get("href", "")
            rel = attrs.get("rel", "").lower()
            if not href or rel == "self":
                continue
            domain = _extract_domain_from_url(href, normalize_domain, language=language)
            if not domain:
                continue
            if rel == "alternate" and fallback_alt is None:
                fallback_alt = domain
            elif not rel and fallback_default is None:
                fallback_default = domain
            elif fallback_other is None:
                fallback_other = domain
        return fallback_alt or fallback_default or fallback_other

    return None


def _accepts_keyword_arg(fn: Callable[..., Any], arg_name: str) -> bool:
    """Returns True if callable `fn` accepts `arg_name` as a keyword argument."""
    try:
        params = inspect.signature(fn).parameters.values()
    except (TypeError, ValueError):
        return False
    return any(
        p.kind == inspect.Parameter.VAR_KEYWORD
        or (
            p.name == arg_name
            and p.kind
            in (
                inspect.Parameter.POSITIONAL_OR_KEYWORD,
                inspect.Parameter.KEYWORD_ONLY,
            )
        )
        for p in params
    )


def discover_itunes_podcast_domains(
    language: str,
    normalize_domain: Callable[[str], str],
    *,
    fetch_url_fn: Callable[..., tuple[str | None, str]] | None = None,
    limit: int = 20,
    timeout: int = 10,
    http_get: Callable[..., Any] = _http_get_text,
    countries: tuple[str, ...] | None = None,
    time_budget_seconds: float | None = DEFAULT_ITUNES_TIME_BUDGET_SECONDS,
    rotation_week: int | None = None,
    dedupe_domains: Iterable[str] | None = None,
    request_delay_seconds: float = DEFAULT_ITUNES_REQUEST_DELAY_SECONDS,
    max_rate_limit_retries: int = 2,
    max_consecutive_rate_limits: int = 3,
    backoff_base_seconds: float = 1.0,
    max_backoff_seconds: float = 8.0,
) -> list[dict[str, str]]:
    """Queries the free Apple iTunes Podcast Search API across multi-country EN/ES/PT storefronts."""
    if limit <= 0:
        return []

    lang_key = _normalize_discovery_language(language)
    base_storefronts = tuple(countries) if countries else ITUNES_COUNTRY_STOREFRONTS[lang_key]
    if not base_storefronts:
        base_storefronts = ITUNES_COUNTRY_STOREFRONTS[lang_key]
    base_terms = ITUNES_SEARCH_TERMS[lang_key]

    week = _current_rotation_week() if rotation_week is None else int(rotation_week)
    storefronts = tuple(_rotate_sequence(base_storefronts, week))
    terms = tuple(_rotate_sequence(base_terms, week))
    known = _normalize_dedupe_domains(dedupe_domains, normalize_domain)
    pacing_delay = max(0.0, float(request_delay_seconds))
    retry_cap = max(0, int(max_rate_limit_retries))
    consecutive_limit_cap = max(1, int(max_consecutive_rate_limits))
    backoff_base = max(0.0, float(backoff_base_seconds))
    backoff_cap = max(backoff_base, float(max_backoff_seconds))

    deadline: float | None = (
        time.monotonic() + max(0.0, float(time_budget_seconds))
        if time_budget_seconds is not None
        else None
    )

    def _budget_expired() -> bool:
        return deadline is not None and time.monotonic() >= deadline

    def _sleep_within_budget(seconds: float) -> bool:
        if seconds <= 0:
            return not _budget_expired()
        if deadline is not None:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or seconds >= remaining:
                return False
        time.sleep(seconds)
        return not _budget_expired()

    def _fetch_itunes(
        req_url: str, req_timeout: int
    ) -> tuple[str | None, int | None, float | None]:
        if http_get is _http_get_text:
            return _http_get_text_with_status(req_url, timeout=req_timeout)
        try:
            result = http_get(req_url, timeout=req_timeout)
        except urllib.error.HTTPError as exc:
            retry_after = _parse_retry_after_seconds(
                exc.headers.get("Retry-After") if exc.headers else None
            )
            return None, exc.code, retry_after
        if isinstance(result, tuple):
            if len(result) == 3:
                return result[0], result[1], result[2]
            if len(result) == 2:
                return result[0], result[1], None
        return result, (200 if result is not None else None), None

    discovered: list[dict[str, str]] = []
    seen: set[str] = set()
    fetched_feed_urls: dict[str, str | None] = {}
    per_country_counts: dict[str, int] = {c: 0 for c in storefronts}
    per_country_cap = max(2, math.ceil(limit / len(storefronts)))

    rss_fetcher: Callable[[str], str | None] | None = None
    if fetch_url_fn is not None:
        rss_timeout = min(timeout, 6)
        supports_cross_host_redirects = _accepts_keyword_arg(
            fetch_url_fn, "allow_cross_host_redirects"
        )

        def _fetch_rss(feed_u: str) -> str | None:
            effective_timeout = rss_timeout
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                effective_timeout = max(1, min(rss_timeout, int(math.ceil(remaining))))
            fetch_kwargs: dict[str, Any] = {
                "timeout": effective_timeout,
                "max_bytes": RSS_HEADER_MAX_BYTES,
                "allowed_content_types": RSS_ALLOWED_CONTENT_TYPES,
            }
            if supports_cross_host_redirects:
                fetch_kwargs["allow_cross_host_redirects"] = True
            body, _ = fetch_url_fn(feed_u, **fetch_kwargs)
            return body

        rss_fetcher = _fetch_rss

    requests_made = 0
    consecutive_rate_limits = 0
    stop_due_to_rate_limit = False

    # Interleave storefronts per search term so every country storefront gets fair coverage.
    for term in terms:
        if len(discovered) >= limit or _budget_expired() or stop_due_to_rate_limit:
            break
        for country in storefronts:
            if len(discovered) >= limit or _budget_expired() or stop_due_to_rate_limit:
                break
            if per_country_counts[country] >= per_country_cap:
                continue

            if requests_made > 0 and pacing_delay > 0:
                if not _sleep_within_budget(pacing_delay):
                    break

            query = urllib.parse.urlencode(
                {
                    "term": term,
                    "media": "podcast",
                    "entity": "podcast",
                    "country": country,
                    "limit": min(25, max(8, per_country_cap * 2)),
                }
            )
            req_url = f"{ITUNES_SEARCH_URL}?{query}"

            raw: str | None = None
            rate_limited = False
            for attempt in range(retry_cap + 1):
                if _budget_expired():
                    break
                effective_timeout = timeout
                if deadline is not None:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    effective_timeout = max(1, min(timeout, int(math.ceil(remaining))))
                requests_made += 1
                body, status_code, retry_after = _fetch_itunes(req_url, effective_timeout)
                if status_code in (429, 403):
                    rate_limited = True
                    if attempt < retry_cap:
                        backoff = min(backoff_cap, backoff_base * (2**attempt))
                        if retry_after is not None:
                            backoff = min(backoff_cap, max(backoff, retry_after))
                        if not _sleep_within_budget(backoff):
                            break
                        continue
                    break
                rate_limited = False
                raw = body
                break

            if rate_limited:
                consecutive_rate_limits += 1
                if consecutive_rate_limits >= consecutive_limit_cap:
                    stop_due_to_rate_limit = True
                    break
                continue

            consecutive_rate_limits = 0
            if not raw or _budget_expired():
                continue
            try:
                payload = json.loads(raw)
            except json.JSONDecodeError:
                continue

            parsed = parse_itunes_podcast_payload(
                payload,
                normalize_domain,
                rss_fetcher=rss_fetcher,
                max_rss_fetches=5,
                dedupe_domains=known | seen,
                fetched_feed_urls=fetched_feed_urls,
                language=lang_key,
            )
            for item in parsed:
                if item["domain"] not in seen and item["domain"] not in known:
                    seen.add(item["domain"])
                    region, bucket = classify_candidate_region_and_bucket(
                        item["domain"],
                        lang_key,
                        seed_title=f"{item.get('seed_title', '')} {term}",
                        source="itunes_podcasts",
                        country_hint=country,
                    )
                    item["language"] = lang_key
                    item["region"] = region
                    item["category_bucket"] = bucket
                    item["storefront"] = country
                    discovered.append(item)
                    per_country_counts[country] += 1
                    if len(discovered) >= limit or per_country_counts[country] >= per_country_cap:
                        break

    return discovered


def parse_wikidata_sparql_payload(
    payload: dict[str, Any],
    normalize_domain: Callable[[str], str],
    *,
    language: str | None = None,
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
        domain = _extract_domain_from_url(website_val, normalize_domain, language=language)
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
    dedupe_domains: Iterable[str] | None = None,
    rotation_week: int | None = None,
    time_budget_seconds: float | None = None,
) -> list[dict[str, str]]:
    """Queries Wikidata SPARQL for association football websites/publications in EN, ES, or PT."""
    if limit <= 0:
        return []

    lang_key = _normalize_discovery_language(language)
    lang_qid = {"es": "Q1321", "pt": "Q5146"}.get(lang_key, "Q1860")  # Spanish, Portuguese, English
    page_size = max(1, min(100, int(limit) * 2))
    week = _current_rotation_week() if rotation_week is None else int(rotation_week)
    offset = (week % WIKIDATA_MAX_ROTATION_PAGES) * page_size
    known = _normalize_dedupe_domains(dedupe_domains, normalize_domain)
    deadline: float | None = (
        time.monotonic() + max(0.0, float(time_budget_seconds))
        if time_budget_seconds is not None
        else None
    )

    headers = {
        "Accept": "application/sparql-results+json",
        "User-Agent": "PlaymakerOutreachDiscovery/1.0 (https://playmaker.best)",
    }

    def _query_page(page_offset: int) -> dict[str, Any] | None:
        effective_timeout = timeout
        if deadline is not None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            effective_timeout = max(1, min(timeout, int(math.ceil(remaining))))
        sparql = (
            "SELECT DISTINCT ?item ?itemLabel ?website WHERE { "
            "  ?item wdt:P921 wd:Q2736 ; "
            "        wdt:P856 ?website . "
            f"  ?item wdt:P407 wd:{lang_qid} . "
            f'  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "{lang_key},en". }} '
            f"}} ORDER BY ?item LIMIT {page_size} OFFSET {page_offset}"
        )
        query = urllib.parse.urlencode({"query": sparql, "format": "json"})
        raw = http_get(
            f"{WIKIDATA_SPARQL_URL}?{query}",
            headers=headers,
            timeout=effective_timeout,
        )
        if not raw:
            return None
        try:
            parsed_json = json.loads(raw)
        except json.JSONDecodeError:
            return None
        return parsed_json if isinstance(parsed_json, dict) else None

    payload = _query_page(offset)
    if payload is None:
        return []

    bindings = (
        payload.get("results", {}).get("bindings", [])
        if isinstance(payload.get("results"), dict)
        else []
    )
    if offset > 0 and (not isinstance(bindings, list) or len(bindings) == 0):
        fallback_payload = _query_page(0)
        if fallback_payload is not None:
            payload = fallback_payload

    parsed = [
        item
        for item in parse_wikidata_sparql_payload(payload, normalize_domain, language=lang_key)
        if item["domain"] not in known
    ]
    out: list[dict[str, str]] = []
    for item in parsed[:limit]:
        region, bucket = classify_candidate_region_and_bucket(
            item["domain"],
            lang_key,
            seed_title=item.get("seed_title", ""),
            source="wikidata_sparql",
        )
        item["language"] = lang_key
        item["region"] = region
        item["category_bucket"] = bucket
        out.append(item)
    return out


def get_curated_directory_seeds(
    language: str,
    normalize_domain: Callable[[str], str],
) -> list[dict[str, str]]:
    """Returns curated football trivia/fantasy/media seed domains for EN, ES, or PT."""
    lang_key = _normalize_discovery_language(language)
    seeds: list[dict[str, str]] = []
    seen: set[str] = set()
    for raw_domain in CURATED_DIRECTORY_SEEDS[lang_key]:
        try:
            domain = normalize_domain(raw_domain)
        except ValueError:
            continue
        if is_excluded_discovery_domain(domain, language=lang_key) or domain in seen:
            continue
        seen.add(domain)
        region, bucket = classify_candidate_region_and_bucket(
            domain,
            lang_key,
            source="curated_directory",
        )
        seeds.append(
            {
                "domain": domain,
                "language": lang_key,
                "source": "curated_directory",
                "seed_title": "",
                "region": region,
                "category_bucket": bucket,
            }
        )
    return seeds


class _OutboundAnchorExtractor(HTMLParser):
    """Extracts href attribute values from <a> tags outside <head>, <script>, and <style>."""

    _IGNORED_BLOCKS = frozenset({"head", "script", "style"})

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.hrefs: list[str] = []
        self._ignored_counts: dict[str, int] = {tag: 0 for tag in self._IGNORED_BLOCKS}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_lower = tag.lower()
        if tag_lower == "body":
            self._ignored_counts["head"] = 0
            return
        if tag_lower in self._IGNORED_BLOCKS:
            self._ignored_counts[tag_lower] += 1
            return
        if tag_lower != "a" or any(self._ignored_counts.values()):
            return
        for attr_name, attr_val in attrs:
            if attr_name and attr_name.lower() == "href" and attr_val:
                cleaned = attr_val.strip()
                if cleaned:
                    self.hrefs.append(cleaned)
                break

    def handle_endtag(self, tag: str) -> None:
        tag_lower = tag.lower()
        if tag_lower in self._IGNORED_BLOCKS and self._ignored_counts[tag_lower] > 0:
            self._ignored_counts[tag_lower] -= 1


def extract_outbound_domains_from_html(
    html: str,
    source_domain: str,
    normalize_domain: Callable[[str], str],
    *,
    max_links: int = 8,
    dedupe_domains: Iterable[str] | None = None,
    language: str | None = None,
) -> list[str]:
    """Extracts bounded outbound public domains from <a> href attributes outside head/script/style."""
    if not html or max_links <= 0:
        return []
    known = _normalize_dedupe_domains(dedupe_domains, normalize_domain)
    parser = _OutboundAnchorExtractor()
    parser.feed(html)
    parser.close()
    found: list[str] = []
    seen: set[str] = {source_domain} | known
    for href in parser.hrefs:
        if not href or not href.lower().startswith(("http://", "https://")):
            continue
        domain = _extract_domain_from_url(href, normalize_domain, language=language)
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
    rotation_week: int | None = None,
    dedupe_domains: Iterable[str] | None = None,
    time_budget_seconds: float | None = None,
) -> list[dict[str, str]]:
    """Crawls bounded outbound links from verified lead homepages using SSRF-safe fetch_url."""
    if limit <= 0:
        return []

    lang_key = _normalize_discovery_language(language)
    known = _normalize_dedupe_domains(dedupe_domains, normalize_domain)
    discovered: list[dict[str, str]] = []
    seen: set[str] = set()
    deadline: float | None = (
        time.monotonic() + max(0.0, float(time_budget_seconds))
        if time_budget_seconds is not None
        else None
    )

    selected_seeds = select_rotated_seeds(
        seed_domains,
        normalize_domain,
        max_seeds=max_seeds,
        step=max_seeds,
        rotation_week=rotation_week,
        language=lang_key,
    )

    for seed in selected_seeds:
        if len(discovered) >= limit:
            break
        if deadline is not None and time.monotonic() >= deadline:
            break
        html, _ = fetch_url_fn(f"https://{seed}")
        if not html:
            continue
        outbound = extract_outbound_domains_from_html(
            html,
            seed,
            normalize_domain,
            max_links=max_per_seed,
            dedupe_domains=known | seen,
            language=lang_key,
        )
        for dom in outbound:
            if dom not in seen and dom not in known:
                seen.add(dom)
                region, bucket = classify_candidate_region_and_bucket(
                    dom,
                    lang_key,
                    source=f"outbound:{seed}",
                )
                discovered.append(
                    {
                        "domain": dom,
                        "language": lang_key,
                        "source": f"outbound:{seed}",
                        "seed_title": "",
                        "region": region,
                        "category_bucket": bucket,
                    }
                )
                if len(discovered) >= limit:
                    break

    return discovered


def _compute_quota_plan(
    language: str,
    max_candidates: int,
    quota_targets: dict[str, Any] | None = None,
) -> tuple[dict[str, int], dict[str, int], int]:
    """Computes integer category targets, regional targets, and per-region cap."""
    lang_key = _normalize_discovery_language(language)
    cfg = quota_targets if quota_targets is not None else DEFAULT_DISCOVERY_QUOTAS[lang_key]

    category_targets: dict[str, int] = {}
    if isinstance(cfg.get("category_counts"), dict):
        for k, v in cfg["category_counts"].items():
            category_targets[str(k)] = max(0, int(v))
    else:
        for k, share in (cfg.get("category_shares") or {}).items():
            if float(share) > 0:
                category_targets[str(k)] = max(1, int(round(max_candidates * float(share))))

    region_targets: dict[str, int] = {}
    if isinstance(cfg.get("region_counts"), dict):
        for k, v in cfg["region_counts"].items():
            region_targets[str(k).upper()] = max(0, int(v))
    else:
        for k, share in (cfg.get("region_shares") or {}).items():
            if float(share) > 0:
                region_targets[str(k).upper()] = max(1, int(round(max_candidates * float(share))))

    if "max_per_region" in cfg:
        max_per_region = max(1, int(cfg["max_per_region"]))
    else:
        max_share = float(cfg.get("max_region_share", 0.5))
        max_per_region = max(1, math.ceil(max_candidates * max_share))

    return category_targets, region_targets, max_per_region


def _select_candidates_with_quotas(
    pool: list[dict[str, str]],
    language: str,
    max_candidates: int,
    quota_targets: dict[str, Any] | None = None,
) -> tuple[list[dict[str, str]], dict[str, Any]]:
    """Selects up to max_candidates from pool while enforcing category & regional quotas."""
    category_targets, region_targets, max_per_region = _compute_quota_plan(
        language, max_candidates, quota_targets
    )
    selected: list[dict[str, str]] = []
    selected_domains: set[str] = set()
    region_counts: dict[str, int] = {}
    category_counts: dict[str, int] = {}

    def _can_take(item: dict[str, str], *, enforce_cap: bool) -> bool:
        if len(selected) >= max_candidates:
            return False
        dom = item["domain"]
        if dom in selected_domains:
            return False
        reg = item.get("region", "GLOBAL")
        if enforce_cap and reg != "GLOBAL" and region_counts.get(reg, 0) >= max_per_region:
            return False
        return True

    def _take(item: dict[str, str]) -> None:
        selected.append(item)
        selected_domains.add(item["domain"])
        reg = item.get("region", "GLOBAL")
        cat = item.get("category_bucket", "football_media")
        region_counts[reg] = region_counts.get(reg, 0) + 1
        category_counts[cat] = category_counts.get(cat, 0) + 1

    # Pass 1: Interleave Pass 1a category targets and Pass 1b regional targets in round-robin
    # order so linear scanning up to max_prospects does not starve regional targets.
    cat_keys = [k for k, target in category_targets.items() if target > 0]
    reg_keys = [k for k, target in region_targets.items() if target > 0]
    interleaved_slots: list[tuple[str, str]] = []
    max_len = max(len(cat_keys), len(reg_keys))
    for idx in range(max_len):
        if idx < len(cat_keys):
            interleaved_slots.append(("category", cat_keys[idx]))
        if idx < len(reg_keys):
            interleaved_slots.append(("region", reg_keys[idx]))

    while len(selected) < max_candidates and interleaved_slots:
        progress = False
        for kind, key in interleaved_slots:
            if len(selected) >= max_candidates:
                break
            if kind == "category":
                if category_counts.get(key, 0) >= category_targets[key]:
                    continue
                for item in pool:
                    if item.get("category_bucket") == key and _can_take(item, enforce_cap=True):
                        _take(item)
                        progress = True
                        break
            else:
                if region_counts.get(key, 0) >= region_targets[key]:
                    continue
                for item in pool:
                    if item.get("region") == key and _can_take(item, enforce_cap=True):
                        _take(item)
                        progress = True
                        break
        if not progress:
            break

    # Pass 2a: Backfill remaining slots while respecting per-region cap
    for item in pool:
        if len(selected) >= max_candidates:
            break
        if _can_take(item, enforce_cap=True):
            _take(item)

    # Pass 2b: If pool still has items and budget remains, backfill remaining slots without cap
    for item in pool:
        if len(selected) >= max_candidates:
            break
        if _can_take(item, enforce_cap=False):
            _take(item)

    summary = {
        "language": _normalize_discovery_language(language),
        "max_candidates": max_candidates,
        "pool_size": len(pool),
        "selected_count": len(selected),
        "max_per_region": max_per_region,
        "category_targets": category_targets,
        "region_targets": region_targets,
        "by_category_bucket": dict(sorted(category_counts.items())),
        "by_region": dict(sorted(region_counts.items())),
    }
    return selected, summary


def discover_candidate_domains(
    language: str,
    normalize_domain: Callable[[str], str],
    fetch_url_fn: Callable[..., tuple[str | None, str]],
    *,
    max_candidates: int = 40,
    verified_seed_domains: list[str] | None = None,
    dedupe_domains: Iterable[str] | None = None,
    sources: tuple[str, ...] = ("itunes", "wikidata", "outbound", "curated"),
    http_get: Callable[..., Any] = _http_get_text,
    quota_targets: dict[str, Any] | None = None,
    quota_summary_out: dict[str, Any] | None = None,
    rotation_week: int | None = None,
    time_budget_seconds: float | None = None,
    deadline: float | None = None,
) -> list[dict[str, str]]:
    """Aggregates, tags, deduplicates, and quota-allocates candidate domains from free sources."""
    lang_key = _normalize_discovery_language(language)
    if max_candidates <= 0:
        if quota_summary_out is not None:
            quota_summary_out.clear()
            quota_summary_out.update(
                {
                    "language": lang_key,
                    "max_candidates": 0,
                    "pool_size": 0,
                    "selected_count": 0,
                    "by_category_bucket": {},
                    "by_region": {},
                }
            )
        return []

    pool: list[dict[str, str]] = []
    seen: set[str] = set()
    known_domains = _normalize_dedupe_domains(dedupe_domains, normalize_domain)

    effective_deadline: float | None = deadline
    if time_budget_seconds is not None:
        budget_deadline = time.monotonic() + max(0.0, float(time_budget_seconds))
        effective_deadline = (
            min(effective_deadline, budget_deadline)
            if effective_deadline is not None
            else budget_deadline
        )

    def _remaining_seconds() -> float | None:
        if effective_deadline is None:
            return None
        return effective_deadline - time.monotonic()

    def _extend_pool(items: list[dict[str, str]]) -> None:
        for item in items:
            dom = item.get("domain", "")
            if (
                not dom
                or dom in seen
                or dom in known_domains
                or is_excluded_discovery_domain(dom, language=lang_key)
            ):
                continue
            seen.add(dom)
            if "region" not in item or "category_bucket" not in item:
                region, bucket = classify_candidate_region_and_bucket(
                    dom,
                    lang_key,
                    seed_title=item.get("seed_title", ""),
                    source=item.get("source", ""),
                    country_hint=item.get("storefront", ""),
                )
                item = {**item, "region": region, "category_bucket": bucket}
            pool.append(item)

    per_source_limit = max(12, max_candidates)
    for source in sources:
        remaining = _remaining_seconds()
        if source != "curated" and remaining is not None and remaining <= 0:
            continue
        if source == "itunes":
            itunes_kwargs: dict[str, Any] = {
                "fetch_url_fn": fetch_url_fn,
                "limit": per_source_limit,
                "http_get": http_get,
                "dedupe_domains": known_domains,
                "rotation_week": rotation_week,
            }
            if remaining is not None:
                itunes_kwargs["time_budget_seconds"] = min(
                    DEFAULT_ITUNES_TIME_BUDGET_SECONDS, remaining
                )
            _extend_pool(
                discover_itunes_podcast_domains(
                    lang_key,
                    normalize_domain,
                    **itunes_kwargs,
                )
            )
        elif source == "wikidata":
            wikidata_kwargs: dict[str, Any] = {
                "limit": per_source_limit,
                "http_get": http_get,
                "dedupe_domains": known_domains,
                "rotation_week": rotation_week,
            }
            if remaining is not None:
                wikidata_kwargs["time_budget_seconds"] = min(
                    DEFAULT_WIKIDATA_TIME_BUDGET_SECONDS, remaining
                )
            _extend_pool(
                discover_wikidata_football_domains(
                    lang_key,
                    normalize_domain,
                    **wikidata_kwargs,
                )
            )
        elif source == "outbound" and verified_seed_domains:
            outbound_kwargs: dict[str, Any] = {
                "limit": max(10, max_candidates // 2),
                "dedupe_domains": known_domains,
                "rotation_week": rotation_week,
            }
            if remaining is not None:
                outbound_kwargs["time_budget_seconds"] = min(
                    DEFAULT_OUTBOUND_TIME_BUDGET_SECONDS, remaining
                )
            _extend_pool(
                discover_outbound_links(
                    verified_seed_domains,
                    lang_key,
                    normalize_domain,
                    fetch_url_fn,
                    **outbound_kwargs,
                )
            )
        elif source == "curated":
            _extend_pool(get_curated_directory_seeds(lang_key, normalize_domain))

    selected, summary = _select_candidates_with_quotas(
        pool,
        lang_key,
        max_candidates,
        quota_targets=quota_targets,
    )
    if quota_summary_out is not None:
        quota_summary_out.clear()
        quota_summary_out.update(summary)
    return selected

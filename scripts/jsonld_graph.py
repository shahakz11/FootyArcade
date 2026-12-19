#!/usr/bin/env python3
"""
scripts/jsonld_graph.py — Shared Canonical JSON-LD Entity Graph Builder
=======================================================================
Single source of truth for Playmaker's canonical Schema.org JSON-LD nodes
across all 62 bilingual English and Spanish pages:
  - Organization (@id: https://playmaker.best/#organization)
  - WebSite      (@id: https://playmaker.best/#website)
  - BreadcrumbList (with optional @id)
  - Synchronized datePublished / dateModified helpers matching sitemap.xml
"""

import json
import os
import re
import subprocess
from datetime import UTC, datetime

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SITE_URL = "https://playmaker.best"
LOGO_URL = f"{SITE_URL}/assets/logo.png"
SOCIAL_SHARE_URL = f"{SITE_URL}/assets/social_share.png"
ORG_ID = f"{SITE_URL}/#organization"
WEBSITE_ID = f"{SITE_URL}/#website"
DATE_PUBLISHED = "2026-06-01"

SOCIAL_SAME_AS = [
    "https://www.instagram.com/playmaker.best1",
    "https://www.tiktok.com/@playmaker.best",
    "https://www.youtube.com/@best.playmaker",
    "https://github.com/shahakz11/FootyArcade",
]

ORG_CONTACT_POINT = {
    "@type": "ContactPoint",
    "contactType": "customer support",
    "url": f"{SITE_URL}/contact.html",
    "availableLanguage": ["English", "Spanish"],
}

_CACHED_GAMES = None


def _load_default_games():
    global _CACHED_GAMES
    if _CACHED_GAMES is None:
        games_path = os.path.join(ROOT_DIR, "games.json")
        if os.path.exists(games_path):
            with open(games_path, "r", encoding="utf-8") as f:
                _CACHED_GAMES = json.load(f)
        else:
            _CACHED_GAMES = []
    return _CACHED_GAMES


def _get_live_games(games=None):
    src = _load_default_games() if games is None else games
    return [g for g in src if g.get("status") != "coming_soon"]


def resolve_date_modified(build_date=None):
    """Returns a YYYY-MM-DD date string derived from build_date or current UTC date."""
    if build_date is None:
        return datetime.now(UTC).strftime("%Y-%m-%d")
    if isinstance(build_date, str):
        return build_date.strip() or datetime.now(UTC).strftime("%Y-%m-%d")
    return build_date.strftime("%Y-%m-%d")


def get_stable_file_lastmod(rel_path, root_dir=None):
    """Returns a stable YYYY-MM-DD modification date for a utility/trust page (git commit date or file mtime)."""
    base_dir = root_dir or ROOT_DIR
    abs_path = os.path.join(base_dir, *rel_path.split("/"))
    try:
        res = subprocess.run(
            ["git", "log", "-1", "--format=%cs", "--", rel_path],
            cwd=base_dir,
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode == 0:
            git_date = res.stdout.strip()
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", git_date):
                return git_date
    except Exception:
        pass

    if os.path.exists(abs_path):
        return datetime.fromtimestamp(os.path.getmtime(abs_path), tz=UTC).strftime("%Y-%m-%d")
    return datetime.now(UTC).strftime("%Y-%m-%d")


def build_org_description(games=None, lang="en"):
    """Builds the localized Organization.description reflecting live mode count and Transfermarkt freshness."""
    live_games = _get_live_games(games)
    mode_count = len(live_games)
    if lang == "es":
        freshness_es = (
            live_games[0].get("freshnessDate_es", "junio de 2026")
            if live_games
            else "junio de 2026"
        )
        return (
            f"Arcade diario gratuito e independiente de trivia de fútbol con {mode_count} modos de juego "
            f"en navegador en español e inglés, basado en registros verificados de Transfermarkt actualizados a {freshness_es}."
        )
    freshness_en = live_games[0].get("freshnessDate", "June 2026") if live_games else "June 2026"
    return (
        f"Independent free daily football trivia arcade with {mode_count} browser game modes "
        f"in English and Spanish, grounded in verified Transfermarkt records updated to {freshness_en}."
    )


def build_organization_node(games=None, lang="en"):
    """Returns the canonical Organization JSON-LD node with @id https://playmaker.best/#organization."""
    return {
        "@type": "Organization",
        "@id": ORG_ID,
        "name": "Playmaker",
        "url": f"{SITE_URL}/",
        "description": build_org_description(games, lang=lang),
        "logo": {
            "@type": "ImageObject",
            "url": LOGO_URL,
            "width": 512,
            "height": 512,
        },
        "contactPoint": ORG_CONTACT_POINT,
        "sameAs": SOCIAL_SAME_AS,
    }


def build_website_node(
    lang="en",
    name=None,
    description=None,
    url=None,
    date_published=None,
    date_modified=None,
):
    """Returns the canonical WebSite JSON-LD node with @id https://playmaker.best/#website."""
    is_es = lang == "es"
    node = {
        "@type": "WebSite",
        "@id": WEBSITE_ID,
        "name": name or "Playmaker",
        "url": url or (f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"),
        "inLanguage": "es" if is_es else "en",
        "publisher": {"@id": ORG_ID},
    }
    if description:
        node["description"] = description
    if date_published:
        node["datePublished"] = date_published
    if date_modified:
        node["dateModified"] = date_modified
    return node


def build_breadcrumb_node(items, node_id=None):
    """Returns a BreadcrumbList JSON-LD node from a sequence of (name, item_url) tuples."""
    node = {
        "@type": "BreadcrumbList",
        "itemListElement": [
            {
                "@type": "ListItem",
                "position": idx,
                "name": name,
                "item": item_url,
            }
            for idx, (name, item_url) in enumerate(items, start=1)
        ],
    }
    if node_id:
        node["@id"] = node_id
    return node

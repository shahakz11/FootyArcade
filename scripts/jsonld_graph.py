#!/usr/bin/env python3
"""
scripts/jsonld_graph.py — Shared Canonical JSON-LD Entity Graph Builder
=======================================================================
Single source of truth for Playmaker's canonical Schema.org JSON-LD nodes
across all bilingual English and Spanish pages:
  - Organization   (@id: https://playmaker.best/#organization)
  - WebSite        (@id: https://playmaker.best/#website)
  - BreadcrumbList (with optional @id)
  - Dataset        (@id: https://playmaker.best/#dataset)
  - CollectionPage (with @id, mainEntity, and breadcrumb references)
  - ItemList       (with optional @id and 1-based ListItem entries)
  - Article        (with canonical author/publisher/isPartOf references)
  - FAQPage        (accepting (question, answer) tuples or dict mappings)
  - Synchronized datePublished / dateModified helpers matching sitemap.xml
"""

from collections.abc import Mapping
import hashlib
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
DATASET_ID = f"{SITE_URL}/#dataset"
DATE_PUBLISHED = "2026-06-01"
FRESHNESS_CONFIG_REL_PATH = os.path.join("data", "freshness_config.json")
LASTMOD_MANIFEST_REL_PATH = os.path.join("data", "lastmod_manifest.json")

# All 184 non-daily canonical routes tracked via content-hash manifest
NON_DAILY_MANIFEST_ROUTES: tuple[str, ...] = (
    # 2 Bilingual League Directory Indexes (EN + ES)
    "leagues/index.html",
    "es/ligas/index.html",
    # 4 Bilingual Entity Directory Indexes (EN + ES)
    "clubs/index.html",
    "es/clubes/index.html",
    "nations/index.html",
    "es/selecciones/index.html",
    # 14 League & Competition Hubs (7 EN + 7 ES)
    "leagues/premier-league/index.html",
    "leagues/la-liga/index.html",
    "leagues/champions-league/index.html",
    "leagues/serie-a/index.html",
    "leagues/bundesliga/index.html",
    "leagues/ligue-1/index.html",
    "leagues/world-cup/index.html",
    "es/ligas/premier-league/index.html",
    "es/ligas/la-liga/index.html",
    "es/ligas/champions-league/index.html",
    "es/ligas/serie-a/index.html",
    "es/ligas/bundesliga/index.html",
    "es/ligas/ligue-1/index.html",
    "es/ligas/mundial/index.html",
    # 82 Curated Playable League x Mode Pages (41 EN + 41 ES)
    "leagues/premier-league/club-connect/index.html",
    "leagues/premier-league/top-transfers/index.html",
    "leagues/premier-league/top-scorers/index.html",
    "leagues/premier-league/linem-up/index.html",
    "leagues/premier-league/this-and-that/index.html",
    "leagues/premier-league/player-chain/index.html",
    "leagues/la-liga/club-connect/index.html",
    "leagues/la-liga/top-transfers/index.html",
    "leagues/la-liga/top-scorers/index.html",
    "leagues/la-liga/linem-up/index.html",
    "leagues/la-liga/this-and-that/index.html",
    "leagues/la-liga/player-chain/index.html",
    "leagues/champions-league/club-connect/index.html",
    "leagues/champions-league/top-transfers/index.html",
    "leagues/champions-league/top-scorers/index.html",
    "leagues/champions-league/linem-up/index.html",
    "leagues/champions-league/this-and-that/index.html",
    "leagues/champions-league/player-chain/index.html",
    "leagues/serie-a/club-connect/index.html",
    "leagues/serie-a/top-transfers/index.html",
    "leagues/serie-a/top-scorers/index.html",
    "leagues/serie-a/linem-up/index.html",
    "leagues/serie-a/this-and-that/index.html",
    "leagues/serie-a/player-chain/index.html",
    "leagues/bundesliga/club-connect/index.html",
    "leagues/bundesliga/top-transfers/index.html",
    "leagues/bundesliga/top-scorers/index.html",
    "leagues/bundesliga/linem-up/index.html",
    "leagues/bundesliga/this-and-that/index.html",
    "leagues/bundesliga/player-chain/index.html",
    "leagues/ligue-1/club-connect/index.html",
    "leagues/ligue-1/top-transfers/index.html",
    "leagues/ligue-1/top-scorers/index.html",
    "leagues/ligue-1/linem-up/index.html",
    "leagues/ligue-1/this-and-that/index.html",
    "leagues/ligue-1/player-chain/index.html",
    "leagues/world-cup/top-transfers/index.html",
    "leagues/world-cup/top-scorers/index.html",
    "leagues/world-cup/linem-up/index.html",
    "leagues/world-cup/this-and-that/index.html",
    "leagues/world-cup/player-chain/index.html",
    "es/ligas/premier-league/conexion-de-clubes/index.html",
    "es/ligas/premier-league/top-fichajes/index.html",
    "es/ligas/premier-league/maximos-goleadores/index.html",
    "es/ligas/premier-league/once-inicial/index.html",
    "es/ligas/premier-league/esto-y-aquello/index.html",
    "es/ligas/premier-league/cadena-de-jugadores/index.html",
    "es/ligas/la-liga/conexion-de-clubes/index.html",
    "es/ligas/la-liga/top-fichajes/index.html",
    "es/ligas/la-liga/maximos-goleadores/index.html",
    "es/ligas/la-liga/once-inicial/index.html",
    "es/ligas/la-liga/esto-y-aquello/index.html",
    "es/ligas/la-liga/cadena-de-jugadores/index.html",
    "es/ligas/champions-league/conexion-de-clubes/index.html",
    "es/ligas/champions-league/top-fichajes/index.html",
    "es/ligas/champions-league/maximos-goleadores/index.html",
    "es/ligas/champions-league/once-inicial/index.html",
    "es/ligas/champions-league/esto-y-aquello/index.html",
    "es/ligas/champions-league/cadena-de-jugadores/index.html",
    "es/ligas/serie-a/conexion-de-clubes/index.html",
    "es/ligas/serie-a/top-fichajes/index.html",
    "es/ligas/serie-a/maximos-goleadores/index.html",
    "es/ligas/serie-a/once-inicial/index.html",
    "es/ligas/serie-a/esto-y-aquello/index.html",
    "es/ligas/serie-a/cadena-de-jugadores/index.html",
    "es/ligas/bundesliga/conexion-de-clubes/index.html",
    "es/ligas/bundesliga/top-fichajes/index.html",
    "es/ligas/bundesliga/maximos-goleadores/index.html",
    "es/ligas/bundesliga/once-inicial/index.html",
    "es/ligas/bundesliga/esto-y-aquello/index.html",
    "es/ligas/bundesliga/cadena-de-jugadores/index.html",
    "es/ligas/ligue-1/conexion-de-clubes/index.html",
    "es/ligas/ligue-1/top-fichajes/index.html",
    "es/ligas/ligue-1/maximos-goleadores/index.html",
    "es/ligas/ligue-1/once-inicial/index.html",
    "es/ligas/ligue-1/esto-y-aquello/index.html",
    "es/ligas/ligue-1/cadena-de-jugadores/index.html",
    "es/ligas/world-cup/top-fichajes/index.html",
    "es/ligas/world-cup/maximos-goleadores/index.html",
    "es/ligas/world-cup/once-inicial/index.html",
    "es/ligas/world-cup/esto-y-aquello/index.html",
    "es/ligas/world-cup/cadena-de-jugadores/index.html",
    # 32 Curated Club & Nation Entity Hubs (16 EN + 16 ES)
    "clubs/real-madrid/index.html",
    "clubs/barcelona/index.html",
    "clubs/arsenal/index.html",
    "clubs/manchester-united/index.html",
    "clubs/liverpool/index.html",
    "clubs/bayern-munich/index.html",
    "clubs/ac-milan/index.html",
    "clubs/juventus/index.html",
    "es/clubes/real-madrid/index.html",
    "es/clubes/barcelona/index.html",
    "es/clubes/arsenal/index.html",
    "es/clubes/manchester-united/index.html",
    "es/clubes/liverpool/index.html",
    "es/clubes/bayern-munich/index.html",
    "es/clubes/ac-milan/index.html",
    "es/clubes/juventus/index.html",
    "nations/brazil/index.html",
    "nations/france/index.html",
    "nations/england/index.html",
    "nations/germany/index.html",
    "nations/argentina/index.html",
    "nations/uruguay/index.html",
    "nations/spain/index.html",
    "nations/italy/index.html",
    "es/selecciones/brasil/index.html",
    "es/selecciones/francia/index.html",
    "es/selecciones/inglaterra/index.html",
    "es/selecciones/alemania/index.html",
    "es/selecciones/argentina/index.html",
    "es/selecciones/uruguay/index.html",
    "es/selecciones/espana/index.html",
    "es/selecciones/italia/index.html",
    # 38 Evergreen Guides (19 EN + 19 ES)
    "guides/index.html",
    "guides/football-wordle-games/index.html",
    "guides/how-to-play/index.html",
    "guides/transfer-trivia-fact-check/index.html",
    "guides/more-or-less-strategy/index.html",
    "guides/transfer-destination-strategy/index.html",
    "guides/linem-up-strategy/index.html",
    "guides/top-transfers-strategy/index.html",
    "guides/club-connect-strategy/index.html",
    "guides/player-chain-strategy/index.html",
    "guides/teammates-strategy/index.html",
    "guides/top-scorers-strategy/index.html",
    "guides/this-and-that-strategy/index.html",
    "guides/played-with-strategy/index.html",
    "guides/passport-fc-strategy/index.html",
    "guides/anyone-but-strategy/index.html",
    "guides/daily-football-trivia-alternatives/index.html",
    "guides/2-player-football-trivia/index.html",
    "guides/football-trivia-mistakes/index.html",
    "es/guias/index.html",
    "es/guias/juegos-wordle-futbol/index.html",
    "es/guias/como-jugar/index.html",
    "es/guias/verificacion-datos-fichajes/index.html",
    "es/guias/estrategia-mas-o-menos/index.html",
    "es/guias/estrategia-destino-de-fichaje/index.html",
    "es/guias/estrategia-once-inicial/index.html",
    "es/guias/estrategia-top-fichajes/index.html",
    "es/guias/estrategia-conexion-de-clubes/index.html",
    "es/guias/estrategia-cadena-de-jugadores/index.html",
    "es/guias/estrategia-companeros/index.html",
    "es/guias/estrategia-maximos-goleadores/index.html",
    "es/guias/estrategia-esto-y-aquello/index.html",
    "es/guias/estrategia-jugo-con/index.html",
    "es/guias/estrategia-pasaporte-fc/index.html",
    "es/guias/estrategia-cualquiera-menos/index.html",
    "es/guias/alternativas-trivia-futbol-diaria/index.html",
    "es/guias/trivia-futbol-2-jugadores/index.html",
    "es/guias/errores-trivia-futbol/index.html",
    # 2 Trivia Hubs (EN + ES)
    "trivia/index.html",
    "es/trivia/index.html",
    # 10 Trust & Legal Pages (5 EN + 5 ES)
    "about.html",
    "es/about.html",
    "contact.html",
    "es/contact.html",
    "report-bug.html",
    "es/report-bug.html",
    "privacy.html",
    "es/privacy.html",
    "terms.html",
    "es/terms.html",
)

# Shared registry of all 41 curated playable League x Mode EN/ES pairs (82 canonical URLs)
CURATED_LEAGUE_MODE_ROUTES: tuple[tuple[str, str, str], ...] = (
    (
        "Premier League Club Connect / Conexión de Clubes",
        "/leagues/premier-league/club-connect/",
        "/es/ligas/premier-league/conexion-de-clubes/",
    ),
    (
        "Premier League Top Transfers / Top Fichajes",
        "/leagues/premier-league/top-transfers/",
        "/es/ligas/premier-league/top-fichajes/",
    ),
    (
        "Premier League Top Scorers / Máximos Goleadores",
        "/leagues/premier-league/top-scorers/",
        "/es/ligas/premier-league/maximos-goleadores/",
    ),
    (
        "Premier League Lin'em Up / Once Inicial",
        "/leagues/premier-league/linem-up/",
        "/es/ligas/premier-league/once-inicial/",
    ),
    (
        "Premier League This & That / Esto y Aquello",
        "/leagues/premier-league/this-and-that/",
        "/es/ligas/premier-league/esto-y-aquello/",
    ),
    (
        "Premier League Player Chain / Cadena de Jugadores",
        "/leagues/premier-league/player-chain/",
        "/es/ligas/premier-league/cadena-de-jugadores/",
    ),
    (
        "La Liga Club Connect / Conexión de Clubes",
        "/leagues/la-liga/club-connect/",
        "/es/ligas/la-liga/conexion-de-clubes/",
    ),
    (
        "La Liga Top Transfers / Top Fichajes",
        "/leagues/la-liga/top-transfers/",
        "/es/ligas/la-liga/top-fichajes/",
    ),
    (
        "La Liga Top Scorers / Máximos Goleadores",
        "/leagues/la-liga/top-scorers/",
        "/es/ligas/la-liga/maximos-goleadores/",
    ),
    (
        "La Liga Lin'em Up / Once Inicial",
        "/leagues/la-liga/linem-up/",
        "/es/ligas/la-liga/once-inicial/",
    ),
    (
        "La Liga This & That / Esto y Aquello",
        "/leagues/la-liga/this-and-that/",
        "/es/ligas/la-liga/esto-y-aquello/",
    ),
    (
        "La Liga Player Chain / Cadena de Jugadores",
        "/leagues/la-liga/player-chain/",
        "/es/ligas/la-liga/cadena-de-jugadores/",
    ),
    (
        "Champions League Club Connect / Conexión de Clubes",
        "/leagues/champions-league/club-connect/",
        "/es/ligas/champions-league/conexion-de-clubes/",
    ),
    (
        "Champions League Top Transfers / Top Fichajes",
        "/leagues/champions-league/top-transfers/",
        "/es/ligas/champions-league/top-fichajes/",
    ),
    (
        "Champions League Top Scorers / Máximos Goleadores",
        "/leagues/champions-league/top-scorers/",
        "/es/ligas/champions-league/maximos-goleadores/",
    ),
    (
        "Champions League Lin'em Up / Once Inicial",
        "/leagues/champions-league/linem-up/",
        "/es/ligas/champions-league/once-inicial/",
    ),
    (
        "Champions League This & That / Esto y Aquello",
        "/leagues/champions-league/this-and-that/",
        "/es/ligas/champions-league/esto-y-aquello/",
    ),
    (
        "Champions League Player Chain / Cadena de Jugadores",
        "/leagues/champions-league/player-chain/",
        "/es/ligas/champions-league/cadena-de-jugadores/",
    ),
    (
        "World Cup Top Transfers / Top Fichajes del Mundial",
        "/leagues/world-cup/top-transfers/",
        "/es/ligas/world-cup/top-fichajes/",
    ),
    (
        "World Cup Top Scorers / Máximos Goleadores del Mundial",
        "/leagues/world-cup/top-scorers/",
        "/es/ligas/world-cup/maximos-goleadores/",
    ),
    (
        "World Cup Lin'em Up / Once Inicial del Mundial",
        "/leagues/world-cup/linem-up/",
        "/es/ligas/world-cup/once-inicial/",
    ),
    (
        "World Cup This & That / Esto y Aquello del Mundial",
        "/leagues/world-cup/this-and-that/",
        "/es/ligas/world-cup/esto-y-aquello/",
    ),
    (
        "World Cup Player Chain / Cadena de Jugadores del Mundial",
        "/leagues/world-cup/player-chain/",
        "/es/ligas/world-cup/cadena-de-jugadores/",
    ),
    (
        "Serie A Club Connect / Conexión de Clubes",
        "/leagues/serie-a/club-connect/",
        "/es/ligas/serie-a/conexion-de-clubes/",
    ),
    (
        "Serie A Top Transfers / Top Fichajes",
        "/leagues/serie-a/top-transfers/",
        "/es/ligas/serie-a/top-fichajes/",
    ),
    (
        "Serie A Top Scorers / Máximos Goleadores",
        "/leagues/serie-a/top-scorers/",
        "/es/ligas/serie-a/maximos-goleadores/",
    ),
    (
        "Serie A Lin'em Up / Once Inicial",
        "/leagues/serie-a/linem-up/",
        "/es/ligas/serie-a/once-inicial/",
    ),
    (
        "Serie A This & That / Esto y Aquello",
        "/leagues/serie-a/this-and-that/",
        "/es/ligas/serie-a/esto-y-aquello/",
    ),
    (
        "Serie A Player Chain / Cadena de Jugadores",
        "/leagues/serie-a/player-chain/",
        "/es/ligas/serie-a/cadena-de-jugadores/",
    ),
    (
        "Bundesliga Club Connect / Conexión de Clubes",
        "/leagues/bundesliga/club-connect/",
        "/es/ligas/bundesliga/conexion-de-clubes/",
    ),
    (
        "Bundesliga Top Transfers / Top Fichajes",
        "/leagues/bundesliga/top-transfers/",
        "/es/ligas/bundesliga/top-fichajes/",
    ),
    (
        "Bundesliga Top Scorers / Máximos Goleadores",
        "/leagues/bundesliga/top-scorers/",
        "/es/ligas/bundesliga/maximos-goleadores/",
    ),
    (
        "Bundesliga Lin'em Up / Once Inicial",
        "/leagues/bundesliga/linem-up/",
        "/es/ligas/bundesliga/once-inicial/",
    ),
    (
        "Bundesliga This & That / Esto y Aquello",
        "/leagues/bundesliga/this-and-that/",
        "/es/ligas/bundesliga/esto-y-aquello/",
    ),
    (
        "Bundesliga Player Chain / Cadena de Jugadores",
        "/leagues/bundesliga/player-chain/",
        "/es/ligas/bundesliga/cadena-de-jugadores/",
    ),
    (
        "Ligue 1 Club Connect / Conexión de Clubes",
        "/leagues/ligue-1/club-connect/",
        "/es/ligas/ligue-1/conexion-de-clubes/",
    ),
    (
        "Ligue 1 Top Transfers / Top Fichajes",
        "/leagues/ligue-1/top-transfers/",
        "/es/ligas/ligue-1/top-fichajes/",
    ),
    (
        "Ligue 1 Top Scorers / Máximos Goleadores",
        "/leagues/ligue-1/top-scorers/",
        "/es/ligas/ligue-1/maximos-goleadores/",
    ),
    (
        "Ligue 1 Lin'em Up / Once Inicial",
        "/leagues/ligue-1/linem-up/",
        "/es/ligas/ligue-1/once-inicial/",
    ),
    (
        "Ligue 1 This & That / Esto y Aquello",
        "/leagues/ligue-1/this-and-that/",
        "/es/ligas/ligue-1/esto-y-aquello/",
    ),
    (
        "Ligue 1 Player Chain / Cadena de Jugadores",
        "/leagues/ligue-1/player-chain/",
        "/es/ligas/ligue-1/cadena-de-jugadores/",
    ),
)

SOCIAL_SAME_AS = [
    "https://www.instagram.com/playmaker.best1",
    "https://www.tiktok.com/@playmaker.best",
    "https://www.youtube.com/@best.playmaker",
    "https://github.com/shahakz11/FootyArcade",
]


def build_contact_point(lang="en"):
    """Returns a localized schema.org/ContactPoint pointing to /es/contact.html for Spanish pages."""
    url = f"{SITE_URL}/es/contact.html" if lang == "es" else f"{SITE_URL}/contact.html"
    return {
        "@type": "ContactPoint",
        "contactType": "customer support",
        "url": url,
        "availableLanguage": ["English", "Spanish"],
    }


ORG_CONTACT_POINT = build_contact_point("en")

_CACHED_GAMES = None
_CACHED_FRESHNESS_CONFIG = None

_DEFAULT_FRESHNESS_CONFIG = {
    "version": 1,
    "daily_puzzle_cadence": {
        "reset_time_utc": "00:00 UTC",
        "archive_days": 7,
        "en": "Daily puzzles reset at 00:00 UTC",
        "es": "Nuevos retos diarios a las 00:00 UTC",
    },
    "editorial_review": {
        "iso_date": "2026-12",
        "en": "December 2026",
        "es": "diciembre de 2026",
    },
    "dataset_cutoff": {
        "default": {
            "iso_date": "2026-06",
            "en": "June 2026",
            "es": "junio de 2026",
        },
        "mode_overrides": {
            "more_or_less": {
                "iso_date": "2026-06",
                "en": "June 2026",
                "es": "junio de 2026",
            }
        },
    },
}


def load_freshness_config(root_dir=None):
    """Loads data/freshness_config.json with a safe default fallback."""
    global _CACHED_FRESHNESS_CONFIG
    base_dir = root_dir or ROOT_DIR
    use_cache = root_dir is None or os.path.abspath(base_dir) == os.path.abspath(ROOT_DIR)
    if use_cache and _CACHED_FRESHNESS_CONFIG is not None:
        return _CACHED_FRESHNESS_CONFIG
    cfg_path = os.path.join(base_dir, FRESHNESS_CONFIG_REL_PATH)
    if os.path.exists(cfg_path):
        with open(cfg_path, encoding="utf-8") as f:
            data = json.load(f)
    else:
        data = _DEFAULT_FRESHNESS_CONFIG
    if use_cache:
        _CACHED_FRESHNESS_CONFIG = data
    return data


def get_dataset_cutoff(lang="en", game_id=None, root_dir=None):
    """Returns the verified Transfermarkt dataset cutoff string for the requested language and optional mode."""
    cfg = load_freshness_config(root_dir=root_dir)
    cutoff_cfg = cfg.get("dataset_cutoff", {})
    overrides = cutoff_cfg.get("mode_overrides", {})
    key = "es" if lang == "es" else "en"
    if game_id and game_id in overrides:
        val = overrides[game_id].get(key)
        if val:
            return val
    default_entry = cutoff_cfg.get("default", {})
    return default_entry.get(key, "junio de 2026" if lang == "es" else "June 2026")


def get_editorial_review_date(lang="en", root_dir=None):
    """Returns the editorial review date label (e.g. 'December 2026' / 'diciembre de 2026')."""
    cfg = load_freshness_config(root_dir=root_dir)
    review_cfg = cfg.get("editorial_review", {})
    key = "es" if lang == "es" else "en"
    return review_cfg.get(key, "diciembre de 2026" if lang == "es" else "December 2026")


def get_daily_cadence_time(root_dir=None):
    """Returns the daily puzzle reset cadence string (e.g. '00:00 UTC')."""
    cfg = load_freshness_config(root_dir=root_dir)
    return cfg.get("daily_puzzle_cadence", {}).get("reset_time_utc", "00:00 UTC")


def normalize_manifest_route(rel_path):
    """Normalizes a relative route path to forward-slash file key (e.g. 'leagues/la-liga/index.html')."""
    cleaned = str(rel_path).replace("\\", "/").lstrip("/")
    if not cleaned or cleaned.endswith("/"):
        return f"{cleaned}index.html"
    return cleaned


def normalize_html_for_lastmod_hash(html_text):
    """
    Strips volatile metadata from HTML before computing a content hash so cosmetic
    build metadata or cache-busting query params never inflate lastmod dates:
      - JSON-LD dateModified values
      - ISO-8601 build timestamps
      - Asset version query parameters (e.g. ?v=19)
    """
    normalized = html_text.replace("\r\n", "\n").replace("\r", "\n")
    # Strip JSON-LD dateModified values
    normalized = re.sub(
        r'("dateModified"\s*:\s*")\d{4}-\d{2}-\d{2}(")',
        r"\1\2",
        normalized,
    )
    # Strip volatile ISO-8601 timestamps (e.g. 2026-12-21T00:00:00Z)
    normalized = re.sub(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})",
        "",
        normalized,
    )
    # Strip cache-busting asset query parameters (?v=19, &v=19)
    normalized = re.sub(r"([?&])v=\d+", "", normalized)
    return normalized


def compute_normalized_content_hash(html_text):
    """Computes the SHA-256 hex digest of normalized HTML content."""
    normalized = normalize_html_for_lastmod_hash(html_text)
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def load_lastmod_manifest(root_dir=None):
    """Loads data/lastmod_manifest.json, returning a valid dict structure."""
    base_dir = root_dir or ROOT_DIR
    manifest_path = os.path.join(base_dir, LASTMOD_MANIFEST_REL_PATH)
    if os.path.exists(manifest_path):
        with open(manifest_path, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("routes"), dict):
            return data
    return {"version": 1, "routes": {}}


def save_lastmod_manifest(manifest, root_dir=None):
    """Deterministically writes data/lastmod_manifest.json with sorted route keys."""
    base_dir = root_dir or ROOT_DIR
    manifest_path = os.path.join(base_dir, LASTMOD_MANIFEST_REL_PATH)
    os.makedirs(os.path.dirname(manifest_path), exist_ok=True)
    ordered = {
        "version": manifest.get("version", 1),
        "routes": {k: manifest["routes"][k] for k in sorted(manifest.get("routes", {}).keys())},
    }
    serialized = json.dumps(ordered, indent=2, ensure_ascii=False) + "\n"
    if os.path.exists(manifest_path):
        with open(manifest_path, encoding="utf-8") as f:
            if f.read() == serialized:
                return manifest_path
    with open(manifest_path, "w", encoding="utf-8") as f:
        f.write(serialized)
    return manifest_path


def get_manifest_lastmod(rel_path, root_dir=None, fallback_date=None):
    """Reads the stored YYYY-MM-DD lastmod for a route from data/lastmod_manifest.json."""
    route_key = normalize_manifest_route(rel_path)
    manifest = load_lastmod_manifest(root_dir=root_dir)
    entry = manifest.get("routes", {}).get(route_key)
    if isinstance(entry, dict):
        lastmod = str(entry.get("lastmod", "")).strip()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", lastmod):
            return lastmod
    if fallback_date is not None:
        return resolve_date_modified(fallback_date)
    return get_stable_file_lastmod(route_key, root_dir=root_dir)


def resolve_manifest_lastmod(
    rel_path,
    html_content=None,
    build_date=None,
    root_dir=None,
    update_manifest=True,
):
    """
    Resolves the stable YYYY-MM-DD lastmod for a non-daily canonical route using its
    normalized SHA-256 content hash stored in data/lastmod_manifest.json.
    - If html_content matches the stored hash, returns the existing stored lastmod unchanged.
    - If html_content differs (or route is new), updates lastmod to build_date (or UTC today)
      and persists the updated manifest when update_manifest=True.
    """
    base_dir = root_dir or ROOT_DIR
    route_key = normalize_manifest_route(rel_path)
    manifest = load_lastmod_manifest(root_dir=base_dir)
    routes = manifest.setdefault("routes", {})
    existing = routes.get(route_key)

    if html_content is None:
        abs_path = os.path.join(base_dir, *route_key.split("/"))
        if os.path.exists(abs_path):
            with open(abs_path, encoding="utf-8") as f:
                html_content = f.read()
        else:
            return get_manifest_lastmod(route_key, root_dir=base_dir, fallback_date=build_date)

    content_hash = compute_normalized_content_hash(html_content)
    if (
        isinstance(existing, dict)
        and existing.get("sha256") == content_hash
        and re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(existing.get("lastmod", "")))
    ):
        return existing["lastmod"]

    new_lastmod = resolve_date_modified(build_date)
    routes[route_key] = {
        "sha256": content_hash,
        "lastmod": new_lastmod,
    }
    if update_manifest:
        save_lastmod_manifest(manifest, root_dir=base_dir)
    return new_lastmod


def _load_default_games():
    global _CACHED_GAMES
    if _CACHED_GAMES is None:
        games_path = os.path.join(ROOT_DIR, "games.json")
        if os.path.exists(games_path):
            with open(games_path, encoding="utf-8") as f:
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
    """Returns a stable YYYY-MM-DD modification date for a utility/trust page (manifest, git commit date, or file mtime)."""
    base_dir = root_dir or ROOT_DIR
    route_key = normalize_manifest_route(rel_path)
    manifest = load_lastmod_manifest(root_dir=base_dir)
    entry = manifest.get("routes", {}).get(route_key)
    if isinstance(entry, dict) and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}", str(entry.get("lastmod", ""))
    ):
        return entry["lastmod"]

    abs_path = os.path.join(base_dir, *route_key.split("/"))
    try:
        res = subprocess.run(
            ["git", "log", "-1", "--format=%cs", "--", route_key],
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


def build_org_description(games=None, lang="en", root_dir=None):
    """Builds the localized Organization.description separating daily 00:00 UTC puzzle updates from Transfermarkt dataset cutoffs."""
    live_games = _get_live_games(games)
    mode_count = len(live_games)
    cadence = get_daily_cadence_time(root_dir=root_dir)
    cutoff = get_dataset_cutoff(lang=lang, root_dir=root_dir)
    mol_cutoff = get_dataset_cutoff(lang=lang, game_id="more_or_less", root_dir=root_dir)
    has_mol_override = mol_cutoff != cutoff
    if lang == "es":
        mol_clause = f" ({mol_cutoff} para Más o Menos)" if has_mol_override else ""
        return (
            f"Arcade diario gratuito e independiente de trivia de fútbol con {mode_count} modos de juego "
            f"en navegador en español e inglés; nuevos retos diarios a las {cadence}, basado en registros "
            f"verificados de Transfermarkt hasta {cutoff}{mol_clause}."
        )
    mol_clause = f" ({mol_cutoff} for More or Less)" if has_mol_override else ""
    return (
        f"Independent free daily football trivia arcade with {mode_count} browser game modes "
        f"in English and Spanish; fresh daily puzzles reset at {cadence}, grounded in verified "
        f"Transfermarkt records through {cutoff}{mol_clause}."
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
        "contactPoint": build_contact_point(lang=lang),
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


def build_dataset_node(
    lang="en", date_modified=None, root_dir=None, node_id=None, canonical_url=None
):
    """Returns a localized schema.org/Dataset JSON-LD node grounded in data/freshness_config.json."""
    is_es = lang == "es"
    cfg = load_freshness_config(root_dir=root_dir)
    cutoff_cfg = cfg.get("dataset_cutoff", {})
    default_cfg = cutoff_cfg.get("default", {})
    mol_cfg = cutoff_cfg.get("mode_overrides", {}).get("more_or_less", {})

    default_iso = default_cfg.get("iso_date", "2026-06")
    mol_iso = mol_cfg.get("iso_date", default_iso)
    default_label = get_dataset_cutoff(lang=lang, root_dir=root_dir)
    mol_label = get_dataset_cutoff(lang=lang, game_id="more_or_less", root_dir=root_dir)
    has_mol_override = (mol_iso != default_iso) or (mol_label != default_label)

    if is_es:
        name = "Conjunto de Datos de Fútbol de Playmaker"
        coverage_clause = (
            f"(cobertura 1990/{mol_iso}, {mol_label}, para Más o Menos)"
            if has_mol_override
            else f"(cobertura 1990/{default_iso})"
        )
        description = (
            f"Registros verificados de Transfermarkt hasta {default_label} "
            f"{coverage_clause} y actas oficiales UEFA/FIFA para Once Inicial."
        )
        temporal_coverage = f"1990/{default_iso}"
        license_url = f"{SITE_URL}/es/terms.html"
        variables = [
            "Importes de fichajes en euros (EUR)",
            "Partidos oficiales de clubes senior",
            "Registros de goles",
            "Alineaciones históricas de partidos",
        ]
        keywords = [
            "trivia de fútbol",
            "Transfermarkt",
            "fichajes EUR",
            "goleadores",
            "alineaciones UEFA/FIFA",
        ]
        default_url = f"{SITE_URL}/es/about.html"
    else:
        name = "Playmaker Football Trivia Dataset"
        coverage_clause = (
            f"(1990/{mol_iso}, {mol_label}, for More or Less)"
            if has_mol_override
            else f"(1990/{default_iso})"
        )
        description = (
            f"Verified Transfermarkt football records through {default_label} "
            f"{coverage_clause} plus official UEFA/FIFA match sheets for Lin'em Up."
        )
        temporal_coverage = f"1990/{default_iso}"
        license_url = f"{SITE_URL}/terms.html"
        variables = [
            "Transfer fees in Euros (EUR)",
            "Senior club appearances",
            "Goalscoring tallies",
            "Historic match lineups",
        ]
        keywords = [
            "football trivia",
            "Transfermarkt",
            "transfer fees EUR",
            "top scorers",
            "UEFA/FIFA lineups",
        ]
        default_url = f"{SITE_URL}/about.html"

    resolved_url = canonical_url or default_url
    distribution = [
        {
            "@type": "DataDownload",
            "encodingFormat": "application/json",
            "contentUrl": f"{SITE_URL}/games.json",
        },
        {
            "@type": "DataDownload",
            "encodingFormat": "text/plain",
            "contentUrl": f"{SITE_URL}/llms-full.txt",
        },
    ]

    return {
        "@type": "Dataset",
        "@id": node_id or DATASET_ID,
        "name": name,
        "description": description,
        "url": resolved_url,
        "license": license_url,
        "inLanguage": "es" if is_es else "en",
        "isAccessibleForFree": True,
        "creator": {"@id": ORG_ID},
        "publisher": {"@id": ORG_ID},
        "isBasedOn": {
            "@type": "WebSite",
            "name": "Transfermarkt",
            "url": "https://www.transfermarkt.com/",
        },
        "temporalCoverage": temporal_coverage,
        "dateModified": resolve_date_modified(date_modified),
        "keywords": keywords,
        "variableMeasured": variables,
        "distribution": distribution,
    }


def build_collection_page_node(
    canonical_url,
    name,
    description,
    lang,
    date_modified,
    itemlist_id,
    breadcrumb_id,
    date_published=DATE_PUBLISHED,
    about=None,
):
    """Returns a CollectionPage JSON-LD node with exact canonical key ordering."""
    node = {
        "@type": "CollectionPage",
        "@id": canonical_url,
        "name": name,
        "description": description,
        "url": canonical_url,
        "inLanguage": lang,
        "datePublished": date_published,
        "dateModified": date_modified,
        "isPartOf": {"@id": WEBSITE_ID},
        "publisher": {"@id": ORG_ID},
        "mainEntity": {"@id": itemlist_id},
        "breadcrumb": {"@id": breadcrumb_id},
    }
    if about is not None:
        node["about"] = about
    return node


def build_item_list_node(name, items, node_id=None):
    """Returns an ItemList JSON-LD node from a sequence of (name, url) pairs."""
    item_pairs = list(items)
    node = {"@type": "ItemList"}
    if node_id:
        node["@id"] = node_id
    node["name"] = name
    node["numberOfItems"] = len(item_pairs)
    node["itemListElement"] = [
        {
            "@type": "ListItem",
            "position": idx,
            "name": item_name,
            "url": item_url,
        }
        for idx, (item_name, item_url) in enumerate(item_pairs, start=1)
    ]
    return node


def build_article_node(
    canonical_url,
    headline,
    description,
    lang,
    date_modified,
    date_published=DATE_PUBLISHED,
    image=SOCIAL_SHARE_URL,
):
    """Returns an Article JSON-LD node with exact canonical key ordering."""
    return {
        "@type": "Article",
        "headline": headline,
        "description": description,
        "url": canonical_url,
        "inLanguage": lang,
        "datePublished": date_published,
        "dateModified": date_modified,
        "image": image,
        "isPartOf": {"@id": WEBSITE_ID},
        "author": {"@id": ORG_ID},
        "publisher": {"@id": ORG_ID},
    }


def build_faq_node(faqs):
    """Returns an FAQPage JSON-LD node from (question, answer) tuples or {'question', 'answer'} mappings."""
    entities = []
    for faq in faqs:
        if isinstance(faq, Mapping):
            question, answer = faq["question"], faq["answer"]
        else:
            question, answer = faq
        entities.append(
            {
                "@type": "Question",
                "name": question,
                "acceptedAnswer": {"@type": "Answer", "text": answer},
            }
        )
    return {
        "@type": "FAQPage",
        "mainEntity": entities,
    }

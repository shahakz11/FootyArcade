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


def get_website_id(lang="en"):
    """Returns the locale-scoped canonical WebSite @id (EN, ES, or PT-BR)."""
    if lang == "es":
        return f"{SITE_URL}/es/#website"
    if lang in ("pt", "pt-BR"):
        return f"{SITE_URL}/pt/#website"
    return WEBSITE_ID


DATE_PUBLISHED = "2026-06-01"
FRESHNESS_CONFIG_REL_PATH = os.path.join("data", "freshness_config.json")
LASTMOD_MANIFEST_REL_PATH = os.path.join("data", "lastmod_manifest.json")

# Shared registry of all 83 curated playable League x Mode EN/ES pairs (166 canonical URLs).
# Spanish World Cup child routes publish under /es/ligas/mundial/<slug_es>/ matching the parent hub.
_CURATED_LEAGUE_LABELS: tuple[tuple[str, str, str], ...] = (
    ("premier-league", "Premier League", "premier-league"),
    ("la-liga", "La Liga", "la-liga"),
    ("champions-league", "Champions League", "champions-league"),
    ("europa-league", "Europa League", "europa-league"),
    ("world-cup", "World Cup", "mundial"),
    ("serie-a", "Serie A", "serie-a"),
    ("bundesliga", "Bundesliga", "bundesliga"),
    ("ligue-1", "Ligue 1", "ligue-1"),
    ("brasileirao", "Brasileirão Série A", "brasileirao"),
    ("copa-libertadores", "Copa Libertadores", "copa-libertadores"),
)

_CURATED_LEAGUE_PT_SLUGS: dict[str, str] = {
    "premier-league": "premier-league",
    "la-liga": "la-liga",
    "champions-league": "champions-league",
    "europa-league": "europa-league",
    "world-cup": "copa-do-mundo",
    "serie-a": "serie-a",
    "bundesliga": "bundesliga",
    "ligue-1": "ligue-1",
    "brasileirao": "brasileirao",
    "copa-libertadores": "copa-libertadores",
}

_CONMEBOL_CURATED_MODES: frozenset[str] = frozenset(
    {
        "anyone_but",
        "club_connect",
        "more_or_less",
        "player_chain",
        "teammates",
        "top_transfers",
        "transfer_destination",
    }
)


def _is_curated_league_mode(l_slug: str, gid: str) -> bool:
    if l_slug == "world-cup" and gid == "club_connect":
        return False
    if l_slug in ("brasileirao", "copa-libertadores"):
        return gid in _CONMEBOL_CURATED_MODES
    return True


_CURATED_MODE_SPECS: tuple[tuple[str, str, str, str, str], ...] = (
    ("club_connect", "Club Connect", "Conexión de Clubes", "club-connect", "conexion-de-clubes"),
    ("top_transfers", "Top Transfers", "Top Fichajes", "top-transfers", "top-fichajes"),
    ("top_scorers", "Top Scorers", "Máximos Goleadores", "top-scorers", "maximos-goleadores"),
    ("linem_up", "Lin'em Up", "Once Inicial", "linem-up", "once-inicial"),
    ("this_and_that", "This & That", "Esto y Aquello", "this-and-that", "esto-y-aquello"),
    ("player_chain", "Player Chain", "Cadena de Jugadores", "player-chain", "cadena-de-jugadores"),
    (
        "transfer_destination",
        "Transfer Destination",
        "Destino de Fichaje",
        "transfer-destination",
        "destino-de-fichaje",
    ),
    ("played_with", "Played With", "Jugó Con", "played-with", "jugo-con"),
    ("teammates", "Teammates", "Compañeros", "teammates", "companeros"),
    ("passport_fc", "Passport FC", "Pasaporte FC", "passport-fc", "pasaporte-fc"),
    ("anyone_but", "Anyone But", "Cualquiera Menos", "anyone-but", "cualquiera-menos"),
    ("more_or_less", "More or Less", "Más o Menos", "more-or-less", "mas-o-menos"),
)

_CURATED_MODE_PT_SLUGS: dict[str, str] = {
    "club_connect": "conexao-de-clubes",
    "top_transfers": "top-transferencias",
    "top_scorers": "artilheiros",
    "linem_up": "escalacao",
    "this_and_that": "isso-e-aquilo",
    "player_chain": "cadeia-de-jogadores",
    "transfer_destination": "destino-da-transferencia",
    "played_with": "jogou-com",
    "teammates": "companheiros",
    "passport_fc": "passaporte-fc",
    "anyone_but": "qualquer-um-menos",
    "more_or_less": "mais-ou-menos",
}

CURATED_LEAGUE_MODE_ROUTES: tuple[tuple[str, str, str], ...] = tuple(
    (
        f"{l_name} {m_en} / {m_es}" + (" del Mundial" if l_slug == "world-cup" else ""),
        f"/leagues/{l_slug}/{slug_en}/",
        f"/es/ligas/{l_es_slug}/{slug_es}/",
    )
    for l_slug, l_name, l_es_slug in _CURATED_LEAGUE_LABELS
    for gid, m_en, m_es, slug_en, slug_es in _CURATED_MODE_SPECS
    if _is_curated_league_mode(l_slug, gid)
)

CURATED_LEAGUE_MODE_PT_BY_EN: dict[str, str] = {
    f"/leagues/{l_slug}/{slug_en}/": (
        f"/pt/ligas/{_CURATED_LEAGUE_PT_SLUGS[l_slug]}/{_CURATED_MODE_PT_SLUGS[gid]}/"
    )
    for l_slug, _, _ in _CURATED_LEAGUE_LABELS
    for gid, _, _, slug_en, _ in _CURATED_MODE_SPECS
    if _is_curated_league_mode(l_slug, gid)
}

# All non-daily canonical routes tracked via content-hash manifest
NON_DAILY_MANIFEST_ROUTES: tuple[str, ...] = (
    # 3 Trilingual League Directory Indexes (EN + ES + PT-BR)
    "leagues/index.html",
    "es/ligas/index.html",
    "pt/ligas/index.html",
    # 8 Entity Directory Indexes (EN + ES + PT-BR for clubs/nations)
    "clubs/index.html",
    "es/clubes/index.html",
    "pt/clubes/index.html",
    "nations/index.html",
    "es/selecciones/index.html",
    "pt/selecoes/index.html",
    "awards/index.html",
    "es/premios/index.html",
    # 12 Trilingual Playable Modifier Hubs & Custom Studio (4 EN + 4 ES + 4 PT-BR)
    "play/pass-and-play/index.html",
    "play/online-challenge/index.html",
    "play/practice/index.html",
    "play/create/index.html",
    "es/jugar/pasa-y-juega/index.html",
    "es/jugar/reto-online/index.html",
    "es/jugar/practica/index.html",
    "es/jugar/crear/index.html",
    "pt/jogar/passa-e-joga/index.html",
    "pt/jogar/desafio-online/index.html",
    "pt/jogar/pratica/index.html",
    "pt/jogar/criar/index.html",
    # 16 League & Competition Hubs (8 EN + 8 ES)
    "leagues/premier-league/index.html",
    "leagues/la-liga/index.html",
    "leagues/champions-league/index.html",
    "leagues/serie-a/index.html",
    "leagues/bundesliga/index.html",
    "leagues/ligue-1/index.html",
    "leagues/world-cup/index.html",
    "leagues/europa-league/index.html",
    "es/ligas/premier-league/index.html",
    "es/ligas/la-liga/index.html",
    "es/ligas/champions-league/index.html",
    "es/ligas/serie-a/index.html",
    "es/ligas/bundesliga/index.html",
    "es/ligas/ligue-1/index.html",
    "es/ligas/mundial/index.html",
    "es/ligas/europa-league/index.html",
    "pt/ligas/premier-league/index.html",
    "pt/ligas/la-liga/index.html",
    "pt/ligas/champions-league/index.html",
    "pt/ligas/serie-a/index.html",
    "pt/ligas/bundesliga/index.html",
    "pt/ligas/ligue-1/index.html",
    "pt/ligas/copa-do-mundo/index.html",
    "pt/ligas/europa-league/index.html",
    # 6 LatAm Competition Hubs (2 EN + 2 ES + 2 PT-BR)
    "leagues/brasileirao/index.html",
    "leagues/copa-libertadores/index.html",
    "es/ligas/brasileirao/index.html",
    "es/ligas/copa-libertadores/index.html",
    "pt/ligas/brasileirao/index.html",
    "pt/ligas/copa-libertadores/index.html",
    # 7 Lusophone Entity Hubs (PT-BR)
    "pt/trivia/index.html",
    "pt/premios/index.html",
    "pt/selecoes/brasil/index.html",
    "pt/selecoes/portugal/index.html",
    "pt/selecoes/argentina/index.html",
    "pt/selecoes/franca/index.html",
    "pt/selecoes/espanha/index.html",
    "pt/selecoes/alemanha/index.html",
    "pt/selecoes/italia/index.html",
    "pt/selecoes/inglaterra/index.html",
    "pt/selecoes/uruguai/index.html",
    "pt/selecoes/holanda/index.html",
    "pt/selecoes/croacia/index.html",
    "pt/selecoes/colombia/index.html",
    "pt/clubes/flamengo/index.html",
    "pt/clubes/palmeiras/index.html",
    "pt/clubes/benfica/index.html",
    "pt/clubes/porto/index.html",
    "pt/clubes/sporting-cp/index.html",
    "pt/clubes/real-madrid/index.html",
    "pt/clubes/barcelona/index.html",
    "pt/clubes/manchester-city/index.html",
    "pt/clubes/manchester-united/index.html",
    "pt/clubes/liverpool/index.html",
    "pt/clubes/arsenal/index.html",
    "pt/clubes/chelsea/index.html",
    "pt/clubes/bayern-munich/index.html",
    "pt/clubes/borussia-dortmund/index.html",
    "pt/clubes/paris-saint-germain/index.html",
    "pt/clubes/juventus/index.html",
    "pt/clubes/ac-milan/index.html",
    "pt/clubes/inter-milan/index.html",
    "pt/clubes/atletico-madrid/index.html",
    "pt/clubes/river-plate/index.html",
    # 9 Award & Honours Hubs (3 EN + 3 ES + 3 PT-BR)
    "awards/ballon-dor/index.html",
    "es/premios/balon-de-oro/index.html",
    "pt/premios/bola-de-ouro/index.html",
    "awards/champions-league-winners/index.html",
    "es/premios/ganadores-champions-league/index.html",
    "pt/premios/campeoes-champions-league/index.html",
    "awards/world-cup-winners/index.html",
    "es/premios/ganadores-mundial/index.html",
    "pt/premios/campeoes-copa-do-mundo/index.html",
    # 285 Curated Playable League x Mode Pages (95 EN + 95 ES + 95 PT-BR)
    *(f"{en_path.strip('/')}/index.html" for _, en_path, _ in CURATED_LEAGUE_MODE_ROUTES),
    *(f"{es_path.strip('/')}/index.html" for _, _, es_path in CURATED_LEAGUE_MODE_ROUTES),
    *(f"{pt_path.strip('/')}/index.html" for pt_path in CURATED_LEAGUE_MODE_PT_BY_EN.values()),
    # 112 Curated Club & Nation Entity Hubs (56 EN + 56 ES)
    "clubs/real-madrid/index.html",
    "clubs/barcelona/index.html",
    "clubs/arsenal/index.html",
    "clubs/manchester-united/index.html",
    "clubs/liverpool/index.html",
    "clubs/bayern-munich/index.html",
    "clubs/ac-milan/index.html",
    "clubs/juventus/index.html",
    "clubs/chelsea/index.html",
    "clubs/manchester-city/index.html",
    "clubs/paris-saint-germain/index.html",
    "clubs/inter-milan/index.html",
    "clubs/atletico-madrid/index.html",
    "clubs/borussia-dortmund/index.html",
    "clubs/tottenham-hotspur/index.html",
    "clubs/ajax/index.html",
    "clubs/roma/index.html",
    "clubs/napoli/index.html",
    "clubs/benfica/index.html",
    "clubs/porto/index.html",
    "clubs/sporting-cp/index.html",
    "clubs/as-monaco/index.html",
    "clubs/aston-villa/index.html",
    "clubs/bayer-leverkusen/index.html",
    "clubs/galatasaray/index.html",
    "clubs/lyon/index.html",
    "clubs/newcastle-united/index.html",
    "clubs/sevilla/index.html",
    "clubs/celtic/index.html",
    "clubs/west-ham-united/index.html",
    "clubs/valencia/index.html",
    "clubs/psv-eindhoven/index.html",
    "clubs/marseille/index.html",
    "clubs/villarreal/index.html",
    "clubs/lazio/index.html",
    "clubs/fiorentina/index.html",
    "clubs/everton/index.html",
    "clubs/palmeiras/index.html",
    "clubs/river-plate/index.html",
    "clubs/flamengo/index.html",
    "es/clubes/real-madrid/index.html",
    "es/clubes/barcelona/index.html",
    "es/clubes/arsenal/index.html",
    "es/clubes/manchester-united/index.html",
    "es/clubes/liverpool/index.html",
    "es/clubes/bayern-munich/index.html",
    "es/clubes/ac-milan/index.html",
    "es/clubes/juventus/index.html",
    "es/clubes/chelsea/index.html",
    "es/clubes/manchester-city/index.html",
    "es/clubes/paris-saint-germain/index.html",
    "es/clubes/inter-milan/index.html",
    "es/clubes/atletico-madrid/index.html",
    "es/clubes/borussia-dortmund/index.html",
    "es/clubes/tottenham-hotspur/index.html",
    "es/clubes/ajax/index.html",
    "es/clubes/roma/index.html",
    "es/clubes/napoli/index.html",
    "es/clubes/benfica/index.html",
    "es/clubes/porto/index.html",
    "es/clubes/sporting-cp/index.html",
    "es/clubes/as-monaco/index.html",
    "es/clubes/aston-villa/index.html",
    "es/clubes/bayer-leverkusen/index.html",
    "es/clubes/galatasaray/index.html",
    "es/clubes/lyon/index.html",
    "es/clubes/newcastle-united/index.html",
    "es/clubes/sevilla/index.html",
    "es/clubes/celtic/index.html",
    "es/clubes/west-ham-united/index.html",
    "es/clubes/valencia/index.html",
    "es/clubes/psv-eindhoven/index.html",
    "es/clubes/marseille/index.html",
    "es/clubes/villarreal/index.html",
    "es/clubes/lazio/index.html",
    "es/clubes/fiorentina/index.html",
    "es/clubes/everton/index.html",
    "es/clubes/palmeiras/index.html",
    "es/clubes/river-plate/index.html",
    "es/clubes/flamengo/index.html",
    "nations/brazil/index.html",
    "nations/france/index.html",
    "nations/england/index.html",
    "nations/germany/index.html",
    "nations/argentina/index.html",
    "nations/uruguay/index.html",
    "nations/spain/index.html",
    "nations/italy/index.html",
    "nations/mexico/index.html",
    "nations/colombia/index.html",
    "nations/usa/index.html",
    "nations/portugal/index.html",
    "nations/netherlands/index.html",
    "nations/croatia/index.html",
    "nations/belgium/index.html",
    "nations/morocco/index.html",
    "es/selecciones/brasil/index.html",
    "es/selecciones/francia/index.html",
    "es/selecciones/inglaterra/index.html",
    "es/selecciones/alemania/index.html",
    "es/selecciones/argentina/index.html",
    "es/selecciones/uruguay/index.html",
    "es/selecciones/espana/index.html",
    "es/selecciones/italia/index.html",
    "es/selecciones/mexico/index.html",
    "es/selecciones/colombia/index.html",
    "es/selecciones/estados-unidos/index.html",
    "es/selecciones/portugal/index.html",
    "es/selecciones/paises-bajos/index.html",
    "es/selecciones/croacia/index.html",
    "es/selecciones/belgica/index.html",
    "es/selecciones/marruecos/index.html",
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
    # 6 Graduated PT-BR Guides (index + 5 top guides)
    "pt/guias/index.html",
    "pt/guias/jogos-wordle-futebol/index.html",
    "pt/guias/como-jogar/index.html",
    "pt/guias/verificacao-dados-transferencias/index.html",
    "pt/guias/alternativas-trivia-futebol-diaria/index.html",
    "pt/guias/trivia-futebol-2-jogadores/index.html",
    # 2 Trivia Hubs (EN + ES)
    "trivia/index.html",
    "es/trivia/index.html",
    # 18 Trust, Press & Legal Pages (6 EN + 6 ES + 6 PT)
    "about.html",
    "es/about.html",
    "pt/about.html",
    "contact.html",
    "es/contact.html",
    "pt/contact.html",
    "marketing.html",
    "es/marketing.html",
    "pt/marketing.html",
    "report-bug.html",
    "es/report-bug.html",
    "pt/report-bug.html",
    "privacy.html",
    "es/privacy.html",
    "pt/privacy.html",
    "terms.html",
    "es/terms.html",
    "pt/terms.html",
)

SOCIAL_SAME_AS = [
    "https://www.instagram.com/playmaker.best1",
    "https://www.tiktok.com/@playmaker.best",
    "https://www.youtube.com/@best.playmaker",
    "https://github.com/shahakz11/FootyArcade",
]


def build_contact_point(lang="en"):
    """Returns a localized schema.org/ContactPoint pointing to /es/contact.html or /pt/contact.html."""
    if lang == "es":
        url = f"{SITE_URL}/es/contact.html"
    elif lang in ("pt", "pt-BR"):
        url = f"{SITE_URL}/pt/contact.html"
    else:
        url = f"{SITE_URL}/contact.html"
    return {
        "@type": "ContactPoint",
        "contactType": "customer support",
        "url": url,
        "availableLanguage": ["English", "Spanish", "Portuguese"],
    }


_CACHED_GAMES = None
_CACHED_FRESHNESS_CONFIG = None

_DEFAULT_FRESHNESS_CONFIG = {
    "version": 1,
    "daily_puzzle_cadence": {
        "reset_time_utc": "00:00 UTC",
        "archive_days": 7,
        "en": "Daily puzzles reset at 00:00 UTC",
        "es": "Nuevos retos diarios a las 00:00 UTC",
        "pt": "Novos desafios diários às 00:00 UTC",
    },
    "editorial_review": {
        "iso_date": "2026-12",
        "en": "December 2026",
        "es": "diciembre de 2026",
        "pt": "dezembro de 2026",
    },
    "dataset_cutoff": {
        "default": {
            "iso_date": "2026-06",
            "en": "June 2026",
            "es": "junio de 2026",
            "pt": "junho de 2026",
        },
        "mode_overrides": {
            "more_or_less": {
                "iso_date": "2026-06",
                "en": "June 2026",
                "es": "junio de 2026",
                "pt": "junho de 2026",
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
    norm_lang = str(lang or "en").strip().lower().split("-")[0] or "en"
    if game_id and game_id in overrides:
        entry = overrides[game_id]
        val = entry.get(norm_lang) or entry.get("en")
        if val:
            return val
    default_entry = cutoff_cfg.get("default", {})
    fallback_defaults = _DEFAULT_FRESHNESS_CONFIG["dataset_cutoff"]["default"]
    return (
        default_entry.get(norm_lang)
        or default_entry.get("en")
        or fallback_defaults.get(norm_lang)
        or fallback_defaults["en"]
    )


def get_editorial_review_date(lang="en", root_dir=None):
    """Returns the editorial review date label (e.g. 'December 2026' / 'diciembre de 2026' / 'dezembro de 2026')."""
    cfg = load_freshness_config(root_dir=root_dir)
    review_cfg = cfg.get("editorial_review", {})
    norm_lang = str(lang or "en").strip().lower().split("-")[0] or "en"
    fallback_defaults = _DEFAULT_FRESHNESS_CONFIG["editorial_review"]
    return (
        review_cfg.get(norm_lang)
        or review_cfg.get("en")
        or fallback_defaults.get(norm_lang)
        or fallback_defaults["en"]
    )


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
    if lang == "pt":
        mol_clause = f" ({mol_cutoff} para Mais ou Menos)" if has_mol_override else ""
        return (
            f"Arcade diário gratuito e independente de trivia de futebol com {mode_count} modos de jogo "
            f"no navegador em português, inglês e espanhol; novos desafios diários às {cadence}, baseado em "
            f"registros verificados do Transfermarkt até {cutoff}{mol_clause}."
        )
    if lang == "es":
        mol_clause = f" ({mol_cutoff} para Más o Menos)" if has_mol_override else ""
        return (
            f"Arcade diario gratuito e independiente de trivia de fútbol con {mode_count} modos de juego "
            f"en navegador en español, inglés y portugués; nuevos retos diarios a las {cadence}, basado en registros "
            f"verificados de Transfermarkt hasta {cutoff}{mol_clause}."
        )
    mol_clause = f" ({mol_cutoff} for More or Less)" if has_mol_override else ""
    return (
        f"Independent free daily football trivia arcade with {mode_count} browser game modes "
        f"in English, Spanish, and Portuguese; fresh daily puzzles reset at {cadence}, grounded in verified "
        f"Transfermarkt records through {cutoff}{mol_clause}."
    )


def _localized_alternate_names(lang="en"):
    """Returns localized alternateName disambiguation signals for Organization and WebSite nodes."""
    if lang == "es":
        return ["Playmaker Juego de Fútbol", "Playmaker Trivia"]
    if lang in ("pt", "pt-BR"):
        return ["Playmaker Jogo de Futebol", "Playmaker Quiz"]
    return ["Playmaker Football Trivia", "Playmaker Soccer Trivia"]


def build_organization_node(games=None, lang="en"):
    """Returns the canonical Organization JSON-LD node with @id https://playmaker.best/#organization."""
    return {
        "@type": "Organization",
        "@id": ORG_ID,
        "name": "Playmaker",
        "alternateName": _localized_alternate_names(lang=lang),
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
    """Returns the canonical locale-scoped WebSite JSON-LD node."""
    is_es = lang == "es"
    is_pt = lang in ("pt", "pt-BR")
    node = {
        "@type": "WebSite",
        "@id": get_website_id(lang),
        "name": name or "Playmaker",
        "alternateName": _localized_alternate_names(
            lang="pt" if is_pt else ("es" if is_es else "en")
        ),
        "url": url
        or (f"{SITE_URL}/pt/" if is_pt else f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"),
        "inLanguage": "pt-BR" if is_pt else ("es" if is_es else "en"),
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
    is_pt = lang in ("pt", "pt-BR")
    cfg = load_freshness_config(root_dir=root_dir)
    cutoff_cfg = cfg.get("dataset_cutoff", {})
    default_cfg = cutoff_cfg.get("default", {})
    mol_cfg = cutoff_cfg.get("mode_overrides", {}).get("more_or_less", {})

    default_iso = default_cfg.get("iso_date", "2026-06")
    mol_iso = mol_cfg.get("iso_date", default_iso)
    default_label = get_dataset_cutoff(lang=lang, root_dir=root_dir)
    mol_label = get_dataset_cutoff(lang=lang, game_id="more_or_less", root_dir=root_dir)
    has_mol_override = (mol_iso != default_iso) or (mol_label != default_label)

    if is_pt:
        name = "Base de Dados de Futebol do Playmaker"
        coverage_clause = (
            f"(cobertura 1990/{mol_iso}, {mol_label}, para Mais ou Menos)"
            if has_mol_override
            else f"(cobertura 1990/{default_iso})"
        )
        description = (
            f"Registros verificados do Transfermarkt até {default_label} "
            f"{coverage_clause} e súmulas oficiais da UEFA/FIFA para Escalação."
        )
        temporal_coverage = f"1990/{default_iso}"
        license_url = f"{SITE_URL}/pt/terms.html"
        variables = [
            "Valores de transferências em euros (EUR)",
            "Jogos oficiais por clubes profissionais",
            "Registros de gols",
            "Escalações históricas de partidas",
        ]
        keywords = [
            "trivia de futebol",
            "Transfermarkt",
            "transferências EUR",
            "artilheiros",
            "escalaçōes UEFA/FIFA",
        ]
        default_url = f"{SITE_URL}/pt/about.html"
    elif is_es:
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
        "inLanguage": "pt-BR" if is_pt else ("es" if is_es else "en"),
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
        "inLanguage": "pt-BR" if lang in ("pt", "pt-BR") else lang,
        "datePublished": date_published,
        "dateModified": date_modified,
        "isPartOf": {"@id": get_website_id(lang)},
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
        "inLanguage": "pt-BR" if lang in ("pt", "pt-BR") else lang,
        "datePublished": date_published,
        "dateModified": date_modified,
        "image": image,
        "isPartOf": {"@id": get_website_id(lang)},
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


def build_collection_page_graph(
    canonical_url,
    name,
    description,
    lang,
    date_modified,
    itemlist_name,
    itemlist_items,
    breadcrumb_items,
    faqs=None,
    include_dataset=False,
    about=None,
    date_published=DATE_PUBLISHED,
    games=None,
    extra_nodes=None,
    after_page_nodes=None,
    dataset_position="before_page",
    breadcrumb_first=False,
):
    """Assembles a complete CollectionPage JSON-LD @context/@graph payload."""
    itemlist_id = f"{canonical_url}#itemlist"
    breadcrumb_id = f"{canonical_url}#breadcrumb"
    dataset_node = (
        build_dataset_node(
            lang=lang,
            date_modified=date_modified,
            canonical_url=canonical_url,
        )
        if include_dataset
        else None
    )

    graph_nodes = [
        build_organization_node(games=games, lang=lang),
        build_website_node(lang=lang),
    ]
    if dataset_node is not None and dataset_position == "before_page":
        graph_nodes.append(dataset_node)

    graph_nodes.append(
        build_collection_page_node(
            canonical_url=canonical_url,
            name=name,
            description=description,
            lang=lang,
            date_modified=date_modified,
            itemlist_id=itemlist_id,
            breadcrumb_id=breadcrumb_id,
            date_published=date_published,
            about=about,
        )
    )
    if after_page_nodes:
        graph_nodes.extend(after_page_nodes)
    if dataset_node is not None and dataset_position == "after_page":
        graph_nodes.append(dataset_node)

    itemlist_node = build_item_list_node(
        name=itemlist_name,
        items=itemlist_items,
        node_id=itemlist_id,
    )
    breadcrumb_node = build_breadcrumb_node(
        breadcrumb_items,
        node_id=breadcrumb_id,
    )
    if breadcrumb_first:
        graph_nodes.extend([breadcrumb_node, itemlist_node])
    else:
        graph_nodes.extend([itemlist_node, breadcrumb_node])

    if dataset_node is not None and dataset_position == "after_itemlist":
        graph_nodes.append(dataset_node)
    if faqs:
        graph_nodes.append(build_faq_node(faqs))
    if extra_nodes:
        graph_nodes.extend(extra_nodes)

    return {
        "@context": "https://schema.org",
        "@graph": graph_nodes,
    }

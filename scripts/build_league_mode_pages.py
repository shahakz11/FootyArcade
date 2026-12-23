#!/usr/bin/env python3
"""
scripts/build_league_mode_pages.py — Curated Playable League x Mode Static Pages
================================================================================
Generates 24 self-canonical, immediately playable static League x Mode pages
(12 EN + 12 ES) across Playmaker's 3 flagship competitions and 4 highest-demand
modes:

  Flagship Competitions:
    - premier-league
    - la-liga
    - champions-league

  Promoted Modes:
    - club_connect   -> EN: club-connect   / ES: conexion-de-clubes
    - top_transfers  -> EN: top-transfers  / ES: top-fichajes
    - top_scorers    -> EN: top-scorers    / ES: maximos-goleadores
    - linem_up       -> EN: linem-up       / ES: once-inicial

Each page reuses the exact base game template (`games/{mode}.html` or
`es/games/{mode}.html`) and static pack under `games/league-packs/{league}/{mode}/`,
binds `data-league-slug` and `data-league-mode` on `<body>`, and renders unique
Transfermarkt competition stats, mode-specific tactics, and a visible FAQ
accordion matching its `FAQPage` JSON-LD 1:1 below the fold.
"""

import html as html_lib
import json
import os
import re

from scripts.build_geo_surfaces import format_lives_label, load_seo_metadata
from scripts.jsonld_graph import (
    DATE_PUBLISHED,
    ORG_ID,
    SITE_URL,
    WEBSITE_ID,
    build_breadcrumb_node,
    build_organization_node,
    build_website_node,
    resolve_date_modified,
)

FLAGSHIP_LEAGUES = ("premier-league", "la-liga", "champions-league")

PROMOTED_MODES = (
    {
        "game_id": "club_connect",
        "slug_en": "club-connect",
        "slug_es": "conexion-de-clubes",
        "name_en": "Club Connect",
        "name_es": "Conexión de Clubes",
        "short_en": "Club Connect",
        "short_es": "Conexión de Clubes",
        "guide_en": "/guides/club-connect-strategy/",
        "guide_es": "/es/guias/estrategia-conexion-de-clubes/",
        "unit_en": "club puzzles",
        "unit_es": "retos de clubes",
    },
    {
        "game_id": "top_transfers",
        "slug_en": "top-transfers",
        "slug_es": "top-fichajes",
        "name_en": "Top Transfers",
        "name_es": "Top Fichajes",
        "short_en": "Top Transfers",
        "short_es": "Top Fichajes",
        "guide_en": "/guides/top-transfers-strategy/",
        "guide_es": "/es/guias/estrategia-top-fichajes/",
        "unit_en": "club transfer boards",
        "unit_es": "tableros de traspasos",
    },
    {
        "game_id": "top_scorers",
        "slug_en": "top-scorers",
        "slug_es": "maximos-goleadores",
        "name_en": "Top Scorers",
        "name_es": "Máximos Goleadores",
        "short_en": "Top Scorers",
        "short_es": "Máximos Goleadores",
        "guide_en": "/guides/top-scorers-strategy/",
        "guide_es": "/es/guias/estrategia-maximos-goleadores/",
        "unit_en": "seasons",
        "unit_es": "temporadas verificadas",
    },
    {
        "game_id": "linem_up",
        "slug_en": "linem-up",
        "slug_es": "once-inicial",
        "name_en": "Lin'em Up",
        "name_es": "Once Inicial",
        "short_en": "Lin'em Up",
        "short_es": "Once Inicial",
        "guide_en": "/guides/linem-up-strategy/",
        "guide_es": "/es/guias/estrategia-once-inicial/",
        "unit_en": "historic match lineups",
        "unit_es": "partidos históricos",
    },
)

PROMOTED_MODES_BY_ID = {m["game_id"]: m for m in PROMOTED_MODES}

# Deterministic ordered list of the 12 curated EN/ES route pairs (24 canonical URLs)
PROMOTED_LEAGUE_MODE_PAIRS = [
    {
        "league_slug": league_slug,
        "game_id": mode["game_id"],
        "slug_en": mode["slug_en"],
        "slug_es": mode["slug_es"],
        "en_path": f"/leagues/{league_slug}/{mode['slug_en']}/",
        "es_path": f"/es/ligas/{league_slug}/{mode['slug_es']}/",
    }
    for league_slug in FLAGSHIP_LEAGUES
    for mode in PROMOTED_MODES
]

PROMOTED_ROUTE_MAP = {
    (entry["league_slug"], entry["game_id"]): entry for entry in PROMOTED_LEAGUE_MODE_PAIRS
}

ALL_GAME_IDS = (
    "top_transfers",
    "transfer_destination",
    "top_scorers",
    "club_connect",
    "player_chain",
    "played_with",
    "passport_fc",
    "this_and_that",
    "anyone_but",
    "linem_up",
    "teammates",
    "more_or_less",
)

LEAGUE_META = {
    "premier-league": {
        "name_en": "Premier League",
        "name_es": "Premier League",
        "short_en": "Premier League",
        "short_es": "Premier League",
        "hub_en": "/leagues/premier-league/",
        "hub_es": "/es/ligas/premier-league/",
        "award_en": "Golden Boot",
        "award_es": "Bota de Oro",
        "tactics_en": {
            "club_connect": (
                "Premier League Club Connect boards test whether you can separate Big Six transfer "
                "eras from ambitious mid-table spenders like Newcastle United, Aston Villa, and "
                "West Ham United. Treat card #1 (the cheapest signing in Euros) as an era anchor: "
                "a €12M–€25M arrival from 2016–2019 often narrows the field to two English clubs "
                "before you risk any of your 3 lives."
            ),
            "top_transfers": (
                "Premier League Top Transfers boards convert every British Pound headline into "
                "verified Transfermarkt Euros (€) and exclude loan moves. Start with marquee "
                "record signings for Chelsea, Liverpool, Manchester City, Arsenal, Manchester "
                "United, and Tottenham, then use signing-year hints to separate tightly clustered "
                "€50M–€70M midfielders, defenders, and goalkeepers."
            ),
            "top_scorers": (
                "Across 14 verified Premier League Golden Boot leaderboards, the top two slots are "
                "usually headline strikers and inverted wingers, while slots #5–#10 reward memory "
                "of penalty-taking midfielders and mid-table talismans. Spend your 6 lives on "
                "high-confidence 15+ goal forwards first, then lean on nationality hints to unlock "
                "the final lower-ranked finishers."
            ),
            "linem_up": (
                "Premier League Lin'em Up classics span title deciders, Manchester and North "
                "London derbies, and high-scoring Anfield and Stamford Bridge thrillers. Lock in "
                "squad numbers first—Premier League full-backs, holding midfielders, and regular "
                "#1 goalkeepers rarely switch numbers mid-season—then cross-reference formation "
                "coordinates with nationality flags before tapping a hint."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Los tableros de Conexión de Clubes de la Premier League ponen a prueba tu "
                "capacidad para distinguir las eras de fichajes del Big Six frente a clubes de "
                "fuerte inversión como Newcastle United, Aston Villa o West Ham. Usa la carta #1 "
                "(el traspaso más bajo en euros) como filtro de época y plantel antes de arriesgar "
                "una de tus 3 vidas."
            ),
            "top_transfers": (
                "En Top Fichajes de la Premier League todos los traspasos se muestran en euros "
                "(€) verificados de Transfermarkt y se excluyen las cesiones. Empieza por los "
                "fichajes récord de Liverpool, Chelsea, Manchester City, Arsenal y Manchester "
                "United, y usa la pista de año para ordenar compras muy juntas entre €50M y €75M, "
                "incluidos porteros y arqueros récord."
            ),
            "top_scorers": (
                "En las 14 temporadas verificadas de la Bota de Oro inglesa, los primeros puestos "
                "suelen pertenecer a delanteros centro y extremos goleadores, mientras que las "
                "casillas #5 a #10 exigen recordar lanzadores de penaltis y referentes de equipos "
                "de media tabla. Asegura primero a los artilleros más claros y usa las pistas de "
                "nacionalidad con tus 6 vidas."
            ),
            "linem_up": (
                "Los partidos clásicos de Once Inicial en la Premier League recorren derbis de "
                "Londres y Mánchester y duelos decisivos por el título. Empieza siempre por el "
                "dorsal y la camiseta en el esquema táctico: los laterales, mediocentros y el "
                "arquero / portero titular en Inglaterra mantienen su número durante varias "
                "campañas seguidas."
            ),
        },
    },
    "la-liga": {
        "name_en": "La Liga",
        "name_es": "LaLiga",
        "short_en": "La Liga",
        "short_es": "LaLiga",
        "hub_en": "/leagues/la-liga/",
        "hub_es": "/es/ligas/la-liga/",
        "award_en": "Pichichi",
        "award_es": "Pichichi",
        "tactics_en": {
            "club_connect": (
                "La Liga Club Connect boards span Real Madrid, Barcelona, Atlético Madrid, Sevilla, "
                "Villarreal, Valencia, and Real Sociedad. Because Spanish clubs frequently sign "
                "South American and Iberian talent through stepping-stone clubs, check card #1's "
                "arrival year and fee carefully to distinguish a mid-2010s Sevilla bargain from a "
                "marquee Madrid or Barcelona signing."
            ),
            "top_transfers": (
                "La Liga Top Transfers boards spotlight historic €100M+ release-clause deals at "
                "Barcelona, Real Madrid, and Atlético Madrid alongside smart €20M–€40M records at "
                "Sevilla, Real Sociedad, and Valencia. All figures use verified Transfermarkt "
                "Euros (€) and exclude pure loans—remember that delayed permanent buyouts are "
                "logged in the year the permanent transfer took effect."
            ),
            "top_scorers": (
                "Across 14 verified La Liga Pichichi tables, Lionel Messi, Cristiano Ronaldo, "
                "Karim Benzema, Luis Suárez, and Robert Lewandowski anchor the top spots, while "
                "Spanish and South American strikers from Villarreal, Real Sociedad, Athletic "
                "Club, and Celta Vigo fill out slots #4–#10. Use nationality hints to pinpoint "
                "single-season breakout scorers without burning your 6 lives."
            ),
            "linem_up": (
                "La Liga Lin'em Up fixtures feature El Clásico epics, Madrid derbies, and decisive "
                "title clashes. Spanish league regulations require first-team players to wear "
                "numbers 1–25 (with goalkeepers assigned 1, 13, or 25), making shirt-number "
                "deduction extraordinarily reliable when identifying hidden starters in a 4-3-3 or "
                "4-4-2 shape."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Los retos de Conexión de Clubes de LaLiga abarcan plantillas y planteles de Real "
                "Madrid, Barcelona, Atlético Madrid, Sevilla, Villarreal, Valencia y Real "
                "Sociedad. Observa el año y el importe en euros de la primera carta: las llegadas "
                "de futbolistas sudamericanos y europeos marcan diferencias claras entre los "
                "traspasos de mitad de tabla y los fichajes galácticos."
            ),
            "top_transfers": (
                "Top Fichajes de LaLiga combina cláusulas históricas superiores a €100M en "
                "Barcelona, Real Madrid y Atlético Madrid con récords muy recordados en Sevilla, "
                "Valencia y Villarreal. Todas las cifras están en euros (€) de Transfermarkt y "
                "excluyen cesiones puras, por lo que conviene fijarse en el año exacto del "
                "traspaso definitivo."
            ),
            "top_scorers": (
                "En las 14 temporadas verificadas del Pichichi de LaLiga, figuras como Messi, "
                "Cristiano Ronaldo, Benzema, Luis Suárez y Lewandowski lideran la parte alta, "
                "pero los puestos #4 al #10 dependen de goleadores clave de clubes como "
                "Villarreal, Athletic Club, Real Sociedad y Betis. Aprovecha tus 6 vidas y las "
                "pistas de nacionalidad para cerrar la tabla."
            ),
            "linem_up": (
                "En Once Inicial de LaLiga —desde Clásicos hasta derbis madrileños— el reglamento "
                "español juega a tu favor: la plantilla del primer equipo lleva dorsales del 1 al "
                "25, y los porteros / arqueros usan exclusivamente la camiseta 1, 13 o 25. Cruza "
                "ese número con la bandera y la posición para deducir cada titular."
            ),
        },
    },
    "champions-league": {
        "name_en": "Champions League",
        "name_es": "Champions League",
        "short_en": "UCL",
        "short_es": "Champions",
        "hub_en": "/leagues/champions-league/",
        "hub_es": "/es/ligas/champions-league/",
        "award_en": "UCL Top Scorer",
        "award_es": "Goleador UCL",
        "tactics_en": {
            "club_connect": (
                "Champions League Club Connect draws from 38 verified European powerhouse clubs "
                "across England, Spain, Italy, Germany, France, Portugal, and the Netherlands. "
                "Because all 5 clues were signed permanently by the same UCL club, watch for "
                "cross-league bridges—an early €15M signing from a domestic rival often exposes "
                "Bayern Munich, Inter, Juventus, or Paris Saint-Germain before card #3 flips."
            ),
            "top_transfers": (
                "Champions League Top Transfers brings together 38 elite European club ledgers "
                "in verified Transfermarkt Euros (€), excluding loans. Compare record fees across "
                "PSG, Real Madrid, Barcelona, Bayern Munich, Juventus, Inter, and Premier League "
                "giants—and remember that multi-club stars can appear on more than one club's "
                "all-time incoming fee table."
            ),
            "top_scorers": (
                "Across 14 verified UEFA Champions League campaigns, knockout-stage goals drive "
                "the top half of every board, while group-stage hat-trick specialists often claim "
                "slots #6–#10 with 6–8 goals. Bank the obvious Golden Boot contenders first, then "
                "use club and nationality context with your 6 lives to separate tied finishers."
            ),
            "linem_up": (
                "With 133 verified UEFA Champions League classics—from Istanbul 2005 and La Décima "
                "to modern semi-final comebacks—this is Playmaker's deepest tactical lineup pack. "
                "Identify the match era from the visible starters first, then pair formation zones "
                "with shirt numbers and nationalities to crack the 6 hidden starters."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Conexión de Clubes de la Champions League reúne 38 clubes europeos verificados "
                "de Inglaterra, España, Italia, Alemania, Francia, Portugal y Países Bajos. "
                "Analiza el club de origen y el importe en euros de la carta #1: un fichaje "
                "estratégico dentro de la misma liga suele delatar de inmediato al Bayern Munich, "
                "PSG, Juventus o Inter antes de agotar tus 3 vidas."
            ),
            "top_transfers": (
                "Top Fichajes de la Champions League agrupa 38 grandes clubes europeos con "
                "importes verificados en euros (€) y sin cesiones. Recuerda que figuras como "
                "Neymar, Cristiano Ronaldo, Lukaku o Dembélé aparecen en las listas de más de un "
                "gigante europeo, y usa las pistas de año para ordenar cada traspaso."
            ),
            "top_scorers": (
                "En las 14 campañas verificadas de la Champions League, los tantos en eliminatorias "
                "definen la cima de la tabla, mientras que los goleadores de fase de grupos suelen "
                "ocupar los puestos #6 al #10. Asegura primero a los grandes referentes europeos y "
                "apóyate en tus 6 vidas y pistas de nacionalidad para completar los empates."
            ),
            "linem_up": (
                "Con 133 clásicos verificados de la UEFA Champions League —desde finales míticas "
                "hasta remontadas recientes— este es el paquete táctico más profundo de Playmaker. "
                "Ubica primero la temporada por los titulares visibles y combina dorsal, camiseta, "
                "bandera y posición (incluido el arquero / portero) para resolver los 6 huecos."
            ),
        },
    },
}


def get_promoted_league_mode_href(league_slug, game_id, is_es=False):
    """Return canonical static path if (league_slug, game_id) is promoted, else None."""
    entry = PROMOTED_ROUTE_MAP.get((league_slug, game_id))
    if not entry:
        return None
    return entry["es_path"] if is_es else entry["en_path"]


def _read_pack_total(root_dir, league_slug, game_id):
    idx_path = os.path.join(root_dir, "games", "league-packs", league_slug, game_id, "index.json")
    try:
        with open(idx_path, encoding="utf-8") as f:
            data = json.load(f)
        return int(data.get("count", data.get("total", 0)))
    except (OSError, ValueError, TypeError):
        return 0


def _build_title_and_desc(league_slug, mode, pack_total, is_es):
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    lshort = lmeta["short_es"] if is_es else lmeta["short_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]

    if is_es:
        title = f"{lname} {mname} – Quiz de Fútbol | Playmaker"
        if len(title) > 65:
            title = f"{lshort} {mname} – Trivia Fútbol | Playmaker"
        if len(title) > 65:
            title = f"{lshort} {mname} | Playmaker"
        desc_templates = {
            "club_connect": (
                f"Juega gratis a Conexión de Clubes de la {lname}: {pack_total} retos de clubes "
                "con 5 traspasos verificados en Transfermarkt. Sin registro."
            ),
            "top_transfers": (
                f"Juega gratis a Top Fichajes de la {lname}: {pack_total} tableros de fichajes "
                "récord en euros (€) verificados en Transfermarkt. Sin registro."
            ),
            "top_scorers": (
                f"Juega gratis a Máximos Goleadores de la {lname}: {pack_total} temporadas "
                "verificadas en Transfermarkt. Adivina el Top 10 con 6 vidas."
            ),
            "linem_up": (
                f"Juega gratis a Once Inicial de la {lname}: {pack_total} alineaciones clásicas "
                "verificadas. Deduce los 6 titulares ocultos por dorsal y posición."
            ),
        }
        desc = desc_templates[mode["game_id"]]
    else:
        title = f"{lname} {mname} – Football Quiz | Playmaker"
        if len(title) > 65:
            title = f"{lshort} {mname} Quiz | Playmaker"
        desc_templates = {
            "club_connect": (
                f"Play {lname} Club Connect free: {pack_total} club quizzes where 5 Transfermarkt "
                "signings reveal one mystery club. Instant browser play."
            ),
            "top_transfers": (
                f"Play {lname} Top Transfers free: {pack_total} club record transfer boards in "
                "verified Transfermarkt Euros (€), excluding loans. Instant play."
            ),
            "top_scorers": (
                f"Play {lname} Top Scorers free: {pack_total} verified Transfermarkt seasons. "
                f"Name the {lmeta['award_en']} Top 10 with 6 lives and zero sign-up."
            ),
            "linem_up": (
                f"Play {lname} Lin'em Up free: {pack_total} verified historic match lineups. "
                "Deduce 6 missing starters using formations, shirt numbers, and flags."
            ),
        }
        desc = desc_templates[mode["game_id"]]

    if not (1 <= len(title) <= 65):
        raise ValueError(
            f"Title out of bounds ({len(title)} chars) for {league_slug}/{mode['game_id']} ({is_es}): {title}"
        )
    if not (100 <= len(desc) <= 160):
        raise ValueError(
            f"Description out of bounds ({len(desc)} chars) for {league_slug}/{mode['game_id']} ({is_es}): {desc}"
        )
    return title, desc


def _build_faqs(league_slug, mode, records, pack_total, lives_label, is_es):
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    gid = mode["game_id"]
    peak = records["peak"]
    top_tr = records["top_transfer"]
    sample_match = records["sample_match"]

    if is_es:
        mode_q2 = {
            "club_connect": (
                f"¿Qué tipo de fichajes aparecen en Conexión de Clubes de la {lname}?",
                f"Todos los tableros de Conexión de Clubes de la {lname} utilizan traspasos "
                "permanentes verificados de Transfermarkt en euros (€), ordenados del fichaje "
                "más económico al más caro, actualizados a junio de 2026.",
            ),
            "top_transfers": (
                f"¿Cuentan las cesiones en Top Fichajes de la {lname}?",
                f"No. Top Fichajes de la {lname} solo incluye traspasos permanentes verificados "
                f"en euros (€) en Transfermarkt (actualizado a junio de 2026); por ejemplo, "
                f"{top_tr['player_name']} lidera nuestra referencia con {top_tr['fee_str']} "
                f"({top_tr['to_club']}, {top_tr['year']}).",
            ),
            "top_scorers": (
                f"¿Quién tiene el récord de una sola temporada en {lname} dentro de Playmaker?",
                f"En nuestro archivo verificado de {pack_total} temporadas de la {lname}, "
                f"{peak['scorers']} marca el registro más alto en una sola campaña con "
                f"{peak['goals']} goles para {peak['clubs']} en {peak['season']}.",
            ),
            "linem_up": (
                f"¿Qué partidos incluye Once Inicial de la {lname}?",
                f"El paquete de {lname} reúne {pack_total} encuentros históricos verificados "
                f"—incluidos clásicos como {sample_match}— con formaciones oficiales, dorsales "
                "de camiseta y nacionalidades para deducir a los 6 titulares ocultos.",
            ),
        }
        return [
            (
                f"¿Cuántos puzzles incluye {mname} de la {lname}?",
                f"Esta página dedicada de {mname} de la {lname} incluye {pack_total} "
                f"{mode['unit_es']} verificados de Transfermarkt (actualizados a junio de 2026), "
                f"todos jugables al instante en el navegador con {lives_label} y sin crear cuenta.",
            ),
            mode_q2[gid],
            (
                f"¿Mi progreso en {mname} de la {lname} afecta mi racha diaria global?",
                f"No. Tu progreso en los paquetes de la {lname} se guarda de forma aislada en "
                "el navegador (localStorage) para que puedas jugar toda la colección sin alterar "
                "tu racha diaria global en el modo principal.",
            ),
            (
                f"¿Cómo puedo cambiar entre los puzzles de {mname} de la {lname}?",
                f"Usa los botones Anterior y Siguiente junto al contador del tablero para "
                f"recorrer los {pack_total} {mode['unit_es']}, o vuelve al hub de {lname} para "
                "probar otros modos de trivia de fútbol.",
            ),
        ]

    mode_q2 = {
        "club_connect": (
            f"What transfers are included in {lname} Club Connect?",
            f"Every {lname} Club Connect board uses verified permanent signings from "
            "Transfermarkt in Euros (€), revealed one by one from the lowest to the highest "
            "transfer fee and updated to June 2026.",
        ),
        "top_transfers": (
            f"Are loan moves included in {lname} Top Transfers?",
            f"No. {lname} Top Transfers tracks permanent club signings in verified Transfermarkt "
            f"Euros (€) updated to June 2026 and excludes temporary loans—for example, "
            f"{top_tr['player_name']} headlines our tracked signings at {top_tr['fee_str']} "
            f"for {top_tr['to_club']} ({top_tr['year']}).",
        ),
        "top_scorers": (
            f"Who holds the single-season goal benchmark in Playmaker's {lname} archive?",
            f"Across our {pack_total} verified {lname} seasons, {peak['scorers']} holds the "
            f"single-season benchmark with {peak['goals']} goals for {peak['clubs']} in "
            f"{peak['season']}.",
        ),
        "linem_up": (
            f"Which matches are featured in {lname} Lin'em Up?",
            f"This curated {lname} pack features {pack_total} verified historic matches—"
            f"including classics like {sample_match}—with official formations, shirt numbers, "
            "and nationality flags for all 6 hidden starters.",
        ),
    }
    return [
        (
            f"How many puzzles are in {lname} {mname}?",
            f"This dedicated {lname} {mname} page includes {pack_total} verified "
            f"{mode['unit_en']} grounded in Transfermarkt data updated to June 2026, all "
            f"playable immediately in your browser with {lives_label} and zero sign-up.",
        ),
        mode_q2[gid],
        (
            f"Does playing {lname} {mname} affect my global daily streak?",
            f"No. Progress on {lname} {mname} is stored in its own isolated browser localStorage "
            "bucket so you can play through the entire competition pack without touching your "
            "global daily puzzle streak.",
        ),
        (
            f"How do I play another {lname} {mname} puzzle?",
            f"Use the Prev and Next buttons beside the puzzle counter to cycle through all "
            f"{pack_total} {mode['unit_en']}, or return to the {lname} Hub to launch another "
            "football trivia mode.",
        ),
    ]


def _build_howto(entry, mode, pack_total, lives_label, lang, seo_metadata):
    """Build league-adapted HowTo name, description, and 3 HowToSteps from data/seo_metadata.json."""
    is_es = lang == "es"
    lmeta = LEAGUE_META[entry["league_slug"]]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    gid = mode["game_id"]
    unit = mode["unit_es"] if is_es else mode["unit_en"]

    base_steps = (
        seo_metadata.get(gid, {}).get(lang, {}).get("jsonld", {}).get("howto_steps", [])
        if seo_metadata
        else []
    )

    if is_es:
        howto_name = f"Cómo jugar a {mname} de la {lname}"
        howto_desc = (
            f"Instrucciones paso a paso para jugar a {mname} de la {lname} "
            f"({pack_total} {unit}) en Playmaker."
        )
    else:
        howto_name = f"How to Play {lname} {mname}"
        howto_desc = (
            f"Step-by-step instructions for playing {lname} {mname} "
            f"({pack_total} {unit}) on Playmaker."
        )

    adapted_steps = []
    for idx, step in enumerate(base_steps):
        step_name = step["name"]
        step_text = step["text"]
        if is_es:
            if gid == "club_connect" and idx == 2:
                step_text = step_text.replace(
                    "mantener tu racha diaria",
                    f"completar los {pack_total} {unit} de la {lname}",
                )
            elif gid == "top_transfers" and idx == 0:
                step_text = (
                    f"Revisa el club destacado de la {lname} en este ranking de los "
                    f"10 fichajes récord ({pack_total} {unit} disponibles)."
                )
            elif gid == "top_transfers" and idx == 2:
                step_text = step_text.replace(
                    "mantener tu racha diaria",
                    f"avanzar por el paquete de la {lname} sin tocar tu racha diaria",
                )
            elif gid == "top_scorers" and idx == 0:
                step_text = (
                    f"Consulta la temporada destacada de la {lname} "
                    f"({pack_total} {unit} de 2012/13 a 2025/26)."
                )
            elif gid == "top_scorers" and idx == 2:
                step_text = (
                    f"Desbloquea pistas de nacionalidad o partidos en casillas difíciles "
                    f"y usa Anterior/Siguiente para recorrer las {pack_total} {unit} de la {lname}."
                )
        else:
            if gid == "club_connect" and idx == 2:
                step_text = step_text.replace(
                    "daily streak",
                    f"{lname} pack score across all {pack_total} {unit}",
                )
            elif gid == "top_transfers" and idx == 0:
                step_text = (
                    f"Check the featured {lname} club for this top 10 record transfer "
                    f"leaderboard ({pack_total} {unit} in this pack)."
                )
            elif gid == "top_transfers" and idx == 2:
                step_text = step_text.replace(
                    "protect your daily streak",
                    f"sweep the {lname} pack without affecting your global daily streak",
                )
            elif gid == "top_scorers" and idx == 0:
                step_name = f"Check the {lname} Scoring Season"
                step_text = (
                    f"Review the featured {lname} single-season top-10 leaderboard "
                    f"({pack_total} {unit} from 2012/13 to 2025/26)."
                )
            elif gid == "top_scorers" and idx == 2:
                step_text = (
                    f"Unlock nationality or appearance hints on tough slots and use Prev/Next "
                    f"to play through all {pack_total} {lname} {unit}."
                )
        adapted_steps.append({"name": step_name, "text": step_text})

    return {
        "name": howto_name,
        "description": howto_desc,
        "steps": adapted_steps,
    }


def _render_jsonld(
    entry,
    mode,
    game_meta,
    title,
    desc,
    faqs,
    howto,
    games,
    lang,
    date_modified,
):
    is_es = lang == "es"
    lmeta = LEAGUE_META[entry["league_slug"]]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    canonical_path = entry["es_path"] if is_es else entry["en_path"]
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    leagues_url = f"{SITE_URL}/es/ligas/" if is_es else f"{SITE_URL}/leagues/"
    hub_url = f"{SITE_URL}{lmeta['hub_es'] if is_es else lmeta['hub_en']}"
    leaf_label = mname if is_es else f"{lname} {mname}"

    supports_pnp = bool(game_meta.get("supportsPassAndPlay", False))
    play_mode = ["SinglePlayer", "MultiPlayer"] if supports_pnp else "SinglePlayer"
    number_of_players = {
        "@type": "QuantitativeValue",
        "minValue": 1,
        "maxValue": 2 if supports_pnp else 1,
    }

    graph = [
        build_organization_node(games=games, lang=lang),
        build_website_node(lang=lang),
        {
            "@type": "VideoGame",
            "@id": f"{canonical_url}#game",
            "name": f"{lname} {mname} — Playmaker",
            "url": canonical_url,
            "description": desc,
            "inLanguage": "es" if is_es else "en",
            "genre": ["Trivia", "Deportes"]
            if is_es
            else ["Football Trivia", "Soccer Quiz", "Browser Puzzle Game"],
            "gamePlatform": "Web Browser",
            "applicationCategory": "Game",
            "operatingSystem": "Any",
            "playMode": play_mode,
            "numberOfPlayers": number_of_players,
            "isAccessibleForFree": True,
            "offers": {
                "@type": "Offer",
                "price": "0",
                "priceCurrency": "USD",
                "availability": "https://schema.org/InStock",
            },
            "publisher": {"@id": ORG_ID},
            "isPartOf": {"@id": WEBSITE_ID},
            "image": f"{SITE_URL}/assets/og/game-{mode['game_id']}-{'es' if is_es else 'en'}.png",
            "datePublished": DATE_PUBLISHED,
            "dateModified": date_modified,
        },
        build_breadcrumb_node(
            [
                ("Inicio" if is_es else "Home", home_url),
                ("Ligas" if is_es else "Leagues", leagues_url),
                (lname, hub_url),
                (leaf_label, canonical_url),
            ],
        ),
        {
            "@type": "HowTo",
            "@id": f"{canonical_url}#howto",
            "name": howto["name"],
            "description": howto["description"],
            "step": [
                {
                    "@type": "HowToStep",
                    "position": idx,
                    "name": step["name"],
                    "text": step["text"],
                }
                for idx, step in enumerate(howto["steps"], start=1)
            ],
        },
        {
            "@type": "FAQPage",
            "@id": f"{canonical_url}#faq",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": q,
                    "acceptedAnswer": {"@type": "Answer", "text": a},
                }
                for q, a in faqs
            ],
        },
    ]
    payload = json.dumps(
        {"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False, indent=2
    )
    return (
        "<!-- GEO:JSONLD_START -->\n"
        '    <script type="application/ld+json">\n'
        f"    {payload}\n"
        "    </script>\n"
        "<!-- GEO:JSONLD_END -->"
    )


def _render_editorial_article(entry, mode, records, pack_total, lives_label, is_es):
    lmeta = LEAGUE_META[entry["league_slug"]]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    gid = mode["game_id"]
    hub_href = lmeta["hub_es"] if is_es else lmeta["hub_en"]
    guide_href = mode["guide_es"] if is_es else mode["guide_en"]
    base_game_href = f"/es/games/{gid}.html" if is_es else f"/games/{gid}.html"
    tactics = lmeta["tactics_es"][gid] if is_es else lmeta["tactics_en"][gid]

    peak = records["peak"]
    latest = records["latest"]
    top_tr = records["top_transfer"]
    linem_count = records["linem_count"]
    sample_match = records["sample_match"]

    if is_es:
        heading = f"{lname} {mname}: Estadísticas y Estrategia Verificadas"
        stats_p = (
            f"Este reto dedicado de <strong>{html_lib.escape(mname)} de la "
            f"{html_lib.escape(lname)}</strong> reúne <strong>{pack_total} "
            f"{html_lib.escape(mode['unit_es'])}</strong> verificados con registros de "
            f"Transfermarkt actualizados a junio de 2026. Como referencia del archivo de la "
            f"competición, <strong>{html_lib.escape(peak['scorers'])}</strong> sostiene el récord "
            f"de una campaña con <strong>{peak['goals']} goles</strong> ({html_lib.escape(peak['clubs'])}, "
            f"{html_lib.escape(peak['season'])}), <strong>{html_lib.escape(latest['scorers'])}</strong> "
            f"encabezó {html_lib.escape(latest['season'])} con <strong>{latest['goals']} tantos</strong>, "
            f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> marca la referencia de fichajes "
            f"rastreados con <strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, "
            f"{top_tr['year']}) y Once Inicial archiva <strong>{linem_count} partidos clásicos</strong> "
            f"como {html_lib.escape(sample_match)}."
        )
        tactics_heading = f"Cómo ganar en {mname} de la {lname}"
        cov_label = "Cobertura verificada:"
        cov_text = (
            f"{pack_total} {mode['unit_es']} de {lname} respaldados por Transfermarkt, "
            "actualizados a junio de 2026. Progreso guardado por separado en tu navegador."
        )
        links_html = (
            f'<a href="{hub_href}" class="text-accent hover:underline font-bold">Hub de {html_lib.escape(lname)}</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{base_game_href}" class="text-accent hover:underline font-bold">Modo Diario Global ({html_lib.escape(mname)})</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{guide_href}" class="text-accent hover:underline font-bold">Guía de Estrategia de {html_lib.escape(mname)}</a>'
        )
        sibling_label = f"Más modos de la {lname}:"
        breadcrumb_aria = "Ruta de navegación"
        home_href, home_label = "/es/", "Inicio"
        leagues_href, leagues_label = "/es/ligas/", "Ligas"
        leaf_label = mname
    else:
        heading = f"{lname} {mname}: Verified Competition Stats & Tactics"
        stats_p = (
            f"This dedicated <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> "
            f"page packs <strong>{pack_total} verified {html_lib.escape(mode['unit_en'])}</strong> "
            "powered by Transfermarkt records updated to June 2026. Across our verified "
            f"{html_lib.escape(lname)} dataset, <strong>{html_lib.escape(peak['scorers'])}</strong> "
            f"holds the single-season benchmark with <strong>{peak['goals']} goals</strong> "
            f"({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
            f"<strong>{html_lib.escape(latest['scorers'])}</strong> led {html_lib.escape(latest['season'])} "
            f"with <strong>{latest['goals']} goals</strong>, "
            f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> headlines tracked signings at "
            f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, "
            f"{top_tr['year']}), and Lin'em Up archives <strong>{linem_count} historic fixtures</strong> "
            f"including {html_lib.escape(sample_match)}."
        )
        tactics_heading = f"How to Win {lname} {mname}"
        cov_label = "Verified Coverage:"
        cov_text = (
            f"{pack_total} {lname} {mode['unit_en']} sourced from Transfermarkt, updated to "
            "June 2026. Progress is saved in isolated browser localStorage."
        )
        links_html = (
            f'<a href="{hub_href}" class="text-accent hover:underline font-bold">{html_lib.escape(lname)} Hub</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{base_game_href}" class="text-accent hover:underline font-bold">Global Daily {html_lib.escape(mname)}</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{guide_href}" class="text-accent hover:underline font-bold">{html_lib.escape(mname)} Strategy Guide</a>'
        )
        sibling_label = f"More {lname} Modes:"
        breadcrumb_aria = "Breadcrumb"
        home_href, home_label = "/", "Home"
        leagues_href, leagues_label = "/leagues/", "Leagues"
        leaf_label = f"{lname} {mname}"

    league_slug = entry["league_slug"]
    sibling_links = []
    for other in PROMOTED_MODES:
        if other["game_id"] == gid:
            continue
        other_entry = PROMOTED_ROUTE_MAP[(league_slug, other["game_id"])]
        other_href = other_entry["es_path"] if is_es else other_entry["en_path"]
        other_name = other["name_es"] if is_es else other["name_en"]
        sibling_links.append(
            f'<a href="{other_href}" class="text-accent hover:underline font-bold">{html_lib.escape(other_name)}</a>'
        )
    sibling_links_html = ' <span aria-hidden="true">·</span> '.join(sibling_links)

    breadcrumb_nav_html = (
        f'            <nav aria-label="{breadcrumb_aria}" class="flex flex-wrap items-center gap-2 font-mono text-xs text-on-surface-variant/80">\n'
        f'                <a href="{home_href}" class="hover:text-on-background transition-colors">{html_lib.escape(home_label)}</a>\n'
        '                <span aria-hidden="true" class="text-on-surface-variant">/</span>\n'
        f'                <a href="{leagues_href}" class="hover:text-on-background transition-colors">{html_lib.escape(leagues_label)}</a>\n'
        '                <span aria-hidden="true" class="text-on-surface-variant">/</span>\n'
        f'                <a href="{hub_href}" class="hover:text-on-background transition-colors">{html_lib.escape(lname)}</a>\n'
        '                <span aria-hidden="true" class="text-on-surface-variant">/</span>\n'
        f'                <span class="text-accent font-semibold" aria-current="page">{html_lib.escape(leaf_label)}</span>\n'
        "            </nav>\n"
    )

    return (
        "<!-- GEO:ARTICLE_START -->\n"
        f"{breadcrumb_nav_html}"
        '            <article class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4">\n'
        '                <h2 class="font-headline text-xl uppercase italic text-accent tracking-wide">\n'
        f"                    {html_lib.escape(heading)}\n"
        "                </h2>\n"
        '                <p class="font-body text-on-surface-variant text-sm leading-relaxed">\n'
        f"                    {stats_p}\n"
        "                </p>\n"
        '                <h3 class="font-headline text-base uppercase italic text-on-background tracking-wide pt-1">\n'
        f"                    {html_lib.escape(tactics_heading)}\n"
        "                </h3>\n"
        '                <p class="font-body text-on-surface-variant text-sm leading-relaxed">\n'
        f"                    {html_lib.escape(tactics)}\n"
        "                </p>\n"
        '                <div class="fa-geo-meta border-t border-white/5 pt-3 px-3 py-2.5 rounded-xl space-y-2 text-xs font-mono text-on-surface-variant">\n'
        f"                    <p><strong>{html_lib.escape(cov_label)}</strong> {html_lib.escape(cov_text)}</p>\n"
        f"                    <p>{links_html}</p>\n"
        f"                    <p><strong>{html_lib.escape(sibling_label)}</strong> {sibling_links_html}</p>\n"
        "                </div>\n"
        "            </article>\n"
        "<!-- GEO:ARTICLE_END -->"
    )


def _render_howto_faq(entry, mode, pack_total, lives_label, faqs, howto, is_es):
    lmeta = LEAGUE_META[entry["league_slug"]]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]

    if is_es:
        qf_heading = f"Datos Rápidos · {lname} {mname}"
        faq_heading = f"Preguntas Frecuentes · {lname} {mname}"
        rows = [
            ("Competición", lname),
            ("Paquete Jugable", f"{pack_total} {mode['unit_es']}"),
            ("Vidas", lives_label),
            ("Fuente de Datos", "Transfermarkt (actualizado a junio de 2026)"),
            ("Acceso", "100% gratis en navegador · sin registro · racha aislada"),
        ]
    else:
        qf_heading = f"Quick Facts · {lname} {mname}"
        faq_heading = f"Frequently Asked Questions · {lname} {mname}"
        rows = [
            ("Competition", lname),
            ("Playable Pack", f"{pack_total} {mode['unit_en']}"),
            ("Lives", lives_label),
            ("Data Source", "Transfermarkt (updated to June 2026)"),
            ("Access", "100% free browser play · no sign-up · isolated streak"),
        ]

    rows_html = "\n".join(
        f"""                            <tr>
                                <th scope="row" class="py-2.5 pr-4 font-bold text-on-background whitespace-nowrap">{html_lib.escape(k)}</th>
                                <td class="py-2.5 pl-4 text-on-surface-variant">{html_lib.escape(v)}</td>
                            </tr>"""
        for k, v in rows
    )

    howto_steps_html = "\n".join(
        f"""                    <li class="flex items-start gap-3">
                        <span class="shrink-0 inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 font-mono text-xs font-bold text-accent" aria-hidden="true">{idx:02d}</span>
                        <div class="min-w-0">
                            <h3 class="font-title text-sm font-bold text-on-background">{html_lib.escape(step["name"])}</h3>
                            <p class="font-body text-sm text-on-surface-variant leading-relaxed mt-1">{html_lib.escape(step["text"])}</p>
                        </div>
                    </li>"""
        for idx, step in enumerate(howto["steps"], start=1)
    )

    faq_items_html = "\n".join(
        f"""                    <details class="group bg-black/20 border border-white/10 rounded-xl px-4 py-3">
                        <summary class="cursor-pointer list-none flex items-center justify-between gap-3 font-title font-bold text-sm text-on-background">
                            <span>{html_lib.escape(q)}</span>
                            <span class="text-accent font-mono text-xs shrink-0 transition-transform group-open:rotate-45" aria-hidden="true">+</span>
                        </summary>
                        <p class="mt-2.5 text-sm text-on-surface-variant leading-relaxed font-body">{html_lib.escape(a)}</p>
                    </details>"""
        for q, a in faqs
    )

    return f"""<!-- GEO:HOWTO_FAQ_START -->
            <section class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4" aria-labelledby="quick-facts-heading">
                <h2 id="quick-facts-heading" class="font-headline text-xl uppercase italic text-accent tracking-wide">
                    {html_lib.escape(qf_heading)}
                </h2>
                <div class="overflow-x-auto">
                    <table aria-labelledby="quick-facts-heading" class="w-full text-left text-xs sm:text-sm font-mono text-on-surface-variant">
                        <tbody class="divide-y divide-white/5">
{rows_html}
                        </tbody>
                    </table>
                </div>
            </section>
            <section class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4" aria-labelledby="howto-heading">
                <h2 id="howto-heading" class="font-headline text-xl uppercase italic text-accent tracking-wide">
                    {html_lib.escape(howto["name"])}
                </h2>
                <ol class="space-y-4">
{howto_steps_html}
                </ol>
            </section>
            <section class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4" aria-labelledby="league-mode-faq-heading">
                <h2 id="league-mode-faq-heading" class="font-headline text-xl uppercase italic text-accent tracking-wide">
                    {html_lib.escape(faq_heading)}
                </h2>
                <div class="space-y-2.5">
{faq_items_html}
                </div>
            </section>
<!-- GEO:HOWTO_FAQ_END -->"""


def _rewrite_relative_paths(html_text, is_es):
    """Rewrite base template relative paths for nested League x Mode directories."""
    if is_es:
        # es/games/{mode}.html (depth 2) -> es/ligas/{league}/{mode}/index.html (depth 4)
        # First protect ../../ -> ../../../../, then ../ -> ../../../
        html_text = html_text.replace('href="../../', 'href="__ROOT_PREFIX__')
        html_text = html_text.replace('src="../../', 'src="__ROOT_PREFIX__')
        html_text = html_text.replace('href="../', 'href="../../../')
        html_text = html_text.replace('src="../', 'src="../../../')
        html_text = html_text.replace("__ROOT_PREFIX__", "../../../../")
        game_prefix = "/es/games/"
    else:
        # games/{mode}.html (depth 1) -> leagues/{league}/{mode}/index.html (depth 3)
        html_text = html_text.replace('href="../', 'href="../../../')
        html_text = html_text.replace('src="../', 'src="../../../')
        game_prefix = "/games/"

    # Strip daily archive href from #nav-back-btn on league-mode pages to match #nav-front-btn
    def _disable_nav_back_btn(match):
        tag_html = match.group(0)
        cleaned = re.sub(r'\s+href="[^"]*"', "", tag_html, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+href='[^']*'", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s+aria-disabled="[^"]*"', "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+aria-disabled='[^']*'", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s+tabindex="[^"]*"', "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+tabindex='[^']*'", "", cleaned, flags=re.IGNORECASE)
        return re.sub(
            r'(\bid=["\']nav-back-btn["\'])',
            r'\1 aria-disabled="true" tabindex="-1"',
            cleaned,
            count=1,
            flags=re.IGNORECASE,
        )

    html_text = re.sub(
        r'<a\b[^>]*\bid=["\']nav-back-btn["\'][^>]*>',
        _disable_nav_back_btn,
        html_text,
        flags=re.IGNORECASE,
    )

    # Rewrite sibling game links (e.g. href="top_transfers.html") and any remaining relative
    # archive links (e.g. href="top_transfers_d1.html") to root-relative paths
    for gid in ALL_GAME_IDS:
        html_text = html_text.replace(f'href="{gid}.html"', f'href="{game_prefix}{gid}.html"')
        html_text = re.sub(
            rf'href=(["\']){re.escape(gid)}_d([1-7])\.html\1',
            rf"href=\1{game_prefix}{gid}_d\2.html\1",
            html_text,
        )

    return html_text


def render_league_mode_page(
    root_dir,
    entry,
    records,
    games,
    lang,
    date_modified=None,
):
    is_es = lang == "es"
    league_slug = entry["league_slug"]
    game_id = entry["game_id"]
    mode = PROMOTED_MODES_BY_ID[game_id]
    lmeta = LEAGUE_META[league_slug]
    resolved_date = resolve_date_modified(date_modified)

    games_by_id = {g["id"]: g for g in games}
    game_meta = games_by_id.get(game_id, {})
    lives_label = format_lives_label(game_meta, lang=lang)
    pack_total = _read_pack_total(root_dir, league_slug, game_id)
    if pack_total <= 0:
        raise RuntimeError(
            f"Missing or empty league pack for {league_slug}/{game_id} (total={pack_total})"
        )

    template_path = (
        os.path.join(root_dir, "es", "games", f"{game_id}.html")
        if is_es
        else os.path.join(root_dir, "games", f"{game_id}.html")
    )
    with open(template_path, encoding="utf-8") as f:
        html_text = f.read()

    en_path = entry["en_path"]
    es_path = entry["es_path"]
    en_url = f"{SITE_URL}{en_path}"
    es_url = f"{SITE_URL}{es_path}"
    canonical_url = es_url if is_es else en_url
    asset_prefix = "../../../../" if is_es else "../../../"

    title, desc = _build_title_and_desc(league_slug, mode, pack_total, is_es=is_es)
    faqs = _build_faqs(league_slug, mode, records, pack_total, lives_label, is_es=is_es)
    seo_metadata = load_seo_metadata(root_dir=root_dir)
    howto = _build_howto(entry, mode, pack_total, lives_label, lang, seo_metadata)

    # 1. Rewrite relative asset & sibling links
    html_text = _rewrite_relative_paths(html_text, is_es=is_es)

    # 1b. Promoted League x Mode pages unconditionally run in League Mode, so retain the
    # deferred static footy-league-mode.min.js script right after footy-permalink.min.js.
    if "footy-league-mode.min.js" not in html_text:
        html_text = re.sub(
            r'(<script\s+defer\s+src="([^"]*?)footy-permalink\.min\.js(\?v=[^"]*)?"\s*></script>)',
            lambda m: (
                f"{m.group(1)}\n"
                f'<script defer src="{m.group(2)}footy-league-mode.min.js{m.group(3) or ""}"></script>'
            ),
            html_text,
            count=1,
        )

    # 2. Update <title>, meta description, canonical, hreflang, OG/Twitter tags
    esc_title = html_lib.escape(title, quote=True)
    esc_desc = html_lib.escape(desc, quote=True)
    html_text = re.sub(
        r"<title>.*?</title>",
        f"<title>{html_lib.escape(title)}</title>",
        html_text,
        count=1,
        flags=re.DOTALL,
    )
    html_text = re.sub(
        r'<meta\s+name="description"\s+content="[^"]*"\s*/?>',
        f'<meta name="description" content="{esc_desc}"/>',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<link\s+rel="canonical"\s+href="[^"]*"\s*/?>',
        f'<link rel="canonical" href="{canonical_url}" />',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<link\s+rel="alternate"\s+hreflang="en"\s+href="[^"]*"\s*/?>',
        f'<link rel="alternate" hreflang="en" href="{en_url}" />',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<link\s+rel="alternate"\s+hreflang="es"\s+href="[^"]*"\s*/?>',
        f'<link rel="alternate" hreflang="es" href="{es_url}" />',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<link\s+rel="alternate"\s+hreflang="x-default"\s+href="[^"]*"\s*/?>',
        f'<link rel="alternate" hreflang="x-default" href="{en_url}" />',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<meta\s+property="og:title"\s+content="[^"]*"\s*/?>',
        f'<meta property="og:title" content="{esc_title}"/>',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<meta\s+property="og:description"\s+content="[^"]*"\s*/?>',
        f'<meta property="og:description" content="{esc_desc}"/>',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<meta\s+property="og:url"\s+content="[^"]*"\s*/?>',
        f'<meta property="og:url" content="{canonical_url}"/>',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<meta\s+property="og:image:alt"\s+content="[^"]*"\s*/?>',
        f'<meta property="og:image:alt" content="{esc_title}"/>',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<meta\s+name="twitter:image:alt"\s+content="[^"]*"\s*/?>',
        f'<meta name="twitter:image:alt" content="{esc_title}"/>',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<meta\s+name="twitter:title"\s+content="[^"]*"\s*/?>',
        f'<meta name="twitter:title" content="{esc_title}"/>',
        html_text,
        count=1,
    )
    html_text = re.sub(
        r'<meta\s+name="twitter:description"\s+content="[^"]*"\s*/?>',
        f'<meta name="twitter:description" content="{esc_desc}"/>',
        html_text,
        count=1,
    )

    # 3. Update language switcher links in header
    html_text = html_text.replace(f'href="/games/{game_id}.html"', f'href="{en_path}"', 1)
    html_text = html_text.replace(f'href="/es/games/{game_id}.html"', f'href="{es_path}"', 1)

    # 4. Bind static league context on <body>
    html_text = re.sub(
        r"<body(\s+[^>]*)?>",
        lambda m: (
            f'<body{m.group(1) or ""} data-league-slug="{league_slug}" '
            f'data-league-mode="{game_id}" data-asset-prefix="{asset_prefix}">'
        ),
        html_text,
        count=1,
    )

    # 5. Update <h1> to reflect {League} · {Mode} without changing above-the-fold height
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    h1_inner = (
        f"<span>{html_lib.escape(lname.upper())}</span> "
        f'<span class="fa-h1-mod">· {html_lib.escape(mname)}</span>'
    )
    html_text = re.sub(
        r"(<h1\b[^>]*>).*?(</h1>)",
        lambda m: f"{m.group(1)}{h1_inner}{m.group(2)}",
        html_text,
        count=1,
        flags=re.DOTALL,
    )

    # 6. Replace JSON-LD, Editorial Article, and Quick Facts + How-To + FAQ accordion
    jsonld_block = _render_jsonld(
        entry=entry,
        mode=mode,
        game_meta=game_meta,
        title=title,
        desc=desc,
        faqs=faqs,
        howto=howto,
        games=games,
        lang=lang,
        date_modified=resolved_date,
    )
    html_text = re.sub(
        r"<!-- GEO:JSONLD_START -->.*?<!-- GEO:JSONLD_END -->",
        lambda _: jsonld_block,
        html_text,
        count=1,
        flags=re.DOTALL,
    )

    article_block = _render_editorial_article(
        entry=entry,
        mode=mode,
        records=records,
        pack_total=pack_total,
        lives_label=lives_label,
        is_es=is_es,
    )
    html_text = re.sub(
        r"<!-- GEO:ARTICLE_START -->.*?<!-- GEO:ARTICLE_END -->",
        lambda _: article_block,
        html_text,
        count=1,
        flags=re.DOTALL,
    )

    faq_block = _render_howto_faq(
        entry=entry,
        mode=mode,
        pack_total=pack_total,
        lives_label=lives_label,
        faqs=faqs,
        howto=howto,
        is_es=is_es,
    )
    html_text = re.sub(
        r"<!-- GEO:HOWTO_FAQ_START -->.*?<!-- GEO:HOWTO_FAQ_END -->",
        lambda _: faq_block,
        html_text,
        count=1,
        flags=re.DOTALL,
    )

    return html_text


def generate_all_league_mode_pages(
    root_dir,
    records_by_league,
    games,
    write_page_fn,
    write_manifest_page_fn=None,
    date_modified=None,
):
    """Generate all 24 curated playable League x Mode static pages (12 EN + 12 ES)."""
    written = []
    for entry in PROMOTED_LEAGUE_MODE_PAIRS:
        league_slug = entry["league_slug"]
        records = records_by_league[league_slug]
        if write_manifest_page_fn is not None:
            written.append(
                write_manifest_page_fn(
                    root_dir,
                    entry["en_path"],
                    lambda dm, _entry=entry, _rec=records: render_league_mode_page(
                        root_dir=root_dir,
                        entry=_entry,
                        records=_rec,
                        games=games,
                        lang="en",
                        date_modified=dm,
                    ),
                    build_date=date_modified,
                )
            )
            written.append(
                write_manifest_page_fn(
                    root_dir,
                    entry["es_path"],
                    lambda dm, _entry=entry, _rec=records: render_league_mode_page(
                        root_dir=root_dir,
                        entry=_entry,
                        records=_rec,
                        games=games,
                        lang="es",
                        date_modified=dm,
                    ),
                    build_date=date_modified,
                )
            )
        else:
            en_html = render_league_mode_page(
                root_dir=root_dir,
                entry=entry,
                records=records,
                games=games,
                lang="en",
                date_modified=date_modified,
            )
            es_html = render_league_mode_page(
                root_dir=root_dir,
                entry=entry,
                records=records,
                games=games,
                lang="es",
                date_modified=date_modified,
            )
            written.append(write_page_fn(root_dir, entry["en_path"], en_html))
            written.append(write_page_fn(root_dir, entry["es_path"], es_html))
    return written

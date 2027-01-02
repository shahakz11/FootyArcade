#!/usr/bin/env python3
"""
scripts/build_league_mode_pages.py — Curated Playable League x Mode Static Pages
================================================================================
Generates 54 self-canonical, immediately playable static League x Mode pages
(27 EN + 27 ES) across Playmaker's 7 promoted competitions:

  Promoted Competitions:
    - premier-league    (4 modes: club_connect, top_transfers, top_scorers, linem_up)
    - la-liga           (4 modes: club_connect, top_transfers, top_scorers, linem_up)
    - champions-league  (4 modes: club_connect, top_transfers, top_scorers, linem_up)
    - world-cup         (3 modes: top_transfers, top_scorers, linem_up — no club_connect pack)
    - serie-a           (4 modes: club_connect, top_transfers, top_scorers, linem_up)
    - bundesliga        (4 modes: club_connect, top_transfers, top_scorers, linem_up)
    - ligue-1           (4 modes: club_connect, top_transfers, top_scorers, linem_up)

  Promoted Modes:
    - club_connect   -> EN: club-connect   / ES: conexion-de-clubes
    - top_transfers  -> EN: top-transfers  / ES: top-fichajes
    - top_scorers    -> EN: top-scorers    / ES: maximos-goleadores
    - linem_up       -> EN: linem-up       / ES: once-inicial

Each page reuses the exact base game template (`games/{mode}.html` or
`es/games/{mode}.html`) and static pack under `games/league-packs/{league}/{mode}/`,
binds `data-league-slug` and `data-league-mode` on `<body>`, and renders unique
Transfermarkt competition record tables, competition-specific tactics, and 4
competition-grounded FAQs matching its `FAQPage` JSON-LD 1:1 below the fold.
"""

import glob
import html as html_lib
import json
import os
import re
import sys
from urllib.parse import quote as url_quote

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from scripts.build_geo_surfaces import format_lives_label, load_seo_metadata
from scripts.i18n_es import translate_nationality_es
from scripts.i18n_locale import (
    get_locale_config,
    get_locale_dir,
    get_locale_route,
    normalize_locale_code,
    translate_formation,
    translate_match_round,
    translate_nationality,
    translate_position,
)
from scripts.jsonld_graph import (
    DATE_PUBLISHED,
    ORG_ID,
    SITE_URL,
    build_breadcrumb_node,
    build_organization_node,
    build_website_node,
    get_website_id,
    resolve_date_modified,
)
from scripts.league_mode_pt_content import (
    PT_LEAGUE_META,
    build_editorial_intro_pt,
    build_factoids_pt,
    build_faqs_pt,
    build_howto_pt,
    build_tactics_pt,
    build_title_and_desc_pt,
    resolve_mode_unit_pt,
)
from scripts.league_mode_expansion_data import (
    EXPANSION_MODES,
    EXPANSION_PROMOTED_MODES,
    EXPANSION_TACTICS_EN,
    EXPANSION_TACTICS_ES,
    WAVE_1_MODES,
    WAVE_2_MODES,
    build_expansion_factoids,
    build_expansion_faqs,
    build_expansion_howto,
    build_expansion_record_table,
    build_expansion_title_and_desc,
    validate_league_mode_quality_gate,
)

FLAGSHIP_LEAGUES = (
    "premier-league",
    "la-liga",
    "champions-league",
    "europa-league",
    "world-cup",
    "serie-a",
    "bundesliga",
    "ligue-1",
    "brasileirao",
    "copa-libertadores",
)

PROMOTED_LEAGUE_MODES = {
    "premier-league": (
        "club_connect",
        "top_transfers",
        "top_scorers",
        "linem_up",
        "this_and_that",
        "player_chain",
        *WAVE_1_MODES,
        *WAVE_2_MODES,
    ),
    "la-liga": (
        "club_connect",
        "top_transfers",
        "top_scorers",
        "linem_up",
        "this_and_that",
        "player_chain",
        *WAVE_1_MODES,
        *WAVE_2_MODES,
    ),
    "champions-league": (
        "club_connect",
        "top_transfers",
        "top_scorers",
        "linem_up",
        "this_and_that",
        "player_chain",
        *WAVE_1_MODES,
        *WAVE_2_MODES,
    ),
    "europa-league": (
        "club_connect",
        "top_transfers",
        "top_scorers",
        "linem_up",
        "this_and_that",
        "player_chain",
        *WAVE_1_MODES,
        *WAVE_2_MODES,
    ),
    "world-cup": (
        "top_transfers",
        "top_scorers",
        "linem_up",
        "this_and_that",
        "player_chain",
        *WAVE_1_MODES,
        *WAVE_2_MODES,
    ),
    "serie-a": (
        "club_connect",
        "top_transfers",
        "top_scorers",
        "linem_up",
        "this_and_that",
        "player_chain",
        *WAVE_1_MODES,
        *WAVE_2_MODES,
    ),
    "bundesliga": (
        "club_connect",
        "top_transfers",
        "top_scorers",
        "linem_up",
        "this_and_that",
        "player_chain",
        *WAVE_1_MODES,
        *WAVE_2_MODES,
    ),
    "ligue-1": (
        "club_connect",
        "top_transfers",
        "top_scorers",
        "linem_up",
        "this_and_that",
        "player_chain",
        *WAVE_1_MODES,
        *WAVE_2_MODES,
    ),
    "brasileirao": (
        "club_connect",
        "top_transfers",
        "player_chain",
        "transfer_destination",
        "teammates",
        "anyone_but",
        "more_or_less",
    ),
    "copa-libertadores": (
        "club_connect",
        "top_transfers",
        "player_chain",
        "transfer_destination",
        "teammates",
        "anyone_but",
        "more_or_less",
    ),
}

PROMOTED_MODES = (
    {
        "game_id": "club_connect",
        "slug_en": "club-connect",
        "slug_es": "conexion-de-clubes",
        "slug_pt": "conexao-de-clubes",
        "name_en": "Club Connect",
        "name_es": "Conexión de Clubes",
        "name_pt": "Conexão de Clubes",
        "short_en": "Club Connect",
        "short_es": "Conexión de Clubes",
        "short_pt": "Conexão de Clubes",
        "guide_en": "/guides/club-connect-strategy/",
        "guide_es": "/es/guias/estrategia-conexion-de-clubes/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "club puzzles",
        "unit_es": "retos de clubes",
        "unit_pt": "desafios de clubes",
    },
    {
        "game_id": "top_transfers",
        "slug_en": "top-transfers",
        "slug_es": "top-fichajes",
        "slug_pt": "top-transferencias",
        "name_en": "Top Transfers",
        "name_es": "Top Fichajes",
        "name_pt": "Top Transferências",
        "short_en": "Top Transfers",
        "short_es": "Top Fichajes",
        "short_pt": "Top Transferências",
        "guide_en": "/guides/top-transfers-strategy/",
        "guide_es": "/es/guias/estrategia-top-fichajes/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "club transfer boards",
        "unit_es": "tableros de traspasos",
        "unit_pt": "rankings de transferências",
    },
    {
        "game_id": "top_scorers",
        "slug_en": "top-scorers",
        "slug_es": "maximos-goleadores",
        "slug_pt": "artilheiros",
        "name_en": "Top Scorers",
        "name_es": "Máximos Goleadores",
        "name_pt": "Artilheiros",
        "short_en": "Top Scorers",
        "short_es": "Máximos Goleadores",
        "short_pt": "Artilheiros",
        "guide_en": "/guides/top-scorers-strategy/",
        "guide_es": "/es/guias/estrategia-maximos-goleadores/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "season and club boards",
        "unit_es": "tablas de temporadas y clubes",
        "unit_pt": "tabelas de temporadas e clubes",
    },
    {
        "game_id": "linem_up",
        "slug_en": "linem-up",
        "slug_es": "once-inicial",
        "slug_pt": "escalacao",
        "name_en": "Lin'em Up",
        "name_es": "Once Inicial",
        "name_pt": "Escalação",
        "short_en": "Lin'em Up",
        "short_es": "Once Inicial",
        "short_pt": "Escalação",
        "guide_en": "/guides/linem-up-strategy/",
        "guide_es": "/es/guias/estrategia-once-inicial/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "historic match lineups",
        "unit_es": "partidos históricos",
        "unit_pt": "jogos históricos",
    },
    {
        "game_id": "this_and_that",
        "slug_en": "this-and-that",
        "slug_es": "esto-y-aquello",
        "slug_pt": "isso-e-aquilo",
        "name_en": "This & That",
        "name_es": "Esto y Aquello",
        "name_pt": "Isso e Aquilo",
        "short_en": "This & That",
        "short_es": "Esto y Aquello",
        "short_pt": "Isso e Aquilo",
        "guide_en": "/guides/this-and-that-strategy/",
        "guide_es": "/es/guias/estrategia-esto-y-aquello/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "football grid puzzles",
        "unit_es": "retos de cuadrícula",
        "unit_pt": "desafios de grade",
    },
    {
        "game_id": "player_chain",
        "slug_en": "player-chain",
        "slug_es": "cadena-de-jugadores",
        "slug_pt": "cadeia-de-jogadores",
        "name_en": "Player Chain",
        "name_es": "Cadena de Jugadores",
        "name_pt": "Cadeia de Jogadores",
        "short_en": "Player Chain",
        "short_es": "Cadena de Jugadores",
        "short_pt": "Cadeia de Jogadores",
        "guide_en": "/guides/player-chain-strategy/",
        "guide_es": "/es/guias/estrategia-cadena-de-jugadores/",
        "guide_pt": "/pt/guias/como-jogar/",
        "unit_en": "career path chains",
        "unit_es": "cadenas de trayectoria",
        "unit_pt": "cadeias de carreira",
    },
    *EXPANSION_PROMOTED_MODES,
)

PROMOTED_MODES_BY_ID = {m["game_id"]: m for m in PROMOTED_MODES}

_LEAGUES_PREFIX_EN = get_locale_route("en", "leagues", "/leagues")
_LEAGUES_PREFIX_ES = get_locale_route("es", "leagues", "/es/ligas")
_LEAGUES_PREFIX_PT = get_locale_route("pt", "leagues", "/pt/ligas")

# Deterministic ordered list of all 95 curated EN/ES/PT-BR route triples (285 canonical URLs).
PROMOTED_LEAGUE_MODE_PAIRS = [
    {
        "league_slug": league_slug,
        "game_id": game_id,
        "slug_en": PROMOTED_MODES_BY_ID[game_id]["slug_en"],
        "slug_es": PROMOTED_MODES_BY_ID[game_id]["slug_es"],
        "slug_pt": PROMOTED_MODES_BY_ID[game_id]["slug_pt"],
        "en_path": f"{_LEAGUES_PREFIX_EN}/{league_slug}/{PROMOTED_MODES_BY_ID[game_id]['slug_en']}/",
        "es_path": (
            f"{_LEAGUES_PREFIX_ES}/{'mundial' if league_slug == 'world-cup' else league_slug}/"
            f"{PROMOTED_MODES_BY_ID[game_id]['slug_es']}/"
        ),
        "pt_path": (
            f"{_LEAGUES_PREFIX_PT}/{'copa-do-mundo' if league_slug == 'world-cup' else league_slug}/"
            f"{PROMOTED_MODES_BY_ID[game_id]['slug_pt']}/"
        ),
    }
    for league_slug in FLAGSHIP_LEAGUES
    for game_id in PROMOTED_LEAGUE_MODES[league_slug]
]

PROMOTED_ROUTE_MAP = {
    (entry["league_slug"], entry["game_id"]): entry for entry in PROMOTED_LEAGUE_MODE_PAIRS
}


def _load_all_game_ids(root_dir=_REPO_ROOT):
    """Load all live game IDs from games.json in declaration order."""
    games_path = os.path.join(root_dir, "games.json")
    with open(games_path, encoding="utf-8") as f:
        games_data = json.load(f)
    seen = set()
    game_ids = []
    for item in games_data:
        if not isinstance(item, dict):
            continue
        gid = item.get("id")
        if isinstance(gid, str) and gid and gid not in seen:
            seen.add(gid)
            game_ids.append(gid)
    return tuple(game_ids)


ALL_GAME_IDS = _load_all_game_ids()

LEAGUE_META = {
    "premier-league": {
        "name_en": "Premier League",
        "name_es": "Premier League",
        "short_en": "Premier League",
        "short_es": "Premier League",
        "prep_es": "de la",
        "hub_en": "/leagues/premier-league/",
        "hub_es": "/es/ligas/premier-league/",
        "award_en": "Golden Boot",
        "award_es": "Bota de Oro",
        "era_en": "2012/13–2025/26",
        "era_es": "2012/13–2025/26",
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
            "this_and_that": (
                "Premier League This & That football grids revolve around London-to-Manchester "
                "crossings, Big Six loan-to-permanent bridges, and prolific overseas contingents "
                "from France, Brazil, Portugal, and the Netherlands. On tight club-versus-club "
                "squares—such as Arsenal and Chelsea or Manchester United and Tottenham—scan "
                "veteran goalkeepers, wingers, and domestic journeymen who made senior appearances "
                "since 1990 before spending a position hint."
            ),
            "player_chain": (
                "Premier League Player Chain boards test English pyramid mobility: Championship "
                "promotions, mid-table stepping stones like Southampton, Brighton, and Crystal "
                "Palace, and intra-England Big Six switches. Use reliable multi-club English "
                "or Premier League regulars as safe bridge guesses on steps 1 and 2 to unlock "
                "nationality and position clues, then lock in the Mystery Player once the "
                "club overlap narrows to one modern or classic English-flight career."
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
            "this_and_that": (
                "La cuadrícula inglesa de Esto y Aquello explota traspasos cruzados entre Londres, "
                "Mánchester y Merseyside junto a colonias brasileñas, francesas y portuguesas. "
                "En cruces exigentes como Arsenal con Chelsea o Manchester United con Tottenham, "
                "piensa en extremos, porteros y veteranos con partidos oficiales desde 1990 antes "
                "de gastar tus pistas de posición."
            ),
            "player_chain": (
                "Cadena de Jugadores en Inglaterra premia dominar los saltos desde el Championship "
                "y clubes puente como Southampton, Crystal Palace o Aston Villa hacia el Big Six. "
                "Asegura los dos primeros eslabones con futbolistas que pasaron por varios clubes "
                "ingleses para revelar nacionalidad y demarcación antes de lanzar tu disparo "
                "directo al Jugador Misterioso."
            ),
        },
    },
    "la-liga": {
        "name_en": "La Liga",
        "name_es": "LaLiga",
        "short_en": "La Liga",
        "short_es": "LaLiga",
        "prep_es": "de",
        "hub_en": "/leagues/la-liga/",
        "hub_es": "/es/ligas/la-liga/",
        "award_en": "Pichichi",
        "award_es": "Pichichi",
        "era_en": "2012/13–2025/26",
        "era_es": "2012/13–2025/26",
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
            "this_and_that": (
                "La Liga This & That grids highlight Spanish rivalry crossings—Real Madrid and "
                "Atlético Madrid, Barcelona and Sevilla, Valencia and Villarreal—plus Argentine, "
                "Uruguayan, Brazilian, and French stars who thrived in Primera División. Remember "
                "that senior reserve-team appearances do not count as first-team spells; rely on "
                "verified Primera and cup starters since 1990 to keep all 5 lives intact."
            ),
            "player_chain": (
                "La Liga Player Chain traces Iberian and South American trajectories moving "
                "through Sevilla, Valencia, Real Sociedad, Villarreal, and Real Betis on the way "
                "to or from Madrid and Barcelona. Open each chain with versatile Spanish "
                "internationals or La Liga journeymen to uncover the target's nationality and "
                "position without wasting guesses, then pinpoint the exact career path."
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
            "this_and_that": (
                "Esto y Aquello de LaLiga brilla en los cruces ibéricos entre Real Madrid, "
                "Atlético, Barcelona, Sevilla, Valencia y Villarreal, además de figuras "
                "argentinas, uruguayas y brasileñas en España. Recuerda que los partidos en "
                "filiales no cuentan como primer equipo; apóyate en titulares verificados desde "
                "1990 para proteger tus 5 vidas."
            ),
            "player_chain": (
                "Cadena de Jugadores en LaLiga recorre trayectorias que pasan por Sevilla, "
                "Villarreal, Real Sociedad, Valencia o Betis antes o después de llegar a los "
                "gigantes españoles. Abre la cadena con futbolistas españoles de amplio recorrido "
                "para desbloquear bandera y posición y resolver al Jugador Misterioso sin apuros."
            ),
        },
    },
    "champions-league": {
        "name_en": "Champions League",
        "name_es": "Champions League",
        "short_en": "UCL",
        "short_es": "Champions",
        "prep_es": "de la",
        "hub_en": "/leagues/champions-league/",
        "hub_es": "/es/ligas/champions-league/",
        "award_en": "UCL Top Scorer",
        "award_es": "Goleador UCL",
        "era_en": "2012/13–2025/26",
        "era_es": "2012/13–2025/26",
        "tactics_en": {
            "club_connect": (
                "Champions League Club Connect draws from 39 verified European powerhouse clubs "
                "across England, Spain, Italy, Germany, France, Portugal, and the Netherlands. "
                "Because all 5 clues were signed permanently by the same UCL club, watch for "
                "cross-league bridges—an early €15M signing from a domestic rival often exposes "
                "Bayern Munich, Inter, Juventus, or Paris Saint-Germain before card #3 flips."
            ),
            "top_transfers": (
                "Champions League Top Transfers brings together 39 elite European club ledgers "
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
            "this_and_that": (
                "Champions League This & That pairs Europe's biggest cross-border giants—Real "
                "Madrid, Bayern Munich, AC Milan, Inter, Juventus, PSG, Barcelona, and Chelsea—"
                "with continental honours and top footballing nations. Think of serial European "
                "nomads like Zlatan Ibrahimović, Clarence Seedorf, Ángel Di María, and Arturo "
                "Vidal who bridged multiple top-five leagues and knockout campaigns."
            ),
            "player_chain": (
                "Champions League Player Chain links continental careers spanning England, Spain, "
                "Italy, Germany, France, Portugal, and the Netherlands. Because each step adds "
                "another European powerhouse or feeder club like Ajax, Porto, or Benfica, use "
                "multi-league Champions League veterans to bridge the early clubs safely and "
                "isolate the Mystery Player as soon as two elite leagues intersect."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Conexión de Clubes de la Champions League reúne 39 clubes europeos verificados "
                "de Inglaterra, España, Italia, Alemania, Francia, Portugal y Países Bajos. "
                "Analiza el club de origen y el importe en euros de la carta #1: un fichaje "
                "estratégico dentro de la misma liga suele delatar de inmediato al Bayern Munich, "
                "PSG, Juventus o Inter antes de agotar tus 3 vidas."
            ),
            "top_transfers": (
                "Top Fichajes de la Champions League agrupa 39 grandes clubes europeos con "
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
            "this_and_that": (
                "Esto y Aquello de la Champions League cruza a los grandes campeones europeos "
                "—Real Madrid, Bayern Munich, AC Milan, Inter, Juventus, PSG y Barcelona— con "
                "títulos continentales y selecciones top. Piensa en trotamundos de élite como "
                "Ibrahimović, Seedorf, Di María o Robben que enlazaron varias grandes ligas."
            ),
            "player_chain": (
                "Cadena de Jugadores en la Champions League conecta carreras transfronterizas "
                "entre Inglaterra, España, Italia, Alemania, Francia, Portugal y Países Bajos. "
                "Usa veteranos europeos que hayan pasado por clubes trampolín como Ajax, Porto o "
                "Benfica para despejar los primeros pasos y deducir al Jugador Misterioso."
            ),
        },
    },
    "europa-league": {
        "name_en": "UEFA Europa League",
        "name_es": "UEFA Europa League",
        "short_en": "UEL",
        "short_es": "Europa League",
        "prep_es": "de la",
        "hub_en": "/leagues/europa-league/",
        "hub_es": "/es/ligas/europa-league/",
        "award_en": "UEL Top Scorer",
        "award_es": "Goleador UEL",
        "era_en": "2012/13–2025/26",
        "era_es": "2012/13–2025/26",
        "tactics_en": {
            "club_connect": (
                "UEFA Europa League Club Connect draws from verified European regulars including "
                "Sevilla, Villarreal, Roma, Eintracht Frankfurt, Marseille, Athletic Club, Lazio, "
                "Benfica, Porto, Ajax, Sporting CP, and Bayer Leverkusen. Use Clue #1's Euro fee "
                "and selling club to pinpoint the country and recruitment tier before risking a life."
            ),
            "top_transfers": (
                "UEFA Europa League Top Transfers compares verified permanent club record signings "
                "in Transfermarkt Euros (€), excluding loans. Compare smart-recruiting continental "
                "contenders across Spain, Italy, Germany, France, Portugal, and the Netherlands, "
                "using signing years to separate closely spaced €20M–€45M arrivals."
            ),
            "top_scorers": (
                "Across 14 verified UEFA Europa League seasons (2012/13–2025/26, 140 verified rows), "
                "only goals from the group or league phase through the final count. Lock in the "
                "knockout-stage Golden Boot leaders first, then check club and nationality context "
                "with your 6 lives to separate tied group-stage finishers."
            ),
            "linem_up": (
                "UEFA Europa League Lin'em Up challenges you to reconstruct six hidden starters "
                "from verified European knockout nights using formation slots, shirt numbers, and "
                "nationality flags."
            ),
            "this_and_that": (
                "UEFA Europa League This & That crosses Europa League heavyweights—Sevilla, Roma, "
                "Villarreal, Eintracht Frankfurt, Benfica, Porto, Ajax, and Marseille—with top "
                "footballing nations and career milestones. Multi-league European veterans who "
                "moved across Spain, Italy, England, and Germany unlock tough intersections cleanly."
            ),
            "player_chain": (
                "UEFA Europa League Player Chain links continental careers across Spain, Italy, "
                "Germany, England, France, Portugal, and the Netherlands. Use Europa League "
                "stepping-stone clubs like Ajax, Benfica, Porto, Sporting CP, and Sevilla to "
                "narrow the Mystery Player's era and nationality early."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Conexión de Clubes de la UEFA Europa League reúne clubes europeos verificados como "
                "Sevilla, Villarreal, Roma, Eintracht Frankfurt, Marseille, Athletic Club, Lazio, "
                "Benfica, Oporto, Ajax, Sporting CP y Bayer Leverkusen. Usa el club de origen y el "
                "coste en euros de la pista #1 para acertar antes de perder tus 3 vidas."
            ),
            "top_transfers": (
                "Top Fichajes de la UEFA Europa League compara los fichajes permanentes más caros "
                "en euros (€) verificados en Transfermarkt, sin cesiones. Cruza las inversiones "
                "de clubes de España, Italia, Alemania, Francia, Portugal y Países Bajos usando el "
                "año de llegada para ordenar operaciones muy igualadas."
            ),
            "top_scorers": (
                "En las 14 temporadas verificadas de la UEFA Europa League (2012/13–2025/26, 140 "
                "filas verificadas), solo computan los goles desde fase de grupos o fase de liga "
                "hasta la final. Asegura primero a los grandes goleadores de eliminatorias y usa "
                "tus 6 vidas para resolver los empates."
            ),
            "linem_up": (
                "Once Inicial de la UEFA Europa League te reta a reconstruir seis titulares "
                "ocultos de grandes noches europeas combinando formación, dorsal y bandera. "
                "Desde las finales ganadas por Sevilla, Villarreal, Eintracht Frankfurt, Atalanta "
                "y Tottenham hasta eliminatorias inolvidables en Old Trafford, Anfield, Camp Nou y "
                "Mestalla, dominar los esquemas 3-4-2-1 y 4-2-3-1 desbloquea defensas, mediocentros "
                "y goleadores decisivos de noches de jueves."
            ),
            "this_and_that": (
                "Esto y Aquello de la UEFA Europa League cruza a grandes clubes del torneo —Sevilla, "
                "Roma, Villarreal, Eintracht Frankfurt, Benfica, Oporto, Ajax y Marseille— con "
                "selecciones e hitos de carrera. Piensa en futbolistas que conectaron varias ligas "
                "europeas para superar las casillas más exigentes."
            ),
            "player_chain": (
                "Cadena de Jugadores de la UEFA Europa League enlaza trayectorias entre España, "
                "Italia, Alemania, Inglaterra, Francia, Portugal y Países Bajos. Apóyate en clubes "
                "puente como Ajax, Benfica, Oporto, Sporting CP y Sevilla para acotar rápido al "
                "Jugador Misterioso."
            ),
        },
    },
    "world-cup": {
        "name_en": "World Cup",
        "name_es": "Mundial",
        "short_en": "World Cup",
        "short_es": "Mundial",
        "prep_es": "del",
        "hub_en": "/leagues/world-cup/",
        "hub_es": "/es/ligas/mundial/",
        "award_en": "World Cup Golden Boot",
        "award_es": "Bota de Oro del Mundial",
        "era_en": "1998–2022",
        "era_es": "1998–2022",
        "tactics_en": {
            "top_transfers": (
                "World Cup Top Transfers flips the script from club ledgers to 49 national-team "
                "transfer rankings. Each board asks for the 10 most expensive permanent club moves "
                "by players representing one World Cup nation—from Brazil and France to Argentina, "
                "England, Spain, Germany, and dark-horse qualifiers. Anchor on headline €80M+ "
                "record exports first, then use signing years to separate mid-tier transfers."
            ),
            "top_scorers": (
                "World Cup Top Scorers spans 7 complete FIFA World Cup tournaments from France "
                "1998 through Qatar 2022. Because tournament campaigns last at most 7 matches, "
                "Golden Boot winners finish between 5 and 8 goals while slots #5–#10 frequently "
                "hinge on group-stage braces and knockout penalties. Lock in finalists and "
                "semi-finalists first, then check nationality flags to uncover quarter-final stars."
            ),
            "linem_up": (
                "World Cup Lin'em Up recreates 8 unforgettable knockout matches between Berlin "
                "2006 and Lusail 2022, including five World Cup Finals plus Brazil 1–7 Germany "
                "and France 4–3 Argentina. International tournament squads use strict 1–23 or "
                "1–26 numbering, so traditional #9 strikers, #10 creators, and #1 goalkeepers "
                "give immediate positional certainty before you spend a hint."
            ),
            "this_and_that": (
                "World Cup This & That blends all 8 World Cup champion nations—Brazil, France, "
                "Argentina, Germany, Italy, Spain, England, and Uruguay—with elite club badges "
                "and World Cup winner honours. Watch primary FIFA nationality rules carefully: "
                "dual-eligible stars are indexed under their senior FIFA nation in Transfermarkt, "
                "and Check VAR is live for any disputed international crossover."
            ),
            "player_chain": (
                "World Cup Player Chain challenges you to trace iconic international stars across "
                "their club careers from domestic debuts in South America or Europe to marquee "
                "global clubs. Focus on World Cup regulars from the eight champion nations plus "
                "knockout contenders like Netherlands, Croatia, Portugal, and Colombia, using "
                "nationality and position reveals to spot the Mystery Player quickly."
            ),
        },
        "tactics_es": {
            "top_transfers": (
                "Top Fichajes del Mundial cambia el formato de clubes por 49 selecciones "
                "mundialistas. Cada tablero reúne los 10 traspasos permanentes más caros de "
                "futbolistas de un mismo país —desde Brasil, Francia y Argentina hasta Inglaterra, "
                "España, Alemania y Uruguay— en euros (€) de Transfermarkt. Asegura primero los "
                "fichajes récord superiores a €80M y apóyate en el año de llegada."
            ),
            "top_scorers": (
                "Máximos Goleadores del Mundial recorre 7 Copas del Mundo completas desde Francia "
                "1998 hasta Catar 2022. Como cada selección disputa un máximo de siete encuentros, "
                "la Bota de Oro se decide entre 5 y 8 tantos y los puestos #5 a #10 premian a "
                "artilleros que brillaron en fase de grupos o penaltis decisivos. Empieza por los "
                "finalistas y usa las pistas de partidos disputados."
            ),
            "linem_up": (
                "Once Inicial del Mundial revive 8 duelos inolvidables de eliminación directa "
                "entre Berlín 2006 y Lusail 2022, con cinco finales mundialistas además del "
                "histórico Brasil 1–7 Alemania y el Francia 4–3 Argentina. Los dorsales FIFA "
                "del 1 al 23 o 26 hacen que el arquero / portero (#1), el enganche (#10) y el "
                "nueve clásico (#9) sean pistas directas en la pizarra táctica."
            ),
            "this_and_that": (
                "Esto y Aquello del Mundial cruza a las 8 selecciones campeonas —Brasil, Francia, "
                "Argentina, Alemania, Italia, España, Inglaterra y Uruguay— con clubes gigantes "
                "y títulos mundiales. Recuerda que cuenta la nacionalidad FIFA principal en "
                "Transfermarkt y que Revisar VAR valida cualquier caso límite."
            ),
            "player_chain": (
                "Cadena de Jugadores del Mundial sigue la ruta de clubes de estrellas "
                "mundialistas desde Sudamérica o Europa hasta los colosos continentales. Usa "
                "futbolistas habituales en Copas del Mundo para abrir los primeros eslabones y "
                "combina la pista de bandera y posición para acertar al Jugador Misterioso."
            ),
        },
    },
    "serie-a": {
        "name_en": "Serie A",
        "name_es": "Serie A",
        "short_en": "Serie A",
        "short_es": "Serie A",
        "prep_es": "de la",
        "hub_en": "/leagues/serie-a/",
        "hub_es": "/es/ligas/serie-a/",
        "award_en": "Capocannoniere",
        "award_es": "Capocannoniere",
        "era_en": "2012/13–2025/26",
        "era_es": "2012/13–2025/26",
        "tactics_en": {
            "club_connect": (
                "Serie A Club Connect covers 18 Italian clubs ranging from Juventus, Inter, AC "
                "Milan, and Napoli to Roma, Lazio, Atalanta, and Fiorentina. Italian recruitment "
                "thrives on intra-league swaps and Balkan or South American bargains, so inspect "
                "card #1's selling club—a €10M–€18M move from Sassuolo, Udinese, or Empoli often "
                "pinpoints Juventus, Napoli, or Inter immediately."
            ),
            "top_transfers": (
                "Serie A Top Transfers tracks 18 Italian club ledgers in verified Transfermarkt "
                "Euros (€), excluding temporary loans. Remember that Serie A clubs frequently use "
                "loan-with-obligation structures where Transfermarkt records the permanent fee in "
                "the activation season—start with iconic records like Cristiano Ronaldo, Gonzalo "
                "Higuaín, Romelu Lukaku, and Victor Osimhen."
            ),
            "top_scorers": (
                "Across 14 verified Capocannoniere leaderboards, clinical penalty-box strikers "
                "like Ciro Immobile, Gonzalo Higuaín, Mauro Icardi, Lautaro Martínez, and Mateo "
                "Retegui dominate the podium. Slots #6–#10 frequently feature veteran Italian "
                "forwards at Sampdoria, Torino, Bologna, or Sassuolo—bank the big-club stars "
                "before using nationality clues for mid-table specialists."
            ),
            "linem_up": (
                "Serie A Lin'em Up spans 30 classic Italian fixtures including Derby della "
                "Madonnina, Derby d'Italia, Derby della Capitale, and Napoli Scudetto showdowns. "
                "Italian tactical shapes frequently deploy back-three 3-5-2 and 3-4-2-1 systems "
                "with high shirt numbers (above 25), so combine wing-back coordinates with "
                "nationality flags to narrow every hidden starter."
            ),
            "this_and_that": (
                "Serie A This & That is a dream for Calcio historians: Italy's top clubs share "
                "more direct crossings between Juventus, Inter, AC Milan, Roma, Lazio, and Napoli "
                "than any other league in Europe. Icons like Andrea Pirlo, Roberto Baggio, "
                "Gonzalo Higuaín, and Leonardo Bonucci unlock brutal club-plus-club intersections "
                "instantly without burning your 5 lives."
            ),
            "player_chain": (
                "Serie A Player Chain navigates Italy's trademark domestic loan-and-co-ownership "
                "ecosystem—linking Udinese, Sassuolo, Fiorentina, Genoa, and Atalanta directly "
                "to Milan, Turin, and Rome. Start with well-traveled Italian or Argentine Serie A "
                "veterans on step 1 to unlock nationality and position hints before isolating the "
                "exact Calcio career."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Conexión de Clubes de la Serie A abarca 18 equipos italianos desde Juventus, "
                "Inter, AC Milan y Napoli hasta Roma, Lazio, Atalanta y Fiorentina. El mercado "
                "italiano se apoya en fichajes internos desde Sassuolo, Udinese o Empoli: revisa "
                "el club de origen de la carta #1 para detectar rápidamente al gigante del Calcio "
                "sin gastar tus 3 vidas."
            ),
            "top_transfers": (
                "Top Fichajes de la Serie A reúne 18 historiales de clubes italianos en euros "
                "(€) verificados y sin cesiones temporales. Ten presente que en Italia abundan "
                "las cesiones con obligación de compra cuya cifra definitiva aparece en el año "
                "de ejecución; asegura primero a figuras como Cristiano Ronaldo, Higuaín, Lukaku "
                "y Osimhen."
            ),
            "top_scorers": (
                "En las 14 tablas verificadas del Capocannoniere destacan rematadores de área "
                "como Ciro Immobile, Higuaín, Icardi, Lautaro Martínez y Osimhen, mientras que "
                "los puestos #6 a #10 premian la memoria de goleadores veteranos en Torino, "
                "Sampdoria, Sassuolo o Bolonia. Asegura los nombres grandes y usa las banderas "
                "para cerrar la clasificación."
            ),
            "linem_up": (
                "Once Inicial de la Serie A recopila 30 clásicos italianos entre derbis de Milán, "
                "duelos por el Scudetto y choques romanos. El Calcio destaca por esquemas 3-5-2 "
                "y 3-4-2-1 y dorsales altos por encima del 25; cruza la banda del carrilero con "
                "su nacionalidad y la posición del arquero / portero antes de pedir pistas."
            ),
            "this_and_that": (
                "Esto y Aquello de la Serie A aprovecha la enorme tradición de cruces directos "
                "entre Juventus, Inter, AC Milan, Roma, Lazio y Napoli. Referentes como Pirlo, "
                "Baggio, Higuaín o Bonucci desbloquean casillas de doble club italiano sin "
                "comprometer tus 5 vidas ni gastar pistas antes de tiempo."
            ),
            "player_chain": (
                "Cadena de Jugadores en la Serie A recorre el mercado interno del Calcio, donde "
                "Udinese, Atalanta, Fiorentina, Génova y Sassuolo conectan sin pausa con Turín, "
                "Milán y Roma. Empieza con veteranos italianos o argentinos de largo recorrido "
                "para destapar nacionalidad y demarcación antes del remate final."
            ),
        },
    },
    "bundesliga": {
        "name_en": "Bundesliga",
        "name_es": "Bundesliga",
        "short_en": "Bundesliga",
        "short_es": "Bundesliga",
        "prep_es": "de la",
        "hub_en": "/leagues/bundesliga/",
        "hub_es": "/es/ligas/bundesliga/",
        "award_en": "Torjägerkanone",
        "award_es": "Torjägerkanone",
        "era_en": "2012/13–2025/26",
        "era_es": "2012/13–2025/26",
        "tactics_en": {
            "club_connect": (
                "Bundesliga Club Connect covers 15 German top-flight clubs including Bayern "
                "Munich, Borussia Dortmund, RB Leipzig, Bayer Leverkusen, Eintracht Frankfurt, "
                "and Wolfsburg. Because German clubs operate under strict 50+1 budgeting, card #1 "
                "often reveals a €8M–€18M Bundesliga or Austrian Bundesliga signing that cleanly "
                "separates Leipzig's Salzburg pipeline from Dortmund's youth recruitment."
            ),
            "top_transfers": (
                "Bundesliga Top Transfers brings together 15 German club transfer ledgers in "
                "verified Transfermarkt Euros (€), excluding loans. Bayern Munich's €80M–€95M "
                "marquee arrivals sit far above Dortmund, Leipzig, and Leverkusen's disciplined "
                "€30M–€45M club records, so adjust your fee ceiling immediately to the featured "
                "German club."
            ),
            "top_scorers": (
                "Across 14 verified Torjägerkanone seasons, high-tempo attacking football drives "
                "prolific totals led by Robert Lewandowski, Harry Kane, Pierre-Emerick "
                "Aubameyang, and Erling Haaland. Because Bundesliga matches average more goals "
                "per game than any peer league, slots #5–#10 frequently include wingers and "
                "pressing #10s from Frankfurt, Freiburg, Stuttgart, and Hoffenheim."
            ),
            "linem_up": (
                "Bundesliga Lin'em Up features 30 classic German fixtures spanning Der Klassiker, "
                "the Revierderby, and Bayer Leverkusen and RB Leipzig title battles. German sides "
                "favor high-pressing 4-2-3-1 and 3-4-2-1 shapes—spot the double-pivot midfielders "
                "and full-backs by shirt number first, then use nationality flags to identify "
                "French, Austrian, and Scandinavian starters."
            ),
            "this_and_that": (
                "Bundesliga This & That centers on German domestic corridors—Bayern Munich and "
                "Borussia Dortmund, Bayer Leverkusen and RB Leipzig, Stuttgart and Eintracht "
                "Frankfurt—alongside Austrian, Swiss, French, and Polish standouts. When two "
                "German clubs intersect, recall Bayern's intra-league signings like Mats Hummels, "
                "Robert Lewandowski, Niklas Süle, and Serge Gnabry to clear squares cleanly."
            ),
            "player_chain": (
                "Bundesliga Player Chain highlights Germany's structured development ladder from "
                "Hoffenheim, Freiburg, Mainz, and Gladbach up to Bayern Munich, Dortmund, "
                "Leipzig, and Leverkusen. Bridge the opening clubs with dependable German "
                "internationals or Austrian-league exports to reveal the Mystery Player's flag "
                "and position before committing to a direct solve."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Conexión de Clubes de la Bundesliga abarca 15 clubes alemanes como Bayern Munich, "
                "Borussia Dortmund, RB Leipzig, Bayer Leverkusen, Eintracht Frankfurt y "
                "Wolfsburgo. Bajo la disciplina financiera del modelo 50+1, la carta #1 suele "
                "mostrar un fichaje de €8M a €18M procedente de la propia liga o de Salzburgo que "
                "delata al club antes de la tercera pista."
            ),
            "top_transfers": (
                "Top Fichajes de la Bundesliga reúne 15 tableros de clubes alemanes en euros (€) "
                "verificados y sin cesiones. Mientras el Bayern Munich supera los €80M con "
                "fichajes estelares, Dortmund, Leipzig y Leverkusen concentran sus récords entre "
                "€30M y €45M; ajusta tu radar de precios al presupuesto histórico de cada club."
            ),
            "top_scorers": (
                "En las 14 temporadas verificadas de la Torjägerkanone, el ritmo ofensivo alemán "
                "dispara cifras lideradas por Robert Lewandowski, Harry Kane, Aubameyang y "
                "Haaland. Las posiciones #5 a #10 suelen incluir extremos y mediapuntas de "
                "Eintracht Frankfurt, Stuttgart, Hoffenheim y Friburgo; asegura primero a los "
                "goleadores del Bayern y Dortmund."
            ),
            "linem_up": (
                "Once Inicial de la Bundesliga ofrece 30 duelos alemanes clásicos desde Der "
                "Klassiker hasta el Revierderby y choques decisivos del Leverkusen y Leipzig. "
                "Los sistemas 4-2-3-1 y 3-4-2-1 predominan en Alemania: identifica primero al "
                "arquero / portero y al doble pivote por dorsal y nacionalidad para destrabar "
                "el once."
            ),
            "this_and_that": (
                "Esto y Aquello de la Bundesliga gira en torno a los puentes internos entre Bayern "
                "Munich, Borussia Dortmund, Leverkusen, Leipzig, Stuttgart y Frankfurt junto a "
                "figuras austriacas, suizas y francesas. Recordar traspasos directos dentro de "
                "Alemania como Hummels, Lewandowski o Gnabry resuelve casillas al instante."
            ),
            "player_chain": (
                "Cadena de Jugadores en la Bundesliga refleja la escalera formativa desde Mainz, "
                "Friburgo, Hoffenheim y Gladbach hacia Bayern, Dortmund y Leipzig. Conecta los "
                "primeros clubes con internacionales alemanes o exjugadores de Salzburgo para "
                "desbloquear bandera y demarcación antes del acierto definitivo."
            ),
        },
    },
    "ligue-1": {
        "name_en": "Ligue 1",
        "name_es": "Ligue 1",
        "short_en": "Ligue 1",
        "short_es": "Ligue 1",
        "prep_es": "de la",
        "hub_en": "/leagues/ligue-1/",
        "hub_es": "/es/ligas/ligue-1/",
        "award_en": "Ligue 1 Top Scorer",
        "award_es": "Máximo Goleador de Ligue 1",
        "era_en": "2012/13–2025/26",
        "era_es": "2012/13–2025/26",
        "tactics_en": {
            "club_connect": (
                "Ligue 1 Club Connect spans 11 French top-flight clubs including Paris "
                "Saint-Germain, AS Monaco, Olympique de Marseille, Olympique Lyonnais, Lille, "
                "Rennes, and Nice. Because PSG's transfer bracket stands apart from Monaco, "
                "Marseille, and Lyon's €15M–€35M recruitment, card #1's price tag and origin "
                "league immediately separate Paris from the rest of France."
            ),
            "top_transfers": (
                "Ligue 1 Top Transfers tracks 11 French club ledgers in verified Transfermarkt "
                "Euros (€), excluding loans. PSG's global record signings—Neymar (€222M) and "
                "Kylian Mbappé (€180M)—anchor France's upper tier, while Marseille, Monaco, "
                "Lyon, Rennes, and Lille reward recall of South American forwards and Belgian "
                "or Portuguese league arrivals."
            ),
            "top_scorers": (
                "Across 14 verified Ligue 1 scoring tables, Kylian Mbappé, Zlatan Ibrahimović, "
                "Edinson Cavani, Alexandre Lacazette, and Jonathan David headline the top tier, "
                "while slots #5–#10 spotlight clinical finishers from Monaco, Marseille, Rennes, "
                "Lens, and Montpellier. Bank the PSG and Lyon talismans first before leaning on "
                "nationality hints for emerging Ligue 1 strikers."
            ),
            "linem_up": (
                "Ligue 1 Lin'em Up archives 26 French classics including Le Classique (PSG vs "
                "Marseille), Choc des Olympiques (Lyon vs Marseille), and title clashes with "
                "Monaco and Lille. French league squads blend veteran captains with breakout "
                "academy teenagers wearing high shirt numbers—match formation zones and "
                "Francophone or African nationality flags to uncover every hidden starter."
            ),
            "this_and_that": (
                "Ligue 1 This & That celebrates France's fertile talent corridor connecting PSG, "
                "AS Monaco, Olympique Lyonnais, Olympique de Marseille, Lille, and Rennes with "
                "Brazilian, Moroccan, Senegalese, and Portuguese internationals. Domestic loans "
                "and veteran returns mean players like Hatem Ben Arfa, Dimitri Payet, and Lucas "
                "Digne frequently bridge rival French clubs across the 38-puzzle grid pack."
            ),
            "player_chain": (
                "Ligue 1 Player Chain follows French academy graduates and African or South "
                "American breakouts stepping from Rennes, Lille, Nice, and Monaco into PSG or "
                "Europe's top four leagues. Use multi-club Ligue 1 midfielders and wingers on "
                "steps 1 and 2 to unlock nationality and position clues, then isolate the "
                "Mystery Player from their distinctive French-plus-abroad club sequence."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Conexión de Clubes de la Ligue 1 cubre 11 clubes franceses como Paris "
                "Saint-Germain, AS Monaco, Olympique de Marsella, Olympique de Lyon, Lille, "
                "Rennes y Niza. La diferencia presupuestaria del PSG frente al rango de €15M a "
                "€35M de Marsella, Mónaco y Lyon permite descartar medio mapa desde la carta #1."
            ),
            "top_transfers": (
                "Top Fichajes de la Ligue 1 reúne 11 clubes franceses con cifras en euros (€) "
                "verificadas en Transfermarkt y sin cesiones. Mientras el PSG encabeza el fútbol "
                "mundial con Neymar (€222M) y Mbappé (€180M), clubes como Mónaco, Marsella, "
                "Lyon y Rennes premian recordar fichajes desde Sudamérica, Bélgica y Portugal."
            ),
            "top_scorers": (
                "En las 14 campañas verificadas de la Ligue 1, Kylian Mbappé, Zlatan "
                "Ibrahimović, Edinson Cavani, Alexandre Lacazette y Jonathan David dominan la "
                "cima, pero los puestos #5 a #10 dependen de delanteros de Mónaco, Marsella, "
                "Lens, Rennes y Lille. Asegura primero a los referentes de París y Lyon."
            ),
            "linem_up": (
                "Once Inicial de la Ligue 1 archiva 26 clásicos franceses entre Le Classique "
                "(PSG vs Marsella), el duelo de los Olímpicos y partidos clave ante Mónaco y "
                "Lille. Las plantillas francesas combinan capitanes consolidados con jóvenes de "
                "cantera de dorsal alto; cruza bandera, posición y arquero / portero titular."
            ),
            "this_and_that": (
                "Esto y Aquello de la Ligue 1 recorre el corredor francés entre PSG, Mónaco, "
                "Lyon, Marsella, Lille y Rennes junto a figuras brasileñas, marroquíes y "
                "senegalesas. Los regresos y cesiones internas hacen que perfiles como Ben Arfa, "
                "Payet o Lucas Digne desbloqueen cruces complejos en los 38 retos galos."
            ),
            "player_chain": (
                "Cadena de Jugadores en la Ligue 1 sigue el salto de canteranos franceses y "
                "talentos africanos desde Rennes, Lille, Niza y Mónaco hacia el PSG o el resto "
                "de Europa. Encadena mediocampistas con pasado múltiple en Francia para abrir "
                "bandera y posición y descubrir al Jugador Misterioso."
            ),
        },
    },
    "brasileirao": {
        "name_en": "Brasileirão",
        "name_es": "Brasileirão",
        "short_en": "Brasileirão",
        "short_es": "Brasileirão",
        "prep_es": "del",
        "hub_en": "/leagues/brasileirao/",
        "hub_es": "/es/ligas/brasileirao/",
        "award_en": "Brasileirão Série A",
        "award_es": "Brasileirão Série A",
        "era_en": "2010–2026",
        "era_es": "2010–2026",
        "tactics_en": {
            "club_connect": (
                "Brasileirão Club Connect isolates Brazil's biggest permanent spenders—Flamengo, "
                "Palmeiras, and Botafogo—across five escalating Transfermarkt Euro fees. Use "
                "Clue #1's selling club and arrival year to separate Rio de Janeiro's SAF-era "
                "rebuilds from Palmeiras' steady South American and European recruitment."
            ),
            "top_transfers": (
                "Brasileirão Top Transfers ranks the 10 costliest verified permanent arrivals "
                "in Euros (€) at Flamengo, Palmeiras, and Botafogo, excluding temporary loans. "
                "Anchor each board with modern record deals like Lucas Paquetá (€42M), Vitor "
                "Roque (€25.5M), and Thiago Almada (€24.1M), then use year clues for the rest."
            ),
            "player_chain": (
                "Brasileirão Player Chain traces 30 verified career paths linking Brazilian "
                "giants like Flamengo, Palmeiras, Santos, São Paulo, and Internacional with "
                "Europe's top five leagues. Use multi-club Brazilian internationals as early "
                "bridge guesses to unlock nationality and position before calling the target."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Conexión de Clubes del Brasileirão compara a los mayores compradores permanentes "
                "de Brasil —Flamengo, Palmeiras y Botafogo— mediante cinco fichajes crecientes en "
                "euros (€) de Transfermarkt. Usa el club vendedor y el año de la pista #1 para "
                "distinguir las inversiones de Río de Janeiro frente al proyecto de Palmeiras."
            ),
            "top_transfers": (
                "Top Fichajes del Brasileirão ordena las 10 compras definitivas más caras en "
                "euros (€) de Flamengo, Palmeiras y Botafogo, excluyendo cesiones. Asegura "
                "primero los récords recientes como Lucas Paquetá (€42M), Vitor Roque (€25.5M) "
                "y Thiago Almada (€24.1M) antes de usar pistas de año."
            ),
            "player_chain": (
                "Cadena de Jugadores del Brasileirão recorre 30 trayectorias verificadas que "
                "unen a Flamengo, Palmeiras, Santos, São Paulo e Internacional con las cinco "
                "grandes ligas europeas. Emplea internacionales brasileños con pasado múltiple "
                "para abrir bandera y posición antes de arriesgar al Jugador Misterioso."
            ),
        },
    },
    "copa-libertadores": {
        "name_en": "Copa Libertadores",
        "name_es": "Copa Libertadores",
        "short_en": "Libertadores",
        "short_es": "Libertadores",
        "prep_es": "de la",
        "hub_en": "/leagues/copa-libertadores/",
        "hub_es": "/es/ligas/copa-libertadores/",
        "award_en": "Copa Libertadores",
        "award_es": "Copa Libertadores",
        "era_en": "2010–2026",
        "era_es": "2010–2026",
        "tactics_en": {
            "club_connect": (
                "Copa Libertadores Club Connect pairs South America's heavyweight buyers—"
                "Flamengo, Palmeiras, Botafogo, and River Plate—through five ascending "
                "Transfermarkt fees in Euros (€). Checking whether Clue #1 arrives from "
                "Argentina, Colombia, Uruguay, or Europe quickly separates Buenos Aires from Brazil."
            ),
            "top_transfers": (
                "Copa Libertadores Top Transfers covers verified permanent club records in "
                "Euros (€) at Flamengo, Palmeiras, Botafogo, and River Plate, excluding loans. "
                "Bank marquee CONMEBOL arrivals such as Lucas Paquetá (€42M), Vitor Roque "
                "(€25.5M), and Kevin Castaño (€12.6M), then lean on signing-year hints."
            ),
            "player_chain": (
                "Copa Libertadores Player Chain maps 43 verified South American career ladders "
                "bridging River Plate, Boca Juniors, Flamengo, Palmeiras, and Santos with "
                "European giants. Name Argentine, Brazilian, and Uruguayan bridge stars early "
                "to reveal nationality and position and pinpoint the Mystery Player."
            ),
        },
        "tactics_es": {
            "club_connect": (
                "Conexión de Clubes de la Copa Libertadores enfrenta a los grandes compradores "
                "sudamericanos —Flamengo, Palmeiras, Botafogo y River Plate— con cinco fichajes "
                "crecientes en euros (€). El origen del jugador en la pista #1 permite distinguir "
                "enseguida entre el mercado argentino y la inversión brasileña."
            ),
            "top_transfers": (
                "Top Fichajes de la Copa Libertadores clasifica las 10 compras definitivas más "
                "caras en euros (€) de Flamengo, Palmeiras, Botafogo y River Plate, sin cesiones. "
                "Asegura los techos como Lucas Paquetá (€42M), Vitor Roque (€25.5M) y Kevin "
                "Castaño (€12.6M) y apóyate en el año de traspaso para el resto."
            ),
            "player_chain": (
                "Cadena de Jugadores de la Copa Libertadores enlaza 43 trayectorias verificadas "
                "entre River Plate, Boca Juniors, Flamengo, Palmeiras y Santos rumbo a Europa. "
                "Usa futbolistas argentinos, brasileños y uruguayos con paso múltiple para "
                "desbloquear bandera y posición antes de nombrar al Jugador Misterioso."
            ),
        },
    },
}

# Merge Wave 1 & Wave 2 localized tactics copy + PT-BR metadata into LEAGUE_META
for _lslug, _lcfg in LEAGUE_META.items():
    _lcfg["tactics_en"].update(EXPANSION_TACTICS_EN.get(_lslug, {}))
    _lcfg["tactics_es"].update(EXPANSION_TACTICS_ES.get(_lslug, {}))
    _lcfg.update(PT_LEAGUE_META.get(_lslug, {}))


def get_promoted_league_mode_href(league_slug, game_id, is_es=False, lang=None):
    """Return canonical static path if (league_slug, game_id) is promoted, else None."""
    entry = PROMOTED_ROUTE_MAP.get((league_slug, game_id))
    if not entry:
        return None
    if lang == "pt":
        return entry["pt_path"]
    if lang == "es" or (lang is None and is_es):
        return entry["es_path"]
    return entry["en_path"]


def _format_fee_eur(fee):
    try:
        val = float(fee)
    except (TypeError, ValueError):
        return "€0M"
    if val >= 1_000_000:
        millions = val / 1_000_000.0
        if abs(millions - round(millions)) < 0.05:
            return f"€{int(round(millions))}M"
        return f"€{millions:.1f}M"
    if val >= 1_000:
        return f"€{int(round(val / 1_000.0))}K"
    return f"€{int(round(val))}"


def _read_pack_manifest_meta(root_dir, league_slug, game_id):
    idx_path = os.path.join(root_dir, "games", "league-packs", league_slug, game_id, "index.json")
    try:
        with open(idx_path, encoding="utf-8") as f:
            data = json.load(f)
        total = int(data.get("count", data.get("total", 0)))
        raw_chunk_size = int(data.get("chunk_size", 10) or 10)
        chunk_size = raw_chunk_size if raw_chunk_size > 0 else 10
        chunks = data.get("chunks") if isinstance(data.get("chunks"), list) else []
        c0_hash = str((chunks[0] if chunks else "") or data.get("version") or "")
        return {"total": total, "chunk_size": chunk_size, "c0_hash": c0_hash}
    except (OSError, ValueError, TypeError):
        return {"total": 0, "chunk_size": 10, "c0_hash": ""}


def _load_pack_puzzles(root_dir, league_slug, game_id):
    """Load all compiled puzzles from games/league-packs/{league}/{mode}/c*.json in order."""
    pack_dir = os.path.join(root_dir, "games", "league-packs", league_slug, game_id)
    chunk_paths = sorted(
        glob.glob(os.path.join(pack_dir, "c*.json")),
        key=lambda p: (
            int(re.search(r"c(\d+)\.json$", p).group(1)) if re.search(r"c(\d+)\.json$", p) else 0
        ),
    )
    puzzles = []
    for cp in chunk_paths:
        try:
            with open(cp, encoding="utf-8") as f:
                chunk = json.load(f)
            if isinstance(chunk, dict) and isinstance(chunk.get("puzzles"), list):
                puzzles.extend(chunk["puzzles"])
            elif isinstance(chunk, list):
                puzzles.extend(chunk)
        except (OSError, json.JSONDecodeError):
            continue
    return puzzles


def _load_world_cup_enriched_records(root_dir, base_records):
    """Enrich World Cup records with verified data/world_cup_top_scorers.json and data/world_cup_linem_up.json."""
    enriched = dict(base_records or {})
    wc_scorers_path = os.path.join(root_dir, "data", "world_cup_top_scorers.json")
    wc_linem_path = os.path.join(root_dir, "data", "world_cup_linem_up.json")

    wc_scorers = []
    if os.path.isfile(wc_scorers_path):
        with open(wc_scorers_path, encoding="utf-8") as f:
            wc_scorers = json.load(f)

    wc_linem = []
    if os.path.isfile(wc_linem_path):
        with open(wc_linem_path, encoding="utf-8") as f:
            wc_linem = json.load(f)

    if wc_scorers:
        latest_entry = wc_scorers[0]
        latest_top = latest_entry["scorers"][0]
        peak_goals = max(e["scorers"][0]["goals"] for e in wc_scorers if e.get("scorers"))
        peak_entries = [
            (e["selected_target"], e["scorers"][0])
            for e in wc_scorers
            if e.get("scorers") and e["scorers"][0]["goals"] == peak_goals
        ]
        peak_names = " & ".join(p["player_name"] for _, p in peak_entries)
        peak_nations = " / ".join(p["nationality"] for _, p in peak_entries)
        peak_nations_es = " / ".join(
            translate_nationality_es(p["nationality"]) for _, p in peak_entries
        )
        peak_years = " & ".join(t.replace("FIFA World Cup ", "") for t, _ in peak_entries)
        enriched["peak"] = {
            "season": peak_years,
            "scorers": peak_names,
            "clubs": peak_nations,
            "goals": peak_goals,
        }
        enriched["peak_es"] = {
            "season": peak_years,
            "scorers": peak_names,
            "clubs": peak_nations_es,
            "goals": peak_goals,
        }
        enriched["latest"] = {
            "season": latest_entry["selected_target"],
            "scorers": latest_top["player_name"],
            "clubs": latest_top["nationality"],
            "goals": latest_top["goals"],
        }
        enriched["latest_es"] = {
            "season": latest_entry["selected_target"].replace("FIFA World Cup ", "Mundial "),
            "scorers": latest_top["player_name"],
            "clubs": translate_nationality_es(latest_top["nationality"]),
            "goals": latest_top["goals"],
        }
        enriched["wc_scorers"] = wc_scorers

    if wc_linem:
        first_m = wc_linem[0]
        enriched["linem_count"] = len(wc_linem)
        enriched["sample_match"] = (
            f"{first_m['home_club_name']} vs {first_m['away_club_name']} "
            f"({first_m['home_club_score']}–{first_m['away_club_score']}, {first_m['season']})"
        )
        enriched["sample_match_es"] = (
            f"{translate_nationality_es(first_m['home_club_name'])} vs "
            f"{translate_nationality_es(first_m['away_club_name'])} "
            f"({first_m['home_club_score']}–{first_m['away_club_score']}, {first_m['season']})"
        )
        enriched["wc_linem"] = wc_linem

    return enriched


def _mode_unit(league_slug, mode, is_es):
    if league_slug == "world-cup":
        wc_units = {
            "top_transfers": ("tableros de selecciones", "national transfer boards"),
            "top_scorers": ("ediciones mundialistas", "World Cup tournaments"),
            "linem_up": ("partidos mundialistas", "World Cup match lineups"),
            "this_and_that": ("cuadrículas mundialistas", "World Cup football grids"),
            "player_chain": ("cadenas mundialistas", "World Cup career chains"),
        }
        if mode["game_id"] in wc_units:
            return wc_units[mode["game_id"]][0 if is_es else 1]
    return mode["unit_es"] if is_es else mode["unit_en"]


def _build_mode_record_table(root_dir, league_slug, game_id, records, lang="en"):
    """Build verified Transfermarkt record table (title, headers, rows) for <article>."""
    code = normalize_locale_code(lang)
    is_es = code == "es"
    is_pt = code == "pt"
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_pt"] if is_pt else (lmeta["name_es"] if is_es else lmeta["name_en"])
    award = lmeta["award_pt"] if is_pt else (lmeta["award_es"] if is_es else lmeta["award_en"])
    prep_es = lmeta["prep_es"]
    prep_pt = lmeta["prep_pt"]

    if game_id in EXPANSION_MODES:
        puzzles = _load_pack_puzzles(root_dir, league_slug, game_id)
        return build_expansion_record_table(puzzles, league_slug, lmeta, game_id, lang=code)

    if game_id == "top_scorers":
        if league_slug == "world-cup":
            wc_scorers = records.get("wc_scorers", [])
            title = (
                "Arquivo Verificado de Chuteiras de Ouro da Copa do Mundo (1998–2022)"
                if is_pt
                else (
                    "Archivo Verificado de Botas de Oro del Mundial (1998–2022)"
                    if is_es
                    else "Verified World Cup Golden Boot Archive (1998–2022)"
                )
            )
            headers = (
                ("Torneio", "Artilheiro da Copa", "Seleção", "Gols (Jogos)")
                if is_pt
                else (
                    ("Torneo", "Bota de Oro", "Selección", "Goles (PJ)")
                    if is_es
                    else ("Tournament", "Golden Boot Leader", "Nation", "Goals (Apps)")
                )
            )
            rows = []
            for entry in wc_scorers:
                top = entry["scorers"][0]
                t_label = entry["selected_target"].replace(
                    "FIFA World Cup ",
                    "Copa do Mundo " if is_pt else ("Mundial " if is_es else "World Cup "),
                )
                nation_label = top.get("nationality") or top.get("club_name", "")
                if is_es or is_pt:
                    nation_label = translate_nationality(nation_label, code)
                rows.append(
                    (
                        t_label,
                        top["player_name"],
                        nation_label,
                        f"{top['goals']} ({top.get('appearances', '–')})",
                    )
                )
            return title, headers, rows

        puzzles = _load_pack_puzzles(root_dir, league_slug, "top_scorers")
        title = (
            f"Artilheiros Verificados {prep_pt} {lname} ({award}, Transfermarkt)"
            if is_pt
            else (
                f"Líderes Verificados de {award} {prep_es} {lname} (Transfermarkt)"
                if is_es
                else f"Verified {lname} {award} Season Leaders (Transfermarkt)"
            )
        )
        headers = (
            ("Temporada", "Artilheiro", "Clube", "Gols (Jogos)")
            if is_pt
            else (
                ("Temporada", "Líder Goleador", "Club", "Goles (PJ)")
                if is_es
                else ("Season", "Top Scorer", "Club", "Goals (Apps)")
            )
        )
        rows = []
        for p in puzzles[:8]:
            pdata = p.get("data", {})
            scorers = pdata.get("scorers") or []
            if not scorers:
                continue
            top = scorers[0]
            season_label = str(pdata.get("name", "")).replace(f"{lmeta['name_en']} ", "")
            season_label = (
                season_label.replace("UEFA Champions League ", "")
                .replace("LaLiga ", "")
                .replace("La Liga ", "")
            )
            rows.append(
                (
                    season_label,
                    top["player_name"],
                    top.get("club_name", ""),
                    f"{top['goals']} ({top.get('appearances', '–')})",
                )
            )
        return title, headers, rows

    if game_id == "top_transfers":
        puzzles = _load_pack_puzzles(root_dir, league_slug, "top_transfers")
        if league_slug == "world-cup":
            title = (
                "Transferências Recordes Verificadas por Seleção da Copa do Mundo"
                if is_pt
                else (
                    "Récords Verificados de Traspasos por Selección Mundialista"
                    if is_es
                    else "Verified Record Transfers by World Cup Nation"
                )
            )
            headers = (
                ("Seleção", "Jogador Recorde", "Transferência", "Valor (€)", "Ano")
                if is_pt
                else (
                    ("Selección", "Jugador Récord", "Traspaso", "Coste (€)", "Año")
                    if is_es
                    else ("Nation", "Record Player", "Transfer Path", "Fee (€)", "Year")
                )
            )
            # Prefer champion nations first, then highest-fee distinct nations
            champ_rows = records.get("champion_transfer_rows") or []
            rows = []
            seen_nations = set()
            for r in champ_rows[:8]:
                nation = r["nation"]
                seen_nations.add(nation)
                nation_label = translate_nationality(nation, code) if (is_es or is_pt) else nation
                rows.append(
                    (
                        nation_label,
                        r["player_name"],
                        f"{r['from_club']} → {r['to_club']}",
                        r["fee_str"],
                        str(r["year"]),
                    )
                )
            if len(rows) < 8:
                for p in puzzles:
                    pdata = p.get("data", {})
                    nation = pdata.get("name", "")
                    transfers = pdata.get("transfers") or []
                    if not nation or nation in seen_nations or not transfers:
                        continue
                    t0 = transfers[0]
                    seen_nations.add(nation)
                    nation_label = (
                        translate_nationality(nation, code) if (is_es or is_pt) else nation
                    )
                    rows.append(
                        (
                            nation_label,
                            t0["player_name"],
                            f"{t0.get('from_club_name', '')} → {t0.get('to_club_name', '')}",
                            _format_fee_eur(t0.get("transfer_fee", 0)),
                            str(t0.get("transfer_date", ""))[:4],
                        )
                    )
                    if len(rows) >= 8:
                        break
            return title, headers, rows

        title = (
            f"Contratações Recordes Verificadas por Clube {prep_pt} {lname}"
            if is_pt
            else (
                f"Fichajes Récord Verificados por Club {prep_es} {lname}"
                if is_es
                else f"Verified {lname} Club Record Transfers (Transfermarkt)"
            )
        )
        headers = (
            ("Clube", "Contratação Recorde", "Clube de Origem", "Valor (€)", "Ano")
            if is_pt
            else (
                ("Club", "Fichaje Récord", "Procedencia", "Coste (€)", "Año")
                if is_es
                else ("Club", "Record Signing", "From Club", "Fee (€)", "Year")
            )
        )
        club_records = []
        for p in puzzles:
            pdata = p.get("data", {})
            club_name = pdata.get("name", "")
            transfers = pdata.get("transfers") or []
            if not club_name or not transfers:
                continue
            t0 = transfers[0]
            fee_val = float(t0.get("transfer_fee") or 0)
            club_records.append(
                (
                    fee_val,
                    club_name,
                    t0["player_name"],
                    t0.get("from_club_name", ""),
                    _format_fee_eur(fee_val),
                    str(t0.get("transfer_date", ""))[:4],
                )
            )
        club_records.sort(key=lambda x: (-x[0], x[1]))
        if league_slug == "champions-league":
            # Showcase pan-European Champions League breadth rather than duplicating Premier League rows
            preferred_ucl = (
                "Paris Saint-Germain",
                "Barcelona",
                "Real Madrid",
                "Atlético de Madrid",
                "Atlético Madrid",
                "Juventus",
                "Bayern Munich",
                "Inter",
                "AC Milan",
                "SL Benfica",
                "Benfica",
                "Ajax",
                "Borussia Dortmund",
                "RB Leipzig",
            )
            by_club = {r[1]: r for r in club_records}
            picked = [by_club[c] for c in preferred_ucl if c in by_club]
            picked_names = {r[1] for r in picked}
            for r in club_records:
                if len(picked) >= 10:
                    break
                if r[1] not in picked_names:
                    picked.append(r)
                    picked_names.add(r[1])
            club_records = picked
        if len(club_records) < 7:
            expanded_records = []
            for p in puzzles:
                pdata = p.get("data", {})
                club_name = pdata.get("name", "")
                transfers = pdata.get("transfers") or []
                if not club_name:
                    continue
                for tr in transfers[:5]:
                    fee_val = float(tr.get("transfer_fee") or 0)
                    expanded_records.append(
                        (
                            fee_val,
                            club_name,
                            tr["player_name"],
                            tr.get("from_club_name", ""),
                            _format_fee_eur(fee_val),
                            str(tr.get("transfer_date", ""))[:4],
                        )
                    )
            expanded_records.sort(key=lambda x: (-x[0], x[1], x[2]))
            rows = [(c, pl, frm, fee_s, yr) for _, c, pl, frm, fee_s, yr in expanded_records[:10]]
            return title, headers, rows
        rows = [(c, pl, frm, fee_s, yr) for _, c, pl, frm, fee_s, yr in club_records[:10]]
        return title, headers, rows

    if game_id == "club_connect":
        puzzles = _load_pack_puzzles(root_dir, league_slug, "club_connect")
        if league_slug == "champions-league":
            preferred_cc = (
                "Paris Saint-Germain",
                "Real Madrid",
                "Barcelona",
                "Bayern Munich",
                "Juventus",
                "Inter",
                "AC Milan",
                "Borussia Dortmund",
                "SL Benfica",
                "Ajax",
            )
            by_club = {p.get("data", {}).get("club", ""): p for p in puzzles}
            picked = [by_club[c] for c in preferred_cc if c in by_club]
            picked_names = {p.get("data", {}).get("club", "") for p in picked}
            for p in puzzles:
                if len(picked) >= 10:
                    break
                cname = p.get("data", {}).get("club", "")
                if cname and cname not in picked_names:
                    picked.append(p)
                    picked_names.add(cname)
            puzzles = picked
        title = (
            f"Faixas de Contratações Verificadas em Conexão de Clubes {prep_pt} {lname}"
            if is_pt
            else (
                f"Rangos de Fichajes Verificados en Conexión de Clubes {prep_es} {lname}"
                if is_es
                else f"Verified {lname} Club Connect Signing Ranges (Transfermarkt)"
            )
        )
        headers = (
            ("Clube", "Pista #1 (Menor)", "Pista #5 (Maior)", "Período")
            if is_pt
            else (
                ("Club", "Pista #1 (Menor)", "Pista #5 (Mayor)", "Rango de Años")
                if is_es
                else ("Club", "Clue #1 (Lowest)", "Clue #5 (Highest)", "Year Span")
            )
        )
        rows = []
        for p in puzzles[:10]:
            pdata = p.get("data", {})
            club_name = pdata.get("club", "")
            players = pdata.get("players") or []
            if not club_name or len(players) < 2:
                continue
            sorted_p = sorted(players, key=lambda x: float(x.get("transfer_fee") or 0))
            low = sorted_p[0]
            high = sorted_p[-1]
            years = [
                str(pl.get("transfer_date", ""))[:4]
                for pl in sorted_p
                if str(pl.get("transfer_date", ""))[:4].isdigit()
            ]
            span = f"{min(years)}–{max(years)}" if years else "–"
            rows.append(
                (
                    club_name,
                    f"{low['player_name']} ({_format_fee_eur(low.get('transfer_fee', 0))})",
                    f"{high['player_name']} ({_format_fee_eur(high.get('transfer_fee', 0))})",
                    span,
                )
            )
        if len(rows) < 7:
            headers = (
                ("Clube", "Pista", "Contratação Verificada", "Origem (Ano)")
                if is_pt
                else (
                    ("Club", "Pista", "Fichaje Verificado", "Procedencia (Año)")
                    if is_es
                    else ("Club", "Clue", "Verified Signing", "From Club (Year)")
                )
            )
            clue_rows = []
            for p in puzzles:
                pdata = p.get("data", {})
                club_name = pdata.get("club", "")
                players = pdata.get("players") or []
                if not club_name or len(players) < 2:
                    continue
                sorted_p = sorted(players, key=lambda x: float(x.get("transfer_fee") or 0))
                for idx, pl in enumerate(sorted_p, start=1):
                    fee_val = float(pl.get("transfer_fee") or 0)
                    yr = str(pl.get("transfer_date", ""))[:4]
                    frm = pl.get("from_club_name", "")
                    origin = f"{frm} ({yr})" if frm and yr else (frm or yr or "–")
                    clue_label = f"#{idx}"
                    clue_rows.append(
                        (
                            fee_val,
                            club_name,
                            clue_label,
                            f"{pl['player_name']} ({_format_fee_eur(fee_val)})",
                            origin,
                        )
                    )
            clue_rows.sort(key=lambda x: (-x[0], x[1], x[2]))
            rows = [(c, cl, sig, orig) for _, c, cl, sig, orig in clue_rows[:10]]
        return title, headers, rows

    if game_id == "this_and_that":
        puzzles = _load_pack_puzzles(root_dir, league_slug, "this_and_that")
        if league_slug == "champions-league":
            domestic_top = set()
            for dom in ("premier-league", "la-liga", "serie-a", "bundesliga", "ligue-1"):
                for dp in _load_pack_puzzles(root_dir, dom, "this_and_that")[:36]:
                    ddata = dp.get("data", {})
                    domestic_top.add((ddata.get("statement_a", ""), ddata.get("statement_b", "")))
            ucl_unique = [
                p
                for p in puzzles
                if (
                    p.get("data", {}).get("statement_a", ""),
                    p.get("data", {}).get("statement_b", ""),
                )
                not in domestic_top
            ]
            if len(ucl_unique) >= 12:
                puzzles = ucl_unique
        title = (
            f"Cruzamentos Verificados de Isso e Aquilo {prep_pt} {lname} (Transfermarkt)"
            if is_pt
            else (
                f"Cruces Verificados de Esto y Aquello {prep_es} {lname} (Transfermarkt)"
                if is_es
                else f"Verified {lname} This & That Grid Intersections (Transfermarkt)"
            )
        )
        headers = (
            ("Critério A", "Critério B", "Jogadores Válidos", "Exemplos Verificados")
            if is_pt
            else (
                ("Criterio A", "Criterio B", "Jugadores Válidos", "Ejemplos Verificados")
                if is_es
                else ("Criterion A", "Criterion B", "Valid Players", "Verified Examples")
            )
        )
        rows = []
        seen_pairs = set()
        stmt_a_key = f"statement_a_{code}" if code in ("es", "pt") else "statement_a"
        stmt_b_key = f"statement_b_{code}" if code in ("es", "pt") else "statement_b"
        for p in puzzles:
            pdata = p.get("data", {})
            st_a = pdata.get(stmt_a_key) or pdata.get("statement_a", "")
            st_b = pdata.get(stmt_b_key) or pdata.get("statement_b", "")
            pair_key = (st_a, st_b)
            if not st_a or not st_b or pair_key in seen_pairs:
                continue
            seen_pairs.add(pair_key)
            total_ans = int(pdata.get("total_answers") or len(pdata.get("answer_names") or []))
            examples = (pdata.get("answer_names") or [])[:10]
            rows.append((st_a, st_b, str(total_ans), ", ".join(examples)))
            if len(rows) >= 48:
                break
        return title, headers, rows

    if game_id == "player_chain":
        puzzles = _load_pack_puzzles(root_dir, league_slug, "player_chain")
        if league_slug == "copa-libertadores":
            puzzles = sorted(
                puzzles,
                key=lambda p: 1 if p.get("data", {}).get("target_nationality") == "Brazil" else 0,
            )
        title = (
            f"Cadeias de Carreira Verificadas {prep_pt} {lname} (Transfermarkt)"
            if is_pt
            else (
                f"Cadenas de Trayectoria Verificadas {prep_es} {lname} (Transfermarkt)"
                if is_es
                else f"Verified {lname} Player Chain Career Paths (Transfermarkt)"
            )
        )
        headers = (
            ("Jogador Misterioso", "País · Posição", "Passos", "Cadeia de Clubes Verificada")
            if is_pt
            else (
                ("Jugador Misterioso", "País · Posición", "Pasos", "Cadena de Clubes Verificada")
                if is_es
                else ("Mystery Player", "Nation · Position", "Steps", "Verified Club Chain")
            )
        )
        rows = []
        seen_targets = set()
        for p in puzzles:
            pdata = p.get("data", {})
            target = pdata.get("target_player", "")
            if not target or target in seen_targets:
                continue
            seen_targets.add(target)
            nat = pdata.get("target_nationality", "")
            pos = pdata.get("target_position", "")
            if is_es or is_pt:
                nat = translate_nationality(nat, code)
                pos = translate_position(pos, code)
            steps = pdata.get("steps") or []
            clubs = [
                translate_nationality(s.get("club", ""), code)
                if (is_es or is_pt)
                else s.get("club", "")
                for s in steps
                if s.get("club")
            ]
            total_steps = int(pdata.get("total_steps") or len(clubs))
            rows.append(
                (
                    target,
                    f"{nat} · {pos}" if nat and pos else (nat or pos or "–"),
                    str(total_steps),
                    " → ".join(clubs[:6]),
                )
            )
            if len(rows) >= 22:
                break
        return title, headers, rows

    # linem_up
    if league_slug == "world-cup":
        wc_linem = records.get("wc_linem", [])
        title = (
            "Partidas Clássicas Verificadas em Escalação da Copa do Mundo (2006–2022)"
            if is_pt
            else (
                "Partidos Clásicos Verificados en Once Inicial del Mundial (2006–2022)"
                if is_es
                else "Verified World Cup Classic Lineups Archive (2006–2022)"
            )
        )
        headers = (
            ("Ano", "Fase", "Partida", "Placar", "Estádio")
            if is_pt
            else (
                ("Año", "Ronda", "Partido", "Marcador", "Estadio")
                if is_es
                else ("Year", "Round", "Fixture", "Score", "Venue")
            )
        )
        rows = [
            (
                str(m["season"]),
                translate_match_round(m.get("round", ""), code)
                if (is_es or is_pt)
                else m.get("round", ""),
                (
                    f"{translate_nationality(m['home_club_name'], code)} vs {translate_nationality(m['away_club_name'], code)}"
                    if (is_es or is_pt)
                    else f"{m['home_club_name']} vs {m['away_club_name']}"
                ),
                f"{m['home_club_score']}–{m['away_club_score']}",
                m.get("stadium", ""),
            )
            for m in wc_linem[:8]
        ]
        return title, headers, rows

    puzzles = _load_pack_puzzles(root_dir, league_slug, "linem_up")
    title = (
        f"Escalações Históricas Verificadas {prep_pt} {lname} (Transfermarkt)"
        if is_pt
        else (
            f"Alineaciones Históricas Verificadas {prep_es} {lname} (Transfermarkt)"
            if is_es
            else f"Verified {lname} Historic Match Lineups (Transfermarkt)"
        )
    )
    headers = (
        ("Data", "Partida", "Placar", "Formações")
        if is_pt
        else (
            ("Fecha", "Partido", "Marcador", "Formaciones")
            if is_es
            else ("Date", "Fixture", "Score", "Formations")
        )
    )
    rows = []
    seen_clashes = set()
    for p in puzzles:
        pdata = p.get("data", {})
        clash = (
            pdata.get("clash_name")
            or f"{pdata.get('home_club_name', '')} vs {pdata.get('away_club_name', '')}"
        )
        if clash in seen_clashes:
            continue
        seen_clashes.add(clash)
        home_form = pdata.get("home_club_formation", "–")
        away_form = pdata.get("away_club_formation", "–")
        if is_pt:
            home_form = translate_formation(home_form, "pt")
            away_form = translate_formation(away_form, "pt")
        rows.append(
            (
                str(pdata.get("date", "")),
                clash,
                f"{pdata.get('home_club_score', 0)}–{pdata.get('away_club_score', 0)}",
                f"{home_form} vs {away_form}",
            )
        )
        if len(rows) >= 8:
            break
    return title, headers, rows


def _build_title_and_desc(league_slug, mode, pack_total, is_es):
    lmeta = LEAGUE_META[league_slug]
    if mode["game_id"] in EXPANSION_MODES:
        title, desc = build_expansion_title_and_desc(league_slug, lmeta, mode, pack_total, is_es)
        if not (1 <= len(title) <= 60):
            raise ValueError(
                f"Title out of bounds ({len(title)} chars) for {league_slug}/{mode['game_id']} ({is_es}): {title}"
            )
        if not (100 <= len(desc) <= 160):
            raise ValueError(
                f"Description out of bounds ({len(desc)} chars) for {league_slug}/{mode['game_id']} ({is_es}): {desc}"
            )
        return title, desc
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    lshort = lmeta["short_es"] if is_es else lmeta["short_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    prep_es = lmeta["prep_es"]

    if is_es:
        title = f"{lname} {mname} – Quiz de Fútbol | Playmaker"
        if len(title) > 60:
            title = f"{lshort} {mname} – Trivia Fútbol | Playmaker"
        if len(title) > 60:
            title = f"Quiz {mname} {lshort} | Playmaker"
        if len(title) > 60:
            title = f"{lshort} {mname} | Playmaker"
        if league_slug == "world-cup":
            desc_templates = {
                "top_transfers": (
                    f"Juega gratis a Top Fichajes del Mundial: {pack_total} selecciones "
                    "con sus 10 traspasos récord en euros (€) verificados en Transfermarkt."
                ),
                "top_scorers": (
                    f"Juega gratis a Máximos Goleadores del Mundial: {pack_total} Copas del Mundo "
                    "(1998–2022) verificadas en Transfermarkt. Adivina el Top 10 con 6 vidas."
                ),
                "linem_up": (
                    f"Juega gratis a Once Inicial del Mundial: {pack_total} partidos clásicos "
                    "(2006–2022) verificados. Deduce los 6 titulares ocultos por dorsal."
                ),
                "this_and_that": (
                    f"Juega gratis a Esto y Aquello del Mundial: {pack_total} cuadrículas de fútbol "
                    "verificadas en Transfermarkt con clubes, selecciones y VAR en vivo."
                ),
                "player_chain": (
                    f"Juega gratis a Cadena de Jugadores del Mundial: {pack_total} trayectorias "
                    "de estrellas mundialistas verificadas en Transfermarkt. Sin registro."
                ),
            }
        else:
            desc_templates = {
                "club_connect": (
                    f"Juega gratis a Conexión de Clubes {prep_es} {lname}: {pack_total} retos de clubes "
                    "con 5 traspasos verificados en Transfermarkt. Sin registro."
                ),
                "top_transfers": (
                    f"Juega gratis a Top Fichajes {prep_es} {lname}: {pack_total} tableros de fichajes "
                    "récord en euros (€) verificados en Transfermarkt. Sin registro."
                ),
                "top_scorers": (
                    f"Juega gratis a Máximos Goleadores {prep_es} {lname}: {pack_total} tablas de "
                    "temporadas y clubes verificadas en Transfermarkt. Adivina el Top 10."
                ),
                "linem_up": (
                    f"Juega gratis a Once Inicial {prep_es} {lname}: {pack_total} alineaciones clásicas "
                    "verificadas. Deduce los 6 titulares ocultos por dorsal y posición."
                ),
                "this_and_that": (
                    f"Juega gratis a Esto y Aquello {prep_es} {lname}: {pack_total} retos de cuadrícula "
                    "verificados en Transfermarkt con 5 vidas y Revisar VAR. Sin registro."
                ),
                "player_chain": (
                    f"Juega gratis a Cadena de Jugadores {prep_es} {lname}: {pack_total} cadenas de "
                    "trayectoria verificadas en Transfermarkt. Adivina al jugador misterioso."
                ),
            }
        desc = desc_templates[mode["game_id"]]
    else:
        title = f"{lname} {mname} – Football Quiz | Playmaker"
        if len(title) > 60:
            title = f"{lshort} {mname} Quiz | Playmaker"
        if len(title) > 60:
            title = f"{lshort} {mname} | Playmaker"
        if league_slug == "world-cup":
            desc_templates = {
                "top_transfers": (
                    f"Play World Cup Top Transfers free: {pack_total} national-team transfer "
                    "ledgers in verified Transfermarkt Euros (€), excluding loans. Instant play."
                ),
                "top_scorers": (
                    f"Play World Cup Top Scorers free: {pack_total} verified tournaments "
                    "(1998–2022). Name every Golden Boot Top 10 with 6 lives and zero sign-up."
                ),
                "linem_up": (
                    f"Play World Cup Lin'em Up free: {pack_total} verified classic knockout "
                    "matches (2006–2022). Deduce 6 hidden starters by number and formation."
                ),
                "this_and_that": (
                    f"Play World Cup This & That free: {pack_total} football grid intersections "
                    "across champion nations and elite clubs, verified via Transfermarkt."
                ),
                "player_chain": (
                    f"Play World Cup Player Chain free: {pack_total} career path puzzles "
                    "connecting international stars across verified Transfermarkt club histories."
                ),
            }
        else:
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
                    f"Play {lname} Top Scorers free: {pack_total} season and club boards verified "
                    f"via Transfermarkt. Name the {lmeta['award_en']} Top 10 with 6 lives."
                ),
                "linem_up": (
                    f"Play {lname} Lin'em Up free: {pack_total} verified historic match lineups. "
                    "Deduce 6 missing starters using formations, shirt numbers, and flags."
                ),
                "this_and_that": (
                    f"Play {lname} This & That free: {pack_total} dual-criteria football grid "
                    "puzzles backed by Transfermarkt, with 5 lives, hints, and live Check VAR."
                ),
                "player_chain": (
                    f"Play {lname} Player Chain free: {pack_total} career path puzzles where "
                    "verified club chains reveal the mystery star. Zero sign-up required."
                ),
            }
        desc = desc_templates[mode["game_id"]]

    if not (1 <= len(title) <= 60):
        raise ValueError(
            f"Title out of bounds ({len(title)} chars) for {league_slug}/{mode['game_id']} ({is_es}): {title}"
        )
    if not (100 <= len(desc) <= 160):
        raise ValueError(
            f"Description out of bounds ({len(desc)} chars) for {league_slug}/{mode['game_id']} ({is_es}): {desc}"
        )
    return title, desc


def _build_faqs(league_slug, mode, records, table_rows, pack_total, lives_label, is_es):
    """Build 4 competition-specific, mode-specific FAQs with zero shared boilerplate templates."""
    lmeta = LEAGUE_META[league_slug]
    if mode["game_id"] in EXPANSION_MODES:
        return build_expansion_faqs(
            league_slug, lmeta, mode, table_rows, pack_total, lives_label, is_es
        )
    award = lmeta["award_es"] if is_es else lmeta["award_en"]
    gid = mode["game_id"]
    _empty_scorer = {"scorers": "", "goals": 0, "clubs": "", "season": ""}
    peak = (
        records.get("peak_es", records.get("peak")) if is_es else records.get("peak")
    ) or _empty_scorer
    latest = (
        records.get("latest_es", records.get("latest")) if is_es else records.get("latest")
    ) or _empty_scorer
    top_tr = records["top_transfer"]
    sample_match = (
        records.get("sample_match_es", records.get("sample_match", ""))
        if is_es
        else records.get("sample_match", "")
    )

    # Pull distinct factual examples from the verified table rows for this exact competition x mode
    def _pad(r):
        t = tuple(r) if r else ()
        return t + ("",) * max(0, 5 - len(t))

    row0 = _pad(table_rows[0] if len(table_rows) > 0 else ())
    row1 = _pad(table_rows[1] if len(table_rows) > 1 else row0)
    row2 = _pad(table_rows[2] if len(table_rows) > 2 else row1)
    row_last = _pad(table_rows[-1] if table_rows else row0)

    if not is_es:
        # Competition-specific nuances & phrasing maps so no two leagues share 5-gram templates
        if gid == "club_connect":
            en_map = {
                "premier-league": [
                    (
                        "Which English clubs appear in Premier League Club Connect?",
                        f"The Premier League pool spans {pack_total} English clubs—from {row0[0]}, {row1[0]}, and {row2[0]} to ambitious challengers like {row_last[0]}—each built from five permanent arrivals recorded by Transfermarkt.",
                    ),
                    (
                        "How are British Pound Premier League fees displayed on clue cards?",
                        f"Every English transfer headline reported in pounds is normalized to verified Transfermarkt Euros (€). For instance, {row0[0]}'s board spans {row0[1]} up to {row0[2]} across {row0[3]}.",
                    ),
                    (
                        "Why do mid-table English clubs sometimes look like Big Six spenders?",
                        f"Premier League broadcast revenue lets clubs such as {row2[0]} and {row_last[0]} spend €30M–€60M on key starters, so checking the origin club and arrival window on Clue #1 is vital before risking {lives_label}.",
                    ),
                    (
                        "What is the sharpest way to spot a Premier League mystery club early?",
                        f"Compare the selling club and year on Clue #1 against known English recruitment patterns—Championship promotions, Brighton or Southampton pipelines, and summer rebuilds separate {row0[0]} from {row1[0]} quickly.",
                    ),
                ],
                "la-liga": [
                    (
                        "Which Spanish sides make up the La Liga Club Connect roster?",
                        f"Spain's edition collects {pack_total} clubs—led by {row0[0]}, {row1[0]}, and {row2[0]} alongside regional heavyweights like {row_last[0]}—drawn from verified Transfermarkt permanent deals.",
                    ),
                    (
                        "Do La Liga release-clause triggers count differently on clue cards?",
                        f"No—whether negotiated or triggered via a Spanish buyout clause, each permanent fee appears in verified Euros (€). {row0[0]}'s clues run from {row0[1]} to {row0[2]} ({row0[3]}).",
                    ),
                    (
                        "How can I tell Sevilla, Villarreal, and Real Sociedad boards apart?",
                        f"Watch the stepping-stone origin clubs on Clues #1 and #2: French, Portuguese, and South American bargain arrivals in the €10M–€25M tier distinguish upper-mid-table Spanish clubs before {lives_label} run low.",
                    ),
                    (
                        "Why do delayed buyouts sometimes shift a La Liga player's signing year?",
                        "Transfermarkt logs a permanent transfer in the season the purchase option or obligation becomes official, which explains why loan-first Spanish deals can show a later year than the player's debut.",
                    ),
                ],
                "champions-league": [
                    (
                        "How broad is the European club pool in Champions League Club Connect?",
                        f"This continental edition gathers {pack_total} UEFA Champions League regulars across England, Spain, Italy, Germany, France, Portugal, and the Netherlands, including {row0[0]}, {row1[0]}, and {row2[0]}.",
                    ),
                    (
                        "What transfer range appears on Champions League clue boards?",
                        f"Because the pool mixes super-clubs with elite developers, fees stretch widely—{row0[0]} spans {row0[1]} through {row0[2]} ({row0[3]}), while {row_last[0]} reflects a completely different market tier.",
                    ),
                    (
                        "How do domestic feeder moves expose a Champions League mystery club?",
                        "When Clue #1 shows a €12M–€25M signing from a domestic rival in Germany, Italy, or France, it narrows 39 European contenders down to one league's perennial Champions League giant immediately.",
                    ),
                    (
                        "Can the same footballer show up as a clue for multiple UCL clubs?",
                        f"Yes—elite transfers between European contenders mean a star can appear on more than one permanent ledger, so always weigh all revealed clues together within your {lives_label}.",
                    ),
                ],
                "europa-league": [
                    (
                        "How broad is the European club pool in UEFA Europa League Club Connect?",
                        f"This continental edition gathers {pack_total} UEFA Europa League regulars across Spain, Italy, Germany, England, France, Portugal, and the Netherlands, including {row0[0]}, {row1[0]}, and {row2[0]}.",
                    ),
                    (
                        "What transfer range appears on Europa League clue boards?",
                        f"Because the pool blends top-five league contenders with elite talent developers, fees span wide tiers—{row0[0]} runs from {row0[1]} through {row0[2]} ({row0[3]}), while {row_last[0]} reflects a distinct budget profile.",
                    ),
                    (
                        "How do stepping-stone signings expose a Europa League mystery club?",
                        "When Clue #1 shows a €8M–€20M arrival from a domestic rival or South American feeder club, matching the selling league with the arrival window narrows Europa League regulars like Sevilla, Villarreal, Roma, or Eintracht Frankfurt quickly.",
                    ),
                    (
                        "Can the same footballer appear as a clue for multiple Europa League clubs?",
                        f"Yes—permanent transfers between European contenders mean a player can appear on more than one club ledger, so weigh every revealed clue together within your {lives_label}.",
                    ),
                ],
                "serie-a": [
                    (
                        "Which Italian clubs are playable in Serie A Club Connect?",
                        f"Calcio's pack includes {pack_total} verified Italian clubs—featuring {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}—each anchored by five permanent signings from Transfermarkt.",
                    ),
                    (
                        "How do Italian loan-with-obligation deals show up on clue cards?",
                        f"Only permanent fees are counted, logged in the season the buyout activates. On {row0[0]}'s board, verified arrivals range from {row0[1]} up to {row0[2]} across {row0[3]}.",
                    ),
                    (
                        "What distinguishes Juventus, Inter, AC Milan, and Napoli transfer clues?",
                        "Intra-Serie A raids from Sassuolo, Udinese, Genoa, and Empoli appear constantly—pair the selling Italian club with the signing year to separate northern giants from Napoli or Roma.",
                    ),
                    (
                        "Why does Serie A Club Connect reward knowing Balkan and South American imports?",
                        f"Italian sporting directors recruit heavily from Argentina, Brazil, Croatia, and Serbia at €10M–€25M fees, making Clue #1 a high-signal geographic fingerprint before spending {lives_label}.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Which German clubs feature in Bundesliga Club Connect?",
                        f"Germany's edition spans {pack_total} Bundesliga clubs—from {row0[0]}, {row1[0]}, and {row2[0]} to {row_last[0]}—built strictly from permanent Transfermarkt incoming records.",
                    ),
                    (
                        "How does Germany's 50+1 model shape Bundesliga clue fees?",
                        f"Outside Bayern Munich, most German clubs maintain disciplined ceilings: {row0[0]}'s verified clues span {row0[1]} to {row0[2]} ({row0[3]}), keeping mid-table clues compact.",
                    ),
                    (
                        "How can you spot RB Leipzig or Borussia Dortmund from Clue #1?",
                        "Salzburg and Austrian Bundesliga arrivals point straight toward Leipzig, whereas teenage French, English, or Scandinavian breakout signings under €25M strongly signal Dortmund or Leverkusen.",
                    ),
                    (
                        "Are intra-Bundesliga transfers common clues in this German pack?",
                        f"Very common—moves from Hoffenheim, Freiburg, Stuttgart, or Gladbach frequently bridge directly to top-four German contenders, helping you lock in the club with {lives_label}.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Which French clubs are included in Ligue 1 Club Connect?",
                        f"France's pack covers {pack_total} Ligue 1 clubs—headlined by {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}—each constructed from five verified Transfermarkt permanent deals.",
                    ),
                    (
                        "How wide is the fee gap between PSG and the rest of Ligue 1?",
                        f"Paris Saint-Germain operates in a global €60M–€222M bracket, whereas {row0[0]} spans {row0[1]} to {row0[2]} ({row0[3]}), letting you split PSG from Marseille, Monaco, or Lyon almost immediately.",
                    ),
                    (
                        "Which feeder leagues show up most on non-PSG French clue boards?",
                        "Lille, Monaco, Rennes, and Nice recruit relentlessly from Belgium, Portugal, Ligue 2, and South America, so the selling club on Clue #1 often identifies the French buyer outright.",
                    ),
                    (
                        "Do free transfers or academy graduates appear in Ligue 1 Club Connect?",
                        f"No—every card represents a paid permanent arrival in verified Euros (€), giving you five concrete fee-and-year checkpoints to solve each club within {lives_label}.",
                    ),
                ],
                "brasileirao": [
                    (
                        "Which Brazilian clubs appear in Brasileirão Club Connect?",
                        f"The Brasileirão edition features {pack_total} heavyweight Brazilian buyers—Flamengo, Palmeiras, and Botafogo—each built from five verified permanent arrivals in Transfermarkt Euros (€).",
                    ),
                    (
                        "How are Brazilian Real transfer headlines converted on Brasileirão clue cards?",
                        f"Every signing reported in Reais (R$) is standardized into verified Transfermarkt Euros (€). For example, {row0[0]}'s clue ladder includes {row0[2]} from {row0[3]}.",
                    ),
                    (
                        "What separates Flamengo, Palmeiras, and Botafogo on early clues?",
                        f"Check the selling club and arrival window on Clue #1: European repatriations, Argentine/Uruguayan signings, and 2024–2026 SAF investments split {row0[0]} from {row1[0]} inside {lives_label}.",
                    ),
                    (
                        "Are loans or free transfers included in Brasileirão Club Connect?",
                        "No—only paid permanent arrivals verified in Transfermarkt Euros (€) appear, giving five escalating fee checkpoints per club.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "Which South American giants appear in Copa Libertadores Club Connect?",
                        f"The continental pack features {pack_total} Copa Libertadores buyers—Flamengo, Palmeiras, Botafogo, and River Plate—each built from five verified permanent Transfermarkt signings.",
                    ),
                    (
                        "How do fees distinguish Brazilian clubs from River Plate on early clues?",
                        f"Recent €20M–€42M transfers anchor Brazilian ladders like {row0[0]} ({row0[2]}), whereas River Plate's verified board clusters around €8M–€13M South American and European deals.",
                    ),
                    (
                        "Which feeder leagues show up most on Libertadores Club Connect cards?",
                        f"Clubs across Brazil, Argentina, Colombia, Uruguay, and Europe's top five leagues feed these boards, letting you identify the mystery buyer before risking {lives_label}.",
                    ),
                    (
                        "Does Copa Libertadores Club Connect save progress separately from daily mode?",
                        "Yes—every Libertadores club board saves locally in your browser with zero sign-up and never affects your global daily Playmaker streak.",
                    ),
                ],
            }
            return en_map[league_slug]

        if gid == "top_transfers":
            en_map = {
                "premier-league": [
                    (
                        "How many English club transfer ledgers are in Premier League Top Transfers?",
                        f"You can play {pack_total} English club ledgers—covering {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}—each ranking that club's 10 highest permanent signings in verified Euros (€).",
                    ),
                    (
                        "Who holds the top Premier League incoming fee in our verified table?",
                        f"{top_tr['player_name']} headlines our tracked English signings at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), alongside {row1[1]} ({row1[3]}, {row1[0]}) and {row2[1]} ({row2[3]}, {row2[0]}).",
                    ),
                    (
                        "Why do Premier League fees look higher than British Pound press reports?",
                        "Transfermarkt standardizes every deal into Euros (€) at historical exchange rates and excludes loans, so £75M–£105M English headlines appear as €85M–€130M+ Euro benchmarks.",
                    ),
                    (
                        "How do I separate clustered €55M–€75M signings at Chelsea or Manchester City?",
                        f"Clear the obvious €90M+ club records first, then rely on arrival-year clues and selling-club context to distinguish defenders, goalkeepers, and wingers without exhausting {lives_label}.",
                    ),
                ],
                "la-liga": [
                    (
                        "Which Spanish clubs have record boards in La Liga Top Transfers?",
                        f"This Spanish collection includes {pack_total} club ledgers—led by {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}—tracking each side's top 10 permanent Euro signings.",
                    ),
                    (
                        "Which signing tops Playmaker's La Liga transfer record archive?",
                        f"{top_tr['player_name']} leads our verified Spanish benchmark at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), followed by marquee deals like {row1[1]} ({row1[3]}, {row1[0]}).",
                    ),
                    (
                        "Are release-clause transfers and deferred add-ons handled consistently?",
                        "Yes—Transfermarkt records the verified base permanent fee in Euros (€) and excludes temporary loans, logging loan-to-buy deals in the year the permanent clause is exercised.",
                    ),
                    (
                        "Why are Sevilla, Valencia, and Villarreal boards trickier than El Clásico giants?",
                        f"Outside Barcelona, Real Madrid, and Atlético Madrid, Spanish club records cluster tightly between €15M and €35M, rewarding recall of 2010s Europa League squads across {lives_label}.",
                    ),
                ],
                "champions-league": [
                    (
                        "How many European giants are covered in Champions League Top Transfers?",
                        f"The continental pack spans {pack_total} UEFA Champions League clubs across seven leagues, including {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}.",
                    ),
                    (
                        "What is the highest verified signing across Champions League club ledgers?",
                        f"{top_tr['player_name']} sets the all-time European ceiling at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), ahead of heavyweights like {row1[1]} ({row1[3]}, {row1[0]}).",
                    ),
                    (
                        "Can one superstar appear on two different Champions League transfer boards?",
                        "Absolutely—serial blockbuster movers like Neymar, Cristiano Ronaldo, Romelu Lukaku, and Ousmane Dembélé earned top-10 incoming spots at multiple European heavyweights.",
                    ),
                    (
                        "How should I adjust strategy when switching from PSG to Benfica or Ajax?",
                        "Check the club's historical fee ceiling before guessing: Portuguese and Dutch Champions League regulars top out near €20M–€35M, unlike €100M+ English, Spanish, or Parisian ledgers.",
                    ),
                ],
                "europa-league": [
                    (
                        "How many clubs are covered in UEFA Europa League Top Transfers?",
                        f"The continental pack spans {pack_total} verified UEFA Europa League clubs across Europe's top divisions, including {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}.",
                    ),
                    (
                        "What is the highest verified signing across Europa League club ledgers?",
                        f"{top_tr['player_name']} sets the tracked ceiling at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), alongside headline arrivals such as {row1[1]} ({row1[3]}, {row1[0]}).",
                    ),
                    (
                        "Are loan moves included in UEFA Europa League Top Transfers?",
                        "No—only verified permanent Transfermarkt fees in Euros (€) count, excluding temporary loans and free transfers across every club ledger.",
                    ),
                    (
                        "How should I adjust strategy between Sevilla, Roma, and Ajax boards?",
                        "Check each club's historical spending tier first: Portuguese, Dutch, and Spanish UEL specialists cluster heavily around €15M–€35M, making signing-year hints vital for ordering slots #4–#10.",
                    ),
                ],
                "world-cup": [
                    (
                        "How does World Cup Top Transfers differ from club transfer boards?",
                        f"Instead of clubs, this pack ranks {pack_total} World Cup nations—including {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}—asking for each country's 10 costliest permanent club transfers.",
                    ),
                    (
                        "Which World Cup champion nation holds the all-time transfer record?",
                        f"{row0[0]} sits atop our verified international ledger with {row0[1]}'s {row0[3]} move ({row0[2]}, {row0[4]}), while {row1[0]} is led by {row1[1]} ({row1[3]}, {row1[4]}).",
                    ),
                    (
                        "Do players need to have scored at a World Cup to appear on their nation's board?",
                        "No—any permanent club transfer in verified Transfermarkt Euros (€) by a player holding that nation's football nationality qualifies, excluding temporary loans and free moves.",
                    ),
                    (
                        "How can I crack smaller World Cup nations without burning lives?",
                        "Think of Premier League, Serie A, and Saudi Pro League exports from the last decade—for nations outside the big eight champions, a €25M–€50M European move often makes the Top 10.",
                    ),
                ],
                "serie-a": [
                    (
                        "How many Italian club ledgers are included in Serie A Top Transfers?",
                        f"Serie A's pack features {pack_total} Italian clubs—headlined by {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}—with 10 verified permanent Euro signings per club.",
                    ),
                    (
                        "Which transfer leads Playmaker's verified Serie A record table?",
                        f"{top_tr['player_name']} tops Italian incoming fees at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), joined by club records such as {row1[1]} ({row1[3]}, {row1[0]}).",
                    ),
                    (
                        "How are Italian two-year loans with mandatory buyouts recorded?",
                        "Temporary loan fees are excluded until the permanent transfer activates; Transfermarkt logs the full permanent fee in Euros (€) in the season the club completes the buyout.",
                    ),
                    (
                        "Why do late-1990s and early-2000s icons still appear on Serie A boards?",
                        "Calcio's golden-era spending produced massive historic fees at Juventus, Inter, Lazio, Roma, and Parma that still hold Top 10 club slots decades later.",
                    ),
                ],
                "bundesliga": [
                    (
                        "How many German clubs appear in Bundesliga Top Transfers?",
                        f"This German archive contains {pack_total} club ledgers—covering {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}—each verified from Transfermarkt permanent Euro records.",
                    ),
                    (
                        "Who owns the biggest incoming signing in Bundesliga Top Transfers?",
                        f"{top_tr['player_name']} holds the German benchmark at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), followed by club records like {row1[1]} ({row1[3]}, {row1[0]}).",
                    ),
                    (
                        "Why are non-Bayern Bundesliga club records lower than Premier League equivalents?",
                        "Germany's 50+1 ownership rule curbs debt-fueled spending, so clubs like Dortmund, Leipzig, Leverkusen, and Wolfsburg rarely cross €35M–€45M for a single incoming signing.",
                    ),
                    (
                        "Which positions dominate Bundesliga Top 10 club transfer lists?",
                        "Versatile pressing forwards, attacking midfielders, and ball-playing centre-backs bought from Ligue 1, Salzburg, or domestic rivals fill most German Top 10 slots.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Which French clubs are playable in Ligue 1 Top Transfers?",
                        f"The French collection spans {pack_total} club ledgers—including {row0[0]}, {row1[0]}, {row2[0]}, and {row_last[0]}—built from permanent Transfermarkt Euro signings.",
                    ),
                    (
                        "Which signing sets the record in Ligue 1 Top Transfers?",
                        f"{top_tr['player_name']} anchors the French benchmark at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), alongside club records such as {row1[1]} ({row1[3]}, {row1[0]}).",
                    ),
                    (
                        "How does AS Monaco's 2013 spending spree impact their Top 10 board?",
                        "Monaco's promotion-year splurge brought Falcao, James Rodríguez, and João Moutinho, creating a distinct 2013 cluster that sits right beside modern €20M–€35M youth signings.",
                    ),
                    (
                        "What helps solve Marseille, Lyon, Rennes, and Lille transfer boards?",
                        "Focus on €18M–€35M strikers and wingers signed from Italy, Portugal, Brazil, and Belgium—those fees routinely crack the Top 10 at France's top non-PSG clubs.",
                    ),
                ],
                "brasileirao": [
                    (
                        "Which Brazilian club ledgers are playable in Brasileirão Top Transfers?",
                        f"You can play {pack_total} Brazilian club ledgers—Flamengo, Palmeiras, and Botafogo—each ranking that club's 10 costliest verified permanent signings in Euros (€).",
                    ),
                    (
                        "Who holds the top verified Brasileirão incoming fee in Playmaker?",
                        f"{top_tr['player_name']} sets the tracked Brazilian ceiling at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), alongside marquee signings like {row1[1]} ({row1[3]}, {row1[0]}).",
                    ),
                    (
                        "Are temporary loans or free returns included on Brasileirão transfer boards?",
                        "No—Transfermarkt excludes loans and free arrivals, ranking only verified permanent Euro fees so every board follows one consistent standard.",
                    ),
                    (
                        "How can I clear lower Top 10 slots at Flamengo, Palmeiras, and Botafogo?",
                        f"Lock in the €20M+ record deals first, then use arrival-year hints and selling-club clues to place €10M–€18M South American and European arrivals within {lives_label}.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "Which clubs are included in Copa Libertadores Top Transfers?",
                        f"This South American archive features {pack_total} Copa Libertadores club ledgers—Flamengo, Palmeiras, Botafogo, and River Plate—each with 10 verified permanent Euro signings.",
                    ),
                    (
                        "Which signing tops Playmaker's verified Copa Libertadores transfer archive?",
                        f"{top_tr['player_name']} leads our tracked CONMEBOL signings at {top_tr['fee_str']} for {top_tr['to_club']} ({top_tr['year']}), ahead of headline deals like {row1[1]} ({row1[3]}, {row1[0]}).",
                    ),
                    (
                        "How does River Plate's transfer ceiling compare with Brazilian Libertadores rivals?",
                        "While Flamengo, Palmeiras, and Botafogo now clear €23M–€42M on flagship signings, River Plate's Top 10 sits closer to €7M–€13M, rewarding recall of Argentine and Colombian arrivals.",
                    ),
                    (
                        "Do Copa Libertadores Top Transfers boards count toward my daily streak?",
                        f"No—all {pack_total} continental club boards run independently in your browser with {lives_label} and instant local progress saving.",
                    ),
                ],
            }
            return en_map[league_slug]

        if gid == "top_scorers":
            club_boards = max(0, pack_total - 14)
            en_map = {
                "premier-league": [
                    (
                        "Which seasons are included in Premier League Top Scorers?",
                        f"This English archive combines 14 verified Premier League seasons ({lmeta['era_en']}), from {row_last[0]} through {row0[0]}, with {club_boards} club boards ({pack_total} boards total), each requiring the verified {award} Top 10.",
                    ),
                    (
                        "Who holds the single-season Premier League scoring record in Playmaker?",
                        f"{peak['scorers']} holds the peak mark with {peak['goals']} goals for {peak['clubs']} in {peak['season']}, while {latest['scorers']} led {latest['season']} with {latest['goals']} goals.",
                    ),
                    (
                        "How are tied goal totals ordered on Premier League Golden Boot boards?",
                        "When English top-flight scorers finish level on goals, Transfermarkt orders ties using appearances and minutes context—every player in the official Top 10 slots counts as valid.",
                    ),
                    (
                        "Which mid-table English clubs produce surprise Top 10 finishers?",
                        f"Penalty-taking forwards and talismans at Leicester, Brentford, Crystal Palace, West Ham, and Everton regularly hit 13–18 goals and fill slots #6–#10 across {lives_label}.",
                    ),
                ],
                "la-liga": [
                    (
                        "What seasons does Playmaker's La Liga Top Scorers archive span?",
                        f"You can play 14 verified Spanish seasons ({lmeta['era_en']}) plus {club_boards} club boards ({pack_total} boards total), tracking every {award} Top 10 leaderboard from {row_last[0]} up to {row0[0]}.",
                    ),
                    (
                        "What is the highest Pichichi total recorded in this La Liga pack?",
                        f"{peak['scorers']} set the benchmark with {peak['goals']} goals for {peak['clubs']} in {peak['season']}, and {latest['scorers']} topped {latest['season']} with {latest['goals']} goals.",
                    ),
                    (
                        "How did the post-Messi and Ronaldo era change La Liga Top 10 thresholds?",
                        "While 2012–2018 Pichichi winners routinely cleared 34–48 goals, modern Spanish Top 10 cutoffs drop toward 12–14 goals, bringing Villarreal, Girona, and Real Sociedad forwards into play.",
                    ),
                    (
                        "Which Spanish club archetypes fill slots #5–#10 in Pichichi tables?",
                        "Set-piece specialists and primary strikers from Athletic Club, Celta Vigo, Real Betis, and Osasuna frequently round out the bottom half of Spanish scoring leaderboards.",
                    ),
                ],
                "champions-league": [
                    (
                        "Which UEFA Champions League campaigns are playable in Top Scorers?",
                        f"This European pack combines 14 verified Champions League seasons ({lmeta['era_en']}), from {row_last[0]} through {row0[0]}, with {club_boards} club boards ({pack_total} boards total) verified via Transfermarkt.",
                    ),
                    (
                        "Who holds the single-season Champions League goal record here?",
                        f"{peak['scorers']} owns the peak campaign with {peak['goals']} goals for {peak['clubs']} in {peak['season']}, while {latest['scorers']} led {latest['season']} with {latest['goals']} goals.",
                    ),
                    (
                        "Do qualifying-round goals count toward Champions League Top Scorers?",
                        "No—only goals scored from the group/league phase through the UEFA Champions League Final count toward each season's verified Top 10 leaderboard.",
                    ),
                    (
                        "Why do group-stage scorers often tie at 6–8 goals in UCL boards?",
                        "A single hat-trick or brace in an open group-stage fixture can launch an Ajax, Porto, or RB Leipzig forward into slots #6–#10 even if their club exits before the quarter-finals.",
                    ),
                ],
                "europa-league": [
                    (
                        "Which UEFA Europa League campaigns are playable in Top Scorers?",
                        f"This European pack combines 14 verified UEFA Europa League seasons ({lmeta['era_en']}), from {row_last[0]} through {row0[0]}, with {club_boards} club boards ({pack_total} boards total) backed by verified Transfermarkt rows.",
                    ),
                    (
                        "Who holds the single-season UEFA Europa League goal record here?",
                        f"{peak['scorers']} owns the peak campaign with {peak['goals']} goals for {peak['clubs']} in {peak['season']}, while {latest['scorers']} led {latest['season']} with {latest['goals']} goals.",
                    ),
                    (
                        "Do qualifying-round goals count toward Europa League Top Scorers?",
                        "No—only goals scored from the group stage or league phase through the UEFA Europa League Final count toward each season's verified Top 10 leaderboard.",
                    ),
                    (
                        "How do winter transfers affect Europa League Top Scorers boards?",
                        "Transfermarkt logs a player under the club where they scored their Europa League tally—such as Bruno Fernandes with Sporting CP in 2019/20—so combine nationality and club clues before risking a life.",
                    ),
                ],
                "world-cup": [
                    (
                        "Which FIFA World Cup tournaments are covered in World Cup Top Scorers?",
                        f"This tournament pack spans {pack_total} complete World Cups ({lmeta['era_en']}): 1998, 2002, 2006, 2010, 2014, 2018, and 2022—each built from verified Transfermarkt tournament totals.",
                    ),
                    (
                        "Who scored the most goals in a single tournament in this World Cup archive?",
                        f"{peak['scorers']} share the 1998–2022 peak with {peak['goals']} goals ({peak['clubs']}, {peak['season']}), with {latest['scorers']} claiming the {latest['season']} Golden Boot at {latest['goals']} goals.",
                    ),
                    (
                        "Do penalty-shootout kicks count toward World Cup Golden Boot totals?",
                        "No—only goals scored during regulation 90 minutes and 30 minutes of extra time count. In-game penalties count, while post-match shootout conversions are excluded.",
                    ),
                    (
                        "Why do 3-goal and 4-goal scorers populate slots #5–#10 at World Cups?",
                        "Because nations play only 3 to 7 matches at a World Cup, a group-stage hat-trick or knockout brace is enough to lock in a Top 10 tournament finish.",
                    ),
                ],
                "serie-a": [
                    (
                        "Which Italian campaigns appear in Serie A Top Scorers?",
                        f"Playmaker's Calcio archive pairs 14 verified Serie A seasons ({lmeta['era_en']}) with {club_boards} club boards ({pack_total} boards total), covering every {award} Top 10 from {row_last[0]} to {row0[0]}.",
                    ),
                    (
                        "Who owns the peak Capocannoniere season in our Serie A dataset?",
                        f"{peak['scorers']} holds the single-season benchmark with {peak['goals']} goals for {peak['clubs']} in {peak['season']}, while {latest['scorers']} led {latest['season']} with {latest['goals']} goals.",
                    ),
                    (
                        "Why do veteran Italian strikers thrive in Serie A Top 10 leaderboards?",
                        "Tactical positioning, penalty duties, and deep-lying service let seasoned forwards at Lazio, Sampdoria, Atalanta, and Torino sustain 15–25 goal campaigns well into their thirties.",
                    ),
                    (
                        "How can nationality clues unlock tough Serie A slots #7–#10?",
                        f"Serie A Top 10s blend Italian penalty-box poachers with Argentine, Belgian, Nigerian, and Serbian strikers—checking flags narrows club options immediately within {lives_label}.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Which German seasons are playable in Bundesliga Top Scorers?",
                        f"Germany's pack features 14 verified Bundesliga seasons ({lmeta['era_en']}) plus {club_boards} club boards ({pack_total} boards total), covering every {award} Top 10 leaderboard from {row_last[0]} through {row0[0]}.",
                    ),
                    (
                        "Who set the all-time Bundesliga single-season record in this archive?",
                        f"{peak['scorers']} holds the historic peak with {peak['goals']} goals for {peak['clubs']} in {peak['season']}, while {latest['scorers']} led {latest['season']} with {latest['goals']} goals.",
                    ),
                    (
                        "How does the 34-match Bundesliga calendar affect Top 10 scoring totals?",
                        "Despite playing four fewer matches than England, Spain, or Italy, Germany's high-pressing style regularly pushes Top 10 thresholds to 14–16 goals and winners past 25–35.",
                    ),
                    (
                        "Which clubs outside Bayern Munich produce frequent Torjägerkanone contenders?",
                        "Borussia Dortmund, RB Leipzig, Eintracht Frankfurt, Bayer Leverkusen, and Stuttgart consistently field 18+ goal centre-forwards who anchor slots #2–#6.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Which French campaigns are included in Ligue 1 Top Scorers?",
                        f"This French edition tracks 14 verified Ligue 1 seasons ({lmeta['era_en']}) alongside {club_boards} club boards ({pack_total} boards total), from {row_last[0]} through {row0[0]}, using official Transfermarkt totals.",
                    ),
                    (
                        "Who holds the highest single-season goal tally in our Ligue 1 pack?",
                        f"{peak['scorers']} leads the archive with {peak['goals']} goals for {peak['clubs']} in {peak['season']}, and {latest['scorers']} topped {latest['season']} with {latest['goals']} goals.",
                    ),
                    (
                        "Did Ligue 1's switch to 18 teams change Top 10 goal benchmarks?",
                        "Moving from 38 to 34 fixtures trimmed overall volume slightly, bringing slots #6–#10 down into the 11–14 goal zone where Monaco, Lens, and Marseille attackers cluster.",
                    ),
                    (
                        "Which clubs besides PSG supply repeat Ligue 1 Top 10 finishers?",
                        "Olympique Lyonnais, AS Monaco, Lille, Marseille, and Montpellier regularly deliver 15–25 goal forwards, making club-and-nationality hints crucial late in a board.",
                    ),
                ],
            }
            return en_map[league_slug]

        if gid == "this_and_that":
            en_map = {
                "premier-league": [
                    (
                        "How many English dual-criteria puzzles are in Premier League This & That?",
                        f"England's Football Grid edition packs {pack_total} verified intersections—starting with {row0[0]} plus {row0[1]} ({row0[2]} valid players including {row0[3]})—built from senior appearances since 1990.",
                    ),
                    (
                        "Do Premier League youth-academy or U21 games qualify on grid squares?",
                        f"No—only official senior competitive matches count. On intersections like {row1[0]} and {row1[1]}, players must have logged first-team minutes for both sides within your {lives_label}.",
                    ),
                    (
                        "Which English rivalry pairings offer the deepest player pools?",
                        f"London crossings (Chelsea, Arsenal, Tottenham) and Manchester-to-Merseyside switches regularly produce 6–15 valid answers, whereas {row2[0]} with {row2[1]} rewards recalling specialist squad players.",
                    ),
                    (
                        "Can I appeal a disputed Premier League Football Grid answer via VAR?",
                        f"Yes—tap Check VAR whenever a real-world loan spell or cup cameo is missing. For example, verified answers like {row_last[3]} already clear {row_last[0]} and {row_last[1]} instantly.",
                    ),
                ],
                "la-liga": [
                    (
                        "How many Spanish Football Grid boards are playable in La Liga This & That?",
                        f"Spain's grid archive holds {pack_total} dual-criteria challenges—featuring {row0[0]} paired with {row0[1]} ({row0[2]} verified solutions such as {row0[3]})—sourced from Transfermarkt.",
                    ),
                    (
                        "Do Castilla or Barça Atlètic reserve appearances count in La Liga grids?",
                        f"Never—only senior first-team fixtures qualify. When solving {row1[0]} alongside {row1[1]}, verify the footballer played official senior matches for both criteria before risking {lives_label}.",
                    ),
                    (
                        "Why do Argentine and Brazilian stars unlock so many Spanish intersections?",
                        f"Iberian clubs recruit heavily from South America, creating high-value bridges across Madrid, Catalonia, and Andalusia—like {row2[3]} clearing {row2[0]} and {row2[1]}.",
                    ),
                    (
                        "How does Check VAR work on La Liga This & That puzzles?",
                        f"If a legitimate Primera División or Copa del Rey spell is rejected, submit it to Check VAR for automated verification. Intersections like {row_last[0]} plus {row_last[1]} already accept {row_last[2]} players.",
                    ),
                ],
                "champions-league": [
                    (
                        "How broad is the European pool in Champions League This & That?",
                        f"This continental grid compiles {pack_total} elite cross-league boards—led by {row0[0]} and {row0[1]} ({row0[2]} qualifying stars including {row0[3]})—spanning Europe's top seven leagues.",
                    ),
                    (
                        "Do players need to have met in the Champions League to count on a club pair?",
                        f"No—any official senior spell at both listed European clubs since 1990 qualifies. For {row1[0]} and {row1[1]}, {row1[2]} players including {row1[3]} satisfy the intersection.",
                    ),
                    (
                        "Which multi-club European icons solve the toughest UCL grid squares?",
                        f"Continental travelers who crossed England, Spain, Italy, Germany, and France unlock rare pairings like {row2[0]} with {row2[1]} ({row2[3]}) while keeping your {lives_label} safe.",
                    ),
                    (
                        "How are Champions League winner badges verified on honour squares?",
                        f"Playmaker cross-checks Wikidata and Transfermarkt trophy records (1990–2026) so boards like {row_last[0]} plus {row_last[1]} accurately recognize every verified medalist.",
                    ),
                ],
                "europa-league": [
                    (
                        "How broad is the European pool in UEFA Europa League This & That?",
                        f"This continental grid compiles {pack_total} cross-league boards—led by {row0[0]} and {row0[1]} ({row0[2]} qualifying players including {row0[3]})—spanning Europe's top Europa League clubs.",
                    ),
                    (
                        "Do players need to have faced each other in the Europa League to count?",
                        f"No—any verified senior spell at both listed European clubs since 1990 qualifies. For {row1[0]} and {row1[1]}, {row1[2]} players including {row1[3]} satisfy the intersection.",
                    ),
                    (
                        "Which multi-club veterans unlock the toughest Europa League squares?",
                        f"Experienced continental travelers who crossed Spain, Italy, England, Germany, and Portugal solve rare pairings like {row2[0]} with {row2[1]} ({row2[3]}) while keeping your {lives_label} safe.",
                    ),
                    (
                        "How are criteria verified across UEFA Europa League This & That?",
                        f"Playmaker cross-checks Transfermarkt senior appearance and trophy logs (1990–2026) so boards like {row_last[0]} plus {row_last[1]} validate every eligible player accurately.",
                    ),
                ],
                "world-cup": [
                    (
                        "What intersections appear in World Cup This & That?",
                        f"The international pack gathers {pack_total} global football grids—opening with {row0[0]} and {row0[1]} ({row0[2]} verified answers including {row0[3]})—uniting World Cup nations and elite clubs.",
                    ),
                    (
                        "How are dual-nationality footballers assigned on World Cup grid boards?",
                        f"Transfermarkt's primary FIFA nationality determines every nation square. On {row1[0]} paired with {row1[1]}, {row1[2]} internationals such as {row1[3]} qualify under their senior FIFA flag.",
                    ),
                    (
                        "Do historic World Cup champions before 1990 count in this international grid?",
                        f"Cataloged legends and modern World Cup squads both appear where verified, letting stars like {row2[3]} clear {row2[0]} and {row2[1]} without costing any of your {lives_label}.",
                    ),
                    (
                        "Can I use Check VAR if a World Cup squad member is flagged as invalid?",
                        f"Yes—live Check VAR evaluates disputed international caps and club spells immediately, complementing the {row_last[2]} verified solutions already indexed for {row_last[0]} and {row_last[1]}.",
                    ),
                ],
                "serie-a": [
                    (
                        "How many Calcio intersections are in Serie A This & That?",
                        f"Italy's Football Grid edition delivers {pack_total} verified boards—headlined by {row0[0]} alongside {row0[1]} ({row0[2]} valid players such as {row0[3]})—drawn from senior Calcio records.",
                    ),
                    (
                        "Why do Serie A club pairs often have huge valid-player pools?",
                        f"Juventus, Inter, AC Milan, Roma, Lazio, and Napoli trade starters directly far more often than foreign rivals—for example, {row1[0]} and {row1[1]} share {row1[2]} players like {row1[3]}.",
                    ),
                    (
                        "Do short Italian loan spells count on Serie A This & That squares?",
                        f"If the player logged at least one official senior competitive appearance during the loan, yes—unlike Top Transfers, This & That counts verified senior appearances across {lives_label}.",
                    ),
                    (
                        "What is the best tactic for narrow Italian club-plus-nation squares?",
                        f"Think of Balkan, Argentine, and Brazilian Calcio specialists who spent a decade moving between northern and southern clubs, such as {row2[3]} ({row2[0]} / {row2[1]}).",
                    ),
                ],
                "bundesliga": [
                    (
                        "How many German football grids are playable in Bundesliga This & That?",
                        f"Germany's pack compiles {pack_total} verified dual-criteria boards—starting with {row0[0]} and {row0[1]} ({row0[2]} valid answers including {row0[3]})—grounded in Transfermarkt.",
                    ),
                    (
                        "Which intra-German club switches show up most on Bundesliga grids?",
                        f"Transfers linking Dortmund, Leipzig, Leverkusen, Gladbach, and Stuttgart directly to Bayern Munich anchor pools like {row1[0]} with {row1[1]} ({row1[2]} players, e.g., {row1[3]}).",
                    ),
                    (
                        "Do 2. Bundesliga or DFB-Pokal appearances count for German clubs?",
                        f"Yes—any official first-team match for the club since 1990 counts toward intersections such as {row2[0]} and {row2[1]} ({row2[3]}), preserving your {lives_label}.",
                    ),
                    (
                        "How do position hints help on rare Bundesliga grid intersections?",
                        f"Tapping a hint reveals whether a valid answer like {row_last[3]} ({row_last[0]} / {row_last[1]}) is a goalkeeper, defender, midfielder, or attacker without spoiling the name.",
                    ),
                ],
                "ligue-1": [
                    (
                        "How many French grid puzzles are in Ligue 1 This & That?",
                        f"France's grid archive features {pack_total} verified intersections—opening with {row0[0]} plus {row0[1]} ({row0[2]} valid solutions such as {row0[3]})—built from Transfermarkt.",
                    ),
                    (
                        "Which French club corridors produce the best Ligue 1 grid answers?",
                        f"Rivalries connecting PSG, Marseille, Lyon, Monaco, Lille, and Rennes generate surprising overlaps—for instance, {row1[0]} and {row1[1]} share {row1[2]} players including {row1[3]}.",
                    ),
                    (
                        "Why do Francophone African internationals shine in Ligue 1 grids?",
                        f"Moroccan, Senegalese, Ivorian, and Algerian stars frequently represent multiple French clubs, solving squares like {row2[0]} with {row2[1]} ({row2[3]}) within your {lives_label}.",
                    ),
                    (
                        "Are Coupe de France appearances counted on Ligue 1 This & That boards?",
                        f"Yes—official senior domestic cup and league outings since 1990 qualify, and Check VAR lets you appeal edge cases on boards like {row_last[0]} and {row_last[1]}.",
                    ),
                ],
            }
            return en_map[league_slug]

        if gid == "player_chain":
            en_map = {
                "premier-league": [
                    (
                        "How many English career paths are in Premier League Player Chain?",
                        f"This English pack contains {pack_total} verified career chains—featuring {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—each solvable via bridge players or an instant-win guess.",
                    ),
                    (
                        "How do bridge players unlock clues in Premier League Player Chain?",
                        f"Naming any footballer who matches all active clubs on screen advances the chain, exposing the target's nationality and position—crucial for spotting careers like {row2[0]} ({row2[1]}).",
                    ),
                    (
                        "When should I go for an instant-win guess on an English career chain?",
                        f"Once two distinct English clubs plus a Championship or continental stop narrow the pool—such as {row_last[3]}—fire a direct guess for {row_last[0]} before {lives_label} tighten.",
                    ),
                    (
                        "Do loan spells in England appear as steps in Premier League Player Chain?",
                        "Yes—verified senior competitive club spells (including productive Premier League or EFL loans) form valid chain nodes whenever the player logged official first-team minutes.",
                    ),
                ],
                "la-liga": [
                    (
                        "How many Spanish career puzzles are in La Liga Player Chain?",
                        f"Spain's career-path edition offers {pack_total} verified chains—anchored by {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—sourced from Transfermarkt club histories.",
                    ),
                    (
                        "Why are Sevilla, Valencia, and Villarreal pivotal clubs in Spanish chains?",
                        f"Dozens of Iberian and South American stars pass through Andalusia or Valencia before joining Madrid, Barcelona, or England, giving you safe bridge guesses on paths like {row2[0]} ({row2[3]}).",
                    ),
                    (
                        "How does the instant-win rule work in La Liga Player Chain?",
                        f"You never have to wait for the final club—as soon as the revealed badges plus nationality and position point to a target like {row_last[0]} ({row_last[1]}), enter them directly.",
                    ),
                    (
                        "Are Segunda División or reserve teams mixed into La Liga club chains?",
                        f"Reserve B-teams are excluded, while official senior top-flight and second-tier club spells count across your {lives_label} to keep every Spanish chain fair and verifiable.",
                    ),
                ],
                "champions-league": [
                    (
                        "How many European career paths are in Champions League Player Chain?",
                        f"This continental suite compiles {pack_total} verified chains—highlighting {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—across Europe's premier knockout clubs.",
                    ),
                    (
                        "What makes Champions League Player Chain harder than single-league packs?",
                        f"Targets cross borders between England, Spain, Italy, Germany, France, Portugal, and the Netherlands, so bridging early steps on paths like {row2[0]} ({row2[3]}) demands pan-European recall.",
                    ),
                    (
                        "How can Ajax, Benfica, and Porto clues accelerate your solve?",
                        f"When an elite developer club appears alongside a top-five league giant, pairing that bridge with the unlocked nationality flag quickly isolates stars like {row_last[0]} ({row_last[1]}).",
                    ),
                    (
                        "Does every Champions League Player Chain target have verified senior history?",
                        f"Yes—every club node and valid bridge pool is pre-compiled from Transfermarkt senior appearance records updated to June 2026, playable with {lives_label}.",
                    ),
                ],
                "europa-league": [
                    (
                        "How big is the UEFA Europa League Player Chain catalog?",
                        f"Thursday-night knockout specialists anchor {pack_total} career trails—led by {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—tracing badges across Europe's second-tier cup.",
                    ),
                    (
                        "Why do Europa League trails feel different from domestic league packs?",
                        f"Routes cross Iberian, Italian, German, Dutch, Portuguese, and English dressing rooms, rewarding recall of journeymen and loan spells like {row2[0]} ({row2[3]}).",
                    ),
                    (
                        "How do Sevilla, Ajax, Benfica, and Porto stops help crack a board?",
                        f"Spotting a classic talent-factory badge beside a major-league powerhouse lets you combine that link with the nationality reveal to pinpoint stars such as {row_last[0]} ({row_last[1]}).",
                    ),
                    (
                        "Are all club hops and bridge candidates checked against official logs?",
                        f"Every step and accepted bridge footballer comes directly from audited senior appearance archives through June 2026, with {lives_label} per puzzle.",
                    ),
                ],
                "world-cup": [
                    (
                        "How many international career paths are in World Cup Player Chain?",
                        f"The World Cup pack delivers {pack_total} verified star chains—including {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—spanning elite tournament regulars.",
                    ),
                    (
                        "How do nationality clues transform a World Cup Player Chain board?",
                        f"Because targets hail from World Cup nations across CONMEBOL, UEFA, CAF, and CONCACAF, unlocking the flag on step 2 narrows chains like {row2[0]} ({row2[1]}) down to a handful of candidates.",
                    ),
                    (
                        "Can South American or MLS clubs appear in World Cup Player Chain?",
                        f"Yes—career trajectories trace verified senior clubs worldwide, from Brazilian, Argentine, and Uruguayan giants to European heavyweights like {row_last[0]} ({row_last[3]}).",
                    ),
                    (
                        "What is the safest way to preserve lives on international career chains?",
                        f"Play famous multi-club bridge stars who wore the first two badges rather than guessing blindly, saving your {lives_label} until nationality and position clues align.",
                    ),
                ],
                "serie-a": [
                    (
                        "How many Calcio career puzzles are in Serie A Player Chain?",
                        f"Italy's edition packs {pack_total} verified career chains—featuring {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—built from Transfermarkt senior Italian records.",
                    ),
                    (
                        "Why do Serie A chains feature so many domestic club hops?",
                        f"Italian football's loan and co-ownership heritage moves stars rapidly across Udinese, Fiorentina, Roma, Inter, Milan, and Juventus, creating rich chains like {row2[0]} ({row2[3]}).",
                    ),
                    (
                        "How do you pick safe bridge players on early Serie A steps?",
                        f"Think of veteran Italian internationals and South American Calcio stalwarts who represented four or more Serie A clubs—they unlock clues for targets like {row_last[0]} ({row_last[1]}).",
                    ),
                    (
                        "Can you win a Serie A Player Chain board on step 2?",
                        f"Yes—if two distinctive Italian clubs plus the unlocked position reveal the Mystery Player immediately, submit an instant-win guess and keep your {lives_label} untouched.",
                    ),
                ],
                "bundesliga": [
                    (
                        "How many German career paths are in Bundesliga Player Chain?",
                        f"Germany's pack features {pack_total} verified chains—opening with {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—grounded in Transfermarkt senior records.",
                    ),
                    (
                        "How does the Bundesliga talent pipeline shape Player Chain clues?",
                        f"Mid-table developers like Mainz, Freiburg, Hoffenheim, and Gladbach feed directly into Bayern, Dortmund, Leipzig, and Leverkusen, making paths like {row2[0]} ({row2[3]}) recognizable fast.",
                    ),
                    (
                        "Which non-German nationalities appear most often in Bundesliga chains?",
                        f"Austrian, Swiss, French, Dutch, and Polish internationals form huge Bundesliga bridge pools, helping you narrow targets like {row_last[0]} ({row_last[1]}) inside {lives_label}.",
                    ),
                    (
                        "Are Red Bull Salzburg and Austrian Bundesliga stops included?",
                        "Whenever a Bundesliga star logged verified senior matches in Austria or Switzerland before moving to Germany, those clubs can appear as authentic career nodes.",
                    ),
                ],
                "ligue-1": [
                    (
                        "How many French career puzzles are in Ligue 1 Player Chain?",
                        f"France's pack compiles {pack_total} verified chains—headlined by {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—using Transfermarkt career logs.",
                    ),
                    (
                        "How do Ligue 1 academy pipelines help you solve early chain steps?",
                        f"Clubs like Lyon, Rennes, Monaco, Lille, and PSG export across Europe; pairing a French starter club with a Premier League or Serie A badge quickly exposes {row2[0]} ({row2[3]}).",
                    ),
                    (
                        "What bridge players work best in Ligue 1 Player Chain?",
                        f"Experienced French midfielders, full-backs, and African internationals who played for multiple Ligue 1 rivals safely advance the board toward {row_last[0]} ({row_last[1]}).",
                    ),
                    (
                        "Does Ligue 1 Player Chain track progress separately from the daily mode?",
                        f"Yes—all {pack_total} French career chains save locally in your browser with {lives_label} per puzzle without affecting your global daily Playmaker streak.",
                    ),
                ],
                "brasileirao": [
                    (
                        "How many Brazilian career paths are in Brasileirão Player Chain?",
                        f"The Brasileirão pack includes {pack_total} verified career chains—opening with {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—built from Transfermarkt senior club histories.",
                    ),
                    (
                        "Which Brazilian-to-Europe corridors appear most in Brasileirão chains?",
                        f"Steps frequently bridge Santos, Flamengo, Palmeiras, São Paulo, and Internacional into La Liga, Premier League, and Serie A, helping you pinpoint paths like {row2[0]} ({row2[3]}).",
                    ),
                    (
                        "What bridge players work best on early Brasileirão Player Chain turns?",
                        f"Name well-traveled Brazilian internationals who played across multiple Série A rivals to unlock nationality and position clues safely inside {lives_label}.",
                    ),
                    (
                        "Can I guess the Brasileirão Mystery Player early without finishing every step?",
                        "Yes—the moment the revealed club sequence and position confirm one unmistakable career, submit a direct Mystery Player guess for an instant win.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "How many South American career trails are in Copa Libertadores Player Chain?",
                        f"This continental pack features {pack_total} verified chains—headlined by {row0[0]} ({row0[1]}: {row0[3]}) and {row1[0]} ({row1[3]})—sourced from Transfermarkt senior records.",
                    ),
                    (
                        "How do CONMEBOL academies help decode Copa Libertadores chains?",
                        f"Spotting River Plate, Boca Juniors, Flamengo, Palmeiras, or Santos alongside a European destination quickly narrows targets like {row2[0]} ({row2[3]}).",
                    ),
                    (
                        "Which nationalities dominate Copa Libertadores Player Chain targets?",
                        f"Brazilian, Argentine, Uruguayan, and Colombian internationals anchor the pool, making multi-club CONMEBOL stars ideal bridges within {lives_label}.",
                    ),
                    (
                        "Does Copa Libertadores Player Chain track progress independently of daily mode?",
                        f"Yes—all {pack_total} South American chains save locally in your browser with zero sign-up and never disturb your daily Playmaker streak.",
                    ),
                ],
            }
            return en_map[league_slug]

        # linem_up
        en_map = {
            "premier-league": [
                (
                    "How many classic English fixtures are in Premier League Lin'em Up?",
                    f"This pack compiles {pack_total} verified Premier League classics—including {sample_match} and {row1[1]} ({row1[2]})—with official starting XIs and formations.",
                ),
                (
                    "Which iconic Premier League rivalries headline the lineup archive?",
                    f"You will face North London derbies, Manchester derbies, Liverpool vs Manchester City title showdowns, and Chelsea vs Arsenal classics spanning {row_last[0]} to {row0[0]}.",
                ),
                (
                    "How do Premier League squad numbers help identify hidden starters?",
                    "English clubs assign fixed season-long numbers; pairing a #1 goalkeeper or #2/#3 full-back with their pitch coordinate and flag narrows candidates rapidly.",
                ),
                (
                    "Are late substitutes included on Premier League Lin'em Up pitch boards?",
                    f"No—only the 22 official kick-off starters appear on the tactical pitch, with 6 key starters hidden for you to deduce across {lives_label}.",
                ),
            ],
            "la-liga": [
                (
                    "How many Spanish fixtures are playable in La Liga Lin'em Up?",
                    f"Spain's lineup archive features {pack_total} verified La Liga classics—such as {sample_match} and {row1[1]} ({row1[2]})—with official Transfermarkt formations.",
                ),
                (
                    "Why does La Liga's 1–25 shirt number rule make lineup deduction sharper?",
                    "RFEF rules restrict senior squad members to numbers 1–25 and goalkeepers strictly to 1, 13, or 25—any number above 25 immediately flags a youth-academy call-up.",
                ),
                (
                    "Which marquee Spanish clashes dominate La Liga Lin'em Up?",
                    f"El Clásico battles between Real Madrid and Barcelona, Derbi Madrileño clashes with Atlético, and Andalusian or Basque derbies anchor the pack ({row_last[0]}–{row0[0]}).",
                ),
                (
                    "How can visible teammates reveal the exact season of a La Liga match?",
                    f"Spotting a single-season signing or a specific goalkeeper-and-centre-back pairing locks in the campaign immediately before you spend any of your {lives_label}.",
                ),
            ],
            "champions-league": [
                (
                    "How deep is the UEFA Champions League Lin'em Up match archive?",
                    f"This is Playmaker's largest tactical pack with {pack_total} verified European classics—including {sample_match} and {row1[1]} ({row1[2]}).",
                ),
                (
                    "Do Champions League Lin'em Up boards span multiple decades?",
                    f"Yes—historic finals, semi-final comebacks, and modern knockout thrillers from {row_last[0]} through {row0[0]} test cross-era European squad memory.",
                ),
                (
                    "What is the best clue when both Champions League clubs use 4-3-3?",
                    "Cross-reference each hidden player's nationality flag with the match year and shirt number—a Brazilian #12 full-back or Croatian #10 midfielder leaves only one answer.",
                ),
                (
                    "Are extra-time substitutions ever hidden in Champions League finals?",
                    f"Never—every puzzle uses the official starting XI from kick-off, giving you 16 visible teammates to triangulate the 6 missing starters within {lives_label}.",
                ),
            ],
            "europa-league": [
                (
                    "How many UEFA Europa League matches are playable in this Lin'em Up pack?",
                    f"This curated Thursday-night archive features {pack_total} verified Europa League finals and knockout classics—including {sample_match} and {row1[1]} ({row1[2]})—with official starting XIs.",
                ),
                (
                    "Which iconic UEFA Europa League Finals appear in the lineup pack?",
                    f"Relive Bilbao 2025, Dublin 2024, Budapest 2023, Seville 2022, Gdańsk 2021, Cologne 2020, Baku 2019, Lyon 2018, Stockholm 2017, Basel 2016, and Turin 2014 ({row_last[0]}–{row0[0]}).",
                ),
                (
                    "How do Sevilla, Atalanta, and Eintracht Frankfurt shapes help solve boards?",
                    "Europa League champions frequently deploy back-three wing-back systems (3-4-2-1) or classic 4-2-3-1 double pivots—matching each slot's zone with its nationality flag isolates hidden stars fast.",
                ),
                (
                    "Do penalty-shootout substitutes appear on Europa League Final pitch boards?",
                    f"No—every Europa League Lin'em Up puzzle locks to the 22 kick-off starters, hiding one defender, one midfielder, and one forward per side across {lives_label}.",
                ),
            ],
            "world-cup": [
                (
                    "Which historic tournaments are featured in World Cup Lin'em Up?",
                    f"This curated international pack covers {pack_total} iconic knockout matches from 2006 to 2022, including {sample_match} at {row0[4]} and {row1[2]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "How many FIFA World Cup Finals are playable in World Cup Lin'em Up?",
                    "Five complete World Cup Finals—Berlin 2006, Johannesburg 2010, Rio de Janeiro 2014, Moscow 2018, and Lusail 2022—sit alongside legendary semi-final and quarter-final thrillers.",
                ),
                (
                    "How do FIFA tournament squad numbers help crack World Cup lineups?",
                    "Because FIFA mandates compact 1–23 (or 1–26 in 2022) tournament lists, classic #1 keepers, #9 strikers, and #10 creators map tightly to their tactical pitch positions.",
                ),
                (
                    "Do World Cup Lin'em Up lineups reflect extra-time or penalty-shootout XIs?",
                    f"No—every board shows the verified starting XI at kick-off, so focus on the players who walked out for the anthems when spending your {lives_label}.",
                ),
            ],
            "serie-a": [
                (
                    "How many Italian classics are included in Serie A Lin'em Up?",
                    f"Calcio's lineup collection spans {pack_total} verified Serie A matches—featuring {sample_match} and {row1[1]} ({row1[2]})—sourced from Transfermarkt match sheets.",
                ),
                (
                    "Which famous Italian derbies appear in Serie A Lin'em Up?",
                    f"Expect Derby della Madonnina (Inter vs AC Milan), Derby d'Italia (Juventus vs Inter), Derby della Capitale (Roma vs Lazio), and Napoli Scudetto clashes ({row_last[0]}–{row0[0]}).",
                ),
                (
                    "How do Italian 3-5-2 formations change how you read hidden slots?",
                    "Wing-backs sit wider than traditional full-backs and often wear unconventional numbers (like 2, 11, 19, or 32), so check their side of the pitch and flag together.",
                ),
                (
                    "Why are high shirt numbers common in Serie A Lin'em Up boards?",
                    "Unlike La Liga, Serie A permits numbers 1–99 for first-team stars—recognizing signature numbers like #77, #88, or #99 can unlock a hidden starter on sight.",
                ),
            ],
            "bundesliga": [
                (
                    "How many German matches are playable in Bundesliga Lin'em Up?",
                    f"The Bundesliga pack brings {pack_total} verified German fixtures—including {sample_match} and {row1[1]} ({row1[2]})—with official starting formations.",
                ),
                (
                    "Which signature German rivalries anchor Bundesliga Lin'em Up?",
                    "Der Klassiker (Bayern Munich vs Borussia Dortmund), Revierderby showdowns, and top-of-the-table clashes featuring Bayer Leverkusen and RB Leipzig headline the archive.",
                ),
                (
                    "How do Bundesliga 4-2-3-1 shapes guide your hidden-player deductions?",
                    "Lock in the double-pivot midfielders (#6 and #8) and the #9 striker first; once the central spine is clear, the wide wingers and full-backs fall into place.",
                ),
                (
                    "What makes nationality flags especially useful in German lineup puzzles?",
                    "Bundesliga XIs mix German internationals with distinct French, Austrian, Dutch, and Swiss contingents—one flag plus a shirt number often isolates a single player.",
                ),
            ],
            "ligue-1": [
                (
                    "How many French classics are in Ligue 1 Lin'em Up?",
                    f"France's tactical pack archives {pack_total} verified Ligue 1 fixtures—including {sample_match} and {row1[1]} ({row1[2]})—built from official Transfermarkt lineups.",
                ),
                (
                    "Which French rivalries headline Ligue 1 Lin'em Up?",
                    f"Le Classique (PSG vs Marseille), Choc des Olympiques (Lyon vs Marseille), and title-deciding clashes with AS Monaco and Lille span {row_last[0]} to {row0[0]}.",
                ),
                (
                    "Why do Ligue 1 lineups often feature teenagers with numbers above 30?",
                    "French academies promote homegrown talents straight into starting XIs wearing numbers like #33, #35, or #87, which immediately narrows your search to young club graduates.",
                ),
                (
                    "How do Francophone and African flags help solve Ligue 1 boards?",
                    f"Ligue 1 rosters showcase Moroccan, Senegalese, Ivorian, Brazilian, and Portuguese stars alongside French internationals—cross-checking flags with formation zones saves {lives_label}.",
                ),
            ],
        }
        return en_map[league_slug]

    # Spanish FAQs — 100% native Spanish, competition-grounded, zero boilerplate templates
    if gid == "club_connect":
        es_map = {
            "premier-league": [
                (
                    "¿Qué clubes ingleses aparecen en Conexión de Clubes de la Premier League?",
                    f"El paquete inglés reúne {pack_total} clubes —desde {row0[0]}, {row1[0]} y {row2[0]} hasta proyectos ambiciosos como {row_last[0]}—, cada uno con cinco fichajes definitivos verificados en Transfermarkt.",
                ),
                (
                    "¿Cómo se muestran los traspasos en libras de la Premier League?",
                    f"Cada operación anunciada en libras esterlinas se convierte a euros (€) verificados de Transfermarkt. Por ejemplo, el tablero de {row0[0]} va desde {row0[1]} hasta {row0[2]} ({row0[3]}).",
                ),
                (
                    "¿Por qué equipos de media tabla inglesa parecen gastar como el Big Six?",
                    f"Los ingresos televisivos de Inglaterra permiten a clubes como {row2[0]} o {row_last[0]} pagar entre €30M y €60M, así que conviene revisar el club de procedencia de la pista #1 antes de agotar tus {lives_label}.",
                ),
                (
                    "¿Cuál es la mejor pista para detectar un club inglés antes de la carta #3?",
                    f"Cruza el año de llegada y la liga de origen en la pista #1: los ascensos del Championship y los fichajes desde Brighton o Southampton distinguen rápido a {row0[0]} frente a {row1[0]}.",
                ),
            ],
            "la-liga": [
                (
                    "¿Qué equipos españoles integran Conexión de Clubes de LaLiga?",
                    f"La edición española incluye {pack_total} clubes —encabezados por {row0[0]}, {row1[0]} y {row2[0]} junto a históricos como {row_last[0]}— con traspasos permanentes de Transfermarkt.",
                ),
                (
                    "¿Cuentan las cláusulas de rescisión españolas en las cartas de pistas?",
                    f"Sí: tanto acuerdos negociados como cláusulas depositadas figuran en euros (€) verificados. En {row0[0]}, las pistas abarcan desde {row0[1]} hasta {row0[2]} ({row0[3]}).",
                ),
                (
                    "¿Cómo diferenciar tableros de Sevilla, Villarreal y Real Sociedad?",
                    f"Observa el perfil de fichajes entre €10M y €25M en las pistas #1 y #2: llegadas desde Francia, Portugal o Sudamérica separan claramente a los clubes europeos españoles con tus {lives_label}.",
                ),
                (
                    "¿Por qué algunas compras definitivas en LaLiga muestran un año posterior al debut?",
                    "Transfermarkt registra la cifra definitiva en la campaña en que se ejecuta la opción u obligación de compra, lo que explica el desfase en jugadores llegados primero cedidos.",
                ),
            ],
            "champions-league": [
                (
                    "¿Qué alcance europeo tiene Conexión de Clubes de la Champions League?",
                    f"Este paquete continental abarca {pack_total} habituales de la UEFA Champions League repartidos en siete ligas europeas, incluidos {row0[0]}, {row1[0]} y {row2[0]}.",
                ),
                (
                    "¿Qué diferencia de precios aparece en los tableros de Champions League?",
                    f"Al combinar superpotencias con grandes formadores, el rango es enorme: {row0[0]} cubre desde {row0[1]} hasta {row0[2]} ({row0[3]}), mientras {row_last[0]} refleja otro escalón financiero.",
                ),
                (
                    "¿Cómo ayudan los fichajes internos a identificar un gigante europeo?",
                    "Cuando la pista #1 revela un traspaso de €12M a €25M desde un rival de Alemania, Italia o Francia, descartas de golpe a decenas de clubes y apuntas directo al líder de esa liga.",
                ),
                (
                    "¿Puede repetirse un mismo futbolista como pista en dos clubes de Champions?",
                    f"Sí: las estrellas que cambiaron entre potencias europeas figuran en varios historiales definitivos, por lo que conviene leer todas las cartas abiertas dentro de tus {lives_label}.",
                ),
            ],
            "europa-league": [
                (
                    "¿Qué alcance europeo tiene Conexión de Clubes de la UEFA Europa League?",
                    f"Este paquete continental reúne {pack_total} habituales de la UEFA Europa League repartidos por España, Italia, Alemania, Inglaterra, Francia, Portugal y Países Bajos, incluidos {row0[0]}, {row1[0]} y {row2[0]}.",
                ),
                (
                    "¿Qué rango de traspasos aparece en los tableros de Europa League?",
                    f"Al combinar clubes de grandes ligas con especialistas en detección de talento, el abanico es amplio: {row0[0]} abarca desde {row0[1]} hasta {row0[2]} ({row0[3]}), mientras {row_last[0]} marca otro perfil económico.",
                ),
                (
                    "¿Cómo ayudan los fichajes puente a descubrir un club de Europa League?",
                    "Cuando la pista #1 muestra una llegada de €8M a €20M desde un rival doméstico o un club exportador, cruzar la liga de origen con el año acota rápido entre Sevilla, Villarreal, Roma o Eintracht Frankfurt.",
                ),
                (
                    "¿Puede repetirse un futbolista como pista en varios clubes de Europa League?",
                    f"Sí: los traspasos definitivos entre aspirantes europeos hacen que un mismo jugador figure en varios historiales, así que combina todas las pistas antes de agotar tus {lives_label}.",
                ),
            ],
            "serie-a": [
                (
                    "¿Qué equipos italianos forman parte de Conexión de Clubes de la Serie A?",
                    f"El paquete del Calcio reúne {pack_total} clubes verificados —entre ellos {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}— con cinco fichajes permanentes de Transfermarkt.",
                ),
                (
                    "¿Cómo refleja la Serie A las cesiones con obligación de compra?",
                    f"Solo entran traspasos definitivos en euros (€), asignados al año de compra efectiva. El tablero de {row0[0]} abarca desde {row0[1]} hasta {row0[2]} ({row0[3]}).",
                ),
                (
                    "¿Qué delata a Juventus, Inter, AC Milan y Napoli en la pista #1?",
                    "Los movimientos internos desde Sassuolo, Udinese, Genoa o Empoli son constantes en Italia; cruza el club vendedor con el año para distinguir a los gigantes del norte frente a Napoli o Roma.",
                ),
                (
                    "¿Por qué conocer fichajes balcánicos y sudamericanos ayuda tanto en Serie A?",
                    f"Las direcciones deportivas italianas fichan con frecuencia en Argentina, Brasil, Croacia y Serbia por €10M–€25M, ofreciendo una huella clarísima antes de gastar tus {lives_label}.",
                ),
            ],
            "bundesliga": [
                (
                    "¿Qué clubes alemanes incluye Conexión de Clubes de la Bundesliga?",
                    f"La edición alemana cubre {pack_total} clubes —desde {row0[0]}, {row1[0]} y {row2[0]} hasta {row_last[0]}— basados exclusivamente en fichajes definitivos de Transfermarkt.",
                ),
                (
                    "¿Cómo influye la regla 50+1 en los importes de la Bundesliga?",
                    f"Salvo el Bayern Munich, los clubes alemanes mantienen techos contenidos: {row0[0]} va de {row0[1]} a {row0[2]} ({row0[3]}), con escalones muy ordenados entre cartas.",
                ),
                (
                    "¿Cómo detectar a RB Leipzig o Borussia Dortmund desde la primera carta?",
                    "Los fichajes procedentes de Salzburgo apuntan directo al Leipzig, mientras que promesas francesas, inglesas o nórdicas menores de 21 años suelen delatar al Dortmund o Leverkusen.",
                ),
                (
                    "¿Son frecuentes los traspasos internos alemanes en este paquete?",
                    f"Muy frecuentes: jugadores de Hoffenheim, Friburgo, Stuttgart o Gladbach dan el salto a los aspirantes alemanes al título y permiten resolver el club con {lives_label}.",
                ),
            ],
            "ligue-1": [
                (
                    "¿Qué clubes franceses aparecen en Conexión de Clubes de la Ligue 1?",
                    f"El paquete francés reúne {pack_total} clubes —como {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}— con cinco incorporaciones definitivas verificadas en Transfermarkt.",
                ),
                (
                    "¿Qué brecha económica separa al PSG del resto de la Ligue 1?",
                    f"El Paris Saint-Germain se mueve en cifras globales de €60M a €222M, mientras {row0[0]} oscila entre {row0[1]} y {row0[2]} ({row0[3]}), facilitando descartar a París al instante.",
                ),
                (
                    "¿De qué ligas fichan más Mónaco, Marsella, Lyon y Lille?",
                    "Los clubes franceses reclutan con fuerza en Bélgica, Portugal, Ligue 2 y Sudamérica, por lo que el club vendedor de la pista #1 suele señalar al comprador francés.",
                ),
                (
                    "¿Aparecen agentes libres o canteranos en Conexión de Clubes de Ligue 1?",
                    f"No: las cinco cartas corresponden a traspasos pagados en euros (€) verificados, ofreciendo cinco referencias exactas de precio y año dentro de tus {lives_label}.",
                ),
            ],
            "brasileirao": [
                (
                    "¿Qué clubes brasileños aparecen en Conexión de Clubes del Brasileirão?",
                    f"El paquete reúne {pack_total} grandes compradores de Brasil —Flamengo, Palmeiras y Botafogo— con cinco incorporaciones definitivas verificadas en euros (€) por club.",
                ),
                (
                    "¿Cómo se muestran los fichajes brasileños que se anunciaron en reales?",
                    f"Transfermarkt convierte cada operación permanente a euros (€) verificados; por ejemplo, la escalera de {row0[0]} incluye a {row0[2]} procedente de {row0[3]}.",
                ),
                (
                    "¿Cómo distinguir entre Flamengo, Palmeiras y Botafogo desde la pista #1?",
                    f"Cruza el club vendedor y el año de llegada: las repatriaciones desde Europa y las inversiones SAF 2024–2026 separan a {row0[0]} de {row1[0]} dentro de tus {lives_label}.",
                ),
                (
                    "¿Entran cesiones o agentes libres en Conexión de Clubes del Brasileirão?",
                    "No: solo figuran compras definitivas pagadas y verificadas en Transfermarkt, ofreciendo cinco referencias reales de precio y temporada.",
                ),
            ],
            "copa-libertadores": [
                (
                    "¿Qué clubes sudamericanos protagonizan Conexión de Clubes de la Libertadores?",
                    f"El archivo continental incluye {pack_total} clubes compradores —Flamengo, Palmeiras, Botafogo y River Plate— con cinco fichajes definitivos verificados en euros (€).",
                ),
                (
                    "¿Cómo diferenciar a River Plate de los clubes brasileños en las primeras pistas?",
                    f"Las compras de €20M a €42M apuntan a clubes brasileños como {row0[0]} ({row0[2]}), mientras River Plate concentra sus pistas en torno a €8M–€13M.",
                ),
                (
                    "¿Qué ligas proveedoras se repiten más en el paquete de Copa Libertadores?",
                    f"Clubes de Brasil, Argentina, Colombia, Uruguay y las cinco grandes ligas europeas nutren las tarjetas, ayudándote a acertar antes de gastar tus {lives_label}.",
                ),
                (
                    "¿El progreso de Copa Libertadores afecta a la racha diaria de Playmaker?",
                    "No: cada tablero sudamericano se guarda localmente en tu navegador sin registro y corre independiente del modo diario global.",
                ),
            ],
        }
        return es_map[league_slug]

    if gid == "top_transfers":
        es_map = {
            "premier-league": [
                (
                    "¿Cuántos clubes ingleses tienen tablero en Top Fichajes de la Premier League?",
                    f"Dispones de {pack_total} historiales ingleses —incluidos {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}— con los 10 fichajes definitivos más caros de cada club en euros (€).",
                ),
                (
                    "¿Qué fichaje encabeza la referencia de la Premier League en Playmaker?",
                    f"{top_tr['player_name']} lidera los registros ingleses con {top_tr['fee_str']} ({top_tr['to_club']}, {top_tr['year']}), acompañado por récords como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿Por qué los precios ingleses aparecen en euros y sin cesiones?",
                    "Transfermarkt unifica cada compra en euros (€) según el tipo de cambio histórico y excluye préstamos temporales para comparar clubes con el mismo criterio.",
                ),
                (
                    "¿Cómo ordenar fichajes muy parejos entre €55M y €75M en Chelsea o City?",
                    f"Asegura primero los récords por encima de €90M y utiliza el año de llegada y el club vendedor para distinguir defensas, arqueros y extremos sin agotar tus {lives_label}.",
                ),
            ],
            "la-liga": [
                (
                    "¿Qué clubes españoles aparecen en Top Fichajes de LaLiga?",
                    f"Esta colección española abarca {pack_total} clubes —como {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}— ordenando sus 10 incorporaciones permanentes más caras.",
                ),
                (
                    "¿Cuál es el traspaso récord verificado en el archivo de LaLiga?",
                    f"{top_tr['player_name']} marca la referencia española con {top_tr['fee_str']} para {top_tr['to_club']} ({top_tr['year']}), seguido por operaciones como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿Cómo se registran las cláusulas de rescisión y compras diferidas en España?",
                    "Todas las cifras corresponden al importe fijo permanente en euros (€) en Transfermarkt; las cesiones puras quedan fuera y las compras obligatorias figuran en su año efectivo.",
                ),
                (
                    "¿Por qué los tableros de Sevilla, Valencia o Villarreal exigen más memoria?",
                    f"Fuera de Barcelona, Real Madrid y Atlético Madrid, los récords españoles se concentran entre €15M y €35M, premiando recordar plantillas de Europa League con {lives_label}.",
                ),
            ],
            "champions-league": [
                (
                    "¿Cuántos clubes europeos reúne Top Fichajes de la Champions League?",
                    f"El paquete continental incluye {pack_total} gigantes de la UEFA Champions League de siete países, encabezados por {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}.",
                ),
                (
                    "¿Qué operación ostenta el récord absoluto en Champions League?",
                    f"{top_tr['player_name']} fija el techo europeo con {top_tr['fee_str']} rumbo a {top_tr['to_club']} ({top_tr['year']}), por delante de compras como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿Puede aparecer una estrella en los Top 10 de varios clubes de Champions?",
                    "Sí: traspasos múltiples como los de Neymar, Cristiano Ronaldo, Lukaku o Dembélé ocupan puestos de honor en más de un gigante europeo.",
                ),
                (
                    "¿Qué cambia al pasar del PSG o Real Madrid a Benfica o Ajax?",
                    "Ajusta el rango de precio al club: los equipos portugueses y neerlandeses fijan sus récords cerca de €20M–€35M, muy lejos de los €100M+ ingleses o españoles.",
                ),
            ],
            "europa-league": [
                (
                    "¿Cuántos clubes europeos reúne Top Fichajes de la UEFA Europa League?",
                    f"El paquete continental incluye {pack_total} clubes verificados de la UEFA Europa League de las grandes ligas europeas, encabezados por {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}.",
                ),
                (
                    "¿Qué operación lidera los fichajes rastreados en la Europa League?",
                    f"{top_tr['player_name']} marca el techo rastreado con {top_tr['fee_str']} rumbo a {top_tr['to_club']} ({top_tr['year']}), junto a fichajes destacados como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿Se incluyen cesiones en Top Fichajes de la UEFA Europa League?",
                    "No: solo computan traspasos definitivos verificados en euros (€) según Transfermarkt, excluyendo cesiones temporales y agentes libres.",
                ),
                (
                    "¿Cómo ajustar tu estrategia entre Sevilla, Roma y Ajax?",
                    "Observa el techo inversor de cada entidad: muchos clubes especialistas de Europa League concentran su top 10 entre €15M y €35M, por lo que el año del fichaje resulta decisivo.",
                ),
            ],
            "world-cup": [
                (
                    "¿En qué se diferencia Top Fichajes del Mundial de los tableros de clubes?",
                    f"Aquí compites con {pack_total} selecciones mundialistas —como {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}— adivinando los 10 traspasos definitivos más caros de futbolistas de cada país.",
                ),
                (
                    "¿Qué selección campeona del mundo lidera el ranking histórico de traspasos?",
                    f"{row0[0]} encabeza nuestro archivo internacional gracias a {row0[1]} ({row0[3]}, {row0[2]}, {row0[4]}), mientras {row1[0]} tiene como techo a {row1[1]} ({row1[3]}, {row1[4]}).",
                ),
                (
                    "¿Debe haber jugado un Mundial un futbolista para entrar en el Top 10 de su país?",
                    "No: basta con que el futbolista tenga esa nacionalidad deportiva y haya protagonizado un traspaso permanente de club en euros (€) verificado en Transfermarkt.",
                ),
                (
                    "¿Cómo acertar selecciones mundialistas menos habituales sin perder vidas?",
                    "Repasa ventas recientes hacia la Premier League, Serie A y Arabia Saudí: en selecciones fuera de las ocho campeonas, un traspaso de €25M a €50M suele entrar al Top 10.",
                ),
            ],
            "serie-a": [
                (
                    "¿Cuántos clubes italianos incluye Top Fichajes de la Serie A?",
                    f"El archivo italiano reúne {pack_total} clubes —destacando {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}— con sus 10 compras permanentes récord en euros (€).",
                ),
                (
                    "¿Qué jugador encabeza el historial de fichajes de la Serie A?",
                    f"{top_tr['player_name']} marca el techo italiano con {top_tr['fee_str']} para {top_tr['to_club']} ({top_tr['year']}), acompañado por récords como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿Cómo cuentan las cesiones italianas con compra obligatoria?",
                    "Las cesiones sin compra no entran; cuando existe obligación definitiva, Transfermarkt registra el coste permanente completo en euros (€) en la temporada en que se ejecuta.",
                ),
                (
                    "¿Por qué siguen apareciendo estrellas de finales de los 90 en Serie A?",
                    "La época dorada del Calcio dejó fichajes históricos en Juventus, Inter, Lazio, Roma y Parma que todavía conservan plazas en sus Top 10 históricos.",
                ),
            ],
            "bundesliga": [
                (
                    "¿Cuántos clubes alemanes participan en Top Fichajes de la Bundesliga?",
                    f"Esta colección alemana ofrece {pack_total} clubes —entre ellos {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}— con 10 fichajes definitivos verificados por club.",
                ),
                (
                    "¿Cuál es la compra más cara en el archivo de la Bundesliga?",
                    f"{top_tr['player_name']} lidera Alemania con {top_tr['fee_str']} para {top_tr['to_club']} ({top_tr['year']}), seguido por récords de club como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿Por qué los récords alemanes fuera del Bayern son más moderados?",
                    "La regla 50+1 frena el endeudamiento en Alemania, por lo que Dortmund, Leipzig, Leverkusen y Wolfsburgo rara vez superan los €35M–€45M por un solo jugador.",
                ),
                (
                    "¿Qué posiciones predominan en los Top 10 de clubes de la Bundesliga?",
                    "Delanteros móviles, mediapuntas de presión y centrales con salida fichados desde Ligue 1, Salzburgo o rivales alemanes copan la mayoría de los puestos.",
                ),
            ],
            "ligue-1": [
                (
                    "¿Qué clubes franceses incluye Top Fichajes de la Ligue 1?",
                    f"El paquete francés abarca {pack_total} clubes —como {row0[0]}, {row1[0]}, {row2[0]} y {row_last[0]}— con sus 10 fichajes permanentes récord en euros (€).",
                ),
                (
                    "¿Qué traspaso encabeza la tabla histórica de la Ligue 1?",
                    f"{top_tr['player_name']} domina Francia con {top_tr['fee_str']} para {top_tr['to_club']} ({top_tr['year']}), junto a récords locales como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿Cómo pesa el mercado de 2013 en el tablero del AS Monaco?",
                    "El regreso del Mónaco en 2013 sumó a Falcao, James Rodríguez y João Moutinho, formando un bloque clave junto a sus fichajes jóvenes más recientes de €20M–€35M.",
                ),
                (
                    "¿Qué perfiles dominan los Top 10 de Marsella, Lyon, Rennes y Lille?",
                    "Delanteros y extremos de €18M a €35M procedentes de Italia, Portugal, Brasil y Bélgica suelen completar los diez primeros puestos fuera del PSG.",
                ),
            ],
            "brasileirao": [
                (
                    "¿Qué clubes brasileños tienen tablero en Top Fichajes del Brasileirão?",
                    f"Dispones de {pack_total} tableros brasileños —Flamengo, Palmeiras y Botafogo— con las 10 compras definitivas más caras de cada club en euros (€).",
                ),
                (
                    "¿Qué fichaje lidera el archivo verificado del Brasileirão en Playmaker?",
                    f"{top_tr['player_name']} marca el techo brasileño con {top_tr['fee_str']} para {top_tr['to_club']} ({top_tr['year']}), junto a fichajes clave como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿Se incluyen préstamos o regresos libres en Top Fichajes del Brasileirão?",
                    "No: Transfermarkt computa únicamente traspasos permanentes verificados en euros (€) y excluye cesiones temporales y agentes libres.",
                ),
                (
                    "¿Cómo acertar los puestos bajos de Flamengo, Palmeiras y Botafogo?",
                    f"Asegura primero los fichajes récord de más de €20M y apóyate en el año de llegada y el club de origen para ordenar el rango de €10M–€18M con {lives_label}.",
                ),
            ],
            "copa-libertadores": [
                (
                    "¿Cuántos clubes sudamericanos incluye Top Fichajes de la Copa Libertadores?",
                    f"El paquete continental abarca {pack_total} clubes de la Libertadores —Flamengo, Palmeiras, Botafogo y River Plate— con sus 10 fichajes permanentes récord en euros (€).",
                ),
                (
                    "¿Cuál es la compra más cara verificada en la Copa Libertadores?",
                    f"{top_tr['player_name']} encabeza el archivo CONMEBOL con {top_tr['fee_str']} para {top_tr['to_club']} ({top_tr['year']}), seguido por operaciones como {row1[1]} ({row1[3]}, {row1[0]}).",
                ),
                (
                    "¿En qué se diferencia el tablero de River Plate del de los clubes brasileños?",
                    "Mientras Flamengo, Palmeiras y Botafogo alcanzan €23M–€42M en sus compras estrella, River Plate concentra su Top 10 entre €7M y €13M con figuras argentinas y colombianas.",
                ),
                (
                    "¿Puedo jugar Top Fichajes de la Libertadores sin afectar mi racha diaria?",
                    f"Sí: los {pack_total} tableros continentales se juegan gratis con {lives_label} y guardan tu avance de forma local en el navegador.",
                ),
            ],
        }
        return es_map[league_slug]

    if gid == "top_scorers":
        club_boards = max(0, pack_total - 14)
        es_map = {
            "premier-league": [
                (
                    "¿Qué temporadas abarca Máximos Goleadores de la Premier League?",
                    f"El archivo inglés combina 14 temporadas verificadas ({lmeta['era_es']}), desde {row_last[0]} hasta {row0[0]}, con {club_boards} tablas de clubes ({pack_total} tablas en total) y el Top 10 oficial de la {award}.",
                ),
                (
                    "¿Quién tiene el récord de goles en una campaña de la Premier League aquí?",
                    f"{peak['scorers']} marca el tope con {peak['goals']} goles para {peak['clubs']} en {peak['season']}, mientras {latest['scorers']} lideró {latest['season']} con {latest['goals']} tantos.",
                ),
                (
                    "¿Cómo se resuelven los empates de goles en la tabla inglesa?",
                    "Cuando varios artilleros igualan en tantos, Transfermarkt ordena el desempate por partidos y minutos disputados; todos los integrantes del Top 10 oficial cuentan como acierto.",
                ),
                (
                    "¿Qué clubes de media tabla inglesa suelen colar goleadores en el Top 10?",
                    "Referentes y lanzadores de penaltis de Leicester, Brentford, Crystal Palace, West Ham y Everton alcanzan 13–18 goles y deciden las casillas #6 a #10.",
                ),
            ],
            "la-liga": [
                (
                    "¿Qué campañas incluye Máximos Goleadores de LaLiga?",
                    f"Puedes jugar 14 temporadas españolas verificadas ({lmeta['era_es']}) más {club_boards} tablas de clubes ({pack_total} tablas en total), repasando cada tabla del {award} desde {row_last[0]} hasta {row0[0]}.",
                ),
                (
                    "¿Cuál es la marca más alta del Pichichi en este archivo de LaLiga?",
                    f"{peak['scorers']} sostiene el récord con {peak['goals']} goles para {peak['clubs']} en {peak['season']}, y {latest['scorers']} encabezó {latest['season']} con {latest['goals']} tantos.",
                ),
                (
                    "¿Cómo cambió el corte del Top 10 tras la etapa de Messi y Cristiano?",
                    "Tras temporadas con ganadores de 34 a 48 tantos, las campañas recientes sitúan el corte del Top 10 entre 12 y 14 goles, abriendo espacio a delanteros de Villarreal, Girona y Real Sociedad.",
                ),
                (
                    "¿Qué perfil de club español llena los puestos #5 al #10 del Pichichi?",
                    "Especialistas a balón parado y arietes titulares de Athletic Club, Celta de Vigo, Betis y Osasuna aparecen de forma constante en la segunda mitad de la tabla.",
                ),
            ],
            "champions-league": [
                (
                    "¿Qué ediciones cubre Máximos Goleadores de la Champions League?",
                    f"El paquete europeo reúne 14 temporadas verificadas ({lmeta['era_es']}), desde {row_last[0]} hasta {row0[0]}, junto a {club_boards} tablas de clubes ({pack_total} tablas en total) verificadas en Transfermarkt.",
                ),
                (
                    "¿Quién ostenta el récord goleador de una temporada en Champions League?",
                    f"{peak['scorers']} lidera el archivo con {peak['goals']} goles para {peak['clubs']} en {peak['season']}, mientras {latest['scorers']} encabezó {latest['season']} con {latest['goals']} tantos.",
                ),
                (
                    "¿Cuentan las rondas previas en Máximos Goleadores de la Champions?",
                    "No: solo computan los tantos marcados desde la fase de grupos o fase de liga hasta la final de la UEFA Champions League.",
                ),
                (
                    "¿Por qué hay tantos empates en 6–8 goles en los puestos bajos de Champions?",
                    "Un triplete o doblete en fase de grupos impulsa a atacantes de Ajax, Oporto o Leipzig hacia las casillas #6 a #10 aunque su equipo no llegue a cuartos.",
                ),
            ],
            "europa-league": [
                (
                    "¿Qué ediciones cubre Máximos Goleadores de la UEFA Europa League?",
                    f"El paquete europeo reúne 14 temporadas verificadas ({lmeta['era_es']}), desde {row_last[0]} hasta {row0[0]}, más {club_boards} tablas de clubes ({pack_total} tablas en total) respaldadas por Transfermarkt.",
                ),
                (
                    "¿Quién posee el récord goleador de una temporada en la Europa League?",
                    f"{peak['scorers']} lidera el archivo con {peak['goals']} goles para {peak['clubs']} en {peak['season']}, mientras {latest['scorers']} encabezó {latest['season']} con {latest['goals']} tantos.",
                ),
                (
                    "¿Cuentan las rondas previas en Máximos Goleadores de la Europa League?",
                    "No: solo computan los goles anotados desde la fase de grupos o fase de liga hasta la final de la UEFA Europa League.",
                ),
                (
                    "¿Cómo influyen los fichajes de invierno en los tableros de Europa League?",
                    "Transfermarkt asocia al jugador con el club donde firmó sus goles europeos —como Bruno Fernandes en el Sporting CP en 2019/20—, así que cruza bandera y club antes de arriesgar vidas.",
                ),
            ],
            "world-cup": [
                (
                    "¿Qué Copas del Mundo incluye Máximos Goleadores del Mundial?",
                    f"Este paquete internacional abarca {pack_total} torneos completos ({lmeta['era_es']}): 1998, 2002, 2006, 2010, 2014, 2018 y 2022, verificados en Transfermarkt.",
                ),
                (
                    "¿Quiénes marcaron más goles en una sola edición de este archivo mundialista?",
                    f"{peak['scorers']} comparten el techo de 1998–2022 con {peak['goals']} goles ({peak['clubs']}, {peak['season']}), y {latest['scorers']} ganó {latest['season']} con {latest['goals']} tantos.",
                ),
                (
                    "¿Suman los penaltis de las tandas decisivas para la Bota de Oro del Mundial?",
                    "No: solo cuentan los goles en los 90 minutos reglamentarios y la prórroga; los penaltis durante el partido sí suman, pero las tandas tras empate quedan excluidas.",
                ),
                (
                    "¿Por qué jugadores con 3 o 4 goles entran al Top 10 de un Mundial?",
                    "Al disputarse un máximo de siete partidos por selección, un triplete en fase de grupos o un par de goles en octavos basta para meterse entre los diez mejores.",
                ),
            ],
            "serie-a": [
                (
                    "¿Qué temporadas cubre Máximos Goleadores de la Serie A?",
                    f"El archivo del Calcio combina 14 temporadas verificadas ({lmeta['era_es']}) con {club_boards} tablas de clubes ({pack_total} tablas en total), con cada Top 10 del {award} desde {row_last[0]} hasta {row0[0]}.",
                ),
                (
                    "¿Quién ostenta el récord goleador de una campaña en Serie A aquí?",
                    f"{peak['scorers']} firma el registro máximo con {peak['goals']} goles para {peak['clubs']} en {peak['season']}, mientras {latest['scorers']} lideró {latest['season']} con {latest['goals']} tantos.",
                ),
                (
                    "¿Por qué tantos veteranos brillan en el Capocannoniere italiano?",
                    "El oficio en el área y el peso en los penaltis permiten que delanteros de Lazio, Sampdoria, Atalanta o Torino superen los 15–25 goles pasados los treinta años.",
                ),
                (
                    "¿Cómo ayudan las nacionalidades en las casillas #7 a #10 de Serie A?",
                    f"Las tablas italianas mezclan goleadores locales con artilleros argentinos, belgas, nigerianos y serbios; revisar la bandera acelera el descarte con tus {lives_label}.",
                ),
            ],
            "bundesliga": [
                (
                    "¿Qué campañas abarca Máximos Goleadores de la Bundesliga?",
                    f"El paquete alemán cubre 14 temporadas verificadas ({lmeta['era_es']}) junto a {club_boards} tablas de clubes ({pack_total} tablas en total), siguiendo cada Top 10 de la {award} desde {row_last[0]} hasta {row0[0]}.",
                ),
                (
                    "¿Quién tiene la marca histórica de una temporada en la Bundesliga?",
                    f"{peak['scorers']} lidera con {peak['goals']} goles para {peak['clubs']} en {peak['season']}, mientras {latest['scorers']} encabezó {latest['season']} con {latest['goals']} tantos.",
                ),
                (
                    "¿Cómo afecta el calendario de 34 jornadas a los goleadores alemanes?",
                    "Aun con cuatro fechas menos que Inglaterra, España o Italia, el fútbol vertical de la Bundesliga eleva el corte del Top 10 a 14–16 tantos y los líderes pasan de 25–35.",
                ),
                (
                    "¿Qué clubes alemanes fuera del Bayern colocan más delanteros arriba?",
                    "Borussia Dortmund, RB Leipzig, Eintracht Frankfurt, Bayer Leverkusen y Stuttgart aportan de forma regular arietes de más de 18 goles en los puestos #2 a #6.",
                ),
            ],
            "ligue-1": [
                (
                    "¿Qué temporadas incluye Máximos Goleadores de la Ligue 1?",
                    f"La edición francesa reúne 14 temporadas verificadas ({lmeta['era_es']}) más {club_boards} tablas de clubes ({pack_total} tablas en total), desde {row_last[0]} hasta {row0[0]}, con datos oficiales de Transfermarkt.",
                ),
                (
                    "¿Quién sostiene la mayor cifra goleadora en este archivo de Ligue 1?",
                    f"{peak['scorers']} marca el techo con {peak['goals']} goles para {peak['clubs']} en {peak['season']}, y {latest['scorers']} lideró {latest['season']} con {latest['goals']} tantos.",
                ),
                (
                    "¿Modificó la reducción a 18 equipos el corte goleador en Francia?",
                    "Pasar de 38 a 34 jornadas ajustó ligeramente los totales, concentrando las casillas #6 a #10 entre 11 y 14 goles con atacantes de Mónaco, Lens y Marsella.",
                ),
                (
                    "¿Qué clubes además del PSG repiten en el Top 10 de la Ligue 1?",
                    "Olympique de Lyon, AS Monaco, Lille, Marsella y Montpellier producen habitualmente delanteros de 15 a 25 goles que definen la parte media de cada tablero.",
                ),
            ],
        }
        return es_map[league_slug]

    if gid == "this_and_that":
        es_map = {
            "premier-league": [
                (
                    "¿Cuántas parejas de criterios incluye Esto y Aquello de la Premier League?",
                    f"El paquete inglés ofrece {pack_total} retos verificados —como {row0[0]} × {row0[1]} ({row0[2]} respuestas) y {row1[0]} × {row1[1]} ({row1[2]} respuestas)— respaldados por Transfermarkt.",
                ),
                (
                    "¿Qué tipo de cruces dominan Esto y Aquello en la Premier League?",
                    f"Muchos tableros mezclan rivales del Big Six con nacionalidades sudamericanas, nórdicas o africanas, además de ganadores de la Bota de Oro y traspasos millonarios ({row2[0]} × {row2[1]}).",
                ),
                (
                    "¿Cuentan las cesiones cortas para cumplir un criterio de club en Inglaterra?",
                    "Solo si el futbolista disputó al menos un partido oficial con el primer equipo; los juveniles sin debut sénior o los fichajes cedidos antes de jugar quedan descartados.",
                ),
                (
                    "¿Cómo acertar los tableros más estrechos de la Premier League sin perder vidas?",
                    f"Empieza por la restricción más pequeña —por ejemplo un club campeón o una selección concreta— y reserva el botón del VAR si un fichaje reciente no aparece dentro de tus {lives_label}.",
                ),
            ],
            "la-liga": [
                (
                    "¿Cuántos tableros trae Esto y Aquello de LaLiga?",
                    f"Esta edición española reúne {pack_total} combinaciones verificadas —desde {row0[0]} × {row0[1]} ({row0[2]} respuestas) hasta {row_last[0]} × {row_last[1]} ({row_last[2]} respuestas)— con datos de Transfermarkt.",
                ),
                (
                    "¿Por qué los jugadores que cruzaron entre Madrid, Barcelona y Atlético son decisivos?",
                    "España cuenta con una lista célebre de futbolistas que vistieron la camiseta de dos grandes o combinaron Real Sociedad, Sevilla, Valencia y Villarreal con títulos europeos.",
                ),
                (
                    "¿Cómo se tratan las dobles nacionalidades iberoamericanas en LaLiga?",
                    "El motor valida la nacionalidad FIFA principal registrada en Transfermarkt: los jugadores con pasaporte español comunitario que juegan con Argentina, Brasil o Uruguay cuentan para su selección oficial.",
                ),
                (
                    "¿Qué estrategia funciona mejor en intersecciones difíciles de LaLiga?",
                    f"Ancla primero la condición más rara —como un ganador del Pichichi o un club vasco o andaluz— y recorre plantillas desde los años 90 sin desperdiciar tus {lives_label}.",
                ),
            ],
            "champions-league": [
                (
                    "¿Cuántas combinaciones europeas ofrece Esto y Aquello de la Champions League?",
                    f"El archivo continental suma {pack_total} retos verificados —encabezados por {row0[0]} × {row0[1]} ({row0[2]} respuestas) y {row1[0]} × {row1[1]} ({row1[2]} respuestas)— centrados en clubes de Champions.",
                ),
                (
                    "¿Incluye ganadores de la Copa de Europa anteriores a 1992?",
                    "Los criterios de ganador de Champions League reflejan nuestro registro verificado de campeones continentales, mientras que las condiciones de club cubren carreras sénior verificadas en Transfermarkt.",
                ),
                (
                    "¿Qué perfil de futbolista resuelve más rápido los tableros de Champions?",
                    "Los trotamundos que pasaron por Serie A, LaLiga y Premier League —como Ibrahimović, Morata, Alexis Sánchez o Di María— desbloquean al instante cruces entre potencias europeas.",
                ),
                (
                    "¿Se puede apelar al VAR si un jugador cumple ambos criterios en Champions?",
                    f"Sí: Esto y Aquello admite revisión VAR en vivo si crees que un futbolista verificado cumple ambas condiciones antes de agotar tus {lives_label}.",
                ),
            ],
            "europa-league": [
                (
                    "¿Cuántas combinaciones ofrece Esto y Aquello de la UEFA Europa League?",
                    f"El archivo continental suma {pack_total} retos verificados —encabezados por {row0[0]} × {row0[1]} ({row0[2]} respuestas) y {row1[0]} × {row1[1]} ({row1[2]} respuestas)— centrados en clubes de Europa League.",
                ),
                (
                    "¿Los jugadores deben haber jugado la Europa League juntos para ser válidos?",
                    "No: basta con haber disputado partidos oficiales sénior en ambos clubes europeos desde 1990 según los registros verificados de Transfermarkt.",
                ),
                (
                    "¿Qué perfil de futbolista desbloquea más rápido los cruces de Europa League?",
                    "Los veteranos que recorrieron España, Italia, Inglaterra, Alemania y Portugal resuelven con facilidad emparejamientos exigentes sin gastar pistas.",
                ),
                (
                    "¿Se puede usar Revisar VAR en Esto y Aquello de la Europa League?",
                    f"Sí: puedes lanzar una apelación VAR en directo si consideras que un futbolista verificado cumple ambos criterios dentro de tus {lives_label}.",
                ),
            ],
            "world-cup": [
                (
                    "¿Cuántos retos internacionales tiene Esto y Aquello del Mundial?",
                    f"El paquete mundialista cuenta con {pack_total} intersecciones verificadas —entre ellas {row0[0]} × {row0[1]} ({row0[2]} respuestas) y {row1[0]} × {row1[1]} ({row1[2]} respuestas)— sobre selecciones y campeones.",
                ),
                (
                    "¿Debe haber jugado un Mundial un futbolista para cumplir un criterio de selección?",
                    "Si el criterio indica únicamente una nacionalidad, basta con su selección oficial en Transfermarkt; cuando exige Campeón del Mundo, solo valen integrantes de una convocatoria campeona.",
                ),
                (
                    "¿Cómo ayudan las ocho selecciones campeonas del mundo en este modo?",
                    "Brasil, Alemania, Italia, Argentina, Francia, Uruguay, Inglaterra y España aportan la base de campeones mundiales que además brillaron en clubes élite europeos.",
                ),
                (
                    "¿Cuál es el truco para superar cruces entre selecciones y clubes europeos?",
                    f"Piensa en las colonias clásicas de cada club —argentinos en el Inter, brasileños en el Real Madrid, franceses en el Arsenal— para resolver con margen tus {lives_label}.",
                ),
            ],
            "serie-a": [
                (
                    "¿Cuántas parejas de criterios incluye Esto y Aquello de la Serie A?",
                    f"El archivo del Calcio ofrece {pack_total} tableros verificados —como {row0[0]} × {row0[1]} ({row0[2]} respuestas) y {row1[0]} × {row1[1]} ({row1[2]} respuestas)— sobre historia italiana.",
                ),
                (
                    "¿Por qué son tan valiosos los traspasos entre Juventus, Inter y AC Milan aquí?",
                    "A diferencia de otras ligas, las estrellas italianas cambian con frecuencia entre los tres gigantes del norte y clubes como Roma, Napoli o Lazio, creando múltiples soluciones válidas.",
                ),
                (
                    "¿Cuentan las etapas en Serie B o los equipos Primavera en el paquete italiano?",
                    "Solo computan apariciones sénior oficiales con el primer equipo del club; los pasos exclusivos por el filial Primavera sin debut profesional no desbloquean la casilla.",
                ),
                (
                    "¿Cómo desbloquear los retos con menos respuestas en la Serie A?",
                    f"Aísla la condición menos poblada —como un trofeo europeo o una selección balcánica o rioplatense— y repasa los años 2000 y 2010 cuidando tus {lives_label}.",
                ),
            ],
            "bundesliga": [
                (
                    "¿Cuántos tableros reúne Esto y Aquello de la Bundesliga?",
                    f"La edición alemana dispone de {pack_total} retos verificados —desde {row0[0]} × {row0[1]} ({row0[2]} respuestas) hasta {row_last[0]} × {row_last[1]} ({row_last[2]} respuestas)— respaldados por Transfermarkt.",
                ),
                (
                    "¿Qué rutas de fichajes alemanas resuelven más cruces de la Bundesliga?",
                    "Los saltos entre Borussia Dortmund, Bayern Munich, Bayer Leverkusen, RB Leipzig y Wolfsburgo —sumados a fichajes desde Inglaterra y Francia— resuelven gran parte de los tableros.",
                ),
                (
                    "¿Se incluyen futbolistas que solo jugaron en la 2. Bundesliga?",
                    "Las reglas de club exigen haber disputado partidos oficiales con el primer equipo del club objetivo, independientemente de si un tramo ocurrió en ascenso o en máxima categoría.",
                ),
                (
                    "¿Qué consejo evita errores innecesarios en Esto y Aquello alemán?",
                    f"Comprueba primero la pista más restrictiva —como un campeón mundial o una nacionalidad poco común en Alemania— para conservar tus {lives_label} intactas.",
                ),
            ],
            "ligue-1": [
                (
                    "¿Cuántas combinaciones francesas trae Esto y Aquello de la Ligue 1?",
                    f"El paquete francés incluye {pack_total} retos verificados —como {row0[0]} × {row0[1]} ({row0[2]} respuestas) y {row1[0]} × {row1[1]} ({row1[2]} respuestas)— extraídos de Transfermarkt.",
                ),
                (
                    "¿Por qué el talento africano y sudamericano domina Esto y Aquello en Francia?",
                    "PSG, Marsella, Lyon, Mónaco y Lille han fichado históricamente a grandes figuras de Brasil, Argentina, Costa de Marfil, Senegal y Marruecos que luego triunfaron en Europa.",
                ),
                (
                    "¿Cuentan los pasos por el filial o la cantera en clubes de Ligue 1?",
                    "No: un futbolista debe registrar minutos oficiales en el primer equipo del club indicado; las etapas exclusivas en reservas o categorías sub-19 no validan el criterio.",
                ),
                (
                    "¿Cómo abordar un cruce estrecho entre dos clubes de Ligue 1?",
                    f"Piensa en futbolistas que pasaron por Marsella y PSG o Lyon y Mónaco durante los años 2000 y 2010, y usa el VAR si una respuesta válida queda fuera de tus {lives_label}.",
                ),
            ],
        }
        return es_map[league_slug]

    if gid == "player_chain":
        es_map = {
            "premier-league": [
                (
                    "¿Cuántas cadenas de trayectoria incluye Cadena de Jugadores de la Premier League?",
                    f"El paquete inglés ofrece {pack_total} cadenas verificadas —entre ellas {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— con historiales de Transfermarkt.",
                ),
                (
                    "¿Puedo ganar al instante en Cadena de Jugadores de la Premier League?",
                    f"Sí: en cualquier paso puedes nombrar directamente al Jugador Misterioso si reconoces la secuencia de clubes ingleses, o avanzar eslabón a eslabón cuidando tus {lives_label}.",
                ),
                (
                    "¿Qué delata a un futbolista misterioso en los tableros ingleses?",
                    "Los pasos tempranos por clubes puente como Southampton, Brighton, Ajax o Sporting antes de aterrizar en Liverpool, Chelsea, Arsenal o Manchester suelen acotar la respuesta a un solo nombre.",
                ),
                (
                    "¿Entran clubes juveniles o cesiones sin debut en la cadena inglesa?",
                    "No: cada paso de la cadena representa un club profesional donde el futbolista disputó partidos oficiales sénior en nuestra base de datos verificada.",
                ),
            ],
            "la-liga": [
                (
                    "¿Cuántos retos trae Cadena de Jugadores de LaLiga?",
                    f"La colección española reúne {pack_total} trayectorias verificadas —destacando {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— centradas en figuras de Primera División.",
                ),
                (
                    "¿Cómo ayudan los filiales y clubes vendedores españoles a leer la cadena?",
                    "Muchos internacionales pasan por Sevilla, Valencia, Villarreal, Betis o Celta antes o después de Real Madrid, Barcelona o Atlético, creando firmas de trayectoria muy reconocibles.",
                ),
                (
                    "¿Qué ocurre si nombro un futbolista que jugó en el club actual pero no es el objetivo?",
                    f"Tu respuesta válida desbloquea el siguiente club de la cadena sin gastar vidas, acercándote a la identidad completa del Jugador Misterioso dentro de tus {lives_label}.",
                ),
                (
                    "¿Incluye leyendas de los años 90 y 2000 además de jugadores en activo?",
                    "Sí: el archivo español combina estrellas contemporáneas de LaLiga con históricos de los años 90 y 2000 cuyas trayectorias cruzaron varias ligas europeas.",
                ),
            ],
            "champions-league": [
                (
                    "¿Cuántas trayectorias europeas incluye Cadena de Jugadores de la Champions League?",
                    f"El paquete continental suma {pack_total} cadenas verificadas —como {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— de figuras de noches europeas.",
                ),
                (
                    "¿Qué hace únicas las cadenas de la Champions League frente a las ligas locales?",
                    "Las trayectorias saltan entre cuatro o cinco países distintos —de Portugal o Países Bajos a España, Inglaterra e Italia— exigiendo conectar clubes de toda Europa.",
                ),
                (
                    "¿Conviene buscar el acierto directo o abrir primero el tercer eslabón?",
                    f"Si los dos primeros clubes son gigantes como Real Madrid y Chelsea, nombra un puente seguro para revelar el tercer club y acertar sin arriesgar tus {lives_label}.",
                ),
                (
                    "¿Se valida la cadena con datos oficiales de carreras de clubes?",
                    "Sí: todos los clubes en secuencia provienen de registros sénior verificados de Transfermarkt, evitando ambigüedades con categorías formativas.",
                ),
            ],
            "europa-league": [
                (
                    "¿Qué extensión tiene el repertorio de rutas en la Europa League?",
                    f"Los especialistas de los jueves protagonizan {pack_total} recorridos de club a club —encabezados por {row0[0]} ({row0[2]} camisetas, {row0[3]}) y {row1[0]} ({row1[2]} camisetas)— a lo largo del segundo certamen UEFA.",
                ),
                (
                    "¿Por qué exigen tanta memoria europea estas escalas consecutivas?",
                    "Los pasos saltan entre vestuarios ibéricos, italianos, germanos, británicos, franceses, lusos y neerlandeses, recompensando a quienes recuerdan cesiones y fichajes puente.",
                ),
                (
                    "¿Cómo aprovechar pistas de Sevilla, Ajax, Benfica u Oporto sin perder vidas?",
                    f"Al detectar un club trampolín junto a una potencia de gran liga, asegurar un futbolista enlace revela la nacionalidad y cuida tus {lives_label} para el remate final.",
                ),
                (
                    "¿Están auditados todos los traspasos y futbolistas puente del tablero?",
                    "Cada escudo de la secuencia y cada puente aceptado surge directamente de registros sénior contrastados hasta junio de 2026.",
                ),
            ],
            "world-cup": [
                (
                    "¿Cuántas cadenas mundialistas incluye Cadena de Jugadores del Mundial?",
                    f"Este paquete internacional ofrece {pack_total} carreras verificadas —incluidas {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— de figuras de Copas del Mundo.",
                ),
                (
                    "¿Cómo ayuda conocer clubes de Sudamérica y Europa en la cadena del Mundial?",
                    "Muchos campeones y estrellas del Mundial comienzan en Boca Juniors, River Plate, Santos, Flamengo o Peñarol antes de dar el salto a Serie A, LaLiga o Premier League.",
                ),
                (
                    "¿Aparecen selecciones nacionales como pasos dentro de la cadena?",
                    "No: cada paso de la cadena corresponde a un club de la trayectoria del futbolista; su perfil mundialista y su paso por clubes élite sirven como pista para identificarlo.",
                ),
                (
                    "¿Cómo mantener la racha viva en cadenas largas del Mundial?",
                    f"Usa jugadores puente que hayan vestido los dos últimos clubes revelados para abrir el siguiente paso con seguridad y proteger tus {lives_label}.",
                ),
            ],
            "serie-a": [
                (
                    "¿Cuántas carreras italianas incluye Cadena de Jugadores de la Serie A?",
                    f"El archivo del Calcio ofrece {pack_total} cadenas verificadas —entre ellas {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— con datos de Transfermarkt.",
                ),
                (
                    "¿Por qué las cadenas de Serie A suelen tener tantos clubes distintos?",
                    "En Italia los futbolistas rotan con frecuencia entre Udinese, Atalanta, Fiorentina, Roma, Napoli, Inter, Milan y Juventus, dejando cadenas ricas en pistas locales.",
                ),
                (
                    "¿Qué pista permite reconocer al instante una estrella del Calcio?",
                    "Un salto desde Sudamérica o los Balcanes hacia Udinese, Parma o Palermo seguido de un traspaso a Juventus, Inter o AC Milan suele identificar al objetivo en el tercer paso.",
                ),
                (
                    "¿Puedo usar jugadores de otras épocas para desbloquear un eslabón en Serie A?",
                    f"Sí: cualquier futbolista verificado que haya jugado en todos los clubes revelados hasta ese momento hace avanzar la cadena sin consumir tus {lives_label}.",
                ),
            ],
            "bundesliga": [
                (
                    "¿Cuántas trayectorias alemanas trae Cadena de Jugadores de la Bundesliga?",
                    f"La edición alemana reúne {pack_total} cadenas verificadas —como {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— basadas en carreras sénior de Transfermarkt.",
                ),
                (
                    "¿Qué escaleras de clubes se repiten más en la Bundesliga?",
                    "Trayectorias que pasan por RB Salzburgo y RB Leipzig, o por Friburgo, Mainz, Hoffenheim y Stuttgart rumbo a Dortmund o Bayern Munich, aparecen constantemente.",
                ),
                (
                    "¿Cómo identificar a los extranjeros que brillaron en la Bundesliga?",
                    "Combina el club alemán con su paso previo o posterior por Premier League, Serie A o Eredivisie: esa combinación suele reducir el abanico a uno o dos nombres.",
                ),
                (
                    "¿Cuándo conviene arriesgar el nombre del Jugador Misterioso en Alemania?",
                    f"En cuanto aparezca un club puente específico fuera de Bayern o Dortmund, tienes margen para intentar el acierto directo sin poner en peligro tus {lives_label}.",
                ),
            ],
            "ligue-1": [
                (
                    "¿Cuántas carreras francesas incluye Cadena de Jugadores de la Ligue 1?",
                    f"El paquete de Ligue 1 cuenta con {pack_total} trayectorias verificadas —encabezadas por {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— extraídas de Transfermarkt.",
                ),
                (
                    "¿Por qué los clubes formadores franceses son la clave en este paquete?",
                    "Casi todas las estrellas de la Ligue 1 debutan en Rennes, Lille, Lyon, Mónaco, Lens o Saint-Étienne antes de fichar por PSG o dar el salto a Inglaterra y España.",
                ),
                (
                    "¿Qué ventaja aporta recordar traspasos entre Ligue 1 y Premier League?",
                    "Muchos futbolistas pasan de Lille, Mónaco o Lyon directo a Chelsea, Arsenal o Newcastle, lo que te permite nombrar puentes fiables para abrir el siguiente eslabón.",
                ),
                (
                    "¿Cuenta un futbolista si solo jugó cedido en un club de la Ligue 1?",
                    f"Sí, siempre que haya disputado partidos oficiales sénior con el club; cada eslabón refleja presencias reales para que puedas deducir el objetivo con tus {lives_label}.",
                ),
            ],
            "brasileirao": [
                (
                    "¿Cuántas trayectorias brasileñas trae Cadena de Jugadores del Brasileirão?",
                    f"El paquete brasileño suma {pack_total} cadenas verificadas —como {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— basadas en carreras sénior de Transfermarkt.",
                ),
                (
                    "¿Qué rutas entre Brasil y Europa se repiten más en este paquete?",
                    "Muchos objetivos saltan desde Santos, Flamengo, Palmeiras, São Paulo o Internacional hacia LaLiga, Premier League y Serie A, facilitando identificar la escalera.",
                ),
                (
                    "¿Qué futbolistas puente funcionan mejor en Cadena de Jugadores del Brasileirão?",
                    f"Nombra internacionales brasileños con paso por varios clubes de la Série A para desbloquear país y posición sin arriesgar tus {lives_label}.",
                ),
                (
                    "¿Puedo adivinar al Jugador Misterioso antes de completar toda la cadena?",
                    "Sí: en cuanto dos clubes brasileños y su salto europeo confirmen una trayectoria única, envía tu respuesta directa para ganar al instante.",
                ),
            ],
            "copa-libertadores": [
                (
                    "¿Cuántas carreras sudamericanas incluye Cadena de Jugadores de la Libertadores?",
                    f"El archivo continental ofrece {pack_total} cadenas verificadas —encabezadas por {row0[0]} ({row0[2]} clubes, {row0[3]}) y {row1[0]} ({row1[2]} clubes)— extraídas de Transfermarkt.",
                ),
                (
                    "¿Por qué las canteras de River, Boca, Flamengo y Santos son clave aquí?",
                    "Reconocer el club sudamericano formador junto a un destino europeo reduce de golpe el universo de candidatos y acelera la deducción.",
                ),
                (
                    "¿Qué nacionalidades dominan las cadenas de la Copa Libertadores?",
                    f"Futbolistas de Brasil, Argentina, Uruguay y Colombia forman el núcleo del archivo, por lo que usar puentes sudamericanos protege tus {lives_label}.",
                ),
                (
                    "¿Cada cadena de la Copa Libertadores guarda progreso aparte del modo diario?",
                    f"Sí: las {pack_total} trayectorias se guardan localmente en tu navegador sin registro y no interfieren con tu racha diaria global.",
                ),
            ],
        }
        return es_map[league_slug]

    # Spanish linem_up
    es_map = {
        "premier-league": [
            (
                "¿Cuántos clásicos ingleses incluye Once Inicial de la Premier League?",
                f"Este paquete reúne {pack_total} partidos verificados —como {sample_match} y {row1[1]} ({row1[2]})— con alineaciones titulares y esquemas tácticos oficiales.",
            ),
            (
                "¿Qué rivalidades inglesas protagonizan Once Inicial de la Premier?",
                f"Incluye derbis del Norte de Londres, derbis de Mánchester, pulsos Liverpool vs Manchester City y duelos Chelsea vs Arsenal entre {row_last[0]} y {row0[0]}.",
            ),
            (
                "¿Cómo ayudan los dorsales fijos de Inglaterra a descubrir titulares ocultos?",
                "En la Premier los dorsales se mantienen toda la campaña: combinar el #1 del arquero / portero o los laterales #2 y #3 con su bandera reduce de inmediato las opciones.",
            ),
            (
                "¿Entran suplentes en los tableros de Once Inicial de la Premier League?",
                f"No: en la pizarra solo aparecen los 22 futbolistas que saltaron de inicio, con 6 titulares ocultos para deducir usando tus {lives_label}.",
            ),
        ],
        "la-liga": [
            (
                "¿Cuántos duelos españoles ofrece Once Inicial de LaLiga?",
                f"El archivo español reúne {pack_total} encuentros clásicos —como {sample_match} y {row1[1]} ({row1[2]})— con formaciones verificadas de Transfermarkt.",
            ),
            (
                "¿Por qué la norma de dorsales 1–25 de LaLiga facilita tanto el modo?",
                "En España la primera plantilla usa dorsales del 1 al 25 y los porteros / arqueros llevan 1, 13 o 25; cualquier número mayor a 25 delata de inmediato a un canterano.",
            ),
            (
                "¿Qué grandes partidos destacan en Once Inicial de LaLiga?",
                f"Clásicos entre Real Madrid y Barcelona, derbis madrileños frente al Atlético y choques andaluces o vascos vertebran el archivo ({row_last[0]}–{row0[0]}).",
            ),
            (
                "¿Cómo ubicar la temporada exacta mirando los compañeros visibles?",
                f"Detectar un fichaje de una sola campaña o la pareja de centrales titular fija el año al instante antes de arriesgar tus {lives_label}.",
            ),
        ],
        "champions-league": [
            (
                "¿Qué tamaño tiene el archivo de Once Inicial de la Champions League?",
                f"Es la colección táctica más extensa de Playmaker con {pack_total} clásicos europeos verificados, incluidos {sample_match} y {row1[1]} ({row1[2]}).",
            ),
            (
                "¿Qué épocas recorren los partidos de Champions League?",
                f"Desde finales míticas y remontadas históricas hasta semifinales modernas entre {row_last[0]} y {row0[0]}, poniendo a prueba tu memoria de plantillas europeas.",
            ),
            (
                "¿Cuál es la mejor pista cuando ambos clubes europeos juegan 4-3-3?",
                "Cruza la bandera del titular oculto con el año del cruce y el número de camiseta: un lateral brasileño #12 o un volante croata #10 deja una sola respuesta.",
            ),
            (
                "¿Se ocultan jugadores que entraron en la prórroga de una final?",
                f"Nunca: cada tablero refleja fielmente el once inicial del pitido de arranque, con 16 titulares visibles para deducir los 6 huecos dentro de tus {lives_label}.",
            ),
        ],
        "europa-league": [
            (
                "¿Qué duelos históricos reúne Once Inicial de la Europa League?",
                f"Esta selección especial recopila {pack_total} finales y cruces eliminatorios memorables —como {sample_match} o {row1[1]} ({row1[2]})— extraídos directamente de hojas arbitrales UEFA.",
            ),
            (
                "¿Qué finales europeas recientes se pueden revivir en este reto?",
                f"Están presentes Bilbao 2025, Dublín 2024, Budapest 2023, Sevilla 2022, Gdansk 2021, Colonia 2020, Bakú 2019, Lyon 2018, Estocolmo 2017, Basilea 2016 y Turín 2014 ({row_last[0]}–{row0[0]}).",
            ),
            (
                "¿Por qué dominan sistemas 3-4-2-1 y 4-2-3-1 entre los campeones de jueves?",
                "Sevilla, Atalanta, Villarreal y Eintracht Frankfurt triunfaron alternando carrileros largos y dobles pivotes sólidos; observar la banda y la nacionalidad despeja rápidamente cada incógnita.",
            ),
            (
                "¿Aparecen revulsivos de prórroga o lanzadores de penaltis en las pizarras?",
                f"No: únicamente figuran los 22 futbolistas que saltaron al césped al inicio, con un zaguero, un mediocentro y un atacante ocultos por escuadra para resolver con {lives_label}.",
            ),
        ],
        "world-cup": [
            (
                "¿Qué partidos históricos reúne Once Inicial del Mundial?",
                f"Este paquete internacional recopila {pack_total} duelos de eliminación directa entre 2006 y 2022, incluidos {sample_match} en {row0[4]} y {row1[2]} ({row1[3]}, {row1[0]}).",
            ),
            (
                "¿Cuántas finales de la Copa del Mundo se pueden jugar en este paquete?",
                "Incluye cinco finales completas —Berlín 2006, Johannesburgo 2010, Río 2014, Moscú 2018 y Lusail 2022— junto a semifinales y cuartos legendarios.",
            ),
            (
                "¿Por qué los dorsales FIFA del 1 al 23 o 26 ayudan tanto en el Mundial?",
                "Las convocatorias cerradas de la FIFA asignan el #1 al arquero / portero titular, el #9 al centrodelantero y el #10 al creativo, encajando con precisión en el dibujo táctico.",
            ),
            (
                "¿Muestra Once Inicial del Mundial la alineación de los penaltis o la inicial?",
                f"Siempre el once titular del inicio del partido: céntrate en quienes salieron desde el minuto uno al gestionar tus {lives_label}.",
            ),
        ],
        "serie-a": [
            (
                "¿Cuántos clásicos italianos incluye Once Inicial de la Serie A?",
                f"El archivo del Calcio reúne {pack_total} encuentros verificados —como {sample_match} y {row1[1]} ({row1[2]})— extraídos de actas oficiales de Transfermarkt.",
            ),
            (
                "¿Qué derbis italianos protagonizan Once Inicial de la Serie A?",
                f"Encontrarás el Derby della Madonnina, el Derby d'Italia, el clásico romano y duelos decisivos del Napoli por el Scudetto ({row_last[0]}–{row0[0]}).",
            ),
            (
                "¿Cómo influyen los esquemas 3-5-2 de Italia en la lectura del campo?",
                "Los carrileros ocupan bandas abiertas y suelen portar dorsales variados (como 2, 11, 19 o 32); combina costado táctico y nacionalidad para acotar al titular.",
            ),
            (
                "¿Por qué aparecen dorsales altos en Once Inicial de la Serie A?",
                "A diferencia de España, Italia permite números del 1 al 99 para estrellas consagradas, de modo que camisetas icónicas como el #77 o el #99 dan pistas inmediatas.",
            ),
        ],
        "bundesliga": [
            (
                "¿Cuántos partidos alemanes ofrece Once Inicial de la Bundesliga?",
                f"La colección alemana suma {pack_total} cruces verificados —entre ellos {sample_match} y {row1[1]} ({row1[2]})— con formaciones iniciales oficiales.",
            ),
            (
                "¿Qué rivalidades alemanas encabezan Once Inicial de la Bundesliga?",
                "Der Klassiker entre Bayern Munich y Borussia Dortmund, el Revierderby y pulsos directos con Bayer Leverkusen y RB Leipzig lideran el archivo.",
            ),
            (
                "¿Cómo leer los sistemas 4-2-3-1 habituales en la Bundesliga?",
                "Resuelve primero el doble pivote (#6 y #8) y el delantero centro (#9); con la columna vertebral despejada, los extremos y laterales salen mucho más rápido.",
            ),
            (
                "¿Por qué las banderas son tan decisivas en alineaciones alemanas?",
                "Las plantillas de la Bundesliga combinan internacionales alemanes con núcleos franceses, austriacos, neerlandeses y suizos que permiten identificar al jugador al instante.",
            ),
        ],
        "ligue-1": [
            (
                "¿Cuántos clásicos franceses reúne Once Inicial de la Ligue 1?",
                f"El paquete francés archiva {pack_total} partidos verificados —como {sample_match} y {row1[1]} ({row1[2]})— con alineaciones oficiales de Transfermarkt.",
            ),
            (
                "¿Qué grandes choques de Francia aparecen en Once Inicial de la Ligue 1?",
                f"Le Classique (PSG vs Marsella), el Choc des Olympiques (Lyon vs Marsella) y partidos clave ante Mónaco y Lille cubren desde {row_last[0]} hasta {row0[0]}.",
            ),
            (
                "¿Por qué abundan dorsales superiores al 30 en alineaciones de Ligue 1?",
                "Las canteras francesas suben juveniles directamente al once titular con camisetas como #33, #35 u #87, señalando al instante a promesas formadas en el club.",
            ),
            (
                "¿Cómo ayudan las banderas francófonas y africanas en la Ligue 1?",
                f"Los clubes franceses reúnen figuras marroquíes, senegalesas, marfileñas, brasileñas y portuguesas junto a internacionales galos, ahorrando {lives_label} en cada cruce.",
            ),
        ],
    }
    return es_map[league_slug]


def _build_howto(entry, mode, pack_total, lives_label, lang, seo_metadata):
    """Build league-specific HowTo name, description, and 3 distinct HowToSteps per league/mode."""
    del seo_metadata  # Avoid reusing shared global step boilerplate across same-mode leagues
    is_es = lang == "es"
    league_slug = entry["league_slug"]
    lmeta = LEAGUE_META[league_slug]
    if mode["game_id"] in EXPANSION_MODES:
        return build_expansion_howto(league_slug, lmeta, mode, pack_total, lives_label, is_es)
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    gid = mode["game_id"]
    prep_es = lmeta["prep_es"]
    unit = _mode_unit(league_slug, mode, is_es=is_es)
    era = lmeta["era_es"] if is_es else lmeta["era_en"]
    award = lmeta["award_es"] if is_es else lmeta["award_en"]

    if is_es:
        howto_name = f"Cómo jugar a {mname} {prep_es} {lname}"
        howto_desc = (
            f"Instrucciones paso a paso para jugar a {mname} {prep_es} {lname} "
            f"({pack_total} {unit}) en Playmaker."
        )
        es_steps_by_mode = {
            "top_transfers": {
                "premier-league": [
                    (
                        "Identifica el club inglés del tablero",
                        f"Consulta cuál de los {pack_total} clubes de la Premier League lidera hoy la lista de sus 10 compras récord en euros.",
                    ),
                    (
                        "Nombra fichajes récord de Inglaterra",
                        f"Elige jugadores verificados del mercado inglés en el desplegable para destapar cada puesto antes de agotar tus {lives_label}.",
                    ),
                    (
                        "Aprovecha pistas de coste y año",
                        "Si dudas entre incorporaciones recientes o clásicas de la Premier, revela el importe o el año y supera el paquete sin alterar tu racha diaria.",
                    ),
                ],
                "la-liga": [
                    (
                        "Revisa el equipo español destacado",
                        f"Observa qué institución de LaLiga abre el tablero entre los {pack_total} {unit} compilados con registros oficiales.",
                    ),
                    (
                        "Completa el top 10 de traspasos ibéricos",
                        f"Escribe apellidos de fichajes permanentes en España y bloquea cada casilla del ranking disponiendo de {lives_label}.",
                    ),
                    (
                        "Apóyate en pistas del mercado español",
                        "Destapa la temporada o cifra en euros cuando queden huecos difíciles y avanza por los tableros de LaLiga a tu ritmo.",
                    ),
                ],
                "champions-league": [
                    (
                        "Reconoce al gigante europeo en pantalla",
                        f"Comprueba qué club habitual de la Champions League encabeza este reto dentro de los {pack_total} {unit} continentales.",
                    ),
                    (
                        "Acierta estrellas del escaparate UEFA",
                        f"Selecciona contrataciones récord de clubes europeos en el buscador para cubrir los diez escalones con {lives_label} de margen.",
                    ),
                    (
                        "Desbloquea pistas europeas clave",
                        "Consulta el año de llegada o el desembolso en euros para cerrar los puestos bajos y enlazar más tableros continentales.",
                    ),
                ],
                "europa-league": [
                    (
                        "Identifica al club de Europa League",
                        f"Comprueba qué club habitual de la UEFA Europa League preside el tablero entre los {pack_total} {unit} verificados.",
                    ),
                    (
                        "Completa el top 10 de fichajes",
                        f"Elige traspasos permanentes en el buscador para cubrir los diez escalones cuidando tus {lives_label}.",
                    ),
                    (
                        "Aprovecha pistas de año e importe",
                        "Destapa la temporada de llegada o la cifra en euros para resolver los últimos puestos y seguir avanzando.",
                    ),
                ],
                "world-cup": [
                    (
                        "Detecta la selección mundialista activa",
                        f"Fíjate en la bandera y el país asignado entre los {pack_total} {unit} de futbolistas nacidos en selecciones de Copa del Mundo.",
                    ),
                    (
                        "Enumera los diez traspasos récord del país",
                        f"Introduce internacionales del país elegido en el autocompletado y rellena los diez peldaños con {lives_label}.",
                    ),
                    (
                        "Usa pistas de año e importe en euros",
                        "Revela la campaña o el valor de Transfermarkt en puestos complicados para completar la gira mundialista sin tocar la racha global.",
                    ),
                ],
                "serie-a": [
                    (
                        "Ubica el histórico club del Calcio",
                        f"Verifica qué escuadra italiana protagoniza el ranking entre los {pack_total} {unit} documentados de la Serie A.",
                    ),
                    (
                        "Destapa compras emblemáticas italianas",
                        f"Ingresa nombres de fichajes permanentes del Calcio y ocupa cada plaza del top 10 cuidando tus {lives_label}.",
                    ),
                    (
                        "Recurre a pistas de época y tarifa",
                        "Abre el dato de año o precio en euros para resolver compras de los 2000 o actuales y sumar tableros de Serie A.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Comprueba el club alemán del desafío",
                        f"Mira qué entidad de la Bundesliga aparece arriba dentro de los {pack_total} {unit} germanos del archivo.",
                    ),
                    (
                        "Anota los diez fichajes más caros",
                        f"Busca futbolistas contratados de forma permanente en Alemania y completa la tabla de diez puestos con {lives_label}.",
                    ),
                    (
                        "Activa pistas de precio o temporada",
                        "Desvela el importe exacto en euros o el curso del fichaje cuando se resista un hueco y continúa por la colección alemana.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Lee el club francés asignado",
                        f"Identifica qué equipo galo preside la clasificación entre los {pack_total} {unit} verificados de la Ligue 1.",
                    ),
                    (
                        "Rellena el podio de compras francesas",
                        f"Teclea fichajes definitivos del campeonato francés en la lista interactiva hasta cerrar diez casillas con {lives_label}.",
                    ),
                    (
                        "Consulta pistas del mercado galo",
                        "Pide el año del traspaso o la suma en euros en los últimos espacios y recorre los tableros de Ligue 1 sin presión diaria.",
                    ),
                ],
                "brasileirao": [
                    (
                        "Identifica el club brasileño del tablero",
                        f"Comprueba qué gigante del Brasileirão encabeza el ranking entre los {pack_total} {unit} verificados.",
                    ),
                    (
                        "Completa las diez compras récord en Brasil",
                        f"Selecciona fichajes definitivos en euros (€) del autocompletado hasta cerrar los diez puestos con {lives_label}.",
                    ),
                    (
                        "Apóyate en pistas de año y coste",
                        "Desbloquea el año de llegada o el importe exacto en euros para resolver los últimos huecos sin tocar tu racha diaria.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "Revisa el club de Copa Libertadores activo",
                        f"Identifica qué potencia sudamericana protagoniza este tablero dentro de los {pack_total} {unit} verificados.",
                    ),
                    (
                        "Nombra sus diez fichajes definitivos récord",
                        f"Elige incorporaciones permanentes en euros (€) en el buscador hasta llenar la lista dentro de tus {lives_label}.",
                    ),
                    (
                        "Usa pistas de temporada y cifra",
                        "Consulta el año del traspaso o el coste exacto en euros en las plazas bajas para completar toda la colección continental.",
                    ),
                ],
            },
            "top_scorers": {
                "premier-league": [
                    (
                        "Sitúa la campaña inglesa en juego",
                        f"Comprueba qué curso de la Premier League ({era}) se disputa entre las {pack_total} {unit} del archivo británico.",
                    ),
                    (
                        "Acierta los diez artilleros del curso",
                        f"Selecciona delanteros y mediapuntas de esa campaña en el desplegable para cubrir cada registro goleador con {lives_label}.",
                    ),
                    (
                        "Pide pistas de bandera o partidos",
                        f"Cuando falte un goleador secundario de {award}, destapa su nacionalidad o sus encuentros disputados para sellar el tablero.",
                    ),
                ],
                "la-liga": [
                    (
                        "Localiza la temporada española del reto",
                        f"Observa el curso de LaLiga ({era}) que encabeza la tabla dentro de las {pack_total} {unit} del paquete.",
                    ),
                    (
                        "Nombra a los diez máximos realizadores",
                        f"Introduce atacantes destacados de esa campaña española y desbloquea los diez puestos del {award} con {lives_label}.",
                    ),
                    (
                        "Usa pistas de país o apariciones",
                        "Revela la selección o el número de partidos jugados en las plazas más bajas para resolver cada temporada de LaLiga.",
                    ),
                ],
                "champions-league": [
                    (
                        "Identifica la edición europea activa",
                        f"Revisa qué campaña de la Champions League ({era}) aparece arriba entre las {pack_total} {unit} continentales.",
                    ),
                    (
                        "Destapa los diez cañoneros de Europa",
                        f"Elige goleadores de fase de grupos y eliminatorias UEFA en el buscador antes de perder tus {lives_label}.",
                    ),
                    (
                        "Abre pistas de nacionalidad y duelos",
                        "Aprovecha la pista de país o partidos jugados en los empates del tramo bajo y recorre las ediciones europeas.",
                    ),
                ],
                "europa-league": [
                    (
                        "Sitúa la edición de Europa League",
                        f"Comprueba qué temporada de la UEFA Europa League ({era}) se disputa entre las {pack_total} {unit} verificadas.",
                    ),
                    (
                        "Acierta a los diez máximos goleadores",
                        f"Introduce goleadores de fase de grupos y eliminatorias en el buscador manteniendo a salvo tus {lives_label}.",
                    ),
                    (
                        "Desbloquea bandera o partidos jugados",
                        "Usa pistas de nacionalidad y apariciones para desempatar los puestos bajos y completar las 14 campañas.",
                    ),
                ],
                "world-cup": [
                    (
                        "Verifica el Mundial en pantalla",
                        f"Comprueba qué torneo de la Copa del Mundo ({era}) encabeza el desafío entre las {pack_total} {unit} disponibles.",
                    ),
                    (
                        "Enumera los artilleros del campeonato",
                        f"Escribe futbolistas que brillaron en ese Mundial y asegura los diez renglones de la {award} con {lives_label}.",
                    ),
                    (
                        "Desbloquea pistas de selección o partidos",
                        "Consulta el país o los encuentros disputados si se atasca un goleador de fase de grupos y completa la serie mundialista.",
                    ),
                ],
                "serie-a": [
                    (
                        "Reconoce el curso italiano asignado",
                        f"Fíjate en la campaña de la Serie A ({era}) correspondiente a estas {pack_total} {unit} del Calcio.",
                    ),
                    (
                        "Completa la tabla del Capocannoniere",
                        f"Teclea arietes y extremos del fútbol italiano en el autocompletado para llenar las diez marcas con {lives_label}.",
                    ),
                    (
                        "Consulta pistas de origen o presencias",
                        "Activa la pista de nacionalidad o partidos jugados en las posiciones finales y suma temporadas resueltas del Calcio.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Revisa la temporada alemana del tablero",
                        f"Observa qué curso de la Bundesliga ({era}) figura en el encabezado de las {pack_total} {unit} germanas.",
                    ),
                    (
                        "Acierta el top 10 de artilleros germanos",
                        f"Busca goleadores de esa campaña alemana y bloquea cada casilla del {award} administrando tus {lives_label}.",
                    ),
                    (
                        "Pide pistas de país o encuentros",
                        "Destapa la bandera o el total de partidos cuando queden goleadores sorpresa y recorre la historia goleadora alemana.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Ubica la campaña francesa en curso",
                        f"Comprueba qué año de la Ligue 1 ({era}) se juega dentro de las {pack_total} {unit} del archivo galo.",
                    ),
                    (
                        "Rellena los diez goleadores de Francia",
                        f"Selecciona atacantes del campeonato francés en la lista interactiva hasta completar los diez registros con {lives_label}.",
                    ),
                    (
                        "Usa pistas de nacionalidad o minutos",
                        "Revela el país o los partidos disputados en los huecos exigentes para dominar el paquete completo de Ligue 1.",
                    ),
                ],
            },
            "club_connect": {
                "premier-league": [
                    (
                        "Analiza el primer fichaje en Inglaterra",
                        f"Observa la pista inicial del club de Premier League ({pack_total} {unit}) con importe en euros y ventana de traspaso.",
                    ),
                    (
                        "Conecta las compras con un club inglés",
                        f"Deduce qué entidad británica firmó al jugador mostrado y acierta antes de consumir tus {lives_label}.",
                    ),
                    (
                        "Escala hasta la quinta pista récord",
                        "Cada fallo añade un fichaje más caro del mismo club; aprovecha el salto de precio para cerrar todos los retos ingleses.",
                    ),
                ],
                "la-liga": [
                    (
                        "Examina el fichaje de apertura español",
                        f"Revisa el club de origen, año y coste del primer jugador entre los {pack_total} {unit} verificados de LaLiga.",
                    ),
                    (
                        "Identifica al comprador de LaLiga",
                        f"Selecciona el equipo español que completó esa operación permanente cuidando tus {lives_label} disponibles.",
                    ),
                    (
                        "Interpreta la curva de gasto en España",
                        "Las pistas sucesivas suben hasta el fichaje estrella del club; enlaza esa progresión para superar el archivo español.",
                    ),
                ],
                "champions-league": [
                    (
                        "Lee la primera pista de traspaso europeo",
                        f"Estudia el coste y la fecha del jugador inicial dentro de los {pack_total} {unit} de clubes de Champions League.",
                    ),
                    (
                        "Adivina el club comprador de Europa",
                        f"Elige la escuadra continental que fichó a esa cadena de futbolistas manteniendo a salvo tus {lives_label}.",
                    ),
                    (
                        "Cruza las cinco compras progresivas",
                        "Cada nueva pista desvela un traspaso de mayor calibre UEFA hasta llegar al récord del club comprador.",
                    ),
                ],
                "europa-league": [
                    (
                        "Analiza la primera pista de traspaso",
                        f"Estudia el importe en euros y el año del jugador inicial dentro de los {pack_total} {unit} de la Europa League.",
                    ),
                    (
                        "Adivina el club comprador europeo",
                        f"Elige el club de Europa League que reunió a esos fichajes permanentes sin agotar tus {lives_label}.",
                    ),
                    (
                        "Sigue la escalada de cinco pistas",
                        "Cada tarjeta revela una compra más cara hasta el fichaje récord del club misterioso.",
                    ),
                ],
                "serie-a": [
                    (
                        "Inspecciona la primera pista del Calcio",
                        f"Comprueba el precio en euros y el año del fichaje inicial entre los {pack_total} {unit} de la Serie A.",
                    ),
                    (
                        "Nombra el club italiano comprador",
                        f"Introduce el equipo del Calcio que reunió a los jugadores mostrados disponiendo de {lives_label}.",
                    ),
                    (
                        "Sigue la escalera de costes italianos",
                        "Si fallas un intento aparece un fichaje más costoso del mismo club para guiarte hasta la respuesta exacta.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Revisa el traspaso inicial en Alemania",
                        f"Observa la primera ficha de mercado entre los {pack_total} {unit} de clubes de la Bundesliga.",
                    ),
                    (
                        "Descubre el destino alemán correcto",
                        f"Selecciona el club germano que firmó al futbolista listado antes de agotar tus {lives_label}.",
                    ),
                    (
                        "Aprovecha las pistas crecientes en euros",
                        "Las cinco pistas avanzan de fichajes modestos al récord del club; úsalas para completar los tableros alemanes.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Observa la pista de salida en Francia",
                        f"Mira el año, club vendedor y tarifa del primer jugador en los {pack_total} {unit} de la Ligue 1.",
                    ),
                    (
                        "Acierta el club francés comprador",
                        f"Elige la entidad gala que ejecutó esas contrataciones permanentes sin exceder tus {lives_label}.",
                    ),
                    (
                        "Conecta hasta el fichaje cumbre galo",
                        "Cada pista adicional revela una operación mayor del mismo club para ayudarte a resolver el paquete francés.",
                    ),
                ],
                "brasileirao": [
                    (
                        "Analiza la pista inicial del Brasileirão",
                        f"Revisa el coste en euros, el año y el club de origen del primer jugador entre los {pack_total} {unit} brasileños.",
                    ),
                    (
                        "Identifica al club comprador brasileño",
                        f"Elige qué gigante de la Série A completó esas compras permanentes cuidando tus {lives_label}.",
                    ),
                    (
                        "Escala hasta el fichaje récord",
                        "Cada fallo destapa un traspaso más caro del mismo club para confirmar el destino exacto en Brasil.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "Examina la primera pista sudamericana",
                        f"Observa el club vendedor, el año y la tarifa en euros del fichaje inicial en los {pack_total} {unit} de Libertadores.",
                    ),
                    (
                        "Adivina el club comprador de CONMEBOL",
                        f"Selecciona el gigante sudamericano que firmó esa escalera de jugadores sin agotar tus {lives_label}.",
                    ),
                    (
                        "Conecta las cinco compras progresivas",
                        "Las pistas sucesivas suben hasta el fichaje estrella del club para resolver cada reto continental.",
                    ),
                ],
            },
            "linem_up": {
                "premier-league": [
                    (
                        "Estudia el clásico inglés sobre el césped",
                        f"Examina la fecha, el dibujo táctico y los dorsales visibles en uno de los {pack_total} {unit} de Premier League.",
                    ),
                    (
                        "Completa los once titulares británicos",
                        f"Toca las posiciones vacías del campo y elige cada titular real del partido gestionando tus {lives_label}.",
                    ),
                    (
                        "Combina dorsales, banderas e iniciales",
                        "Usa las pistas de posición y nacionalidad en defensas o mediocentros para despejar el archivo inglés al completo.",
                    ),
                ],
                "la-liga": [
                    (
                        "Analiza el choque español en la pizarra",
                        f"Revisa el esquema, los números de camiseta y los titulares revelados entre los {pack_total} {unit} de LaLiga.",
                    ),
                    (
                        "Rellena la alineación oficial de LaLiga",
                        f"Pulsa sobre cada demarcación pendiente e introduce al futbolista que salió de inicio con {lives_label}.",
                    ),
                    (
                        "Apóyate en banderas y pistas tácticas",
                        "Las nacionalidades y el dorsal del lateral o pivote te permiten descifrar partidos clásicos españoles sin fallar.",
                    ),
                ],
                "champions-league": [
                    (
                        "Observa la noche europea y su esquema",
                        f"Identifica el rival, la formación y los dorsales mostrados en estos {pack_total} {unit} de Champions League.",
                    ),
                    (
                        "Reconstruye el once titular continental",
                        f"Selecciona cada puesto vacío del terreno de juego y nombra al jugador del acta UEFA con {lives_label}.",
                    ),
                    (
                        "Resuelve el bloque medio con pistas",
                        "Cruza el año de la eliminatoria con la bandera del futbolista para completar los partidos europeos pendientes.",
                    ),
                ],
                "europa-league": [
                    (
                        "Examina la noche europea de jueves",
                        f"Consulta resultado, fase eliminatoria y dorsales visibles a lo largo de {pack_total} {unit} de UEFA Europa League.",
                    ),
                    (
                        "Descifra seis ausentes en la pizarra",
                        f"Elige cada hueco libre del césped y escribe el nombre exacto del acta arbitral preservando tus {lives_label}.",
                    ),
                    (
                        "Relaciona club campeón, dorsal y país",
                        "Recuerda campañas ganadoras de Sevilla, Villarreal, Roma o Atalanta para clavar finales y remontadas sin gastar pistas.",
                    ),
                ],
                "world-cup": [
                    (
                        "Revisa la cita mundialista en el campo",
                        f"Mira el año del torneo, la formación y los dorsales visibles en los {pack_total} {unit} de Copa del Mundo.",
                    ),
                    (
                        "Nombra a los once internacionales",
                        f"Haz clic en cada posición vacía del esquema y selecciona al titular oficial del partido FIFA con {lives_label}.",
                    ),
                    (
                        "Usa el dorsal y el torneo como brújula",
                        "Recuerda la numeración fija del 1 al 23 en Mundiales y utiliza las pistas de iniciales en los puestos más reñidos.",
                    ),
                ],
                "serie-a": [
                    (
                        "Inspecciona el dibujo táctico italiano",
                        f"Comprueba si el partido del Calcio usa línea de tres o cuatro y revisa los dorsales entre los {pack_total} {unit}.",
                    ),
                    (
                        "Coloca cada titular de la Serie A",
                        f"Toca las fichas vacías del once y escoge al futbolista correcto del encuentro italiano con {lives_label}.",
                    ),
                    (
                        "Aprovecha pistas de dorsal y bandera",
                        "En duelos italianos, cruzar el dorsal alto con la nacionalidad desbloquea al instante carrileros y centrales.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Evalúa el esquema alemán del encuentro",
                        f"Observa el marcador, la fecha y los dorsales visibles dentro de los {pack_total} {unit} de la Bundesliga.",
                    ),
                    (
                        "Completa el once inicial germano",
                        f"Selecciona cada posición libre en la cancha y escribe al titular verificado manteniendo tus {lives_label}.",
                    ),
                    (
                        "Descifra mediocampistas con pistas",
                        "Combina la era del derbi alemán con la bandera del jugador para cerrar todo el paquete de alineaciones germanas.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Examina el duelo francés sobre el tablero",
                        f"Fíjate en la formación, la temporada y los dorsales juveniles entre los {pack_total} {unit} de la Ligue 1.",
                    ),
                    (
                        "Rellena los once titulares galos",
                        f"Pulsa cada demarcación vacía y busca al jugador del acta oficial francesa con {lives_label} disponibles.",
                    ),
                    (
                        "Usa pistas de nacionalidad francófona",
                        "Identifica dorsales de cantera superiores al 30 y banderas africanas o sudamericanas para completar cada clásico francés.",
                    ),
                ],
            },
            "this_and_that": {
                "premier-league": [
                    (
                        "Lee los dos criterios ingleses",
                        f"Revisa las dos condiciones activas del tablero entre los {pack_total} {unit} verificados de la Premier League.",
                    ),
                    (
                        "Busca un jugador que cumpla ambos",
                        f"Introduce futbolistas que encajen en las dos pistas inglesas usando el autocompletado con {lives_label}.",
                    ),
                    (
                        "Usa pistas de posición o Revisar VAR",
                        "Activa pistas de demarcación o consulta Revisar VAR en cruces cerrados para despejar el paquete inglés.",
                    ),
                ],
                "la-liga": [
                    (
                        "Comprueba el doble filtro español",
                        f"Observa los dos requisitos simultáneos que plantea el reto dentro de los {pack_total} {unit} de LaLiga.",
                    ),
                    (
                        "Acierta el cruce en el mercado ibérico",
                        f"Selecciona un futbolista con historial validado en ambos criterios españoles cuidando tus {lives_label}.",
                    ),
                    (
                        "Apóyate en posición y verificación VAR",
                        "Cuando un cruce de LaLiga admita pocos nombres, pide la pista de posición o abre Revisar VAR sin perder el ritmo.",
                    ),
                ],
                "champions-league": [
                    (
                        "Examina la doble pista continental",
                        f"Identifica los dos clubes o banderas exigidos en esta cuadrícula entre los {pack_total} {unit} de Champions League.",
                    ),
                    (
                        "Conecta trayectorias europeas",
                        f"Elige en el buscador un jugador que haya cumplido ambos hitos UEFA dentro del margen de {lives_label}.",
                    ),
                    (
                        "Desbloquea pistas y auditoría VAR",
                        "Recurrir a la demarcación o a Revisar VAR resuelve cruces exigentes a lo largo del archivo continental.",
                    ),
                ],
                "europa-league": [
                    (
                        "Examina los dos criterios europeos",
                        f"Revisa los clubes o selecciones exigidos en esta cuadrícula entre los {pack_total} {unit} de la Europa League.",
                    ),
                    (
                        "Conecta trayectorias continentales",
                        f"Selecciona en el buscador un futbolista que cumpla ambas condiciones disponiendo de {lives_label}.",
                    ),
                    (
                        "Usa pistas o Revisar VAR",
                        "Apóyate en la pista de posición o en Revisar VAR para validar cruces complejos del archivo europeo.",
                    ),
                ],
                "world-cup": [
                    (
                        "Detecta las dos condiciones mundialistas",
                        f"Lee el par de criterios internacionales asignados entre los {pack_total} {unit} de la Copa del Mundo.",
                    ),
                    (
                        "Nombra un internacional válido",
                        f"Escribe un mundialista que reúna ambos requisitos históricos usando el selector rápido con {lives_label}.",
                    ),
                    (
                        "Consulta demarcación o Revisar VAR",
                        "En combinaciones con pocos candidatos mundialistas, la pista de posición y Revisar VAR mantienen vivo el recorrido.",
                    ),
                ],
                "serie-a": [
                    (
                        "Analiza el cruce táctico del Calcio",
                        f"Revisa las dos etiquetas activas en pantalla dentro de los {pack_total} {unit} documentados de la Serie A.",
                    ),
                    (
                        "Encuentra la coincidencia italiana",
                        f"Teclea un futbolista verificado que haya cumplido ambas condiciones en Italia administrando tus {lives_label}.",
                    ),
                    (
                        "Pide posición o revisa en VAR",
                        "Usa la ayuda de demarcación o Revisar VAR en casos limítrofes para completar toda la colección del Calcio.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Observa el par de filtros germanos",
                        f"Comprueba qué dos criterios de la Bundesliga se cruzan en este tablero de los {pack_total} {unit} alemanes.",
                    ),
                    (
                        "Selecciona el enlace de Bundesliga",
                        f"Busca un futbolista con ambos registros confirmados en Alemania antes de agotar tus {lives_label}.",
                    ),
                    (
                        "Combina pista posicional y VAR",
                        "Desvela la posición o verifica una respuesta disputada con Revisar VAR mientras avanzas por el archivo germano.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Revisa los dos requisitos franceses",
                        f"Fíjate en la pareja de criterios que define el desafío entre los {pack_total} {unit} verificados de la Ligue 1.",
                    ),
                    (
                        "Confirma un jugador del cruce galo",
                        f"Elige en el desplegable un futbolista que cumpla ambas condiciones en Francia con {lives_label} disponibles.",
                    ),
                    (
                        "Usa ayudas de puesto y Revisar VAR",
                        "Activa pistas de demarcación o Revisar VAR en cruces estrechos para completar todos los retos de Ligue 1.",
                    ),
                ],
            },
            "player_chain": {
                "premier-league": [
                    (
                        "Inspecciona los clubes ingleses revelados",
                        f"Observa las camisetas activas de esta trayectoria entre las {pack_total} {unit} verificadas de la Premier League.",
                    ),
                    (
                        "Nombra jugadores puente en Inglaterra",
                        f"Elige futbolistas que compartan todos los clubes mostrados para revelar país y posición con {lives_label}.",
                    ),
                    (
                        "Dispara al Jugador Misterioso",
                        "En cuanto encaje la cadena inglesa, introduce al protagonista oculto y encadena las trayectorias de Premier League.",
                    ),
                ],
                "la-liga": [
                    (
                        "Revisa el recorrido de clubes en España",
                        f"Comprueba los escudos revelados en la secuencia actual dentro de las {pack_total} {unit} de LaLiga.",
                    ),
                    (
                        "Conecta camisetas con puentes válidos",
                        f"Introduce futbolistas que hayan defendido todos los clubes activos en España cuidando tus {lives_label}.",
                    ),
                    (
                        "Resuelve al futbolista oculto",
                        "Acierta al Jugador Misterioso apenas deduzcas su carrera y supera todo el archivo español de cadenas.",
                    ),
                ],
                "champions-league": [
                    (
                        "Estudia la ruta continental abierta",
                        f"Mira qué clubes de la Champions League figuran en el paso inicial de estas {pack_total} {unit} europeas.",
                    ),
                    (
                        "Desbloquea pistas con jugadores puente",
                        f"Nombra futbolistas que hayan pasado por todas las camisetas europeas mostradas disponiendo de {lives_label}.",
                    ),
                    (
                        "Cierra la cadena europea al instante",
                        "Lanza tu apuesta por el Jugador Misterioso cuando el perfil UEFA quede claro para avanzar por el paquete.",
                    ),
                ],
                "europa-league": [
                    (
                        "Estudia los clubes iniciales",
                        f"Revisa los clubes de Europa League revelados al inicio de estas {pack_total} {unit} verificadas.",
                    ),
                    (
                        "Abre pistas con futbolistas puente",
                        f"Nombra jugadores que hayan vestido todas las camisetas activas conservando tus {lives_label}.",
                    ),
                    (
                        "Resuelve al Jugador Misterioso",
                        "Envía tu respuesta final en cuanto la secuencia de clubes europeos apunte a una sola carrera.",
                    ),
                ],
                "world-cup": [
                    (
                        "Examina la cadena internacional activa",
                        f"Revisa los clubes revelados en esta trayectoria mundialista entre las {pack_total} {unit} del archivo.",
                    ),
                    (
                        "Enlaza clubes con mundialistas puente",
                        f"Busca futbolistas que compartan los destinos mostrados para destapar nacionalidad y puesto con {lives_label}.",
                    ),
                    (
                        "Acierta al internacional misterioso",
                        "Resuelve el Jugador Misterioso en cuanto conectes su ruta y recorre la colección completa del Mundial.",
                    ),
                ],
                "serie-a": [
                    (
                        "Analiza las camisetas del Calcio",
                        f"Verifica los equipos italianos descubiertos en el turno actual dentro de las {pack_total} {unit} de la Serie A.",
                    ),
                    (
                        "Suma puentes con pasado en Italia",
                        f"Selecciona jugadores que hayan vestido todos esos escudos para abrir pistas de origen y rol con {lives_label}.",
                    ),
                    (
                        "Identifica al protagonista del Calcio",
                        "Remata con el Jugador Misterioso en cuanto reconozcas la trayectoria italiana y sigue por el paquete.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Comprueba los destinos germanos visibles",
                        f"Observa los clubes revelados en la carrera activa entre las {pack_total} {unit} verificadas de la Bundesliga.",
                    ),
                    (
                        "Usa puentes del fútbol alemán",
                        f"Introduce futbolistas que hayan jugado en todos los equipos activos para revelar pistas clave con {lives_label}.",
                    ),
                    (
                        "Descubre al Jugador Misterioso germano",
                        "Envía tu respuesta directa por el objetivo oculto apenas cierre la secuencia y completa el bloque alemán.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Observa la secuencia francesa abierta",
                        f"Revisa qué clubes de la Ligue 1 aparecen ya desbloqueados en estas {pack_total} {unit} del archivo galo.",
                    ),
                    (
                        "Conecta puentes del campeonato galo",
                        f"Nombra futbolistas que hayan militado en todos los clubes visibles para obtener país y posición con {lives_label}.",
                    ),
                    (
                        "Acierta la identidad misteriosa",
                        "Adivina al Jugador Misterioso en cuanto la trayectoria francesa encaje para superar todo el paquete.",
                    ),
                ],
                "brasileirao": [
                    (
                        "Revisa los clubes brasileños revelados",
                        f"Observa qué etapas del Brasileirão y Europa aparecen abiertas entre las {pack_total} {unit} verificadas.",
                    ),
                    (
                        "Enlaza puentes del fútbol brasileño",
                        f"Introduce jugadores que hayan vestido todos los escudos activos para desbloquear país y posición con {lives_label}.",
                    ),
                    (
                        "Resuelve al Jugador Misterioso",
                        "Envía tu respuesta directa apenas la secuencia brasileña confirme una carrera única.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "Estudia la ruta sudamericana inicial",
                        f"Comprueba qué clubes de Copa Libertadores y Europa figuran en estas {pack_total} {unit} verificadas.",
                    ),
                    (
                        "Conecta puentes de CONMEBOL",
                        f"Nombra futbolistas que hayan jugado en todos los clubes visibles para abrir nacionalidad y demarcación con {lives_label}.",
                    ),
                    (
                        "Adivina al Jugador Misterioso",
                        "Lanza el acierto directo en cuanto la trayectoria sudamericana señale a un solo futbolista.",
                    ),
                ],
            },
        }
        raw_steps = es_steps_by_mode[gid][league_slug]
    else:
        howto_name = f"How to Play {lname} {mname}"
        howto_desc = (
            f"Step-by-step instructions for playing {lname} {mname} "
            f"({pack_total} {unit}) on Playmaker."
        )
        en_steps_by_mode = {
            "top_transfers": {
                "premier-league": [
                    (
                        "Spot the Featured English Club",
                        f"Check which Premier League side headlines today's 10-slot record signings board across {pack_total} {unit}.",
                    ),
                    (
                        "Lock In English Transfer Records",
                        f"Search verified permanent signings in Euros (€) and place them on the board while protecting your {lives_label}.",
                    ),
                    (
                        "Leverage Fee & Year Clues",
                        "Reveal the transfer fee or signing year on tricky slots and sweep the Premier League pack without risking your daily streak.",
                    ),
                ],
                "la-liga": [
                    (
                        "Check the Spanish Club Prompt",
                        f"Inspect which La Liga team opens the leaderboard out of {pack_total} {unit} built from verified records.",
                    ),
                    (
                        "Fill the Top 10 Spanish Arrivals",
                        f"Type marquee permanent signings from Spanish football into the autocomplete before exhausting your {lives_label}.",
                    ),
                    (
                        "Use Era & Euro Fee Hints",
                        "Unlock signing-year or fee clues on deep-cut slots to clear La Liga boards at your own pace.",
                    ),
                ],
                "champions-league": [
                    (
                        "Identify the European Giant",
                        f"See which Champions League heavyweight anchors this 10-man transfer chart within {pack_total} {unit}.",
                    ),
                    (
                        "Name Continental Record Signings",
                        f"Select high-profile European club purchases from the dropdown and secure all ten ranks with {lives_label}.",
                    ),
                    (
                        "Unlock Continental Transfer Clues",
                        "Reveal the arrival year or exact Euro fee when stuck on lower ranks and move smoothly across Europe's elite boards.",
                    ),
                ],
                "europa-league": [
                    (
                        "Identify the Europa League Club",
                        f"Check which UEFA Europa League club headlines this 10-man transfer board across {pack_total} {unit}.",
                    ),
                    (
                        "Name Ten Permanent Signings",
                        f"Select verified Euro-fee arrivals from autocomplete and complete all ten ranks with {lives_label}.",
                    ),
                    (
                        "Use Year and Fee Clues",
                        "Reveal the signing year or exact Euro fee on tricky lower slots to sweep the Europa League archive.",
                    ),
                ],
                "world-cup": [
                    (
                        "Check the Featured World Cup Nation",
                        f"Look at the national flag and country prompt across {pack_total} {unit} tracking record transfers by nationality.",
                    ),
                    (
                        "Name the Nation's Ten Priciest Moves",
                        f"Pick internationals from that country in the search box to fill all ten Euro-ranked slots with {lives_label}.",
                    ),
                    (
                        "Reveal Transfer Year or Fee Hints",
                        "Use year and Euro-value hints on lower slots to finish the World Cup tour without touching your global streak.",
                    ),
                ],
                "serie-a": [
                    (
                        "Read the Featured Calcio Club",
                        f"Note which Italian side leads the top-10 signings table inside this {pack_total}-board Serie A archive.",
                    ),
                    (
                        "Enter Verified Italian Record Buys",
                        f"Match permanent Serie A acquisitions from the dropdown to each slot while guarding your {lives_label}.",
                    ),
                    (
                        "Tap Into Calcio Fee & Year Hints",
                        "Open fee or season hints to bridge classic 2000s splurges and modern arrivals across the Serie A pack.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Note the German Club on Deck",
                        f"Identify which Bundesliga club heads this transfer ranking from the {pack_total} {unit} in the German pack.",
                    ),
                    (
                        "Place Ten Permanent German Signings",
                        f"Select verified Bundesliga arrivals from the picker and complete every tier with {lives_label}.",
                    ),
                    (
                        "Check Fee & Season Clues",
                        "Reveal exact Euro fees or transfer seasons on tough lower slots to work cleanly through all Bundesliga boards.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Spot the French Club Headline",
                        f"Check which Ligue 1 club tops this 10-player signings list across {pack_total} {unit} from France.",
                    ),
                    (
                        "Complete the French Transfer List",
                        f"Pick permanent Ligue 1 signings from the dropdown to fill all ten slots inside your {lives_label}.",
                    ),
                    (
                        "Use Ligue 1 Fee & Year Clues",
                        "Unmask the transfer year or Euro fee on tight lower ranks to clear the French archive independently of daily mode.",
                    ),
                ],
                "brasileirao": [
                    (
                        "Spot the Featured Brazilian Club",
                        f"Check which Brasileirão heavyweight headlines this 10-slot signings chart across {pack_total} {unit}.",
                    ),
                    (
                        "Fill Ten Permanent Brazilian Signings",
                        f"Pick verified Euro-fee arrivals from autocomplete to lock all ten slots while protecting your {lives_label}.",
                    ),
                    (
                        "Use Transfer Year & Fee Clues",
                        "Reveal arrival years or exact Euro fees on lower slots to finish every Brasileirão board at your own pace.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "Check the Featured CONMEBOL Club",
                        f"See which Copa Libertadores powerhouse leads this 10-player transfer board out of {pack_total} {unit}.",
                    ),
                    (
                        "Name Ten Verified Record Arrivals",
                        f"Select permanent South American club signings in Euros (€) from the dropdown within {lives_label}.",
                    ),
                    (
                        "Unlock Fee & Season Hints",
                        "Open transfer-year or Euro-fee clues on deep-cut slots to clear the Libertadores transfer archive.",
                    ),
                ],
            },
            "top_scorers": {
                "premier-league": [
                    (
                        "Check the English Scoring Season",
                        f"See which Premier League campaign ({era}) is featured across {pack_total} {unit} in the English pack.",
                    ),
                    (
                        "Name All Ten English Goalscorers",
                        f"Pick strikers and wingers from that campaign via autocomplete to fill the {award} table within {lives_label}.",
                    ),
                    (
                        "Unlock Flag or Appearance Clues",
                        "Reveal a player's nationality or appearance count on lower slots to finish every Premier League season board.",
                    ),
                ],
                "la-liga": [
                    (
                        "Review the La Liga Campaign Year",
                        f"Look at the Spanish season header ({era}) inside this collection of {pack_total} {unit}.",
                    ),
                    (
                        "Fill the Ten-Man Pichichi Chart",
                        f"Enter prolific La Liga attackers from that season and lock each goal tally before spending your {lives_label}.",
                    ),
                    (
                        "Use Country & Match Count Hints",
                        "Open nationality or games-played clues on mid-table sharpshooters to complete the full La Liga pack.",
                    ),
                ],
                "champions-league": [
                    (
                        "Identify the European Campaign",
                        f"Check which Champions League edition ({era}) leads the board across {pack_total} {unit}.",
                    ),
                    (
                        "Name Ten Continental Marksmen",
                        f"Select UEFA group-stage and knockout scorers from the search box while keeping your {lives_label} intact.",
                    ),
                    (
                        "Reveal Nation or Appearance Hints",
                        "Use nationality and match-count clues to separate tied European scorers and sweep the continental archive.",
                    ),
                ],
                "europa-league": [
                    (
                        "Check the Europa League Season",
                        f"See which UEFA Europa League campaign ({era}) is live across {pack_total} verified {unit}.",
                    ),
                    (
                        "Name Ten Continental Scorers",
                        f"Pick group-stage and knockout marksmen from the search box while protecting your {lives_label}.",
                    ),
                    (
                        "Reveal Flag or Appearance Clues",
                        "Use nationality and match-count hints to separate tied scorers across all 14 verified campaigns.",
                    ),
                ],
                "world-cup": [
                    (
                        "Check the World Cup Edition",
                        f"Note which FIFA World Cup tournament ({era}) opens the chart across all {pack_total} {unit}.",
                    ),
                    (
                        "List the Tournament's Top Ten Scorers",
                        f"Type standout international finishers from that finals tournament and fill all ten {award} slots with {lives_label}.",
                    ),
                    (
                        "Use Nation & Games-Played Clues",
                        "Reveal the scorer's country or appearances to crack group-stage ties and clear every World Cup edition.",
                    ),
                ],
                "serie-a": [
                    (
                        "Spot the Featured Serie A Season",
                        f"Inspect the Calcio season year ({era}) drawn from {pack_total} {unit} of Italian scoring data.",
                    ),
                    (
                        "Complete the Capocannoniere Top 10",
                        f"Choose verified Italian-league forwards from the dropdown to unlock every scoring rank using {lives_label}.",
                    ),
                    (
                        "Tap Nationality & Appearance Clues",
                        "Unlock country or appearance hints on lower slots to finish every Serie A scoring table.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Read the Bundesliga Season Header",
                        f"Check which German campaign ({era}) is active among the {pack_total} {unit} in this pack.",
                    ),
                    (
                        "Name Ten Bundesliga Goalscorers",
                        f"Select clinical German-league finishers in the picker to lock all ten {award} spots with {lives_label}.",
                    ),
                    (
                        "Reveal Flag or Games Hints",
                        "Use nationality or appearance clues when a surprise breakout forward holds slots #7–#10.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Note the Ligue 1 Season Prompt",
                        f"See which French campaign ({era}) headlines the scoring list across {pack_total} {unit}.",
                    ),
                    (
                        "Fill the French Top-10 Scorers",
                        f"Enter verified Ligue 1 attackers from the search bar to complete the chart before losing your {lives_label}.",
                    ),
                    (
                        "Unlock Nation & Match Clues",
                        "Reveal country or appearance hints on stubborn lower slots to conquer the full French scoring pack.",
                    ),
                ],
            },
            "club_connect": {
                "premier-league": [
                    (
                        "Inspect the Opening English Signing",
                        f"Review Clue #1's transfer fee, year, and selling club from {pack_total} {unit} across Premier League teams.",
                    ),
                    (
                        "Guess the Buying English Club",
                        f"Identify which Premier League side signed the player shown and submit your pick within {lives_label}.",
                    ),
                    (
                        "Climb the Five-Clue Fee Ladder",
                        "Each miss unveils a pricier permanent signing by the same club—use the fee ramp to solve every English board.",
                    ),
                ],
                "la-liga": [
                    (
                        "Read Clue #1 From Spanish Transfers",
                        f"Check the lowest-fee opening player, transfer year, and origin club across {pack_total} {unit} in La Liga.",
                    ),
                    (
                        "Name the Spanish Buying Club",
                        f"Select the La Liga club behind that transfer record while protecting your {lives_label}.",
                    ),
                    (
                        "Connect Escalating Euro Signings",
                        "Additional clues step up toward the club's marquee signing, narrowing down the exact Spanish destination.",
                    ),
                ],
                "champions-league": [
                    (
                        "Examine the First European Clue",
                        f"Study the opening player's fee and transfer window across {pack_total} {unit} of Champions League regulars.",
                    ),
                    (
                        "Pick the Continental Buying Club",
                        f"Match the shared buyer among Europe's top clubs before running out of your {lives_label}.",
                    ),
                    (
                        "Trace the Five-Signing Escalation",
                        "Each extra clue jumps to a bigger UEFA-era purchase by the same club until the club identity clicks.",
                    ),
                ],
                "europa-league": [
                    (
                        "Read the Opening Transfer Clue",
                        f"Inspect the first player's Euro fee and arrival window across {pack_total} {unit} of Europa League clubs.",
                    ),
                    (
                        "Name the Shared Buying Club",
                        f"Identify the Europa League club that signed all revealed players before exhausting your {lives_label}.",
                    ),
                    (
                        "Follow the Five-Clue Ladder",
                        "Each revealed card climbs to a higher-fee permanent signing by the same European club.",
                    ),
                ],
                "serie-a": [
                    (
                        "Check the Opening Calcio Transfer",
                        f"Look at the starter clue's selling club, fee, and year within {pack_total} {unit} of Serie A clubs.",
                    ),
                    (
                        "Identify the Italian Buyer",
                        f"Enter the Serie A club that completed these permanent acquisitions inside your {lives_label}.",
                    ),
                    (
                        "Use Rising Calcio Fee Clues",
                        "Subsequent clues reveal costlier signings from the same Italian side to lock in the right answer.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Study Clue #1 From German Deals",
                        f"Inspect the opening signing's fee, season, and former club inside {pack_total} {unit} of Bundesliga clubs.",
                    ),
                    (
                        "Select the German Buying Side",
                        f"Choose the Bundesliga team that signed every player in the chain while preserving your {lives_label}.",
                    ),
                    (
                        "Follow the Five-Tier Fee Ramp",
                        "Missed guesses unlock progressively higher-fee German signings from that club to guide your final call.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Review the First French Transfer Clue",
                        f"Check the opening signing's cost, year, and prior club across {pack_total} {unit} in Ligue 1.",
                    ),
                    (
                        "Guess the Buying French Club",
                        f"Pick the Ligue 1 club linking all five transfers before exhausting your {lives_label}.",
                    ),
                    (
                        "Link Five Rising French Signings",
                        "Each clue climbs toward the club's headline fee so you can clear the full Ligue 1 club archive.",
                    ),
                ],
                "brasileirao": [
                    (
                        "Inspect Clue #1 From Brazil",
                        f"Review the opening signing's Euro fee, year, and selling club across {pack_total} {unit} in the Brasileirão.",
                    ),
                    (
                        "Guess the Buying Brazilian Club",
                        f"Identify which Brazilian giant completed these permanent deals before exhausting your {lives_label}.",
                    ),
                    (
                        "Follow the Five-Clue Fee Ramp",
                        "Each missed guess unveils a pricier permanent arrival by the same club to guide your final answer.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "Study the Opening CONMEBOL Clue",
                        f"Check Clue #1's transfer fee, arrival window, and origin club across {pack_total} {unit} in Copa Libertadores.",
                    ),
                    (
                        "Name the South American Buyer",
                        f"Pick the Copa Libertadores club linking every revealed signing while protecting your {lives_label}.",
                    ),
                    (
                        "Climb the Five-Signing Ladder",
                        "Additional clues escalate toward the club's record arrival until the mystery club clicks.",
                    ),
                ],
            },
            "linem_up": {
                "premier-league": [
                    (
                        "Survey the English Classic Pitch",
                        f"Study the tactical shape, shirt numbers, and visible starters in one of {pack_total} {unit} from England.",
                    ),
                    (
                        "Fill Every Missing English Starter",
                        f"Tap an empty pitch slot and choose the verified Premier League starter from the list within {lives_label}.",
                    ),
                    (
                        "Cross-Check Numbers & Flags",
                        "Pair shirt numbers with nationality hints on full-backs and holding midfielders to clear the English archive.",
                    ),
                ],
                "la-liga": [
                    (
                        "Read the Spanish Match Formation",
                        f"Inspect the fixture year, tactical layout, and visible squad numbers across {pack_total} {unit} in La Liga.",
                    ),
                    (
                        "Complete the Official Spanish XI",
                        f"Click open positions on the pitch and select each real starter from the match sheet with {lives_label}.",
                    ),
                    (
                        "Use Squad Numbers & Flag Clues",
                        "Combine Spanish-club shirt numbers with nationality hints to nail tricky wingers and center-backs.",
                    ),
                ],
                "champions-league": [
                    (
                        "Study the European Knockout Shape",
                        f"Examine the opponent, formation, and displayed shirt numbers inside {pack_total} {unit} of Champions League classics.",
                    ),
                    (
                        "Rebuild the UEFA Starting Eleven",
                        f"Select empty pitch positions and lock in each verified starter before spending your {lives_label}.",
                    ),
                    (
                        "Crack Midfield Slots With Clues",
                        "Match the tournament year against player nationalities and initials to finish Europe's greatest nights.",
                    ),
                ],
                "europa-league": [
                    (
                        "Read the Thursday-Night Knockout Sheet",
                        f"Check the final score, knockout round, and visible shirt numbers across {pack_total} {unit} of UEFA Europa League drama.",
                    ),
                    (
                        "Rebuild All Six Hidden Starters",
                        f"Click each masked defender, midfielder, or forward slot and pick the verified kick-off starter within {lives_label}.",
                    ),
                    (
                        "Use Club Pedigree & Nationality Clues",
                        "Pair tournament specialists like Sevilla, Atalanta, Villarreal, and Eintracht Frankfurt with flag and number clues to clear every board.",
                    ),
                ],
                "world-cup": [
                    (
                        "Inspect the World Cup Match Sheet",
                        f"Check the tournament year, formation, and 1–23 shirt numbers across {pack_total} {unit} of World Cup epics.",
                    ),
                    (
                        "Name All Eleven Internationals",
                        f"Tap each vacant spot on the pitch and pick the official FIFA starter using your {lives_label}.",
                    ),
                    (
                        "Use Tournament Numbers & Initials",
                        "Classic 1–11 tournament numbering plus initial hints make tough knockout-round defenders solvable.",
                    ),
                ],
                "serie-a": [
                    (
                        "Analyze the Italian Tactical Setup",
                        f"Spot whether the Calcio clash features a back three or back four across {pack_total} {unit} of Serie A matches.",
                    ),
                    (
                        "Fill the Serie A Starting Lineup",
                        f"Click vacant pitch markers and enter every verified starter while safeguarding your {lives_label}.",
                    ),
                    (
                        "Pair Calcio Numbers & Nationalities",
                        "High Italian shirt numbers paired with nationality clues quickly reveal wing-backs and playmakers.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Check the German Derby Formation",
                        f"Review the match scoreline, shape, and visible shirt numbers across {pack_total} {unit} in Germany.",
                    ),
                    (
                        "Complete the Bundesliga Starting XI",
                        f"Select open pitch slots and name each official starter from the match record with {lives_label}.",
                    ),
                    (
                        "Solve Deep Slots With Flag Hints",
                        "Combine the fixture season with nationality hints to fill midfield pivots and sweep the German pack.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Inspect the French Classic Setup",
                        f"Look at the formation, season, and academy shirt numbers in this pack of {pack_total} {unit} from France.",
                    ),
                    (
                        "Place All Eleven Ligue 1 Starters",
                        f"Tap empty positions on the pitch and pick each verified starter inside your {lives_label}.",
                    ),
                    (
                        "Use Francophone Flag & Number Clues",
                        "Squad numbers above #30 and African or South American flags quickly unlock breakout Ligue 1 starters.",
                    ),
                ],
            },
            "this_and_that": {
                "premier-league": [
                    (
                        "Read Both English Grid Criteria",
                        f"Check the two active Premier League conditions across this verified {pack_total}-puzzle grid pack.",
                    ),
                    (
                        "Name a Qualifying English Overlap",
                        f"Pick a footballer who satisfies both Premier League prompts via autocomplete while protecting your {lives_label}.",
                    ),
                    (
                        "Use Position Clues or Check VAR",
                        "Tap position hints or open Check VAR on tight English intersections to clear the full pack.",
                    ),
                ],
                "la-liga": [
                    (
                        "Check Both Spanish Grid Prompts",
                        f"Inspect the paired La Liga criteria displayed on the board across {pack_total} verified {unit}.",
                    ),
                    (
                        "Match a Valid Spanish Career",
                        f"Submit a player who meets both La Liga requirements in the search bar within {lives_label}.",
                    ),
                    (
                        "Lean on Position Hints & VAR",
                        "Reveal a valid player's position or trigger Check VAR on edge cases as you sweep La Liga.",
                    ),
                ],
                "champions-league": [
                    (
                        "Study the Continental Pair",
                        f"Examine both active Champions League criteria drawn from {pack_total} verified European {unit}.",
                    ),
                    (
                        "Pick a Dual-Criteria European Star",
                        f"Enter a player whose career ticks both UEFA boxes using autocomplete with {lives_label}.",
                    ),
                    (
                        "Unlock Clues or Verify via VAR",
                        "Use position hints or Check VAR on rare continental overlaps to conquer the Champions League grid.",
                    ),
                ],
                "europa-league": [
                    (
                        "Inspect Both European Criteria",
                        f"Read both active Europa League conditions drawn from {pack_total} verified {unit}.",
                    ),
                    (
                        "Pick a Matching Player",
                        f"Enter a player whose career satisfies both criteria using autocomplete within your {lives_label}.",
                    ),
                    (
                        "Use Hints or Check VAR",
                        "Reveal position clues or run Check VAR on rare cross-league intersections across the pack.",
                    ),
                ],
                "world-cup": [
                    (
                        "Review Both World Cup Conditions",
                        f"Read the two international grid criteria active inside this {pack_total}-puzzle World Cup archive.",
                    ),
                    (
                        "Submit a Qualifying International",
                        f"Type a World Cup footballer matching both prompts in the dropdown while guarding your {lives_label}.",
                    ),
                    (
                        "Tap Position Hints & Check VAR",
                        "Unlock positional clues or consult Check VAR on narrow tournament overlaps to clear every board.",
                    ),
                ],
                "serie-a": [
                    (
                        "Inspect the Calcio Grid Pair",
                        f"Check the two Serie A criteria linked on this board across {pack_total} verified Italian {unit}.",
                    ),
                    (
                        "Name a Matching Calcio Player",
                        f"Choose a footballer who fulfilled both Italian conditions from the picker inside {lives_label}.",
                    ),
                    (
                        "Use Position Clues & VAR Review",
                        "Open position hints or Check VAR on tricky Serie A intersections to finish the full Calcio pack.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Read the German Grid Conditions",
                        f"Look at the two Bundesliga prompts paired on screen across {pack_total} verified {unit}.",
                    ),
                    (
                        "Select a Valid Bundesliga Link",
                        f"Search for a player who checks both German boxes before spending your {lives_label}.",
                    ),
                    (
                        "Apply Position Clues or Check VAR",
                        "Reveal position hints or verify disputed German career records with Check VAR as you progress.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Check Both French Grid Prompts",
                        f"Spot the two Ligue 1 criteria active in this challenge out of {pack_total} verified {unit}.",
                    ),
                    (
                        "Enter a Valid French Overlap",
                        f"Pick a footballer satisfying both Ligue 1 prompts via autocomplete while managing {lives_label}.",
                    ),
                    (
                        "Use Position Hints & Check VAR",
                        "Lean on positional clues or Check VAR on tight French intersections to clear the full pack.",
                    ),
                ],
            },
            "player_chain": {
                "premier-league": [
                    (
                        "Inspect the Revealed English Clubs",
                        f"Review the active club badges in this Premier League career path across {pack_total} {unit}.",
                    ),
                    (
                        "Name English Bridge Players",
                        f"Submit players who represented every revealed club to unlock nationality and position clues within {lives_label}.",
                    ),
                    (
                        "Solve the Premier League Target",
                        "Fire an instant-win guess for the Mystery Player as soon as the English club chain clicks.",
                    ),
                ],
                "la-liga": [
                    (
                        "Study the Spanish Club Sequence",
                        f"Examine the revealed clubs in this La Liga career chain drawn from {pack_total} verified {unit}.",
                    ),
                    (
                        "Link Clubs With Bridge Players",
                        f"Name footballers who played for every active Spanish-era club to reveal extra clues with {lives_label}.",
                    ),
                    (
                        "Lock In the Mystery La Liga Star",
                        "Guess the Mystery Player immediately once the career path points to a single Spanish-league name.",
                    ),
                ],
                "champions-league": [
                    (
                        "Check the European Club Trail",
                        f"Look at the revealed Champions League clubs in this chain across {pack_total} continental {unit}.",
                    ),
                    (
                        "Unlock Clues via Bridge Picks",
                        f"Enter players who wore every active jersey to uncover nationality and role hints inside {lives_label}.",
                    ),
                    (
                        "Crack the Continental Mystery Player",
                        "Submit the Mystery Player as soon as the UEFA club sequence narrows down to one career.",
                    ),
                ],
                "europa-league": [
                    (
                        "Inspect the Europa League Trail",
                        f"Study the revealed Europa League clubs in this sequence across {pack_total} verified {unit}.",
                    ),
                    (
                        "Unlock Clues via Bridge Picks",
                        f"Name players who wore every active shirt to reveal nationality and role hints inside {lives_label}.",
                    ),
                    (
                        "Solve the Mystery Player",
                        "Submit the Mystery Player as soon as the European club chain narrows to a single career.",
                    ),
                ],
                "world-cup": [
                    (
                        "Inspect the International Club Path",
                        f"Review the clubs revealed so far in this World Cup star's career across {pack_total} {unit}.",
                    ),
                    (
                        "Connect Stops With Bridge Players",
                        f"Name footballers who shared every active club to unlock country and position hints with {lives_label}.",
                    ),
                    (
                        "Name the World Cup Mystery Player",
                        "Take your instant-win shot at the Mystery Player once the tournament star's journey clicks.",
                    ),
                ],
                "serie-a": [
                    (
                        "Read the Calcio Club Chain",
                        f"Check the revealed Italian-era clubs opening this puzzle inside {pack_total} Serie A {unit}.",
                    ),
                    (
                        "Bridge Every Active Calcio Club",
                        f"Pick players who featured for all listed teams to unlock nationality and position clues within {lives_label}.",
                    ),
                    (
                        "Identify the Mystery Calcio Player",
                        "Fire your guess for the Mystery Player as soon as the Serie A career trail becomes unmistakable.",
                    ),
                ],
                "bundesliga": [
                    (
                        "Review the German Club Sequence",
                        f"Inspect the revealed clubs in this Bundesliga career chain across {pack_total} verified {unit}.",
                    ),
                    (
                        "Use Bundesliga Bridge Players",
                        f"Name players who represented every active club to expose nationality and role clues with {lives_label}.",
                    ),
                    (
                        "Solve the Bundesliga Mystery Target",
                        "Submit an instant-win guess for the Mystery Player once the German club ladder locks in.",
                    ),
                ],
                "ligue-1": [
                    (
                        "Check the French Career Trail",
                        f"Look at the revealed clubs in this Ligue 1 chain out of {pack_total} verified {unit}.",
                    ),
                    (
                        "Link Stops With French Bridges",
                        f"Enter footballers who played for every active club to unlock nationality and position hints inside {lives_label}.",
                    ),
                    (
                        "Guess the Ligue 1 Mystery Player",
                        "Call the Mystery Player as soon as the French club sequence narrows to one unmistakable career.",
                    ),
                ],
                "brasileirao": [
                    (
                        "Inspect the Brazilian Career Trail",
                        f"Check the revealed Brasileirão and European clubs in this chain out of {pack_total} verified {unit}.",
                    ),
                    (
                        "Link Stops With Brazilian Bridges",
                        f"Enter footballers who played for every active club to unlock nationality and position clues within {lives_label}.",
                    ),
                    (
                        "Call the Brasileirão Mystery Player",
                        "Submit an instant-win guess once the club ladder narrows to one unmistakable career.",
                    ),
                ],
                "copa-libertadores": [
                    (
                        "Read the South American Club Trail",
                        f"Inspect the unlocked CONMEBOL and European stops across {pack_total} verified {unit}.",
                    ),
                    (
                        "Connect Clubs With CONMEBOL Bridges",
                        f"Name players who represented every active club to reveal nationality and position inside {lives_label}.",
                    ),
                    (
                        "Solve the Libertadores Mystery Star",
                        "Call the Mystery Player directly as soon as the South American career path locks in.",
                    ),
                ],
            },
        }
        raw_steps = en_steps_by_mode[gid][league_slug]

    adapted_steps = [{"name": s_name, "text": s_text} for s_name, s_text in raw_steps]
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
    locale_cfg = get_locale_config(lang)
    code = locale_cfg["code"]
    is_es = code == "es"
    is_pt = code == "pt"
    lmeta = LEAGUE_META[entry["league_slug"]]
    lname = lmeta["name_pt"] if is_pt else (lmeta["name_es"] if is_es else lmeta["name_en"])
    mname = mode["name_pt"] if is_pt else (mode["name_es"] if is_es else mode["name_en"])
    canonical_path = (
        entry["pt_path"] if is_pt else (entry["es_path"] if is_es else entry["en_path"])
    )
    canonical_url = f"{SITE_URL}{canonical_path}"
    url_prefix = locale_cfg.get("urlPrefix", "")
    home_url = f"{SITE_URL}{url_prefix}/" if url_prefix else f"{SITE_URL}/"
    leagues_url = f"{SITE_URL}{get_locale_route(code, 'leagues', f'{url_prefix}/leagues')}/"
    hub_url = (
        f"{SITE_URL}{lmeta['hub_pt'] if is_pt else (lmeta['hub_es'] if is_es else lmeta['hub_en'])}"
    )
    leaf_label = mname if (is_es or is_pt) else f"{lname} {mname}"

    supports_pnp = bool(game_meta.get("supportsPassAndPlay", False))
    play_mode = ["SinglePlayer", "MultiPlayer"] if supports_pnp else "SinglePlayer"
    number_of_players = {
        "@type": "QuantitativeValue",
        "minValue": 1,
        "maxValue": 2 if supports_pnp else 1,
    }
    in_language = locale_cfg["htmlLang"]
    genre = (
        ["Trivia de Futebol", "Quiz Esportivo", "Jogo de Navegador"]
        if is_pt
        else (
            ["Trivia", "Deportes"]
            if is_es
            else ["Football Trivia", "Soccer Quiz", "Browser Puzzle Game"]
        )
    )
    home_crumb = "Início" if is_pt else ("Inicio" if is_es else "Home")
    leagues_crumb = "Ligas" if (is_es or is_pt) else "Leagues"
    breadcrumb_nodes = [
        (home_crumb, home_url),
        (leagues_crumb, leagues_url),
        (lname, hub_url),
        (leaf_label, canonical_url),
    ]
    og_img_lang = code

    graph = [
        build_organization_node(games=games, lang=code),
        build_website_node(lang=code),
        {
            "@type": "VideoGame",
            "@id": f"{canonical_url}#game",
            "name": f"{lname} {mname} — Playmaker",
            "url": canonical_url,
            "description": desc,
            "inLanguage": in_language,
            "genre": genre,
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
            "isPartOf": {"@id": get_website_id(code)},
            "image": f"{SITE_URL}/assets/og/game-{mode['game_id']}-{og_img_lang}.png",
            "datePublished": DATE_PUBLISHED,
            "dateModified": date_modified,
        },
        build_breadcrumb_node(breadcrumb_nodes),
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


def _build_verified_factoids(root_dir, league_slug, game_id, records, is_es, lang=None):
    """Build 4 league-and-mode-specific verified Transfermarkt historical factoids strictly from pack JSONs and records."""
    effective_lang = lang or ("es" if is_es else "en")
    lmeta = LEAGUE_META[league_slug]
    if game_id in EXPANSION_MODES:
        puzzles = _load_pack_puzzles(root_dir, league_slug, game_id)
        return build_expansion_factoids(puzzles, league_slug, lmeta, game_id, is_es)
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    award = lmeta["award_es"] if is_es else lmeta["award_en"]
    prep_es = lmeta["prep_es"]
    factoids = []

    if game_id == "top_transfers":
        puzzles = _load_pack_puzzles(root_dir, league_slug, "top_transfers")
        all_deals = []
        board_tops = []
        board_tenths = []
        sellers = {}
        years = []
        for p in puzzles:
            pdata = p.get("data", {})
            board_name = pdata.get("name", "")
            transfers = pdata.get("transfers") or []
            if not board_name or not transfers:
                continue
            if is_es and league_slug == "world-cup":
                board_name = translate_nationality_es(board_name)
            t0 = transfers[0]
            board_tops.append(
                (
                    float(t0.get("transfer_fee") or 0),
                    board_name,
                    t0["player_name"],
                    t0.get("from_club_name", ""),
                    t0.get("to_club_name", ""),
                    str(t0.get("transfer_date", ""))[:4],
                )
            )
            if len(transfers) >= 10:
                t9 = transfers[9]
                board_tenths.append(
                    (
                        float(t9.get("transfer_fee") or 0),
                        board_name,
                        t9["player_name"],
                        str(t9.get("transfer_date", ""))[:4],
                    )
                )
            for t in transfers:
                fee = float(t.get("transfer_fee") or 0)
                yr = str(t.get("transfer_date", ""))[:4]
                if yr.isdigit():
                    years.append(int(yr))
                frm = t.get("from_club_name", "")
                if frm:
                    sellers[frm] = sellers.get(frm, 0) + 1
                all_deals.append(
                    (fee, board_name, t["player_name"], frm, t.get("to_club_name", ""), yr)
                )
        board_tops.sort(key=lambda x: (-x[0], x[1]))
        board_tenths.sort(key=lambda x: (-x[0], x[1]))
        top_seller = max(sellers.items(), key=lambda kv: (kv[1], kv[0])) if sellers else None
        yr_span = f"{min(years)}–{max(years)}" if years else ""
        # Distinct league-specific runner-up seller and earliest/latest record deals
        sorted_sellers = sorted(sellers.items(), key=lambda kv: (-kv[1], kv[0]))
        earliest_deal = min(
            (d for d in all_deals if d[5].isdigit()),
            key=lambda d: (int(d[5]), -d[0]),
            default=None,
        )
        latest_deal = max(
            (d for d in all_deals if d[5].isdigit()),
            key=lambda d: (int(d[5]), d[0]),
            default=None,
        )

        if is_es:
            heading_map = {
                "premier-league": "Datos Históricos del Mercado Inglés",
                "la-liga": "Hitos Verificados de Traspasos en LaLiga",
                "champions-league": "Cifras Clave del Mercado de Champions",
                "europa-league": "Cifras Clave del Mercado de Europa League",
                "world-cup": "Récords Verificados por Selección Mundialista",
                "serie-a": "Referencias Históricas del Mercado del Calcio",
                "bundesliga": "Marcas Verificadas de Fichajes en Alemania",
                "ligue-1": "Registros Destacados del Mercado Francés",
                "brasileirao": "Hitos Verificados del Mercado Brasileño",
                "copa-libertadores": "Récords Verificados del Mercado de Libertadores",
            }
            es_top_labels = {
                "premier-league": "Cima financiera en Inglaterra",
                "la-liga": "Techo histórico en España",
                "champions-league": "Operaciones cumbre en Europa",
                "europa-league": "Fichajes techo en Europa League",
                "world-cup": "Picos mundialistas por país",
                "serie-a": "Máximas inversiones del Calcio",
                "bundesliga": "Fichajes cumbre en Alemania",
                "ligue-1": "Récords del mercado galo",
                "brasileirao": "Techos de inversión en Brasil",
                "copa-libertadores": "Fichajes cumbre en Sudamérica",
            }
            es_tenth_labels = {
                "premier-league": "Barrera #10 inglesa",
                "la-liga": "Corte #10 ibérico",
                "champions-league": "Umbral #10 europeo",
                "europa-league": "Corte #10 en Europa League",
                "world-cup": "Listón #10 internacional",
                "serie-a": "Filtro #10 italiano",
                "bundesliga": "Exigencia #10 germana",
                "ligue-1": "Límite #10 francés",
                "brasileirao": "Umbral #10 brasileño",
                "copa-libertadores": "Corte #10 en Libertadores",
            }
            if len(board_tops) >= 2:
                f1, b1, p1, fr1, to1, y1 = board_tops[0]
                f2, b2, p2, fr2, to2, y2 = board_tops[1]
                factoids.append(
                    f"{es_top_labels[league_slug]}: {p1} ({_format_fee_eur(f1)}, {b1}, {y1}) y {p2} ({_format_fee_eur(f2)}, {b2}, {y2}) lideran los techos de inversión."
                )
            if len(board_tops) >= 4:
                f3, b3, p3, _, _, y3 = board_tops[2]
                f4, b4, p4, _, _, y4 = board_tops[3]
                factoids.append(
                    f"Referencias adicionales {prep_es} {lname}: {p3} ({_format_fee_eur(f3)}, {b3}, {y3}) y {p4} ({_format_fee_eur(f4)}, {b4}, {y4}) completan el grupo líder."
                )
            if board_tenths:
                f10, b10, p10, y10 = board_tenths[0]
                factoids.append(
                    f"{es_tenth_labels[league_slug]}: en {b10}, la décima plaza ({p10}, {y10}) exige {_format_fee_eur(f10)}."
                )
            if top_seller:
                second_seller_note = (
                    f" junto a {sorted_sellers[1][0]} ({sorted_sellers[1][1]})"
                    if len(sorted_sellers) >= 2
                    else ""
                )
                factoids.append(
                    f"Clubes de origen más repetidos en {lname}: {top_seller[0]} aporta {top_seller[1]} fichajes{second_seller_note}."
                )
            if earliest_deal and latest_deal:
                factoids.append(
                    f"Rango cronológico {prep_es} {lname} ({yr_span}): desde {earliest_deal[2]} ({_format_fee_eur(earliest_deal[0])}, {earliest_deal[1]}, {earliest_deal[5]}) hasta {latest_deal[2]} ({_format_fee_eur(latest_deal[0])}, {latest_deal[1]}, {latest_deal[5]})."
                )
            if len(board_tops) >= 6:
                f5, b5, p5, _, _, y5 = board_tops[4]
                f6, b6, p6, _, _, y6 = board_tops[5]
                factoids.append(
                    f"Profundidad en {lname} ({len(all_deals)} fichajes en {len(puzzles)} tableros): destacan también {p5} ({_format_fee_eur(f5)}, {b5}, {y5}) y {p6} ({_format_fee_eur(f6)}, {b6}, {y6})."
                )
        else:
            heading_map = {
                "premier-league": "Verified Premier League Transfer Milestones",
                "la-liga": "La Liga Transfer Archive Highlights",
                "champions-league": "Champions League Market Benchmarks",
                "europa-league": "UEFA Europa League Market Benchmarks",
                "world-cup": "World Cup Nation Transfer Landmarks",
                "serie-a": "Serie A Historic Transfer Benchmarks",
                "bundesliga": "Bundesliga Verified Signing Milestones",
                "ligue-1": "Ligue 1 Transfer Record Highlights",
                "brasileirao": "Brasileirão Verified Transfer Milestones",
                "copa-libertadores": "Copa Libertadores Transfer Record Highlights",
            }
            if len(board_tops) >= 2:
                f1, b1, p1, fr1, to1, y1 = board_tops[0]
                f2, b2, p2, fr2, to2, y2 = board_tops[1]
                factoids.append(
                    f"{lname} ceiling deals: {p1} ({_format_fee_eur(f1)}, {b1}, {y1}) and {p2} ({_format_fee_eur(f2)}, {b2}, {y2}) set the two highest board peaks."
                )
            if len(board_tops) >= 4:
                f3, b3, p3, _, _, y3 = board_tops[2]
                f4, b4, p4, _, _, y4 = board_tops[3]
                factoids.append(
                    f"Next-tier {lname} benchmarks: {p3} ({_format_fee_eur(f3)}, {b3}, {y3}) and {p4} ({_format_fee_eur(f4)}, {b4}, {y4}) anchor additional club records."
                )
            if board_tenths:
                f10, b10, p10, y10 = board_tenths[0]
                factoids.append(
                    f"Steepest #10 cutoff in {lname}: {b10}'s tenth-ranked arrival ({p10}, {y10}) still required {_format_fee_eur(f10)}."
                )
            if top_seller:
                second_seller_note = (
                    f", ahead of {sorted_sellers[1][0]} ({sorted_sellers[1][1]})"
                    if len(sorted_sellers) >= 2
                    else ""
                )
                factoids.append(
                    f"Top selling clubs in {lname}: {top_seller[0]} supplies {top_seller[1]} tracked signings{second_seller_note}."
                )
            if earliest_deal and latest_deal:
                factoids.append(
                    f"Timeline bookends ({yr_span}): {earliest_deal[2]} ({_format_fee_eur(earliest_deal[0])}, {earliest_deal[1]}, {earliest_deal[5]}) through {latest_deal[2]} ({_format_fee_eur(latest_deal[0])}, {latest_deal[1]}, {latest_deal[5]})."
                )
            if years:
                factoids.append(
                    f"{lname} depth: {len(all_deals)} verified permanent deals mapped across {len(puzzles)} playable boards."
                )
        return heading_map[league_slug], factoids

    if game_id == "top_scorers":
        if league_slug == "world-cup":
            entries = [
                (e["selected_target"].replace("FIFA World Cup ", ""), e.get("scorers") or [])
                for e in (records.get("wc_scorers") or [])
            ]
        else:
            puzzles = _load_pack_puzzles(root_dir, league_slug, "top_scorers")
            entries = [
                (
                    str(p.get("data", {}).get("name", ""))
                    .replace(f"{lmeta['name_en']} ", "")
                    .replace("UEFA Champions League ", "")
                    .replace("LaLiga ", "")
                    .replace("La Liga ", ""),
                    p.get("data", {}).get("scorers") or [],
                )
                for p in puzzles
            ]
        entries = [(lbl, sc) for lbl, sc in entries if sc]
        winner_counts = {}
        highest_tenth = None
        peak_entry = None
        total_rows = 0
        club_appearances = {}
        for lbl, sc in entries:
            total_rows += len(sc)
            wname = sc[0]["player_name"]
            winner_counts[wname] = winner_counts.get(wname, 0) + 1
            top_g = int(sc[0].get("goals") or 0)
            if peak_entry is None or top_g > peak_entry[0]:
                peak_entry = (top_g, lbl, sc[:3])
            for s in sc:
                cn = s.get("club_name") or s.get("nationality") or ""
                if is_es and league_slug == "world-cup" and cn:
                    cn = translate_nationality_es(cn)
                if cn:
                    club_appearances[cn] = club_appearances.get(cn, 0) + 1
            if len(sc) >= 10:
                c10_raw = sc[9].get("club_name") or sc[9].get("nationality", "")
                if is_es and league_slug == "world-cup" and c10_raw:
                    c10_raw = translate_nationality_es(c10_raw)
                cand = (
                    int(sc[9].get("goals") or 0),
                    lbl,
                    sc[9]["player_name"],
                    c10_raw,
                )
                if highest_tenth is None or cand[0] > highest_tenth[0]:
                    highest_tenth = cand
        repeat_winners = sorted(
            [(cnt, name) for name, cnt in winner_counts.items() if cnt >= 2],
            key=lambda x: (-x[0], x[1]),
        )
        top_clubs_sc = sorted(club_appearances.items(), key=lambda kv: (-kv[1], kv[0]))
        latest_lbl, latest_sc = entries[0] if entries else ("", [])
        oldest_lbl, oldest_sc = entries[-1] if entries else ("", [])

        if is_es:
            heading_map = {
                "premier-league": "Datos Verificados del Archivo Goleador Inglés",
                "la-liga": "Hitos Goleadores Verificados de LaLiga",
                "champions-league": "Cifras Goleadoras de la Champions League",
                "europa-league": "Cifras Goleadoras de la UEFA Europa League",
                "world-cup": "Claves Históricas de la Bota de Oro Mundialista",
                "serie-a": "Referencias del Capocannoniere en la Serie A",
                "bundesliga": "Registros de la Torjägerkanone Alemana",
                "ligue-1": "Marcas Goleadoras Verificadas de la Ligue 1",
            }
            if latest_sc and len(latest_sc) >= 3:
                s1, s2, s3 = latest_sc[0], latest_sc[1], latest_sc[2]
                factoids.append(
                    f"Podio reciente {prep_es} {lname} ({latest_lbl}): {s1['player_name']} ({s1['goals']}), {s2['player_name']} ({s2['goals']}) y {s3['player_name']} ({s3['goals']}) encabezaron la tabla."
                )
            if peak_entry and len(peak_entry[2]) >= 3:
                _, plbl, ptop = peak_entry
                factoids.append(
                    f"Cima goleadora {prep_es} {lname} ({plbl}): {ptop[0]['player_name']} ({ptop[0]['goals']}) superó a {ptop[1]['player_name']} ({ptop[1]['goals']}) y {ptop[2]['player_name']} ({ptop[2]['goals']})."
                )
            if repeat_winners:
                top_rep = ", ".join(f"{nm} ({cnt}×)" for cnt, nm in repeat_winners[:4])
                factoids.append(f"Reincidentes del {award} en {lname}: {top_rep}.")
            if oldest_sc and len(oldest_sc) >= 2:
                o1, o2 = oldest_sc[0], oldest_sc[1]
                factoids.append(
                    f"Apertura del archivo {prep_es} {lname} ({oldest_lbl}): {o1['player_name']} ({o1['goals']} goles) y {o2['player_name']} ({o2['goals']}) marcaron el pulso inicial."
                )
            if highest_tenth:
                g10, lbl10, p10, c10 = highest_tenth
                factoids.append(
                    f"Umbral #10 más alto {prep_es} {lname}: en {lbl10} hicieron falta {g10} goles para figurar décimo ({p10}, {c10})."
                )
            if len(top_clubs_sc) >= 2:
                es_table_unit = "ediciones" if league_slug == "world-cup" else "tablas"
                factoids.append(
                    f"Clubes protagonistas en {lname}: {top_clubs_sc[0][0]} ({top_clubs_sc[0][1]} entradas) y {top_clubs_sc[1][0]} ({top_clubs_sc[1][1]}) lideran las {len(entries)} {es_table_unit} ({total_rows} registros)."
                )
        else:
            heading_map = {
                "premier-league": "Verified Premier League Golden Boot Benchmarks",
                "la-liga": "La Liga Pichichi Archive Highlights",
                "champions-league": "Champions League Scoring Milestones",
                "europa-league": "UEFA Europa League Scoring Milestones",
                "world-cup": "World Cup Golden Boot Archive Notes",
                "serie-a": "Serie A Capocannoniere Benchmarks",
                "bundesliga": "Bundesliga Torjägerkanone Highlights",
                "ligue-1": "Ligue 1 Scoring Record Notes",
            }
            if latest_sc and len(latest_sc) >= 3:
                s1, s2, s3 = latest_sc[0], latest_sc[1], latest_sc[2]
                factoids.append(
                    f"Latest {lname} podium ({latest_lbl}): {s1['player_name']} ({s1['goals']}), {s2['player_name']} ({s2['goals']}), and {s3['player_name']} ({s3['goals']}) led the scoring race."
                )
            if peak_entry and len(peak_entry[2]) >= 2:
                _, plbl, ptop = peak_entry
                factoids.append(
                    f"Peak {lname} campaign ({plbl}): {ptop[0]['player_name']} ({ptop[0]['goals']} goals) outpaced runner-up {ptop[1]['player_name']} ({ptop[1]['goals']} goals)."
                )
            if repeat_winners:
                top_rep = ", ".join(f"{nm} ({cnt}×)" for cnt, nm in repeat_winners[:4])
                factoids.append(f"Multi-time {lname} {award} leaders: {top_rep}.")
            elif oldest_sc:
                o1 = oldest_sc[0]
                factoids.append(
                    f"Archive opener ({oldest_lbl}): {o1['player_name']} topped the standings with {o1['goals']} goals ({o1.get('nationality') or o1.get('club_name', '')})."
                )
            if highest_tenth:
                g10, lbl10, p10, c10 = highest_tenth
                factoids.append(
                    f"Highest #10 threshold in {lname}: {lbl10} demanded {g10} goals just to place tenth ({p10}, {c10})."
                )
            if len(top_clubs_sc) >= 2:
                factoids.append(
                    f"Most represented sides in {lname} top-10 charts: {top_clubs_sc[0][0]} ({top_clubs_sc[0][1]} entries) and {top_clubs_sc[1][0]} ({top_clubs_sc[1][1]}) across {len(entries)} tables ({total_rows} scorers)."
                )
        return heading_map[league_slug], factoids

    if game_id == "club_connect":
        puzzles = _load_pack_puzzles(root_dir, league_slug, "club_connect")
        max_gap = None
        max_span = None
        lowest_open = None
        highest_anchor = None
        feeders = {}
        total_clues = 0
        club_names = []
        for p in puzzles:
            pdata = p.get("data", {})
            club = pdata.get("club", "")
            players = pdata.get("players") or []
            if not club or len(players) < 2:
                continue
            club_names.append(club)
            total_clues += len(players)
            sp = sorted(players, key=lambda x: float(x.get("transfer_fee") or 0))
            lo, hi = sp[0], sp[-1]
            lo_f = float(lo.get("transfer_fee") or 0)
            hi_f = float(hi.get("transfer_fee") or 0)
            gap = hi_f - lo_f
            if max_gap is None or gap > max_gap[0]:
                max_gap = (gap, club, lo["player_name"], lo_f, hi["player_name"], hi_f)
            if lowest_open is None or lo_f < lowest_open[0]:
                lowest_open = (lo_f, club, lo["player_name"], str(lo.get("transfer_date", ""))[:4])
            if highest_anchor is None or hi_f > highest_anchor[0]:
                highest_anchor = (
                    hi_f,
                    club,
                    hi["player_name"],
                    hi.get("from_club_name", ""),
                    str(hi.get("transfer_date", ""))[:4],
                )
            yrs = [
                int(str(pl.get("transfer_date", ""))[:4])
                for pl in sp
                if str(pl.get("transfer_date", ""))[:4].isdigit()
            ]
            if yrs:
                span = max(yrs) - min(yrs)
                if max_span is None or span > max_span[0]:
                    max_span = (span, club, min(yrs), max(yrs))
            for pl in sp:
                frm = pl.get("from_club_name", "")
                if frm:
                    feeders[frm] = feeders.get(frm, 0) + 1
        sorted_feeders = sorted(feeders.items(), key=lambda kv: (-kv[1], kv[0]))
        top_feeder = sorted_feeders[0] if sorted_feeders else None

        if is_es:
            heading_map = {
                "premier-league": "Claves Verificadas de Clubes de Premier League",
                "la-liga": "Patrones de Mercado en Conexión de LaLiga",
                "champions-league": "Radiografía de Clubes de Champions League",
                "europa-league": "Radiografía de Clubes de Europa League",
                "serie-a": "Referencias de Fichajes en Conexión del Calcio",
                "bundesliga": "Datos de Traspasos en Clubes de Bundesliga",
                "ligue-1": "Tendencias de Fichajes en Clubes de Ligue 1",
                "brasileirao": "Claves de Fichajes en Clubes del Brasileirão",
                "copa-libertadores": "Radiografía de Clubes de Copa Libertadores",
            }
            if max_gap:
                _, cl, lon, lof, hin, hif = max_gap
                factoids.append(
                    f"Mayor salto entre pista #1 y #5 en {lname}: {cl} escala desde {lon} ({_format_fee_eur(lof)}) hasta {hin} ({_format_fee_eur(hif)})."
                )
            if highest_anchor:
                hif, cl, hin, hfrm, hyr = highest_anchor
                factoids.append(
                    f"Pista #5 más alta de {lname}: {hin} llegó a {cl} desde {hfrm} en {hyr} por {_format_fee_eur(hif)}."
                )
            if max_span:
                sp_y, cl, y0, y1 = max_span
                factoids.append(
                    f"Amplitud histórica más larga: el tablero de {cl} enlaza fichajes repartidos en {sp_y} años ({y0}–{y1})."
                )
            if lowest_open:
                lof, cl, lon, yr = lowest_open
                factoids.append(
                    f"Pista inicial más contenida del paquete: {lon} ({_format_fee_eur(lof)}, {yr}) abre el reto de {cl}."
                )
            if top_feeder:
                second_f = (
                    f" y {sorted_feeders[1][0]} ({sorted_feeders[1][1]})"
                    if len(sorted_feeders) >= 2
                    else ""
                )
                factoids.append(
                    f"Clubes proveedores clave en {lname}: {top_feeder[0]} ({top_feeder[1]}){second_f} alimentan las {total_clues} pistas repartidas en {len(club_names)} equipos."
                )
        else:
            heading_map = {
                "premier-league": "Premier League Club Connect Benchmarks",
                "la-liga": "La Liga Club Connect Market Notes",
                "champions-league": "Champions League Club Connect Highlights",
                "europa-league": "UEFA Europa League Club Connect Highlights",
                "serie-a": "Serie A Club Connect Transfer Notes",
                "bundesliga": "Bundesliga Club Connect Benchmarks",
                "ligue-1": "Ligue 1 Club Connect Archive Notes",
                "brasileirao": "Brasileirão Club Connect Market Notes",
                "copa-libertadores": "Copa Libertadores Club Connect Highlights",
            }
            if max_gap:
                _, cl, lon, lof, hin, hif = max_gap
                factoids.append(
                    f"Widest Clue #1-to-#5 jump in {lname}: {cl} climbs from {lon} ({_format_fee_eur(lof)}) to {hin} ({_format_fee_eur(hif)})."
                )
            if highest_anchor:
                hif, cl, hin, hfrm, hyr = highest_anchor
                factoids.append(
                    f"Priciest Clue #5 anchor in {lname}: {hin} moved from {hfrm} to {cl} in {hyr} for {_format_fee_eur(hif)}."
                )
            if max_span:
                sp_y, cl, y0, y1 = max_span
                factoids.append(
                    f"Longest calendar spread on one {lname} board: {cl} connects signings across {sp_y} years ({y0}–{y1})."
                )
            if lowest_open:
                lof, cl, lon, yr = lowest_open
                factoids.append(
                    f"Sharpest opening clue in {lname}: {lon} ({_format_fee_eur(lof)}, {yr}) kicks off {cl}'s five-player chain."
                )
            if top_feeder:
                second_f = (
                    f" and {sorted_feeders[1][0]} ({sorted_feeders[1][1]})"
                    if len(sorted_feeders) >= 2
                    else ""
                )
                factoids.append(
                    f"Recurring selling clubs in {lname}: {top_feeder[0]} ({top_feeder[1]}){second_f} appear most across {total_clues} verified clues covering {len(club_names)} clubs."
                )
        return heading_map.get(league_slug, f"{lname} Club Connect Facts"), factoids

    if game_id == "this_and_that":
        puzzles = _load_pack_puzzles(root_dir, league_slug, "this_and_that")
        widest = None
        tightest = None
        criteria_counts = {}
        categories = {}
        unique_answers = set()
        stmt_a_key = (
            f"statement_a_{effective_lang}" if effective_lang in ("es", "pt") else "statement_a"
        )
        stmt_b_key = (
            f"statement_b_{effective_lang}" if effective_lang in ("es", "pt") else "statement_b"
        )
        for p in puzzles:
            pdata = p.get("data", {})
            sa = pdata.get(stmt_a_key) or pdata.get("statement_a", "")
            sb = pdata.get(stmt_b_key) or pdata.get("statement_b", "")
            ans = pdata.get("answer_names") or []
            tot = int(pdata.get("total_answers") or len(ans))
            cat = pdata.get("category") or "other"
            categories[cat] = categories.get(cat, 0) + 1
            for name in ans:
                unique_answers.add(name)
            for stmt in (sa, sb):
                if stmt:
                    criteria_counts[stmt] = criteria_counts.get(stmt, 0) + 1
            if sa and sb and tot > 0:
                cand = (tot, sa, sb, ans[:2])
                if widest is None or cand[0] > widest[0]:
                    widest = cand
                if tightest is None or cand[0] < tightest[0]:
                    tightest = cand
        sorted_crit = sorted(criteria_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        if is_es:
            heading_map = {
                "premier-league": "Datos Verificados de Cruces en Premier League",
                "la-liga": "Referencias Verificadas de Esto y Aquello en LaLiga",
                "champions-league": "Cruces Históricos de Champions League",
                "europa-league": "Cruces Históricos de Europa League",
                "world-cup": "Intersecciones Verificadas de Copa del Mundo",
                "serie-a": "Datos de Cuadrículas Verificadas de Serie A",
                "bundesliga": "Cruces Destacados del Archivo de Bundesliga",
                "ligue-1": "Intersecciones Verificadas de Ligue 1",
            }
            if widest:
                tot, sa, sb, sample = widest
                sample_str = f" (ej. {', '.join(sample)})" if sample else ""
                factoids.append(
                    f"Cruce más amplio {prep_es} {lname}: «{sa}» + «{sb}» suma {tot} futbolistas válidos{sample_str}."
                )
            if tightest and tightest != widest:
                tot, sa, sb, sample = tightest
                sample_str = f" ({', '.join(sample)})" if sample else ""
                factoids.append(
                    f"Intersección más exigente en {lname}: «{sa}» + «{sb}» admite {tot} respuestas verificadas{sample_str}."
                )
            if sorted_crit:
                second = (
                    f" y «{sorted_crit[1][0]}» ({sorted_crit[1][1]})"
                    if len(sorted_crit) >= 2
                    else ""
                )
                factoids.append(
                    f"Criterios más repetidos en {lname}: «{sorted_crit[0][0]}» ({sorted_crit[0][1]} tableros){second}."
                )
            factoids.append(
                f"Cobertura {prep_es} {lname}: {len(puzzles)} cuadrículas verificadas que enlazan {len(unique_answers)} futbolistas distintos."
            )
        else:
            heading_map = {
                "premier-league": "Premier League Grid Overlap Highlights",
                "la-liga": "La Liga This & That Verified Benchmarks",
                "champions-league": "Champions League Grid Intersection Notes",
                "europa-league": "UEFA Europa League Grid Intersection Notes",
                "world-cup": "World Cup This & That Archive Highlights",
                "serie-a": "Serie A Verified Grid Overlap Notes",
                "bundesliga": "Bundesliga This & That Benchmarks",
                "ligue-1": "Ligue 1 Verified Grid Overlap Highlights",
            }
            if widest:
                tot, sa, sb, sample = widest
                sample_str = f" (e.g., {', '.join(sample)})" if sample else ""
                factoids.append(
                    f"Broadest {lname} overlap: '{sa}' + '{sb}' unlocks {tot} verified players{sample_str}."
                )
            if tightest and tightest != widest:
                tot, sa, sb, sample = tightest
                sample_str = f" ({', '.join(sample)})" if sample else ""
                factoids.append(
                    f"Tightest {lname} intersection: '{sa}' + '{sb}' yields {tot} valid answers{sample_str}."
                )
            if sorted_crit:
                second = (
                    f" and '{sorted_crit[1][0]}' ({sorted_crit[1][1]})"
                    if len(sorted_crit) >= 2
                    else ""
                )
                factoids.append(
                    f"Most recurring {lname} criteria: '{sorted_crit[0][0]}' ({sorted_crit[0][1]} grids){second}."
                )
            factoids.append(
                f"{lname} grid depth: {len(puzzles)} verified prompts spanning {len(unique_answers)} distinct players."
            )
        return heading_map.get(league_slug, f"{lname} Grid Facts"), factoids

    if game_id == "player_chain":
        puzzles = _load_pack_puzzles(root_dir, league_slug, "player_chain")
        longest = None
        club_counts = {}
        nat_counts = {}
        pos_counts = {}
        for p in puzzles:
            pdata = p.get("data", {})
            target = pdata.get("target_player", "")
            steps = pdata.get("steps") or []
            total_steps = int(pdata.get("total_steps") or len(steps))
            clubs = [
                translate_nationality_es(s.get("club", "")) if is_es else s.get("club", "")
                for s in steps
                if s.get("club")
            ]
            for c in clubs:
                club_counts[c] = club_counts.get(c, 0) + 1
            nat = pdata.get("target_nationality") or ""
            if is_es and nat:
                nat = translate_nationality_es(nat)
            if nat:
                nat_counts[nat] = nat_counts.get(nat, 0) + 1
            pos = pdata.get("target_position") or ""
            if pos:
                pos_counts[pos] = pos_counts.get(pos, 0) + 1
            if target and clubs:
                cand = (total_steps, target, clubs)
                if longest is None or cand[0] > longest[0]:
                    longest = cand
        sorted_clubs = sorted(club_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        sorted_nats = sorted(nat_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        if is_es:
            heading_map = {
                "premier-league": "Datos Verificados de Cadenas en Premier League",
                "la-liga": "Trayectorias Clave de Cadena de Jugadores en LaLiga",
                "champions-league": "Rutas Verificadas de Champions League",
                "europa-league": "Rutas Verificadas de Europa League",
                "world-cup": "Cadenas Internacionales del Archivo Mundialista",
                "serie-a": "Trayectorias Verificadas del Calcio",
                "bundesliga": "Rutas de Clubes Verificadas en Bundesliga",
                "ligue-1": "Cadenas de Trayectorias en Ligue 1",
                "brasileirao": "Rutas Verificadas del Brasileirão",
                "copa-libertadores": "Cadenas Sudamericanas de Copa Libertadores",
            }
            if longest:
                steps_n, tgt, clubs = longest
                factoids.append(
                    f"Ruta destacada {prep_es} {lname}: {tgt} encadena {steps_n} etapas ({' → '.join(clubs[:4])})."
                )
            if sorted_clubs:
                top_cl = ", ".join(f"{c} ({n})" for c, n in sorted_clubs[:3])
                factoids.append(
                    f"Clubes nodo más frecuentes en {lname}: {top_cl} conectan la mayor parte de los puentes."
                )
            if sorted_nats:
                top_nt = ", ".join(f"{nt} ({n})" for nt, n in sorted_nats[:3])
                factoids.append(
                    f"Nacionalidades líderes entre objetivos {prep_es} {lname}: {top_nt}."
                )
            factoids.append(
                f"Profundidad {prep_es} {lname}: {len(puzzles)} futbolistas misteriosos verificados con rutas de clubes oficiales."
            )
        else:
            heading_map = {
                "premier-league": "Premier League Career Chain Highlights",
                "la-liga": "La Liga Player Chain Archive Notes",
                "champions-league": "Champions League Career Trail Benchmarks",
                "europa-league": "UEFA Europa League Career Trail Benchmarks",
                "world-cup": "World Cup Player Chain Highlights",
                "serie-a": "Serie A Verified Career Chain Notes",
                "bundesliga": "Bundesliga Player Chain Benchmarks",
                "ligue-1": "Ligue 1 Career Trail Highlights",
                "brasileirao": "Brasileirão Career Chain Highlights",
                "copa-libertadores": "Copa Libertadores Career Trail Benchmarks",
            }
            if longest:
                steps_n, tgt, clubs = longest
                factoids.append(
                    f"Featured {lname} trail: {tgt} spans {steps_n} verified stops ({' → '.join(clubs[:4])})."
                )
            if sorted_clubs:
                top_cl = ", ".join(f"{c} ({n})" for c, n in sorted_clubs[:3])
                factoids.append(
                    f"Most frequent hub clubs in {lname}: {top_cl} link the highest share of bridge turns."
                )
            if sorted_nats:
                top_nt = ", ".join(f"{nt} ({n})" for nt, n in sorted_nats[:3])
                factoids.append(f"Top target nationalities in {lname}: {top_nt}.")
            factoids.append(
                f"{lname} chain depth: {len(puzzles)} verified mystery players with official Transfermarkt club paths."
            )
        return heading_map.get(league_slug, f"{lname} Chain Facts"), factoids

    # linem_up
    if league_slug == "world-cup":
        raw_matches = records.get("wc_linem") or []
    else:
        raw_matches = [
            p.get("data", {}) for p in _load_pack_puzzles(root_dir, league_slug, "linem_up")
        ]

    highest_goal_match = None
    dated_matches = []
    formations = {}
    club_counts = {}
    widest_margin = None
    for m in raw_matches:
        hc = m.get("home_club_name", "")
        ac = m.get("away_club_name", "")
        if not hc or not ac:
            continue
        if is_es and league_slug == "world-cup":
            hc = translate_nationality_es(hc)
            ac = translate_nationality_es(ac)
        hs = int(m.get("home_club_score") or 0)
        as_ = int(m.get("away_club_score") or 0)
        d_str = str(m.get("date") or m.get("season") or "")
        clash = (
            f"{hc} vs {ac}"
            if (is_es and league_slug == "world-cup")
            else (m.get("clash_name") or f"{hc} vs {ac}")
        )
        cand = (hs + as_, clash, f"{hs}–{as_}", d_str)
        if highest_goal_match is None or cand[0] > highest_goal_match[0]:
            highest_goal_match = cand
        margin_cand = (abs(hs - as_), clash, f"{hs}–{as_}", d_str)
        if widest_margin is None or margin_cand[0] > widest_margin[0]:
            widest_margin = margin_cand
        if d_str:
            dated_matches.append((d_str, clash, f"{hs}–{as_}"))
        for fm_key in ("home_club_formation", "away_club_formation"):
            fm = (m.get(fm_key) or "").strip()
            if fm and fm != "–":
                formations[fm] = formations.get(fm, 0) + 1
        club_counts[hc] = club_counts.get(hc, 0) + 1
        club_counts[ac] = club_counts.get(ac, 0) + 1

    dated_matches.sort(key=lambda x: x[0])
    sorted_forms = sorted(formations.items(), key=lambda kv: (-kv[1], kv[0]))
    sorted_clubs = sorted(club_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    top_form = sorted_forms[0] if sorted_forms else None
    top_club = sorted_clubs[0] if sorted_clubs else None

    if is_es:
        heading_map = {
            "premier-league": "Claves Verificadas de Clásicos Ingleses",
            "la-liga": "Datos de Alineaciones Clásicas de LaLiga",
            "champions-league": "Noches Europeas Verificadas en Once Inicial",
            "europa-league": "Finales y Eliminatorias de Europa League en Once Inicial",
            "world-cup": "Actas Históricas de Once Inicial del Mundial",
            "serie-a": "Clásicos Tácticos Verificados de la Serie A",
            "bundesliga": "Partidos Históricos Verificados de Bundesliga",
            "ligue-1": "Alineaciones Destacadas del Fútbol Francés",
        }
        if highest_goal_match:
            tot_g, cl, sc, dt = highest_goal_match
            factoids.append(
                f"Partido con más goles en {lname}: {cl} ({sc}, {dt}) sumó {tot_g} tantos en el acta oficial."
            )
        if widest_margin and widest_margin[1] != (
            highest_goal_match[1] if highest_goal_match else ""
        ):
            mg, cl, sc, dt = widest_margin
            factoids.append(
                f"Diferencia más amplia registrada: {cl} ({sc}, {dt}) marcó una brecha de {mg} goles en el marcador."
            )
        if len(dated_matches) >= 2:
            d0, c0, s0 = dated_matches[0]
            d1, c1, s1 = dated_matches[-1]
            factoids.append(
                f"Recorrido temporal en {lname}: desde {c0} ({s0}, {d0}) hasta {c1} ({s1}, {d1}) dentro de {len(raw_matches)} choques."
            )
        if top_form:
            second_fm = (
                f" y {sorted_forms[1][0]} ({sorted_forms[1][1]})" if len(sorted_forms) >= 2 else ""
            )
            factoids.append(
                f"Esquemas dominantes en {lname}: {top_form[0]} ({top_form[1]} onces){second_fm} marcan la pizarra táctica."
            )
        if top_club:
            second_cl = (
                f" y {sorted_clubs[1][0]} ({sorted_clubs[1][1]})" if len(sorted_clubs) >= 2 else ""
            )
            factoids.append(
                f"Equipos más frecuentes en {lname}: {top_club[0]} ({top_club[1]} partidos){second_cl} encabezan el archivo."
            )
    else:
        heading_map = {
            "premier-league": "Premier League Classic Lineup Highlights",
            "la-liga": "La Liga Historic XI Archive Notes",
            "champions-league": "Champions League Classic Lineup Benchmarks",
            "europa-league": "UEFA Europa League Classic Lineup Benchmarks",
            "world-cup": "World Cup Historic Match Sheet Notes",
            "serie-a": "Serie A Tactical Lineup Highlights",
            "bundesliga": "Bundesliga Classic Lineup Notes",
            "ligue-1": "Ligue 1 Historic XI Benchmarks",
        }
        if highest_goal_match:
            tot_g, cl, sc, dt = highest_goal_match
            factoids.append(
                f"Highest-scoring {lname} fixture in this pack: {cl} ({sc}, {dt}) produced {tot_g} goals on the official sheet."
            )
        if widest_margin and widest_margin[1] != (
            highest_goal_match[1] if highest_goal_match else ""
        ):
            mg, cl, sc, dt = widest_margin
            factoids.append(
                f"Largest winning margin in {lname}: {cl} ({sc}, {dt}) finished with a {mg}-goal differential."
            )
        if len(dated_matches) >= 2:
            d0, c0, s0 = dated_matches[0]
            d1, c1, s1 = dated_matches[-1]
            factoids.append(
                f"Chronological range in {lname}: {len(raw_matches)} verified matches from {c0} ({s0}, {d0}) through {c1} ({s1}, {d1})."
            )
        if top_form:
            second_fm = (
                f" and {sorted_forms[1][0]} ({sorted_forms[1][1]})"
                if len(sorted_forms) >= 2
                else ""
            )
            factoids.append(
                f"Most common tactical shapes in {lname}: {top_form[0]} ({top_form[1]} XIs){second_fm} lead the match sheets."
            )
        if top_club:
            second_cl = (
                f" and {sorted_clubs[1][0]} ({sorted_clubs[1][1]})"
                if len(sorted_clubs) >= 2
                else ""
            )
            factoids.append(
                f"Most featured sides in {lname}: {top_club[0]} ({top_club[1]} appearances){second_cl} anchor this lineup pack."
            )
    return heading_map[league_slug], factoids


def _render_editorial_article(
    entry,
    mode,
    records,
    table_title,
    table_headers,
    table_rows,
    pack_total,
    lives_label,
    is_es,
    factoids_heading="",
    factoids=None,
    lang=None,
):
    code = lang or ("es" if is_es else "en")
    is_pt = code == "pt"
    is_es = code == "es"
    league_slug = entry["league_slug"]
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_pt"] if is_pt else (lmeta["name_es"] if is_es else lmeta["name_en"])
    mname = mode["name_pt"] if is_pt else (mode["name_es"] if is_es else mode["name_en"])
    gid = mode["game_id"]
    prep_es = lmeta["prep_es"]
    unit = (
        resolve_mode_unit_pt(league_slug, mode)
        if is_pt
        else _mode_unit(league_slug, mode, is_es=is_es)
    )
    hub_href = lmeta["hub_pt"] if is_pt else (lmeta["hub_es"] if is_es else lmeta["hub_en"])
    guide_href = mode["guide_pt"] if is_pt else (mode["guide_es"] if is_es else mode["guide_en"])
    base_game_href = (
        f"/pt/games/{gid}.html"
        if is_pt
        else (f"/es/games/{gid}.html" if is_es else f"/games/{gid}.html")
    )
    tactics = (
        build_tactics_pt(league_slug, lmeta, mode, pack_total)
        if is_pt
        else (lmeta["tactics_es"][gid] if is_es else lmeta["tactics_en"][gid])
    )

    _empty_scorer = {"scorers": "", "goals": 0, "clubs": "", "season": ""}
    peak = (
        records.get("peak_es", records.get("peak")) if is_es else records.get("peak")
    ) or _empty_scorer
    latest = (
        records.get("latest_es", records.get("latest")) if is_es else records.get("latest")
    ) or _empty_scorer
    top_tr = records["top_transfer"]
    linem_count = records.get("linem_count", 0)
    sample_match = (
        records.get("sample_match_es", records.get("sample_match", ""))
        if is_es
        else records.get("sample_match", "")
    )
    club_count = records.get("club_count", 0)
    player_count = records.get("player_count", 0)

    # League-specific editorial intro frames to avoid boilerplate 5-gram overlap
    if is_pt:
        heading = f"{lname} {mname}: Arquivo e Estratégia"
        stats_p = build_editorial_intro_pt(
            lmeta, mode, records, pack_total, league_slug=league_slug
        )
        tactics_heading = f"Estratégia · {mname} ({lname})"
        cov_label = "Cobertura Verificada:"
        cov_text = f"{pack_total} {unit} verificados no Transfermarkt (junho de 2026)."
        links_html = (
            f'<a href="{hub_href}" class="text-accent hover:underline font-bold">Hub {html_lib.escape(lname)}</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{base_game_href}" class="text-accent hover:underline font-bold">{html_lib.escape(mname)} Diário</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{guide_href}" class="text-accent hover:underline font-bold">Como Jogar</a>'
        )
        sibling_label = f"Mais Modos ({lname}):"
        breadcrumb_aria = "Navegação"
        home_href, home_label = "/pt/", "Início"
        leagues_href, leagues_label = "/pt/ligas/", "Ligas"
        leaf_label = mname
    elif is_es:
        heading = f"{lname} {mname}: Archivo y Estrategia"
        intro_frames_es = {
            "premier-league": (
                f"El archivo inglés de <strong>{html_lib.escape(mname)}</strong> reúne "
                f"<strong>{pack_total} {html_lib.escape(unit)}</strong> de Transfermarkt (junio 2026). "
                f"En la Premier League, <strong>{html_lib.escape(peak['scorers'])}</strong> firma el tope "
                f"de <strong>{peak['goals']} goles</strong> ({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> marca {html_lib.escape(top_tr['fee_str'])} "
                f"({html_lib.escape(top_tr['to_club'])}, {top_tr['year']}) y el catálogo suma <strong>{linem_count} clásicos</strong> "
                f"como {html_lib.escape(sample_match)}."
            ),
            "la-liga": (
                f"En España, <strong>{html_lib.escape(mname)} de LaLiga</strong> compila "
                f"<strong>{pack_total} {html_lib.escape(unit)}</strong> verificados en Transfermarkt. "
                f"<strong>{html_lib.escape(peak['scorers'])}</strong> domina el Pichichi histórico con "
                f"<strong>{peak['goals']} goles</strong> ({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(latest['scorers'])}</strong> lideró {html_lib.escape(latest['season'])} con "
                f"<strong>{latest['goals']} tantos</strong> y <strong>{html_lib.escape(top_tr['player_name'])}</strong> "
                f"encabeza los fichajes con {html_lib.escape(top_tr['fee_str'])} ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']})."
            ),
            "champions-league": (
                f"A nivel continental, <strong>{html_lib.escape(mname)} de la Champions League</strong> "
                f"ofrece <strong>{pack_total} {html_lib.escape(unit)}</strong> respaldados por Transfermarkt. "
                f"El registro europeo destaca a <strong>{html_lib.escape(peak['scorers'])}</strong> "
                f"(<strong>{peak['goals']} goles</strong> en {html_lib.escape(peak['season'])}), "
                f"el traspaso de <strong>{html_lib.escape(top_tr['player_name'])}</strong> ({html_lib.escape(top_tr['fee_str'])}, "
                f"{html_lib.escape(top_tr['to_club'])}) y <strong>{linem_count} noches europeas</strong> como {html_lib.escape(sample_match)}."
            ),
            "europa-league": (
                f"En los jueves europeos, <strong>{html_lib.escape(mname)} de la UEFA Europa League</strong> "
                f"reúne <strong>{pack_total} {html_lib.escape(unit)}</strong> respaldados por Transfermarkt (junio 2026). "
                f"El archivo continental destaca a <strong>{html_lib.escape(peak['scorers'])}</strong> "
                f"(<strong>{peak['goals']} goles</strong> con {html_lib.escape(peak['clubs'])} en {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(latest['scorers'])}</strong> en {html_lib.escape(latest['season'])} "
                f"(<strong>{latest['goals']} tantos</strong>) y el fichaje de <strong>{html_lib.escape(top_tr['player_name'])}</strong> "
                f"({html_lib.escape(top_tr['fee_str'])}, {html_lib.escape(top_tr['to_club'])}, {top_tr['year']})."
            ),
            "world-cup": (
                f"La edición internacional de <strong>{html_lib.escape(mname)} del Mundial</strong> "
                f"concentra <strong>{pack_total} {html_lib.escape(unit)}</strong> verificados en Transfermarkt. "
                f"Entre 1998 y 2022, <strong>{html_lib.escape(peak['scorers'])}</strong> lideran con "
                f"<strong>{peak['goals']} tantos</strong> ({html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> fija el récord mundialista en "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({top_tr['year']}) y Once Inicial revive "
                f"<strong>{linem_count} choques</strong> encabezados por {html_lib.escape(sample_match)}."
            ),
            "serie-a": (
                f"El Calcio presenta <strong>{pack_total} {html_lib.escape(unit)}</strong> en "
                f"<strong>{html_lib.escape(mname)} de la Serie A</strong> con datos de Transfermarkt. "
                f"<strong>{html_lib.escape(peak['scorers'])}</strong> sostiene la cumbre del Capocannoniere con "
                f"<strong>{peak['goals']} goles</strong> ({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> lidera los fichajes en "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}) y "
                f"el archivo guarda <strong>{linem_count} partidos italianos</strong> como {html_lib.escape(sample_match)}."
            ),
            "bundesliga": (
                f"El fútbol alemán reúne <strong>{pack_total} {html_lib.escape(unit)}</strong> para "
                f"<strong>{html_lib.escape(mname)} de la Bundesliga</strong> verificados en Transfermarkt. "
                f"<strong>{html_lib.escape(peak['scorers'])}</strong> estableció <strong>{peak['goals']} goles</strong> "
                f"({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(latest['scorers'])}</strong> encabezó {html_lib.escape(latest['season'])} con "
                f"<strong>{latest['goals']} tantos</strong> y <strong>{html_lib.escape(top_tr['player_name'])}</strong> "
                f"lidera traspasos con {html_lib.escape(top_tr['fee_str'])} ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']})."
            ),
            "ligue-1": (
                f"Desde Francia llegan <strong>{pack_total} {html_lib.escape(unit)}</strong> en "
                f"<strong>{html_lib.escape(mname)} de la Ligue 1</strong> con archivo de Transfermarkt. "
                f"<strong>{html_lib.escape(peak.get('scorers', ''))}</strong> marca <strong>{peak.get('goals', '')} goles</strong> "
                f"({html_lib.escape(peak.get('clubs', ''))}, {html_lib.escape(peak.get('season', ''))}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> lidera el mercado en "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']}) y "
                f"hay <strong>{linem_count} clásicos galos</strong> como {html_lib.escape(sample_match)}."
            ),
            "brasileirao": (
                f"El archivo brasileño de <strong>{html_lib.escape(mname)} del Brasileirão</strong> reúne "
                f"<strong>{pack_total} {html_lib.escape(unit)}</strong> verificados en Transfermarkt (junio 2026). "
                f"La cobertura abarca <strong>{club_count} clubes</strong> y <strong>{player_count} futbolistas</strong> "
                f"de la Série A, encabezados en traspasos por <strong>{html_lib.escape(top_tr['player_name'])}</strong> "
                f"(<strong>{html_lib.escape(top_tr['fee_str'])}</strong>, {html_lib.escape(top_tr['to_club'])}, {top_tr['year']}). "
                f"Cada tablero cruza operaciones definitivas en euros, vínculos de vestuario y trayectorias "
                f"entre Flamengo, Palmeiras, Botafogo, São Paulo, Corinthians, Santos, Fluminense, Atlético-MG "
                f"y los grandes destinos europeos de Premier League, LaLiga, Serie A, Bundesliga y Ligue 1. "
                f"Juega sin afectar tu racha diaria global, compara registros reales en la tabla inferior y "
                f"salta al instante entre los siete modos sudamericanos disponibles para el campeonato brasileño."
            ),
            "copa-libertadores": (
                f"En la gran cita continental, <strong>{html_lib.escape(mname)} de la Copa Libertadores</strong> "
                f"reúne <strong>{pack_total} {html_lib.escape(unit)}</strong> documentados en Transfermarkt (junio 2026). "
                f"El torneo sudamericano abarca <strong>{club_count} instituciones</strong> y "
                f"<strong>{player_count} figuras internacionales</strong> de Argentina, Brasil, Uruguay, Colombia y Chile, "
                f"con <strong>{html_lib.escape(top_tr['player_name'])}</strong> como operación récord en "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']}). "
                f"Cruza nocauts históricos de River Plate, Boca Juniors, Peñarol, Nacional, Independiente, "
                f"Olimpia, Colo-Colo y campeones recientes hacia el fútbol europeo en partidas dedicadas "
                f"con respaldo estadístico verificado."
            ),
        }
        stats_p = intro_frames_es[league_slug]
        tactics_heading = f"Claves tácticas · {lname} {mname}"
        cov_label = "Cobertura verificada:"
        cov_text = (
            f"{pack_total} {unit} (Transfermarkt, junio de 2026)."
            if "mundial" in unit.lower()
            else f"{pack_total} {unit} {prep_es} {lname} (Transfermarkt, junio de 2026)."
        )
        links_html = (
            f'<a href="{hub_href}" class="text-accent hover:underline font-bold">Hub {prep_es} {html_lib.escape(lname)}</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{base_game_href}" class="text-accent hover:underline font-bold">Modo Diario ({html_lib.escape(mname)})</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{guide_href}" class="text-accent hover:underline font-bold">Guía de {html_lib.escape(mname)}</a>'
        )
        sibling_label = f"Otros modos {prep_es} {lname}:"
        breadcrumb_aria = "Ruta de navegación"
        home_href, home_label = "/es/", "Inicio"
        leagues_href, leagues_label = "/es/ligas/", "Ligas"
        leaf_label = mname
    else:
        heading = f"{lname} {mname}: Verified Records & Tactics"
        intro_frames_en = {
            "premier-league": (
                f"England's <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> edition "
                f"compiles <strong>{pack_total} {html_lib.escape(unit)}</strong> from Transfermarkt (June 2026). "
                f"Benchmark highlights include <strong>{html_lib.escape(peak['scorers'])}</strong> with "
                f"<strong>{peak['goals']} goals</strong> ({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> at <strong>{html_lib.escape(top_tr['fee_str'])}</strong> "
                f"({html_lib.escape(top_tr['to_club'])}, {top_tr['year']}), and <strong>{linem_count} English classics</strong> "
                f"like {html_lib.escape(sample_match)}."
            ),
            "la-liga": (
                f"Spain's <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> collection "
                f"delivers <strong>{pack_total} {html_lib.escape(unit)}</strong> verified in Transfermarkt. "
                f"Pichichi leader <strong>{html_lib.escape(peak['scorers'])}</strong> hit <strong>{peak['goals']} goals</strong> "
                f"({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(latest['scorers'])}</strong> topped {html_lib.escape(latest['season'])} "
                f"({latest['goals']} goals), and <strong>{html_lib.escape(top_tr['player_name'])}</strong> heads tracked fees "
                f"at <strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']})."
            ),
            "champions-league": (
                f"Across Europe, <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> packs "
                f"<strong>{pack_total} {html_lib.escape(unit)}</strong> drawn from Transfermarkt archives. "
                f"Continental highs feature <strong>{html_lib.escape(peak['scorers'])}</strong> "
                f"(<strong>{peak['goals']} goals</strong>, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> ({html_lib.escape(top_tr['fee_str'])}, "
                f"{html_lib.escape(top_tr['to_club'])}), and <strong>{linem_count} European nights</strong> including {html_lib.escape(sample_match)}."
            ),
            "europa-league": (
                f"On European Thursday nights, <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> packs "
                f"<strong>{pack_total} {html_lib.escape(unit)}</strong> drawn from verified Transfermarkt archives (June 2026). "
                f"Continental benchmarks feature <strong>{html_lib.escape(peak['scorers'])}</strong> "
                f"(<strong>{peak['goals']} goals</strong> for {html_lib.escape(peak['clubs'])} in {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(latest['scorers'])}</strong> topping {html_lib.escape(latest['season'])} "
                f"({latest['goals']} goals), and <strong>{html_lib.escape(top_tr['player_name'])}</strong> at "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']})."
            ),
            "world-cup": (
                f"International football's <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> pack "
                f"gathers <strong>{pack_total} {html_lib.escape(unit)}</strong> from Transfermarkt records. "
                f"Spanning 1998–2022, <strong>{html_lib.escape(peak['scorers'])}</strong> share the <strong>{peak['goals']}-goal</strong> "
                f"peak ({html_lib.escape(peak['season'])}), <strong>{html_lib.escape(top_tr['player_name'])}</strong> tops national "
                f"transfers at <strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({top_tr['year']}), and Lin'em Up stages "
                f"<strong>{linem_count} knockout epics</strong> led by {html_lib.escape(sample_match)}."
            ),
            "serie-a": (
                f"Italian football's <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> archive "
                f"assembles <strong>{pack_total} {html_lib.escape(unit)}</strong> sourced from Transfermarkt. "
                f"Capocannoniere record-holder <strong>{html_lib.escape(peak['scorers'])}</strong> netted "
                f"<strong>{peak['goals']} goals</strong> ({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> leads Italian fees at "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}), alongside "
                f"<strong>{linem_count} Calcio fixtures</strong> such as {html_lib.escape(sample_match)}."
            ),
            "bundesliga": (
                f"Germany's <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> suite "
                f"offers <strong>{pack_total} {html_lib.escape(unit)}</strong> built from Transfermarkt data. "
                f"Torjägerkanone icon <strong>{html_lib.escape(peak['scorers'])}</strong> reached "
                f"<strong>{peak['goals']} goals</strong> ({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(latest['scorers'])}</strong> led {html_lib.escape(latest['season'])} "
                f"({latest['goals']} goals), and <strong>{html_lib.escape(top_tr['player_name'])}</strong> tops German fees "
                f"at <strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']})."
            ),
            "ligue-1": (
                f"French football's <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> lineup "
                f"curates <strong>{pack_total} {html_lib.escape(unit)}</strong> verified via Transfermarkt. "
                f"<strong>{html_lib.escape(peak.get('scorers', ''))}</strong> holds the <strong>{peak.get('goals', '')}-goal</strong> "
                f"standard ({html_lib.escape(peak.get('clubs', ''))}, {html_lib.escape(peak.get('season', ''))}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> headlines transfers at "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']}), "
                f"and <strong>{linem_count} French classics</strong> include {html_lib.escape(sample_match)}."
            ),
            "brasileirao": (
                f"Brazil's <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> pack compiles "
                f"<strong>{pack_total} {html_lib.escape(unit)}</strong> verified in Transfermarkt (June 2026). "
                f"The Série A dataset spans <strong>{club_count} clubs</strong> and <strong>{player_count} players</strong>, "
                f"headlined on the transfer ledger by <strong>{html_lib.escape(top_tr['player_name'])}</strong> at "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']}). "
                f"Every board verifies permanent Euro transfer fees, shared dressing rooms, and career bridges "
                f"connecting Flamengo, Palmeiras, Botafogo, São Paulo, Corinthians, Santos, Fluminense, and "
                f"Atlético-MG with Europe's top five divisions. Sessions run independently of your global "
                f"daily streak so you can practice Série A market history alongside the verified table below."
            ),
            "copa-libertadores": (
                f"Across South American knockout nights, <strong>{html_lib.escape(lname)} {html_lib.escape(mname)}</strong> "
                f"curates <strong>{pack_total} {html_lib.escape(unit)}</strong> documented via Transfermarkt (June 2026). "
                f"This continental edition tracks <strong>{club_count} clubs</strong> and <strong>{player_count} internationals</strong> "
                f"representing Argentina, Brazil, Uruguay, Colombia, and Chile, topped on the market ledger by "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong>'s <strong>{html_lib.escape(top_tr['fee_str'])}</strong> "
                f"switch to {html_lib.escape(top_tr['to_club'])} ({top_tr['year']}). Test cross-border rivalries "
                f"featuring River Plate, Boca Juniors, Peñarol, Nacional, Independiente, Olimpia, and recent "
                f"continental champions in standalone rounds backed by the official ledger below."
            ),
        }
        stats_p = intro_frames_en[league_slug]
        tactics_heading = f"{lname} {mname} Strategy"
        cov_label = "Verified Coverage:"
        cov_text = (
            f"{pack_total} {unit} sourced from Transfermarkt (June 2026)."
            if lname.lower() in unit.lower()
            else f"{pack_total} {lname} {unit} sourced from Transfermarkt (June 2026)."
        )
        links_html = (
            f'<a href="{hub_href}" class="text-accent hover:underline font-bold">{html_lib.escape(lname)} Hub</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{base_game_href}" class="text-accent hover:underline font-bold">Global Daily {html_lib.escape(mname)}</a>'
            ' <span aria-hidden="true">·</span> '
            f'<a href="{guide_href}" class="text-accent hover:underline font-bold">{html_lib.escape(mname)} Guide</a>'
        )
        sibling_label = f"More {lname} Modes:"
        breadcrumb_aria = "Breadcrumb"
        home_href, home_label = "/", "Home"
        leagues_href, leagues_label = "/leagues/", "Leagues"
        leaf_label = f"{lname} {mname}"

    # Render verified Transfermarkt record table inside <article>
    thead_cells = "\n".join(
        f'                                <th scope="col" class="py-2 pr-3 font-bold text-on-background whitespace-nowrap">{html_lib.escape(h)}</th>'
        for h in table_headers
    )
    tbody_rows = []
    for row in table_rows:
        cells = []
        for idx, val in enumerate(row):
            cell_cls = (
                "py-2 pr-3 font-semibold text-on-background whitespace-nowrap"
                if idx == 0
                else "py-2 pr-3 text-on-surface-variant"
            )
            cells.append(
                f'                                <td class="{cell_cls}">{html_lib.escape(str(val))}</td>'
            )
        tbody_rows.append(
            "                            <tr>\n"
            + "\n".join(cells)
            + "\n                            </tr>"
        )
    record_table_inner = (
        '                        <table aria-labelledby="transfermarkt-records-heading" class="w-full text-left text-xs font-mono text-on-surface-variant">\n'
        '                            <thead class="border-b border-white/10">\n'
        "                                <tr>\n"
        f"{thead_cells}\n"
        "                                </tr>\n"
        "                            </thead>\n"
        '                            <tbody class="divide-y divide-white/5">\n'
        + "\n".join(tbody_rows)
        + "\n                            </tbody>\n"
        "                        </table>"
    )
    record_table_wrapper = _render_scrollable_table_wrapper(
        record_table_inner,
        "transfermarkt-records-heading",
        extra_classes="rounded-xl border border-white/10 bg-black/20 px-3 py-2",
        indent="                    ",
    )
    record_table_html = (
        '                <div class="space-y-2.5 pt-1">\n'
        '                    <h3 id="transfermarkt-records-heading" class="font-headline text-base uppercase italic text-on-background tracking-wide">\n'
        f"                        {html_lib.escape(table_title)}\n"
        "                    </h3>\n"
        f"{record_table_wrapper}\n"
        "                </div>\n"
    )

    # Guard sibling links so World Cup only links to promoted World Cup modes
    sibling_links = []
    for other in PROMOTED_MODES:
        if other["game_id"] == gid:
            continue
        other_entry = PROMOTED_ROUTE_MAP.get((league_slug, other["game_id"]))
        if not other_entry:
            continue
        other_href = (
            other_entry["pt_path"]
            if is_pt
            else (other_entry["es_path"] if is_es else other_entry["en_path"])
        )
        other_name = (
            other["name_pt"] if is_pt else (other["name_es"] if is_es else other["name_en"])
        )
        sibling_links.append(
            f'<a href="{other_href}" class="inline-flex items-center min-h-[44px] text-accent hover:underline font-bold">{html_lib.escape(other_name)}</a>'
        )
    sibling_links_html = ' <span aria-hidden="true">·</span> '.join(sibling_links)

    breadcrumb_nav_html = (
        f'            <nav aria-label="{breadcrumb_aria}" data-breadcrumb="true" class="flex flex-wrap items-center gap-2 font-mono text-xs text-on-surface-variant/80">\n'
        f'                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{html_lib.escape(home_label)}</a>\n'
        '                <span aria-hidden="true" class="text-on-surface-variant">/</span>\n'
        f'                <a href="{leagues_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{html_lib.escape(leagues_label)}</a>\n'
        '                <span aria-hidden="true" class="text-on-surface-variant">/</span>\n'
        f'                <a href="{hub_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{html_lib.escape(lname)}</a>\n'
        '                <span aria-hidden="true" class="text-on-surface-variant">/</span>\n'
        f'                <span class="text-accent font-semibold" aria-current="page">{html_lib.escape(leaf_label)}</span>\n'
        "            </nav>\n"
    )

    factoids_html = ""
    if factoids:
        factoid_items = "\n".join(
            f'                        <li class="leading-relaxed">{html_lib.escape(item)}</li>'
            for item in factoids
        )
        factoids_html = (
            '                <div class="space-y-2 pt-1">\n'
            '                    <h3 class="font-headline text-base uppercase italic text-on-background tracking-wide">\n'
            f"                        {html_lib.escape(factoids_heading)}\n"
            "                    </h3>\n"
            '                    <ul class="list-disc pl-5 space-y-1.5 font-body text-sm text-on-surface-variant">\n'
            f"{factoid_items}\n"
            "                    </ul>\n"
            "                </div>\n"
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
        f"{record_table_html}"
        f"{factoids_html}"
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


def _render_scrollable_table_wrapper(
    table_html, heading_id, extra_classes="", indent="                "
):
    """Wrap a data table in a keyboard-focusable accessible scroll region (WCAG 2.2 SC 2.1.1 / SC 2.4.7)."""
    classes = "overflow-x-auto fa-scroll-region"
    if extra_classes:
        classes = f"{classes} {extra_classes}"
    escaped_id = html_lib.escape(str(heading_id), quote=True)
    return (
        f'{indent}<div class="{classes}" tabindex="0" role="region" aria-labelledby="{escaped_id}">\n'
        f"{table_html}\n"
        f"{indent}</div>"
    )


def _render_howto_faq(entry, mode, pack_total, lives_label, faqs, howto, is_es, lang=None):
    code = lang or ("es" if is_es else "en")
    is_pt = code == "pt"
    is_es = code == "es"
    league_slug = entry["league_slug"]
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_pt"] if is_pt else (lmeta["name_es"] if is_es else lmeta["name_en"])
    mname = mode["name_pt"] if is_pt else (mode["name_es"] if is_es else mode["name_en"])
    unit = (
        resolve_mode_unit_pt(league_slug, mode)
        if is_pt
        else _mode_unit(league_slug, mode, is_es=is_es)
    )
    era = lmeta["era_pt"] if is_pt else (lmeta["era_es"] if is_es else lmeta["era_en"])

    if is_pt:
        qf_heading = f"Dados Rápidos · {lname} {mname}"
        faq_heading = f"Perguntas Frequentes · {lname} {mname}"
        rows = [
            ("Competição", f"{lname} ({era})"),
            ("Pacote Jogável", f"{pack_total} {unit}"),
            ("Vidas", lives_label),
            ("Fonte", "Transfermarkt (junho de 2026)"),
        ]
    elif is_es:
        qf_heading = f"Datos Rápidos · {lname} {mname}"
        faq_heading = f"Preguntas Frecuentes · {lname} {mname}"
        rows = [
            ("Competición", f"{lname} ({era})"),
            ("Paquete Jugable", f"{pack_total} {unit}"),
            ("Vidas", lives_label),
            ("Fuente", "Transfermarkt (junio de 2026)"),
        ]
    else:
        qf_heading = f"Quick Facts · {lname} {mname}"
        faq_heading = f"Frequently Asked Questions · {lname} {mname}"
        rows = [
            ("Competition", f"{lname} ({era})"),
            ("Playable Pack", f"{pack_total} {unit}"),
            ("Lives", lives_label),
            ("Source", "Transfermarkt (June 2026)"),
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
                        <summary class="min-h-[44px] cursor-pointer list-none flex items-center justify-between gap-3 font-title font-bold text-sm text-on-background">
                            <span>{html_lib.escape(q)}</span>
                            <span class="text-accent font-mono text-xs shrink-0 transition-transform group-open:rotate-45" aria-hidden="true">+</span>
                        </summary>
                        <p class="mt-2.5 text-sm text-on-surface-variant leading-relaxed font-body">{html_lib.escape(a)}</p>
                    </details>"""
        for q, a in faqs
    )

    quick_facts_table_html = (
        '                    <table aria-labelledby="quick-facts-heading" class="w-full text-left text-xs sm:text-sm font-mono text-on-surface-variant">\n'
        '                        <tbody class="divide-y divide-white/5">\n'
        f"{rows_html}\n"
        "                        </tbody>\n"
        "                    </table>"
    )
    quick_facts_wrapper_html = _render_scrollable_table_wrapper(
        quick_facts_table_html,
        "quick-facts-heading",
        indent="                ",
    )

    return f"""<!-- GEO:HOWTO_FAQ_START -->
            <section class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4" aria-labelledby="quick-facts-heading">
                <h2 id="quick-facts-heading" class="font-headline text-xl uppercase italic text-accent tracking-wide">
                    {html_lib.escape(qf_heading)}
                </h2>
{quick_facts_wrapper_html}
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


def _rewrite_relative_paths(html_text, is_es, lang=None, game_ids=None):
    """Rewrite base template relative paths for nested League x Mode directories."""
    code = lang or ("es" if is_es else "en")
    if code in ("es", "pt"):
        # {code}/games/{mode}.html (depth 2) -> {code}/ligas/{league}/{mode}/index.html (depth 4)
        # First protect ../../ -> ../../../../, then ../ -> ../../../
        html_text = html_text.replace('href="../../', 'href="__ROOT_PREFIX__')
        html_text = html_text.replace('src="../../', 'src="__ROOT_PREFIX__')
        html_text = html_text.replace('href="../', 'href="../../../')
        html_text = html_text.replace('src="../', 'src="../../../')
        html_text = html_text.replace("__ROOT_PREFIX__", "../../../../")
        game_prefix = f"{get_locale_route(code, 'games', f'/{code}/games')}/"
    else:
        # games/{mode}.html (depth 1) -> leagues/{league}/{mode}/index.html (depth 3)
        html_text = html_text.replace('href="../', 'href="../../../')
        html_text = html_text.replace('src="../', 'src="../../../')
        game_prefix = f"{get_locale_route('en', 'games', '/games')}/"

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

    # Rewrite sibling game links (e.g. href="top_transfers.html" or href='footy_grid.html')
    # and any remaining relative archive links (e.g. href="top_transfers_d1.html") to
    # locale-absolute paths.
    resolved_ids = ALL_GAME_IDS if game_ids is None else game_ids
    for item in resolved_ids:
        gid = item.get("id") if isinstance(item, dict) else item
        if not isinstance(gid, str) or not gid:
            continue
        html_text = re.sub(
            rf'href=(["\']){re.escape(gid)}\.html\1',
            lambda m, _gid=gid: f"href={m.group(1)}{game_prefix}{_gid}.html{m.group(1)}",
            html_text,
        )
        html_text = re.sub(
            rf'href=(["\']){re.escape(gid)}_d([1-7])\.html\1',
            lambda m, _gid=gid: (
                f"href={m.group(1)}{game_prefix}{_gid}_d{m.group(2)}.html{m.group(1)}"
            ),
            html_text,
        )

    return html_text


def _strip_day_nav_links(html_text):
    """Strip href, disable, and hide #nav-back-btn and #nav-front-btn on League Mode pages."""

    def _hide_day_nav_anchor(match):
        tag_html = match.group(0)
        cleaned = re.sub(r'\s+href="[^"]*"', "", tag_html, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+href='[^']*'", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s+aria-disabled="[^"]*"', "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+aria-disabled='[^']*'", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r'\s+tabindex="[^"]*"', "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+tabindex='[^']*'", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(
            r'(\bid=["\']nav-(?:back|front)-btn["\'])',
            r'\1 aria-disabled="true" tabindex="-1"',
            cleaned,
            count=1,
            flags=re.IGNORECASE,
        )

        def _add_hidden_class(cls_match):
            quote = cls_match.group(1)
            classes = cls_match.group(2).split()
            if "hidden" not in classes:
                classes.append("hidden")
            return f"class={quote}{' '.join(classes)}{quote}"

        if re.search(r'\bclass=(["\'])(.*?)\1', cleaned, flags=re.IGNORECASE | re.DOTALL):
            cleaned = re.sub(
                r'\bclass=(["\'])(.*?)\1',
                _add_hidden_class,
                cleaned,
                count=1,
                flags=re.IGNORECASE | re.DOTALL,
            )
        else:
            cleaned = cleaned[:-1] + ' class="hidden">'
        return cleaned

    return re.sub(
        r'<a\b[^>]*\bid=["\']nav-(?:back|front)-btn["\'][^>]*>',
        _hide_day_nav_anchor,
        html_text,
        flags=re.IGNORECASE,
    )


def _build_static_route_prefetch_script(
    league_slug,
    game_id,
    asset_prefix,
    chunk_size,
    c0_hash,
    css_version="",
):
    """Build a compact (<900 B) inline <head> prefetcher specialized for static league pages."""
    base = f"{asset_prefix}games/league-packs"
    rel_dir = f"/{url_quote(league_slug, safe='')}/{url_quote(game_id, safe='')}"
    manifest_q = f"?v={url_quote(css_version, safe='')}" if css_version else ""
    c0_q = f"?v={url_quote(c0_hash, safe='')}" if c0_hash else ""
    cs = int(chunk_size) if int(chunk_size) > 0 else 10
    js_base = json.dumps(base)
    js_rel_dir = json.dumps(rel_dir)
    js_manifest_suffix = json.dumps(f"/index.json{manifest_q}")
    js_c0_suffix = json.dumps(f"/c0.json{c0_q}")
    code = (
        "(()=>{try{"
        'let q=new URLSearchParams(location.search),m=q.get("match")?.trim(),'
        'p=parseInt(q.get("p")||q.get("idx"),10),'
        f"b={js_base},d=b+{js_rel_dir},"
        '_=()=>{},$=encodeURIComponent,g=(x,y)=>x+(y?"?v="+$(y):""),'
        "f=u=>(u=fetch(u).then(o=>o.ok?o.json():Promise.reject()),u.catch(_),u),"
        f"I=d+{js_manifest_suffix},U=f(I),"
        'e={type:"league",manifestUrl:I,manifestPromise:U},'
        "S=(c,u)=>{e.chunkUrl=c,e.chunkPromise=f(c),e.poolUrl=u,e.poolPromise=u?f(u):Promise.resolve(null)};"
        f'!m&&!(p>{cs})?S(d+{js_c0_suffix},""):U.then(M=>{{'
        "let t=+M?.count,i=Math.min(t-1,(p>0?p:1)-1),k;"
        'if(t>0){if(m&&(k=M.match_ids?.findIndex(x=>x!=null&&x+""==m))>=0)i=k;'
        "let c=i/(+M.chunk_size||10)|0,w=M.puzzle_pools?.[i];"
        'S(g(d+"/c"+c+".json",M.chunks?.[c]||M.version),'
        'w?g(b+"/_pools/"+$(w)+".json",M.pools?.[w]):"")}'
        "}).catch(_),window.__faRoutePrefetch=e}catch{}})();"
    )
    return f"<script data-footy-route-prefetch>{code}</script>"


def _replace_route_prefetch_script(
    html_text,
    league_slug,
    game_id,
    asset_prefix,
    chunk_size,
    c0_hash,
):
    css_v_match = re.search(
        r'<link\b[^>]*href=["\'][^"\']*footy-ui\.min\.css(?:\?v=([^"\'&\s]+))[^"\']*["\']',
        html_text,
        flags=re.IGNORECASE,
    )
    css_version = css_v_match.group(1) if css_v_match and css_v_match.group(1) else ""
    script_tag = _build_static_route_prefetch_script(
        league_slug=league_slug,
        game_id=game_id,
        asset_prefix=asset_prefix,
        chunk_size=chunk_size,
        c0_hash=c0_hash,
        css_version=css_version,
    )
    return re.sub(
        r"<script\b[^>]*\bdata-footy-route-prefetch\b[^>]*>.*?</script>",
        lambda _: script_tag,
        html_text,
        count=1,
        flags=re.IGNORECASE | re.DOTALL,
    )


def _strip_daily_game_data(html_text):
    """Replace embedded daily puzzle JSON with a minimal stub keeping GAME_NOTE and defaults."""

    def _build_stub(match):
        body = match.group(1)
        note_match = re.search(
            r"^\s*(const\s+GAME_NOTE\s*=\s*.*?;)\s*$",
            body,
            flags=re.MULTILINE,
        )
        game_note_line = note_match.group(1) if note_match else 'const GAME_NOTE = "";'
        return (
            '<script id="daily-game-data">\n'
            f"        {game_note_line}\n"
            "        const PUZZLE_NUMBER    = 0;\n"
            "        const IS_BACK_IN_TIME  = false;\n"
            "        const MAX_BACK_DAYS    = 7;\n"
            "        const DAY_OFFSET       = 0;\n"
            "    </script>"
        )

    return re.sub(
        r'<script\s+id=["\']daily-game-data["\'][^>]*>(.*?)</script>',
        _build_stub,
        html_text,
        count=1,
        flags=re.IGNORECASE | re.DOTALL,
    )


def _strip_daily_matchday_pill(html_text):
    """Strip any daily matchday pill inherited from compiled daily game templates."""
    return re.sub(
        r'\n?[ \t]*<div\s+id=["\']fa-game-matchday-pill["\'][^>]*>.*?</div>',
        "",
        html_text,
        count=1,
        flags=re.IGNORECASE | re.DOTALL,
    )


def _strip_open_challenge_lobby_btn(html_text):
    """Strip pre-rendered #fa-oc-lobby-btn inherited from daily game templates."""
    return re.sub(
        r'\n?[ \t]*<button\b[^>]*\bid=["\']fa-oc-lobby-btn["\'][^>]*>.*?</button>',
        "",
        html_text,
        count=1,
        flags=re.IGNORECASE | re.DOTALL,
    )


def _strip_self_league_suggestion_link(html_text, current_path):
    """Remove self-link matching current_path inside inherited .fa-suggestions-leagues strip."""

    def _clean_strip(match):
        open_tag, inner, close_tag = match.group(1), match.group(2), match.group(3)
        # Remove the self-link anchor and one adjacent middot separator
        anchor_pat = rf'<a\b[^>]*\bhref="{re.escape(current_path)}"[^>]*>.*?</a>'
        sep_pat = r'<span\s+aria-hidden="true">\s*·\s*</span>'
        # Try removing anchor followed by separator first, else separator followed by anchor, else anchor alone
        cleaned, n = re.subn(
            rf"\s*{anchor_pat}\s*{sep_pat}",
            "",
            inner,
            count=1,
            flags=re.DOTALL,
        )
        if n == 0:
            cleaned, n = re.subn(
                rf"\s*{sep_pat}\s*{anchor_pat}",
                "",
                inner,
                count=1,
                flags=re.DOTALL,
            )
        if n == 0:
            cleaned = re.sub(rf"\s*{anchor_pat}", "", inner, count=1, flags=re.DOTALL)
        return f"{open_tag}{cleaned}{close_tag}"

    return re.sub(
        r'(<div\b[^>]*class="[^"]*\bfa-suggestions-leagues\b[^"]*"[^>]*>)(.*?)(</div>)',
        _clean_strip,
        html_text,
        count=1,
        flags=re.DOTALL,
    )


def render_league_mode_page(
    root_dir,
    entry,
    records,
    games,
    lang,
    date_modified=None,
):
    locale_cfg = get_locale_config(lang)
    code = locale_cfg["code"]
    is_es = code == "es"
    is_pt = code == "pt"
    league_slug = entry["league_slug"]
    game_id = entry["game_id"]
    mode = PROMOTED_MODES_BY_ID[game_id]
    lmeta = LEAGUE_META[league_slug]
    resolved_date = resolve_date_modified(date_modified)

    if league_slug == "world-cup":
        records = _load_world_cup_enriched_records(root_dir, records)

    games_by_id = {g["id"]: g for g in games}
    game_meta = games_by_id.get(game_id, {})
    lives_label = format_lives_label(game_meta, lang=code)
    pack_meta = _read_pack_manifest_meta(root_dir, league_slug, game_id)
    pack_total = pack_meta["total"]
    if pack_total <= 0:
        raise RuntimeError(
            f"Missing or empty league pack for {league_slug}/{game_id} (total={pack_total})"
        )

    template_path = (
        os.path.join(root_dir, code, "games", f"{game_id}.html")
        if code != "en"
        else os.path.join(root_dir, "games", f"{game_id}.html")
    )
    with open(template_path, encoding="utf-8") as f:
        html_text = f.read()

    en_path = entry["en_path"]
    es_path = entry["es_path"]
    pt_path = entry["pt_path"]
    en_url = f"{SITE_URL}{en_path}"
    es_url = f"{SITE_URL}{es_path}"
    pt_url = f"{SITE_URL}{pt_path}"
    canonical_path = pt_path if is_pt else (es_path if is_es else en_path)
    canonical_url = f"{SITE_URL}{canonical_path}"
    asset_prefix = "../" * (int(locale_cfg.get("assetDepth", 1)) + 2)

    table_title, table_headers, table_rows = _build_mode_record_table(
        root_dir=root_dir,
        league_slug=league_slug,
        game_id=game_id,
        records=records,
        lang=code,
    )

    if is_pt:
        title, desc = build_title_and_desc_pt(league_slug, lmeta, mode, pack_total)
        faqs = build_faqs_pt(league_slug, lmeta, mode, records, pack_total, lives_label)
        tactics_pt = build_tactics_pt(league_slug, lmeta, mode, pack_total)
        gate_errors = validate_league_mode_quality_gate(
            league_slug=league_slug,
            game_id=game_id,
            pack_total=pack_total,
            table_rows=table_rows,
            table_headers=table_headers,
            tactics_pt=tactics_pt,
            faqs_pt=faqs,
            lang="pt",
        )
        if gate_errors:
            raise ValueError(
                f"League x Mode quality gate failed for {league_slug}/{game_id} (pt): "
                + "; ".join(gate_errors)
            )
        howto = build_howto_pt(lmeta, mode, pack_total, lives_label, league_slug=league_slug)
    else:
        title, desc = _build_title_and_desc(league_slug, mode, pack_total, is_es=is_es)
        faqs = _build_faqs(
            league_slug, mode, records, table_rows, pack_total, lives_label, is_es=is_es
        )
        faqs_other = _build_faqs(
            league_slug,
            mode,
            records,
            table_rows,
            pack_total,
            format_lives_label(game_meta, lang="en" if is_es else "es"),
            is_es=not is_es,
        )
        gate_errors = validate_league_mode_quality_gate(
            league_slug=league_slug,
            game_id=game_id,
            pack_total=pack_total,
            table_rows=table_rows,
            tactics_en=lmeta["tactics_en"].get(game_id, ""),
            tactics_es=lmeta["tactics_es"].get(game_id, ""),
            faqs_en=faqs_other if is_es else faqs,
            faqs_es=faqs if is_es else faqs_other,
        )
        if gate_errors:
            raise ValueError(
                f"League x Mode quality gate failed for {league_slug}/{game_id}: "
                + "; ".join(gate_errors)
            )
        seo_metadata = load_seo_metadata(root_dir=root_dir)
        howto = _build_howto(entry, mode, pack_total, lives_label, code, seo_metadata)

    # 1. Rewrite relative asset & sibling links, strip self-link in .fa-suggestions-leagues, replace route prefetcher, strip daily data and day-nav anchors
    loaded_game_ids = tuple(
        g["id"] for g in games if isinstance(g, dict) and isinstance(g.get("id"), str) and g["id"]
    )
    html_text = _rewrite_relative_paths(
        html_text,
        is_es=is_es,
        lang=code,
        game_ids=loaded_game_ids or None,
    )
    html_text = _strip_self_league_suggestion_link(html_text, current_path=canonical_path)
    league_display = html_lib.escape(
        lmeta["name_pt"] if is_pt else (lmeta["name_es"] if is_es else lmeta["name_en"])
    )
    league_label = (
        f"{league_display} futebol"
        if is_pt and len(league_display.split()) == 1
        else (
            f"{league_display} fútbol"
            if is_es and len(league_display.split()) == 1
            else (
                f"{league_display} football"
                if not is_es and not is_pt and len(league_display.split()) == 1
                else league_display
            )
        )
    )

    def _localize_suggestion_card(match):
        card_html = match.group(0)
        title_m = re.search(r'<span class="fa-suggestion-title[^"]*">(.*?)</span>', card_html)
        card_title = title_m.group(1) if title_m else ""
        sugg_tagline = (
            f"{card_title} · {league_label}."
            if (is_es or is_pt)
            else f"{league_label} · {card_title} daily."
        )
        return re.sub(
            r'<p class="fa-suggestion-tagline">.*?</p>',
            lambda _: f'<p class="fa-suggestion-tagline">{sugg_tagline}</p>',
            card_html,
            flags=re.DOTALL,
        )

    html_text = re.sub(
        r'<a[^>]*class="fa-suggestion-card"[\s\S]*?</a>',
        _localize_suggestion_card,
        html_text,
    )
    html_text = _replace_route_prefetch_script(
        html_text,
        league_slug=league_slug,
        game_id=game_id,
        asset_prefix=asset_prefix,
        chunk_size=pack_meta["chunk_size"],
        c0_hash=pack_meta["c0_hash"],
    )
    html_text = _strip_daily_game_data(html_text)
    html_text = _strip_day_nav_links(html_text)
    html_text = _strip_daily_matchday_pill(html_text)
    html_text = _strip_open_challenge_lobby_btn(html_text)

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

    # 1c. Ensure <html lang="..." dir="..."> reflects data/locales.json
    html_lang = locale_cfg["htmlLang"]
    locale_dir = get_locale_dir(code)

    def _replace_html_root(match):
        attrs = re.sub(r'\s+dir="[^"]*"', "", match.group(1) + match.group(2))
        attrs = re.sub(r'\s+lang="[^"]*"', "", attrs)
        return f'<html lang="{html_lang}" dir="{locale_dir}"{attrs}>'

    html_text = re.sub(
        r'<html\b([^>]*?)\blang="[^"]*"([^>]*?)>',
        _replace_html_root,
        html_text,
        count=1,
    )

    # 2. Update <title>, meta description, canonical, reciprocal EN/ES/PT-BR hreflang, OG/Twitter tags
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
    if re.search(r'<link\s+rel="alternate"\s+hreflang="pt-BR"\s+href="[^"]*"\s*/?>', html_text):
        html_text = re.sub(
            r'<link\s+rel="alternate"\s+hreflang="pt-BR"\s+href="[^"]*"\s*/?>',
            f'<link rel="alternate" hreflang="pt-BR" href="{pt_url}" />',
            html_text,
            count=1,
        )
    else:
        html_text = re.sub(
            r'(<link\s+rel="alternate"\s+hreflang="es"\s+href="[^"]*"\s*/?>)',
            rf'\1\n    <link rel="alternate" hreflang="pt-BR" href="{pt_url}" />',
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

    # 3. Update trilingual language switcher links in header (EN / ES / PT-BR)
    html_text = html_text.replace(f'href="/games/{game_id}.html"', f'href="{en_path}"', 1)
    html_text = html_text.replace(f'href="/es/games/{game_id}.html"', f'href="{es_path}"', 1)
    html_text = html_text.replace(f'href="/pt/games/{game_id}.html"', f'href="{pt_path}"', 1)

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
    lname = lmeta["name_pt"] if is_pt else (lmeta["name_es"] if is_es else lmeta["name_en"])
    mname = mode["name_pt"] if is_pt else (mode["name_es"] if is_es else mode["name_en"])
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
        lang=code,
        date_modified=resolved_date,
    )
    html_text = re.sub(
        r"<!-- GEO:JSONLD_START -->.*?<!-- GEO:JSONLD_END -->",
        lambda _: jsonld_block,
        html_text,
        count=1,
        flags=re.DOTALL,
    )

    if is_pt:
        factoids_heading, factoids = build_factoids_pt(
            lmeta, mode, records, pack_total, league_slug=league_slug
        )
    else:
        factoids_heading, factoids = _build_verified_factoids(
            root_dir=root_dir,
            league_slug=league_slug,
            game_id=game_id,
            records=records,
            is_es=is_es,
        )
    article_block = _render_editorial_article(
        entry=entry,
        mode=mode,
        records=records,
        table_title=table_title,
        table_headers=table_headers,
        table_rows=table_rows,
        pack_total=pack_total,
        lives_label=lives_label,
        is_es=is_es,
        factoids_heading=factoids_heading,
        factoids=factoids,
        lang=code,
    )
    faq_block = _render_howto_faq(
        entry=entry,
        mode=mode,
        pack_total=pack_total,
        lives_label=lives_label,
        faqs=faqs,
        howto=howto,
        is_es=is_es,
        lang=code,
    )

    main_close_idx = html_text.find("</main>")
    art_start_idx = html_text.find("<!-- GEO:ARTICLE_START -->")
    if main_close_idx != -1 and art_start_idx > main_close_idx:
        # Templates like player_chain.html place GEO editorial blocks after </main>;
        # relocate them inside </main> so primary competition content lives in <main>.
        html_text = re.sub(
            r"<!-- GEO:ARTICLE_START -->.*?<!-- GEO:ARTICLE_END -->",
            "",
            html_text,
            count=1,
            flags=re.DOTALL,
        )
        html_text = re.sub(
            r"<!-- GEO:HOWTO_FAQ_START -->.*?<!-- GEO:HOWTO_FAQ_END -->",
            "",
            html_text,
            count=1,
            flags=re.DOTALL,
        )
        html_text = html_text.replace(
            "</main>",
            f"\n{article_block}\n{faq_block}\n</main>",
            1,
        )
    else:
        html_text = re.sub(
            r"<!-- GEO:ARTICLE_START -->.*?<!-- GEO:ARTICLE_END -->",
            lambda _: article_block,
            html_text,
            count=1,
            flags=re.DOTALL,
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
    """Generate all curated playable League x Mode static pages across EN, ES, and PT-BR."""
    written = []
    for entry in PROMOTED_LEAGUE_MODE_PAIRS:
        league_slug = entry["league_slug"]
        records = records_by_league[league_slug]
        for lang_code, path_key in (("en", "en_path"), ("es", "es_path"), ("pt", "pt_path")):
            if write_manifest_page_fn is not None:
                written.append(
                    write_manifest_page_fn(
                        root_dir,
                        entry[path_key],
                        lambda dm, _entry=entry, _rec=records, _l=lang_code: (
                            render_league_mode_page(
                                root_dir=root_dir,
                                entry=_entry,
                                records=_rec,
                                games=games,
                                lang=_l,
                                date_modified=dm,
                            )
                        ),
                        build_date=date_modified,
                    )
                )
            else:
                rendered_html = render_league_mode_page(
                    root_dir=root_dir,
                    entry=entry,
                    records=records,
                    games=games,
                    lang=lang_code,
                    date_modified=date_modified,
                )
                written.append(write_page_fn(root_dir, entry[path_key], rendered_html))
    return written


if __name__ == "__main__":
    from scripts.build_content_hubs import (
        LATAM_LEAGUE_CONFIGS,
        LEAGUE_CONFIGS,
        _build_latam_league_mode_records,
        compute_latam_competition_records,
        compute_league_records,
        load_datasets,
        write_manifest_page,
        write_page,
    )

    (
        _games,
        _scorers_by_league,
        _transfers_by_club,
        _linem_by_comp,
        _nationality_transfers,
        _passport_fc,
    ) = load_datasets(_REPO_ROOT)
    _records_by_league = {
        cfg["slug"]: compute_league_records(
            cfg,
            _scorers_by_league,
            _transfers_by_club,
            _linem_by_comp,
            nationality_transfers=_nationality_transfers,
            passport_fc=_passport_fc,
        )
        for cfg in LEAGUE_CONFIGS
    }
    for _latam_cfg in LATAM_LEAGUE_CONFIGS:
        _latam_rec = compute_latam_competition_records(_latam_cfg, _transfers_by_club, _REPO_ROOT)
        _records_by_league[_latam_cfg["slug"]] = _build_latam_league_mode_records(_latam_rec)

    _written = generate_all_league_mode_pages(
        root_dir=_REPO_ROOT,
        records_by_league=_records_by_league,
        games=_games,
        write_page_fn=write_page,
        write_manifest_page_fn=write_manifest_page,
    )
    print(f"Generated {len(_written)} playable league x mode pages.")
